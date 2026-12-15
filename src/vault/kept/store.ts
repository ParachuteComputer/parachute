// Tier-2 kept record & file store (T-679 Phase 2 Slice 1).
// Dedicated IndexedDB ("parachute-kept-v1") cleanly separated from Tier-1 readCache ("parachute-reads")
// and the outbox ("parachute-outbox"), requesting persistent storage (`navigator.storage.persist`).
// Works on both web and native Tauri webviews without touching Rust code, with an in-memory backend for tests.
//
// Invariants:
// - Never silently evicts kept folders, records, or files when a per-vault cap is reached.
// - Enforces per-vault cap (default 1 GB native / 200 MB web, configurable in Settings → Storage)
//   and 100 MB single-file cap (files over 100 MB are skipped and listed on the kept folder).
// - Locked folders (own vault after 401/403) keep their bytes on disk but are NEVER served until unlocked.
// - Sign-out or shared-vault auth refusal wipes the vault's kept folders, records, and files completely.

import { inScope, safePrefix } from "../../applet/contract";
import { inShell } from "../oauth";
import {
  DEFAULT_CAP_NATIVE,
  DEFAULT_CAP_WEB,
  SINGLE_FILE_CAP,
  filesModeOf,
  folderKey,
  keeperFilesOf,
  type FilesMode,
  type KeptFileEntry,
  type KeptFileMeta,
  type KeptFolder,
  type KeptRecord,
  USER_KEEPER,
} from "./types";

export type KeptBackend = {
  listFolders(): Promise<KeptFolder[]>;
  putFolder(folder: KeptFolder): Promise<void>;
  dropFolder(vault: string, pathPrefix: string): Promise<void>;

  listRecords(vault: string): Promise<KeptRecord[]>;
  getRecord(vault: string, id: string): Promise<KeptRecord | null>;
  putRecord(record: KeptRecord): Promise<void>;
  dropRecord(vault: string, id: string): Promise<void>;

  listFileMetas(vault: string): Promise<KeptFileMeta[]>;
  getFileMeta(vault: string, recordId: string, path: string): Promise<KeptFileMeta | null>;
  getFile(vault: string, recordId: string, path: string): Promise<KeptFileEntry | null>;
  putFile(file: KeptFileEntry): Promise<void>;
  dropFile(vault: string, recordId: string, path: string): Promise<void>;

  dropVault(vault: string): Promise<void>;

  listMeta(): Promise<Record<string, unknown>>;
  putMeta(key: string, value: unknown): Promise<void>;
  dropMeta(key: string): Promise<void>;

  shared?: { tell(): void; listen(cb: () => void): () => void };
};

// ── IndexedDB backend (web & native webview) ──

const DB_NAME = "parachute-kept-v1";
const ST_FOLDERS = "folders";
const ST_RECORDS = "records";
/** File metadata only (no bytes): what cap checks and stats read. */
const ST_FILES = "files";
/** File bytes, keyed as `files`: read only when a file is served. */
const ST_BLOBS = "blobs";
const ST_META = "meta";

const idbReq = <T,>(r: IDBRequest<T>) =>
  new Promise<T>((res, rej) => {
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });

const txDone = (tx: IDBTransaction) =>
  new Promise<void>((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error ?? new Error("kept store write failed"));
    tx.onabort = () => rej(tx.error ?? new Error("kept store write aborted"));
  });

