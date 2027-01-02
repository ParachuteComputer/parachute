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
import { injectInline, RAN, REFUSED } from "./inlineScript";
import { bindAvoidingPort, webPorts } from "./sandboxPort";
import { sandboxHeaders } from "../src/applet/sandboxOrigin";
import { previewCsp } from "../src/shell/hostedPolicy";

const SANDBOX_DIR = join(import.meta.dirname, "..", "sandbox");
const SANDBOX_HTML = readFileSync(join(SANDBOX_DIR, "sandbox.html"));
const SANDBOX_JS = readFileSync(join(SANDBOX_DIR, "sandbox.js"));
const KEPT = "parachute.applets.selftest.v1";
const PROBE = 'iframe[title="Applet self-test"]';
// a vault for the self-test to wait for (run.tsx): a record only, at an address that can't resolve
const VAULT = { key: "https://hub.invalid home", issuer: "https://hub.invalid", vault: "home", url: "https://hub.invalid/vault/home", tokenEndpoint: "https://hub.invalid/oauth/token",
  clientId: "c", accessToken: "t", refreshToken: "r", scope: "vault:home:read vault:home:write", addedAt: "2026-12-31T00:00:00.000Z" };

/** sandbox_server.rs's two pages and their headers, framed by `ancestor`; `frameSrc` and `sandboxJs` break them on purpose. */
async function proxyServer(ancestor: () => string, frameSrc = "about:", sandboxJs: Buffer | string = SANDBOX_JS) {
  const seen: string[] = [];
  const handler = (req: IncomingMessage, res: ServerResponse) => {
    const path = (req.url ?? "/").split("?")[0];
    seen.push(`${req.method} ${path}`);
    const headers: Record<string, string> = { ...sandboxHeaders(path, [ancestor()]), connection: "close" };
    headers["content-security-policy"] = headers["content-security-policy"].replace("frame-src about:", `frame-src ${frameSrc}`);
    const body = path === "/sandbox.html" ? SANDBOX_HTML : path === "/sandbox.js" ? sandboxJs : null;
    res.writeHead(req.method !== "GET" ? 405 : body ? 200 : 404, headers);
    res.end(req.method === "GET" && body ? body : undefined);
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
async function firstStart(page: Page, shell: string, proxy: string | null, stripCsp = false, path = "/", theme?: Record<string, unknown>) {
  await page.context().route(/^https?:\/\/(?!localhost[:/]|127\.0\.0\.1[:/])/, (r) => r.abort());
  await page.addInitScript(({ vault, proxy, stripCsp, theme }) => {
    if (window.top !== window) return;
    (window as unknown as { __appletTest: unknown }).__appletTest = { ...(proxy ? { sandboxOrigin: proxy } : {}), stripCsp };
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.clear();
    localStorage.setItem("parachute.vaults.v1", JSON.stringify([vault]));
    if (theme) localStorage.setItem("parachute.theme.v1", JSON.stringify({ vault: vault.key, theme, noteId: "t1" }));
  }, { vault: VAULT, proxy, stripCsp, theme });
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
  return { kept: kept ? (JSON.parse(kept) as { mode: string; proxy?: string }) : null, frames };
}
const HOST_HTML = `<!doctype html><p id="status">waiting</p><script>
window.addEventListener("message", function (e) {
  var d = e.data;
  if (!d || d.uni !== 1) return;
  if (d.event === "ready") {
    parent.postMessage({ uni: 1, id: "p1", ns: "page", method: "size", params: { height: 120 } }, "*");
    parent.postMessage({ uni: 1, id: "t1", ns: "theme", method: "get", params: {} }, "*");
  } else if (d.id === "t1" && !d.error) {
    document.getElementById("status").textContent = "HOST_OK";
  }
});
</script>`;
const STATS_HTML = `<!doctype html><p id="status">waiting</p><script>
window.addEventListener("message", function (e) {
  var d = e.data;
  if (!d || d.uni !== 1) return;
  if (d.event === "ready") {
    parent.postMessage({ uni: 1, id: "p1", ns: "page", method: "size", params: { height: 100 } }, "*");
    parent.postMessage({ uni: 1, id: "t1", ns: "theme", method: "get", params: {} }, "*");
  } else if (d.id === "t1" && !d.error) {
    document.getElementById("status").textContent = "EMBED_OK";
  }
});
</script>`;
const ESCAPE_HTML = `<!doctype html><p>escape</p><script>
window.addEventListener("message", function (e) {
  if (e.data && e.data.uni === 1 && e.data.event === "ready") {
    location.href = "https://escape.invalid/";
  }
});
</script>`;
const SLOW_HTML = `<!doctype html><p id="status">waiting</p><script>
var start = Date.now();
while (Date.now() - start < 5500) {}
window.addEventListener("message", function (e) {
  var d = e.data;
  if (d && d.uni === 1 && d.event === "ready") {
    document.getElementById("status").textContent = "SLOW_OK";
  }
});
</script>`;
type FakeNote = { id: string; path: string; extension: string; content: string; tags: string[]; metadata: Record<string, unknown>; createdAt: string; updatedAt: string };
const FRAME_TSX = `import { useEffect, useState } from "react";
export function Bar() {
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "center", height: "100%", padding: "0 8px", background: "transparent" }}>
      <span id="bar-status">BAR_OK</span>
      <button type="button" id="bar-escape" onClick={() => { location.href = "https://escape.invalid/"; }}>BarEscape</button>
    </div>
  );
}
export default function Frame() {
  const [report, setReport] = useState("pending");
  useEffect(() => {
    var seen = [];
    var onV = function (e) { seen.push(e.effectiveDirective || e.violatedDirective || ""); };
    document.addEventListener("securitypolicyviolation", onV, true);
    var evalBlocked = false;
    try { new Function("return 1"); } catch (_e) { evalBlocked = true; }
    var fetchBlocked = false;
    var fetchP = fetch("https://escape.invalid/").then(function () { fetchBlocked = false; }, function () { fetchBlocked = true; });
    var img = new Image();
    img.src = "https://escape.invalid/x.png";
    var audio = document.createElement("audio");
    audio.src = "data:audio/wav;base64,AA==";
    document.body.appendChild(audio);
    Promise.all([fetchP, new Promise(function (r) { setTimeout(r, 350); })]).then(function () {
      document.removeEventListener("securitypolicyviolation", onV, true);
      audio.remove();
      setReport(JSON.stringify({ evalBlocked: evalBlocked, fetchBlocked: fetchBlocked, seen: seen }));
    });
  }, []);
  return (
    <main style={{ padding: 16 }}>
      <h1>FRAME_OK</h1>
      <pre id="csp-report">{report}</pre>
      <button type="button" id="frame-escape" onClick={() => { location.href = "https://escape.invalid/"; }}>FrameEscape</button>
    </main>
  );
}
`;
const frameNote = (): FakeNote => ({
  id: "F-1", path: "Parachute/Frame", extension: "tsx", content: FRAME_TSX, tags: ["parachute-frame"],
  metadata: { frame: {} },
  createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z",
});
const fakeNotes = (): FakeNote[] => [
  { id: "A-host", path: "Parachute/Applets/Host", extension: "html", content: HOST_HTML, tags: ["applet"],
    metadata: { applet: { contract: 2, id: "host", name: "Host", access: [] }, embeds: [{ name: "stats", record: "A-stats", props: { label: "ok" } }] },
    createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" },
  { id: "A-stats", path: "Parachute/Applets/Stats", extension: "html", content: STATS_HTML, tags: ["applet"],
    metadata: { applet: { contract: 2, id: "stats", name: "Stats", access: [] } },
    createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" },
  { id: "A-escape", path: "Parachute/Applets/Escape", extension: "html", content: ESCAPE_HTML, tags: ["applet"],
    metadata: { applet: { contract: 2, id: "escape", name: "Escape", access: [] } },
    createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" },
  { id: "A-slow", path: "Parachute/Applets/Slow", extension: "html", content: SLOW_HTML, tags: ["applet"],
    metadata: { applet: { contract: 2, id: "slow", name: "Slow", access: [] } },
    createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" },
];
/** Navigate within the same window so the in-memory proxy verdict stays alive. */
async function spaNavigate(page: Page, path: string) {
  await page.evaluate((p) => {
    history.pushState({}, "", p);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, path);
}
/** Serve the fake vault in-process through Playwright routing (zero external network traffic). */
async function mountFakeHub(page: Page, notes = fakeNotes()) {
  await page.context().route("https://hub.invalid/**", async (route) => {
    const url = new URL(route.request().url());
    const q = url.searchParams;
    if (url.pathname === "/vault/home/api/notes") {
      const tagged = (n: FakeNote, tag: string) => n.tags.some((t) => t === tag || t.startsWith(`${tag}/`));
      let out = notes.filter((n) => (!q.get("id") || n.id === q.get("id")) && (!q.get("tag") || tagged(n, q.get("tag")!))
        && (!q.get("path_prefix") || n.path.toLowerCase().startsWith(q.get("path_prefix")!.toLowerCase())));
      const limit = Number(q.get("limit") ?? 0);
      if (limit) out = out.slice(0, limit);
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(out) });
      return;
    }
    await route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "not_found" }) });
  });
}
async function allowCard(page: Page) {
  const allow = page.getByRole("button", { name: "Allow", exact: true });
  await expect(allow).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(850);
  await allow.click();
}
const appletPath = (id: string) => `/v/${encodeURIComponent(VAULT.key)}/a/${id}`;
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
  expect(r.kept?.proxy).toBeUndefined();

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

test("an applet and an embed load through the proxy once it passes, and a proxied applet violation stops it", async ({ page }) => {
  const { proxy, shell } = await both();
  // Dark app theme while OS prefers light: the hardest case for iframe color-scheme transparency (Claude N4).
  await page.emulateMedia({ colorScheme: "light" });
  const darkThemeNote: FakeNote = {
    id: "T-dark", path: "Parachute/Theme", extension: "md", content: "", tags: ["parachute-theme"],
    metadata: { theme: { scheme: "dark" } },
    createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z",
  };
  await firstStart(page, shell.origin, proxy.origin, false, "/", { scheme: "dark" });
  await mountFakeHub(page, [...fakeNotes(), darkThemeNote]);
  const r = await run(page);
  expect(r.kept?.mode).toMatch(PASS);
  expect(r.kept?.proxy).toBeUndefined();

  const src = `${proxy.origin}/sandbox.html?shell=${encodeURIComponent(shell.origin)}`;
  const loadsBefore = proxy.seen.filter((s) => s === "GET /sandbox.html").length;
  await spaNavigate(page, appletPath("A-host"));
  await allowCard(page);

  const hostFrame = page.locator('iframe.applet-frame[title="Host"]');
  await expect(hostFrame).toBeVisible({ timeout: 15_000 });
  await expect(hostFrame).toHaveAttribute("src", src);
  expect(await hostFrame.evaluate((el) => el.hasAttribute("srcdoc"))).toBe(false);
  await expect(page.frameLocator('iframe.applet-frame[title="Host"]').frameLocator("#inner").getByText("HOST_OK")).toBeVisible({ timeout: 15_000 });

  const review = page.getByRole("button", { name: "Review", exact: true });
  await expect(review).toBeVisible({ timeout: 15_000 });
  await review.click();
  await allowCard(page);

  const embedFrame = page.locator('iframe.embed-frame[title="Stats"]');
  await expect(embedFrame).toBeVisible({ timeout: 15_000 });
  await expect(embedFrame).toHaveAttribute("src", src);
  expect(await embedFrame.evaluate((el) => el.hasAttribute("srcdoc"))).toBe(false);
  await expect(page.frameLocator('iframe.embed-frame[title="Stats"]').frameLocator("#inner").getByText("EMBED_OK")).toBeVisible({ timeout: 15_000 });

  // Verify the proxied embed background stays transparent to the shell's dark ground (not an opaque light or #121212 box).
  expect(await page.evaluate(() => document.documentElement.style.colorScheme)).toBe("dark");
  const innerBg = await page.frameLocator('iframe.embed-frame[title="Stats"]').frameLocator("#inner").locator("body").evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(innerBg).toBe("rgba(0, 0, 0, 0)");
  const shellBg = await embedFrame.evaluate((el) => {
    let cur: HTMLElement | null = el.parentElement;
    while (cur) {
      const bg = getComputedStyle(cur).backgroundColor;
      const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
      if (m && (m[4] === undefined || Number(m[4]) > 0)) return [Number(m[1]), Number(m[2]), Number(m[3])];
      cur = cur.parentElement;
    }
    return null;
  });
  expect(shellBg).not.toBeNull();
  const box = (await embedFrame.boundingBox())!;
  const png = await page.screenshot();
  const sample = await page.evaluate(async ({ b64, x, y }) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const cv = document.createElement("canvas");
    cv.width = img.width;
    cv.height = img.height;
    const ctx = cv.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    const sx = img.width / window.innerWidth;
    const sy = img.height / window.innerHeight;
    return Array.from(ctx.getImageData(Math.round(x * sx), Math.round(y * sy), 1, 1).data).slice(0, 3);
  }, { b64: png.toString("base64"), x: box.x + box.width - 20, y: box.y + box.height / 2 });
  expect(sample).toEqual(shellBg);
  expect(sample).not.toEqual([18, 18, 18]);
  expect(sample).not.toEqual([255, 255, 255]);

  // A slow applet whose inline script blocks > 5 s does not trip the proxy handshake timeout (px:ack ran first).
  await spaNavigate(page, appletPath("A-slow"));
  await allowCard(page);
  const slowFrame = page.locator('iframe.applet-frame[title="Slow"]');
  await expect(slowFrame).toBeVisible({ timeout: 15_000 });
  await expect(slowFrame).toHaveAttribute("src", src);
  await expect(page.frameLocator('iframe.applet-frame[title="Slow"]').frameLocator("#inner").getByText("SLOW_OK")).toBeVisible({ timeout: 15_000 });
  await expect(slowFrame).toHaveAttribute("src", src);
  expect(await slowFrame.evaluate((el) => el.hasAttribute("srcdoc"))).toBe(false);

  await spaNavigate(page, appletPath("A-escape"));
  await allowCard(page);
  await expect(page.getByText("This applet tried to leave its sealed frame and was stopped.")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('iframe.applet-frame[title="Escape"]')).toHaveCount(0);
  // Host, Stats, Slow, and Escape each loaded sandbox.html once.
  expect(proxy.seen.filter((s) => s === "GET /sandbox.html").length).toBe(loadsBefore + 4);
});

