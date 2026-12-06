// The self-test's state from a start to its result (T-590): while it is still deciding, it reads as "checking", never as
// "off with nothing coming", with no update in between where it did; a pass opens the gate by itself; a run that doesn't
// finish is a failure. The runner, its store and the gate are real. The probe frames are faked: jsdom has no sandboxed
// iframe or CSP to probe, so each frame answers as a sealed webview's would, when the test lets it.
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { PROBE_CHECKS } from "./probe";

const held: (() => void)[] = [];
vi.mock("./ProbeFrame", () => ({
  default: ({ nav, onDone }: { nav: boolean; onDone: (o: { report: unknown; violation: boolean }) => void }) => {
    held.push(() => onDone(nav ? { report: null, violation: true } : { report: Object.fromEntries(PROBE_CHECKS.map((c) => [c.id, true])), violation: false }));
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
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { offs.forEach((f) => f()); offs = []; cleanup(); vi.useRealTimers(); });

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
});
