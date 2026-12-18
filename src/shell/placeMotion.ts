// How a page arrives (docs/LOOK.md, "Motion"; T-476 coherence, call 5): one motion language. A page a tap on a row
// opened slides in a short way from the side you are going (`--shift`, 18 px, from 0.85 opacity as every arrival does, on `--t-state`, 200 ms,
// `--ease-out`),
// and Back brings the page before in from the other side, so forward and back look different. Switching place on the
// bar doesn't move: it is done many times a minute, and the place is where you left it. Still (the theme, the
// device's reduce-motion, the Daylight) is zero: --shift and --t-state are 0 there.
import { still } from "../kit/still";

let tabAt = 0;
/** A tab on the bar was tapped: the place it shows arrives at once. */
export function fromTab() { tabAt = performance.now(); }

/** The screen now shown arrives: from the right after a step forward ("PUSH"), from the left after Back ("POP");
 *  a tab's tap, a replace (a sign-in coming back, a start) and the first screen land at once. */
export function arrivePlace(how: "PUSH" | "POP" | "REPLACE") {
  const tapped = performance.now() - tabAt < 800;
  tabAt = 0;
  if (tapped || how === "REPLACE" || still()) return;
  requestAnimationFrame(() => {
    // the screen now shown: a running applet's, the frame's (a fixed iframe: moved itself, its holder has no box), or one of the shell's
    const el = [...document.querySelectorAll<HTMLElement>(".kept-applet:not([data-kept-hidden]):not([hidden]) .applet-screen, .kept-frame:not([data-kept-hidden]):not([hidden]) .app-frame, main.screen")]
      .find((x) => x.getClientRects().length > 0 && !x.closest("[data-kept-hidden], [hidden]"));
    if (!el || typeof el.animate !== "function") return;
    const root = getComputedStyle(document.documentElement);
    const ms = parseFloat(root.getPropertyValue("--t-state")) || 0;
    const shift = parseFloat(root.getPropertyValue("--shift")) || 0;
    if (!ms || !shift) return;
    const from = how === "POP" ? -shift : shift;
    el.animate([{ opacity: 0.85, transform: `translateX(${from}px)` }, { opacity: 1, transform: "none" }],
      { duration: ms, easing: root.getPropertyValue("--ease-out").trim() || "ease-out" });
  });
}
