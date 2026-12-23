// Links in either shape (T-655 Phase 1): a reference value with or without `[[…]]` and `|title`; `include_links` hydrated
// (schema 34 and before) or grouped (35, D11), chosen by the engine's schema_version at the record door and never read
// off the links; the Vault applet's copy of the parser held to the same answers; a list's commas inside `[[…]]` (D14).
import { readFileSync } from "node:fs";
import { transform } from "sucrase";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isLinkValue, linksOf, parseRef, refName } from "./links";
import { fakeV34 } from "./fakeV34.testlib";
import { forgetDoors, linksMarked, recordsFetch } from "./records";
import { linksShapeNow, shapeOf } from "./shape";
import { recOf } from "../applet/modules/vaults";
import { listItems, valueFrom } from "../kit/parts-data";

const src = readFileSync(`${process.cwd()}/applets/vault/helpers.tsx`, "utf8");
const start = src.indexOf("// ── link helpers"), end = src.indexOf("// ── end link helpers ──");
if (start < 0 || end <= start) throw new Error("could not locate the link helpers block in applets/vault/helpers.tsx");
const applet = new Function(`${transform(src.slice(start, end).replace(/^export /gm, ""), { transforms: ["typescript"] }).code}; return { parseRef, refName, allLinks, relWord, hrefWords, linkKey, refsForEdit, refsFromEdit };`)() as {
  parseRef: typeof parseRef; refName: typeof refName; allLinks(v: unknown): boolean; relWord(r: string): string; hrefWords(h: string): string;
  linkKey(l: { dir: string; relationship: string; via?: string; id?: string; written?: string }): string;
  refsForEdit(v: readonly unknown[]): unknown[]; refsFromEdit(typed: readonly unknown[], was: readonly unknown[], linked: boolean): unknown[];
};

const VALUES: unknown[] = ["[[People/ada|Ada Lovelace]]", "[[People/ada]]", "People/ada", "  [[ People/ada | Ada ]] ", "[[Notes/X#A/B]]", "[[01JF00000000000000000000AB|Ada]]",
  "[[Journal/@November 21, 2026]]", "Journal/@November 21, 2026", "see [[Foo]] later", "[[]]", "[[|Ada]]", "[[a|]]", "![[pic.png]]", "", "  ", 5, null, { a: 1 }, ["[[x]]"]];

describe("parseRef: a reference with or without brackets, with or without |title", () => {
  it("reads each form to its target and the words to show", () => {
    expect(parseRef("[[People/ada|Ada Lovelace]]")).toEqual({ target: "People/ada", label: "Ada Lovelace", bracketed: true });
    expect(parseRef("[[People/ada]]")).toEqual({ target: "People/ada", label: null, bracketed: true });
    expect(parseRef("People/ada")).toEqual({ target: "People/ada", label: null, bracketed: false });
    expect(parseRef("  [[ People/ada | Ada ]] ")).toEqual({ target: "People/ada", label: "Ada", bracketed: true });
    expect(parseRef("[[Journal/@November 21, 2026]]")).toEqual({ target: "Journal/@November 21, 2026", label: null, bracketed: true });
    // text with a link inside it is text (§3.2 whole value only); nothing to name is no reference
    expect(parseRef("see [[Foo]] later")).toEqual({ target: "see [[Foo]] later", label: null, bracketed: false });
    expect([parseRef("[[]]"), parseRef("[[|Ada]]"), parseRef(""), parseRef(5), parseRef(null)]).toEqual([null, null, null, null, null]);
    expect(parseRef("[[a|]]")).toEqual({ target: "a", label: null, bracketed: true });
  });
  it("names it as a person reads it: the title, else the last part with its heading", () => {
    expect(["[[People/ada|Ada Lovelace]]", "[[People/ada]]", "People/ada", "[[Notes/X#A/B]]"].map((v) => refName(parseRef(v)!))).toEqual(["Ada Lovelace", "ada", "ada", "X#A/B"]);
  });
  it("a link value is the whole value in brackets", () => {
    expect(["[[People/ada]]", " [[a|b]] ", "People/ada", "see [[Foo]] later", "[[]]", 3].map(isLinkValue)).toEqual([true, true, false, false, false, false]);
  });
  it("the Vault applet's copy gives the same answers (it can't import app code)", () => {
    for (const v of VALUES) {
      expect(applet.parseRef(v)).toEqual(parseRef(v));
      const r = parseRef(v);
      if (r) expect(applet.refName(r)).toBe(refName(r));
    }
  });
});

