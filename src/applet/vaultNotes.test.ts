// The pure parts of Vault's notes list (applets/vault.tsx): a note's first words for its line, the stretch of time it
// is told under, whether its words already say its name, and the list after a save from the note open beside it.
import { readFileSync } from "node:fs";
import { transform } from "sucrase";
import { describe, expect, it } from "vitest";

const src = readFileSync(`${process.cwd()}/applets/vault.tsx`, "utf8");
const start = src.indexOf("// ── pure helpers (tested in src/applet/vaultNotes.test.ts) ──");
const end = src.indexOf("// ── end pure helpers ──");
if (start < 0 || end <= start) throw new Error("could not locate the pure helpers block in applets/vault.tsx");
const code = transform(src.slice(start, end), { transforms: ["typescript"] }).code;
type Row = { id: string; path?: string; title: string; preview?: string; types: string[]; tags?: string[]; updatedAt?: string };
const api = new Function(`${code}; return { wordsOf, dayOf, saysItsName, opensWithItsName, withSaved, topFolderOf, groupNotes };`)() as {
  opensWithItsName(body: string): boolean;
  wordsOf(r: { title: string; preview?: string; types: string[] }): string;
  dayOf(at: string | null, now?: number): string;
  saysItsName(r: { id: string; path: string; title: string; body?: string }): boolean;
  withSaved(rows: readonly Row[], n: Row & { body?: string }): Row[];
  topFolderOf(path: string): string;
  groupNotes<T extends { path: string; types: string[] }>(rows: readonly T[]): { loose: T[]; folders: { folder: string; rows: T[] }[]; typed: T[] };
};

describe("wordsOf: a note's first words in the list", () => {
  const w = (title: string, preview: string, types: string[] = []) => api.wordsOf({ title, preview, types });
  it("leaves out its own title said first, as a heading or as its first line", () => {
    expect(w("Tomato trellis ideas", "# Tomato trellis ideas Cattle panel arch over the path.")).toBe("Cattle panel arch over the path.");
    expect(w("Bee course notes", "Bee course notes Smoke first, then lift the lid.")).toBe("Smoke first, then lift the lid.");
    expect(w("Journal 2026-11-27", "# Journal Frost last night.")).toBe("Frost last night.");
  });
  it("reads a list's marks as a pause, not as hyphens and boxes (T-476 polish)", () => {
    expect(w("Market list", "Market list - Twine - A hand fork - [ ] Ask about seed potatoes")).toBe("Twine · A hand fork · Ask about seed potatoes");
    expect(w("Shopping", "- [x] Milk - [ ] Bread")).toBe("Milk · Bread");
    // a hyphen inside a word stays, and a sum is a sum
    expect(w("Note", "2 + 2 makes four")).toBe("2 + 2 makes four");
    expect(w("Note", "A well-made hand-fork")).toBe("A well-made hand-fork");
  });
  it("a first line is a title only when it is a short line of its own", () => {
    expect(api.opensWithItsName("Beds for spring\n\nTomatoes on the trellis.")).toBe(true);
    expect(api.opensWithItsName("Beds for spring")).toBe(true);
    // a quick note with no blank line is one paragraph: all of it would be drawn as the title
    expect(api.opensWithItsName("Call the plumber\nMonday 9am\nask about the boiler")).toBe(false);
    expect(api.opensWithItsName(`${"A long first paragraph that runs on. ".repeat(4)}\n\nMore.`)).toBe(false);
  });
  it("never cuts a title out of the middle of a word", () => {
    expect(w("Plan", "Planning the trip to the coast")).toBe("Planning the trip to the coast");
    expect(w("Plan", "Plan: the coast in May")).toBe("the coast in May");
  });
  it("reads links as their words, drops markdown's marks, and keeps a name's own underscores", () => {
    expect(w("Bees", "With [[People/Hannah Lindqvist]] and [the club](https://bees.example). **Smoke** first, see my_file.md")).toBe("With Hannah Lindqvist and the club. Smoke first, see my_file.md");
    expect(w("Bees", "_gently_ lift the lid")).toBe("gently lift the lid");
  });
  it("says a record's types first, and is empty when there is nothing to say", () => {
    expect(w("Order seedlings", "# Order seedlings Part of the Garden plan.", ["task"])).toBe("task · Part of the Garden plan.");
    expect(w("Untitled", "")).toBe("");
    expect(api.wordsOf({ title: "No preview", types: ["reading_list"] })).toBe("reading list");
  });
});

describe("dayOf: the stretch a note is told under", () => {
  const now = new Date(2026, 10, 27, 15, 0).getTime();   // Friday 27 November 2026, mid-afternoon, device time
  const at = (y: number, m: number, d: number, h = 12) => new Date(y, m, d, h).toISOString();
  it("today, yesterday, the last seven days, the month, the year, and before", () => {
    expect(api.dayOf(at(2026, 10, 27, 0), now)).toBe("Today");
    expect(api.dayOf(at(2026, 10, 26, 23), now)).toBe("Yesterday");
    expect(api.dayOf(at(2026, 10, 21, 9), now)).toBe("Last 7 days");
    expect(api.dayOf(at(2026, 10, 20, 9), now)).toBe("Earlier this month");
    expect(api.dayOf(at(2026, 9, 30), now)).toBe("Earlier this year");
    expect(api.dayOf(at(2025, 11, 31), now)).toBe("Before this year");
  });
  it("a note with no date, or one that can't be read, is undated", () => {
    expect(api.dayOf(null, now)).toBe("Undated");
    expect(api.dayOf("soon", now)).toBe("Undated");
  });
});

