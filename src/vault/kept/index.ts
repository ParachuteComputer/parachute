// Shell-owned coordinator for Tier-2 kept folders (T-679 Phase 2 Slice 1):
// wires the kept store, event-driven sync engine, lifecycle boundaries (sign-out wipe,
// 401/403 own-vault lock vs shared-vault wipe, applet revoke cleanup), and the applet bridge helper.

import { folderWithin, safePrefix } from "../../applet/contract";
import { canSealedAppletRead } from "../../applet/tiers";
import { clientFor, onHubAnswered } from "../client";
import { findVault, listVaults, originOf, subscribeVaults, type VaultRecord } from "../store";
import type { VaultNote } from "../../applet/modules/vault";
import { deviceKept, type KeptStore } from "./store";
import { createKeptSync, type KeptSync, type KeptSyncHub, type SyncAttachmentRow } from "./sync";
import { registerKeptWatchStoppers } from "./lifecycle";
import { type FilesMode, type KeptFolder, type SkippedFile } from "./types";

export * from "./types";
export * from "./store";
export * from "./query";
export * from "./sync";
export * from "./lifecycle";
export * from "./localReads";

/** Public status shape returned to applets (`vault.keep`, `vault.kept`). */
export type KeptFolderStatus = {
  pathPrefix: string;
  files: FilesMode;
  state: KeptFolder["state"];
  syncedAt: number | null;
  itemCount: number;
  byteSize: number;
  skippedFiles: SkippedFile[];
  /** what went wrong at its last sync (no answer, a read refused), null when it went through */
  lastError: string | null;
};

export function toKeptStatus(f: KeptFolder): KeptFolderStatus {
  return {
    pathPrefix: f.pathPrefix,
    files: f.filesMode,
    state: f.state,
    syncedAt: f.syncedAt,
    itemCount: f.itemCount,
    byteSize: f.byteSize,
    skippedFiles: f.skippedFiles.map((s) => ({ ...s })),
    lastError: f.lastError ?? null,
  };
}

/** Build a `KeptSyncHub` backed by `clientFor(rec)`. */
function syncHubForVault(rec: VaultRecord): KeptSyncHub {
  const c = clientFor(rec);
  return {
    queryPage: async (pathPrefix, limit, offset) => {
      const p = new URLSearchParams({
        path_prefix: pathPrefix,
        include_metadata: "true",
        include_content: "true",
        order_by: "updated_at",
        sort: "desc",
        limit: String(limit),
      });
      if (offset > 0) p.set("offset", String(offset));
      return (await c.queryNotes(p)) as unknown as VaultNote[];
    },
    getNote: async (id) => {
      const n = await c.getNote(id);
      return (n as unknown as VaultNote) ?? null;
    },
    listAttachments: async (recordId) => {
      const rows = await c.listAttachments(recordId);
      return Array.isArray(rows) ? (rows as SyncAttachmentRow[]) : [];
    },
    fetchFile: async (path) => {
      const blob = await c.fetchAttachmentBlob(`/api/storage/${path.split("/").map(encodeURIComponent).join("/")}`);
      return { bytes: await blob.arrayBuffer(), mimeType: blob.type || "application/octet-stream" };
    },
    subscribe: (pathPrefix, on) =>
      c.subscribe(
        { pathPrefix, includeContent: false },
        {
          onSnapshot: () => {},
          onUpsert: (n: unknown) => on({ upsert: n as VaultNote }),
          onRemove: (id: string) => on({ remove: id }),
        },
      ),
  };
}

let syncEngine: KeptSync | null = null;
const seenTokens = new Map<string, string>();
let unsubs: (() => void)[] = [];

/** Event-triggered syncs (the app to the front, back online, a hub answering) skip a folder synced this recently. */
const EVENT_SYNC_FRESH_MS = 60_000;

/** Start the shell-owned event-driven kept-folder sync engine once for the life of the app. */
export function startKept(store: KeptStore = deviceKept()): KeptSync {
  if (syncEngine) return syncEngine;
  const engine = createKeptSync({
    store,
    hubFor: (vaultKey) => {
      const rec = findVault(vaultKey);
      if (!rec) return null;
      return { who: originOf(rec.issuer), hub: syncHubForVault(rec) };
    },
  });
  syncEngine = engine;
  registerKeptWatchStoppers(
    (vaultKey) => engine.stopVaultWatches(vaultKey),
    (vaultKey, pathPrefix) => engine.stopWatch(vaultKey, pathPrefix),
  );

  for (const v of listVaults()) seenTokens.set(v.key, v.accessToken);

  if (typeof window !== "undefined") {
    const onOnline = () => { void engine.syncAll(undefined, EVENT_SYNC_FRESH_MS); };
    const onFocus = () => { void engine.syncAll(undefined, EVENT_SYNC_FRESH_MS); };
    const onVisible = () => { if (document.visibilityState === "visible") void engine.syncAll(undefined, EVENT_SYNC_FRESH_MS); };
    window.addEventListener("online", onOnline);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    unsubs.push(() => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
    });
  }

  // a hub answering again (without polling): its folders not synced lately are read
  unsubs.push(
    onHubAnswered((key) => {
      if (!store.foldersForVault(key).some((f) => f.state !== "locked")) return;
      void engine.syncAll(key, EVENT_SYNC_FRESH_MS);
    }),
  );

  // When a vault's sign-in is renewed (new accessToken), unlock locked folders and sync
  unsubs.push(
    subscribeVaults(() => {
      for (const v of listVaults()) {
        if (seenTokens.get(v.key) === v.accessToken) continue;
        seenTokens.set(v.key, v.accessToken);
        void store.unlockVault(v.key).then((unlocked) => {
          if (unlocked) void engine.syncAll(v.key);
        }, () => { /* the store busy: unlocked at the next sign-in */ });
      }
    }),
  );

  // an applet's keeps go when it is taken back (lifecycle.ts revokeAppletKept, beside forgetSaved), not on every grant
  // change: a grant dropped for new code, or one never made (an official applet), keeps its folders
  // what a sign-out began and didn't finish (the app closed, the store busy): a vault no longer on this device keeps nothing
  void store.ready().then(async () => {
    const here = new Set(listVaults().map((v) => v.key));
    for (const v of new Set(store.allFolders().map((f) => f.vault))) if (!here.has(v)) await store.wipeVault(v).catch(() => {});
    void engine.syncAll(undefined, EVENT_SYNC_FRESH_MS);
  }, () => {});

  return engine;
}

