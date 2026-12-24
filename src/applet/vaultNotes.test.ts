// The pure parts of Vault's notes list (applets/vault/helpers.tsx): a note's first words for its line, the stretch of time it
// is told under, whether its words already say its name, and the list after a save from the note open beside it.
import { readFileSync } from "node:fs";
import { transform } from "sucrase";
import { describe, expect, it } from "vitest";

const src = readFileSync(`${process.cwd()}/applets/vault/helpers.tsx`, "utf8");
const start = src.indexOf("// ── pure helpers (tested in src/applet/vaultNotes.test.ts) ──");
const end = src.indexOf("// ── end pure helpers ──");
if (start < 0 || end <= start) throw new Error("could not locate the pure helpers block in applets/vault/helpers.tsx");
const code = transform(src.slice(start, end).replace(/^export /gm, ""), { transforms: ["typescript"] }).code;
type Maker = { by: string | null; via: string | null; person: string | null; you: boolean; ai: boolean };
type Row = { id: string; path?: string; title: string; preview?: string; types: string[]; tags?: string[]; updatedAt?: string };
const api = new Function(`const when = { stamp: () => "2026-12-15 23-30" }; ${code}; return { notePath, namingLineDone, makeNamed, wordsOf, dayOf, saysItsName, opensWithItsName, withSaved, mergeHead, outsideOf, isNotesFolder, listedIn, unstamped, madeByChoices, madeWords, byLine, honestWho };`)() as {
  unstamped(r: { path: string; tags: string[]; types?: string[]; fields?: Record<string, unknown> }, shared: boolean): string;
  madeByChoices(rows: { maker?: Maker; madeBy?: string }[]): { key: string; label: string; by: string; via?: string; notVia?: string[]; you: boolean; ai: boolean }[];
  madeWords(r: Record<string, unknown>, shared: boolean): string;
  byLine(c: { op: string; who: string; unstamped?: boolean }, op: string, shared: boolean): string;
  honestWho(who: string, r: { path: string; tags: string[] } | null, made: boolean, shared: boolean): { who: string; unstamped?: boolean };
  opensWithItsName(body: string): boolean;
  notePath(text: string): string;
  namingLineDone(text: string): boolean;
  makeNamed<T>(create: (path: string) => Promise<T>, path: string): Promise<T>;
  wordsOf(r: { title: string; preview?: string; types: string[]; shape?: "v34"; path?: string }): string;
  dayOf(at: string | null, now?: number): string;
  saysItsName(r: { id: string; path: string; title: string; body?: string }): boolean;
  withSaved(rows: readonly Row[], n: Row & { body?: string }): Row[];
  mergeHead<T extends { id: string; updatedAt: string | null }>(head: readonly T[], was: readonly T[] | null, moreBelow: boolean): T[];
  outsideOf(folders: { name: string }[]): string[];
  isNotesFolder(name: string): boolean;
  listedIn(path: string): string;
};

