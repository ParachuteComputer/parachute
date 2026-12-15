// Groups on the bar and Settings → Your setup (T-734, Parachute App Phase 1). A setup's record says its bar (flat) and
// its groups; a group draws where its first member is. On a phone a group is one spot that opens a small panel above
// the bar (two taps, never more), on Daylight a plain black frame with no shadow, no scrim and no motion; at a desk's
// width the sidebar shows each group as an always-open heading with its members under it, one click each. Grouping is
// made with taps: hold a place for Group with…, hold the group's spot for Rename and Ungroup. Settings → You leads with
// the main vault the setup lives in. SHOTS: a folder for the walkthrough's pictures.
import { devices, expect, test, type Page } from "./test";
import { bundleOf, clearBarAndHome, writeBundle } from "./helpers";
import { VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });
test.afterEach(clearBarAndHome);

const bar = (page: Page) => page.getByRole("navigation", { name: "Bar" });
const RECIPES = { vault: VAULT, applet: "Applets/Recipes" };
const COOK = { vault: VAULT, applet: "Applets/Cook mode" };
const POST = { vault: "letters", applet: "Applets/Post" };
/** The person's setup (the record of Parachute's own starting layout): Vault, a Kitchen group of two, and Post. */
const kitchen = () => writeBundle({ bar: [{ screen: "home" }, RECIPES, COOK, POST], start: null, groups: [{ name: "Kitchen", places: [RECIPES, COOK] }] });
const shot = async (page: Page, name: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };
const spot = (page: Page) => bar(page).getByRole("button", { name: /^Kitchen/ });
const panel = (page: Page) => page.getByRole("dialog", { name: "Kitchen" });

test.describe("a phone (360 × 800)", () => {
  test.use({ viewport: { width: 360, height: 800 } });

  test("a group is one spot; its panel opens above the bar, a member is a tap away and lights the spot; Escape and a tap outside close it", async ({ page }) => {
    await kitchen();
    await page.goto("/");
    await expect(spot(page)).toBeVisible();
    // the group in its first member's place: Vault, Kitchen, Post (the members aren't on the bar themselves)
    await expect(bar(page).locator(".home-bar-place")).toHaveText([/Vault/, /Kitchen/, /Post/, /Applets/, /Settings/]);
    await expect(bar(page).getByRole("link", { name: /Recipe box/ })).toHaveCount(0);
    await expect(spot(page)).toHaveAttribute("aria-expanded", "false");
    await shot(page, "01-group-on-the-bar");

    // a tap opens the panel: two tiles side by side (a 2 × 2 grid for four or fewer), above the bar, focus on the first
    await spot(page).click();
    await expect(panel(page)).toBeVisible();
    await expect(spot(page)).toHaveAttribute("aria-expanded", "true");
    await expect(panel(page).getByRole("link")).toHaveText([/Recipe box/, /Cook mode/]);
    await expect(panel(page).getByRole("link", { name: /Recipe box/ })).toBeFocused();
    const [p, b] = [await panel(page).boundingBox(), await bar(page).boundingBox()];
    expect(p!.y + p!.height).toBeLessThanOrEqual(b!.y + 1);
    const tiles = await panel(page).getByRole("link").evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => ({ top: Math.round(r.top), h: r.height, w: r.width })));
    expect(tiles[0].top).toBe(tiles[1].top);
    for (const t of tiles) { expect(t.h).toBeGreaterThanOrEqual(48); expect(t.w).toBeGreaterThanOrEqual(48); }
    await shot(page, "02-group-panel-open");
    // arrows move between tiles; Escape closes and gives focus back to the spot
    await page.keyboard.press("ArrowRight");
    await expect(panel(page).getByRole("link", { name: /Cook mode/ })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(panel(page)).toHaveCount(0);
    await expect(spot(page)).toBeFocused();
    // a tap outside closes it, and does nothing else
    await spot(page).click();
    await expect(panel(page)).toBeVisible();
    await page.mouse.click(180, 200);
    await expect(panel(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/a\/parachute%3Avault$/);

    // the second tap opens the member; the spot is lit while it is in front
    await spot(page).click();
    await panel(page).getByRole("link", { name: /Recipe box/ }).click();
    await expect(panel(page)).toHaveCount(0);
    await expect(page.getByRole("region", { name: /asking for access/ })).toContainText("Recipe box");
    await expect(spot(page)).toHaveClass(/\blit\b/);
  });

  test("hold a place for Group with…; hold the group for Rename and Ungroup; each written to the setup record", async ({ page }) => {
    await kitchen();
    await page.goto("/");
    // Post into Kitchen
    await bar(page).getByRole("link", { name: /Post/ }).click({ button: "right" });
    await page.getByRole("button", { name: "Group with…" }).click();
    await page.getByRole("list", { name: "Group with" }).getByRole("button", { name: /Kitchen/ }).click();
    await expect(bar(page).getByRole("link", { name: /Post/ })).toHaveCount(0);
    await expect.poll(async () => (await bundleOf())?.body.groups).toEqual([{ name: "Kitchen", places: [RECIPES, COOK, POST] }]);
    // three members: still two columns (four or fewer)
    await spot(page).click();
    await expect(panel(page).getByRole("link")).toHaveText([/Recipe box/, /Cook mode/, /Post/]);
    await page.keyboard.press("Escape");
    // renamed from its spot's hold
    await spot(page).click({ button: "right" });
    await page.getByRole("dialog", { name: "Kitchen" }).getByRole("button", { name: "Rename" }).click();
    await page.getByLabel("Name").fill("Home cooking");
    await page.getByRole("button", { name: "Rename" }).click();
    await expect(bar(page).getByRole("button", { name: /^Home cooking/ })).toBeVisible();
    await expect.poll(async () => (await bundleOf())?.body.groups?.[0]?.name).toBe("Home cooking");
    // ungrouped: its members back on the bar where it was, in its order
    await bar(page).getByRole("button", { name: /^Home cooking/ }).click({ button: "right" });
    await page.getByRole("button", { name: "Ungroup" }).click();
    await expect(bar(page).locator(".home-bar-place")).toHaveText([/Vault/, /Recipe box/, /Cook mode/, /Post/, /Applets/, /Settings/]);
    await expect.poll(async () => (await bundleOf())?.body.groups ?? []).toEqual([]);
  });

  test("Settings → You leads with Your setup: where it is kept, the bar's groups to change, its look and applet settings", async ({ page }) => {
    await kitchen();
    await page.goto("/settings/you");
    const setup = page.getByRole("region", { name: "Your setup" });
    await expect(setup.getByRole("group", { name: "Main vault" })).toContainText(`Stored in ${VAULT}`);
    await expect(setup).toContainText("Your setup, look, and applet settings live in your main vault across your devices.");
    // the person has three vaults of their own here: Change offers them
    await setup.getByRole("button", { name: "Change" }).click();
    await expect(setup.getByRole("group", { name: "Choose your main vault" }).getByRole("radio")).toHaveCount(3);
    await setup.getByRole("button", { name: "Done" }).click();
    // the group and its members, each a tap to change
    const onBar = setup.getByRole("group", { name: "On the bar" });
    await expect(onBar.getByRole("list", { name: "In Kitchen" }).getByRole("listitem")).toHaveText([/Recipe box/, /Cook mode/]);
    await expect(setup.getByRole("link", { name: "Parachute/Theme" })).toBeVisible();
    // where the setup is: its own note in the main vault (written by itself, or the one above)
    await expect(setup).toContainText(/This setup is the note Parachute\/(Setups|Bundles)\/start in kitchen/);
    await shot(page, "03-settings-your-setup");
    await setup.getByRole("heading", { name: "Applet settings" }).scrollIntoViewIfNeeded();
    await shot(page, "03b-settings-look-and-applet-settings");
    await onBar.getByRole("button", { name: "Take Cook mode out of Kitchen" }).click();
    await expect.poll(async () => (await bundleOf())?.body.groups).toEqual([{ name: "Kitchen", places: [RECIPES] }]);
    // a group of one draws as that place
    await page.goto("/");
    await expect(bar(page).locator(".home-bar-place")).toHaveText([/Vault/, /Recipe box/, /Cook mode/, /Post/, /Applets/, /Settings/]);
  });
});

