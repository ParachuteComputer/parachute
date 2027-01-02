// The app's own Vite config with one script first in its page, for scripts/sandbox-smoke.mjs alone: it keeps a vault
// record so the self-test runs (at an address that can't resolve, no sign-in), opens Parts once the self-test is over,
// and sends what the webview did with each frame to the harness on this device.
import { mergeConfig, type Plugin, type UserConfig } from "vite";
import app from "../vite.config";

const VAULT = { key: "https://hub.invalid home", issuer: "https://hub.invalid", vault: "home", url: "https://hub.invalid/vault/home", tokenEndpoint: "https://hub.invalid/oauth/token",
  clientId: "c", accessToken: "t", refreshToken: "r", scope: "vault:home:read vault:home:write", addedAt: "2026-12-31T00:00:00.000Z" };

function inPage(vault: typeof VAULT, to: string) {
  const PROBE = "Applet self-test", KEPT = "parachute.applets.selftest.v1";
  if (!sessionStorage.getItem("smoke")) { sessionStorage.setItem("smoke", "1"); localStorage.clear(); localStorage.setItem("parachute.vaults.v1", JSON.stringify([vault])); }
  type Seen = { title: string; src: string | null; srcdoc: boolean; ack: boolean; said: number; refused: number; reports: unknown[] };
  const seen = new Map<HTMLIFrameElement, Seen>();
  const look = () => document.querySelectorAll("iframe").forEach((f) => {
    const s = seen.get(f) ?? { title: f.title, src: null, srcdoc: false, ack: false, said: 0, refused: 0, reports: [] };
    s.src = f.getAttribute("src") ?? s.src; s.srcdoc ||= f.hasAttribute("srcdoc");
    seen.set(f, s);
  });
  new MutationObserver(look).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["src", "srcdoc"] });
  addEventListener("message", (e) => {
    look();
    const s = [...seen].find(([f]) => f.contentWindow === e.source)?.[1], d = e.data as { px?: string; data?: { type?: unknown } } | null, px = d?.px;
    if (!s) return;
    if (px === "ack") s.ack = true; else if (px === "violation") s.refused++; else if (px !== "load") s.said++;
    // what an applet's frame says of its run: it drew, or it stopped and why (applet/report.ts)
    const own = px === "msg" ? d?.data : d;
    if (own && typeof own === "object" && (own as { type?: unknown }).type === "applet-report") s.reports.push((own as { report?: unknown }).report);
  });
  const logs: string[] = [], warn = console.warn;
  console.warn = (...a: unknown[]) => { logs.push(a.map(String).join(" ")); warn(...a); };
  addEventListener("securitypolicyviolation", (e) => logs.push(`refused ${e.effectiveDirective} ${e.blockedURI}`));
  let quiet = 0, opened = false;
  setInterval(() => {
    const kept = localStorage.getItem(KEPT);
    // over: a result is kept, and no stage has been on the page for three seconds
    quiet = kept && !document.querySelector(`iframe[title="${PROBE}"]`) ? quiet + 1 : 0;
    if (quiet >= 3 && !opened) { opened = true; history.pushState({}, "", "/parts"); dispatchEvent(new PopStateEvent("popstate")); }
    void fetch(to, { method: "POST", mode: "no-cors", body: JSON.stringify({ page: location.origin, agent: navigator.userAgent, at: location.pathname, kept: kept && JSON.parse(kept), frames: [...seen.values()], logs: logs.slice(-40) }) }).catch(() => {});
  }, 1000);
}

const smoke: Plugin = {
  name: "sandbox-smoke",
  transformIndexHtml: { order: "pre", handler: () => [{ tag: "script", injectTo: "head-prepend", children: `(${inPage.toString()})(${JSON.stringify(VAULT)}, ${JSON.stringify(process.env.SMOKE_REPORT_TO || "http://127.0.0.1:1422/report")})` }] },
};
export default (env: unknown) => mergeConfig((typeof app === "function" ? (app as (e: unknown) => UserConfig)(env) : app) as UserConfig, { plugins: [smoke] });
