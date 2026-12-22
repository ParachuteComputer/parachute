// The applet bench's matrix (docs/BENCH.md): every shipped applet × 3 looks × 4 screens × 3 vaults, and the fixtures
// that must fail, in headless Chromium against the bench page (vite.bench.config.ts). No hub, no sign-in: a cell is a
// page load and a settle, so the run is parallel and short.
//   npx playwright test -c playwright.bench.config.ts
import { defineConfig, devices } from "@playwright/test";

// BENCH_PORT: another port, so two runs (or the app's own e2e) can share a machine
const PORT = process.env.BENCH_PORT ?? "4184";
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;

export default defineConfig({
  testDir: "bench",
  testMatch: /matrix\.spec\.ts$/,
  fullyParallel: true,
  workers: process.env.CI ? 4 : "50%",
  retries: 0,
  timeout: 60_000,
  reporter: process.env.CI ? [["list"], ["html", { open: "never", outputFolder: "playwright-report-bench" }]] : "list",
  outputDir: "test-results-bench",
  use: { ...devices["Desktop Chrome"], browserName: "chromium", ...(executablePath ? { launchOptions: { executablePath } } : {}), baseURL: `http://localhost:${PORT}/`, trace: "retain-on-failure" },
  // a fresh build every run: a server left from before could be serving yesterday's kit
  webServer: { command: `npx vite build -c vite.bench.config.ts && npx vite preview -c vite.bench.config.ts --port ${PORT} --strictPort`, url: `http://localhost:${PORT}/`, reuseExistingServer: false, timeout: 120_000 },
});
