// @vitest-environment node
// Android's parts joined into one file (oggJoin.ts). The fixtures are three real Ogg Opus files (ffmpeg, libopus, two
// seconds each; a 300, 500 and 700 Hz tone): what is checked is what a player needs of one stream.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { joinOgg, oggCrc, oggPages, opusSamples } from "./oggJoin";

const part = (n: number) => new Uint8Array(readFileSync(join(import.meta.dirname, "fixtures", `part${n}.ogg`)));
const serialOf = (b: Uint8Array, at: number) => new DataView(b.buffer, b.byteOffset).getUint32(at + 14, true);
const seqOf = (b: Uint8Array, at: number) => new DataView(b.buffer, b.byteOffset).getUint32(at + 18, true);

describe("a recording's parts as one Ogg file", () => {
  it("is one stream: one serial, pages counted on, one start and one end, every page whole, time running on", () => {
    const parts = [0, 1, 2].map(part);
    const one = joinOgg(parts)!;
    const pages = oggPages(one);
    // every byte is in a page that checks
    expect(pages.at(-1)!.end).toBe(one.length);
    expect(new Set(pages.map((p) => serialOf(one, p.start))).size).toBe(1);
    expect(pages.map((p) => seqOf(one, p.start))).toEqual(pages.map((_p, i) => i));
    expect(pages.filter((p) => p.type & 0x02)).toHaveLength(1);
    expect(pages.filter((p) => p.type & 0x04).map((p) => p.end)).toEqual([one.length]);
    // the headers once: the later parts' own two are left out
    const headers = (b: Uint8Array) => (new TextDecoder().decode(b).match(/OpusHead|OpusTags/g) ?? []).length;
    expect(headers(one)).toBe(2);
    // time only goes forward, and ends at the three parts' sound together
    const times = pages.map((p) => p.granule).filter((g) => g >= 0n);
    expect([...times].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual(times);
    const sound = (b: Uint8Array) => { const ps = oggPages(b); const o = ps[0].start + 27 + b[ps[0].start + 26]; return Number(ps.at(-1)!.granule) - (b[o + 10] | (b[o + 11] << 8)); };
    // each page's time is what its packets hold, counted from their own first bytes (RFC 7845: only the stream's
    // very last page may say less, trimming its end); six seconds of tone at 48 kHz, give or take the parts' lead-ins
    let held = 0;
    for (const [i, p] of pages.entries()) {
      const n = one[p.start + 26];
      let at = p.start + 27 + n, size = 0;
      for (let x = 0; x < n; x++) { const l = one[p.start + 27 + x]; size += l; if (l < 255) { if (i >= 2) held += opusSamples(one, at, size); at += size; size = 0; } }
      if (i < 2 || p.granule < 0n) continue;
      if (i < pages.length - 1) expect(Number(p.granule), `page ${i}`).toBe(held);
      else { expect(Number(p.granule)).toBeLessThanOrEqual(held); expect(held - Number(p.granule)).toBeLessThan(960); }
    }
    expect(sound(one) / 48000).toBeCloseTo(6, 1);
  });

  it("a part that isn't whole (cut mid-page, a page damaged) makes no file, so the parts stay; one part comes back as it is", () => {
    expect(joinOgg([part(0), part(2).slice(0, 5000)])).toBeNull();
    const bad = part(1); bad[bad.length - 10] ^= 0xff;
    expect(joinOgg([part(0), bad])).toBeNull();
    expect(joinOgg([part(1).slice(200), part(2)])).toBeNull();
    expect(joinOgg([part(1)])).toEqual(part(1));
    // a page that goes on with a packet begun on the page before: its time can't be counted, so no join
    const carried = part(2), at = oggPages(carried)[3].start;
    carried[at + 5] |= 0x01;
    carried[at + 22] = carried[at + 23] = carried[at + 24] = carried[at + 25] = 0;
    new DataView(carried.buffer).setUint32(at + 22, oggCrc(carried.slice(at, oggPages(part(2))[3].end)), true);
    expect(oggPages(carried)).toHaveLength(oggPages(part(2)).length);
    expect(joinOgg([part(0), carried])).toBeNull();
  });
});
