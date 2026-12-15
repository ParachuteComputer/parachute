// The last approved release of each applet, kept on this device (T-625, "stale-while-unapproved"). When an applet the
// person allowed changes in its vault (their AI writes its code, or one file of a folder applet), the screen keeps
// running the version they allowed, from here, under a quiet line "A new version of <Name> is ready · Review", instead
// of taking the running screen away for the card. The card shows only when they tap Review.
//
// A release holds everything both hashes cover: the applet's record (its code, extension, path and every field: the
// manifest, `opens`, `app`, `services`, `embeds`, `signals`, `techne`, …), each module it imports with its code, and
// what its embeds were judged on. Old code never runs under newly edited fields: a release is booted only after its
// code hash and its grant key are worked out again from its own bytes (`verifyRelease`) and match what this device
// allowed, now (grants.ts `status` "ok": not revoked, not expired). Its asks hash is worked out again too, so the signed
// approval the screen checks is the one for this release; a revoke or an expiry stops it as it stops any applet.
//
// Kept in IndexedDB (localStorage holds a few MB at most), one release per applet record (a new Allow replaces it),
// 128 records and 24 MB at most, the oldest dropped first, but never one on the bar or the home (T-679: those open
// offline); in memory where there is no IndexedDB. Never synced.
//
// Offline (T-679 0.2): when the vault can't be reached, the screen runs the release kept here, verified the same way
// (its bytes, and this device's Allow of them now); the vault's role tags are kept beside it, so that needs no read.
import { useSyncExternalStore } from "react";
import type { Note } from "@openparachute/surface-client";
import type { VaultRecord } from "../vault/store";
import { readApplet, type AppletEntry } from "./discovery";
import { codeHash, codeKindOf, type CodeKind } from "./code";
import { compositeHash } from "./imports";
import { grantKey, grantOf } from "./grant";
import { withoutRoles } from "./opens";
import { asksOf } from "./approvals";
import { subjectOf as approvalSubject } from "./approvalStore";
import type { Imported } from "./resolveImports";
import type { VaultRef } from "./vaultPick";
import { deviceGrants } from "./grants";
import { typedOf, unshape } from "../vault/builtins";
import { registerVaultForgetter } from "../vault/forget";

/** The applet's record as the hub gave it: what readApplet reads, and who made and wrote it (the card's history). */
export type ReleaseRecord = {
  id: string; path: string; extension: string; content: string; tags: string[]; metadata: Record<string, unknown>;
  createdAt: string | null; createdBy: string | null; createdVia: string | null; updatedAt: string | null; lastUpdatedBy: string | null; lastUpdatedVia: string | null;
};
export type Release = {
  v: 1;
  /** the hub's origin, the vault's name there and the record's id: where it is kept */
  origin: string; vault: string; record: string;
  /** what it was approved as: its grant key, its code hash (code.ts, with what it imports) and its asks hash */
  scope: string; code: string; asks: string;
  rec: ReleaseRecord; imports: Imported[];
  /** what its embeds were judged on: the vaults they come from (in the grant key) and their targets (in the asks) */
  from: string[]; targets: string[];
  at: string; size: number;
  /** the vault's role tags when it was kept (dropped from what it opens, as the screen drops them): an offline open
   *  verifies it with these, reading nothing. Absent in a release kept before T-679. */
  roles?: string[];
};

/** One release at most this big (bytes of code and fields): a bigger one isn't kept, and a change asks on the card. */
export const RELEASE_MAX = 4 * 1024 * 1024;
export const RELEASES_MAX = 24 * 1024 * 1024;
/** How many releases are kept besides the ones on the bar or the home (never dropped while there). */
export const RELEASES_ROWS = 128;

const str = (x: unknown) => (typeof x === "string" ? x : null);
const idOf = (r: { origin: string; vault: string; record: string }) => `${r.origin}\u0000${r.vault}\u0000${r.record}`;

