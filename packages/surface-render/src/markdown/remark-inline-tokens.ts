import type { Root, RootContent, Text } from "mdast";
import type { Plugin } from "unified";

const BLOCKED_PROTOCOLS = new Set(["javascript", "vbscript", "data", "file", "blob"]);
const DEFAULT_PROTOCOLS = new Set(["http", "https", "mailto", "tel"]);

/**
 * Validate a link `href` against strict XSS safety rules.
 *
 * Allows relative paths/fragments and `http:`, `https:`, `mailto:`, `tel:` (plus
 * any caller-supplied `allowProtocols`). Always blocks `javascript:`, `vbscript:`,
 * `data:`, `file:`, and `blob:` even if listed in `allowProtocols`, after stripping
 * ASCII control characters and surrounding whitespace.
 */
export function isSafeHref(href: string, allowProtocols?: readonly string[]): boolean {
  if (typeof href !== "string") return false;
  const cleaned = href.replace(/[\u0000-\u001f\u007f]+/g, "").trim();
  if (!cleaned) return false;
  if (
    cleaned.startsWith("#") ||
    cleaned.startsWith("/") ||
    cleaned.startsWith("./") ||
    cleaned.startsWith("../") ||
    cleaned.startsWith("?")
  ) {
    return true;
  }
  const colon = cleaned.indexOf(":");
  const firstSep = cleaned.search(/[/?#]/);
  if (colon < 0 || (firstSep >= 0 && firstSep < colon)) {
    return true;
  }
  const scheme = cleaned.slice(0, colon).toLowerCase();
  if (!/^[a-z][a-z0-9+.-]*$/.test(scheme)) return false;
  if (BLOCKED_PROTOCOLS.has(scheme)) return false;
  if (DEFAULT_PROTOCOLS.has(scheme)) return true;
  if (allowProtocols?.some((p) => p.replace(/:$/, "").toLowerCase() === scheme)) return true;
  return false;
}

/**
 * Resolved result returned by {@link InlineTokenRule.resolve}.
 * Return `null` to leave the matched text untouched as plain text.
 */
export interface InlineTokenResolution {
  /** Visible text for the token (defaults to the matched string). */
  label?: string;
  /** Optional safe destination URL; unsafe schemes are refused and rendered inert. */
  href?: string;
  /** Optional extra CSS class name appended to `sr-token sr-token-<kind>`. */
  className?: string;
  /** Optional extra `data-*` string attributes (alphanumeric/hyphen keys only). */
  data?: Record<string, string>;
}

/**
 * Safe prose-only inline token matcher (e.g. `@mentions`, `<vault>:<ULID>` note refs).
 * Runs only on mdast `text` nodes outside `code`, `inlineCode`, `link`, `image`, and `html`.
 */
export interface InlineTokenRule {
  /** Token category name (e.g. `"mention"`, `"note-ref"`). */
  kind: string;
  /** RegExp matched against prose text nodes. */
  pattern: RegExp;
  /** Optional filter/mapper for each match. Return `null` to skip a match. */
  resolve?: (match: RegExpExecArray) => InlineTokenResolution | null;
}

/** Metadata passed to `renderToken` in `MarkdownView`. */
export interface InlineTokenMatch {
  kind: string;
  raw: string;
  label: string;
  href?: string;
  data?: Record<string, string>;
}

interface ParentWithChildren {
  children: RootContent[];
}

const SKIP_NODES = new Set([
  "code",
  "inlineCode",
  "link",
  "linkReference",
  "definition",
  "image",
  "imageReference",
  "html",
]);

function cloneGlobal(re: RegExp): RegExp {
  const flags = re.flags.includes("g") ? re.flags : `${re.flags}g`;
  return new RegExp(re.source, flags);
}

function splitTokens(
  text: string,
  rules: readonly InlineTokenRule[],
  allowProtocols?: readonly string[],
): RootContent[] {
  if (!text || !rules.length) return [{ type: "text", value: text }];

  const out: RootContent[] = [];
  let cursor = 0;

  while (cursor < text.length) {
    let best: { rule: InlineTokenRule; match: RegExpExecArray; index: number } | null = null;

    for (const rule of rules) {
      const re = cloneGlobal(rule.pattern);
      re.lastIndex = cursor;
      const match = re.exec(text);
      if (!match || match[0].length === 0) continue;
      if (!best || match.index < best.index) {
        best = { rule, match, index: match.index };
      }
    }

    if (!best) break;

    const raw = best.match[0];
    const resolved = best.rule.resolve ? best.rule.resolve(best.match) : {};
    if (resolved === null) {
      const nextPos = best.index + raw.length;
      out.push({ type: "text", value: text.slice(cursor, nextPos) });
      cursor = nextPos;
      continue;
    }

    if (best.index > cursor) {
      out.push({ type: "text", value: text.slice(cursor, best.index) });
    }

    const label = resolved.label ?? raw;
    const safeKind = best.rule.kind.replace(/[^a-z0-9_-]/gi, "") || "custom";
    const className = [`sr-token`, `sr-token-${safeKind}`, resolved.className]
      .filter(Boolean)
      .join(" ");

    const hProperties: Record<string, string> = {
      className,
      "data-sr-token": best.rule.kind,
      "data-sr-raw": raw,
      "data-sr-label": label,
    };

    if (resolved.data) {
      for (const [k, v] of Object.entries(resolved.data)) {
        if (/^[a-z0-9-]+$/i.test(k) && typeof v === "string") {
          hProperties[`data-sr-meta-${k}`] = v;
        }
      }
    }

    if (resolved.href && isSafeHref(resolved.href, allowProtocols)) {
      out.push({
        type: "link",
        url: resolved.href,
        title: null,
        children: [{ type: "text", value: label }],
        data: {
          hProperties: hProperties as never,
        },
      });
    } else {
      out.push({
        type: "text",
        value: label,
        data: {
          hName: "span",
          hProperties: resolved.href
            ? { ...hProperties, "data-sr-unsafe": "true" }
            : hProperties,
        },
      } as unknown as Text);
    }

    cursor = best.index + raw.length;
  }

  if (cursor === 0) return [{ type: "text", value: text }];
  if (cursor < text.length) out.push({ type: "text", value: text.slice(cursor) });
  return out;
}

function walk(
  node: ParentWithChildren,
  rules: readonly InlineTokenRule[],
  allowProtocols?: readonly string[],
): void {
  const next: RootContent[] = [];
  for (const child of node.children) {
    if (child.type === "text") {
      // a text node another plugin already drew as something (an unresolved [[wikilink]]'s span) stays as it is
      if ((child as Text).data) { next.push(child); continue; }
      const parts = splitTokens((child as Text).value, rules, allowProtocols);
      // nothing matched: the node itself, with its position
      next.push(...(parts.length === 1 && parts[0].type === "text" && !parts[0].data ? [child] : parts));
      continue;
    }
    if (SKIP_NODES.has(child.type)) {
      next.push(child);
      continue;
    }
    if ("children" in child && Array.isArray((child as { children?: unknown[] }).children)) {
      walk(child as unknown as ParentWithChildren, rules, allowProtocols);
    }
    next.push(child);
  }
  node.children = next;
}

export const remarkInlineTokens: Plugin<
  [{ rules: readonly InlineTokenRule[]; allowProtocols?: readonly string[] }],
  Root
> = ({ rules, allowProtocols }) => {
  return (tree) => {
    if (!rules.length) return;
    walk(tree as unknown as ParentWithChildren, rules, allowProtocols);
  };
};
