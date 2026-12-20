// What a TSX/JSX applet imports (imports.ts), found and checked (docs/design/EMBED.md, "How an import runs"):
// `component:<id>` is a component in the applet's own vault, or a pointer in the home vault to one (by its id). From the
// person's own vaults, the applet's own, or someone else's they trust; two levels at most (a component may import
// components, which may not: IMPORT_DEPTH), never round in a cycle; two pointers with one id refuse it. Each comes back with its code and hash, for the applet's composite hash.
import type { Note } from "@openparachute/surface-client";
import { codeHash } from "./code";
import { COMPONENT_TAG, componentNewer, parseComponent } from "./component";
import { fileModule, fileName, filesFolder, filesOf, importsOf, MAX_FILES, MAX_IMPORTS, plainFile, plainImportId } from "./imports";
import { readPointers } from "./pointers";
import { fullComponent, refreshComponents } from "./useComponents";
import { clientFor, keptClientFor } from "../vault/client";
import { MAX_CODE_CHARS } from "../vault/limited";
import { originOf, listVaults, type VaultRecord } from "../vault/store";
import { whoseOf } from "../vault/whose";
import { marked } from "../vault/builtins";

export type Imported = { id: string; name: string; vault: string; host: string; own: boolean; whose: "mine" | "theirs" | "trusted"; kind: "tsx" | "jsx"; source: string; hash: string;
  /** a component's record (its id): a kept read of it coming back changed tells an embed to look again
   *  (views/Embeds.tsx); a component of someone else's vault read in full isn't kept, so its listing tells instead */
  record?: string;
  /** a file of its own (`./shelf`): when it was last written, to say which changed on the card */
  changedAt?: string | null };
/** `newer`: what it imports was made for a newer app (level.ts): the applet says "Update Parachute to open …". */
/** `unreachable`: a list it needed (the vault's components, the pointers) wasn't read, so "not there" may only be "not read". */
export type ImportsRead = { ok: true; imports: Imported[] } | { ok: false; error: string; newer?: true; unreachable?: true };
const hostOf = (issuer: string) => { try { return new URL(issuer).host; } catch { return issuer; } };

/** An applet's own files (imports.ts), read from its folder in its own vault: each `./name` it, or one of its files,
 *  imports. A TSX or JSX file runs as written; a CSS file runs as a module that adds its sheet. Each goes in the import
 *  table under the name it is imported by, so the loader, the applet's hash and its card take them as they take a
 *  component: a change to any file is a change to the applet, and asks again. */
/** How many records a folder is read for: its files are 24 at most, and a page this full means more is in there. */
export const FOLDER_READ = 200;
export async function readFiles(rec: VaultRecord, source: string, path: string, list: (folder: string) => Promise<{ path?: string | null; extension?: string | null; content?: string | null; tags?: readonly string[] | null; updatedAt?: string | null }[]> = (folder) => keptClientFor(rec).queryNotes({ pathPrefix: folder, limit: FOLDER_READ, includeContent: true }),
  /** whose the files are: the vault's, unless they come from somewhere else (Parachute's own, parachuteSource.ts) */
  whose: Imported["whose"] = whoseOf(rec)): Promise<ImportsRead> {
  const first = filesOf(source);
  if (!first.length) return { ok: true, imports: [] };
  const folder = filesFolder(path);
  const rows = await list(folder);
  if (rows.length >= FOLDER_READ) return { ok: false, error: `its folder ${folder} holds too many records to read its files from (keep only its files there)` };
  // a file by its name: a record directly in the folder, as written (the hub matches a folder whatever its case), not
  // deeper, and no applet or component of its own (a record tagged so is that, not a file)
  const byName = new Map(rows.filter((r) => { const p = String(r.path ?? ""); return p.startsWith(folder) && !p.slice(folder.length).includes("/")
    && !(r.tags ?? []).some((t) => t === "applet" || t === "component" || t.startsWith("applet/") || t.startsWith("component/")); })
    .map((r) => [String(r.path ?? "").slice(folder.length).replace(/\.(tsx|jsx|css)$/i, ""), r]));
  const out: Imported[] = [], seen = new Set<string>(), queue = [...first];
  while (queue.length) {
    const spec = queue.shift()!;
    if (seen.has(spec)) continue;
    seen.add(spec);
    if (!plainFile(spec)) return { ok: false, error: `it imports «${spec.slice(0, 40)}»: a file of its own is ./name or ./name.css, in its own folder` };
    if (seen.size > MAX_FILES) return { ok: false, error: `it has more than ${MAX_FILES} files` };
    const css = spec.endsWith(".css"), name = fileName(spec);
    const n = byName.get(name);
    if (!n) return { ok: false, error: `it imports «${spec}», and there is no ${folder}${name} in ${rec.vault}` };
    const body = n.content ?? "";
    if (whose !== "mine" && body.length > MAX_CODE_CHARS) return { ok: false, error: `«${spec}» is bigger than a file from someone else's vault may be` };
    const ext = String(n.extension ?? "md").replace(/^\./, "").toLowerCase();
    if (css ? ext !== "css" : ext !== "tsx" && ext !== "jsx") return { ok: false, error: `${folder}${name} isn't ${css ? "CSS (extension css)" : "TSX or JSX"}` };
    if (!css) {
      if (importsOf(body).length) return { ok: false, error: `«${spec}» imports a component: only the applet's main record may` };
      queue.push(...filesOf(body));
    }
    const code = fileModule(css, body);
    out.push({ id: spec, name, vault: rec.vault, host: hostOf(rec.issuer), own: true, whose, kind: css ? "tsx" : (ext as "tsx" | "jsx"), source: code, hash: await codeHash(css ? "tsx" : (ext as "tsx" | "jsx"), code), changedAt: n.updatedAt ?? null });
  }
  return { ok: true, imports: out };
}

