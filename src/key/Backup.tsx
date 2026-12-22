// Back up your key (DESIGN-t570.md B): the recovery key, shown only when the person asks, in plain words. It is held in
// this component while it shows (or waits to) and nowhere else (no storage, no log, no address, no error), hidden again after
// two minutes and when the screen goes. Copy tries to clear the clipboard a minute later if the key is still what it
// holds; a webview may refuse to read the clipboard back, so the words never promise it. On Android the window is kept
// private (no screenshot, recording or recent-apps picture) only while the key is on screen: turned on before it shows,
// off once it's hidden (Hide, the two minutes, leaving the screen). Leaving the app hides it too; the window stays private
// until the app is back, so the recent-apps picture taken on the way out never holds it. A key that comes back while
// the app isn't in front (the device unlock's own screen, on older Android) waits, undrawn and private, until it is.
import { PinField } from "../shell/pin";
import { useEffect, useRef, useState } from "react";
import { backupKey, errorText, keyBackedUp, screenPrivate } from "./key";
import { nativeNow } from "../services/native";

/** How long the recovery key stays on screen. */
export const SHOWN_MS = 120_000;
/** When a copied recovery key is cleared from the clipboard, where the clipboard can be read back to check it's ours. */
export const CLIPBOARD_MS = 60_000;

const TOO_LATE = "Two minutes passed, so it wasn't shown.";
const said = (e: unknown) => (e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : errorText(e, "It didn't show."));

/** `fresh`: right after Make your key (the step ends with I saved it, or Later). Otherwise Settings' Back up your key,
 *  which ends with Done (`onClose`), and offers I saved it too when `onSaved` is given (a key made here and not backed up
 *  yet). */
