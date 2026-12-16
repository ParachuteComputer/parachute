// What the shell's voice, file, link and storage calls accept (docs/design/KEYRING.md "Voice, files, links, storage").
// Pure: the modules check every call with these, and so do the shell's own answers.
import { ContractError, ERROR_CODES, hasHidden, plain, stripHidden } from "./contract.ts";
import { parseTranscribeProgress, parseTranscribeStatus, type TranscribeProgress, type TranscribeStatus } from "../vault/transcription.ts";

/** A file it saves, attaches or is given: 25 MB at most. */
export const FILE_MAX = 25 * 1024 * 1024;
/** A media file picked for or carried through a relay service (`app.pick` of audio/video by an applet with relay media,
 *  `services.cleanImage`, `services.upload`, `services.media`): 200 MB at most — enough for 3 hours of 128 kbps stereo
 *  AAC (~173 MB) while staying within WebView IPC/base64 limits. */
export const MEDIA_FILE_MAX = 200 * 1024 * 1024;
/** Files one pick may hand it. */
export const PICK_MAX = 10;
/** A saved file's name, in characters. */
export const NAME_MAX = 100;
/** What it keeps on this device, as JSON. */
export const STORAGE_MAX = 256 * 1024;
export const STORAGE_KEY_MAX = 100;
/** One link a second, and one saved file: a tap's few seconds of activation can't pay for a burst of either. */
export const LINK_GAP_MS = 1000;
export const SAVE_GAP_MS = 1000;

/** A web or mail address it may open: http, https or mailto, with nothing hidden or unencoded in it. */
export function linkOk(url: unknown): url is string {
  if (typeof url !== "string" || !url || url.length > 2000 || /[\u0000-\u0020\u007f]/.test(url) || hasHidden(url)) return false;
  if (!/^(https?:\/\/|mailto:)/i.test(url)) return false;
  try {
    const u = new URL(url);
    if (u.protocol === "mailto:") return true;
    return (u.protocol === "http:" || u.protocol === "https:") && !!u.hostname;
  } catch { return false; }
}

/** A web picture it may have the shell fetch (`pictures`): 10 MB at most, and at most this many a minute. */
export const PICTURE_MAX = 10 * 1024 * 1024;
export const PICTURES_A_MINUTE = 120;
/** At most this many asked of the shell at once. */
export const PICTURES_AT_ONCE = 6;
/** A name that is this device's, the local network's or the tailnet's (src-tauri/src/pictures.rs `local_name`). */
const LOCAL_NAME = /(?:^|\.)(?:localhost|local|internal|lan|home\.arpa|intranet|corp|ts\.net)\.?$/i;
/** An address written out that isn't on the public internet: loopback, private, link-local, shared (100.64/10, the
 *  tailnet's), multicast, reserved; IPv6 loopback, unique-local, link-local, IPv4-mapped (pictures.rs `global`, which
 *  also checks each name's addresses when it resolves them). */
function localAddress(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  const v4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || (a === 192 && b === 0);
  }
  // unspecified, loopback, unique-local, link- and site-local, IPv4-mapped or -compatible, NAT64, multicast
  if (h.includes(":")) return h === "::" || h === "::1" || /^f[cd]/.test(h) || /^fe[89a-f]/.test(h) || /^::(?:ffff:)?[0-9a-f.:]*$/.test(h) || /^64:ff9b:/.test(h) || /^ff/.test(h)
    // and as Rust (pictures.rs `global`): 6to4, documentation, the IETF's 2001::/23 (Teredo in it), discard-only
    || /^2002:/.test(h) || /^2001:db8:/.test(h) || /^2001:[01]?[0-9a-f]?[0-9a-f]?:/.test(h) || /^2001::/.test(h) || /^100::/.test(h) || /^100:0:0:0:/.test(h);
  return false;
}
/** A web picture's address the shell may fetch for it: http or https, nothing hidden or spaced, no user or password,
 *  a public name (one with a dot, not a local or tailnet one) or a public address written out. */
