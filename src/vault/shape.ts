// One shape per vault (T-643 Phase 1, DESIGN-TYPE-SYSTEM-AND-PRIMITIVES §6.3, §8.1): which shape a vault keeps
// Parachute's own records in is the engine's word, never a guess from what its records look like.
//
//   GET <vault>/api/vault → { …, schema_version: 34 }     a number ≥ 34: the new shape (`parachute/*` types, top-level
//                                                          fields, `slug`); absent or lower: the old one (tags, blobs).
//
// Asked once a session for each vault, beside the record door's own probe (records.ts). A vault found on 34 is
// remembered on this device, so a later start never reads it the old way first (a vault goes back only through a
// restore from its backup, and then it answers a lower number, which is believed). A vault that can't be asked is read
// the old way this time and asked again shortly: the old shape is what every engine before 0.9.2 keeps. One with no
// such route (a 404) is from before it, so before 34, unless it was found on 34, when a 404 is no answer.
//
// On a schema-34 vault the record door's traffic is turned at this one place (records.ts), so the rest of the app reads
// and writes as it always has:
//   rows in     each record unshaped (builtins.ts): its old name among its tags, its blob rebuilt; and marked
//               `shape: "v34"`, so a reader judges it by its built-in type alone (`marked`, `typedFor`);
//   queries     a platform name asked for as a tag (`tag=parachute-bundle`, `tag=applet`) is asked for as the type
//               (`type=parachute/bundle`); `exclude_tag` likewise;
//   writes      an old-shape record reshaped: the built-in type, its fields at the top level. A change that writes a
//               blob whole (as every one of the app's writers does) clears with `null` what the blob held before and
//               no longer does, and names its object fields in `replace_fields`, so schema 34's merge patch leaves no
//               stale key behind (§2.6).
import { BUILTINS, blobFieldsOf, builtinOf, LISTED_TYPES, carriesBlob, isBuiltinType, isLegacyName, isLegacyParachuteName, reshape, typedOf, typeOfLegacy, unshape, type Builtin } from "./builtins";

import { linksShapeOfVersion, type LinksShape } from "./links";
import { forgetTranscriptions, forgetVaultTranscription, noteVaultTranscription } from "./transcription";
import { registerVaultForgetter } from "./forget";

export type Shape = "v34" | "legacy";
/** The schema the new shape arrives with (core 0.9.2). */
export const SCHEMA_V34 = 34;
/** The type that makes a record working rules (a skill, core skills.ts): `parachute/skill` on a schema-34 vault, plain
 *  `skill` before it. On 34 a plain `skill` is refused (`old_platform_name`) unless the vault made its own type by that
 *  name, and then it is the person's own type, not working rules. */
export const rulesTypeOf = (s: Shape): "parachute/skill" | "skill" => (s === "v34" ? "parachute/skill" : "skill");
export const shapeOfVersion = (v: unknown): Shape => (typeof v === "number" && Number.isFinite(v) && v >= SCHEMA_V34 ? "v34" : "legacy");

const shapes = new Map<string, Shape>();
const asking = new Map<string, Promise<Shape>>();
/** When an ask that got no answer may be made again (ms since epoch), per vault. */
const quietUntil = new Map<string, number>();
const RETRY_MS = 30_000;
const SHAPES_KEY = "parachute.shapes.v1";
/** When the engine last answered, per vault (ms since epoch). */
const askedAt = new Map<string, number>();
const rememberedV34 = (): Record<string, unknown> => { try { const v = JSON.parse(localStorage.getItem(SHAPES_KEY) ?? "{}") as unknown; return v && typeof v === "object" ? v as Record<string, unknown> : {}; } catch { return {}; } };
/** The schema a vault on 34 or later was last found on, as this device remembers it (a number; before T-655 always 34). */
const rememberedAt = (vaultApi: string): number | null => { const n = rememberedV34()[vaultApi]; return typeof n === "number" && Number.isFinite(n) && n >= SCHEMA_V34 ? n : null; };
const remember = (vaultApi: string, s: Shape, version: number | null) => { try { const m = rememberedV34(); if (s === "v34") m[vaultApi] = version !== null && version >= SCHEMA_V34 ? version : SCHEMA_V34; else delete m[vaultApi]; localStorage.setItem(SHAPES_KEY, JSON.stringify(m)); } catch { /* this session only */ } };
/** The engine's own schema_version, per vault, as it last answered (T-655: links are grouped from 35). */
const versions = new Map<string, number>();

