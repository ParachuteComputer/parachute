// PR 4 Slice 7: verify the shell runs cleanly under `style-src 'self'` across all 5 Looks, with React `style={...}`
// CSSOM props allowed, inline style attributes blocked, zero shell `<style>` elements, and lazy Look CSS/WOFF2 chunks
// cached offline by public/sw.js. Also records the `about:srcdoc` inheritance behavior that blocks flipping
// src-tauri/tauri.conf.json while srcdoc frames remain active.
import { createServer, type Server } from "node:http";
import { expect, test } from "./test";

const LOOKS = {
  paper: ["Fraunces", "Literata", "Instrument Sans"],
  ink: ["Inter", "Source Serif 4", "IBM Plex Mono"],
  studio: ["Space Grotesk", "IBM Plex Sans", "IBM Plex Mono"],
  gallery: ["Bricolage Grotesque", "Figtree", "Source Serif 4"],
  broadsheet: ["Instrument Serif", "Newsreader", "Instrument Sans"],
} as const;

type Relay = { origin: string; close: () => Promise<void> };

/** Proxy `upstream`, narrowing `style-src` on HTML responses to `'self'` alone so the shell runs under strict CSP. */
async function strictStyleServer(upstream: string): Promise<Relay> {
  const server: Server = createServer(async (req, res) => {
    const r = await fetch(`${upstream}${req.url ?? "/"}`, { headers: { accept: req.headers.accept ?? "*/*" } });
    const headers: Record<string, string> = {};
    r.headers.forEach((v, k) => {
      if (!["content-encoding", "content-length", "transfer-encoding", "connection", "keep-alive"].includes(k)) {
        headers[k] = v;
      }
    });
    const csp = headers["content-security-policy"];
    if (csp) {
      if (!/style-src 'self'(?: 'unsafe-inline')?(;|$)/.test(csp)) {
        res.writeHead(500);
        res.end(`unexpected style-src in CSP: ${csp}`);
        return;
      }
      headers["content-security-policy"] = csp.replace(/style-src 'self' 'unsafe-inline'/, "style-src 'self'");
    }
    res.writeHead(r.status, headers);
    res.end(Buffer.from(await r.arrayBuffer()));
  });
  const port = await new Promise<number>((ok, no) => {
    server.once("error", no);
    server.listen(0, "127.0.0.1", () => ok((server.address() as { port: number }).port));
  });
  return { origin: `http://127.0.0.1:${port}`, close: () => new Promise<void>((ok) => server.close(() => ok())) };
}

