// Sign in to Techne (docs/design/TECHNE.md, "Signing in on Techne's own page"): an applet that acts on Techne needs this
// device signed in there for it. The press here opens Techne's own page in the system browser (email, phone, passkey or
// key); the person comes back to the app, and the applet starts again. Nothing opens without this press.
import { useState } from "react";
import { Link } from "react-router";
import { stopWaiting } from "../services/techneOauth";

export function TechneSignInStep({ name, host, onSignIn, onClose }: { name: string; host: string; onSignIn: () => Promise<void>; onClose: () => void }) {
  const [waiting, setWaiting] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  async function go() {
    setWaiting(true); setSaid(null);
    try { await onSignIn(); }
    catch (e) { setSaid(e instanceof Error ? e.message : "Techne didn't sign you in."); }
    finally { setWaiting(false); }
  }
  return (
    <section className="card stack" aria-labelledby="techne-sign-in">
      <h2 id="techne-sign-in">Sign in to Techne</h2>
      {waiting
        ? <p role="status">Finish signing in on Techne's page in your browser. {name} goes on once you're back.</p>
        : <p>{name} acts as you on Techne ({host}). Sign in on Techne's own page, with your email, phone, passkey or key.</p>}
      <div className="row-buttons">
        {waiting
          ? <button type="button" className="quiet-button" onClick={() => stopWaiting()}>Stop waiting</button>
          : <button type="button" className="primary" onClick={() => void go()}>Sign in to Techne</button>}
        {!waiting && <button type="button" className="quiet-button" onClick={onClose}>Not now</button>}
      </div>
      {said && <p className="error" role="alert">{said}</p>}
      <p className="quiet small">Or <Link to="/settings/applets">use your key instead</Link>.</p>
    </section>
  );
}
