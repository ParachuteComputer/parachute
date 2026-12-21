// The frame, as the shell holds it: one sealed iframe (frameDoc.ts), made the first time one of the frame's addresses
// shows and kept running, hidden, behind a shell screen (an applet, Settings, signing in), so coming back to it is at
// once (FrameArea.tsx). Only messages from its own window are read. The shell sends it each address it should show
// while it is shown (never a shell screen's), tells it when it is shown again or hidden, and when vaults, applets or the
// person's choices change. Run as its card's preview (`preview`), it moves nothing (frameBridge.ts).
// BarHost, below: a frame's `Bar` in the bar's slot (BottomBar.tsx), a second sealed iframe of the same code.
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { NO_DEVICES } from "../applet/frame";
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
 *  faces (another Look, or its chunk just loaded) a `fonts` event. */
function followLook(host: FrameHostApi, was: Was): () => void {
  was.theme = JSON.stringify(tokensNow());
  was.sheet = sheetCssNow();
  return subscribeTheme(() => {
    // the faces before the stacks that name them
    sendFonts(host, was);
    const t = tokensNow(), now = JSON.stringify(t);
    if (now !== was.theme) { was.theme = now; host.event("theme", t); }
    // the stylesheet: kept, turned off, previewed, or gone with Daylight or "Built-in look here"
    const sheet = sheetCssNow();
    if (sheet !== was.sheet) { was.sheet = sheet; host.event("sheet", sheet); }
  });
}

