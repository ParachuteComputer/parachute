// Small charts (Kit v2.5, level 24; docs/design/2026-12-19-deep-customization-and-applet-craft.md §7.1a), so an applet
// shows the shape of its numbers without drawing its own SVG (the craft audit of 12-19: four of five applets hand-rolled
// one, 150 to 250 lines each). Each is drawn on the theme's tokens (parts.css, "Charts"), says its finding in words to a
// screen reader (`label`, role="img"), and is read without hue: values are written beside the marks, a series end is a
// dot, a bar past its limit is hatched, the ring's done part is thicker than its track. In Daylight every mark is ink.
// A `tone` of "neutral" draws a mark in the muted ink (never the accent it would otherwise get).
// Nothing moves: a chart is drawn where it lands.
//   Spark  a line of values in a row, a stat or a sentence, the last one dotted
//   Bars   a few values as bars, down or across, each named and with its figure on its bar; a target line, a limit per bar
//   Ring   how far along as a ring, with what to say in its middle
//   Trend  up to four lines over time (level 25), each its own dash and end mark and named at its end, so a greyscale
//          screen reads every one; a few x written under it (`formatX`), the lowest and highest y beside it
import { useId, type ReactNode } from "react";
import type { Tone } from "./parts-v2";
import { mdy, when } from "./when";
import "./parts.css";

const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
// (the accent is a mark's own colour; every other tone, neutral too, is a class of its own)
const toneCls = (base: string, tone?: Tone) => (tone && tone !== "accent" ? `${base} ${base}-${tone}` : base);

/** A line of `values` (oldest first), small enough for a row's aside, a stat or a sentence; the last value is dotted.
 *  `label` says what the line shows, in words ("Mood, last 14 days: rising"). */
export function Spark({ values, label, tone }: { values: readonly number[]; label: string; tone?: Tone }) {
  const v = values.filter(finite);
  const W = 100, H = 24, P = 3;
  const min = Math.min(...v), max = Math.max(...v);
  const span = max - min || 1;
  const x = (i: number) => (v.length < 2 ? W / 2 : P + (i * (W - 2 * P)) / (v.length - 1));
  const y = (n: number) => (max === min ? H / 2 : H - P - ((n - min) * (H - 2 * P)) / span);
  const points = v.map((n, i) => `${x(i).toFixed(2)},${y(n).toFixed(2)}`).join(" ");
  return (
    <span className={toneCls("pa-spark", tone)} role="img" aria-label={label}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true" focusable="false">
        {v.length > 1 && <polyline className="pa-spark-line" points={points} fill="none" vectorEffect="non-scaling-stroke" />}
      </svg>
      {/* (the end mark is drawn over the line in HTML, so it stays round however the line is stretched) */}
      {v.length > 0 && <span className="pa-spark-end" aria-hidden="true" style={{ left: `${x(v.length - 1)}%`, top: `${(y(v[v.length - 1]) / H) * 100}%` }} />}
    </span>
  );
}

/** How much of a down bar's height its figure takes (one line of label type in an 8rem track), as a share. */
const FIGURE_ROOM = 0.16;

export type BarItem = { key?: string; label: string; value: number; tone?: Tone;
  /** this bar's own limit (a budget): a mark on it, and the part past it hatched */
  limit?: number };

/** A few values as bars, each named, with its figure: down, on its bar's end (lifted over the `target` line where the
 *  two would meet); across, beside the bars. Down by default (one per column, for a week, months); `across`
 *  for named things (categories, people). `max` sets the full length (the largest value by default); `format` writes
 *  each figure (`num.money`, `when.duration`…); `target` draws one dashed line across them all, with its words; a bar's
 *  `limit` marks it and hatches what is past it. `label` says the finding in words; `table` adds the figures as a table
 *  for a screen reader. */
