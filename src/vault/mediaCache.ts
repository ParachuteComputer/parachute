// Bounded on-device media & thumbnail rendition cache (T-684 Phase 1 Slice 1).
// Caches verified attachment originals and resized image renditions by `(vault, path, width?)` with
// LRU + byte-size eviction. Callers ALWAYS verify record scope & attachment membership before reading
// from or writing to this cache. Cleared cleanly per vault on sign-out (`forgetVaultMedia`).
import { imageDimensions, imageMagicType } from "../applet/files";
import { registerVaultForgetter } from "./forget";

export type CachedMedia = { type: string; bytes: ArrayBuffer };
export type ImageResizer = (bytes: ArrayBuffer, mimeType: string, targetWidth: number) => Promise<CachedMedia>;

export const DEFAULT_MEDIA_CACHE_BYTES = 64 * 1024 * 1024; // 64 MiB
export const DEFAULT_MEDIA_CACHE_ENTRIES = 300;
export const MIN_THUMB_WIDTH = 16;
export const MAX_THUMB_WIDTH = 4096;

/** Resize a raster image down to `targetWidth` (preserving aspect ratio, never upscaling).
 *  Uses `createImageBitmap` + `OffscreenCanvas` (or `HTMLCanvasElement` fallback) when available;
 *  falls back safely to the verified original bytes in headless/jsdom environments. */
export async function resizeImage(
  bytes: ArrayBuffer,
  mimeType: string,
  targetWidth: number,
  customResizer?: ImageResizer,
): Promise<CachedMedia> {
  const width = Math.max(MIN_THUMB_WIDTH, Math.min(MAX_THUMB_WIDTH, Math.round(targetWidth)));
  // Never upscale when header dimensions are already <= requested width
  const dims = imageDimensions(bytes);
  if (dims && dims.width <= width) return { type: mimeType, bytes };

  if (customResizer) {
    try {
      const resized = await customResizer(bytes, mimeType, width);
      if (resized && resized.bytes.byteLength > 0 && imageMagicType(resized.bytes)) return resized;
    } catch { /* fall back to original */ }
    return { type: mimeType, bytes };
  }

  if (typeof createImageBitmap !== "function") return { type: mimeType, bytes };
  let bmp: ImageBitmap | null = null;
  try {
    bmp = await createImageBitmap(new Blob([bytes], { type: mimeType }));
    if (!bmp.width || !bmp.height || bmp.width <= width) return { type: mimeType, bytes };
    const outW = width;
    const outH = Math.max(1, Math.round((bmp.height * outW) / bmp.width));
    // a photo as JPEG; anything that may be transparent (PNG, GIF, WebP, AVIF) as PNG
    const outType = mimeType === "image/jpeg" || mimeType === "image/heic" || mimeType === "image/heif" || mimeType === "image/bmp" ? "image/jpeg" : "image/png";

    if (typeof OffscreenCanvas !== "undefined") {
      const canvas = new OffscreenCanvas(outW, outH);
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(bmp, 0, 0, outW, outH);
        const blob = await canvas.convertToBlob({ type: outType, quality: 0.82 });
        if (blob && blob.size > 0) {
          const outBytes = await blob.arrayBuffer();
          const verified = imageMagicType(outBytes);
          if (verified) return { type: verified, bytes: outBytes };
        }
      }
    }

    if (typeof document !== "undefined" && typeof document.createElement === "function") {
      const canvas = document.createElement("canvas");
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext?.("2d");
      if (ctx && typeof canvas.toBlob === "function") {
        ctx.drawImage(bmp, 0, 0, outW, outH);
        const blob = await new Promise<Blob | null>((resolve) => {
          try { canvas.toBlob((b) => resolve(b), outType, 0.82); } catch { resolve(null); }
        });
        if (blob && blob.size > 0) {
          const outBytes = await blob.arrayBuffer();
          const verified = imageMagicType(outBytes);
          if (verified) return { type: verified, bytes: outBytes };
        }
      }
    }
  } catch {
    // Browser decoder or canvas unavailable (e.g. jsdom): fall back cleanly to original bytes
  } finally {
    try { bmp?.close?.(); } catch { /* ignore */ }
  }
  return { type: mimeType, bytes };
}

type Entry = { vault: string; path: string; width: number; type: string; bytes: ArrayBuffer };

/** `kind`: the rule the bytes were checked under (image, sound, text): bytes checked under one rule are never handed
 *  to a caller that checks under another. */
const cacheKey = (vault: string, path: string, width?: number, kind = "") => `${vault}\u0000${path}\u0000${width ?? 0}\u0000${kind}`;

export interface MediaCache {
  get(vault: string, path: string, width?: number, kind?: string): CachedMedia | null;
  set(vault: string, path: string, media: CachedMedia, width?: number, kind?: string): void;
  has(vault: string, path: string, width?: number, kind?: string): boolean;
  /** Resolve an original or resized image rendition via cache + single-flight deduplication. `kind`: the rule the
   *  caller checked the file under (`image`, `audio`, `text`); entries are kept apart by it. */
  resolve(
    vault: string,
    path: string,
    opts: { width?: number; isImage?: boolean; kind?: string },
    fetchOriginal: () => Promise<CachedMedia>,
  ): Promise<CachedMedia>;
  /** Evict all renditions (original + thumbnails) for one attachment path in a vault. */
  evictPath(vault: string, path: string): void;
  /** Clear all cached media and renditions for one vault (called on sign-out). */
  forgetVault(vault: string): void;
  /** Clear the entire cache. */
  clear(): void;
  /** Current cache usage metrics. */
  stats(): { entries: number; bytes: number };
}

