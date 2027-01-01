// The sealed frame (copied from the Uni app's src/interface/frame.tsx). The app's faces go in with the look, as data:
// URLs (theme/fonts.ts: the frame's content policy allows fonts only so), and the theme event names the same stacks.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import vaultClientSource from "virtual:vault-client-kit";
import { modulePage, type CodeKind } from "./code";
import { kitFor } from "./kits/kitFor";
import { buildSrcdoc, NO_DEVICES } from "./srcdoc";
import { buildKitSource } from "./kits";
import { createSession, type Session } from "./session";
import { lookFontsNow, sheetCssNow, sheetFrameShown, subscribeTheme, tokensNow } from "../theme/store";
import { cssOf } from "../theme/theme";
import { frameHead } from "../kit/frameCss";
import type { Router } from "./router";
import type { Resolved } from "./needs";
import { judge, loadedAgain, probing } from "./violations";
import { isNavProbe } from "./selftest/probe";
import { parseFrameReport, REPORT_MESSAGE, type FrameReport } from "./report";
import { fromProxy, loadInProxy, markProxyAnswered, proxySrc, toProxy } from "./sandboxTransport";

/** Shown in place of a frame whose navigation the host CSP had to block. */
export const STOPPED_MESSAGE = "This applet tried to leave its sealed frame and was stopped.";
/** The frame's devices (none: srcdoc.ts says why). */
export { NO_DEVICES };
/** When the app couldn't tell which frame on a page tried (docs/design/EMBED.md). */
export const PAGE_STOPPED_MESSAGE = "Something on this page tried to leave its sealed frame, so the page was stopped.";
const KIT_SOURCE = buildKitSource({ vaultClientSource });

/** What runs in the frame for an applet's code: an HTML note as written; a TSX/JSX note as its transpiled module, with React. */
export const appletPage = (kind: CodeKind, content: string, js: string | null, name?: string): string => (kind === "html" ? content : modulePage(js ?? "", kitFor(content), [], name));

/** The sealed srcdoc for an applet: CSP first, WebRTC removed, the kits, the look as it is now and the kit's sheets (so
 *  plain HTML and the parts are drawn in it from the first paint; later changes come as theme events), then the applet.
 *  `sheet`: an applet's own screen also gets the person's stylesheet as it runs here now (theme/store.ts `sheetCssNow`;
 *  later changes as `sheet` events); a frame without it (an embed, the self-test's) gets no element for one at all. */
export const frameSrcDoc = (html: string, { page = true, sheet = false }: { page?: boolean; sheet?: boolean } = {}) =>
  buildSrcdoc(html, { kitSource: KIT_SOURCE, headExtra: frameHead(cssOf(tokensNow()), { page, ...(sheet ? { sheet: sheetCssNow() } : {}) }) });

/**
 * The sealed-frame host, shared by the real frame and the self-test's frame.
 * It owns the session (only messages from this iframe's own window are read),
 * the `ready`/`theme` events, and a host-side listener for `frame-src`
 * violations: the host CSP is what stops a navigation, and a violation is the
 * evidence that something tried one. The real frame stops on a violation.
 * With `via` the document goes through the sandbox proxy (sandboxTransport.ts): the frame's `src` is the proxy's page,
 * the document is posted to it once its page has loaded, the document's messages and loads come back wrapped, and a
 * violation is the one the proxy's page saw, so it is this frame's own.
 */