test.describe("Daylight (the DC-1: black on white, still)", () => {
  test.use({ viewport: { width: 360, height: 800 } });

  test("the panel is a plain black frame: no shadow, no grey over the screen, no motion", async ({ page }) => {
    await page.addInitScript(() => { try { localStorage.setItem("parachute.screen.v1", "daylight"); } catch { /* none */ } });
    await kitchen();
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("data-daylight", "true");
    await spot(page).click();
    await expect(panel(page)).toBeVisible();
    const look = await page.evaluate(() => {
      const p = getComputedStyle(document.querySelector(".group-panel")!), c = getComputedStyle(document.querySelector(".group-catch")!);
      return { border: `${p.borderTopWidth} ${p.borderTopStyle} ${p.borderTopColor}`, shadow: p.boxShadow, catch: c.backgroundColor, motion: [p.transitionDuration, p.animationDuration] };
    });
    expect(look).toEqual({ border: "2px solid rgb(0, 0, 0)", shadow: "none", catch: "rgba(0, 0, 0, 0)", motion: ["0s", "0s"] });
    await shot(page, "04-daylight-panel");
  });
});

const { defaultBrowserType: _b, ...desktop } = devices["Desktop Chrome"];
test.describe("a desk's width (1280 × 800)", () => {
  test.use({ ...desktop, viewport: { width: 1280, height: 800 } });

  test("the sidebar shows each group as an open heading, its members under it, one click each", async ({ page }) => {
    await kitchen();
    await page.goto("/");
    const side = bar(page);
    await expect(side.locator(".home-bar-grouphead")).toHaveText("Kitchen");
    await expect(side.getByRole("button", { name: /^Kitchen/ })).toHaveCount(0);
    await expect(side.locator(".home-bar-place")).toHaveText([/Vault/, /Recipe box/, /Cook mode/, /Post/, /Applets/, /Inbox/, /Settings/]);
    // (it asks first, unless an earlier visit allowed it)
    await side.getByRole("link", { name: /Cook mode/ }).click();
    await expect(side.getByRole("link", { name: /Cook mode/ })).toHaveAttribute("aria-current", "page");
    await expect(page.locator("iframe.applet-frame:visible").or(page.getByRole("region", { name: /asking for access/ }))).toBeVisible({ timeout: 20_000 });
    await shot(page, "05-desktop-sidebar");
  });
});