describe("linksOf: include_links in each shape", () => {
  const hydrated = [
    { sourceId: "a", targetId: "b", relationship: "author", metadata: { role: "lead" }, sourceNote: { id: "a", path: "Books/A" }, targetNote: { id: "b", path: "People/Ada", tags: ["person"], types: ["person"] } },
    { sourceId: "c", targetId: "a", relationship: "wikilink", sourceNote: { id: "c", path: "Meetings/1" }, targetNote: { id: "a", path: "Books/A" } },
  ];
  const grouped = {
    out: [{ relationship: "author", via: "field", count: 1, items: [{ id: "b", path: "People/ada", title: "Ada Lovelace", types: ["person"], written: "Ada Lovelace", state: "bound", metadata: { role: "lead" } }] },
      { relationship: "translators", via: "field", count: 1, items: [{ id: null, written: "Luigi Menabrea", state: "missing" }] }],
    in: [{ relationship: "wikilink", via: "body", count: 9, more: true, items: [{ id: "c", path: "Meetings/1", title: "Reading group", types: [] }] }],
    also: { out: { relationships: 0 }, in: { relationships: 3 } },
  };
  it("hydrated: each link with its far end's summary", () => {
    expect(linksOf({ id: "a", links: hydrated }, "hydrated")).toEqual({ rows: [
      { dir: "out", id: "b", path: "People/Ada", relationship: "author", metadata: { role: "lead" }, types: ["person"], tags: ["person"], described: true },
      { dir: "in", id: "c", path: "Meetings/1", relationship: "wikilink", types: [], tags: [], described: true },
    ], unresolved: [], external: [], groups: [], also: { out: 0, in: 0 } });
  });
  it("grouped (schema 35): rows from the items, a missing record by its words, each group's count, and also", () => {
    const l = linksOf({ id: "a", links: grouped }, "v35")!;
    expect(l.rows).toEqual([
      { dir: "out", id: "b", path: "People/ada", relationship: "author", title: "Ada Lovelace", via: "field", written: "Ada Lovelace", metadata: { role: "lead" }, types: ["person"], tags: [], described: true },
      { dir: "in", id: "c", path: "Meetings/1", relationship: "wikilink", title: "Reading group", via: "body", types: [], tags: [], described: true },
    ]);
    expect(l.unresolved).toEqual([{ relationship: "translators", written: "Luigi Menabrea", via: "field", state: "missing" }]);
    expect(l.groups).toEqual([{ dir: "out", relationship: "author", via: "field", count: 1, more: false, shown: 1 }, { dir: "out", relationship: "translators", via: "field", count: 1, more: false, shown: 1 }, { dir: "in", relationship: "wikilink", via: "body", count: 9, more: true, shown: 1 }]);
    expect(l.also).toEqual({ out: 0, in: 3 });
    // §4.1's own wording: `unresolved` listed apart, `also` said once
    expect(linksOf({ id: "a", links: { out: [], in: [], unresolved: [{ relationship: "wikilink", written: "Luigi", via: "body" }], also: { relationships: 2 } } }, "v35")).toMatchObject({ unresolved: [{ relationship: "wikilink", written: "Luigi", via: "body" }], also: { out: 2, in: 0 } });
  });
  it("an item never shown is off the count; one link by its words said twice is one", () => {
    const l = linksOf({ id: "a", links: { out: [{ relationship: "wikilink", via: "body", count: 4, items: [{ id: "a", path: "Self" }, { id: "b", path: "B", types: [] }, { id: null }, { id: null, written: "Nowhere" }] }], in: [],
      unresolved: [{ relationship: "wikilink", via: "body", written: "Nowhere" }] } }, "v35")!;
    expect(l.groups).toEqual([{ dir: "out", relationship: "wikilink", via: "body", count: 2, more: false, shown: 2 }]);
    expect(l.unresolved).toEqual([{ relationship: "wikilink", via: "body", written: "Nowhere" }]);
  });
  it("a plain note (the engine leaves `types` off when it has none) is a described link, judged on its path", () => {
    const l = linksOf({ id: "a", links: { out: [{ relationship: "wikilink", via: "body", count: 2, items: [{ id: "b", path: "Plain note", title: "Plain note", written: "Plain note", state: "bound" }, { id: "c", written: "No path" }] }], in: [] } }, "v35")!;
    expect(l.rows.map((r) => [r.id, r.path, r.types, r.described])).toEqual([["b", "Plain note", [], true], ["c", null, [], false]]);
    expect(recOf({ id: "a", path: "A", links_shape: "v35", links: { out: [{ relationship: "wikilink", via: "body", count: 1, items: [{ id: "b", path: "Plain note", title: "Plain note", written: "Plain note" }] }], in: [] } })!.links)
      .toEqual([{ dir: "out", id: "b", path: "Plain note", relationship: "wikilink", title: "Plain note", via: "body", written: "Plain note" }]);
  });
  it("§4.1's to / from name the far end's path as well as path does", () => {
    const l = linksOf({ id: "a", links: { out: [{ relationship: "wikilink", via: "body", count: 1, items: [{ id: "b", to: "Projects/X", types: ["project"] }] }],
      in: [{ relationship: "author", via: "field", count: 1, items: [{ id: "c", from: "Books/Y", types: ["book"] }] }] } }, "v35")!;
    expect(l.rows.map((r) => [r.dir, r.path, r.described])).toEqual([["out", "Projects/X", true], ["in", "Books/Y", true]]);
  });
  it("a list page (schema 35, D12): each link on its own, with its relationship, read as the groups are", () => {
    // as core's listPageLinks answers query-records / GET /api/notes with include_links: true on a list
    const page = { out: [{ id: "b", path: "Ingredients/Bread", relationship: "pairs_with", via: "direct" }, { id: "c", path: "Ingredients/Salt", types: ["ingredient"], relationship: "has", via: "field" }],
      in: [{ id: "d", path: "Menus/Lunch", relationship: "serves", via: "body" }] };
    expect(linksOf({ id: "a", links: page }, "v35")!.rows).toEqual([
      { dir: "out", id: "b", path: "Ingredients/Bread", relationship: "pairs_with", types: [], tags: [], described: true },
      { dir: "out", id: "c", path: "Ingredients/Salt", relationship: "has", via: "field", types: ["ingredient"], tags: [], described: true },
      { dir: "in", id: "d", path: "Menus/Lunch", relationship: "serves", via: "body", types: [], tags: [], described: true },
    ]);
    // two links of one relationship are one group of two, as a record's come
    const two = linksOf({ id: "a", links: { out: [{ id: "b", path: "I/B", relationship: "has" }, { id: "c", path: "I/C", relationship: "has" }], in: [] } }, "v35")!;
    expect(two.groups).toEqual([{ dir: "out", relationship: "has", count: 2, more: false, shown: 2 }]);
  });
  // T-1527: core's links out (link-reads.ts toItem): `{href, label?, metadata?}`, no id, no written; on a list page
  // with their relationship and via
  it("a link out of the vault is kept by its href, counted as shown, never a missing record", () => {
    const l = linksOf({ id: "a", links: { out: [
      { relationship: "wikilink", via: "body", count: 3, items: [{ href: "https://example.com/spec", label: "the spec" }, { href: "mid:abc@example.com" }, { id: "b", path: "B" }] },
      { relationship: "cites", via: "direct", count: 1, items: [{ href: "file:///etc/passwd", label: "old", metadata: { year: 2024 }, state: "external" }] },
    ], in: [] } }, "v35")!;
    expect(l.external).toEqual([
      { relationship: "wikilink", via: "body", href: "https://example.com/spec", label: "the spec" },
      { relationship: "wikilink", via: "body", href: "mid:abc@example.com" },
      { relationship: "cites", href: "file:///etc/passwd", label: "old", metadata: { year: 2024 } },
    ]);
    expect(l.unresolved).toEqual([]);
    expect(l.rows.map((r) => r.id)).toEqual(["b"]);
    expect(l.groups).toEqual([{ dir: "out", relationship: "wikilink", via: "body", count: 3, more: false, shown: 3 }, { dir: "out", relationship: "cites", count: 1, more: false, shown: 1 }]);
    // the same link out said twice is one row (its count with it); a blank label is no label
    const twice = linksOf({ id: "a", links: { out: [{ relationship: "wikilink", via: "body", count: 2, items: [{ href: "https://x.example", label: " " }, { href: "https://x.example", label: "again" }] }], in: [] } }, "v35")!;
    expect(twice.external).toEqual([{ relationship: "wikilink", via: "body", href: "https://x.example" }]);
    expect(twice.groups).toEqual([{ dir: "out", relationship: "wikilink", via: "body", count: 1, more: false, shown: 1 }]);
    // on a list page, each on its own
    const page = linksOf({ id: "a", links: { out: [{ href: "mailto:a@example.com", relationship: "contact", via: "field" }, { id: "b", path: "B", relationship: "contact", via: "field" }], in: [] } }, "v35")!;
    expect(page.external).toEqual([{ relationship: "contact", via: "field", href: "mailto:a@example.com" }]);
    expect(page.groups).toEqual([{ dir: "out", relationship: "contact", via: "field", count: 2, more: false, shown: 2 }]);
    // handed on to applets with its words, its far end never judged as a record's
    expect(recOf({ id: "a", path: "A", links_shape: "v35", links: { out: [{ relationship: "cites", via: "body", count: 1, items: [{ href: "matrix:r/room:example.org", label: "Room", metadata: { x: 1 } }] }], in: [] } }))
      .toMatchObject({ links: [], unresolved: [], external: [{ relationship: "cites", via: "body", href: "matrix:r/room:example.org", label: "Room" }], linkGroups: [{ relationship: "cites", count: 1, shown: 1 }] });
  });
  it("one shape is never read as the other: the shape is the caller's to say", () => {
    expect(linksOf({ id: "a", links: grouped }, "hydrated")).toBeNull();
    expect(linksOf({ id: "a", links: hydrated }, "v35")).toBeNull();
    expect(linksOf({ id: "a" }, "v35")).toBeNull();
  });
});

