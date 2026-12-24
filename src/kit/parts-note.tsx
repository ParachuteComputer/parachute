// The Note part: a note's text as the app's note view draws it (surface-render, rich notes included: recipes with
// servings and timers, tasks, logs, callouts, charts from tables), in the theme's look. Heavier than the other parts, so
// the app puts it in an applet's frame only when the applet's code imports `Note`.
//
// A link in it never moves the sealed frame (that would stop the applet). Its note links (links.tsx) are the kit's: a
// `[[wikilink]]` (a note beside it in the same vault), a `<vault>:<ULID>` in its text and a note's address open in the
// app through the shell, a web address in the browser; a short form or wikilink that leads nowhere stays plain text.
// With `onLink`, a tap goes there instead, with a wikilink's target as written (`[[Green herb rice]]` gives
// "Green herb rice"), the `<vault>:<ULID>` or the web address: the applet may open it itself, or call `link.follow`.
// With `onLink`, `linkExists(target)` says whether a wikilink leads to a note: one that doesn't is drawn as not there yet
// (dashed, quieter), not as a live link, and its tap still comes to `onLink` (to say so).
// Pictures: a picture the note links in the vault's storage (`![owl](/api/storage/…)`), attached to the record, is drawn
// from its bytes (docs/design/PICTURES.md). Give the record's `id` and the Note asks `vault.file(id, src)` by itself (the
// applet's own vault); or give `fetchBlob` (Vault gives `vaults.file` for a record of any vault). Without either, or in
// an app older than `vault.file`, the note shows the picture's name in its place. A web picture is never loaded.
import { memo, useCallback, useEffect, useMemo, useRef, type MouseEvent, type ReactNode } from "react";
import { NoteRenderer } from "@openparachute/surface-render/note";
import { VaultImage, isVaultStorageUrl } from "@openparachute/surface-render/embed";
import { needsRich, parseRichNote } from "@openparachute/surface-render/rich";
import {
  MarkdownView,
  decodeText,
  type InlineTokenMatch,
  type InlineTokenRule,
  type RenderLinkProps,
  type WikilinkResolver,
} from "@openparachute/surface-render/markdown";
import "@openparachute/surface-render/styles.css";
import "@openparachute/surface-render/rich-notes-kit.css";
import "./parts.css";
import { findNoteRefs, parseNoteRef } from "../links/note";
import { displayNameOfPath, fileKind, storagePath, type Attachment } from "../applet/files";
import { extractInlineEmbedPaths, registerInlinePaths, unregisterInlinePaths } from "./inlineMedia";
import { Player } from "./attachments";
import { link, useAnswers } from "./links";

