import { chromium } from "playwright";
const B = process.argv[2], OUT = process.argv[3], CLOUD = "https://cloud.parachute.computer";
const rec = { key: "recipes", issuer: CLOUD, vault: "recipes", tokenEndpoint: CLOUD + "/oauth/token", clientId: "parachute-web", accessToken: "t", scope: "vault:recipes:read", addedAt: "2026-12-07T00:00:00Z", door: "cloud", expiresAt: Date.now() + 3600e3 };
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 412, height: 860 } });
await ctx.addInitScript(([r]) => {
  localStorage.setItem("parachute.vaults.v1", JSON.stringify([r]));
  localStorage.setItem("parachute.whose.v1", JSON.stringify({ whose: { [`${r.issuer} ${r.vault}`]: "theirs" }, ask: [] }));
}, [rec]);
await ctx.route((u) => !u.href.startsWith(B), (route) => {
  const u = route.request().url();
  if (u.endsWith("/people")) return route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "forbidden" }) });
  return route.fulfill({ status: 200, contentType: "application/json", body: u.includes("/api/") ? "[]" : "{}" });
});
const p = await ctx.newPage();
await p.goto(`${B}/settings/vaults?again=recipes`); await p.waitForTimeout(2500);
console.log("Take a copy:", await p.getByRole("button", { name: /Take a copy/ }).count(), "Leave:", await p.getByRole("button", { name: /^Leave/ }).count(),
  "focused:", await p.evaluate(() => document.activeElement?.getAttribute("aria-label")));
await p.screenshot({ path: `${OUT}/05-settings-guest-403.png`, fullPage: true });
await browser.close();
