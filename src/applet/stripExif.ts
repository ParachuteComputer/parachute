// One-shot Attach sheet photo metadata stripping (T-765 Phase 1): removes EXIF location, timestamps, camera/device
// info, XMP, IPTC and comments from picked or captured photos by default before handing bytes to an applet or upload.
// Lossless and never larger than the original: no re-compression.
// - JPEG: segment strip; a turned photo keeps a 36-byte EXIF block holding only its Orientation, so it shows upright.
// - PNG: chunk strip (drops eXIf, tEXt, iTXt, zTXt, tIME).
// - WebP: RIFF chunk strip (drops EXIF, XMP , clears the VP8X flags).
// - HEIC/HEIF/AVIF: re-encoded to a clean JPEG where the browser can decode them; unchanged otherwise.
// - Non-photos (PDF, audio, video, GIF, text, SVG): untouched.
import { imageMagicType, mediaType } from "./files.ts";

const STRIPPABLE_PHOTO_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "image/avif",
]);

/** True when the MIME type or leading magic bytes identify a raster photo that may carry EXIF/location/time metadata. */
export function isPhotoType(type: string | null | undefined, bytes?: Uint8Array | ArrayBuffer): boolean {
  if (bytes) {
    const magic = imageMagicType(bytes);
    if (magic) return STRIPPABLE_PHOTO_TYPES.has(magic);
  }
  const m = mediaType(type);
  return !!m && STRIPPABLE_PHOTO_TYPES.has(m);
}

/** Read EXIF IFD0 Orientation tag (0x0112, values 1..8) from a JPEG, or 1 if absent/invalid. */
export function readJpegOrientation(bytes: Uint8Array): number {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return 1;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let i = 2;
  while (i + 3 < bytes.length) {
    if (bytes[i] !== 0xff) break;
    while (i < bytes.length && bytes[i] === 0xff) i++;
    if (i >= bytes.length) break;
    const marker = bytes[i++];
    if (marker === 0xd9 || marker === 0xda) break; // EOI / SOS
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
    if (i + 1 >= bytes.length) break;
    const segLen = view.getUint16(i, false);
    if (segLen < 2 || i + segLen > bytes.length) break;
    // APP1 with "Exif\0\0"
    if (
      marker === 0xe1 &&
      segLen >= 16 &&
      bytes[i + 2] === 0x45 && bytes[i + 3] === 0x78 && bytes[i + 4] === 0x69 && bytes[i + 5] === 0x66 &&
      bytes[i + 6] === 0x00 && bytes[i + 7] === 0x00
    ) {
      const tiffStart = i + 8;
      const segEnd = i + segLen;
      if (tiffStart + 8 <= segEnd) {
        const le = bytes[tiffStart] === 0x49 && bytes[tiffStart + 1] === 0x49;
        const be = bytes[tiffStart] === 0x4d && bytes[tiffStart + 1] === 0x4d;
        if (le || be) {
          const magic = view.getUint16(tiffStart + 2, le);
          if (magic === 42) {
            const ifdOffset = view.getUint32(tiffStart + 4, le);
            const ifdStart = tiffStart + ifdOffset;
            if (ifdOffset >= 8 && ifdStart + 2 <= segEnd) {
              const count = view.getUint16(ifdStart, le);
              for (let n = 0; n < count; n++) {
                const entry = ifdStart + 2 + n * 12;
                if (entry + 12 > segEnd) break;
                if (view.getUint16(entry, le) === 0x0112) {
                  const val = view.getUint16(entry + 8, le);
                  return val >= 1 && val <= 8 ? val : 1;
                }
              }
            }
          }
        }
      }
    }
    i += segLen;
  }
  return 1;
}

/** Build a minimal 36-byte JPEG APP1 EXIF segment containing ONLY IFD0 Orientation (0x0112 = orientation).
 *  Zero GPS, zero timestamps, zero camera make/model/software, zero thumbnail, zero MakerNote. */
