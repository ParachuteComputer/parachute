import { useOutbox, useSignOutGuard } from "../shell/Outbox";
import UpdateSettings from "./UpdateSettings";
import { HomeUnreached } from "./HomeChoice";
import { OWN } from "../shell/updates";
import { openLinkOut, progressWords, type Progress } from "../shell/device";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Bar, backOrLauncher } from "../ui/Bar";
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { List } from "../kit/parts";
import { toast } from "../kit/screen";
import { useTheme } from "../theme/store";
import { onCloud } from "../vault/onCloud";
import { inShell } from "../vault/oauth";
import { useVaults } from "../vault/hooks";
import { listVaults, vaultUrlOf, type VaultRecord } from "../vault/store";
import { subscribeTranscription, transcriptionKnown, transcriptionStatusLabel } from "../vault/transcription";
import { siteOf } from "../vault/site";
import AppletSettings from "./AppletSettings";
import StorageSettings from "./StorageSettings";
import { deviceKept, formatBytes, keptBytes as keptBytesOf } from "../vault/kept";
import FrameSettings from "./FrameSettings";
import { homeVault, readFrameRecord, useFrameSource } from "../shell/frameSource";
import ThemeSettings from "./ThemeSettings";
import ServicesSettings from "./ServicesSettings";
import TechneSettings from "./TechneSettings";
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
import { askVault, vaultsOn } from "../vault/signInFlow";
import { outboxSender } from "../vault/outbox";
import { unsent as isUnsent } from "../vault/outbox/types";
import { pendingClears, retryClearVault, signOutVault, usePendingClears, type PendingClear } from "../vault/signOut";
import { draftsFor, leaveRefusal } from "../vault/drafts";
import { downloadVault, exportName, leaveVault, sharesByEmail, vaultPeople } from "../vault/sharing";
import { subscribeUnreadable, unreadableNow } from "../vault/unreadable";
import { dismissVault, newVaultsOn, newVaultsRev, opensAs, startAddVault, subscribeNewVaults } from "../vault/newVaults";
import BundleChoice from "./BundleChoice";
import AccountSettings from "./AccountSettings";
import BundleSections from "./BundleSections";
import { appletsNeedingWrite, forgetOwnWrite, giveBack, heldLevel, noteOwnWrite, ownWrite } from "../vault/reach";
import { reachCount, reachLine, why } from "./reachWords";
import { useReachers } from "./useVaultPick";
import { anchorNow, forgetOwnKey, ownKey } from "../applet/approvalStore";
import { useKey } from "../key/key";
import { nativeNow } from "../services/native";
import { DEFAULTS } from "../shell/levelRules";
import { onLevels } from "../shell/levels";
import { useWhose, whoseSaid } from "../vault/whose";
import { useSeveral } from "../vault/several";
import { ownFrame, settingsShown, usesCards, usesJoin } from "./settingsShown";
import { goTo } from "../vault/hubPage";

/** What the app does with a person's data (docs/PRIVACY.md); the stores ask that it be reachable in the app. */
const PRIVACY = "https://parachute.computer/privacy/";


/** Sign-out from Settings: when it leaves no vault on this device, and nothing of one not cleared, Settings has nothing
 *  left to show (its vaults page would say "None yet."): the first screen, to sign in or start, with a word that it is done. */
function useSignedOut() {
  const navigate = useNavigate();
  return (name: string) => {
    // (a vault not fully cleared from this device stays on Vaults, with Clear again: never a "signed out" over it)
    if (listVaults().length || pendingClears().length) return;
    toast(`Signed out of ${name}.`);
    navigate("/", { replace: true });
  };
}

/** One vault this device holds, in one line: its name, and what Parachute holds of it and what for (reachWords.ts). A tap
 *  on it shows why in a sentence, whose it is, and Read only, Download (a vault of the person's own), Sign in again and
 *  Sign out; Open stays beside it, or a word that its Parachute can't read it. */