export function Bars({ items, label, max, format, across, table, target }: {
  items: readonly BarItem[]; label: string; max?: number; format?: (n: number) => string; across?: boolean; table?: boolean;
  target?: { value: number; label: string };
}) {
  const id = useId();
  const say = (n: number) => (format ? format(n) : String(Math.round(n * 100) / 100));
  const rows = items.filter((b) => finite(b.value));
  // the full length: `max` when given, else the largest value, limit or target
  const top = finite(max) && max > 0 ? max : Math.max(0, ...rows.map((b) => Math.max(b.value, finite(b.limit) ? b.limit : 0)), finite(target?.value) ? target.value : 0) || 1;
  const part = (n: number) => Math.max(0, Math.min(1, n / top));
  // the target is drawn through each bar's track (a dashed line, read across them), and named once under them
  const tgt = target && finite(target.value) ? part(target.value) : null;
  // across, every track is one length, so the bars compare: the figures' column is as wide as the longest of them
  const figures = across ? Math.max(1, ...rows.map((b) => say(b.value).length + (finite(b.limit) && b.value > b.limit ? 5 : 0))) : null;
  return (
    // the drawing is one image with its finding as its name; the table beside it (not inside: an image's insides are
    // hidden from a screen reader) holds the figures
    <figure className={across ? "pa-bars pa-bars-across" : "pa-bars"}>
      <div className="pa-bars-plot" role="img" aria-label={label} aria-describedby={table ? `${id}-t` : undefined}
        style={{ ...(!across ? { gridTemplateColumns: `repeat(${Math.max(1, rows.length)}, minmax(0, 1fr))` } : { ["--pa-bars-figures" as string]: figures }), ...(tgt !== null ? { ["--t" as string]: tgt } : {}) }}>
        {rows.map((b, i) => {
          const over = finite(b.limit) && b.value > b.limit;
          const cls = [toneCls("pa-bar", b.tone), over && "pa-bar-over"].filter(Boolean).join(" ");
          const lim = finite(b.limit) ? part(b.limit) : null;
          const v = part(b.value);
          // down, the figure sits on its bar's end; where the target line would run through it (the line within the
          // figure's height over the bar), it sits on the line instead
          const at = !across && tgt !== null && tgt >= v - 0.02 && tgt < v + FIGURE_ROOM ? tgt : v;
          const value = <span className="pa-bar-value">{say(b.value)}{over ? <span className="pa-bar-over-word"> over</span> : null}</span>;
          return (
            <div className={cls} key={b.key ?? i} aria-hidden="true" style={{ ["--v" as string]: v, ...(at !== v ? { ["--at" as string]: at } : {}), ...(lim !== null ? { ["--lim" as string]: lim } : {}) }}>
              <span className="pa-bar-name">{b.label}</span>
              <span className="pa-bar-track">
                <span className="pa-bar-fill" />
                {over && <span className="pa-bar-past" />}
                {lim !== null && <span className="pa-bar-limit" />}
                {tgt !== null && <span className="pa-bar-target" />}
                {!across && value}
              </span>
              {across && value}
            </div>
          );
        })}
      </div>
      {tgt !== null && <p className="pa-bars-key" aria-hidden="true"><span className="pa-bars-key-mark" />{target!.label}</p>}
      {table && (
        // (in a box that clips it: a table is never narrower than its words, and one placed past the page's edge
        //  would make the page scroll sideways on a phone)
        <div className="pa-unseen"><table id={`${id}-t`}>
          <caption>{label}</caption>
          <tbody>{rows.map((b, i) => <tr key={b.key ?? i}><th scope="row">{b.label}</th><td>{say(b.value)}{finite(b.limit) ? ` of ${say(b.limit)}` : ""}</td></tr>)}</tbody>
          {tgt !== null && <tfoot><tr><th scope="row">{target!.label}</th><td>{say(target!.value)}</td></tr></tfoot>}
        </table></div>
      )}
    </figure>
  );
}

/** How far along (`value` of `of`) as a ring, with `children` in its middle (the figure, a word). `label` is what a
 *  screen reader says ("Water: 5 of 8 glasses"). Past `of`, the ring is full. It shows; it is not a control. */
export function Ring({ value, of, label, tone, children }: { value: number; of: number; label: string; tone?: Tone; children?: ReactNode }) {
  const goal = finite(of) && of > 0 ? of : 0;
  const now = finite(value) ? Math.max(0, value) : 0;
  const done = goal ? Math.min(1, now / goal) : 0;
  const R = 42, C = 2 * Math.PI * R;
  return (
    <div className={toneCls("pa-ring", tone)} role="img" aria-label={label}>
      <svg viewBox="0 0 100 100" aria-hidden="true" focusable="false">
        <circle className="pa-ring-track" cx="50" cy="50" r={R} fill="none" />
        {done > 0 && <circle className="pa-ring-done" cx="50" cy="50" r={R} fill="none" strokeDasharray={`${(done * C).toFixed(2)} ${C.toFixed(2)}`} transform="rotate(-90 50 50)" />}
      </svg>
      {children !== undefined && children !== null && children !== "" && <div className="pa-ring-middle" aria-hidden="true">{children}</div>}
    </div>
  );
}

