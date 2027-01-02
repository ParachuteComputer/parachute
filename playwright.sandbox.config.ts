// The self-test's frame through the sandbox proxy (docs/design/APPLET-ORIGIN.md PR 2), in Chromium against the web build
// made with the test seams (VITE_APPLET_TESTHOOKS=1, src/applet/sandboxTransport.ts): the spec serves sandbox/ on
// loopback as the shell's server does and hands its origin to the page as the shell would. No hub, no sign-in: the
// vault the self-test waits for is a record only, at an address that can't resolve.
// Beside it, the app as a web build told of a sandbox origin (PARACHUTE_SANDBOX_ORIGIN, docs/HOSTING.md), with no seams:
// built and previewed, and on the dev server as `tauri dev` starts it, each serving its own proxy (vite.config.ts).
//   npx playwright test -c playwright.sandbox.config.ts
import { defineConfig, devices } from "@playwright/test";
import { testPort, webPorts } from "./e2e/sandboxPort";

// SANDBOX_E2E_PORT: another port (the four after it are used too), so this run, the bench and the app's own e2e can share a machine
const PORT = testPort("SANDBOX_E2E_PORT", process.env.SANDBOX_E2E_PORT ?? "4185", 4);
const WEB = webPorts(PORT);
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;

export default defineConfig({
  testDir: "e2e",
  testMatch: /sandbox-probe\.spec\.ts$/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  reporter: "list",
  outputDir: "test-results-sandbox",
  use: { ...devices["Desktop Chrome"], browserName: "chromium", ...(executablePath ? { launchOptions: { executablePath } } : {}), baseURL: `http://localhost:${PORT}`, serviceWorkers: "block", trace: "retain-on-failure" },
  // a build of its own (the seams are in it), apart from dist/. Only the second is told of an origin, whatever this run's
  // environment has. Each preview is told something else, one of them no origin at all: it must go by its build alone (hosted.json)
  webServer: [
    { command: `env -u PARACHUTE_SANDBOX_ORIGIN VITE_APPLET_TESTHOOKS=1 npx vite build --outDir dist-sandbox && PARACHUTE_SANDBOX_ORIGIN=not-an-origin npx vite preview --outDir dist-sandbox --port ${PORT} --strictPort`, url: `http://localhost:${PORT}`, reuseExistingServer: false, timeout: 180_000 },
    { command: `npx vite build --outDir dist-sandbox-web && PARACHUTE_SANDBOX_ORIGIN=https://frames.invalid npx vite preview --outDir dist-sandbox-web --port ${WEB.preview.app} --strictPort`, env: { PARACHUTE_SANDBOX_ORIGIN: WEB.preview.sandbox }, url: `http://localhost:${WEB.preview.app}`, reuseExistingServer: false, timeout: 180_000 },
    { command: `npm run dev:shell -- --port ${WEB.dev.app} --strictPort`, env: { PARACHUTE_SANDBOX_ORIGIN: WEB.dev.sandbox }, url: `http://localhost:${WEB.dev.app}`, reuseExistingServer: false, timeout: 180_000 },
  ],
});