function VaultRow({ v }: { v: VaultRecord }) {
  const whose = useWhose()(v);
  // ?again=<key> (copy/signInEnded.ts signInAgainHref): a screen whose sign-in ended sent the person here; this row
  // opens with its Sign in again ready for them, a sign-in for this vault alone
  const [params] = useSearchParams();
  const again = params.get("again") === v.key;
  // each arrival counts, the screen already open or not (the route stays mounted across ?again= taps)
  const arrival = useLocation().key;
  const more = useRef<HTMLDetailsElement>(null), againButton = useRef<HTMLButtonElement>(null), signOutButton = useRef<HTMLButtonElement>(null);
  // what hasn't reached this vault yet is asked about before it goes (shell/Outbox.tsx)
  const guard = useSignOutGuard(signOutVault, useSignedOut());
  useEffect(() => {
    if (!again || !more.current) return;
    more.current.open = true;
    (whose === "mine" ? againButton : signOutButton).current?.focus({ preventScroll: true });
    more.current.scrollIntoView?.({ block: "center" });
  }, [again, arrival, whose]);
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
  const vaultApi = (() => { try { return `${vaultUrlOf(v).replace(/\/+$/, "")}/api`; } catch { return null; } })();
  const txReadiness = useSyncExternalStore(subscribeTranscription, () => (vaultApi ? transcriptionKnown(vaultApi) : null), () => null);
  const txLabel = transcriptionStatusLabel(txReadiness);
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
  // its hub answered that it can't read it (vault/unreadable.ts): said beside Try again in place of Open
  const unreadable = useSyncExternalStore(subscribeUnreadable, () => unreadableNow(v.key));
  const [said, setSaid] = useState("");
  return (
    <li className="vault-row">
      <details className="vault-more" ref={more}>
        <summary><strong className="vault-name">{v.vault}</strong><span className="vault-reach">{reachLine(facts)}</span></summary>
        <div className="vault-detail">
          {unreadable && <p className="small">Its Parachute couldn't read {v.vault} when last asked. Try again opens it once it can.</p>}
          <p className="small">{why(facts).long}</p>
          {txLabel && <p className="small quiet">Transcription: {txLabel}{txReadiness?.hint ? `. ${txReadiness.hint}` : ""}</p>}
          <WhoseLine v={v} />
          <div className="vault-acts">
            {giveable && <button type="button" className="quiet-button" aria-label={`Read only: ${v.vault}`} onClick={() => { setSaid(""); const hadOwn = ownWrite(v); forgetOwnWrite(v); void giveBack(v.key, "/settings/vaults").catch((e: unknown) => { if (hadOwn) noteOwnWrite(v); setSaid(e instanceof Error ? e.message : "Your Parachute didn't answer."); }); }}>Read only</button>}
            <button ref={againButton} type="button" className="quiet-button" aria-label={`Sign in again to ${v.vault}`} onClick={() => { setSaid(""); void askVault(v, heldLevel(v) ?? "read", "open", "/settings/vaults").then((u) => goTo(u)).catch((e: unknown) => setSaid(e instanceof Error ? e.message : "Your Parachute didn't answer.")); }}>Sign in again</button>
            <button ref={signOutButton} type="button" className="quiet-button" aria-label={`Sign out of ${v.vault}`} onClick={() => guard.ask(v)}>Sign out</button>
            {/* last: its line goes under the buttons */}
            {/* (one never said whose, not a guest's share, may be the person's own too: offered, the export says if not) */}
            {(whose === "mine" || (whoseSaid(v) === null && !sharesByEmail(v))) && <DownloadMine v={v} label={whose === "mine" ? "Download my vault" : "Download a copy"} />}
          </div>
          {said && <p className="error small" role="alert">{said}</p>}
          {sharesByEmail(v) && whose !== "mine" && <SharedWithYou v={v} />}
          {guard.sheet}
        </div>
      </details>
      {/* unreadable: said so, and Try again (opening it reads it, and a read that answers clears the word) */}
      {unreadable ? <span className="vault-state small">Can't be read <Link className="quiet-button" to={`/v/${encodeURIComponent(v.key)}`} aria-label={`Try ${v.vault} again`}>Try again</Link></span>
        : <Link className="quiet-button" to={`/v/${encodeURIComponent(v.key)}`} aria-label={`Open ${v.vault}`}>Open</Link>}
    </li>
  );
}

/** Download my vault: the vault's own export (`GET <vault>/api/export`, a tar of Markdown notes and their attachments),
 *  read with this device's sign-in and saved to Downloads, on Parachute Cloud or a Parachute of one's own. The installed
 *  app streams it to disk as it comes, with how far it is on the button (vault/sharing.ts downloadVault). */
function DownloadMine({ v, label }: { v: VaultRecord; label: string }) {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [said, setSaid] = useState<{ ok: boolean; line: string } | null>(null);
  const download = () => {
    setBusy(true); setSaid(null); setProgress(null);
    downloadVault(v, "download", exportName(v.vault), setProgress)
      // (a browser saves it itself, after this; the installed app has saved it by now)
      .then((name) => setSaid({ ok: true, line: inShell() ? `Saved as ${name}.` : `Your browser is saving ${name}.` }))
      .catch((e: unknown) => setSaid({ ok: false, line: e instanceof Error ? e.message : "The download couldn't be made." }))
      .finally(() => { setBusy(false); setProgress(null); });
  };
  return <>
    <button type="button" className="quiet-button" aria-label={`${label}: ${v.vault}`} disabled={busy} onClick={download}>
      {busy ? `Downloading…${progress?.written ? ` ${progressWords(progress)}` : ""}` : label}
    </button>
    {/* (kept on the page, so a screen reader says the line when it comes) */}
    <span className="vault-said small" role="status">{said?.ok ? said.line : ""}</span>
    {said && !said.ok && <span className="vault-said error small" role="alert">{said.line}</span>}
  </>;
}

/** A vault someone shared with you on Parachute Cloud (T-476): take a copy of it, and leave it. Here because Settings is
 *  the one screen every guest reaches (a guest with no vault of their own has no Vault applet to hold Sharing). */
function SharedWithYou({ v }: { v: VaultRecord }) {
  // shown when Cloud says this account doesn't own it (this device's "not mine" is only what the person said; Cloud
  // answers a guest not_owner, a 403 too: vault/sharing.ts)
  const [guest, setGuest] = useState(false);
  useEffect(() => { let on = true; vaultPeople(v).then((r) => { if (on) setGuest(r.people === null && r.why === "not_owner"); }, () => {}); return () => { on = false; }; }, [v.key]);
  const [busy, setBusy] = useState<"copy" | "leave" | null>(null);
  const [asking, setAsking] = useState(false);
  const [said, setSaid] = useState("");
  const unsent = useOutbox().filter((i) => i.vault.key === v.key && isUnsent(i)).length;
  const copy = () => {
    setBusy("copy"); setSaid("");
    // (the installed app streams it to disk as it comes, any size: vault/sharing.ts downloadVault)
    downloadVault(v, "copy", `${v.vault}.tar`).then(() => setSaid(`A copy of ${v.vault} is in your downloads.`))
      .catch((e: unknown) => setSaid(e instanceof Error ? e.message : "No copy made.")).finally(() => setBusy(null));
  };
  const leave = async () => {
    setBusy("leave"); setSaid("");
    // a note begun for it and not saved would go with it: said first, never dropped unasked (vault/drafts.ts)
    const ds = await draftsFor(v.key, { known: true }).catch(() => null);
    if (!ds) { setSaid("Parachute couldn't check this device for notes not saved yet. Try again."); setBusy(null); setAsking(false); return; }
    if (ds.length) {
      setSaid(leaveRefusal(v.vault, ds, true));
      setBusy(null); setAsking(false);
      return;
    }
    await leaveVault(v).then(async (left) => { if (left) { await signOutVault(v); return; } setSaid("You weren't on it any more."); setBusy(null); setAsking(false); },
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
        {/* (as the Vault applet's Leave: not while what you wrote here hasn't reached it) */}
        {unsent > 0 && <p className="small">{unsent === 1 ? "One thing you wrote hasn't" : `${unsent} things you wrote haven't`} reached it yet. Send or discard {unsent === 1 ? "it" : "them"} first. <button type="button" className="quiet-button" onClick={() => void outboxSender().sendNow(v.key)}>Send now</button></p>}
        <div className="vault-acts">
          <button type="button" className="quiet-button" aria-label={`Leave ${v.vault} now`} disabled={busy !== null || unsent > 0} onClick={() => void leave()}>{busy === "leave" ? "Leaving…" : "Leave"}</button>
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
    startAddVault(hub, v).then((u) => goTo(u)).catch((e: unknown) => { setError(e instanceof Error ? e.message : "Your Parachute didn't answer."); setBusy(false); });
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
 *  sections shows, and a small heading whose list is empty with it: told by a class, never by `:has()`, which the
 *  Daylight DC-1's older WebView drops whole (styles.css; kit/oldWebviewCss.test.ts reads the shell's sheet too). */
function Group({ id, title, quiet, children }: { id: string; title: string; /** named for a screen reader only: the bar says it */ quiet?: boolean; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const look = () => tidyGroup(el);
    look();
    const watch = new MutationObserver(look);
    watch.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ["style"] });
    return () => watch.disconnect();
  }, []);
  return <div ref={box} className="settings-group" role="group" aria-labelledby={id}><h2 id={id} className={quiet ? "sr-only" : undefined}>{title}</h2>{children}</div>;
}
/** Hide a group with nothing in it but its title (and section places not yet drawn), and a small heading whose list
 *  under it is empty. Only changes a class when it differs, so the observer settles. */
