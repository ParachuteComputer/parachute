// The app's own Vite config with one script first in its page, for scripts/sandbox-smoke.mjs alone: it keeps a vault
// record so the self-test runs (at an address that can't resolve, no sign-in), opens Parts once the self-test is over,
// and sends what the webview did with each frame to the harness on this device. In the app's own window only (a browser tab
// on the same address is the person's own), and where the app keeps a vault already, it changes nothing and says so.
import { mergeConfig, type Plugin, type UserConfig } from "vite";
import app from "../vite.config";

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
  type Seen = { title: string; src: string | null; srcdoc: boolean; ack: boolean; refused: number; reports: { status: string; message: string }[] };
  const seen = new Map<HTMLIFrameElement, Seen>(), logs: string[] = [];
  const look = () => document.querySelectorAll("iframe").forEach((f) => {
    const s = seen.get(f) ?? { title: f.title, src: null, srcdoc: false, ack: false, refused: 0, reports: [] };
    s.src = f.getAttribute("src") ?? s.src; s.srcdoc ||= f.hasAttribute("srcdoc");
    seen.set(f, s);
  });
  new MutationObserver(look).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["src", "srcdoc"] });
  addEventListener("message", (e) => {
    look();
    // (a frame that is gone has no window, nor has a message from one)
    const s = e.source ? [...seen].find(([f]) => f.contentWindow === e.source)?.[1] : undefined, d = e.data as { px?: string; data?: { type?: unknown } } | null, px = d?.px;
    if (!s) return;
    if (px === "ack") s.ack = true; else if (px === "violation") s.refused++;
    // what an applet's frame says of its run: it drew, or it stopped and why (applet/report.ts)
    const own = px === "msg" ? d?.data : d;
    if (own && typeof own === "object" && (own as { type?: unknown }).type === "applet-report") {
      const said = (own as { uni?: unknown }).uni === 1 ? (own as { report?: { status?: unknown; message?: unknown } }).report : null;
      // (one the app would refuse says nothing: a malformed "ok" isn't a drawn applet)
      if (said?.status === "ok" || said?.status === "error") s.reports.push({ status: said.status, message: typeof said.message === "string" ? cut(said.message) : said.status === "ok" ? "" : "it didn't say why" });
      else logs.push("an applet's report of another shape");
    }
  });
  const warn = console.warn;
  console.warn = (...a: unknown[]) => { logs.push(cut(a.map(String).join(" "))); warn(...a); };
  addEventListener("securitypolicyviolation", (e) => logs.push(cut(`refused ${e.effectiveDirective} ${e.blockedURI}`)));
  /** The self-test's kept result, its mode read as the app reads it (selftest/gate.ts): an older one has none. */
  const result = (raw: string | null): { mode: string } | null => {
    if (raw === null) return null;
    try {
      const { mode = "sealed", ...rest } = JSON.parse(raw) as Record<string, unknown>;
      if (["platform", "passedAt", "appVersion", "userAgent"].every((k) => rest[k] && typeof rest[k] === "string") && (mode === "sealed" || mode === "approved-code")) return { ...rest, mode };
    } catch { /* not one the app can read either */ }
    return { mode: "unreadable" };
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
export default (env: unknown) => mergeConfig((typeof app === "function" ? (app as (e: unknown) => UserConfig)(env) : app) as UserConfig, { plugins: [smoke] });
