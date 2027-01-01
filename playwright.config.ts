import { defineConfig, devices } from "@playwright/test";
import { testPort } from "./e2e/sandboxPort";

// E2E_PORT: another port for the web build, so two runs can share a machine
const PORT = testPort("E2E_PORT", process.env.E2E_PORT ?? "4173", 1);
// where the second build below expects its sandbox proxy (e2e/cloudDoor.ts serves it there): the port after
const SANDBOX_PORT = PORT + 1;

// Against the web build (vite preview) and a real hub started by e2e/hub.ts.
export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/hub.ts",
  globalTeardown: "./e2e/teardown.ts",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  // no service worker (public/sw.js) in these specs: they were written for a page without one, a fresh worker in every
  // context costs the suite minutes, and in WebKit a page it controls sends its requests past page.route. The worker's
  // own spec (e2e/web-push-offline.spec.ts) makes contexts of its own, where it runs.
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure", serviceWorkers: "block" },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/, use: { ...devices["Pixel 7"], browserName: "chromium" } },
    { name: "phone", dependencies: ["setup"], testIgnore: [/webkit\.spec\.ts/, /vaultpick\.spec\.ts/, /vault\.spec\.ts/, /changes\.spec\.ts/, /grants\.spec\.ts/, /onelist\.spec\.ts/, /sharing\.spec\.ts/, /rotates\.spec\.ts/, /simple\.spec\.ts/, /scopes\.spec\.ts/, /firstrun\.spec\.ts/, /settings\.spec\.ts/, /packs\.spec\.ts/, /notion\.spec\.ts/, /start\.spec\.ts/, /plainwords\.spec\.ts/, /leaving\.spec\.ts/, /voice\.spec\.ts/, /expiry\.spec\.ts/, /hosted\.spec\.ts/, /fewerallows\.spec\.ts/, /severalvaults\.spec\.ts/, /vaultslice\.spec\.ts/, /vaultmove\.spec\.ts/, /signoutdrafts\.spec\.ts/, /devicewipe\.spec\.ts/, /sandbox-probe\.spec\.ts/], use: { ...devices["Pixel 7"], browserName: "chromium", storageState: "e2e/.hub-session.json" } },
    // signing in again retires the sign-in the tests above share, so these run last (a refresh doesn't: e2e/test.ts keeps it)
    { name: "signs-in", dependencies: ["phone"], testMatch: [/vault\.spec\.ts/, /changes\.spec\.ts/, /grants\.spec\.ts/, /onelist\.spec\.ts/, /sharing\.spec\.ts/, /rotates\.spec\.ts/, /simple\.spec\.ts/, /scopes\.spec\.ts/, /firstrun\.spec\.ts/, /settings\.spec\.ts/, /start\.spec\.ts/, /leaving\.spec\.ts/, /severalvaults\.spec\.ts/, /vaultslice\.spec\.ts/, /vaultmove\.spec\.ts/, /signoutdrafts\.spec\.ts/, /devicewipe\.spec\.ts/], use: { ...devices["Pixel 7"], browserName: "chromium", storageState: "e2e/.hub-session.json" } },
    // after those: each test signs in for itself, the saved sign-in being retired by now
    // (and the web build as a hosted page, e2e/hosted.spec.ts and e2e/fewerallows.spec.ts: another origin, so a sign-in of its own from the hub's kept session)
    { name: "packs", dependencies: ["signs-in"], testMatch: [/packs\.spec\.ts/, /notion\.spec\.ts/, /hosted\.spec\.ts/, /fewerallows\.spec\.ts/], use: { ...devices["Pixel 7"], browserName: "chromium", storageState: "e2e/.hub-session.json" } },
    // after those (the walk of every screen reaches what an older hub refuses: Sharing, Changes), on a
    // sign-in of its own: the one the specs before it shared is retired by now
    { name: "plain-setup", dependencies: ["packs"], testMatch: /auth\.setup\.ts/, use: { ...devices["Pixel 7"], browserName: "chromium" } },
    // the recorder's specs: last in the phone project they ran past its sign-in's 15 minutes (core's
    // ACCESS_TOKEN_TTL_SECONDS; a saved session shared by many pages can't refresh). Here, on plain-setup's fresh
    // sign-in (the hub takes five password sign-ins in 15 minutes) and before plainwords changes the person's settings
    { name: "voice", dependencies: ["plain-setup"], testMatch: [/voice\.spec\.ts/], use: { ...devices["Pixel 7"], browserName: "chromium", storageState: "e2e/.hub-session.json" } },
    { name: "plain", dependencies: ["voice"], testMatch: [/plainwords\.spec\.ts/], use: { ...devices["Pixel 7"], browserName: "chromium", storageState: "e2e/.hub-session.json" } },
    // the same build in WebKit (the Mac app's WKWebView, Safari) at a Mac's width: the applet frame (e2e/webkit.spec.ts).
    // Last, on a sign-in of its own, so nothing before it waits on it. PW_WEBKIT_WS: a Playwright server to run WebKit in
    // (on a machine whose own libraries Playwright's WebKit can't use)
    { name: "webkit-setup", dependencies: ["plain"], testMatch: /auth\.setup\.ts/, use: { ...devices["Pixel 7"], browserName: "chromium" } },
    { name: "webkit", dependencies: ["webkit-setup"], testMatch: [/webkit\.spec\.ts/, /firstopen\.spec\.ts/, /\/back\.spec\.ts/], use: { ...devices["Desktop Safari"], viewport: { width: 1440, height: 900 }, storageState: "e2e/.hub-session.json",
      ...(process.env.PW_WEBKIT_WS ? { connectOptions: { wsEndpoint: process.env.PW_WEBKIT_WS } } : {}) } },
    // the vaults an applet reaches (docs/ACCESS.md proposal 5), last, on a sign-in of its own through the key door
    // (e2e/pick.setup.ts): its walks open several devices from one start, the phone project's start was retired by the
    // specs that sign in again, and webkit's walks share and retire webkit-setup's
    { name: "pick-setup", dependencies: ["webkit"], testMatch: /pick\.setup\.ts/, use: { ...devices["Pixel 7"], browserName: "chromium" } },
    { name: "pick", dependencies: ["pick-setup"], testMatch: [/vaultpick\.spec\.ts/], use: { ...devices["Pixel 7"], browserName: "chromium", storageState: "e2e/.pick-signed-in.json" } },
    // the sign-in across its access token's expiry (e2e/expiry.spec.ts), last of all: it moves the home hub's clock on
    { name: "expiry", dependencies: ["pick"], testMatch: [/expiry\.spec\.ts/], use: { ...devices["Pixel 7"], browserName: "chromium", storageState: "e2e/.hub-session.json" } },
  ],
  // VITE_E2E_SIGNER: the test signer for the services tests (src/services/e2eNative.ts); only this build has it. dist-proxy is the same app told of a
  // sandbox origin (PARACHUTE_SANDBOX_ORIGIN, docs/HOSTING.md), for the specs that serve it themselves (e2e/hostile.spec.ts)
  webServer: { command: `VITE_E2E_SIGNER=1 npm run build && PARACHUTE_SANDBOX_ORIGIN=http://127.0.0.1:${SANDBOX_PORT} npx vite build --outDir dist-proxy --logLevel error && npx vite preview --port ${PORT} --strictPort`, url: `http://localhost:${PORT}`, reuseExistingServer: !process.env.CI, timeout: 240_000 },
});
