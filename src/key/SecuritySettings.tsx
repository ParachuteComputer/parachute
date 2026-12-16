// Settings → This device → Security (docs/design/APP-RECORD.md "Security levels"; shell/levels.ts, src-tauri/src/levels.rs
// and pin.rs): what confirms an action here (this device's unlock, or the Parachute PIN alone), how careful Parachute is
// per action, and the idle lock, in plain words; and this device's Parachute PIN. A stricter choice is a tap (kept here
// at once, and in the open bundle's record so the person's other devices follow). A looser one, or the idle lock turned
// off, asks what confirms here, and is signed with the person's key for their other devices. Confirm with is this
// device's alone: no record or other device changes it.
import { useEffect, useState } from "react";
import { nativeNow, type Native } from "../services/native";
import { homeVault } from "../shell/frameSource";
import { changeSecurity, useSettings } from "../shell/homeSettings";
import { DEFAULTS, IDLE_CHOICES, idleWords, levelsChanged, levelWords, loosens, onLevels, signLowering, type Level, type Levels, type LevelsStatus } from "../shell/levels";
import type { ConfirmWith } from "../shell/levelRules";
import { signsHere } from "../applet/approvalStore";
import { pinInput } from "../shell/pin";
import PinReset, { PIN_OK } from "./PinReset";

const said = (e: unknown) => (e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : String(e));

type Row = { key: "approvals" | "code" | "join"; label: string; note: (pin: boolean) => string; choices: Level[] };
const ROWS: Row[] = [
  { key: "approvals", label: "Approval cards", note: (pin) => pin ? "Your agent's approval cards and held sends." : "Your agent's approval cards and held sends. Powerful ones always ask your unlock. After an unlock, routine ones in that applet go through for 5 minutes, until the screen locks.", choices: ["none", "unlock", "passcode"] },
  { key: "code", label: "Approving an applet's code", note: (pin) => pin ? "Always your PIN." : "Always at least your unlock.", choices: ["unlock", "passcode"] },
  { key: "join", label: "Joining a network", note: () => "Your key signs the request to join a private network.", choices: ["none", "unlock", "passcode"] },
];
const CONFIRM: { c: ConfirmWith; label: string }[] = [{ c: "unlock", label: "This device's unlock" }, { c: "pin", label: "Parachute PIN" }];

/** `join`: an applet here asks to join a private network (settingsShown.ts usesJoin). Without one, that row shows only
 *  when it was set away from its default (T-616); what the shell enforces is the same either way (levels.rs). */
