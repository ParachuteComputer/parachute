// when: the kit's one way to say a date or a time (docs/WRITE-AN-APPLET.md, the parts). Every applet said
// them its own way (docs/INVENTORY.md "Dates and times"); now each says them through these, in the person's language.
// A moment is a Date, an ISO string (a date alone is that day where the person is), milliseconds, or seconds (a relay's created_at: a number below 1e11 is seconds,
// which holds for any date after 1973). Something that isn't a moment gives "" (or null from `parse`).
//   when.time(t)    9:41 AM
//   when.day(t)     Today · Yesterday · Tomorrow · Monday, November 17 · Monday, November 17, 2025
//   when.date(t)    Monday, November 17 (the year too when it isn't this one), whatever day it is
//   when.short(t)   9:41 AM today (Today for a date alone) · Yesterday · Tomorrow · Mon this week · Nov 17 this year · Nov 17, 2025
//   when.full(t)    Mon, Nov 17, 9:41 AM (the year too when it isn't this one)
//   when.ago(t)     now · 5m · 3h · then as short()
//   when.stamp(t?)  2026-11-17 09-41: a moment in a note's name, sorted as text (now when no moment is given)
//   when.path(t)    2026/11-17/09-41: the same as folders, as Journal files its entries
//   when.ymd(t?)    2026-11-17: local YYYY-MM-DD key (defaults to today; zero UTC off-by-one)
//   when.md(t)      Nov 17, whatever day it is (an axis, a label that mustn't turn into "Mon" near today)
//   when.month(t)   November (November 2025 when it isn't this year)
//   when.monthShort(t)  Nov, whatever year (an axis, a strip of months); "narrow" gives N
//   when.weekday(t)     Mon, whatever day it is; "long" gives Monday, "narrow" M (never getDay and words of your own)
//   when.until(t)   now · in 5m · in 3h · Tomorrow · Tue · Dec 24: how long until (a moment past says ago(); a date alone, a day)
//   when.duration(ms)  45s · 12m · 1h 20m · 2d 3h: a length of time, from milliseconds
//   when.parse(t)   the Date, or null
export type Moment = Date | string | number | null | undefined;

const DAY_MS = 86_400_000;
const pad = (n: number) => String(n).padStart(2, "0");

function parse(t: Moment): Date | null {
  if (t instanceof Date) return Number.isNaN(t.getTime()) ? null : t;
  if (typeof t === "number") { if (!Number.isFinite(t)) return null; return new Date(Math.abs(t) < 1e11 ? t * 1000 : t); }
  if (typeof t === "string" && t.trim()) {
    // a date alone ("2026-11-17", as a note's fields hold one) is that day here, not midnight in London
    const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t.trim());
    if (day) { const d = new Date(+day[1], +day[2] - 1, +day[3]); return d.getMonth() === +day[2] - 1 && d.getDate() === +day[3] ? d : null; }
    const ms = Date.parse(t);
    return Number.isNaN(ms) ? null : new Date(ms);
  }
  return null;
}

// formatters are made once each, in the device's language
const fmt = new Map<string, Intl.DateTimeFormat>();
const f = (o: Intl.DateTimeFormatOptions) => { const k = JSON.stringify(o); let x = fmt.get(k); if (!x) { x = new Intl.DateTimeFormat(undefined, o); fmt.set(k, x); } return x; };
const midnight = (d: Date) => { const m = new Date(d); m.setHours(0, 0, 0, 0); return m.getTime(); };
/** Whole days from `d` to `now` by the calendar (yesterday is 1, whatever the hour). */
const daysBack = (d: Date, now: Date) => Math.round((midnight(now) - midnight(d)) / DAY_MS);

function time(t: Moment): string { const d = parse(t); return d ? f({ hour: "numeric", minute: "2-digit" }).format(d) : ""; }

