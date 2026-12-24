import type { Element, ElementContent, Root } from "hast";
import {
  type ComponentType,
  type HTMLAttributes,
  type MouseEvent,
  type MouseEventHandler,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import { VaultImage } from "../embed/VaultImage.js";
import type { FetchBlob } from "../embed/fetch-blob.js";
import type { HighlightFn } from "../formats/highlight.js";
import {
  type InlineTokenMatch,
  type InlineTokenRule,
  isSafeHref,
  remarkInlineTokens,
} from "./remark-inline-tokens.js";
import { remarkHtmlCallouts } from "./remark-html-callouts.js";
import { type WikilinkResolver, remarkWikilinks } from "./remark-wikilinks.js";

/**
 * Props a surface-supplied link component receives. A surface passes its
 * router's `<Link>` (wrapped to this shape) so wikilinks and internal links
 * navigate client-side instead of full-page-reloading — without the shared
 * layer importing any router.
 */
export interface LinkComponentProps {
  href: string;
  className?: string;
  children?: ReactNode;
  onClick?: MouseEventHandler<HTMLAnchorElement>;
}

export type LinkComponent = ComponentType<LinkComponentProps>;

export interface RenderLinkProps {
  href: string;
  className?: string;
  children?: ReactNode;
}

/**
 * Default link component — a plain anchor. External links open in a new tab;
 * internal (`/…`, `#…`) links render as same-document anchors. A surface that
 * wants client-side routing passes its own `linkComponent`.
 */
const DefaultLink: LinkComponent = ({ href, className, children, onClick }) => {
  const isExternal = /^https?:\/\//.test(href) && !href.startsWith("/");
  if (isExternal) {
    return (
      <a href={href} className={className} target="_blank" rel="noopener noreferrer" onClick={onClick}>
        {children}
      </a>
    );
  }
  return (
    <a href={href} className={className} onClick={onClick}>
      {children}
    </a>
  );
};

export interface MarkdownViewProps {
  /** The markdown source to render. */
  content: string;
  /**
   * Per-surface wikilink resolver. `[[target]]` → a link via the resolver's
   * `href`, styled resolved/unresolved by `exists`. See {@link WikilinkResolver}.
   * Omit to disable wikilink handling entirely (plain markdown).
   */
  resolve?: WikilinkResolver;
  /**
   * Surface-supplied link component (e.g. React Router `<Link>` adapted to
   * {@link LinkComponentProps}). Defaults to a plain `<a>`. Receives both
   * wikilinks and ordinary internal/external links.
   */
  linkComponent?: LinkComponent;
  /**
   * Auth'd blob fetcher for `/api/storage/…` images. Required for vault
   * media to render; pass `vaultClientFetchBlob(client)` or a custom
   * `(url) => Promise<Blob>`. Omit if the content has no vault media.
   */
  fetchBlob?: FetchBlob;
  /**
   * The vault's base URL (e.g. `https://hub.example/vault/default`). An
   * absolute image URL under it, at `<vaultUrl>/api/storage/…`, is treated as
   * a vault attachment;
   * without it, only relative `/api/storage/…` paths are. Every other image
   * URL in a note is never loaded (see {@link VaultImage}).
   */
  vaultUrl?: string;
  /**
   * Per-element renderer overrides, merged over the defaults. Lets a surface
   * customize any markdown element (`h1`, `code`, `table`, …) without
   * forking the view. Override `img` / `a` to fully replace media/link
   * handling.
   */
  components?: Components;
  /**
   * Container class. Defaults to `prose-note` (the class notes-ui styles
   * against). Pass `""` to opt out of the default prose container.
   */
  className?: string;
  /**
   * Render a single line break inside a paragraph (`\n`) as a visible `<br>`,
   * matching Obsidian / GitHub-comment markdown instead of strict CommonMark
   * (which collapses a soft break to a space). **Default `true`** — Parachute
   * notes are written Enter=paragraph / Shift+Enter=newline, and that only
   * reads right if the newline actually shows. Set `false` for strict
   * CommonMark soft-break behavior (a single `\n` collapses to a space; only
   * a trailing double-space or backslash forces a break).
   */
  breaks?: boolean;
  /**
   * Syntax highlighter for fenced code blocks (```​lang … ```), wired into the
   * markdown `code` renderer so the SAME `highlight` hook colors both
   * "a fenced block inside a `.md` note" *and* "a whole `.ts`/`.json`/`.yaml`
   * note" (which the format renderers color via {@link HighlightFn}). This
   * unifies the two highlight paths under one prop — pass `highlight` once to
   * `<NoteRenderer>` and every code path colors consistently.
   *
   * Output markup matches `<CodeRenderer>`: `<pre><code class="hljs
   * language-X">`, so one stylesheet themes both. The default (omit it) leaves
   * fenced code unstyled — no dependency, no coloring.
   *
   * **Don't combine with `rehypePlugins={[rehypeHighlight]}`.** They are two
   * routes to the same result; using both double-processes fenced code. Pick
   * one: `highlight` (recommended — same hook the format renderers use, no
   * extra peer dep) OR `rehypePlugins={[rehypeHighlight]}` (the older path,
   * needs the optional `rehype-highlight` peer). When `highlight` is set, the
   * built-in `code` override takes precedence; a `components.code` override you
   * pass still wins over both.
   */
  highlight?: HighlightFn;
  /**
   * Compact density for chat messages, cards, and activity feeds: adds the
   * `prose-compact` class and `data-density="compact"`, for the surface's own
   * stylesheet to set a tighter rhythm and smaller headings (this package
   * doesn't theme the typography). Default `false`.
   */
  compact?: boolean;
  /**
   * Show the calm code-block header bar (language badge when specified + Copy
   * button) on fenced code blocks. Default `true`.
   */
  copyCode?: boolean;
  /**
   * Custom copy handler for fenced code blocks. Defaults to
   * `navigator.clipboard.writeText(code)`. Return `false` (or reject) to avoid
   * flipping the button to `"Copied"`.
   */
  onCopy?: (code: string, language?: string) => boolean | void | Promise<boolean | void>;
  /**
   * Optional click handler for safe rendered links. Called with the resolved
   * safe `href` and mouse event.
   */
  onLinkClick?: (href: string, event: MouseEvent<HTMLAnchorElement>) => void;
  /**
   * Custom link renderer for safe links (receives only validated safe `href`s;
   * dangerous protocols like `javascript:` and `data:` are refused first).
   */
  renderLink?: (props: RenderLinkProps) => ReactNode;
  /**
   * Additional safe URL protocols (e.g. `["uni"]`) allowed alongside `http`,
   * `https`, `mailto`, `tel`, and relative paths. Dangerous schemes
   * (`javascript`, `vbscript`, `data`, `file`, `blob`) are always blocked.
   */
  allowProtocols?: readonly string[];
  /**
   * Safe prose-only inline token matchers (e.g. `@mentions`, entity refs) run
   * via `remarkInlineTokens`. Never executed inside inline or fenced code.
   */
  inlineTokens?: readonly InlineTokenRule[];
  /** Custom React renderer for tokens matched by `inlineTokens`. */
  renderToken?: (token: InlineTokenMatch) => ReactNode;
  /**
   * remark plugins appended after the built-ins (gfm + wikilinks). Use to add
   * footnotes, math, etc.
   */
  remarkPlugins?: NonNullable<React.ComponentProps<typeof ReactMarkdown>["remarkPlugins"]>;
  /**
   * rehype plugins. Defaults to none. An alternative to the `highlight` prop
   * for fenced-code coloring: a surface can instead pass `[rehypeHighlight]`
   * here (the package keeps `rehype-highlight` an optional peer so
   * non-highlighting surfaces don't pull it in). Prefer the `highlight` prop —
   * it shares the hook the format renderers use and needs no extra peer. Use
   * one or the other, never both (see `highlight`).
   */
  rehypePlugins?: NonNullable<React.ComponentProps<typeof ReactMarkdown>["rehypePlugins"]>;
}

/**
 * The core markdown renderer for Parachute surfaces.
 *
 * Wraps `react-markdown` with:
 *  - GFM (tables, strikethrough, task lists),
 *  - {@link remarkHtmlCallouts}: a callout another editor kept as HTML, drawn from plain nodes,
 *  - the {@link remarkWikilinks} plugin wired to a per-surface `resolve` hook,
 *  - safe prose-only {@link remarkInlineTokens} support for `@mentions` / refs,
 *  - strict href sanitization ({@link isSafeHref}: blocks `javascript:`, `data:`,
 *    `vbscript:`, etc. as inert text),
 *  - fenced code-block header bar with language badge + keyboard-accessible Copy button,
 *  - an `img` override that routes every image through {@link VaultImage}:
 *    vault attachments load with auth (when `fetchBlob` is supplied), and a
 *    remote image is never loaded (it shows as a link),
 *  - an `a` override that renders wikilinks + internal links via the
 *    surface's `linkComponent` (default plain `<a>`),
 *  - a documented default class contract (`prose-note` / `prose-compact` container,
 *    `wikilink`/`wikilink-resolved`/`wikilink-unresolved` link classes).
 *
 * Everything is overridable via `components`, `remarkPlugins`,
 * `rehypePlugins`, `linkComponent`, and `className`.
 */
/**
 * Pull a highlight.js-style language id out of react-markdown's `code`
 * `className` (`language-ts` → `ts`). Returns `""` when absent.
 */
function languageFromClass(className: unknown): string {
  const raw = Array.isArray(className) ? className.join(" ") : typeof className === "string" ? className : "";
  if (!raw) return "";
  const m = raw.match(/(?:^|\s)language-([^\s]+)/);
  return m?.[1] ?? "";
}

/** Flatten a code node's children to its raw source text. */
function codeText(children: ReactNode): string {
  if (typeof children === "string") return children;
  if (Array.isArray(children)) return children.map(codeText).join("");
  if (children && typeof children === "object" && "props" in children) {
    const props = (children as { props?: { children?: ReactNode } }).props;
    return codeText(props?.children);
  }
  return children == null ? "" : String(children);
}

/** Extract raw text from a HAST node tree (works even when syntax highlighting adds spans). */
function hastText(node: ElementContent | Element | undefined): string {
  if (!node) return "";
  if (node.type === "text") return node.value;
  if (node.type === "element") return node.children.map(hastText).join("");
  return "";
}

/** Find the direct `<code>` child element of a HAST `<pre>` node. */
function codeChildOf(node: Element | undefined): Element | null {
  if (!node || node.type !== "element") return null;
  for (const child of node.children) {
    if (child.type === "element" && child.tagName === "code") return child;
  }
  return null;
}

/** Extract inline token metadata attached by `remarkInlineTokens`, if present. */
function tokenFromHast(node: Element | undefined, href?: string): InlineTokenMatch | null {
  const props = node?.properties as Record<string, unknown> | undefined;
  if (!props) return null;
  const kind = props.dataSrToken ?? props["data-sr-token"];
  if (typeof kind !== "string" || !kind) return null;
  const raw = String(props.dataSrRaw ?? props["data-sr-raw"] ?? "");
  const label = String(props.dataSrLabel ?? props["data-sr-label"] ?? raw);
  let data: Record<string, string> | undefined;
  for (const [k, v] of Object.entries(props)) {
    if (typeof v !== "string") continue;
    if (k.startsWith("dataSrMeta") && k.length > 10) {
      const key = k.slice(10).replace(/^[A-Z]/, (c) => c.toLowerCase());
      (data ??= {})[key] = v;
    } else if (k.startsWith("data-sr-meta-")) {
      (data ??= {})[k.slice(13)] = v;
    }
  }
  return { kind, raw, label, ...(href ? { href } : {}), ...(data ? { data } : {}) };
}

function CodeBlock({
  language,
  rawCode,
  onCopy,
  preProps,
  children,
}: {
  language: string;
  rawCode: string;
  onCopy?: MarkdownViewProps["onCopy"];
  preProps: HTMLAttributes<HTMLPreElement>;
  children: ReactNode;
}) {
  const [copied, setCopied] = useState<"" | "done" | "failed">("");
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    let ok = false;
    try {
      if (onCopy) {
        const res = await onCopy(rawCode, language || undefined);
        ok = res !== false;
      } else if (typeof navigator !== "undefined" && typeof navigator.clipboard?.writeText === "function") {
        await navigator.clipboard.writeText(rawCode);
        ok = true;
      }
    } catch {
      ok = false;
    }
    setCopied(ok ? "done" : "failed");
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      setCopied("");
      timerRef.current = null;
    }, 1600);
  };

  return (
    <div className="sr-code-block" data-language={language || undefined}>
      <div className="sr-code-head">
        {language ? (
          <span className="sr-code-lang">{language}</span>
        ) : (
          <span className="sr-code-spacer" aria-hidden="true" />
        )}
        <button
          type="button"
          className="sr-code-copy"
          data-copied={copied === "done" ? "true" : copied === "failed" ? "false" : undefined}
          aria-label={copied === "done" ? "Copied" : copied === "failed" ? "Couldn't copy" : "Copy code"}
          onClick={(e) => {
            // a code block in a pressable card or row: Copy is its own press, not the card's
            e.stopPropagation();
            void handleCopy();
          }}
        >
          {copied === "done" ? "Copied" : copied === "failed" ? "Couldn't copy" : "Copy"}
        </button>
      </div>
      <pre {...preProps}>{children}</pre>
    </div>
  );
}

