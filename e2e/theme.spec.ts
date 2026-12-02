// The theme record (docs/THEME.md): one note in the home vault that the shell, the frame and every applet follow. It
// is written here the way an agent writes it (the hub's note API), and the app restyles while it runs: no reload, no
// navigation (the frame area reads its notes again only when it is shown, so only the live query can carry this).
import { expect, test, type Page } from "./test";
import { api, hubState, VAULT } from "./hub";
import { ui } from "./helpers";

test.use({ storageState: "e2e/.signed-in.json" });

const PAPER = "rgb(251, 248, 241)"; // the built-in bg, #fbf8f1
const SAGE = "rgb(236, 238, 233)"; // #eceee9
const THEME = { colors: { bg: "#eceee9", accent: "#2f5470" }, density: "roomy" };

const applet = (page: Page) => page.frameLocator("iframe.applet-frame:visible");
const shellBg = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const frameBg = (page: Page) => ui(page).locator("body").evaluate((b) => getComputedStyle(b).backgroundColor);
const appletVar = (page: Page, v: string) => applet(page).locator("html").evaluate((h, name) => getComputedStyle(h).getPropertyValue(name).trim(), v);
const notReloaded = async (page: Page) => { await page.evaluate(() => { (window as unknown as { __same: number }).__same = 1; }); return () => page.evaluate(() => (window as unknown as { __same?: number }).__same); };

async function themeNote(): Promise<{ id: string } | null> {
  const rows = await api(hubState(), "GET", "notes?tag=parachute-theme&include_metadata=true");
  return (Array.isArray(rows) ? rows : rows.notes)[0] ?? null;
}
async function dropTheme() { const n = await themeNote(); if (n) await api(hubState(), "DELETE", `notes/${n.id}`); }

test.beforeEach(dropTheme);
test.afterEach(dropTheme);

test("writing the theme note restyles the shell and the frame while the app runs, and deleting it brings the default back", async ({ page }) => {
  await page.goto(`/v/${VAULT}?with=vault`);
  await expect(ui(page).getByRole("list", { name: "Notes" })).toBeVisible();
  expect(await shellBg(page)).toBe(PAPER);
  expect(await frameBg(page)).toBe(PAPER);
  const same = await notReloaded(page);

  // as an agent writes it: one note-create call, nothing else
  const note = await api(hubState(), "POST", "notes", { path: "Parachute/Theme", tags: ["parachute-theme"], metadata: { theme: THEME } });
  await expect.poll(() => shellBg(page)).toBe(SAGE);
  await expect.poll(() => frameBg(page)).toBe(SAGE);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--pad").trim())).toBe("20px");

  // a value that doesn't read is the built-in one; the rest stand
  await api(hubState(), "PATCH", `notes/${note.id}`, { metadata: { theme: { ...THEME, colors: { ...THEME.colors, accent: "url(https://example.invalid/x.png)" } } }, if_updated_at: note.updatedAt });
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--accent").trim())).toBe("#36627d");
  expect(await shellBg(page)).toBe(SAGE);

  await api(hubState(), "DELETE", `notes/${note.id}`);
  await expect.poll(() => shellBg(page)).toBe(PAPER);
  await expect.poll(() => frameBg(page)).toBe(PAPER);
  expect(await same()).toBe(1);
});

test("a running applet restyles too", async ({ page }) => {
  await page.goto(`/v/${VAULT}?with=vault`);
  await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Recipe box/ }).click();
  await page.getByRole("button", { name: "Allow" }).click();
  await expect(applet(page).getByRole("heading", { name: "Recipe box" })).toBeVisible();
  await expect.poll(() => appletVar(page, "--accent")).toBe("#36627d");
  const same = await notReloaded(page);

  await api(hubState(), "POST", "notes", { path: "Parachute/Theme", tags: ["parachute-theme"], metadata: { theme: THEME } });
  await expect.poll(() => appletVar(page, "--accent")).toBe("#2f5470");
  expect(await appletVar(page, "--bg")).toBe("#eceee9");
  expect(await appletVar(page, "--gap")).toBe("18px");
  await expect.poll(() => shellBg(page)).toBe(SAGE);
  expect(await same()).toBe(1);
});

