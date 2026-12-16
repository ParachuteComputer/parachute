// @vitest-environment jsdom
import React from "react";
import * as ReactDOM from "react-dom";
import * as ReactDOMClient from "react-dom/client";
import * as JSXRuntime from "react/jsx-runtime";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error jsdom ships no types; vitest's own environment uses it the same way
import { JSDOM } from "jsdom";
import { MarkdownView, isSafeHref } from "@openparachute/surface-render/markdown";
import { Markdown, Note } from "./parts-note";
import { modulePage, transpile, usesNote } from "../applet/code";
import { kitFor } from "../applet/kits/kitFor";

afterEach(() => {
  cleanup();
  delete (globalThis as unknown as { parachute?: unknown }).parachute;
});

const NESTED_LIST_MD = [
  "- Level 1 a",
  "  - Level 2 a",
  "    - Level 3 a",
  "    - Level 3 b",
  "  - Level 2 b",
  "- Level 1 b",
  "  1. Ordered 2 a",
  "     1. Ordered 3 a",
].join("\n");

const INDENTED_FENCE_MD = [
  "- Step one",
  "",
  "  ```bash",
  "  echo hi",
  "  ls -la",
  "  ```",
  "",
  "- Step two",
].join("\n");

describe("MarkdownView (surface-render)", () => {
  it("preserves 3-level nested unordered and ordered lists without flattening", () => {
    const { container } = render(<MarkdownView content={NESTED_LIST_MD} />);
    const topUl = container.querySelector(".prose-note > ul");
    expect(topUl).not.toBeNull();
    const level2Ul = topUl!.querySelector(":scope > li > ul");
    expect(level2Ul).not.toBeNull();
    const level3Ul = level2Ul!.querySelector(":scope > li > ul");
    expect(level3Ul).not.toBeNull();
    expect([...level3Ul!.querySelectorAll(":scope > li")].map((li) => li.textContent?.trim())).toEqual(["Level 3 a", "Level 3 b"]);

    const level2Ol = topUl!.querySelector(":scope > li > ol");
    expect(level2Ol).not.toBeNull();
    const level3Ol = level2Ol!.querySelector(":scope > li > ol");
    expect(level3Ol).not.toBeNull();
    expect(level3Ol!.textContent?.trim()).toBe("Ordered 3 a");
  });

  it("renders a fenced bash block indented inside a list item with language header and working Copy button", async () => {
    const onCopy = vi.fn(async () => true);
    const { container } = render(<MarkdownView content={INDENTED_FENCE_MD} onCopy={onCopy} />);

    const li = container.querySelector(".prose-note > ul > li");
    expect(li).not.toBeNull();
    const codeBlock = li!.querySelector(".sr-code-block");
    expect(codeBlock).not.toBeNull();
    expect(codeBlock!.querySelector(".sr-code-lang")?.textContent?.trim()).toBe("bash");

    const pre = codeBlock!.querySelector("pre");
    const code = pre?.querySelector("code.language-bash");
    expect(code).not.toBeNull();
    expect(code!.textContent?.trim()).toBe("echo hi\nls -la");

    const copyBtn = codeBlock!.querySelector<HTMLButtonElement>("button.sr-code-copy");
    expect(copyBtn).not.toBeNull();
    expect(copyBtn!.textContent).toBe("Copy");

    fireEvent.click(copyBtn!);
    await waitFor(() => expect(onCopy).toHaveBeenCalledWith("echo hi\nls -la", "bash"));
    await waitFor(() => expect(copyBtn!.textContent).toBe("Copied"));
  });

  it("renders top-level fenced code blocks with language badge or plain header, and leaves inline code alone", async () => {
    const onCopy = vi.fn(async () => true);
    const md = [
      "Inline `const a = 1;` stays inline.",
      "",
      "```ts",
      "export const x = 1;",
      "```",
      "",
      "```",
      "plain block",
      "```",
    ].join("\n");
    const { container } = render(<MarkdownView content={md} onCopy={onCopy} />);
    const blocks = container.querySelectorAll(".sr-code-block");
    expect(blocks).toHaveLength(2);
    expect(blocks[0].querySelector(".sr-code-lang")?.textContent?.trim()).toBe("ts");
    expect(blocks[1].querySelector(".sr-code-lang")).toBeNull();
    expect(container.querySelector("p > code")?.textContent).toBe("const a = 1;");
    // data-line remains on <pre> for rehypeSourceLines compatibility
    expect(blocks[0].querySelector("pre")?.getAttribute("data-line")).toBe("3");
  });

  it("supports GFM tables, task lists, blockquotes in lists, hr, strikethrough, and safe links", () => {
    const md = [
      "- [x] Done",
      "- [ ] Todo",
      "",
      "- Item",
      "",
      "  > Quoted inside list",
      "",
      "| Col A | Col B |",
      "| --- | --- |",
      "| 1 | 2 |",
      "",
      "---",
      "",
      "**bold** *italic* ~~gone~~ [web](https://example.com) [mail](mailto:hi@example.com)",
    ].join("\n");
    const { container } = render(<MarkdownView content={md} />);
    expect(container.querySelector("table thead th")?.textContent).toBe("Col A");
    expect(container.querySelector("table tbody td")?.textContent).toBe("1");
    expect(container.querySelectorAll('input[type="checkbox"]')).toHaveLength(2);
    expect(container.querySelector("li blockquote")?.textContent?.trim()).toBe("Quoted inside list");
    expect(container.querySelector("hr")).not.toBeNull();
    expect(container.querySelector("del")?.textContent).toBe("gone");
    expect(container.querySelector('a[href="https://example.com"]')).not.toBeNull();
    expect(container.querySelector('a[href="mailto:hi@example.com"]')).not.toBeNull();
  });

  it("applies compact density class and attribute when compact={true}", () => {
    const { container, rerender } = render(<MarkdownView content={"# Title\n\nBody"} />);
    expect(container.firstElementChild?.className).toBe("prose-note");
    expect(container.firstElementChild?.getAttribute("data-density")).toBe("document");

    rerender(<MarkdownView content={"# Title\n\nBody"} compact />);
    expect(container.firstElementChild?.classList.contains("prose-note")).toBe(true);
    expect(container.firstElementChild?.classList.contains("prose-compact")).toBe(true);
    expect(container.firstElementChild?.getAttribute("data-density")).toBe("compact");
  });

  it("neutralizes javascript:, data:, and vbscript: URLs as inert text and blocks raw HTML XSS", () => {
    expect(isSafeHref("https://example.com")).toBe(true);
    expect(isSafeHref("mailto:a@b.com")).toBe(true);
    expect(isSafeHref("/notes/1")).toBe(true);
    expect(isSafeHref("#heading")).toBe(true);
    expect(isSafeHref("javascript:alert(1)")).toBe(false);
    expect(isSafeHref("  JaVa\tScRiPt:alert(1)")).toBe(false);
    expect(isSafeHref("data:text/html,<script>alert(1)</script>")).toBe(false);
    expect(isSafeHref("vbscript:msgbox(1)")).toBe(false);
    // Even if someone passes dangerous protocols in allowProtocols, they stay blocked
    expect(isSafeHref("javascript:alert(1)", ["javascript"])).toBe(false);
    expect(isSafeHref("data:text/html,hi", ["data"])).toBe(false);
    expect(isSafeHref("uni:01KA3Z9V6B2W8XQJ4M7N5P0R1S", ["uni"])).toBe(true);

    const md = [
      "[bad1](javascript:alert(1))",
      "[bad2](data:text/html,<script>alert(1)</script>)",
      "[bad3](vbscript:msgbox(1))",
      "<script>window.__xss=1</script>",
      "<img src=x onerror=alert(1)>",
    ].join("\n\n");
    const { container } = render(<MarkdownView content={md} />);
    expect(container.querySelector("script, [onerror]")).toBeNull();
    expect(container.querySelectorAll("a")).toHaveLength(0);
    expect(container.querySelectorAll(".sr-unsafe-link").length).toBeGreaterThanOrEqual(3);
  });

  it("supports safe inlineTokens and renderToken only in prose, never inside inline or fenced code", () => {
    const clicked: string[] = [];
    const md = [
      "Ping @aaron about `code @notamention`.",
      "",
      "- Nested",
      "  - Ask @maya",
      "",
      "    ```bash",
      "    echo @also-not-a-mention",
      "    ```",
    ].join("\n");

    render(
      <MarkdownView
        content={md}
        inlineTokens={[{ kind: "mention", pattern: /(?<![\w])@([a-z0-9_-]{1,32})\b/gi }]}
        renderToken={(t) => (
          <button type="button" className="mention-chip" onClick={() => clicked.push(t.raw)}>
            {t.label}
          </button>
        )}
      />,
    );

    const chips = screen.getAllByRole("button", { name: /^@/ });
    expect(chips.map((c) => c.textContent)).toEqual(["@aaron", "@maya"]);
    fireEvent.click(chips[0]);
    expect(clicked).toEqual(["@aaron"]);
  });

  it("routes safe clicks through onLinkClick", () => {
    const clicks: string[] = [];
    render(
      <MarkdownView
        content="Visit [Parachute](https://parachute.computer)"
        onLinkClick={(href, e) => {
          e.preventDefault();
          clicks.push(href);
        }}
      />,
    );
    fireEvent.click(screen.getByRole("link", { name: "Parachute" }));
    expect(clicks).toEqual(["https://parachute.computer"]);
  });

  it("omits code header and Copy button when copyCode={false} and blocks unsafe token hrefs", () => {
    const md = "Check !bad and:\n\n```bash\necho hi\n```";
    const { container } = render(
      <MarkdownView
        content={md}
        copyCode={false}
        inlineTokens={[
          {
            kind: "evil",
            pattern: /!bad/g,
            resolve: () => ({ label: "evil", href: "javascript:alert(1)" }),
          },
        ]}
      />,
    );
    expect(container.querySelector(".sr-code-block")).toBeNull();
    expect(container.querySelector("button.sr-code-copy")).toBeNull();
    expect(container.querySelector("pre > code.language-bash")?.textContent?.trim()).toBe("echo hi");
    expect(container.querySelector("a")).toBeNull();
    expect(container.querySelector(".sr-unsafe-link")?.textContent).toBe("evil");
  });
});

