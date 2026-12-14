// What changed in a vault, and by whom (T-476, docs/VAULT.md "Changes"): one view over the history the vault already
// keeps, no second record of it. Read from three of the hub's answers:
//   records changed since a time (`meta[updated_at][gte]`), each with its kept versions: version k holds the record as
//     it was before write k, stamped with write k's key (`via`, `via_kind`) and person (`actor`), so it is one change,
//     whose "after" is version k+1, or the record as it is now. A burst of writes by one named key is one version.
//   a record made since then: a change of its own (`createdVia`), with no version before it.
//   records deleted since then (`/history/deleted`, write access since core T-476; admin before): the tombstone (the
//     newest version, `op: delete`) is the change. On a hub that refuses the list (403), deletes aren't shown: `deletes:
//     "hidden"` says so.
// Pure: it asks `get` (a GET under the vault's API, its JSON) and counts each read with `charge`.
import { plain } from "./contract.ts";
import { titleOf as noteTitle } from "../vault/notes.ts";
import { receiptOf, RECEIPT_TAG, RECEIPTS } from "../kit/packs.ts";
import { NOTION_SOURCE } from "../kit/notion.ts";

export type ChangeOp = "created" | "changed" | "deleted" | "restored";
export type Change = {
  /** `<record id>:<version_ix of before>`, or `<record id>:new` for a create */
  key: string;
  id: string; path: string; title: string;
  op: ChangeOp;
  at: string;
  /** the key that wrote (`key:<name>`, `nostr:<pubkey>`, a channel: `api`, `mcp`; null when not recorded) */
  via: string | null;
  /** that key's kind (`person`, `agent`, `app`, `service`), when the hub says */
  kind: string | null;
  /** the person the write was for */
  by: string | null;
  /** this device's Parachute wrote it */
  mine: boolean;
  /** the writer's name, as a person reads it (`writer`) */
  who: string;
  /** which writer it was, for keeping each writer's changes together (`writerKey`): never the name, so two apps both
   *  named "Claude" stay apart */
  from: string;
  /** the writer is a key the hub gave no name (`An app without a name`): the hub can't say which one it was */
  unnamed: boolean;
  /** the version holding the record before the change (null: it was made by it) */
  before: number | null;
  /** the version holding it after (null: as it is now, or, for a delete, nothing) */
  after: number | null;
  /** the record is deleted now */
  gone: boolean;
  /** the record is code, or the app's own (an applet's, a component's, `parachute-*`): it can't be put back here */
  own: boolean;
  /** when the record was first made, as its versions keep it (a deleted record's maker isn't kept) */
  made?: string | null;
  /** a put back that re-made a deleted record: putting this back deletes it again */
  recreated?: boolean;
  /** the record's updatedAt when this was read (null: deleted): a put back stops if it changed since */
  seen?: string | null;
};
/** `until`, when there is more to read: the latest time a change not read yet can have (the newest record or deletion
 *  past the page), so the screen knows which runs of changes may go on in older changes and which are whole. */
export type ChangesPage = { changes: Change[]; deletes: "shown" | "hidden"; more: boolean; until: string | null };

/** How many of today's deletions Home's line reads the tombstone of, per vault. */
export const HOME_DELETED = 4;
/** How many records one read of changes looks into (each costs a read of its versions). */
export const CHANGES_RECORDS = 20;
/** How many deleted records it looks into (each a read of its tombstone): with the records, within a frame's reads (60
 *  in ten seconds: one read of changes costs at most 2 + 20 + 12). */
export const CHANGES_DELETED = 12;
const VERSIONS = 50;
const strOr = (x: unknown) => (typeof x === "string" ? x : null);