export function pictureUrlOk(url: unknown): url is string {
  if (typeof url !== "string" || !/^https?:\/\//i.test(url) || !linkOk(url)) return false;
  try {
    const u = new URL(url);
    if (u.username || u.password) return false;
    const host = u.hostname;
    // a name with a dot, or an IPv6 address written out (a public one: localAddress refuses the rest), as Rust takes them
    return !!host && (host.includes(".") || host.startsWith("[")) && !LOCAL_NAME.test(host) && !localAddress(host);
  } catch { return false; }
}
/** What a picture's first bytes say it is: PNG, JPEG, GIF or WebP (never SVG: it is a document), or null. */
export function pictureType(b: Uint8Array): string | null {
  const m = imageMagicType(b);
  return m === "image/png" || m === "image/jpeg" || m === "image/gif" || m === "image/webp" ? m : null;
}

/** True when the leading bytes look like SVG / XML-SVG (active content: never treated as a safe raster image). */
export function isSvgBytes(bytes: Uint8Array | ArrayBuffer): boolean {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let i = 0;
  if (b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) i = 3; // UTF-8 BOM
  while (i < b.length && (b[i] === 0x20 || b[i] === 0x09 || b[i] === 0x0a || b[i] === 0x0d)) i++;
  if (i >= b.length || b[i] !== 0x3c) return false; // '<'
  // a document that opens with markup (a prolog, a comment, a doctype however long) and has SVG or XHTML in its head
  const head = new TextDecoder("ascii", { fatal: false }).decode(b.subarray(i, Math.min(b.length, i + 4096))).toLowerCase();
  return /<svg[\s>/]/.test(head) || /<html[\s>:]/.test(head) || head.includes("http://www.w3.org/1999/xhtml");
}

/** What a safe raster image's first bytes say it is (PNG, JPEG, GIF, WebP, BMP, AVIF, HEIC); null for SVG or anything else. */
export function imageMagicType(bytes: Uint8Array | ArrayBuffer): string | null {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38 && (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61) return "image/gif";
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  // BMP: "BM", then a DIB header of a size BMP has (12, 40, 52, 56, 108 or 124): two letters alone are words ("BMW…")
  if (b.length >= 18 && b[0] === 0x42 && b[1] === 0x4d && [12, 40, 52, 56, 108, 124].includes(b[14] | (b[15] << 8) | (b[16] << 16) | (b[17] << 24))) return "image/bmp";
  if (b.length >= 12 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
    const brand = String.fromCharCode(b[8], b[9], b[10], b[11]);
    if (brand === "avif" || brand === "avis") return "image/avif";
    // a general HEIF brand (mif1, msf1) with avif among its compatible brands is an AVIF
    const compat = String.fromCharCode(...b.subarray(16, Math.min(b.length, 64)));
    if ((brand === "mif1" || brand === "msf1") && /avi[fs]/.test(compat)) return "image/avif";
    if (brand === "heic" || brand === "heix" || brand === "hevc" || brand === "hevx" || brand === "mif1" || brand === "msf1" || brand === "heif") return "image/heic";
  }
  return null;
}

/** Pure-JS width/height measurement from raster image headers (PNG, JPEG, GIF, WebP, BMP); null if unrecognized. */
export function imageDimensions(bytes: ArrayBuffer | Uint8Array): { width: number; height: number } | null {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const ok = (w: number, h: number) => (w >= 1 && w <= 65535 && h >= 1 && h <= 65535 ? { width: w, height: h } : null);
  // PNG: IHDR chunk at offset 12..24
  if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[12] === 0x49 && b[13] === 0x48 && b[14] === 0x44 && b[15] === 0x52) {
    return ok(view.getUint32(16, false), view.getUint32(20, false));
  }
  // GIF: little-endian width/height at 6..10
  if (b.length >= 10 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) {
    return ok(view.getUint16(6, true), view.getUint16(8, true));
  }
  // BMP: DIB header width/height at 18..26
  if (b.length >= 26 && imageMagicType(b) === "image/bmp") {
    return ok(Math.abs(view.getInt32(18, true)), Math.abs(view.getInt32(22, true)));
  }
  // WebP: RIFF....WEBP + VP8 / VP8L / VP8X
  if (b.length >= 30 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) {
    const chunk = String.fromCharCode(b[12], b[13], b[14], b[15]);
    if (chunk === "VP8 " && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) {
      return ok(view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff);
    }
    if (chunk === "VP8L" && b[20] === 0x2f) {
      const w = (b[21] | ((b[22] & 0x3f) << 8)) + 1;
      const h = (((b[22] >> 6) | (b[23] << 2) | ((b[24] & 0x0f) << 10))) + 1;
      return ok(w, h);
    }
    if (chunk === "VP8X") {
      const w = (b[24] | (b[25] << 8) | (b[26] << 16)) + 1;
      const h = (b[27] | (b[28] << 8) | (b[29] << 16)) + 1;
      return ok(w, h);
    }
  }
  // JPEG: walk markers to SOF0..SOF15 (excluding DHT 0xC4, JPG 0xC8, DAC 0xCC)
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 3 < b.length) {
      if (b[i] !== 0xff) break;
      while (i < b.length && b[i] === 0xff) i++;
      if (i >= b.length) break;
      const marker = b[i++];
      if (marker === 0xd9 || marker === 0xda) break; // EOI / SOS
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue; // standalone markers
      if (i + 1 >= b.length) break;
      const segLen = view.getUint16(i, false);
      if (segLen < 2 || i + segLen > b.length) break;
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        if (i + 7 <= b.length) return ok(view.getUint16(i + 5, false), view.getUint16(i + 3, false));
        break;
      }
      i += segLen;
    }
  }
  return null;
}