export type TrendSeries = { name: string; points: readonly { x: string | number; y: number }[]; tone?: Tone };

/** Each series' line style, by its place: solid, dashed, dotted, dash-dot. Its end mark is a circle, a square, a diamond
 *  and a triangle. So no two series are told apart by hue alone. */
const DASH = [undefined, "7 4", "1.5 4.5", "9 3.5 1.5 3.5"] as const;
const SHAPE = ["circle", "square", "diamond", "triangle"] as const;
/** The least room between two series' names at the line's end, as a share of the plot's height. */
const NAME_GAP = 12;
/** A series' classes: its place (its colour, dash and mark) and its `tone`'s colour, if it has one. */
const seriesCls = (base: string, i: number, tone?: Tone) => `${base} pa-trend-s pa-trend-s${i}${tone && tone !== "accent" ? ` pa-trend-${tone}` : ""}`;

/** The x to write under a plot: up to five, at even places across it (the x drawn nearest each), the first and last
 *  always, none twice, and none within half a place of another (x unevenly spaced would put two on one spot). The
 *  middle one (of five) and the ends stay on a phone; the other two are `mid`, for wider. */
function xTicks(xs: readonly (string | number)[], xAt: (x: string | number) => number): { x: string | number; at: number; mid: boolean; room: number; roomPhone: number }[] {
  if (xs.length <= 2) return withRoom(xs.map((x) => ({ x, at: xAt(x), mid: false })));
  const n = Math.min(5, xs.length), room = 50 / (n - 1);
  const first = xs[0], last = xs[xs.length - 1];
  const out: { x: string | number; at: number; mid: boolean }[] = [{ x: first, at: xAt(first), mid: false }];
  for (let k = 1; k < n - 1; k++) {
    const want = (k * 100) / (n - 1);
    let best = xs[0];
    for (const x of xs) if (Math.abs(xAt(x) - want) < Math.abs(xAt(best) - want)) best = x;
    const at = xAt(best);
    if (at - out[out.length - 1].at < room || xAt(last) - at < room) continue;
    // (of five: the second and fourth go on a phone; of four, the middle two; of three, none)
    out.push({ x: best, at, mid: n >= 4 && (n === 4 || k !== 2) });
  }
  out.push({ x: last, at: xAt(last), mid: false });
  return withRoom(out);
}

/** Each tick's room, as a share of the axis, from where its neighbours really are, among all of them and among a phone's.
 *  The way to a neighbour is shared so both labels get the same width: two centred ones the whole way each (half of
 *  each label reaches into it), an end (it runs one way, all of it in the way) and a centred one two thirds, the two
 *  ends of an axis with nothing between half. */
function withRoom(ticks: { x: string | number; at: number; mid: boolean }[]) {
  const room = (list: { at: number }[], k: number) => {
    if (list.length < 2) return 100;
    const end = (i: number) => i === 0 || i === list.length - 1;
    const share = (i: number, j: number) => Math.abs(list[j].at - list[i].at) * (end(i) && end(j) ? 1 / 2 : end(i) || end(j) ? 2 / 3 : 1);
    return Math.min(k > 0 ? share(k - 1, k) : Infinity, k < list.length - 1 ? share(k, k + 1) : Infinity);
  };
  const phone = ticks.filter((t) => !t.mid);
  return ticks.map((t, k) => ({ ...t, room: room(ticks, k), roomPhone: t.mid ? 0 : room(phone, phone.indexOf(t)) }));
}

/** A date's day count ("2026-12-19"), or null for anything else. */
function dayNumber(x: string | number): number | null {
  const m = typeof x === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(x) : null;
  if (!m) return null;
  // (setUTCFullYear, as Date.UTC reads the years 0 to 99 as 1900 to 1999)
  const d = new Date(0);
  d.setUTCFullYear(+m[1], +m[2] - 1, +m[3]);
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? d.getTime() / 86_400_000 : null;
}

/** Word x in order. The author's `order` first, then each series' order in turn, as far as it doesn't go against
 *  what is already said (so `order` wins over any series, and an earlier series over a later one); where nothing says
 *  which of two comes first, the one met first. */
