// The parts that give a screen its shape (Kit v2.5, level 24; docs/design/2026-12-19-deep-customization-and-applet-craft.md
// §7.1a): the level between a page's title and a list's label, the one thing a screen is about, a message in the flow of
// the page, and a record's facts to read. Each is drawn on the theme's tokens only (parts.css, "Compose"), so it follows
// the person's look; a tone always comes with words or an icon, and in Daylight a tint is paper with a 2px ink rule.
// A promise to applets: add with care, never change a prop's meaning.
//   Section  a titled group: a heading (an <h2>) with a quiet line and an action at its right
//   Lead     the one thing this screen is about: a figure in the display face, its name, a line, its actions
//   Callout  something to know or to do, in the flow of the page: a tone's fill, an edge, an icon, one action
//   Facts    a record's facts to read, label over value, one to three across
// Level 25 (§7.1b), the structures:
//   Board    columns of cards: side by side on a computer, a column a screen on a phone; a card moves by its "Move to…"
//            drawer or by Shift and an arrow key, never by a drag
//   Timeline what happened, in order, under each day's heading, on a line with a mark per item
//   Month    a month's days as a grid: a count a day, today outlined, the arrow keys to walk it
import { Fragment, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Icon, type IconName } from "./icons";
import { Button } from "./screen";
import { Drawer } from "./drawer";
import { List } from "./parts";
import { Tag } from "./parts-figures";
import { when } from "./when";
import type { Tone } from "./parts-v2";
import "./parts.css";

const has = (x: ReactNode) => x !== undefined && x !== null && x !== false && x !== "";

/** A titled group of the screen: its `title` (an <h2>, at the head size; `display` in the display face), a quiet `note`
 *  under it, and `aside` (an action, a count) at its right. A box inside a box is almost always a Section instead. */
export function Section({ title, note, aside, display, children }: { title: ReactNode; note?: ReactNode; aside?: ReactNode; display?: boolean; children?: ReactNode }) {
  const id = useId();
  return (
    <section className="pa-section" aria-labelledby={id}>
      <div className="pa-section-head">
        <div className="pa-section-words">
          <h2 className={display ? "pa-section-title pa-section-display" : "pa-section-title"} id={id}>{title}</h2>
          {has(note) && <p className="pa-section-note">{note}</p>}
        </div>
        {has(aside) && <div className="pa-section-aside">{aside}</div>}
      </div>
      {children}
    </section>
  );
}

/** The one thing this screen is about, first: a `value` in the display face (a figure, a word), its `title`, a `kicker`
 *  over it, a `note` under it, `actions` (Buttons) and a `media` beside the figure (on a phone too; the note and the
 *  actions go under both). On the accent's tint, or a `tone`'s; in Daylight, paper with a 2px rule. `plain`: no
 *  surface, on the page itself with a rule under it (a `tone` is then an edge at its start). One per screen. */
export function Lead({ kicker, title, value, note, tone, media, actions, plain }: { kicker?: ReactNode; title: ReactNode; value?: ReactNode; note?: ReactNode; tone?: Tone; media?: ReactNode; actions?: ReactNode; plain?: boolean }) {
  const id = useId();
  const cls = ["pa-lead", tone && (tone !== "accent" || plain) && `pa-lead-${tone}`, has(media) && "pa-lead-has-media", plain && "pa-lead-plain"].filter(Boolean).join(" ");
  // (with media: the rows the media stands beside, the kicker, the title and the figure that are there)
  const head = 1 + (has(kicker) ? 1 : 0) + (has(value) ? 1 : 0);
  return (
    <section className={cls} aria-labelledby={id} style={has(media) ? { ["--pa-lead-head" as string]: head } : undefined}>
      <div className="pa-lead-words">
        {has(kicker) && <p className="pa-lead-kicker">{kicker}</p>}
        <h2 className="pa-lead-title" id={id}>{title}</h2>
        {has(value) && <p className="pa-lead-value">{value}</p>}
        {has(note) && <p className="pa-lead-note">{note}</p>}
        {has(actions) && <div className="pa-actions pa-lead-actions">{actions}</div>}
      </div>
      {has(media) && <div className="pa-lead-media">{media}</div>}
    </section>
  );
}

const CALLOUT_ICON: Record<Tone, IconName> = { neutral: "info", info: "info", accent: "sparkles", success: "check-circle", warning: "alert-circle", danger: "alert-circle" };

