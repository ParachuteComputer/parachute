// Back goes back (docs/NAVIGATION.md, rule 3; T-476, Aaron 12-01: "I was on settings on add a parachute, then I clicked
// back and it brought me to home screen instead of to where I was on settings"). The top bar's Back on a screen opened
// from Settings used to be a link to the list, so it left Settings behind and added a step. Now it is one step back in
// what the person did, to the screen and the scroll they came from; the phone's Back does the same; and a screen opened
// by a link from outside, with nothing behind it, goes to the place it names.
import { expect, test, type Page } from "./test";

test.use({ storageState: "e2e/.signed-in.json" });

const bar = (page: Page) => page.getByRole("navigation", { name: "Bar" });
/** The Back of the screen in front (a kept applet behind it has a bar of its own, hidden). */
const back = (page: Page) => page.locator("header.bar .bar-back:visible");
const y = (page: Page) => page.evaluate(() => Math.round(window.scrollY));
const entries = (page: Page) => page.evaluate(() => history.length);

/** Settings, opened from the bar and read, then scrolled until `link` is near the middle of the screen. */
async function settingsAt(page: Page, link: string) {
  await page.goto("/");
  await bar(page).getByRole("link", { name: "Settings", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  const a = page.getByRole("link", { name: link, exact: true });
  await a.evaluate((el) => el.scrollIntoView({ block: "center" }));
  // (the screen has settled: its sections are read, and the scroll is where it was put)
  await expect.poll(async () => { const a1 = await y(page); await page.waitForTimeout(150); return (await y(page)) === a1 && a1 > 200; }).toBe(true);
  return a;
}

test("Settings › Add a Parachute › Back lands on Settings, where it was scrolled to, and adds no step", async ({ page }) => {
  const add = await settingsAt(page, "Add a Parachute");
  const was = await y(page), steps = await entries(page);
  await add.click();
  await expect(page.getByRole("heading", { name: "Add a Parachute" })).toBeVisible();
  expect(await y(page), "a new screen starts at its top").toBe(0);
  await back(page).click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await expect.poll(() => y(page), "back at the scroll it was left at").toBe(was);
  await expect(add).toBeInViewport();
  // Back went back: it didn't add a step (the browser's Forward is Add a Parachute again)
  expect(await entries(page)).toBe(steps + 1);
  await page.goForward();
  await expect(page.getByRole("heading", { name: "Add a Parachute" })).toBeVisible();
  // the phone's Back (the browser's): the same
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await expect.poll(() => y(page)).toBe(was);
  // and once more: out of Settings, to where Settings was opened from, not to Add a Parachute
  await page.goBack();
  await expect(page).not.toHaveURL(/\/(settings|add)$/);
  await expect(bar(page).getByRole("link", { name: "Vault", exact: true })).toHaveAttribute("aria-current", "page");
});

test("Settings › Accept an invite › Back lands on Settings where it was", async ({ page }) => {
  const accept = await settingsAt(page, "Accept an invite");
  const was = await y(page);
  await accept.click();
  await expect(page.getByRole("heading", { name: "Accept an invite" })).toBeVisible();
  await back(page).click();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await expect.poll(() => y(page)).toBe(was);
});

test("Settings › Connect an AI › Back lands on Settings where it was (an applet opened from Settings)", async ({ page }) => {
  const connect = await settingsAt(page, "Connect an AI");
  const was = await y(page);
  await connect.click();
  await expect(page).toHaveURL(/\/a\/parachute%3Aconnect$/);
  await back(page).click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect.poll(() => y(page)).toBe(was);
  await expect(connect).toBeInViewport();
});

test("a screen opened by a link from outside has nothing behind it: Back goes to the place it names, in one step", async ({ page }) => {
  await page.goto("/add");
  await expect(page.getByRole("heading", { name: "Add a Parachute" })).toBeVisible();
  const steps = await entries(page);
  await back(page).click();
  await expect(page).not.toHaveURL(/\/add$/);
  await expect(bar(page).getByRole("link", { name: "Vault", exact: true })).toHaveAttribute("aria-current", "page");
  expect(await entries(page), "it took the screen's place").toBe(steps);
});
