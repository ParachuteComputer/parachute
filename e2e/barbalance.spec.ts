// The phone and tablet bar is balanced whenever its tabs fit (T-685; Aaron's portrait Daylight tablet, 12-17: eight tabs
// piled left with the Applets | Settings pair squeezed to 54 px at the edge). Every tab, the held pair too, is as wide as
// the others, the row is centered, and nothing scrolls. Only a bar whose names can't fit scrolls (e2e/barfit.spec.ts).
// SHOTS: a folder for the walkthrough's pictures.
import { expect, test, type Page } from "./test";
import { clearBarAndHome, writeBundle } from "./helpers";
import { VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });
test.afterEach(clearBarAndHome);

const SIX = [{ screen: "home" }, { shipped: "capture" }, { vault: VAULT, applet: "Applets/Recipes" }, { vault: VAULT, applet: "Applets/Cook mode" },
  { vault: "letters", applet: "Applets/Post" }, { vault: "pantry", applet: "Applets/Shelves" }];
const bar = (page: Page) => page.getByRole("navigation", { name: "Bar" });

const measure = (page: Page) => bar(page).evaluate((nav) => {
  const n = nav.getBoundingClientRect(), cs = getComputedStyle(nav);
  const inner = { left: n.left + parseFloat(cs.paddingLeft), right: n.right - parseFloat(cs.paddingRight) };
  const tabs = [...nav.querySelectorAll<HTMLElement>(".home-bar-place:not(.home-bar-inbox)")].map((el) => {
    const r = el.getBoundingClientRect();
    return { name: el.querySelector(".home-bar-name")?.textContent ?? "", left: r.left, right: r.right, width: r.width };
  });
  return { overflow: nav.scrollWidth - nav.clientWidth, tabs, before: tabs[0].left - inner.left, after: inner.right - tabs.at(-1)!.right, inner: inner.right - inner.left };
});

for (const screen of ["light", "daylight"] as const) {
  test(`${screen}: eight tabs on a 768 px portrait tablet sit centered, each as wide as the next`, async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    if (screen === "daylight") await page.addInitScript(() => localStorage.setItem("parachute.screen.v1", "daylight"));
    await writeBundle({ bar: SIX, start: null });
    await page.goto("/settings");
    await expect(bar(page).locator(".home-bar-place")).toHaveCount(8, { timeout: 20_000 });
    await expect(bar(page).getByRole("link", { name: /Shelves/ })).toBeVisible();
    const m = await measure(page);
    console.log(JSON.stringify(m));
    expect(m.overflow, "nothing scrolls").toBeLessThanOrEqual(0);
    const widths = m.tabs.map((t) => t.width);
    expect(Math.max(...widths) - Math.min(...widths), `tabs alike: ${widths.map((w) => w.toFixed(1)).join(", ")}`).toBeLessThanOrEqual(6);
    expect(Math.abs(m.before - m.after), `centered: ${m.before.toFixed(1)} before, ${m.after.toFixed(1)} after`).toBeLessThanOrEqual(6);
    // no dead stretch: the row spans the bar but for what centering leaves
    expect(m.tabs.at(-1)!.right - m.tabs[0].left).toBeGreaterThan(m.inner * 0.85);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/tablet-8-tabs-${screen}.png` });
  });
}

test("three tabs on a 390 px phone share the whole width", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/settings");
  await expect(bar(page).locator(".home-bar-place")).toHaveCount(3, { timeout: 20_000 });
  const m = await measure(page);
  expect(m.overflow).toBeLessThanOrEqual(0);
  const widths = m.tabs.map((t) => t.width);
  expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(6);
  expect(m.tabs.at(-1)!.right - m.tabs[0].left).toBeGreaterThan(m.inner * 0.95);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/phone-3-tabs-light.png` });
});