/** A release of what is in memory now: the record as read and what it imports, with the hashes worked out from them. */
export function releaseOf(o: { rec: Pick<VaultRecord, "issuer" | "vault">; note: Note | Record<string, unknown>; imports: readonly Imported[]; from: readonly string[]; targets: readonly string[]; scope: string; code: string; asks: string; roles?: readonly string[]; now?: number }): Release {
  const n = o.note as Record<string, unknown>;
  const rec: ReleaseRecord = {
    id: String(n.id ?? ""), path: String(n.path ?? ""), extension: String(n.extension ?? ""), content: String(n.content ?? ""),
    tags: Array.isArray(n.tags) ? (n.tags as unknown[]).filter((t): t is string => typeof t === "string") : [],
    // a deep copy: nothing that changes the object read later changes what was approved
    metadata: n.metadata && typeof n.metadata === "object" ? JSON.parse(JSON.stringify(n.metadata)) as Record<string, unknown> : {},
    createdAt: str(n.createdAt), createdBy: str(n.createdBy), createdVia: str(n.createdVia), updatedAt: str(n.updatedAt), lastUpdatedBy: str(n.lastUpdatedBy), lastUpdatedVia: str(n.lastUpdatedVia),
  };
  const imports = o.imports.map((i) => ({ ...i }));
  const size = rec.content.length + JSON.stringify(rec.metadata).length + imports.reduce((t, i) => t + i.source.length, 0);
  return { v: 1, origin: originOf(o.rec.issuer), vault: o.rec.vault, record: rec.id, scope: o.scope, code: o.code, asks: o.asks, rec, imports, from: [...o.from], targets: [...o.targets], at: new Date(o.now ?? Date.now()).toISOString(), size, ...(o.roles ? { roles: [...o.roles] } : {}) };
}
const originOf = (issuer: string) => { try { return new URL(issuer).origin; } catch { return issuer; } };

/** The grant key of an applet as read: what the device's Allow is stored under (grants.ts). */
export const scopeOf = (vaultKey: string, entry: AppletEntry, from: readonly string[]) =>
  grantKey({ ...grantOf(entry.manifest, vaultKey, entry.opens, entry.app, entry.services, entry.signals, entry.settings, entry.techne, !!entry.pickOne, entry.offline ?? []), embedsFrom: [...from] }, entry.path);
/** Its code hash: its code, and what it imports (each module's hash worked out again from its code). */
export const codeOf = async (kind: CodeKind, source: string, imports: Imported[]) =>
  imports.length && kind !== "html" ? compositeHash(kind, source, imports) : codeHash(kind, source);
/** Its asks hash (approvals.ts), with a pick of vaults and circles in it when there is one. */
export const asksForOf = (rec: Pick<VaultRecord, "issuer" | "vault">, recordId: string, entry: AppletEntry, fields: Record<string, unknown>, targets: readonly string[]) =>
  (vaults: VaultRef[] | null, circles: string[] | null = null) => asksOf(approvalSubject(rec, recordId, entry.manifest.id), entry, fields, targets, vaults, circles);

export type Verified = { entry: AppletEntry; kind: CodeKind; source: string; imports: Imported[]; note: Note; scope: string; code: string; asks: string; asksFor: (vaults: VaultRef[] | null, circles?: string[] | null) => Promise<string> };
/** A kept record in the shape this app reads inside: as it is, or unshaped when it names its built-in type and holds
 *  its fields at the top level. A copy, never the kept object itself. */
function asReadHere(rec: ReleaseRecord & { types?: unknown }): { tags: string[]; metadata: Record<string, unknown> } {
  const metadata = JSON.parse(JSON.stringify(rec.metadata ?? {})) as Record<string, unknown>;
  const types = Array.isArray(rec.types) ? rec.types.filter((t): t is string => typeof t === "string") : [];
  if (!typedOf(types) || (metadata.applet && typeof metadata.applet === "object")) return { tags: [...rec.tags], metadata };
  const u = unshape({ types, tags: rec.tags, fields: metadata });
  return { tags: u.tags, metadata: u.fields };
}

