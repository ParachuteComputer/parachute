// @vitest-environment jsdom
// DOM & focus invariants for KeptApplets (src/shell/kept.tsx), KeptFrame (src/shell/FrameArea.tsx), and placeMotion
// (src/shell/placeMotion.ts) (T-685):
// - Hidden kept containers use data-kept-hidden + aria-hidden + inert (NOT HTML hidden / display: none) so inner
//   scrollTop survives tab switches.
// - Transitioning shown -> hidden clears focus if activeElement sits inside the kept container.
// - onScreen() returns false for an iframe inside a hidden kept container even when getClientRects() is non-empty.
// - placeMotion skips hidden kept containers when picking the screen to animate.
import { act, cleanup, render } from "@testing-library/react";
import { useEffect } from "react";
import { MemoryRouter, useLocation, useNavigate } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { onScreen } from "./appDeps";

vi.mock("../views/AppletScreen", () => ({
  default: function MockAppletScreen() {
    const { keepable } = useKeptMock();
    useEffect(() => { keepable(true); }, [keepable]);
    return (
      <main className="screen applet-screen">
        <iframe className="applet-frame" title="Mock" tabIndex={0} />
      </main>
    );
  },
}));

vi.mock("./FrameHost", () => ({
  default: function MockFrameHost() {
    return <iframe className="app-frame" title="Parachute" tabIndex={0} />;
  },
}));

let useKeptMock!: typeof import("./kept").useKept;

import { KeptApplets, keptId, useKept } from "./kept";
import { KeptFrame } from "./FrameArea";
import { arrivePlace } from "./placeMotion";
useKeptMock = useKept;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("KeptApplets hide/show transitions (T-685)", () => {
  it("hides via data-kept-hidden/aria-hidden/inert without HTML hidden, blurs focused iframe, and marks onScreen=false", () => {
    let go!: (to: string) => void;

    function Host() {
      const navigate = useNavigate();
      const location = useLocation();
      go = navigate;
      return <KeptApplets active={keptId(location) !== null} />;
    }

    const { container } = render(
      <MemoryRouter initialEntries={["/v/home/a/chat"]}>
        <Host />
      </MemoryRouter>,
    );

    const slot = container.querySelector<HTMLDivElement>(".kept-applet")!;
    const frame = container.querySelector<HTMLIFrameElement>("iframe.applet-frame")!;
    expect(slot).toBeTruthy();
    expect(frame).toBeTruthy();
    frame.getClientRects = () => [{}] as unknown as DOMRectList;
    frame.focus();
    expect(document.activeElement).toBe(frame);
    expect(onScreen(frame)).toBe(true);

    // Transition to hidden
    act(() => {
      go("/settings");
    });

    // Same DOM node stays mounted and never gets HTML hidden (display: none)
    expect(container.querySelector(".kept-applet")).toBe(slot);
    expect(slot.hasAttribute("hidden")).toBe(false);
    expect(slot.hasAttribute("data-kept-hidden")).toBe(true);
    expect(slot.getAttribute("aria-hidden")).toBe("true");
    expect(slot.hasAttribute("inert") || (slot as HTMLElement & { inert?: boolean }).inert === true).toBe(true);
    // Focus was cleared out of the hidden iframe
    expect(document.activeElement).not.toBe(frame);
    expect(slot.contains(document.activeElement)).toBe(false);
    // Security invariant: onScreen is false even though getClientRects() is non-empty
    expect(onScreen(frame)).toBe(false);

    // Transition back to shown
    act(() => {
      go("/v/home/a/chat");
    });

    expect(slot.hasAttribute("data-kept-hidden")).toBe(false);
    expect(slot.getAttribute("aria-hidden")).toBeNull();
    expect(onScreen(frame)).toBe(true);
  });

  it("KeptFrame hides via data-kept-hidden/aria-hidden/inert without HTML hidden and blurs focus inside", () => {
    const { container, rerender } = render(
      <MemoryRouter initialEntries={["/applets"]}>
        <KeptFrame shown={true} />
      </MemoryRouter>,
    );
    const wrap = container.querySelector<HTMLDivElement>(".kept-frame")!;
    const btn = document.createElement("button");
    wrap.append(btn);
    btn.focus();
    expect(document.activeElement).toBe(btn);
    expect(wrap.hasAttribute("hidden")).toBe(false);
    expect(wrap.hasAttribute("data-kept-hidden")).toBe(false);

    rerender(
      <MemoryRouter initialEntries={["/settings"]}>
        <KeptFrame shown={false} />
      </MemoryRouter>,
    );
    expect(wrap.hasAttribute("hidden")).toBe(false);
    expect(wrap.hasAttribute("data-kept-hidden")).toBe(true);
    expect(wrap.getAttribute("aria-hidden")).toBe("true");
    expect(wrap.hasAttribute("inert") || (wrap as HTMLElement & { inert?: boolean }).inert === true).toBe(true);
    expect(document.activeElement).not.toBe(btn);
    btn.remove();
  });

  it("placeMotion skips hidden [data-kept-hidden] applets and animates the visible screen", () => {
    const hiddenWrap = document.createElement("div");
    hiddenWrap.className = "kept-applet";
    hiddenWrap.setAttribute("data-kept-hidden", "");
    const hiddenScreen = document.createElement("main");
    hiddenScreen.className = "screen applet-screen";
    hiddenScreen.getClientRects = () => [{}] as unknown as DOMRectList;
    const hiddenAnimate = vi.fn();
    hiddenScreen.animate = hiddenAnimate;
    hiddenWrap.append(hiddenScreen);

    const visibleScreen = document.createElement("main");
    visibleScreen.className = "screen";
    visibleScreen.getClientRects = () => [{}] as unknown as DOMRectList;
    const visibleAnimate = vi.fn();
    visibleScreen.animate = visibleAnimate;

    document.body.append(hiddenWrap, visibleScreen);
    document.documentElement.style.setProperty("--t-state", "200ms");
    document.documentElement.style.setProperty("--shift", "18px");

    const raf = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => { cb(0); return 0; });
    try {
      arrivePlace("PUSH");
      expect(hiddenAnimate).not.toHaveBeenCalled();
      expect(visibleAnimate).toHaveBeenCalledTimes(1);
    } finally {
      raf.mockRestore();
      hiddenWrap.remove();
      visibleScreen.remove();
      document.documentElement.style.removeProperty("--t-state");
      document.documentElement.style.removeProperty("--shift");
    }
  });
});