export function createMediaCache(opts: {
  maxBytes?: number;
  maxEntries?: number;
  resizer?: ImageResizer;
} = {}): MediaCache {
  const maxBytes = opts.maxBytes ?? DEFAULT_MEDIA_CACHE_BYTES;
  const maxEntries = opts.maxEntries ?? DEFAULT_MEDIA_CACHE_ENTRIES;
  const resizer = opts.resizer;
  const entries = new Map<string, Entry>();
  const inflight = new Map<string, Promise<CachedMedia>>();
  let totalBytes = 0;
  /** Bumped per vault on forgetVault (and for all on clear): a fetch that started before is never cached after. */
  const generations = new Map<string, number>();
  let epoch = 0;
  const genOf = (vault: string) => `${epoch}:${generations.get(vault) ?? 0}`;

  const del = (key: string) => {
    const e = entries.get(key);
    if (!e) return;
    totalBytes -= e.bytes.byteLength;
    entries.delete(key);
  };

  const get = (vault: string, path: string, width?: number, kind?: string): CachedMedia | null => {
    const k = cacheKey(vault, path, width, kind);
    const e = entries.get(k);
    if (!e) return null;
    // Touch LRU order
    entries.delete(k);
    entries.set(k, e);
    return { type: e.type, bytes: e.bytes.slice(0) };
  };

  const set = (vault: string, path: string, media: CachedMedia, width?: number, kind?: string) => {
    const size = media.bytes.byteLength;
    if (size <= 0 || size > maxBytes) return;
    const k = cacheKey(vault, path, width, kind);
    del(k);
    const copy = media.bytes.slice(0);
    entries.set(k, { vault, path, width: width ?? 0, type: media.type, bytes: copy });
    totalBytes += copy.byteLength;
    while (entries.size > maxEntries || totalBytes > maxBytes) {
      const oldest = entries.keys().next().value as string | undefined;
      if (!oldest) break;
      del(oldest);
    }
  };

  const has = (vault: string, path: string, width?: number, kind?: string) => entries.has(cacheKey(vault, path, width, kind));

  const resolve = async (
    vault: string,
    path: string,
    { width, isImage, kind }: { width?: number; isImage?: boolean; kind?: string },
    fetchOriginal: () => Promise<CachedMedia>,
  ): Promise<CachedMedia> => {
    const wantWidth = width !== undefined && isImage !== false ? width : undefined;
    const hit = get(vault, path, wantWidth, kind);
    if (hit) return hit;

    const gen = genOf(vault);
    // cached only while the vault is still signed in as it was when the fetch began (sign-out bumps it)
    const keep = (media: CachedMedia, w?: number) => { if (genOf(vault) === gen) set(vault, path, media, w, kind); };
    const k = cacheKey(vault, path, wantWidth, kind);
    const running = inflight.get(k);
    if (running) return running.then((r) => ({ type: r.type, bytes: r.bytes.slice(0) }));

    const work = (async (): Promise<CachedMedia> => {
      // Reuse cached original when generating a new thumbnail width
      let orig = get(vault, path, undefined, kind);
      if (!orig) {
        const origKey = cacheKey(vault, path, undefined, kind);
        const origRunning = inflight.get(origKey);
        if (origRunning) {
          const r = await origRunning;
          orig = { type: r.type, bytes: r.bytes.slice(0) };
        } else {
          const p = fetchOriginal();
          if (wantWidth !== undefined) inflight.set(origKey, p);
          try {
            orig = await p;
            keep(orig);
          } finally {
            if (inflight.get(origKey) === p) inflight.delete(origKey);
          }
        }
      }
      if (wantWidth === undefined || !imageMagicType(orig.bytes)) {
        return { type: orig.type, bytes: orig.bytes.slice(0) };
      }
      const resized = await resizeImage(orig.bytes, orig.type, wantWidth, resizer);
      keep(resized, wantWidth);
      return { type: resized.type, bytes: resized.bytes.slice(0) };
    })();

    inflight.set(k, work);
    try {
      return await work;
    } finally {
      if (inflight.get(k) === work) inflight.delete(k);
    }
  };

  const evictPath = (vault: string, path: string) => {
    for (const [k, e] of [...entries]) {
      if (e.vault === vault && e.path === path) del(k);
    }
  };

  const forgetVault = (vault: string) => {
    generations.set(vault, (generations.get(vault) ?? 0) + 1);
    for (const [k, e] of [...entries]) {
      if (e.vault === vault) del(k);
    }
    for (const k of [...inflight.keys()]) {
      if (k.startsWith(`${vault}\u0000`)) inflight.delete(k);
    }
  };

  const clear = () => {
    epoch++;
    entries.clear();
    inflight.clear();
    totalBytes = 0;
  };

  const stats = () => ({ entries: entries.size, bytes: totalBytes });

  return { get, set, has, resolve, evictPath, forgetVault, clear, stats };
}

let shared: MediaCache | null = null;

/** The device-wide bounded media & thumbnail cache shared across applets and shell views. */
export function deviceMediaCache(): MediaCache {
  return (shared ??= createMediaCache());
}

/** Clear all cached originals and thumbnails for `vault` (wired into sign-out). */
export function forgetVaultMedia(vault: string): void {
  shared?.forgetVault(vault);
}

registerVaultForgetter("media-cache", (scope) => {
  forgetVaultMedia(scope.vaultKey);
});
