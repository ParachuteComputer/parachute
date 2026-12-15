// Settings is a short list, each row a page (T-476 coherence, call 2; Aaron 12-01, "Yes to all of it"): a row says
// what is set there now, opens its page at its own address, Back from it is Settings, a reload stays on it, and an
// older address of a part of Settings (#account, the update line's #s-updates) lands on its page.
import { expect, test, type Page } from "./test";

test.use({ storageState: "e2e/.signed-in.json" });

const rows = (page: Page) => page.getByRole("region", { name: "Settings" }).getByRole("button");

test("Settings is a list of pages that say what is set; each opens at its own address, and Back is Settings", async ({ page }) => {
  await page.goto("/settings");
  await expect(rows(page)).toHaveText([/^You/, /^Look\s*Paper · (Light|Dark)$/, /^Vaults\s*kitchen/, /^Your AI$/, /^Applets$/, /^Notifications$/, /^Storage/, /^About and updates\s*Parachute /]);
  // nothing of a page's own is on the list
  await expect(page.getByRole("region", { name: "Look" })).toHaveCount(0);
  await rows(page).filter({ hasText: /^Look/ }).click();
  await expect(page).toHaveURL(/\/settings\/look$/);
  await expect(page.getByRole("heading", { level: 1, name: "Look" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Look" })).toBeVisible();
  // the bar's Settings is lit on a page of Settings
  await expect(page.getByRole("navigation", { name: "Bar" }).getByRole("link", { name: "Settings", exact: true })).toHaveAttribute("aria-current", "page");
  // a reload stays on the page
  await page.reload();
  await expect(page.getByRole("region", { name: "Look" })).toBeVisible();
  // Back is Settings
  await page.locator("header.bar .bar-back:visible").click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(rows(page).first()).toBeVisible();
  // Vaults: the vaults, and the other ways in as rows; Add a Parachute keeps the bar, and Back is Vaults
  await rows(page).filter({ hasText: /^Vaults/ }).click();
  await expect(page).toHaveURL(/\/settings\/vaults$/);
  await page.getByRole("button", { name: /^Add a Parachute/ }).click();
  await expect(page.getByRole("heading", { name: "Add a Parachute" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Bar" })).toBeVisible();
  await page.locator("header.bar .bar-back:visible").click();
  await expect(page).toHaveURL(/\/settings\/vaults$/);
});

test("an older address of a part of Settings lands on its page, in its place", async ({ page }) => {
  await page.goto("/settings#s-updates");
  await expect(page).toHaveURL(/\/settings\/about$/);
  await expect(page.getByRole("heading", { level: 1, name: "About and updates" })).toBeVisible();
  await page.goto("/settings/nothing-here");
  await expect(page).toHaveURL(/\/settings$/);
});
