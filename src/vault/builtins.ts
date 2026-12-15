// Parachute's own types (T-643, the typed database: DESIGN-TYPE-SYSTEM-AND-PRIMITIVES §4, §8.1-8.4). Pure: no imports.
//
// A vault on core 0.9.2 (schema 34) keeps Parachute's own records as built-in types, `parachute/<name>`, with their
// data in ordinary top-level fields (`fields.slug`, `fields.sources`…). A vault on an older engine keeps today's shape:
// a tag (`parachute-bundle`, `applet`…) and one nested blob (`fields.bundle`, `fields.applet`…), the manifest's
// identity called `id`. This file is the one map between the two:
//
//   reshape(record)   old shape → new: the blob's values moved to the top level untouched (never re-parsed, trimmed or
//                     re-ordered), `id` → `slug`, the tag → the type. Top-level fields it doesn't know stay where they
//                     are. Idempotent: a record already in the new shape comes back as it is. A record whose blob and
//                     top level disagree on a key comes back `parachute/held`, whole (§4.2), never half-moved.
//   unshape(record)   new shape → the shape this app reads inside (the old one), the exact inverse for what the app
//                     hashes: an applet's `fields.applet` is rebuilt from the manifest's keys, so an approval or a
//                     device grant made before a vault migrated hashes the same after (§8.3).
//
// Which shape a vault is in is never guessed from its records: it is the engine's `schema_version` (records.ts). Each
// row read from a schema-34 vault carries `shape: "v34"`, and `marked` / `typedFor` judge it by its types alone, so an
// old-shape record planted on a migrated vault (a plain `applet` tag and a `fields.applet`) is never honoured (§6.3).

export type BuiltinType =
  | "parachute/applet" | "parachute/component" | "parachute/setup" | "parachute/bundle" | "parachute/theme" | "parachute/frame" | "parachute/view"
  | "parachute/skill" | "parachute/settings" | "parachute/applet-settings" | "parachute/pointer" | "parachute/receipt"
  | "parachute/approval" | "parachute/keys" | "parachute/allowed" | "parachute/held";

/** How a built-in's old blob maps to its top-level fields. `all`: every key of the blob (bundle, settings, theme…:
 *  readers that leave out what they don't know). A list: exactly those keys (a strict reader, or what is hashed). */
type Blob = {
  name: string; older?: string; keys: readonly string[] | "all"; slug: boolean;
  /** A blob key whose field is named otherwise in §4.3 (settings' `notNew` is `not_new`). */
  rename?: Readonly<Record<string, string>>;
  /** Blob keys §4.3 doesn't carry over (settings' `bar`, `start`, `app`): left out of the new shape. */
  drop?: readonly string[];
  /** The blob's `subject` object is one string field in §4.3 (`<hub>|<vault>|<record>|<applet>`). */
  joinedSubject?: true;
} | { name: string; event: true };
export type Builtin = {
  type: BuiltinType;
  /** Its names in the old shape, the one written first. A plain word (`applet`) counts only with its blob (§8.1). */
  legacy: readonly string[];
  blob: Blob | null;
  audience: "builder" | "plumbing";
  /** Who may write its records (§6.2). */
  cls: "open" | "builder" | "admin" | "shell" | "trust";
  /** Trust records stay where they are (§6.2 rule 1): the exact path, or a folder. */
  pinned?: { exact: string } | { prefix: string };
};

/** The applet manifest's keys (manifest.ts KEYS): the only keys an applet's `fields.applet` held. */
export const APPLET_BLOB_KEYS = ["contract", "id", "name", "glyph", "note", "access", "reach", "search", "screens"] as const;
/** A component's `fields.component` (component.ts KEYS). */
export const COMPONENT_BLOB_KEYS = ["contract", "id", "name", "glyph", "note", "props", "access"] as const;
/** A pointer's `fields.pointer` (pointer.ts KEYS). */
export const POINTER_BLOB_KEYS = ["hub", "vault", "record", "kind", "id", "name", "code"] as const;
/** A carried Allow's `fields.allowed` (carried.ts Carried). */
export const ALLOWED_BLOB_KEYS = ["v", "subject", "allowed", "code", "src", "asks", "face", "others", "runs", "from", "at", "expires", "held"] as const;

