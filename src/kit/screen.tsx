// The kit's screen parts: what every applet had built for itself (docs/INVENTORY.md), now one each, drawn on the
// theme's tokens and type scale (parts.css), so every applet looks and behaves the same. Like parts.tsx, every export
// is a promise to applets written against it (docs/WRITE-AN-APPLET.md): add with care, never change a prop's meaning.
//   Page      the applet's screen: a column that scrolls, its title in the sky, a way back, two columns (wide), pull to
//             refresh; what you write in pinned at its foot (Write `dock`)
//   Loading   the quiet line while something is read
//   Problem   what went wrong, said once, with Try again
//   Button    a button in the app's look: primary, plain or quiet
//   Tabs      places to switch between in one screen, the one shown marked
//   Search    a search box: Enter (or typing, with `live`) searches; emptying it ends the search
//   Write     a box to write in, and its action: Save, Send (Ctrl or ⌘ Enter; Enter alone in a chat)
//   Record    the microphone button: the app's own recorder, never the applet's
//   toast     a short word after an action ("Saved"), gone by itself
//   voiceNote a recording made a note whose words the hub writes in; useTranscripts waits for them
//   still     whether nothing should move now (reduce-motion, an e-paper screen, Daylight, a still theme)
import { useEffect, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type KeyboardEvent, type ReactNode, type Ref } from "react";
import "./parts.css";
import { createContext, useContext } from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "./icons";
import { still, STILL_DRAG } from "./still";
import { when } from "./when";

type Recording = { bytes: ArrayBuffer; type: string; duration: number; parts?: ArrayBuffer[] };
type Rec = { id: string; updatedAt?: string | null; body_rev?: string | null };
/** What Record hands `onRecorded` when it was given `note`: the note made of it, and how long it was. `again`: its
 *  sound was refused at first and has landed now, from the app's Send again (not a recording just made here). */
type Noted<R extends Rec = Rec> = { note: R; type: string; duration: number; again?: true };
/** Makes a voice note's record: `body` its words for now, `at` when the recording began. */
type MakeNote<R extends Rec = Rec> = (body: string, at: Date) => Promise<R>;
/** Whether the shell can reach the applet's vaults now, and when the oldest copy it answered the applet's reads from
 *  was read (frameKit `reach`, T-679). */
type Reach = { offline: boolean; at: number | null };
type DiarizeOption = boolean | "auto";
type Kit = {
  call?(ns: string, method: string, params?: unknown): Promise<unknown>;
  onFresh?(cb: (what: { vaults: boolean }) => void): () => void;
  onPageRefresh?(cb: () => void): () => void;
  reach?(): Reach;
  onReach?(cb: (r: Reach) => void): () => void;
  onShown?(cb: (on: boolean) => void): () => void;
  voice?: { record(o?: { max_s?: number; note?: MakeNote; transcribe?: boolean; diarize?: DiarizeOption | (() => DiarizeOption | undefined) }): Promise<Recording | (Noted & { parts: number }) | null>;
    onSent?(cb: (s: { note: string; type: string; duration: number }) => void): () => void };
  vault?: {
    getRecord?(ref: string): Promise<Rec | null>;
    attach(id: string, bytes: ArrayBuffer, type: string, o?: { transcribe?: boolean; diarize?: DiarizeOption }): Promise<unknown>;
    updateRecord(id: string, p: { body: string; if_updated_at?: string | null; if_body_rev?: string | null }): Promise<unknown>;
  };
};
const kit = () => (globalThis as unknown as { parachute?: Kit }).parachute;
/** What an error says, short: its message, or the thing itself. */
export const said = (e: unknown) => String((e as { message?: unknown })?.message ?? e ?? "it failed").slice(0, 300);

// ── Page ──

/** "10:42 AM" today, else "Dec 4, 10:42 AM" ("yesterday, 10:42 PM"): when what shows was read. */
function readAt(at: number, now = new Date()): string {
  const t = when.time(at), d = when.short(at, now);
  return d === t ? t : `${d === "Yesterday" || d === "Tomorrow" ? d.toLowerCase() : d}, ${t}`;
}
/** The shell's reach, as it changes: offline, and the age of the copies a page is drawn from (an app before 12-10 says
 *  nothing: online). */
function useReach(): Reach {
  const [r, setR] = useState<Reach>(() => kit()?.reach?.() ?? { offline: false, at: null });
  useEffect(() => {
    const k = kit();
    // what it says now, in case it changed between the first render and this (the frame's ready carries it)
    const now = k?.reach?.();
    if (now) setR((was) => (was.offline === now.offline && was.at === now.at ? was : { offline: !!now.offline, at: now.at ?? null }));
    return k?.onReach?.((next) => setR({ offline: !!next.offline, at: next.at ?? null }));
  }, []);
  return r;
}

const PULL = 64;
/** The applet's screen: one width and margin for every applet, its title in the type scale (with a small `kicker`
 *  above it and `aside` at its right, a button or two), and, with `onRefresh`, pull down at the top to read again.
 *  `back` puts a way back above the title (from a room to the list: `{ label: "Matrix", onPress }`).
 *  `wide` for a page of two columns on a computer (an area: its notes beside its room); `className` is for the
 *  applet's own CSS on what is inside. */
/** Where a page's docked parts go (a Write with `dock`): the strip pinned at the page's foot. */
const Dock = createContext<HTMLElement | null>(null);
/** A frame drawn at its content's height (a page with embeds, an embed) never scrolls itself. */
// (the kit marks such a frame's root `data-sized`, frameKit.ts)
const sizedFrame = () => typeof document !== "undefined" && document.documentElement.hasAttribute("data-sized");
/** Active Page count: marks `<html>` `pa-has-page` without `:has()` (Daylight DC-1 / Chromium <105). */
let pageCount = 0;
/** The titles of the Pages mounted now, by the order they were first drawn (an outer Page before the one inside it): the
 *  shell is told the first one's, so its bar need not say the same name again right above it. */
