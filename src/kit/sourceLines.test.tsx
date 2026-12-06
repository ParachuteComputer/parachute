// A rendered note says which source line each block starts on (`data-line`), so Vault can keep the reading place across
// Edit and Done (T-593). Plain markdown: surface-render's rehypeSourceLines; a rich note: rich-notes-kit's own marks.
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MarkdownView } from "@openparachute/surface-render/markdown";
import { Note } from "./parts-note";

afterEach(cleanup);
const lines = (root: Element, sel: string) => [...root.querySelectorAll(sel)].map((e) => e.getAttribute("data-line"));

describe("a rendered note marks each block with its source line", () => {
  it("plain markdown: paragraphs, lists and their items, quotes, code, tables and their rows", () => {
    const body = ["First paragraph.", "", "- beans", "- squash", "", "> A quote.", "", "```", "code here", "```", "", "| a | b |", "| - | - |", "| 1 | 2 |", "", "Last."].join("\n");
    const { container } = render(<MarkdownView content={body} />);
    expect(container.querySelector(".prose-note")).not.toBeNull();
    expect(lines(container, ".prose-note > p")).toEqual(["1", "16"]);
    expect(lines(container, "ul")).toEqual(["3"]);
    expect(lines(container, "li")).toEqual(["3", "4"]);
    expect(lines(container, "blockquote")).toEqual(["6"]);
    expect(lines(container, "pre")).toEqual(["8"]);
    expect(lines(container, "table")).toEqual(["12"]);
    expect(lines(container, "tbody tr")).toEqual(["14"]);
    // (a paragraph inside a quote is the quote's: only the blocks at the top, and items and rows, are marked)
    expect(container.querySelector("blockquote p")?.hasAttribute("data-line")).toBe(false);
  });
  it("the kit's Note, plain and rich alike", () => {
    const plain = render(<Note body={"# Garden\n\nBeans first.\n\n- squash"} path="Notes/Garden" />).container;
    expect(plain.querySelector(".prose-note")).not.toBeNull();
    expect(lines(plain, "h1, p, li")).toEqual(["1", "3", "5"]);
    cleanup();
    const rich = render(<Note body={"# Garden plan\n\nFirst paragraph.\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n## Later"} path="Notes/Garden plan" />).container;
    expect(rich.querySelector(".rich-note")).not.toBeNull();
    expect(lines(rich, "h1, h2")).toEqual(["1", "9"]);
  });
});
