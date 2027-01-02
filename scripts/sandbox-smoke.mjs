#!/usr/bin/env node
// Does this platform's webview run the app's frames through the sandbox proxy? (docs/design/PR4-PLATFORM-CHECKS.md)
// Starts the real shell on a page that reports to this script, and passes when the self-test ran through the proxy and
// an applet's frame (Parts) then loaded there, said it drew, and never had a srcdoc.
//   node scripts/sandbox-smoke.mjs dev     `tauri dev` as it is: Vite's page, the proxy Vite serves (Linux, macOS, Windows)
//   node scripts/sandbox-smoke.mjs built   a debug build on the release protocol, the proxy the shell serves (the same three)
//   node scripts/sandbox-smoke.mjs wait    only listens, for an app built with `--config "$(node scripts/sandbox-smoke.mjs config)"`
//                                          and started by hand (an Android or iOS device; see the doc)
// It needs a display. On Linux, dev and built give the app a throwaway home and no D-Bus, so no data or key store of the real
// app's is touched. macOS and Windows keep both by the program's name, whatever we set: there it runs in CI or on a test
// account, and only when told so (SMOKE_TEST_ACCOUNT=yes).
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const PORT = 1422; // the page is built knowing it (sandbox-smoke.vite.ts)
const MINUTES = Number(process.env.SMOKE_MINUTES || 45); // a first build is in it
const mode = process.argv[2];
if (!["dev", "built", "wait", "config"].includes(mode)) { console.error("usage: node scripts/sandbox-smoke.mjs dev | built | wait | config"); process.exit(2); }
if ((mode === "dev" || mode === "built") && process.platform !== "linux" && process.env.CI !== "true" && process.env.SMOKE_TEST_ACCOUNT !== "yes") {
  console.error("This starts Parachute on this account's own key store and web data, and clears the latter. On a test account, set SMOKE_TEST_ACCOUNT=yes."); process.exit(2);
}
const own = { identifier: "computer.parachute.smoke" };
const built = { build: { beforeBuildCommand: "npx vite build --config scripts/sandbox-smoke.vite.ts --outDir dist-smoke", frontendDist: "../dist-smoke" } };
if (mode === "config") { console.log(JSON.stringify(built)); process.exit(0); }

let last = null, wake = () => {};
const server = createServer((req, res) => {
  let body = ""; req.on("data", (c) => { body += c; });
  req.on("end", () => { res.end(); try { last = JSON.parse(body); } catch { return; } wake(); });
});
await new Promise((ok, no) => server.once("error", no).listen(PORT, "127.0.0.1", ok));

const home = process.platform === "linux" && mode !== "wait" ? mkdtempSync(join(tmpdir(), "sandbox-smoke-")) : null;
if (home) process.on("exit", () => rmSync(home, { recursive: true, force: true, maxRetries: 5 }));
const apart = home ? { XDG_DATA_HOME: join(home, "data"), XDG_CONFIG_HOME: join(home, "config"), XDG_CACHE_HOME: join(home, "cache"), DBUS_SESSION_BUS_ADDRESS: "unix:path=/nonexistent" } : {};
// the CLI by its own file, with no shell between: cmd.exe would take the quotes out of --config's JSON
const TAURI = fileURLToPath(new URL("../node_modules/@tauri-apps/cli/tauri.js", import.meta.url));

