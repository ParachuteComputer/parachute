// Settings → Applets: the self-test's result (and Check again that applets are sealed), and each applet this device has allowed, with Revoke; and
// for each that reaches across vaults, the vaults it reaches, with Change (docs/ACCESS.md proposal 5).
import { giveBack } from "../vault/reach";
import { Glyph } from "../ui/Glyph";
import { useEffect, useState } from "react";
import { currentUserAgent, proxyAllowedNow, UNANSWERED } from "../applet/selftest/gate";
import { proxyOnly } from "../applet/sandboxTransport";
import { barAgain } from "../shell/frameSource";
import { proxyStatus, runSelfTest, selfTestChecking, useGate, useSelfTestRun } from "../applet/selftest/run";
import { deviceGrants, subjectOf } from "../applet/grants";
import { takeBack } from "../applet/approvalStore";
import { forgetSaved } from "../shell/saved";
import { revokeAppletKept } from "../vault/kept/lifecycle";
import { deviceKept, keepAndSync, stopKeptWatch, type FilesMode } from "../vault/kept";
import { folderWithin, safePrefix } from "../applet/contract";
import { canSealedAppletRead } from "../applet/tiers";
import { folderSummaryLine } from "./StorageSettings";
import { useApplets } from "../applet/useApplets";
import { listVaults, type VaultRecord } from "../vault/store";
import { embedSubjectParts } from "../applet/embeds";
import { useSyncExternalStore } from "react";
import { allDefaults, clearDefault, subscribeDefaults, VAULT } from "../open/defaults";
import AppletServices from "./AppletServices";
import { Link } from "react-router";
import { dOf, type PickRead, type Subject } from "../applet/approvals";
import { signedPick } from "../applet/approvalStore";
import { devicePick, setDevicePick } from "../applet/pickStore";
import { asksVaults, KEEPS_NOTES, LISTS_ALL, reachOf, type VaultRef } from "../applet/vaultPick";
import { BUNDLED, OFFICIAL_NAMES, officialId, officialPath } from "../applet/parachuteSource";
import { parseApp } from "../applet/app";
import { homeVault } from "../shell/frameSource";
import { refOf } from "./useVaultPick";
import { reachLine, unconfirmedLine, worksIn } from "./VaultPick";
import { deviceTechne } from "../applet/techneGrants";
import { heldLine, isWrite, type TechneCap } from "../applet/techne";
import { takeBackTechne } from "../shell/techneDeps";
import { subjectOf as approvalSubject } from "../applet/approvalStore";
import type { AppletEntry } from "../applet/discovery";
import { useSeveral } from "../vault/several";

const grants = deviceGrants();
const techne = deviceTechne();

/** What an applet holds on Techne (docs/design/TECHNE.md): one line per write capability, each with Take back. */
function TechneHeld({ rec, subject, entry }: { rec: VaultRecord; subject: string; entry: AppletEntry }) {
  const [, setN] = useState(0);
  const [said, setSaid] = useState<string | null>(null);
  // a running applet's grant or a Take back elsewhere shows here at once
  useEffect(() => techne.onChange(() => setN((n) => n + 1)), []);
  const held = techne.listed(subject).filter(([c]) => isWrite(c));
  if (!held.length && !said) return null;
  const back = (cap: TechneCap) => void takeBackTechne({ subject, name: entry.manifest.name, approval: approvalSubject(rec, entry.noteId, entry.manifest.id) }, cap)
    .then(() => setSaid(null), (e) => setSaid(`Taken back on this device only: ${e instanceof Error ? e.message : "it couldn't be signed"}`)).finally(() => setN((n) => n + 1));
  return <ul className="plain applet-techne" aria-label={`On Techne for ${entry.manifest.name}`}>{said && <li className="line"><p className="error" role="alert">{said}</p></li>}{held.map(([cap, at]) => (
    <li key={cap} className="line">
      <span>{heldLine(cap as Exclude<TechneCap, "read">)} <span className="quiet">since {day(at)}</span></span>
      <button type="button" className="quiet-button" onClick={() => back(cap)}>Take back</button>
    </li>
  ))}</ul>;
}
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });

