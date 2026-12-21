// Settings → This device → Security (docs/design/APP-RECORD.md "Security levels"; shell/levels.ts, src-tauri/src/levels.rs
// and pin.rs): what confirms an action here (this device's unlock, or the Parachute PIN alone), how careful Parachute is
// per action, and the idle lock, in plain words; and this device's Parachute PIN, set, changed and removed on its own sheet. A
// stricter choice is a tap (kept here at once, and in the open bundle's record so the person's other devices follow). A
// looser one, or the idle lock turned off, asks what confirms here (the PIN on the app's PIN sheet), and is signed with
// the person's key for their other devices. Confirm with is this
// device's alone: no record or other device changes it.
import { useEffect, useState } from "react";
import { nativeNow, type Native } from "../services/native";
import { homeVault } from "../shell/frameSource";
import { changeSecurity, useSettings } from "../shell/homeSettings";
import { DEFAULTS, IDLE_CHOICES, idleWords, levelsChanged, levelWords, loosens, onLevels, signLowering, type Level, type Levels, type LevelsStatus } from "../shell/levels";
import type { ConfirmWith } from "../shell/levelRules";
import { signsHere } from "../applet/approvalStore";
import { askPin, PIN_CANCELLED, PinSetupSheet, withAppPin, type PinSetup } from "../shell/pin";
import { lockNow } from "../shell/Security";
import { hasDeviceUnlock } from "../shell/agent";
import PinReset from "./PinReset";

const said = (e: unknown) => (e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : String(e));
const cancelled = (e: unknown) => Boolean(e && typeof e === "object" && "code" in e && (e as { code: unknown }).code === PIN_CANCELLED);

/** What a level asks, in words: `pin` with Confirm with the PIN. One thing, never two: how this device confirms is its
 *  own (Confirm with); the levels, synced, say only whether an action confirms (T-765). */
const asksOf = (l: Level, pin: boolean) => (l === "none" ? "a tap" : pin ? "your Parachute PIN" : "your unlock");

/** `choices`: what the row offers; none for approving code, which always confirms (shown as a plain line). */
type Row = { key: "approvals" | "code" | "join"; label: string; note: (l: Level, pin: boolean) => string; choices: Level[] };
const ROWS: Row[] = [
  { key: "approvals", label: "Approval cards", choices: ["none", "unlock"],
    note: (l, pin) => l === "none"
      ? `Your agent's routine approval cards go through with a tap. Powerful ones still ask ${asksOf("unlock", pin)}.`
      : l === "unlock" && !pin
        ? "Your agent's approval cards ask your unlock. After one, routine cards in that applet go through for 5 minutes, until the screen locks."
        : `Your agent's approval cards ask ${asksOf(l, pin)}, every time.` },
  { key: "code", label: "Approving an applet's code", choices: [],
    note: (l, pin) => `New or changed applet code asks ${asksOf(l, pin)}${pin ? ", every time" : ""}.` },
  { key: "join", label: "Joining a network", choices: ["none", "unlock"],
    note: (l, pin) => `Joining a private network asks ${asksOf(l, pin)}; your key signs the request.` },
];
const CONFIRM: { c: ConfirmWith; label: string }[] = [{ c: "unlock", label: "This device's unlock" }, { c: "pin", label: "Parachute PIN" }];

const joinList = (items: string[]) => (items.length <= 1 ? items[0] ?? "" : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);

/** What asks for the PIN kept here now, in words, and how to try it: the Lock after row says whether Parachute locks by
 *  itself, and Lock now tries it at once (with Confirm with the PIN; otherwise the lock opens with the device unlock).
 *  With Confirm with this device's unlock, nothing routine asks it: only changing it, removing it, or choosing it. */
function pinWhereWords(status: LevelsStatus, showJoin: boolean): { asks: string; lock: string } {
  const cur = status.levels;
  const gates: string[] = [];
  if (status.confirm === "pin") {
    gates.push(cur.approvals === "none" ? "powerful approval cards" : "approval cards", "applet code");
    if (showJoin && cur.join !== "none") gates.push("joining a network");
    gates.push(cur.idle > 0 ? `the lock after ${idleWords(cur.idle).toLowerCase()}` : "the lock", "your key (Back up, Pair, Remove)", "a less careful setting");
    return {
      asks: `Asks for this PIN: ${joinList(gates)}.`,
      lock: cur.idle === 0 ? "Lock after is Off, so Parachute doesn't lock by itself. Lock now tries your PIN." : "Lock now tries your PIN.",
    };
  }
  return {
    asks: "Asks for this PIN: only changing it, removing it, or choosing it under Confirm with.",
    lock: `${cur.idle === 0 ? "Lock after is Off. " : ""}The lock opens with this device's unlock; choose Parachute PIN above to open it with this PIN.`,
  };
}

/** `join`: an applet here asks to join a private network (settingsShown.ts usesJoin). Without one, that row shows only
 *  when it was set away from its default (T-616); what the shell enforces is the same either way (levels.rs). */
