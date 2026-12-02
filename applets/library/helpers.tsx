// Library: pure helpers (tested in src/applet/libraryApplet.test.ts). A file of the Library applet (applets/library.tsx), imported by path.
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  app, Button, Card, Drawer, Empty, Fields, List, Loading, Note, onBack, onOpen, onShown, Page, Problem,
  ready, Search, still as kitStill, Tabs, toast, useSaved, vault, when, Write,
} from "parachute";
import type { PickedFile } from "parachute";

export const isStill = kitStill ?? (() => typeof document !== "undefined" && getComputedStyle(document.documentElement).getPropertyValue("--t-state").trim() === "0ms");

// ── pure helpers (tested in src/applet/libraryApplet.test.ts) ──

export type LibraryRecord = {
  id: string;
  path: string;
  createdAt?: string | null;
  updatedAt: string | null;
  body_rev?: string | null;
  tags?: string[];
  types?: string[];
  fields?: Record<string, unknown>;
  body?: string;
};

export type BookFields = {
  author: string;
  translator: string;
  language: string;
  kind: string;
  status: string;
  rating: number | null;
  finished: string;
  source: string;
  rights: string;
  at: string;
  cover: string;
};

export type QuoteLocator = {
  quote: string;
  block: number;
  before: string;
  after: string;
};

export type BlockSelection = {
  startBlock: number;
  startOffset: number;
  endBlock: number;
  endOffset: number;
};

export type LocatedQuote = BlockSelection & {
  flatStart: number;
  flatEnd: number;
  score: number;
};

export type ParsedQuote = {
  record: LibraryRecord;
  text: string;
  note: string;
  bookRef: string;
  chapterRef: string;
  block: number | null;
  before: string;
  after: string;
  by: string;
};

export type ChapterGroup = {
  part: LibraryRecord | null;
  title: string;
  chapters: LibraryRecord[];
};

export type BookBundle = {
  book: LibraryRecord;
  title: string;
  fields: BookFields;
  coverSrc: string;
  chapters: LibraryRecord[];
  groups: ChapterGroup[];
  bookSummaries: LibraryRecord[];
  summariesByChapter: Map<string, LibraryRecord[]>;
  quotes: ParsedQuote[];
};

export type OrganizedLibrary = {
  books: BookBundle[];
  bookByKey: Map<string, BookBundle>;
  chapterByKey: Map<string, { chapter: LibraryRecord; book: BookBundle }>;
  summaryByKey: Map<string, { summary: LibraryRecord; book: BookBundle; chapter: LibraryRecord | null }>;
  quoteByKey: Map<string, ParsedQuote>;
  quotes: ParsedQuote[];
};

export type JobUpload = { name: string; size: number; parts: unknown[] };
export type Sending = { name: string; sent: number; size: number };

/** A job's file, as its `upload` field says. */
export function jobUpload(job: LibraryRecord): JobUpload | null {
  const u = job.fields?.upload as Record<string, unknown> | undefined;
  return u && typeof u.name === "string" && typeof u.size === "number" && Array.isArray(u.parts) ? { name: u.name, size: u.size, parts: u.parts } : null;
}

/** Megabytes, as a person reads them. */
export function mb(n: number): string {
  const m = n / 1_000_000;
  return m < 10 ? m.toFixed(1).replace(/\.0$/, "") : String(Math.round(m));
}

/** Where a job stands, in a line. `sending`: the upload going now on this screen. */
export function jobLine(job: LibraryRecord, sending: Sending | undefined): string {
  const status = str(job.fields?.status);
  if (sending) return `Uploading: ${mb(sending.sent)} of ${mb(sending.size)} MB`;
  if (status === "uploading") {
    const u = jobUpload(job);
    const all = u ? Math.max(1, Math.ceil(u.size / (8 * 1024 * 1024))) : 0;
    return u && u.parts.length ? `Not finished: ${u.parts.length} of ${all} pieces arrived. Pick the same file again to go on.` : "Not finished. Pick the file again to go on.";
  }
  if (status === "waiting") return "Waiting for an AI to add it to your library.";
  if (status === "working") return `Being added${str(job.fields?.by) ? ` by ${str(job.fields?.by)}` : ""}.`;
  if (status === "failed") return `Couldn't be added${str(job.fields?.note) ? `: ${str(job.fields?.note)}` : "."}`;
  return status || "Waiting.";
}

/** A job's place: the day and time, and the file's name with its ending in words ("Walden (epub)"). */
export function jobPath(name: string, now: Date, n = 1): string {
  // its ending in words ("Walden (epub)"): an epub and a PDF of one book, added in one minute, are two jobs
  const named = cleanPathSegment(name.replace(/\.([a-z0-9]{1,5})$/i, " ($1)"), 80) || "book";
  return `${JOBS_FOLDER}${when.stamp(now)} ${named}${n > 1 ? ` ${n}` : ""}`;
}

export type HighlightSlice = {
  start: number;
  end: number;
  quoteIds: string[];
};

export const BOOKS_FOLDER = "Books/";
export const QUOTES_FOLDER = "Quotes/";
export const JOBS_FOLDER = "Jobs/Library/";
export const BOOK_FILES = ".epub,.pdf,application/epub+zip,application/pdf";
/** What the job asks, in words any AI reads. */
export const JOB_DO = "Add this book to the library: a book record in Books/ with its chapters and pictures, as the Library pack's types.";
export const BOOK_STATUSES = ["want to read", "reading", "read"] as const;
export const BOOK_KINDS = ["book", "scripture", "cookbook", "method"] as const;
export const CONTEXT_LEN = 48;

export const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
export const num = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v.trim());
    if (Number.isFinite(n)) return n;
  }
  return null;
};

export function stripMd(path: string): string {
  return path.replace(/\.md$/i, "").trim();
}

export function normalizeRef(raw: unknown): string {
  if (typeof raw !== "string") return "";
  let s = raw.trim();
  const wiki = /^\[\[([^\]|]+)(?:\|[^\]]*)?\]\]$/.exec(s);
  if (wiki) s = wiki[1].trim();
  return stripMd(s);
}

export function hasRecordKind(rec: Pick<LibraryRecord, "tags" | "types">, kind: string): boolean {
  const low = kind.toLowerCase();
  const all = [...(rec.types ?? []), ...(rec.tags ?? [])];
  return all.some((t) => {
    const s = String(t).toLowerCase();
    return s === low || s.startsWith(`${low}/`);
  });
}

export function basenameOf(path: string): string {
  const clean = stripMd(path);
  const parts = clean.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? clean;
}