test("when the proxy self-test fails, an applet and an embed still run by falling back to srcdoc", async ({ page }) => {
  const { proxy, shell } = await both({ frameSrc: "about: http://127.0.0.1:59999" });
  await firstStart(page, shell.origin, proxy.origin);
  await mountFakeHub(page);
  const r = await run(page);
  expect(r.kept?.mode).toMatch(PASS);
  expect(r.kept?.proxy).toBeUndefined();
  const loadsBefore = proxy.seen.filter((s) => s === "GET /sandbox.html").length;

  await spaNavigate(page, appletPath("A-host"));
  await allowCard(page);

  const hostFrame = page.locator('iframe.applet-frame[title="Host"]');
  await expect(hostFrame).toBeVisible({ timeout: 15_000 });
  expect(await hostFrame.evaluate((el) => el.getAttribute("src"))).toBeNull();
  expect(await hostFrame.evaluate((el) => el.hasAttribute("srcdoc"))).toBe(true);
  await expect(page.frameLocator('iframe.applet-frame[title="Host"]').getByText("HOST_OK")).toBeVisible({ timeout: 15_000 });

  const review = page.getByRole("button", { name: "Review", exact: true });
  await expect(review).toBeVisible({ timeout: 15_000 });
  await review.click();
  await allowCard(page);

  const embedFrame = page.locator('iframe.embed-frame[title="Stats"]');
  await expect(embedFrame).toBeVisible({ timeout: 15_000 });
  expect(await embedFrame.evaluate((el) => el.getAttribute("src"))).toBeNull();
  expect(await embedFrame.evaluate((el) => el.hasAttribute("srcdoc"))).toBe(true);
  await expect(page.frameLocator('iframe.embed-frame[title="Stats"]').getByText("EMBED_OK")).toBeVisible({ timeout: 15_000 });
  expect(proxy.seen.filter((s) => s === "GET /sandbox.html").length).toBe(loadsBefore);
});

