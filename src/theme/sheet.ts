// The theme's stylesheet (Fable §3.1, T-1256 Slice 4): the CSS a person and their AI write in fenced `css` blocks in the
// body of `Parachute/Theme` (or of a look in `Parachute/Looks/`). It runs only inside sealed frames (the frame and each
// applet), never in the shell's own document, and only once kept on this device or while previewed here (sheetChoice.ts).
//
// The frames' content policy is the wall (no network: `default-src 'none'`, images and fonts from `data:` only). This
// check is the second lock, and it is ours, not the browser's parser, so every webview is given the same text and vitest
// can test it:
//
//   1. At most 64 KB and 2,000 rules, or the whole sheet is refused.
//   2. Read with a tokenizer of CSS Syntax 3 (comments, strings, escapes, `url()` tokens, blocks). Brackets must pair and
//      strings, comments and `url(` must end, or the whole sheet is refused.
//   3. At-rules kept: @media, @supports, @container, @layer, @keyframes, @property, @starting-style, @scope. Any other
//      (@import, @font-face, @namespace, @page, @charset, ...) is cut, block and all. Names are read with their escapes
//      decoded (`@\69mport` is `@import`).
//   4. A declaration, rule or at-rule holding a URL in any form is cut: `url()` (but a still `data:` image), `src()`,
//      `image()`, `image-set()`, `-webkit-image-set()`, `element()`, `expression()`, `attr(… url)`; so are `behavior`
//      and `-moz-binding`. Still means JPEG, PNG with no `acTL`, WebP with no animation, or plain SVG (no animation,
//      style, script, filters, href/url, entities, processing instructions, foreign object or image of its own): both
//      the declared MIME type and the bytes must match.
//   5. What is left is written out again from the tokens (never the source text), strings and names re-escaped, `<` in a
//      string written `\3c `, so nothing closes the `<style>` it goes in.
//   6. It is wrapped in `@layer parachute.theme { … }`. Its name is the SHA-256 of the joined source, so a stricter
//      check later never un-keeps a sheet.
//
// Pure: no DOM, no storage.

/** The largest sheet taken, in bytes of UTF-8, after the fenced blocks are joined. */
export const SHEET_MAX_BYTES = 64 * 1024;
/** The most rules taken (every rule and at-rule, block-less statements, nested ones and keyframes' steps included). */
export const SHEET_MAX_RULES = 2000;
/** The cascade layer a sheet runs in (frameCss.ts LAYERS puts it last, so it wins over the kit and the frame's screens). */
export const SHEET_LAYER = "parachute.theme";
/** The at-rules a sheet may hold; any other is cut. */
export const SHEET_AT_RULES = ["media", "supports", "container", "layer", "keyframes", "-webkit-keyframes", "property", "starting-style", "scope"] as const;

const AT_OK = new Set<string>(SHEET_AT_RULES);
/** Functions that take a URL (or an image by URL): cut wherever they appear. `url()` alone may hold a still data image. */
const URL_FUNCTIONS = new Set(["url", "src", "image", "image-set", "-webkit-image-set", "element", "-moz-element", "expression", "-moz-image-rect"]);
/** Properties that run code or load it. */
const BAD_PROPERTIES = new Set(["behavior", "-ms-behavior", "-moz-binding"]);

// ── the fenced blocks ──

/** The `css` blocks fenced in a note's body (``` or ~~~, info string `css`), joined in order with a line between; "" for
 *  none. Words around them are the person's, and ignored. A fence inside another fence is that fence's text. */
