// The self-test runs by itself once there is a vault, when no stored result fits this platform, app version, webview
// and runtime (a first launch, an update, a webview upgrade); not on the sign-in pages before one. It takes a few seconds in hidden frames. Settings shows the result and
// "Check again that applets are sealed". A pass (or a failure of only the WebRTC checks) is stored with its mode; any other result clears it, so
// applets are off and every note opens in the vault view.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createRouter } from "../router";
import { createThemeModule } from "../modules/theme";
import { clearSelfTest, currentUserAgent, gateMode, parseSelfTest, platformName, readSelfTestRaw, storeSelfTest, subscribeSelfTest, type GateMode } from "./gate";
import { evaluateProbe, FRAME_CHECK_IDS, navProbeHtml, navVerdict, NAV_STAGES, PROBE_HTML, type ProbeResult } from "./probe";
import ProbeFrame, { type ProbeOutcome } from "./ProbeFrame";
import { useSandboxOrigin } from "../sandboxTransport";
import { runtimeFacts } from "./runtime";
import { deviceAgent } from "../../shell/agent";
import { setProbing } from "../violations";
import { listVaults, subscribeVaults } from "../../vault/store";

const TIMEOUT_MS = 40000;
/** Separate diagnostic budget for the proxy lane (30 s main + 4 × 8 s nav = 62 s), decoupled from TIMEOUT_MS. */
const PROXY_TIMEOUT_MS = 65000;
const STUB_ROUTER = createRouter([createThemeModule({ theme: () => ({ accent: "selftest" }) })]);
const STAGES = [{ id: "main", html: PROBE_HTML, nav: false }, ...NAV_STAGES.map((s) => ({ id: s.id, html: navProbeHtml(s.vector), nav: true }))];
export const PLATFORM = platformName(deviceAgent());

// pending: a run is asked for and hasn't started yet (it starts in the runner's next effect). Set in the same update as
// the ask, so between the facts being known and the run starting there is no moment that reads as "closed, nothing coming".
type RunState = { running: boolean; pending: boolean; last: ProbeResult | null; proxyLast?: ProbeResult | null; gateOverride?: GateMode | "closed" | null; timedOut: boolean; requested: number; version: string | null; runtime: string | null; known: boolean };
let state: RunState = { running: false, pending: false, last: null, proxyLast: null, gateOverride: null, timedOut: false, requested: 0, version: null, runtime: null, known: false };
const WEBRTC_CHECKS: readonly string[] = ["webrtc", "webrtcChild"];
/** Copy only own properties for check IDs owned by the in-frame probe (never host-only navigation IDs). */
function mergeFrameReport(target: Record<string, unknown>, incoming: unknown) {
  if (!incoming || typeof incoming !== "object") return;
  const src = incoming as Record<string, unknown>;
  for (const id of FRAME_CHECK_IDS) {
    if (Object.prototype.hasOwnProperty.call(src, id)) target[id] = src[id];
  }
}
/** Did the sandbox proxy self-test fail relative to the srcdoc result? */
export const proxySelfTestFailed = (last: ProbeResult | null | undefined, proxyLast: ProbeResult | null | undefined): boolean =>
  !!proxyLast && (proxyLast.mode === "failed" || (last?.mode === "sealed" && proxyLast.mode !== "sealed"));
/** The failed checks to report for a sandbox proxy run (hiding expected WebRTC checks when srcdoc itself is approved-code). */
export const proxyFailedChecks = (last: ProbeResult | null | undefined, proxyLast: ProbeResult | null | undefined) =>
  proxySelfTestFailed(last, proxyLast) && proxyLast
    ? proxyLast.checks.filter((c) => !c.ok && (last?.mode !== "approved-code" || !WEBRTC_CHECKS.includes(c.id)))
    : [];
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
  if (state.gateOverride != null) return state.gateOverride;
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
  if (run.gateOverride != null) return run.gateOverride;
  return gateMode(PLATFORM, run.version, parseSelfTest(raw), currentUserAgent(), undefined, run.runtime);
}