export default function SecuritySettings({ join }: { join: boolean }) {
  const { bundle: app } = useSettings();
  const [native, setNative] = useState<Native | null>(null);
  const [status, setStatus] = useState<LevelsStatus | null>(null);
  const [pending, setPending] = useState<Levels | null>(null);
  const [sheet, setSheet] = useState<{ mode: PinSetup; confirm: boolean } | null>(null);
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
  // what a looser change asks here (levels.rs `LOWERING_LEVEL`: what confirms here, one thing)
  const asks = pin ? "your PIN" : "your unlock";
  // confirming with a PIN kept here: the PIN sheet says what changes and asks it; else the line below, then the unlock
  const pinSheet = pin && status.passcode;

  const say = () => { setError(null); setDone(null); };
  const run = (f: () => Promise<unknown>, ok: string) => { say(); f().then(() => { setDone(ok); void refresh(native); levelsChanged(); }, (e: unknown) => { if (!cancelled(e)) setError(said(e)); void refresh(native); }); };
  const lowerCall = (l: Levels, code: string | null) => async () => {
    // someone else's app: its record raises this device again, so nothing is signed for it
    if (app.live) throw new Error(`${app.name} is offered by someone else: its levels are theirs, and yours can only be stricter.`);
    const home = homeVault();
    if (!home || !(await signsHere())) throw new Error("Making Parachute less careful needs your key and your main vault on this device.");
    const { written } = await signLowering(native, home, app.id, l, code);
    setPending(null);
    await changeSecurity(l);
    if (!written) throw new Error("Changed on this device. The signed change couldn't be kept in your main vault, so your other devices keep theirs.");
  };
  const LOWERED = "Changed, and signed for your other devices.";
  const lessCareful = (l: Levels) => [l.idle !== cur.idle ? `Lock after ${idleWords(l.idle).toLowerCase()}` : null, ...ROWS.filter((r) => l[r.key] !== cur[r.key]).map((r) => `${r.label}, ${words[l[r.key]].toLowerCase()}`)].filter(Boolean).join("; ");
  const choose = (l: Levels) => {
    setPending(null); say();
    if (!loosens(cur, l)) {
      // stricter: kept here now; the record is for the other devices (a failed write leaves this one stricter)
      run(async () => { await native.levelsRaise(l); levelsChanged(); await changeSecurity(l).catch(() => undefined); }, "Kept. Your other devices follow when they read your settings.");
      return;
    }
    if (!pinSheet) { setPending(l); return; }
    // with the PIN: the PIN sheet itself says what changes, and asks it
    setPending(l);
    run(async () => {
      try {
        const what = `Make Parachute less careful: ${lessCareful(l)}. Signed for your other devices.`;
        const typed = await askPin({ what, wrong: null });
        if (typed === null) throw { code: PIN_CANCELLED, message: "Cancelled: nothing was done." };
        await withAppPin(what, (code) => lowerCall(l, code)(), typed);
      } finally { setPending(null); }
    }, LOWERED);
  };
  const confirmWith = (c: ConfirmWith) => {
    setPending(null); say();
    if (c === status.confirm) return;
    // no PIN yet: set one, and on Save it confirms, in one go
    if (c === "pin" && !status.passcode) { setSheet({ mode: "set", confirm: true }); return; }
    // one kept from before is Rust's to judge: an old long one is kept again there, a short one refused
    const what = c === "pin"
      ? `Confirm with your Parachute PIN from now on, never this device's unlock.${pin ? "" : " Your PIN, then this device's unlock, once more."}`
      : "Confirm with this device's unlock again, instead of your Parachute PIN.";
    run(async () => {
      const typed = await askPin({ what, wrong: null });
      if (typed === null) throw { code: PIN_CANCELLED, message: "Cancelled: nothing was done." };
      await withAppPin(what, (code) => native.pinConfirmWith(c, code), typed);
    }, c === "pin" ? "Kept. This device now confirms with your Parachute PIN, never its own unlock." : "Kept. This device confirms with its own unlock again.");
  };
  const lockedNow = () => { say(); lockNow(native).catch((e: unknown) => setError(said(e))); };

  const shown = pending ?? cur;
  const showJoin = join || cur.join !== DEFAULTS.join || (!!pending && pending.join !== DEFAULTS.join);
  const rows = showJoin ? ROWS : ROWS.filter((r) => r.key !== "join");
  const canLock = (status.passcode || cur.idle > 0) && !(pin && !status.passcode);
  const pinStatus = !status.passcode
    ? (pin ? "Not kept here" : "Not set")
    : status.pin_short ? "Set, from before Parachute PINs" : status.pin_numeric === false ? "PIN set · Letters & numbers" : "PIN set";
  const pinNote = pin && !status.passcode
    ? "This device confirms with a Parachute PIN, and none is kept here now. Set a new one with your recovery key."
    : !status.passcode
      ? "6 or more digits, or letters and numbers, of your own: not this device's screen lock. Choose Parachute PIN above to confirm with it."
      : status.pin_short
        ? "Change it to one of 6 or more characters so it can confirm on its own."
        : pin ? "It confirms everything on this device." : "Not asked while this device confirms with its own unlock. To confirm everything with it, choose Parachute PIN above.";
  const pinWhere = status.passcode && !status.pin_short ? pinWhereWords(status, showJoin) : null;
  const sheetDone = (msg: string) => { setSheet(null); setDone(msg); void refresh(native); levelsChanged(); };
  return (
    <section className="card security" aria-labelledby="s-security">
      <h3 id="s-security">Security</h3>
      <p className="small security-intro">How Parachute checks it's you before it acts for you. A stricter choice takes effect with a tap. A looser one asks {asks} first. Your other devices follow either way.</p>
      <div className="levels-row">
        <div className="levels-label"><span>Confirm with</span><span className="small quiet">{pin ? "Your Parachute PIN, every time. This device's screen lock is never used." : hasDeviceUnlock() ? "This device's fingerprint, face or screen lock." : "Parachute's own Approve or Cancel window, which asks no secret. To confirm with one only you know, choose Parachute PIN."}</span></div>
        <span className="levels-choices" role="group" aria-label="Confirm with">
          {CONFIRM.map(({ c, label }) => <button key={c} type="button" aria-pressed={status.confirm === c} onClick={() => confirmWith(c)}>{label}</button>)}
        </span>
      </div>
      <div className="levels-row">
        <div className="levels-label"><span>Lock after</span><span className="small quiet">{shown.idle === 0 ? "Parachute stays open while this device is unlocked." : `Parachute locks when left untouched for ${idleWords(shown.idle)}. ${pin ? "Your PIN" : "Your unlock"} opens it.`}</span></div>
        <span className="levels-choices" role="group" aria-label="Lock after">
          {IDLE_CHOICES.map((m) => <button key={m} type="button" aria-pressed={shown.idle === m} onClick={() => choose({ ...cur, idle: m })}>{idleWords(m)}</button>)}
          {!IDLE_CHOICES.includes(shown.idle as (typeof IDLE_CHOICES)[number]) && <button type="button" aria-pressed="true">{idleWords(shown.idle)}</button>}
        </span>
        {canLock && <button type="button" className="quiet-button lock-now" onClick={lockedNow}>Lock now</button>}
      </div>
      {rows.map((r) => (
        <div className="levels-row" key={r.key}>
          <div className="levels-label"><span>{r.label}</span><span className="small quiet">{r.note(shown[r.key], pin)}</span></div>
          {!r.choices.length
            ? <span className="levels-always" role="group" aria-label={r.label}>{pin ? "Always Parachute PIN" : "Always unlock"}</span>
            : <span className="levels-choices" role="group" aria-label={r.label}>
              {r.choices.map((c) => <button key={c} type="button" aria-pressed={shown[r.key] === c} onClick={() => choose({ ...cur, [r.key]: c })}>{words[c]}</button>)}
            </span>}
        </div>
      ))}
      {pending && !pinSheet && <form className="levels-confirm" onSubmit={(e) => { e.preventDefault(); run(lowerCall(pending, null), LOWERED); }}>
        <span className="small"><strong>Less careful: {lessCareful(pending)}.</strong> Asks {asks}, and is signed for your other devices.</span>
        <span className="row-buttons">
          <button type="submit" className="primary">Change</button>
          <button type="button" className="quiet-button" onClick={() => setPending(null)}>Cancel</button>
        </span>
      </form>}
      <div className="levels-row pin-row">
        <div className="levels-label"><span>Parachute PIN <span className={status.passcode ? "pin-badge on" : "pin-badge"}>{pinStatus}</span></span><span className="small quiet">{pinNote}</span></div>
        {pinWhere && (
          <div className="pin-where">
            <p className="small"><strong>{pinWhere.asks}</strong></p>
            <p className="small quiet">{pinWhere.lock}</p>
          </div>
        )}
        {pin && !status.passcode
          ? <PinReset native={native} onDone={() => { setDone("New PIN kept."); void refresh(native); }} />
          : <span className="row-buttons">
            {!status.passcode
              ? <button type="button" className="primary" onClick={() => { say(); setSheet({ mode: "set", confirm: false }); }}>Set a PIN</button>
              : <>
                <button type="button" className="secondary" onClick={() => { say(); setSheet({ mode: "change", confirm: false }); }}>Change PIN</button>
                {!pin && <button type="button" className="secondary" onClick={() => { say(); setSheet({ mode: "remove", confirm: false }); }}>Remove</button>}
                {!forgot && <button type="button" className="link-button" onClick={() => { say(); setForgot(true); }}>Forgot PIN?</button>}
              </>}
          </span>}
        {status.passcode && forgot && <PinReset native={native} onDone={() => { setForgot(false); setDone("New PIN kept."); void refresh(native); }} onCancel={() => setForgot(false)} />}
      </div>
      <div className="security-say">
        {done && <p className="small" role="status">{done}</p>}
        {error && <p className="error" role="alert">{error}</p>}
      </div>
      {sheet && <PinSetupSheet native={native} mode={sheet.mode} confirm={sheet.confirm} short={status.pin_short} numeric={status.pin_numeric !== false}
        onDone={sheetDone} onCancel={() => setSheet(null)} />}
    </section>
  );
}
