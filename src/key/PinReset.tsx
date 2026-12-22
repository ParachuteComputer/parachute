// Forgot your Parachute PIN (src-tauri/src/pin.rs `pin_reset`): a new one with the recovery key, from paper or from
// Settings → You → Your key → Back up your key on another device of the person's. This device's own unlock can't do it: whoever knows the tablet's
// screen lock is who the PIN keeps out. In Settings → This device → Security, and on the idle lock's cover.
import { useState } from "react";
import type { Native } from "../services/native";
import { pinInput, PIN_OK, PIN_TEXT_OK, textPinCut, type PinKind } from "../shell/pin";

const said = (e: unknown) => (e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : String(e));

export default function PinReset({ native, onDone, onCancel }: { native: Pick<Native, "pinReset">; onDone: () => void; onCancel?: () => void }) {
  const [recovery, setRecovery] = useState("");
  const [kind, setKind] = useState<PinKind>("numeric");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isText = kind === "text";
  const valid = isText ? PIN_TEXT_OK.test(next) : PIN_OK.test(next);
  const switchKind = (k: PinKind) => { if (busy || k === kind) return; setKind(k); setNext(""); setError(null); };
  const reset = () => {
    setBusy(true); setError(null);
    native.pinReset(recovery.trim(), next).then(() => { setRecovery(""); setNext(""); setBusy(false); onDone(); }, (e: unknown) => { setBusy(false); setError(said(e)); });
  };
  return (
    <form className="stack pin-reset" aria-label="Set a new PIN with your recovery key" onSubmit={(e) => { e.preventDefault(); reset(); }} noValidate>
      <p className="small">Your recovery key sets a new PIN: on paper, or shown by Settings → You → Your key → Back up your key on another device of yours. This device's own unlock can't.</p>
      <input className="text-input" type="password" aria-label="Your recovery key" placeholder="Your recovery key" value={recovery} onChange={(e) => setRecovery(e.target.value)} autoComplete="off" autoCapitalize="off" spellCheck={false} />
      <div className="levels-choices pin-kind" role="group" aria-label="PIN type">
        <button type="button" aria-pressed={kind === "numeric"} onClick={() => switchKind("numeric")} disabled={busy}>Numbers only</button>
        <button type="button" aria-pressed={kind === "text"} onClick={() => switchKind("text")} disabled={busy}>Letters &amp; numbers</button>
      </div>
      <input {...pinInput(isText, "text-input")} aria-label="New PIN" placeholder={isText ? "New PIN, 6+ characters" : "New PIN, 6+ digits"} value={next} onChange={(e) => setNext(isText ? textPinCut(e.target.value) : e.target.value.replace(/\D/g, ""))} />
      {error && <p className="error" role="alert">{error}</p>}
      <div className="pin-actions">
        <button type="submit" className="primary pin-go" disabled={busy || !recovery.trim() || !valid}>Set new PIN</button>
        {onCancel && <button type="button" className="quiet-button" onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  );
}
