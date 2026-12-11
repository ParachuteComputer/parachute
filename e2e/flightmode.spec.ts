// Flight-mode Capture & Offline Editor + Conflict Compare end-to-end proof (T-679 Phase 1B):
//   1. Flight-mode Capture: cut off the hub, save 3 text notes (across Inbox, Journal, Brainstorming) + 1 voice note,
//      reload the app while still offline, reconnect -> all 4 records land with their original folders/tags, attached
//      audio, and zero duplicates.
//   2. Offline editor + Conflict Compare: edit an existing note offline, mutate it on the hub meanwhile, reconnect ->
//      conflict copy created beside original -> open Compare and verify Keep mine, Use theirs, and Keep both cleanly
//      resolve the conflict and clear Needs you.
import { expect, test, type Page, type Route } from "./test";
import { api, hubState, VAULT } from "./hub";

test.use({
  storageState: "e2e/.signed-in.json",
  launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
});

type Row = { id: string; path: string; body?: string; content?: string; tags?: string[]; types?: string[]; metadata?: Record<string, unknown>; fields?: Record<string, unknown> };
const hub = () => hubState();
/** WALKTHROUGH_DIR: screenshots of the key screens for the walkthrough (WALKTHROUGH.md), else none. */
const WALK = process.env.WALKTHROUGH_DIR;
const shot = async (page: Page, name: string) => { if (WALK) await page.screenshot({ path: `${WALK}/${name}.png` }); };
const captureUrl = `/v/${VAULT}/a/parachute%3Acapture`;
const frame = (page: Page) => page.frameLocator("iframe.applet-frame:visible");
const textOf = (r: Row | undefined) => r?.body ?? r?.content;
const namesOf = (r: Row | undefined) => [...(r?.tags ?? []), ...(r?.types ?? [])];

let cachedDoor: "records" | "notes" | null = null;
async function door(): Promise<"records" | "notes"> {
  if (cachedDoor) return cachedDoor;
  try { await api(hub(), "GET", "records?limit=1"); cachedDoor = "records"; }
  catch (e) { if (/\b404\b/.test(String(e))) cachedDoor = "notes"; else throw e; }
  return cachedDoor;
}

const under = async (prefix: string): Promise<Row[]> => {
  const d = await door();
  const q = d === "records"
    ? `records?path_prefix=${encodeURIComponent(prefix)}&include_body=true&limit=100`
    : `notes?path_prefix=${encodeURIComponent(prefix)}&include_content=true&include_metadata=true&limit=100`;
  const raw = await api(hub(), "GET", q) as Row[] | { records?: Row[] };
  return Array.isArray(raw) ? raw : (raw.records ?? []);
};

const attachmentsOf = async (id: string): Promise<{ path?: string; mimeType?: string; mime_type?: string }[]> => {
  const d = await door();
  const raw = await api(hub(), "GET", `${d}/${encodeURIComponent(id)}/attachments`).catch(() => []);
  return Array.isArray(raw) ? raw : [];
};

const deleteRec = async (id: string) => {
  const d = await door();
  await api(hub(), "DELETE", `${d}/${encodeURIComponent(id)}`).catch(() => {});
};

const createdFolders = new Set<string>();
const createdIds = new Set<string>();
let stamp = "";
let preExistingVoiceIds = new Set<string>();

test.beforeEach(async () => {
  stamp = `fm${Date.now().toString(36)}`;
  preExistingVoiceIds = new Set(
    (await Promise.all(["Inbox/", "Journal/", "Brainstorming/"].map((p) => under(p).catch(() => []))))
      .flat()
      .filter((r) => /Voice note /.test(r.path))
      .map((r) => r.id),
  );
});

