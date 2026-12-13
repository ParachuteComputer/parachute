// Parachute's own applets (docs/design/PARACHUTE-SOURCE.md): Vault and Capture (since T-582; Notes, Journal, Recorder,
// Connect and Home were retired then: see RETIRED below). They load
// from the Parachute source and never from a vault: the copy built into the app, or a newer one published on
// parachute.computer, signed with a key on PARACHUTE_KEYS, checked here when it is taken and again each time it loads.
// The applet screen decides by the address alone (`parachute:<name>`) before anything is read from a vault, so nothing a
// vault holds (an id, a path, a name, a hash) can make an applet Parachute's. They run with no card: the person trusted
// this code when they installed the app.
import captureRecord from "../../applets/capture.json";
import captureBody from "../../applets/capture.tsx?raw";
import vaultRecord from "../../applets/vault.json";
import vaultBody from "../../applets/vault.tsx?raw";
import { verifyEvent } from "nostr-tools/pure";
import { plain } from "./contract";
import { sha256Hex } from "./needs";
import { APP_LEVEL, FILES_LEVEL, levelNeeded, tooNew } from "./level";
import { importsOf, MAX_FILES } from "./imports";
import { readFiles, type ImportsRead } from "./resolveImports";
import { OFFICIAL_FILES } from "./officialFiles";
import type { VaultRecord } from "../vault/store";
import { unshape } from "../vault/builtins";
/** An unshaped record's tags and fields, its types left out (an official record is read by its tag). */
const pickShaped = (u: { tags: string[]; fields: Record<string, unknown> }) => ({ tags: u.tags.filter((t) => !t.startsWith("parachute/")), fields: u.fields });

/** Parachute's release keys (x-only, hex). An index signed by any other key is refused. None yet: the key is made and
 *  kept off every machine that runs agents (docs/design/PARACHUTE-SOURCE.md, "The release key"); until it is listed
 *  here, the app's own copies are all that run, and nothing is fetched. */
const RELEASE_KEYS: string[] = [];
/** TEST ONLY: the end-to-end tests' release key (e2e/fixtures/release-test.key), compiled in only when the build sets
 *  VITE_E2E_SIGNER=1; CI checks the app's bundle has no trace of it (scripts/no-test-signer.sh). */
export const PARACHUTE_KEYS: readonly string[] = import.meta.env.VITE_E2E_SIGNER === "1"
  ? [...RELEASE_KEYS, "bcf193dfc16ce72d537863fd04861c5abf18a304da35d1a6e7dfb865e9364904"] : RELEASE_KEYS;
/** Where updates are published: the signed index, and each applet's code beside it as `<sha256>.<extension>`. */
export const PARACHUTE_PUBLISHER = "https://parachute.computer/applets/";
/** The index's event kind; `d` names it. On no applet's signing path (the person's key never signs it). */
export const INDEX_KIND = 30481;
export const INDEX_D = "parachute-applets";

export const OFFICIAL_NAMES = ["vault", "capture"] as const;
export type OfficialName = (typeof OFFICIAL_NAMES)[number];
export type OfficialRecord = { path: string; extension: "tsx" | "jsx" | "html"; tags: string[]; fields: Record<string, unknown> };
/** One of an official applet's own files (a folder applet, src/applet/imports.ts): `applets/<name>/<file>.<extension>`,
 *  imported by its main module as `./<file>` (TSX, JSX) or `./<file>.css`. They come with it from the Parachute source,
 *  never from a vault. */
export type OfficialFile = { name: string; extension: "tsx" | "jsx" | "css"; body: string };
export type Official = { name: OfficialName; version: number; record: OfficialRecord; body: string; files: OfficialFile[]; from: "app" | "update" };

/** The applet that is the home of a bundle whose `look` is "notes" (the starting layout): Vault, which opens on
 *  a vault's notes (T-476, 11-28; until then it was Notes, which listed notes and sent each one to Vault to be read). */
export const SIMPLE_HOME: OfficialName = "vault";

const PREFIX = "parachute:";

/** Parachute's own applets retired in T-582 (12-05), and where an address, a bar or a saved bundle that names one goes
 *  now: Connect is the shell's screen at /connect; Recorder's long recordings are Capture's; Notes, Home and Journal
 *  are Vault's (their notes are in the vault, where Vault opens them). Read for links and bars made before. */
export const RETIRED = { connect: "/connect", recorder: "capture", notes: "vault", home: "vault", journal: "vault" } as const satisfies Record<string, OfficialName | "/connect">;
export type RetiredName = keyof typeof RETIRED;
/** Where a retired one of Parachute's own goes, by its name or its address (`parachute:<name>`); null for any other. */
export function retiredOf(nameOrId: string | null | undefined): OfficialName | "/connect" | null {
  if (!nameOrId) return null;
  const n = nameOrId.startsWith(PREFIX) ? nameOrId.slice(PREFIX.length) : nameOrId;
  return Object.prototype.hasOwnProperty.call(RETIRED, n) ? RETIRED[n as RetiredName] : null;
}
/** The one of Parachute's own a retired one's address (`parachute:recorder`) stands for now; null for any other, and for
 *  Connect, which is a screen of the app's own (/connect). */