type Get = (path: string) => Promise<unknown>;
/** Each item through `f`, a few at a time (a vault's hub is asked for at most `n` reads at once). */
async function few<T>(items: readonly T[], f: (x: T) => Promise<void>, n = 6): Promise<void> {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) await f(items[i++]); }));
}
type Row = { ix: number; at: string; op: string; via: string | null; kind: string | null; by: string | null; path: string | null; made: string | null };
const rowsOf = (raw: unknown): Row[] => {
  const list = plain(raw) && Array.isArray(raw.versions) ? raw.versions : [];
  return list.flatMap((v: unknown): Row[] => (plain(v) && typeof v.version_ix === "number" && typeof v.superseded_at === "string"
    ? [{ ix: v.version_ix, at: v.superseded_at, op: typeof v.op === "string" ? v.op : "update", via: strOr(v.via), kind: strOr(v.via_kind), by: strOr(v.actor), path: strOr(v.path), made: strOr(v.created_at) }] : []));
};
const opOf = (op: string): ChangeOp => (op === "restore" ? "restored" : op === "delete" ? "deleted" : "changed");
/** A list read the hub doesn't give this app (403: admin only; 404: no such route, an older or hosted door). */
const refused = (e: unknown) => [403, 404].includes((e as { status?: number })?.status ?? 0) || /insufficient_scope|\b40[34]\b|not.?found/i.test(String((e as Error)?.message ?? e));

/**
 * The changes in one vault since `since` (ISO), newest first: among the `CHANGES_RECORDS` records changed most lately
 * from `offset` on, and the `CHANGES_DELETED` records deleted most lately from the matching place in the deleted list
 * (`more`: either has more to read). `self(via)`: whether a via is this device's Parachute. `own(rec)`: whether a record
 * is code ("code") or one the app keeps for itself ("app"); both show, as the app's own, and are never put back here,
 * but this device's Parachute keeping its own records is left out.
 */
