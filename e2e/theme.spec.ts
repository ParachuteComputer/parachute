// The theme record (docs/THEME.md): one note in the home vault that the shell, the frame and every applet follow.
// Written here the way an agent writes it (the server's record API), and the app restyles while it runs: no reload, no
// navigation. Also exercises the 6 semantic dials in Settings → Look and live kit parts preview.
import { expect, test, type Page } from "./test";
import { api, hubState, VAULT } from "./hub";
import { ui } from "./helpers";

test.use({ storageState: "e2e/.signed-in.json" });

const PAPER = "rgb(244, 240, 231)"; // OKLCH Paper light ground (#f4f0e7)
const SAGE = "rgb(236, 238, 233)";  // custom bg override (#eceee9)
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

  const note = await api(hubState(), "POST", "notes", { path: "Parachute/Theme", tags: ["parachute-theme"], metadata: { theme: THEME } });
  await expect.poll(() => shellBg(page)).toBe(SAGE);
  await expect.poll(() => frameBg(page)).toBe(SAGE);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--pad").trim())).toBe("20px");

  // a value that doesn't read is the built-in one (clamped to AA against SAGE ground); the rest stand
  await api(hubState(), "PATCH", `notes/${note.id}`, { metadata: { theme: { ...THEME, colors: { ...THEME.colors, accent: "url(https://example.invalid/x.png)" } } }, if_updated_at: note.updatedAt });
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--accent-solid").trim())).toBe("#bf4a2a");
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--accent").trim())).toBe("#ba4525");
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
  await expect.poll(() => appletVar(page, "--accent")).toBe("#bc4727");
  const same = await notReloaded(page);

  await api(hubState(), "POST", "notes", { path: "Parachute/Theme", tags: ["parachute-theme"], metadata: { theme: THEME } });
  await expect.poll(() => appletVar(page, "--accent")).toBe("#2f5470");
  expect(await appletVar(page, "--bg")).toBe("#eceee9");
  expect(await appletVar(page, "--gap")).toBe("16px");
  await expect.poll(() => shellBg(page)).toBe(SAGE);
  expect(await same()).toBe(1);
});

test("the first change in Settings copies the built-in theme into the home vault, and it is the theme from then on", async ({ page }) => {
  await page.goto("/settings/look");
  const look = page.getByRole("region", { name: "Look" });
  await expect(look.getByRole("status").first()).toHaveText("The built-in theme.");
  await look.getByRole("radio", { name: "Roomy" }).click();
  await expect(look.getByRole("status").first()).toContainText("Your own theme, kept in");
  const n = await api(hubState(), "GET", `notes?id=${encodeURIComponent("Parachute/Theme")}`);
  expect(n.tags).toContain("parachute-theme");
  const saved = n.metadata?.theme;
  expect(saved.density).toBe("roomy");
  expect(saved.look).toBe("paper");
  expect(saved.accent).toBe("terracotta");
  expect(saved.corners).toBe("soft");
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--gap").trim())).toBe("16px");
  await expect(look.getByRole("button", { name: "Make this look mine" })).toHaveCount(0);
});

test("a theme written while the app was closed is the look of the shell and the frame at the next start", async ({ page }) => {
  await api(hubState(), "POST", "notes", { path: "Parachute/Theme", tags: ["parachute-theme"], metadata: { theme: THEME } });
  await page.goto(`/v/${VAULT}?with=vault`);
  await expect(ui(page).getByRole("list", { name: "Notes" })).toBeVisible();
  await expect.poll(() => shellBg(page)).toBe(SAGE);
  await expect.poll(() => frameBg(page), { timeout: 3000 }).toBe(SAGE);
});

