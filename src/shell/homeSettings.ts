// The bar and the home: the person's choices, one note in their home vault (docs/NAVIGATION.md). Like the frame record
// (frameSource.ts), it lives on the person's side, so their agent can change it by writing that note, and the app keeps
// the last copy it read for when the vault can't be reached.
//
//   the note      `Parachute/Settings` in the home vault, tagged `parachute-settings`. Its metadata `parachute`:
//                   bar:   [{vault, hub?, applet}]   the pinned places, in order
//                   start: {vault, hub?, applet} | null   the home applet: it opens on start, first on the bar
//                   hubs:  [{hub, name?}]   the person's Parachutes (docs/design/ONE-SIGN-IN.md): shown, never signed
//                          in to by themselves
//                   bundle: <id>   which bundle this person's devices open (shell/bundles.ts): a bundle record's id.
//                          Absent: Parachute's own starting layout (`start`: Vault, then Applets and Settings). Nothing
//                          writes it at a sign-in (until 11-30 a new person's first sign-in on Cloud wrote "simple";
//                          "simple" and "everything" are still read until 2027-01-31, bundles.ts OLD_UNTIL).
//                          Until 2026-12-20 it is written under its older name `app` too, which builds from before
//                          11-20 read, and `app` is read first: only such a build changes one name alone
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
import { isMine } from "../vault/whose";
import { homeVault, setHome } from "./frameSource";
import { parseHub } from "../vault/parachute";
import { normalUrl } from "../applet/services";
import { parsePick, sortPick, type VaultRef } from "../applet/vaultPick";
import { madeByOwnAi } from "./ownAi";
import { userOf } from "../services/signals";
import type { Levels } from "./levels";
import { ANY_HUB, barEntryOf, recordOf, BUNDLE_TAG, bundleOf as bundleRecordOf, bundlesFrom, defaultBundles, followed, homeFace, isAppPlace, newerBundle, offersOwn, oldChoiceOver, openBundle, startingBundle, BUNDLE_FOLDER, type AppPlace, type BarEntry, OLD_BUNDLE_FOLDER, OLD_BUNDLE_TAG, type Bundle } from "./bundles";
import { fromV34 } from "../vault/builtins";

export const SETTINGS_TAG = "parachute-settings";
export const SETTINGS_PATH = "Parachute/Settings";
export const SETTINGS_KEY = "parachute.homesettings.v1";
export const MAX_PLACES = 12;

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
export type Settings = { bar: BarEntry[]; start: Place | null; hubs: HubEntry[]; services: ServiceEntry[]; bundle: BundleChoice | null; notNew?: Place[]; hiddenVaults?: VaultRef[] };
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
  return { bar: dedupe(bar), start: placeOf(p.start), hubs, services, bundle: choiceOf(p.app) ?? choiceOf(p.bundle), notNew, ...(hiddenVaults !== null ? { hiddenVaults } : {}) };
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
  for (const p of [...applets(s.bar), ...(s.start ? [s.start] : [])]) { const r = vaultFor(p); if (r && appletsNow(r.key)?.state !== "ok") recs.set(r.key, r); }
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
export function forgetVaultSettings(vault: string) { if (keptNow()?.vault === vault) { try { storage()?.removeItem(SETTINGS_KEY); } catch { /* nothing kept */ } bump(); } }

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
const SETTINGS_READS = /[?&]tag=(?:parachute-settings|parachute-bundle|parachute-app|applet)(?:&|$)/;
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
    const apps = await readBundleRecords(home).catch(() => keptNow()?.vault === home.key ? keptNow()?.apps ?? [] : []);
    if (mine !== generation || homeVault()?.key !== home.key) return;
    await readPlaces(effective(settings, parseBundles(apps)));
    if (mine !== generation || homeVault()?.key !== home.key) return;
    // what each place names now; a place in a vault whose applets couldn't be read keeps what it named before
    const was = keptNow();
    const before = was?.vault === home.key ? was.found : {};
    const found: Record<string, Found> = {};
    const eff = effective(settings, parseBundles(apps));
    for (const p of [...applets(settings.bar), ...(settings.start ? [settings.start] : []), ...applets(eff.bar), ...(eff.start ? [eff.start] : [])]) {
      const rec = vaultFor(p);
      const f = rec && appletsNow(rec.key)?.state === "ok" ? findLive(p) : before[keyOf(p)];
      if (f) found[keyOf(p)] = f;
    }
    keepNow({ vault: home.key, settings, noteId: n?.id ?? null, updatedAt: (n as { updatedAt?: string } | null)?.updatedAt ?? null, found, apps });
    readThisSession = home.key;
    bump({ read: "read" });
  } catch (e) {
    if (mine !== generation) return;
    readThisSession = null;
    bump({ read: "unreachable", why: failureNow(home, e) });
  }
}

