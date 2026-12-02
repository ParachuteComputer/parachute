import UpdateSettings from "./UpdateSettings";
import { HomeUnreached } from "./HomeChoice";
import { OWN } from "../shell/updates";
import { openLinkOut, saveBlobOut, SAVE_MOST } from "../shell/device";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { Bar, backOrLauncher } from "../ui/Bar";
import { Link } from "react-router";
import { useVaults } from "../vault/hooks";
import { listVaults, type VaultRecord } from "../vault/store";
import { siteOf } from "../vault/site";
import AppletSettings from "./AppletSettings";
import FrameSettings from "./FrameSettings";
import { homeVault, readFrameRecord, useFrameSource } from "../shell/frameSource";
import ThemeSettings from "./ThemeSettings";
import ServicesSettings from "./ServicesSettings";
import { appletsNow, subscribeApplets } from "../applet/useApplets";
import { deviceGrants, subjectOf } from "../applet/grants";
import { embedSubjectParts, isEmbedSubject } from "../applet/embeds";
import KeySettings from "../key/KeySettings";
import KeyringSettings from "../key/KeyringSettings";
import ApprovalSettings from "../key/ApprovalSettings";
import SecuritySettings from "../key/SecuritySettings";
import NotifySettings from "./NotifySettings";
import { AskWhose, WhoseLine } from "./Whose";
import { useParachutes, type ParachuteLine } from "../shell/parachutes";
import { listHub } from "../shell/homeSettings";
import { askVault, signOutOf } from "../vault/signInFlow";
import { signOutVault } from "../vault/signOut";
import { copyOf, leaveVault, sharesByEmail, vaultPeople } from "../vault/sharing";
import { dismissVault, newVaultsOn, newVaultsRev, opensAs, startAddVault, subscribeNewVaults } from "../vault/newVaults";
import BundleChoice from "./BundleChoice";
import AccountSettings from "./AccountSettings";
import BundleSections from "./BundleSections";
import { appletsNeedingWrite, forgetOwnWrite, giveBack, heldLevel, ownWrite } from "../vault/reach";
import { reachCount, reachLine, why } from "./reachWords";
import { useReachers } from "./useVaultPick";
import { anchorNow, forgetOwnKey, ownKey } from "../applet/approvalStore";
import { useKey } from "../key/key";
import { nativeNow } from "../services/native";
import { DEFAULTS } from "../shell/levelRules";
import { onLevels } from "../shell/levels";
import { useWhose } from "../vault/whose";
import { useSeveral } from "../vault/several";
import { ownFrame, settingsShown, usesCards } from "./settingsShown";

/** What the app does with a person's data (docs/PRIVACY.md); the stores ask that it be reachable in the app. */
const PRIVACY = "https://parachute.computer/privacy/";


/** One vault this device holds, in one line: its name, and what Parachute holds of it and what for (reachWords.ts). A tap
 *  on it shows why in a sentence, whose it is, and Read only, Sign in again and Sign out; Open stays beside it. */

