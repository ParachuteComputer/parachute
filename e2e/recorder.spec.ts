// The long recorder in a browser (docs/design/RECORDER.md; Aaron, 12-01: "a really good voice recorder … doesnt lead to
// things being dropped"): Capture's long recording (Parachute's own Recorder until T-582) on the web build, with Chromium's fake microphone, the browser's
// real MediaRecorder and IndexedDB, and a real hub. One tap records and the app says so on its own line; Stop keeps it
// and Send carries it to the vault in numbered parts; a page that dies mid-recording loses nothing.
import { expect, test } from "./test";
import type { Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { api, hubState, VAULT } from "./hub";
import { ui } from "./helpers";

// RECORDER_VOICE_WAV: a WAV the fake microphone plays (in a loop) instead of its beep, for the long run's transcript
test.use({ storageState: "e2e/.signed-in.json", launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
  ...(process.env.RECORDER_VOICE_WAV ? [`--use-file-for-fake-audio-capture=${process.env.RECORDER_VOICE_WAV}`] : [])] } });

type Note = { id: string; path: string; content?: string; tags?: string[]; metadata?: Record<string, unknown> };
const kept = async () => (await api(hubState(), "GET", `notes?path_prefix=${encodeURIComponent("Recordings/")}&include_content=true&include_metadata=true&limit=50`)) as Note[];
// a recording takes its seconds, and a send its upload
test.beforeEach(() => { test.setTimeout(120_000); });
test.afterEach(async () => { for (const n of await kept()) await api(hubState(), "DELETE", `notes/${n.id}`).catch(() => {}); });

async function recorder(page: Page) {
  await page.goto(`/v/${VAULT}/a/parachute:capture`);
  const app = page.frameLocator("iframe.applet-frame:visible");
  await expect(app.getByRole("heading", { name: "Capture", exact: true })).toBeVisible({ timeout: 30_000 });
  return app;
}
const RECORD = { name: /^Long recording/ };
const seconds = (clock: string) => clock.trim().split(":").map(Number).reduce((a, n) => a * 60 + n, 0);