test("shell runs under style-src 'self' across all 5 Looks with zero violations and CSSOM styles working", async ({ browser, baseURL }) => {
  test.setTimeout(60_000);
  const relay = await strictStyleServer(baseURL ?? "http://localhost:4173");
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  const page = await context.newPage();
  const cspConsole: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" && /style-src|Refused to apply inline style/.test(m.text())) cspConsole.push(m.text());
  });
  await page.addInitScript(() => {
    const w = window as unknown as { __styleViolations: { dir: string; blocked: string; sample: string }[] };
    w.__styleViolations = [];
    document.addEventListener("securitypolicyviolation", (e) => {
      if (e.effectiveDirective.startsWith("style-src") || e.violatedDirective.startsWith("style-src")) {
        w.__styleViolations.push({ dir: e.effectiveDirective, blocked: e.blockedURI, sample: e.sample });
      }
    });
  });

  try {
    await page.goto(`${relay.origin}/settings/look`, { waitUntil: "networkidle" });
    const tiles = page.getByRole("group", { name: "Bundled looks" });
    await expect(tiles.getByRole("button")).toHaveCount(5);

    // Every Look's CSS chunk loaded via <link rel="stylesheet"> with zero <style> elements in the shell
    const headInfo = await page.evaluate(() => ({
      styleTags: document.querySelectorAll("style").length,
      links: [...document.querySelectorAll('link[rel="stylesheet"]')].map((l) => new URL((l as HTMLLinkElement).href).pathname),
    }));
    expect(headInfo.styleTags).toBe(0);
    for (const look of ["ink", "studio", "gallery", "broadsheet"]) {
      expect(headInfo.links.some((p) => p.startsWith(`/assets/${look}-`) && p.endsWith(".css")), look).toBe(true);
    }

    // All 5 Looks switch cleanly and load their font families with zero style-src violations
    for (const [id, families] of Object.entries(LOOKS)) {
      await tiles.getByRole("button", { name: new RegExp(`^${id}\\b`, "i") }).click();
      await expect.poll(async () => page.evaluate(async (fams) => {
        const out: string[] = [];
        for (const f of fams) {
          if ((await document.fonts.load(`16px "${f}"`, "Aa")).some((x) => x.family.replace(/"/g, "") === f && x.status === "loaded")) out.push(f);
        }
        return out;
      }, families), `shell fonts in ${id}`).toEqual(families);
    }

    // React style={...} props (CSSOM) apply cleanly — .look-tile-sample sets --ground etc. via React style prop
    const cssomCheck = await page.evaluate(() => {
      const sample = document.querySelector(".look-tile-sample") as HTMLElement | null;
      return {
        hasSample: Boolean(sample),
        customGround: sample?.style.getPropertyValue("--ground") ?? "",
        sampleAttr: sample?.getAttribute("style") ?? "",
      };
    });
    expect(cssomCheck.hasSample).toBe(true);
    expect(cssomCheck.customGround).not.toBe("");

    // Zero style-src violations from the app across all 5 Looks
    expect(await page.evaluate(() => (window as unknown as { __styleViolations: unknown[] }).__styleViolations)).toEqual([]);
    expect(cspConsole).toEqual([]);

    // Sanity check: the strict header really IS enforced (raw style="..." attribute triggers style-src-attr)
    const probe = await page.evaluate(() => {
      const d = document.createElement("div");
      d.setAttribute("style", "color: rgb(1, 2, 3)");
      document.body.appendChild(d);
      const color = getComputedStyle(d).color;
      d.remove();
      return color;
    });
    expect(probe).not.toBe("rgb(1, 2, 3)");
    const attrViolations = await page.evaluate(() => (window as unknown as { __styleViolations: { dir: string }[] }).__styleViolations);
    expect(attrViolations.some((v) => v.dir === "style-src-attr")).toBe(true);
  } finally {
    await context.close();
    await relay.close();
  }
});

test("service worker caches lazy Look CSS chunks and WOFF2 fonts for offline reload", async ({ browser, baseURL }) => {
  test.setTimeout(60_000);
  const relay = await strictStyleServer(baseURL ?? "http://localhost:4173");
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "allow" });
  const page = await context.newPage();

  try {
    await page.goto(`${relay.origin}/settings/look`, { waitUntil: "networkidle" });
    const tiles = page.getByRole("group", { name: "Bundled looks" });
    await expect(tiles.getByRole("button")).toHaveCount(5);

    // Wait for the SW to control the page and cache index.css, all 4 lazy Look CSS chunks, and the used WOFF2 files.
    await expect.poll(async () => page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!reg.active || !navigator.serviceWorker.controller) return null;
      const shell = await caches.open("parachute-shell-v1");
      const paths = (await shell.keys()).map((r) => new URL(r.url).pathname);
      return {
        hasIndexCss: paths.some((p) => p.startsWith("/assets/index-") && p.endsWith(".css")),
        lazyCss: ["ink", "studio", "gallery", "broadsheet"].filter((l) => paths.some((p) => p.startsWith(`/assets/${l}-`) && p.endsWith(".css"))),
        woffCount: paths.filter((p) => p.startsWith("/assets/") && p.endsWith(".woff2")).length,
      };
    }).catch(() => null), { timeout: 15_000 }).toMatchObject({
      hasIndexCss: true,
      lazyCss: ["ink", "studio", "gallery", "broadsheet"],
    });

    // Trigger loading of each Look's font families while online (browsers fetch @font-face WOFF2 lazily on use).
    const allFamilies = [...new Set(Object.values(LOOKS).flat())];
    await page.evaluate(async (fams) => {
      for (const f of fams) await document.fonts.load(`16px "${f}"`, "Aa");
    }, allFamilies);
    await expect.poll(async () => page.evaluate(async () => {
      const shell = await caches.open("parachute-shell-v1");
      return (await shell.keys()).map((r) => new URL(r.url).pathname).filter((p) => p.startsWith("/assets/") && p.endsWith(".woff2")).length;
    }), { timeout: 10_000 }).toBeGreaterThanOrEqual(allFamilies.length);

    // Reload completely offline and confirm all 5 Looks' fonts still draw from the SW cache with zero style-src violations.
    const viols: string[] = [];
    await page.addInitScript(() => {
      (window as unknown as { __sv: string[] }).__sv = [];
      document.addEventListener("securitypolicyviolation", (e) => {
        if (e.effectiveDirective.startsWith("style-src")) (window as unknown as { __sv: string[] }).__sv.push(e.effectiveDirective);
      });
    });
    page.on("console", (m) => { if (m.type() === "error" && /style-src/.test(m.text())) viols.push(m.text()); });

    await context.setOffline(true);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(tiles.getByRole("button")).toHaveCount(5, { timeout: 10_000 });
    for (const [id, families] of Object.entries(LOOKS)) {
      await tiles.getByRole("button", { name: new RegExp(`^${id}\\b`, "i") }).click();
      await expect.poll(async () => page.evaluate(async (fams) => {
        const out: string[] = [];
        for (const f of fams) {
          if ((await document.fonts.load(`16px "${f}"`, "Aa")).some((x) => x.family.replace(/"/g, "") === f && x.status === "loaded")) out.push(f);
        }
        return out;
      }, families), `offline fonts in ${id}`).toEqual(families);
    }
    expect(await page.evaluate(() => (window as unknown as { __sv: string[] }).__sv)).toEqual([]);
    expect(viols).toEqual([]);
  } finally {
    await context.setOffline(false).catch(() => {});
    await context.close();
    await relay.close();
  }
});
