// What a TSX/JSX applet imports (imports.ts), found and checked (docs/design/EMBED.md, "How an import runs"):
// `component:<id>` is a component in the applet's own vault, or a pointer in the home vault to one (by its id). From the
// person's own vaults, the applet's own, or someone else's they trust; one level only (a component that imports is
// refused); two pointers with one id refuse it. Each comes back with its code and hash, for the applet's composite hash.
import type { Note } from "@openparachute/surface-client";
import { codeHash } from "./code";
import { COMPONENT_TAG, componentNewer, parseComponent } from "./component";
import { fileModule, fileName, filesFolder, filesOf, importsOf, MAX_FILES, MAX_IMPORTS, plainFile, plainImportId } from "./imports";
import { readPointers } from "./pointers";
import { fullComponent, refreshComponents } from "./useComponents";
import { keptClientFor } from "../vault/client";
import { MAX_CODE_CHARS } from "../vault/limited";
import { originOf, listVaults, type VaultRecord } from "../vault/store";
import { whoseOf } from "../vault/whose";
import { marked } from "../vault/builtins";

export type Imported = { id: string; name: string; vault: string; host: string; own: boolean; whose: "mine" | "theirs" | "trusted"; kind: "tsx" | "jsx"; source: string; hash: string;
  /** a file of its own (`./shelf`): when it was last written, to say which changed on the card */
  changedAt?: string | null };
/** `newer`: what it imports was made for a newer app (level.ts): the applet says "Update Parachute to open …". */
export type ImportsRead = { ok: true; imports: Imported[] } | { ok: false; error: string; newer?: true };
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

export async function readImports(rec: VaultRecord, source: string, path?: string): Promise<ImportsRead> {
  const [parts, files] = await Promise.all([readComponentImports(rec, source), path ? readFiles(rec, source, path) : Promise.resolve({ ok: true as const, imports: [] })]);
  if (!parts.ok) return parts;
  if (!files.ok) return files;
  return { ok: true, imports: [...parts.imports, ...files.imports] };
}

async function readComponentImports(rec: VaultRecord, source: string): Promise<ImportsRead> {
  const ids = importsOf(source);
  if (!ids.length) return { ok: true, imports: [] };
  if (ids.length > MAX_IMPORTS) return { ok: false, error: `it imports more than ${MAX_IMPORTS} components` };
  const bad = ids.find((id) => !plainImportId(id));
  if (bad !== undefined) return { ok: false, error: `it imports «${bad.slice(0, 40)}», which isn't a component's id` };
  const read = await refreshComponents(rec).catch(() => null);
  const own = read?.state === "ok" ? read : null;
  let pointers: Awaited<ReturnType<typeof readPointers>> | null = null;
  const out: Imported[] = [];
  for (const id of ids) {
    const listed = own?.entries.find((c) => c.component.id === id);
    // from a listing without code (the applet's vault is someone else's): read that one in full
    const here = listed && !listed.hash ? await fullComponent(rec, listed.noteId).catch(() => null) : listed;
    if (listed && !here) return { ok: false, error: `«${id}» couldn't be read` };
    if (here) {
      if (here.newer) return { ok: false, error: `«${here.component.name}», which it imports, was made for a newer Parachute: ${here.newer}`, newer: true };
      if (importsOf(here.source).length) return { ok: false, error: `«${id}» imports components itself, and an import is one level only` };
      out.push({ id, name: here.component.name, vault: rec.vault, host: hostOf(rec.issuer), own: true, whose: whoseOf(rec), kind: here.kind, source: here.source, hash: here.hash });
      continue;
    }
    pointers ??= await readPointers().catch(() => []);
    const named = pointers.filter((p) => p.pointer.kind === "component" && p.pointer.id === id);
    if (!named.length) return { ok: false, error: `it imports «${id}», and there is no component by that id here or brought in` };
    if (named.length > 1) return { ok: false, error: `two pointers name «${id}»; keep one` };
    const p = named[0].pointer;
    const from = listVaults().find((v) => originOf(v.issuer) === p.hub && v.vault === p.vault);
    if (!from) return { ok: false, error: `it imports «${id}» from ${p.vault}, and this device doesn't read that vault yet (open it in Settings)` };
    const whose = whoseOf(from);
    if (whose === "theirs" && from.key !== rec.key) return { ok: false, error: `it imports «${id}» from ${p.vault}, which this device doesn't trust. Embed it instead, or trust ${p.vault} in Settings` };
    let n: Note | null;
    try { n = await keptClientFor(from).getNote(p.record); } catch { return { ok: false, error: `${p.vault} can't be reached right now, so «${id}» can't be checked` }; }
    if (!n) return { ok: false, error: `«${id}» is gone from ${p.vault}` };
    const ext = String((n as { extension?: string }).extension ?? "md").replace(/^\./, "").toLowerCase();
    const body = n.content ?? "";
    if (!marked(n, COMPONENT_TAG) || (ext !== "tsx" && ext !== "jsx")) return { ok: false, error: `«${id}» in ${p.vault} isn't a TSX or JSX component` };
    if (whose !== "mine" && body.length > MAX_CODE_CHARS) return { ok: false, error: `«${id}» is bigger than a component from someone else's vault may be` };
    const later = componentNewer(n.metadata);
    if (later) return { ok: false, error: `«${id}», which it imports, was made for a newer Parachute: ${later}`, newer: true };
    const c = parseComponent(((n.metadata ?? {}) as Record<string, unknown>).component);
    if (!c.ok) return { ok: false, error: `«${id}»'s fields are invalid: ${c.error}` };
    if (importsOf(body).length) return { ok: false, error: `«${id}» imports components itself, and an import is one level only` };
    out.push({ id, name: c.component.name, vault: from.vault, host: hostOf(from.issuer), own: false, whose, kind: ext, source: body, hash: await codeHash(ext, body) });
  }
  return { ok: true, imports: out };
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
