// Back says where (docs/NAVIGATION.md, rule 3; T-476 coherence, calls 1 and 3): the bar's ‹ is followed by the name of
// the screen it goes to. Vault's own screens are steps of the app's history, so the app's Back and the browser's (the
// phone's) both close a note back to the list, and Vault draws no back link of its own. A tap on the place you are in
// goes to its top and adds no step. An applet sits under the app's one bar, its name in it, its place's tab lit.
import { expect, test, type Page } from "./test";
import { api, hubState, VAULT } from "./hub";
import { clearBarAndHome, ui, writeBundle } from "./helpers";

test.use({ storageState: "e2e/.signed-in.json" });

const bar = (page: Page) => page.getByRole("navigation", { name: "Bar" });
/** The Back of the screen in front (a kept applet behind it has a bar of its own, hidden). */
const back = (page: Page) => page.locator("header.bar .bar-back:visible");
const vault = (page: Page) => page.frameLocator('iframe.applet-frame[title="Vault"]:visible');

test("Settings › Vaults › Add a Parachute: each Back names the screen it goes to, and goes there", async ({ page }) => {
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
  await page.getByRole("button", { name: /^Vaults/ }).click();
  await expect(page.getByRole("heading", { name: "Vaults", level: 1 })).toBeVisible();
  await expect(back(page)).toHaveText("‹Settings");
  await expect(back(page)).toHaveAccessibleName("Back to Settings");
  await page.getByRole("button", { name: /^Add a Parachute/ }).click();
  await expect(page.getByRole("heading", { name: "Add a Parachute" })).toBeVisible();
  await expect(back(page)).toHaveText("‹Vaults");
  await expect(back(page)).toHaveAccessibleName("Back to Vaults");
  await back(page).click();
  await expect(page).toHaveURL(/\/settings\/vaults$/);
  await expect(back(page)).toHaveAccessibleName("Back to Settings");
  await back(page).click();
  await expect(page).toHaveURL(/\/settings$/);
});

test("on a page of Settings, a tap on Settings goes to its list, its top", async ({ page }) => {
  await page.goto("/settings/applets");
  await expect(page.getByRole("heading", { name: "Applets", level: 1 })).toBeVisible();
  await bar(page).getByRole("link", { name: "Settings", exact: true }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
});

test.describe("Vault's own screens", () => {
  const made: string[] = [];
  const stamp = Date.now().toString(36);
  const title = `Back note ${stamp}`;
  test.beforeAll(async () => {
    made.push(((await api(hubState(), "POST", "notes", { path: title, content: `# ${title}\n\nA made-up note.` })) as { id: string }).id);
    await writeBundle({ bar: [{ shipped: "vault" }] });
  });
  test.afterAll(async () => {
    for (const id of made) await api(hubState(), "DELETE", `notes/${id}`).catch(() => {});
    await clearBarAndHome();
  });

  /** Vault at the test's vault, its notes listed. */
  async function notes(page: Page) {
    await page.goto("/applets");
    await bar(page).getByRole("link", { name: "Vault", exact: true }).click();
    const v = vault(page);
    const open = v.getByRole("heading", { level: 1, name: VAULT }), row = v.getByRole("button", { name: new RegExp(`^${VAULT}`) });
    await expect(open.or(row)).toBeVisible({ timeout: 30_000 });
    if (!(await open.isVisible())) await row.click();
    await expect(open).toBeVisible();
    return v;
  }
  const openNote = async (page: Page) => {
    const v = vault(page);
    await v.getByRole("button", { name: new RegExp(title) }).first().click();
    await expect(v.getByRole("article", { name: title })).toBeVisible();
    // one back control: the app's, which names the list; none of the frame's own
    await expect(back(page)).toHaveAccessibleName(`Back to ${VAULT}`);
    await expect(v.getByRole("button", { name: /^← / })).toHaveCount(0);
  };

  test("a note: the app's Back and the browser's both go back to the list", async ({ page }) => {
    const v = await notes(page);
    await openNote(page);
    await back(page).click();
    await expect(v.getByRole("article", { name: title })).toHaveCount(0);
    await expect(v.getByRole("heading", { level: 1, name: VAULT })).toBeVisible();
    // the browser's Back (the phone's): the same, and Vault stays
    await openNote(page);
    await page.goBack();
    await expect(v.getByRole("article", { name: title })).toHaveCount(0);
    await expect(v.getByRole("heading", { level: 1, name: VAULT })).toBeVisible();
    await expect(page).toHaveURL(/\/a\/parachute%3Avault$/);
  });

  test("a second tap on Vault from a note goes to the list's top and adds no step", async ({ page }) => {
    const v = await notes(page);
    await openNote(page);
    const steps = await page.evaluate(() => history.length);
    const tab = bar(page).getByRole("link", { name: "Vault", exact: true });
    await expect(tab).toHaveAttribute("aria-current", "page");
    await tab.click();
    // Vault's top: its own screens closed, back at the vault's notes (the list of vaults is a door from there, not a
    // step under it), no step of its own left
    await expect(v.getByRole("article", { name: title })).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => (history.state as { step?: number } | null)?.step ?? 0)).toBe(0);
    await expect(back(page)).not.toHaveAccessibleName(`Back to ${VAULT}`);
    expect(await page.evaluate(() => history.length)).toBe(steps);
    // nothing dead behind it: Back leaves Vault for where it was opened from
    await page.goBack();
    await expect(page).toHaveURL(/\/applets$/);
  });
});

test("an applet sits under the one bar: ‹ Applets · its name · ⋯, the Applets tab lit; Escape closes its menu only", async ({ page }) => {
  // (a page loaded before, at another address: its first entry's name is not the list's)
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
  await page.goto("/applets");
  await ui(page).getByRole("list", { name: "From Parachute" }).getByRole("link", { name: /^Capture/ }).first().click();
  await expect(page).toHaveURL(/\/a\/parachute%3Acapture$/);
  const title = page.locator("main.applet-screen:visible > header.bar .bar-title");
  await expect(title).toBeVisible();
  await expect(title).toContainText("Capture");
  await expect(back(page)).toHaveAccessibleName("Back to Applets");
  await expect(bar(page).getByRole("link", { name: "Applets", exact: true })).toHaveAttribute("aria-current", "page");
  // its menu is a sheet: Escape closes it, and Capture stays
  await page.locator("main.applet-screen:visible").getByRole("button", { name: "Menu" }).click();
  await expect(page.getByRole("dialog", { name: "Capture menu" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Capture menu" })).toHaveCount(0);
  await expect(page).toHaveURL(/\/a\/parachute%3Acapture$/);
  // its tab, lit for it, is still the way to the list
  await bar(page).getByRole("link", { name: "Applets", exact: true }).click();
  await expect(page).toHaveURL(/\/applets$/);
});