/** A name reduced to a bare file name: no folder, no separator, no leading dot, nothing a file system refuses, at most
 *  100 characters (the extension kept). Never empty. */
export function bareName(raw: string): string {
  let n = stripHidden(String(raw)).replace(/[\u0000-\u001f\u007f]/g, "");
  n = n.split(/[\\/]/).pop() ?? "";
  n = n.replace(/[<>:"|?*]/g, "_").trim().replace(/^[.\s]+/, "").replace(/[.\s]+$/, "");
  const chars = [...n];
  if (chars.length > NAME_MAX) {
    const dot = n.lastIndexOf(".");
    const ext = dot > 0 && n.length - dot <= 11 ? n.slice(dot) : "";
    n = [...n.slice(0, n.length - ext.length)].slice(0, NAME_MAX - [...ext].length).join("").trimEnd() + ext;
  }
  return n || "file";
}

/** A media type as a file carries it ("audio/webm", parameters dropped), or null. */
export function mediaType(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 200) return null;
  const t = raw.split(";")[0].trim().toLowerCase();
  return /^[a-z0-9][a-z0-9!#$&^_.+-]{0,62}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,62}$/.test(t) ? t : null;
}

/** What a pick may be narrowed to: ".pdf", "image/*", "audio/webm", as a list or one comma-separated string, at most 10. */
export function parseAccept(raw: unknown): string[] | null {
  if (raw === undefined || raw === null) return [];
  const list = typeof raw === "string" ? raw.split(",").map((s) => s.trim()).filter(Boolean) : Array.isArray(raw) ? raw : null;
  if (!list || list.length > 10) return null;
  const out: string[] = [];
  for (const a of list) {
    if (typeof a !== "string" || !(/^\.[a-z0-9]{1,10}$/i.test(a) || /^[a-z]+\/(\*|[a-z0-9.+-]{1,60})$/i.test(a))) return null;
    out.push(a.toLowerCase());
  }
  return [...new Set(out)];
}

/** Its storage's size, as the UTF-8 of its JSON. */
export const storageSize = (all: Record<string, unknown>): number => new TextEncoder().encode(JSON.stringify(all)).length;

/** A value as JSON keeps it (what a later `get` gives back), or undefined for one JSON can't hold. */
export function asJson(x: unknown): unknown {
  try { const s = JSON.stringify(x); return s === undefined ? undefined : JSON.parse(s); } catch { return undefined; }
}

// ── Consolidated attachment classification, normalization & verification (T-684 Phase 0.6 + Phase 1) ──

export type AttachmentKind = "image" | "audio" | "video" | "pdf" | "text" | "file";
export type PickedFile = { name: string; type: string; size: number; file: string };

export interface Attachment {
  id: string | null;
  path: string;
  name: string;
  type: string;
  kind: AttachmentKind;
  size: number | null;
  embed: string;
  createdAt?: string | null;
  width?: number;
  height?: number;
  seconds?: number;
  transcribe?: boolean;
  transcribeStatus?: TranscribeStatus;
  transcribeProgress?: TranscribeProgress;
  recordId?: string;
  parts?: number;
  /** A long recording sent part by part (`vault.attachRecording`): this part's number (`segment_index`), from 0. */
  segment?: number;
  /** True when queued offline in the device outbox (`path` and `embed` are empty until synced). */
  waiting?: boolean;
  /** Device outbox item id while `waiting` is true. */
  queuedId?: string;
  /** While `waiting`: "sign-in" when it goes only once the person signs in again with write access (a 401/403). */
  waitingOn?: "sign-in";
}

/** A sound `vault.file` hands over, to play (PICTURES.md "Sounds"): 1 MB at most (a sentence, about a minute; a
 *  voice memo is longer, and a note doesn't need its bytes), its first bytes its container's. 512 KB before 11-29. */
export const AUDIO_MAX = 1024 * 1024;
/** Default and maximum character window sizes for `vault.text`. */
export const DEFAULT_TEXT_WINDOW = 16_000;
export const MAX_TEXT_WINDOW = 100_000;

const PLAYED = new Set(["audio/mpeg", "audio/ogg", "audio/webm", "audio/mp4"]);
/** Safe raster image MIME types (SVG is explicitly excluded: active XML/script content). */
const IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/bmp", "image/heic", "image/heif"]);
const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "heic", "heif"]);
const AUDIO_EXTS = new Set(["mp3", "m4a", "ogg", "oga", "opus", "wav", "flac", "aac", "weba"]);
const VIDEO_EXTS = new Set(["mp4", "m4v", "mov", "mkv", "avi", "ogv", "webm"]);

/** True when a pick's `accept` list names an audio or video MIME type or extension. */
const acceptsMedia = (accept: readonly string[]): boolean =>
  accept.some((a) => {
    const lower = a.toLowerCase();
    if (lower.startsWith("audio/") || lower.startsWith("video/")) return true;
    if (lower.startsWith(".")) {
      const ext = lower.slice(1);
      return AUDIO_EXTS.has(ext) || VIDEO_EXTS.has(ext);
    }
    return false;
  });