function wordOrder(lists: readonly (readonly (string | number)[])[], order: readonly (string | number)[]): (string | number)[] {
  type X = string | number;
  const rank = new Map<X, number>(), after = new Map<X, Set<X>>(), before = new Map<X, number>();
  for (const list of [...lists, order]) for (const x of list) if (!rank.has(x)) { rank.set(x, rank.size); after.set(x, new Set()); before.set(x, 0); }
  const reaches = (from: X, to: X) => {
    if (!after.get(from)!.size) return false;
    const seen = new Set<X>(), todo = [from];
    while (todo.length) { const y = todo.pop()!; if (y === to) return true; if (seen.has(y)) continue; seen.add(y); todo.push(...after.get(y)!); }
    return false;
  };
  // a place for each word that every link so far goes forward in (at first, the order met): a link forward in it can't
  // close a circle, so only one backward is searched, and the places are worked out again after one is added
  let place = new Map(rank);
  let stale = false;
  const replace = () => {
    const into = new Map([...before].map(([x]) => [x, 0]));
    for (const ys of after.values()) for (const y of ys) into.set(y, into.get(y)! + 1);
    const free = [...rank.keys()].filter((x) => into.get(x) === 0), next = new Map<X, number>();
    for (let k = 0; k < free.length; k++) { const x = free[k]; next.set(x, next.size); for (const y of after.get(x)!) { into.set(y, into.get(y)! - 1); if (into.get(y) === 0) free.push(y); } }
    place = next;
    stale = false;
  };
  // a before b, unless b already comes before a (or they are the same word)
  const link = (a: X, b: X) => {
    if (a === b || after.get(a)!.has(b)) return;
    if (stale) replace();
    const forward = place.get(a)! < place.get(b)!;
    if (!forward && reaches(b, a)) return;
    after.get(a)!.add(b);
    before.set(b, before.get(b)! + 1);
    if (!forward) stale = true;
  };
  for (const list of [order, ...lists]) for (let k = 1; k < list.length; k++) link(list[k - 1], list[k]);
  // then the words out, each time the first met of those with nothing left before them (nothing goes round in a
  // circle, so there always is one), kept in a heap by when they were met
  const byRank = [...rank.keys()], heap: number[] = [], out: X[] = [];
  const push = (r: number) => {
    heap.push(r);
    for (let k = heap.length - 1; k > 0;) { const up = (k - 1) >> 1; if (heap[up] <= heap[k]) break; [heap[up], heap[k]] = [heap[k], heap[up]]; k = up; }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      for (let k = 0; ;) {
        const l = 2 * k + 1, r = l + 1;
        let m = k;
        if (l < heap.length && heap[l] < heap[m]) m = l;
        if (r < heap.length && heap[r] < heap[m]) m = r;
        if (m === k) break;
        [heap[m], heap[k]] = [heap[k], heap[m]];
        k = m;
      }
    }
    return top;
  };
  for (const [x, n] of before) if (n === 0) push(rank.get(x)!);
  while (heap.length) {
    const x = byRank[pop()];
    out.push(x);
    for (const y of after.get(x)!) { before.set(y, before.get(y)! - 1); if (before.get(y) === 0) push(rank.get(y)!); }
  }
  return out;
}

/** Up to four series over time (or any order), as lines: `series` is `[{ name, points: [{ x, y }], tone? }]`, oldest
 *  first. A few x are written under it, evenly spaced, the first and last always, fewer on a phone (`formatX` writes
 *  one; a date is "Nov 17" by itself), the lowest and highest y beside it (`format` writes a figure), and each line is
 *  named at its end's height (a name moved off it, or of a line that ends early, carries the line's end mark). Numbers and dates ("2026-12-19") are on a scale, in their own order; word x keep
 *  each series' order, and `order` (for words only) gives it where they can't (one series has Mon, another Tue),
 *  winning over any series, as an earlier series wins over a later one, where they disagree. `area` shades under each line; `target` draws a dashed line across, named under it. `label` says
 *  the finding in words; `table` adds the figures as a table for a screen reader (level 25). */
