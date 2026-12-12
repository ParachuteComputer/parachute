// An open applet's frame fills the screen flush to what's fixed at its foot (the app's bar, the update line, the
// recording line, the screen's own edge), with no blank band under it and no page scroll, so an applet's composer
// pinned to its foot (Rooms) sits right above the bar (T-683: Daylight showed ~100px blank at rest, more with the
// keyboard up). Across a phone, the Daylight DC-1 both ways round, a tablet and a wide screen with the sidebar; with
// and without safe-area insets (Android pads the WebView itself and reports none, MainActivity.kt; iOS and edge-to-edge
// browsers report them); and as a WebView older than Chromium 108 reads the stylesheet (the Daylight DC-1): @supports
// blocks for newer features dropped, :has() rules dropped, non-var() dvh declarations dropped, and unguarded var()+dvh
// declarations replaced with `unset` (CSS Variables Level 1 §3 IACVT). Chromium here reports no insets, so the
// stylesheet is served with each env(safe-area-inset-*) as a fixed length.
import { expect, test } from "./test";
import { VAULT } from "./hub";
import { asOldWebView, hasNewerCss } from "./oldwebview";
import type { Page } from "@playwright/test";

test.use({ storageState: "e2e/.signed-in.json" });

type Insets = { top: number; bottom: number; left: number; right: number };
const NONE: Insets = { top: 0, bottom: 0, left: 0, right: 0 };
const EDGE: Insets = { top: 24, bottom: 34, left: 0, right: 0 };
const withInsets = (css: string, insets: Insets) =>
  css.replace(/env\(safe-area-inset-(top|bottom|left|right)(?:,\s*[^)]+)?\)/g, (_, side: keyof Insets) => `${insets[side]}px`);

/** How far the page scrolls past the screen: 0 when it fits. */
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);

/** The blank band between the frame's foot and the top of what's fixed at the screen's foot (the bar along the bottom,
 *  the update or recording line), or the screen's bottom inset where nothing is: negative where the frame runs under. */
const gap = (page: Page, insetBottom: number) => page.evaluate((inset) => {
  const h = window.innerHeight, w = window.innerWidth;
  const frame = [...document.querySelectorAll<HTMLElement>("iframe.applet-frame:not(.applet-frame-sized)")].find((el) => el.getClientRects().length > 0);
  if (!frame) return NaN;
  const tops = [...document.querySelectorAll<HTMLElement>(".home-bar, .update-line")].map((el) => el.getBoundingClientRect())
    .filter((r) => r.height > 0 && r.width > w / 2 && r.top > h / 2).map((r) => r.top);
  return Math.min(h - inset, ...tops) - frame.getBoundingClientRect().bottom;
}, insetBottom);

/** How far the frame's height is over its least, min(150px, 40% of the screen): never under it. */
const tall = (page: Page) => page.evaluate(() => {
  const frame = [...document.querySelectorAll<HTMLElement>("iframe.applet-frame:not(.applet-frame-sized)")].find((el) => el.getClientRects().length > 0);
  return frame ? frame.getBoundingClientRect().height - Math.min(150, window.innerHeight * 0.4) : NaN;
});

/** A line at the foot as FootLine / RecordingLine draw it (an update offered, a recording running): its class on the
 *  root, the line in the shell. */
const footLine = (page: Page, recording: boolean) => page.evaluate((rec) => {
  document.querySelector(".t683-line")?.remove();
  const line = document.createElement("aside");
  line.className = `update-line t683-line${rec ? " recording-line" : ""}`;
  line.textContent = rec ? "Recording 0:01" : "A newer Parachute is ready";
  document.querySelector(".with-bar")!.append(line);
  document.documentElement.classList.remove("update-showing", "recording-showing");
  document.documentElement.classList.add(rec ? "recording-showing" : "update-showing");
}, recording);
const noFootLine = (page: Page) => page.evaluate(() => { document.querySelector(".t683-line")?.remove(); document.documentElement.classList.remove("update-showing", "recording-showing"); });

const VIEWPORTS = [["a phone", 390, 844], ["the Daylight upright", 600, 800], ["the Daylight upright, larger", 800, 1066], ["a tablet", 1024, 1280],
  ["the Daylight on its side", 1066, 800], ["a phone on its side", 844, 390], ["a short tablet on its side", 900, 620], ["a short window with the sidebar", 1200, 700],
  ["a wide screen with the sidebar", 1440, 900]] as const;