function DefaultsIn({ rec }: { rec: VaultRecord }) {
  const raw = useSyncExternalStore(subscribeDefaults, () => JSON.stringify(allDefaults()[rec.key] ?? {}), () => "{}");
  const applets = useApplets(rec, false);
  const defaults = Object.entries(JSON.parse(raw) as Record<string, string>);
  const nameOf = (id: string) => id === VAULT ? "the vault view" : applets.state === "ok" ? applets.found.entries.find((a) => a.noteId === id)?.manifest.name ?? "an applet that is gone" : "an applet";
  return <>{defaults.map(([type, id]) => (
    <li key={type} className="line">
      <span><strong>{type}</strong> notes in {rec.vault} open in {nameOf(id)}</span>
      <button type="button" className="quiet-button" onClick={() => clearDefault(rec.key, type)}>Clear</button>
    </li>
  ))}</>;
}

/** Kept offline folder toggles for one allowed applet (shows live size, e.g. "Books/ · 14 items · 12.4 MB"). */
function AppletKeptFolders({ rec, subject, entry }: { rec: VaultRecord; subject: string; entry: AppletEntry }) {
  const store = deviceKept();
  useSyncExternalStore(store.subscribe, store.version);
  useEffect(() => { void store.ready(); }, [store]);

  // what its card declares (offline.keep) and what it keeps now (vault.keep): each a folder it may keep
  const declared = new Map<string, FilesMode>((entry.offline ?? []).map((k) => [k.folder, k.files]));
  const keptByThis = store.foldersForVault(rec.key).filter((f) => f.keepers.includes(subject)).map((f) => f.pathPrefix);
  // and what the person turned off for it, so it can be turned on again here
  // what it may turn on again: only folders its card still lets it read
  const reads = entry.manifest.allow.filter((r) => r.verbs.includes("read")).map((r) => r.path);
  const canKeep = (p: string) => safePrefix(p) === p && canSealedAppletRead(p) && folderWithin(reads, p);
  const allPrefixes = [...new Set([...declared.keys(), ...keptByThis, ...store.disabledFor(subject).filter(canKeep)])].filter((p) => safePrefix(p) === p && canSealedAppletRead(p)).sort();
  if (!allPrefixes.length) return null;

  return (
    <ul className="plain applet-kept" aria-label={`Offline folders for ${entry.manifest.name}`}>
      {allPrefixes.map((prefix) => {
        const folder = store.getFolder(rec.key, prefix);
        const active = !!folder && folder.keepers.includes(subject);
        const filesMode: FilesMode = declared.get(prefix) ?? folder?.filesMode ?? "none";
        const toggle = async (on: boolean) => {
          if (on) {
            await store.setManifestKeepDisabled(subject, prefix, false);
            await keepAndSync({ rec, pathPrefix: prefix, filesMode, keeper: subject });
          } else {
            // off stays off: neither its card's offline.keep nor its own vault.keep brings it back
            await store.setManifestKeepDisabled(subject, prefix, true);
            if (await store.unkeepFolder(rec.key, prefix, subject)) stopKeptWatch(rec.key, prefix);
          }
        };
        const status = folder?.lastError
          ? ` · Couldn't sync: ${folder.lastError}`
          : folder?.state === "locked"
          ? " · Locked"
          : folder?.state === "paused_cap"
          ? " · Paused (storage limit)"
          : folder?.state === "syncing"
          ? " · Syncing…"
          : "";
        return (
          <li key={prefix} className="line">
            <label className="small applet-kept-toggle">
              <input
                type="checkbox"
                checked={active}
                aria-label={`Keep ${prefix} offline for ${entry.manifest.name}`}
                onChange={(e) => void toggle(e.target.checked).catch(() => {})}
              />{" "}
              <span>
                {active && folder ? folderSummaryLine(folder) : `Keep ${prefix} offline`}
                {active && status ? <span className="quiet">{status}</span> : null}
              </span>
            </label>
          </li>
        );
      })}
    </ul>
  );
}

