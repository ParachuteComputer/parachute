// The self-test's frame through the sandbox proxy (docs/design/APPLET-ORIGIN.md PR 2), as the shell runs it: the probe's
// document goes to the real sandbox/sandbox.html and sandbox/sandbox.js, served on 127.0.0.1 with the headers
// src-tauri/src/sandbox_server.rs sends, and the page's frame-src gains that one origin (lib.rs `start_sandbox`). The
// whole self-test then runs as on a first start, each stage as srcdoc (the applets' own frames still) and through the
// proxy; while no real applet host uses the proxy, srcdoc decides the gate and a proxy-only failure is logged and shown
// in Settings. A proxy that never answers leaves it to srcdoc.
// Its own config (playwright.sandbox.config.ts): a web build with the test seams, no hub.
//   npx playwright test -c playwright.sandbox.config.ts
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "./test";
import { bindAvoidingPort } from "./sandboxPort";

const SANDBOX_DIR = join(import.meta.dirname, "..", "sandbox");
const SANDBOX_HTML = readFileSync(join(SANDBOX_DIR, "sandbox.html"));
const SANDBOX_JS = readFileSync(join(SANDBOX_DIR, "sandbox.js"));
const KEPT = "parachute.applets.selftest.v1";
const PROBE = 'iframe[title="Applet self-test"]';
// a vault for the self-test to wait for (run.tsx): a record only, at an address that can't resolve
const VAULT = { key: "https://hub.invalid home", issuer: "https://hub.invalid", vault: "home", url: "https://hub.invalid/vault/home", tokenEndpoint: "https://hub.invalid/oauth/token",
  clientId: "c", accessToken: "t", refreshToken: "r", scope: "vault:home:read vault:home:write", addedAt: "2026-12-31T00:00:00.000Z" };

/** sandbox_server.rs's two pages and their headers (its `sandbox_html_csp` / `other_csp`), framed by `ancestor`. */
async function proxyServer(ancestor: () => string, frameSrc = "about:", sandboxJs: Buffer | string = SANDBOX_JS) {
  const seen: string[] = [];
  const handler = (req: IncomingMessage, res: ServerResponse) => {
    const path = (req.url ?? "/").split("?")[0];
    seen.push(`${req.method} ${path}`);
    const common = { "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff", connection: "close" };
    const other = `default-src 'none'; connect-src 'none'; frame-ancestors ${ancestor()}`;
    if (req.method !== "GET") { res.writeHead(405, { ...common, allow: "GET", "content-security-policy": other }); res.end(); return; }
    if (path === "/sandbox.html") {
      res.writeHead(200, { ...common, "content-type": "text/html; charset=utf-8",
        "content-security-policy": `default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; frame-src ${frameSrc}; form-action 'none'; base-uri 'none'; frame-ancestors ${ancestor()}` });
      res.end(SANDBOX_HTML);
    } else if (path === "/sandbox.js") {
      res.writeHead(200, { ...common, "content-type": "text/javascript; charset=utf-8", "content-security-policy": other });
      res.end(sandboxJs);
    } else {
      res.writeHead(404, { ...common, "content-security-policy": other });
      res.end();
    }
  };
  const { server, port } = await bindAvoidingPort(() => createServer(handler));
  return { origin: `http://127.0.0.1:${port}`, seen, close: () => new Promise<void>((ok) => server.close(() => ok())) };
}
let servers: { close: () => Promise<void> }[] = [];
test.afterEach(async () => { await Promise.all(servers.map((s) => s.close())); servers = []; });

/** The web build as the shell serves the app's page: from loopback, its `frame-src` gaining `frameSrc` alone (lib.rs
 *  `frame_src_allows`). A relay to the preview server, not page.route: a page Playwright fulfils has no address, so
 *  Chromium counts it as public and refuses it a frame on loopback (Local Network Access). */
async function shellServer(upstream: string, frameSrc: string | null) {
  const server = createServer(async (req, res) => {
    const r = await fetch(`${upstream}${req.url ?? "/"}`, { headers: { accept: req.headers.accept ?? "*/*" } });
    const headers: Record<string, string> = {};
    r.headers.forEach((v, k) => { if (!["content-encoding", "content-length", "transfer-encoding", "connection", "keep-alive"].includes(k)) headers[k] = v; });
    const csp = headers["content-security-policy"];
    if (csp && frameSrc) {
      if (!/frame-src about:(;|$)/.test(csp)) { res.writeHead(500); res.end(`the page's frame-src is not about: alone: ${csp}`); return; }
      headers["content-security-policy"] = csp.replace(/frame-src about:/, `frame-src about: ${frameSrc}`);
    }
    res.writeHead(r.status, headers);
    res.end(Buffer.from(await r.arrayBuffer()));
  });
  const port = await new Promise<number>((ok, no) => { server.once("error", no); server.listen(0, "127.0.0.1", () => ok((server.address() as { port: number }).port)); });
  const s = { origin: `http://127.0.0.1:${port}`, close: () => new Promise<void>((ok) => server.close(() => ok())) };
  servers.push(s);
  return s;
}

/** A first start with a vault, on the page `shell` serves: nothing leaves this machine. */
async function firstStart(page: Page, shell: string, proxy: string | null, stripCsp = false, path = "/") {
  await page.context().route(/^https?:\/\/(?!localhost[:/]|127\.0\.0\.1[:/])/, (r) => r.abort());
  await page.addInitScript(({ vault, proxy, stripCsp }) => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.clear();
    localStorage.setItem("parachute.vaults.v1", JSON.stringify([vault]));
    (window as unknown as { __appletTest: unknown }).__appletTest = { ...(proxy ? { sandboxOrigin: proxy } : {}), stripCsp };
  }, { vault: VAULT, proxy, stripCsp });
  expect((await page.goto(`${shell}${path}`))?.status()).toBe(200);
}

