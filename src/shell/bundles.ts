// A setup (called a bundle until T-734, 12-14; an "app" record before 11-20) is a record (docs/design/APP-RECORD.md):
// `Parachute/Setups/<id>` in the person's main vault, typed `parachute/setup` (tagged `parachute-setup` on a vault before
// schema 34), everything under `fields.setup`. It says where applets come from (one applet, every applet in a vault,
// every vault on a hub), the bar and its groups, the home applet, which applet opens which kind of note, and how many
// applets stay running. Being listed never runs anything: what runs is decided by the applet's card (and, once there, a
// signed approval). The person can have several; each device opens one. (The code still calls it a Bundle: the word on
// screen and in the vault is Setup.)
//
// The app ships one starting layout as a record (DEFAULT_BUNDLES, id `start`; T-476, Aaron 11-30): Vault on the bar, and
// beside it the app's own two places, Applets and Settings (BottomBar.tsx). It has no name on screen. Every other
// applet is one tap away in Applets. A person's device opens it when nothing else is chosen; their record of it is
// written as soon as their main vault can take it (homeSettings.ts `materializeSetup`), so they and their AI can read it.
// Other setups are records someone writes: their AI, Uni, an organisation's. Two older ids are still read for the people
// already on them, until OLD_UNTIL, and offered to nobody new (`offeredBundles`):
//   simple      Vault, Capture and Connect on the bar (new Cloud people's, 11-18 to 11-30; Journal until T-582)
//   everything  opens on the list of every applet
// The person's record of the same id is read over a default: what it doesn't say, the default says. Nothing here or in
// the shell asks which id a setup has; what a setup does is what its record says. A setup someone else offers is a record of theirs that the
// person's own record follows (`live`): read from their vault each time, so their changes show; their code still asks.
//
// Three names are read, newest first, so a setup of the same id under a newer name wins:
//   `Parachute/Setups/<id>`   `parachute-setup` / `parachute/setup`, `fields.setup`  (from T-734)
//   `Parachute/Bundles/<id>`  `parachute-bundle` / `parachute/bundle`, `fields.bundle` (11-20 to T-734; read on)
//   `Parachute/Apps/<id>`     `parachute-app`, `fields.app`                            (before 11-20; until 2026-12-20)
// A change to a record is written in place, under the names it has (homeSettings.ts changeBundle): never moved, so no
// device ever sees two records of one setup. A new record takes the newest names, and the names before them on a hub
// that refuses `parachute/setup` (a core from before it declared the type).
// Pure, but for nothing: every reader here takes what it needs.
import { plain, stripExt } from "../applet/contract";
import { APP_LEVEL, APPLET_GROUPS_LEVEL, levelNeeded, tooNew } from "../applet/level";
import { askedOf, stricterAsked, type Asked } from "./levelRules";
import defaults from "./default-bundles.json";
import { OFFICIAL_NAMES, officialFace, PARACHUTE_PUBLISHER, retiredOf, SIMPLE_HOME, type OfficialName } from "../applet/parachuteSource";
import { bundleThemeOf, type BundleTheme } from "../theme/theme";

/** The setup record's names (T-734): its tag (its type on a schema-34 vault is `parachute/setup`), folder and field. */
export const SETUP_TAG = "parachute-setup";
export const SETUP_FOLDER = "Parachute/Setups/";
/** The names it had from 11-20 until T-734: read on, written in place, and for a new record on a hub that refuses the
 *  newer type. */
export const BUNDLE_TAG = "parachute-bundle";
export const BUNDLE_FOLDER = "Parachute/Bundles/";
/** The names before 11-20, read until 2026-12-20, and written in place (builds from before 11-20 read only these). */
export const OLD_BUNDLE_TAG = "parachute-app";
export const OLD_BUNDLE_FOLDER = "Parachute/Apps/";
/** Every folder a setup record may be in, newest first. */
export const SETUP_FOLDERS = [SETUP_FOLDER, BUNDLE_FOLDER, OLD_BUNDLE_FOLDER] as const;
/** Which of the three names a record has: its field (`fields.setup`, `fields.bundle`, `fields.app`), tag and folder. */
export type SetupNames = "setup" | "bundle" | "app";
export const NAMES: Readonly<Record<SetupNames, { tag: string; folder: string; field: SetupNames }>> = {
  setup: { tag: SETUP_TAG, folder: SETUP_FOLDER, field: "setup" },
  bundle: { tag: BUNDLE_TAG, folder: BUNDLE_FOLDER, field: "bundle" },
  app: { tag: OLD_BUNDLE_TAG, folder: OLD_BUNDLE_FOLDER, field: "app" },
};
export type Look = "launcher" | "notes";