export async function readImports(rec: VaultRecord, source: string, path?: string, opts?: { fresh?: boolean }): Promise<ImportsRead> {
  const fresh = !!opts?.fresh;
  const list = fresh ? (folder: string) => clientFor(rec).queryNotes({ pathPrefix: folder, limit: FOLDER_READ, includeContent: true }) : undefined;
  const [parts, files] = await Promise.all([readComponentImports(rec, source, fresh), path ? readFiles(rec, source, path, list) : Promise.resolve({ ok: true as const, imports: [] })]);
  if (!parts.ok) return parts;
  if (!files.ok) return files;
  return { ok: true, imports: [...parts.imports, ...files.imports] };
}

/** How deep component imports go: an applet imports a component, which may import components itself, which may not. */
export const IMPORT_DEPTH = 2;

/** The components an applet imports, and what they import in turn, one more level (IMPORT_DEPTH): a component's own
 *  imports are found where it lives (its vault's components, else a pointer in the home vault). All come back as one
 *  list, each once, so the frame's import table holds them all and the applet's composite hash covers every one: a
 *  change to a component it imports through another asks again. A cycle, a third level, or two different components
 *  under one id refuse the applet, saying which. */
async function readComponentImports(rec: VaultRecord, source: string, fresh = false): Promise<ImportsRead> {
  const out: Imported[] = [];
  const pointerList: PointerList = { list: null };
  const walk = async (from: VaultRecord, code: string, chain: string[]): Promise<{ ok: false; error: string; newer?: true; unreachable?: true } | null> => {
    const ids = importsOf(code);
    if (!ids.length) return null;
    const who = chain.length ? `«${chain[chain.length - 1]}»` : "it";
    if (ids.length > MAX_IMPORTS) return { ok: false, error: `${who} imports more than ${MAX_IMPORTS} components` };
    const bad = ids.find((id) => !plainImportId(id));
    if (bad !== undefined) return { ok: false, error: `${who} imports «${bad.slice(0, 40)}», which isn't a component's id` };
    for (const id of ids) {
      if (chain.includes(id)) return { ok: false, error: `${[...chain, id].map((x) => `«${x}»`).join(" imports ")}: an import can't come back round` };
      if (chain.length >= IMPORT_DEPTH) return { ok: false, error: `«${chain[chain.length - 1]}» imports components itself, and imports go ${IMPORT_DEPTH} levels deep at most (${[...chain, id].join(" › ")})` };
      const got = await readOne(rec, from, id, pointerList, who, fresh);
      if (!got.ok) return got;
      const had = out.find((i) => i.id === id);
      if (had && had.hash !== got.imported.hash) return { ok: false, error: `two different components are imported as «${id}» (from ${had.vault} and ${got.imported.vault}); keep one` };
      if (!had) out.push(got.imported);
      if (out.length > MAX_IMPORTS) return { ok: false, error: `it imports more than ${MAX_IMPORTS} components, counting what they import` };
      const deeper = await walk(got.rec, got.imported.source, [...chain, id]);
      if (deeper) return deeper;
    }
    return null;
  };
  const failed = await walk(rec, source, []);
  return failed ?? { ok: true, imports: out };
}

/** One component by its id, as `rec` (the vault of what imports it) finds it: its own, else a pointer in the home vault.
 *  `own`: it is in the applet's vault (`host`). `who`: what imports it, as its refusal names it ("it", the applet; or
 *  «card», a component it imports). */
