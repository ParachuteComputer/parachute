// Preview on the frame's card (T-1256 Slice 5): where frames run sealed, the code on the card runs before it is signed,
// under the shell's own `data-safe` line, with every call that moves or writes refused; where they run approved code
// only, no preview at all. A preview keeps nothing on the device but that it is on screen (so the card of one that
// hangs the app says so): no approval, no "shown" mark, no failure. Here the
// real frame area, frame store and bridge; the hub is faked at fetch and the self-test's verdict is given. (jsdom runs
// no script in the frame's iframe: its messages are played to the shell from its window, as a hostile frame's would be.)
import { act, cleanup, render, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router";

const gate = vi.hoisted(() => ({ mode: "sealed" as "sealed" | "approved-code" }));
vi.mock("../applet/selftest/run", () => ({ gateNow: () => gate.mode, selfTestRunning: () => false, subscribeGate: () => () => {}, useGate: () => gate.mode }));
// the frame's runtime is a build of its own (vite.config.ts frameKit); jsdom wouldn't run it
vi.mock("virtual:frame-kit", () => ({ default: { js: "", css: "" } }));

import FrameArea from "./FrameArea";
import FrameHost from "./FrameHost";
import { FRAMES_KEY, FRAME_TAG, LINK_OUT_HOLD_MS, readFrameRecord } from "./frameSource";
import { checkSheet } from "../theme/sheet";
import { SHEET_KEY, _resetThemeStoreForTest, _takeThemeRowsForTest, sheetRunsNow } from "../theme/store";
import { saveVault } from "../vault/store";
import { dropAllKept } from "../vault/readCache";

type Handlers = { onPointerDown: (e: unknown) => void; onClick: (e: unknown) => void };
const handlers = (el: Element): Handlers => (el as unknown as Record<string, Handlers>)[Object.keys(el).find((x) => x.startsWith("__reactProps$"))!];

const SOURCE = "export default function Frame() { return <p>mine</p>; }";
const answer = async (input: RequestInfo | URL) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.includes("/api/records") || url.endsWith("/api/vault")) return new Response('{"error":"not_found"}', { status: 404, headers: { "content-type": "application/json" } });
  const notes = [{ id: "f1", path: "Parachute/Frame", extension: "tsx", tags: [FRAME_TAG], content: SOURCE, metadata: { frame: {} }, createdAt: "2026-12-19T00:00:00Z", updatedAt: "2026-12-19T00:00:00Z" }];
  return new Response(JSON.stringify(url.includes("/api/notes") ? notes : {}), { status: 200, headers: { "content-type": "application/json" } });
};

let now = 1000;
let rafs = new Map<number, FrameRequestCallback>();
let next = 1;
beforeEach(() => {
  gate.mode = "sealed";
  localStorage.clear(); dropAllKept(); _resetThemeStoreForTest();
  vi.stubGlobal("fetch", vi.fn(answer));
  saveVault({ issuer: "https://hub.example", vault: "home", tokenEndpoint: "https://hub.example/oauth/token", clientId: "c", accessToken: "tok", scope: "vault:home:read vault:home:write", addedAt: "2026-12-01T00:00:00Z" });
  now = 1000; rafs = new Map(); next = 1;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { const id = next++; rafs.set(id, cb); return id; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => { rafs.delete(id); });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

const flush = () => act(async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); });
const settle = () => { for (const ms of [16, 16, LINK_OUT_HOLD_MS + 60]) act(() => { now += ms; vi.advanceTimersByTime(ms); const q = [...rafs.values()]; rafs.clear(); q.forEach((cb) => cb(now)); }); };
const tapOn = async (b: Element) => { const h = handlers(b); await act(async () => { h.onPointerDown({ timeStamp: now, isTrusted: true }); h.onClick({ timeStamp: now + 1, isTrusted: true, detail: 1 }); await Promise.resolve(); }); };
/** A message to the shell from the frame's own window. */
const fromFrame = (frame: HTMLIFrameElement, data: unknown) => act(() => { dispatchEvent(new MessageEvent("message", { data, source: frame.contentWindow })); });