function day(t: Moment, now = new Date()): string {
  const d = parse(t);
  if (!d) return "";
  const back = daysBack(d, now);
  if (back === 0) return "Today";
  if (back === 1) return "Yesterday";
  if (back === -1) return "Tomorrow";
  return date(d, now);
}

function date(t: Moment, now = new Date()): string {
  const d = parse(t);
  if (!d) return "";
  return f(d.getFullYear() === now.getFullYear() ? { weekday: "long", month: "long", day: "numeric" } : { weekday: "long", month: "long", day: "numeric", year: "numeric" }).format(d);
}

/** A date alone ("2026-11-21", as a field holds one): it has a day and no time. */
const dateOnly = (t: Moment) => typeof t === "string" && /^\d{4}-\d{2}-\d{2}$/.test(t.trim());

function short(t: Moment, now = new Date()): string {
  const d = parse(t);
  if (!d) return "";
  const back = daysBack(d, now);
  // today's time, but a date with no time is just today (never "12:00 AM")
  if (back === 0) return dateOnly(t) ? "Today" : time(d);
  if (back === 1) return "Yesterday";
  if (back === -1) return "Tomorrow";
  if (back > 1 && back < 7) return f({ weekday: "short" }).format(d);
  return f(d.getFullYear() === now.getFullYear() ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" }).format(d);
}

function full(t: Moment, now = new Date()): string {
  const d = parse(t);
  if (!d) return "";
  return f(d.getFullYear() === now.getFullYear() ? { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }
    : { weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(d);
}

function ago(t: Moment, now = new Date()): string {
  const d = parse(t);
  if (!d) return "";
  const m = Math.floor((now.getTime() - d.getTime()) / 60_000);
  if (m < 1) return "now";
  if (m < 60) return `${m}m`;
  if (m < 60 * 24 && daysBack(d, now) === 0) return `${Math.floor(m / 60)}h`;
  return short(d, now);
}

/** Now when called with no moment (`when.stamp()`, as `ymd()`); "" for something given that isn't one (a field not
 *  there), so a missing date is never stamped as now. */
function stamp(...a: [t?: Moment]): string {
  const d = a.length ? parse(a[0]) : new Date();
  return d ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}-${pad(d.getMinutes())}` : "";
}

function path(t: Moment, seconds = false): string {
  const d = parse(t);
  return d ? `${d.getFullYear()}/${pad(d.getMonth() + 1)}-${pad(d.getDate())}/${pad(d.getHours())}-${pad(d.getMinutes())}${seconds ? `-${pad(d.getSeconds())}` : ""}` : "";
}

function ymd(t: Moment = new Date()): string {
  const d = parse(t);
  return d ? `${String(d.getFullYear()).padStart(4, "0")}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : "";
}

/** "Nov 17": the month and day alone, whatever day it is and in any year (level 24). */
function md(t: Moment): string { const d = parse(t); return d ? f({ month: "short", day: "numeric" }).format(d) : ""; }

/** "November", or "November 2025" when it isn't this year (level 24). */
function month(t: Moment, now = new Date()): string {
  const d = parse(t);
  if (!d) return "";
  return f(d.getFullYear() === now.getFullYear() ? { month: "long" } : { month: "long", year: "numeric" }).format(d);
}

/** "Nov 17, 2025": the month, day and year, short (a chart's axis over more than a year; not a member of `when`). */
export function mdy(t: Moment): string { const d = parse(t); return d ? f({ month: "short", day: "numeric", year: "numeric" }).format(d) : ""; }

/** "Nov" ("N" `narrow`): the month alone, short, in any year: an axis, a strip of months (level 25). */
function monthShort(t: Moment, form: "short" | "narrow" = "short"): string {
  const d = parse(t);
  return d ? f({ month: form === "narrow" ? "narrow" : "short" }).format(d) : "";
}

/** "Mon" ("Monday" `long`, "M" `narrow`): the day of the week, whatever day it is (level 25). */
function weekday(t: Moment, form: "short" | "long" | "narrow" = "short"): string {
  const d = parse(t);
  return d ? f({ weekday: form === "long" || form === "narrow" ? form : "short" }).format(d) : "";
}

/** How long until a moment ahead: "now", "in 5m", "in 3h" today, then "Tomorrow", a weekday within the week ("Tue"),
 *  then the date ("Dec 24"). A moment already past says `ago`; a date alone ("2026-12-19", a due field) is said as a
 *  day: "Today", never the hours since its midnight (level 24). */
function until(t: Moment, now = new Date()): string {
  const d = parse(t);
  if (!d) return "";
  const back = daysBack(d, now);
  const ahead = back < -1 && back > -7 ? f({ weekday: "short" }).format(d) : null;
  if (dateOnly(t)) return ahead ?? short(t, now);
  if (d.getTime() < now.getTime() - 60_000) return ago(d, now);
  const m = Math.floor((d.getTime() - now.getTime()) / 60_000);
  if (m < 1) return "now";
  if (m < 60) return `in ${m}m`;
  if (back === 0) return `in ${Math.floor(m / 60)}h`;
  return ahead ?? short(d, now);
}

/** A length of time from milliseconds: "45s", "12m", "1h 20m", "2d 3h" (the two largest units; "" for nothing that
 *  is a number; a negative length is said as its size) (level 24). */
function duration(ms: number): string {
  if (typeof ms !== "number" || !Number.isFinite(ms)) return "";
  const s = Math.round(Math.abs(ms) / 1000);
  if (s < 60) return `${s}s`;
  const mins = Math.round(s / 60);
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60), mm = mins % 60;
  if (h < 24) return mm ? `${h}h ${mm}m` : `${h}h`;
  const dd = Math.floor(h / 24), hh = h % 24;
  return hh ? `${dd}d ${hh}h` : `${dd}d`;
}

export const when = Object.freeze({ time, day, date, short, full, ago, stamp, path, ymd, md, month, monthShort, weekday, until, duration, parse });

// num: numbers said one way, in the person's language (level 24). A thing that isn't a finite number gives "".
const nf = new Map<string, Intl.NumberFormat>();
const n = (o: Intl.NumberFormatOptions) => { const k = JSON.stringify(o); let x = nf.get(k); if (!x) { x = new Intl.NumberFormat(undefined, o); nf.set(k, x); } return x; };
const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
/** Places after the point: a number (or a number's text, as a field may hold it) held to `most`, else `fallback`. */
const places = (d: unknown, fallback: number, most: number) => { const v = typeof d === "string" && d.trim() ? Number(d) : d; return finite(v) ? Math.max(0, Math.min(most, Math.round(v))) : fallback; };
/** 1,204 · 3.5 (at most `digits` after the point, 1 by default). */
function count(x: number, digits = 1): string { return finite(x) ? n({ maximumFractionDigits: places(digits, 1, 6) }).format(x) : ""; }
/** 1.2K · 3.4M: a figure short enough for a tile or an axis. */
function compact(x: number): string { return finite(x) ? n({ notation: "compact", maximumFractionDigits: 1 }).format(x) : ""; }
/** 42% from 0.42 (a share); `digits` after the point, 0 by default. */
function percent(x: number, digits = 0): string { return finite(x) ? n({ style: "percent", maximumFractionDigits: places(digits, 0, 4) }).format(x) : ""; }
/** $1,234.50 · €12.00: an amount in a currency (its ISO code: "USD", "EUR"); an unknown code is said as the code. */
function money(x: number, currency: string): string {
  if (!finite(x)) return "";
  try { return n({ style: "currency", currency: String(currency || "").toUpperCase() }).format(x); }
  catch { return `${count(x, 2)} ${String(currency ?? "").toUpperCase()}`.trim(); }
}
export const num = Object.freeze({ count, compact, percent, money });
