// Links in either shape (T-655 Phase 1, DESIGN-LINKS-AND-RELATIONSHIPS §3.2, §4.1; CROSS-CRITIQUE D11): a reference
// value with or without brackets, and a record's `include_links` as schema 34 and before hydrate it or as schema 35
// groups it. Which `include_links` shape a record carries is the engine's word (records.ts marks each row from
// `GET /api/vault`'s schema_version, `links_shape: "v35"`), never read off the links themselves (docs/design/SHAPES.md).
//
// The Vault applet can't import app code, so applets/vault/helpers.tsx keeps a copy of `parseRef` and `refName`
// (src/vault/links.test.ts holds the two to the same answers).

/** A reference value read: the record it names (`target`, a path, title or id, `#heading` kept) and the words to show
 *  for it (`label`, the part after `|`, or null). `bracketed`: it was written `[[…]]` (schema 35 reads every link value
 *  that way; an older vault's reference field holds the bare path). */
export type Ref = { target: string; label: string | null; bracketed: boolean };

const WIKI = /^\[\[([^[\]]+)\]\]$/;

/** One reference value: `[[People/ada|Ada Lovelace]]`, `[[People/ada]]` or `People/ada`. Null for anything else (an
 *  empty string, a number, an object). Text with brackets inside it (`see [[Foo]] later`) is no link: read as it is. */
export function parseRef(v: unknown): Ref | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (!s) return null;
  const m = WIKI.exec(s);
  if (!m) return /^\[\[\s*\]\]$/.test(s) ? null : { target: s, label: null, bracketed: false };
  const bar = m[1].indexOf("|");
  const target = (bar < 0 ? m[1] : m[1].slice(0, bar)).trim();
  const label = bar < 0 ? null : m[1].slice(bar + 1).trim() || null;
  return target ? { target, label, bracketed: true } : null;
}

/** Is this value exactly one `[[…]]` link (schema 35's rule for a link in a field: the whole value, nothing around it)? */
export const isLinkValue = (v: unknown): v is string => typeof v === "string" && WIKI.test(v.trim()) && !!parseRef(v)?.target;

/** The words a person reads for a reference: its label, else its target's last part (a heading's words kept). */
export function refName(r: Ref): string {
  if (r.label) return r.label;
  const h = r.target.indexOf("#"), file = h < 0 ? r.target : r.target.slice(0, h);
  return `${file.split("/").filter(Boolean).pop() ?? ""}${h < 0 ? "" : r.target.slice(h)}` || r.target;
}

// ── a record's links ──

/** One link of a record, its far end as the engine described it. `id`/`path`: the record at the other end; `types` and
 *  `tags`: what it carries, so a reader can judge whether the caller may know of it (modules/vaults.ts). */
export type LinkRow = {
  dir: "out" | "in"; id: string; path: string | null; relationship: string;
  title?: string; via?: "body" | "field" | "link"; written?: string; metadata?: Record<string, unknown>;
  types: string[]; tags: string[];
  /** the engine described the far end (a hydrated summary, or a compact item): one it didn't can't be judged */
  described: boolean;
};
/** A link whose words name no record the reader sees (schema 35; outbound only): shown by its words. */
export type Unresolved = { relationship: string; written: string; via?: "body" | "field" | "link"; state?: string };
/** A group as schema 35 counts it: how many links of one relationship there are, of which `items` were sent. */
export type LinkGroup = { dir: "out" | "in"; relationship: string; via?: "body" | "field" | "link"; label?: string; count: number; more: boolean;
  /** how many of `count` were sent and kept (rows and links by their words): the rest is what wasn't sent */
  shown: number };
/** A link out of the vault (schema 35, T-1527): its URI as written (`href`), its words (`label`), its own facts. Which
 *  of them a tap may open is links/out.ts's word; every one is shown. */
export type External = { relationship: string; href: string; via?: "body" | "field" | "link"; label?: string; metadata?: Record<string, unknown> };
export type Links = { rows: LinkRow[]; unresolved: Unresolved[]; external: External[]; groups: LinkGroup[]; also: { out: number; in: number } };

export type LinksShape = "v35" | "hydrated";
/** The engine's schema from which `include_links` answers in groups (D11). */
export const SCHEMA_V35 = 35;
export const linksShapeOfVersion = (v: unknown): LinksShape => (typeof v === "number" && Number.isFinite(v) && v >= SCHEMA_V35 ? "v35" : "hydrated");

