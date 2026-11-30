// Vault's first screen is the vault's notes (T-476; Aaron, 11-27: "Good simple defaults like an apple notes"): a calm
// list, newest first, each with its first words; a search; a new note in one tap, typed straight in and kept without a
// Save; a note opens to its words, and a tap in them writes. Types, tables, Changes and Sharing are one step away, and
// a record's fields, links and history sit under one line. On a computer the list stays beside the open note.
import { expect, test, type Page } from "./test";
import { api, hubState, record, VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });
const vaultUi = (page: Page) => page.frameLocator("iframe.applet-frame");
const hub = () => hubState();
type Row = { id: string; path: string; content?: string };
const under = async (prefix: string) => (await api(hub(), "GET", `notes?path_prefix=${encodeURIComponent(prefix)}&include_content=true&limit=50`)) as Row[];
async function cleanup() {
  for (const p of ["Garden/", "Notes/", "House/", "Books/"]) for (const n of await under(p)) await api(hub(), "DELETE", `notes/${n.id}`).catch(() => {});
  for (const n of await under("Wifi password")) await api(hub(), "DELETE", `notes/${n.id}`).catch(() => {});
}
async function seed() {
  // oldest first, so the trellis is the newest
  for (const [path, content] of [
    ["Garden/Seed swap", "# Seed swap\n\nMira brings the beans. I bring the squash."],
    ["Garden/Compost log", "Turned the pile on Sunday. It steams."],
    ["Garden/Tomato trellis ideas", "# Tomato trellis ideas\n\nCattle panel arch over the path, or strings from a ridge pole."],
  ]) await api(hub(), "POST", "notes", { path, content });
}
const notes = (page: Page) => vaultUi(page).getByRole("region", { name: "Notes" });
/** Vault, at the test's vault: picked from Your vaults when Vault holds more than one. */
async function openVault(page: Page) {
  await page.goto("/vault");
  await expect(vaultUi(page).getByRole("heading", { level: 1 })).toBeVisible();
  const pick = vaultUi(page).getByRole("region", { name: "Vaults" }).getByRole("button", { name: new RegExp(`^${VAULT}\\b`) });
  if (await pick.isVisible()) await pick.click();
  await expect(vaultUi(page).getByRole("heading", { level: 1, name: VAULT })).toBeVisible();
}