/** One applet, as the bar names it today: its vault's name (and hub's origin, when not the home's) and its note's path or id. */
export type Place = { hub?: string; vault: string; applet: string };
/** A place on the bar that is the app's own: `home` (the bundle's home screen: Vault or the list, by its `look`),
 *  `connect` (Connect an AI, the shell's screen at /connect), or an applet the app ships (`vault`, `capture`: the home
 *  vault's). A bar written before T-582 may name one retired since (parachuteSource.ts RETIRED): `connect` is the
 *  screen, `recorder` is Capture, and `notes`, `home` and `journal` are left out (the home is on every bar already). */
export type AppPlace = { screen: "home" | "connect" } | { shipped: OfficialName };
export type BarEntry = Place | AppPlace;
export const isAppPlace = (e: BarEntry): e is AppPlace => "screen" in e || "shipped" in e;
/** Where applets come from: one applet, `applet: "*"` for every applet in a vault, `vault: "*"` (with a hub) for every vault there. */
export type Source = { hub?: string; vault: string; applet: string };
export type OpensChoice = { type: string; hub?: string; vault: string; applet: string | null };
export type Keep = "auto" | number;
export type Bundle = {
  id: string; name: string; glyph: string; note: string;
  /** How its home looks: "notes" (Vault, Parachute's own; the frame's Notes where the bundle leaves Vault out), or the
   *  launcher (the list of applets). */
  look: Look;
  sources: Source[]; hide: Place[];
  /** null: the record says none, so the settings note's (read until 2026-12-20), after `base`. */
  bar: BarEntry[] | null; start: Place | null | undefined;
  /** The bar a default of the same id starts with, when the record says none. */
  base: BarEntry[];
  /** Which places on the bar share a spot (T-734, Option A): an overlay on `bar`, which stays the flat ordered list of
   *  everything pinned. Read strictly (`groupsOf`); never runs or allows anything. */
  groups: BarGroup[];
  opens: OpensChoice[]; keep: Keep;
  /** How careful the app is (docs/design/APP-RECORD.md "Security levels"; shell/levels.ts): per action (approvals,
   *  code, join) none or unlock (an earlier build's passcode reads as unlock), and the idle lock's minutes. It only raises a device's levels: lowering one
   *  takes the person's signed approval. */
  security: Asked;
  /** Whether it offers Parachute's own applets (docs/design/PARACHUTE-SOURCE.md): its `publishers` name Parachute's
   *  (https://parachute.computer/applets/), or it says none and its default does (a bundle of the person's own with no
   *  default offers them only once it names them). A record can leave the source out; it can never give a publisher a
   *  key: Parachute's keys are the app's own. */
  parachute: boolean;
  /** Which of Parachute's own it offers, when its publisher entry names them (`"applets": ["vault"]`); null: all of
   *  them. A bundle of the person's own that has its own Capture takes only Vault this way. Read with
   *  `offersOwn`. */
  own: OfficialName[] | null;
  /** Optional world/bundle theme (validated via theme/theme.ts): layers over personal Parachute/Theme when active. */
  theme?: BundleTheme;
  /** An app someone else offers, followed live: where its record is. */
  live?: { hub: string; vault: string; path: string };
  /** Where this bundle's record is: the home vault's note id, or none for a default no record changes. */
  noteId: string | null;
  /** The hub its places mean when they name none: the home's, or the offering Parachute's for a live app. */
  hubOf?: string;
};

/** A group in the setup (T-734, T-777): a name, maybe a glyph, and the applets (or bar places) in it. On the bar, only
 *  members pinned to `bar` draw (none left: not drawn; one left: drawn as that place); in Applets, every member the
 *  device holds across its vaults draws under the group. */