function VaultRow({ v }: { v: VaultRecord }) {
  const whose = useWhose()(v);
  const g = deviceGrants();
  // the applets allowed here, by name, as Applets lists them: read again when the vault's applets are, and when a grant
  // here comes or goes (a Revoke in Applets, on this screen)
  useSyncExternalStore(subscribeApplets, () => { const e = appletsNow(v.key); return e?.state === "ok" ? e.at : e?.state ?? ""; });
  useSyncExternalStore(g.onChange, () => g.subjects().map((s) => { const r = g.record(s); return `${s} ${r?.scope ?? ""} ${r?.expires ?? ""}`; }).join("|"));
  const read = appletsNow(v.key);
  const live = (s: string) => { const r = g.record(s); return !!r && (r.expires === null || Date.parse(r.expires) > Date.now()); };
  const here = g.subjects().filter((s) => s.startsWith(subjectOf(v.key, "")) && live(s));
  const entries = here.map((s) => (read?.state === "ok" ? read.found.entries.find((x) => subjectOf(v.key, x.noteId) === s) : undefined));
  const allowed = here.flatMap((s, i) => { const e = entries[i]; return e && !e.newer && g.status(s, e.keys.scope, e.keys.html) !== "none" ? [e.manifest.name] : []; });
  // a component from this vault allowed on a page (applet/embeds.ts) reaches it too
  const embeds = g.subjects().filter((s) => isEmbedSubject(s) && live(s)).map(embedSubjectParts).filter((p) => p?.from === v.key).map((p) => `«${p!.name}» on a page`);
  // grants here whose applets this device hasn't read (still reading, the vault not answering, made for a newer app):
  // what they need isn't known, so the vault is never called unused
  const unknown = here.length > 0 && (read?.state !== "ok" || entries.some((e) => e?.newer));
  const level = heldLevel(v);
  const home = homeVault()?.key === v.key;
  // the applets that reach it through their pick (docs/ACCESS.md proposal 5), read again with the grants and the
  // applets here, so a Revoke elsewhere on this screen shows at once
  const reachers = useReachers(`${g.subjects().join(" ")}|${listVaults().map((x) => { const a = appletsNow(x.key); return `${x.key}:${a?.state === "ok" ? a.at : a?.state ?? ""}`; }).join(" ")}`);
  const across = reachers?.get(v.key) ?? [];
  const alone = !useSeveral();
  const facts = { level, home, applets: [...allowed, ...embeds], unknown, own: ownWrite(v), theirs: whose !== "mine", across, alone };
  // write that no applet allowed here needs (the person's own, or held from before this app asked per vault): theirs to give back
  const needing = appletsNeedingWrite(v);
  const giveable = level === "write" && needing !== null && !needing.length && !home;
  return (
    <li className="vault-row">
      <details className="vault-more">
        <summary><strong className="vault-name">{v.vault}</strong><span className="vault-reach">{reachLine(facts)}</span></summary>
        <div className="vault-detail">
          <p className="small">{why(facts).long}</p>
          <WhoseLine v={v} />
          <div className="vault-acts">
            {giveable && <button type="button" className="quiet-button" aria-label={`Read only: ${v.vault}`} onClick={() => { forgetOwnWrite(v); void giveBack(v.key, "/settings"); }}>Read only</button>}
            <button type="button" className="quiet-button" aria-label={`Sign in again to ${v.vault}`} onClick={() => void askVault(v, heldLevel(v) ?? "read", "open", "/settings").then((u) => window.location.assign(u), () => undefined)}>Sign in again</button>
            <button type="button" className="quiet-button" aria-label={`Sign out of ${v.vault}`} onClick={() => signOutVault(v)}>Sign out</button>
          </div>
          {sharesByEmail(v) && whose !== "mine" && <SharedWithYou v={v} />}
        </div>
      </details>
      <Link className="quiet-button" to={`/v/${encodeURIComponent(v.key)}`} aria-label={`Open ${v.vault}`}>Open</Link>
    </li>
  );
}

/** A vault someone shared with you on Parachute Cloud (T-476): take a copy of it, and leave it. Here because Settings is
 *  the one screen every guest reaches (a guest with no vault of their own has no Vault applet to hold Sharing). */
function SharedWithYou({ v }: { v: VaultRecord }) {
  // shown only when Cloud says this account doesn't own it (this device's "not mine" is only what the person said)
  const [guest, setGuest] = useState(false);
  useEffect(() => { let on = true; vaultPeople(v).then((r) => { if (on) setGuest(r.people === null && r.why === "not_owner"); }, () => {}); return () => { on = false; }; }, [v.key]);
  const [busy, setBusy] = useState<"copy" | "leave" | null>(null);
  const [asking, setAsking] = useState(false);
  const [said, setSaid] = useState("");
  const copy = () => {
    setBusy("copy"); setSaid("");
    // (the most this device can save as one file, asked before the copy is read: device.ts SAVE_MOST)
    copyOf(v, "copy", SAVE_MOST).then((b) => saveBlobOut(`${v.vault}.tar`, b)).then(() => setSaid(`A copy of ${v.vault} is in your downloads.`))
      .catch((e: unknown) => setSaid(e instanceof Error ? e.message : "No copy made.")).finally(() => setBusy(null));
  };
  const leave = () => {
    setBusy("leave"); setSaid("");
    leaveVault(v).then((left) => { if (left) { signOutVault(v); return; } setSaid("You weren't on it any more."); setBusy(null); setAsking(false); },
      (e: unknown) => { setSaid((e as { status?: number })?.status === 404 ? `You aren't on ${v.vault} any more.` : e instanceof Error ? e.message : "Not left."); setBusy(null); setAsking(false); });
  };
  if (!guest) return null;
  return (
    <div className="vault-shared">
      <p className="small">Shared with you. You can take a copy of everything in it before you leave.</p>
      {!asking ? <div className="vault-acts">
        <button type="button" className="quiet-button" aria-label={`Take a copy of ${v.vault}`} disabled={busy !== null} onClick={copy}>{busy === "copy" ? "Saving…" : "Take a copy"}</button>
        <button type="button" className="quiet-button" aria-label={`Leave ${v.vault}`} disabled={busy !== null} onClick={() => setAsking(true)}>Leave</button>
      </div> : <>
        <p className="small">Leave {v.vault}? You can no longer read or change it, on any device. What you wrote stays, under your name.</p>
        <div className="vault-acts">
          <button type="button" className="quiet-button" aria-label={`Leave ${v.vault} now`} disabled={busy !== null} onClick={leave}>{busy === "leave" ? "Leaving…" : "Leave"}</button>
          <button type="button" className="quiet-button" disabled={busy !== null} onClick={() => setAsking(false)}>Not now</button>
        </div>
      </>}
      {said && <p className="small" role="status">{said}</p>}
    </div>
  );
}

