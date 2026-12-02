// Library: Shelf, Book, Read, Quotes (T-476), Texts (T-557).
// Folder-scoped to Books/ (read, update), Quotes/ (read, create, update), Texts/ (read, create, update: sitting with a
// verse, reflections) and Words/ (read, create: Languages words from a text).
// Record types (from the Library pack):
//   book     Books/<Title>                author, translator, language, kind, status, rating, finished, source, rights, at
//   chapter  Books/<Title>/<NN Chapter>   book, part, order, words
//   summary  Books/<Title>/Summaries/...  of, sources, by, made
//   quote    Quotes/<Book>/<stamp slug>   from, book, block, before, after, by, used_in
//   job      Jobs/Library/<date> <name>    do, kind, status, upload, by, result, note (docs/design/UPLOADS.md)
//   practice-text  Texts/<Title>          language, script, dir, verses (lines, words), recording, sit_* (SACRED-TEXTS.md)
//   reflection     Texts/<Title>/Reflections/<verse>   of, verse; the body is his
//
// Add a book: the person picks an epub or a PDF in the app's own picker; the app carries it onto a `job` record in
// pieces (the applet never holds the bytes), and an AI watching the vault (the book importer, Uni) takes the job and
// makes the book. "Being added" shows each job until its book is made.
// Scrolling everywhere (no page-turning). Quotes are marked directly in the reading view and round-trip via
// block + before/after context locators. Where you stopped (`book.fields.at`) is written to the book when you leave.
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  app, Button, Card, Drawer, Empty, Fields, Linked, List, Loading, Note, onBack, onOpen, onShown, Page, Problem,
  ready, Search, still as kitStill, Tabs, toast, useSaved, vault, when, Write,
} from "parachute";
import type { PickedFile } from "parachute";

const isStill = kitStill ?? (() => typeof document !== "undefined" && getComputedStyle(document.documentElement).getPropertyValue("--t-state").trim() === "0ms");

// ── pure helpers (tested in src/applet/libraryApplet.test.ts) ──

type LibraryRecord = {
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

type BookFields = {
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

type QuoteLocator = {
  quote: string;
  block: number;
  before: string;
  after: string;
};

type BlockSelection = {
  startBlock: number;
  startOffset: number;
  endBlock: number;
  endOffset: number;
};

type LocatedQuote = BlockSelection & {
  flatStart: number;
  flatEnd: number;
  score: number;
};

type ParsedQuote = {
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

type ChapterGroup = {
  part: LibraryRecord | null;
  title: string;
  chapters: LibraryRecord[];
};

type BookBundle = {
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

type OrganizedLibrary = {
  books: BookBundle[];
  bookByKey: Map<string, BookBundle>;
  chapterByKey: Map<string, { chapter: LibraryRecord; book: BookBundle }>;
  summaryByKey: Map<string, { summary: LibraryRecord; book: BookBundle; chapter: LibraryRecord | null }>;
  quoteByKey: Map<string, ParsedQuote>;
  quotes: ParsedQuote[];
};

type JobUpload = { name: string; size: number; parts: unknown[] };
type Sending = { name: string; sent: number; size: number };

/** A job's file, as its `upload` field says. */
function jobUpload(job: LibraryRecord): JobUpload | null {
  const u = job.fields?.upload as Record<string, unknown> | undefined;
  return u && typeof u.name === "string" && typeof u.size === "number" && Array.isArray(u.parts) ? { name: u.name, size: u.size, parts: u.parts } : null;
}

/** Megabytes, as a person reads them. */
function mb(n: number): string {
  const m = n / 1_000_000;
  return m < 10 ? m.toFixed(1).replace(/\.0$/, "") : String(Math.round(m));
}

/** Where a job stands, in a line. `sending`: the upload going now on this screen. */
function jobLine(job: LibraryRecord, sending: Sending | undefined): string {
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
function jobPath(name: string, now: Date, n = 1): string {
  // its ending in words ("Walden (epub)"): an epub and a PDF of one book, added in one minute, are two jobs
  const named = cleanPathSegment(name.replace(/\.([a-z0-9]{1,5})$/i, " ($1)"), 80) || "book";
  return `${JOBS_FOLDER}${when.stamp(now)} ${named}${n > 1 ? ` ${n}` : ""}`;
}

type HighlightSlice = {
  start: number;
  end: number;
  quoteIds: string[];
};

const BOOKS_FOLDER = "Books/";
const QUOTES_FOLDER = "Quotes/";
const JOBS_FOLDER = "Jobs/Library/";
const BOOK_FILES = ".epub,.pdf,application/epub+zip,application/pdf";
/** What the job asks, in words any AI reads. */
const JOB_DO = "Add this book to the library: a book record in Books/ with its chapters and pictures, as the Library pack's types.";
const BOOK_STATUSES = ["want to read", "reading", "read"] as const;
const BOOK_KINDS = ["book", "scripture", "cookbook", "method"] as const;
const CONTEXT_LEN = 48;

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const num = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v.trim());
    if (Number.isFinite(n)) return n;
  }
  return null;
};

function stripMd(path: string): string {
  return path.replace(/\.md$/i, "").trim();
}

function normalizeRef(raw: unknown): string {
  if (typeof raw !== "string") return "";
  let s = raw.trim();
  const wiki = /^\[\[([^\]|]+)(?:\|[^\]]*)?\]\]$/.exec(s);
  if (wiki) s = wiki[1].trim();
  return stripMd(s);
}

function hasRecordKind(rec: Pick<LibraryRecord, "tags" | "types">, kind: string): boolean {
  const low = kind.toLowerCase();
  const all = [...(rec.types ?? []), ...(rec.tags ?? [])];
  return all.some((t) => {
    const s = String(t).toLowerCase();
    return s === low || s.startsWith(`${low}/`);
  });
}

function basenameOf(path: string): string {
  const clean = stripMd(path);
  const parts = clean.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? clean;
}