export async function readChanges(opts: {
  get: Get; door: "records" | "notes"; since: string; offset?: number; charge: (n: number) => void;
  self: (via: string | null) => boolean; own: (r: { path: string; extension: string | null; names: string[] }) => "code" | "app" | null;
  /** the person's own account on this hub (their sign-in's `sub`), when known: a write for it by no named key is theirs */
  account?: string | null;
  /** The names of the people behind these writers, asked once for the page (`writer`); absent or failing: by key only. */
  people?: People;
  /** The vault's writers by name (`readWriters`), and the records its imports made (`readImports`); absent: by key only. */
  writers?: () => Promise<Writers>;
  imports?: () => Promise<Imports>;
}): Promise<ChangesPage> {
  const { get, door, since, charge, self, own } = opts;
  const account = opts.account ?? null;
  const offset = opts.offset ?? 0;
  const out: Change[] = [];
  // the most it can read, charged before the first read: refused now, nothing has been asked of the hub
  charge(2 + CHANGES_RECORDS + CHANGES_DELETED);
  const u = new URLSearchParams({ "meta[updated_at][gte]": since, order_by: "updated_at", sort: "desc", limit: String(CHANGES_RECORDS + 1), offset: String(offset) });
  u.set(door === "records" ? "include_body" : "include_content", "false");
  const raw = await get(`/${door}?${u.toString()}`);
  const all: unknown[] = Array.isArray(raw) ? raw : plain(raw) && Array.isArray(raw.records) ? raw.records : plain(raw) && Array.isArray(raw.notes) ? raw.notes : [];
  const page = all.slice(0, CHANGES_RECORDS).filter(plain) as Record<string, unknown>[];
  // a live record's first line, as the hub's list carries it: one named by its id is called by it, as the notes list does
  const words = new Map<string, { displayTitle: string | null; preview: string | null; types: string[] }>();
  const add = (c: Omit<Change, "key" | "mine" | "title" | "who" | "own" | "unnamed" | "from">, kind: "code" | "app" | null) => {
    const mine = self(c.via);
    // this device's Parachute keeping its own records (settings, approvals, saved views) isn't a change to show
    if (kind === "app" && mine) return;
    out.push({ ...c, own: kind !== null, key: `${c.id}:${c.before ?? "new"}`, title: noteTitle({ id: c.id, path: c.path, createdAt: c.made ?? null, updatedAt: c.at, ...(words.get(c.id) ?? {}) }), mine, who: writerName(c.via, mine, { by: c.by, account }), from: writerKey(c.via, c.by, mine), unnamed: isUnnamed(c.via, mine, c.by, account) });
  };
  /** A record's kept versions, newest first, as changes since then. */
  const fromRows = (id: string, path: string, rows: Row[], kind: "code" | "app" | null, gone: boolean, seen: string | null) => rows.forEach((v, i) => {
    if (v.at < since) return;
    const older = rows[i + 1];
    // a put back that re-made a deleted record: putting it back deletes it again
    const recreated = v.op === "restore" && older?.op === "delete";
    // a deletion's after is nothing; any other's is the version above it, or the record as it is now
    add({ id, path: v.path ?? path, op: opOf(v.op), at: v.at, via: v.via, kind: v.kind, by: v.by, before: v.ix, after: v.op === "delete" || i === 0 ? null : rows[i - 1].ix,
      gone, made: v.made, seen, ...(recreated ? { recreated: true } : {}) }, kind);
  });
  await few(page, async (r) => {
    if (typeof r.id !== "string") return;
    const id = r.id, path = typeof r.path === "string" ? r.path : id;
    const names = [...(Array.isArray(r.types) ? r.types : []), ...(Array.isArray(r.tags) ? r.tags : [])].filter((t): t is string => typeof t === "string");
    const kind = own({ path, extension: strOr(r.extension), names });
    words.set(id, { displayTitle: strOr(r.displayTitle), preview: strOr(r.preview), types: (Array.isArray(r.types) ? r.types : []).filter((t): t is string => typeof t === "string") });
    const rows = rowsOf(await get(`/${door}/${encodeURIComponent(id)}/versions?limit=${VERSIONS}`).catch(() => null));
    fromRows(id, path, rows, kind, false, strOr(r.updatedAt));
    const created = strOr(r.createdAt);
    // a record put back from deletion keeps its first creation time; its making is not a change since then
    if (created && created >= since && !rows.some((v) => v.op === "delete")) {
      add({ id, path: rows.length ? rows[rows.length - 1].path ?? path : path, op: "created", at: created, via: strOr(r.createdVia), kind: null, by: strOr(r.createdBy),
        before: null, after: rows.length ? rows[rows.length - 1].ix : null, gone: false, made: created, seen: strOr(r.updatedAt) }, kind);
    }
  });
  // what was deleted since, newest deletion first, paged beside the records
  let deletes: ChangesPage["deletes"] = "shown";
  let moreGone = false, goneUntil: string | null = null;
  const dOffset = Math.round(offset / CHANGES_RECORDS) * CHANGES_DELETED;
  const gone = await get(`/history/deleted?limit=${CHANGES_DELETED + 1}&offset=${dOffset}`).catch((e: unknown) => { if (refused(e)) return null; throw e; });
  if (gone === null) deletes = "hidden";
  else {
    const listed = (plain(gone) && Array.isArray(gone.notes) ? gone.notes : []).filter((n: unknown): n is Record<string, unknown> => plain(n) && typeof n.id === "string");
    // newest deletion first: those deleted since come first; one past the page that is still since means more
    const rows = listed.filter((n) => typeof n.deleted_at === "string" && n.deleted_at >= since);
    moreGone = rows.length > CHANGES_DELETED;
    // a record deleted past the page changed last when it was deleted: none of its changes is later than that
    if (moreGone) goneUntil = strOr(rows[CHANGES_DELETED].deleted_at);
    const take = rows.slice(0, CHANGES_DELETED);
    await few(take, async (n) => {
      const id = n.id as string, path = typeof n.path === "string" ? n.path : id;
      const vs = rowsOf(await get(`/${door}/${encodeURIComponent(id)}/versions?limit=${VERSIONS}`).catch(() => null));
      fromRows(id, path, vs, own({ path, extension: strOr(n.extension), names: [] }), true, null);
    });
  }
  // a record deleted between the two reads is in both: once
  // a vault's people by name (docs/design/SHARING.md), its writers by name and what its imports made, each asked once
  const [named, writers, imports] = await Promise.all([namesOf(opts.people, out.map((c) => c.by)), quietly(opts.writers), quietly(opts.imports)]);
  // (two writers shown alike are numbered by the screen, over everything it shows: applets/vault.tsx `numberedWho`)
  for (const c of out) {
    const imp = importOf(imports, c);
    const w = writer(c.by, c.via, c.mine, named, account, writers);
    c.who = imp ? importName(imp.label, c.mine, w) : w;
    c.from = imp ? `import:${imp.receipt}|${c.via ?? ""}` : writerKey(c.via, c.by, c.mine);
    if (c.unnamed && (imp || personOf(c.by, named) || c.who !== writerName(c.via, c.mine, { by: c.by, account }))) c.unnamed = false;
  }
  const once = [...new Map(out.map((c) => [c.key, c])).values()];
  once.sort((a, b) => (b.at < a.at ? -1 : b.at > a.at ? 1 : a.key.localeCompare(b.key)));
  // a record past the page was changed last no later than the newest of them (the list is by updated_at, newest first)
  const next = plain(all[CHANGES_RECORDS]) ? all[CHANGES_RECORDS] as Record<string, unknown> : null;
  // (one with no time said: the oldest on the page, which it can't be later than)
  const last = page[page.length - 1];
  const recordsUntil = all.length > CHANGES_RECORDS ? strOr(next?.updatedAt) ?? strOr(next?.updated_at) ?? strOr(last?.updatedAt) ?? strOr(last?.updated_at) ?? new Date().toISOString() : null;
  const more = all.length > CHANGES_RECORDS || moreGone;
  return { changes: once, deletes, more, until: more ? [recordsUntil, goneUntil ?? (moreGone ? new Date().toISOString() : null)].filter((x): x is string => !!x).sort().pop()! : null };
}

