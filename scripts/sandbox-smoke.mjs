#!/usr/bin/env node
// Does this platform's webview run the app's frames through the sandbox proxy? (docs/design/PR4-PLATFORM-CHECKS.md)
// Starts the real shell on a page that reports to this script, and passes when the self-test ran through the proxy and
// an applet's frame (Parts) then loaded there, said it drew, and never had a srcdoc.
//   node scripts/sandbox-smoke.mjs dev     `tauri dev` as it is: Vite's page, the proxy Vite serves (Linux, macOS, Windows)
//   node scripts/sandbox-smoke.mjs built   a debug build on the release protocol, the proxy the shell serves (the same three)
//   node scripts/sandbox-smoke.mjs wait    only listens, for an app built with `--config "$(node scripts/sandbox-smoke.mjs config)"`
//                                          and started by hand (an Android or iOS device; see the doc)
// It needs a display. dev and built give the app an identifier of its own, so its data isn't the real app's.
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";

const PORT = Number(process.env.SMOKE_PORT || 1422), MINUTES = Number(process.env.SMOKE_MINUTES || 20);
const mode = process.argv[2];
if (!["dev", "built", "wait", "config"].includes(mode)) { console.error("usage: node scripts/sandbox-smoke.mjs dev | built | wait | config"); process.exit(2); }
process.env.SMOKE_REPORT_TO = `http://127.0.0.1:${PORT}/report`;
const own = { identifier: "computer.parachute.smoke" };
const built = { build: { beforeBuildCommand: "npx vite build --config scripts/sandbox-smoke.vite.ts --outDir dist-smoke", frontendDist: "../dist-smoke" } };
if (mode === "config") { console.log(JSON.stringify(built)); process.exit(0); }

let last = null, wake = () => {};
const server = createServer((req, res) => {
  let body = ""; req.on("data", (c) => { body += c; });
  req.on("end", () => { res.end(); try { last = JSON.parse(body); } catch { return; } wake(); });
});
await new Promise((ok, no) => server.once("error", no).listen(PORT, "127.0.0.1", ok));

// in a process group of its own, so what it started (Vite, the app) ends with it and nothing else does
const group = process.platform !== "win32";
let child = null, ended = null;
const start = (cmd, args, env = {}) => {
  ended = null;
  child = spawn(cmd, args, { stdio: "inherit", detached: group, shell: process.platform === "win32", env: { ...process.env, ...env } });
  const mine = child;
  return new Promise((r) => mine.on("exit", (code, signal) => { if (child === mine) ended = signal ?? code; r(code); wake(); }));
};
const stop = () => {
  if (!child?.pid) return;
  try { if (group) process.kill(-child.pid, "SIGTERM"); else spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"]); } catch { /* gone */ }
};
process.on("SIGINT", () => { stop(); process.exit(130); });

const PROXY = /^(http:\/\/127\.0\.0\.1:[1-9]\d{0,4})\/sandbox\.html\?shell=(.+)$/;
/** Why Parts stopped, if it said so. */
const partsStopped = (r) => r.frames.filter((f) => f.title === "Parts").flatMap((f) => f.reports).find((x) => x?.status === "error")?.message ?? null;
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
  if (!stopped && !parts.some((f) => f.reports.some((x) => x?.status === "ok"))) out.push("Parts hasn't said it drew");
  // the dev server's applet kit is a development build without its JSX runtime, with or without the proxy: said, not failed on
  if (stopped && mode !== "dev") out.push(`Parts stopped: ${stopped}`);
  if (mode === "dev") {
    const told = process.env.PARACHUTE_SANDBOX_ORIGIN || readFileSync(new URL("../src-tauri/dev-sandbox-origin.txt", import.meta.url), "utf8").trim();
    if (r.frames.some((f) => through(f) && PROXY.exec(f.src)[1] !== told)) out.push(`the proxy isn't at ${told}`);
  }
  return out;
}

if (mode === "dev") {
  const conf = JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8"));
  void start("npx", ["tauri", "dev", "--no-watch", "--config", JSON.stringify({ ...own, build: { beforeDevCommand: `${conf.build.beforeDevCommand} -- --config scripts/sandbox-smoke.vite.ts` } })]);
} else if (mode === "built") {
  if (await start("npx", ["tauri", "build", "--debug", "--no-bundle", "--config", JSON.stringify({ ...own, ...built })])) process.exit(1);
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
if (partsStopped(last)) console.log(`NOTE: Parts ran through the proxy, and then stopped itself: ${partsStopped(last)}`);
console.log(`PASS (${mode}): ${last.page}, ${last.kept.mode}, Parts through ${last.frames.find((f) => f.title === "Parts").src}`);
process.exit(0);
