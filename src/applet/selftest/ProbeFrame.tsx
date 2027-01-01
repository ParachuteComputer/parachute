import { useEffect, useMemo, useRef } from "react";
import { frameSrcDoc, useSealedFrame } from "../frame";
import { CSP_META, NO_DEVICES } from "../srcdoc";
import { hasProxyAnswered, proxyUnreachable, useSandboxOrigin } from "../sandboxTransport";
import { isNavProbe } from "./probe";
import type { Router } from "../router";

/** What a probe stage observed. `report` is the in-frame probe's own result (the main probe only).
 *  `proxy` is present when the sandbox proxy ran beside srcdoc. */
export type ProbeOutcome = { report: unknown; violation: boolean; proxy?: { report: unknown; violation: boolean } };

// Test seam, compiled in only when the build sets VITE_APPLET_TESTHOOKS=1 (the Playwright build):
// lets a test strip the CSP meta to prove the self-test fails without it. Production builds fold this to false.
const TEST_HOOKS = import.meta.env.VITE_APPLET_TESTHOOKS === "1";
const withoutCsp = (doc: string) => doc.replace(CSP_META, "");
const NO_GRANT = {};
type ProbeProps = { html: string; router: Router; nav: boolean; onDone: (o: ProbeOutcome) => void };

/** How long the proxy may take to answer a stage before it counts as not there. */
const PROXY_ANSWER_MS = 5000;
/** Total time the proxy gets on the main stage (whether it never posts `px:load` or goes silent after it). */
const PROXY_MAIN_MAX_MS = 10_000;
/** Total time the proxy gets on a nav stage: 10 s + 4 × 6 s = 34 s, under run.tsx's 40 s TIMEOUT_MS. */
const PROXY_NAV_MAX_MS = 6_000;

/**
 * The self-test's frame: the same sealed host and srcdoc builder as the real
 * frame, plus the probe's report channel. `nav` stages are judged only on what
 * the host observes: a `frame-src` violation of the host's own CSP, for the
 * probe's own address (the page refusing some other frame is no evidence).
 * The applets' own frames are srcdoc still, so the stage always runs as srcdoc: that is the seal the gate opens on. In the
 * shell it runs through the sandbox proxy (sandboxTransport.ts) beside it, where the host that observes is the proxy's
 * page, and its outcome is reported separately in `proxy`. A proxy that never answers holds no applet, so srcdoc alone
 * decides then; once the proxy has answered, silence on the main stage (after `px:load`) or on a later stage is bounded
 * and recorded as a proxy failure, without holding or closing the gate. When the last srcdoc host has moved
 * (docs/design/APPLET-ORIGIN.md PR 2), the srcdoc one goes.
 */
export default function ProbeFrame({ onDone, ...probe }: ProbeProps) {
  const via = useSandboxOrigin();
  const outcomes = useRef<{ srcdoc?: ProbeOutcome; proxy?: ProbeOutcome }>({});
  const done = useRef(false);
  const settle = () => {
    const { srcdoc, proxy } = outcomes.current;
    if (done.current || via === undefined || !srcdoc || (via && !proxy)) return;
    done.current = true;
    onDone(via && proxy ? { ...srcdoc, proxy } : srcdoc);
  };
  const settleRef = useRef(settle);
  settleRef.current = settle;
  // the proxy turned out not to be there after srcdoc was done
  useEffect(() => settleRef.current(), [via]);
  const from = (k: "srcdoc" | "proxy") => (o: ProbeOutcome) => { outcomes.current[k] = o; settleRef.current(); };
  if (via === undefined) return null;
  return <>
    <Probe {...probe} via={null} onDone={from("srcdoc")} />
    {via && <Probe {...probe} via={via} onDone={from("proxy")} />}
  </>;
}

function Probe({ html, router, nav, onDone, via }: ProbeProps & { via: string | null }) {
  const srcDoc = useMemo(() => {
    const doc = frameSrcDoc(html);
    return TEST_HOOKS && (window as unknown as { __appletTest?: { stripCsp?: boolean } }).__appletTest?.stripCsp ? withoutCsp(doc) : doc;
  }, [html]);
  const violation = useRef(false);
  const done = useRef(false);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const finish = (report: unknown) => { if (done.current) return; done.current = true; doneRef.current({ report, violation: violation.current }); };
  const { frame, onLoad, fromFrame, srcDoc: liveDoc, src, answered } = useSealedFrame({ srcDoc, router, grant: NO_GRANT, via, onViolation: (blocked) => { if (isNavProbe(blocked)) violation.current = true; } });

  useEffect(() => {
    if (nav) return;
    const onMessage = (e: MessageEvent) => {
      const d = fromFrame(e)?.data as { probe?: unknown; results?: unknown } | null | undefined;
      if (d && typeof d === "object" && d.probe === 1) finish(d.results);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nav]);
  // A nav stage has nothing to report: a short wait after its document goes in (at once as srcdoc; through the proxy once
  // it has answered), then the host judges what it observed. Once an earlier stage has proven the proxy reachable,
  // silence here is a proxy failure rather than an unreachable proxy (falling back to srcdoc would hide a stalled escape).
  const docIn = !via || answered;
  useEffect(() => {
    if (docIn) return;
    const t = window.setTimeout(() => { if (hasProxyAnswered()) finish(null); else proxyUnreachable(); }, PROXY_ANSWER_MS);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docIn]);
  useEffect(() => {
    if (!nav || !docIn) return;
    const t = window.setTimeout(() => finish(null), 2000);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nav, docIn]);
  // Bound the whole stage through the proxy even after `px:load` cancels PROXY_ANSWER_MS (a stalled main probe or a
  // slow proxy across all five stages must not exhaust run.tsx's 40 s TIMEOUT_MS and fail srcdoc).
  useEffect(() => {
    if (!via) return;
    const t = window.setTimeout(() => { if (hasProxyAnswered()) finish(null); else proxyUnreachable(); }, nav ? PROXY_NAV_MAX_MS : PROXY_MAIN_MAX_MS);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [via, nav]);

  return <iframe ref={frame} className="applet-frame" title="Applet self-test" sandbox="allow-scripts" allow={NO_DEVICES} referrerPolicy="no-referrer" src={src} srcDoc={liveDoc} onLoad={onLoad} />;
}
