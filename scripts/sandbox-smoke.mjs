#!/usr/bin/env node
// Does this platform's webview run the app's frames through the sandbox proxy? (docs/design/PR4-PLATFORM-CHECKS.md)
// Starts the real shell on a page that reports to this script, and passes when the self-test ran through the proxy and
// an applet's frame (Parts) then loaded there, said it drew, and never had a srcdoc.
//   node scripts/sandbox-smoke.mjs dev     `tauri dev` as it is: Vite's page, the proxy Vite serves (Linux, macOS, Windows)
//   node scripts/sandbox-smoke.mjs built   a debug build on the release protocol, the proxy the shell serves (the same three)
//   node scripts/sandbox-smoke.mjs wait    only listens, for an app built with `--config "$(node scripts/sandbox-smoke.mjs config)"`
//                                          and started by hand (an Android or iOS device; see the doc). Set one SMOKE_TOKEN
//                                          (16 or more letters and digits, new each time) for the build and for this
// The page knows this run's token, and a report counts only with it. SMOKE_MINUTES (45) is for the whole run, the build in it.
// It needs a display. On Linux, dev and built give the app a throwaway home and no D-Bus, so no data or key store of the real
// app's is touched. macOS and Windows keep both by the program's name, whatever we set: there it runs in CI or on a test
// account, and only when told so (SMOKE_TEST_ACCOUNT=yes).
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const stopHere = (why) => { console.error(why); process.exit(2); };
const mode = process.argv[2];
if (!["dev", "built", "wait", "config"].includes(mode)) stopHere("usage: node scripts/sandbox-smoke.mjs dev | built | wait | config");
const own = { identifier: "computer.parachute.smoke" };
const built = { build: { beforeBuildCommand: "npx vite build --config scripts/sandbox-smoke.vite.ts --outDir dist-smoke", frontendDist: "../dist-smoke" } };
if (mode === "config") { console.log(JSON.stringify(built)); process.exit(0); }
if (mode !== "wait" && process.platform !== "linux" && process.env.CI !== "true" && process.env.SMOKE_TEST_ACCOUNT !== "yes")
  stopHere("This starts Parachute on this account's own key store and web data. On a test account, set SMOKE_TEST_ACCOUNT=yes.");
const MINUTES = Number(process.env.SMOKE_MINUTES || 45);
if (!(MINUTES > 0 && MINUTES <= 1440)) stopHere("SMOKE_MINUTES is a number of minutes, up to 1440");
const PORT = Number(process.env.SMOKE_PORT || 1422); // the page is built knowing it, and the token (sandbox-smoke.vite.ts)
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) stopHere("SMOKE_PORT is a port, 1 to 65535");
const TOKEN = mode === "wait" ? process.env.SMOKE_TOKEN ?? "" : randomBytes(16).toString("hex");
if (!/^[A-Za-z0-9]{16,128}$/.test(TOKEN)) stopHere("wait needs the SMOKE_TOKEN the app was built with: 16 or more letters and digits");

const home = process.platform === "linux" && mode !== "wait" ? mkdtempSync(join(tmpdir(), "sandbox-smoke-")) : null;
const apart = home ? { XDG_DATA_HOME: join(home, "data"), XDG_CONFIG_HOME: join(home, "config"), XDG_CACHE_HOME: join(home, "cache"), DBUS_SESSION_BUS_ADDRESS: "unix:path=/nonexistent" } : {};
// the CLI by its own file, with no shell between: cmd.exe would take the quotes out of --config's JSON
const TAURI = fileURLToPath(new URL("../node_modules/@tauri-apps/cli/tauri.js", import.meta.url));

