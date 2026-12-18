// The Parachute PIN, asked over the whole app (docs/design/KEYRING.md "Parachute PIN"; src-tauri/src/pin.rs). Rust
// refuses with the code `passcode` (the PIN's old name on the wire) when an action needs it; the shell asks for it on its
// own sheet and calls again with it. Over a running applet the sheet is that screen's (views/ShellSheets.tsx); anywhere
// else (Settings, taking an approval back, a key trusted) it is this one, mounted once (`PinHost`). The same sheet both
// ways. Rust checks the PIN; nothing here keeps it.
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { nativeNow, type Native } from "../services/native";
import { holdNativeBack } from "./nativeBack";
import type { LevelsStatus } from "./levelRules";

export type PinAsk = { what: string; wrong: string | null };
type Asking = PinAsk & { done: (code: string | null) => void };

/** Rust's refusal that asks for the PIN (pin.rs ASKS_PIN). */
export const ASKS_PIN = "passcode";
/** The person cancelled the PIN sheet: nothing was done. */
export const PIN_CANCELLED = "pin_cancelled";
const codeOf = (e: unknown) => (e && typeof e === "object" && "code" in e ? (e as { code: unknown }).code : null);
const messageOf = (e: unknown) => (e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : null);

/** A native call that may need the Parachute PIN: tried with `first` (one typed on the screen itself, or none), then
 *  with what the person types on a PIN sheet (`ask`), until it passes, they cancel, or five tries (Rust then makes them
 *  wait). A cancel rejects with `PIN_CANCELLED`. */
export async function withPin<T>(ask: (a: PinAsk) => Promise<string | null>, what: string, call: (pin: string | null) => Promise<T>, first: string | null = null): Promise<T> {
  let typed = first;
  let wrong: string | null = null;
  for (let i = 0; ; i++) {
    try { return await call(typed); } catch (e) {
      if (codeOf(e) !== ASKS_PIN || i >= 5) throw e;
      // after a wrong one Rust's words; before any, only a wait still running (Rust's "Too many wrong PINs…")
      const said = messageOf(e);
      if (typed !== null) wrong = said ?? "That PIN isn't it.";
      else if (said?.startsWith("Too many wrong PINs")) wrong = said;
      typed = await ask({ what, wrong });
      if (typed === null) throw { code: PIN_CANCELLED, message: "Cancelled: nothing was done." };
    }
  }
}

let show: ((a: Asking) => void) | null = null;
let open = false;
/** The app's own PIN sheet: what the person typed, or null (cancelled; another is open; none is mounted). */
export function askPin(a: PinAsk): Promise<string | null> {
  return new Promise((done) => {
    if (!show || open) { done(null); return; }
    open = true;
    show({ ...a, done: (x) => { open = false; done(x); } });
  });
}
/** `withPin` on the app's own sheet. */
export const withAppPin = <T,>(what: string, call: (pin: string | null) => Promise<T>, first: string | null = null) => withPin(askPin, what, call, first);

/** This device's levels status, read once for a sheet or screen (null until read, or with no native side). */
export function useLevelsStatus(): LevelsStatus | null {
  const [s, setS] = useState<LevelsStatus | null>(null);
  useEffect(() => { let on = true; void nativeNow().then((n) => n?.levelsStatus()).then((x) => { if (on && x) setS(x); }, () => undefined); return () => { on = false; }; }, []);
  return s;
}

const PIN_MAX = 32;
const PIN_TEXT_MAX = 64;
/** A numbers-only PIN: 6 to 32 ASCII digits (pin.rs `is_digits`). */
export const PIN_OK = /^\d{6,32}$/;
/** A letters & numbers PIN: 6 to 64 printable characters, not blank (pin.rs `new_ok`). */
export const PIN_TEXT_OK = /^(?!\s+$)[^\p{Cc}]{6,64}$/u;
/** At most `PIN_TEXT_MAX` characters, never half of one. */
export const textPinCut = (v: string) => Array.from(v).slice(0, PIN_TEXT_MAX).join("");
export type PinKind = "numeric" | "text";
const PIN_MIN = 6;
const KEYPAD_DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"] as const;
const LONG_PRESS_MS = 550;

/** Whether the kept PIN needs the full text keyboard (a letters & numbers PIN, or a legacy short passcode). */
export const isPinTextMode = (s: LevelsStatus | null) => Boolean(s && (s.pin_short || s.pin_numeric === false));

