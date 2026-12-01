// Settings › Your account (T-476 sims, FINDINGS 2 and 7): on Parachute Cloud, what only Cloud's account page does
// (download everything, the AIs and apps connected, deleting the account) was reachable only by guessing its address.
// Three plain links out to that page. Shown only when the person's home vault is on Parachute Cloud (a hosted door);
// on a box or a hub of one's own there is no such page, and no group.
//
// Where the page is: `<front door>/console`, the origin that serves the person's account (cloud/workers/identity:
// my.parachute.computer on production, the staging door's own origin on staging). Taken, in order, from the page's own
// origin when that Parachute serves this page (vault/hosted.ts), else from where the hub's descriptor puts its account
// (`account_mcp_endpoint`'s origin), else the issuer, whose /console sends on to the front door.
import { useEffect, useState } from "react";
import { useLocation, useNavigationType } from "react-router";
import { atFirstEntry } from "../ui/history";
import { openLinkOut } from "../shell/device";
import { homeVault } from "../shell/frameSource";
import { useVaults } from "../vault/hooks";
import { servedBy } from "../vault/hosted";
import { onCloud } from "../vault/onCloud";
import { describe } from "../vault/parachute";
import { originOf, type VaultRecord } from "../vault/store";

/** Cloud's account page for a vault's hub: the address now (the issuer's), then the front door's once the hub says. */
function useAccountPage(home: VaultRecord | null): string | null {
  const cloud = onCloud(home);
  const issuer = home ? originOf(home.issuer) : "";
  const own = cloud && servedBy(issuer) && typeof location !== "undefined" ? location.origin : null;
  const [door, setDoor] = useState<string | null>(null);
  useEffect(() => {
    setDoor(null);
    if (!cloud || own) return;
    let on = true;
    void describe(issuer).then((p) => { if (on) setDoor(originOf(p.accountMcp)); }, () => undefined);
    return () => { on = false; };
  }, [cloud, issuer, own]);
  if (!cloud) return null;
  return `${own ?? door ?? issuer}/console`;
}

export default function AccountSettings() {
  const home = homeVault(useVaults());
  const page = useAccountPage(home);
  // Sharing's line comes here (each tap a new visit, so it scrolls even when Settings is open)
  const at = useLocation();
  // (not when they come Back to it: then it is where they left it, as the browser restores it; a link from outside,
  // the first entry, still goes to its part)
  const type = useNavigationType();
  useEffect(() => { if (page && at.hash === "#account" && !(type === "POP" && !atFirstEntry())) document.getElementById("g-account")?.scrollIntoView({ block: "start" }); }, [at.key, at.hash, page]);
  if (!page) return null;
  const out = (href: string) => (e: React.MouseEvent) => { e.preventDefault(); void openLinkOut(href).catch(() => undefined); };
  const row = (href: string, name: string, line: string) => (
    <li><a href={href} target="_blank" rel="noopener noreferrer" onClick={out(href)}>{name}</a><span className="small quiet"> {line}</span></li>
  );
  return (
    <section className="card" aria-labelledby="s-account">
      <h3 id="s-account" className="sr-only">Your account on Parachute Cloud</h3>
      <p className="settings-lead small">These open your account page on Parachute Cloud.</p>
      {/* each row lands on its own part of the page (Cloud's console anchors: #download, #connected, and #delete, which
          opens the folded delete section on arrival) */}
      <ul className="plain account-rows">
        {row(`${page}#download`, "Download everything", "Each vault has its own download, as Markdown files.")}
        {row(`${page}#connected`, "Connected AIs", "Under each vault: the AIs and apps that reach it, to disconnect.")}
        {row(`${page}#delete`, "Delete my account", "At the foot of the page.")}
      </ul>
    </section>
  );
}