/** The person's vaults on a Parachute that this device doesn't read (docs/design/SCOPES.md): behind one line that counts
 *  them, one quiet line each. A tap asks the hub to read that one vault (vault/newVaults.ts); Not now stops offering it here. */
function VaultsToAdd({ hub, name }: { hub: string; name: string }) {
  useSyncExternalStore(subscribeNewVaults, newVaultsRev);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fresh = newVaultsOn(hub);
  if (!fresh.length) return null;
  const add = (v: string) => {
    if (busy) return;
    setBusy(true); setError("");
    // the app leaves for the hub; it stays busy until then
    startAddVault(hub, v).then((u) => window.location.assign(u), (e: unknown) => { setError(e instanceof Error ? e.message : "Your hub didn't answer."); setBusy(false); });
  };
  return (
    <details className="parachute-more">
      <summary>{fresh.length === 1 ? "1 more vault there, not open here" : `${fresh.length} more vaults there, not open here`}</summary>
      <p className="small quiet">Open one and Parachute reads that one vault; an applet there asks for more on its card.</p>
      <ul className="parachute-new plain" aria-label={`Vaults to open on ${name}`}>
        {fresh.map((v) => (
          <li key={v}>
            <button type="button" className="parachute-new-add" disabled={busy} onClick={() => add(v)}>Open <b>{v}</b>{((l) => l && <span className="quiet"> · {l}</span>)(opensAs(hub, v).line)}</button>
            <button type="button" className="quiet-button" disabled={busy} aria-label={`Not now: ${v}`} onClick={() => dismissVault(hub, v)}>Not now</button>
          </li>
        ))}
        {error && <li className="error" role="alert">{error}</li>}
      </ul>
    </details>
  );
}

/** A group of Settings: a title, and the sections under it (each with its own small heading). Hidden while none of its
 *  sections shows (styles.css). */
