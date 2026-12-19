// The parts that give a screen its shape (Kit v2.5, level 24; docs/design/2026-12-19-deep-customization-and-applet-craft.md
// §7.1a): the level between a page's title and a list's label, the one thing a screen is about, a message in the flow of
// the page, and a record's facts to read. Each is drawn on the theme's tokens only (parts.css, "Compose"), so it follows
// the person's look; a tone always comes with words or an icon, and in Daylight a tint is paper with a 2px ink rule.
// A promise to applets: add with care, never change a prop's meaning.
//   Section  a titled group: a heading (an <h2>) with a quiet line and an action at its right
//   Lead     the one thing this screen is about: a figure in the display face, its name, a line, its actions
//   Callout  something to know or to do, in the flow of the page: a tone's fill, an edge, an icon, one action
//   Facts    a record's facts to read, label over value, one to three across
import { useId, type ReactNode } from "react";
import { Icon, type IconName } from "./icons";
import { Button } from "./screen";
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
 *  over it, a `note` under it, `actions` (Buttons) and a `media` beside it. On the accent's tint, or a `tone`'s; in
 *  Daylight, paper with a 2px rule. One per screen. */
export function Lead({ kicker, title, value, note, tone, media, actions }: { kicker?: ReactNode; title: ReactNode; value?: ReactNode; note?: ReactNode; tone?: Tone; media?: ReactNode; actions?: ReactNode }) {
  const id = useId();
  const cls = ["pa-lead", tone && tone !== "accent" && `pa-lead-${tone}`, has(media) && "pa-lead-has-media"].filter(Boolean).join(" ");
  return (
    <section className={cls} aria-labelledby={id}>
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
