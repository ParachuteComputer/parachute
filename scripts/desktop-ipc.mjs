#!/usr/bin/env node
// Can a page from another origin, loaded in the desktop app, call the app's commands? (T-576)
// Runs the real shell (a debug build, which loads the app from http://localhost:1420) against two throwaway servers:
// the "app" on localhost:1420 (the app's own origin in a debug build) calls app_version, then sends the main webview to
// a "hub" page on http://127.0.0.1:<port>, which tries app and plugin commands and reports what each answered.
// Every probe is chosen to stop before it touches anything: saved_get with a subject no applet has, key_sign_in and
// hub_sharing_tool with a hub address that isn't one. An answer from the command ("bad_request", "bad_hub") means the
// page reached it; "not allowed" means Tauri's ACL refused it first.
//   node scripts/desktop-ipc.mjs <path to the debug binary> [--expect refused|reached]
// It needs a display: run it under xvfb-run, or with GDK_BACKEND=broadway and a broadwayd. The app's data goes to a
// throwaway home; D-Bus is cut off, so no key store on the machine is read.
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [bin, ...rest] = process.argv.slice(2);
const expect = rest.includes("--expect") ? rest[rest.indexOf("--expect") + 1] : null;
if (!bin) { console.error("usage: node scripts/desktop-ipc.mjs <binary> [--expect refused|reached]"); process.exit(2); }

const probes = [
  ["app_version", {}],
  ["webview_runtime", {}],
  ["saved_get", { subject: "!" }],
  ["key_sign_in", { hub: "not a hub", next: "/" }],
  ["hub_sharing_tool", { hub: "not a hub", tool: "x", args: {} }],
  ["plugin:opener|open_url", { url: "about:blank" }],
];
// the page's script: each probe in turn, then one report
const run = (where) => `<!doctype html><meta charset="utf-8"><title>${where}</title><body>${where}<script>
(async () => {
  const T = window.__TAURI_INTERNALS__;
  const out = { where: ${JSON.stringify(where)}, href: location.href, label: T && T.metadata && T.metadata.currentWebview ? T.metadata.currentWebview.label : null, internals: !!T, results: {} };
  for (const [cmd, args] of ${JSON.stringify(where === "app" ? probes.slice(0, 1) : probes)}) {
    if (!T) { out.results[cmd] = "no __TAURI_INTERNALS__"; continue; }
    try { out.results[cmd] = { ok: await Promise.race([T.invoke(cmd, args), new Promise((_, no) => setTimeout(() => no("no answer in 5s"), 5000))]) }; }
    catch (e) { out.results[cmd] = { err: typeof e === "string" ? e : JSON.stringify(e) }; }
  }
  await fetch("/report", { method: "POST", body: JSON.stringify(out) });
  ${where === "app" ? `location.href = "HUB/hub";` : ""}
})();
</script>`;

const reports = [];
let done;
const finished = new Promise((r) => { done = r; });
function server(port, page) {
  return new Promise((ok) => {
    const s = createServer((req, res) => {
      if (req.method === "POST" && req.url === "/report") {
        let body = ""; req.on("data", (c) => { body += c; });
        req.on("end", () => {
          const r = JSON.parse(body); reports.push(r); console.log(JSON.stringify(r, null, 2)); res.end("ok");
          // the app's window has a second or two to show where the hub's page went (a debug build answers slowly)
          if (r.where === "hub") setTimeout(done, 2000);
        });
        return;
      }
      res.setHeader("content-type", "text/html");
      // the app's window, once the hub's page has gone to a window of its own (src/views/HubWindow.tsx in the real app)
      if (req.url.startsWith("/hub-window")) { res.end(`<!doctype html><script>fetch("/report", { method: "POST", body: JSON.stringify({ where: "waiting", href: location.href }) })</script>`); return; }
      res.end(page());
    }).listen(port, "127.0.0.1", () => ok(s));
  });
}
const hub = await server(0, () => run("hub"));
const hubAt = `http://127.0.0.1:${hub.address().port}`;
const app = await server(1420, () => run("app").replace("HUB", hubAt));

const home = mkdtempSync(join(tmpdir(), "desktop-ipc-"));
const env = { ...process.env, HOME: home, XDG_DATA_HOME: join(home, "data"), XDG_CONFIG_HOME: join(home, "config"), XDG_CACHE_HOME: join(home, "cache"),
  DBUS_SESSION_BUS_ADDRESS: "unix:path=/nonexistent", WEBKIT_DISABLE_COMPOSITING_MODE: "1" };
const shell = spawn(bin, [], { env, stdio: ["ignore", "inherit", "inherit"] });
const timeout = setTimeout(() => { console.error("FAIL: no report from the hub page in 60s"); done(); }, 60000);
await finished;
clearTimeout(timeout);
shell.kill();
app.close(); hub.close();
rmSync(home, { recursive: true, force: true });

const page = reports.find((r) => r.where === "hub");
const local = reports.find((r) => r.where === "app");
if (!page) process.exit(1);
const refused = (r) => r && "err" in r && /not allowed/i.test(r.err);
const reached = probes.filter(([cmd]) => !refused(page.results[cmd])).map(([cmd]) => cmd);
console.log(`\nthe app's own page: app_version -> ${JSON.stringify(local?.results.app_version)}`);
console.log(`the hub page (${page.href}, webview ${page.label}): ${reached.length ? `REACHED ${reached.join(", ")}` : "every command refused"}`);
const waiting = reports.find((r) => r.where === "waiting");
console.log(`the app's window meanwhile: ${waiting ? waiting.href : "(no page of the app's reported)"}`);
if (expect === "refused" && (reached.length || !local || !("ok" in local.results.app_version))) process.exit(1);
if (expect === "reached" && !reached.length) process.exit(1);
