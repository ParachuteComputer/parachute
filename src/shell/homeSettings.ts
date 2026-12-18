// The bar and the home: the person's choices, one note in their home vault (docs/NAVIGATION.md). Like the frame record
// (frameSource.ts), it lives on the person's side, so their agent can change it by writing that note, and the app keeps
// the last copy it read for when the vault can't be reached.
//
//   the note      `Parachute/Settings` in the home vault, tagged `parachute-settings`. Its metadata `parachute`:
//                   bar:   [{vault, hub?, applet}]   the pinned places, in order
//                   start: {vault, hub?, applet} | null   the home applet: it opens on start, first on the bar
//                   hubs:  [{hub, name?}]   the person's Parachutes (docs/design/ONE-SIGN-IN.md): shown, never signed
//                          in to by themselves
//                   setup: <id>   which setup this person's devices open (shell/bundles.ts): a setup record's id.
//                          Absent: Parachute's own starting layout (`start`: Vault, then Applets and Settings). Nothing
//                          writes it at a sign-in (until 11-30 a new person's first sign-in on Cloud wrote "simple";
//                          "simple" and "everything" are still read until 2027-01-31, bundles.ts OLD_UNTIL).
//                          Written under its older names too: `bundle` (builds before T-734 read it) and, until
//                          2026-12-20, `app` (builds before 11-20). Read `setup` first, then `app`, then `bundle`
//                   services: [{name, kind, url}]   the servers the person's applets reach (docs/design/SERVICES.md):
//                          their relay, their mail gateway. Shown in Settings with the applets that reach each; an
//                          applet's own record still names what it reaches, and its card is what allows it
//                   notNew: [{vault, hub?, applet}]   applets the person's AI made that they have answered (Pin, or Not
//                          now): no longer on the bar as New (shell/newApplets.ts). `applet` is the note's id. Here, not
//                          in a bundle's record, so the answer holds in every bundle, one someone else offers too
//                 `vault` is a vault's name (with `hub`, an issuer origin, when two hubs hold vaults of that name);
//                 `applet` is the applet note's id or path. A place this device can't find is left out.
//   read          at boot, and each time the frame area is shown; after each write.
//   written       by the shell only, on a tap (the bar's sheet, or the frame's tap-gated bridge call), with
//                 if_updated_at; applets can't (their writes are content-only, and they can't tag a note parachute-*).
//   open on start the shell's rule, in start.ts: never on the record alone.
import { failureNow, type Failure } from "../vault/failure";
import { officialFace, officialId, officialNowOf, officialOf, officialPath, SIMPLE_HOME } from "../applet/parachuteSource";
import { useSyncExternalStore } from "react";
import { appletsNow, refreshApplets, subscribeApplets } from "../applet/useApplets";
import { plain, stripExt } from "../applet/contract";
import { clientFor, keptClientFor } from "../vault/client";
import { onFresh } from "../vault/readCache";
import { originOf, listVaults, subscribeVaults, type VaultRecord } from "../vault/store";
import { registerVaultForgetter } from "../vault/forget";
import { isMine } from "../vault/whose";
import { homeVault, setHome } from "./frameSource";
import { parseHub } from "../vault/parachute";
import { normalUrl } from "../applet/services";
import { parsePick, sortPick, type VaultRef } from "../applet/vaultPick";
import { madeByOwnAi } from "./ownAi";
import { userOf } from "../services/signals";
import type { Levels } from "./levels";
import { adjacent, ANY_HUB, barEntryOf, barNames, entryKey, groupNameOf, groupsOf, recordOf, bundleOf as bundleRecordOf, bundlesFrom, defaultBundles, followed, homeFace, isAppPlace, MAX_GROUP_PLACES, MAX_GROUPS, MAX_PLACES, NAMES, newerBundle, offersOwn, oldChoiceOver, openBundle, SETUP_FOLDERS, spotsOf, startingBundle, withGroupsNeed, type AppPlace, type BarEntry, type BarGroup, type Bundle, type SetupNames, type Spot } from "./bundles";
import { fromV34 } from "../vault/builtins";
import { canWrite } from "../vault/writeAsk";

export const SETTINGS_TAG = "parachute-settings";
export const SETTINGS_PATH = "Parachute/Settings";
export const SETTINGS_KEY = "parachute.homesettings.v1";
export { MAX_PLACES };

/** A place as the note names it. */
export type Place = { vault: string; hub?: string; applet: string };
/** One of the person's Parachutes, as the note lists it: its address (an origin) and, maybe, what to call it. */
export type HubEntry = { hub: string; name?: string };
/** A server the person's applets reach, as the note lists it. */
export type ServiceEntry = { name: string; kind: "nostr-relay" | "http"; url: string };
/** Which bundle the person's devices open: the id of a bundle record (shell/bundles.ts); null: the note says nothing,
 *  and the starting layout opens. */
export type BundleChoice = string;
/** `bar`: the settings note's is applets only (read until 2026-12-20); the bar a bundle gives (`effective`) may hold the
 *  app's own places too. */
export type Settings = { bar: BarEntry[]; start: Place | null; hubs: HubEntry[]; services: ServiceEntry[]; bundle: BundleChoice | null; notNew?: Place[]; hiddenVaults?: VaultRef[];
  /** The open setup's groups (`effective` only; T-734), each place meaning the hub its bar's places mean. */
  groups?: BarGroup[] };
export const applets = (bar: readonly BarEntry[]): Place[] => bar.filter((e): e is Place => !isAppPlace(e));
/** A place this device can open: its vault (this device's key) and the applet's note. */
/** `sub`: a sub-applet (applet/discovery.ts `parent`), part of another: never a place on the bar of its own. */
export type Found = { vault: string; noteId: string; name: string; glyph: string; href: string; sub?: true };

const EMPTY: Settings = { bar: [], start: null, hubs: [], services: [], bundle: null, notNew: [] };
/** The most answered applets the note keeps (the oldest go first past it). */
export const MAX_NOT_NEW = 200;
const choiceOf = (x: unknown): BundleChoice | null => (typeof x === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(x) && x.length <= 40 ? x : null);
const line = (x: unknown, max: number): x is string => typeof x === "string" && x.length > 0 && x.length <= max && !/[\u0000-\u001f]/.test(x);

function placeOf(x: unknown): Place | null {
  if (!plain(x) || !Object.keys(x).every((k) => k === "vault" || k === "hub" || k === "applet")) return null;
  if (!line(x.vault, 120) || !line(x.applet, 300) || (x.hub !== undefined && !line(x.hub, 300))) return null;
  return { vault: x.vault, applet: x.applet, ...(x.hub !== undefined ? { hub: x.hub as string } : {}) };
}

/** A Parachute the note lists: an address that parses as one (vault/parachute.ts), and a short name if it has one. */
export function hubOf(x: unknown): HubEntry | null {
  if (!plain(x) || !line(x.hub, 300)) return null;
  const parsed = parseHub(x.hub);
  if (!parsed.ok) return null;
  const name = line(x.name, 60) ? (x.name as string) : undefined;
  return { hub: parsed.hub, ...(name ? { name } : {}) };
}

/** A server the note lists: a name, a kind and an address that parses as one (applet/services.ts), else nothing. */
export function serviceOf(x: unknown): ServiceEntry | null {
  if (!plain(x) || !line(x.name, 60) || (x.kind !== "nostr-relay" && x.kind !== "http")) return null;
  const u = normalUrl(x.url, x.kind === "http" ? ["https", "http"] : ["wss", "ws"], x.kind === "http");
  return u.ok ? { name: x.name as string, kind: x.kind, url: x.kind === "http" ? u.value.href : u.value.href.replace(/\/$/, "") } : null;
}

/** The choices in a settings note's metadata. A place (or a Parachute) that doesn't parse is dropped, never the rest. */
export function settingsFrom(metadata: unknown): Settings {
  const p = plain(metadata) && plain(metadata.parachute) ? metadata.parachute : null;
  if (!p) return { ...EMPTY, bar: [], hubs: [], services: [], notNew: [] };
  const bar = Array.isArray(p.bar) ? p.bar.slice(0, 200).map(placeOf).filter((x): x is Place => !!x) : [];
  const hubs = (Array.isArray(p.hubs) ? p.hubs.slice(0, 50).map(hubOf).filter((x): x is HubEntry => !!x) : []).filter((h, i, all) => all.findIndex((y) => y.hub === h.hub) === i);
  const services = Array.isArray(p.services) ? p.services.slice(0, 20).map(serviceOf).filter((x): x is ServiceEntry => !!x) : [];
  const notNew = Array.isArray(p.notNew) ? dedupe(p.notNew.slice(-MAX_NOT_NEW).map(placeOf).filter((x): x is Place => !!x)) : [];
  const hiddenVaults = "hiddenVaults" in p ? parsePick(p.hiddenVaults) : null;
  return { bar: dedupe(bar), start: placeOf(p.start), hubs, services, bundle: setupChoice(p), notNew, ...(hiddenVaults !== null ? { hiddenVaults } : {}) };
}
/** Which setup the note names: `setup`, written by builds since T-734 with `bundle` and `app` alike. An older name that
 *  differs from it was changed since by an older build (11-20 on writes `bundle` and `app`, before that `app` only), so
 *  it is the newer choice: `app`, then `bundle`. */
function setupChoice(p: Record<string, unknown>): string | null {
  const s = choiceOf(p.setup), a = choiceOf(p.app), b = choiceOf(p.bundle);
  if (s !== null && (a === null || a === s) && (b === null || b === s)) return s;
  return a ?? b ?? s;
}
const same = (a: Place, b: Place) => a.vault === b.vault && a.applet === b.applet && (a.hub ?? "") === (b.hub ?? "");
const dedupe = (xs: Place[]) => xs.filter((x, i) => xs.findIndex((y) => same(x, y)) === i);

