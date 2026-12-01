// One motion language (T-476 coherence, call 5; docs/LOOK.md, "Motion"): a page a tap opened slides in a short way
// from the right, Back brings the page before in from the left, and switching place on the bar doesn't move at all.
// Under still (the device's reduce-motion here), nothing moves.
import { devices, expect, test, type Page } from "./test";

test.use({ storageState: "e2e/.signed-in.json" });

/** How the screen in front last arrived: the first keyframe's transform and opacity, or "none". */
const arrival = (page: Page) => page.evaluate(() => {
  const el = [...document.querySelectorAll<HTMLElement>(".kept-applet:not([hidden]) .applet-screen, .kept-frame:not([hidden]) .app-frame, main.screen")]
    .find((x) => x.getClientRects().length > 0 && !x.closest("[hidden]"));
  const a = el?.getAnimations().find((x) => x instanceof Animation);
  const k = (a?.effect as KeyframeEffect | undefined)?.getKeyframes()[0];
  return k ? `${k.transform} ${k.opacity}` : "none";
});
/** Wait for the screen to have arrived (or not), not for a time. */
const settled = (page: Page) => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));

test("a step forward slides in from the right, Back from the left, a tab doesn't move", async ({ page }) => {
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  // (collect each arrival as it starts: the screen is drawn a frame after the address changes)
  await page.evaluate(() => {
    const w = window as unknown as { seen: string[] };
    w.seen = [];
    const orig = Element.prototype.animate;
    Element.prototype.animate = function (k, o) { const f = Array.isArray(k) ? k[0] : null; if (f && "transform" in f) w.seen.push(`${f.transform} ${f.opacity}`); return orig.call(this, k, o); };
  });
  const seen = () => page.evaluate(() => (window as unknown as { seen: string[] }).seen.slice());
  await page.getByRole("link", { name: "Add a Parachute", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Add a Parachute" })).toBeVisible();
  await expect.poll(seen).toEqual(["translateX(18px) 0"]);
  await settled(page);
  await page.locator("header.bar .bar-back:visible").click();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await expect.poll(seen).toEqual(["translateX(18px) 0", "translateX(-18px) 0"]);
  await settled(page);
  // switching place on the bar: nothing moves
  const bar = page.getByRole("navigation", { name: "Bar" });
  await bar.getByRole("link", { name: "Applets", exact: true }).click();
  await bar.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await page.waitForTimeout(400);
  expect(await seen()).toEqual(["translateX(18px) 0", "translateX(-18px) 0"]);
});

test("under the device's reduce-motion, a step forward lands at once", async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: "e2e/.signed-in.json", reducedMotion: "reduce", ...devices["Pixel 7"] });
  try {
    const page = await ctx.newPage();
    await page.goto("/settings");
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
    await page.getByRole("link", { name: "Add a Parachute", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Add a Parachute" })).toBeVisible();
    await page.waitForTimeout(300);
    expect(await arrival(page)).toBe("none");
  } finally { await ctx.close(); }
});
