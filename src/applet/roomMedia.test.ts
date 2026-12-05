// Rooms draws a message's attachments with their players and drops the markdown line that links each one (T-578), and
// draws markdown links, including CommonMark's angle-bracketed form `[label](<url>)` that Buzz writes. Rooms is an
// applet (applets/room.tsx, outside the app's build), so both functions are taken from the file as shipped.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { transform } from "sucrase";

const src = readFileSync(join(__dirname, "../../applets/room.tsx"), "utf8");
const slice = (start: string, end: string) => { const from = src.indexOf(start); return src.slice(from, src.indexOf(end, from) + end.length); };

const mediaJs = transform(slice("export const withoutFences", "\n").replace(/export const/g, "const") + slice("export const withoutMedia", "\n").replace("export const", "const"), { transforms: ["typescript"] }).code;
const { withoutFences, withoutMedia } = new Function(`${mediaJs}; return { withoutFences, withoutMedia };`)() as { withoutFences: (s: string) => string; withoutMedia: (s: string) => string };
/** The text a message shows, as Message works it out (and hands to Edit). */
const shown = (text: string) => withoutMedia(withoutFences(text)).trim();

// inline() with stand-ins for React and the kit: an element is { type, props }, a kit Link is type "Link".
type El = { type: string; props: { to?: string; children: any[] } };
const inlineJs = transform(slice("const SAFE =", "\n  return out;\n}\n"), { transforms: ["typescript", "jsx"], jsxRuntime: "classic", production: true }).code;
const React = { createElement: (type: any, props: any, ...children: any[]) => ({ type, props: { ...props, children } }) };
const link = { find: () => [], parse: () => null };
const inline = new Function("React", "Link", "Linked", "link", `${inlineJs}; return inline;`)(React, "Link", "Linked", link) as (s: string, key: string, names: string[]) => (string | El)[];
const links = (s: string) => inline(s, "k", []).filter((x): x is El => typeof x === "object" && x.type === "Link").map((x) => x.props.to);
const text = (s: string) => inline(s, "k", []).map((x) => (typeof x === "string" ? x : `<${x.type}>`)).join("");

const hex = "651814a25a8922d3f999996a24f63c39887e41284498467042fdcd49e4e53be2";
const url = (ext: string, h = hex) => `https://buzz.unforced.org/media/${h}.${ext}`;

describe("an attachment's markdown line", () => {
  test("Buzz's angle-bracketed line goes, leaving nothing to draw", () => {
    expect(shown(`![voxcpm2-fixed-after-mixed.mp4](<${url("mp4")}>)`)).toBe("");
  });
  test("goes in every form: image or link, bare or angle-bracketed, with or without a name", () => {
    for (const line of [`![name.mp4](${url("mp4")})`, `![name.mp4](<${url("mp4")}>)`, `[name.pdf](${url("pdf")})`, `[name.pdf](<${url("pdf")}>)`, `![](<${url("png")}>)`, `![](${url("png")})`])
      expect(shown(line), line).toBe("");
  });
  test("the caption around it stays; several go; CRLF lines too", () => {
    expect(shown(`Here's the take:\n![a.mp4](<${url("mp4")}>)\n[b.pdf](${url("pdf")})\nand the notes.`)).toBe("Here's the take:\nand the notes.");
    expect(shown(`Caption\r\n![a.mp4](<${url("mp4")}>)\r\n![b.mp4](${url("mp4")})\r\nAfter`)).toBe("Caption\r\nAfter");
    expect(shown(`Caption\r\n![a.mp4](<${url("mp4")}>)\r\n`)).toBe("Caption");
  });
  test("a link that isn't to an attachment stays", () => {
    for (const line of [`![pic](<https://example.com/a.png>)`, `![pic](https://example.com/a.png)`, `![a](<${url("mp4", hex.slice(1))}>)`, `![a](${url("mp4", hex + "0")})`, `see ![a](<${url("mp4")}>)`, `![a\nb](<${url("mp4")}>)`])
      expect(shown(line), line).toBe(line);
  });
  test("mismatched angle brackets aren't read as an angle-bracketed address", () => {
    for (const line of [`![a](<${url("mp4")})`, `![a](${url("mp4")}>)`]) expect(shown(line), line).toBe(line);
  });
  test("Edit is given the text without the attachment lines", () => {
    expect(src).toContain("const body = withoutMedia(withoutFences(text)).trim();");
    expect(src).toContain("setEditing(body)");
  });
});

describe("a markdown link in a message", () => {
  test("bare and angle-bracketed destinations are both links", () => {
    expect(links("[label](https://example.com)")).toEqual(["https://example.com"]);
    expect(links("[label](<https://example.com>)")).toEqual(["https://example.com"]);
    expect(text("see [label](<https://example.com>) now")).toBe("see <Link> now");
  });
  test("parentheses inside angle brackets belong to the address", () => {
    expect(links("[wiki](<https://en.wikipedia.org/wiki/Foo_(bar)>)")).toEqual(["https://en.wikipedia.org/wiki/Foo_(bar)"]);
    expect(text("[wiki](<https://en.wikipedia.org/wiki/Foo_(bar)>).")).toBe("<Link>.");
  });
  test("mailto in angle brackets", () => {
    expect(links("[mail](<mailto:test@example.com>)")).toEqual(["mailto:test@example.com"]);
  });
  test("an unsafe scheme stays text in both forms", () => {
    expect(links("[x](javascript:alert(1))")).toEqual([]);
    expect(text("[x](javascript:alert(1))")).toBe("[x](javascript:alert(1))");
    expect(links("[x](<javascript:alert(1)>)")).toEqual([]);
    expect(text("[x](<javascript:alert(1)>)")).toBe("[x](<javascript:alert(1)>)");
  });
  test("a mismatched angle bracket stays text", () => {
    expect(links("[x](<https://example.com)")).toEqual([]);
    expect(text("[x](<https://example.com)")).toBe("[x](<https://example.com)");
  });
  test("autolinks and bare addresses still link", () => {
    expect(links("<https://example.com>")).toEqual(["https://example.com"]);
    expect(links("go to https://example.com.")).toEqual(["https://example.com"]);
    expect(text("go to https://example.com.")).toBe("go to <Link>.");
  });
});
