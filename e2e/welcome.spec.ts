// An empty vault welcomes you (T-476; Aaron, Nov: new vaults start with no notes, and the welcome lives in the app's
// empty state, with the docs at parachute.computer in place of the starter notes). A vault made on the real hub of
// e2e/hub.ts, with nothing in it: Vault says what a vault is for, the first things to do, each a tap (write a note,
// connect your AI, Applets), and the guide. One note in it, and the list is there instead.
// Set WELCOME_SHOTS=<dir> for a screenshot of the empty vault and of the one with a note.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "./test";
import { openVault, ui } from "./helpers";
import { api, cli, hubState, mintToken } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });
const ATTIC = "attic";
const SHOTS = process.env.WELCOME_SHOTS || "";
const vaultUi = (page: Page) => page.frameLocator("iframe.applet-frame:visible");
async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}
/** The hub, as the test's own writer in the attic (a token for it alone). */
const attic = () => ({ origin: hubState().origin, token: mintToken(`vault:${ATTIC}:write`) });
const notesIn = async () => (await api(attic(), "GET", "notes?limit=100", undefined, ATTIC)) as { id: string; path: string }[];

test.beforeAll(async () => {
  try { cli(hubState(), ["vault", "remove", ATTIC, "--yes"]); } catch { /* not there */ }
  cli(hubState(), ["vault", "create", ATTIC, "--json", "--no-mirror"]);
  // a vault starts with no notes (core #214); an older core's starter notes go, so this one is empty either way
  for (const n of await notesIn()) await api(attic(), "DELETE", `notes/${n.id}`, undefined, ATTIC);
});
test.afterAll(() => { try { cli(hubState(), ["vault", "remove", ATTIC, "--yes"]); } catch { /* gone already */ } });

test("an empty vault welcomes you with the first things to do; one note and the list is there instead", async ({ page }) => {
  test.setTimeout(120_000);
  await openVault(page, ATTIC);
  await page.goto(`/vault?vault=${ATTIC}`);
  const v = vaultUi(page);
  await expect(v.getByRole("heading", { level: 1, name: ATTIC })).toBeVisible({ timeout: 20_000 });
  const start = v.getByRole("region", { name: "Start here" });
  await expect(v.getByText("A vault keeps your notes.")).toBeVisible();
  for (const name of [/^Write a note/, /^Connect your AI/, /^Open Applets/]) await expect(start.getByRole("button", { name })).toBeVisible();
  const guide = v.getByText("Read the five-minute guide");
  await expect(guide).toBeVisible();
  await shot(page, "02-empty-vault");

  // each is a real way on: the guide opens in the browser
  const [away] = await Promise.all([page.context().waitForEvent("page"), guide.click()]);
  expect(away.url()).toContain("parachute.computer/docs/use/start");
  await away.close();
  // Applets is the app's list
  await start.getByRole("button", { name: /^Open Applets/ }).click();
  await expect(page).toHaveURL(/\/applets$/);
  await expect(ui(page).getByRole("heading", { name: "Applets" })).toBeVisible();
  // and Connect is Connect
  await page.goto(`/vault?vault=${ATTIC}`);
  await v.getByRole("region", { name: "Start here" }).getByRole("button", { name: /^Connect your AI/ }).click();
  await expect(page).toHaveURL(/\/connect$/);
  await expect(page.getByRole("heading", { level: 1, name: "Connect an AI" })).toBeVisible();
  // Write a note opens a new one, ready to type in
  await page.goto(`/vault?vault=${ATTIC}`);
  await v.getByRole("region", { name: "Start here" }).getByRole("button", { name: /^Write a note/ }).click();
  await expect(v.getByRole("textbox").first()).toBeVisible();

  // one note: the welcome goes, the note is listed
  await api(attic(), "POST", "notes", { path: "Shed key", content: "Under the blue pot." }, ATTIC);
  await page.goto(`/vault?vault=${ATTIC}`);
  await expect(v.getByRole("region", { name: "Notes" }).getByRole("button", { name: /Shed key/ })).toBeVisible({ timeout: 20_000 });
  await expect(v.getByRole("region", { name: "Start here" })).toHaveCount(0);
  await expect(v.getByText("A vault keeps your notes.")).toHaveCount(0);
  await shot(page, "03-one-note");

  // the plain view (Vault set aside) says the same, and goes the same way once there is a note
  await api(attic(), "DELETE", `notes/${(await notesIn())[0].id}`, undefined, ATTIC);
  await page.goto(`/v/${ATTIC}?with=vault`);
  await expect(ui(page).getByText("A vault keeps your notes.")).toBeVisible({ timeout: 20_000 });
  await expect(ui(page).getByRole("link", { name: "Open Applets" })).toBeVisible();
  await shot(page, "04-plain-view");
  await api(attic(), "POST", "notes", { path: "Shed key", content: "Under the blue pot." }, ATTIC);
  await page.goto(`/v/${ATTIC}?with=vault`);
  await expect(ui(page).getByRole("link", { name: /Shed key/ })).toBeVisible({ timeout: 20_000 });
  await expect(ui(page).getByText("A vault keeps your notes.")).toHaveCount(0);
});
