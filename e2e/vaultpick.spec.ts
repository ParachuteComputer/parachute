// docs/ACCESS.md proposal 5: an applet that reaches across vaults reaches only the vaults the person ticks for it. On
// the real hub's three vaults (kitchen, the main vault; letters; pantry), in the web build: Parachute's own Vault, which
// has no pick since T-476 and lists every vault, with a vault hidden kept on a device without the key and signed into
// the main vault on two devices with one key (the second follows it); a test applet with a card, whose ticks decide what
// it reaches, and which is refused pantry through `vaults` and `sharing`; and Journal and Capture, a pick of one. The
// second lock (every word, each call) is src/shell/vaultPick.test.ts.
import { readFileSync } from "node:fs";
import { devices, expect, test, type Browser, type Page } from "./test";
import { api, hubState, mintToken, record, VAULT } from "./hub";
import { newKey } from "./keys";
// its own sign-in (e2e/pick.setup.ts writes it; a spec can't import a setup file)
const PICK_SIGNED_IN = "e2e/.pick-signed-in.json";

test.use({ storageState: PICK_SIGNED_IN });
const REACH = readFileSync(new URL("./fixtures/pick/Reach.tsx", import.meta.url), "utf8");
const { defaultBrowserType: _b, ...phone } = devices["Pixel 7"];
const vaultApplet = `/v/${VAULT}/a/parachute%3Avault`;
const frame = (page: Page) => page.frameLocator('iframe.applet-frame');
const line = (page: Page) => page.locator("p.pick-line");
const sheet = (page: Page) => page.getByRole("dialog", { name: /^Which vaults may .* reach\?$|^Where does .* work\?$/ });

/** A device with no picks kept on it (the shared start ticked every vault for Parachute's own): `key`, the person's. */
async function device(browser: Browser, key?: string): Promise<Page> {
  const ctx = await browser.newContext({ ...phone, storageState: PICK_SIGNED_IN });
  // (Vault's line to connect an AI hidden here, as a person does with its ×: on a hub without the list of writers it
  // shows until hidden, and these walks are about the line of what Vault reaches, which comes after it)
  await ctx.addInitScript(() => { try { localStorage.setItem("parachute.vault.connect-line.v1", JSON.stringify(["kitchen", "letters", "pantry"])); } catch { /* none */ } });
  await ctx.addInitScript(() => { if (window === window.top && !sessionStorage.getItem("picks-cleared")) { localStorage.removeItem("parachute.picks.v1"); sessionStorage.setItem("picks-cleared", "1"); } });
  if (key) await ctx.addInitScript((k) => { if (window === window.top) (window as unknown as { __parachuteE2EKey: string }).__parachuteE2EKey = k; }, key);
  const page = await ctx.newPage();
  // applets run once this device's self-test has passed (a new device runs it first)
  await page.goto("/settings/applets");
  await expect(page.getByRole("status").filter({ hasText: /approved code only|run sealed/ })).toBeVisible({ timeout: 45_000 });
  return page;
}

/** Tick (or untick) vaults on the shell's sheet, then Save: a press counts only once the sheet has settled. */
async function pick(page: Page, set: Record<string, boolean>) {
  await expect(sheet(page)).toBeVisible();
  for (const [vault, on] of Object.entries(set)) await sheet(page).getByRole("checkbox", { name: new RegExp(`^${vault}\\b`) }).or(sheet(page).getByRole("radio", { name: new RegExp(`^${vault}\\b`) })).setChecked(on);
  await page.waitForTimeout(800);
  await sheet(page).getByRole("button", { name: "Save" }).click();
  await expect(sheet(page)).toHaveCount(0);
}

/** Vault's list of every vault the person holds (T-476): their own, then those shared with them. */
const yours = (page: Page) => frame(page).getByRole("region", { name: "Yours" });
const hiddenLine = (page: Page, n: number) => frame(page).getByRole("button", { name: `Hidden · ${n}` });
/** Hide a vault from Vault's list, as a person does: Hide a vault, its Hide, Done. */
async function hide(page: Page, vault: string) {
  await frame(page).getByRole("button", { name: "Hide a vault" }).click();
  await frame(page).getByRole("button", { name: `Hide ${vault}` }).click();
  await expect(yours(page).locator(`[data-vault="${vault}"]`)).toHaveCount(0);
  await frame(page).getByRole("button", { name: "Done" }).click();
}

