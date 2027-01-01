// The shell: the trusted part of the app. It holds the sign-ins and their tokens, the applets' grants and their card,
// the self-test and the screens that use them (adding a vault, an applet's screen, Settings, a link from outside).
// Everything else (the vault list, a vault, a note, open-with) is the frame (src/frame), which runs sealed in
// FrameHost and reaches the shell only through the bridge (src/bridge/protocol.ts).
import { keepWanted, wantedVault } from "../links/wanted";
import FootLine from "./FootLine";
import HomeFromStart from "./homeFromStart";
import { useEffect, useRef, useState } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate, useNavigationType } from "react-router";
import AddParachute from "../views/AddParachute";
import AcceptInvite from "../views/AcceptInvite";
import OAuthCallback from "../views/OAuthCallback";
import HubWindow from "../views/HubWindow";
import OpenLink, { LinksIn } from "../links/LinksIn";
import AppletScreen from "../views/AppletScreen";
import Settings from "../views/Settings";
import { gateNow, SelfTestRunner } from "../applet/selftest/run";
import { officialPath, retiredAddress, SIMPLE_HOME } from "../applet/parachuteSource";
import ConnectAI from "../views/ConnectAI";
import { arrived, installTapListener } from "../open/mark";
import { useVaults } from "../vault/hooks";
import { listVaults } from "../vault/store";
import { KeptFrame } from "./FrameArea";
import KeyStart from "../key/KeyStart";
import OfficialRoute from "../views/OfficialRoute";
import NewVault from "../views/NewVault";
import StartNow from "../views/StartNow";
import Parts from "../views/Parts";
import NoteEdit from "../views/NoteEdit";
import ConflictCompare from "../views/ConflictCompare";
import Pair from "../key/Pair";
import { keysHere, useKey } from "../key/key";
import HostedStart, { AddedVault } from "../views/HostedStart";
import { hostedNow, readHosted, type Hosted } from "../vault/hosted";
import { inShell } from "../vault/oauth";
import { startOutbox } from "../vault/outbox";
import { startKept } from "../vault/kept";
import BottomBar from "./BottomBar";
import { keptId, KeptApplets } from "./kept";
import { atFirstEntry, noteEntry, setHomeNamer } from "../ui/history";
import { startNow, startPlace } from "./start";
import { homeFace as homeFaceOf, offersOwn } from "./bundles";
import { appletsNow } from "../applet/useApplets";
import { barNow, openBundleNow, readSettings, settingsReadNow, subscribeSettings, useSettings } from "./homeSettings";
import { BACK_MS, relistVaults } from "../vault/newVaults";
import { followMain } from "../vault/mainChoice";
import { isMine } from "../vault/whose";
import { homeVault, useFrameSource } from "./frameSource";
import { lookAtTheHour, readTheme, watchTheme } from "../theme/store";
import { readLooks, watchLooks } from "../theme/lookStore";
import { arrivePlace } from "./placeMotion";
import WriteAsk from "./WriteAsk";
import Security from "./Security";
import { PinHost } from "./pin";
import MediaViewer from "./MediaViewer";
import { closeMediaViewer } from "./mediaViewerState";
import { setAudioFront } from "./audioPlayer";
import { subjectOf } from "../applet/grants";
import { dismissDeletionNotice, useDeletionNotices } from "../vault/signOut";

// what "/" is called, for a ‹ that goes there (ui/Bar.tsx): the list, or the starting layout's home (Vault)
setHomeNamer(() => { const b = openBundleNow(); return b.look !== "notes" ? "Applets" : homeFaceOf(b).name; });

