// Pages written by other editors on the same vault: Prism keeps a callout in Markdown as one HTML line
// (`<div data-emoji="💡" data-type="callout"><p>…</p></div>`), beside wikilinks, tables and tasks. A note is drawn by one of
// two renderers (MarkdownView, or rich-notes-kit when it has tasks, a chartable table…), so each case runs in both.
// Note HTML never becomes HTML here: the callout's few tags are read into plain nodes, all else is shown as text.
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Note } from "./parts-note";

afterEach(cleanup);

const CALLOUT = `<div data-emoji="💡" data-type="callout"><p>Water <strong>early</strong>.</p></div>`;
const box = (inner: string, attrs = `data-emoji="💡" data-type="callout"`) => `<div ${attrs}>${inner}</div>`;
/** A task makes the note a rich one (needsRich), drawn by the kit. */
const VIEWS = [["MarkdownView", "", ".prose-note"], ["rich-notes-kit", "\n\n- [ ] Dig the bed", ".rich-note"]] as const;

describe.each(VIEWS)("a page from another editor, drawn by %s", (_name, more, root) => {
  const draw = (body: string, onLink = vi.fn()) => {
    const { container } = render(<Note body={`# Spring garden\n\nLead.\n\n${body}${more}`} path="Garden/Spring garden" onLink={onLink} />);
    expect(container.querySelector(root)).not.toBeNull();
    return { container, onLink };
  };
  const callout = (body: string) => { const { container, onLink } = draw(body); return { container, onLink, el: container.querySelector<HTMLElement>("aside.sr-callout") }; };
  /** Every link drawn, by its words, and where a tap on it goes. */
  const taps = (body: string) => {
    const { container, onLink } = draw(body);
    return [...container.querySelectorAll("a[href], .rn-wikilink")].map((a) => { onLink.mockClear(); fireEvent.click(a); return [a.textContent, onLink.mock.calls[0]?.[0]]; });
  };

  it("a wikilink and a link on one line are two links, each to its own place", () => {
    const url = "https://example.org/seeds";
    // (with no alias MarkdownView says the note's name, the kit its path)
    const tools = root === ".prose-note" ? "Tools" : "Garden/Tools";
    expect(taps(`See [[Garden/Tools]] and [the seed list](${url}).`)).toEqual([[tools, "Garden/Tools"], ["the seed list", url]]);
    expect(taps(`See [the seed list](${url}) and [[Garden/Tools]].`)).toEqual([["the seed list", url], [tools, "Garden/Tools"]]);
    expect(taps("[[Beans]] and [[Peas]]")).toEqual([["Beans", "Beans"], ["Peas", "Peas"]]);
    expect(taps(`[[Peas|The peas]][the seed list](${url})`)).toEqual([["The peas", "Peas"], ["the seed list", url]]);
  });
  it("brackets in a code span stay as written, and swallow nothing after them", () => {
    const { container } = draw("`[[Peas]] [a](https://example.org/a)` then [[Beans]]");
    expect(container.querySelector("p code")?.textContent).toBe("[[Peas]] [a](https://example.org/a)");
    expect([...container.querySelectorAll("a[href], .rn-wikilink")].map((a) => a.textContent)).toEqual(["Beans"]);
  });

  it("draws the callout: its emoji, its words and their marks, no tag shown, its source line kept", () => {
    const { container, el } = callout(CALLOUT);
    expect(el?.querySelector(".sr-callout-mark")?.textContent).toBe("💡");
    expect(el?.querySelector(".sr-callout-body")?.textContent?.trim()).toBe("Water early.");
    expect(el?.querySelector("strong")?.textContent).toBe("early");
    expect(el?.getAttribute("data-line")).toBe("5");
    expect(container.textContent).not.toContain("<");
  });
  it("draws its paragraphs, lists, code, entities, breaks and links; a wikilink in it is a link", () => {
    const body = box(`<p>Salt &amp; <em>water</em>, see [[Peas]]<br>and <a target="_blank" rel="noopener" href="https://example.org/a?b=1&amp;c=2">this</a></p><ul><li><p>one <code>[[x]] &lt;b&gt;</code></p></li><li><p>two</p></li></ul>`);
    const { el } = callout(body);
    expect(el!.querySelector("p")!.textContent?.replace("\n", "")).toBe("Salt & water, see Peasand this");
    expect(el!.querySelectorAll("p br")).toHaveLength(1);
    expect([...el!.querySelectorAll("ul > li")].map((li) => li.textContent?.trim())).toEqual(["one [[x]] <b>", "two"]);
    expect(taps(body)).toEqual([["Peas", "Peas"], ["this", "https://example.org/a?b=1&c=2"]]);
  });
  it("attributes in any order and quoting; an emoji missing, or not one, is the usual bulb", () => {
    expect(callout(box("<p>a</p>", `data-type='callout' data-block-color="red_background" data-emoji='⚠️'`)).el?.querySelector(".sr-callout-mark")?.textContent).toBe("⚠️");
    for (const attrs of [`data-type="callout"`, `data-type="callout" data-emoji="[[Peas]]"`, `data-type="callout" data-emoji="&lt;img src=x&gt;"`]) {
      cleanup();
      expect(callout(box("<p>a</p>", attrs)).el?.querySelector(".sr-callout-mark")?.textContent).toBe("💡");
    }
  });
  it("words with no paragraph round them keep the space between their marks", () => {
    expect(callout(box("<strong>Water</strong> <em>early</em>")).el?.querySelector(".sr-callout-body")?.textContent?.trim()).toBe("Water early");
  });
  it("a numbered list keeps the number it starts at", () => {
    expect(callout(box(`<ol start="3"><li><p>c</p></li></ol>`)).el?.querySelector("ol")?.getAttribute("start")).toBe("3");
  });
  it("a keycap is an emoji; entities read as in the prose; an attribute's value is never read as another attribute", () => {
    expect(callout(box("<p>a</p>", `data-type="callout" data-emoji="1️⃣"`)).el?.querySelector(".sr-callout-mark")?.textContent).toBe("1️⃣");
    cleanup();
    expect(callout(box(String.raw`<p>it&#x27;s &mdash; a\\b \* <code>npm ci<br>npm test</code></p>`)).el?.querySelector("p")?.textContent).toMatch(/^it's — a\\\\b \\\* npm ci\s*npm test$/);
    cleanup();
    expect(taps(box(`<p><a title="x href='https://bad.example/'" href="https://good.example/">t</a></p>`))).toEqual([["t", "https://good.example/"]]);
  });
  it("a wikilink inside a link is the link's words: one tap, one place", () => {
    const url = "https://example.org/";
    for (const body of [box(`<p>See <a href="${url}">[[Garden/Peas|the peas]] [[Peas]]</a></p>`), box(`<p><a href="${url}"><strong>[[Peas]]</strong></a></p>`), `Go [to [[Peas]]](${url}) now`]) {
      const { container, onLink } = draw(body);
      const a = container.querySelector(`a[href="${url}"]`)!;
      expect(a.textContent).toContain("Peas");
      expect(container.querySelectorAll("a a, a [role=link], .rn-wikilink")).toHaveLength(0);
      // (a tap on the words, where the wikilink would be)
      let deepest: Element = a; while (deepest.lastElementChild) deepest = deepest.lastElementChild;
      fireEvent.click(deepest);
      expect(onLink.mock.calls).toEqual([[url]]);
      cleanup();
    }
  });
  it("a line break in code stays one, and a space that holds words together stays", () => {
    const { el } = callout(box("<p>10\u00a0kg <code>npm ci<br>npm [[test]]</code></p>"));
    expect(el!.querySelectorAll("code br")).toHaveLength(1);
    expect(el!.querySelector("code")!.textContent).toBe("npm cinpm [[test]]");
    expect(el!.querySelector("p")!.textContent).toContain("10\u00a0kg");
  });
  it("a link inside a link is no page an editor writes: text, whole", () => {
    const html = box(`<p><a href="https://example.org/a">x <a href="https://example.org/b">y</a></a></p>`);
    const { container, el } = callout(html);
    expect(el).toBeNull();
    expect(container.textContent).toContain(html);
  });
  it("two callouts on lines that touch are two callouts", () => {
    const { container } = draw(`${CALLOUT}\n${box("<p>Second</p>")}`);
    expect([...container.querySelectorAll(".sr-callout-body")].map((e) => e.textContent?.trim())).toEqual(["Water early.", "Second"]);
    expect([...container.querySelectorAll(".sr-callout")].map((e) => e.getAttribute("data-line"))).toEqual(["5", "6"]);
  });

  it.each([
    ["an image with a handler", `<p>hi <img src=x onerror=alert(1)></p>`],
    ["a quoted image handler", `<p>hi <img src="x" onerror="alert(1)"></p>`],
    ["a script", `<p>hi</p><script>alert(1)</script>`],
    ["an svg", `<p>hi <svg onload="alert(1)"><a href="javascript:alert(1)">x</a></svg></p>`],
    ["a frame", `<p>hi <iframe srcdoc="<script>alert(1)</script>"></iframe></p>`],
    ["a style and a form", `<p>hi</p><style>*{display:none}</style><form action="https://evil.example"><input name="p"></form>`],
    ["handlers on tags it draws", `<p onclick="alert(1)" style="position:fixed" id="x" class="y">hi <strong onmouseover="alert(1)">x</strong></p>`],
    ["a tag split to hide it", `<p>hi <scr<script>ipt>alert(1)</script></p>`],
    ["a tag written in entities", `<p>hi &lt;img src=x onerror=alert(1)&gt;</p>`],
    ["markup in the link's address", `<p>hi <a href="https://example.org/&quot;onmouseover=&quot;alert(1)">x</a></p>`],
  ])("never becomes HTML: %s", (_what, inner) => {
    const { container } = draw(box(inner));
    expect(container.querySelector("img, script, svg, iframe, style, form, input:not([type=checkbox])")).toBeNull();
    for (const e of container.querySelectorAll("*")) for (const a of e.attributes) {
      expect(a.name).not.toMatch(/^on/i);
      expect(["position:fixed", "y"]).not.toContain(a.value);
    }
    expect(container.querySelector("#x")).toBeNull();
    // nothing the person wrote is lost
    expect(container.textContent).toContain("hi");
  });
  it.each(["javascript:alert(1)", "JaVaScRiPt:alert(1)", " javascript:alert(1)", "java\tscript:alert(1)", "javascript&colon;alert(1)", "&#106;avascript:alert(1)", "data:text/html,<b>x</b>", "vbscript:x", "blob:https://example.org/x", "file:///etc/passwd"])("a link to %s keeps its words and goes nowhere", (href) => {
    const { container } = draw(box(`<p>hi <a href="${href}">words</a></p>`));
    expect(container.textContent).toContain("words");
    for (const a of container.querySelectorAll("a")) expect(["http:", "https:"]).toContain(new URL(a.getAttribute("href")!, "https://app.example/").protocol);
  });

  it.each([
    ["another div", `<div data-type="columns"><p>x</p></div>`],
    ["a div inside it", box(`<div data-type="columns"><p>x</p></div>`)],
    ["a tag left open", box("<p>x <strong>y</p>")],
    ["words after it", `${CALLOUT} and more`],
    ["no end", `<div data-type="callout"><p>x</p>`],
    ["nested past any real page", box("<em>".repeat(5000) + "x" + "</em>".repeat(5000))],
  ])("not a callout as Prism writes one stays text, whole: %s", (_what, html) => {
    const { container, el } = callout(html);
    expect(el).toBeNull();
    expect(container.textContent).toContain(html);
  });
});

it("a vault's short form in a callout stays as written, not as Markdown", async () => {
  const short = "garden:01ARZ3NDEKTSV4RRFFQ69G5FAV";
  (globalThis as unknown as { parachute?: unknown }).parachute = { app: { links: async (ls: string[]) => ls.map(() => "note") } };
  try {
    const { container } = render(<Note body={`<div data-type="callout">\n<p>See ${short}</p>\n</div>\n    \nAlso ${short}\n\n- <div data-type="callout"><p>See ${short}</p></div>\n- Then ${short}\n\n> <div data-type="callout"><p>See ${short}</p></div>\n>\n> Then ${short}`} />);
    // the shell has answered: the one in the prose is a link by now
    await waitFor(() => expect(container.querySelector("p > a")?.textContent).toBe(short));
    expect([...container.querySelectorAll(".sr-callout-body")].map((e) => e.textContent?.trim())).toEqual([`See ${short}`, `See ${short}`, `See ${short}`]);
    expect([...container.querySelectorAll("li > a, blockquote > p > a")].map((a) => a.textContent)).toEqual([short, short]);
  } finally { delete (globalThis as unknown as { parachute?: unknown }).parachute; }
});

it.each([["&amp;", 1], ["&#38;", 2], ["&#x26;", 3], ["&", 4]] as const)("a note that isn't there, named with %s, is asked for by its name and drawn as missing, in a callout and in the prose", async (amp, n) => {
  const asked: string[] = [];
  (globalThis as unknown as { parachute?: unknown }).parachute = { app: { links: async (ls: string[]) => { asked.push(...ls); return ls.map(() => null); } } };
  const name = `Salt & Pepper ${n}`; // (each its own: an answer is kept for a minute)
  const wiki = `[[Salt ${amp} Pepper ${n}]]`;
  try {
    const { container } = render(<Note body={`${wiki}\n\n${box(`<p>${wiki}</p>`)}`} />);
    await waitFor(() => expect([...container.querySelectorAll(".wikilink-unresolved")].map((e) => e.textContent)).toEqual([name, name]));
    expect(asked).toEqual([`[[${name}]]`]);
  } finally { delete (globalThis as unknown as { parachute?: unknown }).parachute; }
});

it("a wikilink in a link the rich view doesn't follow still opens its note", () => {
  const onLink = vi.fn();
  const { container } = render(<Note body={"# A\n\nLead.\n\n[see [[Peas]]](http://example.org/)\n\n- [ ] Dig"} onLink={onLink} />);
  fireEvent.click(container.querySelector(".rn-link-off .rn-wikilink")!);
  expect(onLink.mock.calls).toEqual([["Peas"]]);
});

describe("what a note's text asks the shell about is what it draws", () => {
  const withShell = async (answer: "note" | null, f: (asked: string[]) => Promise<void>) => {
    const asked: string[] = [];
    (globalThis as unknown as { parachute?: unknown }).parachute = { app: { links: async (ls: string[]) => { asked.push(...ls); return ls.map(() => answer); } } };
    try { await f(asked); } finally { delete (globalThis as unknown as { parachute?: unknown }).parachute; }
  };
  it.each([
    ["on an indented line of a callout", `<div data-type="callout">\n    <p>See [[None 1]]</p>\n</div>`, "None 1"],
    ["between backticks in a callout, which are only words there", box("<p>`[[None 2]]`</p>"), "None 2"],
    ["with an escaped mark, in the prose", "[[None\\_3]]", "None_3"],
  ])("a missing note named %s is drawn as missing", (_what, body, name) => withShell(null, async (asked) => {
    const { container } = render(<Note body={body} />);
    await waitFor(() => expect(container.querySelector(".wikilink-unresolved")?.textContent).toBe(name));
    expect(asked).toEqual([`[[${name}]]`]);
  }));

  const C = `<div data-type="callout"><p>x</p></div>`;
  it.each([
    ["the item after a callout in an item's second paragraph", `- Intro\n\n  ${C}\n- Then REF`],
    ["the outer item's words after a callout in a nested one", `- Intro\n  - ${C}\n\n  Then REF`],
    ["an outer item right after a nested one's callout", `1. Intro\n   - ${C}\n2. Then REF`],
    ["the prose right after a list that ends in a callout", `- ${C}\nThen REF`],
  ])("a note reference is a link in %s", (_what, body) => withShell("note", async () => {
    const ref = "garden:01ARZ3NDEKTSV4RRFFQ69G5FAV";
    const { container } = render(<Note body={`Lead ${ref}\n\n${body.replace("REF", ref)}`} />);
    await waitFor(() => expect(container.querySelector("p > a")).not.toBeNull());
    expect([...container.querySelectorAll("a[href]")].map((a) => a.textContent)).toEqual([ref, ref]);
  }));
  it("a list line inside a callout is still the callout's", () => withShell("note", async () => {
    const ref = "garden:01ARZ3NDEKTSV4RRFFQ69G5FAV";
    const { container } = render(<Note body={`Lead ${ref}\n\n<div data-type="callout"><p>a\n- ${ref}</p></div>`} />);
    await waitFor(() => expect(container.querySelector("p > a")).not.toBeNull());
    expect(container.querySelector(".sr-callout-body")!.textContent).toContain(`- ${ref}`);
  }));
});