const tagged = async (tag: string) => { const r = await api(hubState(), "GET", `notes?tag=${tag}&include_metadata=true`); return (Array.isArray(r) ? r : r.notes ?? []) as { id: string; path: string }[]; };
test.afterEach(async () => {
  for (const n of await tagged("parachute-approval")) if (/\/parachute:|\/Reach|Approvals\/[^/]+\/kitchen\/[0-9A-Z]{26}$/.test(n.path)) await api(hubState(), "DELETE", `notes/${n.id}`);
  // the signed main choice, kept in every vault of the person's (T-476)
  for (const v of [VAULT, "letters", "pantry"]) for (const n of await taggedIn(v, "parachute-approval")) if (n.path.endsWith("/parachute-main-vault")) await api({ origin: hubState().origin, token: mintToken(`vault:${v}:write`) }, "DELETE", `notes/${n.id}`, undefined, v);
});
const taggedIn = async (vault: string, tag: string) => { const r = await api({ origin: hubState().origin, token: mintToken(`vault:${vault}:read`) }, "GET", `notes?tag=${tag}&include_metadata=true`, undefined, vault); return (Array.isArray(r) ? r : r.notes ?? []) as { id: string; path: string; metadata?: Record<string, unknown> }[]; };
/** The main vault's choice, on Settings › You (T-476: Settings is a list of pages). */
const mainRadio = (page: Page, vault: string) => page.getByRole("group", { name: "Main vault" }).getByRole("radio", { name: vault });
const toYou = async (page: Page) => { await page.goto("/settings/you"); await expect(page.getByRole("group", { name: "Main vault" })).toBeVisible({ timeout: 20_000 }); };

test("with the person's key: the main vault chosen on one device is signed into every vault of theirs, a second device follows it, and a choice no key signed counts for nothing", async ({ browser }) => {
  test.setTimeout(150_000);
  const key = newKey();
  const a = await device(browser, key);
  await toYou(a);
  await expect(mainRadio(a, VAULT)).toBeChecked();
  await mainRadio(a, "letters").check();
  // signed after the device unlock, and kept in each of their vaults (a new device finds it in whichever it reads first)
  await expect.poll(() => a.evaluate(() => (window as unknown as { __parachuteE2EApprovals?: string[] }).__parachuteE2EApprovals ?? [])).toContain("Main vault");
  for (const v of [VAULT, "letters", "pantry"]) await expect.poll(async () => (await taggedIn(v, "parachute-approval")).some((n) => n.path.endsWith("/parachute-main-vault")), { timeout: 15_000 }).toBe(true);

  // a second device with the same key, which starts on the first by name: it follows the signed choice
  const b = await device(browser, key);
  await toYou(b);
  await expect(mainRadio(b, "letters")).toBeChecked({ timeout: 20_000 });

  // a record that only says pantry is main (written with a vault's key, signed by no key the person trusts): ignored
  const kept = (await taggedIn("pantry", "parachute-approval")).find((n) => n.path.endsWith("/parachute-main-vault"))!;
  const forged = JSON.parse(JSON.stringify(kept.metadata!.approval)) as { content: string };
  const c = JSON.parse(forged.content) as { n: number; vaults: { hub: string; vault: string }[] };
  forged.content = JSON.stringify({ ...c, n: c.n + 100, vaults: [{ ...c.vaults[0], vault: "pantry" }] });
  await api({ origin: hubState().origin, token: mintToken("vault:pantry:write") }, "PATCH", `notes/${kept.id}`, { metadata: { ...kept.metadata, approval: forged }, force: true }, "pantry");
  const c2 = await device(browser, key);
  await toYou(c2);
  await expect(mainRadio(c2, "letters")).toBeChecked({ timeout: 20_000 });
  await a.context().close(); await b.context().close(); await c2.context().close();
});