test("FrameHost and BarHost load through the proxy once it passes, enforce FRAME_DOC_CSP, and stop on violations", async ({ page }) => {
  const { proxy, shell } = await both();
  await page.emulateMedia({ colorScheme: "light" });
  // Start on /settings/applets so KeptFrame does not mount during the startup probe.
  await firstStart(page, shell.origin, proxy.origin, false, "/settings/applets", { scheme: "dark" });
  await mountFakeHub(page, [...fakeNotes(), frameNote()]);
  const r = await run(page);
  expect(r.kept?.mode).toMatch(PASS);
  expect(r.kept?.proxy).toBeUndefined();

  const src = `${proxy.origin}/sandbox.html?shell=${encodeURIComponent(shell.origin)}`;
  const loadsBefore = proxy.seen.filter((s) => s === "GET /sandbox.html").length;
  await spaNavigate(page, "/applets");

  const useIt = page.getByRole("button", { name: "Use it", exact: true });
  await expect(useIt).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(850);
  await useIt.click();

  const frameEl = page.locator('iframe.app-frame[data-frame="vault"]');
  const barEl = page.locator('iframe.home-bar-slot[data-frame="bar"]');
  await expect(frameEl).toBeVisible({ timeout: 15_000 });
  await expect(barEl).toBeVisible({ timeout: 15_000 });
  await expect(frameEl).toHaveAttribute("src", src);
  await expect(barEl).toHaveAttribute("src", src);
  expect(await frameEl.evaluate((el) => el.hasAttribute("srcdoc"))).toBe(false);
  expect(await barEl.evaluate((el) => el.hasAttribute("srcdoc"))).toBe(false);

  const frameInner = page.frameLocator('iframe.app-frame[data-frame="vault"]').frameLocator("#inner");
  const barInner = page.frameLocator('iframe.home-bar-slot[data-frame="bar"]').frameLocator("#inner");
  await expect(frameInner.getByRole("heading", { name: "FRAME_OK" })).toBeVisible({ timeout: 15_000 });
  await expect(barInner.locator("#bar-status")).toHaveText("BAR_OK", { timeout: 15_000 });

  // FRAME_DOC_CSP is enforced inside the proxy, including media-src falling back to default-src 'none' even though
  // sandbox.html's header permits media-src data: blob:.
  await expect(frameInner.locator("#csp-report")).not.toHaveText("pending", { timeout: 15_000 });
  const cspReport = JSON.parse((await frameInner.locator("#csp-report").textContent())!) as { evalBlocked: boolean; fetchBlocked: boolean; seen: string[] };
  expect(cspReport.evalBlocked).toBe(true);
  expect(cspReport.fetchBlocked).toBe(true);
  expect(cspReport.seen.some((d) => d.startsWith("script-src"))).toBe(true);
  expect(cspReport.seen.some((d) => d.startsWith("connect-src"))).toBe(true);
  expect(cspReport.seen.some((d) => d.startsWith("img-src"))).toBe(true);
  expect(cspReport.seen.some((d) => d.startsWith("media-src"))).toBe(true);

  // Verify the proxied BarHost stays transparent to the shell's dark bar ground (even while OS prefers light).
  const barBg = await barEl.evaluate((el) => {
    let cur: HTMLElement | null = el.parentElement;
    while (cur) {
      const bg = getComputedStyle(cur).backgroundColor;
      const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
      if (m && (m[4] === undefined || Number(m[4]) > 0)) return [Number(m[1]), Number(m[2]), Number(m[3])];
      cur = cur.parentElement;
    }
    return null;
  });
  expect(barBg).not.toBeNull();
  const barBox = (await barEl.boundingBox())!;
  const png = await page.screenshot();
  const barSample = await page.evaluate(async ({ b64, x, y }) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const cv = document.createElement("canvas");
    cv.width = img.width;
    cv.height = img.height;
    const ctx = cv.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    const sx = img.width / window.innerWidth;
    const sy = img.height / window.innerHeight;
    return Array.from(ctx.getImageData(Math.round(x * sx), Math.round(y * sy), 1, 1).data).slice(0, 3);
  }, { b64: png.toString("base64"), x: barBox.x + barBox.width - 12, y: barBox.y + barBox.height / 2 });
  expect(barSample).toEqual(barBg);

  // BarHost escape triggers a proxy frame-src violation and restores the app's own bar.
  await barInner.locator("#bar-escape").click();
  await expect(barEl).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator("nav.home-bar")).not.toHaveClass(/home-bar-slotted/);
  // barFailed is persisted synchronously on px:violation before unmount; poll in case a co-emitted px:load arrived first.
  await expect.poll(async () => {
    const raw = await page.evaluate(() => localStorage.getItem("parachute.frames.v1"));
    return raw ? (JSON.parse(raw) as { barFailed?: { why?: string } }).barFailed?.why : undefined;
  }, { timeout: 5_000 }).toBe("it tried to leave its sealed frame");

  // FrameHost escape triggers a proxy frame-src violation, persists the failure, and falls back to the built-in frame (also proxied).
  await frameInner.locator("#frame-escape").click();
  await expect(page.locator('iframe.app-frame[data-frame="built-in"]')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('iframe.app-frame[data-frame="built-in"]')).toHaveAttribute("src", src);
  expect(await page.locator('iframe.app-frame[data-frame="built-in"]').evaluate((el) => el.hasAttribute("srcdoc"))).toBe(false);
  await expect.poll(async () => {
    const raw = await page.evaluate(() => localStorage.getItem("parachute.frames.v1"));
    return raw ? (JSON.parse(raw) as { failed?: { why?: string } }).failed?.why : undefined;
  }, { timeout: 5_000 }).toBe("it tried to leave its sealed frame");
  // Vault frame, Bar, and replacement built-in frame each loaded sandbox.html once.
  expect(proxy.seen.filter((s) => s === "GET /sandbox.html").length).toBe(loadsBefore + 3);
});

