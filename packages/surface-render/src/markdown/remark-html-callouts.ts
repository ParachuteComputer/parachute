import type { ElementContent } from "hast";
import type { Html, Root, RootContent } from "mdast";
import type { Plugin } from "unified";
import { type CalloutNode, htmlCallouts } from "../rich/kit/callout.js";

type Out = RootContent & { data?: unknown };
/** An mdast node drawn as the element named: its children go through the later plugins (wikilinks) as any words do. */
const as = (hName: string, children: Out[], props: { className?: string; start?: number } = {}) =>
  ({ type: "emphasis", children, data: { hName, hProperties: props } }) as unknown as Out;

function drawn(n: CalloutNode): Out {
  if (typeof n === "string") return { type: "text", value: n };
  if (n.tag === "br") return { type: "break" };
  // (inline code, so no later plugin reads its words; its line breaks kept)
  if (n.tag === "code") return { type: "inlineCode", value: words(n), data: { hChildren: lines(n) } } as Out;
  const children = n.children.map(drawn);
  // MarkdownView's own link rule (isSafeHref) decides on the href, as on any link's
  if (n.tag === "a") return { type: "link", url: n.href ?? "", children } as unknown as Out;
  return as(n.tag === "s" ? "del" : n.tag, children, n.start == null ? {} : { start: n.start });
}
const lines = (n: CalloutNode): ElementContent[] =>
  typeof n === "string" ? [{ type: "text", value: n }] : n.tag === "br" ? [{ type: "element", tagName: "br", properties: {}, children: [] }] : n.children.flatMap(lines);
const words = (n: CalloutNode): string => (typeof n === "string" ? n : n.tag === "br" ? "\n" : n.children.map(words).join(""));

/**
 * Draws a callout kept as HTML (`<div data-emoji="💡" data-type="callout">…</div>`, as Prism writes it) from plain nodes;
 * every other HTML block stays the text it was. rich-notes-kit draws the same callout, read by the same parser.
 */
export const remarkHtmlCallouts: Plugin<[], Root> = () => (tree) => {
  const visit = (parent: { children: RootContent[] }) => {
    parent.children = parent.children.flatMap((node): RootContent[] => {
      if (node.type === "html") {
        return htmlCallouts((node as Html).value)?.map((c) => {
          const box = as("aside", [as("span", [{ type: "text", value: c.emoji }], { className: "sr-callout-mark" }), as("div", c.children.map(drawn), { className: "sr-callout-body" })], { className: "sr-callout" });
          const p = node.position;
          if (p) box.position = { ...p, start: { ...p.start, line: p.start.line + c.line } };
          return box;
        }) ?? [node];
      }
      if ("children" in node) visit(node as { children: RootContent[] });
      return [node];
    });
  };
  visit(tree);
};