test("Settings → Look exposes 6 semantic dials, live kit parts preview, and Daylight toggle", async ({ page }) => {
  await page.goto("/settings/look");
  const look = page.getByRole("region", { name: "Look" });
  const preview = look.getByRole("group", { name: "Live preview" });
  await expect(preview).toBeVisible();
  await expect(preview.locator(".pa-card")).toBeVisible();
  await expect(preview.locator(".pa-search")).toBeVisible();
  await expect(preview.locator(".pa-list")).toBeVisible();
  await look.getByText("Accessibility details").click();
  await expect(look.locator(".look-aa-badge")).toContainText("AA ·");

  // Corners dial: Sharp -> 4px, Soft -> 10px
  await look.getByRole("radio", { name: "Sharp" }).click();
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--radius-control").trim())).toBe("4px");
  await look.getByRole("radio", { name: "Soft" }).click();
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--radius-control").trim())).toBe("10px");

  // Accent: a preset, then a custom colour, each written to the theme note once
  const saved = async () => { const n = await api(hubState(), "GET", `notes?id=${encodeURIComponent("Parachute/Theme")}`); return (n.metadata?.theme)?.accent; };
  await look.getByRole("button", { name: "Sage" }).click();
  await expect.poll(saved).toBe("sage");
  await look.getByLabel("Custom accent color").fill("#123456");
  await expect.poll(saved).toBe("#123456");
  await expect(look.getByRole("alert")).toHaveCount(0);

  // Look dial: Ink
  await look.getByRole("radio", { name: "Ink" }).click();
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.look)).toBe("ink");

  // Daylight switch: black on white, 2px borders, still motion
  const daylight = look.getByRole("switch", { name: "Daylight" });
  await daylight.click();
  await expect(daylight).toHaveAttribute("aria-checked", "true");
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.daylight)).toBe("true");
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--ground").trim())).toBe("#ffffff");
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--border-w").trim())).toBe("2px");
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--t-state").trim())).toBe("0ms");

  // Toggle Daylight off
  await daylight.click();
  await expect(daylight).toHaveAttribute("aria-checked", "false");
  await page.evaluate(() => localStorage.removeItem("parachute.screen.v1"));
});

test("a hostile personal theme is clamped to read, and the sheet and the way to Settings stay on the safe palette in its dark (T-798)", async ({ page }) => {
  await page.goto(`/v/${VAULT}?with=vault`);
  await expect(ui(page).getByRole("list", { name: "Notes" })).toBeVisible();
  // light scheme, a dark ground, and ink that can't be read on it: the page draws dark, so the safe cards are dark too
  await api(hubState(), "POST", "notes", { path: "Parachute/Theme", tags: ["parachute-theme"], metadata: { theme: { scheme: "light", colors: { bg: "#0f172a", text: "#111111" } } } });
  await expect.poll(() => shellBg(page)).toBe("rgb(15, 23, 42)");
  const read = () => page.evaluate(() => {
    const lum = (c: string) => { const [r, g, b] = (c.match(/\d+(\.\d+)?/g) ?? []).slice(0, 3).map(Number).map((v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    const sheet = document.createElement("section");
    sheet.className = "sheet";
    sheet.textContent = "Allow?";
    document.body.appendChild(sheet);
    const s = getComputedStyle(sheet), b = getComputedStyle(document.body);
    const out = { scheme: s.colorScheme, source: document.documentElement.dataset.themeSource, pageRatio: ratio(b.color, b.backgroundColor), sheetBg: s.backgroundColor, sheetRatio: ratio(s.color, s.backgroundColor),
      safeGround: getComputedStyle(document.documentElement).getPropertyValue("--safe-surface").trim(), settingsBg: (() => { const el = document.querySelector(".home-bar-settings:not([aria-current=page])"); return el ? getComputedStyle(el).backgroundColor : null; })() };
    sheet.remove();
    return out;
  });
  await expect.poll(async () => (await read()).pageRatio).toBeGreaterThanOrEqual(4.5);
  const r = await read();
  expect(r.source).toBe("vault");
  expect(r.scheme).toBe("dark");
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe("dark");
  expect(r.sheetRatio).toBeGreaterThanOrEqual(4.5);
  expect(lumOf(r.sheetBg)).toBeLessThan(0.2); // dark safe card under a dark-drawn theme, not a white one
  if (r.settingsBg) expect(lumOf(r.settingsBg)).toBeLessThan(0.2);
});

function lumOf(c: string): number {
  const [r, g, b] = (c.match(/\d+(\.\d+)?/g) ?? []).slice(0, 3).map(Number);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}