/** Per-file byte cap for `app.pick` (raw bytes): 200 MB when an applet that declared relay media picks audio/video (or
 *  anything), since only `services.upload` takes more than 25 MB; 25 MB (`FILE_MAX`) otherwise. */
export function pickMaxBytes(accept: readonly string[], hasMediaService: boolean): number {
  return hasMediaService && (accept.length === 0 || acceptsMedia(accept)) ? MEDIA_FILE_MAX : FILE_MAX;
}
const SAFE_TEXT_MIMES = new Set([
  "text/plain", "text/markdown", "text/csv", "text/tab-separated-values", "text/yaml", "text/x-yaml",
  "text/css", "text/javascript", "text/calendar", "text/vcard",
  "application/json", "application/ld+json", "application/yaml", "application/x-yaml",
  "application/toml", "application/javascript", "application/x-ndjson",
]);
const TEXT_EXTS = new Set([
  "txt", "md", "markdown", "csv", "tsv", "json", "jsonl", "ndjson", "yaml", "yml", "toml",
  "ini", "cfg", "conf", "log", "css", "js", "mjs", "cjs", "ts", "tsx", "jsx",
  "py", "rb", "rs", "go", "java", "c", "h", "cpp", "hpp", "sh", "bash", "zsh", "sql",
  "diff", "patch", "ics", "vcf",
]);
const EXT_TO_MIME: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
  avif: "image/avif", bmp: "image/bmp", heic: "image/heic", heif: "image/heif",
  mp3: "audio/mpeg", m4a: "audio/mp4", ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/ogg",
  wav: "audio/wav", flac: "audio/flac", aac: "audio/aac", webm: "video/webm",
  mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", mkv: "video/x-matroska",
  pdf: "application/pdf",
  txt: "text/plain", md: "text/markdown", markdown: "text/markdown", csv: "text/csv", tsv: "text/tab-separated-values",
  json: "application/json", yaml: "text/yaml", yml: "text/yaml", toml: "application/toml",
  xml: "application/xml", css: "text/css", js: "text/javascript", log: "text/plain",
  epub: "application/epub+zip", zip: "application/zip",
};

/** The extension a stored file of `type` is named with (the hub serves a stored file by its name): the name's own when
 *  it already means that type (notes.txt as text/plain), else the type's usual one (text/plain: txt), else null. */
export function extensionFor(type: string, name?: string | null): string | null {
  const own = extOf(name);
  if (own && EXT_TO_MIME[own] === type) return own;
  const sub = (type.split("/")[1] ?? "").toLowerCase();
  if (EXT_TO_MIME[sub] === type) return sub;
  return Object.keys(EXT_TO_MIME).find((e) => EXT_TO_MIME[e] === type) ?? null;
}

const extOf = (nameOrPath?: string | null): string => {
  if (!nameOrPath) return "";
  const base = nameOrPath.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  return dot > 0 && dot < base.length - 1 ? base.slice(dot + 1).toLowerCase() : "";
};