export function officialNowOf(noteId: string | null | undefined): OfficialName | null {
  if (!noteId || !noteId.startsWith(PREFIX)) return null;
  const r = retiredOf(noteId);
  return r && r !== "/connect" ? r : null;
}

/** An official applet's note id in its address: `parachute:<name>`. A hub's note ids are ULIDs, never this. */
export const officialId = (name: OfficialName) => `${PREFIX}${name}`;
/** The official applet an address names, from the address alone; null for every other id. */
export function officialOf(noteId: string | null | undefined): OfficialName | null {
  if (!noteId || !noteId.startsWith(PREFIX)) return null;
  const n = noteId.slice(PREFIX.length);
  return (OFFICIAL_NAMES as readonly string[]).includes(n) ? (n as OfficialName) : null;
}
/** Any id in Parachute's own space, known to this build or not: never a vault's to claim. */
export const inParachuteSpace = (noteId: string | null | undefined) => !!noteId && noteId.startsWith(PREFIX);

type Shipped = { version?: number; path: string; extension: string; types?: string[]; tags?: string[]; fields: Record<string, unknown> };
const own = (name: OfficialName, r: Shipped, body: string): Official => {
  const shaped = Array.isArray(r.types) ? pickShaped(unshape(r)) : { tags: r.tags ?? [], fields: r.fields };
  return {
    name, version: typeof r.version === "number" ? r.version : 1, body, files: OFFICIAL_FILES[name] ?? [], from: "app",
    record: { path: r.path, extension: r.extension as OfficialRecord["extension"], tags: shaped.tags, fields: shaped.fields },
  };
};
/** The copies built into this app: the floor, offline and on a first run. */
export const BUNDLED: Record<OfficialName, Official> = {
  capture: own("capture", captureRecord as Shipped, captureBody),
  vault: own("vault", vaultRecord as Shipped, vaultBody),
};

export type SignedIndex = { id: string; pubkey: string; created_at: number; kind: number; tags: string[][]; content: string; sig: string };
type IndexFile = { name: string; extension: OfficialFile["extension"]; sha256: string };
type IndexEntry = { version: number; needs?: unknown; sha256: string; record: OfficialRecord; files: IndexFile[] };
type Index = { n: number; applets: Partial<Record<OfficialName, IndexEntry>> };

const HEX64 = /^[0-9a-f]{64}$/;
const FILE_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** An index entry's files: absent is none; anything but a list of plain, distinct files is no entry at all. */
function filesOfEntry(x: unknown): IndexFile[] | null {
  if (x === undefined) return [];
  if (!Array.isArray(x) || x.length > MAX_FILES) return null;
  const out: IndexFile[] = [];
  for (const f of x) {
    if (!plain(f) || typeof f.name !== "string" || !FILE_NAME.test(f.name) || !["tsx", "jsx", "css"].includes(f.extension as string) || typeof f.sha256 !== "string" || !HEX64.test(f.sha256)) return null;
    if (out.some((o) => o.name === f.name)) return null;
    out.push({ name: f.name, extension: f.extension as IndexFile["extension"], sha256: f.sha256 });
  }
  return out;
}
function recordOf(raw: unknown): OfficialRecord | null {
  // a publisher that serves the new shape (a `parachute/applet` with its fields at the top level) is read as the old
  // one, as a schema-34 vault's records are (vault/builtins.ts unshape): the same record, the same hashes
  const x = plain(raw) && Array.isArray(raw.types) && !Array.isArray(raw.fields) ? (({ types: _t, ...rest }) => ({ ...rest, ...pickShaped(unshape(raw)) }))(raw) : raw;
  if (!plain(x) || typeof x.path !== "string" || !x.path || x.path.length > 300 || !["tsx", "jsx", "html"].includes(x.extension as string)) return null;
  if (!Array.isArray(x.tags) || !x.tags.every((t) => typeof t === "string") || !x.tags.includes("applet") || !plain(x.fields)) return null;
  return { path: x.path, extension: x.extension as OfficialRecord["extension"], tags: x.tags as string[], fields: x.fields };
}

