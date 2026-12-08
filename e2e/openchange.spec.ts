// An applet changed while it is open (sims FINDINGS row 12: "After the AI changes a screen, the old one keeps running
// until the person leaves and comes back"). The applet's code is changed on the hub, as the person's AI changes it, while
// the screen stays open: no leaving, no reload. The open screen follows at once: the version allowed keeps running, and
// one line says a new one is ready (T-625); Review shows the card, "Allow this version". While the person has words
// typed in it, the change waits behind a line and their words stay, until the words are gone or they tap "Show it now".
import { expect, test, type Page } from "./test";
import { api, hubState, VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });
const frame = (page: Page) => page.frameLocator("iframe.applet-frame:visible");
const ready = (page: Page) => page.getByRole("status").filter({ hasText: "A new version of Open change is ready" });
/** Review the version waiting, then allow it. */
async function review(page: Page) {
  await ready(page).getByRole("button", { name: "Review" }).click();
  await expect(page.getByText("code changed since you allowed it")).toBeVisible();
  await page.getByRole("button", { name: "Allow this version" }).click();
}
const code = (heading: string) => `<!doctype html>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>body{font:20px/1.5 var(--sans,system-ui);color:var(--text);margin:12px}</style>
<h1>${heading}</h1>
<label>Note <input aria-label="Note"></label>
`;

async function change(id: string, from: string, to: string) {
  const hub = hubState();
  const cur = await api(hub, "GET", `notes?id=${id}`) as { content: string; updatedAt: string };
  expect(cur.content).toContain(from);
  await api(hub, "PATCH", `notes/${id}`, { content: cur.content.replace(from, to), if_updated_at: cur.updatedAt });
}

test("the open applet follows a change to its code at once (a new version waits for review); with words typed in it, the change waits for them", async ({ page }) => {
  const hub = hubState();
  let id = "";
  try {
    ({ id } = await api(hub, "POST", "notes", {
      path: "Applets/Open change", extension: "html", tags: ["applet"], content: code("First version"),
      metadata: { applet: { contract: 2, id: "open-change", name: "Open change", access: [{ vault: "here", allow: [{ path: "OpenChange/", verbs: ["read"] }] }] } },
    }) as { id: string });
    await page.goto(`/v/${VAULT}/a/${id}`);
    await page.getByRole("button", { name: "Allow" }).click();
    await expect(frame(page).getByRole("heading", { name: "First version" })).toBeVisible();

    // changed on the hub while it is open: the old version keeps running, and a line says a new one is ready
    await change(id, "First version", "Second version");
    await expect(ready(page)).toBeVisible({ timeout: 15_000 });
    await expect(frame(page).getByRole("heading", { name: "First version" })).toBeVisible();
    await expect(page.getByText("code changed since you allowed it")).toHaveCount(0);
    await review(page);
    await expect(frame(page).getByRole("heading", { name: "Second version" })).toBeVisible();

    // words typed in it: the next change waits behind a line, and the words stay where they were
    const note = frame(page).getByRole("textbox", { name: "Note" });
    await note.fill("half a thought");
    await change(id, "Second version", "Third version");
    const line = page.getByRole("status").filter({ hasText: "Updates when you're done typing" });
    await expect(line).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(1000);
    await expect(frame(page).getByRole("heading", { name: "Second version" })).toBeVisible();
    await expect(note).toHaveValue("half a thought");
    await expect(ready(page)).toHaveCount(0);
    // the words gone (saved, or cleared): the new version is read then, and waits for review
    await note.fill("");
    await expect(ready(page)).toBeVisible({ timeout: 15_000 });
    await expect(line).toHaveCount(0);
    await review(page);
    await expect(frame(page).getByRole("heading", { name: "Third version" })).toBeVisible();

    // or the person takes it while their words are there: "Show it now"
    await note.fill("another thought");
    await change(id, "Third version", "Fourth version");
    await expect(line).toBeVisible({ timeout: 15_000 });
    await line.getByRole("button", { name: "Show it now" }).click();
    await expect(ready(page)).toBeVisible({ timeout: 15_000 });
    await review(page);
    await expect(frame(page).getByRole("heading", { name: "Fourth version" })).toBeVisible();

    // the new version's frame starts with nothing typed: the next change is read at once, with no typing line
    await change(id, "Fourth version", "Fifth version");
    await expect(ready(page)).toBeVisible({ timeout: 15_000 });
    await expect(line).toHaveCount(0);
  } finally {
    if (id) await api(hub, "DELETE", `notes/${id}`).catch(() => {});
  }
});
