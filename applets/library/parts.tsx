// Library: its own parts. A file of the Library applet (applets/library.tsx), imported by path.
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  app, Button, Card, Drawer, Empty, Fields, List, Loading, Note, onBack, onOpen, onShown, Page, Problem,
  ready, Search, still as kitStill, Tabs, toast, useSaved, vault, when, Write,
} from "parachute";
import type { PickedFile } from "parachute";
import { isStill, LibraryRecord, BookFields, QuoteLocator, BlockSelection, LocatedQuote, ParsedQuote, ChapterGroup, BookBundle, OrganizedLibrary, JobUpload, Sending, jobUpload, mb, jobLine, jobPath, HighlightSlice, BOOKS_FOLDER, QUOTES_FOLDER, JOBS_FOLDER, BOOK_FILES, JOB_DO, BOOK_STATUSES, BOOK_KINDS, CONTEXT_LEN, str, num, stripMd, normalizeRef, hasRecordKind, basenameOf, bookTitleOf, chapterDisplayTitle, titleKey, chapterFor, plainLabel, readingBody, cleanPathSegment, readBookFields, extractCoverPath, formatReadingAt, parseReadingAt, formatQuoteBody, parseQuoteBody, makeQuotePath, markdownPreview, FlatDocument, flattenBlocks, blockOffsetToFlat, flatOffsetToBlock, normalizeWithMap, normalizePhrase, createQuoteLocator, suffixMatchScore, prefixMatchScore, locateQuote, buildHighlightRanges, parseQuoteRecord, compareChapters, organizeLibrary, readFolder } from "./helpers";
import { DomBlock, BLOCK_SELECTOR, isFootnoteMarker, clearMarks, collectReadableBlocks, locatorFromSelection, applyMarks } from "./dom";

// ── UI subcomponents ──

export function BookCover({ title, author, url, size = "shelf", want }: {
  title: string; author: string; url?: string; size?: "shelf" | "hero"; want?: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const wantRef = useRef(want);
  wantRef.current = want;
  const wants = !!want;
  useEffect(() => {
    if (url || !wants || !ref.current) return;
    const ask = () => wantRef.current?.();
    if (typeof IntersectionObserver !== "function") { ask(); return; }
    const seen = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { seen.disconnect(); ask(); }
    }, { rootMargin: "200px" });
    seen.observe(ref.current);
    return () => seen.disconnect();
  }, [url, wants]);

  const w = size === "hero" ? 136 : 180;
  const h = size === "hero" ? 204 : 270;
  if (url) {
    return (
      <div className={size === "hero" ? "lib-cover lib-cover-hero" : "lib-cover"}>
        <img src={url} alt={`${title} cover`} width={w} height={h} className="lib-cover-img" />
      </div>
    );
  }
  return (
    <div ref={ref} className={size === "hero" ? "lib-cover lib-cover-hero lib-cover-text" : "lib-cover lib-cover-text"} aria-hidden="true">
      <span className="lib-cover-ornament">❧</span>
      <span className="lib-cover-title">{title}</span>
      {author && <span className="lib-cover-author">{author}</span>}
    </div>
  );
}

