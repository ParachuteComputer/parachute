// Share this folder and Move (T-476, several vaults: DESIGN "Share this folder", §2 "Moving"). A folder of the person's
// own vault becomes a vault of its own in one step: what moves is shown first; Share makes the vault, moves the folder's
// notes into it and lands on its Sharing. A note moves to another folder (the same note) or to another vault (a copy
// there, the original gone). Against the real home hub (e2e/hub.ts), with the person's key on the page (e2eNative), so
// the hub makes the vault on the key's word.
import { expect, test, type Page } from "./test";
import { api, cli, hubState, mintToken, VAULT } from "./hub";
import { signIn } from "./helpers";

const vaultUi = (page: Page) => page.frameLocator('iframe.applet-frame[title="Vault"]:visible');
const dropVault = (vault: string) => { try { cli(hubState(), ["vault", "remove", vault, "--yes"]); } catch { /* gone already */ } };
/** The paths in a vault now, as the hub has them. */
async function paths(vault: string): Promise<string[]> {
  const rows = await api({ origin: hubState().origin, token: mintToken(`vault:${vault}:read`) }, "GET", "notes?limit=200&include_content=false", undefined, vault) as { path: string }[];
  return rows.map((r) => r.path);
}
/** Vault on the kitchen's notes. */
async function toKitchen(page: Page) {
  await page.goto("/vault");
  const heading = vaultUi(page).getByRole("heading", { level: 1, name: VAULT });
  for (let i = 0; i < 4 && !(await heading.isVisible().catch(() => false)); i++) {
    const back = vaultUi(page).getByRole("button", { name: "Your vaults" }).first();
    if (await back.isVisible().catch(() => false)) await back.click();
    const row = vaultUi(page).locator(`[data-vault="${VAULT}"]`);
    if (await row.isVisible().catch(() => false)) await row.click();
    await page.waitForTimeout(400);
  }
  await expect(heading).toBeVisible();
}

test.afterAll(() => dropVault("allotment"));

test("Share this folder makes a vault of it in one step, after showing what moves; then a note moves to a folder, and to that vault", async ({ page }) => {
  const hub = hubState();
  // a hub that lists a vault's folders (core's folder aggregate, 0.9): an older one shows no folders to share
  const version = String(((await (await fetch(`${hub.origin}/.well-known/parachute.json`)).json()) as { vaults: { version?: string }[] }).vaults[0]?.version ?? "");
  test.skip(version.startsWith("0.8") && process.env.E2E_CORE_NEXT !== "1", `a hub without folders (${version})`);
  const w = { origin: hub.origin, token: mintToken(`vault:${VAULT}:write`) };
  for (const [path, content] of [["Allotment/Beds", "Four beds, rotated."], ["Allotment/Seeds", "Leeks and beans."], ["Loose idea", "A thought to file."]])
    await api(w, "POST", "notes", { path, content });
  await page.addInitScript((k) => { if (window === window.top) (window as unknown as { __parachuteE2EKey: string }).__parachuteE2EKey = k; }, hub.key);
  await signIn(page);
  await toKitchen(page);

  // the folder, opened: Share this folder
  await vaultUi(page).locator('details.folder[data-folder="Allotment"] > summary').click();
  await vaultUi(page).getByRole("button", { name: "Share the folder Allotment" }).click();
  await page.waitForURL((u) => u.pathname === "/vaults/new" && u.searchParams.get("folder") === "Allotment");
  // what moves, before anything does
  const moves = page.getByRole("region", { name: "What moves" });
  await expect(moves).toContainText("2 notes move");
  await expect(moves).toContainText("Beds");
  await expect(moves).toContainText("Seeds");
  await expect(moves).toContainText(`Links to them from other notes in ${VAULT} stop working`);
  expect(await paths(VAULT)).toEqual(expect.arrayContaining(["Allotment/Beds", "Allotment/Seeds"]));
  await expect(page.getByLabel("The vault's name")).toHaveValue("allotment");
  await page.getByRole("button", { name: "Make allotment and move 2 notes" }).click();

  // the hub's one ask for the new vault, then Vault on its Sharing, to invite the people it is for
  const hubAt = new URL(hub.origin).origin;
  const approve = page.getByRole("button", { name: "Approve" });
  const sharing = vaultUi(page).getByRole("heading", { level: 1, name: "Sharing" });
  await expect.poll(async () => {
    if (await sharing.isVisible().catch(() => false)) return "sharing";
    if (new URL(page.url()).origin === hubAt && await approve.isVisible().catch(() => false)) await approve.click().catch(() => {});
    return "wait";
  }, { timeout: 45_000, intervals: [500] }).toBe("sharing");
  // (a new vault on a box starts with the hub's own welcome notes beside them)
  expect(await paths("allotment")).toEqual(expect.arrayContaining(["Beds", "Seeds"]));
  expect((await paths(VAULT)).filter((p) => p.startsWith("Allotment/"))).toEqual([]);

  // Move: a note to a folder of its vault (the same note, a new path)
  await toKitchen(page);
  await vaultUi(page).getByRole("button", { name: /Loose idea/ }).first().click();
  await vaultUi(page).getByRole("button", { name: "Move or rename", exact: true }).click();
  await vaultUi(page).getByLabel("Folder").fill("Ideas");
  await vaultUi(page).getByRole("button", { name: "Move it" }).click();
  await expect.poll(() => paths(VAULT), { timeout: 15_000 }).toContain("Ideas/Loose idea");
  // and to another vault: there, and gone from here; the sheet says what doesn't carry
  await vaultUi(page).getByRole("button", { name: "Move or rename", exact: true }).click();
  await vaultUi(page).getByRole("group", { name: "Vault" }).getByRole("button", { name: "allotment", exact: true }).click();
  await expect(vaultUi(page).getByRole("region", { name: "Move this note" })).toContainText(`links to it from ${VAULT} stop working`);
  await vaultUi(page).getByLabel("Folder").fill("");
  await vaultUi(page).getByRole("button", { name: "Move it" }).click();
  await expect.poll(() => paths("allotment"), { timeout: 15_000 }).toContain("Loose idea");
  expect(await paths(VAULT)).not.toContain("Ideas/Loose idea");
});