const pageTitles = new Map<number, string | null>();
let pageSeq = 0;
let pageTitleSent: string | null | undefined;
let pageTitleQueued = false;
function reportPageTitle() {
  if (pageTitleQueued) return;
  pageTitleQueued = true;
  Promise.resolve().then(() => {
    pageTitleQueued = false;
    const first = [...pageTitles.keys()].sort((a, b) => a - b)[0];
    const want = first === undefined ? null : pageTitles.get(first) ?? null;
    if (want === pageTitleSent) return;
    pageTitleSent = want;
    // refused (busy, say): forget it was sent, so the next report tries again
    kit()?.call?.("page", "title", { title: want })?.catch?.(() => { if (pageTitleSent === want) pageTitleSent = undefined; });
  });
}
/** Away this long, the page reads again when it is seen (a glance at another tab reads nothing). */
const AWAY_MS = 10_000;
/** Mounted Pages that accept refresh, in mount order: the last one mounted takes R, the menu's Refresh and the read on waking. */
const refreshPages: number[] = [];
let pageRefreshSent: boolean | undefined;
let pageRefreshQueued = false;
function reportPageRefreshable() {
  if (pageRefreshQueued) return;
  pageRefreshQueued = true;
  Promise.resolve().then(() => {
    pageRefreshQueued = false;
    const want = refreshPages.length > 0;
    if (want === pageRefreshSent) return;
    pageRefreshSent = want;
    kit()?.call?.("page", "refreshable", { canRefresh: want })?.catch?.(() => { if (pageRefreshSent === want) pageRefreshSent = undefined; });
  });
}
const isEditableTarget = (t: EventTarget | null) => {
  const el = t instanceof HTMLElement ? t : null;
  if (!el) return false;
  return !!(el.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])') || el.isContentEditable);
};

