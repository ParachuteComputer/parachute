// The review card's change (T-721): the code diff's counts and the AI's change note, read as untrusted.
import { describe, expect, it } from "vitest";
import { CHANGE_NOTE_MAX, changeNoteOf, codeDiff, diffSummary } from "./diff";

describe("codeDiff", () => {
  it("counts added and removed lines, with unchanged lines folded away from the change", () => {
    const before = Array.from({ length: 20 }, (_, i) => `line ${i}`).join("\n");
    const after = before.replace("line 10", "line ten").replace("line 15\n", "") + "\nline 20";
    const d = codeDiff(before, after)!;
    expect(d.added).toBe(2);
    expect(d.removed).toBe(2);
    expect(diffSummary(d)).toBe("+2 / -2 lines");
    expect(d.lines.find((l) => l.kind === "del")?.text).toBe("line 10");
    // three lines of context around each change, the rest folded
    expect(d.lines[0]).toEqual({ kind: "gap", text: "7 lines unchanged" });
    expect(d.lines.filter((l) => l.kind === "same").map((l) => l.text)).toContain("line 7");
    expect(d.lines.filter((l) => l.kind === "same").map((l) => l.text)).not.toContain("line 6");
  });
  it("reads Windows line ends as the same lines", () => {
    expect(codeDiff("a\r\nb\r\n", "a\nb\n")).toMatchObject({ added: 0, removed: 0 });
  });
  it("says one line in the singular", () => {
    expect(diffSummary({ added: 1, removed: 0 })).toBe("+1 / -0 line");
  });
});

describe("changeNoteOf", () => {
  it("reads the top-level field, and the older place inside the applet's fields", () => {
    expect(changeNoteOf({ change_note: "  Fixed the save button.  " })).toBe("Fixed the save button.");
    expect(changeNoteOf({ applet: { change_note: "Older place." } })).toBe("Older place.");
    expect(changeNoteOf({ change_note: "Top wins.", applet: { change_note: "no" } })).toBe("Top wins.");
  });
  it("is null for none, a blank one, or one that isn't words", () => {
    expect(changeNoteOf(undefined)).toBeNull();
    expect(changeNoteOf({})).toBeNull();
    expect(changeNoteOf({ change_note: "   \n " })).toBeNull();
    expect(changeNoteOf({ change_note: 42 })).toBeNull();
    expect(changeNoteOf({ change_note: { text: "x" } })).toBeNull();
  });
  it("takes out control and direction characters, and joins its lines", () => {
    expect(changeNoteOf({ change_note: "Fixed\n\nthe\tlist‮ evil\u0007" })).toBe("Fixed the list evil");
  });
  it("is cut at its length", () => {
    const n = changeNoteOf({ change_note: "x".repeat(CHANGE_NOTE_MAX + 50) })!;
    expect([...n].length).toBe(CHANGE_NOTE_MAX);
    expect(n.endsWith("…")).toBe(true);
  });
});