describe("wordsOf: a note's first words in the list", () => {
  const w = (title: string, preview: string, types: string[] = []) => api.wordsOf({ title, preview, types });
  it("a link the hub's preview cut off mid-way reads as an ellipsis, never as [[ and a folder (T-476 demo snag 2)", () => {
    expect(w("2026-10-21 Bench test", "Met [[Notion/Wren's notes/People/Dee Alvarado]] and [[Notion/Wren's notes/People/Tom Be")).toBe("Met Dee Alvarado and …");
    expect(w("x", "With [[Notion/Wre")).toBe("With …");
  });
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
  it("reads a callout as its emoji and words, whole or cut off by the hub's preview", () => {
    const callout = `<div data-emoji="💡" data-type="callout"><p>Water <strong>early</strong>.</p></div>`;
    expect(w("Beds", callout)).toBe("💡 Water early.");
    expect(w("Beds", `# Beds Before. ${callout} After.`)).toBe("Before. 💡 Water early. After.");
    expect(w("Beds", `<div data-type="callout" data-emoji="💡"><p>One</p><ul><li><p>Two &amp; three</p></li></ul></div>`)).toBe("💡 One Two & three");
    for (const [cut, want] of [["<p>Water <strong>ear", "💡 Water ear"], ["<p>Water <stro", "💡 Water"], ["<p>Water</", "💡 Water"], ["<p>Water <str…", "💡 Water …"], ["<p>if a < b", "💡 if a < b"]]) expect(w("Beds", `<div data-emoji="💡" data-type="callout">${cut}`), cut).toBe(want);
    const open = `<div data-emoji="💡" data-type="callout">`;
    for (let n = "<div data-".length; n < open.length; n++) for (const end of ["", "…"]) expect(w("Beds", `Before. ${open.slice(0, n)}${end}`), open.slice(0, n)).toBe("Before.");
  });
  it("leaves alone what only looks like a tag, code, and any other HTML: plain text, as written", () => {
    expect(w("Sums", "1 < 2 and 3 > 2")).toBe("1 < 2 and 3 > 2");
    expect(w("Sums", "if a <b then c")).toBe("if a <b then c");
    expect(w("Page", "<script>alert(1)</script>")).toBe("<script>alert(1)</script>");
    // unsafe HTML inside a callout isn't taken for one of its tags, and what was escaped stays words
    expect(w("Page", `<div data-emoji="💡" data-type="callout"><p>&lt;b&gt; <script>alert(1)</script></p></div>`)).toBe("💡 <b> <script>alert(1)</script>");
    expect(w("Page", "<div onclick=\"x()\" data-type=\"callout\"><p>Hi</p></div>")).toBe("<div onclick=\"x()\" data-type=\"callout\"><p>Hi</p></div>");
    expect(w("Page", "Write `<div data-type=\"callout\">` first")).toBe("Write <div data-type=\"callout\"> first");
    // a quote's mark still goes
    expect(w("Page", "> Said once > and again")).toBe("Said once and again");
  });
  it("says a record's types first, and is empty when there is nothing to say", () => {
    expect(w("Order seedlings", "# Order seedlings Part of the Garden plan.", ["task"])).toBe("task · Part of the Garden plan.");
    expect(w("Untitled", "")).toBe("");
    expect(api.wordsOf({ title: "No preview", types: ["reading_list"] })).toBe("reading list");
    // working rules hidden (SHOW_WORKING_RULES_UI, T-657): a skill note says its type as any other
    expect(api.wordsOf({ title: "How we work", types: ["skill"] })).toBe("skill");
  });
  it("doesn't say a type its folder already says (Journal · journal), and says one the folder doesn't", () => {
    expect(api.wordsOf({ title: "2026-12-18", path: "Journal/2026-12-18", types: ["journal"] })).toBe("");
    expect(api.wordsOf({ title: "Soup", path: "Recipes/Soup", preview: "Roast it.", types: ["recipe"] })).toBe("Roast it.");
    expect(api.wordsOf({ title: "Walk", path: "Recordings/Walk", types: ["recording"] })).toBe("");
    expect(api.wordsOf({ title: "Fox", path: "Lore/Stories/Fox", types: ["story"] })).toBe("");
    expect(api.wordsOf({ title: "Box", path: "Studio/Project Tasks/Box", types: ["project-task"] })).toBe("");
    expect(api.wordsOf({ title: "Mira", path: "People/Mira", types: ["person"] })).toBe("person");
    expect(api.wordsOf({ title: "Weekly", path: "Work/Weekly", types: ["meeting"] })).toBe("meeting");
    expect(api.wordsOf({ title: "Loose", path: "Loose", types: ["journal"] })).toBe("journal");
  });
  it("a schema-34 vault's parachute/skill says skill while working rules are hidden, never its machine name", () => {
    expect(api.wordsOf({ title: "Tea", types: ["parachute/skill"], shape: "v34" })).toBe("skill");
    expect(api.wordsOf({ title: "Tea", types: ["skill"], shape: "v34" })).toBe("skill");
  });
  it("with working rules shown, says them by the record's vault: parachute/skill on schema 34, where a plain skill is the person's own type", () => {
    const SWITCH = /const SHOW_WORKING_RULES_UI = false;/;
    if (!SWITCH.test(code)) throw new Error("the pure helpers have no SHOW_WORKING_RULES_UI switch");
    const shown = new Function(`${code.replace(SWITCH, "const SHOW_WORKING_RULES_UI = true;")}; return { wordsOf };`)() as Pick<typeof api, "wordsOf">;
    expect(shown.wordsOf({ title: "Tea", types: ["parachute/skill"], shape: "v34" })).toBe("working rules");
    expect(shown.wordsOf({ title: "Tea", types: ["skill"], shape: "v34" })).toBe("skill");
    expect(shown.wordsOf({ title: "Tea", types: ["skill"] })).toBe("working rules");
    // the label it shows is what a folder could echo: "working rules" isn't "Skills"
    expect(shown.wordsOf({ title: "Tea", path: "Skills/Tea", types: ["parachute/skill"], shape: "v34" })).toBe("working rules");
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

describe("mergeHead: the newest read again, laid over what was read further down", () => {
  const r = (id: string, at: string) => ({ id, updatedAt: at });
  it("keeps what was read further down, older than the new head, and drops what the head no longer has", () => {
    const head = [r("a", "2026-11-30T10:00"), r("b", "2026-11-30T09:00")];
    const was = [r("a", "2026-11-30T08:00"), r("b", "2026-11-30T09:00"), r("c", "2026-11-30T07:00"), r("gone", "2026-11-30T09:30")];
    expect(api.mergeHead(head, was, true).map((x) => x.id)).toEqual(["a", "b", "c"]);
  });
  it("is just the head when nothing is further down, or nothing was read before", () => {
    const head = [r("a", "2026-11-30T10:00")];
    expect(api.mergeHead(head, [r("c", "2026-11-29T10:00")], false)).toEqual(head);
    expect(api.mergeHead(head, null, true)).toEqual(head);
  });
});

describe("outsideOf and isNotesFolder: which folders the rest of the list leaves out", () => {
  it("names each folder as a prefix, and never the folder New note writes to", () => {
    expect(api.outsideOf([{ name: "House" }, { name: "Trips 2026" }])).toEqual(["House/", "Trips 2026/"]);
    expect(api.isNotesFolder("Notes")).toBe(true);
    expect(api.isNotesFolder("notes")).toBe(true);
    expect(api.isNotesFolder("Notes archive")).toBe(false);
  });
});

// T-641: a note the hub stamped no maker on says what is known of it, never "Not recorded" and never a made-up name.
describe("unstamped and honestWho: what is known of a note with no maker", () => {
  const r = (o: { path?: string; tags?: string[]; fields?: Record<string, unknown> } = {}) => ({ path: o.path ?? "Notes/x", tags: o.tags ?? [], fields: o.fields ?? {} });
  it("Imported when its tags or fields say an import or an ingest brought it", () => {
    expect(api.unstamped(r({ tags: ["imported"] }), true)).toBe("Imported");
    expect(api.unstamped(r({ tags: ["ingest/email"] }), false)).toBe("Imported");
    expect(api.unstamped(r({ fields: { source: "notion import" } }), true)).toBe("Imported");
    expect(api.unstamped(r({ fields: { imported_from: "Obsidian" } }), true)).toBe("Imported");
    // a capture's source (text, voice) is no import
    expect(api.unstamped(r({ fields: { source: "voice" } }), true)).toBe("Before sharing");
  });
  it("Starter note for a guide a new vault starts with", () => {
    expect(api.unstamped(r({ tags: ["guide"] }), true)).toBe("Starter note");
    expect(api.unstamped(r({ path: "Getting Started" }), false)).toBe("Starter note");
  });
  it("else Before sharing in a shared vault, Original note in one's own alone", () => {
    expect(api.unstamped(r(), true)).toBe("Before sharing");
    expect(api.unstamped(r(), false)).toBe("Original note");
  });
  it("only the module's Not recorded is replaced; a change says it plainly, never 'by' a label", () => {
    expect(api.honestWho("Bo", r(), true, true)).toEqual({ who: "Bo" });
    expect(api.honestWho("Not recorded", r({ tags: ["guide"] }), true, true)).toEqual({ who: "Starter note", unstamped: true });
    expect(api.honestWho("Not recorded", r({ tags: ["guide"] }), false, true)).toEqual({ who: "Before sharing", unstamped: true });
    expect(api.byLine({ op: "created", who: "Imported", unstamped: true }, "Made", true)).toBe("Imported");
    expect(api.byLine({ op: "changed", who: "Before sharing", unstamped: true }, "Changed", true)).toBe("Changed · Before sharing");
    expect(api.byLine({ op: "changed", who: "Original note", unstamped: true }, "Changed", false)).toBe("Changed");
    expect(api.byLine({ op: "changed", who: "Bo" }, "Changed", true)).toBe("Changed by Bo");
  });
});

describe("madeByChoices: Made by's people and their AIs (T-641)", () => {
  const m = (by: string | null, via: string, o: Partial<Maker> = {}): Maker => ({ by, via, person: null, you: false, ai: false, ...o });
  it("You first, then each person by name, each followed by their AIs; the person leaves their AIs' notes out", () => {
    const cs = api.madeByChoices([
      { maker: m("u-bo", "key:3f2a", { person: "Bo" }), madeBy: "Bo" },
      { maker: m("u-bo", "key:claude", { person: "Bo", ai: true }), madeBy: "Bo's claude" },
      { maker: m("u-me", "key:self", { you: true }), madeBy: "You, here" },
      { maker: m("u-ana", "mcp", { person: "Ana" }), madeBy: "Ana" },
      { maker: m(null, "git-import"), madeBy: "An import" },
    ]);
    expect(cs.map((c) => c.label)).toEqual(["You", "Ana", "Bo", "Bo's claude"]);
    expect(cs[2]).toMatchObject({ by: "u-bo", notVia: ["key:claude"], ai: false });
    expect(cs[3]).toMatchObject({ by: "u-bo", via: "key:claude", ai: true });
    expect(cs[0]).not.toHaveProperty("notVia");
  });
  it("people with no name are told apart by number; one person seen twice is one choice", () => {
    const cs = api.madeByChoices([{ maker: m("u-x", "api") }, { maker: m("u-y", "api") }, { maker: m("u-x", "mcp") }]);
    expect(cs.map((c) => c.label)).toEqual(["Someone else", "Someone else (2)"]);
    // two AIs of Bo's both named alike are two choices, told apart
    const two = api.madeByChoices([{ maker: m("u-bo", "key:a", { person: "Bo", ai: true }), madeBy: "Bo's Claude (an app)" }, { maker: m("u-bo", "key:b", { person: "Bo", ai: true }), madeBy: "Bo's Claude (an app)" }]);
    expect(two.map((c) => c.label)).toEqual(["Bo", "Bo's Claude (an app)", "Bo's Claude (an app) (2)"]);
  });
  it("a shared vault's row says who made it; one with no stamp, what is known of it", () => {
    expect(api.madeWords({ maker: m("u-me", "key:self", { you: true }), madeBy: "You, here" }, true)).toBe("You");
    expect(api.madeWords({ maker: m("u-bo", "key:claude", { person: "Bo", ai: true }), madeBy: "Bo's claude" }, true)).toBe("Bo's claude");
    expect(api.madeWords({ path: "Old", tags: [], fields: {}, createdBy: null, createdVia: null }, true)).toBe("Before sharing");
    // an older app's list says nothing of who made it
    expect(api.madeWords({ path: "Old", tags: [], fields: {} }, true)).toBe("");
  });
});

describe("notePath: where New note keeps its words (T-601)", () => {
  it("its first line, its marks gone; a heading's # and a list's mark too", () => {
    expect(api.notePath("Architecture Notes\n\n## Layers")).toBe("Notes/Architecture Notes");
    expect(api.notePath("# Trip: Lisbon / Porto?\n\nTrains.")).toBe("Notes/Trip Lisbon Porto");
    expect(api.notePath("- [ ] Call the shop")).toBe("Notes/Call the shop");
  });
  it("never a name the vault refuses: a % or a code file's ending", () => {
    expect(api.notePath("Fix the header in App.tsx")).toBe("Notes/Fix the header in App tsx");
    expect(api.notePath("Notes on index.html")).toBe("Notes/Notes on index html");
    expect(api.notePath("100%2e done")).toBe("Notes/100 2e done");
  });
  it("the first line with words: not front matter, a rule or a comment's marks", () => {
    expect(api.notePath("---\n\nGroceries\n- eggs")).toBe("Notes/Groceries");
    expect(api.notePath("<!-- -->\n***\nPlan")).toBe("Notes/Plan");
    expect(api.notePath("---\ntype: meeting\n---\nStandup notes")).toBe("Notes/Standup notes");
  });
  it("a long number is a name, not an id", () => {
    expect(api.notePath("4111111111111111")).toBe("Notes/4111111111111111");
  });
  it("namingLineDone: the line that names it has a line after it", () => {
    expect(api.namingLineDone("Mee")).toBe(false);
    expect(api.namingLineDone("Meeting with Ana\n")).toBe(true);
    // (a line of marks first doesn't count: the naming line is still being written)
    expect(api.namingLineDone("---\nMee")).toBe(false);
    expect(api.namingLineDone("🎉\nMee")).toBe(false);
    expect(api.namingLineDone("---\ntype: x\n---\nStand")).toBe(false);
    expect(api.namingLineDone("---\ntype: x\n---\nStandup\n")).toBe(true);
    // (front matter still open: its keys aren't the name yet)
    expect(api.namingLineDone("---\ntype: meeting\n")).toBe(false);
    expect(api.namingLineDone("---\ntype: meeting\nattendees: Sam\n")).toBe(false);
    // (a --- with words after it and no closing --- is a rule: the words name it)
    expect(api.namingLineDone("---\nMeeting with Sam\nAgenda")).toBe(true);
    expect(api.notePath("---\nMeeting with Sam\nAgenda")).toBe("Notes/Meeting with Sam");
    // (left with only keys under an open ---, it is named by when it was made, not by its keys)
    expect(api.notePath("---\ntype: meeting")).toBe("Notes/Note 2026-12-15 23-30");
  });
  it("never an id, and nothing named by when it was made unless it has no words", () => {
    expect(api.notePath("3f9a2c41d07be6a1b2c3d4")).toBe("Notes/Note 2026-12-15 23-30");
    expect(api.notePath("01KQ8Z3V5X7Y9A2B4C6D8E0F1G")).toBe("Notes/Note 2026-12-15 23-30");
    expect(api.notePath("---\n***")).toBe("Notes/Note 2026-12-15 23-30");
  });
  it("80 letters at most, cut at a word, and never through an emoji", () => {
    const long = api.notePath(`${"word ".repeat(30)}end`);
    expect(long.length - "Notes/".length).toBeLessThanOrEqual(80);
    expect(long.endsWith("word")).toBe(true);
    const emoji = api.notePath(`${"a".repeat(79)}😀😀`);
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(emoji)).toBe(false);
  });
  it("makeNamed: a name taken gets a number; another refusal is said at once, not tried under twenty names", async () => {
    const tried: string[] = [];
    const taken = (p: string) => { tried.push(p); return p.endsWith(" 3") ? Promise.resolve(p) : Promise.reject(new Error("path_taken: another record is at its place now")); };
    expect(await api.makeNamed(taken, "Notes/Plan")).toBe("Notes/Plan 3");
    expect(tried).toEqual(["Notes/Plan", "Notes/Plan 2", "Notes/Plan 3"]);
    tried.length = 0;
    await expect(api.makeNamed((p) => { tried.push(p); return Promise.reject(new Error("the vault no longer exists")); }, "Notes/Plan")).rejects.toThrow("no longer exists");
    expect(tried).toEqual(["Notes/Plan"]);
    tried.length = 0;
    await expect(api.makeNamed((p) => { tried.push(p); return Promise.reject(new Error("sync conflict, retry")); }, "Notes/Plan")).rejects.toThrow("sync conflict");
    expect(tried).toEqual(["Notes/Plan"]);
    tried.length = 0;
    await api.makeNamed((p) => { tried.push(p); return p === "Notes/Plan" ? Promise.reject(new Error("failed: conflict: a note is there")) : Promise.resolve(p); }, "Notes/Plan");
    expect(tried).toEqual(["Notes/Plan", "Notes/Plan 2"]);
  });
  it("saysItsName: a name made of its first line says it once (its marks gone)", () => {
    expect(api.saysItsName({ id: "01A", path: "Notes/Groceries", title: "Groceries", body: "Groceries:\n\n- eggs" })).toBe(true);
    // (a second note of one name keeps its title drawn: the number tells it apart; so does a hand-named "Chapter 3")
    expect(api.saysItsName({ id: "01A", path: "Notes/Architecture Notes 2", title: "Architecture Notes 2", body: "Architecture Notes\n\nA second take." })).toBe(false);
    expect(api.saysItsName({ id: "01A", path: "Notes/Chapter 3", title: "Chapter 3", body: "Chapter\n\ntext" })).toBe(false);
    expect(api.saysItsName({ id: "01A", path: "Notes/Call the shop", title: "Call the shop", body: "- [ ] Call the shop\n- [ ] Pay" })).toBe(true);
    expect(api.saysItsName({ id: "01A", path: "Notes/Fix App tsx", title: "Fix App tsx", body: "Fix App.tsx\n\nThe header." })).toBe(true);
    expect(api.saysItsName({ id: "01A", path: "Notes/Groceries", title: "Groceries", body: "Bread and eggs" })).toBe(false);
    // (outside Notes/, a list under a note's name is a list: the name is drawn)
    expect(api.saysItsName({ id: "01A", path: "Lists/Groceries", title: "Groceries", body: "- Groceries\n- eggs" })).toBe(false);
    // dated filename ("2026-12-18 Morning light") opening with "# Morning light" is not titled twice
    expect(api.saysItsName({ id: "01A", path: "Journal/2026-12-18 Morning light", title: "2026-12-18 Morning light", body: "# Morning light\n\nFrost on the garden beds." })).toBe(true);
  });
  it("wordsOf strips truncated image embeds and dated title headings; listedIn shows non-Notes folders", () => {
    expect(api.wordsOf({
      title: "2026-12-13 Rainy afternoon studio notes",
      preview: "# Rainy afternoon studio notes ![studio-notebook-desk.png](/api/storage/2026-12-18/1797552609440-a7ef0eb5",
      types: ["journal"],
    })).toBe("journal");
    expect(api.wordsOf({
      title: "2026-12-18 Morning light",
      preview: "# Morning light Walked out before seven with tea.",
      types: ["journal"],
    })).toBe("journal · Walked out before seven with tea.");
    expect(api.listedIn("Notes/Garden plan")).toBe("");
    expect(api.listedIn("Inbox/Quick idea")).toBe("Inbox");
    expect(api.listedIn("Projects/Garden/Overview")).toBe("Projects/Garden");
  });
  it("wordsOf omits redundant default note type while preserving non-default types", () => {
    expect(api.wordsOf({ title: "Garden plan", types: ["note"] })).toBe("");
    expect(api.wordsOf({ title: "Garden plan", preview: "Tomatoes along the south fence.", types: ["note"] })).toBe("Tomatoes along the south fence.");
    expect(api.wordsOf({ title: "Weekly", preview: "Ship the bench.", types: ["meeting"] })).toBe("meeting · Ship the bench.");
    expect(api.wordsOf({ title: "Walk", types: ["recording"] })).toBe("recording");
  });
});
