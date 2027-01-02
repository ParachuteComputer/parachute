// The sealed frame (copied from the Uni app's src/interface/frame.tsx). The app's faces go in with the look, as data:
// URLs (theme/fonts.ts: the frame's content policy allows fonts only so), and the theme event names the same stacks.
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type SyntheticEvent } from "react";
import { Link } from "react-router";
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
import { forgetStops, loadedAgain, probing, stopFrame, stopIfIts, stoppedAs, subscribeStops } from "./violations";
import { isNavProbe } from "./selftest/probe";
import { parseFrameReport, REPORT_MESSAGE, type FrameReport } from "./report";
import { fromProxy, loadInProxy, markProxyAnswered, PROXY_ANSWER_MS, proxyOnly, proxySrc, setProxyScheme, tellSmoke, toProxy, useSandboxOrigin, type ProxyScheme } from "./sandboxTransport";
import { type FrameOff, proxyAllowedNow, proxyOnlyNow, subscribeProxyRun } from "./selftest/gate";

export const schemeOf = (t: Record<string, string>): ProxyScheme | undefined => (t.scheme === "light" || t.scheme === "dark" ? t.scheme : undefined);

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

type ProxySessionState = { el: HTMLIFrameElement; src: string; token: string; doc: string | null; docToken: string | null; sent: boolean };

/** Shared sandbox-proxy transport state machine for `useSealedFrame` (`AppletFrame`, `EmbedIframe`, `ProbeFrame`),
 *  `FrameHost`, and `BarHost`. Owns session/token rotation, StrictMode/Suspense reconnect reloads, synchronous attempt
 *  tracking for `useProxyHandshakeTimeout`, `px:ack` recording, `fromProxy` verification, and `px:scheme` updates. */