test("Vault lists every vault the device holds, with no line and no ticking; on a device without the key, a vault hidden stays hidden there", async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await device(browser);
  await page.goto(vaultApplet);
  // it opens on the main vault the first time, its list one tap away (Your vaults)
  await expect(frame(page).getByRole("heading", { level: 1, name: VAULT })).toBeVisible();
  await frame(page).getByRole("button", { name: "Your vaults" }).first().click();
  // no pick: no line over it, no sheet, and every vault the device holds is on its list
  await expect(frame(page).getByRole("heading", { level: 1, name: "Vaults" })).toBeVisible();
  await expect(line(page)).toHaveCount(0);
  for (const v of [VAULT, "letters", "pantry"]) await expect(yours(page).locator(`[data-vault="${v}"]`)).toBeVisible();
  await expect(yours(page).locator(`[data-vault="${VAULT}"]`)).toContainText("main");
  await hide(page, "pantry");
  // kept on this device: a reload keeps it, and the Hidden line shows it again
  await page.reload();
  await expect(yours(page).locator('[data-vault="letters"]')).toBeVisible();
  await expect(yours(page).locator('[data-vault="pantry"]')).toHaveCount(0);
  await hiddenLine(page, 1).click();
  await frame(page).getByRole("button", { name: "Show pantry" }).click();
  await expect(yours(page).locator('[data-vault="pantry"]')).toBeVisible();
  // a way in to any vault it holds opens it (Home's count of changes leads there): no "isn't one of Vault's vaults"
  await page.goto(`${vaultApplet}?vault=pantry&show=changes`);
  await expect(frame(page).getByRole("heading", { name: "Changes" })).toBeVisible();
  await expect(line(page)).toHaveCount(0);
  await page.context().close();
});

test("with the person's key: a vault hidden is signed into the main vault, a second device follows it, and showing it again holds there too", async ({ browser }) => {
  test.setTimeout(150_000);
  const key = newKey();
  const a = await device(browser, key);
  await a.goto(vaultApplet);
  await frame(a).getByRole("button", { name: "Your vaults" }).first().click();
  await expect(yours(a).locator('[data-vault="letters"]')).toBeVisible();
  await hide(a, "letters");
  // signed after the device unlock, and kept in the main vault beside the applets' approvals
  expect(await a.evaluate(() => (window as unknown as { __parachuteE2EApprovals?: string[] }).__parachuteE2EApprovals)).toContain("Vault: hidden vaults");
  await expect.poll(async () => (await tagged("parachute-approval")).some((n) => n.path.endsWith("/parachute:vault-hidden"))).toBe(true);

  // a second device with the same key: letters is hidden there too
  const b = await device(browser, key);
  await b.goto(vaultApplet);
  await frame(b).getByRole("button", { name: "Your vaults" }).first().click();
  await expect(yours(b).locator(`[data-vault="${VAULT}"]`)).toBeVisible();
  await expect(yours(b).locator('[data-vault="letters"]')).toHaveCount(0);
  await expect(hiddenLine(b, 1)).toBeVisible();

  // the first shows it again: the second, opened again, follows the newest
  await hiddenLine(a, 1).click();
  await frame(a).getByRole("button", { name: "Show letters" }).click();
  await expect(yours(a).locator('[data-vault="letters"]')).toBeVisible();
  await b.reload();
  await expect(yours(b).locator('[data-vault="letters"]')).toBeVisible();
  await expect(frame(b).getByRole("button", { name: /^Hidden/ })).toHaveCount(0);

  // someone without the key (an AI with a write key to the main vault) deletes the approval: a device that saw it can't
  // confirm any list, and hides nothing (hiding is for looks; nothing is reached that wasn't)
  for (const n of await tagged("parachute-approval")) if (n.path.endsWith("/parachute:vault-hidden")) await api(hubState(), "DELETE", `notes/${n.id}`);
  await b.reload();
  for (const v of [VAULT, "letters", "pantry"]) await expect(yours(b).locator(`[data-vault="${v}"]`)).toBeVisible();
  await a.context().close(); await b.context().close();
});

