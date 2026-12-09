// One sign-in per Parachute (docs/design/ONE-SIGN-IN.md), on two real hubs: the person's own (three vaults, each with
// an applet) and Techne's (two vaults, one of them given to the person's key). Nobody types a vault's address: each hub
// is signed in to once; it reads the home (docs/design/SCOPES.md), and every other vault the person may reach there is
// a tap away. A second device that signs in to the home Parachute finds Techne on the person's list.
import { expect, test, type Page } from "./test";
import { api, hubState, mintToken, MORE_VAULTS, NOT_GIVEN, ORG_VAULT, techneState, VAULT } from "./hub";
import { approveUntilBack, held, moreVaults, openVault, signInWithKey, ui, vaultRow } from "./helpers";

/** A Parachute in Settings: its vaults, and a line for each vault there this device doesn't read yet. */
/** A Parachute in Settings: the home's is "your Parachute"; another is called by its site (its site beside its name when the name doesn't say it). */
const said = (origin: string) => (origin === hubState().origin ? "your Parachute" : new URL(origin).hostname);
const parachute = (page: Page, origin: string) => page.getByRole("region", { name: `Parachute: ${said(origin)}` });
const home = (method: string, path: string, body?: unknown) => api(hubState(), method, path, body, VAULT);

/** What the home hub is told of a vault's place (core's `PUT /account/vaults/<v>/brief`, from 0.9.1): `main`, so its
 *  `list-vaults` names that vault the person's main one. False when this core has no such door. */
async function hubMain(vault: string, main: boolean): Promise<boolean> {
  const res = await fetch(`${hubState().origin}/account/vaults/${vault}/brief`, {
    method: "PUT", headers: { Authorization: `Bearer ${mintToken(`vault:${vault}:write`)}`, "content-type": "application/json" }, body: JSON.stringify({ main }),
  });
  return res.ok;
}

/** Sign out of everything this test signed in to on the hubs' side: the settings note's list goes too. The hub names no
 *  main vault (a sign-in tells it one, src/vault/words.ts), so each test starts where the hub hasn't said. */
async function tidy() {
  for (const v of [VAULT, ...MORE_VAULTS.map((m) => m.vault)]) await hubMain(v, false);
  for (const n of await home("GET", "notes?tag=parachute-settings&include_metadata=true")) {
    const meta = { ...(n.metadata ?? {}) };
    if (meta.parachute) { delete meta.parachute.hubs; await home("PATCH", `notes/${n.id}`, { metadata: meta, if_updated_at: n.updatedAt }); }
  }
}

// a fresh device: nothing held, not signed in on either hub
test.use({ storageState: { cookies: [], origins: [] } });
test.beforeEach(tidy);
test.afterEach(tidy);