/** Is this write this device's Parachute's? It signed in as an app, whose key is named for its client id (`key:<id>`,
 *  or `key:<id>-2` … for another sign-in). */
export const isSelf = (clientId: string | null, via: string | null) =>
  !!clientId && !!via && (via === `key:${clientId}` || (via.startsWith(`key:${clientId}-`) && /^\d+$/.test(via.slice(clientId.length + 5))));

/** Who a write by a channel (`api`, `mcp`) was, for the person: the hub stamps the channel and the person it was for,
 *  not which key. For their own account: theirs. For another account: another person on the hub. For none they can
 *  tell (a hub token's `token:<id>`, nothing recorded, or their account not known here): an app without a name. */
const channelWriter = (via: string | null, by: string | null, account: string | null): "you" | "operator" | "other" | "unnamed" | null =>
  via !== "api" && via !== "mcp" ? null : account && by === account ? "you" : by === "operator" ? "operator" : account && by && !by.includes(":") ? "other" : "unnamed";
/** Is this write one by an app the hub gave no name (the hub can't say which one it was)? */
export const isUnnamed = (via: string | null, mine: boolean, by: string | null, account: string | null) => !mine && channelWriter(via, by, account) === "unnamed";

/** The people of a vault by the `by` stamp their writes carry (the hub's `names`, docs/design/SHARING.md): each one's
 *  name there, and whether it is the person reading. */
export type PeopleNames = Record<string, { name: string | null; you: boolean }>;
export type People = (bys: string[]) => Promise<PeopleNames>;

/** Ask `people` once for these stamps; nothing when there is no one to ask or it fails (the names are only shown). */
export async function namesOf(people: People | undefined, bys: (string | null)[]): Promise<PeopleNames> {
  const asked = [...new Set(bys.filter((b): b is string => !!b))];
  if (!people || !asked.length) return {};
  try { return await people(asked); } catch { return {}; }
}

const APP_CLIENT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:-\d+)?$/i;
/** Someone else of the vault the hub named, behind this stamp. */
const personOf = (by: string | null, names: PeopleNames | null | undefined) => {
  const p = by ? names?.[by] : undefined;
  return p && !p.you && p.name ? p.name : null;
};

/** This device's Parachute, as every list names it. */
export const YOU_HERE = "You, here";

/** A vault's writers, by the stamp their writes carry (`via`), as the vault names them (`GET /api/writers`, core T-476):
 *  the name the person approved for the app on the consent page, and its kind (`person`: Parachute's own app, signed in
 *  on one of the person's devices; `app`, `agent`, `service`; null). `n`: the writer's place among those of the same
 *  name (1, 2 …, by stamp), so two apps both named "Claude" read "Claude" and "Claude (2)". */
export type WriterInfo = { name: string | null; kind: string | null };
export type Writers = Map<string, WriterInfo>;
/** The records the vault's imports made (a pack's receipt, src/kit/packs.ts): each by id, with the import's name, the
 *  receipt, and the writer that applied it. */
export type Imports = Map<string, { label: string; receipt: string; via: string | null }>;

/** The vault's writers, one read. A vault that doesn't list them (a released core: 404), refuses (403), or fails:
 *  none, and every writer reads as its stamp does. */
