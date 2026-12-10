// Android's launcher icon (scripts/android-icons.sh): Parachute's glyph on its pine green, as an adaptive icon with a
// monochrome layer for themed icons, and never Tauri's default logo or Android Studio's green grid and robot again.
// A bare `tauri icon` rewrites these without the monochrome layer and on white; scripts/android-icons.sh is the way.
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { inflateSync } from "node:zlib";

const ROOT = resolve(__dirname, "..");
const RES = join(ROOT, "src-tauri/gen/android/app/src/main/res");
const EXPORT = join(ROOT, "src-tauri/icons/android");
const DENSITIES = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 } as const;
const read = (p: string) => readFileSync(p, "utf8");

// The icon's own colours, read from its source
const svg = read(join(ROOT, "assets/icon.svg"));
const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const PINE = svg.match(/<rect width="1024" height="1024"[^>]*fill="(#[0-9a-f]{6})"/i)![1].toLowerCase();
const CREAM = svg.match(/<path[^>]*fill="(#[0-9a-f]{6})"/i)![1].toLowerCase();

// An 8-bit RGBA, non-interlaced PNG (what Tauri's icon tool writes), as rows of pixels
function png(path: string) {
  const b = readFileSync(path);
  let o = 8, w = 0, h = 0;
  const idat: Buffer[] = [];
  while (o < b.length) {
    const len = b.readUInt32BE(o), type = b.toString("latin1", o + 4, o + 8), data = b.subarray(o + 8, o + 8 + len);
    if (type === "IHDR") {
      w = data.readUInt32BE(0); h = data.readUInt32BE(4);
      if (data[8] !== 8 || data[9] !== 6 || data[12] !== 0) throw new Error(`${path}: not 8-bit RGBA non-interlaced`);
    }
    if (type === "IDAT") idat.push(data);
    o += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat)), px = Buffer.alloc(w * h * 4), stride = w * 4;
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= 4 ? px[y * stride + x - 4] : 0, up = y ? px[(y - 1) * stride + x] : 0, c = y && x >= 4 ? px[(y - 1) * stride + x - 4] : 0;
      const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c);
      const pred = [0, a, up, (a + up) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? up : c][f];
      px[y * stride + x] = (line[x] + pred) & 255;
    }
  }
  return { w, h, at: (x: number, y: number) => [...px.subarray((y * w + x) * 4, (y * w + x) * 4 + 4)] };
}
const near = (rgb: number[], to: number[], tol = 12) => rgb.every((v, i) => Math.abs(v - to[i]) <= tol);

describe("Android launcher icon", () => {
  it("is an adaptive icon, round too, with foreground, background and monochrome layers", () => {
    for (const name of ["ic_launcher", "ic_launcher_round"]) {
      const xml = read(join(RES, `mipmap-anydpi-v26/${name}.xml`));
      expect(xml).toContain("<adaptive-icon");
      expect(xml).toMatch(/<foreground android:drawable="@mipmap\/ic_launcher_foreground"\/>/);
      expect(xml).toMatch(/<background android:drawable="@color\/ic_launcher_background"\/>/);
      expect(xml).toMatch(/<monochrome android:drawable="@mipmap\/ic_launcher_monochrome"\/>/);
    }
    const manifest = read(join(RES, "../AndroidManifest.xml"));
    expect(manifest).toContain('android:icon="@mipmap/ic_launcher"');
    expect(manifest).toContain('android:roundIcon="@mipmap/ic_launcher_round"');
  });

  it("sits on Parachute's pine green", () => {
    expect(PINE).toBe("#2f5d50");
    expect(read(join(RES, "values/ic_launcher_background.xml"))).toMatch(new RegExp(`name="ic_launcher_background">${PINE}<`, "i"));
  });

  it("keeps none of Android Studio's defaults (green grid, robot)", () => {
    for (const dir of readdirSync(RES).filter((d) => d.startsWith("drawable")))
      for (const f of readdirSync(join(RES, dir))) {
        expect(f, `${dir}/${f}`).not.toMatch(/^ic_launcher/);
        expect(read(join(RES, dir, f)), `${dir}/${f}`).not.toMatch(/#3DDC84/i);
      }
  });

  it("has every layer at every density, the same as the export in src-tauri/icons/android", () => {
    for (const [d, k] of Object.entries(DENSITIES))
      for (const name of ["ic_launcher", "ic_launcher_round", "ic_launcher_foreground", "ic_launcher_monochrome"]) {
        const rel = `mipmap-${d}/${name}.png`, img = png(join(RES, rel));
        const dp = name === "ic_launcher" || name === "ic_launcher_round" ? 48 : 108;
        expect([img.w, img.h], rel).toEqual([dp * k, dp * k]);
        expect(existsSync(join(EXPORT, rel)), rel).toBe(true);
        expect(readFileSync(join(EXPORT, rel)).equals(readFileSync(join(RES, rel))), `${rel} differs from the export`).toBe(true);
      }
    for (const rel of ["mipmap-anydpi-v26/ic_launcher.xml", "mipmap-anydpi-v26/ic_launcher_round.xml", "values/ic_launcher_background.xml"])
      expect(read(join(EXPORT, rel)), rel).toBe(read(join(RES, rel)));
  });

  it("shows the cream glyph on pine green, never Tauri's cyan and yellow", () => {
    const img = png(join(RES, "mipmap-xxxhdpi/ic_launcher.png"));
    let pine = 0, cream = 0, tauri = 0, opaque = 0;
    for (let y = 0; y < img.h; y++)
      for (let x = 0; x < img.w; x++) {
        const [r, g, b, a] = img.at(x, y);
        if (a < 250) continue;
        opaque++;
        if (near([r, g, b], hex(PINE))) pine++;
        else if (near([r, g, b], hex(CREAM))) cream++;
        if (near([r, g, b], [0x24, 0xc8, 0xdb], 40) || near([r, g, b], [0xff, 0xc1, 0x31], 40)) tauri++;
      }
    expect(tauri).toBe(0);
    expect(pine / opaque).toBeGreaterThan(0.5);
    expect(cream / opaque).toBeGreaterThan(0.1);
  });

  it("draws the glyph inside the 66dp circle no launcher mask cuts, in the foreground and the monochrome layer", () => {
    for (const name of ["ic_launcher_foreground", "ic_launcher_monochrome"]) {
      const img = png(join(RES, `mipmap-xxxhdpi/${name}.png`)), c = img.w / 2, safe = (33 / 108) * img.w;
      let drawn = 0, outside = 0;
      for (let y = 0; y < img.h; y++)
        for (let x = 0; x < img.w; x++) {
          const [r, g, b, a] = img.at(x, y);
          if (a < 8) continue;
          drawn++;
          if (Math.hypot(x + 0.5 - c, y + 0.5 - c) > safe) outside++;
          if (name === "ic_launcher_monochrome" && a > 250) expect([r, g, b]).toEqual([255, 255, 255]);
          if (name === "ic_launcher_foreground" && a > 250) expect(near([r, g, b], hex(CREAM)), `${name} pixel ${x},${y}`).toBe(true);
        }
      expect(outside, name).toBe(0);
      // and it is the glyph, not a near-empty layer: a fair share of the safe circle
      expect(drawn / (Math.PI * safe * safe), name).toBeGreaterThan(0.15);
    }
  });
});