test("sign in once per hub with the key: the home read, every other vault of yours a tap away, none you weren't given; no vault address typed", async ({ page }) => {
  // a fresh device: nothing held
  await page.goto("/");
  await expect(page.getByLabel("Your Parachute's address")).toBeVisible();
  await expect(page.getByLabel("Vault address")).toHaveCount(0);

  // the person's own Parachute, signed in with their key (linked to its owner)
  const asked = await signInWithKey(page, hubState(), VAULT, "Mine");
  // without a key in the page (the web build), the hub asks twice: to list the vaults, then to read the home
  expect(asked).toBe(2);
  expect(Object.keys(await held(page))).toEqual([VAULT]);
  // one Parachute, in Settings: the home, and a line for each other vault
  await page.goto("/settings/vaults");
  await expect(parachute(page, hubState().origin).getByRole("link", { name: `Open ${VAULT}`, exact: true })).toBeVisible();
  await moreVaults(page, parachute(page, hubState().origin));
  for (const m of MORE_VAULTS) {
    await expect(parachute(page, hubState().origin).getByRole("link", { name: `Open ${m.vault}`, exact: true })).toHaveCount(0);
    await expect(parachute(page, hubState().origin).getByRole("button", { name: `Open ${m.vault}`, exact: true })).toBeVisible();
  }

  // Techne's, as someone else's: only the vault the person was given
  expect(await signInWithKey(page, techneState(), ORG_VAULT)).toBe(2);
  // two Parachutes: each its own part in Settings, the home's first
  await page.goto("/settings/vaults");
  const org = parachute(page, techneState().origin);
  await expect(org.getByRole("link", { name: `Open ${ORG_VAULT}`, exact: true })).toBeVisible();
  await vaultRow(page, ORG_VAULT);
  await expect(org.getByRole("combobox", { name: `Whose ${ORG_VAULT} is` })).toHaveValue("theirs");
  await expect(page.getByRole("link", { name: `Open ${NOT_GIVEN}`, exact: true })).toHaveCount(0);
  // with the home's list of vaults it doesn't read drawn and open: the one not given isn't on any
  await moreVaults(page);
  await expect(page.getByRole("button", { name: `Open ${NOT_GIVEN}`, exact: true })).toHaveCount(0);
  await expect(page.getByRole("region", { name: /^Parachute: / }).first()).toHaveAccessibleName("Parachute: your Parachute");

  // another vault, opened: the hub asks to read that one, and its applet runs through that vault's own token
  expect(await openVault(page, "letters")).toBe(1);
  await page.goto("/applets");
  await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Post/ }).filter({ hasText: "letters" }).click();
  await page.getByRole("button", { name: "Allow" }).click();
  await expect(page.frameLocator("iframe.applet-frame:visible").getByText("In letters.")).toBeVisible();

  // the person's list of Parachutes: the home is written at sign-in (Parachute's own applets write there), so both are
  // listed there
  const listed = async () => ((await home("GET", "notes?tag=parachute-settings&include_metadata=true"))[0]?.metadata?.parachute?.hubs ?? []).map((h: { hub: string }) => h.hub).sort();
  await expect.poll(listed).toEqual([hubState().origin, techneState().origin].sort());

  // Settings: one place per Parachute; whose came from the one answer for all its vaults
  await page.goto("/settings/vaults");
  const s = parachute(page, hubState().origin);
  for (const v of [VAULT, "letters"]) { await vaultRow(page, v); await expect(s.getByRole("combobox", { name: `Whose ${v} is` })).toHaveValue("mine"); }
  await expect(s).toContainText("reads and changes notes");
  await vaultRow(page, ORG_VAULT);
  await expect(parachute(page, techneState().origin).getByRole("combobox", { name: `Whose ${ORG_VAULT} is` })).toHaveValue("theirs");
});

test("each vault keeps a sign-in of its own: one refreshed, the others untouched", async ({ page }) => {
  await signInWithKey(page, hubState(), VAULT, "Mine");
  for (const m of MORE_VAULTS) await openVault(page, m.vault);
  type Rec = { vault: string; accessToken: string; refreshToken: string; clientId: string };
  const held = () => page.evaluate(() => JSON.parse(localStorage.getItem("parachute.vaults.v1")!) as Rec[]);
  const before = await held();
  // three vaults, one registration of the app, a token pair each
  expect(before.map((v) => v.vault).sort()).toEqual([VAULT, ...MORE_VAULTS.map((m) => m.vault)].sort());
  expect(new Set(before.map((v) => v.clientId)).size).toBe(1);
  expect(new Set(before.map((v) => v.refreshToken)).size).toBe(3);
  // pantry's token is spoiled: its next read is refused, so the app refreshes pantry's own sign-in
  await page.evaluate(() => {
    const vaults = JSON.parse(localStorage.getItem("parachute.vaults.v1")!) as { vault: string; accessToken: string }[];
    for (const v of vaults) if (v.vault === "pantry") v.accessToken = "spoiled";
    localStorage.setItem("parachute.vaults.v1", JSON.stringify(vaults));
  });
  await page.goto("/v/pantry?with=vault");
  await expect(ui(page).getByRole("list", { name: "Notes" })).toContainText("Shelves");
  const after = await held();
  const was = (v: string) => before.find((x) => x.vault === v)!, now = (v: string) => after.find((x) => x.vault === v)!;
  expect(now("pantry").refreshToken).not.toBe(was("pantry").refreshToken);
  for (const v of [VAULT, "letters"]) expect(now(v)).toEqual(was(v));
  // and the others still read with theirs
  await page.goto("/v/letters?with=vault");
  await expect(ui(page).getByRole("list", { name: "Notes" })).toContainText("Post");
});