test.afterEach(async () => {
  for (const folder of createdFolders) {
    for (const r of await under(`${folder}/`).catch(() => [])) await deleteRec(r.id);
  }
  for (const p of ["Inbox/", "Journal/", "Brainstorming/"]) {
    for (const r of await under(p).catch(() => [])) {
      if (r.path.includes(stamp) || (textOf(r) ?? "").includes(stamp) || createdIds.has(r.id) || (/Voice note /.test(r.path) && !preExistingVoiceIds.has(r.id))) {
        await deleteRec(r.id);
      }
    }
  }
  for (const id of createdIds) await deleteRec(id);
  createdFolders.clear();
  createdIds.clear();
});

const todayJournalPrefix = () => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `Journal/${d.getFullYear()}/${pad(d.getMonth() + 1)}-${pad(d.getDate())}/`;
};

test("flight-mode Capture: 3 text notes and 1 voice note survive reload offline and land on reconnect with attached audio and zero duplicates", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto(captureUrl);
  const app = frame(page);
  await expect(app.getByRole("textbox", { name: "Write it down" })).toBeVisible({ timeout: 30_000 });
  await expect(app.getByRole("button", { name: "Capture mode: Inbox" })).toBeVisible({ timeout: 20_000 });
  await expect(app.getByRole("status").filter({ hasText: "Reading…" })).toHaveCount(0, { timeout: 20_000 });

  // Cut off the hub completely (browser can still reload local Vite app while hub is unreachable)
  const blockHub = async (route: Route) => { await route.abort("failed"); };
  await page.route("**/vault/**", blockHub);

  // 1) Text note in Inbox
  await app.getByRole("textbox", { name: "Write it down" }).fill(`Flight inbox one ${stamp}`);
  await app.getByRole("button", { name: "Save" }).click();
  await expect(app.getByRole("textbox", { name: "Write it down" })).toHaveValue("");

  // 2) Text note in Journal (dated folder + tag journal)
  await app.getByRole("button", { name: "Capture mode: Inbox" }).click();
  await app.getByRole("dialog", { name: "Capture mode" }).getByRole("button", { name: /Journal/ }).click();
  await expect(app.getByRole("button", { name: "Capture mode: Journal" })).toBeVisible();
  await app.getByRole("textbox", { name: "Write it down" }).fill(`Flight journal two ${stamp}`);
  await app.getByRole("button", { name: "Save" }).click();
  await expect(app.getByRole("textbox", { name: "Write it down" })).toHaveValue("");

  // 3) Text note in Brainstorming (tag brainstorm)
  await app.getByRole("button", { name: "Capture mode: Journal" }).click();
  await app.getByRole("dialog", { name: "Capture mode" }).getByRole("button", { name: /Brainstorming/ }).click();
  await expect(app.getByRole("button", { name: "Capture mode: Brainstorming" })).toBeVisible();
  await app.getByRole("textbox", { name: "Write it down" }).fill(`Flight idea three ${stamp}`);
  await app.getByRole("button", { name: "Save" }).click();
  await expect(app.getByRole("textbox", { name: "Write it down" })).toHaveValue("");

  // 4) Quick voice note while offline (queues create + chained attach in Brainstorming/)
  await app.getByRole("button", { name: /Say it/ }).click();
  const sendVoice = page.getByRole("button", { name: "Send", exact: true });
  await expect(sendVoice).toBeVisible({ timeout: 15_000 });
  await expect(sendVoice).toBeEnabled({ timeout: 5_000 });
  await page.waitForTimeout(800);
  await sendVoice.click();
  await expect(sendVoice).toHaveCount(0, { timeout: 15_000 });

  // Quiet Waiting list shows all 4 captures and shell foot line reflects queued items (4 creates + 1 attach = 5)
  const waiting = app.getByRole("region", { name: "Waiting" });
  await expect(waiting).toBeVisible({ timeout: 15_000 });
  await expect(waiting.getByText(`Flight inbox one ${stamp}`)).toBeVisible();
  await expect(waiting.getByText(`Flight journal two ${stamp}`)).toBeVisible();
  await expect(waiting.getByText(`Flight idea three ${stamp}`)).toBeVisible();
  await expect(waiting.getByText("Voice note")).toBeVisible();
  await expect(page.getByRole("button", { name: /waiting to send/ })).toBeVisible();
  await shot(page, "t679-20-capture-waiting");

  // Verify nothing reached the hub while cut off
  expect((await under("Inbox/")).filter((r) => r.path.includes(stamp))).toHaveLength(0);
  expect((await under(todayJournalPrefix())).filter((r) => r.path.includes(stamp))).toHaveLength(0);
  expect((await under("Brainstorming/")).filter((r) => r.path.includes(stamp))).toHaveLength(0);

  // Reload the app while STILL cut off from the hub (simulates app restart offline)
  await page.reload();
  const reloadedApp = frame(page);
  await expect(reloadedApp.getByRole("textbox", { name: "Write it down" })).toBeVisible({ timeout: 30_000 });
  const reloadedWaiting = reloadedApp.getByRole("region", { name: "Waiting" });
  await expect(reloadedWaiting).toBeVisible({ timeout: 15_000 });
  await expect(reloadedWaiting.getByText(`Flight inbox one ${stamp}`)).toBeVisible();
  await expect(reloadedWaiting.getByText(`Flight journal two ${stamp}`)).toBeVisible();
  await expect(reloadedWaiting.getByText(`Flight idea three ${stamp}`)).toBeVisible();
  await expect(reloadedWaiting.getByText("Voice note")).toBeVisible();
  await expect(page.getByRole("button", { name: /waiting to send/ })).toBeVisible();

  // Reconnect the hub -> flusher wakes and lands all 4 records + attached audio with zero duplicates
  await page.unroute("**/vault/**", blockHub);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));

  await expect(page.getByRole("button", { name: /waiting to send/ })).toHaveCount(0, { timeout: 30_000 });
  await expect(reloadedApp.getByRole("region", { name: "Waiting" })).toHaveCount(0, { timeout: 15_000 });
  await shot(page, "t679-21-capture-sent");

  const inboxMatches = (await under("Inbox/")).filter((r) => r.path.includes(stamp));
  expect(inboxMatches).toHaveLength(1);
  expect(textOf(inboxMatches[0])).toBe(`Flight inbox one ${stamp}`);

  const journalMatches = (await under(todayJournalPrefix())).filter((r) => r.path.includes(stamp));
  expect(journalMatches).toHaveLength(1);
  expect(textOf(journalMatches[0])).toBe(`Flight journal two ${stamp}`);
  expect(namesOf(journalMatches[0])).toContain("journal");

  const brainstormAll = await under("Brainstorming/");
  const brainstormText = brainstormAll.filter((r) => r.path.includes(stamp));
  expect(brainstormText).toHaveLength(1);
  expect(textOf(brainstormText[0])).toBe(`Flight idea three ${stamp}`);
  expect(namesOf(brainstormText[0])).toContain("brainstorm");

  const brainstormVoice = brainstormAll.filter((r) => /Voice note /.test(r.path) && !preExistingVoiceIds.has(r.id));
  expect(brainstormVoice).toHaveLength(1);
  expect(namesOf(brainstormVoice[0])).toContain("brainstorm");
  const atts = await attachmentsOf(brainstormVoice[0].id);
  expect(atts.length).toBeGreaterThanOrEqual(1);
  expect(atts.some((a) => /^audio\//.test(a.mimeType ?? a.mime_type ?? ""))).toBe(true);
});

