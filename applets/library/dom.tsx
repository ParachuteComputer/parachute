// Library: the reading view on the DOM. A file of the Library applet (applets/library.tsx), imported by path.
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  app, Button, Card, Drawer, Empty, Fields, List, Loading, Note, onBack, onOpen, onShown, Page, Problem,
  ready, Search, still as kitStill, Tabs, toast, useSaved, vault, when, Write,
} from "parachute";
import type { PickedFile } from "parachute";
import { isStill, LibraryRecord, BookFields, QuoteLocator, BlockSelection, LocatedQuote, ParsedQuote, ChapterGroup, BookBundle, OrganizedLibrary, JobUpload, Sending, jobUpload, mb, jobLine, jobPath, HighlightSlice, BOOKS_FOLDER, QUOTES_FOLDER, JOBS_FOLDER, BOOK_FILES, JOB_DO, BOOK_STATUSES, BOOK_KINDS, CONTEXT_LEN, str, num, stripMd, normalizeRef, hasRecordKind, basenameOf, bookTitleOf, chapterDisplayTitle, titleKey, chapterFor, plainLabel, readingBody, cleanPathSegment, readBookFields, extractCoverPath, formatReadingAt, parseReadingAt, formatQuoteBody, parseQuoteBody, makeQuotePath, markdownPreview, FlatDocument, flattenBlocks, blockOffsetToFlat, flatOffsetToBlock, normalizeWithMap, normalizePhrase, createQuoteLocator, suffixMatchScore, prefixMatchScore, locateQuote, buildHighlightRanges, parseQuoteRecord, compareChapters, organizeLibrary, readFolder } from "./helpers";

// ── DOM block collection, selection capture, and mark rendering ──

export type DomBlock = {
  el: HTMLElement;
  block: number;
  text: string;
  nodes: { node: Text; start: number; end: number }[];
};

export const BLOCK_SELECTOR = "p, h1, h2, h3, h4, h5, h6, li, pre, blockquote, dd, dt, td, th, figcaption";

export function isFootnoteMarker(node: Node): boolean {
  let cur: Node | null = node.nodeType === Node.ELEMENT_NODE ? node : node.parentNode;
  while (cur && cur.nodeType === Node.ELEMENT_NODE) {
    const el = cur as HTMLElement;
    if (el.tagName === "SUP") {
      if (el.classList.contains("footnote-ref") || el.querySelector('a[href^="#user-content-fn"], a[href^="#fn"]')) return true;
    }
    if (el.tagName === "SCRIPT" || el.tagName === "STYLE") return true;
    cur = el.parentNode;
  }
  return false;
}

export function clearMarks(root: HTMLElement) {
  const marks = Array.from(root.querySelectorAll("mark.lib-mark"));
  const parents = new Set<Node>();
  for (const m of marks) {
    const p = m.parentNode;
    if (!p) continue;
    parents.add(p);
    while (m.firstChild) p.insertBefore(m.firstChild, m);
    p.removeChild(m);
  }
  for (const p of parents) p.normalize();
}

export function collectReadableBlocks(root: HTMLElement): DomBlock[] {
  const noteEl = root.querySelector<HTMLElement>(".pa-note") ?? root;
  const candidates = Array.from(noteEl.querySelectorAll<HTMLElement>(BLOCK_SELECTOR))
    .filter((el) => !el.closest("section.footnotes, [data-footnotes]"));

  // each block holds its own words: a list item with a list inside keeps "Rule one", its sub-items are blocks of their own
  const blocks: DomBlock[] = [];
  for (const el of candidates) {
    // a block inside this one is skipped whole: its words are its own block
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => n.nodeType === Node.ELEMENT_NODE
        ? ((n as Element).matches(BLOCK_SELECTOR) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP)
        : NodeFilter.FILTER_ACCEPT,
    });
    const nodes: { node: Text; start: number; end: number }[] = [];
    let text = "";
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const t = n as Text;
      if (!t.nodeValue || isFootnoteMarker(t)) continue;
      const start = text.length;
      text += t.nodeValue;
      nodes.push({ node: t, start, end: text.length });
    }
    if (!text.trim()) continue;
    const blockNum = blocks.length + 1;
    el.dataset.libBlock = String(blockNum);
    blocks.push({ el, block: blockNum, text, nodes });
  }
  return blocks;
}