describe("MarkdownView: what the review found (T-805)", () => {
  it("keeps an unresolved [[wikilink]] drawn as one when inline tokens are on", () => {
    const { container } = render(
      <MarkdownView content={"See [[Missing]] and @ann"} resolve={() => null} inlineTokens={[{ kind: "mention", pattern: /@\w+/g }]} />,
    );
    expect(container.querySelector("span.wikilink-unresolved")?.textContent).toContain("Missing");
    expect(container.querySelector(".sr-token-mention")?.textContent).toBe("@ann");
  });

  it("hands renderToken a token whose href was refused, without the href", () => {
    const seen: unknown[] = [];
    render(
      <MarkdownView
        content={"Hi @ann"}
        inlineTokens={[{ kind: "mention", pattern: /@\w+/g, resolve: () => ({ href: "uni:01KA3Z9V6B2W8XQJ4M7N5P0R1S" }) }]}
        renderToken={(t) => { seen.push(t.href); return <button type="button">{t.label}</button>; }}
      />,
    );
    expect(screen.getByRole("button", { name: "@ann" })).toBeTruthy();
    expect(seen).toEqual([undefined]);
  });

  it("keeps a table a table to a screen reader (its roles), and Copy's press stays its own", async () => {
    const pressed = vi.fn();
    const { container } = render(
      <div onClick={pressed}>
        <MarkdownView content={"| a | b |\n|---|---|\n| 1 | 2 |\n\n```sh\nls\n```"} onCopy={async () => true} />
      </div>,
    );
    expect(container.querySelector("table")?.getAttribute("role")).toBe("table");
    expect([...container.querySelectorAll("td")].map((c) => c.getAttribute("role"))).toEqual(["cell", "cell"]);
    fireEvent.click(container.querySelector("button.sr-code-copy")!);
    await waitFor(() => expect(container.querySelector("button.sr-code-copy")?.textContent).toBe("Copied"));
    expect(pressed).not.toHaveBeenCalled();
  });
});

