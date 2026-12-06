// The frame's card reads every vault on the device once allowed, and replaces the home screen the moment a frame record
// lands: a tap already on its way (meant for the screen it replaced) must not answer it. Use it counts only once the
// card has settled on screen (ui/press.ts), as the applet card's Allow does (T-576, 2026-12-06 audit P2-2).
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router";
import FrameCard from "./FrameCard";
import { LINK_OUT_HOLD_MS } from "./frameSource";

// jsdom can't make a trusted event: call the button's own handlers as a real tap would (isTrusted, a pointer down first)
type Handlers = { onPointerDown: (e: unknown) => void; onClick: (e: unknown) => void };
const handlers = (el: Element): Handlers => {
  const k = Object.keys(el).find((x) => x.startsWith("__reactProps$"));
  return (el as unknown as Record<string, Handlers>)[k!];
};

describe("the frame's card: Use it", () => {
  let now = 1000;
  let rafs = new Map<number, FrameRequestCallback>();
  let next = 1;
  beforeEach(() => {
    vi.useFakeTimers();
    now = 1000; rafs = new Map(); next = 1;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { const id = next++; rafs.set(id, cb); return id; });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => { rafs.delete(id); });
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });
  const advance = (ms: number) => { now += ms; vi.advanceTimersByTime(ms); };
  const paint = () => { const q = [...rafs.values()]; rafs.clear(); q.forEach((cb) => cb(now)); };
  const tap = async (b: Element) => {
    const h = handlers(b);
    await act(async () => { h.onPointerDown({ timeStamp: now, isTrusted: true }); h.onClick({ timeStamp: now + 1, isTrusted: true, detail: 1 }); await Promise.resolve(); });
  };
  // the card for a record this device hasn't read: allowFrame answers that it changed again, which shows that it ran
  const card = () => render(<MemoryRouter><FrameCard vault="home" noteId="n1" path="Parachute/Frame" hash="tsx:abc" changed={null} /></MemoryRouter>);
  const ran = (c: HTMLElement) => c.querySelector('[role="alert"]')?.textContent ?? null;

  it("a tap that lands as the card appears doesn't allow it", async () => {
    const { container, getByRole } = card();
    const use = getByRole("button", { name: "Use it" });
    expect(use.getAttribute("aria-disabled")).toBe("true");
    await tap(use);
    expect(ran(container)).toBeNull();
    act(() => { advance(16); paint(); });
    act(() => { advance(16); paint(); });
    act(() => { advance(300); });
    await tap(use);
    expect(ran(container)).toBeNull();
  });

  it("a tap once the card has settled does", async () => {
    const { container, getByRole } = card();
    const use = getByRole("button", { name: "Use it" });
    act(() => { advance(16); paint(); });
    act(() => { advance(16); paint(); });
    act(() => { advance(LINK_OUT_HOLD_MS + 60); });
    expect(use.getAttribute("aria-disabled")).toBe("false");
    await tap(use);
    await act(async () => { await Promise.resolve(); });
    expect(ran(container)).toMatch(/changed again/);
  });
});