function warnProxyFailure(res: ProbeResult, proxyRes: ProbeResult | null, saved: boolean | null, gateOverride: GateMode | "closed" | null) {
  if (!proxySelfTestFailed(res, proxyRes)) return;
  const ids = proxyFailedChecks(res, proxyRes).map((c) => c.id).join(", ");
  if (res.mode === "failed") {
    console.warn("sandbox proxy self-test failed (%s); applets are off because the main self-test did not pass", ids);
  } else if (saved === true) {
    console.warn("sandbox proxy self-test failed (%s); leaving applets on while only ProbeFrame uses the proxy", ids);
  } else if (gateOverride === "sealed" || gateOverride === "approved-code") {
    console.warn("sandbox proxy self-test failed (%s); leaving applets on while only ProbeFrame uses the proxy (storage could not be updated)", ids);
  } else {
    console.warn("sandbox proxy self-test failed (%s); applets are off because the main self-test result could not be saved", ids);
  }
}

/** Diagnostic proxy lane: discovers `sandbox_origin` and runs the proxy stages on its own clock, never touching the gate. */
function ProxyLane({ runSeq, stage, onStage, onTimeout, onUnavailable }: { runSeq: number; stage: number; onStage: (i: number, o: ProbeOutcome) => void; onTimeout: () => void; onUnavailable: () => void }) {
  const via = useSandboxOrigin();
  const unavailableRef = useRef(onUnavailable);
  unavailableRef.current = onUnavailable;
  const timeoutRef = useRef(onTimeout);
  timeoutRef.current = onTimeout;
  useEffect(() => { if (via === null) unavailableRef.current(); }, [via]);
  useEffect(() => {
    if (!via) return;
    const t = window.setTimeout(() => timeoutRef.current(), PROXY_TIMEOUT_MS);
    return () => window.clearTimeout(t);
  }, [via, runSeq]);
  if (!via) return null;
  const s = STAGES[stage];
  return (
    <div className="selftest selftest-frames" aria-hidden="true">
      <ProbeFrame key={`proxy-${runSeq}-${s.id}`} html={s.html} nav={s.nav} router={STUB_ROUTER} via={via} onDone={(o) => onStage(stage, o)} />
    </div>
  );
}