export function Page({ title, kicker, aside, back, onRefresh, onReread, wide, start, className, children }: { title?: ReactNode; kicker?: ReactNode; aside?: ReactNode; back?: { label: string; onPress: () => void }; onRefresh?: () => unknown;
  /** read again when nobody asked (the vault's answer differs, the app woke): `onRefresh` when absent. For a page with
   *  words being written in it, which stays quiet then */ onReread?: () => unknown; wide?: boolean;
  /** (every page scrolls now; kept for applets written when pages turned) */ scroll?: boolean;
  /** where it opens each time it is shown: its top (Home), or its foot (a conversation: the newest). Left out, it is
   *  where you left it when you come back. */ start?: "first" | "last"; className?: string; children?: ReactNode }) {
  const [pull, setPull] = useState(0);
  const [busy, setBusy] = useState(false);
  const [pullBusy, setPullBusy] = useState(false);
  // offline and drawn from copies the app kept (T-679): one quiet line says so, and from when
  const reach = useReach();
  const refresh = useRef(onRefresh);
  refresh.current = onRefresh;
  const reread = useRef(onRefresh);
  reread.current = onReread ?? onRefresh;
  const runningRef = useRef(false);
  const on = !!onRefresh;
  const sized = sizedFrame();
  const runRefresh = (fromPull: boolean) => {
    if (runningRef.current) return;
    runningRef.current = true;
    setBusy(true);
    if (fromPull) setPullBusy(true);
    let p: Promise<unknown>;
    try { p = Promise.resolve(refresh.current?.()); } catch (e) { p = Promise.reject(e); }
    void p.catch(() => {}).finally(() => {
      runningRef.current = false;
      setBusy(false);
      setPullBusy(false);
    });
  };
  const runRefreshRef = useRef(runRefresh);
  runRefreshRef.current = runRefresh;
  // a page that reads again on pull is drawn from what the app read before, at once, and read again when the vault's
  // answer differs (frameKit onFresh, T-476); before its own effects read (a layout effect runs first)
  useLayoutEffect(() => (on ? kit()?.onFresh?.(() => { void Promise.resolve().then(() => reread.current?.()).catch(() => {}); }) : undefined), [on]);
  useEffect(() => {
    if (!on) return;
    let start: number | null = null, dist = 0;
    // a frame drawn at its content's height (a page with embeds) never scrolls itself: the page around it does
    const sizedNow = sizedFrame;
    // a touch for something else: in a box being written in, or in a part scrolled away from its own top
    const elsewhere = (t: EventTarget | null) => {
      for (let el = t instanceof Element ? t : null; el && el !== document.body; el = el.parentElement) {
        if (el.matches("textarea, input, select, [contenteditable]") || el.scrollTop > 0) return true;
      }
      return false;
    };
    const down = (e: TouchEvent) => {
      start = !runningRef.current && window.scrollY <= 0 && e.touches.length === 1 && !sizedNow() && !elsewhere(e.target) ? e.touches[0].clientY : null;
      dist = 0;
    };
    const move = (e: TouchEvent) => {
      if (start === null) return;
      if (window.scrollY > 0) { start = null; setPull(0); return; }
      dist = Math.max(0, e.touches[0].clientY - start);
      setPull(Math.min(dist, PULL * 1.6));
    };
    const up = () => {
      if (start === null) return;
      start = null;
      setPull(0);
      if (dist < PULL || runningRef.current) return;
      runRefreshRef.current(true);
    };
    addEventListener("touchstart", down, { passive: true });
    addEventListener("touchmove", move, { passive: true });
    addEventListener("touchend", up);
    addEventListener("touchcancel", up);
    return () => { removeEventListener("touchstart", down); removeEventListener("touchmove", move); removeEventListener("touchend", up); removeEventListener("touchcancel", up); };
  }, [on]);
  // what you write in (a Write with `dock`) is pinned at the page's foot: not in a frame drawn at its content's height,
  // which has no foot of its own (there it sits in place)
  const [dock, setDock] = useState<HTMLElement | null>(null);
  const [docked, setDocked] = useState(false);
  // mark <html> with `pa-has-page` so parts.css and frameCss.ts need no :has() (Chromium <105 / Daylight DC-1)
  useLayoutEffect(() => {
    if (typeof document === "undefined") return;
    pageCount++;
    document.documentElement.classList.add("pa-has-page");
    return () => {
      pageCount = Math.max(0, pageCount - 1);
      if (pageCount === 0) document.documentElement.classList.remove("pa-has-page");
    };
  }, []);
  // tell the shell our root `<Page title>` so the top bar does not duplicate an identical applet heading
  const pageTitleText = !sized && typeof title === "string" ? title.trim() || null : null;
  const pageId = useRef(0);
  if (!pageId.current) pageId.current = ++pageSeq;
  useEffect(() => {
    if (sized) return;
    const id = pageId.current;
    pageTitles.set(id, pageTitleText);
    reportPageTitle();
    return () => { pageTitles.delete(id); reportPageTitle(); };
  }, [sized, pageTitleText]);
  // asked on a computer (T-1720): R (not while typing, nor under a sheet) and Refresh in the app's menu. And read again
  // unasked when the app comes back after a while away, or the network does: quietly, with no sign of it on the button
  useEffect(() => {
    if (!on) return;
    const id = pageId.current;
    refreshPages.push(id);
    reportPageRefreshable();
    const isTop = () => refreshPages[refreshPages.length - 1] === id;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (!isTop()) return;
      if (e.defaultPrevented || e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.isComposing) return;
      if (e.key.toLowerCase() !== "r") return;
      if (isEditableTarget(e.target) || isEditableTarget(document.activeElement)) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"], dialog[open]')) return;
      e.preventDefault();
      runRefreshRef.current(false);
    };
    let hiddenAt: number | null = document.visibilityState === "hidden" ? Date.now() : null, waking = false, cameBack = false;
    const wake = () => {
      if (waking || !isTop()) return;
      waking = true;
      void Promise.resolve().then(() => reread.current?.()).catch(() => {}).finally(() => { waking = false; });
    };
    const onVis = () => {
      if (document.visibilityState === "hidden") { hiddenAt ??= Date.now(); return; }
      const away = hiddenAt === null ? 0 : Date.now() - hiddenAt;
      hiddenAt = null;
      // (still offline: a read would only fail; `online` reads it)
      if ((away >= AWAY_MS || cameBack) && navigator.onLine !== false) { cameBack = false; wake(); }
    };
    const onOnline = () => { if (document.visibilityState === "hidden") cameBack = true; else wake(); };
    const offMenu = kit()?.onPageRefresh?.(() => { if (isTop()) runRefreshRef.current(false); });
    // (on the window, after the applet's own keys on the document: an applet that uses R keeps it)
    window.addEventListener("keydown", onKey);
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("online", onOnline);
    return () => {
      const idx = refreshPages.indexOf(id);
      if (idx >= 0) refreshPages.splice(idx, 1);
      reportPageRefreshable();
      offMenu?.();
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("online", onOnline);
    };
  }, [on]);
  // the page ends above the strip, by its height (it grows as a line grows). Something in the strip marks the page
  // `pa-has-dock`: a class, not :has(), which a WebView older than Chromium 105 (the Daylight DC-1) doesn't read
  useLayoutEffect(() => {
    const main = dock?.parentElement;
    if (!dock || !main || typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(() => { main.style.setProperty("--pa-dock-h", `${dock.offsetHeight}px`); setDocked(dock.firstChild !== null); });
    ro.observe(dock);
    return () => { ro.disconnect(); setDocked(false); };
  }, [dock]);
  // shown again (the app keeps an applet running while the person is elsewhere): a place that opens somewhere opens
  // there, its top (a home) or its foot (a conversation's newest); the first time, too
  useLayoutEffect(() => {
    if (!start || sized) return;
    const root = document.documentElement;
    // at its foot (a conversation): it stays there as more arrives, until the person scrolls up
    let foot = start === "last";
    const to = () => { foot = start === "last"; window.scrollTo(0, foot ? root.scrollHeight : 0); };
    to();
    const off = kit()?.onShown?.((on: boolean) => { if (on) to(); });
    const scrolled = () => { foot = start === "last" && root.scrollHeight - scrollY - innerHeight < 48; };
    const ro = start === "last" && typeof ResizeObserver === "function" ? new ResizeObserver(() => { if (foot) window.scrollTo(0, root.scrollHeight); }) : null;
    // (the window itself shrinking, as the keyboard comes up, keeps the foot too)
    const shrunk = () => { if (foot) window.scrollTo(0, root.scrollHeight); };
    if (ro) { ro.observe(document.body); addEventListener("scroll", scrolled, { passive: true }); addEventListener("resize", shrunk); }
    return () => { if (typeof off === "function") off(); ro?.disconnect(); removeEventListener("scroll", scrolled); removeEventListener("resize", shrunk); };
  }, [start, sized]);
  const showRefreshBtn = on && !sized;
  const hasHead = !!(title || kicker || aside || back);
  return (
    <main className={`pa-page${wide ? " pa-wide" : ""}${docked ? " pa-has-dock" : ""}${className ? ` ${className}` : ""}`} data-start={start}>
      {reach.offline && reach.at !== null && <p className="pa-stale" role="status">Offline · as of {readAt(reach.at)}</p>}
      {on && (pull > 0 || pullBusy) && <div className="pa-pull" style={{ height: pullBusy ? PULL * 0.6 : pull * 0.6 }} role="status">{pullBusy ? "Reading again…" : pull >= PULL ? "Let go to read again" : "Pull to read again"}</div>}
      {(hasHead || showRefreshBtn) && (
        <header className={hasHead ? "pa-page-head" : "pa-page-head pa-page-head-bare"}>
          {hasHead && (
            <div>
              {back && <Button kind="quiet" className="pa-back" onClick={back.onPress}>← {back.label}</Button>}
              {kicker && <p className="pa-kicker">{kicker}</p>}{title && <h1 className="pa-title">{title}</h1>}
            </div>
          )}
          {(aside || showRefreshBtn) && (
            <div className="pa-page-aside">
              {showRefreshBtn && <Button kind="quiet" small icon="refresh" className="pa-refresh" busy={busy} aria-label="Refresh" title="Refresh (R)" onClick={() => runRefresh(false)} />}
              {aside}
            </div>
          )}
        </header>
      )}
      <Dock.Provider value={sized ? null : dock}>{children}</Dock.Provider>
      {!sized && <div className="pa-dock" ref={setDock} />}
    </main>
  );
}