/** A release read again from its own bytes, as the screen reads a record: its entry (from its own fields, never the
 *  vault's now), and its grant key, code hash and asks hash worked out again. Null unless all three are the ones it was
 *  kept under, and it is the record asked for. `roles`: the vault's role tags now (dropped from what it opens, as the
 *  screen drops them). */
export async function verifyRelease(r: Release, o: { rec: VaultRecord; recordId: string; theirs: boolean; isHub: (origin: string) => boolean; roles: readonly string[] }): Promise<Verified | null> {
  if (r.v !== 1 || r.rec.id !== o.recordId || r.record !== o.recordId || r.origin !== originOf(o.rec.issuer) || r.vault !== o.rec.vault) return null;
  // a release kept from a schema-34 vault holds the record as this app read it there (unshaped: vault/shape.ts); one a
  // later build kept in the new shape (its built-in type, its fields at the top level) is read the same way, so the
  // hashes below are the ones it was allowed under (DESIGN-TYPE-SYSTEM §8.3)
  const here = asReadHere(r.rec);
  const note = { ...r.rec, tags: here.tags, metadata: here.metadata } as unknown as Note;
  const kind = codeKindOf(r.rec);
  if (!kind) return null;
  const a = readApplet(note as unknown as Parameters<typeof readApplet>[0], o.rec.key, o.theirs, o.isHub);
  if (!a.ok || a.entry.newer) return null;
  const entry = { ...a.entry, opens: withoutRoles(a.entry.opens, o.roles) };
  // each module's hash from its own code: a hash kept beside it is never trusted
  const imports = await Promise.all(r.imports.map(async (i) => ({ ...i, hash: await codeHash(i.kind, i.source) })));
  const [scope, code] = await Promise.all([scopeOf(o.rec.key, entry, r.from), codeOf(kind, r.rec.content, imports)]);
  const asksFor = asksForOf(o.rec, r.rec.id, entry, note.metadata as Record<string, unknown>, r.targets);
  const asks = await asksFor(null);
  if (scope !== r.scope || code !== r.code || asks !== r.asks) return null;
  return { entry, kind, source: r.rec.content, imports, note, scope, code, asks, asksFor };
}

// ── where they are kept ──

/** What eviction and pruning read of a release, without its code. `subject`: its grant's (grants.ts `subjectOf`). */
export type ReleaseMeta = { id: string; subject: string; code: string; scope: string; at: string; size: number };
/** Where a release is kept: its hub's origin, its vault's name there, its record's id. */
export const releaseWhere = (m: Pick<ReleaseMeta, "id">): { origin: string; vault: string; record: string } => { const [origin = "", vault = "", record = ""] = m.id.split("\u0000"); return { origin, vault, record }; };
export type ReleaseBackend = { get(id: string): Promise<Release | null>; list(): Promise<ReleaseMeta[]>; put(r: Release, meta: ReleaseMeta): Promise<void>; drop(id: string): Promise<void>;
  /** Dropped unless the row there now is one `keep` keeps, read in the same write as the drop (a put between a prune's
   *  read and its drop isn't lost). */
  dropUnless(id: string, keep: (m: ReleaseMeta) => boolean): Promise<void> };

export const memoryReleases = (): ReleaseBackend => {
  const m = new Map<string, { r: Release; meta: ReleaseMeta }>();
  return { get: async (id) => (m.has(id) ? structuredClone(m.get(id)!.r) : null), list: async () => [...m.values()].map((x) => ({ ...x.meta })),
    put: async (r, meta) => { m.set(meta.id, { r: structuredClone(r), meta: { ...meta } }); }, drop: async (id) => { m.delete(id); },
    dropUnless: async (id, keep) => { const x = m.get(id); if (x && !keep({ ...x.meta })) m.delete(id); } };
};

