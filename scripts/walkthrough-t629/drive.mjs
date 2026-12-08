import { chromium } from "playwright";
const B = process.argv[2], OUT = process.argv[3];
const CLOUD = "https://cloud.parachute.computer";
const rec = { key: "recipes", issuer: CLOUD, vault: "recipes", tokenEndpoint: CLOUD + "/oauth/token", clientId: "parachute-web", accessToken: "t", scope: "vault:recipes:read", addedAt: "2026-12-07T00:00:00Z", door: "cloud", expiresAt: Date.now() + 3600e3 };
const browser = await chromium.launch();
const log = (...a) => console.log(...a);
async function guest() {
  const ctx = await browser.newContext({ viewport: { width: 412, height: 860 } });
  await ctx.addInitScript(([r]) => {
    if (sessionStorage.getItem("seeded")) return; sessionStorage.setItem("seeded", "1");
    localStorage.setItem("parachute.vaults.v1", JSON.stringify([r]));
    localStorage.setItem("parachute.whose.v1", JSON.stringify({ whose: { [`${r.issuer} ${r.vault}`]: "theirs" }, ask: [] }));
    localStorage.setItem("parachute.newvaults.v1", JSON.stringify({ shared: { [r.issuer]: [{ name: "recipes", level: "read", may: "read" }] } }));
  }, [rec]);
  // Cloud is faked: no real call leaves this machine
  await ctx.route((u) => !u.href.startsWith(B), (route) => (console.log("  fake:", route.request().method(), route.request().url()), route).fulfill({ status: 200, contentType: "application/json", body: route.request().url().includes("/api/records") ? "[]" : route.request().url().includes("/notes") ? "[]" : "{}" }));
  return ctx;
}
{
  const ctx = await guest(); const p = await ctx.newPage();
  await p.goto(`${B}/vault?vault=recipes`); await p.waitForTimeout(2500);
  log("1 /vault -> ", new URL(p.url()).pathname);
  const body = await p.locator("body").innerText();
  const fr = p.frames().find((f) => f !== p.mainFrame()); const ft = fr ? await fr.locator("body").innerText() : ""; log("1 shared line (frame):", /Shared with you · you can read it/.test(ft), "| New note in frame:", /New note/.test(ft), "| Leave link in frame:", /Leave or take a copy/.test(ft), "| New note:", await p.getByRole("link", { name: "New note" }).count(), "| 'Sign in to a vault of yours first':", body.includes("Sign in to a vault of yours first"));
  await p.screenshot({ path: `${OUT}/01-guest-vault.png` });
  await p.goto(`${B}/settings/vaults`); await p.waitForTimeout(2000);
  await p.screenshot({ path: `${OUT}/02-guest-settings.png`, fullPage: true });
  await ctx.close();
}
{
  const ctx = await browser.newContext({ viewport: { width: 412, height: 860 } }); const p = await ctx.newPage();
  await p.route("**/account/invites/look", async (route) => {
    const { code } = JSON.parse(route.request().postData());
    if (code === "usedusedusedused1") return route.fulfill({ status: 404, body: "{}" });
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ vault: "recipes", from: "Mara", name: "Bo", can: "read", expires_at: "2026-12-14T00:00:00Z", join: "email", email: "bo@example.com" }) });
  });
  await p.route("**/account/invites/join", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ email: "bo@example.com" }) }));
  await p.goto(`${B}/invite#usedusedusedused1`); await p.waitForTimeout(1500);
  log("3 used invite link:", await p.getByRole("link", { name: "Already joined? Open Parachute" }).count());
  await p.screenshot({ path: `${OUT}/03-invite-used.png` });
  await p.goto("about:blank"); await p.goto(`${B}/invite#goodgoodgoodgood1`); await p.waitForTimeout(1500);
  log("4 lead:", await p.locator(".lead").innerText());
  await p.getByRole("button", { name: /Join as/ }).click(); await p.waitForTimeout(800);
  await p.reload(); await p.waitForTimeout(1500);
  const b = await p.locator("body").innerText();
  log("4 after reload still at code step:", !/Join as/.test(b), "| back link href:", await p.locator("a").first().getAttribute("href"));
  await p.screenshot({ path: `${OUT}/04-invite-code-after-reload.png` });
  await ctx.close();
}
await browser.close();