/** What a Pages can be asked to do from code: show a thing, the newest (its foot), where it opens. */
export type PagesHandle = { toElement(el: Element): void; toEnd(): void; toStart(): void };

/** A part of a screen that scrolls on its own (a room's talk, between its head and what you write), filling the room
 *  its box gives it. `start="last"` opens at its foot (the newest) and stays there as more comes in while you are at
 *  the foot; scrolled up to read, a new line doesn't move you. `handle` shows a thing from code (a message a
 *  notification opened). (`name` was a running head's words, when places were pages; it is no longer drawn.) */
export function Pages({ start = "first", handle, className, children }: { start?: "first" | "last"; name?: string; handle?: Ref<PagesHandle | null>; className?: string; children?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null), flow = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    // following the foot: from the start for a conversation, and again whenever the person scrolls back down to it
    let follow = start === "last";
    let lastTop = 0;
    const end = () => { el.scrollTop = el.scrollHeight; lastTop = el.scrollTop; };
    const opening = () => { follow = start === "last"; if (follow) end(); else { el.scrollTop = 0; lastTop = el.scrollTop; } };
    opening();
    const h: PagesHandle = {
      toElement: (t) => { follow = false; const r = t.getBoundingClientRect(), b = el.getBoundingClientRect(); el.scrollTop += r.top - b.top - el.clientHeight / 3; lastTop = el.scrollTop; },
      toEnd: () => { follow = true; end(); },
      toStart: opening,
    };
    if (typeof handle === "function") handle(h); else if (handle) (handle as { current: PagesHandle | null }).current = h;
    const scrolled = () => {
      const atFoot = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
      // Ignore a queued scroll event from our own `end()` when content grew (late image/batch) or the viewport shrank
      // (keyboard) before ResizeObserver ran: scrollTop hasn't moved away from where we put it, so keep following.
      if (!atFoot && follow && Math.abs(el.scrollTop - lastTop) <= 1) return;
      follow = atFoot;
      lastTop = el.scrollTop;
    };
    el.addEventListener("scroll", scrolled, { passive: true });
    // what grows under it (a line arriving, a picture loading, the box shrinking as the keyboard comes up) keeps the foot
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => { if (follow) end(); }) : null;
    ro?.observe(el);
    if (flow.current) ro?.observe(flow.current);
    return () => {
      el.removeEventListener("scroll", scrolled); ro?.disconnect();
      if (typeof handle === "function") handle(null); else if (handle) (handle as { current: PagesHandle | null }).current = null;
    };
  }, [start]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div className={`pa-pages${className ? ` ${className}` : ""}`} ref={box}><div className="pa-pages-flow" ref={flow}>{children}</div></div>;
}

// ── Loading, Problem ──

/** The quiet line while something is read: "Reading…", or what you give it. */
export function Loading({ children }: { children?: ReactNode }) {
  return <p className="pa-loading" role="status">{children ?? "Reading…"}</p>;
}

/** What went wrong: your words, then the error's ("Couldn't read your rooms: offline"), and Try again with `onRetry`. */
export function Problem({ error, onRetry, action, children }: { error?: unknown; onRetry?: () => void; action?: ReactNode; children?: ReactNode }) {
  const why = error === undefined || error === null || error === "" ? "" : said(error);
  // the plain sentence says what failed; the error's own words (an address, a code, the hub's answer) are under Details
  return (
    <div className="pa-problem" role="alert">
      <p>{children ?? why}{typeof children === "string" && !/[.!?…:]$/.test(children.trim()) ? "." : ""}</p>
      {(action || onRetry) && <div className="pa-actions">{action}{onRetry && <Button kind="plain" small onClick={onRetry}>Try again</Button>}</div>}
      {children && why && <details className="pa-problem-why"><summary>Details</summary>{why}</details>}
    </div>
  );
}

// ── Button ──

type ButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type"> & {
  /** primary: the one main action, filled; plain (the default): outlined; quiet: text only */
  kind?: "primary" | "plain" | "quiet";
  small?: boolean;
  /** while its action runs: disabled, and says so to a screen reader */
  busy?: boolean;
  /** optional leading SVG icon */
  icon?: IconName;
};
/** A button in the app's look. */
export function Button({ kind = "plain", small, busy, icon, className, disabled, children, ...rest }: ButtonProps) {
  return <button type="button" {...rest} className={`pa-button pa-${kind}${small ? " pa-small" : ""}${className ? ` ${className}` : ""}`} disabled={disabled || busy} aria-busy={busy || undefined}>{icon && <Icon name={icon} size={small ? 14 : 16} />}{children}</button>;
}

// ── Tabs ──

export type Tab = { key: string; label: ReactNode; count?: number; icon?: IconName };
/** Places to switch between in one screen (a mailbox's Inbox, Later, Sent; a vault of several): the one shown is marked,
 *  a count follows a label ("Inbox · 3"). */