/** What this session found out (for tests). */
export const shapesKnown = () => new Map(shapes);
export const forgetShapes = () => { versions.clear(); hiddenTypes.clear(); hiddenAsking.clear(); shapes.clear(); asking.clear(); quietUntil.clear(); askedAt.clear(); ownSeen.clear(); known.clear(); forgetTranscriptions(); try { localStorage.removeItem(SHAPES_KEY); } catch { /* none kept */ } };

/** Forget remembered schema shape entries for one vault (or its whole hub when last vault on hub). */
export function forgetVaultShape(vaultApi: string, origin: string, isLastVaultOnHub: boolean) {
  const match = (k: string) => k === vaultApi || (isLastVaultOnHub && (k === origin || k.startsWith(`${origin}/`)));
  for (const map of [versions, hiddenTypes, hiddenAsking, shapes, asking, quietUntil, askedAt, ownSeen, known] as Map<string, unknown>[]) {
    for (const k of [...map.keys()]) if (match(k)) map.delete(k);
  }
  forgetVaultTranscription(vaultApi, origin, isLastVaultOnHub);
  if (typeof localStorage === "undefined") return;
  const m = rememberedV34();
  let changed = false;
  for (const k of Object.keys(m)) if (match(k)) { delete m[k]; changed = true; }
  if (changed || localStorage.getItem(SHAPES_KEY) !== null) {
    if (Object.keys(m).length) localStorage.setItem(SHAPES_KEY, JSON.stringify(m));
    else localStorage.removeItem(SHAPES_KEY);
  }
}

registerVaultForgetter("shapes", (scope) => {
  forgetVaultShape(scope.vaultApi, scope.origin, scope.isLastVaultOnHub);
});

function ask(vaultApi: string, auth: string | null, f: typeof fetch): Promise<Shape | null> {
  const running = asking.get(vaultApi);
  if (running) return running;
  const p = (async (): Promise<Shape | null> => {
    try {
      const r = await f(`${vaultApi}/vault`, { redirect: "error", headers: auth ? { authorization: auth } : {} });
      // no such route: an engine from before it, so before 34. Never for a vault found on 34 (a proxy's or a door's
      // passing 404 is no answer there): only a lower schema_version takes a vault back
      if (r.status === 404) {
        if (shapes.get(vaultApi) === "v34" || rememberedAt(vaultApi) !== null) return null;
        shapes.set(vaultApi, "legacy"); versions.delete(vaultApi); askedAt.set(vaultApi, Date.now()); return "legacy" as const;
      }
      if (!r.ok || !(r.headers.get("content-type") ?? "").includes("json")) return null;
      const body = (await r.json()) as { schema_version?: unknown } | null;
      if (!body || typeof body !== "object") return null;
      noteVaultTranscription(vaultApi, body);
      const s = shapeOfVersion(body.schema_version);
      const n = typeof body.schema_version === "number" && Number.isFinite(body.schema_version) ? body.schema_version : null;
      shapes.set(vaultApi, s);
      if (n === null) versions.delete(vaultApi); else versions.set(vaultApi, n);
      askedAt.set(vaultApi, Date.now());
      remember(vaultApi, s, n);
      return s;
    } catch { return null; }
  })().finally(() => asking.delete(vaultApi));
  asking.set(vaultApi, p as Promise<Shape>);
  return p;
}

