// Vault: Parachute's own way to see what is in your vaults (T-476). A vault opens on its notes, as a notes app does
// (Aaron, 11-27: "Good simple defaults like an apple notes"): newest first, each with its first words, a search, and New
// note, typed straight in and kept as you go. One step away: your vaults, each one's types with how many records
// each has, a type's records as a table (its fields as columns: sort, filter, group, saved views), and a record: its
// fields (changed where they stand), types and tags, its words, what links to it and from it, and its history. A record
// no other applet opens opens here. Sharing says who reaches a vault in one list (your AIs and agents, then people, then
// apps and devices: this app, its applets, every key and app the hub lets in), connects an AI or gives it a key to some
// of its types, invites someone, and takes access back. Changes says what changed
// in a vault, by whom (your AI by its key's name), each before and after, and puts a change, or a writer's run of them,
// back: putting back is a change of its own, kept in history (docs/VAULT.md "Changes").
// It asks the app for the vaults the person gives it (`vaults`; docs/ACCESS.md proposal 5) and what reaches them (`sharing`).
// An ordinary applet otherwise: a note in your vault (Applets/Vault); change it, or ask your AI to.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
// Table, Fields and the vaults calls are level 3, Changes' calls (vaults.changes, compare, restore, remove) level 5, and
// who reaches a vault (vaults.reach, manage, giveKey, endReach, stopManaging) level 6: its record says `needs: 6`, so an
// older app says to update
import { app, Button, Empty, Field, Fields, Link, link as links_, List, Loading, Note, onBack, onFresh, onLaunch, onShown, Page, Problem, ready, Search, Table, Tabs, toast, useSaved, vaults, when, Write } from "parachute";

type Held = { key: string; name: string; host: string; mine: boolean; home: boolean; level: "read" | "write" | null;
  /** the person reaches more than this one vault (T-476); absent from an older app */
  several?: boolean;
  /** where a published record is read (this plus its id): null where the hub has none; absent from an older app */
  view?: string | null; reach?: "this-device" | "network" | "anyone";
  /** on Parachute Cloud: who reaches it is on Cloud's account page (Settings › Your account); absent from an older app */
  cloud?: boolean;
  /** T-476, absent from an older app: its hub and name (how a hidden vault is named); someone else's: what the person may
   *  do there, as its door said (absent: not said); hidden from this list by the person; where they say what their AI
   *  may do in it */
  ref?: string; may?: "read" | "write"; hidden?: boolean; aiPage?: string };
/** A vault the person reaches that this device doesn't hold (T-476): one of theirs not opened here, one shared with them,
 *  or one on another Parachute their AI reaches (`elsewhere`, not opened in the app yet). */
type Other = { ref: string; name: string; host: string; mine: boolean; may: "read" | "write" | null; hidden: boolean; elsewhere: boolean; page: string | null };
/** May the person change notes here: their own, or held for writing, or someone else's whose door didn't say "read only"
 *  (the first change asks for write, and the door refuses it where they may only read: MAP gap 5). */
const mayChange = (v: Pick<Held, "mine" | "level" | "may">) => v.mine || v.level === "write" || v.may !== "read";
type Spec = { type?: string; enum?: unknown[]; description?: string; cardinality?: string };
type TypeRow = { name: string; kind: "type" | "tag"; count: number; description: string | null; fields: Record<string, Spec> };
type Rec = { id: string; path: string; title: string; createdAt: string | null; updatedAt: string | null; types: string[]; tags: string[]; fields: Record<string, unknown>;
  /** the app's own (its settings, approvals, saved views): out of Lately and search unless asked for; absent from an older app */
  own?: boolean;
  /** its first words on one line, as the hub's lists carry them; absent from an older app */
  preview?: string;
  body?: string; body_rev?: string; createdBy?: string | null; createdVia?: string | null; updatedBy?: string | null; updatedVia?: string | null;
  /** who made it and who changed it last, as a person reads them (level 5), and whether this device's Parachute made it */ madeBy?: string; changedBy?: string; madeMine?: boolean; madeFrom?: string; links?: { dir: "out" | "in"; id: string; path: string; relationship: string }[] };
type Where = { field: string; op: string; value: unknown };
type View = { name: string; layout: "table" | "list"; sort: { by: string; dir: "asc" | "desc" } | null; where: Where[]; group: string | null; id?: string };
type At = { vault: string | null; type: string | null; record: string | null; sharing?: boolean;
  /** the person went back to the list of vaults (T-476): it opens there next time; until then, on the main vault */ list?: boolean; changes?: boolean; packs?: boolean;
  /** the vault's types and tables, one step from its notes */ tables?: boolean;
  /** the applets kept in this vault (the person's own, an AI's): one step from its notes */ applets?: boolean;
  /** a new note being written, not in the vault until it has words: its key keeps the box in place when it is made */ fresh?: string | null };
type Change = { key: string; id: string; path: string; title: string; op: "created" | "changed" | "deleted" | "restored"; at: string; via: string | null; kind: string | null;
  by: string | null; mine: boolean; who: string;
  /** which writer it was (changes.ts `writerKey`): each writer's changes run together by this, never by the name */ from?: string; unnamed?: boolean; before: number | null; after: number | null; gone: boolean; own: boolean; made?: string | null; recreated?: boolean; seen?: string | null };
type Side = { path: string; body: string; fields: Record<string, unknown>; types?: string[]; tags?: string[] };
type Sides = { before: Side | null; after: Side | null };

const PAGE = 100;
const VIEWS = "Parachute/Views/";
const PLAIN: View = { name: "All", layout: "table", sort: null, where: [], group: null };
const kindOf = (s: Spec | undefined, v?: unknown) => {
  if (s?.enum?.length) return "choice";
  const t = s?.type ?? (typeof v === "number" ? "number" : typeof v === "boolean" ? "boolean" : Array.isArray(v) ? "array" : "string");
  return t === "boolean" ? "yesno" : t === "integer" || t === "number" ? "number" : t === "date" ? "date" : t === "array" ? "list" : "text";
};
const shown = (v: unknown) => (v === null || v === undefined || v === "" ? "" : typeof v === "boolean" ? (v ? "yes" : "no") : Array.isArray(v) ? v.join(", ") : typeof v === "object" ? JSON.stringify(v) : String(v));
const label = (name: string) => name.replace(/_/g, " ");
/** "a" or "an" before a word, by how it sounds as most words go: an invoice, an hour, a user, a url (src/kit/packs.ts has
 *  the same). */
const aOrAn = (w: string) => `${/^(?:hour|honest|honou?r)/i.test(w) || (/^[aeiou]/i.test(w) && !/^(?:uni|us[aeiu]|usb|uti|ur[aeol]|uu|one|once|eu)/i.test(w)) ? "an" : "a"} ${w}`;
/** A reference names a record by its path: shown by the record's name (its last part), as a person reads it. */
const isRef = (s: Spec | undefined) => s?.type === "reference";
const shownAs = (s: Spec | undefined, v: unknown) => (isRef(s) && v !== null && v !== undefined && v !== ""
  ? (Array.isArray(v) ? v : [v]).map((x) => (typeof x === "string" ? x.split("/").pop() || x : shown(x))).join(", ") : shown(v));
const folderOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/") + 1) : "");
/** A linked record's name from its path: its last segment, unless that is an id (a record with no name of its own). */
const pathTitle = (path: string) => { const last = (path.split("/").filter(Boolean).pop() ?? "").replace(/\.(md|html?|tsx|jsx)$/i, ""); return !last || /^(?:[0-9A-HJKMNP-TV-Z]{26}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{16,})$/i.test(last) ? "A record with no name" : last; };
/** Where a record sits, as a list says it: its folder, or "Parachute's own" for the app's own (never its path). */
const whereOf = (r: Rec) => (r.own ? "Parachute's own" : folderOf(r.path));
/** The same from a path alone (a link's other end): the app's folders are "Parachute's own". */
const whereAt = (path: string) => (/^\.?parachute\/(?!from\/)/i.test(path) ? "Parachute's own" : folderOf(path));
/** Where a vault is, only to tell apart two vaults of one name: its site, or its whole address when the site is shared. */
const placeOf = (v: Held, list: Held[]) => {
  const twins = list.filter((o) => o !== v && o.name === v.name);
  if (!twins.length) return "";
  const site = (h: string) => h.replace(/:\d+$/, "");
  return `on ${twins.some((o) => site(o.host) === site(v.host)) ? v.host : site(v.host)}`;
};
/** The hub turned down this device's sign-in to the vault, and its refresh (shell/vaultsDeps.ts): its sign-in ended, its
 *  access was taken back, or the account is gone. Said in words, never as the code (T-476 walk: `no_reach` on screen). */
const refused = (e: any) => /no_reach/.test(String(e?.message ?? e ?? ""));
const said = (e: any) => (refused(e) ? "Parachute's sign-in to this vault has ended, or its owner ended your access. See Settings" : String(e?.message ?? e ?? "it failed").slice(0, 200));
/** A read that failed: a vault whose hub refused this device's sign-in in its own words (someone else's: they may have
 *  ended your access; yours: sign in again); anything else as a problem. Try again either way. The words are the app's
 *  (src/vault/failure.ts endedSaying), copied here because an applet can't import app code: keep the two the same. */
function ReadProblem({ error, v, onRetry, children }: { error: unknown; v: { name: string; mine: boolean }; onRetry: () => void; children: string }) {
  if (refused(error)) return <Problem onRetry={onRetry}>{v.mine
    ? `Parachute's sign-in to ${v.name} has ended. Sign in again from Settings.`
    : `You no longer reach ${v.name}. Its owner may have ended your access; you can remove it in Settings.`}</Problem>;
  return <Problem error={error} onRetry={onRetry}>{children}</Problem>;
}

