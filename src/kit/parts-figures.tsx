// The four small parts for what applets drew by hand most (T-476 appletkit, Aaron's yes to call a, 12-01): a figure that
// matters, a status as a word, how far along, and things on one line. Measured first: asked for a status tag, big
// numbers or a progress bar, AIs wrote a pill, a px font or a width that animates (eval, 14 of 20 applets broke a rule),
// and with the rules they wrote it plainer (a word, small numbers). Each is drawn on the theme's tokens only
// (parts.css, "Figure, Tag, Meter, Row"), so it follows the person's look. A promise to applets: add with care.
//   Figure  a figure that matters, with its name: a count, a total
//   Tag     a status as a word in a quiet box; `wants` for the one that wants the person (never colour alone)
//   Meter   how far along, as a bar; said in words to a screen reader; it shows, it is not a control (level 24: a tone, a
//           limit marked on it and what is past it hatched)
//   Row     things on one line, apart, wrapping when there is no room
import { useId, type ReactNode } from "react";
import type { Tone } from "./parts-v2";
import "./parts.css";

/** A figure that matters, with its name (a count, a total), in a block that stands apart. Several side by side go in a
 *  `pa-grid`. `note`: a quiet line under it. */
export function Figure({ label, value, note, plain }: { label: ReactNode; value: ReactNode; note?: ReactNode; /** no box of its own: inside a Card, a Lead or a Section (level 24) */ plain?: boolean }) {
  const id = useId();
  return (
    <div className={plain ? "pa-figure pa-figure-plain" : "pa-figure"} role="group" aria-labelledby={id}>
      <span className="pa-figure-label" id={id}>{label}</span>
      <span className="pa-figure-value">{value}</span>
      {note !== undefined && note !== null && note !== "" && <span className="pa-figure-note">{note}</span>}
    </div>
  );
}

/** A status as a word in a quiet box ("Active", "Paused"). `tone` gives a semantic tint (`success`, `warning`,
 *  `danger`, `info`, `accent`, `neutral`); `wants` marks the one that wants the person ("Overdue"). Always paired
 *  with clear words so Daylight remains legible. */
export function Tag({ wants, tone, children }: { wants?: boolean; tone?: Tone; children?: ReactNode }) {
  const cls = ["pa-tag", wants && "pa-tag-wants", tone && tone !== "neutral" && `pa-tag-${tone}`].filter(Boolean).join(" ");
  return <span className={cls}>{children}</span>;
}

/** How far along (3 of 5 this week), as a bar. `label` is what a screen reader says ("Stretching: 3 of 5"). It shows;
 *  it is not a control. A value past `of` draws the bar full. Level 24: `tone` colours the bar (say the status in words
 *  too); `limit` marks a line on it (a budget inside a longer bar), and past it the bar is over: what is past the limit
 *  is hatched and in the danger colour, never colour alone. `over` says it is over whatever the numbers. */
export function Meter({ value, of, label, tone, limit, over }: { value: number; of: number; label: string; tone?: Tone; limit?: number; over?: boolean }) {
  const max = Number.isFinite(of) && of > 0 ? of : 0;
  const now = Number.isFinite(value) ? Math.max(0, value) : 0;
  const part = max ? Math.min(1, now / max) : 0;
  const lim = typeof limit === "number" && Number.isFinite(limit) && limit >= 0 && max ? Math.min(1, limit / max) : null;
  const isOver = over === true || (lim !== null && now > (limit as number));
  // today's props alone: today's markup
  if (!tone && lim === null && !isOver) {
    return (
      // with no goal there is no value to say: a screen reader hears the label alone
      <div className="pa-meter" role="progressbar" aria-label={label} {...(max ? { "aria-valuemin": 0, "aria-valuemax": max, "aria-valuenow": Math.min(now, max) } : {})}>
        <span className="pa-meter-fill" style={{ transform: `scaleX(${part})` }} />
      </div>
    );
  }
  const cls = ["pa-meter", tone && tone !== "neutral" && `pa-meter-${tone}`, (lim !== null || isOver) && "pa-meter-marked", isOver && "pa-meter-over"].filter(Boolean).join(" ");
  // over: the fill stops at the limit and the part past it is drawn apart (hatched), so it reads without colour
  const upTo = isOver && lim !== null ? Math.min(part, lim) : part;
  // over with no limit inside the bar (none given, or at its end): the whole fill is drawn as over
  const past = isOver && lim !== null && part > lim;
  return (
    <div className={cls} data-past={isOver ? (past ? "part" : "all") : undefined} role="progressbar" aria-label={label} {...(max ? { "aria-valuemin": 0, "aria-valuemax": max, "aria-valuenow": Math.min(now, max) } : {})}>
      {/* a hatch is sized by width, not scaled, so its stripes stay stripes however little is over */}
      <span className="pa-meter-fill" style={isOver && !past ? { width: `${upTo * 100}%`, transform: "none" } : { transform: `scaleX(${upTo})` }} />
      {past && <span className="pa-meter-past" style={{ insetInlineStart: `${lim! * 100}%`, width: `${(part - lim!) * 100}%` }} />}
      {lim !== null && <span className="pa-meter-limit" style={{ insetInlineStart: `${lim * 100}%` }} />}
    </div>
  );
}

/** Things on one line, apart (a word at each end), wrapping when there is no room. `quiet`: in the quiet small text,
 *  as a line under a title. */
export function Row({ quiet, children }: { quiet?: boolean; children?: ReactNode }) {
  return <div className={quiet ? "pa-spread pa-spread-quiet" : "pa-spread"}>{children}</div>;
}
