// The self-test runs by itself once there is a vault, when no stored result fits this platform, app version, webview
// and runtime (a first launch, an update, a webview upgrade); not on the sign-in pages before one. It takes a few seconds in hidden frames. Settings shows the result and
// "Check again that applets are sealed". A pass (or a failure of only the WebRTC checks) is stored with its mode; any other result clears it, so
// applets are off and every note opens in the vault view.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createRouter } from "../router";
import { createThemeModule } from "../modules/theme";
import { clearSelfTest, currentUserAgent, gateMode, parseSelfTest, platformName, readSelfTestRaw, storeSelfTest, subscribeSelfTest, type GateMode } from "./gate";
import { evaluateProbe, navProbeHtml, navVerdict, NAV_STAGES, PROBE_HTML, type ProbeResult } from "./probe";
import ProbeFrame, { type ProbeOutcome } from "./ProbeFrame";
import { runtimeFacts } from "./runtime";
import { deviceAgent } from "../../shell/agent";
import { setProbing } from "../violations";
import { listVaults, subscribeVaults } from "../../vault/store";

const TIMEOUT_MS = 40000;
const STUB_ROUTER = createRouter([createThemeModule({ theme: () => ({ accent: "selftest" }) })]);
const STAGES = [{ id: "main", html: PROBE_HTML, nav: false }, ...NAV_STAGES.map((s) => ({ id: s.id, html: navProbeHtml(s.vector), nav: true }))];
export const PLATFORM = platformName(deviceAgent());

// pending: a run is asked for and hasn't started yet (it starts in the runner's next effect). Set in the same update as
// the ask, so between the facts being known and the run starting there is no moment that reads as "closed, nothing coming".
type RunState = { running: boolean; pending: boolean; last: ProbeResult | null; timedOut: boolean; requested: number; version: string | null; runtime: string | null; known: boolean };
let state: RunState = { running: false, pending: false, last: null, timedOut: false, requested: 0, version: null, runtime: null, known: false };
const listeners = new Set<() => void>();
const set = (patch: Partial<RunState>) => { state = { ...state, ...patch }; listeners.forEach((f) => f()); };
/** How long after the last navigation probe a refusal of its address may still arrive (the run has moved on). */
const PROBE_TAIL_MS = 2000;
let probeTail: ReturnType<typeof setTimeout> | null = null;
const subscribe = (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); };

/** Ask for a run (Settings' "Check again that applets are sealed"). */
export const runSelfTest = () => set({ requested: state.requested + 1, pending: true });
/** Is the self-test still deciding: its facts not known yet, a run asked for and about to start, or running? The gate
 *  stays closed meanwhile; a screen says "checking", not "off". */
export const selfTestChecking = (s: Pick<RunState, "known" | "pending" | "running">) => !s.known || s.pending || s.running;
export const useSelfTestRun = () => useSyncExternalStore(subscribe, () => state, () => state);
/** The run as it stands now, outside React. */
export const selfTestNow = (): Readonly<RunState> => state;

/** The gate now, outside React: "closed" until the facts are known and a stored pass fits them. */
export function gateNow(): GateMode | "closed" {
  if (!state.version || !state.runtime) return "closed";
  return gateMode(PLATFORM, state.version, parseSelfTest(readSelfTestRaw()), currentUserAgent(), undefined, state.runtime);
}
/** Are the facts the gate is judged on known yet? */
export const gateKnown = () => state.known;
/** Is the self-test running now? */
export const selfTestRunning = () => state.running;
/** Resolves once the facts the gate is judged on are known (the self-test itself may still be running). */
export const whenGateKnown = (): Promise<void> => (state.known ? Promise.resolve() : new Promise((res) => { const off = subscribe(() => { if (state.known) { off(); res(); } }); }));
/** Any change to the gate: the run's state or the stored pass. */
export function subscribeGate(cb: () => void): () => void { const a = subscribe(cb); const b = subscribeSelfTest(cb); return () => { a(); b(); }; }