/** The one listener for real taps on the shell's own links, and the rule that a tap's mark is gone once the person moves on. */
function Taps() {
  const location = useLocation();
  useEffect(() => installTapListener(), []);
  // what waits on this device to go to a vault is sent for the life of the app, wherever the person is (vault/outbox)
  useEffect(() => { startOutbox(); startKept(); }, []);
  // notifications while the app is closed follow the grants (services/notify.ts): sent at start, on every change, and
  // when the app comes back to the front
  useEffect(() => {
    let off = () => {};
    let gone = false;
    void import("../services/notify").then(async ({ syncNotify }) => {
      const { deviceGrants } = await import("../applet/grants");
      if (gone) return;
      void syncNotify();
      const offGrants = deviceGrants().onChange(() => { void syncNotify(); });
      // back in front: the push distributor may have given a new endpoint meanwhile (notify.rs keeps what is unchanged)
      const back = () => { if (document.visibilityState === "visible") void syncNotify(); };
      document.addEventListener("visibilitychange", back);
      off = () => { offGrants(); document.removeEventListener("visibilitychange", back); };
    });
    return () => { gone = true; off(); };
  }, []);
  // (the first screen of a start lands at once: no step led to it)
  const how = useNavigationType();
  const first = useRef(true);
  useEffect(() => { arrived(location.pathname); lookAtTheHour(); if (first.current) first.current = false; else arrivePlace(how); }, [location.pathname]); // eslint-disable-line react-hooks/exhaustive-deps
  // which entry of the tab's history is where, so a ‹ can name the screen behind it (ui/history.ts)
  useEffect(() => { noteEntry(location.key, location.pathname); }, [location.key, location.pathname]);
  // the full-screen viewer is the screen it was opened on: going anywhere else closes it
  useEffect(() => { closeMediaViewer(); }, [location.key, location.pathname]);
  // Parachute's own applets: a signed update, read once each time the app starts (docs/design/PARACHUTE-SOURCE.md)
  useEffect(() => { void import("../applet/parachuteSource").then((s) => s.syncParachuteSource()); }, []);
  // the bar's counts (services/signals.ts): counted from the start; the applet on screen has none (what comes while it
  // is in front of the person is seen)
  useEffect(() => { let off = () => {}; void import("../services/signals").then((s) => { off = s.startSignals(); }); return () => off(); }, []);
  // the inbox (services/inbox.ts): this person's notifications across their vaults, live from the start; on the desktop
  // app a toast for a new one (services/toasts.ts), and its click opens the target. One that arrives for what is on
  // screen, with the window in front, is seen: marked read, no toast
  const navigate = useNavigate();
  const navRef = useRef(navigate);
  navRef.current = navigate;
  useEffect(() => {
    let off = () => {}, gone = false;
    void Promise.all([import("../services/inbox"), import("../services/toasts")]).then(([inbox, toasts]) => {
      if (gone) return;
      const stopInbox = inbox.startInbox();
      const seen = inbox.book.onEvent((e) => {
        if (e.kind === "new" && toasts.inFront(e.notice, { href: `${window.location.pathname}${window.location.search}`, focused: document.hasFocus(), visible: document.visibilityState === "visible" })) void inbox.markRead(e.notice);
      });
      const stopToasts = inShell() ? toasts.startToasts((href, n) => { void inbox.markRead(n); if (href) navRef.current(href); }) : () => {};
      off = () => { stopInbox(); seen(); stopToasts(); };
    });
    return () => { gone = true; off(); };
  }, []);
  const inApplet = /^\/v\/([^/]+)\/a\/([^/]+)$/.exec(location.pathname);
  // an address that doesn't decode is no applet's (a link from outside can say anything): never a throw here, which
  // would take every screen down with it, Settings too
  const decoded = (x: string) => { try { return decodeURIComponent(x); } catch { return null; } };
  const at = inApplet ? [decoded(inApplet[1]), decoded(inApplet[2])] as const : null;
  const appletAt = at && at[0] !== null && at[1] !== null ? at : null;
  useEffect(() => {
    setAudioFront(appletAt?.[0] && appletAt?.[1] ? subjectOf(appletAt[0], appletAt[1]) : null);
    void import("../services/signals").then((s) => s.setFront(appletAt?.[0] ?? null, appletAt?.[1] ?? null));
  }, [appletAt?.[0], appletAt?.[1]]); // eslint-disable-line react-hooks/exhaustive-deps
  // a vault made on a Parachute since this device signed in: asked when the app opens and each time the list or
  // Settings shows, at most once a minute per hub (vault/newVaults.ts)
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current && location.pathname !== "/" && location.pathname !== "/settings/vaults") return;
    opened.current = true;
    void relistVaults();
  }, [location.pathname]);
  // back in the app (another tab, the console, another app): asked again soon, so a vault made there shows (T-476).
  // Only when the app comes back into view (focus also moves between the shell and an applet's frame)
  useEffect(() => {
    const back = () => { if (document.visibilityState === "visible") void relistVaults(Date.now(), BACK_MS); };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, []);
  return null;
}

/** The person's look: their theme record, read once and then followed live while the app runs (src/theme/store.ts). */
/** The main vault the person chose on another device (signed, kept in every vault of theirs: vault/mainChoice.ts): followed
 *  when the app opens, when the vaults held change, and when the app comes back into view. */
