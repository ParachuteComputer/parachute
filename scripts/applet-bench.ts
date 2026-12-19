// The applet bench for an agent (docs/BENCH.md): render one applet file in the app's sealed frame, on a vault in
// memory, across looks, screens and vaults, in headless Chromium, and say what broke.
//   npm run bench -- <path/to/applet.tsx> [--manifest <path/to/manifest.json>] [--themes light,dark,daylight]
//     [--viewports phone,tablet,daylight,desktop] [--states empty,sample,refused] [--shots <dir>] [--json] [--no-build]
// The record comes from --manifest, else <stem>.json beside the file, else a plain one (read, create and update in
// Notes/). Its own files (./name, ./name.css) are read from the folder <stem>/ beside it, as scripts/check-applet.ts
// reads them. Exit 0 when every cell is clean, 1 when any isn't, 2 when it couldn't run.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { chromium } from "@playwright/test";
import { preview } from "vite";
import { allCells, contextOptions, runCell, STATE_NAMES, THEME_NAMES, VIEWPORT_NAMES, type Cell, type CellResult } from "../bench/cells.ts";
import { defaultManifest } from "../bench/names.ts";
import type { BenchApplet } from "../bench/applets.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CONFIG = join(ROOT, "vite.bench.config.ts");
const OUT = join(ROOT, "dist-bench");

const usage = "Usage: npm run bench -- <applet.tsx|.jsx> [--manifest <file.json>] [--themes a,b] [--viewports a,b] [--states a,b] [--shots <dir>] [--json] [--no-build]";
const die = (why: string): never => { console.error(why); process.exit(2); };

const argv = process.argv.slice(2).filter((a) => a !== "--");
const opt = (name: string) => { const i = argv.indexOf(`--${name}`); if (i < 0) return null; const v = argv[i + 1]; if (!v || v.startsWith("--")) die(`--${name} needs a value\n${usage}`); argv.splice(i, 2); return v; };
const flag = (name: string) => { const i = argv.indexOf(`--${name}`); if (i < 0) return false; argv.splice(i, 1); return true; };
const list = <T extends string>(name: string, all: readonly T[]): readonly T[] => {
  const v = opt(name);
  if (!v) return all;
  const picked = v.split(",").map((s) => s.trim()).filter(Boolean);
  const bad = picked.filter((p) => !(all as readonly string[]).includes(p));
  if (bad.length || !picked.length) die(`--${name}: ${bad.join(", ") || "none"} isn't one of ${all.join(", ")}`);
  return picked as T[];
};

const manifestPath = opt("manifest");
const themes = list("themes", THEME_NAMES);
const viewports = list("viewports", VIEWPORT_NAMES);
const states = list("states", STATE_NAMES);
const shots = opt("shots");
const asJson = flag("json");
const noBuild = flag("no-build");
const unknown = argv.filter((a) => a.startsWith("--"));
if (unknown.length) die(`Unknown option ${unknown.join(", ")}\n${usage}`);
if (argv.length !== 1) die(usage);

/** The applet as a vault would hold it: its code, its record, its own files. */
function readApplet(file: string): BenchApplet {
  const path = resolve(file);
  if (!existsSync(path)) die(`Not found: ${path}`);
  const ext = extname(path).slice(1);
  if (ext !== "tsx" && ext !== "jsx") die(`${path}: the bench runs TSX or JSX applets (an HTML applet runs as written: open it in the app)`);
  const stem = path.slice(0, -ext.length - 1);
  type Meta = { path?: unknown; types?: unknown; tags?: unknown; fields?: unknown };
  const isRecord = (m: Meta | null): boolean => !!m && typeof m === "object" && typeof m.path === "string" && !!m.fields && typeof m.fields === "object" && (Array.isArray(m.types) || Array.isArray(m.tags));
  let meta: Meta = defaultManifest(basename(stem));
  if (manifestPath) {
    const p = resolve(manifestPath);
    let m: Meta | null = null;
    try { m = JSON.parse(readFileSync(p, "utf8")); } catch (e) { die(`${p} isn't JSON: ${e instanceof Error ? e.message : e}`); }
    if (!isRecord(m)) die(`${p} isn't an applet record: it needs path, types (or tags) and fields, as applets/starter.json has`);
    meta = m!;
  } else if (existsSync(`${stem}.json`)) {
    // a .json beside it is its record only when it reads as one (it may be data the applet uses)
    let m: Meta | null = null;
    try { m = JSON.parse(readFileSync(`${stem}.json`, "utf8")); } catch { /* not JSON: not its record */ }
    if (isRecord(m)) meta = m!;
    else if (!asJson) console.error(`${stem}.json isn't an applet record (path, types or tags, fields): using a plain one`);
  }
  const files = existsSync(stem) && statSync(stem).isDirectory() ? readdirSync(stem).flatMap((f) => {
    const m = /^([a-z0-9][a-z0-9-]*)\.(tsx|jsx|css)$/.exec(f);
    return m ? [{ name: m[1], extension: m[2] as "tsx" | "jsx" | "css", body: readFileSync(join(stem, f), "utf8") }] : [];
  }) : [];
  return { path: meta.path as string, extension: ext as "tsx" | "jsx", ...(Array.isArray(meta.types) ? { types: meta.types as string[] } : {}), ...(Array.isArray(meta.tags) ? { tags: meta.tags as string[] } : {}),
    fields: meta.fields as Record<string, unknown>, body: readFileSync(path, "utf8"), ...(files.length ? { files } : {}) };
}

