// The record door. Core 0.9 serves a vault's records at `/api/records` (record words: `body`, `fields`, `records`,
// `types` beside `tags`), and `/api/notes` goes away in 1.0. surface-client's VaultClient speaks only `/api/notes`, so
// this app hands it a fetch that sends every notes call to the record door instead, in record words, and turns the
// answer back into the note shape the app reads. A hub without the door (0.8) gets the call as it was.
//
//   detect    once per vault: `GET <vault>/api/records?limit=1`. 200 is the door; 404 is no door. Anything
//             else (no network, a refused token) decides nothing: that call goes to /api/notes, and the next one asks
//             again. A missing record is also a 404 on the door, so a 404 is only read as "no door" on this probe. A 405, or a 200
//             that isn't JSON (a proxy's page for any address), is no door too; only a JSON 200 is the door.
//   words     in: content→body, metadata→fields, notes→records, content_edit→body_edit; include_content→include_body,
//             include_metadata→include_fields, content_offset/length→body_offset/length. Out: the reverse, and a
//             record's `types` go back into its `tags` (the door lists a type only under `types`; the app's checks read
//             tags). Only a record's own keys are renamed: what is inside `fields` (manifests, settings, the theme) is
//             never touched.
//   types     on the door a type's name is refused in `tags` ("pass it as types"). So a write that names tags (a list,
//             or a change's {add, remove}) asks the
//             vault which names are types (`GET <vault>/api/types`, kept for the session, asked again when the vault
//             refuses one) and sends those in `types`. A name the vault doesn't know stays a plain tag, as on /api/notes.
//             A name sent in `types` goes as asked (a new name becomes a type); when the vault refuses its kind (a plain
//             tag there, or a shared vault whose types are its owner's to make) it is sent again as a tag. A hub with no
//             door (0.8) has no types: there every name in `types` goes in `tags`.
//   shape     which shape the vault keeps Parachute's own records in, from its engine's `schema_version` (shape.ts),
//             asked beside the door's probe. On a schema-34 vault every records call (and the notes calls sent to it)
//             is turned at this one place: rows unshaped and marked, the platform's tag names asked for as types, old-
//             shape writes reshaped (shape.ts). Any other vault's traffic is as it was.
//   links     a record's `include_links` comes hydrated before schema 35 and grouped from it (links.ts): each record that
//             carries links is marked `links_shape: "v35"` on a vault whose engine says 35 or later, on no other.
//   parents   one record's read carries the parents of its types, `type_parents` (typeParents.ts).
//   untouched everything else under /api (tags, storage, the live query, the vault's info).

import { isBuiltinType } from "./builtins";
import { answerFrom34, forgetShapes, hiddenTypesOf, holdsBuiltin, knownRecord, linksShapeNow, mayCarryBlob, namesOwn, noteOwn, queryTo34, shapeAgain, shapeOf, writeTo34, type Shape } from "./shape";
import type { LinksShape } from "./links";
import { registerVaultForgetter } from "./forget";
import { forgetTypeParents, typesChanged, withParents } from "./typeParents";

type Door = "records" | "notes";
const doors = new Map<string, Door>();
// A vault found to have the door is remembered on this device (a hub doesn't lose it), so a start asks no vault first
// (T-476: that ask, and its preflight, came before every other read). A 404 or 405 on the door forgets it.
const DOORS_KEY = "parachute.doors.v1";
const remembered = (): Record<string, unknown> => { try { const v = JSON.parse(localStorage.getItem(DOORS_KEY) ?? "{}") as unknown; return v && typeof v === "object" ? v as Record<string, unknown> : {}; } catch { return {}; } };
const remember = (vaultApi: string, door: Door | null) => { try { const m = remembered(); if (door === "records") m[vaultApi] = door; else delete m[vaultApi]; localStorage.setItem(DOORS_KEY, JSON.stringify(m)); } catch { /* this session only */ } };
const asking = new Map<string, Promise<Door | null>>();

