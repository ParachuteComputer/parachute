// What the shell draws over a running applet, outside its frame (docs/design/KEYRING.md): its one approval sheet (every
// per-action approval, and the Vault's own asks), the sheet a secret is typed on (the value never enters the frame),
// and the shell's own line when an approval went through on an earlier unlock. Every word is the app's; what comes from
// the agent's request is shown as the agent's, and anything the applet wrote is quoted as the applet's.
import { useSheetBack } from "../shell/nativeBack";
import { useCallback, useEffect, useRef, useState } from "react";
import type { SecretView } from "../services/native";
import type { Allowance, ApprovalAsk, Queue, Shell } from "../services/broker";
import { onScreen } from "../shell/appDeps";
import { useSettledPress } from "../ui/press";
import { Glyph } from "../ui/Glyph";

/** A question the shell asks over an applet, in its own words, before something the applet can't take back for the
 *  person (Vault's publish, revoke, read only: applet/modules/vaults.ts). The applet can't draw it or answer it. */
export type Confirm = { title: string; body: string; act: string };
/** The applet the sheets are over, as the shell's own record names it (never the frame's word). */
export type Over = { name: string; glyph: string };
type Answer = "yes" | "all" | "no";
/** One approval on the shell's sheet: `lead` said first (Rust's title of a checked card, or the shell's own question),
 *  `body` what it is, `quote` the applet's own words (a bot's message), `queue` its other open cards. */
type Approving = { act: string; lead?: string; body: string; quote?: string; queue?: Queue; done: (x: Answer | null) => void;
  /** The dialog's accessible name when it isn't "«Applet» asks": a Vault ask's own question. */
  label?: string };

/** Parachute's approval sheet: one for every per-action approval (a card, a held send, a join, a bot's message) and the
 *  Vault's own asks. Over the whole app, its bars too (a scrim the applet's frame can't draw over); the focus starts on
 *  Cancel; Approve (and Approve all) count only for a press begun 0.7 s after it showed, and look it until then. */
export function ApprovalSheet({ a, over }: { a: Approving; over: Over }) {
  const cancel = useRef<HTMLButtonElement>(null);
  // a tap that was on its way when the sheet came up doesn't answer it
  const press = useSettledPress(700);
  useEffect(() => { cancel.current?.focus(); }, [a]);
  useSheetBack(() => a.done("no"));
  const all = a.queue?.all ?? [];
  const settling = press.armed ? "" : " settling";
  return (
    <div className="sheet-scrim sheet-over-frames approval-scrim" role="presentation">
      <section className="sheet approval-sheet" role="dialog" aria-modal="true" aria-label={a.label ?? `${over.name} asks`}>
        <h2 className="approval-head"><span aria-hidden="true"><Glyph g={over.glyph} /></span> {over.name} asks
          {a.queue && a.queue.of > 1 && <span className="approval-count quiet">1 of {a.queue.of}</span>}</h2>
        {a.lead && <p><strong>{a.lead}</strong></p>}
        <p>{a.body}</p>
        {a.quote && <figure className="approval-said"><figcaption className="quiet">{over.name} says:</figcaption><blockquote>{a.quote}</blockquote></figure>}
        {all.length > 1 && <div className="approval-all">
          <p className="quiet">Approve all {all.length} takes this one and {all.length === 2 ? "this routine request" : `these ${all.length - 1} routine requests`}, with one unlock:</p>
          <ol>{all.slice(1).map((x, i) => <li key={i}>{x.reason}</li>)}</ol>
        </div>}
        <div className="grant-actions approval-actions">
          <button ref={cancel} type="button" className="quiet-button" onClick={() => a.done("no")}>Cancel</button>
          {all.length > 1 && <button type="button" className={`secondary${settling}`} {...press.bind} onClick={(e) => { if (press.counts(e)) a.done("all"); }}>Approve all {all.length}</button>}
          <button type="button" className={`primary${settling}`} {...press.bind} onClick={(e) => { if (press.counts(e)) a.done("yes"); }}>{a.act}</button>
        </div>
      </section>
    </div>
  );
}

/** A key just made, shown once on the shell's own sheet (vaults.giveKey): the applet never sees its secret. */
export type Reveal = { name: string; vault: string; token: string; address: string; until: string };
type Revealing = Reveal & { done: () => void };

