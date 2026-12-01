// A link in a note's title line or preview reads as its note's name, not its folders (T-476 demo snag 2).
import { describe, expect, it } from "vitest";
import { firstWords, linkName } from "./notes";

describe("link names", () => {
  it.each([["Notion/Wren's notes/People/Dee Alvarado", "Dee Alvarado"], ["Notes/X#A/B", "X#A/B"], ["Creek Sensors", "Creek Sensors"], ["Note#Heading", "Note#Heading"]])("%s", (t, want) => expect(linkName(t)).toBe(want));
  it("a title line from a note that starts with a link", () => expect(firstWords("[[Notion/Wren's notes/People/Dee Alvarado]] called about the permit.")).toBe("Dee Alvarado called about the permit"));
});
