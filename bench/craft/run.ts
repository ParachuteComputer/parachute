// The craft run (T-1256): one of the five benchmark applets in bench/craft/applets/, on the applet bench (docs/BENCH.md)
// with a lived-in vault of its own kind, then its saves tried for real.
//   npx vite-node bench/craft/run.ts <name> [--shots <dir>] [--cells light:desktop,dark:desktop,daylight:phone] [--no-save] [--full] [--no-build]
// <name> is a file stem in bench/craft/applets/ (morning-dashboard, reading-shelf, habit-rhythm, budget-pulse,
// project-board). Its data comes from bench/craft/scenarios/<name>.ts: `seed(now)`, the records put into the bench's
// empty vault before the applet's first read, and `save(ctx)`, taps in the applet that must change the vault, checked
// by reading the vault back. The bench page and its gates are the bench's own (bench/cells.ts); this adds only data.
// Exit 0 when every cell is clean and every save landed, 1 when not, 2 when it couldn't run.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { chromium, type Page } from "@playwright/test";
import { preview } from "vite";
import { contextOptions, runCell, type BenchViewport } from "../cells.ts";
import type { BenchApplet } from "../applets.ts";
import type { BenchTheme } from "../main.ts";
import type { Scenario, SeedRecord, VaultRead } from "./scenario.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const CONFIG = join(ROOT, "vite.bench.config.ts");
const ORIGIN = "https://bench.invalid", API = `${ORIGIN}/vault/bench/api`;
const die = (why: string): never => { console.error(why); process.exit(2); };

const argv = process.argv.slice(2).filter((a) => a !== "--");
const opt = (n: string) => { const i = argv.indexOf(`--${n}`); if (i < 0) return null; const v = argv[i + 1]; argv.splice(i, 2); return v ?? die(`--${n} needs a value`); };
const shots = opt("shots");
const cellsArg = opt("cells") ?? "light:desktop,dark:desktop,daylight:phone";
const noSave = argv.includes("--no-save");
const noBuild = argv.includes("--no-build");
// --full: a second picture of each cell, the screen made as tall as the applet, so what is under the fold is seen too
const full = argv.includes("--full");
const name = argv.find((a) => !a.startsWith("--")) ?? die("Usage: npx vite-node bench/craft/run.ts <name> [--shots <dir>] [--cells theme:viewport,…] [--no-save]");

const stem = join(ROOT, "bench/craft/applets", name);
if (!existsSync(`${stem}.tsx`)) die(`Not found: ${stem}.tsx`);
const meta = JSON.parse(readFileSync(`${stem}.json`, "utf8"));
const applet: BenchApplet = { path: meta.path, extension: "tsx", types: meta.types, fields: meta.fields, body: readFileSync(`${stem}.tsx`, "utf8"),
  ...(existsSync(stem) && statSync(stem).isDirectory() ? { files: readdirSync(stem).flatMap((f) => { const m = /^([a-z0-9][a-z0-9-]*)\.(tsx|css)$/.exec(f); return m ? [{ name: m[1], extension: m[2] as "tsx" | "css", body: readFileSync(join(stem, f), "utf8") }] : []; }) } : {}) };
const scenario: Scenario = (await import(`./scenarios/${name}.ts`)).default;
const cells = cellsArg.split(",").map((c) => { const [theme, viewport] = c.split(":"); return { theme: theme as BenchTheme, viewport: viewport as BenchViewport }; });

/** Before the bench's own fetch is set (bench/main.ts sets `window.fetch` to its vault in memory), wrap it so the first
 *  call to the vault puts the seed in, through that same vault's API, before anything is read. */
const seedScript = (records: SeedRecord[]) => {
  let real = window.fetch, mine: typeof fetch | null = null;
  Object.defineProperty(window, "fetch", { configurable: true, get: () => mine ?? real, set(f: typeof fetch) {
    let seeded: Promise<unknown> | null = null;
    real = f;
    mine = ((input: RequestInfo | URL, init?: RequestInit) => {
      if (!String(input instanceof Request ? input.url : input).startsWith("https://bench.invalid/")) return f(input, init);
      seeded ??= f("https://bench.invalid/vault/bench/api/records", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ records }) })
        .then((r) => { if (!r.ok) throw new Error(`the seed was refused: ${r.status}`); });
      return seeded.then(() => f(input, init));
    }) as typeof fetch;
  } });
};

/** The vault as it is now, read through the bench page's own fetch (the vault in memory). */
const vaultOf = (page: Page): VaultRead => ({
  get: (path) => page.evaluate(async ([api, p]) => { const r = await fetch(`${api}/records/${encodeURIComponent(p)}`); return r.ok ? r.json() : null; }, [API, path] as const),
  list: (prefix) => page.evaluate(async ([api, p]) => (await fetch(`${api}/records?path_prefix=${encodeURIComponent(p)}&include_body=true`)).json(), [API, prefix] as const),
});