test("one tap records with its time and shape, and the app says so on its own line; Stop keeps it; Send carries it to the vault in numbered parts", async ({ page }) => {
  const app = await recorder(page);
  await app.getByRole("button", RECORD).click();
  const timer = app.getByRole("timer");
  await expect(timer).toHaveText("0:02", { timeout: 15_000 });
  await expect(app.locator("svg.rec-shape rect").first()).toBeAttached();
  // in a browser it says what it can't do
  await expect(app.getByText("Keep Parachute in front while it records")).toBeVisible();
  // the shell's own line, outside the applet's frame
  const line = page.getByRole("complementary", { name: "Recording" });
  await expect(line).toContainText("Recording");
  await expect(line.getByRole("button", { name: "Stop" })).toBeVisible();
  // the line keeps its room with the keyboard up too (T-683): the frame's foot meets it, not under it
  const viewport = page.viewportSize()!;
  await page.setViewportSize({ width: viewport.width, height: Math.round(viewport.height * 0.5) });
  await page.evaluate(() => document.documentElement.classList.add("keyboard-up"));
  const band = () => page.evaluate(() => {
    const frame = [...document.querySelectorAll<HTMLElement>("iframe.applet-frame:not(.applet-frame-sized)")].find((el) => el.getClientRects().length > 0 && !el.closest("[data-kept-hidden], [hidden]"))!;
    return document.querySelector(".recording-line")!.getBoundingClientRect().top - frame.getBoundingClientRect().bottom;
  });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight), "the page doesn't scroll").toBeLessThanOrEqual(0);
  await expect.poll(band, "the frame reaches the recording line").toBeLessThanOrEqual(2);
  expect(await band(), "and doesn't run under it").toBeGreaterThanOrEqual(-1);
  await page.evaluate(() => document.documentElement.classList.remove("keyboard-up"));
  await page.setViewportSize(viewport);

  await app.getByRole("button", { name: "Stop", exact: true }).click();
  const open = app.getByRole("dialog");
  await expect(open).toBeVisible();
  await expect(line.getByRole("button", { name: "Stop" })).toBeHidden();
  await expect(open).toContainText("On this device");
  // it plays from this device
  await expect(open.locator("audio")).toHaveAttribute("src", /^blob:/);

  await open.getByRole("textbox", { name: "Name" }).fill("Bee course");
  await open.getByRole("button", { name: "Send to your vault" }).click();
  await expect(open.getByRole("button", { name: "Open its note" })).toBeVisible({ timeout: 30_000 });

  const notes = await kept();
  expect(notes).toHaveLength(1);
  expect(notes[0].path).toMatch(/^Recordings\/\d{4}\/\d\d-\d\d\/\d\d-\d\d Bee course$/);
  // typed as the applet's record says its notes are (`opens`), so Vault lists recordings as a table
  expect(notes[0].tags).toContain("recording");
  expect(notes[0].content).toContain("# Bee course");
  // its words asked for only of a hub that can transcribe (T-701: one that says it can't is told so, not asked)
  const info = await (await fetch(`${hubState().origin}/vault/${VAULT}/api/vault`, { headers: { authorization: `Bearer ${hubState().token}` } })).json() as { transcription?: { enabled?: boolean; available?: boolean } };
  if (info.transcription?.enabled === false || info.transcription?.available === false) expect(notes[0].content).not.toMatch(/_Transcript pending/);
  else expect(notes[0].metadata).toMatchObject({ source: "voice", transcribe_stub: true });
  const atts = (await api(hubState(), "GET", `notes/${notes[0].id}/attachments`)) as { path: string; mimeType: string; metadata?: Record<string, unknown> }[];
  expect(atts).toHaveLength(1);
  expect(atts[0].mimeType).toBe("audio/webm");
  // one part: one file, with no part number (its words in the hub's plain place, not "(part 1)")
  expect(atts[0].metadata?.segment_index).toBeUndefined();
  expect(notes[0].content).not.toMatch(/\(part 1\)/);
  // (a hub may transcribe a sound it wasn't asked about: core 0.8 does, and with no engine marks it failed)
  expect(["pending", "failed", "done", undefined]).toContain(atts[0].metadata?.transcribe_status);
  // the bytes in the vault are the sound that was recorded: a WebM file
  const stored = await fetch(`${hubState().origin}/vault/${VAULT}/api/storage/${atts[0].path}`, { headers: { authorization: `Bearer ${hubState().token}` } });
  const bytes = new Uint8Array(await stored.arrayBuffer());
  expect([...bytes.slice(0, 4)]).toEqual([0x1a, 0x45, 0xdf, 0xa3]);
  expect(bytes.byteLength).toBeGreaterThan(1500);
  // it stays on this device until removed, and says where it is
  await page.keyboard.press("Escape");
  await expect(app.getByRole("button", { name: /Bee course/ })).toContainText("sent");
});

test("the page dies mid-recording: on the next open the recording is there, recovered, with what was heard", async ({ page }) => {
  const app = await recorder(page);
  await app.getByRole("button", RECORD).click();
  await expect(app.getByRole("timer")).toHaveText("0:04", { timeout: 20_000 });
  // no Stop: the page is thrown away as a crash or a closed tab would
  await page.reload();
  const again = page.frameLocator("iframe.applet-frame:visible");
  await expect(again.getByRole("heading", { name: "Capture", exact: true })).toBeVisible({ timeout: 30_000 });
  const row = again.getByRole("button", { name: /Recording \d{4}/ });
  await expect(row).toContainText("Recovered: it was cut off while recording", { timeout: 15_000 });
  // nothing is recording now, and nothing says it is
  await expect(page.getByRole("complementary", { name: "Recording" })).toBeHidden();
  await expect(again.getByRole("button", RECORD)).toBeVisible();
  await row.click();
  const open = again.getByRole("dialog");
  // at least the four seconds seen on the clock, less the one being written when it died
  const said = (await open.locator(".rec-facts").first().innerText()).match(/^(\d+) s/);
  expect(Number(said?.[1])).toBeGreaterThanOrEqual(3);
  // what was heard plays: the browser reads it as sound of about that length
  const audio = open.locator("audio");
  await expect(audio).toHaveAttribute("src", /^blob:/);
  await expect.poll(() => audio.evaluate((a: HTMLAudioElement) => a.readyState), { timeout: 15_000 }).toBeGreaterThanOrEqual(1);
  expect(await audio.evaluate((a: HTMLAudioElement) => a.error)).toBeNull();
});

