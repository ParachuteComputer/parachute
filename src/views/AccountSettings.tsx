// Settings › Your account (T-476 sims, FINDINGS 2 and 7): on Parachute Cloud, what the person's account holds. Shown only
// when the person's home vault is on Parachute Cloud (a hosted door); on a box or a hub of one's own there is no such
// page, and no group.
//
// **Your name** (T-641): the account's display name, as the people you share with see it, where Cloud keeps one
// (`GET /account/summary`, `PUT /account/display-name`); hidden on a Cloud that doesn't yet (Sharing's invite asks for it then, and the device keeps it).
//
// What the app can do, it does here (T-476, Aaron 12-01: "if I click to download my data it brings me to a cloud
// console that is disconnected in style and flow from the rest of the app"): **Download** is each vault's own export
// (`GET <vault>/api/export`, the same file Cloud's page gives), read with this device's sign-in and saved to Downloads.
// (The installed app saves a file up to 25 MB; a larger vault is sent to Cloud's page, in words, before it is read.)
// What only Cloud's account page does (the AIs and apps connected, deleting the account) is under its own heading,
// which says where the tap goes and how to come back.
//
// Where the page is: `<front door>/console`, the origin that serves the person's account (cloud/workers/identity:
// my.parachute.computer on production, the staging door's own origin on staging). Taken, in order, from the page's own
// origin when that Parachute serves this page (vault/hosted.ts), else from where the hub's descriptor puts its account
// (`account_mcp_endpoint`'s origin), else the issuer, whose /console sends on to the front door.
import { useEffect, useState } from "react";
import { openLinkOut, saveBlobOut, SAVE_MOST } from "../shell/device";
import { accountName, copyOf, nameProblem, saveAccountName } from "../vault/sharing";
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

/** Download: one button for each vault on this account that this device reads. `page`: Cloud's account page, where a
 *  vault too large for the installed app to save is downloaded instead. */
function Downloads({ vaults, page }: { vaults: VaultRecord[]; page: string }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [said, setSaid] = useState<{ ok: boolean; line: string; big?: boolean } | null>(null);
  const download = (v: VaultRecord) => {
    setBusy(v.key); setSaid(null);
    copyOf(v, "download", SAVE_MOST)
      .then((b) => saveBlobOut(exportName(v.vault), b))
      // (a browser saves it itself, after this; the installed app has saved it by now)
      .then((name) => setSaid({ ok: true, line: inShell() ? `Saved as ${name}.` : `Your browser is saving ${name}.` }))
      .catch((e: unknown) => setSaid({ ok: false, line: e instanceof Error ? e.message : "The download couldn't be made.", big: (e as { code?: string })?.code === "too_big" }))
      .finally(() => setBusy(null));
  };
  return (
    <div className="account-download">
      <h4 className="settings-sub">Download everything</h4>
      <p className="small quiet">{vaults.length > 1 ? "Each vault this device reads here, yours or shared with you," : "Your vault"} downloads as one file of Markdown notes and their attachments (.tar), to keep or take elsewhere.</p>
      <p className="vault-acts">
        {vaults.map((v) => (
          <button key={v.key} type="button" className="quiet-button" disabled={busy !== null} onClick={() => download(v)}>
            {busy === v.key ? "Downloading…" : vaults.length > 1 ? `Download ${v.vault}` : "Download my vault"}
          </button>
        ))}
      </p>
      {/* (kept on the page, so a screen reader says the line when it comes) */}
      <p className="small" role="status">{said?.ok ? said.line : ""}</p>
      {said && !said.ok && <p className="error small" role="alert">{said.line}{said.big && <> <a href={`${page}#download`} target="_blank" rel="noopener noreferrer" onClick={(e) => { e.preventDefault(); void openLinkOut(`${page}#download`).catch(() => undefined); }}>Download it from your account page</a></>}</p>}
    </div>
  );
}

