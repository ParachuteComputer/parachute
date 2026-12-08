// Graceful applet updates (T-625): an applet the person allowed, changed in its vault by their AI while it runs, keeps
// running the version they allowed, from the release this device kept of it (src/applet/approvedStore.ts), under one
// quiet line drawn by the shell, "A new version of <Name> is ready · Review". Its place on the bar gets a quiet dot.
// The release runs under its own manifest: a folder the new version adds is refused to it, also when the app opens
// again cold. Review shows the card for the new version; Keep current goes back; Allow runs the new one. Revoke stops
// the release at once, and it never runs again. And Pin is in the ⋯ menu, not in the top bar (T-616).
import { expect, test, type Page } from "./test";
import { api, hubState, record, VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });
const frame = (page: Page) => page.frameLocator("iframe.applet-frame:visible");
const bar = (page: Page) => page.getByRole("navigation", { name: "Bar" });
const card = (page: Page) => page.getByRole("region", { name: /is asking for access/ });
const ready = (page: Page, name: string) => page.getByRole("status").filter({ hasText: `A new version of ${name} is ready` });
// WALKTHROUGH_DIR: screenshots of each step, for the walkthrough (WALKTHROUGH.md)
const SHOTS = process.env.WALKTHROUGH_DIR ?? "";
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}` }); };

// reads the folder it was given and one it wasn't: what it may read shows which manifest it runs under
const code = (version: string) => `import { useEffect, useState } from "react";
import { vault } from "parachute";
export default function Gentle() {
  const [secret, setSecret] = useState("asking");
  useEffect(() => { vault.queryRecords({ pathPrefix: "GentleSecret/", limit: 5 }).then((r) => setSecret("read " + r.length), (e) => setSecret("refused " + String(e?.code ?? e?.message))); }, []);
  return <main><h1>${version}</h1><p id="secret">{secret}</p></main>;
}
`;
const manifest = (name: string, id: string, folders: string[]) => ({ applet: { contract: 2, id, name, glyph: "◌", access: [{ vault: "here", allow: folders.map((path) => ({ path, verbs: ["read"] })) }] } });

async function write(id: string, o: { body?: string; fields?: Record<string, unknown> }) {
  const hub = hubState();
  const cur = await api(hub, "GET", `notes?id=${id}`) as { updatedAt: string };
  await record(hub, "update", { id, if_updated_at: cur.updatedAt, ...o });
}
async function menu(page: Page, name: string) {
  await page.locator("header.bar").getByRole("button", { name: "Menu" }).click();
  return page.getByRole("dialog", { name: `${name} menu` });
}

test("a changed applet keeps running what was allowed, under its own manifest, until Review and Allow; Revoke stops it for good", async ({ page }) => {
  test.setTimeout(120_000);
  const hub = hubState(), stamp = Date.now().toString(36), name = `Gentle ${stamp}`;
  const made: string[] = [];
  try {
    made.push((await api(hub, "POST", "notes", { path: `GentleSecret/one ${stamp}`, content: "a secret" }) as { id: string }).id);
    const { id } = await record(hub, "create", { path: `Applets/Gentle ${stamp}`, extension: "tsx", tags: ["applet"], body: code("One"), fields: manifest(name, `gentle-${stamp}`, ["Gentle/"]) }) as { id: string };
    made.push(id);
    await page.goto(`/v/${VAULT}/a/${id}`);
    await expect(card(page)).toBeVisible();
    // (T-616) the top bar has no Pin: it is in the ⋯ menu, also while the applet asks
    await expect(page.locator("header.bar").getByRole("button", { name: /Pin/ })).toHaveCount(0);
    const m = await menu(page, name);
    await expect(m.getByRole("button", { name: "Pin to the bar" })).toBeVisible();
    await shot(page, "01-pin-in-menu.png");
    await m.getByRole("button", { name: "Pin to the bar" }).click();
    await expect(bar(page).getByRole("link", { name: new RegExp(name) })).toBeVisible();
    await page.getByRole("button", { name: "Allow" }).click();
    await expect(frame(page).getByRole("heading", { name: "One" })).toBeVisible();
    await expect(frame(page).locator("#secret")).toHaveText(/^refused/);
    await shot(page, "02-running.png");

    // its AI changes its code and asks to read the other folder: the version allowed keeps running, the same frame
    const before = await page.locator("iframe.applet-frame:visible").elementHandle();
    await write(id, { body: code("Two"), fields: manifest(name, `gentle-${stamp}`, ["Gentle/", "GentleSecret/"]) });
    await expect(ready(page, name)).toBeVisible({ timeout: 20_000 });
    await expect(card(page)).toHaveCount(0);
    await expect(frame(page).getByRole("heading", { name: "One" })).toBeVisible();
    expect(await before!.evaluate((f) => f.isConnected)).toBe(true);
    // its place on the bar says a new version waits
    await expect(bar(page).getByRole("link", { name: new RegExp(`${name}.*a new version is ready`) })).toBeVisible();
    await shot(page, "03-new-version-ready.png");

    // opened again cold: the release kept on this device runs, under its own manifest (the new folder refused)
    // (a reload is no tap: it waits for Open, as any applet does)
    await page.reload();
    await page.getByRole("button", { name: `Open ${name}` }).click({ timeout: 20_000 });
    await expect(frame(page).getByRole("heading", { name: "One" })).toBeVisible();
    await expect(frame(page).locator("#secret")).toHaveText(/^refused/);
    await expect(ready(page, name)).toBeVisible();

    // Review: the card for the new version, its new folder marked; Keep current goes back to the release
    await ready(page, name).getByRole("button", { name: "Review" }).click();
    await expect(card(page)).toBeVisible();
    await expect(card(page).getByText("New").first()).toBeVisible();
    await shot(page, "04-review-card.png");
    await page.getByRole("status").filter({ hasText: `The new version of ${name}` }).getByRole("button", { name: "Keep current" }).click();
    await expect(frame(page).getByRole("heading", { name: "One" })).toBeVisible();
    await expect(ready(page, name)).toBeVisible();
    // Review, then Allow: the new version runs, with what it asked for
    await ready(page, name).getByRole("button", { name: "Review" }).click();
    await card(page).getByRole("button", { name: /^Allow/ }).click();
    await expect(frame(page).getByRole("heading", { name: "Two" })).toBeVisible();
    await expect(frame(page).locator("#secret")).toHaveText("read 1");
    await shot(page, "05-allowed.png");
    await expect(ready(page, name)).toHaveCount(0);
    await expect(bar(page).getByRole("link", { name: new RegExp(`${name}.*a new version is ready`) })).toHaveCount(0);

    // changed again, then revoked: the release stops at once, and the card is for what the vault holds now
    await write(id, { body: code("Three") });
    await expect(ready(page, name)).toBeVisible({ timeout: 20_000 });
    await (await menu(page, name)).getByRole("button", { name: "Revoke" }).click();
    await expect(page.locator("iframe.applet-frame:visible")).toHaveCount(0);
    await page.reload();
    await expect(card(page)).toBeVisible({ timeout: 20_000 });
    await expect(page.locator("iframe.applet-frame:visible")).toHaveCount(0);

    // unpinned from the same menu
    await (await menu(page, name)).getByRole("button", { name: "Unpin from the bar" }).click();
    await expect(bar(page).getByRole("link", { name: new RegExp(name) })).toHaveCount(0);
  } finally {
    for (const id of made.reverse()) await api(hub, "DELETE", `notes/${id}`).catch(() => {});
  }
});

test("an applet of several files written one by one says a new version is ready once, when its files are quiet; Allow keeps what the card showed", async ({ page }) => {
  test.setTimeout(120_000);
  const hub = hubState(), stamp = Date.now().toString(36), base = `Applets/Shelves ${stamp}`, name = `Shelves ${stamp}`;
  const made: string[] = [];
  const part = (word: string) => `export const Part = () => <p id="part">${word}</p>;\n`;
  const main = (version: string) => `import { Part } from "./part";\nexport default function Shelves() { return <main><h1>${version}</h1><Part /></main>; }\n`;
  try {
    const p = await record(hub, "create", { path: `${base}/part`, extension: "tsx", body: part("first part") }) as { id: string };
    made.push(p.id);
    const m = await record(hub, "create", { path: base, extension: "tsx", tags: ["applet"], body: main("One"), fields: manifest(name, `shelves-${stamp}`, ["Shelves/"]) }) as { id: string };
    made.push(m.id);
    await page.goto(`/v/${VAULT}/a/${m.id}`);
    await page.getByRole("button", { name: "Allow" }).click();
    await expect(frame(page).locator("#part")).toHaveText("first part");

    // its AI writes its part, then its main record a moment later: no line while it writes, one line once it is done
    await write(p.id, { body: part("second part") });
    await page.waitForTimeout(800);
    await expect(ready(page, name)).toHaveCount(0);
    await write(m.id, { body: main("Two") });
    await page.waitForTimeout(1200);
    await expect(ready(page, name)).toHaveCount(0);
    await expect(ready(page, name)).toBeVisible({ timeout: 20_000 });
    await expect(frame(page).locator("#part")).toHaveText("first part");

    // Allow on the card runs what it showed; a write just after it waits, as a new version, over what was allowed
    await ready(page, name).getByRole("button", { name: "Review" }).click();
    await card(page).getByRole("button", { name: /^Allow/ }).click();
    await write(m.id, { body: main("Three") });
    await expect(frame(page).getByRole("heading", { name: "Two" })).toBeVisible();
    await expect(frame(page).locator("#part")).toHaveText("second part");
    await expect(ready(page, name)).toBeVisible({ timeout: 20_000 });
    await expect(frame(page).getByRole("heading", { name: "Two" })).toBeVisible();
  } finally {
    for (const id of made.reverse()) await api(hub, "DELETE", `notes/${id}`).catch(() => {});
  }
});