test("an applet with a card: ticks on its card decide what it reaches; pantry, unticked, is refused through vaults and sharing, and recent reads only what was ticked", async ({ browser }) => {
  test.setTimeout(150_000);
  const made = await record(hubState(), "create", { path: "Applets/Reach", extension: "tsx", body: REACH, tags: ["applet"],
    fields: { applet: { contract: 2, id: "reach-test", name: "Reach", glyph: "◇", access: [{ vault: "here", allow: [{ path: "Reach/", verbs: ["read"] }] }] }, app: ["vaults", "sharing", "recent"] } });
  const page = await device(browser);
  try {
    await page.goto(`/v/${VAULT}/a/${made.id}`);
    const card = page.getByRole("region", { name: /is asking for access/ });
    await expect(card).toBeVisible();
    // its card says it reaches only the vaults you give it, and asks which: the home (its own vault too) ticked
    await expect(card).toContainText("the vaults you give it");
    await expect(card.getByRole("group", { name: "Which vaults may it reach?" })).toBeVisible();
    await expect(card.getByRole("checkbox", { name: new RegExp(`^${VAULT}\\b`) })).toBeChecked();
    await card.getByRole("checkbox", { name: /^letters\b/ }).check();
    await card.getByRole("button", { name: "Allow" }).click();
    const reached = frame(page).getByRole("list", { name: "What it reached" });
    await expect(reached).toContainText(`given: ${VAULT}, letters`);
    await expect(reached).toContainText("pantry query: refused (not one of the vaults you gave it)");
    await expect(reached).toContainText("pantry access: refused (not one of the vaults you gave it)");
    await expect(reached).toContainText(/recent from: (kitchen|letters)/);
    await expect(reached).not.toContainText(/recent from: .*pantry/);
  } finally {
    await api(hubState(), "DELETE", `notes/${made.id}`).catch(() => {});
    await page.context().close();
  }
});

test("an applet allowed with a pick and a section of Settings stays allowed when Settings reads its approval (review: Settings hashed without the pick)", async ({ browser }) => {
  test.setTimeout(150_000);
  const page = await device(browser, newKey());
  const made = await record(hubState(), "create", { path: "Applets/Glancer", extension: "tsx", tags: ["applet"], body: "export default function G() { return <main><p id=\"g\">glancing</p></main>; }\n",
    fields: { applet: { contract: 2, id: "glancer-test", name: "Glancer", glyph: "◇", note: "a test applet", access: [], screens: [{ id: "home", name: "Glancer" }] }, app: ["vaults"], settings: { name: "A glance across", screen: "home" } } });
  try {
    await page.goto(`/v/${VAULT}/a/${made.id}`);
    const card = page.getByRole("region", { name: /is asking for access/ });
    await card.getByRole("checkbox", { name: /^letters\b/ }).check();
    await card.getByRole("button", { name: "Allow" }).click();
    await expect(frame(page).locator("#g")).toHaveText("glancing");
    // the pick changed afterwards (a newer approval than this device's grant): pantry too
    await page.locator("header.bar").getByRole("button", { name: "Menu" }).click();
    await page.getByRole("button", { name: "Vaults it reaches" }).click();
    await pick(page, { pantry: true });
    await expect(frame(page).locator("#g")).toHaveText("glancing");
    // Settings checks the signed approval, with the pick in its hash: its section shows, and the grant stays
    await page.goto("/settings/applets");
    await expect(page.getByRole("region", { name: "A glance across" }).frameLocator("iframe").locator("#g")).toHaveText("glancing", { timeout: 20_000 });
    await page.waitForTimeout(2000);
    await page.goto(`/v/${VAULT}/a/${made.id}`);
    // still allowed: no card, only the Open a load (not a tap) waits behind
    await page.getByRole("button", { name: "Open Glancer" }).click();
    await expect(page.getByRole("region", { name: /is asking for access/ })).toHaveCount(0);
    await expect(frame(page).locator("#g")).toHaveText("glancing");
  } finally {
    await api(hubState(), "DELETE", `notes/${made.id}`).catch(() => {});
    await page.context().close();
  }
});

