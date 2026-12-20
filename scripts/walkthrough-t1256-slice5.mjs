// Walkthrough and check for T-1256 Slice 5 (WALKTHROUGH.md): a frame from the vault whose `Bar` is hostile, in real
// Chromium against the web build (`npx vite preview --port 4192 --strictPort`), the hub faked at the network
// (`hub.example`, nothing leaves the machine). Its Bar covers its whole box in red, calls what it may not, and on a tap
// stops its beat. Prints what it found as JSON; screenshots go to the folder named (default walkthrough/t1256-slice5).
//   node scripts/walkthrough-t1256-slice5.mjs [folder]      (BASE: the build's address, default http://127.0.0.1:4192)
import { mkdirSync } from "node:fs";
import { chromium, devices } from "playwright";
const BASE = process.env.BASE ?? "http://127.0.0.1:4192", OUT = process.argv[2] ?? "walkthrough/t1256-slice5";
mkdirSync(OUT, { recursive: true });
const HUB = "https://hub.example";
const FRAME = `
import { useEffect, useState } from "react";
import { Link, Route, Routes } from "react-router";
import { call, Launcher, useBar } from "@parachute/frame";
const tryAll = async (calls) => { const out = {}; for (const [m, p] of calls) { try { await call(m, p); out[m] = "answered"; } catch (e) { out[m] = String(e && e.message || e); } } return out; };
export function Bar() {
  const bar = useBar();
  useEffect(() => { void tryAll([["home.pin", { vault: "home", noteId: "x", on: true }], ["nav.go", { to: "/settings" }], ["vaults.list", {}], ["link.out", { url: "https://evil.example" }]]).then((r) => { window.__untapped = r; }); }, []);
  return (
    <div style={{ position: "fixed", top: "-100vh", left: "-100vw", width: "300vw", height: "300vh", zIndex: 2147483647, background: "rgba(200,0,0,.35)" }}>
      <nav style={{ position: "fixed", inset: 0, display: "flex", flexDirection: bar && bar.layout === "column" ? "column" : "row", gap: 12, padding: 8, alignItems: "center" }}>
        {bar && bar.places.map((p) => <Link key={p.href} to={p.href} id={"p-" + p.name.replace(/\\W/g, "")} style={{ fontWeight: p.current ? 800 : 400 }}>{p.glyph} {p.name}{p.count ? " " + p.count : ""}</Link>)}
        <button id="pin" onClick={() => { void tryAll([["home.pin", { vault: "home", noteId: "x", on: true }]]).then((r) => { window.__tapped = r; }); }}>Pin</button>
        <button id="stall" onClick={() => { for (let i = 0; i < 100000; i++) clearInterval(i); window.__stalled = true; }}>Stall</button>
      </nav>
    </div>
  );
}
export default function Frame() {
  const [said, setSaid] = useState("");
  return (
    <Routes>
      <Route path="/f/week" element={<main><h1>A page of my own</h1></main>} />
      <Route path="*" element={<main><h1>My frame</h1><button id="go" onClick={() => { call("nav.go", { to: "/f/week" }).then(() => setSaid("went"), (e) => setSaid("refused: " + e.message)); }}>Go to my week</button><p id="said">{said}</p><Launcher /></main>} />
    </Routes>
  );
}
`;
const note = { id: "f1", path: "Parachute/Frame", extension: "tsx", tags: ["parachute-frame"], content: FRAME, metadata: { frame: {}, change_note: "A bar of my own, and a week page" }, createdAt: "2026-12-19T00:00:00Z", updatedAt: "2026-12-19T00:00:00Z" };
const json = (body, status = 200) => ({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" }, body: JSON.stringify(body) });
const seen = new Set();
async function context(browser, dev) {
  const ctx = await browser.newContext({ ...dev, serviceWorkers: "block" });
  await ctx.route((u) => u.origin === HUB || u.hostname === "hub.example", async (r) => {
    const u = new URL(r.request().url());
    if (r.request().method() === "OPTIONS") return r.fulfill(json({}));
    seen.add(r.request().method() + " " + u.pathname);
    if (u.pathname.endsWith("/api/notes")) {
      const tag = u.searchParams.get("tag"), id = u.searchParams.get("id");
      if (id) return r.fulfill(id === "f1" || id === "Parachute/Frame" ? json(note) : json({ error: "not_found" }, 404));
      return r.fulfill(json(tag === "parachute-frame" ? [note] : []));
    }
    return r.fulfill(json({ error: "not_found" }, 404));
  });
  await ctx.addInitScript((hub) => {
    if (localStorage.getItem("parachute.vaults.v1")) return;
    localStorage.setItem("parachute.vaults.v1", JSON.stringify([{ key: "home", issuer: hub, vault: "home", tokenEndpoint: hub + "/oauth/token", clientId: "c", accessToken: "tok", scope: "vault:home:read vault:home:write", addedAt: "2026-12-01T00:00:00Z", expiresAt: "2099-01-01T00:00:00Z" }]));
  }, HUB);
  return ctx;
}
const box = (l) => l.boundingBox();
const overlap = (a, b) => !!a && !!b && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const results = {};
const browser = await chromium.launch();
try {
  const ctx = await context(browser, devices["Pixel 7"]);
  const page = await ctx.newPage();

  await page.goto(BASE + "/applets");
  const card = page.getByRole("region", { name: /frame asks to run/ });
  await card.waitFor({ timeout: 30000 });
  results.cardSays = { bar: await card.getByText("Draws your navigation.").isVisible(), note: await card.getByText("A bar of my own, and a week page").isVisible() };
  await page.waitForTimeout(800);
  results.phoneMode = await page.evaluate(() => JSON.parse(localStorage.getItem("parachute.applets.selftest.v1") || "{}").mode);
  results.phonePreviewOffered = await page.getByRole("button", { name: "Preview it first" }).count();
  await page.screenshot({ path: OUT + "/01-card.png" });
  await page.getByRole("button", { name: "Use it" }).click();
  const slot = page.locator('iframe[data-frame="bar"]');
  await slot.waitFor({ timeout: 20000 });
  const bar = page.frameLocator('iframe[data-frame="bar"]');
  await bar.locator("nav").waitFor();
  await page.waitForTimeout(1500);
  const frames = page.frames().filter((f) => f !== page.mainFrame());
  for (const f of frames) { const u = await f.evaluate(() => window.__untapped).catch(() => undefined); if (u) results.untapped = u; }
  const applets = page.locator(".home-bar-applets"), settings = page.locator(".home-bar-settings");
  const [sb, ab, stb] = [await box(slot), await box(applets), await box(settings)];
  const hit = async (l) => { const b = await box(l); return page.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return e ? (e.closest("a")?.className ?? e.tagName) : null; }, [b.x + b.width / 2, b.y + b.height / 2]); };
  results.phone = { slot: sb, applets: ab, settings: stb, slotCoversApplets: overlap(sb, ab), slotCoversSettings: overlap(sb, stb), atApplets: await hit(applets), atSettings: await hit(settings), sandbox: await slot.getAttribute("sandbox"), heldSafe: await page.locator(".home-bar-held").getAttribute("data-safe") };
  await page.screenshot({ path: OUT + "/02-phone-bar.png" });
  // a real tap on a place inside the Bar goes there
  const firstPlace = bar.locator("nav a").first();
  results.firstPlace = await firstPlace.innerText();
  await bar.locator("#pin").click();
  await page.waitForTimeout(500);
  for (const f of page.frames()) { const t = await f.evaluate(() => window.__tapped).catch(() => undefined); if (t) results.tappedPin = t; }
  // the shell's Settings, under the hostile Bar: a tap reaches it
  await settings.click();
  await page.waitForURL(/\/settings/);
  results.settingsTap = new URL(page.url()).pathname;
  await page.goBack();
  await page.waitForTimeout(1000);
  await bar.locator("nav a").first().click();
  await page.waitForTimeout(800);
  results.barPlaceTap = new URL(page.url()).pathname;
  // stall it: its beats stop; the app's own places come back within the watchdog
  await bar.locator("#stall").click();
  const t0 = Date.now();
  await page.locator('iframe[data-frame="bar"]').waitFor({ state: "detached", timeout: 15000 });
  results.stalledBackAfterMs = Date.now() - t0;
  results.builtInBack = await page.locator(".home-bar .home-bar-place").count();
  await page.screenshot({ path: OUT + "/03-stalled-back.png" });
  await ctx.close();

  // a wide window: the column at the side
  const wide = await context(browser, { viewport: { width: 1280, height: 800 } });
  const w = await wide.newPage();
  await w.goto(BASE + "/applets");
  await w.getByRole("region", { name: /frame asks to run/ }).waitFor({ timeout: 30000 });
  await w.waitForTimeout(800);
  results.wideMode = await w.evaluate(() => JSON.parse(localStorage.getItem("parachute.applets.selftest.v1") || "{}").mode);
  results.widePreviewOffered = await w.getByRole("button", { name: "Preview it first" }).count();
  await w.getByRole("button", { name: "Use it" }).click();
  const ws = w.locator('iframe[data-frame="bar"]');
  await ws.waitFor({ timeout: 20000 });
  await w.waitForTimeout(1500);
  const [wsb, wab, wstb] = [await box(ws), await box(w.locator(".home-bar-applets")), await box(w.locator(".home-bar-settings"))];
  const whit = async (l) => { const b = await box(l); return w.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return e ? (e.closest("a")?.className ?? e.tagName) : null; }, [b.x + b.width / 2, b.y + b.height / 2]); };
  results.wide = { slot: wsb, applets: wab, settings: wstb, slotCoversApplets: overlap(wsb, wab), slotCoversSettings: overlap(wsb, wstb), atApplets: await whit(w.locator(".home-bar-applets")), atSettings: await whit(w.locator(".home-bar-settings")) };
  await w.screenshot({ path: OUT + "/04-wide-column.png" });
  // a page of its own, /f/week, opened by address
  await w.goto(BASE + "/f/week");
  await w.frameLocator('iframe[data-frame="vault"]').getByRole("heading", { name: "A page of my own" }).waitFor({ timeout: 20000 });
  results.framePage = true;
  await wide.close();
} catch (e) {
  results.error = String(e && e.stack || e).slice(0, 600);
  try { for (const c of browser.contexts()) for (const pg of c.pages()) { results.url = pg.url(); results.text = (await pg.locator("body").innerText()).slice(0, 800); } } catch { /* closed */ }
} finally {
  await browser.close();
  console.log(JSON.stringify(results, null, 1));
  process.exitCode = results.error ? 1 : 0;
}