/** What this session found out about each vault (for tests). */
export const doorsKnown = () => new Map(doors);
export const forgetDoors = () => { doors.clear(); asking.clear(); typeNames.clear(); forgetShapes(); forgetTypeParents(); try { localStorage.removeItem(DOORS_KEY); } catch { /* none kept */ } };

/** Forget remembered record-door entries for one vault (or its whole hub when last vault on hub). */
export function forgetVaultDoor(vaultApi: string, origin: string, isLastVaultOnHub: boolean) {
  const match = (k: string) => k === vaultApi || (isLastVaultOnHub && (k === origin || k.startsWith(`${origin}/`)));
  for (const k of [...doors.keys()]) if (match(k)) doors.delete(k);
  for (const k of [...asking.keys()]) if (match(k)) asking.delete(k);
  for (const k of [...typeNames.keys()]) if (match(k)) typeNames.delete(k);
  if (typeof localStorage === "undefined") return;
  const m = remembered();
  let changed = false;
  for (const k of Object.keys(m)) if (match(k)) { delete m[k]; changed = true; }
  if (changed || localStorage.getItem(DOORS_KEY) !== null) {
    if (Object.keys(m).length) localStorage.setItem(DOORS_KEY, JSON.stringify(m));
    else localStorage.removeItem(DOORS_KEY);
  }
}

registerVaultForgetter("doors", (scope) => {
  forgetVaultDoor(scope.vaultApi, scope.origin, scope.isLastVaultOnHub);
});

/** Each vault's type names, as last read from its `/api/types`. */
const typeNames = new Map<string, Promise<Set<string>>>();
function typesOf(vaultApi: string, auth: string | null, f: typeof fetch, fresh = false): Promise<Set<string>> {
  const known = typeNames.get(vaultApi);
  if (known && !fresh) return known;
  const p = (async () => {
    const r = await f(`${vaultApi}/types`, { headers: auth ? { authorization: auth } : {} });
    if (!r.ok) throw new Error(`types: ${r.status}`);
    const rows = (await r.json()) as { name?: unknown; kind?: unknown }[];
    // a schema-34 vault lists types only, with no `kind` on its rows (§8.4): each is a type
    return new Set(rows.filter((x) => (x?.kind === "type" || x?.kind === undefined) && typeof x?.name === "string").map((x) => x.name as string));
  })();
  typeNames.set(vaultApi, p);
  p.catch(() => { if (typeNames.get(vaultApi) === p) typeNames.delete(vaultApi); });
  return p;
}
/** A write's tags split into the vault's types and its plain tags (each item of a batch too). */
export function splitTypes(b: unknown, types: Set<string>): unknown {
  if (!plain(b)) return b;
  const out: Record<string, unknown> = { ...b };
  if (Array.isArray(b.tags)) {
    // a name already in `types` on this write (e.g. from `fields.opens` on a fresh vault before /api/types defines it)
    // must not stay duplicated in `tags`, or core 0.9 refuses it with 422 `tag_kind`
    const declared = new Set(Array.isArray(b.types) ? (b.types as unknown[]).filter((t): t is string => typeof t === "string") : []);
    const isType = (t: string) => types.has(t) || declared.has(t) || isBuiltinType(t);
    const named = (b.tags as unknown[]).filter((t): t is string => typeof t === "string");
    const asTypes = named.filter(isType);
    if (asTypes.length) {
      out.tags = (b.tags as unknown[]).filter((t) => !(typeof t === "string" && isType(t)));
      out.types = [...new Set([...(Array.isArray(b.types) ? (b.types as unknown[]) : []), ...asTypes])];
    }
  }
  // a change's {add, remove} (PATCH): each side split the same way, into `types: {add, remove}`
  if (plain(b.tags) && !Array.isArray(b.tags)) {
    const was = b.tags as Record<string, unknown>;
    const had = plain(b.types) ? (b.types as Record<string, unknown>) : {};
    const tagsOut: Record<string, unknown> = {}, typesOut: Record<string, unknown> = { ...had };
    let moved = false;
    for (const side of ["add", "remove"]) {
      const list = Array.isArray(was[side]) ? (was[side] as unknown[]) : null;
      if (!list) { if (was[side] !== undefined) tagsOut[side] = was[side]; continue; }
      const asTypes = list.filter((t): t is string => typeof t === "string" && types.has(t));
      const rest = list.filter((t) => !(typeof t === "string" && types.has(t)));
      if (rest.length || !asTypes.length) tagsOut[side] = rest;
      if (asTypes.length) { moved = true; typesOut[side] = [...new Set([...(Array.isArray(had[side]) ? (had[side] as unknown[]) : []), ...asTypes])]; }
    }
    if (moved) { out.tags = tagsOut; out.types = typesOut; }
  }
  if (Array.isArray(b.records)) out.records = b.records.map((x) => splitTypes(x, types));
  return out;
}
const namesTags = (b: unknown): boolean => plain(b) && (Array.isArray(b.tags) || plain(b.tags) || Array.isArray(b.types) || plain(b.types) || (Array.isArray(b.records) && b.records.some(namesTags)));

