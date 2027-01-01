// @vitest-environment jsdom
// A web build told of a sandbox origin (docs/HOSTING.md): its page may frame that origin, so none of its frames is ever
// srcdoc. Each waits for this window's self-test through the proxy, and without a pass is off, saying why. The runner, the
// gate and the hosts are real; only the probe's own frames are faked (jsdom has no sandboxed iframe to probe).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { createRouter } from "./router";
import { proxySrc } from "./sandboxTransport";
import { PROBE_CHECKS } from "./selftest/probe";
import type { ProbeOutcome } from "./selftest/ProbeFrame";

vi.mock("virtual:frame-kit", () => ({ default: { js: "", css: "" } }));
type Probe = { nav: boolean; via?: string | null; onSilent?: () => void; onDone: (o: ProbeOutcome) => void };
const probes = vi.hoisted(() => ({ now: null as unknown, vias: [] as unknown[] }));
vi.mock("./selftest/ProbeFrame", () => ({ default: (p: Probe) => { probes.now = p; probes.vias.push(p.via); return null; } }));

const ORIGIN = "https://frames.example";
const ROUTER = createRouter([]), GRANT = {}, READY = {};
const CHECKING = "Checking that applets are sealed on this device…";
/** Answer the self-test's stages, all passing or (`bad`) each navigation getting away. */
async function answer(bad = false) {
  for (let i = 0; i < 10 && probes.now; i++) {
    const p = probes.now as Probe;
    probes.now = null;
    await act(async () => { p.onDone(p.nav ? { report: null, violation: !bad } : { report: Object.fromEntries(PROBE_CHECKS.map((c) => [c.id, true])), violation: false }); });
  }
}
const silence = () => act(async () => { const p = probes.now as Probe; probes.now = null; p.onSilent!(); });

/** The app's start: the self-test's runner beside an applet, the app's own frame and a frame's Bar. */
async function start() {
  const run = await import("./selftest/run");
  const { default: AppletFrame } = await import("./frame");
  const { default: FrameHost, BarHost } = await import("../shell/FrameHost");
  const barFailed = vi.fn();
  const Hosts = () => <>
    <AppletFrame html="<p>applet</p>" title="Demo" router={ROUTER} grant={GRANT} ready={READY} />
    <FrameHost js="export default function F() { return null; }" from="built-in" shown onFailed={() => {}} />
    <BarHost hash="tsx:bar" js="export function Bar() { return null; }" imports={[]} state={{ here: "/", layout: "strip", places: [] }} onFailed={barFailed} />
  </>;
  render(<MemoryRouter><run.SelfTestRunner /><Hosts /></MemoryRouter>);
  await act(async () => { await run.whenGateKnown(); });
  return { run, Hosts, barFailed };
}
const frames = () => [...document.querySelectorAll("iframe")].map((f) => f.getAttribute("src"));
/** Every srcdoc an iframe was ever given, through the whole test. */
let srcdocs: string[] = [], watch: MutationObserver;

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  probes.now = null; probes.vias = []; srcdocs = [];
  vi.stubGlobal("__SANDBOX_ORIGIN__", ORIGIN);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const note = (n: Node) => { if (n instanceof Element) for (const f of [n, ...n.querySelectorAll("iframe")]) if (f.hasAttribute("srcdoc")) srcdocs.push(f.outerHTML); };
  watch = new MutationObserver((ms) => ms.forEach((m) => { note(m.target); m.addedNodes.forEach(note); }));
  watch.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["srcdoc"] });
});
afterEach(async () => {
  await Promise.resolve();
  watch.disconnect();
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  expect(srcdocs).toEqual([]);
});

