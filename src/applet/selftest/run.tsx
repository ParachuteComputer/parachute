// The self-test runs by itself once there is a vault, when no stored result fits this platform, app version, webview
// and runtime (a first launch, an update, a webview upgrade); not on the sign-in pages before one. It takes a few seconds in hidden frames. Settings shows the result and
// "Check again that applets are sealed". A pass (or a failure of only the WebRTC checks) is stored with its mode; any other result clears it, so
// applets are off and every note opens in the vault view. A web build told of a sandbox origin (`proxyOnly`) has no srcdoc
// frame at all: there the one run is through the proxy, at every start, and its result counts for this window alone.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createRouter } from "../router";
import { createThemeModule } from "../modules/theme";
import { capGate, clearSelfTest, currentUserAgent, GATE_RANK, gateMode, parseSelfTest, platformName, readSelfTestRaw, setProxyRunFacts, storeSelfTest, subscribeSelfTest, type GateMode } from "./gate";
import { evaluateProbe, FRAME_CHECK_IDS, navProbeHtml, navVerdict, NAV_STAGES, PROBE_HTML, type ProbeResult } from "./probe";
import ProbeFrame, { type ProbeOutcome } from "./ProbeFrame";
import { proxyOnly, proxyStageMaxMs, sandboxOrigin, useSandboxOrigin } from "../sandboxTransport";
import { runtimeFacts } from "./runtime";
import { deviceAgent } from "../../shell/agent";
import { setProbing } from "../violations";
import { listVaults, subscribeVaults } from "../../vault/store";

const TIMEOUT_MS = 40000;
const STUB_ROUTER = createRouter([createThemeModule({ theme: () => ({ accent: "selftest" }) })]);
const STAGES = [{ id: "main", html: PROBE_HTML, nav: false }, ...NAV_STAGES.map((s) => ({ id: s.id, html: navProbeHtml(s.vector), nav: true }))];
/** The stages a run draws together, in order. As srcdoc one at a time: a refused navigation there is heard by the whole
 *  page, and may be any frame's. */
const ONE_BY_ONE = STAGES.map((s) => [s]);
/** Where every frame is the proxy's (`proxyOnly`), each navigation is refused by its own frame's page (sandbox.js), which
 *  says so under that frame's token: they can't be mistaken for each other, so they run together. The main stage still
 *  goes first and alone: its silence is the origin not answering. */
const TOGETHER = [STAGES.filter((s) => !s.nav), STAGES.filter((s) => s.nav)];
/** Past the steps' own bounds, for drawing each of them: only a run stuck between stages meets it. */
const PROXY_MARGIN_MS = 3000;
/** The whole run's bound through the proxy, past what its stages may take between them, so no stage in time is cut off. */
const proxyTimeoutMs = (steps: typeof ONE_BY_ONE) => steps.reduce((ms, step) => ms + Math.max(...step.map((s) => proxyStageMaxMs(s.nav))), PROXY_MARGIN_MS);
export const PLATFORM = platformName(deviceAgent());

// pending: a run is asked for and hasn't started yet (it starts in the runner's next effect). Set in the same update as
// the ask, so between the facts being known and the run starting there is no moment that reads as "closed, nothing coming".
type RunState = { running: boolean; proxyRunning?: boolean; pending: boolean; last: ProbeResult | null; proxyLast?: ProbeResult | null; proxyBaseMode?: GateMode | null; gateCap?: GateMode | "closed" | null; proxyCap?: "failed" | null; saveFailed?: boolean; timedOut: boolean; /** `proxyOnly`: the sandbox origin didn't answer. */ unanswered?: boolean; requested: number; version: string | null; runtime: string | null; known: boolean };
let state: RunState = { running: false, proxyRunning: false, pending: false, last: null, proxyLast: null, proxyBaseMode: null, gateCap: null, proxyCap: null, saveFailed: false, timedOut: false, requested: 0, version: null, runtime: null, known: false };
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
export const proxySelfTestFailed = (last: Pick<ProbeResult, "mode"> | null | undefined, proxyLast: ProbeResult | null | undefined): boolean =>
  !!proxyLast && (proxyLast.mode === "failed" || (last?.mode === "sealed" && proxyLast.mode !== "sealed"));
