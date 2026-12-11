// The kit's side of an applet run as a website (docs/WRITE-AN-APPLET.md "As a website"): what the sealed frame's kit
// (src/applet/kits/frameKit.ts) gives an applet, here on a VaultClient the visitor linked (LinkParachute.tsx). It is
// installed as `globalThis.parachute`, as the frame's is, so the kit's own parts (useSaved, Page, Note, links) run
// unchanged. The vault speaks record words, as in the frame: body and fields, includeBody and includeFields.
import type { VaultClient } from "@openparachute/surface-client";
import { cssOf, DEFAULT_THEME, tokensOf } from "../../../src/theme/theme.ts";
import { FONTS_CSS } from "../../../src/theme/fonts.ts";
import { attachedMedia, storagePath } from "../../../src/applet/files.ts";

export type AppletInfo = { id: string; name: string };
type Rec = Record<string, unknown>;

// the frame's record words (frameKit.ts IN/OUT), both ways, and on a link's ends
const IN: Record<string, string> = { body: "content", fields: "metadata", includeBody: "includeContent", includeFields: "includeMetadata" };
const OUT: Record<string, string> = { content: "body", metadata: "fields" };
const renamed = (o: unknown, map: Record<string, string>): Rec => {
  if (!o || typeof o !== "object") return o as Rec;
  const r: Rec = {};
  for (const [k, v] of Object.entries(o as Rec)) r[map[k] ?? k] = v;
  return r;
};
export const toRecord = (n: unknown): Rec => {
  const r = renamed(n, OUT);
  if (r && Array.isArray(r.links)) r.links = r.links.map((l: Rec) => (l && typeof l === "object" ? { ...renamed(l, OUT), sourceNote: l.sourceNote ? renamed(l.sourceNote, OUT) : l.sourceNote, targetNote: l.targetNote ? renamed(l.targetNote, OUT) : l.targetNote } : l));
  return r;
};

/** query-records' `type` on the note door, which has no such word: folded into the tag filter as core folds it (its
 *  tag-kind.ts foldTypeFilter), a type's tag taking in its subtypes. Several types: any of them; a type and a tag: both. */
export function foldType(q: Rec): Rec {
  if (q.type === undefined || q.type === null) return q;
  const { type, ...rest } = q;
  const types = (Array.isArray(type) ? type : [type]).map(String);
  if (rest.tag === undefined) return { ...rest, tag: types, ...(types.length > 1 ? { tagMatch: "any" } : {}) };
  const tags = (Array.isArray(rest.tag) ? rest.tag : [rest.tag]).map(String);
  if (types.length > 1 || tags.length > 1) throw new TypeError("type with tag finds records carrying both: pass one type and one tag. For either-or, make two queries.");
  return { ...rest, tag: [...tags, ...types], tagMatch: "all" };
}

let client: VaultClient | null = null;
let applet: AppletInfo = { id: "applet", name: "Applet" };
/** Whose vault the saved state is of: the hub and vault linked, so relinking elsewhere starts afresh. */
let linkedTo = "";
const need = () => {
  if (!client) throw Object.assign(new Error("No Parachute is linked yet."), { status: 401 });
  return client;
};