export function Tabs({ label, tabs, current, onChange }: { label: string; tabs: readonly Tab[]; current: string; onChange: (key: string) => void }) {
  const nav = useRef<HTMLElement>(null);
  // which ends have more past them (a fade says so; no bar is drawn): `start` and `end` as the row reads, either way
  const edges = () => {
    const n = nav.current;
    if (!n) return;
    const from = Math.abs(n.scrollLeft);
    const more = [from > 1 ? "start" : "", from + n.clientWidth < n.scrollWidth - 1 ? "end" : ""].filter(Boolean).join(" ");
    if (more) n.dataset.more = more; else delete n.dataset.more;
  };
  // the one shown stays in view on the one line, clear of the fades (scrolled sideways, never the page): when it
  // changes and when the places arrive or change; a count or a font that widens a tab, or the row's width changing,
  // re-places it only while the row is where the kit put it (a scroll the person made is theirs)
  const places = tabs.map((t) => t.key).join("|");
  const counts = tabs.map((t) => `${t.key}:${t.count ?? ""}`).join("|");
  // placed: the row is where keepClear put it, at placedAt, when the row could scroll placedSpan
  const placed = useRef(true), placedAt = useRef(0), placedSpan = useRef(0);
  /** The row's scroll range, as the row reads (scrollLeft runs negative right to left). */
  const range = (n: HTMLElement): [number, number] => { const span = n.scrollWidth - n.clientWidth; return getComputedStyle(n).direction === "rtl" ? [-span, 0] : [0, span]; };
  /** Scroll the row (never the page) so this tab is clear of the fades, at the ends that have one. */
  const keepClear = (on: HTMLElement | null | undefined) => {
    const n = nav.current;
    if (!n || !on) return;
    const [lo, hi] = range(n);
    const FADE = 32, left = n.scrollLeft > lo + 1 ? FADE : 0, right = n.scrollLeft < hi - 1 ? FADE : 0;
    const r = on.getBoundingClientRect(), box = n.getBoundingClientRect();
    if (r.left < box.left + left || r.right > box.right - right) n.scrollLeft += r.left + r.width / 2 - (box.left + box.width / 2);
    placed.current = true;
    placedAt.current = n.scrollLeft;
    placedSpan.current = n.scrollWidth - n.clientWidth;
  };
  const shown = () => nav.current?.querySelector<HTMLElement>('[aria-current="page"]');
  useLayoutEffect(() => { keepClear(shown()); edges(); }, [current, places]);
  // a count that widens a tab (read here too, where a webview has no ResizeObserver)
  useLayoutEffect(() => { if (placed.current) keepClear(shown()); edges(); }, [counts]);
  // the row's width or a tab's changing (a phone turned, a column, the faces loading)
  useEffect(() => {
    const n = nav.current;
    if (!n || typeof ResizeObserver !== "function") return;
    const o = new ResizeObserver(() => { if (placed.current) keepClear(shown()); edges(); });
    o.observe(n);
    n.querySelectorAll(".pa-tab").forEach((t) => o.observe(t));
    return () => o.disconnect();
  }, [places]);
  // a scroll is the person's (a finger, a wheel, a key, a screen reader) unless it is where the kit put the row, or the
  // browser clamping a row whose scroll extent changed (a resize): theirs, the row stays where they put it
  const scrolled = () => {
    const n = nav.current;
    if (n && placed.current) {
      const span = n.scrollWidth - n.clientWidth, [lo, hi] = range(n);
      // a clamp: the extent changed and the row sits pinned at an end of it
      const pinned = Math.abs(n.scrollLeft - lo) <= 1 || Math.abs(n.scrollLeft - hi) <= 1;
      if (Math.abs(span - placedSpan.current) > 0.5 && pinned) { placedAt.current = n.scrollLeft; placedSpan.current = span; }
      else if (Math.abs(n.scrollLeft - placedAt.current) > 1) placed.current = false;
    }
    edges();
  };
  const focused = (el: HTMLElement) => { try { return el.matches(":focus-visible"); } catch { return false; } };
  return (
    // a tab reached from the keyboard is kept clear of the fades too (a tap needs nothing: it chooses, and the row follows)
    <nav className="pa-tabs" aria-label={label} ref={nav} onScroll={scrolled} onFocus={(e) => { if (focused(e.target as HTMLElement)) keepClear(e.target as HTMLElement); }}>
      {tabs.map((t) => <button key={t.key} type="button" className="pa-tab" aria-current={t.key === current ? "page" : undefined} onClick={() => onChange(t.key)}>{t.icon && <Icon name={t.icon} size={16} />}{t.label}{t.count ? ` · ${t.count}` : ""}</button>)}
    </nav>
  );
}

// ── Search ──

/** A search box. Enter searches (or each pause in typing, with `live` ms); emptying it searches for "" (the search
 *  is over). Keeps its own text unless `value` is given. */
export function Search({ label, placeholder, value, onChange, onSearch, live }: { label: string; placeholder?: string; value?: string; onChange?: (v: string) => void; onSearch: (term: string) => void; live?: number }) {
  const [own, setOwn] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const text = value ?? own;
  const go = useRef(onSearch);
  go.current = onSearch;
  // what was last searched: a pause in typing searches only for something new (Enter always searches)
  const last = useRef((value ?? "").trim());
  const search = (t: string) => { last.current = t.trim(); go.current(last.current); };
  useEffect(() => {
    if (live === undefined) return;
    const t = setTimeout(() => { if (text.trim() !== last.current) search(text); }, Math.max(0, live));
    return () => clearTimeout(t);
  }, [text, live]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (v: string) => { if (value === undefined) setOwn(v); onChange?.(v); if (!v.trim() && live === undefined && last.current) search(""); };
  const clear = () => {
    if (value === undefined) setOwn("");
    onChange?.("");
    if (last.current) search("");
    inputRef.current?.focus();
  };
  const clears = text !== "" && (value === undefined || !!onChange);
  return (
    <div className={clears ? "pa-search pa-search-clears" : "pa-search"}>
      <Icon name="search" size={16} className="pa-search-icon" />
      <input ref={inputRef} className="pa-search-input" type="search" aria-label={label} placeholder={placeholder ?? label} value={text} enterKeyHint="search"
        onChange={(e) => set(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229) { e.preventDefault(); search(text); } }} />
      {clears && (
        <button type="button" className="pa-search-clear" aria-label={`Clear ${label}`} onClick={clear}>
          <Icon name="x" size={14} />
        </button>
      )}
    </div>
  );
}

// ── Write ──