test("when the proxy self-test fails, FrameHost and BarHost fall back to srcdoc", async ({ page }) => {
  const { proxy, shell } = await both({ frameSrc: "about: http://127.0.0.1:59999" });
  await firstStart(page, shell.origin, proxy.origin, false, "/settings/applets");
  await mountFakeHub(page, [...fakeNotes(), frameNote()]);
  const r = await run(page);
  expect(r.kept?.mode).toMatch(PASS);
  const loadsBefore = proxy.seen.filter((s) => s === "GET /sandbox.html").length;

  await spaNavigate(page, "/applets");
  const useIt = page.getByRole("button", { name: "Use it", exact: true });
  await expect(useIt).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(850);
  await useIt.click();

  const frameEl = page.locator('iframe.app-frame[data-frame="vault"]');
  const barEl = page.locator('iframe.home-bar-slot[data-frame="bar"]');
  await expect(frameEl).toBeVisible({ timeout: 15_000 });
  await expect(barEl).toBeVisible({ timeout: 15_000 });
  expect(await frameEl.evaluate((el) => el.getAttribute("src"))).toBeNull();
  expect(await frameEl.evaluate((el) => el.hasAttribute("srcdoc"))).toBe(true);
  expect(await barEl.evaluate((el) => el.getAttribute("src"))).toBeNull();
  expect(await barEl.evaluate((el) => el.hasAttribute("srcdoc"))).toBe(true);
  await expect(page.frameLocator('iframe.app-frame[data-frame="vault"]').getByRole("heading", { name: "FRAME_OK" })).toBeVisible({ timeout: 15_000 });
  await expect(page.frameLocator('iframe.home-bar-slot[data-frame="bar"]').locator("#bar-status")).toHaveText("BAR_OK", { timeout: 15_000 });
  expect(proxy.seen.filter((s) => s === "GET /sandbox.html").length).toBe(loadsBefore);
});

