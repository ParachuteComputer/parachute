// The four small parts for what applets drew by hand most (T-476 appletkit, Aaron's yes to call a, 12-01): a figure that
// matters, a status as a word, how far along, and things on one line. Measured first: asked for a status tag, big
// numbers or a progress bar, AIs wrote a pill, a px font or a width that animates (eval, 14 of 20 applets broke a rule),
// and with the rules they wrote it plainer (a word, small numbers). Each is drawn on the theme's tokens only
// (parts.css, "Figure, Tag, Meter, Row"), so it follows the person's look. A promise to applets: add with care.
//   Figure  a figure that matters, with its name: a count, a total
//   Tag     a status as a word in a quiet box; `wants` for the one that wants the person (never colour alone)
//   Meter   how far along, as a bar; said in words to a screen reader; it shows, it is not a control
//   Row     things on one line, apart, wrapping when there is no room
import { useId, type ReactNode } from "react";
import type { Tone } from "./parts-v2";
import "./parts.css";

/** A figure that matters, with its name (a count, a total), in a block that stands apart. Several side by side go in a
 *  `pa-grid`. `note`: a quiet line under it. */
export function Figure({ label, value, note }: { label: ReactNode; value: ReactNode; note?: ReactNode }) {
  const id = useId();
  return (
    <div className="pa-figure" role="group" aria-labelledby={id}>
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
 *  it is not a control. A value past `of` draws the bar full. */
export function Meter({ value, of, label }: { value: number; of: number; label: string }) {
  const max = Number.isFinite(of) && of > 0 ? of : 0;
  const now = Number.isFinite(value) ? Math.max(0, value) : 0;
  const part = max ? Math.min(1, now / max) : 0;
  return (
    // with no goal there is no value to say: a screen reader hears the label alone
    <div className="pa-meter" role="progressbar" aria-label={label} {...(max ? { "aria-valuemin": 0, "aria-valuemax": max, "aria-valuenow": Math.min(now, max) } : {})}>
      <span className="pa-meter-fill" style={{ transform: `scaleX(${part})` }} />
    </div>
  );
}

/** Things on one line, apart (a word at each end), wrapping when there is no room. `quiet`: in the quiet small text,
 *  as a line under a title. */
export function Row({ quiet, children }: { quiet?: boolean; children?: ReactNode }) {
  return <div className={quiet ? "pa-spread pa-spread-quiet" : "pa-spread"}>{children}</div>;
}
