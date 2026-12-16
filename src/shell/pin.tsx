// The Parachute PIN, asked over the whole app (docs/design/KEYRING.md "Parachute PIN"; src-tauri/src/pin.rs). Rust
// refuses with the code `passcode` (the PIN's old name on the wire) when an action needs it; the shell asks for it on its
// own sheet and calls again with it. Over a running applet the sheet is that screen's (views/ShellSheets.tsx); anywhere
// else (Settings, taking an approval back, a key trusted) it is this one, mounted once (`PinHost`). The same sheet both
// ways. Rust checks the PIN; nothing here keeps it.
import { useEffect, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { nativeNow } from "../services/native";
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
const KEYPAD_DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"] as const;

const supportsTextSecurity = () => typeof CSS !== "undefined" && Boolean(CSS.supports?.("-webkit-text-security", "disc"));
/** Touch / coarse-pointer devices (phones, tablets, Daylight): suppress OS keyboard when the on-sheet keypad is active. */
export const isCoarsePointer = () => typeof window !== "undefined" && Boolean(window.matchMedia?.("(pointer: coarse)").matches);

/** The PIN's field. Digits: `type="tel"` masked with `-webkit-text-security`, since Android's WebView opens its full
 *  keyboard for a password box whatever its inputMode. A PIN kept from before PINs were digits (`short`), or a browser
 *  that can't mask a tel box (Firefox): a password box. No `pattern`: it would stop the form without a word. */
export function pinInput(short: boolean, className?: string) {
  if (!short && supportsTextSecurity()) {
    return {
      type: "tel" as const,
      inputMode: "numeric" as const,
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
    inputMode: (short ? "text" : "numeric") as "text" | "numeric",
    ...(short ? {} : { maxLength: PIN_MAX }),
    autoComplete: "off" as const,
    autoCorrect: "off" as const,
    spellCheck: false,
    enterKeyHint: "done" as const,
    ...(className ? { className } : {}),
  };
}

/** Crisp 3×4 0–9 keypad for the PIN sheet and idle-lock cover: tap entry without invoking the OS keyboard. */
export function PinKeypad({ value, onChange, disabled = false }: { value: string; onChange: (next: string) => void; disabled?: boolean }) {
  const append = (d: string) => { if (!disabled && value.length < PIN_MAX) onChange(value + d); };
  const backspace = () => { if (!disabled && value.length > 0) onChange(value.slice(0, -1)); };
  const clear = () => { if (!disabled && value.length > 0) onChange(""); };
  // keep focus on the PIN input when clicking with a mouse so Enter still submits right after clicking digits
  const keepFocus = (e: MouseEvent) => e.preventDefault();
  return (
    <div className="pin-keypad" role="group" aria-label="PIN keypad">
      {KEYPAD_DIGITS.map((d) => (
        <button key={d} type="button" disabled={disabled} onMouseDown={keepFocus} onClick={() => append(d)}>{d}</button>
      ))}
      <button type="button" className="pin-key-action" disabled={disabled || !value} onMouseDown={keepFocus} onClick={clear}>Clear</button>
      <button type="button" disabled={disabled} onMouseDown={keepFocus} onClick={() => append("0")}>0</button>
      <button type="button" className="pin-key-action pin-key-back" aria-label="Backspace" disabled={disabled || !value} onMouseDown={keepFocus} onClick={backspace}>⌫</button>
    </div>
  );
}

/** A box the PIN this device keeps is typed in: defaults to numeric before `levelsStatus()` resolves so `autoFocus`
 *  never locks in full-text mode, switching to `text` only when the kept PIN is a legacy `pin_short` passphrase. */
export function PinField(p: { value: string; onChange: (v: string) => void; label: string; placeholder?: string; className?: string; autoFocus?: boolean }) {
  const s = useLevelsStatus();
  return <input {...pinInput(Boolean(s?.pin_short), p.className)} aria-label={p.label} placeholder={p.placeholder} value={p.value} onChange={(e) => p.onChange(e.target.value)} autoFocus={p.autoFocus} />;
}

/** The sheet the Parachute PIN is typed on: `what` it is for in the shell's words, and with Confirm with the device's
 *  unlock, that the unlock follows. Over everything, the applet's frame too. */
export function PinSheet({ c }: { c: Asking }) {
  const [code, setCode] = useState("");
  const s = useLevelsStatus();
  const short = Boolean(s?.pin_short);
  // the keypad once the PIN is known to be digits: a kept letter passcode never meets a keypad with no keyboard
  const keypad = s !== null && !short;
  const coarse = isCoarsePointer();
  const inputProps = pinInput(short, keypad ? "pin-sheet-input" : undefined);
  const cancel = () => { setCode(""); c.done(null); };
  const submit = () => { if (!code) return; const x = code; setCode(""); c.done(x); };
  return (
    <div className="sheet-scrim sheet-over-frames" role="presentation">
      <section className="sheet pin-sheet" role="dialog" aria-modal="true" aria-label="Your Parachute PIN"
        onKeyDown={(e) => { if (e.key === "Escape" && !e.nativeEvent.isComposing) { e.preventDefault(); e.stopPropagation(); cancel(); } }}>
        <h2>Your Parachute PIN</h2>
        <p>{c.what}</p>
        <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <label className="secret-field">
            <span className="quiet">{s && s.confirm === "unlock" ? "Your PIN, then this device's unlock" : "Your PIN"}</span>
            {/* a wrong PIN: the box again, empty and in focus, the sheet itself staying where it is */}
            <input
              key={c.wrong ?? ""}
              {...inputProps}
              // in focus always (Escape and a hardware keyboard reach the sheet); on a touch screen the phone's keyboard
              // stays down while the keypad is, or may be, the way in
              inputMode={coarse && !short ? "none" : inputProps.inputMode}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              autoFocus
              aria-label="Your Parachute PIN"
            />
          </label>
          {c.wrong && <p className="error" role="alert">{c.wrong}</p>}
          {keypad && <PinKeypad value={code} onChange={setCode} />}
          <div className="grant-actions">
            <button type="button" className="quiet-button" onClick={cancel}>Cancel</button>
            <button type="submit" className="primary" disabled={!code}>Continue</button>
          </div>
        </form>
      </section>
    </div>
  );
}

/** Mounted once, in the shell: the PIN sheet `askPin` opens. */
export function PinHost() {
  const [a, setA] = useState<Asking | null>(null);
  useEffect(() => { show = setA; return () => { show = null; }; }, []);
  if (!a) return null;
  return createPortal(<PinSheet c={{ ...a, done: (x) => { setA(null); a.done(x); } }} />, document.body);
}
