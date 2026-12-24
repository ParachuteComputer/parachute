// A link in a note's title line or preview reads as its note's name, not its folders (T-476 demo snag 2).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { firstWords, linkName, titleOf } from "./notes";

describe("link names", () => {
  it.each([["Notion/Wren's notes/People/Dee Alvarado", "Dee Alvarado"], ["Notes/X#A/B", "X#A/B"], ["Creek Sensors", "Creek Sensors"], ["Note#Heading", "Note#Heading"]])("%s", (t, want) => expect(linkName(t)).toBe(want));
  it("a title line from a note that starts with a link", () => expect(firstWords("[[Notion/Wren's notes/People/Dee Alvarado]] called about the permit.")).toBe("Dee Alvarado called about the permit"));
});

describe("a callout in a title (the editor writes it as HTML)", () => {
  const callout = `<div data-emoji="💡" data-type="callout"><p>Water <strong>early</strong>.</p></div>`;
  it("reads as its emoji and words", () => {
    expect(firstWords(callout)).toBe("💡 Water early");
    expect(firstWords(`<div data-type="callout" data-emoji="💡">\n<p>Water <em>early</em>.</p>\n</div>\n\nMore.`)).toBe("💡 Water early");
    expect(titleOf({ id: "01HZZZZZZZZZZZZZZZZZZZZZZZ", content: callout, types: ["note"] })).toBe("Note: 💡 Water early");
  });
  it("leaves alone what only looks like a tag, code, and any other HTML", () => {
    expect(firstWords("Say 1 < 2 and 3 > 2")).toBe("Say 1 < 2 and 3 > 2");
    expect(firstWords("if a <b then c")).toBe("if a <b then c");
    expect(firstWords("Use <div data-foo and more text\nnext")).toBe("Use <div data-foo and more text");
    expect(firstWords("<script>alert(1)</script>")).toBe("<script>alert(1)</script>");
    expect(firstWords("Use <strong>bold</strong> here")).toBe("Use <strong>bold</strong> here");
    expect(firstWords(`Write \`<div data-type="callout">\` first`)).toBe(`Write <div data-type="callout"> first`);
  });
  it("Vault's list has the same reading of one (an applet can't import app code)", () => {
    const of = (file: string) => /const CALLOUTS = [\s\S]*?\n}\n/.exec(readFileSync(`${process.cwd()}/${file}`, "utf8"))?.[0];
    expect(of("src/vault/notes.ts")).toBeTruthy();
    expect(of("applets/vault/helpers.tsx")).toBe(of("src/vault/notes.ts"));
  });
});
