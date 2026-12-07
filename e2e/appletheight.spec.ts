// An open applet's frame fills the screen on a phone, a Daylight-sized tablet and a wide screen with the sidebar, also
// with every declaration in dvh dropped, as a WebView older than Chromium 108 (the Daylight DC-1) drops them: there the
// frame fell to the iframe's default 150 px until each dvh had a vh before it (src/styles.test.ts keeps that so). It
// strips dvh only; such a WebView also drops other newer CSS (:has before 105), which this doesn't stand in for.
import { expect, test } from "./test";
import { VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });

/** The stylesheet as such a WebView reads it: each declaration in dvh gone. */
const withoutDvh = (css: string) => css.replace(/[\w-]+\s*:[^;{}]*\ddvh\b[^;{}]*;?/g, "");

for (const [where, viewport] of [["a Daylight-sized tablet", { width: 1024, height: 1280 }], ["a wide screen with the sidebar", { width: 1440, height: 900 }], ["a phone", { width: 390, height: 844 }]] as const) {
  for (const dvh of [true, false]) test(`an open applet's frame fills ${where}${dvh ? "" : " without dvh"}`, async ({ page }) => {
    let stripped = false;
    if (!dvh) await page.route("**/*.css", async (route) => {
      const res = await route.fetch();
      const css = await res.text();
      stripped ||= withoutDvh(css) !== css;
      await route.fulfill({ response: res, body: withoutDvh(css) });
    });
    await page.setViewportSize(viewport);
    await page.goto(`/v/${VAULT}/a/parachute:capture`);
    await expect(page.frameLocator("iframe.applet-frame:visible").getByRole("heading", { name: "Capture", exact: true })).toBeVisible({ timeout: 30_000 });
    expect(stripped).toBe(!dvh);
    const height = await page.locator("iframe.applet-frame:visible").evaluate((el) => el.getBoundingClientRect().height);
    expect(height, `${height}px of ${viewport.height}px`).toBeGreaterThan(viewport.height * 0.65);
  });
}
