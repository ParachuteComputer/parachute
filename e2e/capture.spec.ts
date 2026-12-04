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
  await expect(app.getByText("Saved to Inbox.")).toBeVisible();
  const r = await byPath(`Inbox/Ask about rye flour ${stamp}`);
  expect(r?.content).toBe(`Ask about rye flour ${stamp}`);
  expect(names(r).filter((n) => n !== "capture")).toEqual([]);
  expect((await under("Settings/")).filter((x) => x.path === "Settings/Capture")).toEqual([]);
});

test("in the moment: a chip makes one capture a task; Put it in… sends one to another folder; the next is as before", async ({ page }) => {
  const app = await open(page);
  const chips = app.getByRole("group", { name: "Make it a" });
  await chips.getByRole("button", { name: "Task" }).click();
  await capture(page, `Call the plumber ${stamp}`);
  await expect.poll(async () => names(await byPath(`Inbox/Call the plumber ${stamp}`))).toContain("task");
  await expect(chips.getByRole("button", { name: "Note" })).toHaveAttribute("aria-pressed", "true");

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
  const app = await open(page);
  await app.getByRole("button", { name: "Capture settings" }).click();
  await expect(app.getByRole("heading", { name: "Capture settings" })).toBeVisible();
  await app.getByRole("textbox", { name: "Captures land in" }).fill("Ideas");
  await app.getByRole("region", { name: "Chips under the box" }).getByRole("button", { name: "Book" }).click();
  await app.getByRole("group", { name: "Every capture is a" }).getByRole("button", { name: "Task" }).click();
  await app.getByRole("textbox", { name: "Every capture gets the tag" }).fill("captured");
  await shot(page, "02-settings");
  await app.getByRole("button", { name: "Save settings" }).click();
  await expect(app.getByText(/^Saved\. Captures land in Ideas\//)).toBeVisible();
  const s = await byPath("Settings/Capture");
  expect(s?.metadata ?? s?.fields).toMatchObject({ folder: "Ideas/", chips: ["task"], type: "task", tag: "captured" });
  expect(s?.content).toMatch(/^# Capture settings/);
  expect(s?.content).toContain("Captures land in Ideas/.");

  // another visit (a reload: what this device kept is not where they live)
  await page.reload();
  await expect(app.getByText("Captures land in Ideas/, as a task, tagged captured.")).toBeVisible({ timeout: 30_000 });
  await expect(app.getByRole("group", { name: "Make it a" }).getByRole("button", { name: "Book" })).toHaveCount(0);
  await capture(page, `Sketch the shed ${stamp}`);
  await expect(app.getByText("Saved to Ideas.")).toBeVisible();
  await expect.poll(async () => names(await byPath(`Ideas/Sketch the shed ${stamp}`))).toEqual(expect.arrayContaining(["task", "captured"]));
  await expect(app.getByRole("region", { name: "In Ideas/" })).toContainText(`Sketch the shed ${stamp}`);
  await shot(page, "03-settings-followed");
});

test("sorting by hand from the list: Move to… a folder with a new name; Make it a… book", async ({ page }) => {
  const rye = await api(hub(), "POST", "notes", { path: `Inbox/rye ${stamp}`, content: "rye flour from the mill" }) as Row;
  const book = await api(hub(), "POST", "notes", { path: `Inbox/The Overstory ${stamp}`, content: "a book to read" }) as Row;
  made.add(rye.id); made.add(book.id);
  const app = await open(page);
  await app.getByRole("button", { name: new RegExp(`^rye ${stamp}`) }).click();
  const sheet = app.getByRole("dialog", { name: `rye ${stamp}` });
  await sheet.getByRole("button", { name: "Move to…" }).click();
  await sheet.getByRole("textbox", { name: "Folder" }).fill("Projects");
  await sheet.getByRole("textbox", { name: "Name" }).fill(`Rye flour ${stamp}`);
  await shot(page, "04-move-to");
  await sheet.getByRole("button", { name: "Move it" }).click();
  await expect(app.getByText("Moved to Projects.")).toBeVisible();
  // the same note, a new path
  await expect.poll(async () => (await byPath(`Projects/Rye flour ${stamp}`))?.id).toBe(rye.id);

  await app.getByRole("button", { name: new RegExp(`^The Overstory ${stamp}`) }).click();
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
