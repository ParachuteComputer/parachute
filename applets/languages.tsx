// Languages: a daily language coach, the Fluent Forever way (Gabriel Wyner), starting with Spanish and Sanskrit: a
// word with a picture instead of a translation, its sound to hear and repeat, a memory of the learner's own, and a
// schedule that learns how they forget (FSRS). Today says what to study and why (docs/design/LANGUAGES.md).
// The records (WEB.md §1, the Languages pack, src/kit/packs/languages.json):
//   word  Words/<Language>/<word>       language, translit, gloss, grammar, memory, from (the verse, a link), cue,
//                                       picture, sound (and sound_by, sound_text: whoever made it), attempt (the
//                                       learner's own recording, kept on Keep), at and form (its place in a text
//                                       he practises, verse.line.word, and how it stands there); the body carries the picture
//   card  Cards/<Language>/<word> <ask> word (a link), ask, language, state, due, interval, stability, difficulty,
//                                       reps, lapses, last_reviewed, reviews (review history lines, oldest first); the
//                                       body keeps the same review lines (and any notes) as readable markdown
//   list  Lists/<Language>              a word list, one a line, commonest first: where new words come from
// A word gets its cards whenever this applet sees it without them: one added here, by Library ("Learn this word", in a
// text he practises: Texts/, read here for the line on a card's back and to order new words) or by Uni. A review writes the schedule (FSRS-6) to the card and a line to its body. A card SM-2 scheduled before is
// replayed from its lines on read, and written as FSRS's at its next review.
// The block between the "pure" markers is tested as written (src/languages/*.test.ts): keep it free of the kit.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  app, Button, Card, Days, Drawer, Empty, Field, Fields, Link, List, Loading, onBack, onOpen, Page, Problem,
  ready, Record as VoiceRecord, Search, Tabs, toast, useSaved, vault, when, Write, type AppletRecord, type AppletVault,
} from "parachute";

// ── pure ──

export type Rating = "again" | "hard" | "good" | "easy";
export type CardState = "new" | "learning" | "review" | "relearning";
export type Ask = "picture-to-word" | "word-to-meaning" | "script" | "sound";

// FSRS-6, ported from ts-fsrs 6.0.1 (https://github.com/open-spaced-repetition/ts-fsrs, MIT License, Copyright (c)
// 2026 Open Spaced Repetition): its default weights and its memory model, formula for formula, so a card's stability
// (the days until recall falls to 90%) and difficulty are what the package would give (src/languages/fsrs.test.ts
// holds the port to the package's own output). An applet can import nothing, so the formulas live here.
export const FSRS_WEIGHTS: readonly number[] = [0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796, 1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542];
/** The chance of recall each review aims for (FSRS's default). */
export const RETENTION = 0.9;
const W = FSRS_WEIGHTS;
const S_MIN = 0.001, S_MAX = 36_500;
const MAX_INTERVAL = 36_500;
const roundTo = (n: number, places: number) => { const f = 10 ** places; return Math.round(n * f) / f; };
const clamp = (n: number, lo: number, hi: number) => Math.min(Math.max(n, lo), hi);
const DECAY = -W[20];
const FACTOR = roundTo(Math.exp(Math.log(0.9) / DECAY) - 1, 8);
const GRADE: Record<Rating, 1 | 2 | 3 | 4> = { again: 1, hard: 2, good: 3, easy: 4 };
export type Memory = { stability: number; difficulty: number };

/** The chance of recall `t` days after a review that left stability `s`. */
export const forgettingCurve = (t: number, s: number) => roundTo(Math.pow(1 + (FACTOR * t) / s, DECAY), 8);
/** The days until recall falls to RETENTION, at least one. */
export const fsrsInterval = (s: number) => Math.min(MAX_INTERVAL, Math.max(Math.round((s / FACTOR) * (Math.pow(RETENTION, 1 / DECAY) - 1)), 1));
const initDifficulty = (g: number) => roundTo(W[4] - Math.exp((g - 1) * W[5]) + 1, 8);

/** The memory after a review of grade `g` (1 Again … 4 Easy), `t` days after the last (none: the first). */
export function fsrsStep(m: Memory | null, t: number, g: 1 | 2 | 3 | 4): Memory {
  if (!m || (m.stability === 0 && m.difficulty === 0)) return { difficulty: clamp(initDifficulty(g), 1, 10), stability: clamp(W[g - 1], S_MIN, S_MAX) };
  const { stability: s, difficulty: d } = m;
  const r = forgettingCurve(t, s);
  let next: number;
  if (t === 0) {
    const sinc = Math.pow(s, -W[19]) * Math.exp(W[17] * (g - 3 + W[18]));
    next = roundTo(clamp(s * (g >= 2 ? Math.max(sinc, 1) : sinc), S_MIN, S_MAX), 8);
  } else if (g === 1) {
    const forget = roundTo(clamp(W[11] * Math.pow(d, -W[12]) * (Math.pow(s + 1, W[13]) - 1) * Math.exp((1 - r) * W[14]), S_MIN, S_MAX), 8);
    next = clamp(roundTo(s / Math.exp(W[17] * W[18]), 8), S_MIN, forget);
  } else {
    next = roundTo(clamp(s * (1 + Math.exp(W[8]) * (11 - d) * Math.pow(s, -W[9]) * (Math.exp((1 - r) * W[10]) - 1) * (g === 2 ? W[15] : 1) * (g === 4 ? W[16] : 1)), S_MIN, S_MAX), 8);
  }
  const moved = d + roundTo((-W[6] * (g - 3) * (10 - d)) / 9, 8);
  return { difficulty: clamp(roundTo(W[7] * initDifficulty(4) + (1 - W[7]) * moved, 8), 1, 10), stability: next };
}

/** A card's schedule. `interval`: whole days to `due` (0: again today); `last`: the local day of its last review. */
export interface Sched {
  state: CardState;
  due: string;
  interval: number;
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
  last: string | null;
}

export interface Review {
  card: Sched;
  previous: Sched;
  /** The answer pressed, and the one the schedule counted (a peek counts as Again). */
  rating: Rating;
  counted: Rating;
  /** The chance of recall just before this review (null on its first). */
  recall: number | null;
}

const DAY_MS = 86_400_000;
const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseIsoDay(day: string): number {
  const m = ISO_DAY.exec(day.trim());
  if (!m) throw new Error(`Invalid ISO date: ${day}`);
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const ms = Date.UTC(y, mo - 1, d);
  const check = new Date(ms);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) throw new Error(`Invalid calendar date: ${day}`);
  return ms;
}

/** A real calendar day (a hand-edited 2026-02-30 is not). */
const validDay = (day: string) => { try { parseIsoDay(day); return true; } catch { return false; } };