export function browserKeptBackend(idb: IDBFactory | undefined = typeof indexedDB === "undefined" ? undefined : indexedDB): KeptBackend {
  let dbP: Promise<IDBDatabase> | null = null;
  let askedPersist = false;
  const persist = () => {
    if (askedPersist) return;
    askedPersist = true;
    try { void navigator.storage?.persist?.().catch(() => {}); } catch { /* not offered */ }
  };
  const open = () =>
    (dbP ??= new Promise<IDBDatabase>((res, rej) => {
      if (!idb) { rej(new Error("IndexedDB is unavailable on this device.")); return; }
      const r = idb.open(DB_NAME, 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains(ST_FOLDERS)) {
          const fs = d.createObjectStore(ST_FOLDERS, { keyPath: ["vault", "pathPrefix"] });
          fs.createIndex("vault", "vault");
        }
        if (!d.objectStoreNames.contains(ST_RECORDS)) {
          const rs = d.createObjectStore(ST_RECORDS, { keyPath: ["vault", "id"] });
          rs.createIndex("vault", "vault");
        }
        if (!d.objectStoreNames.contains(ST_FILES)) {
          const fs = d.createObjectStore(ST_FILES, { keyPath: ["vault", "recordId", "path"] });
          fs.createIndex("vault", "vault");
        }
        if (!d.objectStoreNames.contains(ST_BLOBS)) {
          const bs = d.createObjectStore(ST_BLOBS, { keyPath: ["vault", "recordId", "path"] });
          bs.createIndex("vault", "vault");
        }
        if (!d.objectStoreNames.contains(ST_META)) {
          d.createObjectStore(ST_META, { keyPath: "key" });
        }
      };
      r.onsuccess = () => {
        const d = r.result;
        d.onversionchange = () => { d.close(); dbP = null; };
        res(d);
      };
      r.onerror = () => { dbP = null; rej(r.error ?? new Error("kept store can't be opened")); };
      r.onblocked = () => { dbP = null; rej(new Error("kept store is held by another tab")); };
    }));

  const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("parachute-kept");

  return {
    async listFolders() {
      const d = await open();
      const tx = d.transaction(ST_FOLDERS, "readonly");
      return ((await idbReq(tx.objectStore(ST_FOLDERS).getAll())) as KeptFolder[]) ?? [];
    },
    async putFolder(folder) {
      persist();
      const d = await open();
      const tx = d.transaction(ST_FOLDERS, "readwrite");
      tx.objectStore(ST_FOLDERS).put(folder);
      await txDone(tx);
    },
    async dropFolder(vault, pathPrefix) {
      const d = await open();
      const tx = d.transaction(ST_FOLDERS, "readwrite");
      tx.objectStore(ST_FOLDERS).delete([vault, pathPrefix]);
      await txDone(tx);
    },

    async listRecords(vault) {
      const d = await open();
      const tx = d.transaction(ST_RECORDS, "readonly");
      return ((await idbReq(tx.objectStore(ST_RECORDS).index("vault").getAll(IDBKeyRange.only(vault)))) as KeptRecord[]) ?? [];
    },
    async getRecord(vault, id) {
      const d = await open();
      const tx = d.transaction(ST_RECORDS, "readonly");
      return ((await idbReq(tx.objectStore(ST_RECORDS).get([vault, id]))) as KeptRecord | undefined) ?? null;
    },
    async putRecord(record) {
      persist();
      const d = await open();
      const tx = d.transaction(ST_RECORDS, "readwrite");
      tx.objectStore(ST_RECORDS).put(record);
      await txDone(tx);
    },
    async dropRecord(vault, id) {
      const d = await open();
      const tx = d.transaction(ST_RECORDS, "readwrite");
      tx.objectStore(ST_RECORDS).delete([vault, id]);
      await txDone(tx);
    },

    async listFileMetas(vault) {
      const d = await open();
      const tx = d.transaction(ST_FILES, "readonly");
      return ((await idbReq(tx.objectStore(ST_FILES).index("vault").getAll(IDBKeyRange.only(vault)))) as KeptFileMeta[]) ?? [];
    },
    async getFileMeta(vault, recordId, path) {
      const d = await open();
      const tx = d.transaction(ST_FILES, "readonly");
      return ((await idbReq(tx.objectStore(ST_FILES).get([vault, recordId, path]))) as KeptFileMeta | undefined) ?? null;
    },
    async getFile(vault, recordId, path) {
      const d = await open();
      const tx = d.transaction([ST_FILES, ST_BLOBS], "readonly");
      const [meta, blob] = await Promise.all([
        idbReq(tx.objectStore(ST_FILES).get([vault, recordId, path])) as Promise<KeptFileMeta | undefined>,
        idbReq(tx.objectStore(ST_BLOBS).get([vault, recordId, path])) as Promise<{ bytes: ArrayBuffer } | undefined>,
      ]);
      return meta && blob ? { ...meta, bytes: blob.bytes } : null;
    },
    async putFile(file) {
      persist();
      const d = await open();
      const tx = d.transaction([ST_FILES, ST_BLOBS], "readwrite");
      const { bytes, ...meta } = file;
      tx.objectStore(ST_FILES).put(meta);
      tx.objectStore(ST_BLOBS).put({ vault: file.vault, recordId: file.recordId, path: file.path, bytes });
      await txDone(tx);
    },
    async dropFile(vault, recordId, path) {
      const d = await open();
      const tx = d.transaction([ST_FILES, ST_BLOBS], "readwrite");
      tx.objectStore(ST_FILES).delete([vault, recordId, path]);
      tx.objectStore(ST_BLOBS).delete([vault, recordId, path]);
      await txDone(tx);
    },

    async dropVault(vault) {
      const d = await open();
      const tx = d.transaction([ST_FOLDERS, ST_RECORDS, ST_FILES, ST_BLOBS], "readwrite");
      const wipeStore = (storeName: string) => {
        const cur = tx.objectStore(storeName).index("vault").openCursor(IDBKeyRange.only(vault));
        cur.onsuccess = () => {
          const c = cur.result;
          if (c) { c.delete(); c.continue(); }
        };
      };
      wipeStore(ST_FOLDERS);
      wipeStore(ST_RECORDS);
      wipeStore(ST_FILES);
      wipeStore(ST_BLOBS);
      await txDone(tx);
    },

    async listMeta() {
      const d = await open();
      const tx = d.transaction(ST_META, "readonly");
      const rows = ((await idbReq(tx.objectStore(ST_META).getAll())) as { key: string; value: unknown }[]) ?? [];
      return Object.fromEntries(rows.map((r) => [r.key, r.value]));
    },
    async putMeta(key, value) {
      persist();
      const d = await open();
      const tx = d.transaction(ST_META, "readwrite");
      tx.objectStore(ST_META).put({ key, value });
      await txDone(tx);
    },
    async dropMeta(key) {
      const d = await open();
      const tx = d.transaction(ST_META, "readwrite");
      tx.objectStore(ST_META).delete(key);
      await txDone(tx);
    },

    ...(channel
      ? {
          shared: {
            tell: () => channel.postMessage("changed"),
            listen: (cb: () => void) => {
              const f = () => cb();
              channel.addEventListener("message", f);
              return () => channel.removeEventListener("message", f);
            },
          },
        }
      : {}),
  };
}