export default function SecuritySettings({ join }: { join: boolean }) {
  const { bundle: app } = useSettings();
  const [native, setNative] = useState<Native | null>(null);
  const [status, setStatus] = useState<LevelsStatus | null>(null);
  const [pending, setPending] = useState<Levels | null>(null);
  const [code, setCode] = useState("");
  const [switching, setSwitching] = useState<ConfirmWith | null>(null);
  const [old, setOld] = useState("");
  const [next, setNext] = useState("");
  const [forgot, setForgot] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const refresh = (n: Native) => n.levelsStatus().then(setStatus, (e: unknown) => setError(said(e)));
  useEffect(() => { void nativeNow().then((n) => { setNative(n); if (n) void refresh(n); }); }, []);
  // the record may raise it meanwhile (shell/Security.tsx)
  useEffect(() => (native ? onLevels(() => void refresh(native)) : undefined), [native]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!native || !status) return null;
  const cur = status.levels;
  const pin = status.confirm === "pin";
  const words = levelWords(status.confirm);
  // what a looser change, or a change of Confirm with, asks here (levels.rs `lowering_level`, pin.rs)
  const asks = pin ? "Your PIN." : status.passcode ? "Your PIN, then your unlock." : "Your unlock.";

  const run = (f: () => Promise<unknown>, ok: string) => { setError(null); setDone(null); f().then(() => { setDone(ok); void refresh(native); levelsChanged(); }, (e: unknown) => { setError(said(e)); void refresh(native); }); };
  const choose = (l: Levels) => {
    setPending(null); setSwitching(null);
    if (!loosens(cur, l)) {
      // stricter: kept here now; the record is for the other devices (a failed write leaves this one stricter)
      run(async () => { await native.levelsRaise(l); levelsChanged(); await changeSecurity(l).catch(() => undefined); }, "Kept. Your other devices follow when they read your settings.");
      return;
    }
    setCode("");
    setPending(l);
  };
  const lower = (l: Levels) => run(async () => {
    // someone else's app: its record raises this device again, so nothing is signed for it
    if (app.live) throw new Error(`${app.name} is offered by someone else: its levels are theirs, and yours can only be stricter.`);
    const home = homeVault();
    if (!home || !(await signsHere())) throw new Error("Making Parachute less careful needs your key and your main vault on this device.");
    const { written } = await signLowering(native, home, app.id, l, status.passcode ? code : null);
    setPending(null);
    setCode("");
    await changeSecurity(l);
    if (!written) throw new Error("Changed on this device. The signed change couldn't be kept in your main vault, so your other devices keep theirs.");
  }, "Changed, and signed for your other devices.");
  const confirmWith = (c: ConfirmWith) => {
    setPending(null); setError(null); setDone(null);
    if (c === status.confirm) { setSwitching(null); return; }
    // one kept from before is Rust's to judge: an old long one is kept again there, a short one refused
    if (c === "pin" && !status.passcode) { setError("First set a Parachute PIN of 6 digits or more."); return; }
    setCode("");
    setSwitching(c);
  };
  const switchTo = (c: ConfirmWith) => run(async () => { await native.pinConfirmWith(c, code); setSwitching(null); setCode(""); },
    c === "pin" ? "Kept. This device now confirms with your Parachute PIN, never its own unlock." : "Kept. This device confirms with its own unlock again.");
  const nextOk = PIN_OK.test(next);
  const setPin = () => run(async () => { await native.passcodeSet(status.passcode ? old : null, next || null); setOld(""); setNext(""); }, next ? "PIN kept." : "PIN removed.");

  const shown = pending ?? cur;
  const showJoin = join || cur.join !== DEFAULTS.join || (!!pending && pending.join !== DEFAULTS.join);
  const rows = showJoin ? ROWS : ROWS.filter((r) => r.key !== "join");
  // with the PIN, the two levels that confirm ask the same: one choice, pressed for either
  const choicesOf = (r: Row) => (pin ? r.choices.filter((c) => c !== (shown[r.key] === "passcode" ? "unlock" : "passcode")) : r.choices);
  const pinField = (label: string) => <input className="text-input" {...pinInput(status.pin_short)} aria-label={label} placeholder="PIN" value={code} onChange={(e) => setCode(e.target.value)} />;
  return (
    <section className="card" aria-labelledby="s-security">
      <h3 id="s-security">Security</h3>
      <p className="small">What Parachute asks before it acts for you, in <strong>{app.name}</strong>. Stricter is a tap; looser asks {pin ? "your PIN" : `your ${status.passcode ? "PIN and " : ""}unlock`}, signed for your other devices.</p>
      <div className="levels-row">
        <span>Confirm with<br /><span className="small quiet">{pin ? "Your Parachute PIN, typed on Parachute's sheet every time. This device's own screen lock is never asked." : "This device's own unlock: its fingerprint, face or screen lock."}</span></span>
        <span className="levels-choices" role="group" aria-label="Confirm with">
          {CONFIRM.map(({ c, label }) => <button key={c} type="button" aria-pressed={(switching ?? status.confirm) === c} onClick={() => confirmWith(c)}>{label}</button>)}
        </span>
      </div>
      {switching && <form className="row-buttons levels-confirm" onSubmit={(e) => { e.preventDefault(); switchTo(switching); }}>
        <span className="small"><strong>{switching === "pin" ? "Confirm with your Parachute PIN, never this device's unlock." : "Confirm with this device's unlock again."}</strong> {pin || status.passcode ? asks : "Your unlock."}</span>
        {(pin || status.passcode) && pinField("Your Parachute PIN, to change what confirms")}
        <button type="submit" className="primary" disabled={(pin || status.passcode) && !code}>Change</button>
        <button type="button" className="quiet-button" onClick={() => { setSwitching(null); setCode(""); }}>Cancel</button>
      </form>}
      <div className="levels-row">
        <span>Lock after<br /><span className="small quiet">untouched; then {pin ? "your PIN" : "your unlock"} opens it</span></span>
        <span className="levels-choices" role="group" aria-label="Lock after">
          {IDLE_CHOICES.map((m) => <button key={m} type="button" aria-pressed={shown.idle === m} onClick={() => choose({ ...cur, idle: m })}>{idleWords(m)}</button>)}
          {!IDLE_CHOICES.includes(shown.idle as (typeof IDLE_CHOICES)[number]) && <button type="button" aria-pressed="true">{idleWords(shown.idle)}</button>}
        </span>
      </div>
      {rows.map((r) => (
        <div className="levels-row" key={r.key}>
          <span>{r.label}<br /><span className="small quiet">{r.note(pin)}{shown[r.key] === "passcode" && !status.passcode ? " Needs a Parachute PIN on this device: set one below." : ""}</span></span>
          <span className="levels-choices" role="group" aria-label={r.label}>
            {choicesOf(r).map((c) => <button key={c} type="button" aria-pressed={shown[r.key] === c} onClick={() => choose({ ...cur, [r.key]: c })}>{words[c]}</button>)}
          </span>
        </div>
      ))}
      {pending && <form className="row-buttons levels-confirm" onSubmit={(e) => { e.preventDefault(); lower(pending); }}>
        <span className="small"><strong>Less careful: {[pending.idle !== cur.idle ? `Lock after ${idleWords(pending.idle).toLowerCase()}` : null, ...ROWS.filter((r) => pending[r.key] !== cur[r.key]).map((r) => `${r.label}, ${words[pending[r.key]].toLowerCase()}`)].filter(Boolean).join("; ")}.</strong> {asks}</span>
        {status.passcode && pinField("Your Parachute PIN, to make it less careful")}
        <button type="submit" className="primary" disabled={status.passcode && !code}>Change</button>
        <button type="button" className="quiet-button" onClick={() => { setPending(null); setCode(""); }}>Cancel</button>
      </form>}
      <h4>Parachute PIN</h4>
      {pin && !status.passcode ? <>
        <p className="small">This device confirms with a Parachute PIN, and none is kept here now.</p>
        <PinReset native={native} onDone={() => { setDone("New PIN kept."); void refresh(native); }} />
      </> : <>
      <p className="small">{status.passcode
        ? status.pin_short ? "Your PIN is from before Parachute PINs. If it is shorter than 6 digits, change it to a longer one before it confirms alone." : "Your own PIN, not this device's screen lock. Kept only as a slow hash, tied to this device."
        : "6 digits or more, your own, not this device's screen lock. Kept only as a slow hash, tied to this device."}</p>
      <form className="row-buttons" onSubmit={(e) => { e.preventDefault(); setPin(); }}>
        {status.passcode && <input className="text-input" {...pinInput(status.pin_short)} aria-label="Your PIN now" placeholder="PIN now" value={old} onChange={(e) => setOld(e.target.value)} />}
        <input className="text-input" {...pinInput(false)} aria-label="New PIN" placeholder={status.passcode && !pin ? "New (empty: none)" : "New PIN, 6+ digits"} value={next} onChange={(e) => setNext(e.target.value)} />
        <button type="submit" className="quiet-button" disabled={status.passcode ? !old || (next ? !nextOk : pin) : !nextOk}>{status.passcode ? (next || pin ? "Change PIN" : "Remove PIN") : "Set PIN"}</button>
      </form>
      {status.passcode && (forgot
        ? <PinReset native={native} onDone={() => { setForgot(false); setDone("New PIN kept."); void refresh(native); }} onCancel={() => setForgot(false)} />
        : <p className="small"><button type="button" className="link-button" onClick={() => { setError(null); setDone(null); setForgot(true); }}>Forgot your PIN?</button></p>)}
      </>}
      {done && <p className="small" role="status">{done}</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