const plain = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const strs = (x: unknown): string[] => (Array.isArray(x) ? x.filter((t): t is string => typeof t === "string") : []);
const strOf = (x: unknown) => (typeof x === "string" && x ? x : undefined);
const viaOf = (x: unknown) => (x === "body" || x === "field" || x === "link" ? x : undefined);
const countOf = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? Math.floor(x) : 0);
const alsoOf = (x: unknown) => (plain(x) ? countOf(x.relationships) : 0);

/** A record's links as the engine sent them (`raw.links`), read in the shape its vault answers in. Null when it sent none. */
export function linksOf(raw: Record<string, unknown>, shape: LinksShape): Links | null {
  const self = typeof raw.id === "string" ? raw.id : null;
  if (shape === "v35") return plain(raw.links) ? grouped(raw.links, self) : null;
  return Array.isArray(raw.links) ? hydrated(raw.links, self) : null;
}

/** What "every link from this record to `target`" takes away (an applet's `vault.unlink` with no relationship): the
 *  record's own links, never one its body or a field makes (a [[wikilink]] stays while its words do). On schema 35 a group
 *  shows at most 5 of its links, so a relationship whose group may hold `target` past them is taken too (taking away a link
 *  that isn't there changes nothing); before it, every link is listed, a body's as `wikilink`. Null: a record with more
 *  relationships than schema 35 names, whose links to `target` can't all be known. */
export function ownLinksTo(raw: Record<string, unknown>, target: string, shape: LinksShape): string[] | null {
  const l = linksOf(raw, shape);
  if (!l) return [];
  // past 12 relationships schema 35 names no more of them: which the rest are, and so what to take away, isn't known
  if (shape === "v35" && l.also.out > 0) return null;
  const to = (rel: string) => l.rows.some((r) => r.dir === "out" && r.id === target && r.relationship === rel);
  const rels = shape === "v35"
    ? l.groups.filter((g) => g.dir === "out" && (g.via === undefined || g.via === "link") && (to(g.relationship) || g.more || g.count > g.shown)).map((g) => g.relationship)
    : l.rows.filter((r) => r.dir === "out" && r.id === target && r.relationship !== "wikilink").map((r) => r.relationship);
  return [...new Set(rels)];
}

/** Schema 34 and before: every link, each with both ends summarised (`sourceNote`, `targetNote`). */
function hydrated(list: unknown[], self: string | null): Links {
  const rows = list.flatMap((l): LinkRow[] => {
    if (!plain(l)) return [];
    const outbound = l.sourceId === self;
    const other = outbound ? l.targetNote : l.sourceNote;
    const id = outbound ? l.targetId : l.sourceId;
    if (typeof id !== "string" || id === self) return [];
    const end = plain(other) ? other : null;
    return [{ dir: outbound ? "out" : "in", id, path: end && typeof end.path === "string" ? end.path : null,
      relationship: typeof l.relationship === "string" && l.relationship ? l.relationship : "link",
      ...(plain(l.metadata) && Object.keys(l.metadata).length ? { metadata: l.metadata } : {}),
      types: strs(end?.types), tags: strs(end?.tags), described: !!end }];
  });
  return { rows, unresolved: [], external: [], groups: [], also: { out: 0, in: 0 } };
}

/** A link by its words, once: the same words under one relationship and way said twice (in a group and in §4.1's list) are one. */
const unresolvedAdd = (l: Links, u: Unresolved) => { if (!l.unresolved.some((x) => x.relationship === u.relationship && x.via === u.via && x.written === u.written)) l.unresolved.push(u); };

/** Schema 35 (D11): `{out, in}`, each up to 12 groups `{relationship, via, label?, count, more?, items[≤5]}`, then
 *  `also: {relationships: n}`; an item is the far end in brief (`id`, `path` or §4.1's `to`/`from`, `types`, `title`,
 *  `written`, `state`, `metadata?`). The engine leaves `types` off an item whose record carries none (a plain note, most
 *  notes): read as `types: []`. An item without a path can't be judged (A5) and is left out by readers.
 *  An item with no record behind it (no `id`), and the §4.1 `unresolved` list, are links by their words alone; one with
 *  an `href` (and no `id`) is a link out of the vault, `{href, label?, metadata?}`. */