function MainWatch() {
  const keys = useVaults().map((v) => v.key).join("|");
  useEffect(() => { void followMain(); }, [keys]);
  useEffect(() => {
    const back = () => { if (document.visibilityState === "visible") void followMain(); };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, []);
  return null;
}

function ThemeWatch() {
  useFrameSource(); // a change of home vault (Settings) is told there
  const home = homeVault(useVaults())?.key ?? null;
  useEffect(() => {
    if (!home) return;
    void readTheme();
    void readLooks();
    const stopTheme = watchTheme();
    const stopLooks = watchLooks();
    return () => { stopTheme(); stopLooks(); };
  }, [home]);
  return null;
}

/** An applet address that hands it a note (?note=, ?screen=): one screen per history entry, a new screen with nothing
 *  carried over, so it starts only if a tap led to it. An applet's own address is a kept screen (kept.tsx). */
function AppletRoute() {
  const location = useLocation();
  return <AppletScreen key={location.key} />;
}

/** The first screen, before any vault: getting a key when the device has none (in the app), else adding a vault. */
/** The Parachute that serves this page, if one does (vault/hosted.ts): undefined until it has been asked. */
function useHosted(): Hosted | null | undefined {
  const [hosted, setHosted] = useState<Hosted | null | undefined>(() => hostedNow() ?? (inShell() ? null : undefined));
  useEffect(() => { let on = true; void readHosted().then((h) => { if (on) setHosted(h); }); return () => { on = false; }; }, []);
  return hosted;
}

function FirstRun() {
  const key = useKey();
  const hosted = useHosted();
  if (key === undefined || hosted === undefined) return null;
  // a page Parachute Cloud serves: sign in there, nothing to type (another hub's own page still asks whose it is)
  if (hosted?.cloud) return <HostedStart hosted={hosted} />;
  return keysHere() && key === null ? <KeyStart first /> : <AddParachute first hub={hosted?.hub} />;
}

/** Does this address ask something of the Parachute that serves the page (`/?add=…`, in a browser)? */
const asksHost = (l: { pathname: string; search: string }) => !inShell() && l.pathname === "/" && new URLSearchParams(l.search).has("add");

/** `/?add=<a vault's address>` from Parachute Cloud when it serves this page (its console, its welcome mail). Only
 *  Cloud's: there a vault named by its own page is the person's own (vault/whose.ts leaves that to the person anywhere
 *  else). */
function HostedLinks() {
  const hosted = useHosted();
  const { pathname, search } = useLocation();
  return hosted?.cloud && asksHost({ pathname, search }) ? <AddedVault hosted={hosted} /> : null;
}

/** How long after a start its decision may be made again, when the settings the vault answers differ from the copy. */
const REDECIDE_MS = 10_000;

/** Where the app opens (start.ts): at a start on the launcher (the first entry of this tab's history), the home applet
 *  if the person has one. Nothing is drawn until that is decided, so the launcher never shows and then gives way; but
 *  after a first sign-in on this device, the list the sign-in ends on gives way to the home once. */
function useStart(): boolean {
  const location = useLocation();
  const navigate = useNavigate();
  const [decided, setDecided] = useState(() => !(location.pathname === "/" && atFirstEntry() && listVaults().length > 0));
  // where a start is sending the person, until the address is there
  const [heading, setHeading] = useState<string | null>(null);
  const [firstDeciding, setFirstDeciding] = useState(false);
  useEffect(() => { if (heading !== null && location.pathname !== "/") { setHeading(null); setDecided(true); } }, [heading, location.pathname]);
  // where the start put the person, while it may still be decided again (below), and when
  const landed = useRef<string | null>(null);
  const landedAt = useRef(0);
  useEffect(() => {
    if (decided) { if (listVaults().length) void readSettings(); return; }
    let on = true;
    void startPlace().then((to) => {
      if (!on) return;
      // only from where the app started: a link from outside that arrived meanwhile wins, and so does an address that
      // asks something of the host (`/?add=`: HostedLinks acts on it once the host has said what it is)
      if (to && window.location.pathname === "/" && !asksHost(window.location)) {
        to.go(); navigate(to.href, { replace: true });
        // decided once the address is the home applet's: until then `/` still shows, and the starting layout's own
        // move from `/` to Vault (ShellRoutes) would take the start's place
        landed.current = to.href; landedAt.current = Date.now();
        setHeading(to.href);
        return;
      }
      if (window.location.pathname === (to?.href ?? "/")) { landed.current = window.location.pathname; landedAt.current = Date.now(); }
      setDecided(true);
    }, () => { if (on) setDecided(true); });
    return () => { on = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // The start is decided on the settings as this device read them last (vault/readCache.ts), at once. When the vault's
  // answer differs (an agent moved the home, say) and the person is still where the start put them, it is decided again,
  // as if the app had started now, within the first moments (REDECIDE_MS) and before the person has touched anything.
  // Anywhere else, or later, the next start is.
  useEffect(() => {
    if (!decided || landed.current === null) return;
    // a tap, a key or the focus going into a frame (a tap there) since: the person has taken over
    const touched = () => { landed.current = null; };
    addEventListener("pointerdown", touched, true); addEventListener("keydown", touched, true); addEventListener("blur", touched);
    // (`/` is where the start landed even once it has gone on to Vault, the starting layout's home, by itself)
    const there = (at: string) => window.location.pathname === at || (at === "/" && /^\/v\/[^/]+\/a\/parachute%3Avault$/.test(window.location.pathname));
    const off = subscribeSettings(() => {
      const at = landed.current;
      if (at !== null && Date.now() - landedAt.current > REDECIDE_MS) { landed.current = null; return; }
      if (at === null || !settingsReadNow() || !there(at) || !atFirstEntry()) { if (at !== null && (!there(at) || !atFirstEntry())) landed.current = null; return; }
      // (a gate closed for a moment, a self-test running again, decides nothing)
      if (gateNow() === "closed") return;
      const to = startNow(), where = to?.href ?? "/";
      if (where === at) return;
      to?.go();
      landed.current = where;
      navigate(where, { replace: true });
    });
    return () => { off(); removeEventListener("pointerdown", touched, true); removeEventListener("keydown", touched, true); removeEventListener("blur", touched); };
  }, [decided]); // eslint-disable-line react-hooks/exhaustive-deps
  // the first sign-in on this device: the app started with no vault, so it decided nothing then. When the first one
  // arrives and the person is on the list, it decides as a start does: their settings' home opens, and their Allow or
  // Open on it is their choice of it as home here (otherwise the next start finds it stopped, waiting for a tap)
  // a vault of their own: someone else's first leaves it waiting for theirs
  const mine = useVaults().filter(isMine).length;
  const firstRun = useRef(listVaults().filter(isMine).length === 0);
  useEffect(() => {
    // once the sign-in is done and has brought the person to the list (it passes through its own page first)
    if (!firstRun.current || mine === 0 || location.pathname !== "/") return;
    firstRun.current = false;
    setFirstDeciding(true);
    void startPlace({ firstRun: true }).then((to) => {
      if (to && window.location.pathname === "/" && !asksHost(window.location)) { to.go(); navigate(to.href, { replace: true }); setHeading(to.href); }
      setFirstDeciding(false);
    }, () => setFirstDeciding(false));
  }, [mine, location.pathname]); // eslint-disable-line react-hooks/exhaustive-deps
  // while the first sign-in's start is decided (from the render that first holds a vault of the person's on `/`), and
  // while a start is on its way to the home applet, nothing is drawn: the starting layout's own move from `/` to Vault
  // would take its place
  const firstNow = firstRun.current && mine > 0 && location.pathname === "/";
  return decided && !firstDeciding && !firstNow && heading === null;
}

/** The addresses the bar is at the foot of: the frame's, an applet's, Settings. */
const withBar = (path: string, shell: boolean) => !shell || /^\/v\/[^/]+\/a\/[^/]+$/.test(path) || path === "/settings" || /^\/settings\/[a-z-]+$/.test(path) || path === "/add" || path === "/accept" || path === "/vaults/new" || path === "/parts" || path === "/connect" || path === "/capture" || path === "/journal" || path === "/vault";
/** The app's own editor (a new note, a note's words, what another AI wrote about you): a shell screen, so the frame never writes (docs/SIMPLE.md). */
const isEditor = (path: string) => /^\/v\/[^/]+\/(?:new|start-now|n\/[^/]+\/edit|compare\/[^/]+)$/.test(path);

/** The person's copy of Vault, when Make it mine put it in the home screen's place: the bar names no home screen, and
 *  the home applet is that copy, in the home vault. Any other home applet is opened by a start only (shell/start.ts). */
function ownHome(homeKey: string): string | null {
  const b = barNow();
  if (!b.start || b.start.vault !== homeKey || b.entries.some((e) => !("href" in e) && "screen" in e && e.screen === "home")) return null;
  const read = appletsNow(homeKey);
  const e = read?.state === "ok" ? read.found.entries.find((x) => x.noteId === b.start!.noteId) : undefined;
  return e?.copiedFrom?.applet === SIMPLE_HOME ? b.start.href : null;
}

/** The shell's own screens; on any other address the frame shows. */
function ShellRoutes() {
  const location = useLocation();
  const vaults = useVaults();
  const decided = useStart();
  const hosted = useHosted();
  useSettings();
  // an address in a vault opened where no vault is held yet (a link copied to a new phone, 11-29 walk: a blank page,
  // forever): the first screen, to sign in. The address is kept (links/wanted.ts, below), so the sign-in comes back to it
  const signedOut = vaults.length === 0 && /^\/v\//.test(location.pathname);
  const shell = signedOut || /^\/settings\/[a-z-]+$/.test(location.pathname) || /^\/(add|accept|invite|oauth\/callback|hub-window|settings|vaults\/new|parts|open-link|key|key\/pair|connect|capture|journal|vault)$/.test(location.pathname) || /^\/v\/[^/]+\/a\/[^/]+$/.test(location.pathname) || isEditor(location.pathname)
    || (location.pathname === "/" && !vaults.length);
  // a record's or an applet's address in a vault this device doesn't hold (a link an AI handed over, opened in a
  // browser that isn't signed in): kept, so the sign-in the screen offers comes back to it (links/wanted.ts)
  const wanted = wantedVault(location.pathname);
  const absent = wanted !== null && !vaults.some((v) => v.key === wanted);
  useEffect(() => { if (absent) keepWanted(location); }, [absent, location.pathname, location.search]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!decided) return null;
  // The starting layout's home (any bundle whose look is "notes") is Parachute's own Vault, which opens on the vault's
  // notes (docs/design/PARACHUTE-SOURCE.md); where the bundle leaves it out, the frame's Notes stays (and `/?with=vault`,
  // the way back if Vault won't run). Where Make it mine put the person's copy of Vault in the home's place (its bar no
  // longer names the home screen, and the copy is the home applet), `/` is their copy (shell/makeMine.ts). An address that asks something of the host (`?add=`: HostedLinks) is left to it,
  // and held here until the host has said what it is (on a slow link that answer comes after the start is decided:
  // going to Vault first would drop the ask).
  const homeKey = homeVault(vaults)?.key;
  if (location.pathname === "/" && !location.search.includes("with=vault") && !(asksHost(location) && (hosted === undefined || hosted?.cloud)) && !shell && homeKey && openBundleNow().look === "notes" && offersOwn(openBundleNow(), SIMPLE_HOME))
    return <HomeFromStart to={ownHome(homeKey) ?? officialPath(homeKey, SIMPLE_HOME)} />;
  // an address of one of Parachute's own retired in T-582 (a bookmark, a link an AI handed over, a bar made before):
  // where its work is done now (parachuteSource.ts RETIRED), with what it was asked to open
  const retired = retiredAddress(location.pathname, location.search);
  if (retired) return <Navigate to={retired} replace />;
  const bar = withBar(location.pathname, shell) && vaults.length > 0;
  const own = keptId(location) !== null;
  return (
    <div className={bar ? "with-bar" : undefined}>
      {signedOut ? <FirstRun /> : shell && <Routes>
        <Route path="/" element={<FirstRun />} />
        <Route path="/add" element={<AddParachute />} />
        <Route path="/accept" element={<AcceptInvite />} />
        <Route path="/invite" element={<AcceptInvite />} />
        <Route path="/key" element={<KeyStart />} />
        <Route path="/key/pair" element={<Pair />} />
        <Route path="/oauth/callback" element={<OAuthCallback />} />
        {/* the desktop app only: while a hub's page is open in its own window (vault/hubPage.ts) */}
        {inShell() && <Route path="/hub-window" element={<HubWindow />} />}
        <Route path="/v/:vault/a/:applet" element={own ? null : <AppletRoute />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="/settings/:page" element={<Settings key={location.pathname} />} />
        <Route path="/vaults/new" element={<NewVault />} />
        <Route path="/parts" element={<Parts />} />
        <Route path="/connect" element={<ConnectAI />} />
        <Route path="/capture" element={<OfficialRoute key="capture" which="capture" />} />
        {/* Journal retired in T-582: its entries are notes in the vault, where Vault opens them */}
        <Route path="/journal" element={<OfficialRoute key="journal" which="vault" />} />
        <Route path="/vault" element={<OfficialRoute key={`vault${location.search}`} which="vault" />} />
        <Route path="/v/:vault/new" element={<NoteEdit key={location.key} />} />
        <Route path="/v/:vault/start-now" element={<StartNow />} />
        <Route path="/v/:vault/n/:id/edit" element={<NoteEdit key={location.key} />} />
        <Route path="/v/:vault/compare/:itemId" element={<ConflictCompare key={location.key} />} />
        <Route path="/open-link" element={<OpenLink />} />
      </Routes>}
      {/* the frame, made the first time one of its addresses shows, then kept hidden behind the shell's screens, so back
          to it is at once (FrameArea.tsx): hidden it gets no address (a sign-in's return carries its code there), no tap
          and moves nothing */}
      <KeptFrame shown={!shell} />
      {/* applets at their own address, and the ones kept running while hidden (kept.tsx), whatever is shown */}
      {vaults.length > 0 && <KeptApplets active={own} />}
      <FootLine />
      {bar && <BottomBar />}
    </div>
  );
}

/** Plain notice shown when a hub reports that an account or vault was permanently deleted and local state was cleared. */
function DeletionNotice() {
  const items = useDeletionNotices();
  if (!items.length) return null;
  const current = items[0]!;
  return (
    <div className="sheet-scrim sheet-over-frames" role="presentation">
      <section className="sheet" role="alertdialog" aria-modal="true" aria-label={current.reason === "account_deleted" ? "Account deleted" : "Vault deleted"}>
        <p>{current.message}</p>
        <div className="grant-actions">
          <button type="button" className="primary" onClick={() => dismissDeletionNotice(current.id)}>OK</button>
        </div>
      </section>
    </div>
  );
}

/** Dismissible startup notice for corrupt `service-tokens.json` backups (or symlink/non-regular-file refusal). */
function TokensProblemNotice() {
  const [notice, setNotice] = useState<{ text: string; backup: boolean } | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!inShell()) return;
    let on = true;
    void import("../services/native").then(async ({ isTokensBackupNotice, isTokensNoticeDismissed, nativeNow }) => {
      const msg = await (await nativeNow())?.tokensProblem?.().catch(() => null);
      if (on && msg && !isTokensNoticeDismissed(msg)) setNotice({ text: msg, backup: isTokensBackupNotice(msg) });
    });
    return () => { on = false; };
  }, []);
  if (!notice) return null;
  return (
    <div className="sheet-scrim sheet-over-frames" role="presentation">
      <section className="sheet" role="alertdialog" aria-modal="true" aria-label="Service sign-in notice">
        <p className="error">{notice.text}</p>
        {err && <p className="error">{err}</p>}
        <div className="grant-actions">
          <button type="button" className="quiet-button" onClick={() => { void import("../services/native").then(({ dismissTokensNotice }) => { dismissTokensNotice(notice.text); setNotice(null); }); }}>Dismiss</button>
          {notice.backup && (
            <button type="button" className="quiet-button" disabled={busy} onClick={() => {
              setBusy(true);
              setErr("");
              void import("../services/native").then(async ({ clearDismissedTokensNotice, nativeNow }) => {
                const n = await nativeNow();
                if (!n?.tokensClearBackups) throw new Error("The backup couldn't be deleted here.");
                await n.tokensClearBackups();
                clearDismissedTokensNotice();
                setNotice(null);
              }).catch((e: unknown) => {
                setErr(e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : "The backup couldn't be deleted.");
              }).finally(() => setBusy(false));
            }}>Delete backup</button>
          )}
        </div>
      </section>
    </div>
  );
}

export function AppRoutes() {
  return (
    <>
      <Taps />
      <ThemeWatch />
      <MainWatch />
      <SelfTestRunner />
      <LinksIn />
      <HostedLinks />
      <ShellRoutes />
      <MediaViewer />
      <WriteAsk />
      <Security />
      <PinHost />
      <TokensProblemNotice />
      <DeletionNotice />
    </>
  );
}

export default function App() {
  return <BrowserRouter><AppRoutes /></BrowserRouter>;
}