const supportsTextSecurity = () => typeof CSS !== "undefined" && Boolean(CSS.supports?.("-webkit-text-security", "disc"));
/** Touch / coarse-pointer devices (phones, tablets, Daylight): suppress OS keyboard when the on-sheet keypad is active. */
export const isCoarsePointer = () => typeof window !== "undefined" && Boolean(window.matchMedia?.("(pointer: coarse)").matches);

/** The PIN's field. Digits: `type="tel"` masked with `-webkit-text-security` with `inputMode="numeric"` and
 *  `pattern="[0-9]*"`, so Android/Daylight/iOS open the numeric keypad instead of a full QWERTY keyboard. Letters &
 *  numbers (`textMode`), or a browser that can't mask a tel box (Firefox): a password box. Forms set `noValidate` so
 *  `pattern` guides the mobile keypad without silent browser validation popups. */
export function pinInput(textMode: boolean, className?: string) {
  if (!textMode && supportsTextSecurity()) {
    return {
      type: "tel" as const,
      inputMode: "numeric" as const,
      pattern: "[0-9]*",
      maxLength: PIN_MAX,
      autoComplete: "off" as const,
      autoCorrect: "off" as const,
      spellCheck: false,
      enterKeyHint: "done" as const,
      className: className ? `${className} pin-masked` : "pin-masked",
    };
  }
  return {
    type: "password" as const,
    inputMode: (textMode ? "text" : "numeric") as "text" | "numeric",
    ...(textMode ? {} : { pattern: "[0-9]*", maxLength: PIN_MAX }),
    autoComplete: "off" as const,
    autoCorrect: "off" as const,
    spellCheck: false,
    enterKeyHint: "done" as const,
    ...(className ? { className } : {}),
  };
}

/** How many digits are in, as dots: six outlines that fill as digits come, one more for each past six (to 32, wrapping
 *  in calm centred rows). Drawn only; the PIN itself is the hidden box beside it. */
export function PinDots({ length }: { length: number }) {
  const n = Math.max(PIN_MIN, Math.min(length, PIN_MAX));
  return (
    <span className="pin-dots" aria-hidden="true" data-count={length}>
      {Array.from({ length: n }, (_, i) => <span key={i} className={i < length ? "pin-dot filled" : "pin-dot"} />)}
    </span>
  );
}

const BackspaceIcon = () => (
  <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M9 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6-7z" />
    <path d="m12 9.5 5 5M17 9.5l-5 5" />
  </svg>
);

/** The 3×4 0–9 keypad on the PIN sheets and the idle lock: digits by tap, the phone's own keyboard never up. Bottom row:
 *  a spacer, 0, Backspace (held: clears every digit). */
export function PinKeypad({ value, onChange, disabled = false }: { value: string; onChange: (next: string) => void; disabled?: boolean }) {
  const held = useRef<{ timer: ReturnType<typeof setTimeout> | null; cleared: boolean }>({ timer: null, cleared: false });
  useEffect(() => () => { if (held.current.timer) clearTimeout(held.current.timer); }, []);
  const append = (d: string) => { if (!disabled && value.length < PIN_MAX) onChange(value + d); };
  const backspace = () => { if (!disabled && value.length > 0) onChange(value.slice(0, -1)); };
  const release = () => { if (held.current.timer) clearTimeout(held.current.timer); held.current.timer = null; };
  // keep focus on the PIN's box when clicking with a mouse so Enter still submits right after clicking digits
  const keepFocus = (e: MouseEvent) => e.preventDefault();
  return (
    <div className="pin-keypad" role="group" aria-label="PIN keypad">
      {KEYPAD_DIGITS.map((d) => (
        <button key={d} type="button" disabled={disabled} onMouseDown={keepFocus} onClick={() => append(d)}>{d}</button>
      ))}
      <span className="pin-key-spacer" aria-hidden="true" />
      <button type="button" disabled={disabled} onMouseDown={keepFocus} onClick={() => append("0")}>0</button>
      <button type="button" className="pin-key-back" aria-label="Backspace" title="Backspace (hold to clear)" disabled={disabled || !value}
        onMouseDown={keepFocus}
        onPointerDown={() => { release(); held.current.cleared = false; held.current.timer = setTimeout(() => { held.current.timer = null; if (disabled) return; held.current.cleared = true; onChange(""); }, LONG_PRESS_MS); }}
        onPointerUp={release} onPointerLeave={release} onPointerCancel={release}
        onKeyDown={() => { held.current.cleared = false; }}
        onContextMenu={(e) => e.preventDefault()}
        onClick={() => { if (held.current.cleared) { held.current.cleared = false; return; } backspace(); }}>
        <BackspaceIcon />
      </button>
    </div>
  );
}