function RevealSheet({ r }: { r: Revealing }) {
  const done = useRef<HTMLButtonElement>(null);
  const [said, setSaid] = useState<string | null>(null);
  // Escape and the phone's Back do what Done does (the secret is gone from the screen either way)
  useEffect(() => { done.current?.focus(); }, [r]);
  useSheetBack(() => r.done());
  const copy = (text: string, what: string) => void (navigator.clipboard?.writeText(text) ?? Promise.reject(new Error("no clipboard")))
    .then(() => setSaid(`${what} copied.`), () => setSaid(`Press and hold the ${what.toLowerCase()} to select it.`));
  const until = (() => { try { return new Date(r.until).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" }); } catch { return r.until; } })();
  return (
    <div className="sheet-scrim sheet-over-frames" role="presentation">
      <section className="sheet" role="dialog" aria-modal="true" aria-label={`${r.name}'s key`}>
        <h2>{r.name}'s key</h2>
        <p>Give it to {r.name} now: Parachute doesn't keep it and won't show it again. It reaches {r.vault} until {until}, or until you end it in Sharing.</p>
        <p className="reveal-secret" data-secret>{r.token}</p>
        <p>Its address, with the key sent as a Bearer token:</p>
        <p className="reveal-secret">{r.address}</p>
        {said && <p role="status">{said}</p>}
        <div className="grant-actions">
          <button type="button" className="quiet-button" onClick={() => copy(r.token, "Key")}>Copy key</button>
          <button type="button" className="quiet-button" onClick={() => copy(r.address, "Address")}>Copy address</button>
          <button ref={done} type="button" className="primary" onClick={() => r.done()}>Done</button>
        </div>
      </section>
    </div>
  );
}

type Asking = { view: SecretView; done: (value: string | null) => void };
type Trusting = { applet: string; key: string; done: (name: string | null) => void };
type Coding = { what: string; wrong: string | null; done: (code: string | null) => void };

/** This device's passcode, asked by the shell over the applet when the level of what it asks says so
 *  (src-tauri/src/levels.rs). Rust checks it; the applet never sees it. The device unlock follows. */
export function PasscodeSheet({ c }: { c: Coding }) {
  const [code, setCode] = useState("");
  return (
    <div className="sheet-scrim sheet-over-frames" role="presentation">
      <section className="sheet" role="dialog" aria-modal="true" aria-label="Your passcode">
        <h2>Your passcode</h2>
        <p>{c.what}</p>
        <form onSubmit={(e) => { e.preventDefault(); if (code) { const x = code; setCode(""); c.done(x); } }}>
          <label className="secret-field">
            <span className="quiet">This device's passcode, then its unlock</span>
            {/* a wrong passcode: the box again, empty and in focus, the sheet itself staying where it is */}
            <input key={c.wrong ?? ""} type="password" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" autoFocus aria-label="Your passcode" />
          </label>
          {c.wrong && <p className="error" role="alert">{c.wrong}</p>}
          <div className="grant-actions">
            <button type="button" className="quiet-button" onClick={() => { setCode(""); c.done(null); }}>Cancel</button>
            <button type="submit" className="primary" disabled={!code}>Continue</button>
          </div>
        </form>
      </section>
    </div>
  );
}

/** Whether to trust a key for approvals on this device, asked by the shell (never the applet's words): which applet
 *  shows a card signed by it, the whole key, and the name the person gives it. The device unlock follows (Rust). */
function TrustSheet({ t }: { t: Trusting }) {
  const [name, setName] = useState("");
  return (
    <div className="sheet-scrim sheet-over-frames" role="presentation">
      <section className="sheet" role="dialog" aria-modal="true" aria-label="Trust a key for approvals">
        <h2>Trust a key for approvals?</h2>
        <p>{t.applet} shows a card signed by this key, which it names for approvals. Trusted, it can ask this device for approvals and secrets.</p>
        <p className="trust-key"><code>{t.key}</code></p>
        <p className="quiet">Trust it only if you know whose key this is, such as your agent's.</p>
        <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) t.done(name.trim()); }}>
          <label className="secret-field">
            <span className="quiet">Whose key is it?</span>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoComplete="off" placeholder="A name for it" />
          </label>
          <div className="grant-actions">
            <button type="button" className="quiet-button" onClick={() => t.done(null)}>Cancel</button>
            <button type="submit" className="primary" disabled={!name.trim()}>Trust it</button>
          </div>
        </form>
      </section>
    </div>
  );
}