/** A box to write in. `onSend` is its action (the button `send` names, or Ctrl/⌘ Enter; with `enter="send"`, as in a
 *  chat, Enter alone on a computer, Shift Enter a new line). Buttons of your own (`children`) sit beside the action. `line` lays
 *  it out as one line that grows as it is written in (a chat's composer). `onEscape`: Escape in the box (leave writing).
 *  The text is yours (`value`, `onChange`): keep a draft with useSaved. No form submits (a sealed frame has none). */
export function Write({ label, labelled, value, onChange, placeholder, onSend, send = "Save", sendLabel, canSend, busy, enter = "newline", line, dock, maxLength, inputRef, onKeyDown, onEscape, children }: {
  /** pinned at the page's foot, where a chat keeps its box: always in reach as the page scrolls under it */ dock?: boolean;
  label: string; /** the label shown above the box, as a Field's (else it is only said to a screen reader) */ labelled?: boolean; value: string; onChange: (v: string) => void; placeholder?: string;
  onSend?: () => void | Promise<unknown>; send?: ReactNode; /** what a screen reader calls the action, when `send` is short */ sendLabel?: string;
  /** whether there is something to send (a file with no words); else, whether there are words */ canSend?: boolean; busy?: boolean; enter?: "newline" | "send"; line?: boolean;
  maxLength?: number; inputRef?: Ref<HTMLTextAreaElement>; onKeyDown?: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
  /** Escape in the box (not while an input method is composing): leave writing, close the box */ onEscape?: () => void; children?: ReactNode;
}) {
  const own = useRef<HTMLTextAreaElement | null>(null);
  const setRef = (el: HTMLTextAreaElement | null) => {
    own.current = el;
    if (typeof inputRef === "function") inputRef(el); else if (inputRef) (inputRef as { current: HTMLTextAreaElement | null }).current = el;
  };
  // a line grows with what is in it, up to a few lines, then scrolls
  useEffect(() => { const el = own.current; if (!line || !el) return; el.style.height = "auto"; el.style.height = `${Math.min(el.scrollHeight + 2, 9 * 24)}px`; }, [value, line]);
  const something = canSend ?? !!value.trim();
  const can = !!onSend && !busy && something;
  const keys = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    onKeyDown?.(e);
    if (!e.defaultPrevented && onEscape && e.key === "Escape" && !e.nativeEvent.isComposing) { e.preventDefault(); onEscape(); return; }
    if (e.defaultPrevented || e.key !== "Enter" || e.nativeEvent.isComposing || e.keyCode === 229) return;
    // a chat's Enter sends on a computer; on a touch screen it is a new line, and the button sends
    const sends = (enter === "send" && !e.shiftKey && !matchMedia("(pointer: coarse)").matches) || e.metaKey || e.ctrlKey;
    if (!sends) return;
    e.preventDefault();
    if (can) void onSend!();
  };
  const id = useId();
  const box = <textarea ref={setRef} id={id} className="pa-write-box" aria-label={labelled && !line ? undefined : label} placeholder={placeholder} value={value} maxLength={maxLength} rows={line ? 1 : undefined}
    onChange={(e) => onChange(e.target.value)} onKeyDown={keys} />;
  const action = onSend && <Button kind="primary" className="pa-write-send" busy={busy} disabled={!something} aria-label={sendLabel} onClick={() => void onSend()}>{send}</Button>;
  const docked = useContext(Dock);
  if (line) { const el = <div className="pa-write pa-line">{children}{box}{action}</div>; return dock && docked ? createPortal(el, docked) : el; }
  const el = <div className="pa-write">{labelled && <label className="pa-field-label" htmlFor={id}>{label}</label>}{box}{(action || children) && <div className="pa-write-row">{action}{children}</div>}</div>;
  return dock && docked ? createPortal(el, docked) : el;
}

// ── Record ──

/** The microphone button. A tap opens the app's own recorder, recording (the applet never touches the microphone; it needs
 *  `reach: [voice]`); `onRecorded` gets what was recorded on Send, nothing on Cancel. A failure is said as a toast. While
 *  the recorder is up the applet still takes taps (it scrolls beside it): this button shows it is on, and another tap on
 *  it changes nothing. It records for as long as the person does.
 *
 *  With `note` it is a voice note: `note(body, at)` makes the record your way (its path is yours) with `body` as its
 *  words for now and `at` when the recording began, and the hub writes the words into it. A long one is sent while it records, so its words are mostly there
 *  by Send (a vault that transcribes long audio itself takes it as one file on Send); `onRecorded` then gets `{ note, type, duration }`. */
