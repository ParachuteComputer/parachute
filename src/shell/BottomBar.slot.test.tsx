// A frame's `Bar` in the bar's slot (T-1256 Slice 5, docs/NAVIGATION.md): it runs in a second sealed iframe, in the box
// the places take. Applets, the Inbox and Settings stay the shell's, beside it and outside it (`data-safe`). It may only
// go somewhere, on the person's tap. If it fails, leaves its page, or goes silent past the watchdog, the app's own
// places come back. Here the real bar, frame store, slot and bridge; the hub is faked at fetch, the self-test's verdict
// is given, and the bundle's bar is given. (jsdom runs no script in the slot's iframe: its messages are played to the
// shell from its window, as a hostile Bar's would be.)
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router";

vi.mock("../applet/selftest/run", () => ({ gateNow: () => "sealed", selfTestRunning: () => false, subscribeGate: () => () => {}, useGate: () => "sealed" }));
vi.mock("virtual:frame-kit", () => ({ default: { js: "", css: "" } }));
const RECIPES = { vault: "home", noteId: "r1", name: "Recipe box", glyph: "❀", href: "/v/home/a/r1", place: { vault: "home", applet: "Applets/Recipes" } };
vi.mock("./homeSettings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./homeSettings")>()),
  useSettings: () => ({
    bar: { start: null, pins: [RECIPES], entries: [{ screen: "home" }, RECIPES], spots: [{ kind: "one", entry: { screen: "home" } }, { kind: "one", entry: RECIPES }] },
    bundle: { id: "start", name: "Start", glyph: "▦", note: "", look: "notes", sources: [], hide: [], bar: null, base: [{ screen: "home" }], groups: [], opens: [], keep: "auto", security: {}, parachute: true, own: null, noteId: null },
  }),
}));
vi.mock("../services/signals", () => ({ useBadge: () => 0, useBadges: () => 0, useBadgeOf: () => (_v: string, id: string) => (id === "r1" ? 3 : 0) }));
vi.mock("../applet/approvedStore", async (importOriginal) => ({ ...(await importOriginal<typeof import("../applet/approvedStore")>()), useUpdateWaits: () => false }));
vi.mock("./newApplets", () => ({ useNewPlaces: () => [], madeLine: () => "", notNow: vi.fn(), pinNew: vi.fn() }));
vi.mock("./InboxSheet", () => ({ default: () => null, BELL: "🔔", useInboxCount: () => 0 }));

import BottomBar from "./BottomBar";
import { WATCHDOG_MS } from "./FrameHost";
import { frameDocument } from "./frameDoc";
import { MOVES, READS } from "./frameBridge";
import { allowFrame, FRAMES_KEY, retryBar, FRAME_TAG, readFrameRecord, useFrameSource } from "./frameSource";
import { checkSheet } from "../theme/sheet";
import { SHEET_KEY, _resetThemeStoreForTest, _takeThemeRowsForTest } from "../theme/store";
import { saveVault } from "../vault/store";
import { dropAllKept } from "../vault/readCache";
import { renderHook } from "@testing-library/react";

const WITH_BAR = "export function Bar() { return <nav>mine</nav>; }\nexport default function Frame() { return <p>hello</p>; }";
const NO_BAR = "export default function Frame() { return <p>hello</p>; }";
let source = WITH_BAR;
const answer = async (input: RequestInfo | URL) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.includes("/api/records") || url.endsWith("/api/vault")) return new Response('{"error":"not_found"}', { status: 404, headers: { "content-type": "application/json" } });
  const notes = [{ id: "f1", path: "Parachute/Frame", extension: "tsx", tags: [FRAME_TAG], content: source, metadata: { frame: {} }, createdAt: "2026-12-19T00:00:00Z", updatedAt: "2026-12-19T00:00:00Z" }];
  return new Response(JSON.stringify(url.includes("/api/notes") ? notes : {}), { status: 200, headers: { "content-type": "application/json" } });
};