export const BUILTINS: readonly Builtin[] = [
  { type: "parachute/applet", legacy: ["applet"], blob: { name: "applet", keys: APPLET_BLOB_KEYS, slug: true }, audience: "builder", cls: "builder" },
  { type: "parachute/component", legacy: ["component"], blob: { name: "component", keys: COMPONENT_BLOB_KEYS, slug: true }, audience: "builder", cls: "builder" },
  // the setup record (T-734; shell/bundles.ts): its type from a core that declares it. On one that doesn't, the app
  // writes a new record as `parachute/bundle` (homeSettings.ts changeBundle), and reads both
  { type: "parachute/setup", legacy: ["parachute-setup"], blob: { name: "setup", keys: "all", slug: true }, audience: "builder", cls: "builder" },
  { type: "parachute/bundle", legacy: ["parachute-bundle", "parachute-app"], blob: { name: "bundle", older: "app", keys: "all", slug: true }, audience: "builder", cls: "builder" },
  { type: "parachute/theme", legacy: ["parachute-theme"], blob: { name: "theme", keys: "all", slug: false }, audience: "builder", cls: "builder" },
  { type: "parachute/frame", legacy: ["parachute-frame"], blob: { name: "frame", keys: "all", slug: false }, audience: "builder", cls: "builder" },
  { type: "parachute/view", legacy: ["parachute-view"], blob: { name: "view", keys: "all", slug: false }, audience: "builder", cls: "open" },
  // the app reads no skill; it is here so the namespace is whole (a plain `skill` is the person's own word, §5.1)
  { type: "parachute/skill", legacy: [], blob: null, audience: "builder", cls: "admin" },
  { type: "parachute/settings", legacy: ["parachute-settings"], blob: { name: "parachute", keys: "all", slug: false, rename: { notNew: "not_new", hiddenVaults: "hidden_vaults" }, drop: ["bar", "start", "app"] }, audience: "plumbing", cls: "shell" },
  // found by path in the old shape (no tag); its fields are the applet's own, already flat
  { type: "parachute/applet-settings", legacy: [], blob: null, audience: "plumbing", cls: "shell" },
  { type: "parachute/pointer", legacy: ["parachute-pointer"], blob: { name: "pointer", keys: POINTER_BLOB_KEYS, slug: true }, audience: "plumbing", cls: "shell" },
  { type: "parachute/receipt", legacy: ["parachute-receipt"], blob: { name: "receipt", keys: "all", slug: true }, audience: "plumbing", cls: "shell" },
  { type: "parachute/approval", legacy: ["parachute-approval"], blob: { name: "approval", event: true }, audience: "plumbing", cls: "trust", pinned: { prefix: "Parachute/Approvals/" } },
  { type: "parachute/keys", legacy: ["parachute-keys"], blob: { name: "keys", event: true }, audience: "plumbing", cls: "trust", pinned: { exact: "Parachute/Keys" } },
  { type: "parachute/allowed", legacy: ["parachute-allowed"], blob: { name: "allowed", keys: ALLOWED_BLOB_KEYS, slug: false, joinedSubject: true }, audience: "plumbing", cls: "trust", pinned: { prefix: "Parachute/Allowed/" } },
  // a record that claimed a built-in type and didn't fit: never honoured as anything (§4.2)
  { type: "parachute/held", legacy: [], blob: null, audience: "plumbing", cls: "shell" },
];

const BY_TYPE = new Map<string, Builtin>(BUILTINS.map((b) => [b.type, b]));
const BY_LEGACY = new Map<string, Builtin>(BUILTINS.flatMap((b) => b.legacy.map((n) => [n, b] as const)));
/** The old plain words that are platform names only with their blob (§8.1: "move only records that have the platform's shape"). */
const PLAIN = new Set(["applet", "component"]);

