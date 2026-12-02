// A recording's parts as one file (docs/design/RECORDER.md "One file"): Android's recorder keeps a recording as Ogg
// Opus files (OggOpus.kt), each a stream of its own, so a part can be sent and transcribed alone. Ogg pages join
// without touching the sound: the first part's two headers, then every part's audio pages, renumbered into the first
// stream (its serial, a page count that runs on, time that runs on) with each page's checksum made again.
// Nothing is decoded. A part that isn't whole pages to its end, or a first part with no headers, makes no file
// (null): the one file must hold all of it, else the parts stay as they are.

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) { let r = i << 24; for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1; t[i] = r >>> 0; }
  return t;
})();
/** Ogg's checksum: CRC-32, polynomial 0x04c11db7, no reflection, from zero. */
export function oggCrc(b: Uint8Array): number {
  let c = 0;
  for (let i = 0; i < b.length; i++) c = ((c << 8) ^ CRC[((c >>> 24) ^ b[i]) & 0xff]) >>> 0;
  return c;
}

type Page = { start: number; end: number; type: number; granule: bigint; packetsEnded: number };

/** The whole pages of one Ogg file, in order (it stops at the first that isn't whole or doesn't check). */
export function oggPages(b: Uint8Array): Page[] {
  const out: Page[] = [];
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let at = 0;
  while (at + 27 <= b.length && b[at] === 0x4f && b[at + 1] === 0x67 && b[at + 2] === 0x67 && b[at + 3] === 0x53) {
    const n = b[at + 26];
    if (at + 27 + n > b.length) break;
    let size = 0, ended = 0;
    for (let i = 0; i < n; i++) { const l = b[at + 27 + i]; size += l; if (l < 255) ended++; }
    const end = at + 27 + n + size;
    if (end > b.length) break;
    const page = b.slice(at, end);
    const crc = v.getUint32(at + 22, true);
    page[22] = page[23] = page[24] = page[25] = 0;
    if (oggCrc(page) !== crc) break;
    out.push({ start: at, end, type: b[at + 5], granule: v.getBigInt64(at + 6, true), packetsEnded: ended });
    at = end;
  }
  return out;
}

/** What an Opus stream's decoder skips at its start (OpusHead), from its first page. */
const preSkip = (b: Uint8Array, p: Page) => { const o = p.start + 27 + b[p.start + 26]; return b[o + 10] | (b[o + 11] << 8); };

/** The parts of one recording as one Ogg Opus file (null: one of them isn't whole). One part comes back as it is. */
export function joinOgg(parts: Uint8Array[]): Uint8Array | null {
  if (parts.length === 1) return parts[0];
  for (const [k, b] of parts.entries()) {
    const pages = oggPages(b);
    if (!pages.length || pages.at(-1)!.end !== b.length) return null;
    const o = pages[0].start + 27 + b[pages[0].start + 26];
    if (k === 0 && new TextDecoder().decode(b.subarray(o, o + 8)) !== "OpusHead") return null;
  }
  const chunks: Uint8Array[] = [];
  let serial = 0, seq = 0, total = 0n;
  const last: { chunk: Uint8Array } = { chunk: new Uint8Array() };
  parts.forEach((b, k) => {
    const pages = oggPages(b);
    if (!pages.length) return;
    const skip = BigInt(preSkip(b, pages[0]));
    // the two headers (OpusHead, OpusTags): the first part's only
    let headers = 0, first = 0;
    while (first < pages.length && headers < 2) headers += pages[first++].packetsEnded;
    let partEnd = total;
    pages.forEach((p, i) => {
      if (k > 0 && i < first) return;
      const page = b.slice(p.start, p.end);
      const v = new DataView(page.buffer);
      if (k === 0 && i === 0) serial = v.getUint32(14, true);
      v.setUint32(14, serial, true);
      v.setUint32(18, seq++, true);
      // only the very first page begins the stream, only the very last ends it
      page[5] = (k === 0 && i === 0 ? p.type : p.type & ~0x02) & ~0x04;
      if (p.granule !== -1n) {
        // the first part keeps its own time (with what its decoder skips); each later one runs on from the one before
        const g = k === 0 ? p.granule : total + p.granule - skip;
        v.setBigInt64(6, g, true);
        partEnd = g;
      }
      v.setUint32(22, 0, true);
      v.setUint32(22, oggCrc(page), true);
      chunks.push(page);
      last.chunk = page;
    });
    total = partEnd;
  });
  // the end of the stream
  const end = last.chunk;
  if (end.length) { end[5] |= 0x04; const v = new DataView(end.buffer); v.setUint32(22, 0, true); v.setUint32(22, oggCrc(end), true); }
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}