/** Where a PIN is typed: the dots, a line kept for the error or a hint (so nothing jumps), and the keypad. A real box
 *  holds the PIN, out of sight, so a hardware keyboard (digits, Backspace, Enter, Escape), a screen reader and tests
 *  type into it. A PIN kept from before PINs were digits (`short`) gets a plain password box instead, no keypad.
 *  `keypad` false: the dots and the box only (until it is known whether the PIN is digits). `shake` changes on each
 *  wrong try: the dots shake once (not on a still screen). */
export function PinEntry(p: {
  value: string; onChange: (v: string) => void; label: string; short?: boolean; keypad?: boolean;
  error?: string | null; hint?: ReactNode; shake?: number; disabled?: boolean; placeholder?: string;
}) {
  const short = Boolean(p.short);
  const keypad = !short && p.keypad !== false;
  const coarse = isCoarsePointer();
  const box = useRef<HTMLInputElement>(null);
  const props = pinInput(short, short ? "text-input pin-short-input" : "pin-entry-input");
  // in focus on mount and after a wrong try, so a hardware keyboard and Escape reach the sheet at once
  useEffect(() => { box.current?.focus({ preventScroll: true }); }, [p.shake]);
  // digits only once the PIN is known to be digits (the keypad's up): until then a kept letter PIN types as it is
  const set = (v: string) => p.onChange(keypad ? v.replace(/\D/g, "").slice(0, PIN_MAX) : v);
  return (
    <div className={short ? "pin-entry pin-entry-short" : "pin-entry"}>
      <label className="pin-entry-field">
        <input
          ref={box}
          {...props}
          // on a touch screen the phone's keyboard stays down while the keypad is the way in
          inputMode={keypad && coarse ? "none" : props.inputMode}
          aria-label={p.label}
          aria-invalid={p.error ? true : undefined}
          placeholder={short ? p.placeholder : undefined}
          value={p.value}
          onChange={(e) => set(e.target.value)}
          readOnly={p.disabled}
          autoFocus
        />
        {!short && <span key={p.shake ?? 0} className={p.shake ? "pin-dots-wrap shake" : "pin-dots-wrap"}><PinDots length={p.value.length} /></span>}
      </label>
      <p className={p.error ? "pin-entry-say error" : "pin-entry-say quiet"} role={p.error ? "alert" : undefined}>{p.error ?? p.hint ?? " "}</p>
      {keypad && <PinKeypad value={p.value} onChange={set} disabled={p.disabled} />}
    </div>
  );
}

/** A box the PIN this device keeps is typed in: defaults to numeric before `levelsStatus()` resolves so `autoFocus`
 *  never locks in full-text mode, switching to `text` when the kept PIN uses letters & numbers or is a legacy `pin_short`
 *  passcode. */
export function PinField(p: { value: string; onChange: (v: string) => void; label: string; placeholder?: string; className?: string; autoFocus?: boolean }) {
  const s = useLevelsStatus();
  return <input {...pinInput(isPinTextMode(s), p.className)} aria-label={p.label} placeholder={p.placeholder} value={p.value} onChange={(e) => p.onChange(e.target.value)} autoFocus={p.autoFocus} />;
}

/** A bottom sheet over everything (the applet's frame and the bar too): Escape cancels it and goes no further. */
function Sheet({ label, onCancel, children, className }: { label: string; onCancel: () => void; children: ReactNode; className?: string }) {
  // Android's Back closes this sheet, and only it (docs/NAVIGATION.md)
  const cancel = useRef(onCancel);
  cancel.current = onCancel;
  useEffect(() => holdNativeBack(() => cancel.current()), []);
  const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.nativeEvent.isComposing) { e.preventDefault(); e.stopPropagation(); onCancel(); } };
  // on the page itself, so the scrim dims everything, the bar too, wherever the sheet is asked from (an applet's screen)
  return createPortal(
    <div className="sheet-scrim sheet-over-frames pin-scrim" role="presentation">
      <section className={className ? `sheet pin-sheet ${className}` : "sheet pin-sheet"} role="dialog" aria-modal="true" aria-label={label} onKeyDown={esc}>
        <span className="sheet-grip" aria-hidden="true" />
        {children}
      </section>
    </div>,
    document.body,
  );
}

/** The sheet the Parachute PIN is typed on: `what` it is for in the shell's words, and with Confirm with the device's
 *  unlock, that the unlock follows. Over everything, the applet's frame too. */