// Journal and Capture keep their notes in one vault: a pick of one, among the person's own vaults (the next step of
// proposal 5). Home's line into Inbox/ is Capture's inbox, so it follows Capture.
test("Journal works in the vault you pick: the line names the main vault; picked letters, a line written lands there, and it opens there from then on", async ({ browser }) => {
  test.setTimeout(150_000);
  const stamp = Date.now().toString(36);
  const page = await device(browser);
  const letters = { origin: hubState().origin, token: mintToken("vault:letters:write") };
  const inLetters = async () => ((await api(letters, "GET", `notes?path_prefix=${encodeURIComponent("Journal/")}&include_content=true&limit=100`, undefined, "letters")) as { id: string; content?: string }[]).filter((n) => n.content?.includes(stamp));
  try {
    await page.goto(`/v/${VAULT}/a/parachute%3Ajournal`);
    await expect(line(page)).toContainText(`Works in: ${VAULT}`);
    await line(page).getByRole("button", { name: "Change" }).click();
    await expect(sheet(page)).toHaveAccessibleName("Where does Journal work?");
    await expect(sheet(page).getByRole("radio", { name: new RegExp(`^${VAULT}\\b`) })).toBeChecked();
    await pick(page, { letters: true });
    await expect(page).toHaveURL(/\/v\/letters\/a\/parachute%3Ajournal/);
    const app = frame(page);
    await app.getByLabel("Write in your journal").fill(`Kept in letters ${stamp}.`);
    await app.getByRole("button", { name: "Save" }).click();
    await expect(app.getByText(`Kept in letters ${stamp}.`)).toBeVisible();
    await expect.poll(async () => (await inLetters()).length).toBe(1);
    const inKitchen = ((await api(hubState(), "GET", `notes?path_prefix=${encodeURIComponent("Journal/")}&include_content=true&limit=100`)) as { content?: string }[]).filter((n) => n.content?.includes(stamp));
    expect(inKitchen).toEqual([]);
    // opened from the home's address (the bar, the list): it goes where its notes are
    await page.goto(`/v/${VAULT}/a/parachute%3Ajournal`);
    await expect(page).toHaveURL(/\/v\/letters\/a\/parachute%3Ajournal/);
    // an address naming another vault and a note that isn't there doesn't move it either (review: ?note= skipped the pick)
    await page.goto(`/v/pantry/a/parachute%3Ajournal?note=01KA3Z9V6B2W8XQJ4M7N5P0R1S`);
    await expect(page).toHaveURL(/\/v\/letters\/a\/parachute%3Ajournal/);
    // nor does a note there that isn't Journal's; a journal note there opens where it is (written before, it stays)
    const pantry = { origin: hubState().origin, token: mintToken("vault:pantry:write") };
    const recipe = await api(pantry, "POST", "notes", { path: `Recipes/Soup ${stamp}`, content: "soup" }, "pantry") as { id: string };
    const old = await api(pantry, "POST", "notes", { path: `Journal/2026/11-01/08-00 Older ${stamp}`, tags: ["journal"], content: `Older ${stamp}` }, "pantry") as { id: string };
    try {
      await page.goto(`/v/pantry/a/parachute%3Ajournal?note=${recipe.id}`);
      await expect(page).toHaveURL(/\/v\/letters\/a\/parachute%3Ajournal/);
      await page.goto(`/v/pantry/a/parachute%3Ajournal?note=${old.id}`);
      await expect(frame(page).getByRole("heading", { name: "Journal" })).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`/v/pantry/a/parachute%3Ajournal\\?note=${old.id}`));
    } finally {
      for (const id of [recipe.id, old.id]) await api(pantry, "DELETE", `notes/${id}`, undefined, "pantry").catch(() => {});
    }
  } finally {
    for (const n of await inLetters()) await api(letters, "DELETE", `notes/${n.id}`, undefined, "letters").catch(() => {});
    await page.context().close();
  }
});

test("Capture working in two vaults: one line 'to kitchen ▾' where it writes; a note sent to letters lands there; opened again it starts on the main vault", async ({ browser }) => {
  test.setTimeout(150_000);
  const stamp = Date.now().toString(36);
  const page = await device(browser);
  const at = (vault: string) => (vault === VAULT ? hubState() : { origin: hubState().origin, token: mintToken(`vault:${vault}:write`) });
  const inbox = async (vault: string) => ((await api(at(vault), "GET", `notes?path_prefix=${encodeURIComponent("Inbox/")}&include_content=true&limit=100`, undefined, vault)) as { id: string; content?: string }[]).filter((n) => n.content?.includes(stamp));
  const toLine = page.locator("p.to-line:visible");
  try {
    await page.goto(`/v/${VAULT}/a/parachute%3Acapture`);
    // one vault: Capture as it was, no "to" line
    await expect(frame(page).getByRole("heading", { name: "Capture" })).toBeVisible();
    await expect(toLine).toHaveCount(0);
    await line(page).getByRole("button", { name: "Change" }).click();
    await expect(sheet(page)).toHaveAccessibleName("Where does Capture work?");
    await pick(page, { letters: true });
    await expect(toLine).toContainText(`to ${VAULT} ▾`);
    // to letters, this once
    await toLine.getByRole("button", { name: `Capturing to ${VAULT}: change` }).click();
    await toLine.getByRole("button", { name: "letters" }).click();
    await expect(page).toHaveURL(/\/v\/letters\/a\/parachute%3Acapture\?to=1/);
    await expect(toLine).toContainText("to letters ▾");
    const shown = page.frameLocator("iframe.applet-frame:visible");
    await shown.getByLabel("Write it down").fill(`For letters ${stamp}`);
    await shown.getByRole("button", { name: "Save" }).click();
    await expect.poll(async () => (await inbox("letters")).length).toBe(1);
    expect((await inbox(VAULT)).length).toBe(0);
    // opened again: it starts on the main vault, whatever was chosen last
    await page.goto("/capture");
    await expect(toLine).toContainText(`to ${VAULT} ▾`);
    await expect(page).toHaveURL(new RegExp(`/v/${VAULT}/a/parachute%3Acapture$`));
  } finally {
    for (const v of [VAULT, "letters"]) for (const n of await inbox(v)) await api(at(v), "DELETE", `notes/${n.id}`, undefined, v);
    await page.context().close();
  }
});