/** Memoized chapter prose container: keeps <Note> and its DOM <mark>s untouched while typing in drawers. */
export const ChapterProse = memo(function ChapterProse({
  chapter,
  quotes,
  focusQuoteId,
  targetBlock,
  onLink,
  linkLeads,
  onOpenQuote,
  onSelection,
  onActiveBlock,
}: {
  chapter: LibraryRecord;
  quotes: readonly ParsedQuote[];
  focusQuoteId: string | null;
  targetBlock: number | null;
  onLink: (target: string) => void;
  /** Whether a wikilink leads somewhere in the library; one that doesn't is drawn as its words */
  linkLeads: (target: string) => boolean;
  onOpenQuote: (quoteId: string) => void;
  onSelection: (loc: QuoteLocator | null) => void;
  onActiveBlock: (block: number) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const onSelRef = useRef(onSelection);
  onSelRef.current = onSelection;
  const onBlockRef = useRef(onActiveBlock);
  onBlockRef.current = onActiveBlock;
  const scrolledKey = useRef("");
  // a new body is a new Note (never redrawn under the marks); the marks effect runs on the same change
  // the text as drawn: links one line of plain words, a link to nowhere its words (the same blocks as the body)
  const shown = useMemo(() => readingBody(chapter.body ?? "", linkLeads), [chapter.body, linkLeads]);
  const bodyKey = useMemo(() => {
    const b = shown;
    let h = 5381;
    for (let i = 0; i < b.length; i++) h = ((h * 33) ^ b.charCodeAt(i)) >>> 0;
    return `${chapter.id}|${b.length}|${h}`;
  }, [chapter.id, shown]);

  const quotesSig = useMemo(
    () => quotes.map((q) => `${q.record.id}:${q.text}:${q.block ?? ""}:${q.before}:${q.after}`).join("\n"),
    [quotes],
  );

  // Mark quotes in the rendered <Note> DOM and scroll to focused quote or saved paragraph
  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;
    let raf = 0;
    const run = () => {
      if (!containerRef.current) return;
      const { focusedMark } = applyMarks(containerRef.current, quotes, focusQuoteId);
      const key = `${chapter.id}|${focusQuoteId ?? ""}|${targetBlock ?? ""}`;
      if (scrolledKey.current !== key) {
        if (focusedMark) {
          scrolledKey.current = key;
          focusedMark.scrollIntoView({ behavior: isStill() ? "auto" : "smooth", block: "center" });
        } else if (targetBlock && targetBlock > 1) {
          const blkEl = containerRef.current.querySelector<HTMLElement>(`[data-lib-block="${targetBlock}"]`);
          if (blkEl) {
            scrolledKey.current = key;
            blkEl.scrollIntoView({ behavior: isStill() ? "auto" : "smooth", block: "start" });
          }
        } else {
          scrolledKey.current = key;
        }
      }
    };
    raf = requestAnimationFrame(run);
    return () => {
      cancelAnimationFrame(raf);
      if (containerRef.current) clearMarks(containerRef.current);
    };
  }, [chapter.id, shown, quotesSig, focusQuoteId, targetBlock]); // eslint-disable-line react-hooks/exhaustive-deps

  // Track user text selection cleanly via rAF so selection feels instant
  useEffect(() => {
    let raf = 0;
    const check = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const root = containerRef.current;
        if (!root) return;
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed) {
          onSelRef.current(null);
          return;
        }
        if (!root.contains(sel.anchorNode) && !root.contains(sel.focusNode)) return;
        onSelRef.current(locatorFromSelection(root, sel));
      });
    };
    document.addEventListener("selectionchange", check);
    document.addEventListener("mouseup", check);
    document.addEventListener("touchend", check);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("selectionchange", check);
      document.removeEventListener("mouseup", check);
      document.removeEventListener("touchend", check);
    };
  }, []);

  // Track which paragraph is near the top of the viewport as the reader scrolls (zero React renders)
  useEffect(() => {
    let raf = 0;
    const measure = () => {
      raf = 0;
      const root = containerRef.current;
      if (!root) return;
      const els = Array.from(root.querySelectorAll<HTMLElement>("[data-lib-block]"));
      if (!els.length) return;
      let current = 1;
      for (const el of els) {
        const rect = el.getBoundingClientRect();
        if (rect.bottom > 72) {
          current = Number(el.dataset.libBlock) || 1;
          break;
        }
        current = Number(el.dataset.libBlock) || current;
      }
      onBlockRef.current(current);
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(measure); };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScroll);
    };
  }, [chapter.id]);

  const handleMarkClick = (target: EventTarget | null) => {
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) return;
    const mark = (target as HTMLElement | null)?.closest?.("mark.lib-mark") as HTMLElement | null;
    if (mark?.dataset.quoteId) onOpenQuote(mark.dataset.quoteId);
  };

  return (
    <div
      ref={containerRef}
      className="lib-reader"
      onClick={(e) => handleMarkClick(e.target)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          const mark = (e.target as HTMLElement | null)?.closest?.("mark.lib-mark") as HTMLElement | null;
          if (mark?.dataset.quoteId) {
            e.preventDefault();
            onOpenQuote(mark.dataset.quoteId);
          }
        }
      }}
    >
      <Note
        key={bodyKey}
        id={chapter.id}
        body={shown}
        path={chapter.path}
        tags={chapter.tags}
        fields={chapter.fields}
        onLink={onLink}
      />
    </div>
  );
});