export function bookTitleOf(path: string): string {
  const clean = stripMd(path).replace(/^Books\//, "");
  return clean.split("/")[0]?.trim() || clean;
}

export function chapterDisplayTitle(rec: Pick<LibraryRecord, "path" | "fields">): string {
  const explicit = str(rec.fields?.title);
  if (explicit) return explicit;
  const base = basenameOf(rec.path);
  return base.replace(/^\d{1,3}[\s._-]+/, "").trim() || base;
}

/** A chapter found again by its title in its book (`title:` + the book's path + `/` + the title, lowercased): a better
 *  import may number a chapter anew, and a reading place, a quote or a link holding its old path still finds it. */
export function titleKey(ref: string): string {
  const clean = stripMd(ref);
  const cut = clean.lastIndexOf("/");
  return cut < 0 ? "" : `title:${clean.slice(0, cut)}/${chapterDisplayTitle({ path: clean })}`.toLowerCase();
}

/** The chapter a path (or id) names: as written, in any case, or by its title in its book when renumbered. */
export function chapterFor<T>(byKey: Map<string, T>, ref: string): T | undefined {
  if (!ref) return undefined;
  const clean = stripMd(ref);
  return byKey.get(ref) ?? byKey.get(clean) ?? byKey.get(clean.toLowerCase()) ?? (titleKey(clean) ? byKey.get(titleKey(clean)) : undefined);
}

/** A label as plain words on one line: a book's Contents put a line break (`\` + newline) and italics inside them. */
export function plainLabel(s: string): string {
  return s.replace(/\s*\\\n\s*/g, " – ").replace(/(?<!\\)\*+/g, "").replace(/\s+/g, " ").trim();
}

/** A chapter's text as the reader draws it: each `[[link|label]]` one line of plain words, a link that leads nowhere in
 *  the library its words alone (never a link that can only fail), and a heading's emphasis gone (`## *Contents*`).
 *  Fenced code stays as written. Block count is unchanged, so a reading place and quotes keep their paragraphs. */
export function readingBody(body: string, leads: (target: string) => boolean): string {
  const asked = new Map<string, boolean>();
  const goes = (t: string) => { let v = asked.get(t); if (v === undefined) { v = leads(t); asked.set(t, v); } return v; };
  return body.split(/(^(?:```|~~~)[^\n]*\n[\s\S]*?^(?:```|~~~)[^\n]*$)/m).map((part, i) => i % 2 ? part : part
    .replace(/\[\[([^\]|\n]+)(?:\|((?:[^\]]|\](?!\]))*))?\]\]/g, (_m, target: string, label?: string) => {
      const t = target.trim();
      const words = plainLabel(label ?? "");
      // asked without its #anchor, as the Note's tap gives it
      if (!goes(t.split("#")[0].trim())) return words || chapterDisplayTitle({ path: t.split("#")[0] });
      return words ? `[[${t}|${words}]]` : `[[${t}]]`;
    })
    .replace(/^(#{1,6})[ \t]+(.+)$/gm, (_m, h: string, text: string) => `${h} ${plainLabel(text)}`)).join("");
}

export function cleanPathSegment(raw: string, maxLen = 64): string {
  return raw
    .replace(/[\\/:*?"<>|#[\]\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen)
    .replace(/[. ]+$/, "")
    .trim();
}

export function readBookFields(fields?: Record<string, unknown>): BookFields {
  const f = fields ?? {};
  return {
    author: str(f.author),
    translator: str(f.translator),
    language: str(f.language),
    kind: str(f.kind),
    status: str(f.status) || "want to read",
    rating: num(f.rating),
    finished: str(f.finished),
    source: str(f.source),
    rights: str(f.rights),
    at: str(f.at),
    cover: str(f.cover),
  };
}

/** Extract a vault storage image path from fields.cover or the first markdown image in the book's body. */
export function extractCoverPath(body?: string, fields?: Record<string, unknown>): string {
  const fieldCover = str(fields?.cover);
  if (fieldCover) {
    if (fieldCover.startsWith("/api/storage/")) return fieldCover;
    if (/^[0-9]{4}-[0-9]{2}-[0-9]{2}\/[^/\s]+$/.test(fieldCover)) return `/api/storage/${fieldCover}`;
  }
  if (!body) return "";
  const m = /!\[[^\]]*\]\((\/api\/storage\/[^)\s]+)(?:\s+["'][^"']*["'])?\)/.exec(body);
  return m ? m[1] : "";
}

/** Format reading position (`book.fields.at`) as `<chapterPath>#p<block>`. */
export function formatReadingAt(chapterPath: string, block = 1): string {
  const clean = stripMd(chapterPath);
  if (!clean) return "";
  const b = Number.isFinite(block) && block >= 1 ? Math.floor(block) : 1;
  return `${clean}#p${b}`;
}

/** Parse reading position (`book.fields.at`) accepting `<path>#p<n>`, `<path>#<n>`, or `<path>`. */
export function parseReadingAt(raw: unknown): { chapterRef: string; block: number } | null {
  const s = str(raw);
  if (!s) return null;
  const hash = s.lastIndexOf("#");
  if (hash < 0) return { chapterRef: normalizeRef(s), block: 1 };
  const ref = normalizeRef(s.slice(0, hash));
  if (!ref) return null;
  const tail = s.slice(hash + 1).trim();
  const m = /^p?(\d+)$/i.exec(tail);
  const block = m ? Math.max(1, Number(m[1])) : 1;
  return { chapterRef: ref, block };
}

/** Format a quote record body: quoted passage as leading markdown blockquote, followed by an optional note. */
export function formatQuoteBody(quoteText: string, note = ""): string {
  const cleanQuote = quoteText.replace(/\r\n/g, "\n").trim();
  const quoted = cleanQuote
    .split("\n")
    .map((line) => (line.length ? `> ${line}` : ">"))
    .join("\n");
  const cleanNote = note.replace(/\r\n/g, "\n").trim();
  return cleanNote ? `${quoted}\n\n${cleanNote}\n` : `${quoted}\n`;
}

/** Parse a quote record body back into `{ text, note }` (round-trips `formatQuoteBody`). */
export function parseQuoteBody(body?: string): { text: string; note: string } {
  const raw = (body ?? "").replace(/\r\n/g, "\n").trim();
  if (!raw) return { text: "", note: "" };
  const lines = raw.split("\n");
  if (!lines[0].startsWith(">")) {
    return { text: raw, note: "" };
  }
  const quoteLines: string[] = [];
  let i = 0;
  while (i < lines.length && lines[i].startsWith(">")) {
    quoteLines.push(lines[i].replace(/^> ?/, ""));
    i++;
  }
  while (i < lines.length && lines[i].trim() === "") i++;
  const note = lines.slice(i).join("\n").trim();
  return { text: quoteLines.join("\n").trim(), note };
}

/** Build a vault-safe path under `Quotes/<BookTitle>/...` for a newly marked quote. */
export function makeQuotePath(bookTitle: string, quoteText: string, stamp: string): string {
  const folder = cleanPathSegment(bookTitle, 48) || "Book";
  const words = quoteText.replace(/\s+/g, " ").trim().split(" ").slice(0, 7).join(" ");
  const slug = cleanPathSegment(words, 42) || "Quote";
  const timePart = cleanPathSegment(stamp.replace(/\//g, "-"), 24) || "quote";
  return `${QUOTES_FOLDER}${folder}/${timePart} ${slug}`;
}

/** First non-heading preview line from markdown (for chapter summary previews in Book contents). */
export function markdownPreview(body?: string, maxLen = 140): string {
  if (!body) return "";
  for (const rawLine of body.replace(/\r\n/g, "\n").split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith("![") || line === "---") continue;
    const plain = line
      .replace(/^[-*+]\s+/, "")
      .replace(/^>\s*/, "")
      .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
      .replace(/\[\[([^\]]+)\]\]/g, (_m, a: string) => { const h = a.indexOf("#"), f = h < 0 ? a : a.slice(0, h); return `${f.split("/").filter(Boolean).pop() ?? ""}${h < 0 ? "" : a.slice(h)}` || a; })
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/[*_`~]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!plain) continue;
    return plain.length > maxLen ? `${plain.slice(0, maxLen - 1).trimEnd()}…` : plain;
  }
  return "";
}

// ── Quote locator engine (pure, DOM-independent) ──

export type FlatDocument = {
  raw: string;
  spans: { block: number; start: number; end: number }[];
};

export function flattenBlocks(blocks: readonly string[]): FlatDocument {
  let raw = "";
  const spans: { block: number; start: number; end: number }[] = [];
  for (let i = 0; i < blocks.length; i++) {
    if (i > 0) raw += "\n\n";
    const start = raw.length;
    raw += blocks[i];
    spans.push({ block: i + 1, start, end: raw.length });
  }
  return { raw, spans };
}

export function blockOffsetToFlat(doc: FlatDocument, block: number, offset: number): number {
  const idx = Math.max(0, Math.min(doc.spans.length - 1, block - 1));
  const sp = doc.spans[idx];
  if (!sp) return 0;
  return sp.start + Math.max(0, Math.min(sp.end - sp.start, offset));
}

export function flatOffsetToBlock(doc: FlatDocument, flatOffset: number, isEnd: boolean): { block: number; offset: number } {
  if (!doc.spans.length) return { block: 1, offset: 0 };
  const clamped = Math.max(0, Math.min(doc.raw.length, flatOffset));
  for (let i = 0; i < doc.spans.length; i++) {
    const sp = doc.spans[i];
    if (isEnd) {
      if (clamped >= sp.start && clamped <= sp.end) return { block: sp.block, offset: clamped - sp.start };
      if (clamped < sp.start && i > 0) {
        const prev = doc.spans[i - 1];
        return { block: prev.block, offset: prev.end - prev.start };
      }
    } else {
      if (clamped >= sp.start && clamped <= sp.end) {
        // A start landing right at the end of a block while another follows stays there unless pushed past separator
        return { block: sp.block, offset: clamped - sp.start };
      }
      if (clamped < sp.start) return { block: sp.block, offset: 0 };
    }
  }
  const last = doc.spans[doc.spans.length - 1];
  return { block: last.block, offset: last.end - last.start };
}

/** Collapse whitespace to single spaces while preserving exact character index mapping back to `raw`. */
export function normalizeWithMap(raw: string, foldPunct = false): { norm: string; toRaw: number[] } {
  let norm = "";
  const toRaw: number[] = [];
  let inSpace = false;
  for (let i = 0; i < raw.length; i++) {
    let ch = raw[i];
    if (/\s/.test(ch)) {
      if (!inSpace && norm.length > 0) {
        norm += " ";
        toRaw.push(i);
        inSpace = true;
      }
      continue;
    }
    inSpace = false;
    if (foldPunct) {
      if (ch === "\u2018" || ch === "\u2019" || ch === "\u2032") ch = "'";
      else if (ch === "\u201C" || ch === "\u201D" || ch === "\u2033") ch = '"';
      else if (ch === "\u2013" || ch === "\u2014") ch = "-";
      ch = ch.toLowerCase();
    }
    norm += ch;
    toRaw.push(i);
  }
  while (norm.endsWith(" ")) {
    norm = norm.slice(0, -1);
    toRaw.pop();
  }
  return { norm, toRaw };
}

export function normalizePhrase(s: string, foldPunct = false): string {
  return normalizeWithMap(s, foldPunct).norm;
}

/** Create a locator (`quote`, `block`, `before`, `after`) from a block-range selection. */
export function createQuoteLocator(blocks: readonly string[], sel: BlockSelection): QuoteLocator | null {
  if (!blocks.length) return null;
  const doc = flattenBlocks(blocks);
  let a = blockOffsetToFlat(doc, sel.startBlock, sel.startOffset);
  let b = blockOffsetToFlat(doc, sel.endBlock, sel.endOffset);
  if (b < a) { const t = a; a = b; b = t; }
  while (a < b && /\s/.test(doc.raw[a])) a++;
  while (b > a && /\s/.test(doc.raw[b - 1])) b--;
  if (a >= b) return null;

  const quote = doc.raw.slice(a, b);
  const startPos = flatOffsetToBlock(doc, a, false);
  const rawBefore = doc.raw.slice(Math.max(0, a - CONTEXT_LEN * 2), a);
  const rawAfter = doc.raw.slice(b, Math.min(doc.raw.length, b + CONTEXT_LEN * 2));
  const normBefore = normalizePhrase(rawBefore);
  const normAfter = normalizePhrase(rawAfter);
  const before = normBefore.length > CONTEXT_LEN ? normBefore.slice(-CONTEXT_LEN).trimStart() : normBefore;
  const after = normAfter.length > CONTEXT_LEN ? normAfter.slice(0, CONTEXT_LEN).trimEnd() : normAfter;

  return { quote, block: startPos.block, before, after };
}

/** Match similarity of the right end of `hay` against `needle` (for `before` context). */
export function suffixMatchScore(hay: string, needle: string): number {
  if (!needle) return 0;
  const n = Math.min(hay.length, needle.length);
  if (n === 0) return 0;
  let exact = 0;
  while (exact < n && hay[hay.length - 1 - exact] === needle[needle.length - 1 - exact]) exact++;
  if (exact === needle.length) return 1;
  // Also credit matching trailing words if a punctuation/word drifted slightly
  const hWords = hay.slice(-needle.length - 12).split(" ").filter(Boolean);
  const nWords = needle.split(" ").filter(Boolean);
  let wordHits = 0;
  for (let i = 1; i <= Math.min(hWords.length, nWords.length); i++) {
    if (hWords[hWords.length - i] === nWords[nWords.length - i]) wordHits++;
    else break;
  }
  return Math.max(exact / needle.length, nWords.length ? (wordHits / nWords.length) * 0.9 : 0);
}

/** Match similarity of the left end of `hay` against `needle` (for `after` context). */
export function prefixMatchScore(hay: string, needle: string): number {
  if (!needle) return 0;
  const n = Math.min(hay.length, needle.length);
  if (n === 0) return 0;
  let exact = 0;
  while (exact < n && hay[exact] === needle[exact]) exact++;
  if (exact === needle.length) return 1;
  const hWords = hay.slice(0, needle.length + 12).split(" ").filter(Boolean);
  const nWords = needle.split(" ").filter(Boolean);
  let wordHits = 0;
  for (let i = 0; i < Math.min(hWords.length, nWords.length); i++) {
    if (hWords[i] === nWords[i]) wordHits++;
    else break;
  }
  return Math.max(exact / needle.length, nWords.length ? (wordHits / nWords.length) * 0.9 : 0);
}

/** Locate a quote back in a chapter's blocks using exact/folded text, `before`/`after` context, and `block` proximity. */
export function locateQuote(
  blocks: readonly string[],
  locator: { quote: string; block?: number | null; before?: string; after?: string },
): LocatedQuote | null {
  if (!blocks.length || !locator.quote.trim()) return null;
  const doc = flattenBlocks(blocks);

  const searchPass = (foldPunct: boolean): LocatedQuote | null => {
    const { norm, toRaw } = normalizeWithMap(doc.raw, foldPunct);
    const needle = normalizePhrase(locator.quote, foldPunct);
    if (!needle) return null;

    const hits: number[] = [];
    let pos = 0;
    while (pos <= norm.length - needle.length) {
      const idx = norm.indexOf(needle, pos);
      if (idx < 0) break;
      hits.push(idx);
      pos = idx + 1;
    }
    if (!hits.length) return null;

    const wantBefore = normalizePhrase(locator.before ?? "", foldPunct);
    const wantAfter = normalizePhrase(locator.after ?? "", foldPunct);
    const wantBlock = typeof locator.block === "number" && Number.isFinite(locator.block) && locator.block >= 1 ? Math.floor(locator.block) : null;

    let best: LocatedQuote | null = null;
    for (const hit of hits) {
      const rawStart = toRaw[hit];
      const rawEndIdx = hit + needle.length - 1;
      const rawEnd = (toRaw[rawEndIdx] ?? rawStart) + 1;
      const startPos = flatOffsetToBlock(doc, rawStart, false);
      const endPos = flatOffsetToBlock(doc, rawEnd, true);

      const beforeSlice = norm.slice(Math.max(0, hit - Math.max(CONTEXT_LEN, wantBefore.length + 12)), hit).trimEnd();
      const afterSlice = norm.slice(hit + needle.length, hit + needle.length + Math.max(CONTEXT_LEN, wantAfter.length + 12)).trimStart();

      const bScore = wantBefore ? suffixMatchScore(beforeSlice, wantBefore) : 0;
      const aScore = wantAfter ? prefixMatchScore(afterSlice, wantAfter) : 0;
      const blkScore = wantBlock !== null ? 1 / (1 + Math.abs(startPos.block - wantBlock)) : 0;

      // Weight available signals: context dominates when present; block breaks ties and rescues shifted/missing context
      let weightSum = 0;
      let weighted = 0;
      if (wantBefore) { weighted += bScore * 0.42; weightSum += 0.42; }
      if (wantAfter) { weighted += aScore * 0.42; weightSum += 0.42; }
      if (wantBlock !== null) { weighted += blkScore * 0.16; weightSum += 0.16; }
      const score = weightSum > 0 ? weighted / weightSum : 0.5;

      if (!best || score > best.score + 1e-6) {
        best = {
          startBlock: startPos.block,
          startOffset: startPos.offset,
          endBlock: endPos.block,
          endOffset: endPos.offset,
          flatStart: rawStart,
          flatEnd: rawEnd,
          score,
        };
      }
    }
    return best;
  };

  return searchPass(false) ?? searchPass(true);
}

/** Merge located quotes into sorted, non-overlapping highlight slices per 1-based block index. */
export function buildHighlightRanges(
  blocks: readonly string[],
  quotes: readonly { id: string; text: string; block: number | null; before: string; after: string }[],
): { byBlock: Map<number, HighlightSlice[]>; locatedIds: Map<string, LocatedQuote> } {
  const locatedIds = new Map<string, LocatedQuote>();
  const rawPerBlock = new Map<number, { start: number; end: number; id: string }[]>();

  for (const q of quotes) {
    const loc = locateQuote(blocks, { quote: q.text, block: q.block, before: q.before, after: q.after });
    if (!loc) continue;
    locatedIds.set(q.id, loc);
    for (let b = loc.startBlock; b <= loc.endBlock; b++) {
      const text = blocks[b - 1] ?? "";
      const s = b === loc.startBlock ? loc.startOffset : 0;
      const e = b === loc.endBlock ? loc.endOffset : text.length;
      if (e <= s) continue;
      const list = rawPerBlock.get(b) ?? [];
      list.push({ start: s, end: e, id: q.id });
      rawPerBlock.set(b, list);
    }
  }

  // Sweep-line per block so overlapping quotes become clean adjacent slices carrying all covering quote IDs
  const byBlock = new Map<number, HighlightSlice[]>();
  for (const [b, segs] of rawPerBlock) {
    const pts = [...new Set(segs.flatMap((s) => [s.start, s.end]))].sort((x, y) => x - y);
    const out: HighlightSlice[] = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const start = pts[i], end = pts[i + 1];
      if (end <= start) continue;
      const ids = segs.filter((s) => s.start <= start && s.end >= end).map((s) => s.id);
      if (!ids.length) continue;
      const prev = out[out.length - 1];
      if (prev && prev.end === start && prev.quoteIds.length === ids.length && prev.quoteIds.every((x, j) => x === ids[j])) {
        prev.end = end;
      } else {
        out.push({ start, end, quoteIds: ids });
      }
    }
    if (out.length) byBlock.set(b, out);
  }
  return { byBlock, locatedIds };
}

export function parseQuoteRecord(rec: LibraryRecord): ParsedQuote {
  const { text, note } = parseQuoteBody(rec.body);
  const f = rec.fields ?? {};
  return {
    record: rec,
    text,
    note,
    bookRef: normalizeRef(f.book),
    chapterRef: normalizeRef(f.from),
    block: num(f.block),
    before: str(f.before),
    after: str(f.after),
    by: str(f.by),
  };
}

export function compareChapters(a: LibraryRecord, b: LibraryRecord): number {
  const oa = num(a.fields?.order);
  const ob = num(b.fields?.order);
  if (oa !== null && ob !== null && oa !== ob) return oa - ob;
  if (oa !== null && ob === null) return -1;
  if (oa === null && ob !== null) return 1;
  return stripMd(a.path).localeCompare(stripMd(b.path), undefined, { numeric: true, sensitivity: "base" });
}

/** Classify books, chapters (grouped by parts in reading order), summaries, and quotes across Books/ and Quotes/. */
export function organizeLibrary(records: readonly LibraryRecord[]): OrganizedLibrary {
  const bookRecs: LibraryRecord[] = [];
  const chapterRecs: LibraryRecord[] = [];
  const summaryRecs: LibraryRecord[] = [];
  const quoteRecs: LibraryRecord[] = [];

  for (const r of records) {
    const clean = stripMd(r.path);
    const isUnderBooks = clean.startsWith(BOOKS_FOLDER);
    const isUnderQuotes = clean.startsWith(QUOTES_FOLDER);
    const depth = isUnderBooks ? clean.slice(BOOKS_FOLDER.length).split("/").filter(Boolean).length : 0;

    if (hasRecordKind(r, "quote") || isUnderQuotes || (str(r.fields?.from) && !hasRecordKind(r, "summary") && !hasRecordKind(r, "chapter"))) {
      quoteRecs.push(r);
    } else if (hasRecordKind(r, "summary") || (isUnderBooks && (clean.includes("/Summaries/") || Boolean(str(r.fields?.of))))) {
      summaryRecs.push(r);
    } else if (hasRecordKind(r, "book") || (isUnderBooks && depth === 1)) {
      bookRecs.push(r);
    } else if (hasRecordKind(r, "chapter") || (isUnderBooks && depth >= 2)) {
      chapterRecs.push(r);
    }
  }

  const bookByKey = new Map<string, BookBundle>();
  const bundles: BookBundle[] = [];
  for (const b of bookRecs) {
    const bundle: BookBundle = {
      book: b,
      title: bookTitleOf(b.path),
      fields: readBookFields(b.fields),
      coverSrc: extractCoverPath(b.body, b.fields),
      chapters: [],
      groups: [],
      bookSummaries: [],
      summariesByChapter: new Map(),
      quotes: [],
    };
    bundles.push(bundle);
    bookByKey.set(b.id, bundle);
    bookByKey.set(stripMd(b.path), bundle);
    bookByKey.set(stripMd(b.path).toLowerCase(), bundle);
  }

  const findBookForPath = (path: string, explicitRef: string): BookBundle | undefined => {
    if (explicitRef) {
      const hit = bookByKey.get(explicitRef) ?? bookByKey.get(explicitRef.toLowerCase());
      if (hit) return hit;
    }
    const clean = stripMd(path);
    if (clean.startsWith(BOOKS_FOLDER)) {
      const root = `${BOOKS_FOLDER}${clean.slice(BOOKS_FOLDER.length).split("/")[0]}`;
      return bookByKey.get(root) ?? bookByKey.get(root.toLowerCase());
    }
    return undefined;
  };

  const chapterByKey = new Map<string, { chapter: LibraryRecord; book: BookBundle }>();
  const titleSeen = new Set<string>(), titleTwice = new Set<string>();
  for (const ch of chapterRecs) {
    const bundle = findBookForPath(ch.path, normalizeRef(ch.fields?.book));
    if (!bundle) continue;
    bundle.chapters.push(ch);
    chapterByKey.set(ch.id, { chapter: ch, book: bundle });
    chapterByKey.set(stripMd(ch.path), { chapter: ch, book: bundle });
    chapterByKey.set(stripMd(ch.path).toLowerCase(), { chapter: ch, book: bundle });
    const tk = titleKey(ch.path);
    if (tk) (titleSeen.has(tk) ? titleTwice : titleSeen).add(tk);
  }
  // by title, for a path a better import numbered anew; a title two chapters share (two "Verses 1–5") finds neither
  for (const ch of chapterRecs) {
    const tk = titleKey(ch.path), hit = chapterByKey.get(ch.id);
    if (tk && hit && !titleTwice.has(tk)) chapterByKey.set(tk, hit);
  }

  // Group chapters by parts in each book while keeping reading order
  for (const bundle of bundles) {
    bundle.chapters.sort(compareChapters);
    const partRefSet = new Set<string>();
    for (const ch of bundle.chapters) {
      const pref = normalizeRef(ch.fields?.part);
      if (pref) partRefSet.add(pref.toLowerCase());
    }
    const isPartRec = (ch: LibraryRecord) =>
      partRefSet.has(ch.id.toLowerCase()) || partRefSet.has(stripMd(ch.path).toLowerCase());

    const byPart = new Map<string, ChapterGroup>();
    const orderedGroups: ChapterGroup[] = [];
    const ensureGroup = (key: string, part: LibraryRecord | null, title: string): ChapterGroup => {
      let g = byPart.get(key);
      if (!g) {
        g = { part, title, chapters: [] };
        byPart.set(key, g);
        orderedGroups.push(g);
      }
      return g;
    };

    for (const ch of bundle.chapters) {
      if (isPartRec(ch)) {
        const key = stripMd(ch.path).toLowerCase();
        const g = ensureGroup(key, ch, chapterDisplayTitle(ch));
        if (!g.part) g.part = ch;
        continue;
      }
      const pref = normalizeRef(ch.fields?.part);
      if (pref) {
        const partHit = chapterFor(chapterByKey, pref);
        const key = partHit ? stripMd(partHit.chapter.path).toLowerCase() : pref.toLowerCase();
        const title = partHit ? chapterDisplayTitle(partHit.chapter) : chapterDisplayTitle({ path: pref });
        const g = ensureGroup(key, partHit?.chapter ?? null, title);
        g.chapters.push(ch);
      } else {
        // outside any part: with the loose chapters just before it, else a group of its own where it falls (an
        // introduction before the first part, an epilogue after the last)
        const last = orderedGroups[orderedGroups.length - 1];
        const g = last && !last.part && byPart.get(`__loose__${orderedGroups.length - 1}`) === last
          ? last : ensureGroup(`__loose__${orderedGroups.length}`, null, "");
        g.chapters.push(ch);
      }
    }
    bundle.groups = orderedGroups;
  }

  const summaryByKey = new Map<string, { summary: LibraryRecord; book: BookBundle; chapter: LibraryRecord | null }>();
  for (const sum of summaryRecs) {
    const ofRef = normalizeRef(sum.fields?.of);
    const chHit = ofRef ? (chapterFor(chapterByKey, ofRef)) : undefined;
    const bookHit = chHit?.book ?? findBookForPath(sum.path, ofRef);
    if (!bookHit) continue;
    if (chHit) {
      const list = bookHit.summariesByChapter.get(chHit.chapter.id) ?? [];
      list.push(sum);
      bookHit.summariesByChapter.set(chHit.chapter.id, list);
      summaryByKey.set(sum.id, { summary: sum, book: bookHit, chapter: chHit.chapter });
      summaryByKey.set(stripMd(sum.path), { summary: sum, book: bookHit, chapter: chHit.chapter });
    } else {
      bookHit.bookSummaries.push(sum);
      summaryByKey.set(sum.id, { summary: sum, book: bookHit, chapter: null });
      summaryByKey.set(stripMd(sum.path), { summary: sum, book: bookHit, chapter: null });
    }
  }

  const parsedQuotes = quoteRecs
    .map(parseQuoteRecord)
    .sort((a, b) => (b.record.createdAt ?? b.record.updatedAt ?? "").localeCompare(a.record.createdAt ?? a.record.updatedAt ?? ""));

  const quoteByKey = new Map<string, ParsedQuote>();
  for (const q of parsedQuotes) {
    quoteByKey.set(q.record.id, q);
    quoteByKey.set(stripMd(q.record.path), q);
    const chHit = q.chapterRef ? (chapterFor(chapterByKey, q.chapterRef)) : undefined;
    const bookHit = chHit?.book ?? (q.bookRef ? (bookByKey.get(q.bookRef) ?? bookByKey.get(q.bookRef.toLowerCase())) : undefined);
    if (bookHit) bookHit.quotes.push(q);
  }

  // Sort books: reading first (by most recently updated), then want to read, then read, then alphabetically
  const statusRank = (s: string, at: string) => {
    if (s === "reading" || (at && s !== "read")) return 0;
    if (s === "want to read" || !s) return 1;
    return 2;
  };
  bundles.sort((a, b) => {
    const ra = statusRank(a.fields.status, a.fields.at);
    const rb = statusRank(b.fields.status, b.fields.at);
    if (ra !== rb) return ra - rb;
    if (ra === 0) return (b.book.updatedAt ?? "").localeCompare(a.book.updatedAt ?? "") || a.title.localeCompare(b.title);
    return a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
  });

  return { books: bundles, bookByKey, chapterByKey, summaryByKey, quoteByKey, quotes: parsedQuotes };
}

/** Paginated folder reader (up to the app's 5,000 offset cap, falling back gracefully on 0.8 hubs). */
export async function readFolder(
  query: (q: Record<string, unknown>) => Promise<LibraryRecord[]>,
  base: Record<string, unknown>,
): Promise<{ rows: LibraryRecord[]; capped: boolean }> {
  const PAGE = 50;
  const MAX_OFFSET = 5000;
  const byId = new Map<string, LibraryRecord>();
  let capped = false;

  let read = false; // a page came back: a later failure is a real one, not an older hub's
  const pull = async (extra: Record<string, unknown>) => {
    let offset = 0;
    while (offset <= MAX_OFFSET) {
      const page = await query({ ...base, ...extra, limit: PAGE, offset });
      read = true;
      for (const r of page) {
        const prev = byId.get(r.id);
        if (!prev || (r.updatedAt ?? "") >= (prev.updatedAt ?? "")) byId.set(r.id, r);
      }
      if (page.length < PAGE) return;
      if (offset === MAX_OFFSET) { capped = true; return; }
      offset += PAGE;
    }
  };

  try {
    await pull({ orderBy: "created_at", sort: "asc" });
  } catch (e) {
    // a hub that can't order by when a record was made (0.8) refuses the first page; the folder door's error
    // carries no status, so any failure there means: read it in the hub's own order
    if (read) throw e;
    byId.clear();
    capped = false;
    await pull({});
  }
  return { rows: [...byId.values()], capped };
}

// ── Practice texts (T-557, docs/design/SACRED-TEXTS.md) ──
// A text he practises, `Texts/<title>` (type practice-text): verses → lines → words, each word with its gloss and
// lemmas; line times in seconds into the verse's recording (or the text's). A place in it is `v.l.w`, 1-based.

export const TEXTS_FOLDER = "Texts/";
export const WORDS_FOLDER = "Words/";

export type TextWord = {
  form: string; text: string; gloss: string; lemma: string; lemmas: string[]; lemmaTranslit: string; lemmaGloss: string;
  root: string; grammar: string; parts: string[]; also: string[]; note: string;
};
export type TextLine = { text: string; translit: string; start: number | null; end: number | null; words: TextWord[] };
export type TextRecording = { path: string; by: string };
export type TextVerse = { ref: string; plain: string; book: { path: string; verse: string } | null; recording: TextRecording | null; lines: TextLine[] };
export type PracticeText = {
  id: string; path: string; title: string; language: string; script: string; dir: "ltr" | "rtl";
  tradition: string; passages: string[]; links: { label: string; url: string }[]; recording: TextRecording | null;
  verses: TextVerse[]; sit: { verse: string; since: string; days: number } | null; updatedAt: string | null;
};
export type TextPlace = { text: PracticeText; v: number; l: number; w: number };

export const LANGUAGE_NAMES: Record<string, string> = { sa: "Sanskrit", hi: "Hindi", awa: "Awadhi", he: "Hebrew", en: "English" };
export const languageName = (code: string) => LANGUAGE_NAMES[code.toLowerCase()] ?? (code ? code.charAt(0).toUpperCase() + code.slice(1) : "Other");
/** What the two ways of writing a line are called: its own script, and its transliteration. */
export function scriptNames(t: Pick<PracticeText, "script" | "language">): { native: string; translit: string } {
  const native = t.script === "deva" ? "Devanagari" : t.script === "hebr" ? "Hebrew" : t.script === "arab" ? "Arabic" : "Script";
  return { native, translit: t.language === "sa" ? "IAST" : "Transliteration" };
}

export const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.trim()) : []);
export const numOr = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
export const objOf = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {});
export const recordingOf = (v: unknown): TextRecording | null => {
  const o = objOf(v), path = str(o.path);
  return path ? { path, by: str(o.by) } : null;
};

export function isPracticeText(r: LibraryRecord): boolean {
  // a text sits right in Texts/; a reflection beneath it carries the practice-text tag too (the folder's opens tag)
  const p = stripMd(r.path);
  const top = p.startsWith(TEXTS_FOLDER) && p.slice(TEXTS_FOLDER.length).split("/").length === 1;
  return top && !hasRecordKind(r, "reflection") && (hasRecordKind(r, "practice-text") || Array.isArray(r.fields?.verses));
}

/** A practice text from its record, as much of it as is well formed (a line with no words still reads). */
export function readPracticeText(r: LibraryRecord): PracticeText | null {
  const f = r.fields ?? {};
  if (!Array.isArray(f.verses)) return null;
  const verses: TextVerse[] = [];
  for (const [i, rv] of (f.verses as unknown[]).entries()) {
    const v = objOf(rv);
    const lines: TextLine[] = [];
    for (const rl of Array.isArray(v.lines) ? v.lines : []) {
      const l = objOf(rl);
      const words: TextWord[] = [];
      for (const rw of Array.isArray(l.words) ? l.words : []) {
        const w = objOf(rw);
        // a word with only its text (written by hand) is known by it
        const form = str(w.form) || str(w.text) || str(w.deva), lemma = str(w.lemma) || form;
        if (!form) continue;
        const lemmas = strList(w.lemmas);
        words.push({
          form, text: str(w.text) || str(w.deva), gloss: str(w.gloss), lemma,
          lemmas: lemmas.length ? lemmas : [lemma], lemmaTranslit: str(w.lemma_translit), lemmaGloss: str(w.lemma_gloss),
          root: str(w.root), grammar: str(w.case), parts: strList(w.parts), also: strList(w.also), note: str(w.note),
        });
      }
      const text = str(l.text) || str(l.deva), translit = str(l.translit) || str(l.iast);
      if (!text && !translit) continue;
      const start = numOr(l.start), end = numOr(l.end);
      const timed = start !== null && end !== null && end > start;
      lines.push({ text, translit, start: timed ? start : null, end: timed ? end : null, words });
    }
    const b = objOf(v.book);
    verses.push({
      ref: str(v.ref) || String(i + 1), plain: str(v.plain), recording: recordingOf(v.recording), lines,
      book: str(b.path) ? { path: stripMd(str(b.path)), verse: b.verse === undefined || b.verse === null ? "" : String(b.verse) } : null,
    });
  }
  if (!verses.some((v) => v.lines.length)) return null;
  const language = str(f.language).toLowerCase() || "sa";
  const script = str(f.script).toLowerCase() || (language === "he" ? "hebr" : "deva");
  const sitVerse = str(f.sit_verse), since = str(f.sit_since).slice(0, 10);
  const days = typeof f.sit_days === "number" && f.sit_days > 0 ? Math.round(f.sit_days) : 1;
  const textRec = str(f.recording);
  return {
    id: r.id, path: stripMd(r.path), title: basenameOf(stripMd(r.path)), language, script,
    dir: str(f.dir) === "rtl" || script === "hebr" || script === "arab" ? "rtl" : "ltr",
    tradition: str(f.tradition), passages: strList(f.passages),
    links: (Array.isArray(f.links) ? f.links : []).map(objOf).filter((x) => /^https:\/\//.test(str(x.url))).map((x) => ({ label: str(x.label) || str(x.url), url: str(x.url) })),
    recording: textRec ? { path: textRec, by: str(f.recording_by) } : null,
    verses, sit: sitVerse ? { verse: sitVerse, since: /^\d{4}-\d{2}-\d{2}$/.test(since) ? since : "", days } : null,
    updatedAt: r.updatedAt ?? null,
  };
}

export const lemmaKey = (s: string) => s.normalize("NFC").trim().toLowerCase();
export const atOf = (v: number, l: number, w?: number) => `${v + 1}.${l + 1}${w === undefined ? "" : `.${w + 1}`}`;
/** A place written `v.l.w` (or `v.l`), 1-based: in this text, or null. */
export function placeAt(text: PracticeText, at: string): TextPlace | null {
  const m = /^(\d+)\.(\d+)(?:\.(\d+))?$/.exec(at.trim());
  if (!m) return null;
  const v = +m[1] - 1, l = +m[2] - 1, w = m[3] ? +m[3] - 1 : 0;
  const line = text.verses[v]?.lines[l];
  if (!line || (m[3] && !line.words[w])) return null;
  return { text, v, l, w };
}

/** Every line, in all his texts, holding a word with this lemma: one entry a line, in text order. */
export function occurrences(texts: readonly PracticeText[], lemma: string): TextPlace[] {
  const k = lemmaKey(lemma), out: TextPlace[] = [];
  for (const text of texts) text.verses.forEach((verse, v) => verse.lines.forEach((line, l) => {
    const w = line.words.findIndex((x) => x.lemmas.some((y) => lemmaKey(y) === k));
    if (w >= 0) out.push({ text, v, l, w });
  }));
  return out;
}

/** A line's tokens as written (punctuation such as । ॥ ׃ left out). */
export const lineTokens = (s: string) => s.split(/\s+/).filter((t) => /[\p{L}\p{N}]/u.test(t));
/** A word as sandhi leaves it, made comparable: no hyphens, its last sound loosened (haviḥ / havir, devaḥ / devo). */
export function looseKey(s: string): string {
  const k = s.normalize("NFC").toLowerCase().replace(/[-'’‘ʼ.,;:!?।॥]/g, "");
  return k.replace(/y$/, "i").replace(/o$/, "a").replace(/[ḥṁṃmr]$/, "");
}
/** Which word each token of the line is (null: none). A line whose tokens are its words one for one maps straight; one
 *  where sandhi or repeats differ (gurur brahmā gurur viṣṇuḥ: one guru, said three times) matches by sound, in order,
 *  and a repeat takes the word it repeats. */
export function alignTokens(tokens: readonly string[], words: readonly string[]): (number | null)[] {
  if (tokens.length === words.length) return tokens.map((_, i) => i);
  const tk = tokens.map(looseKey), wk = words.map(looseKey);
  const out: (number | null)[] = tokens.map(() => null);
  let t = 0;
  for (let w = 0; w < wk.length; w++) {
    for (let j = t; j < tk.length; j++) if (tk[j] && tk[j] === wk[w]) { out[j] = w; t = j + 1; break; }
  }
  tk.forEach((k, j) => { if (out[j] === null) { const w = wk.indexOf(k); if (w >= 0 && k) out[j] = w; } });
  return out;
}

export const DEVA_CONS_RE = "[\\u0915-\\u0939\\u0958-\\u095F\\u0978-\\u097F]";
export const FIRST_LETTER = new RegExp(`^(?:${DEVA_CONS_RE}\\u093C?\\u094D(?=${DEVA_CONS_RE}))*\\P{M}\\p{M}*`, "u");
/** A word's first letter as it is read: a whole Devanagari syllable's consonants (ब्र), a Hebrew letter with its points. */
export const firstLetter = (word: string) => FIRST_LETTER.exec(word.normalize("NFC"))?.[0] ?? word.slice(0, 1);
/** A line faded for chanting from memory: 0 as written, 1 each word's first letter, 2 nothing. */
export function fadeLine(line: string, level: number): string {
  if (level <= 0) return line;
  if (level >= 2) return "";
  return lineTokens(line).map((t) => `${firstLetter(t)}…`).join(" ");
}

/** The recording a verse's line times count in: the verse's own, else the whole text's. */
export const recordingFor = (text: PracticeText, v: number): TextRecording | null => text.verses[v]?.recording ?? text.recording;
/** Where a line sounds in its recording, or null when it has no times. */
export function lineSlice(text: PracticeText, v: number, l: number): { recording: TextRecording; start: number; end: number } | null {
  const line = text.verses[v]?.lines[l], rec = recordingFor(text, v);
  return line && rec && line.start !== null && line.end !== null ? { recording: rec, start: line.start, end: line.end } : null;
}
/** The line sounding at `t` seconds into one recording (whose lines are `lines`): its index, or null between lines. */
export function lineAt(lines: readonly { start: number | null; end: number | null }[], t: number): number | null {
  const i = lines.findIndex((x) => x.start !== null && x.end !== null && t >= x.start && t < x.end);
  return i < 0 ? null : i;
}
/** The recordings to play in order, each with the lines whose times count in it (`v.l`). */
export function chantPlan(text: PracticeText): { recording: TextRecording; lines: { at: string; start: number | null; end: number | null }[] }[] {
  const out: { recording: TextRecording; lines: { at: string; start: number | null; end: number | null }[] }[] = [];
  text.verses.forEach((verse, v) => {
    const rec = recordingFor(text, v);
    if (!rec) return;
    const last = out[out.length - 1];
    const lines = verse.lines.map((x, l) => ({ at: atOf(v, l), start: x.start, end: x.end }));
    if (last && last.recording.path === rec.path) last.lines.push(...lines);
    else out.push({ recording: rec, lines });
  });
  return out;
}

/** Days into sitting with a verse (1 on the first day), or null once its span is over. */
export function sitDay(sit: PracticeText["sit"], today: string): number | null {
  if (!sit || !sit.since) return null;
  const d = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${sit.since}T00:00:00Z`)) / 86400000) + 1;
  return d >= 1 && d <= sit.days ? d : null;
}
export const reflectionPath = (text: PracticeText, verseRef: string) => `${text.path}/Reflections/${cleanPathSegment(verseRef) || "verse"}`;

