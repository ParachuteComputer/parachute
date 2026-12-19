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
  await look.getByRole("radiogroup", { name: "Corners" }).getByRole("radio", { name: "Sharp" }).click();
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--radius-control").trim())).toBe("4px");
  await look.getByRole("radiogroup", { name: "Corners" }).getByRole("radio", { name: "Soft" }).click();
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

test("a hostile personal theme is clamped to read, and the sheet and the way to Settings stay on the safe palette in its dark (T-798, T-1256)", async ({ page }) => {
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

  // Settings itself is drawn in the built-in tokens too now (T-1256 Slice 2; before, a personal theme drew it, T-798):
  // only Settings → Look's preview draws the person's
  await page.goto("/settings/look");
  const main = page.locator("main.settings");
  await expect(main).toBeVisible();
  const safeGround = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--safe-ground").trim());
  await expect.poll(() => main.evaluate((m) => getComputedStyle(m).getPropertyValue("--ground").trim())).toBe(safeGround);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--ground").trim())).toBe("#0f172a");
  expect(await page.locator(".look-own").evaluate((el) => getComputedStyle(el).getPropertyValue("--ground").trim())).toBe("#0f172a");
});

/** The built-in stacks, as the shell sets them (src/theme/theme.ts DEFAULT_THEME). */
const BUILT_IN_SANS = `"Instrument Sans", "Instrument Sans fallback", system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", "Noto Sans Devanagari", "Kohinoor Devanagari", sans-serif`;
/** Symbol fonts and the most every material allows: what a hostile or careless theme could do. */
const HOSTILE = {
  scheme: "light", accent: "#ffff00", corners: "round", motion: "flowing",
  fonts: { sans: "Wingdings, Webdings, cursive", serif: "Wingdings, cursive", display: "Webdings, cursive", mono: "Wingdings, cursive" },
  materials: {
    radius: { control: 28, input: 28, card: 28 }, border: "2px",
    shadow: { card: "64px 64px 64px 64px #ff00ff", sheet: "64px 64px 64px 64px #ff00ff", seg: "64px 64px 64px 64px #ff00ff" },
    type: { titleWeight: 300, scale: 1.333 }, motion: { quick: 400, state: 400, sheet: 400, ease: [1, -1, 0, 2] },
    ground: "radial-gradient(circle at top, #ff00ff, #00ff00, #0000ff)", texture: "grid", textureStrength: 0.12,
  },
};
/** What a surface draws by: its tokens as resolved there, and its own face. */
const drawnBy = (el: Element) => {
  const s = getComputedStyle(el);
  const v = (k: string) => s.getPropertyValue(k).trim();
  return { sans: v("--sans"), font: s.fontFamily, radius: v("--radius-card"), border: v("--border-w"), shadow: v("--shadow-card"), head: v("--fs-head"), quick: v("--t-quick"), ground: v("--ground"), texture: v("--texture") };
};

test("lock-out: under symbol fonts and the heaviest materials, every safety surface draws in the built-in look, and the preview alone in the person's (T-1256)", async ({ page }) => {
  await api(hubState(), "POST", "notes", { path: "Parachute/Theme", tags: ["parachute-theme"], metadata: { theme: HOSTILE } });
  await page.goto("/settings/look");
  await expect(page.locator("main.settings")).toBeVisible();
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--sans").trim())).toBe("Wingdings, Webdings, cursive");
  const builtIn = await page.evaluate(() => {
    const r = getComputedStyle(document.documentElement);
    return { ground: r.getPropertyValue("--safe-ground").trim(), radius: r.getPropertyValue("--safe-radius-card").trim(), shadow: r.getPropertyValue("--safe-shadow-card").trim() };
  });
  expect(builtIn.radius).toBe("14px");
  // every surface of the rule, as the shell draws it: those on screen, and one of each the shell draws when asked
  const surfaces = await page.evaluate(() => {
    const made = ["grant-card card", "sheet", "idle-lock", "update-line", "selftest"].map((c) => { const el = document.createElement("section"); el.className = c; el.textContent = "Allow?"; document.body.appendChild(el); return el; });
    const marked = document.createElement("div"); marked.setAttribute("data-safe", ""); marked.textContent = "Previewing"; document.body.appendChild(marked); made.push(marked);
    return [...document.querySelectorAll("main.settings, .home-bar-settings"), ...made].map((el, i) => { el.setAttribute("data-probe", String(i)); return el.className || "[data-safe]"; });
  });
  const drawn = await Promise.all(surfaces.map(async (at, i) => ({ at, ...(await page.locator(`[data-probe="${i}"]`).evaluate(drawnBy)) })));
  expect(surfaces.length).toBeGreaterThanOrEqual(7);
  for (const s of drawn) {
    expect(s.sans, s.at).toBe(BUILT_IN_SANS);
    expect(s.font, s.at).not.toMatch(/Wingdings|Webdings/);
    expect(s.radius, s.at).toBe("14px");
    expect(s.border, s.at).toBe("1px");
    expect(s.shadow, s.at).toBe(builtIn.shadow);
    expect(s.head, s.at).toMatch(/1\.35/);
    expect(s.texture, s.at).toBe("none");
  }
  // the preview pane draws the person's look, and nothing else in Settings does
  const own = await page.locator(".look-own").evaluate(drawnBy);
  expect(own.sans).toBe("Wingdings, Webdings, cursive");
  expect(own.radius).toBe("28px");
  expect(own.texture).toMatch(/^url\("data:image\/svg\+xml,/);
  await expect(page.locator(".look-own")).toHaveCount(1);

  // a grant card the shell draws for real, over a running vault: the built-in stack, whatever the page around it
  await page.goto(`/v/${VAULT}?with=vault`);
  await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Recipe box/ }).click();
  const card = page.locator(".grant-card").first();
  await expect(card).toBeVisible();
  const c = await card.evaluate(drawnBy);
  expect(c.sans).toBe(BUILT_IN_SANS);
  expect(c.font).not.toMatch(/Wingdings|Webdings/);
  expect(c.radius).toBe("14px");
});