export function useProxyTransport(opts: {
  via: string | null;
  srcDoc: string;
  stopped?: boolean;
  frame?: { current: HTMLIFrameElement | null };
  id: string;
  onReset?: () => void;
  onBeforeSend?: () => void;
}) {
  const { via, srcDoc, stopped = false, id } = opts;
  const ownFrame = useRef<HTMLIFrameElement>(null);
  const frame = opts.frame ?? ownFrame;
  const onResetRef = useRef(opts.onReset);
  useLayoutEffect(() => { onResetRef.current = opts.onReset; }, [opts.onReset]);
  const onBeforeSendRef = useRef(opts.onBeforeSend);
  useLayoutEffect(() => { onBeforeSendRef.current = opts.onBeforeSend; }, [opts.onBeforeSend]);
  // through the proxy: the single live session minted on each verified proxy load (null whenever reset or mismatched).
  // `docToken` is minted per sent document, drives the RPC session effect so token rotation tears down pending calls
  // even when srcDoc is unchanged, and `sent` marks whether `loadInProxy` has already been posted to this proxy load.
  const proxySession = useRef<ProxySessionState | null>(null);
  const [docToken, setDocToken] = useState<string | null>(null);
  const [proxyAttempt, setProxyAttempt] = useState(0);
  // Monotonically incremented synchronously on every attempt start and effect cleanup so timer callbacks and their
  // setTimeout(0) fallback checks never depend on React state or effect cleanup timing.
  const attemptRef = useRef(0);
  // Tracks whether the current proxy navigation has already fired its initial `load`: the first `load` keeps the
  // deadline armed when `src` was set, while any subsequent `load` starts a new session and re-arms the timer.
  const attemptLoadedRef = useRef(false);
  const startAttempt = useCallback((loaded: boolean) => {
    attemptLoadedRef.current = loaded;
    attemptRef.current += 1;
    setProxyAttempt((n) => n + 1);
  }, []);
  // Updated synchronously in the message listener and session lifecycle helpers so the handshake timeout never relies on React state or effect cleanup timing.
  const sessionTokenRef = useRef<string | null>(null);
  const ackedTokenRef = useRef<string | null>(null);
  const mounted = useRef(true);
  const sends = useRef(0);
  // The frame gets its document only once the session is listening: a document that posts while parsing
  // (WebKit loads srcdoc synchronously on mount) would otherwise talk to nobody. `sessionDocRef` tracks the active
  // session effect so the proxy does not send before its message listener is attached; `onLoad` reads the committed
  // DOM attributes directly instead of render- or effect-written refs.
  const [armed, setArmed] = useState<string | null>(null);
  const sessionDocRef = useRef<string | null>(null);
  const resetProxy = useCallback(() => {
    proxySession.current = null;
    attemptLoadedRef.current = false;
    sessionTokenRef.current = null;
    ackedTokenRef.current = null;
    setDocToken(null);
    onResetRef.current?.();
  }, []);
  const liveProxy = useCallback(() => {
    const s = proxySession.current;
    if (!mounted.current || !via || !s) return null;
    const expected = proxySrc(via);
    if (frame.current !== s.el || s.src !== expected || s.el.getAttribute("src") !== expected) {
      resetProxy();
      return null;
    }
    return s;
  }, [via, frame, resetProxy]);
  // Track mount state in a layout effect. Cleanup runs on Suspense hide, unmount, and StrictMode's simulated unmount:
  // end any proxy session immediately so nothing sent or received while hidden carries over, and on setup after a
  // cleanup always reload sandbox.html from scratch so the document restarts under a fresh token.
  const reconnectPending = useRef(false);
  const prevProxyInputs = useRef<{ via: string | null; srcDoc: string } | null>(null);
  useLayoutEffect(() => {
    const prev = prevProxyInputs.current;
    prevProxyInputs.current = { via, srcDoc };
    if (!prev) return;
    if (prev.via !== via) {
      reconnectPending.current = false;
      resetProxy();
      return;
    }
    if (via && prev.srcDoc !== srcDoc) {
      const s = proxySession.current;
      const expected = proxySrc(via);
      const matches = !!s && frame.current === s.el && s.src === expected && s.el.getAttribute("src") === expected;
      if (s?.sent) {
        // sandbox.js binds at most one document per proxy page load: reload it so a queued document-level
        // securitypolicyviolation from the previous document can never fire on the replacement's document.
        resetProxy();
        if (matches) {
          s.el.src = expected;
          startAttempt(false);
        }
      } else if (s && !matches) {
        resetProxy();
      } else {
        if (s) { s.doc = null; s.docToken = null; s.sent = false; }
        sessionTokenRef.current = null;
        ackedTokenRef.current = null;
        setDocToken(null);
        onResetRef.current?.();
      }
    }
  }, [via, srcDoc, frame, resetProxy, startAttempt]);
  useLayoutEffect(() => {
    mounted.current = true;
    if (reconnectPending.current) {
      reconnectPending.current = false;
      const v = prevProxyInputs.current?.via;
      if (v) {
        resetProxy();
        if (frame.current) {
          frame.current.src = proxySrc(v);
          startAttempt(false);
        }
      }
    }
    return () => {
      mounted.current = false;
      if (prevProxyInputs.current?.via) {
        reconnectPending.current = true;
        resetProxy();
      }
    };
  }, [frame, resetProxy, startAttempt]);
  useLayoutEffect(() => {
    if (via) attemptLoadedRef.current = false;
  }, [via, stopped]);
  const armSession = useCallback((doc: string | null) => {
    sessionDocRef.current = doc;
    setArmed(doc);
  }, []);
  const disarmSession = useCallback(() => {
    sessionDocRef.current = null;
  }, []);
  /** Through the proxy: mint a document token once the proxy page has loaded and the session effect is armed; the
   *  session effect posts `loadInProxy` once its message listener for that token is attached. */
  const sendDoc = useCallback((doc: string) => {
    const live = liveProxy();
    if (!live || sessionDocRef.current !== doc) return;
    if (live.doc === doc && live.docToken !== null) return;
    onBeforeSendRef.current?.();
    const nextToken = `${live.token}.${++sends.current}`;
    live.doc = doc;
    live.docToken = nextToken;
    live.sent = false;
    sessionTokenRef.current = nextToken;
    ackedTokenRef.current = null;
    setDocToken(nextToken);
  }, [liveProxy]);
  useEffect(() => { if (via && armed === srcDoc) sendDoc(srcDoc); }, [via, armed, srcDoc, sendDoc]);
  const onProxyLoad = useCallback((el: HTMLIFrameElement) => {
    if (!via || !mounted.current) return;
    const expected = proxySrc(via);
    if (el.getAttribute("src") !== expected) {
      resetProxy();
      return;
    }
    const isReload = attemptLoadedRef.current;
    // Bump attemptRef synchronously before closing the session or rotating the token in sendDoc.
    if (isReload) startAttempt(true);
    else attemptLoadedRef.current = true;
    proxySession.current = null;
    sessionTokenRef.current = null;
    ackedTokenRef.current = null;
    setDocToken(null);
    onResetRef.current?.();
    proxySession.current = { el, src: expected, token: `${id}.${++sends.current}`, doc: null, docToken: null, sent: false };
    sendDoc(srcDoc);
  }, [via, srcDoc, id, sendDoc, resetProxy, startAttempt]);
  const readMessage = useCallback((e: MessageEvent, activeToken: string | null): ReturnType<typeof fromProxy> => {
    const live = liveProxy();
    const note = live && live.doc === srcDoc && activeToken !== null && live.docToken === activeToken ? fromProxy(e, live.el, activeToken) : null;
    if (!note) return null;
    if (note.px === "ack") {
      markProxyAnswered();
      ackedTokenRef.current = note.token;
    } else if (note.px !== "violation" || note.directive.startsWith("frame-src")) {
      markProxyAnswered();
    }
    return note;
  }, [liveProxy, srcDoc]);
  const postTo = useCallback((activeToken: string | null, data: unknown) => {
    const live = liveProxy();
    if (live && live.doc === srcDoc && activeToken !== null && live.docToken === activeToken) toProxy(live.el, data);
  }, [liveProxy, srcDoc]);
  const deliverDoc = useCallback((activeToken: string | null, scheme?: ProxyScheme) => {
    const live = liveProxy();
    if (via && activeToken !== null && live && live.doc === srcDoc && live.docToken === activeToken && !live.sent) {
      live.sent = true;
      loadInProxy(live.el, srcDoc, activeToken, scheme);
    }
  }, [via, liveProxy, srcDoc]);
  const sendScheme = useCallback((scheme: ProxyScheme) => {
    const live = liveProxy();
    if (live) setProxyScheme(live.el, scheme);
  }, [liveProxy]);
  return {
    frame,
    src: via ? proxySrc(via) : undefined,
    armed,
    docToken,
    sessionTokenRef,
    ackedTokenRef,
    attemptRef,
    proxyAttempt,
    resetProxy,
    liveProxy,
    armSession,
    disarmSession,
    onProxyLoad,
    readMessage,
    postTo,
    deliverDoc,
    sendScheme,
  };
}