describe("saysItsName", () => {
  it("a note named by its first words (its path ends in an id), or one that opens with its name, isn't titled twice", () => {
    expect(api.saysItsName({ id: "01A", path: "Notes/3f9a2c41d07be6a1b2c3", title: "Bee course notes", body: "Bee course notes\n\nSmoke first." })).toBe(true);
    expect(api.saysItsName({ id: "01A", path: "Garden/Seed swap", title: "Seed swap", body: "\n# Seed swap\n\nMira brings the beans." })).toBe(true);
    expect(api.saysItsName({ id: "", path: "", title: "New note", body: "" })).toBe(true);
  });
  it("a note with a name of its own that its words don't open with keeps its title", () => {
    expect(api.saysItsName({ id: "01A", path: "Garden/Compost log", title: "Compost log", body: "Turned the pile on Sunday." })).toBe(false);
    expect(api.saysItsName({ id: "01A", path: "Garden/Compost log", title: "Compost log", body: "" })).toBe(false);
  });
});

describe("withSaved: the list after a save from the note open beside it", () => {
  const rows: Row[] = [{ id: "a", title: "Alpha", preview: "one", types: [] }, { id: "b", title: "Beta", preview: "two", types: ["task"] }];
  it("that note leads, with its new first words; the others stay as they were; nothing is listed twice", () => {
    const next = api.withSaved(rows, { id: "b", title: "Beta", types: ["task"], body: "Beta\n\nnow  with   more words", updatedAt: "2026-11-27T22:00:00Z" });
    expect(next.map((r) => r.id)).toEqual(["b", "a"]);
    expect(next[0]).toMatchObject({ preview: "Beta now with more words", updatedAt: "2026-11-27T22:00:00Z", types: ["task"] });
    expect("body" in next[0]).toBe(false);
    expect(next[1]).toBe(rows[0]);
  });
  it("a note the list didn't hold yet is added at the top", () => {
    expect(api.withSaved(rows, { id: "c", title: "Gamma", types: [], body: "g" }).map((r) => r.id)).toEqual(["c", "a", "b"]);
  });
});

describe("topFolderOf: a note's top folder from its path", () => {
  it("returns empty string for notes outside any folder", () => {
    expect(api.topFolderOf("Wifi password")).toBe("");
    expect(api.topFolderOf("Welcome")).toBe("");
    expect(api.topFolderOf("/Welcome")).toBe("");
    expect(api.topFolderOf("")).toBe("");
    expect(api.topFolderOf("/")).toBe("");
    expect(api.topFolderOf("Notes/3f9a2c41d07be6a1b2c3")).toBe("");
    expect(api.topFolderOf("Notes/3f9a2c41d07be6a1b2c3.md")).toBe("");
  });
  it("returns the first segment for single and nested folders", () => {
    expect(api.topFolderOf("Garden/Tomato trellis ideas")).toBe("Garden");
    expect(api.topFolderOf("House/Paint colours")).toBe("House");
    expect(api.topFolderOf("House/Upstairs/Bedroom paint")).toBe("House");
    // a note filed under Notes by name is in the Notes folder; only New note's Notes/<id> counts as outside any
    expect(api.topFolderOf("Notes/Meeting with Bob")).toBe("Notes");
    expect(api.topFolderOf("Notes/Work/Plan")).toBe("Notes");
    expect(api.topFolderOf("/Work/2026/Q4/Plan")).toBe("Work");
  });
});

describe("groupNotes: untyped notes grouped by top folder, typed records unchanged", () => {
  const note = (id: string, path: string, types: string[] = [], tags: string[] = []) => ({ id, path, types, tags });
  it("places untyped notes outside any folder first, groups folded untyped notes under their top folder alphabetically, and keeps newest-first order within each", () => {
    const input = [
      note("1", "Notes/3f9a2c41d07be6a1b2c3"),
      note("2", "House/Paint colours", [], ["home"]),
      note("3", "Wifi password"),
      note("4", "Garden/Tomato trellis ideas"),
      note("5", "House/Upstairs/Bedroom paint"),
      note("6", "Welcome"),
      note("7", "Garden/Compost log"),
    ];
    const grouped = api.groupNotes(input);
    // a note written with New note (Notes/<id>) counts as outside any folder: it is the person's own, newest first
    expect(grouped.loose.map((r) => r.id)).toEqual(["1", "3", "6"]);
    expect(grouped.folders.map((g) => g.folder)).toEqual(["Garden", "House"]);
    expect(grouped.folders[0].rows.map((r) => r.id)).toEqual(["4", "7"]);
    expect(grouped.folders[1].rows.map((r) => r.id)).toEqual(["2", "5"]);
    expect(grouped.typed).toEqual([]);
  });
  it("keeps typed records separate from folder groups even when they share a folder name with untyped notes", () => {
    const input = [
      note("b1", "Books/The Overstory", ["book"]),
      note("b2", "Books/Reading notes", []),
      note("t1", "Tasks/Order seedlings", ["task"]),
      note("w1", "Wifi password", []),
    ];
    const grouped = api.groupNotes(input);
    expect(grouped.loose.map((r) => r.id)).toEqual(["w1"]);
    expect(grouped.folders.map((g) => ({ folder: g.folder, ids: g.rows.map((r) => r.id) }))).toEqual([
      { folder: "Books", ids: ["b2"] },
    ]);
    expect(grouped.typed.map((r) => r.id)).toEqual(["b1", "t1"]);
  });
  it("handles an empty list cleanly", () => {
    expect(api.groupNotes([])).toEqual({ loose: [], folders: [], typed: [] });
  });
});