type PointerList = { list: Awaited<ReturnType<typeof readPointers>> | null; failed?: true };
async function readOne(host: VaultRecord, rec: VaultRecord, id: string, pointerList: PointerList, who = "it", fresh = false): Promise<{ ok: true; imported: Imported; rec: VaultRecord } | { ok: false; error: string; newer?: true; unreachable?: true }> {
  const read = await refreshComponents(rec, fresh).catch(() => null);
  const own = read?.state === "ok" ? read : null;
  const listed = own?.entries.find((c) => c.component.id === id);
  // from a listing without code (the vault is someone else's): read that one in full
  const here = listed && !listed.hash ? await fullComponent(rec, listed.noteId).catch(() => null) : listed;
  if (listed && !here) return { ok: false, error: `«${id}» couldn't be read`, unreachable: true };
  if (here) {
    if (here.newer) return { ok: false, error: `«${here.component.name}», which it imports, was made for a newer Parachute: ${here.newer}`, newer: true };
    return { ok: true, rec, imported: { id, name: here.component.name, vault: rec.vault, host: hostOf(rec.issuer), own: rec.key === host.key, whose: whoseOf(rec), kind: here.kind, source: here.source, hash: here.hash, record: here.noteId } };
  }
  pointerList.list ??= await readPointers().catch(() => { pointerList.failed = true; return []; });
  const named = pointerList.list.filter((p) => p.pointer.kind === "component" && p.pointer.id === id);
  // past here, while a list wasn't read (this vault's components, which come before any pointer, or the pointers),
  // a refusal may only be not read: the component may be in the list unread
  const no = (error: string, more: { newer?: true; unreachable?: true } = {}) => ({ ok: false as const, error, ...more, ...(!own || pointerList.failed ? { unreachable: true as const } : {}) });
  if (!named.length) return no(`${who} imports «${id}», and there is no component by that id here or brought in`);
  if (named.length > 1) return no(`two pointers name «${id}»; keep one`);
  const p = named[0].pointer;
  const from = listVaults().find((v) => originOf(v.issuer) === p.hub && v.vault === p.vault);
  if (!from) return no(`${who} imports «${id}» from ${p.vault}, and this device doesn't read that vault yet (open it in Settings)`);
  const whose = whoseOf(from);
  if (whose === "theirs" && from.key !== rec.key) return no(`${who} imports «${id}» from ${p.vault}, which this device doesn't trust. Embed it instead, or trust ${p.vault} in Settings`);
  let n: Note | null;
  try { n = await (fresh ? clientFor(from) : keptClientFor(from)).getNote(p.record); } catch { return no(`${p.vault} can't be reached right now, so «${id}» can't be checked`, { unreachable: true }); }
  if (!n) return no(`«${id}» is gone from ${p.vault}`);
  const ext = String((n as { extension?: string }).extension ?? "md").replace(/^\./, "").toLowerCase();
  const body = n.content ?? "";
  if (!marked(n, COMPONENT_TAG) || (ext !== "tsx" && ext !== "jsx")) return no(`«${id}» in ${p.vault} isn't a TSX or JSX component`);
  if (whose !== "mine" && body.length > MAX_CODE_CHARS) return no(`«${id}» is bigger than a component from someone else's vault may be`);
  const later = componentNewer(n.metadata);
  if (later) return no(`«${id}», which it imports, was made for a newer Parachute: ${later}`, { newer: true });
  const c = parseComponent(((n.metadata ?? {}) as Record<string, unknown>).component);
  if (!c.ok) return no(`«${id}»'s fields are invalid: ${c.error}`);
  return { ok: true, rec: from, imported: { id, name: c.component.name, vault: from.vault, host: hostOf(from.issuer), own: false, whose, kind: ext, source: body, hash: await codeHash(ext, body), record: p.record } };
}

/** The card's lines for what an applet imports: each one, and stressed when it comes from another vault. */
export const importLines = (imports: readonly Imported[]) => [
  // its own files are one quiet line, by name: they are its code, as its main record is
  ...(imports.some((i) => i.id.startsWith("./")) ? [{ text: `Has ${imports.filter((i) => i.id.startsWith("./")).length} files of its own in its folder: ${imports.filter((i) => i.id.startsWith("./")).map((i) => i.id.slice(2)).join(", ")}`, stress: false }] : []),
  ...componentLines(imports.filter((i) => !i.id.startsWith("./"))),
];
const componentLines = (imports: readonly Imported[]) => imports.map((i) => i.own
  ? { text: `Includes «${i.name}», a component from this vault: its code runs inside this applet`, stress: false }
  : { text: `Includes «${i.name}» from ${i.vault}${i.whose === "trusted" ? " (trusted)" : ""}: its code runs inside this applet and sees what it sees`, stress: true });

/** Its own files written after its main record was: their names and the newest time; null when none was. */
export function newestFile(imports: readonly Imported[], mainAt: string | null): { names: string[]; at: string } | null {
  const after = imports.filter((i) => i.id.startsWith("./") && i.changedAt && (!mainAt || i.changedAt > mainAt));
  if (!after.length) return null;
  return { names: after.map((i) => i.id.slice(2)), at: after.map((i) => i.changedAt!).sort().at(-1)! };
}