async function runConflictFlow(page: Page, folder: string, name: string, action: "Keep mine" | "Use theirs" | "Keep both") {
  const initial = "Line one.\nLine two original.";
  const hubEdit = "Line one.\nLine two changed on hub.";
  const offlineEdit = "Line one.\nLine two written offline.";
  const orig = await api(hub(), "POST", "notes", { path: `${folder}/${name}`, content: initial }) as Row;
  createdIds.add(orig.id);

  // Open the note in the editor online so it loads its baseline updatedAt and bodyRev
  await page.goto(`/v/${VAULT}/n/${orig.id}/edit`);
  const box = page.getByLabel("The note's words");
  await expect(box).toHaveValue(initial, { timeout: 20_000 });

  // Cut off the hub, edit offline, and tap Save -> queued on the outbox
  const blockHub = async (route: Route) => { await route.abort("failed"); };
  await page.route("**/vault/**", blockHub);
  await box.fill(offlineEdit);
  await page.getByRole("button", { name: "Save" }).click();
  // kept, and back to the note as a save that reached the vault goes (the editor isn't left open on an old version)
  await expect(page).toHaveURL(new RegExp(`/n/${orig.id}$`), { timeout: 15_000 });
  await expect(page.getByRole("button", { name: "1 waiting to send" })).toBeVisible({ timeout: 15_000 });

  // Mutate the note on the hub meanwhile
  await api(hub(), "PATCH", `notes/${orig.id}`, { content: hubEdit, force: true });

  // Reconnect -> flusher creates the offline copy beside the original and surfaces Needs you + conflict notice
  await page.unroute("**/vault/**", blockHub);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));

  const needsBtn = page.getByRole("button", { name: "1 needs you" });
  await expect(needsBtn).toBeVisible({ timeout: 30_000 });
  // the note opened to edit again says so, with Compare
  await page.goto(`/v/${VAULT}/n/${orig.id}/edit`);
  await expect(page.getByText(/Your offline edit was saved as a copy, because this note changed meanwhile\./)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("link", { name: "Compare" })).toBeVisible();
  if (action === "Keep mine") await shot(page, "t679-22-copy-notice");

  // Verify the offline copy exists beside the original
  const before = await under(`${folder}/`);
  const copy = before.find((n) => n.id !== orig.id && n.path.startsWith(`${folder}/${name} (offline copy `));
  expect(copy).toBeTruthy();
  expect(textOf(copy)).toBe(offlineEdit);
  createdIds.add(copy!.id);

  // Open Compare via Waiting to send -> Needs you -> Compare
  await page.getByRole("button", { name: "1 needs you" }).click();
  const sheet = page.getByRole("dialog", { name: "Waiting to send" });
  await expect(sheet.getByRole("link", { name: "Compare" })).toBeVisible();
  if (action === "Keep mine") await shot(page, "t679-23-needs-you-compare");
  await sheet.getByRole("link", { name: "Compare" }).click();

  // Compare screen displays both differing lines and all three actions
  const diff = page.getByRole("region", { name: "Differences" });
  await expect(diff).toBeVisible({ timeout: 20_000 });
  await expect(diff).toContainText("Line two changed on hub.");
  await expect(diff).toContainText("Line two written offline.");
  if (action === "Keep mine") await shot(page, "t679-24-compare");

  await page.getByRole("button", { name: action }).click();
  await expect(page.getByRole("button", { name: /needs you/ })).toHaveCount(0, { timeout: 20_000 });

  const after = await under(`${folder}/`);
  const origAfter = after.find((n) => n.id === orig.id);
  const copyAfter = after.find((n) => n.id === copy!.id);
  if (action === "Keep mine") {
    expect(textOf(origAfter)).toBe(offlineEdit);
    expect(copyAfter).toBeUndefined();
  } else if (action === "Use theirs") {
    expect(textOf(origAfter)).toBe(hubEdit);
    expect(copyAfter).toBeUndefined();
  } else {
    expect(textOf(origAfter)).toBe(hubEdit);
    expect(textOf(copyAfter)).toBe(offlineEdit);
  }
}

test("offline editor + Conflict Compare: Keep mine, Use theirs, and Keep both cleanly resolve 409 conflicts", async ({ page }) => {
  test.setTimeout(120_000);
  const folder = `CompareE2E${stamp}`;
  createdFolders.add(folder);

  await runConflictFlow(page, folder, "PlanKeepMine", "Keep mine");
  await runConflictFlow(page, folder, "PlanUseTheirs", "Use theirs");
  await runConflictFlow(page, folder, "PlanKeepBoth", "Keep both");
});
