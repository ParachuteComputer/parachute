import { act, cleanup, render } from "@testing-library/react";
import type { KeyboardEvent, MouseEvent, PointerEvent } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSettledPress } from "./press";

type Api = ReturnType<typeof useSettledPress>;

function Harness({ holdMs, epoch = null, api }: { holdMs: number; epoch?: unknown; api: { current: Api | null } }) {
  const press = useSettledPress(holdMs, epoch);
  api.current = press;
  return <button type="button" {...press.bind}>Allow</button>;
}

const ptrEvent = (timeStamp: number) => ({ timeStamp, isTrusted: true } as unknown as PointerEvent);
const mouseEvent = (timeStamp: number, { detail = 1, isTrusted = true } = {}) => ({ timeStamp, detail, isTrusted } as unknown as MouseEvent);
const keyEvent = (key: string, timeStamp: number, repeat = false) => ({ key, timeStamp, repeat } as unknown as KeyboardEvent);

describe("useSettledPress", () => {
  let now = 1000;
  let rafs = new Map<number, FrameRequestCallback>();
  let nextRaf = 1;

  beforeEach(() => {
    vi.useFakeTimers();
    now = 1000;
    rafs = new Map();
    nextRaf = 1;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { const id = nextRaf++; rafs.set(id, cb); return id; });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => { rafs.delete(id); });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  const advance = (ms: number) => { now += ms; vi.advanceTimersByTime(ms); };
  const flushRaf = () => {
    const q = [...rafs.entries()];
    rafs.clear();
    for (const [, cb] of q) cb(now);
  };
  const pressAt = (api: Api, at: number) => {
    api.bind.onPointerDown(ptrEvent(at));
    return api.counts(mouseEvent(at + 1));
  };

  it("never arms before holdMs has passed since the second paint frame (slow rAF in WebKit)", () => {
    const api: { current: Api | null } = { current: null };
    const { getByRole } = render(<Harness holdMs={700} api={api} />);
    const btn = getByRole("button", { name: "Allow" });
    expect(btn.getAttribute("aria-disabled")).toBe("true");

    // Two slow frames (e.g. WebKit rAF stalled 500 ms after navigation): still not armed after 760 ms from mount.
    act(() => { advance(250); flushRaf(); });
    act(() => { advance(250); flushRaf(); }); // paintedAt = 1500
    act(() => { advance(260); }); // t = 1760 (760 ms from mount, only 260 ms since paint)
    expect(btn.getAttribute("aria-disabled")).toBe("true");
    expect(pressAt(api.current!, now)).toBe(false);

    // Once holdMs + margin passes after paint, it arms and an immediate press counts.
    act(() => { advance(500); }); // t = 2260 (760 ms since paint)
    expect(btn.getAttribute("aria-disabled")).toBe("false");
    expect(pressAt(api.current!, now)).toBe(true);
  });

  it("rejects a press begun before holdMs after paint, and accepts one after it arms", () => {
    const api: { current: Api | null } = { current: null };
    const { getByRole } = render(<Harness holdMs={700} api={api} />);
    const btn = getByRole("button", { name: "Allow" });

    act(() => { advance(16); flushRaf(); });
    act(() => { advance(16); flushRaf(); }); // paintedAt = 1032
    act(() => { advance(400); });
    expect(btn.getAttribute("aria-disabled")).toBe("true");
    expect(pressAt(api.current!, now)).toBe(false);

    act(() => { advance(360); }); // 760 ms since paint
    expect(btn.getAttribute("aria-disabled")).toBe("false");
    expect(pressAt(api.current!, now)).toBe(true);
    expect(api.current!.counts(mouseEvent(now + 1, { isTrusted: false }))).toBe(false);
  });

  it("does not arm before paint completes even when rAF stalls past holdMs", () => {
    const api: { current: Api | null } = { current: null };
    const { getByRole } = render(<Harness holdMs={700} api={api} />);
    const btn = getByRole("button", { name: "Allow" });

    act(() => { advance(850); }); // rAFs haven't fired yet
    expect(btn.getAttribute("aria-disabled")).toBe("true");
    expect(pressAt(api.current!, now)).toBe(false);

    act(() => { flushRaf(); advance(16); flushRaf(); }); // paintedAt = 1866
    expect(btn.getAttribute("aria-disabled")).toBe("true");
    act(() => { advance(760); });
    expect(btn.getAttribute("aria-disabled")).toBe("false");
    expect(pressAt(api.current!, now)).toBe(true);
  });

  it("resets on epoch change and waits for two fresh paints before arming again", () => {
    const api: { current: Api | null } = { current: null };
    const { getByRole, rerender } = render(<Harness holdMs={700} epoch={false} api={api} />);
    const btn = getByRole("button", { name: "Allow" });

    act(() => { advance(16); flushRaf(); advance(16); flushRaf(); advance(760); });
    expect(btn.getAttribute("aria-disabled")).toBe("false");

    rerender(<Harness holdMs={700} epoch={true} api={api} />);
    expect(btn.getAttribute("aria-disabled")).toBe("true");
    act(() => { advance(200); flushRaf(); advance(200); flushRaf(); advance(400); }); // 800 ms since rerender, only 400 ms since paint
    expect(btn.getAttribute("aria-disabled")).toBe("true");
    act(() => { advance(360); }); // 760 ms since paint
    expect(btn.getAttribute("aria-disabled")).toBe("false");
    expect(pressAt(api.current!, now)).toBe(true);
  });

  it("rejects a held key repeat that began before settle, accepts a fresh Enter after settle", () => {
    const api: { current: Api | null } = { current: null };
    render(<Harness holdMs={700} api={api} />);

    act(() => { advance(16); flushRaf(); advance(16); flushRaf(); advance(760); });
    // Key already held before focus reached the button (repeat=true with no prior keydown)
    api.current!.bind.onKeyDown(keyEvent("Enter", now, true));
    expect(api.current!.counts(mouseEvent(now + 1, { detail: 0 }))).toBe(false);
    // Fresh Enter press after settle
    api.current!.bind.onKeyDown(keyEvent("Enter", now + 10, false));
    expect(api.current!.counts(mouseEvent(now + 11, { detail: 0 }))).toBe(true);
  });

  it("reschedules if setTimeout wakes up before holdMs + 50 has elapsed on performance.now()", () => {
    const api: { current: Api | null } = { current: null };
    const { getByRole } = render(<Harness holdMs={700} api={api} />);
    const btn = getByRole("button", { name: "Allow" });

    act(() => { advance(16); flushRaf(); advance(16); flushRaf(); }); // paintedAt = 1032
    // Simulate timer waking up after 750 ms of timer ticks while monotonic clock only moved 680 ms.
    act(() => { now += 680; vi.advanceTimersByTime(750); });
    expect(btn.getAttribute("aria-disabled")).toBe("true");
    // Remaining 70 ms passes on both clock and timer -> now armed.
    act(() => { advance(70); });
    expect(btn.getAttribute("aria-disabled")).toBe("false");
    expect(pressAt(api.current!, now)).toBe(true);
  });
});
