// Sign in on a server's own page (Techne's: docs/design/TECHNE.md; an applet's server: docs/design/SERVICES.md "Signing
// in with OAuth"). The press here opens that page in the system browser; the person comes back to the app, and the
// applet starts again. Nothing opens without this press.
import { useEffect, useRef, useState, type ReactNode } from "react";

export function SignInStep({ to, says, waits, onSignIn, onStop, onClose, unavailable, children }: {
  /** where: "Techne", or a host */ to: string; /** why, before the press */ says: ReactNode; /** while the browser is open */ waits: ReactNode;
  onSignIn: () => Promise<void>; onStop: () => void; onClose: () => void; /** why it can't be done here: said instead of the press */ unavailable?: string; children?: ReactNode;
}) {
  const [waiting, setWaiting] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const on = useRef(true);
  useEffect(() => { on.current = true; return () => { on.current = false; }; }, []);
  async function go() {
    setWaiting(true); setSaid(null);
    try { await onSignIn(); }
    catch (e) { if (on.current) setSaid(e instanceof Error ? e.message : `${to} didn't sign you in.`); }
    finally { if (on.current) setWaiting(false); }
  }
  return (
    <section className="card stack" aria-labelledby="sign-in-step">
      <h2 id="sign-in-step">Sign in to {to}</h2>
      {waiting ? <p role="status">{waits}</p> : <p>{says}</p>}
      {unavailable && <p role="status">{unavailable}</p>}
      <div className="row-buttons">
        {waiting
          ? <button type="button" className="quiet-button" onClick={onStop}>Stop waiting</button>
          : !unavailable && <button type="button" className="primary" onClick={() => void go()}>Sign in to {to}</button>}
        {!waiting && <button type="button" className="quiet-button" onClick={onClose}>Not now</button>}
      </div>
      {said && <p className="error" role="alert">{said}</p>}
      {children}
    </section>
  );
}
