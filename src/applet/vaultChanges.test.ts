// Vault's Changes and History tell two writers shown alike apart (applets/vault/helpers.tsx `numberedWho`, a pure helper): by
// which writer it was, never by the name, over everything the screen shows.
// And (T-709) Changes' runs across pages and its Put back buttons: `runsOf`, `openRuns`, `planOf`, `runWords`, `onRecord`, `merged`.
import { readFileSync } from "node:fs";
import { transform } from "sucrase";
import { describe, expect, it } from "vitest";
import { readChanges, type Change } from "./changes";

const src = readFileSync(`${process.cwd()}/applets/vault/helpers.tsx`, "utf8");
const start = src.indexOf("// ── pure helpers (tested in src/applet/vaultNotes.test.ts) ──");
const end = src.indexOf("// ── end pure helpers ──");
if (start < 0 || end <= start) throw new Error("could not locate the pure helpers block in applets/vault/helpers.tsx");
const code = transform(src.slice(start, end).replace(/^export /gm, ""), { transforms: ["typescript"] }).code;
type Item = { from?: string; at: string; who: string; key?: string };
type C = { key: string; at: string; who: string; from?: string; mine: boolean };
type Run = { key: string; day: string; who: string; from: string; mine: boolean; changes: C[] };
type Words = { text: string; name: string };
const { numberedWho, onRecord, openRuns, runsOf, runWords, planOf, merged } = new Function(`${code}; return { numberedWho, onRecord, openRuns, runsOf, runWords, planOf, merged };`)() as {
  merged(p: { more: boolean; until?: string | null; changes: readonly { at: string }[] }, x: { more: boolean; until?: string | null }): { more: boolean; until: string | null; gap: boolean };
  planOf(run: Change[], all: Change[], puts: string[]): { plan: Change[]; notes: string[] };
  numberedWho(items: readonly Item[]): Item[];
  onRecord(verb: "Put back" | "Delete", title: string, anyway?: boolean): Words;
  openRuns(runs: readonly Run[], more: boolean, until: string | null, dayOf: (at: string) => string): Set<Run>;
  runsOf(all: readonly C[], dayOf: (at: string) => string): Run[];
  runWords(n: number, first: string, going: boolean, anyway: boolean): Words;
};
const who = (xs: Item[]) => xs.map((x) => x.who);

describe("numberedWho: one shown name, one writer", () => {
  it("the writer whose first change shown is earliest keeps the name, whatever its id", () => {
    const xs = [{ from: "key:zzz|u", at: "2026-11-29T10:00:00Z", who: "Claude (an app)" }, { from: "key:aaa|u", at: "2026-11-29T09:00:00Z", who: "Claude (an app)" },
      { from: "key:zzz|u", at: "2026-11-29T08:00:00Z", who: "Claude (an app)" }];
    // zzz's first change shown (08:00) is earlier than aaa's (09:00), though its id sorts after
    expect(who(numberedWho(xs))).toEqual(["Claude (an app)", "Claude (an app) (2)", "Claude (an app)"]);
  });
  it("two phones read alike are two; a writer alone keeps its name", () => {
    const xs = [{ from: "p1", at: "2026-11-29T10:00:00Z", who: "You, on your phone" }, { from: "p2", at: "2026-11-29T11:00:00Z", who: "You, on your phone" },
      { from: "self", at: "2026-11-29T12:00:00Z", who: "You, here" }];
    expect(who(numberedWho(xs))).toEqual(["You, on your phone", "You, on your phone (2)", "You, here"]);
  });
  it("a name an app chose that looks numbered can't take a numbered writer's place", () => {
    const xs = [{ from: "a", at: "1", who: "Claude (an app)" }, { from: "b", at: "2", who: "Claude (an app)" }, { from: "c", at: "3", who: "Claude (2) (an app)" }];
    const out = who(numberedWho(xs));
    expect(new Set(out).size).toBe(3);
    expect(out).toEqual(["Claude (an app)", "Claude (an app) (2)", "Claude (2) (an app)"]);
  });
  it("numbered again over the list as it grows (Older changes), and a record's maker with its versions", () => {
    const page1 = [{ from: "b", at: "2026-11-29T10:00:00Z", who: "Claude (an app)" }];
    expect(who(numberedWho(page1))).toEqual(["Claude (an app)"]);
    // an older page brings a's earlier change: a keeps the name now, b is (2), on the whole merged list
    const merged = [...page1, { from: "a", at: "2026-11-20T10:00:00Z", who: "Claude (an app)" }];
    expect(who(numberedWho(merged))).toEqual(["Claude (an app) (2)", "Claude (an app)"]);
    // History: the maker (made first) and a later version by another app of that name
    const history = [{ from: "b", at: "2026-11-29T10:00:00Z", who: "Claude (an app)" }, { from: "a", at: "2026-11-01T10:00:00Z", who: "Claude (an app)" }];
    expect(who(numberedWho(history))).toEqual(["Claude (an app) (2)", "Claude (an app)"]);
  });
  it("never numbers one person over the channels they wrote through (review round 3)", () => {
    const xs = [
      { from: "mcp|bo", at: "2026-11-29T10:00:00Z", who: "Bo" },
      { from: "api|bo", at: "2026-11-29T11:00:00Z", who: "Bo" },
      { from: "|bo", at: "2026-11-29T12:00:00Z", who: "Bo" },
      { from: "|x", at: "2026-11-29T12:30:00Z", who: "Not recorded" },
      { from: "|y", at: "2026-11-29T12:40:00Z", who: "Not recorded" },
    ];
    expect(who(numberedWho(xs))).toEqual(["Bo", "Bo", "Bo", "Not recorded", "Not recorded"]);
  });
});