export type BarGroup = { name: string; glyph?: string; places: BarEntry[] };
/** The most places a bar holds (the bar's own limit, homeSettings MAX_PLACES). */
export const MAX_PLACES = 12;
/** The most applets a single group holds (groups span all vaults in Applets, beyond the bar's 12-place cap). */
export const MAX_GROUP_PLACES = 50;
/** The most groups a setup's record holds; the most characters of a group's name. */
export const MAX_GROUPS = 16;
export const GROUP_NAME_MAX = 24;

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const VAULT = /^[a-z0-9][a-z0-9_-]{0,79}$/;
const line = (x: unknown, max: number): x is string => typeof x === "string" && x.length > 0 && x.length <= max && !/[\u0000-\u001f]/.test(x);
const hubOk = (x: unknown): x is string => typeof x === "string" && x.length <= 300 && /^https?:\/\/[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?(?::[0-9]{1,5})?$/.test(x);
const only = (o: Record<string, unknown>, keys: string[]) => Object.keys(o).every((k) => keys.includes(k));

/** One of the app's own places on a bar, exactly as written; else null. */
function appPlaceOf(x: unknown): AppPlace | null {
  if (!plain(x)) return null;
  if (only(x, ["screen"]) && (x.screen === "home" || x.screen === "connect")) return { screen: x.screen };
  if (!only(x, ["shipped"]) || typeof x.shipped !== "string") return null;
  if ((OFFICIAL_NAMES as readonly string[]).includes(x.shipped)) return { shipped: x.shipped as OfficialName };
  const now = retiredOf(x.shipped);
  return now === "/connect" ? { screen: "connect" } : now === "capture" ? { shipped: now } : null;
}
/** One entry of a bar as a record writes it: one of the app's own places, or an applet's; else null. */
export const barEntryOf = (x: unknown): BarEntry | null => appPlaceOf(x) ?? placeOf(x);

/** A place on the bar, the home, a hidden one: a key it doesn't know (a newer app's) is left out, not the place. */
export function placeOf(x: unknown): Place | null {
  if (!plain(x)) return null;
  if (typeof x.vault !== "string" || !VAULT.test(x.vault) || !line(x.applet, 300) || x.applet.includes("*")) return null;
  if (x.hub !== undefined && !hubOk(x.hub)) return null;
  return { vault: x.vault, applet: x.applet, ...(x.hub !== undefined ? { hub: x.hub as string } : {}) };
}
/** One applet, every applet in a vault, or every vault on a named hub. No "every hub", no "this applet in every vault".
 *  Strict: a key it doesn't know might narrow it, so such a source is left out (a narrower app). The same for `opens`. */
export function sourceOf(x: unknown): Source | null {
  if (!plain(x) || !only(x, ["hub", "vault", "applet"])) return null;
  if (x.hub !== undefined && !hubOk(x.hub)) return null;
  const hub = x.hub as string | undefined;
  if (x.vault === "*") return x.applet === "*" && hub ? { hub, vault: "*", applet: "*" } : null;
  if (x.applet === "*") return typeof x.vault === "string" && VAULT.test(x.vault) ? { vault: x.vault, applet: "*", ...(hub ? { hub } : {}) } : null;
  return placeOf(x);
}
function opensOf(x: unknown): OpensChoice | null {
  if (!plain(x) || !only(x, ["type", "hub", "vault", "applet"]) || typeof x.type !== "string" || !/^[a-z0-9][a-z0-9_/-]{0,79}$/.test(x.type)) return null;
  if (x.applet === null) { if (typeof x.vault !== "string" || !VAULT.test(x.vault) || (x.hub !== undefined && !hubOk(x.hub))) return null; return { type: x.type, vault: x.vault, applet: null, ...(x.hub ? { hub: x.hub as string } : {}) }; }
  const p = placeOf({ vault: x.vault, applet: x.applet, ...(x.hub !== undefined ? { hub: x.hub } : {}) });
  return p ? { type: x.type, ...p } : null;
}
const list = <T>(x: unknown, max: number, f: (y: unknown) => T | null): T[] => (Array.isArray(x) ? x.slice(0, max).map(f).filter((y): y is T => !!y) : []);

/** A group's name as it is shown: one line (control and direction-override characters out, runs of space one space),
 *  trimmed, at most GROUP_NAME_MAX characters; null when nothing is left. It is only ever drawn as text. */
export function groupNameOf(x: unknown): string | null {
  if (typeof x !== "string") return null;
  // eslint-disable-next-line no-control-regex
  const one = x.slice(0, 400).replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, " ").replace(/\s+/g, " ").trim();
  const cut = Array.from(one).slice(0, GROUP_NAME_MAX).join("").trim();
  return cut ? cut : null;
}
/** One place on a bar as a key: the same place written twice is one key (an app place by what it names, an applet's
 *  place by its vault, hub and note). Where a device can find places, homeSettings keys them by what they open. */
