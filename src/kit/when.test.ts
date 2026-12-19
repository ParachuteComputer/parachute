// when: the kit's dates. What a moment is read as (seconds or milliseconds), and which words a day gets, are the logic.
import { describe, expect, it } from "vitest";
import { num, when } from "./when";

const now = new Date(2026, 10, 19, 15, 30); // Thu 19 Nov 2026, 3:30 PM, local time
const at = (d: number, h = 9, m = 41, y = 2026, mo = 10) => new Date(y, mo, d, h, m);

describe("when", () => {
  it("reads a Date, an ISO string, milliseconds and a relay's seconds as the same moment", () => {
    const d = at(17);
    for (const t of [d, d.toISOString(), d.getTime(), Math.floor(d.getTime() / 1000)]) expect(when.parse(t)?.getTime()).toBe(Math.floor(d.getTime() / 1000) * 1000);
  });
  it("reads a date alone as that day here, not as midnight in London", () => {
    expect(when.parse("2026-11-17")?.getDate()).toBe(17);
    expect(when.day("2026-11-17", now)).toMatch(/Tuesday/);
    expect(when.parse("2026-02-31")).toBeNull();
  });
  it("gives nothing for what isn't a moment", () => {
    for (const t of [null, undefined, "", "soon", NaN, new Date("x")]) { expect(when.parse(t)).toBeNull(); expect(when.short(t)).toBe(""); expect(when.stamp(t)).toBe(""); }
  });
  it("stamp() with no moment is now, as ymd() is today; a moment given that isn't one is still nothing", () => {
    expect(when.stamp()).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}-\d{2}$/);
    expect(when.stamp().slice(0, 10)).toBe(when.ymd());
    expect(when.stamp(undefined)).toBe("");
    expect(when.stamp(at(17))).toBe("2026-11-17 09-41");
  });
  it("monthShort and weekday name a month or a day alone, whatever the date, in any year", () => {
    expect(when.monthShort(at(17))).toMatch(/^Nov/);
    expect(when.monthShort(at(17, 9, 41, 2024))).toMatch(/^Nov/);
    expect(when.monthShort(at(17, 9, 41, 2024))).not.toMatch(/2024/);
    expect(when.monthShort("2026-01-05", "narrow")).toBe("J");
    expect(when.weekday("2026-11-17")).toMatch(/^Tue/);
    expect(when.weekday("2026-11-17", "long")).toBe("Tuesday");
    expect(when.weekday("2026-11-17", "narrow")).toBe("T");
    for (const t of [null, undefined, "soon"]) { expect(when.monthShort(t)).toBe(""); expect(when.weekday(t)).toBe(""); }
  });
  it("names the day: today, yesterday by the calendar, else the date (with the year when not this one)", () => {
    expect(when.day(at(19, 0, 5), now)).toBe("Today");
    expect(when.day(at(18, 23, 59), now)).toBe("Yesterday");
    expect(when.day(at(17), now)).toMatch(/Tuesday/);
    expect(when.day(at(17, 9, 41, 2025), now)).toMatch(/2025/);
    expect(when.date(at(19), now)).toMatch(/Thursday/);
  });
  it("short: the time today, Yesterday, the weekday this week, the date after", () => {
    expect(when.short(at(19), now)).toBe(when.time(at(19)));
    expect(when.short(at(18), now)).toBe("Yesterday");
    expect(when.short(at(15), now)).toMatch(/Sun/);
    expect(when.short(at(2), now)).toMatch(/Nov/);
    expect(when.short(at(2), now)).not.toMatch(/2026/);
    expect(when.short(at(2, 9, 41, 2025), now)).toMatch(/2025/);
  });
  it("ago: now, minutes, hours today, then as short", () => {
    expect(when.ago(new Date(now.getTime() - 20_000), now)).toBe("now");
    expect(when.ago(new Date(now.getTime() - 5 * 60_000), now)).toBe("5m");
    expect(when.ago(new Date(now.getTime() - 3 * 3600_000), now)).toBe("3h");
    expect(when.ago(at(18, 22, 0), now)).toBe("Yesterday");
  });
  it("stamp and path: the moment in a note's name, sorted as text", () => {
    expect(when.stamp(at(7, 8, 5))).toBe("2026-11-07 08-05");
    expect(when.path(at(7, 8, 5))).toBe("2026/11-07/08-05");
    expect(when.path(new Date(2026, 10, 7, 8, 5, 9), true)).toBe("2026/11-07/08-05-09");
  });
  it("a date alone that is today says Today, not midnight's time", () => {
    const now = new Date(2026, 10, 21, 15, 0);
    expect(when.short("2026-11-21", now)).toBe("Today");
    expect(when.short("2026-11-20", now)).toBe("Yesterday");
    expect(when.short(new Date(2026, 10, 21, 9, 41), now)).not.toBe("Today");
  });
  it("names Tomorrow in day() and short() alongside Today and Yesterday", () => {
    expect(when.day(at(20, 0, 5), now)).toBe("Tomorrow");
    expect(when.day(at(20, 23, 59), now)).toBe("Tomorrow");
    expect(when.day("2026-11-20", now)).toBe("Tomorrow");
    expect(when.short(at(20, 9, 0), now)).toBe("Tomorrow");
    expect(when.short("2026-11-20", now)).toBe("Tomorrow");
    // Two days ahead formats as a regular date, never Tomorrow
    expect(when.day(at(21, 9, 0), now)).toMatch(/Saturday/);
    expect(when.short(at(21, 9, 0), now)).toMatch(/Nov/);
    // Across a month/year boundary (Dec 31 -> Jan 1)
    const nye = new Date(2026, 11, 31, 22, 30);
    expect(when.day(new Date(2027, 0, 1, 0, 15), nye)).toBe("Tomorrow");
    expect(when.short("2027-01-01", nye)).toBe("Tomorrow");
  });
  it("ymd() formats local YYYY-MM-DD with zero UTC off-by-one bug", () => {
    // Late-night & early-morning local times stay on their local calendar day
    expect(when.ymd(new Date(2026, 0, 5, 23, 59, 59))).toBe("2026-01-05");
    expect(when.ymd(new Date(2026, 0, 5, 0, 0, 1))).toBe("2026-01-05");
    expect(when.ymd(new Date(2024, 1, 29, 23, 45))).toBe("2024-02-29");
    // Date-only strings stay on that exact calendar day locally
    expect(when.ymd("2026-11-17")).toBe("2026-11-17");
    expect(when.ymd("2026-01-01")).toBe("2026-01-01");
    // Accepts milliseconds and relay seconds
    const d = at(7, 8, 5);
    expect(when.ymd(d.getTime())).toBe("2026-11-07");
    expect(when.ymd(Math.floor(d.getTime() / 1000))).toBe("2026-11-07");
    // Omitted argument defaults to today's local YYYY-MM-DD
    const today = new Date();
    const expectedToday = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    expect(when.ymd()).toBe(expectedToday);
    // Invalid inputs return ""
    for (const bad of [null, "", "soon", NaN, new Date("x")]) expect(when.ymd(bad)).toBe("");
  });
});

