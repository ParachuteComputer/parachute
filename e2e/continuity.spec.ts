// Capture → Vault, and reading across notes (T-593 Wave 2), on the real hub in the web build, on a phone. A capture just
// saved is one tap from its note (Open under the box, or its row), shows at the top of Vault's notes under Today, and
// says its first line once. A [[wikilink]] followed and Back comes back to the note it was followed from, where it was
// read; a wikilink to no note looks it and says so; Move or rename gives a note a new name. Read back from the hub.
import { expect, test, type Page } from "./test";
import { api, hubState, VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });
const WALK = process.env.WALKTHROUGH_DIR;
const shot = async (page: Page, name: string) => { if (!WALK) return; await page.waitForTimeout(600); await page.screenshot({ path: `${WALK}/${name}.png` }); };
type Row = { id: string; path: string; content?: string };
const hub = () => hubState();
const capture = (page: Page) => page.frameLocator('iframe.applet-frame[title="Capture"]:visible');
const vault = (page: Page) => page.frameLocator('iframe.applet-frame[title="Vault"]:visible');
const back = (page: Page) => page.locator("header.bar .bar-back:visible");
const under = async (prefix: string) => (await api(hub(), "GET", `notes?path_prefix=${encodeURIComponent(prefix)}&include_content=true&limit=100`)) as Row[];

let stamp = "";
const made = new Set<string>();
test.beforeEach(() => { stamp = Date.now().toString(36); });
test.afterEach(async () => {
  for (const p of ["Inbox/", "Wave/"]) for (const r of await under(p)) if (r.path.includes(stamp) || (r.content ?? "").includes(stamp) || made.has(r.id)) await api(hub(), "DELETE", `notes/${r.id}`).catch(() => {});
  made.clear();
});

async function openCapture(page: Page) {
  await page.goto(`/v/${VAULT}/a/parachute%3Acapture`);
  await expect(capture(page).getByRole("textbox", { name: "Write it down" })).toBeVisible({ timeout: 30_000 });
}

test("a capture: Open goes straight to it in Vault, its first line said once; it leads Vault's notes, said to be in Inbox", async ({ page }) => {
  test.setTimeout(90_000);
  await openCapture(page);
  // (named by its first ten words)
  const words = `Call ${stamp} about the flashing on the north side today before the rain comes`;
  await capture(page).getByRole("textbox", { name: "Write it down" }).fill(words);
  await capture(page).getByRole("button", { name: "Save" }).click();
  const said = capture(page).getByRole("status").filter({ hasText: "Saved to Inbox." });
  await expect(said).toBeVisible();
  await shot(page, "01-saved-open");
  await said.getByRole("button", { name: "Open" }).click();
  // in Vault, the note itself: its words once, no heading over them saying the same
  const name = `Call ${stamp} about the flashing on the north side today`;
  const note = vault(page).getByRole("article", { name });
  await expect(note).toBeVisible({ timeout: 30_000 });
  await expect(note.getByText(/before the rain comes/)).toBeVisible();
  await expect(note.locator("h2.pa-title")).toHaveCount(0);
  await shot(page, "02-capture-in-vault");
  // Vault's notes (Back from here goes back to Capture, where it was opened from): the capture at the top, under
  // Today, in Inbox (no folder to open)
  await page.goto("/vault");
  // (it opens where it was left: on that note, with Back to the notes)
  await expect(vault(page).locator("article, h1").first()).toBeVisible({ timeout: 30_000 });
  if (await vault(page).getByRole("article").count()) await back(page).click();
  const pick = vault(page).getByRole("region", { name: "Yours" }).getByRole("button", { name: /^kitchen\b/ });
  if (await pick.isVisible()) await pick.click();
  const today = vault(page).getByRole("region", { name: "Notes" }).getByRole("region", { name: "Today" });
  await expect(today.locator(".pa-row").first()).toContainText(name, { timeout: 20_000 });
  await expect(today.locator(".pa-row").first().locator(".pa-row-meta")).toHaveText(/^Inbox · /);
  await expect(vault(page).locator('details.folder[data-folder="Inbox"]')).toHaveCount(0);
  await shot(page, "03-vault-today");
});