export default function FrameHost({ js, imports = [], from, onFailed, shown: visible, preview = false }: { js: string; imports?: readonly FrameModule[]; from: "built-in" | "vault"; onFailed: (why: string, persist: boolean) => void; shown: boolean; preview?: boolean }) {
  const shownRef = useRef(visible);
  shownRef.current = visible;
  // on screen with the stylesheet: a kept sheet's first session is marked while it shows (never during an unapproved preview)
  useLayoutEffect(() => (visible && !preview ? sheetFrameShown() : undefined), [visible, preview]);
  // the look as it is when the frame starts, and the person's stylesheet if one runs here; each later change is a `theme`,
  // a `sheet` or a `fonts` event
  const look = useRef(newWas());
  const doc = useLookDoc((head) => frameDocument(frameKit.js, frameKit.css, js, head, sheetCssNow(), imports), js, look.current);
  const failedRef = useRef(onFailed);
  failedRef.current = onFailed;
  const heard = useRef(false);
  const ref = useRef<HTMLIFrameElement>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const navRef = useRef(navigate);
  navRef.current = navigate;
  const shown = useRef(location);
  shown.current = location;
  const host = useMemo(() => createFrameHost((m) => ref.current?.contentWindow?.postMessage(m, "*"), shellDeps((to, replace) => navRef.current(to, { replace }), () => ref.current, from, () => shownRef.current), { preview }), []); // eslint-disable-line react-hooks/exhaustive-deps
  // only while it is shown: hidden, the address is a shell screen's (a sign-in's return carries its code there)
  const sendLocation = () => {
    if (!shownRef.current) return;
    const l = shown.current;
    const decided = decidedFor(l.key);
    host.event("location", { pathname: l.pathname, search: l.search, hash: l.hash, key: l.key, ...(decided ? { decided } : {}) });
  };

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      // targetOrigin "*" and this check: a sandboxed srcdoc frame's origin is opaque, so its window is what identifies it
      if (e.source === null || e.source !== ref.current?.contentWindow) return;
      const d = e.data as { pf?: unknown; hello?: unknown; failed?: unknown } | null;
      // listening now: its address, and the look as it is now (a change while it loaded was sent before it listened)
      if (d && typeof d === "object" && d.pf === 1 && d.hello === 1) { heard.current = true; sendLocation(); sendLook(host, look.current); return; }
      if (d && typeof d === "object" && d.pf === 1 && typeof d.failed === "string") { failedRef.current(d.failed.slice(0, 300), true); return; }
      host.handle(e.data);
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
    const offs = [onFresh((vault, read) => host.fresh(vault, read)), followLook(host, look.current), subscribeVaults(changed("vaults")), subscribeVaults(homeChanged), subscribeDefaults(changed("defaults")), subscribeApplets(changed("applets")), subscribeApplets(homeChanged), subscribeGate(changed("applets")), subscribeSettings(homeChanged), subscribeNewPlaces(homeChanged), subscribeSettings(bundleChanged), subscribeNewVaults(homeChanged)];
    // a frame from a vault that never starts (or never listens) gives way to the built-in one
    const watchdog = from === "vault" ? window.setTimeout(() => { if (!heard.current) failedRef.current("it didn't start in time", false); }, WATCHDOG_MS) : 0;
    return () => { removeEventListener("message", onMessage); offs.forEach((f) => f()); window.clearTimeout(watchdog); };
  }, [host]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(sendLocation, [location.key, location.pathname, location.search]); // eslint-disable-line react-hooks/exhaustive-deps
  // hidden and shown again: told so, and it reads again behind what it drew. Shown, it gets the address now first (the
  // same address as when it was hidden sends no location of its own). Hidden, it lets go of the focus, so a tap on a
  // shell screen that doesn't take the focus (WebKit's buttons) can't count for it when it shows again (tapIn)
  const wasShown = useRef(visible);
  useEffect(() => {
    if (wasShown.current === visible) return;
    wasShown.current = visible;
    if (!visible && document.activeElement === ref.current) ref.current?.blur();
    if (!heard.current) return;
    if (visible) sendLocation();
    host.event("shown", visible);
  }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps

  return <iframe ref={ref} className="app-frame" data-frame={preview ? "preview" : from} title={preview ? "Your frame, previewed" : "Parachute"} sandbox="allow-scripts" allow={NO_DEVICES} referrerPolicy="no-referrer" srcDoc={doc} />;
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
  // on screen with the stylesheet: BarHost embeds sheetCssNow(), so a kept sheet's first session is marked while it shows
  useLayoutEffect(() => sheetFrameShown(), []);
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
  const host = useMemo(() => createFrameHost((m) => ref.current?.contentWindow?.postMessage(m, "*"), shellDeps((to, replace) => navRef.current(to, { replace }), () => ref.current, "vault", () => true), { slot: "bar" }), []);
  const tell = () => {
    if (!heard.current) return;
    const l = here.current;
    host.event("location", { pathname: l.pathname, search: l.search, hash: l.hash, key: l.key });
    host.event("bar", stateRef.current);
  };

  useEffect(() => {
    let done = false;
    const fail = (why: string, persist: boolean) => { if (done) return; done = true; window.clearTimeout(timer); failedRef.current(why, persist); };
    // armed for its first word, and again at each beat; held while the app is in the background (timers are slowed there)
    let timer = 0;
    const arm = () => { window.clearTimeout(timer); if (document.visibilityState !== "hidden") timer = window.setTimeout(() => fail(heard.current ? "it went silent" : "it didn't start in time", false), WATCHDOG_MS); };
    const onMessage = (e: MessageEvent) => {
      if (e.source === null || e.source !== ref.current?.contentWindow) return;
      const d = e.data as { pf?: unknown; hello?: unknown; beat?: unknown; failed?: unknown } | null;
      if (d && typeof d === "object" && d.pf === 1 && d.beat === 1) { if (heard.current) arm(); return; }
      if (d && typeof d === "object" && d.pf === 1 && d.hello === 1) { if (heard.current) return; heard.current = true; arm(); tell(); sendLook(host, look.current); return; }
      if (d && typeof d === "object" && d.pf === 1 && typeof d.failed === "string") { fail(d.failed.slice(0, 300), true); return; }
      host.handle(e.data);
    };
    // on screen in the foreground: marked as the frame's screens are, so a Bar that hangs the app asks again at the next start
    const seen = () => { if (document.visibilityState === "hidden") { frameHidden(hash, "bar"); window.clearTimeout(timer); } else { frameShown(hash, "bar"); arm(); } };
    const left = () => frameHidden(hash, "bar");
    addEventListener("message", onMessage);
    document.addEventListener("visibilitychange", seen);
    addEventListener("pagehide", left);
    seen();
    const off = followLook(host, look.current);
    return () => { done = true; window.clearTimeout(timer); removeEventListener("message", onMessage); document.removeEventListener("visibilitychange", seen); removeEventListener("pagehide", left); off(); frameHidden(hash, "bar"); };
  }, [host, hash]); // eslint-disable-line react-hooks/exhaustive-deps

  // a new address, a new count, a place pinned: told at once
  const said = JSON.stringify(state);
  useEffect(tell, [location.key, location.pathname, location.search, said]); // eslint-disable-line react-hooks/exhaustive-deps

  // a srcdoc iframe loads once; a second load is its page gone (it navigated itself away): the app's own bar, now, for
  // this session. The same rule as an applet's frame (applet/frame.tsx onLoad), which runs in WebKit too
  const loads = useRef(0);
  const onLoad = () => { loads.current++; if (loads.current > 1) failedRef.current("it left its page", false); };
  return <iframe ref={ref} className="home-bar-slot" data-frame="bar" title="Your navigation" sandbox="allow-scripts" allow={NO_DEVICES} referrerPolicy="no-referrer" srcDoc={doc} onLoad={onLoad} />;
}
