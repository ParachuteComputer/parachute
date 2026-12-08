// Structured records in Vault (T-625): a .csv reads as a table (sortable, with its source a tap away), a .yaml and a
// .json as their keys and values, a broken one as its source under a plain notice; writing one is saved only when it
// parses. Against the real hub (e2e/hub.ts): the records are made there with their extension, as Core keeps them.
import { expect, test, type Page } from "./test";
import { api, hubState, VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });

// WALKTHROUGH_DIR: where its screenshots go (walkthrough/t625-structured), when set
const WALK = process.env.WALKTHROUGH_DIR;
const shot = async (page: Page, name: string) => { if (!WALK) return; await page.waitForTimeout(600); await page.screenshot({ path: `${WALK}/${name}.png` }); };
const vaultUi = (page: Page) => page.frameLocator('iframe.applet-frame[title="Vault"]:visible');
const made: string[] = [];
async function make(path: string, extension: string, content: string): Promise<string> {
  const r = await api(hubState(), "POST", "notes", { path, extension, content }) as { id: string };
  made.push(r.id);
  return r.id;
}
async function openIn(page: Page, id: string, title: string) {
  await page.goto(`/v/${VAULT}/a/parachute%3Avault?vault=${VAULT}&record=${id}`);
  const article = vaultUi(page).getByRole("article", { name: title });
  await expect(article).toBeVisible({ timeout: 20_000 });
  return article;
}

test.afterAll(async () => { for (const id of made) await api(hubState(), "DELETE", `notes/${encodeURIComponent(id)}`).catch(() => {}); });

test("a .csv is a table, a .yaml and .json their keys; a broken one shows its source; an edit saves only when it parses", async ({ page }) => {
  test.setTimeout(120_000);
  // (a quote inside an unquoted cell is itself, a blank line no row: as a spreadsheet's export has them)
  const csv = await make("Structured/Expenses", "csv", 'Item,Cost\n"Twine, ""natural""",4.75\n12" cedar stakes,28\n\nCompost,19\n');
  const yaml = await make("Structured/Greenhouse", "yaml", "name: Greenhouse\nzones:\n  - Seed bench\n  - Cold frame\n");
  const json = await make("Structured/Inventory", "json", '{"vault":"garden","count":3}');
  const broken = await make("Structured/Broken", "json", '{"vault": "garden",}');
  // the hub says a record's extension where the app reads a note (NoteEdit's getNote: /api/notes?id=…): its format
  // comes from that alone, never from its path
  expect((await api(hubState(), "GET", `notes?id=${encodeURIComponent(json)}&include_content=true`) as { extension?: string }).extension).toBe("json");

  // the list: each says what it is, quietly
  await page.goto(`/v/${VAULT}/a/parachute%3Avault?vault=${VAULT}`);
  const row = vaultUi(page).locator(".pa-row", { hasText: "Expenses" }).first();
  // (a hub that groups by folder lists them in Structured, folded until it opens; an older one in one list)
  const folder = vaultUi(page).locator('details.folder[data-folder="Structured"]');
  await expect(row.or(folder).first()).toBeVisible({ timeout: 20_000 });
  if (await folder.count()) {
    if ((await folder.getAttribute("open")) === null) await folder.locator("> summary").click();
    await expect(folder).toHaveAttribute("open", "");
  }
  await expect(row.locator(".fmt-badge")).toHaveText("CSV", { timeout: 20_000 });
  await expect(vaultUi(page).locator(".pa-row", { hasText: "Greenhouse" }).first().locator(".fmt-badge")).toHaveText("YAML");
  await shot(page, "01-list-badges");

  // the table: its rows and columns, a quoted cell whole, numbers sorted as numbers
  let a = await openIn(page, csv, "Expenses");
  await expect(a.locator(".fmt-badge")).toHaveText("CSV");
  await expect(a).toContainText("3 rows · 2 columns");
  await expect(a.getByRole("cell", { name: 'Twine, "natural"' })).toBeVisible();
  await expect(a.getByRole("cell", { name: '12" cedar stakes' })).toBeVisible();
  await a.getByRole("button", { name: "Sort by Cost" }).click();
  await expect(a.locator("tbody tr td:last-child")).toHaveText(["4.75", "19", "28"]);
  await shot(page, "02-csv-table");
  await a.getByRole("button", { name: "Sort by Cost" }).click();
  await expect(a.locator("tbody tr td:last-child")).toHaveText(["28", "19", "4.75"]);
  await a.getByRole("button", { name: "Source" }).click();
  await expect(a.locator("pre.struct-src")).toContainText('"Twine, ""natural""",4.75');
  await shot(page, "03-csv-source");

  // YAML and JSON: keys and values
  a = await openIn(page, yaml, "Greenhouse");
  await expect(a.locator(".fmt-badge")).toHaveText("YAML");
  await expect(a.locator(".struct-tree")).toContainText("Seed bench");
  await expect(a).toContainText("2 keys");
  await shot(page, "04-yaml");
  a = await openIn(page, json, "Inventory");
  await expect(a.locator(".fmt-badge")).toHaveText("JSON");
  await expect(a.locator(".struct-tree")).toContainText("garden");

  // broken JSON: a plain notice, and its words as they are
  a = await openIn(page, broken, "Broken");
  await expect(a.locator(".warn")).toContainText("Could not parse JSON");
  await expect(a.locator("pre.struct-src")).toHaveText('{"vault": "garden",}');
  await shot(page, "05-json-broken");

  // writing JSON: a broken edit isn't saved (the words stay); Format tidies; a valid edit is saved to the hub
  a = await openIn(page, json, "Inventory");
  await a.getByRole("button", { name: "Edit" }).click();
  const box = a.getByRole("textbox", { name: "The note's words" });
  await box.fill('{"vault":"garden","count":4,}');
  await a.getByRole("button", { name: "Save" }).click();
  await expect(a.locator(".warn")).toContainText("Invalid JSON");
  await expect(box).toHaveValue('{"vault":"garden","count":4,}');
  await shot(page, "06-json-save-refused");
  expect((await api(hubState(), "GET", `notes?id=${encodeURIComponent(json)}`) as { content: string }).content).toBe('{"vault":"garden","count":3}');
  await box.fill('{"vault":"garden","count":4}');
  await a.getByRole("button", { name: "Format" }).click();
  await expect(box).toHaveValue('{\n  "vault": "garden",\n  "count": 4\n}');
  await a.getByRole("button", { name: "Save" }).click();
  await expect.poll(async () => (await api(hubState(), "GET", `notes?id=${encodeURIComponent(json)}`) as { content: string }).content).toBe('{\n  "vault": "garden",\n  "count": 4\n}');
});