async function showCard() {
  await readFrameRecord();
  const view = render(<MemoryRouter initialEntries={["/"]}><FrameArea shown /></MemoryRouter>);
  await flush();
  return view;
}
async function startPreview(view: Awaited<ReturnType<typeof showCard>>) {
  const button = view.getByRole("button", { name: "Preview it first" });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  settle();
  vi.useRealTimers();
  await tapOn(button);
  await flush();
  return view.container.querySelector<HTMLIFrameElement>('iframe[data-frame="preview"]')!;
}

describe("Preview on the frame's card", () => {
  it("runs the card's code sealed, under the shell's own line, keeping nothing on the device", async () => {
    const view = await showCard();
    const frame = await startPreview(view);
    const line = view.getByLabelText("Frame preview");
    expect(line.hasAttribute("data-safe")).toBe(true);
    expect(line.textContent).toContain("Preview · not approved");
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(view.queryByRole("region", { name: /asks to run/ })).toBeNull();
    // nothing kept but the mark that a preview is on screen (a preview that hangs the app is known at the next start)
    const card = (await readFrameRecord(), JSON.parse(localStorage.getItem(FRAMES_KEY) ?? "{}"));
    expect(Object.keys(card)).toEqual(["previewing"]);
    await act(async () => { view.getByRole("button", { name: "Back to its card" }).click(); });
    expect(JSON.parse(localStorage.getItem(FRAMES_KEY) ?? "{}").previewing).toBeUndefined();
  });

  it("a preview on screen when the app stopped: its card says so at the next start", async () => {
    const view = await showCard();
    await startPreview(view);
    const hash = JSON.parse(localStorage.getItem(FRAMES_KEY)!).previewing as string;
    expect(hash).toMatch(/^tsx:/);
    // the app hangs and starts again: nothing took the mark off (this screen stays as the hung one was; the new start's
    // screen is looked at alone)
    vi.resetModules();
    const { default: Area } = await import("./FrameArea");
    const src = await import("./frameSource");
    expect(JSON.parse(localStorage.getItem(FRAMES_KEY)!)).toMatchObject({ previewStopped: hash });
    await src.readFrameRecord();
    const again = within(render(<MemoryRouter initialEntries={["/"]}><Area shown /></MemoryRouter>).container);
    await flush();
    expect(again.getByRole("region", { name: /asks to run/ })).toBeTruthy();
    expect(again.getByRole("alert").textContent).toContain("Parachute closed while it showed. If that happens again, use the built-in frame");
    // the person's to choose: Preview is still there, and shown again it is that preview's mark again
    expect(again.getByRole("button", { name: "Preview it first" })).toBeTruthy();
    act(() => { src.previewShown(hash); });
    expect(JSON.parse(localStorage.getItem(FRAMES_KEY)!)).toEqual({ previewing: hash });
  });

  it("every call in MOVES from the previewed frame is refused, even during a tap", async () => {
    const view = await showCard();
    const frame = await startPreview(view);
    const replies: unknown[] = [];
    frame.contentWindow!.postMessage = ((m: unknown) => { replies.push(m); }) as Window["postMessage"];
    // the person's tap is live, and the preview holds the focus: still refused
    Object.defineProperty(navigator, "userActivation", { value: { isActive: true }, configurable: true });
    frame.getClientRects = () => [new DOMRect(0, 0, 400, 800)] as unknown as DOMRectList; // (jsdom lays nothing out)
    frame.focus();
    expect(document.activeElement).toBe(frame);
    const ask = [["nav.go", { to: "/settings" }], ["home.pin", { vault: "home", noteId: "a1", on: true }], ["home.start", { vault: "home", noteId: null }], ["defaults.set", { vault: "home", type: "recipe", choice: null }], ["link.out", { url: "https://example.com" }], ["nav.back", {}]] as const;
    for (const [i, [method, params]] of ask.entries()) fromFrame(frame, { pf: 1, id: `m${i}`, method, params });
    await flush();
    const byId = (id: string) => replies.find((r) => (r as { id?: string }).id === id) as { error?: string; result?: unknown };
    for (const [i, [method]] of ask.entries()) {
      if (method === "link.out") expect(byId(`m${i}`).result, method).toBe(false);
      else expect(byId(`m${i}`).error, method).toBe("not_allowed");
    }
    // nothing allowed, failed or marked, but that a preview is on screen
    expect(Object.keys(JSON.parse(localStorage.getItem(FRAMES_KEY) ?? "{}"))).toEqual(["previewing"]);
    Reflect.deleteProperty(navigator, "userActivation");
  });

  it("a preview that stops goes back to the card, saying so, and marks nothing as failed", async () => {
    const view = await showCard();
    const frame = await startPreview(view);
    fromFrame(frame, { pf: 1, failed: "boom" });
    await flush();
    expect(view.getByRole("region", { name: /asks to run/ })).toBeTruthy();
    expect(view.container.textContent).toContain("The preview stopped: boom");
    expect(JSON.parse(localStorage.getItem(FRAMES_KEY) ?? "{}").failed).toBeUndefined();
  });

  it("toggles frame-preview-showing on the root element on enter, exit and unmount without touching update-showing", async () => {
    expect(document.documentElement.classList.contains("frame-preview-showing")).toBe(false);
    const view = await showCard();
    expect(document.documentElement.classList.contains("frame-preview-showing")).toBe(false);
    await startPreview(view);
    expect(document.documentElement.classList.contains("frame-preview-showing")).toBe(true);
    expect(document.documentElement.classList.contains("update-showing")).toBe(false);
    await act(async () => { view.getByRole("button", { name: "Back to its card" }).click(); });
    expect(document.documentElement.classList.contains("frame-preview-showing")).toBe(false);
    // unmount while previewing clears the class too
    await startPreview(view);
    expect(document.documentElement.classList.contains("frame-preview-showing")).toBe(true);
    view.unmount();
    expect(document.documentElement.classList.contains("frame-preview-showing")).toBe(false);
  });

  it("previewing an unapproved frame never marks a kept stylesheet as starting (so a hung preview never blames the stylesheet)", async () => {
    const css = ".pa-card { border-radius: 4px; }";
    const checked = checkSheet(css);
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    localStorage.setItem(SHEET_KEY, JSON.stringify({ kept: { vault: "home", hash: checked.hash, raw: { look: "paper" }, source: css } }));
    const view = await showCard();
    await startPreview(view);
    // the theme note (with the kept sheet) is read while the preview shows: every change marks what frames on screen run
    act(() => { _takeThemeRowsForTest("home", [{ id: "t1", path: "Parachute/Theme", tags: ["parachute-theme"], metadata: { theme: { look: "paper" } }, content: "```css\n" + css + "\n```\n", createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-19T00:00:00Z" } as never]); });
    expect(sheetRunsNow()).toBe(true);
    expect(JSON.parse(localStorage.getItem(SHEET_KEY)!).starting).toBeUndefined();
    // whereas a non-preview visible FrameHost does mark starting, and clears it on unmount
    const live = render(<MemoryRouter><FrameHost js="" from="built-in" onFailed={() => {}} shown /></MemoryRouter>);
    expect(JSON.parse(localStorage.getItem(SHEET_KEY)!).starting).toBe(checked.hash);
    live.unmount();
    expect(JSON.parse(localStorage.getItem(SHEET_KEY)!).starting).toBeUndefined();
  });

  it("where frames run approved code only: no Preview, and one under way ends", async () => {
    const view = await showCard();
    await startPreview(view);
    expect(view.queryByLabelText("Frame preview")).not.toBeNull();
    gate.mode = "approved-code";
    view.rerender(<MemoryRouter initialEntries={["/"]}><FrameArea shown /></MemoryRouter>);
    await flush();
    expect(view.queryByLabelText("Frame preview")).toBeNull();
    expect(view.container.querySelector('iframe[data-frame="preview"]')).toBeNull();
    expect(view.queryByRole("button", { name: "Preview it first" })).toBeNull();
    expect(view.getByRole("region", { name: /asks to run/ })).toBeTruthy();
  });
});