function buildOrientationOnlyApp1(orientation: number): Uint8Array {
  const seg = new Uint8Array(36);
  const v = new DataView(seg.buffer);
  // APP1 marker + length (34 = 2 length + 6 "Exif\0\0" + 8 TIFF header + 2 entry count + 12 entry + 4 next IFD)
  seg[0] = 0xff; seg[1] = 0xe1;
  v.setUint16(2, 34, false);
  // "Exif\0\0"
  seg[4] = 0x45; seg[5] = 0x78; seg[6] = 0x69; seg[7] = 0x66; seg[8] = 0x00; seg[9] = 0x00;
  // Little-endian TIFF header ("II", 42, IFD0 offset 8)
  seg[10] = 0x49; seg[11] = 0x49;
  v.setUint16(12, 42, true);
  v.setUint32(14, 8, true);
  // IFD0: 1 entry -> tag 0x0112 (Orientation), type 3 (SHORT), count 1, value = orientation
  v.setUint16(18, 1, true);
  v.setUint16(20, 0x0112, true);
  v.setUint16(22, 3, true);
  v.setUint32(24, 1, true);
  v.setUint16(28, orientation, true);
  v.setUint16(30, 0, true);
  // Next IFD offset = 0
  v.setUint32(32, 0, true);
  return seg;
}

const isIccProfileApp2 = (bytes: Uint8Array, start: number, segLen: number): boolean => {
  if (segLen < 14) return false;
  // "ICC_PROFILE\0"
  const sig = [0x49, 0x43, 0x43, 0x5f, 0x50, 0x52, 0x4f, 0x46, 0x49, 0x4c, 0x45, 0x00];
  for (let k = 0; k < sig.length; k++) if (bytes[start + 2 + k] !== sig[k]) return false;
  return true;
};

/** Lossless binary JPEG metadata strip. Removes APP1 (EXIF/GPS/DateTime/XMP), COM, APP12, APP13 (IPTC/Photoshop),
 *  and non-essential APP segments. Keeps JFIF (APP0), ICC_PROFILE (APP2), Adobe (APP14), and all image scan data.
 *  When `keepOrientation` is true and orientation is 2..8, emits a minimal orientation-only APP1 tag (36 bytes). */
export function stripJpegExif(bytes: Uint8Array, opts: { keepOrientation?: boolean } = {}): Uint8Array {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return bytes;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const orientation = opts.keepOrientation ? readJpegOrientation(bytes) : 1;
  const parts: Uint8Array[] = [bytes.subarray(0, 2)]; // SOI
  let insertedOrientation = false;
  let i = 2;
  while (i < bytes.length) {
    if (bytes[i] !== 0xff) {
      // Malformed header — return untouched rather than corrupting image data
      return bytes;
    }
    const markerStart = i;
    while (i < bytes.length && bytes[i] === 0xff) i++;
    if (i >= bytes.length) return bytes;
    const marker = bytes[i++];
    // the orientation block goes right after SOI, or after a leading APP0 (JFIF must come first)
    if (orientation > 1 && !insertedOrientation && marker !== 0xe0) {
      parts.push(buildOrientationOnlyApp1(orientation));
      insertedOrientation = true;
    }
    if (marker === 0xda) {
      // a scan: its header, then its coded data up to the next marker (stuffed FF00, restarts and fill bytes are data);
      // what follows (another scan's tables, EOI) goes round again, so nothing after EOI is kept: a phone's trailer
      // (capture time, a motion photo's video, MPF's second pictures) goes with the rest of the metadata
      if (i + 1 >= bytes.length) return bytes;
      const headerLen = view.getUint16(i, false);
      if (headerLen < 2 || i + headerLen > bytes.length) return bytes;
      let j = i + headerLen;
      while (j + 1 < bytes.length) {
        if (bytes[j] === 0xff) {
          const next = bytes[j + 1]!;
          if (next !== 0x00 && next !== 0xff && !(next >= 0xd0 && next <= 0xd7)) break;
        }
        j++;
      }
      if (j + 1 >= bytes.length) { parts.push(bytes.subarray(markerStart)); break; }
      parts.push(bytes.subarray(markerStart, j));
      i = j;
      continue;
    }
    if (marker === 0xd9) {
      parts.push(bytes.subarray(markerStart, i));
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      parts.push(bytes.subarray(markerStart, i));
      continue;
    }
    if (i + 1 >= bytes.length) return bytes;
    const segLen = view.getUint16(i, false);
    if (segLen < 2 || i + segLen > bytes.length) return bytes;
    const segEnd = i + segLen;
    const keep =
      marker === 0xe0 || // APP0 (JFIF)
      marker === 0xee || // APP14 (Adobe color transform)
      (marker === 0xe2 && isIccProfileApp2(bytes, i, segLen)) || // APP2 ICC color profile
      (marker < 0xe0 && marker !== 0xfe) || // SOF*, DHT, DQT, DRI, etc.
      marker > 0xef; // non-APP, non-COM markers (COM is 0xFE, excluded below)
    if (keep && marker !== 0xfe) {
      parts.push(bytes.subarray(markerStart, segEnd));
    }
    i = segEnd;
  }
  const total = parts.reduce((sum, p) => sum + p.byteLength, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) { out.set(p, pos); pos += p.byteLength; }
  return out;
}