for (const [where, width, height] of VIEWPORTS)
  for (const [insetsName, insets] of [["", NONE], [" with safe-area insets", EDGE]] as const)
    for (const old of [false, true])
      test(`an open applet fills ${where}${insetsName}${old ? " in an older WebView" : ""}`, async ({ page }) => {
        let served = false;
        await page.route("**/*.css", async (route) => {
          const res = await route.fetch();
          const css = await res.text();
          let body = withInsets(css, insets);
          served ||= body !== css || (old && hasNewerCss(css));
          if (old) { body = asOldWebView(body); expect(body, "an older WebView's stylesheet has no dvh/svh/lvh, color-mix(), light-dark(), or :has()").not.toMatch(/\d[dsl]v(?:h|w|i|b|min|max)\b|color-mix\(|light-dark\(|:has\(/i); }
          await route.fulfill({ response: res, body });
        });
        await page.setViewportSize({ width, height });
        await page.goto(`/v/${VAULT}/a/parachute:capture`);
        await expect(page.frameLocator("iframe.applet-frame:visible").getByRole("heading", { name: "Capture", exact: true })).toBeVisible({ timeout: 30_000 });
        if (old || insets !== NONE) expect(served).toBe(true);
        expect(await page.evaluate(() => getComputedStyle(document.body).paddingTop)).toBe(`${insets.top}px`);
        const flush = async (state: string) => {
          await expect.poll(() => overflow(page), `the page doesn't scroll ${state}`).toBeLessThanOrEqual(0);
          await expect.poll(() => gap(page, insets.bottom), `the frame reaches the foot ${state}`).toBeLessThanOrEqual(2);
          expect(await gap(page, insets.bottom), `nor runs under it ${state}`).toBeGreaterThanOrEqual(-1);
          expect(await tall(page), `nor falls under min(150px, 40%) ${state}`).toBeGreaterThanOrEqual(-1);
        };
        await flush("at rest");
        await footLine(page, false);
        await flush("with the update line");
        await noFootLine(page);
        await flush("once the update line goes");
        // the keyboard up: Android shrinks the WebView to what's above it and marks the root (MainActivity.kt); the bar
        // and the update line step aside, a recording's line stays. Only Android marks it, and there the page reports no
        // insets (MainActivity uses them up), so with insets: a recording's line at rest only
        if (insets !== NONE) {
          await footLine(page, true);
          await flush("recording");
          return;
        }
        await page.setViewportSize({ width, height: Math.round(height * 0.5) });
        await page.evaluate(() => document.documentElement.classList.add("keyboard-up"));
        await flush("with the keyboard up");
        await footLine(page, false);
        await flush("with the keyboard up and an update offered");
        await footLine(page, true);
        await flush("with the keyboard up while recording");
        await page.evaluate(() => document.documentElement.classList.remove("keyboard-up"));
        await page.setViewportSize({ width, height });
        await flush("recording, the keyboard down again");
      });

// Lines above the frame that outgrow a short screen (a phone on its side, the keyboard up, recording): the page scrolls
// then, but the frame keeps min(150px, 40%) of the screen, so what's typed into stays in view; it never falls to nothing.
test("an open applet's frame never falls to nothing under lines that outgrow a short screen", async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto(`/v/${VAULT}/a/parachute:capture`);
  await expect(page.frameLocator("iframe.applet-frame:visible").getByRole("heading", { name: "Capture", exact: true })).toBeVisible({ timeout: 30_000 });
  await page.setViewportSize({ width: 844, height: 195 });
  await page.evaluate(() => {
    document.documentElement.classList.add("keyboard-up");
    const frame = [...document.querySelectorAll<HTMLElement>("iframe.applet-frame")].find((el) => el.getClientRects().length > 0)!;
    for (let i = 0; i < 3; i++) { const line = document.createElement("p"); line.className = "pick-line"; line.textContent = `A line above the frame ${i + 1}`; frame.before(line); }
  });
  await footLine(page, true);
  await expect.poll(() => tall(page), "the frame keeps min(150px, 40%)").toBeGreaterThanOrEqual(-1);
});
