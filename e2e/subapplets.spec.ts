// Composition (T-721 Phase 3, docs/SUB-APPLETS.md, docs/design/EMBED.md "An applet in a page"), on a real hub:
// a sub-applet by its path (Applets/Reading/Stats is Reading's), listed under its parent and never pinned; and that
// applet in another page's embed, its own sealed frame with its own card, where a tap in it opens Reading.
import { expect, test, type Page } from "./test";
import { api, hubState, VAULT } from "./hub";
import { ui } from "./helpers";

test.use({ storageState: "e2e/.signed-in.json" });

const home = (method: string, path: string, body?: unknown) => api(hubState(), method, path, body, VAULT);
const host = (page: Page) => page.frameLocator("iframe.applet-frame:visible");
const embed = (page: Page, name: string) => page.frameLocator(`iframe.embed-frame[title="${name}"]`);
const tag = Date.now().toString(36);
const manifest = (id: string, name: string) => ({ contract: 2, id: `${id}-${tag}`, name, glyph: "◇", access: [{ vault: "here", allow: [{ path: "Recipes/", verbs: ["read"] }] }] });

async function setUp(made: string[]) {
  const reading = await home("POST", "notes", { path: `Applets/Reading ${tag}`, extension: "tsx", tags: ["applet"], metadata: { applet: manifest("reading", `Reading ${tag}`) },
    content: `export default function Reading() { return <main><h1>Reading</h1></main>; }` });
  made.push(reading.id);
  const stats = await home("POST", "notes", { path: `Applets/Reading ${tag}/Stats`, extension: "tsx", tags: ["applet"], metadata: { applet: manifest("stats", `Stats ${tag}`), app: ["open"] },
    content: `import { app } from "parachute";\nexport default function Stats() { return <main><h1>Stats</h1><button onClick={() => void app.open(${JSON.stringify(`/v/${VAULT}/a/${reading.id}`)})}>Open Reading</button></main>; }` });
  made.push(stats.id);
  const page = await home("POST", "notes", { path: `Applets/Page ${tag}`, extension: "tsx", tags: ["applet"], metadata: { applet: manifest("page", "Home"), embeds: [{ name: "stats", record: stats.id }] },
    content: `export default function Page() { return <main><h1>Home</h1></main>; }` });
  made.push(page.id);
  return { reading: reading.id as string, stats: stats.id as string, page: page.id as string };
}
const tearDown = async (made: string[]) => { for (const id of made.reverse()) await home("DELETE", `notes/${id}`).catch(() => {}); };

test("a sub-applet is listed under its parent with no Pin, and runs in another page's embed, where a tap in it opens its parent", async ({ page }) => {
  const made: string[] = [];
  try {
    const ids = await setUp(made);
    // the list of applets: Stats right under Reading, set in, "part of Reading", with no Pin of its own
    await page.goto("/applets");
    const list = ui(page).getByRole("list", { name: "Applets" });
    const reading = list.getByRole("listitem").filter({ has: ui(page).getByRole("link", { name: new RegExp(`^Reading ${tag}`) }) });
    const stats = list.getByRole("listitem").filter({ has: ui(page).getByRole("link", { name: new RegExp(`Stats ${tag}`) }) });
    await expect(stats).toContainText(`part of Reading ${tag}`);
    await expect(stats).toHaveClass(/entry-sub/);
    await expect(stats.getByRole("button", { name: /Pin/ })).toHaveCount(0);
    await expect(reading.getByRole("button", { name: /Pin/ })).toHaveCount(1);
    const rows = await list.getByRole("listitem").locator(".entry-name").allTextContents();
    expect(rows.indexOf(`Stats ${tag}`)).toBe(rows.indexOf(`Reading ${tag}`) + 1);

    // the page that embeds it: its own card first, then its own sealed frame
    await page.goto(`/v/${VAULT}/a/${ids.page}`);
    await page.getByRole("button", { name: "Allow" }).click();
    await expect(host(page).getByRole("heading", { name: "Home" })).toBeVisible();
    const place = page.locator('.embed-place[data-embed="stats"]');
    await expect(place).toContainText(`«Stats ${tag}» asks to run here.`);
    await place.getByRole("button", { name: "Review" }).click();
    const sheet = page.getByRole("dialog", { name: /is asking for access/ });
    await expect(sheet).toContainText("Take you to a note or an applet when you tap");
    await page.waitForTimeout(800);
    await sheet.getByRole("button", { name: /^Allow/ }).click();
    await expect(embed(page, `Stats ${tag}`).getByRole("heading", { name: "Stats" })).toBeVisible();
    // a tap in the embed: app.open takes the person to Reading, in its own frame
    await embed(page, `Stats ${tag}`).getByRole("button", { name: "Open Reading" }).click();
    await expect(page).toHaveURL(new RegExp(`/a/${ids.reading}$`));
  } finally { await tearDown(made); }
});