function AllowedIn({ rec, onChange }: { rec: VaultRecord; onChange: () => void }) {
  const applets = useApplets(rec, false);
  const several = useSeveral();
  // when a Revoke's taking back went no further than this device (applet/approvalStore.ts `takeBack`)
  const [said, setSaid] = useState<string | null>(null);
  // Revoke here is Revoke in the applet's menu: on a device with the person's key the approval is taken back on every
  // device, and the one left in the home vault never allows it here again
  const revoke = (subject: string, id: string, a: { manifest: { id: string; name: string } } | undefined) => void (async () => {
    const told = await takeBack(rec, id, a?.manifest.name ?? "this applet", a?.manifest.id ?? null);
    grants.revoke(subject); techne.forget(subject); forgetSaved(subject); void revokeAppletKept(subject).catch(() => {}); if (a) setDevicePick(dOf(approvalSubject(rec, id, a.manifest.id)), null); setSaid(told); onChange(); void giveBack(rec.key, "/settings/applets").catch((e: unknown) => setSaid([told, e instanceof Error ? e.message : "Your Parachute didn't answer."].filter(Boolean).join(" ")));
  })();
  // from the grants themselves, so a grant whose applet is gone from the vault can still be revoked
  const entryOf = (subject: string) => applets.state === "ok" ? applets.found.entries.find((e) => e.noteId === subject.slice(subjectOf(rec.key, "").length)) : undefined;
  // a sub-applet's (docs/SUB-APPLETS.md) right under its parent's, when its parent is allowed here too
  const granted = grants.subjects().filter((s) => s.startsWith(subjectOf(rec.key, "")));
  const parentHere = (s: string) => { const p = entryOf(s)?.parent; return p && granted.includes(subjectOf(rec.key, p.noteId)) ? p.noteId : null; };
  const withSubs = (s: string): string[] => [s, ...granted.filter((x) => parentHere(x) === s.slice(subjectOf(rec.key, "").length)).flatMap(withSubs)];
  const subjects = granted.filter((s) => !parentHere(s)).flatMap(withSubs);
  return <>{said && <li className="line"><p className="error" role="alert">{said}</p></li>}{subjects.map((subject) => {
    const id = subject.slice(subjectOf(rec.key, "").length);
    const a = entryOf(subject);
    const r = grants.record(subject);
    return (
      <li key={subject} className={a ? "line line-wrap" : "line"}>
        <span>{a ? <><span aria-hidden="true"><Glyph g={a.manifest.glyph} /></span> <strong>{a.manifest.name}</strong></> : <strong>An applet no longer in the vault</strong>} <span className="quiet">{a?.parent ? `part of ${a.parent.name}, ` : ""}in {rec.vault}{r?.grantedAt ? `, since ${day(r.grantedAt)}` : ""}</span></span>
        <button type="button" className="quiet-button" onClick={() => revoke(subject, id, a)}>Revoke</button>
        {a && <AppletServices subject={subject} entry={a} allowed={a.keys.scope === r?.scope} />}
        {a && <AppletKeptFolders rec={rec} subject={subject} entry={a} />}
        {a && asksVaults(a.app) && several && <ReachLine subject={approvalSubject(rec, id, a.manifest.id)} name={a.manifest.name} own={refOf(rec)} href={`/v/${encodeURIComponent(rec.key)}/a/${encodeURIComponent(id)}`} one={!!a.pickOne} />}
        {a?.techne && <TechneHeld rec={rec} subject={subject} entry={a} />}
        {a?.techneError && <p className="quiet applet-techne">It reaches nothing on Techne: {a.techneError}.</p>}
      </li>
    );
  })}</>;
}

/** What one applet reaches: its pick (signed, or kept here), else the home and its own vault; Change opens the shell's
 *  sheet over the applet. */