/** One of Parachute's own type names, exactly (a look-alike is an ordinary type with no power: §5.1). */
export const isBuiltinType = (name: unknown): name is BuiltinType => typeof name === "string" && BY_TYPE.has(name);
export const builtinOf = (type: string): Builtin | null => BY_TYPE.get(type) ?? null;
/** The built-in an old name became (`parachute-app` → `parachute/bundle`), or null. */
export const typeOfLegacy = (name: string): BuiltinType | null => BY_LEGACY.get(name)?.type ?? null;
/** The name the app reads inside for a built-in (its first old name), or null when it had none. */
export const legacyOf = (type: string): string | null => BY_TYPE.get(type)?.legacy[0] ?? null;
/** Is this an old `parachute-…` name (always the platform's: nothing else could have meant it)? */
export const isLegacyParachuteName = (name: string): boolean => BY_LEGACY.has(name) && !PLAIN.has(name);
/** Does a name, as a query names it, mean one of the platform's records (an old name, plain words included)? */
export const isLegacyName = (name: string): boolean => BY_LEGACY.has(name);
/** Parachute's own types whose records show among a person's notes, as their plain `applet`, `component` and `skill`
 *  did before schema 34; the rest are the app's housekeeping. */
export const LISTED_TYPES: ReadonlySet<string> = new Set(["parachute/applet", "parachute/component", "parachute/skill"]);
/** A `parachute/…` name: Parachute's own namespace, look-alike roots excluded (lowercase ASCII only). */
export const inParachuteNamespace = (name: unknown): boolean => typeof name === "string" && name.startsWith("parachute/");

const plain = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const strs = (x: unknown): string[] => (Array.isArray(x) ? x.filter((t): t is string => typeof t === "string") : []);
/** Key-order-free JSON, to tell whether two values are the same value. */
const same = (a: unknown, b: unknown): boolean => canon(a) === canon(b);
const canon = (x: unknown): string => Array.isArray(x) ? `[${x.map(canon).join(",")}]`
  : plain(x) ? `{${Object.keys(x).sort().map((k) => `${JSON.stringify(k)}:${canon(x[k])}`).join(",")}}` : JSON.stringify(x ?? null);

/** A record as both shapes have it: its types, its tags, its fields. */
export type Shaped = { types: string[]; tags: string[]; fields: Record<string, unknown> };
type Loose = { types?: unknown; tags?: unknown; fields?: unknown };

/** The built-in a record in the new shape is: its one `parachute/*` type (`parachute/held` included). */
export function typedOf(types: readonly string[]): Builtin | null {
  for (const t of types) { const b = BY_TYPE.get(t); if (b) return b; }
  return null;
}

/** The built-in an old-shape record is, by its names and its blob: a `parachute-…` name always, `applet` or
 *  `component` only with its blob. */
function legacyOfRecord(names: readonly string[], fields: Record<string, unknown>): Builtin | null {
  for (const n of names) {
    const b = BY_LEGACY.get(n);
    if (!b) continue;
    if (!PLAIN.has(n)) return b;
    if (b.blob && plain(fields[b.blob.name])) return b;
  }
  return null;
}

/** The subject an approval's event names (its `d` tag), for lookup: `<hub>|<vault>|<record>`. */
const subjectOfEvent = (ev: unknown): string | undefined => {
  const tags = plain(ev) && Array.isArray(ev.tags) ? ev.tags : [];
  const d = tags.find((t): t is string[] => Array.isArray(t) && t[0] === "d" && typeof t[1] === "string");
  return d ? d[1] : undefined;
};

/** The blob of an old-shape record, and the top level without it. */
function blobOf(b: Builtin, fields: Record<string, unknown>): { blob: Record<string, unknown> | null; rest: Record<string, unknown> } {
  if (!b.blob) return { blob: null, rest: fields };
  const names = [b.blob.name, ...("older" in b.blob && b.blob.older ? [b.blob.older] : [])];
  // an approval's or key list's blob is a signed event; an allowed record's is an object whose own `allowed` is a boolean
  const found = names.find((n) => plain(fields[n]));
  if (!found) return { blob: null, rest: fields };
  const { [found]: blob, ...rest } = fields;
  return { blob: blob as Record<string, unknown>, rest };
}