/** The vault the applet reads and writes, as `import { vault } from "parachute"` gives it. */
export const vault = {
  queryRecords: async (q: Rec = {}) => { const rows = await need().queryNotes(foldType(renamed(q, IN)) as never); return Array.isArray(rows) ? rows.map(toRecord) : rows; },
  getRecord: async (id: string, o?: { includeLinks?: boolean }) => { try { const n = await need().getNote(id, o?.includeLinks ? { includeLinks: true } : {}); return n ? toRecord(n) : null; } catch (e) { if ((e as { status?: number })?.status === 404) return null; throw e; } },
  createRecord: async (r: Rec) => toRecord(await need().createNote(renamed(r, IN) as never)),
  createRecords: async (recs: Rec[]) => {
    const rows = await need().createNotes(recs.map((r) => renamed(r, IN)) as never);
    return Array.isArray(rows) ? rows.map(toRecord) : rows;
  },
  updateRecord: async (id: string, c: Rec) => toRecord(await need().updateNote(id, renamed(c, IN) as never)),
  // one by one: core has no batch PATCH, and here there is no shell to judge them all first (a conflict partway leaves
  // the earlier ones saved, as in the frame)
  updateRecords: async (changes: Rec[]) => {
    const c = need();
    const out: Rec[] = [];
    for (const ch of changes) {
      const { id, ...rest } = ch;
      out.push(toRecord(await c.updateNote(String(id), renamed(rest, IN) as never)));
    }
    return out;
  },
  listTags: async () => need().listTags(),
  queryNotes: (q: Rec = {}) => need().queryNotes(q as never),
  getNote: (id: string, o?: { includeLinks?: boolean; includeAttachments?: boolean }) => need().getNote(id, o),
  createNote: (p: Rec) => need().createNote(p as never),
  updateNote: (id: string, p: Rec) => need().updateNote(id, p as never),
  // a picture or a short sound attached to the record (the Note asks for pictures by itself, given the record's id):
  // the frame's one rule, a file the hub lists as the record's own (docs/design/PICTURES.md)
  file: async (id: string, src: string) => {
    const want = storagePath(src);
    if (!want) throw new Error("only a picture or a sound attached to the record");
    const c = need();
    const got = await attachedMedia(want, await c.listAttachments(id), (p) => c.fetchAttachmentBlob(`/api/storage/${p.split("/").map(encodeURIComponent).join("/")}`), (e) => e as never);
    return new Blob([got.bytes], { type: got.type });
  },
  // the records under a folder as they are, then as they change (the vault's live query, straight from the visitor's
  // browser): the frame's vault.watch. After a reconnect, what changed meanwhile, removes too. onError: only when it
  // can't open at all (a dropped connection is tried again by itself)
  watch: (pathPrefix: string, cb: (e: { upsert: Rec } | { remove: string }) => void, onError?: (e: unknown) => void) => {
    const shown = new Set<string>();
    try {
      return need().subscribe({ pathPrefix, includeContent: false }, {
        onSnapshot: (notes: unknown) => {
          const now = (Array.isArray(notes) ? notes : []) as { id: string }[];
          const ids = new Set(now.map((n) => n.id));
          for (const gone of [...shown].filter((x) => !ids.has(x))) { shown.delete(gone); cb({ remove: gone }); }
          for (const n of now) { shown.add(n.id); cb({ upsert: toRecord(n as never) }); }
        },
        onUpsert: (n: unknown) => { shown.add((n as { id: string }).id); cb({ upsert: toRecord(n as never) }); },
        onRemove: (id: string) => { shown.delete(id); cb({ remove: id }); },
      });
    } catch (e) { onError?.(e); return () => {}; }
  },
};

/** Jobs (docs/design/JOBS.md), as the frame's kit has them; a website names no folders on a card, so a job goes in
 *  `folder` or `Jobs/<the applet's name>/`. */
const two = (n: number) => String(n).padStart(2, "0");
const plainName = (s: string) => s.replace(/[/\u0000-\u001f]/g, " ").trim().slice(0, 80);
export const jobs = {
  leave: async (o: { kind: string; target?: string; input?: string; name?: string; do?: string; folder?: string }) => {
    if (typeof o?.kind !== "string" || !/^[a-z][a-z0-9-]{0,62}$/.test(o.kind)) throw new TypeError("a job needs a kind, like word-sound");
    if (o.input !== undefined && typeof o.input !== "string") throw new TypeError("a job's input is text");
    const t = new Date();
    const stamp = `${t.getFullYear()}-${two(t.getMonth() + 1)}-${two(t.getDate())} ${two(t.getHours())}.${two(t.getMinutes())}.${two(t.getSeconds())}`;
    const fields: Rec = { kind: o.kind, status: "waiting", ...(o.target ? { target: o.target } : {}), ...(o.input !== undefined ? { input: o.input } : {}), ...(o.do ? { do: o.do } : {}) };
    return vault.createRecord({ path: `${o.folder ?? `Jobs/${plainName(applet.name) || "Applet"}/`}${stamp} ${plainName(o.name || o.kind) || o.kind}`, body: "", types: ["job"], fields });
  },
  watch: (job: { id: string; path: string }, cb: (j: Rec | null) => void, onError?: (e: unknown) => void) => {
    if (!job || typeof job.id !== "string" || typeof job.path !== "string") throw new TypeError("watch takes a job record");
    return vault.watch(job.path.slice(0, job.path.lastIndexOf("/") + 1), (e) => {
      if ("upsert" in e && (e.upsert as { id?: string }).id === job.id) cb(e.upsert);
      else if ("remove" in e && e.remove === job.id) cb(null);
    }, onError);
  },
};