/** Which shape this vault keeps Parachute's own records in. `vaultApi`: `<vault>/api`. */
export async function shapeOf(vaultApi: string, auth: string | null, f: typeof fetch): Promise<Shape> {
  const known = shapes.get(vaultApi);
  if (known) return known;
  if (rememberedAt(vaultApi) !== null) {
    shapes.set(vaultApi, "v34");
    // asked again behind it once this session: a restore from a backup answers a lower number
    void ask(vaultApi, auth, f);
    return "v34";
  }
  if ((quietUntil.get(vaultApi) ?? 0) > Date.now()) return "legacy";
  const s = await ask(vaultApi, auth, f);
  if (s) return s;
  quietUntil.set(vaultApi, Date.now() + RETRY_MS);
  return "legacy";
}

/** Which shape this vault keeps Parachute's own records in, or null when the engine gives no answer: for a write whose
 *  words depend on it, which can't fall back to the older shape (`parachute/skill` or `skill`). */
export async function shapeSure(vaultApi: string, auth: string | null, f: typeof fetch): Promise<Shape | null> {
  return shapes.get(vaultApi) ?? (rememberedAt(vaultApi) !== null ? "v34" : await ask(vaultApi, auth, f));
}

/** Ask the engine again, past what this session believed (a write of Parachute's own records on a vault not known to
 *  be on 34, or a vault believed older that answers with a built-in type): its answer, or null when it gives none. Once
 *  per vault in RETRY_MS: an answer that recent stands, and one not given waits that long. */
export async function shapeAgain(vaultApi: string, auth: string | null, f: typeof fetch): Promise<Shape | null> {
  if ((askedAt.get(vaultApi) ?? 0) > Date.now() - RETRY_MS) return shapes.get(vaultApi) ?? null;
  if ((quietUntil.get(vaultApi) ?? 0) > Date.now()) return null;
  const s = await ask(vaultApi, auth, f);
  if (!s) quietUntil.set(vaultApi, Date.now() + RETRY_MS); else quietUntil.delete(vaultApi);
  return s;
}

/** The records this session read that are Parachute's own (an old name or a built-in type), per vault: a change to one
 *  is a write of Parachute's own, whatever it names. */
const ownSeen = new Map<string, Set<string>>();
/** Names Parachute's own record: a `parachute-…` name or a built-in type, or a plain `applet`/`component` with its blob
 *  (`fields`: the record's or the write's), as `marked` counts them. */
const ownNamed = (names: string[], fields: unknown) =>
  names.some((t) => isLegacyParachuteName(t) || isBuiltinType(t) || (isLegacyName(t) && plain(fields) && plain(fields[t])));
const fieldsIn = (x: Record<string, unknown>) => (plain(x.fields) ? x.fields : plain(x.metadata) ? x.metadata : null);
export function noteOwn(vaultApi: string, a: unknown): void {
  if (Array.isArray(a)) { for (const x of a) noteOwn(vaultApi, x); return; }
  if (!plain(a)) return;
  for (const k of ["records", "notes"]) if (Array.isArray(a[k])) { noteOwn(vaultApi, a[k]); return; }
  if (typeof a.id === "string" && ownNamed([...strs(a.types), ...strs(a.tags)], fieldsIn(a))) {
    let m = ownSeen.get(vaultApi); if (!m) { m = new Set(); ownSeen.set(vaultApi, m); } m.add(a.id);
  }
}

/** Does an answer hold a record of a built-in type (by its types, or among a note-words row's tags)? */
export function holdsBuiltin(a: unknown): boolean {
  if (Array.isArray(a)) return a.some(holdsBuiltin);
  if (!plain(a)) return false;
  for (const k of ["records", "notes"]) if (Array.isArray(a[k])) return holdsBuiltin(a[k]);
  return typeof a.id === "string" && [...strs(a.types), ...strs(a.tags)].some(isBuiltinType);
}

/** Is a write one of Parachute's own records, so its shape matters: it names an old name or a built-in type, or it
 *  changes (`id`: the record a change is to) a record this session read as one. A person's own note whose field
 *  happens to be called `view` or `theme` is not. */
