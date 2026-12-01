// Back returns to the scroll you left (docs/NAVIGATION.md, rule 3; T-476, Aaron 12-01: "I clicked back and it brought
// me to home screen instead of to where I was on settings"). The shell's own screens scroll the window, and each is
// drawn again when the person comes back to it, in pieces as its reads answer. So the app keeps where each history
// entry was scrolled to, and on Back (the app's, the phone's, the browser's) puts the screen there again as soon as it
// is tall enough. A new screen starts at its top. The frame and applets scroll inside themselves and are kept running,
// so they are where they were left already.
import { useLayoutEffect, useRef } from "react";
import { useLocation, useNavigationType } from "react-router";

/** Where each history entry of this tab was scrolled to, by react-router's key for it. */
const left = new Map<string, number>();
const MOST = 200;

/** What a person does that means "I'm scrolling myself now": a restore still waiting for the page to grow gives way. */
const TAKES_OVER = ["pointerdown", "wheel", "touchstart", "keydown"] as const;

/** Put the window at `y`, now if the page is that tall, else as soon as it has grown to it. Returns the way to stop. */
export function scrollWhenTall(y: number, win: Window = window): () => void {
  const doc = win.document.documentElement;
  const fits = () => doc.scrollHeight - win.innerHeight >= y;
  win.scrollTo(0, y);
  if (y <= 0 || fits() || typeof ResizeObserver !== "function") return () => {};
  let off = () => {};
  const ro = new ResizeObserver(() => { win.scrollTo(0, y); if (fits()) off(); });
  off = () => { ro.disconnect(); for (const t of TAKES_OVER) win.removeEventListener(t, off, true); };
  ro.observe(win.document.body);
  for (const t of TAKES_OVER) win.addEventListener(t, off, { capture: true, passive: true });
  return () => off();
}

/** Keep each entry's scroll, and give it back on Back or Forward. Mounted once, by the shell. */
export function useScrollMemory() {
  const location = useLocation();
  const type = useNavigationType();
  const at = useRef(location);
  const first = useRef(true);
  useLayoutEffect(() => {
    // the browser's own restoring runs before the screen is drawn again, and lands short
    try { history.scrollRestoration = "manual"; } catch { /* left to the browser */ }
    const scrolled = () => {
      left.delete(at.current.key); left.set(at.current.key, Math.round(window.scrollY));
      if (left.size > MOST) left.delete(left.keys().next().value!);
    };
    addEventListener("scroll", scrolled, { passive: true });
    return () => removeEventListener("scroll", scrolled);
  }, []);
  useLayoutEffect(() => {
    const was = at.current;
    at.current = location;
    if (first.current) { first.current = false; return; }
    if (was.key === location.key) return;
    if (type === "POP") return scrollWhenTall(left.get(location.key) ?? 0);
    // a new screen starts at its top; the same screen with another question or part (#account) stays where it is, or
    // goes where its own code takes it
    if (type === "PUSH" && was.pathname !== location.pathname && !location.hash) window.scrollTo(0, 0);
    return undefined;
  }, [location, type]);
}
