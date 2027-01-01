// Going to a hub's page (its sign-in, its consent) from the app (T-576).
import { invoke } from "@tauri-apps/api/core";
import { isLoopback } from "./address";
import { inShell } from "./oauth";
import { ensureTokensKept } from "./store";

type Target = { kind: "local" } | { kind: "external"; url: URL } | { kind: "refused"; reason: string };

/** Go to `url`: a hub's page, or one of the app's own. In the desktop app a hub's page opens in a window of its own,
 *  titled with its address (src-tauri/src/hubwindow.rs), and this window shows "Signing in" meanwhile
 *  (views/HubWindow.tsx); on a phone (one window, `hub_window_open` answers false) and on the web it loads here.
 *  A refusal or error from `hub_window_open` on desktop stops the navigation instead of loading the page in the main
 *  window. Plain `http://` to non-loopback hosts is always refused. `replace`: in place of this page in the history,
 *  as `location.replace`. Off the shell it navigates at once, before returning. */
export async function goTo(url: string, replace = false): Promise<void> {
  const target = classify(url);
  if (target.kind === "refused") throw new Error(target.reason);
  // (this page goes: retry any unsaved renewed sign-in first, and stay here if the key store still refuses it)
  if (inShell()) await ensureTokensKept("leave this page");
  if (target.kind === "external" && inShell()) {
    const opened = await invoke<boolean>("hub_window_open", { url: target.url.href });
    if (opened) url = `/hub-window?at=${encodeURIComponent(target.url.origin)}`;
    else url = target.url.href;
  }
  if (replace) window.location.replace(url); else window.location.assign(url);
}

/** Classify a navigation target: local app page, allowed external hub page (https or loopback http), or refused. */
function classify(url: string): Target {
  let u: URL;
  try { u = new URL(url, window.location.href); } catch { return { kind: "refused", reason: "That isn't a Parachute's page." }; }
  const isHttp = u.protocol === "https:" || u.protocol === "http:";
  const sameApp = isHttp
    ? u.protocol === window.location.protocol && u.origin === window.location.origin
    : u.protocol === window.location.protocol && u.host === window.location.host;
  if (sameApp) return { kind: "local" };
  if (u.protocol === "https:" || (u.protocol === "http:" && isLoopback(u.hostname))) return { kind: "external", url: u };
  if (u.protocol === "http:") return { kind: "refused", reason: "A Parachute's page must use https:// (http:// is allowed only on this machine)." };
  return { kind: "refused", reason: "That isn't a Parachute's page." };
}