describe("the record door marks the links' shape from the engine's schema_version", () => {
  beforeEach(() => { localStorage.clear(); forgetDoors(); });
  afterEach(() => { forgetDoors(); localStorage.clear(); });
  const seed = (schema: number) => {
    const v = fakeV34("https://hub.example", "home", schema);
    const ada = v.plant({ path: "People/ada", types: ["person"], fields: { title: "Ada Lovelace" } });
    const book = v.plant({ path: "Books/Notes on the Engine", types: ["book"], fields: { author: schema >= 35 ? "[[People/ada|Ada Lovelace]]" : "People/ada", translators: schema >= 35 ? ["[[Luigi Menabrea]]"] : [] } });
    const meeting = v.plant({ path: "Meetings/2026-12-01", body: "We read [[Ada Lovelace]]'s notes." });
    const appr = v.plant({ path: "Parachute/Approvals/x", types: ["parachute/approval"], fields: {} });
    v.link(book, ada, "author", { written: "Ada Lovelace" });
    v.link(meeting, ada, "wikilink", { written: "Ada Lovelace" });
    v.link(meeting, ada, "about", { via: "link" });
    v.link(appr, ada, "wikilink");
    v.link(book, null, "translators", { written: "Luigi Menabrea" });
    return { v, ada, book, meeting };
  };
  const read = async (v: ReturnType<typeof fakeV34>, id: string) => {
    const f = recordsFetch(v.fetch);
    const res = await f(`${v.api}/records/${id}?include_links=true`, { headers: { authorization: "Bearer t" } });
    return res.json() as Promise<Record<string, unknown>>;
  };
  for (const schema of [34, 35]) {
    it(`schema ${schema}: Ada's page lists who links to her, with how, and never the approval`, async () => {
      const { v, ada, book, meeting } = seed(schema);
      const raw = await read(v, ada.id);
      expect(raw.links_shape).toBe(schema >= 35 ? "v35" : undefined);
      const r = recOf(raw)!;
      expect(r.links!.map((l) => [l.dir, l.relationship, l.id]).sort()).toEqual([["in", "about", meeting.id], ["in", "author", book.id], ["in", "wikilink", meeting.id]]);
      expect(JSON.stringify(r)).not.toMatch(/Approvals/);
      if (schema >= 35) expect(r.linkGroups!.find((g) => g.relationship === "wikilink")!.count).toBe(1);
      else expect(r.linkGroups).toBeUndefined();
    });
  }
  it("schema 35: the book's author with Ada's title, and a translator with no record by his words", async () => {
    const { v, book } = seed(35);
    const r = recOf(await read(v, book.id))!;
    expect(r.links).toEqual([expect.objectContaining({ dir: "out", relationship: "author", path: "People/ada", title: "Ada Lovelace", via: "field", written: "Ada Lovelace" })]);
    expect(r.unresolved).toEqual([{ relationship: "translators", written: "Luigi Menabrea", via: "field" }]);
    expect(r.fields.author).toBe("[[People/ada|Ada Lovelace]]");
  });
  it("a vault that moves from 34 to 35 is read in groups once its engine says so", async () => {
    const { v, ada } = seed(34);
    expect(recOf(await read(v, ada.id))!.linkGroups).toBeUndefined();
    v.engine(35);
    forgetDoors();
    expect(await shapeOf(v.api, "Bearer t", v.fetch)).toBe("v34");
    expect(linksShapeNow(v.api)).toBe("v35");
    expect(recOf(await read(v, ada.id))!.linkGroups).toBeDefined();
  });
  it("a device that remembers the vault on 34 reads its first record on 35 in groups: the engine is asked, not guessed", async () => {
    const { v, ada } = seed(35);
    v.slowVault(50);
    localStorage.setItem("parachute.shapes.v1", JSON.stringify({ [v.api]: 34 }));
    const r = recOf(await read(v, ada.id))!;
    expect(r.linkGroups).toBeDefined();
    expect(r.links!.length).toBe(3);
    expect(JSON.parse(localStorage.getItem("parachute.shapes.v1")!)[v.api]).toBe(35);
  });
  it("and one remembered on 35, restored to 34, reads its hydrated links as such", async () => {
    const { v, ada } = seed(34);
    v.slowVault(50);
    localStorage.setItem("parachute.shapes.v1", JSON.stringify({ [v.api]: 35 }));
    const r = recOf(await read(v, ada.id))!;
    expect(r.linkGroups).toBeUndefined();
    expect(r.links!.length).toBe(3);
  });
  it("a row never marks itself: the engine's own words decide, whatever a row says", () => {
    expect(linksMarked({ id: "a", links: [], links_shape: "v35" }, "hydrated")).toEqual({ id: "a", links: [] });
    expect(linksMarked({ records: [{ id: "a", links: {} }] }, "v35")).toEqual({ records: [{ id: "a", links: {}, links_shape: "v35" }] });
    expect(linksMarked({ id: "a", body: "x" }, "v35")).toEqual({ id: "a", body: "x" });
  });
});