/** The vault a place names: by its hub when it names one, else the one on the home vault's hub, else the first. */
export function vaultFor(p: Pick<Place, "vault" | "hub">, list: readonly VaultRecord[] = listVaults(), home: VaultRecord | null = homeVault(list)): VaultRecord | null {
  const named = list.filter((v) => v.vault === p.vault);
  if (p.hub) return named.find((v) => originOf(v.issuer) === originOf(p.hub!)) ?? null;
  return named.find((v) => home && originOf(v.issuer) === originOf(home.issuer)) ?? named[0] ?? null;
}
/** How the note names one of this device's applets: by its vault's name (and hub, when another hub holds that name too), and its note's path. */
export function placeFor(rec: VaultRecord, appletPath: string, list: readonly VaultRecord[] = listVaults()): Place {
  const twice = list.some((v) => v.key !== rec.key && v.vault === rec.vault);
  return { vault: rec.vault, ...(twice ? { hub: originOf(rec.issuer) } : {}), applet: appletPath };
}

/** The applet a place names, as this device last read that vault's applets; null when it isn't there (or not read yet). */
function findLive(p: Place): Found | null {
  const rec = vaultFor(p);
  // one of Parachute's own (parachuteSource.ts): in the home vault only, named as this app names it; a pin of one retired
  // since (T-582) is the one that does its work (Recorder: Capture), or none (Connect, a screen of the app's own)
  const which = officialOf(p.applet) ?? officialNowOf(p.applet);
  if (which) { const home = homeVault(); return rec && home && rec.key === home.key && offersOwn(openBundleNow(), which) ? { vault: rec.key, noteId: officialId(which), name: officialFace(which).name, glyph: officialFace(which).glyph, href: officialPath(rec.key, which) } : null; }
  if (!rec) return null;
  const a = appletsNow(rec.key);
  if (a?.state !== "ok") return null;
  const e = a.found.entries.find((x) => x.noteId === p.applet) ?? a.found.entries.find((x) => stripExt(x.path) === stripExt(p.applet));
  return e ? { vault: rec.key, noteId: e.noteId, name: e.manifest.name, glyph: e.manifest.glyph, href: `/v/${encodeURIComponent(rec.key)}/a/${encodeURIComponent(e.noteId)}`, ...(e.parent ? { sub: true as const } : {}) } : null;
}
/** Read the applets of every vault the choices name (once each), so `find` can answer. */
export async function readPlaces(s: Settings): Promise<void> {
  const recs = new Map<string, VaultRecord>();
  const grouped = (s.groups ?? []).flatMap((g) => applets(g.places));
  for (const p of [...applets(s.bar), ...(s.start ? [s.start] : []), ...grouped]) { const r = vaultFor(p); if (r && appletsNow(r.key)?.state !== "ok") recs.set(r.key, r); }
  await Promise.all([...recs.values()].map((r) => refreshApplets(r)));
}

// ── what this device keeps: the last copy read, per home vault, and what its places named then ──

/** `bundles`: the bundle records read from the home vault (and, for one that follows someone else's, from theirs), as
 *  written; `app` is the record's body (its name from before the rename, kept for the copies devices already hold). */
/** `anywhere`: read from a schema-34 vault, where a bundle is found by its type in any folder (vault/builtins.ts), so its
 *  path isn't held to `Parachute/Bundles/<id>`. */
type RawBundle = { app: unknown; path: string | null; noteId: string | null; hubOf?: string; anywhere?: true };
type Kept = { vault: string; settings: Settings; noteId: string | null; updatedAt: string | null; found: Record<string, Found>; apps?: RawBundle[] };
const storage = () => (typeof localStorage === "undefined" ? null : localStorage);
const keyOf = (p: Place) => `${p.vault}|${p.hub ?? ""}|${p.applet}`;
let keptRaw: string | null | undefined, keptParsed: Kept | null = null;
/** The kept copy, parsed once per change of what is stored. */
function keptNow(): Kept | null {
  let raw: string | null = null;
  try { raw = storage()?.getItem(SETTINGS_KEY) ?? null; } catch { raw = null; }
  if (raw === keptRaw) return keptParsed;
  keptRaw = raw;
  keptParsed = parseKept(raw);
  return keptParsed;
}
function parseKept(raw: string | null): Kept | null {
  try {
    const v = JSON.parse(raw ?? "null") as Kept | null;
    if (!v || typeof v.vault !== "string") return null;
    const found: Record<string, Found> = {};
    if (plain(v.found)) for (const [k, f] of Object.entries(v.found)) if (plain(f) && line(f.vault, 200) && line(f.noteId, 300) && typeof f.name === "string" && typeof f.glyph === "string" && typeof f.href === "string") found[k] = f as Found;
    const apps = Array.isArray(v.apps) ? v.apps.filter((a): a is RawBundle => plain(a) && (a.path === null || typeof a.path === "string")).slice(0, 50) : [];
    return { vault: v.vault, settings: settingsFrom({ parachute: v.settings }), noteId: typeof v.noteId === "string" ? v.noteId : null, updatedAt: typeof v.updatedAt === "string" ? v.updatedAt : null, found, apps };
  } catch { return null; }
}
const keepNow = (k: Kept) => { try { storage()?.setItem(SETTINGS_KEY, JSON.stringify(k)); } catch { /* this session only */ } };
/** Signing out of a vault: the copy kept from it goes (another vault could later take its key). */
export function forgetVaultSettings(vault: string) {
  let changed = false;
  if (keptNow()?.vault === vault) { storage()?.removeItem(SETTINGS_KEY); changed = true; }
  const s = storage();
  if (s && s.getItem(DEVICE_BUNDLE_KEY) !== null) {
    let v: Record<string, unknown> = {};
    try { const raw = JSON.parse(s.getItem(DEVICE_BUNDLE_KEY) ?? "{}") as unknown; if (raw && typeof raw === "object" && !Array.isArray(raw)) v = raw as Record<string, unknown>; } catch { v = {}; }
    if (vault in v || !Object.keys(v).length) {
      delete v[vault];
      if (Object.keys(v).length) s.setItem(DEVICE_BUNDLE_KEY, JSON.stringify(v));
      else s.removeItem(DEVICE_BUNDLE_KEY);
      changed = true;
    }
  }
  if (changed) bump();
}

registerVaultForgetter("home-settings", (scope) => {
  forgetVaultSettings(scope.vaultKey);
  if (scope.isLastVaultOnDevice && typeof localStorage !== "undefined") {
    localStorage.removeItem(SIMPLE_HERE_KEY);
    localStorage.removeItem(NEW_PERSON_KEY);
  }
});

/** The applet a place names: as this device last read that vault's applets, else as it found it when it last could
 *  (so the bar stays while the vault can't be reached). */
export function find(p: Place): Found | null {
  const rec = vaultFor(p);
  if (officialOf(p.applet) || (rec && appletsNow(rec.key)?.state === "ok")) return findLive(p);
  const k = keptNow();
  const f = k?.found[keyOf(p)];
  return f && rec && f.vault === rec.key ? f : null;
}

// ── the store ──

/** `why`: when the home couldn't be read, whether it was out of reach or refused this device (vault/failure.ts). */
type State = { read: "none" | "reading" | "read" | "unreachable"; why?: Failure; rev: number };
let state: State = { read: "none", rev: 0 };
const listeners = new Set<() => void>();
const bump = (p: Partial<State> = {}) => { state = { ...state, ...p, rev: state.rev + 1 }; listeners.forEach((f) => f()); };

/** The choices now: the last copy read from the home vault this device has now (none for another home). */
export function settingsNow(): Settings {
  const k = keptNow();
  const home = homeVault();
  if (k && home && k.vault === home.key && (k.noteId || !simpleHere())) return k.settings;
  // a person new to Cloud between 11-18 and 11-30 started on `simple` on this device before their settings note could
  // be written (the sign-in reads the home only): read for them as the note would have said, until 2027-01-31
  // (bundles.ts OLD_UNTIL), and never set any more
  return simpleHere() && home ? { ...EMPTY, bundle: "simple" } : { ...EMPTY };
}
const SIMPLE_HERE_KEY = "parachute.app.simple-here.v1";
const simpleHere = () => { try { return localStorage.getItem(SIMPLE_HERE_KEY) === "1"; } catch { return false; } };

// "See what a new person sees" (Settings): this device shows Parachute's own starting layout with the person's data,
// and writes nothing while it does (a pin, a move, a level: each says to turn it off first). Kept on this device only.
const NEW_PERSON_KEY = "parachute.app.new-person.v1";
/** Whether this device shows what a new person sees. */
export const newPersonView = (): boolean => { try { return localStorage.getItem(NEW_PERSON_KEY) === "1"; } catch { return false; } };
/** Show (or stop showing) what a new person sees, on this device. Writes nothing to any vault. */
export function setNewPersonView(on: boolean) { try { if (on) localStorage.setItem(NEW_PERSON_KEY, "1"); else localStorage.removeItem(NEW_PERSON_KEY); } catch { /* this session */ } bump({}); }
export const NEW_PERSON_WRITES = "This is what a new person sees, and nothing is changed from here: turn it off in Settings first.";

/** Whether the settings note was read from the home vault this session (not only the copy kept from before). Stays
 *  true while a later read runs, so a quick Back to the home doesn't find it "not read"; a read that fails clears it.
 *  The read may be answered from the copy of it kept on this device (vault/readCache.ts) while the hub is asked behind
 *  it: when the hub's answer differs, it is read again at once (below), and a home it no longer names stops
 *  (views/AppletScreen.tsx). */
let readThisSession: string | null = null;
export const settingsReadNow = () => readThisSession !== null && readThisSession === homeVault()?.key;

/** The settings note: the one note tagged so, or the one at the usual path when there are more. */
const pick = (rows: { path?: string | null }[]) => (rows.length === 1 ? rows[0] : rows.find((r) => stripExt(r.path ?? "") === SETTINGS_PATH) ?? null);