const PNG_DROP_CHUNKS = new Set(["eXIf", "tEXt", "iTXt", "zTXt", "tIME"]);

/** Lossless binary PNG metadata strip: removes eXIf, tEXt, iTXt, zTXt, and tIME chunks while keeping all image,
 *  transparency, color-profile, and animation chunks verbatim. */
export function stripPngMetadata(bytes: Uint8Array): Uint8Array {
  if (
    bytes.length < 20 ||
    bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47 ||
    bytes[4] !== 0x0d || bytes[5] !== 0x0a || bytes[6] !== 0x1a || bytes[7] !== 0x0a
  ) return bytes;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const parts: Uint8Array[] = [bytes.subarray(0, 8)];
  let i = 8;
  let sawIend = false;
  while (i + 12 <= bytes.length) {
    const len = view.getUint32(i, false);
    const chunkEnd = i + 12 + len;
    if (chunkEnd > bytes.length) return bytes; // truncated — leave untouched
    const type = String.fromCharCode(bytes[i + 4], bytes[i + 5], bytes[i + 6], bytes[i + 7]);
    if (!PNG_DROP_CHUNKS.has(type)) {
      parts.push(bytes.subarray(i, chunkEnd));
    }
    i = chunkEnd;
    if (type === "IEND") { sawIend = true; break; }
  }
  if (!sawIend) return bytes;
  const total = parts.reduce((sum, p) => sum + p.byteLength, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) { out.set(p, pos); pos += p.byteLength; }
  return out;
}

/** Lossless binary WebP metadata strip: removes EXIF and XMP  RIFF chunks, clears EXIF/XMP flags in VP8X,
 *  and updates the RIFF container size. */
export function stripWebpMetadata(bytes: Uint8Array): Uint8Array {
  if (
    bytes.length < 20 ||
    bytes[0] !== 0x52 || bytes[1] !== 0x49 || bytes[2] !== 0x46 || bytes[3] !== 0x46 ||
    bytes[8] !== 0x57 || bytes[9] !== 0x45 || bytes[10] !== 0x42 || bytes[11] !== 0x50
  ) return bytes;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = Math.min(bytes.length, 8 + view.getUint32(4, true));
  const chunks: Uint8Array[] = [];
  let i = 12;
  while (i + 8 <= end) {
    const fourcc = String.fromCharCode(bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]);
    const len = view.getUint32(i + 4, true);
    // (an odd last chunk some encoders write without its pad byte is whole)
    const chunkEnd = Math.min(i + 8 + len + (len & 1), i + 8 + len === end ? end : Infinity);
    if (chunkEnd > end) return bytes; // truncated — leave untouched
    if (fourcc !== "EXIF" && fourcc !== "XMP ") {
      if (fourcc === "VP8X" && len >= 10) {
        const copy = bytes.slice(i, chunkEnd);
        // Clear XMP (bit 2 = 0x04) and EXIF (bit 3 = 0x08) flags
        copy[8] &= ~(0x04 | 0x08);
        chunks.push(copy);
      } else {
        chunks.push(bytes.subarray(i, chunkEnd));
      }
    }
    i = chunkEnd;
  }
  const payloadBytes = 4 + chunks.reduce((sum, c) => sum + c.byteLength, 0);
  const out = new Uint8Array(8 + payloadBytes);
  const outView = new DataView(out.buffer);
  out.set(bytes.subarray(0, 4), 0); // "RIFF"
  outView.setUint32(4, payloadBytes, true);
  out.set(bytes.subarray(8, 12), 8); // "WEBP"
  let pos = 12;
  for (const c of chunks) { out.set(c, pos); pos += c.byteLength; }
  return out;
}

/** Try to re-encode an image via createImageBitmap + Canvas (auto-orienting pixels and stripping all metadata).
 *  Returns null if canvas/ImageBitmap is unavailable (e.g., jsdom/Node) or decoding fails. */
async function reencodeJpegViaCanvas(bytes: Uint8Array, mime: string): Promise<ArrayBuffer | null> {
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") return null;
  let bitmap: ImageBitmap | null = null;
  try {
    const blob = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], { type: mime });
    bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
    if (bitmap.width < 1 || bitmap.height < 1) return null;
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0);
    const outBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.88));
    if (!outBlob || !outBlob.size) return null;
    return await outBlob.arrayBuffer();
  } catch {
    return null;
  } finally {
    bitmap?.close();
  }
}