function ReachLine({ subject, name, own, href, one = false, keeps = false }: { subject: Subject; name: string; own: VaultRef | null; href: string; one?: boolean;
  /** Capture: one of Parachute's own applets, on a row of its own with where it works */ keeps?: boolean }) {
  const [read, setRead] = useState<PickRead | undefined>(undefined);
  const d = dOf(subject);
  useEffect(() => {
    let on = true;
    void signedPick(subject).then((p) => { if (on) setRead(p === undefined ? { pick: devicePick(d) } : p); }, () => { if (on) setRead({ unconfirmed: true }); });
    return () => { on = false; };
  }, [d]); // eslint-disable-line react-hooks/exhaustive-deps
  if (read === undefined) return null;
  const h = homeVault();
  const change = <Link className="link-button" to={`${href}?vaults=change`} aria-label={keeps ? `Change where ${name} works` : undefined}>Change</Link>;
  // Capture: one of Parachute's own applets, and the vault it works in as its own setting (T-476)
  if (keeps) return (
    <span className="reach-line own-applet"><strong>{name}</strong> <span className="quiet small">Parachute's applet</span><br />
      <span className="quiet">{"unconfirmed" in read ? unconfirmedLine(name) : worksIn(reachOf(read.pick, h ? refOf(h) : null, own, one))}</span> · {change}</span>
  );
  return (
    <span className="reach-line"><span className="quiet">{"unconfirmed" in read ? unconfirmedLine(name) : reachLine(name, reachOf(read.pick, h ? refOf(h) : null, own, one), undefined, one)}</span> · {change}</span>
  );
}

/** Parachute's own that reach across vaults, but Vault (none since T-582): what each reaches (`keeps`: false); or
 *  Capture, with the vault it works in (`keeps`: true). Their picks are kept in the main vault. */
function OwnReaches({ keeps }: { keeps: boolean }) {
  const h = homeVault();
  if (!h) return null;
  // (Vault lists every vault the person holds: it has no pick, T-476)
  const own = OFFICIAL_NAMES.filter((n) => { const p = parseApp(BUNDLED[n].record.fields.app); const k = (KEEPS_NOTES as readonly string[]).includes(n); return n !== LISTS_ALL && k === keeps && ((p.ok && asksVaults(p.app)) || k); });
  return <>{own.map((n) => {
    const m = BUNDLED[n].record.fields.applet as { id: string; name: string };
    return <li key={n} className="line"><ReachLine subject={approvalSubject(h, officialId(n), m.id)} name={m.name} own={null} href={officialPath(h.key, n)} keeps={(KEEPS_NOTES as readonly string[]).includes(n)} /></li>;
  })}</>;
}

/** The embeds allowed on this device, on the pages of one vault (docs/design/EMBED.md), each with Revoke. */
function EmbedsIn({ rec, onChange }: { rec: VaultRecord; onChange: () => void }) {
  const subjects = grants.subjects().map((s) => ({ s, p: embedSubjectParts(s) })).filter((x) => x.p?.hostVault === rec.key);
  return <>{subjects.map(({ s, p }) => {
    const r = grants.record(s);
    const from = listVaults().find((v) => v.key === p!.from);
    return (
      <li key={s} className="line">
        <span><strong>«{p!.name}»</strong> <span className="quiet">on a page in {rec.vault}{from && from.key !== rec.key ? `, from ${from.vault}` : ""}{r?.grantedAt ? `, since ${day(r.grantedAt)}` : ""}</span></span>
        <button type="button" className="quiet-button" onClick={() => { grants.revoke(s); onChange(); }}>Revoke</button>
      </li>
    );
  })}</>;
}