/** What it saved (useSaved), kept in this browser, under the applet's id and the vault linked. */
const savedPrefix = () => `parachute.applet.${applet.id}.`;
const savedKey = (k: string) => `${savedPrefix()}${linkedTo}.${k}`;
export const saved = {
  get: (k: string): unknown => { try { const v = localStorage.getItem(savedKey(k)); return v === null ? null : JSON.parse(v); } catch { return null; } },
  set: (k: string, v: unknown) => { try { if (v === null || v === undefined) localStorage.removeItem(savedKey(k)); else localStorage.setItem(savedKey(k), JSON.stringify(v)); } catch { /* full or off: kept for this visit only */ } },
  all: (): Record<string, unknown> => Object.fromEntries(Object.keys(localStorage).filter((k) => k.startsWith(`${savedPrefix()}${linkedTo}.`)).map((k) => [k.slice(`${savedPrefix()}${linkedTo}.`.length), saved.get(k.slice(`${savedPrefix()}${linkedTo}.`.length))])),
  flush: () => Promise.resolve(null),
};
/** Forget everything this applet saved in this browser (Unlink). */
export function forgetSaved() {
  try { for (const k of Object.keys(localStorage)) if (k.startsWith(savedPrefix())) localStorage.removeItem(k); } catch { /* nothing kept */ }
}

// the theme's tokens for the system's light or dark, made once each (useTheme reads them as a store: the same object
// until the scheme changes), and told to whoever listens when it does
const dark = () => typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches;
const made: { light?: Record<string, string>; dark?: Record<string, string> } = {};
const tokens = (): Record<string, string> => {
  const d = dark();
  return (made[d ? "dark" : "light"] ??= tokensOf(DEFAULT_THEME, d) as unknown as Record<string, string>);
};
const themeCbs = new Set<(t: Record<string, string>) => void>();
const paint = () => {
  if (typeof document === "undefined") return;
  let el = document.getElementById("parachute-theme");
  if (!el) { el = document.createElement("style"); el.id = "parachute-theme"; document.head.appendChild(el); }
  // the app's own faces (data: URLs, nothing fetched), then the theme's variables that name them
  el.textContent = FONTS_CSS + cssOf(tokens() as never);
};
if (typeof matchMedia === "function") matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", () => { paint(); for (const cb of themeCbs) cb(tokens()); });
export const theme = {
  now: tokens,
  get: async () => tokens(),
  on: (cb: (t: Record<string, string>) => void) => { themeCbs.add(cb); return () => { themeCbs.delete(cb); }; },
};
// a link out opens in a new tab; a note link has no app to open in here, so it reads as nothing to follow
export const app = {
  openLink: async (url: string) => { window.open(url, "_blank", "noopener"); return true; },
  follow: async () => false,
  links: async (ls: string[]) => ls.map(() => null),
  address: async () => null,
};

/** The kit object the frame would give, for the parts that read it (screen.tsx, parts.tsx, links.tsx, useTheme.ts). */
const kit = {
  vault,
  saved,
  theme,
  app,
  onFresh: () => () => {},
  onShown: () => () => {},
  onQueued: () => () => {},
};

/** Put the theme's look on the page (its CSS variables) and the kit where the parts read it. */
export function installWebKit(info: AppletInfo) {
  applet = info;
  (globalThis as unknown as { parachute?: unknown }).parachute = kit;
  paint();
}

/** The VaultClient the visitor linked (or null when they unlink), and whose vault it is (hub and vault). */
export function linkClient(c: VaultClient | null, to = "") { client = c; linkedTo = to; }

// ── the lifecycle a frame has, as a website has it: always shown, started at once, nothing handed to it ──
export const ready = () => Promise.resolve({ applet, access: [] as { path: string; verbs: string[] }[], services: [] as unknown[], shown: true });
export const shown = () => true;
export const onShown = (_cb: (on: boolean) => void) => () => {};
export const onFresh = (_cb: () => void) => () => {};
// a website keeps no writes for later: it writes to the linked vault at once (vault.createRecord), so nothing is queued
export const onQueued = (_cb: (items: unknown[]) => void) => () => {};
export const onOpen = (_cb: (o: { note: { id: string; path: string }; screen: string }) => void) => () => {};
export const onLaunch = (_cb: (l: unknown) => void) => () => {};
export const launch = () => null;
// the browser's own Back leaves a website; an applet's own screens close with their own ←
export const onBack = (_cb: () => void, _label?: string) => () => {};
// what a website has nothing to give for: props (an embed's), and what is the app's (every vault, servers, Techne, the
// device's storage and microphone, the bar's counts). Undefined, as an older app's missing call is, so an applet can
// fall back (typeof vaults === "undefined")
export const props = () => ({});
export const onProps = (_cb: (p: Record<string, unknown>) => void) => () => {};
export const vaults = undefined;
export const services = undefined;
// Techne as the person (docs/design/TECHNE.md) is the app's: a website signs in to Techne itself, with techne-sdk
export const techne = undefined;
export const storage = undefined;
export const voice = undefined;
export const signal = undefined;
