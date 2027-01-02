// PR 4 Slice 7: verify the shell runs cleanly under `style-src 'self'` across all 5 Looks, with React `style={...}`
// CSSOM props allowed, inline style attributes blocked, zero shell `<style>` elements; a Look's sheet that failed is asked
// for again; and every face of a sheet, drawn yet or not, draws offline (public/sw.js keeps the sheet, faces in it). The last test holds why
// src-tauri/tauri.conf.json keeps `'unsafe-inline'`: a srcdoc frame inherits the page's style-src
// (docs/design/PR4-UNSAFE-INLINE.md, slice 7).
import { createServer, type Server } from "node:http";
import { expect, test, type Page } from "./test";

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

test("a Look's sheet that failed to load is asked for again the next time the Look is tapped, the Look on already or not", async ({ page }) => {
  let asked = 0;
  await page.route(/\/assets\/ink-[^/]*\.css$/, (r) => (++asked <= 2 ? r.abort() : r.continue()));
  await page.goto("/settings/look", { waitUntil: "networkidle" });
  const inter = () => page.evaluate(() => [...document.fonts].some((f) => f.family.replace(/"/g, "") === "Inter"));
  expect(asked).toBe(1);
  expect(await inter(), "the failed sheet's faces").toBe(false);
  const ink = page.getByRole("group", { name: "Bundled looks" }).getByRole("button", { name: /^ink\b/i });
  await ink.click();
  await expect.poll(() => asked, "switching to it").toBe(2);
  await expect(page.locator('link[data-look-sheet="ink"]'), "the failed link is gone").toHaveCount(0);
  await ink.click();
  await expect.poll(inter, "tapping it again").toBe(true);
  expect(asked).toBe(3);
});

/** The sheets the worker keeps. */
const keptSheets = (page: Page) => page.evaluate(async () => {
  const reg = await navigator.serviceWorker.ready;
  if (!reg.active || !navigator.serviceWorker.controller) return null;
  const paths = (await (await caches.open("parachute-shell-v1")).keys()).map((r) => new URL(r.url).pathname);
  return paths.filter((p) => p.endsWith(".css")).map((p) => p.replace(/^\/assets\/|-[\w-]{8}\.css$/g, "")).sort();
}).catch(() => null);

/** Load each face the document's sheets declare, every weight and style (the "… fallback" ones are local fonts); answer
 *  the faces declared and those that didn't come. */
const loadFaces = (page: Page) => page.evaluate(async () => {
  const faces = [...document.fonts].filter((f) => !f.family.includes("fallback"));
  const name = (f: FontFace) => `${f.family.replace(/"/g, "")} ${f.style} ${f.weight}`;
  const missing: string[] = [];
  await Promise.all(faces.map((f) => f.load().catch(() => missing.push(name(f)))));
  return { declared: [...new Set(faces.map(name))].sort(), missing };
});

for (const { at, sheets, faces } of [
  { at: "/", sheets: ["index"], faces: 4 },
  { at: "/settings/look", sheets: ["broadsheet", "gallery", "index", "ink", "studio"], faces: 19 },
]) {
  test(`offline, every face of every sheet opened at ${at} still draws, those not drawn online too`, async ({ browser, baseURL }) => {
    test.setTimeout(60_000);
    const relay = await strictStyleServer(baseURL ?? "http://localhost:4173");
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "allow" });
    const page = await context.newPage();
    const violations: string[] = [];
    page.on("console", (m) => { if (m.type() === "error" && /style-src/.test(m.text())) violations.push(m.text()); });
    try {
      await page.goto(`${relay.origin}${at}`, { waitUntil: "networkidle" });
      // (nothing here asks for a face online: one not drawn yet must come with its sheet)
      await expect.poll(() => keptSheets(page), { timeout: 15_000 }).toEqual(sheets);
      await context.setOffline(true);
      await page.reload({ waitUntil: "load" });
      await expect(page.locator("main")).toBeVisible({ timeout: 10_000 });
      await expect.poll(async () => (await loadFaces(page)).declared.length).toBe(faces);
      const all = await loadFaces(page);
      expect(all.missing).toEqual([]);
      expect(all.declared).toContain("Literata italic 200 900");
      expect(violations).toEqual([]);
    } finally {
      await context.close();
      await relay.close();
    }
  });
}

test("a srcdoc frame inherits the page's style-src: its inline styles draw under the policy as shipped, not under 'self' alone", async ({ page, baseURL }) => {
  const relay = await strictStyleServer(baseURL ?? "http://localhost:4173");
  // a frame as the app makes them (sandboxed, its own policy allowing inline styles), on the page at `url`
  const inlineStyleDraws = async (url: string) => {
    await page.goto(url);
    await page.evaluate(() => {
      const f = document.createElement("iframe");
      f.id = "inherits";
      f.setAttribute("sandbox", "allow-scripts");
      f.srcdoc = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>p{color:rgb(1,2,3)}</style><p>x</p>`;
      document.body.appendChild(f);
    });
    return (await page.frameLocator("#inherits").locator("p").evaluate((p) => getComputedStyle(p).color)) === "rgb(1, 2, 3)";
  };
  try {
    expect(await inlineStyleDraws(baseURL ?? "http://localhost:4173"), "as shipped").toBe(true);
    expect(await inlineStyleDraws(relay.origin), "under style-src 'self'").toBe(false);
  } finally {
    await relay.close();
  }
});
