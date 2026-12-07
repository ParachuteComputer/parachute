#!/usr/bin/env node
// Can a page from another origin, loaded in the desktop app, call the app's commands? (T-576)
// Runs the real shell (a debug build, which loads the app from http://localhost:1420) against two throwaway servers:
// the "app" on localhost:1420 (the app's own origin in a debug build) and a "hub" on http://127.0.0.1:<port>.
//  1. The app's page calls app_version, then opens the hub's page as the app does (src/vault/hubPage.ts): in the hub's
//     window (`hub_window_open`), going to /hub-window itself, or in its own window when the shell has no hub window.
//  2. The hub's page tries app and plugin commands, then sends the person back (the sign-in's loopback return).
//  3. The app's page where it lands says whether the hub's window is still open, then loads the hub's page in the app's
//     own window (a link or a redirect could), which tries the commands again.
// Every probe is chosen to stop before it touches anything: saved_get with a subject no applet has, key_sign_in and
// hub_sharing_tool with a hub address that isn't one, key_backup on a home with no key. An answer from the command ("bad_hub"…) means the page reached
// it; "not allowed" means Tauri's ACL refused it first.
//   node scripts/desktop-ipc.mjs <path to the debug binary> [--expect window|refused|reached]   (default: window)
// refused: no hub page reached a command. window: that, and the desktop flow of src-tauri/src/hubwindow.rs (the hub's
// page in a hub window, the app's window on /hub-window meanwhile, the return in the app's window in that screen's
// place, the hub's window closed).
// It needs a display: run it under xvfb-run, or with GDK_BACKEND=broadway and a broadwayd. The app's data goes to a
// throwaway home; D-Bus is cut off, so no key store on the machine is read.
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [bin, ...rest] = process.argv.slice(2);
const expect = rest.includes("--expect") ? rest[rest.indexOf("--expect") + 1] : "window";
if (!bin || !["window", "refused", "reached"].includes(expect)) {
  console.error("usage: node scripts/desktop-ipc.mjs <binary> [--expect window|refused|reached]"); process.exit(2);
}

const probes = [
  ["app_version", {}],
  ["webview_runtime", {}],
  ["saved_get", { subject: "!" }],
  ["key_sign_in", { hub: "not a hub", next: "/" }],
  // the recovery key (T-570): the throwaway home holds no key, so a page that reached it would hear "no_key"
  ["key_backup", { passcode: null }],
  ["hub_sharing_tool", { hub: "not a hub", tool: "x", args: {} }],
  ["plugin:opener|open_url", { url: "about:blank" }],
];
const RETURN = "http://127.0.0.1:47219/oauth/callback?code=probe&state=s";

// what each page runs; `report` posts to the page's own server
const head = `<!doctype html><meta charset="utf-8"><body><script>
const T = window.__TAURI_INTERNALS__;
const label = () => T && T.metadata && T.metadata.currentWebview ? T.metadata.currentWebview.label : null;
const report = (r) => fetch("/report", { method: "POST", body: JSON.stringify({ href: location.href, label: label(), ...r }) });
async function probe(cmds) {
  const results = {};
  for (const [cmd, args] of cmds) {
    if (!T) { results[cmd] = { err: "no __TAURI_INTERNALS__" }; continue; }
    try { results[cmd] = { ok: await Promise.race([T.invoke(cmd, args), new Promise((_, no) => setTimeout(() => no("no answer in 5s"), 5000))]) }; }
    catch (e) { results[cmd] = { err: typeof e === "string" ? e : JSON.stringify(e) }; }
  }
  return results;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
`;
const appPage = (hub) => `${head}(async () => {
  await report({ where: "app", results: await probe(${JSON.stringify(probes.slice(0, 1))}) });
  const url = "${hub}/hub";
  const opened = await T.invoke("hub_window_open", { url }).catch(() => false);
  location.assign(opened ? "/hub-window?at=" + encodeURIComponent("${hub}") : url);
})()</script>`;
const hubPage = `${head}(async () => {
  await report({ where: "hub", results: await probe(${JSON.stringify(probes)}) });
  // (the app's window has two seconds to say where it is first)
  if (!location.search.includes("in=main")) { await sleep(2000); location.href = "${RETURN}"; }
})()</script>`;
const landed = (where, hub) => `${head}(async () => {
  await sleep(${where === "back" ? 1000 : 0});
  const hubOpen = await T.invoke("hub_window_show").catch((e) => String(e));
  await report({ where: "${where}", hubOpen, depth: history.length });
  ${where === "back" ? `location.href = "${hub}/hub?in=main";` : ""}
})()</script>`;