export function Trend({ series, label, area, format, formatX, table, target, order }: {
  series: readonly TrendSeries[]; label: string; area?: boolean; format?: (n: number) => string; formatX?: (x: string | number) => string; table?: boolean;
  target?: { value: number; label: string }; order?: readonly string[];
}) {
  const id = useId();
  const say = (n: number) => (format ? format(n) : String(Math.round(n * 100) / 100));
  const lines = series.slice(0, 4).map((s) => ({ ...s, points: (s.points ?? []).filter((p) => finite(p?.y) && (typeof p.x === "string" || finite(p.x))) }));
  // the x axis: on a scale when every x is a number, or a date ("2026-12-19", spaced by the days between); else words
  // in the series' order (and `order`'s), evenly spaced
  const seen = new Set(lines.flatMap((s) => s.points.map((p) => p.x)));
  const dated = seen.size > 0 && [...seen].every((x) => dayNumber(x) !== null);
  const numeric = seen.size > 0 && [...seen].every((x) => typeof x === "number");
  const valueOf = (x: string | number) => (numeric ? (x as number) : dayNumber(x)!);
  const scaled = numeric || dated;
  const xs: (string | number)[] = scaled
    ? [...seen].sort((a, b) => valueOf(a) - valueOf(b))
    : wordOrder(lines.map((s) => s.points.map((p) => p.x)), (order ?? []).filter((x) => seen.has(x)));
  const place = new Map(xs.map((x, k) => [x, scaled ? valueOf(x) : k]));
  const x0 = place.get(xs[0]) ?? 0, x1 = place.get(xs[xs.length - 1]) ?? 0;
  const xAt = (x: string | number) => {
    const v = place.get(x)!;
    return x1 === x0 ? 50 : ((v - x0) / (x1 - x0)) * 100;
  };
  const ys = lines.flatMap((s) => s.points.map((p) => p.y));
  const tgt = target && finite(target.value) ? target.value : null;
  const lo = Math.min(...ys, ...(tgt !== null ? [tgt] : [])), hi = Math.max(...ys, ...(tgt !== null ? [tgt] : []));
  // y as a share of the plot's height from its top, with a little room at each end so a line never runs on the edge
  const yAt = (y: number) => (hi === lo ? 50 : 4 + (1 - (y - lo) / (hi - lo)) * 92);
  const W = 100, H = 100;
  // each series' points left to right, and its end: where its line stops, whatever order the points came in
  const sorted = lines.map((s) => [...s.points].sort((a, b) => xAt(a.x) - xAt(b.x)));
  const lastOf = (i: number) => sorted[i][sorted[i].length - 1];
  // each series' name at the height its line ends, moved apart where two would meet
  const ends = lines.map((s, i) => ({ i, y: s.points.length ? yAt(lastOf(i).y) : null })).filter((e): e is { i: number; y: number } => e.y !== null).sort((a, b) => a.y - b.y);
  for (let k = 1; k < ends.length; k++) if (ends[k].y - ends[k - 1].y < NAME_GAP) ends[k].y = ends[k - 1].y + NAME_GAP;
  const over = ends.length ? ends[ends.length - 1].y - 100 : 0;
  if (over > 0) for (const e of ends) e.y -= over;
  for (let k = ends.length - 2; k >= 0; k--) if (ends[k + 1].y - ends[k].y < NAME_GAP) ends[k].y = ends[k + 1].y - NAME_GAP;
  const nameY = new Map(ends.map((e) => [e.i, e.y]));
  // a name moved off its line's end carries that line's mark, so it is still matched to its line without hue
  const lineEndY = new Map(lines.map((s, i) => [i, s.points.length ? yAt(lastOf(i).y) : null] as const));
  const has = ys.length > 0;
  const longest = Math.max(4, ...lines.map((s) => Math.min(16, s.name.length)));
  // an x as words: the author's, else a date as "Nov 17", else itself
  // (with the year when the line runs over more than one: "Jan 1" twice would say nothing)
  const years = dated && new Set(xs.map((x) => String(x).slice(0, 4))).size > 1;
  const xName = (x: string | number) => (formatX ? formatX(x) : dated ? (years ? mdy(x) : when.md(x)) : String(x));
  // the x written under the plot: up to five, evenly spaced (the x nearest each even place), the first and last always
  const ticks = xTicks(xs, xAt);
  // each series' point at an x, for the table (the first, where a series gives an x twice)
  const byX = lines.map((s) => { const m = new Map<string | number, { y: number }>(); for (const p of s.points) if (!m.has(p.x)) m.set(p.x, p); return m; });
  return (
    <figure className="pa-trend">
      <div className="pa-trend-plot" role="img" aria-label={label} aria-describedby={table ? `${id}-t` : undefined} style={{ ["--pa-trend-names" as string]: longest }}>
        <div className="pa-trend-y" aria-hidden="true">
          {has && <span className="pa-trend-hi">{say(hi)}</span>}
          {has && hi !== lo && <span className="pa-trend-lo">{say(lo)}</span>}
        </div>
        <div className="pa-trend-area">
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true" focusable="false">
            <line className="pa-trend-base" x1="0" x2={W} y1={H} y2={H} vectorEffect="non-scaling-stroke" />
            {tgt !== null && <line className="pa-trend-target" x1="0" x2={W} y1={yAt(tgt)} y2={yAt(tgt)} vectorEffect="non-scaling-stroke" />}
            {lines.map((s, i) => {
              if (s.points.length < 2) return null;
              const pts = sorted[i].map((p) => `${xAt(p.x).toFixed(2)},${yAt(p.y).toFixed(2)}`);
              return (
                <g key={i} className={seriesCls("pa-trend-series", i, s.tone)}>
                  {area && <polygon className="pa-trend-fill" points={`${pts[0].split(",")[0]},${H} ${pts.join(" ")} ${pts[pts.length - 1].split(",")[0]},${H}`} />}
                  <polyline className="pa-trend-line" points={pts.join(" ")} fill="none" vectorEffect="non-scaling-stroke" strokeDasharray={DASH[i]} />
                </g>
              );
            })}
          </svg>
          {/* each series' end, a shape of its own, drawn in HTML so it stays its shape however the plot is stretched */}
          {lines.map((s, i) => {
            if (!s.points.length) return null;
            const last = lastOf(i);
            return <span key={i} className={`${seriesCls("pa-trend-end", i, s.tone)} pa-trend-${SHAPE[i]}`} aria-hidden="true" style={{ left: `${xAt(last.x)}%`, top: `${yAt(last.y)}%` }} />;
          })}
          {!has && <p className="pa-trend-none">Nothing to show yet</p>}
        </div>
        <div className="pa-trend-names" aria-hidden="true">
          {lines.map((s, i) => nameY.has(i) && (
            <span key={i} className={seriesCls("pa-trend-name", i, s.tone)} style={{ top: `${nameY.get(i)}%` }}>
              {(Math.abs((lineEndY.get(i) ?? 0) - nameY.get(i)!) > 1 || xAt(lastOf(i).x) < 99) && <span className={`pa-trend-key pa-trend-${SHAPE[i]}`} />}<span className="pa-trend-word">{s.name}</span>
            </span>
          ))}
        </div>
        <div className="pa-trend-x" aria-hidden="true">
          {ticks.map((t, k) => (
            <span key={k} className={t.mid ? "pa-trend-tick pa-trend-tick-mid" : "pa-trend-tick"} data-end={ticks.length < 2 ? undefined : k === 0 ? "first" : k === ticks.length - 1 ? "last" : undefined}
              style={{ left: `${t.at}%`, ["--pa-tick-room" as string]: t.room, ...(t.mid ? {} : { ["--pa-tick-room-phone" as string]: t.roomPhone }) }}>{xName(t.x)}</span>
          ))}
        </div>
      </div>
      {tgt !== null && <p className="pa-bars-key" aria-hidden="true"><span className="pa-bars-key-mark" />{target!.label}</p>}
      {table && (
        // (in a box that clips it: a table is never narrower than its words, and one placed past the page's edge
        //  would make the page scroll sideways on a phone)
        <div className="pa-unseen"><table id={`${id}-t`}>
          <caption>{label}</caption>
          <thead><tr><td />{lines.map((s, i) => <th scope="col" key={i}>{s.name}</th>)}</tr></thead>
          <tbody>{xs.map((x, k) => (
            <tr key={k}><th scope="row">{formatX ? formatX(x) : String(x)}</th>{byX.map((m, i) => { const p = m.get(x); return <td key={i}>{p ? say(p.y) : ""}</td>; })}</tr>
          ))}</tbody>
          {tgt !== null && <tfoot><tr><th scope="row">{target!.label}</th><td colSpan={Math.max(1, lines.length)}>{say(tgt)}</td></tr></tfoot>}
        </table></div>
      )}
    </figure>
  );
}
