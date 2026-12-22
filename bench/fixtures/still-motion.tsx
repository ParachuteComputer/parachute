// A bench fixture (docs/BENCH.md): a spinner that turns forever, started by its own script (`element.animate`) rather
// than the motion tokens or CSS. A CSS animation can't keep moving in a still look any more: the frame's guard layer
// (kit/frameCss.ts GUARD_CSS) sets every one to 0s there. A script's own motion is the applet's to hold (`still()`), so it
// keeps turning in Daylight, and that is what the bench must catch.
import { useEffect, useRef } from "react";
import { Page } from "parachute";

export default function StillMotion() {
  const spin = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const a = spin.current?.animate([{ transform: "rotate(0turn)" }, { transform: "rotate(1turn)" }], { id: "bench-spin", duration: 1000, iterations: Infinity });
    return () => a?.cancel();
  }, []);
  return (
    <Page title="Still motion">
      <p>Waiting <span ref={spin} aria-hidden="true" style={{ display: "inline-block" }}>◐</span></p>
    </Page>
  );
}