/** The bar and home as written (the open bundle's record's), entries this app doesn't read included: a change keeps them. */
type Raw = { bar: unknown[]; start: unknown };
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
  // the choice of bundle is written under its new name and, until 2026-12-20, its older one, which the builds before
  // 11-20 read (a new device of the person's may run one)
  // (the settings note made for a person this device started on `simple` before 11-30 says so, as it would have then)
  if (!n && !next.bundle && simpleHere()) next.bundle = "simple";
  const parachute = { ...was, ...(next.hubs.length || Array.isArray(was.hubs) ? { hubs: next.hubs } : {}), ...(next.bundle ? { bundle: next.bundle, app: next.bundle } : {}),
    ...(next.notNew ? { notNew: next.notNew } : {}), ...(next.hiddenVaults !== undefined ? { hiddenVaults: next.hiddenVaults } : {}) };
  if (n) {
    const updatedAt = (n as { updatedAt?: string }).updatedAt;
    await c.updateNote(n.id, { metadata: { ...(n.metadata ?? {}), parachute }, ...(updatedAt ? { if_updated_at: updatedAt } : {}) } as Parameters<typeof c.updateNote>[1]);
  } else {
    await c.createNote({ path: SETTINGS_PATH, content: "The Parachutes of the Parachute app and the bundle a new device opens. See docs/NAVIGATION.md.", tags: [SETTINGS_TAG], metadata: { parachute } } as Parameters<typeof c.createNote>[0]);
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
/** The raw entries the bar shows, as barNow picks them: found here, the first name of each applet. */
function shownIndices(r: Raw): number[] {
  const seen = new Set<string>();
  const out: number[] = [];
  r.bar.forEach((x, i) => { const p = placeOf(x), f = p ? find(p) : null; if (f && out.length < MAX_PLACES && !seen.has(`${f.vault}|${f.noteId}`)) { seen.add(`${f.vault}|${f.noteId}`); out.push(i); } });
  return out;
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
    bar: app.bar && app.bar.map((e) => (isAppPlace(e) ? e : at(e))), start: app.start ? at(app.start) : app.start, opens: app.opens.map(at) };
  await changeBundle(() => recordOf(own));
  await readSettings();
}
/** Swap a place with its neighbour on the bar as shown, left or right (entries the bar doesn't show don't count). */
export const move = (p: Place, by: -1 | 1) => changeChoices((r) => {
  const shown = shownIndices(r);
  const k = shown.findIndex((i) => parsedAs(r.bar[i], (y) => same(y, p)));
  if (k < 0 || k + by < 0 || k + by >= shown.length) return r;
  const i = shown[k], j = shown[k + by];
  const bar = [...r.bar];
  [bar[i], bar[j]] = [bar[j], bar[i]];
  return { ...r, bar };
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
    return { bar, start: now === undefined ? r.start : now };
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
/** The bar as this device can show it, in the bundle's order: the app's own places as written, and the pins it can find,
 *  each once; and the home applet, which is on the bar only when it is pinned (the bundle's bar is the bar). `pins`: the
 *  applets alone. */
export function barNow(s: Settings = effective(settingsNow(), bundlesNow())): { start: Pin | null; pins: Pin[]; entries: (Pin | AppPlace)[] } {
  // a sub-applet is never the home (docs/SUB-APPLETS.md): one named before it moved into another's folder opens nothing
  const found = s.start ? find(s.start) : null;
  const start = found?.sub ? null : found;
  // a pin of one retired since (T-582) that stands for a place the bar has already (Recorder's beside Capture's, Notes'
  // beside Vault as the home) is that place: shown once, and not counted as a pin
  const own = new Set(barOwnIds(s.bar.filter(isAppPlace), openBundleNow()));
  const pins: Pin[] = [], entries: (Pin | AppPlace)[] = [];
  for (const p of s.bar) {
    if (isAppPlace(p)) { if (!entries.some((e) => JSON.stringify(e) === JSON.stringify(p))) entries.push(p); continue; }
    if (pins.length === MAX_PLACES) continue;
    const f = find(p);
    if (f && officialNowOf(p.applet) && own.has(f.noteId)) continue;
    // a sub-applet pinned by hand, or one that moved into another's folder since: it opens from its parent
    if (f?.sub) continue;
    if (f && !pins.some((x) => x.vault === f.vault && x.noteId === f.noteId)) { pins.push({ ...f, place: p }); entries.push(pins[pins.length - 1]); }
  }
  return { start: start && s.start ? { ...start, place: s.start } : null, pins, entries };
}

// ── bundles (shell/bundles.ts): the records, which one is open here, and the bar and home it gives ──

type Client = ReturnType<typeof clientFor>;
type Row = Awaited<ReturnType<Client["queryNotes"]>>[number];
/** A vault's bundle records with their bodies: the ones under `parachute-bundle` first, then the older ones under
 *  `parachute-app` (read for one release, until 2026-12-20), so a bundle of the same id wins (bundlesFrom keeps the
 *  first). `old`: the record still has its older tag, path and field. */
async function bundleRows(c: Client): Promise<{ row: Row; body: unknown; old: boolean }[]> {
  const [rows, olds] = await Promise.all([c.queryNotes({ tag: BUNDLE_TAG, includeMetadata: true, limit: 50 }), c.queryNotes({ tag: OLD_BUNDLE_TAG, includeMetadata: true, limit: 50 })]);
  const seen = new Set(rows.map((r) => r.id));
  return [...rows.map((row) => ({ row, body: plain(row.metadata) ? row.metadata.bundle : undefined, old: false })),
    ...olds.filter((r) => !seen.has(r.id)).map((row) => ({ row, body: plain(row.metadata) ? row.metadata.app : undefined, old: true }))];
}
const atFolder = (path: string | null | undefined, id: unknown) => [BUNDLE_FOLDER, OLD_BUNDLE_FOLDER].some((f) => stripExt(path ?? "") === `${f}${String(id)}`);
/** Two paths of one bundle record: the same, or the same id under the newer and the older folder. */
export const sameRecord = (a: string | null | undefined, b: string) => {
  const tail = (x: string) => { const y = stripExt(x); const f = [BUNDLE_FOLDER, OLD_BUNDLE_FOLDER].find((g) => y.startsWith(g)); return f ? `${BUNDLE_FOLDER}${y.slice(f.length)}` : y; };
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
/** The person's own bundle records in a vault that isn't the home (Settings → Your bundle offers them: choosing one makes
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
  if (!(await bundlesIn(rec)).some((b) => b.id === id)) throw new Error("That bundle couldn't be read there just now.");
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
/** Open this bundle here (Settings → Your bundle), and make it the one a new device opens. */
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
  // what a new person sees: the starting layout's own places alone, no pins and no home applet of the person's
  if (fresh) return { ...s, bar: own, start: null };
  return { ...s, bar: app.bar ? own : [...own, ...s.bar], start: app.start === undefined ? s.start : app.start && at(app.start) };
}

/** Change the open bundle's record: read it now, change only what `change` touches, and write it back with
 *  if_updated_at; made from a default the first time. An older record (`Parachute/Apps/<id>`, `parachute-app`,
 *  `fields.app`) is written as it is, under its older names: the builds before 11-20 read only those, and one of the
 *  person's devices may still run one. A new record takes the names the vault already uses: the older ones until a
 *  record under the newer is there (scripts/migrate-bundles.ts moves them all once no device runs such a build). */
async function changeBundle(change: (was: Record<string, unknown>) => Record<string, unknown>): Promise<void> {
  const home = homeVault();
  if (!home) throw new Error("There's no main vault yet.");
  const app = openBundleNow();
  const c = clientFor(home);
  const rows = await bundleRows(c);
  const found = rows.find((r) => (app.noteId ? r.row.id === app.noteId : atFolder(r.row.path, app.id))) ?? null;
  if (app.noteId && !found) throw new Error("The bundle's record is gone; read it again.");
  // a default's record says only what changes, and its name (a build from before 11-20 reads no record without one):
  // the rest stays the default's (shell/bundles.ts)
  const body = change(found && plain(found.body) ? found.body : { contract: 1, id: app.id, name: app.name });
  const content = `The ${app.name} bundle: where its applets come from, its bar and its home. See docs/NAVIGATION.md.`;
  if (found) {
    const n = found.row, updatedAt = (n as { updatedAt?: string }).updatedAt;
    await c.updateNote(n.id, { metadata: { ...(n.metadata ?? {}), [found.old ? "app" : "bundle"]: body }, ...(updatedAt ? { if_updated_at: updatedAt } : {}) } as Parameters<typeof c.updateNote>[1]);
  } else {
    const newer = rows.some((r) => !r.old);
    await c.createNote({ path: `${newer ? BUNDLE_FOLDER : OLD_BUNDLE_FOLDER}${app.id}`, content, tags: [newer ? BUNDLE_TAG : OLD_BUNDLE_TAG], metadata: { [newer ? "bundle" : "app"]: body } } as Parameters<typeof c.createNote>[0]);
  }
}

/** A change to the bar or the home: to the open bundle's record, made the first time from what the person has now (a
 *  default's start of a bar, then the settings note's pins and home). The settings note's own are left as they were. */
async function changeChoices(f: (raw: Raw) => Raw): Promise<void> {
  if (newPersonView()) throw new Error(NEW_PERSON_WRITES);
  if (openBundleNow().live) throw new Error(`${openBundleNow().name} is offered by someone else: its bar is theirs.`);
  const e = effective(settingsNow(), bundlesNow());
  await changeBundle((was) => {
    const r = f({ bar: Array.isArray(was.bar) ? was.bar : e.bar, start: was.start === undefined ? e.start : was.start });
    return { ...was, bar: r.bar, start: r.start ?? null };
  });
  await readSettings();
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