// ── In-memory backend (tests and environments without IndexedDB) ──

export function memoryKeptBackend(): KeptBackend & {
  folders: Map<string, KeptFolder>;
  records: Map<string, KeptRecord>;
  files: Map<string, KeptFileEntry>;
  meta: Map<string, unknown>;
} {
  const folders = new Map<string, KeptFolder>();
  const records = new Map<string, KeptRecord>();
  const files = new Map<string, KeptFileEntry>();
  const meta = new Map<string, unknown>();
  const rKey = (v: string, id: string) => `${v}\u0000${id}`;
  const fKey = (v: string, rid: string, p: string) => `${v}\u0000${rid}\u0000${p}`;
  return {
    folders,
    records,
    files,
    meta,
    async listFolders() { return [...folders.values()].map((f) => structuredClone(f)); },
    async putFolder(folder) { folders.set(folderKey(folder.vault, folder.pathPrefix), structuredClone(folder)); },
    async dropFolder(vault, pathPrefix) { folders.delete(folderKey(vault, pathPrefix)); },

    async listRecords(vault) {
      const out: KeptRecord[] = [];
      for (const r of records.values()) if (r.vault === vault) out.push(structuredClone(r));
      return out;
    },
    async getRecord(vault, id) {
      const r = records.get(rKey(vault, id));
      return r ? structuredClone(r) : null;
    },
    async putRecord(record) { records.set(rKey(record.vault, record.id), structuredClone(record)); },
    async dropRecord(vault, id) { records.delete(rKey(vault, id)); },

    async listFileMetas(vault) {
      const out: KeptFileMeta[] = [];
      for (const f of files.values()) if (f.vault === vault) { const { bytes: _b, ...m } = f; out.push({ ...m }); }
      return out;
    },
    async getFileMeta(vault, recordId, path) {
      const f = files.get(fKey(vault, recordId, path));
      if (!f) return null;
      const { bytes: _b, ...m } = f;
      return { ...m };
    },
    async getFile(vault, recordId, path) {
      const f = files.get(fKey(vault, recordId, path));
      return f ? { ...f, bytes: f.bytes.slice(0) } : null;
    },
    async putFile(file) { files.set(fKey(file.vault, file.recordId, file.path), { ...file, bytes: file.bytes.slice(0) }); },
    async dropFile(vault, recordId, path) { files.delete(fKey(vault, recordId, path)); },

    async dropVault(vault) {
      for (const [k, v] of folders) if (v.vault === vault) folders.delete(k);
      for (const [k, v] of records) if (v.vault === vault) records.delete(k);
      for (const [k, v] of files) if (v.vault === vault) files.delete(k);
    },

    async listMeta() { return Object.fromEntries([...meta.entries()].map(([k, v]) => [k, structuredClone(v)])); },
    async putMeta(key, value) { meta.set(key, structuredClone(value)); },
    async dropMeta(key) { meta.delete(key); },
  };
}

// ── KeptStore ──

const CAP_PREFIX = "cap:";
const DISABLED_PREFIX = "disabled:";
const disabledKey = (subject: string, pathPrefix: string) => `${DISABLED_PREFIX}${subject}\u0000${pathPrefix}`;