export function namesOwn(b: unknown, vaultApi: string, id: string | null = null): boolean {
  if (!plain(b)) return false;
  if (Array.isArray(b.records)) return b.records.some((x) => namesOwn(x, vaultApi, plain(x) && typeof x.id === "string" ? x.id : null));
  const names = (x: unknown): string[] => (Array.isArray(x) ? strs(x) : plain(x) ? [...strs(x.add), ...strs(x.remove)] : []);
  return ownNamed([...names(b.tags), ...names(b.types)], fieldsIn(b)) || (id !== null && !!ownSeen.get(vaultApi)?.has(id));
}

// ── what this session read of each vault's built-in records, for the writes that change them ──

/** A built-in record read here: its type, and the fields its blob held then (what a whole-blob write replaces). */
type Known = { type: string; current: string[] | null };
const known = new Map<string, Map<string, Known>>();
const learnt = (vaultApi: string) => { let m = known.get(vaultApi); if (!m) { m = new Map(); known.set(vaultApi, m); } return m; };
export const knownRecord = (vaultApi: string, id: string): Known | null => known.get(vaultApi)?.get(id) ?? null;

const plain = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const strs = (x: unknown): string[] => (Array.isArray(x) ? x.filter((t): t is string => typeof t === "string") : []);

/** One record from a schema-34 vault, as the app reads it: unshaped, its built-in type kept among its types, marked. */
export function rowFrom34(r: Record<string, unknown>, vaultApi: string | null = null): Record<string, unknown> {
  const { shape: _shape, ...rest } = r;
  const key = "fields" in r ? "fields" : "metadata" in r ? "metadata" : null;
  const types = strs(r.types), tags = strs(r.tags);
  // a row in note words (a live query's) may list its types only among its tags: the built-in among them is its type
  const typed = typedOf(types) ?? typedOf(tags);
  if (!typed) return { ...rest, shape: "v34" };
  const allTypes = types.includes(typed.type) ? types : [...types, typed.type];
  const raw = key && plain(r[key]) ? (r[key] as Record<string, unknown>) : null;
  const u = unshape({ types: allTypes, tags, fields: raw ?? {} });
  if (vaultApi && typeof r.id === "string") learnt(vaultApi).set(r.id, { type: typed.type, current: raw ? blobFieldsOf(typed, raw) : null });
  return { ...rest, types: allTypes, tags: u.tags, ...(key && raw ? { [key]: u.fields } : {}), shape: "v34" };
}

const isRow = (x: unknown): x is Record<string, unknown> => plain(x) && typeof x.id === "string";
/** A JSON answer from a schema-34 vault (a record, a list of them, `{records|notes: […], …}`), each record as the app reads it. */
export function answerFrom34(a: unknown, vaultApi: string | null = null): unknown {
  if (Array.isArray(a)) return a.map((x) => (isRow(x) ? rowFrom34(x, vaultApi) : x));
  if (!plain(a)) return a;
  for (const k of ["records", "notes"]) if (Array.isArray(a[k])) return { ...a, [k]: answerFrom34(a[k], vaultApi) };
  return isRow(a) ? rowFrom34(a, vaultApi) : a;
}

/** The names a query asks for as tags, the platform's own asked for as types instead; on a `list` (a GET of the bare
 *  list), an unnamed one also asks back the hidden types the app lists (below). */
export function queryTo34(search: URLSearchParams, list = true, hidden: readonly string[] = []): URLSearchParams {
  const q = new URLSearchParams(search);
  for (const [tagKey, typeKey] of [["tag", "type"], ["exclude_tag", "exclude_type"]] as const) {
    const asked = q.getAll(tagKey).flatMap((v) => v.split(",")).map((t) => t.trim()).filter(Boolean);
    if (!asked.some(isLegacyName)) continue;
    const types = [...new Set(asked.filter(isLegacyName).map((t) => typeOfLegacy(t)!))];
    const tags = asked.filter((t) => !isLegacyName(t));
    q.delete(tagKey);
    if (tags.length) q.set(tagKey, tags.join(","));
    const had = q.getAll(typeKey).flatMap((v) => v.split(",")).map((t) => t.trim()).filter(Boolean);
    q.delete(typeKey);
    q.set(typeKey, [...new Set([...had, ...types])].join(","));
  }
  // a list that names nothing (no tag, type, path or neighbour) leaves out every hidden type's records on 34, and all of
  // Parachute's own types are hidden: asked back, less the app's plumbing (and core's own hidden guide and template), it
  // lists applets, components and working rules among the person's notes as before 34
  if (list && unnamed(q)) {
    q.set("include_hidden", "true");
    const had = q.getAll("exclude_type").flatMap((v) => v.split(",")).map((t) => t.trim()).filter(Boolean);
    q.set("exclude_type", [...new Set([...had, ...UNLISTED, ...hidden])].join(","));
  }
  return q;
}
/** The types the person hid in a vault (`GET /api/types?hidden=true`, schema 34): an unnamed list that asks hidden
 *  types back leaves these out still. Kept a minute per vault; none known until read. */