describe("the Vault applet's links and references (applets/vault/helpers.tsx)", () => {
  it("a link out as a person reads it: the host it really goes to; http kept apart; a user name shows it whole", () => {
    expect(applet.hrefWords("https://www.example.com/a/")).toBe("example.com/a");
    expect(applet.hrefWords("https://example.com/")).toBe("example.com");
    expect(applet.hrefWords("http://example.com/x?y=1")).toBe("http://example.com/x?y=1");
    expect(applet.hrefWords("https://bank.com@evil.example/login")).toBe("https://bank.com@evil.example/login");
    expect(applet.hrefWords("mailto:a@example.com?subject=Hi")).toBe("a@example.com");
    expect(applet.hrefWords("mid:abc@example.com")).toBe("mid:abc@example.com");
  });
  it("a relationship as a person reads it", () => {
    expect(["wikilink", "author", "worked_on", "see-also"].map(applet.relWord)).toEqual(["mention", "author", "worked on", "see also"]);
  });
  it("a link's key is the link, not its record: an author also mentioned is two rows (A1)", () => {
    const keys = [{ dir: "in", relationship: "author", via: "field", id: "b" }, { dir: "in", relationship: "wikilink", via: "body", id: "b" }, { dir: "out", relationship: "author", via: "field", id: "b" },
      { dir: "out", relationship: "wikilink", via: "body", id: "b", written: "Ada" }, { dir: "out", relationship: "wikilink", via: "body", id: "b", written: "People/ada" }].map(applet.linkKey);
    expect(new Set(keys).size).toBe(5);
  });
  it("a value that is all links, and nothing else, is shown by names", () => {
    expect([["[[a]]", "[[b|B]]"], "[[a]]", ["[[a]]", "b"], "b", [], null].map(applet.allLinks)).toEqual([true, true, false, false, false, false]);
  });
  it("D14: a reference whose path holds a comma survives being edited", () => {
    const was = ["Journal/@November 21, 2026", "People/ada"];
    const box = applet.refsForEdit(was);
    expect(box).toEqual(["[[Journal/@November 21, 2026]]", "People/ada"]);
    // the kit's list joins with ", " and reads back at commas outside [[ ]]
    const typed = valueFrom("list", `${box.join(", ")}, [[Journal/@December 1, 2026]]`) as string[];
    expect(typed).toEqual(["[[Journal/@November 21, 2026]]", "People/ada", "[[Journal/@December 1, 2026]]"]);
    // before schema 35 a reference holds bare paths: what the box wrapped, and what was typed in brackets, goes bare
    expect(applet.refsFromEdit(typed, was, false)).toEqual(["Journal/@November 21, 2026", "People/ada", "Journal/@December 1, 2026"]);
    // on 35 a link value is bracketed: a value read back as it was is kept; only what the box wrapped goes back bare
    const v35 = ["[[People/ada|Ada Lovelace]]", "[[Journal/@November 21, 2026]]"];
    expect(applet.refsFromEdit(valueFrom("list", applet.refsForEdit(v35).join(", ")) as unknown[], v35, true)).toEqual(v35);
    // an entry the box can't bracket (it holds | or [ ]) is left as it is, and nothing is restored but what was wrapped
    expect(applet.refsForEdit(["a|b, c", "x [y], z", "Plain"])).toEqual(["a|b, c", "x [y], z", "Plain"]);
    expect(applet.refsFromEdit(["[[a, b]]", "[[New, one|N]]"], ["a, b"], true)).toEqual(["a, b", "[[New, one|N]]"]);
  });
  it("the kit's list splits at commas outside [[ ]] only", () => {
    expect(listItems("a, b ,, c")).toEqual(["a", "b", "c"]);
    expect(listItems("[[x, y]], [[z|Z, z]], w")).toEqual(["[[x, y]]", "[[z|Z, z]]", "w"]);
    expect(listItems("]] a, b")).toEqual(["]] a", "b"]);
    expect(listItems("[[open, never closed")).toEqual(["[[open", "never closed"]);
  });
});