export function addDays(day: string, days: number): string {
  const d = new Date(parseIsoDay(day) + Math.round(days) * DAY_MS);
  return `${String(d.getUTCFullYear()).padStart(4, "0")}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

export function daysBetween(from: string, to: string): number {
  return Math.round((parseIsoDay(to) - parseIsoDay(from)) / DAY_MS);
}

export function newSched(today: string): Sched {
  parseIsoDay(today);
  return { state: "new", due: today, interval: 0, stability: 0, difficulty: 0, reps: 0, lapses: 0, last: null };
}

/** Due on `today` or before; a card being learned with no interval is due at once. */
export function isDue(card: Pick<Sched, "due" | "state" | "interval">, today: string): boolean {
  if ((card.state === "learning" || card.state === "relearning") && card.interval === 0) return true;
  return card.due <= today;
}

/** The chance he recalls it today, from FSRS's forgetting curve: null for a card never reviewed. */
export function recallChance(card: Sched, today: string): number | null {
  if (card.state === "new" || card.stability <= 0) return null;
  return forgettingCurve(elapsed(card, today), card.stability);
}

/** Days since its last review; for a card scheduled by hand with no lines, as its interval and due day imply. */
const elapsed = (card: Sched, today: string) => Math.max(0, card.last ? daysBetween(card.last, today) : card.interval + daysBetween(card.due, today));

/** A peek is not a recall: FSRS models whether the word was retrieved, and it wasn't. It counts as Again for the
 *  schedule, but not as a lapse (nothing was got wrong either); the line keeps what was pressed, and says it peeked.
 *  On a card's first review there is nothing to recall yet: a peek there counts as Hard, so it is seen again today
 *  without starting at the highest difficulty. */
export const counted = (rating: Rating, peeked = false, first = false): Rating => (peeked ? (first ? "hard" : "again") : rating);

// The applet's rules around FSRS, in whole days: Again or Hard on a card being learned keeps it for today (a few cards
// on, in place of ts-fsrs's 1- and 10-minute steps); Good or Easy graduates it at FSRS's interval. In review, Again
// is a lapse and relearns today; Hard, Good and Easy each go at least a day past the one below (ts-fsrs's order).
export function schedule(card: Sched, rating: Rating, today: string, peeked = false): Review {
  parseIsoDay(today);
  const used = counted(rating, peeked, card.state === "new");
  const g = GRADE[used];
  const t = card.state === "new" ? 0 : elapsed(card, today);
  const recall = recallChance(card, today);
  const mem = (grade: 1 | 2 | 3 | 4) => fsrsStep(card.state === "new" ? null : card, t, grade);
  const m = mem(g);
  const out = (state: CardState, interval: number, lapses = card.lapses): Review =>
    ({ previous: card, rating, counted: used, recall, card: { state, due: addDays(today, interval), interval, ...m, reps: card.reps + 1, lapses, last: today } });
  if (card.state !== "review") {
    if (g <= 2) return out(card.state === "relearning" ? "relearning" : "learning", 0);
    const good = fsrsInterval(mem(3).stability);
    return out("review", g === 3 ? good : Math.max(fsrsInterval(m.stability), good + 1));
  }
  if (g === 1) return out("relearning", 0, card.lapses + (peeked ? 0 : 1));
  const hard = fsrsInterval(mem(2).stability);
  const good = Math.max(fsrsInterval(mem(3).stability), hard + 1);
  const easy = Math.max(fsrsInterval(mem(4).stability), good + 1);
  return out("review", Math.min(MAX_INTERVAL, g === 2 ? hard : g === 3 ? good : easy));
}

export function previewIntervals(card: Sched, today: string, peeked = false): Record<Rating, number> {
  const ivl = (r: Rating) => schedule(card, r, today, peeked).card.interval;
  return { again: ivl("again"), hard: ivl("hard"), good: ivl("good"), easy: ivl("easy") };
}

export function formatInterval(days: number): string {
  if (days <= 0) return "now";
  if (days < 30) return `${days}d`;
  if (days < 365) return `${Math.round((days / 30) * 10) / 10}mo`;
  return `${Math.round((days / 365) * 10) / 10}y`;
}

export const RATING_LABEL: Record<Rating, string> = { again: "Again", hard: "Hard", good: "Good", easy: "Easy" };
export const pct = (r: number) => `${Math.round(r * 100)}%`;

/** The line a review adds to the card's body. `stamp`: when.stamp's "YYYY-MM-DD HH-MM", local time. `peeked`: the word
 *  was shown before the answer, on a card that tests it. The lines are the card's history: its schedule is replayed
 *  from them (`replay`). */
export function formatReviewLine(res: Review, stamp: string, peeked = false): string {
  const from = res.previous.interval > 0 ? `${res.previous.interval}d` : res.previous.state;
  const to = res.card.interval > 0 ? `${res.card.interval}d` : res.card.state;
  return `- ${stamp} · ${RATING_LABEL[res.rating]} · ${from} → ${to}${res.recall === null ? "" : ` · recall ${pct(res.recall)}`} · due ${res.card.due}${peeked ? " · peeked" : ""}`;
}

/** A card's body with one more review line at its end. */
export function appendReviewLine(body: string, line: string): string {
  const clean = body.trimEnd();
  return clean ? `${clean}\n${line}\n` : `${line}\n`;
}

/** `sm2`: written by the SM-2 scheduler before, under whose rules a peek didn't change the answer. */
export type ReviewLine = { day: string; minute: number | null; rating: Rating; peeked: boolean; sm2: boolean };
const RATING_OF: Record<string, Rating> = { Again: "again", Hard: "hard", Good: "good", Easy: "easy" };

const REVIEW_LINE_RE = /^- (\d{4}-\d{2}-\d{2})(?: (\d{2})-(\d{2}))? · (Again|Hard|Good|Easy)\b(.*)$/gm;

/** Review lines extracted from a card's markdown body, oldest first. */
export function extractReviewLines(body: string | undefined): string[] {
  const out: string[] = [];
  for (const m of (body ?? "").matchAll(REVIEW_LINE_RE)) {
    if (validDay(m[1])) out.push(m[0]);
  }
  return out;
}

/** A card's raw review-line strings from `fields.reviews` (or `body` when `fields.reviews` is absent or behind an
 *  older build's body append). A missing or null body (a field-only listing) reads the field alone. */
export function reviewLineStrings(fields: Record<string, unknown> | undefined, body?: string): string[] {
  const fromFields = Array.isArray(fields?.reviews)
    ? (fields.reviews as unknown[]).filter((x): x is string => typeof x === "string" && x.trim().length > 0)
    : null;
  if (body == null) return fromFields ?? [];
  const fromBody = extractReviewLines(body);
  if (fromFields === null) return fromBody;
  return fromBody.length > fromFields.length ? fromBody : fromFields;
}

/** Card detail `Reviews` list rows, newest first, from `fields.reviews` (falling back to `body`). */
export function reviewListRows(fields: Record<string, unknown> | undefined, body?: string): { key: string; title: string }[] {
  return reviewLineStrings(fields, body).slice().reverse().map((l, i) => ({ key: String(i), title: l.replace(/^- /, "") }));
}

/** A card's reviews, oldest first, from its review lines (string body or `fields.reviews` array): SM-2's ("· ease 2.50 ·") and this scheduler's alike. */
export function parseReviewLines(source: string | readonly string[] | undefined): ReviewLine[] {
  const text = typeof source === "string" ? source : Array.isArray(source) ? source.join("\n") : "";
  return [...text.matchAll(REVIEW_LINE_RE)]
    .filter((m) => validDay(m[1]))
    .map((m) => ({ day: m[1], minute: m[2] ? Number(m[2]) * 60 + Number(m[3]) : null, rating: RATING_OF[m[4]], peeked: /· peeked\b/.test(m[5]), sm2: /· ease \d/.test(m[5]) }));
}

/** The days of a card's reviews, oldest first. */
export const reviewDays = (source: string | readonly string[] | undefined) => parseReviewLines(source).map((l) => l.day);

/** A card's schedule from its review lines, each in the local day it was written; `upTo`: only those on or before. A peek
 *  counts as this scheduler counts it, on SM-2's lines too: it was never a recall. */
export function replay(lines: readonly ReviewLine[], upTo?: string): Sched | null {
  let s: Sched | null = null;
  for (const l of lines) {
    if (upTo && l.day > upTo) break;
    s = schedule(s ?? newSched(l.day), l.rating, l.day, l.peeked).card;
  }
  return s;
}

/** A card's schedule. Written by this scheduler (its `stability`, its last line not SM-2's): as written, a due day set
 *  by hand too. Otherwise, an SM-2 card, or one answered since on an older build: replayed from its lines, so nothing of
 *  its history is lost. With no lines: a new card as made, or one scheduled by hand from its interval. */
export function schedFromCard(fields: Record<string, unknown> | undefined, body: string | undefined, today: string): Sched {
  const f = fields ?? {};
  const num = (k: string) => (typeof f[k] === "number" && Number.isFinite(f[k]) ? (f[k] as number) : typeof f[k] === "string" && (f[k] as string).trim() !== "" && Number.isFinite(Number(f[k])) ? Number(f[k]) : null);
  const lines = parseReviewLines(reviewLineStrings(f, body));
  const day = typeof f.due === "string" ? f.due.trim().slice(0, 10) : "";
  const due = validDay(day) ? day : today;
  const stability = num("stability"), difficulty = num("difficulty");
  const st = f.state;
  const state: CardState = st === "new" || st === "learning" || st === "review" || st === "relearning" ? st : (num("interval") ?? 0) > 0 ? "review" : "new";
  const last = lines[lines.length - 1];
  if (stability !== null && stability > 0 && difficulty !== null && state !== "new" && !last?.sm2) {
    return { state, due, interval: Math.max(0, Math.round(num("interval") ?? 0)), stability, difficulty: clamp(difficulty, 1, 10), reps: Math.max(lines.length, Math.floor(num("reps") ?? 0)), lapses: Math.max(0, Math.floor(num("lapses") ?? 0)), last: last?.day ?? null };
  }
  if (lines.length) return replay(lines)!;
  if (state === "new") return { ...newSched(today), due };
  const interval = Math.max(1, Math.round(num("interval") ?? 1));
  return { state, due, interval, stability: stability && stability > 0 ? stability : interval, difficulty: difficulty !== null ? clamp(difficulty, 1, 10) : 5, reps: Math.max(1, Math.floor(num("reps") ?? 1)), lapses: Math.max(0, Math.floor(num("lapses") ?? 0)), last: null };
}

/** The fields a review writes on the card: its schedule, and SM-2's ease taken away. */
export function schedFields(s: Sched, at: string): Record<string, string | number | null> {
  return { state: s.state, due: s.due, interval: s.interval, stability: s.stability, difficulty: s.difficulty, reps: s.reps, lapses: s.lapses, last_reviewed: at, ease: null };
}

// IAST ↔ Devanagari, for display and for typing a word either way.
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

export const hasDevanagari = (s: string) => /[ऀ-ॿ]/.test(s);

export function iastToDevanagari(input: string): string {
  const s = input.normalize("NFC").toLowerCase();
  let out = "", i = 0;
  while (i < s.length) {
    if (s.startsWith("||", i)) { out += "॥"; i += 2; continue; }
    if (s[i] === "|") { out += "।"; i += 1; continue; }
    if (s.startsWith("m̐", i)) { out += CANDRABINDU; i += 2; continue; }
    if (s[i] === "ṃ" || s[i] === "ṁ") { out += ANUSVARA; i += 1; continue; }
    if (s[i] === "ḥ") { out += VISARGA; i += 1; continue; }
    if (s[i] === "'" || s[i] === "’") { out += AVAGRAHA; i += 1; continue; }
    const c = CONSONANTS.find(([k]) => s.startsWith(k, i));
    if (c) {
      out += c[1]; i += c[0].length;
      const v = VOWELS.find(([k]) => s.startsWith(k, i));
      if (v) { out += v[2]; i += v[0].length; } else out += VIRAMA;
      continue;
    }
    const v = VOWELS.find(([k]) => s.startsWith(k, i));
    if (v) { out += v[1]; i += v[0].length; continue; }
    out += s[i]; i += 1;
  }
  return out;
}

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

/** A Sanskrit word in both scripts, from either or both as typed. */
export function sanskritPair(word: string | null | undefined, translit?: string | null): { deva: string; iast: string } {
  const w = (word ?? "").normalize("NFC").trim(), t = (translit ?? "").normalize("NFC").trim();
  if (w && hasDevanagari(w)) return { deva: w, iast: t || devanagariToIast(w) };
  if (t && hasDevanagari(t)) return { deva: t, iast: w || devanagariToIast(t) };
  const iast = (t || w).toLowerCase();
  return { deva: iast ? iastToDevanagari(iast) : "", iast };
}

/** Two answers the same, apart from case, spacing and Unicode form. */
export function answersMatch(attempt: string, expected: string): boolean {
  const norm = (x: string) => x.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
  return norm(attempt) !== "" && norm(attempt) === norm(expected);
}

// Words and their cards.
export interface WordData {
  language: string;
  /** The word as written: Devanagari for Sanskrit. It is the record's name. */
  word: string;
  /** IAST for Sanskrit; a pronunciation guide otherwise. */
  translit: string | null;
  gloss: string;
  grammar: string | null;
  /** His own memory for the word (Fluent Forever's personal connection): never written for him. */
  memory: string | null;
  /** A picture idea, until a picture is attached. */
  cue: string | null;
  picture: string | null;
  sound: string | null;
  /** Where he met it: a record's path (Texts/Yoga Sutras/YS 1.2), or a few words. */
  from: string | null;
}

export const WORDS = "Words/";
export const CARDS = "Cards/";
export const ASKS: readonly Ask[] = ["picture-to-word", "word-to-meaning", "script", "sound"];

export const langKey = (lang: string) => lang.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "other";
export const langName = (lang: string) => { const k = langKey(lang); return k.charAt(0).toUpperCase() + k.slice(1).replace(/-/g, " "); };
export const langGlyph = (lang: string) => { const k = langKey(lang); return k === "sanskrit" ? "अ" : k === "spanish" ? "ñ" : langName(k).charAt(0); };
const htmlLang = (lang: string) => (langKey(lang) === "sanskrit" ? "sa-Deva" : langKey(lang) === "spanish" ? "es" : undefined);
/** A name safe in a path: no slashes, brackets or link marks. */
const pathName = (s: string) => s.normalize("NFC").replace(/[/\\[\]#|%^]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);

export const wordPathFor = (w: Pick<WordData, "language" | "word">) => `${WORDS}${langName(w.language)}/${pathName(w.word)}`;
export const cardPathFor = (wordPath: string, ask: Ask) => {
  const parts = wordPath.slice(WORDS.length).split("/");
  return `${CARDS}${parts.slice(0, -1).join("/") || "Other"}/${parts[parts.length - 1]} ${ask}`;
};
/** What makes two records the same word, whatever their paths (Library may write a Sanskrit word in IAST). */
export const wordKey = (w: Pick<WordData, "language" | "word" | "translit">) =>
  `${langKey(w.language)}\n${(langKey(w.language) === "sanskrit" ? sanskritPair(w.word, w.translit).deva : w.word).normalize("NFC").trim().toLowerCase()}`;
/** A verse or other record he met the word in, when `from` is a path. */
export const fromPath = (from: string | null) => (from && /^[^\s/][^/]*\/.+[^/]$/.test(from.trim()) && !/^https?:/i.test(from.trim()) ? from.trim() : null);
export const fromLabel = (from: string) => { const p = fromPath(from); return p ? p.split("/").pop()! : from; };

export function wordFromRecord(rec: { path: string; fields?: Record<string, unknown> | null }): WordData {
  const f = rec.fields ?? {};
  const str = (k: string) => (typeof f[k] === "string" && (f[k] as string).trim() ? (f[k] as string).trim() : null);
  const parts = rec.path.normalize("NFC").replace(/\.md$/i, "").slice(WORDS.length).split("/");
  const language = langKey(str("language") ?? (parts.length > 1 ? parts[0] : "other"));
  const name = parts[parts.length - 1] ?? "";
  const base = { language, gloss: str("gloss") ?? "", grammar: str("grammar"), memory: str("memory"), cue: str("cue"), picture: str("picture"), sound: str("sound"), from: str("from") };
  if (language === "sanskrit") {
    const p = sanskritPair(name, str("translit"));
    return { ...base, word: p.deva || name, translit: p.iast || null };
  }
  return { ...base, word: name, translit: str("translit") };
}

/** The fields a word record carries (empty ones left out). */
export function wordFields(w: WordData): Record<string, string> {
  const out: Record<string, string> = { language: langKey(w.language) };
  for (const k of ["translit", "gloss", "grammar", "memory", "cue", "picture", "sound", "from"] as const) {
    const v = w[k];
    if (typeof v === "string" && v.trim()) out[k] = v.trim();
  }
  return out;
}

/** A word's body: its picture as its first line, so Vault and any note view draw it; the rest is his. */
export function withPicture(body: string, picture: string, alt: string): string {
  const line = `![${alt.replace(/[[\]\n]/g, " ").trim()}](${picture})`;
  const rest = body.replace(/^!\[[^\]\n]*\]\(\/api\/storage\/[^)\s]+\)\n*/, "");
  return rest.trim() ? `${line}\n\n${rest.trimStart()}` : `${line}\n`;
}

/** The asks a word has (Fluent Forever): picture → word, word → meaning, its spelling (Devanagari for Sanskrit), and its
 *  sound once it has one. */
export const asksFor = (w: Pick<WordData, "sound">): Ask[] => (w.sound ? [...ASKS] : ASKS.filter((a) => a !== "sound"));

export type NewCard = { path: string; ask: Ask; fields: Record<string, string | number>; body: string };

/** The cards a word lacks: `have` is the paths of the cards there are. */
export function missingCards(w: WordData, wordPath: string, today: string, have: ReadonlySet<string>): NewCard[] {
  parseIsoDay(today);
  return asksFor(w).map((ask) => ({ ask, path: cardPathFor(wordPath, ask) })).filter((c) => !have.has(c.path)).map(({ ask, path }) => ({
    path, ask, body: "",
    fields: { word: wordPath, ask, language: langKey(w.language), state: "new", due: today, interval: 0, reps: 0, lapses: 0 },
  }));
}

export const askLabel = (ask: Ask, language: string) =>
  ask === "picture-to-word" ? "Picture → word" : ask === "word-to-meaning" ? "Word → meaning" : ask === "sound" ? "Sound → word" : langKey(language) === "sanskrit" ? "Devanagari" : "Spelling";

export interface Face {
  label: string;
  prompt: string;
  /** The word large (Devanagari for Sanskrit), with its lang. */
  big?: string;
  bigLang?: string;
  small?: string;
  /** The meaning, to spell from when there is no picture. */
  meaning?: string;
  picture: boolean;
  audio: boolean;
  /** An answer to type and check (the script, the spelling). */
  typed?: { expected: string; placeholder: string; lang?: string };
  /** The front shows the word as written (Devanagari and IAST for Sanskrit). */
  word: boolean;
  /** The front hides the word, which is the test: one tap shows it (Peek), and the review says so. */
  peek: boolean;
}

/** What the front of a card shows. Never only a picture idea (T-532): picture → word with no picture yet shows the
 *  word itself, to say aloud and picture; the spelling with no picture asks from the meaning. The meaning in English
 *  stays off the front of picture → word. Where the word is the test, it is one peek away. */
export function cardFace(ask: Ask, w: WordData): Face {
  const sk = langKey(w.language) === "sanskrit" ? sanskritPair(w.word, w.translit) : null;
  const label = askLabel(ask, w.language);
  const shown = { big: sk ? sk.deva : w.word, bigLang: sk ? "sa-Deva" : htmlLang(w.language), small: sk ? sk.iast : w.translit ?? undefined };
  if (ask === "picture-to-word") return w.picture
    ? { label, prompt: "Say the word", picture: true, audio: false, word: false, peek: true }
    : { label, prompt: "No picture yet: say it aloud, and picture what it means", picture: false, audio: false, ...shown, word: true, peek: false };
  if (ask === "word-to-meaning") return { label, prompt: "What does it mean? Picture it", picture: false, audio: false, ...shown, word: true, peek: false };
  if (ask === "sound") return { label, prompt: "Listen: which word?", picture: false, audio: true, word: false, peek: true };
  if (sk) return { label, prompt: "Write it in Devanagari", picture: !!w.picture, audio: false, big: sk.iast, typed: { expected: sk.deva, placeholder: "देवनागरी", lang: "sa-Deva" }, word: false, peek: true };
  return { label, prompt: "Spell it, with its article and accents", picture: !!w.picture, audio: false, meaning: w.picture ? undefined : w.gloss || w.cue || undefined, small: spellingHint(w.word), typed: { expected: w.word, placeholder: "Spelling", lang: htmlLang(w.language) }, word: false, peek: true };
}

/** The shape of a word to spell: first and last letters, the rest as blanks. */
export function spellingHint(word: string): string {
  return word.trim().split(/\s+/).map((part, i, all) => {
    if (i < all.length - 1) return part;
    const ch = [...part];
    return ch.length <= 2 ? ch.map(() => "_").join(" ") : [ch[0], ...ch.slice(1, -1).map(() => "_"), ch[ch.length - 1]].join(" ");
  }).join("  ");
}

// Made-up starter decks: words from the Yoga Sutras 1.1–1.4 (the sutras are public domain; glosses and grammar notes
// are our own) and twenty everyday Spanish words. A picture idea on each, never a memory: that one is his to write.
type StarterRow = readonly [language: "sanskrit" | "spanish", word: string, translit: string, gloss: string, grammar: string, cue: string, from?: string];
const YS = (n: number) => `Texts/Yoga Sutras/YS 1.${n}`;
export const STARTER: readonly StarterRow[] = [
  ["sanskrit", "अथ", "atha", "now, here begins", "indeclinable; opens a teaching", "A notebook opened beside a lamp at dawn", YS(1)],
  ["sanskrit", "योग", "yoga", "yoking, union; disciplined stillness", "masc. a-stem, from √yuj (to yoke)", "A wooden yoke over two oxen", YS(1)],
  ["sanskrit", "अनुशासन", "anuśāsana", "instruction, teaching handed on", "neut. a-stem; anu- (after) + śāsana (teaching)", "A teacher's chalk letters, copied line by line", YS(1)],
  ["sanskrit", "चित्त", "citta", "the mind, the field of thought and feeling", "neut. a-stem, from √cit (to perceive)", "A mountain lake reflecting the pines", YS(2)],
  ["sanskrit", "वृत्ति", "vṛtti", "turning; a movement of the mind", "fem. i-stem, from √vṛt (to turn)", "Rings spreading from one raindrop on a pond", YS(2)],
  ["sanskrit", "निरोध", "nirodha", "stilling, restraint", "masc. a-stem; ni- + √rudh (to hold back)", "River stones damming a pool until the water clears", YS(2)],
  ["sanskrit", "तदा", "tadā", "then, at that time", "adverb; answers yadā (when)", "The moment a bell's ring fades into silence", YS(3)],
  ["sanskrit", "द्रष्टृ", "draṣṭṛ", "the seer, the witness", "masc. agent noun in -tṛ, from √dṛś (to see); gen. sg. draṣṭuḥ", "Someone on a ridge watching clouds cross a valley", YS(3)],
  ["sanskrit", "स्वरूप", "svarūpa", "own form, true nature", "neut. a-stem; sva (own) + rūpa (form); loc. sg. svarūpe", "Pebbles seen clearly through still spring water", YS(3)],
  ["sanskrit", "अवस्थान", "avasthāna", "abiding, resting in place", "neut. a-stem; ava- + √sthā (to stand)", "An old cedar rooted on a granite ledge", YS(3)],
  ["sanskrit", "सारूप्य", "sārūpya", "taking the same form, likeness", "neut. abstract noun from sa-rūpa (same form)", "A clear crystal glowing red beside a red flower", YS(4)],
  ["sanskrit", "इतरत्र", "itaratra", "otherwise, at other times", "adverb; itara (other) + -tra (in)", "A busy street after a quiet morning", YS(4)],
  ["sanskrit", "शासन", "śāsana", "teaching, command", "neut. a-stem, from √śās (to teach); in anuśāsana", "A hand pointing out the way on a map", YS(1)],
  ["sanskrit", "स्व", "sva", "own, one's self", "pronominal adjective; in svarūpa", "Your own reflection in a window", YS(3)],
  ["sanskrit", "रूप", "rūpa", "form, shape, appearance", "neut. a-stem; in svarūpa and sārūpya", "Clay taking shape on a potter's wheel", YS(3)],
  ["sanskrit", "इतर", "itara", "other", "pronominal adjective; in itaratra", "One shoe among a row of others", YS(4)],
  ["sanskrit", "युज्", "yuj", "to yoke, to join", "verbal root √yuj; gives yoga", "Hands buckling a harness", YS(1)],
  ["sanskrit", "वृत्", "vṛt", "to turn, to roll", "verbal root √vṛt; gives vṛtti", "A potter's wheel turning", YS(2)],
  ["sanskrit", "रुध्", "rudh", "to hold back, to obstruct", "verbal root √rudh; gives nirodha", "A gate closing across a stream", YS(2)],
  ["sanskrit", "दृश्", "dṛś", "to see", "verbal root √dṛś; gives draṣṭṛ", "An eye looking through a telescope", YS(3)],
  ["sanskrit", "स्था", "sthā", "to stand, to stay", "verbal root √sthā; gives avasthāna", "A heron standing still in shallow water", YS(3)],
  ["spanish", "el agua", "el A-gwa", "water", "feminine, but el in the singular before a stressed a (las aguas)", "Cold water poured into a glass"],
  ["spanish", "el pan", "el pahn", "bread", "masculine; plural los panes", "A crusty loaf on a wooden board"],
  ["spanish", "la casa", "la KA-sa", "house, home", "feminine; plural las casas", "A small house with its porch light on"],
  ["spanish", "el sol", "el sol", "sun", "masculine; plural los soles", "The sun rising over a meadow"],
  ["spanish", "la luna", "la LOO-na", "moon", "feminine", "A crescent moon in an evening sky"],
  ["spanish", "el árbol", "el AR-bol", "tree", "masculine; plural los árboles", "A wide walnut tree throwing shade"],
  ["spanish", "la mano", "la MA-no", "hand", "feminine, though it ends in -o (las manos)", "Two hands around a warm mug"],
  ["spanish", "el corazón", "el ko-ra-SON", "heart", "masculine; plural los corazones", "A hand over a beating heart"],
  ["spanish", "la montaña", "la mon-TA-nya", "mountain", "feminine; ñ as the ny in canyon", "A snowy peak in evening light"],
  ["spanish", "el perro", "el PE-rro", "dog", "masculine; la perra for a female dog", "A dog waiting by the door"],
  ["spanish", "el libro", "el LEE-bro", "book", "masculine; plural los libros", "An open book on a table"],
  ["spanish", "la mesa", "la ME-sa", "table", "feminine; plural las mesas", "A kitchen table set for two"],
  ["spanish", "la puerta", "la PWER-ta", "door", "feminine; plural las puertas", "A blue door, half open"],
  ["spanish", "el camino", "el ka-MEE-no", "path, way", "masculine; plural los caminos", "A dirt path through tall grass"],
  ["spanish", "comer", "ko-MER", "to eat", "regular -er verb: como, comes, come", "A fork lifting a bite of food"],
  ["spanish", "beber", "be-BER", "to drink", "regular -er verb: bebo, bebes, bebe", "Someone drinking from a water bottle"],
  ["spanish", "caminar", "ka-mee-NAR", "to walk", "regular -ar verb: camino, caminas, camina", "Boots walking down a leafy path"],
  ["spanish", "escuchar", "es-koo-CHAR", "to listen", "regular -ar verb; oír is to hear", "A hand cupped behind an ear"],
  ["spanish", "despacio", "des-PA-syo", "slowly", "adverb; habla despacio, por favor", "A turtle crossing a log"],
  ["spanish", "rojo", "RRO-ho", "red", "adjective: rojo, roja, rojos, rojas", "A red apple on a white plate"],
];

/** The starter words as records: the path, the fields, an empty body. */
export function starterWords(): { path: string; types: string[]; fields: Record<string, string>; body: string }[] {
  return STARTER.map(([language, word, translit, gloss, grammar, cue, from]) => {
    const w: WordData = { language, word, translit, gloss, grammar, memory: null, cue, picture: null, sound: null, from: from ?? null };
    return { path: wordPathFor(w), types: ["word"], fields: wordFields(w), body: "" };
  });
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// The coach: how strong each word is, what is slipping, what to study today and why, and the weeks' progress. All of
// it is counted from the cards' review lines and schedules: nothing new is stored.

/** New words a day, per language: a word's first card, its others coming a day at a time after it. */
export const NEW_WORDS_PER_DAY = 5;
export type Band = "new" | "shaky" | "solid" | "known";
/** Weakest first, as the Words list sorts them; a word not begun last. */
export const BANDS: readonly Band[] = ["shaky", "solid", "known", "new"];

/** A card's band from its stability (the days until recall falls to 90%): being learned or under a week, shaky; to
 *  three weeks (Anki's "mature"), solid; past that, known. */
export function cardBand(s: Sched): Band {
  if (s.state === "new") return "new";
  if (s.state !== "review" || s.stability < 7) return "shaky";
  return s.stability < 21 ? "solid" : "known";
}

/** A word's strength: its weakest begun card, and the lowest chance of recall among them. A word with a card not yet
 *  seen (a sound card added later) isn't known until that one is tested too. */
export function wordStrength(cards: readonly { sched: Sched }[], today: string): { band: Band; recall: number | null } {
  const begun = cards.filter((c) => c.sched.state !== "new");
  if (!begun.length) return { band: "new", recall: null };
  let band = begun.map((c) => cardBand(c.sched)).reduce((a, b) => (BANDS.indexOf(b) < BANDS.indexOf(a) ? b : a));
  if (band === "known" && begun.length < cards.length) band = "solid";
  const rs = begun.map((c) => recallChance(c.sched, today)).filter((r): r is number => r !== null);
  return { band, recall: rs.length ? Math.min(...rs) : null };
}

/** Why a card is slipping, if it is: its chance of recall under 80%, Again twice in the last seven days, a peek in them. */
export function slipping(card: { sched: Sched; lines: readonly ReviewLine[] }, today: string): string[] {
  const out: string[] = [];
  const r = recallChance(card.sched, today);
  if (card.sched.state === "review" && r !== null && r < 0.8) out.push(`recall ${pct(r)}`);
  const week = card.lines.filter((l) => { const d = daysBetween(l.day, today); return d >= 0 && d < 7; });
  if (week.filter((l) => l.rating === "again" && !l.peeked).length >= 2) out.push("Again twice this week");
  if (week.some((l) => l.peeked)) out.push("peeked");
  return out;
}

/** A word as a frequency list has it: Spanish without its article. */
export function lemmaOf(word: string, language: string): string {
  const w = word.normalize("NFC").trim().toLowerCase();
  return langKey(language) === "spanish" ? w.replace(/^(el|la|los|las|un|una|unos|unas|lo)\s+/, "") : w;
}

/** A word list as he writes it: one word a line (or several on a line), commonest first. */
export const parseWordList = (text: string) => [...new Set(text.split(/[\n,]+/).map((l) => l.replace(/^\s*(?:(?:[-*•]|\d+[.)])\s+)+/, "").trim()).filter(Boolean))];

export type PlanCard = { id: string; word: string; language: string; ask: Ask; sched: Sched; lines: ReviewLine[] };
export type PlanWord = { path: string; language: string; word: string };
export interface Plan {
  language: string;
  newWords: number;
  /** Due now: those being learned, then the lowest chance of recall first. */
  reviews: PlanCard[];
  /** New words today, commonest first: each with its first card. */
  fresh: { path: string; word: string; rank: number | null; card: PlanCard; texts?: number }[];
  /** The next new card of a word begun before, one a word, none of a word already in today's plan. */
  siblings: PlanCard[];
  /** The next words on his list that aren't among his words yet. */
  next: { lemma: string; rank: number }[];
  unstarted: number;
  startedToday: number;
  names: Record<string, string>;
  today: string;
  /** Whether there is a list to take new words from (none ships for Sanskrit). */
  listed: boolean;
  /** New words come by how many of his texts hold them (Sanskrit, when he has texts), not from a list. */
  byTexts: boolean;
}

/** Today's plan for one language. `list`: his frequency list, commonest first; `skip`: words he swapped out today. */
export function planToday(cards: readonly PlanCard[], words: readonly PlanWord[], o: { language: string; today: string; newWords?: number; list?: readonly string[]; skip?: readonly string[]; texts?: Readonly<Record<string, number>> }): Plan {
  const lang = langKey(o.language), today = o.today, newWords = o.newWords ?? NEW_WORDS_PER_DAY, list = o.list ?? [];
  const here = words.filter((w) => langKey(w.language) === lang);
  const names: Record<string, string> = Object.fromEntries(here.map((w) => [w.path, w.word]));
  const mine = cards.filter((c) => langKey(c.language) === lang && c.word in names);
  const rankOf = new Map<string, number>();
  list.forEach((l, i) => { const k = lemmaOf(l, lang); if (!rankOf.has(k)) rankOf.set(k, i + 1); });
  const byWord = new Map<string, PlanCard[]>();
  for (const c of mine) { const l = byWord.get(c.word); if (l) l.push(c); else byWord.set(c.word, [c]); }
  const learning = (c: PlanCard) => c.sched.state === "learning" || c.sched.state === "relearning";
  const recall = (c: PlanCard) => recallChance(c.sched, today) ?? 1;
  const reviews = mine.filter((c) => c.sched.state !== "new" && isDue(c.sched, today))
    .sort((a, b) => Number(learning(b)) - Number(learning(a)) || recall(a) - recall(b) || a.sched.due.localeCompare(b.sched.due));
  const busy = new Set([...reviews.map((c) => c.word), ...mine.filter((c) => c.lines.some((l) => l.day === today)).map((c) => c.word)]);
  let startedToday = 0;
  const unstarted: [string, PlanCard[]][] = [];
  for (const [w, cs] of byWord) {
    const days = cs.flatMap((c) => c.lines.map((l) => l.day)).sort();
    if (days.length && days[0] === today) startedToday++;
    if (cs.every((c) => c.sched.state === "new")) unstarted.push([w, cs]);
  }
  const first = (cs: PlanCard[]) => [...cs].filter((c) => c.sched.state === "new" && c.sched.due <= today).sort((a, b) => ASKS.indexOf(a.ask) - ASKS.indexOf(b.ask))[0];
  const rank = (w: string) => rankOf.get(lemmaOf(names[w], lang)) ?? null;
  const skip = new Set(o.skip ?? []);
  // with texts (T-557): the words most of his texts share first, in place of a list's rank
  const texts = o.texts, inTexts = (w: string) => texts?.[w] ?? 0;
  const fresh = unstarted.map(([w, cs], i) => ({ w, cs, i, r: texts ? null : rank(w) }))
    .sort((a, b) => (texts ? inTexts(b.w) - inTexts(a.w) : 0) || (a.r ?? Infinity) - (b.r ?? Infinity) || a.i - b.i)
    .filter((x) => !skip.has(x.w) && first(x.cs))
    .slice(0, Math.max(0, newWords - startedToday))
    .map((x) => ({ path: x.w, word: names[x.w], rank: x.r, card: first(x.cs)!, ...(texts ? { texts: inTexts(x.w) } : {}) }));
  const siblings: PlanCard[] = [];
  for (const [w, cs] of byWord) {
    if (busy.has(w) || cs.every((c) => c.sched.state === "new")) continue;
    const c = first(cs);
    if (c) siblings.push(c);
  }
  const have = new Set(here.map((w) => lemmaOf(w.word, lang)));
  const next = list.map((l, i) => ({ lemma: l, rank: i + 1 })).filter((x) => !have.has(lemmaOf(x.lemma, lang))).slice(0, 3);
  return { language: lang, newWords, reviews, fresh, siblings, next, unstarted: unstarted.length, startedToday, names, today, listed: list.length > 0, byTexts: !!texts };
}

export type PlanLine = { key: string; title: string; reason: string; ids: string[]; coming?: boolean; word?: string };
const ordinalRank = (n: number) => `#${n.toLocaleString("en-US")}`;

/** The plan as lines to show, each with its reason. */
export function planLines(plan: Plan): PlanLine[] {
  const out: PlanLine[] = [];
  const name = (c: PlanCard) => plan.names[c.word] ?? c.word.split("/").pop()!;
  const n = plan.reviews.length;
  // each word once, at its most at risk
  const byRisk = plan.reviews.filter((c, i, all) => all.findIndex((x) => x.word === c.word) === i);
  out.push(n
    ? { key: "reviews", title: plural(n, "review"), ids: plan.reviews.map((c) => c.id),
        reason: `Due now, the most at risk first: ${byRisk.slice(0, 3).map((c) => { const r = recallChance(c.sched, plan.today); return c.sched.state === "review" && r !== null ? `${name(c)} ${pct(r)}` : `${name(c)} (being learned)`; }).join(", ")}${byRisk.length > 3 ? ", …" : ""}` }
    : { key: "reviews", title: "No reviews due", ids: [], reason: "Each card comes back when its chance of recall nears 90%." });
  const room = plan.newWords - plan.startedToday;
  if (plan.fresh.length) {
    out.push({ key: "new", title: plural(plan.fresh.length, "new word"), ids: plan.fresh.map((f) => f.card.id), reason: plan.byTexts ? "The words most of your texts share first" : plan.listed ? "Commonest first, from your list" : "In the order you added them" });
    for (const f of plan.fresh) out.push({ key: `new:${f.path}`, title: f.word, word: f.path, ids: [f.card.id], reason: plan.byTexts ? (f.texts ? `In ${f.texts} of your texts` : "Not in your texts yet") : f.rank ? `${ordinalRank(f.rank)} on your list` : plan.listed ? "Not on your list: after the words that are" : "Next of your words" });
  } else if (plan.newWords <= 0) {
    out.push({ key: "new", title: "New words paused", ids: [], reason: "Set to none a day: reviews only" });
  } else if (room <= 0) {
    out.push({ key: "new", title: "New words done for today", ids: [], reason: `${plural(plan.startedToday, "word")} begun today` });
  } else {
    out.push({ key: "new", title: "No new words left", ids: [], reason: plan.next.length ? `Next on your list: ${plan.next.map((x) => x.lemma).join(", ")}. Add one to learn it.` : "Add a word to learn it." });
  }
  if (plan.siblings.length) out.push({ key: "siblings", title: plural(plan.siblings.length, "more card"), ids: plan.siblings.map((c) => c.id), reason: `The next card of a word you've begun: ${plan.siblings.slice(0, 3).map(name).join(", ")}${plan.siblings.length > 3 ? ", …" : ""}` });
  out.push({ key: "ear", title: "Ear drill", ids: [], coming: true, reason: plan.language === "spanish" ? "Coming: minimal pairs such as pero and perro, in several voices" : "Coming: pairs of sounds that are easy to confuse" });
  out.push({ key: "shadow", title: "Shadowing", ids: [], coming: true, reason: "Coming: a sentence with this week's words, to hear and say after it" });
  return out;
}

/** Minutes studied between two days (both in), from the review times: a minute for each minute with a review, the
 *  whole gap after a pause of two minutes or less (thinking), one minute to start again after a longer one. */
export function studyMinutes(lines: readonly ReviewLine[], from: string, to: string): number {
  const inside = lines.filter((l) => l.day >= from && l.day <= to);
  const at = [...new Set(inside.filter((l) => l.minute !== null).map((l) => daysBetween(from, l.day) * 1440 + l.minute!))].sort((a, b) => a - b);
  let total = inside.filter((l) => l.minute === null).length + (at.length ? 1 : 0);
  for (let i = 1; i < at.length; i++) { const gap = at[i] - at[i - 1]; total += gap <= 2 ? gap : 1; }
  return total;
}

export type Week = { from: string; to: string; known: number; minutes: number; covered: number; of: number };

/** Each of the last `weeks` weeks, newest first: words known at its end, minutes studied in it, and how many of the
 *  list's top thousand he had begun by its end. */
export function weeklyProgress(cards: readonly PlanCard[], words: readonly PlanWord[], o: { language: string; today: string; list?: readonly string[]; weeks?: number }): Week[] {
  const lang = langKey(o.language), list = o.list ?? [];
  const here = words.filter((w) => langKey(w.language) === lang);
  const top = new Set(list.slice(0, 1000).map((l) => lemmaOf(l, lang)));
  const byWord = new Map<string, PlanCard[]>();
  for (const c of cards) if (langKey(c.language) === lang) { const l = byWord.get(c.word); if (l) l.push(c); else byWord.set(c.word, [c]); }
  const lines = [...byWord.values()].flat().flatMap((c) => c.lines);
  return Array.from({ length: o.weeks ?? 4 }, (_, k) => {
    const to = addDays(o.today, -7 * k), from = addDays(to, -6);
    let known = 0, covered = 0;
    for (const w of here) {
      const cs = (byWord.get(w.path) ?? []).map((c) => ({ sched: k === 0 ? c.sched : replay(c.lines, to) ?? newSched(to) }));
      const s = wordStrength(cs, to);
      if (s.band === "known") known++;
      if (s.band !== "new" && top.has(lemmaOf(w.word, lang))) covered++;
    }
    return { from, to, known, minutes: studyMinutes(lines, from, to), covered, of: Math.min(1000, list.length) };
  });
}

// The thousand commonest Spanish lemmas, commonest first: frequency.csv of doozan/spanish_data
// (https://github.com/doozan/spanish_data), which folds the word forms of hermitdave/FrequencyWords
// (https://github.com/hermitdave/FrequencyWords, counts from OpenSubtitles) into lemmas. That data is CC BY-SA 4.0
// (https://creativecommons.org/licenses/by-sa/4.0/; FrequencyWords' README, which spanish_data's credits): this list is too, kept as that file has it,
// the rows it flags as duplicates or unused left out, and proper nouns, letters, "oh" and "uh", "OK" and two
// lemmatiser slips (aforar, tranquilar) besides (scripts/languages-frequency.py). Its order is the default for new words;
// the learner's own list, a `word-list` record (Lists/Spanish), takes its place once edited.
export const SPANISH_TOP: readonly string[] = `
de ella que el ser y en él estar uno haber yo por tener se tú ir con qué suyo hacer poder para del decir este
todo mío pero si querer al sí como ése bien más ver tuyo saber ese aquí éste nosotros creer ya o dar deber mucho
otro así ahora vez cuando algo dejar hablar bueno pasar nada cómo solo sentir pensar porque esperar usted día
año padre venir nuestro gracias cosa dos sin sobre alguno señor mirar hombre tiempo también mismo necesitar casa
llevar tan entonces encontrar volver llamar parecer nuevo mejor primero verdad hasta quién vida nunca tomar
quedar grande llegar hola chico poner oír noche mí hijo dónde ni salir favor gustar seguir amigo siempre hecho
papá antes desde conocer poco ahí alguien trabajo mujer entre después parte mi acuerdo escuchar momento matar
donde seguro mundo gente niño hora buscar problema lugar nadie tal ayudar perder ustedes persona tipo claro
entender menos fuera acabar tratar tres último trabajar morir cada dinero mañana hermano quien vivir valer allí
hoy luego mano tanto quizá caso nombre entrar forma empezar conseguir pedir intentar ninguno traer pequeño buena
importar aún cuenta razón preguntar terminar idea único mal suponer muerto durante pasado recordar semana cierto
contra tarde segundo cambiar familia usar policía comer conmigo sacar mientras mantener realmente serio país
contar minuto mierda olvidar propio pues e aunque historia amor lado junto hacia manera cabeza punto mayor
todavía cualquiera casi mes ciudad importante demasiado preocupar ganar cuánto tío puerta palabra ojo agua medio
dentro abrir jugar llamado loco ocurrir alto aquel fin camino pagar esposo permitir recibir pregunta leer
significar suceder muerte millón general dormir realidad caer rápido enviar acercar equipo cuál ayuda cuerpo
jefe presidente mover comprar supuesto bajo gobierno comenzar buenas joven viejo tierra número cuatro feliz
final regresar grupo guerra cariño además posible echar clase cual arma cinco pronto convertir difícil cara sino
genial tocar largo juego escribir meter igual incluso doctor corazón detener adiós siquiera ello decidir suerte
ayer libro correr según funcionar vivo luz justo miedo modo relación cambio público derecho presentar cerca
suficiente prueba próximo fuerte existir sentido orden perro humano vuelta listo mostrar subir coche servir
sentar salvar blanco fuerza sistema explicar bastante levantar adelante mil considerar paso asegurar aceptar
quitar plan calle pueblo cuidado negro allá partido diferente ante fiesta amar coger disparar disculpar pie
beber frente escuela sangre oportunidad muchacho real situación política ley vender teléfono malo extraño
perdonar arriba aparecer servicio novio tampoco especial casar puesto cuándo duro nacional recuerdo lograr robar
seguridad dólar prometer enseñar obra descubrir andar fácil película cuanto lista tras ambos español sonar
referir vino centro asunto encantar embargo imaginar información habitación aprender falta cielo seis realizar
negocio sueño atrás social capitán comida bebé libre voz foto abajo par paz confiar culpa cerrar ofrecer noticia
bajar desear callar música diablo resto siguiente cuidar médico carta preparar don correcto programa sitio campo
elegir exactamente unido desaparecer hermoso mentir romper invitar bonito peor obtener molestar lejos necesario
cama utilizar varios abuelo parar viaje demonio perfecto raro tirar despertar resultar oficial probablemente
oficina continuar responder acción línea agente personal papel aire arreglar puta principio simplemente empresa
diez director través producir ejemplo amo rey cuarto idiota verdadero pesar probar bastar decisión demás control
hospital marido fuego tema respuesta nivel evitar estudio secreto mensaje resultado error futuro lleno maldito
compañero soler reconocer pobre atención zona vista escapar cumplir edad comprender mandar abogado dirección
partir temer alegrar estúpido fondo llorar señorito lindo compañía actuar proceso investigación tonto café duda
preferir conducir estado mía ropa valor profesor reunión boca cámara conocido espacio encima imagen abierto
cargo caballero cantar posibilidad detrás proteger universidad sufrir golpear abandonar consejo asesino cuyo
vuestro caminar daño sociedad base proyecto anoche mesa paciente tercero crear dirigir capaz movimiento
increíble divertido principal maestro recoger carrera caballo siglo perdón pena antiguo ocupar asesinar banco
político mayoría miembro condición efecto económico volar brazo ministro libertad asesinato reunir crecer
alcanzar devolver interés joder animal destruir sol entregar color caja cliente distinto víctima deseo arte rojo
acompañar causa cita trato demostrar jamás recuperar merecer hotel estrella sexo normal bailar incluir dolor
mitad gusto canción alrededor militar baño querido objetivo reír respecto salud completo sal mente suelo cortar
posición medida especie siete diferencia formar precio maravilloso pelo luchar opinión estudiar resolver mercado
elección interior silencio necesidad odio experiencia actividad guardar droga controlar accidente club ejército
mar ataque imposible contacto privado alma común soldado llave energía barco observar juez atacar preparado río
tienda señalar negar avión dulce marchar operación encuentro fuente informe izquierda pierna sala apenas nacer
ocho averiguar esconder señal anterior costar muestra nota derecha escena soltar interesante vosotros menor
metro entrada regalo edificio enfermedad traje gritar totalmente contestar peligroso salvo jurar agradecer
disculpa simple debido unir disfrutar internacional total equivocado casado cena guardia desarrollo apostar
presente odiar cuestión pelear acordar dato motivo enfrentar crimen flor boda representar unidad montón éxito
haz peligro golpe corto construir mencionar revisar atrapar producto manejar carne placer ventana interesar
despedir alejar natural oro cometer huir lamento informar acto cárcel hallar radio enemigo profesional local
hambre departamento piso finalmente espalda vestido completamente terrible norte cerrado aspecto familiar visita
aun adónde contrario enterar broma sorpresa juicio defensa depender regla comunidad intento cantidad compartir
entendido besar pertenecer repetir engañar nave riesgo justicia central cubrir salida americano tren serie
sector permanecer viajar apartar preocupado asustar desarrollar uso calmar cabo horrible corte prestar dedo
discutir esperanza peso opción época delante alemán rato frío testigo pegar admitir ocasión área detective
triste matrimonio superior árbol destino objeto sentado defender sur cansado azul oscuro superar apoyar cine
doler oler gracioso bromear limpiar marcha misión cocina isla enfermo encargar responsable declarar sentimiento
colocar visitar indicar físico prensa actor amable actual francés organización causar afirmar celebrar
televisión prisa autoridad nervioso caliente lucha entero culo modelo mentira divertir comprobar cenar bolsa
honor científico falso luna pareja dispuesto directo cerebro especialmente limpio pared carajo europeo iniciar
diario inteligente pista descansar grave retirar arruinar banda héroe reina bar memoria artículo acá
`.trim().split(/\s+/);

// Words met in a text he practises (T-557, docs/design/SACRED-TEXTS.md): Library writes the word with `from` (the
// text, Texts/<title>) and `at` (verse.line.word, 1-based); its cards show that line, the word marked, and play the
// line's slice of the verse's recording (or the text's).
type TextRec = { path: string; fields?: Record<string, unknown> | null };
const objOf = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {});
const arrOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const strOf = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const TEXT_LANGS: Record<string, string> = { sa: "sanskrit", hi: "hindi", awa: "awadhi", he: "hebrew" };
/** A text's language as Languages names it (sa → sanskrit). */
export const textLanguage = (code: string) => TEXT_LANGS[code.trim().toLowerCase()] ?? langKey(code);
/** A line's tokens as written, punctuation (। ॥) left out. */
const lineTokens = (s: string) => s.split(/\s+/).filter((t) => /[\p{L}\p{N}]/u.test(t));
/** A word as sandhi leaves it, made comparable (haviḥ / havir, devaḥ / devo): the same rule as Library's. */
const looseKey = (s: string) => s.normalize("NFC").toLowerCase().replace(/[-'’‘ʼ.,;:!?।॥]/g, "").replace(/y$/, "i").replace(/o$/, "a").replace(/[ḥṁṃmr]$/, "");
/** Which tokens of a line are word `w`: one for one when they match in number, else by sound. */
function tokensOf(tokens: readonly string[], forms: readonly string[], w: number): boolean[] {
  if (tokens.length === forms.length) return tokens.map((_, i) => i === w);
  const k = looseKey(forms[w] ?? "");
  return tokens.map((t) => !!k && looseKey(t) === k);
}

export interface TextBack {
  title: string; ref: string; text: string; translit: string;
  /** The line's transliteration, token by token, the word marked (the native line when there is none). */
  tokens: { t: string; mark: boolean }[];
  /** The word as written in the line's script, and its gloss there. */
  word: string; gloss: string;
  rtl: boolean;
  slice: { path: string; start: number; end: number } | null;
}
/** The line a word was met in, for the back of its cards: null when `at` isn't a place in the text. */
export function textBack(rec: TextRec, at: string | null | undefined): TextBack | null {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec((at ?? "").trim());
  if (!m) return null;
  const f = rec.fields ?? {};
  const verse = objOf(arrOf(f.verses)[+m[1] - 1]), line = objOf(arrOf(verse.lines)[+m[2] - 1]);
  const words = arrOf(line.words).map(objOf), w = +m[3] - 1, word = words[w];
  if (!word) return null;
  const text = strOf(line.text) || strOf(line.deva), translit = strOf(line.translit) || strOf(line.iast);
  const shown = translit || text, forms = words.map((x) => strOf(translit ? x.form : x.text) || strOf(x.form));
  const toks = lineTokens(shown), marks = tokensOf(toks, forms, w);
  const rec2 = objOf(verse.recording), path = strOf(rec2.path) || strOf(f.recording);
  const start = line.start, end = line.end;
  const timed = path && typeof start === "number" && typeof end === "number" && end > start;
  const script = strOf(f.script);
  return {
    title: rec.path.split("/").pop() ?? rec.path, ref: strOf(verse.ref) || m[1], text, translit,
    tokens: toks.map((t, i) => ({ t, mark: marks[i] })), word: strOf(word.text) || strOf(word.form), gloss: strOf(word.gloss),
    rtl: strOf(f.dir) === "rtl" || script === "hebr" || script === "arab",
    slice: timed ? { path, start: start as number, end: end as number } : null,
  };
}

/** How many of his texts hold each word, by wordKey: each text counted once a lemma, compounds' parts too. */
export function textCounts(texts: readonly TextRec[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const t of texts) {
    const f = t.fields ?? {}, language = textLanguage(strOf(f.language) || "sa"), seen = new Set<string>();
    for (const v of arrOf(f.verses)) for (const l of arrOf(objOf(v).lines)) for (const rw of arrOf(objOf(l).words)) {
      const w = objOf(rw), lemmas = arrOf(w.lemmas).map(strOf).filter(Boolean);
      for (const lemma of lemmas.length ? lemmas : [strOf(w.lemma)].filter(Boolean)) {
        const k = wordKey({ language, word: lemma, translit: language === "sanskrit" ? null : strOf(w.lemma_translit) || null });
        if (!seen.has(k)) { seen.add(k); out[k] = (out[k] ?? 0) + 1; }
      }
    }
  }
  return out;
}

/** Most records in one batch write (the frame's cap, core's MAX_BATCH_SIZE). */
const BATCH_SIZE = 500;
/** A word Library wrote from a text (it may not give the type): typed a word here, once, in one batch where the app has
 *  `updateRecords`. `typed`: the words as saved. `stale`: a batch failed or came back short; a batch update saves in
 *  order, so some may be saved with what is shown of them older now: read again. Every batch is tried. */
export async function typeWords<W extends { rec: AppletRecord }>(ws: W[], v: Pick<AppletVault, "updateRecord" | "updateRecords">): Promise<{ typed: W[]; stale: boolean }> {
  const untyped = ws.filter((w) => typeof w.rec.fields?.at === "string" && ![...(w.rec.types ?? []), ...(w.rec.tags ?? [])].includes("word") && w.rec.updatedAt);
  const typed = (w: W, saved: AppletRecord): W => ({ ...w, rec: { ...w.rec, types: [...(w.rec.types ?? []), "word"], updatedAt: saved.updatedAt ?? w.rec.updatedAt } });
  const out: W[] = [];
  let stale = false;
  for (let i = 0; i < untyped.length; i += BATCH_SIZE) {
    const chunk = untyped.slice(i, i + BATCH_SIZE);
    if (typeof v.updateRecords === "function") {
      try {
        const saved = await v.updateRecords(chunk.map((w) => ({ id: w.rec.id, if_updated_at: w.rec.updatedAt!, types: { add: ["word"] } })));
        chunk.forEach((w, j) => { if (saved[j]) out.push(typed(w, saved[j])); });
        if (saved.length !== chunk.length) stale = true;
      } catch {
        // some may be saved before what stopped it, and its status can't always say: read again (once a load)
        stale = true;
      }
    } else {
      for (const w of chunk) {
        try { out.push(typed(w, await v.updateRecord(w.rec.id, { if_updated_at: w.rec.updatedAt!, types: { add: ["word"] } }))); } catch { /* left untyped */ }
      }
    }
  }
  return { typed: out, stale };
}
/** Oldest made first (a record with no date last), as the hub's created_at order would give them. */
export const oldestFirst = (rows: AppletRecord[]) => rows.map((r, i) => ({ r, i })).sort((a, b) =>
  (a.r.createdAt ?? "\uffff").localeCompare(b.r.createdAt ?? "\uffff") || a.i - b.i).map((x) => x.r);

const conflictErr = (e: unknown) => (e as { status?: number })?.status === 409 || /conflict|already exists/i.test(String((e as Error)?.message ?? e));

/** Every record in a folder, oldest first (so new cards come in the order they were made), as far as the kit pages
 *  (5,000 on): `whole` says it read them all. Field-only listings ask for 500 a page (and still finish cleanly on older
 *  apps that clamp every page to 50); bodies stay at 50. */
export async function readAllRecords(
  v: Pick<AppletVault, "queryRecords">,
  pathPrefix: string,
  includeBody: boolean,
): Promise<{ rows: AppletRecord[]; whole: boolean }> {
  const all: AppletRecord[] = [];
  const want = includeBody ? 50 : 500;
  let ordered = true;
  let mayClamp = !includeBody;
  let offset = 0;
  while (offset <= 5000) {
    let page: AppletRecord[];
    try {
      page = await v.queryRecords({ pathPrefix, includeFields: true, includeBody, limit: want, offset, ...(ordered ? { orderBy: "created_at", sort: "asc" } : {}) });
    } catch (e) {
      // an older hub (core 0.8) can't order by created_at: read as it lists them, and put in order here
      if (offset > 0 || !ordered) throw e;
      ordered = false;
      page = await v.queryRecords({ pathPrefix, includeFields: true, includeBody, limit: want, offset });
    }
    all.push(...page);
    if (page.length > 50) mayClamp = false;
    if (page.length === 0 || (page.length < want && (!mayClamp || page.length !== 50))) {
      return { rows: ordered ? all : oldestFirst(all), whole: true };
    }
    offset += page.length;
  }
  return { rows: ordered ? all : oldestFirst(all), whole: false };
}

/** True for legacy cards whose review history may live only in `body` (no `fields.reviews` yet, and reviewed or SM-2).
 *  Unreviewed new cards (`state === "new"`, reps 0, no `last_reviewed`, no `ease`) return false and trigger zero fetches. */
export function needsReviewBackfill(fields: Record<string, unknown> | undefined): boolean {
  const f = fields ?? {};
  if (Array.isArray(f.reviews)) return false;
  const reps = typeof f.reps === "number" ? f.reps : typeof f.reps === "string" && f.reps.trim() !== "" ? Number(f.reps) : 0;
  const hasLast = typeof f.last_reviewed === "string" && f.last_reviewed.trim() !== "";
  const hasEase = f.ease !== undefined && f.ease !== null;
  const notNew = typeof f.state === "string" && f.state !== "" && f.state !== "new";
  return (Number.isFinite(reps) && reps > 0) || hasLast || hasEase || notNew;
}

/** Recover review lines from legacy card bodies once and backfill ONLY `fields: { reviews }` via `updateRecords`
 *  (falling back to `updateRecord`), never touching `body`. Once backfilled, future loads read zero card bodies. */
export async function backfillCardReviews(
  recs: AppletRecord[],
  v: Pick<AppletVault, "getRecord" | "queryRecords" | "updateRecord" | "updateRecords">,
): Promise<{ rows: AppletRecord[]; stale: boolean; wrote: number }> {
  const todo = recs.filter((r) => needsReviewBackfill(r.fields));
  if (!todo.length) return { rows: recs, stale: false, wrote: 0 };

  const fetched = new Map<string, AppletRecord>();
  const needFetch = todo.filter((r) => r.body == null);
  if (needFetch.length > 0) {
    // Use individual getRecord when fewer calls than a 50-per-page body listing; otherwise page bodies once.
    if (needFetch.length <= Math.ceil(recs.length / 50)) {
      for (const r of needFetch) {
        try {
          const full = await v.getRecord(r.id);
          if (full) fetched.set(r.id, full);
        } catch { /* card gone or unreadable */ }
      }
    } else {
      try {
        const fullList = await readAllRecords(v, CARDS, true);
        for (const r of fullList.rows) fetched.set(r.id, r);
        if (!fullList.whole) {
          for (const r of needFetch) {
            if (!fetched.has(r.id)) {
              try {
                const full = await v.getRecord(r.id);
                if (full) fetched.set(r.id, full);
              } catch { /* card gone or unreadable */ }
            }
          }
        }
      } catch {
        for (const r of needFetch) {
          try {
            const full = await v.getRecord(r.id);
            if (full) fetched.set(r.id, full);
          } catch { /* card gone or unreadable */ }
        }
      }
    }
  }

  const recovered = new Map<string, AppletRecord>();
  const writes: { rec: AppletRecord; reviews: string[] }[] = [];
  for (const r of todo) {
    // a card read whole whose body is still null has an empty body: its history is no lines, written once. Its row
    // keeps the null, so an answer still reads it whole before writing its body
    const src = fetched.get(r.id) ?? (r.body != null ? r : null);
    if (!src) continue;
    if (Array.isArray(src.fields?.reviews)) {
      recovered.set(r.id, src);
      continue;
    }
    const reviews = extractReviewLines(src.body);
    recovered.set(r.id, { ...src, fields: { ...(src.fields ?? {}), reviews } });
    if (src.updatedAt) writes.push({ rec: src, reviews });
  }

  let stale = false;
  let wrote = 0;
  for (let i = 0; i < writes.length; i += BATCH_SIZE) {
    const chunk = writes.slice(i, i + BATCH_SIZE);
    if (typeof v.updateRecords === "function") {
      try {
        const saved = await v.updateRecords(chunk.map((w) => ({ id: w.rec.id, if_updated_at: w.rec.updatedAt!, fields: { reviews: w.reviews } })));
        chunk.forEach((w, j) => {
          if (saved[j]) {
            wrote++;
            recovered.set(w.rec.id, {
              ...w.rec,
              updatedAt: saved[j].updatedAt ?? w.rec.updatedAt,
              body_rev: saved[j].body_rev ?? w.rec.body_rev,
              fields: { ...(w.rec.fields ?? {}), reviews: w.reviews },
            });
          }
        });
        if (saved.length !== chunk.length) stale = true;
      } catch {
        stale = true;
      }
    } else {
      for (const w of chunk) {
        try {
          const saved = await v.updateRecord(w.rec.id, { if_updated_at: w.rec.updatedAt!, fields: { reviews: w.reviews } });
          wrote++;
          recovered.set(w.rec.id, {
            ...w.rec,
            updatedAt: saved.updatedAt ?? w.rec.updatedAt,
            body_rev: saved.body_rev ?? w.rec.body_rev,
            fields: { ...(w.rec.fields ?? {}), reviews: w.reviews },
          });
        } catch { /* left to retry next load */ }
      }
    }
  }

  return { rows: recs.map((r) => recovered.get(r.id) ?? r), stale, wrote };
}

/** Load all cards with `includeBody: false` (500/page) and lazily backfill any legacy reviewed cards once. */
export async function loadCards(
  v: Pick<AppletVault, "queryRecords" | "getRecord" | "updateRecord" | "updateRecords">,
): Promise<{ rows: AppletRecord[]; whole: boolean; stale: boolean; wrote: number }> {
  const cr = await readAllRecords(v, CARDS, false);
  const bf = await backfillCardReviews(cr.rows, v);
  return { rows: bf.rows, whole: cr.whole, stale: bf.stale, wrote: bf.wrote };
}

export type AnswerResult =
  | { kind: "saved"; res: Review; rec: AppletRecord }
  | { kind: "answeredElsewhere"; rec: AppletRecord };

/** Record an answer on a card. If the card was loaded without its body (missing or null), fetches the full record
 *  first so prior markdown lines are never clobbered, checks for concurrent answers from another device, and writes
 *  both updated `fields` (including `reviews`) and appended `body` with `if_updated_at` and `if_body_rev`. */
export async function answerCard(
  currentRec: AppletRecord,
  rating: Rating,
  o: { today: string; at: string; stamp: string; peeked: boolean },
  v: Pick<AppletVault, "getRecord" | "updateRecord">,
): Promise<AnswerResult> {
  const write = async (rec: AppletRecord): Promise<AnswerResult> => {
    let base = rec;
    if (base.body == null) {
      const full = await v.getRecord(base.id);
      if (!full?.updatedAt) throw new Error("the card couldn't be read");
      if ((full.fields?.last_reviewed ?? null) !== (currentRec.fields?.last_reviewed ?? null)) {
        return { kind: "answeredElsewhere", rec: full };
      }
      base = { ...full, body: full.body ?? "" };
    }
    const res = schedule(schedFromCard(base.fields ?? {}, base.body, o.today), rating, o.today, o.peeked);
    const line = formatReviewLine(res, o.stamp, o.peeked);
    const reviews = [...reviewLineStrings(base.fields, base.body), line];
    const fields: Record<string, unknown> = { ...schedFields(res.card, o.at), reviews };
    const body = appendReviewLine(base.body ?? "", line);
    const saved = await v.updateRecord(base.id, {
      if_updated_at: base.updatedAt ?? "",
      ...(base.body_rev ? { if_body_rev: base.body_rev } : {}),
      body,
      fields,
    });
    const kept: Record<string, unknown> = { ...base.fields, ...fields };
    delete kept.ease;
    return { kind: "saved", res, rec: { ...base, updatedAt: saved.updatedAt, body_rev: saved.body_rev, body, fields: kept } };
  };
  try {
    return await write(currentRec);
  } catch (e) {
    if (!conflictErr(e)) throw e;
    const fresh = await v.getRecord(currentRec.id);
    if (!fresh?.updatedAt) throw e;
    if ((fresh.fields?.last_reviewed ?? null) !== (currentRec.fields?.last_reviewed ?? null)) {
      return { kind: "answeredElsewhere", rec: fresh };
    }
    return await write({ ...fresh, body: fresh.body ?? "" });
  }
}
// ── end pure ──

const CSS = `
.lang-summary { margin: 0 0 var(--gap); font: var(--fs-body)/1.45 var(--sans); color: var(--muted); font-variant-numeric: tabular-nums; }
.lang-specimen { margin: 0 0 var(--gap); }
.lang-deva { margin: 0; font: var(--title-weight) var(--fs-display)/1.5 var(--serif); color: var(--text); overflow-wrap: anywhere; }
.lang-big { margin: 0; font: var(--title-weight) var(--fs-title)/1.25 var(--serif); color: var(--text); overflow-wrap: anywhere; }
.lang-translit { margin: 2px 0 0; font: italic var(--fs-lead)/1.4 var(--serif); color: var(--muted); overflow-wrap: anywhere; }
.lang-kicker { margin: 0 0 4px; font: 600 var(--fs-label) var(--sans); letter-spacing: var(--label-track); text-transform: var(--label-transform); font-variant-caps: var(--label-caps); color: var(--label-ink); }
.lang-prompt { margin: 0 0 var(--gap); font: italic var(--fs-small)/1.4 var(--serif); color: var(--muted); }
.lang-cue { margin: 0 0 8px; padding: calc(var(--pad) * .8) var(--pad); border-left: var(--line-quote); background: var(--tint); border-radius: var(--radius-field); font: var(--fs-lead)/1.5 var(--serif); color: var(--text); }
.lang-memory { margin: 0; padding: 2px 0 2px 12px; border-left: var(--line-quote); font: italic var(--fs-body)/1.5 var(--serif); color: var(--text); }
.lang-media { margin: 0 0 var(--gap); }
.lang-pic { display: block; width: 100%; max-width: 480px; height: auto; max-height: 220px; object-fit: cover; border-radius: var(--radius-field); background: var(--tint); }
.lang-audio { display: block; width: 100%; max-width: 420px; }
.lang-block { margin: 0 0 var(--gap); }
.lang-text { margin: 0; font: var(--fs-body)/1.5 var(--serif); color: var(--text); overflow-wrap: anywhere; }
.lang-muted { margin: 4px 0 0; font: var(--fs-small)/1.45 var(--sans); color: var(--muted); }
.lang-divider { margin: var(--gap) 0; border: 0; border-top: var(--line-head); }
.lang-rate { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; margin-top: var(--gap); }
.lang-rate.lang-one { grid-template-columns: minmax(0, 1fr); }
.lang-rate button { width: 100%; min-height: 48px; flex-direction: column; gap: 2px; padding: 8px 4px; }
.lang-ivl { font: var(--fs-label) var(--sans); opacity: .8; font-variant-numeric: tabular-nums; }
.lang-match { margin: 0 0 var(--gap); padding: 8px 8px; border-radius: var(--radius-field); background: var(--tint); font: var(--fs-small)/1.4 var(--sans); color: var(--text); }
.lang-gap { margin-top: var(--gap); }
.lang-listen { margin: 0 0 var(--gap); }
.lang-listen .pa-actions { flex-wrap: wrap; }
.lang-compare { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-top: 8px; }
.lang-compare button { width: 100%; min-height: 44px; }
.lang-ops { display: inline-flex; gap: 4px; align-items: center; }
.lang-tag { font: 600 var(--fs-label) var(--sans); letter-spacing: var(--label-track); text-transform: var(--label-transform); font-variant-caps: var(--label-caps); color: var(--label-ink); padding-top: 4px; }
.lang-band { font: 600 var(--fs-label) var(--sans); letter-spacing: var(--label-track); text-transform: var(--label-transform); font-variant-caps: var(--label-caps); }
.lang-band-shaky { color: var(--danger); }
.lang-band-solid { color: var(--text); }
.lang-band-known { color: var(--accent); }
.lang-band-new { color: var(--muted); }
.lang-week { margin: 0; font: var(--fs-lead)/1.4 var(--serif); color: var(--text); font-variant-numeric: tabular-nums; }
.lang-line-text { margin: 0; font: var(--fs-lead)/1.6 var(--serif); color: var(--text); overflow-wrap: anywhere; }
.lang-line-translit { margin: 2px 0 4px; font: italic var(--fs-body)/1.5 var(--serif); color: var(--muted); overflow-wrap: anywhere; }
.lang-line-word { background: var(--tint); color: var(--text); font-style: normal; font-weight: 600; padding: 0 2px; border-radius: 3px; }
.lang-step { display: inline-flex; align-items: center; gap: 8px; font: var(--fs-small) var(--sans); color: var(--muted); font-variant-numeric: tabular-nums; }
`;

type WordRec = { rec: AppletRecord; data: WordData };
type CardRec = { rec: AppletRecord; sched: Sched; word: string; language: string; ask: Ask; lines: ReviewLine[] };
type Media = { name: string; type: string; bytes: ArrayBuffer; url: string };
/** What he changed in today's plan: words swapped out, lines dropped (`<language>:<line>`). */
type PlanEdits = { day: string; skip: string[]; dropped: string[] };
const LISTS = "Lists/";
const TEXTS = "Texts/";

/** A picture or sound attached to a word, as a blob: URL (vault.file); `local` is one just added on this device. */
function useMedia(id: string | undefined, path: string | null | undefined, local?: string): { url: string | null; missing: boolean } {
  const key = `${id ?? ""}\n${path ?? ""}\n${local ?? ""}`;
  const [got, setGot] = useState<{ key: string; url: string | null; missing: boolean }>({ key, url: local ?? null, missing: false });
  useEffect(() => {
    if (local) { setGot({ key, url: local, missing: false }); return; }
    if (!id || !path) { setGot({ key, url: null, missing: false }); return; }
    if (typeof vault.file !== "function") { setGot({ key, url: null, missing: true }); return; }
    let on = true, url: string | null = null;
    setGot({ key, url: null, missing: false });
    vault.file(id, path).then((blob: Blob) => { if (!on) return; url = URL.createObjectURL(blob); setGot({ key, url, missing: false }); }, () => { if (on) setGot({ key, url: null, missing: true }); });
    return () => { on = false; if (url) URL.revokeObjectURL(url); };
  }, [key, id, path, local]);
  // what another word's picture or sound did is never this one's (a card changed and the effect hasn't run yet)
  return got.key === key ? got : { url: local ?? null, missing: false };
}

const readAll = (pathPrefix: string, includeBody: boolean) => readAllRecords(vault, pathPrefix, includeBody);
type NewRecord = { path: string; body: string; types?: string[]; tags?: string[]; fields?: Record<string, unknown> };
/** Create records in batches of up to 500 when the app has `createRecords`, else one by one. Keeps each item's fields
 *  and body on the returned record so callers can keep created records in state without reloading. */
async function createBatch(recs: readonly NewRecord[]): Promise<AppletRecord[]> {
  if (!recs.length) return [];
  const merge = (made: AppletRecord, src: NewRecord): AppletRecord => ({
    ...made,
    path: made.path ?? src.path,
    fields: made.fields && Object.keys(made.fields).length ? made.fields : src.fields,
    body: made.body ?? src.body,
  });
  const out: AppletRecord[] = [];
  if (typeof vault.createRecords === "function") {
    for (let i = 0; i < recs.length; i += BATCH_SIZE) {
      const chunk = recs.slice(i, i + BATCH_SIZE);
      const made = await vault.createRecords(chunk);
      for (let j = 0; j < made.length; j++) out.push(merge(made[j], chunk[j]));
    }
    return out;
  }
  for (const r of recs) out.push(merge(await vault.createRecord(r), r));
  return out;
}
/** The records made here added to what is shown, each once (a load may have read them meanwhile). */
function withNew<T extends { rec: AppletRecord }>(prev: T[] | null | undefined, made: T[]): T[] {
  const have = new Set((prev ?? []).map((x) => x.rec.id));
  return [...(prev ?? []), ...made.filter((x) => !have.has(x.rec.id))];
}
function cardFromRecord(rec: AppletRecord, t: string): CardRec {
  const f = rec.fields ?? {};
  const ask = ASKS.includes(f.ask as Ask) ? (f.ask as Ask) : "word-to-meaning";
  const word = typeof f.word === "string" ? f.word.normalize("NFC") : "";
  return { rec, sched: schedFromCard(f, rec.body, t), word, language: langKey(typeof f.language === "string" ? f.language : rec.path.slice(CARDS.length).split("/")[0] ?? ""), ask, lines: parseReviewLines(reviewLineStrings(f, rec.body)) };
}
const conflict = conflictErr;

const today = () => when.stamp(Date.now()).slice(0, 10);
const storage = (p: string) => (p.startsWith("/api/storage/") ? p : `/api/storage/${p.replace(/^\/+/, "")}`);
const pctOf = (r: number | null) => (r === null ? "" : pct(r));
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The word large, with its transliteration: Devanagari and IAST together for Sanskrit. */
function Specimen({ w }: { w: WordData }) {
  if (langKey(w.language) === "sanskrit") {
    const p = sanskritPair(w.word, w.translit);
    return <div className="lang-specimen"><p className="lang-deva" lang="sa-Deva">{p.deva}</p><p className="lang-translit">{p.iast}</p></div>;
  }
  return <div className="lang-specimen"><p className="lang-big" lang={htmlLang(w.language)}>{w.word}</p>{w.translit && <p className="lang-translit">{w.translit}</p>}</div>;
}

function From({ w, path }: { w: WordData; path: string }) {
  if (!w.from) return null;
  const p = fromPath(w.from);
  return <p className="lang-text">{p ? <Link to={`[[${p}]]`} from={path}>{fromLabel(p)}</Link> : w.from}</p>;
}

/** Texts read once a session, by path: a card's back shows the line its word was met in. */
const textCache = new Map<string, Promise<AppletRecord | null>>();
const readText = (path: string) => {
  let got = textCache.get(path);
  if (!got) { got = vault.getRecord(path).catch(() => null); textCache.set(path, got); }
  return got;
};

/** Where a word was met: in a text he practises, that line with the word marked, and ▶ the line as it is chanted
 *  (its slice of the recording); otherwise the place as written. */
function WhereMet({ w, rec }: { w: WordData; rec: AppletRecord }) {
  const at = typeof rec.fields?.at === "string" ? rec.fields.at : null;
  const src = at ? fromPath(w.from) : null;
  const [text, setText] = useState<{ src: string; rec: AppletRecord | null } | null>(null);
  useEffect(() => {
    if (!src) return;
    let on = true;
    void readText(src).then((r) => { if (on) setText({ src, rec: r }); });
    return () => { on = false; };
  }, [src]);
  const back = text && text.src === src && text.rec ? textBack(text.rec, at) : null;
  const sound = useMedia(back?.slice ? text?.rec?.id : undefined, back?.slice?.path);
  const audio = useRef<HTMLAudioElement>(null);
  const stopAt = useRef<number | null>(null);
  if (!back) return <div className="lang-block"><p className="lang-kicker">Where I met it</p><From w={w} path={rec.path} /></div>;
  const playLine = () => {
    const a = audio.current;
    if (!a || !back.slice) return;
    a.pause();
    a.currentTime = back.slice.start;
    stopAt.current = back.slice.end;
    void a.play().catch(() => {});
  };
  return (
    <div className="lang-block lang-line" dir={back.rtl ? "rtl" : undefined}>
      <p className="lang-kicker">Where I met it: <Link to={`[[${src}]]`} from={rec.path}>{back.title}</Link>, {back.ref}</p>
      {back.translit && back.text && <p className="lang-line-text" lang={langKey(w.language) === "sanskrit" ? "sa-Deva" : undefined}>{back.text}</p>}
      <p className="lang-line-translit" aria-label="The line, the word marked">
        {back.tokens.map((t, i) => <span key={i}>{i > 0 && " "}{t.mark ? <mark className="lang-line-word">{t.t}</mark> : t.t}</span>)}
      </p>
      <p className="lang-muted">{back.word}{back.gloss ? `: ${back.gloss}` : ""}</p>
      {back.slice && sound.url && (
        <>
          <audio ref={audio} className="lang-line-audio" src={sound.url} preload="auto" onTimeUpdate={(e) => {
            const a = e.currentTarget;
            if (stopAt.current !== null && a.currentTime >= stopAt.current) { a.pause(); stopAt.current = null; }
          }} />
          <div className="pa-actions"><Button small aria-label="Play the line" onClick={playLine}>▶ The line</Button></div>
        </>
      )}
    </div>
  );
}

/** Play an audio element from its start, at `rate` (slow keeps the pitch). */
const play = (a: HTMLAudioElement | null, rate = 1) => {
  if (!a) return;
  a.pause();
  a.currentTime = 0;
  a.playbackRate = rate;
  a.preservesPitch = true;
  void a.play().catch(() => {});
};
const SLOW = 0.7;

/** Listen and repeat: ▶ the word, ▶ slowly, then his own attempt recorded and played beside it. He is the judge; his
 *  recording stays only on this screen unless he taps Keep (`onKeep`). Without `onKeep`, only the two players. */
function ListenRepeat({ url, autoPlay, onKeep, kept }: { url: string; autoPlay?: boolean; onKeep?: (m: { bytes: ArrayBuffer; type: string }) => Promise<void>; kept?: string | null }) {
  const model = useRef<HTMLAudioElement>(null);
  const yours = useRef<HTMLAudioElement>(null);
  const [mine, setMine] = useState<{ bytes: ArrayBuffer; type: string; url: string } | null>(null);
  const [keeping, setKeeping] = useState(false);
  const [keptNow, setKeptNow] = useState(false);
  useEffect(() => () => { if (mine) URL.revokeObjectURL(mine.url); }, [mine]);
  return (
    <div className="lang-listen">
      <audio ref={model} className="lang-audio lang-model" src={url} preload="auto" autoPlay={autoPlay} />
      <div className="pa-actions">
        <Button small aria-label="Listen" onClick={() => play(model.current)}>▶ Listen</Button>
        <Button small aria-label="Slow" onClick={() => play(model.current, SLOW)}>▶ Slow</Button>
        {onKeep && <VoiceRecord small max_s={10} label="Record yourself" onRecorded={(r) => { setKeptNow(false); setMine({ bytes: r.bytes, type: r.type, url: URL.createObjectURL(new Blob([r.bytes], { type: r.type })) }); }}>{mine ? "Record again" : "Record yourself"}</VoiceRecord>}
      </div>
      {mine && (
        <>
          <audio ref={yours} className="lang-attempt" src={mine.url} preload="auto" autoPlay />
          <div className="lang-compare" role="group" aria-label="The word and yours">
            <Button aria-label="Play the word" onClick={() => play(model.current)}>▶ The word</Button>
            <Button aria-label="Play yours" onClick={() => play(yours.current)}>▶ Yours</Button>
          </div>
          <div className="pa-actions lang-gap">
            {keptNow ? <p className="lang-muted">Kept on the word.</p> : (
              <>
                <Button small busy={keeping} onClick={async () => {
                  if (!onKeep || keeping) return;
                  setKeeping(true);
                  try { await onKeep(mine); setKeptNow(true); }
                  catch (e) { toast(`Yours wasn't kept: ${errText(e)}`, { error: true }); }
                  finally { setKeeping(false); }
                }}>Keep</Button>
                <Button small kind="quiet" onClick={() => setMine(null)}>Let it go</Button>
              </>
            )}
          </div>
        </>
      )}
      {!mine && kept && <p className="lang-muted">You kept one of yours: it plays on the word's page.</p>}
    </div>
  );
}

/** One line of Today's plan as a row: what, why, and its Swap or Drop. */
const planRow = (line: PlanLine, onSwap?: () => void, onDrop?: () => void) => ({
  key: line.key,
  title: line.title,
  meta: line.reason,
  strong: !line.key.startsWith("new:"),
  aside: line.coming || onSwap || onDrop ? (
    <span className="lang-ops">
      {line.coming && <span className="lang-tag">coming</span>}
      {onSwap && <Button small kind="quiet" aria-label={`Swap ${line.title}`} onClick={onSwap}>Swap</Button>}
      {onDrop && <Button small kind="quiet" aria-label={`Drop ${line.title}`} onClick={onDrop}>Drop</Button>}
    </span>
  ) : undefined,
});

export default function Languages() {
  const [words, setWords] = useState<WordRec[] | null>(null);
  const [cards, setCards] = useState<CardRec[] | null>(null);
  const [lists, setLists] = useState<AppletRecord[]>([]);
  // the texts he practises (Texts/, read only): how many hold a word orders new words where no list does
  const [texts, setTexts] = useState<AppletRecord[]>([]);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [tab, setTab] = useSaved<"today" | "words">("tab", "today");
  const [langFilter, setLangFilter] = useSaved<string>("lang", "all");
  // Today's language: Spanish first while he has Spanish words (its own key, so an older "all" doesn't hold it)
  const [todayLangSaved, setTodayLang] = useSaved<string | null>("today-lang", null);
  const [newWords, setNewWords] = useSaved<number>("new-words", NEW_WORDS_PER_DAY);
  const [edits, setEdits] = useSaved<PlanEdits | null>("plan", null);
  const [sortBy, setSortBy] = useSaved<"az" | "weakest">("sort", "az");
  const [query, setQuery] = useState("");
  const [openWordId, setOpenWordId] = useSaved<string | null>("word", null);
  // a review: the cards left, in order (null: not reviewing)
  const [queue, setQueue] = useState<string[] | null>(null);
  const [reviewed, setReviewed] = useState(0);
  const [revealed, setRevealed] = useState(false);
  // the word shown before the answer, on a card that tests it
  const [peeked, setPeeked] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [cardOpen, setCardOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [editingList, setEditingList] = useState(false);
  const [seeding, setSeeding] = useState(false);
  // pictures and sounds added on this device, shown at once
  const [local, setLocal] = useState<Record<string, string>>({});
  const localRef = useRef(local);
  localRef.current = local;
  useEffect(() => () => { for (const u of Object.values(localRef.current)) URL.revokeObjectURL(u); }, []);
  const day = today();

  const making = useRef(false);
  /** Each word's missing cards, made in one batch: for a word added here, by Library or by Uni; and the words typed. */
  const makeCards = useCallback(async (ws: WordRec[], cs: CardRec[]): Promise<{ cards: AppletRecord[]; typed: WordRec[]; stale: boolean }> => {
    if (making.current) return { cards: [], typed: [], stale: false };
    making.current = true;
    try {
      const { typed, stale } = await typeWords(ws, vault);
      const have = new Set(cs.map((c) => c.rec.path.normalize("NFC")));
      const t = today();
      const todo: { word: string; rec: NewRecord }[] = [];
      for (const w of ws) {
        for (const c of missingCards(w.data, w.rec.path.normalize("NFC"), t, have)) {
          have.add(c.path.normalize("NFC"));
          todo.push({ word: w.data.word, rec: { path: c.path, types: ["card"], fields: c.fields, body: c.body } });
        }
      }
      if (!todo.length) return { cards: [], typed, stale };
      try {
        return { cards: await createBatch(todo.map((x) => x.rec)), typed, stale };
      } catch (e) {
        if (!conflict(e)) {
          toast(`Cards couldn't be made: ${errText(e)}`, { error: true });
          return { cards: [], typed, stale };
        }
        // another device made one of them meanwhile (the batch wrote none): the rest one by one, skipping those there
        const made: AppletRecord[] = [];
        for (const x of todo) {
          try {
            const m = await vault.createRecord(x.rec);
            made.push({ ...m, path: m.path ?? x.rec.path, fields: m.fields && Object.keys(m.fields).length ? m.fields : x.rec.fields, body: m.body ?? x.rec.body });
          } catch (err) {
            if (conflict(err)) continue;
            toast(`Cards for ${x.word} couldn't be made: ${errText(err)}`, { error: true });
            return { cards: made, typed, stale };
          }
        }
        return { cards: made, typed, stale };
      }
    } finally {
      making.current = false;
    }
  }, []);

  /** `again`: the second read of one load, after a typing batch that may have saved some (read once more at most). */
  const read = useCallback(async (again: boolean): Promise<void> => {
    try {
      const none = () => ({ rows: [] as AppletRecord[], whole: true });
      const [wr, cr, lr, tr] = await Promise.all([readAll(WORDS, false), loadCards(vault), readAll(LISTS, true).catch(none), readAll(TEXTS, false).catch(none)]);
      // Refresh the shell's kept card list after a one-time legacy backfill so the next app open sees fields.reviews immediately.
      if (cr.wrote > 0 && !cr.stale) await readAll(CARDS, false).catch(() => {});
      const ws = wr.rows.map((rec) => ({ rec, data: wordFromRecord(rec) }));
      const t = today();
      const cs = cr.rows.map((rec) => cardFromRecord(rec, t));
      setWords(ws);
      setCards(cs);
      setLists(lr.rows);
      setTexts(tr.rows.filter((r) => Array.isArray(r.fields?.verses)));
      setLoadError(null);
      // with more than the kit reads, a word's cards may be there unread: none are made then
      if (wr.whole && cr.whole) {
        const { cards: added, typed, stale } = await makeCards(ws, cs);
        if ((stale || cr.stale) && !again) return await read(true);
        if (added.length) setCards((prev) => withNew(prev ?? cs, added.map((rec) => cardFromRecord(rec, t))));
        if (typed.length) {
          const byId = new Map(typed.map((w) => [w.rec.id, w]));
          setWords((prev) => (prev ?? ws).map((w) => byId.get(w.rec.id) ?? w));
        }
      } else if (cr.stale && !again) {
        return await read(true);
      }
    } catch (e) {
      setLoadError(e);
    }
  }, [makeCards]);
  const load = useCallback(async (): Promise<void> => read(false), [read]);

  useEffect(() => {
    void ready().then(load);
    return onOpen((o) => {
      if (o.note.path.startsWith(CARDS)) { setOpenWordId(null); setQueue([o.note.id]); setRevealed(false); setPeeked(false); setTyped(""); }
      else if (o.note.path.startsWith(WORDS)) { setQueue(null); setOpenWordId(o.note.id); }
    });
  }, [load, setOpenWordId]);

  const wordById = useMemo(() => new Map((words ?? []).map((w) => [w.rec.id, w])), [words]);
  const wordByPath = useMemo(() => new Map((words ?? []).map((w) => [w.rec.path.normalize("NFC"), w])), [words]);
  const wordByKey = useMemo(() => new Map((words ?? []).map((w) => [wordKey(w.data), w])), [words]);
  const cardById = useMemo(() => new Map((cards ?? []).map((c) => [c.rec.id, c])), [cards]);
  /** Each word's cards, by the word's path: a row of the list asks once, not of every card. */
  const cardsByWord = useMemo(() => {
    const m = new Map<string, CardRec[]>();
    for (const c of cards ?? []) { const l = m.get(c.word); if (l) l.push(c); else m.set(c.word, [c]); }
    return m;
  }, [cards]);
  const planWords = useMemo(() => (words ?? []).map((w) => ({ path: w.rec.path.normalize("NFC"), language: w.data.language, word: w.data.word })), [words]);
  const planCards = useMemo(() => (cards ?? []).map((c) => ({ id: c.rec.id, word: c.word, language: c.language, ask: c.ask, sched: c.sched, lines: c.lines })), [cards]);
  const languages = useMemo(() => {
    const set = new Set<string>();
    for (const w of words ?? []) set.add(w.data.language);
    return [...set].sort((a, b) => (a === "spanish" ? -1 : b === "spanish" ? 1 : a.localeCompare(b)));
  }, [words]);
  const todayLang = todayLangSaved && languages.includes(todayLangSaved) ? todayLangSaved : languages.includes("spanish") ? "spanish" : languages[0] ?? "spanish";
  /** His list for a language, commonest first: his own record once he has one, else the one that ships (Spanish). */
  const listRec = lists.find((r) => r.path.normalize("NFC") === `${LISTS}${langName(todayLang)}`) ?? null;
  const list = useMemo(() => (listRec ? parseWordList(listRec.body ?? "") : todayLang === "spanish" ? [...SPANISH_TOP] : []), [listRec, todayLang]);
  const todayEdits: PlanEdits = useMemo(() => (edits && edits.day === day ? edits : { day, skip: [], dropped: [] }), [edits, day]);
  /** Where no list orders new words (Sanskrit), how many of his texts in that language hold each word. */
  const inTexts = useMemo(() => {
    const mine = texts.filter((t) => textLanguage(typeof t.fields?.language === "string" ? t.fields.language : "sa") === todayLang);
    if (list.length || !mine.length) return undefined;
    const n = textCounts(mine);
    return Object.fromEntries((words ?? []).filter((w) => w.data.language === todayLang).map((w) => [w.rec.path.normalize("NFC"), n[wordKey(w.data)] ?? 0]));
  }, [texts, list, todayLang, words]);
  const plan = useMemo(() => planToday(planCards, planWords, { language: todayLang, today: day, newWords, list, skip: todayEdits.skip, texts: inTexts }), [planCards, planWords, todayLang, day, newWords, list, todayEdits.skip, inTexts]);
  const lines = useMemo(() => planLines(plan), [plan]);
  const dropped = new Set(todayEdits.dropped.filter((k) => k.startsWith(`${todayLang}:`)).map((k) => k.slice(todayLang.length + 1)));
  const shownLines = lines.filter((l) => !dropped.has(l.key));
  const planIds = [...new Set(shownLines.filter((l) => l.key !== "new").flatMap((l) => l.ids))];
  const weeks = useMemo(() => weeklyProgress(planCards, planWords, { language: todayLang, today: day, list, weeks: 4 }), [planCards, planWords, todayLang, day, list]);
  /** Each word's strength and what is slipping, by the word's path. */
  const strength = useMemo(() => {
    const m = new Map<string, { band: Band; recall: number | null; slipping: string[] }>();
    for (const [path, cs] of cardsByWord) {
      const s = wordStrength(cs, day);
      m.set(path, { ...s, slipping: [...new Set(cs.flatMap((c) => slipping(c, day)))] });
    }
    return m;
  }, [cardsByWord, day]);
  const dueIds = useMemo(() => new Set((cards ?? []).filter((c) => c.sched.state !== "new" && isDue(c.sched, day)).map((c) => c.rec.id)), [cards, day]);

  const editPlan = (f: (e: PlanEdits) => PlanEdits) => setEdits(f(todayEdits));

  const openWord = openWordId ? wordById.get(openWordId) ?? null : null;
  const current = queue?.length ? cardById.get(queue[0]) ?? null : null;
  const currentWord = current ? wordByPath.get(current.word) ?? null : null;
  // once cards and words are read, a card in the queue that isn't there, or whose word isn't, is passed over
  useEffect(() => { if (queue?.length && cards && words && (!current || !currentWord)) setQueue((q) => (q ?? []).slice(1)); }, [queue, cards, words, current, currentWord]);

  const endReview = useCallback(() => { setQueue(null); setRevealed(false); setPeeked(false); setTyped(""); }, []);
  const closeWord = useCallback(() => setOpenWordId(null), [setOpenWordId]);
  useEffect(() => (queue !== null ? onBack(endReview) : openWordId ? onBack(closeWord) : undefined), [queue, openWordId, endReview, closeWord]);
  useEffect(() => { window.scrollTo(0, 0); }, [queue === null, openWordId, current?.rec.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const startReview = (ids: string[]) => {
    if (!ids.length) { toast("Nothing due."); return; }
    setOpenWordId(null);
    setReviewed(0);
    setQueue(ids);
    setRevealed(false); setPeeked(false);
    setTyped("");
  };

  /** An answer being written: a second tap or key before the screen redraws is not a second answer. */
  const answering = useRef(false);
  const rate = useCallback(async (rating: Rating) => {
    if (!current || answering.current) return;
    answering.current = true;
    setBusy(true);
    try {
      const at = new Date().toISOString(), stamp = when.stamp(Date.now());
      const done = await answerCard(current.rec, rating, { today: today(), at, stamp, peeked }, vault);
      if (done.kind === "answeredElsewhere") {
        const fresh = done.rec;
        setCards((cs) => (cs ?? []).map((c) => (c.rec.id === fresh.id ? { ...c, rec: fresh, sched: schedFromCard(fresh.fields ?? {}, fresh.body, today()), lines: parseReviewLines(reviewLineStrings(fresh.fields, fresh.body)) } : c)));
        setQueue((q) => (q ?? []).slice(1));
        setRevealed(false); setPeeked(false);
        setTyped("");
        toast("This card was just answered on another device. On to the next.");
        return;
      }
      const res = done.res;
      const next: CardRec = { ...current, rec: done.rec, sched: res.card, lines: parseReviewLines(reviewLineStrings(done.rec.fields, done.rec.body)) };
      setCards((cs) => (cs ?? []).map((c) => (c.rec.id === next.rec.id ? next : c)));
      setReviewed((n) => n + 1);
      // again today (Again, Hard while learning, or a peek): a few cards on, in place of FSRS's minute steps
      setQueue((q) => { const rest = (q ?? []).slice(1); return res.card.interval === 0 ? [...rest.slice(0, 3), next.rec.id, ...rest.slice(3)] : rest; });
      setRevealed(false); setPeeked(false);
      setTyped("");
    } catch (e) {
      toast(`The review wasn't saved: ${errText(e)}`, { error: true });
    } finally {
      answering.current = false;
      setBusy(false);
    }
  }, [current, peeked]);

  // Space or Enter shows the answer; 1–4 rate it (after a peek, only 1)
  useEffect(() => {
    if (!current) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as Element | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "BUTTON") return;
      if (!revealed && (e.key === " " || e.key === "Enter")) { e.preventDefault(); setRevealed(true); return; }
      const r = ({ "1": "again", "2": "hard", "3": "good", "4": "easy" } as Record<string, Rating>)[e.key];
      if (revealed && r && (!peeked || r === "again")) { e.preventDefault(); void rate(r); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current, revealed, peeked, rate]);

  const shown = currentWord ?? openWord;
  const pic = useMedia(shown?.rec.id, shown?.data.picture, shown?.data.picture ? local[shown.data.picture] : undefined);
  const sound = useMedia(shown?.rec.id, shown?.data.sound, shown?.data.sound ? local[shown.data.sound] : undefined);
  const attemptPath = typeof openWord?.rec.fields?.attempt === "string" ? (openWord.rec.fields.attempt as string) : null;
  const attempt = useMedia(openWord?.rec.id, attemptPath, attemptPath ? local[attemptPath] : undefined);

  /** Attach a file to a word, write its field (and the picture into its body), and keep it on screen at once. */
  const attachTo = async (w: WordRec, kind: "picture" | "sound" | "attempt", m: { bytes: ArrayBuffer; type: string }) => {
    const up = await vault.attach(w.rec.id, m.bytes, m.type, { transcribe: false });
    const at = storage(up.path);
    const fresh = await vault.getRecord(w.rec.id);
    if (!fresh?.updatedAt) throw new Error("the word couldn't be read");
    await vault.updateRecord(w.rec.id, {
      if_updated_at: fresh.updatedAt,
      ...(kind === "picture" && fresh.body_rev ? { if_body_rev: fresh.body_rev } : {}),
      fields: { [kind]: at },
      ...(kind === "picture" ? { body: withPicture(fresh.body ?? "", at, w.data.cue || w.data.gloss || w.data.word) } : {}),
    });
    setLocal((l) => ({ ...l, [at]: URL.createObjectURL(new Blob([m.bytes], { type: m.type })) }));
  };

  const pickPicture = async (): Promise<Media | null> => {
    const files = await app.pick({ accept: "image/*", multiple: false });
    const f = files[0];
    return f ? { name: f.name, type: f.type, bytes: f.bytes, url: URL.createObjectURL(new Blob([f.bytes], { type: f.type })) } : null;
  };

  const saveField = async (w: WordRec, name: string, value: unknown) => {
    const fresh = await vault.getRecord(w.rec.id);
    if (!fresh?.updatedAt) throw new Error("the word couldn't be read");
    const v = typeof value === "string" ? value.trim() : value;
    const saved = await vault.updateRecord(w.rec.id, { if_updated_at: fresh.updatedAt, fields: { [name]: v === "" ? null : v } });
    const fields: Record<string, unknown> = { ...(fresh.fields ?? {}), [name]: v };
    if (v === "" || v === null) delete fields[name];
    const rec: AppletRecord = { ...fresh, updatedAt: saved.updatedAt, fields };
    setWords((ws) => ws?.map((x) => (x.rec.id === rec.id ? { rec, data: wordFromRecord(rec) } : x)) ?? ws);
  };

  /** His list for Today's language, saved as its own record (Lists/<Language>), which Uni can edit too. */
  const saveList = async (text: string) => {
    const body = `${parseWordList(text).join("\n")}\n`;
    if (listRec) {
      const fresh = await vault.getRecord(listRec.id);
      if (!fresh?.updatedAt) throw new Error("the list couldn't be read");
      await vault.updateRecord(listRec.id, { if_updated_at: fresh.updatedAt, ...(fresh.body_rev ? { if_body_rev: fresh.body_rev } : {}), body });
    } else {
      await vault.createRecord({ path: `${LISTS}${langName(todayLang)}`, types: ["word-list"], fields: { language: todayLang }, body });
    }
    await load();
  };

  const seed = async () => {
    if (seeding) return;
    if (making.current) { toast("Still making cards. Try again in a moment."); return; }
    setSeeding(true);
    // a load between the two batches (pull to refresh) must not make these words' cards too: the card batch would conflict
    making.current = true;
    try {
      const toAdd = starterWords().filter((r) => !wordByPath.has(r.path) && !wordByKey.has(wordKey(wordFromRecord(r))));
      if (!toAdd.length) { toast("0 words added."); return; }
      const t = today();
      // Batch 1: starter words; Batch 2: their cards (words exist first so typed `word` references link cleanly).
      const madeWords = await createBatch(toAdd);
      const newWords: WordRec[] = madeWords.map((rec) => ({ rec, data: wordFromRecord(rec) }));
      const have = new Set((cards ?? []).map((c) => c.rec.path.normalize("NFC")));
      const cardDefs: NewRecord[] = [];
      for (const w of newWords) {
        for (const c of missingCards(w.data, w.rec.path.normalize("NFC"), t, have)) {
          have.add(c.path.normalize("NFC"));
          cardDefs.push({ path: c.path, types: ["card"], fields: c.fields, body: c.body });
        }
      }
      const madeCards = await createBatch(cardDefs);
      const newCards: CardRec[] = madeCards.map((rec) => cardFromRecord(rec, t));
      setWords((prev) => withNew(prev, newWords));
      setCards((prev) => withNew(prev, newCards));
      toast(`${plural(newWords.length, "word")} added, with their cards.`);
    } catch (e) {
      making.current = false;
      toast(`The starter words weren't all added: ${errText(e)}`, { error: true });
      await load();
    } finally {
      making.current = false;
      setSeeding(false);
    }
  };

  // ── Review ──
  if (queue !== null) {
    if (!cards || !words || (queue.length > 0 && (!current || !currentWord))) {
      return (
        <Page title="Review" back={{ label: "Today", onPress: endReview }}>
          {loadError ? <Problem error={loadError} onRetry={() => void load()}>Your words couldn't be read.</Problem> : <Loading />}
        </Page>
      );
    }
    if (!current || !currentWord) {
      return (
        <Page title="Review" kicker={when.date(Date.now())} back={{ label: "Today", onPress: endReview }}>
          <style>{CSS}</style>
          <Card title="Done for now">
            <p className="lang-text">{reviewed ? `${plural(reviewed, "card")} reviewed.` : "Nothing left to review."} {planIds.length ? `${planIds.length} more in today's plan.` : "Nothing else is in today's plan."}</p>
            <div className="pa-actions lang-gap">
              <Button kind="primary" onClick={endReview}>Back to Today</Button>
              {planIds.length > 0 && <Button onClick={() => startReview(planIds)}>Keep going ({planIds.length})</Button>}
            </div>
          </Card>
        </Page>
      );
    }
    const w = currentWord.data;
    // a picture that can't be read is no picture: the card shows the word, never the idea in its place
    const face = cardFace(current.ask, pic.missing ? { ...w, picture: null } : w);
    const ivl = previewIntervals(current.sched, day, peeked);
    const ok = revealed && face.typed && typed.trim() ? answersMatch(typed, face.typed.expected) : null;
    const kept = typeof currentWord.rec.fields?.attempt === "string" ? (currentWord.rec.fields.attempt as string) : null;
    return (
      <Page title={langName(w.language)} kicker={`${queue.length} left · ${face.label}`} back={{ label: "Today", onPress: endReview }}
        aside={<Button kind="quiet" small onClick={() => { setQueue(null); setOpenWordId(currentWord.rec.id); }}>Open word</Button>}>
        <style>{CSS}</style>
        <Card>
          <p className="lang-prompt">{face.prompt}</p>
          {face.picture && (pic.url ? <div className="lang-media"><img className="lang-pic" width={480} height={300} src={pic.url} alt="" /></div> : <Loading />)}
          {pic.missing && w.picture && <p className="lang-muted">Its picture couldn't be read here.</p>}
          {face.audio && !revealed && (sound.url ? <ListenRepeat key={`${current.rec.id}:front`} url={sound.url} autoPlay /> : (sound.missing ? <p className="lang-muted">This Parachute can't play the sound yet.</p> : <Loading />))}
          {face.meaning && <div className="lang-block"><p className="lang-kicker">{w.gloss ? "Meaning" : "Picture idea"}</p><p className="lang-text">{face.meaning}</p></div>}
          {face.big && <p className={face.bigLang === "sa-Deva" ? "lang-deva" : "lang-big"} lang={face.bigLang}>{face.big}</p>}
          {face.small && <p className="lang-translit">{face.small}</p>}
          {face.peek && (peeked ? <Specimen w={w} /> : !revealed && <div className="pa-actions"><Button kind="quiet" small onClick={() => setPeeked(true)}>Peek at the word</Button></div>)}
          {!revealed && !peeked && face.typed && (
            <div className="lang-gap">
              <Field label="Type it (optional)" placeholder={face.typed.placeholder} value={typed} onChange={setTyped} action="Check" onAction={() => setRevealed(true)} clearOnAction={false} />
            </div>
          )}
          {!revealed ? (
            <div className="pa-actions lang-gap"><Button kind="primary" onClick={() => setRevealed(true)}>Show answer</Button></div>
          ) : (
            <>
              <hr className="lang-divider" />
              {ok !== null && <p className="lang-match">{ok ? "Right." : `You wrote “${typed.trim()}”.`}</p>}
              {peeked && <p className="lang-match">You peeked, so this counts as not recalled yet: it comes back a few cards on.</p>}
              {!face.word && !peeked && <Specimen w={w} />}
              {!face.picture && pic.url && <div className="lang-media"><img className="lang-pic" width={480} height={300} src={pic.url} alt="" /></div>}
              {sound.url && <ListenRepeat key={`${current.rec.id}:back`} url={sound.url} kept={kept} onKeep={async (m) => { await attachTo(currentWord, "attempt", m); await load(); }} />}
              {w.gloss && !face.meaning && <div className="lang-block"><p className="lang-kicker">Meaning</p><p className="lang-text">{w.gloss}</p></div>}
              {w.grammar && <div className="lang-block"><p className="lang-kicker">Grammar</p><p className="lang-text">{w.grammar}</p></div>}
              {w.memory && <div className="lang-block"><p className="lang-kicker">My memory</p><p className="lang-memory">{w.memory}</p></div>}
              {w.from && <WhereMet w={w} rec={currentWord.rec} />}
              <div className={peeked ? "lang-rate lang-one" : "lang-rate"} role="group" aria-label="How well did you know it?">
                {(peeked ? (["again"] as const) : (["again", "hard", "good", "easy"] as const)).map((r) => (
                  <Button key={r} kind={r === "good" || peeked ? "primary" : "plain"} disabled={busy} onClick={() => void rate(r)} aria-label={`${RATING_LABEL[r]}, next in ${formatInterval(ivl[r])}`}>
                    <span>{RATING_LABEL[r]}</span><span className="lang-ivl">{formatInterval(ivl[r])}</span>
                  </Button>
                ))}
              </div>
            </>
          )}
        </Card>
      </Page>
    );
  }

  // ── Word ──
  if (openWord) {
    const w = openWord.data;
    const sk = langKey(w.language) === "sanskrit";
    const its = [...(cardsByWord.get(openWord.rec.path.normalize("NFC")) ?? [])].sort((a, b) => ASKS.indexOf(a.ask) - ASKS.indexOf(b.ask));
    const open = cardOpen ? cardById.get(cardOpen) ?? null : null;
    const st = strength.get(openWord.rec.path.normalize("NFC"));
    // its cards due now; with none, its next new card (one at a time, as Today brings them)
    const dueHere = its.filter((c) => dueIds.has(c.rec.id)).map((c) => c.rec.id);
    const nextNew = its.find((c) => c.sched.state === "new" && c.sched.due <= day);
    const wordQueue = dueHere.length ? dueHere : nextNew ? [nextNew.rec.id] : [];
    const cardMeta = (c: CardRec) => {
      if (c.sched.state === "new") return "not begun";
      const r = recallChance(c.sched, day);
      return [cardBand(c.sched), r !== null ? `recall ${pctOf(r)}` : "", c.sched.interval ? `every ${formatInterval(c.sched.interval)}` : c.sched.state, c.sched.lapses ? plural(c.sched.lapses, "lapse") : ""].filter(Boolean).join(" · ");
    };
    return (
      <Page title={sk ? sanskritPair(w.word, w.translit).deva : w.word} kicker={`${langName(w.language)}${st ? ` · ${st.band}` : ""}`} back={{ label: "Words", onPress: closeWord }} onRefresh={load}
        aside={wordQueue.length ? <Button kind="primary" small onClick={() => startReview(wordQueue)}>Review</Button> : undefined}>
        <style>{CSS}</style>
        <p className="lang-translit lang-specimen">{sk ? sanskritPair(w.word, w.translit).iast : w.translit}</p>
        {pic.url ? <div className="lang-media"><img className="lang-pic" width={480} height={300} src={pic.url} alt={w.cue ?? ""} /></div>
          : w.picture ? (pic.missing ? <p className="lang-muted">This Parachute can't show the picture yet.</p> : <Loading />)
          : w.cue ? <p className="lang-cue">Picture idea: {w.cue}</p> : <p className="lang-muted">No picture yet.</p>}
        {sound.url && <ListenRepeat key={`${openWord.rec.id}:word`} url={sound.url} onKeep={async (m) => { await attachTo(openWord, "attempt", m); await load(); }} />}
        {attempt.url && <div className="lang-block"><p className="lang-kicker">Yours, kept</p><audio className="lang-audio" controls src={attempt.url} /></div>}
        {st && st.slipping.length > 0 && <p className="lang-match">Slipping: {st.slipping.join(", ")}.</p>}
        <div className="pa-actions">
          <Button small onClick={() => void pickPicture().then(async (m) => {
            if (!m) return;
            try { await attachTo(openWord, "picture", m); await load(); toast("Picture attached."); }
            catch (e) { toast(`The picture wasn't attached: ${errText(e)}`, { error: true }); }
            finally { URL.revokeObjectURL(m.url); }
          })}>{w.picture ? "Change picture" : "Add a picture"}</Button>
          <VoiceRecord small kind={w.sound ? "quiet" : undefined} max_s={20} label={w.sound ? "Replace its sound" : "Record how it sounds"} onRecorded={async (r) => {
            try { await attachTo(openWord, "sound", r); await load(); toast("Sound saved."); }
            catch (e) { toast(`The sound wasn't saved: ${errText(e)}`, { error: true }); }
          }}>{w.sound ? "Replace its sound" : "Record its sound"}</VoiceRecord>
        </div>
        {w.from && <div className="lang-gap"><WhereMet w={w} rec={openWord.rec} /></div>}
        <Fields
          label="The word"
          fields={[
            { name: "translit", label: sk ? "IAST" : "Sounds like", value: w.translit ?? "" },
            { name: "gloss", label: "Meaning", value: w.gloss },
            { name: "grammar", label: "Grammar", kind: "long", value: w.grammar ?? "" },
            { name: "memory", label: "My memory", kind: "long", value: w.memory ?? "" },
            { name: "cue", label: "Picture idea", value: w.cue ?? "" },
            { name: "from", label: "Where I met it", value: w.from ?? "" },
          ]}
          onSave={(name, value) => saveField(openWord, name, value).catch((e) => { toast(`Not saved: ${errText(e)}`, { error: true }); throw e; })}
        />
        <List
          label={`Cards · ${its.length}`}
          rows={its.map((c) => ({
            key: c.rec.id,
            title: askLabel(c.ask, w.language),
            meta: cardMeta(c),
            aside: dueIds.has(c.rec.id) ? "due" : c.sched.state === "new" ? "waiting" : when.short(c.sched.due),
            onPress: () => setCardOpen(c.rec.id),
          }))}
        />
        <Drawer open={open !== null} onClose={() => setCardOpen(null)} title={open ? askLabel(open.ask, w.language) : undefined}>
          {open && (
            <>
              <p className="lang-text">{open.sched.state === "new" ? "Not studied yet." : `${open.sched.state === "review" ? "Due" : open.sched.state === "learning" ? "Learning, due" : "Relearning, due"} ${when.short(open.sched.due)} · ${cardMeta(open)}`}</p>
              <div className="pa-actions lang-gap"><Button kind="primary" onClick={() => { setCardOpen(null); startReview([open.rec.id]); }}>Review this card</Button></div>
              {open.lines.length > 0 && <List label="Reviews" rows={reviewListRows(open.rec.fields, open.rec.body)} />}
            </>
          )}
        </Drawer>
      </Page>
    );
  }

  // ── Today and Words ──
  const q = query.trim().toLowerCase();
  const listed = (words ?? []).filter((w) => (langFilter === "all" || w.data.language === langFilter)
    && (!q || [w.data.word, w.data.translit ?? "", w.data.gloss, w.data.from ?? ""].some((s) => s.toLowerCase().includes(q))))
    .map((w) => ({ w, s: strength.get(w.rec.path.normalize("NFC")) ?? { band: "new" as Band, recall: null, slipping: [] } }))
    .sort((a, b) => (sortBy === "weakest" ? BANDS.indexOf(a.s.band) - BANDS.indexOf(b.s.band) || (a.s.recall ?? 1) - (b.s.recall ?? 1) : 0)
      || a.w.data.language.localeCompare(b.w.data.language) || (a.w.data.translit ?? a.w.data.word).localeCompare(b.w.data.translit ?? b.w.data.word));
  const reviewTimes = (cards ?? []).flatMap((c) => c.lines.map((l) => l.day));
  const slips = (words ?? []).filter((w) => w.data.language === todayLang).map((w) => ({ w, s: strength.get(w.rec.path.normalize("NFC")) })).filter((x) => x.s && x.s.slipping.length);
  const week = weeks[0];
  const counts = new Map(languages.map((l) => [l, (words ?? []).filter((w) => w.data.language === l).length]));
  const drop = (key: string) => editPlan((e) => ({ ...e, dropped: [...e.dropped, `${todayLang}:${key}`] }));

  return (
    <Page title="Languages" kicker={when.date(Date.now())} onRefresh={load} aside={<Button kind="primary" small onClick={() => setAdding("")}>Add a word</Button>}>
      <style>{CSS}</style>
      <Tabs label="Sections" tabs={[{ key: "today", label: "Today", count: planIds.length }, { key: "words", label: "Words", count: words?.length ?? 0 }]} current={tab} onChange={(k) => setTab(k as "today" | "words")} />
      {loadError ? (
        <Problem error={loadError} onRetry={() => void load()}>Your words couldn't be read.</Problem>
      ) : words === null || cards === null ? (
        <Loading>Reading your words…</Loading>
      ) : tab === "today" ? (
        words.length === 0 ? (
          <>
            <Empty>No words yet. Add one you met in your reading, or start with twenty-one words from the Yoga Sutras 1.1–1.4 and twenty everyday Spanish words.</Empty>
            <div className="pa-actions">
              <Button kind="primary" busy={seeding} onClick={() => void seed()}>{seeding ? "Adding…" : "Add the starter words"}</Button>
              <Button onClick={() => setAdding("")}>Add a word</Button>
            </div>
          </>
        ) : (
          <>
            {languages.length > 1 && <Tabs label="Language" tabs={languages.map((l) => ({ key: l, label: langName(l), count: counts.get(l) }))} current={todayLang} onChange={setTodayLang} />}
            <div className="lang-gap">
              <Card title={`${langName(todayLang)} today`}>
                <List label="Today's plan" hideLabel rows={shownLines.map((l) => planRow(l,
                  l.word ? () => editPlan((e) => ({ ...e, skip: [...e.skip, l.word!] })) : undefined,
                  l.key === "new" ? undefined : () => drop(l.key)))} />
                {plan.fresh.length === 0 && plan.next.length > 0 && plan.newWords > plan.startedToday && (
                  <div className="pa-actions">{plan.next.map((x) => <Button key={x.lemma} small onClick={() => setAdding(x.lemma)}>Add {x.lemma}</Button>)}</div>
                )}
                <div className="pa-actions lang-gap">
                  <Button kind="primary" disabled={!planIds.length} onClick={() => startReview(planIds)}>{planIds.length ? `Start · ${plural(planIds.length, "card")}` : "Nothing to study now"}</Button>
                  <span className="lang-step" role="group" aria-label="New words a day">
                    <Button small kind="quiet" aria-label="Fewer new words a day" disabled={newWords <= 0} onClick={() => setNewWords(Math.max(0, newWords - 1))}>−</Button>
                    {plural(newWords, "new word")} a day
                    <Button small kind="quiet" aria-label="More new words a day" disabled={newWords >= 30} onClick={() => setNewWords(Math.min(30, newWords + 1))}>+</Button>
                  </span>
                </div>
                <div className="pa-actions">
                  <Button small kind="quiet" onClick={() => setEditingList(true)}>{listRec ? "Edit your word list" : list.length ? "Edit the word list" : "Make a word list"}</Button>
                  {(todayEdits.skip.length > 0 || dropped.size > 0) && <Button small kind="quiet" onClick={() => setEdits({ day, skip: [], dropped: todayEdits.dropped.filter((k) => !k.startsWith(`${todayLang}:`)) })}>Undo today's changes</Button>}
                </div>
              </Card>
            </div>
            {week && (
              <section aria-label="This week">
                <Card title="This week">
                  <p className="lang-week">{plural(week.known, "word")} known · {plural(week.minutes, "minute")}{week.of ? ` · ${(Math.round((week.covered / week.of) * 1000) / 10).toLocaleString("en-US")}% of the top ${week.of.toLocaleString("en-US")} ${listRec ? "on your list" : `${langName(todayLang)} words`} begun` : ""}</p>
                  <p className="lang-muted">{weeks.slice(1).filter((x) => x.minutes || x.known).map((x) => `${when.short(x.from)}: ${x.known} known, ${x.minutes} min`).join(" · ") || "Counted from your reviews: known is past three weeks' stability."}</p>
                </Card>
              </section>
            )}
            {slips.length > 0 && (
              <List label="Slipping" rows={slips.slice(0, 8).map(({ w, s }) => ({
                key: w.rec.id, glyph: langGlyph(w.data.language), title: <span lang={htmlLang(w.data.language)}>{langKey(w.data.language) === "sanskrit" ? sanskritPair(w.data.word, w.data.translit).deva : w.data.word}</span>,
                meta: s!.slipping.join(", "), aside: s!.band, onPress: () => setOpenWordId(w.rec.id),
              }))} />
            )}
            <Days times={reviewTimes} label="Reviews, the last four weeks" />
          </>
        )
      ) : (
        <>
          <Tabs label="Language" tabs={[{ key: "all", label: "All", count: words.length }, ...languages.map((l) => ({ key: l, label: langName(l), count: counts.get(l) }))]} current={langFilter} onChange={setLangFilter} />
          <div className="lang-gap"><Search label="Search words" placeholder="A word, IAST or meaning" value={query} onChange={setQuery} onSearch={setQuery} live={150} /></div>
          <Tabs label="Sort" tabs={[{ key: "az", label: "A–Z" }, { key: "weakest", label: "Weakest first" }]} current={sortBy} onChange={(k) => setSortBy(k as "az" | "weakest")} />
          {listed.length === 0 ? <Empty>{q ? `Nothing matches “${query.trim()}”.` : "No words here yet."}</Empty> : (
            <List label={`${langFilter === "all" ? "Words" : langName(langFilter)} · ${listed.length}`} rows={listed.map(({ w, s }) => {
              const n = (cardsByWord.get(w.rec.path.normalize("NFC")) ?? []).filter((c) => dueIds.has(c.rec.id)).length;
              const sk = w.data.language === "sanskrit" ? sanskritPair(w.data.word, w.data.translit) : null;
              return {
                key: w.rec.id, glyph: langGlyph(w.data.language),
                title: sk ? <><span lang="sa-Deva">{sk.deva}</span> · {sk.iast}</> : <span lang={htmlLang(w.data.language)}>{w.data.word}</span>,
                meta: [w.data.gloss, s.slipping.length ? `slipping: ${s.slipping.join(", ")}` : "", n ? `${n} due` : ""].filter(Boolean).join(" · "),
                aside: <span className={`lang-band lang-band-${s.band}`}>{s.band}{s.recall !== null && s.band !== "known" ? ` ${pctOf(s.recall)}` : ""}</span>,
                onPress: () => setOpenWordId(w.rec.id),
              };
            })} />
          )}
        </>
      )}
      <AddWord open={adding !== null} word={adding ?? ""} onClose={() => setAdding(null)} initial={(adding !== null && tab === "today" ? todayLang : langFilter) === "spanish" ? "spanish" : "sanskrit"} pickPicture={pickPicture}
        exists={(w) => wordByPath.get(wordPathFor(w)) ?? wordByKey.get(wordKey(w)) ?? null}
        onAdded={async (id) => { setAdding(null); await load(); setOpenWordId(id); }}
        onLocal={(at, url) => setLocal((l) => ({ ...l, [at]: url }))} />
      <WordList open={editingList} onClose={() => setEditingList(false)} language={langName(todayLang)} initial={list.join("\n")}
        onSave={async (text) => { await saveList(text); setEditingList(false); toast("Your word list is saved."); }} />
    </Page>
  );
}

/** His frequency list for a language, one word a line, commonest first: new words come from it in this order. */
function WordList({ open, onClose, language, initial, onSave }: { open: boolean; onClose: () => void; language: string; initial: string; onSave: (text: string) => Promise<void> }) {
  const [text, setText] = useState(initial);
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (open) setText(initial); }, [open, initial]);
  return (
    <Drawer open={open} onClose={onClose} title={`${language} word list`}>
      <p className="lang-muted">One word a line, commonest first. New words come in this order, skipping those you have. The list that ships is the thousand commonest Spanish words in film and TV subtitles (FrequencyWords and spanish_data, CC BY-SA 4.0).</p>
      <div className="lang-gap"><Write label="Words, commonest first" labelled value={text} onChange={setText} /></div>
      <div className="pa-actions">
        <Button kind="primary" busy={saving} onClick={async () => {
          setSaving(true);
          try { await onSave(text); } catch (e) { toast(`The list wasn't saved: ${errText(e)}`, { error: true }); } finally { setSaving(false); }
        }}>{saving ? "Saving…" : "Save the list"}</Button>
        <Button kind="quiet" onClick={onClose}>Cancel</Button>
      </div>
    </Drawer>
  );
}

/** The drawer to add a word: the word (IAST or Devanagari for Sanskrit, shown both ways as typed), its meaning, a
 *  picture, its sound, grammar, his memory, and where he met it. Its cards are made once it is saved. */
function AddWord({ open, word: given, onClose, initial, pickPicture, exists, onAdded, onLocal }: {
  open: boolean; word: string; onClose: () => void; initial: "sanskrit" | "spanish"; pickPicture: () => Promise<Media | null>;
  exists: (w: WordData) => WordRec | null; onAdded: (id: string) => Promise<void>; onLocal: (at: string, url: string) => void;
}) {
  const [lang, setLang] = useState<"sanskrit" | "spanish">(initial);
  const [word, setWord] = useState("");
  const [translit, setTranslit] = useState("");
  const [gloss, setGloss] = useState("");
  const [grammar, setGrammar] = useState("");
  const [memory, setMemory] = useState("");
  const [from, setFrom] = useState("");
  const [picture, setPicture] = useState<Media | null>(null);
  const [sound, setSound] = useState<Media | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (open) { setLang(initial); if (given) setWord(given); } }, [open, initial, given]);
  const clear = () => {
    for (const m of [picture, sound]) if (m) URL.revokeObjectURL(m.url);
    setWord(""); setTranslit(""); setGloss(""); setGrammar(""); setMemory(""); setFrom(""); setPicture(null); setSound(null);
  };
  const sk = lang === "sanskrit" && word.trim() ? sanskritPair(word) : null;
  const headword = lang === "sanskrit" ? sk?.deva ?? "" : word.trim();

  const save = async () => {
    if (!headword) { toast(lang === "sanskrit" ? "Type the word, in IAST or Devanagari." : "Type the word.", { error: true }); return; }
    const data: WordData = { language: lang, word: headword, translit: (lang === "sanskrit" ? sk?.iast : translit.trim()) || null, gloss: gloss.trim(),
      grammar: grammar.trim() || null, memory: memory.trim() || null, cue: null, picture: null, sound: null, from: from.trim() || null };
    const path = wordPathFor(data);
    const there = exists(data);
    // what was typed, picked and recorded stays in the form: it may be meant for the word that's there
    if (there) { toast(`${headword} is already in your words: open it from Words to add to it.`); return; }
    setSaving(true);
    try {
      const made = await vault.createRecord({ path, types: ["word"], fields: wordFields(data), body: "" });
      try {
        const fields: Record<string, string> = {};
        let body = "";
        for (const [kind, m] of [["picture", picture], ["sound", sound]] as const) {
          if (!m) continue;
          const up = await vault.attach(made.id, m.bytes, m.type, { transcribe: false });
          fields[kind] = storage(up.path);
          onLocal(fields[kind], URL.createObjectURL(new Blob([m.bytes], { type: m.type })));
          if (kind === "picture") body = withPicture("", fields.picture, gloss.trim() || headword);
        }
        if (Object.keys(fields).length) {
          // read again: attaching may have changed the record since it was made
          const fresh = await vault.getRecord(made.id);
          if (!fresh?.updatedAt) throw new Error("the word couldn't be read");
          await vault.updateRecord(made.id, { if_updated_at: fresh.updatedAt, ...(body && fresh.body_rev ? { if_body_rev: fresh.body_rev } : {}), fields, ...(body ? { body } : {}) });
        }
        toast(`${headword} added.`);
      } catch (e) {
        toast(`${headword} was added, but not its picture or sound: ${e instanceof Error ? e.message : String(e)}`, { error: true });
      }
      clear();
      await onAdded(made.id);
    } catch (e) {
      toast(`The word wasn't saved: ${e instanceof Error ? e.message : String(e)}`, { error: true });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Drawer open={open} onClose={onClose} title="Add a word">
      <Tabs label="Language" tabs={[{ key: "sanskrit", label: "Sanskrit" }, { key: "spanish", label: "Spanish" }]} current={lang} onChange={(k) => setLang(k as "sanskrit" | "spanish")} />
      <div className="lang-gap">
        {lang === "sanskrit" ? (
          <>
            <Field label="The word, in IAST or Devanagari" placeholder="citta or चित्त" value={word} onChange={setWord} />
            {sk && <Specimen w={{ language: "sanskrit", word: sk.deva, translit: sk.iast, gloss: "", grammar: null, memory: null, cue: null, picture: null, sound: null, from: null }} />}
          </>
        ) : (
          <>
            <Field label="The word, with its article" placeholder="el agua" value={word} onChange={setWord} />
            <Field label="Sounds like (optional)" placeholder="el A-gwa" value={translit} onChange={setTranslit} />
          </>
        )}
        <Field label="Meaning" placeholder="A few words" value={gloss} onChange={setGloss} />
        <div className="pa-actions">
          <Button small onClick={() => void pickPicture().then((m) => { if (m) { if (picture) URL.revokeObjectURL(picture.url); setPicture(m); } }).catch((e) => toast(errText(e), { error: true }))}>{picture ? "Change picture" : "Add a picture"}</Button>
          <VoiceRecord small max_s={20} label="Record how it sounds" onRecorded={(r) => { if (sound) URL.revokeObjectURL(sound.url); setSound({ name: "sound", type: r.type, bytes: r.bytes, url: URL.createObjectURL(new Blob([r.bytes], { type: r.type })) }); }}>{sound ? "Record again" : "Record its sound"}</VoiceRecord>
        </div>
        {picture && <div className="lang-media lang-gap"><img className="lang-pic" width={480} height={300} src={picture.url} alt="" /></div>}
        {sound && <div className="lang-media lang-gap"><audio className="lang-audio" controls src={sound.url} /></div>}
        <Write label="Grammar" labelled placeholder="Gender, stem, root…" value={grammar} onChange={setGrammar} />
        <Write label="My memory" labelled placeholder="A moment or place of your own this word brings back" value={memory} onChange={setMemory} />
        <Field label="Where I met it" placeholder={lang === "sanskrit" ? "Texts/Yoga Sutras/YS 1.2" : "A book, a song, a conversation"} value={from} onChange={setFrom} />
        <div className="pa-actions">
          <Button kind="primary" busy={saving} onClick={() => void save()}>{saving ? "Saving…" : "Save the word"}</Button>
          <Button kind="quiet" onClick={onClose}>Cancel</Button>
        </div>
      </div>
    </Drawer>
  );
}
