// A schema-34 vault for tests (T-643): the network faked as the engine core 0.9.2 is specified to be
// (DESIGN-TYPE-SYSTEM §2.6, §4.3, §5.1), with only the rules the app's reads and writes meet. Records in record words,
// `types` beside `tags`; `GET /api/vault` says `schema_version: 34`; `?type=` and `?tag=` match any of a comma list;
// a change's `fields` is a JSON merge patch (RFC 7386) with `replace_fields`. It refuses what a schema-34 engine refuses
// and the app must never send: an old `parachute-…` name, or a built-in record whose blob wasn't moved to the top level.
// Records can be planted directly (`plant`), as an AI with a write key could. Links (`link`) come back with
// `?include_links=true` as the engine of each schema sends them (T-655): every link hydrated with both ends' summaries
// below 35; from 35 grouped by relationship (D11: `{relationship, via, label?, count, more?, items[≤5]}`, at most 12
// groups each way, then `also`), each far end in brief, and a link whose words name no record by its words alone.
// As core sends them (T-1256, so the bench draws and saves as a real vault does): every record carries `createdAt` and
// `updatedAt` beside the snake-case pair (the app's client reads the camel ones, and a save's `if_updated_at` is one);
// a list takes `search` (a word in its path, body or text fields), `order_by` (`updated_at`, `created_at`, `path` or a
// field) with `sort`, then `offset` and `limit`; a `tag` asked matches a record's types too (a type is a kind of tag,
// so `queryRecords({ type })` finds them); `GET /types` counts each type's records; a list's field filters (`meta[field]`,
// `meta[field][op]`, or the JSON `metadata`) narrow it; and a write is stamped a second after the last, on a real clock.
import { BUILTINS, isBuiltinType } from "./builtins";

export type FakeRecord = { id: string; path: string; body: string; extension?: string; types: string[]; tags: string[]; fields: Record<string, unknown>; created_at: string; updated_at: string };
const plain = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function mergePatch(target: unknown, patch: unknown): unknown {
  if (!plain(patch)) return patch;
  const out: Record<string, unknown> = plain(target) ? { ...target } : {};
  for (const [k, v] of Object.entries(patch)) { if (v === null) delete out[k]; else out[k] = mergePatch(out[k], v); }
  return out;
}
/** The fake's clock starts here; each write is a second after the one before. */
const CLOCK_START = Date.parse("2026-12-08T10:00:00.000Z");

type FieldTest = (fields: Record<string, unknown>) => boolean;
/** A field value against a filter's: as numbers when both are, else as text (dates as "2026-12-19" order as text). */
const compare = (have: unknown, want: unknown) => {
  const a = typeof have === "number" ? have : typeof have === "string" && have.trim() && Number.isFinite(Number(have)) ? Number(have) : NaN;
  const b = typeof want === "number" ? want : typeof want === "string" && want.trim() && Number.isFinite(Number(want)) ? Number(want) : NaN;
  if (!Number.isNaN(a) && !Number.isNaN(b)) return a - b;
  const x = String(have), y = String(want);
  return x < y ? -1 : x > y ? 1 : 0;
};
const present = (v: unknown) => v !== undefined && v !== null;
/** One filter on one field, as core reads it: `eq` (the bare value), `ne`, `gt`, `gte`, `lt`, `lte`, `exists`, `in`,
 *  `not_in`. A field the record lacks passes only `exists: false`, `ne` and `not_in`. */
function fieldTest(field: string, op: string, want: unknown): FieldTest {
  const list = (Array.isArray(want) ? want : [want]);
  return (fields) => {
    const have = fields[field];
    switch (op) {
      case "exists": return present(have) === (want === true || want === "true");
      case "ne": return !present(have) || compare(have, want) !== 0;
      case "not_in": return !present(have) || !list.some((w) => compare(have, w) === 0);
      case "in": return present(have) && list.some((w) => compare(have, w) === 0);
      case "gt": return present(have) && compare(have, want) > 0;
      case "gte": return present(have) && compare(have, want) >= 0;
      case "lt": return present(have) && compare(have, want) < 0;
      case "lte": return present(have) && compare(have, want) <= 0;
      default: return present(have) && compare(have, want) === 0;
    }
  };
}
/** A list's field filters: the query words `meta[field]`, `meta[field][op]` and `meta[field][in][]` (as the applet's
 *  vault module asks), and the JSON form `metadata={"field":{"op":value}}` (as the vaults door asks). */