/** The failed checks to report for a sandbox proxy run (hiding expected WebRTC checks when srcdoc itself is approved-code). */
export const proxyFailedChecks = (last: Pick<ProbeResult, "mode"> | null | undefined, proxyLast: ProbeResult | null | undefined) =>
  proxySelfTestFailed(last, proxyLast) && proxyLast
    ? proxyLast.checks.filter((c) => !c.ok && (last?.mode !== "approved-code" || !WEBRTC_CHECKS.includes(c.id)))
    : [];
/** What Settings reports for the separate sandbox proxy frame: both the live proxy verdict (when the gate is open)
 *  and a proxy failed or weaker than the main self-test result, whatever the gate state. */
export function proxyStatus(
  mode: GateMode | "closed",
  run: Pick<RunState, "running" | "proxyRunning" | "last" | "proxyLast" | "proxyCap" | "proxyBaseMode">,
  proxyAllowed: boolean,
): { bad: boolean; failed: ProbeResult["checks"] } {
  const live = mode !== "closed" ? { mode } : null;
  const main = run.last ?? (run.proxyBaseMode ? { mode: run.proxyBaseMode } : null);
  const rank = (m: { mode: ProbeResult["mode"] } | null) => (m && m.mode !== "failed" ? GATE_RANK[m.mode] : 0);
  // Compare against the stricter of the live gate and the main result (full run's `last`, or the mode that judged a
  // startup-only proxy probe) so a weaker proxy stays flagged with its failing checks even when the gate closes or
  // narrows while sticky proxyCap remains failed.
  const baseline = rank(live) >= rank(main) ? live ?? main : main;
  const weaker = proxySelfTestFailed(baseline, run.proxyLast);
  const staysOn = mode === "sealed" || mode === "approved-code";
  const bad = staysOn
    ? !run.running && !run.proxyRunning && (weaker || ((run.proxyLast !== null || run.proxyCap === "failed") && !proxyAllowed))
    : weaker;
  return { bad, failed: bad ? proxyFailedChecks(baseline, run.proxyLast) : [] };
}
const listeners = new Set<() => void>();
const syncProxyFacts = () => setProxyRunFacts({
  platform: PLATFORM,
  version: state.version,
  runtime: state.runtime,
  gateCap: state.gateCap ?? null,
  proxyCap: state.proxyCap ?? null,
  running: state.running,
  proxyRunning: !!state.proxyRunning,
  proxyMode: (proxyOnly() ? state.last : state.proxyLast)?.mode ?? null,
  unanswered: !!state.unanswered,
});
const set = (patch: Partial<RunState>) => { state = { ...state, ...patch }; syncProxyFacts(); listeners.forEach((f) => f()); };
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

/** The gate for a run's state and the stored pass: "closed" until the facts are known and a stored pass fits them (never
 *  wider than any session cap). `proxyOnly`: this window's own result, nothing stored (a pass through the proxy must not
 *  open a srcdoc gate, nor the other way round). */
function gateOf(run: RunState, raw: string | null): GateMode | "closed" {
  if (!run.version || !run.runtime) return "closed";
  if (proxyOnly()) return run.last && run.last.mode !== "failed" ? run.last.mode : "closed";
  return capGate(gateMode(PLATFORM, run.version, parseSelfTest(raw), currentUserAgent(), undefined, run.runtime), run.gateCap);
}
/** The gate now, outside React: "closed" until the facts are known and a stored pass fits them (never wider than any session cap). */
export const gateNow = (): GateMode | "closed" => gateOf(state, readSelfTestRaw());
/** Are the facts the gate is judged on known yet? */
export const gateKnown = () => state.known;
/** Is the self-test running now? */
export const selfTestRunning = () => state.running;
/** Resolves once the facts the gate is judged on are known (the self-test itself may still be running). */
export const whenGateKnown = (): Promise<void> => (state.known ? Promise.resolve() : new Promise((res) => { const off = subscribe(() => { if (state.known) { off(); res(); } }); }));
/** Any change to the gate: the run's state or the stored pass. */
export function subscribeGate(cb: () => void): () => void { const a = subscribe(cb); const b = subscribeSelfTest(cb); return () => { a(); b(); }; }