// The web build's own way to a proxy (docs/HOSTING.md): told of its origin when it is built, with no seam and no shell. The
// dev and preview servers serve the proxy themselves. Its page may frame that origin, so no frame of it is ever srcdoc: off
// until the self-test passes there. Not told of one: srcdoc, and a policy that frames nothing else.
/** Keep note of every srcdoc the app's page gives a frame, from its first moment. */
const watchSrcdoc = (page: Page) => page.addInitScript(() => {
  if (window.top !== window) return;
  const w = window as unknown as { __srcdocs: string[] };
  w.__srcdocs = [];
  const note = (n: Node) => { if (n instanceof Element) for (const f of [n, ...n.querySelectorAll("iframe")]) if (f.hasAttribute("srcdoc")) w.__srcdocs.push(f.getAttribute("title") ?? ""); };
  new MutationObserver((ms) => ms.forEach((m) => { note(m.target); m.addedNodes.forEach(note); })).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["srcdoc"] });
});
const srcdocs = (page: Page) => page.evaluate(() => (window as unknown as { __srcdocs: string[] }).__srcdocs);
const webServers = { preview: "a built app", dev: "the dev server" } as const;
for (const kind of ["preview", "dev"] as const) test(`${webServers[kind]} told of a sandbox origin runs its applets through it, and stops one that leaves`, async ({ page, request }) => {
  const own = webPorts(Number(new URL(upstream()).port))[kind], app = `http://localhost:${own.app}`;
  const csp = (await request.get(`${app}/`)).headers()["content-security-policy"];
  expect(csp).toContain(`frame-src about: ${own.sandbox}`);
  // the built page runs no inline script; the dev server's needs one of its own (@vitejs/plugin-react)
  expect(csp).toContain(kind === "preview" ? "; script-src 'self';" : "; script-src 'self' 'unsafe-inline';");
  if (kind === "preview") {
    const hosted = await (await request.get(`${app}/hosted.json`)).json() as { sandbox?: string; csp: string };
    expect(hosted.sandbox).toBe(own.sandbox);
    expect(hosted.csp).toContain(`frame-src about: ${own.sandbox};`);
    expect(hosted.csp).toContain("; script-src 'self';");
    expect(csp).toBe(previewCsp(hosted.csp));
  }
  // the proxy's page is its own origin's alone, and only this app's page may frame it
  const proxyPage = await request.get(`${own.sandbox}/sandbox.html`);
  expect(proxyPage.headers()["content-security-policy"]).toContain(`frame-ancestors http://localhost:${own.app} http://127.0.0.1:${own.app}`);
  expect(await (await request.get(`${app}/sandbox.html`)).text()).not.toContain("Parachute Sandbox");

  // the proxy's answers are held until the waiting was seen: the check takes about a second
  let answers = () => {};
  const held = new Promise<void>((ok) => { answers = ok; });
  await page.route(`${own.sandbox}/**`, async (r) => { await held; await r.continue(); });
  await watchSrcdoc(page);
  const refusals: string[] = [];
  page.on("console", (m) => { if (/Content Security Policy/.test(m.text()) && /script-src/.test(m.text())) refusals.push(m.text()); });
  await firstStart(page, app, null, false, "/applets");
  await mountFakeHub(page);
  // the app's own frame waits for the self-test, which runs there alone, and is drawn once it passes
  await expect(page.getByText("Checking that applets are sealed on this device…")).toBeVisible();
  await expect(page.locator("iframe.app-frame")).toHaveCount(0);
  await expect(page.locator(PROBE)).toHaveCount(1);
  const going = run(page), src = `${own.sandbox}/sandbox.html?shell=${encodeURIComponent(app)}`;
  answers();
  const r = await going;
  expect(r.frames).toEqual([{ src, srcdoc: false }]);
  // this window's alone: nothing kept that a srcdoc gate could open on
  expect(r.kept).toBeNull();
  await expect(page.locator("iframe.app-frame")).toHaveAttribute("src", src);

  await spaNavigate(page, appletPath("A-host"));
  await allowCard(page);
  const frame = page.locator('iframe.applet-frame[title="Host"]');
  await expect(frame).toHaveAttribute("src", src, { timeout: 15_000 });
  expect(await frame.evaluate((el) => el.hasAttribute("srcdoc"))).toBe(false);
  await expect(page.frameLocator('iframe.applet-frame[title="Host"]').frameLocator("#inner").getByText("HOST_OK")).toBeVisible({ timeout: 15_000 });

  await spaNavigate(page, appletPath("A-escape"));
  await allowCard(page);
  await expect(page.getByText("This applet tried to leave its sealed frame and was stopped.")).toBeVisible({ timeout: 15_000 });
  expect(await srcdocs(page)).toEqual([]);
  // nothing the app or its frames did needed an inline script in the page; one put there is refused
  expect(refusals).toEqual([]);
  expect(await injectInline(page)).toEqual(kind === "preview" ? REFUSED : RAN);
});