/**
 * Mark each block with the source line it starts on (`data-line`): the
 * top-level blocks (paragraphs, headings, lists, code, quotes, tables) and,
 * inside them, list items and table rows. A surface that swaps a rendered note
 * for its source (an editor) maps what is on screen to a line by it, and back
 * (parachute (T-593): Vault keeps the reading place across Edit and Done).
 */
export function rehypeSourceLines() {
  const mark = (n: ElementContent, top: boolean) => {
    if (n.type !== "element") return;
    const line = n.position?.start?.line;
    if (typeof line === "number" && (top || n.tagName === "li" || n.tagName === "tr")) n.properties = { ...n.properties, dataLine: line };
    for (const c of (n as Element).children) mark(c, false);
  };
  return (tree: Root) => {
    for (const c of tree.children) if (c.type === "element") mark(c, true);
  };
}

export function MarkdownView({
  content,
  resolve,
  linkComponent,
  fetchBlob,
  vaultUrl,
  components,
  className = "prose-note",
  breaks = true,
  compact = false,
  copyCode = true,
  onCopy,
  onLinkClick,
  renderLink,
  allowProtocols,
  inlineTokens,
  renderToken,
  highlight,
  remarkPlugins,
  rehypePlugins,
}: MarkdownViewProps) {
  const Link = linkComponent ?? DefaultLink;

  const urlTransform = useCallback(
    (url: string) => (isSafeHref(url, allowProtocols) ? url : ""),
    [allowProtocols],
  );

  const defaultComponents: Components = {
    img({ node: _node, src, alt, className: imgClass }) {
      if (typeof src !== "string" || !src) return null;
      return (
        <VaultImage
          src={src}
          alt={alt ?? ""}
          className={imgClass}
          fetchBlob={fetchBlob}
          vaultUrl={vaultUrl}
        />
      );
    },
    a({ node, href, className: linkClass, children }) {
      const classes = typeof linkClass === "string" ? linkClass : "";
      if (typeof href !== "string" || !isSafeHref(href, allowProtocols)) {
        return <span className="sr-unsafe-link">{children}</span>;
      }
      const token = tokenFromHast(node, href);
      if (token && renderToken) {
        return <>{renderToken(token)}</>;
      }
      if (renderLink) {
        return <>{renderLink({ href, className: classes || undefined, children })}</>;
      }
      return (
        <Link
          href={href}
          className={classes || undefined}
          onClick={onLinkClick ? (e) => onLinkClick(href, e) : undefined}
        >
          {children}
        </Link>
      );
    },
    span({ node, className: spanClass, children, ...rest }) {
      const token = tokenFromHast(node);
      if (token) {
        // (a token whose href was refused comes here without it: still the surface's to draw)
        if (renderToken) {
          return <>{renderToken(token)}</>;
        }
        if (node?.properties && (node.properties.dataSrUnsafe || node.properties["data-sr-unsafe"])) {
          return <span className="sr-unsafe-link">{children}</span>;
        }
      }
      return (
        <span className={typeof spanClass === "string" ? spanClass : undefined} {...rest}>
          {children}
        </span>
      );
    },
    // a table that scrolls in its own frame (display: block) is still a table to a screen reader: WebKit drops it
    table: ({ node: _n, ...p }) => <table role="table" {...p} />,
    thead: ({ node: _n, ...p }) => <thead role="rowgroup" {...p} />,
    tbody: ({ node: _n, ...p }) => <tbody role="rowgroup" {...p} />,
    tr: ({ node: _n, ...p }) => <tr role="row" {...p} />,
    th: ({ node: _n, ...p }) => <th role="columnheader" {...p} />,
    td: ({ node: _n, ...p }) => <td role="cell" {...p} />,
    pre({ node, children, ...rest }) {
      const codeNode = codeChildOf(node);
      if (!copyCode || !codeNode) {
        return <pre {...rest}>{children}</pre>;
      }
      const language = languageFromClass(codeNode.properties?.className);
      const rawCode = (hastText(codeNode) || codeText(children)).replace(/\n$/, "");
      return (
        <CodeBlock language={language} rawCode={rawCode} onCopy={onCopy} preProps={rest}>
          {children}
        </CodeBlock>
      );
    },
    // When a `highlight` hook is supplied, color fenced code blocks through it
    // — the SAME hook the format renderers use, so markdown fences and whole
    // code notes look identical. Only fenced blocks (those carrying a
    // `language-…` class) are highlighted; inline code is left untouched so it
    // keeps `.prose-note code` inline styling. Emits the same
    // `<code class="hljs language-X">` markup as <CodeRenderer> so one
    // stylesheet themes both. Omitted entirely when no `highlight` is passed,
    // so the rehype-highlight path (and the no-coloring default) are unchanged.
    ...(highlight
      ? {
          code({ node: _node, className: codeClass, children, ...rest }) {
            const language = languageFromClass(codeClass);
            if (!language) {
              // inline code — leave as-is.
              return (
                <code className={typeof codeClass === "string" ? codeClass : undefined} {...rest}>
                  {children}
                </code>
              );
            }
            const html = highlight(codeText(children), language);
            return (
              <code
                className={`hljs language-${language}`}
                // biome-ignore lint/security/noDangerouslySetInnerHtml: the highlight hook is contracted to return sanitized HTML (escape-only by default); same contract as <CodeRenderer>.
                dangerouslySetInnerHTML={{ __html: html }}
              />
            );
          },
        }
      : {}),
  };

  const mergedComponents: Components = { ...defaultComponents, ...components };

  type RemarkPlugins = NonNullable<React.ComponentProps<typeof ReactMarkdown>["remarkPlugins"]>;
  const remark: RemarkPlugins = [
    remarkGfm,
    remarkHtmlCallouts, // before wikilinks and tokens, which then read its words too
    // Order relative to remarkWikilinks only matters for one unreachable
    // edge: a literal newline typed INSIDE [[...]] syntax. Neither order
    // handles it fully (this order: the wikilink fails to parse and raw
    // brackets show; reversed: unresolved wikilinks lose their styled span)
    // — and normal authoring (Enter/Shift+Enter) can never produce it, since
    // the break lands between text nodes, not inside the bracket match.
    // Verified empirically in review; all other wikilink/break interplay is
    // order-insensitive.
    ...(breaks ? [remarkBreaks] : []),
    ...(resolve ? ([[remarkWikilinks, { resolve }]] as RemarkPlugins) : []),
    ...(inlineTokens?.length ? ([[remarkInlineTokens, { rules: inlineTokens, allowProtocols }]] as RemarkPlugins) : []),
    ...(remarkPlugins ?? []),
  ];

  const rootClass = [className, compact ? "prose-compact" : ""].filter(Boolean).join(" ") || undefined;

  return (
    <div className={rootClass} data-density={compact ? "compact" : "document"}>
      <ReactMarkdown
        remarkPlugins={remark}
        rehypePlugins={[rehypeSourceLines, ...(rehypePlugins ?? [])]}
        urlTransform={urlTransform}
        components={mergedComponents}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
