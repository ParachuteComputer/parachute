// The self-test's frame through the sandbox proxy (docs/design/APPLET-ORIGIN.md PR 2), in Chromium against the web build
// made with the test seams (VITE_APPLET_TESTHOOKS=1, src/applet/sandboxTransport.ts): the spec serves sandbox/ on
// loopback as the shell's server does and hands its origin to the page as the shell would. No hub, no sign-in: the
// vault the self-test waits for is a record only, at an address that can't resolve.
//   npx playwright test -c playwright.sandbox.config.ts
import { defineConfig, devices } from "@playwright/test";

// SANDBOX_E2E_PORT: another port, so this run, the bench and the app's own e2e can share a machine
const rawPort = process.env.SANDBOX_E2E_PORT ?? "4185";
if (!/^[1-9]\d{0,4}$/.test(rawPort) || Number(rawPort) > 65535) {
  throw new Error(`Invalid SANDBOX_E2E_PORT (expected 1-65535): ${JSON.stringify(rawPort)}`);
}
const PORT = rawPort;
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
  // a build of its own (the seams are in it), apart from dist/
  webServer: { command: `VITE_APPLET_TESTHOOKS=1 npx vite build --outDir dist-sandbox && npx vite preview --outDir dist-sandbox --port ${PORT} --strictPort`, url: `http://localhost:${PORT}`, reuseExistingServer: false, timeout: 180_000 },
});
