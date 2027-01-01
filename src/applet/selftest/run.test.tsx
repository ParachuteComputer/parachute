// The self-test's state from a start to its result (T-590): while it is still deciding, it reads as "checking", never as
// "off with nothing coming", with no update in between where it did; a pass opens the gate by itself; a run that doesn't
// finish is a failure. The runner, its store and the gate are real. The probe frames are faked: jsdom has no sandboxed
// iframe or CSP to probe, so each frame answers as a sealed webview's would, when the test lets it.
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { PROBE_CHECKS } from "./probe";
import type { ProbeOutcome } from "./ProbeFrame";

const held: (() => void)[] = [];
let answerOverride: ((nav: boolean) => ProbeOutcome) | null = null;
vi.mock("./ProbeFrame", () => ({
  default: ({ nav, onDone }: { nav: boolean; onDone: (o: ProbeOutcome) => void }) => {
    held.push(() => onDone(answerOverride ? answerOverride(nav) : nav ? { report: null, violation: true } : { report: Object.fromEntries(PROBE_CHECKS.map((c) => [c.id, true])), violation: false }));
    return null;
  },
}));

const rec = { issuer: "https://hub.example", vault: "home", url: "https://hub.example/vault/home", tokenEndpoint: "https://hub.example/oauth/token", clientId: "c",
  accessToken: "t", refreshToken: "r", scope: "vault:home:read vault:home:write", addedAt: "" };

/** A fresh app start: the run's store, the gate and the vault list as a new process has them. */
let offs: (() => void)[] = [];
async function start() {
  vi.resetModules();
  held.length = 0;
  const store = await import("../../vault/store");
  store.saveVault(rec);
  const run = await import("./run");
  // every state the store announces, as a screen reading it would see it
  const seen: { checking: boolean; gate: string; known: boolean }[] = [];
  const off = run.subscribeGate(() => { const s = runState(run); seen.push({ checking: run.selfTestChecking(s), gate: run.gateNow(), known: s.known }); });
  offs.push(off);
  render(<run.SelfTestRunner />);
  return { run, seen };
}
const runState = (run: typeof import("./run")) => run.selfTestNow();
/** Let each probe frame answer, one stage after the next. */
async function pass() { for (let i = 0; i < 20 && held.length; i++) await act(async () => { held.shift()!(); }); }