test("the first change in Settings copies the built-in theme into the home vault, and it is the theme from then on", async ({ page }) => {
  await page.goto("/settings/look");
  const look = page.getByRole("region", { name: "Look" });
  await expect(look.getByRole("status")).toHaveText("The built-in theme.");
  await look.getByRole("radio", { name: "Roomy" }).click();
  await expect(look.getByRole("status")).toContainText("Your own theme, kept in");
  const n = await api(hubState(), "GET", `notes?id=${encodeURIComponent("Parachute/Theme")}`);
  expect(n.tags).toContain("parachute-theme");
  // written in full, so every value is there for the person or their agent to change
  expect(n.metadata.theme.density).toBe("roomy");
  expect(n.metadata.theme.colors.accent).toBe("#36627d");
  expect(Object.keys(n.metadata.theme.dark)).toHaveLength(7);
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--gap").trim())).toBe("18px");
  await expect(look.getByRole("button", { name: "Make this look mine" })).toHaveCount(0);
});

test("a theme written while the app was closed is the look of the shell and the frame at the next start", async ({ page }) => {
  await api(hubState(), "POST", "notes", { path: "Parachute/Theme", tags: ["parachute-theme"], metadata: { theme: THEME } });
  await page.goto(`/v/${VAULT}?with=vault`);
  await expect(ui(page).getByRole("list", { name: "Notes" })).toBeVisible();
  await expect.poll(() => shellBg(page)).toBe(SAGE);
  await expect.poll(() => frameBg(page), { timeout: 3000 }).toBe(SAGE);
});

test("the sky at a place's head follows the part of the day, looked at on each move, in the shell and in an applet", async ({ page }) => {
  // an evening: the rose sky (docs/LOOK.md)
  await page.clock.setFixedTime(new Date(2026, 10, 22, 18, 30));
  await page.goto(`/v/${VAULT}?with=vault`);
  await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Recipe box/ }).click();
  await page.getByRole("button", { name: "Allow" }).click();
  await expect(applet(page).getByRole("heading", { name: "Recipe box" })).toBeVisible();
  const shellSky = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--sky-top").trim());
  expect(await shellSky()).toBe("#e5e2ec");
  await expect.poll(() => appletVar(page, "--sky-top")).toBe("#e5e2ec");
  // the next morning, the person moves to another place and back: the morning's sky, in the shell and the applet
  await page.clock.setFixedTime(new Date(2026, 10, 23, 8, 15));
  const same = await notReloaded(page);
  await page.getByRole("button", { name: "Back" }).click();
  await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Recipe box/ }).click();
  await expect.poll(shellSky).toBe("#e6f0f6");
  await expect.poll(() => appletVar(page, "--sky-top")).toBe("#e6f0f6");
  expect(await same()).toBe(1);
});