// T-709 (field study Pass 2, P2-02): two "Put it back" buttons side by side, one a deleted record's, read the same, and
// the person put back the wrong one. Each now names its record.
describe("a button that acts on one record names it", () => {
  it("two records side by side: two different buttons, by their words and by their names", () => {
    const a = onRecord("Put back", "Soup"), b = onRecord("Put back", "Bread");
    expect(a).toEqual({ text: "Put back “Soup”", name: "Put back “Soup”" });
    expect(a.name).not.toBe(b.name);
    expect(onRecord("Delete", "Jam")).toEqual({ text: "Delete “Jam”", name: "Delete “Jam”" });
    expect(onRecord("Put back", "Soup", true).text).toBe("Put back “Soup” anyway");
  });
  it("a long title is cut short on the button (at a word's end), whole in its name; never mid-character", () => {
    const long = "Notes from the very long planning meeting about the spring garden beds";
    const w = onRecord("Put back", long);
    expect(w.name).toBe(`Put back “${long}”`);
    expect(w.text).toBe("Put back “Notes from the very long planning…”");
    expect(Array.from(w.text.slice(10, -1)).length).toBeLessThanOrEqual(40);
    // two long titles alike at the start stay apart by their names
    expect(onRecord("Put back", `${long} (1)`).name).not.toBe(onRecord("Put back", `${long} (2)`).name);
    // an emoji at the cut isn't split in half
    const e = onRecord("Delete", "🍅".repeat(50));
    expect(e.text).toBe(`Delete “${"🍅".repeat(39)}…”`);
    expect(onRecord("Put back", "  ").text).toBe("Put back “this record”");
  });
});

