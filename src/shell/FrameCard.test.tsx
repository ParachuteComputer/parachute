// The frame's card reads every vault on the device once allowed, and replaces the home screen the moment a frame record
// lands: a tap already on its way (meant for the screen it replaced) must not answer it. Use it counts only once the
// card has settled on screen (ui/press.ts), as the applet card's Allow does (T-576, 2026-12-06 audit P2-2).
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router";

// how frames run on this device (the self-test's verdict): sealed, unless a test says approved code only
const gate = vi.hoisted(() => ({ mode: "sealed" as "sealed" | "approved-code" }));
vi.mock("../applet/selftest/run", () => ({ gateNow: () => gate.mode, selfTestRunning: () => false, subscribeGate: () => () => {}, useGate: () => gate.mode }));

import FrameCard, { BAR_LINE } from "./FrameCard";
import { FRAMES_KEY, FRAME_TAG, LINK_OUT_HOLD_MS, readFrameRecord, useFrameSource } from "./frameSource";
import { saveVault } from "../vault/store";
import { dropAllKept } from "../vault/readCache";
import { renderHook } from "@testing-library/react";
import { codeHash } from "../applet/code";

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

// T-1256 Slice 5: the card says what changed (its maker's note, the code's diff against the copy allowed here), that a
// frame with a `Bar` draws the navigation, and offers Preview only where frames run sealed, on a settled tap.
describe("the frame's card: what changed, the navigation, and Preview", () => {
  const BEFORE = "export default function Frame() { return null; }";
  const AFTER = "export function Bar() { return <nav>mine</nav>; }\nexport default function Frame() { return <p>hello</p>; }";
  let notes: unknown[] = [];
  const answer = async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/api/records") || url.endsWith("/api/vault")) return new Response('{"error":"not_found"}', { status: 404, headers: { "content-type": "application/json" } });
    return new Response(JSON.stringify(url.includes("/api/notes") ? notes : {}), { status: 200, headers: { "content-type": "application/json" } });
  };
  let now = 1000;
  let rafs = new Map<number, FrameRequestCallback>();
  let next = 1;
  beforeEach(() => {
    gate.mode = "sealed";
    localStorage.clear(); dropAllKept();
    vi.stubGlobal("fetch", vi.fn(answer));
    saveVault({ issuer: "https://hub.example", vault: "home", tokenEndpoint: "https://hub.example/oauth/token", clientId: "c", accessToken: "tok", scope: "vault:home:read vault:home:write", addedAt: "2026-12-01T00:00:00Z" });
    now = 1000; rafs = new Map(); next = 1;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { const id = next++; rafs.set(id, cb); return id; });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => { rafs.delete(id); });
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });
  const settle = () => { vi.useFakeTimers(); for (const ms of [16, 16]) act(() => { now += ms; vi.advanceTimersByTime(ms); [...rafs.values()].forEach((cb) => cb(now)); rafs.clear(); }); act(() => { now += LINK_OUT_HOLD_MS + 60; vi.advanceTimersByTime(LINK_OUT_HOLD_MS + 60); }); };
  const tapOn = async (b: Element) => { const h = handlers(b); await act(async () => { h.onPointerDown({ timeStamp: now, isTrusted: true }); h.onClick({ timeStamp: now + 1, isTrusted: true, detail: 1 }); await Promise.resolve(); }); };
  /** The record as the hub has it now, read; and the copy this device allowed before (its code `BEFORE`). */
  const changedFrame = async (source = AFTER, note: string | null = "Draws the bar as tabs", allowed: { source: string; hash: string; kind?: string } = { source: BEFORE, hash: "tsx:before" }) => {
    notes = [{ id: "f1", path: "Parachute/Frame", extension: "tsx", tags: [FRAME_TAG], content: source, metadata: { frame: {}, ...(note ? { change_note: note } : {}) }, createdAt: "2026-12-19T00:00:00Z", updatedAt: "2026-12-19T00:00:00Z" }];
    localStorage.setItem(FRAMES_KEY, JSON.stringify({ approved: { vault: "home", noteId: "f1", hash: allowed.hash, js: "", t: "t", source: allowed.source, kind: allowed.kind ?? "tsx", mode: "sealed" } }));
    await readFrameRecord();
    const r = renderHook(() => useFrameSource()).result.current.read;
    if (r?.state !== "found") throw new Error("not read");
    return r;
  };

  it("a changed frame: its maker's note, quoted as theirs, and See code diff against the copy allowed here", async () => {
    const r = await changedFrame();
    const { container, getByRole } = render(<MemoryRouter><FrameCard vault="home" noteId="f1" path="Parachute/Frame" hash={r.hash} changed="code" /></MemoryRouter>);
    expect(container.querySelector(".grant-change-note [data-untrusted]")?.textContent).toBe("Draws the bar as tabs");
    const see = getByRole("button", { name: "See code diff" });
    act(() => { (see as HTMLButtonElement).click(); });
    const diff = container.querySelector('[aria-label="Code diff"]')!;
    expect(diff.textContent).toContain("export function Bar()");
    expect(diff.querySelector(".del")?.textContent).toContain("return null");
  });

  it("a frame that exports Bar says it draws your navigation; one that doesn't, doesn't", async () => {
    const r = await changedFrame();
    const a = render(<MemoryRouter><FrameCard vault="home" noteId="f1" path="Parachute/Frame" hash={r.hash} changed="code" /></MemoryRouter>);
    expect(a.container.querySelector(".grant-bar-line")?.textContent).toContain(BAR_LINE);
    expect(BAR_LINE).toBe("Draws your navigation.");
    cleanup();
    const plain = await changedFrame("export default function Frame() { return <p>hi</p>; }", null);
    const b = render(<MemoryRouter><FrameCard vault="home" noteId="f1" path="Parachute/Frame" hash={plain.hash} changed="code" /></MemoryRouter>);
    expect(b.container.textContent).not.toContain(BAR_LINE);
    expect(b.container.querySelector(".grant-change-note")).toBeNull();
  });

  it("Preview is offered where frames run sealed, and counts only once the card has settled", async () => {
    const r = await changedFrame();
    const onPreview = vi.fn();
    const { getByRole } = render(<MemoryRouter><FrameCard vault="home" noteId="f1" path="Parachute/Frame" hash={r.hash} changed="code" onPreview={onPreview} /></MemoryRouter>);
    const preview = getByRole("button", { name: "Preview it first" });
    await tapOn(preview);
    expect(onPreview).not.toHaveBeenCalled();
    settle();
    await tapOn(preview);
    expect(onPreview).toHaveBeenCalledTimes(1);
  });

  it("no Preview where frames run approved code only: the diff alone (unapproved code that can read could send)", async () => {
    gate.mode = "approved-code";
    const r = await changedFrame();
    const { queryByRole, getByRole } = render(<MemoryRouter><FrameCard vault="home" noteId="f1" path="Parachute/Frame" hash={r.hash} changed="code" onPreview={() => {}} /></MemoryRouter>);
    expect(queryByRole("button", { name: "Preview it first" })).toBeNull();
    expect(getByRole("button", { name: "See code diff" })).toBeTruthy();
  });

  it("the same code, allowed before it was counted as drawing the navigation: asks again without saying its code changed", async () => {
    const r = await changedFrame(AFTER, null, { source: AFTER, hash: await codeHash("tsx", AFTER) });
    expect(r.hash).not.toBe(await codeHash("tsx", AFTER));
    const { container, queryByRole } = render(<MemoryRouter><FrameCard vault="home" noteId="f1" path="Parachute/Frame" hash={r.hash} changed="code" /></MemoryRouter>);
    expect(container.textContent).toContain("Its code is the one you allowed. It draws your navigation now, so it asks again.");
    // (and only that: not the line of a code that changed, whatever its words)
    expect(container.querySelectorAll(".grant-changed")).toHaveLength(1);
    expect(queryByRole("button", { name: "See code diff" })).toBeNull();
    // nothing new to allow: Use it, not Use this version
    expect(queryByRole("button", { name: "Use it" })).toBeTruthy();
    expect(container.querySelector(".grant-bar-line")?.textContent).toContain(BAR_LINE);
  });

  it("the same words with another reason for a new hash (another kind, or no Bar) say its code changed", async () => {
    for (const [source, kind] of [[AFTER, "jsx"], ["export default function Frame() { return <p>hi</p>; }", "tsx"]] as const) {
      const r = await changedFrame(source, null, { source, hash: "tsx:counted-otherwise", kind });
      const { container, getByRole, unmount } = render(<MemoryRouter><FrameCard vault="home" noteId="f1" path="Parachute/Frame" hash={r.hash} changed="code" /></MemoryRouter>);
      // the line of a code that changed (whatever its words), and its button
      expect(container.querySelectorAll(".grant-changed"), kind).toHaveLength(1);
      expect(container.querySelector(".grant-changed")?.textContent, kind).not.toContain("It draws your navigation now");
      expect(getByRole("button", { name: "Use this version" }), kind).toBeTruthy();
      unmount();
    }
  });
});
