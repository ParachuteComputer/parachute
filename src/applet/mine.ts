// Make it mine (T-476, Aaron 11-30; docs/design/PARACHUTE-SOURCE.md "Make it mine"): one tap and one sheet copy one of
// Parachute's own applets into the person's home vault as an applet of their own, for them and their AI to change. The
// copy's record says where it came from:
//
//   copied_from: { publisher: "https://parachute.computer/applets/", applet: "vault", version: 5, at: "2026-11-30T…" }
//
// (in the record's fields, beside `applet`; core reads none of it). The copy stops following Parachute's updates; the
// list says when Parachute's is newer than the version copied, and Go back puts Parachute's on the bar again (the copy
// stays, unpinned). Nothing is deleted either way.
//
// The copy needs no card. While its code and its record are, byte for byte, those this app ships for the applet it
// names (or the signed update it took), it is code the app already trusts, and it runs as Parachute's own does
// (`shippedCopy`). The first change to it, whoever makes it, is no longer that code: from then on it is an ordinary
// applet of the person's, and its card asks. Nothing is allowed or signed at the copy, so no Allow is carried.
// After an app update that changes Parachute's own code, an untouched copy is no longer what this app ships either: it
// asks once with its card, and the list says Parachute's is newer.
import { plain } from "./contract";
import { BUNDLED, OFFICIAL_NAMES, PARACHUTE_PUBLISHER, officialImports, type Official, type OfficialName } from "./parachuteSource";
import { filesOf } from "./imports";
import { readFiles } from "./resolveImports";
import type { VaultRecord } from "../vault/store";
import { reshape } from "../vault/builtins";

/** Which of Parachute's own may be made one's own: both of them. A copy made of one retired since (T-582: Journal,
 *  Recorder, Home) is read as an applet of the person's own like any other (copiedFromOf: none of this build's). */
export const MINE_NAMES: readonly OfficialName[] = ["vault", "capture"];
export type CopiedFrom = { publisher: string; applet: OfficialName; version: number; at: string | null };

/** A record's `copied_from`, read strictly: Parachute's publisher, one of its applets this build knows, a version. */
export function copiedFromOf(x: unknown): CopiedFrom | null {
  if (!plain(x) || x.publisher !== PARACHUTE_PUBLISHER || typeof x.applet !== "string" || !(OFFICIAL_NAMES as readonly string[]).includes(x.applet)) return null;
  if (typeof x.version !== "number" || !Number.isSafeInteger(x.version) || x.version < 1) return null;
  const at = typeof x.at === "string" && x.at.length <= 40 && !isNaN(Date.parse(x.at)) ? x.at : null;
  return { publisher: x.publisher, applet: x.applet as OfficialName, version: x.version, at };
}

/** JSON with its keys in order, so two records alike in all but key order compare equal. */
function canonical(x: unknown): string {
  if (Array.isArray(x)) return `[${x.map(canonical).join(",")}]`;
  if (plain(x)) return `{${Object.keys(x).sort().map((k) => `${JSON.stringify(k)}:${canonical(x[k])}`).join(",")}}`;
  return JSON.stringify(x) ?? "null";
}
/** A record's fields without `copied_from`: what the copy must keep as Parachute's had it to run as Parachute's. */
const fieldsBut = (fields: Record<string, unknown>) => { const { copied_from: _, ...rest } = fields; return rest; };

/** The note of a copy, as the vault answers it (`types`: a record door's, a schema-34 vault's built-in among them). */
export type CopyNote = { content?: string | null; extension?: string | null; tags?: readonly string[] | null; types?: readonly string[] | null; metadata?: Record<string, unknown> | null };

/** A record's names and fields (but `copied_from`) in one shape whichever it was read in: both sides of the comparison
 *  go through `reshape` (vault/builtins.ts, DESIGN-TYPE-SYSTEM §8.3), so a copy made before its vault moved to
 *  schema 34 is still the same record as this build's, and the same as an update a publisher on either engine serves. */
const shapedOf = (types: readonly string[] | null | undefined, tags: readonly string[] | null | undefined, fields: Record<string, unknown>): string => {
  const r = reshape({ types: [...(types ?? [])], tags: [...(tags ?? [])], fields: fieldsBut(fields) });
  return canonical({ types: [...r.types].sort(), tags: [...r.tags].sort(), fields: r.fields });
};