function fieldFilters(q: URLSearchParams): FieldTest[] {
  const out: FieldTest[] = [];
  const lists = new Map<string, unknown[]>();
  for (const [k, v] of q) {
    const m = /^meta\[([^\]]+)\](?:\[([a-z_]+)\](\[\])?)?$/.exec(k);
    if (!m) continue;
    if (m[3]) { const key = `${m[1]}\u0000${m[2]}`; lists.set(key, [...(lists.get(key) ?? []), v]); }
    else out.push(fieldTest(m[1], m[2] ?? "eq", v));
  }
  for (const [key, vs] of lists) { const [field, op] = key.split("\u0000"); out.push(fieldTest(field, op, vs)); }
  const json = q.get("metadata");
  if (json) {
    const m = JSON.parse(json) as Record<string, unknown>;
    for (const [field, f] of Object.entries(m)) {
      if (plain(f)) for (const [op, want] of Object.entries(f)) out.push(fieldTest(field, op, want));
      else out.push(fieldTest(field, "eq", f));
    }
  }
  return out;
}

const BLOBS = new Map(BUILTINS.filter((b) => b.blob).map((b) => [b.type, b.blob!.name]));

/** `schema`: what `GET /api/vault` says, or null for an engine that says nothing (before 0.9.2). */
/** `o.unknown`: built-in types this engine doesn't declare yet (a core from before them refuses each, written or asked
 *  for, `reserved_namespace`, as core's tag-kind.ts does); `o.oldShape`: an engine from before schema 34, which keeps the
 *  old shape (a `parachute-…` tag and its blob are a plain tag and a field there). */