export const entryKey = (e: BarEntry): string => (isAppPlace(e) ? ("shipped" in e ? `shipped:${e.shipped}` : `screen:${e.screen}`) : `place:${e.hub ?? ""}|${e.vault}|${e.applet}`);
/** A record's groups, read strictly (T-734, T-777): at most MAX_GROUPS, each with a name (groupNameOf), a glyph only as
 *  the setup's own glyph is read, and at most MAX_GROUP_PLACES places, each a bar entry as `bar` reads them. A group
 *  with no place left is none; a place in two groups is the first's. Keys it doesn't know are left out. Nothing here is
 *  code. */
export function groupsOf(x: unknown): BarGroup[] {
  if (!Array.isArray(x)) return [];
  const taken = new Set<string>();
  const out: BarGroup[] = [];
  for (const g of x.slice(0, 64)) {
    if (out.length >= MAX_GROUPS) break;
    if (!plain(g)) continue;
    const name = groupNameOf(g.name);
    if (!name) continue;
    const places = list(g.places, MAX_GROUP_PLACES, barEntryOf).filter((e) => { const k = entryKey(e); if (taken.has(k)) return false; taken.add(k); return true; });
    if (!places.length) continue;
    out.push({ name, ...(line(g.glyph, 4) ? { glyph: g.glyph as string } : {}), places });
  }
  return out;
}

/** One spot on the bar as drawn: one place, or a group of them (its members in the bar's order). */
export type Spot<E> = { kind: "one"; entry: E } | { kind: "group"; group: BarGroup; index: number; members: E[] };
/** The bar's spots (T-734): `entries` are the places drawn, in the bar's order; `keyOf` names each as `groupKeys` do
 *  (the same applet, however its place is written). A group is drawn where its first member is, with its members in
 *  the bar's order; one with a single member drawn is that place alone, and one with none isn't drawn. */
export function spotsOf<E>(entries: readonly E[], groups: readonly BarGroup[], keyOf: (e: E) => string, groupKey: (p: BarEntry) => string | null = entryKey): Spot<E>[] {
  const of = new Map<string, number>();
  groups.forEach((g, i) => { for (const p of g.places) { const k = groupKey(p); if (k !== null && !of.has(k)) of.set(k, i); } });
  const members = new Map<number, E[]>();
  for (const e of entries) { const i = of.get(keyOf(e)); if (i !== undefined) members.set(i, [...(members.get(i) ?? []), e]); }
  const out: Spot<E>[] = [];
  const drawn = new Set<number>();
  for (const e of entries) {
    const i = of.get(keyOf(e));
    const m = i === undefined ? [] : members.get(i)!;
    if (i === undefined || m.length < 2) { out.push({ kind: "one", entry: e }); continue; }
    if (drawn.has(i)) continue;
    drawn.add(i);
    out.push({ kind: "group", group: groups[i], index: i, members: m });
  }
  return out;
}

/** A bar written so that each group's members follow its first member (T-734): the bar's order otherwise kept. `keyOf`
 *  names an entry of the bar (null: one no group names, left where it is). */
export function adjacent<T>(bar: readonly T[], groups: readonly BarGroup[], keyOf: (x: T) => string | null, groupKey: (p: BarEntry) => string | null = entryKey): T[] {
  const of = new Map<string, number>();
  groups.forEach((g, i) => { for (const p of g.places) { const k = groupKey(p); if (k !== null && !of.has(k)) of.set(k, i); } });
  const gi = (x: T) => { const k = keyOf(x); return k === null ? undefined : of.get(k); };
  const out: T[] = [];
  const placed = new Set<number>();
  bar.forEach((x, j) => {
    if (placed.has(j)) return;
    const i = gi(x);
    out.push(x); placed.add(j);
    if (i === undefined) return;
    bar.forEach((y, k) => { if (!placed.has(k) && gi(y) === i) { out.push(y); placed.add(k); } });
  });
  return out;
}