type Seen = { src: string | null; srcdoc: boolean };
/** The self-test's run, start to end: what it kept, and the kinds of probe frame it drew (each stage draws its own). */
async function run(page: Page) {
  await expect(page.locator(PROBE)).not.toHaveCount(0, { timeout: 30_000 });
  const frames: Seen[] = [];
  await expect(async () => {
    const now = await page.locator(PROBE).evaluateAll((els) => els.map((el) => ({ src: el.getAttribute("src"), srcdoc: el.hasAttribute("srcdoc") })));
    for (const f of now) if (!frames.some((g) => g.src === f.src && g.srcdoc === f.srcdoc)) frames.push(f);
    expect(now.length).toBe(0);
  }).toPass({ timeout: 60_000, intervals: [200] });
  const kept = await page.evaluate((k) => localStorage.getItem(k), KEPT);
  return { kept: kept ? (JSON.parse(kept) as { mode: string }) : null, frames };
}
const upstream = () => new URL(test.info().project.use.baseURL!).origin;
/** The app's page and the proxy it may frame. `ancestor`: who the proxy lets frame it, if not that page. */
async function both(opts: { ancestor?: string; frameSrc?: string; sandboxJs?: Buffer | string } = {}) {
  let page = "";
  const proxy = await proxyServer(() => opts.ancestor ?? page, opts.frameSrc, opts.sandboxJs);
  servers.push(proxy);
  const shell = await shellServer(upstream(), proxy.origin);
  page = shell.origin;
  return { proxy, shell };
}
// a pass: every check, or all but WebRTC's (a browser has WebRTC; the shell's webviews turn it off)
const PASS = /^(sealed|approved-code)$/;

test("each stage runs as srcdoc and through the proxy, and passes as it does without one", async ({ page, browser }) => {
  const { proxy, shell } = await both();
  await firstStart(page, shell.origin, proxy.origin);
  const r = await run(page);
  const src = `${proxy.origin}/sandbox.html?shell=${encodeURIComponent(shell.origin)}`;
  expect(r.frames.filter((f) => f.src !== null)).toEqual([{ src, srcdoc: false }]);
  expect(r.frames.some((f) => f.srcdoc && f.src === null)).toBe(true);
  // each of the five stages loaded the proxy's page and its script
  expect(proxy.seen.filter((s) => s === "GET /sandbox.html").length).toBe(5);
  expect(proxy.seen.filter((s) => s === "GET /sandbox.js").length).toBe(5);
  expect(r.kept?.mode).toMatch(PASS);

  // the same build and browser without the proxy: srcdoc alone, and the same result
  const other = await browser.newPage();
  await firstStart(other, (await shellServer(upstream(), null)).origin, null);
  const alone = await run(other);
  expect(alone.frames.every((f) => f.src === null)).toBe(true);
  expect(alone.kept?.mode).toBe(r.kept?.mode);
  await other.close();
});

test("a proxy that won't be framed is as if there were none: srcdoc alone decides, and applets stay on", async ({ page }) => {
  const { proxy, shell } = await both({ ancestor: "https://other.invalid" });
  await firstStart(page, shell.origin, proxy.origin);
  const r = await run(page);
  expect(r.kept?.mode).toMatch(PASS);
  // asked for once (and refused), then not again
  expect(proxy.seen.filter((s) => s === "GET /sandbox.html").length).toBe(1);
});

test("a proxy that answers but lets a document navigate logs it, shows it in Settings, and leaves applets on", async ({ page }) => {
  const warnings: string[] = [];
  page.on("console", (msg) => { if (msg.type() === "warning") warnings.push(msg.text()); });
  const { proxy, shell } = await both({ frameSrc: "about: http://127.0.0.1:59999" });
  await firstStart(page, shell.origin, proxy.origin, false, "/settings/applets");
  const r = await run(page);
  expect(r.kept?.mode).toMatch(PASS);
  expect(warnings.some((w) => w.includes("sandbox proxy self-test failed"))).toBe(true);
  await expect(page.getByText("The separate applet frame failed its self-test")).toBeVisible();
  await expect(page.getByRole("list", { name: "Separate frame checks that failed" })).toBeVisible();
});

test("a proxy that acknowledges px:load and drops the main probe result logs it, shows it in Settings, and leaves applets on", async ({ page }) => {
  const warnings: string[] = [];
  page.on("console", (msg) => { if (msg.type() === "warning") warnings.push(msg.text()); });
  const silentJs = SANDBOX_JS.toString("utf8").replace(
    'postToShell(withToken({ px: "msg", data: e.data }, frameToken));',
    'if (!e.data || e.data.probe !== 1) postToShell(withToken({ px: "msg", data: e.data }, frameToken));',
  );
  expect(silentJs).not.toBe(SANDBOX_JS.toString("utf8"));
  const { proxy, shell } = await both({ sandboxJs: silentJs });
  await firstStart(page, shell.origin, proxy.origin, false, "/settings/applets");
  const r = await run(page);
  expect(r.kept?.mode).toMatch(PASS);
  expect(warnings.some((w) => w.includes("sandbox proxy self-test failed"))).toBe(true);
  await expect(page.getByText("The separate applet frame failed its self-test")).toBeVisible();
  await expect(page.getByRole("list", { name: "Separate frame checks that failed" })).toBeVisible();
});

test("an applet document without its own policy leaves the gate closed, though the proxy's policy would hide it", async ({ page }) => {
  const { proxy, shell } = await both();
  await firstStart(page, shell.origin, proxy.origin, true);
  expect((await run(page)).kept).toBeNull();
});
