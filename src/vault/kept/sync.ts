// Event-driven sync engine for Tier-2 kept folders (T-679 Phase 2 Slice 1).
// No polling: syncs when a folder is marked kept, when online reconnects, on app focus / visibility,
// when a hub answers or a vault write/outbox flush lands, and via live subscriptions while online.
//
// Invariants:
// - Never silently evicts existing kept folders/files when the per-vault cap is reached; stops adding
//   new items, marks the folder `paused_cap`, and lists skipped items.
// - Enforces the 100 MB single-file cap: files > 100 MB are skipped and listed in `skippedFiles`.
// - A 401/403 on one of its reads is that folder's error, kept as `lastError`: it never locks or wipes. Only the hub
//   refusing the sign-in itself (a refused token refresh, client.ts `refreshOnce`) does (lifecycle.ts).

import { inScope } from "../../applet/contract";
import { storagePath } from "../../applet/files";
import type { VaultNote } from "../../applet/modules/vault";
import { SINGLE_FILE_CAP, folderKey, recordByteSize, type KeptAttachment, type KeptFolder, type KeptRecord, type SkippedFile } from "./types";
import type { KeptStore } from "./store";

export type SyncAttachmentRow = {
  id?: string | null;
  path?: string | null;
  mimeType?: string | null;
  mime_type?: string | null;
  size?: number | null;
};

/** Minimal hub interface for syncing one vault's kept folders (easily mocked in unit tests). */
export type KeptSyncHub = {
  /** Page records under `pathPrefix` with content + metadata. */
  queryPage(pathPrefix: string, limit: number, offset: number): Promise<VaultNote[]>;
  /** Fetch a single record with content + metadata (for live upsert updates that omit body). */
  getNote(id: string): Promise<VaultNote | null>;
  /** List attachments on a record. */
  listAttachments(recordId: string): Promise<SyncAttachmentRow[]>;
  /** Download an attachment file's bytes + mime type. */
  fetchFile(storagePath: string): Promise<{ bytes: ArrayBuffer; mimeType: string }>;
  /** Optional live subscription for a folder while online. */
  subscribe?(pathPrefix: string, on: (e: { upsert?: VaultNote; remove?: string }) => void): () => void;
};

export type KeptSyncDeps = {
  store: KeptStore;
  /** Resolve a sync hub for a vault key; null when vault is not signed in. */
  hubFor(vaultKey: string): { who: string; hub: KeptSyncHub } | null;
  /** Whether the browser/device is currently online. */
  isOnline?: () => boolean;
  now?: () => number;
  /** Page size when paging a folder from the hub (default 100). */
  pageSize?: number;
};

const MAX_PAGES = 100;

/** A 401/403 from surface-client or fetch: the folder's sync stops there (its error), the rest of the folder isn't read. */
export function isAuthRefusalError(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  const o = e as { status?: unknown; name?: unknown; message?: unknown };
  if (o.status === 401 || o.status === 403) return true;
  if (o.name === "VaultAuthError" || o.name === "VaultPermissionError") return true;
  if (typeof o.message === "string" && /\bfailed \((?:401|403)\)/.test(o.message)) return true;
  return false;
}

function normalizeAttachments(rows: readonly SyncAttachmentRow[]): KeptAttachment[] {
  const out: KeptAttachment[] = [];
  for (const r of rows) {
    if (!r || typeof r.path !== "string") continue;
    const sp = storagePath(r.path);
    if (!sp) continue;
    out.push({
      id: typeof r.id === "string" ? r.id : null,
      path: sp,
      mimeType: typeof r.mimeType === "string" ? r.mimeType : typeof r.mime_type === "string" ? r.mime_type : null,
      size: typeof r.size === "number" && Number.isFinite(r.size) ? r.size : null,
    });
  }
  return out;
}

