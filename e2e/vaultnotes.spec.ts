// Vault's first screen is the vault's notes (T-476; Aaron, 11-27: "Good simple defaults like an apple notes"): a calm
// list, newest first, each with its first words; a search; a new note in one tap, typed straight in and kept without a
// Save; a note opens to its words, and Edit at its head writes. Types, tables, Changes and Sharing are one step away, and
// a record's fields, links and history sit under one line. On a computer the list stays beside the open note.
import { expect, test, type Page } from "./test";
import { api, hubState, record, VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });
const vaultUi = (page: Page) => page.frameLocator("iframe.applet-frame:visible");
const hub = () => hubState();
type Row = { id: string; path: string; content?: string };
const under = async (prefix: string) => (await api(hub(), "GET", `notes?path_prefix=${encodeURIComponent(prefix)}&include_content=true&limit=50`)) as Row[];
async function cleanup() {
  for (const p of ["Garden/", "Notes/", "House/", "Books/", "Archive/", "Loose "]) for (const n of await under(p)) await api(hub(), "DELETE", `notes/${n.id}`).catch(() => {});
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
/** Back to the vault's notes: the app bar's one Back, which names where it goes (T-476: Vault's screens are steps, with
 *  no "← kitchen" of their own). */
async function backToList(page: Page) {
  const back = page.locator("header.bar .bar-back:visible");
  await expect(back).toHaveAccessibleName(`Back to ${VAULT}`);
  await back.click();
}
const notes = (page: Page) => vaultUi(page).getByRole("region", { name: "Notes" });
/** Can this hub group by folder (core's `aggregate[group_by]=folder`)? An older one keeps the notes as one list. */
let grouped: boolean | null = null;
const hasFolders = async () => (grouped ??= (await fetch(`${hub().origin}/vault/${VAULT}/api/notes?aggregate%5Bgroup_by%5D=folder&aggregate%5Bop%5D=count`, { headers: { authorization: `Bearer ${hub().token}` } })).ok);
/** A folder's section, opened if it is folded (folders start folded: a folder's notes are read when it opens); on a hub
 *  that can't group by folder, the one list its notes are in. */
async function folderOf(page: Page, name: string) {
  if (!(await hasFolders())) return notes(page);
  const d = notes(page).locator(`details.folder[data-folder="${name}"]`);
  await expect(d).toBeVisible();
  if (!(await d.evaluate((e: HTMLDetailsElement) => e.open))) await d.locator(":scope > summary").click();
  await expect(d).toHaveAttribute("open", "");
  return d;
}
const garden = (page: Page) => folderOf(page, "Garden");
/** Vault, at the test's vault: picked from its list when Vault holds more than one. */
async function openVault(page: Page) {
  await page.goto("/vault");
  await expect(vaultUi(page).getByRole("heading", { level: 1 })).toBeVisible();
  const pick = vaultUi(page).getByRole("region", { name: "Yours" }).getByRole("button", { name: new RegExp(`^${VAULT}\\b`) });
  if (await pick.isVisible()) await pick.click();
  await expect(vaultUi(page).getByRole("heading", { level: 1, name: VAULT })).toBeVisible();
}

test.describe("Vault's notes", () => {
  test.beforeEach(async () => { await cleanup(); await seed(); });
  test.afterAll(cleanup);

  test("opens on the vault's notes, newest first, each with its first words; search narrows; tables are one step away", async ({ page }) => {
    await openVault(page);
    const rows = (await garden(page)).getByRole("button");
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
    await backToList(page);
    await expect(rows.first()).toContainText("Tomato trellis ideas");
  });

  // T-476 (Aaron approved 11-30): plain (untyped) notes sit under their top folder, as sections that fold. The folders
  // are the vault's own list (a core that can group by folder: older ones keep the notes as one list), so a folder is
  // never missing because its notes are old, and each folder's notes are read when it opens.
  test("every folder is listed, also one whose notes are older than the list's first pages; each reads its own notes when opened", async ({ page }) => {
    test.setTimeout(120_000);
    test.skip(!(await hasFolders()) && process.env.E2E_CORE_NEXT !== "1", "a hub that can't group by folder (core before T-476's folder aggregate): the notes stay one list");
    // the oldest notes are written first: a folder whose notes are all older than 55 notes outside any folder
    await api(hub(), "POST", "notes", { path: "Archive/Tax 2019", content: "Filed in the blue box." });
    await api(hub(), "POST", "notes", { path: "Archive/Warranty", content: "Dishwasher, five years." });
    for (let i = 0; i < 55; i++) await api(hub(), "POST", "notes", { path: `Loose ${String(i).padStart(2, "0")}`, content: `Loose note ${i}` });
    await api(hub(), "POST", "notes", { path: "House/Paint colours", content: "Kitchen walls: Slipper Satin." });
    await api(hub(), "POST", "notes", { path: "House/Upstairs/Bedroom paint", content: "North wall: Pigeon." });
    const hasRecords = (await fetch(`${hub().origin}/vault/${VAULT}/api/records?limit=1`, { headers: { authorization: `Bearer ${hub().token}` } })).status === 200;
    if (hasRecords) await record(hub(), "create", { path: "Books/The Overstory", body: "Interlocking stories about trees.", types: ["book"], fields: { author: "Richard Powers" } });

    await openVault(page);
    const region = notes(page);
    const folder = (name: string) => region.locator(`details.folder[data-folder="${name}"]`);
    // all the folders are there at once, folded, with how many notes each holds
    for (const name of ["Archive", "Garden", "House"]) { await expect(folder(name)).toBeVisible(); await expect(folder(name)).not.toHaveAttribute("open", ""); }
    await expect(folder("Archive").locator(":scope > summary")).toContainText("2");
    await expect(folder("House").locator(":scope > summary")).toContainText("2");
    // a folder of notes of a type only is not a folder here: those are browsed by type
    if (hasRecords) { await expect(folder("Books")).toHaveCount(0); await expect(region.getByRole("button", { name: /The Overstory/ })).toBeVisible(); }
    // the notes outside folders are the list under them, and the folders' notes are not in it
    await expect(region.getByRole("button", { name: /Loose 54/ })).toBeVisible();
    await expect(region.getByRole("button", { name: /Paint colours/ })).toBeHidden();

    // the oldest folder opens to its notes (they were never in the first pages)
    await folder("Archive").locator(":scope > summary").click();
    await expect(folder("Archive").getByRole("button", { name: /Tax 2019/ })).toBeVisible();
    await expect(folder("Archive").getByRole("button", { name: /Warranty/ })).toBeVisible();
    // a nested note sits in its own folder, inside its top folder (T-476 demo snag 6: an import's Meetings, Projects)
    await folder("House").locator(":scope > summary").click();
    await expect(folder("House").getByRole("button", { name: /Paint colours/ })).toBeVisible();
    await expect(folder("House/Upstairs").locator(".folder-name")).toHaveText("Upstairs");
    await expect(folder("House").getByRole("button", { name: /Bedroom paint/ })).toBeHidden();
    await folder("House/Upstairs").locator(":scope > summary").click();
    await expect(folder("House/Upstairs").getByRole("button", { name: /Bedroom paint/ })).toBeVisible();

    // the older notes outside folders come under the list (as its end scrolls near, or Older notes is tapped): the oldest
    // of them is there in the end, and no folder gained or lost a note
    const archiveRows = await folder("Archive").getByRole("button").count();
    await expect(async () => {
      const more = region.getByRole("button", { name: "Older notes" });
      if (await more.count()) await more.click({ timeout: 2000 }).catch(() => {});
      await expect(region.getByRole("button", { name: /Loose 00/ })).toBeVisible({ timeout: 1500 });
    }).toPass({ timeout: 30_000 });
    await expect(folder("Archive").getByRole("button")).toHaveCount(archiveRows);
    await expect(region.getByRole("button", { name: "Older notes" })).toHaveCount(0);

    // folding hides a folder's notes; the choice holds across opening a note and coming back
    await folder("House").locator(":scope > summary").click();
    await expect(folder("House").getByRole("button", { name: /Paint colours/ })).toBeHidden();
    await folder("Archive").getByRole("button", { name: /Warranty/ }).click();
    await expect(vaultUi(page).getByRole("article", { name: "Warranty" })).toBeVisible();
    await backToList(page);
    await expect(folder("Archive").getByRole("button", { name: /Tax 2019/ })).toBeVisible();
    await expect(folder("House").getByRole("button", { name: /Paint colours/ })).toBeHidden();
    // the desktop layout has no sideways scroll
    await page.setViewportSize({ width: 1280, height: 800 });
    expect(await vaultUi(page).locator("html").evaluate((h) => h.scrollWidth <= h.clientWidth + 1)).toBe(true);
  });

  test("a note saved in a folder stays in its folder when the list is read again: it is not added to the list under the folders", async ({ page }) => {
    test.setTimeout(60_000);
    test.skip(!(await hasFolders()) && process.env.E2E_CORE_NEXT !== "1", "a hub that can't group by folder: the notes stay one list");
    await page.setViewportSize({ width: 1280, height: 800 });
    await openVault(page);
    await (await garden(page)).getByRole("button", { name: /Compost log/ }).click();
    const note = vaultUi(page).getByRole("article", { name: "Compost log" });
    await note.getByRole("button", { name: "Edit", exact: true }).click();
    const box = note.getByRole("textbox", { name: "The note's words" });
    await box.press("Control+End");
    await box.pressSequentially(" Added leaves.");
    await expect.poll(async () => (await under("Garden/Compost log"))[0]?.content, { timeout: 10_000 }).toBe("Turned the pile on Sunday. It steams. Added leaves.");
    await note.getByRole("button", { name: "Done" }).click();
    // the list is read again as the change lands (a second after it); then the note is in its folder, once, and not under it
    await page.waitForTimeout(3000);
    await expect((await garden(page)).getByRole("button", { name: /Compost log/ })).toHaveCount(1);
    await expect(notes(page).locator(":scope > .pa-list").getByRole("button", { name: /Compost log/ })).toHaveCount(0);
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
    await backToList(page);
    // a note written here sits outside any folder: first on the list, above the folders (T-476)
    await expect(notes(page).locator("button.pa-row").first()).toContainText("Bee course notes");
    await expect(notes(page).locator("button.pa-row").first()).toContainText("Smoke first");
    await expect(notes(page).locator('details.folder[data-folder="Notes"]')).toHaveCount(0);
  });

  test("a link to another note in a note's words opens that note (the short form Uni writes, and a note's address); it doesn't start writing", async ({ page }) => {
    test.setTimeout(60_000);
    const swap = (await under("Garden/Seed swap"))[0];
    await api(hub(), "POST", "notes", { path: "Garden/From Uni", content: `The swap list is here: ${VAULT}:${swap.id}\n\nBy its address: /surface/parachute/v/${VAULT}/n/${swap.id}` });
    await openVault(page);
    for (const which of [0, 1]) {
      await (await garden(page)).getByRole("button", { name: /From Uni/ }).click();
      const note = vaultUi(page).getByRole("article", { name: "From Uni" });
      await note.getByRole("link").nth(which).click();
      await expect(vaultUi(page).getByRole("article", { name: "Seed swap" })).toContainText("Mira brings the beans", { timeout: 15_000 });
      await expect(vaultUi(page).getByRole("textbox", { name: "The note's words" })).toHaveCount(0);
      // and from there the vault's notes are one step back
      await backToList(page);
      await expect((await garden(page)).getByRole("button", { name: /From Uni/ })).toBeVisible();
    }
  });

  test("a note opens to its words; Edit writes (a tap in them doesn't), kept as you go; fields, links and history are under one line", async ({ page }) => {
    test.setTimeout(60_000);
    await openVault(page);
    await (await garden(page)).getByRole("button", { name: /Compost log/ }).click();
    const note = vaultUi(page).getByRole("article", { name: "Compost log" });
    await expect(note).toContainText("Turned the pile on Sunday. It steams.");
    // a plain note: its fields and history are there, closed
    const more = note.locator("details", { hasText: "Fields, links, history, sharing" });
    await expect(more).toBeVisible();
    await expect(note.getByRole("textbox", { name: "Add a field" })).toBeHidden();
    // a tap in the words reads on (T-593): Edit, at the note's head, writes
    await note.getByText("Turned the pile on Sunday").click();
    await expect(note.getByRole("textbox", { name: "The note's words" })).toHaveCount(0);
    await note.getByRole("button", { name: "Edit", exact: true }).click();
    const box = note.getByRole("textbox", { name: "The note's words" });
    await expect(box).toBeFocused();
    await box.press("Control+End");
    await box.pressSequentially(" Added leaves.");
    await expect.poll(async () => (await under("Garden/Compost log"))[0]?.content, { timeout: 10_000 }).toBe("Turned the pile on Sunday. It steams. Added leaves.");
    await note.getByRole("button", { name: "Done" }).click();
    await expect(note).toContainText("It steams. Added leaves.");
    await more.locator(":scope > summary").click();
    await expect(note.getByRole("textbox", { name: "Add a field" })).toBeVisible();
    await expect(note.getByRole("region", { name: "Versions" })).toBeVisible();
  });

  // T-476 polish (Aaron, 11-29: "one more stylistic pass"): the note reads like a page, and writing in it moves nothing
  test("a note reads like a page: its first line is its title, a ## is bigger than the words under it, and the editor has the reader's type", async ({ page }) => {
    await api(hub(), "POST", "notes", { path: "Garden/Beds for spring", content: "Beds for spring\n\n## South bed\n\nTomatoes on the trellis, basil under them." });
    await openVault(page);
    await (await garden(page)).getByRole("button", { name: /Beds for spring/ }).click();
    const note = vaultUi(page).locator(".paper .pa-note");
    const px = (sel: string) => note.locator(sel).first().evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
    const words = await px("p:nth-of-type(2)");
    expect(await px("p:first-child")).toBeGreaterThan(words * 1.5);
    expect(await note.locator("p:first-child").evaluate((e) => getComputedStyle(e).fontFamily)).toMatch(/^"?Fraunces"?,/);
    expect(await px("h2")).toBeGreaterThan(words * 1.1);
    const read = await note.locator("p:nth-of-type(2)").evaluate((e) => { const c = getComputedStyle(e); return [c.fontSize, c.lineHeight, c.fontFamily]; });
    await vaultUi(page).getByRole("button", { name: "Edit", exact: true }).click();
    const box = vaultUi(page).getByRole("textbox", { name: "The note's words" });
    await expect(box).toBeVisible();
    expect(await box.evaluate((e) => { const c = getComputedStyle(e); return [c.fontSize, c.lineHeight, c.fontFamily]; })).toEqual(read);
    // a quick note with no blank line is one paragraph: none of it is drawn as a title
    await api(hub(), "POST", "notes", { path: "Garden/Call the plumber", content: "Call the plumber\nMonday 9am, ask about the boiler" });
    await vaultUi(page).getByRole("button", { name: "Done" }).click();
    await backToList(page);
    await (await garden(page)).getByRole("button", { name: /Call the plumber/ }).click();
    await expect(note).toContainText("Monday 9am");
    expect(await px("p:first-child")).toBe(words);
    // the bar: the app's own places are drawn marks, and a place you are not in is no box (places.spec.ts has the tab you are in)
    await expect(page.locator(".home-bar-settings .home-bar-glyph svg")).toHaveCount(1);
    expect(await page.locator(".home-bar-settings").evaluate((e) => { const c = getComputedStyle(e); return c.borderBottomWidth === "0px" || c.borderBottomColor === "rgba(0, 0, 0, 0)"; })).toBe(true);
  });

  test("on a computer the notes stay beside the open note; on a phone the note takes their place", async ({ page }) => {
    await openVault(page);
    await (await garden(page)).getByRole("button", { name: /Seed swap/ }).click();
    await expect(vaultUi(page).getByRole("article", { name: "Seed swap" })).toBeVisible();
    await expect(notes(page)).toHaveCount(0);
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(vaultUi(page).getByRole("article", { name: "Seed swap" })).toBeVisible();
    await expect((await garden(page)).getByRole("button", { name: /Seed swap/ })).toHaveAttribute("aria-current", "true");
    // another note, without leaving the list
    await (await garden(page)).getByRole("button", { name: /Compost log/ }).click();
    await expect(vaultUi(page).getByRole("article", { name: "Compost log" })).toBeVisible();
    await expect((await garden(page)).getByRole("button", { name: /Tomato trellis ideas/ })).toBeVisible();
  });

  // What a review of this screen found by walking it (T-476): each of these lost words or left the wrong thing open.
  test("on a computer, New note left with no words leaves nothing: no note made, and the note beside the list untouched", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openVault(page);
    // the list's first note is open beside it: where the vault groups by folder, the vault's Welcome (a plain note outside
    // any folder: the folders' notes are in their folders); else the newest, the trellis
    const [lead, words] = (await hasFolders()) ? ["Welcome", "A plain note. It opens in the vault view."] : ["Tomato trellis ideas", "Cattle panel arch over the path"];
    await expect(notes(page).locator("button.pa-row").first()).toContainText(lead);
    const newest = vaultUi(page).getByRole("article", { name: lead });
    await expect(newest).toContainText(words);
    await expect(notes(page).locator("button.pa-row").first()).toHaveAttribute("aria-current", "true");
    await vaultUi(page).getByRole("button", { name: "New note" }).click();
    await expect(vaultUi(page).getByRole("textbox", { name: "The note's words" })).toBeFocused();
    await vaultUi(page).getByRole("button", { name: "Done" }).click();
    // back to the note that was open, read, not an empty box in its name
    await expect(newest).toContainText(words);
    await expect(vaultUi(page).getByRole("textbox", { name: "The note's words" })).toHaveCount(0);
    // and leaving it for another writes nothing anywhere
    await (await garden(page)).getByRole("button", { name: /Compost log/ }).click();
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
    await backToList(page);
    await (await garden(page)).getByRole("button", { name: /Compost log/ }).click();
    const note = vaultUi(page).getByRole("article", { name: "Compost log" });
    await note.getByRole("button", { name: "Edit", exact: true }).click();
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
    await backToList(page);
    await expect.poll(async () => (await under("Notes/")).map((n) => n.content), { timeout: 10_000 }).toEqual(["Hose\n\nFix the leak by the tap."]);
    // it shows on the list as it lands, and the list is still what shows
    await expect(notes(page).locator("button.pa-row").first()).toContainText("Hose", { timeout: 10_000 });
    await expect(vaultUi(page).getByRole("article")).toHaveCount(0);
  });

  test("a search stays with what it found, across a note opened from it and back", async ({ page }) => {
    await openVault(page);
    const search = vaultUi(page).getByRole("searchbox", { name: `Search ${VAULT}` });
    await search.fill("ridge pole");
    await vaultUi(page).getByRole("region", { name: "Found" }).getByRole("button", { name: /Tomato trellis ideas/ }).click();
    await expect(vaultUi(page).getByRole("article", { name: "Tomato trellis ideas" })).toBeVisible();
    await backToList(page);
    await expect(search).toHaveValue("ridge pole");
    await expect(vaultUi(page).getByRole("region", { name: "Found" }).getByRole("button")).toHaveCount(1);
    await search.fill("");
    await expect((await garden(page)).getByRole("button", { name: /Compost log/ })).toBeVisible();
  });

  test("words changed somewhere else while you wrote are never written over, and never lost: leaving keeps yours as a new note", async ({ page }) => {
    test.setTimeout(60_000);
    await openVault(page);
    await (await garden(page)).getByRole("button", { name: /Compost log/ }).click();
    const note = vaultUi(page).getByRole("article", { name: "Compost log" });
    await note.getByRole("button", { name: "Edit", exact: true }).click();
    const compost = (await under("Garden/Compost log"))[0];
    await api(hub(), "PATCH", `notes/${compost.id}`, { content: "An AI rewrote this meanwhile.", force: true });
    const words = note.getByRole("textbox", { name: "The note's words" });
    await words.press("Control+End");
    await words.pressSequentially(" Mine, from the phone.");
    await expect(note.getByText("It changed somewhere else while you wrote. Your words are still here.")).toBeVisible({ timeout: 10_000 });
    // the choice is Keep mine or Use theirs: no Done that would write over the other change (T-593: it did nothing)
    await expect(note.getByRole("button", { name: "Keep mine" })).toBeVisible();
    await expect(note.getByRole("button", { name: "Done" })).toHaveCount(0);
    expect((await under("Garden/Compost log"))[0]?.content).toBe("An AI rewrote this meanwhile.");
    // leaving with neither chosen: the other change stands, and mine are a note of their own (Back closes the writing
    // first, T-593, then the note)
    await expect(page.locator("header.bar .bar-back:visible")).toHaveAccessibleName("Back to Compost log");
    await page.locator("header.bar .bar-back:visible").click();
    await expect(note.getByRole("textbox", { name: "The note's words" })).toHaveCount(0);
    await expect(note).toContainText("An AI rewrote this meanwhile.");
    await backToList(page);
    await expect.poll(async () => (await under("Notes/")).map((n) => n.content), { timeout: 10_000 }).toEqual(["Turned the pile on Sunday. It steams. Mine, from the phone."]);
    expect((await under("Garden/Compost log"))[0]?.content).toBe("An AI rewrote this meanwhile.");
  });
});