export function PinSheet({ c }: { c: Asking }) {
  const [code, setCode] = useState("");
  const s = useLevelsStatus();
  const textMode = isPinTextMode(s);
  const cancel = () => { setCode(""); c.done(null); };
  const submit = (e?: FormEvent) => { e?.preventDefault(); if (!code) return; const x = code; setCode(""); c.done(x); };
  return (
    <Sheet label="Your Parachute PIN" onCancel={cancel}>
      <h2>Your Parachute PIN</h2>
      <p className="pin-sheet-what">{c.what}</p>
      <form onSubmit={submit} noValidate>
        <p className="pin-step-what">{s && s.confirm === "unlock" ? "Your PIN, then this device's unlock" : "Your PIN"}</p>
        {/* a wrong PIN: the dots again, empty and in focus, the sheet itself staying where it is */}
        <PinEntry key={c.wrong ?? ""} value={code} onChange={setCode} label="Your Parachute PIN" short={textMode}
          // the keypad once the PIN is known to be digits: a letters & numbers PIN never meets a keypad with no keyboard
          keypad={s !== null && !textMode} placeholder="Your PIN"
          error={c.wrong} shake={c.wrong ? 1 : 0} />
        <div className="pin-actions">
          <button type="submit" className="primary pin-go" disabled={!code}>Continue</button>
          <button type="button" className="quiet-button pin-cancel" onClick={cancel}>Cancel</button>
        </div>
      </form>
    </Sheet>
  );
}

/** Mounted once, in the shell: the PIN sheet `askPin` opens. */
export function PinHost() {
  const [a, setA] = useState<Asking | null>(null);
  useEffect(() => { show = setA; return () => { show = null; }; }, []);
  if (!a) return null;
  return <PinSheet c={{ ...a, done: (x) => { setA(null); a.done(x); } }} />;
}

// ── Set, change or remove the PIN (Settings → Security) ──

export type PinSetup = "set" | "change" | "remove";
type Step = "current" | "choose" | "again";
const STEPS: Record<PinSetup, Step[]> = { set: ["choose", "again"], change: ["current", "choose", "again"], remove: ["current"] };
const codeIs = (e: unknown, c: string) => codeOf(e) === c;

/** Set a PIN (choose it, then again), change it (the one now, a new one, again), or remove it (the one now). `confirm`:
 *  set from Confirm with → Parachute PIN, so on Save this device confirms with it too, in one go. `short` / `numeric`:
 *  whether the PIN kept now uses a full text keyboard. Users choose Numbers only (default) or Letters & numbers when
 *  setting a new PIN. Rust checks and keeps it all. */