/** The gate as it stands now, live: "closed" until the facts are known and a stored pass fits them (never wider than any session cap). */
export function useGate(): GateMode | "closed" {
  const raw = useSyncExternalStore(subscribeSelfTest, readSelfTestRaw, () => null);
  const run = useSelfTestRun();
  return gateOf(run, raw);
}

function warnProxyFailure(res: Pick<ProbeResult, "mode"> & { checks?: ProbeResult["checks"] }, proxyRes: ProbeResult | null) {
  if (!proxySelfTestFailed(res, proxyRes)) return;
  const ids = proxyFailedChecks(res, proxyRes).map((c) => c.id).join(", ");
  const open = gateNow() !== "closed";
  if (res.mode === "failed") {
    console.warn("sandbox proxy self-test failed (%s); applets are off because the main self-test did not pass", ids);
  } else if (open && state.saveFailed) {
    console.warn("sandbox proxy self-test failed (%s); falling back to the built-in frame (storage could not be updated)", ids);
  } else if (open) {
    console.warn("sandbox proxy self-test failed (%s); falling back to the built-in frame", ids);
  } else if (state.saveFailed) {
    console.warn("sandbox proxy self-test failed (%s); applets are off because the main self-test result could not be saved", ids);
  } else if (!currentUserAgent()) {
    console.warn("sandbox proxy self-test failed (%s); applets are off because the user agent is empty", ids);
  } else {
    console.warn("sandbox proxy self-test failed (%s); applets are off because no matching self-test result is stored", ids);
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
    const t = window.setTimeout(() => timeoutRef.current(), proxyTimeoutMs(ONE_BY_ONE));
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
  const only = proxyOnly();
  const origin = useSandboxOrigin();
  const steps = only ? TOGETHER : ONE_BY_ONE;
  const [step, setStep] = useState<number | null>(null);
  /** The stages of this step still to answer. */
  const left = useRef(0);
  const [proxyStage, setProxyStage] = useState<number | null>(null);
  const [runSeq, setRunSeq] = useState(0);
  const report = useRef<Record<string, unknown>>({});
  const proxyReport = useRef<Record<string, unknown>>({});
  const srcdocResult = useRef<ProbeResult | null>(null);
  const proxyResult = useRef<ProbeResult | null>(null);
  const srcdocDone = useRef(false);
  const proxyDone = useRef(false);
  const runId = useRef(0);
  const proxyOnlyMode = useRef<GateMode | null>(null);
  const offRef = useRef<(() => void) | null>(null);
  const proxyOffRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    let on = true;
    // Warm sandbox_origin in parallel without awaiting it, so a hanging discovery never delays the gate.
    const originReady = sandboxOrigin();
    void runtimeFacts().then(({ version, runtime }) => {
      if (!on) return;
      const stored = parseSelfTest(readSelfTestRaw());
      // nothing stored fits this build and webview: run by itself, once there is a vault an applet could open in (T-476
      // demo snag 9: not on the sign-in pages, where its refused probes were all the console said). Known and asked for
      // in one update (T-590: a screen between the two read "off until its self-test passes" for a frame)
      // `proxyOnly`: every window runs it, and at once: each frame waits for it, and Parts shows one before any vault
      if (only) { set({ version, runtime, known: true, requested: state.requested + 1, pending: true }); return; }
      const due = !!(version && runtime && gateMode(PLATFORM, version, stored, currentUserAgent(), undefined, runtime) === "closed");
      if (due && listVaults().length) { set({ version, runtime, known: true, requested: state.requested + 1, pending: true }); return; }
      set({ version, runtime, known: true });
      if (due) {
        const off = subscribeVaults(() => { if (on && listVaults().length) { off(); offRef.current = null; runSelfTest(); } });
        offRef.current = off;
        return;
      }
      // The proxy verdict lives in memory per window (never persisted). When a matching srcdoc pass is already stored
      // and a sandbox origin answers, probe only the proxy lane once at startup without closing the srcdoc gate.
      if (version && runtime && stored && gateMode(PLATFORM, version, stored, currentUserAgent(), undefined, runtime) !== "closed") {
        const startProxyOnly = () => {
          if (!on || runId.current !== 0) return;
          const latest = parseSelfTest(readSelfTestRaw());
          const latestMode = latest ? gateMode(PLATFORM, version, latest, currentUserAgent(), undefined, runtime) : "closed";
          if (latestMode === "closed") return;
          const id = ++runId.current;
          proxyReport.current = {};
          proxyResult.current = null;
          proxyDone.current = false;
          proxyOnlyMode.current = latestMode;
          setRunSeq(id);
          set({ proxyRunning: true, proxyLast: null, proxyCap: null, proxyBaseMode: latestMode });
          setProxyStage(0);
        };
        void originReady.then((origin) => {
          if (!on || !origin || runId.current !== 0) return;
          if (listVaults().length) { startProxyOnly(); return; }
          const off = subscribeVaults(() => { if (on && listVaults().length) { off(); proxyOffRef.current = null; startProxyOnly(); } });
          proxyOffRef.current = off;
        });
      }
    });
    return () => { on = false; offRef.current?.(); proxyOffRef.current?.(); };
  }, []);

  useEffect(() => {
    if (!run.requested) return;
    // asked for where the facts came back unknown (the shell didn't answer): it can't run, so nothing is pending
    if (!run.version || !run.runtime) { if (run.known && state.pending) set({ pending: false }); return; }
    proxyOffRef.current?.();
    proxyOffRef.current = null;
    const id = ++runId.current;
    report.current = {};
    proxyReport.current = {};
    srcdocResult.current = null;
    proxyResult.current = null;
    srcdocDone.current = false;
    proxyDone.current = false;
    proxyOnlyMode.current = null;
    setRunSeq(id);
    set({ running: true, proxyRunning: false, pending: false, timedOut: false, proxyLast: null, proxyCap: null, proxyBaseMode: null, saveFailed: false });
    left.current = steps[0].length;
    setStep(0);
    if (!only) setProxyStage(0);
  }, [run.requested, run.version, run.runtime, run.known, only, steps]);

  const finish = (id: number, r: Record<string, unknown> | null, timedOut = false, unanswered = false) => {
    if (runId.current !== id || srcdocDone.current) return;
    srcdocDone.current = true;
    const res = evaluateProbe(r);
    srcdocResult.current = res;
    setStep(null);
    // a navigation probe's refusal may still be on its way: its address is the self-test's for a moment more
    if (probeTail) clearTimeout(probeTail);
    probeTail = setTimeout(() => { probeTail = null; if (!state.running) setProbing(false); }, PROBE_TAIL_MS);
    if (only) {
      set({ running: false, last: res, timedOut, unanswered });
      if (unanswered) console.warn("sandbox proxy: %s didn't answer; frames are off", origin ?? "its origin");
      else if (res.mode === "failed") console.warn("sandbox proxy self-test failed (%s); frames are off", res.checks.filter((c) => !c.ok).map((c) => c.id).join(", "));
      return;
    }
    // The stored self-test tracks only the srcdoc gate (never the proxy verdict). Proxy-hosted applets follow this
    // window's in-memory proxy verdict and fall back to srcdoc if it fails or hasn't passed yet.
    let saveFailed = false;
    let gateCap: GateMode | "closed" | null = null;
    if (res.mode !== "failed" && state.version && state.runtime) {
      if (!storeSelfTest({ platform: PLATFORM, passedAt: new Date().toISOString(), appVersion: state.version, userAgent: currentUserAgent(), mode: res.mode, runtime: state.runtime })) {
        saveFailed = true;
        if (!clearSelfTest()) {
          // Storage could neither be updated nor cleared: only narrow the stored gate, never open it.
          const narrowed = capGate(state.gateCap ?? "sealed", res.mode);
          gateCap = narrowed === "sealed" ? null : narrowed;
        }
      }
    } else if (!clearSelfTest()) {
      gateCap = "closed";
    }
    const proxyRes = proxyResult.current;
    const proxyCap = (proxyRes && proxySelfTestFailed(res, proxyRes)) || state.proxyCap === "failed" ? "failed" : null;
    set({ running: false, proxyRunning: !proxyDone.current, last: res, proxyLast: proxyRes, timedOut, gateCap, proxyCap, saveFailed });
    if (proxyRes) warnProxyFailure(res, proxyRes);
  };
  const finishProxy = (id: number, r: Record<string, unknown>) => {
    if (runId.current !== id || proxyDone.current) return;
    proxyDone.current = true;
    const proxyRes = evaluateProbe(r);
    proxyResult.current = proxyRes;
    setProxyStage(null);
    const onlyMode = proxyOnlyMode.current;
    if (onlyMode) {
      proxyOnlyMode.current = null;
      const liveMode = gateNow();
      const main = { mode: liveMode === "closed" ? onlyMode : liveMode };
      const failed = proxySelfTestFailed(main, proxyRes);
      set({ proxyRunning: false, proxyLast: proxyRes, proxyCap: failed || state.proxyCap === "failed" ? "failed" : null, proxyBaseMode: main.mode });
      warnProxyFailure(main, proxyRes);
      return;
    }
    if (srcdocDone.current && srcdocResult.current) {
      const res = srcdocResult.current;
      const failed = proxySelfTestFailed(res, proxyRes);
      set({ proxyRunning: false, proxyLast: proxyRes, proxyCap: failed || state.proxyCap === "failed" ? "failed" : null });
      warnProxyFailure(res, proxyRes);
    }
  };
  const stopProxy = (id: number) => {
    if (runId.current !== id || proxyDone.current) return;
    proxyDone.current = true;
    const wasOnly = proxyOnlyMode.current !== null;
    proxyOnlyMode.current = null;
    setProxyStage(null);
    if (wasOnly || state.proxyRunning) set({ proxyRunning: false, ...(wasOnly ? { proxyBaseMode: null } : {}) });
  };
  const onStage = (id: number, i: number, s: (typeof STAGES)[number], o: ProbeOutcome) => {
    if (runId.current !== id || srcdocDone.current) return;
    if (s.nav) report.current[s.id] = navVerdict(o);
    else mergeFrameReport(report.current, o.report);
    if (--left.current > 0) return;
    if (i + 1 < steps.length) { left.current = steps[i + 1].length; setStep(i + 1); } else finish(id, report.current);
  };
  const onProxyStage = (id: number, i: number, o: ProbeOutcome) => {
    if (runId.current !== id || proxyDone.current) return;
    const s = STAGES[i];
    if (s.nav) proxyReport.current[s.id] = navVerdict(o);
    else mergeFrameReport(proxyReport.current, o.report);
    if (i + 1 < STAGES.length) setProxyStage(i + 1); else finishProxy(id, proxyReport.current);
  };
  // from the first navigation probe on, its refused address is the self-test's own (frame.tsx); the main stage navigates nowhere
  useEffect(() => { if (step !== null && steps[step][0].nav) { if (probeTail) { clearTimeout(probeTail); probeTail = null; } setProbing(true); } }, [step, steps]);
  useEffect(() => {
    if (step === null) return;
    const id = runId.current;
    const t = window.setTimeout(() => { if (runId.current === id) finish(id, report.current, true); }, only ? proxyTimeoutMs(steps) : TIMEOUT_MS);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runSeq, step === null]);

  // `proxyOnly` with no origin this page can use (the app's own, or a page that can't be named): nothing to run it in
  const nowhere = only && !origin;
  useEffect(() => { if (step !== null && nowhere) finish(runId.current, null, false, true); }, [step, nowhere]); // eslint-disable-line react-hooks/exhaustive-deps

  if (step === null && proxyStage === null) return null;
  return (
    <>
      {/* `onSilent`: the first step hearing nothing is the origin not answering; a later one, a check that failed */}
      {step !== null && !nowhere && (
        // `selftest`: one of the safety surfaces, drawn in the built-in look whatever the theme (styles.css, the shield)
        <div className="selftest selftest-frames" aria-hidden="true">
          {steps[step].map((s) => <ProbeFrame key={`srcdoc-${runSeq}-${s.id}`} html={s.html} nav={s.nav} router={STUB_ROUTER} via={only ? origin : null} onSilent={only && step === 0 ? () => finish(runSeq, null, false, true) : undefined} onDone={(o) => onStage(runSeq, step, s, o)} />)}
        </div>
      )}
      {proxyStage !== null && (
        <ProxyLane runSeq={runSeq} stage={proxyStage} onStage={(i, o) => onProxyStage(runSeq, i, o)} onTimeout={() => finishProxy(runSeq, proxyReport.current)} onUnavailable={() => stopProxy(runSeq)} />
      )}
    </>
  );
}