/** One opening of a screen that holds frames, as the start of their `stopKey`s (violations.ts `stops`): what was stopped in
 *  it is forgotten when the screen goes, or `of` (what it has open) changes. */
export function useOpening(of = ""): string {
  const at = useId();
  useEffect(() => () => forgetStops(at), [at, of]);
  return at;
}

/** Whether the frame of this `stopKey` was stopped for trying to leave, and how. */
export const useStopped = (stopKey: string) => useSyncExternalStore(subscribeStops, () => stoppedAs(stopKey));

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
   *  there. None: it is the frame's srcdoc. */ via?: string | null;
  /** Which frame this is to the screen that holds it (`useOpening`, and its code): its stop outlasts this mount, which ends
   *  when the self-test's gate closes. None: the stop is this mount's. */ stopKey?: string;
  /** The page this frame is on, its own or the one it is an embed of: held when it stops and no one frame could be named
   *  (violations.ts `holdPage`). */ page?: string }) {
  const via = opts.via ?? null;
  const frame = useRef<HTMLIFrameElement>(null);
  const session = useRef<Session | null>(null);
  // the document that loaded: the srcdoc itself, or through the proxy the token it was sent with
  const loaded = useRef<string | null>(null);
  const [answered, setAnswered] = useState(false);
  const readyRef = useRef(opts.ready);
  useLayoutEffect(() => { readyRef.current = opts.ready; }, [opts.ready]);
  const onViolationRef = useRef(opts.onViolation);
  useLayoutEffect(() => { onViolationRef.current = opts.onViolation; }, [opts.onViolation]);
  const onSessionRef = useRef(opts.onSession);
  useLayoutEffect(() => { onSessionRef.current = opts.onSession; }, [opts.onSession]);
  const onReportRef = useRef(opts.onReport);
  useLayoutEffect(() => { onReportRef.current = opts.onReport; }, [opts.onReport]);
  // stopped because this frame tried to leave ("named"), or because something on the page did and no one frame could be
  // named ("unnamed")
  const mount = useOpening();
  const stopKey = opts.stopKey ?? mount;
  const stopped = useStopped(stopKey);
  // which frame this is, for telling whose navigation a violation was (violations.ts)
  const id = useRef(`f${Math.random().toString(36).slice(2)}`);
  const tokensRef = useRef(opts.tokens ?? tokensNow);
  useLayoutEffect(() => { tokensRef.current = opts.tokens ?? tokensNow; }, [opts.tokens]);
  const { srcDoc, router, grant, stopOnViolation, page } = opts;
  const halted = !!stopped;
  const proxy = useProxyTransport({
    via,
    srcDoc,
    stopped: halted,
    frame,
    id: id.current,
    onReset: () => { loaded.current = null; session.current?.close(); setAnswered(false); },
    onBeforeSend: () => { session.current?.close(); },
  });
  const { docToken, resetProxy, liveProxy, armSession, disarmSession, onProxyLoad, readMessage, postTo, deliverDoc, sendScheme, armed, src, sessionTokenRef, ackedTokenRef, attemptRef, proxyAttempt } = proxy;
  const loadedEl = useRef<HTMLIFrameElement | null>(null);
  const sheetRef = useRef(!!opts.sheet);
  useLayoutEffect(() => { sheetRef.current = !!opts.sheet; }, [opts.sheet]);
  // the Look's own faces the document was made with, and those sent to it since beyond them ("" while they are the
  // document's): a fresh document holds only its own
  const bakedRef = useRef(opts.fonts);
  useLayoutEffect(() => { bakedRef.current = opts.fonts; }, [opts.fonts]);
  const sentRef = useRef({ doc: "", sent: "" });
  /** The Look's own faces, as a `fonts` event when they changed (`fresh`: to a document that just loaded). */
  const sendFonts = useCallback((s: Session | null, fresh: boolean, doc: string) => {
    const baked = bakedRef.current;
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
    sendFonts(session.current, true, srcDoc);
    session.current?.sendEvent("ready", { contract: 1, ...(readyRef.current as object), theme: tokensRef.current() });
    // the sheet as it is now (it may have changed since the srcdoc was made)
    if (sheetRef.current) session.current?.sendEvent("sheet", sheetCssNow());
  }, [sendFonts, via, srcDoc]);

  // not for `stopOnViolation`: a host's transport comes and goes with the self-test's verdict, and a stop outlasts that
  // (a `stopKey` says itself which frame it is: what its session is made of may change with no one opening it again)
  const ran = useRef({ srcDoc, router, grant });
  useEffect(() => {
    const was = ran.current;
    if (was.srcDoc === srcDoc && was.router === router && was.grant === grant) return;
    ran.current = { srcDoc, router, grant };
    forgetStops(mount);
  }, [srcDoc, router, grant, mount]);

  useEffect(() => {
    // stopped: no frame is drawn, so it has no session (nor what a host makes for one: an applet's servers, its sign-ins)
    // and judges no later refusal. Started again, it is a fresh frame, given its document once its session listens
    if (halted) { loaded.current = null; armSession(null); return; }
    const activeToken = via ? docToken : null;
    // targetOrigin must be "*": a sandboxed srcdoc frame's origin is opaque (and so is the proxy's frame)
    const post = via
      ? (m: unknown) => postTo(activeToken, m)
      : (m: unknown) => frame.current?.contentWindow?.postMessage(m, "*");
    const s = via && activeToken === null ? null : createSession({ post, router, grant });
    session.current = s;
    onSessionRef.current?.(s);
    // The frame can finish loading before this effect runs (WebKit does): tell a late session it is ready. Through the
    // proxy: the document it was last sent has loaded, and it is still this one (only the session is new).
    armSession(srcDoc);
    const liveAtMount = via ? liveProxy() : null;
    if (s && (via ? liveAtMount !== null && activeToken !== null && loaded.current === activeToken && liveAtMount.doc === srcDoc && liveAtMount.docToken === activeToken : loaded.current === srcDoc)) { sendFonts(s, false, srcDoc); s.sendEvent("ready", { contract: 1, ...(readyRef.current as object), theme: tokensRef.current() }); if (sheetRef.current) s.sendEvent("sheet", sheetCssNow()); }
    // a frame-src violation: through the proxy, this frame's own (its proxy's page saw it); on the page, any frame's
    const violated = (own: boolean, blocked: string) => {
      onViolationRef.current?.(blocked);
      // the self-test's own navigation probe, refused as it should be, while the self-test runs: not this frame's doing,
      // so no frame is stopped for it (T-476 demo snag 12: Parachute's own applets no longer wait out the self-test's
      // seconds on a first start). The probe's own frame still hears it above: it is the probe's pass
      if (!own && probing() && isNavProbe(blocked)) return;
      if (!stopOnViolation) return;
      if (own) { s?.close(); resetProxy(); stopFrame(stopKey, "named"); return; }
      // stop this frame if it is the one that navigated, or if no one frame can be named
      void stopIfIts(stopKey, id.current, page).then((its) => { if (its) s?.close(); });
    };
    const onMessage = (e: MessageEvent) => {
      if (!s) return;
      let data: unknown;
      if (via) {
        const note = readMessage(e, activeToken);
        if (!note) return;
        // its page refusing something of its own is not the document taken; a navigation refused is
        if (note.px === "ack") { tellSmoke(frame.current, "ack"); return; }
        if (note.px === "load") {
          setAnswered(true);
          docLoaded(note.token);
          return;
        }
        if (note.px === "violation") {
          if (note.directive.startsWith("frame-src")) {
            setAnswered(true);
            tellSmoke(frame.current, "refused");
            violated(true, note.blockedURI);
          }
          return;
        }
        setAnswered(true);
        data = note.data;
      } else {
        if (e.source === null || e.source !== frame.current?.contentWindow) return;
        data = e.data;
      }
      // the kit's report of the run (not a call: no id, no answer, and not counted as one)
      if (data && typeof data === "object" && (data as { type?: unknown }).type === REPORT_MESSAGE) { const r = parseFrameReport(data); if (r) { tellSmoke(frame.current, r); onReportRef.current?.(r); } return; }
      s.handle(data);
    };
    const onViolation = (e: SecurityPolicyViolationEvent) => {
      if (!(e.effectiveDirective || e.violatedDirective || "").startsWith("frame-src")) return;
      violated(false, e.blockedURI ?? "");
    };
    window.addEventListener("message", onMessage);
    // through the proxy the page's own violations are other frames' (this one's come from its proxy)
    if (!via) document.addEventListener("securitypolicyviolation", onViolation);
    // Deliver the document only once the RPC session and message listener for activeToken are attached.
    let schemeSent = schemeOf(tokensRef.current());
    if (via) deliverDoc(activeToken, schemeSent);
    // the look changed (the person's theme record, or the device's light/dark): sent only when the tokens did
    let sent = JSON.stringify(tokensRef.current());
    // and the stylesheet, to a frame that takes one: sent only when it changed
    let sheetSent = sheetRef.current ? sheetCssNow() : "";
    const offTheme = subscribeTheme(() => {
      if (!s) return;
      // the Look's own faces (another Look's, or its chunk just loaded), before the stacks that name them
      sendFonts(s, false, srcDoc);
      const t = tokensRef.current(), now = JSON.stringify(t);
      const scheme = schemeOf(t);
      if (via && scheme && scheme !== schemeSent) {
        schemeSent = scheme;
        sendScheme(scheme);
      }
      if (now !== sent) { sent = now; s.sendEvent("theme", t); }
      if (!sheetRef.current) return;
      const sheet = sheetCssNow();
      if (sheet !== sheetSent) { sheetSent = sheet; s.sendEvent("sheet", sheet); }
    });
    return () => { disarmSession(); s?.close(); window.removeEventListener("message", onMessage); document.removeEventListener("securitypolicyviolation", onViolation); offTheme(); session.current = null; onSessionRef.current?.(null); };
  }, [srcDoc, router, grant, stopOnViolation, stopKey, page, halted, via, docToken, docLoaded, resetProxy, liveProxy, armSession, disarmSession, readMessage, postTo, deliverDoc, sendScheme]);

  const onLoad = useCallback((e: SyntheticEvent<HTMLIFrameElement>) => {
    const el = e.currentTarget;
    // through the proxy this is its page (the document's own loads come as messages)
    if (via) { onProxyLoad(el); return; }
    if (el.getAttribute("srcdoc") !== srcDoc) return;
    // a frame drawn afresh for the same document (after a stop) hadn't loaded before: this isn't a navigation
    if (loadedEl.current !== el) { loadedEl.current = el; loaded.current = null; }
    docLoaded(srcDoc);
  }, [via, srcDoc, onProxyLoad, docLoaded]);
  /** The document's own message in this event (unwrapped through the proxy), or null when it isn't from this frame's document. */
  const fromFrame = useCallback((e: MessageEvent): { data: unknown } | null => {
    if (via) {
      const live = liveProxy();
      if (!live || live.doc !== srcDoc || docToken === null || live.docToken !== docToken) return null;
      const note = fromProxy(e, live.el, docToken);
      return note?.px === "msg" ? { data: note.data } : null;
    }
    return e.source !== null && e.source === frame.current?.contentWindow ? { data: e.data } : null;
  }, [via, srcDoc, docToken, liveProxy]);
  return { frame, stopped, onLoad, fromFrame, srcDoc: !via && armed === srcDoc ? srcDoc : undefined, src,
    /** Through the proxy: it has answered (its page runs, and took a document). */ answered,
    /** Through the proxy: live session token ref updated synchronously with rotation/reset. */ sessionTokenRef,
    /** Through the proxy: latest token acknowledged by sandbox.js via `px:ack` (updated synchronously before applet code runs). */ ackedTokenRef,
    /** Through the proxy: attempt counter ref advanced synchronously by `startAttempt` and timer cleanup. */ attemptRef,
    /** Through the proxy: increments when a replacement document triggers a fresh proxy navigation or a subsequent proxy load starts a new session. */ proxyAttempt };
}

