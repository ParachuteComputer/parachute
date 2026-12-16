// The recorder as a person meets it (Aaron, 11-22: "the voice recording experience was a bit more fluid in the old Uni
// app"; T-804: Pause/Resume & tab/screen continuity): one tap on an applet's record button and it records, as the Uni
// app's microphone does; Pause holds the clock and waveform, Resume continues the same recording, and Send sends (even
// directly from paused). Another tab in front keeps a computer's browser recording; a phone's browser going to the
// background stops it and keeps it; navigating to another screen inside
// Parachute docks it in the shell's RecordingLine with Pause/Resume, Return, and Send; Cancel throws it away and lets
// the microphone go. Journal's voice entry on the hub alone, with Chromium's fake microphone (docs/design/KEYRING.md).
import { expect, test } from "./test";
import { api, hubState, record, VAULT } from "./hub";
import { appletRecord } from "./applets.ts";

test.use({ storageState: "e2e/.signed-in.json", launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] } });

import { entries, journal, micOpen, now, started, voiced } from "./voiceHelpers";

let made: string[] = [];
test.beforeEach(async () => { made = [(await record(hubState(), "create", appletRecord("journal"))).id]; });
test.afterEach(async () => { for (const r of await entries()) made.push(r.id); for (const id of made) await api(hubState(), "DELETE", `notes/${id}`).catch(() => {}); });

test("one tap records at once, with its time and shape; Send sends it", async ({ page }) => {
  const rec = await journal(page);
  const tapped = await now(page);
  await rec.click();
  const sheet = page.getByRole("dialog", { name: "Recording for Journal" });
  // recording, with no second tap: the recorder runs within a moment of the tap (the Uni app's microphone, the same)
  await expect(sheet.getByRole("timer")).toContainText("Recording");
  await expect.poll(() => started(page)).toBeGreaterThan(0);
  expect((await started(page)) - tapped).toBeLessThan(1500);
  await expect(sheet.locator("svg.record-shape rect").first()).toBeAttached();
  await expect(sheet.getByRole("timer")).toContainText("0:01", { timeout: 6000 });
  await sheet.getByRole("button", { name: "Send" }).click();
  await expect(sheet).toBeHidden();
  await expect.poll(async () => (await voiced()).length, { timeout: 15_000 }).toBe(1);
  expect(await micOpen(page)).toBe(false);
});

test("on a phone's browser the app going to the background stops it and keeps it: Send still sends what was recorded", async ({ page }) => {
  const rec = await journal(page);
  await rec.click();
  const sheet = page.getByRole("dialog", { name: "Recording for Journal" });
  await expect(sheet.getByRole("timer")).toContainText("0:01", { timeout: 6000 });
  // the screen locks, or another app comes to the front
  await page.evaluate(() => { Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true }); document.dispatchEvent(new Event("visibilitychange")); });
  await expect(sheet.getByRole("timer")).toContainText("Recorded");
  await expect(sheet).toContainText("Stopped when Parachute went to the background. What was recorded is here.");
  expect(await micOpen(page)).toBe(false);
  await page.evaluate(() => { Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true }); document.dispatchEvent(new Event("visibilitychange")); });
  await sheet.getByRole("button", { name: "Send" }).click();
  await expect(sheet).toBeHidden();
  await expect.poll(async () => (await voiced()).length, { timeout: 15_000 }).toBe(1);
});

// a computer's browser (T-804: Aaron narrating while he looks at a site in another tab)
test.describe("in a computer's browser", () => {
  test.use({ userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36" });
  test("another tab in front keeps it recording, and Send sends what was recorded", async ({ page }) => {
    const rec = await journal(page);
    await rec.click();
    const sheet = page.getByRole("dialog", { name: "Recording for Journal" });
    await expect(sheet.getByRole("timer")).toContainText("0:01", { timeout: 6000 });
    // switching to another browser tab on desktop does not kill the recording
    await page.evaluate(() => { Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true }); document.dispatchEvent(new Event("visibilitychange")); });
    await page.waitForTimeout(1500);
    await expect(sheet.getByRole("timer")).toContainText("Recording");
    expect(await micOpen(page)).toBe(true);
    await page.evaluate(() => { Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true }); document.dispatchEvent(new Event("visibilitychange")); });
    await expect(sheet.getByRole("timer")).toContainText(/Recording 0:0[2-9]/, { timeout: 6000 });
    await sheet.getByRole("button", { name: "Send" }).click();
    await expect(sheet).toBeHidden();
    await expect.poll(async () => (await voiced()).length, { timeout: 15_000 }).toBe(1);
    expect(await micOpen(page)).toBe(false);
  });
});