export function Record<R extends Rec = Rec>(props: {
  note: MakeNote<R>; onRecorded?: (r: Noted<R>) => void | Promise<unknown>; transcribe?: boolean; diarize?: DiarizeOption; children?: ReactNode; max_s?: number; disabled?: boolean;
  kind?: ButtonProps["kind"]; small?: boolean; label?: string;
} | {
  note?: undefined; onRecorded: (r: Recording) => void | Promise<unknown>; transcribe?: undefined; diarize?: undefined; children?: ReactNode; max_s?: number; disabled?: boolean;
  kind?: ButtonProps["kind"]; small?: boolean; label?: string;
}) {
  const { children, max_s, disabled, kind = "plain", small, label } = props;
  const transcribe = props.note ? props.transcribe !== false : true;
  // read when the note is made, not when the recording began: what it is for (Capture's mode) may change meanwhile
  const diarize = useRef<DiarizeOption | undefined>(undefined);
  diarize.current = props.note ? props.diarize : undefined;
  const [busy, setBusy] = useState(false);
  const [on, setOn] = useState(false);
  const open = useRef(false);
  const tap = async () => {
    if (open.current) return;
    const v = kit()?.voice;
    if (!v) { toast("This Parachute can't record here.", { error: true }); return; }
    let r: Recording | (Noted & { parts: number }) | null;
    const note = props.note;
    const began = new Date();
    open.current = true; setOn(true);
    try { r = await v.record({ ...(max_s ? { max_s } : {}), ...(note ? { note, ...(transcribe ? {} : { transcribe: false }), diarize: () => diarize.current } : {}) }); } catch (e) { toast(notSent(e, !!note), { error: true }); return; } finally { open.current = false; setOn(false); }
    if (!r) return;
    setBusy(true);
    try {
      if (!note) await props.onRecorded(r as Recording);
      else {
        // one part: made a note here, as ever; longer: made and sent while it recorded
        const made = "note" in r ? { note: r.note as R, type: r.type, duration: r.duration } : { note: await voiceNote(r, (body) => note(body, began), { transcribe, ...(diarize.current !== undefined ? { diarize: diarize.current } : {}) }), type: r.type, duration: r.duration };
        await props.onRecorded?.(made);
      }
    } catch (e) { toast(notSent(e, true), { error: true }); } finally { setBusy(false); }
  };
  // a recording kept after its send was refused, sent again (the app's Send again) and on its note now: finished as on
  // Send, so the applet files it its way (Capture: into its mode's folder)
  const recordedRef = useRef(props.onRecorded);
  recordedRef.current = props.onRecorded;
  const forNote = !!props.note;
  useEffect(() => {
    const v = kit();
    if (!forNote || !v?.voice?.onSent) return;
    return v.voice.onSent((s) => {
      void (async () => {
        const rec = await kit()?.vault?.getRecord?.(s.note).catch(() => null);
        if (rec) await (recordedRef.current as ((r: Noted) => unknown) | undefined)?.({ note: rec, type: s.type, duration: s.duration, again: true });
      })().catch((e) => toast(`Not filed: ${said(e)}`, { error: true }));
    });
  }, [forNote]);
  return <Button kind={kind} small={small} className="pa-record" busy={busy} disabled={disabled} aria-pressed={on || undefined} aria-label={label ?? "Record"} onClick={() => void tap()}>{children ?? "Record"}</Button>;
}

/** What a recording that didn't reach the applet's note says: a voice note the vault refused is kept on the device (the
 *  frame kit marks it `kept`), at the foot of the screen with Send again, so it says so rather than "Not saved". */
const notSent = (e: unknown, note: boolean) => ((e as { kept?: unknown } | null)?.kept
  ? `Not sent: ${said(e).replace(/\.$/, "")}. It is kept on this device: ${(e as { sendAgain?: unknown }).sendAgain ? "send it again" : "save a copy"} below.`
  : `Not ${note ? "saved" : "recorded"}: ${said(e)}`);

// ── voice notes ──

/** The hub's marker in a voice note while its words are on their way (the hub puts them in its place); a long one has
 *  one a part, "_Transcript pending (part 2)._", a space apart, so its words read as one. */
const PENDING = "_Transcript pending._";
const PENDING_ANY = /_Transcript pending(?: \(part \d+\))?\._/;
/** A recording made a note: `create(body)` makes the record your way (its path is yours), then the recording is
 *  attached with transcription asked. If it can't be attached, the note says so rather than wait for words that won't
 *  come, and this throws. Resolves the record. */
export async function voiceNote<R extends Rec>(recording: Recording, create: (body: string) => Promise<R>, opts?: { transcribe?: boolean; diarize?: DiarizeOption }): Promise<R> {
  const v = kit()?.vault;
  if (!v) throw new Error("no vault here");
  const askTranscribe = opts?.transcribe !== false;
  const diarize = opts?.diarize;
  const attachOpts = { transcribe: askTranscribe, ...(diarize !== undefined ? { diarize } : {}) };
  // one file, however long (`bytes`: a long one's parts are for a place that takes sound a part at a time). A long one
  // made a note is better given to Record's `note`, whose words come while it records
  const made = await create(askTranscribe ? PENDING : "");
  const queued = made as R & { waiting?: boolean; queuedId?: string };
  const qa = (v as typeof v & { queueAttach?: (id: string, bytes: ArrayBuffer, type: string, o?: { transcribe?: boolean; diarize?: DiarizeOption; after?: string[] }) => Promise<unknown> }).queueAttach;
  if (queued.waiting) {
    if (typeof qa !== "function") throw new Error("this Parachute can't queue audio yet");
    await qa(made.id, recording.bytes, recording.type, { ...attachOpts, ...(queued.queuedId ? { after: [queued.queuedId] } : {}) });
    return made;
  }
  try { await v.attach(made.id, recording.bytes, recording.type, attachOpts); } catch (e) {
    const isOff = (typeof navigator !== "undefined" && navigator.onLine === false)
      || /\b50[234]\b|failed to fetch|networkerror|network error|offline|timed? ?out|unreachable|load failed/i.test(String((e as { message?: unknown })?.message ?? e));
    if (isOff && typeof qa === "function") {
      // (kept for later when it can be; when even that fails, the note says so, as before)
      const kept = await qa(made.id, recording.bytes, recording.type, attachOpts).then(() => true, () => false);
      if (kept) return Object.assign({}, made, { waiting: true }) as R;
    }
    await v.updateRecord(made.id, { body: "_The recording couldn't be attached._", if_updated_at: made.updatedAt ?? undefined, ...(made.body_rev ? { if_body_rev: made.body_rev } : {}) }).catch(() => {});
    throw e;
  }
  return made;
}

/** While a voice note waits for its words: `reload` every 10 seconds, twelve times, not for ever. `say(body)` is the
 *  line to show under a note still waiting (or null), `strip(body)` the note's text without the marker, and `again()`
 *  starts the count over (after a new recording, or a "Check again" by hand). `stalled`: the count ran out with a note
 *  still waiting (no more reads by themselves): show a way to check again, which calls `again()` and reads once. */
