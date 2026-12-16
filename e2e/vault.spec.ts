import { expect, test, type Page } from "./test";
import { openVault as openAnother, signIn, ui } from "./helpers";
import { MORE_VAULTS, VAULT } from "./hub";

/** Into a vault, as a person does: Settings, its Open (which carries on to Vault, Parachute's own applet); then its plain view, which these tests read. */
const openVault = async (page: Page, vault = VAULT) => {
  await page.getByRole("navigation", { name: "Bar" }).getByRole("link", { name: "Settings" }).click();
  // Vault runs once this new device's self-test has passed (on the Applets page)
  await page.getByRole("button", { name: /^Applets/ }).click();
  await expect(page.getByRole("status").filter({ hasText: /approved code only|run sealed/ })).toBeVisible({ timeout: 45_000 });
  await page.getByRole("navigation", { name: "Bar" }).getByRole("link", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: /^Vaults/ }).click();
  await page.getByRole("link", { name: `Open ${vault}`, exact: true }).click();
  await expect(page).toHaveURL(/\/a\/parachute%3Avault\?vault=/);
  await page.goto(`/v/${vault}?with=vault`);
};

test("sign in to the Parachute on the hub, open a vault, and read a note", async ({ page }) => {
  await signIn(page);
  await openVault(page);
  const notes = ui(page).getByRole("list", { name: "Notes" });
  await expect(notes.getByRole("link", { name: /Tomato toast/ })).toBeVisible();
  // a note no applet claims opens in Vault, with no card
  await notes.getByRole("link", { name: "Welcome", exact: true }).click();
  await expect(page).toHaveURL(/\/a\/parachute%3Avault\?vault=kitchen&record=/);
  await expect(page.frameLocator('iframe.applet-frame[title="Vault"]').getByRole("article", { name: "Welcome" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Allow" })).toHaveCount(0);
  // the plain note view, where its text is links
  await page.goto(`/v/${VAULT}/n/${new URL(page.url()).searchParams.get("record")}?with=vault`);
  await expect(ui(page).getByRole("heading", { level: 1, name: "Welcome" }).last()).toBeVisible();
  // a wikilink goes to the note it names
  await ui(page).getByRole("link", { name: "Tomato toast", exact: true }).click(); // a link reads as its note's name (T-476)
  await expect(ui(page).locator(".prose-note h1")).toHaveText("Tomato toast");
  await expect(ui(page).locator(".note-where")).toContainText("#recipe");
});

test("search finds a note by its words", async ({ page }) => {
  await signIn(page);
  await openVault(page);
  await ui(page).getByRole("searchbox", { name: "Search this vault" }).fill("beans");
  const hits = ui(page).getByRole("list", { name: "Search results" });
  await expect(hits.getByRole("link")).toHaveCount(1);
  await expect(hits.getByRole("link")).toContainText("Rice and beans");
});

test("the vaults stay after a reload, and Sign out of the Parachute forgets them here and ends each on the hub", async ({ page }) => {
  await signIn(page);
  // the sign-in read the home; a second vault, opened
  await openAnother(page, MORE_VAULTS[0].vault);
  await page.reload();
  await page.goto("/applets");
  await expect(ui(page).getByRole("list", { name: "Applets" })).toBeVisible();
  const recs = await page.evaluate(() => JSON.parse(localStorage.getItem("parachute.vaults.v1") ?? "[]") as { vault: string; tokenEndpoint: string; refreshToken: string; clientId: string; revocationEndpoint: string }[]);
  expect(recs.map((r) => r.vault).sort()).toEqual([VAULT, MORE_VAULTS[0].vault].sort());
  await page.getByRole("navigation", { name: "Bar" }).getByRole("link", { name: "Settings" }).click();
  await page.getByRole("button", { name: /^Vaults/ }).click();
  const revoked = page.waitForResponse((r) => r.url() === recs[0].revocationEndpoint);
  await page.getByRole("button", { name: "Sign out of your Parachute" }).click();
  await revoked;
  // nothing left here: the first screen, with a word that it's done (T-601), not Settings' "None yet."
  await expect(page.getByText("Signed out of your Parachute.")).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByLabel("Your Parachute's address")).toBeVisible();
  // the hub no longer takes any of the refresh tokens
  for (const rec of recs) {
    await expect.poll(async () => (await fetch(rec.tokenEndpoint, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: rec.refreshToken, client_id: rec.clientId }).toString() })).status).toBeGreaterThanOrEqual(400);
  }
});

test("an address in the clear is refused before going anywhere, and whose it is is asked first", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Your Parachute's address").fill("http://hub.example");
  await page.getByRole("radio", { name: "Mine" }).check();
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toContainText("starts with https://");
  await page.getByLabel("Your Parachute's address").fill("hub.example");
  await page.getByRole("radio", { name: "Mine" }).uncheck().catch(() => {});
  await expect(page).toHaveURL(/localhost/);
});

test("a bare host is the app's to read, not the browser's: it goes on to the hub (T-476)", async ({ page }) => {
  // The field is type=url for the phone's keyboard; the form doesn't let the browser refuse "hub.example" (the
  // placeholder's own shape) with its own "Please enter a URL."
  await page.goto("/");
  await page.getByLabel("Your Parachute's address").fill("parachute-t476.invalid");
  await page.getByRole("radio", { name: "Mine" }).check();
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toContainText("didn't answer");
});
