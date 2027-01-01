// Standalone Playwright spike for docs/design/APPLET-ORIGIN.md (Open experiments #2 and #3).
// Serves the real sandbox/sandbox.html and sandbox/sandbox.js on 127.0.0.1:0 and a minimal shell
// page with `script-src 'self'` (no 'unsafe-inline') on localhost:0. No hub required.
import { createServer, type Server } from "node:http";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./test";

const SANDBOX_DIR = join(import.meta.dirname, "..", "sandbox");
const SANDBOX_HTML = readFileSync(join(SANDBOX_DIR, "sandbox.html"));
const SANDBOX_JS = readFileSync(join(SANDBOX_DIR, "sandbox.js"));

const NO_DEVICES = "microphone 'none'; camera 'none'; display-capture 'none'; geolocation 'none'";
// Loopback port that CSP frame-src about: blocks before any connection leaves.
const NAV_PROBE_URL = "http://127.0.0.1:59999/selftest-nav";

const listen = (server: Server, host: string) =>
  new Promise<number>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, host, () => resolve((server.address() as { port: number }).port));
  });

const close = (server: Server) => new Promise<void>((resolve) => server.close(() => resolve()));

async function startHarness(sandboxScriptSrc: string) {
  let shellOrigin = "";
  const shellServerRequests: string[] = [];
  const sandboxServerRequests: string[] = [];
  const sandboxServer = createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    sandboxServerRequests.push(`${req.method} ${req.url ?? "/"}`);
    const common = {
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
    };
    if (req.method !== "GET") {
      res.writeHead(405, { ...common, "allow": "GET", "content-type": "text/plain" });
      res.end("method not allowed");
      return;
    }
    if (path === "/sandbox.html") {
      const csp = `default-src 'none'; script-src ${sandboxScriptSrc}; style-src 'self' 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; frame-src about:; form-action 'none'; base-uri 'none'; frame-ancestors ${shellOrigin}`;
      res.writeHead(200, { ...common, "content-type": "text/html; charset=utf-8", "content-security-policy": csp });
      res.end(SANDBOX_HTML);
      return;
    }
    if (path === "/sandbox.js") {
      res.writeHead(200, { ...common, "content-type": "text/javascript; charset=utf-8", "content-security-policy": `default-src 'none'; connect-src 'none'; frame-ancestors ${shellOrigin}` });
      res.end(SANDBOX_JS);
      return;
    }
    res.writeHead(404, { ...common, "content-type": "text/plain" });
    res.end("not found");
  });
  const sandboxPort = await listen(sandboxServer, "127.0.0.1");
  const sandboxOrigin = `http://127.0.0.1:${sandboxPort}`;

  const shellJs = `
    window.__events = [];
    window.__shellViolations = [];
    document.addEventListener("securitypolicyviolation", (e) => {
      window.__shellViolations.push({
        directive: e.effectiveDirective || e.violatedDirective || "",
        blockedURI: e.blockedURI || "",
      });
    }, true);
    window.addEventListener("message", (e) => {
      const frame = document.getElementById("px");
      if (!frame || e.source !== frame.contentWindow) return;
      const d = e.data;
      const active = document.activeElement;
      const record = {
        origin: e.origin,
        data: d,
        isActive: Boolean(navigator.userActivation && navigator.userActivation.isActive),
        activeIsOuter: active === frame,
        activeTag: active ? active.tagName : null,
      };
      if (d && d.px === "msg" && d.data && d.data.kind === "buf-echo") {
        record.isArrayBuffer = d.data.buf instanceof ArrayBuffer;
        record.bytes = d.data.buf instanceof ArrayBuffer ? Array.from(new Uint8Array(d.data.buf)) : null;
      }
      window.__events.push(record);
    });
    window.__mountProxy = () => {
      const f = document.createElement("iframe");
      f.id = "px";
      f.title = "Sandbox proxy";
      f.setAttribute("sandbox", "allow-scripts");
      f.setAttribute("allow", ${JSON.stringify(NO_DEVICES)});
      f.referrerPolicy = "no-referrer";
      f.style.width = "320px";
      f.style.height = "160px";
      f.src = ${JSON.stringify(`${sandboxOrigin}/sandbox.html`)} + "?shell=" + encodeURIComponent(location.origin);
      document.getElementById("host").replaceChildren(f);
      return new Promise((resolve) => f.addEventListener("load", () => resolve(), { once: true }));
    };
    window.__loadDoc = (srcdoc, token) => {
      const f = document.getElementById("px");
      // Outer iframe has sandbox="allow-scripts" (opaque origin), so targetOrigin must be "*".
      f.contentWindow.postMessage({ px: "load", srcdoc, token }, "*");
    };
    window.__sendMsg = (data) => {
      const f = document.getElementById("px");
      f.contentWindow.postMessage({ px: "msg", data }, "*");
    };
    window.__loadRapid = (docA, tokA, docB, tokB) => {
      const f = document.getElementById("px");
      f.contentWindow.postMessage({ px: "load", srcdoc: docA, token: tokA }, "*");
      f.contentWindow.postMessage({ px: "load", srcdoc: docB, token: tokB }, "*");
    };
  `;

  const shellHtml = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>Shell Spike</title></head>