test("Built-in look here draws the built-in theme on this device and keeps it; the way back from a look nobody can read (T-1256)", async ({ page }) => {
  await api(hubState(), "POST", "notes", { path: "Parachute/Theme", tags: ["parachute-theme"], metadata: { theme: HOSTILE } });
  await page.goto("/settings/look");
  const rootSans = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--sans").trim());
  await expect.poll(rootSans).toBe("Wingdings, Webdings, cursive");
  const sw = page.getByRole("switch", { name: "Built-in look here" });
  await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", "true");
  await expect.poll(rootSans).toBe(BUILT_IN_SANS);
  expect(await page.evaluate(() => document.documentElement.dataset.themeSource)).toBe("built-in");
  await page.reload();
  await expect.poll(rootSans).toBe(BUILT_IN_SANS);
  await page.getByRole("switch", { name: "Built-in look here" }).click();
  await expect.poll(rootSans).toBe("Wingdings, Webdings, cursive");
  // on the web, the address alone does it for the visit
  await page.goto("/settings/look?look=built-in");
  await expect.poll(rootSans).toBe(BUILT_IN_SANS);
  await page.evaluate(() => localStorage.removeItem("parachute.builtInLook.v1"));
});

test("a theme's materials draw in the shell, the frame and an applet; Depth and Texture write them (T-1256)", async ({ page }) => {
  const MATERIALS = { radius: { card: 22 }, border: "1.5px", type: { scale: 1.25 }, motion: { quick: 120 }, ground: "linear-gradient(180deg, #f6efe2, #e9dcc6)", texture: "dots" };
  await page.goto(`/v/${VAULT}?with=vault`);
  await expect(ui(page).getByRole("list", { name: "Notes" })).toBeVisible();
  await api(hubState(), "POST", "notes", { path: "Parachute/Theme", tags: ["parachute-theme"], metadata: { theme: { materials: MATERIALS } } });
  const shellVar = (k: string) => page.evaluate((name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim(), k);
  const frameVar = (k: string) => ui(page).locator("html").evaluate((h, name) => getComputedStyle(h).getPropertyValue(name).trim(), k);
  await expect.poll(() => shellVar("--radius-card")).toBe("22px");
  await expect.poll(() => frameVar("--radius-card")).toBe("22px");
  expect(await shellVar("--border-w")).toBe("1.5px");
  expect(await frameVar("--k-head")).toBe("1.322");
  expect(await shellVar("--t-quick")).toBe("120ms");
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundImage)).toMatch(/^url\("data:image\/svg\+xml.*linear-gradient\(/);
  expect(await ui(page).locator("body").evaluate((b) => getComputedStyle(b).backgroundImage)).toMatch(/linear-gradient/);
  await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Recipe box/ }).click();
  await page.getByRole("button", { name: "Allow" }).click();
  await expect(applet(page).getByRole("heading", { name: "Recipe box" })).toBeVisible();
  await expect.poll(() => appletVar(page, "--radius-card")).toBe("22px");
  expect(await applet(page).locator("body").evaluate((b) => getComputedStyle(b).backgroundImage)).toMatch(/linear-gradient/);

  // Depth and Texture in Settings write only their own material, and keep the rest
  await page.goto("/settings/look");
  const look = page.getByRole("region", { name: "Look" });
  await look.getByRole("radiogroup", { name: "Depth" }).getByRole("radio", { name: "Flat" }).click();
  const saved = async () => (await api(hubState(), "GET", `notes?id=${encodeURIComponent("Parachute/Theme")}`)).metadata?.theme?.materials;
  await expect.poll(async () => (await saved())?.shadow).toEqual({ card: "none", sheet: "none", seg: "none" });
  expect((await saved()).radius).toEqual({ card: 22 });
  await look.getByRole("radiogroup", { name: "Texture" }).getByRole("radio", { name: "None" }).click();
  await expect.poll(async () => (await saved())?.texture).toBeUndefined();
  await expect.poll(() => shellVar("--shadow-card")).toBe("none");
});

function lumOf(c: string): number {
  const [r, g, b] = (c.match(/\d+(\.\d+)?/g) ?? []).slice(0, 3).map(Number);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}