const strings = (x: unknown): string[] => (Array.isArray(x) ? x.filter((t): t is string => typeof t === "string") : []);
/** Each `types` name moved to `tags` unless `keep` says it stays a type (each side of a change, each item of a batch).
 *  `items`: the batch's key (`records` on the door, `notes` on /api/notes). */
function typesToTags(b: unknown, keep: (t: string) => boolean, items: "records" | "notes"): unknown {
  if (!plain(b)) return b;
  const out: Record<string, unknown> = { ...b };
  if (Array.isArray(b.types)) {
    const all = strings(b.types), go = all.filter((t) => !keep(t));
    if (go.length) {
      const stay = all.filter(keep);
      if (stay.length) out.types = stay; else delete out.types;
      out.tags = [...new Set([...strings(b.tags), ...go])];
    }
  } else if (plain(b.types)) {
    const had = b.types as Record<string, unknown>, was = plain(b.tags) ? (b.tags as Record<string, unknown>) : {};
    const typesOut: Record<string, unknown> = {}, tagsOut: Record<string, unknown> = { ...was };
    let moved = false;
    for (const side of ["add", "remove"]) {
      if (had[side] === undefined) continue;
      const all = strings(had[side]), go = all.filter((t) => !keep(t)), stay = all.filter(keep);
      if (stay.length || !go.length) typesOut[side] = stay;
      if (go.length) { moved = true; tagsOut[side] = [...new Set([...strings(was[side]), ...go])]; }
    }
    if (moved) { if (Object.keys(typesOut).length) out.types = typesOut; else delete out.types; out.tags = tagsOut; }
  }
  if (Array.isArray(b[items])) out[items] = (b[items] as unknown[]).map((x) => typesToTags(x, keep, items));
  return out;
}
/** A write for a hub with no types (0.8, no record door): every name is a tag there, and a `types` it doesn't know is
 *  dropped, so each goes in `tags`. */
export const typesAsTags = (b: unknown): unknown => typesToTags(b, () => false, "notes");
/** A write the vault refused for a name's kind (422 `tag_kind`): each name as the vault holds it now. A type goes in
 *  `types` only when the vault lists it as one; any other (a plain tag already, or one a member of a shared vault may
 *  not make a type) goes as a tag. The same names on the same record: only their kind changes. */
export const asTheVaultHolds = (b: unknown, types: Set<string>): unknown => splitTypes(typesToTags(b, (t) => types.has(t) || isBuiltinType(t), "records"), types);