/** The sound type its first bytes say, of the four played; null for anything else (a page dressed up as a sound). */
export function audioMagicType(bytes: ArrayBuffer | Uint8Array): string | null {
  const b = bytes instanceof Uint8Array ? bytes.subarray(0, 8) : new Uint8Array(bytes.slice(0, 8));
  if (b.length < 4) return null;
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return "audio/webm"; // EBML (WebM)
  if (b[0] === 0x4f && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53) return "audio/ogg"; // OggS
  if ((b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return "audio/mpeg"; // ID3, or an MPEG frame
  if (b.length >= 8 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) return "audio/mp4"; // ftyp (M4A)
  return null;
}

/** True when bytes contain no NUL byte in the first 8 KiB and do not look like SVG. */
export function isSafeTextBytes(bytes: ArrayBuffer | Uint8Array): boolean {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (isSvgBytes(b)) return false;
  const n = Math.min(b.length, 8192);
  for (let i = 0; i < n; i++) if (b[i] === 0) return false;
  return true;
}

/** The one shared file-kind classifier in the shell: `"image" | "audio" | "video" | "pdf" | "text" | "file"`.
 *  SVG (`image/svg+xml`, `.svg`, or `<svg` bytes) is NEVER classified as `"image"` so it cannot execute inside a frame. */
export function fileKind(opts: { mimeType?: string | null; path?: string | null; name?: string | null; bytes?: Uint8Array | ArrayBuffer | null }): AttachmentKind {
  const mime = mediaType(opts.mimeType);
  const ext = extOf(opts.name) || extOf(opts.path);
  if (opts.bytes && isSvgBytes(opts.bytes)) return "file";
  if (mime === "image/svg+xml" || ext === "svg" || ext === "svgz") return "file";
  if (mime === "text/html" || mime === "application/xhtml+xml" || ext === "html" || ext === "htm" || ext === "xhtml") return "file";
  // XML can be SVG or XHTML: a document, never "text" handed to a frame
  if (mime === "text/xml" || mime === "application/xml" || mime?.endsWith("+xml") || ext === "xml") return "file";
  if (mime) {
    if (IMAGE_MIMES.has(mime)) return "image";
    if (mime.startsWith("audio/")) return "audio";
    if (mime.startsWith("video/")) return "video";
    if (mime === "application/pdf") return "pdf";
    if (SAFE_TEXT_MIMES.has(mime) || mime.startsWith("text/")) return "text";
  }
  if (ext) {
    if (IMAGE_EXTS.has(ext)) return "image";
    if (AUDIO_EXTS.has(ext)) return "audio";
    if (VIDEO_EXTS.has(ext)) return "video";
    if (ext === "pdf") return "pdf";
    if (TEXT_EXTS.has(ext)) return "text";
  }
  if (opts.bytes) {
    const b = opts.bytes instanceof Uint8Array ? opts.bytes : new Uint8Array(opts.bytes);
    if (imageMagicType(b)) return "image";
    if (audioMagicType(b)) return "audio";
    if (b.length >= 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d) return "pdf";
  }
  return "file";
}

/** A record's attachment that is a safe raster picture both ways: listed as one (what the attacher wrote), and named
 *  as one (what the hub will serve it as; never SVG), for a call that never reads the bytes (attachFrom). */
export const listedPicture = (att: Record<string, unknown>, path: string): string | null => {
  const type = mediaType(att.mimeType ?? att.mime_type);
  // any listed image/* (image/jpg and the like too, as before) but SVG, on a picture's name
  if (!type || !type.startsWith("image/") || fileKind({ mimeType: type, path }) !== "image") return null;
  return fileKind({ path }) === "image" ? type : null;
};

/** A file's place in the vault's storage, from a link in a record's words (`/api/storage/<date>/<file>`, or the bare
 *  `<date>/<file>`): decoded once; null for anything else (a query, a fragment, a dot segment, a backslash, a control). */
export function storagePath(src: string): string | null {
  if (src.length > 500) return null;
  let p = src.startsWith("/api/storage/") ? src.slice("/api/storage/".length) : src;
  // a query or a fragment is judged on the link as written; a stored name's own # or ? (written %23, %3F) is its name
  if (/[?#]/.test(p)) return null;
  try { p = decodeURIComponent(p); } catch { return null; }
  if (!p || /[\\\u0000-\u001f\u007f]/.test(p) || p.startsWith("/") || p.includes("//")) return null;
  return p.split("/").length >= 2 && p.split("/").every((s) => s !== "" && !/^\.+$/.test(s.trim())) ? p : null;
}

/** A path as the hub lists it (`<date>/<file>`): taken as written, never decoded; null for anything else. */
export function listedPath(p: string): string | null {
  if (!p || p.length > 500 || /[\\\u0000-\u001f\u007f]/.test(p) || p.startsWith("/") || p.includes("//")) return null;
  const segs = p.split("/");
  return segs.length >= 2 && segs.every((s) => s !== "" && !/^\.+$/.test(s.trim())) ? p : null;
}

/** Human display name for a storage path (`2026-11-23/1763912345678-owl.png` → `owl.png`). */
export function displayNameOfPath(path: string): string {
  const base = path.split("/").pop() ?? "file";
  const stripped = base
    .replace(/^\d{10,14}-(.+)$/, "$1")
    .replace(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-(.+)$/i, "$1");
  return bareName(stripped || base);
}

/** Markdown embed string `![<escaped-name>](/api/storage/<encoded-path>)` for an attachment. */
export function embedMarkdown(name: string, path: string): string {
  const clean = (name || displayNameOfPath(path)).replace(/[\r\n\u0000-\u001f\u007f]/g, " ").trim() || "file";
  const escaped = clean.replace(/\\/g, "\\\\").replace(/\[/g, "\\[").replace(/\]/g, "\\]");
  const encoded = path.split("/").map((s) => encodeURIComponent(s).replace(/\(/g, "%28").replace(/\)/g, "%29")).join("/");
  return `![${escaped}](/api/storage/${encoded})`;
}

/** Parse a legacy `.part` upload manifest (`note.metadata.upload`) without importing upload.ts. */
function readUploadManifest(raw: unknown): { name: string; type: string; size: number; parts: { path: string; size: number; sha256: string; id: string | null }[] } | null {
  if (!plain(raw)) return null;
  if (typeof raw.name !== "string" || typeof raw.type !== "string" || typeof raw.size !== "number" || !Array.isArray(raw.parts) || !raw.parts.length) return null;
  const parts: { path: string; size: number; sha256: string; id: string | null }[] = [];
  for (const p of raw.parts) {
    if (!plain(p) || typeof p.path !== "string" || typeof p.size !== "number" || typeof p.sha256 !== "string") return null;
    parts.push({ path: p.path, size: p.size, sha256: p.sha256, id: typeof p.id === "string" ? p.id : null });
  }
  return { name: raw.name, type: raw.type, size: raw.size, parts };
}

const pathOfRow = (row: unknown): unknown => (row && typeof row === "object" ? (row as Record<string, unknown>).path : row);
const createdAtOf = (row: unknown): unknown => {
  const o = row as Record<string, unknown> | null;
  return o && typeof o === "object" ? o.createdAt ?? o.created_at : undefined;
};
/** A record's recordings sent in parts, each its parts in order. Parts carry only their number (`segment_index`), so
 *  in the order they were sent a part numbered no higher than the one before starts another recording. */
export function recordingRuns<T>(rows: readonly T[], indexOf: (row: T) => number | null | undefined, createdOf: (row: T) => unknown = createdAtOf, pathOf: (row: T) => unknown = pathOfRow): T[][] {
  const all = rows.flatMap((row) => { const index = indexOf(row); return typeof index === "number" ? [{ row, index, at: createdOf(row), path: pathOf(row) }] : []; });
  // in the order they were sent: the hub lists a record's files by when each came (core: ORDER BY created_at); sorted
  // again where every row says so, as a list handed on may not keep that order
  if (all.every((p) => typeof p.at === "string" && p.at)) all.sort((a, b) => (a.at as string).localeCompare(b.at as string));
  // a part attached twice (an attach tried again after a lost answer) is one part, the first
  const seen = new Set<unknown>();
  const parts = all.filter((p) => !seen.has(p.path) && (seen.add(p.path), true));
  const runs: { row: T; index: number }[][] = [];
  let run: { row: T; index: number }[] | null = null;
  for (const { row, index } of parts) {
    if (!run || index <= run[run.length - 1].index) runs.push((run = []));
    run.push({ row, index });
  }
  return runs.map((r) => r.map((x) => x.row));
}

const finitePos = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);

/** Normalize raw hub attachment rows into the unified `Attachment[]` shape, collapsing legacy `.part` upload manifests
 *  (stored in `note.fields.upload` / `note.metadata.upload`, and earlier files' finished ones in `uploaded`) into a
 *  single logical `Attachment` entry each. */
export function normalizeAttachments(
  rawList: readonly unknown[],
  note?: { id?: string; metadata?: Record<string, unknown> | null; fields?: Record<string, unknown> | null },
): Attachment[] {
  const uploadRaw = note?.fields?.upload ?? note?.metadata?.upload;
  const uploadedRaw = note?.fields?.uploaded ?? note?.metadata?.uploaded;
  const manifests = [uploadRaw, ...(Array.isArray(uploadedRaw) ? uploadedRaw : [])].map(readUploadManifest).filter((m): m is NonNullable<typeof m> => !!m);
  // each piece's file (its manifest), and the files already listed
  const byPiece = new Map(manifests.flatMap((m) => m.parts.map((p) => [p.path, m] as const)));
  const collapsedSet = new Set<object>();
  const out: Attachment[] = [];

  for (const item of rawList) {
    if (!plain(item) || typeof item.path !== "string") continue;
    // the hub's own path, as it is (not decoded: a stored name may hold a % or a #), its shape checked
    const sp = listedPath(item.path);
    if (!sp) continue;
    const manifest = byPiece.get(sp);
    if (manifest) {
      if (collapsedSet.has(manifest)) continue;
      collapsedSet.add(manifest);
      const firstPath = listedPath(manifest.parts[0].path) ?? sp;
      const name = bareName(manifest.name);
      const type = mediaType(manifest.type) ?? EXT_TO_MIME[extOf(name)] ?? "application/octet-stream";
      const kind = fileKind({ mimeType: type, name, path: firstPath });
      const createdAt = typeof item.createdAt === "string" ? item.createdAt : typeof item.created_at === "string" ? item.created_at : null;
      out.push({
        id: ((): string | null => {
          const first = rawList.find((a): a is Record<string, unknown> => plain(a) && typeof a.path === "string" && listedPath(a.path) === firstPath);
          return (first && typeof first.id === "string" ? first.id : null) ?? manifest.parts[0].id ?? null;
        })(),
        path: firstPath,
        name,
        type,
        kind,
        size: manifest.size,
        // in several pieces no one link shows it: no embed (its first piece alone is no picture)
        embed: manifest.parts.length > 1 ? "" : embedMarkdown(name, firstPath),
        ...(createdAt ? { createdAt } : {}),
        ...(note?.id ? { recordId: note.id } : {}),
        ...(manifest.parts.length > 1 ? { parts: manifest.parts.length } : {}),
      });
      continue;
    }
    const meta = plain(item.metadata) ? item.metadata : {};
    const rawName = typeof item.filename === "string" && item.filename.trim()
      ? item.filename
      : typeof item.name === "string" && item.name.trim()
        ? item.name
        : typeof meta.name === "string" && meta.name.trim()
          ? meta.name
          // the hub's own word for the name a file came with (its upload tickets keep it)
          : typeof meta.original_name === "string" && meta.original_name.trim()
            ? meta.original_name
            : null;
    const name = rawName ? bareName(rawName) : displayNameOfPath(sp);
    const type = mediaType(item.mimeType ?? item.mime_type) ?? EXT_TO_MIME[extOf(name) || extOf(sp)] ?? "application/octet-stream";
    const kind = fileKind({ mimeType: type, name, path: sp });
    const size = typeof item.size === "number" && Number.isFinite(item.size)
      ? item.size
      : typeof item.byteSize === "number" && Number.isFinite(item.byteSize)
        ? item.byteSize
        : null;
    const createdAt = typeof item.createdAt === "string" ? item.createdAt : typeof item.created_at === "string" ? item.created_at : null;
    const width = finitePos(item.width ?? meta.width);
    const height = finitePos(item.height ?? meta.height);
    const seconds = finitePos(item.seconds ?? item.duration ?? meta.seconds ?? meta.duration);
    const seg = item.segment_index ?? item.segmentIndex ?? meta.segment_index ?? meta.segmentIndex;
    const segment = typeof seg === "number" && Number.isInteger(seg) && seg >= 0 ? seg : undefined;
    const transcribeStatus = parseTranscribeStatus(item.transcribeStatus ?? item.transcribe_status ?? meta.transcribe_status ?? meta.transcribeStatus) ?? undefined;
    const transcribeProgress = parseTranscribeProgress(item.transcribeProgress ?? item.transcribe_progress ?? meta.transcribe_progress ?? meta.transcribeProgress) ?? undefined;
    out.push({
      id: typeof item.id === "string" ? item.id : null,
      path: sp,
      name,
      type,
      kind,
      size,
      embed: embedMarkdown(name, sp),
      ...(createdAt ? { createdAt } : {}),
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}),
      ...(seconds !== undefined ? { seconds } : {}),
      ...(note?.id ? { recordId: note.id } : {}),
      ...(segment !== undefined ? { segment } : {}),
      ...(transcribeStatus !== undefined ? { transcribeStatus } : {}),
      ...(transcribeProgress !== undefined ? { transcribeProgress } : {}),
    });
  }
  return out;
}

/** Character-windowed slice for `vault.text`. */
export function sliceTextWindow(full: string, offset = 0, length = DEFAULT_TEXT_WINDOW): { text: string; total: number; next: number | null } {
  const total = full.length;
  const start = Math.max(0, Math.min(offset, total));
  let end = Math.min(total, start + length);
  // never between the two halves of a character (an emoji): the window ends before it
  if (end < total && end > start + 1 && /[\uD800-\uDBFF]/.test(full[end - 1] ?? "")) end--;
  return { text: full.slice(start, end), total, next: end < total ? end : null };
}

/** Each record's attachments as the hub listed them in the last 10 s, 20 records at most: a note's pictures ask once,
 *  not once each. `read` asks the hub; `charge` is paid only when it does. */
export function attachmentLists(read: (key: string) => Promise<unknown>) {
  const lists = new Map<string, { at: number; rows: Promise<unknown[]> }>();
  /** `fresh`: asked of the hub whatever is kept (a write is judged on it). */
  const of = (key: string, charge: () => void, fresh = false): Promise<unknown[]> => {
    const hit = lists.get(key);
    if (hit && !fresh && Date.now() - hit.at < 10_000) return hit.rows;
    charge();
    const rows = read(key).then((raw) => (Array.isArray(raw) ? raw : plain(raw) && Array.isArray(raw.attachments) ? raw.attachments as unknown[] : []));
    rows.catch(() => { if (lists.get(key)?.rows === rows) lists.delete(key); });
    lists.set(key, { at: Date.now(), rows });
    while (lists.size > 20) lists.delete(lists.keys().next().value as string);
    return rows;
  };
  /** A record given a file: its list is asked again next time. */
  return Object.assign(of, { forget: (key: string) => { lists.delete(key); } });
}

type KindRule = {
  kind: AttachmentKind;
  max: number;
  tooLarge: string;
  servedOk: (type: string) => boolean;
  verify: (bytes: ArrayBuffer, servedType: string) => string | null;
};

const PICTURE_RULE: KindRule = {
  kind: "image",
  max: FILE_MAX,
  tooLarge: "too_large: a file over 25 MB isn't handed over",
  servedOk: (t) => fileKind({ mimeType: t }) === "image",
  verify: (bytes) => imageMagicType(bytes),
};

const SOUND_RULE: KindRule = {
  kind: "audio",
  max: AUDIO_MAX,
  tooLarge: "too_large: a sound over 1 MB isn't handed over",
  servedOk: (t) => PLAYED.has(t),
  verify: (bytes, servedType) => (audioMagicType(bytes) === servedType ? servedType : null),
};

/** The type the hub gives a stored file it can't type by its name. */
const UNTYPED = new Set(["application/octet-stream"]);

const TEXT_RULE: KindRule = {
  kind: "text",
  max: FILE_MAX,
  tooLarge: "too_large: a file over 25 MB isn't handed over",
  // the hub types a stored file by its name: one it can't (.conf, .ini) comes as octet-stream; its bytes are checked
  servedOk: (t) => fileKind({ mimeType: t }) === "text" || UNTYPED.has(t),
  verify: (bytes, servedType) => (isSafeTextBytes(bytes) ? servedType : null),
};

/** What a refusal says is handed over, as the call's rules allow. */
const handedOver = (opts: { sounds?: boolean; text?: boolean }) =>
  `only ${["a picture", ...(opts.sounds ? ["a short sound"] : []), ...(opts.text ? ["a text file"] : [])].join(", ").replace(/, ([^,]*)$/, " or $1")} is handed over`;

/** Pre-flight check of an attachment row from the hub's list (before any bytes are downloaded or read from cache). */
export function checkListedAttachment(
  want: string,
  list: unknown[],
  opts: { sounds?: boolean; text?: boolean },
): { att: Record<string, unknown>; rule: KindRule } {
  const att = list.find((a): a is Record<string, unknown> => plain(a) && a.path === want);
  if (!att) throw new ContractError(ERROR_CODES.outOfScope, "not attached to this record");
  const refused = () => new ContractError(ERROR_CODES.outOfScope, handedOver(opts));
  const listedMime = mediaType(att.mimeType ?? att.mime_type);
  const k = fileKind({ mimeType: listedMime, path: want });
  const rules: KindRule[] = [PICTURE_RULE, ...(opts.sounds ? [SOUND_RULE] : []), ...(opts.text ? [TEXT_RULE] : [])];
  const rule = rules.find((r) => r.kind === k);
  if (!rule) throw refused();
  if (rule.kind === "audio" && listedMime && !PLAYED.has(listedMime)) throw refused();
  // Check listed attachment size BEFORE downloading bytes
  const listedSize = typeof att.size === "number" ? att.size : typeof att.byteSize === "number" ? att.byteSize : null;
  if (listedSize !== null && listedSize > rule.max) throw new ContractError(ERROR_CODES.tooLarge, rule.tooLarge);
  return { att, rule };
}

/** The file at storage path `want` (from storagePath), only when it is in the record's attachment list:
 *  checked by kind and listed size BEFORE downloading, then verified on served type, actual size, and first-bytes magic
 *  numbers (refusing SVG locally so SVG can never execute inside a frame). */
async function attachedFile(
  want: string,
  list: unknown[],
  read: (path: string) => Promise<Blob>,
  failed: (e: unknown) => ContractError,
  opts: { sounds: boolean; text: boolean },
): Promise<{ type: string; bytes: ArrayBuffer; kind: AttachmentKind }> {
  const { rule } = checkListedAttachment(want, list, opts);
  const refused = () => new ContractError(ERROR_CODES.outOfScope, handedOver(opts));
  let blob: Blob;
  try { blob = await read(want); } catch (e) { throw failed(e); }
  const type = mediaType(blob.type);
  if (!type || !rule.servedOk(type)) throw refused();
  if (blob.size > rule.max) throw new ContractError(ERROR_CODES.tooLarge, rule.tooLarge);
  const bytes = await blob.arrayBuffer();
  if (bytes.byteLength > rule.max) throw new ContractError(ERROR_CODES.tooLarge, rule.tooLarge);
  const verified = rule.verify(bytes, type);
  if (!verified) throw refused();
  return { type: verified, bytes, kind: rule.kind };
}

/** A picture attached to the record (strict image-only with first-bytes raster verification; refuses SVG). */
export const attachedPicture = (want: string, list: unknown[], read: (path: string) => Promise<Blob>, failed: (e: unknown) => ContractError) =>
  attachedFile(want, list, read, failed, { sounds: false, text: false });
/** A picture or safe text file attached to the record (`vaults.file`: draws pictures & reads text, refuses SVG/audio/video). */
export const attachedVaultsMedia = (want: string, list: unknown[], read: (path: string) => Promise<Blob>, failed: (e: unknown) => ContractError) =>
  attachedFile(want, list, read, failed, { sounds: false, text: true });
/** A picture, a short sound (≤ 1 MiB), or a safe text file attached to the record (`vault.file`). */
export const attachedMedia = (want: string, list: unknown[], read: (path: string) => Promise<Blob>, failed: (e: unknown) => ContractError) =>
  attachedFile(want, list, read, failed, { sounds: true, text: true });