export async function readWriters(get: Get): Promise<Writers> {
  const raw = await get("/writers").catch(() => null);
  const list = plain(raw) && Array.isArray(raw.writers) ? raw.writers : [];
  const out: Writers = new Map();
  for (const w of list) {
    if (!plain(w) || typeof w.via !== "string" || !w.via) continue;
    const name = typeof w.name === "string" && w.name.trim() ? w.name.trim().slice(0, 64) : null;
    out.set(w.via, { name, kind: strOr(w.kind) });
  }
  return out;
}

/** How many receipts one read takes (each with its fields: the records its import made). */
export const RECEIPTS_READ = 20;
/** The records the vault's imports made, from their receipts: one read of at most `RECEIPTS_READ` (the records door
 *  only; none on a notes door, or when it fails). A receipt names the records its import made; Notion's reads "The
 *  Notion import". */
export async function readImports(get: Get, door: "records" | "notes"): Promise<Imports> {
  const out: Imports = new Map();
  if (door !== "records") return out;
  const u = new URLSearchParams({ tag: RECEIPT_TAG, path_prefix: RECEIPTS, include_fields: "true", include_body: "false", order_by: "updated_at", sort: "desc", limit: String(RECEIPTS_READ) });
  const raw = await get(`/records?${u}`).catch(() => null);
  const rows: unknown[] = Array.isArray(raw) ? raw : plain(raw) && Array.isArray(raw.records) ? raw.records : [];
  for (const x of rows) {
    if (!plain(x) || typeof x.path !== "string" || !x.path.startsWith(RECEIPTS) || !plain(x.fields)) continue;
    const r = receiptOf(x.fields);
    if (!r) continue;
    // a receipt's name is whoever wrote it's choice: by the same rule as an app's, else no name
    const name = r.source === NOTION_SOURCE ? "Notion" : shownName(r.name.split(":")[0].trim());
    for (const m of r.made.records) if (plain(m) && typeof m.id === "string") out.set(m.id, { label: name ? `The ${name} import` : "An import", receipt: r.id, via: strOr(x.createdVia) });
  }
  return out;
}

/** The import that made this record, when the change is its making, by the writer that wrote the import's receipt (a
 *  receipt names records; it can name only what its own writer made). */
const importOf = (imports: Imports, c: Pick<Change, "op" | "id" | "via">) => {
  const imp = c.op === "created" ? imports.get(c.id) : undefined;
  return imp && imp.via !== null && imp.via === c.via ? imp : null;
};
/** An import's name, on its writer's word: this device's, as it is ("The Notion import"); another writer's, with who
 *  that was ("The Notion import, by Claude"), since any writer can write a receipt. */
export const importName = (label: string, mine: boolean, by: string) => (mine ? label : `${label}, by ${by}`);
const quietly = async <T>(read: (() => Promise<Map<string, T>>) | undefined): Promise<Map<string, T>> => {
  try { return read ? await read() : new Map(); } catch { return new Map(); }
};

/** Which writer a change is (its run in Changes): this device's Parachute; else its stamp and the person it was for, so
 *  a channel's writes for two people, or an AI's for two, stay apart. Never the name: names can be the same. */
export const writerKey = (via: string | null, by: string | null, mine: boolean) => (mine ? "self" : `${via ?? ""}|${by ?? ""}`);

/** The device in the name Parachute's own app registers under (src/vault/oauth.ts: "Parachute in Chrome on Android",
 *  "Vault app on iPhone", "Parachute"): "" for none; null when the name isn't the app's own. Read only for a writer
 *  the vault already says is the person's (kind `person`): a name alone makes no one you. */
const deviceIn = (name: string | null) => {
  const m = name ? /^(?:Parachute(?: in [A-Za-z]+)?|Vault app)(?: on (.+))?$/.exec(name) : null;
  return m ? (m[1] ?? "").replace(/^an? /, "") : null;
};
/** Android tablets read "your phone" too: the app's name says Android, not which kind of device. */
const youOn = (device: string | null) =>
  device === null ? "You, in another app of yours" : /^(?:Android|iPhone)$/.test(device) ? "You, on your phone" : device ? `You, in Parachute on ${device}` : "You, in Parachute on another device";

/** The scripts a name's letters may come from, each its own: a name whose letters come from two ("Yоu" with a Cyrillic
 *  о) is a look-alike. Han, kana and Hangul are read as one (Japanese and Korean mix them). */