export function useSealedFrame(opts: { srcDoc: string; router: Router; grant: Resolved; ready?: unknown; stopOnViolation?: boolean; /** A `frame-src` refusal, and the address refused. */ onViolation?: (blocked: string) => void; onSession?: (s: Session | null) => void;
  /** What the frame said of its run (report.ts): it stopped, or it drew. Checked here; a frame without a listener's is dropped. */ onReport?: (r: FrameReport) => void;
  /** The look the frame gets (an embed's is narrower, embeds.ts `embedTokens`); the app's own by default. */ tokens?: () => Record<string, string>;
  /** The person's stylesheet goes to this frame (an applet's own screen, whose srcdoc was made with `sheet: true`). */ sheet?: boolean;
  /** The Look's own faces the srcdoc was made with (`frameSrcDoc`, made in the same moment; not an embed's, which
   *  carries none): when they change, the Look's own go to the frame as a `fonts` event. */ fonts?: string;
  /** Whether the frame is on screen (an applet's screen kept hidden isn't); on screen unless said. */ shown?: boolean;
  /** The sandbox proxy's origin (sandboxTransport.ts `useSandboxOrigin`), fixed for the frame's life: the document runs
   *  there. None: it is the frame's srcdoc. */ via?: string | null }) {
  const via = opts.via ?? null;
  const frame = useRef<HTMLIFrameElement>(null);
  const session = useRef<Session | null>(null);
  // the document that loaded: the srcdoc itself, or through the proxy the token it was sent with
  const loaded = useRef<string | null>(null);
  // through the proxy: its page has loaded on this iframe element, which load event it was, the last doc sent for that
  // load, the token of the document last sent to it, and whether it has answered (an iframe's own load says nothing: a
  // refused page fires it too)
  const proxyUp = useRef(false);
  const proxyEl = useRef<HTMLIFrameElement | null>(null);
  const proxyLoadSeq = useRef(0);
  const sentDoc = useRef<{ el: HTMLIFrameElement; loadSeq: number; doc: string } | null>(null);
  const lastSent = useRef<string | null>(null);
  const [answered, setAnswered] = useState(false);
  const sends = useRef(0);
  const srcDocRef = useRef(opts.srcDoc);
  srcDocRef.current = opts.srcDoc;
  const readyRef = useRef(opts.ready);
  readyRef.current = opts.ready;
  const onViolationRef = useRef(opts.onViolation);
  onViolationRef.current = opts.onViolation;
  const onSessionRef = useRef(opts.onSession);
  onSessionRef.current = opts.onSession;
  const onReportRef = useRef(opts.onReport);
  onReportRef.current = opts.onReport;
  // stopped because this frame tried to leave ("named"), or because something on the page did and no one frame could be
  // named ("unnamed")
  const [stopped, setStopped] = useState<false | "named" | "unnamed">(false);
  // which frame this is, for telling whose navigation a violation was (violations.ts)
  const id = useRef(`f${Math.random().toString(36).slice(2)}`);
  const tokensRef = useRef(opts.tokens ?? tokensNow);
  tokensRef.current = opts.tokens ?? tokensNow;
  // The frame gets its document only once the session is listening: a document that posts while parsing
  // (WebKit loads srcdoc synchronously on mount) would otherwise talk to nobody. `armedRef` tracks the committed
  // `armed` value in useLayoutEffect (not during render, so a yielded or suspended setArmed render cannot expose an
  // uncommitted armed value while the iframe still holds about:blank); `sessionDocRef` tracks the active session
  // effect for the proxy.
  const [armed, setArmed] = useState<string | null>(null);
  const armedRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    armedRef.current = armed;
    return () => { armedRef.current = null; };
  }, [armed]);
  const sessionDocRef = useRef<string | null>(null);
  const resetProxy = useCallback(() => {
    proxyUp.current = false;
    proxyEl.current = null;
    sentDoc.current = null;
    lastSent.current = null;
    loaded.current = null;
    setAnswered(false);
  }, []);
  const { srcDoc, router, grant, stopOnViolation } = opts;
  const sheetRef = useRef(!!opts.sheet);
  sheetRef.current = !!opts.sheet;
  // the Look's own faces the document was made with, and those sent to it since beyond them ("" while they are the
  // document's): a fresh document holds only its own
  const bakedRef = useRef(opts.fonts);
  bakedRef.current = opts.fonts;
  const sentRef = useRef({ doc: "", sent: "" });
  /** The Look's own faces, as a `fonts` event when they changed (`fresh`: to a document that just loaded). */
  const sendFonts = useCallback((s: Session | null, fresh: boolean) => {
    const baked = bakedRef.current, doc = srcDocRef.current;
    if (!s || baked === undefined) return;
    if (sentRef.current.doc !== doc) sentRef.current = { doc, sent: "" };
    const f = sentRef.current, now = lookFontsNow(), need = now === baked ? "" : now;
    if (fresh ? need !== "" : need !== f.sent) s.sendEvent("fonts", need);
    f.sent = need;
  }, []);
  // on screen with the stylesheet: a kept sheet's first session is marked while it shows (theme/store.ts)
  const sheetShown = !!opts.sheet && opts.shown !== false && !stopped;
  // before the frame is painted with it: a sheet that hangs its first layout is marked already
  useLayoutEffect(() => (sheetShown ? sheetFrameShown() : undefined), [sheetShown]);

  /** A document loaded (`key`: the srcdoc, or its token through the proxy): ready, or a second load (a navigation). */
  const docLoaded = useCallback((key: string) => {
    // a second load of the same document is a navigation (stopped by the host CSP): say which frame it was. (Through the
    // proxy the violation is this frame's own already, and naming it here could clear a srcdoc frame that navigated.)
    if (loaded.current === key) { if (!via) loadedAgain(id.current); return; }
    loaded.current = key;
    // the Look's own faces, if they changed since the document was made, before the look that names them
    sendFonts(session.current, true);
    session.current?.sendEvent("ready", { contract: 1, ...(readyRef.current as object), theme: tokensRef.current() });
    // the sheet as it is now (it may have changed since the srcdoc was made)
    if (sheetRef.current) session.current?.sendEvent("sheet", sheetCssNow());
  }, [sendFonts, via]);

  useEffect(() => {
    setStopped(false);
    // targetOrigin must be "*": a sandboxed srcdoc frame's origin is opaque (and so is the proxy's frame)
    const post = via ? (m: unknown) => toProxy(frame.current, m) : (m: unknown) => frame.current?.contentWindow?.postMessage(m, "*");
    const s = createSession({ post, router, grant });
    session.current = s;
    onSessionRef.current?.(s);
    // The frame can finish loading before this effect runs (WebKit does): tell a late session it is ready. Through the
    // proxy: the document it was last sent has loaded, and it is still this one (only the session is new).
    sessionDocRef.current = srcDoc;
    if (via ? loaded.current !== null && loaded.current === lastSent.current && sentDoc.current?.doc === srcDoc : loaded.current === srcDoc) { sendFonts(s, false); s.sendEvent("ready", { contract: 1, ...(readyRef.current as object), theme: tokensRef.current() }); if (sheetRef.current) s.sendEvent("sheet", sheetCssNow()); }
    // a frame-src violation: through the proxy, this frame's own (its proxy's page saw it); on the page, any frame's
    const violated = (own: boolean, blocked: string) => {
      onViolationRef.current?.(blocked);
      // the self-test's own navigation probe, refused as it should be, while the self-test runs: not this frame's doing,
      // so no frame is stopped for it (T-476 demo snag 12: Parachute's own applets no longer wait out the self-test's
      // seconds on a first start). The probe's own frame still hears it above: it is the probe's pass
      if (!own && probing() && isNavProbe(blocked)) return;
      if (!stopOnViolation) return;
      if (own) { s.close(); resetProxy(); setStopped("named"); return; }
      // stop this frame if it is the one that navigated, or if no one frame can be named
      void judge(id.current).then((w) => { if (w !== "other") { s.close(); setStopped(w === "mine" ? "named" : "unnamed"); } });
    };
    const onMessage = (e: MessageEvent) => {
      let data: unknown;
      if (via) {
        const note = fromProxy(e, frame.current);
        if (!note) return;
        // its page refusing something of its own is not the document taken; a navigation refused is
        if (note.px !== "violation" || note.directive.startsWith("frame-src")) { markProxyAnswered(); setAnswered(true); }
        // the document this frame sent last, loaded (a load of one sent before is stale)
        if (note.px === "load") { if (note.token !== null && note.token === lastSent.current && sessionDocRef.current === srcDocRef.current) docLoaded(note.token); return; }
        if (note.px === "violation") { if (note.directive.startsWith("frame-src")) violated(true, note.blockedURI); return; }
        data = note.data;
      } else {
        if (e.source === null || e.source !== frame.current?.contentWindow) return;
        data = e.data;
      }
      // the kit's report of the run (not a call: no id, no answer, and not counted as one)
      if (data && typeof data === "object" && (data as { type?: unknown }).type === REPORT_MESSAGE) { const r = parseFrameReport(data); if (r) onReportRef.current?.(r); return; }
      s.handle(data);
    };
    const onViolation = (e: SecurityPolicyViolationEvent) => {
      if (!(e.effectiveDirective || e.violatedDirective || "").startsWith("frame-src")) return;
      violated(false, e.blockedURI ?? "");
    };
    window.addEventListener("message", onMessage);
    // through the proxy the page's own violations are other frames' (this one's come from its proxy)
    if (!via) document.addEventListener("securitypolicyviolation", onViolation);
    setArmed(srcDoc);
    // the look changed (the person's theme record, or the device's light/dark): sent only when the tokens did
    let sent = JSON.stringify(tokensRef.current());
    // and the stylesheet, to a frame that takes one: sent only when it changed
    let sheetSent = sheetRef.current ? sheetCssNow() : "";
    const offTheme = subscribeTheme(() => {
      // the Look's own faces (another Look's, or its chunk just loaded), before the stacks that name them
      sendFonts(s, false);
      const t = tokensRef.current(), now = JSON.stringify(t);
      if (now !== sent) { sent = now; s.sendEvent("theme", t); }
      if (!sheetRef.current) return;
      const sheet = sheetCssNow();
      if (sheet !== sheetSent) { sheetSent = sheet; s.sendEvent("sheet", sheet); }
    });
    return () => { sessionDocRef.current = null; s.close(); window.removeEventListener("message", onMessage); document.removeEventListener("securitypolicyviolation", onViolation); offTheme(); session.current = null; onSessionRef.current?.(null); };
  }, [srcDoc, router, grant, stopOnViolation, via, docLoaded, resetProxy]);

  /** Through the proxy: the document as it is now, once its page has loaded and the session listens (sent at most once
   *  per iframe load and document; a fresh token each time a page loads again). */
  const sendDoc = useCallback(() => {
    const el = frame.current, doc = srcDocRef.current;
    if (!via || !proxyUp.current || sessionDocRef.current !== doc) return;
    if (!el || el !== proxyEl.current) { resetProxy(); return; }
    const prev = sentDoc.current;
    if (prev && prev.el === el && prev.loadSeq === proxyLoadSeq.current && prev.doc === doc) return;
    const token = `${id.current}.${++sends.current}`;
    lastSent.current = token;
    sentDoc.current = { el, loadSeq: proxyLoadSeq.current, doc };
    loadInProxy(el, doc, token);
  }, [via, resetProxy]);
  useEffect(() => { if (via && armed === srcDoc) sendDoc(); }, [via, armed, srcDoc, sendDoc]);

  const onLoad = useCallback(() => {
    // through the proxy this is its page (the document's own loads come as messages)
    if (via) {
      if (frame.current !== proxyEl.current) {
        loaded.current = null;
        lastSent.current = null;
        sentDoc.current = null;
        setAnswered(false);
        proxyEl.current = frame.current;
      }
      proxyUp.current = true;
      proxyLoadSeq.current++;
      sendDoc();
      return;
    }
    const doc = sessionDocRef.current;
    // Require doc === srcDocRef.current (set during render) so an in-place srcDoc change removing the srcdoc attribute
    // before passive effects flush cannot look like a load of the old doc; also allow a synchronous srcdoc load fired
    // during React's commit mutation phase before useLayoutEffect runs.
    if (!doc || doc !== srcDocRef.current || (armedRef.current !== doc && frame.current?.getAttribute("srcdoc") !== doc)) return;
    docLoaded(doc);
  }, [via, sendDoc, docLoaded]);
  /** The document's own message in this event (unwrapped through the proxy), or null when it isn't from this frame's document. */
  const fromFrame = useCallback((e: MessageEvent): { data: unknown } | null => {
    if (via) { const note = fromProxy(e, frame.current); return note?.px === "msg" ? { data: note.data } : null; }
    return e.source !== null && e.source === frame.current?.contentWindow ? { data: e.data } : null;
  }, [via]);
  return { frame, stopped, onLoad, fromFrame, srcDoc: !via && armed === srcDoc ? srcDoc : undefined, src: via ? proxySrc(via) : undefined,
    /** Through the proxy: it has answered (its page runs, and took a document). */ answered };
}