describe("Kit <Markdown> and <Note>", () => {
  const ULID = "01KA3Z9V6B2W8XQJ4M7N5P0R1S";

  it("renders nested lists, indented fenced bash block, Copy via parachute.app.copy, and compact mode", async () => {
    const copy = vi.fn(async () => true);
    (globalThis as unknown as { parachute: unknown }).parachute = { app: { copy } };

    const { container } = render(
      <Markdown compact text={`${NESTED_LIST_MD}\n\n${INDENTED_FENCE_MD}`} />,
    );
    expect(container.querySelector(".pa-markdown.pa-markdown-compact")).not.toBeNull();
    expect(container.querySelector(".prose-compact")).not.toBeNull();
    expect(container.querySelector("ul ul ul")).not.toBeNull();

    const codeInLi = container.querySelector("li .sr-code-block pre code.language-bash");
    expect(codeInLi).not.toBeNull();
    expect(container.querySelector("li .sr-code-lang")?.textContent?.trim()).toBe("bash");

    const copyBtn = container.querySelector<HTMLButtonElement>("li button.sr-code-copy");
    expect(copyBtn).not.toBeNull();
    fireEvent.click(copyBtn!);
    await waitFor(() => expect(copy).toHaveBeenCalledWith("echo hi\nls -la"));
    await waitFor(() => expect(copyBtn!.textContent).toBe("Copied"));
  });

  it("makes uni:<ULID> refs interactive even inside nested list items, while blocking javascript: URLs", async () => {
    const tapped: string[] = [];
    const md = [
      `Top ref uni:${ULID}`,
      "",
      `Explicit [labelled note](uni:${ULID})`,
      "",
      "- Level 1",
      `    - Indented ref uni:${ULID}`,
      "",
      "  ```bash",
      `  echo uni:${ULID}`,
      "  ```",
      "",
      "[evil](javascript:alert(1))",
    ].join("\n");

    const { container } = render(<Markdown text={md} onLink={(target) => tapped.push(target)} />);
    const links = [...container.querySelectorAll("a")];
    // Top ref + explicit labelled ref + indented ref inside nested list, NOT inside fenced bash, NOT javascript:
    expect(links).toHaveLength(3);
    expect(links.map((a) => a.textContent)).toEqual([`uni:${ULID}`, "labelled note", `uni:${ULID}`]);
    fireEvent.click(links[1]);
    fireEvent.click(links[2]);
    expect(tapped).toEqual([`uni:${ULID}`, `uni:${ULID}`]);
    expect(container.querySelectorAll(".sr-unsafe-link")).toHaveLength(1);
  });

  it("supports custom @mention tokens on <Markdown>", () => {
    const mentions: string[] = [];
    render(
      <Markdown
        compact
        text={"Hello @aaron, check `@code`"}
        tokens={[{ kind: "mention", pattern: /(?<![\w])@([a-z0-9_-]{1,32})\b/gi }]}
        renderToken={(t) => (
          <button type="button" onClick={() => mentions.push(t.raw)}>
            {t.label}
          </button>
        )}
      />,
    );
    const btn = screen.getByRole("button", { name: "@aaron" });
    fireEvent.click(btn);
    expect(mentions).toEqual(["@aaron"]);
    expect(screen.queryByRole("button", { name: "@code" })).toBeNull();
  });

  it("supports custom renderLink on <Markdown> with decoded target and kind, while blocking unsafe URLs", () => {
    const seen: [string, string][] = [];
    const { container } = render(
      <Markdown
        compact
        text={`See uni:${ULID}, [[Roadmap]], [site](https://example.com), and [no](javascript:alert(1)).`}
        onLink={() => {}}
        renderLink={({ target, kind, children }) => {
          seen.push([kind, target]);
          return <span data-kind={kind} data-target={target}>{children}</span>;
        }}
      />,
    );
    expect(seen).toEqual([
      ["note", `uni:${ULID}`],
      ["wiki", "Roadmap"],
      ["web", "https://example.com"],
    ]);
    expect(container.querySelectorAll("a")).toHaveLength(0);
    expect(container.querySelector(".sr-unsafe-link")?.textContent).toBe("no");
  });

  it("says so on the button when the copy is refused (no grant, no browser clipboard)", async () => {
    (globalThis as unknown as { parachute: unknown }).parachute = { app: { copy: vi.fn(async () => { throw new Error("not granted"); }) } };
    const { container } = render(<Markdown text={"```sh\nls\n```"} />);
    const btn = container.querySelector<HTMLButtonElement>("button.sr-code-copy")!;
    fireEvent.click(btn);
    await waitFor(() => expect(btn.textContent).toBe("Couldn't copy"));
  });

  it("a bad percent escape in a kit link is drawn, not a crash", () => {
    const seen: string[] = [];
    render(<Markdown text={"[x](#parachute-wikilink:%E0)"} renderLink={({ target, children }) => { seen.push(target); return <span>{children}</span>; }} />);
    expect(seen).toEqual(["%E0"]);
  });

  it("lets a link drawn by renderLink take its own tap", () => {
    const own = vi.fn();
    const kitTap = vi.fn();
    render(
      <Markdown
        text={"[site](https://example.com)"}
        onLink={kitTap}
        renderLink={({ href, children }) => <a href={href} onClick={(e) => { e.preventDefault(); own(href); }}>{children}</a>}
      />,
    );
    fireEvent.click(screen.getByRole("link", { name: "site" }));
    expect(own).toHaveBeenCalledWith("https://example.com");
    expect(kitTap).not.toHaveBeenCalled();
  });

  it("<Note> leaves a note ref in an indented code block as written, and links one in a nested list item", async () => {
    const ref = "uni:01KA3Z9V6B2W8XQJ4M7N5P0R2T"; // (its own: the kit keeps each link's answer)
    (globalThis as unknown as { parachute: unknown }).parachute = { app: { links: async (ls: string[]) => ls.map(() => "note") } };
    const md = [`Run this:`, "", `    open ${ref}`, "", "- Level 1", "  - Level 2", `    - Level 3 ${ref}`].join("\n");
    const { container } = render(<Note body={md} path="Notes/Code" onLink={() => {}} />);
    await waitFor(() => expect(container.querySelector("ul ul ul a")?.textContent).toBe(ref));
    expect(container.querySelector("pre code")?.textContent).toBe(`open ${ref}\n`);
  });

  it("<Note> drawn as a rich note (it has tasks) has the same code header and Copy", async () => {
    const copy = vi.fn(async () => true);
    (globalThis as unknown as { parachute: unknown }).parachute = { app: { copy } };
    const { container } = render(<Note body={"- [ ] ship it\n\n```bash\necho hi\n```\n"} path="Notes/Rich" />);
    expect(container.querySelector(".rn")).not.toBeNull();
    expect(container.querySelector(".sr-code-block .sr-code-lang")?.textContent).toBe("bash");
    const btn = container.querySelector<HTMLButtonElement>(".sr-code-block button.sr-code-copy")!;
    fireEvent.click(btn);
    await waitFor(() => expect(copy).toHaveBeenCalledWith("echo hi"));
    await waitFor(() => expect(btn.textContent).toBe("Copied"));
  });

  it("<Note> drawn as a rich note keeps a table a table to a screen reader", () => {
    const { container } = render(<Note body={"- [ ] check\n\n| a | b |\n|---|---|\n| 1 | 2 |\n"} path="Notes/RichTable" />);
    expect(container.querySelector(".rn table")?.getAttribute("role")).toBe("table");
    // (said outright: a native table's own roles are dropped once it is display: block)
    expect([...container.querySelectorAll(".rn td")].map((c) => c.getAttribute("role"))).toEqual(["cell", "cell"]);
  });

  it("<Note>: an indented ``` outside a list is code, not a fence, so the note's links after it are still found", async () => {
    const ref = "uni:01KA3Z9V6B2W8XQJ4M7N5P0R3V";
    (globalThis as unknown as { parachute: unknown }).parachute = { app: { links: async (ls: string[]) => ls.map(() => "note") } };
    const md = ["    ```", "    example", "", `See ${ref}`, "", "```", ref, "```"].join("\n");
    const { container } = render(<Note body={md} path="Notes/Fence" onLink={() => {}} />);
    await waitFor(() => expect(container.querySelector("p a")?.textContent).toBe(ref));
    expect([...container.querySelectorAll("pre code")].map((c) => c.textContent)).toEqual(["```\nexample\n", `${ref}\n`]);
  });

  it("<Note> stays backwards-compatible and benefits from indented fences + Copy", async () => {
    const copy = vi.fn(async () => true);
    (globalThis as unknown as { parachute: unknown }).parachute = { app: { copy } };
    const { container } = render(<Note body={INDENTED_FENCE_MD} path="Notes/Test" />);
    const copyBtn = container.querySelector<HTMLButtonElement>("li .sr-code-block button.sr-code-copy");
    expect(copyBtn).not.toBeNull();
    fireEvent.click(copyBtn!);
    await waitFor(() => expect(copy).toHaveBeenCalledWith("echo hi\nls -la"));
  });

  it("detects Markdown import for lazy note-kit loading and mounts inside an applet frame", async () => {
    expect(usesNote('import { Markdown } from "parachute";')).toBe(true);
    expect(usesNote('import { Page, Markdown } from "parachute";')).toBe(true);
    expect(usesNote('import { Page, List } from "parachute";')).toBe(false);

    const src = `
      import { Markdown } from "parachute";
      export default function Chat() {
        return <Markdown compact text={"- One\\n  - Two\\n\\n  \`\`\`bash\\n  echo ok\\n  \`\`\`"} />;
      }
    `;
    const kitWithMd = kitFor(src);
    const kitPlain = kitFor('import { Page } from "parachute";');
    expect(kitWithMd.length).toBeGreaterThan(kitPlain.length);
    expect(kitWithMd).toContain("sr-code-copy");

    const compiled = await transpile(src, "tsx");
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;

    const page = modulePage(compiled.js, "/* react injected on window */", [], "Chat");
    const dom = new JSDOM(`<!doctype html><body>${page}</body>`, { runScripts: "outside-only" });
    const w = dom.window as unknown as Window & typeof globalThis & {
      eval(s: string): unknown;
      __ParachuteModules?: unknown;
      parachute?: unknown;
    };
    w.parachute = { ready: async () => ({}), props: () => ({}), onProps: () => () => {}, app: { copy: async () => true } };
    w.__ParachuteModules = {
      react: React,
      "react-dom": ReactDOM,
      "react-dom/client": ReactDOMClient,
      "react/jsx-runtime": JSXRuntime,
      parts: { Markdown, Note },
    };

    for (const s of [...dom.window.document.querySelectorAll("script")]) {
      w.eval(s.textContent ?? "");
    }
    await act(() => new Promise((r) => setTimeout(r, 120)));

    const root = dom.window.document.getElementById("root")!;
    expect(root.querySelector(".pa-markdown-compact")).not.toBeNull();
    expect(root.querySelector("ul ul")).not.toBeNull();
    expect(root.querySelector("li .sr-code-block pre code.language-bash")?.textContent?.trim()).toBe("echo ok");
    expect(root.querySelector("li .sr-code-lang")?.textContent?.trim()).toBe("bash");
    expect(root.querySelector("li button.sr-code-copy")?.textContent).toBe("Copy");
  }, 30_000);
});