const SCRIPTS: [string, RegExp][] = [["Latin", /\p{Script=Latin}/u], ["Cyrillic", /\p{Script=Cyrillic}/u], ["Greek", /\p{Script=Greek}/u],
  ["Armenian", /\p{Script=Armenian}/u], ["Georgian", /\p{Script=Georgian}/u], ["Hebrew", /\p{Script=Hebrew}/u], ["Arabic", /\p{Script=Arabic}/u],
  ["CJK", /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u], ["Devanagari", /\p{Script=Devanagari}/u], ["Thai", /\p{Script=Thai}/u]];
const scriptOf = (ch: string) => SCRIPTS.find(([, re]) => re.test(ch))?.[0] ?? "other";
/** The app's own words, which no chosen name may begin with (even with its accents taken off: "Ýou"). */
const OWN_WORDS = /^(?:you\b|your\b|someone else\b|an? (?:app|key)\b|an import\b|the\b.*\bimport\b|not recorded\b)/;

/**
 * A name someone chose (an app's OAuth `client_name`, a receipt's), as it may be shown, or null: then it isn't shown at
 * all and the writer reads by its stamp. Never one with an invisible or format character ("Y\u200bou"), any space but a
 * plain one, letters of two scripts ("Yоu" with a Cyrillic о), or marks over Latin, Cyrillic or Greek letters left
 * after composing; nor one that begins, accents aside, with the app's own words ("You…", "Your hub…", "The … import")
 * or with the name of someone of the vault (`people`: "Bo", "Bo's Claude"). What passes is still shown with its app
 * mark (`appName`), never bare.
 */
export function shownName(raw: string, people: readonly string[] = []): string | null {
  const name = raw.normalize("NFC").trim();
  if (!name || name.length > 64 || /[\p{Cf}\p{Cc}\p{Co}\p{Cn}\p{Zl}\p{Zp}]/u.test(name) || /[^\S ]/u.test(name)) return null;
  const letters = [...name].filter((ch) => /\p{L}/u.test(ch));
  const scripts = new Set(letters.map(scriptOf));
  if (scripts.size > 1) return null;
  if (/\p{M}/u.test(name) && [...scripts].some((x) => x === "Latin" || x === "Cyrillic" || x === "Greek")) return null;
  const bare = name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/^[^\p{L}\p{N}]+/u, "");
  if (OWN_WORDS.test(bare)) return null;
  if (people.some((p) => { const q = p.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().trim(); return !!q && (bare === q || bare.startsWith(q) && !/[\p{L}\p{N}]/u.test(bare[q.length])); })) return null;
  return name;
}
/** The mark every name an app chose carries, so none reads as a person or as the app's own words. */
export const APP_MARK = " (an app)";
const appName = (name: string, whose: string | null) => `${whose ? `${whose}'s ` : ""}${name}${APP_MARK}`;

/** A sign-in the hub made for Parachute's own app (a client id, its name the app's pattern) that the hub calls an app,
 *  as core 0.9.1 calls every OAuth sign-in (keys.ts ownerOf): someone else's reads as that person, by the hub's `by`
 *  stamp, as before a vault listed its writers. Never you: that takes the vault's word (kind `person`). */
const parachuteSignIn = (w: WriterInfo | undefined, key: string | null): boolean =>
  !!w && key !== null && w.kind === "app" && APP_CLIENT.test(key) && deviceIn(w.name) !== null;

/**
 * Who wrote, by one rule at every place a writer is named (Changes, a record's History, its made and changed by, Home's
 * line; docs/design/SHARING.md). Only the app makes a "You…" label; a name someone chose never does.
 *   this device's Parachute wrote it: "You, here";
 *   someone else of the vault: their name, "Bo", and their AI's, "Bo's claude" (or "Bo's Claude (an app)");
 *   a key the vault says is a person's (kind `person`: on Parachute Cloud only Parachute's own app; on a box a key a
 *     person holds), named by an app or by no more than its client id: when it wrote for you (or for no one stamped),
 *     "You, on your phone", "You, in Parachute on Mac" (the device from the app's own name pattern), else "You, in
 *     another app of yours"; for someone else, their name, else "Someone else's Parachute". A key a person minted by
 *     name reads by that name;
 *   a writer the vault names: that name with its mark, "Claude (an app)", if it passes `shownName`; else by its stamp;
 *   otherwise as the stamp reads (`writerName`, with the person's own account when known).
 * The making of a record an import made is the import's ("The Notion import": `readChanges`, before all of these).
 * Two writers shown alike are numbered by the screen that shows them ("Claude (an app) (2)").
 */