test("Pause freezes clock and waveform, Resume continues the same recording, and Send delivers combined audio", async ({ page }) => {
  const rec = await journal(page);
  await rec.click();
  const sheet = page.getByRole("dialog", { name: "Recording for Journal" });
  const timer = sheet.getByRole("timer");
  await expect(timer).toContainText("0:02", { timeout: 8000 });
  await sheet.getByRole("button", { name: "Pause" }).click();
  await expect(timer).toContainText("Paused");
  await expect(sheet.getByRole("button", { name: "Resume" })).toBeVisible();
  const pausedClock = (await timer.innerText()).match(/\d+:\d+/)![0];
  const barsAtPause = await sheet.locator("svg.record-shape rect").count();
  await page.waitForTimeout(2200);
  expect((await timer.innerText()).match(/\d+:\d+/)![0]).toBe(pausedClock);
  expect(await sheet.locator("svg.record-shape rect").count()).toBe(barsAtPause);
  await sheet.getByRole("button", { name: "Resume" }).click();
  await expect(timer).toContainText("Recording");
  await expect(timer).toContainText(/Recording 0:0[4-9]/, { timeout: 8000 });
  await sheet.getByRole("button", { name: "Send" }).click();
  await expect(sheet).toBeHidden();
  await expect.poll(async () => (await voiced()).length, { timeout: 15_000 }).toBe(1);
  expect(await micOpen(page)).toBe(false);
});

test("Send directly while paused delivers audio, and Cancel from paused cleans up and releases the mic", async ({ page }) => {
  const rec = await journal(page);
  // 1. Send directly from paused
  await rec.click();
  const sheet = page.getByRole("dialog", { name: "Recording for Journal" });
  await expect(sheet.getByRole("timer")).toContainText("0:01", { timeout: 6000 });
  await sheet.getByRole("button", { name: "Pause" }).click();
  await expect(sheet.getByRole("timer")).toContainText("Paused");
  await sheet.getByRole("button", { name: "Send" }).click();
  await expect(sheet).toBeHidden();
  await expect.poll(async () => (await voiced()).length, { timeout: 15_000 }).toBe(1);
  expect(await micOpen(page)).toBe(false);

  // 2. Cancel directly from paused
  await rec.click();
  await expect(sheet.getByRole("timer")).toContainText("0:01", { timeout: 6000 });
  await sheet.getByRole("button", { name: "Pause" }).click();
  await expect(sheet.getByRole("timer")).toContainText("Paused");
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await expect(sheet).toBeHidden();
  await expect.poll(() => micOpen(page), { timeout: 2000 }).toBe(false);
  expect(await page.evaluate(() => new Promise<number>((res) => { const r = indexedDB.open("parachute.recordings.v1"); r.onsuccess = () => { const q = r.result.transaction("recs").objectStore("recs").count(); q.onsuccess = () => res(q.result); }; }))).toBe(0);
  expect(await voiced()).toHaveLength(1);
});

test("navigating to another screen keeps quick recording live in RecordingLine with Pause/Resume, Return, and Send", async ({ page }) => {
  const rec = await journal(page);
  await rec.click();
  const sheet = page.getByRole("dialog", { name: "Recording for Journal" });
  await expect(sheet.getByRole("timer")).toContainText("0:01", { timeout: 6000 });
  // while on Journal, the shell's RecordingLine does not duplicate the sheet
  const line = page.getByRole("complementary", { name: "Recording" });
  await expect(line).toBeHidden();
  // navigate to Settings via the bar: recording stays live in RecordingLine
  await page.getByRole("navigation", { name: "Bar" }).getByRole("link", { name: /Settings/ }).click();
  await expect(page).toHaveURL(/\/settings/);
  await expect(line).toBeVisible();
  await expect(line).toContainText("Recording");
  await expect(line).toContainText("Journal");
  expect(await micOpen(page)).toBe(true);
  // pause & resume right from RecordingLine
  await line.getByRole("button", { name: "Pause" }).click();
  await expect(line).toContainText("Paused");
  await line.getByRole("button", { name: "Resume" }).click();
  await expect(line).toContainText("Recording");
  // tap Return to jump back to Journal with RecorderSheet still recording
  await line.getByRole("button", { name: "Return" }).click();
  await expect(sheet).toBeVisible();
  await expect(line).toBeHidden();
  await expect(sheet.getByRole("timer")).toContainText("Recording");
  await sheet.getByRole("button", { name: "Send" }).click();
  await expect(sheet).toBeHidden();
  await expect.poll(async () => (await voiced()).length, { timeout: 15_000 }).toBe(1);
  expect(await micOpen(page)).toBe(false);
});