export function tidyGroup(el: HTMLElement) {
  const blank = (c: Element) => c.tagName === "H2" || (c.classList.contains("bundle-section-place") && !c.childElementCount && !c.getAttribute("style"));
  const empty = [...el.children].every(blank);
  if (el.classList.contains("settings-group-empty") !== empty) el.classList.toggle("settings-group-empty", empty);
  for (const h of el.querySelectorAll<HTMLElement>(".settings-sub")) {
    const next = h.nextElementSibling;
    const hide = !!next && next.matches("ul.plain") && !next.childElementCount;
    if (h.hidden !== hide) h.hidden = hide;
  }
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
  return { ...shown, cards: key && applets.some(usesCards), join: applets.some(usesJoin) };
}

/** A Parachute in a sentence: "your Parachute" for the one with the home vault, else its name, else its site (its whole
 *  address when another on the list has the same site). */
const said = (p: ParachuteLine, all: readonly ParachuteLine[] = []) => (p.home ? "your Parachute" : p.name !== p.host ? p.name
  : all.some((o) => o.hub !== p.hub && siteOf(o.hub) === siteOf(p.hub)) ? p.host : siteOf(p.hub));

/** Settings' pages (T-476 coherence, call 2; docs/NAVIGATION.md, "Where Settings lives"): a short list, each row a page
 *  with its own address, saying what is set there now. Back from a page is Settings, a reload and a link land on it. */
