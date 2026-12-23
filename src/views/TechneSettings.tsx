// Settings → Techne: how applets on this device sign in to Techne (docs/design/TECHNE.md, "Signing in on Techne's own
// page"). Techne's own page (email, phone, passkey or key) by default; "Use your key instead" keeps the program sign-in
// with the person's Nostr key. Switching between two ways that reached different Techne accounts is said first. Sign
// out ends every applet's Techne sign-in on this device (deleted here, then Techne asked to end it).
import { useState } from "react";
import { inShell } from "../vault/oauth";
import { useKey } from "../key/key";
import { accountPageOf } from "../applet/techne";
import { chooseRoute, routeFor, seenAs, switchWarning, type Seen, type TechneRoute } from "../applet/techneRoute";
import { techneSignOutAll } from "../services/techneOauth";
import { openLinkOut } from "../shell/device";

const AT = "https://techne.computer/";
const who = (s: Seen | undefined) => (s ? (s.handle ? `@${s.handle}` : s.did) : null);

export default function TechneSettings() {
  const key = useKey();
  const [route, setRoute] = useState<TechneRoute>(() => routeFor(AT, !!key));
  const [warn, setWarn] = useState<{ to: TechneRoute; text: string } | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  if (!inShell()) return null;
  const now = key === undefined ? route : routeFor(AT, !!key);
  const seen = seenAs(AT);
  const account = accountPageOf({ at: AT });
  const to: TechneRoute = now === "page" ? "key" : "page";
  const go = (r: TechneRoute) => { chooseRoute(r); setRoute(r); setWarn(null); setSaid(null); };
  const ask = () => { const text = switchWarning(AT, to); if (text) setWarn({ to, text }); else go(to); };
  const signOut = async () => {
    setSaid(null);
    try {
      const r = await techneSignOutAll();
      setSaid(r.signedOut === 0 ? "No applet here was signed in on Techne's page."
        : `Signed out ${r.signedOut === 1 ? "one applet" : `${r.signedOut} applets`} here.${r.notRevoked ? ` Techne didn't confirm it ended ${r.notRevoked === 1 ? "one" : r.notRevoked}; end it on your Techne account page.` : ""}`);
    } catch (e) { setSaid(e instanceof Error ? e.message : "It couldn't sign out."); }
  };
  return <section className="card stack" aria-labelledby="s-techne">
    <h3 id="s-techne">Techne</h3>
    <p>{now === "page"
      ? "Applets sign in to Techne on Techne's own page: your email, phone, passkey or key."
      : "Applets sign in to Techne with your key."}</p>
    {(seen.page || seen.key) && <p className="quiet small">
      {seen.page && <>Techne's page signed you in as {who(seen.page)}. </>}
      {seen.key && <>Your key signed you in as {who(seen.key)}.</>}
    </p>}
    {warn
      ? <div role="alert" className="stack">
        <p><strong>{warn.text}</strong></p>
        <div className="row-buttons">
          <button type="button" className="primary" onClick={() => go(warn.to)}>Switch anyway</button>
          <button type="button" className="quiet-button" onClick={() => setWarn(null)}>Cancel</button>
        </div>
      </div>
      : <div className="row-buttons">
        {now === "page"
          ? <button type="button" className="quiet-button" disabled={!key} onClick={ask}>Use your key instead</button>
          : <button type="button" className="quiet-button" onClick={ask}>Use Techne's sign-in page</button>}
        <button type="button" className="quiet-button" onClick={() => void signOut()}>Sign out of Techne here</button>
      </div>}
    {now === "page" && !key && <p className="quiet small">This device has no key. Make or bring one under You to use it here.</p>}
    {said && <p role="status">{said}{said.includes("account page") && account && <> <a href={account} onClick={(e) => { e.preventDefault(); void openLinkOut(account).catch(() => undefined); }}>Open your account</a></>}</p>}
  </section>;
}