export function writer(by: string | null, via: string | null, mine: boolean, names: PeopleNames | null | undefined, account: string | null = null, writers?: Writers | null): string {
  if (mine) return writerName(via, true);
  const other = personOf(by, names);
  const w = via ? writers?.get(via) : undefined;
  const key = via?.startsWith("key:") ? via.slice(4) : null;
  const people = Object.values(names ?? {}).flatMap((p) => (p.name ? [p.name] : []));
  const chosen = w?.name ? shownName(w.name, people) : null;
  // a person's own Parachute, on the vault's word: named by an app, or by nothing but a client id (a key minted by name keeps it)
  const theirs = w?.kind === "person" && key !== null && (!!w.name || APP_CLIENT.test(key));
  if (theirs) {
    // yours only on a positive match: for no one stamped, for your account, or for the person the vault says is you
    const you = !by || (!!account && by === account) || !!names?.[by]?.you;
    return you ? youOn(deviceIn(w!.name)) : other ?? "Someone else's Parachute";
  }
  if (other && key !== null) {
    if (chosen && !parachuteSignIn(w, key)) return appName(chosen, other);
    return APP_CLIENT.test(key) ? other : `${other}'s ${key}`;
  }
  if (other && (via === null || via === "api" || via === "mcp" || via.startsWith("nostr:"))) return other;
  if (chosen) return appName(chosen, null);
  return writerName(via, false, { by, account });
}

/** Who made a record, as a list's Made by filter tells people apart (T-641): the person behind the `by` stamp (as the
 *  vault names them; null for the person themselves or someone unnamed), whether it was the person themselves (this
 *  device's Parachute, their account, or the stamp the vault says is theirs), and whether it was an AI or app of
 *  someone's (a named key that isn't a person's own Parachute, and isn't a bare sign-in `writer` reads as the person). */
export function makerOf(by: string | null, via: string | null, mine: boolean, names: PeopleNames | null | undefined, account: string | null = null, writers?: Writers | null): { by: string | null; via: string | null; person: string | null; you: boolean; ai: boolean } {
  const key = via?.startsWith("key:") ? via.slice(4) : null;
  const w = via ? writers?.get(via) : undefined;
  const you = mine || (!!by && ((!!account && by === account) || !!names?.[by]?.you));
  // (a key minted by name for someone, `key:<name>` with no name of the vault's, reads as theirs by that name, "Bo's
  // helper", as `writer` says it: one of their AIs or apps, though the vault says whose it is, kind person)
  const theirs = (w?.kind === "person" && (key === null || APP_CLIENT.test(key) || !!w.name)) || (key !== null && APP_CLIENT.test(key) && !w?.name) || (!you && parachuteSignIn(w, key));
  return { by, via, person: you ? null : personOf(by, names), you, ai: !mine && key !== null && !theirs };
}

/** A writer's name from its stamp alone, as a person reads it (`writer` first asks the vault's names). `key:<name>` is
 *  its name; an app approved over OAuth is named for its client id (a long random id) where the vault doesn't list its
 *  writers (a released core). A write by no named key is the person's own
 *  when it was for their account (`who.account`, from their sign-in); else another person's on the hub, or "An app
 *  without a name": the hub stamps no more than that (not which key, so not when it was made). No jargon in a title. */
export function writerName(via: string | null, mine: boolean, who?: { by: string | null; account: string | null }): string {
  if (mine) return YOU_HERE;
  if (!via) return "Not recorded";
  if (via.startsWith("key:")) {
    const name = via.slice(4);
    // a client id the hub made (a UUID), and its "-2", "-3" for another sign-in
    if (APP_CLIENT.test(name)) return `An app (${name.slice(0, 8)})`;
    return name;
  }
  if (via.startsWith("nostr:")) return `A key (${via.slice(6, 14)}…)`;
  if (via === "operator") return "Your Parachute's operator";
  const c = channelWriter(via, who?.by ?? null, who?.account ?? null);
  if (c) return c === "you" ? "You, in another app" : c === "operator" ? "Your Parachute's operator" : c === "other" ? "Someone else on your Parachute" : "An app without a name";
  if (via === "git-import") return "An import";
  return via;
}