<body>
  <div id="host"></div>
  <script src="/shell.js"></script>
  <script>window.__inlineRan = true;</script>
</body>
</html>`;

  const activationJs = `
    const host = document.getElementById("host");
    const f = document.createElement("iframe");
    f.id = "px";
    f.title = "Sandbox proxy";
    f.setAttribute("sandbox", "allow-scripts");
    f.setAttribute("allow", ${JSON.stringify(NO_DEVICES)});
    f.referrerPolicy = "no-referrer";
    f.style.width = "320px";
    f.style.height = "160px";
    f.src = ${JSON.stringify(`${sandboxOrigin}/sandbox.html`)} + "?shell=" + encodeURIComponent(location.origin);

    const innerDoc = [
      '<!doctype html><html>',
      '<head><meta http-equiv="Content-Security-Policy" content="default-src \\'none\\'; script-src \\'unsafe-inline\\'; style-src \\'unsafe-inline\\'; connect-src \\'none\\'; frame-src \\'none\\'; form-action \\'none\\'; base-uri \\'none\\'"></head>',
      '<body style="margin:0;padding:0">',
      '<button id="tap" style="position:fixed;left:0;top:0;width:120px;height:40px">Tap me</button>',
      '<script>',
      'var btn = document.getElementById("tap");',
      'btn.addEventListener("click", function () {',
      '  var ua = navigator.userActivation;',
      '  parent.postMessage({ kind: "tap", innerActive: Boolean(ua && ua.isActive), innerHasBeenActive: Boolean(ua && ua.hasBeenActive) }, "*");',
      '});',
      'window.addEventListener("load", function () {',
      '  var r = btn.getBoundingClientRect();',
      '  parent.postMessage({ kind: "rect", left: r.left, top: r.top, width: r.width, height: r.height }, "*");',
      '});',
      '<\\/script></body></html>',
    ].join("");

    let loaded = false;
    let innerRect = null;
    let baselineTimer = null;
    let announcedReady = false;
    function scheduleBaseline() {
      if (!loaded || !innerRect || baselineTimer || announcedReady) return;
      baselineTimer = setTimeout(() => {
        baselineTimer = null;
        waitInactiveBaseline();
      }, 200);
    }
    function waitInactiveBaseline() {
      const ua = navigator.userActivation;
      const outer = f.getBoundingClientRect();
      const tapX = outer.left + innerRect.left + innerRect.width / 2;
      const tapY = outer.top + innerRect.top + innerRect.height / 2;
      if (!ua) {
        console.log("ACTIVATION_READY " + JSON.stringify({ hasApi: false, isActive: false, hasBeenActive: false, tapX, tapY }));
        return;
      }
      if (!ua.isActive) {
        if (!announcedReady) {
          announcedReady = true;
          console.log("ACTIVATION_READY " + JSON.stringify({ hasApi: true, isActive: ua.isActive, hasBeenActive: ua.hasBeenActive, tapX, tapY }));
        }
        return;
      }
      baselineTimer = setTimeout(() => {
        baselineTimer = null;
        waitInactiveBaseline();
      }, 100);
    }

    window.addEventListener("message", (e) => {
      if (e.source !== f.contentWindow) return;
      const d = e.data;
      if (d && d.px === "load" && d.token === "act") {
        loaded = true;
        scheduleBaseline();
      } else if (d && d.px === "msg" && d.data && d.data.kind === "rect") {
        innerRect = d.data;
        scheduleBaseline();
      } else if (d && d.px === "msg" && d.data && d.data.kind === "tap") {
        const ua = navigator.userActivation;
        const active = document.activeElement;
        console.log("ACTIVATION_TAP " + JSON.stringify({
          hasApi: Boolean(ua),
          isActive: Boolean(ua && ua.isActive),
          hasBeenActive: Boolean(ua && ua.hasBeenActive),
          activeIsOuter: active === f,
          activeTag: active ? active.tagName : null,
          innerActive: d.data.innerActive,
          innerHasBeenActive: d.data.innerHasBeenActive,
        }));
      }
    });

    f.addEventListener("load", () => {
      f.contentWindow.postMessage({ px: "load", srcdoc: innerDoc, token: "act" }, "*");
    }, { once: true });
    host.replaceChildren(f);
  `;

  const activationHtml = `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Activation Spike</title>
  <style>html, body, #host, #px { margin: 0; padding: 0; border: 0; width: 320px; height: 160px; display: block; overflow: hidden; }</style>
