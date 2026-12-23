// Vault after the 0.9.1 walk-through (T-601), on the real hub of e2e/hub.ts. An empty vault at 1280×800 and 390×844 is
// one column at a reading width, its Start here said whole (no "…"). New note is named by its first line: written
// "Architecture Notes", it is Notes/Architecture Notes (a second, "… 2"), a [[Architecture Notes]] in another note
// leads to it, and drawn richly (it has a task) its title is that line; a note New note made before (Notes/<hex>)
// shows its first line as its title, never the hex. A New note opened while the one before is still being saved starts
// empty, and each is made once (T-679). Set T601_SHOTS=<dir> for screenshots.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "./test";
import { openVault } from "./helpers";
import { api, cli, hubState, mintToken, VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });
const V = "loft";
const SHOTS = process.env.T601_SHOTS || "";
const vaultUi = (page: Page) => page.frameLocator("iframe.applet-frame:visible");
const shot = async (page: Page, name: string) => { if (!SHOTS) return; mkdirSync(SHOTS, { recursive: true }); await page.waitForTimeout(500); await page.screenshot({ path: join(SHOTS, `${name}.png`) }); };
const hub = () => ({ origin: hubState().origin, token: mintToken(`vault:${V}:write`) });
const notes = async () => (await api(hub(), "GET", "notes?limit=100", undefined, V)) as { id: string; path: string; content?: string }[];
const K = VAULT;
const kHub = () => ({ origin: hubState().origin, token: mintToken(`vault:${K}:write`) });
const kNotes = async () => (await api(kHub(), "GET", "notes?limit=500", undefined, K)) as { id: string; path: string }[];
const ARCH = "Architecture Notes\n\n## Layers\n\nThe shell, the applets, the hub.\n\n## Open\n\n- [ ] Draw the sync diagram";

test.beforeAll(async () => {
  try { cli(hubState(), ["vault", "remove", V, "--yes"]); } catch { /* not there */ }
  cli(hubState(), ["vault", "create", V, "--json", "--no-mirror"]);
  for (const n of await notes()) await api(hub(), "DELETE", `notes/${n.id}`, undefined, V);
});
test.afterAll(async () => {
  for (const n of await kNotes()) if (/^Notes\/(Architecture Notes|3f9a2c41d07be6a1b2c3|Roof quote|Bean seeds)|^Plan for the walk/.test(n.path)) await api(kHub(), "DELETE", `notes/${n.id}`, undefined, K);
  try { cli(hubState(), ["vault", "remove", V, "--yes"]); } catch { /* gone */ } });

/** Start here's descriptions: none cut short ("…"), each whole on its lines. */
async function startHere(page: Page) {
  const v = vaultUi(page);
  await expect(v.getByText("A vault keeps your notes.")).toBeVisible({ timeout: 20_000 });
  const frame = (await (await page.locator("iframe.applet-frame:visible").elementHandle())!.contentFrame())!;
  return frame.evaluate(() => {
    const metas = [...document.querySelectorAll('[aria-label="Start here"] .pa-row-meta')] as HTMLElement[];
    const r = (document.querySelector("main.pa-page") as HTMLElement).getBoundingClientRect();
    return { metas: metas.map((m) => ({ text: m.textContent, cut: m.scrollWidth > m.clientWidth + 1 })), page: { left: r.left, right: innerWidth - r.right, width: r.width },
      pair: !!document.querySelector(".np.pair") };
  });
}

for (const size of [{ name: "desktop", width: 1280, height: 800 }, { name: "phone", width: 390, height: 844 }]) {
  test(`empty vault, ${size.name}`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: size.width, height: size.height });
    await openVault(page, V);
    await page.goto(`/vault?vault=${V}`);
    const m = await startHere(page);
    expect(m.metas.length).toBe(3);
    for (const x of m.metas) expect(x.cut, x.text!).toBe(false);
    expect(m.pair).toBe(false);
    // a computer: one column at a reading width, in the middle (not the list's column with an empty page beside it)
    if (size.width >= 900) { expect(m.page.width).toBeLessThanOrEqual(620); expect(Math.abs(m.page.left - m.page.right)).toBeLessThan(4); }
    await shot(page, `t601-${size.name}-empty`);
  });
}