let generation = 0;
// the hub's answer to a read of the settings, the bundles or the applets they name differs from the copy shown: read again
const SETTINGS_READS = /[?&]tag=(?:parachute-settings|parachute-setup|parachute-bundle|parachute-app|applet)(?:&|$)/;
let again: ReturnType<typeof setTimeout> | null = null;
onFresh((vault, key) => {
  // the settings and bundles are the home vault's; the applets the bar names may be in any vault
  if (!SETTINGS_READS.test(key) || (vault !== homeVault()?.key && !/[?&]tag=applet(?:&|$)/.test(key)) || again) return;
  again = setTimeout(() => { again = null; void readSettings(); }, 50);
});
/** Read the settings note again. A read a newer one (or a change of home) overtook is dropped. */
export async function readSettings(): Promise<void> {
  const home = homeVault();
  const mine = ++generation;
  if (!home) { bump({ read: "read" }); return; }
  bump({ read: "reading" });
  try {
    const rows = await keptClientFor(home).queryNotes({ tag: SETTINGS_TAG, includeMetadata: true, limit: 20 });
    // two notes: the one at the usual path, else none (the person sees the bar empty and can fix it)
    const n = pick(rows) as (typeof rows)[number] | null;
    if (mine !== generation || homeVault()?.key !== home.key) return;
    const settings = n ? settingsFrom(n.metadata) : { ...EMPTY };
    // (a read that fails, even of one of the three names, is no answer: the copy kept from before stands)
    let whole = false;
    const apps = await readBundleRecords(home).then((r) => { whole = true; return r; }, () => keptNow()?.vault === home.key ? keptNow()?.apps ?? [] : []);
    if (mine !== generation || homeVault()?.key !== home.key) return;
    await readPlaces(effective(settings, parseBundles(apps)));
    if (mine !== generation || homeVault()?.key !== home.key) return;
    // what each place names now; a place in a vault whose applets couldn't be read keeps what it named before
    const was = keptNow();
    const before = was?.vault === home.key ? was.found : {};
    const found: Record<string, Found> = {};
    const eff = effective(settings, parseBundles(apps));
    const grouped = (eff.groups ?? []).flatMap((g) => applets(g.places));
    for (const p of [...applets(settings.bar), ...(settings.start ? [settings.start] : []), ...applets(eff.bar), ...(eff.start ? [eff.start] : []), ...grouped]) {
      const rec = vaultFor(p);
      const f = rec && appletsNow(rec.key)?.state === "ok" ? findLive(p) : before[keyOf(p)];
      if (f) found[keyOf(p)] = f;
    }
    keepNow({ vault: home.key, settings, noteId: n?.id ?? null, updatedAt: (n as { updatedAt?: string } | null)?.updatedAt ?? null, found, apps });
    readThisSession = home.key;
    bump({ read: "read" });
    // the person's setup, written as soon as their main vault can take it, so they and their AI can read it there
    if (whole && !apps.length) void materializeSetup(home).catch(() => undefined);
  } catch (e) {
    if (mine !== generation) return;
    readThisSession = null;
    bump({ read: "unreachable", why: failureNow(home, e) });
  }
}

/** The bar and home as written (the open bundle's record's), entries this app doesn't read included: a change keeps them. */
type Raw = { bar: unknown[]; start: unknown; groups: BarGroup[] };
/** What the settings note says that the app changes: the person's Parachutes, the bundle a new device opens, and vaults hidden from Vault's list. */
type SettingsRaw = { hubs: unknown[]; bundle?: BundleChoice; notNew?: unknown[]; hiddenVaults?: VaultRef[] };
const parsedAs = (x: unknown, f: (p: Place) => boolean) => { const p = placeOf(x); return !!p && f(p); };

/** Change the settings note (a tap's): read it as it is now, change only what was asked, and write it back. Its `bar`
 *  and `start` (from before bundles held them) are left as they are. `creating`: there is no settings note yet. */
async function changeSettings(change: (raw: SettingsRaw, creating: boolean) => SettingsRaw): Promise<void> {
  if (newPersonView()) throw new Error(NEW_PERSON_WRITES);
  const home = homeVault();
  if (!home) throw new Error("There's no main vault yet.");
  const c = clientFor(home);
  const rows = await c.queryNotes({ tag: SETTINGS_TAG, includeMetadata: true, limit: 20 });
  const n = pick(rows) as (typeof rows)[number] | null;
  if (!n && rows.length > 1) throw new Error(`Your main vault has ${rows.length} settings notes; keep one, at ${SETTINGS_PATH}.`);
  const was = plain(n?.metadata) && plain(n!.metadata!.parachute) ? n!.metadata!.parachute as Record<string, unknown> : {};
  const next = change({ hubs: Array.isArray(was.hubs) ? was.hubs : [], ...(Array.isArray(was.notNew) ? { notNew: was.notNew } : {}) }, !n);
  // the choice of setup is written under its new name and, until 2026-12-20, its older two, which the builds before
  // T-734 read (a device of the person's may run one). When a build stops writing them, it removes them in the same
  // write: setupChoice trusts `setup` only while they agree, so ones left behind would win over every later choice.
  // (the settings note made for a person this device started on `simple` before 11-30 says so, as it would have then)
  if (!n && !next.bundle && simpleHere()) next.bundle = "simple";
  const parachute = { ...was, ...(next.hubs.length || Array.isArray(was.hubs) ? { hubs: next.hubs } : {}), ...(next.bundle ? { setup: next.bundle, bundle: next.bundle, app: next.bundle } : {}),
    ...(next.notNew ? { notNew: next.notNew } : {}), ...(next.hiddenVaults !== undefined ? { hiddenVaults: next.hiddenVaults } : {}) };
  if (n) {
    const updatedAt = (n as { updatedAt?: string }).updatedAt;
    await c.updateNote(n.id, { metadata: { ...(n.metadata ?? {}), parachute }, ...(updatedAt ? { if_updated_at: updatedAt } : {}) } as Parameters<typeof c.updateNote>[1]);
  } else {
    await c.createNote({ path: SETTINGS_PATH, content: "The Parachutes of the Parachute app and the setup a new device opens. See docs/NAVIGATION.md.", tags: [SETTINGS_TAG], metadata: { parachute } } as Parameters<typeof c.createNote>[0]);
  }
  await readSettings();
}

/** Add `add` at the end unless a place already matches; or take out every place that matches. */
function pinRaw(raw: Raw, match: (p: Place) => boolean, add: Place | null): Raw {
  if (!add) return { ...raw, bar: raw.bar.filter((x) => !parsedAs(x, match)) };
  if (raw.bar.some((x) => parsedAs(x, match))) return raw;
  // the places the bar shows: the ones found here
  const onBar = new Set(raw.bar.map((x) => { const p = placeOf(x); const f = p ? find(p) : null; return f ? `${f.vault}|${f.noteId}` : null; }).filter(Boolean));
  if (onBar.size >= MAX_PLACES) throw new Error(`The bar holds ${MAX_PLACES} places: unpin one first.`);
  return { ...raw, bar: [...raw.bar, add] };
}
/** Make the open bundle, one someone else offers (`live`), a copy of the person's own: theirs as it is now, each place
 *  naming their hub, written over the person's record without `live`, so its bar takes the person's pins. Their later
 *  changes no longer reach it. Written as the app reads a bundle (recordOf): what it doesn't read of theirs, and any
 *  publisher but Parachute's, isn't copied. Only once theirs has been read on this device (`hubOf`): a copy of the
 *  person's bare record would offer nothing. */
export async function copyBundle(): Promise<void> {
  if (newPersonView()) throw new Error(NEW_PERSON_WRITES);
  const app = openBundleNow();
  if (!app.live) return;
  if (!app.hubOf) throw new Error(`${app.name} can't be read here now, so there's nothing to copy.`);
  const hub = app.hubOf;
  const at = <T extends { hub?: string }>(p: T): T => (p.hub ? p : { ...p, hub });
  const own: Bundle = { ...app, live: undefined, hubOf: undefined, sources: app.sources.map((x) => (x.hub === ANY_HUB ? x : at(x))), hide: app.hide.map(at),
    bar: app.bar && app.bar.map((e) => (isAppPlace(e) ? e : at(e))), start: app.start ? at(app.start) : app.start, opens: app.opens.map(at),
    // its groups kept, each place naming their hub as its bar's places do
    groups: app.groups.map((g) => ({ ...g, places: g.places.map((e) => (isAppPlace(e) ? e : at(e))) })) };
  await changeBundle(() => recordOf(own));
  await readSettings();
}
// ── the bar's spots and groups (T-734): moves, and the groups' own changes, each a tap's, into the open setup's record ──

/** Which spot a change names: a place on the bar by its key (`itemKey`), or a group by its index in the setup's groups. */
/** A group as this device shows it: where it is among the record's groups, and its name. A change finds it by both,
 *  so one made while another device or an AI changed the groups never lands on another group. */
export type GroupRef = { index: number; name: string };
export type SpotRef = { key: string } | { group: GroupRef };
/** The group's index in the record as just read: where this device saw it, else the one group of that name. */
function groupAt(r: Raw, ref: GroupRef): number {
  if (r.groups[ref.index]?.name === ref.name) return ref.index;
  const all = r.groups.flatMap((g, i) => (g.name === ref.name ? [i] : []));
  if (all.length === 1) return all[0];
  throw new Error("The bar's groups changed meanwhile; look again.");
}
/** The places the bar draws from a record's bar as written, with where each is in it and whether it moves (the app's
 *  own places, one by one, stay where they are, as before groups). */
function drawnRaw(r: Raw): { i: number; key: string; pin: boolean }[] {
  const l = layout(r.bar.map(barEntryOf));
  return l.entries.flatMap((e, k) => (shownOnBar(e) ? [{ i: l.at[k], key: itemKey(e), pin: "href" in e }] : []));
}
const rawSpots = (r: Raw) => spotsOf(drawnRaw(r), r.groups, (d) => d.key, groupKey);
const membersOf = <E,>(sp: Spot<E>): E[] => (sp.kind === "one" ? [sp.entry] : sp.members);
const named = (sp: Spot<{ key: string }>, ref: { key: string } | { group: number }) => ("group" in ref ? sp.kind === "group" && sp.index === ref.group : membersOf(sp).some((d) => d.key === ref.key));
/** Move a spot (a place, or a group as one block) past its neighbour on the bar as drawn, left or right. The app's own
 *  places drawn alone keep their places; entries this device doesn't draw keep theirs. */