export function useTranscripts(bodies: readonly (string | null | undefined)[], reload: () => unknown, { every = 10_000, times = 12 } = {}) {
  const [looks, setLooks] = useState(0);
  const waiting = bodies.some((b) => PENDING_ANY.test(b ?? ""));
  const again = useRef(reload);
  again.current = reload;
  const key = bodies.join("\u0000");
  useEffect(() => {
    if (!waiting || looks >= times) return;
    const t = setTimeout(() => { setLooks((n) => n + 1); void Promise.resolve().then(() => again.current()).catch(() => {}); }, every);
    return () => clearTimeout(t);
  }, [waiting, looks, key]); // eslint-disable-line react-hooks/exhaustive-deps
  return {
    say: (body: string | null | undefined) => (PENDING_ANY.test(body ?? "") ? (looks >= times ? "No words yet: still transcribing, or this Parachute doesn't transcribe" : "Transcribing…") : null),
    strip: (body: string | null | undefined) => (body ?? "").replace(/ ?_Transcript pending(?: \(part \d+\))?\._/g, "").trim(),
    again: () => setLooks(0),
    stalled: waiting && looks >= times,
  };
}

// ── toast ──

/** When what an element is doing now (its transitions, its animations) has run: at once when nothing moves (reduce
 *  motion, a still theme), never later than `most` ms (a frame out of sight may not run them). Never waits on
 *  transitionend, which a time of 0 never sends. */
export function settled(el: Element, most = 1000): Promise<void> {
  void getComputedStyle(el).opacity; // the change just made is styled now, so what it starts is there to wait for
  const running = typeof el.getAnimations === "function" ? el.getAnimations({ subtree: true }) : [];
  if (!running.length) return Promise.resolve();
  return Promise.race([Promise.all(running.map((a) => a.finished.catch(() => {}))).then(() => {}), new Promise<void>((r) => setTimeout(r, most))]);
}
export { still, STILL_DRAG } from "./still";
/** Into its place: drawn first as it starts (`data-state="before"`), then, the same moment, moved to "open", so the
 *  change is a transition (which a newer change can take over from where it is). */
export function arrive(el: HTMLElement) {
  el.dataset.state = "before";
  void el.getBoundingClientRect();
  el.dataset.state = "open";
}

let host: HTMLElement | null = null;
let latest: HTMLElement | null = null;
/** How each toast on screen goes away (its timer and listeners with it). */
const goes = new WeakMap<HTMLElement, () => void>();
/** A swipe this far down (px), or this fast (px/ms), puts a toast away (Sonner's numbers). */
const SWIPE = 45, FLICK = 0.11;
/** A short word after an action, at the foot of the screen, gone by itself (an error stays longer, in the danger
 *  colour). A screen reader says it. One at a time: a new one takes the place of the last. It rises into place and goes
 *  back down; its time stops while a pointer is on it, a finger holds it, or the app is out of sight, and a tap or a
 *  swipe down puts it away at once (so it is never in the way of what is under it for more than a tap). */
export function toast(text: string, { error = false }: { error?: boolean } = {}) {
  if (typeof document === "undefined") return;
  const fresh = !host || !host.isConnected;
  if (fresh) {
    host = document.createElement("div");
    host.className = "pa-toasts";
    host.setAttribute("role", "status");
    document.body.appendChild(host);
  }
  const p = document.createElement("p");
  p.className = error ? "pa-toast pa-toast-error" : "pa-toast";
  p.textContent = String(text).slice(0, 300);
  const into = host!;
  latest = p;
  // its time: running unless something holds it (a pointer on it, a finger, the app out of sight)
  let left = error ? 7000 : 3500, since = 0, timer = 0, done = false;
  const holds = new Set<string>();
  const go = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", seen);
    p.dataset.state = "gone";
    p.setAttribute("aria-hidden", "true"); // the live region says only the one that stays
    void settled(p).then(() => p.remove());
  };
  goes.set(p, go);
  const hold = (why: string) => {
    if (!holds.size && since) { clearTimeout(timer); left = Math.max(1000, left - (Date.now() - since)); since = 0; }
    holds.add(why);
  };
  const free = (why: string) => {
    holds.delete(why);
    if (!holds.size && !since && !done) { since = Date.now(); timer = window.setTimeout(go, left); }
  };
  function seen() { if (document.hidden) hold("hidden"); else free("hidden"); }
  p.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") hold("pointer"); });
  p.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") free("pointer"); });
  // a swipe down: it follows the finger 1:1; upward it only gives a little; let go far or fast enough, or tap it, and it
  // goes (still: it doesn't follow, and 48 px down puts it away at once)
  let y0: number | null = null, t0 = 0, dy = 0, moved = 0, calm = false;
  p.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || done) return;
    y0 = e.clientY; t0 = e.timeStamp; dy = 0; moved = 0; calm = still();
    p.setPointerCapture?.(e.pointerId);
    hold("finger");
  });
  p.addEventListener("pointermove", (e) => {
    if (y0 === null) return;
    const d = e.clientY - y0;
    moved = Math.max(moved, Math.abs(d));
    // still: it doesn't follow the finger; far enough down, it goes at once
    if (calm) { dy = d; if (d >= STILL_DRAG) { y0 = null; go(); } return; }
    dy = d >= 0 ? d : d / (1.5 + Math.abs(d) / 20);
    p.dataset.swiping = "";
    p.style.setProperty("--pa-swipe", `${dy}px`);
  });
  const up = (e: PointerEvent) => {
    if (y0 === null) return;
    y0 = null;
    delete p.dataset.swiping;
    const fast = dy / Math.max(1, e.timeStamp - t0) > FLICK;
    if (e.type === "pointerup" && (moved < 6 || dy >= SWIPE || (dy > 4 && fast))) { go(); return; }
    p.style.setProperty("--pa-swipe", "0px");
    free("finger");
  };
  p.addEventListener("pointerup", up);
  p.addEventListener("pointercancel", up);
  // a live region a screen reader has only just met says nothing: the words go in a moment after it is there (and a
  // newer toast meanwhile goes instead)
  const show = () => {
    if (latest !== p) return;
    for (const was of Array.from(into.children) as HTMLElement[]) if (was !== p) (goes.get(was) ?? (() => was.remove()))();
    into.appendChild(p);
    arrive(p);
    document.addEventListener("visibilitychange", seen);
    seen();
  };
  if (fresh) setTimeout(show, 50); else show();
}
