import { describe, expect, it } from "vitest";
import { diffLines } from "./diff";

describe("diffLines (LCS line diff for Conflict Compare)", () => {
  it("returns unchanged lines when both texts match", () => {
    expect(diffLines("one\ntwo", "one\ntwo")).toEqual([
      { kind: "same", text: "one" },
      { kind: "same", text: "two" },
    ]);
    expect(diffLines("", "")).toEqual([]);
  });

  it("highlights additions, deletions, and unchanged context", () => {
    const out = diffLines("alpha\nbeta\ngamma", "alpha\nbeta edited\ngamma\ndelta");
    expect(out).toEqual([
      { kind: "same", text: "alpha" },
      { kind: "del", text: "beta" },
      { kind: "ins", text: "beta edited" },
      { kind: "same", text: "gamma" },
      { kind: "ins", text: "delta" },
    ]);
  });

  it("handles empty to non-empty and non-empty to empty", () => {
    expect(diffLines("", "hello\nworld")).toEqual([
      { kind: "ins", text: "hello" },
      { kind: "ins", text: "world" },
    ]);
    expect(diffLines("hello", "")).toEqual([{ kind: "del", text: "hello" }]);
  });

  it("folds long unchanged stretches into gap rows while keeping context lines", () => {
    const base = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`);
    const edited = [...base];
    edited[1] = "line 2 changed";
    edited[10] = "line 11 changed";
    const out = diffLines(base.join("\n"), edited.join("\n"), 1);
    expect(out?.some((l) => l.kind === "gap" && /lines unchanged/.test(l.text))).toBe(true);
    expect(out?.some((l) => l.kind === "del" && l.text === "line 2")).toBe(true);
    expect(out?.some((l) => l.kind === "ins" && l.text === "line 2 changed")).toBe(true);
    expect(out?.some((l) => l.kind === "ins" && l.text === "line 11 changed")).toBe(true);
  });

  it("returns null gracefully when the differing region exceeds the DP cell budget", () => {
    const a = Array.from({ length: 1500 }, (_, i) => `a-${i}`).join("\n");
    const b = Array.from({ length: 1500 }, (_, i) => `b-${i}`).join("\n");
    expect(diffLines(a, b)).toBeNull();
  });
});
