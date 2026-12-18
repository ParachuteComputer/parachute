// @vitest-environment jsdom
// Pages with start="last" (src/kit/screen.tsx): keeps following the foot across late layout growth (images loading,
// batches arriving) even when a queued scroll event from our own scroll-to-end runs before ResizeObserver, while still
// stopping follow as soon as the person scrolls up.
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Pages } from "./screen";

afterEach(cleanup);

describe("Pages start='last'", () => {
  it("keeps following the foot when content grows before a queued programmatic scroll event fires, and stops when the person scrolls up", () => {
    let roCallback: (() => void) | null = null;
    const RealRO = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor(cb: () => void) { roCallback = cb; }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;

    try {
      const { container } = render(<Pages start="last"><p>Line</p></Pages>);
      const box = container.querySelector<HTMLDivElement>(".pa-pages")!;
      let scrollHeight = 2000;
      const clientHeight = 500;
      let scrollTop = 0;
      Object.defineProperties(box, {
        scrollHeight: { configurable: true, get: () => scrollHeight },
        clientHeight: { configurable: true, get: () => clientHeight },
        scrollTop: {
          configurable: true,
          get: () => scrollTop,
          set: (v: number) => { scrollTop = Math.max(0, Math.min(v, scrollHeight - clientHeight)); },
        },
      });

      // Simulate ResizeObserver snapping to the initial bottom (as happens after messages mount)
      roCallback!();
      expect(scrollTop).toBe(1500);

      // Before the queued scroll event from that programmatic snap fires, a late image / batch grows scrollHeight by 300px
      scrollHeight = 2300;
      fireEvent.scroll(box);

      // ResizeObserver then runs for the growth: must still follow to the new bottom (1800), not get stuck at 1500
      roCallback!();
      expect(scrollTop).toBe(1800);

      // Now the person actually scrolls up to read earlier messages
      scrollTop = 600;
      fireEvent.scroll(box);

      // Further growth must NOT jump them back down
      scrollHeight = 2600;
      roCallback!();
      expect(scrollTop).toBe(600);
    } finally {
      globalThis.ResizeObserver = RealRO;
    }
  });
});