const toArrayBuffer = (u8: Uint8Array): ArrayBuffer => {
  const out = new ArrayBuffer(u8.byteLength);
  new Uint8Array(out).set(u8);
  return out;
};

/** Strip EXIF location, timestamp, camera, and text metadata from a photo before handing it to an applet or upload.
 *  Preserves orientation cleanly and avoids bloating file size. Non-photos are returned unchanged. */
export async function stripPhotoExif(
  bytes: ArrayBuffer,
  type: string,
  name = "photo",
): Promise<{ bytes: ArrayBuffer; type: string; name: string; stripped: boolean }> {
  const u8 = new Uint8Array(bytes);
  const magic = imageMagicType(u8);
  const detected = magic ?? mediaType(type) ?? type;
  if (!STRIPPABLE_PHOTO_TYPES.has(detected)) {
    return { bytes, type, name, stripped: false };
  }

  // (each stripper hands back its input itself when it can't read the file: then nothing was taken out)
  if (detected === "image/jpeg") {
    const cleaned = stripJpegExif(u8, { keepOrientation: true });
    return { bytes: toArrayBuffer(cleaned), type: "image/jpeg", name, stripped: cleaned !== u8 };
  }

  if (detected === "image/png") {
    const cleaned = stripPngMetadata(u8);
    return { bytes: toArrayBuffer(cleaned), type: "image/png", name, stripped: cleaned !== u8 };
  }

  if (detected === "image/webp") {
    const cleaned = stripWebpMetadata(u8);
    return { bytes: toArrayBuffer(cleaned), type: "image/webp", name, stripped: cleaned !== u8 };
  }

  // HEIC / HEIF / AVIF: convert to clean JPEG when the runtime can decode it
  const baked = await reencodeJpegViaCanvas(u8, detected);
  if (baked) {
    const jpgName = /\.(?:heic|heif|avif)$/i.test(name) ? name.replace(/\.(?:heic|heif|avif)$/i, ".jpg") : name;
    return { bytes: baked, type: "image/jpeg", name: jpgName, stripped: true };
  }
  return { bytes, type, name, stripped: false };
}

/** Said when a photo's where and when can't be taken out here (a HEIC this browser can't read, a file it can't parse,
 *  one too large to read whole). */
export const CANT_STRIP = "Parachute can't take where and when it was taken out of this photo here.";

/** The largest photo read whole to clean (a camera's photo is far smaller; a larger one is refused, never sent as it
 *  is, and the files of one pick are cleaned one at a time). */
export const STRIP_MAX = 64 * 1024 * 1024;

/** A Blob's bytes (a webview without Blob.arrayBuffer reads it with a FileReader). */
export function bytesOf(b: Blob): Promise<ArrayBuffer> {
  if (typeof b.arrayBuffer === "function") return b.arrayBuffer();
  return new Promise<ArrayBuffer>((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(r.result as ArrayBuffer);
    r.onerror = () => no(r.error ?? new Error("read failed"));
    r.readAsArrayBuffer(b);
  });
}

/** A picked file as a File without where and when it was taken (`stripPhotoExif`), anything not a photo as it was.
 *  A photo is told by its type, or by its first bytes when the type says nothing. Throws CANT_STRIP for a photo it
 *  can't clean, so a photo never goes with them unasked. */
export async function strippedFile(f: File, type: string): Promise<File> {
  if (!f.size) return f;
  const named = mediaType(type);
  if (named && named !== "application/octet-stream" && !isPhotoType(named)) return f;
  // a photo by its own first bytes (a text file named .jpg is no photo, and has nothing of this to take out)
  const magic = imageMagicType(await bytesOf(f.slice(0, 64)));
  if (!magic || !STRIPPABLE_PHOTO_TYPES.has(magic)) return f;
  if (f.size > STRIP_MAX) throw new Error(CANT_STRIP);
  const raw = await bytesOf(f);
  const cleaned = await stripPhotoExif(raw, magic, f.name);
  if (!cleaned.stripped) throw new Error(CANT_STRIP);
  return sameBytes(raw, cleaned.bytes) ? f : new File([cleaned.bytes], cleaned.name, { type: cleaned.type, lastModified: f.lastModified });
}

function sameBytes(a: ArrayBuffer, b: ArrayBuffer): boolean {
  if (a.byteLength !== b.byteLength) return false;
  const x = new Uint8Array(a), y = new Uint8Array(b);
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
}