export function fakeV34(origin = "https://hub.example", vault = "home", schema: number | null | "down" = 34, o: { unknown?: readonly string[]; oldShape?: boolean } = {}) {
  const api = `${origin}/vault/${vault}/api`;
  const records = new Map<string, FakeRecord>();
  const seen: string[] = [];
  /** Types the person hid (`PUT /types/<name> {hidden: true}`); every built-in is hidden too, as on core 34. */
  const hidden = new Set<string>();
  let n = 0, clock = 0;
  // a write a second, on a real clock (the 61st is 10:01:00, never "10:00:60", which no Date reads)
  const stamp = () => new Date(CLOCK_START + clock++ * 1000).toISOString();
  /** Why this engine refuses the record, or null. */
  const refusal = (r: Pick<FakeRecord, "types" | "tags" | "fields">): string | null => {
    if (o.oldShape) return null;
    const unknownType = r.types.find((t) => o.unknown?.includes(t));
    if (unknownType) return `reserved_namespace: "${unknownType}" is in the reserved "parachute" namespace`;
    if (r.tags.some((t) => /^parachute/i.test(t))) return `old_name: ${r.tags.find((t) => /^parachute/i.test(t))} (use types)`;
    const typed = r.types.filter(isBuiltinType);
    if (typed.length > 1) return "two built-in types";
    const blob = typed[0] && BLOBS.get(typed[0]);
    // a blob left nested (its object under its old field name) doesn't fit the type's declared fields
    if (blob && plain(r.fields[blob]) && typed[0] !== "parachute/allowed") return `record_fails_type: ${typed[0]} has no field ${blob}`;
    if (typed[0] === "parachute/allowed" && plain(r.fields.allowed)) return "record_fails_type: parachute/allowed.allowed is a boolean";
    // §4.3: the carried Allow's subject and an approval's are one string
    if ((typed[0] === "parachute/allowed" || typed[0] === "parachute/approval") && "subject" in r.fields && typeof r.fields.subject !== "string") return `record_fails_type: ${typed[0]}.subject is a string`;
    // §4.3: settings name these not_new and hidden_vaults
    if (typed[0] === "parachute/settings" && ("notNew" in r.fields || "hiddenVaults" in r.fields)) return "record_fails_type: parachute/settings has not_new and hidden_vaults";
    return null;
  };
  const plant = (r: Partial<FakeRecord> & { path: string }): FakeRecord => {
    const at = stamp();
    const rec: FakeRecord = { id: `r${++n}`, body: "", types: [], tags: [], fields: {}, created_at: r.updated_at ?? at, updated_at: at, ...r };
    records.set(rec.id, rec);
    return rec;
  };
  const list = (q: URLSearchParams) => {
    const any = (k: string) => (q.get(k) ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    const types = any("type"), tags = any("tag"), noTypes = any("exclude_type"), noTags = any("exclude_tag");
    const prefix = q.get("path_prefix") ?? q.get("pathPrefix"), id = q.get("id");
    // core's routes.ts isUnnamed: a list that names nothing leaves out the records of hidden types
    const unnamed = !types.length && !tags.length && !prefix && !q.get("path") && q.get("include_hidden") !== "true";
    const isHidden = (t: string) => t.startsWith("parachute/") || hidden.has(t);
    // a tag asked matches a record's types too: on the engine a type is a kind of tag (the app asks a type as a tag)
    const tagged = (r: FakeRecord, t: string) => r.tags.includes(t) || r.types.includes(t);
    const words = (q.get("search") ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean);
    const text = (r: FakeRecord) => [r.path, r.body, ...Object.values(r.fields).filter((v) => typeof v === "string")].join("\n").toLowerCase();
    const where = fieldFilters(q);
    const found = [...records.values()].filter((r) => (!id || r.id === id) && !(unnamed && !id && r.types.some(isHidden)) && (!prefix || r.path.startsWith(prefix))
      && (!types.length || types.some((t) => r.types.includes(t))) && (!tags.length || tags.some((t) => tagged(r, t)))
      && !noTypes.some((t) => r.types.includes(t)) && !noTags.some((t) => tagged(r, t))
      && words.every((w) => text(r).includes(w)) && where.every((w) => w(r.fields)));
    const by = q.get("order_by"), sort = q.get("sort");
    if (by || sort) {
      const key = by ?? "created_at";
      const of = (r: FakeRecord): unknown => (key === "updated_at" || key === "created_at" ? r[key] : key === "path" ? r.path : r.fields[key]);
      const cmp = (a: unknown, b: unknown) => (a === b ? 0 : a === undefined || a === null ? 1 : b === undefined || b === null ? -1
        : typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b)));
      // (as core: asc unless asked desc; a record without the field goes last either way)
      const desc = sort === "desc";
      found.sort((a, b) => { const x = of(a), y = of(b); const missing = x === undefined || x === null || y === undefined || y === null; return missing ? cmp(x, y) : desc ? cmp(y, x) : cmp(x, y); });
    }
    const offset = Math.max(0, Number(q.get("offset")) || 0), limit = Number(q.get("limit")) || Infinity;
    return found.slice(offset, offset + limit);
  };
  /** Links as stored: written on `from`, bound to `to` (null: no record answers to its words). */
  const links: { from: string; to: string | null; relationship: string; via: "body" | "field" | "link"; written: string; metadata?: Record<string, unknown> }[] = [];
  const link = (from: FakeRecord, to: FakeRecord | null, relationship = "wikilink", o: { via?: "body" | "field" | "link"; written?: string; metadata?: Record<string, unknown> } = {}) =>
    links.push({ from: from.id, to: to?.id ?? null, relationship, via: o.via ?? (relationship === "wikilink" ? "body" : "field"), written: o.written ?? to?.path ?? "?", ...(o.metadata ? { metadata: o.metadata } : {}) });
  const summary = (r: FakeRecord) => ({ id: r.id, path: r.path, fields: r.fields, tags: r.tags, types: r.types, createdAt: r.created_at, updatedAt: r.updated_at });
  const titled = (r: FakeRecord) => (typeof r.fields.title === "string" ? r.fields.title : undefined);
  /** The links of one record, in this engine's shape. */
  const linksFor = (r: FakeRecord) => {
    const mine = links.filter((l) => l.from === r.id || l.to === r.id);
    if (typeof schema !== "number" || schema < 35) return mine.filter((l) => l.to).map((l) => ({ sourceId: l.from, targetId: l.to, relationship: l.relationship, metadata: l.metadata ?? {}, createdAt: r.updated_at, sourceNote: summary(records.get(l.from)!), targetNote: summary(records.get(l.to!)!) }));
    const side = (dir: "out" | "in") => {
      const rows = mine.filter((l) => (dir === "out" ? l.from === r.id : l.to === r.id && l.from !== r.id));
      const by = new Map<string, typeof rows>();
      for (const l of rows) { const k = `${l.relationship}\u0000${l.via}`; by.set(k, [...(by.get(k) ?? []), l]); }
      const groups = [...by.values()].sort((a, b) => b.length - a.length).map((ls) => ({
        relationship: ls[0].relationship, via: ls[0].via, count: Math.min(ls.length, 100), ...(ls.length > 5 ? { more: true } : {}),
        items: ls.slice(0, 5).map((l) => { const far = records.get((dir === "out" ? l.to : l.from) ?? ""); return far
          ? { id: far.id, path: far.path, ...(titled(far) ? { title: titled(far) } : {}), ...(far.types.length ? { types: far.types } : {}), written: l.written, state: "bound", ...(l.metadata ? { metadata: l.metadata } : {}) }
          : { id: null, written: l.written, state: "missing" }; }),
      }));
      return { groups: groups.slice(0, 12), also: Math.max(0, groups.length - 12) };
    };
    const o = side("out"), i = side("in");
    return { out: o.groups, in: i.groups, ...(o.also || i.also ? { also: { out: { relationships: o.also }, in: { relationships: i.also } } } : {}) };
  };
  const out = (r: FakeRecord, q?: URLSearchParams) => ({ ...r, createdAt: r.created_at, updatedAt: r.updated_at, ...(q?.get("include_fields") === "false" ? { fields: undefined } : {}), ...(q?.get("include_links") === "true" ? { links: linksFor(r) } : {}) });
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const method = (init?.method ?? "GET").toUpperCase();
    const at = url.pathname.slice(`/vault/${vault}/api`.length);
    seen.push(`${method} ${at}${url.search}`);
    const body = typeof init?.body === "string" && init.body ? JSON.parse(init.body) as Record<string, unknown> : null;
    if (at === "/vault" && schema === "down") return json(503, { error: "down" });
    if (at === "/vault" && vaultDelay) await new Promise((r) => setTimeout(r, vaultDelay));
    if (at === "/vault") return json(200, { name: vault, description: null, ...(schema === null ? {} : { schema_version: schema }) });
    if (at === "/types" && url.searchParams.get("hidden") === "true") return json(200, [...hidden].map((name) => ({ name, hidden: true })));
    if (at === "/types") {
      const counts = new Map<string, number>();
      for (const r of records.values()) for (const t of new Set(r.types)) counts.set(t, (counts.get(t) ?? 0) + 1);
      return json(200, [...counts].map(([name, count]) => ({ name, count })));
    }
    if (at === "/records" && method === "GET") {
      const asked = (url.searchParams.get("type") ?? "").split(",").map((t) => t.trim());
      const unknownType = asked.find((t) => o.unknown?.includes(t));
      if (unknownType) return json(422, { error: `"${unknownType}" is in the reserved "parachute" namespace`, error_type: "reserved_namespace" });
      // (as core: a list leaves bodies out unless asked)
      return json(200, list(url.searchParams).map((r) => out(r, url.searchParams)).map((r) => (url.searchParams.get("include_body") === "true" || url.searchParams.has("id") ? r : { ...r, body: undefined })));
    }
    if (at === "/records" && method === "POST") {
      const items = Array.isArray(body?.records) ? body!.records as Record<string, unknown>[] : [body!];
      const made: FakeRecord[] = [];
      for (const b of items) {
        const r = { types: (b.types as string[]) ?? [], tags: (b.tags as string[]) ?? [], fields: (b.fields as Record<string, unknown>) ?? {} };
        const why = refusal(r);
        if (why) return json(422, { error: why, error_type: why.split(":")[0] });
        // (as core: a path holds one record)
        if ([...records.values()].some((x) => x.path === b.path)) return json(409, { error: "Conflict", error_type: "UNIQUE_CONFLICT", message: `Another record already uses path=${JSON.stringify(b.path)}.` });
        made.push(plant({ path: b.path as string, body: (b.body as string) ?? "", ...(b.extension ? { extension: b.extension as string } : {}), ...r }));
      }
      return json(201, Array.isArray(body?.records) ? made.map((r) => out(r)) : out(made[0]));
    }
    const one = /^\/records\/([^/]+)$/.exec(at);
    if (one) {
      const id = decodeURIComponent(one[1]);
      const r = records.get(id) ?? [...records.values()].find((x) => x.path === id);
      if (!r) return json(404, { error: "Not found", error_type: "not_found" });
      if (method === "GET") return json(200, out(r, url.searchParams));
      if (method === "PATCH") {
        if (body!.if_updated_at && body!.if_updated_at !== r.updated_at) return json(409, { error: "conflict", error_type: "conflict" });
        let fields = r.fields;
        if (plain(body!.fields)) {
          const replace = new Set(Array.isArray(body!.replace_fields) ? body!.replace_fields as string[] : []);
          const patch = body!.fields as Record<string, unknown>;
          fields = mergePatch(fields, Object.fromEntries(Object.entries(patch).filter(([k]) => !replace.has(k)))) as Record<string, unknown>;
          for (const k of replace) { if (patch[k] === null || patch[k] === undefined) delete fields[k]; else fields[k] = patch[k]; }
        }
        const next = { ...r, fields, ...(Array.isArray(body!.types) ? { types: body!.types as string[] } : {}), ...(Array.isArray(body!.tags) ? { tags: body!.tags as string[] } : {}), ...(typeof body!.body === "string" ? { body: body!.body } : {}) };
        const why = refusal(next);
        if (why) return json(422, { error: why, error_type: why.split(":")[0] });
        next.updated_at = stamp();
        records.set(r.id, next);
        return json(200, out(next));
      }
    }
    return json(404, { error: "Not found", error_type: "not_found" });
  }) as typeof globalThis.fetch;
  /** The engine moves (an upgrade while the app runs), or stops answering `GET /api/vault`. */
  const engine = (n: number | null | "down") => { schema = n; };
  /** `GET /api/vault` answers this many ms late (a record read races the background ask). */
  let vaultDelay = 0;
  const slowVault = (ms: number) => { vaultDelay = ms; };
  return { api, fetch, records, plant, link, seen, engine, slowVault, hide: (name: string) => hidden.add(name) };
}
