// Vault's Changes and History tell two writers shown alike apart (applets/vault/helpers.tsx `numberedWho`, a pure helper): by
// which writer it was, never by the name, over everything the screen shows.
import { readFileSync } from "node:fs";
import { transform } from "sucrase";
import { describe, expect, it } from "vitest";

const src = readFileSync(`${process.cwd()}/applets/vault/helpers.tsx`, "utf8");
const start = src.indexOf("// ── pure helpers (tested in src/applet/vaultNotes.test.ts) ──");
const end = src.indexOf("// ── end pure helpers ──");
if (start < 0 || end <= start) throw new Error("could not locate the pure helpers block in applets/vault/helpers.tsx");
const code = transform(src.slice(start, end).replace(/^export /gm, ""), { transforms: ["typescript"] }).code;
type Item = { from?: string; at: string; who: string; key?: string };
const { numberedWho } = new Function(`${code}; return { numberedWho };`)() as { numberedWho(items: readonly Item[]): Item[] };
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