export function sheetSourceOf(body: unknown): string {
  if (typeof body !== "string" || !body) return "";
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const blocks: string[] = [];
  let open: { ch: string; len: number; css: boolean; lines: string[] } | null = null;
  for (const line of lines) {
    if (!open) {
      const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (!m) continue;
      const info = m[2].trim();
      // a backtick fence's info string can't hold a backtick (CommonMark)
      if (m[1][0] === "`" && info.includes("`")) continue;
      open = { ch: m[1][0], len: m[1].length, css: /^css$/i.test(info.split(/\s+/)[0] ?? ""), lines: [] };
      continue;
    }
    const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
    if (close && close[1][0] === open.ch && close[1].length >= open.len) {
      if (open.css) blocks.push(open.lines.join("\n"));
      open = null;
      continue;
    }
    open.lines.push(line);
  }
  // an unclosed fence runs to the end of the note (CommonMark)
  if (open?.css) blocks.push(open.lines.join("\n"));
  return blocks.filter((b) => b.trim()).join("\n");
}

// ── SHA-256, synchronous (the gate compares hashes as it draws) ──

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** UTF-8 bytes of a string (lone surrogates as U+FFFD, as TextEncoder does). */
export function utf8(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}

/** SHA-256 of a string's UTF-8, as bare lowercase hex. */
export function sha256Hex(s: string): string {
  const msg = utf8(s);
  const bitLen = msg.length * 8;
  const padded = new Uint8Array(((msg.length + 9 + 63) >> 6) << 6);
  padded.set(msg);
  padded[msg.length] = 0x80;
  const dv = new DataView(padded.buffer);
  dv.setUint32(padded.length - 8, Math.floor(bitLen / 0x100000000));
  dv.setUint32(padded.length - 4, bitLen >>> 0);
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  }
  return [...h].map((x) => x.toString(16).padStart(8, "0")).join("");
}

// ── the tokenizer (CSS Syntax 3, §4) ──

type Tok =
  | { type: "ws" }
  | { type: "comment" }
  | { type: "ident" | "function" | "at" | "hash"; v: string }
  | { type: "string"; v: string }
  | { type: "url"; v: string }
  | { type: "number" | "percentage"; repr: string }
  | { type: "dimension"; repr: string; unit: string }
  | { type: "delim"; v: string }
  | { type: ":" | ";" | "," | "(" | ")" | "[" | "]" | "{" | "}" | "cdo" | "cdc" };

class Refused extends Error {}

const isDigit = (c: number) => c >= 0x30 && c <= 0x39;
const isHex = (c: number) => isDigit(c) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);
const isLetter = (c: number) => (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);
const isNameStart = (c: number) => isLetter(c) || c >= 0x80 || c === 0x5f;
const isName = (c: number) => isNameStart(c) || isDigit(c) || c === 0x2d;
const isWs = (c: number) => c === 0x0a || c === 0x09 || c === 0x20;
const NONE = -1;

