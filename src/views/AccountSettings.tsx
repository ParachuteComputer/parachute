// Settings › Your account (T-476 sims, FINDINGS 2 and 7): on Parachute Cloud, what the person's account holds. Shown only
// when the person's home vault is on Parachute Cloud (a hosted door); on a box or a hub of one's own there is no such
// page, and no group.
//
// What the app can do, it does here (T-476, Aaron 12-01: "if I click to download my data it brings me to a cloud
// console that is disconnected in style and flow from the rest of the app"): **Download** is each vault's own export
// (`GET <vault>/api/export`, the same file Cloud's page gives), read with this device's sign-in and saved to Downloads.
// What only Cloud's account page does (the AIs and apps connected, deleting the account) is under its own heading,
// which says where the tap goes and how to come back.
//
// Where the page is: `<front door>/console`, the origin that serves the person's account (cloud/workers/identity:
// my.parachute.computer on production, the staging door's own origin on staging). Taken, in order, from the page's own
// origin when that Parachute serves this page (vault/hosted.ts), else from where the hub's descriptor puts its account
// (`account_mcp_endpoint`'s origin), else the issuer, whose /console sends on to the front door.
import { useEffect, useState } from "react";
import { openLinkOut, saveFileOut } from "../shell/device";
import { copyOf } from "../vault/sharing";
import { isMine } from "../vault/whose";
import { useLocation } from "react-router";
import { homeVault } from "../shell/frameSource";
import { useVaults } from "../vault/hooks";
import { servedBy } from "../vault/hosted";
import { onCloud } from "../vault/onCloud";
import { describe } from "../vault/parachute";
import { inShell } from "../vault/oauth";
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

/** The file a vault's download is saved as: its name and the day, as Cloud's own page names it. */
export const exportName = (vault: string, now = new Date()) => `${vault}-export-${now.toISOString().slice(0, 10)}.tar`;

/** Download: one button a vault of the person's on this account that this device holds. */
function Downloads({ vaults }: { vaults: VaultRecord[] }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [said, setSaid] = useState<{ ok: boolean; line: string } | null>(null);
  const download = (v: VaultRecord) => {
    setBusy(v.key); setSaid(null);
    copyOf(v).then(async (b) => { const name = await saveFileOut(exportName(v.vault), await b.arrayBuffer(), "application/x-tar"); setSaid({ ok: true, line: `${name} is in your downloads.` }); },
      (e: unknown) => setSaid({ ok: false, line: e instanceof Error ? e.message : "The download couldn't be made." })).finally(() => setBusy(null));
  };
  return (
    <div className="account-download">
      <h4 className="settings-sub">Download everything</h4>
      <p className="small quiet">{vaults.length > 1 ? "Each vault" : "Your vault"} downloads as one file of Markdown notes and their attachments (.tar), yours to keep or take elsewhere.</p>
      <p className="vault-acts">
        {vaults.map((v) => (
          <button key={v.key} type="button" className="quiet-button" disabled={busy !== null} onClick={() => download(v)}>
            {busy === v.key ? "Downloading…" : vaults.length > 1 ? `Download ${v.vault}` : "Download my vault"}
          </button>
        ))}
      </p>
      {said && <p className={said.ok ? "small" : "error small"} role={said.ok ? "status" : "alert"}>{said.line}</p>}
    </div>
  );
}

export default function AccountSettings() {
  const vaults = useVaults();
  const home = homeVault(vaults);
  const page = useAccountPage(home);
  // Sharing's line comes here (each tap a new visit, so it scrolls even when Settings is open)
  const at = useLocation();
  useEffect(() => { if (page && at.hash === "#account") document.getElementById("g-account")?.scrollIntoView({ block: "start" }); }, [at.key, at.hash, page]);
  if (!page || !home) return null;
  // the person's own vaults on this account that this device reads (a vault shared with them has Take a copy on its own row)
  const own = vaults.filter((v) => originOf(v.issuer) === originOf(home.issuer) && onCloud(v) && isMine(v));
  const out = (href: string) => (e: React.MouseEvent) => { e.preventDefault(); void openLinkOut(href).catch(() => undefined); };
  const row = (href: string, name: string, line: string) => (
    <li><a href={href} target="_blank" rel="noopener noreferrer" onClick={out(href)}>{name}</a><span className="small quiet"> {line}</span></li>
  );
  return (
    <section className="card" aria-labelledby="s-account">
      <h3 id="s-account" className="sr-only">Your account on Parachute Cloud</h3>
      {own.length > 0 && <Downloads vaults={own} />}
      {/* what only Cloud's page does: said before the tap, with the way back. Each row lands on its own part of the page
          (Cloud's console anchors: #connected, and #delete, which opens the folded delete section on arrival; #download
          for a vault this device doesn't read) */}
      <div className="account-out" role="group" aria-labelledby="s-account-out">
        <h4 id="s-account-out" className="settings-sub">On your Parachute Cloud account page</h4>
        <p className="small quiet">These open that page in {inShell() ? "your browser" : "a new tab"}. It is Parachute Cloud's own page, for your account. {inShell() ? "Come back to Parachute when you're done." : "Close the tab to come back here."}</p>
        <ul className="plain account-rows">
          {row(`${page}#connected`, "Connected AIs", "Under each vault: the AIs and apps that reach it, to disconnect.")}
          {row(`${page}#delete`, "Delete my account", "At the foot of the page. It asks for your email first.")}
          {row(`${page}#download`, "A vault that isn't on this device", "Its download is on that page.")}
        </ul>
      </div>
    </section>
  );
}