export const moveSpot = (ref: SpotRef, by: -1 | 1) => changeChoices((r) => {
  const spots = rawSpots(r).filter((sp) => sp.kind === "group" || sp.entry.pin);
  const at = "group" in ref ? { group: groupAt(r, ref.group) } : ref;
  const k = spots.findIndex((sp) => named(sp, at));
  if (k < 0 || k + by < 0 || k + by >= spots.length) return r;
  const order = [...spots];
  [order[k], order[k + by]] = [order[k + by], order[k]];
  const flat = order.flatMap(membersOf);
  const slots = flat.map((d) => d.i).sort((a, b) => a - b);
  const bar = [...r.bar];
  flat.forEach((d, t) => { bar[slots[t]] = r.bar[d.i]; });
  return { ...r, bar };
});
/** Move a place left or right on the bar as drawn (with a group it is in, the group moves). */
export const move = (p: Place, by: -1 | 1) => { const f = find(p); return moveSpot({ key: f ? `${f.vault}|${f.noteId}` : entryKey(p) }, by); };
/** Move a group's member up or down among its members on the bar (keeps its order in the group aligned too). */
export const moveMember = (ref: GroupRef, key: string, by: -1 | 1) => changeChoices((r) => {
  const group = groupAt(r, ref);
  const sp = rawSpots(r).find((x) => x.kind === "group" && x.index === group);
  if (!sp || sp.kind !== "group") return r;
  const k = sp.members.findIndex((d) => d.key === key);
  if (k < 0 || k + by < 0 || k + by >= sp.members.length) return r;
  const a = sp.members[k], b = sp.members[k + by];
  const bar = [...r.bar];
  [bar[a.i], bar[b.i]] = [bar[b.i], bar[a.i]];
  const g = r.groups[group];
  const pa = g.places.findIndex((p) => groupKey(p) === a.key);
  const pb = g.places.findIndex((p) => groupKey(p) === b.key);
  const groups = pa >= 0 && pb >= 0 ? r.groups.map((x, idx) => {
    if (idx !== group) return x;
    const places = [...x.places];
    [places[pa], places[pb]] = [places[pb], places[pa]];
    return { ...x, places };
  }) : r.groups;
  return { ...r, bar, groups };
});
const notIn = (groups: readonly BarGroup[], key: string) => groups.map((g) => ({ ...g, places: g.places.filter((p) => groupKey(p) !== key) }));
/** Group a place with an existing group, or with another place on the bar as a new group named `name` (the first
 *  member's name, unless the person names it). A place is in one group at most. */
export const groupWith = (key: string, to: { group: GroupRef } | { key: string; name: string }) => changeChoices((r) => {
  const drawn = drawnRaw(r);
  const me = drawn.find((d) => d.key === key);
  if (!me) throw new Error("That isn't on the bar here.");
  const entry = (i: number) => barEntryOf(r.bar[i])!;
  let groups = notIn(r.groups, key);
  if ("group" in to) {
    const at = groupAt(r, to.group);
    const g = groups[at];
    if (g.places.length >= MAX_GROUP_PLACES) throw new Error(`A group holds ${MAX_GROUP_PLACES} applets.`);
    groups = groups.map((x, i) => (i === at ? { ...x, places: [...x.places, entry(me.i)] } : x));
  } else {
    const other = drawn.find((d) => d.key === to.key);
    if (!other || other.key === key) throw new Error("That isn't on the bar here.");
    const name = groupNameOf(to.name);
    if (!name) throw new Error("A group needs a name.");
    groups = notIn(groups, other.key).filter((g) => g.places.length > 0);
    if (groups.length >= MAX_GROUPS) throw new Error(`A setup holds ${MAX_GROUPS} groups: ungroup one first.`);
    const [a, b] = me.i < other.i ? [me, other] : [other, me];
    groups = [...groups, { name, places: [entry(a.i), entry(b.i)] }];
  }
  return { ...r, groups: groups.filter((g) => g.places.length > 0) };
});
/** Name a group anew (one line, GROUP_NAME_MAX characters at most). */
export const renameGroup = (ref: GroupRef, name: string) => changeChoices((r) => {
  const n = groupNameOf(name);
  if (!n) throw new Error("A group needs a name.");
  const group = groupAt(r, ref);
  return { ...r, groups: r.groups.map((g, i) => (i === group ? { ...g, name: n } : g)) };
});
/** Ungroup: its places stay on the bar and in Applets, each on its own. */
export const ungroup = (ref: GroupRef) => changeChoices((r) => { const group = groupAt(r, ref); return { ...r, groups: r.groups.filter((_, i) => i !== group) }; });
/** Take a place out of its group: it stays on the bar, right after the group. */
export const takeOut = (ref: GroupRef, key: string) => changeChoices((r) => {
  const group = groupAt(r, ref);
  const sp = rawSpots(r).find((x) => x.kind === "group" && x.index === group);
  const g = r.groups[group];
  if (!g || !sp || sp.kind !== "group") return { ...r, groups: notIn(r.groups, key).filter((x) => x.places.length > 0) };
  const me = sp.members.find((d) => d.key === key);
  const groups = notIn(r.groups, key).filter((x) => x.places.length > 0);
  if (!me) return { ...r, groups };
  // after the group's last member, so the group's spot keeps its place
  const last = Math.max(...sp.members.filter((d) => d.key !== key).map((d) => d.i), -1);
  if (last < me.i) return { ...r, groups };
  const bar = r.bar.filter((_, i) => i !== me.i);
  bar.splice(last, 0, r.bar[me.i]);
  return { ...r, bar, groups };
});
/** Resolve a group entry to an applet this device holds (vault key + noteId), including Parachute's own when offered. */
export function resolveGroupEntry(e: BarEntry, bundle: Pick<Bundle, "look" | "parachute" | "own"> = openBundleNow(), home: VaultRecord | null = homeVault()): { vault: string; noteId: string } | null {
  if (isAppPlace(e)) {
    if (!home) return null;
    if ("shipped" in e) return offersOwn(bundle, e.shipped) ? { vault: home.key, noteId: officialId(e.shipped) } : null;
    if (e.screen === "home") return homeFace(bundle).vault ? { vault: home.key, noteId: officialId(SIMPLE_HOME) } : null;
    return null;
  }
  const f = find(e);
  return f && !f.sub ? { vault: f.vault, noteId: f.noteId } : null;
}
/** Whether a group entry refers to this applet on this device (matches both Place and Parachute's own AppPlace). */
const entryMatchesApplet = (e: BarEntry, vault: string, noteId: string): boolean => {
  const r = resolveGroupEntry(e);
  return !!r && r.vault === vault && r.noteId === noteId;
};
/** The open setup's groups, resolved to the applets this device holds (deduped across groups, first group wins). */
export function resolvedGroupsNow(s: Settings = effective(settingsNow(), bundlesNow()), bundle: Bundle = openBundleNow()): { index: number; name: string; glyph?: string; places: { vault: string; noteId: string }[] }[] {
  const home = homeVault();
  const seen = new Set<string>();
  return (s.groups ?? []).map((g, index) => {
    const places: { vault: string; noteId: string }[] = [];
    for (const e of g.places) {
      const r = resolveGroupEntry(e, bundle, home);
      if (!r) continue;
      const k = `${r.vault}|${r.noteId}`;
      if (seen.has(k)) continue;
      seen.add(k);
      places.push(r);
    }
    return { index, name: g.name, ...(g.glyph ? { glyph: g.glyph } : {}), places };
  });
}
/** How a group stores an applet: its existing AppPlace on the bar when it is one (e.g. Vault as `{ screen: "home" }`),
 *  otherwise its Place across any vault. */
