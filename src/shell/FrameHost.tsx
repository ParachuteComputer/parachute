// The frame, as the shell holds it: one sealed iframe (frameDoc.ts), made the first time one of the frame's addresses
// shows and kept running, hidden, behind a shell screen (an applet, Settings, signing in), so coming back to it is at
// once (FrameArea.tsx). Only messages from its own window are read. The shell sends it each address it should show
// while it is shown (never a shell screen's), tells it when it is shown again or hidden, and when vaults, applets or the
// person's choices change. Run as its card's preview (`preview`), it moves nothing (frameBridge.ts).
// BarHost, below: a frame's `Bar` in the bar's slot (BottomBar.tsx), a second sealed iframe of the same code.
import { type SyntheticEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { FrameOffNote, NO_DEVICES, schemeOf, useHostProxyOrigin, useProxyHandshakeTimeout, useProxyTransport } from "../applet/frame";
import { NAME_WAIT_MS } from "../applet/violations";
import type { ProxyScheme } from "../applet/sandboxTransport";
import { useLocation, useNavigate } from "react-router";
import frameKit from "virtual:frame-kit";
import { createFrameHost, type FrameHostApi } from "./frameBridge";
import { decidedFor, shellDeps } from "./frameDeps";
import { frameDocument, type FrameModule } from "./frameDoc";
import { frameHidden, frameShown } from "./frameSource";
import type { BarState } from "../bridge/protocol";
import { subscribeVaults } from "../vault/store";
import { subscribeDefaults } from "../open/defaults";
import { subscribeApplets } from "../applet/useApplets";
import { subscribeGate } from "../applet/selftest/run";
import { openBundleNow, subscribeSettings } from "./homeSettings";
import { subscribeNewPlaces } from "./newApplets";
import { subscribeNewVaults } from "../vault/newVaults";
import { homeNow } from "./frameDeps";
import { lookFontsNow, sheetCssNow, sheetFrameShown, subscribeTheme, tokensNow } from "../theme/store";
import { cssOf } from "../theme/theme";
import { FONTS_CSS } from "../theme/fonts";
import { onFresh } from "../vault/readCache";

/** How long a frame from a vault has to say it is listening before the built-in one takes its place; and how long a
 *  frame's `Bar` may go without a beat (frameDoc.ts BAR_BEAT_MS) before the app's own bar takes its place. */
export const WATCHDOG_MS = 10_000;
/** Shown in place of a frame whose navigation the sandbox proxy had to block. */
export const FRAME_STOPPED_MESSAGE = "This frame tried to leave its sealed frame and was stopped.";

/** What a frame was last sent of the look. `baked`: the Look's own faces its document was made with; `fonts`: those it
 *  was sent since, beyond them ("" while they are the baked ones). */
type Was = { theme: string; sheet: string; fonts: string; baked: string };
const newWas = (): Was => ({ theme: "", sheet: "", fonts: "", baked: "" });
/** The look for a frame's document: the carried faces, the Look's own as they are now (`baked`), the tokens. */
function lookHead(): { head: string; baked: string } {
  const baked = lookFontsNow();
  return { head: FONTS_CSS + baked + cssOf(tokensNow()), baked };
}
/** The document a frame runs, and what it was made with, kept once it is the one mounted (not while rendering). */
function useLookDoc(make: (head: string) => string, js: string, was: Was): string {
  const made = useMemo(() => { const l = lookHead(); return { doc: make(l.head), baked: l.baked }; }, [js]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { was.baked = made.baked; was.fonts = ""; }, [made, was]);
  return made.doc;
}
/** The Look's own faces, as a `fonts` event when they changed: "" while they are those of the frame's document. */
function sendFonts(host: FrameHostApi, was: Was, always = false) {
  const now = lookFontsNow(), need = now === was.baked ? "" : now;
  if (always ? need !== "" : need !== was.fonts) host.event("fonts", need);
  was.fonts = need;
}
/** The look as it is now, to a frame that just said it listens (a change while it loaded was sent before it listened).
 *  A hello is a fresh document (a reload too), holding only its baked faces. */
function sendLook(host: FrameHostApi, was: Was) {
  // the faces before the stacks that name them, so nothing is drawn in the next font between the two
  sendFonts(host, was, true);
  const t = tokensNow();
  was.theme = JSON.stringify(t); host.event("theme", t);
  was.sheet = sheetCssNow(); host.event("sheet", was.sheet);
}
/** Follow the look: each change of the tokens is a `theme` event, of the stylesheet a `sheet` event, of the Look's own
 *  faces (another Look, or its chunk just loaded) a `fonts` event, and (through the proxy) of the active scheme a
 *  `px:scheme` message so transparent surfaces stay transparent. */
function followLook(host: FrameHostApi, was: Was, onScheme?: (scheme: ProxyScheme) => void, initialScheme?: ProxyScheme): () => void {
  const initial = tokensNow();
  was.theme = JSON.stringify(initial);
  was.sheet = sheetCssNow();
  let schemeSent = initialScheme ?? schemeOf(initial);
  return subscribeTheme(() => {
    // the faces before the stacks that name them
    sendFonts(host, was);
    const t = tokensNow(), now = JSON.stringify(t);
    const scheme = schemeOf(t);
    if (onScheme && scheme && scheme !== schemeSent) { schemeSent = scheme; onScheme(scheme); }
    if (now !== was.theme) { was.theme = now; host.event("theme", t); }
    // the stylesheet: kept, turned off, previewed, or gone with Daylight or "Built-in look here"
    const sheet = sheetCssNow();
    if (sheet !== was.sheet) { was.sheet = sheet; host.event("sheet", sheet); }
  });
}

export default function FrameHost({ js, imports = [], from, onFailed, shown: visible, preview = false }: { js: string; imports?: readonly FrameModule[]; from: "built-in" | "vault"; onFailed: (why: string, persist: boolean) => void; shown: boolean; preview?: boolean }) {
  const { via, off, retry, fallback } = useHostProxyOrigin();
  const shownRef = useRef(visible);
  shownRef.current = visible;
  // the look as it is when the frame starts, and the person's stylesheet if one runs here; each later change is a `theme`,
  // a `sheet` or a `fonts` event
  const look = useRef(newWas());
  const doc = useLookDoc((head) => frameDocument(frameKit.js, frameKit.css, js, head, sheetCssNow(), imports), js, look.current);
  const failedRef = useRef(onFailed);
  failedRef.current = onFailed;
  const heard = useRef(false);
  const ref = useRef<HTMLIFrameElement>(null);
  const hostRef = useRef<FrameHostApi | null>(null);
  const id = useRef(`fh${Math.random().toString(36).slice(2)}`);
  const [stopped, setStopped] = useState(false);
  useEffect(() => { setStopped(false); }, [doc]);
  const location = useLocation();
  const navigate = useNavigate();
  const navRef = useRef(navigate);
  navRef.current = navigate;
  const shown = useRef(location);
  shown.current = location;

  // on screen with the stylesheet: a kept sheet's first session is marked while it shows (never during an unapproved preview or while transport is resolving)
  useLayoutEffect(() => (via !== undefined && visible && !preview && !stopped ? sheetFrameShown() : undefined), [via, visible, preview, stopped]);

  const proxy = useProxyTransport({
    via: via ?? null,
    srcDoc: doc,
    stopped,
    frame: ref,
    id: id.current,
    onReset: () => { heard.current = false; hostRef.current?.close(); },
    onBeforeSend: () => { heard.current = false; hostRef.current?.close(); },
  });
  useProxyHandshakeTimeout(via, proxy.sessionTokenRef, proxy.ackedTokenRef, stopped ? "named" : false, fallback, proxy.proxyAttempt, proxy.attemptRef);

  const activeToken = via ? proxy.docToken : null;
  // only while it is shown: hidden, the address is a shell screen's (a sign-in's return carries its code there)
  const sendLocation = () => {
    if (!shownRef.current || !hostRef.current) return;
    const l = shown.current;
    const decided = decidedFor(l.key);
    hostRef.current.event("location", { pathname: l.pathname, search: l.search, hash: l.hash, key: l.key, ...(decided ? { decided } : {}) });
  };

  // a frame from a vault that never starts (or never listens) gives way to the built-in one; armed per transport mount
  // and proxy session/reload so a local srcdoc fallback or an outer sandbox.html reload gets a fresh deadline
  useEffect(() => {
    if (via === undefined || stopped || from !== "vault") return;
    heard.current = false;
    const watchdog = window.setTimeout(() => { if (!heard.current) failedRef.current("it didn't start in time", false); }, WATCHDOG_MS);
    return () => { window.clearTimeout(watchdog); };
  }, [via, from, doc, stopped, activeToken, proxy.proxyAttempt]);

  useEffect(() => {
    if (via === undefined || stopped) { hostRef.current = null; return; }
    proxy.armSession(doc);
    if (via && activeToken === null) { hostRef.current = null; return () => { proxy.disarmSession(); }; }
    const post = via
      ? (m: unknown) => proxy.postTo(activeToken, m)
      : (m: unknown) => ref.current?.contentWindow?.postMessage(m, "*");
    const host = createFrameHost(post, shellDeps((to, replace) => navRef.current(to, { replace }), () => ref.current, from, () => shownRef.current), { preview });
    hostRef.current = host;
    const onMessage = (e: MessageEvent) => {
      let data: unknown;
      if (via) {
        const note = proxy.readMessage(e, activeToken);
        if (!note) return;
        if (note.px === "ack" || note.px === "load") return;
        if (note.px === "violation") {
          if (note.directive.startsWith("frame-src")) {
            host.close();
            proxy.resetProxy();
            setStopped(true);
            failedRef.current("it tried to leave its sealed frame", true);
          }
          return;
        }
        data = note.data;
      } else {
        // targetOrigin "*" and this check: a sandboxed srcdoc frame's origin is opaque, so its window is what identifies it
        if (e.source === null || e.source !== ref.current?.contentWindow) return;
        data = e.data;
      }
      const d = data as { pf?: unknown; hello?: unknown; failed?: unknown } | null;
      // listening now: its address, and the look as it is now (a change while it loaded was sent before it listened)
      if (d && typeof d === "object" && d.pf === 1 && d.hello === 1) { heard.current = true; sendLocation(); sendLook(host, look.current); return; }
      if (d && typeof d === "object" && d.pf === 1 && typeof d.failed === "string") { failedRef.current(d.failed.slice(0, 300), true); return; }
      host.handle(data);
    };
    addEventListener("message", onMessage);
    const changed = (what: "vaults" | "applets" | "defaults" | "home") => () => host.event("changed", { what });
    // the bar and the home: told only when what the frame would read of them changed (the settings store moves often)
    let homeWas = JSON.stringify(homeNow());
    const homeChanged = () => { const now = JSON.stringify(homeNow()); if (now !== homeWas) { homeWas = now; host.event("changed", { what: "home" }); } };
    // the open bundle decides which applets the list offers (frameDeps `applets`): a change of it (the settings read again
    // from the vault's answer, T-476) is a change of the applets the frame shows
    let bundleWas = JSON.stringify(openBundleNow());
    const bundleChanged = () => { const now = JSON.stringify(openBundleNow()); if (now !== bundleWas) { bundleWas = now; host.event("changed", { what: "applets" }); } };
    const initialScheme = schemeOf(tokensNow());
    const offs = [onFresh((vault, read) => host.fresh(vault, read)), followLook(host, look.current, via ? proxy.sendScheme : undefined, initialScheme), subscribeVaults(changed("vaults")), subscribeVaults(homeChanged), subscribeDefaults(changed("defaults")), subscribeApplets(changed("applets")), subscribeApplets(homeChanged), subscribeGate(changed("applets")), subscribeSettings(homeChanged), subscribeNewPlaces(homeChanged), subscribeSettings(bundleChanged), subscribeNewVaults(homeChanged)];
    if (via) proxy.deliverDoc(activeToken, initialScheme);
    return () => { proxy.disarmSession(); host.close(); if (hostRef.current === host) hostRef.current = null; removeEventListener("message", onMessage); offs.forEach((f) => f()); };
  }, [via, activeToken, doc, stopped, from, preview]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(sendLocation, [location.key, location.pathname, location.search]); // eslint-disable-line react-hooks/exhaustive-deps
  // hidden and shown again: told so, and it reads again behind what it drew. Shown, it gets the address now first (the
  // same address as when it was hidden sends no location of its own). Hidden, it lets go of the focus, so a tap on a
  // shell screen that doesn't take the focus (WebKit's buttons) can't count for it when it shows again (tapIn)
  const wasShown = useRef(visible);
  useEffect(() => {
    if (wasShown.current === visible) return;
    wasShown.current = visible;
    if (!visible && document.activeElement === ref.current) ref.current?.blur();
    if (!heard.current || !hostRef.current) return;
    if (visible) sendLocation();
    hostRef.current.event("shown", visible);
  }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps

  const onLoad = useCallback((e: SyntheticEvent<HTMLIFrameElement>) => {
    if (via) proxy.onProxyLoad(e.currentTarget);
  }, [via, proxy.onProxyLoad]);

  if (stopped) return <p className="applet-stopped error" role="alert">{FRAME_STOPPED_MESSAGE}</p>;
  if (via === undefined) return off && <main className="screen"><FrameOffNote off={off} retry={retry} /></main>;
  const { src } = proxy;
  return <iframe key={via ?? "srcdoc"} ref={ref} className="app-frame" data-frame={preview ? "preview" : from} title={preview ? "Your frame, previewed" : "Parachute"} sandbox="allow-scripts" allow={NO_DEVICES} referrerPolicy="no-referrer" src={src} srcDoc={via ? undefined : doc} onLoad={via ? onLoad : undefined} />;
}

/**
 * A frame's `Bar`, the navigation, in the bar's slot (BottomBar.tsx; docs/NAVIGATION.md): the same approved code as the
 * frame, in a second sealed iframe, in the box the shell gives it (a strip at the foot, a column from 960px). The shell
 * draws Applets, the Inbox and Settings beside it, outside this iframe: it can't paint over them, size them or take them
 * away. It is told the places, their counts and the address (`bar`, `location`), and may ask only `nav.go`, on the
 * person's own tap in it (frameBridge.ts). It beats (frameDoc.ts BAR_BEAT_MS): one that doesn't start, stops beating for
 * WATCHDOG_MS while the app is in front, or leaves its page gives way to the app's own bar (`onFailed`, not kept); one
 * that stops with an error says why (kept, until its code changes).
 */
export function BarHost({ hash, js, imports, state, onFailed }: { hash: string; js: string; imports: readonly FrameModule[]; state: BarState; onFailed: (why: string, persist: boolean) => void }) {
  const { via, off, fallback } = useHostProxyOrigin();
  const ref = useRef<HTMLIFrameElement>(null);
  const look = useRef(newWas());
  const doc = useLookDoc((head) => frameDocument(frameKit.js, frameKit.css, js, head, sheetCssNow(), imports, "bar"), js, look.current);
  const failedRef = useRef(onFailed);
  failedRef.current = onFailed;
  const stateRef = useRef(state);
  stateRef.current = state;
  const location = useLocation();
  const navigate = useNavigate();
  const navRef = useRef(navigate);
  navRef.current = navigate;
  const here = useRef(location);
  here.current = location;
  const heard = useRef(false);
  const hostRef = useRef<FrameHostApi | null>(null);
  const id = useRef(`bh${Math.random().toString(36).slice(2)}`);
  const [stopped, setStopped] = useState(false);
  useEffect(() => { setStopped(false); setLeftToken(null); }, [doc]);
  const armRef = useRef<() => void>(() => {});
  const failRef = useRef<(why: string, persist: boolean) => void>((why, persist) => failedRef.current(why, persist));
  const clearWatchdogRef = useRef<() => void>(() => {});
  const graceStopRef = useRef<((why: string) => boolean) | null>(null);
  const [leftToken, setLeftToken] = useState<string | null>(null);
  const leftTokenRef = useRef<string | null>(null);
  const loadedTokenRef = useRef<string | null>(null);
  const loadedSrcDocRef = useRef<{ el: HTMLIFrameElement; doc: string } | null>(null);

  // on screen with the stylesheet: BarHost embeds sheetCssNow(), so a kept sheet's first session is marked while it shows
  useLayoutEffect(() => (via !== undefined && !stopped ? sheetFrameShown() : undefined), [via, stopped]);

  const proxy = useProxyTransport({
    via: via ?? null,
    srcDoc: doc,
    stopped,
    frame: ref,
    id: id.current,
    onReset: () => { heard.current = false; loadedTokenRef.current = null; leftTokenRef.current = null; hostRef.current?.close(); },
    onBeforeSend: () => { heard.current = false; loadedTokenRef.current = null; hostRef.current?.close(); },
  });
  useProxyHandshakeTimeout(via, proxy.sessionTokenRef, proxy.ackedTokenRef, stopped ? "named" : false, fallback, proxy.proxyAttempt, proxy.attemptRef);

  const activeToken = via ? proxy.docToken : null;
  const tell = () => {
    if (!heard.current || !hostRef.current) return;
    const l = here.current;
    hostRef.current.event("location", { pathname: l.pathname, search: l.search, hash: l.hash, key: l.key });
    hostRef.current.event("bar", stateRef.current);
  };

  // no frame can be drawn (the sandbox origin stopped answering, or a later self-test failed): the app's own bar, for now
  useEffect(() => { if (off && off !== "waiting") failedRef.current(off === "unanswered" ? "the address it runs on didn't answer" : "the self-test didn't pass", false); }, [off]);

  // on screen in the foreground: marked as the frame's screens are, so a Bar that hangs the app asks again at the next start
  useEffect(() => {
    if (via === undefined || stopped) return;
    const seen = () => { if (document.visibilityState === "hidden") frameHidden(hash, "bar"); else frameShown(hash, "bar"); };
    const left = () => frameHidden(hash, "bar");
    document.addEventListener("visibilitychange", seen);
    addEventListener("pagehide", left);
    seen();
    return () => { document.removeEventListener("visibilitychange", seen); removeEventListener("pagehide", left); frameHidden(hash, "bar"); };
  }, [via, hash, stopped]);

  // armed per transport mount and proxy session/reload so a local srcdoc fallback or an outer sandbox.html reload gets a fresh deadline
  useEffect(() => {
    if (via === undefined || stopped) return;
    heard.current = false;
    let done = false;
    let waitingGrace = false;
    // armed for its first word, and again at each beat; held while the app is in the background (timers are slowed there)
    let timer = 0;
    const fail = (why: string, persist: boolean) => { if (done) return; done = true; window.clearTimeout(timer); failedRef.current(why, persist); };
    const arm = () => {
      window.clearTimeout(timer);
      if (!done && !waitingGrace && document.visibilityState !== "hidden") {
        timer = window.setTimeout(() => {
          const why = heard.current ? "it went silent" : "it didn't start in time";
          // On the proxy, hide the frame and close RPC while waiting NAME_WAIT_MS so a queued frame-src violation still
          // arrives before barFailed unmounts BarHost; srcdoc has no violation channel and fails immediately.
          if (!graceStopRef.current?.(why)) fail(why, false);
        }, WATCHDOG_MS);
      }
    };
    armRef.current = arm;
    failRef.current = fail;
    clearWatchdogRef.current = () => { waitingGrace = true; window.clearTimeout(timer); };
    const seen = () => { if (document.visibilityState === "hidden") window.clearTimeout(timer); else arm(); };
    document.addEventListener("visibilitychange", seen);
    seen();
    return () => { done = true; window.clearTimeout(timer); armRef.current = () => {}; failRef.current = (why, persist) => failedRef.current(why, persist); clearWatchdogRef.current = () => {}; document.removeEventListener("visibilitychange", seen); };
  }, [via, hash, doc, stopped, activeToken, proxy.proxyAttempt]);

  useEffect(() => {
    if (via === undefined || stopped) { hostRef.current = null; return; }
    proxy.armSession(doc);
    if (via && activeToken === null) { hostRef.current = null; return () => { proxy.disarmSession(); }; }
    const post = via
      ? (m: unknown) => proxy.postTo(activeToken, m)
      : (m: unknown) => ref.current?.contentWindow?.postMessage(m, "*");
    const host = createFrameHost(post, shellDeps((to, replace) => navRef.current(to, { replace }), () => ref.current, "vault", () => true), { slot: "bar" });
    hostRef.current = host;
    // A frame-src-blocked navigation emits both px:violation and a second px:load (applet/violations.ts), and a
    // co-emitted px:violation or the Bar's own { pf: 1, failed } message can also sit queued behind a watchdog timeout.
    // Close RPC, stop the watchdog, and hide the iframe immediately, then wait NAME_WAIT_MS before resetting the proxy
    // and calling onFailed(..., false) so a queued violation or failure still arrives before barFailed unmounts BarHost
    // and persists it. Once the wait starts the session is terminal: outer proxy loads are ignored and leftToken stays
    // set for matching the old token.
    let left = false;
    let leftTimer: number | null = null;
    const clearLeft = () => { if (leftTimer !== null) { window.clearTimeout(leftTimer); leftTimer = null; } };
    const waitThenStop = (why: string): boolean => {
      if (!via) return false;
      if (left) return true;
      left = true;
      host.close();
      clearWatchdogRef.current();
      leftTokenRef.current = activeToken;
      setLeftToken(activeToken);
      leftTimer = window.setTimeout(() => {
        leftTimer = null;
        proxy.resetProxy();
        setStopped(true);
        failRef.current(why, false);
      }, NAME_WAIT_MS);
      return true;
    };
    if (via) graceStopRef.current = waitThenStop;
    const onMessage = (e: MessageEvent) => {
      let data: unknown;
      if (via) {
        const note = proxy.readMessage(e, activeToken);
        if (!note) return;
        if (note.px === "ack") return;
        if (note.px === "load") {
          if (loadedTokenRef.current === note.token) {
            waitThenStop("it left its page");
          } else {
            loadedTokenRef.current = note.token;
          }
          return;
        }
        if (note.px === "violation") {
          if (note.directive.startsWith("frame-src")) {
            clearLeft();
            host.close();
            proxy.resetProxy();
            setStopped(true);
            failRef.current("it tried to leave its sealed frame", true);
          }
          return;
        }
        data = note.data;
      } else {
        if (e.source === null || e.source !== ref.current?.contentWindow) return;
        data = e.data;
      }
      const d = data as { pf?: unknown; hello?: unknown; beat?: unknown; failed?: unknown } | null;
      if (d && typeof d === "object" && d.pf === 1 && typeof d.failed === "string") {
        clearLeft();
        if (via) {
          host.close();
          proxy.resetProxy();
          setStopped(true);
        }
        failRef.current(d.failed.slice(0, 300), true);
        return;
      }
      if (left) return;
      if (d && typeof d === "object" && d.pf === 1 && d.beat === 1) { if (heard.current) armRef.current(); return; }
      if (d && typeof d === "object" && d.pf === 1 && d.hello === 1) { if (heard.current) return; heard.current = true; armRef.current(); tell(); sendLook(host, look.current); return; }
      host.handle(data);
    };
    addEventListener("message", onMessage);
    const initialScheme = schemeOf(tokensNow());
    const off = followLook(host, look.current, via ? proxy.sendScheme : undefined, initialScheme);
    if (via) proxy.deliverDoc(activeToken, initialScheme);
    return () => { clearLeft(); if (activeToken !== null && leftTokenRef.current === activeToken) leftTokenRef.current = null; if (graceStopRef.current === waitThenStop) graceStopRef.current = null; proxy.disarmSession(); host.close(); if (hostRef.current === host) hostRef.current = null; removeEventListener("message", onMessage); off(); };
  }, [via, activeToken, doc, stopped]); // eslint-disable-line react-hooks/exhaustive-deps

  // a new address, a new count, a place pinned: told at once
  const said = JSON.stringify(state);
  useEffect(tell, [location.key, location.pathname, location.search, said]); // eslint-disable-line react-hooks/exhaustive-deps

  // a srcdoc iframe loads once per (element, doc); a second load is its page gone (it navigated itself away): the app's
  // own bar, now, for this session. Recorded without resetting in a passive effect so a synchronous WebKit load on mount
  // is never erased. Through the proxy the outer load is sandbox.html's (the bar document's own loads arrive as px:load
  // above), and outer loads during a grace wait are ignored so the pending stop remains terminal.
  const onLoad = useCallback((e: SyntheticEvent<HTMLIFrameElement>) => {
    const el = e.currentTarget;
    if (via) {
      if (leftTokenRef.current !== null) return;
      proxy.onProxyLoad(el);
      return;
    }
    if (el.getAttribute("srcdoc") !== doc) return;
    if (loadedSrcDocRef.current?.el === el && loadedSrcDocRef.current.doc === doc) {
      failRef.current("it left its page", false);
    } else {
      loadedSrcDocRef.current = { el, doc };
    }
  }, [via, doc, proxy.onProxyLoad]);

  if (via === undefined || stopped) return null;
  const { src } = proxy;
  const hiding = !!via && activeToken !== null && leftToken === activeToken;
  return <iframe key={via ?? "srcdoc"} ref={ref} className="home-bar-slot" data-frame="bar" title="Your navigation" sandbox="allow-scripts" allow={NO_DEVICES} referrerPolicy="no-referrer" src={src} srcDoc={via ? undefined : doc} style={hiding ? { display: "none" } : undefined} onLoad={onLoad} />;
}
