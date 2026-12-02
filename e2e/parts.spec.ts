// The parts catalogue in the app (T-476; Aaron, 12-01: one place to look for every part): Applets leads to /parts,
// where the Parts applet (applets/parts.tsx, made from src/kit/catalogue.ts) runs in the sealed frame every applet runs
// in. The kit's own parts are drawn live there: a button answers with a toast, a drawer opens, and what a useSaved
// example keeps is there after leaving and coming back. Back returns to Applets. A component of the person's own is
// listed with the line that imports it (the shelf).
import { expect, test } from "./test";
import { ui } from "./helpers";
import { api, hubState } from "./hub";
import { CATALOGUE, LAYOUT } from "../src/kit/catalogue";

test.use({ storageState: "e2e/.signed-in.json" });

test("Applets leads to the parts, drawn live by the kit in the applet frame, and to your own components; Back returns to Applets", async ({ page }) => {
  const stamp = Date.now().toString(36);
  const own = await api(hubState(), "POST", "notes", { path: `Components/Seed order ${stamp}`, extension: "tsx", tags: ["component"],
    content: "export default function SeedOrder() { return null; }", metadata: { component: { contract: 1, id: `seed-order-${stamp}`, name: `Seed order ${stamp}` } } });
  try {
    await page.goto("/applets");
    await ui(page).getByRole("link", { name: "Parts for building applets" }).click();
    await expect(page).toHaveURL(/\/parts$/);
    const frame = page.frameLocator("iframe.applet-frame");
    await expect(frame.getByRole("heading", { name: "Parts", level: 1 })).toBeVisible();
    // every part has its section; a part that needs a vault says why it isn't drawn
    await expect(frame.locator("section.parts-part")).toHaveCount(CATALOGUE.length + LAYOUT.length + 1);
    // the person's own, with how to import it
    await expect(frame.locator("section#yours")).toContainText(`import SeedOrder${stamp.charAt(0).toUpperCase()}${stamp.slice(1)} from "component:seed-order-${stamp}";`);
    await expect(frame.locator("section#Record")).toContainText("Not drawn here, because");
    // a live example is the kit's own part: the button says what it did with the kit's toast
    await frame.locator("section#toast").getByRole("button", { name: "Say it worked" }).click();
    await expect(frame.locator(".pa-toast")).toContainText("Saved");
    // and the drawer rises over the page
    await frame.getByRole("button", { name: "Open the drawer" }).click();
    await expect(frame.getByRole("dialog")).toContainText("Richard Powers");
    await frame.getByRole("dialog").getByRole("button", { name: "Finished" }).click();
    await expect(frame.getByRole("dialog")).toHaveCount(0);
    // Choice says what the chosen one does, and changes with a tap; Said says what a tap did (T-476 coherence)
    const choice = frame.locator("section#Choice");
    await expect(choice.getByRole("radio", { name: "Flowing" })).toHaveAttribute("aria-checked", "true");
    await expect(choice).toContainText("Sheets rise and pages ease in, briefly.");
    await choice.getByRole("radio", { name: "Still" }).click();
    await expect(choice.getByRole("radio", { name: "Still" })).toHaveAttribute("aria-checked", "true");
    await expect(choice).toContainText("Nothing moves.");
    const said = frame.locator("section#Said");
    await expect(said.getByRole("status")).toHaveText("");
    await said.getByRole("button", { name: "Keep it" }).click();
    await expect(said.getByRole("status")).toHaveText("Saved to Inbox. It shows in Vault.");
    // what useSaved keeps is there on coming back
    const count = frame.locator("section#useSaved");
    await count.getByRole("button", { name: "Count one more" }).click();
    await expect(count).toContainText("1 so far");
    // the kit sends what it saved within 250 ms: wait for the device to hold it, not for a time
    await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes("parts")).map((k) => localStorage.getItem(k)).join(" "))).toContain('"catalogue-count":1');
    await page.getByRole("link", { name: "Back" }).click();
    await expect(page).toHaveURL(/\/applets$/);
    await ui(page).getByRole("link", { name: "Parts for building applets" }).click();
    await expect(page.frameLocator("iframe.applet-frame").locator("section#useSaved")).toContainText("1 so far");
  } finally { await api(hubState(), "DELETE", `notes/${own.id}`).catch(() => {}); }
});

// Daylight (an e-paper screen's choice, kept on the device): the look's mark reaches the applet's frame, so the kit's
// Daylight rules apply there: the Meter's track has an edge (its tint is transparent in Daylight) and the Tag that
// wants the person is inverted, not a near-black on black.
test("in Daylight, the parts drawn in an applet's frame follow Daylight's own rules", async ({ page }) => {
  await page.goto("/applets");
  await page.evaluate(() => localStorage.setItem("parachute.screen.v1", "daylight"));
  await page.goto("/parts");
  const frame = page.frameLocator("iframe.applet-frame");
  await expect(frame.locator("html")).toHaveAttribute("data-look", "daylight");
  const track = frame.locator("section#Meter .pa-meter").first();
  await expect.poll(() => track.evaluate((el) => getComputedStyle(el).boxShadow)).toContain("inset");
  const wants = frame.locator("section#Tag .pa-tag-wants").first();
  const [bg, ink] = await wants.evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).color]);
  expect(bg).not.toBe("rgba(0, 0, 0, 0)");
  expect(bg).not.toBe(ink);
  await page.evaluate(() => localStorage.removeItem("parachute.screen.v1"));
});

// Daylight (an e-paper screen's choice, kept on the device): the look's mark reaches the applet's frame, so the kit's
// Daylight rules apply there: the Meter's track has an edge (its tint is transparent in Daylight) and the Tag that
// wants the person is inverted, not a near-black on black.
test("in Daylight, the parts drawn in an applet's frame follow Daylight's own rules", async ({ page }) => {
  await page.goto("/applets");
  await page.evaluate(() => localStorage.setItem("parachute.screen.v1", "daylight"));
  await page.goto("/parts");
  const frame = page.frameLocator("iframe.applet-frame");
  await expect(frame.locator("html")).toHaveAttribute("data-look", "daylight");
  const track = frame.locator("section#Meter .pa-meter").first();
  await expect.poll(() => track.evaluate((el) => getComputedStyle(el).boxShadow)).toContain("inset");
  const wants = frame.locator("section#Tag .pa-tag-wants").first();
  const [bg, ink] = await wants.evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).color]);
  expect(bg).not.toBe("rgba(0, 0, 0, 0)");
  expect(bg).not.toBe(ink);
  await page.evaluate(() => localStorage.removeItem("parachute.screen.v1"));
});
