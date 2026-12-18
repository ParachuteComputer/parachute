// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CANT_STRIP, readJpegOrientation, strippedFile, stripJpegExif, stripPhotoExif, stripPngMetadata, stripWebpMetadata } from "./stripExif";

/** Build a synthetic JPEG with SOI, APP1 (EXIF with Make + DateTime + GPS + Orientation), COM, SOF0, SOS, EOI. */
function makeJpegWithExif(orientation: number): Uint8Array {
  const exifText = new TextEncoder().encode("GPS 40.0150N 105.2705W 2026:12:16 10:00:00");
  // Little-endian TIFF header + IFD0 (2 entries: Orientation + ImageDescription carrying GPS/date string)
  const tiffLen = 8 + 2 + 24 + 4 + exifText.length + 1;
  const app1Payload = new Uint8Array(6 + tiffLen);
  app1Payload.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 0); // "Exif\0\0"
  const tv = new DataView(app1Payload.buffer, 6);
  app1Payload[6] = 0x49; app1Payload[7] = 0x49; // "II"
  tv.setUint16(2, 42, true);
  tv.setUint32(4, 8, true); // IFD0 at offset 8
  tv.setUint16(8, 2, true); // 2 entries
  // Entry 1: Orientation (0x0112), SHORT (3), count 1, value = orientation
  tv.setUint16(10, 0x0112, true);
  tv.setUint16(12, 3, true);
  tv.setUint32(14, 1, true);
  tv.setUint16(18, orientation, true);
  // Entry 2: ImageDescription (0x010E), ASCII (2), count = exifText.length + 1, offset = 38
  tv.setUint16(22, 0x010e, true);
  tv.setUint16(24, 2, true);
  tv.setUint32(26, exifText.length + 1, true);
  tv.setUint32(30, 38, true);
  tv.setUint32(34, 0, true); // next IFD = 0
  app1Payload.set(exifText, 6 + 38);

  const app1 = new Uint8Array(4 + app1Payload.length);
  app1[0] = 0xff; app1[1] = 0xe1;
  new DataView(app1.buffer).setUint16(2, app1Payload.length + 2, false);
  app1.set(app1Payload, 4);

  const comment = new TextEncoder().encode("Secret comment");
  const com = new Uint8Array(4 + comment.length);
  com[0] = 0xff; com[1] = 0xfe;
  new DataView(com.buffer).setUint16(2, comment.length + 2, false);
  com.set(comment, 4);

  const jfif = new Uint8Array([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]);
  const sof0 = new Uint8Array([0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x02, 0x00, 0x02, 0x01, 0x01, 0x11, 0x00]);
  const sosAndEoi = new Uint8Array([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x00, 0xff, 0xd9]);

  const parts = [new Uint8Array([0xff, 0xd8]), jfif, app1, com, sof0, sosAndEoi];
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let pos = 0;
  for (const p of parts) { out.set(p, pos); pos += p.length; }
  return out;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  return out;
}