export const SETTINGS_PAGES = ["you", "look", "vaults", "ai", "applets", "notifications", "storage", "account", "device", "about"] as const;
export type SettingsPage = (typeof SETTINGS_PAGES)[number];
const TITLE: Record<SettingsPage, string> = {
  you: "You", look: "Look", vaults: "Vaults", ai: "Your AI", applets: "Applets", notifications: "Notifications", storage: "Storage", account: "Your account", device: "This device", about: "About and updates",
};
/** Where an older address's part of Settings is now (`/settings#account`, the update line's `#s-updates`). */
const OLD_PARTS: Record<string, SettingsPage> = { "#account": "account", "#g-account": "account", "#s-updates": "about", "#g-updates": "about", "#s-look": "look" };

const LOOK_NAME: Record<string, string> = { paper: "Paper", ink: "Ink", studio: "Studio", gallery: "Gallery", broadsheet: "Broadsheet" };

/** The one place for what this device holds: the list, or one of its pages. */
export default function Settings() {
  const { page } = useParams();
  const { hash } = useLocation();
  const vaults = useVaults();
  const shown = useShown(vaults);
  const t = useTheme();
  const home = homeVault(vaults);
  const cloud = onCloud(home);
  const navigate = useNavigate();
  const keptStore = deviceKept();
  useSyncExternalStore(keptStore.subscribe, keptStore.version);
  useEffect(() => { void keptStore.ready(); }, [keptStore]);
  const keptBytes = keptBytesOf(keptStore.allFolders());
  // an older address of a part of Settings, kept by links already out there: its page, in its place
  if (!page && OLD_PARTS[hash]) return <Navigate to={`/settings/${OLD_PARTS[hash]}`} replace />;
  if (page !== undefined && !(SETTINGS_PAGES as readonly string[]).includes(page)) return <Navigate to="/settings" replace />;
  if (page === undefined) {
    const open = (p: SettingsPage) => () => navigate(`/settings/${p}`);
    const rows: { p: SettingsPage; aside?: string; show?: boolean }[] = [
      { p: "you", aside: shown.approving || shown.cards ? "Your key" : undefined },
      { p: "look", aside: `${LOOK_NAME[t.theme.palette ?? t.theme.look] ?? t.theme.look} · ${t.tokens.daylight === "true" ? "Daylight" : t.tokens.scheme === "dark" ? "Dark" : "Light"}` },
      { p: "vaults", aside: vaults.length ? vaults.slice(0, 2).map((v) => v.vault).join(", ") + (vaults.length > 2 ? ` +${vaults.length - 2}` : "") : undefined },
      { p: "ai" },
      { p: "applets" },
      // one screen on every platform (T-668 1.5): this device, the person's other devices, mutes
      { p: "notifications" },
      { p: "storage", aside: keptBytes > 0 ? formatBytes(keptBytes) : undefined },
      { p: "account", show: cloud },
      { p: "device", show: shown.security },
      { p: "about", aside: `Parachute ${__APP_VERSION__}` },
    ];
    return (
      <main className="screen settings settings-list">
        <Bar title="Settings" back={true} onBack={backOrLauncher} />
        {/* the home can't be reached: said first, with the vaults that can be made home */}
        <HomeUnreached />
        <List label="Settings" hideLabel rows={rows.filter((r) => r.show !== false).map((r) => ({ key: r.p, title: TITLE[r.p], aside: r.aside, go: true, onPress: open(r.p) }))} />
      </main>
    );
  }
  return <SettingsPageView page={page as SettingsPage} />;
}

