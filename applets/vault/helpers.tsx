import { app, Button, Problem, toast, vaults, when, type IconName } from "parachute";

/** Consistent Kit v2 stroke icon for a note row's primary type (ordinary notes get file-text). */
export function iconForTypes(types: readonly string[]): IconName {
  const lower = types.map((t) => t.toLowerCase());
  if (lower.some((t) => t === "meeting" || t === "event")) return "calendar";
  if (lower.some((t) => t === "recording" || t === "voice")) return "mic";
  if (lower.some((t) => t === "task" || t === "todo")) return "check-circle";
  if (lower.some((t) => t === "book" || t === "reading_list")) return "book-open";
  return "file-text";
}

/** Sentence-case display label for type headings and table column headers ("target date" -> "Target date"). */
export const capFirst = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** Soft semantic badge tone for common status/priority enum values in Type tables (monochrome in Daylight). */
export function enumTone(value: string): "accent" | "muted" | "danger" | "neutral" {
  const v = value.trim().toLowerCase();
  if (/^(?:active|done|finished|complete|completed|open|reading|in[- ]progress|doing|ready|published|yes)$/.test(v)) return "accent";
  if (/^(?:high|urgent|critical|blocked|overdue|failed)$/.test(v)) return "danger";
  if (/^(?:paused|low|draft|later|someday|archived|backlog|none|no)$/.test(v)) return "muted";
  return "neutral";
}

export type Held = { key: string; name: string; host: string; mine: boolean; home: boolean; level: "read" | "write" | null;
  /** the person reaches more than this one vault (T-476); absent from an older app */
  several?: boolean;
  /** where a published record is read (this plus its id): null where the hub has none; absent from an older app */
  view?: string | null; reach?: "this-device" | "network" | "anyone";
  /** on Parachute Cloud: who reaches it is on Cloud's account page (Settings › Your account); absent from an older app */
  cloud?: boolean;
  /** T-476, absent from an older app: its hub and name (how a hidden vault is named); someone else's: what the person may
   *  do there, as its door said (absent: not said); hidden from this list by the person; where they say what their AI
   *  may do in it */
  ref?: string; may?: "read" | "write"; hidden?: boolean; aiPage?: string; browserInvite?: string };
/** A vault the person reaches that this device doesn't hold (T-476): one of theirs not opened here, one shared with them,
 *  or one on another Parachute their AI reaches (`elsewhere`, not opened in the app yet). */
export type Other = { ref: string; name: string; host: string; mine: boolean; may: "read" | "write" | null; hidden: boolean; elsewhere: boolean; page: string | null; browserOnly?: boolean };
/** May the person change notes here: their own, or held for writing, or someone else's whose door allows writing
 *  (on Cloud, someone else's vault held for reading defaults to read-only until Cloud says otherwise; on a box,
 *  the first change asks for write and the door refuses it where they may only read: MAP gap 5). */
export const mayChange = (v: Pick<Held, "mine" | "level" | "may" | "cloud">) =>
  v.mine || v.level === "write" || (v.cloud ? v.may === "write" : v.may !== "read");
export type Spec = { type?: string; enum?: unknown[]; description?: string; cardinality?: string };
export type TypeRow = { name: string; kind: "type" | "tag"; count: number; description: string | null; fields: Record<string, Spec>; rules?: true };
export type WordsSkills = { state: "not_followed" | "followed" | "changed"; rev?: string | null; followed_rev?: string; count?: number; at?: string };
export type WordsInfo = { for: string | null; main: boolean; shared: boolean; skills?: WordsSkills };
export type WorkingRulesStatus = { state: "using" | "changed" | "not_using" | "unknown"; label: string; at?: string };
export type WorkingRulesSnapshot = { supported: boolean; rev: string | null; count: number; skills: { id: string; path: string; title: string; description: string | null; hash: string | null; updatedAt: string | null; updatedBy: string | null }[]; managing: boolean; record?: Rec };
export type Rec = { id: string; path: string; extension?: string; title: string; createdAt: string | null; updatedAt: string | null; types: string[]; tags: string[]; fields: Record<string, unknown>;
  /** the app's own (its settings, approvals, saved views): out of Lately and search unless asked for; absent from an older app */
  own?: boolean;
  /** read from a schema-34 vault (modules/vaults.ts recOf): its working rules are `parachute/skill` (`rulesTypeOf`) */
  shape?: "v34";
  /** its first words on one line, as the hub's lists carry them; absent from an older app */
  preview?: string;
  body?: string; body_rev?: string; createdBy?: string | null; createdVia?: string | null; updatedBy?: string | null; updatedVia?: string | null;
  /** who made it and who changed it last, as a person reads them (level 5), and whether this device's Parachute made it */ madeBy?: string; changedBy?: string; changedByOther?: boolean; madeMine?: boolean; madeFrom?: string;
  /** who made it, for the Made by filter (T-641; asked with `named`); absent from an older app */
  maker?: Maker; links?: Link[];
  /** schema 35 (T-655): links by their words alone, with no record the reader sees; and each relationship's count, of
   *  which `links` holds up to five. Absent before 35 and from an older app */
  unresolved?: { relationship: string; written: string; via?: string }[];
  /** schema 35 (T-1527): links out of the vault, any scheme; the kit's Link opens only the safe ones. Absent from an older app */
  external?: { relationship: string; href: string; label?: string; via?: string }[];
  linkGroups?: { dir: "out" | "in"; relationship: string; via?: string; label?: string; count: number; more: boolean; shown?: number }[] };
/** A link of a record, its far end one the reader sees: `title` and `via`, `written` from schema 35 (absent before). */
export type Link = { dir: "out" | "in"; id: string; path: string; relationship: string; title?: string; via?: string; written?: string };
/** Who made a record, as the module tells people apart (src/applet/changes.ts `makerOf`). */
export type Maker = { by: string | null; via: string | null; person: string | null; you: boolean; ai: boolean };
export type Where = { field: string; op: string; value: unknown };
export type View = { name: string; layout: "table" | "list"; sort: { by: string; dir: "asc" | "desc" } | null; where: Where[]; group: string | null; id?: string;
  /** the person picked Table or List on this device (a phone otherwise reads a type of many fields as a list) */ picked?: boolean };