test("a capture's row opens it in one tap; its mode button, beside it, moves it or gives it a type; More shows past twelve", async ({ page }) => {
  for (let i = 1; i <= 13; i++) { const r = await api(hub(), "POST", "notes", { path: `Inbox/Row ${i} ${stamp}`, content: `Row ${i} ${stamp}\nsecond line ${i}` }) as Row; made.add(r.id); }
  await openCapture(page);
  const list = capture(page).getByRole("region", { name: "Captured" });
  await expect(list.getByRole("listitem")).toHaveCount(12, { timeout: 20_000 });
  // a multi-line capture's second line, quietly, under its name
  await expect(list.getByRole("button", { name: new RegExp(`^Row 13 ${stamp}`) })).toContainText("second line 13");
  await list.getByRole("button", { name: "More" }).click();
  await expect(list.getByRole("listitem")).toHaveCount(13);
  await list.getByRole("button", { name: `Move Row 13 ${stamp} to mode` }).click();
  await expect(capture(page).getByRole("dialog", { name: `Row 13 ${stamp}` }).getByRole("button", { name: "Move to…" })).toBeVisible();
  await shot(page, "04-sort");
  await page.keyboard.press("Escape");
  await expect(capture(page).getByRole("dialog")).toHaveCount(0);
  await list.getByRole("button", { name: new RegExp(`^Row 12 ${stamp}`) }).click();
  await expect(vault(page).getByRole("article", { name: `Row 12 ${stamp}` })).toBeVisible({ timeout: 30_000 });
});

test("a wikilink followed: Back comes back to the note it was followed from, where it was read; a link to no note says so; Move or rename", async ({ page }) => {
  const seeds = await api(hub(), "POST", "notes", { path: `Wave/Seed list ${stamp}`, content: "Beans, peas and squash." }) as Row;
  const paras = Array.from({ length: 24 }, (_, i) => `Paragraph ${i + 1}: the beds are dug in spring, and the paths are mulched before the rain.`).join("\n\n");
  const plan = await api(hub(), "POST", "notes", { path: `Wave/Garden plan ${stamp}`, content: `${paras}\n\nSee [[Seed list ${stamp}]] and [[Nowhere ${stamp}]].\n\nThe end.` }) as Row;
  made.add(seeds.id); made.add(plan.id);
  await page.goto("/vault");
  const ui = vault(page);
  await expect(ui.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 30_000 });
  const pick = ui.getByRole("region", { name: "Yours" }).getByRole("button", { name: /^kitchen\b/ });
  if (await pick.isVisible()) await pick.click();
  await ui.getByRole("searchbox").first().fill(`Garden plan ${stamp}`);
  await ui.getByRole("region", { name: "Found" }).getByRole("button", { name: new RegExp(`Garden plan ${stamp}`) }).first().click();
  const a = ui.getByRole("article", { name: `Garden plan ${stamp}` });
  const link = a.locator("a.wikilink", { hasText: `Seed list ${stamp}` });
  await expect(link).toBeVisible({ timeout: 20_000 });
  // the one to no note: drawn as not there yet, and a tap says so
  const missing = a.locator("a.wikilink", { hasText: `Nowhere ${stamp}` });
  await expect(missing).toHaveClass(/wikilink-unresolved/);
  await expect(link).toHaveClass(/wikilink-resolved/);
  await missing.click();
  await expect(ui.getByText(`No note named “Nowhere ${stamp}” yet.`)).toBeVisible();
  await shot(page, "05-unresolved");
  // read down to the link, follow it, and Back: the same note, at the same place
  await link.scrollIntoViewIfNeeded();
  const read = await a.evaluate((art) => { let sc: HTMLElement = document.scrollingElement as HTMLElement; for (let x = art.parentElement; x && x !== document.body; x = x.parentElement) { const o = getComputedStyle(x).overflowY; if (o === "auto" || o === "scroll") { sc = x; break; } } return sc.scrollTop; });
  expect(read).toBeGreaterThan(200);
  await link.click();
  await expect(ui.getByRole("article", { name: `Seed list ${stamp}` })).toBeVisible();
  await expect(back(page)).toHaveAccessibleName(`Back to Garden plan ${stamp}`);
  await back(page).click();
  await expect(a).toBeVisible();
  await expect.poll(() => a.evaluate((art) => { let sc: HTMLElement = document.scrollingElement as HTMLElement; for (let x = art.parentElement; x && x !== document.body; x = x.parentElement) { const o = getComputedStyle(x).overflowY; if (o === "auto" || o === "scroll") { sc = x; break; } } return sc.scrollTop; }), { timeout: 5000 })
    .toBeGreaterThan(read - 40);
  // Back again: the notes
  await back(page).click();
  await expect(ui.getByRole("article")).toHaveCount(0);

  // Move or rename: a new name, the same note
  await ui.getByRole("searchbox").first().fill(`Seed list ${stamp}`);
  await ui.getByRole("region", { name: "Found" }).getByRole("button", { name: new RegExp(`Seed list ${stamp}`) }).first().click();
  const b = ui.getByRole("article", { name: `Seed list ${stamp}` });
  await b.getByRole("button", { name: "Move or rename" }).click();
  const move = b.getByRole("region", { name: "Move this note" });
  await move.getByLabel("Name").fill(`Seeds for 2027 ${stamp}`);
  await shot(page, "06-rename");
  await move.getByRole("button", { name: "Move it" }).click();
  await expect.poll(async () => (await under("Wave/")).find((r) => r.id === seeds.id)?.path, { timeout: 15_000 }).toBe(`Wave/Seeds for 2027 ${stamp}`);
});
