import { expect, test } from "./test";
import { clearBarAndHome, writeBundle } from "./helpers";
import { VAULT } from "./hub";
test.use({ storageState: "e2e/.signed-in.json" });
test.afterEach(clearBarAndHome);
test("dbg", async ({ page }) => {
  page.on("console", (m) => { if (m.text().startsWith("DBG")) console.log(m.text()); });
  await writeBundle({ start: { vault: VAULT, applet: "Applets/Recipes" }, bar: [{ vault: VAULT, applet: "Applets/Recipes" }] });
  await page.goto("about:blank"); await page.goto("/");
  await page.waitForTimeout(6000);
  console.log("URL", page.url());
  expect(1).toBe(1);
});