export function PinSetupSheet({ native, mode, confirm = false, short = false, numeric = true, onDone, onCancel }: {
  native: Native; mode: PinSetup; confirm?: boolean; short?: boolean; numeric?: boolean; onDone: (said: string) => void; onCancel: () => void;
}) {
  const steps = STEPS[mode];
  const currentText = Boolean(short) || numeric === false;
  const [kind, setKind] = useState<PinKind>(() => (mode === "change" && numeric === false && !short ? "text" : "numeric"));
  const [at, setAt] = useState(0);
  const [now, setNow] = useState("");
  const [first, setFirst] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [shake, setShake] = useState(0);
  const [busy, setBusy] = useState(false);
  const step = steps[at];
  const last = at === steps.length - 1;
  const isText = kind === "text";
  const validNew = isText ? PIN_TEXT_OK.test(first) : PIN_OK.test(first);
  const switchKind = (nextKind: PinKind) => {
    if (busy || nextKind === kind) return;
    setKind(nextKind);
    setFirst("");
    setAgain("");
    setError(null);
  };
  const wrong = (msg: string, to: number) => { setAt(to); setError(msg); setShake((n) => n + 1); };
  const save = async () => {
    setBusy(true); setError(null);
    try {
      if (mode === "remove") { await native.passcodeSet(now, null); onDone("PIN removed."); return; }
      await native.passcodeSet(mode === "change" ? now : null, first);
      if (confirm) {
        try { await native.pinConfirmWith("pin", first); } catch (e) {
          onDone(`PIN set, but it doesn't confirm yet (${(messageOf(e) ?? "that didn't go through").replace(/\.$/, "")}). Choose Parachute PIN under Confirm with to try again.`);
          return;
        }
        onDone("PIN set. This device now confirms with it.");
        return;
      }
      onDone(mode === "change" ? "PIN changed." : "PIN set. To confirm everything with it, choose Parachute PIN under Confirm with.");
    } catch (e) {
      const msg = messageOf(e) ?? String(e);
      // the PIN now was wrong: back to it, empty; anything else (the unlock cancelled, storage), said on this step with
      // what was typed kept, so a second Save never sends an empty PIN for Rust to count as a wrong one
      if (codeIs(e, ASKS_PIN) && steps.includes("current")) { setNow(""); wrong(msg, steps.indexOf("current")); }
      else { if (step === "again") setAgain(""); wrong(msg, at); }
    } finally { setBusy(false); }
  };
  const next = (e?: FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    if (step === "current" && !now) return;
    if (step === "choose" && !validNew) return;
    if (step === "again") {
      if (!again) return;
      if (again !== first) { setAgain(""); wrong("Those didn't match. Try again.", at); return; }
    }
    setError(null);
    if (last) void save(); else setAt(at + 1);
  };
  const back = () => { setError(null); if (step === "again") { setAgain(""); setFirst(""); } if (step === "choose") setFirst(""); setAt(at - 1); };
  const title = mode === "remove" ? "Remove your PIN" : mode === "change" ? "Change your PIN" : "Set a Parachute PIN";
  const n = first.length;
  const unit = isText ? "characters" : "digits";
  const chooseHint = n === 0 ? `6 or more ${unit}` : n < PIN_MIN ? `${n} of 6 ${unit}` : n > (isText ? PIN_TEXT_MAX : PIN_MAX) ? `At most ${isText ? PIN_TEXT_MAX : PIN_MAX} ${unit}` : `${n} ${unit} — tap Next, or keep adding`;
  const what: Record<Step, string> = {
    current: mode === "remove" ? "Enter your PIN to remove it" : "Enter your PIN now",
    choose: mode === "change" ? "Choose a new PIN" : "Choose a Parachute PIN",
    again: "Enter it again",
  };
  const go = step === "current" ? (last ? "Remove PIN" : "Next") : step === "choose" ? "Next" : "Save PIN";
  const ready = step === "current" ? Boolean(now) : step === "choose" ? validNew : Boolean(again);
  return (
    <Sheet label={title} onCancel={onCancel} className="pin-setup">
      <div className="pin-setup-head">
        <h2>{title}</h2>
        {steps.length > 1 && <span className="pin-step quiet">Step {at + 1} of {steps.length}</span>}
      </div>
      {confirm && at === 0 && <p className="pin-sheet-what">This device will confirm actions with this PIN instead of its screen lock.</p>}
      <form onSubmit={next} noValidate>
        <p className="pin-step-what" aria-live="polite">{what[step]}</p>
        {step === "choose" && (
          <div className="levels-choices pin-kind" role="group" aria-label="PIN type">
            <button type="button" aria-pressed={kind === "numeric"} onClick={() => switchKind("numeric")} disabled={busy}>Numbers only</button>
            <button type="button" aria-pressed={kind === "text"} onClick={() => switchKind("text")} disabled={busy}>Letters &amp; numbers</button>
          </div>
        )}
        {step === "current" && <PinEntry key="current" value={now} onChange={(v) => { setNow(v); }} label="Your PIN now" short={currentText} placeholder="Your PIN now" error={error} shake={shake} hint={currentText ? "The PIN you use now" : " "} disabled={busy} />}
        {step === "choose" && <PinEntry key={`choose-${kind}`} value={first} onChange={(v) => setFirst(isText ? textPinCut(v) : v)} label="New PIN" short={isText} placeholder="New PIN" error={error} shake={shake} hint={<span className={validNew ? "pin-ready" : undefined}>{chooseHint}</span>} disabled={busy} />}
        {step === "again" && <PinEntry key={`again-${kind}`} value={again} onChange={(v) => setAgain(isText ? textPinCut(v) : v)} label="New PIN, again" short={isText} placeholder="New PIN, again" error={error} shake={shake} hint={isText ? "The same PIN once more" : "The same digits once more"} disabled={busy} />}
        <div className="pin-actions">
          <button type="submit" className={mode === "remove" ? "primary pin-go danger" : "primary pin-go"} disabled={!ready || busy}>{busy ? "Saving…" : go}</button>
          <span className="pin-actions-row">
            {at > 0 && <button type="button" className="quiet-button" onClick={back} disabled={busy}>Back</button>}
            <button type="button" className="quiet-button pin-cancel" onClick={onCancel} disabled={busy}>Cancel</button>
          </span>
        </div>
      </form>
    </Sheet>
  );
}
