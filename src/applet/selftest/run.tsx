// The self-test runs by itself once there is a vault, when no stored result fits this platform, app version, webview
// and runtime (a first launch, an update, a webview upgrade); not on the sign-in pages before one. It takes a few seconds in hidden frames. Settings shows the result and
// "Check again that applets are sealed". A pass (or a failure of only the WebRTC checks) is stored with its mode; any other result clears it, so
// applets are off and every note opens in the vault view.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createRouter } from "../router";
import { createThemeModule } from "../modules/theme";
import { capGate, clearProxyFailure, clearSelfTest, currentUserAgent, gateMode, mergeFullPass, mergeProxyUpdate, parseSelfTest, platformName, readSelfTest, readSelfTestRaw, setProxyRunFacts, storeSelfTest, subscribeProxyFailure, subscribeSelfTest, type GateMode, type SelfTestPass } from "./gate";
import { evaluateProbe, FRAME_CHECK_IDS, navProbeHtml, navVerdict, NAV_STAGES, PROBE_HTML, type ProbeResult } from "./probe";
import ProbeFrame, { type ProbeOutcome } from "./ProbeFrame";
import { sandboxOrigin, useSandboxOrigin } from "../sandboxTransport";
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
type RunState = { running: boolean; proxyRunning?: boolean; pending: boolean; last: ProbeResult | null; proxyLast?: ProbeResult | null; gateCap?: GateMode | "closed" | null; proxyCap?: "failed" | null; saveFailed?: boolean; timedOut: boolean; requested: number; version: string | null; runtime: string | null; known: boolean };
let state: RunState = { running: false, proxyRunning: false, pending: false, last: null, proxyLast: null, gateCap: null, proxyCap: null, saveFailed: false, timedOut: false, requested: 0, version: null, runtime: null, known: false };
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
const listeners = new Set<() => void>();
const syncProxyFacts = () => setProxyRunFacts({
  platform: PLATFORM,
  version: state.version,
  runtime: state.runtime,
  gateCap: state.gateCap ?? null,
  proxyCap: state.proxyCap ?? null,
  running: state.running,
  proxyRunning: !!state.proxyRunning,
  proxyMode: state.proxyLast?.mode ?? null,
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

/** The gate now, outside React: "closed" until the facts are known and a stored pass fits them (never wider than any session cap). */
export function gateNow(): GateMode | "closed" {
  if (!state.version || !state.runtime) return "closed";
  return capGate(gateMode(PLATFORM, state.version, parseSelfTest(readSelfTestRaw()), currentUserAgent(), undefined, state.runtime), state.gateCap);
}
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
  if (!run.version || !run.runtime) return "closed";
  return capGate(gateMode(PLATFORM, run.version, parseSelfTest(raw), currentUserAgent(), undefined, run.runtime), run.gateCap);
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
  const runId = useRef(0);
  const runStartedAt = useRef("");
  const priorRaw = useRef<string | null>(null);
  const srcdocPassedAt = useRef<string | null>(null);
  const proxyOnlyTarget = useRef<{ mode: GateMode; passedAt: string } | null>(null);
  const offRef = useRef<(() => void) | null>(null);
  const proxyOffRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    let on = true;
    const offFail = subscribeProxyFailure(() => { if (on) set({ proxyCap: "failed" }); });
    // Warm sandbox_origin in parallel without awaiting it, so a hanging discovery never delays the gate.
    const originReady = sandboxOrigin();
    void runtimeFacts().then(({ version, runtime }) => {
      if (!on) return;
      const stored = parseSelfTest(readSelfTestRaw());
      // nothing stored fits this build and webview: run by itself, once there is a vault an applet could open in (T-476
      // demo snag 9: not on the sign-in pages, where its refused probes were all the console said). Known and asked for
      // in one update (T-590: a screen between the two read "off until its self-test passes" for a frame)
      const due = !!(version && runtime && gateMode(PLATFORM, version, stored, currentUserAgent(), undefined, runtime) === "closed");
      if (due && listVaults().length) { set({ version, runtime, known: true, requested: state.requested + 1, pending: true }); return; }
      set({ version, runtime, known: true });
      if (due) {
        const off = subscribeVaults(() => { if (on && listVaults().length) { off(); offRef.current = null; runSelfTest(); } });
        offRef.current = off;
        return;
      }
      // A stored pass with no `proxy` field counts as not yet probed: when a sandbox origin answers, probe only the
      // proxy lane without closing the already-proven srcdoc gate (Claude N5).
      if (version && runtime && stored && stored.proxy === undefined) {
        const startProxyOnly = () => {
          if (!on || runId.current !== 0) return;
          const latest = parseSelfTest(readSelfTestRaw());
          if (!latest || latest.proxy !== undefined) return;
          if (gateMode(PLATFORM, version, latest, currentUserAgent(), undefined, runtime) === "closed") return;
          const id = ++runId.current;
          proxyReport.current = {};
          proxyResult.current = null;
          proxyDone.current = false;
          proxyOnlyTarget.current = { mode: latest.mode, passedAt: latest.passedAt };
          runStartedAt.current = new Date().toISOString();
          clearProxyFailure();
          setRunSeq(id);
          set({ proxyRunning: true, proxyLast: null, proxyCap: null });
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
    return () => { on = false; offFail(); offRef.current?.(); proxyOffRef.current?.(); };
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
    proxyOnlyTarget.current = null;
    srcdocPassedAt.current = null;
    runStartedAt.current = new Date().toISOString();
    priorRaw.current = readSelfTestRaw();
    clearProxyFailure();
    setRunSeq(id);
    set({ running: true, proxyRunning: false, pending: false, timedOut: false, proxyLast: null, proxyCap: null, saveFailed: false });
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
    // The gate for proxy-hosted applets follows the proxy result: a proxy failure does not turn applets off (srcdoc
    // still works under today's CSP); `proxy` is stored so AppletFrame and EmbedIframe fall back to srcdoc.
    let saveFailed = false;
    let gateCap: GateMode | "closed" | null = null;
    let proxyCap: "failed" | null = null;
    const proxyRes = proxyResult.current;
    let exposeProxyLast = proxyRes;
    if (res.mode !== "failed" && state.version && state.runtime) {
      const mainPassedAt = new Date().toISOString();
      const candidate: SelfTestPass = {
        platform: PLATFORM,
        passedAt: mainPassedAt,
        appVersion: state.version,
        userAgent: currentUserAgent(),
        mode: res.mode,
        runtime: state.runtime,
        ...(proxyRes ? { proxy: proxyRes.mode, ...(proxyRes.mode === "failed" ? { failedAt: mainPassedAt } : {}) } : {}),
      };
      const currentRaw = readSelfTestRaw();
      const current = parseSelfTest(currentRaw);
      const merged = mergeFullPass(current, candidate, { startedAt: runStartedAt.current, priorRaw: priorRaw.current, currentRaw });
      srcdocPassedAt.current = merged.passedAt;
      const keptNewerFailure = merged.proxy === "failed" && proxyRes?.mode !== "failed";
      const keptNewerPass = current !== null && merged === current;
      if (keptNewerFailure) {
        proxyCap = "failed";
        exposeProxyLast = null;
      } else if (keptNewerPass) {
        exposeProxyLast = null;
      }
      if (!keptNewerPass && !storeSelfTest(merged)) {
        saveFailed = true;
        if (!clearSelfTest()) {
          // Storage could neither be updated nor cleared: only narrow the stored gate, never open it.
          const narrowed = capGate(state.gateCap ?? "sealed", res.mode);
          gateCap = narrowed === "sealed" ? null : narrowed;
          proxyCap = proxyRes && !proxySelfTestFailed(res, proxyRes) && !keptNewerFailure ? null : "failed";
        }
      }
    } else if (!clearSelfTest()) {
      gateCap = "closed";
    }
    set({ running: false, last: res, proxyLast: exposeProxyLast, timedOut, gateCap, proxyCap, saveFailed });
    if (exposeProxyLast) warnProxyFailure(res, exposeProxyLast);
  };
  const finishProxy = (id: number, r: Record<string, unknown>) => {
    if (runId.current !== id || proxyDone.current) return;
    proxyDone.current = true;
    const proxyRes = evaluateProbe(r);
    proxyResult.current = proxyRes;
    setProxyStage(null);
    const onlyTarget = proxyOnlyTarget.current;
    if (onlyTarget) {
      proxyOnlyTarget.current = null;
      const failed = proxySelfTestFailed({ mode: onlyTarget.mode }, proxyRes);
      let proxyCap: "failed" | null = failed ? "failed" : null;
      let exposeProxyLast: ProbeResult | null = proxyRes;
      if (state.version && state.runtime) {
        const current = readSelfTest();
        if (current) {
          const merged = mergeProxyUpdate(current, {
            platform: PLATFORM,
            appVersion: state.version,
            userAgent: currentUserAgent(),
            runtime: state.runtime,
            mode: onlyTarget.mode,
            passedAt: onlyTarget.passedAt,
            proxy: proxyRes.mode,
            at: new Date().toISOString(),
          });
          if (merged) {
            if (storeSelfTest(merged)) proxyCap = null;
          } else {
            exposeProxyLast = null;
            proxyCap = current.proxy === "failed" ? "failed" : null;
          }
        }
      }
      set({ proxyRunning: false, proxyLast: exposeProxyLast, proxyCap });
      if (exposeProxyLast) warnProxyFailure({ mode: onlyTarget.mode }, exposeProxyLast);
      return;
    }
    if (srcdocDone.current && srcdocResult.current) {
      const res = srcdocResult.current;
      const failed = proxySelfTestFailed(res, proxyRes);
      let proxyCap: "failed" | null = failed ? "failed" : null;
      let exposeProxyLast: ProbeResult | null = proxyRes;
      if (res.mode !== "failed" && !state.saveFailed && state.version && state.runtime) {
        const current = readSelfTest();
        if (current) {
          const merged = mergeProxyUpdate(current, {
            platform: PLATFORM,
            appVersion: state.version,
            userAgent: currentUserAgent(),
            runtime: state.runtime,
            mode: res.mode,
            passedAt: srcdocPassedAt.current,
            proxy: proxyRes.mode,
            at: new Date().toISOString(),
          });
          if (merged) {
            if (storeSelfTest(merged)) proxyCap = null;
          } else {
            exposeProxyLast = null;
            proxyCap = current.proxy === "failed" ? "failed" : null;
          }
        }
      }
      set({ proxyRunning: false, proxyLast: exposeProxyLast, proxyCap });
      if (exposeProxyLast) warnProxyFailure(res, exposeProxyLast);
    }
  };
  const stopProxy = (id: number) => {
    if (runId.current !== id || proxyDone.current) return;
    proxyDone.current = true;
    const wasOnly = proxyOnlyTarget.current !== null;
    proxyOnlyTarget.current = null;
    setProxyStage(null);
    if (wasOnly) set({ proxyRunning: false });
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
