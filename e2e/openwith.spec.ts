import { expect, test, type Page } from "./test";
import { api, defineType, hubState, onV34, VAULT } from "./hub";
import { clearBarAndHome, expectInVault, readsApplets, ui, writeBundle } from "./helpers";

test.use({ storageState: "e2e/.signed-in.json" });

const frame = (page: Page) => page.frameLocator("iframe.applet-frame:visible");
const noteId = async (path: string) => (await api(hubState(), "GET", `notes?id=${encodeURIComponent(path)}`)).id as string;
const notes = (page: Page) => ui(page).getByRole("list", { name: /Notes|Search results/ });
async function allowApplet(page: Page, name: string) {
  await page.goto(`/v/${VAULT}?with=vault`);
  await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: new RegExp(name) }).click();
  await page.getByRole("button", { name: "Allow" }).click();
  await expect(frame(page).locator("#opened")).toBeVisible();
}
async function tapNote(page: Page, title: string) {
  await page.goto(`/v/${VAULT}?with=vault`);
  await notes(page).getByRole("link", { name: new RegExp(`^${title}(?: (?:Recipes|Applets) ·|$)`) }).click();
}

test("no applet allowed: a recipe opens plain, with a line naming both that could; the line offers them, Allow first, and Allow opens it with that recipe", async ({ page }) => {
  await tapNote(page, "Tomato toast");
  const line = ui(page).locator(".open-line");
  await expect(line).toContainText("Cook mode or Recipe box can open this.");
  await expect(ui(page).locator(".prose-note h1")).toHaveText("Tomato toast");
  await line.getByRole("button").click();
  const sheet = ui(page).getByRole("dialog", { name: "Open with" });
  await expect(sheet.getByRole("button", { name: /Recipe box/ })).toContainText("Allow first");
  await sheet.getByRole("button", { name: /Recipe box/ }).click();
  await page.getByRole("button", { name: "Allow" }).click();
  await expect(frame(page).locator("#opened")).toHaveText("Opened: Recipes/Tomato toast");
});

test("one applet allowed and since changed, the other never allowed: the sheet says which changed", async ({ page }) => {
  await allowApplet(page, "Recipe box");
  const st = hubState();
  const cur = await api(st, "GET", `notes?id=${encodeURIComponent("Applets/Recipes")}`);
  await api(st, "PATCH", `notes/${cur.id}`, { content: `${cur.content}\n<!-- changed -->`, if_updated_at: cur.updatedAt });
  try {
    await tapNote(page, "Tomato toast");
    await ui(page).locator(".open-line").getByRole("button").click();
    await expect(ui(page).getByRole("dialog", { name: "Open with" }).getByRole("button", { name: /Recipe box/ })).toContainText("changed since you allowed it");
  } finally {
    const now = await api(st, "GET", `notes?id=${cur.id}`);
    await api(st, "PATCH", `notes/${cur.id}`, { content: cur.content, if_updated_at: now.updatedAt });
  }
});

