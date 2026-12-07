// Back up your key (DESIGN-t570.md B): the recovery key, shown only when the person asks, in plain words. It is held in
// this component's state while it shows and nowhere else (no storage, no log, no address, no error), hidden again after
// two minutes and when the screen goes. Copy clears the clipboard a minute later if the key is still what it holds.
import { useEffect, useRef, useState } from "react";
import { backupKey, errorText } from "./key";
import { nativeNow } from "../services/native";

/** How long the recovery key stays on screen. */
export const SHOWN_MS = 120_000;
/** How long a copied recovery key stays on the clipboard (when the clipboard can be read back to check it's ours). */
export const CLIPBOARD_MS = 60_000;

const said = (e: unknown) => (e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : errorText(e, "It didn't show."));

/** `fresh`: right after Make your key (the step ends with I saved it, or Later). Otherwise Settings' Back up your key. */
export function BackUp({ fresh = false, onDone }: { fresh?: boolean; onDone?: (saved: boolean) => void }) {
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
  // right after it was made, nothing is asked (key.rs `fresh`); later, this device's passcode when it keeps one
  useEffect(() => { if (!fresh) void nativeNow().then((n) => n?.levelsStatus()).then((s) => setAsksPasscode(!!s?.passcode), () => undefined); }, [fresh]);
  useEffect(() => () => clearTimeout(hideTimer.current), []);

  const hide = () => { clearTimeout(hideTimer.current); setShown(null); setCopied(false); };
  async function show() {
    setBusy(true); setError(null);
    try {
      const text = await backupKey(asksPasscode && passcode ? passcode : null);
      setPasscode("");
      tail.current = text.slice(-6);
      setShown(text); setEver(true);
      clearTimeout(hideTimer.current);
      hideTimer.current = setTimeout(hide, SHOWN_MS);
    } catch (e) { setError(said(e)); } finally { setBusy(false); }
  }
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
        <p className="quiet small">Other apps can read the clipboard. Parachute clears it in a minute if your key is still there. The key hides itself in two minutes.</p>
      </> : <>
        {asksPasscode && <label className="field"><span>Your passcode</span><input type="password" autoComplete="off" value={passcode} onChange={(e) => setPasscode(e.target.value)} /></label>}
        <button type="button" className={fresh ? "primary" : "secondary"} disabled={busy || (asksPasscode && !passcode)} onClick={() => void show()}>{ever ? "Show it again" : "Show my recovery key"}</button>
      </>}
      {ever && <label className="field">
        <span>Check you have it: type its last 6 characters</span>
        <input autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} maxLength={6} value={check} onChange={(e) => setCheck(e.target.value)} />
      </label>}
      {checked !== null && <p className={checked ? "small" : "error small"} role="status">{checked ? "That's it." : "Not quite. Look again."}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {fresh && <div className="row-buttons">
        <button type="button" className="primary" disabled={!ever} onClick={() => { hide(); onDone?.(true); }}>I saved it</button>
        <button type="button" className="quiet-button" onClick={() => { hide(); onDone?.(false); }}>Later</button>
      </div>}
      {fresh && <p className="quiet small">Later is in Settings, under Your key.</p>}
    </div>
  );
}