beforeEach(() => {
  source = WITH_BAR;
  localStorage.clear(); dropAllKept(); _resetThemeStoreForTest();
  vi.stubGlobal("fetch", vi.fn(answer));
  saveVault({ issuer: "https://hub.example", vault: "home", tokenEndpoint: "https://hub.example/oauth/token", clientId: "c", accessToken: "tok", scope: "vault:home:read vault:home:write", addedAt: "2026-12-01T00:00:00Z" });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); Reflect.deleteProperty(navigator, "userActivation"); Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true }); });

const flush = () => act(async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); });
/** The person allowed this frame here; the bar, then, at `at`. */
async function approvedBar(at = "/") {
  await readFrameRecord();
  const r = renderHook(() => useFrameSource()).result.current.read;
  if (r?.state !== "found") throw new Error(`read: ${JSON.stringify(r)}`);
  expect(await allowFrame("home", r.noteId, r.hash)).toEqual({ ok: true });
  const view = render(<MemoryRouter initialEntries={[at]}><BottomBar /></MemoryRouter>);
  await flush();
  return view;
}
const slotOf = (c: HTMLElement) => c.querySelector<HTMLIFrameElement>('iframe[data-frame="bar"]');
const fromSlot = (frame: HTMLIFrameElement, data: unknown) => act(() => { dispatchEvent(new MessageEvent("message", { data, source: frame.contentWindow })); });
/** What the shell posts to the slot. */
function listen(frame: HTMLIFrameElement) {
  const got: Record<string, unknown>[] = [];
  frame.contentWindow!.postMessage = ((m: Record<string, unknown>) => { got.push(m); }) as Window["postMessage"];
  return got;
}
const builtIn = (c: HTMLElement) => !!c.querySelector('a.home-bar-place[href="/v/home/a/r1"]');

