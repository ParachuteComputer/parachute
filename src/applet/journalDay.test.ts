// Journal dates an entry named by its day alone (a journal brought from Notion, src/kit/notion.ts): that day at noon, and
// no day at all for one that isn't (T-476 demo snag 1).
import { readFileSync } from "node:fs";
import { transform } from "sucrase";
import { describe, expect, it } from "vitest";
import { when } from "../kit/when";

const src = readFileSync(`${process.cwd()}/applets/journal.tsx`, "utf8");
const pick = (start: string, end: string) => { const i = src.indexOf(start); return src.slice(i, src.indexOf(end, i) + end.length); };
const code = transform(`${pick("const MONTHS", ";\n")}\n${pick("function dayOf", "\n}\n")}`, { transforms: ["typescript"] }).code;
const dayOf = new Function("when", `${code}; return dayOf;`)(when) as (path: string) => Date | null;
const ymd = (d: Date | null) => (d ? `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()} ${d.getHours()}h` : null);

describe("dayOf: an entry named by its day", () => {
  it.each([
    ["Journal/2026-09-22", "2026-9-22 12h"], ["Journal/2026-09-22 Rode out", "2026-9-22 12h"], ["Journal/@October 4, 2026", "2026-10-4 12h"],
    ["Journal/Sept 3, 2026", "2026-9-3 12h"], ["Journal/Oct. 4, 2026", "2026-10-4 12h"],
    ["Journal/2026-02-31", null], ["Journal/2026-13-01", null], ["Journal/Smarch 3, 2026", null], ["Journal/2026 plans", null],
    ["Journal/2026/11-17/09-41 Walked", null], ["Notes/2026-09-22", null], ["Journal/2026-09-22T10:00", null],
  ])("%s", (path, want) => expect(ymd(dayOf(path))).toBe(want));
});
