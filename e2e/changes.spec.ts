// Changes (T-476, docs/VAULT.md "Changes"): an AI with its own write key changes three records and deletes one over MCP,
// as an AI connected to the vault does. Vault's Changes shows all four under the AI's name, each
// with its before and after; Put all back puts them back, the deleted one too; and the record's history shows the put
// back as a change of its own. Against the real hub: what the hub holds is read back after each step.
// Deletes need a hub that lists deleted records to write access (core T-476). On an older hub (CI installs core from
// npm) Changes says deleted records aren't listed, and the test checks that instead of the delete.
import { expect, test, type FrameLocator } from "./test";
import { signIn } from "./helpers";
import { api, cli, hubState, VAULT } from "./hub";

type Rec = { id: string; path: string; body: string; fields: Record<string, unknown>; types: string[]; updatedAt: string };

/** One tool call over the vault's MCP with the AI's key, as a connected AI makes it. */
async function mcp(token: string, name: string, args: Record<string, unknown>) {
  const r = await fetch(`${hubState().origin}/vault/${VAULT}/mcp`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
  const text = await r.text();
  if (r.status >= 300 || /"error"|"isError":true/.test(text)) throw new Error(`${name}: ${r.status} ${text.slice(0, 300)}`);
}

test("an AI changes three records and deletes one; Changes shows them under its name and puts them all back", async ({ page }) => {
  test.setTimeout(240_000);
  const hub = hubState();
  const stamp = Date.now().toString(36);
  // the records door (core 0.9): Vault's own e2e runs there only
  const door = await fetch(`${hub.origin}/vault/${VAULT}/api/records?limit=1`, { headers: { authorization: `Bearer ${hub.token}` } });
  test.skip(door.status === 404, "a hub before the record door (core 0.8): Vault's e2e runs on 0.9");
  // the AI's own key, named as a person names it: its writes are stamped key:<name>
  let ai = "claude";
  let made: { token?: string } = {};
  try { made = cli(hub, ["keys", "new", ai, "--vault", VAULT, "--can", "write", "--json"]); } catch { ai = `claude-${stamp}`; made = cli(hub, ["keys", "new", ai, "--vault", VAULT, "--can", "write", "--json"]); }
  const key = made.token!;
  const first = [
    { path: `Pantry ${stamp}/Soup`, body: "# Soup\n\nLeeks, potatoes, stock.", fields: { serves: 2, status: "tried" } },
    { path: `Pantry ${stamp}/Bread`, body: "# Bread\n\nFlour, water, salt.", fields: { serves: 6 } },
    { path: `Pantry ${stamp}/Jam`, body: "# Jam\n\nPlums and sugar.", fields: { jars: 3 } },
    { path: `Pantry ${stamp}/Pie`, body: "# Pie\n\nApples, butter.", fields: { serves: 8 } },
  ];
  const recs: Rec[] = [];
  for (const f of first) recs.push(await api(hub, "POST", "records", { ...f, types: [`dish${stamp}`] }) as Rec);
  // the person's own hub token (REST, no key name) makes one record and changes it twice: three changes, one record
  const cake = await api(hub, "POST", "records", { path: `Pantry ${stamp}/Cake`, body: "# Cake\n\nFlour, eggs.", fields: { serves: 8 }, types: [`dish${stamp}`] }) as Rec;
  await api(hub, "PATCH", `records/${cake.id}`, { fields: { serves: 10 }, force: true });
  await api(hub, "PATCH", `records/${cake.id}`, { fields: { serves: 12 }, force: true });
  // the AI: three changes and a delete, over MCP
  await mcp(key, "update-record", { id: recs[0].id, body: "# Soup\n\nLeeks, potatoes, stock.\nA little cream.", fields: { serves: 4 }, force: true });
  await mcp(key, "update-record", { id: recs[1].id, fields: { serves: 12, status: "for the fair" }, force: true });
  await mcp(key, "update-record", { id: recs[2].id, body: "# Jam\n\nPlums, sugar and a lemon.", force: true });
  await mcp(key, "delete-record", { id: recs[3].id });
  const deletes = (await fetch(`${hub.origin}/vault/${VAULT}/api/history/deleted?limit=1`, { headers: { authorization: `Bearer ${hub.token}` } })).status === 200;

  await signIn(page);
  // Vault's Changes (Home's line that led here retired in T-582)
  await page.goto(`/v/${VAULT}/a/parachute%3Avault?vault=${VAULT}&show=changes`);
  const vault: FrameLocator = page.frameLocator('iframe.applet-frame[title="Vault"]');
  await expect(vault.getByRole("heading", { level: 1, name: "Changes" })).toBeVisible({ timeout: 30_000 });

  // all four under the AI's name, newest first: the delete, then the three changes
  const run = vault.getByRole("region", { name: new RegExp(`^${ai}, Today$`) });
  const n = deletes ? 4 : 3;
  await expect(run.getByRole("button")).toHaveCount(n);
  for (const t of ["Soup", "Bread", "Jam", ...(deletes ? ["Pie"] : [])]) await expect(run.getByRole("button", { name: new RegExp(`${t}: see what changed`) })).toBeVisible();
  if (deletes) await expect(run.getByRole("button", { name: /Deleted Pie/ })).toBeVisible();
  else await expect(vault.getByText("Deleted records aren't listed: this vault's Parachute shows them only to whoever runs it.")).toBeVisible();
  // the person's own hub token reads as them, in plain words: not "A key with no name (REST)"
  // (other specs on the same hub write as the person too: the run that holds the cake)
  // (another writer that reads alike, the token over MCP from another spec, is numbered: "You, in another app (2)")
  const you = vault.getByRole("region", { name: /^You, in another app(?: \(\d+\))?, Today$/ }).filter({ has: vault.getByRole("button", { name: /Cake: see what changed/ }) });
  await expect(you).toBeVisible();
  await expect(vault.getByText(/with no name|\bREST\b|\bMCP\b/i)).toHaveCount(0);
  // and its counts agree: the group says how many changes it has, "Put all N back" says how many records that puts back,
  // and the line between them says what the rest are (the cake's two later changes go back with the cake, so they aren't counted again)
  const header = you.locator("xpath=ancestor::div[contains(@class,'chg')][1]/preceding-sibling::div[contains(@class,'run')][1]");
  const changes = Number(/(\d+) changes/.exec(await header.innerText())![1]);
  await expect(you.getByRole("button")).toHaveCount(changes);
  const all = Number(/^Put all (\d+) back, by You/.exec(await header.getByRole("button").getAttribute("aria-label") ?? "")![1]);
  const covers = header.locator("xpath=following-sibling::p[contains(@class,'lede')][1]");
  await expect(covers).toHaveText(new RegExp(`^${all} records to put back\\. Not counted: .*\\d+ more changes to a record already counted\\.`));
  // the cake's two later changes are among them; every other change in the run is a record counted, or one of the reasons
  expect(Number(/(\d+) more changes to a record already counted/.exec(await covers.innerText())![1])).toBeGreaterThanOrEqual(2);
  expect(all).toBeLessThan(changes);
  // what one change did: the field before and after, and the words line by line
  await expect(run.getByRole("button", { name: /Changed Soup/ })).toContainText("serves 2 → 4, the words");
  await run.getByRole("button", { name: /Changed Soup/ }).click();
  const soup = vault.getByRole("article", { name: "Changed Soup" });
  await expect(soup.getByRole("table", { name: "Fields" })).toContainText("serves");
  await expect(soup.getByLabel("Words")).toContainText("A little cream.");
  await expect(soup).toContainText(`Changed by ${ai}`);
  // on a phone the change takes the list's place: the app's Back goes back to the list (no back link of its own)
  await expect(vault.getByRole("button", { name: /^← / })).toHaveCount(0);
  await expect(page.locator("header.bar .bar-back:visible")).toHaveAccessibleName("Back to Changes");
  await page.locator("header.bar .bar-back:visible").click();
  await expect(vault.getByRole("article", { name: "Changed Soup" })).toHaveCount(0);

  // Put all back: every record as it was, the deleted one too
  await vault.getByRole("button", { name: `Put all ${n} back, by ${ai}` }).click();
  await expect(vault.getByText(`${n} records are back as they were.`)).toBeVisible({ timeout: 20_000 });
  for (let i = 0; i < n; i++) {
    const now = await api(hub, "GET", `records/${recs[i].id}`) as Rec;
    expect(now.body, first[i].path).toBe(first[i].body);
    expect(now.fields, first[i].path).toEqual(first[i].fields);
  }
  // the AI's run is marked put back, and the put back is a run of its own, by this Parachute
  await expect(vault.getByRole("region", { name: "You, here, Today" }).getByRole("button")).toHaveCount(n, { timeout: 20_000 });
  await expect(run.getByRole("button", { name: /Changed Soup/ })).toContainText("put back since", { timeout: 20_000 });

  // the record's history shows the put back, by whom, beside the AI's change
  await vault.getByRole("region", { name: "You, here, Today" }).getByRole("button", { name: /Soup/ }).click();
  await vault.getByRole("button", { name: "Open the record" }).click();
  const rec = vault.getByRole("article", { name: "Soup" });
  // (its reads may wait their turn: Changes read on behind the list, within the frame's 60 reads in ten seconds)
  await expect(rec.getByRole("region", { name: "Versions" }).getByRole("button", { name: /^Put back by You, here/ })).toBeVisible({ timeout: 20_000 });
  await expect(rec.getByRole("region", { name: "Versions" }).getByRole("button", { name: new RegExp(`^Changed by ${ai}`) })).toBeVisible();
  // the hub's history agrees: the newest version is the put back, stamped with this app's key, not the AI's
  const versions = await api(hub, "GET", `records/${recs[0].id}/versions`) as { versions: { op: string; via: string }[] };
  expect(versions.versions[0].op).toBe("restore");
  expect(versions.versions[0].via).not.toBe(`key:${ai}`);
});

/** WALKTHROUGH_DIR: where the walkthrough's screens go (none otherwise). */
const shot = (page: import("@playwright/test").Page, name: string) => (process.env.WALKTHROUGH_DIR ? page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/${name}.png` }) : Promise.resolve());

/** Open one record in Vault and write its words, as the person does on this device: a write by this device's Parachute. */
async function writeHere(page: import("@playwright/test").Page, id: string, title: string, words: string) {
  await page.goto(`/v/${VAULT}/a/parachute%3Avault?vault=${VAULT}&record=${encodeURIComponent(id)}`);
  const vault = page.frameLocator('iframe.applet-frame[title="Vault"]');
  const rec = vault.getByRole("article", { name: title });
  await rec.getByRole("button", { name: "Edit", exact: true }).click({ timeout: 30_000 });
  await rec.getByLabel("The note's words").fill(words);
  await expect(rec.getByText("Saved", { exact: true })).toBeVisible({ timeout: 10_000 });
  await rec.getByRole("button", { name: "Done" }).click();
}

test("an AI and this device both change the vault: two runs, and putting back the AI's leaves the person's own change", async ({ page }) => {
  test.setTimeout(240_000);
  const hub = hubState();
  const stamp = Date.now().toString(36);
  const door = await fetch(`${hub.origin}/vault/${VAULT}/api/records?limit=1`, { headers: { authorization: `Bearer ${hub.token}` } });
  test.skip(door.status === 404, "a hub before the record door (core 0.8): Vault's e2e runs on 0.9");
  // an AI of its own name, so its run is this test's alone
  const ai = `helper${stamp}`;
  const key = cli(hub, ["keys", "new", ai, "--vault", VAULT, "--can", "write", "--json"]).token as string;
  const make = async (name: string, body: string) => await api(hub, "POST", "records", { path: `Shed ${stamp}/${name}`, body, fields: {}, types: [`tool${stamp}`] }) as Rec;
  const rake = await make("Rake", "# Rake\n\nBy the door."), hoe = await make("Hoe", "# Hoe\n\nOn the hook."), spade = await make("Spade", "# Spade\n\nIn the corner.");
  await signIn(page);
  // the person, here: the spade's words
  await writeHere(page, spade.id, "Spade", "# Spade\n\nIn the corner. Oiled it today.");
  // the AI, after: the rake and the hoe
  await mcp(key, "update-record", { id: rake.id, body: "# Rake\n\nMoved to the barn.", force: true });
  await mcp(key, "update-record", { id: hoe.id, body: "# Hoe\n\nLent to the neighbour.", force: true });

  await page.goto(`/v/${VAULT}/a/parachute%3Avault?vault=${VAULT}&show=changes`);
  const vault = page.frameLocator('iframe.applet-frame[title="Vault"]');
  await expect(vault.getByRole("heading", { level: 1, name: "Changes" })).toBeVisible({ timeout: 30_000 });
  // two runs: the AI's two changes under its name, the person's under "You, here"
  const theirs = vault.getByRole("region", { name: `${ai}, Today` });
  await expect(theirs.getByRole("button")).toHaveCount(2);
  const mine = vault.getByRole("region", { name: "You, here, Today" }).filter({ has: vault.getByRole("button", { name: /Spade: see what changed/ }) });
  await expect(mine).toBeVisible();
  await expect(theirs.getByRole("button", { name: /Spade/ })).toHaveCount(0);
  await theirs.scrollIntoViewIfNeeded();
  await shot(page, "b-01-two-writers");
  // putting back the AI's run: its two records as they were; the person's spade keeps its words
  await vault.getByRole("button", { name: `Put all 2 back, by ${ai}` }).click();
  await expect(vault.getByText("2 records are back as they were.")).toBeVisible({ timeout: 20_000 });
  expect((await api(hub, "GET", `records/${rake.id}`) as Rec).body).toBe("# Rake\n\nBy the door.");
  expect((await api(hub, "GET", `records/${hoe.id}`) as Rec).body).toBe("# Hoe\n\nOn the hook.");
  expect((await api(hub, "GET", `records/${spade.id}`) as Rec).body).toBe("# Spade\n\nIn the corner. Oiled it today.");
  await expect(mine.getByRole("button", { name: /Spade/ })).not.toContainText("put back since");
  await expect(theirs.getByRole("button", { name: /Rake/ })).toContainText("put back since", { timeout: 20_000 });
  await theirs.scrollIntoViewIfNeeded();
  await shot(page, "b-02-one-writer-put-back");
});

// Two writers that read alike are still two: the person's hub token over REST and over MCP both read "You, in another
// app" (the hub stamps the channel, not which key), so the screen must keep their runs apart by writer, not by name.
test("two writers with the same name are two runs: putting back one leaves the other's change", async ({ page }) => {
  test.setTimeout(240_000);
  const hub = hubState();
  const stamp = Date.now().toString(36);
  const door = await fetch(`${hub.origin}/vault/${VAULT}/api/records?limit=1`, { headers: { authorization: `Bearer ${hub.token}` } });
  test.skip(door.status === 404, "a hub before the record door (core 0.8): Vault's e2e runs on 0.9");
  const cup = await api(hub, "POST", "records", { path: `Shelf ${stamp}/Cup`, body: "# Cup\n\nBlue.", fields: {}, types: [`dish${stamp}`] }) as Rec;
  const jug = await api(hub, "POST", "records", { path: `Shelf ${stamp}/Jug`, body: "# Jug\n\nWhite.", fields: {}, types: [`dish${stamp}`] }) as Rec;
  await signIn(page);
  // over REST, then over MCP: one after the other, the same words for both
  await api(hub, "PATCH", `records/${cup.id}`, { body: "# Cup\n\nBlue, chipped.", force: true });
  await mcp(hub.token, "update-record", { id: jug.id, body: "# Jug\n\nWhite, cracked.", force: true });

  await page.goto(`/v/${VAULT}/a/parachute%3Avault?vault=${VAULT}&show=changes`);
  const vault = page.frameLocator('iframe.applet-frame[title="Vault"]');
  await expect(vault.getByRole("heading", { level: 1, name: "Changes" })).toBeVisible({ timeout: 30_000 });
  // the two read alike, so the screen numbers one: "You, in another app" and "You, in another app (2)"
  const alike = vault.getByRole("region", { name: /^You, in another app(?: \(\d+\))?, Today$/ });
  const overMcp = alike.filter({ has: vault.getByRole("button", { name: /Changed Jug/ }) });
  await expect(overMcp).toBeVisible();
  // the jug's run is the MCP writer's alone: the cup's change over REST is another run, with its own Put back
  await expect(overMcp.getByRole("button", { name: /Cup/ })).toHaveCount(0);
  await expect(alike.filter({ has: vault.getByRole("button", { name: /Changed Cup/ }) })).toBeVisible();
  const header = overMcp.locator("xpath=ancestor::div[contains(@class,'chg')][1]/preceding-sibling::div[contains(@class,'run')][1]");
  // one record's Put back names it (T-709)
  await header.getByRole("button", { name: /^Put back “Jug”, by / }).click();
  await expect(vault.getByText("Jug is back as it was.")).toBeVisible({ timeout: 20_000 });
  expect((await api(hub, "GET", `records/${jug.id}`) as Rec).body).toBe("# Jug\n\nWhite.");
  expect((await api(hub, "GET", `records/${cup.id}`) as Rec).body).toBe("# Cup\n\nBlue, chipped.");
});

/** An app connected over OAuth as the person connects Claude: registered under `name`, approved by the person on the
 *  hub's consent page (their hub sign-in, from the browser), its token for writing the vault. */
async function connectApp(page: import("@playwright/test").Page, name: string): Promise<string> {
  const hub = hubState();
  const { createHash, randomBytes } = await import("node:crypto");
  const cookie = (await page.context().cookies(hub.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
  const redirect = "https://claude.example/oauth/callback";
  const reg = await (await fetch(`${hub.origin}/oauth/register`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ client_name: name, redirect_uris: [redirect], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }) })).json() as { client_id: string };
  const verifier = randomBytes(32).toString("base64url");
  const params = { client_id: reg.client_id, redirect_uri: redirect, response_type: "code", code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256", scope: `vault:${VAULT}:read vault:${VAULT}:write`, state: randomBytes(8).toString("hex") };
  const auth = await fetch(`${hub.origin}/oauth/authorize?${new URLSearchParams(params)}`, { redirect: "manual", headers: { cookie } });
  let location = auth.headers.get("location");
  if (auth.status !== 302) {
    const html = await auth.text();
    expect(html, "the hub's consent page").toContain('value="consent"');
    const csrf = auth.headers.getSetCookie().find((c) => c.startsWith("parachute_hub_csrf="))?.split(";")[0].slice("parachute_hub_csrf=".length) ?? "";
    const consent = await fetch(`${hub.origin}/oauth/authorize`, { method: "POST", redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", cookie: `${cookie}; parachute_hub_csrf=${csrf}`, origin: hub.origin },
      body: new URLSearchParams({ ...params, __action: "consent", __csrf: /name="__csrf"\s+value="([^"]+)"/.exec(html)?.[1] ?? csrf, approve: "yes", vault_pick: VAULT }) });
    expect(consent.status, "the person's Approve").toBe(302);
    location = consent.headers.get("location");
  }
  const code = new URL(location ?? "about:blank").searchParams.get("code");
  expect(code, `the hub's answer: ${location}`).toBeTruthy();
  const tok = await fetch(`${hub.origin}/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code: code!, client_id: reg.client_id, redirect_uri: redirect, code_verifier: verifier }) });
  const j = await tok.json() as { access_token?: string };
  expect(j.access_token, "a token for the app").toBeTruthy();
  return j.access_token!;
}

// Names need a vault that lists its writers (core's GET /api/writers, T-476): on a released core (404) this skips.
test("apps connected by OAuth read by the name the person approved: Claude, and another Claude apart from it", async ({ page }) => {
  test.setTimeout(240_000);
  const hub = hubState();
  const stamp = Date.now().toString(36);
  const writers = await fetch(`${hub.origin}/vault/${VAULT}/api/writers`, { headers: { authorization: `Bearer ${hub.token}` } });
  test.skip(writers.status === 404 && process.env.E2E_CORE_WRITERS !== "1", "a vault that doesn't list its writers (core before GET /api/writers)");
  expect(writers.status).toBe(200);
  const pot = await api(hub, "POST", "records", { path: `Shed ${stamp}/Pot`, body: "# Pot\n\nTerracotta.", fields: {}, types: [`tool${stamp}`] }) as Rec;
  const twine = await api(hub, "POST", "records", { path: `Shed ${stamp}/Twine`, body: "# Twine\n\nJute.", fields: {}, types: [`tool${stamp}`] }) as Rec;
  await signIn(page);
  // two apps, both registered as "Claude" (a phone's Claude and a laptop's): each its own writer
  const one = await connectApp(page, "Claude"), two = await connectApp(page, "Claude");
  await mcp(one, "update-record", { id: pot.id, body: "# Pot\n\nTerracotta, cracked.", force: true });
  await mcp(two, "update-record", { id: twine.id, body: "# Twine\n\nJute, two balls.", force: true });
  const listed = await (await fetch(`${hub.origin}/vault/${VAULT}/api/writers`, { headers: { authorization: `Bearer ${hub.token}` } })).json() as { writers: { via: string; name: string | null }[] };
  expect(listed.writers.filter((w) => w.name === "Claude").length).toBeGreaterThanOrEqual(2);

  await page.goto(`/v/${VAULT}/a/parachute%3Avault?vault=${VAULT}&show=changes`);
  const vault = page.frameLocator('iframe.applet-frame[title="Vault"]');
  await expect(vault.getByRole("heading", { level: 1, name: "Changes" })).toBeVisible({ timeout: 30_000 });
  // by name, never by a client id; the two Claudes apart, each with its own put back
  // a name an app chose always carries the app mark; the second of that name is numbered
  const claude = vault.getByRole("region", { name: /^Claude \(an app\)(?: \(\d+\))?, Today$/ });
  await expect(vault.getByRole("region", { name: "Claude (an app), Today" })).toHaveCount(1);
  await expect(vault.getByRole("region", { name: "Claude (an app) (2), Today" })).toHaveCount(1);
  await expect(claude.filter({ has: vault.getByRole("button", { name: /Pot: see what changed/ }) })).toBeVisible();
  await expect(claude.filter({ has: vault.getByRole("button", { name: /Twine: see what changed/ }) })).toBeVisible();
  const potRun = claude.filter({ has: vault.getByRole("button", { name: /Pot/ }) });
  await expect(potRun.getByRole("button", { name: /Twine/ })).toHaveCount(0);
  await shot(page, "b-03-claude-by-name");
  // no run is named by a client id, a key, a channel
  for (const who of await vault.locator(".run .who").allInnerTexts()) expect(who).not.toMatch(/An app \(|\bkey\b|\bvia\b|\bMCP\b/);
});

// T-709 (field study Pass 2, P2-02a): an AI's burst of 26 changes crosses the end of a page (a read pages 20 records).
// "Put all N back" counted only the first page ("Put all 10 back", then "Put all 19 back" after Older changes), and a
// morning put back would have left the rest. Changes now reads on to the run's end by itself, says "Put back these N"
// until then, and "Put all 26 back" puts back all 26. And two changes opened side by side name their records.
test("an AI's 26 changes across two pages: Changes counts them all by itself, and Put all 26 back puts back every one", async ({ page }) => {
  test.setTimeout(300_000);
  const hub = hubState();
  const stamp = Date.now().toString(36);
  const door = await fetch(`${hub.origin}/vault/${VAULT}/api/records?limit=1`, { headers: { authorization: `Bearer ${hub.token}` } });
  test.skip(door.status === 404, "a hub before the record door (core 0.8): Vault's e2e runs on 0.9");
  const ai = `gardener${stamp}`;
  const key = cli(hub, ["keys", "new", ai, "--vault", VAULT, "--can", "write", "--json"]).token as string;
  const N = 26;
  const beds: Rec[] = [];
  for (let i = 1; i <= N; i++) beds.push(await api(hub, "POST", "records", { path: `Beds ${stamp}/Bed ${i}`, body: `# Bed ${i}\n\nFallow.`, fields: {}, types: [`bed${stamp}`] }) as Rec);
  // the AI's burst: every bed, one after another, over MCP
  for (const [i, b] of beds.entries()) await mcp(key, "update-record", { id: b.id, body: `# Bed ${i + 1}\n\nGarlic, planted.`, force: true });

  await signIn(page);
  await page.goto(`/v/${VAULT}/a/parachute%3Avault?vault=${VAULT}&show=changes`);
  const vault = page.frameLocator('iframe.applet-frame[title="Vault"]');
  await expect(vault.getByRole("heading", { level: 1, name: "Changes" })).toBeVisible({ timeout: 30_000 });
  const run = vault.getByRole("region", { name: `${ai}, Today` });
  const header = run.locator("xpath=ancestor::div[contains(@class,'chg')][1]/preceding-sibling::div[contains(@class,'run')][1]");
  const button = header.getByRole("button", { name: new RegExp(`, by ${ai}$`) });
  // first what one page holds: never "Put all" for less than the whole run
  await expect(button).toBeVisible({ timeout: 30_000 });
  const first = await button.getAttribute("aria-label");
  expect(first).toMatch(new RegExp(`^(?:Put back these \\d+|Put all ${N} back), by `));
  await shot(page, "c-01-reading-the-rest");
  // then, read on by itself (no Older changes): all 26, and no line saying more may be older
  await expect(button).toHaveAccessibleName(`Put all ${N} back, by ${ai}`, { timeout: 60_000 });
  await expect(run.getByRole("button")).toHaveCount(N);
  // (the oldest run on the page may go on, and says so: this one is whole, and says nothing)
  const block = header.locator("xpath=..");
  await expect(block.getByText("More of this run may be in older changes.")).toHaveCount(0);
  await expect(block.getByText("Reading on to the end of this run…")).toHaveCount(0);
  await header.scrollIntoViewIfNeeded();
  await shot(page, "c-02-put-all-26");

  // two changes opened one after the other: each Put back names its record
  await run.getByRole("button", { name: /Changed Bed 3: see what changed/ }).click();
  await expect(vault.getByRole("button", { name: "Put back “Bed 3”", exact: true })).toBeVisible();
  await shot(page, "c-03-named-put-back");
  // (on a phone the change takes the list's place: Back to it)
  await page.locator("header.bar .bar-back:visible").click();
  await run.getByRole("button", { name: /Changed Bed 4: see what changed/ }).click();
  await expect(vault.getByRole("button", { name: "Put back “Bed 4”", exact: true })).toBeVisible();
  await expect(vault.getByRole("button", { name: "Put back “Bed 3”", exact: true })).toHaveCount(0);
  await page.locator("header.bar .bar-back:visible").click();

  // Put all 26 back: every bed as it was, on the hub
  await button.click();
  await expect(vault.getByText(`${N} records are back as they were.`)).toBeVisible({ timeout: 60_000 });
  for (const [i, b] of beds.entries()) expect((await api(hub, "GET", `records/${b.id}`) as Rec).body, `Bed ${i + 1}`).toBe(`# Bed ${i + 1}\n\nFallow.`);
});
