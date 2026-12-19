// The frame, as the shell holds it: one sealed iframe (frameDoc.ts), made the first time one of the frame's addresses
// shows and kept running, hidden, behind a shell screen (an applet, Settings, signing in), so coming back to it is at
// once (FrameArea.tsx). Only messages from its own window are read. The shell sends it each address it should show
// while it is shown (never a shell screen's), tells it when it is shown again or hidden, and when vaults, applets or the
// person's choices change.
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { NO_DEVICES } from "../applet/frame";
import { useLocation, useNavigate } from "react-router";
import frameKit from "virtual:frame-kit";
import { createFrameHost } from "./frameBridge";
import { decidedFor, shellDeps } from "./frameDeps";
import { frameDocument } from "./frameDoc";
import { subscribeVaults } from "../vault/store";
import { subscribeDefaults } from "../open/defaults";
import { subscribeApplets } from "../applet/useApplets";
import { subscribeGate } from "../applet/selftest/run";
import { openBundleNow, subscribeSettings } from "./homeSettings";
import { subscribeNewPlaces } from "./newApplets";
import { subscribeNewVaults } from "../vault/newVaults";
import { homeNow } from "./frameDeps";
import { sheetCssNow, sheetFrameDrawn, sheetFrameShown, subscribeTheme, tokensNow } from "../theme/store";
import { cssOf } from "../theme/theme";
import { FONTS_CSS } from "../theme/fonts";
import { onFresh } from "../vault/readCache";

/** How long a frame from a vault has to say it is listening before the built-in one takes its place. */
const WATCHDOG_MS = 10_000;

export default function FrameHost({ js, from, onFailed, shown: visible }: { js: string; from: "built-in" | "vault"; onFailed: (why: string, persist: boolean) => void; shown: boolean }) {
  const shownRef = useRef(visible);
  shownRef.current = visible;
  // on screen with the stylesheet: a kept sheet's first session is marked while it shows (theme/store.ts)
  useLayoutEffect(() => (visible ? sheetFrameShown() : undefined), [visible]);
  // the look as it is when the frame starts, and the person's stylesheet if one runs here; each later change is a `theme`
  // or a `sheet` event
  const doc = useMemo(() => frameDocument(frameKit.js, frameKit.css, js, FONTS_CSS + cssOf(tokensNow()), sheetCssNow()), [js]);
  const failedRef = useRef(onFailed);
  failedRef.current = onFailed;
  const heard = useRef(false);
  const themeWasRef = useRef("");
  const sheetWasRef = useRef("");
  const ref = useRef<HTMLIFrameElement>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const navRef = useRef(navigate);
  navRef.current = navigate;
  const shown = useRef(location);
  shown.current = location;
  const host = useMemo(() => createFrameHost((m) => ref.current?.contentWindow?.postMessage(m, "*"), shellDeps((to, replace) => navRef.current(to, { replace }), () => ref.current, from, () => shownRef.current)), []); // eslint-disable-line react-hooks/exhaustive-deps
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
      if (d && typeof d === "object" && d.pf === 1 && d.hello === 1) { heard.current = true; sendLocation(); const t = tokensNow(); themeWasRef.current = JSON.stringify(t); host.event("theme", t); sheetWasRef.current = sheetCssNow(); host.event("sheet", sheetWasRef.current); if (shownRef.current) sheetFrameDrawn(); return; }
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
    themeWasRef.current = JSON.stringify(tokensNow());
    sheetWasRef.current = sheetCssNow();
    const themeChanged = () => {
      const t = tokensNow(), now = JSON.stringify(t);
      if (now !== themeWasRef.current) { themeWasRef.current = now; host.event("theme", t); }
      // the stylesheet: kept, turned off, previewed, or gone with Daylight or "Built-in look here"
      const sheet = sheetCssNow();
      if (sheet !== sheetWasRef.current) { sheetWasRef.current = sheet; host.event("sheet", sheet); }
    };
    const offs = [onFresh((vault, read) => host.fresh(vault, read)), subscribeTheme(themeChanged), subscribeVaults(changed("vaults")), subscribeVaults(homeChanged), subscribeDefaults(changed("defaults")), subscribeApplets(changed("applets")), subscribeApplets(homeChanged), subscribeGate(changed("applets")), subscribeSettings(homeChanged), subscribeNewPlaces(homeChanged), subscribeSettings(bundleChanged), subscribeNewVaults(homeChanged)];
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

  return <iframe ref={ref} className="app-frame" data-frame={from} title="Parachute" sandbox="allow-scripts" allow={NO_DEVICES} referrerPolicy="no-referrer" srcDoc={doc} />;
}