function tokenize(src: string): Tok[] {
  // preprocessing (§3.3): newlines made one, NUL and lone surrogates made U+FFFD
  // (code point by code point: no lookbehind in a pattern, which an older WebKit can't parse, and this runs in the shell)
  const cp = [...src.replace(/\r\n?|\f/g, "\n")].map((ch) => { const c = ch.codePointAt(0)!; return c === 0 || (c >= 0xd800 && c <= 0xdfff) ? 0xfffd : c; });
  const n = cp.length;
  let i = 0;
  const at = (k: number) => (k < n ? cp[k] : NONE);
  const out: Tok[] = [];
  const validEscape = (k: number) => at(k) === 0x5c && at(k + 1) !== 0x0a && at(k + 1) !== NONE;
  const startsIdent = (k: number) => {
    const c = at(k);
    if (c === 0x2d) return isNameStart(at(k + 1)) || at(k + 1) === 0x2d || validEscape(k + 1);
    if (isNameStart(c)) return true;
    return validEscape(k);
  };
  const startsNumber = (k: number) => {
    const c = at(k);
    if (c === 0x2b || c === 0x2d) return isDigit(at(k + 1)) || (at(k + 1) === 0x2e && isDigit(at(k + 2)));
    if (c === 0x2e) return isDigit(at(k + 1));
    return isDigit(c);
  };
  // after the backslash (validEscape checked): the code point it stands for
  const escape = (): number => {
    const c = at(i);
    if (c === NONE) throw new Refused("a backslash at the very end");
    if (isHex(c)) {
      let v = 0, len = 0;
      while (len < 6 && isHex(at(i))) { v = v * 16 + parseInt(String.fromCodePoint(at(i)), 16); i++; len++; }
      if (isWs(at(i))) i++;
      return v === 0 || (v >= 0xd800 && v <= 0xdfff) || v > 0x10ffff ? 0xfffd : v;
    }
    i++;
    return c;
  };
  const name = (): string => {
    let r = "";
    for (;;) {
      const c = at(i);
      if (isName(c)) { r += String.fromCodePoint(c); i++; }
      else if (validEscape(i)) { i++; r += String.fromCodePoint(escape()); }
      else return r;
    }
  };
  const numberRepr = (): string => {
    const start = i;
    if (at(i) === 0x2b || at(i) === 0x2d) i++;
    while (isDigit(at(i))) i++;
    if (at(i) === 0x2e && isDigit(at(i + 1))) { i += 2; while (isDigit(at(i))) i++; }
    if ((at(i) === 0x45 || at(i) === 0x65) && (isDigit(at(i + 1)) || ((at(i + 1) === 0x2b || at(i + 1) === 0x2d) && isDigit(at(i + 2))))) {
      i += 2; while (isDigit(at(i))) i++;
    }
    return String.fromCodePoint(...cp.slice(start, i));
  };
  const str = (q: number): Tok => {
    let v = "";
    for (;;) {
      const c = at(i);
      if (c === NONE) throw new Refused("a string that never ends");
      if (c === q) { i++; return { type: "string", v }; }
      if (c === 0x0a) throw new Refused("a string broken by a new line");
      if (c === 0x5c) {
        if (at(i + 1) === NONE) throw new Refused("a backslash at the very end");
        if (at(i + 1) === 0x0a) { i += 2; continue; }
        i++; v += String.fromCodePoint(escape()); continue;
      }
      v += String.fromCodePoint(c); i++;
    }
  };
  const urlTok = (): Tok => {
    let v = "";
    while (isWs(at(i))) i++;
    for (;;) {
      const c = at(i);
      if (c === NONE) throw new Refused("a url( that never ends");
      if (c === 0x29) { i++; return { type: "url", v }; }
      if (isWs(c)) {
        while (isWs(at(i))) i++;
        if (at(i) === 0x29) { i++; return { type: "url", v }; }
        throw new Refused("a broken url(");
      }
      if (c === 0x22 || c === 0x27 || c === 0x28 || c <= 0x08 || c === 0x0b || (c >= 0x0e && c <= 0x1f) || c === 0x7f) throw new Refused("a broken url(");
      if (c === 0x5c) {
        if (!validEscape(i)) throw new Refused("a broken url(");
        i++; v += String.fromCodePoint(escape()); continue;
      }
      v += String.fromCodePoint(c); i++;
    }
  };
  const identLike = (): Tok => {
    const v = name();
    if (v.toLowerCase() === "url" && at(i) === 0x28) {
      i++;
      let k = i;
      while (isWs(at(k))) k++;
      // `url(` then a quote is a function with a string; anything else is a url token
      if (at(k) === 0x22 || at(k) === 0x27) return { type: "function", v };
      return urlTok();
    }
    if (at(i) === 0x28) { i++; return { type: "function", v }; }
    return { type: "ident", v };
  };
  const numeric = (): Tok => {
    const repr = numberRepr();
    if (startsIdent(i)) return { type: "dimension", repr, unit: name() };
    if (at(i) === 0x25) { i++; return { type: "percentage", repr }; }
    return { type: "number", repr };
  };

  while (i < n) {
    const c = at(i);
    if (c === 0x2f && at(i + 1) === 0x2a) {
      const end = findCommentEnd(cp, i + 2);
      if (end < 0) throw new Refused("a comment that never ends");
      i = end;
      out.push({ type: "comment" });
      continue;
    }
    if (isWs(c)) { while (isWs(at(i))) i++; out.push({ type: "ws" }); continue; }
    if (c === 0x22 || c === 0x27) { i++; out.push(str(c)); continue; }
    if (c === 0x23) {
      if (isName(at(i + 1)) || validEscape(i + 1)) { i++; out.push({ type: "hash", v: name() }); continue; }
      i++; out.push({ type: "delim", v: "#" }); continue;
    }
    if (c === 0x28 || c === 0x29 || c === 0x5b || c === 0x5d || c === 0x7b || c === 0x7d || c === 0x3a || c === 0x3b || c === 0x2c) {
      i++; out.push({ type: String.fromCodePoint(c) as "(" }); continue;
    }
    if (c === 0x2b || c === 0x2e) {
      if (startsNumber(i)) { out.push(numeric()); continue; }
      i++; out.push({ type: "delim", v: String.fromCodePoint(c) }); continue;
    }
    if (c === 0x2d) {
      if (startsNumber(i)) { out.push(numeric()); continue; }
      if (at(i + 1) === 0x2d && at(i + 2) === 0x3e) { i += 3; out.push({ type: "cdc" }); continue; }
      if (startsIdent(i)) { out.push(identLike()); continue; }
      i++; out.push({ type: "delim", v: "-" }); continue;
    }
    if (c === 0x3c) {
      if (at(i + 1) === 0x21 && at(i + 2) === 0x2d && at(i + 3) === 0x2d) { i += 4; out.push({ type: "cdo" }); continue; }
      i++; out.push({ type: "delim", v: "<" }); continue;
    }
    if (c === 0x40) {
      if (startsIdent(i + 1)) { i++; out.push({ type: "at", v: name() }); continue; }
      i++; out.push({ type: "delim", v: "@" }); continue;
    }
    if (c === 0x5c) {
      if (validEscape(i)) { out.push(identLike()); continue; }
      throw new Refused("a stray backslash");
    }
    if (isDigit(c)) { out.push(numeric()); continue; }
    if (isNameStart(c)) { out.push(identLike()); continue; }
    i++;
    out.push({ type: "delim", v: String.fromCodePoint(c) });
  }
  return out;
}

