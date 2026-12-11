// Offline folder keep declarations in an applet's record (`fields.offline`, T-679 Phase 2 Slice 1):
//
//   offline:
//     keep:
//       - folder: Books/
//         files: all        # optional: "all" | "none" (default "none")
//
// Rules:
// - Additive field beside `applet` (legacy) or top-level in `fields` (schema 34), so contract 2's strict manifest
//   and older builds stay compatible.
// - At most 8 entries. Each `folder` must be a plain folder ending in `/`, not reserved, and strictly inside one
//   of the manifest's `read` rules: an applet can never declare keeping a folder it cannot read.
// - Pure: no React, no Tauri, no storage.

import { folderWithin, hasHidden, hasOnly, plain, safePrefix } from "./contract.ts";
import { inReservedFolder, type Manifest } from "./manifest.ts";

export type OfflineFilesMode = "all" | "none";
export type OfflineKeep = { folder: string; files: OfflineFilesMode };
export type OfflineParse = { ok: true; offline: OfflineKeep[] } | { ok: false; error: string };

export const MAX_OFFLINE_KEEP = 8;

/** Parse `fields.offline` against the applet's manifest. Absent is an empty list. */
export function parseOffline(raw: unknown, m: Manifest): OfflineParse {
  if (raw === undefined || raw === null) return { ok: true, offline: [] };
  if (!plain(raw) || !hasOnly(raw, ["keep"])) return { ok: false, error: "offline must be { keep: [{ folder, files? }] }" };
  if (raw.keep === undefined) return { ok: true, offline: [] };
  if (!Array.isArray(raw.keep)) return { ok: false, error: "offline.keep must be a list" };
  if (raw.keep.length > MAX_OFFLINE_KEEP) return { ok: false, error: `offline.keep has more than ${MAX_OFFLINE_KEEP} entries` };
  const out: OfflineKeep[] = [];
  for (const e of raw.keep) {
    if (!plain(e) || !hasOnly(e, ["folder", "files"])) return { ok: false, error: "each entry of offline.keep is { folder, files? }" };
    const folder = typeof e.folder === "string" && !hasHidden(e.folder) ? safePrefix(e.folder) : null;
    if (!folder) return { ok: false, error: "offline.keep folder must be a plain folder that ends in /" };
    if (inReservedFolder(folder)) return { ok: false, error: `${folder} is the app's own folder: no applet can keep notes there` };
    if (!m.allow.some((r) => r.verbs.includes("read") && folderWithin([r.path], folder))) {
      return { ok: false, error: `it would keep ${folder} offline, which it can't read` };
    }
    let files: OfflineFilesMode = "none";
    if (e.files !== undefined) {
      if (e.files !== "all" && e.files !== "none") return { ok: false, error: 'offline.keep files must be "all" or "none"' };
      files = e.files;
    }
    if (out.some((x) => x.folder === folder)) return { ok: false, error: `offline.keep names ${folder} twice` };
    out.push({ folder, files });
  }
  return { ok: true, offline: out };
}

/** Card lines for `offline.keep`, in plain words (always includes "Keeps <folder> on this device"). */
export function offlineLines(keep: readonly OfflineKeep[]): { text: string; stress: boolean }[] {
  return keep.map((k) => ({
    text: k.files === "all" ? `Keeps ${k.folder} on this device (with its files)` : `Keeps ${k.folder} on this device`,
    stress: false,
  }));
}

/** Canonical grant key part (undefined when empty so existing grant keys stay unchanged). */
export const offlineKeyPart = (keep: readonly OfflineKeep[] | undefined) =>
  keep?.length ? [...keep].sort((a, b) => a.folder.localeCompare(b.folder)).map((k) => ({ folder: k.folder, files: k.files })) : undefined;
