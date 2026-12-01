// The long recorder in a browser (docs/design/RECORDER.md; Aaron, 12-01: "a really good voice recorder … doesnt lead to
// things being dropped"): Parachute's own Recorder on the web build, with Chromium's fake microphone, the browser's
// real MediaRecorder and IndexedDB, and a real hub. One tap records and the app says so on its own line; Stop keeps it
// and Send carries it to the vault in numbered parts; a page that dies mid-recording loses nothing.
import { expect, test } from "./test";
import type { Page } from "@playwright/test";
import { api, hubState, VAULT } from "./hub";
import { ui } from "./helpers";

test.use({ storageState: "e2e/.signed-in.json", launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] } });

type Note = { id: string; path: string; content?: string; tags?: string[]; metadata?: Record<string, unknown> };
const kept = async () => (await api(hubState(), "GET", `notes?path_prefix=${encodeURIComponent("Recordings/")}&include_content=true&include_metadata=true&limit=50`)) as Note[];
// a recording takes its seconds, and a send its upload
test.beforeEach(() => { test.setTimeout(120_000); });
test.afterEach(async () => { for (const n of await kept()) await api(hubState(), "DELETE", `notes/${n.id}`).catch(() => {}); });

async function recorder(page: Page) {
  await page.goto(`/v/${VAULT}/a/parachute:recorder`);
  const app = page.frameLocator("iframe.applet-frame:visible");
  await expect(app.getByRole("heading", { name: "Recorder" })).toBeVisible({ timeout: 30_000 });
  return app;
}
const seconds = (clock: string) => clock.trim().split(":").map(Number).reduce((a, n) => a * 60 + n, 0);

test("one tap records with its time and shape, and the app says so on its own line; Stop keeps it; Send carries it to the vault in numbered parts", async ({ page }) => {
  const app = await recorder(page);
  await app.getByRole("button", { name: "Record", exact: true }).click();
  const timer = app.getByRole("timer");
  await expect(timer).toHaveText("0:02", { timeout: 15_000 });
  await expect(app.locator("svg.rec-shape rect").first()).toBeAttached();
  // in a browser it says what it can't do
  await expect(app.getByText("Keep Parachute in front while it records")).toBeVisible();
  // the shell's own line, outside the applet's frame
  const line = page.getByRole("complementary", { name: "Recording" });
  await expect(line).toContainText("Recording");
  await expect(line.getByRole("button", { name: "Stop" })).toBeVisible();

  await app.getByRole("button", { name: "Stop", exact: true }).click();
  const open = app.getByRole("dialog");
  await expect(open).toBeVisible();
  await expect(line.getByRole("button", { name: "Stop" })).toBeHidden();
  await expect(open).toContainText("On this device");
  // it plays from this device
  await expect(open.locator("audio")).toHaveAttribute("src", /^blob:/);

  await open.getByRole("textbox", { name: "Name" }).fill("Bee course");
  await open.getByRole("textbox", { name: "Tags" }).fill("talk, Bee Course");
  await open.getByRole("button", { name: "Send to your vault" }).click();
  await expect(open.getByRole("button", { name: "Open its note" })).toBeVisible({ timeout: 30_000 });

  const notes = await kept();
  expect(notes).toHaveLength(1);
  expect(notes[0].path).toMatch(/^Recordings\/\d{4}\/\d\d-\d\d\/\d\d-\d\d Bee course$/);
  expect(notes[0].tags).toEqual(expect.arrayContaining(["talk", "bee-course"]));
  expect(notes[0].content).toContain("# Bee course");
  expect(notes[0].metadata).toMatchObject({ source: "voice", transcribe_stub: true });
  const atts = (await api(hubState(), "GET", `notes/${notes[0].id}/attachments`)) as { path: string; mimeType: string; metadata?: Record<string, unknown> }[];
  expect(atts).toHaveLength(1);
  expect(atts[0].mimeType).toBe("audio/webm");
  expect(atts[0].metadata).toMatchObject({ segment_index: 0 });
  expect(["pending", "failed", "done"]).toContain(atts[0].metadata?.transcribe_status);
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
  await app.getByRole("button", { name: "Record", exact: true }).click();
  await expect(app.getByRole("timer")).toHaveText("0:04", { timeout: 20_000 });
  // no Stop: the page is thrown away as a crash or a closed tab would
  await page.reload();
  const again = page.frameLocator("iframe.applet-frame:visible");
  await expect(again.getByRole("heading", { name: "Recorder" })).toBeVisible({ timeout: 30_000 });
  const row = again.getByRole("button", { name: /Recording \d{4}/ });
  await expect(row).toContainText("Recovered: the app closed while it recorded", { timeout: 15_000 });
  // nothing is recording now, and nothing says it is
  await expect(page.getByRole("complementary", { name: "Recording" })).toBeHidden();
  await expect(again.getByRole("button", { name: "Record", exact: true })).toBeVisible();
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

test("it goes on while another screen is open, and Pause holds the time; Stop on the app's line keeps it for Recorder's list", async ({ page }) => {
  const app = await recorder(page);
  await app.getByRole("button", { name: "Record", exact: true }).click();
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
  await ui(page).getByRole("list", { name: "From Parachute" }).getByRole("link", { name: /^Recorder\b/ }).first().click();
  const back = page.frameLocator("iframe.applet-frame:visible");
  await expect(back.getByRole("button", { name: /Recording \d{4}/ })).toContainText("On this device");
});