export type At = { vault: string | null; type: string | null; record: string | null; sharing?: boolean;
  /** the person went back to the list of vaults (T-476): it opens there next time; until then, on the main vault */ list?: boolean; changes?: boolean; packs?: boolean;
  /** the vault's types and tables, one step from its notes */ tables?: boolean;
  /** the applets kept in this vault (the person's own, an AI's): one step from its notes */ applets?: boolean;
  /** a new note being written, not in the vault until it has words: its key keeps the box in place when it is made */ fresh?: string | null;
  /** back from managing sign-in to promote this record to working rules (T-641 A2) */ rules?: boolean };
export type Change = { key: string; id: string; path: string; title: string; op: "created" | "changed" | "deleted" | "restored"; at: string; via: string | null; kind: string | null;
  by: string | null; mine: boolean; who: string;
  /** the hub stamped no writer on it (T-641): `who` is what is known of it ("Imported", "Before sharing"…), not a name */
  unstamped?: boolean;
  /** which writer it was (changes.ts `writerKey`): each writer's changes run together by this, never by the name */ from?: string; unnamed?: boolean; before: number | null; after: number | null; gone: boolean; own: boolean; made?: string | null; recreated?: boolean; seen?: string | null };
export type Side = { path: string; body: string; fields: Record<string, unknown>; types?: string[]; tags?: string[] };
export type Sides = { before: Side | null; after: Side | null };

export const PAGE = 100;
export const VIEWS = "Parachute/Views/";
export const PLAIN: View = { name: "All", layout: "table", sort: null, where: [], group: null };
export const kindOf = (s: Spec | undefined, v?: unknown) => {
  if (s?.enum?.length) return "choice";
  const t = s?.type ?? (typeof v === "number" ? "number" : typeof v === "boolean" ? "boolean" : Array.isArray(v) ? "array" : "string");
  return t === "boolean" ? "yesno" : t === "integer" || t === "number" ? "number" : t === "date" ? "date" : t === "array" ? "list" : "text";
};
export const shown = (v: unknown) => (v === null || v === undefined || v === "" ? "" : typeof v === "boolean" ? (v ? "yes" : "no") : Array.isArray(v) ? v.join(", ") : typeof v === "object" ? JSON.stringify(v) : String(v));
/** "a" or "an" before a word, by how it sounds as most words go: an invoice, an hour, a user, a url (src/kit/packs.ts has
 *  the same). */
export const aOrAn = (w: string) => `${/^(?:hour|honest|honou?r)/i.test(w) || (/^[aeiou]/i.test(w) && !/^(?:uni|us[aeiu]|usb|uti|ur[aeol]|uu|one|once|eu)/i.test(w)) ? "an" : "a"} ${w}`;
/** A reference names a record: by its path on schema 34 and before, as `[[path|Title]]` from 35 (T-655). */
export const isRef = (s: Spec | undefined) => s?.type === "reference";
/** A value as a list or a table cell says it: a reference (a declared one, or a value that is all `[[…]]` links) by the
 *  record's name, never its brackets or folders. */
export const shownAs = (s: Spec | undefined, v: unknown) => (v !== null && v !== undefined && v !== "" && (isRef(s) || allLinks(v))
  ? (Array.isArray(v) ? v : [v]).map((x) => { const r = parseRef(x); return r ? refName(r) : shown(x); }).join(", ") : shown(v));
export const folderOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/") + 1) : "");
/** A linked record's name from its path: its last segment, unless that is an id (a record with no name of its own). */
export const pathTitle = (path: string) => { const last = (path.split("/").filter(Boolean).pop() ?? "").replace(/\.(md|html?|tsx|jsx)$/i, ""); return !last || /^(?:[0-9A-HJKMNP-TV-Z]{26}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{16,})$/i.test(last) ? "A record with no name" : last; };
/** Where a record sits, as a list says it: its folder, or "Parachute's own" for the app's own (never its path). */
export const whereOf = (r: Rec) => (r.own ? "Parachute's own" : folderOf(r.path));
/** The same from a path alone (a link's other end): the app's folders are "Parachute's own". */
export const whereAt = (path: string) => (/^\.?parachute\/(?!from\/)/i.test(path) ? "Parachute's own" : folderOf(path));
/** Where a vault is, only to tell apart two vaults of one name: its site, or its whole address when the site is shared. */
export const placeOf = (v: Held, list: Held[]) => {
  const twins = list.filter((o) => o !== v && o.name === v.name);
  if (!twins.length) return "";
  const site = (h: string) => h.replace(/:\d+$/, "");
  return `on ${twins.some((o) => site(o.host) === site(v.host)) ? v.host : site(v.host)}`;
};
/** The hub turned down this device's sign-in to the vault, and its refresh (shell/vaultsDeps.ts): its sign-in ended, its
 *  access was taken back, or the account is gone. Said in words, never as the code (T-476 walk: `no_reach` on screen). */