/** The gate as it stands now, live: "closed" until the facts are known and a stored pass fits them. */
export function useGate(): GateMode | "closed" {
  const raw = useSyncExternalStore(subscribeSelfTest, readSelfTestRaw, () => null);
  const run = useSelfTestRun();
  if (!run.version || !run.runtime) return "closed";
  return gateMode(PLATFORM, run.version, parseSelfTest(raw), currentUserAgent(), undefined, run.runtime);
}

/** Mounted once at the app's root: decides whether to run, and runs. Renders hidden frames only while running. */
export function SelfTestRunner() {
  const run = useSelfTestRun();
  const [stage, setStage] = useState<number | null>(null);
  const report = useRef<Record<string, unknown>>({});
  const token = useRef(0);
  const offRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    let on = true;
    void runtimeFacts().then(({ version, runtime }) => {
      if (!on) return;
      const stored = parseSelfTest(readSelfTestRaw());
      // nothing stored fits this build and webview: run by itself, once there is a vault an applet could open in (T-476
      // demo snag 9: not on the sign-in pages, where its refused probes were all the console said). Known and asked for
      // in one update (T-590: a screen between the two read "off until its self-test passes" for a frame)
      const due = !!(version && runtime && gateMode(PLATFORM, version, stored, currentUserAgent(), undefined, runtime) === "closed");
      if (due && listVaults().length) { set({ version, runtime, known: true, requested: state.requested + 1, pending: true }); return; }
      set({ version, runtime, known: true });
      if (!due) return;
      const off = subscribeVaults(() => { if (on && listVaults().length) { off(); offRef.current = null; runSelfTest(); } });
      offRef.current = off;
    });
    return () => { on = false; offRef.current?.(); };
  }, []);

  useEffect(() => {
    if (!run.requested) return;
    // asked for where the facts came back unknown (the shell didn't answer): it can't run, so nothing is pending
    if (!run.version || !run.runtime) { if (run.known && state.pending) set({ pending: false }); return; }
    report.current = {};
    set({ running: true, pending: false, timedOut: false });
    setStage(0);
  }, [run.requested, run.version, run.runtime, run.known]);

  const finish = (r: Record<string, unknown> | null, timedOut = false) => {
    token.current++;
    const res = evaluateProbe(r);
    setStage(null);
    // a navigation probe's refusal may still be on its way: its address is the self-test's for a moment more
    if (probeTail) clearTimeout(probeTail);
    probeTail = setTimeout(() => { probeTail = null; if (!state.running) setProbing(false); }, PROBE_TAIL_MS);
    if (res.mode !== "failed" && state.version && state.runtime) storeSelfTest({ platform: PLATFORM, passedAt: new Date().toISOString(), appVersion: state.version, userAgent: currentUserAgent(), mode: res.mode, runtime: state.runtime });
    else clearSelfTest();
    set({ running: false, last: res, timedOut });
  };
  const onStage = (i: number, o: ProbeOutcome) => {
    const s = STAGES[i];
    if (s.nav) report.current[s.id] = navVerdict(o);
    else if (o.report && typeof o.report === "object") Object.assign(report.current, o.report as Record<string, unknown>);
    if (i + 1 < STAGES.length) setStage(i + 1); else finish(report.current);
  };
  // from the first navigation probe on, its refused address is the self-test's own (frame.tsx); the main stage navigates nowhere
  useEffect(() => { if (stage !== null && STAGES[stage].nav) { if (probeTail) { clearTimeout(probeTail); probeTail = null; } setProbing(true); } }, [stage]);
  useEffect(() => {
    if (stage === null) return;
    const id = token.current;
    const t = window.setTimeout(() => { if (token.current === id) finish(report.current, true); }, TIMEOUT_MS);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage === null]);

  if (stage === null) return null;
  return (
    // `selftest`: one of the safety surfaces, drawn in the built-in look whatever the theme (styles.css, the shield)
    <div className="selftest selftest-frames" aria-hidden="true">
      <ProbeFrame key={STAGES[stage].id} html={STAGES[stage].html} nav={STAGES[stage].nav} router={STUB_ROUTER} onDone={(o) => onStage(stage, o)} />
    </div>
  );
}
