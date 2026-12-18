// Capture as a configurable mode-based entry space (T-568, T-593), on the real hub in the web build:
//   1. Default capture lands in Inbox/ as one markdown note.
//   2. Picking Journal before/while typing or recording lands directly in Journal/YYYY/MM-DD/... with tag `journal`
//      (always one note per entry — never appending, never a Filed/ shadow copy).
//   3. Picking a saved Inbox note afterward (from the confirmation line or the recent list) and routing it to
//      Brainstorming moves that single note cleanly to Brainstorming/... with tag `brainstorm` (no duplicate in Inbox/).
//   4. Adding a custom mode (Essays -> Essays/, tag `essay`) persists in Parachute/Settings/Capture and works immediately.
//   5. Backwards-compatible legacy Settings/Capture (folder/type/tag) migrates cleanly to Parachute/Settings/Capture, manual Move to… / Make it a…, and offline queuing.
import { expect, test, type Page } from "./test";
import { api, defineType, hubState, VAULT } from "./hub";

// Screenshots for the walkthrough only when WALKTHROUGH_DIR is set:
//   default: 390x844 phone; WALKTHROUGH_DESKTOP=1: 1280x800 desktop; WALKTHROUGH_DAYLIGHT=1: 1600x1000 Daylight.
const WALK = process.env.WALKTHROUGH_DIR;
const DESKTOP = !!process.env.WALKTHROUGH_DESKTOP;
const DAYLIGHT = !!process.env.WALKTHROUGH_DAYLIGHT;
test.use({
  storageState: "e2e/.signed-in.json",
  launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
  ...(WALK
    ? DAYLIGHT
      ? { viewport: { width: 1600, height: 1000 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 }
      : DESKTOP
        ? { viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 }
        : { viewport: { width: 390, height: 844 } }
    : {}),
});
const shot = async (page: Page, name: string) => {
  if (!WALK) return;
  await page.waitForTimeout(500);
  const suffix = DAYLIGHT ? "-daylight" : DESKTOP ? "-desktop" : "-phone";
  await page.screenshot({ path: `${WALK}/${name}${suffix}.png` });
};

type Row = { id: string; path: string; body?: string; content?: string; tags?: string[]; types?: string[]; metadata?: Record<string, unknown>; fields?: Record<string, unknown> };
const hub = () => hubState();
const at = `/v/${VAULT}/a/parachute%3Acapture`;
const frame = (page: Page) => page.frameLocator("iframe.applet-frame:visible");
const names = (r: Row | undefined) => [...(r?.tags ?? []), ...(r?.types ?? [])];
const textOf = (r: Row | undefined) => r?.body ?? r?.content;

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
const byPath = async (path: string): Promise<Row | undefined> => {
  const d = await door();
  const q = d === "records"
    ? `records?path=${encodeURIComponent(path)}&include_body=true`
    : `notes?path=${encodeURIComponent(path)}&include_content=true&include_metadata=true`;
  const raw = await api(hub(), "GET", q) as Row[] | { records?: Row[] };
  const rows = Array.isArray(raw) ? raw : (raw.records ?? []);
  return rows[0];
};
const createRec = async (o: { path: string; body: string; fields?: Record<string, unknown>; tags?: string[]; types?: string[] }) => {
  const d = await door();
  if (d === "records") return api(hub(), "POST", "records", o) as Promise<Row>;
  return api(hub(), "POST", "notes", { path: o.path, content: o.body, ...(o.fields ? { metadata: o.fields } : {}), ...(o.tags || o.types ? { tags: [...(o.types ?? []), ...(o.tags ?? [])] } : {}) }) as Promise<Row>;
};
const deleteRec = async (id: string) => {
  const d = await door();
  await api(hub(), "DELETE", `${d}/${id}`).catch(() => {});
};
const clearSettings = async () => {
  for (const r of await under("Parachute/Settings/")) if (r.path === "Parachute/Settings/Capture") await deleteRec(r.id);
  for (const r of await under("Settings/")) if (r.path === "Settings/Capture") await deleteRec(r.id);
};

let stamp = "";
const made = new Set<string>();
test.beforeEach(async ({ page }) => {
  stamp = Date.now().toString(36);
  await clearSettings();
  if (DAYLIGHT) await page.addInitScript(() => { try { localStorage.setItem("parachute.screen.v1", "daylight"); } catch { /* none */ } });
});
test.afterEach(async () => {
  for (const p of ["Inbox/", "Journal/", "Work/", "Brainstorming/", "Essays/", "Ideas/", "Projects/", "Meetings/"]) {
    for (const r of await under(p)) {
      if (r.path.includes(stamp) || (textOf(r) ?? "").includes(stamp) || made.has(r.id)) await deleteRec(r.id);
    }
  }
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

test("1. default capture lands in Inbox/ as one markdown note; its settings note is written on the first run, with the four starter modes (T-734)", async ({ page }) => {
  const app = await open(page);
  await expect(app.getByRole("button", { name: "Capture mode: Inbox" })).toBeVisible();
  await shot(page, "01-inbox-default");
  await capture(page, `Ask about rye flour ${stamp}`);
  await expect(app.getByRole("status").filter({ hasText: "Saved to Inbox." })).toBeVisible();
  const r = await byPath(`Inbox/Ask about rye flour ${stamp}`);
  expect(textOf(r)).toBe(`Ask about rye flour ${stamp}`);
  expect(names(r).filter((n) => n !== "capture")).toEqual([]);
  // written by itself on the first run, in the person's own vault this device writes without asking, so they and their
  // AI can read and change it: the four starter modes, Inbox the default (never the legacy place)
  // (written in the background after the first read finds none: waited for)
  const capture_ = async () => (await under("Parachute/Settings/")).filter((x) => x.path === "Parachute/Settings/Capture");
  await expect.poll(async () => (await capture_()).length).toBe(1);
  const kept = await capture_();
  const f = (kept[0].fields ?? kept[0].metadata ?? {}) as { defaultMode?: string; modes?: string[] };
  // (each mode is kept as one line, its id first: applets/capture/modes.tsx encodeMode)
  expect([f.defaultMode, f.modes?.map((m) => String(m).split(/\s*[|·]\s*|\s+/)[0])]).toEqual(["inbox", ["inbox", "journal", "work-log", "brainstorming"]]);
  expect((await under("Settings/")).filter((x) => x.path === "Settings/Capture")).toEqual([]);
});

test("2. picking Journal before/while typing or recording lands directly in Journal/YYYY/MM-DD/... with tag journal (one note per entry) and persists for the sitting", async ({ page }) => {
  const app = await open(page);
  await app.getByRole("textbox", { name: "Write it down" }).fill(`Frost on the orchard grass ${stamp}`);
  // Pick Journal while half-typed
  await app.getByRole("button", { name: "Capture mode: Inbox" }).click();
  const sheet = app.getByRole("dialog", { name: "Capture mode" });
  await expect(sheet).toBeVisible();
  await shot(page, "02-mode-picker");
  await sheet.getByRole("button", { name: /Journal/ }).click();
  await expect(app.getByRole("button", { name: "Capture mode: Journal" })).toBeVisible();
  await app.getByRole("button", { name: "Save" }).click();
  await expect(app.getByRole("textbox", { name: "Write it down" })).toHaveValue("");
  await expect(app.getByRole("status").filter({ hasText: "Saved to Journal." })).toBeVisible();

  // Sitting persistence: second entry lands in Journal without re-picking, as its own separate note
  await capture(page, `Afternoon tea by the stove ${stamp}`);
  const journalRows = (await under("Journal/")).filter((r) => r.path.includes(stamp));
  expect(journalRows).toHaveLength(2);
  for (const row of journalRows) {
    expect(row.path).toMatch(/^Journal\/\d{4}\/\d{2}-\d{2}\//);
    expect(names(row)).toContain("journal");
  }
  await shot(page, "03-journal-active");

  // Voice recording while switching mode back to Work log mid-recording
  await app.getByRole("button", { name: "Say it: record a voice note" }).click();
  const recSheet = page.getByRole("dialog", { name: "Recording for Capture" });
  await expect(recSheet.getByRole("timer")).toContainText("Recording");
  await app.getByRole("button", { name: "Capture mode: Journal" }).click();
  await app.getByRole("dialog", { name: "Capture mode" }).getByRole("button", { name: /Work log/ }).click();
  await expect(app.getByRole("button", { name: "Capture mode: Work log" })).toBeVisible();
  await page.waitForTimeout(1200);
  await recSheet.getByRole("button", { name: "Send" }).click();
  await expect(app.getByText(/Saved \d+ s of voice to Work log\./)).toBeVisible({ timeout: 30_000 });
  const voiceRec = (await under("Work/")).find((r) => r.path.startsWith("Work/Voice note ") && names(r).includes("work-log"));
  expect(voiceRec, "voice note routed to Work/ while recording").toBeTruthy();
  made.add(voiceRec!.id);
  const d = await door();
  const files = await api(hub(), "GET", `${d}/${voiceRec!.id}/attachments`) as unknown[];
  expect(files.length).toBeGreaterThan(0);

  // Fresh open resets to default mode (Inbox)
  await page.reload();
  await expect(app.getByRole("button", { name: "Capture mode: Inbox" })).toBeVisible({ timeout: 30_000 });
});

test("3. routing a saved Inbox note afterward to Brainstorming moves that single note cleanly with tag brainstorm and leaves no duplicate in Inbox/", async ({ page }) => {
  const app = await open(page);
  await capture(page, `Solar greenhouse idea ${stamp}`);
  const original = await byPath(`Inbox/Solar greenhouse idea ${stamp}`);
  expect(original).toBeTruthy();
  made.add(original!.id);

  // Re-route right from the list row's 1-tap mode button
  await app.getByRole("button", { name: `Move Solar greenhouse idea ${stamp} to mode` }).click();
  const routeSheet = app.getByRole("dialog", { name: `Solar greenhouse idea ${stamp}` });
  await expect(routeSheet).toBeVisible();
  await shot(page, "04-route-after-save");
  await routeSheet.getByRole("button", { name: /Brainstorming/ }).click();

  await expect.poll(async () => (await byPath(`Brainstorming/Solar greenhouse idea ${stamp}`))?.id).toBe(original!.id);
  // (the tag swap is a second write after the move)
  await expect.poll(async () => names(await byPath(`Brainstorming/Solar greenhouse idea ${stamp}`))).toContain("brainstorm");
  expect(await byPath(`Inbox/Solar greenhouse idea ${stamp}`)).toBeUndefined();
});

test("4. adding a custom mode (Essays -> Essays/, tag essay) persists in Parachute/Settings/Capture and works immediately", async ({ page }) => {
  const app = await open(page);
  await app.getByRole("button", { name: "Capture mode: Inbox" }).click();
  await app.getByRole("dialog", { name: "Capture mode" }).getByRole("button", { name: "+ Add mode" }).click();
  const addSheet = app.getByRole("dialog", { name: "Add mode" });
  await addSheet.getByLabel("Name").fill("Essays");
  await addSheet.getByLabel("Folder").fill("Essays/");
  await addSheet.getByLabel("Tags").fill("essay");
  await shot(page, "05-add-mode");
  await addSheet.getByRole("button", { name: "Add mode" }).click();

  await expect(app.getByRole("button", { name: "Capture mode: Essays" })).toBeVisible();
  await capture(page, `Notes on calm software ${stamp}`);
  await expect(app.getByRole("status").filter({ hasText: "Saved to Essays." })).toBeVisible();
  const essay = await byPath(`Essays/Notes on calm software ${stamp}`);
  expect(essay).toBeTruthy();
  expect(names(essay)).toContain("essay");

  const s = await byPath("Parachute/Settings/Capture");
  expect(textOf(s)).toMatch(/^# Capture settings/);
  expect(textOf(s)).toContain("Essays");
  expect(await byPath("Settings/Capture")).toBeUndefined();

  // Reload: custom mode persists in Parachute/Settings/Capture
  await page.reload();
  await expect(app.getByRole("button", { name: "Capture mode: Inbox" })).toBeVisible({ timeout: 30_000 });
  await app.getByRole("button", { name: "Capture mode: Inbox" }).click();
  await expect(app.getByRole("dialog", { name: "Capture mode" }).getByRole("button", { name: /Essays/ })).toBeVisible();
});

test("legacy Settings/Capture (folder/type/tag) is preserved as the default mode and migrates to Parachute/Settings/Capture on save", async ({ page }) => {
  const s = await createRec({ path: "Settings/Capture", body: "# Capture settings", fields: { folder: "Ideas/", chips: ["task"], put: true, type: "task", tag: `v${stamp}` } });
  made.add(s.id);
  const app = await open(page);
  await expect(app.getByRole("button", { name: "Capture mode: Ideas" })).toBeVisible();
  await capture(page, `Sketch the shed ${stamp}`);
  await expect.poll(async () => names(await byPath(`Ideas/Sketch the shed ${stamp}`))).toEqual(expect.arrayContaining(["task", `v${stamp}`]));

  // Adding a mode migrates the settings cleanly to Parachute/Settings/Capture without losing the legacy Ideas mode
  await app.getByRole("button", { name: "Capture mode: Ideas" }).click();
  await app.getByRole("dialog", { name: "Capture mode" }).getByRole("button", { name: "+ Add mode" }).click();
  const addSheet = app.getByRole("dialog", { name: "Add mode" });
  await addSheet.getByLabel("Name").fill("Essays");
  await addSheet.getByLabel("Folder").fill("Essays/");
  await addSheet.getByLabel("Tags").fill("essay");
  await addSheet.getByRole("button", { name: "Add mode" }).click();
  await expect(app.getByRole("button", { name: "Capture mode: Essays" })).toBeVisible();
  await expect.poll(async () => textOf(await byPath("Parachute/Settings/Capture"))).toContain("Ideas");
  expect(textOf(await byPath("Parachute/Settings/Capture"))).toContain("Essays");
});

test("manual Move to… (rename) and Make it a… remain available in the capture sheet", async ({ page }) => {
  // "book" a type whatever ran before: a spec run earlier (severalfiles') can leave it a plain tag, which the hub
  // won't take as a type (422 tag_kind), so this test held only when it ran first (T-684)
  await defineType("book", { kind: "type" });
  const rye = await createRec({ path: `Inbox/rye ${stamp}`, body: "rye flour from the mill" });
  const book = await createRec({ path: `Inbox/The Overstory ${stamp}`, body: "a book to read" });
  made.add(rye.id); made.add(book.id);
  const app = await open(page);
  await app.getByRole("button", { name: `Move rye ${stamp} to mode` }).click();
  const sheet = app.getByRole("dialog", { name: `rye ${stamp}` });
  await sheet.getByRole("button", { name: "Move to…" }).click();
  await sheet.getByRole("textbox", { name: "Folder" }).fill("Projects");
  await sheet.getByRole("textbox", { name: "Name" }).fill(`Rye flour ${stamp}`);
  await sheet.getByRole("button", { name: "Move it" }).click();
  await expect(app.getByText("Moved to Projects.")).toBeVisible();
  await expect.poll(async () => (await byPath(`Projects/Rye flour ${stamp}`))?.id).toBe(rye.id);

  await app.getByRole("button", { name: `Move The Overstory ${stamp} to mode` }).click();
  const sheet2 = app.getByRole("dialog", { name: `The Overstory ${stamp}` });
  await sheet2.getByRole("button", { name: "Make it a…" }).click();
  await sheet2.getByRole("group", { name: "Its type" }).getByRole("button", { name: "Book" }).click();
  await expect(app.getByText("Now a book.")).toBeVisible();
  await expect.poll(async () => names(await byPath(`Inbox/The Overstory ${stamp}`))).toContain("book");
});

test("offline: queues immediately on the outbox, clears the box, shows Waiting, and goes when the device is back", async ({ page }) => {
  const app = await open(page);
  // the list read through before the device goes offline (one cut off midway says why, as it should: not this test's)
  await expect(app.getByRole("status").filter({ hasText: "Reading…" })).toHaveCount(0, { timeout: 20_000 });
  await page.context().setOffline(true);
  await app.getByRole("textbox", { name: "Write it down" }).fill(`Written on the train ${stamp}`);
  await app.getByRole("button", { name: "Save" }).click();
  await expect(app.getByRole("textbox", { name: "Write it down" })).toHaveValue("", { timeout: 20_000 });
  await expect(app.getByRole("region", { name: "Waiting" }).getByText(`Written on the train ${stamp}`)).toBeVisible({ timeout: 20_000 });
  await expect(app.getByText(/Kept on this device\. It goes to your vault when it can be reached\./).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /1 waiting to send/ })).toBeVisible({ timeout: 15_000 });
  await expect(app.getByText(/502|api\/notes|Failed to fetch/)).toHaveCount(0);
  await expect(page.getByText(/502|api\/notes|Failed to fetch/)).toHaveCount(0);
  await page.context().setOffline(false);
  await expect(app.getByRole("region", { name: "Waiting" })).toHaveCount(0, { timeout: 30_000 });
  await expect.poll(async () => textOf(await byPath(`Inbox/Written on the train ${stamp}`)), { timeout: 30_000 }).toBe(`Written on the train ${stamp}`);
});

// T-701 A1a: before recording, Capture says what the hub says about transcription (core's `transcription` in
// GET /api/vault: absent on older hubs, `{ enabled: false }` with no engine, as on these test hubs); and a recording the
// hub transcribes window by window says how far it has got.
test("transcription: the line before recording follows the hub, and a long recording says how far its words have got", async ({ page }) => {
  const h = hub();
  const info = await (await fetch(`${h.origin}/vault/${VAULT}/api/vault`, { headers: { authorization: `Bearer ${h.token}` } })).json() as { transcription?: { enabled?: boolean } };
  const app = await open(page);
  const line = app.getByText(/Recordings are still saved\./);
  if (info.transcription?.enabled === false) {
    await expect(line.first()).toHaveText("This Parachute can't transcribe right now. Recordings are still saved.");
  } else {
    await expect(app.getByRole("button", { name: /Say it/ })).toBeVisible();
    await expect(line).toHaveCount(0);
  }
  await shot(page, "t701-01-notice");

  // a recording's note whose sound the hub is transcribing in windows. These hubs have no engine (core marks the sound
  // failed at once), so the hub's answer for this one note's attachments is given the metadata core 0.9.1 writes as
  // it goes; the rest (the shell reading it, the frame, Capture) is the real thing
  const fd = new FormData();
  fd.append("file", new Blob([new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0, 2, 0, 0])], { type: "audio/ogg" }), "talk.ogg");
  const up = await fetch(`${h.origin}/vault/${VAULT}/api/storage/upload`, { method: "POST", headers: { authorization: `Bearer ${h.token}` }, body: fd });
  expect(up.ok).toBe(true);
  const { path } = await up.json() as { path: string };
  const rec = await createRec({ path: `Inbox/Long talk ${stamp}`, body: `# Long talk ${stamp}\n\n_Transcript pending._` });
  made.add(rec.id);
  await api(h, "POST", `notes/${rec.id}/attachments`, { path, mimeType: "audio/ogg" });
  await page.route(new RegExp(`/api/(notes|records)/${rec.id}/attachments`), async (route) => {
    const res = await route.fetch();
    const list = await res.json() as { metadata?: Record<string, unknown> }[];
    await route.fulfill({ response: res, json: list.map((a) => ({ ...a, metadata: { ...a.metadata, transcribe_status: "transcribing", transcribe_progress: { done: 4, of: 9 } } })) });
  });
  await page.goto(`${at}?record=${rec.id}`);
  const drawer = frame(page).getByRole("dialog");
  await expect(drawer.getByText("Transcribing 4 of 9…")).toBeVisible({ timeout: 30_000 });
  await shot(page, "t701-02-progress");
});

// T-701 A2: default Inbox omits `transcription` on audio attach; a custom Capture mode with "Ask for speakers" on
// sends `transcription: { diarize: true }` on audio attach and round-trips through Parachute/Settings/Capture.
test("speakers hint: default Inbox omits transcription on audio attach; custom mode with Ask for speakers sends transcription.diarize: true", async ({ page }) => {
  const attachBodies: Record<string, unknown>[] = [];
  await page.route(/\/api\/(?:notes|records)\/[^/]+\/attachments$/, async (route) => {
    const req = route.request();
    if (req.method() === "POST") {
      try { attachBodies.push(JSON.parse(req.postData() ?? "{}") as Record<string, unknown>); } catch { /* ignore */ }
    }
    await route.continue();
  });

  const app = await open(page);
  const inboxBefore = new Set((await under("Inbox/")).map((r) => r.id));

  // 1. Default Inbox voice note: omits `transcription` completely
  await app.getByRole("button", { name: "Say it: record a voice note" }).click();
  const recSheet1 = page.getByRole("dialog", { name: "Recording for Capture" });
  await expect(recSheet1.getByRole("timer")).toContainText("Recording");
  await page.waitForTimeout(1000);
  await recSheet1.getByRole("button", { name: "Send" }).click();
  await expect(app.getByText(/Saved \d+ s of voice to Inbox\./)).toBeVisible({ timeout: 30_000 });
  expect(attachBodies.length).toBeGreaterThanOrEqual(1);
  expect("transcription" in attachBodies[attachBodies.length - 1]).toBe(false);
  for (const r of await under("Inbox/")) if (!inboxBefore.has(r.id)) made.add(r.id);

  // 2. Create custom Meeting mode with "Ask for speakers" enabled
  await app.getByRole("button", { name: "Capture mode: Inbox" }).click();
  await app.getByRole("dialog", { name: "Capture mode" }).getByRole("button", { name: "+ Add mode" }).click();
  const addSheet = app.getByRole("dialog", { name: "Add mode" });
  await addSheet.getByLabel("Name").fill("Meeting");
  await addSheet.getByLabel("Folder").fill("Meetings/");
  await addSheet.getByLabel("Tags").fill("meeting");
  const speakersBtn = addSheet.getByRole("switch", { name: /Ask for speakers/ });
  await expect(speakersBtn).toHaveAttribute("aria-checked", "false");
  await speakersBtn.click();
  await expect(speakersBtn).toHaveAttribute("aria-checked", "true");
  await shot(page, "t701a2-01-ask-for-speakers");
  await addSheet.getByRole("button", { name: "Add mode" }).click();
  await expect(app.getByRole("button", { name: "Capture mode: Meeting" })).toBeVisible();

  const settingsRec = await byPath("Parachute/Settings/Capture");
  expect(textOf(settingsRec)).toContain("ask for speakers");

  // 3. Record voice note in Meeting mode: sends `transcription: { diarize: true }`
  const beforeMeetingAttach = attachBodies.length;
  const meetingsBefore = new Set((await under("Meetings/")).map((r) => r.id));
  await app.getByRole("button", { name: "Say it: record a voice note" }).click();
  const recSheet2 = page.getByRole("dialog", { name: "Recording for Capture" });
  await expect(recSheet2.getByRole("timer")).toContainText("Recording");
  await page.waitForTimeout(1000);
  await recSheet2.getByRole("button", { name: "Send" }).click();
  await expect(app.getByText(/Saved \d+ s of voice to Meeting\./)).toBeVisible({ timeout: 30_000 });
  await shot(page, "t701a2-02-saved-to-meeting");
  expect(attachBodies.length).toBeGreaterThan(beforeMeetingAttach);
  expect(attachBodies[attachBodies.length - 1]).toMatchObject({ transcription: { diarize: true } });
  for (const r of await under("Meetings/")) if (!meetingsBefore.has(r.id)) made.add(r.id);
});

// T-700 P0-1: a voice note whose sound the vault refuses (a 413 here; a 409 is said the same way) is never lost. It
// stays on the device at the foot of Capture's screen, across a reload, and the toast says why in plain words (no
// request line, no JSON). Send again lands the sound on the same note, with its speakers hint, and Capture files it in
// the mode it was made for.
test("a voice note the vault refuses stays on the device (across a reload); Send again lands it and files it in its mode", async ({ page }) => {
  test.setTimeout(150_000);
  const attachBodies: Record<string, unknown>[] = [];
  let refuse = true;
  await page.route(/\/api\/(?:notes|records)\/[^/]+\/attachments$/, async (route) => {
    const req = route.request();
    if (req.method() !== "POST") return route.continue();
    if (refuse) return route.fulfill({ status: 413, contentType: "application/json", body: JSON.stringify({ error: "payload_too_large", message: "the file is over this vault's limit" }) });
    try { attachBodies.push(JSON.parse(req.postData() ?? "{}") as Record<string, unknown>); } catch { /* ignore */ }
    return route.continue();
  });
  const app = await open(page);
  // a mode of its own that asks for speakers (Meetings/)
  await app.getByRole("button", { name: "Capture mode: Inbox" }).click();
  await app.getByRole("dialog", { name: "Capture mode" }).getByRole("button", { name: "+ Add mode" }).click();
  const addSheet = app.getByRole("dialog", { name: "Add mode" });
  await addSheet.getByLabel("Name").fill("Meeting");
  await addSheet.getByLabel("Folder").fill("Meetings/");
  await addSheet.getByLabel("Tags").fill("meeting");
  await addSheet.getByRole("switch", { name: /Ask for speakers/ }).click();
  await addSheet.getByRole("button", { name: "Add mode" }).click();
  await expect(app.getByRole("button", { name: "Capture mode: Meeting" })).toBeVisible();
  const meetingsBefore = new Set((await under("Meetings/")).map((r) => r.id));
  const inboxBefore = new Set((await under("Inbox/")).map((r) => r.id));

  await app.getByRole("button", { name: "Say it: record a voice note" }).click();
  const recSheet = page.getByRole("dialog", { name: "Recording for Capture" });
  await expect(recSheet.getByRole("timer")).toContainText("Recording");
  await page.waitForTimeout(1200);
  await recSheet.getByRole("button", { name: "Send" }).click();
  // said plainly, and kept
  const toastLine = app.locator(".pa-toast-error");
  await expect(toastLine).toContainText("Not sent: the recording is too big for your vault to take.", { timeout: 30_000 });
  await expect(toastLine).toContainText("kept on this device");
  expect(await toastLine.textContent()).not.toMatch(/POST|\/api\/|\{/);
  const kept = page.getByRole("dialog", { name: "Kept recording for Capture" });
  await expect(kept.getByRole("button", { name: "Send again" })).toBeVisible({ timeout: 30_000 });
  await shot(page, "t700-01-refused-kept");
  const fresh = (await under("Inbox/")).filter((r) => !inboxBefore.has(r.id));
  expect(fresh).toHaveLength(1);
  const note = fresh[0];
  made.add(note.id);

  // a reload: still kept, still Send again
  await page.reload();
  await expect(frame(page).getByRole("textbox", { name: "Write it down" })).toBeVisible({ timeout: 30_000 });
  await expect(kept.getByRole("button", { name: "Send again" })).toBeVisible({ timeout: 30_000 });

  // the vault takes it now
  refuse = false;
  await kept.getByRole("button", { name: "Send again" }).click();
  await expect(kept).toBeHidden({ timeout: 30_000 });
  await expect(frame(page).getByText(/Saved \d+ s of voice to Meeting\./)).toBeVisible({ timeout: 30_000 });
  await shot(page, "t700-02-sent-again-filed");
  // the speakers hint went with the sound, and the note is filed in Meetings/, not left in Inbox/
  expect(attachBodies.length).toBeGreaterThanOrEqual(1);
  expect(attachBodies[0]).toMatchObject({ transcription: { diarize: true } });
  await expect.poll(async () => (await under("Meetings/")).filter((r) => !meetingsBefore.has(r.id)).map((r) => r.id), { timeout: 15_000 }).toEqual([note.id]);
  expect((await under("Inbox/")).some((r) => r.id === note.id)).toBe(false);
  const d = await door();
  expect((await api(hub(), "GET", `${d}/${note.id}/attachments`) as unknown[]).length).toBeGreaterThan(0);
  // nothing left on the device
  expect(await page.evaluate(() => new Promise<number>((res) => { const r = indexedDB.open("parachute.recordings.v1"); r.onsuccess = () => { const q = r.result.transaction("recs").objectStore("recs").count(); q.onsuccess = () => res(q.result); }; }))).toBe(0);
});

// T-700 P0-1: a short voice note whose vault is out of reach (a 503) is kept for later at once, as before: the outbox
// takes it (not the kept-recording sheet as well), and it lands when the vault is back, with no speakers hint asked.
test("a voice note whose vault is out of reach (503) waits in the outbox and lands when it is back", async ({ page }) => {
  test.setTimeout(150_000);
  const attachBodies: Record<string, unknown>[] = [];
  let outage = true;
  await page.route(/\/api\/(?:notes|records)\/[^/]+\/attachments$/, async (route) => {
    const req = route.request();
    if (req.method() !== "POST") return route.continue();
    if (outage) return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "unavailable" }) });
    try { attachBodies.push(JSON.parse(req.postData() ?? "{}") as Record<string, unknown>); } catch { /* ignore */ }
    return route.continue();
  });
  const app = await open(page);
  const inboxBefore = new Set((await under("Inbox/")).map((r) => r.id));
  await app.getByRole("button", { name: "Say it: record a voice note" }).click();
  const recSheet = page.getByRole("dialog", { name: "Recording for Capture" });
  await expect(recSheet.getByRole("timer")).toContainText("Recording");
  await page.waitForTimeout(1200);
  const sent = Date.now();
  await recSheet.getByRole("button", { name: "Send" }).click();
  await expect(app.getByText("Saved to Inbox. The recording is kept on this device and goes to your vault when it can be reached.")).toBeVisible({ timeout: 30_000 });
  // at once, as when its bytes went up in one: not after minutes of tries
  expect(Date.now() - sent).toBeLessThan(20_000);
  await expect(page.getByRole("button", { name: /1 waiting to send/ })).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(1500);
  await expect(page.getByRole("dialog", { name: "Kept recording for Capture" })).toHaveCount(0);
  const fresh = (await under("Inbox/")).filter((r) => !inboxBefore.has(r.id));
  expect(fresh).toHaveLength(1);
  made.add(fresh[0].id);
  // back: the outbox sends it
  outage = false;
  await page.context().setOffline(true);
  await page.context().setOffline(false);
  const d = await door();
  await expect.poll(async () => (await api(hub(), "GET", `${d}/${fresh[0].id}/attachments`) as unknown[]).length, { timeout: 60_000 }).toBeGreaterThan(0);
  expect(attachBodies.length).toBeGreaterThanOrEqual(1);
  expect("transcription" in attachBodies[attachBodies.length - 1]).toBe(false);
});

