// An applet's screen: /v/<vault>/a/<applet note id>[?note=<id>&screen=<id>]. The applet's note is read as it is now;
// its manifest, what it opens and its code decide what shows:
// - applets off on this device (the self-test hasn't passed): a calm line, nothing runs;
// - its code is HTML, or one TSX/JSX module (code.ts) the app transpiles here, before the card, once per code hash; code
//   that doesn't compile is refused with the reason, and nothing runs;
// - never allowed, changed what it reaches, or changed code: the grant card; nothing runs until Allow. Allowed here and
//   changed since: the release this device kept of what it allowed runs, under its own fields, and the new version
//   waits for Review (T-625, applet/approvedStore.ts);
// - allowed: it runs only after a tap inside the app (a marked tap that led here, Allow, or Open), or when it is the
//   person's home, chosen on this device and still named in their settings (shell/start.ts); otherwise it waits,
//   stopped, with an Open button;
// - it is handed a note (`ready().open`) only when that note is one it claims (opens.ts), and only when the code that
//   loaded is the code that was allowed.
// At its own address it is a kept screen (shell/kept.tsx): while it runs, the person's own code, it stays running hidden
// when they go elsewhere, and shows again at once; hidden, it gets no tap and is told so (`shown`); shown again, its
// note is read again, and changed code or a changed grant waits for review over the version allowed (below).
// Open, its note is watched (the vault's live query): code changed elsewhere (by the person's AI, say) is read at once, as
// when it is shown again; while the person has words typed in it, the change waits behind a line until they take it.
import { PinField } from "../shell/pin";
import { approvalCoversSection } from "../applet/settingsSection";
import { Glyph } from "../ui/Glyph";
import { endManageFor } from "../vault/manage";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { subscribeNewVaults } from "../vault/newVaults";
import type { Note } from "@openparachute/surface-client";
import { Bar } from "../ui/Bar";
import { useTranscriptionReadiness, useVault } from "../vault/hooks";
import { transcriptionNotice } from "../vault/transcription";
import { clientFor, keptClientFor, keptReaderFor } from "../vault/client";
import { askAgain, keptAt, onFresh, onReach, unreachable } from "../vault/readCache";
import { noteHref, titleOf } from "../vault/notes";
import AppletFrame, { appletPage, useOpening, useStopped } from "../applet/frame";
import { forgetStops } from "../applet/violations";
import { deviceReporter, MESSAGE_MAX, type FrameReport } from "../applet/report";
import { toast } from "../kit/screen";
import { changeNoteOf } from "../applet/diff";
import GrantCard from "../applet/GrantCard";
import { readApplet, resolvedOf, ownFolder, type AppletEntry } from "../applet/discovery";
import { updateLine } from "../applet/level";
import { claimOf, parseOpens, withoutRoles, type Opens } from "../applet/opens";
import { parseManifest } from "../applet/manifest";
import { readRoleTags } from "../open/roles";
import { fingerprint, grantExpiry, grantOf } from "../applet/grant";
import { deviceGrants, subjectOf } from "../applet/grants";
import { codeHash, codeKindOf, extensionOf, modulePage, prepare, type CodeKind } from "../applet/code";
import { newestFile, readImports, type Imported } from "../applet/resolveImports";
import { filesFolder, importsOf } from "../applet/imports";
import { kitFor } from "../applet/kits/kitFor";
import { embedsFrom, embedTargets, pointerFor, repin, type PointerNote } from "../applet/pointers";
import { createPageModule } from "../applet/modules/page";
import { createBackModule, MAX_BACKS } from "../applet/modules/back";
import { createEditingModule } from "../applet/modules/editing";
import { useSheetBack } from "../shell/nativeBack";
import { useModalFocus } from "../shell/modalFocus";
import { atFirstEntry, keyNow, offSteps, onSteps, stepNow, stepsTo } from "../ui/history";
import { TOP_EVENT } from "../shell/BottomBar";
import { PageEmbeds, PAGE_MAX } from "./Embeds";
import { isMine, useWhose, whoseOf } from "../vault/whose";
import { pageMarks } from "../applet/pageMark";
import { MAX_CODE_CHARS } from "../vault/limited";
import { findVault, hostOf, listVaults, originOf, type VaultRecord } from "../vault/store";
import { covers } from "../vault/parachute";
import { appletLevel, canWrite, giveBack, heldLevel } from "../vault/reach";
import { checkAgain, homeVault, LINK_OUT_HOLD_MS } from "../shell/frameSource";
import { onLevels } from "../shell/levels";
import { askVault } from "../vault/signInFlow";
import { screenOf } from "../applet/manifest";
import { createRouter } from "../applet/router";
import { createVaultModule } from "../applet/modules/vault";
import { createAudioModule, SHELL_AUDIO_MAX } from "../applet/modules/audio";
import { deviceMediaCache } from "../vault/mediaCache";
import { openMediaViewer } from "../shell/mediaViewerState";
import { audioSegmentPaths, playableAudioMagicType, shellAudio } from "../shell/audioPlayer";
import { bareName, displayNameOfPath, fileKind, mediaType, pickMaxBytes } from "../applet/files";
import { canVaultsReadRecord } from "../applet/tiers";
import { createThemeModule } from "../applet/modules/theme";
import { tokensNow } from "../theme/store";
import { createAppModule, notTapped } from "../applet/modules/app";
import { createVoiceModule } from "../applet/modules/voice";
import { longDepsFor, longSubjects, recordingSource, tellLive } from "../shell/recorder/forApplet";
import { liveNow, sheetOf, sheetRecording } from "../shell/recorder";
import { createVaultsModule } from "../applet/modules/vaults";
import { MAX_TOTAL as IMPORT_MAX } from "../kit/zip";
import { vaultsDeps } from "../shell/vaultsDeps";
import { createStorageModule } from "../applet/modules/storage";
import { storageFor } from "../shell/device";
import { deviceSaved, forgetSaved } from "../shell/saved";
import { revokeAppletKept } from "../vault/kept/lifecycle";
import { dOf } from "../applet/approvals";
import { ALLOW_NOT_KEPT, allowSigned, approvalFor, floorOf, ownKey, passcodeHere, signApproval, signPick, signsHere, subjectOf as approvalSubject, takeBack } from "../applet/approvalStore";
import { ago, approvedOtherLine, changedLine, lastCodeChange, type NoteNow, type Version } from "../applet/changedBy";
import { askedOf } from "../applet/face";
import { carriedFor, useCarried } from "../applet/useCarried";
import { carriedNow, carriedSubject, keepCarried, markWithdrawn, onCloud, releaseHere } from "../applet/carriedStore";
import { versionsOf } from "../vault/client";
import { sha256Hex } from "../applet/needs";
import { userOf } from "../services/signals";
import type { Content, Decision } from "../applet/approvals";
import { createSavedModule } from "../applet/modules/saved";
import { createSignalsModule } from "../applet/modules/signals";
import { setOwn } from "../services/signals";
import { useDeviceSheets, type Resend } from "./DeviceSheets";
import { createServicesModule } from "../applet/modules/services";
import { createBroker, type Broker } from "../services/broker";
import { hostWords, oauthWords, type HttpService } from "../applet/services";
import { notConfirmed, OPEN_THE_APP, signInHost, signInTo, stopSignIn } from "../services/oauth";
import { SignInStep } from "./SignInStep";
import { useShellSheets } from "./ShellSheets";
import { keepOwnPick, keptAll, keptIn, ownSubject, useVaultPick, refOf } from "./useVaultPick";
import { useSeveral } from "../vault/several";
import { hideLine, lineHidden, MissingLine, PickLine, PickSheet, PickTicks, ToLine, namesOf, pickChoices, reachLine, unconfirmedLine } from "./VaultPick";
import { heldIn, KEEPS_NOTES, pickToSign, reachOf, type VaultRef } from "../applet/vaultPick";
import { CircleTicks } from "./CircleTicks";
import { setDevicePick } from "../applet/pickStore";
import { createTechneModule } from "../applet/modules/techne";
import { keyHeld, keysHere, useKey, useKeyProblem } from "../key/key";
import { needsKey } from "../key/needsKey";
import { KeyNeeded } from "../key/KeyNeeded";
import { TechneKeyStep } from "../key/TechneKeyStep";
import { TechneSignInStep } from "./TechneSignInStep";
import { accountPageOf, techneHost } from "../applet/techne";
import { techneDeps } from "../shell/techneDeps";
import { lineOptions, useKeyring } from "../services/keyring";
import { LAUNCH_SLOTS, launchOf, vaultLaunchOf, type Launch } from "../services/notifyLink";
import { nativeNow } from "../services/native";
import { hubCheck, knownHubs } from "../services/hubs";
import type { Session } from "../applet/session";
import { appDeps, tappingIn } from "../shell/appDeps";
import { runDecision, UNANSWERED } from "../applet/selftest/gate";
import { proxyOnly } from "../applet/sandboxTransport";
import { selfTestChecking, useGate, useSelfTestRun } from "../applet/selftest/run";
import { vaultDeps } from "../applet/vaultDeps";
import { appletOutbox } from "../vault/outbox/applet";
import { appletKept, applyManifestKeeps, localVaultReads } from "../vault/kept";
import { chosenFiles } from "../applet/upload";
import { approvedReleases, asksForOf, codeOf, markUpdate, releaseOf, scopeOf, verifyRelease } from "../applet/approvedStore";
import { takeMark } from "../open/mark";
import { chooseStart, startChosenHere, takeStart } from "../shell/start";
import { barNow, barOwnIds, bundleMissing, bundleNewer, pinApplet, settingsReadNow, useSettings } from "../shell/homeSettings";
import { madeLine, notNow, pinNew, useNewPlaces } from "../shell/newApplets";
import { offersOwn } from "../shell/bundles";
import { backOrLauncher } from "../ui/Bar";
import NoVault from "../ui/NoVault";
import { useKept } from "../shell/kept";
import { BUNDLED, inParachuteSpace, officialFace, officialImports, officialNow, officialOf, officialPath, type OfficialName } from "../applet/parachuteSource";
import { copiedDay, copiedFromOf, MINE_NAMES, sameFiles, shippedWith, type CopyNote } from "../applet/mine";
import MineSheet from "./MineSheet";
import { ContractError, ERROR_CODES, plain } from "../applet/contract";
import { endedSaying, failureNow, settled, signInAgainHref, type Failure } from "../vault/failure";
import { OtherHomes } from "./HomeChoice";
import { siteOf } from "../vault/site";
import { goTo } from "../vault/hubPage";

const grants = deviceGrants();

/** An applet's page from its code and what it imports, each transpiled (and cached) on its own. */
async function buildPage(kind: CodeKind, source: string, imports: readonly Imported[], name?: string): Promise<{ ok: true; page: string } | { ok: false; error: string }> {
  if (kind === "html") return { ok: true, page: source };
  const [host, ...parts] = await Promise.all([prepare(source, kind), ...imports.map((i) => prepare(i.source, i.kind))]);
  if (host.compiled && !host.compiled.ok) return { ok: false, error: host.compiled.error };
  const bad = parts.findIndex((p) => p.compiled && !p.compiled.ok);
  if (bad >= 0) return { ok: false, error: `«${imports[bad].id}»: ${(parts[bad].compiled as { error: string }).error}` };
  const js = (c: Awaited<ReturnType<typeof prepare>>) => (c.compiled && c.compiled.ok ? c.compiled.js : "");
  return { ok: true, page: modulePage(js(host), kitFor(source, ...imports.map((i) => i.source)), imports.map((i, k) => ({ id: i.id, js: js(parts[k]) })), name) };
}

/** The release this device allowed of an applet, kept on it (applet/approvedStore.ts), as the screen runs it: only when
 *  this device's Allow is for exactly that release now (not revoked, not expired), worked out again from its own bytes,
 *  and it runs under its own fields, never the vault's now. `note`: the note it was asked to open, judged by its own
 *  `opens`. Null: the card, as before. */
async function pinnedRelease(rec: VaultRecord, noteId: string, theirs: boolean, roles: readonly string[], note: Note | null, mode: ReturnType<typeof useGate>): Promise<{ loaded: LoadedOk; keys: Keys } | null> {
  const subject = subjectOf(rec.key, noteId);
  const r = grants.record(subject);
  // (allowed under the warning this device gives now: one allowed where applets were sealed asks again in approved code)
  // (while the self-test hasn't said, nothing runs anyway: the screen decides once it has)
  if (!r || (mode !== "closed" && runDecision(mode, "ok", grants.grantedUnder(subject)) !== "run")) return null;
  const kept = await approvedReleases().get(rec, noteId).catch(() => null);
  if (!kept || kept.code !== r.code || kept.scope !== r.scope) return null;
  const v = await verifyRelease(kept, { rec, recordId: noteId, theirs, isHub: hubCheck(), roles });
  if (!v || grants.status(subject, v.scope, v.code) !== "ok") return null;
  // someone else's code (or code it imports from someone else's vault) is transpiled once it runs, as always
  const late = theirs || v.imports.some((i) => i.whose !== "mine");
  let page: string | null = null;
  if (v.kind === "html") page = v.source;
  else if (!late && !v.imports.length) { const c = await prepare(v.source, v.kind); if (!c.compiled || !c.compiled.ok) return null; page = appletPage(v.kind, v.source, c.compiled.js, v.entry.manifest.name); }
  else if (!late) { const b = await buildPage(v.kind, v.source, v.imports, v.entry.manifest.name); if (!b.ok) return null; page = b.page; }
  const k = kept.rec;
  const now: NoteNow = { hash: await sha256Hex(v.source), createdAt: k.createdAt, createdBy: k.createdBy, createdVia: k.createdVia, updatedAt: k.updatedAt, updatedBy: k.lastUpdatedBy, updatedVia: k.lastUpdatedVia };
  return { loaded: { state: "ok", entry: v.entry, official: false, page, source: { kind: v.kind, text: v.source }, imports: v.imports, note, from: [...kept.from], asks: v.asks, asksFor: v.asksFor, now, raw: v.note, targets: [...kept.targets], roles: [...roles], pinned: true },
    keys: { scope: v.scope, html: v.code } };
}

/** Offline (T-679 0.2): the vault can't be reached, and this device kept the release it allowed of this applet. It runs
 *  as pinnedRelease runs one (its bytes worked out again, this device's Allow of them now), with the vault's role tags
 *  kept beside it, so nothing is read from the hub. `at`: when it was allowed here. Null: no release, or one that isn't
 *  allowed as it is (the error, as before). */
export async function offlineRelease(rec: VaultRecord, noteId: string, theirs: boolean, mode: ReturnType<typeof useGate>): Promise<{ loaded: LoadedOk; keys: Keys; at: string | null } | null> {
  const kept = await approvedReleases().get(rec, noteId).catch(() => null);
  if (!kept) return null;
  const pin = await pinnedRelease(rec, noteId, theirs, kept.roles ?? [], null, mode);
  return pin ? { ...pin, at: grants.record(subjectOf(rec.key, noteId))?.grantedAt || kept.at } : null;
}
/** "Dec 4", for the offline line. */
const dayOf = (iso: string | null) => { const d = iso ? new Date(iso) : null; return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString(undefined, { month: "short", day: "numeric" }) : null; };

/** A page with embeds grows to its content, up to PAGE_MAX; one that grows by the same amount three times running (a
 *  layout measured from the screen, plus a margin) is held where it is. */
export function grow(was: { h: number; steps: number[] }, reported: number): { h: number; steps: number[] } {
  const h = Math.max(0, Math.min(PAGE_MAX, Math.round(reported)));
  if (h <= was.h) return { h, steps: [] };
  const steps = [...was.steps, h - was.h].slice(-3);
  if (steps.length === 3 && steps.every((d) => d === steps[0])) return { h: was.h, steps };
  return { h, steps };
}
/** How long an applet this device allowed waits for the home vault's approvals before it starts anyway. */
export const APPROVALS_WAIT_MS = 1500;
/** Whether this history entry was reached by a marked tap: decided once per entry (StrictMode renders twice). */
const startedByTap = new Map<string, boolean>();
/** The entries a start led to (start.ts), and whether the person chose that applet as home on this device. */
const startedAtStart = new Map<string, { chosen: boolean; vault: string; noteId: string }>();
/** Whose the device's long recordings are, for an applet in vault `key` (shell/recorder/forApplet.ts longSubjects). */
const longSubjectsOf = (key: string, noteId: string) => longSubjects(key, noteId, listVaults().map((v) => v.key), officialOf(noteId) === "capture");

/** The entries a start ran by itself (the home chosen here), with no tap: they stop if the settings stop naming it. */
const startedAsHome = new Set<string>();
/** The applets the person stopped (its menu's Stop, or Revoke) this session, by vault and note: only those say "is
 *  stopped". One not started yet (a link from outside, which waits for a tap) is offered, not called stopped (T-476
 *  walk: "Studio is stopped." read as broken). */
const stoppedHere = new Set<string>();
/** The history entries whose "is yours now" line (Make it mine) was shown and then hidden or left: Back to one doesn't
 *  show it again. */
const madeDone = new Set<string>();
/** A read's `id`, as the app asks for a note by it. */
const idOf = (read: string) => { try { return new URLSearchParams(read.slice(read.indexOf("?") + 1)).get("id"); } catch { return null; } };

/** `page` is null for code from someone else's vault until it is allowed: it is transpiled only then (`source` waits). */
type Loaded = { state: "loading" } | { state: "error"; error: string; failure: Failure } | { state: "refused"; error: string } | { state: "newer"; entry: AppletEntry }
  /** one of Parachute's own, asked for in a vault other than the home: it runs in the home (parachuteSource.ts) */
  | { state: "home"; to: string }
  /** Journal or Capture, whose notes are kept in a vault this device doesn't hold (docs/ACCESS.md proposal 5) */
  /** (`ref` null: where it keeps them couldn't be confirmed on this device, so it runs nowhere until picked again) */
  | { state: "away"; name: string; ref: VaultRef | null }
  | { state: "ok"; entry: AppletEntry;
      /** Parachute's own (parachuteSource.ts): loaded from the Parachute source, never from the vault; no card */
      official: boolean; page: string | null; source: { kind: CodeKind; text: string }; imports: Imported[]; note: Note | null; from: string[];
      /** the hash of what it asks as written, the same on every device (approvals.ts `asksHash`) */
      asks: string;
      /** that hash with a pick in it (docs/ACCESS.md proposal 5): the pick is read from the approval first */
      asksFor: (vaults: VaultRef[] | null, circles?: string[] | null) => Promise<string>;
      /** its note as the hub says it is now: its content's hash, who made it and wrote it last (applet/changedBy.ts) */
      now: NoteNow;
      /** its record as the hub gave it, and its embeds' targets (in the asks): what an approved release keeps */
      raw: Note; targets: string[];
      /** the vault's role tags, as dropped from what it opens: kept with its release (an offline open reads none) */
      roles?: string[];
      /** the release this device approved, kept here (applet/approvedStore.ts), running while a newer version waits */
      pinned?: true };
