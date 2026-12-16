// Forgot your Parachute PIN (src-tauri/src/pin.rs `pin_reset`): a new one with the recovery key, from paper or from
// Settings → Back up on another device of the person's. This device's own unlock can't do it: whoever knows the tablet's
// screen lock is who the PIN keeps out. In Settings → This device → Security, and on the idle lock's cover.
import { useState } from "react";
import type { Native } from "../services/native";
import { pinInput } from "../shell/pin";

const said = (e: unknown) => (e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : String(e));
export const PIN_OK = /^\d{6,32}$/;

export default function PinReset({ native, onDone, onCancel }: { native: Pick<Native, "pinReset">; onDone: () => void; onCancel?: () => void }) {
  const [recovery, setRecovery] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reset = () => {
    setBusy(true); setError(null);
    native.pinReset(recovery.trim(), next).then(() => { setRecovery(""); setNext(""); setBusy(false); onDone(); }, (e: unknown) => { setBusy(false); setError(said(e)); });
  };
  return (
    <form className="stack pin-reset" aria-label="Set a new PIN with your recovery key" onSubmit={(e) => { e.preventDefault(); reset(); }}>
      <p className="small">Your recovery key sets a new PIN: on paper, or shown by Settings → Back up on another device of yours. This device's own unlock can't.</p>
      <input className="text-input" type="password" aria-label="Your recovery key" placeholder="Your recovery key" value={recovery} onChange={(e) => setRecovery(e.target.value)} autoComplete="off" autoCapitalize="off" spellCheck={false} />
      <input className="text-input" {...pinInput(false)} aria-label="New PIN" placeholder="New PIN, 6+ digits" value={next} onChange={(e) => setNext(e.target.value)} />
      <div className="row-buttons">
        <button type="submit" className="primary" disabled={busy || !recovery.trim() || !PIN_OK.test(next)}>Set new PIN</button>
        {onCancel && <button type="button" className="quiet-button" onClick={onCancel}>Cancel</button>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}
