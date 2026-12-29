#!/usr/bin/env node
// Does the Linux app come back when WebKit's web process crashes? (src-tauri/src/recovery.rs)
// Runs the real shell (a debug build, which loads the app from http://localhost:1420) against a throwaway page there, and
// kills its WebKitWebProcess with SIGSEGV, as a crash does. The first time is before any page has come, the next two after:
// the page must load again at the address it was on, with one notice to show. The next crash must not reload it, and the
// app itself stays up.
//   node scripts/desktop-recovery.mjs <path to the debug binary>
// It needs a display: run it under xvfb-run, or with GDK_BACKEND=broadway and a broadwayd. The app's data goes to a
// throwaway home; D-Bus is cut off, so no key store on the machine is read.
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const RELOADS = 3; // recovery.rs MAX_RELOADS
const bin = process.argv[2];
if (!bin) { console.error("usage: node scripts/desktop-recovery.mjs <binary>"); process.exit(2); }

// the first load moves to /deep?at=1, as the app's router does; each load says where it is and what notice it was given
const page = `<!doctype html><meta charset="utf-8"><body><script>(async () => {
  if (location.pathname === "/") history.pushState(null, "", "/deep?at=1");
  const invoke = window.__TAURI_INTERNALS__.invoke;
  const notice = await invoke("renderer_reload_notice").catch((e) => "refused: " + e);
  const again = await invoke("renderer_reload_notice").catch((e) => "refused: " + e);
  await fetch("/report", { method: "POST", body: JSON.stringify({ at: location.pathname + location.search, notice, again }) });
})()</script>`;
const loads = [];
let wake = () => {};
let asked = 0; // the first request is never answered: the app is still waiting for its first page
const serve = (host) => new Promise((ok, no) => {
  const s = createServer((req, res) => {
    if (req.method !== "POST") { if (asked++ === 0) { wake(); return; } res.setHeader("content-type", "text/html"); res.end(page); return; }
    let body = ""; req.on("data", (c) => { body += c; });
    req.on("end", () => { loads.push(JSON.parse(body)); res.end("ok"); wake(); });
  }).on("error", no).listen(1420, host, () => ok(s));
});
const taken = (e) => { console.error(`FAIL: localhost:1420 is taken (${e.code}): stop the dev server`); process.exit(2); };
const servers = [await serve("127.0.0.1").catch(taken), await serve("::1").catch((e) => (e.code === "EADDRINUSE" ? taken(e) : null))];

const home = mkdtempSync(join(tmpdir(), "desktop-recovery-"));
const env = { ...process.env, HOME: home, XDG_DATA_HOME: join(home, "data"), XDG_CONFIG_HOME: join(home, "config"), XDG_CACHE_HOME: join(home, "cache"),
  DBUS_SESSION_BUS_ADDRESS: "unix:path=/nonexistent", WEBKIT_DISABLE_COMPOSITING_MODE: "1" };
const shell = spawn(bin, [], { env, stdio: ["ignore", "inherit", "inherit"] });
let gone = null;
const exited = new Promise((r) => shell.on("exit", (code, signal) => { gone = signal ?? code; r(); wake(); }));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function load(n, ms) {
  const until = Date.now() + ms;
  while (loads.length < n && gone === null && Date.now() < until) {
    await Promise.race([new Promise((r) => { wake = r; }), sleep(until - Date.now())]);
  }
  return loads[n - 1];
}
/** The shell's own live web process: only its descendants, never another app's. */
function webProcess() {
  const procs = readdirSync("/proc").filter((d) => /^\d+$/.test(d)).flatMap((pid) => {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      const [state, ppid] = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      return [{ pid: +pid, ppid: +ppid, state, name: stat.slice(stat.indexOf("(") + 1, stat.lastIndexOf(")")) }];
    } catch { return []; }
  });
  const under = (p) => { for (let at = p; at; at = procs.find((q) => q.pid === at.ppid)) if (at.ppid === shell.pid) return true; return false; };
  return procs.find((p) => p.name.startsWith("WebKitWebProces") && !"ZX".includes(p.state) && under(p))?.pid;
}
async function crash() {
  for (let i = 0; i < 50; i++, await sleep(100)) {
    const pid = webProcess();
    if (!pid) continue;
    // JavaScriptCore's own SIGSEGV handler takes the first one a kill sends and restores the default; the next one ends it
    process.kill(pid, "SIGSEGV");
    await sleep(300);
    try { process.kill(pid, "SIGSEGV"); } catch { /* the first was enough */ }
    return pid;
  }
  throw new Error("no WebKitWebProcess under the app");
}
const check = (ok, what) => { if (!ok) throw new Error(what); console.log(`ok: ${what}`); };

let failed = null;
try {
  for (let i = 0; i < 600 && !asked && gone === null; i++) await sleep(100);
  check(asked === 1, "the app asks for its page");
  for (let n = 1; n <= RELOADS; n++) {
    await crash();
    const back = await load(n, 20000);
    check(back && back.at === "/deep?at=1" && back.notice?.reason === "crashed" && back.notice.count === n && back.again === null,
      `crash ${n}: the page ${n === 1 ? "comes after all" : "is back where it was"}, with one notice (${JSON.stringify(back)})`);
  }
  const last = await crash();
  // (its core dump can take seconds, and only then does WebKit see it gone)
  for (let i = 0; i < 200 && [undefined, last].includes(webProcess()); i++) await sleep(100);
  await load(RELOADS + 1, 4000);
  check(loads.length === RELOADS, `crash ${RELOADS + 1}: not reloaded again`);
  const now = webProcess();
  check(gone === null && now && now !== last, "the app is still up, and shows its own page instead");
} catch (e) { failed = e.message; }
shell.kill();
await exited;
for (const s of servers) s?.close();
rmSync(home, { recursive: true, force: true, maxRetries: 5 });
if (failed) { console.error(`FAIL: ${failed}${gone !== null && !shell.killed ? ` (the app exited: ${gone})` : ""}`); process.exit(1); }
process.exit(0);