async function groupEntryFor(vault: string, noteId: string): Promise<BarEntry> {
  const bar = effective(settingsNow(), bundlesNow()).bar;
  const own = bar.find((e): e is AppPlace => isAppPlace(e) && entryMatchesApplet(e, vault, noteId));
  return own ?? appletPlace(vault, noteId);
}
/** Create a new group across any vaults (T-777), moving the chosen applets out of any previous groups. */
export async function createGroup(name: string, items: readonly { vault: string; noteId: string }[], glyph?: string): Promise<void> {
  const n = groupNameOf(name);
  if (!n) throw new Error("A group needs a name.");
  const unique: { vault: string; noteId: string }[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const k = `${item.vault}|${item.noteId}`;
    if (seen.has(k)) continue;
    seen.add(k);
    unique.push(item);
  }
  if (!unique.length) throw new Error("Pick at least one applet for the group.");
  if (unique.length > MAX_GROUP_PLACES) throw new Error(`A group holds ${MAX_GROUP_PLACES} applets.`);
  const places = await Promise.all(unique.map((it) => groupEntryFor(it.vault, it.noteId)));
  const cleanGlyph = glyph && line(glyph, 4) ? glyph : undefined;
  await changeChoices((r) => {
    const groups = r.groups
      .map((g) => ({ ...g, places: g.places.filter((p) => !unique.some((it) => entryMatchesApplet(p, it.vault, it.noteId))) }))
      .filter((g) => g.places.length > 0);
    if (groups.length >= MAX_GROUPS) throw new Error(`A setup holds ${MAX_GROUPS} groups: ungroup one first.`);
    return { ...r, groups: [...groups, { name: n, ...(cleanGlyph ? { glyph: cleanGlyph } : {}), places }] };
  });
}
/** Add an applet from any vault to an existing group (moves it out of any previous group). */
export async function addToGroup(ref: GroupRef, vault: string, noteId: string): Promise<void> {
  const place = await groupEntryFor(vault, noteId);
  await changeChoices((r) => {
    const at = groupAt(r, ref);
    if (r.groups[at].places.some((p) => entryMatchesApplet(p, vault, noteId))) return r;
    if (r.groups[at].places.length >= MAX_GROUP_PLACES) throw new Error(`A group holds ${MAX_GROUP_PLACES} applets.`);
    const groups = r.groups
      .map((g, i) => (i === at
        ? { ...g, places: [...g.places, place] }
        : { ...g, places: g.places.filter((p) => !entryMatchesApplet(p, vault, noteId)) }))
      .filter((g) => g.places.length > 0);
    return { ...r, groups };
  });
}
/** Remove an applet from its group (keeps it in Applets and, if pinned, on the bar right after the group). */
export const removeFromGroup = (ref: GroupRef, vault: string, noteId: string) => changeChoices((r) => {
  const group = groupAt(r, ref);
  const g = r.groups[group];
  const hit = g.places.find((p) => entryMatchesApplet(p, vault, noteId));
  if (!hit) return r;
  const hitKey = groupKey(hit);
  const sp = rawSpots(r).find((x) => x.kind === "group" && x.index === group);
  const groups = r.groups
    .map((x, i) => (i === group ? { ...x, places: x.places.filter((p) => !entryMatchesApplet(p, vault, noteId)) } : x))
    .filter((x) => x.places.length > 0);
  if (!sp || sp.kind !== "group") return { ...r, groups };
  const me = sp.members.find((d) => d.key === hitKey);
  if (!me) return { ...r, groups };
  const last = Math.max(...sp.members.filter((d) => d.key !== hitKey).map((d) => d.i), -1);
  if (last < me.i) return { ...r, groups };
  const bar = r.bar.filter((_, i) => i !== me.i);
  bar.splice(last, 0, r.bar[me.i]);
  return { ...r, bar, groups };
});
/** Move a group up or down in the setup's list of groups (changes its order in Applets and Settings). */
export const moveGroup = (ref: GroupRef, by: -1 | 1) => changeChoices((r) => {
  const i = groupAt(r, ref);
  const j = i + by;
  if (j < 0 || j >= r.groups.length) return r;
  const groups = [...r.groups];
  [groups[i], groups[j]] = [groups[j], groups[i]];
  return { ...r, groups };
});
/** Move an applet up or down inside its group (moves past its visible neighbour; keeps bar order aligned if both are pinned). */
export const moveGroupMember = (ref: GroupRef, vault: string, noteId: string, by: -1 | 1) => changeChoices((r) => {
  const group = groupAt(r, ref);
  const g = r.groups[group];
  const visible = g.places.flatMap((p, idx) => (resolveGroupEntry(p) ? [idx] : []));
  const pos = visible.findIndex((idx) => entryMatchesApplet(g.places[idx], vault, noteId));
  if (pos < 0 || pos + by < 0 || pos + by >= visible.length) return r;
  const ia = visible[pos], ib = visible[pos + by];
  const places = [...g.places];
  [places[ia], places[ib]] = [places[ib], places[ia]];
  const groups = r.groups.map((x, idx) => (idx === group ? { ...x, places } : x));
  const drawn = drawnRaw(r);
  const ka = groupKey(g.places[ia]), kb = groupKey(g.places[ib]);
  const da = drawn.find((d) => d.key === ka), db = drawn.find((d) => d.key === kb);
  if (!da || !db) return { ...r, groups };
  const bar = [...r.bar];
  [bar[da.i], bar[db.i]] = [bar[db.i], bar[da.i]];
  return { ...r, bar, groups };
});
/** Put a Parachute on the person's list (after a sign-in to it), unless it is there; or take it off. No bundle is
 *  chosen here: a settings note that names none opens the starting layout. */
export const listHub = (hub: string, on: boolean, name?: string) => changeSettings((r) => {
  const has = r.hubs.some((x) => hubOf(x)?.hub === hub);
  if (on) return has ? r : { ...r, hubs: [...r.hubs, { hub, ...(name ? { name } : {}) }] };
  return has ? { ...r, hubs: r.hubs.filter((x) => hubOf(x)?.hub !== hub) } : r;
});
/** An applet the person's AI made is answered (Pin, or Not now): written to the settings note by its id, so no device
 *  shows it as New again (shell/newApplets.ts). */
export async function answerNew(vault: string, noteId: string): Promise<void> {
  const rec = listVaults().find((v) => v.key === vault);
  if (!rec) throw new Error("That vault isn't on this device.");
  // its hub always written, so the answer names one vault on every device, however many of that name each holds
  const p: Place = { vault: rec.vault, hub: originOf(rec.issuer), applet: noteId };
  await changeSettings((r) => {
    const was = r.notNew ?? [];
    return was.some((x) => parsedAs(x, (y) => same(y, p))) ? r : { ...r, notNew: [...was, p].slice(-MAX_NOT_NEW) };
  });
}
/** Which bundle the person's devices open (Settings, a tap). */
export const setBundle = async (bundle: BundleChoice) => { await changeSettings((r) => ({ ...r, bundle })); try { localStorage.removeItem(SIMPLE_HERE_KEY); } catch { /* nothing kept */ } };
/** Vaults hidden from Vault's list (applet/vaultHidden.ts, T-625): kept in plain Parachute/Settings, no signing prompt. */
export const setHiddenVaults = (refs: readonly VaultRef[]) => changeSettings((r) => ({ ...r, hiddenVaults: sortPick(refs) }));
export const setStart = (p: Place | null) => changeChoices((r) => ({ ...r, start: p }));
export const samePlace = same;

/** A place names this applet of this device's (by id or path). */
const names = (p: Place, vault: string, noteId: string) => { const f = find(p); return !!f && f.vault === vault && f.noteId === noteId; };
/** How the note will name one of this device's applets (its vault's applets read first, if this session hasn't yet). */
async function appletPlace(vault: string, noteId: string): Promise<Place> {
  const rec = listVaults().find((v) => v.key === vault);
  if (rec && officialOf(noteId)) return placeFor(rec, noteId);
  if (rec && appletsNow(vault)?.state !== "ok") await refreshApplets(rec);
  const a = appletsNow(vault);
  const e = a?.state === "ok" ? a.found.entries.find((x) => x.noteId === noteId) : undefined;
  if (!rec || !e) throw new Error("That isn't an applet this vault has.");
  if (e.parent) throw new Error(`${e.manifest.name} is part of ${e.parent.name}, and opens from it.`);
  return placeFor(rec, stripExt(e.path));
}
/** Pin one of this device's applets (after the other pins), or unpin it however the note names it. One a key wrote (an
 *  AI's, shell/ownAi.ts, by the stamps alone) is answered too, wherever it was pinned or unpinned: unpinned later, it isn't New again. */
export async function pinApplet(vault: string, noteId: string, on: boolean): Promise<void> {
  // unpinning needs no read of that vault: what each place names comes from the copy kept when it can't be read
  if (!on) await changeChoices((r) => pinRaw(r, (x) => names(x, vault, noteId), null));
  else {
    const p = await appletPlace(vault, noteId);
    await changeChoices((r) => pinRaw(r, (x) => same(x, p) || names(x, vault, noteId), on ? p : null));
  }
  const read = appletsNow(vault), rec = listVaults().find((v) => v.key === vault);
  const made = read?.state === "ok" ? read.found.entries.find((e) => e.noteId === noteId)?.made : undefined;
  const answered = settingsNow().notNew ?? [];
  if (rec && madeByOwnAi(made, rec.clientId ?? null, userOf(rec.accessToken), null) && !answered.some((a) => a.applet === noteId && vaultFor(a)?.key === vault)) await answerNew(vault, noteId).catch(() => undefined);
}
/** Make it mine, and Go back (applet/mine.ts, shell/makeMine.ts): put `to` where the open bundle's bar has the first
 *  entry `match` names, and the home applet with it when the home is that one (`start`: what the home becomes then).
 *  Nothing on the bar matches: nothing on it changes. Says whether it did. */
export async function swapOnBar(match: (e: BarEntry) => boolean, to: BarEntry, start: (was: Place | null) => Place | null | undefined, add?: "first" | "last"): Promise<boolean> {
  let swapped = false;
  await changeChoices((r) => {
    const i = r.bar.findIndex((x) => { const e = barEntryOf(x); return !!e && match(e); });
    swapped = i >= 0;
    const now = start(placeOf(r.start));
    // nothing matched: `add` puts it on the bar anyway (Go back for a copy that was unpinned), unless it is there
    const there = r.bar.some((x) => JSON.stringify(barEntryOf(x)) === JSON.stringify(to));
    const bar = swapped ? r.bar.map((x, j) => (j === i ? to : x)) : add && !there ? (add === "first" ? [to, ...r.bar] : [...r.bar, to]) : r.bar;
    // the copy takes the original's place in its group too
    const was = swapped ? rawKey(r.bar[i]) : null;
    const groups = was === null ? r.groups : r.groups.map((g) => ({ ...g, places: g.places.map((p) => (groupKey(p) === was ? to : p)) }));
    return { bar, start: now === undefined ? r.start : now, groups };
  });
  return swapped;
}
/** Make one of this device's applets the home, or none. */
export async function startApplet(vault: string, noteId: string | null): Promise<void> {
  // the home applet is in a vault of the person's own: someone else's code never opens by itself (docs/design/EMBED.md)
  const rec = listVaults().find((v) => v.key === vault);
  if (noteId !== null && (!rec || !isMine(rec))) throw new Error("Only an applet in a vault of yours can open on start.");
  const p = noteId === null ? null : await appletPlace(vault, noteId);
  return changeChoices((r) => ({ ...r, start: p }));
}

export type Pin = Found & { place: Place };
/** Parachute's own applets the bar holds as places of the bundle's own (shipped there, Connect, or Vault as the home
 *  screen of a bundle whose look is "notes" and offers it): on the bar already, but not pins, so they
 *  offer no Pin. */