const hiddenTypes = new Map<string, { names: string[]; at: number }>();
const HIDDEN_FOR_MS = 60_000;
export const hiddenTypesNow = (vaultApi: string): string[] => hiddenTypes.get(vaultApi)?.names ?? [];
const hiddenAsking = new Map<string, Promise<string[]>>();
/** Asked only for a list that names nothing (the one they matter to); one ask at a time per vault, a few seconds at
 *  most, and an ask that gets no answer keeps what was known for the next minute too (the list goes on without). */
export function hiddenTypesOf(vaultApi: string, auth: string | null, f: typeof fetch, search?: URLSearchParams): Promise<string[]> {
  if (search && !unnamed(search)) return Promise.resolve([]);
  const kept = hiddenTypes.get(vaultApi);
  if (kept && kept.at > Date.now() - HIDDEN_FOR_MS) return Promise.resolve(kept.names);
  const running = hiddenAsking.get(vaultApi);
  if (running) return running;
  const p = (async () => {
    let names = kept?.names ?? [];
    try {
      const r = await f(`${vaultApi}/types?hidden=true`, { headers: auth ? { authorization: auth } : {}, signal: AbortSignal.timeout(HIDDEN_WAIT_MS) });
      const rows = r.ok ? await r.json() as unknown : null;
      // (only rows that say they are hidden: an engine that ignored the ask would list every type)
      if (Array.isArray(rows)) names = rows.flatMap((x) => (x && typeof x === "object" && (x as { hidden?: unknown }).hidden === true && typeof (x as { name?: unknown }).name === "string" ? [(x as { name: string }).name] : []));
    } catch { /* kept as it was */ }
    hiddenTypes.set(vaultApi, { names, at: Date.now() });
    return names;
  })().finally(() => hiddenAsking.delete(vaultApi));
  hiddenAsking.set(vaultApi, p);
  return p;
}
const HIDDEN_WAIT_MS = 4000;

/** What makes a list one the hub answers as asked, hidden types and all (core's routes.ts `isUnnamed`), and the one-record reads. */
const UNNAMING = ["tag", "type", "path", "path_prefix", "near[note_id]", "include_hidden", "id"];
const unnamed = (q: URLSearchParams) => !UNNAMING.some((k) => q.has(k));
/** The hidden types an unnamed list still leaves out (a notification too: the shell's Inbox is where it is read, T-668 1.5). */
const UNLISTED = [...BUILTINS.map((b) => b.type).filter((t) => !LISTED_TYPES.has(t)), "guide", "template", "parachute/notification"];

/** A `{add, remove}` change of names: the old `parachute-…` names moved to the same change of types. */
function namesChangeTo34(tags: Record<string, unknown>, types: unknown): { tags: Record<string, unknown>; types?: Record<string, unknown> } {
  const typesOut: Record<string, unknown> = plain(types) ? { ...types } : {};
  const tagsOut: Record<string, unknown> = { ...tags };
  let moved = false;
  for (const side of ["add", "remove"]) {
    const list = strs(tags[side]);
    const go = list.filter(isLegacyParachuteName);
    if (!go.length) continue;
    moved = true;
    tagsOut[side] = list.filter((t) => !isLegacyParachuteName(t));
    typesOut[side] = [...new Set([...strs(typesOut[side]), ...go.map((t) => typeOfLegacy(t)!)])];
  }
  return moved ? { tags: tagsOut, types: typesOut } : { tags };
}

