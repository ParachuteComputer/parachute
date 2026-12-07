// Techne's key step (DESIGN-t570.md C): when Techne says this key can't sign in yet, the applet's screen shows the
// person what to do, right there: copy the key's public half, turn it on in their Techne account, check again.
import { useState } from "react";
import { Npub } from "./Npub";
import { openLinkOut } from "../shell/device";

export function TechneKeyStep({ name, npub, host, account, onCheck, onClose }: { name: string; npub: string | null; host: string; account: string | null; onCheck: () => Promise<boolean>; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  async function check() {
    setBusy(true); setSaid(null);
    try { if (!(await onCheck())) setSaid("Techne still says no. Check the key you added is this one, and that its switch is on."); }
    catch { setSaid("Techne didn't answer. Try again in a moment."); }
    finally { setBusy(false); }
  }
  return (
    <section className="card stack" aria-labelledby="techne-key">
      <h2 id="techne-key">Turn on your key in Techne</h2>
      <p>{name} acts as you on Techne ({host}), and Techne doesn't let this key sign in yet. Three steps, once:</p>
      <ol className="steps">
        <li>Copy your public key. It's safe to share.{npub && <Npub npub={npub} />}</li>
        <li>{account
          ? <><a href={account} target="_blank" rel="noopener noreferrer" onClick={(e) => { e.preventDefault(); void openLinkOut(account).catch(() => undefined); }}>Open your Techne account</a>. </>
          : <>Open your Techne account page. </>}
          Under <strong>Ways to sign in</strong>, add the key and turn on <strong>Programs can sign in with this key</strong>.</li>
        <li>Come back and check again.</li>
      </ol>
      <div className="row-buttons">
        <button type="button" className="primary" disabled={busy} onClick={() => void check()}>{busy ? "Checking…" : "Check again"}</button>
        <button type="button" className="quiet-button" onClick={onClose}>Not now</button>
      </div>
      {said && <p className="error" role="alert">{said}</p>}
    </section>
  );
}