</head>
<body>
  <div id="host"></div>
  <script src="/activation.js"></script>
</body>
</html>`;

  const shellServer = createServer((req, res) => {
    shellServerRequests.push(`${req.method} ${req.url ?? "/"}`);
    const path = (req.url ?? "/").split("?")[0];
    const csp = `default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; frame-src ${sandboxOrigin}; connect-src 'none'`;
    if (path === "/shell.js") {
      res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "content-security-policy": csp });
      res.end(shellJs);
      return;
    }
    if (path === "/activation.js") {
      res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "content-security-policy": csp });
      res.end(activationJs);
      return;
    }
    if (path === "/activation") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-security-policy": csp });
      res.end(activationHtml);
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-security-policy": csp });
    res.end(shellHtml);
  });
  const shellPort = await listen(shellServer, "localhost");
  shellOrigin = `http://localhost:${shellPort}`;

  return {
    shellOrigin,
    sandboxOrigin,
    sandboxServerRequests,
    shellServerRequests,
    close: async () => {
      await Promise.all([close(shellServer), close(sandboxServer)]);
    },
  };
}

type ShellEvent = {
  origin: string;
  data: { px?: string; token?: string; directive?: string; blockedURI?: string; data?: Record<string, unknown> };
  isActive: boolean;
  activeIsOuter: boolean;
  activeTag: string | null;
  isArrayBuffer?: boolean;
  bytes?: number[] | null;
};

test("experiment #2: outer sandbox=allow-scripts loads ./sandbox.js under script-src 'self'", async ({ page }) => {
  const h = await startHarness("'self'");
  const consoleMessages: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (m) => consoleMessages.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => pageErrors.push(String(e)));

  try {
    await page.goto(`${h.shellOrigin}/`);
    // Shell itself enforces script-src 'self' (no 'unsafe-inline').
    const inlineRan = await page.evaluate(() => (window as unknown as { __inlineRan?: boolean }).__inlineRan);
    expect(inlineRan).toBeUndefined();

    await page.evaluate(() => (window as unknown as { __mountProxy: () => Promise<void> }).__mountProxy());
    await page.evaluate(() => (window as unknown as { __loadDoc: (s: string, t: string) => void }).__loadDoc("<!doctype html><html><body>ok</body></html>", "exp2"));

    await expect.poll(async () => {
      const events = await page.evaluate(() => (window as unknown as { __events: ShellEvent[] }).__events);
      return events.map((e) => e.data);
    }, { timeout: 5000 }).toEqual([{ px: "ack", token: "exp2" }, { px: "load", token: "exp2" }]);

    // No script-src violation inside sandbox.html when loading ./sandbox.js under 'self'.
    const scriptViolations = await page.evaluate(() =>
      (window as unknown as { __events: ShellEvent[] }).__events.filter(
        (e) => e.data.px === "violation" && (e.data.directive ?? "").startsWith("script-src"),
      ),
    );
    expect(scriptViolations).toEqual([]);
    expect(consoleMessages.some((t) => /sandbox\.js/.test(t) && /Content Security Policy|Refused to load/.test(t))).toBe(false);
    // Outer iframe has sandbox="allow-scripts" (opaque origin), so messages from it arrive with origin "null".
    const origins = await page.evaluate(() => (window as unknown as { __events: ShellEvent[] }).__events.map((e) => e.origin));
    expect(origins).toEqual(["null", "null"]);
    expect(h.sandboxServerRequests.some((r) => r === "GET /sandbox.js")).toBe(true);
  } catch (err) {
    console.log("exp2 diagnostics:", {
      sandboxRequests: h.sandboxServerRequests,
      shellRequests: h.shellServerRequests,
      consoleMessages,
      pageErrors,
      events: await page.evaluate(() => (window as unknown as { __events?: unknown }).__events).catch(() => null),
      shellViolations: await page.evaluate(() => (window as unknown as { __shellViolations?: unknown }).__shellViolations).catch(() => null),
    });
    throw err;
  } finally {
    await h.close();
  }
});