/** Something to know, or to do, in the flow of the page (not a toast, not an error screen): a `tone`'s fill with an edge
 *  and an `icon` (the tone's own unless given), a `title`, its words, and one `action`. A note to a screen reader. */
export function Callout({ tone = "info", icon, title, action, children }: { tone?: Tone; icon?: IconName; title?: ReactNode; action?: { label: string; onPress: () => void }; children?: ReactNode }) {
  return (
    <div className={`pa-callout pa-callout-${tone}`} role="note">
      <span className="pa-callout-icon" aria-hidden="true"><Icon name={icon ?? CALLOUT_ICON[tone] ?? "info"} size={18} /></span>
      <div className="pa-callout-words">
        {has(title) && <p className="pa-callout-title">{title}</p>}
        {has(children) && <div className="pa-callout-body">{children}</div>}
      </div>
      {action && <Button small className="pa-callout-action" onClick={action.onPress}>{action.label}</Button>}
    </div>
  );
}

/** A record's facts, to read (label over value), denser than Fields, which is for changing them: one to three across
 *  (two from 640px by default), each with an optional `icon`. A <dl>. */
export function Facts({ items, columns }: { items: readonly { label: ReactNode; value: ReactNode; icon?: IconName }[]; columns?: 1 | 2 | 3 }) {
  const cols = columns === 1 || columns === 3 ? columns : 2;
  return (
    <dl className="pa-facts" data-cols={cols}>
      {items.map((f, i) => (
        <div className="pa-fact" key={i}>
          <dt>{f.icon && <Icon name={f.icon} size={14} />}{f.label}</dt>
          <dd>{has(f.value) ? f.value : "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Words for something drawn (a title may be a node): itself when it is words, else `or`. */
const words = (x: ReactNode, or: string) => (typeof x === "string" || typeof x === "number" ? String(x) : or);
const toned = (base: string, tone?: Tone) => (tone && tone !== "neutral" ? `${base} ${base}-${tone}` : base);

export type BoardItem = { key: string; title: ReactNode; meta?: ReactNode; tags?: readonly ReactNode[]; tone?: Tone; onPress?: () => void };
export type BoardColumn = { key: string; title: ReactNode; tone?: Tone; items: readonly BoardItem[] };
const MOVE_KEYS = "Shift+ArrowLeft Shift+ArrowRight";

/** A focus waiting to be put back (after a move an applet makes later) is let go when the person points anywhere,
 *  even at words that take no focus: they have moved on. */
function useLetGoOnPointer(want: { current: unknown }) {
  useEffect(() => {
    const go = () => { want.current = null; };
    document.addEventListener("pointerdown", go, true);
    return () => document.removeEventListener("pointerdown", go, true);
  }, [want]);
}

/** Stages of work as columns of cards (to do, doing, done): side by side from 960px, and on a phone each column most of
 *  the screen's width, snapping as it scrolls, its edge fading where there are more to the side. A column is its title
 *  over a rule (a `tone`'s colour), with no box of its own. A card is `{ key, title, meta?, tags?, tone?, onPress? }`
 *  (`tone`: an edge in a status's colour, said in its words too; `onPress`: the whole card is one button). With `onMove(itemKey, toColumn)` each card has a Move button that opens a drawer of the
 *  columns, and Shift with the left or right arrow moves the focused card one column over; the card keeps the focus and
 *  a screen reader hears where it went. No drag in this version. Daylight: ink rules under the column titles (level 25). */
export function Board({ label, columns, onMove }: { label: string; columns: readonly BoardColumn[]; onMove?: (itemKey: string, toColumn: string) => void }) {
  const id = useId();
  const root = useRef<HTMLElement | null>(null);
  const cols = useRef<HTMLDivElement | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  // where the columns go on past the edge (a phone, a narrow window): "start", "end", both or none, for the fade
  useEffect(() => {
    const el = cols.current;
    if (!el) return;
    const mark = () => {
      const more = [el.scrollLeft > 1 && "start", el.scrollLeft + el.clientWidth < el.scrollWidth - 1 && "end"].filter(Boolean).join(" ");
      if (el.dataset.more !== more) { if (more) el.dataset.more = more; else delete el.dataset.more; }
    };
    mark();
    el.addEventListener("scroll", mark, { passive: true });
    const seen = typeof ResizeObserver === "function" ? new ResizeObserver(mark) : null;
    seen?.observe(el);
    return () => { el.removeEventListener("scroll", mark); seen?.disconnect(); };
  }, [columns.length]);
  const [said, setSaid] = useState("");
  // (the same words twice are told twice: a space that can't be seen makes them new to the live region)
  const say = (t: string) => setSaid((was) => (was === t ? `${t}\u00a0` : t));
  // the card just moved: drawn again wherever it lands, it takes the focus back (on the same control it had). It
  // waits while the card is still in its old column (`onMove` may answer later), and is let go once the card is gone,
  // or the person has gone on to something else (the focus off the control they moved it from, or a click anywhere).
  const refocus = useRef<{ key: string; move: boolean; from: string; had: Element | null } | null>(null);
  useLetGoOnPointer(refocus);
  useEffect(() => {
    const want = refocus.current;
    if (!want || !root.current) return;
    const a = document.activeElement;
    if (a && a !== document.body && a !== want.had && !root.current.contains(a)) { refocus.current = null; return; }
    const card = [...root.current.querySelectorAll<HTMLElement>("[data-pa-item]")].find((el) => el.dataset.paItem === want.key);
    const col = card?.closest<HTMLElement>("[data-pa-col]")?.dataset.paCol;
    if (card && col === want.from) return;
    refocus.current = null;
    if (!card) return;
    const to = (want.move ? card.querySelector<HTMLElement>(".pa-board-move") : null) ?? card.querySelector<HTMLElement>(".pa-board-hit, .pa-board-move");
    to?.focus({ preventScroll: true });
    card.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  });
  const focusMoved = (e: { target: EventTarget }) => {
    const want = refocus.current, el = e.target as HTMLElement;
    if (want && el !== want.had && el.closest?.("[data-pa-item]")?.getAttribute("data-pa-item") !== want.key) refocus.current = null;
  };
  // (and the focus gone out of the board altogether: no focus event reaches it, only this)
  const focusLeft = (e: { relatedTarget: EventTarget | null }) => {
    const want = refocus.current, to = e.relatedTarget as Node | null;
    if (want && to && to !== want.had && !root.current?.contains(to)) refocus.current = null;
  };
  const where = (item: string) => columns.findIndex((c) => c.items.some((i) => i.key === item));
  const move = (item: BoardItem, to: BoardColumn, viaMoveButton: boolean) => {
    const from = columns[where(item.key)];
    if (!onMove || !from) return;
    refocus.current = { key: item.key, move: viaMoveButton, from: from.key, had: document.activeElement };
    onMove(item.key, to.key);
    say(`Moved ${words(item.title, "the card")} to ${words(to.title, to.key)}.`);
  };
  const keys = (e: KeyboardEvent, item: BoardItem) => {
    if (!onMove || !e.shiftKey || e.altKey || e.ctrlKey || e.metaKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
    const from = where(item.key), to = from + (e.key === "ArrowRight" ? 1 : -1);
    e.preventDefault();
    if (from < 0 || to < 0 || to >= columns.length) { say(`${words(item.title, "The card")} is in the ${to < 0 ? "first" : "last"} column.`); return; }
    move(item, columns[to], (e.target as HTMLElement).classList.contains("pa-board-move"));
  };
  const canMove = !!onMove && columns.length > 1;
  const open = moving === null ? null : columns.flatMap((c) => c.items).find((i) => i.key === moving) ?? null;
  const openAt = open ? where(open.key) : -1;
  return (
    <section className="pa-board" aria-label={label} ref={root} onFocusCapture={focusMoved} onBlurCapture={focusLeft}>
      <div className="pa-board-cols" ref={cols}>
        {columns.map((c, ci) => (
          <section key={c.key} className={toned("pa-board-col", c.tone)} aria-labelledby={`${id}-c${ci}`} data-pa-col={c.key}>
            <div className="pa-board-head">
              <h3 className="pa-board-title" id={`${id}-c${ci}`}>{c.title}</h3>
              <span className="pa-board-count">{c.items.length}</span>
            </div>
            {c.items.length ? (
              <ul className="pa-board-items">
                {c.items.map((it) => (
                  <li key={it.key} className={["pa-board-card", it.onPress && "pa-board-press", it.tone && it.tone !== "neutral" && `pa-board-card-tone pa-board-card-${it.tone}`].filter(Boolean).join(" ")} data-pa-item={it.key} onKeyDown={(e) => keys(e, it)}>
                    <div className="pa-board-words">
                      {it.onPress
                        ? <button type="button" className="pa-board-hit" onClick={it.onPress} aria-keyshortcuts={canMove ? MOVE_KEYS : undefined}>{it.title}</button>
                        : <p className="pa-board-name">{it.title}</p>}
                      {has(it.meta) && <p className="pa-board-meta">{it.meta}</p>}
                      {it.tags && it.tags.length > 0 && (
                        <div className="pa-board-tags">{it.tags.map((t, ti) => (typeof t === "string" || typeof t === "number" ? <Tag key={ti}>{t}</Tag> : <Fragment key={ti}>{t}</Fragment>))}</div>
                      )}
                    </div>
                    {canMove && (
                      <button type="button" className="pa-board-move" aria-label={`Move ${words(it.title, "this card")}`} aria-haspopup="dialog"
                        aria-keyshortcuts={MOVE_KEYS} onClick={() => setMoving(it.key)}>
                        <Icon name="more-horizontal" size={18} />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            ) : <p className="pa-board-none">Nothing here</p>}
          </section>
        ))}
      </div>
      <p className="pa-unseen" aria-live="polite">{said}</p>
      {canMove && (
        <Drawer open={!!open} onClose={() => setMoving(null)} title="Move to…">
          {open && (
            <List label={`Move ${words(open.title, "the card")} to`} hideLabel rows={columns.map((c, ci) => (ci === openAt
              ? { key: c.key, title: c.title, aside: "Here", current: true }
              : { key: c.key, title: c.title, aside: String(c.items.length), onPress: () => { setMoving(null); move(open, c, true); } }))} />
          )}
        </Drawer>
      )}
    </section>
  );
}

export type TimelineItem = { key: string; at: Date | string | number; title: ReactNode; meta?: ReactNode; icon?: IconName; tone?: Tone; body?: ReactNode; onPress?: () => void };
const dateOnly = (t: unknown) => typeof t === "string" && /^\d{4}-\d{2}-\d{2}$/.test(t.trim());

/** What happened, in the order given (newest first, or oldest), under a heading a day (`when.day`: Today, Yesterday, a
 *  date), on a line with a mark per item: an `icon`, or a dot, in its `tone` (say the status in its words too). An item
 *  is `{ key, at, title, meta?, icon?, tone?, body?, onPress? }`; its time is written beside its title (none for a date
 *  alone); `onPress` makes the whole item one button. In Daylight the marks are ink outlines on paper (level 25). */
export function Timeline({ label, items }: { label: string; items: readonly TimelineItem[] }) {
  // a heading wherever the day changes, so items given out of order are never moved under another day's heading;
  // each group known by its date (and which time that date comes), not its heading's word, so a new day at the top,
  // even past midnight, redraws no other
  const groups: { date: string; day: string; key: string; list: TimelineItem[] }[] = [];
  const seen = new Map<string, number>();
  for (const it of items) {
    const date = when.parse(it.at) ? when.ymd(it.at) : "";
    const g = groups[groups.length - 1];
    if (g && g.date === date) { g.list.push(it); continue; }
    const n = seen.get(date) ?? 0;
    seen.set(date, n + 1);
    groups.push({ date, day: when.day(it.at) || "No date", key: `${date || "none"}#${n}`, list: [it] });
  }
  return (
    <section className="pa-timeline" aria-label={label}>
      {groups.map(({ day, key, list }) => (
        <div className="pa-timeline-group" key={key}>
          <h3 className="pa-timeline-day">{day}</h3>
          <ol className="pa-timeline-items">
            {list.map((it) => {
              const time = dateOnly(it.at) ? "" : when.time(it.at);
              const at = when.parse(it.at);
              return (
                <li key={it.key} className={["pa-timeline-item", it.tone && it.tone !== "accent" && `pa-timeline-${it.tone}`, it.icon ? "pa-timeline-has-icon" : "", it.onPress ? "pa-timeline-press" : ""].filter(Boolean).join(" ")}>
                  <span className="pa-timeline-mark" aria-hidden="true">{it.icon && <Icon name={it.icon} size={14} />}</span>
                  <div className="pa-timeline-words">
                    <p className="pa-timeline-head">
                      {it.onPress
                        ? <button type="button" className="pa-timeline-hit" onClick={it.onPress}>{it.title}</button>
                        : <span className="pa-timeline-title">{it.title}</span>}
                      {time && <time className="pa-timeline-time" dateTime={at ? at.toISOString() : undefined}>{time}</time>}
                    </p>
                    {has(it.meta) && <p className="pa-timeline-meta">{it.meta}</p>}
                    {has(it.body) && <div className="pa-timeline-body">{it.body}</div>}
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      ))}
    </section>
  );
}

const WEEK = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
const pad2 = (n: number) => String(n).padStart(2, "0");
/** "2026-12" for the month `delta` months from `y`-`m` (m from 0). */
const monthOf = (y: number, m: number, delta = 0) => { const d = new Date(y, m + delta, 1); return `${String(d.getFullYear()).padStart(4, "0")}-${pad2(d.getMonth() + 1)}`; };

/** A month's days as a grid, weeks starting on Monday as `Days` does: `month` is "2026-12"; `counts` a number a day
 *  ("2026-12-19": 3), drawn as a dot and the figure, in the accent or `tone`'s colour; `marks` a tone a day (say in words
 *  beside it what a mark means); today's number on an ink disc; `selected` the day picked, outlined. With `onSelect(day)` each day is a button; the arrow keys walk the days
 *  (a week up or down), Home and End go to the week's ends, Enter or Space picks. `onMonth(month)` adds the previous and
 *  next month's buttons, and lets the keys (and Page Up, Page Down) walk on into them. `label` names it (level 25). */
export function Month({ month, counts, marks, selected, onSelect, onMonth, label, tone }: {
  month: string; counts?: Readonly<Record<string, number>>; marks?: Readonly<Record<string, Tone>>; selected?: string;
  onSelect?: (day: string) => void; onMonth?: (month: string) => void; label: string; tone?: Tone;
}) {
  const id = useId();
  const now = new Date();
  const m = /^(\d{4})-(\d{2})$/.exec((month ?? "").trim());
  const ok = !!m && +m[2] >= 1 && +m[2] <= 12;
  const y = ok ? +m![1] : now.getFullYear(), mo = ok ? +m![2] - 1 : now.getMonth();
  const prefix = monthOf(y, mo);
  const length = new Date(y, mo + 1, 0).getDate();
  const lead = (new Date(y, mo, 1).getDay() + 6) % 7;
  const dayOf = (d: number) => `${prefix}-${pad2(d)}`;
  const today = when.ymd();
  const inHere = (s?: string) => (s && s.startsWith(`${prefix}-`) ? +s.slice(8) : 0);
  // the day the keys are on: where they last were, else the picked day, today, or the first
  const [focus, setFocus] = useState<string | null>(null);
  const here = inHere(focus ?? undefined) || inHere(selected) || inHere(today) || 1;
  const grid = useRef<HTMLDivElement | null>(null);
  // a key that walked into another month: its day takes the focus once that month is drawn. It waits while this month
  // is still drawn (`onMonth` may answer later), and is let go once some other month is drawn, or the person has gone
  // on to something else (another control, or a click anywhere).
  const wantFocus = useRef<{ from: string; to: string; day: string; source: string } | null>(null);
  useLetGoOnPointer(wantFocus);
  // (the window left: the next focus may be it coming back. A focus put back on the very day the walk left, after the
  //  window was away, is taken as that, however it came: a screen reader's cursor back into an applet's frame onto
  //  that day looks the same, and keeps the walk)
  const away = useRef(false);
  useEffect(() => {
    const gone = () => { away.current = true; };
    window.addEventListener("blur", gone);
    return () => window.removeEventListener("blur", gone);
  }, []);
  // (the focus gone out of the grid: let go, though nothing draws until the month does)
  const focusLeft = (e: { relatedTarget: EventTarget | null }) => {
    if (wantFocus.current && e.relatedTarget && !grid.current?.contains(e.relatedTarget as Node)) wantFocus.current = null;
  };
  useEffect(() => {
    const want = wantFocus.current;
    if (!want) return;
    const a = document.activeElement;
    if (a && a !== document.body && !grid.current?.contains(a)) { wantFocus.current = null; return; }
    if (prefix !== want.to) { if (prefix !== want.from) wantFocus.current = null; return; }
    wantFocus.current = null;
    // (the state too: a day drawn in the button that had the focus gets no focus event)
    setFocus(want.day);
    grid.current?.querySelector<HTMLElement>(`[data-day="${want.day}"]`)?.focus();
  });
  const go = (d: Date, from: number) => {
    const there = monthOf(d.getFullYear(), d.getMonth());
    const day = `${there}-${pad2(d.getDate())}`;
    if (there === prefix) {
      wantFocus.current = null;
      setFocus(day);
      grid.current?.querySelector<HTMLElement>(`[data-day="${day}"]`)?.focus();
      return;
    }
    if (!onMonth) return;
    onMonth(there);
    wantFocus.current = { from: prefix, to: there, day, source: dayOf(from) };
    away.current = false;
    // (until that month is drawn, the day the walk left stays the one Tab comes back to; the walk's day takes over
    //  when it is focused)
    setFocus(dayOf(from));
  };
  const keys = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    // the day the key was pressed on (the focused one), else the one Tab lands on
    const at = inHere((e.target as HTMLElement).getAttribute?.("data-day") ?? undefined) || here;
    const dow = (lead + at - 1) % 7;
    const to: Record<string, () => Date> = {
      ArrowLeft: () => new Date(y, mo, at - 1), ArrowRight: () => new Date(y, mo, at + 1),
      ArrowUp: () => new Date(y, mo, at - 7), ArrowDown: () => new Date(y, mo, at + 7),
      Home: () => new Date(y, mo, Math.max(1, at - dow)), End: () => new Date(y, mo, Math.min(length, at + 6 - dow)),
      PageUp: () => new Date(y, mo - 1, Math.min(at, new Date(y, mo, 0).getDate())),
      PageDown: () => new Date(y, mo + 1, Math.min(at, new Date(y, mo + 2, 0).getDate())),
    };
    if (to[e.key]) { e.preventDefault(); go(to[e.key](), at); return; }
    if ((e.key === "Enter" || e.key === " ") && onSelect) { e.preventDefault(); onSelect(dayOf(at)); }
  };
  const weeks = Math.ceil((lead + length) / 7);
  const title = when.month(new Date(y, mo, 1));
  return (
    <section className={tone && tone !== "accent" ? `pa-month pa-month-${tone}` : "pa-month"} aria-label={label}>
      <div className="pa-month-head">
        <h3 className="pa-month-title" id={`${id}-t`}>{title}</h3>
        {onMonth && (
          <div className="pa-month-nav">
            <button type="button" className="pa-month-go" aria-label="Previous month" onClick={() => { wantFocus.current = null; onMonth(monthOf(y, mo, -1)); }}><Icon name="chevron-left" size={18} /></button>
            <button type="button" className="pa-month-go" aria-label="Next month" onClick={() => { wantFocus.current = null; onMonth(monthOf(y, mo, 1)); }}><Icon name="chevron-right" size={18} /></button>
          </div>
        )}
      </div>
      <div className="pa-month-grid" role="grid" aria-labelledby={`${id}-t`} ref={grid} onKeyDown={keys} onBlurCapture={focusLeft}>
        <div className="pa-month-row" role="row">
          {WEEK.map((w) => <span key={w} className="pa-month-dow" role="columnheader" aria-label={w}><span aria-hidden="true">{w[0]}</span></span>)}
        </div>
        {Array.from({ length: weeks }, (_, wk) => (
          <div className="pa-month-row" role="row" key={wk}>
            {Array.from({ length: 7 }, (_, c) => {
              const d = wk * 7 + c - lead + 1;
              if (d < 1 || d > length) return <span key={c} className="pa-month-pad" role="gridcell" />;
              const day = dayOf(d);
              const n = counts && typeof counts[day] === "number" && Number.isFinite(counts[day]) ? counts[day] : 0;
              const mark = marks?.[day];
              const isToday = day === today, isPicked = day === selected;
              const cls = ["pa-month-day", isToday && "pa-month-today", isPicked && "pa-month-picked", mark && `pa-month-mark pa-month-mark-${mark}`].filter(Boolean).join(" ");
              const said = `${when.date(day)}${n ? `, ${n}` : ""}${mark ? ", marked" : ""}`;
              const inside = (
                <>
                  <span className="pa-month-n" aria-hidden="true">{d}</span>
                  {n > 0 && <span className="pa-month-count" aria-hidden="true"><span className="pa-month-dot" />{n}</span>}
                </>
              );
              const common = { className: cls, "data-day": day, tabIndex: d === here ? 0 : -1, "aria-label": said, "aria-current": isToday ? ("date" as const) : undefined, onFocus: () => {
                // (a day focused some other way than the walk lets the walk go, but for the day it left, focused
                //  again as the window comes back)
                const want = wantFocus.current, back = away.current;
                away.current = false;
                if (want && day !== want.day && !(day === want.source && back)) wantFocus.current = null;
                if (focus !== day) setFocus(day);
              } };
              return (
                <span key={c} role="gridcell" aria-selected={onSelect ? isPicked : undefined} className="pa-month-cell">
                  {onSelect ? <button type="button" {...common} onClick={() => onSelect(day)}>{inside}</button> : <span {...common}>{inside}</span>}
                </span>
              );
            })}
          </div>
        ))}
      </div>
    </section>
  );
}
