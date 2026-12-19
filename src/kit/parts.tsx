// The parts: what an applet (and the frame) builds a screen from, beside the data calls. Each is small, takes plain
// props, and is drawn only on the theme's tokens (parts.css), so the person's theme record restyles it. Every export
// here is a promise to applets written against it (docs/WRITE-AN-APPLET.md): add with care, never change a prop's
// meaning. Each part imports only React, so it could later be shared as a record of its own (step 6).
//   Days    what changed, a day at a time: a column of ink marks per day (a tally), weeks set apart, today marked
//   List    rows under a label: a title, a line below, a word at the right, and an optional glyph or box to tick; a row may be tapped,
//           and one that opens a page of its own says so with › (`go`)
//   Choice  one of two to seven, side by side, and a line under it saying what the one chosen does (T-476 coherence)
//   Said    the one line that says what a tap just did: in ink, with a tick, under the thing tapped
//   Card    a raised block with a title (level 24: a kicker, an aside, a footer, a cover, its level, a tone, one tap)
//   Field   a line to write on, with one action (Enter does it too)
//   Empty   what shows when there is nothing yet: a sprig and a line (level 24: what it will become, and its first action)
//   Note    in parts-note.tsx: a note's text drawn by surface-render, rich notes included (a heavier bundle)
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Icon, type IconName } from "./icons";
import { AttachmentCover } from "./attachments";
import { Button } from "./screen";
import type { Attachment as AttachmentFile } from "../applet/files";
import type { Tone } from "./parts-v2";
import "./parts.css";

const DAY = 86_400_000;
const midnight = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };

/** Counts per day, oldest first, ending today: from counts given, or from times (ISO strings or ms) to bucket. */
export function daysFrom(times: readonly (string | number | null | undefined)[], days = 28, now = Date.now()): number[] {
  const out = new Array<number>(days).fill(0);
  const today = midnight(now);
  for (const t of times) {
    const ms = typeof t === "number" ? t : t ? Date.parse(t) : NaN;
    if (Number.isNaN(ms)) continue;
    const ago = Math.round((today - midnight(ms)) / DAY);
    if (ago >= 0 && ago < days) out[days - 1 - ago]++;
  }
  return out;
}

const WEEKDAYS = ["M", "T", "W", "T", "F", "S", "S"] as const;

function dayLevel(v: number, max: number): 0 | 1 | 2 | 3 {
  if (v <= 0 || max <= 0) return 0;
  if (max <= 1) return 3;
  const r = v / max;
  return r <= 0.34 ? 1 : r <= 0.67 ? 2 : 3;
}

/** What changed, a day at a time: a 7-column weekly tile heatmap (`M T W T F S S`), or a compact tile strip with
 *  `inline`. Give `counts` (oldest first, today last), or `times` to bucket by day. `tone`: the ramp in a status's
 *  colour, or `neutral`'s muted ink, in place of the accent (level 25). */