test.describe("Vault's notes", () => {
  test.beforeEach(async () => { await cleanup(); await seed(); });
  test.afterAll(cleanup);

  test("opens on the vault's notes, newest first, each with its first words; search narrows; tables are one step away", async ({ page }) => {
    await openVault(page);
    const garden = notes(page).locator('details.folder[data-folder="Garden"]');
    const rows = garden.getByRole("button");
    await expect(rows.first()).toContainText("Tomato trellis ideas");
    // its first words, without its own title said twice
    await expect(rows.first()).toContainText("Cattle panel arch over the path");
    await expect(rows.first()).not.toContainText("Tomato trellis ideas Tomato trellis ideas");
    await expect(rows.nth(1)).toContainText("Compost log");
    await expect(rows.nth(1)).toContainText("Turned the pile on Sunday");
    // nothing of the tables on the first screen
    await expect(vaultUi(page).getByRole("region", { name: "Types" })).toHaveCount(0);
    await expect(vaultUi(page).getByRole("textbox", { name: "New type" })).toHaveCount(0);

    await vaultUi(page).getByRole("searchbox", { name: `Search ${VAULT}` }).fill("ridge pole");
    await expect(vaultUi(page).getByRole("region", { name: "Found" }).getByRole("button")).toHaveCount(1);
    await expect(vaultUi(page).getByRole("region", { name: "Found" })).toContainText("Tomato trellis ideas");
    await vaultUi(page).getByRole("searchbox", { name: `Search ${VAULT}` }).fill("");

    // one step away: the types and tables, then back to the notes
    await vaultUi(page).getByRole("button", { name: "Types and tables" }).click();
    await expect(vaultUi(page).getByRole("textbox", { name: "New type" })).toBeVisible();
    await vaultUi(page).getByRole("button", { name: `← ${VAULT}` }).click();
    await expect(rows.first()).toContainText("Tomato trellis ideas");
  });

  // T-476 (Aaron approved 11-30): plain (untyped) notes group under their top folder as collapsible sections,
  // with notes outside any folder first; typed records stay ungrouped by folder and keep browsing by type.
  test("groups untyped notes under their top folder as collapsible sections, with loose notes first and typed records unchanged", async ({ page }) => {
    test.setTimeout(60_000);
    await api(hub(), "POST", "notes", { path: "Wifi password", content: "Network: CedarHouse5G\nPassword: cedar-pine-4829" });
    await api(hub(), "POST", "notes", { path: "House/Paint colours", content: "Kitchen walls: Slipper Satin." });
    await api(hub(), "POST", "notes", { path: "House/Upstairs/Bedroom paint", content: "North wall: Pigeon." });
    const hasRecords = (await fetch(`${hub().origin}/vault/${VAULT}/api/records?limit=1`, { headers: { authorization: `Bearer ${hub().token}` } })).status === 200;
    if (hasRecords) {
      await record(hub(), "create", { path: "Books/The Overstory", body: "Interlocking stories about trees.", types: ["book"], fields: { author: "Richard Powers" } });
    }

    await openVault(page);
    const region = notes(page);
    const garden = region.locator('details.folder[data-folder="Garden"]');
    const house = region.locator('details.folder[data-folder="House"]');
    await expect(garden).toBeVisible();
    await expect(house).toBeVisible();
    await expect(house.locator("summary")).toContainText("House");
    await expect(house.locator("summary")).toContainText("2");

    // nested subfolder note sits under its top folder (House)
    await expect(house.getByRole("button", { name: /Paint colours/ })).toBeVisible();
    await expect(house.getByRole("button", { name: /Bedroom paint/ })).toBeVisible();

    // notes outside any folder (Wifi password, Welcome) appear before the first folder section
    const order = await region.evaluate((el) =>
      [...el.querySelectorAll("button.pa-row .pa-row-title, details.folder > summary .folder-name")].map((n) => n.textContent?.trim()),
    );
    expect(order.indexOf("Wifi password")).toBeGreaterThanOrEqual(0);
    expect(order.indexOf("Wifi password")).toBeLessThan(order.indexOf("Garden"));
    expect(order.indexOf("Garden")).toBeLessThan(order.indexOf("House"));

    // typed records are not placed into folder sections
    if (hasRecords) {
      await expect(region.locator('details.folder[data-folder="Books"]')).toHaveCount(0);
      await expect(region.getByRole("button", { name: /The Overstory/ })).toBeVisible();
    }

    // collapsing a folder hides its notes, and re-expanding brings them back
    await house.locator("summary").click();
    await expect(house).not.toHaveAttribute("open", "");
    await expect(house.getByRole("button", { name: /Paint colours/ })).toBeHidden();
    await expect(garden.getByRole("button", { name: /Tomato trellis ideas/ })).toBeVisible();

    // collapsed state holds across opening a note and returning
    await garden.getByRole("button", { name: /Compost log/ }).click();
    await expect(vaultUi(page).getByRole("article", { name: "Compost log" })).toBeVisible();
    await vaultUi(page).getByRole("button", { name: `← ${VAULT}` }).click();
    await expect(house.getByRole("button", { name: /Paint colours/ })).toBeHidden();

    // re-expand House and verify desktop layout (1280) has no horizontal overflow
    await house.locator("summary").click();
    await expect(house.getByRole("button", { name: /Paint colours/ })).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(house.getByRole("button", { name: /Bedroom paint/ })).toBeVisible();
    expect(await vaultUi(page).locator("html").evaluate((h) => h.scrollWidth <= h.clientWidth + 1)).toBe(true);
  });

  test("New note is one tap: type, and it is kept without a Save; its first line names it", async ({ page }) => {
    test.setTimeout(60_000);
    await openVault(page);
    await vaultUi(page).getByRole("button", { name: "New note" }).click();
    const box = vaultUi(page).getByRole("textbox", { name: "The note's words" });
    await expect(box).toBeFocused();
    // nothing is in the vault until there are words
    expect(await under("Notes/")).toHaveLength(0);
    await box.pressSequentially("Bee course notes\n\nSmoke first, then lift the lid.");
    await expect(vaultUi(page).getByText("Saved", { exact: true })).toBeVisible({ timeout: 10_000 });
    // typing on: the same note, never a second one, and the box keeps the caret
    await expect(box).toBeFocused();
    await box.pressSequentially(" Wear the veil.");
    await expect.poll(async () => (await under("Notes/")).map((n) => n.content), { timeout: 10_000 }).toEqual(["Bee course notes\n\nSmoke first, then lift the lid. Wear the veil."]);
    await vaultUi(page).getByRole("button", { name: "Done" }).click();
    // read as written, named by its first line
    await expect(vaultUi(page).getByRole("article", { name: "Bee course notes" })).toContainText("Smoke first, then lift the lid. Wear the veil.");
    await vaultUi(page).getByRole("button", { name: `← ${VAULT}` }).click();
    // a note written here sits outside any folder: first on the list, above the folders (T-476)
    await expect(notes(page).getByRole("button").first()).toContainText("Bee course notes");
    await expect(notes(page).getByRole("button").first()).toContainText("Smoke first");
    await expect(notes(page).locator('details.folder[data-folder="Notes"]')).toHaveCount(0);
  });

  test("a link to another note in a note's words opens that note (the short form Uni writes, and a note's address); it doesn't start writing", async ({ page }) => {
    test.setTimeout(60_000);
    const swap = (await under("Garden/Seed swap"))[0];
    await api(hub(), "POST", "notes", { path: "Garden/From Uni", content: `The swap list is here: ${VAULT}:${swap.id}\n\nBy its address: /surface/parachute/v/${VAULT}/n/${swap.id}` });
    await openVault(page);
    for (const which of [0, 1]) {
      await notes(page).getByRole("button", { name: /From Uni/ }).click();
      const note = vaultUi(page).getByRole("article", { name: "From Uni" });
      await note.getByRole("link").nth(which).click();
      await expect(vaultUi(page).getByRole("article", { name: "Seed swap" })).toContainText("Mira brings the beans", { timeout: 15_000 });
      await expect(vaultUi(page).getByRole("textbox", { name: "The note's words" })).toHaveCount(0);
      // and from there the vault's notes are one step back
      await vaultUi(page).getByRole("button", { name: `← ${VAULT}` }).click();
      await expect(notes(page).getByRole("button", { name: /From Uni/ })).toBeVisible();
    }
  });

  test("a note opens to its words; a tap in them writes, kept as you go; fields, links and history are under one line", async ({ page }) => {
    test.setTimeout(60_000);
    await openVault(page);
    await notes(page).getByRole("button", { name: /Compost log/ }).click();
    const note = vaultUi(page).getByRole("article", { name: "Compost log" });
    await expect(note).toContainText("Turned the pile on Sunday. It steams.");
    // a plain note: its fields and history are there, closed
    const more = note.locator("details", { hasText: "Fields, links, history, sharing" });
    await expect(more).toBeVisible();
    await expect(note.getByRole("textbox", { name: "Add a field" })).toBeHidden();
    await note.getByText("Turned the pile on Sunday").click();
    const box = note.getByRole("textbox", { name: "The note's words" });
    await expect(box).toBeFocused();
    await box.press("Control+End");
    await box.pressSequentially(" Added leaves.");
    await expect.poll(async () => (await under("Garden/Compost log"))[0]?.content, { timeout: 10_000 }).toBe("Turned the pile on Sunday. It steams. Added leaves.");
    await note.getByRole("button", { name: "Done" }).click();
    await expect(note).toContainText("It steams. Added leaves.");
    await more.locator("summary").click();
    await expect(note.getByRole("textbox", { name: "Add a field" })).toBeVisible();
    await expect(note.getByRole("region", { name: "Versions" })).toBeVisible();
  });

  // T-476 polish (Aaron, 11-29: "one more stylistic pass"): the note reads like a page, and writing in it moves nothing
  test("a note reads like a page: its first line is its title, a ## is bigger than the words under it, and the editor has the reader's type", async ({ page }) => {
    await api(hub(), "POST", "notes", { path: "Garden/Beds for spring", content: "Beds for spring\n\n## South bed\n\nTomatoes on the trellis, basil under them." });
    await openVault(page);
    await notes(page).getByRole("button", { name: /Beds for spring/ }).click();
    const note = vaultUi(page).locator(".paper .pa-note");
    const px = (sel: string) => note.locator(sel).first().evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
    const words = await px("p:nth-of-type(2)");
    expect(await px("p:first-child")).toBeGreaterThan(words * 1.5);
    expect(await note.locator("p:first-child").evaluate((e) => getComputedStyle(e).fontFamily)).toMatch(/^"?Fraunces"?,/);
    expect(await px("h2")).toBeGreaterThan(words * 1.1);
    const read = await note.locator("p:nth-of-type(2)").evaluate((e) => { const c = getComputedStyle(e); return [c.fontSize, c.lineHeight, c.fontFamily]; });
    await note.locator("p:nth-of-type(2)").click();
    const box = vaultUi(page).getByRole("textbox", { name: "The note's words" });
    await expect(box).toBeVisible();
    expect(await box.evaluate((e) => { const c = getComputedStyle(e); return [c.fontSize, c.lineHeight, c.fontFamily]; })).toEqual(read);
    // a quick note with no blank line is one paragraph: none of it is drawn as a title
    await api(hub(), "POST", "notes", { path: "Garden/Call the plumber", content: "Call the plumber\nMonday 9am, ask about the boiler" });
    await vaultUi(page).getByRole("button", { name: "Done" }).click();
    await vaultUi(page).getByRole("button", { name: `← ${VAULT}` }).click();
    await notes(page).getByRole("button", { name: /Call the plumber/ }).click();
    await expect(note).toContainText("Monday 9am");
    expect(await px("p:first-child")).toBe(words);
    // the bar: the app's own places are drawn marks, and a place you are not in is no box (places.spec.ts has the tab you are in)
    await expect(page.locator(".home-bar-settings .home-bar-glyph svg")).toHaveCount(1);
    expect(await page.locator(".home-bar-settings").evaluate((e) => getComputedStyle(e).borderBottomColor)).toBe("rgba(0, 0, 0, 0)");
  });

  test("on a computer the notes stay beside the open note; on a phone the note takes their place", async ({ page }) => {
    await openVault(page);
    await notes(page).getByRole("button", { name: /Seed swap/ }).click();
    await expect(vaultUi(page).getByRole("article", { name: "Seed swap" })).toBeVisible();
    await expect(notes(page)).toHaveCount(0);
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(vaultUi(page).getByRole("article", { name: "Seed swap" })).toBeVisible();
    await expect(notes(page).getByRole("button", { name: /Seed swap/ })).toHaveAttribute("aria-current", "true");
    // another note, without leaving the list
    await notes(page).getByRole("button", { name: /Compost log/ }).click();
    await expect(vaultUi(page).getByRole("article", { name: "Compost log" })).toBeVisible();
    await expect(notes(page).getByRole("button", { name: /Tomato trellis ideas/ })).toBeVisible();
  });

  // What a review of this screen found by walking it (T-476): each of these lost words or left the wrong thing open.
  test("on a computer, New note left with no words leaves nothing: no note made, and the note beside the list untouched", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openVault(page);
    // the list's first note is open beside it: the vault's Welcome, a plain note outside any folder, above the folders
    // (T-476), though the trellis was changed since
    await expect(notes(page).getByRole("button").first()).toContainText("Welcome");
    const newest = vaultUi(page).getByRole("article", { name: "Welcome" });
    await expect(newest).toContainText("A plain note. It opens in the vault view.");
    await expect(notes(page).getByRole("button").first()).toHaveAttribute("aria-current", "true");
    await vaultUi(page).getByRole("button", { name: "New note" }).click();
    await expect(vaultUi(page).getByRole("textbox", { name: "The note's words" })).toBeFocused();
    await vaultUi(page).getByRole("button", { name: "Done" }).click();
    // back to the note that was open, read, not an empty box in its name
    await expect(newest).toContainText("A plain note. It opens in the vault view.");
    await expect(vaultUi(page).getByRole("textbox", { name: "The note's words" })).toHaveCount(0);
    // and leaving it for another writes nothing anywhere
    await notes(page).getByRole("button", { name: /Compost log/ }).click();
    await expect(vaultUi(page).getByRole("article", { name: "Compost log" })).toBeVisible();
    expect(await under("Notes/")).toHaveLength(0);
    expect((await under("Garden/Tomato trellis ideas"))[0]?.content).toBe("# Tomato trellis ideas\n\nCattle panel arch over the path, or strings from a ridge pole.");
  });

  test("Done at once after typing waits for the words to be kept, then closes; one note, whole", async ({ page }) => {
    await openVault(page);
    await vaultUi(page).getByRole("button", { name: "New note" }).click();
    const box = vaultUi(page).getByRole("textbox", { name: "The note's words" });
    await box.pressSequentially("Frost dates\n\nFirst frost came on the 26th.");
    await vaultUi(page).getByRole("button", { name: "Done" }).click();
    await expect(vaultUi(page).getByRole("article", { name: "Frost dates" })).toContainText("First frost came on the 26th.");
    await expect(box).toHaveCount(0);
    expect((await under("Notes/")).map((n) => n.content)).toEqual(["Frost dates\n\nFirst frost came on the 26th."]);
    // and in a note already there: type, Done at once
    await vaultUi(page).getByRole("button", { name: `← ${VAULT}` }).click();
    await notes(page).getByRole("button", { name: /Compost log/ }).click();
    const note = vaultUi(page).getByRole("article", { name: "Compost log" });
    await note.getByRole("button", { name: "Edit words" }).click();
    const words = note.getByRole("textbox", { name: "The note's words" });
    // a slow hub: the save is still on its way when Done is tapped (one tap must be enough)
    await page.route(/\/vault\/[^/]+\/api\/(?:records|notes)\//, async (route) => { if (route.request().method() === "PATCH") await new Promise((r) => setTimeout(r, 1500)); await route.continue(); });
    await words.press("Control+End");
    await words.pressSequentially(" Needs water.");
    await page.waitForRequest((r) => r.method() === "PATCH" && /\/api\/(?:records|notes)\//.test(r.url()), { timeout: 10_000 });
    await note.getByRole("button", { name: "Done" }).click();
    await expect(words).toHaveCount(0);
    await page.unroute(/\/vault\/[^/]+\/api\/(?:records|notes)\//);
    await expect(note).toContainText("It steams. Needs water.");
    expect((await under("Garden/Compost log"))[0]?.content).toBe("Turned the pile on Sunday. It steams. Needs water.");
  });

  test("Back at once after typing a new note keeps it, and stays on the list", async ({ page }) => {
    await openVault(page);
    await vaultUi(page).getByRole("button", { name: "New note" }).click();
    await vaultUi(page).getByRole("textbox", { name: "The note's words" }).pressSequentially("Hose\n\nFix the leak by the tap.");
    await vaultUi(page).getByRole("button", { name: `← ${VAULT}` }).click();
    await expect.poll(async () => (await under("Notes/")).map((n) => n.content), { timeout: 10_000 }).toEqual(["Hose\n\nFix the leak by the tap."]);
    // it shows on the list as it lands, and the list is still what shows
    await expect(notes(page).getByRole("button").first()).toContainText("Hose", { timeout: 10_000 });
    await expect(vaultUi(page).getByRole("article")).toHaveCount(0);
  });

  test("a search stays with what it found, across a note opened from it and back", async ({ page }) => {
    await openVault(page);
    const search = vaultUi(page).getByRole("searchbox", { name: `Search ${VAULT}` });
    await search.fill("ridge pole");
    await vaultUi(page).getByRole("region", { name: "Found" }).getByRole("button", { name: /Tomato trellis ideas/ }).click();
    await expect(vaultUi(page).getByRole("article", { name: "Tomato trellis ideas" })).toBeVisible();
    await vaultUi(page).getByRole("button", { name: `← ${VAULT}` }).click();
    await expect(search).toHaveValue("ridge pole");
    await expect(vaultUi(page).getByRole("region", { name: "Found" }).getByRole("button")).toHaveCount(1);
    await search.fill("");
    await expect(notes(page).getByRole("button", { name: /Compost log/ })).toBeVisible();
  });

  test("words changed somewhere else while you wrote are never written over, and never lost: leaving keeps yours as a new note", async ({ page }) => {
    test.setTimeout(60_000);
    await openVault(page);
    await notes(page).getByRole("button", { name: /Compost log/ }).click();
    const note = vaultUi(page).getByRole("article", { name: "Compost log" });
    await note.getByRole("button", { name: "Edit words" }).click();
    const compost = (await under("Garden/Compost log"))[0];
    await api(hub(), "PATCH", `notes/${compost.id}`, { content: "An AI rewrote this meanwhile.", force: true });
    const words = note.getByRole("textbox", { name: "The note's words" });
    await words.press("Control+End");
    await words.pressSequentially(" Mine, from the phone.");
    await expect(note.getByText("It changed somewhere else while you wrote. Your words are still here.")).toBeVisible({ timeout: 10_000 });
    // Done doesn't write over the other change
    await note.getByRole("button", { name: "Done" }).click();
    expect((await under("Garden/Compost log"))[0]?.content).toBe("An AI rewrote this meanwhile.");
    // leaving with neither chosen: the other change stands, and mine are a note of their own
    await vaultUi(page).getByRole("button", { name: `← ${VAULT}` }).click();
    await expect.poll(async () => (await under("Notes/")).map((n) => n.content), { timeout: 10_000 }).toEqual(["Turned the pile on Sunday. It steams. Mine, from the phone."]);
    expect((await under("Garden/Compost log"))[0]?.content).toBe("An AI rewrote this meanwhile.");
  });
});
