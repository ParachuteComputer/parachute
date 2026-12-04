import { expect, test, type Page } from "./test";
import { api, hubState, VAULT } from "./hub";
import { expectInVault, ui } from "./helpers";

test.use({ storageState: "e2e/.signed-in.json" });

const link = (address: string) => `parachute://open?url=${encodeURIComponent(address)}`;
// what the shell does with a link it is opened with: every link goes through this one screen
const arrive = (page: Page, raw: string) => page.goto(`/open-link?url=${encodeURIComponent(raw)}`);
const noteId = async (path: string) => (await api(hubState(), "GET", `notes?id=${encodeURIComponent(path)}`)).id as string;

test("a link to a note in a vault this device holds opens that note", async ({ page }) => {
  const id = await noteId("Welcome");
  await arrive(page, link(`${hubState().origin}/surface/parachute/v/${VAULT}/n/${id}`));
  await expectInVault(page, VAULT, id, "Welcome");
});

test("a link from outside never starts an applet: it waits with Open, and one tap shows the recipe", async ({ page }) => {
  await page.goto(`/v/${VAULT}?with=vault`);
  await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Recipe box/ }).click();
  await page.getByRole("button", { name: "Allow" }).click();
  const id = await noteId("Recipes/Tomato toast");
  await arrive(page, link(`${hubState().origin}/surface/parachute/v/${VAULT}/n/${id}`));
  await expect(page.getByRole("button", { name: /^Open Recipe box$/ })).toBeVisible();
  await expect(page.locator("iframe.applet-frame:visible")).toHaveCount(0);
  await page.getByRole("button", { name: /^Open Recipe box$/ }).click();
  await expect(page.frameLocator("iframe.applet-frame:visible").locator("#opened")).toHaveText("Opened: Recipes/Tomato toast");
});

// T-476 gptsim: an AI hands the person a link to the applet it made; one tap on Allow opens it (no "is ready to open ›
// Open" after it: the Allow was their tap)
test("a link from outside to an applet not allowed yet: the card, and one Allow opens it", async ({ page }) => {
  const id = await noteId("Applets/Cook mode");
  // the addresses an AI's links carry (e2e/ailinks.spec.ts), opened cold as a browser opens a tapped link
  for (const address of [`/v/${VAULT}/a/${id}`, `/v/${VAULT}/a/${id}?note=${await noteId("Recipes/Rice and beans")}`]) {
    await page.goto(`/v/${VAULT}?with=vault`);
    await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith("parachute.applets.grants")) localStorage.removeItem(k); });
    await page.goto(address);
    await page.getByRole("button", { name: "Allow" }).click();
    await expect(page.locator("iframe.applet-frame:visible")).toHaveCount(1);
    await expect(page.getByRole("button", { name: /^Open Cook mode$/ })).toHaveCount(0);
  }
});

test("a link to a vault this device doesn't hold is shown, not followed, with Copy", async ({ page }) => {
  const raw = link(`${hubState().origin}/surface/parachute/v/journal/n/01ABCDEF`);
  await arrive(page, raw);
  await expect(page.getByRole("alert")).toContainText("This device doesn't hold the journal vault");
  await expect(page.getByRole("button", { name: "Copy" })).toBeVisible();
  // nothing on the page leads out to the link
  expect(await page.locator(`a[href*="journal"]`).count()).toBe(0);
});

test("a link to a hub this device isn't signed in to is shown, not followed", async ({ page }) => {
  await arrive(page, link(`https://hub.example/surface/parachute/v/${VAULT}/n/01ABCDEF`));
  await expect(page.getByRole("alert")).toContainText(`This device doesn't hold the ${VAULT} vault on hub.example`);
});

test("a malformed link is refused with its reason", async ({ page }) => {
  await arrive(page, `parachute://open?url=${encodeURIComponent("javascript:alert(1)")}`);
  await expect(page.getByRole("alert")).toContainText("isn't a secure web address");
});

test("a note's Copy link makes the link that opens it here", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const id = await noteId("Welcome");
  await page.goto(`/v/${VAULT}/n/${id}?with=vault`);
  await ui(page).getByRole("button", { name: "Copy link" }).click();
  await expect(ui(page).getByRole("button", { name: "Link copied" })).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toMatch(/^parachute:\/\/open\?url=/);
  await arrive(page, copied);
  await expectInVault(page, VAULT, id, "Welcome");
});
