import { useEffect, useMemo, useRef } from "react";
import { frameSrcDoc, useSealedFrame } from "../frame";
import { CSP_META, NO_DEVICES } from "../srcdoc";
import { hasProxyAnswered, PROXY_ANSWER_MS, proxyOnly, proxyUnreachable, WEB_PROXY_ANSWER_MS } from "../sandboxTransport";
import { isNavProbe } from "./probe";
import type { Router } from "../router";

/** What a probe stage observed. `report` is the in-frame probe's own result (the main probe only). */
export type ProbeOutcome = { report: unknown; violation: boolean };

// Test seam, compiled in only when the build sets VITE_APPLET_TESTHOOKS=1 (the Playwright build):
// lets a test strip the CSP meta to prove the self-test fails without it. Production builds fold this to false.
const TEST_HOOKS = import.meta.env.VITE_APPLET_TESTHOOKS === "1";
const withoutCsp = (doc: string) => doc.replace(CSP_META, "");
const NO_GRANT = {};
type ProbeProps = { html: string; router: Router; nav: boolean; via?: string | null; /** The proxy never took this document: called instead of `proxyUnreachable` (run.tsx, where the proxy is the only way). */ onSilent?: () => void; onDone: (o: ProbeOutcome) => void };

/** Total time the proxy gets on the main stage on its own clock (covers a late `px:load` plus every sequential check timeout in `PROBE_HTML`). */
const PROXY_MAIN_MAX_MS = 30_000;
/** Total time the proxy gets on a nav stage on its own clock past its answer's (a late `px:load`, then the 2 s nav wait). */
const PROXY_NAV_PAST_MS = 3_000;
const answerMs = () => (proxyOnly() ? WEB_PROXY_ANSWER_MS : PROXY_ANSWER_MS);

/**
 * The self-test's frame: the same sealed host and srcdoc builder as the real
 * frame, plus the probe's report channel. `nav` stages are judged only on what
 * the host observes: a `frame-src` violation of the host's own CSP, for the
 * probe's own address (the page refusing some other frame is no evidence).
 * Without `via`, it runs as srcdoc (the seal the gate opens on). With `via`, it
 * runs through the sandbox proxy (sandboxTransport.ts) on its own lane and clock
 * in `run.tsx`, so proxy discovery or slowness never delays or closes the gate.
 * A proxy that never answers holds no applet and marks itself unreachable; once
 * the proxy has answered an earlier stage, silence on a later stage or after
 * `px:load` is bounded and recorded as a proxy failure.
 */
export default function ProbeFrame({ html, router, nav, via = null, onSilent, onDone }: ProbeProps) {
  const srcDoc = useMemo(() => {
    const doc = frameSrcDoc(html);
    return TEST_HOOKS && (window as unknown as { __appletTest?: { stripCsp?: boolean } }).__appletTest?.stripCsp ? withoutCsp(doc) : doc;
  }, [html]);
  const violation = useRef(false);
  const done = useRef(false);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const silentRef = useRef(onSilent);
  silentRef.current = onSilent;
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
  }, [nav, fromFrame]);
  // A nav stage has nothing to report: a short wait after its document goes in (at once as srcdoc; through the proxy once
  // it has answered), then the host judges what it observed. Once an earlier stage has proven the proxy reachable,
  // silence here is a proxy failure rather than an unreachable proxy (falling back to srcdoc would hide a stalled escape).
  const docIn = !via || answered;
  useEffect(() => {
    if (docIn) return;
    const t = window.setTimeout(() => { if (silentRef.current) silentRef.current(); else if (hasProxyAnswered()) finish(null); else proxyUnreachable(); }, answerMs());
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docIn]);
  useEffect(() => {
    if (!nav || !docIn) return;
    const t = window.setTimeout(() => finish(null), 2000);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nav, docIn]);
  // Bound the whole stage through the proxy even after `px:load` cancels PROXY_ANSWER_MS.
  useEffect(() => {
    if (!via) return;
    const t = window.setTimeout(() => { if (hasProxyAnswered()) finish(null); else proxyUnreachable(); }, nav ? answerMs() + PROXY_NAV_PAST_MS : PROXY_MAIN_MAX_MS);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [via, nav]);

  return <iframe ref={frame} className="applet-frame" title="Applet self-test" sandbox="allow-scripts" allow={NO_DEVICES} referrerPolicy="no-referrer" src={src} srcDoc={liveDoc} onLoad={onLoad} />;
}