// Aaron, 12-01: "why are we still doing this ten minute thing?" The sheet has no length of its own; the device keeps
// the sound in parts, and the parts of a long entry go to its note while it records, so its words come meanwhile. The
// test build makes a part six seconds (localStorage "parachute.e2e.partSeconds"; ten minutes in the app) so a long
// entry is a few parts in half a minute. Chromium's fake microphone beeps once a second: the quiet between the beeps
// is where a part may end.
test("a long entry: no ten-minute stop; its parts reach its note while it records, a place each in one paragraph", async ({ page }) => {
  test.setTimeout(150_000);
  await page.addInitScript(() => localStorage.setItem("parachute.e2e.partSeconds", "6"));
  const rec = await journal(page);
  await rec.click();
  const sheet = page.getByRole("dialog", { name: "Recording for Journal" });
  const timer = sheet.getByRole("timer");
  await expect(timer).toContainText("Recording");
  // the time is the only number it says: no most, no "of 10:00"
  await expect(timer).not.toContainText("of");
  // while it records: the entry is made, and the parts that are whole are on it, each with its number
  const atts = async () => {
    const [n] = await voiced();
    return n ? (await api(hubState(), "GET", `notes/${n.id}/attachments`) as { metadata?: Record<string, unknown> }[]).map((a) => Number(a.metadata?.segment_index)).sort() : [];
  };
  await expect.poll(atts, { timeout: 40_000 }).toEqual([0, 1]);
  await expect(timer).toContainText("Recording");
  await expect(sheet).toContainText(/(Its words are|It's) going to Journal as you speak\./);
  // nothing to take back once its words are on their way: Send finishes it
  await expect(sheet.getByRole("button", { name: "Cancel" })).toHaveCount(0);
  await expect(timer).toContainText(/0:(1[6-9]|2\d)/, { timeout: 20_000 });
  const said = await timer.innerText();
  await sheet.getByRole("button", { name: "Send" }).click();
  await expect(sheet).toBeHidden({ timeout: 20_000 });
  expect(await micOpen(page)).toBe(false);
  // the last part goes as Send is pressed, then the whole of it as one file (no segment, no words asked of it): one
  // entry, every part's place in order on one line
  type Att = { id: string; path: string; mimeType: string; metadata?: Record<string, unknown> };
  const all = async (): Promise<Att[]> => { const [n] = await voiced(); return n ? await api(hubState(), "GET", `notes/${n.id}/attachments`) as Att[] : []; };
  const oneFile = async () => (await all()).filter((a) => a.metadata?.segment_index === undefined);
  await expect.poll(async () => (await oneFile()).length, { timeout: 30_000, message: said }).toBe(1);
  const [whole] = await oneFile();
  expect(whole.mimeType).toBe("audio/webm");
  expect(whole.metadata?.transcribe_status).toBeUndefined();
  const parts = (await atts()).filter((i) => !Number.isNaN(i));
  expect(parts.length, said).toBeGreaterThanOrEqual(3);
  expect(parts).toEqual(parts.map((_p, i) => i));
  const [note] = (await api(hubState(), "GET", `notes?path_prefix=${encodeURIComponent("Journal/")}&include_content=true&include_metadata=true&limit=100`) as { id: string; content?: string; updatedAt?: string; metadata?: Record<string, unknown> }[]).filter((r) => r.metadata?.transcribe_stub === true);
  const body = note.content ?? "";
  const place = /_Transcri(?:pt pending|ption unavailable) \(part (\d+)\)\._/g;
  expect([...body.matchAll(place)].map((m) => Number(m[1]))).toEqual(parts.map((i) => i + 1));
  expect(body.trim()).not.toContain("\n");
  // the one file is the whole recording: it decodes to as long as the time the sheet said
  const r = await fetch(`${hubState().origin}/vault/${VAULT}/api/storage/${whole.path}`, { headers: { authorization: `Bearer ${hubState().token}` } });
  const bytes = [...new Uint8Array(await r.arrayBuffer())];
  const decoded = await page.evaluate(async (b) => (await new AudioContext().decodeAudioData(new Uint8Array(b).buffer)).duration, bytes);
  const clock = said.match(/(\d+):(\d+)/)!;
  expect(Math.abs(decoded - (Number(clock[1]) * 60 + Number(clock[2])))).toBeLessThan(3);
  // the words come in (the hub's transcriber, stood in for here: this hub has none): then the parts come off the
  // record, and the note keeps one file and its words in one paragraph
  await api(hubState(), "PATCH", `notes/${note.id}`, { content: body.replace(place, (_m, n) => `words of part ${n}`), if_updated_at: note.updatedAt });
  await expect.poll(async () => (await all()).map((a) => a.path), { timeout: 20_000 }).toEqual([whole.path]);
  const [after] = (await api(hubState(), "GET", `notes?path_prefix=${encodeURIComponent("Journal/")}&include_content=true&include_metadata=true&limit=100`) as { content?: string; metadata?: Record<string, unknown> }[]).filter((x) => x.metadata?.transcribe_stub === true);
  expect(after.content).toBe(parts.map((i) => `words of part ${i + 1}`).join(" "));
  // nothing left on the device: it is in the vault
  expect(await page.evaluate(() => new Promise<number>((res) => { const r = indexedDB.open("parachute.recordings.v1"); r.onsuccess = () => { const q = r.result.transaction("recs").objectStore("recs").count(); q.onsuccess = () => res(q.result); }; }))).toBe(0);
});

// A long entry whose last send fails (the hub refuses the upload once, after Send): nothing is lost. The sheet gives it
// back with Send again, which goes on onto the same note from where it stopped, and ends as one file.
test("a long entry whose send fails after Send comes back with Send again, which finishes it on the same note", async ({ page }) => {
  test.setTimeout(150_000);
  await page.addInitScript(() => localStorage.setItem("parachute.e2e.partSeconds", "6"));
  const rec = await journal(page);
  await rec.click();
  const sheet = page.getByRole("dialog", { name: "Recording for Journal" });
  await expect(sheet).toContainText(/(Its words are|It's) going to Journal as you speak\./, { timeout: 40_000 });
  await expect(sheet.getByRole("timer")).toContainText(/0:1[3-9]/, { timeout: 20_000 });
  // from now on the hub refuses what is uploaded
  await page.route("**/api/storage/upload", (r) => r.fulfill({ status: 403, body: JSON.stringify({ error: "refused" }) }));
  await sheet.getByRole("button", { name: "Send" }).click();
  const kept = page.getByRole("dialog", { name: "Kept recording for Journal" });
  await expect(kept).toContainText("Part of it is on its note; the rest is kept here.", { timeout: 30_000 });
  const [note] = await voiced();
  const before = (await api(hubState(), "GET", `notes/${note.id}/attachments`) as unknown[]).length;
  await page.unroute("**/api/storage/upload");
  await kept.getByRole("button", { name: "Send again" }).click();
  await expect(kept).toBeHidden({ timeout: 30_000 });
  // the same note, the rest of its parts and then the one file on it
  expect(await voiced()).toHaveLength(1);
  type Att = { path: string; metadata?: Record<string, unknown> };
  const atts = await api(hubState(), "GET", `notes/${note.id}/attachments`) as Att[];
  expect(atts.length).toBeGreaterThan(before);
  expect(atts.filter((x) => x.metadata?.segment_index === undefined)).toHaveLength(1);
  expect(await page.evaluate(() => new Promise<number>((res) => { const r = indexedDB.open("parachute.recordings.v1"); r.onsuccess = () => { const q = r.result.transaction("recs").objectStore("recs").count(); q.onsuccess = () => res(q.result); }; }))).toBe(0);
});

// The page goes while a long entry records, after its first parts reached the note (a reload, a crash): what was heard
// is kept, and Journal's screen gives it back with Send again, which finishes it on that same note as one file.
test("a long entry whose page goes mid-recording comes back with Send again onto the note its parts reached", async ({ page }) => {
  test.setTimeout(150_000);
  await page.addInitScript(() => localStorage.setItem("parachute.e2e.partSeconds", "6"));
  const rec = await journal(page);
  await rec.click();
  const sheet = page.getByRole("dialog", { name: "Recording for Journal" });
  await expect(sheet).toContainText(/(Its words are|It's) going to Journal as you speak\./, { timeout: 40_000 });
  // (its note is made and its first part attached just after the sheet says so: waited for, not read once)
  await expect.poll(async () => (await voiced()).length, { timeout: 15_000 }).toBe(1);
  const [note] = await voiced();
  await page.reload();
  await journal(page);
  const kept = page.getByRole("dialog", { name: "Kept recording for Journal" });
  await expect(kept).toContainText("Part of it is on its note", { timeout: 30_000 });
  await kept.getByRole("button", { name: "Send again" }).click();
  await expect(kept).toBeHidden({ timeout: 30_000 });
  expect((await voiced()).map((n) => n.id)).toEqual([note.id]);
  type Att = { metadata?: Record<string, unknown> };
  expect((await api(hubState(), "GET", `notes/${note.id}/attachments`) as Att[]).filter((x) => x.metadata?.segment_index === undefined)).toHaveLength(1);
});

test("Cancel throws it away and lets the microphone go; nothing reaches the applet", async ({ page }) => {
  const rec = await journal(page);
  await rec.click();
  const sheet = page.getByRole("dialog", { name: "Recording for Journal" });
  await expect(sheet.getByRole("timer")).toContainText("Recording");
  await expect.poll(() => micOpen(page)).toBe(true);
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await expect(sheet).toBeHidden();
  // let go within a moment (the device's recorder hands over its last piece first)
  await expect.poll(() => micOpen(page), { timeout: 2000 }).toBe(false);
  await page.waitForTimeout(1500);
  // and nothing is left on the device
  expect(await page.evaluate(() => new Promise<number>((res) => { const r = indexedDB.open("parachute.recordings.v1"); r.onsuccess = () => { const q = r.result.transaction("recs").objectStore("recs").count(); q.onsuccess = () => res(q.result); }; }))).toBe(0);
  expect(await voiced()).toHaveLength(0);
});

test("a tap is a click at once: the shell and an applet's frame leave out the double tap's wait (Android's webview held each click ~300 ms)", async ({ page }) => {
  const rec = await journal(page);
  await expect(rec).toBeVisible();
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).touchAction)).toBe("manipulation");
  const applet = await page.locator("iframe.applet-frame:visible").elementHandle().then((h) => h!.contentFrame());
  expect(await applet!.evaluate(() => getComputedStyle(document.documentElement).touchAction)).toBe("manipulation");
});

// Aaron, 11-23: "I can't scroll ... while I'm recording". The recorder rests at the foot of the screen, beside the
// applet, not over it: a journal longer than the screen still scrolls under a finger while it records.
test.describe("on a phone 390 wide", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("the journal scrolls under a finger while the recorder records; Send still sends", async ({ page }) => {
    const stamp = Date.now().toString(36);
    for (let i = 0; i < 14; i++) made.push((await api(hubState(), "POST", "notes", { path: `Journal/2026/11-${String(2 + i).padStart(2, "0")}/07-15 Morning ${i} ${stamp}`, tags: ["journal"], content: `Morning ${i} ${stamp}. ${"The beds, the frost, the light on the fence. ".repeat(4)}` })).id);
    const rec = await journal(page);
    const app = page.frameLocator("iframe.applet-frame:visible");
    const entry = app.getByRole("article", { name: /Entry at/ }).filter({ hasText: `Morning 13 ${stamp}` });
    await expect(entry).toBeVisible();
    await rec.click();
    const sheet = page.getByRole("dialog", { name: "Recording for Journal" });
    await expect(sheet.getByRole("timer")).toContainText("Recording");
    await page.waitForTimeout(600);
    const top = (await sheet.boundingBox())!.y;
    const cdp = await page.context().newCDPSession(page);
    const before = (await entry.boundingBox())!.y;
    // a finger above the recorder pushes the journal up, to the older days below
    await expect(async () => {
      const y = top - 60;
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 195, y }] });
      for (let i = 1; i <= 12; i++) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 195, y: y - (300 * i) / 12 }] }); await page.waitForTimeout(16); }
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      expect((await entry.boundingBox())?.y ?? 9999, "the journal moved under the finger").toBeLessThan(before - 100);
    }).toPass({ intervals: [300, 600], timeout: 8000 });
    await cdp.detach();
    await expect(sheet.getByRole("timer")).toContainText("Recording");
    await sheet.getByRole("button", { name: "Send" }).click();
    await expect(sheet).toBeHidden();
    await expect.poll(async () => (await voiced()).length, { timeout: 15_000 }).toBe(1);
  });
});
