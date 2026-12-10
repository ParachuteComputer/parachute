// An open applet on a screen with safe-area insets (Android edge to edge, the Daylight DC-1) fits the screen: the page
// itself doesn't scroll, so an applet's composer pinned to its foot (Rooms) stays in view. The body pads by the insets
// (styles.css), so the applet screen's height leaves them out; while the keyboard is up the frame keeps no 70dvh floor.
// Chromium here reports no insets, so the stylesheet is served with each env(safe-area-inset-*) as a fixed length.
import { expect, test } from "./test";
import { VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });

const INSETS = { top: 24, bottom: 34, left: 0, right: 0 };
const withInsets = (css: string) => css.replace(/env\(safe-area-inset-(top|bottom|left|right)\)/g, (_, side: keyof typeof INSETS) => `${INSETS[side]}px`);

/** How far the page scrolls past the screen: 0 when it fits. */
const overflow = (page: import("@playwright/test").Page) => page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);

for (const [where, viewport] of [["a Daylight-sized tablet", { width: 1024, height: 1280 }], ["a phone", { width: 390, height: 844 }], ["a wide screen with the sidebar", { width: 1440, height: 900 }]] as const)
  test(`an open applet fits ${where} with safe-area insets`, async ({ page }) => {
    let insets = false;
    await page.route("**/*.css", async (route) => {
      const res = await route.fetch();
      const css = await res.text();
      insets ||= withInsets(css) !== css;
      await route.fulfill({ response: res, body: withInsets(css) });
    });
    await page.setViewportSize(viewport);
    await page.goto(`/v/${VAULT}/a/parachute:capture`);
    const frame = page.locator("iframe.applet-frame:visible");
    await expect(page.frameLocator("iframe.applet-frame:visible").getByRole("heading", { name: "Capture", exact: true })).toBeVisible({ timeout: 30_000 });
    expect(insets).toBe(true);
    expect(await page.evaluate(() => getComputedStyle(document.body).paddingTop)).toBe(`${INSETS.top}px`);
    await expect.poll(() => overflow(page), "the page doesn't scroll").toBeLessThanOrEqual(0);
    // the update line showing (its room comes out of the body's foot padding)
    await page.evaluate(() => document.documentElement.classList.add("update-showing"));
    await expect.poll(() => overflow(page), "nor with the update line").toBeLessThanOrEqual(0);
    await page.evaluate(() => document.documentElement.classList.remove("update-showing"));
    // the keyboard up: Android shrinks the WebView to what's above it and marks the root (MainActivity.kt)
    await page.setViewportSize({ width: viewport.width, height: Math.round(viewport.height * 0.45) });
    await page.evaluate(() => document.documentElement.classList.add("keyboard-up"));
    await expect.poll(() => frame.evaluate((el) => getComputedStyle(el).minHeight)).toBe("0px");
    await expect.poll(() => overflow(page), "nor with the keyboard up").toBeLessThanOrEqual(0);
    const foot = await frame.evaluate((el) => el.getBoundingClientRect().bottom);
    expect(foot, "the frame's foot is on screen").toBeLessThanOrEqual(page.viewportSize()!.height);
  });