/**
 * A write (in record words) for a schema-34 vault: an old-shape record as the new shape. `target`: for a change to one
 * record, what this session knows of it (its built-in type, and the fields its blob held); `patch`: a change, not a new
 * record. Each item of a batch alike.
 */
export function writeTo34(b: unknown, target: Known | null, patch: boolean, targetOf: (id: string) => Known | null = () => null): unknown {
  if (!plain(b)) return b;
  if (Array.isArray(b.records)) return { ...b, records: b.records.map((x) => writeTo34(x, plain(x) && typeof x.id === "string" ? targetOf(x.id) : null, patch, targetOf)) };
  const out: Record<string, unknown> = { ...b };
  const fields = plain(b.fields) ? b.fields : null;
  const namedTypes = Array.isArray(b.types), namedTags = Array.isArray(b.tags);
  const r = reshape({ types: namedTypes ? b.types : target ? [target.type] : [], tags: namedTags ? b.tags : [], fields: fields ?? {} });
  const typed = typedOf(r.types);
  if (namedTypes || (namedTags && typed && !target)) out.types = r.types;
  if (namedTags) out.tags = r.tags;
  if (plain(b.tags)) Object.assign(out, namesChangeTo34(b.tags, b.types));
  const was: Builtin | null = typed ?? (target ? builtinOf(target.type) : null);
  if (fields && was && (typed?.type === "parachute/held" || carriesBlob(was, fields))) {
    const flat: Record<string, unknown> = { ...r.fields };
    if (typed?.type !== "parachute/held") {
      const now = blobFieldsOf(was, flat);
      // the blob is written whole: what it held before and doesn't now is cleared, never left behind by the merge
      if (patch && target?.current) for (const k of target.current) if (!(k in flat)) flat[k] = null;
      const objects = now.filter((k) => plain(flat[k]));
      if (patch && objects.length) out.replace_fields = [...new Set([...strs(b.replace_fields), ...objects])];
    }
    out.fields = flat;
  }
  return out;
}

/** Does a change to a record name fields an old-shape write of a built-in would carry (so the record's type matters)? */
export const mayCarryBlob = (b: unknown): boolean => plain(b) && plain(b.fields)
  && ["applet", "component", "setup", "bundle", "app", "theme", "frame", "view", "parachute", "pointer", "receipt", "approval", "keys", "allowed"].some((k) => plain((b.fields as Record<string, unknown>)[k]));

/** The shape this session knows a vault keeps, without asking: found already, or remembered on 34; else the old one. */
/** What this device knows of the vault's shape without asking: null when it hasn't been told. */
export const shapeKnown = (vaultApi: string): Shape | null => shapes.get(vaultApi) ?? (rememberedAt(vaultApi) !== null ? "v34" : null);
/** The same vault at another address now (its door moved it): found on 34, it is remembered so there, for a
 *  live query, which asks before anything is read (client.ts followsMove); the first read there still asks the engine. */
export function shapeMoved(from: string, to: string) {
  if (shapeKnown(from) !== "v34" || shapeKnown(to)) return;
  const h = hiddenTypes.get(from);
  remember(to, "v34", versions.get(from) ?? rememberedAt(from));
  if (h) hiddenTypes.set(to, h);
}
/** The shape `include_links` answers in on this vault (T-655 Phase 1, links.ts): grouped from schema 35, as the engine
 *  last said (asked with the vault's shape, `shapeOf`), else as this device remembers it; never read off the links. */
export const linksShapeNow = (vaultApi: string): LinksShape => linksShapeOfVersion(versions.get(vaultApi) ?? rememberedAt(vaultApi));
export const shapeNow = (vaultApi: string): Shape => shapes.get(vaultApi) ?? (rememberedAt(vaultApi) !== null ? "v34" : "legacy");