describe("the self-test, from a start", () => {
  beforeEach(() => { localStorage.clear(); answerOverride = null; });
  afterEach(() => { offs.forEach((f) => f()); offs = []; cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

  it("reads as checking before its facts are known, and from then until the run, with no update between", async () => {
    const { run, seen } = await start();
    expect(run.selfTestChecking(runState(run))).toBe(true);
    expect(run.gateNow()).toBe("closed");
    await act(async () => { await run.whenGateKnown(); });
    expect(runState(run).running).toBe(true);
    // the facts known and a run asked for arrive together: no state reads closed with nothing pending
    expect(seen.filter((s) => s.known && s.gate === "closed" && !s.checking)).toEqual([]);
    expect(run.selfTestChecking(runState(run))).toBe(true);
  });

  it("a pass opens the gate by itself", async () => {
    const { run } = await start();
    await act(async () => { await run.whenGateKnown(); });
    await pass();
    const s = runState(run);
    expect(s.running).toBe(false);
    expect(s.last?.pass).toBe(true);
    expect(run.selfTestChecking(s)).toBe(false);
    expect(run.gateNow()).toBe("sealed");
  });

  it("a run that doesn't finish is a failure: closed, not checking, timed out", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { run } = await start();
    await act(async () => { await run.whenGateKnown(); });
    await act(async () => { vi.advanceTimersByTime(41000); });
    const s = runState(run);
    expect(s.timedOut).toBe(true);
    expect(s.last?.pass).toBe(false);
    expect(run.selfTestChecking(s)).toBe(false);
    expect(run.gateNow()).toBe("closed");
    // asked again: checking at once, before the run starts
    act(() => run.runSelfTest());
    expect(run.selfTestChecking(runState(run))).toBe(true);
  });

  it("a stored pass that fits: no run, not checking, open", async () => {
    const first = await start();
    await act(async () => { await first.run.whenGateKnown(); });
    await pass();
    cleanup();
    const { run } = await start();
    await act(async () => { await run.whenGateKnown(); });
    expect(runState(run).running).toBe(false);
    expect(run.selfTestChecking(runState(run))).toBe(false);
    expect(run.gateNow()).toBe("sealed");
  });

  it("a sandbox-proxy-only failure logs a warning, shows in AppletSettings, and leaves applets on", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const allPass = Object.fromEntries(PROBE_CHECKS.map((c) => [c.id, true]));
    answerOverride = (nav) => nav
      ? { report: null, violation: true, proxy: { report: null, violation: false } }
      : { report: allPass, violation: false, proxy: { report: allPass, violation: false } };
    const { run } = await start();
    await act(async () => { await run.whenGateKnown(); });
    await pass();
    const s = runState(run);
    expect(s.last?.mode).toBe("sealed");
    expect(s.proxyLast?.mode).toBe("failed");
    expect(run.gateNow()).toBe("sealed");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("sandbox proxy self-test failed"), expect.any(String));
    const { default: AppletSettings } = await import("../../views/AppletSettings");
    render(<MemoryRouter><AppletSettings vaults={[{ ...rec, key: `${rec.issuer} ${rec.vault}` }]} /></MemoryRouter>);
    expect(screen.getByText(/The separate applet frame failed its self-test/)).toBeTruthy();
    expect(screen.getByRole("list", { name: "Separate frame checks that failed" })).toBeTruthy();
  }, 15_000);

  it("approved-code in both srcdoc and proxy is not reported as a proxy failure", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const noRtc = Object.fromEntries(PROBE_CHECKS.map((c) => [c.id, c.id !== "webrtc" && c.id !== "webrtcChild"]));
    answerOverride = (nav) => nav
      ? { report: null, violation: true, proxy: { report: null, violation: true } }
      : { report: noRtc, violation: false, proxy: { report: noRtc, violation: false } };
    const { run } = await start();
    await act(async () => { await run.whenGateKnown(); });
    await pass();
    expect(runState(run).last?.mode).toBe("approved-code");
    expect(runState(run).proxyLast?.mode).toBe("approved-code");
    expect(run.gateNow()).toBe("approved-code");
    expect(warn).not.toHaveBeenCalled();
    const { default: AppletSettings } = await import("../../views/AppletSettings");
    render(<MemoryRouter><AppletSettings vaults={[{ ...rec, key: `${rec.issuer} ${rec.vault}` }]} /></MemoryRouter>);
    expect(screen.queryByText(/The separate applet frame failed its self-test/)).toBeNull();
  }, 15_000);

  it("a srcdoc failure still closes the gate even when the proxy passes", async () => {
    const allPass = Object.fromEntries(PROBE_CHECKS.map((c) => [c.id, true]));
    answerOverride = (nav) => nav
      ? { report: null, violation: false, proxy: { report: null, violation: true } }
      : { report: allPass, violation: false, proxy: { report: allPass, violation: false } };
    const { run } = await start();
    await act(async () => { await run.whenGateKnown(); });
    await pass();
    expect(runState(run).last?.mode).toBe("failed");
    expect(runState(run).proxyLast?.mode).toBe("sealed");
    expect(run.gateNow()).toBe("closed");
  });

  it("when both srcdoc and proxy fail, warns and displays off without claiming applets stay on", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const allPass = Object.fromEntries(PROBE_CHECKS.map((c) => [c.id, true]));
    answerOverride = (nav) => nav
      ? { report: null, violation: false, proxy: { report: null, violation: false } }
      : { report: allPass, violation: false, proxy: { report: allPass, violation: false } };
    const { run } = await start();
    await act(async () => { await run.whenGateKnown(); });
    await pass();
    expect(runState(run).last?.mode).toBe("failed");
    expect(runState(run).proxyLast?.mode).toBe("failed");
    expect(run.gateNow()).toBe("closed");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("applets are off"), expect.any(String));
    expect(warn.mock.calls.flat().join(" ")).not.toContain("leaving applets on");
    const { default: AppletSettings } = await import("../../views/AppletSettings");
    render(<MemoryRouter><AppletSettings vaults={[{ ...rec, key: `${rec.issuer} ${rec.vault}` }]} /></MemoryRouter>);
    expect(screen.getByText(/Applets are off on this device/)).toBeTruthy();
    expect(screen.getByText("The separate applet frame also failed its self-test.")).toBeTruthy();
    expect(screen.queryByText(/stay on/i)).toBeNull();
    expect(screen.getByRole("list", { name: "Checks that failed" })).toBeTruthy();
    expect(screen.getByRole("list", { name: "Separate frame checks that failed" })).toBeTruthy();
  }, 15_000);

  it("a timed-out or partial main-stage proxy report logs and shows in Settings while keeping applets on", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const allPass = Object.fromEntries(PROBE_CHECKS.map((c) => [c.id, true]));
    answerOverride = (nav) => nav
      ? { report: null, violation: true, proxy: { report: null, violation: true } }
      : { report: allPass, violation: false, proxy: { report: { fetch: true }, violation: false } };
    const { run } = await start();
    await act(async () => { await run.whenGateKnown(); });
    await pass();
    expect(runState(run).last?.mode).toBe("sealed");
    expect(runState(run).proxyLast?.mode).toBe("failed");
    expect(run.gateNow()).toBe("sealed");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("leaving applets on"), expect.any(String));
    const { default: AppletSettings } = await import("../../views/AppletSettings");
    render(<MemoryRouter><AppletSettings vaults={[{ ...rec, key: `${rec.issuer} ${rec.vault}` }]} /></MemoryRouter>);
    expect(screen.getByText(/The separate applet frame failed its self-test \(applets still use the previous frame, so they stay on\)\./)).toBeTruthy();
    expect(screen.getByRole("list", { name: "Separate frame checks that failed" })).toBeTruthy();
  }, 15_000);

  it("when the gate is closed after a passing srcdoc and failing proxy, AppletSettings does not claim applets stay on", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const allPass = Object.fromEntries(PROBE_CHECKS.map((c) => [c.id, true]));
    answerOverride = (nav) => nav
      ? { report: null, violation: true, proxy: { report: null, violation: false } }
      : { report: allPass, violation: false, proxy: { report: allPass, violation: false } };
    const { run } = await start();
    await act(async () => { await run.whenGateKnown(); });
    await pass();
    const { clearSelfTest } = await import("./gate");
    act(() => clearSelfTest());
    expect(run.gateNow()).toBe("closed");
    const { default: AppletSettings } = await import("../../views/AppletSettings");
    render(<MemoryRouter><AppletSettings vaults={[{ ...rec, key: `${rec.issuer} ${rec.vault}` }]} /></MemoryRouter>);
    expect(screen.getByText("The separate applet frame failed its self-test.")).toBeTruthy();
    expect(screen.queryByText(/stay on/i)).toBeNull();
  }, 15_000);
});
