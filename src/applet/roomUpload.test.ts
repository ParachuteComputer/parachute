// What Rooms sends up for a message (T-476): the shell sends an upload's bytes as given, so Rooms, whose files go to other
// people, hands each one to services.cleanImage first. Rooms is an applet (applets/room.tsx, outside the app's build), so
// its function is taken from the file as shipped. The cleaning itself is Rust's (src-tauri/tests/media_relay.rs); here a
// stand-in takes a JPEG's EXIF segment out, as the shell's does.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { transform } from "sucrase";

const src = readFileSync(join(__dirname, "../../applets/room.tsx"), "utf8");
const from = src.indexOf("export async function forTheRoom"), to = src.indexOf("\n}\n", from) + 2;
const js = transform(src.slice(from, to).replace("export async function", "async function"), { transforms: ["typescript"] }).code;
type Svcs = { upload(id: string, bytes: ArrayBuffer, type: string, opts?: { fitToServer?: boolean }): Promise<unknown>; cleanImage?(bytes: ArrayBuffer): Promise<ArrayBuffer> };
const forTheRoom = new Function(`${js}; return forTheRoom;`)() as (s: Svcs, svc: string, bytes: ArrayBuffer, type: string) => Promise<unknown>;

const photo = readFileSync(join(__dirname, "../../e2e/fixtures/exif-photo.jpg"));
const voice = readFileSync(join(__dirname, "../../e2e/fixtures/voice.webm"));
const buf = (b: Uint8Array) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
/** A JPEG without its APP1 (EXIF) segments; anything else as it is. */
function noExif(b: ArrayBuffer): ArrayBuffer {
  const u = new Uint8Array(b);
  if (u[0] !== 0xff || u[1] !== 0xd8) return b;
  const out = [0xff, 0xd8];
  let i = 2;
  while (i + 4 <= u.length && u[i] === 0xff && u[i + 1] !== 0xda) {
    const end = i + 2 + ((u[i + 2] << 8) | u[i + 3]);
    if (u[i + 1] !== 0xe1) out.push(...u.subarray(i, end));
    i = end;
  }
  out.push(...u.subarray(i));
  return new Uint8Array(out).buffer;
}
const hasExif = (b: ArrayBuffer) => Buffer.from(b).includes("Exif\0\0") || Buffer.from(b).includes("Made-up Phone");

test("Rooms sends a photo without its EXIF, and a voice note as it is, each fitted to the server", async () => {
  expect(hasExif(buf(photo))).toBe(true);
  const sent: { bytes: ArrayBuffer; type: string; fit?: boolean }[] = [];
  const svcs: Svcs = { upload: async (_id, bytes, type, o) => { sent.push({ bytes, type, fit: o?.fitToServer }); return { url: "x" }; }, cleanImage: async (b) => noExif(b) };
  await forTheRoom(svcs, "rooms", buf(photo), "image/jpeg");
  await forTheRoom(svcs, "rooms", buf(voice), "audio/webm");
  // a picture under another type is cleaned too: the shell's cleaning knows a picture by its bytes
  await forTheRoom(svcs, "rooms", buf(photo), "application/octet-stream");
  expect(sent.map((s) => s.type)).toEqual(["image/jpeg", "audio/webm", "application/octet-stream"]);
  // a picture the server says is too large goes smaller rather than staying unsent (as before 12-01's split)
  expect(sent.every((s) => s.fit === true)).toBe(true);
  expect(hasExif(sent[0].bytes)).toBe(false);
  expect(Buffer.from(sent[0].bytes).equals(Buffer.from(noExif(buf(photo))))).toBe(true);
  expect(Buffer.from(sent[1].bytes).equals(voice)).toBe(true);
  expect(hasExif(sent[2].bytes)).toBe(false);
});

test("every upload in Rooms goes through forTheRoom", () => {
  const calls = [...src.matchAll(/\.upload\(/g)].map((m) => m.index!);
  expect(calls.length).toBeGreaterThan(0);
  expect(calls.every((i) => i > from && i < to), "an upload outside forTheRoom skips the cleaning").toBe(true);
  expect(src).toContain("await forTheRoom(services, svc, bytes, f.type)");
});