/** A setup record with its groups' `needs` (T-777). A build before APPLET_GROUPS_LEVEL kept at most 8 groups of 12 places
 *  and, on each change to the bar, dropped a group's places that aren't on it; a record whose groups go past that says
 *  so, so such a build leaves it alone (newerBundle: "Update Parachute") instead of losing the groups. When they no longer
 *  do, a `needs` that said only that is taken off again, so older builds open the setup once more. `onBar`: whether a
 *  group's place is on the record's own bar (one with no bar of its own: none is). */
export function withGroupsNeed(rec: Record<string, unknown>, groups: readonly BarGroup[], onBar: (e: BarEntry) => boolean): Record<string, unknown> {
  const past = groups.length > OLD_MAX_GROUPS || groups.some((g) => g.places.length > MAX_PLACES || g.places.some((p) => !onBar(p)));
  if (past) return levelNeeded(rec.needs) < APPLET_GROUPS_LEVEL ? { ...rec, needs: APPLET_GROUPS_LEVEL } : rec;
  if (rec.needs !== APPLET_GROUPS_LEVEL) return rec;
  const { needs: _groups, ...rest } = rec;
  return rest;
}
/** The most groups a build before APPLET_GROUPS_LEVEL keeps. */
const OLD_MAX_GROUPS = 8;

/** Was this bundle record made for a newer Parachute (`needs` above this build's level, or a later contract: level.ts)?
 *  Then it isn't read here at all: the device opens the next app it can and says to update (homeSettings bundleNewer). */
export const newerBundle = (raw: unknown, level = APP_LEVEL): boolean => plain(raw) && (tooNew(raw.needs, level) || (typeof raw.contract === "number" && raw.contract > 1));

/** A bundle record's body (`fields.bundle`, or `fields.app` on an older one), read strictly where a mistake would widen what is offered, kindly elsewhere: a
 *  source or place that doesn't parse is left out, never the rest. null when it isn't an app at all, or is newer. */
export function bundleOf(raw: unknown, path: string | null, noteId: string | null, level = APP_LEVEL): Bundle | null {
  if (!plain(raw) || raw.contract !== 1 || newerBundle(raw, level) || typeof raw.id !== "string" || !ID.test(raw.id) || raw.id.length > 40) return null;
  // the id is the last part of its path, so two records can't both claim one bundle (an older record's path, alike)
  if (path !== null && !SETUP_FOLDERS.some((f) => stripExt(path) === `${f}${raw.id}`)) return null;
  const live = plain(raw.live) && hubOk(raw.live.hub) && typeof raw.live.vault === "string" && VAULT.test(raw.live.vault) && line(raw.live.path, 300)
    ? { hub: raw.live.hub as string, vault: raw.live.vault, path: raw.live.path as string } : undefined;
  // what the record doesn't say, a default of its id says (none for any other id)
  const d = noteId === null ? null : defaultOf(raw.id);
  if (!line(raw.name, 60) && !live && !d) return null;
  const keep = raw.keep === "auto" || raw.keep === undefined ? "auto" : typeof raw.keep === "number" && Number.isInteger(raw.keep) && raw.keep >= 0 && raw.keep <= 12 ? raw.keep : "auto";
  // `everywhere`: every vault this device holds, on every Parachute. Listing runs nothing, so any bundle may say it
  // a record of a default's id that names no sources (none, or the empty list builds before 11-20 wrote for Simplified,
  // whose Notes look offered every applet then) offers what the default offers
  const everywhere = raw.everywhere === true || (raw.everywhere === undefined && (raw.sources === undefined || (Array.isArray(raw.sources) && raw.sources.length === 0)) && !!d?.sources.some((x) => x.hub === ANY_HUB));
  const sources = [...(everywhere ? [{ hub: ANY_HUB, vault: "*", applet: "*" }] : []), ...(Array.isArray(raw.sources) ? list(raw.sources, 100, sourceOf) : d && raw.everywhere === undefined ? d.sources.filter((x) => x.hub !== ANY_HUB) : [])];
  const theme = raw.theme !== undefined ? bundleThemeOf(raw.theme) ?? undefined : undefined;
  return {
    id: raw.id, name: line(raw.name, 60) ? raw.name : d?.name ?? raw.id,
    glyph: line(raw.glyph, 4) ? raw.glyph : d?.glyph ?? "◇",
    note: line(raw.note, 120) ? raw.note : d?.note ?? "",
    look: raw.look === "notes" || raw.frame === "builtin:notes" ? "notes" : raw.look === "launcher" ? "launcher" : d?.look ?? "launcher",
    sources,
    hide: list(raw.hide, 200, placeOf),
    bar: Array.isArray(raw.bar) ? list(raw.bar, 200, barEntryOf) : null,
    groups: groupsOf(raw.groups),
    base: d ? [...(d.bar ?? []), ...d.base] : [],
    start: raw.start === null ? null : raw.start === undefined ? undefined : placeOf(raw.start) ?? undefined,
    opens: list(raw.opens, 200, opensOf),
    keep,
    security: askedOf(raw.security),
    ...ownOf(raw.publishers, d),
    ...(theme ? { theme } : {}),
    ...(live ? { live } : {}),
    noteId,
  };
}

