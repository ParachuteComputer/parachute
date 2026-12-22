// Shots for WALKTHROUGH.md (T-1256 Slice 4, the theme's stylesheet), from the real web build on a device whose main vault
// can't be reached (its theme note as last read, with a stylesheet in its body): the line that asks, the preview, the
// kept look on Parts, Settings → Look's Stylesheet line, and Daylight, where it is not sent.
//   npm run build; npx vite preview --port 4192 --strictPort &; node scripts/walkthrough-t1256-slice4.mjs walkthrough/t1256-slice4
import { chromium } from "playwright";
const out = process.argv[2] ?? "walkthrough/t1256-slice4";
const base = process.env.WALK_URL ?? "http://localhost:4192";
const SHEET = `.pa-card {
  box-shadow: 0 1px 0 var(--line), 0 18px 40px -22px rgb(0 0 0 / .35);
  border-left: 4px solid var(--accent);
}
h2 { text-transform: uppercase; letter-spacing: .06em; color: var(--accent-text); }
a { background: url(https://example.com/steal); }`;
const seed = (sheet) => {
  if (window !== window.top) return; // the app's sealed frames have no storage
  localStorage.setItem("parachute.vaults.v1", JSON.stringify([{ key: "home", issuer: "https://hub.invalid", vault: "home", tokenEndpoint: "https://hub.invalid/token", clientId: "cid", accessToken: "tok", scope: "vault:home:write", addedAt: "2026-12-01T00:00:00Z" }]));
  localStorage.setItem("parachute.whose.v1", JSON.stringify({ whose: { "https://hub.invalid home": "mine" }, ask: [] }));
  if (!localStorage.getItem("parachute.theme.v1")) localStorage.setItem("parachute.theme.v1", JSON.stringify({ vault: "home", theme: { look: "paper", scheme: "light", accent: "plum" }, noteId: "t1", sheet }));
};
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 412, height: 860 }, deviceScaleFactor: 2, colorScheme: "light" });
const p = await ctx.newPage();
const errs = [];
p.on("pageerror", (e) => errs.push(e.message));
await p.addInitScript(seed, SHEET);
const shot = async (name) => { await p.waitForTimeout(700); await p.screenshot({ path: `${out}/${name}.png` }); console.log("shot", name); };
/** Scroll the Parts frame to its Card part, so a card is on screen. */
const toCard = async () => { const f = p.frames().find((x) => x !== p.mainFrame()); if (f) await f.evaluate(() => { const h = [...document.querySelectorAll("h2")].find((x) => /^card$/i.test(x.textContent?.trim() ?? "")); h?.scrollIntoView({ block: "start" }); }); };
const card = async () => { const f = p.frames().find((x) => x !== p.mainFrame()); return f ? f.evaluate(() => { const c = document.querySelector(".pa-card"); return c ? getComputedStyle(c).borderLeftWidth : "none"; }) : "no frame"; };

await p.goto(`${base}/parts`);
await p.waitForTimeout(3000);
await toCard();
console.log("not kept: card border-left", await card());
await shot("01-your-look-has-changed");

await p.getByRole("button", { name: "Preview" }).click();
await p.waitForTimeout(800);
console.log("previewed: card border-left", await card());
await shot("02-previewing-the-stylesheet");

await p.getByRole("button", { name: "Keep" }).click();
await p.waitForTimeout(800);
console.log("kept: card border-left", await card());
await shot("03-kept-on-this-device");

await p.goto(`${base}/settings/look`);
await p.waitForTimeout(2500);
const line = p.getByRole("group", { name: "Stylesheet" });
await line.locator("summary").click();
await line.scrollIntoViewIfNeeded();
await line.evaluate((el) => el.scrollIntoView({ block: "center" }));
await shot("04-settings-stylesheet-line");

await p.evaluate(() => localStorage.setItem("parachute.screen.v1", "daylight"));
await p.goto(`${base}/parts`);
await p.waitForTimeout(3000);
await toCard();
console.log("daylight: card border-left", await card());
await shot("05-daylight-not-sent");

console.log("page errors:", errs.length, errs.slice(0, 3).join(" | "));
await b.close();
