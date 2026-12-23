// Going to a hub's page (its sign-in, its consent) from the app (T-576).
import { invoke } from "@tauri-apps/api/core";
import { inShell } from "./oauth";
import { tokensKept } from "./store";

/** Go to `url`: a hub's page, or one of the app's own. In the desktop app a hub's page opens in a window of its own,
 *  titled with its address (src-tauri/src/hubwindow.rs), and this window shows "Signing in" meanwhile
 *  (views/HubWindow.tsx); on a phone (one window) and on the web it loads here. `replace`: in place of this page in
 *  the history, as `location.replace`. Off the shell it navigates at once, before returning. */
export async function goTo(url: string, replace = false): Promise<void> {
  // (this page goes: a sign-in just renewed is handed to the key store first)
  if (inShell()) await tokensKept();
  const page = elsewhere(url);
  if (page && inShell() && await invoke<boolean>("hub_window_open", { url: page.href }).catch((e: unknown) => { console.warn("hub window refused", page.origin, e); return false; }))
    url = `/hub-window?at=${encodeURIComponent(page.origin)}`;
  if (replace) window.location.replace(url); else window.location.assign(url);
}

/** The address, made whole, when it is an http(s) page on another origin than the app's. */
function elsewhere(url: string): URL | null {
  try { const u = new URL(url, window.location.href); return (u.protocol === "https:" || u.protocol === "http:") && u.origin !== window.location.origin ? u : null; } catch { return null; }
}
