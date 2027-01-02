// The app's own Vite config with one script first in its page, for scripts/sandbox-smoke.mjs alone: it keeps a vault
// record so the self-test runs (at an address that can't resolve, no sign-in), opens Parts once the self-test is over,
// and sends what the app took from each frame to the harness on this device. In the app's own window only (a browser tab
// on the same address is the person's own), and where the app keeps a vault already, it changes nothing and says so.
import { mergeConfig, type Plugin, type UserConfig } from "vite";
import app from "../vite.config";
import type { Took } from "../src/applet/sandboxTransport";

const VAULT = { key: "https://hub.invalid home", issuer: "https://hub.invalid", vault: "home", url: "https://hub.invalid/vault/home", tokenEndpoint: "https://hub.invalid/oauth/token",
  clientId: "c", accessToken: "t", refreshToken: "r", scope: "vault:home:read vault:home:write", addedAt: "2026-12-31T00:00:00.000Z" };

function inPage(vault: typeof VAULT, to: string) {
  const PROBE = "Applet self-test", KEPT = "parachute.applets.selftest.v1";
  if (!("__TAURI_INTERNALS__" in window)) return;
  const VAULTS = "parachute.vaults.v1", cut = (x: unknown) => String(x).slice(0, 300);
  const there = localStorage.getItem(VAULTS);
  let taken = false;
  // (one from an earlier run of this check is its own; the app may have added to it)
  try { taken = (JSON.parse(there ?? "[]") as { issuer?: unknown }[]).some((v) => v.issuer !== vault.issuer); } catch { taken = true; }
  if (!taken && !sessionStorage.getItem("smoke")) { sessionStorage.setItem("smoke", "1"); localStorage.removeItem(KEPT); localStorage.setItem(VAULTS, JSON.stringify([vault])); }
  type Seen = { title: string; src: string | null; srcdoc: boolean; ack: boolean; refused: number; drew: boolean; stopped: string | null };
  const seen = new Map<HTMLIFrameElement, Seen>(), logs: string[] = [];
  const look = () => document.querySelectorAll("iframe").forEach((f) => {
    const s = seen.get(f) ?? { title: f.title, src: null, srcdoc: false, ack: false, refused: 0, drew: false, stopped: null };
    s.src = f.getAttribute("src") ?? s.src; s.srcdoc ||= f.hasAttribute("srcdoc");
    seen.set(f, s);
  });
  new MutationObserver(look).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["src", "srcdoc"] });
  // what the app took from a frame, after its own checks (src/applet/sandboxTransport.ts `tellSmoke`): nothing here reads a frame's messages
  (window as unknown as { __appletSmoke: (f: HTMLIFrameElement, took: Took) => void }).__appletSmoke = (f, took) => {
    look();
    const s = seen.get(f);
    if (!s) return;
    if (took === "ack") s.ack = true; else if (took === "refused") s.refused++;
    else if (took.status === "ok") s.drew = true; else s.stopped ??= cut(took.message ?? "");
  };
  const warn = console.warn;
  console.warn = (...a: unknown[]) => { logs.push(cut(a.map(String).join(" "))); warn(...a); };
  addEventListener("securitypolicyviolation", (e) => logs.push(cut(`refused ${e.effectiveDirective} ${e.blockedURI}`)));
  /** The mode of the self-test's kept result, and nothing else of it. */
  const result = (raw: string | null): { mode: string } | null => {
    if (raw === null) return null;
    // the same test as parseSelfTest (src/applet/selftest/gate.ts): a result the app wouldn't read is "unreadable"
    let mode: unknown = "unreadable";
    try {
      const v = JSON.parse(raw) as Record<string, unknown> | null;
      const filled = (k: string) => typeof v?.[k] === "string" && v[k] !== "";
      if (v && typeof v === "object" && filled("platform") && typeof v.passedAt === "string" && filled("appVersion") && filled("userAgent")) mode = v.mode === undefined ? "sealed" : v.mode;
    } catch { /* not one the app can read either */ }
    return { mode: mode === "sealed" || mode === "approved-code" ? mode : "unreadable" };
  };
  let quiet = 0, opened = false;
  setInterval(() => {
    const kept = localStorage.getItem(KEPT);
    // over: a result is kept, and no stage has been on the page for three seconds
    quiet = kept && !document.querySelector(`iframe[title="${PROBE}"]`) ? quiet + 1 : 0;
    if (quiet >= 3 && !opened && !taken) { opened = true; history.pushState({}, "", "/parts"); dispatchEvent(new PopStateEvent("popstate")); }
    void fetch(to, { method: "POST", mode: "no-cors", body: JSON.stringify({ page: location.origin, agent: navigator.userAgent, at: location.pathname, taken, kept: result(kept), frames: [...seen.values()], logs: logs.slice(-40) }) }).catch(() => {});
  }, 1000);
}

// this run's own (scripts/sandbox-smoke.mjs)
const token = process.env.SMOKE_TOKEN ?? "", port = Number(process.env.SMOKE_PORT || 1422);
if (!/^[A-Za-z0-9]{16,128}$/.test(token)) throw new Error("Set SMOKE_TOKEN, the same for this build and for `node scripts/sandbox-smoke.mjs wait`: 16 or more letters and digits");
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("SMOKE_PORT is a port, 1 to 65535");

export const smoke = {
  name: "sandbox-smoke",
  transformIndexHtml: { order: "pre", handler: () => [{ tag: "script", injectTo: "head-prepend", children: `(${inPage.toString()})(${JSON.stringify(VAULT)}, ${JSON.stringify(`http://127.0.0.1:${port}/report?token=${token}`)})` }] },
} satisfies Plugin;
export default (env: unknown) => mergeConfig((typeof app === "function" ? (app as (e: unknown) => UserConfig)(env) : app) as UserConfig, { plugins: [smoke], define: { "import.meta.env.VITE_APPLET_SMOKE": JSON.stringify("1") } });