test("experiment #3: anti-spoofing, ArrayBuffer, single load, rapid load replacement, and frame-src violations", async ({ page }) => {
  const h = await startHarness("'self' 'unsafe-inline'");

  try {
    await page.goto(`${h.shellOrigin}/`);
    const shellViolations = await page.evaluate(() => (window as unknown as { __shellViolations: { directive: string }[] }).__shellViolations);
    expect(shellViolations.some((v) => v.directive.startsWith("script-src"))).toBe(true);

    await page.evaluate(() => (window as unknown as { __mountProxy: () => Promise<void> }).__mountProxy());

    const innerDoc = `<!doctype html><html>
<head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'"></head>
<body>
  <button id="tap" style="width:120px;height:40px">Tap me</button>
  <script>
    // Attempt spoofing proxy control messages.
    parent.postMessage({ px: "violation", directive: "frame-src", blockedURI: "http://127.0.0.1:59999/forged" }, "*");
    parent.postMessage({ px: "load", token: "forged" }, "*");
    // Confirm opaque origin isolation.
    let parentBlocked = false, storageBlocked = false;
    try { void parent.document.body; } catch { parentBlocked = true; }
    try { localStorage.getItem("x"); } catch { storageBlocked = true; }
    parent.postMessage({ kind: "iso", origin: location.origin, parentBlocked, storageBlocked }, "*");
    // Trigger inner connect-src violation (must stay inside inner, not fire proxy violation).
    fetch("http://127.0.0.1:59999/inner-fetch").catch(() => {});
    // Echo ArrayBuffer back.
    window.addEventListener("message", (e) => {
      if (e.data && e.data.kind === "buf") {
        const view = new Uint8Array(e.data.buf);
        const out = new Uint8Array(view.length);
        for (let i = 0; i < view.length; i++) out[i] = view[i] ^ 0xff;
        parent.postMessage({ kind: "buf-echo", gotBuffer: e.data.buf instanceof ArrayBuffer, buf: out.buffer }, "*");
      }
    });
    // Click reports activation/focus observation to shell.
    document.getElementById("tap").addEventListener("click", () => {
      parent.postMessage({ kind: "tap", innerActive: Boolean(navigator.userActivation && navigator.userActivation.isActive) }, "*");
    });
  </script>
</body></html>`;

    await page.evaluate((doc) => (window as unknown as { __loadDoc: (s: string, t: string) => void }).__loadDoc(doc, "t1"), innerDoc);

    await expect.poll(async () => {
      const events = await page.evaluate(() => (window as unknown as { __events: ShellEvent[] }).__events);
      return events.some((e) => e.data.px === "load" && e.data.token === "t1")
        && events.some((e) => e.data.px === "msg" && e.data.data?.kind === "iso");
    }, { timeout: 5000 }).toBe(true);

    // ArrayBuffer round-trip.
    await page.evaluate(() => {
      const buf = new Uint8Array([1, 2, 3, 250, 255]).buffer;
      (window as unknown as { __sendMsg: (d: unknown) => void }).__sendMsg({ kind: "buf", buf });
    });
    await expect.poll(async () => {
      const events = await page.evaluate(() => (window as unknown as { __events: ShellEvent[] }).__events);
      return events.find((e) => e.data.px === "msg" && e.data.data?.kind === "buf-echo") ?? null;
    }, { timeout: 5000 }).toMatchObject({
      isArrayBuffer: true,
      bytes: [254, 253, 252, 5, 0],
      data: { px: "msg", data: { gotBuffer: true } },
    });

    // Anti-spoofing + single load + no inner connect-src leakage.
    const beforeNav = await page.evaluate(() => (window as unknown as { __events: ShellEvent[] }).__events);
    expect(beforeNav.filter((e) => e.data.px === "load")).toHaveLength(1);
    expect(beforeNav.filter((e) => e.data.px === "violation")).toEqual([]);
    expect(beforeNav.some((e) => e.data.px === "msg" && e.data.data?.px === "violation")).toBe(true);
    expect(beforeNav.some((e) => e.data.px === "msg" && e.data.data?.px === "load")).toBe(true);
    expect(beforeNav.find((e) => e.data.px === "msg" && e.data.data?.kind === "iso")?.data.data).toEqual({
      kind: "iso",
      origin: "null",
      parentBlocked: true,
      storageBlocked: true,
    });

    // One document per proxy page load: a second px:load cannot replace docA or steal its token; a violation stays stamped with rapid-a.
    await page.evaluate(() => (window as unknown as { __mountProxy: () => Promise<void> }).__mountProxy());
    await page.evaluate(() => { (window as unknown as { __events: ShellEvent[] }).__events = []; });
    await page.evaluate((navUrl) => {
      const docA = `<!doctype html><html><body><script>parent.postMessage({ kind: "rapid", which: "A" }, "*");location.href=${JSON.stringify(navUrl)};</script></body></html>`;
      const docB = `<!doctype html><html><body><script>parent.postMessage({ kind: "rapid", which: "B" }, "*");</script></body></html>`;
      (window as unknown as { __loadRapid: (a: string, ta: string, b: string, tb: string) => void }).__loadRapid(docA, "rapid-a", docB, "rapid-b");
    }, NAV_PROBE_URL);
    await expect.poll(async () => {
      const events = await page.evaluate(() => (window as unknown as { __events: ShellEvent[] }).__events);
      return events.some((e) => e.data.px === "violation" && e.data.token === "rapid-a")
        && events.some((e) => e.data.px === "msg" && e.data.token === "rapid-a" && e.data.data?.kind === "rapid" && e.data.data?.which === "A");
    }, { timeout: 5000 }).toBe(true);
    const rapidEvents = await page.evaluate(() => (window as unknown as { __events: ShellEvent[] }).__events);
    expect(rapidEvents.some((e) => e.data.token === "rapid-b")).toBe(false);
    expect(rapidEvents.some((e) => e.data.px === "msg" && e.data.data?.which === "B")).toBe(false);
    // Loading docB requires a fresh proxy page load, which binds cleanly under rapid-b.
    await page.evaluate(() => (window as unknown as { __mountProxy: () => Promise<void> }).__mountProxy());
    await page.evaluate(() => { (window as unknown as { __events: ShellEvent[] }).__events = []; });
    await page.evaluate(() => {
      const docB = `<!doctype html><html><body><script>parent.postMessage({ kind: "rapid", which: "B" }, "*");</script></body></html>`;
      (window as unknown as { __loadDoc: (s: string, t: string) => void }).__loadDoc(docB, "rapid-b");
    });
    await expect.poll(async () => {
      const events = await page.evaluate(() => (window as unknown as { __events: ShellEvent[] }).__events);
      return events.some((e) => e.data.px === "load" && e.data.token === "rapid-b")
        && events.some((e) => e.data.px === "msg" && e.data.token === "rapid-b" && e.data.data?.kind === "rapid" && e.data.data?.which === "B");
    }, { timeout: 5000 }).toBe(true);

    // Frame-src violation reporting for navigation vectors (self, meta, anchor, parse).
    const vectors = [
      `<!doctype html><html><body><script>location.href=${JSON.stringify(NAV_PROBE_URL)};</script></body></html>`,
      `<!doctype html><html><body><script>addEventListener('load',()=>setTimeout(()=>{location.href=${JSON.stringify(NAV_PROBE_URL)};},50));</script></body></html>`,
      `<!doctype html><html><body><script>var m=document.createElement('meta');m.httpEquiv='refresh';m.content='0;url=${NAV_PROBE_URL}';document.head.appendChild(m);</script></body></html>`,
      `<!doctype html><html><body><script>var a=document.createElement('a');a.href=${JSON.stringify(NAV_PROBE_URL)};document.body.appendChild(a);a.click();</script></body></html>`,
    ];
    for (let i = 0; i < vectors.length; i++) {
      await page.evaluate(() => (window as unknown as { __mountProxy: () => Promise<void> }).__mountProxy());
      await page.evaluate(() => { (window as unknown as { __events: ShellEvent[] }).__events = []; });
      await page.evaluate(([doc, tok]) => (window as unknown as { __loadDoc: (s: string, t: string) => void }).__loadDoc(doc, tok), [vectors[i], `nav-${i}`]);
      await expect.poll(async () => {
        const events = await page.evaluate(() => (window as unknown as { __events: ShellEvent[] }).__events);
        return events.some(
          (e) => e.data.px === "violation" && (e.data.directive ?? "").startsWith("frame-src") && (e.data.blockedURI ?? "").includes("127.0.0.1:59999"),
        );
      }, { timeout: 5000 }).toBe(true);
    }
  } finally {
    await h.close();
  }
});