export default function AppletSettings({ vaults }: { vaults: VaultRecord[] }) {
  const mode = useGate();
  const run = useSelfTestRun();
  const [, setN] = useState(0);
  // the sandbox origin didn't answer: no check ran, so none is named
  const failed = run.unanswered ? [] : run.last?.checks.filter((c) => !c.ok) ?? [];
  // with no srcdoc frame (a web build told of a sandbox origin), the vault view is off too
  const notes = proxyOnly() ? "Parachute's own screens are off too." : "Every note opens in the vault view.";
  const staysOn = mode === "sealed" || mode === "approved-code";
  const { bad: proxyBad, failed: proxyFailed } = proxyStatus(mode, run, proxyAllowedNow());
  const noUa = !currentUserAgent();
  // the shell didn't say its version or webview: no run can start here, so none is offered
  const cantRun = run.known && (!run.version || !run.runtime);
  // what each reaches is a choice only with more than one vault (vault/several.ts)
  const several = useSeveral();
  return (
    <section className="card" aria-labelledby="s-applets">
      <h3 id="s-applets" className="sr-only">Applets on this device</h3>
      <p className="selftest-status" role="status">
        {run.running || (mode === "closed" && selfTestChecking(run)) ? "Checking that applets are sealed on this device…"
          : mode === "sealed" ? "Applets run sealed here."
          : mode === "approved-code" ? "Applets run approved code only here: one runs only while its code is the code you allowed."
          : run.unanswered ? `Applets are off on this device: ${UNANSWERED}. ${notes}`
          : run.last?.mode === "failed" ? `Applets are off on this device: the self-test failed${run.timedOut ? " (it didn't finish)" : ""}. ${notes}`
          : run.last && run.saveFailed ? `Applets are off on this device: the self-test passed${run.last.mode === "approved-code" ? " (approved code only)" : ""}, but its result could not be saved. Every note opens in the vault view.`
          : run.last && noUa ? `Applets are off on this device: the self-test passed${run.last.mode === "approved-code" ? " (approved code only)" : ""}, but the user agent is empty. Every note opens in the vault view.`
          : run.last ? "Applets are off on this device: no matching self-test result is stored. Every note opens in the vault view."
          : cantRun ? "Applets are off on this device: the self-test couldn't run (the app couldn't read its version or webview)."
          : noUa ? "Applets are off on this device: the user agent is empty. Every note opens in the vault view."
          : "Applets are off until the self-test has run on this device."}
      </p>
      {run.last && failed.length > 0 && mode !== "approved-code" && <ul className="check-list" aria-label="Checks that failed">{failed.map((c) => <li key={c.id} className="fail">✗ {c.label}</li>)}</ul>}
      {proxyBad && <p className="selftest-status" role="status">{staysOn
        ? "The separate applet frame failed its self-test, so applets use the previous frame and stay on."
        : run.last?.mode === "failed"
          ? "The separate applet frame also failed its self-test."
          : "The separate applet frame failed its self-test."}</p>}
      {proxyBad && proxyFailed.length > 0 && <ul className="check-list" aria-label="Separate frame checks that failed">{proxyFailed.map((c) => <li key={c.id} className="fail">✗ {c.label}</li>)}</ul>}
      {!cantRun && <button type="button" className="quiet-button" disabled={run.running || run.pending} onClick={() => { if (proxyOnly()) barAgain(); runSelfTest(); }}>Check again that applets are sealed</button>}
      <h4 className="settings-sub">Always open with</h4>
      <ul className="plain" aria-label="Defaults">{vaults.map((v) => <DefaultsIn key={v.key} rec={v} />)}</ul>
      {several && <><h4 className="settings-sub">Parachute's applets</h4>
      <ul className="plain" aria-label="Parachute's applets"><OwnReaches keeps /></ul>
      <h4 className="settings-sub">Vaults they reach</h4>
      <ul className="plain" aria-label="Vaults they reach"><OwnReaches keeps={false} /></ul></>}
      <h4 className="settings-sub">Allowed</h4>
      <ul className="plain" aria-label="Allowed applets">{vaults.map((v) => <AllowedIn key={v.key} rec={v} onChange={() => setN((n) => n + 1)} />)}</ul>
      <h4 className="settings-sub">On your pages</h4>
      <ul className="plain" aria-label="Allowed on your pages">{vaults.map((v) => <EmbedsIn key={v.key} rec={v} onChange={() => setN((n) => n + 1)} />)}</ul>
    </section>
  );
}