export function locatorFromSelection(root: HTMLElement, sel: Selection | null): QuoteLocator | null {
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return null;
  const blocks = collectReadableBlocks(root);
  if (!blocks.length) return null;

  let startBlock = 0, startOffset = 0, endBlock = 0, endOffset = 0;
  let foundStart = false;

  for (const blk of blocks) {
    for (const seg of blk.nodes) {
      const len = seg.node.nodeValue?.length ?? 0;
      if (!len) continue;
      let cmpStart = 0;
      let cmpEnd = 0;
      try {
        cmpStart = range.comparePoint(seg.node, 0);
        cmpEnd = range.comparePoint(seg.node, len);
      } catch {
        continue;
      }
      // Entire node before range (both -1) or after range (both 1)
      if (cmpEnd < 0 || cmpStart > 0) continue;

      const localStart = seg.node === range.startContainer ? Math.max(0, Math.min(len, range.startOffset)) : (cmpStart < 0 ? 0 : 0);
      const localEnd = seg.node === range.endContainer ? Math.max(0, Math.min(len, range.endOffset)) : (cmpEnd > 0 ? len : len);
      if (localEnd <= localStart) continue;

      if (!foundStart) {
        startBlock = blk.block;
        startOffset = seg.start + localStart;
        foundStart = true;
      }
      endBlock = blk.block;
      endOffset = seg.start + localEnd;
    }
  }
  if (!foundStart) return null;
  return createQuoteLocator(blocks.map((b) => b.text), { startBlock, startOffset, endBlock, endOffset });
}

export function applyMarks(
  root: HTMLElement,
  quotes: readonly ParsedQuote[],
  focusQuoteId: string | null,
): { focusedMark: HTMLElement | null; blocksCount: number } {
  clearMarks(root);
  const blocks = collectReadableBlocks(root);
  if (!blocks.length) return { focusedMark: null, blocksCount: 0 };

  const { byBlock } = buildHighlightRanges(
    blocks.map((b) => b.text),
    quotes.map((q) => ({ id: q.record.id, text: q.text, block: q.block, before: q.before, after: q.after })),
  );

  let focusedMark: HTMLElement | null = null;
  for (const blk of blocks) {
    const slices = byBlock.get(blk.block);
    if (!slices?.length) continue;
    for (const seg of blk.nodes) {
      const overlapping = slices
        .map((s) => ({ start: Math.max(seg.start, s.start) - seg.start, end: Math.min(seg.end, s.end) - seg.start, ids: s.quoteIds }))
        .filter((s) => s.end > s.start)
        .sort((a, b) => b.start - a.start); // reverse order preserves earlier text-node offsets
      if (!overlapping.length) continue;

      const targetNode = seg.node;
      for (const slice of overlapping) {
        if (slice.end < (targetNode.nodeValue?.length ?? 0)) targetNode.splitText(slice.end);
        const markedText = slice.start > 0 ? targetNode.splitText(slice.start) : targetNode;
        const mark = document.createElement("mark");
        const isFocus = focusQuoteId !== null && slice.ids.includes(focusQuoteId);
        mark.className = isFocus ? "lib-mark lib-mark-focus" : "lib-mark";
        mark.dataset.quoteId = isFocus ? focusQuoteId : slice.ids[0];
        mark.dataset.quoteIds = slice.ids.join(",");
        mark.tabIndex = 0;
        mark.setAttribute("role", "button");
        mark.setAttribute("aria-label", "View marked quote");
        markedText.parentNode?.insertBefore(mark, markedText);
        mark.appendChild(markedText);
        if (isFocus && !focusedMark) focusedMark = mark;
      }
    }
  }
  return { focusedMark, blocksCount: blocks.length };
}