// T-476, Aaron 12-01: "changing Flowing to Still, theres no clear feedback on wahts even hapening". Every Look choice
// says what it does, says what the tap changed, and shows it in a small preview whose sheet comes up again on the
// theme's own times: it rises when Flowing and is simply there when Still.
test("Look says what each choice does, says what a tap changed, and shows it in a preview", async ({ page }) => {
  await page.goto("/settings/look");
  const look = page.getByRole("region", { name: "Look" });
  const preview = look.getByRole("group", { name: "Preview" });
  const sheet = preview.locator(".look-preview-sheet");
  const said = look.locator(".look-said");
  const rise = () => sheet.evaluate((el) => { const c = getComputedStyle(el); return `${c.animationName} ${c.animationDuration}`; });
  // the sheet on screen is marked, so one that came up again (a new one) is told from one that stayed
  const mark = () => sheet.evaluate((el) => { (el as HTMLElement).dataset.seen = "1"; });
  const cameUpAgain = async () => (await sheet.getAttribute("data-seen")) === null;
  const titlePx = () => preview.locator(".look-preview-title").evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const motion = look.getByRole("group", { name: "Motion" });
  const again = preview.getByRole("button", { name: "Show it again" });
  await expect(preview).toBeVisible();
  // before any tap: what the choice in force does; nothing has said anything, and nothing arrives by itself
  await expect(motion.locator(".choice-says")).toHaveText("Sheets rise and screens ease in, briefly.");
  await expect(said).toHaveText("");
  expect(await rise()).toBe("none 0s");

  // Still: said in words, and the preview's sheet comes up again with no motion; nothing to show again
  await mark();
  await motion.getByRole("radio", { name: "Still" }).click();
  await expect(said).toHaveText("Motion is Still now. Nothing moves: sheets and screens change at once.");
  await expect(motion.locator(".choice-says")).toHaveText("Nothing moves: sheets and screens change at once.");
  expect(await cameUpAgain(), "the sheet came up again").toBe(true);
  expect(await rise()).toBe("look-preview-rise 0s");
  await expect(again).toHaveCount(0);

  // Flowing again: it rises
  await mark();
  await motion.getByRole("radio", { name: "Flowing" }).click();
  await expect(said).toHaveText("Motion is Flowing now. Sheets rise and screens ease in, briefly.");
  expect(await cameUpAgain()).toBe(true);
  expect(await rise()).toBe("look-preview-rise 0.3s");

  // Show it again plays the sheet without changing anything
  await mark();
  await again.click();
  expect(await cameUpAgain()).toBe(true);
  await expect(motion.getByRole("radio", { name: "Flowing" })).toBeChecked();

  // Density: the words, and the preview's own text grows; at the roomiest the sheet still covers nothing, and no row breaks
  const small = await titlePx();
  await look.getByRole("radio", { name: "Roomy" }).click();
  await expect(said).toHaveText("Density is Roomy now. Larger text and more room around it.");
  await expect(look.getByRole("group", { name: "Density" }).locator(".choice-says")).toHaveText("Larger text and more room around it.");
  await expect.poll(titlePx).toBeGreaterThan(small);
  // (once the sheet has come to rest: while it rises it is lower than where it ends)
  await sheet.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  const box = async (sel: string) => (await preview.locator(sel).first().boundingBox())!;
  const [save, sh, row] = [await box(".look-preview-button"), await box(".look-preview-sheet"), await box(".look-preview-screen li")];
  expect(save.y + save.height, "the sheet is below Save").toBeLessThanOrEqual(sh.y + 1);
  expect(row.height, "a row is one line").toBeLessThan(48);

  // a change from elsewhere (the person's agent): the line about the last tap is no longer true, and goes
  const note = (await themeNote())! as { id: string; updatedAt: string; metadata: { theme: Record<string, unknown> } };
  await api(hubState(), "PATCH", `notes/${note.id}`, { metadata: { ...note.metadata, theme: { ...note.metadata.theme, density: "compact" } }, if_updated_at: note.updatedAt });
  await expect(look.getByRole("radio", { name: "Compact" })).toBeChecked({ timeout: 15_000 });
  await expect(said).toHaveText("");

  // This screen on Daylight: said, and a choice it can't show says so
  await look.getByRole("radio", { name: /^Daylight/ }).click();
  await expect(said).toHaveText("This screen is on Daylight now: black on white, and nothing moves.");
  await look.getByRole("radio", { name: "Dark", exact: true }).click();
  await expect(said).toHaveText("Light or dark is Dark now. Always dark. This screen is on Daylight, so it doesn't show here.");
  expect(await rise()).toBe("look-preview-rise 0s");
  await look.getByRole("radio", { name: "As the theme" }).click();
  await expect(said).toHaveText("This screen follows the theme now.");
  await page.evaluate(() => localStorage.removeItem("parachute.screen.v1"));

  // a device set to reduce motion: Flowing says why nothing moves here
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  await expect(motion.locator(".choice-says")).toHaveText("Sheets rise and screens ease in, briefly. This device is set to reduce motion, so it stays still here.");
  await expect(again).toHaveCount(0);
});
