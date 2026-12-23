// The key check: what looks like a key in a text brought in from somewhere else (an old AI's answer, a chat export) is
// replaced on this device before anything is written, and what may be private is counted and left as it is. Pure, with
// no imports, so any importer can use it. What it finds "looks like a key"; it never says the rest is clean.
//
// A strange text can't hang it: each pattern starts with fixed words, every repeat is over one set of characters and is
// either last in its pattern or has a small limit, and a private key block is found by a scan.

/** What a key is replaced with. */
export const REMOVED = "[key removed]";

export type KeyKind = "openai" | "anthropic" | "github" | "aws" | "google" | "slack" | "stripe" | "nostr" | "private-key";
export type PrivateKind = "password" | "api-key" | "card" | "token";
/** One thing found, and where it is in the text returned: a replaced one's place is its `[key removed]`. Never what it was. */
export type KeyFinding = { start: number; end: number } & ({ kind: KeyKind; action: "replaced" } | { kind: PrivateKind; action: "counted" });
export type KeyCheck = { text: string; replacedCount: number; warnedCount: number; findings: KeyFinding[] };

type Span<K> = { kind: K; start: number; end: number };

/** What stands between a label and its value: a colon or an equals sign, with quotes or Markdown's marks around it
 *  (`**Password:** x`, `"api_key": "x"`). */
const MARKS = "[\"'`*_]{0,4}";
const SEP = `${MARKS}\\s{0,4}[:=]${MARKS}\\s{0,4}${MARKS}`;

/** Keys known by how they start. A group, where there is one, is the label before the key, which stays. */
const KEYS: readonly (readonly [KeyKind, RegExp])[] = [
  ["anthropic", /\bsk-ant-[A-Za-z0-9_-]{20,}/g],
  ["openai", /\bsk-(?:proj|svcacct|admin|None)-[A-Za-z0-9_-]{20,}/g],
  ["openai", /\bsk-[A-Za-z0-9]{32,}/g],
  ["github", /\bgh[pousr]_[A-Za-z0-9]{36,}/g],
  ["github", /\bgithub_pat_[A-Za-z0-9_]{40,}/g],
  ["aws", /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g],
  ["aws", new RegExp(`((?:aws[ _-]?secret|(?:aws[ _-]?)?secret[ _-]?access)[ _-]?key${SEP})[A-Za-z0-9/+=]{40,}`, "gi")],
  ["google", /\bAIza[A-Za-z0-9_-]{35,}/g],
  ["google", /\bGOCSPX-[A-Za-z0-9_-]{20,}/g],
  ["slack", /\bxox[a-z](?:\.xox[a-z])?-[A-Za-z0-9-]{10,}/g],
  ["slack", /\bxapp-\d-[A-Za-z0-9-]{10,}/g],
  ["slack", /\bhooks\.slack\.com\/services\/[A-Za-z0-9/]{20,}/g],
  ["stripe", /\b[sr]k_(?:live|test)_[A-Za-z0-9]{10,}/g],
  ["stripe", /\bwhsec_[A-Za-z0-9+/=]{24,}/g],
  ["nostr", /\bnsec1[02-9ac-hj-np-z]{58}/gi],
];