function bookTitleOf(path: string): string {
  const clean = stripMd(path).replace(/^Books\//, "");
  return clean.split("/")[0]?.trim() || clean;
}

function chapterDisplayTitle(rec: Pick<LibraryRecord, "path" | "fields">): string {
  const explicit = str(rec.fields?.title);
  if (explicit) return explicit;
  const base = basenameOf(rec.path);
  return base.replace(/^\d{1,3}[\s._-]+/, "").trim() || base;
}

/** A chapter found again by its title in its book (`title:` + the book's path + `/` + the title, lowercased): a better
 *  import may number a chapter anew, and a reading place, a quote or a link holding its old path still finds it. */
function titleKey(ref: string): string {
  const clean = stripMd(ref);
  const cut = clean.lastIndexOf("/");
  return cut < 0 ? "" : `title:${clean.slice(0, cut)}/${chapterDisplayTitle({ path: clean })}`.toLowerCase();
}

/** The chapter a path (or id) names: as written, in any case, or by its title in its book when renumbered. */
function chapterFor<T>(byKey: Map<string, T>, ref: string): T | undefined {
  if (!ref) return undefined;
  const clean = stripMd(ref);
  return byKey.get(ref) ?? byKey.get(clean) ?? byKey.get(clean.toLowerCase()) ?? (titleKey(clean) ? byKey.get(titleKey(clean)) : undefined);
}

/** A label as plain words on one line: a book's Contents put a line break (`\` + newline) and italics inside them. */
function plainLabel(s: string): string {
  return s.replace(/\s*\\\n\s*/g, " – ").replace(/(?<!\\)\*+/g, "").replace(/\s+/g, " ").trim();
}

/** A chapter's text as the reader draws it: each `[[link|label]]` one line of plain words, a link that leads nowhere in
 *  the library its words alone (never a link that can only fail), and a heading's emphasis gone (`## *Contents*`).
 *  Fenced code stays as written. Block count is unchanged, so a reading place and quotes keep their paragraphs. */
function readingBody(body: string, leads: (target: string) => boolean): string {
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

function cleanPathSegment(raw: string, maxLen = 64): string {
  return raw
    .replace(/[\\/:*?"<>|#[\]\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen)
    .replace(/[. ]+$/, "")
    .trim();
}

function readBookFields(fields?: Record<string, unknown>): BookFields {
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
function extractCoverPath(body?: string, fields?: Record<string, unknown>): string {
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
function formatReadingAt(chapterPath: string, block = 1): string {
  const clean = stripMd(chapterPath);
  if (!clean) return "";
  const b = Number.isFinite(block) && block >= 1 ? Math.floor(block) : 1;
  return `${clean}#p${b}`;
}

/** Parse reading position (`book.fields.at`) accepting `<path>#p<n>`, `<path>#<n>`, or `<path>`. */
function parseReadingAt(raw: unknown): { chapterRef: string; block: number } | null {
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
function formatQuoteBody(quoteText: string, note = ""): string {
  const cleanQuote = quoteText.replace(/\r\n/g, "\n").trim();
  const quoted = cleanQuote
    .split("\n")
    .map((line) => (line.length ? `> ${line}` : ">"))
    .join("\n");
  const cleanNote = note.replace(/\r\n/g, "\n").trim();
  return cleanNote ? `${quoted}\n\n${cleanNote}\n` : `${quoted}\n`;
}

/** Parse a quote record body back into `{ text, note }` (round-trips `formatQuoteBody`). */
function parseQuoteBody(body?: string): { text: string; note: string } {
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
function makeQuotePath(bookTitle: string, quoteText: string, stamp: string): string {
  const folder = cleanPathSegment(bookTitle, 48) || "Book";
  const words = quoteText.replace(/\s+/g, " ").trim().split(" ").slice(0, 7).join(" ");
  const slug = cleanPathSegment(words, 42) || "Quote";
  const timePart = cleanPathSegment(stamp.replace(/\//g, "-"), 24) || "quote";
  return `${QUOTES_FOLDER}${folder}/${timePart} ${slug}`;
}

/** First non-heading preview line from markdown (for chapter summary previews in Book contents). */
function markdownPreview(body?: string, maxLen = 140): string {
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

type FlatDocument = {
  raw: string;
  spans: { block: number; start: number; end: number }[];
};

function flattenBlocks(blocks: readonly string[]): FlatDocument {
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

function blockOffsetToFlat(doc: FlatDocument, block: number, offset: number): number {
  const idx = Math.max(0, Math.min(doc.spans.length - 1, block - 1));
  const sp = doc.spans[idx];
  if (!sp) return 0;
  return sp.start + Math.max(0, Math.min(sp.end - sp.start, offset));
}

function flatOffsetToBlock(doc: FlatDocument, flatOffset: number, isEnd: boolean): { block: number; offset: number } {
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
function normalizeWithMap(raw: string, foldPunct = false): { norm: string; toRaw: number[] } {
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

function normalizePhrase(s: string, foldPunct = false): string {
  return normalizeWithMap(s, foldPunct).norm;
}

/** Create a locator (`quote`, `block`, `before`, `after`) from a block-range selection. */
function createQuoteLocator(blocks: readonly string[], sel: BlockSelection): QuoteLocator | null {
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
function suffixMatchScore(hay: string, needle: string): number {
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
function prefixMatchScore(hay: string, needle: string): number {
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
function locateQuote(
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
function buildHighlightRanges(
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

function parseQuoteRecord(rec: LibraryRecord): ParsedQuote {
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

function compareChapters(a: LibraryRecord, b: LibraryRecord): number {
  const oa = num(a.fields?.order);
  const ob = num(b.fields?.order);
  if (oa !== null && ob !== null && oa !== ob) return oa - ob;
  if (oa !== null && ob === null) return -1;
  if (oa === null && ob !== null) return 1;
  return stripMd(a.path).localeCompare(stripMd(b.path), undefined, { numeric: true, sensitivity: "base" });
}

/** Classify books, chapters (grouped by parts in reading order), summaries, and quotes across Books/ and Quotes/. */
function organizeLibrary(records: readonly LibraryRecord[]): OrganizedLibrary {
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
async function readFolder(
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

const TEXTS_FOLDER = "Texts/";
const WORDS_FOLDER = "Words/";

type TextWord = {
  form: string; text: string; gloss: string; lemma: string; lemmas: string[]; lemmaTranslit: string; lemmaGloss: string;
  root: string; grammar: string; parts: string[]; also: string[]; note: string;
};
type TextLine = { text: string; translit: string; start: number | null; end: number | null; words: TextWord[] };
type TextRecording = { path: string; by: string };
type TextVerse = { ref: string; plain: string; book: { path: string; verse: string } | null; recording: TextRecording | null; lines: TextLine[] };
type PracticeText = {
  id: string; path: string; title: string; language: string; script: string; dir: "ltr" | "rtl";
  tradition: string; passages: string[]; links: { label: string; url: string }[]; recording: TextRecording | null;
  verses: TextVerse[]; sit: { verse: string; since: string; days: number } | null; updatedAt: string | null;
};
type TextPlace = { text: PracticeText; v: number; l: number; w: number };

const LANGUAGE_NAMES: Record<string, string> = { sa: "Sanskrit", hi: "Hindi", awa: "Awadhi", he: "Hebrew", en: "English" };
const languageName = (code: string) => LANGUAGE_NAMES[code.toLowerCase()] ?? (code ? code.charAt(0).toUpperCase() + code.slice(1) : "Other");
/** What the two ways of writing a line are called: its own script, and its transliteration. */
function scriptNames(t: Pick<PracticeText, "script" | "language">): { native: string; translit: string } {
  const native = t.script === "deva" ? "Devanagari" : t.script === "hebr" ? "Hebrew" : t.script === "arab" ? "Arabic" : "Script";
  return { native, translit: t.language === "sa" ? "IAST" : "Transliteration" };
}

const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.trim()) : []);
const numOr = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
const objOf = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {});
const recordingOf = (v: unknown): TextRecording | null => {
  const o = objOf(v), path = str(o.path);
  return path ? { path, by: str(o.by) } : null;
};

function isPracticeText(r: LibraryRecord): boolean {
  // a text sits right in Texts/; a reflection beneath it carries the practice-text tag too (the folder's opens tag)
  const p = stripMd(r.path);
  const top = p.startsWith(TEXTS_FOLDER) && p.slice(TEXTS_FOLDER.length).split("/").length === 1;
  return top && !hasRecordKind(r, "reflection") && (hasRecordKind(r, "practice-text") || Array.isArray(r.fields?.verses));
}

/** A practice text from its record, as much of it as is well formed (a line with no words still reads). */
function readPracticeText(r: LibraryRecord): PracticeText | null {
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

const lemmaKey = (s: string) => s.normalize("NFC").trim().toLowerCase();
const atOf = (v: number, l: number, w?: number) => `${v + 1}.${l + 1}${w === undefined ? "" : `.${w + 1}`}`;
/** A place written `v.l.w` (or `v.l`), 1-based: in this text, or null. */
function placeAt(text: PracticeText, at: string): TextPlace | null {
  const m = /^(\d+)\.(\d+)(?:\.(\d+))?$/.exec(at.trim());
  if (!m) return null;
  const v = +m[1] - 1, l = +m[2] - 1, w = m[3] ? +m[3] - 1 : 0;
  const line = text.verses[v]?.lines[l];
  if (!line || (m[3] && !line.words[w])) return null;
  return { text, v, l, w };
}

/** Every line, in all his texts, holding a word with this lemma: one entry a line, in text order. */
function occurrences(texts: readonly PracticeText[], lemma: string): TextPlace[] {
  const k = lemmaKey(lemma), out: TextPlace[] = [];
  for (const text of texts) text.verses.forEach((verse, v) => verse.lines.forEach((line, l) => {
    const w = line.words.findIndex((x) => x.lemmas.some((y) => lemmaKey(y) === k));
    if (w >= 0) out.push({ text, v, l, w });
  }));
  return out;
}

/** A line's tokens as written (punctuation such as । ॥ ׃ left out). */
const lineTokens = (s: string) => s.split(/\s+/).filter((t) => /[\p{L}\p{N}]/u.test(t));
/** A word as sandhi leaves it, made comparable: no hyphens, its last sound loosened (haviḥ / havir, devaḥ / devo). */
function looseKey(s: string): string {
  const k = s.normalize("NFC").toLowerCase().replace(/[-'’‘ʼ.,;:!?।॥]/g, "");
  return k.replace(/y$/, "i").replace(/o$/, "a").replace(/[ḥṁṃmr]$/, "");
}
/** Which word each token of the line is (null: none). A line whose tokens are its words one for one maps straight; one
 *  where sandhi or repeats differ (gurur brahmā gurur viṣṇuḥ: one guru, said three times) matches by sound, in order,
 *  and a repeat takes the word it repeats. */
function alignTokens(tokens: readonly string[], words: readonly string[]): (number | null)[] {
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

const DEVA_CONS_RE = "[\\u0915-\\u0939\\u0958-\\u095F\\u0978-\\u097F]";
const FIRST_LETTER = new RegExp(`^(?:${DEVA_CONS_RE}\\u093C?\\u094D(?=${DEVA_CONS_RE}))*\\P{M}\\p{M}*`, "u");
/** A word's first letter as it is read: a whole Devanagari syllable's consonants (ब्र), a Hebrew letter with its points. */
const firstLetter = (word: string) => FIRST_LETTER.exec(word.normalize("NFC"))?.[0] ?? word.slice(0, 1);
/** A line faded for chanting from memory: 0 as written, 1 each word's first letter, 2 nothing. */
function fadeLine(line: string, level: number): string {
  if (level <= 0) return line;
  if (level >= 2) return "";
  return lineTokens(line).map((t) => `${firstLetter(t)}…`).join(" ");
}

/** The recording a verse's line times count in: the verse's own, else the whole text's. */
const recordingFor = (text: PracticeText, v: number): TextRecording | null => text.verses[v]?.recording ?? text.recording;
/** Where a line sounds in its recording, or null when it has no times. */
function lineSlice(text: PracticeText, v: number, l: number): { recording: TextRecording; start: number; end: number } | null {
  const line = text.verses[v]?.lines[l], rec = recordingFor(text, v);
  return line && rec && line.start !== null && line.end !== null ? { recording: rec, start: line.start, end: line.end } : null;
}
/** The line sounding at `t` seconds into one recording (whose lines are `lines`): its index, or null between lines. */
function lineAt(lines: readonly { start: number | null; end: number | null }[], t: number): number | null {
  const i = lines.findIndex((x) => x.start !== null && x.end !== null && t >= x.start && t < x.end);
  return i < 0 ? null : i;
}
/** The recordings to play in order, each with the lines whose times count in it (`v.l`). */
function chantPlan(text: PracticeText): { recording: TextRecording; lines: { at: string; start: number | null; end: number | null }[] }[] {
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
function sitDay(sit: PracticeText["sit"], today: string): number | null {
  if (!sit || !sit.since) return null;
  const d = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${sit.since}T00:00:00Z`)) / 86400000) + 1;
  return d >= 1 && d <= sit.days ? d : null;
}
const reflectionPath = (text: PracticeText, verseRef: string) => `${text.path}/Reflections/${cleanPathSegment(verseRef) || "verse"}`;

/** The Languages word a text word makes ("Learn this word"): its lemma, glossed, with where he met it. Sanskrit is
 *  written in IAST, as the text gives it; Languages shows it in Devanagari. */
function textWordRecord(place: TextPlace): { path: string; fields: Record<string, string>; body: string; key: string } {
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
const VIRAMA = "्";
const ANUSVARA = "ं";
const VISARGA = "ः";
const CANDRABINDU = "ँ";
const AVAGRAHA = "ऽ";
const VOWELS: readonly [string, string, string][] = [
  ["ai", "ऐ", "ै"], ["au", "औ", "ौ"], ["ā", "आ", "ा"], ["ī", "ई", "ी"], ["ū", "ऊ", "ू"],
  ["ṝ", "ॠ", "ॄ"], ["ḹ", "ॡ", "ॣ"], ["ṛ", "ऋ", "ृ"], ["ḷ", "ऌ", "ॢ"],
  ["a", "अ", ""], ["i", "इ", "ि"], ["u", "उ", "ु"], ["e", "ए", "े"], ["o", "ओ", "ो"],
];
const CONSONANTS: readonly [string, string][] = [
  ["kh", "ख"], ["gh", "घ"], ["ch", "छ"], ["jh", "झ"], ["ṭh", "ठ"], ["ḍh", "ढ"], ["th", "थ"], ["dh", "ध"], ["ph", "फ"], ["bh", "भ"],
  ["k", "क"], ["g", "ग"], ["ṅ", "ङ"], ["c", "च"], ["j", "ज"], ["ñ", "ञ"], ["ṭ", "ट"], ["ḍ", "ड"], ["ṇ", "ण"],
  ["t", "त"], ["d", "द"], ["n", "न"], ["p", "प"], ["b", "ब"], ["m", "म"],
  ["y", "य"], ["r", "र"], ["l", "ल"], ["v", "व"], ["ś", "श"], ["ṣ", "ष"], ["s", "स"], ["h", "ह"],
];
const DEVA_INDEP = new Map<string, string>(VOWELS.map(([iast, indep]) => [indep, iast]));
const DEVA_MATRA = new Map<string, string>(VOWELS.filter(([, , m]) => m !== "").map(([iast, , m]) => [m, iast]));
const DEVA_CONS = new Map<string, string>(CONSONANTS.map(([iast, deva]) => [deva, iast]));

function devanagariToIast(input: string): string {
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
const knownWordKey = (language: string, name: string, translit: string | null | undefined) => {
  const lang = language.toLowerCase(), word = translit || (lang === "sanskrit" && /[ऀ-ॿ]/.test(name) ? devanagariToIast(name) : name);
  return `${lang}\n${lemmaKey(word).replace(/[ṃṁ]/g, "m")}`;
};
function wordKeyOfRecord(r: LibraryRecord): string | null {
  const p = stripMd(r.path);
  if (!p.startsWith(WORDS_FOLDER)) return null;
  const parts = p.slice(WORDS_FOLDER.length).split("/");
  if (parts.length < 2) return null;
  return knownWordKey(str(r.fields?.language) || parts[0], parts[parts.length - 1], str(r.fields?.translit));
}
/** Every word of a text, once a lemma, at its first place: what "Learn every word" adds. */
function textLemmaPlaces(text: PracticeText): TextPlace[] {
  const seen = new Set<string>(), out: TextPlace[] = [];
  text.verses.forEach((verse, v) => verse.lines.forEach((line, l) => line.words.forEach((word, w) => {
    const k = lemmaKey(word.lemma);
    if (!seen.has(k)) { seen.add(k); out.push({ text, v, l, w }); }
  })));
  return out;
}

/** The paragraph a verse starts, counted as the reader counts its blocks (a paragraph, a heading, a list item, each
 *  with words), for a chapter that numbers its verses ("24. …", "**24.** …", "(24) …"); null when none does. */
function verseBlock(body: string, verse: string): number | null {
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

// ── DOM block collection, selection capture, and mark rendering ──

type DomBlock = {
  el: HTMLElement;
  block: number;
  text: string;
  nodes: { node: Text; start: number; end: number }[];
};

const BLOCK_SELECTOR = "p, h1, h2, h3, h4, h5, h6, li, pre, blockquote, dd, dt, td, th, figcaption";

function isFootnoteMarker(node: Node): boolean {
  let cur: Node | null = node.nodeType === Node.ELEMENT_NODE ? node : node.parentNode;
  while (cur && cur.nodeType === Node.ELEMENT_NODE) {
    const el = cur as HTMLElement;
    if (el.tagName === "SUP") {
      if (el.classList.contains("footnote-ref") || el.querySelector('a[href^="#user-content-fn"], a[href^="#fn"]')) return true;
    }
    if (el.tagName === "SCRIPT" || el.tagName === "STYLE") return true;
    cur = el.parentNode;
  }
  return false;
}

function clearMarks(root: HTMLElement) {
  const marks = Array.from(root.querySelectorAll("mark.lib-mark"));
  const parents = new Set<Node>();
  for (const m of marks) {
    const p = m.parentNode;
    if (!p) continue;
    parents.add(p);
    while (m.firstChild) p.insertBefore(m.firstChild, m);
    p.removeChild(m);
  }
  for (const p of parents) p.normalize();
}

function collectReadableBlocks(root: HTMLElement): DomBlock[] {
  const noteEl = root.querySelector<HTMLElement>(".pa-note") ?? root;
  const candidates = Array.from(noteEl.querySelectorAll<HTMLElement>(BLOCK_SELECTOR))
    .filter((el) => !el.closest("section.footnotes, [data-footnotes]"));

  // each block holds its own words: a list item with a list inside keeps "Rule one", its sub-items are blocks of their own
  const blocks: DomBlock[] = [];
  for (const el of candidates) {
    // a block inside this one is skipped whole: its words are its own block
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => n.nodeType === Node.ELEMENT_NODE
        ? ((n as Element).matches(BLOCK_SELECTOR) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP)
        : NodeFilter.FILTER_ACCEPT,
    });
    const nodes: { node: Text; start: number; end: number }[] = [];
    let text = "";
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const t = n as Text;
      if (!t.nodeValue || isFootnoteMarker(t)) continue;
      const start = text.length;
      text += t.nodeValue;
      nodes.push({ node: t, start, end: text.length });
    }
    if (!text.trim()) continue;
    const blockNum = blocks.length + 1;
    el.dataset.libBlock = String(blockNum);
    blocks.push({ el, block: blockNum, text, nodes });
  }
  return blocks;
}

function locatorFromSelection(root: HTMLElement, sel: Selection | null): QuoteLocator | null {
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return null;
  const blocks = collectReadableBlocks(root);
  if (!blocks.length) return null;

  let startBlock = 0, startOffset = 0, endBlock = 0, endOffset = 0;
  let foundStart = false;

  for (const blk of blocks) {
    for (const seg of blk.nodes) {
      const len = seg.node.nodeValue?.length ?? 0;
      if (!len) continue;
      let cmpStart = 0;
      let cmpEnd = 0;
      try {
        cmpStart = range.comparePoint(seg.node, 0);
        cmpEnd = range.comparePoint(seg.node, len);
      } catch {
        continue;
      }
      // Entire node before range (both -1) or after range (both 1)
      if (cmpEnd < 0 || cmpStart > 0) continue;

      const localStart = seg.node === range.startContainer ? Math.max(0, Math.min(len, range.startOffset)) : (cmpStart < 0 ? 0 : 0);
      const localEnd = seg.node === range.endContainer ? Math.max(0, Math.min(len, range.endOffset)) : (cmpEnd > 0 ? len : len);
      if (localEnd <= localStart) continue;

      if (!foundStart) {
        startBlock = blk.block;
        startOffset = seg.start + localStart;
        foundStart = true;
      }
      endBlock = blk.block;
      endOffset = seg.start + localEnd;
    }
  }
  if (!foundStart) return null;
  return createQuoteLocator(blocks.map((b) => b.text), { startBlock, startOffset, endBlock, endOffset });
}

function applyMarks(
  root: HTMLElement,
  quotes: readonly ParsedQuote[],
  focusQuoteId: string | null,
): { focusedMark: HTMLElement | null; blocksCount: number } {
  clearMarks(root);
  const blocks = collectReadableBlocks(root);
  if (!blocks.length) return { focusedMark: null, blocksCount: 0 };

  const { byBlock } = buildHighlightRanges(
    blocks.map((b) => b.text),
    quotes.map((q) => ({ id: q.record.id, text: q.text, block: q.block, before: q.before, after: q.after })),
  );

  let focusedMark: HTMLElement | null = null;
  for (const blk of blocks) {
    const slices = byBlock.get(blk.block);
    if (!slices?.length) continue;
    for (const seg of blk.nodes) {
      const overlapping = slices
        .map((s) => ({ start: Math.max(seg.start, s.start) - seg.start, end: Math.min(seg.end, s.end) - seg.start, ids: s.quoteIds }))
        .filter((s) => s.end > s.start)
        .sort((a, b) => b.start - a.start); // reverse order preserves earlier text-node offsets
      if (!overlapping.length) continue;

      const targetNode = seg.node;
      for (const slice of overlapping) {
        if (slice.end < (targetNode.nodeValue?.length ?? 0)) targetNode.splitText(slice.end);
        const markedText = slice.start > 0 ? targetNode.splitText(slice.start) : targetNode;
        const mark = document.createElement("mark");
        const isFocus = focusQuoteId !== null && slice.ids.includes(focusQuoteId);
        mark.className = isFocus ? "lib-mark lib-mark-focus" : "lib-mark";
        mark.dataset.quoteId = isFocus ? focusQuoteId : slice.ids[0];
        mark.dataset.quoteIds = slice.ids.join(",");
        mark.tabIndex = 0;
        mark.setAttribute("role", "button");
        mark.setAttribute("aria-label", "View marked quote");
        markedText.parentNode?.insertBefore(mark, markedText);
        mark.appendChild(markedText);
        if (isFocus && !focusedMark) focusedMark = mark;
      }
    }
  }
  return { focusedMark, blocksCount: blocks.length };
}

// ── UI subcomponents ──

function BookCover({ title, author, url, size = "shelf", want }: {
  title: string; author: string; url?: string; size?: "shelf" | "hero"; want?: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const wantRef = useRef(want);
  wantRef.current = want;
  const wants = !!want;
  useEffect(() => {
    if (url || !wants || !ref.current) return;
    const ask = () => wantRef.current?.();
    if (typeof IntersectionObserver !== "function") { ask(); return; }
    const seen = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { seen.disconnect(); ask(); }
    }, { rootMargin: "200px" });
    seen.observe(ref.current);
    return () => seen.disconnect();
  }, [url, wants]);

  const w = size === "hero" ? 136 : 180;
  const h = size === "hero" ? 204 : 270;
  if (url) {
    return (
      <div className={size === "hero" ? "lib-cover lib-cover-hero" : "lib-cover"}>
        <img src={url} alt={`${title} cover`} width={w} height={h} className="lib-cover-img" />
      </div>
    );
  }
  return (
    <div ref={ref} className={size === "hero" ? "lib-cover lib-cover-hero lib-cover-text" : "lib-cover lib-cover-text"} aria-hidden="true">
      <span className="lib-cover-ornament">❧</span>
      <span className="lib-cover-title">{title}</span>
      {author && <span className="lib-cover-author">{author}</span>}
    </div>
  );
}

/** Memoized chapter prose container: keeps <Note> and its DOM <mark>s untouched while typing in drawers. */
const ChapterProse = memo(function ChapterProse({
  chapter,
  quotes,
  focusQuoteId,
  targetBlock,
  onLink,
  linkLeads,
  onOpenQuote,
  onSelection,
  onActiveBlock,
}: {
  chapter: LibraryRecord;
  quotes: readonly ParsedQuote[];
  focusQuoteId: string | null;
  targetBlock: number | null;
  onLink: (target: string) => void;
  /** Whether a wikilink leads somewhere in the library; one that doesn't is drawn as its words */
  linkLeads: (target: string) => boolean;
  onOpenQuote: (quoteId: string) => void;
  onSelection: (loc: QuoteLocator | null) => void;
  onActiveBlock: (block: number) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const onSelRef = useRef(onSelection);
  onSelRef.current = onSelection;
  const onBlockRef = useRef(onActiveBlock);
  onBlockRef.current = onActiveBlock;
  const scrolledKey = useRef("");
  // a new body is a new Note (never redrawn under the marks); the marks effect runs on the same change
  // the text as drawn: links one line of plain words, a link to nowhere its words (the same blocks as the body)
  const shown = useMemo(() => readingBody(chapter.body ?? "", linkLeads), [chapter.body, linkLeads]);
  const bodyKey = useMemo(() => {
    const b = shown;
    let h = 5381;
    for (let i = 0; i < b.length; i++) h = ((h * 33) ^ b.charCodeAt(i)) >>> 0;
    return `${chapter.id}|${b.length}|${h}`;
  }, [chapter.id, shown]);

  const quotesSig = useMemo(
    () => quotes.map((q) => `${q.record.id}:${q.text}:${q.block ?? ""}:${q.before}:${q.after}`).join("\n"),
    [quotes],
  );

  // Mark quotes in the rendered <Note> DOM and scroll to focused quote or saved paragraph
  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;
    let raf = 0;
    const run = () => {
      if (!containerRef.current) return;
      const { focusedMark } = applyMarks(containerRef.current, quotes, focusQuoteId);
      const key = `${chapter.id}|${focusQuoteId ?? ""}|${targetBlock ?? ""}`;
      if (scrolledKey.current !== key) {
        if (focusedMark) {
          scrolledKey.current = key;
          focusedMark.scrollIntoView({ behavior: isStill() ? "auto" : "smooth", block: "center" });
        } else if (targetBlock && targetBlock > 1) {
          const blkEl = containerRef.current.querySelector<HTMLElement>(`[data-lib-block="${targetBlock}"]`);
          if (blkEl) {
            scrolledKey.current = key;
            blkEl.scrollIntoView({ behavior: isStill() ? "auto" : "smooth", block: "start" });
          }
        } else {
          scrolledKey.current = key;
        }
      }
    };
    raf = requestAnimationFrame(run);
    return () => {
      cancelAnimationFrame(raf);
      if (containerRef.current) clearMarks(containerRef.current);
    };
  }, [chapter.id, shown, quotesSig, focusQuoteId, targetBlock]); // eslint-disable-line react-hooks/exhaustive-deps

  // Track user text selection cleanly via rAF so selection feels instant
  useEffect(() => {
    let raf = 0;
    const check = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const root = containerRef.current;
        if (!root) return;
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed) {
          onSelRef.current(null);
          return;
        }
        if (!root.contains(sel.anchorNode) && !root.contains(sel.focusNode)) return;
        onSelRef.current(locatorFromSelection(root, sel));
      });
    };
    document.addEventListener("selectionchange", check);
    document.addEventListener("mouseup", check);
    document.addEventListener("touchend", check);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("selectionchange", check);
      document.removeEventListener("mouseup", check);
      document.removeEventListener("touchend", check);
    };
  }, []);

  // Track which paragraph is near the top of the viewport as the reader scrolls (zero React renders)
  useEffect(() => {
    let raf = 0;
    const measure = () => {
      raf = 0;
      const root = containerRef.current;
      if (!root) return;
      const els = Array.from(root.querySelectorAll<HTMLElement>("[data-lib-block]"));
      if (!els.length) return;
      let current = 1;
      for (const el of els) {
        const rect = el.getBoundingClientRect();
        if (rect.bottom > 72) {
          current = Number(el.dataset.libBlock) || 1;
          break;
        }
        current = Number(el.dataset.libBlock) || current;
      }
      onBlockRef.current(current);
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(measure); };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScroll);
    };
  }, [chapter.id]);

  const handleMarkClick = (target: EventTarget | null) => {
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) return;
    const mark = (target as HTMLElement | null)?.closest?.("mark.lib-mark") as HTMLElement | null;
    if (mark?.dataset.quoteId) onOpenQuote(mark.dataset.quoteId);
  };

  return (
    <div
      ref={containerRef}
      className="lib-reader"
      onClick={(e) => handleMarkClick(e.target)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          const mark = (e.target as HTMLElement | null)?.closest?.("mark.lib-mark") as HTMLElement | null;
          if (mark?.dataset.quoteId) {
            e.preventDefault();
            onOpenQuote(mark.dataset.quoteId);
          }
        }
      }}
    >
      <Note
        key={bodyKey}
        id={chapter.id}
        body={shown}
        path={chapter.path}
        tags={chapter.tags}
        fields={chapter.fields}
        onLink={onLink}
      />
    </div>
  );
});

// ── Styles (strictly on the theme's tokens and scale) ──

const STYLES = `
.lib-texts { display: grid; gap: 8px; }
.lib-seg .lib-seg-b, .lib-interlinear .lib-iword, .lib-uline-head .pa-button, .lib-tbook .lib-linkish, .lib-tword .lib-tword-place { text-decoration: none; }
.lib-text-first { display: block; font: var(--fs-lead)/1.5 var(--serif); color: var(--text); overflow-wrap: anywhere; }
.lib-text-meta { display: block; }
.lib-tbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; margin: 0 0 var(--gap); }
.lib-seg { display: inline-flex; flex-wrap: wrap; gap: 2px; padding: 2px; border: var(--line-head); border-radius: var(--radius-field); }
.lib-seg .lib-seg-b { min-height: 36px; color: var(--muted); }
.lib-seg .lib-seg-b[aria-pressed="true"] { background: var(--tint); color: var(--text); font-weight: 600; }
.lib-ttradition { margin: 0 0 var(--gap); font: italic var(--fs-small)/1.5 var(--serif); color: var(--muted); max-width: 62ch; }
.lib-ttext { max-width: 40rem; }
.lib-tverse { margin: 0 0 calc(var(--gap) * 1.75); }
.lib-tref { margin: 0 0 8px; font: 600 var(--fs-label) var(--sans); letter-spacing: var(--label-track); text-transform: var(--label-transform); font-variant-caps: var(--label-caps); color: var(--label-ink); }
.lib-tline { padding: 4px 0 4px 12px; padding-inline: 12px 0; border-inline-start: 3px solid transparent; border-radius: 2px; }
.lib-tline-now { border-inline-start-color: var(--accent); background: var(--tint); }
.lib-tline-native { margin: 0; font: var(--fs-head)/1.7 var(--serif); color: var(--text); overflow-wrap: anywhere; }
.lib-tline-translit { margin: 0; font: var(--fs-lead)/1.6 var(--serif); color: var(--text); overflow-wrap: anywhere; }
.lib-tline-second { font-style: italic; font-size: var(--fs-body); color: var(--muted); }
.lib-uline { margin: 0 0 var(--gap); }
.lib-uline-head { display: flex; align-items: flex-start; gap: 8px; }
.lib-uline-head > :first-child { flex: 1; min-width: 0; }
.lib-interlinear { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 8px; margin: 8px 0 0; padding-inline-start: 16px; }
.lib-interlinear .lib-iword { white-space: normal; display: grid; height: auto; gap: 1px; justify-items: start; text-align: start; padding: 8px 8px; min-height: 44px; border: 1px solid transparent; border-radius: var(--radius-field); background: transparent; color: var(--text); cursor: pointer; font: inherit; max-width: 100%; }
.lib-interlinear .lib-iword:hover, .lib-interlinear .lib-iword-open { background: var(--tint); }
.lib-interlinear .lib-iword-open { box-shadow: inset 0 -2px 0 var(--accent); }
.lib-iword-native { font: var(--fs-body)/1.4 var(--serif); }
.lib-iword-translit { font: italic var(--fs-small)/1.3 var(--serif); color: var(--text); }
.lib-iword-gloss { font: var(--fs-label)/1.3 var(--sans); color: var(--muted); max-width: 16ch; overflow-wrap: anywhere; }
.lib-tplain { margin: 4px 0 0; padding-inline-start: 16px; font: var(--fs-body)/1.6 var(--serif); color: var(--text); max-width: 62ch; }
.lib-tbook { margin: 8px 0 0; padding-inline-start: 16px; }
.lib-tbook .lib-linkish { min-height: 0; height: auto; border: 0; padding: 0; background: none; color: var(--accent); font: var(--fs-small) var(--sans); cursor: pointer; text-decoration: underline; text-underline-offset: 3px; text-align: start; }
.lib-tlinks { margin: 0 0 var(--gap); font: var(--fs-small) var(--sans); color: var(--muted); }
.lib-tword { display: grid; gap: 12px; }
.lib-tword-form { margin: 0; font: italic var(--fs-lead)/1.3 var(--serif); }
.lib-tword-gloss { margin: 0; font: var(--fs-body)/1.5 var(--serif); }
.lib-tword-facts { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 4px 12px; margin: 0; font: var(--fs-small)/1.5 var(--sans); }
.lib-tword-facts dt { color: var(--muted); }
.lib-tword-facts dd { margin: 0; }
.lib-tword-lemma { font-style: italic; font-family: var(--serif); }
.lib-tword-also { display: grid; gap: 4px; }
.lib-tword .lib-tword-place { display: grid; justify-items: start; width: 100%; height: auto; gap: 2px; text-align: start; padding: 8px 8px; border: 0; border-radius: var(--radius-field); background: var(--tint); color: var(--text); font: inherit; }
.lib-tword-where { font: 600 var(--fs-label) var(--sans); color: var(--muted); }
.lib-tword-line { font: italic var(--fs-small)/1.4 var(--serif); }
.lib-sit { display: grid; gap: var(--gap); max-width: 40rem; }
.lib-sit-verse { padding: 4px 0 0; }
.lib-sit .lib-tplain { padding-inline-start: 0; }
.lib-sit-verse .lib-tline-native { font: var(--fs-title)/1.6 var(--serif); }
.lib-sit-line { margin: 0 0 12px; }
.lib-sit-pick { margin: 0 0 4px; font: var(--fs-body)/1.5 var(--serif); }
.lib-taudio { display: none; }
.lib-reading-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 320px), 440px));
  gap: var(--gap);
  align-items: start;
}
.lib-reading-grid > * {
  margin-bottom: 0;
}
.lib-reading-card {
  display: grid;
  grid-template-columns: 76px minmax(0, 1fr);
  gap: var(--gap);
  align-items: start;
}
.lib-reading-meta {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.lib-reading-title {
  margin: 0;
  font-family: var(--serif);
  font-size: var(--fs-head);
  font-weight: var(--title-weight);
  line-height: 1.2;
}
.lib-muted {
  margin: 0;
  font-size: var(--fs-small);
  color: var(--muted);
}
.lib-add {
  margin: 0 0 var(--gap);
}
.lib-job {
  display: grid;
  gap: 8px;
}
.lib-job-name {
  margin: 0;
  font-family: var(--serif);
  font-size: var(--fs-body);
  overflow-wrap: anywhere;
}
.lib-job progress {
  width: 100%;
  height: 6px;
  accent-color: var(--accent);
}
.lib-shelf-section {
  margin: 0 0 calc(var(--gap) * 1.4);
}
.lib-section-label {
  margin: 0 0 8px;
  font-family: var(--serif);
  font-style: italic;
  font-size: var(--fs-body);
  color: var(--muted);
  padding-bottom: 8px;
  border-bottom: var(--line-head);
}
.lib-shelf-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 152px), 1fr));
  gap: calc(var(--gap) * 1.25) var(--gap);
  align-items: start;
}
.lib-book-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  cursor: pointer;
  padding: 8px;
  margin: -8px;
  border-radius: var(--radius-card);
  transition: transform var(--t-press) var(--ease-out), opacity var(--t-state) var(--ease-out);
}
.lib-book-card:active {
  transform: scale(0.98);
}
.lib-book-card:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
@media (hover: hover) and (pointer: fine) {
  .lib-book-card:hover {
    background: var(--tint);
  }
}
.lib-cover {
  position: relative;
  width: 100%;
  aspect-ratio: 2 / 3;
  overflow: hidden;
  border-radius: var(--radius);
  border: var(--line-card);
  background: var(--surface);
  box-shadow: var(--shadow-card);
}
.lib-cover-hero {
  width: 112px;
  flex: none;
}
.lib-cover-img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.lib-cover-text {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  box-sizing: border-box;
  padding: 12px 12px;
  background: var(--card-fill);
  border-left: 3px solid var(--accent);
}
.lib-cover-ornament {
  font-family: var(--serif);
  font-size: var(--fs-body);
  color: var(--accent);
}
.lib-cover-title {
  font-family: var(--serif);
  font-size: var(--fs-lead);
  font-weight: var(--title-weight);
  line-height: 1.2;
  color: var(--text);
  overflow-wrap: anywhere;
}
.lib-cover-author {
  font-family: var(--sans);
  font-size: var(--fs-label);
  color: var(--muted);
  overflow-wrap: anywhere;
}
.lib-book-card-title {
  font-family: var(--serif);
  font-size: var(--fs-body);
  font-weight: 600;
  line-height: 1.25;
  color: var(--text);
  overflow-wrap: anywhere;
}
.lib-book-card-author {
  font-size: var(--fs-small);
  color: var(--muted);
  overflow-wrap: anywhere;
}
.lib-book-card-status {
  font-size: var(--fs-label);
  color: var(--label-ink);
  font-variant-numeric: tabular-nums;
}
.lib-book-hero {
  display: flex;
  gap: var(--gap);
  align-items: start;
  margin: 0 0 calc(var(--gap) * 1.2);
}
.lib-book-hero-body {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.lib-book-stats {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  font-size: var(--fs-small);
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
.lib-reader .pa-note {
  font-family: var(--serif);
  font-size: var(--fs-lead);
  line-height: 1.72;
}
.lib-reader .pa-note p {
  margin: 0 0 1.05em;
}
/* a book's headings, at the text's own size so the space around them is the same whatever their level: a run of
   them (Book One / its name / its subtitle) sits close together, the text after them a short step below */
.lib-reader .pa-note :is(h2, h3, h4, h5, h6) {
  margin: 1.6em 0 0.45em;
  font: 600 var(--fs-lead)/1.35 var(--serif);
  letter-spacing: normal;
  text-transform: none;
  font-variant-caps: normal;
  color: var(--text);
}
.lib-reader .pa-note :is(h4, h5, h6) {
  font-style: italic;
}
.lib-reader .pa-note :is(h2, h3, h4, h5, h6) + :is(h2, h3, h4, h5, h6) {
  margin-top: 0;
}
.lib-reader .pa-note > :first-child,
.lib-reader .pa-note :is(h2, h3, h4, h5, h6):first-child {
  margin-top: 0;
}
.lib-reader .pa-note img {
  display: block;
  margin: 0 auto;
  border-radius: var(--radius);
}
.lib-mark {
  background: color-mix(in srgb, var(--accent) 18%, transparent);
  color: inherit;
  border-bottom: 1.5px solid color-mix(in srgb, var(--accent) 55%, transparent);
  border-radius: 2px;
  padding: 0 1px;
  cursor: pointer;
}
.lib-mark:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.lib-mark.lib-mark-focus {
  background: color-mix(in srgb, var(--primary) 26%, transparent);
  border-bottom: 2px solid var(--primary);
}
.lib-sel-bar {
  position: fixed;
  left: 50%;
  bottom: calc(env(safe-area-inset-bottom, 0px) + 14px);
  transform: translateX(-50%);
  z-index: 30;
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: min(calc(100vw - 24px), 540px);
  padding: 8px 12px 8px 16px;
  background: var(--surface);
  border: var(--line-card);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-card);
}
.lib-sel-preview {
  min-width: 0;
  flex: 1;
  font-family: var(--serif);
  font-style: italic;
  font-size: var(--fs-small);
  color: var(--text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.lib-quote-preview {
  margin: 0 0 var(--gap);
  padding: 8px 12px;
  border-left: var(--line-quote);
  font-family: var(--serif);
  font-size: var(--fs-lead);
  line-height: 1.55;
  color: var(--text);
  background: var(--tint);
  border-radius: 0 var(--radius) var(--radius) 0;
}
.lib-quote-note {
  margin: 0 0 var(--gap);
  font-family: var(--sans);
  font-size: var(--fs-body);
  color: var(--text);
  white-space: pre-wrap;
}
.lib-chapter-nav {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 8px;
  margin-top: calc(var(--gap) * 2);
  padding-top: var(--gap);
  border-top: var(--line-head);
}
.lib-summary-meta {
  margin: 0 0 var(--gap);
  font-size: var(--fs-small);
  color: var(--muted);
}
.lib-summary-block {
  margin: 0 0 calc(var(--gap) * 1.4);
  padding-bottom: var(--gap);
  border-bottom: var(--line-row);
}
.lib-summary-block:last-child {
  border-bottom: 0;
  padding-bottom: 0;
}
.lib-summary-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin: 0 0 8px;
}
.lib-summary-title {
  margin: 0;
  font-family: var(--serif);
  font-size: var(--fs-lead);
  font-weight: 600;
}
`;

// ── A practice text: chant along, understand, sit with a verse (T-557) ──

type TextWay = "chant" | "understand" | "sit";
type ScriptShow = "native" | "translit" | "both";

/** A text's recordings as blob: URLs, fetched once each when first wanted. */
function useRecordings(text: PracticeText) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const asked = useRef(new Map<string, Promise<string | null>>());
  const urlsRef = useRef(urls);
  urlsRef.current = urls;
  useEffect(() => () => { for (const u of Object.values(urlsRef.current)) URL.revokeObjectURL(u); }, []);
  const want = useCallback((path: string): Promise<string | null> => {
    const have = urlsRef.current[path];
    if (have) return Promise.resolve(have);
    let p = asked.current.get(path);
    if (!p) {
      p = typeof vault.file !== "function" ? Promise.resolve(null) : vault.file(text.id, path).then((blob: Blob) => {
        const u = URL.createObjectURL(blob);
        setUrls((prev) => ({ ...prev, [path]: u }));
        return u;
      }, () => { asked.current.delete(path); return null; });
      asked.current.set(path, p);
    }
    return p;
  }, [text.id]);
  return want;
}

function TextView({ text, texts, known, today, onBack, onLearn, onOpenBook, onSaved }: {
  text: PracticeText;
  texts: readonly PracticeText[];
  /** The Languages words there are, by knownWordKey. */
  known: ReadonlySet<string>;
  today: string;
  onBack: () => void;
  onLearn: (places: TextPlace[]) => Promise<number>;
  onOpenBook: (path: string, verse: string) => void;
  onSaved: (fields: Record<string, unknown>) => Promise<void>;
}) {
  const [way, setWay] = useSaved<TextWay>("text-way", "chant");
  const [show, setShow] = useSaved<ScriptShow>("text-script", "both");
  const [fade, setFade] = useSaved<number>("text-fade", 0);
  const names = scriptNames(text);
  const native = text.script === "deva" ? "sa-Deva" : text.script === "hebr" ? "he" : undefined;
  const rtl = text.dir === "rtl";

  // ── the recording ──
  const wantRecording = useRecordings(text);
  const audio = useRef<HTMLAudioElement>(null);
  const plan = useMemo(() => chantPlan(text), [text]);
  const part = useRef(0);
  const playSeq = useRef(0);
  const stopAt = useRef<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [now, setNow] = useState<string | null>(null);
  const [loadingSound, setLoadingSound] = useState(false);
  const startPart = useCallback(async (i: number, from = 0, until: number | null = null) => {
    const a = audio.current, p = plan[i];
    if (!a || !p) { setPlaying(false); setNow(null); return; }
    setLoadingSound(true);
    const asked = ++playSeq.current;
    const url = await wantRecording(p.recording.path);
    setLoadingSound(false);
    if (asked !== playSeq.current) return; // another way in, or another play, since
    if (!url) { toast("This recording can't be played here."); setPlaying(false); return; }
    part.current = i;
    stopAt.current = until;
    if (a.src !== url) a.src = url;
    a.currentTime = from;
    setPlaying(true);
    await a.play().catch(() => setPlaying(false));
  }, [plan, wantRecording]);
  const onTime = () => {
    const a = audio.current, p = plan[part.current];
    if (!a || !p) return;
    if (stopAt.current !== null && a.currentTime >= stopAt.current) { a.pause(); stopAt.current = null; setPlaying(false); setNow(null); return; }
    const i = lineAt(p.lines, a.currentTime);
    setNow(i === null ? null : p.lines[i].at);
  };
  const onEnded = () => {
    if (stopAt.current === null && part.current + 1 < plan.length) void startPart(part.current + 1);
    else { setPlaying(false); setNow(null); }
  };
  const playAll = () => {
    const a = audio.current;
    if (playing) { a?.pause(); setPlaying(false); return; }
    // paused part way through the whole text: go on from there
    if (a && a.src && a.paused && !a.ended && stopAt.current === null && a.currentTime > 0) { setPlaying(true); void a.play().catch(() => setPlaying(false)); return; }
    void startPart(0);
  };
  const playLine = (v: number, l: number) => {
    const s = lineSlice(text, v, l), i = plan.findIndex((p) => p.recording.path === s?.recording.path && p.lines.some((x) => x.at === atOf(v, l)));
    if (s && i >= 0) void startPart(i, s.start, s.end);
  };
  // the line being chanted stays in view
  const lineEls = useRef(new Map<string, HTMLElement>());
  useEffect(() => {
    if (now && way === "chant") lineEls.current.get(now)?.scrollIntoView({ block: "nearest", behavior: isStill() ? "auto" : "smooth" });
  }, [now, way]);
  useEffect(() => () => audio.current?.pause(), []);
  // a way in of its own: what was playing stops, and plays from the start next time
  useEffect(() => {
    const a = audio.current;
    playSeq.current++;
    if (a) { a.pause(); a.removeAttribute("src"); }
    stopAt.current = null; setPlaying(false); setNow(null);
  }, [way]);

  // ── a word, tapped ──
  const [open, setOpen] = useState<TextPlace | null>(null);
  const [learning, setLearning] = useState(false);
  const learn = async (places: TextPlace[]) => {
    if (learning) return;
    setLearning(true);
    try {
      const n = await onLearn(places);
      toast(n ? (n === 1 ? "Added to Languages: its cards are there." : `${n} words added to Languages.`) : "Already in Languages.");
    } catch (e) {
      toast(`Couldn't add it to Languages: ${e instanceof Error ? e.message : String(e)}`, { error: true });
    } finally { setLearning(false); }
  };
  const openWord = open ? open.text.verses[open.v].lines[open.l].words[open.w] : null;
  const allWords = useMemo(() => textLemmaPlaces(text), [text]);
  const unlearned = allWords.filter((p) => !known.has(textWordRecord(p).key));

  // ── sitting with a verse ──
  const sitting = sitDay(text.sit, today);
  const sitV = text.sit ? text.verses.findIndex((v) => v.ref === text.sit!.verse) : -1;
  const [reflection, setReflection] = useState<{ ref: string; rec: LibraryRecord | null; body: string } | null>(null);
  const [savingSit, setSavingSit] = useState(false);
  useEffect(() => {
    if (way !== "sit" || sitV < 0) return;
    const ref = text.verses[sitV].ref;
    let on = true;
    void (vault.getRecord(reflectionPath(text, ref)) as Promise<LibraryRecord | null>).catch(() => null)
      .then((rec) => { if (on) setReflection({ ref, rec, body: rec?.body ?? "" }); });
    return () => { on = false; };
  }, [way, sitV, text.id, text.path]); // eslint-disable-line react-hooks/exhaustive-deps
  const sitWith = async (v: number, days: number) => {
    setSavingSit(true);
    try { await onSaved({ sit_verse: text.verses[v].ref, sit_since: today, sit_days: days }); }
    catch (e) { toast(`Couldn't save that: ${e instanceof Error ? e.message : String(e)}`, { error: true }); }
    finally { setSavingSit(false); }
  };
  const saveReflection = async () => {
    if (!reflection) return;
    setSavingSit(true);
    try {
      const path = reflectionPath(text, reflection.ref);
      const rec = reflection.rec
        ? await vault.updateRecord(reflection.rec.id, { if_updated_at: reflection.rec.updatedAt ?? "", body: reflection.body }) as LibraryRecord
        : await vault.createRecord({ path, body: reflection.body, types: ["reflection"], fields: { of: text.path, verse: reflection.ref } }) as LibraryRecord;
      setReflection({ ...reflection, rec: { ...rec, body: reflection.body } });
      toast("Kept.");
    } catch (e) {
      toast(`Your reflection wasn't kept: ${e instanceof Error ? e.message : String(e)}`, { error: true });
    } finally { setSavingSit(false); }
  };

  const lineView = (line: TextLine, v: number, l: number, faded: number) => {
    const at = atOf(v, l);
    const here = now === at;
    return (
      <div className={here ? "lib-tline lib-tline-now" : "lib-tline"} aria-current={here ? "true" : undefined}
        ref={(el) => { if (el) lineEls.current.set(at, el); else lineEls.current.delete(at); }}>
        {show !== "translit" && line.text && <p className="lib-tline-native" lang={native}>{fadeLine(line.text, faded) || " "}</p>}
        {show !== "native" && line.translit && <p className={show === "both" ? "lib-tline-translit lib-tline-second" : "lib-tline-translit"} lang={text.language === "sa" ? "sa-Latn" : undefined}>{fadeLine(line.translit, faded) || " "}</p>}
      </div>
    );
  };

  const wordButtons = (line: TextLine, v: number, l: number) => {
    const tokens = lineTokens(line.translit), map = alignTokens(tokens, line.words.map((w) => w.form));
    const surface = (w: number) => { const i = map.indexOf(w); return i >= 0 ? tokens[i] : line.words[w].form; };
    return (
      <div className="lib-interlinear" role="list" aria-label="Word by word">
        {line.words.map((word, w) => {
          const place = { text, v, l, w };
          const isOpen = open && open.text === text && open.v === v && open.l === l && open.w === w;
          return (
            <Button key={w} kind="quiet" role="listitem" className={isOpen ? "lib-iword lib-iword-open" : "lib-iword"} onClick={() => setOpen(place)} aria-label={`${surface(w)}: ${word.gloss}`}>
              {show !== "translit" && word.text && <span className="lib-iword-native" lang={native}>{word.text}</span>}
              {show !== "native" && <span className="lib-iword-translit">{surface(w)}</span>}
              <span className="lib-iword-gloss">{word.gloss}</span>
            </Button>
          );
        })}
      </div>
    );
  };

  const scriptSwitch = (
    <div className="lib-seg" role="group" aria-label="Script">
      {([["native", names.native], ["translit", names.translit], ["both", "Both"]] as const).map(([k, label]) => (
        <Button key={k} small kind="quiet" aria-pressed={show === k} className="lib-seg-b" onClick={() => setShow(k)}>{label}</Button>
      ))}
    </div>
  );
  const sitVerse = sitV >= 0 ? text.verses[sitV] : null;

  return (
    <Page title={text.title} kicker={[languageName(text.language), text.passages.join(" · ")].filter(Boolean).join(" · ")} back={{ label: "Library", onPress: onBack }}>
      <audio ref={audio} className="lib-taudio" preload="none" onTimeUpdate={onTime} onEnded={onEnded} />
      <Tabs label="Ways in" current={way} onChange={(k) => setWay(k as TextWay)} tabs={[
        { key: "chant", label: "Chant along" }, { key: "understand", label: "Understand" }, { key: "sit", label: "Sit with a verse" },
      ]} />
      {text.tradition && way !== "sit" && <p className="lib-ttradition">{text.tradition}</p>}

      {way === "chant" && (
        <>
          <div className="lib-tbar">
            {plan.length > 0
              ? <Button kind="primary" busy={loadingSound} onClick={playAll} aria-label={playing ? "Pause" : "Play"}>{playing ? "❚❚ Pause" : "▶ Play"}</Button>
              : <p className="lib-muted">No recording yet: chant it from the page.</p>}
            {scriptSwitch}
            <div className="lib-seg" role="group" aria-label="Fade">
              {(["Words", "First letters", "From memory"] as const).map((label, i) => (
                <Button key={label} small kind="quiet" aria-pressed={fade === i} className="lib-seg-b" onClick={() => setFade(i)}>{label}</Button>
              ))}
            </div>
          </div>
          <div className="lib-ttext" dir={rtl ? "rtl" : "ltr"}>
            {text.verses.map((verse, v) => (
              <section key={v} className="lib-tverse" aria-label={verse.ref}>
                <p className="lib-tref">{verse.ref}</p>
                {verse.lines.map((line, l) => <div key={l}>{lineView(line, v, l, fade)}</div>)}
              </section>
            ))}
          </div>
        </>
      )}

      {way === "understand" && (
        <>
          <div className="lib-tbar">
            {scriptSwitch}
            {unlearned.length > 0 && <Button small busy={learning} onClick={() => void learn(unlearned)}>Learn every word ({unlearned.length})</Button>}
          </div>
          <div className="lib-ttext" dir={rtl ? "rtl" : "ltr"}>
            {text.verses.map((verse, v) => (
              <section key={v} className="lib-tverse" aria-label={verse.ref}>
                <p className="lib-tref">{verse.ref}</p>
                {verse.lines.map((line, l) => (
                  <div key={l} className="lib-uline">
                    <div className="lib-uline-head">
                      {lineView(line, v, l, 0)}
                      {lineSlice(text, v, l) && <Button small kind="quiet" aria-label={`Play line ${l + 1} of ${verse.ref}`} onClick={() => playLine(v, l)}>▶</Button>}
                    </div>
                    {wordButtons(line, v, l)}
                  </div>
                ))}
                {verse.plain && <p className="lib-tplain" dir="ltr">{verse.plain}</p>}
                {verse.book && <p className="lib-tbook" dir="ltr"><Button small kind="quiet" className="lib-linkish" onClick={() => onOpenBook(verse.book!.path, verse.book!.verse)}>In your book: {basenameOf(verse.book.path).replace(/^\d+\s+/, "")}{verse.book.verse ? `, verse ${verse.book.verse}` : ""}</Button></p>}
              </section>
            ))}
          </div>
          {text.links.length > 0 && <div className="lib-tlinks"><Linked web text={text.links.map((x) => `[${x.label.replace(/[[\]]/g, "")}](${x.url})`).join(" · ")} /></div>}
        </>
      )}

      {way === "sit" && (sitting && sitVerse ? (
        <div className="lib-sit">
          <p className="lib-tref">{sitVerse.ref} · day {sitting} of {text.sit!.days}</p>
          <div className="lib-sit-verse" dir={rtl ? "rtl" : "ltr"}>
            {sitVerse.lines.map((line, l) => (
              <div key={l} className="lib-sit-line">
                {line.text && <p className="lib-tline-native" lang={native}>{line.text}</p>}
                {line.translit && <p className="lib-tline-translit lib-tline-second">{line.translit}</p>}
              </div>
            ))}
          </div>
          {sitVerse.plain && <p className="lib-tplain">{sitVerse.plain}</p>}
          {reflection && reflection.ref === sitVerse.ref ? (
            <Write label="Your reflection" labelled value={reflection.body} onChange={(b) => setReflection({ ...reflection, body: b })}
              onSend={saveReflection} send="Keep" canSend={!savingSit && reflection.body.trim() !== (reflection.rec?.body ?? "").trim()} busy={savingSit} enter="newline"
              placeholder="What this verse says to you today" />
          ) : <Loading>Opening your reflection…</Loading>}
          <div className="pa-actions"><Button small kind="quiet" disabled={savingSit} onClick={() => void onSaved({ sit_verse: "", sit_since: today, sit_days: 1 })}>Sit with another verse</Button></div>
        </div>
      ) : (
        <div className="lib-sit">
          <p className="lib-muted">One verse alone on the page, for a day or a week, with a place for what it says to you.</p>
          {text.verses.map((verse, v) => (
            <Card key={v} title={verse.ref}>
              <div dir={rtl ? "rtl" : "ltr"}>{verse.lines.map((line, l) => <p key={l} className="lib-sit-pick" lang={native}>{line.text || line.translit}</p>)}</div>
              <div className="pa-actions">
                <Button small disabled={savingSit} onClick={() => void sitWith(v, 1)}>For a day</Button>
                <Button small disabled={savingSit} onClick={() => void sitWith(v, 7)}>For a week</Button>
              </div>
            </Card>
          ))}
        </div>
      ))}

      <Drawer open={!!openWord} onClose={() => setOpen(null)} title={openWord ? (openWord.text || openWord.form) : ""} label="A word">
        {open && openWord && (() => {
          const rec = textWordRecord(open);
          const inLanguages = known.has(rec.key);
          const lemmas = openWord.lemmas.map((lemma) => ({ lemma, places: occurrences(texts, lemma).filter((p) => !(p.text.id === text.id && p.v === open.v && p.l === open.l)) }));
          return (
            <div className="lib-tword">
              <p className="lib-tword-form">{openWord.form}</p>
              <p className="lib-tword-gloss">{openWord.gloss}</p>
              <dl className="lib-tword-facts">
                <dt>Word</dt><dd><span className="lib-tword-lemma">{openWord.lemma}</span>{openWord.lemmaGloss && `: ${openWord.lemmaGloss}`}</dd>
                {openWord.root && <><dt>Root</dt><dd>{openWord.root}</dd></>}
                {openWord.grammar && <><dt>Case</dt><dd>{openWord.grammar}</dd></>}
                {openWord.parts.length > 0 && <><dt>Parts</dt><dd>{openWord.parts.join(" + ")}</dd></>}
                {openWord.also.length > 0 && <><dt>Also</dt><dd>{openWord.also.join("; ")}</dd></>}
                {openWord.note && <><dt>Note</dt><dd>{openWord.note}</dd></>}
              </dl>
              {lemmas.map(({ lemma, places }) => (
                <div key={lemma} className="lib-tword-also">
                  <p className="lib-section-label">{lemma} elsewhere</p>
                  {places.length ? places.map((p) => {
                    const line = p.text.verses[p.v].lines[p.l];
                    const inner = <><span className="lib-tword-where">{p.text.id === text.id ? "" : `${p.text.title}, `}{p.text.verses[p.v].ref}</span><span className="lib-tword-line">{line.translit || line.text}</span></>;
                    // a line of this text opens its word; one of another text is said where it is
                    return p.text.id === text.id
                      ? <Button key={`${p.text.id}:${p.v}.${p.l}`} kind="quiet" className="lib-tword-place" onClick={() => setOpen(p)}>{inner}</Button>
                      : <div key={`${p.text.id}:${p.v}.${p.l}`} className="lib-tword-place">{inner}</div>;
                  }) : <p className="lib-muted">Only here, in your texts so far.</p>}
                </div>
              ))}
              <div className="pa-actions">
                {inLanguages
                  ? <p className="lib-muted">In Languages: its cards show this line.</p>
                  : <Button kind="primary" busy={learning} onClick={() => void learn([open])}>Learn this word</Button>}
              </div>
            </div>
          );
        })()}
      </Drawer>
    </Page>
  );
}

// ── Main Applet ──

type HomeTab = "shelf" | "texts" | "quotes";
type BookTab = "contents" | "summaries" | "quotes";
type Route =
  | { view: "home" }
  | { view: "book"; bookId: string }
  | { view: "read"; bookId: string; chapterId: string; focusQuoteId: string | null; targetBlock: number | null }
  | { view: "text"; textId: string };

export default function Library() {
  const [records, setRecords] = useState<LibraryRecord[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [homeTab, setHomeTab] = useSaved<HomeTab>("homeTab", "shelf");
  const [bookTab, setBookTab] = useSaved<BookTab>("bookTab", "contents");
  const [route, setRoute] = useSaved<Route>("route", { view: "home" });
  const [shelfQuery, setShelfQuery] = useState("");
  // Add a book: the jobs in Jobs/Library/, and the uploads going now on this screen (by job id)
  const [jobs, setJobs] = useState<LibraryRecord[]>([]);
  const [sending, setSending] = useState<Record<string, Sending>>({});
  const [quotesQuery, setQuotesQuery] = useState("");
  // the texts he practises (Texts/), and the Languages words there are (Words/), by knownWordKey
  const [textRecs, setTextRecs] = useState<LibraryRecord[]>([]);
  const [wordKeys, setWordKeys] = useState<ReadonlySet<string>>(new Set());

  // Loaded full chapter record for Read view (with body)
  const [activeChapter, setActiveChapter] = useState<LibraryRecord | null>(null);
  const [chapterLoading, setChapterLoading] = useState(false);
  const [chapterError, setChapterError] = useState<unknown>(null);

  // Loaded full summaries (by record id) when viewing summary drawer or Book Summaries tab
  const [summaryBodies, setSummaryBodies] = useState<Record<string, LibraryRecord>>({});
  // more records than one read reaches (5,000 a folder): said, not hidden
  const [capped, setCapped] = useState(false);
  const summaryAsked = useRef<Set<string>>(new Set());
  const [summaryFailed, setSummaryFailed] = useState<ReadonlySet<string>>(new Set());

  // Cover blob URL cache (keyed by `${bookId}|${coverSrc}`)
  const [coverUrls, setCoverUrls] = useState<Record<string, string>>({});
  const coverCache = useRef<Map<string, string>>(new Map());
  const coverInflight = useRef<Set<string>>(new Set());
  const coverFailed = useRef<Map<string, number>>(new Map());
  const coverQueue = useRef<{ key: string; id: string; path: string }[]>([]);
  const coverRunning = useRef(false);

  // Read view UI state: selection bar, mark-quote drawer, quote detail drawer, summary drawer, chapter quotes drawer
  const [pendingSel, setPendingSel] = useState<QuoteLocator | null>(null);
  const [quoteDrawerOpen, setQuoteDrawerOpen] = useState(false);
  const [draftLocator, setDraftLocator] = useState<QuoteLocator | null>(null);
  const [quoteNote, setQuoteNote] = useState("");
  const [savingQuote, setSavingQuote] = useState(false);

  const [viewedQuoteId, setViewedQuoteId] = useState<string | null>(null);
  const [editingQuoteNote, setEditingQuoteNote] = useState<string | null>(null);
  const [savingQuoteEdit, setSavingQuoteEdit] = useState(false);

  const [summaryDrawerOpen, setSummaryDrawerOpen] = useState(false);
  const [summaryDrawerIds, setSummaryDrawerIds] = useState<string[]>([]);
  const [summaryDrawerTitle, setSummaryDrawerTitle] = useState("Summary");
  const [chapterQuotesOpen, setChapterQuotesOpen] = useState(false);
  const [detailsDrawerOpen, setDetailsDrawerOpen] = useState(false);

  // Track active reading position without re-rendering on scroll
  const stoppedBlockRef = useRef<number>(1);
  const activeReadRef = useRef<{ bookId: string; chapterPath: string } | null>(null);
  const versions = useRef<Map<string, string>>(new Map());
  const saveChain = useRef<Promise<unknown>>(Promise.resolve());
  const mounted = useRef(true);

  useEffect(() => () => {
    mounted.current = false;
    for (const u of coverCache.current.values()) URL.revokeObjectURL(u);
    coverCache.current.clear();
    coverQueue.current = [];
  }, []);

  const drainCovers = useCallback(async () => {
    if (coverRunning.current) return;
    coverRunning.current = true;
    try {
      for (let next = coverQueue.current.shift(); next; next = coverQueue.current.shift()) {
        try {
          const blob = await vault.file!(next.id, next.path);
          if (!mounted.current) return;
          const url = URL.createObjectURL(blob);
          coverCache.current.set(next.key, url);
          setCoverUrls((prev) => ({ ...prev, [next.key]: url }));
        } catch {
          coverFailed.current.set(next.key, Date.now());
        } finally {
          coverInflight.current.delete(next.key);
        }
      }
    } finally {
      coverRunning.current = false;
    }
  }, []);

  const ensureCover = useCallback((bookId: string, coverSrc: string, priority = false) => {
    if (!coverSrc || typeof vault.file !== "function") return;
    const key = `${bookId}|${coverSrc}`;
    if (coverCache.current.has(key) || coverInflight.current.has(key)) return;
    const failedAt = coverFailed.current.get(key);
    if (failedAt !== undefined && Date.now() - failedAt < 60_000) return;
    coverInflight.current.add(key);
    const item = { key, id: bookId, path: coverSrc };
    if (priority) coverQueue.current.unshift(item); else coverQueue.current.push(item);
    void drainCovers();
  }, [drainCovers]);

  // Load Books/ (fields; plus book & summary bodies) and Quotes/ (with bodies so quote text & notes show at once)
  const loadingRef = useRef<Promise<void> | null>(null);
  const againRef = useRef(false);
  const load = useCallback((): Promise<void> => {
    if (loadingRef.current) { againRef.current = true; return loadingRef.current; }
    const run = async () => {
      do {
        againRef.current = false;
        try {
          const q = (params: Record<string, unknown>) => vault.queryRecords(params) as Promise<LibraryRecord[]>;
          // Books/ with fields (books, chapters, parts, summaries); the books again with their bodies (the cover is
          // in the body); Quotes/ with bodies (the quoted words and the note). Summary bodies load per book, on open.
          const none = () => ({ rows: [] as LibraryRecord[], capped: false });
          const [booksRes, quotesRes, bookBodies, jobsRes, textsRes, wordsRes] = await Promise.all([
            readFolder(q, { pathPrefix: BOOKS_FOLDER, includeFields: true }),
            readFolder(q, { pathPrefix: QUOTES_FOLDER, includeFields: true, includeBody: true }),
            // without them the covers show as words: not a reason to show nothing
            readFolder(q, { pathPrefix: BOOKS_FOLDER, tag: "book", includeFields: true, includeBody: true })
              .catch(() => ({ rows: [] as LibraryRecord[], capped: false })),
            // the books being added (an install from before Add a book can't read Jobs/: none)
            readFolder(q, { pathPrefix: JOBS_FOLDER, includeFields: true }).catch(() => ({ rows: [] as LibraryRecord[], capped: false })),
            // texts and words: an install from before texts can't read Texts/ or Words/; none then
            readFolder(q, { pathPrefix: TEXTS_FOLDER, includeFields: true }).catch(none),
            readFolder(q, { pathPrefix: WORDS_FOLDER, includeFields: true }).catch(none),
          ]);
          if (mounted.current) {
            setTextRecs(textsRes.rows.filter(isPracticeText));
            setWordKeys(new Set(wordsRes.rows.map(wordKeyOfRecord).filter((k): k is string => !!k)));
          }
          if (mounted.current) setJobs(jobsRes.rows.filter((j) => hasRecordKind(j, "job")));
          const merged = new Map<string, LibraryRecord>();
          for (const r of [...booksRes.rows, ...bookBodies.rows, ...quotesRes.rows]) {
            const prev = merged.get(r.id);
            merged.set(r.id, prev ? { ...prev, ...r } : r);
          }
          // a book the read above didn't bring a body for (not typed `book`, or that read failed): a few, for their covers
          const needsCoverBody = [...merged.values()].filter((r) => {
            const clean = stripMd(r.path);
            if (!clean.startsWith(BOOKS_FOLDER)) return false;
            const depth = clean.slice(BOOKS_FOLDER.length).split("/").filter(Boolean).length;
            return (depth === 1 || hasRecordKind(r, "book")) && r.body === undefined && !str(r.fields?.cover);
          });
          await Promise.all(needsCoverBody.slice(0, 12).map(async (b) => {
            try {
              const full = await vault.getRecord(b.id) as LibraryRecord | null;
              if (full) merged.set(full.id, { ...b, ...full });
            } catch { /* its cover shows as words */ }
          }));
          setCapped(booksRes.capped || quotesRes.capped);
          summaryAsked.current.clear(); // a refresh reads the summaries again too
          setSummaryFailed(new Set());
          if (!mounted.current) return;
          setRecords([...merged.values()]);
          setError(null);
        } catch (e) {
          if (mounted.current) setError(e);
        }
      } while (againRef.current);
      loadingRef.current = null;
    };
    loadingRef.current = run();
    return loadingRef.current;
  }, []);

  const lib = useMemo(() => organizeLibrary(records ?? []), [records]);
  const texts = useMemo(() => textRecs.map(readPracticeText).filter((t): t is PracticeText => !!t).sort((a, b) => a.title.localeCompare(b.title)), [textRecs]);
  const textsRef = useRef(texts);
  textsRef.current = texts;
  const libRef = useRef(lib);
  libRef.current = lib;

  // Patch book fields cleanly with serialized versions + single conflict retry
  const patchBookFields = useCallback((bookId: string, patch: Record<string, unknown>, quiet = false): Promise<boolean> => {
    const run = async () => {
      const bundle = libRef.current.bookByKey.get(bookId);
      if (!bundle) throw new Error("this book isn't in your library any more");
      const mine = versions.current.get(bookId);
      let base = mine && (!bundle.book.updatedAt || mine > bundle.book.updatedAt) ? mine : bundle.book.updatedAt;
      if (!base) {
        const fresh = await vault.getRecord(bookId) as LibraryRecord | null;
        base = fresh?.updatedAt ?? null;
      }
      if (!base) throw new Error("this book couldn't be read again to save it; refresh and try again");
      const apply = async (ifUpdatedAt: string) =>
        await vault.updateRecord(bookId, { if_updated_at: ifUpdatedAt, fields: patch }) as LibraryRecord;

      let updated: LibraryRecord;
      try {
        updated = await apply(base);
      } catch (e) {
        if ((e as { status?: number })?.status !== 409) throw e;
        const fresh = await vault.getRecord(bookId) as LibraryRecord | null;
        if (!fresh?.updatedAt) throw e;
        updated = await apply(fresh.updatedAt);
      }
      if (updated.updatedAt) versions.current.set(bookId, updated.updatedAt);
      if (mounted.current) setRecords((prev) => (prev ? prev.map((r) => (r.id === bookId ? { ...r, ...updated, fields: { ...r.fields, ...patch } } : r)) : prev));
    };
    const next = saveChain.current.then(run, run);
    saveChain.current = next.catch(() => {});
    return next.then(() => true, (e) => {
      if (!quiet) toast(`Could not save book: ${e instanceof Error ? e.message : String(e)}`, { error: true });
      return false;
    });
  }, []);

  // Write where the reader stopped to `book.fields.at` (and bump "want to read" -> "reading")
  const persistReadingPosition = useCallback((override?: { bookId: string; chapterPath: string; block: number }) => {
    const cur = override ?? (activeReadRef.current ? { ...activeReadRef.current, block: stoppedBlockRef.current } : null);
    if (!cur) return;
    const bundle = libRef.current.bookByKey.get(cur.bookId);
    if (!bundle) return;
    const nextAt = formatReadingAt(cur.chapterPath, cur.block);
    if (!nextAt) return;
    const patch: Record<string, unknown> = {};
    if (bundle.fields.at !== nextAt) patch.at = nextAt;
    if (!bundle.fields.status || bundle.fields.status === "want to read") patch.status = "reading";
    if (!Object.keys(patch).length) return;
    void patchBookFields(bundle.book.id, patch, true);
  }, [patchBookFields]);

  // Open a chapter in Read view
  const chapterLoadSeq = useRef(0);
  const openChapter = useCallback(async (
    bookId: string,
    chapterId: string,
    opts: { focusQuoteId?: string | null; targetBlock?: number | null; fresh?: boolean } = {},
  ) => {
    // leaving a chapter writes where you stopped in it; from here on you are in the new one, even while it loads
    const known = libRef.current.chapterByKey.get(chapterId)?.chapter ?? null;
    if (activeReadRef.current && activeReadRef.current.chapterPath !== known?.path) persistReadingPosition();
    activeReadRef.current = known ? { bookId, chapterPath: known.path } : null;
    const seq = ++chapterLoadSeq.current;
    const initialBlock = opts.targetBlock ?? 1;
    stoppedBlockRef.current = initialBlock;
    setPendingSel(null);
    setQuoteDrawerOpen(false);
    setViewedQuoteId(null);
    setSummaryDrawerOpen(false);
    setChapterQuotesOpen(false);
    setRoute({ view: "read", bookId, chapterId, focusQuoteId: opts.focusQuoteId ?? null, targetBlock: opts.targetBlock ?? null });

    const existing = known;
    if (existing?.body !== undefined && !opts.fresh) {
      setActiveChapter(existing);
      setChapterError(null);
      setChapterLoading(false);
      return;
    }

    setChapterLoading(true);
    setChapterError(null);
    try {
      const full = await vault.getRecord(chapterId) as LibraryRecord | null;
      if (seq !== chapterLoadSeq.current || !mounted.current) return;
      if (!full) {
        setChapterError(new Error("This chapter could not be found."));
        setActiveChapter(null);
      } else {
        activeReadRef.current = { bookId, chapterPath: full.path };
        setActiveChapter(full);
        setRecords((prev) => (prev ? prev.map((r) => (r.id === full.id ? { ...r, ...full } : r)) : prev));
      }
    } catch (e) {
      if (seq === chapterLoadSeq.current && mounted.current) setChapterError(e);
    } finally {
      if (seq === chapterLoadSeq.current && mounted.current) setChapterLoading(false);
    }
  }, [persistReadingPosition, setRoute]);

  const leaveChapter = useCallback((to: Route) => {
    persistReadingPosition();
    activeReadRef.current = null;
    setPendingSel(null);
    setQuoteDrawerOpen(false);
    setViewedQuoteId(null);
    setSummaryDrawerOpen(false);
    setChapterQuotesOpen(false);
    setRoute(to);
  }, [persistReadingPosition, setRoute]);

  // Open a record handed to the applet via `onOpen` (book, chapter, summary, or quote)
  const openExternalRecord = useCallback((note: { id: string; path: string }) => {
    const l = libRef.current;
    const textHit = textsRef.current.find((t) => t.id === note.id || t.path === stripMd(note.path) || stripMd(note.path).startsWith(`${t.path}/`));
    if (textHit) { leaveChapter({ view: "text", textId: textHit.id }); return; }
    const bookHit = l.bookByKey.get(note.id) ?? l.bookByKey.get(stripMd(note.path));
    if (bookHit) {
      leaveChapter({ view: "book", bookId: bookHit.book.id });
      return;
    }
    const chHit = l.chapterByKey.get(note.id) ?? l.chapterByKey.get(stripMd(note.path));
    if (chHit) {
      void openChapter(chHit.book.book.id, chHit.chapter.id);
      return;
    }
    const qHit = l.quoteByKey.get(note.id) ?? l.quoteByKey.get(stripMd(note.path));
    if (qHit) {
      const qCh = chapterFor(l.chapterByKey, qHit.chapterRef);
      if (qCh) {
        void openChapter(qCh.book.book.id, qCh.chapter.id, { focusQuoteId: qHit.record.id, targetBlock: qHit.block ?? 1 });
        return;
      }
    }
    const sumHit = l.summaryByKey.get(note.id) ?? l.summaryByKey.get(stripMd(note.path));
    if (sumHit) {
      leaveChapter({ view: "book", bookId: sumHit.book.book.id });
      setBookTab("summaries");
    }
  }, [leaveChapter, openChapter, setBookTab]);

  // Lifecycle: ready, onOpen, onShown (persist reading stop when hidden), pagehide
  const pendingOpenRef = useRef<{ id: string; path: string } | null>(null);
  useEffect(() => {
    ready().then((ctx) => {
      if (ctx.open?.note) pendingOpenRef.current = ctx.open.note;
      void load();
    });
    const offOpen = onOpen((o: { note: { id: string; path: string } }) => {
      if (libRef.current.books.length || textsRef.current.length) openExternalRecord(o.note);
      else pendingOpenRef.current = o.note;
    });
    const offShown = typeof onShown === "function" ? onShown((isShown: boolean) => {
      if (!isShown) persistReadingPosition();
    }) : undefined;
    const onHide = () => persistReadingPosition();
    window.addEventListener("pagehide", onHide);
    return () => {
      offOpen();
      if (typeof offShown === "function") offShown();
      window.removeEventListener("pagehide", onHide);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Process any deferred `onOpen` or restore saved Read route once library records arrive
  useEffect(() => {
    if (!records) return;
    if (pendingOpenRef.current) {
      const note = pendingOpenRef.current;
      pendingOpenRef.current = null;
      openExternalRecord(note);
      return;
    }
    if (route.view === "read" && (!activeChapter || activeChapter.id !== route.chapterId) && !chapterLoading) {
      const chHit = lib.chapterByKey.get(route.chapterId);
      if (chHit) {
        void openChapter(chHit.book.book.id, chHit.chapter.id, { focusQuoteId: route.focusQuoteId, targetBlock: route.targetBlock });
      }
    }
  }, [records]); // eslint-disable-line react-hooks/exhaustive-deps

  // Hold app Back while inside Book or Read views
  useEffect(() => {
    if (route.view === "home" || typeof onBack !== "function") return;
    return onBack(() => {
      if (route.view === "read") leaveChapter({ view: "book", bookId: route.bookId });
      else setRoute({ view: "home" });
    });
  }, [route.view, route.view === "home" ? "" : route.view === "text" ? route.textId : route.bookId, leaveChapter, setRoute]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load summary bodies on demand (the summary drawer, a book's contents and Summaries): a book's in one folder read,
  // any left one at a time; each asked once, so one that fails isn't asked again in a loop
  const bodyById = useMemo(() => new Set((records ?? []).filter((r) => r.body !== undefined).map((r) => r.id)), [records]);
  const bodyByIdRef = useRef(bodyById);
  bodyByIdRef.current = bodyById;
  const ensureSummaryBodies = useCallback(async (ids: readonly string[], folder?: string, again = false) => {
    if (again) for (const id of ids) summaryAsked.current.delete(id);
    const missing = ids.filter((id) => !summaryAsked.current.has(id) && !bodyByIdRef.current.has(id));
    if (!missing.length) return;
    for (const id of missing) summaryAsked.current.add(id);
    setSummaryFailed((prev) => (missing.some((id) => prev.has(id)) ? new Set([...prev].filter((id) => !missing.includes(id))) : prev));
    const got = new Map<string, LibraryRecord>();
    if (folder && missing.length > 1) {
      try {
        const q = (params: Record<string, unknown>) => vault.queryRecords(params) as Promise<LibraryRecord[]>;
        const res = await readFolder(q, { pathPrefix: folder, tag: "summary", includeFields: true, includeBody: true });
        for (const r of res.rows) got.set(r.id, r);
      } catch { /* one at a time below */ }
    }
    const rest = missing.filter((id) => !got.has(id));
    for (let i = 0; i < rest.length; i += 6) {
      await Promise.all(rest.slice(i, i + 6).map(async (id) => {
        try {
          const r = await vault.getRecord(id) as LibraryRecord | null;
          if (r) got.set(r.id, r);
        } catch { /* said in place, with Try again */ }
      }));
    }
    if (!mounted.current) return;
    // a failed one stays asked: Try again or a refresh asks again, not every change to the library
    const failed = missing.filter((id) => !got.has(id));
    if (failed.length) setSummaryFailed((prev) => new Set([...prev, ...failed]));
    if (!got.size) return;
    setSummaryBodies((prev) => {
      const next = { ...prev };
      for (const r of got.values()) next[r.id] = r;
      return next;
    });
  }, []);

  const openSummaryDrawer = useCallback((title: string, summaries: readonly LibraryRecord[]) => {
    const ids = summaries.map((s) => s.id);
    setSummaryDrawerTitle(title);
    setSummaryDrawerIds(ids);
    setSummaryDrawerOpen(true);
    void ensureSummaryBodies(ids);
  }, [ensureSummaryBodies]);

  // A book's summaries, for its contents (a line under each chapter) and its Summaries tab
  useEffect(() => {
    if (route.view !== "book") return;
    const bundle = lib.bookByKey.get(route.bookId);
    if (!bundle) return;
    const allIds = [
      ...bundle.bookSummaries.map((s) => s.id),
      ...[...bundle.summariesByChapter.values()].flat().map((s) => s.id),
    ];
    void ensureSummaryBodies(allIds, `${stripMd(bundle.book.path)}/`);
  }, [route, lib, ensureSummaryBodies]);

  // Preload cover for active book view
  useEffect(() => {
    if (route.view !== "book") return;
    const bundle = lib.bookByKey.get(route.bookId);
    if (bundle?.coverSrc) ensureCover(bundle.book.id, bundle.coverSrc, true);
  }, [route, lib, ensureCover]);

  const currentBook = route.view === "book" || route.view === "read" ? lib.bookByKey.get(route.bookId) ?? null : null;

  // Where an internal wikilink in a chapter leads (e.g. `[[02 Water|watering]]` or `[[Books/Walden/02 Where I Lived]]`):
  // a chapter, a book or a summary in the library, or nowhere (drawn as plain words: readingBody)
  type LinkEnd = { chapter: LibraryRecord; book: BookBundle } | { book: BookBundle; chapter?: undefined; summary?: undefined }
    | { summary: LibraryRecord; book?: undefined; chapter?: undefined };
  const resolveLink = useCallback((target: string): LinkEnd | null => {
    const clean = normalizeRef(target);
    if (!clean) return null;
    const l = libRef.current;
    const direct = chapterFor(l.chapterByKey, clean);
    if (direct) return direct;
    // relative to the book being read (e.g. `[[02 Water]]`)
    const b = activeReadRef.current ? l.bookByKey.get(activeReadRef.current.bookId) : undefined;
    if (b) {
      const hit = chapterFor(l.chapterByKey, `${stripMd(b.book.path)}/${clean}`)?.chapter
        ?? b.chapters.find((c) => basenameOf(c.path).toLowerCase() === clean.toLowerCase() || chapterDisplayTitle(c).toLowerCase() === clean.toLowerCase());
      if (hit) return { chapter: hit, book: b };
    }
    const bHit = l.bookByKey.get(clean) ?? l.bookByKey.get(clean.toLowerCase());
    if (bHit) return { book: bHit };
    const sHit = l.summaryByKey.get(clean) ?? l.summaryByKey.get(clean.toLowerCase());
    return sHit ? { summary: sHit.summary } : null;
  }, []);
  const followLink = useCallback((target: string) => {
    const end = resolveLink(target);
    if (!end) { if (normalizeRef(target)) toast(`Could not find “${normalizeRef(target)}” in your library.`); return; }
    if (end.chapter) void openChapter(end.book.book.id, end.chapter.id);
    else if (end.book) leaveChapter({ view: "book", bookId: end.book.book.id });
    else openSummaryDrawer(chapterDisplayTitle(end.summary), [end.summary]);
  }, [resolveLink, openChapter, leaveChapter, openSummaryDrawer]);
  // a new function when the library changes, so a chapter's links are drawn again against it
  const linkLeads = useCallback((target: string) => resolveLink(target) !== null, [resolveLink, lib]); // eslint-disable-line react-hooks/exhaustive-deps
  // the same function for the life of the applet: a Note given a new one draws again, and the chapter's Note holds the
  // quote marks, which React must not redraw under
  const followLinkRef = useRef(followLink);
  followLinkRef.current = followLink;
  const handleChapterLink = useCallback((target: string) => followLinkRef.current(target), []);

  // Save a newly marked quote
  const saveNewQuote = async () => {
    if (!draftLocator || !currentBook || !activeChapter || savingQuote) return;
    setSavingQuote(true);
    try {
      const stamp = when.path(Date.now(), true);
      const path = makeQuotePath(currentBook.title, draftLocator.quote, stamp);
      const body = formatQuoteBody(draftLocator.quote, quoteNote);
      const fields: Record<string, unknown> = {
        from: stripMd(activeChapter.path),
        book: stripMd(currentBook.book.path),
        block: draftLocator.block,
        before: draftLocator.before,
        after: draftLocator.after,
      };
      if (currentBook.fields.author) fields.by = currentBook.fields.author;

      const created = await vault.createRecord({ path, body, fields }) as LibraryRecord;
      const fullRec: LibraryRecord = {
        ...created,
        path: created.path || path,
        tags: created.tags?.length ? created.tags : ["quote"],
        fields: { ...fields, ...(created.fields ?? {}) },
        body,
      };
      if (!mounted.current) return;
      setRecords((prev) => (prev ? [fullRec, ...prev] : [fullRec]));
      setQuoteDrawerOpen(false);
      setDraftLocator(null);
      setQuoteNote("");
      setPendingSel(null);
      window.getSelection()?.removeAllRanges();
      toast("Quote saved.");
    } catch (e) {
      toast(`Could not save quote: ${e instanceof Error ? e.message : String(e)}`, { error: true });
    } finally {
      if (mounted.current) setSavingQuote(false);
    }
  };

  // Save edited note on an existing quote
  const saveQuoteNoteEdit = async (q: ParsedQuote) => {
    if (editingQuoteNote === null || savingQuoteEdit) return;
    const base = q.record.updatedAt;
    if (!base) {
      toast("This quote has no version to save against.", { error: true });
      return;
    }
    setSavingQuoteEdit(true);
    try {
      const nextBody = formatQuoteBody(q.text, editingQuoteNote);
      const updated = await vault.updateRecord(q.record.id, { if_updated_at: base, ...(q.record.body_rev ? { if_body_rev: q.record.body_rev } : {}), body: nextBody }) as LibraryRecord;
      if (!mounted.current) return;
      setRecords((prev) => (prev ? prev.map((r) => (r.id === q.record.id ? { ...r, ...updated, body_rev: updated.body_rev, body: nextBody } : r)) : prev));
      setEditingQuoteNote(null);
      toast("Quote note saved.");
    } catch (e) {
      const conflict = (e as { status?: number })?.status === 409;
      if (conflict) void load();
      toast(conflict ? "Someone else changed this quote. Close and open it again." : `Could not save note: ${e instanceof Error ? e.message : String(e)}`, { error: true });
    } finally {
      if (mounted.current) setSavingQuoteEdit(false);
    }
  };

  const openQuoteFromList = useCallback((q: ParsedQuote) => {
    const chHit = q.chapterRef ? (chapterFor(lib.chapterByKey, q.chapterRef)) : undefined;
    if (chHit) {
      void openChapter(chHit.book.book.id, chHit.chapter.id, { focusQuoteId: q.record.id, targetBlock: q.block ?? 1 });
      return;
    }
    const bHit = q.bookRef ? (lib.bookByKey.get(q.bookRef) ?? lib.bookByKey.get(q.bookRef.toLowerCase())) : undefined;
    if (bHit) {
      setRoute({ view: "book", bookId: bHit.book.id });
      setBookTab("quotes");
      toast("Could not locate that chapter; opened the book.");
      return;
    }
    toast("Could not find the chapter for this quote.");
  }, [lib, openChapter, setRoute, setBookTab]);

  // ── Add a book ──
  /** The jobs alone, read again (an upload or a retry changed only them). */
  const loadJobs = useCallback(async () => {
    try {
      const q = (params: Record<string, unknown>) => vault.queryRecords(params) as Promise<LibraryRecord[]>;
      const { rows } = await readFolder(q, { pathPrefix: JOBS_FOLDER, includeFields: true });
      if (mounted.current) setJobs(rows.filter((j) => hasRecordKind(j, "job")));
    } catch { /* the list stays as it was; the next refresh reads it */ }
  }, []);
  const canAdd = typeof vault.upload === "function" && typeof app?.pick === "function";

  // ── texts (T-557) ──
  /** Learn this word (or every word): a Languages word for each lemma not there yet; Languages makes its cards. */
  const learnWords = useCallback(async (places: TextPlace[]): Promise<number> => {
    let made = 0;
    const added = new Set<string>();
    for (const place of places) {
      const rec = textWordRecord(place);
      if (wordKeys.has(rec.key) || added.has(rec.key)) continue;
      try {
        // untyped: Library doesn't claim words (Languages opens them, and gives the type when it makes their cards)
        await vault.createRecord({ path: rec.path, fields: rec.fields, body: rec.body });
        made++;
      } catch (e) {
        // already there (made meanwhile, or by another name for the same path): it is known
        if (!/409|conflict|exists/i.test(String((e as { status?: number })?.status ?? "") + String((e as Error)?.message ?? e))) throw e;
      }
      added.add(rec.key);
    }
    if (mounted.current) setWordKeys((prev) => new Set([...prev, ...added]));
    return made;
  }, [wordKeys]);
  /** A verse's place in his own copy of the book: the chapter, opened at the verse when it can be found. */
  const openBookVerse = useCallback(async (path: string, verse: string) => {
    const hit = lib.chapterByKey.get(stripMd(path)) ?? chapterFor(lib.chapterByKey, stripMd(path));
    if (!hit) { toast("That book isn't in your library."); return; }
    let block: number | null = null;
    try {
      const full = await vault.getRecord(hit.chapter.id) as LibraryRecord | null;
      block = verse ? verseBlock(full?.body ?? "", verse) : null;
    } catch { /* opened at its start */ }
    void openChapter(hit.book.book.id, hit.chapter.id, { targetBlock: block });
  }, [lib, openChapter]);
  /** Fields Library keeps on a text (sitting with a verse), written on the version read. */
  const saveText = useCallback(async (id: string, fields: Record<string, unknown>) => {
    const cur = textRecs.find((r) => r.id === id);
    if (!cur) return;
    const next = await vault.updateRecord(id, { if_updated_at: cur.updatedAt ?? "", fields }) as LibraryRecord;
    if (mounted.current) setTextRecs((prev) => prev.map((r) => (r.id === id ? { ...r, ...next, fields: { ...r.fields, ...fields, ...(next?.fields ?? {}) } } : r)));
  }, [textRecs]);
  /** The file onto job `job`, with its progress shown; then the job waits for an AI. */
  const sendFile = useCallback(async (job: LibraryRecord, file: PickedFile) => {
    setSending((m) => ({ ...m, [job.id]: { name: file.name, sent: 0, size: file.size } }));
    try {
      await vault.upload!(job.id, file, { onProgress: (p) => { if (mounted.current) setSending((m) => ({ ...m, [job.id]: { name: file.name, sent: p.sent, size: p.size } })); } });
      // the file is all there: an AI may take it now (on the version the upload left)
      const fresh = await vault.getRecord(job.id) as LibraryRecord | null;
      if (!fresh?.updatedAt) throw new Error("the job couldn't be read again");
      await vault.updateRecord(job.id, { if_updated_at: fresh.updatedAt, fields: { status: "waiting" } });
    } catch (e) {
      toast(`${file.name} didn't finish: ${e instanceof Error ? e.message : String(e)}. Pick it again to go on.`, { error: true });
    } finally {
      if (mounted.current) setSending((m) => { const n = { ...m }; delete n[job.id]; return n; });
      void loadJobs();
    }
  }, [loadJobs]);

  const addBook = useCallback(async () => {
    let picked: PickedFile[];
    try { picked = await app.pick({ accept: BOOK_FILES, bytes: false }); } catch (e) { toast(`Could not open the picker: ${e instanceof Error ? e.message : String(e)}`, { error: true }); return; }
    const f = picked[0];
    if (!f) return;
    let job: LibraryRecord | null = null;
    const now = new Date();
    try {
      // the same file added twice in a minute: the second is "… 2"
      for (let n = 1; !job; n++) job = await vault.createRecord({
        path: jobPath(f.name, now, n),
        body: `Add *${f.name.replace(/[*_[\]]/g, "")}* to the library.\n\nThe file is attached to this record. Its \`upload\` field lists its pieces in order, each with its SHA-256: join them in that order.\n`,
        // its `job` type comes from the folder (the manifest opens job in Jobs/Library/), as a quote's does
        fields: { do: JOB_DO, kind: "import-book", status: "uploading" },
      }).catch((e: unknown) => { if (n < 4 && (e as { status?: number })?.status === 409) return null; throw e; }) as LibraryRecord | null;
    } catch (e) {
      toast(`Could not add ${f.name}: ${e instanceof Error ? e.message : String(e)}`, { error: true });
      return;
    }
    const made = job;
    setJobs((js) => [made, ...js]);
    await sendFile(made, f);
  }, [sendFile]);

  /** An unfinished upload: the same file picked again goes on from the pieces already there. */
  const resumeJob = useCallback(async (job: LibraryRecord) => {
    const was = jobUpload(job);
    let picked: PickedFile[];
    try { picked = await app.pick({ accept: BOOK_FILES, bytes: false }); } catch (e) { toast(`Could not open the picker: ${e instanceof Error ? e.message : String(e)}`, { error: true }); return; }
    const f = picked[0];
    if (!f) return;
    if (was && (f.name !== was.name || f.size !== was.size)) { toast(`That's another file. Pick ${was.name} to go on.`, { error: true }); return; }
    await sendFile(job, f);
  }, [sendFile]);

  /** A job that couldn't be added, asked again: an AI takes it as a new one. */
  const retryJob = useCallback(async (job: LibraryRecord) => {
    try {
      const fresh = await vault.getRecord(job.id) as LibraryRecord | null;
      if (!fresh?.updatedAt) throw new Error("it couldn't be read again");
      await vault.updateRecord(job.id, { if_updated_at: fresh.updatedAt, fields: { status: "waiting", note: null, by: null } });
    } catch (e) {
      toast(`Could not ask again: ${e instanceof Error ? e.message : String(e)}`, { error: true });
    }
    void loadJobs();
  }, [loadJobs]);

  // one upload at a time: each holds one of the frame's few open calls while it goes
  const busy = Object.keys(sending).length > 0;
  const openJobs = jobs.filter((j) => str(j.fields?.status) !== "done").sort((a, b) => (b.path > a.path ? 1 : -1));

  const shelfFilter = shelfQuery.trim().toLowerCase();
  const visibleBooks = useMemo(() => {
    if (!shelfFilter) return lib.books;
    return lib.books.filter((b) => {
      const hay = [b.title, b.fields.author, b.fields.translator, b.fields.status, b.fields.kind, ...b.chapters.map(chapterDisplayTitle)]
        .join(" ")
        .toLowerCase();
      return hay.includes(shelfFilter);
    });
  }, [lib.books, shelfFilter]);

  const readingNow = useMemo(
    () => visibleBooks.filter((b) => b.fields.status === "reading" || (Boolean(b.fields.at) && b.fields.status !== "read")),
    [visibleBooks],
  );

  const quoteFilter = quotesQuery.trim().toLowerCase();
  const quotesByBookGroups = useMemo(() => {
    const filteredQuotes = !quoteFilter
      ? lib.quotes
      : lib.quotes.filter((q) => {
        const chHit = chapterFor(lib.chapterByKey, q.chapterRef);
        const bHit = chHit?.book ?? lib.bookByKey.get(q.bookRef) ?? lib.bookByKey.get(q.bookRef.toLowerCase());
        const hay = [q.text, q.note, q.by, bHit?.title ?? basenameOf(q.bookRef), chHit ? chapterDisplayTitle(chHit.chapter) : basenameOf(q.chapterRef)]
          .join(" ")
          .toLowerCase();
        return hay.includes(quoteFilter);
      });

    const map = new Map<string, { title: string; book: BookBundle | null; quotes: ParsedQuote[] }>();
    for (const q of filteredQuotes) {
      const chHit = chapterFor(lib.chapterByKey, q.chapterRef);
      const bHit = chHit?.book ?? lib.bookByKey.get(q.bookRef) ?? lib.bookByKey.get(q.bookRef.toLowerCase()) ?? null;
      const key = bHit?.book.id ?? (q.bookRef.toLowerCase() || "__other__");
      const title = bHit?.title ?? (q.bookRef ? bookTitleOf(q.bookRef) : "Other quotes");
      const entry = map.get(key) ?? { title, book: bHit, quotes: [] };
      entry.quotes.push(q);
      map.set(key, entry);
    }
    return [...map.values()];
  }, [lib, quoteFilter]);

  // ── Render: READ VIEW ──
  const openText = route.view === "text" ? texts.find((t) => t.id === route.textId) ?? null : null;
  if (openText) {
    return (
      <>
        <style>{STYLES}</style>
        <TextView key={openText.id} text={openText} texts={texts} known={wordKeys} today={when.stamp(Date.now()).slice(0, 10)}
          onBack={() => setRoute({ view: "home" })} onLearn={learnWords} onOpenBook={(p, v) => void openBookVerse(p, v)}
          onSaved={(f) => saveText(openText.id, f)} />
      </>
    );
  }

  if (route.view === "read" && currentBook) {
    const chapter = activeChapter && activeChapter.id === route.chapterId
      ? activeChapter
      : (lib.chapterByKey.get(route.chapterId)?.chapter ?? null);
    const chTitle = chapter ? chapterDisplayTitle(chapter) : "Chapter";

    // Ordered readable chapters for Previous / Next navigation
    const idx = currentBook.chapters.findIndex((c) => c.id === route.chapterId);
    const prevCh = idx > 0 ? currentBook.chapters[idx - 1] : null;
    const nextCh = idx >= 0 && idx + 1 < currentBook.chapters.length ? currentBook.chapters[idx + 1] : null;

    // Summaries for this chapter (or its part / book as fallback)
    const chSummaries = chapter ? (currentBook.summariesByChapter.get(chapter.id) ?? []) : [];
    const partRef = chapter ? normalizeRef(chapter.fields?.part) : "";
    const partHit = partRef ? (chapterFor(lib.chapterByKey, partRef)) : undefined;
    const partSummaries = partHit ? (currentBook.summariesByChapter.get(partHit.chapter.id) ?? []) : [];
    const availableSummaries = chSummaries.length ? chSummaries : (partSummaries.length ? partSummaries : currentBook.bookSummaries);
    const summaryLabel = chSummaries.length ? "Chapter summary" : (partSummaries.length ? "Part summary" : "Book summary");

    const chapterKey = chapter ? stripMd(chapter.path).toLowerCase() : "";
    const chapterQuotes = currentBook.quotes.filter(
      (q) => q.chapterRef.toLowerCase() === chapterKey || q.chapterRef === chapter?.id
        || (!!chapter && chapterFor(lib.chapterByKey, q.chapterRef)?.chapter.id === chapter.id),
    );
    const viewedQuote = viewedQuoteId ? lib.quoteByKey.get(viewedQuoteId) ?? null : null;

    return (
      <>
        <style>{STYLES}</style>
        <Page
          title={chTitle}
          kicker={currentBook.title}
          back={{ label: currentBook.title, onPress: () => leaveChapter({ view: "book", bookId: currentBook.book.id }) }}
          aside={(
            <>
              {availableSummaries.length > 0 && (
                <Button small onClick={() => openSummaryDrawer(summaryLabel, availableSummaries)}>Summary</Button>
              )}
              {chapterQuotes.length > 0 && (
                <Button small kind="quiet" onClick={() => setChapterQuotesOpen(true)}>
                  Quotes · {chapterQuotes.length}
                </Button>
              )}
            </>
          )}
          onRefresh={async () => {
            await load();
            await openChapter(currentBook.book.id, route.chapterId, { focusQuoteId: route.focusQuoteId, targetBlock: stoppedBlockRef.current, fresh: true });
          }}
        >
          {chapterError ? (
            <Problem error={chapterError} onRetry={() => void openChapter(currentBook.book.id, route.chapterId)}>
              Could not open this chapter.
            </Problem>
          ) : chapterLoading && !chapter?.body ? (
            <Loading>Opening chapter…</Loading>
          ) : chapter ? (
            <>
              <ChapterProse
                chapter={chapter}
                quotes={chapterQuotes}
                focusQuoteId={route.focusQuoteId}
                targetBlock={route.targetBlock}
                onLink={handleChapterLink}
                linkLeads={linkLeads}
                onOpenQuote={(qid) => { setEditingQuoteNote(null); setViewedQuoteId(qid); }}
                onSelection={setPendingSel}
                onActiveBlock={(blk) => { stoppedBlockRef.current = blk; }}
              />
              {(prevCh || nextCh) && (
                <div className="lib-chapter-nav">
                  {prevCh ? (
                    <Button small onClick={() => void openChapter(currentBook.book.id, prevCh.id)}>
                      ← {chapterDisplayTitle(prevCh)}
                    </Button>
                  ) : <span />}
                  {nextCh ? (
                    <Button small kind="primary" onClick={() => {
                      // on to the next chapter: that is where you are now, from its start
                      activeReadRef.current = null;
                      persistReadingPosition({ bookId: currentBook.book.id, chapterPath: nextCh.path, block: 1 });
                      void openChapter(currentBook.book.id, nextCh.id);
                    }}>
                      {chapterDisplayTitle(nextCh)} →
                    </Button>
                  ) : <span />}
                </div>
              )}
            </>
          ) : (
            <Empty>This chapter is not in your library.</Empty>
          )}

          {pendingSel && !quoteDrawerOpen && (
            <div className="lib-sel-bar">
              <span className="lib-sel-preview">“{pendingSel.quote}”</span>
              <Button
                kind="primary"
                small
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setDraftLocator(pendingSel);
                  setQuoteNote("");
                  setQuoteDrawerOpen(true);
                }}
              >
                Quote
              </Button>
              <Button
                kind="quiet"
                small
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setPendingSel(null);
                  window.getSelection()?.removeAllRanges();
                }}
              >
                Cancel
              </Button>
            </div>
          )}

          {/* Mark quote drawer */}
          <Drawer
            open={quoteDrawerOpen}
            onClose={() => { setQuoteDrawerOpen(false); setDraftLocator(null); }}
            title="Mark quote"
          >
            {draftLocator && (
              <>
                <p className="lib-summary-meta">{chTitle} · ¶ {draftLocator.block}</p>
                <div className="lib-quote-preview">“{draftLocator.quote}”</div>
                <Write
                  label="Note (optional)"
                  labelled
                  placeholder="Add a note about this passage, or save it as is…"
                  value={quoteNote}
                  onChange={setQuoteNote}
                  onSend={saveNewQuote}
                  send={savingQuote ? "Saving…" : "Save quote"}
                  canSend={!savingQuote}
                  busy={savingQuote}
                >
                  <Button kind="quiet" onClick={() => { setQuoteDrawerOpen(false); setDraftLocator(null); }}>Cancel</Button>
                </Write>
              </>
            )}
          </Drawer>

          {/* View / edit existing marked quote drawer */}
          <Drawer
            open={viewedQuote !== null}
            onClose={() => { setViewedQuoteId(null); setEditingQuoteNote(null); }}
            title="Marked quote"
          >
            {viewedQuote && (
              <>
                <p className="lib-summary-meta">
                  {chTitle}
                  {viewedQuote.block ? ` · ¶ ${viewedQuote.block}` : ""}
                  {viewedQuote.record.createdAt || viewedQuote.record.updatedAt
                    ? ` · ${when.short(viewedQuote.record.createdAt ?? viewedQuote.record.updatedAt)}`
                    : ""}
                </p>
                <div className="lib-quote-preview">“{viewedQuote.text}”</div>
                {editingQuoteNote !== null ? (
                  <Write
                    label="Your note"
                    labelled
                    placeholder="Write a note…"
                    value={editingQuoteNote}
                    onChange={setEditingQuoteNote}
                    onSend={() => saveQuoteNoteEdit(viewedQuote)}
                    send={savingQuoteEdit ? "Saving…" : "Save note"}
                    canSend={!savingQuoteEdit}
                    busy={savingQuoteEdit}
                  >
                    <Button kind="quiet" onClick={() => setEditingQuoteNote(null)}>Cancel</Button>
                  </Write>
                ) : (
                  <>
                    {viewedQuote.note && <p className="lib-quote-note">{viewedQuote.note}</p>}
                    <div className="pa-actions">
                      <Button small onClick={() => setEditingQuoteNote(viewedQuote.note)}>
                        {viewedQuote.note ? "Edit note" : "Add note"}
                      </Button>
                      <Button
                        small
                        kind="quiet"
                        onClick={async () => {
                          const ok = await app.copy(`“${viewedQuote.text}” — ${currentBook.title}${viewedQuote.note ? `\n\n${viewedQuote.note}` : ""}`);
                          toast(ok ? "Copied quote." : "Could not copy.", { error: !ok });
                        }}
                      >
                        Copy
                      </Button>
                    </div>
                  </>
                )}
              </>
            )}
          </Drawer>

          {/* Summary drawer (a tap away while reading) */}
          <Drawer
            open={summaryDrawerOpen}
            onClose={() => setSummaryDrawerOpen(false)}
            title={summaryDrawerTitle}
          >
            {summaryDrawerIds.map((sid) => {
              const rec = summaryBodies[sid] ?? records?.find((r) => r.id === sid);
              if (!rec) return null;
              const by = str(rec.fields?.by);
              const made = str(rec.fields?.made);
              return (
                <div key={sid} className="lib-summary-block">
                  {(by || made) && (
                    <p className="lib-summary-meta">
                      {[by ? `By ${by}` : "", made ? when.short(made) : ""].filter(Boolean).join(" · ")}
                    </p>
                  )}
                  {rec.body !== undefined
                    ? <Note id={rec.id} body={rec.body} path={rec.path} tags={rec.tags} fields={rec.fields} onLink={handleChapterLink} />
                    : summaryFailed.has(rec.id)
                      ? <Problem error={null} onRetry={() => void ensureSummaryBodies([rec.id], undefined, true)}>Could not open this summary.</Problem>
                      : <Loading>Opening summary…</Loading>}
                </div>
              );
            })}
          </Drawer>

          {/* Quotes in this chapter drawer */}
          <Drawer
            open={chapterQuotesOpen}
            onClose={() => setChapterQuotesOpen(false)}
            title={`Quotes in ${chTitle}`}
          >
            <List
              label={`Quotes in ${chTitle}`}
              hideLabel
              rows={chapterQuotes.map((q) => ({
                key: q.record.id,
                title: `“${q.text.length > 110 ? `${q.text.slice(0, 109).trimEnd()}…` : q.text}”`,
                meta: q.note || undefined,
                aside: q.block ? `¶ ${q.block}` : undefined,
                onPress: () => {
                  setChapterQuotesOpen(false);
                  setRoute({ view: "read", bookId: currentBook.book.id, chapterId: route.chapterId, focusQuoteId: q.record.id, targetBlock: q.block ?? 1 });
                },
              }))}
            />
          </Drawer>
        </Page>
      </>
    );
  }

  // ── Render: BOOK VIEW ──
  if (route.view === "book" && currentBook) {
    const coverUrl = currentBook.coverSrc ? coverUrls[`${currentBook.book.id}|${currentBook.coverSrc}`] : undefined;
    const stopped = parseReadingAt(currentBook.fields.at);
    const stoppedHit = stopped
      ? (chapterFor(lib.chapterByKey, stopped.chapterRef))
      : undefined;
    const partIds = new Set(currentBook.groups.map((g) => g.part?.id).filter((id): id is string => Boolean(id)));
    const chapterCount = currentBook.chapters.filter((c) => !partIds.has(c.id)).length || currentBook.chapters.length;
    const firstChapter = currentBook.chapters.find((c) => !partIds.has(c.id)) ?? currentBook.chapters[0] ?? null;
    const resumeTarget = stoppedHit?.chapter ?? firstChapter;
    const totalWords = currentBook.chapters.reduce((sum, c) => sum + (num(c.fields?.words) ?? 0), 0);

    const allSummaries: { summary: LibraryRecord; targetTitle: string; chapter: LibraryRecord | null }[] = [
      ...currentBook.bookSummaries.map((s) => ({ summary: s, targetTitle: chapterDisplayTitle(s) || currentBook.title, chapter: null })),
      ...currentBook.chapters.flatMap((ch) =>
        (currentBook.summariesByChapter.get(ch.id) ?? []).map((s) => ({ summary: s, targetTitle: chapterDisplayTitle(ch), chapter: ch })),
      ),
    ];

    return (
      <>
        <style>{STYLES}</style>
        <Page
          title={currentBook.title}
          kicker={currentBook.fields.author || "Book"}
          back={{ label: "Shelf", onPress: () => setRoute({ view: "home" }) }}
          aside={<Button small onClick={() => setDetailsDrawerOpen(true)}>Details</Button>}
          onRefresh={load}
        >
          <div className="lib-book-hero">
            <BookCover
              title={currentBook.title}
              author={currentBook.fields.author}
              url={coverUrl}
              size="hero"
              want={currentBook.coverSrc ? () => ensureCover(currentBook.book.id, currentBook.coverSrc, true) : undefined}
            />
            <div className="lib-book-hero-body">
              <div className="lib-book-stats">
                <span>{currentBook.fields.status}</span>
                {currentBook.fields.translator && <span>Tr. {currentBook.fields.translator}</span>}
                <span>{chapterCount} {chapterCount === 1 ? "chapter" : "chapters"}</span>
                {totalWords > 0 && <span>{totalWords.toLocaleString()} words</span>}
                {currentBook.quotes.length > 0 && <span>{currentBook.quotes.length} {currentBook.quotes.length === 1 ? "quote" : "quotes"}</span>}
              </div>
              {stoppedHit && (
                <p className="lib-muted">
                  Stopped at {chapterDisplayTitle(stoppedHit.chapter)}{stopped && stopped.block > 1 ? ` · ¶ ${stopped.block}` : ""}
                </p>
              )}
              <div className="pa-actions">
                {resumeTarget && (
                  <Button
                    kind="primary"
                    onClick={() => void openChapter(currentBook.book.id, resumeTarget.id, { targetBlock: stoppedHit ? (stopped?.block ?? 1) : 1 })}
                  >
                    {stoppedHit ? "Continue reading" : "Start reading"}
                  </Button>
                )}
                {currentBook.bookSummaries.length > 0 && (
                  <Button onClick={() => openSummaryDrawer("Book summary", currentBook.bookSummaries)}>
                    Book summary
                  </Button>
                )}
              </div>
            </div>
          </div>

          <Tabs
            label="Book sections"
            current={bookTab}
            onChange={(k) => setBookTab(k as BookTab)}
            tabs={[
              { key: "contents", label: "Contents", count: chapterCount },
              { key: "summaries", label: "Summaries", count: allSummaries.length },
              { key: "quotes", label: "Quotes", count: currentBook.quotes.length },
            ]}
          />

          {bookTab === "contents" && (
            currentBook.chapters.length === 0 ? (
              <Empty>No chapters in this book yet.</Empty>
            ) : (
              currentBook.groups.map((grp, gi) => {
                const groupChapters = grp.part ? [grp.part, ...grp.chapters] : grp.chapters;
                return (
                  <List
                    key={grp.part?.id ?? `g-${gi}`}
                    label={grp.title || (gi === 0 ? "Contents" : "Contents, continued")}
                    hideLabel={!grp.title && (currentBook.groups.length === 1 || gi > 0)}
                    rows={groupChapters.map((ch) => {
                      const isPart = grp.part?.id === ch.id;
                      const chKey = stripMd(ch.path).toLowerCase();
                      const chQuotes = currentBook.quotes.filter((q) => q.chapterRef.toLowerCase() === chKey || q.chapterRef === ch.id
                        || chapterFor(lib.chapterByKey, q.chapterRef)?.chapter.id === ch.id);
                      const chSums = currentBook.summariesByChapter.get(ch.id) ?? [];
                      const sumBody = chSums[0] ? (summaryBodies[chSums[0].id]?.body ?? chSums[0].body) : "";
                      const sumPreview = markdownPreview(sumBody, 120);
                      const words = num(ch.fields?.words);
                      const isHere = stoppedHit?.chapter.id === ch.id;
                      return {
                        key: ch.id,
                        title: isPart ? "Part opening" : chapterDisplayTitle(ch),
                        meta: sumPreview || (chSums.length ? "Summary available" : undefined),
                        aside: words ? `${words.toLocaleString()} w` : (chSums.length ? "Summary" : undefined),
                        badge: chQuotes.length > 0 ? chQuotes.length : undefined,
                        strong: isHere,
                        current: isHere,
                        under: isHere ? `Where you stopped${stopped && stopped.block > 1 ? ` · ¶ ${stopped.block}` : ""}` : undefined,
                        onPress: () => void openChapter(currentBook.book.id, ch.id, { targetBlock: isHere ? (stopped?.block ?? 1) : 1 }),
                      };
                    })}
                  />
                );
              })
            )
          )}

          {bookTab === "summaries" && (
            allSummaries.length === 0 ? (
              <Empty>No summaries for this book yet.</Empty>
            ) : (
              allSummaries.map(({ summary, targetTitle, chapter }) => {
                const full = summaryBodies[summary.id] ?? summary;
                const by = str(full.fields?.by);
                const made = str(full.fields?.made);
                return (
                  <div key={summary.id} className="lib-summary-block">
                    <div className="lib-summary-head">
                      <span className="lib-summary-title">{targetTitle}</span>
                      {chapter && (
                        <Button small kind="quiet" onClick={() => void openChapter(currentBook.book.id, chapter.id)}>
                          Read chapter
                        </Button>
                      )}
                    </div>
                    {(by || made) && (
                      <p className="lib-summary-meta">
                        {[by ? `By ${by}` : "", made ? when.short(made) : ""].filter(Boolean).join(" · ")}
                      </p>
                    )}
                    {full.body !== undefined
                      ? <Note id={full.id} body={full.body} path={full.path} tags={full.tags} fields={full.fields} onLink={handleChapterLink} />
                      : summaryFailed.has(full.id)
                        ? <Problem error={null} onRetry={() => void ensureSummaryBodies([full.id], undefined, true)}>Could not open this summary.</Problem>
                        : <Loading>Opening summary…</Loading>}
                  </div>
                );
              })
            )
          )}

          {bookTab === "quotes" && (
            currentBook.quotes.length === 0 ? (
              <Empty>No quotes marked in this book yet. Select text while reading to mark one.</Empty>
            ) : (
              <List
                label={`Quotes · ${currentBook.quotes.length}`}
                hideLabel
                rows={currentBook.quotes.map((q) => {
                  const chHit = chapterFor(lib.chapterByKey, q.chapterRef);
                  const place = [
                    chHit ? chapterDisplayTitle(chHit.chapter) : basenameOf(q.chapterRef),
                    q.block ? `¶ ${q.block}` : "",
                  ].filter(Boolean).join(" · ");
                  return {
                    key: q.record.id,
                    title: `“${q.text}”`,
                    meta: [q.note, place].filter(Boolean).join(" — "),
                    aside: when.short(q.record.createdAt ?? q.record.updatedAt),
                    onPress: () => openQuoteFromList(q),
                  };
                })}
              />
            )
          )}

          {/* Book Details Drawer (status, rating, finished, metadata) */}
          <Drawer open={detailsDrawerOpen} onClose={() => setDetailsDrawerOpen(false)} title="Book details">
            <Fields
              label="Book details"
              fields={[
                { name: "status", label: "Status", kind: "choice", choices: BOOK_STATUSES, value: currentBook.fields.status },
                { name: "rating", label: "Rating", kind: "number", value: currentBook.fields.rating },
                { name: "finished", label: "Finished", kind: "date", value: currentBook.fields.finished || null },
                { name: "author", label: "Author", kind: "text", value: currentBook.fields.author, readOnly: true },
                ...(currentBook.fields.translator ? [{ name: "translator", label: "Translator", kind: "text" as const, value: currentBook.fields.translator, readOnly: true }] : []),
                ...(currentBook.fields.language ? [{ name: "language", label: "Language", kind: "text" as const, value: currentBook.fields.language, readOnly: true }] : []),
                ...(currentBook.fields.kind ? [{ name: "kind", label: "Kind", kind: "choice" as const, choices: BOOK_KINDS, value: currentBook.fields.kind, readOnly: true }] : []),
                ...(currentBook.fields.rights ? [{ name: "rights", label: "Rights", kind: "text" as const, value: currentBook.fields.rights, readOnly: true }] : []),
                ...(currentBook.fields.source ? [{ name: "source", label: "Source", kind: "text" as const, value: currentBook.fields.source, readOnly: true }] : []),
              ]}
              onSave={async (name, value) => {
                const patch: Record<string, unknown> = { [name]: value };
                if (name === "status" && value === "read" && !currentBook.fields.finished) {
                  patch.finished = when.stamp(Date.now()).slice(0, 10);
                }
                if (await patchBookFields(currentBook.book.id, patch)) toast("Updated book.");
              }}
            />
          </Drawer>

          {/* Book Summary Drawer */}
          <Drawer open={summaryDrawerOpen} onClose={() => setSummaryDrawerOpen(false)} title={summaryDrawerTitle}>
            {summaryDrawerIds.map((sid) => {
              const rec = summaryBodies[sid] ?? records?.find((r) => r.id === sid);
              if (!rec) return null;
              return (
                <div key={sid} className="lib-summary-block">
                  {rec.body !== undefined
                    ? <Note id={rec.id} body={rec.body} path={rec.path} tags={rec.tags} fields={rec.fields} onLink={handleChapterLink} />
                    : summaryFailed.has(rec.id)
                      ? <Problem error={null} onRetry={() => void ensureSummaryBodies([rec.id], undefined, true)}>Could not open this summary.</Problem>
                      : <Loading>Opening summary…</Loading>}
                </div>
              );
            })}
          </Drawer>
        </Page>
      </>
    );
  }

  // ── Render: HOME (SHELF & QUOTES) ──
  return (
    <>
      <style>{STYLES}</style>
      <Page
        title="Library"
        wide={homeTab === "shelf"}
        onRefresh={load}
      >
        <Tabs
          label="Library views"
          current={homeTab}
          onChange={(k) => setHomeTab(k as HomeTab)}
          tabs={[
            { key: "shelf", label: "Shelf", count: lib.books.length },
            ...(texts.length ? [{ key: "texts", label: "Texts", count: texts.length }] : []),
            { key: "quotes", label: "Quotes", count: lib.quotes.length },
          ]}
        />

        {capped && !error && (
          <p className="lib-summary-meta">Your library has more than 5,000 records in one folder; only the first 5,000 are shown.</p>
        )}
        {error ? (
          <Problem error={error} onRetry={load}>Could not read your library.</Problem>
        ) : records === null ? (
          <Loading>Opening your library…</Loading>
        ) : homeTab === "shelf" ? (
          <>
            {canAdd && (
              <div className="pa-actions lib-add">
                <Button kind="primary" disabled={busy} onClick={() => void addBook()}>Add a book</Button>
              </div>
            )}
            {openJobs.length > 0 && (
              <section className="lib-shelf-section" aria-label="Being added">
                <p className="lib-section-label">Being added</p>
                {openJobs.map((j) => {
                  const up = jobUpload(j);
                  const now = sending[j.id];
                  const name = now?.name ?? up?.name ?? basenameOf(j.path);
                  return (
                    <Card key={j.id}>
                      <div className="lib-job">
                        <p className="lib-job-name">{name}</p>
                        <p className="lib-muted">{jobLine(j, now)}</p>
                        {now && <progress max={now.size || 1} value={now.sent} aria-label={`Uploading ${name}`} />}
                        {!now && str(j.fields?.status) === "uploading" && canAdd && (
                          <div className="pa-actions"><Button small disabled={busy} onClick={() => void resumeJob(j)}>Pick it again</Button></div>
                        )}
                        {str(j.fields?.status) === "failed" && (
                          <div className="pa-actions"><Button small onClick={() => void retryJob(j)}>Try again</Button></div>
                        )}
                      </div>
                    </Card>
                  );
                })}
              </section>
            )}
            {lib.books.length > 0 && (
              <Search
                label="Search books"
                placeholder="Search books, authors, chapters"
                value={shelfQuery}
                onChange={setShelfQuery}
                onSearch={setShelfQuery}
                live={150}
              />
            )}

            {visibleBooks.length === 0 ? (shelfFilter || !openJobs.length) && (
              <Empty>
                {shelfFilter
                  ? `No books match “${shelfQuery}”.`
                  : canAdd ? "No books yet. Add one: an epub or a PDF." : "No books in Books/ yet. Import a book into your vault to see it on the shelf."}
              </Empty>
            ) : (
              <>
                {readingNow.length > 0 && !shelfFilter && (
                  <section className="lib-shelf-section" aria-label="Reading now">
                    <p className="lib-section-label">Reading now</p>
                    <div className="lib-reading-grid">
                      {readingNow.map((b) => {
                        const coverUrl = b.coverSrc ? coverUrls[`${b.book.id}|${b.coverSrc}`] : undefined;
                        const stopped = parseReadingAt(b.fields.at);
                        const stoppedCh = stopped
                          ? (chapterFor(lib.chapterByKey, stopped.chapterRef))?.chapter
                          : undefined;
                        const firstCh = b.chapters.find((c) => !b.groups.some((g) => g.part?.id === c.id)) ?? b.chapters[0];
                        const resumeCh = stoppedCh ?? firstCh;
                        return (
                          <Card key={b.book.id}>
                            <div className="lib-reading-card">
                              <BookCover
                                title={b.title}
                                author={b.fields.author}
                                url={coverUrl}
                                want={b.coverSrc ? () => ensureCover(b.book.id, b.coverSrc, true) : undefined}
                              />
                              <div className="lib-reading-meta">
                                <p className="lib-reading-title">{b.title}</p>
                                {b.fields.author && <p className="lib-muted">{b.fields.author}</p>}
                                {stoppedCh && (
                                  <p className="lib-muted">
                                    Stopped at {chapterDisplayTitle(stoppedCh)}{stopped && stopped.block > 1 ? ` · ¶ ${stopped.block}` : ""}
                                  </p>
                                )}
                                <div className="pa-actions">
                                  {resumeCh && (
                                    <Button
                                      kind="primary"
                                      small
                                      onClick={() => void openChapter(b.book.id, resumeCh.id, { targetBlock: stoppedCh ? (stopped?.block ?? 1) : 1 })}
                                    >
                                      Continue
                                    </Button>
                                  )}
                                  <Button
                                    small
                                    onClick={() => { setBookTab("contents"); setRoute({ view: "book", bookId: b.book.id }); }}
                                  >
                                    Contents
                                  </Button>
                                </div>
                              </div>
                            </div>
                          </Card>
                        );
                      })}
                    </div>
                  </section>
                )}

                <section className="lib-shelf-section" aria-label="All books">
                  <p className="lib-section-label">
                    {shelfFilter ? `Matches · ${visibleBooks.length}` : `Shelf · ${visibleBooks.length}`}
                  </p>
                  <div className="lib-shelf-grid">
                    {visibleBooks.map((b) => {
                      const coverUrl = b.coverSrc ? coverUrls[`${b.book.id}|${b.coverSrc}`] : undefined;
                      const openBook = () => {
                        setBookTab("contents");
                        setRoute({ view: "book", bookId: b.book.id });
                      };
                      return (
                        <div
                          key={b.book.id}
                          role="button"
                          tabIndex={0}
                          className="lib-book-card"
                          aria-label={b.title}
                          onClick={openBook}
                          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openBook(); } }}
                        >
                          <BookCover
                            title={b.title}
                            author={b.fields.author}
                            url={coverUrl}
                            want={b.coverSrc ? () => ensureCover(b.book.id, b.coverSrc) : undefined}
                          />
                          <span className="lib-book-card-title">{b.title}</span>
                          {b.fields.author && <span className="lib-book-card-author">{b.fields.author}</span>}
                          <span className="lib-book-card-status">
                            {[
                              b.fields.status,
                              b.quotes.length ? `${b.quotes.length} ${b.quotes.length === 1 ? "quote" : "quotes"}` : "",
                            ].filter(Boolean).join(" · ")}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </section>
              </>
            )}
          </>
        ) : homeTab === "texts" && texts.length ? (
          <section className="lib-texts" aria-label="Texts">
            <p className="lib-muted">Prayers and verses you practise: chant along, take them word by word, or sit with one verse.</p>
            <List label="Texts" hideLabel rows={texts.map((t) => ({
              key: t.id,
              title: t.title,
              meta: <>
                <span className="lib-text-first" lang={t.script === "deva" ? "sa-Deva" : t.script === "hebr" ? "he" : undefined} dir={t.dir}>{t.verses[0]?.lines[0]?.text || t.verses[0]?.lines[0]?.translit}</span>
                <span className="lib-text-meta">{[languageName(t.language), `${t.verses.length} ${t.verses.length === 1 ? "verse" : "verses"}`, sitDay(t.sit, when.stamp(Date.now()).slice(0, 10)) ? "sitting with a verse" : ""].filter(Boolean).join(" · ")}</span>
              </>,
              onPress: () => setRoute({ view: "text", textId: t.id }),
            }))} />
          </section>
        ) : (
          <>
            {lib.quotes.length > 0 && (
              <Search
                label="Search quotes"
                placeholder="Search quotes, notes, books"
                value={quotesQuery}
                onChange={setQuotesQuery}
                onSearch={setQuotesQuery}
                live={150}
              />
            )}

            {quotesByBookGroups.length === 0 ? (
              <Empty>
                {quoteFilter
                  ? `No quotes match “${quotesQuery}”.`
                  : "No quotes yet. Select any passage while reading a chapter to mark it."}
              </Empty>
            ) : (
              quotesByBookGroups.map((grp) => (
                <List
                  key={grp.book?.book.id ?? grp.title}
                  label={`${grp.title} · ${grp.quotes.length}`}
                  rows={grp.quotes.map((q) => {
                    const chHit = chapterFor(lib.chapterByKey, q.chapterRef);
                    const place = [
                      chHit ? chapterDisplayTitle(chHit.chapter) : basenameOf(q.chapterRef),
                      q.block ? `¶ ${q.block}` : "",
                    ].filter(Boolean).join(" · ");
                    return {
                      key: q.record.id,
                      title: `“${q.text}”`,
                      meta: [q.note, place].filter(Boolean).join(" — "),
                      aside: when.short(q.record.createdAt ?? q.record.updatedAt),
                      onPress: () => openQuoteFromList(q),
                    };
                  })}
                />
              ))
            )}
          </>
        )}
      </Page>
    </>
  );
}