test("it goes on while another screen is open, and Pause holds the time; Stop on the app's line keeps it for Capture's list", async ({ page }) => {
  const app = await recorder(page);
  await app.getByRole("button", RECORD).click();
  await expect(app.getByRole("timer")).toHaveText("0:01", { timeout: 15_000 });
  // another screen, by the bar (a page loaded afresh would be a new page: the test above)
  await page.getByRole("navigation", { name: "Bar" }).getByRole("link", { name: "Settings" }).click();
  await expect(page).toHaveURL(/\/settings/);
  const line = page.getByRole("complementary", { name: "Recording" });
  await expect(line).toContainText("Recording");
  await expect.poll(async () => seconds((await line.getByRole("timer").innerText()).replace(/[^\d:]/g, ""))).toBeGreaterThanOrEqual(3);
  await line.getByRole("button", { name: "Pause" }).click();
  await expect(line).toContainText("Paused");
  const at = (await line.getByRole("timer").innerText()).replace(/[^\d:]/g, "");
  await page.waitForTimeout(2500);
  expect((await line.getByRole("timer").innerText()).replace(/[^\d:]/g, "")).toBe(at);
  await line.getByRole("button", { name: "Resume" }).click();
  await expect(line).toContainText("Recording");
  await line.getByRole("button", { name: "Stop" }).click();
  await expect(line).toContainText("The recording is kept");
  await page.getByRole("navigation", { name: "Bar" }).getByRole("link", { name: "Applets" }).click();
  await ui(page).getByRole("list", { name: "From Parachute" }).getByRole("link", { name: /^Capture\b/ }).first().click();
  const back = page.frameLocator("iframe.applet-frame:visible");
  await expect(back.getByRole("button", { name: /Recording \d{4}/ })).toContainText("On this device");
});

test("a second tab of the same browser leaves a recording going in the first alone: not recovered, not removable; the first keeps all of it", async ({ page, context }) => {
  const app = await recorder(page);
  await app.getByRole("button", RECORD).click();
  await expect(app.getByRole("timer")).toHaveText("0:03", { timeout: 15_000 });
  // the second tab: the same IndexedDB, and the browser's own Web Locks say the first holds it
  const other = await context.newPage();
  const two = await recorder(other);
  const row = two.getByRole("button", { name: /Recording \d{4}/ });
  await expect(row).toContainText("Recording now", { timeout: 15_000 });
  await expect(row).not.toContainText("Recovered");
  await row.click();
  const open = two.getByRole("dialog");
  await expect(open).toContainText("Recording now");
  await expect(open.getByRole("button", { name: /Send|Remove/ })).toHaveCount(0);
  await other.close();
  // the first tab goes on, and its Stop keeps the whole time (nothing of it was taken or cut by the second)
  await expect.poll(async () => seconds(await app.getByRole("timer").innerText()), { timeout: 15_000 }).toBeGreaterThanOrEqual(6);
  await app.getByRole("button", { name: "Stop", exact: true }).click();
  const kept = app.getByRole("dialog");
  await expect(kept).toContainText("On this device");
  const said = (await kept.locator(".rec-facts").first().innerText()).match(/^(\d+) s/);
  expect(Number(said?.[1])).toBeGreaterThanOrEqual(6);
  await expect.poll(() => kept.locator("audio").evaluate((a: HTMLAudioElement) => a.readyState), { timeout: 15_000 }).toBeGreaterThanOrEqual(1);
  expect(await kept.locator("audio").evaluate((a: HTMLAudioElement) => a.error)).toBeNull();
});