/** A list page (D12) gives each link on its own, with its relationship and no counts: gathered into one group per
 *  relationship and way it was made, as a record's groups come. A record's groups pass as they are. */
function pageGroups(list: unknown[]): unknown[] {
  const byKey = new Map<string, { relationship: unknown; via: unknown; count: number; items: unknown[] }>();
  const out: unknown[] = [];
  for (const g of list) {
    if (!plain(g) || Array.isArray(g.items) || !("id" in g || "written" in g || "href" in g)) { out.push(g); continue; }
    const k = `${String(g.relationship)}\u0000${String(g.via)}`;
    const group = byKey.get(k);
    if (group) { group.items.push(g); group.count++; continue; }
    const made = { relationship: g.relationship, via: g.via, count: 1, items: [g] };
    byKey.set(k, made);
    out.push(made);
  }
  return out;
}

function grouped(links: Record<string, unknown>, self: string | null): Links {
  const out: Links = { rows: [], unresolved: [], external: [], groups: [], also: { out: 0, in: 0 } };
  for (const dir of ["out", "in"] as const) {
    const groups = pageGroups(Array.isArray(links[dir]) ? links[dir] as unknown[] : []);
    for (const g of groups) {
      if (!plain(g) || typeof g.relationship !== "string" || !g.relationship) continue;
      const relationship = g.relationship, via = viaOf(g.via);
      const items = Array.isArray(g.items) ? g.items.filter(plain) : [];
      const group: LinkGroup = { dir, relationship, ...(via ? { via } : {}), ...(strOf(g.label) ? { label: g.label as string } : {}), count: Math.max(countOf(g.count), items.length), more: g.more === true, shown: 0 };
      out.groups.push(group);
      for (const it of items) {
        const written = strOf(it.written);
        // a link out (`href`, no record): shown by its words, whichever its scheme (only some open, links/out.ts)
        const href = typeof it.id === "string" && it.id ? undefined : strOf(it.href);
        if (href) {
          // one link out said twice under one relationship and way is one (as a link by its words is)
          if (dir === "out" && !out.external.some((x) => x.relationship === relationship && x.via === via && x.href === href)) {
            const label = strOf(it.label)?.trim();
            out.external.push({ relationship, href, ...(via ? { via } : {}), ...(label ? { label } : {}),
              ...(plain(it.metadata) && Object.keys(it.metadata).length ? { metadata: it.metadata } : {}) });
            group.shown++;
          } else group.count--;
          continue;
        }
        // an item never shown (itself, or no record and no words) is taken off the count, so nothing says "more" for it
        if (typeof it.id !== "string" || !it.id) {
          if (dir === "out" && written) { unresolvedAdd(out, { relationship, written, ...(via ? { via } : {}), ...(strOf(it.state) ? { state: it.state as string } : {}) }); group.shown++; } else group.count--;
          continue;
        }
        if (it.id === self) { group.count--; continue; }
        group.shown++;
        // the far end's path: `path`, or §4.1's `to` (outbound) / `from` (inbound)
        const path = strOf(it.path) ?? strOf(dir === "out" ? it.to : it.from) ?? null;
        out.rows.push({ dir, id: it.id, path, relationship,
          ...(strOf(it.title) ? { title: it.title as string } : {}), ...(via ? { via } : {}), ...(written ? { written } : {}),
          ...(plain(it.metadata) && Object.keys(it.metadata).length ? { metadata: it.metadata } : {}),
          // described with its path (A5: else left out); no `types` is a record with none (the engine sends only a
          // non-empty list, in the reader's view), so a plain note's link is kept and judged on its path
          types: strs(it.types), tags: strs(it.tags), described: path !== null });
      }
    }
    // `also` per direction, or once for both (§4.1 wrote it once)
    const also = plain(links.also) && (plain(links.also.out) || plain(links.also.in)) ? alsoOf(links.also[dir]) : dir === "out" ? alsoOf(links.also) : 0;
    out.also[dir] = also;
  }
  for (const u of Array.isArray(links.unresolved) ? links.unresolved.filter(plain) : []) {
    const written = strOf(u.written), via = viaOf(u.via);
    if (written && typeof u.relationship === "string" && u.relationship) unresolvedAdd(out, { relationship: u.relationship, written, ...(via ? { via } : {}), ...(strOf(u.state) ? { state: u.state as string } : {}) });
  }
  return out;
}