/** Your name, as the people you share with see it (T-641): the account's display name on Parachute Cloud, which an
 *  invite goes out under and a shared vault names your writing by. Shown only where the account keeps one (Cloud's
 *  `GET /account/summary` says `display_name`); before that, the name is asked for in Sharing's invite and kept on the device. */
function YourName({ home }: { home: VaultRecord }) {
  const [now, setNow] = useState<{ supported: boolean; name: string | null } | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; line: string } | null>(null);
  useEffect(() => {
    let on = true;
    setNow(null); setSaid(null);
    accountName(home).then((x) => { if (on) { setNow(x); setDraft(x.name ?? ""); } }, () => undefined);
    return () => { on = false; };
  }, [home.key]);
  if (!now?.supported) return null;
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const name = draft.trim(), why = nameProblem(name);
    if (why) { setSaid({ ok: false, line: why }); return; }
    setBusy(true); setSaid(null);
    saveAccountName(home, name)
      .then((kept) => { if (kept) { setNow({ supported: true, name: kept }); setDraft((d) => (d.trim() === name ? kept : d)); setSaid({ ok: true, line: "Saved." }); } else setSaid({ ok: false, line: "Parachute Cloud doesn't keep a name here yet. Your next invite still goes out under it." }); })
      .catch((err: unknown) => setSaid({ ok: false, line: err instanceof Error ? err.message : "Your name couldn't be saved." }))
      .finally(() => setBusy(false));
  };
  return (
    <form className="account-name" onSubmit={save}>
      <h4 className="settings-sub">Your name</h4>
      <label className="field">
        <span>Your name, as the people you share with see it</span>
        <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Like Aaron" autoComplete="name" />
      </label>
      <p className="vault-acts"><button type="submit" className="quiet-button" disabled={busy || !draft.trim() || draft.trim() === now.name}>{busy ? "Saving…" : "Save"}</button></p>
      <p className="small" role="status">{said?.ok ? said.line : ""}</p>
      {said && !said.ok && <p className="error small" role="alert">{said.line}</p>}
    </form>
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
  // every vault on this account's Parachute that this device reads, theirs or shared with them: the export is whatever
  // the sign-in may read, and whose a vault is is Cloud's to say, not this device's (whose.ts is only what the person said)
  const here = vaults.filter((v) => originOf(v.issuer) === originOf(home.issuer));
  const out = (href: string) => (e: React.MouseEvent) => { e.preventDefault(); void openLinkOut(href).catch(() => undefined); };
  const row = (href: string, name: string, line: string) => (
    <li><a href={href} target="_blank" rel="noopener noreferrer" onClick={out(href)}>{name}</a><span className="small quiet"> {line}</span></li>
  );
  return (
    <section className="card" aria-labelledby="s-account">
      <h3 id="s-account" className="sr-only">Your account on Parachute Cloud</h3>
      <YourName home={home} />
      {here.length > 0 && <Downloads vaults={here} page={page} />}
      {/* what only Cloud's page does: said before the tap, with the way back. Each row lands on its own part of the page
          (Cloud's console anchors: #connected, and #delete, which opens the folded delete section on arrival; #download
          for a vault this device doesn't read) */}
      <div className="account-out" role="group" aria-labelledby="s-account-out">
        <h4 id="s-account-out" className="settings-sub">On your Parachute Cloud account page</h4>
        <p className="small quiet">These open that page in {inShell() ? "your browser" : "a new tab"}. It is Parachute Cloud's own page, for your account. Come back here when you're done.</p>
        <ul className="plain account-rows">
          {row(`${page}#connected`, "Connected AIs", "Under each vault: the AIs and apps that reach it, to disconnect.")}
          {row(`${page}#delete`, "Delete my account", "At the foot of the page. It asks for your email first.")}
          {row(`${page}#download`, "A vault that isn't on this device", "Its download is on that page.")}
        </ul>
      </div>
    </section>
  );
}