// T-685: a mode's tag that is a type in this vault (a morning `journal` on a vault where journal is a type) goes as a
// type: the hub refuses a type among tags (422 tag_kind), and the morning entry was lost to it. The mode editor says so.
test("a mode's tag that is a type in this vault is saved as its type, and the mode editor says it will be", async ({ page }) => {
  test.skip((await door()) !== "records", "only a hub with the record door separates types from tags");
  const kind = `dawn${stamp}`;
  expect((await defineType(kind, { kind: "type" })).ok).toBe(true);
  const s = await createRec({ path: "Parachute/Settings/Capture", body: "# Capture settings", fields: { defaultMode: "inbox", modes: ["inbox | Inbox | Inbox/", `dawn | Dawn | Journal/ | #${kind} #morning`] } });
  made.add(s.id);
  const app = await open(page);
  await app.getByRole("button", { name: "Capture mode: Inbox" }).click();
  const dawnBtn = app.getByRole("dialog", { name: "Capture mode" }).getByRole("button", { name: /Dawn/ });
  await expect(dawnBtn).toContainText(kind);
  await expect(dawnBtn).not.toContainText(`#${kind}`);
  await dawnBtn.click();
  await expect(app.getByRole("button", { name: "Capture mode: Dawn" })).toBeVisible();
  await capture(page, `Sunrise over the ridge ${stamp}`);
  await expect(app.getByRole("status").filter({ hasText: "Saved to Dawn." })).toBeVisible();
  const row = await byPath(`Journal/Sunrise over the ridge ${stamp}`);
  expect(row?.types ?? []).toContain(kind);
  expect(row?.tags ?? []).not.toContain(kind);
  expect(names(row)).toContain("morning");

  // the editor: a tag typed that is a type here is named as one, and kept as the mode's type
  await app.getByRole("button", { name: "Capture mode: Dawn" }).click();
  await app.getByRole("dialog", { name: "Capture mode" }).getByRole("button", { name: "+ Add mode" }).click();
  const addSheet = app.getByRole("dialog", { name: "Add mode" });
  await addSheet.getByLabel("Name").fill("Dusk");
  await addSheet.getByLabel("Folder").fill("Journal/");
  await addSheet.getByLabel("Tags").fill(`${kind}, evening`);
  await expect(addSheet.getByText(`${kind} is a type in this vault — it will be saved as a type.`)).toBeVisible();
  await shot(page, "06-tag-is-a-type");
  await addSheet.getByRole("button", { name: "Add mode" }).click();
  await expect(app.getByRole("button", { name: "Capture mode: Dusk" })).toBeVisible();
  const duskLine = async () => {
    const r = await byPath("Parachute/Settings/Capture");
    const modes = ((r?.fields ?? r?.metadata)?.modes ?? []) as string[];
    return modes.find((m) => m.includes("Dusk")) ?? "";
  };
  await expect.poll(duskLine).toContain("Dusk");
  expect(await duskLine()).not.toContain(`#${kind}`);
});