/** Mounted once at the app's root: decides whether to run, and runs. Renders hidden frames only while running. */
export function SelfTestRunner() {
  const run = useSelfTestRun();
  const [stage, setStage] = useState<number | null>(null);
  const [proxyStage, setProxyStage] = useState<number | null>(null);
  const [runSeq, setRunSeq] = useState(0);
  const report = useRef<Record<string, unknown>>({});
  const proxyReport = useRef<Record<string, unknown>>({});
  const srcdocResult = useRef<ProbeResult | null>(null);
  const proxyResult = useRef<ProbeResult | null>(null);
  const srcdocDone = useRef(false);
  const proxyDone = useRef(false);
  const savedRef = useRef<boolean | null>(null);
  const gateOverrideRef = useRef<GateMode | "closed" | null>(null);
  const runId = useRef(0);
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
    const id = ++runId.current;
    report.current = {};
    proxyReport.current = {};
    srcdocResult.current = null;
    proxyResult.current = null;
    srcdocDone.current = false;
    proxyDone.current = false;
    savedRef.current = null;
    gateOverrideRef.current = null;
    setRunSeq(id);
    set({ running: true, pending: false, timedOut: false, proxyLast: null });
    setStage(0);
    setProxyStage(0);
  }, [run.requested, run.version, run.runtime, run.known]);

  const finish = (id: number, r: Record<string, unknown> | null, timedOut = false) => {
    if (runId.current !== id || srcdocDone.current) return;
    srcdocDone.current = true;
    const res = evaluateProbe(r);
    srcdocResult.current = res;
    setStage(null);
    // a navigation probe's refusal may still be on its way: its address is the self-test's for a moment more
    if (probeTail) clearTimeout(probeTail);
    probeTail = setTimeout(() => { probeTail = null; if (!state.running) setProbing(false); }, PROBE_TAIL_MS);
    // Restore strict gating here when the first real applet host moves onto the proxy, so a proxy failure closes the gate and clears the stored pass.
    let saved: boolean | null = null;
    let gateOverride: GateMode | "closed" | null = null;
    if (res.mode !== "failed" && state.version && state.runtime) {
      saved = storeSelfTest({ platform: PLATFORM, passedAt: new Date().toISOString(), appVersion: state.version, userAgent: currentUserAgent(), mode: res.mode, runtime: state.runtime });
      if (!saved && !clearSelfTest()) gateOverride = res.mode;
    } else if (!clearSelfTest()) {
      gateOverride = "closed";
    }
    savedRef.current = saved;
    gateOverrideRef.current = gateOverride;
    const proxyRes = proxyResult.current;
    set({ running: false, last: res, proxyLast: proxyRes, timedOut, gateOverride });
    if (proxyRes) warnProxyFailure(res, proxyRes, saved, gateOverride);
  };
  const finishProxy = (id: number, r: Record<string, unknown>) => {
    if (runId.current !== id || proxyDone.current) return;
    proxyDone.current = true;
    const proxyRes = evaluateProbe(r);
    proxyResult.current = proxyRes;
    setProxyStage(null);
    if (srcdocDone.current && srcdocResult.current) {
      set({ proxyLast: proxyRes });
      warnProxyFailure(srcdocResult.current, proxyRes, savedRef.current, gateOverrideRef.current);
    }
  };
  const stopProxy = (id: number) => {
    if (runId.current !== id || proxyDone.current) return;
    proxyDone.current = true;
    setProxyStage(null);
  };
  const onStage = (id: number, i: number, o: ProbeOutcome) => {
    if (runId.current !== id || srcdocDone.current) return;
    const s = STAGES[i];
    if (s.nav) report.current[s.id] = navVerdict(o);
    else mergeFrameReport(report.current, o.report);
    if (i + 1 < STAGES.length) setStage(i + 1); else finish(id, report.current);
  };
  const onProxyStage = (id: number, i: number, o: ProbeOutcome) => {
    if (runId.current !== id || proxyDone.current) return;
    const s = STAGES[i];
    if (s.nav) proxyReport.current[s.id] = navVerdict(o);
    else mergeFrameReport(proxyReport.current, o.report);
    if (i + 1 < STAGES.length) setProxyStage(i + 1); else finishProxy(id, proxyReport.current);
  };
  // from the first navigation probe on, its refused address is the self-test's own (frame.tsx); the main stage navigates nowhere
  useEffect(() => { if (stage !== null && STAGES[stage].nav) { if (probeTail) { clearTimeout(probeTail); probeTail = null; } setProbing(true); } }, [stage]);
  useEffect(() => {
    if (stage === null) return;
    const id = runId.current;
    const t = window.setTimeout(() => { if (runId.current === id) finish(id, report.current, true); }, TIMEOUT_MS);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runSeq, stage === null]);

  if (stage === null && proxyStage === null) return null;
  return (
    <>
      {stage !== null && (
        // `selftest`: one of the safety surfaces, drawn in the built-in look whatever the theme (styles.css, the shield)
        <div className="selftest selftest-frames" aria-hidden="true">
          <ProbeFrame key={`srcdoc-${runSeq}-${STAGES[stage].id}`} html={STAGES[stage].html} nav={STAGES[stage].nav} router={STUB_ROUTER} onDone={(o) => onStage(runSeq, stage, o)} />
        </div>
      )}
      {proxyStage !== null && (
        <ProxyLane runSeq={runSeq} stage={proxyStage} onStage={(i, o) => onProxyStage(runSeq, i, o)} onTimeout={() => finishProxy(runSeq, proxyReport.current)} onUnavailable={() => stopProxy(runSeq)} />
      )}
    </>
  );
}