/** Where a comment begun before `from` ends (the index after its `*\/`), or -1. */
function findCommentEnd(cp: number[], from: number): number {
  for (let k = from; k + 1 < cp.length; k++) if (cp[k] === 0x2a && cp[k + 1] === 0x2f) return k + 2;
  return -1;
}

// ── the tree: blocks and functions, paired ──

type Node = Tok | { type: "block"; open: "{" | "(" | "["; kids: Node[] } | { type: "fn"; name: string; kids: Node[] };
const CLOSE = { "{": "}", "(": ")", "[": "]" } as const;
/** Brackets nest no deeper than this: real sheets nest a few levels; thousands would overflow the walk's stack. */
export const SHEET_MAX_DEPTH = 64;

function treeOf(toks: Tok[]): Node[] {
  const root: Node[] = [];
  const stack: { close: string; kids: Node[] }[] = [{ close: "", kids: root }];
  for (const tok of toks) {
    const top = stack[stack.length - 1];
    if (tok.type === "{" || tok.type === "(" || tok.type === "[") {
      const node: Node = { type: "block", open: tok.type, kids: [] };
      top.kids.push(node);
      stack.push({ close: CLOSE[tok.type], kids: node.kids });
      if (stack.length - 1 > SHEET_MAX_DEPTH) throw new Refused(`brackets nested more than ${SHEET_MAX_DEPTH} deep`);
    } else if (tok.type === "function") {
      const node: Node = { type: "fn", name: tok.v, kids: [] };
      top.kids.push(node);
      stack.push({ close: ")", kids: node.kids });
      if (stack.length - 1 > SHEET_MAX_DEPTH) throw new Refused(`brackets nested more than ${SHEET_MAX_DEPTH} deep`);
    } else if (tok.type === "}" || tok.type === ")" || tok.type === "]") {
      if (top.close !== tok.type) throw new Refused(stack.length === 1 ? `a "${tok.type}" with nothing open` : `a "${tok.type}" where "${top.close}" was open`);
      stack.pop();
    } else {
      top.kids.push(tok);
    }
  }
  if (stack.length > 1) throw new Refused(`a "${stack[stack.length - 1].close}" never written`);
  return root;
}