function noteToKeptRecord(vault: string, who: string, n: VaultNote, attachments: KeptAttachment[], syncedAt: number): KeptRecord | null {
  if (!n || typeof n.id !== "string" || typeof n.path !== "string" || !n.path) return null;
  const types = Array.isArray(n.types) ? n.types.filter((t): t is string => typeof t === "string") : [];
  const tags = Array.isArray(n.tags) ? n.tags.filter((t): t is string => typeof t === "string") : [];
  const fields = n.metadata && typeof n.metadata === "object" && !Array.isArray(n.metadata) ? { ...(n.metadata as Record<string, unknown>) } : {};
  const content = typeof n.content === "string" ? n.content : "";
  const base = {
    vault,
    who,
    id: n.id,
    path: n.path,
    extension: n.extension ?? null,
    version: null,
    bodyRev: typeof n.body_rev === "string" ? n.body_rev : null,
    tags,
    types,
    fields,
    content,
    attachments,
    createdAt: n.createdAt ?? null,
    updatedAt: n.updatedAt ?? null,
    syncedAt,
  };
  return { ...base, byteSize: recordByteSize(base) };
}

export function createKeptSync(deps: KeptSyncDeps) {
  const { store, hubFor } = deps;
  const isOnline = deps.isOnline ?? (() => typeof navigator === "undefined" || navigator.onLine !== false);
  const now = deps.now ?? Date.now;
  const pageSize = deps.pageSize ?? 100;

  /** In-flight sync promises per folder key (`vault\0pathPrefix`). */
  const inflight = new Map<string, Promise<KeptFolder | null>>();
  /** When each folder was last read from the hub, whether or not it went through: what event-triggered syncs measure
   *  freshness by, so a folder that keeps failing isn't read again on every hub answer. */
  const lastTried = new Map<string, number>();
  /** Active live subscriptions per folder key. */
  const watches = new Map<string, () => void>();
  let stopped = false;

  async function syncRecordAttachments(
    vault: string,
    who: string,
    record: KeptRecord,
    hub: KeptSyncHub,
    skipped: SkippedFile[],
  ): Promise<{ hitCap: boolean; gone: boolean }> {
    let hitCap = false;
    const existingFiles = (await store.listFileMetas(vault)).filter((f) => f.recordId === record.id);
    const existingByPath = new Map(existingFiles.map((f) => [f.path, f]));
    const currentPaths = new Set(record.attachments.map((a) => a.path));

    // Remove kept files that are no longer attached to this record
    for (const old of existingFiles) {
      if (!currentPaths.has(old.path)) await store.dropFile(vault, record.id, old.path);
    }

    for (const att of record.attachments) {
      if (att.size !== null && att.size !== undefined && att.size > SINGLE_FILE_CAP) {
        skipped.push({
          recordId: record.id,
          recordPath: record.path,
          path: att.path,
          size: att.size,
          mimeType: att.mimeType ?? null,
          reason: "over_file_cap",
        });
        continue;
      }

      const have = existingByPath.get(att.path);
      if (have && (att.size === null || att.size === undefined || have.size === att.size)) {
        continue;
      }

      if (hitCap) {
        skipped.push({
          recordId: record.id,
          recordPath: record.path,
          path: att.path,
          size: att.size ?? 0,
          mimeType: att.mimeType ?? null,
          reason: "vault_cap",
        });
        continue;
      }

      let fetched: { bytes: ArrayBuffer; mimeType: string };
      try {
        fetched = await hub.fetchFile(att.path);
      } catch {
        // one file the hub won't hand over (refused, gone, no answer) doesn't stop the folder: it is read again next sync
        continue;
      }

      const actualSize = fetched.bytes.byteLength;
      if (actualSize > SINGLE_FILE_CAP) {
        skipped.push({
          recordId: record.id,
          recordPath: record.path,
          path: att.path,
          size: actualSize,
          mimeType: fetched.mimeType || att.mimeType || null,
          reason: "over_file_cap",
        });
        continue;
      }

      const res = await store.putFileChecked({
        vault,
        who,
        recordId: record.id,
        path: att.path,
        mimeType: fetched.mimeType || att.mimeType || "application/octet-stream",
        size: actualSize,
        bytes: fetched.bytes,
        syncedAt: now(),
      }, record.path);

      if (res === "gone") return { hitCap, gone: true };
      if (res === "over_file_cap") {
        skipped.push({
          recordId: record.id,
          recordPath: record.path,
          path: att.path,
          size: actualSize,
          mimeType: fetched.mimeType || att.mimeType || null,
          reason: "over_file_cap",
        });
      } else if (res === "cap") {
        hitCap = true;
        skipped.push({
          recordId: record.id,
          recordPath: record.path,
          path: att.path,
          size: actualSize,
          mimeType: fetched.mimeType || att.mimeType || null,
          reason: "vault_cap",
        });
      }
    }

    return { hitCap, gone: false };
  }

  /** Sync a single kept folder once from the hub. */
  async function syncFolder(vault: string, pathPrefix: string): Promise<KeptFolder | null> {
    await store.ready();
    const key = folderKey(vault, pathPrefix);
    const existing = inflight.get(key);
    if (existing) return existing;

    const run = (async (): Promise<KeptFolder | null> => {
      const folder = store.getFolder(vault, pathPrefix);
      if (!folder || folder.state === "locked" || !isOnline()) return folder;
      const resolved = hubFor(vault);
      if (!resolved || resolved.who !== folder.who) return folder;

      lastTried.set(key, now());
      await store.updateFolder(vault, pathPrefix, { state: "syncing", lastError: null });
      const { hub, who } = resolved;
      const skipped: SkippedFile[] = [];
      const seenIds = new Set<string>();
      let hitCap = false;

      try {
        // Page the folder from the hub. `whole`: every page was read (one came back short), so what isn't listed is gone
        const fetchedNotes: VaultNote[] = [];
        let whole = false;
        for (let page = 0; page < MAX_PAGES; page++) {
          const offset = page * pageSize;
          const rows = await hub.queryPage(pathPrefix, pageSize, offset);
          for (const n of rows) {
            if (!n || typeof n.id !== "string" || typeof n.path !== "string" || seenIds.has(n.id)) continue;
            if (!inScope([pathPrefix], n.path)) continue;
            seenIds.add(n.id);
            fetchedNotes.push(n);
          }
          if (rows.length < pageSize) { whole = true; break; }
        }

        const syncedAt = now();
        // Upsert each record (checking cap — never silently evicting!)
        for (const n of fetchedNotes) {
          let attachments: KeptAttachment[] = [];
          if (folder.filesMode === "all") {
            try {
              const rawAtts = await hub.listAttachments(n.id);
              attachments = normalizeAttachments(rawAtts);
            } catch {
              // its file list unread this time: the record is kept, its files are read next sync
              attachments = [];
            }
          }
          const rec = noteToKeptRecord(vault, who, n, attachments, syncedAt);
          if (!rec) continue;

          if (hitCap) {
            skipped.push({
              recordId: rec.id,
              recordPath: rec.path,
              path: rec.path,
              size: rec.byteSize,
              reason: "vault_cap",
            });
            continue;
          }

          const putRes = await store.putRecordChecked(rec);
          // the folder went while it was read (unkept, removed, signed out): nothing more is kept for it
          if (putRes === "gone") return store.getFolder(vault, pathPrefix);
          if (putRes === "cap") {
            hitCap = true;
            skipped.push({
              recordId: rec.id,
              recordPath: rec.path,
              path: rec.path,
              size: rec.byteSize,
              reason: "vault_cap",
            });
            continue;
          }

          if (folder.filesMode === "all" && rec.attachments.length > 0) {
            const attRes = await syncRecordAttachments(vault, who, rec, hub, skipped);
            if (attRes.gone) return store.getFolder(vault, pathPrefix);
            if (attRes.hitCap) hitCap = true;
          }
        }

        // Remove stale records under this folder that no longer exist on the hub (unless covered by another kept folder)
        const currentFolder = store.getFolder(vault, pathPrefix);
        if (!currentFolder || currentFolder.state === "locked") return currentFolder;

        const allStored = whole ? await store.listRecords(vault, who) : [];
        const otherFolders = store.foldersForVault(vault).filter((f) => f.pathPrefix !== pathPrefix && f.who === who);
        for (const stored of allStored) {
          if (!inScope([pathPrefix], stored.path)) continue;
          if (seenIds.has(stored.id)) continue;
          // Keep if another kept folder covers it
          if (otherFolders.some((f) => inScope([f.pathPrefix], stored.path))) continue;
          // not listed may be moved, not gone: one changed while the pages were read moves to a page already read. Asked
          // for itself: gone (or out of the folder) is dropped; still there is kept as it is now; no answer keeps it
          let current: VaultNote | null;
          try { current = await hub.getNote(stored.id); } catch { continue; }
          if (current && typeof current.path === "string" && inScope([pathPrefix], current.path)) {
            const again = noteToKeptRecord(vault, who, current, stored.attachments, syncedAt);
            if (again && (await store.putRecordChecked(again)) === "gone") return store.getFolder(vault, pathPrefix);
            continue;
          }
          await store.dropRecord(vault, stored.id);
        }

        await store.recomputeVaultStats(vault);
        const updated = await store.updateFolder(vault, pathPrefix, {
          syncedAt,
          complete: whole && !skipped.some((s) => s.path === s.recordPath),
          skippedFiles: skipped,
          state: hitCap ? "paused_cap" : "ready",
          lastError: null,
        });
        ensureWatch(vault, pathPrefix);
        return updated;
      } catch (e) {
        // A refusal of one read (a share that doesn't reach this folder, a file the hub won't hand over) or no answer:
        // what was kept stays (never evicted), the error is said on the folder. A refused sign-in is the refresh's to
        // judge (client.ts refreshOnce → lifecycle.ts), not one read's.
        if (isAuthRefusalError(e)) stopWatch(vault, pathPrefix);
        // Network / transient failure: keep whatever we had (never evict!), restore previous synced state
        const cur = store.getFolder(vault, pathPrefix);
        if (!cur || cur.state === "locked") return cur;
        return store.updateFolder(vault, pathPrefix, {
          state: cur.syncedAt ? (cur.skippedFiles.some((s) => s.reason === "vault_cap") ? "paused_cap" : "ready") : "syncing",
          lastError: e instanceof Error ? e.message : String(e),
        });
      }
    })().finally(() => {
      inflight.delete(key);
    });

    inflight.set(key, run);
    return run;
  }

  /** Maintain a live subscription for one kept folder while online (no polling). */
  function ensureWatch(vault: string, pathPrefix: string): void {
    if (stopped || !isOnline()) return;
    const key = folderKey(vault, pathPrefix);
    if (watches.has(key)) return;
    const folder = store.getFolder(vault, pathPrefix);
    if (!folder || folder.state === "locked") return;
    const resolved = hubFor(vault);
    if (!resolved || resolved.who !== folder.who || !resolved.hub.subscribe) return;

    const { hub, who } = resolved;
    const sub = hub.subscribe;
    if (!sub) return;
    try {
      const unsub = sub(pathPrefix, (ev) => {
        void (async () => {
          const cur = store.getFolder(vault, pathPrefix);
          if (!cur || cur.state === "locked") {
            stopWatch(vault, pathPrefix);
            return;
          }
          if (ev.remove) {
            const otherFolders = store.foldersForVault(vault).filter((f) => f.pathPrefix !== pathPrefix && f.who === who);
            const rec = await store.getRecord(vault, ev.remove, who);
            if (rec && !otherFolders.some((f) => inScope([f.pathPrefix], rec.path))) {
              await store.dropRecord(vault, ev.remove);
              await store.recomputeVaultStats(vault);
            }
          } else if (ev.upsert && ev.upsert.id) {
            const full = ev.upsert.content !== undefined ? ev.upsert : await hub.getNote(ev.upsert.id).catch(() => undefined);
            // unread (no answer): the folder no longer holds all there is, until its next sync
            if (full === undefined) { await store.updateFolder(vault, pathPrefix, { complete: false }); return; }
            if (!full || !full.path) return;
            if (!inScope([pathPrefix], full.path)) {
              // moved out of the folder: its copy here goes, unless another kept folder holds where it went
              const was = await store.getRecord(vault, full.id, who);
              const elsewhere = store.foldersForVault(vault).some((f) => f.who === who && f.pathPrefix !== pathPrefix && inScope([f.pathPrefix], full.path!));
              if (was && inScope([pathPrefix], was.path) && !elsewhere) { await store.dropRecord(vault, full.id); await store.recomputeVaultStats(vault); }
              return;
            }
            const atts = cur.filesMode === "all" ? normalizeAttachments(await hub.listAttachments(full.id).catch(() => [])) : [];
            const keptRec = noteToKeptRecord(vault, who, full, atts, now());
            if (!keptRec) return;
            const res = await store.putRecordChecked(keptRec);
            if (res === "gone") { stopWatch(vault, pathPrefix); return; }
            if (res === "cap") {
              // left out for the limit: listed, and the folder no longer says it holds all there is
              const now0 = store.getFolder(vault, pathPrefix);
              await store.updateFolder(vault, pathPrefix, {
                state: "paused_cap",
                complete: false,
                skippedFiles: [...(now0?.skippedFiles ?? []).filter((s) => s.recordId !== keptRec.id), { recordId: keptRec.id, recordPath: keptRec.path, path: keptRec.path, size: keptRec.byteSize, reason: "vault_cap" }],
              });
              return;
            }
            if (cur.filesMode === "all" && keptRec.attachments.length > 0) {
              const skipped = [...cur.skippedFiles.filter((s) => s.recordId !== keptRec.id)];
              const attRes = await syncRecordAttachments(vault, who, keptRec, hub, skipped);
              await store.updateFolder(vault, pathPrefix, {
                syncedAt: now(),
                skippedFiles: skipped,
                state: attRes.hitCap ? "paused_cap" : "ready",
              });
            } else {
              await store.updateFolder(vault, pathPrefix, { syncedAt: now() });
            }
            await store.recomputeVaultStats(vault);
          }
        })().catch(() => {});
      });
      watches.set(key, unsub);
    } catch {
      /* live subscription unsupported or failed — event-driven sync still covers it */
    }
  }

  function stopWatch(vault: string, pathPrefix: string): void {
    const key = folderKey(vault, pathPrefix);
    const unsub = watches.get(key);
    if (unsub) {
      watches.delete(key);
      try { unsub(); } catch { /* ignore */ }
    }
  }

  function stopVaultWatches(vault: string): void {
    for (const [k, unsub] of [...watches.entries()]) {
      if (k.startsWith(`${vault}\u0000`)) {
        watches.delete(k);
        try { unsub(); } catch { /* ignore */ }
      }
    }
  }

  /** Sync all unlocked kept folders (optionally filtered to one vault). `fresherThan`: skip a folder synced less than
   *  this many ms ago (the app coming to the front, a hub answering again: events that come in bursts; the live
   *  subscription keeps a synced folder current between them). */
  async function syncAll(vault?: string, fresherThan = 0): Promise<void> {
    await store.ready();
    if (!isOnline()) return;
    const list = vault ? store.foldersForVault(vault) : store.allFolders();
    for (const f of list) {
      if (f.state === "locked") continue;
      // fresh enough: only its live subscription is made sure of (after a restart there is none yet)
      const last = Math.max(f.syncedAt ?? 0, lastTried.get(folderKey(f.vault, f.pathPrefix)) ?? 0);
      if (fresherThan > 0 && last > 0 && now() - last < fresherThan) { ensureWatch(f.vault, f.pathPrefix); continue; }
      await syncFolder(f.vault, f.pathPrefix);
    }
  }

  function stop(): void {
    stopped = true;
    for (const unsub of watches.values()) {
      try { unsub(); } catch { /* ignore */ }
    }
    watches.clear();
  }

  return {
    syncFolder,
    syncAll,
    stopWatch,
    stopVaultWatches,
    stop,
  };
}

export type KeptSync = ReturnType<typeof createKeptSync>;