// in a process group of its own, so what it started (Vite, the app) ends with it and nothing else does
const group = process.platform !== "win32";
let child = null, ended = null;
const start = (cmd, args) => {
  ended = null;
  child = spawn(cmd, args, { stdio: "inherit", detached: group, env: { ...process.env, ...apart } });
  const mine = child;
  return new Promise((r) => mine.on("exit", (code, signal) => { if (child === mine) ended = signal ?? code; r(code); wake(); }));
};
const stop = () => {
  if (!child?.pid) return;
  try { if (group) process.kill(-child.pid, "SIGTERM"); else spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"]); } catch { /* gone */ }
};
for (const s of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(s, () => { stop(); process.exit(1); });

const PROXY = /^(http:\/\/127\.0\.0\.1:[1-9]\d{0,4})\/sandbox\.html\?shell=(.+)$/;
/** What stopped Parts, as it said. */
const partsStopped = (r) => r.frames.filter((f) => f.title === "Parts").flatMap((f) => f.reports).filter((x) => x?.status === "error").map((x) => x.message);
/** The dev server's own fault, with or without the proxy: its applet kit is a development build without its JSX runtime. */
const DEV_KIT = "it imports react/jsx-runtime, and an applet can import only";
/** What is still missing, from the page's last report. */
function missing(r) {
  if (!r) return ["the page hasn't reported"];
  const out = [], probes = r.frames.filter((f) => f.title === "Applet self-test"), parts = r.frames.filter((f) => f.title === "Parts");
  const through = (f) => !f.srcdoc && PROXY.exec(f.src ?? "")?.[2] === encodeURIComponent(r.page);
  if (mode === "dev" ? r.page !== "http://localhost:1420" : !/^(?:tauri:\/\/localhost|https:\/\/tauri\.localhost)$/.test(r.page)) out.push(`the page is at ${r.page}`);
  if (!["sealed", "approved-code"].includes(r.kept?.mode)) out.push(`the self-test's result is ${r.kept?.mode ?? "not in"}`);
  // the main stage and the four navigations, each refused by the proxy's own page
  if (probes.filter((f) => through(f) && f.ack).length < 5) out.push("not every self-test stage ran through the proxy");
  if (probes.filter((f) => through(f) && f.refused).length < 4) out.push("the proxy didn't refuse four navigations");
  if (!parts.some((f) => through(f) && f.ack && f.said)) out.push("Parts hasn't run through the proxy");
  if (parts.some((f) => f.srcdoc)) out.push("Parts ran as srcdoc");
  const stopped = partsStopped(r);
  if (!stopped.length && !parts.some((f) => f.reports.some((x) => x?.status === "ok"))) out.push("Parts hasn't said it drew");
  // (WebKit says only "Script error." of the kit's own throw, before the loader says what is missing)
  const known = mode === "dev" && stopped.some((m) => m.startsWith(DEV_KIT)) && stopped.every((m) => m.startsWith(DEV_KIT) || m === "Script error.");
  if (stopped.length && !known) out.push(`Parts stopped: ${stopped.join(" / ")}`);
  if (mode === "dev") {
    const told = process.env.PARACHUTE_SANDBOX_ORIGIN || readFileSync(new URL("../src-tauri/dev-sandbox-origin.txt", import.meta.url), "utf8").trim();
    if (r.frames.some((f) => through(f) && PROXY.exec(f.src)[1] !== told)) out.push(`the proxy isn't at ${told}`);
  }
  return out;
}

if (mode === "dev") {
  const conf = JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8"));
  void start(process.execPath, [TAURI, "dev", "--no-watch", "--config", JSON.stringify({ ...own, build: { beforeDevCommand: `${conf.build.beforeDevCommand} -- --config scripts/sandbox-smoke.vite.ts` } })]);
} else if (mode === "built") {
  if (await start(process.execPath, [TAURI, "build", "--debug", "--no-bundle", "--config", JSON.stringify({ ...own, ...built })])) process.exit(1);
  const dir = join(process.env.CARGO_TARGET_DIR || "src-tauri/target", "debug");
  const bin = ["parachute-app", "parachute", "Parachute", "parachute.exe", "Parachute.exe"].map((n) => join(dir, n)).find(existsSync);
  if (!bin) { console.error(`FAIL: no app in ${dir}`); process.exit(1); }
  void start(bin, []);
}
const until = Date.now() + MINUTES * 60_000;
let since = 0;
while (missing(last).length && ended === null && Date.now() < until) {
  // once the page is up, a minute and a half is more than the self-test's own bounds
  if (last) { since ||= Date.now(); if (Date.now() - since > 90_000) break; }
  await new Promise((r) => { wake = r; setTimeout(r, 2000); });
}
stop();
const left = missing(last);
console.log(JSON.stringify(last, null, 1));
if (left.length) { console.error(`FAIL (${mode}): ${left.join("; ")}${ended !== null ? ` (it exited: ${ended})` : ""}`); process.exit(1); }
if (partsStopped(last).length) console.log(`NOTE: Parts ran through the proxy, and then stopped itself: ${partsStopped(last).join(" / ")}`);
console.log(`PASS (${mode}): ${last.page}, ${last.kept.mode}, Parts through ${last.frames.find((f) => f.title === "Parts").src}`);
process.exit(0);