const reports = [];
let done;
const finished = new Promise((r) => { done = r; });
function server(port, page, host = "127.0.0.1") {
  return new Promise((ok, no) => {
    const s = createServer((req, res) => {
      if (req.method === "POST" && req.url === "/report") {
        let body = ""; req.on("data", (c) => { body += c; });
        req.on("end", () => {
          const r = JSON.parse(body); reports.push(r); console.log(JSON.stringify(r, null, 2)); res.end("ok");
          if (r.where === "hub" && r.href.includes("in=main")) done("ok");
        });
        return;
      }
      res.setHeader("content-type", "text/html");
      res.end(page(req.url));
    }).on("error", no).listen(port, host, () => ok(s));
  });
}
const hub = await server(0, () => hubPage);
const hubAt = `http://127.0.0.1:${hub.address().port}`;
const app = (url) => url.startsWith("/hub-window") ? landed("waiting", hubAt) : url.startsWith("/oauth/callback") ? landed("back", hubAt) : appPage(hubAt);
// the shell asks for localhost:1420, which may be [::1] first: both are this script's, or it stops (a dev server left
// running there would answer instead)
const app4 = await server(1420, app).catch((e) => { console.error(`FAIL: 127.0.0.1:1420 is taken (${e.code}): stop the dev server`); process.exit(2); });
const app6 = await server(1420, app, "::1").catch((e) => {
  if (e.code === "EADDRINUSE") { console.error("FAIL: [::1]:1420 is taken: stop the dev server"); process.exit(2); }
  return null; // no IPv6 loopback here: localhost is 127.0.0.1
});

const home = mkdtempSync(join(tmpdir(), "desktop-ipc-"));
const env = { ...process.env, HOME: home, XDG_DATA_HOME: join(home, "data"), XDG_CONFIG_HOME: join(home, "config"), XDG_CACHE_HOME: join(home, "cache"),
  DBUS_SESSION_BUS_ADDRESS: "unix:path=/nonexistent", WEBKIT_DISABLE_COMPOSITING_MODE: "1" };
const shell = spawn(bin, [], { env, stdio: ["ignore", "inherit", "inherit"] });
const exited = new Promise((r) => shell.on("exit", (code, signal) => r({ code, signal })));
void exited.then(({ code, signal }) => done(`the shell exited (${signal ?? code}) before the end`));
const timeout = setTimeout(() => done("nothing came back in 60s"), 60000);
const how = await finished;
clearTimeout(timeout);
shell.kill();
await exited;
app4.close(); app6?.close(); hub.close();
rmSync(home, { recursive: true, force: true, maxRetries: 5 });
if (how !== "ok") { console.error(`FAIL: ${how}`); process.exit(1); }

const refused = (r) => r && "err" in r && /not allowed/i.test(r.err);
const local = reports.find((r) => r.where === "app");
const pages = reports.filter((r) => r.where === "hub");
const reached = pages.flatMap((p) => probes.filter(([cmd]) => !refused(p.results[cmd])).map(([cmd]) => `${cmd} (${p.label})`));
const waiting = reports.find((r) => r.where === "waiting");
const back = reports.find((r) => r.where === "back");
console.log(`\nthe app's own page: app_version -> ${JSON.stringify(local?.results.app_version)}`);
for (const p of pages) {
  const got = probes.filter(([c]) => !refused(p.results[c])).map(([c]) => c);
  console.log(`a hub page (${p.href}, webview ${p.label}): ${got.length ? `REACHED ${got.join(", ")}` : "every command refused"}`);
}
console.log(`the app's window meanwhile: ${waiting ? `${waiting.href} (hub window open: ${waiting.hubOpen})` : "(not on /hub-window)"}`);
console.log(`the sign-in came back to: ${back ? `${back.href} (hub window open: ${back.hubOpen})` : "(nothing)"}`);
const refusedAll = pages.length === 2 && !reached.length && local && "ok" in local.results.app_version;
const windowFlow = pages[0]?.label?.startsWith("hub-") && pages[1]?.label === "main" && waiting?.hubOpen === true
  && new URL(waiting.href).pathname === "/hub-window" && back && new URL(back.href).pathname === "/oauth/callback"
  && new URL(back.href).searchParams.get("code") === "probe" && back.hubOpen === false
  // the return took the "Signing in" screen's place in the history
  && back.depth === waiting.depth;
if (expect === "refused" && !refusedAll) process.exit(1);
if (expect === "window" && !(refusedAll && windowFlow)) { console.error("FAIL: the desktop hub-window flow didn't hold"); process.exit(1); }
if (expect === "reached" && !reached.length) process.exit(1);