/** The Languages word a text word makes ("Learn this word"): its lemma, glossed, with where he met it. Sanskrit is
 *  written in IAST, as the text gives it; Languages shows it in Devanagari. */
export function textWordRecord(place: TextPlace): { path: string; fields: Record<string, string>; body: string; key: string } {
  const { text, v, l, w } = place;
  const word = text.verses[v].lines[l].words[w];
  const lang = languageName(text.language);
  const name = (text.language === "sa" ? word.lemma : word.lemma || word.text).normalize("NFC").replace(/[/\\[\]#|%^]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  const grammar = [word.grammar, word.root ? `root ${word.root}` : "", word.form !== word.lemma ? `met as ${word.form}: ${word.gloss}` : ""].filter(Boolean).join("; ");
  const fields: Record<string, string> = {
    language: lang.toLowerCase(), gloss: word.lemmaGloss || word.gloss, from: text.path, at: atOf(v, l, w), form: word.form,
  };
  const translit = text.language === "sa" ? word.lemma : word.lemmaTranslit;
  if (translit) fields.translit = translit;
  if (grammar) fields.grammar = grammar;
  return { path: `${WORDS_FOLDER}${lang}/${name}`, fields, body: "", key: knownWordKey(lang, name, translit) };
}
// Devanagari to IAST, as Languages writes it (applets/languages.tsx, the same tables; src/applet/sacredTexts.test.ts
// holds the two copies to the same answers): to know a word Languages has under its Devanagari name.
export const VIRAMA = "्";
export const ANUSVARA = "ं";
export const VISARGA = "ः";
export const CANDRABINDU = "ँ";
export const AVAGRAHA = "ऽ";
export const VOWELS: readonly [string, string, string][] = [
  ["ai", "ऐ", "ै"], ["au", "औ", "ौ"], ["ā", "आ", "ा"], ["ī", "ई", "ी"], ["ū", "ऊ", "ू"],
  ["ṝ", "ॠ", "ॄ"], ["ḹ", "ॡ", "ॣ"], ["ṛ", "ऋ", "ृ"], ["ḷ", "ऌ", "ॢ"],
  ["a", "अ", ""], ["i", "इ", "ि"], ["u", "उ", "ु"], ["e", "ए", "े"], ["o", "ओ", "ो"],
];
export const CONSONANTS: readonly [string, string][] = [
  ["kh", "ख"], ["gh", "घ"], ["ch", "छ"], ["jh", "झ"], ["ṭh", "ठ"], ["ḍh", "ढ"], ["th", "थ"], ["dh", "ध"], ["ph", "फ"], ["bh", "भ"],
  ["k", "क"], ["g", "ग"], ["ṅ", "ङ"], ["c", "च"], ["j", "ज"], ["ñ", "ञ"], ["ṭ", "ट"], ["ḍ", "ड"], ["ṇ", "ण"],
  ["t", "त"], ["d", "द"], ["n", "न"], ["p", "प"], ["b", "ब"], ["m", "म"],
  ["y", "य"], ["r", "र"], ["l", "ल"], ["v", "व"], ["ś", "श"], ["ṣ", "ष"], ["s", "स"], ["h", "ह"],
];
export const DEVA_INDEP = new Map<string, string>(VOWELS.map(([iast, indep]) => [indep, iast]));
export const DEVA_MATRA = new Map<string, string>(VOWELS.filter(([, , m]) => m !== "").map(([iast, , m]) => [m, iast]));
export const DEVA_CONS = new Map<string, string>(CONSONANTS.map(([iast, deva]) => [deva, iast]));

export function devanagariToIast(input: string): string {
  const s = input.normalize("NFC");
  let out = "", i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === "॥") { out += "||"; i += 1; continue; }
    if (ch === "।") { out += "|"; i += 1; continue; }
    if (ch === ANUSVARA) { out += "ṃ"; i += 1; continue; }
    if (ch === VISARGA) { out += "ḥ"; i += 1; continue; }
    if (ch === CANDRABINDU) { out += "m̐"; i += 1; continue; }
    if (ch === AVAGRAHA) { out += "'"; i += 1; continue; }
    const cons = DEVA_CONS.get(ch);
    if (cons !== undefined) {
      out += cons;
      const next = s[i + 1];
      if (next === VIRAMA) i += 2;
      else if (next !== undefined && DEVA_MATRA.has(next)) { out += DEVA_MATRA.get(next)!; i += 2; }
      else { out += "a"; i += 1; }
      continue;
    }
    const indep = DEVA_INDEP.get(ch);
    if (indep !== undefined) { out += indep; i += 1; continue; }
    out += ch; i += 1;
  }
  return out;
}