describe("when, level 24: a fixed day, a month, what is ahead, how long", () => {
  it("md is the month and day whatever day it is, so an axis never turns into Mon or Tomorrow near today", () => {
    expect(when.md(at(19, 0, 5))).toMatch(/Nov\D*19|19\D*Nov/);
    expect(when.md(at(18))).toMatch(/18/);
    expect(when.md(at(18))).not.toMatch(/Yesterday|Wed/);
    expect(when.md(at(3, 9, 0, 2025))).not.toMatch(/2025/);
    expect(when.md("nope")).toBe("");
  });
  it("month names the month, with the year when it isn't this one", () => {
    expect(when.month(at(2), now)).toMatch(/November/);
    expect(when.month(at(2), now)).not.toMatch(/2026/);
    expect(when.month(at(2, 9, 0, 2025), now)).toMatch(/November.*2025|2025.*November/);
  });
  it("until says how long until a moment ahead, as ago does for one past", () => {
    expect(when.until(new Date(now.getTime() + 20_000), now)).toBe("now");
    expect(when.until(new Date(now.getTime() + 5 * 60_000), now)).toBe("in 5m");
    expect(when.until(new Date(now.getTime() + 3 * 3_600_000), now)).toBe("in 3h");
    expect(when.until(at(20, 9, 0), now)).toBe("Tomorrow");
    expect(when.until(new Date(now.getTime() - 10 * 60_000), now)).toBe("10m");
    expect(when.until(null, now)).toBe("");
    // a day alone (a due field) is said as a day: today is Today, not the hours since midnight
    expect(when.until(when.ymd(now), now)).toBe("Today");
    expect(when.until(when.ymd(at(20, 9, 0)), now)).toBe("Tomorrow");
    // later this week, a weekday; a date alone in the past, a day as short says it
    expect(when.until(at(22, 9, 0), now)).toMatch(/^[A-Z][a-z]{2}\.?$/);
    expect(when.until(when.ymd(at(22, 9, 0)), now)).toBe(when.until(at(22, 9, 0), now));
    expect(when.until(when.ymd(at(18, 9, 0)), now)).toBe("Yesterday");
  });
  it("duration says a length of time from milliseconds, its two largest units", () => {
    expect(when.duration(45_000)).toBe("45s");
    expect(when.duration(12 * 60_000)).toBe("12m");
    expect(when.duration(80 * 60_000)).toBe("1h 20m");
    expect(when.duration(2 * 3_600_000)).toBe("2h");
    expect(when.duration((2 * 24 + 3) * 3_600_000)).toBe("2d 3h");
    expect(when.duration(-90_000)).toBe("2m");
    expect(when.duration(NaN)).toBe("");
  });
  it("ymd is the local day, not the UTC one", () => {
    expect(when.ymd(at(19, 23, 59))).toBe("2026-11-19");
    expect(when.ymd(at(1, 0, 1))).toBe("2026-11-01");
  });
});

describe("num (level 24): figures said one way", () => {
  it("counts, short figures, shares and money; nothing for what isn't a number", () => {
    expect(num.count(1204)).toMatch(/^1\D?204$/);
    expect(num.count(3.14159, 2)).toMatch(/^3\D14$/);
    expect(num.compact(12_500)).toMatch(/^12\D5\s?K$/i);
    expect(num.percent(0.42)).toMatch(/^42\s?%$/);
    expect(num.money(1234.5, "usd")).toMatch(/1\D?234\D50/);
    expect(num.money(1234.5, "usd")).toMatch(/\$|US/);
    expect(num.money(5, "not a code")).toBe("5 NOT A CODE");
    for (const x of [NaN, Infinity, "3" as unknown as number, null as unknown as number]) { expect(num.count(x)).toBe(""); expect(num.money(x, "USD")).toBe(""); }
    // places that aren't a number fall back to the default, never a RangeError
    expect(num.count(3.14159, NaN)).toMatch(/^3\D1$/);
    expect(num.percent(0.425, "x" as unknown as number)).toMatch(/^43\s?%$/);
    // a number's text, as a settings field may hold it, still counts
    expect(num.percent(0.425, "1" as unknown as number)).toMatch(/^42\D5\s?%$/);
  });
});