type LoadedOk = Extract<Loaded, { state: "ok" }>;
type Keys = { scope: string; html: string };
/** How long a changed applet's files must be quiet before "A new version … is ready" shows: an AI writing four files
 *  of a folder applet shows it once, not four times. */
export const UPDATE_SETTLE_MS = 2500;

/** The pointer in the home is repinned only while the app may change notes there (a home read only waits: no ask is
 *  raised for something the person didn't do). */
/** What one of Parachute's own opens, as its shipped record says (Journal: journal notes in Journal/; Capture: none). */
const ownOpens = (name: OfficialName): Opens[] => {
  const r = BUNDLED[name].record.fields, m = parseManifest(r.applet);
  if (!m.ok) return [];
  const o = parseOpens(r.opens, m.manifest);
  return o.ok ? o.opens : [];
};
const homeWritable = () => { const h = homeVault(); return !!h && canWrite(h.key); };

export default function AppletScreen() {
  const { vault: key, applet: appletId } = useParams();
  const [params] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const navRef = useRef(navigate);
  const frameEl = useRef<HTMLIFrameElement | null>(null);
  navRef.current = navigate;
  const rec = useVault(key);
  const mode = useGate();
  const selfTest = useSelfTestRun();
  const keyring = useKeyring();
  // read by the applet's read (below), which runs past the render it started in
  const keyringRef = useRef(keyring);
  keyringRef.current = keyring;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const askedNote = params.get("note");
  const askedScreen = params.get("screen");
  if (!startedByTap.has(location.key)) {
    const tapped = takeMark(location.pathname), start = takeStart(location.pathname);
    if (start) startedAtStart.set(location.key, start);
    // a start runs it by itself only when the person chose it as home here (and, as always, allowed its code)
    startedByTap.set(location.key, tapped || !!start?.chosen);
    if (!tapped && start?.chosen) startedAsHome.add(location.key);
  }
  // so does any other way to that home (Back to it, the bar), when it isn't asked to open a note: while the settings, as
  // read this session, still name it, and the person chose it here. That read may be answered from the copy kept on
  // this device while the hub is asked behind it (vault/readCache.ts); a home the hub's answer no longer names stops (below)
  const { bar: barHere, bundle: bundleHere } = useSettings();
  const home = settingsReadNow() ? barNow().start : null;
  // a home applet is in a vault of the person's own: someone else's code never runs by itself
  const chosenHome = !askedNote && !!rec && !!appletId && isMine(rec) && home?.vault === rec.key && home.noteId === appletId && startChosenHere(rec.key, appletId);
  const atStart = startedAtStart.get(location.key) ?? null;
  // the person's tap on Allow or Open, on the screen a start led to, is their choice of it as home on this device
  const chooseHere = () => { if (atStart && !atStart.chosen) { chooseStart(atStart.vault, atStart.noteId); startedAtStart.set(location.key, { ...atStart, chosen: true }); } };
  const [started, setStarted] = useState(() => (startedByTap.get(location.key) ?? false) || chosenHome);
  // started as the home chosen here, by no tap: it stops when the settings, as read again, no longer name it
  const asHomeOnly = useRef(startedAsHome.has(location.key) || (!(startedByTap.get(location.key) ?? false) && chosenHome));
  // this opening of it: a frame stopped in it for trying to leave stays stopped, also while the self-test takes it off the
  // page, until the person opens it again (leaves and comes back, Stop then Open, Allow)
  const opening = useOpening(`${key}|${appletId}|${askedNote ?? ""}`);
  useEffect(() => { if (!started) forgetStops(opening); }, [started, opening]);
  const startByTap = () => { asHomeOnly.current = false; setStarted(true); };
  const named = !!rec && !!appletId && home?.vault === rec.key && home.noteId === appletId;
  useEffect(() => { if (asHomeOnly.current && settingsReadNow() && !named) { asHomeOnly.current = false; setStarted(false); } }, [named]); // eslint-disable-line react-hooks/exhaustive-deps
  // a tap counts for the first screen drawn for this entry only: Back or Forward to it later starts nothing (but the home
  // the person chose here, above)
  useEffect(() => () => { startedByTap.set(location.key, false); }, [location.key]);
  // a kept screen lives across history entries: a tap that led to a new one (the bar, a pin) starts it, as it would a
  // new screen
  // (a start that ran the home by itself is no tap: it still stops when the settings stop naming it)
  useEffect(() => { if (startedByTap.get(location.key)) { if (startedAsHome.has(location.key)) setStarted(true); else startByTap(); } }, [location.key]); // eslint-disable-line react-hooks/exhaustive-deps
  const [declined, setDeclined] = useState(false);
  // the hub couldn't be asked for what an Allow needs
  const [hubError, setHubError] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  // Make it mine, just done (MineSheet's onDone, below): one line on the copy says so, until hidden
  const [madeHidden, setMadeHidden] = useState(() => madeDone.has(location.key));
  useEffect(() => () => { if ((location.state as { mine?: unknown } | null)?.mine === "made") madeDone.add(location.key); }, [location.key]); // eslint-disable-line react-hooks/exhaustive-deps
  // Make it mine, or Go back from a copy (views/MineSheet.tsx): from the ⋯ menu, or the list's link (`?mine=1`, `?mine=back`)
  const [mineAsk, setMineAsk] = useState<"make" | "back" | null>(() => (params.get("mine") === "1" ? "make" : params.get("mine") === "back" ? "back" : null));
  const [, setBump] = useState(0);
  const bump = () => setBump((n) => n + 1);
  const [loaded, setLoaded] = useState<Loaded>({ state: "loading" });
  const [keys, setKeys] = useState<Keys | null>(null);
  // a newer version than the approved release running (T-625): what the vault holds now, to review on the card
  // (`settle`: changed while it ran, so the line waits for its files to be quiet; `at`: when it was first seen)
  const [update, setUpdate] = useState<{ loaded: LoadedOk; keys: Keys; at: number; settle: boolean } | null>(null);
  // the person tapped Review: the card is for the new version, and no recheck puts the release back over it
  const [reviewing, setReviewing] = useState(false);
  const reviewingRef = useRef(false);
  reviewingRef.current = reviewing;
  // Keep current: the release runs again, and its line shows at once
  const keptCurrent = useRef(false);
  const kept = useKept();
  // shown again after being kept hidden: its note is read again (below), quietly while nothing changed
  const [recheck, setRecheck] = useState(0);
  // this device's key: an applet that needs it, opened with none here, offers it first (key/KeyNeeded.tsx); `keyFlow`
  // keeps that card through the backup step after Make your key
  const deviceKey = useKey();
  // a key kept here that can't be read now isn't "no key": the applet opens as before, and Settings says why
  const keyProblem = useKeyProblem();
  const [keyFlow, setKeyFlow] = useState(false);
  // Techne said this key can't sign in yet (key/TechneKeyStep.tsx); `frameRun` starts the applet again once it can
  const [techneStep, setTechneStep] = useState(false);
  // no Techne sign-in kept for it on this device (Techne's own page, TechneSignInStep.tsx): its press signs in, then
  // `frameRun` starts the applet again
  const [techneSignIn, setTechneSignIn] = useState(false);
  // an `oauth2` service with no sign-in that holds (SignInStep.tsx, services/oauth.ts), or one no browser tab can keep
  // (each by its id, the first shown, so one waiting for the browser stays up)
  const [signIns, setSignIns] = useState<{ ids: readonly string[]; here: boolean }>({ ids: [], here: true });
  // the ones put away with Not now: not offered again until the applet is opened again, or reloaded by the person
  const signInLater = useRef(new Set<string>());
  useEffect(() => { if (kept.shown) signInLater.current.clear(); }, [kept.shown]);
  const [frameRun, setFrameRun] = useState(0);
  // the run that stopped as it loaded or drew (its frame's report, applet/report.ts), of the code that ran then
  const [crash, setCrash] = useState<(FrameReport & { hash: string | null }) | null>(null);
  const [crashCopied, setCrashCopied] = useState(false);
  // (a copy that lands after another stop came is that one's, not the new one's: "Copied" only for the stop it copied)
  const crashRef = useRef(crash);
  crashRef.current = crash;
  const rechecked = useRef(0);
  const was = useRef({ loaded, keys });
  was.current = { loaded, keys };
  // a page with embeds: how tall its own content is (and the last few steps it grew by, to stop a page that measures
  // the screen growing for ever)
  const [hostHeight, setHostHeight] = useState<{ h: number; steps: number[] }>({ h: 0, steps: [] });
  // a pointer in the home vault that brought this record in, and the code it was brought in with
  const [brought, setBrought] = useState<PointerNote | null>(null);
  // offline (T-679 0.2): the release this device allowed runs, and says so in one quiet line; when it was allowed here
  const [offlineSince, setOfflineSince] = useState<{ at: string | null } | null>(null);
  // whose its vault is, read again when the person changes it
  const whoseNow = useWhose();
  const notMine = !!rec && whoseNow(rec) !== "mine";

  // the applet's note as it is now, and the note it is asked to open
  useEffect(() => {
    if (!rec || !appletId) return;
    let on = true;
    // a recheck of a screen that runs keeps it running unless what was allowed changed
    const quiet = recheck !== rechecked.current && was.current.loaded.state === "ok" && !!was.current.keys;
    rechecked.current = recheck;
    if (!quiet) { setLoaded({ state: "loading" }); setKeys(null); setOfflineSince(null); }
    // answered from the copies kept of these reads at once, the hub asked behind them (vault/readCache.ts): when its
    // answer differs, the screen reads again (below), quietly, and changed code or a changed grant shows the card
    const c = keptClientFor(rec);
    void (async () => {
      try {
        // Parachute's own: decided by the address alone, before anything is read from the vault (an id in Parachute's
        // space is never asked of the hub), and loaded from the Parachute source (docs/design/PARACHUTE-SOURCE.md)
        const which = officialOf(appletId);
        if (inParachuteSpace(appletId) && !which) { if (on) setLoaded({ state: "newer", entry: { manifest: { contract: 2, id: "newer-parachute", name: "this applet", glyph: "·", allow: [], search: [], screens: [{ id: "home", name: "this applet" }] }, vault: rec.key, noteId: appletId, path: "", opens: [], app: [], embeds: [], services: [], signals: [], newer: true, newerWhy: "it is one of Parachute's own that this Parachute doesn't have" } }); return; }
        if (which) {
          const h = homeVault();
          if (!h) { if (on) setLoaded({ state: "refused", error: "it runs in your main vault, and this device has none yet" }); return; }
          // Journal and Capture run in the vault picked for their notes (docs/ACCESS.md proposal 5), else the home; one
          // asked to open a note runs where that note is, in a vault of the person's own (notes made before stay where
          // they are). The others run in the home
          const keeps = (KEEPS_NOTES as readonly string[]).includes(which);
          // a note asked for counts only when it is there, in this vault, and is one it opens (a journal note in Journal/):
          // an address with any `note` doesn't move it
          const there = keeps && askedNote && isMine(rec) ? await c.getNote(askedNote).then((x) => !!x && !!claimOf(ownOpens(which), x as { path?: string | null; tags?: readonly unknown[] | null }), () => false) : false;
          if (!on) return;
          const at = keeps && !there ? await keptIn(which) : null;
          if (!on) return;
          if (at && !("held" in at && at.held)) { setLoaded({ state: "away", name: (BUNDLED[which].record.fields.applet as { name: string }).name, ref: "ref" in at ? at.ref : null }); return; }
          // Capture's "to" line (T-476): asked for one of the vaults it works in, it runs there this once (`?to=1`); opened
          // anew it starts on the main vault again
          const toHere = which === "capture" && new URLSearchParams(location.search).get("to") === "1" && (await keptAll("capture")).some((v) => v.key === rec.key);
          if (!on) return;
          const to = toHere ? rec : at && "rec" in at ? at.rec : there ? rec : h;
          if (to.key !== rec.key) { setLoaded({ state: "home", to: `/v/${encodeURIComponent(to.key)}/a/${encodeURIComponent(appletId)}${location.search}` }); return; }
        }
        const o = which ? await officialNow(which) : null;
        const n = o ? ({ id: appletId, path: o.record.path, content: o.body, tags: o.record.tags, metadata: o.record.fields, extension: o.record.extension } as unknown as Note) : await c.getNote(appletId);
        if (!n) { if (on) setLoaded({ state: "refused", error: "its note is gone" }); return; }
        // the note is the one asked for: a hub that answers with another id (one in Parachute's own space, say) would
        // give it another applet's saved state, counts and Revoke
        if (!o && (n.id !== appletId || inParachuteSpace(n.id))) { if (on) setLoaded({ state: "refused", error: "your Parachute answered with another note than the one asked for" }); return; }
        // Make it mine (applet/mine.ts): a copy of Parachute's own in the person's home vault that is still, byte for
        // byte, what this app ships runs as Parachute's own does, with no card; changed in any way, its card asks
        const copyOf = !o && isMine(rec) && rec.key === homeVault()?.key ? copiedFromOf(plain(n.metadata) ? (n.metadata as Record<string, unknown>).copied_from : undefined) : null;
        // the one of Parachute's it still is (this app's copy, or the update it took), its own files included: a copy
        // whose folder differs from what Parachute's carries is an ordinary applet of the person's, and its card asks
        const shippedAs = copyOf ? await shippedWith(n as CopyNote, [BUNDLED[copyOf.applet], await officialNow(copyOf.applet)], (o2) => sameFiles(o2, rec, n.content ?? "", (n as { path?: string }).path ?? "")) : null;
        const asShipped = shippedAs ? shippedAs.name : null;
        if (!on) return;
        // a recheck that finds its record half written (one file of a folder applet before the next, code that doesn't
        // compile yet) leaves the version this device allowed running, as a recheck the vault couldn't answer does
        const holds = () => quiet && was.current.loaded.state === "ok" && !was.current.loaded.official && !!was.current.keys && grants.status(subjectOf(rec.key, appletId), was.current.keys.scope, was.current.keys.html) === "ok";
        const refuse = (l: Loaded) => { if (on && !holds()) setLoaded(l); };
        const kind = codeKindOf(n as { extension?: string });
        if (!kind) { refuse({ state: "refused", error: `its note is ${extensionOf(n as { extension?: string })}, and an applet's note is html, tsx or jsx` }); return; }
        if (notMine && (n.content ?? "").length > MAX_CODE_CHARS) { refuse({ state: "refused", error: "its code is bigger than an applet from someone else's vault may be" }); return; }
        const a = readApplet(n, rec.key, notMine, hubCheck());
        if (!a.ok) { refuse({ state: "refused", error: a.error }); return; }
        // written for a newer app (level.ts): nothing of it is compiled, asked or run
        if (a.entry.newer) { refuse({ state: "newer", entry: a.entry }); return; }
        // the vault's role tags are no applet's to open or to tag with: dropped before the card, the key and the writer
        const roles = await readRoleTags(c);
        a.entry.opens = withoutRoles(a.entry.opens, roles);
        const note = askedNote ? await c.getNote(askedNote).catch(() => null) : null;
        const source = n.content ?? "";
        // someone else's code is only hashed here; it is transpiled once it is allowed (below)
        // a page that shows things from someone else's vaults says so on its card, and in its key (docs/design/EMBED.md)
        // Parachute's own run with no card, so nothing of a vault's may come into them: no imports, no embeds
        // (their own files come with them from the Parachute source, never from a vault)
        if ((o || asShipped) && (a.entry.embeds.length || importsOf(source).length)) { if (on) setLoaded({ state: "refused", error: "Parachute's own applets bring in nothing from a vault (an import or an embed)" }); return; }
        const from = a.entry.embeds.length ? await embedsFrom(rec, a.entry.embeds) : [];
        // what it imports (component:<id>), from the person's own vaults or ones they trust: its hash covers each
        const ownOf = o ?? shippedAs;
        const imp = kind === "html" ? { ok: true as const, imports: [] } : ownOf ? await officialImports({ ...ownOf, body: source }, rec) : await readImports(rec, source, a.entry.path);
        if (!imp.ok) {
          // (a running applet a quiet recheck couldn't confirm stays as it is: refuse() below keeps it)
          if (!holds() && !officialOf(appletId) && (unreachable(rec.key) || (typeof navigator !== "undefined" && navigator.onLine === false))) {
            const off = await offlineRelease(rec, appletId, notMine, modeRef.current).catch(() => null);
            if (!on) return;
            if (off) { setSigned(null); setWaitedFor(null); setUpdate(null); setLoaded(off.loaded); setKeys(off.keys); setOfflineSince({ at: off.at }); return; }
          }
          refuse(imp.newer ? { state: "newer", entry: { ...a.entry, newerWhy: imp.error } } : { state: "refused", error: imp.error });
          return;
        }
        const imports = imp.imports;
        // code from someone else's vault, its own or imported, is transpiled only once it is allowed
        const late = notMine || imports.some((i) => i.whose !== "mine");
        const [scope, code, pointer] = await Promise.all([scopeOf(rec.key, a.entry, from),
          late || imports.length ? codeHash(kind, source).then((hash) => ({ hash, compiled: null })) : prepare(source, kind), o || asShipped ? null : pointerFor(rec, n.id).catch(() => null)]);
        const hash = await codeOf(kind, source, imports);
        if (!on) return;
        // a recheck that finds what it allowed as it was keeps the screen as it is, unless its note itself changed (a page
        // drawn from the copy kept of it, whose record now hands its embeds other props, say)
        // (asked again after a wait: what shows may have changed meanwhile, Review tapped, say)
        const unchanged = () => {
          const prev = was.current.loaded.state === "ok" ? was.current.loaded : null;
          const sameNote = !!prev && prev.now.updatedAt === ((x: unknown) => (typeof x === "string" ? x : null))((n as unknown as Record<string, unknown>).updatedAt) && prev.note?.id === note?.id && (prev.note as { updatedAt?: string } | null)?.updatedAt === (note as { updatedAt?: string } | null)?.updatedAt;
          return quiet && was.current.keys?.scope === scope && was.current.keys?.html === hash && sameNote;
        };
        // what it is now read with the hub in reach: an offline line from before goes (what runs is settled below)
        if (!unreachable(rec.key)) setOfflineSince(null);
        if (unchanged()) return;
        // code that doesn't compile is said in its report on this device too (applet/report.ts), for the AI that wrote it,
        // also while the version allowed keeps running over it; Parachute's own never get one
        const compileFailed = (error: string) => {
          if (on && !o && !asShipped) deviceReporter.report({ rec, slug: a.entry.manifest.id, codeHash: hash, record: n.id }, { status: "error", phase: "compile", message: error.slice(0, MESSAGE_MAX), stack: null, viewport: { w: window.innerWidth, h: window.innerHeight } });
          refuse({ state: "refused", error });
        };
        if (code.compiled && !code.compiled.ok) { compileFailed(`its code doesn't compile: ${code.compiled.error}`); return; }
        let page: string | null = null;
        if (kind === "html") page = source;
        else if (!late && !imports.length) page = appletPage(kind, source, code.compiled?.js ?? null, a.entry.manifest.name);
        else if (!late) { const built = await buildPage(kind, source, imports, a.entry.manifest.name); if (!on) return; if (!built.ok) { compileFailed(`its code doesn't compile: ${built.error}`); return; } page = built.page; }
        const targets = await embedTargets(a.entry.embeds).catch(() => ["unread"]);
        const asksFor = asksForOf(rec, n.id, a.entry, (n.metadata ?? {}) as Record<string, unknown>, targets);
        const asks = await asksFor(null);
        if (!on) return;
        const said = n as unknown as Record<string, unknown>;
        const str = (x: unknown) => (typeof x === "string" ? x : null);
        const now: NoteNow = { hash: await sha256Hex(source), createdAt: str(said.createdAt), createdBy: str(said.createdBy), createdVia: str(said.createdVia), updatedAt: str(said.updatedAt), updatedBy: str(said.lastUpdatedBy), updatedVia: str(said.lastUpdatedVia) };
        if (!on) return;
        // a reload that isn't a quiet recheck (another note asked of it, say) reads the approvals again, and waits for them
        const live: LoadedOk = { state: "ok", entry: a.entry, official: !!o || !!asShipped, page, source: { kind, text: source }, imports, note, from, asks, asksFor, now, raw: n, targets, roles };
        const approvedAlready = async (l: LoadedOk, code: string) => {
          const d = await approvalFor(approvalSubject(rec, n.id, l.entry.manifest.id), code, (p) => l.asksFor(p.vaults, p.circles)).catch(() => undefined);
          if (d !== null) return !!d?.run;
          // a device that checks no signed approvals: on Cloud, a carried Allow of this version
          const g = { ...grantOf(l.entry.manifest, rec.key, l.entry.opens, l.entry.app, l.entry.services, l.entry.signals, l.entry.settings, l.entry.techne, !!l.entry.pickOne, l.entry.offline ?? []), embedsFrom: l.from };
          const said = askedOf(g, ownFolder(l.entry.path), lineOptions(keyringRef.current), l.imports);
          return carriedFor(rec, n.id, l.entry.manifest.id, subjectOf(rec.key, n.id), { code, asks: l.asks, face: said.face, others: said.others, runs: modeRef.current === "approved-code" ? "approved-code" : "sealed" }).catch(() => false);
        };
        // allowed here, and changed since (T-625): the version this device allowed keeps running, from what it kept of it,
        // and the new one waits for the person to review it. Never while they are reviewing it, and never without a kept
        // release that is, byte for byte, what is allowed now: else the card, as before
        // (approved on another device already, by a signed approval of this exact version or, on Cloud, a carried Allow:
        // that decides, below)
        if (!o && !asShipped && !reviewingRef.current && grants.status(subjectOf(rec.key, n.id), scope, hash) !== "ok" && !(await approvedAlready(live, hash))) {
          if (!on) return;
          const pin = reviewingRef.current ? null : await pinnedRelease(rec, n.id, notMine, roles, note, modeRef.current);
          if (!on) return;
          // Review tapped while this read the approvals or the release (T-625: signed.spec's Allow this version found the
          // release back over the card): the card stays, as for a recheck begun while reviewing
          if (reviewingRef.current && unchanged()) return;
          if (pin && !reviewingRef.current) {
            const running = was.current.loaded;
            if (!quiet) { setSigned(null); setWaitedFor(null); }
            // the same release still running: left as it is (its frame isn't made again)
            if (!(running.state === "ok" && running.pinned && was.current.keys?.html === pin.keys.html && was.current.keys.scope === pin.keys.scope)) { setLoaded(pin.loaded); setKeys(pin.keys); }
            const settle = quiet && !keptCurrent.current;
            keptCurrent.current = false;
            setUpdate((u) => (u && u.keys.html === hash && u.keys.scope === scope ? { ...u, loaded: live } : { loaded: live, keys: { scope, html: hash }, at: Date.now(), settle }));
            setBrought(pointer);
            return;
          }
        }
        keptCurrent.current = false;
        setUpdate(null);
        if (!quiet) { setSigned(null); setWaitedFor(null); }
        setLoaded(live);
        setKeys({ scope, html: hash });
        setBrought(pointer);
      } catch (e) {
        // a recheck the vault couldn't answer (offline a moment) leaves the running screen as it is
        if (!on || quiet) return;
        const failure = failureNow(rec, e);
        // offline (T-679 0.2): the version this device allowed, kept here and verified again, runs in its place
        if (failure === "offline" && !officialOf(appletId)) {
          const off = await offlineRelease(rec, appletId, notMine, modeRef.current).catch(() => null);
          if (!on) return;
          if (off) { setSigned(null); setWaitedFor(null); setUpdate(null); setLoaded(off.loaded); setKeys(off.keys); setOfflineSince({ at: off.at }); return; }
        }
        setLoaded({ state: "error", error: e instanceof Error ? e.message : "the vault couldn't be read", failure });
      }
    })();
    return () => { on = false; };
  }, [rec?.key, appletId, askedNote, notMine, recheck]); // eslint-disable-line react-hooks/exhaustive-deps

  // running offline (T-679 0.2): the vault reached again (any answer from its hub, or the device back online) reads the
  // applet's note again, quietly, and the line goes once it is read
  const offlineNow = !!offlineSince;
  useEffect(() => {
    if (!offlineNow || !rec) return;
    const again = () => setRecheck((n) => n + 1);
    const off = onReach((vault) => { if (vault === rec.key && !unreachable(vault)) again(); });
    window.addEventListener("online", again);
    return () => { off(); window.removeEventListener("online", again); };
  }, [offlineNow, rec?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  // the hub's answer to a read this screen was drawn from differs from the copy: read again (quietly while it runs). Its
  // note, the vault's role tags, the pointers and components, and the approvals in the home vault
  useEffect(() => {
    if (!rec || !appletId) return;
    let t: ReturnType<typeof setTimeout> | null = null;
    // the vaults what it imports comes from (a component read by its id there)
    const from = new Set(was.current.loaded.state === "ok" ? was.current.loaded.imports.filter((i) => !i.own).map((i) => listVaults().find((v) => v.vault === i.vault && hostOf(v.issuer) === i.host)?.key).filter(Boolean) : []);
    // its own files' folder (imports.ts): a changed file is changed code, and the card asks again
    const files = was.current.loaded.state === "ok" && was.current.loaded.imports.some((i) => i.id.startsWith("./")) ? `path_prefix=${new URLSearchParams({ p: filesFolder(was.current.loaded.entry.path) }).toString().slice(2)}` : null;
    const mine = (vault: string, key: string) => (vault === rec.key && (idOf(key) === appletId || (!!askedNote && idOf(key) === askedNote) || (!!files && key.includes(files)) || /[?&]id=\.parachute%2Fnotes%2Fsettings|[?&]tag=(?:component|parachute-pointer)(?:&|$)/.test(key)))
      || (vault === homeVault()?.key && /[?&]tag=parachute-pointer(?:&|$)|Parachute%2FApprovals%2F|[?&]tag=parachute-keys(?:&|$)/.test(key))
      || (from.has(vault) && (idOf(key) !== null || /[?&]tag=component(?:&|$)/.test(key)));
    const off = onFresh((vault, key) => { if (mine(vault, key) && !t) t = setTimeout(() => { t = null; setRecheck((n) => n + 1); }, 30); });
    return () => { off(); if (t) clearTimeout(t); };
  }, [rec?.key, appletId, askedNote, loaded.state === "ok" ? loaded.imports.map((i) => `${i.host} ${i.vault} ${i.id}`).join() : ""]); // eslint-disable-line react-hooks/exhaustive-deps

  // its code changed while it is open (sims FINDINGS row 12): the rechecks above see only reads this screen makes again,
  // so a write made elsewhere while it runs (its AI changing it) went unseen until the person left and came back. Its
  // note is watched with the vault's live query (its exact path: one socket of its own while it is open); changed code
  // is read from the hub at once and the screen rechecks, as being shown again does: the version allowed keeps running
  // with "A new version … is ready · Review" (T-625), or, with no release kept of it, the card. While the person has words typed in it (the
  // kit says so: modules/editing.ts), the new version waits behind a line until the words are gone or they tap. Its
  // fields changing reads nothing again here (the rechecks above, as before). The other rechecks (shown again, Try
  // again) don't wait for typed words, as before
  const runningCode = useRef<string | null>(null);
  runningCode.current = loaded.state === "ok" && !loaded.official ? loaded.source.text : null;
  // the path watched: kept through a reload's "loading", so the watch isn't ended and made again for each read
  const watched = useRef<string | null>(null);
  if (loaded.state === "ok") watched.current = loaded.official ? null : loaded.entry.path;
  else if (loaded.state !== "loading") watched.current = null;
  const watchPath = watched.current;
  // whether the frame running now says the person has words typed in it (a new frame says nothing until they type)
  const editing = useRef(false);
  const [newerWaits, setNewerWaits] = useState(false);
  const newerWaitsRef = useRef(false);
  newerWaitsRef.current = newerWaits;
  // the code it runs changed by any way (taken here, or by another recheck): a line about a waiting version is done
  useEffect(() => { setNewerWaits(false); }, [runningCode.current]); // eslint-disable-line react-hooks/exhaustive-deps
  const takeNewer = () => {
    setNewerWaits(false);
    if (!rec || !appletId) return;
    // the hub's answer now, kept as the copy the recheck reads (a revalidation already on its way may be from before
    // the change); the copy differing tells the rechecks above too
    const read = `/api/notes?${new URLSearchParams({ id: appletId, include_content: "true" })}`;
    void (keptClientFor(rec) as unknown as { request(path: string, init?: RequestInit): Promise<unknown> }).request(read, { cache: "reload" })
      .catch(() => null).then(() => setRecheck((n) => n + 1));
  };
  const takeNewerRef = useRef(takeNewer);
  takeNewerRef.current = takeNewer;
  useEffect(() => { setNewerWaits(false); editing.current = false; }, [rec?.key, appletId]);
  useEffect(() => {
    if (!rec || !appletId || !watchPath) return;
    const seen = (n: Note | undefined) => {
      const code = (n as { content?: unknown } | undefined)?.content;
      if (!n || n.id !== appletId || typeof code !== "string" || runningCode.current === null || code === runningCode.current) return;
      if (editing.current) setNewerWaits(true); else takeNewerRef.current();
    };
    let off = () => {};
    try {
      // a snapshot comes again after the socket reconnects: a change made while it was down is seen there. Moved or
      // removed, it leaves this path: read again, and the screen says what it is now
      off = clientFor(rec).subscribe({ path: watchPath, includeContent: true }, { onSnapshot: (ns) => seen(ns.find((n) => n.id === appletId)), onUpsert: seen,
        onRemove: (id) => { if (id === appletId) takeNewerRef.current(); } });
    } catch { /* no live query on this vault: being shown again still reads it */ }
    return () => off();
  }, [rec?.key, appletId, watchPath]); // eslint-disable-line react-hooks/exhaustive-deps

  // its own files, while it runs (an applet of several files): a file written now is changed code, as a change to its
  // record is: its folder is read again from the hub and the screen rechecks (the card asks before the new version runs)
  const filesWatch = loaded.state === "ok" && loaded.imports.some((i) => i.id.startsWith("./")) ? filesFolder(loaded.entry.path) : null;
  useEffect(() => {
    if (!rec || !filesWatch) return;
    let first = true, off = () => {};
    const again = () => { askAgain(rec.key, (read) => read.includes(`path_prefix=${new URLSearchParams({ p: filesWatch }).toString().slice(2)}`)); setRecheck((n) => n + 1); };
    try {
      off = clientFor(rec).subscribe({ pathPrefix: filesWatch, includeContent: false }, { onSnapshot: () => { if (!first) again(); first = false; }, onUpsert: again, onRemove: again });
    } catch { /* no live query on this vault: opening it again reads the folder */ }
    return () => off();
  }, [rec?.key, filesWatch]); // eslint-disable-line react-hooks/exhaustive-deps

  const entry = loaded.state === "ok" ? loaded.entry : null;
  // Parachute's own: no card, no approval to read, no tap to wait for (docs/design/PARACHUTE-SOURCE.md)
  const official = loaded.state === "ok" && loaded.official;
  // (a copy that stops being Parachute's code, changed while it ran, waits for a tap again like any applet)
  const wasOfficial = useRef(false);
  // (judged on a loaded note only: a reload's "loading" in between is neither)
  useEffect(() => { if (loaded.state !== "ok") return; if (official) setStarted(true); else if (wasOfficial.current) setStarted(false); wasOfficial.current = official; }, [official, loaded.state]);
  // read by the saved and signals modules, which a running frame keeps
  const officialRef = useRef(false);
  officialRef.current = official;
  const subject = rec && entry ? subjectOf(rec.key, entry.noteId) : null;
  const status = subject && keys ? grants.status(subject, keys.scope, keys.html) : "none";
  // a signed approval in the home vault (applet/approvalStore.ts): read for this exact code and asks, on a device that
  // holds the person's key. One that covers it allows it here too; a newer one that takes it back stops it here.
  const signedFor = entry && rec && keys && loaded.state === "ok" && !loaded.official ? `${keys.html}|${loaded.asks}` : null;
  const [signed, setSigned] = useState<{ for: string; d: Decision | null } | null>(null);
  const [signing, setSigning] = useState<string | null>(null);
  // Allow is being signed (the device unlock is up): the card's button says so, and a second press does nothing
  const [allowing, setAllowing] = useState(false);
  const allowingNow = useRef(false);
  // the sheet that changes what it reaches (and the vault it opens with ticked: Home's link to one it wasn't given)
  const [picking, setPicking] = useState<{ add: VaultRef | null; done?: (changed: boolean) => void } | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);
  // the card's ticks, before Allow
  const [ticked, setTicked] = useState<VaultRef[] | null>(null);
  // the Techne circles ticked on its card (CircleTicks.tsx): none until ticked
  const [circlesTicked, setCirclesTicked] = useState<string[]>([]);
  // ticks belong to one card: another card (changed code) starts from its own
  useEffect(() => { setTicked(null); }, [signedFor]);
  const [passcode, setPasscode] = useState("");
  const [needsPasscode, setNeedsPasscode] = useState(false);
  // asked again when the levels change (the open bundle's record raised them after this screen opened)
  useEffect(() => { const ask = () => void passcodeHere().then(setNeedsPasscode); ask(); return onLevels(ask); }, []);
  useEffect(() => {
    if (!signedFor || !entry || !rec || loaded.state !== "ok" || !keys) return;
    let on = true;
    // the asks' hash is taken with the pick the newest approval holds, read before it (docs/ACCESS.md proposal 5)
    void approvalFor(approvalSubject(rec, entry.noteId, entry.manifest.id), keys.html, (p) => loaded.asksFor(p.vaults, p.circles)).then((d) => { if (on) setSigned({ for: signedFor, d }); }, () => { if (on) setSigned({ for: signedFor, d: null }); });
    return () => { on = false; };
  }, [signedFor, recheck]); // eslint-disable-line react-hooks/exhaustive-deps
  const signedNow = signed && signed.for === signedFor ? signed.d : undefined;
  // a card's circles start from the ones its newest approval held, once that is read: approving changed code doesn't
  // ask them again from nothing
  const signedRead = signedNow !== undefined;
  // (only while the person hasn't ticked any themselves: a late read never undoes their ticks)
  const circlesTouched = useRef(false);
  useEffect(() => { circlesTouched.current = false; }, [signedFor]);
  useEffect(() => { if (!circlesTouched.current) setCirclesTicked(signedNow ? [...((signedNow.run ? signedNow.content : signedNow.newest)?.circles ?? [])] : []); }, [signedFor, signedRead]); // eslint-disable-line react-hooks/exhaustive-deps
  // a device that allowed it waits for that read before starting it, up to APPROVALS_WAIT_MS: a taking back on another
  // device stops it before it runs. Slower than that (or offline), it starts on what this device allowed, and the answer
  // stops it when it comes (below). Review finding 16 (T-476); docs/design/APP-RECORD.md.
  const [waitedFor, setWaitedFor] = useState<string | null>(null);
  useEffect(() => {
    if (!signedFor) return;
    const t = setTimeout(() => setWaitedFor(signedFor), APPROVALS_WAIT_MS);
    return () => clearTimeout(t);
  }, [signedFor]);
  // the vaults it reaches (docs/ACCESS.md proposal 5): an applet whose `app` reaches across vaults reaches only its pick,
  // read from the approval checked here (or kept on this device), else the home (and its own vault)
  // Parachute's own keep theirs in the home, named for the applet, wherever it runs (Journal in its own vault)
  const ownName = official && entry ? officialOf(entry.noteId) : null;
  const approvalAt = rec && entry ? (ownName && homeVault() ? ownSubject(ownName, homeVault()!) : approvalSubject(rec, entry.noteId, entry.manifest.id)) : null;
  // one vault of their own and nothing shared: no "Vaults it reaches" (vault/several.ts)
  const several = useSeveral();
  const pickNow = useVaultPick({ rec, entry, official, subject: approvalAt, signed: official ? null : signedNow, recheck });
  // Parachute's own wait for their pick as an applet with a card waits for its approvals, up to the same time; then they
  // start on the home alone, and the pick, once read, starts them again on it
  const [pickWaited, setPickWaited] = useState<string | null>(null);
  const pickFor = official && pickNow.asks && approvalAt ? dOf(approvalAt) : null;
  useEffect(() => {
    if (!pickFor) return;
    const t = setTimeout(() => setPickWaited(pickFor), APPROVALS_WAIT_MS);
    return () => clearTimeout(t);
  }, [pickFor]);
  const approvalsRead = (official && (pickNow.read || pickWaited === pickFor)) || (!official && (signedNow !== undefined || (!!signedFor && waitedFor === signedFor)));
  // taken back on another device after it was allowed here, or a newer approval for other code (this code was put back
  // over it): it stops here too
  useEffect(() => {
    if (!subject || !signedNow || signedNow.run || (signedNow.why !== "withdrawn" && signedNow.why !== "other") || !signedNow.newest) return;
    const r = grants.record(subject);
    // taken back by the person on another device: what it saved here goes too, as with Revoke here
    if (!r || Date.parse(r.grantedAt) >= Date.parse(signedNow.newest.at)) return;
    grants.revoke(subject); if (signedNow.why === "withdrawn") { forgetSaved(subject); void revokeAppletKept(subject).catch(() => {}); }
    // a release running while a newer version waited (T-625), and that newer version is the one approved: the screen
    // reads it again and runs it, as approved (no stop in between)
    if (loaded.state === "ok" && loaded.pinned && signedNow.why === "other" && update && signedNow.newest.code === update.keys.html) { bump(); return; }
    setStarted(false); bump();
  }, [signedNow, subject]); // eslint-disable-line react-hooks/exhaustive-deps
  // approved on another device, for this exact code and asks: allowed here too, when this device already holds what
  // its vault needs at the hub (else the card says so, and one tap asks the hub)
  // only from an approval no older than what this device has seen since (a Revoke here raises that), and, on a device
  // that runs approved code only, one made under that same warning
  // (nor before the self-test says how applets run here: the grant keeps which it was)
  const approvedElsewhere = mode !== "closed" && !!signedNow?.run && status !== "ok" && !!subject && signedNow.content.n >= (floorOf(approvalSubject(rec!, entry!.noteId, entry!.manifest.id)) ?? 0)
    && (mode !== "approved-code" || signedNow.content.runs === "approved-code")
    // a section of Settings is out of the approval's hash: the card that was signed must have said it
    && approvalCoversSection(entry?.settings, entry?.manifest.name ?? "", signedNow.content.face);
  const hubCovers = !!entry && !!rec && covers(heldLevel(rec), appletLevel(entry.manifest));
  // fewer Allows on Parachute Cloud (applet/useCarried.ts): allowed on another device. What the card would say is the
  // measure: worked out as the card does
  const cardGrant = useMemo(() => (entry && rec ? { ...grantOf(entry.manifest, rec.key, entry.opens, entry.app, entry.services, entry.signals, entry.settings, entry.techne, !!entry.pickOne, entry.offline ?? []), embedsFrom: loaded.state === "ok" ? loaded.from : [] } : null), [entry, rec?.key, loaded]); // eslint-disable-line react-hooks/exhaustive-deps
  const cardAsked = useMemo(() => (cardGrant && entry && loaded.state === "ok" ? askedOf(cardGrant, ownFolder(entry.path), lineOptions(keyring), loaded.imports) : null), [cardGrant, keyring]); // eslint-disable-line react-hooks/exhaustive-deps
  const carried = useCarried({ grants, rec, subject, keys, status, runs: mode === "approved-code" || mode === "sealed" ? mode : null, asked: cardAsked, signed: signedNow, brought: !!brought, hubCovers, recheck,
    at: entry && loaded.state === "ok" && !loaded.official ? { noteId: entry.noteId, applet: entry.manifest.id, asks: loaded.asks } : null,
    stopped: () => bump() });
  useEffect(() => {
    if (!approvedElsewhere || !hubCovers || !subject || !keys || !signedNow?.run) return;
    const c = signedNow.content;
    grants.grant(subject, keys.scope, keys.html, mode === "approved-code" ? "approved-code" : "sealed", () => new Date(c.expires), c.face ? { face: c.face, others: [] } : undefined);
    bump();
  }, [approvedElsewhere, hubCovers]); // eslint-disable-line react-hooks/exhaustive-deps
  const decision = runDecision(mode, status, subject ? grants.grantedUnder(subject) : null);
  // taken back since this device allowed it (the effect above forgets the grant): not drawn running in between
  const takenBack = !!subject && !!signedNow && !signedNow.run && (signedNow.why === "withdrawn" || signedNow.why === "other") && !!signedNow.newest
    && Date.parse(grants.record(subject)?.grantedAt ?? "") < Date.parse(signedNow.newest.at);
  const granted = official || (decision === "run" && !takenBack);
  // ── a newer version waiting (T-625, applet/approvedStore.ts) ──
  useEffect(() => { setUpdate(null); setReviewing(false); }, [rec?.key, appletId]);
  // its line shows once its files have been quiet a moment (a folder applet written file by file shows it once)
  const [updateShown, setUpdateShown] = useState<string | null>(null);
  const updateKey = update ? `${update.keys.scope}|${update.keys.html}` : null;
  useEffect(() => {
    if (!update || !updateKey) return;
    if (!update.settle) { setUpdateShown(updateKey); return; }
    const t = setTimeout(() => setUpdateShown(updateKey), UPDATE_SETTLE_MS);
    return () => clearTimeout(t);
  }, [updateKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const pinned = loaded.state === "ok" && !!loaded.pinned;
  const updateReady = pinned && !!updateKey && updateShown === updateKey;
  // the bar's dot on its place (shell/BottomBar.tsx): while a newer version waits for review
  useEffect(() => { if (rec && appletId && (updateReady || !update)) markUpdate(rec.key, appletId, updateReady); }, [updateReady, !update, rec?.key, appletId]); // eslint-disable-line react-hooks/exhaustive-deps
  // (gone with the screen: nothing here would clear it once it is left)
  useEffect(() => { const k = rec?.key, id = appletId; return () => { if (k && id) markUpdate(k, id, false); }; }, [rec?.key, appletId]);
  // revoked (here, or taken back on another device: the effect above forgets the grant) or run out: the release it
  // kept stops at once and is forgotten, and the screen reads the vault's version (the card)
  // (also a release this device's mode no longer runs, allowed where applets were sealed: never left on "Opening…")
  useEffect(() => {
    if (!pinned || granted || mode === "closed" || !rec || !entry) return;
    void approvedReleases().drop(rec, entry.noteId);
    setUpdate(null);
    setRecheck((n) => n + 1);
  }, [pinned, granted, mode]); // eslint-disable-line react-hooks/exhaustive-deps
  const runsOutAt = pinned && subject ? grants.record(subject)?.expires ?? null : null;
  useEffect(() => {
    if (!runsOutAt) return;
    const t = setTimeout(bump, Math.min(Math.max(0, Date.parse(runsOutAt) - Date.now()) + 50, 2 ** 31 - 1));
    return () => clearTimeout(t);
  }, [runsOutAt]);
  // what runs allowed here (its bytes hash to what this device allows): kept, so a later change can wait for review
  // while this keeps running. Parachute's own aren't: they come from the app itself
  const keepKey = granted && !official && !pinned && status === "ok" && loaded.state === "ok" && keys ? `${keys.scope}|${keys.html}|${loaded.asks}` : null;
  useEffect(() => {
    if (!keepKey || !rec || loaded.state !== "ok" || !keys) return;
    void approvedReleases().put(releaseOf({ rec, note: loaded.raw, imports: loaded.imports, from: loaded.from, targets: loaded.targets, scope: keys.scope, code: keys.html, asks: loaded.asks, roles: loaded.roles }), subjectOf(rec.key, loaded.entry.noteId)).catch(() => {});
  }, [keepKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // manifest `offline.keep`: once the applet is granted, register its declared kept folders (unless toggled off in settings)
  const offlineKey = granted && rec && subject && entry?.offline?.length ? `${rec.key}|${subject}|${JSON.stringify(entry.offline)}` : null;
  useEffect(() => {
    if (!offlineKey || !rec || !subject || !entry?.offline?.length) return;
    void applyManifestKeeps(rec, subject, entry.offline).catch(() => {});
  }, [offlineKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // Review: the card for the vault's version, in place of the release (Allow runs it; Keep current goes back)
  const heldRelease = useRef<{ loaded: LoadedOk; keys: Keys; update: NonNullable<typeof update> } | null>(null);
  const review = () => {
    if (!update || loaded.state !== "ok" || !loaded.pinned || !keys) return;
    heldRelease.current = { loaded, keys, update };
    setReviewing(true); reviewingRef.current = true;
    setSigned(null); setWaitedFor(null);
    setLoaded(update.loaded); setKeys(update.keys); setUpdate(null);
  };
  // Keep current (or Deny, or Back, on that card): the release again, and its line at once. A grant gone meanwhile
  // stops it (above)
  const keepCurrent = () => {
    const h = heldRelease.current;
    heldRelease.current = null;
    setReviewing(false); reviewingRef.current = false;
    keptCurrent.current = true;
    if (h) { setSigned(null); setWaitedFor(null); setLoaded(h.loaded); setKeys(h.keys); setUpdate({ ...h.update, settle: false }); }
    // read again: a version written while the card was up is the one that waits
    setRecheck((n) => n + 1);
  };
  // allowed: the new version runs, and nothing is under review any more
  useEffect(() => { if (reviewing && granted) { setReviewing(false); reviewingRef.current = false; heldRelease.current = null; } }, [reviewing, granted]);
  // the passcode is typed for one card: gone once that card is answered, and when another takes its place (changed code
  // on a screen kept running would otherwise find it still filled in, and Allow would ask the unlock alone)
  useEffect(() => { setPasscode(""); }, [signedFor, granted]);
  // brought in at other code than this: the card is headed so, even where this device never allowed it
  // (not while the release this device allowed runs over a newer version: the pointer follows an Allow, never the release)
  const pinMoved = !!brought && !!keys && !pinned && brought.pointer.code !== keys.html;
  // on the card: who changed the code, when, which version of the day it is (the note's kept versions, read once per
  // code shown, only for a card that says so), and an approval of other code this device read (approval fatigue: six
  // changes used to give six cards alike)
  const otherApproved = keys && signedNow && !signedNow.run && signedNow.why === "other" ? approvedOtherLine(signedNow.newest, keys.html, Date.now()) : null;
  const saysChange = !granted && (status !== "none" || pinMoved || !!otherApproved);
  // the review of a change (T-721): the code this device approved last (its release, applet/approvedStore.ts), for the
  // card's diff, read once per code shown; null when this device kept none. Its change note too: a note the approved
  // version already carried is about an older change, and isn't shown for this one
  const reviewFor = !granted && (status !== "none" || pinMoved) && rec && entry && keys && loaded.state === "ok" && !loaded.official ? `${rec.key}|${entry.noteId}|${keys.html}` : null;
  const [earlier, setEarlier] = useState<{ for: string; code: string | null; note: string | null } | null>(null);
  useEffect(() => {
    if (!reviewFor || !rec || !entry || !keys) return;
    let on = true;
    const now = keys.html;
    void approvedReleases().get(rec, entry.noteId).then((r) => { if (on) setEarlier({ for: reviewFor, code: r && r.code !== now ? r.rec.content : null, note: r ? changeNoteOf(r.rec.metadata) : null }); }, () => { if (on) setEarlier({ for: reviewFor, code: null, note: null }); });
    return () => { on = false; };
  }, [reviewFor]); // eslint-disable-line react-hooks/exhaustive-deps
  const changeReview = reviewFor && earlier?.for === reviewFor && loaded.state === "ok" ? ((note) => ({ note: note !== null && note !== earlier.note ? note : null, before: earlier.code, after: loaded.source.text }))(changeNoteOf(loaded.raw.metadata)) : null;
  const [kept_, setKept] = useState<{ for: string; versions: Version[] | null; key: string | null } | null>(null);
  useEffect(() => {
    if (!saysChange || !rec || !keys || loaded.state !== "ok" || kept_?.for === keys.html) return;
    let on = true;
    const at = keys.html;
    void Promise.all([versionsOf(rec, loaded.entry.noteId), ownKey()]).then(([versions, key]) => { if (on) setKept({ for: at, versions, key }); });
    return () => { on = false; };
  }, [saysChange, keys?.html, loaded.state]); // eslint-disable-line react-hooks/exhaustive-deps
  const keptNow = kept_ && keys && kept_.for === keys.html && loaded.state === "ok" ? kept_ : null;
  // a file of its own written after its main record (an applet of several files): the main record's writer isn't who
  // changed it, so the card names the file, not a writer
  // (written since the later of its record and this device's Allow: a file written once with the applet isn't a change)
  const allowedAt = subject ? grants.record(subject)?.grantedAt ?? null : null;
  const fileChanged = loaded.state === "ok" ? newestFile(loaded.imports, [loaded.now.updatedAt, allowedAt].filter((x): x is string => !!x).map((x) => new Date(x).toISOString()).sort().at(-1) ?? null) : null;
  const changeNow = fileChanged ? `${fileChanged.names.length > 1 ? `Its files ${fileChanged.names.slice(0, -1).join(", ")} and ${fileChanged.names.at(-1)}` : `Its file ${fileChanged.names[0]}`} changed ${ago(fileChanged.at, Date.now()) ?? "just now"}.` : keptNow && loaded.state === "ok" ? (() => {
    const t = Date.now(), c = lastCodeChange(loaded.now, keptNow.versions, t);
    return changedLine(c.changed, { now: t, version: c.version, own: { key: keptNow.key, account: rec ? userOf(rec.accessToken) : null }, named: lineOptions(keyring).approverName });
  })() : null;
  // an Allow that went through the hub (vault/signInFlow.ts finishStep) was recorded on the way back, for this exact
  // code: the pointer that brought it in follows, as it does after an Allow made here
  const repinned = useRef<string | null>(null);
  useEffect(() => {
    if (!granted || !pinMoved || !brought || !keys || !subject || repinned.current === keys.html) return;
    if (grants.record(subject)?.code !== keys.html || !homeWritable()) return;
    repinned.current = keys.html;
    void repin(brought, keys.html).then((pinned) => { if (pinned) setBrought({ ...brought, pointer: { ...brought.pointer, code: keys.html } }); }, () => {});
  }, [granted, pinMoved, keys?.html]); // eslint-disable-line react-hooks/exhaustive-deps
  // someone else's code, allowed: transpiled now, once
  const [late, setLate] = useState<{ hash: string; page: string } | { hash: string; error: string } | null>(null);
  useEffect(() => {
    if (!granted || loaded.state !== "ok" || loaded.page !== null || !keys || late?.hash === keys.html) return;
    let on = true;
    const { kind, text } = loaded.source;
    void buildPage(kind, text, loaded.imports, loaded.entry.manifest.name).then((b) => { if (on) setLate(b.ok ? { hash: keys.html, page: b.page } : { hash: keys.html, error: b.error }); });
    return () => { on = false; };
  }, [granted, loaded, keys?.html]); // eslint-disable-line react-hooks/exhaustive-deps
  const page = loaded.state === "ok" ? loaded.page ?? (late && keys && late.hash === keys.html && "page" in late ? late.page : null) : null;
  // the page mark (applet/pageMark.ts) covers code it imports from another vault, as it covers embeds
  const marks = pageMarks();
  const pageId = rec && appletId ? `${rec.key}|${appletId}` : "";
  const importsElsewhere = loaded.state === "ok" && loaded.imports.some((i) => !i.own);
  const [hangCleared, setHangCleared] = useState(false);
  const heldForHang = importsElsewhere && !hangCleared && marks.suspect(pageId);
  const runningImports = importsElsewhere && granted && started && !!page && !heldForHang;
  useEffect(() => (runningImports ? marks.hold(pageId) : undefined), [runningImports, pageId]); // eslint-disable-line react-hooks/exhaustive-deps
  // what was allowed, as one key: the note, its grant and its code. The frame's session (its router, its grant) is made
  // again only when that changes; a change to the note alone (its fields, a page's embeds) leaves a running frame as it is
  // (and the page's embeds: a frame learns it has them only as it starts, so adding or taking away one starts it again)
  const embedsKey = entry ? entry.embeds.map((e) => e.name).join(",") : "";
  const allowedKey = entry && keys ? `${entry.noteId}|${keys.scope}|${keys.html}|${embedsKey}` : null;
  const grant = useMemo(() => (entry ? resolvedOf(entry.manifest) : {}), [allowedKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // keyed on the vault, not the record object: a token refresh rewrites the record, and rebuilding the router would close
  // the frame's session with the very call that caused the refresh still waiting
  // the servers it declared (docs/design/SERVICES.md): a broker for each of its frame's sessions, opened with the session
  // and closed with it; its calls wait for it
  const brokerRef = useRef<{ session: Session; broker: Promise<Broker | null> } | null>(null);
  // the approval sheet's header: the applet as the shell's own record names it, never the frame's word
  const overRef = useRef({ name: "This applet", glyph: "·" });
  overRef.current = { name: entry?.manifest.name ?? "This applet", glyph: entry?.manifest.glyph ?? "·" };
  const sheets = useShellSheets(() => frameEl.current, () => overRef.current);
  const sheetsRef = useRef(sheets);
  sheetsRef.current = sheets;
  const shownRef = useRef(kept.shown);
  shownRef.current = kept.shown;
  // the recorder and the file picker (docs/design/KEYRING.md "Voice, files, links, storage"): stable, as the router keeps them
  // a quick sheet's recording whose send failed, sent again onto its note as the applet's own call (its grant judges it)
  // whether its vault transcribes, for an applet that records (the recorder says so before it starts)
  const txReadiness = useTranscriptionReadiness(entry?.manifest.reach?.includes("voice") ? rec : null);
  const resendRef = useRef<Resend | null>(null);
  const device = useDeviceSheets(entry?.manifest.name ?? "This applet", kept.shown, subject,
    (note, id, o) => (resendRef.current ? resendRef.current(note, id, o) : Promise.reject(new Error("not open"))),
    transcriptionNotice(txReadiness),
    rec && appletId ? location.pathname : null);
  // the files picked here for the app to carry (`app.pick({bytes: false})`, then `vault.upload`): the applet holds
  // their handles only (docs/design/UPLOADS.md)
  const chosen = useRef(chosenFiles());
  const servicesWhy = useRef<string | null>(null);
  const sessionRef = useRef<Session | null>(null);
  // Back, held by the applet while it has screens of its own open (the kit's onBack, modules/back.ts). It gets one Back for
  // each it opened during the person's tap in it, so it can't keep anyone in: Backs it wasn't given leave, as before.
  // Each one given is a step of the tab's history on top of this entry (ui/history.ts): the bar's ‹, the browser's and
  // the phone's Back all close its screen. `label` names the screen under it, for the bar
  // (`closing`: Backs on their way to it, sent one at a time: each after the screen before has closed)
  const backHold = useRef({ depth: 0, given: 0, closing: 0 });
  const [given, setGiven] = useState(0);
  const [heldLabel, setHeldLabel] = useState<string | null>(null);
  const [pageTitle, setPageTitle] = useState<string | null>(null);
  // what the frame said of its run (applet/report.ts): kept in the applet's own vault on this device, best effort, never
  // for Parachute's own (no record of theirs to report beside)
  const onReport = (r: FrameReport) => {
    // it stopped as it loaded or drew (its frame says "This applet stopped"): the shell offers Copy error, Reload and
    // Revoke under the bar; a run that drew clears it
    if (r.status === "ok") { setCrash(null); setCrashCopied(false); }
    else if (r.phase === "compile" || r.phase === "render") { setCrash({ ...r, hash: keys?.html ?? null }); setCrashCopied(false); }
    if (rec && entry && keys && !official) deviceReporter.report({ rec, slug: entry.manifest.id, codeHash: keys.html, record: entry.noteId }, r);
  };
  const onSession = (s: Session | null) => {
    // a frame made again (or gone) holds nothing until it says so
    if (sessionNow.current !== s) { backHold.current = { depth: 0, given: 0, closing: 0 }; setGiven(0); setHeldLabel(null); setPageTitle(null); editing.current = false; }
    // a frame made again (or gone) leaves no live watch behind it (modules/vaults.ts): the new one asks for its own
    if (sessionNow.current && sessionNow.current !== s) { vaultsModule?.stop(); vaultModRef.current?.stop(); }
    sessionNow.current = s;
    const was = brokerRef.current;
    if (was && was.session !== s) { void was.broker.then((b) => b?.close()); brokerRef.current = null; }
    // a recorder or picker open for the frame that went answers none (its session can't take the answer)
    if (sessionRef.current && sessionRef.current !== s) { device.cancel(); chosen.current.clear(); }
    sessionRef.current = s;
    if (!s || !entry || !rec || !subject) return;
    const services = entry.services;
    // an applet that no longer names any server keeps no sign-in (with one, services.rs `open` drops the others)
    if (!services.length) { if (!official) void nativeNow().then((n) => n?.oauthForget(subject, [])).then((left) => { if (left?.length) toast(notConfirmed(left), { error: true }); }, () => {}); return; }
    brokerRef.current = { session: s, broker: nativeNow().then((native) => {
      if (!native) {
        servicesWhy.current = "its servers need the Parachute app on a device, which holds your key and your sign-ins";
        const o = services.find((x): x is HttpService => x.kind === "http" && x.auth === "oauth2");
        if (o && sessionNow.current === s) setSignIns({ ids: [o.id], here: false });
        return null;
      }
      return createBroker({ native, session: `s${Math.random().toString(36).slice(2)}`, applet: { name: entry.manifest.name, subject }, services, hubs: knownHubs(), emit: (event, data) => s.sendEvent(event, data), shell: sheets.shell,
        needsSignIn: ({ id }) => { if (sessionNow.current === s && !signInLater.current.has(id)) setSignIns((now) => ({ ids: now.ids.includes(id) ? now.ids : [...now.ids, id], here: true })); } });
    }) };
  };
  useEffect(() => () => { void brokerRef.current?.broker.then((b) => b?.close()); brokerRef.current = null; }, []);
  // what the vaults words (Vault) read from the kept copies, per vault: the frame is told when one of those changes
  const vaultsReads = useRef(new Map<string, Set<string>>());
  const vaultsModule = useMemo(() => (rec && entry && (entry.app.includes("vaults") || entry.app.includes("sharing"))
    ? createVaultsModule(entry.app, vaultsDeps({ confirm: (q) => sheetsRef.current.confirm(q), emit: (event, data) => sessionNow.current?.sendEvent(event, data), back: () => window.location.pathname + window.location.search,
      // what it manages is its own, and a key's secret is shown on the shell's sheet (vault/manage.ts, ShellSheets.tsx)
      applet: subjectOf(rec.key, entry.noteId), appletName: entry.manifest.name, reveal: (k) => sheetsRef.current.reveal(k),
      go: (path: string) => navRef.current(path), tapped: () => tappingIn(() => frameEl.current),
      view: (s) => { if (shownRef.current) openMediaViewer(s); },
      // only the vaults it was given (docs/ACCESS.md proposal 5), asked at each call; and the shell's sheet to change
      // that, during a tap in it (`vaults.ask`)
      given: pickNow.given,
      // one sheet at a time: an ask while one is open answers "nothing changed" at once
      // (an applet with no pick has nothing to change: Vault lists every vault, T-476)
      ...(pickNow.asks ? { ask: () => (tappingIn(() => frameEl.current) ? new Promise<boolean>((done) => setPicking((p) => { if (p) { done(false); return p; } return { add: null, done }; })) : Promise.reject(notTapped())) } : {}),
      // Parachute's own Vault lists every vault the person reaches, and hides one or opens one during a tap (T-476);
      // Connect gives one address per door the person holds a vault on
      ...(officialOf(entry.noteId) === "vault" ? { lists: { tapped: () => tappingIn(() => frameEl.current), go: (path: string) => navRef.current(path) } } : {}),
      // the vault it runs in, marked in its list (T-568: Capture held to one vault of the several it may work in)
      here: rec.key,
      // the shell's own picker, as `app.pick` opens it: only while the person taps in this applet
      // (a Notion export carries its images: up to the import's own limit, not an attachment's 25 MB)
      pick: (accept, multiple) => (tappingIn(() => frameEl.current) ? device.pick(accept, multiple, IMPORT_MAX, "Parachute reads it and writes it into this vault, under Notion/.") : Promise.reject(notTapped())),
      files: (f) => chosen.current.get(f),
      // Parachute's own Vault draws a record again when told: it may be answered from the copies kept of its reads
      ...(officialOf(entry.noteId) === "vault" ? { read: (vault: string, read: string) => { let m = vaultsReads.current.get(vault); if (!m) vaultsReads.current.set(vault, m = new Set()); if (m.size < 1000) m.add(read); } } : {}) }))
    : null), [rec?.key, allowedKey, pickNow.key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => vaultsModule?.stop(), [vaultsModule]);
  // Techne (docs/design/TECHNE.md): what it holds is read at each call from what is allowed now, and its requests go
  // through a broker of the shell's own for the AppView, closed with the frame's grant
  // `grantKey` names this device's Allow too (when it was given), and `under` the applet's own signed approval: Revoke
  // then Allow again starts both afresh, so a write given before doesn't come back with it
  const techneNow = useRef<{ grantKey: string; code: string; asks: string; approval: ReturnType<typeof approvalSubject>; under: number | null; circles: readonly string[] } | null>(null);
  techneNow.current = rec && entry && keys && loaded.state === "ok" && !loaded.official
    ? { grantKey: `${keys.scope}|${grants.record(subjectOf(rec.key, entry.noteId))?.grantedAt ?? ""}`, code: keys.html, asks: loaded.asks, approval: approvalSubject(rec, entry.noteId, entry.manifest.id), under: signedNow?.run ? signedNow.content.n : null,
      // the circles its signed approval holds: the only ones it may name
      circles: signedNow?.run ? signedNow.content.circles ?? [] : [] } : null;
  const techne = useMemo(() => (rec && entry?.techne ? techneDeps({ techne: entry.techne, name: entry.manifest.name, subject: subjectOf(rec.key, entry.noteId),
    // only while it is allowed here: a frame still going for a moment after Revoke holds nothing
    now: () => (grants.record(subjectOf(rec.key, entry.noteId)) ? techneNow.current : null),
    confirm: (q) => sheetsRef.current.confirm(q), shell: () => sheetsRef.current.shell, notLinked: () => setTechneStep(true),
    hasKey: keyHeld, needsSignIn: () => setTechneSignIn(true) }) : null), [rec?.key, allowedKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => techne?.close(), [techne]);
  // left (another applet, the launcher, the shell's Back): whatever this applet was managing ends with it
  const managing = rec && entry ? subjectOf(rec.key, entry.noteId) : null;
  useEffect(() => () => { if (managing) endManageFor(managing); }, [managing]);
  // the frame's reads, from the kept copies while its page redraws on fresh data: noted, so it is told only of those
  // (a read answered from a copy may change how old what the frame shows is: told, below)
  const keptRead = useRef<() => void>(() => {});
  const reader = useMemo(() => (rec ? keptReaderFor(rec, () => keptRead.current()) : null), [rec?.key, rec?.issuer]); // eslint-disable-line react-hooks/exhaustive-deps
  // its folders' live watches (vault.watch) and audio state subscription end with the router
  const vaultModRef = useRef<ReturnType<typeof createVaultModule> | null>(null);
  const audioModRef = useRef<ReturnType<typeof createAudioModule> | null>(null);
  const router = useMemo(() => (rec && entry && reader ? createRouter([
    // its `here`: this vault
    ((h) => (vaultModRef.current = createVaultModule(vaultDeps(clientFor(h), reader.client),
      { opens: entry.opens, name: h.vault, vaultKey: h.key, mediaCache: deviceMediaCache(), files: (f) => chosen.current.get(f), emit: (event, data) => sessionNow.current?.sendEvent(event, data),
        // what it writes while the vault can't be reached, kept on this device under its own subject (vault/outbox)
        outbox: appletOutbox(h, subjectOf(rec.key, entry.noteId), entry.manifest.name),
        // Tier-2 kept folders & local offline query/file reads strictly under this applet's read scope
        kept: appletKept(h, subjectOf(rec.key, entry.noteId)),
        local: localVaultReads(h),
        // its settings record is written the first time it runs only in a vault of the person's own this device may write
        quietWrite: () => isMine(h) && canWrite(h.key),
        view: (s) => { if (shownRef.current) openMediaViewer(s); },
        // its own long recordings (voice.recordings), for attachRecording
        ...(entry.manifest.reach?.includes("voice") ? { recordings: (id: string) => ((l) => recordingSource(l.subject, id, h.key, l.inherits, subjectOf(rec.key, entry.noteId)))(longSubjectsOf(rec.key, entry.noteId)) } : {}) })))(rec),
    ((h) => (audioModRef.current = createAudioModule({
      vaultKey: h.key,
      subject: subjectOf(rec.key, entry.noteId),
      player: shellAudio,
      mediaCache: deviceMediaCache(),
      vaultDeps: vaultDeps(clientFor(h), reader.client),
      local: localVaultReads(h),
      emit: (event, data) => sessionNow.current?.sendEvent(event, data),
      ...(entry.app.includes("vaults") ? {
        vaultsGiven: pickNow.given,
        vaultsResolve: async (vaultKey: string, recordId: string, wantPath: string, ctx) => {
          if (!pickNow.given(vaultKey)) throw new ContractError(ERROR_CODES.outOfScope, "not one of the vaults you gave it");
          ctx.charge(2); // the record and its files, read from the hub
          const targetVault = findVault(vaultKey);
          if (!targetVault) throw new ContractError(ERROR_CODES.outOfScope, "vault not found");
          const c = clientFor(targetVault);
          const n = await c.getNote(recordId);
          if (!n || !canVaultsReadRecord({ path: n.path, tags: n.tags })) throw new ContractError(ERROR_CODES.outOfScope, "not readable");
          const raw = await c.listAttachments(n.id);
          const list: unknown[] = Array.isArray(raw) ? raw : [];
          const hit = list.find((a): a is Record<string, unknown> => !!a && typeof a === "object" && (a as Record<string, unknown>).path === wantPath);
          if (!hit) throw new ContractError(ERROR_CODES.outOfScope, "not attached to this record");
          const mime = mediaType(hit.mimeType ?? hit.mime_type) ?? "";
          const kind = fileKind({ mimeType: mime, path: wantPath });
          // a .webm listed as a video plays its sound, as in the applet's own vault (modules/audio.ts)
          if (kind !== "audio" && !(kind === "video" && /\.webm$/i.test(wantPath))) throw new ContractError(ERROR_CODES.outOfScope, "not an audio attachment");
          const meta = hit.metadata && typeof hit.metadata === "object" ? hit.metadata as Record<string, unknown> : {};
          const rawName = typeof hit.filename === "string" && hit.filename.trim() ? hit.filename : typeof meta.name === "string" && meta.name.trim() ? meta.name : null;
          const name = rawName ? bareName(rawName) : displayNameOfPath(wantPath);
          const durationHint = typeof hit.seconds === "number" ? hit.seconds : typeof meta.seconds === "number" ? meta.seconds : undefined;
          const segs = audioSegmentPaths(wantPath, list);
          const cache = deviceMediaCache();
          return {
            recordId: n.id,
            name,
            durationHint,
            segments: segs.map((sp) => ({
              path: sp,
              fetchBytes: () => cache.resolve(vaultKey, sp, { isImage: false, kind: "audio-full" }, async () => {
                const blob = await c.fetchAttachmentBlob(`/api/storage/${sp.split("/").map(encodeURIComponent).join("/")}`);
                if (blob.size > SHELL_AUDIO_MAX) throw new ContractError(ERROR_CODES.tooLarge, "audio file is too large to play");
                const bytes = await blob.arrayBuffer();
                const verified = playableAudioMagicType(bytes);
                if (!verified) throw new ContractError(ERROR_CODES.outOfScope, "not a playable audio file");
                return { type: verified, bytes };
              }),
            })),
          };
        },
      } : {}),
    })))(rec),
    createThemeModule({ theme: tokensNow }),
    createAppModule(entry.app, appDeps((href) => navRef.current(href), () => frameEl.current,
      { pick: (accept, multiple, camera) => device.pick(accept, multiple, pickMaxBytes(accept, entry.services.some((s) => s.kind === "nostr-relay" && s.media)), undefined, camera), choose: async (accept, multiple, camera) => (await device.choose(accept, multiple, camera)).map((f) => ({ name: f.name, type: f.type, size: f.size, file: chosen.current.add(f) })) },
      () => findVault(rec.key), entry.manifest.allow.filter((r) => r.verbs.includes("read")).map((r) => r.path), pickNow.given)),
    // the microphone (manifest `reach: [voice]`) and a little storage on this device (`app: [storage]`): not_granted without
    createVoiceModule(!!entry.manifest.reach?.includes("voice"), { // (the microphone is taken while a long recording goes: the quick sheet says so instead of opening on a second one)
      // (for a note: told of each part as it is whole, so the applet sends it while the recording goes on)
      // (a second mic while its own sheet records: the sheet's one-at-a-time answers it, with nothing)
      record: (max, id) => (liveNow() && sheetRecording() !== sheetOf(subjectOf(rec.key, entry.noteId)) ? Promise.reject(new ContractError(ERROR_CODES.failed, "a recording is going: stop it first")) : tappingIn(() => frameEl.current)
        ? device.record(max, id ? (sealed, recording) => sessionNow.current?.sendEvent("voice.part", { id, recording, sealed }) : undefined) : Promise.reject(notTapped())),
      // the long recorder (docs/design/RECORDER.md): its own recordings, kept on this device as they are heard
      long: ((l) => longDepsFor(l.subject, () => tappingIn(() => frameEl.current), notTapped, l.inherits, subjectOf(rec.key, entry.noteId), rec.key))(longSubjectsOf(rec.key, entry.noteId)) }),
    createStorageModule(entry.app.includes("storage"), storageFor(subjectOf(rec.key, entry.noteId))),
    // what the kit saves as the person goes (drafts, where it was): every applet's, the same store as `storage`
    // only while it is allowed: a frame still going for a moment after Revoke leaves nothing behind
    createSavedModule({ all: () => deviceSaved().load(subjectOf(rec.key, entry.noteId)), put: (entries) => (officialRef.current || grants.record(subjectOf(rec.key, entry.noteId)) ? deviceSaved().put(subjectOf(rec.key, entry.noteId), entries) : Promise.reject(new Error("not allowed"))) }),
    // only while it is allowed, as saved state: a frame still going for a moment after Revoke says nothing
    createSignalsModule({ set: (id, count) => entry.signals.some((s) => s.id === id) && (officialRef.current || !!grants.record(subjectOf(rec.key, entry.noteId))) && setOwn(rec.key, entry.noteId, id, count) }),
    ...(entry.services.length ? [createServicesModule(async () => (brokerRef.current ? brokerRef.current.broker : null), () => servicesWhy.current)] : []),
    // a page with embeds grows to its content (docs/design/EMBED.md); every page may report its title so the top bar avoids duplicating it
    createPageModule(entry.embeds.length ? (l) => setHostHeight((h) => grow(h, l.height)) : null, undefined, setPageTitle),
    // whether the person has words typed in it: a newer version of it waits while they do (above); once the words are
    // gone (sent and cleared), a version that waited is taken
    createEditingModule((now) => { editing.current = now; if (!now && newerWaitsRef.current) takeNewerRef.current(); }),
    // one Back for a hold that grew during a tap (one, however much it grew; for Parachute's own, one for each screen),
    // and never more than MAX_BACKS waiting. A screen opened without a tap in it (a link from elsewhere in the app) is
    // no step: Back goes where the person came from
    createBackModule((depth, label) => {
      const b = backHold.current;
      // (a change during the person's tap in it is theirs: no Back waits any more)
      if (tappingIn(() => frameEl.current)) b.closing = 0;
      // a screen closed while more Backs wait: the next goes
      // (a screen opened meanwhile, or one that didn't close: nothing more waits)
      if (depth < b.depth && b.closing > 0) { b.closing = Math.max(0, b.closing - (b.depth - depth)); if (b.closing > 0) sessionNow.current?.sendEvent("back", {}); }
      else if (depth > b.depth) b.closing = 0;
      // (one of Parachute's own opened by a link from outside, nothing behind it: its screens go back to its top too)
      if (depth > b.depth && officialRef.current && atFirstEntry() && stepNow() === b.given) b.given += depth - b.depth;
      else if (depth > b.depth && tappingIn(() => frameEl.current)) b.given += officialRef.current ? depth - b.depth : 1;
      b.depth = depth;
      b.given = Math.min(b.given, depth, MAX_BACKS);
      setGiven(b.given);
      // the name of the screen under it, from Parachute's own; another applet's screens go back to it, by its name
      // (it can't make the app's own bar say "‹ Settings")
      setHeldLabel(officialRef.current ? label : null);
    }),
    // the vaults it was given (the Vault applet's words: modules/vaults.ts; its pick, docs/ACCESS.md proposal 5), and what reaches each
    ...(vaultsModule ? [vaultsModule] : []),
    // as the person on Techne, one capability at a time (docs/design/TECHNE.md)
    ...(techne ? [createTechneModule(entry.techne ?? null, techne)] : []),
  ]) : null), [rec?.key, rec?.issuer, rec?.vault, allowedKey, vaultsModule, reader, techne, pickNow.key]); // eslint-disable-line react-hooks/exhaustive-deps
  // once it lands the applet is told (`voice.sent`), as it would have been on Send: the kit's Record finishes the note
  // its way (Capture files it in its mode's folder, T-700 P0-1)
  resendRef.current = router ? async (note, id, o) => {
    const r = await router.call("vault", "attachRecording", { noteId: note, recording: id, transcribe: o.transcribe !== false, ...(o.diarize !== undefined ? { diarize: o.diarize } : {}) }, grant);
    sessionNow.current?.sendEvent("voice.sent", { note, recording: id, type: o.type, duration: Math.round(o.seconds * 10) / 10 });
    return r;
  } : null;
  useEffect(() => { const m = vaultModRef.current, a = audioModRef.current; return () => { m?.stop(); a?.stop(); }; }, [router]);
  // its own long recording as it goes (`voice.live`): the time, the levels, and when it ends
  const voice = rec && entry?.manifest.reach?.includes("voice") ? longSubjectsOf(rec.key, entry.noteId) : null;
  const voiceKey = voice ? [voice.subject, ...voice.inherits].join("\n") : null;
  useEffect(() => (voice ? tellLive(voice.subject, (going) => sessionNow.current?.sendEvent("voice.live", going), voice.inherits) : undefined), [voiceKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // the note it is handed: one it claims, never its own note, and only to the code that was allowed
  const note = loaded.state === "ok" ? loaded.note : null;
  const claim = entry && note && note.id !== entry.noteId ? claimOf(entry.opens, note) : null;
  const handed = (official || decision === "run") && claim && note ? { note: { id: note.id, path: note.path ?? "" }, screen: screenOf(entry!.manifest, claim.screen ?? askedScreen).id } : null;
  const name = entry?.manifest.name ?? "Applet";
  // as declared now
  const signInService = signIns.ids.map((id) => entry?.services.find((s): s is HttpService => s.id === id && s.kind === "http" && s.auth === "oauth2")).find((s) => s);
  const signInAsked = (id: string) => setSignIns((now) => ({ ...now, ids: now.ids.filter((x) => x !== id) }));
  const sized = !!entry?.embeds.length;
  // Pin, in the ⋯ menu: one tap puts it on the bar or takes it off, written to the open bundle's record (as the list's
  // Pin and Settings → On the bar do). Pinning runs nothing, so it is there while the applet asks or is stopped too
  const [pinBusy, setPinBusy] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);
  const pinId = entry?.noteId ?? appletId ?? "";
  // Parachute's own are pinned in the home, as the bar finds them, also when Journal or Capture runs in a vault picked
  // for its notes
  const pinVault = officialOf(pinId) ? homeVault()?.key : rec?.key;
  const pinnedHere = !!pinVault && barHere.pins.some((p) => p.vault === pinVault && p.noteId === pinId);
  // one the person's AI just made, on the bar as New (shell/newApplets.ts): Pin keeps it there, Not now takes it off;
  // opening it answers nothing
  const fresh = useNewPlaces().find((p) => p.vault === pinVault && p.noteId === pinId) ?? null;
  // another applet on this screen: the last one's error doesn't carry over
  useEffect(() => { setPinError(null); }, [rec?.key, appletId]);
  const pinAct = (f: () => Promise<void>) => {
    if (!pinVault || !pinId || pinBusy) return;
    setPinBusy(true); setPinError(null);
    f().then(() => setPinBusy(false), (e: unknown) => { setPinError(e instanceof Error ? e.message : "That couldn't be saved."); setPinBusy(false); });
  };
  const togglePin = () => pinAct(() => (fresh && !pinnedHere ? pinNew(pinVault!, pinId) : pinApplet(pinVault!, pinId, !pinnedHere)));
  // a notification's tap, or another applet's app.open, opens the applet at a place: a room and message, a record, a
  // thread (services/notifyLink.ts)
  const launch: Launch | { vault: string; record?: string; show?: "changes" | "sharing" | "tables" | "new" | "rules" } | null = launchOf(params) ?? (entry?.app.includes("vaults") ? vaultLaunchOf(params) : null);
  // each time the app goes there (a new tap on the same place too: the applet may have moved on since), as Vault's
  const launchKey = launch ? ("vault" in launch ? `${launch.vault}|${launch.record ?? ""}|${launch.show ?? ""}|${location.key}` : `${LAUNCH_SLOTS.map((s) => (launch as Launch)[s] ?? "").join("\u0000")}\u0000${location.key}`) : "";
  // what it was allowed, as its card said it (the folders, and each server with its rooms and keys): an applet reads its
  // room, or which key is Uni's, from here rather than from a copy of its own
  // `shown`: a frame that boots while its screen is kept hidden knows so from the start
  // what it saved (drafts, where it was), read before its frame starts and handed back in `ready`, so its first paint has it
  const [saved, setSaved] = useState<{ subject: string; values: Record<string, unknown> } | null>(null);
  useEffect(() => {
    if (!subject) return;
    let on = true;
    void deviceSaved().load(subject).then((values) => { if (on) setSaved({ subject, values }); });
    return () => { on = false; };
  }, [subject]);
  const savedNow = saved && saved.subject === subject ? saved : null;
  const ready = useMemo(() => ({ applet: { id: entry?.manifest.id, name }, access: entry?.manifest.allow ?? [], services: entry?.services ?? [], ...(handed ? { open: handed } : {}), ...(sized ? { page: { embeds: entry!.embeds.map((e) => e.name) } } : {}), ...(launch ? { launch } : {}), shown: kept.shown,
    // read as it is sent (frame.tsx spreads it at each start), so a frame started again gets what was saved since
    get saved() { return subject ? deviceSaved().now(subject) : {}; },
    // started while its vault is out of reach: it knows at once (T-679 0.4)
    get reach() { const r = reachNow(); reachSaid.current = JSON.stringify(r); return r; } }), [entry?.manifest.id, name, handed?.note.id, handed?.screen, sized, launchKey, entry, kept.shown, savedNow]); // eslint-disable-line react-hooks/exhaustive-deps
  const sessionNow = useRef<Session | null>(null);
  useEffect(() => { if (launch) sessionNow.current?.sendEvent("launch", launch); }, [launchKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // the hub's answer to a read the frame made differs from the copy it was answered with: the frame is told, and the
  // kit's Page reads again (frameKit onFresh). Only its own reads: what changed elsewhere in the vault isn't its business
  useEffect(() => {
    if (!rec || !reader) return;
    let t: ReturnType<typeof setTimeout> | null = null;
    const off = onFresh((vault, read) => {
      if (!((vault === rec.key && reader.reads.has(read)) || vaultsReads.current.get(vault)?.has(read)) || t) return;
      t = setTimeout(() => { t = null; sessionNow.current?.sendEvent("vault.fresh", {}); }, 60);
    });
    return () => { off(); if (t) clearTimeout(t); };
  }, [rec?.key, reader]); // eslint-disable-line react-hooks/exhaustive-deps
  // the vaults this frame reads, out of reach (T-679 0.4): it is told, with when the oldest copy it was answered from
  // was read, so the kit's Page says "Offline · as of …" in one quiet line; told again when the hub answers
  // (while the shell's own offline line shows, the version allowed running, the frame's Page draws none: one line)
  const offlineShown = useRef(false);
  offlineShown.current = !!offlineSince;
  const reachNow = (): { offline: boolean; at: number | null } => {
    if (!rec || !reader) return { offline: false, at: null };
    if (offlineShown.current) return { offline: true, at: null };
    const read = new Map<string, Set<string>>([[rec.key, reader.reads], ...vaultsReads.current]);
    const offline = [...read.keys()].some((v) => unreachable(v));
    let at: number | null = null;
    if (offline) for (const [v, rs] of read) if (unreachable(v)) for (const r of rs) { const k = keptAt(v, r); if (k !== null && (at === null || k < at)) at = k; }
    return { offline, at };
  };
  const reachSaid = useRef<string>("");
  useEffect(() => {
    if (!rec || !reader) return;
    const tell = () => {
      const r = reachNow(), k = JSON.stringify(r);
      if (k === reachSaid.current) return;
      reachSaid.current = k;
      sessionNow.current?.sendEvent("vault.reach", r);
    };
    keptRead.current = () => { if (unreachable(rec.key) || vaultsReads.current.size) tell(); };
    tellReach.current = tell;
    const off = onReach((vault) => { if (vault === rec.key || vaultsReads.current.has(vault)) tell(); });
    return () => { off(); keptRead.current = () => {}; tellReach.current = () => {}; };
  }, [rec?.key, reader]); // eslint-disable-line react-hooks/exhaustive-deps
  const tellReach = useRef<() => void>(() => {});
  // the shell's own line comes or goes: the frame's Page draws its own, or not
  useEffect(() => { tellReach.current(); }, [offlineNow]);
  // Parachute's own Vault: a vault found on a Parachute since (made in the console, on another device, by an AI) is told
  // to its list at once (vault/newVaults.ts), so it shows with no reload (T-476)
  const isVaultApplet = !!entry && officialOf(entry.noteId) === "vault";
  useEffect(() => (isVaultApplet ? subscribeNewVaults(() => sessionNow.current?.sendEvent("vault.fresh", { vaults: true })) : undefined), [isVaultApplet]);
  // kept running while hidden (shell/kept.tsx) only while it runs the person's own code, with nothing from another vault
  // (no imports from one, no embeds), and no note handed to it
  // (nor one stopped for trying to leave: coming back to it opens it again)
  // which frame is stopped: its code; not its run (a sign-in that ends starts another) nor the vaults it reaches, which
  // change with no tap here
  const stopKey = `${opening}|applet|${keys?.html ?? ""}`;
  const stoppedFrame = useStopped(stopKey);
  const keepable = !stoppedFrame && granted && started && !!page && !handed && !sized && !!rec && isMine(rec) && loaded.state === "ok" && loaded.imports.every((i) => i.own && i.whose === "mine");
  useEffect(() => { kept.keepable(keepable); }, [keepable]); // eslint-disable-line react-hooks/exhaustive-deps
  // hidden: it is told, and a picker open for it closes (a recorder stays live, docked in RecordingLine); shown again: told, and its note read again
  const shownBefore = useRef(kept.shown);
  useEffect(() => {
    if (shownBefore.current === kept.shown) return;
    shownBefore.current = kept.shown;
    sessionNow.current?.sendEvent("shown", { shown: kept.shown });
    // shown again: its note and what it was judged on are asked of the hub again now, whenever they were last asked
    // hidden: what it was managing ends (vault/manage.ts), as when it is left
    if (!kept.shown) { device.leave(); sheets.cancel(); setMenu(false); if (rec && entry) endManageFor(subjectOf(rec.key, entry.noteId)); } else {
      if (rec) askAgain(rec.key);
      const h = homeVault(); if (h && h.key !== rec?.key) askAgain(h.key, (read) => /Parachute%2FApprovals%2F|[?&]tag=parachute-(?:pointer|keys)(?:&|$)/.test(read));
      setRecheck((n) => n + 1);
    }
  }, [kept.shown]); // eslint-disable-line react-hooks/exhaustive-deps
  // its steps on the tab's history, while it is in front: one entry for each screen it was given; one it closed itself
  // is taken off again (not a Back: ui/history.ts)
  const entryKey = useRef(location.key);
  entryKey.current = location.key;
  useEffect(() => { if (kept.shown && keyNow() === location.key && stepNow() !== given) stepsTo(given); }, [given, kept.shown, location.key]);
  // Back onto a lower step of this entry (the bar's ‹, the browser's, the phone's): the applet closes that many screens
  useEffect(() => onSteps((to, key) => {
    if (key !== entryKey.current) return;
    const b = backHold.current;
    const n = Math.max(0, b.given - to);
    if (!n || !sessionNow.current) { if (to > b.given) stepsTo(b.given); return; }
    b.given -= n;
    setGiven(b.given);
    // one at a time (the applet closes its newest screen for each): the rest as each closes (the back module, above)
    b.closing = n;
    sessionNow.current.sendEvent("back", {});
  }), []);
  // a second tap on its place on the bar: its own screens are closed (above), and it goes to its top
  useEffect(() => { if (!kept.shown) return; const top = () => sessionNow.current?.sendEvent("top", {}); addEventListener(TOP_EVENT, top); return () => removeEventListener(TOP_EVENT, top); }, [kept.shown]);
  // a grant changed elsewhere (revoked in Settings while this was kept): drawn again, so it stops at once
  useEffect(() => grants.onChange(bump), []); // eslint-disable-line react-hooks/exhaustive-deps
  const tap = (f: () => void) => (e: React.MouseEvent) => { if (e.isTrusted) f(); };

  // ── what it reaches (docs/ACCESS.md proposal 5) ──
  // Save on the sheet, or Allow on the card: on a device with the person's key, a new approval signed after the unlock
  // (Parachute's own: the pick alone; an applet with a card: this code and asks, with the pick in them), so every device
  // follows it and nothing without the key can widen it; on a device without the key, kept here. Then a vault picked
  // that this device doesn't hold is asked of its hub (one page). Returns the approval signed, if one was.
  async function keepPick(ticked: VaultRef[], face?: string[]): Promise<Content | null> {
    if (!rec || !entry || !keys || !approvalAt || loaded.state !== "ok") throw new Error("it isn't open");
    const h = homeVault();
    const toSign = pickToSign(ticked, h ? refOf(h) : null, official ? null : refOf(rec), pickNow.one);
    if (ownName) return keepOwnPick(ownName, name, toSign, passcode && needsPasscode ? passcode : null, (c) => pickNow.took(c.vaults ?? null));
    // a copy of Parachute's own running as it (Make it mine, applet/mine.ts): its pick is signed as a pick alone, as
    // Parachute's own are, never as an approval of its code (no card made one: one signed here would let this code,
    // or these bytes put back later, run with no card on every device)
    if (official) {
      if (await signsHere()) return JSON.parse((await signPick(approvalAt, name, toSign, passcode && needsPasscode ? passcode : null, (c) => pickNow.took(c.vaults ?? null))).ev.content) as Content;
      if (pickNow.signed) throw new Error("Change it on a device that holds your key: this one reads the vaults you picked there");
      setDevicePick(dOf(approvalAt), toSign);
      return null;
    }
    if (await signsHere()) {
      const code = passcode && needsPasscode ? passcode : null;
      // a new pick of vaults keeps the circles it was given
      // (the newest approval's, also when it can't run here now: a vault change never drops them quietly)
      const heldCircles = signedNow ? (signedNow.run ? signedNow.content : signedNow.newest)?.circles ?? null : null;
      // signed, then kept in the home vault: what it reaches follows at once, not after that write
      const r = await signApproval({ subject: approvalAt, name, approved: true, code: keys.html, scope: await loaded.asksFor(toSign, heldCircles), face, passcode: code, runs: mode === "approved-code" ? "approved-code" : "sealed", vaults: toSign, circles: heldCircles,
          signed: (c) => { if (signedFor) setSigned({ for: signedFor, d: { run: true, content: c } }); } });
      return JSON.parse(r.ev.content) as Content;
    }
    // a device that reads signed picks but can't sign one (an anchor alone): a pick kept here would count for nothing
    if (pickNow.signed) throw new Error("Change it on a device that holds your key: this one reads the vaults you picked there");
    setDevicePick(dOf(approvalAt), toSign);
    return null;
  }
  // a vault picked that this device doesn't hold: its hub is asked for read (write, where Journal or Capture keeps notes)
  const openPicked = (r: VaultRef, level: "read" | "write" = ownName && pickNow.one ? "write" : "read") => void askVault({ issuer: r.hub, vault: r.vault }, level, "open", `${location.pathname}${location.search}`)
    .then((url) => goTo(url)).catch((e: unknown) => setPickError(e instanceof Error ? e.message : "Its Parachute didn't answer."));
  const savePick = (ticked: VaultRef[]) => void (async () => {
    setPickError(null);
    let mine: Content | null;
    try {
      const was = signedNow && signedNow.run ? signedNow.content : null;
      mine = await keepPick(ticked, was?.face ?? (subject ? grants.record(subject)?.asked?.face : undefined));
    } catch (e) {
      setPickError(`Not changed: ${(e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : "it couldn't be signed").replace(/\.$/, "")}.`);
      return;
    }
    // the approval just signed is the newest: it holds here at once, whatever the home's copy says yet
    if (mine && !official && signedFor) setSigned({ for: signedFor, d: { run: true, content: mine } });
    picking?.done?.(true); setPicking(null); setPasscode(""); pickNow.again(); setRecheck((x) => x + 1);
    // Journal or Capture: it opens where its notes are kept now (notes made before stay where they were)
    if (ownName && pickNow.one) {
      const to = ticked[0] ? listVaults().find((v) => refOf(v).hub === ticked[0].hub && v.vault === ticked[0].vault) : homeVault();
      if (to && to.key !== rec?.key) { offSteps(() => navigate(`/v/${encodeURIComponent(to.key)}/a/${encodeURIComponent(entry!.noteId)}`, { replace: true })); return; }
    }
    const first = ticked.find((r) => !listVaults().some((v) => refOf(v).hub === r.hub && v.vault === r.vault));
    if (first) openPicked(first);
  })();

  // the card's ticks before any are touched: the pick last approved, when the card asks again for changed code (so an
  // Allow out of habit doesn't give back a vault left out: review finding 4); else what it reaches now, or the default
  function cardTicks(): VaultRef[] {
    const h = homeVault(), at = [h ? refOf(h) : null, rec ? refOf(rec) : null] as const;
    if (signedNow && !signedNow.run && signedNow.why === "other" && signedNow.newest?.approved) return reachOf(signedNow.newest.vaults ?? null, ...at, pickNow.one);
    return pickNow.read && !pickNow.unconfirmed ? pickNow.reach : reachOf(null, ...at, pickNow.one);
  }
  // Settings' Change (`?vaults=change`) opens the sheet over the applet once it runs
  const askedChange = params.get("vaults") === "change";
  useEffect(() => { if (askedChange && pickNow.asks && granted) setPicking({ add: null }); }, [askedChange, pickNow.asks, granted]); // eslint-disable-line react-hooks/exhaustive-deps
  const [, setLineGone] = useState(0);

  // an Allow tapped on the card, on Parachute Cloud where this device checks no signed approvals: kept in the home vault
  // for the person's other devices (applet/carriedStore.ts), with what this device knows of the version it allowed
  const carryOf = (asked: { face: string[]; others: string[] }) => (rec && entry && keys && loaded.state === "ok" && signedNow === null && onCloud(rec) && onCloud(homeVault()) && whoseOf(rec) === "mine"
    ? carriedNow({ subject: carriedSubject(rec, entry.noteId, entry.manifest.id), code: keys.html, src: loaded.now.hash, asks: loaded.asks, face: asked.face, others: asked.others, runs: mode === "approved-code" ? "approved-code" : "sealed" }) : null);
  const carryAllow = (asked: { face: string[]; others: string[] }) => {
    if (!subject || !keys || loaded.state !== "ok") return;
    releaseHere(subject, keys.html);
    if (rec && entry) markWithdrawn(carriedSubject(rec, entry.noteId, entry.manifest.id), false);
    const c = carryOf(asked);
    if (c) void keepCarried(c);
  };
  const carryAfterHub = (asked: { face: string[]; others: string[] }) => {
    const c = carryOf(asked);
    return c && loaded.state === "ok" && keys ? { carry: c, source: { code: keys.html, src: loaded.now.hash, from: "card" as const } } : loaded.state === "ok" && keys ? { source: { code: keys.html, src: loaded.now.hash, from: "card" as const } } : {};
  };
  if (!rec) return <NoVault />;
  // Back returns where the person came from: its own screen under this one first (a step), else the screen before it;
  // on the first screen of a start, the launcher
  const back = (nav: Parameters<typeof backOrLauncher>[0]) => { if (kept.shown && stepNow() > 0) history.back(); else backOrLauncher(nav); };
  // (the vault view is off too where no frame runs before the self-test passes: sandboxTransport.ts `proxyOnly`)
  const plainNote = note && !(mode === "closed" && proxyOnly()) ? <Link to={`${noteHref(rec.key, note.id)}?with=vault`}>Open {titleOf(note)} in the vault view</Link> : null;
  const theirsLabel = notMine ? ` · ${rec.vault}'s` : "";
  // (none on a bar someone else offers, nor for one of Parachute's own the bundle places on the bar itself, or doesn't
  // offer: the bar wouldn't show it)
  const ownHere = officialOf(pinId);
  const canPin = !!pinVault && !bundleHere.live && !(pinVault === homeVault()?.key && barOwnIds(barHere.entries, bundleHere).includes(pinId)) && !(ownHere && !offersOwn(bundleHere, ownHere));
  const pinName = !canPin ? null : entry ? name : loaded.state === "newer" ? loaded.entry.manifest.name : null;
  // Pin, in the ⋯ menu (T-616: a Pin always in the top bar sat over the applet's own header): the same write as the
  // list's Pin. Pinning runs nothing, so the menu offers it while the applet asks or is stopped too
  const closeMenu = () => setMenu(false);
  const pinChoice = pinName ? { label: pinnedHere ? "Unpin from the bar" : "Pin to the bar", busy: pinBusy, onPin: () => { closeMenu(); togglePin(); } } : null;
  const shownName = entry ? name : loaded.state === "newer" ? loaded.entry.manifest.name : undefined;
  const shownGlyph = entry ? entry.manifest.glyph : loaded.state === "newer" ? loaded.entry.manifest.glyph : "·";
  // `full`: the running applet's own menu, drawn by that screen; any other screen's menu is Pin and Settings
  const shell = (body: React.ReactNode, full = false) => {
    const sameTitle = full && given === 0 && !theirsLabel && !!shownName && !!pageTitle && pageTitle.trim().toLowerCase() === shownName.trim().toLowerCase();
    return <main className={`screen applet-screen${full && device.docked ? " applet-docked" : ""}`}><Bar title={shownName ? `${shownName}${theirsLabel}` : "Applet"}
      glyph={shownName ? shownGlyph : undefined} quietTitle={sameTitle}
      named={shownName} label={kept.shown && given > 0 ? heldLabel ?? name : undefined} back={true} onBack={back} onMenu={full || pinChoice ? () => setMenu(true) : undefined} />
      {pinError && <p className="error" role="alert">{pinError}</p>}
      {/* one the person's AI just made, on the bar as New: one quiet line answers it, Pin or Not now */}
      {fresh && <p className="pick-line" role="status"><span>{madeLine(fresh)}</span>{pinName && !pinnedHere && <> · <button type="button" className="link-button" disabled={pinBusy} aria-label={`Pin ${fresh.name} to the bar`} onClick={togglePin}>Pin</button></>} · <button type="button" className="link-button" disabled={pinBusy} aria-label={`Not now: take ${fresh.name} off the bar`} onClick={() => pinAct(() => notNow(fresh.vault, fresh.noteId))}>Not now</button></p>}
      {atStart && !atStart.chosen && <p className="quiet start-line">Your settings open {name} when the app starts.</p>}
      {menu && kept.shown && !full && pinChoice && <AppletMenu glyph={shownGlyph} name={shownName ?? "Applet"} pin={pinChoice} onClose={closeMenu} />}
      {/* offline (T-679 0.2): the version this device allowed runs from what it kept, and says so, once */}
      {offlineSince && loaded.state === "ok" && <p className="pick-line" role="status"><span>Offline: using the version you allowed{dayOf(offlineSince.at) ? ` on ${dayOf(offlineSince.at)}` : ""}</span></p>}
      {body}</main>;
  };

  // Parachute's own run whatever the self-test found: it guards against code the person hasn't trusted, and this is the
  // app's own (docs/design/PARACHUTE-SOURCE.md). Nor do they wait while it runs (T-476 demo snag 12: a new vault's
  // first screen said Opening… for its ten seconds): a frame beside it knows its navigation probe's refusal for the
  // self-test's own (frame.tsx, violations.ts `probing`)
  const asOfficial = !!officialOf(appletId) || (loaded.state === "ok" && loaded.official);
  if (asOfficial && !selfTest.known) return shell(<p className="quiet" role="status">Opening…</p>);
  if (mode === "closed" && !asOfficial && loaded.state === "loading") return shell(<p className="quiet" role="status">Opening…</p>);
  // closed while the self-test is still deciding (its facts unread at a start, a run about to start or running): it
  // opens by itself once the check passes, as the gate opens (T-590: it read "off" for those seconds after each update)
  if (mode === "closed" && !asOfficial && selfTestChecking(selfTest)) return shell(<div className="card selftest" role="status"><p>Checking that applets are sealed on this device…</p><p className="quiet">{entry ? name : "The applet"} opens by itself when it passes. It takes a few seconds.</p>{plainNote}</div>);
  if (mode === "closed" && !asOfficial) return shell(<div className="card selftest" role="status">
    <p>Applets are off on this device: {selfTest.unanswered ? UNANSWERED : selfTest.last?.mode === "failed" ? `the self-test didn't pass${selfTest.timedOut ? " (it didn't finish)" : ""}` : selfTest.saveFailed && selfTest.last ? "the self-test passed, but its result could not be saved" : selfTest.last ? "no matching self-test result is stored" : "the self-test couldn't run"}.</p>
    <p className="selftest-actions">{selfTest.version && selfTest.runtime && <button type="button" className="quiet-button" onClick={checkAgain}>Try again</button>}<Link to="/settings/applets">Applets settings</Link></p>
    {plainNote}</div>);
  if (loaded.state === "loading" || (loaded.state === "ok" && !keys)) return shell(<p className="quiet" role="status">Opening…</p>);
  // a vault the app can't reach or whose sign-in was refused: what is wrong and what to do, in plain words; the hub's own
  // answer (an address, an id) under Details for anything else
  // Try again: a read that reached no hub may have been a refused sign-in the browser couldn't read (core 0.9): the
  // sign-in is asked first, at the person's tap only (a refresh retires the one before)
  const tryAgain = async (f: Failure) => {
    if (!rec) return;
    const now = await settled(rec, f).catch(() => f);
    if (now === "refused" && f !== "refused") setLoaded({ state: "error", error: "this device's sign-in was refused", failure: "refused" });
    else setRecheck((n) => n + 1);
  };
  if (loaded.state === "error" && rec && (loaded.failure === "offline" || loaded.failure === "refused")) {
    const which = officialOf(appletId), isHome = homeVault()?.key === rec.key;
    const runs = which ? ` ${officialFace(which).name} runs there.` : "";
    return shell(<div className="card" role="alert">
      {loaded.failure === "offline"
        ? <><p>Parachute can't reach {rec.vault}{isHome ? ", your main vault," : ""} just now.{runs}</p>
          <p className="small quiet">Its Parachute is {siteOf(rec.issuer)}.{isHome ? <> In <Link to="/settings/vaults">Settings</Link> you can choose another main vault.</> : null}</p>
          {/* the person's other vaults, one tap to make one home: one of Parachute's own then opens there */}
          {isHome && which && <OtherHomes onChosen={() => setRecheck((n) => n + 1)} />}</>
        : <><p>{endedSaying(rec)}{runs}</p>
          <p className="small quiet"><Link to={signInAgainHref(rec.key)}>Sign in again</Link>{isHome ? <>, or choose another main vault in <Link to="/settings/you">Settings</Link></> : null}.</p></>}
      <p><button type="button" className="quiet-button" onClick={() => void tryAgain(loaded.failure)}>Try again</button></p>
    </div>);
  }
  if (loaded.state === "error") return shell(<div role="alert"><p className="error">Couldn't open this applet.</p><details className="small"><summary>Details</summary>{loaded.error}</details></div>);
  if (loaded.state === "home") return <Navigate to={loaded.to} replace />;
  // Journal or Capture, its notes kept in a vault this device doesn't hold: it doesn't run elsewhere meanwhile
  if (loaded.state === "away") {
    const which = officialOf(appletId);
    const ref = loaded.ref;
    const [vault] = ref ? namesOf([ref]) : [""];
    const keepHere = (to: VaultRef[]) => void (async () => {
      setPickError(null);
      try { if (which) await keepOwnPick(which, loaded.name, pickToSign(to, homeVault() ? refOf(homeVault()!) : null, null, true), needsPasscode && passcode ? passcode : null); }
      catch (e) { setPickError(`Not changed: ${e instanceof Error ? e.message.replace(/\.$/, "") : "it couldn't be signed"}.`); return; }
      setPicking(null); setRecheck((x) => x + 1);
    })();
    return shell(<div className="card" role="status">
      {ref ? <p>{loaded.name} works in <strong>{vault}</strong>, which isn't on this device yet.</p>
        : <p>Pick where {loaded.name} works again: this device can't confirm the last pick, so it doesn't open meanwhile.</p>}
      {pickError && !picking && <p className="error" role="alert">{pickError}</p>}
      {ref && <><button type="button" className="primary" onClick={tap(() => openPicked(ref, "write"))}>Open {vault}</button>{" "}</>}
      <button type="button" className={ref ? "quiet-button" : "primary"} onClick={tap(() => setPicking({ add: null }))}>Change</button>
      {picking && <PickSheet name={loaded.name} initial={ref ? [ref] : homeVault() ? [refOf(homeVault()!)] : []} one mineOnly onSave={keepHere} onCancel={() => { setPicking(null); setPickError(null); }} error={pickError}
        passcode={needsPasscode ? { value: passcode, set: setPasscode } : null} />}
    </div>);
  }
  if (loaded.state === "refused") return shell(<div className="card" role="alert"><p>This applet can't open. It was not run: {loaded.error}.</p>{plainNote}</div>);
  if (loaded.state === "newer") return shell(<div className="card" role="status"><p><strong>{updateLine(loaded.entry.manifest.name)}</strong></p><p className="quiet">It was made for a newer Parachute than this one, so nothing of it ran here{loaded.entry.newerWhy ? ` (${loaded.entry.newerWhy})` : ""}.</p>{plainNote}</div>);
  if (!entry || !keys || !subject) return null;
  // the first place an email-only person meets keys: an applet that talks on Buzz or Techne as them, on a device with
  // no key yet. Make one (and back it up), pair it, or paste a recovery key; then the applet goes on as it would have
  const keyNeed = keysHere() ? needsKey(entry) : null;
  if (keyNeed && deviceKey === undefined) return shell(<p className="quiet" role="status">Opening…</p>);
  if (keyNeed && ((deviceKey === null && !keyProblem) || keyFlow)) return shell(<KeyNeeded name={name} need={keyNeed} onMaking={setKeyFlow} onDone={() => setKeyFlow(false)} />);

  // Connect left the bar: at the top of Vault (Parachute's, or the person's copy), one line until an AI has written here
  const missing = bundleMissing(), missingNewer = missing ? bundleNewer(missing) : null;
  const missingLine = !!missing && (officialOf(entry.noteId) === "vault" || entry.copiedFrom?.applet === "vault") && rec.key === homeVault()?.key;
  // which of Parachute's own this screen is, or the copy of: what Make it mine and Go back act on
  const mineOf = officialOf(entry.noteId);
  const canMake = !!mineOf && MINE_NAMES.includes(mineOf) && !!homeVault() && isMine(homeVault()!);
  const copyFrom = !mineOf && entry.copiedFrom && isMine(rec) && rec.key === homeVault()?.key ? entry.copiedFrom : null;
  const closeMine = () => { setMineAsk(null); if (params.has("mine")) { const p = new URLSearchParams(params); p.delete("mine"); offSteps(() => navigate(`${location.pathname}${p.size ? `?${p}` : ""}`, { replace: true })); } };
  const mineSheet = mineAsk === "make" && canMake ? <MineSheet which={mineOf!} back={null} vaultName={homeVault()!.vault} onClose={closeMine}
      onDone={(to) => { setMineAsk(null); if (to) offSteps(() => navigate(`/v/${encodeURIComponent(to.vault)}/a/${encodeURIComponent(to.noteId)}`, { replace: true, state: { mine: "made" } })); }} />
    : mineAsk === "back" && copyFrom ? <MineSheet which={copyFrom.applet} back={{ vault: rec.key, noteId: entry.noteId }} vaultName={rec.vault} onClose={closeMine}
      onDone={() => { setMineAsk(null); offSteps(() => navigate(officialPath(rec.key, copyFrom.applet), { replace: true })); }} /> : null;
  // a release whose Allow went (revoked, taken back, run out) never runs: the vault's version is read (above)
  if (pinned && !granted) return shell(<p className="quiet" role="status">Opening…</p>);
  if (!granted && (signedNow === undefined || carried.reading)) return shell(<p className="quiet" role="status">Opening…</p>);
  if (!granted) {
    if (declined) return shell(<div className="card"><p>{name} isn't allowed to run.</p><button type="button" className="primary" onClick={tap(() => setDeclined(false))}>Ask again</button> {plainNote}</div>);
    return shell(<>
      {mineSheet}
      {reviewing && <p className="pick-line" role="status"><span>The new version of {name}</span> · <button type="button" className="link-button" onClick={tap(keepCurrent)}>Keep current</button></p>}
      {note && <p className="quiet">{name} asks before it opens {titleOf(note)}.</p>}
      {hubError && <p className="error" role="alert">{hubError}</p>}
      {needsPasscode && !approvedElsewhere && <label className="line passcode-line"><span>Your Parachute PIN, to approve it</span> <PinField label="Your Parachute PIN" value={passcode} onChange={setPasscode} /></label>}
      <GrantCard name={name} glyph={entry.manifest.glyph} vault={rec.vault} whose={whoseOf(rec)} host={hostOf(rec.issuer)} runs={mode === "approved-code" ? "approved-code" : "sealed"}
        grant={{ ...grantOf(entry.manifest, rec.key, entry.opens, entry.app, entry.services, entry.signals, entry.settings, entry.techne, !!entry.pickOne, entry.offline ?? []), embedsFrom: loaded.state === "ok" ? loaded.from : [] }} ownFolder={ownFolder(entry.path)} keyring={lineOptions(keyring)}
        imports={loaded.state === "ok" ? loaded.imports : []} scope={keys.scope} code={keys.html} status={status} was={grants.record(subject)}
        broughtChanged={pinMoved} fingerprint={fingerprint(keys.scope)} expires={grantExpiry(new Date())} settle={LINK_OUT_HOLD_MS}
        hubAsk={covers(heldLevel(rec), appletLevel(entry.manifest)) ? null : { host: hostOf(rec.issuer), level: appletLevel(entry.manifest) }}
        approvedElsewhere={approvedElsewhere ? signedNow && signedNow.run ? signedNow.content.device ?? "another device" : null : null}
        signing={signing} busy={allowing} history={{ changed: changeNow, other: otherApproved }} review={changeReview}
        pick={(pickNow.asks || entry.techne?.circles) && !approvedElsewhere ? <>
          {pickNow.asks && (pickNow.canPick ? <PickTicks choices={pickChoices()} ticked={ticked ?? cardTicks()} onChange={setTicked} one={pickNow.one} legend={pickNow.one ? "Which vault may it work in?" : undefined} />
            : <p className="grant-hub" role="note">It reaches the vaults you picked for it on a device that holds your key; change them there.</p>)}
          {entry.techne?.circles && <CircleTicks circles={entry.techne.circles} ticked={circlesTicked} onChange={(next) => { circlesTouched.current = true; setCirclesTicked(next); }} />}
        </> : undefined}
        onAllow={(asked) => void (async () => {
          // what the card shows, kept now, before anything is awaited: what runs from here on, never what the vault
          // holds by the time the Allow is done (an AI may write again meanwhile)
          const shown = loaded.state === "ok" && !loaded.official ? releaseOf({ rec, note: loaded.raw, imports: loaded.imports, from: loaded.from, targets: loaded.targets, scope: keys.scope, code: keys.html, asks: loaded.asks }) : null;
          // on a device with the person's key, Allow is an approval for every device: signed here, after the device
          // unlock (and the passcode, when one is set), and kept in the home vault. Approved elsewhere already: no new one
          let mine: Content | null = null;
          // what its ticks say, when it reaches across vaults: signed with the approval, or kept on this device
          const h = homeVault();
          const cardTicked = ticked ?? cardTicks();
          if (pickNow.asks && !approvedElsewhere && pickNow.canPick && !cardTicked.length) { setSigning("Tick at least one vault it may reach."); return; }
          const cardPick = pickNow.asks && !approvedElsewhere && pickNow.canPick ? pickToSign(cardTicked, h ? refOf(h) : null, refOf(rec), pickNow.one) : null;
          const signsNow = !approvedElsewhere && await signsHere();
          // circles are kept only in a signed approval (Techne runs only where the key is): asked for only where Allow signs
          const cardCircles = entry.techne?.circles && signsNow ? entry.techne.circles.map((c) => c.id).filter((id) => circlesTicked.includes(id)).sort() : null;
          if (cardCircles && !cardCircles.length) { setSigning("Tick at least one circle it may use."); return; }
          // kept on this device only where approvals aren't checked: a device with an anchor alone reads signed picks only
          if (pickNow.asks && !approvedElsewhere && !signsNow && pickNow.canPick && approvalAt) setDevicePick(dOf(approvalAt), cardPick);
          // signed: the Allow holds here from then on; its record goes to the main vault behind it (T-765)
          let keptInHome: Promise<boolean> | null = null;
          // (busy until the Allow is done with: also while its hub is asked, when the page leaves for it)
          const allowDone = () => { allowingNow.current = false; setAllowing(false); };
          if (signsNow) {
            if (allowingNow.current) return;
            allowingNow.current = true; setAllowing(true);
            setHubError(null);
            setSigning(null);
            try {
              const r = await allowSigned({ subject: approvalSubject(rec, entry.noteId, entry.manifest.id), name, approved: true, code: keys.html, scope: loaded.state === "ok" ? await loaded.asksFor(cardPick, cardCircles) : "", face: asked.face, passcode: needsPasscode && passcode ? passcode : null, runs: mode === "approved-code" ? "approved-code" : "sealed", vaults: cardPick, circles: cardCircles });
              mine = r.content; keptInHome = r.written;
            } catch (e) {
              setSigning(`Not approved: ${(e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : "it couldn't be signed").replace(/\.$/, "")}.`);
              allowDone();
              return;
            }
          }
          // what its manifest needs at the hub, when this device doesn't hold it yet: asked there first (one vault, one
          // consent), and the Allow recorded only when the hub says yes (vault/signInFlow.ts finishStep)
          const need = appletLevel(entry.manifest);
          if (!covers(heldLevel(rec), need)) {
            setHubError(null);
            void askVault(rec, need, "allow", `${location.pathname}${location.search}`, { subject, scope: keys.scope, html: keys.html, mode: mode === "approved-code" ? "approved-code" : "sealed", asked,
              // tapped on the screen a start led to: their choice of it as home, recorded with the grant when the hub says
              // yes (the page goes to the hub and comes back as another)
              ...(atStart && !atStart.chosen ? { home: { vault: atStart.vault, noteId: atStart.noteId } } : {}), ...carryAfterHub(asked) })
              // (the page leaves for the hub: the approval's record is let finish first)
              .then(async (url) => { await keptInHome; return goTo(url); }).catch((e: unknown) => setHubError(e instanceof Error ? e.message : "Your Parachute didn't answer.")).finally(allowDone);
            return;
          }
          allowDone();
          // said over the applet, which is running by then: nothing waits on it
          void keptInHome?.then((ok) => { if (!ok) sheetsRef.current.shell.say(ALLOW_NOT_KEPT); });
          forgetStops(`${opening}|applet`);
          grants.grant(subject, keys.scope, keys.html, mode === "approved-code" ? "approved-code" : "sealed", grantExpiry, asked);
          // the bytes shown, kept after the grant (never awaited: a tap that leaves at once keeps its Allow). A version
          // written before this lands finds no release and asks with its card, which is the safe side
          if (shown) void approvedReleases().put(shown, subject).catch(() => {});
          carryAllow(asked);
          // a review answered: read again, so a version written while the card was up waits over the one just allowed
          if (reviewingRef.current) { reviewingRef.current = false; setReviewing(false); heldRelease.current = null; setRecheck((n) => n + 1); }
          // the approval just signed here is the newest: an older read (a taking back dated by a clock that runs ahead)
          // can't hold the card up
          if (mine && signedFor) setSigned({ for: signedFor, d: { run: true, content: mine } });
          if (brought && pinMoved && homeWritable()) void repin(brought, keys.html).then((pinned) => { if (pinned) setBrought({ ...brought, pointer: { ...brought.pointer, code: keys.html } }); }, () => {}); chooseHere(); startByTap(); bump(); })()}
        onNotNow={() => (reviewing ? keepCurrent() : setDeclined(true))} onBack={() => (reviewing ? keepCurrent() : back((to, o) => (typeof to === "number" ? navigate(to) : navigate(to, o))))} />
    </>);
  }
  // revoked: when nothing else allowed here needs write, the app gives write back to the hub (vault/reach.ts)
  const revoke = () => {
    void (async () => {
      // on a device with the person's key, Revoke takes the approval back on every device (signed, after the unlock;
      // stopping never asks the passcode). It stops here whatever happens there, and says when it couldn't go further
      // (applet/approvalStore.ts `takeBack`, as Revoke in Settings does).
      const seen = signedNow && (signedNow.run ? signedNow.content : signedNow.newest);
      const said = await takeBack(rec, entry.noteId, name, entry.manifest.id, seen?.n ?? null);
      stoppedHere.add(`${rec.key} ${entry.noteId}`);
      void approvedReleases().drop(rec, entry.noteId);
      grants.revoke(subject); forgetSaved(subject); void revokeAppletKept(subject).catch(() => {}); if (approvalAt) setDevicePick(dOf(approvalAt), null); setSigned(null); setStarted(false); setHubError(said); bump(); setRecheck((n) => n + 1);
      void giveBack(rec.key, `${location.pathname}${location.search}`).catch((e: unknown) => setHubError([said, e instanceof Error ? e.message : "Your Parachute didn't answer."].filter(Boolean).join(" ")));
    })();
  };
  if (!approvalsRead) return shell(<p className="quiet" role="status">Opening…</p>);
  // code imported from another vault runs inside it: a start after it hung the app holds it, until a tap
  if (heldForHang) return shell(<div className="card" role="status">
    <p>The app stopped while {name} was running. It imports code from another vault, which may have held it up.</p>
    <button type="button" className="primary" onClick={tap(() => { marks.clear(pageId); setHangCleared(true); startByTap(); })}>Open {name}</button> {plainNote}
  </div>);
  if (!started) return shell(<div className="card" role="status">
    <p>{stoppedHere.has(`${rec.key} ${entry.noteId}`) ? `${name} is stopped.${note && claim ? ` It will open ${titleOf(note)}.` : ""}` : note && claim ? `${name} will open ${titleOf(note)}.` : `${name} is ready to open.`}</p>
    <button type="button" className="primary" onClick={tap(() => { stoppedHere.delete(`${rec.key} ${entry.noteId}`); chooseHere(); startByTap(); })}>Open {name}</button> {plainNote}
  </div>);
  // allowed on another device (applet/useCarried.ts): one quiet line
  const carriedLine = () => {
    const l = carried.line;
    if (!l) return null;
    const hide = <button type="button" className="link-button pick-line-x" aria-label="Hide this line" onClick={carried.dismiss}>×</button>;
    return <p className="pick-line" role="status"><span>Allowed on your other device</span>{hide}</p>;
  };
  // how it runs, Pin, Stop and Revoke: in the bar's menu (⋯), so the applet has the screen
  // over it, one line at most: a vault it was opened on that it wasn't given (Home's count of changes), a vault it was
  // given that this device doesn't hold, or, for one of Parachute's own with no pick yet, what it reaches
  const pickLines = () => {
    if (!pickNow.asks || !approvalAt) return null;
    const launched = launch && "vault" in launch ? findVault(launch.vault) : null;
    if (launched && !pickNow.given(launched.key)) {
      const ref = refOf(launched);
      return <PickLine text={`${namesOf([ref])[0]} isn't one of ${name}'s vaults`} act="Add" onChange={() => setPicking({ add: ref })} />;
    }
    if (pickNow.unconfirmed) return <PickLine text={unconfirmedLine(name)} onChange={() => setPicking({ add: null })} />;
    // Capture working in more than one vault: one small line, "to ari ▾", where it writes (T-476)
    if (official && officialOf(entry.noteId) === "capture" && rec && appletId) {
      const into = heldIn(listVaults(), pickNow.reach, originOf).filter((v) => isMine(v));
      if (into.length > 1) return <ToLine here={rec.vault} hereKey={rec.key} vaults={into.map((v) => ({ key: v.key, name: v.vault }))}
        onPick={(k) => navigate(`/v/${encodeURIComponent(k)}/a/${encodeURIComponent(appletId)}?to=1`)} />;
    }
    if (pickNow.missing.length) return <MissingLine refs={pickNow.missing} onOpen={openPicked} />;
    const d = dOf(approvalAt);
    // Capture: a choice among the person's own vaults only
    const choices = pickChoices().filter((c) => !(ownName && (KEEPS_NOTES as readonly string[]).includes(ownName)) || !c.theirs);
    if (official && pickNow.read && pickNow.pick === null && !lineHidden(d) && choices.length > 1)
      return <PickLine text={reachLine(name, pickNow.reach, undefined, pickNow.one)} onChange={() => setPicking({ add: null })} onDismiss={() => { hideLine(d); setLineGone((x) => x + 1); }} />;
    return null;
  };
  return shell(<>
    {mineSheet}
    {menu && kept.shown && <AppletMenu glyph={entry.manifest.glyph} name={name} runs={copyFrom && official ? `Yours, copied from Parachute's${copyFrom.at ? ` ${copiedDay(copyFrom.at)}` : ""}` : official ? "Parachute's own" : mode === "approved-code" ? "Approved code only" : "Sealed"} onClose={closeMenu}
      onMine={canMake ? tap(() => { closeMenu(); setMineAsk("make"); }) : copyFrom ? tap(() => { closeMenu(); setMineAsk("back"); }) : null} mineLabel={copyFrom ? `Go back to Parachute's ${officialFace(copyFrom.applet).name}` : "Make it mine"}
      note={note ? { title: handed ? titleOf(note) : undefined, href: `${noteHref(rec.key, note.id)}?with=vault` } : null}
      onStop={tap(() => { closeMenu(); stoppedHere.add(`${rec.key} ${entry.noteId}`); setStarted(false); })} onRevoke={official ? null : tap(() => { closeMenu(); revoke(); })}
      onVaults={pickNow.asks && several ? tap(() => { closeMenu(); setPicking({ add: null }); }) : null} vaultsLabel={pickNow.one ? "Where it works" : undefined} pin={pinChoice} />}
    {/* a newer version than the one allowed, waiting (T-625): drawn by the shell, never by the applet */}
    {updateReady && <p className="pick-line" role="status"><span>A new version of {name} is ready</span> · <button type="button" className="link-button" onClick={tap(review)}>Review</button></p>}
    {/* its code changed while the person had words typed in it (above): it waits for them */}
    {newerWaits && <p className="pick-line" role="status"><span>Updates when you're done typing</span> · <button type="button" className="link-button" onClick={tap(takeNewer)}>Show it now</button></p>}
    {(location.state as { mine?: unknown } | null)?.mine === "made" && copyFrom && !madeHidden && <p className="pick-line" role="status"><span>{name} is yours now. Go back from its menu.</span><button type="button" className="link-button pick-line-x" aria-label="Hide this line" onClick={() => { madeDone.add(location.key); setMadeHidden(true); }}>×</button></p>}
    {carriedLine()}
    {/* the bundle chosen here didn't load: the starting layout opened in its place, and says so (Applets says it too) */}
    {missingLine && <p className="pick-line" role="status"><span>{missingNewer ? `${updateLine(missingNewer)} For now this is Parachute's own.` : "Your setup didn't load, so this is Parachute's own."}</span> · <Link className="link-button" to="/settings">Settings</Link></p>}
    {/* connecting an AI comes before the line that only says what Vault reaches; a line that asks something stays */}
    {pickLines()}
    {late && "error" in late && late.hash === keys.html && <p className="error" role="alert">This applet can't run: its code doesn't compile: {late.error}.</p>}
    {crash && crash.hash === keys.html && <CrashLine name={name} report={crash} copied={crashCopied}
      onCopy={() => void copyCrash(name, crash).then((ok) => { if (crashRef.current !== crash) return; setCrashCopied(ok); if (!ok) toast("It couldn't be copied here.", { error: true }); })}
      onReload={tap(() => { signInLater.current.clear(); setCrash(null); setCrashCopied(false); forgetStops(stopKey); setFrameRun((n) => n + 1); })}
      onRevoke={official ? null : tap(() => { setCrash(null); revoke(); })} />}
    {techneStep && entry.techne && techne && <TechneKeyStep name={name} npub={deviceKey?.npub ?? null} host={techneHost(entry.techne)} account={accountPageOf(entry.techne)}
      onCheck={async () => { const ok = await techne.check(); if (ok) { setTechneStep(false); setFrameRun((n) => n + 1); } return ok; }} onClose={() => setTechneStep(false)} />}
    {techneSignIn && !techneStep && entry.techne && techne && <TechneSignInStep name={name} host={techneHost(entry.techne)}
      onSignIn={async () => { await techne.signIn(); setTechneSignIn(false); setFrameRun((n) => n + 1); }} onClose={() => setTechneSignIn(false)} />}
    {signInService && subject && <SignInStep key={signInService.id} to={signInHost(signInService)}
      says={<>{name} reaches {hostWords(signInService)} as you. You sign in on {oauthWords(signInService).page}, in your browser. {name} never sees your password or the sign-in.</>}
      waits={<>Finish signing in on that page in your browser. {name} goes on once you're back.</>} unavailable={signIns.here ? undefined : OPEN_THE_APP}
      onSignIn={async () => { await signInTo(subject, signInService); signInAsked(signInService.id); setFrameRun((n) => n + 1); }} onStop={() => stopSignIn(subject, signInService)}
      onClose={() => { signInLater.current.add(signInService.id); signInAsked(signInService.id); }} />}
    {router && page && savedNow && <AppletFrame key={`${keys.html}:${handed?.note.id ?? ""}:${embedsKey}:${pickNow.key}:${frameRun}`} stopKey={stopKey} page={`${rec.key}|${entry.noteId}`} sheet shown={kept.shown} html={page} title={name} router={router} grant={grant} ready={ready} onSession={onSession} onReport={onReport} onElement={(el) => { frameEl.current = el; }} height={sized ? Math.max(hostHeight.h, 80) : undefined} />}
    {sheets.ui}
    {picking && <PickSheet name={name} initial={picking.add && !pickNow.reach.some((r) => r.hub === picking.add!.hub && r.vault === picking.add!.vault) ? [...pickNow.reach, picking.add] : pickNow.reach}
      onSave={savePick} onCancel={() => { picking.done?.(false); setPicking(null); setPickError(null); }} error={pickError} passcode={needsPasscode ? { value: passcode, set: setPasscode } : null}
      one={pickNow.one} mineOnly={!!ownName && (KEEPS_NOTES as readonly string[]).includes(ownName)} />}
    {router && page && sized && rec && isMine(rec) && <PageEmbeds host={rec} hostNote={entry.noteId} embeds={entry.embeds} from={loaded.state === "ok" ? loaded.from : []} opening={opening} />}
    {/* last: the recorder rests at the screen's foot, below the frame and its embeds */}
    {device.ui}
  </>, true);
}

/** What an applet that stopped said, ready to paste to an AI: which applet, when it stopped, its first line and stack. */
export const crashText = (name: string, r: FrameReport) =>
  [`The Parachute applet «${name}» stopped while it ${r.phase === "compile" ? "loaded" : "drew"}.`, r.message ? `Error: ${r.message}` : "", r.stack ? `\n${r.stack}` : ""].filter(Boolean).join("\n");
const copyCrash = (name: string, r: FrameReport): Promise<boolean> =>
  typeof navigator !== "undefined" && navigator.clipboard?.writeText ? navigator.clipboard.writeText(crashText(name, r)).then(() => true, () => false) : Promise.resolve(false);

/** An applet that stopped as it loaded or drew (its frame says why): what to do next, from the shell, which the applet
 *  can't draw over. Copy error (to give the AI that made it), Reload, and Revoke (not for Parachute's own). */
function CrashLine({ name, report, copied, onCopy, onReload, onRevoke }: { name: string; report: FrameReport; copied: boolean; onCopy: () => void;
  onReload: (e: React.MouseEvent) => void; onRevoke: ((e: React.MouseEvent) => void) | null }) {
  return <div className="pick-line applet-crash" role="group" aria-label={`${name} stopped`}>
    <span>{name} stopped{report.message ? `: ${report.message}` : "."}</span>
    <span className="applet-crash-acts">
      <button type="button" className="link-button" onClick={onCopy}>{copied ? "Copied" : "Copy error"}</button>
      {" · "}<button type="button" className="link-button" onClick={onReload}>Reload</button>
      {onRevoke && <>{" · "}<button type="button" className="link-button" onClick={onRevoke}>Revoke</button></>}
    </span>
  </div>;
}

/** An applet's menu, from the bar's ⋯: how it runs (and the note it was handed), then the note in the vault, Pin,
 *  Stop, Revoke and Settings; on a screen where it doesn't run, Pin and Settings. A sheet over the frame, as the bar's
 *  own long-press menu is. */
function AppletMenu({ glyph, name, runs, note = null, pin, onStop = null, onRevoke = null, onVaults = null, vaultsLabel = "Vaults it reaches", onMine = null, mineLabel = "", onClose }: { glyph: string; name: string; runs?: string; note?: { title?: string; href: string } | null;
  /** Pin to the bar, or Unpin (the open bundle's record, as the list's Pin) */ pin: { label: string; busy: boolean; onPin: () => void } | null;
  /** Journal and Capture work in one vault: "Where it works" (T-476) */ vaultsLabel?: string;
  onStop?: ((e: React.MouseEvent) => void) | null; onRevoke?: ((e: React.MouseEvent) => void) | null; onVaults?: ((e: React.MouseEvent) => void) | null;
  /** Make it mine (one of Parachute's own), or Go back (a copy of one) */ onMine?: ((e: React.MouseEvent) => void) | null; mineLabel?: string; onClose: () => void }) {
  const dialogRef = useRef<HTMLElement>(null);
  useSheetBack(onClose);
  useModalFocus(dialogRef, onClose);
  return (
    <div className="sheet-scrim sheet-over-frames" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <section ref={dialogRef} tabIndex={-1} className="sheet" role="dialog" aria-modal="true" aria-label={`${name} menu`}>
        <h2><span aria-hidden="true"><Glyph g={glyph} /></span> {name}</h2>
        {runs && <p className="quiet sheet-line">{runs}{note?.title ? ` · ${note.title}` : ""}</p>}
        <ul className="plain sheet-list">
          {note && <li><Link className="sheet-choice" to={note.href} onClick={onClose}>Open the note in the vault view</Link></li>}
          {onVaults && <li><button type="button" className="sheet-choice" onClick={onVaults}>{vaultsLabel}</button></li>}
          {pin && <li><button type="button" className="sheet-choice" disabled={pin.busy} onClick={(e) => { if (e.isTrusted) pin.onPin(); }}>{pin.label}</button></li>}
          {onMine && <li><button type="button" className="sheet-choice" onClick={onMine}>{mineLabel}</button></li>}
          {onStop && <li><button type="button" className="sheet-choice" onClick={onStop}>Stop</button></li>}
          {onRevoke && <li><button type="button" className="sheet-choice" onClick={onRevoke}>Revoke</button></li>}
          <li><Link className="sheet-choice" to="/settings" onClick={onClose}>Settings</Link></li>
        </ul>
      </section>
    </div>
  );
}
