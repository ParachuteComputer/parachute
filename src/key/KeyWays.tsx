// The ways to get a key onto this device, in one place for the key screen and the card an applet's screen shows when it
// needs one (KeyNeeded): make a new one (then back it up), pair it from a device that has it, or paste a recovery key.
import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { createKey, errorText, importKey } from "./key";
import { BackUp } from "./Backup";

/** Use an existing key: the recovery key, pasted. `onKept` once it is this device's key. */
export function ExistingKey({ onKept, open = false }: { onKept: () => void; open?: boolean }) {
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function keep(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try { await importKey(secret); setSecret(""); onKept(); } catch (err) { setError(errorText(err, "That didn't work.")); } finally { setBusy(false); }
  }
  return (
    <details open={open || undefined}>
      <summary>Use an existing key</summary>
      <form onSubmit={keep} className="stack">
        <p className="small">Paste the recovery key you kept. Anyone who sees it can act as you, and other apps can read the clipboard: pairing is safer.</p>
        <label className="field">
          <span>Your recovery key</span>
          <input type="password" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} value={secret} onChange={(e) => setSecret(e.target.value)} />
        </label>
        <button type="submit" className="secondary" disabled={busy || !secret.trim()}>Use this key</button>
        {error && <p className="error" role="alert">{error}</p>}
      </form>
    </details>
  );
}

/** Make your key, then its backup step. `onMaking(true)` before the key is made, so the screen keeps this card through
 *  the backup step (the key is here before the step ends), `onMaking(false)` when it couldn't be made; `onDone` when
 *  the person said I saved it or Later. */
export function MakeKey({ primary = true, onMaking, onDone }: { primary?: boolean; onMaking?: (on: boolean) => void; onDone: (saved: boolean) => void }) {
  const [made, setMade] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function make() {
    setBusy(true); setError(null); onMaking?.(true);
    try { await createKey(); setMade(true); } catch (e) { setError(errorText(e, "That didn't work.")); onMaking?.(false); } finally { setBusy(false); }
  }
  if (made) return (
    <div className="stack">
      <p className="lead">Your key is made. Now back it up.</p>
      <BackUp fresh onDone={onDone} />
    </div>
  );
  return <>
    <button type="button" className={primary ? "primary" : "secondary"} onClick={() => void make()} disabled={busy}>{busy ? "Making your key…" : "Make your key"}</button>
    {error && <p className="error" role="alert">{error}</p>}
  </>;
}

/** Pair from another device, coming back to `back` once the key is here. */
export function PairLink({ back, primary = false }: { back?: string | null; primary?: boolean }) {
  return <Link className={primary ? "primary" : "secondary"} to={back ? `/key/pair?back=${encodeURIComponent(back)}` : "/key/pair"}>Pair from another device</Link>;
}
