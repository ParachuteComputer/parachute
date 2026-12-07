// A first start (no self-test result kept yet: a new browser, a newcomer on Parachute Cloud): Parachute's own Vault opens
// at once, beside the self-test running in its hidden frames, and the self-test's refused navigation probe never stops
// it (T-476 demo snag 12: a new vault's first screen said "Opening…" for ten seconds). And with no vault yet, the
// self-test doesn't run at all (snag 9: its refused probes were all the sign-in pages' console said).
import { expect, test, type Page } from "./test";
import { VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });
const KEPT = "parachute.applets.selftest.v1";
const vaultUi = (page: Page) => page.frameLocator(`iframe.applet-frame:visible:not([title="Sandbox self-test"])`);

test("a first start opens Vault at once beside the running self-test, and the self-test's probes don't stop it", async ({ page }) => {
  test.setTimeout(90_000);
  // this start has no self-test result kept (the first page load only: what the run stores stays)
  await page.addInitScript((k) => { if (!sessionStorage.getItem("firstopen")) { localStorage.removeItem(k); sessionStorage.setItem("firstopen", "1"); } }, KEPT);
  await page.goto(`/v/${VAULT}/a/parachute%3Avault`);
  // (Vault opens where the person left it, T-476: on a wide screen that can be a note beside the list, a second heading)
  await expect(vaultUi(page).getByRole("heading", { level: 1 }).first()).toBeVisible({ timeout: 5_000 });
  await expect(page.locator('iframe[title="Sandbox self-test"]')).toHaveCount(1);
  // the self-test was still running then, and finishes: it keeps its result, and Vault was never stopped
  expect(await page.evaluate((k) => localStorage.getItem(k), KEPT)).toBeNull();
  await expect.poll(() => page.evaluate((k) => localStorage.getItem(k), KEPT), { timeout: 45_000 }).not.toBeNull();
  await expect(page.getByText(/tried to leave its sealed frame/)).toHaveCount(0);
  await expect(vaultUi(page).getByRole("heading", { level: 1 }).first()).toBeVisible();
});

test("with no vault yet (the sign-in pages), the self-test doesn't run", async ({ page }) => {
  const refused: string[] = [];
  page.on("console", (m) => { if (/Content Security Policy|Refused to/.test(m.text())) refused.push(m.text()); });
  await page.addInitScript(() => { localStorage.clear(); });
  await page.goto("/");
  await page.waitForTimeout(6_000);
  expect(await page.locator("iframe").count()).toBe(0);
  expect(refused.filter((m) => /selftest|127\.0\.0\.1/.test(m))).toEqual([]);
});
