// Moving notes (T-476, several vaults: DESIGN §2 "Moving"). Within a vault a move is a new path: the note keeps its id,
// its history and the links to it. Into another vault a move is a copy and a delete: the note gets a new id there,
// links to it from the old vault stop resolving, and its history stays behind in the old vault (its deletion is kept
// there, so it can be put back). Its words, fields, types and tags carry; a type the new vault doesn't have is made
// there by its first record. Used by Vault's Move (applet/modules/vaults.ts `move`) and by Share this folder
// (signInFlow.ts, after the new vault opens).
//
// The vault's own API, on its records door (core 0.9) or its notes door (0.8): `req(vault, method, path, body)`.

export { cleanFolder } from "./folder";

export type Req = (vault: string, method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown) => Promise<unknown>;
export type Door = "records" | "notes";

const plain = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const strs = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);

/** A path's last part (its name), and the path it has in `folder` ("" is no folder). */
export const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
export const pathIn = (folder: string, path: string) => (folder ? `${folder}/${nameOf(path)}` : nameOf(path));

type Whole = { id: string; path: string; body: string; fields: Record<string, unknown>; types: string[]; tags: string[]; updatedAt: string | null };
/** One record, whole (its words, fields, types and tags), as the door gives it. */
async function whole(req: Req, door: Door, vault: string, id: string): Promise<Whole> {
  const raw = await req(vault, "GET", `/${door}/${encodeURIComponent(id)}${door === "records" ? "?include_body=true" : ""}`);
  if (!plain(raw) || typeof raw.id !== "string" || typeof raw.path !== "string") throw new Error("That note couldn't be read.");
  const body = typeof raw.body === "string" ? raw.body : typeof raw.content === "string" ? raw.content : "";
  const fields = plain(raw.fields) ? raw.fields : plain(raw.metadata) ? raw.metadata : {};
  return { id: raw.id, path: raw.path, body, fields, types: strs(raw.types), tags: strs(raw.tags), updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : null };
}

/** Move one record to `toPath` in `to` (the same vault: a new path; another: a copy, then the original deleted).
 *  `ifUpdatedAt`: the version the person saw; a record changed since is not moved. Resolves to its id where it is now. */
export async function moveRecord(req: Req, doors: { from: Door; to: Door }, from: string, id: string, to: string, toPath: string, ifUpdatedAt?: string | null): Promise<{ id: string }> {
  const r = await whole(req, doors.from, from, id);
  if (ifUpdatedAt && r.updatedAt && ifUpdatedAt !== r.updatedAt) throw new Error("It changed since you opened it. Open it again, then move it.");
  if (from === to) {
    if (toPath === r.path) return { id: r.id };
    const raw = await req(from, "PATCH", `/${doors.from}/${encodeURIComponent(r.id)}`, { path: toPath, ...(r.updatedAt ? { if_updated_at: r.updatedAt } : {}) });
    return { id: plain(raw) && typeof raw.id === "string" ? raw.id : r.id };
  }
  const body = doors.to === "records"
    ? { path: toPath, body: r.body, fields: r.fields, types: r.types, tags: r.tags }
    : { path: toPath, content: r.body, metadata: r.fields, tags: [...r.types, ...r.tags] };
  const made = await req(to, "POST", `/${doors.to}`, body);
  if (!plain(made) || typeof made.id !== "string") throw new Error("The other vault didn't take it. Nothing was moved.");
  // the copy is there: only now does the original go (kept in its vault's history, so it can be put back there)
  await req(from, "DELETE", `/${doors.from}/${encodeURIComponent(r.id)}`);
  return { id: made.id };
}

/** The notes in a folder (and the folders in it), for Share this folder's preview and its move: id, path, title. */
export async function folderRecords(req: Req, door: Door, vault: string, folder: string, max = 500): Promise<{ id: string; path: string }[]> {
  const out: { id: string; path: string }[] = [];
  for (let offset = 0; out.length < max; ) {
    const q = new URLSearchParams({ path_prefix: `${folder}/`, limit: "100", offset: String(offset), ...(door === "records" ? { include_body: "false" } : { include_content: "false" }) });
    const raw = await req(vault, "GET", `/${door}?${q}`);
    const rows = Array.isArray(raw) ? raw : plain(raw) && Array.isArray(raw.records) ? raw.records : plain(raw) && Array.isArray(raw.notes) ? raw.notes : [];
    const got = rows.filter(plain).flatMap((x) => (typeof x.id === "string" && typeof x.path === "string" && x.path.startsWith(`${folder}/`) ? [{ id: x.id, path: x.path }] : []));
    out.push(...got);
    if (rows.length < 100) break;
    offset += rows.length;
  }
  return out.slice(0, max);
}

/** Move every note in `folder` of `from` into `to`, keeping where each sits under the folder ("Recipes/Bread" into
 *  `to` as "Bread"; "Recipes/Cakes/Lemon" as "Cakes/Lemon"). One at a time; stops at the first that fails, and says
 *  how many moved (the rest stay where they were). */
export async function moveFolder(req: Req, doors: { from: Door; to: Door }, from: string, folder: string, to: string): Promise<{ moved: number; left: number; error?: string }> {
  const all = await folderRecords(req, doors.from, from, folder);
  let moved = 0;
  for (const r of all) {
    try { await moveRecord(req, doors, from, r.id, to, r.path.slice(folder.length + 1)); moved++; }
    catch (e) { return { moved, left: all.length - moved, error: e instanceof Error ? e.message : String(e) }; }
  }
  return { moved, left: 0 };
}

// --- the shell's own side (New vault's Share this folder): the vault's API with this device's sign-in for it ---
import type { VaultClient } from "@openparachute/surface-client";
import { clientFor } from "./client";
import { findVault } from "./store";

type Requesting = { request<T>(path: string, init?: RequestInit): Promise<T> };
/** The vault's own API with this device's sign-in for it (by its key). */
export const shellReq: Req = (key, method, path, body) => {
  const rec = findVault(key);
  if (!rec) return Promise.reject(new Error("This device doesn't hold that vault."));
  return (clientFor(rec) as unknown as VaultClient & Requesting).request(`/api${path}`, { method, cache: "no-store", ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
};
/** Which door a vault answers on: its records door (core 0.9), else its notes door. */
export const doorOf = (req: Req, key: string): Promise<Door> =>
  req(key, "GET", "/records?limit=1").then(() => "records" as const, (e: unknown) => ((e as { status?: number })?.status === 404 || (e as { name?: string })?.name === "VaultNotFoundError" ? "notes" as const : Promise.reject(e)));