function Group({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return <div className="settings-group" role="group" aria-labelledby={id}><h2 id={id}>{title}</h2>{children}</div>;
}

/** What decides which sections for the person's key show (settingsShown.ts), read for this screen. */
function useShown(vaults: VaultRecord[]) {
  const isMine = useWhose();
  const fs = useFrameSource();
  const home = homeVault(vaults);
  const [key, setKey] = useState(false);
  const [securitySet, setSecuritySet] = useState(false);
  // the applets as their section reads them (AppletSettings), across every vault here, read again when it reads them
  useSyncExternalStore(subscribeApplets, () => vaults.map((v) => { const e = appletsNow(v.key); return e?.state === "ok" ? e.at : e?.state ?? ""; }).join());
  const applets = vaults.flatMap((v) => { const e = appletsNow(v.key); return e?.state === "ok" ? e.found.entries : []; });
  // the key, again when Settings → Your key adds or removes it (on a device; a test build's key is there from the start)
  const npub = useKey()?.npub;
  useEffect(() => {
    let on = true;
    forgetOwnKey();
    void ownKey().then((k) => { if (on) setKey(!!k); });
    return () => { on = false; };
  }, [npub]);
  useEffect(() => {
    let on = true;
    const levels = () => void nativeNow().then((n) => n?.levelsStatus()).then((s) => {
      if (on && s) setSecuritySet(s.passcode || (Object.keys(DEFAULTS) as (keyof typeof DEFAULTS)[]).some((k) => s.levels[k] !== DEFAULTS[k]));
    }, () => undefined);
    levels();
    const off = onLevels(levels);
    return () => { on = false; off(); };
  }, []);
  // the home's frame record, read when Settings shows (the frame area reads it too, but isn't shown here)
  useEffect(() => { void readFrameRecord(); }, [home?.key]);
  const shown = settingsShown({ key, home: !!home && isMine(home) === "mine", applets, securitySet, anchor: !!anchorNow(),
    frame: ownFrame(fs.read, fs.choice.run), ownVaults: vaults.filter((v) => isMine(v) === "mine").length });
  return { ...shown, cards: key && applets.some(usesCards) };
}

/** A Parachute in a sentence: "your Parachute" for the one with the home vault, else its name, else its site (its whole
 *  address when another on the list has the same site). */
const said = (p: ParachuteLine, all: readonly ParachuteLine[] = []) => (p.home ? "your Parachute" : p.name !== p.host ? p.name
  : all.some((o) => o.hub !== p.hub && siteOf(o.hub) === siteOf(p.hub)) ? p.host : siteOf(p.hub));

/** The one place for what this device holds. Later sections (applets, the self-test) join here. */
export default function Settings({ children }: { children?: ReactNode }) {
  const vaults = useVaults();
  const parachutes = useParachutes();
  const shown = useShown(vaults);
  // one vault of their own and nothing shared: no talk of a main vault or of what reaches which (vault/several.ts)
  const several = useSeveral();
  return (
    <main className="screen settings">
      <Bar title="Settings" back={true} onBack={backOrLauncher} />
      {/* the home can't be reached: said first, with the vaults that can be made home */}
      <HomeUnreached />
      <Group id="g-you" title="You">
        <KeySettings />
        {shown.approving && <ApprovalSettings />}
        <KeyringSettings cards={shown.cards} />
        <BundleChoice />
        <ThemeSettings />
        {shown.frame && <FrameSettings />}
      </Group>
      <Group id="g-parachutes" title="Your Parachutes">
        <section className="card" aria-labelledby="s-vaults">
          <h3 id="s-vaults" className="sr-only">Your vaults</h3>
          {several && <p className="settings-lead">Parachute reaches your main vault, and another vault only when you open it or allow an applet there.</p>}
          <AskWhose vaults={vaults} />
          {parachutes.length ? parachutes.map((p) => (
            <section key={p.hub} className="settings-parachute" aria-label={`Parachute: ${said(p, parachutes)}`}>
              {/* its site beside its name, when it is called by a name (never a port: plainwords.spec) */}
              <h4>{p.home ? "Your Parachute" : said(p, parachutes)}{(p.home || p.name !== p.host) && <span className="quiet small">{siteOf(p.hub)}</span>}</h4>
              {p.vaults.length ? <>
                {several && <p className="small quiet">{reachCount(p.vaults.length)}</p>}
                <ul className="plain vault-rows">{p.vaults.map((v) => <VaultRow key={v.key} v={v} />)}</ul>
                <VaultsToAdd hub={p.hub} name={said(p, parachutes)} />
                <p className="small"><Link to={`/add?hub=${encodeURIComponent(p.hub)}`}>Sign in again</Link> <span className="quiet">(sees which vaults you have there now)</span>{" · "}
                  <button type="button" className="quiet-button" onClick={() => signOutOf(p.hub, signOutVault)}>Sign out of {said(p, parachutes)}</button></p>
              </> : <p className="small">On your list, not signed in on this device. <Link to={`/add?hub=${encodeURIComponent(p.hub)}`} aria-label={`Sign in to ${said(p, parachutes)}`}>Sign in</Link>{" · "}
                <button type="button" className="quiet-button" onClick={() => void listHub(p.hub, false).catch(() => undefined)}>Take off the list</button></p>}
            </section>
          )) : <p className="quiet">None yet.</p>}
          <p className="small"><Link to="/vaults/new">New vault</Link>{" · "}<Link to="/add">Add a Parachute</Link>{" · "}<Link to="/accept">Accept an invite</Link></p>
        </section>
        <section className="card" aria-labelledby="s-ai">
          <h3 id="s-ai">Your AI</h3>
          <p className="small">Claude, ChatGPT and other AIs reach your vaults through one address. <Link to="/connect">Connect an AI</Link></p>
          <p className="small">What applets are built from, drawn in your look: <Link to="/parts">Parts for building applets</Link></p>
        </section>
        <AppletSettings vaults={vaults} />
        <ServicesSettings />
      </Group>
      {/* on Parachute Cloud only (AccountSettings: hidden elsewhere, and the group with it) */}
      <Group id="g-account" title="Your account">
        <AccountSettings />
      </Group>
      <Group id="g-device" title="This device">
        {shown.security && <SecuritySettings />}
        <NotifySettings />
      </Group>
      <Group id="g-updates" title="Updates">
        <UpdateSettings />
        <p className="screen-foot quiet">Parachute {__APP_VERSION__}{OWN.commit && <> · {OWN.commit}</>}{" · "}
          <a href={PRIVACY} onClick={(e) => { e.preventDefault(); void openLinkOut(PRIVACY).catch(() => undefined); }}>Privacy</a></p>
      </Group>
      {/* the sections the person's applets draw (BundleSections.tsx): last, so a frame that changes height moves nothing
          of Settings' own under a tap */}
      <Group id="g-applets" title="From your applets">
        <BundleSections vaults={vaults} />
      </Group>
      {children}
    </main>
  );
}