/** Which of Parachute's own this note still is, byte for byte: it says it was copied from one, and its code, extension,
 *  tags and fields (but `copied_from`) are exactly what one of `shipped` holds for that applet (this app's own copy, or
 *  the update it took). null for anything else, a copy changed in any way included. Only for a note in the person's
 *  own home vault (the caller's check): there it runs as Parachute's own, with no card. */
export function shippedCopy(n: CopyNote, shipped: readonly Official[]): OfficialName | null {
  const meta = plain(n.metadata) ? n.metadata : null;
  const from = meta ? copiedFromOf(meta.copied_from) : null;
  if (!meta || !from || !MINE_NAMES.includes(from.applet)) return null;
  const mine = shapedOf(n.types, n.tags, meta);
  return shipped.some((o) => o.name === from.applet && o.body === (n.content ?? "") && o.record.extension === String(n.extension ?? "").replace(/^\./, "")
    && shapedOf((o.record as { types?: readonly string[] }).types, o.record.tags, o.record.fields) === mine) ? from.applet : null;
}

/** The one of `shipped` this note still is, its own files included (`filesSame`: the copy's folder in the vault holds
 *  exactly the files that one carries); null for anything else. */
export async function shippedWith(n: CopyNote, shipped: readonly Official[], filesSame: (o: Official) => Promise<boolean>): Promise<Official | null> {
  for (const o of shipped) if (shippedCopy(n, [o]) && (await filesSame(o))) return o;
  return null;
}

/** Does the copy at `path` in `rec` (its code `source`) have, in its folder, exactly the own files `o` carries: the same
 *  names, kinds and bytes (by each file's hash, as the applet screen hashes them)? An applet of one record: none either. */
export async function sameFiles(o: Pick<Official, "body" | "files" | "record">, rec: VaultRecord, source: string, path: string, list?: Parameters<typeof readFiles>[3]): Promise<boolean> {
  if (!o.files.length && !filesOf(source).length) return true;
  const [theirs, ours] = await Promise.all([readFiles(rec, source, path, list).catch(() => null), officialImports(o, rec)]);
  if (!theirs?.ok || !ours.ok) return false;
  const key = (r: { imports: { id: string; hash: string }[] }) => r.imports.map((i) => `${i.id}=${i.hash}`).sort().join("\n");
  return key(theirs) === key(ours) && o.files.length === ours.imports.length;
}

/** Is Parachute's own newer than the version this copy was made from? `now`: the one this device runs now. */
export const newerThanCopy = (c: CopiedFrom, now: Pick<Official, "version"> = BUNDLED[c.applet]) => now.version > c.version;

/** The records of its own files Make it mine writes first, in the copy's folder (`<path>/<name>`), as the app's
 *  installer writes a folder applet's (applets/record.ts filesOfApplet): no tags, no fields. */
export const copyFilesOf = (o: Pick<Official, "files">, path: string): { path: string; content: string; extension: string; tags: string[] }[] =>
  o.files.map((f) => ({ path: `${path}/${f.name}`, content: f.body, extension: f.extension, tags: [] }));

/** The note Make it mine writes: Parachute's applet as this device runs it now, at `path`, saying where it came from. */
export function copyNoteOf(o: Official, path: string, at: Date): { path: string; content: string; extension: string; tags: string[]; metadata: Record<string, unknown> } {
  return { path, content: o.body, extension: o.record.extension, tags: [...o.record.tags],
    metadata: { ...o.record.fields, copied_from: { publisher: PARACHUTE_PUBLISHER, applet: o.name, version: o.version, at: at.toISOString() } } };
}

/** The first path free for the copy: the record's own (`Applets/Vault`), else `Applets/Vault 2`, 3… */
export function freePath(base: string, taken: ReadonlySet<string>): string {
  const low = new Set([...taken].map((p) => p.replace(/\.(tsx|jsx|html?)$/i, "").toLowerCase()));
  // a path is free when nothing is there and nothing is in its folder (a folder applet's files go there)
  const free = (p: string) => !low.has(p.toLowerCase()) && ![...low].some((t) => t.startsWith(`${p.toLowerCase()}/`));
  if (free(base)) return base;
  for (let i = 2; ; i++) if (free(`${base} ${i}`)) return `${base} ${i}`;
}

/** The day a copy was made, as its line says it ("Nov 29"). */
export const copiedDay = (at: string): string => new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
