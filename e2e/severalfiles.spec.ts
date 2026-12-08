// An applet of several files (T-476 appletkit; Aaron's yes to call d): a main record and four records beside it in its
// folder, imported by path (`./shelf`, `./books`, `./book-drawer`, `./styles.css`), as an AI writes them through the
// record door. The card lists the files; once allowed, the applet runs with its own parts and CSS; a change to one file
// is a change to the applet, and the card asks again; Vault's list of applets says it is a folder.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "./test";
import { api, hubState, record } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });
const DIR = join(import.meta.dirname, "fixtures/reading");
const frame = (page: Page) => page.frameLocator("iframe.applet-frame:visible");
const src = (f: string) => readFileSync(join(DIR, f), "utf8");

test("an applet of several files: the card lists them, it runs with its own parts and CSS, and a change to one file asks again", async ({ page }) => {
  test.setTimeout(120_000);
  const hub = hubState(), stamp = Date.now().toString(36), base = `Applets/Reading ${stamp}`;
  const made: string[] = [];
  const put = async (args: Record<string, unknown>) => { const r = await record(hub, "create", args) as { id: string; updatedAt?: string }; made.push(r.id); return r; };
  try {
    made.push((await api(hub, "POST", "notes", { path: `Books/Dune ${stamp}`, content: "", metadata: { status: "reading", author: "Frank Herbert" } }) as { id: string }).id);
    const files: Record<string, string> = {};
    for (const [name, ext] of [["books", "tsx"], ["shelf", "tsx"], ["book-drawer", "tsx"], ["styles", "css"]]) files[name] = (await put({ path: `${base}/${name}`, extension: ext, body: src(`${name}.${ext}`) })).id;
    const main = await put({ path: base, extension: "tsx", tags: ["applet"], body: src("main.tsx"), fields: { applet: { contract: 2, id: `reading-${stamp}`, name: `Reading ${stamp}`, glyph: "❧",
      access: [{ vault: "here", allow: [{ path: "Books/", verbs: ["read", "create", "update"] }] }] }, needs: 13 } });

    await page.goto(`/v/kitchen/a/${main.id}`);
    await page.getByRole("button", { name: "Show details" }).click();
    await expect(page.getByText("Has 4 files of its own in its folder: books, shelf, book-drawer, styles.css")).toBeVisible();
    await page.getByRole("button", { name: "Allow" }).click();
    // it runs: its own part (the shelf) lists the book; its own drawer opens, drawn with its own CSS (the byline)
    await frame(page).getByText(`Dune ${stamp}`).click();
    const byline = frame(page).locator(".rd-byline");
    await expect(byline).toHaveText("Frank Herbert");
    expect(await byline.evaluate((el) => getComputedStyle(el).fontStyle)).toBe("italic");

    // a change to one file (as an AI makes it), while the applet is open, is a change to the applet: the version allowed
    // keeps running, a line says a new one is ready (T-625), and its card names the file that changed (not the main
    // record's last writer)
    const shelf = await api(hub, "GET", `notes/${files.shelf}`) as { updatedAt: string };
    await record(hub, "update", { id: files.shelf, if_updated_at: shelf.updatedAt, body: src("shelf.tsx").replace("Nothing on this shelf.", "This shelf is empty.") });
    await page.getByRole("status").filter({ hasText: /A new version of Reading .* is ready/ }).getByRole("button", { name: "Review" }).click({ timeout: 20_000 });
    await expect(page.getByText(/changed since you allowed it/)).toBeVisible();
    await expect(page.getByText(/Its file shelf changed/)).toBeVisible();

    // Vault's list of applets says it is a folder
    await page.goto("/vault?vault=kitchen");
    await page.frameLocator("iframe.applet-frame:visible").getByRole("button", { name: /Applets/ }).first().click();
    await expect(frame(page).getByText(/4 files of its own: books, shelf, book-drawer, styles\.css/)).toBeVisible();
  } finally {
    for (const id of made.reverse()) await api(hub, "DELETE", `notes/${id}`).catch(() => {});
  }
});