// The proof run, not part of the suite: RECORDER_LONG_MINUTES=20 RECORDER_LONG_OUT=<folder> (and RECORDER_VOICE_WAV for
// words). It records that long in the browser, sends it, and writes what the vault holds into the folder: each part's
// file (for ffprobe) and the note.
test("a long recording in the browser: a new part every ten minutes, and all of it reaches the vault", async ({ page }) => {
  const minutes = Number(process.env.RECORDER_LONG_MINUTES ?? 0);
  test.skip(!minutes, "set RECORDER_LONG_MINUTES (20 for the proof)");
  test.setTimeout((minutes + 20) * 60_000);
  const out = process.env.RECORDER_LONG_OUT ?? "test-results/recorder-long";
  mkdirSync(out, { recursive: true });
  const log: string[] = [];
  const say = (l: string) => { log.push(`${new Date().toISOString().slice(11, 19)} ${l}`); writeFileSync(join(out, "run.log"), `${log.join("\n")}\n`); };
  const app = await recorder(page);
  await app.getByRole("button", RECORD).click();
  const timer = app.getByRole("timer");
  await expect(timer).toHaveText("0:01", { timeout: 20_000 });
  const t0 = Date.now();
  for (let m = 1; m <= minutes; m++) {
    await page.waitForTimeout(60_000 - ((Date.now() - t0) % 60_000));
    say(`after ${Math.round((Date.now() - t0) / 1000)} s the recorder says ${await timer.innerText()}`);
  }
  const elapsed = (Date.now() - t0) / 1000 + 1;
  const said = seconds(await timer.innerText());
  await page.screenshot({ path: join(out, "recording.png") });
  await app.getByRole("button", { name: "Stop", exact: true }).click();
  const open = app.getByRole("dialog");
  await expect(open).toBeVisible({ timeout: 30_000 });
  say(`stopped at ${said} s after ${Math.round(elapsed)} s: ${(await open.locator(".rec-facts").first().innerText()).replace(/\s+/g, " ")}`);
  // it counted the time that passed, within a few seconds
  expect(Math.abs(said - elapsed)).toBeLessThan(6);
  await open.getByRole("textbox", { name: "Name" }).fill("Bee course in the browser");
  await open.getByRole("button", { name: "Send to your vault" }).click();
  await expect(open.getByRole("button", { name: "Open its note" })).toBeVisible({ timeout: 300_000 });
  await page.screenshot({ path: join(out, "sent.png") });
  const [note] = await kept();
  const atts = (await api(hubState(), "GET", `notes/${note.id}/attachments`)) as { id: string; path: string; mimeType: string; metadata?: Record<string, unknown> }[];
  // a part every ten minutes (a recorder's seconds run a hair long, so the last edge may fall just past Stop)
  expect(atts.length).toBeGreaterThanOrEqual(Math.max(1, Math.floor(said / 600)));
  expect(atts.length).toBeLessThanOrEqual(Math.ceil(said / 600));
  expect(atts.map((a) => Number(a.metadata?.segment_index)).sort((a, b) => a - b)).toEqual(atts.map((_a, i) => i));
  for (const a of [...atts].sort((x, y) => Number(x.metadata?.segment_index) - Number(y.metadata?.segment_index))) {
    const r = await fetch(`${hubState().origin}/vault/${VAULT}/api/storage/${a.path}`, { headers: { authorization: `Bearer ${hubState().token}` } });
    const file = `part-${String(a.metadata?.segment_index).padStart(2, "0")}.${a.mimeType.split("/")[1]}`;
    writeFileSync(join(out, file), new Uint8Array(await r.arrayBuffer()));
    say(`in the vault: ${file} from ${a.path}`);
  }
  // the hub's transcriber, where this hub has one: wait for each part's words
  const wait = Number(process.env.RECORDER_LONG_WORDS_MINUTES ?? 0);
  let body = note.content ?? "";
  for (let i = 0; i < wait * 6; i++) {
    body = ((await kept())[0]?.content) ?? "";
    if (!/_Transcript pending/.test(body)) break;
    await page.waitForTimeout(10_000);
  }
  writeFileSync(join(out, "note.md"), body);
  writeFileSync(join(out, "attachments.json"), JSON.stringify((await api(hubState(), "GET", `notes/${note.id}/attachments`)), null, 1));
  say(`the note holds ${body.split(/\s+/).length} words; still waiting for ${(body.match(/_Transcript pending/g) ?? []).length} part(s)`);
});
