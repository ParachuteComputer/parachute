// Several vaults (T-476, Aaron's calls on 11-30): one vault is invisible; Vault lists every vault the person holds, with
// no ticking, and a vault can be hidden from it and shown again; a vault someone else shares opens for writing through
// the same ask as one's own; Connect gives one address per door, and Parachute Cloud's one address only when its
// descriptor says the account door carries the brief. Two real hubs (e2e/hub.ts): the person's own, and Techne's, where
// their key may only read. Parachute Cloud's descriptor is the one thing stood in for (it is someone else's server).
import { expect, test, type Page } from "./test";
import { hubState, MORE_VAULTS, ORG_VAULT, techneState, VAULT } from "./hub";
import { openMore, signIn, signInWithKey } from "./helpers";

const vaultUi = (page: Page) => page.frameLocator('iframe.applet-frame[title="Vault"]:visible');
const applet = (page: Page) => page.frameLocator("iframe.applet-frame:visible");
/** Vault's list, from wherever Vault was left: "Your vaults" over a vault's name, until the list shows. */
async function toList(page: Page) {
  await page.goto("/vault");
  const heading = vaultUi(page).getByRole("heading", { level: 1, name: "Vaults" });
  for (let i = 0; i < 4 && !(await heading.isVisible().catch(() => false)); i++) {
    await vaultUi(page).getByRole("button", { name: "Your vaults" }).first().click({ timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(400);
  }
  await expect(heading).toBeVisible();
}
const row = (page: Page, section: "Yours" | "Shared with you" | "Hidden", vault: string) =>
  vaultUi(page).getByRole("region", { name: section }).locator(`[data-vault="${vault}"]`);

test.describe("several vaults", () => {
  test.use({ storageState: "e2e/.signed-in.json" });

  test("Vault lists every vault held, with no ticking; one hidden leaves the list and its search, and comes back", async ({ page }) => {
    // this device ticked only the home for Vault before it listed every vault: the old pick reads as "nothing hidden"
    // for what it had, and a vault it left out is hidden once (DESIGN "People who already ticked")
    await page.goto("/settings/vaults");
    await page.evaluate(({ hub }) => {
      const picks = JSON.parse(localStorage.getItem("parachute.picks.v1") ?? "{}");
      picks[`${hub}|kitchen|parachute:vault`] = [{ hub, vault: "kitchen" }, { hub, vault: "letters" }];
      localStorage.setItem("parachute.picks.v1", JSON.stringify(picks));
      localStorage.removeItem("parachute.vault-hidden.from-pick.v1");
    }, { hub: hubState().origin });
    await toList(page);
    // no sheet to tick, and no "Vaults it reaches" in Vault's own menu
    await expect(vaultUi(page).getByRole("button", { name: "Choose which vaults Vault reaches" })).toHaveCount(0);
    await expect(row(page, "Yours", VAULT)).toContainText("main");
    await expect(row(page, "Yours", "letters")).toBeVisible();
    // pantry was left out of the old pick: hidden, and shown from the Hidden line
    await expect(row(page, "Yours", "pantry")).toHaveCount(0);
    await vaultUi(page).getByRole("button", { name: "Hidden · 1" }).click();
    await vaultUi(page).getByRole("region", { name: "Hidden" }).getByRole("button", { name: "Show pantry" }).click();
    await expect(row(page, "Yours", "pantry")).toBeVisible();
    await page.locator("header.bar").getByRole("button", { name: "Menu" }).click();
    await expect(page.getByRole("dialog", { name: "Vault menu" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Vaults it reaches" })).toHaveCount(0);
    await page.keyboard.press("Escape");

    // a tap opens one: its notes, under its name, the line that says who sees it, and the way back
    await row(page, "Yours", "letters").click();
    await expect(vaultUi(page).getByRole("heading", { level: 1, name: "letters" })).toBeVisible();
    await expect(vaultUi(page).locator(".whosees")).toHaveText(/^Yours/);
    await expect(vaultUi(page).getByRole("button", { name: "New note" })).toBeVisible();
    await vaultUi(page).getByRole("button", { name: "Your vaults" }).click();

    // hide letters: gone from the list and from the search across vaults; kept (this browser has no key: on this device)
    await vaultUi(page).getByRole("button", { name: "Hide a vault" }).click();
    await vaultUi(page).getByRole("button", { name: "Hide letters" }).click();
    await expect(row(page, "Yours", "letters")).toHaveCount(0);
    await vaultUi(page).getByRole("button", { name: "Done" }).click();
    await page.reload();
    await toList(page);
    await expect(row(page, "Yours", "letters")).toHaveCount(0);
    await vaultUi(page).getByRole("searchbox", { name: "Search all vaults" }).fill("Asks before it is saved");
    const found = vaultUi(page).getByRole("region", { name: "Found" });
    await expect(found.or(vaultUi(page).getByText("Nothing matches."))).toBeVisible();
    await expect(found.getByRole("button").filter({ hasText: "letters" })).toHaveCount(0);
    await vaultUi(page).getByRole("searchbox", { name: "Search all vaults" }).fill("");
    // shown again from the Hidden line
    await vaultUi(page).getByRole("button", { name: "Hidden · 1" }).click();
    await vaultUi(page).getByRole("region", { name: "Hidden" }).getByRole("button", { name: "Show letters" }).click();
    await expect(row(page, "Yours", "letters")).toBeVisible();
  });

  test("a vault someone else shares, held for reading: New note is there, and the first change asks for write as one's own does", async ({ page }) => {
    test.setTimeout(150_000);
    await signInWithKey(page, techneState(), ORG_VAULT);
    await toList(page);
    await expect(row(page, "Shared with you", ORG_VAULT)).toBeVisible();
    await row(page, "Shared with you", ORG_VAULT).click();
    await expect(vaultUi(page).getByRole("heading", { level: 1, name: ORG_VAULT })).toBeVisible();
    await expect(vaultUi(page).locator(".whosees")).toHaveText("Shared");
    // its door didn't say they may only read: New note, and the first change brings the ask for write
    await vaultUi(page).getByRole("button", { name: "New note" }).click();
    // (a new note is made once its first line is finished: a line under it, or Done: T-601)
    await vaultUi(page).getByRole("textbox").first().fill("Bring chairs for Friday\n");
    const ask = page.getByRole("dialog", { name: `Change notes in ${ORG_VAULT}` });
    await expect(ask).toBeVisible({ timeout: 15_000 });
    await ask.getByRole("button", { name: "Not now" }).click();

    // where the door said they may only read (Parachute Cloud's `shared` rows, as a sign-in keeps them): no New note,
    // and the vault says so
    await page.evaluate(({ hub, vault }) => {
      const k = JSON.parse(localStorage.getItem("parachute.newvaults.v1") ?? "{}");
      k.shared = { ...(k.shared ?? {}), [hub]: [{ name: vault, level: "read", may: "read" }] };
      localStorage.setItem("parachute.newvaults.v1", JSON.stringify(k));
    }, { hub: new URL(techneState().origin).origin, vault: ORG_VAULT });
    await page.goto("/vault");
    await expect(vaultUi(page).getByRole("heading", { level: 1, name: ORG_VAULT })).toBeVisible();
    await expect(vaultUi(page).getByText("You can read this vault")).toBeVisible();
    await expect(vaultUi(page).getByRole("button", { name: "New note" })).toHaveCount(0);
    await toList(page);
    await expect(row(page, "Shared with you", ORG_VAULT)).toContainText("you can read it");
  });
});

// Connect an AI: the shell's own screen (views/ConnectAI.tsx; Parachute's own Connect applet until T-582)
test.describe("Connect", () => {
  test.use({ storageState: "e2e/.signed-in.json" });

  /** The home hub's descriptor as Parachute Cloud writes one: `door: "cloud"`, no `mcp_endpoint`, and `brief` or not. */
  async function asCloud(page: Page, brief: boolean) {
    const hub = hubState().origin;
    await page.route(`${hub}/.well-known/parachute-account`, async (route) => {
      const res = await route.fetch();
      const d = await res.json() as Record<string, unknown>;
      delete d.mcp_endpoint;
      await route.fulfill({ response: res, json: { ...d, door: "cloud", account_mcp_endpoint: `${hub}/account/mcp`, ...(brief ? { account_mcp_brief: 1 } : {}) } });
    });
  }

  test("on Parachute Cloud: each vault's own address, and the one address once the descriptor says it carries the brief", async ({ page }) => {
    const hub = hubState().origin;
    await asCloud(page, false);
    await page.goto("/connect");
    const list = page.getByRole("region", { name: "Your vaults' addresses" });
    await expect(list).toContainText(`${hub}/vault/${VAULT}/mcp`);
    await expect(page.getByText("All your vaults")).toHaveCount(0);

    await page.unrouteAll();
    const fresh = await page.context().newPage();
    await asCloud(fresh, true);
    await fresh.goto("/connect");
    const one = fresh.getByRole("region", { name: "Your address for AIs" });
    await expect(one).toContainText("All your vaults");
    await expect(one).toContainText(`${hub}/account/mcp`);
    await fresh.close();
  });

  test("one address for each Parachute the person holds a vault on, each named by its door", async ({ page }) => {
    test.setTimeout(150_000);
    await signInWithKey(page, techneState(), ORG_VAULT);
    await page.goto("/connect");
    const one = page.getByRole("region", { name: "Your address for AIs" });
    await expect(one).toContainText(`All your vaults on ${new URL(hubState().origin).host}`);
    await expect(one).toContainText(`All your vaults on ${new URL(techneState().origin).host}`);
  });
});

// last: a sign-in of its own, which retires the one the tests above share
test.describe("one vault of your own", () => {
  test.use({ storageState: "e2e/.hub-session.json" });
  test("no vault words in Vault, Settings or an applet's menu; another vault of theirs brings them", async ({ page }) => {
    test.setTimeout(180_000);
    await signIn(page);
    // the person waves away the other vaults of theirs on the hub (Settings' Not now): they have one vault
    await page.goto("/settings/vaults");
    await openMore(page);
    for (const v of MORE_VAULTS) await page.getByRole("button", { name: `Not now: ${v.vault}` }).click();
    await expect(page.locator("details.parachute-more")).toHaveCount(0);
    const settings = page.locator("main.settings");
    await expect(settings).not.toContainText(/main vault|home vault|your home|Parachute reaches|Vaults they reach/);
    // Vault opens on the notes, headed Notes: no vault's name, no list, no word for where they are
    await page.goto("/vault");
    await expect(vaultUi(page).getByRole("heading", { level: 1, name: "Notes" })).toBeVisible();
    await expect(vaultUi(page).getByRole("searchbox", { name: "Search notes" })).toBeVisible();
    await expect(vaultUi(page).getByRole("heading", { level: 1 })).toHaveText("Notes");
    await expect(vaultUi(page).locator(".whosees")).toHaveCount(0);
    await expect(vaultUi(page).getByRole("button", { name: /Vaults/ })).toHaveCount(0);
    // an applet that may reach across vaults (Capture) has no "Vaults it reaches" in its menu
    await page.goto("/capture");
    await expect(applet(page).getByRole("heading", { name: "Capture", exact: true })).toBeVisible();
    await page.locator("header.bar").getByRole("button", { name: "Menu" }).click();
    await expect(page.getByRole("dialog", { name: "Capture menu" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Vaults it reaches" })).toHaveCount(0);

    // a second vault of theirs shown again (a new sign-in offers what was waved away): the words come back
    await page.evaluate(() => { const k = JSON.parse(localStorage.getItem("parachute.newvaults.v1") ?? "{}"); k.dismissed = []; localStorage.setItem("parachute.newvaults.v1", JSON.stringify(k)); });
    await page.goto("/capture");
    await expect(applet(page).getByRole("heading", { name: "Capture", exact: true })).toBeVisible();
    await page.locator("header.bar").getByRole("button", { name: "Menu" }).click();
    await expect(page.getByRole("button", { name: "Vaults it reaches" })).toBeVisible();
    await page.goto("/settings/vaults");
    await expect(page.getByText("Parachute reaches your main vault, and another vault only when you open it or allow an applet there.")).toBeVisible();
    // Vault lists them: its own, main, and the two not opened on this device
    await toList(page);
    await expect(row(page, "Yours", VAULT)).toContainText("main");
    for (const v of MORE_VAULTS) await expect(row(page, "Yours", v.vault)).toContainText("not opened here");
    await expect(vaultUi(page).getByText(`New note goes to ${VAULT}, your main vault.`)).toBeVisible();
  });
});