export const refused = (e: any) => /no_reach/.test(String(e?.message ?? e ?? ""));
export const said = (e: any) => (refused(e) ? "Parachute's sign-in to this vault has ended, or its owner ended your access. Sign in again in Settings › Vaults." : String(e?.message ?? e ?? "it failed").slice(0, 200));
/** Calm plain-English message for a failed request, never showing raw HTTP methods, paths, or status codes (NEW-6). */
export function plainSaid(e: any, fallback = "Your Parachute couldn't answer right now. Try again in a moment."): string {
  if (refused(e)) return said(e);
  const raw = String(e?.message ?? e ?? "").trim();
  const matchedStatus = /(?:\bfailed\s*\((\d{3})\)|→\s*(\d{3}))\b/.exec(raw);
  const status = typeof e?.status === "number" && e.status > 0
    ? e.status
    : matchedStatus ? Number(matchedStatus[1] ?? matchedStatus[2]) : null;
  const hasRawHttp = /\b(?:GET|POST|PUT|PATCH|DELETE)\s+(?:https?:\/\/|\/)\S*/i.test(raw) || !!matchedStatus;
  if (status !== null && status >= 500) return "Your Parachute couldn't answer right now. Try again in a moment.";
  if (status === 413) return "That is too large for your vault.";
  if (status === 408 || status === 429) return "Your Parachute is busy right now. Try again in a moment.";
  if (status === 401 || status === 403) return "Your vault didn't allow that.";
  if (status === 404 || status === 410) return "That could no longer be found in your vault.";
  if (hasRawHttp || !raw) return fallback;
  return raw.slice(0, 200);
}
/** Calm inline error with Retry when a search query fails, replacing unfiltered results instead of hiding behind them. */
export function SearchProblem({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const msg = refused(error)
    ? said(error)
    : "Couldn't search right now. Your Parachute may be busy or out of reach.";
  return (
    <Problem action={<Button small onClick={onRetry}>Retry</Button>}>
      {msg}
    </Problem>
  );
}
/** A read that failed: a vault whose Parachute refused this device's sign-in in its own words (someone else's: they may
 *  have ended your access; yours: sign in again), with a real working Sign in again action. The words match the app's
 *  (src/copy/signInEnded.ts), copied here because an applet can't import app code: keep the two the same. */
export function ReadProblem({ error, v, onRetry, children }: { error: unknown; v: { key?: string; name: string; mine: boolean }; onRetry: () => void; children: string }) {
  if (refused(error)) {
    const signIn = (app as { signInAgain?: (o?: { vault?: string; settings?: boolean }) => Promise<boolean> }).signInAgain;
    const go = () => { if (typeof signIn === "function") void signIn(v.key ? { vault: v.key } : {}).catch(() => false); };
    // the app's Sign in again opens this vault's row in Settings › Vaults, which has Sign out too: one action, as the app's screens
    const action = typeof signIn === "function" ? <Button kind="primary" small onClick={() => go()}>{v.mine ? "Sign in again" : "Remove from this device"}</Button> : undefined;
    return <Problem onRetry={onRetry} action={action}>{v.mine
      ? `Parachute's sign-in to ${v.name} has ended.`
      : `You no longer reach ${v.name}. Its owner may have ended your access.`}</Problem>;
  }
  return <Problem error={error} onRetry={onRetry}>{children}</Problem>;
}

/** What a refused ask says: nothing for the person's own No; "tap again" when no tap was live; else the reason. */
export const quiet = (e: unknown, what: string) => {
  const m = said(e);
  if (/not_confirmed/.test(m)) return;
  toast(/needs_tap/.test(m) ? "Tap it again." : `${what}: ${plainSaid(e)}`, { error: !/needs_tap/.test(m) });
};
export const clean = (s: string) => s.replace(/[#*`>\[\]\\:?"<>|^]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);


// ── link helpers (tested in src/vault/links.test.ts; parseRef and refName are src/vault/links.ts's, copied: an applet
// can't import app code) ──
/** A reference value read: `[[People/ada|Ada Lovelace]]`, `[[People/ada]]` or `People/ada`; null for anything else. */
export function parseRef(v: unknown): { target: string; label: string | null; bracketed: boolean } | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (!s) return null;
  const m = /^\[\[([^[\]]+)\]\]$/.exec(s);
  if (!m) return /^\[\[\s*\]\]$/.test(s) ? null : { target: s, label: null, bracketed: false };
  const bar = m[1].indexOf("|");
  const target = (bar < 0 ? m[1] : m[1].slice(0, bar)).trim();
  const label = bar < 0 ? null : m[1].slice(bar + 1).trim() || null;
  return target ? { target, label, bracketed: true } : null;
}
/** The words a person reads for a reference: its label, else its target's last part (a heading's words kept). */
export function refName(r: { target: string; label: string | null }): string {
  if (r.label) return r.label;
  const h = r.target.indexOf("#"), file = h < 0 ? r.target : r.target.slice(0, h);
  return `${file.split("/").filter(Boolean).pop() ?? ""}${h < 0 ? "" : r.target.slice(h)}` || r.target;
}
/** A value that is one `[[…]]` link, or a list of nothing else (schema 35 reads every link value so). */
export const allLinks = (v: unknown) => { const xs = Array.isArray(v) ? v : [v]; return xs.length > 0 && xs.every((x) => parseRef(x)?.bracketed === true); };
/** A link out as a person reads it: a web address by the host it really goes to and its path (without `https://` and
 *  `www.`; `http://` kept, so the two differ), whole when it names a user (`bank.com@evil.example` is evil.example's);
 *  an email address without `mailto:` and its query; anything else (matrix:, mid:, file:…) as written. */
export const hrefWords = (href: string) => {
  if (/^mailto:/i.test(href)) return href.slice(7).split("?")[0] || href;
  if (!/^https?:\/\//i.test(href)) return href;
  try {
    const u = new URL(href);
    if (u.username || u.password) return href;
    const rest = `${u.pathname}${u.search}${u.hash}`.replace(/^\/$/, "");
    return `${u.protocol === "http:" ? "http://" : ""}${u.host.replace(/^www\./, "")}${rest.endsWith("/") ? rest.slice(0, -1) : rest}`;
  } catch { return href; }
};
/** A relationship as a person reads it: a link in the words is a mention; a field's name with its underscores spaced. */
export const relWord = (rel: string) => (rel === "wikilink" ? "mention" : rel.replace(/[_-]+/g, " ").trim() || "link");
/** A link's identity for a list's key (D14, A1): its way, relationship, how it was written, its record and its words, so
 *  two relationships to one record (an author also mentioned) are two rows. */
export const linkKey = (l: { dir: string; relationship: string; via?: string; id?: string; written?: string }) => `${l.dir}|${l.relationship}|${l.via ?? ""}|${l.id ?? ""}|${l.written ?? ""}`;
/** A reference list as its edit box holds it (D14): an entry whose path holds a comma is written `[[…]]` so the list's
 *  commas don't split it (one that holds `[`, `]` or `|` can't sit in brackets, and is left as it is). */
export const refsForEdit = (v: readonly unknown[]) => v.map((x) => (typeof x === "string" && x.includes(",") && !/[[\]|]/.test(x) ? `[[${x.trim()}]]` : x));
/** The list typed back (`typed`, split by the kit at commas outside brackets) as the field is written: an entry the box
 *  wrapped goes back exactly as it was; on a vault before schema 35 (`linked: false`) any other `[[path]]` is written as
 *  its bare path, which is what a reference field holds there. */
export const refsFromEdit = (typed: readonly unknown[], was: readonly unknown[], linked: boolean) => typed.map((x) => {
  const t = typeof x === "string" ? x.trim() : null;
  const kept = t === null ? undefined : was.find((w) => typeof w === "string" && refsForEdit([w])[0] === t && w.trim() !== t);
  if (typeof kept === "string") return kept;
  const r = parseRef(x);
  return r?.bracketed && !linked ? r.target : x;
});
// ── end link helpers ──

// ── pure helpers (tested in src/applet/vaultNotes.test.ts) ──
/** Working rules (T-641 A2) are hidden for now (Aaron, 12-09): early shared vaults show notes, who wrote them and what an
 *  AI may do, nothing more. The module, its guards and every screen stay; `true` shows them again. Cloud keeps the same
 *  switch (Cloud #520). */
export const SHOW_WORKING_RULES_UI = false;
/** A type's name as a person reads it. A schema-34 vault's `parachute/skill` is its working rules, said so when they show,
 *  and plain "skill" while they are hidden (never its machine name); a plain `skill` there is the person's own type. */
export const label = (name: string) => (name === "parachute/skill" ? (SHOW_WORKING_RULES_UI ? "working rules" : "skill") : name.replace(/_/g, " "));
/** The type that makes a record working rules in its vault: `parachute/skill` on a schema-34 vault (the record says so,
 *  modules/vaults.ts recOf), plain `skill` before it. On 34 a plain `skill` is the person's own type, shown as it is. */
export const rulesTypeOf = (r: Pick<Rec, "shape">) => (r.shape === "v34" ? "parachute/skill" : "skill");
/** Working rules are the vault's skill type (a records door; a notes door lists its typed names as types too, modules/vaults.ts
 *  recOf): a plain #skill tag is only a tag. */
export const isWorkingRule = (r: Pick<Rec, "types" | "shape">) => r.types.includes(rulesTypeOf(r));
/** A type as a person reads it in the vault's list of them: its working-rules type (modules/vaults.ts) as "working rules",
 *  when they show. */
export const typeTitle = (t: { name: string; rules?: true }) => (t.rules && SHOW_WORKING_RULES_UI ? "working rules" : label(t.name));
/** A record's type as a person reads it: its vault's working-rules type as "working rules", when they show. */
export const typeLabel = (t: string, r: Pick<Rec, "shape">) => (t === rulesTypeOf(r) && SHOW_WORKING_RULES_UI ? "working rules" : label(t));
/** A callout as its emoji and words, also when the preview cut it off: the app's own (src/vault/notes.ts calloutWords),
 *  copied here because an applet can't import app code: keep the two the same. */
const CALLOUTS = /```[\s\S]*?(?:```|$)|`[^`\n]*`|<div(?=[^<>]*\sdata-type="callout")((?:\s+data-[a-z-]+="[^"<>]*")+)\s*>([\s\S]*?)(<\/div>|$)|<div(?:\s+data-[a-z-]*(?:=(?:"[^"<>]*"?)?)?)+(?:\s+d?a?t?a?)?\s*…?$/gi;
export function calloutWords(text: string): string {
  return text.replace(CALLOUTS, (all: string, attrs?: string, inner?: string, end?: string) => {
    if (attrs === undefined || inner === undefined) return all.startsWith("`") ? all : "";
    const words = (end ? inner : inner.replace(/<(?:\/?[a-z][a-z0-9]*(?:\s[^<>…]*)?|\/)?(…?)$/i, "$1"))
      .replace(/<\/?(?:p|br|ul|ol|li|h[1-6]|blockquote)(?:\s[^<>]*)?\/?>/gi, " ").replace(/<\/?(?:strong|em|b|i|u|s|del|code|a|span)(?:\s[^<>]*)?>/gi, "")
      .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
    return ` ${/\sdata-emoji="([^"]*)"/i.exec(attrs)?.[1] ?? ""} ${words} `.replace(/\s+/g, " ");
  });
}
/** A note's first words for its line in the list: the hub's preview without its markdown, and without its own title
 *  said again; its types first when it is a record of a type. */