/** What a record's `publishers` says of Parachute's own applets: all of them, the ones its entry names (`applets`), or
 *  none. Naming only narrows, so it is read strictly: a list that isn't names is none, and a name this build doesn't
 *  know (a newer app's applet) is left out. A build from before this (#241) doesn't read `applets` and offers all of its own. */
function ownOf(publishers: unknown, d: Bundle | null): { parachute: boolean; own: OfficialName[] | null } {
  if (!Array.isArray(publishers)) return { parachute: d?.parachute ?? false, own: d?.own ?? null };
  const entry = publishers.slice(0, 20).find((p) => plain(p) && p.url === PARACHUTE_PUBLISHER) as Record<string, unknown> | undefined;
  if (!entry) return { parachute: false, own: null };
  if (entry.applets === undefined) return { parachute: true, own: null };
  // (a name retired in T-582 counts as the one that does its work now: Recorder is Capture, Notes Vault)
  const named = Array.isArray(entry.applets) && entry.applets.every((n) => typeof n === "string") ? (entry.applets as string[]).map((n) => { const r = retiredOf(n); return r && r !== "/connect" ? r : n; }) : [];
  const own = OFFICIAL_NAMES.filter((n) => named.includes(n));
  return own.length ? { parachute: true, own } : { parachute: false, own: null };
}
/** Does this bundle offer this one of Parachute's own applets (listed, pinnable, where a record opens)? */
export const offersOwn = (b: Pick<Bundle, "parachute" | "own">, name: OfficialName): boolean => b.parachute && (!b.own || b.own.includes(name));
/** The home place of a bundle, as the bar and Settings name it: in the starting layout (and any bundle whose `look` is
 *  "notes"), Parachute's own Vault where the bundle offers it (`/` opens it, shell/App.tsx) and the frame's Notes where it doesn't; the list of applets in any
 *  other. `vault`: the home is Vault itself, so Vault named beside it on a bar is the same place. */
export function homeFace(b: Pick<Bundle, "look" | "parachute" | "own">): { glyph: string; name: string; vault: boolean } {
  if (b.look !== "notes") return { glyph: "⁂", name: "Applets", vault: false };
  if (!offersOwn(b, SIMPLE_HOME)) return { glyph: "¶", name: "Notes", vault: false };
  const face = officialFace(SIMPLE_HOME);
  return { glyph: face.glyph, name: face.name, vault: true };
}

/** How the bar names Connect an AI, the shell's screen at /connect (until T-582 the Connect applet). */
export const CONNECT_FACE = { name: "Connect", glyph: "⌁", href: "/connect" } as const;

/** Stands for every hub, from `everywhere` only: no source can say it (`hubOk` refuses it). */
export const ANY_HUB = "*";

/** The bundles the app ships, as records (default-bundles.json), in the order Settings lists them. Their bar is the start of the bar while the
 *  person's own record says none (the settings note's pins follow it, read until 2026-12-20). Nothing chosen, or a
 *  chosen bundle that doesn't load: STARTING_BUNDLE. */
export const DEFAULT_BUNDLES: readonly Record<string, unknown>[] = defaults;
export const STARTING_BUNDLE = "start";
/** The ids the app shipped before 11-30, read for the people already on them until OLD_UNTIL (the end of that day,
 *  UTC); after it a choice of one opens the starting layout, unless the person has a record of that id of their own. */
