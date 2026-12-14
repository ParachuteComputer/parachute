// Several vaults, the app slice (T-476, Aaron 12-01): a vault made anywhere else shows in Vault with no tick and no
// reload; New vault is where a person looks for it (Vault's list of vaults, and Settings), asks who it is for, makes
// the vault on their Parachute and opens it; Journal and Capture each say on their own row which vault they work in.
// Against the real home hub (e2e/hub.ts); "made elsewhere" is the account door's own create, as the Cloud console's
// create form calls it (POST /account/vaults), with an account token minted on the hub.
import { expect, test, type Page } from "./test";
import { cli, hubState, VAULT } from "./hub";
import { approveUntilBack, signIn } from "./helpers";

const vaultUi = (page: Page) => page.frameLocator('iframe.applet-frame[title="Vault"]:visible');
/** Vault's list of vaults, from wherever Vault was left. */
async function toList(page: Page) {
  await page.goto("/vault");
  const heading = vaultUi(page).getByRole("heading", { level: 1, name: "Vaults" });
  for (let i = 0; i < 4 && !(await heading.isVisible().catch(() => false)); i++) {
    await vaultUi(page).getByRole("button", { name: "Your vaults" }).first().click({ timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(400);
  }
  await expect(heading).toBeVisible();
}
/** A vault's row in the list: under Yours, or (a vault a box's public list names, with no key here to say the person
 *  runs it: newVaults.ts opensAs) under Shared with you. */
const row = (page: Page, vault: string) => vaultUi(page).locator(`[data-vault="${vault}"]`);
const dropVault = (vault: string) => { try { cli(hubState(), ["vault", "remove", vault, "--yes"]); } catch { /* gone already */ } };

/** Make a vault the way the Cloud console's form does: the account door's create, with an account token (not the app). */
async function makeElsewhere(vault: string) {
  const hub = hubState();
  const token = cli(hub, ["auth", "mint-token", "--scope", "account:self:write", "--json"]).token as string;
  const r = await fetch(`${hub.origin}/account/vaults`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ name: vault }) });
  expect(r.status, await r.clone().text()).toBeLessThan(300);
}

test.afterAll(() => { for (const v of ["studio", "podcast", "garden2"]) dropVault(v); });

test("a vault made in the console shows in Vault's list with no tick and no reload, and a tap opens it", async ({ page }) => {
  await signIn(page);
  await toList(page);
  await expect(row(page, VAULT)).toContainText("main");
  await expect(row(page, "studio")).toHaveCount(0);
  // made elsewhere while the app is open; the person comes back to the app (another tab, the console): no reload
  await makeElsewhere("studio");
  const url = page.url();
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(row(page, "studio")).toBeVisible({ timeout: 15_000 });
  await expect(row(page, "studio")).toContainText("not opened here");
  expect(page.url()).toBe(url);
  // no tick anywhere: a tap opens it, through the hub's one ask for it
  const app = new URL(page.url()).origin;
  await row(page, "studio").click();
  await page.waitForURL((u) => u.origin === hubState().origin);
  expect(await approveUntilBack(page, hubState().origin, app, undefined, "/")).toBeLessThanOrEqual(1);
  await toList(page);
  await expect(row(page, "studio")).not.toContainText("not opened here");
});