// T-709 (P2-02a): one read of changes pages 20 records, and a run's "Put all N back" counted only the page read: an AI's
// 26 changes said "Put all 10 back", then "Put all 19 back" after Older changes. A run that may go on past what was read
// is known (`openRuns`), read on to its end by the screen, and never claims "all" until it is whole.
describe("a run that crosses the end of a page", () => {
  const day = (at: string) => at.slice(0, 10);
  // an AI's burst of `n` changes a second apart, newest first, from 09:59:59 down; then the person's change at 08:00
  const burst = (from: number, to: number): C[] => Array.from({ length: to - from }, (_, i) => {
    const k = from + i, t = new Date(Date.parse("2026-12-14T09:59:59.000Z") - k * 1000).toISOString();
    return { key: `r${k}:0`, at: t, who: "Claude", from: "key:claude|u", mine: false };
  });
  const mine: C = { key: "p:0", at: "2026-12-14T08:00:00.000Z", who: "You, here", from: "self", mine: true };
  it("page one of a 45-change burst: the run reaches the page's end, so it may go on", () => {
    const page1 = burst(0, 20);
    const runs = runsOf(page1, day);
    expect(runs).toHaveLength(1);
    // the next unread record was changed last at the 21st change's time
    expect([...openRuns(runs, true, burst(20, 21)[0].at, day)]).toEqual([runs[0]]);
  });
  it("read on to its end over three pages: one run of 45, whole once the person's change below it is read", () => {
    const pages = [burst(0, 20), burst(20, 40), [...burst(40, 45), mine]];
    let all: C[] = [];
    const seen: { n: number; open: boolean }[] = [];
    pages.forEach((p, i) => {
      all = [...all, ...p];
      const more = i < pages.length - 1, until = more ? pages[i + 1][0].at : null;
      const runs = runsOf(all, day), open = openRuns(runs, more, until, day);
      seen.push({ n: runs[0].changes.length, open: open.has(runs[0]) });
    });
    expect(seen).toEqual([{ n: 20, open: true }, { n: 40, open: true }, { n: 45, open: false }]);
  });
  it("a run whose end is read (another writer's change below it, older than anything unread) is whole", () => {
    const all = [...burst(0, 5), mine];
    const runs = runsOf(all, day);
    // the next record past the page was changed last at 07:00, before the person's change: the AI's run can't go on
    const open = openRuns(runs, true, "2026-12-14T07:00:00.000Z", day);
    expect(open.has(runs[0])).toBe(false);
    expect(open.has(runs[1])).toBe(true);
    // the unread record was changed at 09:00: it can sort between the AI's run and the person's change, so both may go on
    const later = openRuns(runs, true, "2026-12-14T09:00:00.000Z", day);
    expect(later.has(runs[0])).toBe(true);
    // nothing more to read: every run is whole
    expect(openRuns(runs, false, null, day).size).toBe(0);
  });
  it("its button: \"Put all N back\" only for a whole run; one that may go on puts back \"these N\"; one record by its name", () => {
    expect(runWords(26, "Soup", false, false).text).toBe("Put all 26 back");
    expect(runWords(20, "Soup", true, false).text).toBe("Put back these 20");
    expect(runWords(20, "Soup", true, false).text).not.toMatch(/\ball\b/);
    expect(runWords(1, "Soup", false, false)).toEqual({ text: "Put back “Soup”", name: "Put back “Soup”" });
    expect(runWords(1, "Soup", true, false).text).toBe("Put back “Soup”");
    expect(runWords(4, "Soup", false, true).text).toBe("Put back anyway");
  });
});

