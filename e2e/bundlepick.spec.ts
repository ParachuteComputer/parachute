// Choosing a bundle (T-476, Aaron 11-23 on a fresh Mac: "I'm not actually sure if we're the Uni app bundle. Or where to
// select it. In settings I see Parachute simplified and everything; and I'm still a bit curious about what exactly
// everything implies"). Settings → Your setup names every setup in the person's vaults on this device, each with what
// it puts on the bar, once there are two or more to choose between (T-476, 11-30: Parachute's own starting layout and
// the person's records; Simplified and Everything are offered to nobody new); choosing one kept in another vault makes
// that vault the home.
import { expect, test, type Page } from "./test";
import { api, hubState, mintToken, onV34 } from "./hub";
import { ui } from "./helpers";

test.use({ storageState: "e2e/.signed-in.json" });

const PANTRY = "pantry";
const pantry = () => ({ origin: hubState().origin, token: mintToken(`vault:${PANTRY}:write`) });
const bar = (page: Page) => page.getByRole("navigation", { name: "Bar" });

test("Your setup lists the setups in the person's other vaults and says what each puts on the bar; choosing one there makes that vault home", async ({ page }) => {
  // a bundle as an older install wrote it (Parachute/Apps/, tagged parachute-app), in a vault that isn't the home
  const made = await api(pantry(), "POST", "notes", { path: "Parachute/Apps/uni", content: "Uni", tags: ["parachute-app"], metadata: { app: {
    contract: 1, id: "uni", name: "Uni", glyph: "◉", sources: [{ vault: PANTRY, applet: "*" }], bar: [{ vault: PANTRY, applet: "Applets/Shelves" }] } } }, PANTRY);
  try {
    await page.goto("/settings/you");
    const choice = page.getByRole("group", { name: "Which setup opens" });
    // Parachute's own starting layout, in plain words; the old ones are offered to nobody new
    await expect(choice.getByRole("radio", { name: /Parachute's own/ })).toBeChecked();
    await expect(choice).toContainText("Parachute's own: Vault, with every applet one tap away in Applets. On the bar: Vault.");
    await expect(choice).not.toContainText("Simplified");
    await expect(choice.getByRole("radio", { name: /Applets first|Everything/ })).toHaveCount(0);
    // the bundle in pantry, by name, where it is, and its bar
    const uni = choice.getByRole("radio", { name: /Uni/ });
    await expect(uni).toBeVisible();
    await expect(choice).toContainText("Uni, in pantry. On the bar: Shelves, Applets.");
    await expect(page.getByText("Choosing a setup kept in another vault makes that vault your main vault.")).toBeVisible();

    await uni.check();
    await expect(uni).toBeChecked();
    await expect(page.getByRole("group", { name: "Main vault" })).toContainText(`Stored in ${PANTRY}`);
    // saved: the choice is no longer being written, and Uni is the home's bundle now
    await expect(choice).toBeEnabled();
    await expect(choice.getByRole("radio", { name: /Uni/ })).toBeChecked();
    await expect.poll(async () => ((await api(pantry(), "GET", "notes?tag=parachute-settings&include_metadata=true", undefined, PANTRY)) as { metadata?: { parachute?: { bundle?: string } } }[])[0]?.metadata?.parachute?.bundle).toBe("uni");
    await page.goto("/");
    await expect(bar(page).getByRole("link", { name: /Shelves/ })).toBeVisible();
    await expect(ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Shelves/ })).toBeVisible();
  } finally {
    await api(pantry(), "DELETE", `notes/${made.id}`, undefined, PANTRY);
    for (const n of await api(pantry(), "GET", "notes?tag=parachute-settings", undefined, PANTRY) as { id: string }[]) await api(pantry(), "DELETE", `notes/${n.id}`, undefined, PANTRY);
  }
});

test("one bundle: no chooser; the settings note's pins follow the starting layout's Vault on the bar", async ({ page }) => {
  test.skip(await onV34(hubState()), "a schema-34 settings note carries no pins (bar): the older install's pins are a 0.9 vault's");
  // the settings note's pins, as an older install kept them; no record of the person's (the starting layout has no bar of its own)
  const note = await api(hubState(), "POST", "notes", { path: "Parachute/Settings", content: "settings", tags: ["parachute-settings"], metadata: { parachute: { bar: [{ vault: "letters", applet: "Applets/Post" }] } } });
  try {
    await page.goto("/settings/you");
    await expect(page.getByRole("heading", { name: "Your setup" })).toBeVisible();
    await expect(page.getByRole("group", { name: "Which setup opens" })).toHaveCount(0);
    await expect(bar(page).getByRole("link")).toHaveText([/Vault/, /Post/, /Applets/, /Settings/]);
  } finally { await api(hubState(), "DELETE", `notes/${note.id}`); }
});

test("choosing a bundle in another vault that can't be saved there leaves the home as it was, and says so", async ({ page }) => {
  const made = await api(pantry(), "POST", "notes", { path: "Parachute/Apps/uni", content: "Uni", tags: ["parachute-app"], metadata: { app: {
    contract: 1, id: "uni", name: "Uni", glyph: "◉", sources: [{ vault: PANTRY, applet: "*" }], bar: [{ vault: PANTRY, applet: "Applets/Shelves" }] } } }, PANTRY);
  try {
    await page.goto("/settings/you");
    const choice = page.getByRole("group", { name: "Which setup opens" });
    await expect(choice.getByRole("radio", { name: /Uni/ })).toBeVisible();
    // pantry reads, but takes no change (a Parachute that refuses writes there)
    await page.route(`${hubState().origin}/vault/${PANTRY}/**`, (r) => (r.request().method() === "GET" ? r.continue() : r.fulfill({ status: 500, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: '{"error":"no"}' })));
    // (one tap: the radio goes back as soon as the save is refused, so check()'s retry would tap it again and again)
    await choice.getByRole("radio", { name: /Uni/ }).click();
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(page.getByRole("group", { name: "Main vault" })).toContainText("Stored in kitchen");
    await expect(choice.getByRole("radio", { name: /Parachute's own/ })).toBeChecked();
  } finally {
    await page.unrouteAll();
    await api(pantry(), "DELETE", `notes/${made.id}`, undefined, PANTRY);
    for (const n of await api(pantry(), "GET", "notes?tag=parachute-settings", undefined, PANTRY) as { id: string }[]) await api(pantry(), "DELETE", `notes/${n.id}`, undefined, PANTRY);
  }
});