/** The index's content, when its event is sound, signed by a listed key, of the right kind and name; else null. */
export function readIndex(ev: unknown, keys: readonly string[] = PARACHUTE_KEYS): Index | null {
  if (!plain(ev)) return null;
  const e = ev as SignedIndex;
  if (e.kind !== INDEX_KIND || !keys.includes(e.pubkey) || !Array.isArray(e.tags) || !e.tags.some((t) => Array.isArray(t) && t[0] === "d" && t[1] === INDEX_D)) return null;
  let ok = false;
  try { ok = verifyEvent({ id: e.id, pubkey: e.pubkey, created_at: e.created_at, kind: e.kind, tags: e.tags, content: e.content, sig: e.sig }); } catch { ok = false; }
  if (!ok) return null;
  let c: unknown;
  try { c = JSON.parse(e.content); } catch { return null; }
  if (!plain(c) || c.v !== 1 || typeof c.n !== "number" || !Number.isSafeInteger(c.n) || c.n < 1 || !plain(c.applets)) return null;
  const applets: Index["applets"] = {};
  for (const name of OFFICIAL_NAMES) {
    const a = c.applets[name];
    if (!plain(a) || typeof a.version !== "number" || !Number.isSafeInteger(a.version) || typeof a.sha256 !== "string" || !HEX64.test(a.sha256)) continue;
    const record = recordOf(a.record), files = filesOfEntry(a.files);
    // an applet with files of its own needs the level that reads them: an entry that says less is no entry (an app
    // older than that would take it without its files)
    if (files?.length && !(levelNeeded(a.needs) >= FILES_LEVEL)) continue;
    if (record && files) applets[name] = { version: a.version, needs: a.needs, sha256: a.sha256, record, files };
  }
  return { n: c.n, applets };
}

// ── what this device took ──
// One store: the newest index it took, and the code of each update in it, keyed by sha256. Read and checked again on
// every load (signature, key, hash), so nothing written here by anything else runs as Parachute's.
const STORE = "parachute.source.v1";
type Kept = { n: number; index: SignedIndex; code: Record<string, string> };
export type Storage = { get(): string | null; set(v: string): void };
const local: Storage = {
  get: () => { try { return localStorage.getItem(STORE); } catch { return null; } },
  set: (v) => { try { localStorage.setItem(STORE, v); } catch { /* full or off: the app's own copies stay */ } },
};
function readKept(store: Storage): Kept | null {
  try {
    const k = JSON.parse(store.get() ?? "null") as unknown;
    return plain(k) && typeof k.n === "number" && plain(k.index) && plain(k.code) ? (k as unknown as Kept) : null;
  } catch { return null; }
}

/** The update to take for one applet from an index, when there is one: newer than this app's copy, for a level this app
 *  has, and its code and each of its files what the index says. */
async function updateFrom(name: OfficialName, idx: Index, code: (sha: string) => string | undefined, level: number): Promise<Official | null> {
  const a = idx.applets[name];
  if (!a || a.version <= BUNDLED[name].version || tooNew(a.needs, level)) return null;
  const body = code(a.sha256);
  if (body === undefined || (await sha256Hex(body)) !== a.sha256) return null;
  const files: OfficialFile[] = [];
  for (const f of a.files) {
    const b = code(f.sha256);
    if (b === undefined || (await sha256Hex(b)) !== f.sha256) return null;
    files.push({ name: f.name, extension: f.extension, body: b });
  }
  // nothing of a vault comes into a frame with no card: an update that imports or embeds is left, the app's copy runs
  if (importsOf(body).length || a.record.fields.embeds !== undefined) return null;
  const o: Official = { name, version: a.version, record: a.record, body, files, from: "update" };
  // and its own files are all there, as the applet screen reads them, and each one it carries is one it reads: one that
  // names a file it doesn't carry, or carries one it never reads, is left
  const imp = await officialImports(o);
  return imp.ok && imp.imports.length === files.length ? o : null;
}

/** An official applet's own files as the applet screen runs them (resolveImports.ts readFiles), read from what came
 *  with it and never from a vault: each with its module and its hash, under the name it is imported by. */
export function officialImports(o: Pick<Official, "body" | "files" | "record">, rec: VaultRecord = { key: "parachute", vault: "parachute", issuer: PARACHUTE_PUBLISHER } as VaultRecord): Promise<ImportsRead> {
  const folder = `${o.record.path.replace(/\.(tsx|jsx|html?)$/i, "")}/`;
  const rows = o.files.map((f) => ({ path: `${folder}${f.name}`, extension: f.extension, content: f.body, tags: [] as string[] }));
  return readFiles(rec, o.body, o.record.path, async () => rows, "mine");
}

/** An official applet as this device runs it now: a kept update that still checks, else the app's own copy. */
export async function officialNow(name: OfficialName, opts: { store?: Storage; keys?: readonly string[]; level?: number } = {}): Promise<Official> {
  const kept = readKept(opts.store ?? local);
  const idx = kept ? readIndex(kept.index, opts.keys) : null;
  if (!kept || !idx || idx.n !== kept.n) return BUNDLED[name];
  return (await updateFrom(name, idx, (sha) => kept.code[sha], opts.level ?? APP_LEVEL)) ?? BUNDLED[name];
}