/** Pick the sandbox proxy transport once per host mount (`AppletFrame`, `EmbedIframe`, `FrameHost`, `BarHost`). Returns
 *  `undefined` briefly only when `proxyAllowedNow()` is true while `sandbox_origin` is still resolving; once latched to
 *  an origin or `null`, later verdict changes never reload a running host or clear `stopped`. Only `fallback()`
 *  (handshake timeout) switches a latched proxy mount to `srcdoc`. On a web build told of a sandbox origin (`proxyOnly`)
 *  `via` is never null: it is undefined, with `off` saying why, until this window's self-test through the proxy has passed,
 *  again if a later run doesn't pass, and on that mount alone when the proxy doesn't take its document in time. */
export function useHostProxyOrigin(): { via: string | null | undefined; off: FrameOff | null; /** `off` for this mount alone: try it again. */ retry: (() => void) | null; fallback: () => void } {
  const origin = useSandboxOrigin();
  const only = proxyOnly();
  const may = useSyncExternalStore(subscribeProxyRun, proxyOnlyNow, proxyOnlyNow);
  const [silent, setSilent] = useState(false);
  const [via, setVia] = useState<string | null | undefined>(() => {
    if (only) return (may === "open" && origin) || undefined;
    if (!proxyAllowedNow()) return null;
    if (origin === undefined) return undefined;
    return origin || null;
  });
  useEffect(() => {
    if (only && via && (may === "failed" || may === "unanswered")) { setVia(undefined); return; }
    if (via !== undefined) return;
    if (only) {
      if (may === "waiting") setSilent(false);
      else if (may === "open" && origin && !silent) setVia(origin);
      return;
    }
    if (origin !== undefined) {
      setVia(proxyAllowedNow() && origin ? origin : null);
      return;
    }
    const t = window.setTimeout(() => setVia((cur) => (cur === undefined ? null : cur)), PROXY_ANSWER_MS);
    return () => window.clearTimeout(t);
  }, [via, origin, only, may, silent]);
  const fallback = useCallback(() => {
    if (only) setSilent(true);
    setVia((cur) => (cur ? (only ? undefined : null) : cur));
  }, [only]);
  const retry = useCallback(() => setSilent(false), []);
  return { via, off: !only || via ? null : silent ? "unanswered" : may === "open" ? "waiting" : may, retry: silent && may === "open" ? retry : null, fallback };
}