// in a process group of its own, so what it started (the compiler, Vite, the app) ends with it and nothing else does
const group = process.platform !== "win32";
let child = null;
/** Starts it, and says how it ended: its exit code, or the signal or error that stopped it. */
const start = (cmd, args) => new Promise((ended) => {
  child = spawn(cmd, args, { stdio: "inherit", detached: group, env: { ...process.env, ...apart, SMOKE_TOKEN: TOKEN, SMOKE_PORT: String(PORT) } });
  child.on("error", (e) => ended(e.message)).on("exit", (code, signal) => ended(signal ?? code));
});
/** Sends the group a signal; false once nobody is left in it. */
const signal = (s) => { try { process.kill(-child.pid, s); return true; } catch { return false; } };
async function stop() {
  if (!child?.pid) return;
  if (!group) { spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"]); return; }
  signal("SIGTERM");
  for (let i = 0; i < 50 && signal(0); i++) await new Promise((r) => setTimeout(r, 100));
}
process.on("exit", () => {
  if (group && child?.pid) signal("SIGKILL"); // what outlived stop()
  if (home) rmSync(home, { recursive: true, force: true, maxRetries: 5 });
});

let last = null, over = false;
/** The run's one end: everything it started is stopped first. */
async function finish(failed) {
  if (over) return;
  over = true;
  await stop();
  console.log(JSON.stringify(last, null, 1));
  if (failed) console.error(`FAIL (${mode}): ${failed}`);
  else console.log(`PASS (${mode}): ${last.page}, ${last.kept.mode}, Parts through ${last.frames.find((f) => f.title === "Parts").src}`);
  process.exit(failed ? 1 : 0);
}
const fail = (why) => void finish([why, ...missing(last)].join("; "));
for (const s of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(s, () => { if (over) process.exit(1); fail(`stopped by ${s}`); });
setTimeout(() => fail(`not done in ${MINUTES} minutes`), MINUTES * 60_000);

const PROXY = /^(http:\/\/127\.0\.0\.1:[1-9]\d{0,4})\/sandbox\.html\?shell=(.+)$/;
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
  if (!parts.some((f) => through(f) && f.ack && f.reports.some((x) => x.status === "ok"))) out.push("Parts hasn't drawn through the proxy");
  if (parts.some((f) => f.srcdoc)) out.push("Parts ran as srcdoc");
  const stopped = parts.flatMap((f) => f.reports).filter((x) => x.status !== "ok");
  if (stopped.length) out.push(`Parts stopped: ${stopped.map((x) => x.message).join(" / ")}`);
  if (mode === "dev") {
    const told = process.env.PARACHUTE_SANDBOX_ORIGIN || readFileSync(new URL("../src-tauri/dev-sandbox-origin.txt", import.meta.url), "utf8").trim();
    if (r.frames.some((f) => through(f) && PROXY.exec(f.src)[1] !== told)) out.push(`the proxy isn't at ${told}`);
  }
  return out;
}

const is = (x, kinds) => !!x && typeof x === "object" && Object.entries(kinds).every(([k, kind]) => typeof x[k] === kind);
const all = (x, each) => Array.isArray(x) && x.every(each);
/** Whether it is a report as sandbox-smoke.vite.ts sends it. (A page with half a character in it has no URL form.) */
const isReport = (r) => is(r, { page: "string", agent: "string", at: "string", taken: "boolean" }) && r.page.isWellFormed()
  && (r.kept === null || is(r.kept, { mode: "string" })) && all(r.logs, (l) => typeof l === "string")
  && all(r.frames, (f) => is(f, { title: "string", srcdoc: "boolean", ack: "boolean", refused: "number" }) && (f.src === null || typeof f.src === "string")
    && all(f.reports, (x) => is(x, { status: "string", message: "string" })));
const MAX_REPORT = 64 * 1024;
function heard(body) {
  let r = null;
  try { r = JSON.parse(body); } catch { /* not a report */ }
  if (!isReport(r)) return fail("the page sent something that isn't a report");
  if (over) return;
  // once the page is up, a minute and a half is more than the self-test's own bounds
  if (!last) setTimeout(() => fail("90 seconds after the page came up"), 90_000);
  last = r;
  if (r.taken) fail("this app already has a vault of its own, which the check leaves alone: run it where the app is new");
  else if (!missing(r).length) void finish();
}
const server = createServer((req, res) => {
  // only this run's page knows the token; anyone else's request changes nothing
  if (req.method !== "POST" || req.url !== `/report?token=${TOKEN}`) { res.writeHead(404, { connection: "close" }).end(); return; }
  const chunks = []; let size = 0;
  req.on("error", () => { /* it went away midway: no report */ });
  req.on("data", (c) => {
    size += c.length;
    if (size <= MAX_REPORT) { chunks.push(c); return; }
    req.destroy(); fail("the page's report is over 64 KB");
  });
  req.on("end", () => { res.end(); heard(Buffer.concat(chunks).toString("utf8")); });
});
await new Promise((ok, no) => server.once("error", no).listen(PORT, "127.0.0.1", ok));

if (mode === "dev") {
  const conf = JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8"));
  const how = await start(process.execPath, [TAURI, "dev", "--no-watch", "--config", JSON.stringify({ ...own, build: { beforeDevCommand: `${conf.build.beforeDevCommand} -- --config scripts/sandbox-smoke.vite.ts` } })]);
  fail(`tauri dev ended (${how})`);
} else if (mode === "built") {
  const how = await start(process.execPath, [TAURI, "build", "--debug", "--no-bundle", "--config", JSON.stringify({ ...own, ...built })]);
  const dir = join(process.env.CARGO_TARGET_DIR || "src-tauri/target", "debug");
  const bin = ["parachute-app", "parachute", "Parachute", "parachute.exe", "Parachute.exe"].map((n) => join(dir, n)).find(existsSync);
  if (how !== 0) fail(`the build ended (${how})`);
  else if (!bin) fail(`no app in ${dir}`);
  else if (!over) fail(`the app ended (${await start(bin, [])})`);
}
