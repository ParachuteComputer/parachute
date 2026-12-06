// Capture, configurable with no AI (T-568), on the real hub in the web build: Parachute's own Capture, no card. With
// nothing set a line lands in Inbox/<first words>; a chip makes one capture a task, Put it in… sends one to another
// folder; Settings keeps where captures land, the chips and a type and tag in the note Settings/Capture (its fields the
// choices, its body what they mean), read again after a reload; from the list a capture is moved and renamed, or made a
// book; a voice note (Chromium's fake microphone) follows the settings. What the app writes is read back from the hub.
import { expect, test, type Page } from "./test";
import { api, hubState, VAULT } from "./hub";

// Screenshots for the walkthrough only when WALKTHROUGH_DIR is set (as e2e/mine.spec.ts does): a phone at 390 px, or with
// WALKTHROUGH_DAYLIGHT a 1600 px screen on Daylight (black on white, for e-paper: this screen's own choice).
const WALK = process.env.WALKTHROUGH_DIR, DAYLIGHT = !!process.env.WALKTHROUGH_DAYLIGHT;
test.use({ storageState: "e2e/.signed-in.json", launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
  ...(WALK ? (DAYLIGHT ? { viewport: { width: 1600, height: 1000 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 } : { viewport: { width: 390, height: 844 } }) : {}) });
const shot = async (page: Page, name: string) => { if (!WALK) return; await page.waitForTimeout(600); await page.screenshot({ path: `${WALK}/${name}${DAYLIGHT ? "-daylight" : ""}.png` }); };

type Row = { id: string; path: string; content?: string; tags?: string[]; types?: string[]; metadata?: Record<string, unknown>; fields?: Record<string, unknown> };
const hub = () => hubState();
const at = `/v/${VAULT}/a/parachute%3Acapture`;
const frame = (page: Page) => page.frameLocator("iframe.applet-frame:visible");
const names = (r: Row | undefined) => [...(r?.tags ?? []), ...(r?.types ?? [])];
const under = async (prefix: string) => (await api(hub(), "GET", `notes?path_prefix=${encodeURIComponent(prefix)}&include_content=true&include_metadata=true&limit=100`)) as Row[];
const byPath = async (path: string) => ((await api(hub(), "GET", `notes?path=${encodeURIComponent(path)}&include_content=true&include_metadata=true`)) as Row[])[0];
const clearSettings = async () => { for (const r of await under("Settings/")) if (r.path === "Settings/Capture") await api(hub(), "DELETE", `notes/${r.id}`); };

let stamp = "";
const made = new Set<string>();
/** Does the hub keep types (core 0.9)? Core 0.8 has none: every name is a tag there, so Capture shows no type chips. */
const hasTypes = async () => { try { await api(hub(), "GET", "types"); return true; } catch (e) { if (/\b404\b/.test(String(e))) return false; throw e; } };
/** Types in the vault, as a vault that has some: Capture's chips are the vault's own types (none on a vault with none). */
const seedTypes = async (...types: string[]) => { for (const t of types) { const r = await api(hub(), "POST", "notes", { path: `Projects/A ${t} ${stamp}`, content: `a ${t}`, types: [t] }) as Row; made.add(r.id); } };
test.beforeEach(async ({ page }) => {
  stamp = Date.now().toString(36);
  await clearSettings();
  if (DAYLIGHT) await page.addInitScript(() => { try { localStorage.setItem("parachute.screen.v1", "daylight"); } catch { /* none */ } });
});
test.afterEach(async () => {
  for (const p of ["Inbox/", "Ideas/", "Projects/"]) for (const r of await under(p)) if (r.path.includes(stamp) || (r.content ?? "").includes(stamp) || made.has(r.id)) await api(hub(), "DELETE", `notes/${r.id}`).catch(() => {});
  made.clear();
  await clearSettings();
});

async function open(page: Page) {
  await page.goto(at);
  const app = frame(page);
  await expect(app.getByRole("textbox", { name: "Write it down" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Allow" })).toHaveCount(0);
  return app;
}
async function capture(page: Page, text: string) {
  const app = frame(page);
  await app.getByRole("textbox", { name: "Write it down" }).fill(text);
  await app.getByRole("button", { name: "Save" }).click();
  await expect(app.getByRole("textbox", { name: "Write it down" })).toHaveValue("");
}

test("with nothing set: a line lands in Inbox/<first words>, a plain note, and no settings note is written", async ({ page }) => {
  const app = await open(page);
  await capture(page, `Ask about rye flour ${stamp}`);
  await expect(app.getByRole("status").filter({ hasText: "Saved to Inbox." })).toBeVisible();
  const r = await byPath(`Inbox/Ask about rye flour ${stamp}`);
  expect(r?.content).toBe(`Ask about rye flour ${stamp}`);
  expect(names(r).filter((n) => n !== "capture")).toEqual([]);
  expect((await under("Settings/")).filter((x) => x.path === "Settings/Capture")).toEqual([]);
});

test("in the moment: a chip makes one capture a task; Put it in… sends one to another folder; the next is as before", async ({ page }) => {
  const typed = await hasTypes();
  if (typed) await seedTypes("task", "book");
  const app = await open(page);
  const chips = app.getByRole("group", { name: "Make it a" });
  // (a type chip only where the vault has types: none on core 0.8)
  if (typed) {
    await chips.getByRole("button", { name: "Task" }).click();
    await capture(page, `Call the plumber ${stamp}`);
    await expect.poll(async () => names(await byPath(`Inbox/Call the plumber ${stamp}`))).toContain("task");
    await expect(chips.getByRole("button", { name: "Note" })).toHaveAttribute("aria-pressed", "true");
  } else await expect(chips.getByRole("button", { name: "Task" })).toHaveCount(0);

  await chips.getByRole("button", { name: "Put it in…" }).click();
  await app.getByRole("textbox", { name: "Write it down" }).fill("A shed on the roof");
  await shot(page, "01-chips");
  await app.getByRole("textbox", { name: "Another folder" }).fill("Ideas");
  await app.getByRole("button", { name: "Use" }).click();
  await expect(chips.getByRole("button", { name: "In Ideas/" })).toBeVisible();
  await capture(page, `A shed on the roof ${stamp}`);
  await expect.poll(async () => (await byPath(`Ideas/A shed on the roof ${stamp}`))?.content).toBe(`A shed on the roof ${stamp}`);
  await capture(page, `Back to the inbox ${stamp}`);
  await expect.poll(async () => (await byPath(`Inbox/Back to the inbox ${stamp}`))?.content).toBe(`Back to the inbox ${stamp}`);
});

test("settings: kept in Settings/Capture (fields and a plain body), read again after a reload, and followed", async ({ page }) => {
  if (await hasTypes()) await seedTypes("task", "book");
  const app = await open(page);
  await app.getByRole("button", { name: "Capture settings" }).click();
  await expect(app.getByRole("heading", { name: "Capture settings" })).toBeVisible();
  await app.getByRole("textbox", { name: "Captures land in" }).fill("Ideas");
  // Task on, Book off, whatever the vault's types made them to start with
  const chipRows = app.getByRole("region", { name: "Chips under the box" });
  if ((await chipRows.getByRole("button", { name: "Task" }).getAttribute("aria-pressed")) !== "true") await chipRows.getByRole("button", { name: "Task" }).click();
  if ((await chipRows.getByRole("button", { name: "Book" }).getAttribute("aria-pressed")) === "true") await chipRows.getByRole("button", { name: "Book" }).click();
  await app.getByRole("group", { name: "Every capture is a" }).getByRole("button", { name: "Task" }).click();
  await app.getByRole("textbox", { name: "Every capture gets the tag" }).fill("captured");
  await shot(page, "02-settings");
  // one Save: saved, and back to the box (no Done beside it that could leave the changes unsaved)
  await expect(app.getByRole("button", { name: "Done" })).toHaveCount(0);
  await app.getByRole("button", { name: "Save settings" }).click();
  await expect(app.getByRole("textbox", { name: "Write it down" })).toBeVisible();
  await expect(app.getByText("Captures land in Ideas/, as a task, tagged captured.")).toBeVisible();
  const s = await byPath("Settings/Capture");
  expect(s?.metadata ?? s?.fields).toMatchObject({ folder: "Ideas/", type: "task", tag: "captured" });
  const chosen = ((s?.metadata ?? s?.fields) as { chips: string[] }).chips;
  expect(chosen).toContain("task");
  expect(chosen).not.toContain("book");
  expect(s?.content).toMatch(/^# Capture settings/);
  expect(s?.content).toContain("Captures land in Ideas/.");

  // another visit (a reload: what this device kept is not where they live)
  await page.reload();
  await expect(app.getByText("Captures land in Ideas/, as a task, tagged captured.")).toBeVisible({ timeout: 30_000 });
  await expect(app.getByRole("group", { name: "Make it a" }).getByRole("button", { name: "Book" })).toHaveCount(0);
  await capture(page, `Sketch the shed ${stamp}`);
  await expect(app.getByRole("status").filter({ hasText: "Saved to Ideas." })).toBeVisible();
  await expect.poll(async () => names(await byPath(`Ideas/Sketch the shed ${stamp}`))).toEqual(expect.arrayContaining(["task", "captured"]));
  await expect(app.getByRole("region", { name: "In Ideas/" })).toContainText(`Sketch the shed ${stamp}`);
  await shot(page, "03-settings-followed");
});

test("sorting by hand from the list (Sort, beside each row): Move to… a folder with a new name; Make it a… book", async ({ page }) => {
  const rye = await api(hub(), "POST", "notes", { path: `Inbox/rye ${stamp}`, content: "rye flour from the mill" }) as Row;
  const book = await api(hub(), "POST", "notes", { path: `Inbox/The Overstory ${stamp}`, content: "a book to read" }) as Row;
  made.add(rye.id); made.add(book.id);
  const app = await open(page);
  await app.getByRole("button", { name: `Sort rye ${stamp}` }).click();
  const sheet = app.getByRole("dialog", { name: `rye ${stamp}` });
  await sheet.getByRole("button", { name: "Move to…" }).click();
  await sheet.getByRole("textbox", { name: "Folder" }).fill("Projects");
  await sheet.getByRole("textbox", { name: "Name" }).fill(`Rye flour ${stamp}`);
  await shot(page, "04-move-to");
  await sheet.getByRole("button", { name: "Move it" }).click();
  await expect(app.getByText("Moved to Projects.")).toBeVisible();
  // the same note, a new path
  await expect.poll(async () => (await byPath(`Projects/Rye flour ${stamp}`))?.id).toBe(rye.id);

  await app.getByRole("button", { name: `Sort The Overstory ${stamp}` }).click();
  const sheet2 = app.getByRole("dialog", { name: `The Overstory ${stamp}` });
  await sheet2.getByRole("button", { name: "Make it a…" }).click();
  await shot(page, "05-make-it-a");
  await sheet2.getByRole("group", { name: "Its type" }).getByRole("button", { name: "Book" }).click();
  await expect(app.getByText("Now a book.")).toBeVisible();
  await expect.poll(async () => names(await byPath(`Inbox/The Overstory ${stamp}`))).toContain("book");
});

test("a voice note follows the settings: typed, tagged and moved where captures land, its recording attached", async ({ page }) => {
  const s = await api(hub(), "POST", "notes", { path: "Settings/Capture", content: "# Capture settings", metadata: { folder: "Ideas/", chips: ["task"], put: true, type: "task", tag: `v${stamp}` } }) as Row;
  made.add(s.id);
  const app = await open(page);
  await expect(app.getByText(`Captures land in Ideas/, as a task, tagged v${stamp}.`)).toBeVisible();
  await app.getByRole("button", { name: "Say it: record a voice note" }).click();
  const sheet = page.getByRole("dialog", { name: "Recording for Capture" });
  await expect(sheet.getByRole("timer")).toContainText("Recording");
  await page.waitForTimeout(1500);
  await sheet.getByRole("button", { name: "Send" }).click();
  await expect(app.getByText(/Saved \d+ s of voice to Ideas\./)).toBeVisible({ timeout: 30_000 });
  const voice = (await under("Ideas/")).find((r) => r.path.startsWith("Ideas/Voice note ") && names(r).includes(`v${stamp}`));
  expect(voice, "a voice note in Ideas/").toBeTruthy();
  made.add(voice!.id);
  expect(names(voice)).toEqual(expect.arrayContaining(["task", `v${stamp}`]));
  expect((await under("Inbox/")).filter((r) => names(r).includes(`v${stamp}`))).toEqual([]);
  const files = await api(hub(), "GET", `notes/${voice!.id}/attachments`) as unknown[];
  expect(files.length).toBeGreaterThan(0);
});

test("on a vault with no types, no made-up chips: the box, Save, Say it and Put it in…", async ({ page }) => {
  // (core 0.8 has no types at all: the same as a vault with none)
  const types = (await hasTypes() ? await api(hub(), "GET", "types") : []) as { name: string; count?: number }[] | { types: { name: string }[] };
  const list = Array.isArray(types) ? types : types.types;
  test.skip(list.some((t) => ["task", "book"].includes(t.name)), "the shared vault has a task or a book by now");
  const app = await open(page);
  const chips = app.getByRole("group", { name: "Make it a" });
  await expect(chips.getByRole("button", { name: "Put it in…" })).toBeVisible();
  await expect(chips.getByRole("button", { name: "Task" })).toHaveCount(0);
  await expect(chips.getByRole("button", { name: "Book" })).toHaveCount(0);
});

test("offline: the save says so in plain words, keeps the words, and goes when the device is back", async ({ page }) => {
  const app = await open(page);
  await page.context().setOffline(true);
  await app.getByRole("textbox", { name: "Write it down" }).fill(`Written on the train ${stamp}`);
  await app.getByRole("button", { name: "Save" }).click();
  await expect(app.getByText("You're offline. Your words are kept here and will be ready when you're back.")).toBeVisible({ timeout: 20_000 });
  await expect(app.getByText(/502|api\/notes|Failed to fetch/)).toHaveCount(0);
  await expect(page.getByText(/502|api\/notes|Failed to fetch/)).toHaveCount(0);
  await expect(app.getByRole("textbox", { name: "Write it down" })).toHaveValue(`Written on the train ${stamp}`);
  await shot(page, "06-offline");
  await page.context().setOffline(false);
  await expect(app.getByRole("textbox", { name: "Write it down" })).toHaveValue("", { timeout: 20_000 });
  await expect.poll(async () => (await byPath(`Inbox/Written on the train ${stamp}`))?.content).toBe(`Written on the train ${stamp}`);
});