test("Capture picked into letters: Home's line into Inbox/ lands in letters too", async ({ browser }) => {
  test.setTimeout(150_000);
  const stamp = Date.now().toString(36);
  const page = await device(browser);
  const at = (vault: string) => (vault === VAULT ? hubState() : { origin: hubState().origin, token: mintToken(`vault:${vault}:write`) });
  const inbox = async (vault: string) => ((await api(at(vault), "GET", `notes?path_prefix=${encodeURIComponent("Inbox/")}&include_content=true&limit=100`, undefined, vault)) as { id: string; content?: string }[]).filter((n) => n.content?.includes(stamp));
  try {
    // Home's line into Inbox/ adds in the main vault while Capture works there
    await page.goto(`/v/${VAULT}/a/parachute%3Ahome`);
    await frame(page).getByLabel("Write something down").fill(`At home first ${stamp}`);
    await frame(page).getByRole("button", { name: "Save" }).click();
    await expect(frame(page).getByText(/Saved to Inbox|Not saved/)).toHaveText(/Saved to Inbox/);
    await expect.poll(async () => (await inbox(VAULT)).length).toBe(1);
    await page.goto(`/v/${VAULT}/a/parachute%3Acapture`);
    await line(page).getByRole("button", { name: "Change" }).click();
    // (ticks since T-476: letters alone)
    await pick(page, { letters: true, [VAULT]: false });
    await expect(page).toHaveURL(/\/v\/letters\/a\/parachute%3Acapture/);
    await page.goto(`/v/${VAULT}/a/parachute%3Ahome`);
    const app = frame(page);
    await app.getByLabel("Write something down").fill(`Into the inbox ${stamp}`);
    await app.getByRole("button", { name: "Save" }).click();
    await expect(app.getByText(/Saved to Inbox|Not saved/)).toHaveText(/Saved to Inbox/);
    await expect.poll(async () => (await inbox("letters")).length).toBe(1);
    // the one written before stays in the home; nothing new lands there
    expect((await inbox(VAULT)).length).toBe(1);
    // Capture's vault not on this device (kept here as a pick of a vault it doesn't hold): Capture says so, and Home's
    // line adds nowhere, never in the home meanwhile
    await page.evaluate((hub) => { const all = JSON.parse(localStorage.getItem("parachute.picks.v1") ?? "{}"); for (const k of Object.keys(all)) if (k.endsWith("|parachute:capture")) all[k] = [{ hub, vault: "attic" }]; localStorage.setItem("parachute.picks.v1", JSON.stringify(all)); }, new URL(hubState().origin).origin);
    await page.goto(`/v/${VAULT}/a/parachute%3Acapture`);
    await expect(page.getByText("Capture works in attic, which isn't on this device yet.")).toBeVisible();
    await page.goto(`/v/${VAULT}/a/parachute%3Ahome`);
    await app.getByLabel("Write something down").fill(`Nowhere ${stamp}`);
    await app.getByRole("button", { name: "Save" }).click();
    await expect(app.getByText(/Saved to Inbox|Not saved/)).toHaveText(/Not saved/);
    expect((await inbox(VAULT)).length).toBe(1);
  } finally {
    for (const n of await inbox("letters")) await api(at("letters"), "DELETE", `notes/${n.id}`, undefined, "letters").catch(() => {});
    for (const n of await inbox(VAULT)) await api(hubState(), "DELETE", `notes/${n.id}`).catch(() => {});
    await page.context().close();
  }
});