export function wordsOf(r: { title: string; preview?: string; types: string[]; shape?: "v34"; path?: string }): string {
  // a link reads as its words (a wikilink by its note's name, not its folder); image embeds (complete or truncated by
  // the hub's preview) are stripped so storage UUIDs never leak into list rows; a name keeps its own underscores
  // (a link the hub's preview cut off before its end can't say its name yet: it reads "…")
  const flat = (x: string) => calloutWords(x)
    .replace(/!\[[^\]]*\]\([^)]*(?:\)|$)/g, " ")
    .replace(/!?\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, a: string, b?: string) => b ?? a.split("/").pop() ?? a)
    .replace(/!?\[\[[^\]]*$/, " …")
    .replace(/\[([^\]]*)\]\([^)]*(?:\)|$)/g, "$1")
    .replace(/(^|\s)#{1,6}\s+/g, "$1")
    // (a ">" is a quote's mark only where a word would start, and not between two numbers)
    .replace(/[*`~]/g, "").replace(/(?<=^|\s)(?<!\d\s)>+|(?<=\d\s)>+(?!\s?\d)/g, "").replace(/(^|\s)_+(?=\S)|(?<=\S)_+(?=\s|$)/g, "$1")
    // a list's items, which the hub's preview runs into one line ("Twine - A hand fork - [ ] Ask"): its marks read as a pause
    .replace(/(^|\s)-\s+(?:\[[ xX]\]\s+)?/g, (_m, lead: string) => (lead ? " · " : "")).replace(/(^|\s)\[[ xX]\]\s+/g, "$1").replace(/\s+/g, " ").trim();
  const raw = (r.preview ?? "").trim();
  let words = flat(raw);
  const title = flat(r.title).replace(/…$/, "");
  const undated = title.replace(/^\d{4}-\d{2}-\d{2}\s+/, "");
  const stripLead = (head: string) => {
    if (head && words.toLowerCase().startsWith(head.toLowerCase()) && !/^[\p{L}\p{N}_]/u.test(words.slice(head.length))) {
      words = words.slice(head.length);
      return true;
    }
    return false;
  };
  // its own title, said first, isn't said again: the whole title (or undated title for YYYY-MM-DD notes), ending where a word ends ("Plan" isn't cut out of "Planning")
  if (!stripLead(title) && (undated === title || !stripLead(undated))) {
    // it opens with a heading that is the start of its name ("# Journal" in "Journal 2026-11-27"): those words go too
    if (raw.startsWith("#")) { const t = title.split(" "), w = words.split(" "); let n = 0; while (n < t.length && n < w.length - 1 && t[n].toLowerCase() === w[n].toLowerCase()) n++; words = w.slice(n).join(" "); }
  }
  // a type its folder already says ("journal" in Journal/, "recipe" in Recipes/) isn't said twice on its line
  const shownTypes = r.types.filter((t) => t.toLowerCase() !== "note" && !(r.path && echoesFolder(typeLabel(t, r), r.path)));
  return [...shownTypes.map((t) => typeLabel(t, r)), words.replace(/^[\s.:,;·–—-]+/, "")].filter(Boolean).join(" · ");
}
/** Does a type only repeat the name of the folder a record is in: the folder is the type, or its plural ("journal" in
 *  Journal/, "recipe" in Recipes/, "story" in Stories/)? */
export function echoesFolder(type: string, path: string): boolean {
  const plain = (x: string) => x.toLowerCase().replace(/[-_]+/g, " ").trim();
  const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
  const f = plain(dir.slice(dir.lastIndexOf("/") + 1)), t = plain(type.slice(type.lastIndexOf("/") + 1));
  return !!f && !!t && (f === t || f === `${t}s` || f === `${t}es` || (t.endsWith("y") && f === `${t.slice(0, -1)}ies`));
}
/** The stretches a list of notes is told in, as a notes app does: today, yesterday, the last seven days, the month, the
 *  year, and before. Each row says its own date. */
export function dayOf(at: string | null, now = Date.now()): string {
  const t = at ? new Date(at).getTime() : NaN;
  if (Number.isNaN(t)) return "Undated";
  // where today, this month and this year began, by the device's clock
  const day = new Date(now); day.setHours(0, 0, 0, 0);
  const month = new Date(day); month.setDate(1);
  const year = new Date(month); year.setMonth(0);
  const start = day.getTime();
  if (t >= start) return "Today";
  if (t >= start - 86_400_000) return "Yesterday";
  if (t >= start - 6 * 86_400_000) return "Last 7 days";
  if (t >= month.getTime()) return "Earlier this month";
  if (t >= year.getTime()) return "Earlier this year";
  return "Before this year";
}
/** Do a note's words open with a line of their own that can be drawn as its title: one short line, then a blank line or
 *  nothing. A first paragraph of several lines (a quick note with no blank line) or a long one is words, not a title. */
export function opensWithItsName(body: string): boolean {
  return /^[^\n]{1,80}(?:\n[^\S\n]*\n|\s*$)/.test(body.replace(/^\s+/, ""));
}
/** The line that names a new note, and where it ends in its words: the first line with a letter or a digit in it, after
 *  any front matter (a --- … --- block at the top): not a rule, a fence or a comment's marks alone. */
function namingLine(text: string, writing = false): { line: string; end: number } | null {
  const lines = text.split("\n");
  let i = 0, at = 0;
  if (lines[0]?.trim() === "---") {
    const close = lines.findIndex((l, k) => k > 0 && l.trim() === "---");
    // (no closing --- yet: while every line after it is a key, it is front matter still being written, and its keys
    // aren't the name; a line of words after it makes the --- a rule, passed over like any line without words)
    const open = close < 0 && lines.slice(1).every((l) => !l.trim() || /^[\w-]+\s*:/.test(l));
    if (close > 0 || open) { if (writing && open) return null; for (; i <= (close > 0 ? close : lines.length - 1); i++) at += lines[i].length + 1; }
  }
  for (; i < lines.length; i++) { if (/[\p{L}\p{N}]/u.test(lines[i])) return { line: lines[i], end: at + lines[i].length }; at += lines[i].length + 1; }
  return null;
}
/** Is the line that names a new note written out: a line follows it (its words go on, so it is finished)? */
export const namingLineDone = (text: string): boolean => { const n = namingLine(text, true); return !!n && text.indexOf("\n", n.end) === n.end; };
/** The name a line gives a new note: a heading's #, a list's mark, and the marks a file's name can't hold (and the vault
 *  won't take: a %, an ending a page's or a component's code has) go; 80 letters at most, cut at a word and never through
 *  an emoji. "" when nothing is left, or what is left reads as an id. */
export function lineName(text: string): string {
  const first = (namingLine(text)?.line ?? "").trim().replace(/^#{1,6}\s+/, "").replace(/^(?:[-+*]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, "");
  let name = first.replace(/[#*_`>\[\]\\/:?"<>|^%]/g, " ").replace(/\s+/g, " ").trim();
  const chars = Array.from(name);
  if (chars.length > 80) { const cut = chars.slice(0, 81).join(""), sp = cut.lastIndexOf(" "); name = (sp > 20 ? cut.slice(0, sp) : chars.slice(0, 80).join("")).trim(); }
  name = name.replace(/^[.\s]+|[.\s]+$/g, "").replace(/\.(html?|tsx|jsx)$/i, " $1");
  // (the shapes an id has: a ULID, a UUID, a long hex with a letter in it; a long number is a name)
  return ID_NAME.test(name) && /[a-z]/i.test(name) ? "" : name;
}
/** Where New note puts its words: Notes/<its first line> (lineName), as Capture names a note by its first words ("Write.
 *  The first line names it."); a note with no line of words is named by when it was made. Never an id: an id's name
 *  reads as noise and no [[link]] would find it. */
export function notePath(text: string, at = new Date()): string {
  return `Notes/${lineName(text) || `Note ${when.stamp(at)}`}`;
}
/** The vault refused a new note's name: a note is there already (409; the vaults module says path_taken or conflict). */
const nameTaken = (e: unknown) => (e as { status?: number })?.status === 409 || /^(?:path_taken|conflict)\b|failed: conflict|\bconflict:|path[_ ]conflict|already (?:taken|exists)/i.test(String((e as { message?: string })?.message ?? e));
/** A new note at `path`, made by `create`; a name already taken gets a number (" 2", " 3", …), as Capture's does. */
export async function makeNamed<T>(create: (path: string) => Promise<T>, path: string): Promise<T> {
  for (let n = 1; ; n++) {
    try { return await create(n === 1 ? path : `${path} ${n}`); }
    catch (e) { if (!nameTaken(e) || n >= 20) throw e; }
  }
}
/** A path's last part that is an id, not a name (a ULID, a UUID, or the hex New note named notes by before 0.9.1) */
const ID_NAME = /^(?:[0-9A-HJKMNP-TV-Z]{26}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{16,})$/i;
/** Do a note's own words say its name: it is named by its first words (its path ends in an id), or it opens with its
 *  name as its first line? Then the name isn't drawn over them a second time. */
export function saysItsName(r: { id: string; path: string; extension?: string; title: string; body?: string }): boolean {
  const ext = typeof r.extension === "string" ? r.extension.replace(/^\./, "").trim().toLowerCase() : "";
  if (ext === "csv" || ext === "yaml" || ext === "yml" || ext === "json") return false;
  const last = (r.path.split("/").filter(Boolean).pop() ?? "").replace(/\.(md|html?|tsx|jsx)$/i, "");
  if (!r.id || !last || ID_NAME.test(last)) return true;
  const first = ((r.body ?? "").split("\n").find((l) => l.trim()) ?? "").replace(/^\s*#{1,6}\s+/, "").trim();
  if (!first) return false;
  if (first.toLowerCase() === r.title.trim().toLowerCase()) return true;
  // dated filename ("2026-12-18 Morning light in the south garden") whose body opens with "# Morning light in the south garden":
  // don't draw two giant titles back to back
  const dated = /^\d{4}-\d{2}-\d{2}\s+(.+)$/.exec(r.title.trim());
  if (dated && first.toLowerCase() === dated[1].trim().toLowerCase()) return true;
  // named by its first line as New note names it (lineName: "Groceries:" is Notes/Groceries, "- [ ] Call the shop" is
  // Notes/Call the shop); in Notes/, where New note writes: elsewhere a "- Groceries" list under its name is a list.
  // (A second note of one name, "Architecture Notes 2", keeps its title drawn: the number tells it apart.)
  const said = /^notes\//i.test(r.path) ? asWords(lineName(r.body ?? "")) : "";
  if (said && said === asWords(r.title)) return true;
  // a capture is named by its first words (Capture's pathFor: ten at most, its marks made spaces, the time after a name
  // already taken): its words open with its name, so the name isn't drawn over them again
  const name = asWords(r.title.replace(/ \d{4}-\d{2}-\d{2} \d{2}-\d{2}(?:-\d{2})?(?: \d+)?$/, ""));
  const words = asWords((r.body ?? "").replace(/^\s*#{1,6}\s+/, ""));
  return name.includes(" ") && words.startsWith(name) && !/^[\p{L}\p{N}]/u.test(words.slice(name.length));
}
/** Words as a capture's name is made of them: its marks made spaces, one space between words, any case. */
const asWords = (t: string) => t.replace(/[#*_`>\[\]\\/:?"<>|^]/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
/** A notes list after a save from the note open beside it: that note leads, with its new words; nothing is read. */
export function withSaved<T extends { id: string }>(rows: readonly T[], n: T & { body?: string }): T[] {
  const { body, ...row } = n;
  const was = rows.find((r) => r.id === n.id);
  return [{ ...(was ?? {}), ...(row as unknown as T), ...(body !== undefined ? { preview: body.replace(/\s+/g, " ").trim().slice(0, 120) } : {}) }, ...rows.filter((r) => r.id !== n.id)];
}
/** The folders to leave out of the list of the notes outside them ("House" → "House/"). */
export const outsideOf = (folders: { name: string }[]): string[] => folders.map((f) => `${f.name}/`);
/** Is a folder one whose notes stay in the newest-first list, not folded away: the one New note writes to ("Notes/<first line>"),
 *  and Inbox, where Capture puts what is written down quickly (a capture just saved shows at the top, under Today). */
export const isNotesFolder = (name: string) => ["notes", "inbox"].includes(name.toLowerCase());
/** The folder a row in the newest-first list says it is in, when that helps: Inbox, Projects/Garden, Meetings… (Notes/ stays quiet). */
export const listedIn = (path: string) => {
  const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
  if (!dir || /^notes$/i.test(dir)) return "";
  return dir;
};
/** Rows read further down, laid under a newer read of the head (what should be in the head and isn't was deleted or moved out). */
export function mergeHead<T extends { id: string; updatedAt: string | null }>(head: readonly T[], was: readonly T[] | null, moreBelow: boolean): T[] {
  if (!was || !moreBelow) return [...head];
  const ids = new Set(head.map((r) => r.id)), oldest = head[head.length - 1]?.updatedAt ?? "";
  return [...head, ...was.filter((r) => !ids.has(r.id) && (r.updatedAt ?? "") < oldest)];
}
/** One shown name, one writer: two writers shown alike on one screen (two apps both named "Claude", two phones) are
 *  told apart by number, over everything the screen shows (Changes after Older changes, a record's History with its
 *  maker). The writer whose first change shown is earliest keeps the name; the next is "Claude (an app) (2)". By which
 *  writer it was (`from`), never by the name, so a name someone chose ("Claude (2)") can't take another's place. */
const ONE_WRITER_LABEL = /\(an app\)$|^You, (?:on |in )/;
export function numberedWho<T extends { from?: string; at: string; who: string }>(items: readonly T[]): T[] {
  const first = new Map<string, { at: string; who: string }>();
  for (const x of items) { const f = x.from ?? x.who, was = first.get(f); if (!was || x.at < was.at) first.set(f, { at: x.at, who: x.who }); }
  const byWho = new Map<string, string[]>();
  for (const [f, w] of [...first].sort((a, b) => (a[1].at < b[1].at ? -1 : a[1].at > b[1].at ? 1 : a[0] < b[0] ? -1 : 1))) byWho.set(w.who, [...(byWho.get(w.who) ?? []), f]);
  const label = new Map<string, string>();
  // Only names that stand for one writer each are numbered: a name an app chose ("… (an app)") and one of the person's
  // own devices ("You, on …", "You, in …"). A person's name, "Not recorded" and the like cover one person over every
  // channel they wrote through (mcp, api, no stamp): never "Bo (2)".
  for (const [who, fs] of byWho) if (ONE_WRITER_LABEL.test(who)) fs.forEach((f, i) => label.set(f, i ? `${who} (${i + 1})` : who));
  return items.map((x) => { const l = label.get(x.from ?? x.who); return l && l !== x.who ? { ...x, who: l } : x; });
}
/** What the module calls a write the hub stamped no writer on (src/applet/changes.ts `writerName`). */
export const NOT_RECORDED = "Not recorded";
/** What is known of a record the hub stamped no maker on (T-641: made before the vault kept who wrote what), in plain
 *  words, never a name made up for it: "Imported" when its tags or fields say an import or an ingest brought it,
 *  "Starter note" for a guide a new vault starts with (core's welcome pack tags them `guide`), else "Before sharing" in
 *  a vault others are in, "Original note" in one of the person's own alone. */
export function unstamped(r: { path: string; tags: string[]; types?: string[]; fields?: Record<string, unknown> }, shared: boolean): string {
  const names = [...r.tags, ...(r.types ?? [])];
  const f = r.fields ?? {};
  const said = [f.source, f.origin, f.via].filter((x): x is string => typeof x === "string");
  if (names.some((t) => /^(?:import(?:ed)?|ingest(?:ed)?)(?:\/|$)/i.test(t)) || said.some((x) => /\b(?:import(?:ed)?|ingest(?:ed)?)\b/i.test(x))
    || ["imported_from", "imported_at", "import_source", "ingested_at", "ingested_from"].some((k) => f[k] !== undefined && f[k] !== null && f[k] !== "")) return "Imported";
  if (names.some((t) => /^(?:guide|starter|welcome)$/i.test(t)) || /^getting started(?:\.md)?$/i.test(r.path)) return "Starter note";
  return shared ? "Before sharing" : "Original note";
}
/** A change's line: "Made by Bo"; one the hub stamped no writer on says what is known instead ("Imported", "Changed ·
 *  Before sharing"), never "by" a made-up name. */
export const byLine = (c: Pick<Change, "op" | "who" | "unstamped">, op: string, shared: boolean) => (c.unstamped ? (c.op === "created" ? c.who : shared ? `${op} · ${c.who}` : op) : `${op} by ${c.who}`);
/** A writer the hub stamped nothing on, said as what is known (T-641): a record's making by `unstamped`, a change to
 *  it "Before sharing" (or "Original note" in a vault of the person's own alone). Any other writer as it was. */
export function honestWho(who: string, r: { path: string; tags: string[]; types?: string[]; fields?: Record<string, unknown> } | null, made: boolean, shared: boolean): { who: string; unstamped?: boolean } {
  if (who !== NOT_RECORDED) return { who };
  return { who: made && r ? unstamped(r, shared) : shared ? "Before sharing" : "Original note", unstamped: true };
}

/** One choice of the notes list's Made by filter (T-641): a person (their `by` stamp; what their AIs made left out by
 *  `notVia`), or one AI or app of theirs (`via`). */
export type MadeBy = { key: string; label: string; by: string; via?: string; notVia?: string[]; you: boolean; ai: boolean };
/** The Made by choices from the makers of the notes seen: You first (then your AIs), then each other person by name,
 *  each followed by their AIs ("Bo", "Bo's Claude"). A person no one named is "Someone else" (numbered when there are
 *  two). A row with no `by` stamp is no one's choice. */
export function madeByChoices(rows: readonly { maker?: Maker; madeBy?: string }[]): MadeBy[] {
  type P = { by: string; you: boolean; name: string | null; ais: Map<string, string> };
  const people = new Map<string, P>();
  for (const r of rows) {
    const m = r.maker;
    if (!m?.by) continue;
    const p = people.get(m.by) ?? { by: m.by, you: m.you, name: null, ais: new Map<string, string>() };
    if (m.you) p.you = true;
    if (m.person && !p.name) p.name = m.person;
    if (m.ai && m.via && !p.ais.has(m.via)) p.ais.set(m.via, r.madeBy || m.via.replace(/^key:/, ""));
    people.set(m.by, p);
  }
  const ps = [...people.values()];
  const you = ps.filter((p) => p.you), others = ps.filter((p) => !p.you).sort((a, b) => (a.name ?? "\uffff").localeCompare(b.name ?? "\uffff") || a.by.localeCompare(b.by));
  let unnamed = 0;
  const out: MadeBy[] = [];
  for (const p of [...you, ...others]) {
    const label = p.you ? "You" : p.name ?? (++unnamed > 1 ? `Someone else (${unnamed})` : "Someone else");
    out.push({ key: `p:${p.by}`, label, by: p.by, you: p.you, ai: false, ...(p.ais.size ? { notVia: [...p.ais.keys()] } : {}) });
    for (const [via, name] of [...p.ais].sort((a, b) => a[1].localeCompare(b[1]) || a[0].localeCompare(b[0]))) out.push({ key: `w:${p.by}|${via}`, label: name, by: p.by, via, you: p.you, ai: true });
  }
  // two choices that read alike (two AIs of one name, two people of one name) are numbered, the first kept bare
  const n = new Map<string, number>();
  return out.map((c) => { const k = (n.get(c.label) ?? 0) + 1; n.set(c.label, k); return k > 1 ? { ...c, label: `${c.label} (${k})` } : c; });
}
/** What a row of a shared vault's list says made it: "You" for the person (any device of theirs), an AI or app by its
 *  name ("Bo's Claude"), someone else by theirs; a note the hub stamped no maker on, what is known of it. Nothing where
 *  the list didn't say (an older app). */
export function madeWords(r: Pick<Rec, "maker" | "madeBy" | "createdBy" | "createdVia" | "path" | "tags" | "types" | "fields">, shared: boolean): string {
  if (r.maker) return r.maker.you && !r.maker.ai ? "You" : r.madeBy && r.madeBy !== NOT_RECORDED ? r.madeBy : r.maker.person ?? "Someone else";
  if (r.createdVia === undefined) return "";
  return !r.createdBy && !r.createdVia ? unstamped(r, shared) : r.madeBy && r.madeBy !== NOT_RECORDED ? r.madeBy : "";
}
/** The words on a button that acts on one record, naming it, so two such buttons side by side are never alike: "Put back
 *  “Soup”", "Delete “Soup”", "Put back “Soup” anyway". Its words are cut short past 40 characters; its name for a screen
 *  reader (`name`) keeps the whole title. */
export function onRecord(verb: "Put back" | "Delete", title: string, anyway = false): { text: string; name: string } {
  const whole = title.replace(/\s+/g, " ").trim() || "this record";
  const chars = Array.from(whole);
  // cut at a word's end when one is near
  const cut = chars.slice(0, 39).join(""), space = cut.lastIndexOf(" ");
  const short = chars.length > 40 ? `${(space >= 28 ? cut.slice(0, space) : cut).trimEnd()}…` : whole;
  const say = (t: string) => `${verb} “${t}”${anyway ? " anyway" : ""}`;
  return { text: say(short), name: say(whole) };
}
/** The runs of changes (newest first, as Changes shows them) that may go on in changes not read yet: one read pages
 *  20 records, so a writer's run can cross into the next page. `until` is the latest time an unread change can have
 *  (the hub's word, `vaults.changes`): such a change can join a run only by sorting just below it, on its day. */
export function openRuns<R extends { day: string; changes: readonly { at: string }[] }>(runs: readonly R[], more: boolean, until: string | null, dayOf: (at: string) => string): Set<R> {
  const out = new Set<R>();
  if (!more) return out;
  // more to read and no word on how far: the oldest run may go on
  if (!until) { if (runs.length) out.add(runs[runs.length - 1]); return out; }
  runs.forEach((r, i) => {
    const oldest = r.changes[r.changes.length - 1].at, next = runs[i + 1];
    if ((!next || next.changes[0].at <= until) && (oldest <= until || dayOf(until) === r.day)) out.add(r);
  });
  return out;
}
/** Each writer's changes in a row (newest first), under the day the newest of them was made: by which writer it was,
 *  not its name, so putting back one writer's run never takes another's (two apps of one name stay two runs). */
export function runsOf<C extends { key: string; at: string; who: string; from?: string; mine: boolean }>(all: readonly C[], dayOf: (at: string) => string): { key: string; day: string; who: string; from: string; mine: boolean; changes: C[] }[] {
  const runs: { key: string; day: string; who: string; from: string; mine: boolean; changes: C[] }[] = [];
  for (const c of all) {
    const last = runs[runs.length - 1];
    const day = dayOf(c.at), from = c.from ?? c.who;
    if (last && last.from === from && last.day === day) last.changes.push(c);
    else runs.push({ key: c.key, day, who: c.who, from, mine: c.mine, changes: [c] });
  }
  return runs;
}
/** A run's Put back, for `n` records (`first`: the one when it is one): "Put all 6 back" only when the run is whole;
 *  one that may go on in older changes (`going`) puts back "these 6"; "Put back anyway" once it has warned. */
export function runWords(n: number, first: string, going: boolean, anyway: boolean): { text: string; name: string } {
  if (anyway) return { text: "Put back anyway", name: "Put back anyway" };
  if (n === 1) return onRecord("Put back", first);
  const t = going ? `Put back these ${n}` : `Put all ${n} back`;
  return { text: t, name: t };
}
/** Was this change put back? This device put it back (`puts`), or the record's very next change undid it: a put back
 *  after a change; a deletion after a making; a put back after a deletion. A put back further on may have gone to another
 *  version, so it isn't taken as this one's. */
export function putBackOf(c: Change, all: Change[], puts: string[]): { who?: string; at?: string } | null {
  const next = all.filter((x) => x.id === c.id && x.at > c.at).sort((a, b) => (a.at < b.at ? -1 : 1))[0];
  if (next && (next.op === "restored" ? !c.recreated : c.op === "created" || c.recreated ? next.op === "deleted" : false)) return { who: next.who, at: next.at };
  return puts.includes(c.key) ? {} : null;
}

/** What "Put all" does for a run: the records it puts back (each to how it was before the run's first change to it), so
 *  its button's number is that many; and for every other change in the run, why it isn't counted (so the run's
 *  "9 changes" and the button's "6" say what they are). */
export function planOf(run: Change[], all: Change[], puts: string[]): { plan: Change[]; notes: string[] } {
  const first = new Map<string, Change>();
  let already = 0, own = 0, kept = 0, more = 0;
  // newest first: a later change of the same record replaces the earlier one, the run's first to it
  for (const c of run) {
    if (c.own) own++;
    else if (putBackOf(c, all, puts)) already++;
    else if (c.before === null && !(c.op === "created" && !c.mine)) kept++;
    else { if (first.has(c.id)) more++; first.set(c.id, c); }
  }
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  return { plan: [...first.values()], notes: [
    already ? `${already} already put back` : "", own ? `${own} ${own === 1 ? "is" : "are"} the app's own` : "", kept ? `${n(kept, "new record", "new records")} of yours, kept` : "",
    more ? `${n(more, "more change", "more changes")} to a record already counted` : "",
  ].filter(Boolean) };
}
/** What is left to read once Changes' first page is read again over pages read before: what was left then, unless more
 *  was written since than a page holds (the first page's unread part reaches past the newest change read before: a
 *  `gap`, and Older changes reads on from the top again). */
export function merged(p: { more: boolean; until?: string | null; changes: readonly { at: string }[] }, x: { more: boolean; until?: string | null }): { more: boolean; until: string | null; gap: boolean } {
  const gap = x.more && (!x.until || !p.changes.length || x.until >= p.changes[0].at);
  return gap ? { more: true, until: x.until ?? null, gap } : { more: p.more, until: p.more ? p.until ?? null : null, gap };
}
// ── end pure helpers ──

/** Who else is in a vault, for the line under its name (T-476): the names of its people, once its Sharing screen has
 *  read them (null: nobody can say). The line itself asks nothing: an applet has 60 calls in 10 s (contract.ts LIMITS),
 *  a vault's notes use most of them when they open, and one more call there made a busy screen wait for its own reads
 *  (CI: viewer.spec "a new type", packs.spec "Make this a template"). */
export const peopleKnown = new Map<string, string[] | null>();
/** The vaults the notes list saw someone else's note in, this session (T-641): shared, whatever Sharing has read. */
export const othersSeen = new Set<string>();
/** Is a vault shared: someone else's, one of the person's own that Sharing says others are in, or one whose notes
 *  were seen to be made by someone else. One of their own alone reads as theirs, uncluttered. */
export const isShared = (v: Pick<Held, "key" | "mine">) => !v.mine || !!peopleKnown.get(v.key)?.length || othersSeen.has(v.key);