/** What makes a Languages word the same word for Library: its language, and its transliteration (else its name). */
export const knownWordKey = (language: string, name: string, translit: string | null | undefined) => {
  const lang = language.toLowerCase(), word = translit || (lang === "sanskrit" && /[ऀ-ॿ]/.test(name) ? devanagariToIast(name) : name);
  return `${lang}\n${lemmaKey(word).replace(/[ṃṁ]/g, "m")}`;
};
export function wordKeyOfRecord(r: LibraryRecord): string | null {
  const p = stripMd(r.path);
  if (!p.startsWith(WORDS_FOLDER)) return null;
  const parts = p.slice(WORDS_FOLDER.length).split("/");
  if (parts.length < 2) return null;
  return knownWordKey(str(r.fields?.language) || parts[0], parts[parts.length - 1], str(r.fields?.translit));
}
/** Every word of a text, once a lemma, at its first place: what "Learn every word" adds. */
export function textLemmaPlaces(text: PracticeText): TextPlace[] {
  const seen = new Set<string>(), out: TextPlace[] = [];
  text.verses.forEach((verse, v) => verse.lines.forEach((line, l) => line.words.forEach((word, w) => {
    const k = lemmaKey(word.lemma);
    if (!seen.has(k)) { seen.add(k); out.push({ text, v, l, w }); }
  })));
  return out;
}