describe("frames on a web build told of a sandbox origin", { timeout: 20_000 }, () => {
  it("wait for this window's self-test, whatever an earlier one stored, then run through the proxy", async () => {
    const { storeSelfTest, platformName, SELFTEST_KEY } = await import("./selftest/gate");
    const { WEB_RUNTIME } = await import("./selftest/runtime");
    storeSelfTest({ platform: platformName(navigator.userAgent), passedAt: "2026-12-31T00:00:00Z", appVersion: __APP_VERSION__, userAgent: navigator.userAgent, mode: "sealed", runtime: WEB_RUNTIME });
    const stored = localStorage.getItem(SELFTEST_KEY);
    const { run } = await start();
    expect(run.gateNow()).toBe("closed");
    expect(run.selfTestChecking(run.selfTestNow())).toBe(true);
    expect(frames()).toEqual([]);
    expect(screen.getAllByText(CHECKING)).toHaveLength(2);
    await answer();
    expect(run.gateNow()).toBe("sealed");
    expect(frames()).toEqual([proxySrc(ORIGIN), proxySrc(ORIGIN), proxySrc(ORIGIN)]);
    // the self-test itself ran there alone, and kept nothing a srcdoc gate could open on
    expect(new Set(probes.vias)).toEqual(new Set([ORIGIN]));
    expect(localStorage.getItem(SELFTEST_KEY)).toBe(stored);
  });

  it("stay off when it fails, saying so, whatever another window stores; a pass later turns them on", async () => {
    const { run, barFailed } = await start();
    await answer(true);
    expect(frames()).toEqual([]);
    expect(screen.getAllByText("This is off on this device: the self-test didn't pass.")).toHaveLength(2);
    expect(barFailed).toHaveBeenCalledWith("the self-test didn't pass", false);
    const { storeSelfTest, platformName } = await import("./selftest/gate");
    const { WEB_RUNTIME } = await import("./selftest/runtime");
    act(() => { storeSelfTest({ platform: platformName(navigator.userAgent), passedAt: "2026-12-31T00:00:00Z", appVersion: __APP_VERSION__, userAgent: navigator.userAgent, mode: "sealed", runtime: WEB_RUNTIME }); });
    expect(run.gateNow()).toBe("closed");
    expect(frames()).toEqual([]);
    await act(async () => { run.runSelfTest(); });
    expect(screen.getAllByText(CHECKING)).toHaveLength(2);
    await answer();
    expect(frames()).toHaveLength(3);
  });

  it("stay off when the origin doesn't answer, and Settings says that, not that checks failed", async () => {
    const { run } = await start();
    await silence();
    expect(run.gateNow()).toBe("closed");
    expect(frames()).toEqual([]);
    expect(screen.getAllByText("This is off on this device: the address it runs on didn't answer.")).toHaveLength(2);
    const { default: AppletSettings } = await import("../views/AppletSettings");
    render(<MemoryRouter><AppletSettings vaults={[]} /></MemoryRouter>);
    expect(screen.getByText("Applets are off on this device: the address they run on didn't answer. Parachute's own screens are off too.")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Checks that failed" })).toBeNull();
  });

  it("stay off where the page is on the sandbox origin itself", async () => {
    vi.stubGlobal("__SANDBOX_ORIGIN__", location.origin.replace("localhost", "127.0.0.1"));
    vi.stubGlobal("location", { ...location, origin: location.origin.replace("localhost", "127.0.0.1") });
    const { run } = await start();
    await waitFor(() => expect(run.selfTestNow().unanswered).toBe(true));
    expect(probes.vias).toEqual([]);
    expect(frames()).toEqual([]);
  });

  it("a later stage that hears nothing is a check that failed, not an origin that didn't answer", async () => {
    const { run } = await start();
    const main = probes.now as Probe;
    await act(async () => { main.onDone({ report: Object.fromEntries(PROBE_CHECKS.map((c) => [c.id, true])), violation: false }); });
    expect((probes.now as Probe).nav).toBe(true);
    expect((probes.now as Probe).onSilent).toBeUndefined();
    await answer(true);
    expect(run.selfTestNow().unanswered).toBe(false);
  });

  it("one whose proxy doesn't take its document in time goes off, not to srcdoc, until it is tried again or the self-test runs again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { run, barFailed } = await start();
    await answer();
    expect(frames()).toHaveLength(3);
    const { HOST_PROXY_TIMEOUT_MS } = await import("./frame");
    await act(async () => { vi.advanceTimersByTime(HOST_PROXY_TIMEOUT_MS + 50); });
    expect(frames()).toEqual([]);
    expect(screen.getAllByText("This is off on this device: the address it runs on didn't answer.")).toHaveLength(2);
    expect(barFailed).toHaveBeenCalledWith("the address it runs on didn't answer", false);
    // tried again by itself: only it
    await act(async () => { screen.getAllByRole("button", { name: "Try again" })[1].click(); });
    expect(document.querySelectorAll("iframe.app-frame")).toHaveLength(1);
    expect(frames()).toHaveLength(1);
    await act(async () => { run.runSelfTest(); });
    await answer();
    expect(frames()).toHaveLength(3);
  });

  it("Settings' check gives a Bar that went off another try", async () => {
    await start();
    await answer();
    const source = await import("../shell/frameSource");
    const choice = { run: "vault", hash: "tsx:bar", approved: { bar: true } } as unknown as Parameters<typeof source.barNow>[0];
    source.barFailed("tsx:bar", "the address it runs on didn't answer", false);
    expect(source.barNow(choice)).toBeNull();
    const { default: AppletSettings } = await import("../views/AppletSettings");
    render(<MemoryRouter><AppletSettings vaults={[]} /></MemoryRouter>);
    await act(async () => { screen.getByRole("button", { name: "Check again that applets are sealed" }).click(); });
    expect(source.barNow(choice)).toEqual({ hash: "tsx:bar" });
  });

  it("while it runs again, a frame already drawn stays as it is, and a new one waits", async () => {
    const { run, Hosts } = await start();
    await answer();
    const before = [...document.querySelectorAll("iframe")];
    await act(async () => { run.runSelfTest(); });
    render(<MemoryRouter><Hosts /></MemoryRouter>);
    expect([...document.querySelectorAll("iframe")]).toEqual(before);
    expect(screen.getAllByText(CHECKING)).toHaveLength(2);
    await answer();
    expect(frames()).toHaveLength(6);
    // and a later check that fails turns off what was running too
    await act(async () => { run.runSelfTest(); });
    await answer(true);
    expect(frames()).toEqual([]);
  });
});

describe("where the app opens at a start", () => {
  // (the last expectation of each: no srcdoc either)
  it("isn't taken for off while the self-test every start runs is still running", async () => {
    const { startOff } = await import("../shell/start");
    await start();
    expect(startOff()).toBe(false);
    await answer(true);
    expect(startOff()).toBe(true);
  });
});