/** In place of a frame that may not start (`useHostProxyOrigin`'s `off`): still checking, or off and why. `retry`: only this
 *  one is off, so it is tried again here; else Settings checks them all again. */
export function FrameOffNote({ off, retry }: { off: FrameOff; retry: (() => void) | null }) {
  if (off === "waiting") return <div className="card selftest frame-off" role="status"><p>Checking that applets are sealed on this device…</p></div>;
  return <div className="card selftest frame-off" role="alert"><p>This is off on this device: {off === "unanswered" ? "the address it runs on didn't answer" : "the self-test didn't pass"}.</p><p className="selftest-actions">{retry ? <button type="button" className="quiet-button" onClick={retry}>Try again</button> : <Link to="/settings/applets">Applets settings</Link>}</p></div>;
}

/** How long a real host (`AppletFrame`, `EmbedIframe`) waits after setting the proxy `src` for `sandbox.js`'s `px:ack`
 *  before switching just that mount to `srcdoc`. */
export const HOST_PROXY_TIMEOUT_MS = 8_000;

/** Local per-mount handshake timeout for `AppletFrame` and `EmbedIframe`: armed once per mount attempt when the proxy
 *  `src` is set (never waiting for `load` or a session token, so a stalled navigation is covered too), and re-armed
 *  when a replacement document triggers a proxy reload or a subsequent proxy `load` starts a new session (`reloadKey`;
 *  the first `load` of a navigation keeps the initial deadline). Measures only `sandbox.js`'s `px:ack` for
 *  the active session token. `attemptRef` is advanced synchronously by `startAttempt()` before `sendDoc` rotates the
 *  token (and on cleanup for Suspense hide, unmount, stop, or reload), so React state only schedules re-render and
 *  never decides staleness for either timer callback. Yields with a plain `setTimeout(0)` before judging so an
 *  already-queued `px:ack` can run first. On timeout, switches only this mount to `srcdoc` (`proxyOnly`: off); it never calls
 *  `proxyUnreachable()` or sets a window-wide proxy verdict. */
