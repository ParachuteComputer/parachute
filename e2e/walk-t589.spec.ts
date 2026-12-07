// Walkthrough shots for T-589 (WALKTHROUGH.md): Paper light, dark and Daylight, on a phone and a computer, of Vault's
// list, a note read in the vault view, and Settings → Look. Only when WALKTHROUGH_DIR is set; otherwise it opens the
// same screens and checks each one drew, without pictures.
import { expect, test } from "./test";
import type { Page } from "@playwright/test";
import { api, hubState, VAULT } from "./hub";

const WALK = process.env.WALKTHROUGH_DIR;
test.use({ storageState: "e2e/.signed-in.json" });
const shot = async (page: Page, name: string) => { if (!WALK) return; await page.waitForTimeout(700); await page.screenshot({ path: `${WALK}/${name}.png` }); };

const PROSE = `The starter wants feeding twice a day while the kitchen is cold. Rye takes it faster than white flour, and it smells of apples by the second morning.

Keep back a spoonful before each bake. The rest goes into the dough with warm water, salt, and time; nothing else.`;

const SIZES = { phone: { width: 390, height: 844 }, desktop: { width: 1440, height: 900 } } as const;

for (const size of ["phone", "desktop"] as const) {
  test(`T-589 walkthrough on a ${size}: Vault, a note, and Look, in light, dark and Daylight`, async ({ page }) => {
    test.setTimeout(180_000);
    const note = await api(hubState(), "POST", "notes", { path: "Kitchen/Sourdough starter", content: PROSE });
    try {
      await page.setViewportSize(SIZES[size]);
      for (const look of ["light", "dark", "daylight"] as const) {
        await page.emulateMedia({ colorScheme: look === "dark" ? "dark" : "light" });
        await page.goto("/settings/look");
        await page.evaluate((d) => { if (d) localStorage.setItem("parachute.screen.v1", "daylight"); else localStorage.removeItem("parachute.screen.v1"); }, look === "daylight");
        await page.reload();
        await expect(page.getByRole("region", { name: "Look" })).toBeVisible();
        await shot(page, `${size}-${look}-3-look`);

        await page.goto(`/v/${VAULT}/a/parachute%3Avault`);
        const vault = page.frameLocator('iframe.applet-frame[title="Vault"]:visible');
        await expect(vault.getByRole("searchbox").first()).toBeVisible({ timeout: 30_000 });
        await shot(page, `${size}-${look}-1-vault`);

        await page.goto(`/v/${VAULT}/n/${note.id}?with=vault`);
        await expect(page.frameLocator("iframe:visible").getByText("The starter wants feeding").first()).toBeVisible({ timeout: 30_000 });
        await shot(page, `${size}-${look}-2-note`);
      }
    } finally {
      await page.evaluate(() => localStorage.removeItem("parachute.screen.v1")).catch(() => {});
      await api(hubState(), "DELETE", `notes/${note.id}`).catch(() => {});
    }
  });
}