/** The newest change under the bench's sources: the build is made again when it is older. */
function newest(dir: string): number {
  let t = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name.startsWith(".")) continue;
    const p = join(dir, e.name);
    t = Math.max(t, e.isDirectory() ? newest(p) : statSync(p).mtimeMs);
  }
  return t;
}

const freePort = () => new Promise<number>((ok, no) => { const s = createServer(); s.once("error", no); s.listen(0, "127.0.0.1", () => { const a = s.address(); s.close(() => ok(typeof a === "object" && a ? a.port : 0)); }); });

async function main() {
  const applet = readApplet(argv[0]);
  const built = existsSync(join(OUT, "index.html")) ? statSync(join(OUT, "index.html")).mtimeMs : 0;
  // everything the page is built from: its code, the app's, the old WebView's model, the page's policy and the build's config
  const sources = Math.max(...["bench", "src", "applets", "packages/surface-render/src"].map((d) => newest(join(ROOT, d))),
    ...[CONFIG, "vite.config.ts", "e2e/oldwebview.ts", "src-tauri/tauri.conf.json", "package.json", "package-lock.json"].map((f) => statSync(resolve(ROOT, f)).mtimeMs));
  if (!built || (!noBuild && built < sources)) {
    if (!asJson) console.error("Building the bench page…");
    // in its own process, as the matrix builds it: this one runs under vite-node, whose NODE_ENV would build React's dev kit
    const env = { ...process.env, NODE_ENV: "production" };
    const b = spawnSync(process.execPath, [join(ROOT, "node_modules/vite/bin/vite.js"), "build", "-c", CONFIG, "--logLevel", "error"], { cwd: ROOT, env, stdio: ["ignore", "ignore", "inherit"] });
    if (b.status !== 0) die("The bench page didn't build (vite build -c vite.bench.config.ts)");
  }
  const port = await freePort();
  const server = await preview({ configFile: CONFIG, logLevel: "error", preview: { port, strictPort: true, host: "127.0.0.1" } });
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  const browser = await chromium.launch(executablePath ? { executablePath } : undefined);
  const cells = allCells(themes, viewports, states);
  if (shots) mkdirSync(resolve(shots), { recursive: true });
  const results: CellResult[] = new Array(cells.length);
  try {
    let next = 0;
    const worker = async () => {
      while (next < cells.length) {
        const k = next++, c: Cell = cells[k];
        const context = await browser.newContext({ baseURL: `http://127.0.0.1:${port}/`, ...contextOptions(c.viewport) });
        const page = await context.newPage();
        try {
          results[k] = await runCell(page, "custom", c, { applet, ...(shots ? { screenshot: join(resolve(shots), `${c.theme}-${c.viewport}-${c.state}.png`) } : {}) });
        } catch (e) {
          const why = e instanceof Error ? e.message.split("\n")[0] : String(e);
          results[k] = { ...c, ok: false, problems: [`the bench couldn't finish: ${why}`], errors: [why], cspViolations: [], horizontalOverflow: false };
        } finally { await context.close(); }
        if (!asJson) { const r = results[k]; console.error(`${r.ok ? "ok  " : "FAIL"} ${c.theme} · ${c.viewport} · ${c.state}${r.ok ? "" : `: ${r.problems.join("; ")}`}`); }
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, cells.length) }, worker));
  } finally {
    await browser.close();
    await new Promise<void>((done) => server.httpServer.close(() => done()));
  }
  const failed = results.filter((r) => !r.ok).length;
  const report = { ok: failed === 0, applet: resolve(argv[0]), summary: { cells: results.length, passed: results.length - failed, failed },
    cells: results.map(({ status, ...r }) => ({ ...r, ...(status?.misses?.length ? { misses: status.misses } : {}), ...(status?.consoleErrors?.length ? { consoleErrors: status.consoleErrors } : {}) })) };
  if (asJson) console.log(JSON.stringify(report, null, 2));
  else console.log(report.ok ? `OK: ${report.summary.passed} of ${report.summary.cells} cells clean` : `FAILED: ${failed} of ${report.summary.cells} cells`);
  process.exit(report.ok ? 0 : 1);
}

main().catch((e) => die(`The bench couldn't run: ${e instanceof Error ? e.stack ?? e.message : String(e)}`));