export function useProxyHandshakeTimeout(
  via: string | null | undefined,
  sessionTokenRef: { readonly current: string | null },
  ackedTokenRef: { readonly current: string | null },
  stopped: false | "named" | "unnamed",
  fallback: () => void,
  reloadKey: number,
  attemptRef: { current: number },
) {
  const fallbackRef = useRef(fallback);
  useLayoutEffect(() => { fallbackRef.current = fallback; }, [fallback]);
  useLayoutEffect(() => {
    if (!via || stopped) return;
    const attempt = ++attemptRef.current;
    let yieldTimer: number | null = null;
    const isPending = () => {
      if (attemptRef.current !== attempt) return false;
      const token = sessionTokenRef.current;
      return token === null || ackedTokenRef.current !== token;
    };
    const t = window.setTimeout(() => {
      if (!isPending()) return;
      yieldTimer = window.setTimeout(() => {
        yieldTimer = null;
        if (!isPending()) return;
        fallbackRef.current();
      }, 0);
    }, HOST_PROXY_TIMEOUT_MS);
    return () => {
      if (attemptRef.current === attempt) attemptRef.current += 1;
      window.clearTimeout(t);
      if (yieldTimer !== null) {
        window.clearTimeout(yieldTimer);
        yieldTimer = null;
      }
    };
  }, [via, stopped, reloadKey, sessionTokenRef, ackedTokenRef, attemptRef]);
}