export type SyncResult = "taken" | "same" | "refused" | "offline";
/** Read the publisher's index once and take what it updates: only an index signed by a listed key, numbered above the
 *  one this device took, each applet's code fetched beside it and matching its hash. Anything else leaves things as
 *  they are. */
export async function syncParachuteSource(opts: { fetch?: typeof fetch; publisher?: string; store?: Storage; keys?: readonly string[]; level?: number } = {}): Promise<SyncResult> {
  const get = opts.fetch ?? fetch, publisher = opts.publisher ?? PARACHUTE_PUBLISHER, store = opts.store ?? local, level = opts.level ?? APP_LEVEL;
  // no key to check an index with: nothing is asked of the publisher
  if (!(opts.keys ?? PARACHUTE_KEYS).length) return "refused";
  let ev: unknown;
  try {
    const r = await get(`${publisher}index.json`, { cache: "no-store" });
    if (!r.ok) return "offline";
    ev = await r.json();
  } catch { return "offline"; }
  const idx = readIndex(ev, opts.keys);
  if (!idx) return "refused";
  const was = readKept(store);
  if (was && idx.n < was.n) return "refused";
  // the same index: "same", unless it holds an update this app can take now that it couldn't then (an app update
  // raised its level), whose code wasn't fetched
  const wanted = OFFICIAL_NAMES.filter((n) => { const a = idx.applets[n]; return !!a && a.version > BUNDLED[n].version && !tooNew(a.needs, level); });
  if (was && idx.n === was.n && wanted.every((n) => [idx.applets[n]!, ...idx.applets[n]!.files].every((f) => was.code[f.sha256] !== undefined))) return "same";
  const code: Record<string, string> = {};
  for (const name of OFFICIAL_NAMES) {
    const a = idx.applets[name];
    if (!a || a.version <= BUNDLED[name].version || tooNew(a.needs, level)) continue;
    // its code and each of its own files, beside the index as `<sha256>.<extension>`
    for (const f of [{ sha256: a.sha256, extension: a.record.extension }, ...a.files]) {
      try {
        const r = await get(`${publisher}${f.sha256}.${f.extension}`, { cache: "no-store" });
        // a code that didn't arrive (or doesn't match) leaves the index untaken: the next start asks again
        if (!r.ok) return "offline";
        const body = await r.text();
        if ((await sha256Hex(body)) !== f.sha256) return "refused";
        code[f.sha256] = body;
      } catch { return "offline"; }
    }
  }
  store.set(JSON.stringify({ n: idx.n, index: ev as SignedIndex, code } satisfies Kept));
  return "taken";
}

/** How the list and the bar name an official applet: from this app's own copy (an update keeps its name). */
export function officialFace(name: OfficialName): { name: string; glyph: string; note?: string; screens: { id: string; name: string }[] } {
  const a = (BUNDLED[name].record.fields.applet ?? {}) as { name?: string; glyph?: string; note?: string; screens?: { id: string; name: string }[] };
  return { name: a.name ?? name, glyph: a.glyph ?? "·", ...(a.note ? { note: a.note } : {}), screens: a.screens ?? [{ id: "home", name: a.name ?? name }] };
}
/** The address of an official applet in the home vault. */
export const officialPath = (homeKey: string, name: OfficialName) => `/v/${encodeURIComponent(homeKey)}/a/${encodeURIComponent(officialId(name))}`;

/** The official applet a vault's applet copies by its manifest id (the old Add Capture wrote such copies into the home),
 *  by name; null for any other. Only for telling the two apart in a list: a copy is still an ordinary applet. */
export function officialCopyOf(manifestId: string): { name: OfficialName; shown: string } | null {
  for (const n of OFFICIAL_NAMES) {
    const a = BUNDLED[n].record.fields.applet as { id?: string; name?: string } | undefined;
    if (a?.id === manifestId) return { name: n, shown: a.name ?? n };
  }
  return null;
}

/** Where an applet address of one of Parachute's own retired in T-582 goes now (`/v/<k>/a/parachute:recorder` → Capture
 *  in that vault, `parachute:notes`, `home` and `journal` → Vault, `parachute:connect` → /connect); null for any other. */
export function retiredAddress(pathname: string, search = ""): string | null {
  const m = /^\/v\/([^/]+)\/a\/([^/]+)$/.exec(pathname);
  if (!m) return null;
  let id: string, key: string;
  try { id = decodeURIComponent(m[2]); key = decodeURIComponent(m[1]); } catch { return null; }
  if (officialOf(id) || !inParachuteSpace(id)) return null;
  const to = retiredOf(id);
  return !to ? null : to === "/connect" ? to : `${officialPath(key, to)}${search}`;
}
