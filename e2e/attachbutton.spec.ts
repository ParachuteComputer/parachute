// Attach out of the box (T-601 / T-679), against a real hub: Capture, Vault's note and the editor each have an Attach
// button (the shell's own picker); what is picked lands on the note as an attachment, and its upload record never shows
// in Vault's Fields. Settings → Storage keeps a folder offline right where kept folders are explained.
import { expect, test, type Page } from "./test";
import { api, hubState, VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json", viewport: { width: 390, height: 844 } });
// walkthrough shots (WALKTHROUGH.md), only when WALKTHROUGH_DIR is set
const WALK = process.env.WALKTHROUGH_DIR;
const shot = async (page: Page, name: string) => { if (WALK) { await page.waitForTimeout(400); await page.screenshot({ path: `${WALK}/${name}.png` }); } };
const frame = (page: Page) => page.frameLocator("iframe.applet-frame:visible");
type Row = { id: string; path: string; content?: string; metadata?: Record<string, unknown> };
const notesUnder = async (prefix: string) => (await api(hubState(), "GET", `notes?path_prefix=${encodeURIComponent(prefix)}&include_content=true&include_metadata=true&limit=100`)) as Row[];
const attachmentsOf = async (id: string) => (await api(hubState(), "GET", `notes/${id}/attachments`)) as { path: string }[];
// a 1×1 PNG
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const pngNamed = (name: string) => ({ name, mimeType: "image/png", buffer: PNG });
const pickIn = async (page: Page, name: string) => {
  await expect(page.getByRole("dialog", { name: /asks for (a file|files)/ })).toBeVisible({ timeout: 15_000 });
  await page.locator("input[data-shell-pick]").setInputFiles(pngNamed(name));
};

test("Attach on Capture, on Vault's note and in the editor; Storage keeps a folder offline", async ({ page }) => {
  test.setTimeout(180_000);
  const stamp = Date.now().toString(36);
  const made: string[] = [];
  try {
    // 1. Capture: words and a picture, one Save
    await page.goto(`/v/${VAULT}/a/parachute%3Acapture`);
    const cap = frame(page);
    await expect(cap.getByRole("textbox", { name: "Write it down" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("button", { name: "Allow" })).toHaveCount(0);
    await cap.getByRole("textbox", { name: "Write it down" }).fill(`Seed tray ${stamp}`);
    await cap.getByRole("button", { name: "Attach photo or file" }).click();
    await pickIn(page, `tray-${stamp}.png`);
    await expect(cap.getByRole("list", { name: "Pending attachments" })).toContainText(`tray-${stamp}.png`);
    await shot(page, "t601-01-capture-attach");
    await cap.getByRole("button", { name: "Save" }).click();
    await expect(cap.getByText(/with 1 attachment/)).toBeVisible({ timeout: 30_000 });
    const note = (await notesUnder("Inbox/")).find((n) => n.content?.includes(`Seed tray ${stamp}`));
    expect(note, "the capture reached the hub").toBeTruthy();
    made.push(note!.id);
    await expect.poll(async () => (await attachmentsOf(note!.id)).length, { timeout: 20_000 }).toBe(1);

    // 2. Vault's note: Attach beside Edit; the upload record isn't a field
    await page.goto("/vault");
    const ui = frame(page);
    await expect(ui.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 30_000 });
    const pick = ui.getByRole("region", { name: "Yours" }).getByRole("button", { name: /^kitchen\b/ });
    if (await pick.isVisible()) await pick.click();
    await ui.getByRole("searchbox").first().fill(`Seed tray ${stamp}`);
    await ui.getByRole("region", { name: "Found" }).getByRole("button", { name: /Seed tray/ }).first().click();
    const art = ui.getByRole("article").first();
    await expect(art.getByRole("button", { name: "Attach photo or file" })).toBeVisible({ timeout: 20_000 });
    await art.getByRole("button", { name: "Attach photo or file" }).click();
    await pickIn(page, `bed-${stamp}.png`);
    await expect(ui.getByText("Attached.")).toBeVisible({ timeout: 30_000 });
    await expect.poll(async () => (await attachmentsOf(note!.id)).length, { timeout: 20_000 }).toBe(2);
    const after = (await notesUnder("Inbox/")).find((n) => n.id === note!.id)!;
    expect(after.metadata?.upload, "Vault's attach went up through the upload path").toBeTruthy();
    await expect(art.getByText(/"parts"/)).toHaveCount(0);
    await expect(art.getByRole("rowheader", { name: /^upload/i })).toHaveCount(0);
    await shot(page, "t601-02-vault-attach");

    // 3. The editor: Attach on an existing note
    await page.goto(`/v/${VAULT}/n/${note!.id}/edit`);
    await expect(page.getByLabel("The note's words")).toBeVisible({ timeout: 20_000 });
    await page.getByLabel("Choose photo or file to attach").setInputFiles(pngNamed(`row-${stamp}.png`));
    await expect(page.getByText("Attached.")).toBeVisible({ timeout: 30_000 });
    // (core 0.9 keeps no name given on the plain attach route: a file is listed by its stored name there)
    await expect(page.getByRole("list", { name: "Attachments" }).getByRole("listitem")).toHaveCount(3, { timeout: 15_000 });
    await expect.poll(async () => (await attachmentsOf(note!.id)).length, { timeout: 20_000 }).toBe(3);
    await shot(page, "t601-03-editor-attach");
    // its words still save after the attach (the attach moved updated_at, not the words)
    await page.getByLabel("The note's words").fill(`Seed tray ${stamp}, watered`);
    await page.getByRole("button", { name: "Save" }).click();
    await expect.poll(async () => (await notesUnder("Inbox/")).find((n) => n.id === note!.id)?.content, { timeout: 20_000 }).toContain("watered");

    // 4. Settings → Storage: keep Inbox/ offline from where kept folders are explained
    await page.goto("/settings/storage");
    const keep = page.getByRole("checkbox", { name: new RegExp(`^Keep Inbox/ offline in ${VAULT}$`) });
    await expect(keep).toBeVisible({ timeout: 20_000 });
    await keep.check();
    await expect(page.getByText(/^Inbox\/ · \d+ items? · /)).toBeVisible({ timeout: 30_000 });
    await expect(keep).toBeChecked();
    await shot(page, "t601-04-storage-keep");
    await keep.uncheck();
    await expect(page.getByText(/^Inbox\/ · \d+ items? · /)).toHaveCount(0, { timeout: 15_000 });
  } finally {
    for (const id of made) await api(hubState(), "DELETE", `notes/${id}`).catch(() => {});
  }
});
