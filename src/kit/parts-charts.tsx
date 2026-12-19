// Small charts (Kit v2.5, level 24; docs/design/2026-12-19-deep-customization-and-applet-craft.md §7.1a), so an applet
// shows the shape of its numbers without drawing its own SVG (the craft audit of 12-19: four of five applets hand-rolled
// one, 150 to 250 lines each). Each is drawn on the theme's tokens (parts.css, "Charts"), says its finding in words to a
// screen reader (`label`, role="img"), and is read without hue: values are written beside the marks, a series end is a
// dot, a bar past its limit is hatched, the ring's done part is thicker than its track. In Daylight every mark is ink.
// Nothing moves: a chart is drawn where it lands.
//   Spark  a line of values in a row, a stat or a sentence, the last one dotted
//   Bars   a few values as bars, down or across, each named and with its figure; a target line, a limit per bar
//   Ring   how far along as a ring, with what to say in its middle
//   Trend  up to four lines over time (level 25), each its own dash and end mark and named at its end, so a greyscale
//          screen reads every one; the first and last x and the lowest and highest y written beside it
import { useId, type ReactNode } from "react";
import type { Tone } from "./parts-v2";
import "./parts.css";

const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const toneCls = (base: string, tone?: Tone) => (tone && tone !== "neutral" && tone !== "accent" ? `${base} ${base}-${tone}` : base);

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

export type BarItem = { key?: string; label: string; value: number; tone?: Tone;
  /** this bar's own limit (a budget): a mark on it, and the part past it hatched */
  limit?: number };

/** A few values as bars, each named, with its figure. Down by default (one per column, for a week, months); `across`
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
          return (
            <div className={cls} key={b.key ?? i} aria-hidden="true" style={{ ["--v" as string]: part(b.value), ...(lim !== null ? { ["--lim" as string]: lim } : {}) }}>
              <span className="pa-bar-name">{b.label}</span>
              <span className="pa-bar-track">
                <span className="pa-bar-fill" />
                {over && <span className="pa-bar-past" />}
                {lim !== null && <span className="pa-bar-limit" />}
                {tgt !== null && <span className="pa-bar-target" />}
              </span>
              <span className="pa-bar-value">{say(b.value)}{over ? <span className="pa-bar-over-word"> over</span> : null}</span>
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
const seriesCls = (base: string, i: number, tone?: Tone) => `${base} pa-trend-s pa-trend-s${i}${tone && tone !== "neutral" && tone !== "accent" ? ` pa-trend-${tone}` : ""}`;

/** Word x in order: every series' own order kept, and the author's `order` over any series it disagrees with; where
 *  nothing says which of two comes first, the one met first. Where the series go round in a circle (one gives Mon then
 *  Tue, another Tue then Mon), the circle is broken at the word in it met first; no word outside it moves. */
function wordOrder(lists: readonly (readonly (string | number)[])[], order: readonly (string | number)[]): (string | number)[] {
  type X = string | number;
  const rank = new Map<X, number>(), after = new Map<X, Set<X>>(), before = new Map<X, number>();
  const told = new Map(order.map((x, k) => [x, k]));
  const link = (a: X, b: X) => { if (a !== b && !after.get(a)!.has(b)) { after.get(a)!.add(b); before.set(b, before.get(b)! + 1); } };
  for (const list of [...lists, order]) for (const x of list) if (!rank.has(x)) { rank.set(x, rank.size); after.set(x, new Set()); before.set(x, 0); }
  for (const list of lists) for (let k = 1; k < list.length; k++) {
    const a = list[k - 1], b = list[k];
    if (!(told.has(a) && told.has(b) && told.get(a)! > told.get(b)!)) link(a, b);
  }
  for (let k = 1; k < order.length; k++) link(order[k - 1], order[k]);
  const left = new Set(rank.keys()), out: X[] = [];
  const first = (xs: X[]) => xs.reduce((a, b) => (rank.get(b)! < rank.get(a)! ? b : a));
  // (a word on a circle: one it comes before, among those left, comes before it again)
  const circles = (x: X) => {
    const seen = new Set<X>(), todo = [...after.get(x)!];
    while (todo.length) { const y = todo.pop()!; if (y === x) return true; if (!left.has(y) || seen.has(y)) continue; seen.add(y); todo.push(...after.get(y)!); }
    return false;
  };
  while (left.size) {
    const free = [...left].filter((x) => before.get(x) === 0);
    const x = first(free.length ? free : [...left].filter(circles));
    left.delete(x);
    out.push(x);
    for (const y of after.get(x)!) before.set(y, before.get(y)! - 1);
  }
  return out;
}

/** Up to four series over time (or any order), as lines: `series` is `[{ name, points: [{ x, y }], tone? }]`, oldest
 *  first. The first and last x are named under it, the lowest and highest y beside it (`format` writes a figure), and
 *  each line is named at its end. Word x keep each series' order; `order` gives it where they can't (one series has
 *  Mon, another Tue). `area` shades under each line; `target` draws a dashed line across, named under it. `label` says
 *  the finding in words; `table` adds the figures as a table for a screen reader (level 25). */
export function Trend({ series, label, area, format, table, target, order }: {
  series: readonly TrendSeries[]; label: string; area?: boolean; format?: (n: number) => string; table?: boolean;
  target?: { value: number; label: string }; order?: readonly string[];
}) {
  const id = useId();
  const say = (n: number) => (format ? format(n) : String(Math.round(n * 100) / 100));
  const lines = series.slice(0, 4).map((s) => ({ ...s, points: (s.points ?? []).filter((p) => finite(p?.y) && (typeof p.x === "string" || finite(p.x))) }));
  // the x axis: numbers on a scale when every x is a number; else words in the series' order (and `order`'s)
  const seen = new Set(lines.flatMap((s) => s.points.map((p) => p.x)));
  const numeric = seen.size > 0 && [...seen].every((x) => typeof x === "number");
  const xs: (string | number)[] = numeric
    ? [...seen].sort((a, b) => (a as number) - (b as number))
    : wordOrder(lines.map((s) => s.points.map((p) => p.x)), (order ?? []).filter((x) => seen.has(x)));
  const x0 = numeric ? (xs[0] as number) : 0, x1 = numeric ? (xs[xs.length - 1] as number) : Math.max(0, xs.length - 1);
  const place = new Map(xs.map((x, k) => [x, k]));
  const xAt = (x: string | number) => {
    const v = numeric ? (x as number) : place.get(x)!;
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
  const xName = (x: string | number) => String(x);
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
              {Math.abs((lineEndY.get(i) ?? 0) - nameY.get(i)!) > 1 && <span className={`pa-trend-key pa-trend-${SHAPE[i]}`} />}<span className="pa-trend-word">{s.name}</span>
            </span>
          ))}
        </div>
        <div className="pa-trend-x" aria-hidden="true">
          {xs.length > 0 && <span>{xName(xs[0])}</span>}
          {xs.length > 1 && <span>{xName(xs[xs.length - 1])}</span>}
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
            <tr key={k}><th scope="row">{xName(x)}</th>{byX.map((m, i) => { const p = m.get(x); return <td key={i}>{p ? say(p.y) : ""}</td>; })}</tr>
          ))}</tbody>
          {tgt !== null && <tfoot><tr><th scope="row">{target!.label}</th><td colSpan={Math.max(1, lines.length)}>{say(tgt)}</td></tr></tfoot>}
        </table></div>
      )}
    </figure>
  );
}