const SUBJECT_PARTS = ["hub", "vault", "record", "applet"] as const;
/** A carried Allow's subject as §4.3's one string; one that can't be joined and split back exactly stays as it was
 *  (for the engine to refuse: never a subject that reads back as another). */
const joinSubject = (v: unknown): unknown => {
  if (!plain(v) || Object.keys(v).length !== SUBJECT_PARTS.length) return v;
  const parts = SUBJECT_PARTS.map((k) => v[k]);
  return parts.every((x) => typeof x === "string" && x !== "" && !x.includes("|")) ? parts.join("|") : v;
};
const splitSubject = (v: unknown): unknown => {
  if (typeof v !== "string") return v;
  const parts = v.split("|");
  return parts.length === SUBJECT_PARTS.length && parts.every(Boolean) ? Object.fromEntries(SUBJECT_PARTS.map((k, i) => [k, parts[i]])) : v;
};
type KeyedBlob = Exclude<Blob, { event: true }>;
/** A blob key's top-level field name, and back. */
const fieldOf = (spec: KeyedBlob, k: string) => (spec.slug && k === "id" ? "slug" : spec.rename?.[k] ?? k);
const keyOf = (spec: KeyedBlob, f: string) => (spec.slug && f === "slug" ? "id" : Object.entries(spec.rename ?? {}).find(([, to]) => to === f)?.[0] ?? f);

/** The blob's keys as top-level fields: `id` named `slug`, renamed or left out as §4.3 says; an event under `event`
 *  (+ an approval's `subject`). */
function flatOf(b: Builtin, blob: Record<string, unknown>): Record<string, unknown> {
  const spec = b.blob!;
  if ("event" in spec) return b.type === "parachute/approval" ? { ...(subjectOfEvent(blob) !== undefined ? { subject: subjectOfEvent(blob) } : {}), event: blob } : { event: blob };
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(blob)) {
    if (spec.drop?.includes(k)) continue;
    out[fieldOf(spec, k)] = spec.joinedSubject && k === "subject" ? joinSubject(v) : v;
  }
  return out;
}

/**
 * Old shape → new (§8.2): the record's built-in type, its other names kept as they were, the blob's values moved to the
 * top level untouched. A record that is no built-in comes back with the same names and fields. A record already in the
 * new shape comes back as it is (its old names dropped: a migrated record has none).
 */
export function reshape(r: Loose): Shaped {
  const types = strs(r.types), tags = strs(r.tags), fields = plain(r.fields) ? r.fields : {};
  const typed = typedOf(types);
  const b = typed ?? legacyOfRecord([...tags, ...types], fields);
  if (!b) return { types: [...types], tags: [...tags], fields: { ...fields } };
  // the record's other names: all but its own old names and its type (a row in note words has it among its tags). Any
  // other platform name stays as it was, for the engine to refuse: never quietly dropped
  const ownNames = new Set<string>([...b.legacy, b.type]);
  const others = (names: string[]) => names.filter((n) => !ownNames.has(n));
  const outTypes = [b.type, ...others(types)];
  const outTags = others(tags);
  if (b.type === "parachute/held") return { types: outTypes, tags: outTags, fields: { ...fields } };
  const { blob, rest } = blobOf(b, fields);
  if (!blob) return { types: [...new Set(outTypes)], tags: outTags, fields: { ...fields } };
  const flat = flatOf(b, blob);
  // a key both the blob and the top level hold, with other values: kept whole and set aside, never half-moved
  const clash = Object.keys(flat).find((k) => k in rest && !same(rest[k], flat[k]));
  if (clash) return { types: ["parachute/held", ...others(types)], tags: outTags, fields: { ...fields, was: b.type, why: `${b.blob!.name}.${clash} and the top-level ${clash} differ` } };
  return { types: [...new Set(outTypes)], tags: outTags, fields: { ...rest, ...flat } };
}

/**
 * New shape → the shape the app reads inside: the record's old name among its tags, its blob rebuilt from the top-level
 * fields (`slug` back to `id`). Its types stay, so `marked` can tell it from an old-shape record. A record with no
 * built-in type (or one held, or one with no blob) comes back as it is.
 */