export const OLD_BUNDLES: readonly string[] = ["simple", "everything"];
export const OLD_UNTIL = "2027-01-31";
const oldOver = (now: number) => now >= Date.parse(`${OLD_UNTIL}T00:00:00Z`) + 86_400_000;
/** An old id chosen past OLD_UNTIL with no record of the person's own: read as no choice at all (the starting layout,
 *  and no "didn't load" line). */
export const oldChoiceOver = (apps: readonly Bundle[], id: string | null, now = Date.now()) =>
  !!id && OLD_BUNDLES.includes(id) && oldOver(now) && !apps.some((a) => a.id === id && a.noteId !== null);
/** A default as it is read: its bar is the base the person's pins go after, not a bar of its own. */
function defaultOf(id: string): Bundle | null {
  const raw = DEFAULT_BUNDLES.find((r) => r.id === id);
  const b = raw ? bundleOf(raw, null, null) : null;
  return b && { ...b, bar: null, base: b.bar ?? [] };
}
export const defaultBundles = (): Bundle[] => DEFAULT_BUNDLES.map((r) => defaultOf(r.id as string)!);

/** The person's bundles: the defaults (as their records change them) and every other record, each id once. */
export function bundlesFrom(records: readonly Bundle[]): Bundle[] {
  const byId = new Map<string, Bundle>();
  for (const d of defaultBundles()) byId.set(d.id, d);
  for (const r of records) if (!byId.has(r.id) || byId.get(r.id)!.noteId === null) byId.set(r.id, r);
  return [...byId.values()];
}

/** Which bundle this device opens: its own choice, else the one the settings note names, else the starting layout (with
 *  the person's record of it, when they have pinned). An old id is read until OLD_UNTIL; after it only a record of the
 *  person's own of that id still opens. */
export function openBundle(apps: readonly Bundle[], device: string | null, settings: string | null, now = Date.now()): Bundle {
  const usable = (a: Bundle) => !OLD_BUNDLES.includes(a.id) || a.noteId !== null || !oldOver(now);
  const pick = (id: string | null) => (id === null ? undefined : apps.find((a) => a.id === id && usable(a)));
  // nothing chosen, before 11-30, was Everything: a person who pinned then has a record of it, which keeps their pins
  // (until they have a record of the starting layout's own)
  // (only when nothing is chosen: a chosen bundle that doesn't load opens the starting layout, which says so)
  const theirsBefore = device === null && settings === null && !apps.some((a) => a.id === STARTING_BUNDLE && a.noteId !== null) ? apps.find((a) => a.id === "everything" && a.noteId !== null) : undefined;
  return pick(device) ?? pick(settings) ?? theirsBefore ?? apps.find((a) => a.id === STARTING_BUNDLE) ?? defaultOf(STARTING_BUNDLE)!;
}
/** The bundles Settings lists to choose between: every one but the old ids, which only the person already on one (it is
 *  open, or they have a record of it) sees. A chooser shows only when this holds two or more. */
export const offeredBundles = (apps: readonly Bundle[], open: Pick<Bundle, "id">): Bundle[] =>
  apps.filter((a) => !OLD_BUNDLES.includes(a.id) || a.id === open.id || a.noteId !== null);
/** Parachute's own starting layout as a new person sees it: no record of theirs, no pins ("See what a new person sees"). */
export const startingBundle = (): Bundle => defaultOf(STARTING_BUNDLE)!;

/** A vault as this device holds it, for matching: its hub's origin and its name. */
export type Held = { hub: string; vault: string };
const sameHub = (a: string | undefined, b: string, home: string) => (a ?? home) === b;
/** The applet's note named by a place's `applet`: its id, or its path with or without an extension. */
export const namesApplet = (name: string, a: { noteId: string; path: string }) => name === a.noteId || stripExt(name) === stripExt(a.path);

/** Is this applet offered by the app? `home`: the hub its places mean when they name none. */
export function offered(app: Bundle, v: Held, a: { noteId: string; path: string }, home: string): boolean {
  const base = app.hubOf ?? home;
  const hit = app.sources.some((s) => (s.hub === ANY_HUB || sameHub(s.hub, v.hub, base)) && (s.vault === "*" || s.vault === v.vault) && (s.applet === "*" || namesApplet(s.applet, a)));
  return hit && !app.hide.some((h) => sameHub(h.hub, v.hub, base) && h.vault === v.vault && namesApplet(h.applet, a));
}
/** Does the app offer anything in this vault (so its chapter shows)? */
export const offersIn = (app: Bundle, v: Held, home: string) => app.sources.some((s) => (s.hub === ANY_HUB || sameHub(s.hub, v.hub, app.hubOf ?? home)) && (s.vault === "*" || s.vault === v.vault));

