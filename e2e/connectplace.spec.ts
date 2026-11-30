// Connect an AI is a setting, not an applet (T-476, Aaron 11-23: "I even see 'Connect your AI' listed as an applet,
// which itself is a bit confusing to me"): the list of applets doesn't hold it; Settings has it, one tap away, and it
// opens the same Connect screen. Nor is it on the bar (T-476, 11-30).
import { expect, test } from "./test";
import { ui } from "./helpers";

test.use({ storageState: "e2e/.signed-in.json" });

test("Connect an AI: not in the list of applets; in Settings, where a tap opens it", async ({ page }) => {
  await page.goto("/applets");
  const list = ui(page).getByRole("list", { name: "From Parachute" });
  await expect(list.getByRole("link", { name: /^Journal/ })).toBeVisible();
  await expect(list.getByRole("link", { name: /Connect/ })).toHaveCount(0);
  await expect(ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Connect/ })).toHaveCount(0);
  // nor on the bar (T-476, 11-30): Settings → Your AI, and a line at the top of Vault until an AI is connected
  await expect(page.getByRole("navigation", { name: "Bar" }).getByRole("link", { name: /Connect/ })).toHaveCount(0);

  await page.goto("/settings");
  const ai = page.getByRole("region", { name: "Your AI" });
  await expect(ai).toContainText("Claude, ChatGPT and other AIs reach your vaults through one address.");
  await ai.getByRole("link", { name: "Connect an AI" }).click();
  await expect(page).toHaveURL(/\/connect$|parachute%3Aconnect$/);
  await expect(page.frameLocator("iframe.applet-frame:visible").getByRole("heading", { name: "Connect an AI" })).toBeVisible();
});
