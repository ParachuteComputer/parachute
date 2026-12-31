// Sharing a vault with a friend (T-476, docs/design/SHARING.md): two people, each in their own Parachute (two browser
// profiles, each with its own key), on one hub. Aaron invites Bo to `recipes` from Vault → Sharing; Bo accepts the link
// in his own Parachute with his key and signs in; each edits a recipe; Changes and a record's History read "Bo" on
// Aaron's screen and "Aaron" on Bo's; Aaron ends it, and Bo's next read is refused. Against the real hub: what the hub
// holds is read back after each step.
// Needs a hub with sharing (core T-476). On core from npm, which has none yet, the test says so and skips, unless
// E2E_CORE_NEXT=1 says this hub is a core that must have it (CI's 0.9.0-pre.2 leg; the red run on a core without it).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { expect, test, type Browser, type BrowserContext, type Page, type TestInfo } from "./test";
import { approveUntilBack, openVault, signInWithKey } from "./helpers";
import { account, api, cli, hubState, mintToken, STATE, techneState, VAULT } from "./hub";
import { keyDoor, newKey, pubOf } from "./keys";

const SHARED = "recipes";
/** Bo's own home vault, on his own Parachute (the suite's second hub stands in for it). */
const BO_HOME = "bo";
type Rec = { id: string; path: string; body: string; updatedAt: string };

/** A Parachute of its own: a fresh profile with this key on the test signer. */
async function person(browser: Browser, info: TestInfo, key: string): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ ...info.project.use, storageState: { cookies: [], origins: [] } });
  await ctx.addInitScript((k) => { (window as unknown as { __parachuteE2EKey: string }).__parachuteE2EKey = k; }, key);
  return { ctx, page: await ctx.newPage() };
}

/** Vault reaches the home until more is ticked (docs/ACCESS.md proposal 5): opened on a vault it wasn't given, the line
 *  over it offers to add it, and the person does, on the shell's sheet (signed with their key). */
async function give(page: Page, vault: string) {
  const line = page.locator("p.pick-line").filter({ hasText: `${vault} isn't one of Vault's vaults` });
  if (!(await line.waitFor({ timeout: 10_000 }).then(() => true, () => false))) return;
  await line.getByRole("button", { name: "Add" }).click();
  const sheet = page.getByRole("dialog", { name: /^Vaults Vault reaches$|^Which vaults may Vault reach\?$/ });
  await expect(sheet.getByRole("checkbox", { name: new RegExp(`^${vault}\\b`) })).toBeChecked();
  await page.waitForTimeout(800);
  await sheet.getByRole("button", { name: "Save" }).click();
  await sheet.waitFor({ state: "detached" });
}

/** Change a record's words in the app, as a person does; the first change to a vault held for reading asks first. */
async function edit(page: Page, vault: string, id: string, words: string, reader: { origin: string; token: string }) {
  const hub = hubState();
  const at = `/v/${vault}/n/${id}/edit`;
  await page.goto(at);
  const app = new URL(page.url()).origin;
  const box = page.getByLabel("The note's words");
  await expect(box).toBeVisible({ timeout: 20_000 });
  await box.fill(words);
  await page.getByRole("button", { name: "Save" }).click();
  const ask = page.getByRole("dialog", { name: `Change notes in ${vault}` });
  if (await ask.isVisible({ timeout: 3000 }).catch(() => false)) {
    await ask.getByRole("button", { name: /^Continue to / }).click();
    await page.waitForURL((u) => u.origin === hub.origin || u.pathname === "/oauth/callback");
    await approveUntilBack(page, hub.origin, app, undefined, at);
    await expect(page.getByLabel("The note's words")).toBeVisible({ timeout: 20_000 });
    await page.getByLabel("The note's words").fill(words);
    await page.getByRole("button", { name: "Save" }).click();
  }
  await expect.poll(async () => ((await api(reader, "GET", `records/${id}`, undefined, vault)) as Rec).body, { timeout: 20_000 }).toBe(words);
}

const vaultApplet = (page: Page) => page.frameLocator('iframe.applet-frame[title="Vault"]');

/** A vault's own database in the hub's home (its notes table), found by its name. */
function vaultDb(home: string, vault: string): string {
  const all = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? all(p) : [p]; });
  const db = all(home).find((p) => p.endsWith(".db") && p.split("/").includes(vault));
  if (!db) throw new Error(`no database for ${vault} under ${home}`);
  return db;
}
/** Records as they were before the vault kept who wrote what (T-641): their write stamps taken off, as a vault from
 *  before attribution (vault#298) holds them. The only way to make one now: the hub stamps every write. */
function unstamp(vault: string, ids: string[]) {
  const db = vaultDb(hubState().home, vault);
  execFileSync("sqlite3", [db, `UPDATE notes SET created_by = NULL, created_via = NULL, last_updated_by = NULL, last_updated_via = NULL WHERE id IN (${ids.map((i) => `'${i.replace(/'/g, "")}'`).join(",")})`]);
}
/** Screenshots for the walkthrough (T641_SHOTS=<dir>): at the phone's size, then at a computer's, and back. */
async function shot(page: Page, name: string, phoneOnly = false) {
  const dir = process.env.T641_SHOTS;
  if (!dir) return;
  for (const d of ["phone", "desktop"]) mkdirSync(join(dir, d), { recursive: true });
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(dir, "phone", `${name}.png`) });
  // (a note open in the phone's place moves beside the list at a computer's size: a panel open in it closes)
  if (phoneOnly) return;
  const was = page.viewportSize();
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(dir, "desktop", `${name}.png`) });
  if (was) await page.setViewportSize(was);
  await page.waitForTimeout(300);
}