test("New note is named by its first line; a [[link]] finds it; the rich view shows its title, not an id", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/vault?vault=${K}`);
  const v = vaultUi(page);
  await v.getByRole("button", { name: "New note" }).click();
  const box = v.getByRole("textbox", { name: "The note's words" });
  await box.click();
  await box.fill(ARCH);
  await expect.poll(async () => (await kNotes()).map((n) => n.path), { timeout: 20_000 }).toContain("Notes/Architecture Notes");
  await v.getByRole("button", { name: "Done" }).click();
  const title = v.locator("article .rn-title");
  await expect(title).toHaveText("Architecture Notes", { timeout: 20_000 });
  await shot(page, "t601-desktop-new-note");

  // a second New note with the same first line: " 2"
  await v.getByRole("button", { name: "New note" }).click();
  await v.getByRole("textbox", { name: "The note's words" }).fill("Architecture Notes\n\nA second take.");
  await expect.poll(async () => (await kNotes()).map((n) => n.path).sort(), { timeout: 20_000 }).toEqual(expect.arrayContaining(["Notes/Architecture Notes", "Notes/Architecture Notes 2"]));
  await v.getByRole("button", { name: "Done" }).click();

  // a note linking to it, written on the hub: its [[link]] leads there
  await api(kHub(), "POST", "notes", { path: "Plan for the walk", content: "Plan for the walk\n\nRead [[Architecture Notes]] first." }, K);
  // and one made by New note before 0.9.1, its path a 20-letter hex
  await api(kHub(), "POST", "notes", { path: "Notes/3f9a2c41d07be6a1b2c3", content: "Bee course notes\n\n- [ ] Order the smoker\n- [x] Read chapter 2" }, K);
  await page.goto(`/vault?vault=${K}`);
  await v.getByRole("button", { name: /^Plan for the walk/ }).first().click();
  const link = v.locator("a.wikilink", { hasText: "Architecture Notes" });
  await expect(link).toHaveClass(/wikilink-resolved/, { timeout: 20_000 });
  await shot(page, "t601-desktop-wikilink");
  await link.click();
  await expect(v.locator("article .rn-title")).toHaveText("Architecture Notes", { timeout: 20_000 });

  await page.goto(`/vault?vault=${K}`);
  await v.getByRole("button", { name: /Bee course notes/ }).first().click();
  await expect(v.locator("article .rn-title")).toHaveText("Bee course notes", { timeout: 20_000 });
  await expect(v.locator("article").first()).not.toContainText("3f9a2c41d07be6a1b2c3");
  await shot(page, "t601-desktop-legacy-hex-note");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/vault?vault=${K}`);
  await v.getByRole("button", { name: /^Architecture Notes(?! 2)/ }).first().click();
  await expect(v.locator("article .rn-title")).toHaveText(/Architecture Notes/, { timeout: 20_000 });
  await shot(page, "t601-phone-new-note");
});

test("New note while the one before is still being saved: an empty box, each note made once, no words lost (T-679)", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto(`/vault?vault=${K}`);
  const v = vaultUi(page), box = v.getByRole("textbox", { name: "The note's words" });
  const made = async () => (await kNotes()).filter((n) => /^Notes\/(Roof quote|Bean seeds)/.test(n.path)).map((n) => n.path).sort();
  // the first note's save is held on its way to the hub
  let release = () => {}, held = 0;
  const go = new Promise<void>((r) => { release = r; });
  await page.route("**/vault/**", async (route) => {
    const r = route.request();
    if (r.method() === "POST" && /\/api\/(?:records|notes)$/.test(new URL(r.url()).pathname) && (r.postData() ?? "").includes("Roof quote")) { held++; await go; }
    await route.fallback();
  });
  await v.getByRole("button", { name: "New note" }).first().click();
  await box.fill("Roof quote\n\nAsk about the flashing.");
  await expect.poll(() => held, { timeout: 20_000 }).toBe(1);
  await page.getByRole("button", { name: /^Back/ }).first().click();
  await v.getByRole("button", { name: "New note" }).first().click();
  await expect(box).toHaveValue("");
  await expect(v.getByText("Restored unsaved draft")).toHaveCount(0);
  await shot(page, "t679-phone-new-note-empty");
  await box.fill("Bean seeds\n\nOrder in March.");
  await expect.poll(made, { timeout: 20_000 }).toEqual(["Notes/Bean seeds"]);
  release();
  await expect.poll(made, { timeout: 20_000 }).toEqual(["Notes/Bean seeds", "Notes/Roof quote"]);
  await expect(box).toHaveValue("Bean seeds\n\nOrder in March.");
  // nothing is brought back in the next one, and neither is made again
  await page.getByRole("button", { name: /^Back/ }).first().click();
  await v.getByRole("button", { name: "New note" }).first().click();
  await expect(box).toHaveValue("");
  await page.waitForTimeout(2000);
  expect(held).toBe(1);
  expect(await made()).toEqual(["Notes/Bean seeds", "Notes/Roof quote"]);
});