describe("stripPhotoExif (T-765 Phase 1)", () => {
  it("strips ALL EXIF, GPS, timestamp, and comment segments from a normal-orientation JPEG without bloating size", async () => {
    const raw = makeJpegWithExif(1);
    expect(Buffer.from(raw).includes("Exif\0\0")).toBe(true);
    expect(Buffer.from(raw).includes("GPS 40.0150N")).toBe(true);
    expect(Buffer.from(raw).includes("Secret comment")).toBe(true);

    const res = await stripPhotoExif(raw.buffer.slice(0), "image/jpeg", "trail.jpg");
    expect(res.stripped).toBe(true);
    expect(res.type).toBe("image/jpeg");
    const out = Buffer.from(res.bytes);
    expect(out.length).toBeLessThan(raw.length);
    expect(out[0]).toBe(0xff);
    expect(out[1]).toBe(0xd8);
    expect(out[out.length - 2]).toBe(0xff);
    expect(out[out.length - 1]).toBe(0xd9);
    expect(out.includes("Exif\0\0")).toBe(false);
    expect(out.includes("GPS 40.0150N")).toBe(false);
    expect(out.includes("2026:12:16")).toBe(false);
    expect(out.includes("Secret comment")).toBe(false);
    expect(out.includes("JFIF\0")).toBe(true);
  });

  it("strips camera Make/GPS/timestamps from rotated exif-photo.jpg while preserving Orientation=6 and keeping size smaller", async () => {
    const fixture = readFileSync(join(__dirname, "../../e2e/fixtures/exif-photo.jpg"));
    expect(fixture.includes("Made-up Phone")).toBe(true);
    expect(readJpegOrientation(fixture)).toBe(6);

    const ab = new Uint8Array(fixture).buffer;
    const res = await stripPhotoExif(ab, "image/jpeg", "exif-photo.jpg");
    expect(res.stripped).toBe(true);
    const out = Buffer.from(res.bytes);
    expect(out.includes("Made-up Phone")).toBe(false);
    expect(readJpegOrientation(out)).toBe(6);
    expect(out.length).toBeLessThan(fixture.length);
  });

  it("strips eXIf, tEXt, and tIME chunks from PNG while preserving IHDR/IDAT/IEND", async () => {
    const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const ihdr = pngChunk("IHDR", new Uint8Array([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]));
    const exif = pngChunk("eXIf", new TextEncoder().encode("GPS 40.0N 105.2W"));
    const text = pngChunk("tEXt", new TextEncoder().encode("Author\0Secret Location"));
    const time = pngChunk("tIME", new Uint8Array([7, 234, 12, 16, 10, 0, 0]));
    const idat = pngChunk("IDAT", new Uint8Array([1, 2, 3, 4]));
    const iend = pngChunk("IEND", new Uint8Array(0));
    const parts = [sig, ihdr, exif, text, time, idat, iend];
    const raw = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
    let pos = 0;
    for (const p of parts) { raw.set(p, pos); pos += p.length; }

    const cleaned = stripPngMetadata(raw);
    const buf = Buffer.from(cleaned);
    expect(buf.length).toBeLessThan(raw.length);
    expect(buf.includes("IHDR")).toBe(true);
    expect(buf.includes("IDAT")).toBe(true);
    expect(buf.includes("IEND")).toBe(true);
    expect(buf.includes("eXIf")).toBe(false);
    expect(buf.includes("tEXt")).toBe(false);
    expect(buf.includes("tIME")).toBe(false);
    expect(buf.includes("Secret Location")).toBe(false);
  });

  it("strips EXIF and XMP chunks from WebP and clears VP8X EXIF/XMP flags", () => {
    const vp8x = new Uint8Array(18);
    vp8x.set(new TextEncoder().encode("VP8X"), 0);
    new DataView(vp8x.buffer).setUint32(4, 10, true);
    vp8x[8] = 0x08 | 0x04 | 0x10; // EXIF + XMP + Alpha

    const vp8 = new Uint8Array(12);
    vp8.set(new TextEncoder().encode("VP8 "), 0);
    new DataView(vp8.buffer).setUint32(4, 4, true);

    const exifData = new TextEncoder().encode("ExifGPS12345");
    const exif = new Uint8Array(8 + exifData.length);
    exif.set(new TextEncoder().encode("EXIF"), 0);
    new DataView(exif.buffer).setUint32(4, exifData.length, true);
    exif.set(exifData, 8);

    const payloadLen = 4 + vp8x.length + vp8.length + exif.length;
    const raw = new Uint8Array(8 + payloadLen);
    raw.set(new TextEncoder().encode("RIFF"), 0);
    new DataView(raw.buffer).setUint32(4, payloadLen, true);
    raw.set(new TextEncoder().encode("WEBP"), 8);
    raw.set(vp8x, 12);
    raw.set(vp8, 12 + vp8x.length);
    raw.set(exif, 12 + vp8x.length + vp8.length);

    const cleaned = stripWebpMetadata(raw);
    const buf = Buffer.from(cleaned);
    expect(buf.length).toBeLessThan(raw.length);
    expect(buf.includes("EXIF")).toBe(false);
    expect(buf.includes("ExifGPS12345")).toBe(false);
    // Alpha bit (0x10) preserved, EXIF (0x08) and XMP (0x04) cleared
    expect(cleaned[12 + 8]).toBe(0x10);
    expect(new DataView(cleaned.buffer, cleaned.byteOffset).getUint32(4, true)).toBe(cleaned.length - 8);
  });

  it("leaves non-photo files untouched", async () => {
    const pdf = new TextEncoder().encode("%PDF-1.7\nhello");
    const res = await stripPhotoExif(pdf.buffer.slice(0), "application/pdf", "doc.pdf");
    expect(res.stripped).toBe(false);
    expect(Buffer.from(res.bytes).toString()).toBe("%PDF-1.7\nhello");
    expect(stripJpegExif(pdf)).toBe(pdf);
  });

  it("keeps every scan's data and nothing after EOI (a phone's trailer with the capture time, a motion photo)", () => {
    const app1 = new Uint8Array([0xff, 0xe1, 0x00, 0x0a, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0x4d, 0x4d]);
    const sof2 = new Uint8Array([0xff, 0xc2, 0x00, 0x0b, 0x08, 0x00, 0x02, 0x00, 0x02, 0x01, 0x01, 0x11, 0x00]);
    const sos = new Uint8Array([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00]);
    // coded data with a stuffed FF00, a restart marker and a fill byte: all data, kept as they are
    const scan1 = new Uint8Array([0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, 0xff, 0xff, 0xd1, 0x78]);
    const dht = new Uint8Array([0xff, 0xc4, 0x00, 0x05, 0x10, 0x01, 0x02]);
    const xmpBetween = new Uint8Array([0xff, 0xe1, 0x00, 0x07, 0x58, 0x4d, 0x50, 0x21, 0x21]);
    const scan2 = new Uint8Array([0x9a, 0xbc]);
    const eoi = new Uint8Array([0xff, 0xd9]);
    const trailer = new TextEncoder().encode("Image_UTC_Data1702720800000");
    const parts = [new Uint8Array([0xff, 0xd8]), app1, sof2, sos, scan1, dht, xmpBetween, sos, scan2, eoi, trailer];
    const raw = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) { raw.set(p, at); at += p.length; }

    const out = Buffer.from(stripJpegExif(raw));
    const want = Buffer.concat([new Uint8Array([0xff, 0xd8]), sof2, sos, scan1, dht, sos, scan2, eoi].map((p) => Buffer.from(p)));
    expect(out.equals(want)).toBe(true);
    expect(out.includes("Image_UTC_Data")).toBe(false);
  });

  it("a file: cleaned by its bytes when its type is unknown; a photo it can't clean is refused, never sent as it is", async () => {
    const raw = makeJpegWithExif(1);
    const unnamed = new File([raw], "IMG_0001", { type: "" });
    const out = await strippedFile(unnamed);
    expect(out.type).toBe("image/jpeg");
    expect(Buffer.from(await out.arrayBuffer()).includes("GPS 40.0150N")).toBe(false);
    // (no createImageBitmap here, as in a browser that can't read HEIC)
    const heic = new File([new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 1, 2, 3, 4])], "IMG_0002.heic", { type: "image/heic" });
    await expect(strippedFile(heic)).rejects.toThrow(CANT_STRIP);
    // a JPEG it can't parse (a stray byte between segments) is refused too, never handed on with its EXIF
    const stray = new Uint8Array([...raw.subarray(0, 20), 0x00, ...raw.subarray(20)]);
    await expect(strippedFile(new File([stray], "odd.jpg", { type: "image/jpeg" }))).rejects.toThrow(CANT_STRIP);
    // a text file named .jpg is no photo: it goes as it is
    const words = new File([new TextEncoder().encode("not a picture")], "notes.jpg", { type: "image/jpeg" });
    expect(await strippedFile(words)).toBe(words);
    // a camera's JPEG whose type says image/jpg is cleaned all the same
    const jpg = await strippedFile(new File([raw], "lake.jpg", { type: "image/jpg" }));
    expect(Buffer.from(await jpg.arrayBuffer()).includes("GPS 40.0150N")).toBe(false);
    // an HEVC clip (its ftyp brand is HEIF's) typed as a video goes as it is
    const clip = new File([new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x76, 0x63, 1, 2, 3, 4])], "clip.mp4", { type: "video/mp4" });
    expect(await strippedFile(clip)).toBe(clip);
    const pdf = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], "a.pdf", { type: "application/pdf" });
    expect(await strippedFile(pdf)).toBe(pdf);
  });

  it("a WebP whose odd last chunk has no pad byte is read whole, its EXIF taken out", () => {
    const chunk = (cc: string, data: number[]) => [...new TextEncoder().encode(cc), data.length & 255, 0, 0, 0, ...data];
    const body = [...new TextEncoder().encode("WEBP"), ...chunk("VP8L", [1, 2, 3, 4]), ...chunk("EXIF", [9, 9, 9])];
    const raw = new Uint8Array([...new TextEncoder().encode("RIFF"), body.length & 255, 0, 0, 0, ...body]);
    const out = stripWebpMetadata(raw);
    expect(out).not.toBe(raw);
    expect(Buffer.from(out).includes("EXIF")).toBe(false);
    expect(Buffer.from(out).includes("VP8L")).toBe(true);
  });
});