const WIKI = "#parachute-wikilink:";
const SHORT = "#parachute-note:";
const SHORT_TOKEN_KIND = "__parachute-short-ref";
const SHORT_REF_RE = /(?<![\w:/.@\[-])[a-z0-9][a-z0-9_-]{0,63}:[0-9A-HJKMNP-TV-Z]{26}(?![\w])|(?<![\w:/.@\[-])\/surface\/[a-z0-9][a-z0-9_-]*\/v\/[a-z0-9][a-z0-9_-]{0,63}\/n\/[0-9A-HJKMNP-TV-Z]{26}\/?(?![\w/])/g;
const count = (s: string, c: string) => s.split(c).length - 1;
const wikiTarget = (raw: string) => raw.split("|")[0].split("#")[0].trim();

/** A code block's Copy: through the app's copy (an applet whose card asks `app: ["copy"]`, up to 2000 characters), else
 *  the browser's clipboard where the frame may use it; false when neither took it (the button says so). */
async function copyText(text: string): Promise<boolean> {
  const appCopy = (globalThis as unknown as { parachute?: { app?: { copy?: (t: string) => Promise<boolean> } } }).parachute?.app?.copy;
  if (typeof appCopy === "function") {
    try {
      if ((await appCopy(text)) !== false) return true;
    } catch { /* not granted, or too long: the browser's clipboard, below */ }
  }
  if (typeof navigator !== "undefined" && typeof navigator.clipboard?.writeText === "function") {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

/** The `[[targets]]` and `<vault>:<ULID>`s in a note's text, outside code. A target is said as the renderers read it: its
 *  entities (`&#38;`) and, in Markdown, its escapes (`\_`) read, before a `#` is taken for a heading. */
function linksIn(body: string): { wikis: string[]; shorts: string[] } {
  const wikis = new Set<string>(), shorts = new Set<string>();
  const named = (text: string) => { for (const m of decodeText(text).matchAll(/\[\[([^\]\n]{1,512})\]\]/g)) { const t = wikiTarget(m[1]); if (t) wikis.add(t); } };
  eachProse(body, (text) => {
    named(text.replace(/\\([!-/:-@[-`{-~])/g, "$1"));
    for (const f of findNoteRefs(text)) if (f.ref.kind === "short") shorts.add(f.raw);
    return text;
  }, named);
  return { wikis: [...wikis], shorts: [...shorts] };
}
/** The note's text with `f` applied to its prose: not fenced code (top-level or indented inside lists), not inline code,
 *  not an HTML block (a callout another editor kept as one), where Markdown would show as its marks: `html` is told those
 *  lines, whole. */
function eachProse(body: string, f: (text: string) => string, html?: (line: string) => void): string {
  let fence: string | null = null;
  // in a list: an indented line is the item's own words (a nested item, a second paragraph), not code
  let inList = false;
  const inHtml = htmlBlock();
  return body.split("\n").map((line) => {
    const block = !fence && inHtml(line);
    // a fence: up to three spaces in, or any in a list (a fence under a list item, ```` ```bash ```` indented to it)
    const m = block ? null : (inList ? /^\s*(```+|~~~+)/ : /^\s{0,3}(```+|~~~+)/).exec(line);
    if (fence) { if (m && m[1][0] === fence[0] && m[1].length >= fence.length) fence = null; return line; }
    if (m) { fence = m[1]; return line; }
    if (/^\s*(?:[-*+]|\d+[.)])\s/.test(line)) inList = true;
    else if (/^\S/.test(line)) inList = false;
    if (block) { html?.(line); return line; }
    // an indented code line (outside a list) stays as written too
    if (!inList && /^(?: {4}|\t)/.test(line)) return line;
    // inline code spans stay as written
    return line.split(/(`+[^`]*`+)/).map((part, i) => (i % 2 ? part : f(part))).join("");
  }).join("\n");
}
/** Says, line after line, which are in an HTML block: from a `<div` up to a blank line, or to the end of the list item or
 *  quote it is in. */
function htmlBlock(): (line: string) => boolean {
  // the list items open here, by the column each one's words start at; and the one the block is in (0: none)
  let items: number[] = [], within = 0, on = false, quoted = false;
  return (raw) => {
    const quote = /^\s*>/.test(raw), line = raw.replace(/^(?:\s*>)+ ?/, "").replace(/\t/g, "    ");
    if (quote !== quoted) { items = []; on = false; }
    quoted = quote;
    if (line.trim() === "") return (on = false);
    let at = line.search(/\S/);
    if (on && at >= within) return true;
    items = items.filter((c) => c <= at);
    for (let m; (m = /^(?:[-*+]|\d{1,9}[.)]) +(?=\S)|^> ?/.exec(line.slice(at))); ) { at += m[0].length; if (m[0][0] !== ">") items.push(at); }
    within = items[items.length - 1] ?? 0;
    // (four in from there is code)
    return (on = at - within < 4 && /^<div\b/i.test(line.slice(at)));
  };
}

type Files = {
  file?(id: string, path: string): Promise<Blob>;
  view?(id: string, file: string, opts?: { among?: readonly string[] }): Promise<null>;
};
/** The applet's own vault's `file`, where the app has one (an app before 11-23 has none). */
const ownVault = () => { const v = (globalThis as unknown as { parachute?: { vault?: Files } }).parachute?.vault; return v && typeof v.file === "function" ? v : null; };
/** An embedded sound (a voice memo's `.webm` too): drawn as a <Player> where the note is drawn as plain markdown. */
const isInlineAudio = (sp: string) => fileKind({ path: sp }) === "audio" || /\.webm$/i.test(sp);
const hasAudioBridge = () => typeof (globalThis as unknown as { parachute?: { audio?: { play?: unknown } } }).parachute?.audio?.play === "function";

/** The plain text of what was written between a part's tags: strings and numbers, nested arrays of them. Elements
 *  (`<b>x</b>`) are dropped: a quiet safety net, not a way to write a note. */
const textOf = (n: ReactNode): string =>
  typeof n === "string" || typeof n === "number" ? String(n) : Array.isArray(n) ? n.map(textOf).join("") : "";

/** `tags` and `fields` (the record's) let it draw a typed note richly: a note tagged `recipe` as a recipe. Drawn again
 *  only when what it is given changes: a page that draws many notes (a journal) and re-renders on every key typed
 *  above them doesn't parse each note again (T-476: typing showed late in a long journal). */
export const Note = memo(function Note({ id, body: given, children, path, tags, fields, onLink, linkExists, fetchBlob, onView }: {
  /** The record's id in the applet's own vault: its attached pictures are drawn (vault.file). */
  id?: string; body?: string;
  /** Text written between the tags (`<Note>To add one, tell your AI.</Note>`): drawn as the body when there is none,
   *  so the applet doesn't stop. Not in the applet types: AIs read "Note" as a caption (T-476 gptsim: 2 of 15 Claude
   *  applets) and the types keep `body` required, so a check still points them to it. Elements are dropped. */
  children?: ReactNode; path?: string; tags?: readonly string[]; fields?: Record<string, unknown>; onLink?: (target: string) => void;
  /** With `onLink`: whether a wikilink's target (as written) leads to a note; absent, every one is drawn as a link. */
  linkExists?: (target: string) => boolean;
  /** The bytes of a file the note links in the vault's storage, in place of `id`'s; keep it the same function between
   *  draws (useCallback). */
  fetchBlob?: (src: string) => Promise<Blob>;
  /** Open a stored attachment from the note in the shared viewer (defaults to `vault.view` when `id` is set). */
  onView?: (src: string, among?: readonly string[]) => unknown }) {
  const body = typeof given === "string" ? given : textOf(children);
  const instanceToken = useRef(Symbol("Note"));
  const inlinePaths = useMemo(() => extractInlineEmbedPaths(body), [body]);
  const inlineImages = useMemo(
    () => inlinePaths.filter((p) => fileKind({ path: p }) === "image"),
    [inlinePaths],
  );
  const own = useCallback((src: string) => ownVault()!.file!(id!, src), [id]);
  const pictures = fetchBlob ?? (id && ownVault() ? own : undefined);
  const canView = Boolean(onView || (id && typeof ownVault()?.view === "function"));
  const openViewer = useCallback((src: string, among?: readonly string[]) => {
    if (onView) { void onView(src, among); return; }
    const v = ownVault();
    if (id && typeof v?.view === "function") {
      void v.view(id, src, among?.length ? { among } : undefined).catch(() => {});
    }
  }, [id, onView]);

  const found = useMemo(() => linksIn(body), [body]);
  // what the shell says each leads to: a wikilink is drawn missing when it leads nowhere, a short form only when it leads
  const wikis = useAnswers(onLink ? [] : found.wikis.map((t) => `[[${t}]]`), path);
  const shorts = useAnswers(found.shorts);
  const leads = found.shorts.filter((s) => shorts.get(s));
  const content = useMemo(() => (leads.length
    ? eachProse(body, (text) => {
      let out = "", at = 0;
      for (const f of findNoteRefs(text)) {
        // not inside a link's label (`[see uni:…](…)`): that link stands as written
        // nor a link's own target (`[the note](/surface/…/n/<id>)`): the tap follows it
        if (f.ref.kind !== "short" || !leads.includes(f.raw) || count(text.slice(0, f.start), "[") > count(text.slice(0, f.start), "]") || text.slice(0, f.start).endsWith("](")) continue;
        out += text.slice(at, f.start) + `[${f.raw}](${SHORT}${encodeURIComponent(f.raw)})`;
        at = f.end;
      }
      return out + text.slice(at);
    })
    : body), [body, leads.join("\n")]); // eslint-disable-line react-hooks/exhaustive-deps
  // (which wikilinks the applet says lead somewhere: drawn again when that changes, its links read after its words)
  const known = onLink && linkExists ? found.wikis.map((t) => (linkExists(t) ? "1" : "0")).join("") : "";
  const resolve: WikilinkResolver = (target) => {
    const t = wikiTarget(target);
    return { href: WIKI + encodeURIComponent(t), exists: onLink ? (linkExists ? linkExists(t) : true) : wikis.get(`[[${t}]]`) !== null };
  };
  const tap = (href: string) => {
    if (isVaultStorageUrl(href) && canView) {
      openViewer(href);
      return;
    }
    if (href.startsWith(WIKI)) {
      const t = decodeURIComponent(href.slice(WIKI.length));
      if (onLink) onLink(t); else void link.follow(`[[${t}]]`, { from: path });
    } else if (href.startsWith(SHORT)) {
      const s = decodeURIComponent(href.slice(SHORT.length));
      if (onLink) onLink(s); else void link.follow(s);
    } else if (onLink) onLink(href);
    else void link.follow(href, { from: path });
  };
  const hold = (href: string) => {
    if (onLink || isVaultStorageUrl(href)) return;
    if (href.startsWith(WIKI)) void link.follow(`[[${decodeURIComponent(href.slice(WIKI.length))}]]`, { from: path, choose: true });
    else if (href.startsWith(SHORT)) void link.follow(decodeURIComponent(href.slice(SHORT.length)), { choose: true });
    else if (link.parse(href)) void link.follow(href, { choose: true });
  };
  // Custom markdown img/link components: audio embeds render <Player>, images tap-to-view, stored file links open viewer
  const markdownComponents = useMemo(() => ({
    img({ src, alt, className: imgClass }: { src?: string; alt?: string; className?: string }) {
      if (typeof src !== "string" || !src) return null;
      if (isVaultStorageUrl(src)) {
        const sp = storagePath(src);
        if (sp && isInlineAudio(sp) && id && hasAudioBridge()) {
          const att: Attachment = {
            id: null,
            path: sp,
            name: (alt && alt.trim()) || displayNameOfPath(sp),
            type: /\.webm$/i.test(sp) ? "audio/webm" : "audio/mpeg",
            kind: "audio",
            size: null,
            embed: `![${alt ?? ""}](${src})`,
            recordId: id,
          };
          return <Player of={att} record={id} />;
        }
        const imgEl = <VaultImage src={src} alt={alt ?? ""} className={imgClass} fetchBlob={pictures} />;
        if (canView) {
          return (
            <span
              className="pa-note-img"
              role="button"
              tabIndex={0}
              aria-label={`View ${alt || displayNameOfPath(sp ?? src)}`}
              onClick={(e) => { e.stopPropagation(); openViewer(src, inlineImages.length > 1 ? inlineImages : undefined); }}
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openViewer(src, inlineImages.length > 1 ? inlineImages : undefined); } }}
            >
              {imgEl}
            </span>
          );
        }
        return imgEl;
      }
      return <VaultImage src={src} alt={alt ?? ""} className={imgClass} fetchBlob={pictures} />;
    },
  }), [id, pictures, canView, openViewer, inlineImages]);

  // the note, made once per change of what it is: a new object each render would redraw a rich note (and end cook mode)
  const note = useMemo(() => ({ path: path ?? "note.md", content, tags: tags ? [...tags] : undefined, metadata: fields }), [content, path, tags, fields]);
  // what the note draws itself, so a sibling `<Attachments record={id} />` leaves it out: its pictures (drawn either
  // way), and its sounds only where it plays them (as plain markdown, with the app's player). A rich note (tasks, a
  // log) draws neither a Player nor a file's link, so those stay in <Attachments>.
  const drawnRich = useMemo(() => needsRich(parseRichNote({ ...note, content: note.content ?? "" })), [note]);
  const drawnInline = useMemo(
    () => inlinePaths.filter((p) => fileKind({ path: p }) === "image" || (!drawnRich && Boolean(id) && hasAudioBridge() && isInlineAudio(p))),
    [inlinePaths, drawnRich, id],
  );
  useEffect(() => {
    if (!id || !drawnInline.length) return;
    const tok = instanceToken.current;
    registerInlinePaths(id, tok, drawnInline);
    return () => unregisterInlinePaths(id, tok);
  }, [id, drawnInline]);
  const hrefAt = (e: MouseEvent) => (e.target as Element | null)?.closest?.("a[href]")?.getAttribute("href") ?? null;
  // drawn by the applet's renderLink or renderToken: its own handlers take the tap
  const ownedAt = (e: MouseEvent) => !!(e.target as Element | null)?.closest?.("[data-pa-own]");
  const onClickCapture = (e: MouseEvent) => {
    const href = hrefAt(e);
    if (href === null || ownedAt(e)) return;
    e.preventDefault();
    e.stopPropagation();
    // a link within the note (a footnote) scrolls in place, here, not by moving the frame
    if (href.startsWith("#") && !href.startsWith(WIKI) && !href.startsWith(SHORT)) {
      let anchorId = href.slice(1); try { anchorId = decodeURIComponent(anchorId); } catch { /* as written */ }
      document.getElementById(anchorId)?.scrollIntoView();
      return;
    }
    tap(href);
  };
  return (
    <div className="pa-note rn-theme-uni" onClickCapture={onClickCapture}
      onContextMenuCapture={(e) => { const href = hrefAt(e); if (href === null || onLink || ownedAt(e)) return; e.preventDefault(); hold(href); }}
      onAuxClickCapture={(e) => { if (hrefAt(e) !== null) e.preventDefault(); }}>
      {/* markdown whatever the path says (a dot in a title is not an extension); a note with no path is new with each body;
          drawn again once the wikilinks' answers are in (a missing one drawn as missing) */}
      <NoteRenderer key={`${path ?? body}\n${wikis.size}\n${known}`} note={note} format="markdown" rich calm resolve={resolve} onCopy={copyText} onNavigate={tap} openLink={tap} fetchBlob={pictures} components={markdownComponents} />
    </div>
  );
});

export interface MarkdownToken {
  kind: string;
  pattern: RegExp;
  resolve?: (match: RegExpExecArray) => { label?: string; href?: string; className?: string } | null;
}

export interface MarkdownTokenMatch {
  kind: string;
  raw: string;
  label: string;
  href?: string;
}

export interface MarkdownLinkProps {
  href: string;
  target: string;
  kind: "wiki" | "note" | "web";
  className?: string;
  children: ReactNode;
}

export type MarkdownLinkRenderer = (props: MarkdownLinkProps) => ReactNode;
export type MarkdownTokenRenderer = (token: MarkdownTokenMatch) => ReactNode;

/** (a bad escape in the words, `%E0`, stays as written rather than stopping the draw) */
const decoded = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
function decodeKitHref(href: string): { target: string; kind: "wiki" | "note" | "web" } {
  if (href.startsWith(WIKI)) return { target: decoded(href.slice(WIKI.length)), kind: "wiki" };
  if (href.startsWith(SHORT)) return { target: decoded(href.slice(SHORT.length)), kind: "note" };
  return { target: href, kind: "web" };
}

/** Rewrite explicit markdown links `[label](uni:<ULID>)` so they route safely through `#parachute-note:…`. */
function remarkShortLinkUrls(leadsSet: Set<string> | null) {
  type NodeLike = { type?: string; url?: string; children?: NodeLike[] };
  const visit = (node: NodeLike) => {
    if (node.type === "link" && typeof node.url === "string") {
      const ref = parseNoteRef(node.url);
      if (ref?.kind === "short" && (!leadsSet || leadsSet.has(node.url))) {
        node.url = SHORT + encodeURIComponent(node.url);
      }
    }
    if (Array.isArray(node.children)) for (const c of node.children) visit(c);
  };
  return (tree: NodeLike) => { visit(tree); };
}

/**
 * Lightweight Markdown renderer for chat messages, cards, comments, and feeds
 * (full CommonMark + GFM: nested lists, indented fenced code blocks with language
 * header + Copy button, tables, task lists, blockquotes, safe links, and optional
 * prose-only inline token matchers like `@mentions`). Uses the same lazy note kit
 * bundle as `<Note>` so applets that import neither pay zero bundle cost.
 */
export const Markdown = memo(function Markdown({
  text,
  children,
  compact = false,
  breaks = true,
  copyCode = true,
  path,
  onLink,
  linkExists,
  renderLink,
  tokens,
  renderToken,
  className,
}: {
  text?: string;
  children?: ReactNode;
  compact?: boolean;
  breaks?: boolean;
  copyCode?: boolean;
  path?: string;
  onLink?: (target: string) => void;
  linkExists?: (target: string) => boolean;
  renderLink?: MarkdownLinkRenderer;
  tokens?: readonly MarkdownToken[];
  renderToken?: MarkdownTokenRenderer;
  className?: string;
}) {
  const source = typeof text === "string" ? text : textOf(children);
  const found = useMemo(() => linksIn(source), [source]);
  const wikis = useAnswers(onLink ? [] : found.wikis.map((t) => `[[${t}]]`), path);
  const shorts = useAnswers(onLink ? [] : found.shorts);
  const leadsSet = useMemo(
    () => (onLink ? null : new Set(found.shorts.filter((s) => shorts.get(s)))),
    [onLink, found.shorts, shorts],
  );

  const resolve = useCallback<WikilinkResolver>(
    (target) => {
      const t = wikiTarget(target);
      return {
        href: WIKI + encodeURIComponent(t),
        exists: onLink ? (linkExists ? linkExists(t) : true) : wikis.get(`[[${t}]]`) !== null,
      };
    },
    [onLink, linkExists, wikis],
  );

  const shortRefRule = useMemo<InlineTokenRule>(
    () => ({
      kind: SHORT_TOKEN_KIND,
      pattern: SHORT_REF_RE,
      resolve(m) {
        const raw = m[0];
        if (leadsSet && !leadsSet.has(raw)) return null;
        return { label: raw, href: SHORT + encodeURIComponent(raw), className: "pa-link pa-note-link" };
      },
    }),
    [leadsSet],
  );

  const inlineTokens = useMemo<readonly InlineTokenRule[]>(
    () => (tokens?.length ? [shortRefRule, ...tokens] : [shortRefRule]),
    [shortRefRule, tokens],
  );

  const tap = useCallback(
    (href: string) => {
      const decoded = decodeKitHref(href);
      if (onLink) {
        onLink(decoded.target);
        return;
      }
      if (decoded.kind === "wiki") void link.follow(`[[${decoded.target}]]`, { from: path });
      else if (decoded.kind === "note") void link.follow(decoded.target);
      else void link.follow(href, { from: path });
    },
    [onLink, path],
  );

  const hold = useCallback(
    (href: string) => {
      if (onLink) return;
      const decoded = decodeKitHref(href);
      if (decoded.kind === "wiki") void link.follow(`[[${decoded.target}]]`, { from: path, choose: true });
      else if (decoded.kind === "note") void link.follow(decoded.target, { choose: true });
      else if (link.parse(href)) void link.follow(href, { choose: true });
    },
    [onLink, path],
  );

  const hrefAt = (e: MouseEvent) => (e.target as Element | null)?.closest?.("a[href]")?.getAttribute("href") ?? null;
  // drawn by the applet's renderLink or renderToken: its own handlers take the tap
  const ownedAt = (e: MouseEvent) => !!(e.target as Element | null)?.closest?.("[data-pa-own]");
  const onClickCapture = (e: MouseEvent) => {
    const href = hrefAt(e);
    if (href === null || ownedAt(e)) return;
    e.preventDefault();
    e.stopPropagation();
    if (href.startsWith("#") && !href.startsWith(WIKI) && !href.startsWith(SHORT)) {
      let anchorId = href.slice(1);
      try { anchorId = decodeURIComponent(anchorId); } catch { /* as written */ }
      document.getElementById(anchorId)?.scrollIntoView();
      return;
    }
    tap(href);
  };

  const wrappedRenderLink = useMemo(
    () =>
      renderLink
        ? ({ href, className: linkClass, children: linkChildren }: RenderLinkProps) => {
            const { target, kind } = decodeKitHref(href);
            return <span data-pa-own="">{renderLink({ href, target, kind, className: linkClass, children: linkChildren })}</span>;
          }
        : undefined,
    [renderLink],
  );

  const wrappedRenderToken = useMemo(
    () =>
      renderToken
        ? (t: InlineTokenMatch) => {
            if (t.kind === SHORT_TOKEN_KIND) {
              if (wrappedRenderLink && t.href) {
                return wrappedRenderLink({ href: t.href, className: "pa-link pa-note-link", children: t.label });
              }
              return t.href ? <a href={t.href} className="pa-link pa-note-link">{t.label}</a> : <span>{t.label}</span>;
            }
            return <span data-pa-own="">{renderToken({ kind: t.kind, raw: t.raw, label: t.label, href: t.href })}</span>;
          }
        : undefined,
    [renderToken, wrappedRenderLink],
  );

  const wrapClass = ["pa-markdown", compact ? "pa-markdown-compact" : "", className].filter(Boolean).join(" ");

  const shortLinkPlugin = useMemo(() => [() => remarkShortLinkUrls(leadsSet)], [leadsSet]);

  return (
    <div
      className={wrapClass}
      onClickCapture={onClickCapture}
      onContextMenuCapture={(e) => { const href = hrefAt(e); if (href === null || onLink || ownedAt(e)) return; e.preventDefault(); hold(href); }}
      onAuxClickCapture={(e) => { if (hrefAt(e) !== null && !ownedAt(e)) e.preventDefault(); }}
    >
      <MarkdownView
        content={source}
        compact={compact}
        breaks={breaks}
        copyCode={copyCode}
        onCopy={copyText}
        resolve={resolve}
        inlineTokens={inlineTokens}
        remarkPlugins={shortLinkPlugin}
        renderLink={wrappedRenderLink}
        renderToken={wrappedRenderToken}
      />
    </div>
  );
});