/** How many applets stay running while hidden: the app's number, else the device's default. */
export const keepOf = (app: Bundle, deviceDefault: number) => (app.keep === "auto" ? deviceDefault : app.keep);

/** The record the app writes for a bundle (a default's when it is first changed): only what it says. */
export function recordOf(app: Bundle): Record<string, unknown> {
  const onBar = app.bar ? new Set(app.bar.map(entryKey)) : null;
  return withGroupsNeed({
    contract: 1, id: app.id, name: app.name, glyph: app.glyph, ...(app.note ? { note: app.note } : {}), look: app.look,
    sources: app.sources.filter((s) => s.hub !== ANY_HUB), ...(app.sources.some((s) => s.hub === ANY_HUB) ? { everywhere: true } : {}),
    ...(app.hide.length ? { hide: app.hide } : {}), ...(app.bar ? { bar: app.bar } : {}), ...(app.groups.length ? { groups: app.groups } : {}), ...(app.start !== undefined ? { start: app.start } : {}),
    ...(app.opens.length ? { opens: app.opens } : {}), ...(app.keep !== "auto" ? { keep: app.keep } : {}),
    ...(Object.keys(app.security).length ? { security: app.security } : {}),
    ...(app.theme ? { theme: app.theme } : {}),
    publishers: app.parachute ? [{ url: PARACHUTE_PUBLISHER, ...(app.own ? { applets: app.own } : {}) }] : [],
  }, app.groups, (e) => !!onBar?.has(entryKey(e)));
}

/** An app someone else offers, as the person follows it: their record, under the person's own id and name for it, and
 *  never less careful than the person's own record asks: each level the stricter of the two (shell/levelRules.ts). A
 *  device's levels are raised by the open bundle's record and never lowered by one (src-tauri/src/levels.rs). */
export function followed(own: Bundle, raw: unknown, theirs: Record<string, unknown>): Record<string, unknown> {
  // a later contract of theirs stays as it is, so this app sees it as made for a newer Parachute (newerBundle), not as 1
  return { ...theirs, contract: typeof theirs.contract === "number" && theirs.contract > 1 ? theirs.contract : 1, id: own.id, ...(plain(raw) && typeof raw.name === "string" ? { name: raw.name } : {}), live: own.live,
    ...(Object.keys(own.security).length || theirs.security !== undefined ? { security: stricterAsked(own.security, askedOf(theirs.security)) } : {}) };
}

/** What a setup puts on the bar, by name, in its order (Settings → Your setup says it in a line, and the record's own
 *  body), as the bar draws it (homeSettings `effective`, BottomBar.tsx): its own bar, or where it has none its default's
 *  places and then the person's pins (`pins`, the settings note's); each applet by `nameOf` (its name as listed) or its
 *  note's path; a group as its name and then its members' (`People (People, Mail)`); and its home screen (Notes or
 *  Applets) where it names none. Settings, always last on every bar, isn't said. */
export function barNames(b: Bundle, pins: readonly BarEntry[] = [], nameOf: (p: Place) => string | null = () => null): string[] {
  const home = homeFace(b).name;
  const entries = b.bar ?? [...b.base, ...pins];
  const name = (e: BarEntry) => (!isAppPlace(e) ? nameOf(e) ?? stripExt(e.applet.split("/").pop() ?? e.applet)
    : "shipped" in e ? officialFace(e.shipped).name : e.screen === "connect" ? CONNECT_FACE.name : home);
  const spots = spotsOf(entries, b.groups ?? [], entryKey);
  const names = spots.map((sp) => (sp.kind === "one" ? name(sp.entry) : `${sp.group.name} (${[...new Set(sp.members.map(name))].join(", ")})`));
  // the home is on every bar, named there or added last (a name said twice is one place: Vault beside a home that is Vault)
  const said = new Set(spots.flatMap((sp) => (sp.kind === "one" ? [name(sp.entry)] : sp.members.map(name))));
  return [...new Set(names), ...(said.has(home) ? [] : [home])];
}
