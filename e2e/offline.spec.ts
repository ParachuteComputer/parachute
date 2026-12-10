// Offline applets, Phase 0 (T-679). With the hub cut off (every request to it fails, as fetch does offline):
//   - an applet the person allowed, opened with nothing of it kept in the read copies, runs the release this device
//     kept of what it allowed (src/applet/approvedStore.ts), under one quiet line "Offline: using the version you
//     allowed on …" — before, "Parachute can't reach kitchen";
//   - one opened with its reads kept draws them, and its Page says "Offline · as of …" in one quiet line.
import { expect, test, type Page } from "./test";
import { api, hubState, record, VAULT } from "./hub";
import { ui } from "./helpers";
import { appletRecord } from "./applets.ts";

test.use({ storageState: "e2e/.signed-in.json" });

/** WALKTHROUGH_DIR: screenshots of the key screens for the walkthrough (WALKTHROUGH.md), else none. */
const WALK = process.env.WALKTHROUGH_DIR;
const shot = async (page: Page, name: string) => { if (WALK) await page.screenshot({ path: `${WALK}/${name}.png` }); };

test("an allowed applet opens offline: from its kept release when nothing was read, from the kept reads with a quiet line when they are there", async ({ page }) => {
  test.setTimeout(120_000);
  const stamp = Date.now().toString(36);
  const made: string[] = [];
  const note = await record(hubState(), "create", appletRecord("journal"));
  made.push(note.id);
  const entry = await api(hubState(), "POST", "notes", { path: `Journal/2026/12-04/23-50 Late ${stamp}`, tags: ["journal"], content: `Late walk ${stamp} under the stars.` });
  made.push(entry.id);
  const app = page.frameLocator("iframe.applet-frame:visible");
  try {
    // online: allowed once, its entry read (the screen keeps the release; the read cache keeps the reads)
    await page.goto(`/v/${VAULT}?with=vault`);
    await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Journal/ }).click();
    await page.getByRole("button", { name: "Allow" }).click();
    await expect(app.getByText(`Late walk ${stamp} under the stars.`)).toBeVisible({ timeout: 30_000 });
    const address = new URL(page.url()).pathname;
    // the release is written beside the running screen: let it land
    await page.waitForTimeout(1500);

    // the hub goes out of reach
    const hub = hubState().origin;
    await page.route(`${hub}/**`, (route) => route.abort("internetdisconnected"));

    // 1. opened again with its reads kept: they show, and its Page says it is offline, and from when
    await page.goto(address);
    await page.getByRole("button", { name: /^Open Journal/ }).click({ timeout: 20_000 });
    await expect(app.getByText(`Late walk ${stamp} under the stars.`)).toBeVisible({ timeout: 20_000 });
    await expect(app.getByRole("status").filter({ hasText: /^Offline · as of / })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/Parachute can't reach/)).toHaveCount(0);
    await shot(page, "t679-01-kept-reads");

    // 2. with nothing kept of its reads (a device that never read them, a cleared copy): the release this device kept
    // runs, verified, with no read of the hub, and the shell says so once
    await page.goto("/sw.js");
    await page.evaluate(() => new Promise<void>((res) => { const r = indexedDB.deleteDatabase("parachute-reads"); r.onsuccess = r.onerror = r.onblocked = () => res(); }));
    await page.goto(address);
    await expect(page.getByRole("status").filter({ hasText: /^Offline: using the version you allowed on / })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/Parachute can't reach/)).toHaveCount(0);
    await shot(page, "t679-02-kept-release");
    await page.getByRole("button", { name: /^Open Journal/ }).click({ timeout: 20_000 });
    await expect(app.getByRole("heading", { name: "Journal" })).toBeVisible({ timeout: 20_000 });
    await shot(page, "t679-03-kept-release-running");

    // 3. the hub back: the note is read again, and the line goes
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await page.goto(address);
    await page.getByRole("button", { name: /^Open Journal/ }).click({ timeout: 20_000 }).catch(() => {});
    await expect(app.getByText(`Late walk ${stamp} under the stars.`)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/^Offline: using the version/)).toHaveCount(0);
    await expect(app.getByText(/^Offline · as of /)).toHaveCount(0);
    await shot(page, "t679-04-back-online");
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    for (const id of made) await api(hubState(), "DELETE", `notes/${id}`).catch(() => {});
  }
});