export function Days({ counts, times, days = 28, label, inline, tone }: { counts?: readonly number[]; times?: readonly (string | number | null | undefined)[]; days?: number; label?: string; /** inside a line of text (a link, a row): drawn in a span, not a figure */ inline?: boolean; tone?: Tone }) {
  const n = Math.max(1, Math.min(366, Math.floor(days) || 28));
  const values = useMemo(() => { const v = counts ? counts.slice(-n) : daysFrom(times ?? [], n); return v.length ? v : [0]; }, [counts, times, n]);
  const max = Math.max(0, ...values);
  const total = values.reduce((a, b) => a + b, 0);
  const said = `${label ? `${label}: ` : ""}${total} in ${values.length} days`;
  if (inline) {
    const width = values.length * 9 + Math.floor((values.length - 1) / 7) * 4;
    return (
      <span className="pa-days pa-days-inline" role="img" aria-label={said} data-tone={tone && tone !== "accent" ? tone : undefined}>
        <svg viewBox={`0 0 ${width} 14`} preserveAspectRatio="xMinYMid meet" aria-hidden="true">
          {values.map((v, i) => {
            const x = i * 9 + Math.floor(i / 7) * 4;
            const lvl = dayLevel(v, max);
            const isToday = i === values.length - 1;
            return <rect key={i} className={`pa-days-bar pa-days-l${lvl}${isToday ? " pa-days-today" : ""}`} x={x} y="2" width="7" height="10" rx="2" />;
          })}
        </svg>
        {label && <span className="pa-days-label">{label}</span>}
      </span>
    );
  }
  // Align days into a Monday-first 7-column grid ending on today.
  const todayDow = (new Date().getDay() + 6) % 7;
  const lead = ((todayDow - ((values.length - 1) % 7)) + 7) % 7;
  return (
    <figure className="pa-days" role="img" aria-label={said} data-tone={tone && tone !== "accent" ? tone : undefined}>
      <div className="pa-days-grid" aria-hidden="true">
        {WEEKDAYS.map((d, i) => <span key={`h-${i}`} className="pa-days-dow">{d}</span>)}
        {Array.from({ length: lead }, (_, i) => <span key={`pad-${i}`} className="pa-days-pad" />)}
        {values.map((v, i) => {
          const lvl = dayLevel(v, max);
          const isToday = i === values.length - 1;
          return <span key={i} className={`pa-days-tile${isToday ? " pa-days-today" : ""}`} data-level={lvl} />;
        })}
      </div>
      {label && <figcaption>{label}</figcaption>}
    </figure>
  );
}

export type Row = {
  key?: string; title: ReactNode; meta?: ReactNode; aside?: ReactNode; glyph?: string;
  /** bundled SVG icon name drawn in the mark slot at the row's start */
  icon?: IconName;
  onPress?: () => void;
  /** a box to tick, in the glyph's place: true draws the tick, false the box empty (a habit not done today) */
  check?: boolean;
  /** a mark after the title: a count of new things, a word */
  badge?: ReactNode;
  /** drawn bold: something new in it */
  strong?: boolean;
  /** finished: its title struck through and quiet (a task done, a habit ticked) (level 24) */
  done?: boolean;
  /** the one open now (aria-current) */
  current?: boolean;
  /** a line under the rest, in the coral of the next thing: what wants the person */
  under?: ReactNode;
  /** what a screen reader says for a row that is a button, when its text isn't enough */
  label?: string;
  /** data- attributes, for an applet's own tests: { room: "…" } is data-room */
  data?: Record<string, string>;
  /** it opens a page of its own (a ›; T-476): a row that does something where it stands has none */
  go?: boolean;
  /** a second, quiet button at the row's end, beside its tap (not in it): "Sort" by a capture the tap opens. `aria`:
   *  what a screen reader says for it, when `label` alone isn't enough ("Sort Buy milk") */
  action?: { label: string; onPress: () => void; aria?: string };
};
/** Rows under a label. A row with `onPress` is a button. A long list costs little: a row off screen isn't drawn until
 *  it scrolls near. `more` puts a button under the last row that asks for the next page (older entries, more mail). */