export function barOwnIds(entries: readonly (Pin | AppPlace)[], bundle: Pick<Bundle, "look" | "parachute" | "own">): string[] {
  return entries.flatMap((e) => ("href" in e ? [] : "shipped" in e ? [officialId(e.shipped)] : e.screen === "connect" ? []
    : homeFace(bundle).vault ? [officialId(SIMPLE_HOME)] : []));
}
/** How a place of the app's own is matched: Vault beside a home that is Vault is the home. */
const appKey = (e: AppPlace) => ("shipped" in e && e.shipped === SIMPLE_HOME && homeFace(openBundleNow()).vault ? "screen:home" : entryKey(e));
/** A place on the bar as this device keys it: an applet's by what it opens (its vault here and its note, however its
 *  place is written: by id or path, with or without its hub), one of the app's own by what it names. A group's places
 *  and the bar's are matched by this key (T-734). */
export const groupKey = (e: BarEntry): string => { if (isAppPlace(e)) return appKey(e); const f = find(e); return f ? `${f.vault}|${f.noteId}` : entryKey(e); };
/** An entry of a record's bar as written, keyed as groupKey keys it; null for one that doesn't parse. */
const rawKey = (x: unknown): string | null => { const e = barEntryOf(x); return e ? groupKey(e) : null; };
/** A place the bar draws, keyed as groupKey keys the place it was found for. */
export const itemKey = (e: Pin | AppPlace): string => ("href" in e ? `${e.vault}|${e.noteId}` : appKey(e));
/** Is this one of the bar's places drawn as a spot of its own? Not the home where the home is the list: Applets, held
 *  at the bar's edge, is it. */
const shownOnBar = (e: Pin | AppPlace) => !(!("href" in e) && "screen" in e && e.screen === "home" && openBundleNow().look !== "notes");

/** The places the bar can draw from a bar's entries, each once (null: an entry that doesn't parse), and where each
 *  was in them. */
function layout(bar: readonly (BarEntry | null)[]): { pins: Pin[]; entries: (Pin | AppPlace)[]; at: number[] } {
  // a pin of one retired since (T-582) that stands for a place the bar has already (Recorder's beside Capture's, Notes'
  // beside Vault as the home) is that place: shown once, and not counted as a pin
  const own = new Set(barOwnIds(bar.filter((e): e is AppPlace => !!e && isAppPlace(e)), openBundleNow()));
  const pins: Pin[] = [], entries: (Pin | AppPlace)[] = [], at: number[] = [];
  bar.forEach((p, i) => {
    if (!p) return;
    if (isAppPlace(p)) { if (!entries.some((e) => JSON.stringify(e) === JSON.stringify(p))) { entries.push(p); at.push(i); } return; }
    if (pins.length === MAX_PLACES) return;
    const f = find(p);
    if (f && officialNowOf(p.applet) && own.has(f.noteId)) return;
    // a sub-applet pinned by hand, or one that moved into another's folder since: it opens from its parent
    if (f?.sub) return;
    if (f && !pins.some((x) => x.vault === f.vault && x.noteId === f.noteId)) { pins.push({ ...f, place: p }); entries.push(pins[pins.length - 1]); at.push(i); }
  });
  return { pins, entries, at };
}
/** The bar as this device can show it, in the setup's order: the app's own places as written, and the pins it can find,
 *  each once; and the home applet, which is on the bar only when it is pinned (the setup's bar is the bar). `pins`: the
 *  applets alone. `spots`: what the bar draws, in order, its groups gathered (T-734; bundles.ts spotsOf). */
export function barNow(s: Settings = effective(settingsNow(), bundlesNow())): { start: Pin | null; pins: Pin[]; entries: (Pin | AppPlace)[]; spots: Spot<Pin | AppPlace>[] } {
  // a sub-applet is never the home (docs/SUB-APPLETS.md): one named before it moved into another's folder opens nothing
  const found = s.start ? find(s.start) : null;
  const start = found?.sub ? null : found;
  const { pins, entries } = layout(s.bar);
  const spots = spotsOf(entries.filter(shownOnBar), s.groups ?? [], itemKey, groupKey);
  return { start: start && s.start ? { ...start, place: s.start } : null, pins, entries, spots };
}

// ── bundles (shell/bundles.ts): the records, which one is open here, and the bar and home it gives ──

type Client = ReturnType<typeof clientFor>;
type Row = Awaited<ReturnType<Client["queryNotes"]>>[number];
/** A vault's setup records with their bodies, under each of their three names, newest first (shell/bundles.ts): a
 *  setup of the same id under a newer name wins (bundlesFrom keeps the first). `names`: which names the record has, so a
 *  change is written in place under them. A hub that doesn't know a name may refuse to be asked for it (a core before
 *  `parachute/setup` answers 422): it holds none, so that is an answer. A name that couldn't be asked (out of reach)
 *  fails the whole read: two of three would read as the person having no setup. */
async function bundleRows(c: Client): Promise<{ row: Row; body: unknown; names: SetupNames }[]> {
  const order: SetupNames[] = ["setup", "bundle", "app"];
  // a hub that refuses to be asked for a name it doesn't know holds no record of it: answered, with none
  const asked = await Promise.allSettled(order.map((n) => c.queryNotes({ tag: NAMES[n].tag, includeMetadata: true, limit: 50 }).catch((e: unknown) => { if (refusedName(e) || noneThere(e)) return [] as Row[]; throw e; })));
  const failed = asked.find((a): a is PromiseRejectedResult => a.status === "rejected");
  if (failed) throw failed.reason;
  const seen = new Set<string>();
  const rows: { row: Row; body: unknown; names: SetupNames }[] = [];
  asked.forEach((a, i) => {
    if (a.status !== "fulfilled") return;
    const n = order[i];
    for (const row of a.value) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      // its names are its own (its tag), not the query's: on schema 34 the two older names are one type, answered to both
      const tags = Array.isArray((row as { tags?: unknown }).tags) ? (row as { tags: unknown[] }).tags : [];
      const own = order.find((m) => tags.includes(NAMES[m].tag) && plain(row.metadata) && plain(row.metadata[NAMES[m].field])) ?? n;
      rows.push({ row, body: plain(row.metadata) ? row.metadata[NAMES[own].field] : undefined, names: own });
    }
  });
  return rows;
}
const atFolder = (path: string | null | undefined, id: unknown) => SETUP_FOLDERS.some((f) => stripExt(path ?? "") === `${f}${String(id)}`);
/** Two paths of one setup record: the same, or the same id under any of its three folders. */
export const sameRecord = (a: string | null | undefined, b: string) => {
  const tail = (x: string) => { const y = stripExt(x); const f = SETUP_FOLDERS.find((g) => y.startsWith(g)); return f ? `${SETUP_FOLDERS[0]}${y.slice(f.length)}` : y; };
  return tail(a ?? "") === tail(b);
};

/** The bundle records in the home vault, and for each that follows someone else's bundle (`live`), that one as it is in
 *  their vault now, when this device holds it. */
async function readBundleRecords(home: VaultRecord): Promise<RawBundle[]> {
  const out: RawBundle[] = [];
  for (const { row: r, body: raw } of await bundleRows(keptClientFor(home))) {
    const anywhere = fromV34(r) ? { anywhere: true as const } : {};
    const a = bundleRecordOf(raw, anywhere.anywhere ? null : r.path ?? null, r.id);
    // one made for a newer Parachute is kept as it is (never read here), so the list can say to update
    if (!a) { if (newerBundle(raw) && plain(raw) && (anywhere.anywhere || atFolder(r.path, raw.id))) out.push({ app: raw, path: r.path ?? null, noteId: r.id, ...anywhere }); continue; }
    if (!a.live) { out.push({ app: raw, path: r.path ?? null, noteId: r.id, ...anywhere }); continue; }
    const there = listVaults().find((v) => originOf(v.issuer) === a.live!.hub && v.vault === a.live!.vault);
    if (!there) { out.push({ app: raw, path: r.path ?? null, noteId: r.id, ...anywhere }); continue; }
    try {
      // a slow Parachute of theirs never holds up the start: past a few seconds, the copy kept from before
      let timer: ReturnType<typeof setTimeout> | undefined;
      const listed = await Promise.race([bundleRows(keptClientFor(there)), new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("slow")), 3000); })]).finally(() => clearTimeout(timer));
      // their record may have moved to the newer folder (or not yet): the same id in either is the same record
      const theirs = listed.find((x) => sameRecord(x.row.path, a.live!.path));
      // its places mean their hub when they name none
      // their record, under the person's own id and name, and never less careful than the person's own (bundles.ts followed)
      out.push(theirs && plain(theirs.body) ? { app: followed(a, raw, theirs.body), path: r.path ?? null, noteId: r.id, hubOf: a.live.hub, ...anywhere } : { app: raw, path: r.path ?? null, noteId: r.id, ...anywhere });
    } catch {
      const was = keptNow()?.vault === home.key ? keptNow()?.apps?.find((x) => x.noteId === r.id && x.hubOf) : undefined;
      out.push(was ?? { app: raw, path: r.path ?? null, noteId: r.id, ...anywhere });
    }
  }
  return out;
}
/** The person's own bundle records in a vault that isn't the home (Settings → Your setup offers them: choosing one makes
 *  that vault the home). Read as the home's are, but for following someone else's: a followed one is listed as written. */
export async function bundlesIn(rec: VaultRecord): Promise<Bundle[]> {
  const shipped = new Set(defaultBundles().map((d) => d.id));
  // each id once: the newer record first, as the home's are read (bundlesFrom)
  const all = (await bundleRows(keptClientFor(rec))).map(({ row, body }) => bundleRecordOf(body, fromV34(row) ? null : row.path ?? null, row.id)).filter((b): b is Bundle => !!b && !shipped.has(b.id));
  return all.filter((b, i) => all.findIndex((x) => x.id === b.id) === i);
}
/** Open a bundle kept in another of the person's vaults: it is read there first, then that vault becomes the home and
 *  the bundle opens as chooseBundle opens one. If it can't be read there or the choice can't be saved, the home and
 *  this device's choice go back to what they were, and the error says why. */