export function unshape(r: Loose): Shaped {
  const types = strs(r.types), tags = strs(r.tags), fields = plain(r.fields) ? r.fields : {};
  const b = typedOf(types);
  if (!b || b.type === "parachute/held") return { types: [...types], tags: [...tags], fields: { ...fields } };
  const name = b.legacy[0];
  const outTags = name && !tags.includes(name) ? [...tags, name] : [...tags];
  if (!b.blob) return { types: [...types], tags: outTags, fields: { ...fields } };
  const spec = b.blob;
  if ("event" in spec) {
    // the signed event as stored; nothing copied out of it (`subject`) is read back
    const { event, subject: _s, ...rest } = fields;
    return { types: [...types], tags: outTags, fields: event === undefined ? { ...rest } : { ...rest, [spec.name]: event } };
  }
  const blob: Record<string, unknown> = {}, rest: Record<string, unknown> = {};
  const inBlob = (k: string) => spec.keys === "all" || (spec.keys as readonly string[]).includes(keyOf(spec, k));
  for (const [k, v] of Object.entries(fields)) {
    // a top-level `id` on a record whose identity is `slug` is no identity: never read as one
    if (spec.slug && k === "id") { if (spec.keys !== "all") rest[k] = v; continue; }
    // a key §4.3 doesn't carry, or a renamed key under its old name: not read into the blob
    const key = keyOf(spec, k);
    if (spec.drop?.includes(k) || (key === k && Object.keys(spec.rename ?? {}).includes(k))) { if (spec.keys !== "all") rest[k] = v; continue; }
    // (a nested old-shape blob planted beside the new fields is not read either: the one built here takes its place)
    if (inBlob(k)) blob[key] = spec.joinedSubject && key === "subject" ? splitSubject(v) : v; else rest[k] = v;
  }
  return { types: [...types], tags: outTags, fields: { ...rest, [spec.name]: blob } };
}

/** Does an old-shape write carry this built-in's blob (so its fields are moved to the top level)? */
export const carriesBlob = (b: Builtin, fields: Record<string, unknown>): boolean => blobOf(b, fields).blob !== null;

/** The fields of a built-in that came from its blob, as `reshape` lays them out: what a whole-blob write replaces. */
export function blobFieldsOf(b: Builtin, flat: Record<string, unknown>): string[] {
  if (!b.blob) return [];
  const spec = b.blob;
  if ("event" in spec) return ["event", ...(b.type === "parachute/approval" ? ["subject"] : [])];
  return Object.keys(flat).filter((k) => spec.keys === "all" ? true : spec.slug && k === "slug" ? true : (spec.keys as readonly string[]).includes(keyOf(spec, k)) && !(spec.slug && k === "id"));
}

// ── one row as the app holds it ──

/** A row read from a schema-34 vault (records.ts marks each one). */
export type Row = { shape?: unknown; types?: unknown; tags?: unknown };
export const fromV34 = (r: unknown): boolean => plain(r) && r.shape === "v34";

/** Does this row carry Parachute's own name `legacy` (`applet`, `parachute-bundle`…)? From a schema-34 vault: only by its
 *  built-in type, so an old-shape record planted there is not one. From any other: by its tag, as before. */
export function marked(r: unknown, legacy: string): boolean {
  if (!plain(r)) return false;
  if (fromV34(r)) { const t = typeOfLegacy(legacy); return !!t && strs(r.types).includes(t); }
  return strs(r.tags).includes(legacy);
}
/** For a record found by its path (approvals, keys, carried Allows): from a schema-34 vault it counts only when it
 *  also carries the built-in type (both locks, §6.1); from any other, the caller's own check stands. */
export const typedFor = (r: unknown, legacy: string): boolean => !fromV34(r) || marked(r, legacy);

/** The `parachute/*` names a row carries (types and tags alike: a row in note words has its types among its tags). */
export const parachuteNamesOf = (r: unknown): string[] => (plain(r) ? [...new Set([...strs(r.types), ...strs(r.tags)])].filter(inParachuteNamespace) : []);