export function List({ label, hideLabel, rows, more }: { label?: ReactNode; /** said to a screen reader only: the page's title says it already */ hideLabel?: boolean; rows: readonly Row[]; more?: { label: string; onPress: () => void; busy?: boolean } }) {
  // a row added to the rows already there comes in (parts.css .pa-fresh): a book added, a message come in, the next
  // page. Rows that replace others (a search, a filter, another tab) are there at once, as typing should be.
  const seen = useRef<Set<string> | null>(null);
  const last = useRef<string[]>([]);
  const fresh = useRef(new Set<string>());
  const keys = rows.map((r) => r.key).filter((k): k is string => typeof k === "string");
  if (seen.current === null) seen.current = new Set(keys);
  else {
    // added: some of the rows that were there still are, and no more went than came (the next page, a book added, a
    // chat that lets its oldest go as a new one comes); else the rows were swapped (a search, a filter)
    const now = new Set(keys);
    const kept = last.current.filter((k) => now.has(k)).length;
    const novel = keys.filter((k) => !seen.current!.has(k));
    const added = kept > 0 && last.current.length - kept <= novel.length;
    for (const k of novel) { seen.current.add(k); if (added) fresh.current.add(k); }
  }
  last.current = keys;
  const hasMarks = rows.some((r) => typeof r.check === "boolean" || !!r.glyph || !!r.icon);
  const hasLabel = !!label && !hideLabel;
  const listCls = ["pa-list", hasMarks && "pa-has-marks", hasLabel && "pa-has-label"].filter(Boolean).join(" ");
  return (
    <section className={listCls} aria-label={typeof label === "string" ? label : undefined}>
      {label && <h3 className={hideLabel ? "pa-list-label pa-unseen" : "pa-list-label"}>{label}</h3>}
      <ul>
        {rows.map((r, i) => {
          const data = Object.fromEntries(Object.entries(r.data ?? {}).filter(([k]) => /^[a-z][a-z0-9-]*$/.test(k)).map(([k, v]) => [`data-${k}`, v]));
          const ticks = typeof r.check === "boolean";
          const hasMark = ticks || !!r.glyph || !!r.icon;
          const cls = ["pa-row", hasMark && "pa-has-mark", r.strong && "pa-strong", r.go && "pa-has-go", r.done && "pa-row-done"].filter(Boolean).join(" ");
          const inner = (
            <>
              {ticks ? (
                <span className={`pa-row-mark pa-check${r.check ? " pa-on" : ""}`} aria-hidden="true">
                  <span className="pa-check-box">
                    {r.check && <svg viewBox="0 0 14 14" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M2.5 7.3l3 3 6-6.3" /></svg>}
                  </span>
                </span>
              ) : r.icon ? <span className="pa-row-mark pa-row-icon" aria-hidden="true"><Icon name={r.icon} size={18} /></span>
                : r.glyph && <span className="pa-row-mark" aria-hidden="true">{r.glyph}{"\ufe0e"}</span>}
              <span className="pa-row-title">{r.title}{r.badge != null && r.badge !== "" && <span className="pa-badge">{r.badge}</span>}</span>
              {r.meta != null && r.meta !== "" && <span className="pa-row-meta">{r.meta}</span>}
              {r.aside != null && r.aside !== "" && <span className="pa-row-aside">{r.aside}</span>}
              {r.under != null && r.under !== "" && <span className="pa-row-under">{r.under}</span>}
              {r.go && <svg className="pa-row-go" viewBox="0 0 8 14" width="8" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M1.5 1.5L6.5 7l-5 5.5" /></svg>}
            </>
          );
          const liCls = [r.key !== undefined && fresh.current.has(r.key) ? "pa-fresh" : "", r.action ? "pa-has-action" : "", r.action && hasMark ? "pa-has-mark" : ""].filter(Boolean).join(" ") || undefined;
          return <li key={r.key ?? i} className={liCls}>{r.onPress
            ? <button type="button" className={cls} onClick={r.onPress} aria-label={r.label} aria-current={r.current ? "true" : undefined} aria-pressed={ticks ? r.check : undefined} {...data}>{inner}</button>
            : <div className={cls} aria-current={r.current ? "true" : undefined} {...data}>{inner}</div>}
            {r.action && <button type="button" className="pa-row-action" aria-label={r.action.aria} onClick={r.action.onPress}>{r.action.label}</button>}</li>;
        })}
      </ul>
      {more && <button type="button" className="pa-more" disabled={more.busy} onClick={more.onPress}>{more.busy ? "Reading…" : more.label}</button>}
    </section>
  );
}

/** One of two to seven, side by side (a segment), and under it one line saying what the chosen one does, so a choice
 *  says what it is for before and after the tap (T-476: "changing Flowing to Still, theres no clear feedback").
 *  Five to seven (a 1–5 scale, the days of a week; level 24) wrap onto a second line where they don't fit. More, or
 *  long words: a List of rows with `check`. Each option is a radio to a screen reader. */
export function Choice<T extends string>({ label, options, value, onChange, disabled }: {
  label: string;
  options: readonly { value: T; label: string; says?: ReactNode }[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const chosen = options.find((o) => o.value === value);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  // the arrow keys move the choice and the focus with it, as a radio group does; Home and End go to the ends
  const go = (i: number) => { const n = (i + options.length) % options.length; const o = options[n]; if (!o) return; buttons.current[n]?.focus(); if (o.value !== value) onChange(o.value); };
  const at = options.findIndex((o) => o.value === value);
  return (
    <div className="pa-choice">
      <span className="pa-choice-label" id={`${id}-l`}>{label}</span>
      <div className="pa-seg" data-many={options.length > 4 ? "" : undefined} role="radiogroup" aria-labelledby={`${id}-l`} aria-describedby={chosen?.says ? `${id}-s` : undefined}
        onKeyDown={(e) => {
          if (disabled || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
          const to = { ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: options.length - 1 }[e.key];
          if (to !== undefined) { e.preventDefault(); go(at < 0 && e.key.startsWith("Arrow") ? 0 : to); }
        }}>
        {options.map((o, i) => (
          // (a value among none of the options: the first is where Tab lands)
          <button key={o.value} ref={(el) => { buttons.current[i] = el; }} type="button" role="radio" aria-checked={o.value === value} tabIndex={o.value === value || (at < 0 && i === 0) ? 0 : -1} disabled={disabled}
            onClick={() => { if (o.value !== value) onChange(o.value); }}>{o.label}</button>
        ))}
      </div>
      {chosen?.says != null && chosen.says !== "" && <p className="pa-choice-says" id={`${id}-s`}>{chosen.says}</p>}
    </div>
  );
}

/** The one line that says what a tap just did ("Motion is Still now."; "Saved to Inbox."), under the thing tapped, in
 *  ink with a tick; `then` adds what follows from it, quieter. Empty, it takes no room and says nothing; it stays on
 *  the page, so a screen reader hears the line when it comes. Put it under the thing tapped, where what it pushes down
 *  is below the finger. After an action that leaves the screen, `toast` instead. */
export function Said({ children, then }: { children?: ReactNode; then?: ReactNode }) {
  const has = children != null && children !== "" && children !== false;
  return (
    <p className="pa-said" role="status">
      {has && <><svg className="pa-said-tick" viewBox="0 0 14 14" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2.5 7.5l3 3 6-7" /></svg>
        <span><strong>{children}</strong>{then != null && then !== "" && <> <span className="pa-said-then">{then}</span></>}</span></>}
    </p>
  );
}

type CardMedia = { of: AttachmentFile } | { src: string; alt: string; width: number; height: number };
/** A raised block with a title. Level 24 adds, each only drawn when given (a Card with only `title` and `children` is
 *  drawn as it always was): `kicker` over the title, `aside` at its right, `footer` under the rest, `media` a cover at
 *  its head (an attachment, or a `data:`/`blob:` picture with its size), `level` (`raised`, today's; `flat`, a hairline
 *  and no fill; `sunken`, the quiet fill), `tone` (an edge in a status's colour: say the status in words too) and
 *  `onPress`, which makes the whole card one button, with a › . */
export function Card({ title, children, kicker, aside, footer, media, level, tone, onPress }: {
  title?: ReactNode; children?: ReactNode; kicker?: ReactNode; aside?: ReactNode; footer?: ReactNode; media?: CardMedia;
  level?: "sunken" | "flat" | "raised"; tone?: Tone; onPress?: () => void;
}) {
  const shown = (x: ReactNode) => x !== undefined && x !== null && x !== false && x !== "";
  // today's props alone: today's markup, to the letter (an applet's own CSS may lean on it)
  if (!shown(kicker) && !shown(aside) && !shown(footer) && !media && !level && !tone && !onPress) {
    return <section className="pa-card">{title && <h3 className="pa-card-title">{title}</h3>}{children}</section>;
  }
  const cls = ["pa-card", level && level !== "raised" && `pa-card-${level}`, tone && tone !== "neutral" && `pa-card-tone pa-card-tone-${tone}`, onPress && "pa-card-press", media && "pa-card-has-media"].filter(Boolean).join(" ");
  // a card that is a button: its title is the button (named by it), stretched over the whole card; anything else in it
  // that takes a tap (an aside's Button) sits above that
  const heading = onPress
    ? <button type="button" className="pa-card-hit" onClick={onPress}>{(typeof title === "string" ? title.trim() : shown(title)) ? title : <span className="pa-unseen">Open</span>}<svg className="pa-card-go" viewBox="0 0 8 14" width="8" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M1.5 1.5L6.5 7l-5 5.5" /></svg></button>
    : title;
  return (
    <section className={cls}>
      {media && <div className="pa-card-media">{"of" in media ? <AttachmentCover of={media.of} /> : <img src={/^(?:data|blob):/i.test(media.src) ? media.src : undefined} alt={media.alt} width={media.width} height={media.height} loading="lazy" />}</div>}
      {(shown(title) || shown(kicker) || shown(aside) || onPress) && (
        <div className="pa-card-head">
          <div className="pa-card-words">
            {shown(kicker) && <p className="pa-card-kicker">{kicker}</p>}
            {(shown(title) || onPress) && <h3 className="pa-card-title">{heading}</h3>}
          </div>
          {shown(aside) && <div className="pa-card-aside">{aside}</div>}
        </div>
      )}
      {children}
      {shown(footer) && <div className="pa-card-foot">{footer}</div>}
    </section>
  );
}

/** A line to write on, and its one action (a tap, or Enter). Keeps its own text unless `value` is given, and clears it
 *  after the action unless `clearOnAction` is false. `secret` masks the input for tokens or passcodes with a Show/Hide
 *  toggle that hides it again whenever the field is emptied (a holder
 *  swapping in another secret clears it first, or gives the Field a new `key`). `onAction` should catch its own errors and say so: a
 *  rejection leaves the text as it was. */
export function Field({ label, value, onChange, placeholder, action, onAction, clearOnAction = true, secret }: {
  label: ReactNode; value?: string; onChange?: (v: string) => void; placeholder?: string;
  action?: string; onAction?: (v: string) => void | Promise<unknown>; clearOnAction?: boolean;
  /** mask the input for credentials, tokens or passcodes, with a calm Show/Hide toggle */ secret?: boolean;
}) {
  const id = useId();
  const [own, setOwn] = useState("");
  const [busy, setBusy] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const text = value ?? own;
  const shown = Boolean(secret) && revealed;
  // emptied (by the action, or by whoever holds `value`), a secret is hidden again: the next one starts unseen. (Not on
  // any other change of `value`: a holder that trims or lags what's typed would hide it mid-word.)
  useEffect(() => { if (!text) setRevealed(false); }, [text]);
  const set = (v: string) => { if (value === undefined) setOwn(v); onChange?.(v); };
  // no <form> here (the kit's own part): a sealed frame (no allow-forms) drops a form's submit, which the kit then sends
  // itself (frameKit.ts); this part needs none of that
  const submit = async () => {
    if (!onAction || busy || !text.trim()) return;
    setBusy(true);
    try {
      await onAction(text.trim());
      if (clearOnAction) set("");
    } catch { /* the text stays, to try again */ } finally { setBusy(false); }
  };
  const input = (
    <input
      id={id}
      type={secret ? (shown ? "text" : "password") : undefined}
      autoComplete={secret ? "off" : undefined}
      spellCheck={secret ? false : undefined}
      autoCapitalize={secret ? "off" : undefined}
      autoCorrect={secret ? "off" : undefined}
      value={text}
      placeholder={placeholder}
      onChange={(e) => set(e.target.value)}
      onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229) { e.preventDefault(); void submit(); } }}
      enterKeyHint={action ? "done" : undefined}
    />
  );
  return (
    <div className="pa-field">
      <label className="pa-field-label" id={`${id}-label`} htmlFor={id}>{label}</label>
      <span className="pa-field-row">
        {secret ? (
          <span className="pa-field-box">
            {input}
            {/* read as "Show API token" (a label in words), so two secrets on one screen are told apart;
                a press keeps the focus, and a phone's keyboard, in the line */}
            <button type="button" className="pa-field-toggle" aria-controls={id} aria-describedby={`${id}-label`}
              onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()} onClick={() => setRevealed((r) => !r)}>
              {shown ? "Hide" : "Show"}{typeof label === "string" && <span className="pa-unseen"> {label}</span>}
            </button>
          </span>
        ) : input}
        {action && <button type="button" className="pa-field-action" disabled={busy || !text.trim()} onClick={() => void submit()}>{action}</button>}
      </span>
    </div>
  );
}

// the empty state's small still scene (docs/LOOK.md, "Sky's rule"): the parachute landed on the hill
const sprig = (
  <svg className="pa-sprig" viewBox="0 0 168 64" aria-hidden="true">
    <path className="pa-sprig-hill" d="M4 56C40 46 70 44 96 50S146 60 164 52" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    <path d="M70 22 84 46M78 22 84.5 46M98 22 85.5 46M90 22 85 46" fill="none" stroke="currentColor" strokeWidth="1" />
    <path className="pa-sprig-canopy" d="M68 22C68 13 75 8 84 8s16 5 16 14Q96.8 25 93.6 22 90.4 25 87.2 22 84 25 80.8 22 77.6 25 74.4 22 71.2 25 68 22Z" />
    <rect x="81" y="45" width="7" height="6" rx="1.2" fill="currentColor" />
  </svg>
);
/** What shows when there is nothing yet. Give `icon` for a clean icon mark in place of the parachute sprig. Level 24:
 *  `title`, what this will become, over the line; `action`, the one thing that starts it (a primary button). */
export function Empty({ icon, title, action, children }: { icon?: IconName; title?: ReactNode; action?: { label: string; onPress: () => void }; children?: ReactNode }) {
  return (
    <div className="pa-empty">
      {icon ? <span className="pa-empty-icon" aria-hidden="true"><Icon name={icon} size={28} /></span> : sprig}
      {title !== undefined && title !== null && title !== false && title !== "" && <p className="pa-empty-title">{title}</p>}
      {children && <p>{children}</p>}
      {action && <Button kind="primary" className="pa-empty-action" onClick={action.onPress}>{action.label}</Button>}
    </div>
  );
}

// ── saved state (docs/WRITE-AN-APPLET.md "Saved state") ──

type SavedKit = { saved?: { get(key: string): unknown; set(key: string, value: unknown): void } };
const savedKit = () => (globalThis as unknown as { parachute?: SavedKit }).parachute?.saved;

/**
 * useState that the app keeps on this device: a draft, the tab it was on, the item open. What it holds comes back when
 * the applet starts again, after it was hidden, unloaded, the app closed or the phone restarted. Setting it back to
 * `initial` forgets it. Values are JSON.
 *   const [draft, setDraft] = useSaved("draft", "");
 */
export function useSaved<T>(key: string, initial: T): [T, (next: T | ((was: T) => T)) => void] {
  const read = (k: string): T => { const kept = savedKit()?.get(k); return kept === null || kept === undefined ? initial : (kept as T); };
  const [state, setState] = useState<{ key: string; value: T }>(() => ({ key, value: read(key) }));
  // another key (the draft of another room): what that one holds
  const value = state.key === key ? state.value : read(key);
  if (state.key !== key) setState({ key, value });
  const initialText = JSON.stringify(initial);
  // this view's value as it goes, and whether it is still open
  const mine = useRef<{ key: string; value: T }>({ key, value });
  if (mine.current.key !== key) mine.current = { key, value };
  const open = useRef(false);
  useLayoutEffect(() => { open.current = true; return () => { open.current = false; }; }, []);
  // (written to the device here, not in a React updater, which a view already closed runs only sometimes: a set from
  // it, a save that finished after Back, is kept every time. A `(was) => …` starts from this view's value; from a view
  // already closed, from what is kept, which a newer view may have set)
  const set = useCallback((next: T | ((was: T) => T)) => {
    // (a set for a key this view has since left, the draft of a room it was on: kept, and this view as it is)
    const left = mine.current.key !== key;
    const was = open.current && !left ? mine.current.value : read(key);
    const v = typeof next === "function" ? (next as (w: T) => T)(was) : next;
    savedKit()?.set(key, JSON.stringify(v) === initialText ? null : v);
    if (left) return;
    mine.current = { key, value: v };
    setState({ key, value: v });
  }, [key, initialText]); // eslint-disable-line react-hooks/exhaustive-deps
  return [value, set];
}
