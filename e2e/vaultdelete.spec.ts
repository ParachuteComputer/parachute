// Deleting a note in Vault (T-700): a note of the person's own has Delete, which asks on the app's own sheet first, so a
// stray tap loses nothing; a note deleted elsewhere while it is open says so, and words written in it that the vault
// doesn't have stay on screen, to keep as a new note. Against the real hub (e2e/hub.ts).
import { expect, test, type Page } from "./test";
import { api, hubState, VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });
const vaultUi = (page: Page) => page.frameLocator("iframe.applet-frame:visible");
const hub = () => hubState();
type Row = { id: string; path: string; content?: string };
const under = async (prefix: string) => (await api(hub(), "GET", `notes?path_prefix=${encodeURIComponent(prefix)}&include_content=true&limit=50`)) as Row[];
const cleanup = async () => { for (const n of await under("Notes/")) await api(hub(), "DELETE", `notes/${n.id}`).catch(() => {}); };
/** Vault, at the test's vault: picked from its list when Vault holds more than one. */
async function openVault(page: Page) {
  await page.goto("/vault");
  await expect(vaultUi(page).getByRole("heading", { level: 1 })).toBeVisible();
  const pick = vaultUi(page).getByRole("region", { name: "Yours" }).getByRole("button", { name: new RegExp(`^${VAULT}\\b`) });
  if (await pick.isVisible()) await pick.click();
  await expect(vaultUi(page).getByRole("heading", { level: 1, name: VAULT })).toBeVisible();
}

test.describe("Deleting a note in Vault", () => {
  test.beforeEach(cleanup);
  test.afterAll(cleanup);

  test("Delete on a note of your own asks on the app's own sheet: Cancel keeps it, Delete takes it and goes back to the list", async ({ page }) => {
    test.setTimeout(90_000);
    await openVault(page);
    // a note the person writes here is their own (this device's Parachute made it)
    await vaultUi(page).getByRole("button", { name: "New note" }).click();
    await vaultUi(page).getByRole("textbox", { name: "The note's words" }).pressSequentially("Old shopping list\n\nEggs, flour.");
    await expect(vaultUi(page).getByText("Saved", { exact: true })).toBeVisible({ timeout: 10_000 });
    await vaultUi(page).getByRole("button", { name: "Done" }).click();
    const note = vaultUi(page).getByRole("article", { name: "Old shopping list" });
    await expect(note).toContainText("Eggs, flour.");
    expect(await under("Notes/")).toHaveLength(1);

    // the first tap only asks; Cancel leaves the note where it is
    await note.getByRole("button", { name: "Delete", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: /^Delete “Notes\// });
    await expect(sheet).toContainText("It goes from");
    if (process.env.WALKTHROUGH_DIR) await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/03-delete-asks.png` });
    await sheet.getByRole("button", { name: "Cancel" }).click();
    await expect(sheet).toHaveCount(0);
    await expect(note).toBeVisible();
    expect(await under("Notes/")).toHaveLength(1);

    // Delete on the sheet takes it; the note closes to the vault's notes, where it is no longer listed
    await note.getByRole("button", { name: "Delete", exact: true }).click();
    await page.waitForTimeout(800);
    await page.getByRole("dialog", { name: /^Delete “Notes\// }).getByRole("button", { name: "Delete" }).click();
    await expect.poll(async () => (await under("Notes/")).length, { timeout: 10_000 }).toBe(0);
    await expect(note).toHaveCount(0);
    const list = vaultUi(page).getByRole("region", { name: "Notes" });
    await expect(list).toBeVisible();
    await expect(list.getByRole("button", { name: /Old shopping list/ })).toHaveCount(0);
  });

  test("a note deleted elsewhere while it is read says so as it happens, with no Edit; Close goes back to the list", async ({ page }) => {
    test.setTimeout(60_000);
    const made = await api(hub(), "POST", "notes", { path: "Notes/Errands", content: "Errands\n\nPost office." }) as { id: string };
    await page.goto(`/v/${VAULT}/a/parachute%3Avault?vault=${VAULT}&record=${made.id}`);
    const note = vaultUi(page).getByRole("article", { name: "Errands" });
    await expect(note).toContainText("Post office.", { timeout: 20_000 });
    await expect(note.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
    // made by another (here the test's own key, as an AI's would be): its Delete asks all the same
    await note.getByRole("button", { name: "Delete", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: "Delete “Notes/Errands”?" });
    await expect(sheet).toBeVisible();
    await sheet.getByRole("button", { name: "Cancel" }).click();
    expect(await under("Notes/Errands")).toHaveLength(1);
    await api(hub(), "DELETE", `notes/${made.id}`);
    // (nothing is saved or read here: the vault's live changes say it)
    await expect(note.getByText("This note was deleted elsewhere.")).toBeVisible({ timeout: 15_000 });
    await expect(note.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
    await expect(note.getByRole("button", { name: "Delete", exact: true })).toHaveCount(0);
    await note.getByRole("button", { name: "Close" }).click();
    await expect(vaultUi(page).getByRole("region", { name: "Notes" })).toBeVisible();
  });

  test("a note deleted elsewhere while it is written in says so, stops taking words, and keeps the words not saved as a new note", async ({ page }) => {
    test.setTimeout(90_000);
    const made = await api(hub(), "POST", "notes", { path: "Notes/Packing", content: "Packing\n\nTent." }) as { id: string };
    // its save is held until the note is gone (so the words written are ones the vault doesn't have, whichever comes first)
    let release!: () => void;
    const gone = new Promise<void>((r) => { release = r; });
    await page.route((u) => u.pathname.includes(`/${made.id}`), async (route) => { if (route.request().method() === "PATCH") await gone; await route.continue(); });

    await page.goto(`/v/${VAULT}/a/parachute%3Avault?vault=${VAULT}&record=${made.id}`);
    const note = vaultUi(page).getByRole("article", { name: "Packing" });
    await expect(note).toContainText("Tent.", { timeout: 20_000 });
    await note.getByRole("button", { name: "Edit", exact: true }).click();
    const box = vaultUi(page).getByRole("textbox", { name: "The note's words" });
    await box.press("Control+End");
    await box.pressSequentially(" Stove.");
    // deleted elsewhere (another device, an AI): straight through the hub
    await api(hub(), "DELETE", `notes/${made.id}`);
    release();

    // said plainly, the words kept on screen, and no box to write in
    await expect(note.getByText("This note was deleted elsewhere.")).toBeVisible({ timeout: 15_000 });
    await expect(note.getByLabel("Your words, not kept yet")).toHaveText("Packing\n\nTent. Stove.");
    if (process.env.WALKTHROUGH_DIR) await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/05-deleted-elsewhere.png` });
    await expect(box).toHaveCount(0);
    await expect(note.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
    await expect(note.getByText(/changed offline only once/)).toHaveCount(0);

    // Save as a new note: the words are in the vault again, as a note of their own, and it opens
    await note.getByRole("button", { name: "Save as a new note" }).click();
    await expect.poll(async () => (await under("Notes/")).map((n) => n.content), { timeout: 10_000 }).toEqual(["Packing\n\nTent. Stove."]);
    await expect(vaultUi(page).getByRole("article", { name: "Packing" })).toContainText("Tent. Stove.", { timeout: 15_000 });
    await expect(vaultUi(page).getByText("This note was deleted elsewhere.")).toHaveCount(0);
  });
});
