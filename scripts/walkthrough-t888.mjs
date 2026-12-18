// Shots of the Parts screen for walkthrough/T-888-kit-v2.md: npm run build; npm run preview; node scripts/walkthrough-t888.mjs walkthrough/t888-kit-v2
import { chromium } from "playwright";
const out = process.argv[2];
const modes = ["light", "dark", "daylight"];
const sizes = { phone: { width: 390, height: 844 }, desktop: { width: 1280, height: 800 } };
const want = { statgrid: "StatGrid", fields: "Fields", days: "Days", actions: "Switch", split: "Split", list: "List", search: "Search" };
const b = await chromium.launch();
for (const m of modes) for (const [sz, vp] of Object.entries(sizes)) {
  const ctx = await b.newContext({ viewport: vp, deviceScaleFactor: 1, colorScheme: m === "dark" ? "dark" : "light" });
  const p = await ctx.newPage();
  const errs = [];
  p.on("pageerror", (e) => errs.push(e.message));
  await p.addInitScript((a) => { try { if (a === "daylight") localStorage.setItem("parachute.screen.v1", "daylight"); } catch {} }, m);
  await p.goto("http://127.0.0.1:4173/parts");
  await p.waitForTimeout(2500);
  const frames = p.frames();
  let f = frames.find((x) => x !== p.mainFrame()) ?? p.mainFrame();
  const info = await p.evaluate(() => ({ dl: document.documentElement.dataset.daylight, bg: getComputedStyle(document.body).backgroundColor }));
  for (const [k, name] of Object.entries(want)) {
    const h = f.locator(`h2:text-is("${name}"), h3:text-is("${name}")`).first();
    if (!(await h.count())) { console.log("missing", k, name); continue; }
    await h.scrollIntoViewIfNeeded();
    await h.evaluate((el) => el.scrollIntoView({ block: "start" }));
    await p.waitForTimeout(300);
    await p.screenshot({ path: `${out}/parts-${k}-${sz}-${m}.png` });
  }
  console.log(m, sz, JSON.stringify(info), "errors:", errs.length, errs.slice(0, 2).join(" | "));
  await ctx.close();
}
await b.close();
