// Groups in Applets (T-777): a setup's groups hold any applet, pinned or not, from any vault. /applets lists each group
// above the rest; Edit beside a group's name renames it, an applet's long-press takes it out, New group makes one. Each
// change goes into the setup record, and a record whose groups an older build would cut says `needs` (bundles.ts
// withGroupsNeed). On the bar only the pinned members draw. SHOTS: a folder for the walkthrough's pictures.
import { expect, test, type Page } from "./test";
import { bundleOf, clearBarAndHome, ui, writeBundle } from "./helpers";
import { VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json", viewport: { width: 390, height: 844 } });
test.afterEach(clearBarAndHome);

const RECIPES = { vault: VAULT, applet: "Applets/Recipes" };
const COOK = { vault: VAULT, applet: "Applets/Cook mode" };
const POST = { vault: "letters", applet: "Applets/Post" };
const bar = (page: Page) => page.getByRole("navigation", { name: "Bar" });
const shot = async (page: Page, name: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };
const names = async () => ((await bundleOf())?.body.groups ?? []).map((g: { name: string; places: unknown[] }) => `${g.name}:${g.places.length}`);

test("a group in Applets holds unpinned applets from two vaults; rename, take one out and make a new group, each in the record", async ({ page }) => {
  test.setTimeout(120_000);
  // Kitchen: Recipe box pinned, Cook mode and Post (another vault) not
  await writeBundle({ bar: [{ screen: "home" }, RECIPES], start: null, groups: [{ name: "Kitchen", places: [RECIPES, COOK, POST] }] });
  await page.goto("/applets");
  const app = ui(page);
  const kitchen = app.getByRole("region", { name: "Kitchen" });
  await expect(kitchen.getByRole("listitem")).toHaveText([/Recipe box/, /Cook mode/, /Post/], { timeout: 20_000 });
  // on the bar, one pinned member: drawn as that place, no group spot
  await expect(bar(page).getByRole("link", { name: /Recipe box/ })).toBeVisible();
  await expect(bar(page).getByRole("button", { name: /^Kitchen/ })).toHaveCount(0);
  await expect(bar(page).getByRole("link", { name: /Cook mode/ })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "no sideways scroll").toBe(true);
  await shot(page, "01-applets-grouped");

  // Edit → Rename
  await kitchen.getByRole("button", { name: "Edit group Kitchen" }).click();
  const edit = app.getByRole("dialog", { name: "Kitchen" });
  await edit.getByRole("button", { name: "Rename" }).click();
  await edit.getByLabel("Name").fill("Cooking");
  await edit.getByRole("button", { name: "Rename" }).click();
  await expect.poll(names).toEqual(["Cooking:3"]);
  const cooking = app.getByRole("region", { name: "Cooking" });
  await expect(cooking.getByRole("listitem")).toHaveText([/Recipe box/, /Cook mode/, /Post/]);

  // an applet's long-press (right-click on a desk) → Remove from Cooking: Post leaves the group, still listed
  await cooking.getByRole("listitem").filter({ hasText: "Post" }).locator(".entry").click({ button: "right" });
  const sheet = app.getByRole("dialog", { name: "Post" });
  await sheet.getByRole("button", { name: "Remove from Cooking" }).click();
  await expect.poll(names).toEqual(["Cooking:2"]);
  await expect(cooking.getByRole("listitem")).toHaveText([/Recipe box/, /Cook mode/]);
  await expect(app.getByRole("list", { name: "Applets" }).getByText("Post")).toBeVisible();

  // New group: Post alone, under "Letters"
  await app.getByRole("button", { name: "New group" }).click();
  const make = app.getByRole("dialog", { name: "New group" });
  await make.getByLabel("Group name").fill("Letters");
  await make.getByRole("listitem").filter({ hasText: "Post" }).getByRole("checkbox").check();
  await shot(page, "02-new-group-sheet");
  await make.getByRole("button", { name: "Create group" }).click();
  await expect.poll(names).toEqual(["Cooking:2", "Letters:1"]);
  await expect(app.getByRole("region", { name: "Letters" }).getByRole("listitem")).toHaveText([/Post/]);
  // Cook mode is in a group and off the bar: a build before level 22 would drop it, so the record says so
  expect((await bundleOf())?.body.needs).toBe(22);
  await shot(page, "03-applets-two-groups");
});
