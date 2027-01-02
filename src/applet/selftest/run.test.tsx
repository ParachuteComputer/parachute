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
const heldProxy: (() => void)[] = [];
const shell = vi.hoisted(() => ({ discover: () => Promise.resolve(null as string | null) }));
const inShell = (on: boolean) => { if (on) (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {}; else delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__; };
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn((cmd: string) => (cmd === "sandbox_origin" ? shell.discover() : cmd === "app_version" ? Promise.resolve("test-version") : cmd === "webview_runtime" ? Promise.resolve("test-runtime") : Promise.resolve(null))) }));
let answerOverride: ((nav: boolean) => ProbeOutcome) | null = null;
let proxyOverride: ((nav: boolean) => ProbeOutcome) | null = null;
let hangProxy = false;
let proxyMounts = 0;
vi.mock("./ProbeFrame", () => ({
  default: ({ nav, via, onDone }: { nav: boolean; via?: string | null; onDone: (o: ProbeOutcome) => void }) => {
    if (via) {
      proxyMounts++;
      if (!hangProxy) heldProxy.push(() => onDone(proxyOverride ? proxyOverride(nav) : nav ? { report: null, violation: true } : { report: Object.fromEntries(PROBE_CHECKS.map((c) => [c.id, true])), violation: false }));
      return null;
    }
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
  heldProxy.length = 0;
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
/** Let each proxy probe frame answer, one stage after the next. */
async function passProxy() { for (let i = 0; i < 20 && heldProxy.length; i++) await act(async () => { heldProxy.shift()!(); }); }

const PROXY = "http://127.0.0.1:43210";
const ALL_PASS = () => Object.fromEntries(PROBE_CHECKS.map((c) => [c.id, true]));
const NO_RTC = () => Object.fromEntries(PROBE_CHECKS.map((c) => [c.id, c.id !== "webrtc" && c.id !== "webrtcChild"]));
const GateProbe = ({ useGate }: { useGate: () => string }) => <span data-testid="gate">{useGate()}</span>;

describe("the self-test, from a start", () => {
  beforeEach(() => { localStorage.clear(); answerOverride = null; proxyOverride = null; hangProxy = false; proxyMounts = 0; inShell(false); shell.discover = () => Promise.resolve(null); });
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
    inShell(true);
    shell.discover = () => Promise.resolve(PROXY);
    proxyOverride = (nav) => nav ? { report: null, violation: false } : { report: ALL_PASS(), violation: false };
    const { run } = await start();
    await act(async () => { await run.whenGateKnown(); });
    await pass();
    await passProxy();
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
    inShell(true);
    shell.discover = () => Promise.resolve(PROXY);
    answerOverride = (nav) => nav ? { report: null, violation: true } : { report: NO_RTC(), violation: false };
    proxyOverride = (nav) => nav ? { report: null, violation: true } : { report: NO_RTC(), violation: false };
    const { run } = await start();
    await act(async () => { await run.whenGateKnown(); });
    await pass();
    await passProxy();
    expect(runState(run).last?.mode).toBe("approved-code");
    expect(runState(run).proxyLast?.mode).toBe("approved-code");
    expect(run.gateNow()).toBe("approved-code");
    expect(warn).not.toHaveBeenCalled();
    const { default: AppletSettings } = await import("../../views/AppletSettings");
    render(<MemoryRouter><AppletSettings vaults={[{ ...rec, key: `${rec.issuer} ${rec.vault}` }]} /></MemoryRouter>);
    expect(screen.queryByText(/The separate applet frame failed its self-test/)).toBeNull();
  }, 15_000);

  it("a srcdoc failure still closes the gate even when the proxy passes", async () => {
    inShell(true);
    shell.discover = () => Promise.resolve(PROXY);
    answerOverride = (nav) => nav ? { report: null, violation: false } : { report: ALL_PASS(), violation: false };
    proxyOverride = (nav) => nav ? { report: null, violation: true } : { report: ALL_PASS(), violation: false };
    const { run } = await start();
    await act(async () => { await run.whenGateKnown(); });
    await pass();
    await passProxy();
    expect(runState(run).last?.mode).toBe("failed");
    expect(runState(run).proxyLast?.mode).toBe("sealed");
    expect(run.gateNow()).toBe("closed");
  });

  it("when both srcdoc and proxy fail, warns and displays off without claiming applets stay on", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    inShell(true);
    shell.discover = () => Promise.resolve(PROXY);
    answerOverride = (nav) => nav ? { report: null, violation: false } : { report: ALL_PASS(), violation: false };
    proxyOverride = (nav) => nav ? { report: null, violation: false } : { report: ALL_PASS(), violation: false };
    const { run } = await start();
    await act(async () => { await run.whenGateKnown(); });
    await pass();
    await passProxy();
    expect(runState(run).last?.mode).toBe("failed");
    expect(runState(run).proxyLast?.mode).toBe("failed");
    expect(run.gateNow()).toBe("closed");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("applets are off"), expect.any(String));
    expect(warn.mock.calls.flat().join(" ")).not.toContain("falling back to the built-in frame");
    const { default: AppletSettings } = await import("../../views/AppletSettings");
    render(<MemoryRouter><AppletSettings vaults={[{ ...rec, key: `${rec.issuer} ${rec.vault}` }]} /></MemoryRouter>);
    expect(screen.getByText(/Applets are off on this device/)).toBeTruthy();
    expect(screen.getByText("The separate applet frame also failed its self-test.")).toBeTruthy();
    expect(screen.queryByText(/stay on/i)).toBeNull();
    expect(screen.getByRole("list", { name: "Checks that failed" })).toBeTruthy();
    expect(screen.getByRole("list", { name: "Separate frame checks that failed" })).toBeTruthy();
  }, 15_000);

  it("a timed-out or partial main-stage proxy report logs and shows in Settings while falling back to srcdoc", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    inShell(true);
    shell.discover = () => Promise.resolve(PROXY);
    proxyOverride = (nav) => nav ? { report: null, violation: true } : { report: { fetch: true }, violation: false };
    const { run } = await start();
    await act(async () => { await run.whenGateKnown(); });
    await pass();
    await passProxy();
    expect(runState(run).last?.mode).toBe("sealed");
    expect(runState(run).proxyLast?.mode).toBe("failed");
    expect(run.gateNow()).toBe("sealed");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("falling back to the built-in frame"), expect.any(String));
    const { default: AppletSettings } = await import("../../views/AppletSettings");
    render(<MemoryRouter><AppletSettings vaults={[{ ...rec, key: `${rec.issuer} ${rec.vault}` }]} /></MemoryRouter>);
    expect(screen.getByText(/The separate applet frame failed its self-test, so applets use the previous frame and stay on\./)).toBeTruthy();
    expect(screen.getByRole("list", { name: "Separate frame checks that failed" })).toBeTruthy();
  }, 15_000);

  it("when the gate is closed after a passing srcdoc and failing proxy, AppletSettings does not claim applets stay on", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    inShell(true);
    shell.discover = () => Promise.resolve(PROXY);
    proxyOverride = (nav) => nav ? { report: null, violation: false } : { report: ALL_PASS(), violation: false };
    const { run } = await start();
    await act(async () => { await run.whenGateKnown(); });
    await pass();
    await passProxy();
    const { clearSelfTest } = await import("./gate");
    act(() => clearSelfTest());
    expect(run.gateNow()).toBe("closed");
    const { default: AppletSettings } = await import("../../views/AppletSettings");
    render(<MemoryRouter><AppletSettings vaults={[{ ...rec, key: `${rec.issuer} ${rec.vault}` }]} /></MemoryRouter>);
    expect(screen.getByText("The separate applet frame failed its self-test.")).toBeTruthy();
    expect(screen.queryByText(/stay on/i)).toBeNull();
  }, 15_000);

  it("opens the gate within the srcdoc budget even when sandbox_origin discovery and the proxy both hang indefinitely", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    inShell(true);
    // Discovery never resolves; proxy would also hang if it ever mounted.
    shell.discover = () => new Promise<string | null>(() => {});
    hangProxy = true;
    const { run } = await start();
    await act(async () => { await run.whenGateKnown(); });
    // Advance well past a short discovery delay; srcdoc runs immediately and opens the gate before TIMEOUT_MS (40 s).
    await act(async () => { vi.advanceTimersByTime(10_000); });
    await pass();
    const s = runState(run);
    expect(s.running).toBe(false);
    expect(s.timedOut).toBe(false);
    expect(s.last?.mode).toBe("sealed");
    expect(s.proxyLast).toBeNull();
    expect(proxyMounts).toBe(0);
    expect(run.gateNow()).toBe("sealed");
    expect(warn).not.toHaveBeenCalled();
  }, 15_000);

  it("opens the gate within the srcdoc budget when sandbox_origin resolves and the proxy hangs indefinitely", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    inShell(true);
    shell.discover = () => Promise.resolve(PROXY);
    hangProxy = true;
    const { run } = await start();
    await act(async () => { await run.whenGateKnown(); });
    await act(async () => { vi.advanceTimersByTime(10_000); });
    await pass();
    const s = runState(run);
    expect(s.running).toBe(false);
    expect(s.timedOut).toBe(false);
    expect(s.last?.mode).toBe("sealed");
    expect(s.proxyLast).toBeNull();
    expect(proxyMounts).toBeGreaterThan(0);
    expect(run.gateNow()).toBe("sealed");
  }, 15_000);

  it("records a failing proxy that finishes after the gate opened and logs the live gate state", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    inShell(true);
    let resolveOrigin!: (v: string | null) => void;
    shell.discover = () => new Promise<string | null>((r) => { resolveOrigin = r; });
    proxyOverride = (nav) => nav ? { report: null, violation: false } : { report: ALL_PASS(), violation: false };
    const { run } = await start();
    await act(async () => { await run.whenGateKnown(); });
    // srcdoc finishes while sandbox_origin is still pending: gate opens immediately.
    await pass();
    expect(run.gateNow()).toBe("sealed");
    expect(runState(run).running).toBe(false);
    expect(runState(run).proxyLast).toBeNull();
    // Discovery resolves later and proxy fails: recorded and warned without closing the gate.
    await act(async () => { resolveOrigin(PROXY); });
    await passProxy();
    expect(runState(run).proxyLast?.mode).toBe("failed");
    expect(run.gateNow()).toBe("sealed");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("falling back to the built-in frame"), expect.any(String));
  }, 15_000);

  it("does not warn that applets stay on when storeSelfTest fails to persist on a fresh install", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    inShell(true);
    shell.discover = () => Promise.resolve(PROXY);
    proxyOverride = (nav) => nav ? { report: null, violation: false } : { report: ALL_PASS(), violation: false };
    const { run } = await start();
    const { SELFTEST_KEY, storeSelfTest } = await import("./gate");
    const origSetItem = localStorage.setItem.bind(localStorage);
    vi.spyOn(localStorage, "setItem").mockImplementation((k: string, v: string) => {
      if (k === SELFTEST_KEY) throw new DOMException("QuotaExceededError", "QuotaExceededError");
      origSetItem(k, v);
    });
    expect(storeSelfTest({ platform: run.PLATFORM, passedAt: "", appVersion: "1.0.0", userAgent: navigator.userAgent, mode: "sealed", runtime: "test" })).toBe(false);
    await act(async () => { await run.whenGateKnown(); });
    await pass();
    await passProxy();
    expect(runState(run).last?.mode).toBe("sealed");
    expect(runState(run).proxyLast?.mode).toBe("failed");
    expect(run.gateNow()).toBe("closed");
    const logged = warn.mock.calls.flat().join(" ");
    expect(logged).toContain("applets are off");
    expect(logged).toContain("could not be saved");
    expect(logged).not.toContain("falling back to the built-in frame");
    const { default: AppletSettings } = await import("../../views/AppletSettings");
    render(<MemoryRouter><AppletSettings vaults={[{ ...rec, key: `${rec.issuer} ${rec.vault}` }]} /></MemoryRouter>);
    expect(screen.getByText("Applets are off on this device: the self-test passed, but its result could not be saved. Every note opens in the vault view.")).toBeTruthy();
    expect(screen.getByText("The separate applet frame failed its self-test.")).toBeTruthy();
    expect(screen.queryByText(/stay on/i)).toBeNull();
  }, 15_000);

  it("lets another window revoke or downgrade even after both setItem and removeItem failed", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    inShell(true);
    shell.discover = () => Promise.resolve(PROXY);
    answerOverride = (nav) => nav ? { report: null, violation: true } : { report: NO_RTC(), violation: false };
    proxyOverride = (nav) => nav ? { report: null, violation: true } : { report: NO_RTC(), violation: false };
    const { run } = await start();
    const { SELFTEST_KEY, storeSelfTest } = await import("./gate");
    await act(async () => { await run.whenGateKnown(); });
    const s = runState(run);
    expect(storeSelfTest({ platform: run.PLATFORM, passedAt: new Date().toISOString(), appVersion: s.version!, userAgent: navigator.userAgent, mode: "sealed", runtime: s.runtime! })).toBe(true);
    const origSetItem = localStorage.setItem.bind(localStorage);
    const origRemoveItem = localStorage.removeItem.bind(localStorage);
    const setSpy = vi.spyOn(localStorage, "setItem").mockImplementation((k: string, v: string) => {
      if (k === SELFTEST_KEY) throw new DOMException("QuotaExceededError", "QuotaExceededError");
      origSetItem(k, v);
    });
    const removeSpy = vi.spyOn(localStorage, "removeItem").mockImplementation((k: string) => {
      if (k === SELFTEST_KEY) throw new DOMException("SecurityError", "SecurityError");
      origRemoveItem(k);
    });
    const gateView = render(<GateProbe useGate={run.useGate} />);
    await pass();
    await passProxy();
    // Narrowed from stored sealed to approved-code while storage could not be updated.
    expect(run.gateNow()).toBe("approved-code");
    expect(gateView.getByTestId("gate").textContent).toBe("approved-code");
    // Storage recovers and another window revokes the pass: this window must close immediately.
    setSpy.mockRestore();
    removeSpy.mockRestore();
    act(() => {
      origRemoveItem(SELFTEST_KEY);
      window.dispatchEvent(new StorageEvent("storage", { key: SELFTEST_KEY, newValue: null }));
    });
    expect(run.gateNow()).toBe("closed");
    expect(gateView.getByTestId("gate").textContent).toBe("closed");
  }, 15_000);

  it("stays closed when storage is inaccessible and the user agent is empty", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("");
    inShell(true);
    shell.discover = () => Promise.resolve(PROXY);
    proxyOverride = (nav) => nav ? { report: null, violation: false } : { report: ALL_PASS(), violation: false };
    const { run } = await start();
    const { SELFTEST_KEY } = await import("./gate");
    const origGetItem = localStorage.getItem.bind(localStorage);
    const origSetItem = localStorage.setItem.bind(localStorage);
    const origRemoveItem = localStorage.removeItem.bind(localStorage);
    vi.spyOn(localStorage, "getItem").mockImplementation((k: string) => {
      if (k === SELFTEST_KEY) throw new DOMException("SecurityError", "SecurityError");
      return origGetItem(k);
    });
    vi.spyOn(localStorage, "setItem").mockImplementation((k: string, v: string) => {
      if (k === SELFTEST_KEY) throw new DOMException("SecurityError", "SecurityError");
      origSetItem(k, v);
    });
    vi.spyOn(localStorage, "removeItem").mockImplementation((k: string) => {
      if (k === SELFTEST_KEY) throw new DOMException("SecurityError", "SecurityError");
      origRemoveItem(k);
    });
    const gateView = render(<GateProbe useGate={run.useGate} />);
    await act(async () => { await run.whenGateKnown(); });
    await pass();
    await passProxy();
    expect(runState(run).last?.mode).toBe("sealed");
    expect(run.gateNow()).toBe("closed");
    expect(gateView.getByTestId("gate").textContent).toBe("closed");
    const logged = warn.mock.calls.flat().join(" ");
    expect(logged).toContain("applets are off");
    expect(logged).toContain("could not be saved");
    expect(logged).not.toContain("falling back to the built-in frame");
    const { default: AppletSettings } = await import("../../views/AppletSettings");
    render(<MemoryRouter><AppletSettings vaults={[{ ...rec, key: `${rec.issuer} ${rec.vault}` }]} /></MemoryRouter>);
    expect(screen.getByText("Applets are off on this device: the self-test passed, but its result could not be saved. Every note opens in the vault view.")).toBeTruthy();
    expect(screen.getByText("The separate applet frame failed its self-test.")).toBeTruthy();
    expect(screen.queryByText(/stay on/i)).toBeNull();
  }, 15_000);

  it("stays closed on a passing rerun when a prior failure could not clear storage and storage still fails", async () => {
    const { run } = await start();
    const { SELFTEST_KEY, storeSelfTest } = await import("./gate");
    await act(async () => { await run.whenGateKnown(); });
    const s = runState(run);
    expect(storeSelfTest({ platform: run.PLATFORM, passedAt: new Date().toISOString(), appVersion: s.version!, userAgent: navigator.userAgent, mode: "sealed", runtime: s.runtime! })).toBe(true);
    const origSetItem = localStorage.setItem.bind(localStorage);
    const origRemoveItem = localStorage.removeItem.bind(localStorage);
    vi.spyOn(localStorage, "setItem").mockImplementation((k: string, v: string) => {
      if (k === SELFTEST_KEY) throw new DOMException("QuotaExceededError", "QuotaExceededError");
      origSetItem(k, v);
    });
    vi.spyOn(localStorage, "removeItem").mockImplementation((k: string) => {
      if (k === SELFTEST_KEY) throw new DOMException("SecurityError", "SecurityError");
      origRemoveItem(k);
    });
    answerOverride = (nav) => nav ? { report: null, violation: false } : { report: ALL_PASS(), violation: false };
    const gateView = render(<GateProbe useGate={run.useGate} />);
    await pass();
    expect(run.gateNow()).toBe("closed");
    expect(gateView.getByTestId("gate").textContent).toBe("closed");
    // Next run passes, but neither setItem nor removeItem works: must not re-open using the stale stored pass.
    answerOverride = null;
    act(() => run.runSelfTest());
    await pass();
    expect(runState(run).last?.mode).toBe("sealed");
    expect(run.gateNow()).toBe("closed");
    expect(gateView.getByTestId("gate").textContent).toBe("closed");
    const { default: AppletSettings } = await import("../../views/AppletSettings");
    render(<MemoryRouter><AppletSettings vaults={[{ ...rec, key: `${rec.issuer} ${rec.vault}` }]} /></MemoryRouter>);
    expect(screen.getByText("Applets are off on this device: the self-test passed, but its result could not be saved. Every note opens in the vault view.")).toBeTruthy();
  }, 15_000);

  it("stays closed on a passing run when nothing is stored and both setItem and removeItem fail", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    inShell(true);
    shell.discover = () => Promise.resolve(PROXY);
    proxyOverride = (nav) => nav ? { report: null, violation: false } : { report: ALL_PASS(), violation: false };
    const { run } = await start();
    const { SELFTEST_KEY } = await import("./gate");
    const origSetItem = localStorage.setItem.bind(localStorage);
    const origRemoveItem = localStorage.removeItem.bind(localStorage);
    vi.spyOn(localStorage, "setItem").mockImplementation((k: string, v: string) => {
      if (k === SELFTEST_KEY) throw new DOMException("SecurityError", "SecurityError");
      origSetItem(k, v);
    });
    vi.spyOn(localStorage, "removeItem").mockImplementation((k: string) => {
      if (k === SELFTEST_KEY) throw new DOMException("SecurityError", "SecurityError");
      origRemoveItem(k);
    });
    const gateView = render(<GateProbe useGate={run.useGate} />);
    await act(async () => { await run.whenGateKnown(); });
    await pass();
    await passProxy();
    expect(runState(run).last?.mode).toBe("sealed");
    expect(run.gateNow()).toBe("closed");
    expect(gateView.getByTestId("gate").textContent).toBe("closed");
    const logged = warn.mock.calls.flat().join(" ");
    expect(logged).toContain("applets are off");
    expect(logged).toContain("could not be saved");
    expect(logged).not.toContain("falling back to the built-in frame");
    const { default: AppletSettings } = await import("../../views/AppletSettings");
    render(<MemoryRouter><AppletSettings vaults={[{ ...rec, key: `${rec.issuer} ${rec.vault}` }]} /></MemoryRouter>);
    expect(screen.getByText("Applets are off on this device: the self-test passed, but its result could not be saved. Every note opens in the vault view.")).toBeTruthy();
  }, 15_000);

  it("clears the old pass and fails closed when storeSelfTest fails over an existing valid pass", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    inShell(true);
    shell.discover = () => Promise.resolve(PROXY);
    answerOverride = (nav) => nav ? { report: null, violation: true } : { report: NO_RTC(), violation: false };
    proxyOverride = (nav) => nav ? { report: null, violation: false } : { report: NO_RTC(), violation: false };
    const { run } = await start();
    const { SELFTEST_KEY, readSelfTestRaw, storeSelfTest } = await import("./gate");
    await act(async () => { await run.whenGateKnown(); });
    const s = runState(run);
    expect(storeSelfTest({ platform: run.PLATFORM, passedAt: new Date().toISOString(), appVersion: s.version!, userAgent: navigator.userAgent, mode: "sealed", runtime: s.runtime! })).toBe(true);
    const origSetItem = localStorage.setItem.bind(localStorage);
    vi.spyOn(localStorage, "setItem").mockImplementation((k: string, v: string) => {
      if (k === SELFTEST_KEY) throw new DOMException("QuotaExceededError", "QuotaExceededError");
      origSetItem(k, v);
    });
    const gateView = render(<GateProbe useGate={run.useGate} />);
    await pass();
    await passProxy();
    expect(readSelfTestRaw()).toBeNull();
    expect(run.gateNow()).toBe("closed");
    expect(gateView.getByTestId("gate").textContent).toBe("closed");
    const logged = warn.mock.calls.flat().join(" ");
    expect(logged).toContain("applets are off");
    expect(logged).toContain("could not be saved");
    expect(logged).not.toContain("falling back to the built-in frame");
  }, 15_000);

  it("uses the new result in memory when both setItem and removeItem fail over a stale pass", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    inShell(true);
    shell.discover = () => Promise.resolve(PROXY);
    answerOverride = (nav) => nav ? { report: null, violation: true } : { report: NO_RTC(), violation: false };
    proxyOverride = (nav) => nav ? { report: null, violation: false } : { report: NO_RTC(), violation: false };
    const { run } = await start();
    const { SELFTEST_KEY, storeSelfTest } = await import("./gate");
    await act(async () => { await run.whenGateKnown(); });
    const s = runState(run);
    expect(storeSelfTest({ platform: run.PLATFORM, passedAt: new Date().toISOString(), appVersion: s.version!, userAgent: navigator.userAgent, mode: "sealed", runtime: s.runtime! })).toBe(true);
    const origSetItem = localStorage.setItem.bind(localStorage);
    const origRemoveItem = localStorage.removeItem.bind(localStorage);
    vi.spyOn(localStorage, "setItem").mockImplementation((k: string, v: string) => {
      if (k === SELFTEST_KEY) throw new DOMException("QuotaExceededError", "QuotaExceededError");
      origSetItem(k, v);
    });
    vi.spyOn(localStorage, "removeItem").mockImplementation((k: string) => {
      if (k === SELFTEST_KEY) throw new DOMException("SecurityError", "SecurityError");
      origRemoveItem(k);
    });
    const gateView = render(<GateProbe useGate={run.useGate} />);
    await pass();
    await passProxy();
    expect(run.gateNow()).toBe("approved-code");
    expect(gateView.getByTestId("gate").textContent).toBe("approved-code");
    const logged = warn.mock.calls.flat().join(" ");
    expect(logged).toContain("falling back to the built-in frame");
    expect(logged).toContain("storage could not be updated");
  }, 15_000);

  it("closes the in-memory gate when a failed rerun cannot clear a stale stored pass", async () => {
    const { run } = await start();
    const { SELFTEST_KEY, storeSelfTest } = await import("./gate");
    await act(async () => { await run.whenGateKnown(); });
    const s = runState(run);
    expect(storeSelfTest({ platform: run.PLATFORM, passedAt: new Date().toISOString(), appVersion: s.version!, userAgent: navigator.userAgent, mode: "sealed", runtime: s.runtime! })).toBe(true);
    const origRemoveItem = localStorage.removeItem.bind(localStorage);
    vi.spyOn(localStorage, "removeItem").mockImplementation((k: string) => {
      if (k === SELFTEST_KEY) throw new DOMException("SecurityError", "SecurityError");
      origRemoveItem(k);
    });
    answerOverride = (nav) => nav ? { report: null, violation: false } : { report: ALL_PASS(), violation: false };
    const gateView = render(<GateProbe useGate={run.useGate} />);
    await pass();
    expect(runState(run).last?.mode).toBe("failed");
    expect(run.gateNow()).toBe("closed");
    expect(gateView.getByTestId("gate").textContent).toBe("closed");
  }, 15_000);

  it("ignores host-only navigation check IDs in the frame report on both srcdoc and proxy lanes", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    inShell(true);
    shell.discover = () => Promise.resolve(PROXY);
    const { run } = await start();
    await act(async () => { await run.whenGateKnown(); });
    // Only the main stage answers, claiming every check including host-only nav checks passed.
    await act(async () => { held.shift()!(); });
    await act(async () => { heldProxy.shift()!(); });
    // Timeout before any navigation stage completes.
    await act(async () => { vi.advanceTimersByTime(66_000); });
    const s = runState(run);
    expect(s.last?.mode).toBe("failed");
    expect(s.last?.checks.filter((c) => c.id.startsWith("nav")).every((c) => !c.ok)).toBe(true);
    expect(s.proxyLast?.mode).toBe("failed");
    expect(s.proxyLast?.checks.filter((c) => c.id.startsWith("nav")).every((c) => !c.ok)).toBe(true);
    expect(run.gateNow()).toBe("closed");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("main self-test did not pass"), expect.any(String));
  }, 15_000);

  it("warns from the live gate when storage is cleared before a delayed proxy fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    inShell(true);
    shell.discover = () => Promise.resolve(PROXY);
    proxyOverride = (nav) => nav ? { report: null, violation: false } : { report: ALL_PASS(), violation: false };
    const { run } = await start();
    const { clearSelfTest } = await import("./gate");
    await act(async () => { await run.whenGateKnown(); });
    await pass();
    expect(run.gateNow()).toBe("sealed");
    // Simulate another window clearing the stored pass before the delayed proxy failure arrives.
    act(() => { clearSelfTest(); });
    expect(run.gateNow()).toBe("closed");
    await passProxy();
    const logged = warn.mock.calls.flat().join(" ");
    expect(logged).toContain("applets are off");
    expect(logged).toContain("no matching self-test result is stored");
    expect(logged).not.toContain("falling back to the built-in frame");
    expect(logged).not.toContain("main self-test did not pass");
    const { default: AppletSettings } = await import("../../views/AppletSettings");
    render(<MemoryRouter><AppletSettings vaults={[{ ...rec, key: `${rec.issuer} ${rec.vault}` }]} /></MemoryRouter>);
    expect(screen.getByText("Applets are off on this device: no matching self-test result is stored. Every note opens in the vault view.")).toBeTruthy();
    expect(screen.queryByText(/until the self-test has run/i)).toBeNull();
    expect(screen.queryByText(/stay on/i)).toBeNull();
  }, 15_000);

  it("warns and shows empty user agent reason when storage is writable and navigator.userAgent is empty", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("");
    inShell(true);
    shell.discover = () => Promise.resolve(PROXY);
    proxyOverride = (nav) => nav ? { report: null, violation: false } : { report: ALL_PASS(), violation: false };
    const { run } = await start();
    await act(async () => { await run.whenGateKnown(); });
    await pass();
    await passProxy();
    expect(runState(run).last?.mode).toBe("sealed");
    expect(runState(run).saveFailed).toBe(false);
    expect(run.gateNow()).toBe("closed");
    const logged = warn.mock.calls.flat().join(" ");
    expect(logged).toContain("applets are off");
    expect(logged).toContain("user agent is empty");
    expect(logged).not.toContain("falling back to the built-in frame");
    const { default: AppletSettings } = await import("../../views/AppletSettings");
    render(<MemoryRouter><AppletSettings vaults={[{ ...rec, key: `${rec.issuer} ${rec.vault}` }]} /></MemoryRouter>);
    expect(screen.getByText("Applets are off on this device: the self-test passed, but the user agent is empty. Every note opens in the vault view.")).toBeTruthy();
    expect(screen.queryByText(/until the self-test has run/i)).toBeNull();
    expect(screen.queryByText(/stay on/i)).toBeNull();
  }, 15_000);

  it("warns and shows no matching stored result when setItem succeeds but getItem throws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    inShell(true);
    shell.discover = () => Promise.resolve(PROXY);
    proxyOverride = (nav) => nav ? { report: null, violation: false } : { report: ALL_PASS(), violation: false };
    const { run } = await start();
    const { SELFTEST_KEY } = await import("./gate");
    const origGetItem = localStorage.getItem.bind(localStorage);
    vi.spyOn(localStorage, "getItem").mockImplementation((k: string) => {
      if (k === SELFTEST_KEY) throw new DOMException("SecurityError", "SecurityError");
      return origGetItem(k);
    });
    await act(async () => { await run.whenGateKnown(); });
    await pass();
    await passProxy();
    expect(runState(run).last?.mode).toBe("sealed");
    expect(runState(run).saveFailed).toBe(false);
    expect(run.gateNow()).toBe("closed");
    const logged = warn.mock.calls.flat().join(" ");
    expect(logged).toContain("applets are off");
    expect(logged).toContain("no matching self-test result is stored");
    expect(logged).not.toContain("falling back to the built-in frame");
    const { default: AppletSettings } = await import("../../views/AppletSettings");
    render(<MemoryRouter><AppletSettings vaults={[{ ...rec, key: `${rec.issuer} ${rec.vault}` }]} /></MemoryRouter>);
    expect(screen.getByText("Applets are off on this device: no matching self-test result is stored. Every note opens in the vault view.")).toBeTruthy();
    expect(screen.queryByText(/until the self-test has run/i)).toBeNull();
    expect(screen.queryByText(/stay on/i)).toBeNull();
  }, 15_000);

  it("waits until srcdoc finishes before warning and exposing proxyLast when the proxy finishes first", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    inShell(true);
    shell.discover = () => Promise.resolve(PROXY);
    proxyOverride = (nav) => nav ? { report: null, violation: false } : { report: ALL_PASS(), violation: false };
    const { run } = await start();
    await act(async () => { await run.whenGateKnown(); });
    await passProxy();
    expect(runState(run).running).toBe(true);
    expect(runState(run).proxyLast).toBeNull();
    expect(warn).not.toHaveBeenCalled();
    await pass();
    expect(runState(run).running).toBe(false);
    expect(runState(run).proxyLast?.mode).toBe("failed");
    expect(run.gateNow()).toBe("sealed");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("falling back to the built-in frame"), expect.any(String));
  }, 15_000);

  it("keeps the proxy verdict in memory per window, never persisting it to storage", async () => {
    inShell(true);
    shell.discover = () => Promise.resolve(PROXY);
    const first = await start();
    const { SELFTEST_KEY, proxyAllowedNow, readSelfTestRaw } = await import("./gate");
    await act(async () => { await first.run.whenGateKnown(); });
    await pass();
    // Srcdoc finished first: proxy hasn't finished yet, so proxy hosts stay on srcdoc.
    expect(JSON.parse(readSelfTestRaw()!)).not.toHaveProperty("proxy");
    expect(proxyAllowedNow()).toBe(false);
    await passProxy();
    expect(JSON.parse(readSelfTestRaw()!)).not.toHaveProperty("proxy");
    expect(proxyAllowedNow()).toBe(true);

    // A fresh window with the stored srcdoc pass probes only the proxy lane once at startup, keeping srcdoc open.
    cleanup();
    const mountsBefore = proxyMounts;
    const second = await start();
    const gate2 = await import("./gate");
    await act(async () => { await second.run.whenGateKnown(); });
    expect(runState(second.run).running).toBe(false);
    expect(second.run.gateNow()).toBe("sealed");
    expect(gate2.proxyAllowedNow()).toBe(false);
    await act(async () => { await Promise.resolve(); });
    expect(proxyMounts).toBeGreaterThan(mountsBefore);
    await passProxy();
    expect(gate2.proxyAllowedNow()).toBe(true);
    expect(JSON.parse(localStorage.getItem(SELFTEST_KEY)!)).not.toHaveProperty("proxy");

    // Proxy finishing before srcdoc with a failure leaves srcdoc open, proxy off, and nothing persisted for proxy.
    cleanup();
    localStorage.clear();
    proxyOverride = (nav) => nav ? { report: null, violation: false } : { report: ALL_PASS(), violation: false };
    const third = await start();
    const gate3 = await import("./gate");
    await act(async () => { await third.run.whenGateKnown(); });
    await passProxy();
    await pass();
    expect(gate3.readSelfTest()?.mode).toBe("sealed");
    expect(JSON.parse(localStorage.getItem(SELFTEST_KEY)!)).not.toHaveProperty("proxy");
    expect(JSON.parse(localStorage.getItem(SELFTEST_KEY)!)).not.toHaveProperty("failedAt");
    expect(gate3.proxyAllowedNow()).toBe(false);
    const { default: AppletSettings } = await import("../../views/AppletSettings");
    render(<MemoryRouter><AppletSettings vaults={[{ ...rec, key: `${rec.issuer} ${rec.vault}` }]} /></MemoryRouter>);
    expect(screen.getByText("The separate applet frame failed its self-test, so applets use the previous frame and stay on.")).toBeTruthy();
  }, 15_000);

  it("never resurrects a cleared stored pass when finishProxy completes after storage is cleared", async () => {
    inShell(true);
    shell.discover = () => Promise.resolve(PROXY);
    const { run } = await start();
    const { SELFTEST_KEY, proxyAllowedNow, readSelfTest } = await import("./gate");
    await act(async () => { await run.whenGateKnown(); });
    await pass();
    act(() => { localStorage.removeItem(SELFTEST_KEY); });
    await passProxy();
    expect(readSelfTest()).toBeNull();
    expect(run.gateNow()).toBe("closed");
    expect(proxyAllowedNow()).toBe(false);
  }, 15_000);

  it("overwrites a future-dated stored sealed pass after a clock rollback when a rerun detects WebRTC (Claude N2, Codex r1 N2)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2027-01-01T00:00:00.000Z"));
    inShell(true);
    shell.discover = () => Promise.resolve(PROXY);
    const { run } = await start();
    const { readSelfTest, storeSelfTest } = await import("./gate");
    await act(async () => { await run.whenGateKnown(); });
    const s = runState(run);
    // Future-dated sealed pass written while clock was ahead.
    act(() => {
      storeSelfTest({
        platform: run.PLATFORM,
        passedAt: "2028-06-01T00:00:00.000Z",
        appVersion: s.version!,
        userAgent: navigator.userAgent,
        mode: "sealed",
        runtime: s.runtime!,
      });
    });
    expect(run.gateNow()).toBe("sealed");

    // Fresh rerun detects WebRTC (approved-code): must overwrite the future-dated sealed pass immediately.
    answerOverride = (nav) => nav ? { report: null, violation: true } : { report: NO_RTC(), violation: false };
    proxyOverride = (nav) => nav ? { report: null, violation: true } : { report: NO_RTC(), violation: false };
    act(() => { run.runSelfTest(); });
    await pass();
    await passProxy();
    expect(readSelfTest()?.mode).toBe("approved-code");
    expect(readSelfTest()?.passedAt).toMatch(/^2027-01-01T00:00:/);
    expect(run.gateNow()).toBe("approved-code");
  }, 15_000);

  it("probes the proxy lane at startup even when storage holds a legacy proxy field, and skips it without a sandbox origin", async () => {
    inShell(true);
    shell.discover = () => Promise.resolve(PROXY);
    const { platformName } = await import("./gate");
    localStorage.setItem("parachute.applets.selftest.v1", JSON.stringify({
      platform: platformName(navigator.userAgent),
      passedAt: "2026-12-01T00:00:00.000Z",
      appVersion: "test-version",
      userAgent: navigator.userAgent,
      mode: "sealed",
      runtime: "test-runtime",
      proxy: "sealed",
    }));
    const { run } = await start();
    const { parseSelfTest, proxyAllowedNow, readSelfTestRaw } = await import("./gate");
    await act(async () => { await run.whenGateKnown(); });
    // Legacy proxy field is ignored: srcdoc gate stays open while this window probes the proxy.
    expect(parseSelfTest(readSelfTestRaw())).not.toHaveProperty("proxy");
    expect(run.gateNow()).toBe("sealed");
    expect(runState(run).running).toBe(false);
    expect(proxyAllowedNow()).toBe(false);
    await act(async () => { await Promise.resolve(); });
    expect(proxyMounts).toBeGreaterThan(0);
    await passProxy();
    expect(proxyAllowedNow()).toBe(true);

    // Without a sandbox origin (a web build not told of one), no startup proxy probe runs.
    cleanup();
    localStorage.setItem("parachute.applets.selftest.v1", JSON.stringify({
      platform: platformName(navigator.userAgent),
      passedAt: "2026-12-01T00:00:00.000Z",
      appVersion: "test-version",
      userAgent: navigator.userAgent,
      mode: "sealed",
      runtime: "test-runtime",
    }));
    inShell(false);
    shell.discover = () => Promise.resolve(null);
    const webMountsBefore = proxyMounts;
    const web = await start();
    await act(async () => { await web.run.whenGateKnown(); });
    await act(async () => { await Promise.resolve(); });
    expect(proxyMounts).toBe(webMountsBefore);
    expect(runState(web.run).proxyRunning).toBe(false);
  }, 15_000);

  it("stops cleanly when the proxy becomes unreachable during the startup proxy-only probe", async () => {
    inShell(true);
    shell.discover = () => Promise.resolve(PROXY);
    hangProxy = true;
    localStorage.setItem("parachute.applets.selftest.v1", JSON.stringify({
      platform: (await import("./gate")).platformName(navigator.userAgent),
      passedAt: "2026-12-01T00:00:00.000Z",
      appVersion: "test-version",
      userAgent: navigator.userAgent,
      mode: "sealed",
      runtime: "test-runtime",
    }));
    const { run } = await start();
    const transport = await import("../sandboxTransport");
    const gate = await import("./gate");
    await act(async () => { await run.whenGateKnown(); });
    await act(async () => { await Promise.resolve(); });
    expect(runState(run).proxyRunning).toBe(true);
    act(() => { transport.proxyUnreachable(); });
    await act(async () => { await Promise.resolve(); });
    expect(runState(run).proxyRunning).toBe(false);
    expect(gate.proxyAllowedNow()).toBe(false);
    expect(run.gateNow()).toBe("sealed");
  }, 15_000);

  it("shows this window's in-memory proxy verdict in Settings until manual re-check, ignoring stored proxy fields", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    inShell(true);
    shell.discover = () => Promise.resolve(PROXY);
    const { run } = await start();
    const { SELFTEST_KEY, proxyAllowedNow } = await import("./gate");
    await act(async () => { await run.whenGateKnown(); });
    await pass();
    await passProxy();
    expect(runState(run).proxyLast?.mode).toBe("sealed");
    expect(proxyAllowedNow()).toBe(true);

    // Another window writing proxy: "failed" into localStorage does NOT affect this window's verdict or Settings.
    const bogus = { ...JSON.parse(localStorage.getItem(SELFTEST_KEY)!), proxy: "failed", failedAt: new Date().toISOString() };
    act(() => {
      localStorage.setItem(SELFTEST_KEY, JSON.stringify(bogus));
      window.dispatchEvent(new StorageEvent("storage", { key: SELFTEST_KEY, newValue: JSON.stringify(bogus) }));
    });
    expect(proxyAllowedNow()).toBe(true);
    const { default: AppletSettings } = await import("../../views/AppletSettings");
    const view = render(<MemoryRouter><AppletSettings vaults={[{ ...rec, key: `${rec.issuer} ${rec.vault}` }]} /></MemoryRouter>);
    expect(view.queryByText(/The separate applet frame failed its self-test/)).toBeNull();

    // A failing proxy lane during a rerun flips this window's verdict to failed and Settings shows it until re-check.
    proxyOverride = (nav) => nav ? { report: null, violation: false } : { report: ALL_PASS(), violation: false };
    act(() => { run.runSelfTest(); });
    await pass();
    await passProxy();
    expect(proxyAllowedNow()).toBe(false);
    expect(view.getByText("The separate applet frame failed its self-test, so applets use the previous frame and stay on.")).toBeTruthy();

    // A manual re-check clears the failure when the probe passes again.
    proxyOverride = null;
    act(() => { run.runSelfTest(); });
    await pass();
    await passProxy();
    expect(proxyAllowedNow()).toBe(true);
    expect(view.queryByText(/The separate applet frame failed its self-test/)).toBeNull();
  }, 15_000);

  it("keeps failing checks from a startup-only proxy probe when another window narrows or closes the gate (Claude N2)", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    inShell(true);
    shell.discover = () => Promise.resolve(PROXY);
    proxyOverride = (nav) => nav ? { report: null, violation: true } : { report: NO_RTC(), violation: false };
    localStorage.setItem("parachute.applets.selftest.v1", JSON.stringify({
      platform: (await import("./gate")).platformName(navigator.userAgent),
      passedAt: "2026-12-01T00:00:00.000Z",
      appVersion: "test-version",
      userAgent: navigator.userAgent,
      mode: "sealed",
      runtime: "test-runtime",
    }));
    const { run } = await start();
    const { SELFTEST_KEY, proxyAllowedNow } = await import("./gate");
    await act(async () => { await run.whenGateKnown(); });
    await act(async () => { await Promise.resolve(); });
    await passProxy();
    expect(runState(run).last).toBeNull();
    expect(runState(run).proxyBaseMode).toBe("sealed");
    expect(runState(run).proxyLast?.mode).toBe("approved-code");
    expect(runState(run).proxyCap).toBe("failed");
    expect(proxyAllowedNow()).toBe(false);

    const { default: AppletSettings } = await import("../../views/AppletSettings");
    const view = render(<MemoryRouter><AppletSettings vaults={[{ ...rec, key: `${rec.issuer} ${rec.vault}` }]} /></MemoryRouter>);

    // Narrow the stored pass to approved-code: failing WebRTC checks must stay visible.
    const approved = { ...JSON.parse(localStorage.getItem(SELFTEST_KEY)!), mode: "approved-code" };
    act(() => {
      localStorage.setItem(SELFTEST_KEY, JSON.stringify(approved));
      window.dispatchEvent(new StorageEvent("storage", { key: SELFTEST_KEY, newValue: JSON.stringify(approved) }));
    });
    expect(run.gateNow()).toBe("approved-code");
    expect(view.getByText("The separate applet frame failed its self-test, so applets use the previous frame and stay on.")).toBeTruthy();
    const narrowedList = view.getByRole("list", { name: "Separate frame checks that failed" });
    expect(narrowedList.textContent).toMatch(/WebRTC/i);

    // Clear the stored pass: warning and failing WebRTC checks must stay visible (without "stay on").
    act(() => {
      localStorage.removeItem(SELFTEST_KEY);
      window.dispatchEvent(new StorageEvent("storage", { key: SELFTEST_KEY, newValue: null }));
    });
    expect(run.gateNow()).toBe("closed");
    expect(view.getByText("The separate applet frame failed its self-test.")).toBeTruthy();
    expect(view.queryByText(/stay on/i)).toBeNull();
    const closedList = view.getByRole("list", { name: "Separate frame checks that failed" });
    expect(closedList.textContent).toMatch(/WebRTC/i);
  }, 15_000);

  it("compares the proxy verdict in Settings against the live gate when another window changes the stored pass (Codex N2)", async () => {
    inShell(true);
    shell.discover = () => Promise.resolve(PROXY);
    answerOverride = (nav) => nav ? { report: null, violation: true } : { report: NO_RTC(), violation: false };
    proxyOverride = (nav) => nav ? { report: null, violation: true } : { report: NO_RTC(), violation: false };
    const { run } = await start();
    const { SELFTEST_KEY, proxyAllowedNow } = await import("./gate");
    await act(async () => { await run.whenGateKnown(); });
    await pass();
    await passProxy();
    expect(runState(run).last?.mode).toBe("approved-code");
    expect(runState(run).proxyLast?.mode).toBe("approved-code");
    expect(run.gateNow()).toBe("approved-code");
    expect(proxyAllowedNow()).toBe(true);

    const { default: AppletSettings } = await import("../../views/AppletSettings");
    const view = render(<MemoryRouter><AppletSettings vaults={[{ ...rec, key: `${rec.issuer} ${rec.vault}` }]} /></MemoryRouter>);
    expect(view.queryByText(/The separate applet frame failed its self-test/)).toBeNull();

    // Another window stores a sealed main pass: run.last stays approved-code, but the live gate is now sealed,
    // so proxyAllowedNow() rejects the approved-code proxy verdict and Settings must show the fallback warning.
    const sealed = { ...JSON.parse(localStorage.getItem(SELFTEST_KEY)!), mode: "sealed" };
    act(() => {
      localStorage.setItem(SELFTEST_KEY, JSON.stringify(sealed));
      window.dispatchEvent(new StorageEvent("storage", { key: SELFTEST_KEY, newValue: JSON.stringify(sealed) }));
    });
    expect(runState(run).last?.mode).toBe("approved-code");
    expect(run.gateNow()).toBe("sealed");
    expect(proxyAllowedNow()).toBe(false);
    expect(view.getByText("The separate applet frame failed its self-test, so applets use the previous frame and stay on.")).toBeTruthy();
    expect(view.getByRole("list", { name: "Separate frame checks that failed" })).toBeTruthy();

    // When another window moves the gate back to approved-code, Settings agrees with proxyAllowedNow() and clears the warning.
    const approved = { ...sealed, mode: "approved-code" };
    act(() => {
      localStorage.setItem(SELFTEST_KEY, JSON.stringify(approved));
      window.dispatchEvent(new StorageEvent("storage", { key: SELFTEST_KEY, newValue: JSON.stringify(approved) }));
    });
    expect(run.gateNow()).toBe("approved-code");
    expect(proxyAllowedNow()).toBe(true);
    expect(view.queryByText(/The separate applet frame failed its self-test/)).toBeNull();
  }, 15_000);

  it("reports a proxy weaker than the main result when the gate is closed (Claude N2)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    inShell(true);
    shell.discover = () => Promise.resolve(PROXY);
    proxyOverride = (nav) => nav ? { report: null, violation: true } : { report: NO_RTC(), violation: false };
    const { run } = await start();
    const { SELFTEST_KEY } = await import("./gate");
    const origSetItem = localStorage.setItem.bind(localStorage);
    vi.spyOn(localStorage, "setItem").mockImplementation((k: string, v: string) => {
      if (k === SELFTEST_KEY) throw new DOMException("QuotaExceededError", "QuotaExceededError");
      origSetItem(k, v);
    });
    await act(async () => { await run.whenGateKnown(); });
    await pass();
    await passProxy();
    expect(runState(run).last?.mode).toBe("sealed");
    expect(runState(run).proxyLast?.mode).toBe("approved-code");
    expect(runState(run).proxyCap).toBe("failed");
    expect(run.gateNow()).toBe("closed");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("sandbox proxy self-test failed"), expect.any(String));

    const { default: AppletSettings } = await import("../../views/AppletSettings");
    render(<MemoryRouter><AppletSettings vaults={[{ ...rec, key: `${rec.issuer} ${rec.vault}` }]} /></MemoryRouter>);
    expect(screen.getByText("The separate applet frame failed its self-test.")).toBeTruthy();
    expect(screen.queryByText(/stay on/i)).toBeNull();
    const list = screen.getByRole("list", { name: "Separate frame checks that failed" });
    expect(list.querySelectorAll("li").length).toBeGreaterThan(0);
    expect(list.textContent).toMatch(/WebRTC/i);
  }, 15_000);

  it("keeps the failing checks visible when sticky proxyCap remains failed after another window narrows the gate (Codex r1 N2)", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    inShell(true);
    shell.discover = () => Promise.resolve(PROXY);
    proxyOverride = (nav) => nav ? { report: null, violation: true } : { report: NO_RTC(), violation: false };
    const { run } = await start();
    const { SELFTEST_KEY, proxyAllowedNow } = await import("./gate");
    await act(async () => { await run.whenGateKnown(); });
    await pass();
    await passProxy();
    expect(runState(run).last?.mode).toBe("sealed");
    expect(runState(run).proxyLast?.mode).toBe("approved-code");
    expect(runState(run).proxyCap).toBe("failed");

    const approved = { ...JSON.parse(localStorage.getItem(SELFTEST_KEY)!), mode: "approved-code" };
    act(() => {
      localStorage.setItem(SELFTEST_KEY, JSON.stringify(approved));
      window.dispatchEvent(new StorageEvent("storage", { key: SELFTEST_KEY, newValue: JSON.stringify(approved) }));
    });
    expect(run.gateNow()).toBe("approved-code");
    expect(proxyAllowedNow()).toBe(false);

    const { default: AppletSettings } = await import("../../views/AppletSettings");
    render(<MemoryRouter><AppletSettings vaults={[{ ...rec, key: `${rec.issuer} ${rec.vault}` }]} /></MemoryRouter>);
    expect(screen.getByText("The separate applet frame failed its self-test, so applets use the previous frame and stay on.")).toBeTruthy();
    const list = screen.getByRole("list", { name: "Separate frame checks that failed" });
    expect(list.querySelectorAll("li").length).toBeGreaterThan(0);
    expect(list.textContent).toMatch(/WebRTC/i);
  }, 15_000);
});