const DB = "parachute.approved-releases.v2", RELEASES = "releases", META = "meta";
/** IndexedDB: the releases in one store, and what eviction reads of them (no code) in another, written together. */
export const browserReleases = (idb: IDBFactory): ReleaseBackend => {
  let db: Promise<IDBDatabase> | null = null;
  const open = () => (db ??= new Promise<IDBDatabase>((res, rej) => {
    const r = idb.open(DB, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore(RELEASES); r.result.createObjectStore(META, { keyPath: "id" }); };
    r.onsuccess = () => { const d = r.result; d.onversionchange = () => { d.close(); db = null; }; res(d); };
    r.onerror = () => { db = null; rej(r.error ?? new Error("approved releases can't be opened")); };
    r.onblocked = () => { db = null; rej(new Error("approved releases are held by another tab")); };
  }));
  const run = async <T>(mode: IDBTransactionMode, f: (rel: IDBObjectStore, meta: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> => {
    const tx = (await open()).transaction([RELEASES, META], mode);
    const req = f(tx.objectStore(RELEASES), tx.objectStore(META));
    return new Promise<T | undefined>((res, rej) => {
      tx.oncomplete = () => res(req ? req.result : undefined);
      tx.onerror = () => rej(tx.error ?? new Error("approved releases can't be written"));
      tx.onabort = () => rej(tx.error ?? new Error("approved releases can't be written"));
    });
  };
  return {
    get: async (id) => ((await run<Release | undefined>("readonly", (rel) => rel.get(id) as IDBRequest<Release | undefined>)) ?? null),
    list: async () => (await run<ReleaseMeta[]>("readonly", (_, meta) => meta.getAll() as IDBRequest<ReleaseMeta[]>)) ?? [],
    put: async (r, meta) => { await run("readwrite", (rel, m) => { rel.put(r, meta.id); m.put(meta); }); },
    drop: async (id) => { await run("readwrite", (rel, m) => { rel.delete(id); m.delete(id); }); },
    dropUnless: async (id, keep) => { await run("readwrite", (rel, m) => {
      const now = m.get(id) as IDBRequest<ReleaseMeta | undefined>;
      now.onsuccess = () => { if (now.result && !keep(now.result)) { rel.delete(id); m.delete(id); } };
    }); },
  };
};

/** `held`: a release never dropped to make room (one on the bar, or the home: they open offline). */
export function createReleaseStore(backend: ReleaseBackend, held: (m: ReleaseMeta) => boolean = () => false) {
  return {
    /** The release kept for this record (one at most), or null. */
    async get(rec: Pick<VaultRecord, "issuer" | "vault">, recordId: string): Promise<Release | null> {
      return backend.get(idOf({ origin: originOf(rec.issuer), vault: rec.vault, record: recordId })).catch(() => null);
    },
    /** Kept in place of the one before it (`subject`: its grant's); the oldest others go while there are too many, or
     *  too much. The same release kept already: nothing written. */
    async put(r: Release, subject: string): Promise<void> {
      const id = idOf(r);
      if (r.size > RELEASE_MAX) { await backend.drop(id); return; }
      const was = (await backend.list()).find((m) => m.id === id);
      const same = (k: Release | null) => !!k && k.asks === r.asks && JSON.stringify(k.roles ?? null) === JSON.stringify(r.roles ?? null);
      if (was && was.code === r.code && was.scope === r.scope && was.subject === subject && same(await backend.get(id))) return;
      await backend.put(r, { id, subject, code: r.code, scope: r.scope, at: r.at, size: r.size });
      const all = (await backend.list()).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
      // the ones on the bar or the home stay whatever their age; the others, the newest first, up to the rows and bytes
      let total = 0, rows = 0;
      for (const x of all) {
        total += x.size;
        if (held(x)) continue;
        if (++rows > RELEASES_ROWS || total > RELEASES_MAX) { if (x.id !== id) await backend.drop(x.id); }
      }
    },
    /** Revoked, taken back, signed out: what was approved here isn't kept. */
    async drop(rec: Pick<VaultRecord, "issuer" | "vault">, recordId: string): Promise<void> {
      await backend.drop(idOf({ origin: originOf(rec.issuer), vault: rec.vault, record: recordId })).catch(() => {});
    },
    /** Every release this device no longer allows (`allows`: its grant still names that code and grant key) goes: after a
     *  Revoke anywhere (Settings, a vault signed out of, a carried taking back) nothing approved is left behind. */
    async prune(allows: (subject: string, code: string, scope: string) => boolean): Promise<void> {
      const kept = (m: ReleaseMeta) => allows(m.subject, m.code, m.scope);
      for (const m of await backend.list().catch(() => [] as ReleaseMeta[])) if (!kept(m)) await backend.dropUnless(m.id, kept).catch(() => {});
    },
    /** Signing out / wiping a vault: remove every approved release for its origin+vault or vaultKey, propagating errors. */
    async forgetVault(origin: string, vaultName: string, vaultKey: string): Promise<void> {
      const all = await backend.list();
      const prefix = `${vaultKey}\u0000`;
      for (const m of all) {
        const w = releaseWhere(m);
        if ((w.origin === origin && w.vault === vaultName) || m.subject.startsWith(prefix)) {
          await backend.drop(m.id);
        }
      }
    },
  };
}
export type ReleaseStore = ReturnType<typeof createReleaseStore>;

let device: ReleaseStore | null = null;
/** This device's releases: IndexedDB in a browser and the app's webview, memory without it. Pruned against the grants
 *  as it opens and whenever a grant changes. */
export const approvedReleases = (): ReleaseStore => {
  if (device) return device;
  const s = device = createReleaseStore(typeof indexedDB === "undefined" ? memoryReleases() : browserReleases(indexedDB), (m) => heldNow(m));
  const grants = deviceGrants();
  const prune = () => void s.prune((subject, code, scope) => { const r = grants.record(subject); return !!r && r.code === code && r.scope === scope; });
  grants.onChange(prune);
  prune();
  return s;
};
/** Tests: another backend. */
export const setApprovedReleases = (s: ReleaseStore | null) => { device = s; };

/** Which kept releases the shell holds (the bar's and the home's places): set by the shell (shell/homeSettings.ts),
 *  so this store reads no settings of its own. */
let heldNow: (m: ReleaseMeta) => boolean = () => false;
export const holdReleases = (f: (m: ReleaseMeta) => boolean) => { heldNow = f; };

// ── a new version waiting to be reviewed ──
// The shell's bar marks an applet whose screen runs its approved release while a newer one waits (shell/BottomBar.tsx):
// a quiet dot, until the person allows it or it is gone. This session only.

const waiting = new Set<string>();
const listeners = new Set<() => void>();
const waitKey = (vaultKey: string, noteId: string) => `${vaultKey}\u0000${noteId}`;
export function markUpdate(vaultKey: string, noteId: string, on: boolean): void {
  const k = waitKey(vaultKey, noteId);
  if (on === waiting.has(k)) return;
  if (on) waiting.add(k); else waiting.delete(k);
  listeners.forEach((f) => f());
}
export const updateWaits = (vaultKey: string, noteId: string): boolean => waiting.has(waitKey(vaultKey, noteId));
export function onUpdates(f: () => void): () => void { listeners.add(f); return () => { listeners.delete(f); }; }
/** Whether a newer version of this applet waits for review: the bar's dot follows it. */
export const useUpdateWaits = (vaultKey: string, noteId: string): boolean => useSyncExternalStore(onUpdates, () => updateWaits(vaultKey, noteId));

registerVaultForgetter("approved-releases", async (scope) => {
  const prefix = `${scope.vaultKey}\u0000`;
  let changed = false;
  for (const k of [...waiting]) if (k.startsWith(prefix)) { waiting.delete(k); changed = true; }
  if (changed) listeners.forEach((f) => f());
  await approvedReleases().forgetVault(scope.origin, scope.vaultName, scope.vaultKey);
});