/** The paragraph a verse starts, counted as the reader counts its blocks (a paragraph, a heading, a list item, each
 *  with words), for a chapter that numbers its verses ("24. …", "**24.** …", "(24) …"); null when none does. */
export function verseBlock(body: string, verse: string): number | null {
  const n = verse.trim().replace(/^.*[.:]/, "");
  if (!/^\d+$/.test(n)) return null;
  const starts = new RegExp(`^[\\s*_>#(\\[]*${n}(?![\\d])[\\s.:)\\]*_]`);
  let block = 0;
  for (const para of body.replace(/\r\n/g, "\n").split(/\n\s*\n/)) {
    const lines = para.split("\n");
    const items = lines.some((l) => /^\s*(?:[-*+]|\d+[.)])\s+/.test(l) || /^#{1,6}\s/.test(l)) ? lines : [para];
    for (const item of items) {
      const bare = item.replace(/!\[[^\]]*\]\([^)]*\)/g, "");
      const words = bare.replace(/^\s*(?:[-*+]|\d+[.)])\s+(?=\S)/, "").trim();
      if (!/[\p{L}\p{N}]/u.test(words)) continue;
      block++;
      // "24. …" is a list item to markdown, its number the marker: test the item as written as well as without it
      if (starts.test(words + " ") || starts.test(bare.trim() + " ")) return block;
    }
  }
  return null;
}

// ── end pure helpers ──