/**
* Applet HTML runs in `sandbox="allow-scripts"` (never allow-same-origin, so it
 * has an opaque origin, no storage, no Tauri) under a CSP that forbids all
 * network, inside a host whose own CSP allows only `frame-src about:` (in the
 * shell also the sandbox proxy's one origin, lib.rs `start_sandbox`). Its
 * only door is the contract session.
 */
export default function AppletFrame({ html, title, router, grant, ready, onSession, onElement, height, onReport, sheet = false, shown }: { html: string; title: string; router: Router; grant: Resolved; ready: unknown; /** The live session (null when it ends): the host's way to push events such as `open`. */ onSession?: (s: Session | null) => void;
  /** An applet's own screen (and Parts, which shows what an applet gets): it gets the person's stylesheet. An applet's
   *  section in Settings doesn't. */ sheet?: boolean;
  /** Whether its screen is on screen (an applet's screen kept hidden isn't); on screen unless said. */ shown?: boolean;
  /** What the frame said of its run (report.ts). */ onReport?: (r: FrameReport) => void;
  /** This frame's element, for the shell to tell a tap in it from a tap anywhere else. */ onElement?: (el: HTMLIFrameElement | null) => void;
  /** A page with embeds: the frame is as tall as its content, and the page scrolls as a whole. */ height?: number }) {
  // a page with embeds sits in the shell's own margins beside them: its frame is not a page of its own (no column)
  const sized = height !== undefined;
  // the Look's own faces are in the srcdoc as they are now (frameCss.ts fontsFor): the same moment's are what it was made with
  const { srcDoc, baked } = useMemo(() => ({ srcDoc: frameSrcDoc(html, { page: !sized, sheet }), baked: lookFontsNow() }), [html, sized, sheet]);
  const { frame, stopped, onLoad, srcDoc: liveDoc } = useSealedFrame({ srcDoc, router, grant, ready, stopOnViolation: true, onSession, onReport, sheet, shown, fonts: baked });
  const onElementRef = useRef(onElement);
  onElementRef.current = onElement;
  const ref = useCallback((el: HTMLIFrameElement | null) => { frame.current = el; onElementRef.current?.(el); }, [frame]);
  if (stopped) return <p className="applet-stopped error" role="alert">{stopped === "unnamed" ? PAGE_STOPPED_MESSAGE : STOPPED_MESSAGE}</p>;
  return <iframe ref={ref} className={height === undefined ? "applet-frame" : "applet-frame applet-frame-sized"} style={height === undefined ? undefined : { height }} title={title} sandbox="allow-scripts" allow={NO_DEVICES} referrerPolicy="no-referrer" srcDoc={liveDoc} onLoad={onLoad} />;
}
