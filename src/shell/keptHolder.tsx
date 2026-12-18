// What holds a kept screen: an applet's (shell/kept.tsx) or the frame's (shell/FrameArea.tsx). Its own module, so the
// frame area needn't import the kept applets' module (and with it every applet screen).
import { useLayoutEffect, useRef, type ReactNode } from "react";

/** What holds a kept screen (an applet's, or the frame's: shell/FrameArea.tsx). Hidden, it keeps its box (styles.css
 *  `[data-kept-hidden]`: not display: none, which in Chromium puts every scroller in its frame back at the top), and is
 *  inert and out of reach: a focus inside it leaves as it hides, so no key goes to a screen no one sees. */
export function KeptHolder({ className, shown, children }: { className: string; shown: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (!shown && active instanceof HTMLElement && ref.current?.contains(active)) active.blur();
  }, [shown]);
  return (
    <div ref={ref} className={className} data-kept-hidden={shown ? undefined : ""} aria-hidden={!shown || undefined} inert={!shown}
      onFocusCapture={(e) => { if (!shown && e.target instanceof HTMLElement) e.target.blur(); }}>
      {children}
    </div>
  );
}