/**
 * Today's changes by others in one vault, read lightly for Home's line (a read or two, not one per record): records whose
 * last write since `since` was another writer's, and records another writer deleted since (each tombstone read, at most
 * `HOME_DELETED`). Counts records, not every version: Vault's Changes has the rest. `names`: each writer, with when it
 * last wrote.
 */
export async function countChanged(opts: { get: Get; door: "records" | "notes"; since: string; charge: (n: number) => void; self: (via: string | null) => boolean; account?: string | null;
  own: (r: { path: string; extension: string | null; names: string[] }) => "code" | "app" | null; people?: People;
  writers?: () => Promise<Writers>; imports?: () => Promise<Imports> }): Promise<{ count: number; names: Map<string, string>; more: boolean }> {
  const { get, door, since, charge, self, own } = opts;
  const account = opts.account ?? null;
  /** each write's stamps and when, named once all are read */
  const seen: { by: string | null; via: string | null; at: string; id: string; made: boolean }[] = [];
  const note = (via: string | null, at: string, by: string | null, id: string, made = false) => { seen.push({ by, via, at, id, made }); };
  const u = new URLSearchParams({ "meta[updated_at][gte]": since, order_by: "updated_at", sort: "desc", limit: "201" });
  u.set(door === "records" ? "include_body" : "include_content", "false");
  // the most it reads, charged first (with the writers and the imports, two reads a vault asked by the caller, and
  // Home's recent notes, six vaults fit a frame's 60 reads)
  charge(2 + HOME_DELETED);
  const raw = await get(`/${door}?${u.toString()}`);
  const all: unknown[] = Array.isArray(raw) ? raw : plain(raw) && Array.isArray(raw.records) ? raw.records : plain(raw) && Array.isArray(raw.notes) ? raw.notes : [];
  let count = 0;
  for (const r of all.slice(0, 200)) {
    if (!plain(r)) continue;
    const via = strOr(r.lastUpdatedVia);
    if (via === null || self(via)) continue;
    // the app keeping its own records, on another device, isn't a change to count
    const names = [...(Array.isArray(r.types) ? r.types : []), ...(Array.isArray(r.tags) ? r.tags : [])].filter((t): t is string => typeof t === "string");
    if (own({ path: typeof r.path === "string" ? r.path : "", extension: strOr(r.extension), names }) === "app") continue;
    // last written by the writer that made it: an import's, when an import made it (an import writes its records more
    // than once: their words, then their links)
    const made = strOr(r.createdVia) === via;
    count++; note(via, strOr(r.updatedAt) ?? since, strOr(r.lastUpdatedBy), typeof r.id === "string" ? r.id : "", made);
  }
  const gone = await get("/history/deleted?limit=50").catch(() => null);
  const listed = (plain(gone) && Array.isArray(gone.notes) ? gone.notes : []).filter((n: unknown): n is Record<string, unknown> => plain(n) && typeof n.id === "string" && typeof n.deleted_at === "string" && n.deleted_at >= since);
  const rows = listed.slice(0, HOME_DELETED);
  for (const v of await Promise.all(rows.map((n) => get(`/${door}/${encodeURIComponent(n.id as string)}/versions?limit=1`).then(rowsOf, () => [] as Row[])))) {
    const t = v[0];
    if (!t || t.op !== "delete" || t.via === null || self(t.via) || own({ path: t.path ?? "", extension: null, names: [] }) === "app") continue;
    count++; note(t.via, t.at, t.by, "");
  }
  /** each writer's name, and when it last wrote */
  const names = new Map<string, string>();
  const [people, writers, imports] = await Promise.all([namesOf(opts.people, seen.map((w) => w.by)), quietly(opts.writers), quietly(opts.imports)]);
  for (const w of seen) {
    const imp = importOf(imports, { op: w.made ? "created" : "changed", id: w.id, via: w.via });
    const who = writer(w.by, w.via, false, people, account, writers);
    const n = imp ? importName(imp.label, false, who) : who;
    if ((names.get(n) ?? "") < w.at) names.set(n, w.at);
  }
  return { count, names, more: all.length > 200 || listed.length > HOME_DELETED };
}
