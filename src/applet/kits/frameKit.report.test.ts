// The frame's report of its run (T-721, src/applet/report.ts): a call refused that it didn't catch, an uncaught error,
// or, with nothing wrong, "ok" a moment after it drew; only the first line, a short stack and the frame's size; a few
// at most per run.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error jsdom ships no types; vitest's own environment uses it the same way
import { JSDOM } from "jsdom";
import { FRAME_KIT } from "./frameKit";

type Report = { status: string; phase: string | null; message: string | null; stack: string | null; viewport: { w: number; h: number }; layout: unknown };
function frame(html = "<p>Hello</p>") {
  const dom = new JSDOM(`<!doctype html><body>${html}</body>`, { runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window as unknown as Window & typeof globalThis & { eval(s: string): unknown; __parachuteReport(phase: string, e: unknown): void; __parachuteMounted(): void; __parachuteModule?: boolean };
  const reports: Report[] = [];
  Object.defineProperty(w, "parent", { value: { postMessage: (m: { type?: string; report?: Report }) => { if (m.type === "applet-report") reports.push(JSON.parse(JSON.stringify(m.report))); } }, configurable: true });
  Object.assign(w, { TextEncoder, TextDecoder });
  w.eval(FRAME_KIT);
  const rejected = (reason: unknown) => { const ev = new w.Event("unhandledrejection"); Object.defineProperty(ev, "reason", { value: reason }); w.dispatchEvent(ev); };
  const thrown = (error: Error) => w.dispatchEvent(new w.ErrorEvent("error", { error, message: error.message }));
  return { w, reports, rejected, thrown };
}

describe("the frame's report", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("plain HTML that loaded and stayed well: ok, with its size and its layout, and nothing else", () => {
    const f = frame();
    f.w.dispatchEvent(new f.w.Event("load"));
    vi.advanceTimersByTime(1400);
    expect(f.reports).toEqual([]);
    vi.advanceTimersByTime(200);
    expect(f.reports).toEqual([{ status: "ok", phase: null, message: null, stack: null, viewport: { w: f.w.innerWidth, h: f.w.innerHeight },
      layout: { sideways: false, height: 0, depth: 0, focal: false } }]);
  });

  it("its layout: how many surfaces deep, and a focal part on the first screen, in numbers and yes/no only", () => {
    const f = frame(`<div class="pa-card"><p>Private words</p><div class="pa-card"><div class="pa-figure pa-figure-plain">3</div></div></div>
      <div class="pa-figure">12</div><section class="pa-section"><h2>Groceries</h2></section>`);
    // jsdom lays nothing out: the section sits 100px down, on the first screen
    f.w.HTMLElement.prototype.getBoundingClientRect = function () { return { top: 100, height: 40, left: 0, width: 10, right: 10, bottom: 140, x: 0, y: 100, toJSON() { return {}; } } as DOMRect; };
    f.w.dispatchEvent(new f.w.Event("load"));
    vi.advanceTimersByTime(1600);
    expect(f.reports[0].layout).toEqual({ sideways: false, height: 0, depth: 2, focal: true });
    expect(JSON.stringify(f.reports)).not.toMatch(/Private|Groceries|12/);
  });

  it("no focal part when the first one is below the first screen", () => {
    const f = frame(`<section class="pa-section"><h2>Later</h2></section>`);
    f.w.HTMLElement.prototype.getBoundingClientRect = function () { return { top: 5000, height: 40, left: 0, width: 10, right: 10, bottom: 5040, x: 0, y: 5000, toJSON() { return {}; } } as DOMRect; };
    f.w.dispatchEvent(new f.w.Event("load"));
    vi.advanceTimersByTime(1600);
    expect(f.reports[0].layout).toMatchObject({ focal: false, depth: 0 });
  });

  it("a call refused that it didn't catch: an error of the call phase, and no ok after it", () => {
    const f = frame();
    f.w.dispatchEvent(new f.w.Event("load"));
    f.rejected(Object.assign(new Error("not_granted"), { code: "not_granted" }));
    vi.advanceTimersByTime(5000);
    expect(f.reports).toHaveLength(1);
    expect(f.reports[0]).toMatchObject({ status: "error", phase: "call", message: "not_granted" });
  });

  it("an uncaught error is runtime; only its first line, and a stack held to 1 KB", () => {
    const f = frame();
    const e = new Error("x is not defined\nsecond line the note said");
    e.stack = "s".repeat(5000);
    f.thrown(e);
    expect(f.reports[0]).toMatchObject({ status: "error", phase: "runtime", message: "x is not defined" });
    expect(f.reports[0].stack).toHaveLength(1024);
  });

  it("a module page says ok only once the loader drew it; one that fails says its own phase", () => {
    const f = frame('<div id="root"></div>');
    f.w.__parachuteModule = true;
    f.w.dispatchEvent(new f.w.Event("load"));
    vi.advanceTimersByTime(3000);
    expect(f.reports).toEqual([]);
    f.w.__parachuteMounted();
    vi.advanceTimersByTime(1500);
    expect(f.reports.map((r) => r.status)).toEqual(["ok"]);

    const g = frame('<div id="root"></div>');
    g.w.__parachuteModule = true;
    // a load error with nothing drawn is the loader's to say (as compile): the kit's own listener leaves it
    g.thrown(new Error("Unexpected token"));
    expect(g.reports).toEqual([]);
    g.w.__parachuteReport("compile", new Error("Unexpected token"));
    g.w.__parachuteMounted();
    vi.advanceTimersByTime(3000);
    expect(g.reports.map((r) => `${r.status}:${r.phase}`)).toEqual(["error:compile"]);
  });

  it("the browser's ResizeObserver loop note is no stop: the ok still comes", () => {
    const f = frame();
    f.w.dispatchEvent(new f.w.Event("load"));
    f.w.dispatchEvent(new f.w.ErrorEvent("error", { message: "ResizeObserver loop completed with undelivered notifications." }));
    vi.advanceTimersByTime(1600);
    expect(f.reports.map((r) => r.status)).toEqual(["ok"]);
  });

  it("a loop of errors posts five at most", () => {
    const f = frame();
    for (let i = 0; i < 50; i++) f.thrown(new Error(`boom ${i}`));
    expect(f.reports).toHaveLength(5);
  });
});