/** What a refused ask says: nothing for the person's own No; "tap again" when no tap was live; else the reason. */
const quiet = (e: unknown, what: string) => {
  const m = said(e);
  if (/not_confirmed/.test(m)) return;
  toast(/needs_tap/.test(m) ? "Tap it again." : `${what}: ${m}`, { error: !/needs_tap/.test(m) });
};
const clean = (s: string) => s.replace(/[#*`>\[\]\\:?"<>|^]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);

const CSS = `
/* one column that never grows past the screen: a wide table scrolls across inside itself, and what is under it (the new
   record's name and Add) stays in view on a phone */
.vlt .cols { display: grid; grid-template-columns: minmax(0, 1fr); gap: calc(var(--gap) * 1.5); }
@media (min-width: 1000px) { .vlt .cols.two { grid-template-columns: minmax(0, 3fr) minmax(280px, 2fr); align-items: start; } .vlt .cols.peek { grid-template-columns: minmax(0, 3fr) minmax(320px, 2fr); align-items: start; } .vlt .side { position: sticky; top: 8px; max-height: calc(100vh - 16px); overflow: auto; padding-left: 24px; border-left: 1px solid var(--line); } }
/* a phone: an open record takes the table's place, its search and buttons too */
@media (max-width: 999px) { .vlt .cols.peek > section, .vlt:has(.cols.peek) .bar, .vlt:has(.cols.peek) .pa-tabs, .vlt:has(.cols.peek) .pa-fields[aria-label="Show only records where"], .vlt:has(.cols.peek) .chips.group { display: none; } }
.vlt .bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 8px; margin: 0 0 var(--gap); }
.vlt .bar .grow { flex: 1; min-width: 12em; }
.vlt .bar .pa-search { margin: 0; }
.vlt .chips { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 0 0 var(--gap); }
.vlt .chips:empty { display: none; }
/* a note's way back to the list, drawn as a page's own (.pa-back) */
.vlt .chip { display: inline-flex; align-items: center; gap: 2px; padding-left: 8px; border-left: 2px solid var(--line); font: var(--fs-small) var(--sans); }
.vlt .chip.type { border-left-color: var(--accent); font-weight: 600; }
.vlt .note-meta { margin: 0 0 var(--gap); font: italic var(--fs-small) var(--serif); color: var(--muted); }
.vlt .sect { margin: calc(var(--gap) * 1.5) 0 8px; font: 600 var(--fs-label) var(--sans); letter-spacing: var(--label-track); text-transform: var(--label-transform); font-variant-caps: var(--label-caps); color: var(--muted); }
.vlt .old { padding: 8px 12px; border-left: 3px solid var(--line); }
.vlt .addr { font: var(--fs-small) var(--mono); overflow-wrap: anywhere; user-select: all; -webkit-user-select: all; }
.vlt .give { margin: 0 0 var(--gap); padding: 8px 12px; border-left: 3px solid var(--accent); }
.vlt .acts { display: flex; flex-wrap: wrap; gap: var(--gap); }
.vlt .run { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; margin: calc(var(--gap) * 1.25) 0 2px; }
.vlt .run .who { font: 600 var(--fs-lead) var(--serif); }
.vlt .run .done { font: italic var(--fs-small) var(--serif); color: var(--muted); }
.vlt .run .when { flex: 1 1 11rem; font: var(--fs-small) var(--sans); color: var(--muted); font-variant-numeric: tabular-nums; }
.vlt .lede { margin: 0 0 var(--gap); font: var(--fs-small) var(--sans); color: var(--muted); }
.vlt .warn { margin: 8px 0; padding: 8px 8px; border-left: 3px solid var(--danger); font: var(--fs-small) var(--sans); }
.vlt .fdiff { display: grid; grid-template-columns: minmax(6em, max-content) 1fr 1fr; gap: 2px 12px; margin: 0 0 var(--gap); font: var(--fs-small) var(--sans); font-variant-numeric: tabular-nums; }
.vlt .fdiff .h { color: var(--muted); font: 600 var(--fs-label) var(--sans); letter-spacing: var(--label-track); text-transform: var(--label-transform); font-variant-caps: var(--label-caps); }
.vlt .fdiff .was { color: var(--muted); text-decoration: line-through; overflow-wrap: anywhere; }
.vlt .fdiff .now { overflow-wrap: anywhere; }
.vlt .ldiff { margin: 0 0 var(--gap); font: var(--fs-small)/1.5 var(--serif); }
.vlt .ldiff p { margin: 0; padding: 1px 8px; white-space: pre-wrap; overflow-wrap: anywhere; border-left: 3px solid transparent; }
.vlt .ldiff .del { color: var(--muted); text-decoration: line-through; border-left-color: var(--line); }
.vlt .ldiff .ins { border-left-color: var(--accent); }
.vlt .ldiff .same { color: var(--muted); }
.vlt .ldiff .gap { color: var(--muted); font: italic var(--fs-small) var(--serif); }
.vlt .ldiff .sign { display: inline-block; width: 1.2em; font-family: var(--mono); }
/* the vault's notes: a calm list (a title, its first words on one line, when), the open note beside it on a computer */
.vlt .np { display: grid; grid-template-columns: minmax(0, 1fr); gap: calc(var(--gap) * 2); }
@media (min-width: 900px) { .vlt .np.pair { grid-template-columns: minmax(260px, 22rem) minmax(0, 1fr); align-items: start; } .vlt .np.pair > .paper { position: sticky; top: 8px; box-sizing: border-box; min-height: calc(100vh - 16px); max-height: calc(100vh - 16px); overflow: auto; padding-left: calc(var(--gap) * 2); border-left: 1px solid var(--line); } }
.vlt .np .pa-row-meta { display: block; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.vlt .np .pa-list { margin-bottom: calc(var(--gap) * 1.25); }
/* every row keeps one inset, in the list's own gutter (the list is that much wider: a row can't draw outside its li,
   which the kit contains), so the row that is open is a quiet fill, its mark and focus ring whole, and its words don't move */
/* (the list's column only: the lists inside the open note beside it keep the kit's own, and its paper never scrolls sideways) */
.vlt .np > :not(.paper) .pa-list ul { margin-inline: -8px; }
.vlt .np > :not(.paper) .pa-row { box-sizing: border-box; padding-inline: 8px; }
.vlt .np > :not(.paper) .pa-row[aria-current="true"] { padding-left: 8px; border-radius: var(--radius); }
/* folders (what the vault holds of notes of no type, by their top folder): collapsible sections on the theme's own rules and type */
.vlt .folder { margin: 0 0 calc(var(--gap) * 1.25); }
.vlt .folder:not([open]) { margin-bottom: 0; }
.vlt .folder > summary { display: flex; align-items: center; gap: 8px; list-style: none; margin: 0 -8px; padding: 8px 8px; border-radius: var(--radius); cursor: pointer; color: var(--text); user-select: none; -webkit-user-select: none; }
.vlt .folder > summary::-webkit-details-marker { display: none; }
.vlt .folder:not([open]) > summary { border-bottom: var(--line-head); border-radius: 0; }
.vlt .folder > summary:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
@media (hover: hover) and (pointer: fine) { .vlt .folder > summary:hover { background: var(--tint); } }
@media (pointer: coarse) { .vlt .folder > summary { min-height: 44px; } }
.vlt .folder-mark { flex: none; display: inline-block; color: var(--muted); transition: transform var(--t-press) var(--ease-out); }
.vlt .folder[open] > summary .folder-mark { transform: rotate(90deg); }
.vlt .folder-name { flex: 1; min-width: 0; overflow-wrap: anywhere; font: 600 var(--fs-small) var(--sans); letter-spacing: var(--label-track); text-transform: var(--label-transform); font-variant-caps: var(--label-caps); color: var(--text); }
.vlt .folder-count { flex: none; font: var(--fs-small) var(--sans); font-variant-numeric: tabular-nums; color: var(--muted); }
.vlt .folder > .pa-list { margin-bottom: 0; }
/* the folders in a folder: set in under its name */
.vlt .folders-in { margin: 2px 0 8px 12px; }
/* the vault's other doors: one line, which scrolls sideways on a phone and never wraps to a second (room above and below for a finger's 44 px) */
.vlt .doors { display: flex; flex-wrap: nowrap; gap: 4px; overflow-x: auto; scrollbar-width: none; margin: -8px -4px calc(var(--gap) * 1.25 - 8px); padding: 8px 4px; }
.vlt .doors::-webkit-scrollbar { display: none; }
.vlt .doors > * { flex: none; }
.vlt .doors .pa-button { padding-inline: 8px; }
/* beside the open note on a computer the list's column is narrow, and nothing scrolls sideways under a pointer: they wrap */
@media (min-width: 900px) { .vlt .doors { flex-wrap: wrap; overflow: visible; } }
.vlt .whosees { margin: -4px 0 var(--gap); font: var(--fs-small) var(--sans); color: var(--muted); }
.vlt .whosees.shared { color: var(--ok, var(--accent)); }
.vlt .readonly { font: italic var(--fs-small) var(--serif); color: var(--muted); }
.vlt .hint { margin: 18vh 0 0; text-align: center; font: italic var(--fs-body) var(--serif); color: var(--muted); }
/* a note's words as a page to write on: no box, the page's own type, as tall as what is written */
.vlt .paper .words { cursor: text; min-height: 4em; margin-bottom: var(--gap); }
/* a note named by its first line: that line is its title, as a note's name is drawn anywhere (.pa-title) */
.vlt .paper .words.named .pa-note > .prose-note > p:first-child { margin: 0 0 .35em; font: var(--title-weight) var(--fs-title)/1.12 var(--display, var(--serif)); letter-spacing: -.015em; text-wrap: balance; }
.vlt .paper .words a, .vlt .paper .words button, .vlt .paper .words summary { cursor: pointer; }
/* (the reader's own size, line and measure, .pa-note's: a tap in the words moves none of them) */
.vlt .paper .pa-write-box { min-height: 9em; max-width: 36em; padding: 0; border: 0; border-radius: 0; background: transparent; font: var(--fs-lead)/1.6 var(--serif); resize: none; overflow: hidden; }
/* (no ring around the page, and no rule beside it: the caret, in the colour of the next thing, says where you are) */
.vlt .paper .pa-write-box { caret-color: var(--primary); }
.vlt .paper .pa-write-box:focus, .vlt .paper .pa-write-box:focus-visible { outline: none; border: 0; box-shadow: none; }
.vlt .paper .pa-write-row { position: sticky; bottom: 0; padding: 8px 0; background: var(--bg, var(--paper, transparent)); }
.vlt .paper .state { font: italic var(--fs-small) var(--serif); color: var(--muted); }
.vlt .paper details.more { margin-top: calc(var(--gap) * 2); }
/* what a change did fills in after the list shows: one line, so a row never grows under the finger */
.vlt .chg .pa-row-meta { display: block; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
`;

export default function Vault() {
  const [list, setList] = useState<Held[] | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const [at, setAt] = useSaved<At>("at", { vault: null, type: null, record: null });
  const go = (next: Partial<At>) => setAt((a: At) => ({ ...a, sharing: false, changes: false, packs: false, applets: false, ...next }));
  // one call a load (an applet has 60 calls in 10 s, contract.ts LIMITS: a screen busy with its own reads must not wait
  // behind Vault asking for its list's extras); the vaults not held and what is hidden are the list's own to ask
  const load = () => vaults.list().then((l: Held[]) => { setList(l); setFailed(null); }, setFailed);
  useEffect(() => {
    // the app sends a vault, and a record in it, when it opens one here (a tap on a record no other applet opens)
    // (Home's line sends `show: "changes"`: the vault's Changes)
    // (and the way back from the hub's yes to manage who reaches a vault: `show: "sharing"`)
    // (and a new vault's "Bring in what you have": `show: "tables"`, its types and tables)
    const take = (l: { vault?: string; record?: string; show?: string } | null) => { if (l?.vault) setAt({ vault: l.vault, type: null, record: l.record ?? null, changes: l.show === "changes" && !l.record, sharing: l.show === "sharing" && !l.record, tables: l.show === "tables" && !l.record,
      // `show: "new"`: a new note there, ready to type in (the host's "Write a note": docs/HOSTING.md)
      fresh: l.show === "new" && !l.record ? freshKey() : null }); };
    ready().then((r: { launch?: { vault?: string; record?: string; show?: string } }) => { take(r.launch ?? null); return load(); }, setFailed);
    // a new start opens on the vault's notes (T-476 demo snag 10: it reopened on Types and tables, or Changes, wherever it
    // was left); a note left open stays open, and the vault too. A new note never written in isn't where it opens either
    setAt((a: At) => ({ ...a, sharing: false, changes: false, packs: false, applets: false, tables: false, type: null, fresh: a.fresh && !a.record ? null : a.fresh }));
    return onLaunch(take);
  }, []);
  // one vault and nothing else: it opens straight on its notes, and with it the person's own, no vault words (T-476)
  const one = !!list && list.length === 1 && !list[0].several;
  // it opens where the person left it: a vault, or the list; the first time, on their main vault (Your vaults is one tap)
  const main = list?.find((x) => x.home && x.mine) ?? null;
  const v = list?.find((x) => x.key === at.vault) ?? (one ? list![0] : list && !at.vault && !at.list ? main : null);
  const toList = () => go({ vault: null, list: true, type: null, record: null, tables: false, fresh: null });
  // Its screens are steps of the app's history (docs/VAULT.md): the app's ‹, the browser's and the phone's Back close
  // the one on top, and the app's bar names the one under it ("‹ Kitchen"). So no screen draws a back link of its own.
  const notes = one && v?.mine ? "Notes" : v?.name ?? "Vault";
  // (the list of vaults is Vault's own first screen, not a step under a vault: "Your vaults" over a vault's name opens it)
  const steps: { label: string; close: () => void }[] = [];
  if (v && (at.sharing || at.changes || at.applets)) steps.push({ label: notes, close: () => go({}) });
  else if (v && (at.tables || at.type || at.packs)) {
    steps.push({ label: notes, close: () => go({ tables: false, type: null, record: null }) });
    if (at.type || at.packs) steps.push({ label: "Types and tables", close: () => go({ type: null, record: null, tables: true }) });
    if (at.type && at.record) steps.push({ label: label(at.type), close: () => go({ record: null }) });
  } else if (v && (at.record || at.fresh)) steps.push({ label: notes, close: () => go({ record: null, fresh: null }) });
  // (held once for each, by its name; each Back calls the close of the screen on top now)
  const closes = useRef(steps);
  closes.current = steps;
  const stepsKey = `${v?.key ?? ""}|${steps.map((x) => x.label).join("|")}`;
  useEffect(() => { const offs = steps.map((x, i) => onBack(() => closes.current[i]?.close(), x.label)); return () => offs.forEach((off) => off()); }, [stepsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  if (failed) return <Page title="Vault"><Problem error={failed} onRetry={load}>Your vaults couldn't be read</Problem></Page>;
  if (!list) return <Page title="Vault"><Loading /></Page>;
  if (!v) return <Vaults list={list} onOpen={(key) => go({ vault: key, list: false, type: null, record: null, tables: false, fresh: null })} onRecord={(vault, record) => go({ vault, record, tables: false, fresh: null })}
    write={(key) => go({ vault: key, list: false, type: null, record: null, tables: false, fresh: freshKey() })} again={load} />;
  if (at.sharing) return <Sharing v={v} left={() => go({})} />;
  if (at.changes) return <ChangesScreen v={v} open={(record) => go({ record, type: null, tables: false, fresh: null })} />;
  if (at.applets) return <AppletsScreen v={v} />;
  if (at.packs) return <Packs v={v} openType={(type) => go({ type, record: null })} />;
  if (at.type) return <TypeScreen key={`${v.key}|${at.type}`} v={v} type={at.type} record={at.record} open={(record) => go({ record })} />;
  // one step from the notes: the vault's types and tables (a search hit there opens among the notes)
  if (at.tables && !at.record) return <VaultScreen v={v} openType={(type) => go({ type, record: null })} open={(record) => go({ record, tables: false, fresh: null })}
    packs={() => setAt((a: At) => ({ ...a, packs: true }))} />;
  return <NotesScreen v={v} alone={one && v.mine} vaults={one ? undefined : toList} record={at.record} fresh={at.fresh ?? null} open={(record) => go({ record, fresh: null })} write={(fresh) => go({ record: null, fresh })}
    made={(record) => setAt((a: At) => ({ ...a, record }))} tables={() => go({ tables: true, record: null, fresh: null })}
    sharing={() => setAt((a: At) => ({ ...a, sharing: true }))} changes={() => setAt((a: At) => ({ ...a, changes: true }))} applets={() => setAt((a: At) => ({ ...a, applets: true }))} />;
}

/** Who else is in a vault, for the line under its name (T-476): the names of its people, once its Sharing screen has
 *  read them (null: nobody can say). The line itself asks nothing: an applet has 60 calls in 10 s (contract.ts LIMITS),
 *  a vault's notes use most of them when they open, and one more call there made a busy screen wait for its own reads
 *  (CI: viewer.spec "a new type", packs.spec "Make this a template"). */
const peopleKnown = new Map<string, string[] | null>();
/** "Ines and you", "Ines, Bo and you", "Ines, Bo and 3 more and you". */
const andYou = (names: string[]) => {
  const xs = [...new Set(names)];
  return xs.length <= 3 ? `${xs.join(", ")} and you` : `${xs.slice(0, 2).join(", ")}, ${xs.length - 2} more and you`;
};
/** The line under a vault's name: who sees it. */
function WhoSees({ v }: { v: Held }) {
  // their own: "Yours" until Sharing has read who else is in it, then "Yours alone" or the names
  const names = v.mine ? peopleKnown.get(v.key) : undefined;
  const text = !v.mine ? "Shared" : names == null ? "Yours" : names.length ? `Shared · ${andYou(names)}` : "Yours alone";
  return <p className={`whosees${v.mine && !names?.length ? "" : " shared"}`}>{text}</p>;
}

/** Every vault the person reaches (T-476, Aaron's call 2): theirs, then the ones shared with them, each opened with a
 *  tap; one search across the ones open here; a vault hidden from the list, and shown again from its Hidden line. */
function Vaults({ list, onOpen, onRecord, write, again }: { list: Held[]; onOpen: (key: string) => void; onRecord: (vault: string, id: string) => void; write: (key: string) => void; again: () => void }) {
  // the vaults the person reaches that this device doesn't hold (T-476; an older app lists none), asked while the list
  // is on screen; and the list came at once with what this device last read of what is hidden: when the read under
  // way changes that, the list is read once more
  const [others, setOthers] = useState<Other[]>([]);
  useEffect(() => {
    let on = true;
    const x = vaults as { others?: () => Promise<Other[]>; settled?: () => Promise<boolean> };
    if (typeof x.others === "function") x.others().then((o) => { if (on) setOthers(o); }, () => {});
    if (typeof x.settled === "function") x.settled().then((changed) => { if (on && changed) again(); }, () => {});
    // a vault found since (made in the console, on another device, by an AI): the app says so, and it shows (T-476)
    const off = typeof onFresh === "function" && typeof x.others === "function" ? onFresh(() => { x.others!().then((o) => { if (on) setOthers(o); }, () => {}); }) : undefined;
    return () => { on = false; off?.(); };
  }, [list]);
  const [term, setTerm] = useState("");
  const [found, setFound] = useState<{ v: Held; r: Rec }[] | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  const [hiding, setHiding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const shown = list.filter((v) => !v.hidden);
  useEffect(() => {
    if (!term) { setFound(null); return; }
    let on = true;
    Promise.all(shown.map((v) => vaults.query(v.key, { search: term, limit: 20 }).then((x: { records: Rec[] }) => x.records.filter((r) => !r.own).map((r) => ({ v, r })), () => [])))
      .then((all) => { if (on) setFound(all.flat()); });
    return () => { on = false; };
  }, [term, shown.map((v) => v.key).join("|")]);
  const main = list.find((v) => v.home && v.mine) ?? null;
  // Parachute's own Vault marks what the person hid on every row; a copy of it (Make it mine) keeps a pick instead
  const canHide = list.some((v) => typeof v.hidden === "boolean");
  const hide = (ref: string, hidden: boolean) => { setBusy(ref); (vaults as any).hide(ref, hidden).then(again, (e: unknown) => quiet(e, hidden ? "Not hidden" : "Not shown")).finally(() => setBusy(null)); };
  const newVault = () => { (vaults as any).newVault().catch((e: unknown) => quiet(e, "New vault didn't open")); };
  const openOther = (o: Other) => { setBusy(o.ref); (vaults as any).openOther(o.ref).catch((e: unknown) => { quiet(e, `${o.name} didn't open`); setBusy(null); }); };
  type Line = { ref: string; name: string; meta: string; aside?: string; shared: boolean; hidden: boolean; onPress?: () => void; page?: string | null };
  const ownShared = useOwnShared(list);
  const held = (v: Held): Line => ({ ref: v.ref ?? v.key, name: v.name, hidden: !!v.hidden, shared: !v.mine || !!ownShared[v.key],
    meta: [placeOf(v, list), v.mine ? (v.home ? "main" : ownShared[v.key] ? "shared" : "") : v.may === "write" ? "you can change it" : v.may === "read" ? "you can read it" : ""].filter(Boolean).join(" · "),
    // (a shared vault held here says what its AI may do on its Sharing screen)
    onPress: () => onOpen(v.key), page: null });
  const other = (o: Other): Line => ({ ref: o.ref, name: o.name, hidden: o.hidden, shared: !o.mine,
    meta: o.elsewhere ? `on ${o.host} · through your AI` : o.mine ? "" : o.may === "write" ? "you can change it" : o.may === "read" ? "you can read it" : "",
    aside: o.elsewhere ? undefined : "not opened here", onPress: o.elsewhere ? undefined : () => openOther(o), page: o.elsewhere ? o.page : null });
  const yours = [...list.filter((v) => v.mine).map(held), ...others.filter((o) => o.mine).map(other)];
  const theirs = [...list.filter((v) => !v.mine).map(held), ...others.filter((o) => !o.mine).map(other)];
  const hidden = [...yours, ...theirs].filter((l) => l.hidden);
  // a tap opens a vault; while hiding, each row has Hide instead
  const page = (l: Line) => (l.page ? <Button small kind="quiet" onClick={() => void links_.follow(l.page!)}>What your AI may do there</Button> : undefined);
  const rows = (lines: Line[]) => lines.filter((l) => !l.hidden).map((l) => ({ key: l.ref, glyph: l.shared ? "◎" : "○", title: l.name, meta: l.meta, data: { vault: l.name },
    ...(hiding ? { aside: <Button small kind="quiet" aria-label={`Hide ${l.name}`} busy={busy === l.ref} disabled={busy !== null} onClick={() => hide(l.ref, true)}>Hide</Button> }
      : { aside: l.onPress ? l.aside : page(l), ...(l.onPress ? { onPress: l.onPress } : {}) }) }));
  return (
    <Page title="Vaults" className="vlt" aside={main ? <Button kind="primary" onClick={() => write(main.key)}>New note</Button> : undefined}>
      <style>{CSS}</style>
      <Search label="Search all vaults" placeholder="Search all vaults" onSearch={setTerm} live={300} />
      {found ? (found.length
        ? <List label="Found" rows={found.map(({ v, r }) => ({ key: `${v.key}|${r.id}`, title: r.title, meta: [v.name, ...r.types].join(" · "), aside: when.short(r.updatedAt), onPress: () => onRecord(v.key, r.id) }))} />
        : <Empty>Nothing matches.</Empty>)
        : <>
          {yours.some((l) => !l.hidden) && <List label="Yours" rows={rows(yours)} />}
          {theirs.some((l) => !l.hidden) && <List label="Shared with you" rows={rows(theirs)} />}
          {main && <p className="lede">New note goes to {main.name}, your main vault.</p>}
          {/* a new vault: the shell's own screen, which asks who it is for (T-476) */}
          {(canHide || typeof (vaults as any).newVault === "function") && <div className="acts">
            {typeof (vaults as any).newVault === "function" && <Button small onClick={newVault}>New vault</Button>}
            {canHide && <Button small kind="quiet" aria-pressed={hiding} onClick={() => setHiding((x) => !x)}>{hiding ? "Done" : "Hide a vault"}</Button>}
            {canHide && hidden.length > 0 && <Button small kind="quiet" aria-expanded={showHidden} onClick={() => setShowHidden((x) => !x)}>{`Hidden · ${hidden.length}`}</Button>}
          </div>}
          {/* a copy of Vault keeps a pick: the shell's own sheet changes it */}
          {!canHide && typeof vaults.ask === "function" && <div className="acts"><Button small onClick={() => { vaults.ask().catch(() => {}); }}>Choose which vaults Vault reaches</Button></div>}
          {showHidden && hidden.length > 0 && <List label="Hidden" rows={hidden.map((l) => ({ key: l.ref, title: l.name, meta: l.meta,
            aside: <Button small kind="quiet" aria-label={`Show ${l.name}`} busy={busy === l.ref} disabled={busy !== null} onClick={() => hide(l.ref, false)}>Show</Button> }))} />}
        </>}
    </Page>
  );
}
/** Who else is in one of the person's own vaults, asked once per vault while Vault is open, by the list of vaults only
 *  (a quiet screen); what it learns is kept for the line under a vault's name too. */
const peopleAsked = new Map<string, Promise<string[] | null>>();
function peopleOf(v: Held): Promise<string[] | null> {
  let p = peopleAsked.get(v.key);
  if (!p) {
    const ask = (vaults as { people?: (key: string) => Promise<{ people: { name: string | null }[] | null }> }).people;
    p = (v.mine && typeof ask === "function" ? ask(v.key).then((r) => (r.people ? r.people.map((x) => x.name ?? "someone") : null), () => null) : Promise.resolve(null))
      .then((n) => { if (v.mine) peopleKnown.set(v.key, n); return n; });
    peopleAsked.set(v.key, p);
  }
  return p;
}
/** Which of the person's own vaults others are in, for the list's "shared" (asked once per vault). */
function useOwnShared(list: Held[]): Record<string, boolean> {
  const [m, setM] = useState<Record<string, boolean>>({});
  useEffect(() => {
    let on = true;
    for (const v of list.filter((x) => x.mine)) void peopleOf(v).then((n) => { if (on && n?.length) setM((was) => ({ ...was, [v.key]: true })); });
    return () => { on = false; };
  }, [list.map((v) => v.key).join("|")]);
  return m;
}

/** A page of the vault's notes, newest first: what the person (or their AI) wrote, read past a run of the app's own
 *  (approvals, settings), four of the hub's pages at most. `next`: where the page after starts, or null at the end. */
async function notesFrom(vault: string, offset: number, where: { path?: string; outside?: string[] } = {}): Promise<{ rows: Rec[]; next: number | null }> {
  const rows: Rec[] = [];
  let more = true;
  for (let i = 0; i < 4 && rows.length < 30 && more; i++) {
    const x: { records: Rec[]; more: boolean; read?: number } = await vaults.query(vault, { limit: 50, offset, ...(where.path ? { path: where.path } : {}), ...(where.outside?.length ? { outside: where.outside } : {}) });
    rows.push(...x.records.filter((r) => !r.own));
    more = x.more;
    offset += x.read ?? x.records.length;
  }
  return { rows, next: more ? offset : null };
}
// ── pure helpers (tested in src/applet/vaultNotes.test.ts) ──
/** A note's first words for its line in the list: the hub's preview without its markdown, and without its own title
 *  said again; its types first when it is a record of a type. */
function wordsOf(r: { title: string; preview?: string; types: string[] }): string {
  // a link reads as its words (a wikilink by its note's name, not its folder); a name keeps its own underscores
  // (a link the hub's preview cut off before its end can't say its name yet: it reads "…")
  const flat = (x: string) => x.replace(/!?\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, a: string, b?: string) => b ?? a.split("/").pop() ?? a).replace(/!?\[\[[^\]]*$/, " …").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/(^|\s)#{1,6}\s+/g, "$1")
    .replace(/[*`~>]/g, "").replace(/(^|\s)_+(?=\S)|(?<=\S)_+(?=\s|$)/g, "$1")
    // a list's items, which the hub's preview runs into one line ("Twine - A hand fork - [ ] Ask"): its marks read as a pause
    .replace(/(^|\s)-\s+(?:\[[ xX]\]\s+)?/g, (_m, lead: string) => (lead ? " · " : "")).replace(/(^|\s)\[[ xX]\]\s+/g, "$1").replace(/\s+/g, " ").trim();
  const raw = (r.preview ?? "").trim();
  let words = flat(raw);
  const title = flat(r.title).replace(/…$/, "");
  // its own title, said first, isn't said again: the whole title, ending where a word ends ("Plan" isn't cut out of "Planning")
  if (title && words.toLowerCase().startsWith(title.toLowerCase()) && !/^[\p{L}\p{N}_]/u.test(words.slice(title.length))) words = words.slice(title.length);
  // it opens with a heading that is the start of its name ("# Journal" in "Journal 2026-11-27"): those words go too
  else if (raw.startsWith("#")) { const t = title.split(" "), w = words.split(" "); let n = 0; while (n < t.length && n < w.length - 1 && t[n].toLowerCase() === w[n].toLowerCase()) n++; words = w.slice(n).join(" "); }
  return [...r.types.map((t) => t.replace(/_/g, " ")), words.replace(/^[\s.:,;·–—-]+/, "")].filter(Boolean).join(" · ");
}
/** The stretches a list of notes is told in, as a notes app does: today, yesterday, the last seven days, the month, the
 *  year, and before. Each row says its own date. */
function dayOf(at: string | null, now = Date.now()): string {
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
function opensWithItsName(body: string): boolean {
  return /^[^\n]{1,80}(?:\n[^\S\n]*\n|\s*$)/.test(body.replace(/^\s+/, ""));
}
/** A path's last part that is an id, not a name (a ULID, a UUID, or New note's hex) */
const ID_NAME = /^(?:[0-9A-HJKMNP-TV-Z]{26}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{16,})$/i;
/** Do a note's own words say its name: it is named by its first words (its path ends in an id), or it opens with its
 *  name as its first line? Then the name isn't drawn over them a second time. */
function saysItsName(r: { id: string; path: string; title: string; body?: string }): boolean {
  const last = (r.path.split("/").filter(Boolean).pop() ?? "").replace(/\.(md|html?|tsx|jsx)$/i, "");
  if (!r.id || !last || ID_NAME.test(last)) return true;
  const first = ((r.body ?? "").split("\n").find((l) => l.trim()) ?? "").replace(/^\s*#{1,6}\s+/, "").trim();
  return !!first && first.toLowerCase() === r.title.trim().toLowerCase();
}
/** A notes list after a save from the note open beside it: that note leads, with its new words; nothing is read. */
function withSaved<T extends { id: string }>(rows: readonly T[], n: T & { body?: string }): T[] {
  const { body, ...row } = n;
  const was = rows.find((r) => r.id === n.id);
  return [{ ...(was ?? {}), ...(row as unknown as T), ...(body !== undefined ? { preview: body.replace(/\s+/g, " ").trim().slice(0, 120) } : {}) }, ...rows.filter((r) => r.id !== n.id)];
}
/** The folders to leave out of the list of the notes outside them ("House" → "House/"). */
const outsideOf = (folders: { name: string }[]): string[] => folders.map((f) => `${f.name}/`);
/** Is a folder the one New note writes to ("Notes/<id>"): it is no folder the person chose, its notes stay in the list. */
const isNotesFolder = (name: string) => name.toLowerCase() === "notes";
/** Rows read further down, laid under a newer read of the head (what should be in the head and isn't was deleted or moved out). */
function mergeHead<T extends { id: string; updatedAt: string | null }>(head: readonly T[], was: readonly T[] | null, moreBelow: boolean): T[] {
  if (!was || !moreBelow) return [...head];
  const ids = new Set(head.map((r) => r.id)), oldest = head[head.length - 1]?.updatedAt ?? "";
  return [...head, ...was.filter((r) => !ids.has(r.id) && (r.updatedAt ?? "") < oldest)];
}
/** One shown name, one writer: two writers shown alike on one screen (two apps both named "Claude", two phones) are
 *  told apart by number, over everything the screen shows (Changes after Older changes, a record's History with its
 *  maker). The writer whose first change shown is earliest keeps the name; the next is "Claude (an app) (2)". By which
 *  writer it was (`from`), never by the name, so a name someone chose ("Claude (2)") can't take another's place. */
const ONE_WRITER_LABEL = /\(an app\)$|^You, (?:on |in )/;
function numberedWho<T extends { from?: string; at: string; who: string }>(items: readonly T[]): T[] {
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
// ── end pure helpers ──
/** Is the frame as wide as a computer's page, where the open note sits beside the list? Follows the window. */
function useWide(): boolean {
  const q = "(min-width: 900px)";
  const [wide, setWide] = useState(() => typeof matchMedia === "function" && matchMedia(q).matches);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const m = matchMedia(q), on = () => setWide(m.matches);
    on(); m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return wide;
}
/** A new note before it is in the vault. */
const NEW_NOTE: Rec = { id: "", path: "", title: "New note", createdAt: null, updatedAt: null, types: [], tags: [], fields: {}, body: "" };
const freshKey = () => `new-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/** A vault's first screen: its notes. A calm list, newest first; a search; New note in one tap; the open note beside the
 *  list on a computer, in its place on a phone. Types and tables, Changes and Sharing are one step away. */
function NotesScreen({ v, alone, vaults: toVaults, record, fresh, open, write, made, tables, sharing, changes, applets }: { v: Held; alone: boolean; /** the list of vaults, with more than one */ vaults?: () => void; record: string | null; fresh: string | null;
  open: (id: string | null) => void; write: (fresh: string) => void; made: (id: string) => void; tables: () => void; sharing: () => void; changes: () => void; applets: () => void }) {
  const [rows, setRows] = useState<Rec[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<unknown>(null);
  // what is typed in the search stays with what it found, across a note opened from it and back
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  const [found, setFound] = useState<Rec[] | null>(null);
  // the folders that hold notes of no type, as the vault itself lists them (one read: never missing because its notes are
  // old). Null until read; empty when the vault can't say (the notes are then one list, as they were)
  const [folders, setFolders] = useState<{ name: string; count: number }[] | null>(null);
  // which folders are open on this device (they start folded: a folder's notes are read when it opens)
  const [opened, setOpened] = useSaved<string[]>(`open:${v.key}`, []);
  // each open folder's own notes, a page at a time, and the folders in it (T-476: an import's Meetings, Projects, read
  // when it opens; none from a vault that groups only by top folder, and then its notes are one list, as they were)
  type Folder = { name: string; count: number };
  // (`subsAt`: how many notes the folder held when its folders were read: they are read again only when that changes)
  type Part = { rows: Rec[]; next: number | null; busy: boolean; subs?: Folder[]; subsAt?: number };
  const [parts, setParts] = useState<Record<string, Part>>({});
  const partsRef = useRef(parts);
  partsRef.current = parts;
  const foldersRef = useRef<string>("");
  const openedRef = useRef(opened);
  openedRef.current = opened;
  // the folders whose first page was asked for (an open folder is read once, then kept up as the list is)
  const asked = useRef(new Set<string>());
  const wide = useWide();
  // the box a new note is written in stays the same box once the note is made (its id comes after its first words)
  const slot = useRef<{ key: string; id: string | null } | null>(null);
  if (fresh && slot.current?.key !== fresh) slot.current = { key: fresh, id: null };
  // (kept only while it is that note: a new note left with no words leaves nothing behind for the next note to sit in)
  if (!fresh && !(slot.current?.id && slot.current.id === record)) slot.current = null;
  const rowsRef = useRef<Rec[] | null>(null);
  rowsRef.current = rows;
  // what this screen itself just kept (a save from the note beside the list, a note made as the person left it): a read
  // of the list that began before the vault had it would otherwise put the older row back, or leave the new note out
  const local = useRef(new Map<string, Rec>());
  /** a folder's rows with what this screen kept laid over them (a note is never added to a folder it isn't in) */
  const overLocal = (list: Rec[]): Rec[] => list.map((r) => { const l = local.current.get(r.id); return l && (l.updatedAt ?? "") > (r.updatedAt ?? "") ? { ...r, ...l } : r; });
  /** is a path under one of the vault's folders (its notes are read in the folder, not in the list under them) */
  const folderOfPath = (path: string) => [...(folderNow.current ?? []), ...Object.values(partsRef.current).flatMap((p) => p.subs ?? [])]
    .filter((x) => path.toLowerCase().startsWith(`${x.name.toLowerCase()}/`)).sort((a, b) => b.name.length - a.name.length)[0]?.name ?? null;
  const withLocal = (list: Rec[]): Rec[] => {
    let out = list;
    for (const [id, r] of [...local.current].reverse()) {
      if (folderOfPath(r.path)) continue;
      const has = out.find((x) => x.id === id);
      if (has && (has.updatedAt ?? "") >= (r.updatedAt ?? "")) local.current.delete(id); else out = withSaved(out, r);
    }
    return out;
  };
  useEffect(() => () => local.current.clear(), [v.key]);
  // the folders, then the newest notes outside them, laid over what is shown: a note changed comes to the top, one made
  // shows, the rest stay; each open folder's first page is read again beside them
  // (a read that fails keeps the folders already known: only a vault that can't group by folder, at its first read, has none)
  const folderNow = useRef<{ name: string; count: number }[] | null>(null);
  const readFolders = (): Promise<{ name: string; count: number }[]> =>
    typeof (vaults as { folders?: unknown }).folders !== "function" ? Promise.resolve([])
      : vaults.folders(v.key).then((f: { name: string; count: number }[]) => (folderNow.current = f.filter((x) => !isNotesFolder(x.name))), () => folderNow.current ?? []);
  /** How many notes a known folder holds, as its parent's list (or the vault's) says. */
  const countOf = (name: string) => [...(folderNow.current ?? []), ...Object.values(partsRef.current).flatMap((p) => p.subs ?? [])].find((f) => f.name === name)?.count;
  /** a folder's page of its own notes (outside the folders in it); its first page reads those folders too, unless they
   *  were read when it held as many notes as now (a refresh on every change would read them again for nothing) */
  const readPart = async (name: string, offset: number, force = false): Promise<{ rows: Rec[]; next: number | null; subs: Folder[]; subsAt?: number }> => {
    const had = partsRef.current[name], count = countOf(name);
    const reread = offset === 0 && (force || !(had?.subs && count !== undefined && had.subsAt === count));
    const subs: Folder[] = reread
      ? (typeof (vaults as { folders?: unknown }).folders !== "function" ? [] : (await vaults.folders(v.key, `${name}/`).catch(() => had?.subs ?? []) as Folder[])
          .filter((f) => f.name.length > name.length + 1 && f.name.toLowerCase().startsWith(`${name.toLowerCase()}/`)))
      : had?.subs ?? [];
    const page = await notesFrom(v.key, offset, { path: `${name}/`, outside: outsideOf(subs) });
    // a note in a folder inside that wasn't read (moved there, the count unchanged): its folders are read again
    if (!reread && offset === 0 && page.rows.some((r) => r.path.slice(name.length + 1).includes("/"))) return readPart(name, 0, true);
    return { ...page, subs, subsAt: reread ? count : had?.subsAt };
  };
  /** Is a folder on screen: open (or shown open), inside folders that all are. */
  const visible = (name: string): boolean => {
    const known = [...(folderNow.current ?? []), ...Object.values(partsRef.current).flatMap((p) => p.subs ?? [])];
    const lower = name.toLowerCase();
    return (openedRef.current.includes(name) || passing(name)) && known.filter((f) => lower.startsWith(`${f.name.toLowerCase()}/`)).every((f) => openedRef.current.includes(f.name) || passing(f.name));
  };
  const sameSubs = (a?: Folder[], b?: Folder[]) => (a ?? []).map((f) => f.name).join("\n") === (b ?? []).map((f) => f.name).join("\n");
  const load = () => readFolders().then((fs) => {
    // the same folders as when the list was read before? Else what was read further down was read at other places
    const same = fs.map((f) => f.name).join("\n") === foldersRef.current;
    return notesFrom(v.key, 0, { outside: outsideOf(fs) }).then(({ rows: head, next: n }) => {
      foldersRef.current = fs.map((f) => f.name).join("\n");
      setFolders(fs);
      const was = same ? rowsRef.current : null;
      setRows(withLocal(mergeHead(head, was, was !== null && n !== null)));
      setNext((cur: number | null) => (was && n !== null && cur !== null ? Math.max(cur, n) : n));
      setFailed(null);
      // (the open folders on screen, the most recently opened eight: a frame may read 60 times in 10 s)
      for (const name of Object.keys(partsRef.current).filter(visible).sort((a, b) => openedRef.current.indexOf(b) - openedRef.current.indexOf(a)).slice(0, 8)) {
        readPart(name, 0).then(({ rows: first, next: more, subs, subsAt }) => setParts((all) => {
          // (other folders in it now: what was read further down was read outside other folders, so it starts again)
          const was = sameSubs(all[name]?.subs, subs) ? all[name] : undefined;
          return { ...all, [name]: { rows: overLocal(mergeHead(first, was?.rows ?? null, more !== null && was?.next !== null)), next: was && was.next !== null && more !== null ? Math.max(was.next, more) : more, busy: all[name]?.busy ?? false, subs, subsAt } };
        }), () => {});
      }
    });
  }).catch(setFailed);
  const older = () => {
    if (next === null || busy) return;
    setBusy(true);
    notesFrom(v.key, next, { outside: outsideOf(folders ?? []) }).then(({ rows: page, next: n }) => { setRows((was: Rec[] | null) => { const ids = new Set((was ?? []).map((r) => r.id)); return [...(was ?? []), ...page.filter((r) => !ids.has(r.id))]; }); setNext(n); },
      (e: unknown) => toast(`Older notes couldn't be read: ${said(e)}`, { error: true })).then(() => setBusy(false));
  };
  // a folder opens: its notes are read (the first page), or more of them (the page after the last)
  const readMore = (name: string) => {
    const was = partsRef.current[name];
    if (was?.busy || (was && was.next === null)) return;
    // (the folders in it stay drawn while the next page is read, and after a read that fails)
    setParts((all) => ({ ...all, [name]: { ...all[name], rows: was?.rows ?? [], next: was?.next ?? 0, busy: true } }));
    readPart(name, was ? (was.next as number) : 0).then(({ rows: page, next: n, subs, subsAt }) => setParts((all) => {
      const now = all[name]?.rows ?? [], ids = new Set(now.map((r) => r.id));
      return { ...all, [name]: { rows: overLocal([...now, ...page.filter((r) => !ids.has(r.id))]), next: n, busy: false, subs, subsAt } };
    }), (e: unknown) => { toast(`${name} couldn't be read: ${said(e)}`, { error: true }); setParts((all) => ({ ...all, [name]: { ...all[name], rows: all[name]?.rows ?? [], next: all[name]?.next ?? 0, busy: false } })); });
  };
  // (a section's toggle also comes when it is drawn: only a change is kept)
  const setFolderOpen = (name: string, open: boolean) => {
    if (open === opened.includes(name)) return;
    setOpened((was: string[]) => (open ? [...was.filter((x) => x !== name), name] : was.filter((x) => x !== name)));
  };
  /** a folder that is all its parent holds (its one folder, no notes beside it): shown open, one tap saved per step */
  const passing = (name: string) => Object.values(partsRef.current).some((p) => p.subs?.length === 1 && p.subs[0].name === name && !p.rows.length && p.next === null && !p.busy);
  const isOpen = (name: string) => opened.includes(name) || passing(name);
  useEffect(() => {
    const known = [...(folders ?? []), ...Object.values(parts).flatMap((p) => p.subs ?? [])];
    for (const f of known) if (isOpen(f.name) && !asked.current.has(f.name)) { asked.current.add(f.name); readMore(f.name); }
  }, [folders, opened, parts]);
  // the list is read while it shows: on a phone an open note has taken its place, and a note opened straight from a
  // link or from Changes reads only itself (a frame's reads are counted: applet/contract.ts)
  const listed = wide || (record === null && fresh === null);
  useEffect(() => { setRows(null); setNext(null); setFolders(null); setParts({}); foldersRef.current = ""; folderNow.current = null; asked.current = new Set(); }, [v.key]);
  // the applets kept in this vault (the person's own, one an AI just wrote): a fourth door, only when there are any.
  // Counted while the list shows (a note opened straight from a link reads only itself)
  const [applets_n, setAppletsN] = useState(0);
  useEffect(() => {
    if (!listed || typeof (vaults as { applets?: unknown }).applets !== "function") return;
    let on = true;
    vaults.applets(v.key).then((a: unknown[]) => { if (on) setAppletsN(a.length); }, () => {});
    return () => { on = false; };
  }, [v.key, listed]);

  useEffect(() => {
    if (!listed) return;
    void load();
    // what an AI writes shows as it lands: one read again for each second of changes
    let soon: ReturnType<typeof setTimeout> | null = null;
    const stop = vaults.watch(v.key, null, (e: { remove?: string }) => {
      if (e.remove) { local.current.delete(e.remove); setRows((was: Rec[] | null) => was && was.filter((r) => r.id !== e.remove)); setParts((all) => Object.fromEntries(Object.entries(all).map(([k, p]) => [k, { ...p, rows: p.rows.filter((r) => r.id !== e.remove) }]))); }
      soon ??= setTimeout(() => { soon = null; void load(); }, 1000);
    });
    return () => { stop(); if (soon) clearTimeout(soon); };
  }, [v.key, listed]);
  useEffect(() => {
    if (!term) { setFound(null); return; }
    let on = true;
    vaults.query(v.key, { search: term, limit: 50 }).then((x: { records: Rec[] }) => { if (on) setFound(x.records.filter((r) => !r.own)); }, (e: unknown) => toast(`Search failed: ${said(e)}`, { error: true }));
    return () => { on = false; };
  }, [term, v.key]);
  // the older notes come as the list's end scrolls into view (the button under it does the same): watched wherever
  // the list's end is drawn (it leaves and comes back with the list on a phone)
  const olderRef = useRef(older);
  olderRef.current = older;
  const io = useRef<IntersectionObserver | null>(null);
  const end = useCallback((el: HTMLDivElement | null) => {
    io.current?.disconnect(); io.current = null;
    if (!el || typeof IntersectionObserver !== "function") return;
    io.current = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) olderRef.current(); }, { rootMargin: "400px" });
    io.current.observe(el);
  }, []);
  useEffect(() => () => io.current?.disconnect(), []);
  const canWrite = mayChange(v);
  // on a computer a note is always open beside the list, as in any notes app: the one picked, else the newest
  // (the newest as it was when the list came: it stays put while newer notes land above it)
  const [newest, setNewest] = useState<string | null>(null);
  useEffect(() => { setNewest(null); }, [v.key]);
  // (a note saved into a folder leaves the list under the folders: it stays the one open; with every note in a folder, the
  // first of the first folder that is open is)
  const inFolders = Object.values(parts).flatMap((p) => p.rows);
  const lead = rows?.[0] ?? inFolders[0];
  useEffect(() => { if (lead && !(newest && (rows ?? []).concat(inFolders).some((r) => r.id === newest))) setNewest(lead.id); }, [rows, parts, newest]);
  const shown = record ?? (wide && fresh === null && !found ? newest : null);
  const openNow = shown !== null || fresh !== null;
  const note = openNow
    ? <RecordView key={slot.current?.key ?? shown!} v={v} id={shown} notes beside={wide} open={(id) => open(id)}
        onMade={(id) => { if (slot.current) slot.current.id = id; made(id); if (wide) void load(); }} onSaved={(n) => { const { body, links, ...row } = n; local.current.set(n.id, { ...row, ...(body !== undefined ? { preview: body.replace(/\s+/g, " ").trim().slice(0, 120) } : {}) }); // a note goes to the list it is in, and leaves the other (a note moved into or out of a folder by its new path)
          const f = folderOfPath(n.path);
          setParts((all) => Object.fromEntries(Object.entries(all).map(([k, p]) => [k, k === f ? { ...p, rows: withSaved(p.rows, n) } : { ...p, rows: p.rows.filter((r) => r.id !== n.id) }])));
          setRows((was: Rec[] | null) => was && (f ? was.filter((r) => r.id !== n.id) : withSaved(was, n))); }} />
    : null;
  // a phone: the open note takes the list's place
  if (note && !wide) return <Page className="vlt"><style>{CSS}</style><div className="paper">{note}</div></Page>;
  // under Today and Yesterday a row says its time (the stretch already says the day); in a folder or further back, Today says its time and older notes say their day
  const row = (r: Rec, day?: string) => ({ key: r.id, title: r.title, meta: wordsOf(r),
    aside: (day ? day === "Today" || day === "Yesterday" : dayOf(r.updatedAt) === "Today") ? when.time(r.updatedAt) : when.short(r.updatedAt),
    current: r.id === shown, onPress: () => open(r.id) });
  /** A folder: the folders in it (each the same, by its own name under its parent's), then its own notes. */
  const folderView = (g: Folder, parent: string): ReactNode => {
    const part = parts[g.name];
    const label = parent ? g.name.slice(parent.length + 1) : g.name;
    return (
      <details key={g.name} className="folder" data-folder={g.name} open={isOpen(g.name)}
        onToggle={(e) => { if (!passing(g.name)) setFolderOpen(g.name, (e.currentTarget as HTMLDetailsElement).open); }}>
        <summary>
          <svg className="folder-mark" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M4.25 2.5L7.75 6L4.25 9.5" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <span className="folder-name">{label}</span>
          <span className="folder-count">{g.count}</span>
        </summary>
        {!part || (part.busy && !part.rows.length && !part.subs) ? <Loading>Reading {label}…</Loading>
          : <>{part.subs?.length ? <div className="folders-in">{part.subs.map((x) => folderView(x, g.name))}</div> : null}
              {(part.rows.length > 0 || part.next !== null) && <List rows={part.rows.map((r) => row(r))} more={part.next !== null ? { label: "More", onPress: () => readMore(g.name), busy: part.busy } : undefined} />}
              {/* a folder of the person's own that others should see becomes a vault of its own (T-476, Share this folder) */}
              {!parent && v.mine && canWrite && typeof (vaults as any).newVault === "function" && <div className="acts"><Button small kind="quiet" aria-label={`Share the folder ${label}`} onClick={() => { (vaults as any).newVault({ vault: v.key, folder: g.name }).catch((e: unknown) => quiet(e, "Share this folder didn't open")); }}>Share this folder</Button></div>}</>}
      </details>
    );
  };
  const days: { day: string; rows: Rec[] }[] = [];
  for (const r of rows ?? []) { const day = dayOf(r.updatedAt); if (days[days.length - 1]?.day === day) days[days.length - 1].rows.push(r); else days.push({ day, rows: [r] }); }
  return (
    // one vault of their own: its notes are "Notes", with no vault words (T-476); else the vault's name, and under it who
    // sees it. A vault they may only read says so where New note would be
    <Page title={alone ? "Notes" : v.name} wide className="vlt" onRefresh={load} kicker={toVaults ? <Button small kind="quiet" onClick={toVaults}>Your vaults</Button> : undefined}
      aside={canWrite ? <Button kind="primary" onClick={() => write(freshKey())}>New note</Button> : <span className="readonly">You can read this vault</span>}>
      <style>{CSS}</style>
      {!alone && <WhoSees v={v} />}
      <div className={`np${wide ? " pair" : ""}`}>
        <div>
          <Search label={alone ? "Search notes" : `Search ${v.name}`} placeholder={alone ? "Search notes" : `Search ${v.name}`} value={q} onChange={setQ} onSearch={setTerm} live={300} />
          <div className="doors"><Button small onClick={tables}>Types and tables</Button><Button small onClick={changes}>Changes</Button><Button small onClick={sharing}>Sharing</Button>{applets_n > 0 && <Button small onClick={applets}>Applets</Button>}
            {/* one vault: the list of vaults isn't shown, so a second one starts here (T-476) */}
            {alone && typeof (vaults as any).newVault === "function" && <Button small kind="quiet" onClick={() => { (vaults as any).newVault().catch(() => {}); }}>New vault</Button>}</div>
          {found ? (found.length ? <List label="Found" rows={found.map((r) => row(r))} /> : <Empty>Nothing matches.</Empty>)
            : failed && !rows ? <ReadProblem error={failed} v={v} onRetry={load}>{`${v.name} couldn't be read`}</ReadProblem>
            : !rows ? <Loading>Reading your notes…</Loading>
            : !rows.length && !folders?.length ? (canWrite ? <Welcome v={v} write={() => write(freshKey())} /> : <Empty>Nothing written here yet.</Empty>)
            : <section aria-label="Notes">
                {(folders ?? []).map((g) => folderView(g, ""))}
                {days.length > 0 && !!folders?.length && <p className="sect">Not in a folder</p>}
                {days.map((d, i) => <List key={d.day} label={d.day} rows={d.rows.map((r) => row(r, d.day))} more={i === days.length - 1 && next !== null ? { label: "Older notes", onPress: older, busy } : undefined} />)}
                <div ref={end} />
              </section>}
        </div>
        {wide && (note ? <div className="paper">{note}</div> : <p className="hint">{found ? "Pick a note to read it here." : ""}</p>)}
      </div>
    </Page>
  );
}

/** Parachute's guide to starting, the docs that replaced a new vault's starter notes. */
const GUIDE = "https://parachute.computer/docs/use/start/";

/** An empty vault the person may write in (T-476): new vaults start with no notes, so the welcome is here. What a vault
 *  is for, the first things to do, each a tap (Capture where it adds: the main vault), and the guide. A note, and it
 *  goes. The app's plain view says the same (src/frame/views/EmptyVault.tsx). */
function Welcome({ v, write }: { v: Held; write: () => void }) {
  // Parachute's own applets run where they belong whatever vault names them (Capture in its vault, Connect for every one)
  const own = (name: string) => `/v/${encodeURIComponent(v.key)}/a/${encodeURIComponent(`parachute:${name}`)}`;
  const go = (href: string) => { app.open(href).catch((e: unknown) => quiet(e, "That didn't open")); };
  return (
    <>
      <Empty>A vault keeps your notes. You write here, and so can the AI you connect.</Empty>
      <List label="Start here" rows={[
        { key: "write", glyph: "✎", title: "Write a note", meta: "A thought, a list, a page", onPress: write },
        ...(v.home && v.mine ? [{ key: "capture", glyph: "◉", title: "Capture", meta: "Say it or jot it down; it lands in Inbox", onPress: () => go(own("capture")) }] : []),
        { key: "connect", glyph: "⌁", title: "Connect your AI", meta: "Claude or ChatGPT reads and writes here with you", onPress: () => go(own("connect")) },
        { key: "applets", glyph: "⁂", title: "Open Applets", meta: "Small tools for your notes. Your AI can make more", onPress: () => go("/applets") },
      ]} />
      <p><Link to={GUIDE}>Read the five-minute guide</Link></p>
    </>
  );
}

/** Move a note (T-476): to another folder of its vault (the same note, a new path), or to another vault the person may
 *  change (a copy there, then this one deleted: its links from here stop working, its history stays here). */
function MoveNote({ v, r, moved }: { v: Held; r: Rec; moved: (to: { vault: string; name: string; id: string; path: string }) => void }) {
  const [on, setOn] = useState(false);
  const [list, setList] = useState<Held[] | null>(null);
  const [to, setTo] = useState(v.key);
  const [folder, setFolder] = useState(() => folderOf(r.path).replace(/\/$/, ""));
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (on && !list) vaults.list().then((l: Held[]) => setList(l), () => setList([v])); }, [on]);
  if (typeof (vaults as any).move !== "function") return null;
  if (!on) return <Button small kind="quiet" onClick={() => setOn(true)}>Move</Button>;
  const targets = (list ?? [v]).filter((x) => x.key === v.key || (!x.hidden && x.level === "write"));
  const there = targets.find((x) => x.key === to) ?? v;
  const go = () => {
    setBusy(true);
    (vaults as any).move(v.key, r.id, r.updatedAt, to, folder.trim()).then((x: { id: string; vault: string; path: string }) => { setOn(false); moved({ ...x, name: there.name }); },
      (e: unknown) => quiet(e, "Not moved")).finally(() => setBusy(false));
  };
  return (
    <section className="move" aria-label="Move this note">
      <p className="sect">Move to</p>
      {targets.length > 1 && <div className="acts" role="group" aria-label="Vault">{targets.map((x) => (
        <Button key={x.key} small kind={x.key === to ? "primary" : "quiet"} aria-pressed={x.key === to} onClick={() => setTo(x.key)}>{x.key === v.key ? `${x.name} (here)` : x.name}</Button>))}</div>}
      <Field label="Folder" value={folder} onChange={setFolder} placeholder="No folder" />
      {to !== v.key && <p className="note-meta">In {there.name} it is a new note: links to it from {v.name} stop working, and its history stays in {v.name}.{!there.mine ? ` Everyone in ${there.name} reads it.` : ""}</p>}
      <div className="acts"><Button small kind="primary" busy={busy} onClick={go}>Move it</Button> <Button small kind="quiet" disabled={busy} onClick={() => setOn(false)}>Cancel</Button></div>
    </section>
  );
}

/** The applets kept in a vault (the person's own, an AI's), one step from its notes: each a tap away, where its card
 *  asks before it runs. (Parachute Simplified's home was Notes, which listed them; its home is Vault now.) */
function AppletsScreen({ v }: { v: Held }) {
  type Kept = { id: string; name: string; glyph: string; href: string; allowed: boolean; copyOf?: string; files?: string[] };
  const [list, setList] = useState<Kept[] | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const load = () => vaults.applets(v.key).then((a: Kept[]) => { setList(a); setFailed(null); }, setFailed);
  useEffect(() => { void load(); }, [v.key]);
  // back on the screen (an applet an AI just wrote sends no live change): read again
  useEffect(() => (typeof onShown === "function" ? onShown((on: boolean) => { if (on) void load(); }) : undefined), [v.key]);
  return (
    <Page title="Applets" className="vlt" onRefresh={load}>
      <style>{CSS}</style>
      {failed ? <Problem error={failed} onRetry={load}>{`${v.name}'s applets couldn't be read`}</Problem>
        : !list ? <Loading />
        : list.length ? <List label={`Applets in ${v.name}`} hideLabel rows={list.map((a) => ({ key: a.id, glyph: a.glyph, title: a.name,
            meta: [a.copyOf ? `your copy of Parachute's ${a.copyOf}` : "", a.files?.length ? `${a.files.length} files of its own: ${a.files.join(", ")}` : "", a.allowed ? "" : "asks before it runs"].filter(Boolean).join(" · "), onPress: () => void app.open(a.href) }))} />
        : <Empty>No applets in {v.name} yet. Ask your AI for one: it writes it here, and it asks you before it runs.</Empty>}
    </Page>
  );
}

/** A vault's types and tables, one step from its notes: its types with their counts, its tags, a search, and a way to
 *  make a type. */
function VaultScreen({ v, openType, open, packs }: { v: Held; openType: (t: string) => void; open: (id: string) => void; packs: () => void }) {
  const [types, setTypes] = useState<TypeRow[] | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const [term, setTerm] = useState("");
  const [found, setFound] = useState<Rec[] | null>(null);
  // "Parachute's own": the records the app keeps for itself here (settings, approvals, saved views), in place of Lately,
  // and in search; out of both otherwise
  const [own, setOwn] = useState(false);
  const [owned, setOwned] = useState<Rec[] | null>(null);
  const [ownedCut, setOwnedCut] = useState(false);
  const ownRef = useRef(own);
  ownRef.current = own;
  const asked = useRef(0);
  // Parachute's own: its two folders, newest first (a record of its own elsewhere, by its tag alone, shows in search)
  const readOwned = () => {
    const n = ++asked.current;
    return Promise.all(["Parachute/", ".parachute/"].map((path) => vaults.query(v.key, { path, limit: 100 }).then((x: { records: Rec[] }) => x.records, () => [] as Rec[])))
      .then((all: Rec[][]) => { if (n === asked.current) { setOwnedCut(all.some((x) => x.length >= 100)); setOwned(all.flat().filter((r) => r.own).sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""))); } });
  };
  const load = () => vaults.types(v.key).then((t: TypeRow[]) => { setTypes(t); setFailed(null); if (ownRef.current) void readOwned(); }, setFailed);
  useEffect(() => { setOwned(null); if (own) void readOwned(); else asked.current++; }, [own, v.key]);
  useEffect(() => {
    void load();
    // changes come in bursts (an AI writing many records): one read again for each second of them
    let soon: ReturnType<typeof setTimeout> | null = null;
    const stop = vaults.watch(v.key, null, () => { soon ??= setTimeout(() => { soon = null; void load(); }, 1000); });
    return () => { stop(); if (soon) clearTimeout(soon); };
  }, [v.key]);
  useEffect(() => {
    if (!term) { setFound(null); return; }
    let on = true;
    vaults.query(v.key, { search: term, limit: 50 }).then((x: { records: Rec[] }) => { if (on) setFound(own ? x.records : x.records.filter((r) => !r.own)); }, (e: unknown) => toast(`Search failed: ${said(e)}`, { error: true }));
    return () => { on = false; };
  }, [term, v.key, own]);
  const typed = (types ?? []).filter((t) => t.kind === "type" && !t.name.startsWith("parachute")).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  // the app's own names (an applet's, a component's) aren't the person's tags
  const tags = (types ?? []).filter((t) => t.kind === "tag" && t.count > 0 && !t.name.startsWith("parachute") && !["applet", "component"].includes(t.name)).sort((a, b) => b.count - a.count);
  const canWrite = mayChange(v);
  const makeType = async (name: string) => {
    const t = clean(name).toLowerCase().replace(/\s+/g, "-");
    if (!t) return;
    // a type is made with its first record (the hub makes it as the record names it); its fields come as you add them
    const folder = `${t.charAt(0).toUpperCase()}${t.slice(1)}s/`;
    try {
      const r: Rec = await vaults.create(v.key, { path: `${folder}First ${t}`, body: "", types: [t] });
      toast(`Made ${t}.`); await load(); openType(t); open(r.id);
    } catch (e) { toast(`${t} wasn't made: ${said(e)}`, { error: true }); throw e; }
  };
  return (
    <Page title="Types and tables" wide className="vlt" onRefresh={load}>
      <style>{CSS}</style>
      <Search label={`Search ${v.name}`} placeholder={`Search ${v.name}`} onSearch={setTerm} live={300} />
      {found ? (found.length
        ? <List label="Found" rows={found.map((r) => ({ key: r.id, title: r.title, meta: [...r.types, whereOf(r)].filter(Boolean).join(" · "), aside: when.short(r.updatedAt), onPress: () => open(r.id) }))} />
        : <Empty>Nothing matches.</Empty>)
        : failed ? <ReadProblem error={failed} v={v} onRetry={load}>{`${v.name} couldn't be read`}</ReadProblem>
        : !types ? <Loading />
        : <div className="cols two">
            <section>
              {typed.length ? <List label="Types" rows={typed.map((t) => ({ key: t.name, title: label(t.name), meta: Object.keys(t.fields ?? {}).map(label).join(" · ") || t.description || "", aside: String(t.count), onPress: () => openType(t.name), data: { type: t.name } }))} />
                : <Empty>No types yet. A type is a kind of record (a book, a task) with fields of its own. Add a pack to start with people, projects, meetings and tasks, or bring in your Notion workspace.</Empty>}
              {canWrite && <Field label="New type" placeholder="A name, like book" action="Make" onAction={makeType} />}
              {/* packs (T-476, docs/PACKS.md): types, templates and views added with one tap */}
              {(() => {
                const pack = typeof vaults.packs === "function" ? <Button small kind={typed.length ? "plain" : "primary"} onClick={packs}>{typed.length ? "Packs" : "Add a pack"}</Button> : null;
                const row = <>{pack}{pack ? " " : ""}<Button small kind={own ? "primary" : "plain"} aria-pressed={own} onClick={() => setOwn(!own)}>Parachute's own</Button></>;
                return canWrite && typeof vaults.importNotion === "function" ? <FromNotion v={v} openType={openType} done={load}>{row}</FromNotion> : <div className="chips">{row}</div>;
              })()}
              <details className="more"><summary>Details</summary>
                <p className="note-meta">Its address: <span className="addr">{v.host}</span></p>
              </details>
            </section>
            <section>
              {tags.length > 0 && <List label="Tags" rows={tags.slice(0, 30).map((t) => ({ key: t.name, title: `#${t.name}`, aside: String(t.count), onPress: () => openType(`#${t.name}`) }))} />}
              {own
                ? <>
                    <List label="Parachute's own" rows={(owned ?? []).map((r) => ({ key: r.id, title: r.title, meta: r.types.join(" · "), aside: when.short(r.updatedAt), onPress: () => open(r.id) }))} />
                    {owned === null ? <Loading /> : <p className="lede">{owned.length ? `What Parachute keeps for itself here: its settings, the applets you allowed, saved views${ownedCut ? " (the newest of them)" : ""}. Parachute changes these, not you.` : "Parachute keeps nothing of its own here."}</p>}
                  </>
                : null}
            </section>
          </div>}
    </Page>
  );
}

/** A type's records (or a tag's, `#tag`): a table or a list, sorted, filtered and grouped, with saved views. */
function TypeScreen({ v, type, record, open }: { v: Held; type: string; record: string | null; open: (id: string | null) => void }) {
  const isTag = type.startsWith("#");
  const name = isTag ? type.slice(1) : type;
  const [spec, setSpec] = useState<TypeRow | null>(null);
  // the type's fields have been asked for (answered or not): which filters are text is known only then
  const [specKnown, setSpecKnown] = useState<string | null>(null);
  const [views, setViews] = useState<View[]>([]);
  const [view, setView] = useSaved<View>(`view:${v.key}:${type}`, PLAIN);
  const [rows, setRows] = useState<Rec[] | null>(null);
  const [more, setMore] = useState(false);
  // every row of the type is read and nothing narrowed the read: then the rows are the count
  const [whole, setWhole] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<unknown>(null);
  const [term, setTerm] = useState("");
  const [panel, setPanel] = useState<"" | "filter" | "group">("");
  const asked = useRef(0);
  // how far into the hub's list the pages have read (what lands live isn't part of it)
  const read = useRef(0);
  // a filter on a text field finds the words anywhere in it, any case ("Lena" finds "Lena Brandt", T-476 sims): the
  // hub's query matches whole values only (core has no contains), so such a filter isn't sent; the rows read are
  // narrowed here. Kept in a view as it always was (op eq), so an older build reads the same view as a whole match
  const textual = (w: Where) => w.op === "eq" && typeof w.value === "string" && kindOf(spec?.fields?.[w.field]) === "text";
  const hubWhere = view.where.filter((w) => !textual(w));
  const words = view.where.filter(textual).map((w) => ({ field: w.field, value: String(w.value).toLocaleLowerCase() }));
  const q = (offset: number) => ({ ...(isTag ? { tag: name } : { type: name }), ...(term ? { search: term } : {}), where: hubWhere,
    ...(view.group ? { sort: { by: view.group, dir: "asc" } } : view.sort ? { sort: view.sort } : {}), limit: PAGE, offset });
  // read again (a pull, the vault's answer differing from what showed): the rows stay until the new ones come
  const load = (again = false) => {
    const n = ++asked.current;
    if (!again) setRows(null);
    setFailed(null);
    const narrow = !!term || view.where.length > 0;
    return vaults.query(v.key, q(0)).then((x: { records: Rec[]; more: boolean; read?: number }) => { if (n === asked.current) { read.current = x.read ?? x.records.length; setRows(x.records); setMore(x.more); setWhole(!x.more && !narrow); } }, (e: unknown) => { if (n === asked.current) setFailed(e); });
  };
  const next = () => {
    if (busy || !rows) return;
    setBusy(true);
    const n = asked.current;
    vaults.query(v.key, q(read.current)).then((x: { records: Rec[]; more: boolean; read?: number }) => { if (n === asked.current) { read.current += x.read ?? x.records.length; setRows((r) => [...(r ?? []), ...x.records.filter((y) => !(r ?? []).some((z) => z.id === y.id))]); setMore(x.more); if (!x.more) setWhole(!narrowed.current); } },
      (e: unknown) => toast(`More couldn't be read: ${said(e)}`, { error: true })).finally(() => setBusy(false));
  };
  const readViews = () => vaults.query(v.key, { tag: "parachute-view", path: `${VIEWS}${clean(type) || "_"}/`, limit: 20 })
    .then((x: { records: Rec[] }) => setViews(x.records.flatMap((r) => { const f = r.fields.view as View | undefined; return f && typeof f === "object" ? [{ ...PLAIN, ...f, name: r.title, id: r.id }] : []; })), () => setViews([]));
  useEffect(() => { const at = `${v.key}|${type}`; vaults.types(v.key).then((t: TypeRow[]) => setSpec(t.find((x) => x.name === name && x.kind === (isTag ? "tag" : "type")) ?? t.find((x) => x.name === name) ?? null), () => setSpec(null)).finally(() => setSpecKnown(at)); void readViews(); }, [v.key, type]);
  // (once the fields are known with a filter on: the read waits rather than reading twice)
  const fieldsKnown = specKnown === `${v.key}|${type}` || view.where.length === 0;
  useEffect(() => { if (fieldsKnown) void load(); }, [v.key, type, term, JSON.stringify(hubWhere), JSON.stringify(view.sort), view.group, fieldsKnown]);
  // what an AI (or another device) writes lands here as it happens
  const narrowed = useRef(false);
  narrowed.current = !!term || view.where.length > 0;
  useEffect(() => vaults.watch(v.key, name, (e: { upsert?: Rec; remove?: string }) => {
    if (e.remove) { setRows((r) => r && r.filter((x) => x.id !== e.remove)); return; }
    const u = e.upsert!;
    if (!(isTag ? u.tags.includes(name) : u.types.includes(name))) { setRows((r) => r && r.filter((x) => x.id !== u.id)); return; }
    // a row shown changes in place; a new one comes in at the top only when nothing narrows what shows (a filter or a
    // search would have to judge it: the next read does)
    setRows((r) => (r ? (r.some((x) => x.id === u.id) ? r.map((x) => (x.id === u.id ? u : x)) : narrowed.current ? r : [u, ...r]) : r));
  }), [v.key, type]);
  // columns: the type's own fields, then any other a record holds (the first page's), at most ten
  const cols = useMemo(() => {
    const declared = Object.keys(spec?.fields ?? {});
    const seen = new Set(declared);
    for (const r of rows ?? []) for (const k of Object.keys(r.fields)) if (!seen.has(k) && (typeof r.fields[k] !== "object" || Array.isArray(r.fields[k]))) seen.add(k);
    return [...seen].slice(0, 10);
  }, [spec, rows]);
  const sortBy = (key: string) => setView((w: View) => ({ ...w, group: null, sort: w.sort?.by === key ? { by: key, dir: w.sort.dir === "asc" ? "desc" : "asc" } : { by: key, dir: "asc" } }));
  const where = Object.fromEntries(view.where.map((w) => [w.field, w.value]));
  const setWhere = (field: string, value: unknown) => setView((w: View) => ({ ...w, where: [...w.where.filter((x) => x.field !== field), ...(value === null || value === "" ? [] : [{ field, op: "eq", value }])] }));
  const canWrite = mayChange(v);
  // New starts from the type's default template (Templates/<type>/, docs/PACKS.md): its body, as it is now
  const [template, setTemplate] = useState<Rec | null>(null);
  useEffect(() => { if (isTag || name === "template") return; void templateFor(v.key, name).then(setTemplate); }, [v.key, name]);
  const add = async (title: string) => {
    const folder = rows?.length ? folderOf(rows[0].path) : `${name.charAt(0).toUpperCase()}${name.slice(1)}s/`;
    try {
      const t = isTag || name === "template" ? null : await templateFor(v.key, name);
      // the template as it is now; one that can't be read starts the record empty rather than stopping it
      const body = t ? await vaults.get(v.key, t.id).then((x: Rec) => x.body ?? "", () => "") : "";
      const r: Rec = await vaults.create(v.key, { path: `${folder}${clean(title)}`, body, ...(isTag ? { tags: [name] } : { types: [name] }) });
      setRows((x) => (x ? [r, ...x.filter((y) => y.id !== r.id)] : [r])); open(r.id);
    } catch (e) { toast(`Not added: ${said(e)}`, { error: true }); throw e; }
  };
  const saveView = async (title: string) => {
    const n = clean(title);
    if (!n) return;
    const { id: _i, name: _n, ...body } = view;
    try { await vaults.create(v.key, { path: `${VIEWS}${clean(type) || "_"}/${n}`, body: "", tags: ["parachute-view"], fields: { view: { ...body, contract: 1 } } }); toast(`Saved the view ${n}.`); setView({ ...view, name: n }); void readViews(); }
    catch (e) { toast(`The view wasn't saved: ${said(e)}`, { error: true }); throw e; }
  };
  const columns = [{ key: "title", label: "Name", width: 22, sortable: false }, ...cols.map((c) => ({ key: c, label: label(c), align: ["number"].includes(kindOf(spec?.fields?.[c])) ? "end" as const : "start" as const })), { key: "updated", label: "Updated", width: 9 }];
  const tableRow = (r: Rec) => ({ key: r.id, current: r.id === record, label: `Open ${r.title}`, onPress: () => open(r.id),
    cells: { title: r.title, updated: when.short(r.updatedAt), ...Object.fromEntries(cols.map((c) => [c, shownAs(spec?.fields?.[c], r.fields[c])])) } });
  // the rows read, narrowed by the text filters (above)
  const shownRows = rows && words.length ? rows.filter((r) => words.every((w) => shown(r.fields[w.field]).toLocaleLowerCase().includes(w.value))) : rows;
  // each value once, in the order it first comes (a search's order isn't the group's)
  const groups = view.group && shownRows ? [...shownRows.reduce((g: Map<string, Rec[]>, r) => {
    const k = shownAs(spec?.fields?.[view.group!], r.fields[view.group!]) || "–";
    g.set(k, [...(g.get(k) ?? []), r]);
    return g;
  }, new Map<string, Rec[]>())].map(([k, rs]) => ({ key: k, label: k, rows: rs })) : null;
  const viewTabs = [{ key: "All", label: "All" }, ...views.map((w) => ({ key: w.id!, label: w.name }))];
  // how many: the rows themselves once all of them are read and nothing narrowed the read (a record added here, or by
  // an AI, counts at once); else the last count known, kept through a sort, a search or a filter
  const count = rows && whole ? rows.length : spec?.count;
  useEffect(() => { if (rows && whole) setSpec((s) => (s && s.count !== rows.length ? { ...s, count: rows.length } : s)); }, [rows, whole]);
  return (
    <Page title={isTag ? `#${name}` : label(name)} kicker={`${v.name}${count != null ? ` · ${count} ${count === 1 ? "record" : "records"}` : ""}`} wide className="vlt" onRefresh={() => load(true)}>
      <style>{CSS}</style>
      {views.length > 0 && <Tabs label="Views" tabs={viewTabs} current={view.id ?? (view.name === "All" ? "All" : "")} onChange={(k) => setView(k === "All" ? PLAIN : views.find((w) => w.id === k) ?? PLAIN)} />}
      <div className="bar">
        <div className="grow"><Search label={`Search ${label(name)}`} placeholder={`Search ${label(name)}`} onSearch={setTerm} live={300} /></div>
        <Button small kind={panel === "filter" || view.where.length ? "primary" : "plain"} onClick={() => setPanel(panel === "filter" ? "" : "filter")}>{view.where.length ? `Filter · ${view.where.length}` : "Filter"}</Button>
        <Button small kind={panel === "group" || view.group ? "primary" : "plain"} onClick={() => setPanel(panel === "group" ? "" : "group")}>{view.group ? `Group · ${label(view.group)}` : "Group"}</Button>
        <Button small onClick={() => setView((w: View) => ({ ...w, layout: w.layout === "table" ? "list" : "table" }))}>{view.layout === "table" ? "List" : "Table"}</Button>
      </div>
      {panel === "filter" && <Fields label="Show only records where" fields={cols.map((c) => ({ name: c, kind: kindOf(spec?.fields?.[c]) === "list" ? "text" : kindOf(spec?.fields?.[c]), choices: (spec?.fields?.[c]?.enum ?? []).map(String), value: where[c] ?? null }))}
        onSave={(f, val) => setWhere(f, val)} />}
      {panel === "group" && <div className="chips group">{[null, ...cols].map((c) => <Button key={c ?? "-"} small kind={view.group === c ? "primary" : "quiet"} onClick={() => setView((w: View) => ({ ...w, group: c }))}>{c ? label(c) : "No groups"}</Button>)}</div>}
      <div className={`cols${record ? " peek" : ""}`}>
        <section>
          {failed ? <Problem error={failed} onRetry={load}>These records couldn't be read</Problem>
            : rows === null || shownRows === null ? <Loading />
            : !shownRows.length ? <><Empty>{term || view.where.length ? (more && words.length ? "Nothing matches among the records read so far." : "Nothing matches.") : `No ${label(name)} records yet.`}</Empty>
              {more && <div className="acts"><Button small onClick={next} disabled={busy}>Read more</Button></div>}</>
            : view.layout === "list"
              ? <List label={label(name)} hideLabel rows={shownRows.map((r) => ({ key: r.id, title: r.title, current: r.id === record, meta: cols.slice(0, 3).map((c) => shownAs(spec?.fields?.[c], r.fields[c])).filter(Boolean).join(" · "), aside: when.short(r.updatedAt), onPress: () => open(r.id) }))}
                  more={more ? { label: "More", onPress: next, busy } : undefined} />
              : <Table label={label(name)} columns={columns} sort={view.group ? undefined : view.sort ?? undefined} onSort={(k) => sortBy(k === "updated" ? "updated" : k)}
                  {...(groups ? { groups: groups.map((g) => ({ key: g.key, label: g.label, count: g.rows.length, rows: g.rows.map(tableRow) })) } : { rows: shownRows.map(tableRow) })}
                  more={more ? { label: "More", onPress: next, busy } : undefined} />}
          {/* a text filter narrows only what was read: said while the hub has more */}
          {words.length > 0 && more && !!shownRows?.length && <p className="note-meta">Matches among the records read so far. More reads more.</p>}
          {canWrite && <Field label={`New ${isTag ? `#${name}` : label(name)}`} placeholder="Its name" action="Add" onAction={add} />}
          {canWrite && template && <p className="note-meta">A new {label(name)} starts from the template {template.title}.</p>}
          {canWrite && (view.where.length > 0 || view.group || view.sort || view.layout !== "table") && !view.id && <Field label="Save this view" placeholder="A name for it" action="Save" onAction={saveView} />}
        </section>
        {record && <aside className="side"><RecordView key={record} v={v} id={record} open={(id) => open(id)} /></aside>}
      </div>
    </Page>
  );
}

/** One record: its fields, types and tags, words, links both ways, and history. */
function RecordView({ v, id: given, open, notes, beside, onMade, onSaved }: { v: Held; /** null: a new note, in the vault once it has words */ id: string | null; open: (id: string | null) => void;
  /** among the vault's notes: its fields, links and history wait under one line unless it is a record of a type */ notes?: boolean;
  /** it stands beside the vault's notes (a computer's page) */ beside?: boolean;
  onMade?: (id: string) => void; /** its words were kept: the record as it is now */ onSaved?: (r: Rec) => void }) {
  const [madeId, setMadeId] = useState<string | null>(null);
  const id = given ?? madeId;
  const [got, setR] = useState<Rec | null>(null);
  // a new note, before it is in the vault, is an empty one
  const r: Rec | null = got ?? (id ? null : NEW_NOTE);
  const [spec, setSpec] = useState<Record<string, Spec>>({});
  const [failed, setFailed] = useState<unknown>(null);
  const [editing, setEditing] = useState<string | null>(given === null ? "" : null);
  const [busy, setBusy] = useState(false);
  // the words as you write them are kept as you go (a new note is made with its first words): what the vault has now,
  // whether a save is under way, and one waiting behind it
  const [state, setState] = useState<"" | "saving" | "saved" | "failed" | "changed">("");
  const [why, setWhy] = useState("");
  const [more, setMore] = useState<boolean | null>(null);
  const kept = useRef<string | null>(null), stuck = useRef(false), gone = useRef(false);
  const chain = useRef<Promise<boolean>>(Promise.resolve(true));
  const idRef = useRef(id);
  idRef.current = id;
  const rRef = useRef<Rec | null>(null);
  const box = useRef<HTMLTextAreaElement | null>(null);
  const [history, setHistory] = useState<{ ix: number; at: string; via: string | null; op?: string; kind?: string | null; who?: string; mine?: boolean }[] | null>(null);
  const [opened, setOpened] = useState<Change | null>(null);
  const [histFailed, setHistFailed] = useState<unknown>(null);
  const [puts, setPuts] = useSaved<string[]>(`puts:${v.key}`, []);
  const readHistory = () => vaults.history(v.key, id!).then((h: typeof history) => { setHistory(h); setHistFailed(null); }, setHistFailed);
  const editingRef = useRef(editing);
  editingRef.current = editing;
  // its pictures, from the files attached to it (a Parachute before 11-22 has no vaults.file: their names show in their place)
  const fetchBlob = useCallback((src: string): Promise<Blob> => vaults.file(v.key, id!, src), [v.key, id]);
  const pictures = typeof (vaults as { file?: unknown }).file === "function" ? fetchBlob : undefined;
  const top = useRef<HTMLElement | null>(null);
  // a record opened from a long table comes into view
  // (beside the list its place doesn't move: nothing to bring into view, and the page's head stays)
  useEffect(() => { if (!beside) top.current?.scrollIntoView?.({ block: "start" }); }, [id]);
  const shownRef = useRef<Rec | null>(null);
  // a read that fails once the record shows says so and keeps it (the next change reads it again)
  // the latest read or save wins: a read that lands after a later one (reads can land out of order) changes nothing
  const seq = useRef(0);
  // `keep`: the body and its revision stay as they are (the read after a change without a body, while words are written:
  // the hub's body now may hold a transcript's words, which the next save would write over)
  const load = (keep = false) => { if (!idRef.current) return Promise.resolve(); const n = ++seq.current; const had = keep ? rRef.current : null;
    return vaults.get(v.key, idRef.current).then((y: Rec) => { if (n !== seq.current) return;
    const x = had ? { ...y, body: had.body, body_rev: had.body_rev } : y;
    shownRef.current = x; rRef.current = x; setR(x); setFailed(null); },
    (e: unknown) => { if (n !== seq.current) return; if (shownRef.current) toast(`Couldn't read it again: ${said(e)}`, { error: true }); else setFailed(e); }); };
  useEffect(() => { if (given !== null && !shownRef.current) void load(); }, [v.key, given]);
  // what changed it, and who: read when its history is in view, and again when it changes (not at each save while writing)
  const moreOpen = more ?? (!notes || (!!r && (r.types.length > 0 || Object.keys(r.fields).length > 0)));
  useEffect(() => { setOpened(null); if (id && moreOpen && editing === null) void readHistory(); }, [v.key, id, r?.updatedAt, moreOpen, editing === null]);
  useEffect(() => { if (!r) return; vaults.types(v.key).then((t: TypeRow[]) => setSpec(Object.assign({}, ...t.filter((x) => r.types.includes(x.name)).map((x) => x.fields ?? {}))), () => {}); }, [r?.types.join(",")]);
  // shown from what was read before, at once: read again when the vault's answer differs (and not while it is written in)
  // (a Parachute from before 11-21 has no onFresh, and reads the vault each time)
  useEffect(() => (typeof onFresh === "function" ? onFresh(() => { if (editingRef.current === null) void load(); }) : undefined), [v.key, id]);
  // changed elsewhere (an AI, another device) while open: read again, unless the person is writing in it
  useEffect(() => vaults.watch(v.key, null, (e: { upsert?: Rec }) => { if (idRef.current && e.upsert?.id === idRef.current && editingRef.current === null) void load(); }), [v.key]);
  const canWrite = mayChange(v);
  const change = async (c: Record<string, unknown>, done?: string) => {
    if (!r) return;
    try {
      const x: Rec = await vaults.update(v.key, r.id, { if_updated_at: r.updatedAt, ...(c.body !== undefined && r.body_rev ? { if_body_rev: r.body_rev } : {}), ...c });
      // what the save hands back shows at once (its links come with the read after)
      if (x?.id) { ++seq.current; setR((cur: Rec | null) => { const n = cur ? { ...cur, ...x, body: x.body ?? cur.body, body_rev: c.body !== undefined ? x.body_rev : cur.body_rev, links: cur.links } : x; shownRef.current = n; rRef.current = n; return n; }); }
      await load(c.body === undefined && editingRef.current !== null); if (done) toast(done); return x;
    }
    catch (e: any) {
      if (/not_confirmed|needs_tap/.test(said(e))) { quiet(e, "Not saved"); throw e; }
      toast(/conflict/.test(said(e)) ? "It changed meanwhile. It's read again: try once more." : `Not saved: ${said(e)}`, { error: true });
      if (/conflict/.test(said(e))) void load(c.body === undefined && editingRef.current !== null);
      throw e;
    }
  };
  const hexId = () => Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => b.toString(16).padStart(2, "0")).join("");
  /** Words that can't go where they were written (the record changed somewhere else, and the person has left it):
   *  kept as a note of their own. Never written over the other change, never dropped. */
  const keepAside = (text: string) => {
    void vaults.create(v.key, { path: `Notes/${hexId()}`, body: text }).then(() => toast("It had changed somewhere else, so your words were kept as a new note."),
      (e: unknown) => toast(`Your words weren't kept: ${said(e)}`, { error: true }));
  };
  /** One save of the words as they are now. A new note is made with its first words (named by them: its path ends in
   *  an id); after that each save names the version it changes, so words changed elsewhere meanwhile are never written
   *  over unasked. true: the vault has them (or there was nothing to keep). */
  const saveOnce = async (): Promise<boolean> => {
    const text = editingRef.current;
    if (text === null) return true;
    // (a record this box never began writing in is never written to: `kept` is what the vault had when writing began)
    if (idRef.current ? kept.current === null || text === kept.current : !text.trim()) return true;
    if (stuck.current) return false;
    if (!gone.current) setState("saving");
    try {
      if (!idRef.current) {
        const x: Rec = await vaults.create(v.key, { path: `Notes/${hexId()}`, body: text });
        const n = { ...x, body: text };
        idRef.current = x.id; kept.current = text; ++seq.current; shownRef.current = n; rRef.current = n;
        // left before it was made (Back within a moment of typing): it is in the vault, and the list shows it; nothing
        // here opens it again
        if (!gone.current) { setR(n); setMadeId(x.id); onMade?.(x.id); } else onSaved?.(n);
      } else {
        const x: Rec = await vaults.update(v.key, idRef.current, { if_updated_at: rRef.current?.updatedAt, ...(rRef.current?.body_rev ? { if_body_rev: rRef.current.body_rev } : {}), body: text });
        kept.current = text;
        const cur = rRef.current, n = cur ? { ...cur, ...(x?.id ? x : {}), body: text, body_rev: x?.body_rev, links: cur.links } : x;
        ++seq.current; shownRef.current = n; rRef.current = n;
        if (!gone.current) setR(n);
        onSaved?.(n);
      }
      if (!gone.current) setState("saved");
      return true;
    } catch (e) {
      const m = said(e);
      // (left meanwhile: the words as they were when the person left, not as this save began with them)
      if (/conflict/.test(m)) { stuck.current = true; if (gone.current) keepAside(editingRef.current ?? text); else setState("changed"); }
      else if (gone.current) { if (!/not_confirmed/.test(m)) toast(`Your last words weren't kept: ${m}`, { error: true }); }
      else if (/not_confirmed|needs_tap/.test(m)) { setState(""); quiet(e, "Not saved"); }
      else { setWhy(m); setState("failed"); }
      return false;
    }
  };
  /** Keep the words: one save at a time, each of the words as they are when its turn comes. Resolves once everything
   *  asked for so far is done (so Done, tapped while a save is on its way, waits for it and then closes). */
  const saveWords = (): Promise<boolean> => {
    const next = chain.current.then(saveOnce, saveOnce);
    chain.current = next.catch(() => false);
    return next;
  };
  const write = () => { const cur = rRef.current; kept.current = cur?.body ?? ""; stuck.current = false; setState(""); setEditing(cur?.body ?? ""); };
  // a published record asks on the app's own sheet at each change: its words are saved when you say, not as you go
  const publishedNow = !!r && (r.fields.published === true || [...r.types, ...r.tags].some((t) => t === "publish"));
  const auto = !publishedNow;
  const autoRef = useRef(auto);
  autoRef.current = auto;
  useEffect(() => {
    if (editing === null || !auto || stuck.current) return;
    if (idRef.current ? editing === kept.current : !editing.trim()) return;
    setState((x: string) => (x === "saved" || x === "failed" ? "" : x) as typeof state);
    const t = setTimeout(() => { void saveWords(); }, 800);
    return () => clearTimeout(t);
  }, [editing, auto]);
  // leaving it (another note, back, the app hidden) keeps what was written. Under "It changed somewhere else", with
  // neither Keep mine nor Use theirs chosen, leaving keeps the words as a note of their own
  useEffect(() => {
    gone.current = false;
    const off = typeof onShown === "function" ? onShown((on: boolean) => { if (!on && autoRef.current && !stuck.current) void saveWords(); }) : undefined;
    return () => {
      off?.(); gone.current = true;
      if (!autoRef.current) return;
      const text = editingRef.current;
      if (stuck.current) { if (text !== null && text.trim() && text !== kept.current) keepAside(text); return; }
      void saveWords();
    };
  }, []);
  // (a box is one note's: handed a record it didn't make and never began writing in, it is that record, read)
  useEffect(() => { if (given !== null && given !== madeId && kept.current === null && editingRef.current !== null) setEditing(null); }, [given]);
  // the box is the page: it takes the caret when writing starts, and is as tall as what is written
  const writing = editing !== null;
  useEffect(() => { const el = box.current; if (writing && el) { el.focus({ preventScroll: true }); el.setSelectionRange(el.value.length, el.value.length); } }, [writing]);
  useEffect(() => { const el = box.current; if (!el || !writing || !notes) return; el.style.height = "auto"; el.style.height = `${el.scrollHeight + 2}px`; }, [editing, writing]);
  const done = async () => {
    if (!autoRef.current) return;
    const ok = await saveWords();
    if (!idRef.current) { if (!editingRef.current?.trim()) open(null); return; }
    if (ok) { setEditing(null); setState(""); void load(); }
  };
  if (failed) return <><ReadProblem error={failed} v={v} onRetry={() => load()}>This record couldn't be read</ReadProblem></>;
  if (!r) return <Loading />;
  const isNew = !id;
  const names = [...new Set([...Object.keys(spec), ...Object.keys(r.fields)])];
  const links = r.links ?? [];
  const out = links.filter((l) => l.dir === "out"), into = links.filter((l) => l.dir === "in");
  // public as the hub judges it: the field, or its default publish tag (a vault that names another tag isn't known here)
  const published = r.fields.published === true || [...r.types, ...r.tags].some((t) => t === "publish");
  // its link: the hub's page for it, as the app names it (none where the hub has no such page)
  const link = v.view ? `${v.view}${encodeURIComponent(r.id)}` : null;
  const canCopy = typeof (app as { copy?: unknown }).copy === "function";
  return (
    <article aria-label={r.title} ref={top}>
      {/* its name, unless its words say it: a note named by its first line, or one that opens with its name as a heading */}
      {!saysItsName(r) && <h2 className="pa-title">{r.title}</h2>}
      <p className="note-meta">{isNew ? `A new note in ${v.name}` : <>{whereOf(r) ? `${whereOf(r)} · ` : ""}changed {when.ago(r.updatedAt)}{r.changedBy ? ` · ${r.changedBy}` : ""}</>}</p>
      <div className="chips">
        {r.types.map((t) => <span key={t} className="chip type">{label(t)}{canWrite && <Button small kind="quiet" onClick={() => void change({ types: { remove: [t] } }, `No longer ${aOrAn(label(t))}.`).catch(() => { /* said in a toast */ })}>×</Button>}</span>)}
        {r.tags.map((t) => <span key={t} className="chip">#{t}{canWrite && !["publish", "published"].includes(t.toLowerCase()) && <Button small kind="quiet" onClick={() => void change({ tags: { remove: [t] } }).catch(() => { /* said in a toast */ })}>×</Button>}</span>)}
      </div>
      {editing !== null
        ? (auto
          // kept as you write: no Save. Done reads it as written
          ? <Write label="The note's words" value={editing} onChange={setEditing} placeholder={isNew ? "Write. The first line names it." : undefined} inputRef={box} send="Done" canSend onSend={done}>
              {state === "changed"
                ? <><span className="state">It changed somewhere else while you wrote. Your words are still here.</span>
                    <Button small onClick={async () => { try { const now: Rec = await vaults.get(v.key, idRef.current!); rRef.current = now; kept.current = now.body ?? ""; stuck.current = false; await saveWords(); } catch (e) { toast(`Not saved: ${said(e)}`, { error: true }); } }}>Keep mine</Button>
                    <Button small kind="quiet" onClick={() => { stuck.current = false; setState(""); setEditing(null); void load(); }}>Use theirs</Button></>
                : <span className="state">{state === "saving" ? "Saving…" : state === "saved" ? "Saved" : state === "failed" ? `Not saved yet: ${why}` : ""}</span>}
              {state === "failed" && <Button small onClick={() => void saveWords()}>Try again</Button>}
            </Write>
          : <Write label="The note's words" value={editing} onChange={setEditing} inputRef={box} send={busy ? "Saving…" : "Save"} busy={busy} onSend={async () => {
              setBusy(true);
              try { await change({ body: editing }, "Saved."); setEditing(null); } catch { /* the words stay */ }
              setBusy(false);
            }}><Button kind="quiet" onClick={() => setEditing(null)}>Cancel</Button></Write>)
        : <>
            {/* a tap in the words writes in them (a link, a picture and a selection keep their own tap) */}
            <div className={saysItsName(r) && opensWithItsName(r.body ?? "") ? "words named" : "words"} onClick={canWrite ? (e) => { if ((e.target as HTMLElement).closest('a, [role="link"], button, summary, label, input, img, video, audio') || String(getSelection?.() ?? "")) return; write(); } : undefined}>
              {(r.body ?? "").trim() ? <Note body={r.body ?? ""} path={r.path} tags={[...r.types, ...r.tags]} fields={r.fields} fetchBlob={pictures} onLink={(target) => {
                const hit = links.find((l) => l.path === target || l.path.split("/").pop() === target);
                if (hit) { open(hit.id); return; }
                // a note named by its short form or its address (in any vault), a web page, a mail address: the app
                // opens it, as it would from a room (a name that is none of the record's own links leads nowhere)
                if (links_.parse(target) || /^(https?:|mailto:)/i.test(target)) void links_.follow(target);
              }} /> : <p className="note-meta">No words yet.</p>}
            </div>
            {canWrite && <Button small onClick={write}>Edit words</Button>}
            {canWrite && r.id && <MoveNote v={v} r={r} moved={(to) => { if (to.vault === v.key) { void load(); toast(to.path.includes("/") ? `Moved to ${to.path.slice(0, to.path.lastIndexOf("/"))}.` : "Moved out of its folder."); } else { toast(`Moved to ${to.name}.`); open(null); } }} />}
          </>}
      <details className="more" open={moreOpen} onToggle={(e) => setMore((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>Fields, links, history, sharing</summary>
      <p className="sect">Fields</p>
      {/* a reference is edited by its paths here (the table shows names): a reference to many as a list of them */}
      {/* (a list whose path holds a comma, "…/@November 21, 2026", would be split by the list's commas: shown, not edited) */}
      {names.length ? <Fields label="Fields" fields={names.map((n) => {
        const many = isRef(spec[n]) && (spec[n]?.cardinality === "many" || Array.isArray(r.fields[n]));
        const commas = many && Array.isArray(r.fields[n]) && (r.fields[n] as unknown[]).some((x) => typeof x === "string" && x.includes(","));
        if (commas) return { name: n, kind: "text", choices: [], value: (r.fields[n] as string[]).join("; "), readOnly: true };
        return { name: n, kind: many ? "list" : kindOf(spec[n], r.fields[n]), choices: (spec[n]?.enum ?? []).map(String), value: r.fields[n] ?? null, readOnly: !canWrite || (typeof r.fields[n] === "object" && r.fields[n] !== null && !Array.isArray(r.fields[n])) };
      })}
        onSave={canWrite ? (n, val) => change({ fields: { [n]: val } }) : undefined} /> : <p className="note-meta">No fields.</p>}
      {canWrite && <Field label="Add a field" placeholder="its name, then its value below" action="Add" onAction={async (x) => {
        const f = x.trim().replace(/[^A-Za-z0-9_ -]/g, "").replace(/[\s-]+/g, "_").toLowerCase();
        if (!f || f in r.fields) return;
        await change({ fields: { [f]: "" } });
      }} />}
      {canWrite && <Field label="Add a tag or type" placeholder="#tag, or a type's name" action="Add" onAction={async (x) => {
        const t = x.trim().replace(/^#/, "").toLowerCase().replace(/\s+/g, "-");
        const types: TypeRow[] = await vaults.types(v.key);
        const isType = !x.trim().startsWith("#") && types.some((y) => y.kind === "type" && y.name === t);
        await change(isType ? { types: { add: [t] } } : { tags: { add: [t] } });
      }} />}
      {(out.length > 0 || into.length > 0) && <p className="sect">Links</p>}
      {out.length > 0 && <List label="Links to" rows={out.map((l) => ({ key: `o${l.id}`, title: pathTitle(l.path), meta: whereAt(l.path), onPress: () => open(l.id) }))} />}
      {into.length > 0 && <List label="Linked from" rows={into.map((l) => ({ key: `i${l.id}`, title: pathTitle(l.path), meta: whereAt(l.path), onPress: () => open(l.id) }))} />}
      <p className="sect">History</p>
      {histFailed ? <Problem error={histFailed} onRetry={readHistory}>Its history couldn't be read</Problem>
        : history === null ? <Loading />
        : <List label="Versions" hideLabel rows={[...historyRows(r, history).map((c) => ({ key: c.key, title: `${opWord(c)} by ${c.who}`, meta: when.full(c.at), current: opened?.key === c.key,
            label: `${opWord(c)} by ${c.who}, ${when.full(c.at)}: see what changed`, onPress: () => setOpened(opened?.key === c.key ? null : c) }))]} />}
      {history !== null && !history.length && !r.createdAt && <p className="note-meta">No earlier versions kept.</p>}
      {opened && <div className="old"><ChangeView v={v} c={opened} all={historyRows(r, history ?? [])} canWrite={canWrite} puts={puts} put={(keys) => setPuts((p: string[]) => [...keys, ...p].slice(0, 500))} done={() => { setOpened(null); void load(); }} /></div>}
      {canWrite && r.types.some((t) => t !== "template") && !r.types.includes("template") && <div className="acts"><Button small onClick={() => void makeTemplate(v, r).then((x) => x && open(x.id))}>Make this a template</Button></div>}
      {canWrite && <>
        <p className="sect">Sharing</p>
        <p className="note-meta">{!published ? "Only you, and what you let in, can read it." : v.view === null ? "Marked published. This Parachute has no link for published records yet." : "Published: anyone with its link can read it."}</p>
        {published && link && <p className="addr">{link}</p>}
        {published && link && (v.reach === "this-device"
          ? <p className="note-meta">Only this computer can open it: your Parachute is on this computer's own address. To send it on, your Parachute needs an address others can reach (its setup's Expose step).</p>
          : v.reach === "network" ? <p className="note-meta">Only devices on your own network can open it. To send it further, your Parachute needs a public address (its setup's Expose step).</p> : null)}
        {published && link && !canCopy && <p className="note-meta">Press and hold the link to select it.</p>}
        {/* a Parachute with no page for published records (v.view null: Parachute Cloud for now) has no link to give, so
            nothing to publish there (11-29 walks: Publish, then "there is no link"); one already published can be taken back */}
        {(published || v.view !== null) && <div className="acts">
          {published && link && canCopy && <Button small onClick={() => void (app as { copy(t: string): Promise<boolean> }).copy(link).then((ok) => toast(ok ? "Link copied." : "Press and hold the link to select it."), () => toast("Press and hold the link to select it."))}>Copy link</Button>}
          <Button small onClick={() => vaults.publish(v.key, r.id, !published).then((x: { published: boolean; changed: boolean }) => { toast(x.changed ? (x.published ? "Published." : "No longer published.") : x.published ? "It was published already." : "It wasn't published."); return load(); }, (e: unknown) => quiet(e, "Not changed"))}>{published ? "Unpublish" : "Publish"}</Button>
        </div>}
      </>}
      </details>
    </article>
  );
}

/** A person in a vault, as its owner sees them (the hub's `list-access`, signed by the person's key). */
type PeopleNow = { people: { key: string; name: string | null; role: string }[]; invites: { id: string; name: string; expires_at: string }[]; from?: string | null }
  | { people: null; why: "no_key" | "not_owner" | "no_hub" | "unknown_key" };
const roleWords = (role: string) => (role === "member" ? "reads and changes everything" : role === "read" ? "reads everything" : "runs this vault with you");
const shortKey = (k: string) => `${k.slice(0, 8)}…`;
/** A person's key, for telling two people with no name apart: under Details, never the row's own words. */
const keyDetails = (k: string | null | undefined) => (k ? <details className="key"><summary>Details</summary>Their key: {shortKey(k)}</details> : null);
const UNNAMED = "Someone with no name yet";
/** A name as the hub takes one: 1 to 40 characters, not "You"; said in a toast otherwise. */
const nameOk = (x: string) => {
  const ok = [...x.trim()].length >= 1 && [...x.trim()].length <= 40 && !/^you$/i.test(x.trim()) && !/(?![\u200c\u200d])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(x);
  if (!ok) toast("A name is 1 to 40 characters you can see, and not “You”.", { error: true });
  return ok;
};

/** Who else is in a vault, for its owner (docs/design/SHARING.md): read with the person's key, so it shows without
 *  managing; with their open invites. Null for someone else's vault or an app before sharing. */
function usePeople(v: Held) {
  const [now, setNow] = useState<PeopleNow | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const ask = (vaults as { people?: (k: string) => Promise<PeopleNow> }).people;
  const on = typeof ask === "function" && v.mine;
  // an answer for a vault no longer shown is dropped
  const current = useRef(v.key);
  const load = () => {
    if (!on) return Promise.resolve();
    const key = v.key;
    return ask!(key).then((x) => {
      // kept for the line under the vault's name (WhoSees), which asks nothing itself
      peopleKnown.set(key, x?.people ? x.people.map((p: { name?: string | null }) => p.name ?? "someone") : null);
      if (current.current === key) { setNow(x); setFailed(null); } },
      (e: unknown) => { if (current.current === key) { setNow(null); setFailed(e); } });
  };
  // only the vault's owner lists its people: a vault of someone else's asks nothing (no signed request for a no)
  useEffect(() => { current.current = v.key; setNow(null); setFailed(null); void load(); }, [v.key]);
  return { on, now, failed, load };
}

type ReachRow = { id: string; name: string; who: "person" | "agent" | "app" | "service"; app: string | null; can: "read" | "change" | "manage" | "backup";
  types: string[] | null; until: string | null; lastUsed: string | null; self: boolean;
  /** a person the vault is shared with (one row for them and all their sign-ins): their key, and their role there */
  member?: { key: string | null; role: string };
  /** whose key this is, when someone else's than yours (a key a person you share with made) */
  of?: string };
/** A key just made: its secret was shown once on the app's own sheet and never reaches this applet. */
type Given = { name: string; until: string; types: string[] | null; address: string };
type Sharing = { reach?(vault: string): Promise<{ managing: boolean; rows: ReachRow[] | null; lists?: boolean }>; manage?(vault: string): Promise<null>;
  giveKey?(vault: string, k: { name: string; can: "read" | "write"; types: string[] | null }): Promise<Given>; endReach?(vault: string, id: string): Promise<null>; stopManaging?(vault: string): Promise<null> };
const canWord = { read: "reads", change: "reads and changes", manage: "manages", backup: "downloads a backup of" } as const;
const typesWord = (t: string[] | null) => (t ? t.map(label).join(", ") : "every type");

/** Every key, AI, app and person the hub lets into a vault, while Parachute manages it (T-476, level 6: one yes on the
 *  hub, until the person leaves Sharing). */
function useReach(v: Held) {
  const sh = vaults as unknown as Sharing;
  const can = typeof sh.reach === "function";
  const [rows, setRows] = useState<ReachRow[] | null>(null);
  const [managing, setManaging] = useState<boolean | null>(null);
  // the hub lists who reaches a vault (core T-476); an older hub, or Parachute Cloud for now, doesn't
  const [lists, setLists] = useState(true);
  const [failed, setFailed] = useState<unknown>(null);
  const load = () => can ? sh.reach!(v.key).then((r) => { setManaging(r.managing); setRows(r.rows); setLists(r.lists !== false); setFailed(null); }, setFailed) : Promise.resolve();
  useEffect(() => { setRows(null); setManaging(null); void load(); }, [v.key]);
  // shown again after being hidden: the shell ended what was managed then (vault/manage.ts), so the list is read again
  useEffect(() => (typeof onShown === "function" ? onShown((on: boolean) => { if (on) void load(); }) : undefined), [v.key]);
  // leaving Sharing gives the hub's yes back: Parachute holds no admin when nobody is managing
  useEffect(() => () => { if (can) void sh.stopManaging?.(v.key).catch(() => {}); }, [v.key]);
  return { sh, can, rows, managing, lists, failed, load };
}

type Group = "ai" | "people" | "apps";
type Ended = { key: string; group: Group; title: string };

/** Who reaches a vault, in one list (docs/VAULT.md "Sharing"): your AIs and agents first, then people, then apps and
 *  devices (this Parachute, its applets here, other devices, app keys), then what anyone with a link can read. Each row
 *  says what it reaches in plain words and ends with one tap; what was ended stays in the list, said so. Connect an AI
 *  and Invite someone are at the top. */
function Sharing({ v, left }: { v: Held; /** the vault was left: back to its notes */ left: () => void }) {
  const [a, setA] = useState<{ level: string | null; hub: string; connector: string; applets: { noteId: string; name: string; glyph: string; since: string | null; changes: boolean }[] } | null>(null);
  const [pub, setPub] = useState<Rec[] | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  // the hub's one address for an AI (T-476), when it has one; an older app has no `hubs`
  const [one, setOne] = useState<string | null>(null);
  const people = usePeople(v);
  const reach = useReach(v);
  // an End that answers after another vault is shown marks nothing there
  const shownKey = useRef(v.key);
  shownKey.current = v.key;
  const [open, setOpen] = useState<"ai" | "invite" | null>(null);
  const [giving, setGiving] = useState(false);
  const [ended, setEnded] = useState<Ended[]>([]);
  const [from, setFrom] = useState<string | null>(null);
  const [made, setMade] = useState<{ id: string; name: string; url: string; until: string } | null>(null);
  const [sent, setSent] = useState<{ name: string; email: string; until: string } | null>(null);
  useEffect(() => {
    let on = true;
    setOne(null); setOpen(null); setGiving(false); setEnded([]); setMade(null); setSent(null);
    const ask = (vaults as { hubs?: () => Promise<{ address: string | null; vaults: string[] }[]> }).hubs;
    if (typeof ask === "function") ask().then((hs) => { if (on) setOne(hs.find((h) => h.vaults.includes(v.key))?.address ?? null); }, () => {});
    return () => { on = false; };
  }, [v.key]);
  useEffect(() => { const n = people.now; if (n?.people && n.from) setFrom((f) => f ?? n.from ?? null); }, [people.now]);
  // public as the hub judges it: the field, or its default publish tag (a hub that can't ask by the field, as 0.8 where no
  // type indexes it, says so and has none published that way: the tag still finds them; any other failure is said)
  const load = () => Promise.all([vaults.access(v.key), vaults.query(v.key, { where: [{ field: "published", op: "eq", value: true }], limit: 50 }).catch((e: unknown) => (/not indexed/i.test(said(e)) ? { records: [] } : Promise.reject(e))),
    vaults.query(v.key, { tag: "publish", limit: 50 })])
    .then(([x, ...ps]: [any, ...{ records: Rec[] }[]]) => { setA(x); setPub([...new Map(ps.flatMap((p) => p.records).map((r) => [r.id, r])).values()]); setFailed(null); }, setFailed);
  useEffect(() => { void load(); }, [v.key]);
  // back from the background: who is in may have changed (the hub's list reads itself again, useReach)
  useEffect(() => (typeof onShown === "function" ? onShown((on: boolean) => { if (on) void people.load(); }) : undefined), [v.key]);
  const refresh = () => Promise.all([load(), people.load(), reach.load()]);

  const { sh, rows, managing } = reach;
  // managing ended (hidden, run out): the key form closes with it, and doesn't come back by itself
  useEffect(() => { if (managing === false) setGiving(false); }, [managing]);
  const listed = reach.can && reach.lists;
  const others = (rows ?? []).filter((r) => !r.self);
  const until = (r: ReachRow) => (r.until ? ` · until ${when.date(r.until)}` : "");
  const used = (r: ReachRow) => (r.lastUsed ? ` · used ${when.ago(r.lastUsed)}` : "");
  // an app connected by OAuth is named by the name it registered (Parachute on another device, Claude…), never its id
  const title = (r: ReachRow) => (r.app ? (r.app === "Parachute" ? "Parachute, on another device" : r.app) : r.name);
  // an AI: a key made for one, or what connected at its address by OAuth (Claude, ChatGPT…: any app but Parachute
  // itself); apps: this Parachute elsewhere, app keys, a script's token
  const groupOf = (r: ReachRow): Group => (r.member ? "people" : r.who === "agent" || (r.app !== null && r.app !== "Parachute") ? "ai" : "apps");
  const gone = (key: string) => ended.some((e) => e.key === key);
  const endedRows = (g: Group) => ended.filter((e) => e.group === g).map((e) => ({ key: `ended:${e.key}`, title: e.title, meta: `ended · ${g === "people" ? "their" : "its"} next request is refused` }));
  const didEnd = (e: Ended, vault: string) => { if (shownKey.current === vault) setEnded((x: Ended[]) => [...x.filter((y) => y.key !== e.key), e]); };
  const end = (r: ReachRow, shown = title(r)) => { const vault = v.key; return sh.endReach!(vault, r.id).then(() => {
    didEnd({ key: r.member?.key ?? r.id, group: groupOf(r), title: shown }, vault);
    toast(`${shown} can no longer reach ${v.name}.`);
    return Promise.all([reach.load(), people.load()]);
  }, (e: unknown) => { quiet(e, "Not ended"); void reach.load(); }); };
  // `key`: a person with no name is told apart by their key, to a screen reader as under Details
  const endButton = (who: string, go: () => void, key?: string | null) => <Button small kind="quiet" aria-label={`End ${who}${key ? ` (key ${shortKey(key)})` : ""}`} onClick={go}>End</Button>;
  const keyRow = (r: ReachRow) => ({ key: r.id, title: title(r), meta: `${r.of ? `${r.of}'s · ` : ""}${canWord[r.can]} ${typesWord(r.types)}${until(r)}${used(r)}`, aside: endButton(title(r), () => void end(r)) });

  // AIs and agents
  const ais = others.filter((r) => groupOf(r) === "ai" && !gone(r.id)).map(keyRow);
  // people: you; each person the vault is shared with, once (the hub's list while managing, else your key's), by the
  // name you gave them; an invite nobody took yet
  const np = people.now?.people ? people.now : null;
  const hubPeople = others.filter((r) => r.member);
  // the hub's list, when it names people, is the one source of who is in (a person with two keys is one row there);
  // your key's list then gives only the invites nobody took yet
  const fromHub = hubPeople.length > 0;
  const personRows = [
    ...hubPeople.filter((r) => !gone(r.member!.key ?? r.id)).map((r) => {
      const mine = np?.people.find((p) => p.key === r.member!.key);
      const name = mine ? (mine.name ?? UNNAMED) : r.name;
      return { key: r.id, title: name, meta: <>{`${roleWords(r.member!.role)}${used(r)}`}{keyDetails(r.member!.key)}</>, aside: endButton(name, () => void end(r, name), name === UNNAMED ? r.member!.key : null) };
    }),
    ...(fromHub ? [] : np?.people ?? []).filter((p) => !gone(p.key)).map((p) => {
      const name = p.name ?? UNNAMED;
      const vault = v.key;
      // on Parachute Cloud a person is their address: how they sign in, never a key to tell them apart by
      const meta = np?.byEmail ? `${p.role === "read" ? "can only read" : "can change"} · ${p.email ?? ""} · ${p.signsIn === "key" ? "signs in with their key" : "signs in by email"}` : null;
      return { key: p.key, title: name, meta: meta ?? <>{roleWords(p.role)}{p.name ? null : keyDetails(p.key)}</>, aside: endButton(name, () => void (vaults as any).end(vault, p.key).then((r: { ended?: boolean }) => {
        didEnd({ key: p.key, group: "people", title: name }, vault);
        toast(r?.ended === false ? "Already ended." : `${p.name ? `${p.name}'s` : "Their"} access is ended.`);
        return Promise.all([reach.load(), people.load()]);
      }, (e: unknown) => quiet(e, "Not ended")), p.name || np?.byEmail ? null : p.key) };
    }),
    ...(np?.invites ?? []).map((i) => ({ key: i.id, title: i.name, meta: i.email ? `invited · ${i.email} · until ${when.date(i.expires_at)}` : `invited · the link works once, until ${when.date(i.expires_at)}`,
      aside: <Button small kind="quiet" aria-label={`Take back the invite for ${i.name}`} onClick={() => (vaults as any).takeBack(v.key, i.id).then((r: { takenBack?: boolean }) => { toast(r?.takenBack === false ? `The invite for ${i.name} was already used or taken back.` : `The invite for ${i.name} is taken back.`); if (made?.id === i.id) setMade(null); return people.load(); }, (e: unknown) => quiet(e, "Not taken back"))}>Take back</Button> })),
  ];
  // apps and devices: this Parachute, the applets let in on this device, Parachute on your other devices, app keys
  const apps = others.filter((r) => groupOf(r) === "apps" && !gone(r.id)).map(keyRow);

  const invite = async (name: string) => {
    try {
      const r = await (vaults as any).invite(v.key, name, from);
      setMade({ id: r.id, name, url: r.url, until: r.expires_at });
      await people.load();
    } catch (e) { quiet(e, "No link made"); throw e; }
  };
  const copy = (url: string) => void (app as { copy(t: string): Promise<boolean> }).copy(url).then((ok) => toast(ok ? "Link copied." : "Press and hold the link to select it."), () => toast("Press and hold the link to select it."));
  const canCopy = typeof (app as { copy?: unknown }).copy === "function";
  const peopleWhy = !people.on ? null : people.now && !people.now.people ? people.now.why : null;
  const manage = () => sh.manage!(v.key).catch((e: unknown) => quiet(e, "Not opened"));

  return (
    <Page title="Sharing" kicker={v.name} className="vlt" onRefresh={refresh}>
      <style>{CSS}</style>
      {failed ? <Problem error={failed} onRetry={load}>What reaches {v.name} couldn't be read</Problem> : !a ? <Loading /> : <section className="reach" aria-label={`Who reaches ${v.name}`}>
        <h2 className="sect">Who reaches {v.name}</h2>
        <div className="acts">
          <Button small kind={open === "ai" ? "primary" : "plain"} aria-expanded={open === "ai"} onClick={() => { setOpen(open === "ai" ? null : "ai"); setGiving(false); }}>Connect an AI</Button>
          {people.on && !(people.now && !people.now.people && people.now.why === "not_owner") && <Button small kind={open === "invite" ? "primary" : "plain"} aria-expanded={open === "invite"} onClick={() => setOpen(open === "invite" ? null : "invite")}>Invite someone</Button>}
        </div>
        {open === "ai" && <div className="give">
          {giving && managing ? <GiveKey v={v} taken={(rows ?? []).map((r) => r.name)} cancel={() => { setGiving(false); void reach.load(); }} made={(g) => { setGiving(false); setOpen(null); toast(`${g.name} can reach ${typesWord(g.types)} in ${v.name}.`); void reach.load(); }} /> : <>
            {one && <><p className="note-meta">An AI you connect (Claude, ChatGPT…) reaches your vaults at one address, with what you allow when you connect it:</p><p className="addr">{one}</p></>}
            <p className="note-meta">{one ? `To give an AI ${v.name} alone, use its own address:` : `An AI you connect (Claude, ChatGPT…) reaches ${v.name} at this address, with what you allow when you connect it:`}</p>
            <p className="addr">{a.connector}</p>
            {listed && <><p className="note-meta">Or give it a key of its own, to every type or only some, read or change.</p>
              <div className="acts"><Button small onClick={() => (managing ? setGiving(true) : void manage())}>Give an AI a key</Button></div></>}
          </>}
        </div>}
        {open === "invite" && <div className="give">
          {peopleWhy ? <p className="note-meta">{peopleWhy === "no_key" ? `Inviting people to ${v.name} is signed with your key: open Parachute on your phone or Mac.`
            : peopleWhy === "unknown_key" ? "This hub doesn't know your key yet, so it can't take an invite from it. Link your key to your account on the hub first."
            : peopleWhy === "not_owner" ? `Only the owner of ${v.name} invites people to it.`
            : `Sharing ${v.name} with people isn't on this host yet.`}</p>
            : from === null
              ? <Field label="Your name, as the people you invite see it" placeholder="Like Aaron" action="Keep" onAction={(x) => (nameOk(x) ? void setFrom(x) : Promise.reject(new Error("name")))} />
              : np?.byEmail
                ? <InviteByEmail v={v} from={from} sent={(r) => { setSent(r); if (r) void people.load(); }} />
                : <Field label="Invite someone" placeholder="Their name, like Bo" action="Make the link" onAction={(x) => (nameOk(x) ? invite(x) : Promise.reject(new Error("name")))} />}
          {sent && <p className="note-meta">Sent to {sent.email}. {sent.name} opens it, types the code we mail them, and is in. It works until {when.date(sent.until)}.</p>}
          {made && <div className="invite-made" aria-label="Invite link">
            <p className="note-meta">Send this link to {made.name} however you like. It works once, until {when.date(made.until)}.</p>
            <p className="addr">{made.url}</p>
            {canCopy && <Button small onClick={() => copy(made.url)}>Copy link</Button>}
          </div>}
        </div>}
        {/* on Parachute Cloud the AIs and apps connected are on its account page: one line there, no hub's yes to ask */}
        {v.cloud && <div className="acts"><p className="note-meta">The AIs and apps connected to {v.name} are on your account page, where you can disconnect them.</p>
          {typeof (app as { yourAccount?: unknown }).yourAccount === "function" && <Button small kind="quiet" onClick={() => void (app as unknown as { yourAccount(): Promise<boolean> }).yourAccount().catch(() => false)}>Settings › Your account</Button>}</div>}
        {listed && !v.cloud && (reach.failed ? <Problem error={reach.failed} onRetry={reach.load}>Who reaches {v.name} couldn't be read</Problem>
          : managing === null ? <Loading />
          : !managing && <div className="acts"><p className="note-meta">Your hub keeps every key, AI and app it lets into {v.name}.</p><Button small onClick={() => void manage()}>Show them all</Button></div>)}
        {(managing || ended.some((e) => e.group === "ai")) && <List label="AIs and agents" rows={[...ais, ...endedRows("ai")]} />}
        {managing && !ais.length && !ended.some((e) => e.group === "ai") && <p className="note-meta">No AI reaches {v.name}. Connect one above.</p>}
        {(v.mine || personRows.length > 0) && <List label="People" rows={[...(v.mine ? [{ key: "you", title: "You", meta: "owner" }] : []), ...personRows, ...endedRows("people")]} />}
        {!v.mine && v.cloud && <Shared v={v} left={left} />}
        {/* a vault of the person's own: their line for their AI, as on one shared with them (T-476; nothing where the door keeps none) */}
        {v.mine && <ForAi v={v} />}
        {people.failed && <Problem error={people.failed} onRetry={people.load}>{fromHub ? `The invites to ${v.name} couldn't be read` : `Who is in ${v.name} couldn't be read`}</Problem>}
        <List label="Apps and devices" rows={[
          { key: "self:app", title: "Parachute, on this device", meta: `${a.level === "write" ? "reads and changes" : "reads"} every type`,
            // the home stays writable: Parachute's own applets write there (docs/design/PARACHUTE-SOURCE.md)
            aside: a.level === "write" && !a.home ? <Button small kind="quiet" onClick={() => vaults.readOnly(v.key).then(load, (e: unknown) => quiet(e, "Not changed"))}>Read only</Button> : undefined },
          ...a.applets.map((x) => ({ key: `applet:${x.noteId}`, glyph: x.glyph, title: x.name, meta: `an applet on this device · ${x.changes ? "reads and changes" : "reads"}${x.since ? ` · since ${when.date(x.since)}` : ""}`,
            aside: <Button small kind="quiet" onClick={() => vaults.revoke(v.key, x.noteId).then(() => { toast(`${x.name} revoked.`); return load(); }, (e: unknown) => quiet(e, "Not revoked"))}>Revoke</Button> })),
          ...apps, ...endedRows("apps")]} />
        {!listed && !v.cloud && <p className="note-meta">The keys and AIs your hub has let in are listed on your hub, where you can end them. {!reach.can ? "This Parachute can't list them yet." : "Your hub can't list them here yet."}</p>}
        {pub && pub.length > 0 && <List label="Anyone with the link" rows={pub.map((r) => ({ key: r.id, title: r.title, meta: v.view === null ? "marked published: this Parachute has no link for it yet" : "published: anyone with its link can read it" }))} />}
      </section>}
    </Page>
  );
}

/** Invite someone by email (Parachute Cloud, T-476): their address, what you call them, can change or can only read.
 *  Cloud mails them the invite; they type a code it mails them, and are in. */
function InviteByEmail({ v, from, sent }: { v: Held; from: string; sent: (r: { name: string; email: string; until: string } | null) => void }) {
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [can, setCan] = useState<"write" | "read">("write");
  const [busy, setBusy] = useState(false);
  const ok = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) && name.trim().length > 0;
  const go = () => {
    if (!nameOk(name)) return;
    setBusy(true);
    // what shows after Send is this Send's: the line of the last one goes, and its toast takes the place of any before
    sent(null);
    (vaults as any).invite(v.key, name.trim(), from, { email: email.trim(), can }).then((r: { email?: string; expires_at: string }) => {
      sent({ name: name.trim(), email: r.email ?? email.trim(), until: r.expires_at });
      toast(`The invite to ${name.trim()} is sent.`);
      setEmail(""); setName("");
    }, (e: unknown) => quiet(e, "Not sent")).finally(() => setBusy(false));
  };
  return (
    <div className="give">
      <Field label="Their email" value={email} onChange={setEmail} placeholder="bo@example.com" />
      <Field label="What you call them" value={name} onChange={setName} placeholder="Bo" />
      <div className="chips" role="group" aria-label="They">
        <Button small kind={can === "write" ? "primary" : "plain"} aria-pressed={can === "write"} onClick={() => setCan("write")}>Can change</Button>
        <Button small kind={can === "read" ? "primary" : "plain"} aria-pressed={can === "read"} onClick={() => setCan("read")}>Can only read</Button>
      </div>
      <p className="note-meta">We mail them an invite. They type a code we send to that address, and they're in {v.name}: no password, no app. {can === "read" ? `${name.trim() || "They"} can read everything in ${v.name}, not change it.` : `Their changes show as ${name.trim() || "theirs"}.`}</p>
      <div className="acts"><Button small kind="primary" disabled={!ok} busy={busy} onClick={go}>Send</Button></div>
    </div>
  );
}

/** A vault someone shared with you on Parachute Cloud: take a copy of it, or leave it. */
function Shared({ v, left }: { v: Held; left: () => void }) {
  const [busy, setBusy] = useState<"copy" | "leave" | null>(null);
  const copy = () => { setBusy("copy"); (vaults as any).copy(v.key).then(() => toast(`A copy of ${v.name} is in your downloads.`), (e: unknown) => quiet(e, "No copy made")).finally(() => setBusy(null)); };
  const leave = () => { setBusy("leave"); (vaults as any).leave(v.key).then((r: { left?: boolean }) => { if (r?.left) { toast(`You left ${v.name}.`); left(); } }, (e: unknown) => quiet(e, "Not left")).finally(() => setBusy(null)); };
  return (
    <section aria-label="Shared with you">
      <p className="sect">Shared with you</p>
      <p className="note-meta">{v.name} is someone else's. You can take a copy of everything in it before you leave.</p>
      {/* what the person's AI may do here is theirs to say, on their account's page (Parachute Cloud, T-476) */}
      <ForAi v={v} />
      {v.aiPage && <div className="acts"><Button small kind="quiet" onClick={() => void links_.follow(v.aiPage!)}>Your AI reads it · Allow writing</Button></div>}
      <div className="acts"><Button small busy={busy === "copy"} disabled={busy !== null} onClick={copy}>Take a copy</Button> <Button small kind="quiet" busy={busy === "leave"} disabled={busy !== null} onClick={leave}>Leave</Button></div>
    </section>
  );
}

/** What the person's AI is told about this vault (T-476 several vaults): their own line on what it is for, and
 *  whether it is their main vault. The vault's door keeps it and repeats it to an AI connected to every vault; a door
 *  that keeps none shows nothing here. */
function ForAi({ v }: { v: Held }) {
  type W = { for: string | null; main: boolean; shared: boolean };
  const w = vaults as unknown as { words?: (key: string) => Promise<W | null>; say?: (key: string, line: string) => Promise<W | null> };
  const [now, setNow] = useState<W | null>(null);
  useEffect(() => {
    setNow(null);
    if (typeof w.words !== "function") return;
    let on = true;
    w.words(v.key).then((x) => { if (on) setNow(x); }, () => {});
    return () => { on = false; };
  }, [v.key]);
  if (!now || typeof w.say !== "function") return null;
  // the door's own words when it refuses (a sign-in that only reads this vault, a door that keeps none any more)
  const keep = (line: string, done: string) => w.say!(v.key, line).then((r) => { if (r) { setNow(r); toast(done); } else toast("This Parachute doesn't keep that yet."); }, (e: unknown) => { quiet(e, "Not kept"); throw e; /* the typed line stays in its field */ });
  return (
    <section aria-label="What your AI is told">
      <h2 className="sect">What your AI is told</h2>
      <p className="note-meta">{now.main ? `${v.name} is your main vault: what you ask it to keep goes here unless you say where. ` : now.shared ? `Other people read ${v.name}: it writes here only when you say so. ` : ""}{now.for ? `You said: “${now.for}”` : "Say in a line what this vault is for."}</p>
      <Field label={`What ${v.name} is for`} placeholder="Like: the household's shopping, chores and trips" action="Keep" onAction={(x) => keep(x, "Your AI is told that from its next chat.")} />
      {now.for && <div className="acts"><Button small kind="quiet" onClick={() => void keep("", "Cleared.").catch(() => {})}>Clear the line</Button></div>}
    </section>
  );
}

/** A key for an AI: its name, what it may do, and which types (all, or some). */
function GiveKey({ v, taken, cancel, made }: { v: Held; taken: string[]; cancel: () => void; made: (g: Given) => void }) {
  const sh = vaults as unknown as Sharing;
  // a name no key here has had (a name is one key for good, at the hub)
  const [name, setName] = useState(() => { let n = "claude"; for (let i = 2; taken.includes(n); i++) n = `claude-${i}`; return n; });
  const [can, setCan] = useState<"read" | "write">("write");
  const [all, setAll] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [types, setTypes] = useState<TypeRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { vaults.types(v.key).then((t: TypeRow[]) => setTypes(t.filter((x) => x.kind === "type")), () => setTypes([])); }, [v.key]);
  const ok = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(name) && (all || picked.length > 0);
  const toggle = (t: string) => setPicked((p: string[]) => (p.includes(t) ? p.filter((x) => x !== t) : [...p, t]));
  const go = () => {
    if (!ok || busy) return;
    setBusy(true);
    // refused or ended meanwhile: said, and the list read again (managing may have ended while the screen was hidden)
    sh.giveKey!(v.key, { name, can, types: all ? null : picked }).then(made, (e: unknown) => {
      const why = String((e as Error)?.message ?? e);
      // a name is one key for good at the hub, an ended key's too: the next free one is offered
      if (/already exists|name_taken|filed before/i.test(why)) {
        // the next name no key in the list has, and one a key can be given (80 characters at most)
        const m = /^(.*?)(?:-(\d+))?$/.exec(name)!;
        let n = Number(m[2] ?? 1) + 1;
        const at = (k: number) => `${m[1].slice(0, 80 - String(k).length - 1)}-${k}`;
        while (taken.includes(at(n))) n++;
        setName(at(n));
        toast(`A key was called ${name} before (a name stays with its key, even ended). Try ${at(n)}.`);
        return;
      }
      quiet(e, "No key made");
      if (/managing|ended/i.test(why)) cancel();
    }).finally(() => setBusy(false));
  };
  return (
    <div className="give">
      <Field label="Its name" value={name} onChange={setName} placeholder="claude" />
      <p className="sect">It may</p>
      <div className="chips" role="group" aria-label="It may">
        <Button small kind={(can === "read") ? "primary" : "plain"} aria-pressed={can === "read"} onClick={() => setCan("read")}>Read</Button>
        <Button small kind={(can === "write") ? "primary" : "plain"} aria-pressed={can === "write"} onClick={() => setCan("write")}>Read and change</Button>
      </div>
      <p className="sect">Which types</p>
      <div className="chips" role="group" aria-label="Which types">
        <Button small kind={(all) ? "primary" : "plain"} aria-pressed={all} onClick={() => setAll(!all)}>Every type</Button>
        {!all && (types ?? []).map((t) => <Button small key={t.name} kind={(picked.includes(t.name)) ? "primary" : "plain"} aria-pressed={picked.includes(t.name)} onClick={() => toggle(t.name)}>{label(t.name)}</Button>)}
      </div>
      {types && !types.length && !all && <p className="note-meta">{v.name} has no types yet: give every type, or make a type first.</p>}
      <p className="note-meta">{name || "It"} {can === "write" ? "reads, adds, changes and deletes" : "reads"} {all ? "every record" : picked.length ? `${picked.map(label).join(", ")} records` : "the types you pick"} in {v.name}, and nothing else, for a year or until you end it. Its key is shown once, on Parachute's own sheet.</p>
      <div className="acts"><Button small kind="primary" disabled={!ok} busy={busy} onClick={go}>Make the key</Button> <Button small kind="quiet" onClick={cancel}>Cancel</Button></div>
    </div>
  );
}

const opWord = (c: Pick<Change, "op">) => (c.op === "created" ? "Made" : c.op === "deleted" ? "Deleted" : c.op === "restored" ? "Put back" : "Changed");
/** A record's history as changes, newest first: each kept version is the record before a write, so its after is the
 *  version above it (or the record as it is now); the first is its making. */
function historyRows(r: Rec, history: { ix: number; at: string; via: string | null; op?: string; kind?: string | null; who?: string; mine?: boolean; from?: string }[]): Change[] {
  // the app's own records (an applet's code, its settings) aren't put back here, as in Changes
  const own = /^(?:applets|parachute|\.parachute)\//i.test(r.path) || /\.(?:html?|tsx|jsx)$/i.test(r.path)
    || [...r.types, ...r.tags].some((t) => /^parachute/i.test(t) || /^(?:applet|component)(?:\/|$)/.test(t));
  const base = { id: r.id, path: r.path, title: r.title, by: null, gone: false, own, seen: r.updatedAt };
  const rows: Change[] = history.map((h, i) => ({ ...base, key: `${r.id}:${h.ix}`, op: h.op === "restore" ? "restored" as const : h.op === "delete" ? "deleted" as const : "changed" as const,
    at: h.at, via: h.via, kind: h.kind ?? null, mine: !!h.mine, who: h.who ?? h.via ?? "Not recorded", from: h.from, before: h.ix, after: h.op === "delete" || i === 0 ? null : history[i - 1].ix,
    ...(h.op === "restore" && history[i + 1]?.op === "delete" ? { recreated: true } : {}) }));
  if (r.createdAt) rows.push({ ...base, key: `${r.id}:new`, op: "created", at: r.createdAt, via: r.createdVia ?? null, kind: null, mine: !!r.madeMine, who: r.madeBy ?? r.createdVia ?? "Not recorded", from: r.madeFrom,
    before: null, after: history.length ? history[history.length - 1].ix : null });
  // its maker and its versions numbered together, when two writers read alike
  return numberedWho(rows);
}

/** Lines that went and came between two texts (a longest common run of lines); long stretches the same are folded. */
type Line = { t: "same" | "del" | "ins" | "gap"; s: string };
function diffLines(a: string, b: string): Line[] | null {
  const x = a.split("\n"), y = b.split("\n");
  // a book against a book isn't compared line by line here
  if (x.length * y.length > 2_000_000) return null;
  let lo = 0;
  while (lo < x.length && lo < y.length && x[lo] === y[lo]) lo++;
  let hx = x.length, hy = y.length;
  while (hx > lo && hy > lo && x[hx - 1] === y[hy - 1]) { hx--; hy--; }
  const xs = x.slice(lo, hx), ys = y.slice(lo, hy);
  const n = xs.length, m = ys.length;
  const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = xs[i] === ys[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const mid: Line[] = [];
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && xs[i] === ys[j]) { mid.push({ t: "same", s: xs[i] }); i++; j++; }
    else if (j < m && (i >= n || L[i][j + 1] >= L[i + 1][j])) { mid.push({ t: "ins", s: ys[j] }); j++; }
    else { mid.push({ t: "del", s: xs[i] }); i++; }
  }
  const all: Line[] = [...x.slice(0, lo).map((s) => ({ t: "same" as const, s })), ...mid, ...x.slice(hx).map((s) => ({ t: "same" as const, s }))];
  // keep two lines of what stayed around each change
  const near = (k: number) => all.slice(Math.max(0, k - 2), k + 3).some((l) => l.t !== "same");
  const out: Line[] = [];
  let folded = 0;
  all.forEach((l, k) => {
    if (l.t !== "same" || near(k)) { if (folded) out.push({ t: "gap", s: `${folded} ${folded === 1 ? "line" : "lines"} the same` }); folded = 0; out.push(l); }
    else folded++;
  });
  if (folded && out.length) out.push({ t: "gap", s: `${folded} ${folded === 1 ? "line" : "lines"} the same` });
  return out;
}
const linksIn = (body: string) => new Set([...body.matchAll(/\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]/g)].map((m) => m[1].trim()));
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** What a change did, in a few words: the fields it changed, its words, a move, its links. */
function summaryOf(c: Change, d: Sides | undefined): string {
  if (c.op === "created") return d?.after ? [Object.keys(d.after.fields).length ? `${Object.keys(d.after.fields).length} ${Object.keys(d.after.fields).length === 1 ? "field" : "fields"}` : "", d.after.body.trim() ? "words" : ""].filter(Boolean).join(", ") : "";
  if (c.op === "deleted" || !d?.before || !d.after) return "";
  const fields = [...new Set([...Object.keys(d.before.fields), ...Object.keys(d.after.fields)])].filter((k) => !same(d.before!.fields[k], d.after!.fields[k]));
  // two fields or fewer say their values; more, only their names
  const parts = fields.slice(0, 3).map((k) => (fields.length <= 2 && [d.before!.fields[k], d.after!.fields[k]].every((x) => x === undefined || x === null || typeof x !== "object") ? `${label(k)} ${shown(d.before!.fields[k]) || "–"} → ${shown(d.after!.fields[k]) || "–"}` : label(k)));
  if (fields.length > 3) parts.push(`${fields.length - 3} more ${fields.length - 3 === 1 ? "field" : "fields"}`);
  if (d.before.body !== d.after.body) parts.push("the words");
  if (d.before.path !== d.after.path) parts.push("moved");
  return parts.join(", ") || "no difference in its words or fields";
}

/** A change's two sides: its fields before and after, its words line by line, a move, links, types and tags. */
function ChangeView({ v, c, all, canWrite, done, sides, puts, put }: { v: Held; c: Change; all: Change[]; canWrite: boolean; done: () => void; sides?: Sides; puts: string[]; put: (keys: string[]) => void }) {
  const [d, setD] = useState<Sides | null>(sides ?? null);
  const [failed, setFailed] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  // read again when the record changed since (a burst by one key moves "now" without a new version)
  useEffect(() => { if (sides) { setD(sides); return; } setD(null); setFailed(null); vaults.compare(v.key, c.id, c.before, c.after).then(setD, setFailed); }, [c.key, c.seen]);
  // later changes to the same record, which putting this one back undoes too
  const later = all.filter((x) => x.id === c.id && x.at > c.at && x.key !== c.key);
  const back = putBackOf(c, all, puts);
  const takes = c.op === "created" || !!c.recreated;
  // a record made here isn't taken away here (the module refuses it): it is the person's own
  const go = async () => {
    setBusy(true);
    try {
      await putBack(v, c);
      // the later changes it undid too are put back with it
      put([c.key, ...later.map((x) => x.key)]);
      toast(takes ? `${c.title} is deleted (it can be put back too).` : moved ? `${c.title} is back as it was; it stays at ${a!.path}.` : `${c.title} is back as it was.`);
      done();
    } catch (e) {
      if (/changed_again/.test(said(e))) { toast("It changed again since you looked. The changes are read again: look, then put it back.", { error: true }); done(); }
      else quiet(e, "Not put back");
    }
    setBusy(false);
  };
  // a deletion's after is nothing (the record as it is now, if it came back, is a later change's)
  const b = d?.before, a = c.op === "deleted" ? null : d?.after;
  const moved = !!(b && a && b.path !== a.path);
  const fields = b && a ? [...new Set([...Object.keys(b.fields), ...Object.keys(a.fields)])].filter((k) => !same(b.fields[k], a.fields[k]))
    : a ? Object.keys(a.fields) : b ? Object.keys(b.fields) : [];
  const lines = b && a && b.body !== a.body ? diffLines(b.body, a.body) : null;
  const linksGone = b && a ? [...linksIn(b.body)].filter((l) => !linksIn(a.body).has(l)) : [];
  const linksNew = b && a ? [...linksIn(a.body)].filter((l) => !linksIn(b.body).has(l)) : [];
  const names = (x?: Side | null) => (x?.types || x?.tags ? [...(x?.types ?? []), ...(x?.tags ?? []).map((t) => `#${t}`)] : null);
  const nb = names(b), na = names(a);
  return (
    <article aria-label={`${opWord(c)} ${c.title}`}>
      <p className="note-meta">{opWord(c)} by {c.who}{c.kind && !c.mine && c.kind !== "person" && !/\(an app\)/.test(c.who) ? ` (${c.kind === "agent" ? "an agent" : c.kind === "app" ? "an app" : "a service"})` : ""} · {when.full(c.at)}{c.via && c.via !== "api" && c.via !== "mcp" && !/^key:[0-9a-f]{8}-[0-9a-f]{4}-/i.test(c.via) && c.who !== c.via.replace(/^key:/, "") && !c.mine ? ` · its key: ${c.via.replace(/^key:/, "")}` : ""}</p>
      {failed ? <Problem error={failed} onRetry={() => vaults.compare(v.key, c.id, c.before, c.after).then((x: Sides) => { setD(x); setFailed(null); }, setFailed)}>This change couldn't be read</Problem>
        : !d ? <Loading />
        : <>
          {b && a && b.path !== a.path && <p className="lede">Moved from {b.path} to {a.path}.</p>}
          {c.op === "created" && <p className="lede">Made as {a?.path ?? c.path}.</p>}
          {c.op === "deleted" && <p className="lede">Deleted. It was {b?.path ?? c.path}.</p>}
          {fields.length > 0 && <div className="fdiff" role="table" aria-label="Fields">
            <span className="h" role="columnheader">Field</span><span className="h" role="columnheader">{b && a ? "Was" : c.op === "created" ? "" : "Was"}</span><span className="h" role="columnheader">{b && a ? "Now" : c.op === "created" ? "Set to" : ""}</span>
            {fields.slice(0, 40).map((k) => <span key={k} role="row" style={{ display: "contents" }}>
              <span role="cell">{label(k)}</span>
              <span role="cell" className="was">{b ? shown(b.fields[k]) || "–" : ""}</span>
              <span role="cell" className="now">{a && b ? shown(a.fields[k]) || "–" : a ? shown(a.fields[k]) || "–" : ""}</span>
            </span>)}
          </div>}
          {lines && <div className="ldiff" aria-label="Words">{lines.map((l, i) => <p key={i} className={l.t}>{l.t === "gap" ? `… ${l.s} …` : <><span className="sign" aria-label={l.t === "ins" ? "added" : l.t === "del" ? "removed" : undefined}>{l.t === "ins" ? "+" : l.t === "del" ? "−" : ""}</span>{l.s || " "}</>}</p>)}</div>}
          {b && a && b.body !== a.body && !lines && <p className="lede">Its words changed (too long to compare here).</p>}
          {(c.op === "created" || c.op === "deleted") && (a ?? b)?.body.trim() && <Note body={(a ?? b)!.body} path={(a ?? b)!.path} />}
          {(linksNew.length > 0 || linksGone.length > 0) && <p className="lede">{[linksNew.length ? `Links added: ${linksNew.join(", ")}` : "", linksGone.length ? `Links gone: ${linksGone.join(", ")}` : ""].filter(Boolean).join(". ")}.</p>}
          {nb && na && !same(nb, na) && <p className="lede">Types and tags: {nb.join(", ") || "none"} → {na.join(", ") || "none"}.</p>}
          {b && a && !fields.length && b.body === a.body && b.path === a.path && <p className="lede">No difference in its words, fields or place: its types or tags may have changed (this Parachute doesn't keep those in history).</p>}
        </>}
      {canWrite && !c.own && !back && (c.before !== null || (c.op === "created" && !c.mine)) && <>
        {later.length > 0 && sure && <p className="warn">It changed again after this ({later.map((x) => `${x.who}, ${when.short(x.at)}`).join("; ")}). Putting it back undoes that too.</p>}
        {c.op === "deleted" && !nb && <p className="lede">It comes back with its words and fields. Its types and tags weren't kept in history, so add them again if it had any.{c.made && c.made >= c.at.slice(0, 10) ? ` It was made ${when.full(c.made)}.` : ""}</p>}
        {moved && <p className="lede">Its words and fields go back; its place doesn't: it stays at {a!.path}.</p>}
        <Button small kind="primary" busy={busy} onClick={() => (later.length > 0 && !sure ? setSure(true) : void go())}>{later.length > 0 && sure ? "Put it back anyway" : takes ? "Delete it" : "Put it back"}</Button>
      </>}
      {back && <p className="lede">Put back since{back.who ? ` (${back.who}, ${when.short(back.at!)})` : ""}.</p>}
      {c.own && <p className="lede">The app's own record (an applet's code, a setting): it isn't put back here.</p>}
    </article>
  );
}

/** Where a change's two sides are kept: a side that is the record "now" is read again once the record changes. */
const sideKey = (c: Change) => `${c.key}|${c.after === null ? c.seen ?? "" : ""}`;

/** Was this change put back? This device put it back (`puts`), or the record's very next change undid it: a put back
 *  after a change; a deletion after a making; a put back after a deletion. A put back further on may have gone to another
 *  version, so it isn't taken as this one's. */
function putBackOf(c: Change, all: Change[], puts: string[]): { who?: string; at?: string } | null {
  const next = all.filter((x) => x.id === c.id && x.at > c.at).sort((a, b) => (a.at < b.at ? -1 : 1))[0];
  if (next && (next.op === "restored" ? !c.recreated : c.op === "created" || c.recreated ? next.op === "deleted" : false)) return { who: next.who, at: next.at };
  return puts.includes(c.key) ? {} : null;
}

/** What "Put all" does for a run: the records it puts back (each to how it was before the run's first change to it), so
 *  its button's number is that many; and for every other change in the run, why it isn't counted (so the run's
 *  "9 changes" and the button's "6" say what they are). */
function planOf(run: Change[], all: Change[], puts: string[]): { plan: Change[]; notes: string[] } {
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

/** Put one change back: the record as it was before it (a made one, or one a put back re-made, is deleted; a deleted
 *  one comes back). Judged on the record as the hub has it now, against what the list saw (`seen`): a write since then
 *  stops it (`changed_again`), and the person looks again. Only a stale copy of the read (a conflict on a record that
 *  didn't change since the list) is read once more. */
async function putBack(v: Held, c: Change) {
  const fresh = async (): Promise<Rec | null> => vaults.get(v.key, c.id).catch((e: unknown) => { if (/not_found/.test(said(e))) return null; throw e; });
  for (let tries = 0; ; tries++) {
    const now = await fresh();
    // a live record changed since the list was read, or one the list saw deleted that is back now: the person looks again
    if (now && (c.seen === null ? c.gone : c.seen && now.updatedAt && now.updatedAt > c.seen)) throw new Error("changed_again: it changed again since you looked");
    // and one the list saw live that is deleted now: putting it back would undo that delete without a word
    if (!now && !c.gone) throw new Error("changed_again: it was deleted since you looked");
    try {
      if (c.op === "created" || c.recreated) { if (!now) return; await vaults.remove(v.key, c.id, now.updatedAt); return; }
      if (c.before === null) return;
      await vaults.restore(v.key, c.id, c.before, now ? now.updatedAt ?? undefined : undefined);
      return;
    } catch (e) { if (tries > 0 || !/^conflict|failed: conflict|\bconflict:/.test(said(e)) || /path_taken/.test(said(e))) throw e; }
  }
}

/** What changed in a vault, newest first, by whom: each writer's run of changes together, each change opening to its
 *  before and after, and Put it back for one or for a whole run. */
function ChangesScreen({ v, open }: { v: Held; open: (id: string) => void }) {
  const [days, setDays] = useState(7);
  const [page, setPage] = useState<{ changes: Change[]; deletes: "shown" | "hidden"; more: boolean } | null>(null);
  const [offset, setOffset] = useState(0);
  const [failed, setFailed] = useState<unknown>(null);
  const [sides, setSides] = useState<Record<string, Sides>>({});
  const [opened, setOpened] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [sure, setSure] = useState<string | null>(null);
  // the changes this device put back (a record's history can't always say which version a put back went to)
  const [puts, setPuts] = useSaved<string[]>(`puts:${v.key}`, []);
  const put = (keys: string[]) => setPuts((p: string[]) => [...keys, ...p.filter((k) => !keys.includes(k))].slice(0, 500));
  const seq = useRef(0);
  const shownRef = useRef(false);
  // one read at a time: a read asked for while one runs is made once, after it
  const flight = useRef<{ running: boolean; again: number | null }>({ running: false, again: null });
  const since = (d: number) => new Date(Date.now() - d * 864e5).toISOString().replace(/\.\d+Z$/, ".000Z");
  const load = async (d = days): Promise<void> => {
    if (flight.current.running) { flight.current.again = d; return; }
    flight.current.running = true;
    const n = ++seq.current;
    try {
      const x: { changes: Change[]; deletes: "shown" | "hidden"; more: boolean } = await vaults.changes(v.key, since(d));
      if (n === seq.current) {
        // older pages already read stay; what is "now" in a change read before is read again
        setPage((p) => (p && d === days ? { ...x, more: x.more || p.more, changes: [...x.changes, ...p.changes.filter((c) => !x.changes.some((y) => y.key === c.key) && !x.changes.some((y) => y.id === c.id))].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)) } : x));
        // a change's two sides stay read while the record is as the list saw it (a side that is "now" changes with it)
        setSides((s) => Object.fromEntries(Object.entries(s).filter(([k]) => x.changes.some((c) => sideKey(c) === k))));
        setFailed(null); shownRef.current = true;
      }
    } catch (e) {
      // a read again that fails keeps what shows, and says so
      if (n === seq.current) { if (shownRef.current) toast(`Couldn't read the changes again: ${said(e)}`, { error: true }); else setFailed(e); }
    } finally {
      flight.current.running = false;
      const again = flight.current.again;
      flight.current.again = null;
      if (again !== null) void load(again);
    }
  };
  useEffect(() => { void load(); }, [v.key]);
  // an AI writing as you look: read again, once every eight seconds at most (a read costs up to 34 of the frame's 60
  // reads in ten seconds, charged before it starts)
  useEffect(() => {
    let soon: ReturnType<typeof setTimeout> | null = null;
    const stop = vaults.watch(v.key, null, () => { soon ??= setTimeout(() => { soon = null; void load(); }, 8000); });
    return () => { stop(); if (soon) clearTimeout(soon); };
  }, [v.key, days]);
  // what each change did, read a few at a time behind the list (each is two reads of the frame's budget)
  useEffect(() => {
    if (!page) return;
    let on = true;
    const want = page.changes.filter((c) => !sides[sideKey(c)] && !c.own && c.op !== "deleted").slice(0, 10);
    (async () => {
      for (const c of want) {
        if (!on) return;
        try { const d: Sides = await vaults.compare(v.key, c.id, c.before, c.after); if (on) setSides((s) => ({ ...s, [sideKey(c)]: d })); } catch { return; }
        await new Promise((r) => setTimeout(r, 500));
      }
    })();
    return () => { on = false; };
  }, [page]);
  const older = () => {
    if (!page) return;
    if (page.more) {
      const n = seq.current, at = offset + 20;
      vaults.changes(v.key, since(days), at).then((x: { changes: Change[]; more: boolean }) => { if (n !== seq.current) return; setOffset(at); setPage((p) => p && { ...p, more: x.more, changes: [...p.changes, ...x.changes.filter((c) => !p.changes.some((y) => y.key === c.key))].sort((a, b) => (a.at < b.at ? 1 : -1)) }); }, (e: unknown) => toast(`Older changes couldn't be read: ${said(e)}`, { error: true }));
    } else { const d = days < 30 ? 30 : 180; setDays(d); setOffset(0); void load(d); }
  };
  const canWrite = mayChange(v);
  // two writers shown alike, numbered over all that shows (pages merged by Older changes too)
  const all = useMemo(() => numberedWho(page?.changes ?? []), [page]);
  // each writer's changes in a row, under the day the newest of them was made: by which writer it was, not its name, so
  // putting back one writer's run never takes another's (two apps of one name stay two runs)
  const runs: { key: string; day: string; who: string; from: string; mine: boolean; changes: Change[] }[] = [];
  for (const c of all) {
    const last = runs[runs.length - 1];
    const day = when.day(c.at), from = c.from ?? c.who;
    if (last && last.from === from && last.day === day) last.changes.push(c);
    else runs.push({ key: c.key, day, who: c.who, from, mine: c.mine, changes: [c] });
  }
  /** A run put back: each record to how it was before the run's first change to it. */
  const putRun = async (run: (typeof runs)[number]) => {
    const { plan } = planOf(run.changes, all, puts);
    const outside = plan.flatMap((c) => all.filter((x) => x.id === c.id && x.at > c.at && !run.changes.includes(x)));
    if (outside.length && sure !== run.key) { setSure(run.key); return; }
    setBusy(run.key); setSure(null);
    let ok = 0;
    const missed: string[] = [];
    const done: string[] = [];
    for (const c of plan) {
      try { await putBack(v, c); ok++; done.push(...run.changes.filter((x) => x.id === c.id).map((x) => x.key)); }
      catch (e) { missed.push(`${c.title}: ${/changed_again/.test(said(e)) ? "it changed again since you looked" : said(e).replace(/^\w+: /, "")}`); }
    }
    put(done);
    setBusy(null);
    toast(missed.length ? `Put back ${ok} of ${plan.length}. Not put back: ${missed.join("; ")}` : ok === 1 ? `${plan[0].title} is back as it was.` : `${ok} records are back as they were.`, { error: missed.length > 0 });
    await load();
  };
  const openC = all.find((c) => c.key === opened) ?? null;
  return (
    <Page title="Changes" kicker={`${v.name} · ${days === 7 ? "the last 7 days" : `the last ${days} days`}`} wide className="vlt" onRefresh={() => load()}>
      <style>{CSS}</style>
      {page?.deletes === "hidden" && <p className="lede">Deleted records aren't listed: this vault's hub shows them only to its admin.</p>}
      <div className={`cols${openC ? " peek" : ""}`}>
        <section>
          {failed ? <ReadProblem error={failed} v={v} onRetry={() => load()}>{`What changed in ${v.name} couldn't be read`}</ReadProblem>
            : !page ? <Loading />
            : !all.length ? <Empty>Nothing changed in {v.name} in the last {days} days.</Empty>
            : runs.map((run, i) => {
                const { plan: left, notes } = planOf(run.changes, all, puts);
                const outside = sure === run.key;
                // why the button's number is less than the run's changes (not while it asks "Put back anyway")
                const covers = canWrite && left.length > 0 && notes.length > 0 && !outside
                  ? `${left.length === 1 ? "Put it back covers 1" : `Put all ${left.length} back covers ${left.length}`} of these ${run.changes.length} changes. Not counted: ${notes.join(", ")}.` : "";
                return <div key={run.key}>
                  {(i === 0 || runs[i - 1].day !== run.day) && <p className="sect">{run.day}</p>}
                  <div className="run">
                    <span className="who">{run.who}</span>
                    <span className="when">{run.changes.length} {run.changes.length === 1 ? "change" : "changes"} · {when.time(run.changes[run.changes.length - 1].at)}{when.time(run.changes[0].at) !== when.time(run.changes[run.changes.length - 1].at) ? `–${when.time(run.changes[0].at)}` : ""}</span>
                    {canWrite && left.length > 0 && <Button small busy={busy === run.key} aria-label={`${outside ? "Put back anyway" : left.length === 1 ? "Put it back" : `Put all ${left.length} back`}, by ${run.who}`} onClick={() => void putRun(run)}>{outside ? "Put back anyway" : left.length === 1 ? "Put it back" : `Put all ${left.length} back`}</Button>}
                    {canWrite && !left.length && run.changes.some((c) => putBackOf(c, all, puts)) && <span className="done">put back</span>}
                  </div>
                  {(covers || run.changes[0].unnamed) && <p className="lede">
                    {covers}{covers && run.changes[0].unnamed ? " " : ""}
                    {run.changes[0].unnamed ? "The hub doesn't say which app this was. Name an app's key when you make it, and its changes show here under that name." : ""}</p>}
                  {outside && <p className="warn">Some of these records changed again after. Putting them back undoes that too.</p>}
                  <div className="chg"><List label={`${run.who}, ${run.day}`} hideLabel rows={run.changes.map((c) => {
                    const b = putBackOf(c, all, puts);
                    return { key: c.key, title: c.title, current: c.key === opened, label: `${opWord(c)} ${c.title}: see what changed`,
                      meta: [opWord(c).toLowerCase(), summaryOf(c, sides[sideKey(c)]), b ? "put back since" : "", c.own ? "the app's own" : ""].filter(Boolean).join(" · "),
                      aside: when.time(c.at), onPress: () => setOpened(c.key === opened ? null : c.key) };
                  })} /></div>
                </div>;
              })}
          {page && (page.more || days < 180) && <Button small kind="quiet" onClick={older}>Older changes</Button>}
        </section>
        {openC && <aside className="side">
          <Button kind="quiet" onClick={() => setOpened(null)}>← Close</Button>
          <h2 className="pa-title">{openC.title}</h2>
          <ChangeView key={openC.key} v={v} c={openC} all={all} canWrite={canWrite} sides={sides[sideKey(openC)]} puts={puts} put={put} done={() => { setOpened(null); void load(); }} />
          {!openC.gone && <Button small kind="quiet" onClick={() => open(openC.id)}>Open the record</Button>}
        </aside>}
      </div>
    </Page>
  );
}

// ── Templates and packs (T-476, docs/PACKS.md) ──
// A template is a record of type `template` at Templates/<type>/<name>: `for` the type it starts, `default` for the one
// New uses. A pack adds types, their templates and saved views with one tap; what it made is kept in the vault, so
// adding it again changes nothing.

/** The template New uses for a type: its default, else its first; null when it has none (or no template type yet). */
async function templateFor(vault: string, type: string): Promise<Rec | null> {
  try {
    const t: { records: Rec[] } = await vaults.query(vault, { type: "template", where: [{ field: "for", op: "eq", value: type }], limit: 20 });
    return t.records.find((x) => x.fields.default === true) ?? t.records[0] ?? null;
  } catch { return null; }
}

/** A record's headings, each with a blank line under it: what stays of it as a template. No headings: all of it. */
const headingsOf = (body: string) => {
  // a `#` line inside a fenced block is code, not a heading
  let fenced = false;
  const hs = body.split("\n").filter((l) => { if (/^\s*(```|~~~)/.test(l)) { fenced = !fenced; return false; } return !fenced && /^#{1,6}\s+\S/.test(l); });
  return hs.length ? `${hs.join("\n\n")}\n` : body;
};

/** Make a record a template for its type: its headings, at Templates/<type>/<its name>; the default if it is the first. */
async function makeTemplate(v: Held, r: Rec): Promise<Rec | null> {
  const type = r.types.find((t) => t !== "template");
  if (!type) return null;
  try {
    const first = !(await templateFor(v.key, type));
    const full: Rec = r.body === undefined ? await vaults.get(v.key, r.id) : r;
    const x: Rec = await vaults.create(v.key, { path: `Templates/${clean(type) || "_"}/${clean(r.title) || type}`, body: headingsOf(full.body ?? ""), types: ["template"], fields: { for: type, default: first } });
    toast(first ? `Made a template. A new ${label(type)} starts from it.` : `Made a template for ${label(type)}.`);
    return x;
  } catch (e) {
    // a create at a taken path comes back as a conflict
    toast(/conflict|exists|taken/.test(said(e)) ? `There is already a template called ${clean(r.title) || type}: rename one of them first.` : `The template wasn't made: ${said(e)}`, { error: true });
    return null;
  }
}

type Starter = { id: string; name: string; summary: string; version: number; source: string; types: Record<string, string[]>; records: string[] };
type Installed = { id: string; name: string; version: number; source: string; appliedAt: string | null; appliedBy: string | null; skipped: string[]; newer: number | null };
type Applied = { added: string[]; kept: string[]; notes: string[]; changed: boolean };
/** Who added it, in a person's words where the stamp says (an AI's sign-in, the app); a key's own name otherwise. */
const byWhom = (via: string | null) => (via === "mcp" ? "by an AI" : via === "api" ? "in Parachute" : via?.startsWith("key:") && via.length < 30 ? `with the key ${via.slice(4)}` : "");

type Brought = { picked: boolean; name?: string; found?: { pages: number; tables: number; rows: number; files?: number }; under?: string; made?: number; attached?: number; types?: string[]; notes?: string[]; left?: string[]; changed?: boolean };
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** Import from Notion: the app's own picker for the export (a .zip), then what came in, and where to see it. The same
 *  export again changes nothing (it is a pack, with a receipt: docs/PACKS.md). */
function FromNotion({ v, openType, done, children }: { v: Held; openType: (t: string) => void; done?: () => void; children?: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [r, setR] = useState<Brought | null>(null);
  // the call goes in the tap itself: the app opens its picker only while you tap
  const go = async () => {
    setBusy(true);
    try {
      const x: Brought = await vaults.importNotion(v.key);
      if (!x.picked) return;
      setR(x);
      toast(x.changed ? "Your Notion workspace is in." : "That export is here already. Nothing changed.");
      done?.();
    } catch (e) { quiet(e, "The Notion export wasn't brought in"); } finally { setBusy(false); }
  };
  // (the files attached this time: an export already here attached nothing new, whatever it holds)
  const filesCount = r?.changed ? (r.attached ?? 0) : 0;
  return <>
    <div className="chips">{children}{children ? " " : ""}<Button small busy={busy} onClick={() => void go()}>{busy ? "Bringing it in…" : "Import from Notion"}</Button></div>
    {r?.found && <section aria-label="What came from Notion" className="stack">
      <p className="note-meta">{r.changed ? "From Notion" : "Already here from Notion"}: {count(r.found.tables, "table")} ({count(r.found.rows, "row")}){filesCount > 0 ? `, ${count(r.found.pages, "page")} and ${count(filesCount, "attachment")}` : ` and ${count(r.found.pages, "page")}`}, under {r.under ?? "Notion/"}.{r.changed ? "" : " Nothing changed."}</p>
      {(r.types ?? []).length > 0 && <div className="chips">{r.types!.map((t) => <Button key={t} small kind="quiet" onClick={() => openType(t)}>{label(t)}</Button>)}</div>}
      {(r.notes ?? []).slice(0, 5).map((n, i) => <p key={`${i}${n}`} className="note-meta">{n}</p>)}
      {(r.notes ?? []).length > 5 && <p className="note-meta">And {r.notes!.length - 5} more like these.</p>}
      {/* (each file left has its note above: listed by name too when the notes run past five) */}
      {(r.left ?? []).length > 0 && (r.notes ?? []).length > 5 && <p className="note-meta">{count(r.left!.length, "file")} skipped: {r.left!.slice(0, 3).map((f) => f.split("/").pop()).join(", ")}{r.left!.length > 3 ? "…" : ""}.</p>}
    </section>}
  </>;
}

/** The packs a vault has (Installed packs), and Parachute's own to add with one tap. */
function Packs({ v, openType }: { v: Held; openType: (t: string) => void }) {
  const [p, setP] = useState<{ starters: Starter[]; installed: Installed[]; older?: boolean } | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<(Applied & { name: string; types: string[] }) | null>(null);
  const load = () => vaults.packs(v.key).then((x: typeof p) => { setP(x); setFailed(null); }, setFailed);
  useEffect(() => { void load(); }, [v.key]);
  const canWrite = mayChange(v);
  const add = async (s: Starter) => {
    setBusy(s.id);
    try {
      const x: Applied = await vaults.addPack(v.key, s.id);
      setDone({ ...x, name: s.name, types: Object.keys(s.types) });
      toast(x.changed ? `Added ${s.name}.` : `${s.name} is already here. Nothing changed.`);
      await load();
    } catch (e) { quiet(e, `${s.name} wasn't added`); } finally { setBusy(null); }
  };
  const has = new Set((p?.installed ?? []).map((i) => i.id));
  return (
    <Page title="Packs" kicker={v.name} className="vlt" onRefresh={load}>
      <style>{CSS}</style>
      {failed ? <Problem error={failed} onRetry={load}>The packs in {v.name} couldn't be read</Problem> : !p ? <Loading /> : <>
        {p.older && <Empty>Packs need types, which come with a newer Parachute server (0.9). This vault's server is older.</Empty>}
        {done && <section aria-label={`What ${done.name} did`}>
          <p className="sect">{done.name}</p>
          {done.added.length > 0 && <p className="note-meta">Added {done.added.length === 1 ? done.added[0] : `${done.added.slice(0, -1).join(", ")} and ${done.added[done.added.length - 1]}`}.</p>}
          {!done.changed && <p className="note-meta">Everything in it was here already. Nothing changed.</p>}
          {done.notes.map((n) => <p key={n} className="note-meta">{n}</p>)}
          <div className="chips">{done.types.filter((t) => t !== "template").map((t) => <Button key={t} small kind="quiet" onClick={() => openType(t)}>{label(t)}</Button>)}</div>
        </section>}
        {p.installed.length > 0
          ? <List label="Installed packs" rows={p.installed.map((i) => ({ key: i.id, title: i.name, meta: [i.version ? `version ${i.version}` : "not finished: adding it stopped partway", i.appliedAt ? `added ${when.date(i.appliedAt)}` : "", byWhom(i.appliedBy)].filter(Boolean).join(" · "),
            aside: i.newer && canWrite ? <Button small onClick={() => { const s = p.starters.find((x) => x.id === i.id); if (s) void add(s); }} busy={busy === i.id}>{i.version ? `Update to ${i.newer}` : "Finish adding"}</Button> : i.newer ? (i.version ? `version ${i.newer} is out` : "not finished") : i.version ? "up to date" : "not finished: bring it in again" }))} />
          : !p.older && <p className="note-meta">No packs in {v.name} yet.</p>}
        {!p.older && p.starters.some((s) => !has.has(s.id)) && <p className="sect">Add a pack</p>}
        {!p.older && p.starters.filter((s) => !has.has(s.id)).map((s) => (
          <section key={s.id} aria-label={s.name}>
            <h2 className="pa-title">{s.name}</h2>
            <p>{s.summary}</p>
            <p className="note-meta">Types: {Object.entries(s.types).map(([t, f]) => `${label(t)} (${f.map(label).join(", ")})`).join("; ")}.</p>
            {s.records.length > 0 && <p className="note-meta">Records: {s.records.join(", ")}.</p>}
            <p className="note-meta">A type you already have keeps its fields, and a record of yours stays as it is.</p>
            {canWrite ? <Button kind="primary" busy={busy === s.id} onClick={() => void add(s)}>{busy === s.id ? "Adding…" : `Add ${s.name}`}</Button>
              : <p className="note-meta">Parachute only reads {v.name}, so it can't add a pack here.</p>}
          </section>))}
      </>}
    </Page>
  );
}