/**
 * Applet HTML runs in `sandbox="allow-scripts"` (never allow-same-origin, so it
 * has an opaque origin, no storage, no Tauri) under a CSP that forbids all
 * network, inside a host whose own CSP allows only `frame-src about:` (and the
 * sandbox proxy's one origin where there is one: lib.rs `start_sandbox`,
 * hostedPolicy.ts `framing`). With such an origin, once this window's in-memory
 * proxy self-test passed, it runs through the sandbox proxy (`useHostProxyOrigin`); otherwise
 * as srcdoc, or on a web build told of the origin, not at all. Its only door is the contract session.
 */
export default function AppletFrame({ html, title, router, grant, ready, onSession, onElement, height, onReport, sheet = false, shown, stopKey, page }: { html: string; title: string; router: Router; grant: Resolved; ready: unknown; /** The live session (null when it ends): the host's way to push events such as `open`. */ onSession?: (s: Session | null) => void;
  /** An applet's own screen (and Parts, which shows what an applet gets): it gets the person's stylesheet. An applet's
   *  section in Settings doesn't. */ sheet?: boolean;
  /** Whether its screen is on screen (an applet's screen kept hidden isn't); on screen unless said. */ shown?: boolean;
  /** As `useSealedFrame`'s: for a screen that draws this only while the gate is open. */ stopKey?: string;
  /** As `useSealedFrame`'s: for a page that holds embeds. */ page?: string;
  /** What the frame said of its run (report.ts). */ onReport?: (r: FrameReport) => void;
  /** This frame's element, for the shell to tell a tap in it from a tap anywhere else. */ onElement?: (el: HTMLIFrameElement | null) => void;
  /** A page with embeds: the frame is as tall as its content, and the page scrolls as a whole. */ height?: number }) {
  // a page with embeds sits in the shell's own margins beside them: its frame is not a page of its own (no column)
  const sized = height !== undefined;
  const { via, off, retry, fallback } = useHostProxyOrigin();
  // the Look's own faces are in the srcdoc as they are now (frameCss.ts fontsFor): the same moment's are what it was made with
  const { srcDoc, baked } = useMemo(() => ({ srcDoc: frameSrcDoc(html, { page: !sized, sheet }), baked: lookFontsNow() }), [html, sized, sheet]);
  const { frame, stopped, onLoad, srcDoc: liveDoc, src, sessionTokenRef, ackedTokenRef, attemptRef, proxyAttempt } = useSealedFrame({ srcDoc, router, grant, ready, stopOnViolation: via !== undefined, onSession, onReport, sheet, shown: via === undefined ? false : shown, fonts: baked, via: via ?? null, stopKey, page });
  useProxyHandshakeTimeout(via, sessionTokenRef, ackedTokenRef, stopped, fallback, proxyAttempt, attemptRef);
  const onElementRef = useRef(onElement);
  onElementRef.current = onElement;
  const ref = useCallback((el: HTMLIFrameElement | null) => { frame.current = el; onElementRef.current?.(el); }, [frame]);
  if (stopped) return <p className="applet-stopped error" role="alert">{stopped === "unnamed" ? PAGE_STOPPED_MESSAGE : STOPPED_MESSAGE}</p>;
  if (via === undefined) return off && <FrameOffNote off={off} retry={retry} />;
  return <iframe key={via ?? "srcdoc"} ref={ref} className={height === undefined ? "applet-frame" : "applet-frame applet-frame-sized"} style={height === undefined ? undefined : { height }} title={title} sandbox="allow-scripts" allow={NO_DEVICES} referrerPolicy="no-referrer" src={src} srcDoc={liveDoc} onLoad={onLoad} />;
}