// the pick Aaron signed for Vault (recipes added) is his key's, in the shared home: taken away after, so the walks that
// follow start from none
test.afterEach(async () => {
  if (!existsSync(STATE)) return;
  const r = await api(hubState(), "GET", "notes?tag=parachute-approval&include_metadata=true") as { id: string; path: string }[] | { notes?: { id: string; path: string }[] };
  for (const n of Array.isArray(r) ? r : r.notes ?? []) if (n.path.replace(/\.md$/, "").endsWith("/parachute:vault")) await api(hubState(), "DELETE", `notes/${n.id}`).catch(() => {});
});

test("Aaron invites Bo to recipes; Bo accepts with his own key; their edits read by name; Aaron ends it", async ({ browser }, info) => {
  test.setTimeout(360_000);
  const hub = hubState();
  const look = await fetch(`${hub.origin}/account/invites/look`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: "x".repeat(43) }) });
  const sharing = look.status === 404 && ((await look.json().catch(() => ({}))) as { error?: string }).error === "no_invite";
  test.skip(!sharing && process.env.E2E_CORE_NEXT !== "1", "a hub before sharing (core T-476): this e2e runs on a core with it");

  // the shared vault, with two recipes
  try { cli(hub, ["vault", "create", SHARED, "--json", "--no-mirror"]); } catch { /* there from a run before */ }
  const own = { origin: hub.origin, token: mintToken(`vault:${SHARED}:write`, hub) };
  const stamp = Date.now().toString(36);
  const soup = await api(own, "POST", "notes", { path: `Recipes ${stamp}/Leek soup`, content: "# Leek soup\n\nLeeks, potatoes, stock.", tags: ["recipe"] }, SHARED) as Rec;
  const bread = await api(own, "POST", "notes", { path: `Recipes ${stamp}/Bread`, content: "# Bread\n\nFlour, water, salt.", tags: ["recipe"] }, SHARED) as Rec;

  // ── Aaron: his own Parachute, signed in with his key; recipes opened
  const aaron = await person(browser, info, hub.key);
  await signInWithKey(aaron.page, hub, VAULT, "Mine");
  await openVault(aaron.page, SHARED);
  await aaron.page.goto(`/v/${VAULT}/a/parachute%3Avault?vault=${SHARED}`);
  await give(aaron.page, SHARED);
  let v = vaultApplet(aaron.page);
  await v.getByRole("button", { name: "Sharing", exact: true }).click();
  await expect(v.getByRole("heading", { level: 1, name: "Sharing" })).toBeVisible({ timeout: 30_000 });
  const people = v.getByRole("region", { name: "People" });
  await expect(people).toContainText("You");
  // his own name, once, before his first invite (T-641): what sharing gives, and how each appears, in two plain lines
  await v.getByRole("button", { name: "Invite someone" }).click();
  await expect(v.getByText(`People you invite read and change everything in ${SHARED}.`)).toBeVisible();
  await expect(v.getByText("What you write shows under your name, and what they write under theirs.")).toBeVisible();
  await shot(aaron.page, "02-your-name-first");
  await v.getByLabel("Your name, as the people you share with see it").fill("Aaron");
  // (its own Keep: a hub that keeps what the AI is told has a Keep of its own on this screen, "What your AI is told")
  await v.locator(".pa-field", { has: v.getByLabel("Your name, as the people you share with see it") }).getByRole("button", { name: "Keep" }).click();
  await expect(v.getByText(/What you write shows as Aaron, and what they write under the name you give them\./)).toBeVisible();
  await v.getByLabel("Invite someone").fill("Bo");
  await v.getByRole("button", { name: "Make the link" }).click();
  await aaron.page.getByRole("dialog", { name: `Invite Bo to ${SHARED}?` }).getByRole("button", { name: "Make the link" }).click();
  const made = v.getByLabel("Invite link");
  await expect(made).toBeVisible({ timeout: 20_000 });
  const link = (await made.locator("p.addr").textContent())!.trim();
  expect(link).toMatch(new RegExp(`^${hub.origin}/invite#[A-Za-z0-9_-]{40,}$`));
  await expect(people.getByText("Bo", { exact: true })).toBeVisible();
  await expect(people).toContainText("invited");
  // the name is kept for the next invite (a box keeps no account name: this device does, and the invite carried it)
  expect(await aaron.page.evaluate(() => localStorage.getItem("parachute.sharing.from"))).toBe("Aaron");

  // ── Bo: his own Parachute (his own hub, his home vault there) and his own key
  const boKey = newKey();
  const his = techneState();
  try { cli(his, ["vault", "create", BO_HOME, "--json", "--no-mirror"]); } catch { /* there from a run before */ }
  await account(his, "grant-access", { pubkey: pubOf(boKey), vault: BO_HOME, role: "write" });
  const bo = await person(browser, info, boKey);
  await bo.ctx.addCookies((await keyDoor(his.origin, boKey)).map((c) => ({ ...c, url: his.origin })));
  await bo.page.goto("/add");
  const app = new URL(bo.page.url()).origin;
  await bo.page.getByLabel("Your Parachute's address").fill(his.origin);
  await bo.page.getByRole("radio", { name: "Mine" }).check();
  await bo.page.getByRole("button", { name: "Sign in" }).click();
  await bo.page.waitForURL((u) => u.origin === his.origin);
  await approveUntilBack(bo.page, his.origin, app);
  // he reads Aaron's invite, then accepts it
  await bo.page.goto("/accept");
  await bo.page.getByLabel("The invite link").fill(link);
  await bo.page.getByRole("button", { name: "Read the invite" }).click();
  const invite = bo.page.getByRole("region", { name: "The invite" });
  await expect(invite).toContainText(`Aaron invites you to ${SHARED}`);
  await expect(invite).toContainText("You can read and change everything in it, and Aaron can end your access any time.");
  await expect(invite).toContainText("You'll appear as Bo here.");
  await shot(bo.page, "05-accept");
  await bo.page.getByRole("button", { name: "Accept" }).click();
  // accepted: the usual sign-in to Aaron's Parachute, as someone else's (the web build has no key door of its own: the
  // test signs Bo in at the hub's key door, as the app's native side does)
  await bo.page.waitForURL((u) => u.origin === hub.origin, { timeout: 30_000 });
  await bo.ctx.addCookies((await keyDoor(hub.origin, boKey)).map((c) => ({ ...c, url: hub.origin })));
  await bo.page.reload();
  await approveUntilBack(bo.page, hub.origin, app);
  // the link is used: a second accept finds nothing open
  expect((await fetch(`${hub.origin}/account/invites/look`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: link.split("#")[1] }) })).status).toBe(404);

  // Aaron's list: Bo by name, the invite gone
  await aaron.page.reload();
  v = vaultApplet(aaron.page);
  await v.getByRole("button", { name: "Sharing", exact: true }).click();
  await expect(people.getByText("Bo", { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(people).toContainText("reads and changes everything");
  await expect(people).not.toContainText("invited");

  // ── each edits a recipe in their own Parachute
  await edit(bo.page, SHARED, soup.id, "# Leek soup\n\nLeeks, potatoes, stock.\nA little cream. (Bo)", own);
  await edit(aaron.page, SHARED, bread.id, "# Bread\n\nFlour, water, salt.\nA long rise. (Aaron)", own);

  // Aaron's Changes: Bo's under "Bo", his own as his
  await aaron.page.goto(`/v/${VAULT}/a/parachute%3Avault?vault=${SHARED}&show=changes`);
  v = vaultApplet(aaron.page);
  await expect(v.getByRole("heading", { level: 1, name: "Changes" })).toBeVisible({ timeout: 30_000 });
  const boRun = v.getByRole("region", { name: /^Bo, Today$/ });
  await expect(boRun.getByRole("button", { name: /Changed Leek soup/ })).toBeVisible({ timeout: 20_000 });
  await expect(v.getByRole("region", { name: /^You, here, Today$/ }).getByRole("button", { name: /Changed Bread/ })).toBeVisible();
  // the record's History says Bo too
  await boRun.getByRole("button", { name: /Changed Leek soup/ }).click();
  await expect(v.getByRole("article", { name: "Changed Leek soup" })).toContainText("Changed by Bo");

  // Bo's Changes: Aaron's under "Aaron", his own as his
  await bo.page.goto(`/v/${BO_HOME}/a/parachute%3Avault?vault=${SHARED}&show=changes`);
  await give(bo.page, SHARED);
  const bv = vaultApplet(bo.page);
  await expect(bv.getByRole("heading", { level: 1, name: "Changes" })).toBeVisible({ timeout: 30_000 });
  await expect(bv.getByRole("region", { name: /^Aaron, Today$/ }).getByRole("button", { name: /Changed Bread/ })).toBeVisible({ timeout: 20_000 });
  await expect(bv.getByRole("region", { name: /^You, here, Today$/ }).getByRole("button", { name: /Changed Leek soup/ })).toBeVisible();

  // ── who made what (T-641): a note Bo writes, one his AI writes, and two from before the vault kept who wrote what
  const boToken = await bo.page.evaluate((vault) => (JSON.parse(localStorage.getItem("parachute.vaults.v1") ?? "[]") as { vault: string; accessToken: string }[]).find((r) => r.vault === vault)?.accessToken ?? null, SHARED);
  expect(boToken).not.toBeNull();
  const asBo = { origin: hub.origin, token: boToken! };
  type Stamped = Rec & { createdBy: string | null; createdVia: string | null };
  const pie = await api(asBo, "POST", "records", { path: `Bo pie ${stamp}`, body: "# Bo's pie\n\nApples, butter, a lattice.", tags: ["recipe"] }, SHARED) as Rec;
  const boBy = ((await api(own, "GET", `records/${pie.id}`, undefined, SHARED)) as Stamped).createdBy;
  expect(boBy).toBeTruthy();
  const aiName = `bo-claude-${stamp}`;
  const aiKey = cli(hub, ["keys", "new", aiName, "--vault", SHARED, "--can", "write", "--user", boBy!, "--json"]).token as string;
  const jam = await api({ origin: hub.origin, token: aiKey }, "POST", "records", { path: `Plum jam ${stamp}`, body: "# Plum jam\n\nPlums and sugar, from Bo's AI.", tags: ["recipe"] }, SHARED) as Rec;
  const jamNow = await api(own, "GET", `records/${jam.id}`, undefined, SHARED) as Stamped;
  expect([jamNow.createdBy, jamNow.createdVia]).toEqual([boBy, `key:${aiName}`]);
  const stew = await api(own, "POST", "records", { path: `Old stew ${stamp}`, body: "# Old stew\n\nFrom before sharing." }, SHARED) as Rec;
  const brought = await api(own, "POST", "records", { path: `Brought in ${stamp}`, body: "# Brought in\n\nFrom an old notebook.", tags: ["imported"] }, SHARED) as Rec;
  // (a guide a new vault starts with: core's welcome pack tags them `guide`)
  const guide = await api(own, "POST", "records", { path: `Start with soup ${stamp}`, body: "# Start with soup\n\nA guide.", tags: ["guide"] }, SHARED) as Rec;
  unstamp(SHARED, [stew.id, brought.id, guide.id]);
  expect(((await api(own, "GET", `records/${stew.id}`, undefined, SHARED)) as Stamped).createdBy).toBeNull();

  // Aaron's notes: each row says who made it; Made by tells Bo and Bo's AI apart
  await aaron.page.goto(`/v/${VAULT}/a/parachute%3Avault?vault=${SHARED}`);
  v = vaultApplet(aaron.page);
  const madeBy = v.getByRole("group", { name: "Made by" });
  await expect(madeBy.getByRole("button", { name: "Everyone" })).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
  await expect(madeBy.getByRole("button", { name: "You", exact: true })).toBeVisible();
  await expect(madeBy.getByRole("button", { name: "Bo", exact: true })).toBeVisible({ timeout: 20_000 });
  const boAi = madeBy.getByRole("button", { name: new RegExp(`^Bo's ${aiName}`) });
  await expect(boAi).toBeVisible();
  const notes = v.getByRole("region", { name: "Notes" });
  const rowOf = (title: string) => notes.getByRole("button", { name: new RegExp(title) });
  await expect(rowOf(`Bo pie ${stamp}|Bo's pie`)).toContainText("Bo ·");
  await expect(rowOf(`Plum jam ${stamp}`)).toContainText(`Bo's ${aiName}`);
  await expect(rowOf(`Old stew ${stamp}`)).toContainText("Before sharing");
  await expect(rowOf(`Brought in ${stamp}`)).toContainText("Imported");
  await expect(rowOf(`Start with soup ${stamp}`)).toContainText("Starter note");
  await expect(notes).not.toContainText("Not recorded");
  await shot(aaron.page, "03-made-by-everyone");
  // Bo: only what Bo made himself, not his AI's, not Aaron's, not the old notes
  await madeBy.getByRole("button", { name: "Bo", exact: true }).click();
  const byBo = v.getByRole("region", { name: "Made by Bo" });
  await expect(byBo.getByRole("button", { name: /Bo's pie|Bo pie/ })).toBeVisible({ timeout: 20_000 });
  await expect(byBo).not.toContainText("Plum jam");
  await expect(byBo).not.toContainText("Leek soup");
  await expect(byBo).not.toContainText("Old stew");
  await shot(aaron.page, "04-made-by-bo");
  // Bo's AI: only what it made
  await boAi.click();
  const byAi = v.getByRole("region", { name: new RegExp(`^Made by Bo's ${aiName}`) });
  await expect(byAi.getByRole("button", { name: /Plum jam/ })).toBeVisible({ timeout: 20_000 });
  await expect(byAi).not.toContainText("Bo's pie");
  // You: the recipes Aaron's own Parachute made at the start, none of Bo's
  await madeBy.getByRole("button", { name: "You", exact: true }).click();
  const byYou = v.getByRole("region", { name: "Made by You" });
  await expect(byYou.getByRole("button", { name: /Leek soup/ })).toBeVisible({ timeout: 20_000 });
  await expect(byYou).not.toContainText("Plum jam");
  await expect(byYou).not.toContainText("Bo's pie");
  await madeBy.getByRole("button", { name: "Everyone" }).click();
  await expect(rowOf(`Old stew ${stamp}`)).toBeVisible();
  // a note from before sharing says so in its history too, never "Not recorded"
  await rowOf(`Old stew ${stamp}`).click();
  await v.getByText("Fields, history, sharing").click();
  await expect(v.getByRole("button", { name: /^Before sharing, / })).toBeVisible({ timeout: 20_000 });
  await expect(v.getByText("Not recorded")).toHaveCount(0);

  // his own vault alone (kitchen): no Made by, no names on its rows
  await aaron.page.goto(`/v/${VAULT}/a/parachute%3Avault?vault=${VAULT}`);
  v = vaultApplet(aaron.page);
  await expect(v.getByRole("region", { name: "Notes" })).toBeVisible({ timeout: 30_000 });
  await aaron.page.waitForTimeout(1500);
  await expect(v.getByRole("group", { name: "Made by" })).toHaveCount(0);

  // ── Aaron ends it: Bo's next read is refused
  const read = () => fetch(`${hub.origin}/vault/${SHARED}/api/records/${soup.id}`, { headers: { authorization: `Bearer ${boToken}` } }).then((r) => r.status);
  expect(await read()).toBe(200);
  await aaron.page.goto(`/v/${VAULT}/a/parachute%3Avault?vault=${SHARED}`);
  v = vaultApplet(aaron.page);
  await v.getByRole("button", { name: "Sharing", exact: true }).click();
  await expect(people.getByText("Bo", { exact: true })).toBeVisible({ timeout: 20_000 });
  await people.getByRole("button", { name: "End" }).click();
  await aaron.page.getByRole("dialog", { name: `End Bo's access to ${SHARED}?` }).getByRole("button", { name: "End" }).click();
  await expect(people.getByRole("listitem").filter({ hasText: /^Bo/ })).toContainText("ended", { timeout: 20_000 });
  expect(await read()).toBe(401);
  // Bo's own screen says so, in words, not as a generic problem
  await bo.page.goto(`/v/${BO_HOME}/a/parachute%3Avault?vault=${SHARED}`);
  await expect(vaultApplet(bo.page).getByText(`You no longer reach ${SHARED}`)).toBeVisible({ timeout: 30_000 });
  // his past edit still reads as his, on Aaron's screen
  await aaron.page.goto(`/v/${VAULT}/a/parachute%3Avault?vault=${SHARED}&show=changes`);
  // (his note and his edit, run apart by his AI's note between them: T-641)
  await expect(vaultApplet(aaron.page).getByRole("region", { name: /^Bo, Today$/ }).first()).toBeVisible({ timeout: 30_000 });

  await aaron.ctx.close();
  await bo.ctx.close();
});

// ── T-641 Slice A2: Shared-vault working rules E2E against local Cloud + Vault door ──
// Vault shows working rules only with its switch on (applets/vault/helpers.tsx SHOW_WORKING_RULES_UI, hidden since T-657);
// the built app is what runs here, so each test reads the switch as shipped and checks that side
const RULES_SHOWN = /export const SHOW_WORKING_RULES_UI = true;/.test(readFileSync(join(process.cwd(), "applets/vault/helpers.tsx"), "utf8"));

function fakeJwt(aud: string, sub: string): string {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b64({ alg: "none", typ: "JWT" })}.${b64({ aud, sub, exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`;
}

async function startWorkingRulesDoor() {
  let skillsRev = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
  const adminToken = fakeJwt("vault.novel", "u-owner");
  const ownerToken = fakeJwt("vault.novel", "u-owner");
  const memberToken = fakeJwt("vault.novel", "u-cousin");
  const homeToken = fakeJwt("vault.home", "u-owner");
  let role: "owner" | "member" = "owner";
  let memberSkills: Record<string, unknown> = {
    state: "changed",
    rev: "9c1e".repeat(16),
    followed_rev: "1111".repeat(16),
    count: 1,
    at: "2026-12-09T18:40:00Z",
  };
  const briefPuts: unknown[] = [];
  const patches: { auth: string; body: Record<string, unknown> }[] = [];
  const rec = {
    id: "r-guide",
    path: "Guides/How we work",
    extension: "md",
    body: "# How we work\nAlways ask before rewriting someone else's chapter.",
    fields: {} as Record<string, unknown>,
    types: [] as string[],
    tags: [] as string[],
    createdAt: "2026-12-08T10:00:00.000Z",
    updatedAt: "2026-12-09T16:58:40.000Z",
    createdBy: "u-owner",
    createdVia: "key:c-e2e",
    lastUpdatedBy: "u-cousin",
    lastUpdatedVia: "api",
  };
  let skills: unknown[] = [];

  let origin = "";
  const server: Server = createServer(async (req, res) => {
    const reqOrigin = req.headers.origin ?? "*";
    const cors = {
      "access-control-allow-origin": reqOrigin,
      ...(reqOrigin !== "*" ? { "access-control-allow-credentials": "true" } : {}),
      "access-control-allow-headers": "authorization, content-type, x-parachute-redraws",
      "access-control-allow-methods": "GET, POST, PATCH, PUT, DELETE, OPTIONS",
      "cache-control": "no-store",
    };
    if (req.method === "OPTIONS") { res.writeHead(204, cors); res.end(); return; }
    const u = new URL(req.url ?? "/", origin || "http://127.0.0.1");
    const path = decodeURIComponent(u.pathname);
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(Buffer.from(c));
    const rawBody = Buffer.concat(chunks).toString("utf8");
    const json = (status: number, data: unknown) => {
      res.writeHead(status, { ...cors, "content-type": "application/json" });
      res.end(JSON.stringify(data));
    };

    if (path === "/.well-known/parachute-account") {
      return json(200, { issuer: origin, door: "cloud", account_mcp_endpoint: `${origin}/account/mcp`, vault_url_template: `${origin}/vault/{name}` });
    }
    if (path === "/.well-known/oauth-authorization-server") {
      return json(200, {
        issuer: origin,
        authorization_endpoint: `${origin}/oauth/authorize`,
        token_endpoint: `${origin}/oauth/token`,
        registration_endpoint: `${origin}/oauth/register`,
        revocation_endpoint: `${origin}/oauth/revoke`,
        code_challenge_methods_supported: ["S256"],
        authorization_response_iss_parameter_supported: true,
      });
    }
    if (path === "/oauth/register") return json(201, { client_id: "c-e2e" });
    if (path === "/oauth/authorize") {
      const redir = new URL(u.searchParams.get("redirect_uri")!);
      redir.searchParams.set("code", "manage-code");
      redir.searchParams.set("state", u.searchParams.get("state") ?? "");
      redir.searchParams.set("iss", origin);
      res.writeHead(302, { ...cors, location: redir.toString() });
      res.end();
      return;
    }
    if (path === "/oauth/token") {
      return json(200, { access_token: adminToken, refresh_token: "ref-admin", expires_in: 900, scope: "vault:novel:admin", vault: "novel" });
    }
    if (path === "/oauth/revoke") return json(200, { ok: true });
    if (path === "/account/summary") return json(200, { email: "owner@example.com", display_name: "Tester A" });
    if (path === "/account/vaults/novel/brief") {
      if (req.method === "PUT") {
        const b = rawBody ? JSON.parse(rawBody) : {};
        briefPuts.push(b);
        return json(200, { vault: "novel", for: b.for ?? null, main: role === "owner", shared: true });
      }
      if (role === "member") return json(200, { vault: "novel", for: null, main: false, shared: true, skills: memberSkills });
      return json(200, { vault: "novel", for: null, main: true, shared: true });
    }
    if (path === "/account/vaults/home/brief") return json(200, { vault: "home", for: null, main: true, shared: false });
    if (path === "/account/vaults/novel/people") {
      return json(200, {
        people: [
          { id: "u-cousin", name: "Cousin", email: "cousin@example.com", can: "write", signs_in: "email",
            working_rules: { state: "using", label: "uses them", at: "2026-12-09T18:40:00Z" } },
          { id: "u-priya", name: "Priya", email: "priya@example.com", can: "read", signs_in: "email",
            working_rules: { state: "changed", label: "waiting for them to read your change" } },
        ],
        invites: [],
      });
    }
    if (path === "/account/vaults/home/people") return json(200, { people: [], invites: [] });
    if (path === "/account/vaults/novel/names") {
      return json(200, { names: { "u-owner": { name: "Tester A", you: role === "owner" }, "u-cousin": { name: "Cousin", you: role === "member" } } });
    }
    if (path.endsWith("/api/skills")) {
      return json(200, { rev: skillsRev, skills });
    }
    if (path.endsWith("/api/writers")) return json(200, { writers: [] });
    if (path.endsWith("/api/types")) return json(200, []);
    if (path.endsWith("/api/records") && req.method === "GET") {
      if (u.searchParams.get("aggregate[group_by]") === "folder") return json(200, []);
      if (u.searchParams.get("tag") || u.searchParams.get("type")) return json(200, { records: [] });
      return json(200, { records: path.includes("/vault/novel/") ? [rec] : [] });
    }
    if (path.endsWith("/api/records") && req.method === "POST") {
      const b = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {};
      return json(201, { id: "r-new", path: b.path ?? "Note", body: b.body ?? "", fields: b.fields ?? {}, types: b.types ?? [], tags: b.tags ?? [], createdAt: "2026-12-09T17:00:00.000Z", updatedAt: "2026-12-09T17:00:00.000Z" });
    }
    if (path === "/vault/novel/api/records/r-guide" && req.method === "GET") return json(200, rec);
    if (path === "/vault/novel/api/records/r-guide/versions") return json(200, { versions: [] });
    if (path === "/vault/novel/api/records/r-guide" && req.method === "PATCH") {
      const auth = req.headers.authorization ?? "";
      const b = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {};
      patches.push({ auth, body: b });
      if (auth !== `Bearer ${adminToken}`) return json(403, { error: "Forbidden", error_type: "skill_needs_admin", message: "admin required" });
      if (b.if_skills_rev !== skillsRev) return json(409, { error: "Conflict", error_type: "skills_changed", message: "Other rules changed" });
      if (b.if_updated_at !== rec.updatedAt) return json(409, { error: "conflict", error_type: "conflict", message: "Note changed" });
      rec.types = [...new Set([...rec.types, "skill"])];
      rec.fields = { ...rec.fields, ...(b.fields as Record<string, unknown>) };
      rec.updatedAt = "2026-12-09T17:02:11.000Z";
      skillsRev = "9c1e".repeat(16);
      skills = [{ id: rec.id, path: rec.path, title: "How we work", description: rec.fields.description, hash: "5b0a", updated_at: rec.updatedAt, updated_by: "u-owner" }];
      return json(200, { ...rec, skills_rev_after: skillsRev });
    }
    if (path.startsWith("/account/shared-vault")) {
      res.writeHead(200, { ...cors, "content-type": "text/html" });
      res.end("<html><body><h1>Shared notebook review</h1></body></html>");
      return;
    }
    return json(404, { error: "not_found" });
  });

  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return {
    origin,
    ownerToken,
    memberToken,
    homeToken,
    adminToken,
    briefPuts,
    patches,
    setRole: (r: "owner" | "member") => { role = r; },
    setMemberSkills: (s: Record<string, unknown>) => { memberSkills = s; },
    bumpSkillsRev: (rev: string) => { skillsRev = rev; },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

test.describe("working rules in shared vaults (T-641 A2, hidden since T-657)", () => {
  test("member sees what their AI may do in Sharing, with working rules only when shown", async ({ browser }, info) => {
    test.setTimeout(90_000);
    const door = await startWorkingRulesDoor();
    door.setRole("member");
    const ctx = await browser.newContext({ ...info.project.use, storageState: { cookies: [], origins: [] } });
    const page = await ctx.newPage();
    try {
      await page.goto("/");
      await page.evaluate(({ origin, homeToken, memberToken }) => {
        localStorage.setItem("parachute.vaults.v1", JSON.stringify([
          { key: "home", issuer: origin, vault: "home", tokenEndpoint: `${origin}/oauth/token`, clientId: "c-e2e", accessToken: homeToken, scope: "vault:home:read vault:home:write", addedAt: "2026-12-09T00:00:00Z", door: "cloud" },
          { key: "novel", issuer: origin, vault: "novel", tokenEndpoint: `${origin}/oauth/token`, clientId: "c-e2e", accessToken: memberToken, scope: "vault:novel:read vault:novel:write", addedAt: "2026-12-09T00:00:00Z", door: "cloud" },
        ]));
        localStorage.setItem("parachute.whose.v1", JSON.stringify({ whose: { [`${origin} home`]: "mine", [`${origin} novel`]: "theirs" }, ask: [] }));
        localStorage.setItem("parachute.home.v1", "home");
        localStorage.setItem("parachute.newvaults.v1", JSON.stringify({
          every: [], admin: [], dismissed: [], listed: { [origin]: ["home"] },
          shared: { [origin]: [{ name: "novel", level: "write", may: "write" }] },
          elsewhere: {}, front: { [origin]: origin },
        }));
      }, { origin: door.origin, homeToken: door.homeToken, memberToken: door.memberToken });

      // 1. Shared vault's Sharing sheet: grant Vault access to `novel`, verify "What your AI may do here" (+ changed status)
      await page.goto("/v/home/a/parachute%3Avault?vault=novel&show=sharing");
      await give(page, "novel");
      const v = vaultApplet(page);
      await expect(v.getByRole("button", { name: "What your AI may do here" })).toBeVisible({ timeout: 20_000 });
      if (RULES_SHOWN) await expect(v.getByText("Working rules changed — read them before your AI uses them again.")).toBeVisible();
      else await expect(v.getByText(/working rules/i)).toHaveCount(0);
      await shot(page, "a2-01-member-your-ai-here");
      await expect(v.getByText(/\b(skills?|revisions?|pins?|pinned|follow(?:ed|ing|s)?|notebooks?)\b/i)).toHaveCount(0);

      // 2. Vaults list: "Rules changed · Read" on the shared vault's row, only when shown
      await page.goto("/v/home/a/parachute%3Avault");
      const yourVaults = v.getByRole("button", { name: "Your vaults" });
      const vaultsHeading = v.getByRole("heading", { level: 1, name: "Vaults" });
      await yourVaults.or(vaultsHeading).waitFor({ timeout: 20_000 });
      if (await yourVaults.isVisible()) await yourVaults.click();
      await expect(vaultsHeading).toBeVisible({ timeout: 20_000 });
      if (RULES_SHOWN) await expect(v.getByRole("button", { name: "Rules changed · Read" })).toBeVisible({ timeout: 20_000 });
      else {
        await expect(v.getByText("novel", { exact: true })).toBeVisible({ timeout: 20_000 });
        await expect(v.getByText(/rules/i)).toHaveCount(0);
      }
      await shot(page, "a2-02-member-rules-changed-read");
    } finally {
      await ctx.close();
      await door.close();
    }
  });

  test("owner, with working rules hidden, sees people and a plain note: no rules summary, statuses or Use as working rules", async ({ browser }, info) => {
    test.skip(RULES_SHOWN, "working rules are shown: the test below checks them");
    test.setTimeout(90_000);
    const door = await startWorkingRulesDoor();
    door.setRole("owner");
    const ctx = await browser.newContext({ ...info.project.use, storageState: { cookies: [], origins: [] } });
    const page = await ctx.newPage();
    try {
      await page.goto("/");
      await page.evaluate(({ origin, ownerToken }) => {
        localStorage.setItem("parachute.vaults.v1", JSON.stringify([
          { key: "novel", issuer: origin, vault: "novel", tokenEndpoint: `${origin}/oauth/token`, clientId: "c-e2e", accessToken: ownerToken, scope: "vault:novel:read vault:novel:write", addedAt: "2026-12-09T00:00:00Z", door: "cloud" },
        ]));
        localStorage.setItem("parachute.whose.v1", JSON.stringify({ whose: { [`${origin} novel`]: "mine" }, ask: [] }));
        localStorage.setItem("parachute.home.v1", "novel");
      }, { origin: door.origin, ownerToken: door.ownerToken });

      await page.goto("/v/novel/a/parachute%3Avault?vault=novel&show=sharing");
      const v = vaultApplet(page);
      await expect(v.getByText("Cousin", { exact: true })).toBeVisible({ timeout: 20_000 });
      await expect(v.getByText("Priya", { exact: true })).toBeVisible();
      await expect(v.getByText(/working rules|uses them|read your change/i)).toHaveCount(0);
      await shot(page, "t657-03-owner-people");
      await v.getByRole("button", { name: "Invite someone" }).click();
      await v.getByLabel("Invite someone").fill("Alex");
      await expect(v.getByText("Everything in novel becomes visible to Alex.")).toBeVisible();
      await expect(v.getByText(/This is your main vault/)).toBeVisible();
      await expect(v.getByText(/notebooks?/i)).toHaveCount(0);
      await shot(page, "t657-04-owner-invite-main-vault");

      await page.goto("/v/novel/a/parachute%3Avault?vault=novel&record=r-guide");
      await expect(v.getByText("Always ask before rewriting someone else's chapter.")).toBeVisible({ timeout: 20_000 });
      await expect(v.getByRole("button", { name: "Use as working rules" })).toHaveCount(0);
      await expect(v.getByText(/working rules/i)).toHaveCount(0);
      await shot(page, "t657-05-owner-note");
      expect(door.patches).toHaveLength(0);
    } finally {
      await ctx.close();
      await door.close();
    }
  });

  test("owner sees per-member working-rules status, acquires managing sign-in, handles 409 skills_changed, and promotes a note without calling /brief", async ({ browser }, info) => {
    test.skip(!RULES_SHOWN, "working rules are hidden (applets/vault/helpers.tsx SHOW_WORKING_RULES_UI, T-657)");
    test.setTimeout(90_000);
    const door = await startWorkingRulesDoor();
    door.setRole("owner");
    const ctx = await browser.newContext({ ...info.project.use, storageState: { cookies: [], origins: [] } });
    const page = await ctx.newPage();
    try {
      await page.goto("/");
      await page.evaluate(({ origin, ownerToken }) => {
        localStorage.setItem("parachute.vaults.v1", JSON.stringify([
          { key: "novel", issuer: origin, vault: "novel", tokenEndpoint: `${origin}/oauth/token`, clientId: "c-e2e", accessToken: ownerToken, scope: "vault:novel:read vault:novel:write", addedAt: "2026-12-09T00:00:00Z", door: "cloud" },
        ]));
        localStorage.setItem("parachute.whose.v1", JSON.stringify({ whose: { [`${origin} novel`]: "mine" }, ask: [] }));
        localStorage.setItem("parachute.home.v1", "novel");
      }, { origin: door.origin, ownerToken: door.ownerToken });

      // 1. Owner Sharing sheet: working rules summary + per-member quiet lines + invite sheet copy
      await page.goto("/v/novel/a/parachute%3Avault?vault=novel&show=sharing");
      const v = vaultApplet(page);
      await expect(v.getByText("No working rules yet. Turn any note into rules for both AIs.")).toBeVisible({ timeout: 20_000 });
      await expect(v.getByText(/Cousin's AI: uses them since /)).toBeVisible();
      await expect(v.getByText("waiting for Priya to read your change")).toBeVisible();
      await shot(page, "a2-03-owner-member-status");
      await v.getByRole("button", { name: "Invite someone" }).click();
      await v.getByLabel("Invite someone").fill("Alex");
      await expect(v.getByText("Everything in novel becomes visible to Alex.")).toBeVisible();
      await expect(v.getByText(/This is your main vault/)).toBeVisible();
      await shot(page, "a2-04-owner-invite-visibility");

      // 2. Owner RecordView -> "Use as working rules" -> acquires managing sign-in via real OAuth flow
      await page.goto("/v/novel/a/parachute%3Avault?vault=novel&record=r-guide");
      await expect(v.getByRole("button", { name: "Use as working rules" })).toBeVisible({ timeout: 20_000 });
      await v.getByRole("button", { name: "Use as working rules" }).click();
      await expect(v.getByLabel("Working rules text")).toContainText("Always ask before rewriting someone else's chapter.");
      await expect(v.getByText(/last changed by Cousin, /)).toBeVisible();
      await shot(page, "a2-05-owner-review-panel", true);
      await v.getByRole("button", { name: "Confirm permission" }).click();
      await page.getByRole("dialog", { name: "Manage working rules in novel?" }).getByRole("button", { name: "Continue" }).click();

      // Returned from OAuth callback directly to the record with managing sign-in held and review panel open
      await expect(v.getByLabel("One-line description")).toBeVisible({ timeout: 20_000 });
      await v.getByLabel("One-line description").fill("Novel collaboration rules");

      // 3. Concurrent skills change -> 409 skills_changed surfaced cleanly with Refresh (no silent retry)
      door.bumpSkillsRev("bbbb".repeat(16));
      await v.getByRole("button", { name: "Use as working rules" }).click();
      await page.getByRole("dialog", { name: /Use “Guides\/How we work” as working rules\?/ }).getByRole("button", { name: "Use as working rules" }).click();
      await expect(v.getByText(/Other working rules in this vault changed while you were reading\./)).toBeVisible({ timeout: 20_000 });
      await shot(page, "a2-06-owner-409-refusal", true);
      expect(door.patches).toHaveLength(1);
      expect(door.patches[0].auth).toBe(`Bearer ${door.adminToken}`);

      // 4. Refresh loads latest rev, then submit succeeds with ONE guarded admin write
      await v.locator("button:not(.pa-refresh)", { hasText: "Refresh" }).click(); // (the panel's own, not the page's)
      await expect(v.getByText(/Other working rules in this vault changed/)).toHaveCount(0);
      await v.getByRole("button", { name: "Use as working rules" }).click();
      await page.getByRole("dialog", { name: /Use “Guides\/How we work” as working rules\?/ }).getByRole("button", { name: "Use as working rules" }).click();
      await expect(v.getByText("Used as working rules for this vault.")).toBeVisible({ timeout: 20_000 });
      await shot(page, "a2-07-owner-promoted", true);
      expect(door.patches).toHaveLength(2);
      expect(door.patches[1].body).toMatchObject({
        body: "# How we work\nAlways ask before rewriting someone else's chapter.",
        fields: { description: "Novel collaboration rules" },
        types: { add: ["skill"] },
        if_updated_at: "2026-12-09T16:58:40.000Z",
        if_skills_rev: "bbbb".repeat(16),
      });
      // Owner never calls PUT /account/vaults/<v>/brief { follow }
      expect(door.briefPuts.some((b) => typeof b === "object" && b !== null && ("follow" in b || "from" in b))).toBe(false);
    } finally {
      await ctx.close();
      await door.close();
    }
  });
});
