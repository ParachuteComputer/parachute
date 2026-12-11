// Signing out never discards a draft unasked, and leaves none behind once it goes (T-700 PR 0D): a note begun in the
// editor and not saved is named in the ask; Cancel keeps it; Sign out anyway removes the vault and every word of it.
// Signing out ends the sign-in at the hub, so the test signs in fresh on a new device (it runs with the specs that do),
// through the key door: a password sign-in here is one more in the hub's 15 minutes, and webkit-setup's then meets its
// limit ("Too many login attempts").
import { expect, test } from "./test";
import { signInWithKey, vaultRow } from "./helpers";
import { hubState, VAULT } from "./hub";

test.use({ viewport: { width: 390, height: 844 }, storageState: { cookies: [], origins: [] } });

test("a note begun and not saved: named before signing out, kept on Cancel, gone after Sign out anyway", async ({ page }) => {
  test.setTimeout(120_000);
  await signInWithKey(page, hubState(), VAULT, "Mine", async (p) => { const home = p.getByRole("radio", { name: VAULT, exact: true }); if (await home.count()) await home.check(); });
  const secret = `Private kitchen list ${Date.now().toString(36)}`;
  const kept = () => page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage })).then((all) => all.includes(secret));
  await page.goto(`/v/${VAULT}/new`);
  await page.getByLabel("The new note").fill(`${secret}\n\nfigs, oats`);
  // (kept as the person types: it is there after leaving the editor without saving)
  await expect.poll(kept).toBe(true);

  await page.goto("/settings/vaults");
  const signOut = async () => (await vaultRow(page, VAULT)).getByRole("button", { name: `Sign out of ${VAULT}` }).click();
  await signOut();
  const ask = page.getByRole("dialog", { name: `Sign out of ${VAULT}` });
  await expect(ask.getByRole("heading")).toHaveText(`1 thing hasn't reached ${VAULT} yet`);
  await expect(ask).toContainText(`A new note · “${secret}`);
  await expect(ask).toContainText("not saved");
  if (process.env.WALKTHROUGH_DIR) await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/t700-signout-ask.png` });

  await ask.getByRole("button", { name: "Cancel" }).click();
  await expect(ask).toBeHidden();
  expect(await kept()).toBe(true);

  await signOut();
  await ask.getByRole("button", { name: "Sign out anyway" }).click();
  await expect(page.locator(".vault-name", { hasText: new RegExp(`^${VAULT}$`) })).toHaveCount(0);
  await expect.poll(kept).toBe(false);
});