test("a built app told of a sandbox origin that doesn't answer draws no frame, srcdoc or other, says why, and carries on once it does", async ({ page }) => {
  const own = webPorts(Number(new URL(upstream()).port)).preview, app = `http://localhost:${own.app}`;
  await page.route(`${own.sandbox}/**`, (r) => r.abort());
  const asked: string[] = [];
  page.on("request", (r) => { if (r.url().startsWith(own.sandbox)) asked.push(r.url()); });
  await watchSrcdoc(page);
  await firstStart(page, app, null, false, "/applets");
  // an applet that would take what it read to the sandbox origin, which the page's policy lets a frame go to
  await mountFakeHub(page, fakeNotes().map((n) => (n.id === "A-escape" ? { ...n, content: n.content.replace("https://escape.invalid/", `${own.sandbox}/sandbox.html?note=secret`) } : n)));
  await expect(page.getByText("This is off on this device: the address it runs on didn't answer.")).toBeVisible({ timeout: 20_000 });
  await spaNavigate(page, appletPath("A-escape"));
  await expect(page.getByText("Applets are off on this device: the address they run on didn't answer.")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("iframe")).toHaveCount(0);
  await spaNavigate(page, "/parts");
  await expect(page.locator("main.applet-screen").getByText("This is off on this device: the address it runs on didn't answer.")).toBeVisible({ timeout: 15_000 });
  expect(await srcdocs(page)).toEqual([]);

  // it answers again: Settings' check turns them on, and the same applet is stopped inside the proxy, its address never asked for
  await page.unroute(`${own.sandbox}/**`);
  await spaNavigate(page, "/settings/applets");
  await page.getByRole("button", { name: "Check again that applets are sealed" }).click();
  await expect(page.getByText(/^Applets run (sealed|approved code only) here/)).toBeVisible({ timeout: 60_000 });
  await spaNavigate(page, appletPath("A-escape"));
  await allowCard(page);
  await expect(page.getByText("This applet tried to leave its sealed frame and was stopped.")).toBeVisible({ timeout: 15_000 });
  expect(asked.filter((u) => u.includes("note="))).toEqual([]);
  expect(await srcdocs(page)).toEqual([]);
});