// ── what is cut ──

const lower = (s: string) => s.toLowerCase();

/** A still image in a `data:` URL, binding its declared MIME type to its bytes: JPEG; PNG with no `acTL`; WebP with no
 *  animation; plain UTF-8/ASCII SVG. */
export function isStillDataImage(url: string): boolean {
  const m = /^\s*data:([^,]*),([\s\S]*)$/i.exec(url);
  if (!m) return false;
  const parts = m[1].split(";").map((p) => p.trim()).filter(Boolean);
  const mime = (parts[0] ?? "").toLowerCase();
  const params = parts.slice(1);
  const base64 = params.length > 0 && /^base64$/i.test(params[params.length - 1]);
  const meta = base64 ? params.slice(0, -1) : params;
  // any explicit charset parameter must be UTF-8 or US-ASCII (rejects utf-7, utf-16, iso-8859-1, etc.)
  for (const p of meta) {
    if (/^charset\s*=/i.test(p) && !/^charset\s*=\s*["']?(?:utf-?8|us-ascii)["']?$/i.test(p)) return false;
  }
  let bytes: Uint8Array;
  try { bytes = base64 ? fromBase64(m[2]) : fromPercent(m[2]); } catch { return false; }
  if (mime === "image/jpeg" || mime === "image/jpg") return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mime === "image/png") return bytes.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, k) => bytes[k] === b) && stillPng(bytes);
  if (mime === "image/webp") return bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP" && stillWebp(bytes);
  if (mime === "image/svg+xml") return stillSvg(bytes);
  return false;
}

const ascii = (b: Uint8Array, off: number, len: number) => String.fromCharCode(...b.subarray(off, off + len));

function fromBase64(s: string): Uint8Array {
  const clean = s.replace(/%([0-9a-f]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16))).replace(/[\s]/g, "");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean)) throw new Error("not base64");
  const bin = atob(clean);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function fromPercent(s: string): Uint8Array {
  const out: number[] = [];
  const raw = utf8(s);
  for (let k = 0; k < raw.length; k++) {
    if (raw[k] === 0x25 && k + 2 < raw.length && isHex(raw[k + 1]) && isHex(raw[k + 2])) {
      out.push(parseInt(String.fromCharCode(raw[k + 1], raw[k + 2]), 16));
      k += 2;
    } else out.push(raw[k]);
  }
  return Uint8Array.from(out);
}

function stillPng(b: Uint8Array): boolean {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let off = 8;
  while (off + 8 <= b.length) {
    const len = dv.getUint32(off);
    const type = ascii(b, off + 4, 4);
    if (type === "acTL" || type === "fcTL" || type === "fdAT") return false;
    if (type === "IEND") return true;
    off += 12 + len;
  }
  return false; // cut short: not read as a still
}

function stillWebp(b: Uint8Array): boolean {
  let off = 12;
  while (off + 8 <= b.length) {
    const type = ascii(b, off, 4);
    // unsigned: a length read as negative would never move on
    const len = (b[off + 4] | (b[off + 5] << 8) | (b[off + 6] << 16) | (b[off + 7] << 24)) >>> 0;
    if (type === "ANIM" || type === "ANMF") return false;
    if (type === "VP8X" && off + 8 < b.length && (b[off + 8] & 0x02)) return false;
    if (off + 8 + len > b.length) return false; // a chunk past the end: not read as a still
    off += 8 + len + (len & 1);
  }
  return true;
}