export async function chooseBundleIn(rec: VaultRecord, id: string): Promise<void> {
  if (!(await bundlesIn(rec)).some((b) => b.id === id)) throw new Error("That setup couldn't be read there just now.");
  const before = homeVault()?.key ?? null;
  let chosen: Record<string, unknown> = {};
  try { chosen = JSON.parse(localStorage.getItem(DEVICE_BUNDLE_KEY) ?? "{}") as Record<string, unknown>; } catch { /* none */ }
  setHome(rec.key);
  try {
    // (it reads the settings again once written)
    await chooseBundle(id);
  } catch (e) {
    try { localStorage.setItem(DEVICE_BUNDLE_KEY, JSON.stringify(chosen)); } catch { /* this session */ }
    if (before) setHome(before);
    void readSettings();
    throw e;
  }
}
const parseBundles = (raw: readonly RawBundle[]): Bundle[] => bundlesFrom(raw.map((r) => { const a = bundleRecordOf(r.app, r.anywhere ? null : r.path, r.noteId); return a && r.hubOf ? { ...a, hubOf: r.hubOf } : a; }).filter((a): a is Bundle => !!a));

/** The person's bundles: the built-ins and their records, as last read. */
export function bundlesNow(): Bundle[] {
  const k = keptNow(), home = homeVault();
  return parseBundles(k && home && k.vault === home.key ? k.apps ?? [] : []);
}
const DEVICE_BUNDLE_KEY = "parachute.app.open.v1";
/** Which bundle this device opens (its own choice, per home vault), or null to follow the settings note. */
export function deviceBundle(): string | null {
  try { const v = JSON.parse(localStorage.getItem(DEVICE_BUNDLE_KEY) ?? "{}") as Record<string, unknown>; const home = homeVault(); const x = home ? v[home.key] : null; return typeof x === "string" ? x : null; } catch { return null; }
}
/** Open this bundle here (Settings → Your setup), and make it the one a new device opens. */
export async function chooseBundle(id: string): Promise<void> {
  if (newPersonView()) throw new Error(NEW_PERSON_WRITES);
  const home = homeVault();
  if (!home) throw new Error("There's no main vault yet.");
  try { const v = JSON.parse(localStorage.getItem(DEVICE_BUNDLE_KEY) ?? "{}") as Record<string, unknown>; localStorage.setItem(DEVICE_BUNDLE_KEY, JSON.stringify({ ...v, [home.key]: id })); } catch { /* this session */ }
  bump({});
  await setBundle(id);
}
/** The bundle open on this device now. */
export const openBundleNow = (): Bundle => (newPersonView() ? startingBundle() : openBundle(bundlesNow(), deviceBundle(), settingsNow().bundle));
/** The bundle this device (or the settings note) chose, when its record didn't load (malformed, gone, or never read and no
 *  copy kept): the app then opens the next bundle it can (Everything at the end), and the list says so, with Settings. A
 *  broken record never locks the person out. null while the settings are first read, and when the chosen bundle is open. */
export function bundleMissing(): string | null {
  if (newPersonView() || (!settingsReadNow() && state.read !== "unreachable")) return null;
  const chosen = deviceBundle() ?? settingsNow().bundle;
  return chosen && chosen !== openBundleNow().id && !oldChoiceOver(bundlesNow(), chosen) ? chosen : null;
}

/** When the bundle that didn't load was made for a newer Parachute (bundles.ts newerBundle): its name, for "Update Parachute to
 *  use …". null otherwise. */
export function bundleNewer(chosen: string | null = bundleMissing()): string | null {
  const home = homeVault(), k = keptNow();
  if (!chosen || !home || k?.vault !== home.key) return null;
  const raw = (k.apps ?? []).find((r) => plain(r.app) && r.app.id === chosen && newerBundle(r.app) && (r.anywhere || atFolder(r.path, chosen)))?.app;
  if (!plain(raw)) return null;
  return typeof raw.name === "string" && raw.name.length > 0 && raw.name.length <= 60 && !/[\u0000-\u001f]/.test(raw.name) ? raw.name : chosen;
}

/** The bar and home as the open bundle gives them: its own; when its record says none, a default's start of a bar and
 *  then the settings note's pins and home (read until 2026-12-20, when every record holds its own). */
export function effective(s: Settings, apps: readonly Bundle[]): Settings {
  const fresh = newPersonView();
  const app = fresh ? startingBundle() : openBundle(apps, deviceBundle(), s.bundle);
  // a bundle someone else offers: a place that names no hub is on theirs
  const at = (p: Place): Place => (app.hubOf && !p.hub ? { ...p, hub: app.hubOf } : p);
  // the bundle's own places mean its hub; the settings note's pins are the person's, as written
  // (a bar written when Simplified's home was Notes names Vault beside the home: one place now, the home)
  // (so does one that names Vault and no home: the bar adds the home, which is Vault)
  const same = homeFace(app).vault;
  const twice = (e: BarEntry) => same && isAppPlace(e) && "shipped" in e && e.shipped === SIMPLE_HOME;
  const bar = app.bar ?? app.base;
  // (where the bar names the home too, Vault beside it goes; where it doesn't, Vault's place on the bar is the home's)
  const named = bar.some((e) => isAppPlace(e) && "screen" in e && e.screen === "home");
  const first = bar.find(twice);
  const own = bar.flatMap((e): BarEntry[] => (!twice(e) ? [e] : !named && e === first ? [{ screen: "home" }] : [])).map((e) => (isAppPlace(e) ? e : at(e)));
  // its groups' places mean what its bar's places mean (a group never names the settings note's pins by another hub)
  const groups = app.groups.map((g) => ({ ...g, places: g.places.map((e) => (isAppPlace(e) ? e : at(e))) }));
  // what a new person sees: the starting layout's own places alone, no pins and no home applet of the person's
  if (fresh) return { ...s, bar: own, start: null, groups };
  return { ...s, bar: app.bar ? own : [...own, ...s.bar], start: app.start === undefined ? s.start : app.start && at(app.start), groups };
}

/** The app's own wording of a setup's body (setupBody, or what builds before wrote), the app's to keep current; any other
 *  words there are the person's or their AI's, and are kept. */
const APP_BODY = /^# Your setup\n\nThis is how Parachute is arranged for you\. You or your AI can change it here; nothing in this note runs code\.\n\n(?:It is called [^\n]*\.\n\n)?- On your bar: [^\n]*\n- Opens on: [^\n]*\n- Look: [^\n]*\n- Applet settings: [^\n]*\n?$/;
const appWrote = (raw: string) => { const content = raw.replace(/\r\n/g, "\n").trimEnd() + "\n"; return content.trim() === "" || APP_BODY.test(content) || content === NO_BODY || /^(?:The [^\n]* bundle: where its applets come from, its bar and its home\. See docs\/NAVIGATION\.md\.|an app|a bundle)\s*$/.test(content); };
const NO_BODY = "# Your setup\n\nHow Parachute is arranged for you. See docs/NAVIGATION.md.\n";
/** The applet settings records in the main vault (`Parachute/Settings/<Name>`), by name: listed on Your setup and in
 *  the setup record's body. */