// The whole way, as the screen takes it: an AI's burst of changes on a hub that pages 20 records a read (limit=21), read
// page by page while the run reaches the page's end (at most four more pages, as Changes does by itself), grouped into
// runs, counted by what "Put all" would put back, and worded.
describe("an AI's burst read across pages, counted whole", () => {
  const T = Date.parse("2026-12-14T09:59:59.000Z");
  /** A hub with `n` records the AI changed a second apart (newest first), and one the person changed an hour before. */
  function burstHub(n: number) {
    const recs = Array.from({ length: n }, (_, k) => ({ id: `R${k}`, path: `Garden/Bed ${k}`, updatedAt: new Date(T - k * 1000).toISOString(), createdAt: "2026-12-01T00:00:00.000Z", types: [], tags: [] }));
    recs.push({ id: "P", path: "Garden/Plan", updatedAt: "2026-12-14T08:00:00.000Z", createdAt: "2026-12-01T00:00:00.000Z", types: [], tags: [] });
    const asked: string[] = [];
    const get = async (path: string): Promise<unknown> => {
      asked.push(path);
      if (path.startsWith("/history/deleted")) return { notes: [] };
      const ver = /^\/records\/([^/?]+)\/versions/.exec(path);
      if (ver) { const r = recs.find((x) => x.id === ver[1])!; return { versions: [{ version_ix: 0, op: "update", path: r.path, superseded_at: r.updatedAt, via: r.id === "P" ? "key:mine" : "key:claude", actor: "u1" }] }; }
      const q = new URLSearchParams(path.slice(path.indexOf("?") + 1));
      const off = Number(q.get("offset") ?? 0), lim = Number(q.get("limit"));
      return { records: recs.slice(off, off + lim) };
    };
    return { get, asked };
  }
  const read = (h: ReturnType<typeof burstHub>, offset: number) => readChanges({ get: h.get, door: "records", since: "2026-12-07T00:00:00.000Z", offset, charge: () => {}, self: (via) => via === "key:mine", own: () => null });
  const day = (at: string) => at.slice(0, 10);
  /** Changes opened, then read on by itself while the AI's run may go on: what its Put back says after each read. */
  async function shown(n: number) {
    const h = burstHub(n);
    let page = await read(h, 0), all = page.changes, offset = 0;
    const said: string[] = [];
    const say = () => {
      const runs = runsOf(all, day), run = runs[0], open = openRuns(runs, page.more, page.until, day);
      said.push(runWords(planOf(run.changes as Change[], all, []).plan.length, run.changes[0].key, open.has(run), false).text);
      return open.has(run);
    };
    for (let pages = 0; say() && pages < 4; pages++) {
      offset += 20;
      page = await read(h, offset);
      all = [...all, ...page.changes];
    }
    return { said, asked: h.asked.filter((p) => p.startsWith("/records?")).length };
  }
  it("26 changes (Pass 2's Duet run): page one says \"these 20\", the next page makes it \"Put all 26 back\"", async () => {
    // the page asks 21 records (one past it: is there more)
    const h = burstHub(26);
    const p1 = await read(h, 0);
    expect(h.asked[0]).toMatch(/limit=21/);
    expect(p1.more).toBe(true);
    // the next unread record was changed last at the 21st change's time
    expect(p1.until).toBe(new Date(T - 20_000).toISOString());
    expect((await shown(26)).said).toEqual(["Put back these 20", "Put all 26 back"]);
  });
  it("45 changes over three pages: whole after two more reads, \"Put all 45 back\"", async () => {
    const r = await shown(45);
    expect(r.said).toEqual(["Put back these 20", "Put back these 40", "Put all 45 back"]);
    expect(r.asked).toBe(3);
  });
  it("a burst past what it reads by itself (120 changes, five pages): it stops there and never says \"all\"", async () => {
    const r = await shown(120);
    expect(r.asked).toBe(5);
    expect(r.said.at(-1)).toBe("Put back these 100");
    expect(r.said.some((x) => /\ball\b/.test(x))).toBe(false);
  });
  it("a burst that fits a page is whole at once: \"Put all 12 back\", no more reads", async () => {
    const r = await shown(12);
    expect(r.said).toEqual(["Put all 12 back"]);
    expect(r.asked).toBe(1);
  });
});

// Read again while an AI writes (every eight seconds at most): the first page again, over the pages read before. A run
// read whole stays whole; it isn't "these N" again because the first page alone has more past it.
describe("the first page read again over pages read before", () => {
  const before = { more: false, until: null, changes: [{ at: "2026-12-14T09:59:59.000Z" }, { at: "2026-12-14T08:00:00.000Z" }] };
  it("all was read: still all, though the first page alone has more", () => {
    expect(merged(before, { more: true, until: "2026-12-14T09:59:39.000Z" })).toEqual({ more: false, until: null, gap: false });
  });
  it("more was left: the older of what was left stays (the deeper page's)", () => {
    expect(merged({ ...before, more: true, until: "2026-12-14T07:00:00.000Z" }, { more: true, until: "2026-12-14T09:59:39.000Z" })).toEqual({ more: true, until: "2026-12-14T07:00:00.000Z", gap: false });
  });
  it("more was written since than a page holds: there is a gap, read as more, and paging starts from the top again", () => {
    expect(merged(before, { more: true, until: "2026-12-14T10:30:00.000Z" })).toEqual({ more: true, until: "2026-12-14T10:30:00.000Z", gap: true });
  });
});