test("New vault: from Vault's list and from Settings; it asks who it is for, offers a folder for a topic, and makes and opens the vault", async ({ page }) => {
  // the person's key on this page (e2eNative): the hub makes the vault on their key's word, as it does in the app
  await page.addInitScript((k) => { if (window === window.top) (window as unknown as { __parachuteE2EKey: string }).__parachuteE2EKey = k; }, hubState().key);
  await signIn(page);
  // Settings › Vaults has it, the first of the other ways in (T-476 coherence: a row that opens its page)
  await page.getByRole("navigation", { name: "Bar" }).getByRole("link", { name: "Settings" }).click();
  await page.getByRole("button", { name: /^Vaults/ }).click();
  await page.getByRole("button", { name: /^New vault/ }).click();
  await page.waitForURL((u) => u.pathname === "/vaults/new");
  await expect(page.getByRole("group", { name: "Who is it for?" })).toBeVisible();
  // Vault's list has it too, and it opens the same screen
  await toList(page);
  await vaultUi(page).getByRole("button", { name: "New vault" }).click();
  await page.waitForURL((u) => u.pathname === "/vaults/new");
  await expect(page.getByRole("group", { name: "Who is it for?" })).toBeVisible();
  // two choices: a separate vault (people, clients or an AI alike: never the either/or of before, T-684), or a folder
  await expect(page.getByRole("radio")).toHaveCount(2);
  await expect(page.getByRole("radio", { name: /A separate space \(for people, clients, or an AI\)/ })).toBeChecked();
  if (process.env.WALKTHROUGH_DIR) await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/01-new-vault.png` });
  // a topic of their own: a folder in the main vault instead
  await page.getByRole("radio", { name: /Just me, for a topic/ }).check();
  await expect(page.getByText(/a folder in kitchen keeps it with your notes/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Make the vault" })).toHaveCount(0);
  await page.getByLabel("The folder's name").fill("Recipes");
  await page.getByRole("button", { name: "Start the folder" }).click();
  await page.waitForURL((u) => /\/v\/[^/]+\/new$/.test(u.pathname));
  await expect(page.getByText(`Into Recipes in ${VAULT}`)).toBeVisible();
  await page.goBack();
  // a separate vault (for people, clients, or an AI): its name made a vault's name, and a line for their AI
  await page.getByRole("radio", { name: /A separate space/ }).check();
  await page.getByLabel("Its name").fill("Podcast");
  await expect(page.getByText(/It will be called podcast/)).toBeVisible();
  await page.getByLabel(/What it's for/).fill("The podcast I make with Yun");
  const app = new URL(page.url()).origin;
  await page.getByRole("button", { name: "Make the vault" }).click();
  // made on the hub, then opened for writing (the hub's page asks once, without a key on this browser), and Vault shows
  // its Sharing: a vault for people lands where they are invited (T-629), as Share this folder does
  const heading = vaultUi(page).getByRole("heading", { level: 1, name: "Sharing" });
  const approve = page.getByRole("button", { name: "Approve" });
  let asked = 0;
  await expect.poll(async () => {
    if (await heading.isVisible().catch(() => false)) return "open";
    if (new URL(page.url()).origin === hubState().origin && await approve.isVisible().catch(() => false)) { asked++; await approve.click().catch(() => {}); }
    return "wait";
  }, { timeout: 45_000, intervals: [500] }).toBe("open");
  expect(asked).toBeLessThanOrEqual(2);
  expect(new URL(page.url()).origin).toBe(app);
  await expect(vaultUi(page).getByText("podcast", { exact: true }).first()).toBeVisible();
  const listed = JSON.stringify(cli(hubState(), ["vault", "list", "--json"]));
  expect(listed).toContain("podcast");
  const recs = await page.evaluate(() => (JSON.parse(localStorage.getItem("parachute.vaults.v1") ?? "[]") as { vault: string; scope: string }[]));
  expect(recs.find((r) => r.vault === "podcast")?.scope).toContain("vault:podcast:write");
});

test("Capture says on its own row which vault it works in, with Change; no 'home'", async ({ page }) => {
  await signIn(page);
  await page.getByRole("navigation", { name: "Bar" }).getByRole("link", { name: "Settings" }).click();
  await page.getByRole("button", { name: /^Applets/ }).click();
  const own = page.getByRole("list", { name: "Parachute's applets" });
  // (Journal too, until it retired in T-582)
  await expect(own.locator(".own-applet").filter({ hasText: "Journal" })).toHaveCount(0);
  for (const name of ["Capture"]) {
    const line = own.locator(".own-applet").filter({ hasText: name });
    await expect(line).toContainText(`${name} Parachute's applet`);
    await expect(line).toContainText(`Works in: ${VAULT}`);
    await expect(line.getByRole("link", { name: `Change where ${name} works` })).toBeVisible();
  }
  await expect(page.locator("main.settings")).not.toContainText(/reaches home|keeps its notes|home vault/);
});
