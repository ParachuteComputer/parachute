// Lightweight in-frame registries shared by `<Note>` and the attachment kit parts (`src/kit/attachments.tsx`)
// without pulling `surface-render` into applets that do not import `Note`.
// 1. Inline-media deduplication: `<Note id={id} body={body} />` registers the normalized storage paths it draws
//    inline, and `<Attachments record={id} />` on the same screen skips them so no file is drawn twice.
// 2. Attachment-change notifications: `<Attach to={id} />` notifies `useAttachments(id)` to reload automatically.
import { useSyncExternalStore } from "react";
import { storagePath } from "../applet/files";

const EMPTY_SET: ReadonlySet<string> = new Set();

// recordId -> Map<instanceToken, Set<normalizedStoragePath>>
const inlineByRecord = new Map<string, Map<symbol, ReadonlySet<string>>>();
const inlineSnapshots = new Map<string, ReadonlySet<string>>();
const inlineListeners = new Map<string, Set<() => void>>();

function rebuildInline(recordId: string) {
  const map = inlineByRecord.get(recordId);
  if (!map || map.size === 0) {
    inlineByRecord.delete(recordId);
    inlineSnapshots.delete(recordId);
  } else {
    const merged = new Set<string>();
    for (const set of map.values()) for (const p of set) merged.add(p);
    inlineSnapshots.set(recordId, merged);
  }
  const cbs = inlineListeners.get(recordId);
  if (cbs) for (const cb of [...cbs]) cb();
}

export function registerInlinePaths(recordId: string, token: symbol, paths: readonly string[]): void {
  let map = inlineByRecord.get(recordId);
  if (!map) {
    map = new Map();
    inlineByRecord.set(recordId, map);
  }
  const next = new Set<string>();
  for (const raw of paths) {
    const sp = storagePath(raw);
    if (sp) next.add(sp);
  }
  const prev = map.get(token);
  if (prev && prev.size === next.size && [...next].every((x) => prev.has(x))) return;
  map.set(token, next);
  rebuildInline(recordId);
}

export function unregisterInlinePaths(recordId: string, token: symbol): void {
  const map = inlineByRecord.get(recordId);
  if (!map || !map.has(token)) return;
  map.delete(token);
  rebuildInline(recordId);
}

export function useInlinePaths(recordId: string | null | undefined): ReadonlySet<string> {
  return useSyncExternalStore(
    (cb) => {
      if (!recordId) return () => {};
      let cbs = inlineListeners.get(recordId);
      if (!cbs) {
        cbs = new Set();
        inlineListeners.set(recordId, cbs);
      }
      cbs.add(cb);
      return () => {
        cbs?.delete(cb);
        if (cbs && cbs.size === 0) inlineListeners.delete(recordId);
      };
    },
    () => (recordId ? inlineSnapshots.get(recordId) ?? EMPTY_SET : EMPTY_SET),
  );
}

/** Extract all vault storage embed paths (`![alt](/api/storage/...)` or `![alt](YYYY-MM-DD/...)`) from markdown prose. */
export function extractInlineEmbedPaths(body: string): string[] {
  if (!body) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  let fence: string | null = null;
  for (const line of body.split("\n")) {
    const fm = /^\s{0,3}(```+|~~~+)/.exec(line);
    if (fence) {
      if (fm && fm[1][0] === fence[0] && fm[1].length >= fence.length) fence = null;
      continue;
    }
    if (fm) { fence = fm[1]; continue; }
    if (/^(?: {4}|\t)/.test(line)) continue;
    const parts = line.split(/(`+[^`]*`+)/);
    for (let i = 0; i < parts.length; i += 2) {
      const seg = parts[i];
      for (const m of seg.matchAll(/!\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^"']*["'])?\s*\)/g)) {
        const sp = storagePath(m[1]);
        if (sp && !seen.has(sp)) {
          seen.add(sp);
          out.push(sp);
        }
      }
    }
  }
  return out;
}

// Attachment-change bus: `<Attach to={id} />` notifies `useAttachments(id)` on the same screen to reload.
const changeListeners = new Map<string, Set<() => void>>();

export function notifyAttachmentsChanged(recordId: string): void {
  const cbs = changeListeners.get(recordId);
  if (cbs) for (const cb of [...cbs]) cb();
}

export function subscribeAttachmentsChanged(recordId: string, cb: () => void): () => void {
  let cbs = changeListeners.get(recordId);
  if (!cbs) {
    cbs = new Set();
    changeListeners.set(recordId, cbs);
  }
  cbs.add(cb);
  return () => {
    cbs?.delete(cb);
    if (cbs && cbs.size === 0) changeListeners.delete(recordId);
  };
}
