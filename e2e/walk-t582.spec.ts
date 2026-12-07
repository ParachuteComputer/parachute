// Walkthrough shots for T-582 Wave 2 (WALKTHROUGH.md): Capture with a long recording, the recording sent, the Connect
// screen from Settings, and Vault with no line over it. Only when WALKTHROUGH_DIR is set; otherwise it checks the same
// screens without pictures.
import { expect, test } from "./test";
import type { Page } from "@playwright/test";
import { api, hubState, VAULT } from "./hub";

const WALK = process.env.WALKTHROUGH_DIR;
test.use({ storageState: "e2e/.signed-in.json", viewport: { width: 390, height: 844 }, launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] } });
const shot = async (page: Page, name: string) => { if (!WALK) return; await page.waitForTimeout(700); await page.screenshot({ path: `${WALK}/${name}.png` }); };

test("Wave 2: Capture records long, Connect is a screen of Settings, Vault has no banner", async ({ page }) => {
  test.setTimeout(120_000);
  // Vault, clean
  await page.goto(`/v/${VAULT}/a/parachute%3Avault`);
  const vault = page.frameLocator('iframe.applet-frame[title="Vault"]:visible');
  await expect(vault.getByRole("searchbox").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Your AI isn't connected yet")).toHaveCount(0);
  await shot(page, "01-vault-no-banner");

  // Capture: write it down, say it, or a long recording
  await page.goto(`/v/${VAULT}/a/parachute%3Acapture`);
  const cap = page.frameLocator("iframe.applet-frame:visible");
  await expect(cap.getByRole("heading", { name: "Capture", exact: true })).toBeVisible({ timeout: 30_000 });
  await shot(page, "02-capture");
  await cap.getByRole("button", { name: /^Long recording/ }).click();
  await expect(cap.getByRole("timer")).toHaveText("0:04", { timeout: 15_000 });
  await shot(page, "03-capture-recording");
  await cap.getByRole("button", { name: "Stop", exact: true }).click();
  const open = cap.getByRole("dialog");
  await open.getByRole("textbox", { name: "Name" }).fill("Seed swap planning");
  await shot(page, "04-capture-stopped");
  await open.getByRole("button", { name: "Send to your vault" }).click();
  await expect(open.getByRole("button", { name: "Open its note" })).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("Escape");
  await shot(page, "05-capture-sent");

  // Connect an AI: Settings → Your AI
  await page.goto("/settings/ai");
  await page.getByRole("button", { name: /^Connect an AI/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Connect an AI" })).toBeVisible();
  await shot(page, "06-connect");
  await page.getByRole("region", { name: "Gemini" }).scrollIntoViewIfNeeded();
  await shot(page, "07-connect-gemini");

  for (const n of (await api(hubState(), "GET", `notes?path_prefix=${encodeURIComponent("Recordings/")}&limit=50`)) as { id: string }[]) await api(hubState(), "DELETE", `notes/${n.id}`).catch(() => {});
});