describe("proxyStatus", () => {
  const check = (id: string, ok: boolean) => ({ id, label: id, ok });
  const sealed = { pass: true, mode: "sealed" as const, checks: [check("webrtc", true), check("navTop", true)] };
  const approved = { pass: true, mode: "approved-code" as const, checks: [check("webrtc", false), check("webrtcChild", false), check("navTop", true)] };
  const failed = { pass: false, mode: "failed" as const, checks: [check("webrtc", false), check("navTop", false)] };
  const runOf = (patch: Partial<{ running: boolean; proxyRunning: boolean; last: typeof sealed | typeof approved | typeof failed | null; proxyLast: typeof sealed | typeof approved | typeof failed | null; proxyBaseMode: "sealed" | "approved-code" | null; proxyCap: "failed" | null }>) => ({
    running: false,
    proxyRunning: false,
    last: null,
    proxyLast: null,
    proxyBaseMode: null,
    proxyCap: null,
    ...patch,
  });

  it.each([
    { name: "sealed live + sealed main + sealed proxy (healthy)", mode: "sealed" as const, run: runOf({ last: sealed, proxyLast: sealed }), allowed: true, bad: false, failed: [] },
    { name: "sealed live + sealed main + no proxy run yet", mode: "sealed" as const, run: runOf({ last: sealed, proxyLast: null }), allowed: false, bad: false, failed: [] },
    { name: "sealed live + sealed main + failed proxy", mode: "sealed" as const, run: runOf({ last: sealed, proxyLast: failed, proxyCap: "failed" }), allowed: false, bad: true, failed: ["webrtc", "navTop"] },
    { name: "sealed live + sealed main + approved-code proxy", mode: "sealed" as const, run: runOf({ last: sealed, proxyLast: approved, proxyCap: "failed" }), allowed: false, bad: true, failed: ["webrtc", "webrtcChild"] },
    { name: "approved-code live + approved-code main + approved-code proxy (healthy)", mode: "approved-code" as const, run: runOf({ last: approved, proxyLast: approved }), allowed: true, bad: false, failed: [] },
    { name: "approved-code live + approved-code main + failed proxy (hides WebRTC)", mode: "approved-code" as const, run: runOf({ last: approved, proxyLast: failed, proxyCap: "failed" }), allowed: false, bad: true, failed: ["navTop"] },
    { name: "approved-code live + sealed main + approved-code proxy + sticky proxyCap (Codex r1 N2)", mode: "approved-code" as const, run: runOf({ last: sealed, proxyLast: approved, proxyCap: "failed" }), allowed: false, bad: true, failed: ["webrtc", "webrtcChild"] },
    { name: "approved-code live + sealed main + approved-code proxy + allowed", mode: "approved-code" as const, run: runOf({ last: sealed, proxyLast: approved, proxyCap: null }), allowed: true, bad: true, failed: ["webrtc", "webrtcChild"] },
    { name: "sealed live + approved-code main + approved-code proxy (live stricter)", mode: "sealed" as const, run: runOf({ last: approved, proxyLast: approved }), allowed: false, bad: true, failed: ["webrtc", "webrtcChild"] },
    { name: "approved-code live + approved-code main + approved-code proxy + runtime handshake failure", mode: "approved-code" as const, run: runOf({ last: approved, proxyLast: approved, proxyCap: "failed" }), allowed: false, bad: true, failed: [] },
    { name: "sealed live + sealed main + sealed proxy + runtime handshake failure", mode: "sealed" as const, run: runOf({ last: sealed, proxyLast: sealed, proxyCap: "failed" }), allowed: false, bad: true, failed: [] },
    { name: "closed live + sealed main + approved-code proxy (Claude N2)", mode: "closed" as const, run: runOf({ last: sealed, proxyLast: approved, proxyCap: "failed" }), allowed: false, bad: true, failed: ["webrtc", "webrtcChild"] },
    { name: "closed live + sealed main + failed proxy", mode: "closed" as const, run: runOf({ last: sealed, proxyLast: failed, proxyCap: "failed" }), allowed: false, bad: true, failed: ["webrtc", "navTop"] },
    { name: "closed live + failed main + failed proxy", mode: "closed" as const, run: runOf({ last: failed, proxyLast: failed, proxyCap: "failed" }), allowed: false, bad: true, failed: ["webrtc", "navTop"] },
    { name: "closed live + failed main + sealed proxy", mode: "closed" as const, run: runOf({ last: failed, proxyLast: sealed }), allowed: false, bad: false, failed: [] },
    { name: "closed live + approved-code main + failed proxy (hides WebRTC)", mode: "closed" as const, run: runOf({ last: approved, proxyLast: failed, proxyCap: "failed" }), allowed: false, bad: true, failed: ["navTop"] },
    { name: "closed live + approved-code main + approved-code proxy", mode: "closed" as const, run: runOf({ last: approved, proxyLast: approved }), allowed: false, bad: false, failed: [] },
    { name: "sealed live while main run is active", mode: "sealed" as const, run: runOf({ running: true, last: sealed, proxyLast: failed, proxyCap: "failed" }), allowed: false, bad: false, failed: [] },
    { name: "sealed live while proxy run is active", mode: "sealed" as const, run: runOf({ proxyRunning: true, last: sealed, proxyLast: null }), allowed: false, bad: false, failed: [] },
    { name: "startup-only sealed probe healthy", mode: "sealed" as const, run: runOf({ last: null, proxyBaseMode: "sealed", proxyLast: sealed }), allowed: true, bad: false, failed: [] },
    { name: "startup-only approved-code probe healthy", mode: "approved-code" as const, run: runOf({ last: null, proxyBaseMode: "approved-code", proxyLast: approved }), allowed: true, bad: false, failed: [] },
    { name: "startup-only sealed base + approved-code proxy + narrowed live gate (Claude N2)", mode: "approved-code" as const, run: runOf({ last: null, proxyBaseMode: "sealed", proxyLast: approved, proxyCap: "failed" }), allowed: false, bad: true, failed: ["webrtc", "webrtcChild"] },
    { name: "startup-only sealed base + approved-code proxy + closed live gate (Claude N2)", mode: "closed" as const, run: runOf({ last: null, proxyBaseMode: "sealed", proxyLast: approved, proxyCap: "failed" }), allowed: false, bad: true, failed: ["webrtc", "webrtcChild"] },
    { name: "startup-only sealed base + failed proxy + closed live gate", mode: "closed" as const, run: runOf({ last: null, proxyBaseMode: "sealed", proxyLast: failed, proxyCap: "failed" }), allowed: false, bad: true, failed: ["webrtc", "navTop"] },
    { name: "startup-only approved-code base + failed proxy + closed live gate (hides WebRTC)", mode: "closed" as const, run: runOf({ last: null, proxyBaseMode: "approved-code", proxyLast: failed, proxyCap: "failed" }), allowed: false, bad: true, failed: ["navTop"] },
    { name: "startup-only approved-code base + approved-code proxy + closed live gate", mode: "closed" as const, run: runOf({ last: null, proxyBaseMode: "approved-code", proxyLast: approved }), allowed: false, bad: false, failed: [] },
    { name: "startup-only approved-code base + approved-code proxy + widened live gate", mode: "sealed" as const, run: runOf({ last: null, proxyBaseMode: "approved-code", proxyLast: approved }), allowed: false, bad: true, failed: ["webrtc", "webrtcChild"] },
  ])("$name", async ({ mode, run, allowed, bad, failed: expectedIds }) => {
    const { proxyStatus } = await import("./run");
    const res = proxyStatus(mode, run, allowed);
    expect(res.bad).toBe(bad);
    expect(res.failed.map((c) => c.id)).toEqual(expectedIds);
  });
});
