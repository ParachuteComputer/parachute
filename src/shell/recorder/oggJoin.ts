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

/** The samples (48 kHz) one Opus packet holds, from its first byte or two (RFC 6716 3.1), as OggOpus.kt counts them. */
export function opusSamples(b: Uint8Array, at: number, size: number): number {
  if (size < 1) return 0;
  const toc = b[at], config = toc >> 3;
  const frame = config < 12 ? [480, 960, 1920, 2880][config & 3] : config < 16 ? [480, 960][config & 1] : [120, 240, 480, 960][config & 3];
  const frames = (toc & 3) === 0 ? 1 : (toc & 3) < 3 ? 2 : size < 2 ? 0 : b[at + 1] & 0x3f;
  return frame * frames;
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


/** The parts of one recording as one Ogg Opus file (null: one of them isn't whole). One part comes back as it is. */
export function joinOgg(parts: Uint8Array[]): Uint8Array | null {
  if (parts.length === 1) return parts[0];
  for (const [k, b] of parts.entries()) {
    const pages = oggPages(b);
    if (!pages.length || pages.at(-1)!.end !== b.length) return null;
    const o = pages[0].start + 27 + b[pages[0].start + 26];
    if (k === 0 && new TextDecoder().decode(b.subarray(o, o + 8)) !== "OpusHead") return null;
    // a packet carried across pages (a page that goes on from the last, or ends mid-packet): its time can't be read
    // where it ends, so these parts aren't joined (OggOpus.kt never writes one)
    for (const p of pages) { const n = b[p.start + 26]; if (p.type & 0x01 || (n > 0 && b[p.start + 26 + n] === 255)) return null; }
  }
  const chunks: Uint8Array[] = [];
  let serial = 0, seq = 0, acc = 0n, trim = 0n;
  // each page's time is counted from the packets themselves (what a decoder makes of them), not taken from the part:
  // a part's own last page may trim its end, which only the stream's very last page may do
  let lastTimed: DataView | null = null;
  parts.forEach((b, k) => {
    const pages = oggPages(b);
    // the two headers (OpusHead, OpusTags): the first part's only
    let headers = 0, first = 0;
    while (first < pages.length && headers < 2) headers += pages[first++].packetsEnded;
    let own = 0n, ownEnd = 0n;
    pages.forEach((p, i) => {
      const n = b[p.start + 26];
      // the samples of the packets on this page (none is carried across pages: refused above)
      let ended = 0n, size = 0, startOf = p.start + 27 + n;
      for (let x = 0; x < n; x++) {
        const l = b[p.start + 27 + x];
        size += l;
        if (l < 255) { if (i >= first) ended += BigInt(opusSamples(b, startOf, size)); startOf += size; size = 0; }
      }
      if (i >= first) { own += ended; if (p.granule !== -1n) ownEnd = p.granule; }
      if (k > 0 && i < first) return;
      const page = b.slice(p.start, p.end);
      const v = new DataView(page.buffer);
      if (k === 0 && i === 0) serial = v.getUint32(14, true);
      v.setUint32(14, serial, true);
      v.setUint32(18, seq++, true);
      // only the very first page begins the stream, only the very last ends it
      page[5] = (k === 0 && i === 0 ? p.type : p.type & ~0x02) & ~0x04;
      if (i >= first) {
        acc += ended;
        if (p.granule !== -1n) { v.setBigInt64(6, acc, true); lastTimed = v; }
      }
      chunks.push(page);
    });
    // what the last part's own end trims (its last page says less than its packets hold): the stream's end trims it
    if (k === parts.length - 1 && own > ownEnd) trim = own - ownEnd;
  });
  if (lastTimed) (lastTimed as DataView).setBigInt64(6, acc - trim, true);
  // the end of the stream; then each page's checksum, made again
  if (chunks.length) chunks[chunks.length - 1][5] |= 0x04;
  for (const page of chunks) { const v = new DataView(page.buffer); v.setUint32(22, 0, true); v.setUint32(22, oggCrc(page), true); }
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}