/** How long a tap lasts: the browser's user activation, and so one tap's allowance. */
const TAP_MS = 5000;

/** The taps in this applet, each good for one approve and one card deny (docs/design/KEYRING.md "Approving inside an
 *  applet"). `tap`: live user activation with the focus in its own frame, while its screen is in front. `true`: a fresh
 *  tap, used up now. "spent": that tap paid for a call a moment ago, so the shell's own sheet asks (the person's press
 *  on it pays). "again": the same, just after the person said no (a Cancel on a shell sheet, a cancelled unlock), when
 *  nothing may ask again for the tap's few seconds. `pressed`: a press on a shell sheet, or a cancelled unlock
 *  (`no`): it is a new activation of the page, which must not pass as a fresh tap in the applet. */
export function useTaps(frame: () => HTMLIFrameElement | null) {
  const spent = useRef<Record<Allowance, number>>({ approve: -Infinity, deny: -Infinity });
  const shut = useRef(-Infinity);
  const tap = useCallback((allowance: Allowance = "approve"): boolean | "spent" | "again" => {
    const active = (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation?.isActive === true;
    const f = frame();
    if (!active || !f || !onScreen(f) || document.activeElement !== f) return false;
    const t = performance.now();
    if (t - spent.current[allowance] >= TAP_MS) { spent.current[allowance] = t; return true; }
    return t - shut.current < TAP_MS ? "again" : "spent";
  }, [frame]);
  const pressed = useCallback((no: boolean) => {
    const t = performance.now();
    spent.current = { approve: t, deny: t };
    if (no) shut.current = t;
  }, []);
  return { tap, pressed };
}

const until = (s: number) => new Date(s * 1000).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

function SecretSheet({ asking, onDone }: { asking: Asking; onDone: (v: string | null) => void }) {
  const [value, setValue] = useState("");
  const [shown, setShown] = useState(false);
  const v = asking.view;
  const send = () => { const x = value; setValue(""); onDone(x); };
  return (
    <div className="sheet-scrim sheet-over-frames" role="presentation">
      <section className="sheet secret-sheet" role="dialog" aria-modal="true" aria-label={`${v.requester} asks for a secret`}>
        <h2>{v.requester} asks for a secret</h2>
        <p><strong>{v.label}</strong></p>
        {v.purpose && <p className="quiet">{v.purpose}</p>}
        <p className="quiet">{v.requester} says it keeps it in {v.store} for {v.keep_days} {v.keep_days === 1 ? "day" : "days"}. Sealed with your key, only {v.requester} can open it. The applet never sees it. Asked until {until(v.expires)}.</p>
        <form onSubmit={(e) => { e.preventDefault(); if (value) send(); }}>
          <label className="secret-field">
            <span className="quiet">The secret</span>
            <input type={shown ? "text" : "password"} value={value} onChange={(e) => setValue(e.target.value)} onBlur={() => setShown(false)} autoComplete="off" autoCapitalize="off" spellCheck={false} maxLength={16384} placeholder="Paste or type it here" />
          </label>
          <div className="grant-actions">
            <button type="button" className="quiet-button" onClick={() => setShown((s) => !s)}>{shown ? "Hide" : "Show"}</button>
            <button type="button" className="quiet-button" onClick={() => { setValue(""); onDone(null); }}>Cancel</button>
            <button type="submit" className="primary" disabled={!value}>Send sealed</button>
          </div>
        </form>
      </section>
    </div>
  );
}

/** The shell's half of an applet's approvals: its tap, its sheets, its line. `ui` goes over the frame. Every press on
 *  one of these sheets restarts the tap's few seconds (`pressed`), and a Cancel shuts the sheets for them. */
export function useShellSheets(frame: () => HTMLIFrameElement | null, over: () => Over = () => ({ name: "This applet", glyph: "·" })) {
  const { tap, pressed } = useTaps(frame);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [trusting, setTrusting] = useState<Trusting | null>(null);
  const [coding, setCoding] = useState<Coding | null>(null);
  const [approving, setApproving] = useState<Approving | null>(null);
  const [line, setLine] = useState<string | null>(null);
  const [revealing, setRevealing] = useState<Revealing | null>(null);
  // the one shown now: a second replaces it (the first's caller is answered), and a cancel ends it
  const revealRef = useRef<Revealing | null>(null);
  useEffect(() => { if (!line) return; const t = setTimeout(() => setLine(null), 6000); return () => clearTimeout(t); }, [line]);
  // an open sheet answers "cancelled" when the screen goes
  const open = useRef<Asking | Trusting | Coding | Approving | null>(null);
  /** Open the approval sheet, one at a time, only over a screen the person is looking at (else `busy`). Any press on it
   *  starts the tap's 5 seconds again, and a Cancel shuts the sheets for them. */
  const sheet = (q: Omit<Approving, "done">, done: (x: Answer | "busy") => void) => {
    const f = frame();
    if (open.current || !f || !onScreen(f)) { done("busy"); return; }
    const c: Approving = { ...q, done: (x) => { open.current = null; setApproving(null); pressed(x !== "yes" && x !== "all"); done(x ?? "no"); } };
    open.current = c;
    setApproving(c);
  };
  useEffect(() => () => { open.current?.done(null); }, []);
  const shell: Shell = {
    tap,
    secret: (view) => new Promise((done) => {
      // one at a time, and never for a screen that is hidden (kept running, shell/kept.tsx): it would wait there unseen
      const f = frame();
      if (open.current || !f || !onScreen(f)) { done(null); return; }
      const a = { view, done: (x: string | null) => { open.current = null; setAsking(null); pressed(x === null); done(x); } };
      open.current = a;
      setAsking(a);
    }),
    say: (text) => setLine(text),
    trust: ({ applet, key }) => new Promise((done) => {
      const f = frame();
      if (open.current || !f || !onScreen(f)) { done(null); return; }
      const t = { applet, key, done: (x: string | null) => { open.current = null; setTrusting(null); pressed(x === null); done(x); } };
      open.current = t;
      setTrusting(t);
    }),
    passcode: ({ what, wrong }) => new Promise((done) => {
      const f = frame();
      if (open.current || !f || !onScreen(f)) { done(null); return; }
      const c = { what, wrong, done: (x: string | null) => { open.current = null; setCoding(null); pressed(x === null); done(x); } };
      open.current = c;
      setCoding(c);
    }),
    // an approval (or denial) on the shell's own sheet, in its words and Rust's: a second one inside one tap's few
    // seconds, one Rust wouldn't pass with nothing on screen, or one with others from this applet waiting
    approve: ({ act, lead, what, quote, queue }: ApprovalAsk) => new Promise((done) => sheet({ act, lead, body: what, quote, queue }, done)),
    cancelled: () => pressed(true),
  };
  /** The shell's own yes or no on its approval sheet, over a screen the person is looking at, after their tap in it
   *  (one tap, one question). */
  const confirm = (q: Confirm): Promise<"yes" | "no" | "untapped"> => new Promise((done) => {
    const f = frame();
    if (open.current || !f || !onScreen(f)) { done("no"); return; }
    // a live tap is enough: the sheet itself is the one answer (a tap spent on an earlier one doesn't make it wait)
    if (tap() === false) { done("untapped"); return; }
    sheet({ act: q.act, lead: q.title, body: q.body, label: q.title }, (x) => done(x === "yes" ? "yes" : "no"));
  });
  /** Show a key's secret once, over the screen; resolves when the person is done with it. */
  const reveal = (r: Reveal): Promise<void> => new Promise((done) => {
    revealRef.current?.done();
    const x: Revealing = { ...r, done: () => { if (revealRef.current === x) { revealRef.current = null; setRevealing(null); } pressed(false); done(); } };
    revealRef.current = x;
    setRevealing(x);
  });
  const ui = <>
    {approving && <ApprovalSheet a={approving} over={over()} />}
    {revealing && <RevealSheet key={revealing.token} r={revealing} />}
    {asking && <SecretSheet asking={asking} onDone={asking.done} />}
    {trusting && <TrustSheet t={trusting} />}
    {coding && <PasscodeSheet c={coding} />}
    {line && <p className="shell-line" role="status">{line}</p>}
  </>;
  // the screen hid (kept running, shell/kept.tsx): an open sheet answers "cancelled", as when the screen goes
  const cancel = () => { open.current?.done(null); revealRef.current?.done(); };
  return { shell, ui, cancel, confirm, reveal };
}