const NOTES = /^(.*\/api)\/notes(\/.*)?$/;
const QUERY_IN: Record<string, string> = { include_content: "include_body", include_metadata: "include_fields", content_offset: "body_offset", content_length: "body_length" };
const BODY_IN: Record<string, string> = { content: "body", metadata: "fields", notes: "records", content_edit: "body_edit" };
const KEYS_OUT: Record<string, string> = { body: "content", fields: "metadata", record_id: "note_id", record_path: "note_path", body_total_length: "content_total_length", body_next_offset: "content_next_offset", body_offset: "content_offset", body_length: "content_length" };

const plain = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

/** A JSON request body in record words (top level, and each item of a batch). */
export function bodyIn(b: unknown): unknown {
  if (!plain(b)) return b;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(b)) out[BODY_IN[k] ?? k] = k === "notes" && Array.isArray(v) ? v.map(bodyIn) : v;
  return out;
}

/** One record, as a note: its own keys renamed, its types among its tags, nothing inside `fields` touched. `type_parents` is
 *  the app's own word (typeParents.ts): never taken from the door's answer. */
function noteOut(r: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r)) if (k !== "type_parents") out[KEYS_OUT[k] ?? k] = v;
  if (Array.isArray(r.types)) {
    const tags = Array.isArray(r.tags) ? r.tags : [];
    out.tags = [...new Set([...(r.types as unknown[]), ...tags])];
  }
  return out;
}
/** A JSON answer from the record door, in note words: a record, a list of them, or `{records, next_cursor, …}`. */
export function answerOut(a: unknown): unknown {
  if (Array.isArray(a)) return a.map((x) => (plain(x) ? noteOut(x) : x));
  if (!plain(a)) return a;
  if (Array.isArray(a.records)) { const { records, ...rest } = a; return { ...rest, notes: answerOut(records) }; }
  return typeof a.id === "string" ? noteOut(a) : a;
}

/** The URL of a notes call on the record door, its query in record words. */
export function urlIn(url: string): string {
  const u = new URL(url);
  const m = NOTES.exec(u.pathname);
  if (!m) return url;
  u.pathname = `${m[1]}/records${m[2] ?? ""}`;
  const q = new URLSearchParams();
  for (const [k, v] of u.searchParams) q.append(QUERY_IN[k] ?? k, v);
  u.search = q.toString();
  return u.toString();
}

/** Does this vault have the record door? Asked once per vault; null when the answer said nothing either way. */
function doorOf(vaultApi: string, headers: HeadersInit | undefined, f: typeof fetch): Promise<Door | null> {
  const known = doors.get(vaultApi) ?? (remembered()[vaultApi] === "records" ? "records" : undefined);
  if (known) { doors.set(vaultApi, known); return Promise.resolve(known); }
  const running = asking.get(vaultApi);
  if (running) return running;
  const p = (async () => {
    try {
      const auth = new Headers(headers).get("authorization");
      const r = await f(`${vaultApi}/records?limit=1`, { headers: auth ? { authorization: auth } : {} });
      const isJson = (r.headers.get("content-type") ?? "").includes("json");
      // no door: a 404 or 405 for the route, or a page that isn't JSON (a proxy's answer for any address)
      const door: Door | null = r.ok && isJson ? "records" : r.status === 404 || r.status === 405 || (r.ok && !isJson) ? "notes" : null;
      // a page reached through a redirect (a sign-in portal) says nothing about this hub for good
      if (door && !(door === "notes" && r.redirected)) { doors.set(vaultApi, door); remember(vaultApi, door); }
      return door;
    } catch { return null; }
  })().finally(() => asking.delete(vaultApi));
  asking.set(vaultApi, p);
  return p;
}

const RECORDS = /^(.*\/api)\/records(\/.*)?$/;
/** One tag's definition: `GET <api>/tags/<name>`. */
const TAG = /^(.*\/api)\/tags\/([^/]+)$/;
/** The vault's types, or one of them (a type was a tag before schema 34). */
const TYPES = /^(.*\/api)\/(?:types|tags)(?:\/.*)?$/;
/** A tag's definition read: where the vault keeps a type's at `/types/<name>` and refuses it here (schema 34,
 *  `use_types_endpoint`), it is read there and answered in the tag's shape (`tag` beside the type's `name`). */