export async function appletSettingsIn(home: VaultRecord): Promise<{ name: string; path: string; id: string }[]> {
  const rows = await keptClientFor(home).queryNotes({ pathPrefix: "Parachute/Settings/", limit: 100 });
  const out = rows.flatMap((r) => { const path = stripExt((r as { path?: string }).path ?? ""); const name = path.slice("Parachute/Settings/".length); return name && !name.includes("/") && path.startsWith("Parachute/Settings/") ? [{ name, path, id: r.id }] : []; });
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
/** The setup record's body (T-734): what it does, in plain markdown a person and their AI can read, linking the look
 *  and each applet's settings. Nothing in it is read back: the fields are the setup. */
export function setupBody(b: Bundle, settingsNames: readonly string[], pins: readonly BarEntry[] = [], nameOf: (p: Place) => string | null = (p) => find(p)?.name ?? null): string {
  const opens = b.start ? nameOf(b.start) ?? stripExt(b.start.applet.split("/").pop() ?? b.start.applet) : homeFace(b).name;
  const look = b.theme ? "this setup's own, over yours in [[Parachute/Theme]]" : "yours, in [[Parachute/Theme]]";
  const lines = [
    `- On your bar: ${barNames(b, pins, nameOf).join(", ")}`,
    `- Opens on: ${opens}`,
    `- Look: ${look}`,
    `- Applet settings: ${settingsNames.length ? settingsNames.map((n) => `[[Parachute/Settings/${n}]]`).join(", ") : "none yet"}`,
  ];
  const called = b.id === "start" ? "" : `It is called ${b.name}.\n\n`;
  return `# Your setup\n\nThis is how Parachute is arranged for you. You or your AI can change it here; nothing in this note runs code.\n\n${called}${lines.join("\n")}\n`;
}
/** A name this hub answers it holds none of, or that this sign-in may not read: none there for this device (404, 403).
 *  Out of reach (the network, a 5xx) is no answer. */
const noneThere = (e: unknown) => { const x = e as { status?: unknown; name?: unknown; message?: unknown } | null; return x?.status === 403 || x?.status === 404 || x?.name === "VaultNotFoundError" || x?.name === "VaultPermissionError" || /failed \((?:403|404)\)|→ 404/.test(String(x?.message ?? e)); };
/** A hub that refused a name it doesn't know (a core from before `parachute/setup`): 400 or 422, or its teaching error. */
const refusedName = (e: unknown) => /failed \((?:400|422)\)|reserved_namespace|old_platform_name|tag_kind/.test(String((e as { message?: unknown })?.message ?? e));

/** Change the open setup's record: read it now, change only what `change` touches, and write it back with
 *  if_updated_at; made from a default the first time. A record is changed in place, under the names it has
 *  (`Parachute/Bundles/<id>` with `fields.bundle`, `Parachute/Apps/<id>` with `fields.app`): never moved, so no device
 *  sees two records of one setup, and the builds that read only the older names still read it. A new record takes the
 *  newest names (`Parachute/Setups/<id>`, `parachute-setup`, `fields.setup`); on a hub that refuses them (a core from
 *  before it declared `parachute/setup`) it is written as the build before wrote it (`Parachute/Bundles/<id>`). */
async function changeBundle(change: (was: Record<string, unknown>) => Record<string, unknown>, home: VaultRecord | null = homeVault(), again = true): Promise<void> {
  if (!home) throw new Error("There's no main vault yet.");
  const app = openBundleNow();
  const c = clientFor(home);
  const rows = await bundleRows(c);
  // the record this device read, else the one of its id there now (the one read may since be gone, deleted on another
  // device and written again, or by itself here): a change goes to the record that is there, or makes one
  // (of its id: at a setup folder, or, on schema 34, a typed record in any folder, as the read finds it)
  const read = app.noteId ? rows.find((r) => r.row.id === app.noteId) : undefined;
  const ofId = (r: { row: Row; body: unknown }) => atFolder(r.row.path, app.id) || (fromV34(r.row) && plain(r.body) && (r.body.id ?? r.body.slug) === app.id);
  const found = read ?? rows.find(ofId) ?? null;
  // one made for a newer Parachute is that build's to change, never merged into here
  if (found && newerBundle(found.body)) throw new Error(`Update Parachute to change ${app.name}.`);
  // a default's record says only what changes, and its name (a build from before 11-20 reads no record without one):
  // the rest stays the default's (shell/bundles.ts). A record read here and gone since is written again from the setup
  // on screen, all of it, so its sources and look aren't lost
  const body = change(found && plain(found.body) ? found.body : app.noteId ? recordOf(app) : { contract: 1, id: app.id, name: app.name });
  // its body says what it does in plain words (the person's or their AI's own words there are kept)
  const parsed = bundleRecordOf(body, null, "body");
  const names = await appletSettingsIn(home).then((l) => l.map((x) => x.name), () => [] as string[]);
  const content = parsed ? setupBody(parsed, names, settingsNow().bar) : NO_BODY;
  if (found) {
    const n = found.row, updatedAt = (n as { updatedAt?: string }).updatedAt;
    // its body as it is (a list leaves bodies out): rewritten only while it is the app's own wording
    const listed = (n as { content?: unknown }).content;
    const text = typeof listed === "string" ? listed : await c.getNote(n.id).then((x) => (typeof x?.content === "string" ? x.content : null), () => null);
    const keep = text !== null && appWrote(text) ? { content } : {};
    await c.updateNote(n.id, { ...keep, metadata: { ...(n.metadata ?? {}), [NAMES[found.names].field]: body }, ...(updatedAt ? { if_updated_at: updatedAt } : {}) } as Parameters<typeof c.updateNote>[1]);
    return;
  }
  const make = (n: SetupNames) => c.createNote({ path: `${NAMES[n].folder}${app.id}`, content, tags: [NAMES[n].tag], metadata: { [NAMES[n].field]: body } } as Parameters<typeof c.createNote>[0]);
  try {
    try { await make("setup"); }
    catch (e) { if (!refusedName(e)) throw e; await make("bundle"); }
  } catch (e) {
    // written meanwhile (this device's own first write, materializeSetup, or another device's): the change goes to that
    // record instead, once
    if (again && targetExists(e)) return changeBundle(change, home, false);
    throw e;
  }
}
/** A create refused because the path's record is there already: core answers 409 (UNIQUE_CONFLICT on the slug), which
 *  the client throws as a conflict (a create sends no if_updated_at, so a 409 there means only this). */
const targetExists = (e: unknown) => {
  const x = e as { name?: string; status?: unknown; message?: unknown } | null;
  return x?.status === 409 || x?.name === "VaultConflictError" || x?.name === "VaultTargetExistsError" || /already exists|failed \(409\)/.test(String(x?.message ?? e));
};

/** A group's applet that its vault, read in full on this device now, no longer has (not one of Parachute's own, which
 *  the setup may offer again; not one that can't be read just now, nor one a read left out without saying which). */
const goneApplet = (e: BarEntry): boolean => {
  if (isAppPlace(e) || officialOf(e.applet) || officialNowOf(e.applet)) return false;
  const r = vaultFor(e), a = r ? appletsNow(r.key) : undefined;
  if (a?.state !== "ok" || a.found.skipped > 0) return false;
  const named = (x: { noteId: string; path: string }) => x.noteId === e.applet || stripExt(x.path) === stripExt(e.applet);
  return !a.found.entries.some(named) && !a.found.unreadable.some(named);
};
/** A change to the bar or the home: to the open bundle's record, made the first time from what the person has now (a
 *  default's start of a bar, then the settings note's pins and home). The settings note's own are left as they were. */
async function changeChoices(f: (raw: Raw) => Raw, again = true): Promise<void> {
  if (newPersonView()) throw new Error(NEW_PERSON_WRITES);
  if (openBundleNow().live) throw new Error(`${openBundleNow().name} is offered by someone else: its bar is theirs.`);
  const e = effective(settingsNow(), bundlesNow());
  await changeBundle((was) => {
    const r = f({ bar: Array.isArray(was.bar) ? was.bar : e.bar, start: was.start === undefined ? e.start : was.start, groups: groupsOf(was.groups) });
    // groups hold applets across all vaults (including unpinned ones, T-777); on the bar, each group's pinned members
    // are kept together after its first (bundles.ts adjacent)
    // (an applet gone from a vault this device has read leaves its groups: nothing would show it, and it held a place)
    const groups = r.groups.map((g) => ({ ...g, places: g.places.filter((p) => !goneApplet(p)) })).filter((g) => g.places.length > 0);
    const bar = groups.length ? adjacent(r.bar, groups, rawKey, groupKey) : r.bar;
    const onBar = new Set(bar.map(rawKey));
    const { groups: _was, ...rest } = was;
    return withGroupsNeed({ ...rest, bar, start: r.start ?? null, ...(groups.length ? { groups } : {}) }, groups, (p) => onBar.has(groupKey(p)));
  }, homeVault(), again);
  await readSettings();
}
/** The homes whose setup this session has tried to write already (once each: a hub that refuses it isn't asked again
 *  on every read). */
const materialized = new Set<string>();
/** Write the person's setup record as soon as their main vault can take it (T-734), so they and their AI see how
 *  Parachute is arranged for them, in their vault: only when the main vault is theirs, this device may write it
 *  without asking (never the write-ask sheet), this device isn't showing what a new person sees, the open setup isn't
 *  someone else's, and the vault holds no setup record under any of its names. Asked again just before it writes,
 *  since another device may have written it meanwhile; one written there first is left as it is. Best-effort: it never
 *  throws into the start. */
export async function materializeSetup(home: VaultRecord): Promise<boolean> {
  if (materialized.has(home.key) || newPersonView() || !isMine(home) || !canWrite(home.key)) return false;
  const app = openBundleNow();
  if (app.live || app.noteId !== null) return false;
  materialized.add(home.key);
  const rows = await bundleRows(clientFor(home));
  if (rows.length || homeVault()?.key !== home.key || newPersonView()) return false;
  try {
    // only what isn't the default's: a later default (a place more on the starting layout's bar) still reaches the
    // person. The settings note's pins and home, read until 2026-12-20, go into it, so they outlast that (with them the
    // default's own places of now: a record's bar is the whole bar, as a first pin made it before T-734).
    await changeBundle((was) => {
      const s = settingsNow(), open = openBundleNow();
      return { ...was, ...(!open.bar && s.bar.length ? { bar: effective(s, bundlesNow()).bar } : {}), ...(open.start === undefined && s.start ? { start: s.start } : {}) };
    }, home, false);
    await readSettings();
  }
  catch (e) {
    // (written meanwhile by another device: theirs stands, and is read)
    if (targetExists(e)) { void readSettings(); return false; }
    throw e;
  }
  return true;
}
/** For tests: this session's tries forgotten. */
export const forgetMaterialized = () => materialized.clear();

/** Where the open setup's record is in the main vault (its path, as Settings → Your setup says it), or null while
 *  there is none (the starting layout before its record is written). */
export function openSetupPath(): string | null {
  const b = openBundleNow(), k = keptNow();
  if (!b.noteId || !k) return null;
  const r = k.apps?.find((a) => a.noteId === b.noteId);
  return r?.path ? stripExt(r.path) : null;
}

/** The open bundle's security levels, written to its record (made from the built-in the first time) so every device
 *  that opens it follows (shell/levels.ts): only `security` changes. A lowering is signed first (`signLowering`);
 *  without that signature this write only ever raises another device. */
export async function changeSecurity(levels: Levels): Promise<void> {
  if (newPersonView()) throw new Error(NEW_PERSON_WRITES);
  const app = openBundleNow();
  if (app.live) throw new Error(`${app.name} is offered by someone else: its levels are theirs, and yours can only be stricter.`);
  await changeBundle((was) => ({ ...was, security: { approvals: levels.approvals, code: levels.code, join: levels.join, idle: levels.idle } }));
  await readSettings();
}


// what `find` answers changes with the applets read and the vaults held: followed from the first subscriber on (not at
// load: the applet list imports this module's readers back)
let following = false;
export function subscribeSettings(f: () => void): () => void {
  if (!following) { following = true; subscribeApplets(() => bump()); subscribeVaults(() => bump()); }
  listeners.add(f);
  return () => { listeners.delete(f); };
}
export function useSettings() {
  useSyncExternalStore(subscribeSettings, () => `${state.rev}:${homeVault()?.key ?? ""}`);
  return { settings: settingsNow(), bar: barNow(), read: state.read, why: state.read === "unreachable" ? state.why : undefined, bundle: openBundleNow(), bundles: bundlesNow() };
}
