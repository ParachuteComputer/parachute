import { useEffect, type MouseEvent, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { atFirstEntry, homeName as homeNow, nameBehind, nameEntry, placeName } from "./history";
import { Glyph } from "./Glyph";

/** In the shell: one step back in this tab's history, or the launcher when this is its first entry (a start, a link
 *  from outside). In a frame, history is the shell's: the frame's navigator asks the shell, which does the same. */
export function backOrLauncher(nav: (to: string | number, o?: { replace?: boolean }) => void) {
  if (!atFirstEntry()) nav(-1); else nav("/", { replace: true });
}

/** The one top bar: Back (when there is somewhere to go back to) with the name of where it goes, the title, and ⋯: the way to Settings, or, with
 *  `onMenu`, the screen's own menu (a running applet's: Stop, Revoke, Settings). Back always goes one step back in what
 *  the person did (docs/NAVIGATION.md, rule 3). A screen that names an address (`back="/settings"`) names only where
 *  Back goes when there is no step to go back to: a start, or a link from outside, opened on that screen. (In the frame
 *  the history is the shell's, and this document's own says "first" always: only dead ends name an address there.) */
export function Bar({ title, glyph, quietTitle, named, label, back, deadEnd, onBack, onMenu, children }: { title: string;
  /** optional mark drawn via `<Glyph />` beside the title (never raw Unicode string interpolation) */ glyph?: string;
  /** visually suppress a redundant bar title when the screen's own root `<Page title>` already shows the exact same heading */ quietTitle?: boolean;
  back?: string | true;
  /** what Back to this screen calls it, when not its title (an applet's name without its mark) */ named?: string;
  /** where Back goes, when the screen knows better than the history (an applet's own screen: the one under it) */ label?: string | null;
  /** A screen with nothing to go back for ("Not here", a link that can't be opened): Back always leaves for the place
   *  it names, in this screen's place, so the entries behind it (more of the same) aren't walked one by one. */
  deadEnd?: boolean;
  onBack?: (nav: (to: string | number, o?: { replace?: boolean }) => void) => void; onMenu?: () => void; children?: ReactNode }) {
  // a plain tap goes back; with a modifier (a new tab) the link is the named address, as any link
  const plain = (e: MouseEvent) => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
  const nav = useNavigate();
  const go = nav as (to: string | number, o?: { replace?: boolean }) => void;
  // what this entry is called, for the ‹ of the screen after it (docs/NAVIGATION.md, rule 3)
  const { key, pathname } = useLocation();
  useEffect(() => { nameEntry(key, named ?? title, pathname); }, [key, named, title, pathname]);
  // where Back goes: the screen under this one, by name; with nothing behind (or a dead end), the place it names
  const homeName = homeNow();
  const found = (deadEnd || atFirstEntry() ? (typeof back === "string" ? placeName(back, homeName ?? "") : homeName) : nameBehind(homeName ?? "")) ?? null;
  // what the screen says wins; else what the history says, but never the screen it is on (the home at a start, whose
  // Back goes nowhere else)
  const where = label ?? (found && found !== (named ?? title) ? found : null);
  const arrow = <><span className="bar-arrow" aria-hidden="true">‹</span>{where && <span className="bar-where">{where}</span>}</>;
  const aria = where ? `Back to ${where}` : "Back";
  return (
    <header className="bar">
      {back === true ? <button type="button" className="bar-back" aria-label={aria} onClick={() => (onBack ? onBack(go) : nav(-1))}>{arrow}</button>
        : back ? <Link className="bar-back" aria-label={aria} to={back} replace onClick={(e) => { if (!deadEnd && plain(e) && !atFirstEntry()) { e.preventDefault(); nav(-1); } }}>{arrow}</Link> : <span className="bar-mark" aria-hidden="true">◠</span>}
      <h1 className={quietTitle ? "bar-title bar-title-quiet" : "bar-title"}>
        {glyph && <span className="bar-title-glyph" aria-hidden="true"><Glyph g={glyph} /></span>}
        <span className="bar-title-text">{title}</span>
      </h1>
      {children}
      {onMenu ? <button type="button" className="bar-menu" aria-label="Menu" aria-haspopup="dialog" onClick={onMenu}>⋯</button>
        : <Link className="bar-menu" aria-label="Settings" to="/settings">⋯</Link>}
    </header>
  );
}