async function tagRead(u: URL, api: string, name: string, input: RequestInfo | URL, init: RequestInit | undefined, base: typeof fetch): Promise<Response> {
  const res = await base(input, init);
  if (res.ok || !isJson(res)) return res;
  const why = await res.clone().json().catch(() => null) as { error_type?: unknown } | null;
  if (why?.error_type !== "use_types_endpoint") return res;
  const at = `${u.origin}${api}/types/${name}`;
  const typed = await base(input instanceof Request ? new Request(at, input) : at, init);
  if (!typed.ok || !isJson(typed)) return typed;
  const def = await typed.json() as Record<string, unknown>;
  return new Response(JSON.stringify({ ...def, tag: typeof def.name === "string" ? def.name : name }), { status: 200, headers: { "content-type": "application/json" } });
}
const methodOf = (input: RequestInfo | URL, init?: RequestInit) => (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
const isJson = (r: Response) => (r.headers.get("content-type") ?? "").includes("json");

/** What a schema-34 vault holds of one record, read now: its built-in type and the fields its blob held (shape.ts). */
async function learn(vaultApi: string, id: string, auth: string | null, f: typeof fetch) {
  try {
    const r = await f(`${vaultApi}/records/${encodeURIComponent(id)}?include_body=false`, { headers: auth ? { authorization: auth } : {} });
    if (r.ok && isJson(r)) answerFrom34(await r.json(), vaultApi);
  } catch { /* not known: written as it is */ }
  return knownRecord(vaultApi, id);
}

/** A write in record words for a schema-34 vault (shape.ts writeTo34), the record it changes looked up when needed. */
async function writeFor34(json: unknown, method: string, rest: string | undefined, vaultApi: string, auth: string | null, f: typeof fetch): Promise<unknown> {
  const patch = method === "PATCH";
  const one = patch && rest && /^\/[^/]+$/.test(rest) ? decodeURIComponent(rest.slice(1)) : null;
  const target = one ? knownRecord(vaultApi, one) ?? (mayCarryBlob(json) ? await learn(vaultApi, one, auth, f) : null) : null;
  // a batch of changes: each item's record, as this session read it
  if (patch && plain(json) && Array.isArray(json.records)) {
    for (const x of json.records) if (plain(x) && typeof x.id === "string" && !knownRecord(vaultApi, x.id) && mayCarryBlob(x)) await learn(vaultApi, x.id, auth, f);
  }
  return writeTo34(json, target, patch, (id) => knownRecord(vaultApi, id));
}

/** The shape a call is made in. A write of Parachute's own records on a vault not known to be on 34 asks the engine
 *  first (it may have moved to 34 since); with no answer the write isn't sent (null): never guessed. */
async function shapeForCall(vaultApi: string, auth: string | null, f: typeof fetch, json: unknown, method: string, rest: string | undefined): Promise<Shape | null> {
  const s = await shapeOf(vaultApi, auth, f);
  let id: string | null = null;
  try { id = method !== "GET" && rest && /^\/[^/]+$/.test(rest) ? decodeURIComponent(rest.slice(1)) : null; } catch { /* not an id: as it is */ }
  return s === "v34" || !namesOwn(json, vaultApi, id) ? s : shapeAgain(vaultApi, auth, f);
}
const shapeUnknown = () => new Response(JSON.stringify({ error: "the vault didn't say how it keeps Parachute's own records: nothing was written; try again", error_type: "vault_shape_unknown" }),
  { status: 503, headers: { "content-type": "application/json" } });

/** Each record of an answer that carries `links`, marked with the shape they come in (T-655, links.ts): `links_shape:
 *  "v35"` on a vault whose engine says schema 35 or later, and no mark on any other, whatever a row says itself. */
export function linksMarked(a: unknown, shape: LinksShape): unknown {
  if (Array.isArray(a)) return a.map((x) => linksMarked(x, shape));
  if (!a || typeof a !== "object") return a;
  const r = a as Record<string, unknown>;
  for (const k of ["records", "notes"]) if (Array.isArray(r[k])) return { ...r, [k]: linksMarked(r[k], shape) };
  if (typeof r.id !== "string" || !("links" in r || "links_shape" in r)) return a;
  const { links_shape: _said, ...rest } = r;
  return shape === "v35" ? { ...rest, links_shape: "v35" } : rest;
}

/** Does an answer carry a record whose links come in the other shape (an array is hydrated, an object grouped)? Only a
 *  reason to ask the engine again: what it says, not this, decides how they are read. */
function linksOtherThan(a: unknown, shape: LinksShape): boolean {
  if (Array.isArray(a)) return a.some((x) => linksOtherThan(x, shape));
  if (!a || typeof a !== "object") return false;
  const r = a as Record<string, unknown>;
  for (const k of ["records", "notes"]) if (Array.isArray(r[k])) return linksOtherThan(r[k], shape);
  if (!("links" in r) || r.links === null || typeof r.links !== "object") return false;
  return Array.isArray(r.links) ? shape === "v35" : shape === "hydrated";
}

/** A JSON answer as the app reads it: on a schema-34 vault each record unshaped (shape.ts), and `out` after. A vault
 *  believed older that answers with a built-in type is asked again (it may have moved to 34 while the app ran). */
async function answered(res: Response, v34: boolean, vaultApi: string, out: (a: unknown) => unknown | Promise<unknown>, again: () => Promise<Shape | null>): Promise<Response> {
  if ([204, 205, 304].includes(res.status) || !isJson(res)) return res;
  const text = await res.text();
  let body = text;
  try {
    const a = JSON.parse(text) as unknown;
    if (res.ok) noteOwn(vaultApi, a);
    const now34 = v34 || (res.ok && holdsBuiltin(a) && (await again()) === "v34");
    // links in the other shape than the one the vault was last known in (it moved to 35, or was restored below it, since
    // this device asked): the engine is asked again, and its answer decides, as for a built-in type above
    if (res.ok && linksOtherThan(a, linksShapeNow(vaultApi))) await again();
    body = JSON.stringify(await out(linksMarked(now34 && res.ok ? answerFrom34(a, vaultApi) : a, linksShapeNow(vaultApi))));
  } catch { /* not JSON after all */ }
  const headers = new Headers(res.headers);
  headers.delete("content-length"); headers.delete("content-encoding");
  return new Response(body, { status: res.status, statusText: res.statusText, headers });
}

/** A fetch for VaultClient: notes calls go through the record door where the hub has one; on a schema-34 vault, records
 *  calls (and the notes calls sent to it) read and write Parachute's own records in that vault's shape. */
export function recordsFetch(base: typeof fetch = (...a) => fetch(...a)): typeof fetch {
  return async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    let u: URL;
    try { u = new URL(url); } catch { return base(input, init); }
    // (a Request carries its own headers; init's, when given, are what is sent)
    const auth = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)).get("authorization");
    const m = NOTES.exec(u.pathname);
    if (!m) {
      // a records call made as it is (the Vault applet's module, imports, moves): turned only on a schema-34 vault
      const rm = RECORDS.exec(u.pathname);
      if (!rm) {
        const tm = TAG.exec(u.pathname), changed = methodOf(input, init) !== "GET" ? TYPES.exec(u.pathname) : null;
        if (changed) return base(input, init).finally(() => typesChanged(`${u.origin}${changed[1]}`));
        return tm && methodOf(input, init) === "GET" ? tagRead(u, tm[1], tm[2], input, init, base) : base(input, init);
      }
      const vaultApi = `${u.origin}${rm[1]}`;
      const again = () => shapeAgain(vaultApi, auth, base);
      let sent: unknown;
      if (typeof init?.body === "string" && init.body) { try { sent = JSON.parse(init.body); } catch { /* not JSON: as it is */ } }
      const shape = await shapeForCall(vaultApi, auth, base, sent, methodOf(input, init), rm[2]);
      if (!shape) return shapeUnknown();
      if (shape !== "v34") return answered(await base(input, init), false, vaultApi, (a) => a, again);
      const q = new URL(url);
      const rlist = !rm[2] && methodOf(input, init) === "GET";
      q.search = queryTo34(q.searchParams, rlist, rlist ? await hiddenTypesOf(vaultApi, auth, base, q.searchParams) : []).toString();
      let body = init?.body;
      if (typeof body === "string" && body) {
        try { body = JSON.stringify(await writeFor34(JSON.parse(body), methodOf(input, init), rm[2], vaultApi, auth, base)); } catch { /* not JSON: as it is */ }
      }
      return answered(await base(input instanceof Request ? new Request(q.toString(), input) : q.toString(), { ...init, ...(body !== undefined ? { body } : {}) }), true, vaultApi, (a) => a, again);
    }
    const vaultApi = `${u.origin}${m[1]}`;
    const door = await doorOf(vaultApi, init?.headers, base);
    if (door === "notes" && typeof init?.body === "string" && init.body) {
      let b: unknown;
      try { b = JSON.parse(init.body); } catch { return base(input, init); }
      return base(input, { ...init, body: JSON.stringify(typesAsTags(b)) });
    }
    if (door !== "records") return base(input, init);
    // a hub with no record door (0.8) keeps the old shape: only a vault with the door is asked
    let json: unknown = undefined;
    if (typeof init?.body === "string" && init.body) { try { json = bodyIn(JSON.parse(init.body)); } catch { /* not JSON: as it is */ } }
    const shape = await shapeForCall(vaultApi, auth, base, json, methodOf(input, init), m[2]);
    if (!shape) return shapeUnknown();
    const v34 = shape === "v34";
    if (v34 && json !== undefined) json = await writeFor34(json, methodOf(input, init), m[2], vaultApi, auth, base);
    let target = urlIn(url);
    if (v34) {
      const list = !m[2] && methodOf(input, init) === "GET";
      const t = new URL(target); t.search = queryTo34(t.searchParams, list, list ? await hiddenTypesOf(vaultApi, auth, base, t.searchParams) : []).toString(); target = t.toString();
    }
    const send = async (fresh: boolean) => {
      let body = init?.body;
      if (json !== undefined && namesTags(json)) {
        const types = await typesOf(vaultApi, auth, base, fresh).catch(() => new Set<string>());
        body = JSON.stringify(fresh ? asTheVaultHolds(json, types) : splitTypes(json, types));
      } else if (json !== undefined) body = JSON.stringify(json);
      return base(target, { ...init, body });
    };
    let res = await send(false);
    // the door gone from a hub this device remembered it on (no route: a 405, or a 404 that isn't the door's own JSON "no
    // such record"): asked again next time
    if (res.status === 405 || (res.status === 404 && !isJson(res))) { doors.delete(vaultApi); remember(vaultApi, null); }
    // a name became a type since the vault's types were read, or a name sent as a type the vault holds as a tag (or won't
    // let this caller make one): read them again, and send each name as the vault holds it, once
    if (res.status >= 400 && res.status < 500 && namesTags(json)) {
      const why = (await res.clone().json().catch(() => null)) as { error_type?: string } | null;
      if (why?.error_type === "tag_kind") res = await send(true);
    }
    const one = methodOf(input, init) === "GET" ? (a: unknown) => withParents(answerOut(a), vaultApi, auth, base) : answerOut;
    return answered(res, v34, vaultApi, one, () => shapeAgain(vaultApi, auth, base));
  };
}