function stillSvg(b: Uint8Array): boolean {
  // UTF-8 or ASCII only: a NUL (UTF-16) or a byte-order mark other than UTF-8's could hide a tag from this reading
  if (b.includes(0) || (b[0] === 0xfe && b[1] === 0xff) || (b[0] === 0xff && b[1] === 0xfe)) return false;
  const text = new TextDecoder("utf-8", { fatal: false }).decode(b);
  // reject xml-stylesheet, numeric/hex entity tricks, and any processing instruction other than one leading <?xml ...?>
  if (/<\?xml-stylesheet/i.test(text) || /&#/.test(text)) return false;
  let rest = text;
  const lead = /^\ufeff?\s*(<\?xml\s[^>]*\?>)/i.exec(text);
  if (lead) {
    const encs = [...lead[1].matchAll(/encoding\s*=\s*["']([^"']+)["']/gi)];
    if (/encoding\s*=/i.test(lead[1]) && (encs.length === 0 || encs.some((e) => !/^(utf-?8|us-ascii)$/i.test(e[1])))) return false;
    rest = text.slice(lead[0].length);
  }
  if (/<\?/.test(rest)) return false;
  if (!/<(?:[\w.-]+:)?svg[\s>/]/i.test(rest)) return false;
  // what moves, runs, styles, filters, loads or copies itself: SMIL, <style>, <script>, <filter>/<fe*>, HTML inside, images
  // inside, and what draws other shapes again (<use>, <symbol>, <pattern>, <mask>, <marker>: nested, they multiply)
  if (/<(?:[\w.-]+:)?(?:animate[\w-]*|set|discard|style|script|foreignobject|image|filter|fe[a-z][\w-]*|handler|listener|use|symbol|pattern|mask|marker)(?=[\s/>])/i.test(rest)) return false;
  if (/[\s/"']on[a-z]+\s*=/i.test(rest)) return false;
  if (/[\s/"']style\s*=/i.test(rest)) return false;
  // a link or a reference that leaves the picture (a local `#id`, as a gradient's, stays); no backslash, so no CSS escape
  // in a presentation attribute spells `url(`; no `filter=` (a CSS blur with no <filter> element)
  if (/[\s/"'](?:[\w.-]+:)?href\s*=(?!\s*["']#)/i.test(rest)) return false;
  if (/url\s*\((?!\s*["']?#)/i.test(rest) || rest.includes("\\")) return false;
  if (/[\s/"']filter\s*=/i.test(rest)) return false;
  // a CSS animation or an entity/doctype declaration: not a plain picture
  if (/animation|transition|<!entity|<!doctype/i.test(rest)) return false;
  return true;
}

/** Whether any name or string in these nodes says "url". */
function mentionsUrl(nodes: Node[]): boolean {
  return nodes.some((k) => ((k.type === "ident" || k.type === "string") && /url/i.test(k.v)) || ((k.type === "fn" || k.type === "block") && ((k.type === "fn" && /url/i.test(k.name)) || mentionsUrl(k.kids))));
}

/** Whether a list of nodes holds a URL in any form (so the declaration, rule or at-rule holding it is cut). */
function holdsUrl(nodes: Node[]): boolean {
  for (const x of nodes) {
    if (x.type === "url") { if (!isStillDataImage(x.v)) return true; continue; }
    if (x.type === "fn") {
      const nm = lower(x.name);
      if (nm === "url") {
        const args = x.kids.filter((k) => k.type !== "ws" && k.type !== "comment");
        if (args.length !== 1 || args[0].type !== "string" || !isStillDataImage(args[0].v)) return true;
        continue;
      }
      if (URL_FUNCTIONS.has(nm)) return true;
      // attr() typed as a URL (CSS Values 5) would make one from the page's own text
      if (nm === "attr" && mentionsUrl(x.kids)) return true;
      if (holdsUrl(x.kids)) return true;
      continue;
    }
    if (x.type === "block" && holdsUrl(x.kids)) return true;
    // an at-keyword anywhere but at the head of an at-rule (inside a value or a selector): not ours to read
    if (x.type === "at" && !AT_OK.has(lower(x.v))) return true;
  }
  return false;
}

// ── writing it out again ──

const hex = (c: number) => `\\${c.toString(16)} `;

/** A name as CSS reads it back as the same name: letters, digits, `-`, `_` and non-ASCII as they are, the rest escaped. */
function serName(v: string, asIdent: boolean): string {
  let r = "";
  const cps = [...v].map((ch) => ch.codePointAt(0)!);
  cps.forEach((c, k) => {
    if (c === 0xfffd || (c >= 0x80 && c !== 0xfffd) || isLetter(c) || c === 0x5f) r += String.fromCodePoint(c);
    else if (isDigit(c)) r += asIdent && (k === 0 || (k === 1 && cps[0] === 0x2d)) ? hex(c) : String.fromCodePoint(c);
    else if (c === 0x2d) r += asIdent && k === 0 && cps.length === 1 ? "\\-" : "-";
    else r += hex(c);
  });
  return r;
}

/** A string, double-quoted; `"`, `\`, control characters and `<` escaped (so no `</style` can be spelled). */
function serString(v: string): string {
  let r = '"';
  for (const ch of v) {
    const c = ch.codePointAt(0)!;
    if (c === 0x22) r += '\\"';
    else if (c === 0x5c) r += "\\\\";
    else if (c < 0x20 || c === 0x7f || c === 0x3c || c === 0x3e) r += hex(c);
    else r += ch;
  }
  return `${r}"`;
}

function serTok(x: Tok): string {
  switch (x.type) {
    case "ws": return " ";
    case "comment": return "/**/";
    case "ident": return serName(x.v, true);
    case "at": return `@${serName(x.v, true)}`;
    case "hash": return `#${serName(x.v, false)}`;
    case "string": return serString(x.v);
    case "url": return `url(${serString(x.v)})`;
    case "number": return x.repr;
    case "percentage": return `${x.repr}%`;
    case "dimension": {
      // a unit like `e3` after a number would read back as its exponent: its `e` escaped
      const unit = serName(x.unit, true);
      return x.repr + (/^[eE][+-]?[0-9]/.test(x.unit) ? hex(x.unit.charCodeAt(0)) + unit.slice(1) : unit);
    }
    case "delim": return x.v;
    case "cdo": case "cdc": return " ";
    default: return x.type;
  }
}

function serNodes(nodes: Node[]): string {
  return nodes.map((x) => (x.type === "block" ? `${x.open}${serNodes(x.kids)}${CLOSE[x.open]}` : x.type === "fn" ? `${serName(x.name, true)}(${serNodes(x.kids)})` : serTok(x))).join("");
}

// ── the walk: keep what is allowed, cut the rest ──

type Walk = { rules: number; cut: number };

const isBlock = (x: Node | undefined): x is Extract<Node, { type: "block" }> => !!x && x.type === "block" && x.open === "{";
const trimWs = (xs: Node[]) => {
  let a = 0, b = xs.length;
  while (a < b && (xs[a].type === "ws" || xs[a].type === "comment")) a++;
  while (b > a && (xs[b - 1].type === "ws" || xs[b - 1].type === "comment")) b--;
  return xs.slice(a, b);
};

/** A list of rules and declarations (a sheet, or any block's contents), with what is not allowed cut. */
function walk(nodes: Node[], w: Walk): string {
  const out: string[] = [];
  let k = 0;
  while (k < nodes.length) {
    const x = nodes[k];
    if (x.type === "ws" || x.type === "comment" || x.type === "cdo" || x.type === "cdc" || x.type === ";") { k++; continue; }
    // one item: an at-rule or a rule (to its block), or a declaration (to its `;`)
    const start = k;
    let block: Extract<Node, { type: "block" }> | null = null;
    const custom = x.type === "ident" && x.v.startsWith("--");
    while (k < nodes.length) {
      const y = nodes[k];
      if (y.type === ";") break;
      if (isBlock(y) && !custom) { block = y; k++; break; }
      k++;
    }
    const item = nodes.slice(start, block ? k - 1 : k);
    if (nodes[k]?.type === ";") k++;
    if (x.type === "at") {
      const nm = lower(x.v);
      const prelude = item.slice(1);
      if (!AT_OK.has(nm) || holdsUrl(prelude)) { w.cut++; continue; }
      w.rules++;
      if (block) {
        out.push(`@${serName(x.v, true)}${serNodes(prelude)}{${walk(block.kids, w)}}`);
      } else {
        out.push(`@${serName(x.v, true)}${serNodes(prelude)};`);
      }
      continue;
    }
    if (block) {
      w.rules++;
      if (holdsUrl(item)) { w.cut++; continue; }
      out.push(`${serNodes(trimWs(item))}{${walk(block.kids, w)}}`);
      continue;
    }
    // a declaration (or what a browser would read as nothing)
    const prop = x.type === "ident" ? lower(x.v) : "";
    if (BAD_PROPERTIES.has(prop) || holdsUrl(item)) { w.cut++; continue; }
    out.push(`${serNodes(trimWs(item))};`);
  }
  return out.join("");
}

// ── the check ──

export type SheetCheck =
  | { ok: true; css: string; hash: string; bytes: number; rules: number; cut: number }
  | { ok: false; why: string; hash: string; bytes: number };

const byteLength = (s: string) => utf8(s).length;

/** Check a sheet's source (the joined fenced blocks: `sheetSourceOf`) and give it back as it may run in a frame: cut to
 *  what is allowed, written out again, wrapped in `@layer parachute.theme`. Or refused, whole, with why. */
export function checkSheet(source: string): SheetCheck {
  const bytes = byteLength(source);
  const hash = sha256Hex(source);
  if (bytes > SHEET_MAX_BYTES) return { ok: false, why: `It is ${Math.ceil(bytes / 1024)} KB; a stylesheet can be ${SHEET_MAX_BYTES / 1024} KB at most.`, hash, bytes };
  let body: string;
  const w: Walk = { rules: 0, cut: 0 };
  try {
    body = walk(treeOf(tokenize(source)), w);
  } catch (e) {
    // anything else is this check's own failure: the sheet is refused, never let through, the app goes on, and the
    // failure is said where a developer will see it
    if (!(e instanceof Refused)) console.error("The stylesheet check failed:", e);
    return { ok: false, why: e instanceof Refused ? `It has ${e.message}.` : "It couldn't be read.", hash, bytes };
  }
  if (w.rules > SHEET_MAX_RULES) return { ok: false, why: `It has ${w.rules} rules; a stylesheet can have ${SHEET_MAX_RULES} at most.`, hash, bytes };
  // `<` is left only as a delimiter (a string's is escaped): one before a `/` is spaced off it, so no `</style` is spelled
  const css = `@layer ${SHEET_LAYER}{${body}}`.replace(/<\//g, "< /");
  return { ok: true, css, hash, bytes, rules: w.rules, cut: w.cut };
}

const checked = new Map<string, SheetCheck>();
/** `checkSheet`, kept for the last few sources (the store asks on every draw). */
export function checkSheetCached(source: string): SheetCheck {
  const hit = checked.get(source);
  if (hit) return hit;
  const r = checkSheet(source);
  if (checked.size > 8) checked.delete(checked.keys().next().value!);
  checked.set(source, r);
  return r;
}