test("one applet allowed: a tap on a recipe opens it there, with the recipe, and Back skips the note's route", async ({ page }) => {
  await allowApplet(page, "Recipe box");
  await tapNote(page, "Tomato toast");
  await expect(page).toHaveURL(/\/a\//);
  await expect(frame(page).locator("#opened")).toHaveText("Opened: Recipes/Tomato toast");
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/v/${VAULT}\\?with=vault$`));
});

test("a type beneath recipe opens in the applet for recipes too, with the record, and so does a link to it there", async ({ page }) => {
  test.skip(!(await onV34(hubState())), "a type's parents are asked of schema 34 here");
  const st = hubState();
  // two steps beneath: broth → soup → recipe
  expect((await defineType("soup", { parent_names: ["recipe"] })).ok).toBe(true);
  expect((await defineType("broth", { parent_names: ["soup"] })).ok).toBe(true);
  const made = await api(st, "POST", "notes", { path: "Recipes/Miso broth", content: `<div data-emoji="💡" data-type="callout"><p>Stir <strong>gently</strong>.</p></div>`, types: ["broth"] });
  try {
    await allowApplet(page, "Recipe box");
    const applet = new URL(page.url()).pathname;
    await tapNote(page, "Miso broth");
    await expect(frame(page).locator("#opened")).toHaveText("Opened: Recipes/Miso broth");
    // core's `open_in` address: the applet, handed the record (from outside the app it asks before it starts)
    await page.goto(`${applet}?note=${made.id}`);
    await page.getByRole("button", { name: /^Open Recipe box$/ }).click();
    await expect(frame(page).locator("#opened")).toHaveText("Opened: Recipes/Miso broth");
    // and in Vault's list its callout reads as words
    await page.goto(`/v/${VAULT}/a/parachute%3Avault`);
    const row = page.frameLocator('iframe.applet-frame[title="Vault"]').getByRole("button", { name: /Miso broth/ }).first();
    await expect(row).toContainText("💡 Stir gently.");
    await expect(row).not.toContainText("callout");
    // the type between hidden by the person (its notes leave the lists): a link to one still opens in the applet
    expect((await defineType("soup", { hidden: true })).ok).toBe(true);
    const dashi = await api(st, "POST", "notes", { path: "Recipes/Dashi", content: "Kombu, then bonito.", types: ["broth"] });
    try {
      await page.goto(`${applet}?note=${dashi.id}`);
      await page.getByRole("button", { name: /^Open Recipe box$/ }).click();
      await expect(frame(page).locator("#opened")).toHaveText("Opened: Recipes/Dashi");
    } finally { await api(st, "DELETE", `notes/${dashi.id}`); }
  } finally { await api(st, "DELETE", `notes/${made.id}`); expect((await defineType("soup", { hidden: false })).ok).toBe(true); }
});

test("a note no applet opens opens in Vault with no card, even with applets allowed", async ({ page }) => {
  await allowApplet(page, "Recipe box");
  await tapNote(page, "Welcome");
  await expectInVault(page, VAULT, await noteId("Welcome"), "Welcome");
  await expect(page.getByRole("button", { name: "Allow" })).toHaveCount(0);
});

test("a link inside a note's text goes through the note's route like any other", async ({ page }) => {
  await allowApplet(page, "Recipe box");
  // the plain note view, where the note's text is links
  await page.goto(`/v/${VAULT}/n/${await noteId("Welcome")}?with=vault`);
  await ui(page).getByRole("link", { name: "Tomato toast", exact: true }).click(); // a link reads as its note's name (T-476)
  await expect(frame(page).locator("#opened")).toHaveText("Opened: Recipes/Tomato toast");
});

test("a search hit opens in the applet and starts it", async ({ page }) => {
  await allowApplet(page, "Recipe box");
  await page.goto(`/v/${VAULT}?with=vault`);
  await ui(page).getByRole("searchbox").fill("beans");
  await ui(page).getByRole("list", { name: "Search results" }).getByRole("link").first().click();
  await expect(frame(page).locator("#opened")).toHaveText("Opened: Recipes/Rice and beans");
});

test("two applets allowed: it asks once, Always ticked, and then opens straight away", async ({ page }) => {
  await allowApplet(page, "Recipe box");
  await allowApplet(page, "Cook mode");
  await tapNote(page, "Tomato toast");
  const sheet = ui(page).getByRole("dialog", { name: "Open with" });
  await expect(sheet.getByRole("checkbox")).toBeChecked();
  await expect(sheet.getByRole("button")).toContainText([/Cook mode/, /Recipe box/, /Vault/, /Cancel/]);
  await sheet.getByRole("button", { name: /Recipe box/ }).click();
  await expect(frame(page).locator("#opened")).toHaveText("Opened: Recipes/Tomato toast");
  await tapNote(page, "Rice and beans");
  await expect(frame(page).locator("#opened")).toHaveText("Opened: Recipes/Rice and beans");
  await expect(ui(page).getByRole("dialog")).toHaveCount(0);
});

test("with Always unticked, nothing is kept: the next tap asks again", async ({ page }) => {
  await allowApplet(page, "Recipe box");
  await allowApplet(page, "Cook mode");
  await tapNote(page, "Tomato toast");
  const sheet = ui(page).getByRole("dialog", { name: "Open with" });
  await sheet.getByRole("checkbox").uncheck();
  await sheet.getByRole("button", { name: /Cook mode/ }).click();
  await expect(frame(page).locator("#opened")).toHaveText("Cooking: Recipes/Tomato toast");
  expect(await page.evaluate(() => localStorage.getItem("parachute.openwith.v1"))).toBeNull();
  await tapNote(page, "Tomato toast");
  await expect(ui(page).getByRole("dialog", { name: "Open with" })).toBeVisible();
});

test("a long-press offers Open with: Vault with Always opens plain from then on, until Clear in Settings", async ({ page }) => {
  await allowApplet(page, "Recipe box");
  await page.goto(`/v/${VAULT}?with=vault`);
  // a long-press on a phone and a right-click on desktop are both a contextmenu on the link
  await notes(page).getByRole("link", { name: /^Tomato toast/ }).click({ button: "right" });
  const sheet = ui(page).getByRole("dialog", { name: "Open with" });
  await expect(sheet.getByRole("checkbox")).toBeChecked();
  await sheet.getByRole("button", { name: /Vault/ }).click();
  await expect(ui(page).locator(".prose-note h1")).toHaveText("Tomato toast");
  // Always: Vault means no applet's: the tap now carries on to Vault (not Recipe box), with no card
  await tapNote(page, "Tomato toast");
  await expectInVault(page, VAULT, await noteId("Recipes/Tomato toast"), "Tomato toast");
  await expect(page.locator('iframe.applet-frame[title="Recipe box"]')).toHaveCount(0);
  await page.goto("/settings/applets");
  await page.getByRole("list", { name: "Defaults" }).getByRole("button", { name: "Clear" }).click();
  await tapNote(page, "Tomato toast");
  await expect(frame(page).locator("#opened")).toHaveText("Opened: Recipes/Tomato toast");
});

test("changed code is seen at the tap: the recipe opens plain with a line, and nothing runs", async ({ page }) => {
  await allowApplet(page, "Recipe box");
  const st = hubState();
  const cur = await api(st, "GET", `notes?id=${encodeURIComponent("Applets/Recipes")}`);
  await api(st, "PATCH", `notes/${cur.id}`, { content: `${cur.content}\n<!-- changed -->`, if_updated_at: cur.updatedAt });
  try {
    await tapNote(page, "Tomato toast");
    await expect(ui(page).locator(".open-line")).toContainText("Recipe box or Cook mode can open this.");
    await expect(page.locator("iframe.applet-frame:visible")).toHaveCount(0);
  } finally {
    const now = await api(st, "GET", `notes?id=${cur.id}`);
    await api(st, "PATCH", `notes/${cur.id}`, { content: cur.content, if_updated_at: now.updatedAt });
  }
});

test("if reading the applets fails at the tap, the note opens in Vault: never in an applet on a list read before", async ({ page }) => {
  await allowApplet(page, "Recipe box");
  const st = hubState();
  const cur = await api(st, "GET", `notes?id=${encodeURIComponent("Applets/Recipes")}`);
  await page.goto(`/v/${VAULT}?with=vault`);
  await expect(ui(page).getByRole("list", { name: "Applets" })).toBeVisible();
  // the app has read the applets; now the applet's code changes, and the vault won't list its applets again
  await api(st, "PATCH", `notes/${cur.id}`, { content: `${cur.content}\n<!-- changed -->`, if_updated_at: cur.updatedAt });
  await page.route(readsApplets, (r) => r.abort());
  try {
    await notes(page).getByRole("link", { name: /^Tomato toast/ }).click();
    await expectInVault(page, VAULT, await noteId("Recipes/Tomato toast"), "Tomato toast");
    await expect(page.locator('iframe.applet-frame[title="Recipe box"]')).toHaveCount(0);
  } finally {
    const now = await api(st, "GET", `notes?id=${cur.id}`);
    await api(st, "PATCH", `notes/${cur.id}`, { content: cur.content, if_updated_at: now.updatedAt });
  }
});

test("Back from a note's sheet closes it", async ({ page }) => {
  await allowApplet(page, "Recipe box");
  await allowApplet(page, "Cook mode");
  await tapNote(page, "Tomato toast");
  await expect(ui(page).getByRole("dialog", { name: "Open with" })).toBeVisible();
  await page.goBack();
  await expect(ui(page).getByRole("dialog")).toHaveCount(0);
});

test("a tag the vault's settings give a role to is no applet's: a note with it opens in Vault, with no line and no card", async ({ page }) => {
  await allowApplet(page, "Recipe box");
  const st = hubState();
  // as Parachute's web app writes it: the vault's settings note, metadata.notes.tagRoles
  const settings = await api(st, "POST", "notes", { path: ".parachute/notes/settings", content: "", metadata: { notes: { schemaVersion: 1, tagRoles: { pinned: "recipe" } } } });
  try {
    await tapNote(page, "Tomato toast");
    await expectInVault(page, VAULT, await noteId("Recipes/Tomato toast"), "Tomato toast");
    await expect(page.getByRole("button", { name: "Allow" })).toHaveCount(0);
    await expect(page.locator('iframe.applet-frame[title="Recipe box"]')).toHaveCount(0);
  } finally {
    await api(st, "DELETE", `notes/${settings.id}`);
  }
});

test("an applet's own note opens in Vault as a note and never starts it", async ({ page }) => {
  await allowApplet(page, "Recipe box");
  await tapNote(page, "Recipes");
  await expectInVault(page, VAULT, await noteId("Applets/Recipes"), "Recipes");
  await expect(page.locator('iframe.applet-frame[title="Recipe box"]')).toHaveCount(0);
});

test("Back from an applet the note's line led to lands on the note, and decides nothing again", async ({ page }) => {
  const st = hubState();
  const applet = await api(st, "POST", "notes", { path: "Applets/Solo", extension: "html", tags: ["applet"], content: "<h1 id=solo>Solo</h1>",
    metadata: { applet: { contract: 2, id: "solo", name: "Solo", access: [{ vault: "here", allow: [{ path: "Recipes/", verbs: ["read"] }] }] }, opens: [{ type: "solo", path: "Recipes/" }] } });
  const note = await api(st, "POST", "notes", { path: "Recipes/Solo dish", content: "# Solo dish", tags: ["solo"] });
  try {
    await tapNote(page, "Solo dish");
    await ui(page).locator(".open-line").getByRole("link", { name: /Solo can open this/ }).click();
    await page.getByRole("button", { name: "Allow" }).click();
    await expect(frame(page).locator("#solo")).toBeVisible();
    await page.goBack();
    await expect(ui(page).locator(".prose-note h1")).toHaveText("Solo dish");
    await expect(page).toHaveURL(/\/n\//);
    await page.waitForTimeout(1000);
    await expect(page).toHaveURL(/\/n\//);
  } finally {
    await api(st, "DELETE", `notes/${note.id}`);
    await api(st, "DELETE", `notes/${applet.id}`);
  }
});

// T-476: a tap in an applet on a note no applet claims opens Parachute's own Vault at once, decided from what this device
// read before (shell/frameDeps.ts `vaultAtTap`): never through the note's route (its own sealed frame), and no read of
// the applets at the tap. A note an applet claims still goes through the note's route and the applets as read now.
test("a tap in an applet: a note no applet claims opens in Vault without the note's route; a claimed one is judged on the applets as read now", async ({ page }) => {
  test.setTimeout(90_000);
  const st = hubState();
  const [welcome, toast] = await Promise.all(["Welcome", "Recipes/Tomato toast"].map(noteId));
  const code = `import { Linked } from "parachute";
export default function Taps() { return <main><h1 id="taps">Taps</h1><p id="said"><Linked text={${JSON.stringify(`${VAULT}:${welcome} and ${VAULT}:${toast}`)}} /></p></main>; }
`;
  const applet = await api(st, "POST", "notes", { path: "Applets/Taps", extension: "tsx", tags: ["applet"], content: code,
    metadata: { applet: { contract: 2, id: "taps", name: "Taps", glyph: "⌁", access: [{ vault: "here", allow: [{ path: "Recipes/", verbs: ["read"] }] }] }, app: ["open"] } });
  const recipes = await api(st, "GET", `notes?id=${encodeURIComponent("Applets/Recipes")}`);
  // every address the app goes to, in order (the note's route shows as /n/ before Vault replaces it)
  await page.addInitScript(() => {
    const w = window as unknown as { __went: string[] };
    w.__went = [];
    for (const k of ["pushState", "replaceState"] as const) { const f = history[k].bind(history); history[k] = (s, u, url) => { if (url) w.__went.push(String(url)); return f(s, u, url); }; }
  });
  const taps = page.frameLocator('iframe.applet-frame[title="Taps"]');
  const went = () => page.evaluate(() => (window as unknown as { __went: string[] }).__went.splice(0));
  const appletReads: string[] = [];
  page.on("request", (r) => { if (new URL(r.url()).searchParams.get("tag") === "applet") appletReads.push(r.url()); });
  let first = true;
  const open = async () => {
    await page.goto(`/v/${VAULT}?with=vault`);
    await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Taps/ }).click();
    // asked once, then it runs
    if (first) { await page.getByRole("button", { name: "Allow" }).click(); first = false; }
    await expect(taps.getByRole("link", { name: `${VAULT}:${welcome}` })).toBeVisible();
    await page.waitForTimeout(500);
    await went(); appletReads.length = 0;
  };
  try {
    await allowApplet(page, "Recipe box");
    await open();
    await taps.getByRole("link", { name: `${VAULT}:${welcome}` }).click();
    await expectInVault(page, VAULT, welcome, "Welcome");
    expect((await went()).filter((u) => u.includes("/n/")), "the note's route").toEqual([]);
    expect(appletReads, "a read of the applets at the tap").toEqual([]);

    // the Recipe box's code changes and the vault won't list its applets: the copy still says it may open the recipe,
    // so the note's route decides, on the applets as read now, and that read fails: Vault, never the Recipe box
    await open();
    await api(st, "PATCH", `notes/${recipes.id}`, { content: `${recipes.content}\n<!-- changed -->`, if_updated_at: recipes.updatedAt });
    await page.route(readsApplets, (r) => r.abort());
    await taps.getByRole("link", { name: `${VAULT}:${toast}` }).click();
    await expectInVault(page, VAULT, toast, "Tomato toast");
    expect((await went()).some((u) => u.includes("/n/")), "the note's route").toBe(true);
    await expect(page.locator('iframe.applet-frame[title="Recipe box"]')).toHaveCount(0);
  } finally {
    await page.unrouteAll();
    const now = await api(st, "GET", `notes?id=${recipes.id}`);
    if (now.content !== recipes.content) await api(st, "PATCH", `notes/${recipes.id}`, { content: recipes.content, if_updated_at: now.updatedAt });
    await api(st, "DELETE", `notes/${applet.id}`);
  }
});

// T-476: the note's route decides first from what this device read before (frame/open/useOpenWith.ts "copy-first"): a note
// no applet claims shows at once, without waiting for the hub's list of applets; one an applet claims waits for it, and
// never opens in the applet on the copy alone.
test("the note's route: an unclaimed note opens without waiting for the hub's applets; a claimed one waits for them", async ({ page }) => {
  await allowApplet(page, "Recipe box");
  await page.goto(`/v/${VAULT}?with=vault`);
  await expect(ui(page).getByRole("list", { name: "Applets" })).toBeVisible();
  // the hub's list of applets answers only when let through (below)
  let through = () => {};
  const held = new Promise<void>((r) => { through = r; });
  await page.route(readsApplets, async (r) => { await held; await r.continue().catch(() => {}); });
  try {
    await tapNote(page, "Welcome");
    await expectInVault(page, VAULT, await noteId("Welcome"), "Welcome");
    await tapNote(page, "Tomato toast");
    await expect(ui(page).getByRole("status").filter({ hasText: "Opening…" })).toBeVisible();
    await page.waitForTimeout(2000);
    await expect(page.locator('iframe.applet-frame[title="Recipe box"]:visible')).toHaveCount(0);
    await expect(page).toHaveURL(/\/n\//);
    // the hub answers: the recipe opens in the applet the person allowed
    through();
    await expect(frame(page).locator("#opened")).toHaveText("Opened: Recipes/Tomato toast");
  } finally { through(); await page.unrouteAll({ behavior: "ignoreErrors" }); }
});

// T-476: where the open bundle leaves Parachute's own out (as a bundle of the person's own that names no publisher), a
// note opens in the plain view, the note's route itself, drawn from the copy when that is all it does; when the hub's
// answer for it differs, it is drawn again (vault.note `kept`, the `changed` note event).
test("no Vault in the bundle: a note shown plain from its copy is drawn again when the hub's answer differs", async ({ page }) => {
  const st = hubState();
  const stamp = Date.now().toString(36);
  const made = await api(st, "POST", "notes", { path: `Redraw ${stamp}`, content: `# Redraw ${stamp}\n\nfirst words` });
  await writeBundle({ publishers: [] });
  try {
    // the bundle as the vault has it now (the app reads it again behind the copy it starts from)
    for (let i = 0; i < 2; i++) { await page.goto(`/v/${VAULT}?with=vault`); await page.waitForTimeout(1500); }
    await tapNote(page, `Redraw ${stamp}`);
    await expect(ui(page).locator(".prose-note")).toContainText("first words");
    await expect(page).toHaveURL(/\/n\//);
    const cur = await api(st, "GET", `notes?id=${made.id}`);
    await api(st, "PATCH", `notes/${made.id}`, { content: `# Redraw ${stamp}\n\nsecond words`, if_updated_at: cur.updatedAt });
    await tapNote(page, `Redraw ${stamp}`);
    await expect(ui(page).locator(".prose-note")).toContainText("second words");
    await expect(page).toHaveURL(/\/n\//);
  } finally {
    await clearBarAndHome();
    await api(st, "DELETE", `notes/${made.id}`).catch(() => {});
  }
});

// T-476: a long-press on a note link in an applet asks with Open with… on the applets as the hub has them now, never on
// the copies, even when the person's Always for the type is Vault (which, from the copies, only shows the note)
test("a long-press in an applet asks on the applets as the hub has them now, even with Always: Vault", async ({ page }) => {
  test.setTimeout(90_000);
  const st = hubState();
  const toast = await noteId("Recipes/Tomato toast");
  const code = `import { Linked } from "parachute";
export default function Asks() { return <main><h1 id="asks">Asks</h1><p id="said"><Linked text={${JSON.stringify(`${VAULT}:${toast}`)}} /></p></main>; }
`;
  const applet = await api(st, "POST", "notes", { path: "Applets/Asks", extension: "tsx", tags: ["applet"], content: code,
    metadata: { applet: { contract: 2, id: "asks", name: "Asks", glyph: "⌁", access: [{ vault: "here", allow: [{ path: "Recipes/", verbs: ["read"] }] }] }, app: ["open"] } });
  const asks = page.frameLocator('iframe.applet-frame[title="Asks"]');
  const sheet = ui(page).getByRole("dialog", { name: "Open with" });
  let through = () => {};
  try {
    await allowApplet(page, "Recipe box");
    // Always: Vault for recipes
    await page.goto(`/v/${VAULT}?with=vault`);
    await notes(page).getByRole("link", { name: /^Tomato toast/ }).click({ button: "right" });
    await expect(sheet.getByRole("checkbox")).toBeChecked();
    await sheet.getByRole("button", { name: /Vault/ }).click();
    await expect(ui(page).locator(".prose-note h1")).toHaveText("Tomato toast");
    await page.goto(`/v/${VAULT}?with=vault`);
    await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Asks/ }).click();
    await page.getByRole("button", { name: "Allow" }).click();
    await expect(asks.getByRole("link", { name: `${VAULT}:${toast}` })).toBeVisible();
    await page.waitForTimeout(500);
    // the hub's list of applets answers only when let through
    const held = new Promise<void>((r) => { through = r; });
    await page.route(readsApplets, async (r) => { await held; await r.continue().catch(() => {}); });
    await asks.getByRole("link", { name: `${VAULT}:${toast}` }).click({ button: "right" });
    await expect(page).toHaveURL(/\/n\/.*with=choose/);
    await page.waitForTimeout(2000);
    await expect(sheet.getByRole("button", { name: /Recipe box/ }), "a choice drawn from the copies").toHaveCount(0);
    through();
    await expect(sheet.getByRole("button", { name: /Recipe box/ })).toBeVisible();
  } finally {
    through();
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await api(st, "DELETE", `notes/${applet.id}`).catch(() => {});
  }
});
