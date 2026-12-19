// Small charts (Kit v2.5, level 24; docs/design/2026-12-19-deep-customization-and-applet-craft.md §7.1a), so an applet
// shows the shape of its numbers without drawing its own SVG (the craft audit of 12-19: four of five applets hand-rolled
// one, 150 to 250 lines each). Each is drawn on the theme's tokens (parts.css, "Charts"), says its finding in words to a
// screen reader (`label`, role="img"), and is read without hue: values are written beside the marks, a series end is a
// dot, a bar past its limit is hatched, the ring's done part is thicker than its track. In Daylight every mark is ink.
// Nothing moves: a chart is drawn where it lands.
//   Spark  a line of values in a row, a stat or a sentence, the last one dotted
//   Bars   a few values as bars, down or across, each named and with its figure; a target line, a limit per bar
//   Ring   how far along as a ring, with what to say in its middle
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
        <table className="pa-unseen" id={`${id}-t`}>
          <caption>{label}</caption>
          <tbody>{rows.map((b, i) => <tr key={b.key ?? i}><th scope="row">{b.label}</th><td>{say(b.value)}{finite(b.limit) ? ` of ${say(b.limit)}` : ""}</td></tr>)}</tbody>
          {tgt !== null && <tfoot><tr><th scope="row">{target!.label}</th><td>{say(target!.value)}</td></tr></tfoot>}
        </table>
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
