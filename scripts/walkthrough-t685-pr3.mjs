// Visual verification walkthrough for T-685 PR 3 (Capture & Vault craft polish).
// Renders the real shipped Capture and Vault applets inside Parachute's sealed bench frame
// (bench/main.ts + inMemoryVault sample fixture) across Light, Dark, and Daylight x Phone (390x844) & Desktop (1280x800).
// Usage: node scripts/walkthrough-t685-pr3.mjs [before|after] [output-dir]
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { preview } from "vite";
import { chromium } from "@playwright/test";

const phase = process.argv[2] === "before" ? "before" : "after";
const outDir = resolve(process.argv[3] || "walkthrough/t685-vault-capture");
const ROOT = resolve(import.meta.dirname, "..");
const CHROMIUM_BIN = existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined;

const THEMES = ["light", "dark", "daylight"];
const VIEWPORTS = {
  phone: { width: 390, height: 844 },
  desktop: { width: 1280, height: 800 },
};

const freePort = () =>
  new Promise((ok, no) => {
    const s = createServer();
    s.once("error", no);
    s.listen(0, "127.0.0.1", () => {
      const a = s.address();
      s.close(() => ok(typeof a === "object" && a ? a.port : 0));
    });
  });

function buildBench() {
  const res = spawnSync("npx", ["vite", "build", "-c", "vite.bench.config.ts"], {
    cwd: ROOT,
    stdio: "pipe",
    encoding: "utf8",
  });
  if (res.status !== 0) {
    console.error(res.stdout, res.stderr);
    process.exit(1);
  }
}

async function openCell(browser, baseUrl, applet, theme, viewportName) {
  const vp = VIEWPORTS[viewportName];
  const ctx = await browser.newContext({
    viewport: vp,
    deviceScaleFactor: 1,
    colorScheme: theme === "dark" ? "dark" : "light",
    hasTouch: viewportName === "phone",
  });
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));

  const url = `${baseUrl}/?applet=${encodeURIComponent(applet)}&theme=${theme}&state=sample`;
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.__BENCH__?.ready === true, undefined, { timeout: 40_000 });
  await page.waitForTimeout(350);

  const status = await page.evaluate(() => JSON.parse(JSON.stringify(window.__BENCH__)));
  const frame = page.frames().find((f) => f !== page.mainFrame()) ?? page.mainFrame();
  return { ctx, page, frame, status, pageErrors };
}

async function main() {
  mkdirSync(outDir, { recursive: true });
  console.log(`[walkthrough-t685-pr3] building bench for phase=${phase}...`);
  buildBench();

  const port = await freePort();
  const server = await preview({
    configFile: join(ROOT, "vite.bench.config.ts"),
    preview: { host: "127.0.0.1", port, strictPort: true, open: false },
    logLevel: "silent",
  });
  const baseUrl = `http://127.0.0.1:${port}`;
  const browser = await chromium.launch({
    headless: true,
    ...(CHROMIUM_BIN ? { executablePath: CHROMIUM_BIN } : {}),
  });

  const report = [];
  let totalErrors = 0;

  try {
    // 1. Capture & Vault matrix: Light, Dark, Daylight x Phone & Desktop
    for (const applet of ["capture", "vault"]) {
      for (const theme of THEMES) {
        for (const vp of ["phone", "desktop"]) {
          const { ctx, page, frame, status, pageErrors } = await openCell(browser, baseUrl, applet, theme, vp);
          try {
            const name = `${phase}-${applet}-${vp}-${theme}.png`;
            await page.screenshot({ path: join(outDir, name) });
            const errs = [...pageErrors, ...(status.errors ?? [])];
            totalErrors += errs.length;
            report.push({
              shot: name,
              applet,
              theme,
              viewport: vp,
              errors: errs,
              overflow: !!status.horizontalOverflow,
            });
            console.log(`  captured ${name} (errors=${errs.length}, overflow=${!!status.horizontalOverflow})`);

            // Extra interactive shots for Capture (mode picker + mode editor) on phone light & dark
            if (applet === "capture" && vp === "phone" && (theme === "light" || theme === "dark")) {
              const modeBtn = frame.locator('button[aria-label^="Capture mode:"]').first();
              if (await modeBtn.count()) {
                await modeBtn.click();
                await page.waitForTimeout(250);
                const pickName = `${phase}-capture-mode-picker-${vp}-${theme}.png`;
                await page.screenshot({ path: join(outDir, pickName) });
                report.push({ shot: pickName, applet, theme, viewport: vp, errors: [...pageErrors], overflow: false });
                console.log(`  captured ${pickName}`);

                const addBtn = frame.getByRole("button", { name: "+ Add mode" }).first();
                if (await addBtn.count()) {
                  await addBtn.click();
                  await page.waitForTimeout(250);
                  const editName = `${phase}-capture-mode-editor-${vp}-${theme}.png`;
                  await page.screenshot({ path: join(outDir, editName) });
                  report.push({ shot: editName, applet, theme, viewport: vp, errors: [...pageErrors], overflow: false });
                  console.log(`  captured ${editName}`);
                }
              }
            }

            // Extra interactive shots for Vault: single-column note view on phone & Types/Table on desktop
            if (applet === "vault" && vp === "phone") {
              const firstNote = frame.getByRole("button", { name: /Garden plan/i }).first();
              if (await firstNote.count()) {
                await firstNote.click();
                await page.waitForTimeout(350);
                const noteName = `${phase}-vault-note-phone-${theme}.png`;
                await page.screenshot({ path: join(outDir, noteName) });
                report.push({ shot: noteName, applet, theme, viewport: vp, errors: [...pageErrors], overflow: false });
                console.log(`  captured ${noteName}`);
              }
            }

            if (applet === "vault" && vp === "desktop" && (theme === "light" || theme === "dark" || theme === "daylight")) {
              const typesBtn = frame.getByRole("button", { name: "Types and tables" }).first();
              if (await typesBtn.count()) {
                await typesBtn.click();
                const meetingRow = frame.locator('[data-type="meeting"]').first();
                await meetingRow.waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
                if (await meetingRow.count()) {
                  await meetingRow.click();
                  await page.waitForTimeout(450);
                  const tableName = `${phase}-vault-table-desktop-${theme}.png`;
                  await page.screenshot({ path: join(outDir, tableName) });
                  report.push({ shot: tableName, applet, theme, viewport: vp, errors: [...pageErrors], overflow: false });
                  console.log(`  captured ${tableName}`);
                }
              }
            }
          } finally {
            await ctx.close();
          }
        }
      }
    }
  } finally {
    await browser.close();
    server.httpServer.close();
  }

  writeFileSync(join(outDir, `${phase}-report.json`), JSON.stringify({ phase, totalErrors, shots: report }, null, 2));
  console.log(`[walkthrough-t685-pr3] done (${report.length} shots, totalErrors=${totalErrors})`);
  if (totalErrors > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
