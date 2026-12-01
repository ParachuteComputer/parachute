import type React from "react";
import type { ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { atFirstEntry } from "./history";

/** In the shell: one step back in this tab's history, or the launcher when this is its first entry (a start, a link
 *  from outside). In a frame, history is the shell's: the frame's navigator asks the shell, which does the same. */
export function backOrLauncher(nav: (to: string | number, o?: { replace?: boolean }) => void) {
  if (!atFirstEntry()) nav(-1); else nav("/", { replace: true });
}

/** The one top bar: Back (when there is somewhere to go back to), the title, and ⋯: the way to Settings, or, with
 *  `onMenu`, the screen's own menu (a running applet's: Stop, Revoke, Settings). Back always goes one step back in what
 *  the person did (docs/NAVIGATION.md, rule 3). A screen that names an address (`back="/settings"`) names only where
 *  Back goes when there is no step to go back to: a start, or a link from outside, opened on that screen. (In the frame
 *  the history is the shell's, and this document's own says "first" always: only dead ends name an address there.) */
export function Bar({ title, back, deadEnd, onBack, onMenu, children }: { title: string; back?: string | true;
  /** A screen with nothing to go back for ("Not here", a link that can't be opened): Back always leaves for the place
   *  it names, in this screen's place, so the entries behind it (more of the same) aren't walked one by one. */
  deadEnd?: boolean;
  onBack?: (nav: (to: string | number, o?: { replace?: boolean }) => void) => void; onMenu?: () => void; children?: ReactNode }) {
  // a plain tap goes back; with a modifier (a new tab) the link is the named address, as any link
  const plain = (e: React.MouseEvent) => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
  const nav = useNavigate();
  const go = nav as (to: string | number, o?: { replace?: boolean }) => void;
  return (
    <header className="bar">
      {back === true ? <button type="button" className="bar-back" aria-label="Back" onClick={() => (onBack ? onBack(go) : nav(-1))}>‹</button>
        : back ? <Link className="bar-back" aria-label="Back" to={back} replace onClick={(e) => { if (!deadEnd && plain(e) && !atFirstEntry()) { e.preventDefault(); nav(-1); } }}>‹</Link> : <span className="bar-mark" aria-hidden="true">◠</span>}
      <h1 className="bar-title">{title}</h1>
      {children}
      {onMenu ? <button type="button" className="bar-menu" aria-label="Menu" aria-haspopup="dialog" onClick={onMenu}>⋯</button>
        : <Link className="bar-menu" aria-label="Settings" to="/settings">⋯</Link>}
    </header>
  );
}
