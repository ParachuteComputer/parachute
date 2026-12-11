// Tier-2 kept folders & offline record store (T-679 Phase 2 Slice 1): shell-owned, per-vault real records
// and their attached files kept on this device. Pure types, cap constants, and formatting helpers.

export type FilesMode = "all" | "none";
export type KeptFolderState = "syncing" | "ready" | "paused_cap" | "locked";

export type SkippedFileReason = "over_file_cap" | "vault_cap";

export type SkippedFile = {
  recordId: string;
  recordPath: string | null;
  path: string;
  size: number;
  mimeType?: string | null;
  reason: SkippedFileReason;
};

export type KeptAttachment = {
  id?: string | null;
  path: string;
  mimeType?: string | null;
  size?: number | null;
};

export type KeptFolder = {
  /** This device's vault key (vault/store.ts `VaultRecord.key`). */
  vault: string;
  /** Hub origin (`originOf(rec.issuer)`): prevents cross-hub leakage if two hubs share a vault name. */
  who: string;
  /** Folder prefix ending in `/` (normalized via `safePrefix`). */
  pathPrefix: string;
  filesMode: FilesMode;
  /** ms since epoch of last completed sync, or null while never synced. */
  syncedAt: number | null;
  /** Total bytes of kept records + kept files under this folder. */
  byteSize: number;
  /** Count of kept records under this folder. */
  itemCount: number;
  /** Files (>100 MB or unable to fit in vault cap) skipped during sync — never silently missing. */
  skippedFiles: SkippedFile[];
  state: KeptFolderState;
  /** Who keeps this folder: applet grant subjects (`subjectOf(vault, noteId)`) and/or `"user"`. */
  keepers: string[];
  /** What each keeper asked for: `filesMode` is "all" while any of them asks for files, worked out again when one goes. */
  keeperFiles?: Record<string, FilesMode>;
  lastError?: string | null;
  /** Its last sync read every record of the folder (no record left out for the cap, paging not cut off): only then does
   *  a record it lacks not exist. */
  complete?: boolean;
};

export type KeptRecord = {
  vault: string;
  who: string;
  id: string;
  path: string;
  extension?: string | null;
  version?: string | number | null;
  bodyRev: string | null;
  tags: string[];
  types: string[];
  fields: Record<string, unknown>;
  content: string;
  attachments: KeptAttachment[];
  createdAt: string | null;
  updatedAt: string | null;
  byteSize: number;
  syncedAt: number;
};

export type KeptFileMeta = {
  vault: string;
  who: string;
  recordId: string;
  /** Hub storage path (`<date>/<file>`). */
  path: string;
  mimeType: string;
  size: number;
  syncedAt: number;
};

export type KeptFileEntry = KeptFileMeta & {
  bytes: ArrayBuffer;
};

/** Default per-vault cap on native (Tauri): 1 GB. */
export const DEFAULT_CAP_NATIVE = 1024 * 1024 * 1024;
/** Default per-vault cap on web: 200 MB. */
export const DEFAULT_CAP_WEB = 200 * 1024 * 1024;
/** Single attachment file cap: 100 MB (files above this are skipped and listed, never silently dropped). */
export const SINGLE_FILE_CAP = 100 * 1024 * 1024;

/** Keeper token for a folder explicitly kept by the user (not tied to any single applet). */
export const USER_KEEPER = "user";

/** Estimate byte size of a kept record (content + JSON metadata). */
export function recordByteSize(r: Pick<KeptRecord, "id" | "path" | "content" | "tags" | "types" | "fields" | "attachments">): number {
  const enc = new TextEncoder();
  const meta = JSON.stringify({ id: r.id, path: r.path, tags: r.tags, types: r.types, fields: r.fields, attachments: r.attachments });
  return enc.encode(r.content ?? "").byteLength + enc.encode(meta).byteLength;
}

/** Human-readable byte size (e.g. "0 B", "12.4 MB", "1.0 GB"). */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb < 100 ? mb.toFixed(1) : Math.round(mb)} MB`;
  const gb = mb / 1024;
  return `${gb < 10 ? gb.toFixed(1) : Math.round(gb)} GB`;
}

/** Each keeper's files mode (a folder from before `keeperFiles`: each keeper as the folder was). */
export const keeperFilesOf = (f: Pick<KeptFolder, "keepers" | "filesMode" | "keeperFiles">): Record<string, FilesMode> =>
  Object.fromEntries(f.keepers.map((k) => [k, f.keeperFiles?.[k] ?? f.filesMode]));
/** The folder's files mode from its keepers': "all" while any asks for files. */
export const filesModeOf = (keeperFiles: Record<string, FilesMode>): FilesMode => (Object.values(keeperFiles).includes("all") ? "all" : "none");

/** Bytes kept in these folders, each record once: a folder inside another kept folder is counted in that one. */
export const keptBytes = (folders: readonly Pick<KeptFolder, "vault" | "pathPrefix" | "byteSize">[]): number =>
  folders.reduce((sum, f) => (folders.some((o) => o !== f && o.vault === f.vault && o.pathPrefix !== f.pathPrefix && f.pathPrefix.startsWith(o.pathPrefix)) ? sum : sum + f.byteSize), 0);

/** Canonical folder key within a vault. */
export const folderKey = (vault: string, pathPrefix: string) => `${vault}\u0000${pathPrefix}`;
