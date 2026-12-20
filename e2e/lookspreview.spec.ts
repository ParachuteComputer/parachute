// Five bundled Looks, the preview line and saved looks (T-1256 Slice 3, docs/LOOK.md): a tap on a Look previews it on
// this device and writes nothing; Keep saves what it replaces at Parachute/Looks/Previous, then writes Parachute/Theme;
// Previous and Keep bring the exact record back; a look written by another client is offered on the line.
import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "./test";
import { api, hubState } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });

const SHOTS = "walkthrough/t1256-slice3";
const MINE = { look: "paper", scheme: "light", accent: "sage", corners: "round", density: "roomy", motion: "flowing", daylight: false };

async function notesTagged(tag: string): Promise<{ id: string; path: string; metadata?: { theme?: Record<string, unknown> } }[]> {
  const rows = await api(hubState(), "GET", `notes?tag=${tag}&include_metadata=true`);
  return Array.isArray(rows) ? rows : rows.notes;
}
/** The saved looks: every note in their folder (Core 0.9 refuses a `parachute-look` tag, so they carry none). */
async function looksNow(): Promise<{ id: string }[]> {
  const rows = await api(hubState(), "GET", `notes?path_prefix=${encodeURIComponent("Parachute/Looks/")}`);
  return Array.isArray(rows) ? rows : rows.notes;
}
async function dropAll() {
  for (const n of [...await notesTagged("parachute-theme"), ...await looksNow()]) await api(hubState(), "DELETE", `notes/${n.id}`);
}
const source = (page: Page) => page.evaluate(() => document.documentElement.dataset.themeSource);
const rootVar = (page: Page, v: string) => page.evaluate((name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim(), v);
const themeNow = async () => (await api(hubState(), "GET", `notes?id=${encodeURIComponent("Parachute/Theme")}`)).metadata?.theme;

test.beforeEach(dropAll);
test.afterEach(dropAll);

test("a Look previews with no write, Keep saves Previous then the theme, and Previous brings the exact record back", async ({ page }) => {
  mkdirSync(SHOTS, { recursive: true });
  await api(hubState(), "POST", "notes", { path: "Parachute/Theme", tags: ["parachute-theme"], metadata: { theme: MINE } });
  const writes: string[] = [];
  page.on("request", (r) => { if (r.method() !== "GET" && /\/api\/notes/.test(r.url())) writes.push(`${r.method()} ${r.url()}`); });

  await page.goto("/settings/look");
  const look = page.getByRole("region", { name: "Look" });
  const tiles = look.getByRole("group", { name: "Bundled looks" });
  await expect(tiles.getByRole("button")).toHaveCount(5);
  await expect.poll(() => source(page)).toBe("vault");
  await page.screenshot({ path: `${SHOTS}/01-five-looks.png`, fullPage: false });

  // a tap previews: the app draws Studio, the line says so, drawn in the built-in tokens; nothing is written
  await tiles.getByRole("button", { name: /^Studio\b/ }).click();
  await expect.poll(() => source(page)).toBe("preview");
  await expect.poll(() => rootVar(page, "--radius-card")).toBe("2px");
  const line = page.getByLabel("Look preview");
  await expect(line).toHaveAttribute("data-safe", "");
  await expect(line).toContainText("Previewing Studio");
  expect(await line.evaluate((el) => getComputedStyle(el).getPropertyValue("--radius-card").trim())).toBe(await rootVar(page, "--safe-radius-card"));
  await expect(look.getByRole("radiogroup", { name: "Corners" }).getByRole("radio").first()).toBeDisabled();
  await page.screenshot({ path: `${SHOTS}/02-previewing-studio.png` });

  // Mine flips back at once, on the same screen
  await line.getByRole("button", { name: "Mine", exact: true }).click();
  await expect.poll(() => source(page)).toBe("vault");
  await page.screenshot({ path: `${SHOTS}/03-mine.png` });
  await line.getByRole("button", { name: "Preview", exact: true }).click();
  await expect.poll(() => source(page)).toBe("preview");
  expect(writes).toEqual([]);
  expect(await themeNow()).toEqual(MINE);

  // Keep: Previous holds the record it replaces, the theme is Studio
  await line.getByRole("button", { name: "Keep" }).click();
  await expect(line).toHaveCount(0);
  await expect.poll(async () => (await themeNow())?.palette).toBe("studio");
  expect((await themeNow()).look).toBe("ink");
  const prev = await api(hubState(), "GET", `notes?id=${encodeURIComponent("Parachute/Looks/Previous")}`);
  expect(prev.tags ?? []).not.toContain("parachute-look");
  expect(prev.metadata.theme).toEqual(MINE);
  await expect.poll(() => source(page)).toBe("vault");
  await expect.poll(() => rootVar(page, "--radius-card")).toBe("2px");

  // Previous under Yours, then Keep: the exact record is back
  const yours = look.getByRole("group", { name: "Yours" });
  await yours.getByRole("button", { name: "Previous" }).click();
  await expect(line).toContainText("Previewing Previous");
  await yours.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: `${SHOTS}/04-previous-under-yours.png` });
  await line.getByRole("button", { name: "Keep" }).click();
  await expect.poll(() => themeNow()).toEqual(MINE);
});

test("a look another client writes to Parachute/Looks/ is offered on the line, and draws only once previewed", async ({ page }) => {
  await page.goto("/settings/look");
  await expect.poll(() => source(page)).toBeTruthy();
  const before = await rootVar(page, "--radius-card");
  await api(hubState(), "POST", "notes", { path: "Parachute/Looks/Midnight Gallery", metadata: { by: "Claude", theme: { look: "paper", palette: "gallery", accent: "plum", scheme: "dark" } } });
  const offer = page.getByLabel("A new look");
  await expect(offer).toContainText("Claude made a look: Midnight Gallery");
  await expect(offer).toHaveAttribute("data-safe", "");
  expect(await rootVar(page, "--radius-card")).toBe(before);
  // a look note is never the theme
  expect((await notesTagged("parachute-theme")).length).toBe(0);
  await page.screenshot({ path: `${SHOTS}/05-a-look-offered.png` });
  await offer.getByRole("button", { name: "Preview" }).click();
  await expect(page.getByLabel("Look preview")).toContainText("Previewing Midnight Gallery");
  await expect.poll(() => source(page)).toBe("preview");
  await page.getByLabel("Look preview").getByRole("button", { name: "Done" }).click();
  await expect.poll(() => source(page)).not.toBe("preview");
});