test("experiment #3 (activation): real click or tap inside double iframe activates shell from inactive baseline", async ({ page, hasTouch }) => {
  // Touch activation through the double iframe passes on a local Pixel 7 run but not in CI's phone
  // project. It stays an open experiment (docs/design/APPLET-ORIGIN.md), to settle on Android WebView itself.
  test.skip(hasTouch, "touch activation is an open experiment; settle it on Android WebView");
  const h = await startHarness("'self' 'unsafe-inline'");

  try {
    // Zero page.evaluate or locator calls run before ACTIVATION_READY so Chromium never injects a user gesture.
    const readyPromise = page.waitForEvent("console", {
      predicate: (m) => m.text().startsWith("ACTIVATION_READY "),
      timeout: 15_000,
    });

    await page.goto(`${h.shellOrigin}/activation`);

    const ready = JSON.parse((await readyPromise).text().slice("ACTIVATION_READY ".length)) as {
      hasApi: boolean;
      isActive: boolean;
      hasBeenActive: boolean;
      tapX: number;
      tapY: number;
    };
    expect(Number.isFinite(ready.tapX)).toBe(true);
    expect(Number.isFinite(ready.tapY)).toBe(true);
    expect(ready.tapX).toBeGreaterThan(0);
    expect(ready.tapY).toBeGreaterThan(0);

    const tapPromise = page.waitForEvent("console", {
      predicate: (m) => m.text().startsWith("ACTIVATION_TAP "),
      timeout: 10_000,
    });
    expect(ready.hasApi).toBe(true);
    expect(ready.isActive).toBe(false);
    expect(ready.hasBeenActive).toBe(false);
    if (hasTouch) {
      await page.touchscreen.tap(ready.tapX, ready.tapY);
    } else {
      await page.mouse.click(ready.tapX, ready.tapY);
    }

    const tap = JSON.parse((await tapPromise).text().slice("ACTIVATION_TAP ".length)) as {
      hasApi: boolean;
      isActive: boolean;
      hasBeenActive: boolean;
      activeIsOuter: boolean;
      activeTag: string | null;
      innerActive: boolean;
      innerHasBeenActive: boolean;
    };
    expect(tap.hasApi).toBe(true);
    expect(tap.isActive).toBe(true);
    expect(tap.hasBeenActive).toBe(true);
    expect(tap.activeIsOuter).toBe(true);
    expect(tap.innerActive).toBe(true);
    expect(tap.innerHasBeenActive).toBe(true);
  } finally {
    await h.close();
  }
});