const freePort = () => new Promise<number>((ok, no) => { const s = createServer(); s.once("error", no); s.listen(0, "127.0.0.1", () => { const a = s.address(); s.close(() => ok(typeof a === "object" && a ? a.port : 0)); }); });

async function main() {
  // built fresh each run (a few seconds), so a changed kit is never judged by an old page; --no-build when it can't
  // have changed (several runs at once would race over dist-bench/)
  if (!noBuild || !existsSync(join(ROOT, "dist-bench/index.html"))) {
    const b = spawnSync(process.execPath, [join(ROOT, "node_modules/vite/bin/vite.js"), "build", "-c", CONFIG, "--logLevel", "error"], { cwd: ROOT, env: { ...process.env, NODE_ENV: "production" }, stdio: ["ignore", "ignore", "inherit"] });
    if (b.status !== 0) die("The bench page didn't build (vite build -c vite.bench.config.ts)");
  }
  const port = await freePort();
  const server = await preview({ configFile: CONFIG, logLevel: "error", preview: { port, strictPort: true, host: "127.0.0.1" } });
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  const browser = await chromium.launch(executablePath ? { executablePath } : undefined);
  const records = scenario.seed(new Date());
  const failed: string[] = [];
  if (shots) mkdirSync(resolve(shots), { recursive: true });
  try {
    for (const c of cells) {
      const context = await browser.newContext({ baseURL: `http://127.0.0.1:${port}/`, ...contextOptions(c.viewport), deviceScaleFactor: 1 });
      const page = await context.newPage();
      await page.addInitScript(seedScript, records);
      const file = shots ? join(resolve(shots), `${name}-${c.theme}-${c.viewport}.png`) : undefined;
      const r = await runCell(page, "custom", { ...c, state: "empty" }, { applet, ...(file ? { screenshot: file } : {}) });
      console.error(`${r.ok ? "ok  " : "FAIL"} seeded · ${c.theme} · ${c.viewport}${r.ok ? "" : `: ${r.problems.join("; ")}`}${r.status?.misses?.length ? ` (no route: ${r.status.misses.join(", ")})` : ""}`);
      if (!r.ok) failed.push(`${c.theme} ${c.viewport}: ${r.problems.join("; ")}`);
      const tall = r.status?.bodyHeight ?? 0, { width, height } = contextOptions(c.viewport).viewport;
      if (full && file && tall > height) {
        await page.setViewportSize({ width, height: Math.min(tall, 6000) });
        // the frame measures again on a resize (bench/main.ts): its new height says it has laid out at the new size
        await page.waitForFunction((h) => (window as { __BENCH__?: { viewportHeight?: number } }).__BENCH__?.viewportHeight === h, Math.min(tall, 6000), { timeout: 10_000 }).catch(() => {});
        await page.screenshot({ path: file.replace(/\.png$/, "-full.png") });
      }
      await context.close();
    }
    if (!noSave && scenario.save) {
      const context = await browser.newContext({ baseURL: `http://127.0.0.1:${port}/`, ...contextOptions("desktop") });
      const page = await context.newPage();
      const pageErrors: string[] = [];
      page.on("pageerror", (e) => pageErrors.push(e.message));
      await page.addInitScript(seedScript, records);
      const r = await runCell(page, "custom", { theme: "light", viewport: "desktop", state: "empty" }, { applet });
      if (!r.ok) failed.push(`save cell didn't open clean: ${r.problems.join("; ")}`);
      const frame = page.frameLocator("iframe.applet");
      try {
        const said = await scenario.save({ page, frame, vault: vaultOf(page), now: new Date() });
        for (const s of said) console.error(`ok   save: ${s}`);
      } catch (e) {
        failed.push(`save: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
        console.error(`FAIL save: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
      }
      const after = await page.evaluate(() => (window as { __BENCH__?: { errors: string[] } }).__BENCH__?.errors ?? []);
      for (const e of [...after, ...pageErrors]) failed.push(`after the saves: ${e}`);
      await context.close();
    }
  } finally {
    await browser.close();
    await new Promise<void>((done) => server.httpServer.close(() => done()));
  }
  console.log(failed.length ? `FAILED: ${failed.length}\n  ${failed.join("\n  ")}` : `OK: ${name}, ${cells.length} seeded cells clean${noSave || !scenario.save ? "" : ", its saves landed"}`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => die(`The craft run couldn't run: ${e instanceof Error ? e.stack ?? e.message : String(e)}`));