/** `gone`: its folder was removed (unkept, removed from this device, the vault wiped) while it was on its way: not kept. */
export type PutResult = "ok" | "cap" | "over_file_cap" | "gone";

export function createKeptStore(
  backend: KeptBackend,
  opts: { defaultCap?: () => number; now?: () => number } = {},
) {
  const defaultCap = opts.defaultCap ?? (() => (inShell() ? DEFAULT_CAP_NATIVE : DEFAULT_CAP_WEB));
  const now = opts.now ?? Date.now;

  const folders = new Map<string, KeptFolder>();
  const caps = new Map<string, number>();
  /** User-toggled-off manifest keeps: `subject\0pathPrefix` -> true. */
  const disabled = new Set<string>();
  const listeners = new Set<() => void>();
  let version = 0;
  let loaded: Promise<void> | null = null;

  const tell = () => {
    version++;
    for (const cb of [...listeners]) {
      try { cb(); } catch { /* listener's own trouble */ }
    }
  };

  /** Bytes stored per vault, counted once from the backend and then kept up to date by the checked puts; any other
   *  change (a drop, a prune, a wipe) forgets the count, so the next check counts again. */
  const used = new Map<string, number>();
  const forgetUsed = (vault: string) => { used.delete(vault); };

  const fill = async () => {
    const [fl, ml] = await Promise.all([backend.listFolders(), backend.listMeta()]);
    folders.clear();
    // another tab may have written: count again
    used.clear();
    for (const f of fl) folders.set(folderKey(f.vault, f.pathPrefix), f);
    caps.clear();
    disabled.clear();
    for (const [k, v] of Object.entries(ml)) {
      if (k.startsWith(CAP_PREFIX) && typeof v === "number" && Number.isFinite(v) && v > 0) {
        caps.set(k.slice(CAP_PREFIX.length), v);
      } else if (k.startsWith(DISABLED_PREFIX) && v === true) {
        disabled.add(k.slice(DISABLED_PREFIX.length));
      }
    }
    tell();
  };

  backend.shared?.listen(() => { void fill().catch(() => {}); });

  const normalizePrefix = (p: string): string => {
    const sp = safePrefix(p);
    if (!sp) throw new Error(`Invalid kept folder prefix: ${p}`);
    return sp;
  };

  /** The checked puts of one vault, one at a time: two syncs never both fit in the room left for one. */
  const chains = new Map<string, Promise<unknown>>();
  const oneAtATime = <T,>(vault: string, f: () => Promise<T>): Promise<T> => {
    const run = (chains.get(vault) ?? Promise.resolve()).then(f, f);
    chains.set(vault, run.catch(() => {}));
    return run;
  };

  /** Total bytes currently stored for a vault (records + files). */
  async function vaultUsedBytes(vault: string): Promise<number> {
    const have = used.get(vault);
    if (have !== undefined) return have;
    const [recs, files] = await Promise.all([backend.listRecords(vault), backend.listFileMetas(vault)]);
    let total = 0;
    for (const r of recs) total += r.byteSize;
    for (const f of files) total += f.size;
    used.set(vault, total);
    return total;
  }

  /** Whether a kept folder (of this hub) still holds `path`: a put that lands after its folder went is taken back.
   *  `unlocked`: and one not locked (nothing new is written into a locked folder; what is there stays). */
  const stillKept = (vault: string, who: string, path: string, unlocked = false) =>
    [...folders.values()].some((f) => f.vault === vault && f.who === who && (!unlocked || f.state !== "locked") && inScope([f.pathPrefix], path));

  /** Recompute itemCount and byteSize for every kept folder in `vault`. */
  async function recomputeVaultStats(vault: string): Promise<void> {
    const vaultFolders = [...folders.values()].filter((f) => f.vault === vault);
    if (!vaultFolders.length) return;
    const [recs, files] = await Promise.all([backend.listRecords(vault), backend.listFileMetas(vault)]);
    const filesByRecord = new Map<string, number>();
    for (const f of files) filesByRecord.set(f.recordId, (filesByRecord.get(f.recordId) ?? 0) + f.size);
    for (const folder of vaultFolders) {
      let itemCount = 0;
      let byteSize = 0;
      for (const r of recs) {
        if (r.who === folder.who && inScope([folder.pathPrefix], r.path)) {
          itemCount++;
          byteSize += r.byteSize + (filesByRecord.get(r.id) ?? 0);
        }
      }
      if (folder.itemCount !== itemCount || folder.byteSize !== byteSize) {
        const updated: KeptFolder = { ...folder, itemCount, byteSize };
        folders.set(folderKey(vault, folder.pathPrefix), updated);
        await backend.putFolder(updated);
      }
    }
    backend.shared?.tell();
    tell();
  }

  /** A folder with one keeper fewer, its files mode worked out from those left. */
  const withoutKeeper = (f: KeptFolder, keeper: string): KeptFolder => {
    const keeperFiles = keeperFilesOf(f);
    delete keeperFiles[keeper];
    return { ...f, keepers: f.keepers.filter((x) => x !== keeper), keeperFiles, filesMode: filesModeOf(keeperFiles) };
  };

  /** Drop records and files in `vault` not covered by any remaining kept folder. */
  async function pruneVault(vault: string): Promise<void> {
    const vaultFolders = [...folders.values()].filter((f) => f.vault === vault);
    forgetUsed(vault);
    const [recs, files] = await Promise.all([backend.listRecords(vault), backend.listFileMetas(vault)]);
    const keptRecordIds = new Set<string>();
    const keptFileRecords = new Set<string>();
    for (const r of recs) {
      const covering = vaultFolders.filter((f) => f.who === r.who && inScope([f.pathPrefix], r.path));
      if (!covering.length) {
        await backend.dropRecord(vault, r.id);
      } else {
        keptRecordIds.add(r.id);
        if (covering.some((f) => f.filesMode === "all")) keptFileRecords.add(r.id);
      }
    }
    for (const f of files) {
      if (!keptRecordIds.has(f.recordId) || !keptFileRecords.has(f.recordId)) {
        await backend.dropFile(vault, f.recordId, f.path);
      }
    }
    forgetUsed(vault);
    await recomputeVaultStats(vault);
  }

  const store = {
    backend,
    ready(): Promise<void> {
      return (loaded ??= fill().catch((e: unknown) => { loaded = null; throw e; }));
    },
    async reload(): Promise<void> {
      await fill();
      loaded = Promise.resolve();
    },
    subscribe(cb: () => void): () => void {
      listeners.add(cb);
      return () => { listeners.delete(cb); };
    },
    version: () => version,

    // ── Caps ──
    getCap(vault: string): number {
      return caps.get(vault) ?? defaultCap();
    },
    hasCustomCap(vault: string): boolean {
      return caps.has(vault);
    },
    async setCap(vault: string, bytes: number | null): Promise<void> {
      await store.ready();
      if (bytes === null) {
        caps.delete(vault);
        await backend.dropMeta(`${CAP_PREFIX}${vault}`);
      } else {
        const clamped = Math.max(1024 * 1024, Math.floor(bytes));
        caps.set(vault, clamped);
        await backend.putMeta(`${CAP_PREFIX}${vault}`, clamped);
      }
      backend.shared?.tell();
      tell();
    },

    // ── Disabled manifest auto-keep toggles ──
    isManifestKeepDisabled(subject: string, pathPrefix: string): boolean {
      const sp = safePrefix(pathPrefix);
      return sp ? disabled.has(`${subject}\u0000${sp}`) : false;
    },
    async setManifestKeepDisabled(subject: string, pathPrefix: string, off: boolean): Promise<void> {
      await store.ready();
      const sp = normalizePrefix(pathPrefix);
      const id = `${subject}\u0000${sp}`;
      if (off) {
        disabled.add(id);
        await backend.putMeta(disabledKey(subject, sp), true);
      } else {
        disabled.delete(id);
        await backend.dropMeta(disabledKey(subject, sp));
      }
      backend.shared?.tell();
      tell();
    },

    /** The folders the person turned off for this keeper (an applet), on this device. */
    disabledFor(subject: string): string[] {
      return [...disabled].filter((id) => id.startsWith(`${subject}\u0000`)).map((id) => id.slice(subject.length + 1));
    },

    // ── Folders ──
    allFolders(): KeptFolder[] {
      return [...folders.values()].sort((a, b) => a.vault.localeCompare(b.vault) || a.pathPrefix.localeCompare(b.pathPrefix));
    },
    foldersForVault(vault: string): KeptFolder[] {
      return [...folders.values()]
        .filter((f) => f.vault === vault)
        .sort((a, b) => a.pathPrefix.localeCompare(b.pathPrefix));
    },
    getFolder(vault: string, pathPrefix: string): KeptFolder | null {
      const sp = safePrefix(pathPrefix);
      return sp ? (folders.get(folderKey(vault, sp)) ?? null) : null;
    },

    /** Whether `pathPrefix` (or a parent of it) is actively kept (and NOT locked) for `vault` and `who`. */
    coveringFolder(vault: string, who: string, pathOrPrefix: string): KeptFolder | null {
      for (const f of folders.values()) {
        if (f.vault !== vault || f.who !== who || f.state === "locked") continue;
        if (pathOrPrefix.endsWith("/")) {
          if (pathOrPrefix.startsWith(f.pathPrefix)) return f;
        } else if (inScope([f.pathPrefix], pathOrPrefix)) {
          return f;
        }
      }
      return null;
    },

    /** Whether kept folders (not locked, and synced at least once) cover every requested folder prefix. A folder kept
     *  but not yet read from the hub covers nothing: until then the Tier-1 copies answer, as before it was kept. */
    /** `whole`: and read whole at its last sync, so a record it lacks isn't there (what a lookup's "none" rests on); a
     *  list from a folder paused at the limit is what it holds. */
    hasUnlockedCoverage(vault: string, who: string, prefixes: readonly string[], whole = false): boolean {
      if (!prefixes.length) return false;
      return prefixes.every((p) => [...folders.values()].some((f) =>
        f.vault === vault && f.who === who && f.state !== "locked" && f.syncedAt !== null && (!whole || f.complete === true) &&
        (p.endsWith("/") ? p.startsWith(f.pathPrefix) : inScope([f.pathPrefix], p))));
    },

    /** Mark a folder as kept by `keeper` (applet subject or `"user"`). Never evicts other folders. */
    async keepFolder(o: { vault: string; who: string; pathPrefix: string; filesMode: FilesMode; keeper: string }): Promise<KeptFolder> {
      await store.ready();
      const pathPrefix = normalizePrefix(o.pathPrefix);
      const k = folderKey(o.vault, pathPrefix);
      const existing = folders.get(k);
      let next: KeptFolder;
      if (existing && existing.who === o.who) {
        const keepers = existing.keepers.includes(o.keeper) ? existing.keepers : [...existing.keepers, o.keeper];
        const keeperFiles = { ...keeperFilesOf(existing), [o.keeper]: o.filesMode };
        const filesMode = filesModeOf(keeperFiles);
        const state = existing.state === "locked" ? "locked" : existing.filesMode !== filesMode ? "syncing" : existing.state;
        next = { ...existing, keepers, keeperFiles, filesMode, state };
      } else {
        // Different hub origin or brand-new folder
        if (existing && existing.who !== o.who) {
          // the other hub's copies go with its folder: nothing unserved counts against the limit
          folders.delete(k);
          await backend.dropFolder(o.vault, pathPrefix);
          await pruneVault(o.vault);
        }
        next = {
          vault: o.vault,
          who: o.who,
          pathPrefix,
          filesMode: o.filesMode,
          syncedAt: null,
          byteSize: 0,
          itemCount: 0,
          skippedFiles: [],
          state: "syncing",
          keepers: [o.keeper],
          keeperFiles: { [o.keeper]: o.filesMode },
          lastError: null,
        };
      }
      folders.set(k, next);
      await backend.putFolder(next);
      backend.shared?.tell();
      tell();
      return next;
    },

    /** Update folder metadata (e.g. during/after sync). */
    async updateFolder(vault: string, pathPrefix: string, patch: Partial<Omit<KeptFolder, "vault" | "pathPrefix">>): Promise<KeptFolder | null> {
      await store.ready();
      const sp = normalizePrefix(pathPrefix);
      const k = folderKey(vault, sp);
      const cur = folders.get(k);
      if (!cur) return null;
      // a lock is lifted only by unlockVault (a sign-in again): a sync that ran meanwhile doesn't lift it
      const next: KeptFolder = { ...cur, ...patch, ...(cur.state === "locked" ? { state: "locked" as const } : {}) };
      folders.set(k, next);
      await backend.putFolder(next);
      backend.shared?.tell();
      tell();
      return next;
    },

    /** Remove one keeper from one folder; removes the folder & prunes bytes only if no keepers remain. */
    async unkeepFolder(vault: string, pathPrefix: string, keeper: string): Promise<boolean> {
      await store.ready();
      const sp = normalizePrefix(pathPrefix);
      const k = folderKey(vault, sp);
      const cur = folders.get(k);
      if (!cur) return false;
      const keepers = cur.keepers.filter((x) => x !== keeper);
      if (keepers.length > 0) {
        const next = withoutKeeper(cur, keeper);
        folders.set(k, next);
        await backend.putFolder(next);
        // the one that asked for files went: its files go too
        if (next.filesMode !== cur.filesMode) await pruneVault(vault);
        backend.shared?.tell();
        tell();
        return false;
      }
      folders.delete(k);
      await backend.dropFolder(vault, sp);
      await pruneVault(vault);
      backend.shared?.tell();
      tell();
      return true;
    },

    /** Remove a keeper from ALL folders in a vault (applet revoke!). Keeps folders shared with other keepers. */
    async removeKeeper(vault: string, keeper: string): Promise<string[]> {
      await store.ready();
      const removed: string[] = [];
      let changed = false;
      let filesDropped = false;
      for (const f of [...folders.values()]) {
        if (f.vault !== vault || !f.keepers.includes(keeper)) continue;
        changed = true;
        const keepers = f.keepers.filter((x) => x !== keeper);
        if (keepers.length > 0) {
          const next = withoutKeeper(f, keeper);
          folders.set(folderKey(vault, f.pathPrefix), next);
          await backend.putFolder(next);
          if (next.filesMode !== f.filesMode) filesDropped = true;
        } else {
          folders.delete(folderKey(vault, f.pathPrefix));
          await backend.dropFolder(vault, f.pathPrefix);
          removed.push(f.pathPrefix);
        }
      }
      // Also clear any disabled-toggle entries for this revoked keeper
      for (const id of [...disabled]) {
        if (id.startsWith(`${keeper}\u0000`)) {
          disabled.delete(id);
          await backend.dropMeta(`${DISABLED_PREFIX}${id}`);
        }
      }
      if (removed.length || filesDropped) await pruneVault(vault);
      if (changed) {
        backend.shared?.tell();
        tell();
      }
      return removed;
    },

    /** Force-remove a folder from this device regardless of keepers (Settings → Storage "Remove from this device"). */
    async removeFolderFromDevice(vault: string, pathPrefix: string): Promise<void> {
      await store.ready();
      const sp = normalizePrefix(pathPrefix);
      const k = folderKey(vault, sp);
      const cur = folders.get(k);
      // Mark manifest keeps disabled for any applet keepers so re-opening doesn't silently re-download
      if (cur) {
        for (const keeper of cur.keepers) {
          if (keeper !== USER_KEEPER) {
            disabled.add(`${keeper}\u0000${sp}`);
            await backend.putMeta(disabledKey(keeper, sp), true);
          }
        }
      }
      folders.delete(k);
      await backend.dropFolder(vault, sp);
      await pruneVault(vault);
      backend.shared?.tell();
      tell();
    },

    /** Every kept folder of a vault off this device, at the person's ask (Settings → Storage): as removing each one,
     *  so an applet's declared keeps don't bring them back. Sign-out is `wipeVault`. */
    async removeVaultFromDevice(vault: string): Promise<void> {
      await store.ready();
      for (const f of [...folders.values()]) if (f.vault === vault) await store.removeFolderFromDevice(vault, f.pathPrefix);
    },

    // ── Records & Files (cap-enforced, never evicting) ──
    async listRecords(vault: string, who?: string): Promise<KeptRecord[]> {
      await store.ready();
      const all = await backend.listRecords(vault);
      return who ? all.filter((r) => r.who === who) : all;
    },

    async getRecord(vault: string, id: string, who?: string): Promise<KeptRecord | null> {
      await store.ready();
      const r = await backend.getRecord(vault, id);
      if (!r || (who && r.who !== who)) return null;
      return r;
    },

    /** Put a record respecting the per-vault cap (never evicting existing kept data). */
    async putRecordChecked(record: KeptRecord): Promise<PutResult> {
      await store.ready();
      return oneAtATime(record.vault, async (): Promise<PutResult> => {
      const cap = store.getCap(record.vault);
      const [usedNow, prev] = await Promise.all([vaultUsedBytes(record.vault), backend.getRecord(record.vault, record.id)]);
      const delta = record.byteSize - (prev?.byteSize ?? 0);
      if (!stillKept(record.vault, record.who, record.path, true)) return "gone";
      if (delta > 0 && usedNow + delta > cap) return "cap";
      await backend.putRecord(record);
      // its folder went while it was written (unkept, removed, signed out): taken back, so nothing outlives its folder
      if (!stillKept(record.vault, record.who, record.path)) { await backend.dropRecord(record.vault, record.id); forgetUsed(record.vault); return "gone"; }
      if (used.has(record.vault)) used.set(record.vault, (used.get(record.vault) ?? 0) + delta);
      return "ok";
      });
    },

    async dropRecord(vault: string, id: string): Promise<void> {
      await store.ready();
      forgetUsed(vault);
      await backend.dropRecord(vault, id);
      const files = await backend.listFileMetas(vault);
      for (const f of files) if (f.recordId === id) await backend.dropFile(vault, id, f.path);
    },

    async listFileMetas(vault: string): Promise<KeptFileMeta[]> {
      await store.ready();
      return backend.listFileMetas(vault);
    },

    async getFile(vault: string, recordId: string, path: string, who?: string): Promise<KeptFileEntry | null> {
      await store.ready();
      const f = await backend.getFile(vault, recordId, path);
      if (!f || (who && f.who !== who)) return null;
      return f;
    },

    /** Put an attachment file enforcing the 100 MB single-file cap AND the per-vault cap (never evicting).
     *  `recordPath`: where its record is, so a file whose folder went meanwhile isn't kept. */
    async putFileChecked(file: KeptFileEntry, recordPath: string): Promise<PutResult> {
      await store.ready();
      const actualSize = file.bytes.byteLength;
      if (actualSize > SINGLE_FILE_CAP || file.size > SINGLE_FILE_CAP) return "over_file_cap";
      return oneAtATime(file.vault, async (): Promise<PutResult> => {
      if (!stillKept(file.vault, file.who, recordPath, true)) return "gone";
      const cap = store.getCap(file.vault);
      const usedNow = await vaultUsedBytes(file.vault);
      const prev = await backend.getFileMeta(file.vault, file.recordId, file.path);
      const delta = actualSize - (prev?.size ?? 0);
      if (delta > 0 && usedNow + delta > cap) return "cap";
      await backend.putFile({ ...file, size: actualSize, syncedAt: file.syncedAt || now() });
      if (!stillKept(file.vault, file.who, recordPath)) { await backend.dropFile(file.vault, file.recordId, file.path); forgetUsed(file.vault); return "gone"; }
      if (used.has(file.vault)) used.set(file.vault, (used.get(file.vault) ?? 0) + delta);
      return "ok";
      });
    },

    async dropFile(vault: string, recordId: string, path: string): Promise<void> {
      await store.ready();
      forgetUsed(vault);
      await backend.dropFile(vault, recordId, path);
    },

    vaultUsedBytes,
    recomputeVaultStats,
    pruneVault,

    // ── Lifecycle boundaries (§4.1) ──

    /** Lock all kept folders for a vault (own vault after 401/403): bytes stay on disk, NOT served until sign-in. */
    async lockVault(vault: string): Promise<void> {
      await store.ready();
      let changed = false;
      for (const f of [...folders.values()]) {
        if (f.vault !== vault || f.state === "locked") continue;
        changed = true;
        const next: KeptFolder = { ...f, state: "locked" };
        folders.set(folderKey(vault, f.pathPrefix), next);
        await backend.putFolder(next);
      }
      if (changed) {
        backend.shared?.tell();
        tell();
      }
    },

    /** Unlock all kept folders for a vault after the user signs in again. */
    async unlockVault(vault: string): Promise<boolean> {
      await store.ready();
      let unlocked = false;
      for (const f of [...folders.values()]) {
        if (f.vault !== vault || f.state !== "locked") continue;
        unlocked = true;
        const next: KeptFolder = { ...f, state: !f.syncedAt ? "syncing" : f.skippedFiles.some((s) => s.reason === "vault_cap") ? "paused_cap" : "ready" };
        folders.set(folderKey(vault, f.pathPrefix), next);
        await backend.putFolder(next);
      }
      if (unlocked) {
        backend.shared?.tell();
        tell();
      }
      return unlocked;
    },

    /** Wipe ALL kept folders, kept records, and kept files for a vault (sign-out, or shared vault 401/403). */
    async wipeVault(vault: string): Promise<void> {
      await store.ready();
      forgetUsed(vault);
      for (const [k, f] of [...folders.entries()]) {
        if (f.vault === vault) folders.delete(k);
      }
      // Also clear per-vault storage cap and disabled toggles for subjects in this vault
      caps.delete(vault);
      await backend.dropMeta(`${CAP_PREFIX}${vault}`);
      for (const id of [...disabled]) {
        if (id.startsWith(`${vault}\u0000`)) {
          disabled.delete(id);
          await backend.dropMeta(`${DISABLED_PREFIX}${id}`);
        }
      }
      await backend.dropVault(vault);
      forgetUsed(vault);
      backend.shared?.tell();
      tell();
    },
  };

  return store;
}

export type KeptStore = ReturnType<typeof createKeptStore>;

let device: KeptStore | null = null;
/** This device's Tier-2 kept record & file store: one for the whole app. */
export const deviceKept = (): KeptStore =>
  (device ??= createKeptStore(typeof indexedDB === "undefined" ? memoryKeptBackend() : browserKeptBackend()));
/** Tests: replace the device kept store. */
export const setDeviceKept = (s: KeptStore | null) => { device = s; };