const BLOCK_BEGIN = /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----/g;
const BLOCK_END = /-----END [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----/g;
/** One more line of a key whose END never came (`\n` written out, as JSON holds it, or a real one). */
const BLOCK_LINE = /(?:\\[nr]|[\s>]){0,64}[A-Za-z0-9+/=]{20,}/y;
/** The lines some keys have before their own (`Proc-Type: 4,ENCRYPTED`), and its last line, shorter than the rest
 *  and alone on its line
 *  unless it ends in the padding (`=`) only a key has. */
const BLOCK_HEADERS = /(?:(?:\\[nr]|[\s>]){1,64}[A-Za-z-]{3,20}: [^\n\\]{1,100}){1,5}/y;
const BLOCK_LAST = /(?:(?:\\r)?\\n|\r?\n)[ \t>]{0,64}(?:[A-Za-z0-9+/]{1,19}={1,2}(?![\w+/=-])|(?=[A-Za-z+/]{0,19}[\d+/])[A-Za-z0-9+/]{1,19}(?=[ \t]{0,8}(?:[\r\n\\"'`]|$)))/y;
/** Where `re` ends when it matches at `at`; else -1. */
const past = (re: RegExp, text: string, at: number) => { re.lastIndex = at; return re.test(text) ? re.lastIndex : -1; };

/** Private key blocks: from each BEGIN to its END, or, cut short, as far as its lines run. */
function keyBlocks(text: string): Span<KeyKind>[] {
  const begins = [...text.matchAll(BLOCK_BEGIN)];
  if (!begins.length) return [];
  const ends = [...text.matchAll(BLOCK_END)];
  let e = 0;
  return begins.map((b, i) => {
    const after = b.index + b[0].length, next = begins[i + 1]?.index ?? text.length;
    while (e < ends.length && ends[e].index < after) e++;
    // (an END past the next BEGIN is that one's: the words between are the person's)
    if (e < ends.length && ends[e].index < next) return { kind: "private-key", start: b.index, end: ends[e].index + ends[e][0].length };
    let end = after, at = past(BLOCK_LINE, text, after);
    // (words that only look like a header, with no key after them, are the person's)
    if (at < 0) { const h = past(BLOCK_HEADERS, text, after); if (h > 0) at = past(BLOCK_LINE, text, h); }
    for (; at > 0; at = past(BLOCK_LINE, text, end)) end = at;
    if (end > after) end = Math.max(end, past(BLOCK_LAST, text, end));
    return { kind: "private-key", start: b.index, end };
  });
}

const VALUE = (n: number) => `${SEP}(?!\\[key removed\\])[^\\s"'\`*_][^\\s"'\`]{${n - 1},}["'\`]?`;
const LABELLED: readonly (readonly [PrivateKind, RegExp])[] = [
  ["password", new RegExp(`(?:password|passwd|passphrase|passcode)${VALUE(4)}`, "gi")],
  ["api-key", new RegExp(`(?:api[ _-]?key|(?:secret|private)[ _-]?key|(?:access|auth|api|bearer)[ _-]?token|client[ _-]?secret)${VALUE(6)}`, "gi")],
];
/** A card number as people write one: 16 in fours, 15 as Amex prints it, or 13 to 19 with nothing between. */
const CARD = /\b[2-6]\d{3}(?:([ -])\d{4}\1\d{4}\1\d{4}|[ -]\d{6}[ -]\d{5}|\d{9,15})\b/g;
/** A run long enough to be a token, and any parts after it with dots between (a web token has three). */
const TOKEN = /[A-Za-z0-9_+/=-]{32,}(?:\.[A-Za-z0-9_-]{6,}){0,4}/g;

/** The card checksum (Luhn). */
function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = digits.length - 1, twice = false; i >= 0; i--, twice = !twice) {
    const d = Number(digits[i]) * (twice ? 2 : 1);
    sum += d > 9 ? d - 9 : d;
  }
  return sum % 10 === 0;
}
/** One unbroken piece of 20 or more with letters and digits mixed: a token, not a path, a slug or an id with dashes. */
const opaque = (run: string) => run.split(/[^A-Za-z0-9]/).some((p) => p.length >= 20 && /\d/.test(p) && /[A-Za-z]/.test(p));

/** In order, those that overlap taken as one (the first's kind), so no end of a key is left behind. */
function apart<K>(spans: Span<K>[]): Span<K>[] {
  const out: Span<K>[] = [];
  for (const s of spans.sort((a, b) => a.start - b.start || b.end - a.end)) {
    const last = out[out.length - 1];
    if (last && s.start < last.end) last.end = Math.max(last.end, s.end);
    else out.push(s);
  }
  return out;
}

/** Replace what looks like a key with `[key removed]`; count what may be private and leave it. */
export function checkKeys(text: string): KeyCheck {
  const keys: Span<KeyKind>[] = keyBlocks(text);
  for (const [kind, re] of KEYS) for (const m of text.matchAll(re)) keys.push({ kind, start: m.index + (m[1]?.length ?? 0), end: m.index + m[0].length });
  const findings: KeyFinding[] = [];
  let out = "", from = 0;
  for (const s of apart(keys)) {
    out += text.slice(from, s.start);
    findings.push({ kind: s.kind, action: "replaced", start: out.length, end: out.length + REMOVED.length });
    out += REMOVED;
    from = s.end;
  }
  out += text.slice(from);
  const replacedCount = findings.length;

  const maybe: Span<PrivateKind>[] = [];
  const add = (kind: PrivateKind, m: RegExpMatchArray) => maybe.push({ kind, start: m.index!, end: m.index! + m[0].length });
  for (const [kind, re] of LABELLED) for (const m of out.matchAll(re)) add(kind, m);
  for (const m of out.matchAll(CARD)) if (luhn(m[0].replace(/\D/g, ""))) add("card", m);
  for (const m of out.matchAll(TOKEN)) if (opaque(m[0])) add("token", m);
  const counted = apart(maybe);
  for (const s of counted) findings.push({ ...s, action: "counted" });
  return { text: out, replacedCount, warnedCount: counted.length, findings: findings.sort((a, b) => a.start - b.start) };
}