function PendingClearRow({ entry }: { entry: PendingClear }) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  // cleared at last, and nothing else here: the first screen, as a sign-out of the last vault goes
  const signedOut = useSignedOut();
  const retry = async () => {
    setBusy(true);
    setSaid("");
    try {
      const res = await retryClearVault(entry.key, entry.origin);
      if (res && !res.ok) setSaid(`Still couldn't clear: ${res.errors.map((e) => e.message).join("; ")}`);
      else if (res) signedOut(entry.vault);
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="vault-row vault-row-pending" role="status">
      <div>
        <strong>{entry.vault}</strong>
        <span className="quiet"> · Signed out, not fully cleared</span>
        {entry.origin && <span className="quiet small"> ({siteOf(entry.origin)})</span>}
        {entry.errors.length > 0 && <p className="small quiet">{entry.errors.join("; ")}</p>}
        {said && <p className="error small" role="alert">{said}</p>}
      </div>
      <button type="button" className="quiet-button" disabled={busy} onClick={() => void retry()}>{busy ? "Clearing…" : "Clear again"}</button>
    </li>
  );
}

function SettingsPageView({ page }: { page: SettingsPage }) {
  const goTo = useNavigate();
  const vaults = useVaults();
  const parachutes = useParachutes();
  const pending = usePendingClears();
  const shown = useShown(vaults);
  // one vault of their own and nothing shared: no talk of a main vault or of what reaches which (vault/several.ts)
  const several = useSeveral();
  const guard = useSignOutGuard(signOutVault, useSignedOut());
  return (
    <main className={`screen settings settings-page settings-${page}`}>
      <Bar title={TITLE[page]} back="/settings" />
      {page === "you" && <Group id="g-you" title="You">
        {/* your setup first: the main vault it lives in, said plainly (T-734) */}
        <BundleChoice />
        <KeySettings />
        {shown.approving && <ApprovalSettings />}
        <KeyringSettings cards={shown.cards} />
        {shown.frame && <FrameSettings />}
      </Group>}
      {page === "look" && <Group id="g-look" title="Look"><ThemeSettings /></Group>}
      {page === "vaults" && <Group id="g-parachutes" title="Your Parachutes">
        <HomeUnreached />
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
                {/* one vault there: its own Sign in again and Sign out are the pair (the same Parachute's would be the same
                    two again, one line under them); what is left is a look for other vaults there */}
                {p.vaults.length === 1
                  ? <p className="small"><Link to={`/add?hub=${encodeURIComponent(p.hub)}`}>Look for other vaults there</Link> <span className="quiet">(a sign-in to {said(p, parachutes)})</span></p>
                  : <p className="small"><Link to={`/add?hub=${encodeURIComponent(p.hub)}`}>Sign in again</Link> <span className="quiet">(sees which vaults you have there now)</span>{" · "}
                    <button type="button" className="quiet-button" onClick={() => guard.ask(vaultsOn(p.hub), said(p, parachutes))}>Sign out of {said(p, parachutes)}</button></p>}
              </> : <p className="small">On your list, not signed in on this device. <Link to={`/add?hub=${encodeURIComponent(p.hub)}`} aria-label={`Sign in to ${said(p, parachutes)}`}>Sign in</Link>{" · "}
                <button type="button" className="quiet-button" onClick={() => void listHub(p.hub, false).catch(() => undefined)}>Take off the list</button></p>}
            </section>
          )) : !pending.length && <p className="quiet">None yet.</p>}
          {pending.length > 0 && (
            <section className="settings-parachute" aria-label="Signed out, not fully cleared">
              <ul className="plain vault-rows">
                {pending.map((entry) => <PendingClearRow key={`${entry.origin} ${entry.key}`} entry={entry} />)}
              </ul>
            </section>
          )}
          {guard.sheet}
        </section>
        {/* the other ways in, as rows: each opens a page of its own */}
        <List label="Another Parachute" hideLabel rows={[
          // (the New vault sheet's other door is Vault's own list: the several-vaults slice, views/NewVault.tsx)
          { key: "new", title: "New vault", meta: "A separate set of notes: to share only part of what you keep", go: true, onPress: () => goTo("/vaults/new") },
          { key: "add", title: "Add a Parachute", meta: "Sign in to another one: a friend's, a group's", go: true, onPress: () => goTo("/add") },
          { key: "accept", title: "Accept an invite", go: true, onPress: () => goTo("/accept") },
        ]} />
      </Group>}
      {page === "ai" && <Group id="g-ai" title="Your AI">
        <section className="card" aria-labelledby="s-ai">
          <h3 id="s-ai" className="sr-only">Your AI</h3>
          <p className="small">Claude, ChatGPT and other AIs reach your vaults through one address.</p>
        </section>
        <List label="Your AI" hideLabel rows={[
          { key: "connect", title: "Connect an AI", meta: "The address to give it, and how", go: true, onPress: () => goTo("/connect") },
        ]} />
      </Group>}
      {page === "applets" && <>
        {/* (the bar says Applets: said once, not again over its first group and its first section) */}
        <Group id="g-applets-own" title="Applets" quiet>
          <AppletSettings vaults={vaults} />
          <ServicesSettings />
          <TechneSettings />
        </Group>
        {/* the sections the person's applets draw (BundleSections.tsx): last, so a frame that changes height moves
            nothing of Settings' own under a tap */}
        <Group id="g-applets" title="From your applets">
          <BundleSections vaults={vaults} />
        </Group>
      </>}
      {page === "storage" && <Group id="g-storage" title="Storage"><StorageSettings /></Group>}
      {/* on Parachute Cloud only (AccountSettings: hidden elsewhere, and the group with it) */}
      {page === "account" && <Group id="g-account" title="Your account"><AccountSettings /></Group>}
      {/* (what shows when the page has nothing of its own here: a line, never a blank page; read again as Cloud or the
          device's levels answer) */}
      {page === "account" && !onCloud(homeVault(vaults)) && <p className="quiet settings-none">Your account is kept by Parachute Cloud. Your vaults here are on a Parachute of your own, which has no account page.</p>}
      {page === "device" && !shown.security && <p className="quiet settings-none">Nothing to set on this device yet. Its notifications are in Settings › Notifications.</p>}
      {page === "device" && shown.security && <Group id="g-device" title="This device">
        <SecuritySettings join={shown.join} />
      </Group>}
      {page === "notifications" && <Group id="g-notify" title="Notifications"><NotifySettings /></Group>}
      {page === "about" && <Group id="g-updates" title="Updates">
        <UpdateSettings />
        <p className="screen-foot quiet">Parachute {__APP_VERSION__}{OWN.commit && <> · {OWN.commit}</>}{" · "}
          <a href={PRIVACY} onClick={(e) => { e.preventDefault(); void openLinkOut(PRIVACY).catch(() => undefined); }}>Privacy</a></p>
      </Group>}
    </main>
  );
}

