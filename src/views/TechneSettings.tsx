// Settings → Techne: how applets on this device sign in to Techne (docs/design/TECHNE.md, "Signing in on Techne's own
// page"). Techne's own page (email, phone, passkey or key) by default; "Use your key instead" keeps the program sign-in
// with the person's Nostr key. Switching between two ways that reached different Techne accounts is said first. Sign
// out ends every applet's Techne sign-in on this device (deleted here, then Techne asked to end it).
import { useState } from "react";
import { inShell } from "../vault/oauth";
import { useKey, useKeyProblem } from "../key/key";
import { accountPageOf } from "../applet/techne";
import { chooseRoute, knownInstances, routeFor, seenAs, switchWarning, type Seen, type TechneRoute } from "../applet/techneRoute";
import { techneSignOutAll } from "../services/techneOauth";
import { openLinkOut } from "../shell/device";

const who = (s: Seen | undefined) => (s ? (s.handle ? `@${s.handle}` : s.did) : null);
const hostOf = (at: string) => { try { return new URL(at).host; } catch { return at; } };

export default function TechneSettings() {
  const key = useKey();
  // a key store that didn't answer isn't "no key" (key.ts keyHeld): the key's way stays, and no "make one" is offered
  const problem = useKeyProblem();
  const hasKey = !!key || problem?.code === "unavailable";
  const [, redraw] = useState(0);
  const [warn, setWarn] = useState<{ to: TechneRoute; text: string } | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  // nothing until the key is read: the way in depends on it
  if (!inShell() || key === undefined) return null;
  // each Techne this device has met, the way it signs in there now, and who it signed in as
  const rows = knownInstances().map((at) => ({ at, route: routeFor(at, hasKey), seen: seenAs(at) }));
  const allPage = rows.every((r) => r.route === "page");
  const to: TechneRoute = allPage ? "key" : "page";
  // the account page link only when there is one Techne to mean
  const account = rows.length === 1 ? accountPageOf({ at: rows[0].at }) : null;
  const go = (r: TechneRoute) => { chooseRoute(r); redraw((n) => n + 1); setWarn(null); setSaid(null); };
  const ask = () => {
    const text = rows.map((r) => switchWarning(r.at, to)).find(Boolean);
    if (text) setWarn({ to, text }); else go(to);
  };
  const signOut = async () => {
    setSaid(null);
    try {
      const r = await techneSignOutAll();
      setSaid([
        r.signedOut === 0 && !r.notDeleted ? "No applet here was signed in on Techne's page." : r.signedOut ? `Signed out ${r.signedOut === 1 ? "one applet" : `${r.signedOut} applets`} here.` : "",
        r.notDeleted ? `${r.notDeleted === 1 ? "One sign-in" : `${r.notDeleted} sign-ins`} couldn't be removed from this device. Try again.` : "",
        r.notRevoked ? `Techne didn't confirm it ended ${r.notRevoked === 1 ? "one" : r.notRevoked}; end it on your Techne account page.` : "",
      ].filter(Boolean).join(" "));
    } catch (e) { setSaid(e instanceof Error ? e.message : "It couldn't sign out."); }
  };
  const way = (r: TechneRoute) => (r === "page" ? "on Techne's own page (email, phone, passkey or key)" : "with your key");
  return <section className="card stack" aria-labelledby="s-techne">
    <h3 id="s-techne">Techne</h3>
    {rows.length === 1
      ? <p>Applets sign in to Techne {way(rows[0].route)}.</p>
      : <ul className="plain">{rows.map((r) => <li key={r.at}>At {hostOf(r.at)}, applets sign in {way(r.route)}.</li>)}</ul>}
    {rows.some((r) => r.seen.page || r.seen.key) && <ul className="plain quiet small">{rows.flatMap((r) => [
      r.seen.page && <li key={`${r.at}p`}>Techne's page signed you in as {who(r.seen.page)}{rows.length > 1 ? ` at ${hostOf(r.at)}` : ""}.</li>,
      r.seen.key && <li key={`${r.at}k`}>Your key signed you in as {who(r.seen.key)}{rows.length > 1 ? ` at ${hostOf(r.at)}` : ""}.</li>,
    ].filter(Boolean))}</ul>}
    {warn
      ? <div role="alert" className="stack">
        <p><strong>{warn.text}</strong></p>
        <div className="row-buttons">
          <button type="button" className="primary" onClick={() => go(warn.to)}>Switch anyway</button>
          <button type="button" className="quiet-button" onClick={() => setWarn(null)}>Cancel</button>
        </div>
      </div>
      : <div className="row-buttons">
        {allPage
          ? <button type="button" className="quiet-button" disabled={!hasKey} onClick={ask}>Use your key instead</button>
          : <button type="button" className="quiet-button" onClick={ask}>Use Techne's sign-in page</button>}
        <button type="button" className="quiet-button" onClick={() => void signOut()}>Sign out of Techne here</button>
      </div>}
    {allPage && key === null && <p className="quiet small">{problem ? problem.message : "This device has no key. Make or bring one under You to use it here."}</p>}
    {said && <p role="status">{said}{said.includes("account page") && account && <> <a href={account} onClick={(e) => { e.preventDefault(); void openLinkOut(account).catch(() => undefined); }}>Open your account</a></>}</p>}
  </section>;
}