export const keptSync = (): KeptSync => syncEngine ?? startKept();

/** Tests: stop the singleton sync engine and clear listeners. */
export function stopKept(): void {
  registerKeptWatchStoppers(null, null);
  syncEngine?.stop();
  syncEngine = null;
  for (const u of unsubs) u();
  unsubs = [];
  seenTokens.clear();
}

/** Keep a folder on this device and trigger an immediate sync. */
export async function keepAndSync(o: {
  rec: VaultRecord;
  pathPrefix: string;
  filesMode: FilesMode;
  keeper: string;
  store?: KeptStore;
}): Promise<KeptFolder> {
  const store = o.store ?? deviceKept();
  const folder = await store.keepFolder({
    vault: o.rec.key,
    who: originOf(o.rec.issuer),
    pathPrefix: o.pathPrefix,
    filesMode: o.filesMode,
    keeper: o.keeper,
  });
  // the device's store is read from the hub now (a test's own store is synced by the test); a folder already read and
  // unchanged is kept current by its live subscription and the app's events, not read again each time an applet opens
  if (store === deviceKept()) {
    if (folder.syncedAt === null || folder.state === "syncing") void keptSync().syncFolder(o.rec.key, folder.pathPrefix);
    else void keptSync().syncAll(o.rec.key, EVENT_SYNC_FRESH_MS);
  }
  return folder;
}

/**
 * Apply manifest `offline.keep` declarations for an approved applet, unless the user explicitly
 * toggled a folder off in settings.
 */
export async function applyManifestKeeps(
  rec: VaultRecord,
  subject: string,
  keeps: readonly { folder: string; files: FilesMode }[],
  store: KeptStore = deviceKept(),
): Promise<void> {
  if (!keeps.length) return;
  await store.ready();
  for (const k of keeps) {
    if (store.isManifestKeepDisabled(subject, k.folder)) continue;
    await keepAndSync({ rec, pathPrefix: k.folder, filesMode: k.files, keeper: subject, store });
  }
}

/** `vault.keep` of a folder the person turned off for this applet on this device. */
export class KeepTurnedOff extends Error {
  constructor(folder: string) { super(`The person turned off keeping ${folder} on this device for this applet (Settings → Applets)`); this.name = "KeepTurnedOff"; }
}

/** Build the applet-scoped `vault.keep` / `vault.unkeep` / `vault.kept` adapter for `createVaultModule`. */
export function appletKept(rec: VaultRecord, subject: string, store: KeptStore = deviceKept()) {
  const who = originOf(rec.issuer);
  return {
    async keep(pathPrefix: string, files: FilesMode): Promise<KeptFolderStatus> {
      const sp = safePrefix(pathPrefix);
      if (!sp) throw new Error("Invalid pathPrefix");
      // the person turned it off (Settings → Applets) or removed it (Settings → Storage): theirs to turn on again
      await store.ready();
      if (store.isManifestKeepDisabled(subject, sp)) throw new KeepTurnedOff(sp);
      return toKeptStatus(await keepAndSync({ rec, pathPrefix: sp, filesMode: files, keeper: subject, store }));
    },
    async unkeep(pathPrefix: string): Promise<void> {
      const sp = safePrefix(pathPrefix);
      if (!sp) throw new Error("Invalid pathPrefix");
      const removed = await store.unkeepFolder(rec.key, sp, subject);
      if (removed && store === deviceKept()) {
        syncEngine?.stopWatch(rec.key, sp);
      }
    },
    async kept(grantedReadFolders: readonly string[]): Promise<KeptFolderStatus[]> {
      await store.ready();
      return store
        .foldersForVault(rec.key)
        .filter((f) => f.who === who && folderWithin(grantedReadFolders, f.pathPrefix) && canSealedAppletRead(f.pathPrefix))
        .map(toKeptStatus);
    },
  };
}