test("a built app not told of a sandbox origin keeps srcdoc, and its policy frames nothing else", async ({ page, request }) => {
  const app = upstream();
  const csp = (await request.get(`${app}/`)).headers()["content-security-policy"];
  expect(csp).toMatch(/frame-src about:(;|$)/);
  const hosted = await (await request.get(`${app}/hosted.json`)).json() as { sandbox?: string; csp: string };
  expect(hosted).not.toHaveProperty("sandbox");
  expect(hosted.csp).toContain("frame-src about:;");
  // its srcdoc frames inherit the page's policy, so the page still runs an inline script
  expect(hosted.csp).toContain("; script-src 'self' 'unsafe-inline';");
  expect(csp).toBe(previewCsp(hosted.csp));
  await firstStart(page, app, null);
  await mountFakeHub(page);
  const r = await run(page);
  expect(r.kept?.mode).toMatch(PASS);
  // (a frame just made has neither yet: its srcdoc goes in a moment later)
  expect(r.frames.every((f) => f.src === null)).toBe(true);
  expect(r.frames.some((f) => f.srcdoc)).toBe(true);
  await spaNavigate(page, appletPath("A-host"));
  await allowCard(page);
  const frame = page.locator('iframe.applet-frame[title="Host"]');
  await expect(frame).toBeVisible({ timeout: 15_000 });
  expect(await frame.evaluate((el) => [el.getAttribute("src"), el.hasAttribute("srcdoc")])).toEqual([null, true]);
  await expect(page.frameLocator('iframe.applet-frame[title="Host"]').getByText("HOST_OK")).toBeVisible({ timeout: 15_000 });
  expect(await injectInline(page)).toEqual(RAN);
});