test("a no on the hub's page for one vault keeps what the app held, and says so", async ({ page }) => {
  await signInWithKey(page, hubState(), VAULT, "Mine");
  // the hub says no to pantry (as if the person pressed Deny on its page)
  await page.route((u) => u.pathname === "/oauth/authorize" && u.searchParams.get("vault") === "pantry", async (r) => {
    const u = new URL(r.request().url());
    await r.fulfill({ status: 302, headers: { location: `${u.searchParams.get("redirect_uri")}?error=access_denied&state=${u.searchParams.get("state")}` } });
  });
  await page.goto("/settings/vaults");
  await moreVaults(page);
  await page.getByRole("button", { name: "Open pantry", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("You said no on your Parachute. Nothing changed.");
  await page.getByRole("link", { name: "Open your applets" }).click();
  await expect(ui(page).getByRole("list", { name: "Applets" })).toBeVisible();
  await page.goto("/settings/vaults");
  await expect(page.getByRole("link", { name: "Open pantry", exact: true })).toHaveCount(0);
  await moreVaults(page);
  await expect(page.getByRole("button", { name: "Open pantry", exact: true })).toBeVisible();
  expect(Object.keys(await held(page))).toEqual([VAULT]);
});

test("on a hub the person runs, they say which of its vaults are theirs; the others come in as someone else's", async ({ page }) => {
  await signInWithKey(page, hubState(), VAULT, "Mine", async (p) => {
    await expect(p.getByRole("group", { name: /Which vaults on .* are yours\?/ })).toBeVisible();
    // all ticked to begin with: a good default for a hub of one's own
    for (const v of [VAULT, "letters", "pantry"]) await expect(p.getByRole("checkbox", { name: v })).toBeChecked();
    await p.getByRole("checkbox", { name: "pantry" }).uncheck();
    // the home is one of the person's own: pantry isn't offered any more
    await expect(p.getByRole("radio", { name: "pantry" })).toHaveCount(0);
  });
  await openVault(page, "pantry");
  await page.goto("/settings/vaults");
  await vaultRow(page, "pantry");
  await expect(page.getByRole("combobox", { name: "Whose pantry is" })).toHaveValue("theirs");
  await vaultRow(page, VAULT);
  await expect(page.getByRole("combobox", { name: `Whose ${VAULT} is` })).toHaveValue("mine");
});

test("on a hub that names the person's main vault, a new device opens it as home without asking which vaults are theirs (T-617)", async ({ page }) => {
  test.skip(!(await hubMain("letters", true)), "this core names no main vault (core 0.9.1 and later do)");
  // what the sign-in writes in letters as the home (its settings), taken out after: the other tests read the homes
  // (a schema-34 list leaves Parachute's plumbing out, the settings among it, unless asked for; older cores ignore it)
  const letters = { ...hubState(), token: mintToken("vault:letters:write") };
  const ids = async () => ((await api(letters, "GET", "notes?limit=500&include_hidden=true", undefined, "letters")) as { id: string }[]).map((n) => n.id);
  const before = new Set(await ids());
  try {
    await signInWithKey(page, hubState(), "letters", "Mine", async () => { throw new Error("asked which vaults are theirs, though the hub named the main one"); });
    expect(Object.keys(await held(page))).toEqual(["letters"]);
    await page.goto("/settings/vaults");
    await vaultRow(page, "letters");
    await expect(page.getByRole("combobox", { name: "Whose letters is" })).toHaveValue("mine");
  } finally {
    await page.close();
    for (const id of await ids()) if (!before.has(id)) await api(letters, "DELETE", `notes/${id}`, undefined, "letters");
  }
});

test("a new device that signs in to someone else's Parachute first takes none of it for its own", async ({ page }) => {
  await signInWithKey(page, techneState(), ORG_VAULT);
  await page.goto("/settings/vaults");
  await vaultRow(page, ORG_VAULT);
  await expect(page.getByRole("combobox", { name: `Whose ${ORG_VAULT} is` })).toHaveValue("theirs");
  // no vault of theirs here, so no home: nothing of Frame's (its home picker, their frame) to show
  await expect(page.getByRole("heading", { name: "Frame", exact: true })).toHaveCount(0);
});

test("signing in again never changes what the person said of a vault", async ({ page }) => {
  await signInWithKey(page, hubState(), VAULT, "Mine");
  await signInWithKey(page, techneState(), ORG_VAULT);
  // the person says Techne's vault is theirs after all (a card, and its own button)
  await page.goto("/settings/vaults");
  await vaultRow(page, ORG_VAULT);
  await page.getByRole("combobox", { name: `Whose ${ORG_VAULT} is` }).selectOption("mine");
  await page.getByRole("button", { name: `${ORG_VAULT} is mine` }).click();
  // then signs in to Techne again, answering as before
  await parachute(page, techneState().origin).getByRole("link", { name: "Sign in again" }).click();
  await expect(page.getByLabel("Your Parachute's address")).toHaveValue(techneState().origin);
  await page.getByRole("radio", { name: /Someone else's/ }).check();
  await page.getByRole("button", { name: "Sign in" }).click();
  await approveUntilBack(page, techneState().origin, new URL(page.url()).origin);
  await page.goto("/settings/vaults");
  await vaultRow(page, ORG_VAULT);
  await expect(page.getByRole("combobox", { name: `Whose ${ORG_VAULT} is` })).toHaveValue("mine");
});

test("a new device asks which vault is home, offering the one holding the settings; it is read, and its settings are the person's", async ({ page }) => {
  // another device made pantry the home: its settings note is there (and lists Techne); none in the kitchen
  for (const n of await home("GET", "notes?tag=parachute-settings")) await home("DELETE", `notes/${n.id}`);
  const pantry = { ...hubState(), token: mintToken("vault:pantry:write") };
  const note = await api(pantry, "POST", "notes", { path: "Parachute/Settings", content: "settings", tags: ["parachute-settings"], metadata: { parachute: { bar: [], start: null, hubs: [{ hub: techneState().origin }] } } }, "pantry");
  try {
    await signInWithKey(page, hubState(), "pantry", "Mine", async (p) => {
      // the vault holding the settings to begin with, not the first by name: the person only says Continue
      await expect(p.getByRole("radio", { name: "pantry" })).toBeChecked();
      await expect(p.getByRole("radio", { name: VAULT })).not.toBeChecked();
    });
    expect(Object.keys(await held(page))).toEqual(["pantry"]);
    // the home is the one vault read: the settings there name Techne
    await page.goto("/settings/vaults");
    await expect(parachute(page, hubState().origin).getByRole("link", { name: "Open pantry", exact: true })).toBeVisible();
    await expect(parachute(page, techneState().origin)).toContainText("not signed in on this device");
  } finally {
    await api(pantry, "DELETE", `notes/${note.id}`, undefined, "pantry");
  }
});

test("a second device that signs in to the home Parachute finds Techne on the list, a tap from signed in", async ({ browser }, info) => {
  const fresh = () => browser.newContext({ ...info.project.use, storageState: { cookies: [], origins: [] } });
  // the first device: both Parachutes, so the list holds both
  const first = await fresh();
  const a = await first.newPage();
  await signInWithKey(a, hubState(), VAULT, "Mine");
  await signInWithKey(a, techneState(), ORG_VAULT);
  // the list is written at once: the sign-in holds the home at write
  const listed = async () => ((await home("GET", "notes?tag=parachute-settings&include_metadata=true"))[0]?.metadata?.parachute?.hubs ?? []).length;
  await expect.poll(listed).toBe(2);
  await first.close();

  const second = await fresh();
  const b = await second.newPage();
  await signInWithKey(b, hubState(), VAULT, "Mine");
  // the same home, and Techne listed but not signed in here
  expect(Object.keys(await held(b))).toEqual([VAULT]);
  await b.goto("/settings/vaults");
  const org = parachute(b, techneState().origin);
  await expect(org).toContainText("not signed in on this device");
  await expect(org.getByRole("link", { name: `Open ${ORG_VAULT}`, exact: true })).toHaveCount(0);
  // its Sign in fills in the address and still asks whose it is
  await org.getByRole("link", { name: `Sign in to ${said(techneState().origin)}` }).click();
  await expect(b.getByLabel("Your Parachute's address")).toHaveValue(techneState().origin);
  await expect(b.getByRole("radio", { name: "Mine" })).not.toBeChecked();
  await expect(b.getByRole("radio", { name: /Someone else's/ })).not.toBeChecked();
  await signInWithKey(b, techneState(), ORG_VAULT);
  await b.goto("/settings/vaults");
  await expect(parachute(b, techneState().origin).getByRole("link", { name: `Open ${ORG_VAULT}`, exact: true })).toBeVisible();
  await second.close();
});