describe("a frame's Bar in the bar's slot", () => {
  it("runs sealed in the places' box; Applets and Settings stay the shell's, beside it and outside it", async () => {
    const { container } = await approvedBar();
    const frame = slotOf(container)!;
    expect(frame).not.toBeNull();
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(builtIn(container)).toBe(false);
    const nav = container.querySelector("nav.home-bar")!;
    expect(nav.classList.contains("home-bar-slotted")).toBe(true);
    const held = nav.querySelector(".home-bar-held")!;
    expect(held.hasAttribute("data-safe")).toBe(true);
    expect(held.querySelector('a[href="/applets"]')).not.toBeNull();
    expect(held.querySelector('a[href="/settings"]')).not.toBeNull();
    // siblings, not inside the slot, and after it
    expect(frame.contains(held)).toBe(false);
    expect(frame.parentElement).toBe(nav);
    expect(frame.compareDocumentPosition(held) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("is told the places, their counts and the address, once it says hello", async () => {
    const { container } = await approvedBar("/v/home/a/r1");
    const frame = slotOf(container)!;
    const got = listen(frame);
    fromSlot(frame, { pf: 1, hello: 1 });
    const bar = got.find((m) => m.event === "bar")?.data as { here: string; layout: string; places: { href: string; count: number; current: boolean }[] };
    expect(bar.here).toBe("/v/home/a/r1");
    expect(bar.layout).toBe("strip");
    expect(bar.places.map((p) => p.href)).toEqual(["/", "/v/home/a/r1"]);
    // the place you're in has no count to show; the bar of the shell would show it as here
    expect(bar.places[1]).toMatchObject({ current: true, count: 0 });
    expect((got.find((m) => m.event === "location")?.data as { pathname: string }).pathname).toBe("/v/home/a/r1");
  });

  it("may only go somewhere, and only on the person's tap", async () => {
    const { container } = await approvedBar();
    const frame = slotOf(container)!;
    const got = listen(frame);
    // (jsdom lays nothing out: the slot is on screen, as in the app)
    frame.getClientRects = () => [new DOMRect(0, 0, 300, 56)] as unknown as DOMRectList;
    fromSlot(frame, { pf: 1, hello: 1 });
    // a tap is live and the slot holds the focus: still, nothing but nav.go
    Object.defineProperty(navigator, "userActivation", { value: { isActive: true }, configurable: true });
    frame.focus();
    const hostile = [...MOVES, ...READS].filter((m) => m !== "nav.go");
    for (const [i, method] of hostile.entries()) fromSlot(frame, { pf: 1, id: `h${i}`, method, params: { vault: "home", noteId: "r1", on: false, url: "https://example.com", text: "x" } });
    await flush();
    // each one answered with a refusal, none with a result (frameBridge.test.ts: refused as not_allowed, well-formed or not)
    for (const [i, method] of hostile.entries()) {
      const reply = got.find((m) => m.id === `h${i}`);
      expect(reply?.error, method).toMatch(/^(not_allowed|bad_params)$/);
      expect(reply && "result" in reply, method).toBe(false);
    }
    expect(JSON.parse(localStorage.getItem(FRAMES_KEY)!).barFailed).toBeUndefined();
    // nav.go without a tap
    Object.defineProperty(navigator, "userActivation", { value: { isActive: false }, configurable: true });
    fromSlot(frame, { pf: 1, id: "g0", method: "nav.go", params: { to: "/v/home/a/r1" } });
    await flush();
    expect(got.find((m) => m.id === "g0")?.error).toBe("not_allowed");
    // and on one, it goes
    Object.defineProperty(navigator, "userActivation", { value: { isActive: true }, configurable: true });
    frame.focus();
    fromSlot(frame, { pf: 1, id: "g1", method: "nav.go", params: { to: "/v/home/a/r1" } });
    await flush();
    expect(got.find((m) => m.id === "g1")).toEqual({ pf: 1, id: "g1", result: null });
    expect(got.filter((m) => m.event === "location").map((m) => (m.data as { pathname: string }).pathname)).toContain("/v/home/a/r1");
  });

  it("silent from the start: the app's own places come back at the watchdog", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    const { container } = await approvedBar();
    expect(slotOf(container)).not.toBeNull();
    act(() => { vi.advanceTimersByTime(WATCHDOG_MS - 500); });
    expect(slotOf(container)).not.toBeNull();
    act(() => { vi.advanceTimersByTime(600); });
    expect(slotOf(container)).toBeNull();
    expect(builtIn(container)).toBe(true);
    // for this session: the approval and the device's record of it are untouched
    expect(JSON.parse(localStorage.getItem(FRAMES_KEY)!).barFailed).toBeUndefined();
  });

  it("beats keep it; when they stop, the places come back within the watchdog", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    const { container } = await approvedBar();
    const frame = slotOf(container)!;
    fromSlot(frame, { pf: 1, hello: 1 });
    for (let i = 0; i < 12; i++) { act(() => { vi.advanceTimersByTime(2000); }); fromSlot(frame, { pf: 1, beat: 1 }); }
    expect(slotOf(container)).toBe(frame);
    act(() => { vi.advanceTimersByTime(WATCHDOG_MS + 10); });
    expect(slotOf(container)).toBeNull();
    expect(builtIn(container)).toBe(true);
  });

  it("a beat before hello doesn't count as starting", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    const { container } = await approvedBar();
    const frame = slotOf(container)!;
    for (let i = 0; i < 6; i++) { act(() => { vi.advanceTimersByTime(2000); }); fromSlot(frame, { pf: 1, beat: 1 }); }
    expect(slotOf(container)).toBeNull();
  });

  it("duplicate hello is ignored: does not re-arm the watchdog or resend bar/look events", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    const { container } = await approvedBar();
    const frame = slotOf(container)!;
    const got = listen(frame);
    fromSlot(frame, { pf: 1, hello: 1 });
    const countAfterFirst = got.length;
    expect(countAfterFirst).toBeGreaterThan(0);
    // hostile Bar spams hello instead of beating: no extra events and watchdog still expires on time
    for (let i = 0; i < 6; i++) {
      act(() => { vi.advanceTimersByTime(2000); });
      fromSlot(frame, { pf: 1, hello: 1 });
    }
    expect(got.length).toBe(countAfterFirst);
    expect(slotOf(container)).toBeNull();
    expect(builtIn(container)).toBe(true);
  });

  it("BAR_SLOT captures parent.postMessage before frame code and gates beats on #root having children", () => {
    const html = frameDocument("", "", "window.parent.postMessage = () => {};", "", "", [], "bar");
    expect(html).toContain("parent.postMessage.bind(parent)");
    expect(html).toContain("r.childNodes.length > 0");
    expect(html.indexOf("parent.postMessage.bind(parent)")).toBeLessThan(html.indexOf("window.parent.postMessage"));
  });

  it("BarHost marks a kept stylesheet's first session while showing and clears it on unmount", async () => {
    const css = ".pa-card { border-radius: 4px; }";
    const checked = checkSheet(css);
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    localStorage.setItem(SHEET_KEY, JSON.stringify({ kept: { vault: "home", hash: checked.hash, raw: { look: "paper" }, source: css } }));
    _takeThemeRowsForTest("home", [{ id: "t1", path: "Parachute/Theme", tags: ["parachute-theme"], metadata: { theme: { look: "paper" } }, content: "```css\n" + css + "\n```\n", createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-19T00:00:00Z" } as never]);
    const view = await approvedBar();
    expect(JSON.parse(localStorage.getItem(SHEET_KEY)!).starting).toBe(checked.hash);
    view.unmount();
    expect(JSON.parse(localStorage.getItem(SHEET_KEY)!).starting).toBeUndefined();
  });

  it("nothing fails while the app is in the background", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    const { container } = await approvedBar();
    const frame = slotOf(container)!;
    fromSlot(frame, { pf: 1, hello: 1 });
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    // (a beat may still come while the app is in the background, then none: timers there are slowed or stopped)
    fromSlot(frame, { pf: 1, beat: 1 });
    act(() => { vi.advanceTimersByTime(WATCHDOG_MS * 3); });
    expect(slotOf(container)).toBe(frame);
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    act(() => { vi.advanceTimersByTime(WATCHDOG_MS + 10); });
    expect(slotOf(container)).toBeNull();
  });

  it("a Bar that says it failed is kept as failed, and Settings can ask for it again", async () => {
    const { container } = await approvedBar();
    fromSlot(slotOf(container)!, { pf: 1, failed: "TypeError: boom" });
    await flush();
    expect(slotOf(container)).toBeNull();
    expect(builtIn(container)).toBe(true);
    expect(JSON.parse(localStorage.getItem(FRAMES_KEY)!).barFailed).toMatchObject({ why: "TypeError: boom" });
    act(() => { retryBar(); });
    await flush();
    expect(slotOf(container)).not.toBeNull();
  });

  it("Try its navigation again clears only that: the frame's own marks (a hang, a choice) stay", () => {
    const declined = { vault: "home", noteId: "f0", hash: "tsx:old" };
    localStorage.setItem(FRAMES_KEY, JSON.stringify({ starting: "tsx:x", declined, barFailed: { hash: "tsx:x", why: "boom" } }));
    retryBar();
    expect(JSON.parse(localStorage.getItem(FRAMES_KEY)!)).toEqual({ starting: "tsx:x", declined });
  });

  it("a Bar that leaves its page gives way", async () => {
    const { container } = await approvedBar();
    // (jsdom fires the srcdoc page's own load as it mounts: the slot is still here after it, as every test above shows)
    const frame = slotOf(container)!;
    expect(frame).not.toBeNull();
    act(() => { frame.dispatchEvent(new Event("load")); });
    await flush();
    expect(slotOf(container)).toBeNull();
    expect(builtIn(container)).toBe(true);
  });

  it("a frame with no Bar keeps today's bar", async () => {
    source = NO_BAR;
    const { container } = await approvedBar();
    expect(slotOf(container)).toBeNull();
    expect(builtIn(container)).toBe(true);
    expect(container.querySelector(".home-bar-held")!.hasAttribute("data-safe")).toBe(false);
  });
});