export function BackUp({ fresh = false, onDone, onSaved, onClose }: { fresh?: boolean; onDone?: (saved: boolean) => void; onSaved?: () => void; onClose?: () => void }) {
  const [shown, setShown] = useState<string | null>(null);
  const [ever, setEver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asksPasscode, setAsksPasscode] = useState(false);
  const [passcode, setPasscode] = useState("");
  const [copied, setCopied] = useState(false);
  const [check, setCheck] = useState("");
  const tail = useRef("");
  const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // this device's Parachute PIN, when it confirms here (key.rs `key_backup`; a PIN kept on a device that confirms with its
  // unlock isn't asked): asked from the start in Settings; in the step after Make your key only once the shell asks for it
  // (its 10 minutes over), and always when the shell says it's needed
  const [pinConfirms, setPinConfirms] = useState(false);
  useEffect(() => { void nativeNow().then((n) => n?.levelsStatus()).then((s) => setPinConfirms(s?.confirm === "pin"), () => undefined); }, []);
  useEffect(() => { if (!fresh && pinConfirms) setAsksPasscode(true); }, [fresh, pinConfirms]);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; clearTimeout(hideTimer.current); }; }, []);

  const hide = () => { clearTimeout(hideTimer.current); showing.current = false; setShown(null); setCopied(false); };
  // the app is away with a key that was showing (hidden now) or that came back meanwhile (waiting, never drawn): the
  // window private until the app is back
  const [away, setAway] = useState(false);
  const showing = useRef(false);
  showing.current = shown !== null;
  // a key that came back while the page was hidden (the device unlock may be its own screen, Android 10 and older, and
  // answer before the app is in front again): kept here, undrawn, the window private, until the page is seen. Its two
  // minutes run from when it came: past them it is dropped, never drawn; within them it shows for what is left. Where
  // the webview pauses timers in the background, it stays in this component's memory until the app is back.
  const waiting = useRef<{ text: string; until: number } | null>(null);
  // whether this screen holds the window private (set before it asks for the key, cleared when it lets go)
  const madePrivate = useRef(false);
  const heldAway = useRef(false);
  const release = () => { madePrivate.current = false; void screenPrivate(false); };
  const draw = (text: string, ms = SHOWN_MS) => {
    showing.current = true; // before the render, so leaving the app right now still hides it
    tail.current = text.slice(-6);
    setShown(text); setEver(true);
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(hide, ms);
  };
  const wait = (text: string) => {
    waiting.current = { text, until: Date.now() + SHOWN_MS };
    heldAway.current = true;
    setAway(true);
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => { if (waiting.current) { waiting.current = null; setError(TOO_LATE); } }, SHOWN_MS);
  };
  useEffect(() => {
    const seen = () => {
      if (document.visibilityState === "hidden") { if (showing.current) { heldAway.current = true; setAway(true); hide(); } return; }
      const w = waiting.current, held = heldAway.current;
      waiting.current = null; heldAway.current = false;
      if (w && w.until > Date.now()) draw(w.text, Math.min(SHOWN_MS, w.until - Date.now()));
      else if (w) { release(); setError(TOO_LATE); }
      // nothing to show: let go here, not only through the effect, which never ran if `away` wasn't drawn meanwhile
      else if (held) release();
      setAway(false);
    };
    document.addEventListener("visibilitychange", seen);
    // the screen goes: whatever was kept or shown goes with it, and the window lets go if this screen made it private
    return () => { document.removeEventListener("visibilitychange", seen); waiting.current = null; if (madePrivate.current) release(); };
  }, []);
  const secret = shown !== null || away;
  useEffect(() => {
    if (!secret) return;
    void screenPrivate(true);
    return release;
  }, [secret]);

  async function show() {
    setBusy(true); setError(null);
    let text: string | null = null;
    try {
      madePrivate.current = true;
      await screenPrivate(true); // before the key can be drawn
      text = await backupKey(asksPasscode && passcode ? passcode : null, fresh);
      if (!mounted.current) return;
      setPasscode("");
      if (document.visibilityState === "hidden") wait(text); else draw(text);
    } catch (e) {
      text = null;
      setError(said(e));
      if (e && typeof e === "object" && (e as { code?: unknown }).code === "passcode") setAsksPasscode(true);
    } finally {
      // nothing showing (refused, or the screen went meanwhile): private no longer
      if (text === null || !mounted.current) release();
      if (mounted.current) setBusy(false);
    }
  }
  const saved = () => { hide(); keyBackedUp(); };
  function copy(text: string) {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      // cleared a minute later, only if it still holds the key (never someone's later copy)
      setTimeout(() => { void navigator.clipboard?.readText?.().then((now) => (now === text ? navigator.clipboard.writeText("") : undefined)).catch(() => undefined); }, CLIPBOARD_MS);
    }, () => setError("It couldn't be copied. Select it and copy it yourself."));
  }
  const checked = check.trim().length >= 6 ? check.trim() === tail.current : null;

  return (
    <div className="stack">
      <p>Your recovery key is the only way to get this key back if this device is lost. Keep it somewhere private, like a password manager. Anyone who has it can act as you.</p>
      {shown ? <>
        <code className="recovery-key" aria-label="Your recovery key">{shown}</code>
        <div className="row-buttons">
          <button type="button" className="secondary" onClick={() => copy(shown)}>{copied ? "Copied" : "Copy"}</button>
          <button type="button" className="quiet-button" onClick={hide}>Hide</button>
        </div>
        <p className="quiet small">Other apps can read the clipboard. Once it's saved, copy something else over it. The key hides itself within two minutes.</p>
      </> : <>
        {asksPasscode && <label className="field"><span>Your Parachute PIN</span><PinField value={passcode} onChange={setPasscode} label="Your Parachute PIN" /></label>}
        <button type="button" className={fresh ? "primary" : "secondary"} disabled={busy || (asksPasscode && !passcode)} onClick={() => void show()}>{ever ? "Show it again" : "Show my recovery key"}</button>
      </>}
      {ever && <label className="field">
        <span>Check you have it: type its last 6 characters</span>
        <input autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} maxLength={6} value={check} onChange={(e) => setCheck(e.target.value)} />
      </label>}
      {checked !== null && <p className={checked ? "small" : "error small"} role="status">{checked ? "That's it." : "Not quite. Look again."}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {fresh && <div className="row-buttons">
        <button type="button" className="primary" disabled={!ever} onClick={() => { saved(); onDone?.(true); }}>I saved it</button>
        <button type="button" className="quiet-button" onClick={() => { hide(); onDone?.(false); }}>Later</button>
      </div>}
      {fresh && <p className="quiet small">Later is in Settings → You → Your key.</p>}
      {!fresh && (onSaved || onClose) && <div className="row-buttons">
        {onSaved && <button type="button" className="primary" disabled={!ever} onClick={() => { saved(); onSaved(); }}>I saved it</button>}
        {onClose && <button type="button" className="quiet-button" onClick={() => { hide(); onClose(); }}>Done</button>}
      </div>}
    </div>
  );
}
