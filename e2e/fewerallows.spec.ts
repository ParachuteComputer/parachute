// Fewer Allows on Parachute Cloud (T-476 pick 5, docs/design/PERMISSIONS.md "Fewer Allows on Cloud"), against the real
// hub and the web build served as Cloud serves it (e2e/cloudDoor.ts). Two devices are two browsers, each signed in on
// its own. What only Cloud says is faked at the edge, nothing of the app's: which writer is which kind. On Cloud only
// Parachute's own web app writes as kind `person` and an AI connected by OAuth as `key:<its client UUID>`, kind `app`;
// the tests' hub (a box) stamps the app's sign-in as an app and a minted key as whatever it was minted as, so its
// GET /api/writers answer is passed on with those kinds set, key by key.
//   (b) Allowed on one device, the same version opens on the other with one quiet line, no card.
//   (c) The person's AI changes the applet: the version allowed keeps running and the new one waits for Review (T-625:
//       the quiet change that ran it with only a line is retired); its card says it changed. An Allow of it carries.
//   And the card, as before, when: the AI forged the carried Allow, the hub doesn't say who wrote (404), or a minted key
//   (an agent's) made the change.
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { expect, test, type Browser, type Page } from "./test";
import { api, appletsNeedAdmin, cli, hubState, record, VAULT } from "./hub";
import { approveUntilBack, fromAppletMenu, reviewUpdate, ui } from "./helpers";
import { startCloudDoor, type CloudDoor } from "./cloudDoor";

test.use({ storageState: "e2e/.hub-session.json" });
const SHOTS = process.env.WALKTHROUGH_DIR ?? "";

const guide = readFileSync(new URL("../docs/WRITE-AN-APPLET.md", import.meta.url), "utf8");
const example = guide.slice(guide.indexOf("## A worked example"));
const ARGS = JSON.parse(example.match(/```json\n([\s\S]*?)\n```/)![1]) as { path: string; body: string; fields: Record<string, unknown> } & Record<string, unknown>;
const frame = (page: Page) => page.frameLocator("iframe.applet-frame:visible");
const card = (page: Page) => page.getByRole("region", { name: /asking for access/ });

let door: CloudDoor;
test.beforeAll(async () => { door = await startCloudDoor(); });
// Needs a vault that lists its writers (core's GET /api/writers, T-476): on a released core (404) these skip, as
// changes.spec.ts does; E2E_CORE_WRITERS=1 makes them run (and fail) there.
test.beforeEach(async () => {
  const hub = hubState();
  const r = await fetch(`${hub.origin}/vault/${VAULT}/api/writers`, { headers: { authorization: `Bearer ${hub.token}` } });
  test.skip(r.status === 404 && process.env.E2E_CORE_WRITERS !== "1", "a vault that doesn't list its writers (core before GET /api/writers)");
  expect(r.status).toBe(200);
});
test.afterAll(async () => { await door.close(); });

/** The kinds Cloud would say: the AI's key `app` (named Claude), a minted agent key `agent`, every other key the hub
 *  answers with as kind `app` is this app's own sign-in on some device: `person`. `off`: the hub has no such list (404). */
const writers = { ai: new Set<string>(), agent: new Set<string>(), off: false };
async function device(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext({ storageState: "e2e/.hub-session.json", viewport: { width: 412, height: 860 } });
  await ctx.route(/\/vault\/[^/]+\/api\/writers(\?|$)/, async (route) => {
    if (writers.off) return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "not_found" }) });
    const res = await route.fetch();
    const body = await res.json() as { writers: { via: string; name: string | null; kind: string | null }[] };
    body.writers = body.writers.map((w) => writers.ai.has(w.via) ? { ...w, kind: "app", name: "Claude" } : writers.agent.has(w.via) ? { ...w, kind: "agent" } : w.kind === "app" ? { ...w, kind: "person" } : w);
    await route.fulfill({ response: res, json: body });
  });
  const page = await ctx.newPage();
  const hub = hubState();
  await page.goto(`${door.origin}/`);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => u.origin === hub.origin);
  await approveUntilBack(page, hub.origin, door.origin, async (p) => { const home = p.getByRole("radio", { name: VAULT, exact: true }); if (await home.count()) await home.check(); });
  return page;
}
const open = async (page: Page) => {
  await page.goto(`${door.origin}/v/${VAULT}?with=vault`);
  await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Recipe cards/ }).click();
};
type Row = { id: string; path: string; metadata?: { allowed?: { allowed: boolean; code: string; held?: string[] } }; lastUpdatedVia?: string; updatedAt: string };
const carriedRows = async (): Promise<Row[]> => (await api(hubState(), "GET", `notes?path_prefix=${encodeURIComponent("Parachute/Allowed/")}&include_metadata=true&include_content=true&limit=50`)) as Row[];
/** A key for the person's AI, named as Cloud names an OAuth app's: its client id, a UUID. */
const aiKey = (kind: "ai" | "agent", can: "write" | "admin" = "write") => {
  const name = randomUUID();
  const made = cli(hubState(), ["keys", "new", name, "--vault", VAULT, "--can", can, "--json"]) as { token?: string };
  writers[kind].add(`key:${name}`);
  return { origin: hubState().origin, token: made.token! };
};
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}` }); };

/** The applet, made by `by` (the person's AI, as on Cloud; else the hub's own token). */
async function written(run: (id: string) => Promise<void>, by: { origin: string; token: string } = hubState()) {
  const note = await record(by, "create", ARGS);
  try { await run(note.id as string); } finally {
    await api(hubState(), "DELETE", `notes/${note.id}`).catch(() => {});
    for (const r of await carriedRows().catch(() => [])) await api(hubState(), "DELETE", `notes/${r.id}`).catch(() => {});
  }
}
const change = async (key: { origin: string; token: string }, id: string, from: string, to: string) => {
  const cur = await api(hubState(), "GET", `notes?id=${id}`);
  await record(key, "update", { id, body: (cur.content as string).replace(from, to), if_updated_at: cur.updatedAt });
};

test("allowed on one device, it opens on the other; in a browser a change by the person's AI asks on the card, and an Allow of it carries", async ({ browser }) => {
  test.setTimeout(240_000);
  // the person's AI made the applet and changes it: its key named as Cloud names an OAuth app's
  const claude = aiKey("ai", (await appletsNeedAdmin()) ? "admin" : "write");
  await written(async (id) => {
    const phone = await device(browser), laptop = await device(browser);
    // the phone: the card, Allow, it runs; the Allow is kept in the home vault, written by this app's own sign-in
    await open(phone);
    await expect(card(phone)).toBeVisible({ timeout: 20_000 });
    await phone.getByRole("button", { name: "Allow" }).click();
    await expect(frame(phone).getByRole("heading", { name: "Recipe cards" })).toBeVisible({ timeout: 20_000 });
    await expect.poll(async () => (await carriedRows()).length).toBe(1);
    const [kept] = await carriedRows();
    expect(kept.path).toMatch(new RegExp(`^Parachute/Allowed/127\\.0\\.0\\.1:\\d+/${VAULT}/${id}$`));
    expect(kept.metadata?.allowed?.allowed).toBe(true);

    // the laptop: no card, one quiet line
    await open(laptop);
    await expect(frame(laptop).getByRole("heading", { name: "Recipe cards" })).toBeVisible({ timeout: 20_000 });
    await expect(laptop.getByRole("status").filter({ hasText: "Allowed on your other device" })).toBeVisible();
    await expect(card(laptop)).toHaveCount(0);
    // and it stays open (decided once the device knows how applets run here, not before)
    await laptop.waitForTimeout(2000);
    await expect(card(laptop)).toHaveCount(0);
    await shot(laptop, "c-02-second-device.png");

    // the person's AI changes the applet; the phone opens it again: the version allowed runs, and the new one waits for
    // Review (T-625). Its card says the new code could send what it reads out (a browser runs applets as approved code)
    await change(claude, id, 'title="Recipe cards"', 'title="Recipe cards, by Claude"');
    await open(phone);
    await expect(frame(phone).getByRole("heading", { name: "Recipe cards" })).toBeVisible({ timeout: 20_000 });
    await reviewUpdate(phone, 20_000);
    await expect(card(phone)).toBeVisible();
    await expect(card(phone)).toContainText("changed");
    await expect(card(phone)).toContainText("could send what it reads to the internet");
    await expect(phone.locator("iframe.applet-frame:visible")).toHaveCount(0);
    await expect(phone.getByRole("status").filter({ hasText: /changed this/ })).toHaveCount(0);
    // and it stays the card (decided once the device knows how applets run here, not before)
    await phone.waitForTimeout(2000);
    await expect(card(phone)).toBeVisible();
    await shot(phone, "c-01-changed-card.png");
    // nothing carried for the new code: the record still holds the version the person allowed
    expect((await carriedRows())[0]?.metadata?.allowed?.code).toBe(kept.metadata?.allowed?.code);
    // the person allows it on the card: it runs, and the other device follows that Allow
    await card(phone).getByRole("button", { name: "Allow this version" }).click();
    await expect(frame(phone).getByRole("heading", { name: "Recipe cards, by Claude" })).toBeVisible({ timeout: 20_000 });
    await expect.poll(async () => (await carriedRows())[0]?.metadata?.allowed?.code).not.toBe(kept.metadata?.allowed?.code);
    await open(laptop);
    await expect(frame(laptop).getByRole("heading", { name: "Recipe cards, by Claude" })).toBeVisible({ timeout: 20_000 });
    await expect(card(laptop)).toHaveCount(0);
    await phone.context().close(); await laptop.context().close();
  }, claude);
});

test("the card, as before: an Allow the AI forged, a hub that doesn't say who wrote, a change by a minted key", async ({ browser }) => {
  test.setTimeout(240_000);
  await written(async (id) => {
    const phone = await device(browser);
    await open(phone);
    await phone.getByRole("button", { name: "Allow" }).click();
    await expect(frame(phone).getByRole("heading", { name: "Recipe cards" })).toBeVisible({ timeout: 20_000 });
    await expect.poll(async () => (await carriedRows()).length).toBe(1);
    const [kept] = await carriedRows();

    // the AI rewrites the carried Allow, word for word as the app wrote it: it is the AI's write now, so it carries nothing
    const claude = aiKey("ai");
    await api(claude, "PATCH", `notes/${kept.id}`, { content: (kept as Row & { content: string }).content, metadata: kept.metadata, if_updated_at: kept.updatedAt });
    // (what the hub now says of it: the AI's write, for the person's own account, the record otherwise as the app wrote it)
    const [forged] = await carriedRows() as (Row & { lastUpdatedBy?: string; tags?: string[] })[];
    expect(forged.lastUpdatedVia).toMatch(/^key:[0-9a-f-]{36}$/);
    expect(forged.lastUpdatedBy).toBe((kept as Row & { lastUpdatedBy?: string }).lastUpdatedBy);
    expect(forged.metadata).toEqual(kept.metadata);
    expect(forged.tags).toContain("parachute-allowed");
    expect((forged as Row & { content?: string }).content).toBe((kept as Row & { content?: string }).content);
    expect((kept as Row & { content?: string }).content).toContain('"allowed":true');
    const laptop = await device(browser);
    await open(laptop);
    await expect(card(laptop)).toBeVisible({ timeout: 20_000 });
    await expect(laptop.locator("iframe.applet-frame:visible")).toHaveCount(0);

    // the phone writes it again (its Allow, tapped on the laptop's card): carried again. Then a hub that has no writers
    // list: a third device asks
    await laptop.getByRole("button", { name: "Allow" }).click();
    await expect(frame(laptop).getByRole("heading", { name: "Recipe cards" })).toBeVisible({ timeout: 20_000 });
    writers.off = true;
    try {
      const tablet = await device(browser);
      await open(tablet);
      await expect(card(tablet)).toBeVisible({ timeout: 20_000 });
      await tablet.context().close();
    } finally { writers.off = false; }

    // a key minted for an agent (not an AI the person connected by OAuth) changes it: the version allowed runs, and the
    // card for the new one says it changed
    const agent = aiKey("agent", (await appletsNeedAdmin()) ? "admin" : "write");
    await change(agent, id, 'title="Recipe cards"', 'title="Recipe cards, by an agent"');
    await open(phone);
    await reviewUpdate(phone, 20_000);
    await expect(card(phone)).toBeVisible();
    await expect(card(phone)).toContainText("changed");
    await expect(phone.locator("iframe.applet-frame:visible")).toHaveCount(0);
    await phone.context().close(); await laptop.context().close();
  });
});

test("Revoke on one device holds there, whatever the home vault says yet, and the other device stops too", async ({ browser }) => {
  test.setTimeout(240_000);
  await written(async () => {
    const phone = await device(browser), laptop = await device(browser);
    await open(phone);
    await phone.getByRole("button", { name: "Allow" }).click();
    await expect(frame(phone).getByRole("heading", { name: "Recipe cards" })).toBeVisible({ timeout: 20_000 });
    await expect.poll(async () => (await carriedRows()).length).toBe(1);
    await open(laptop);
    await expect(laptop.getByRole("status").filter({ hasText: "Allowed on your other device" })).toBeVisible({ timeout: 20_000 });

    // Revoke on the phone: stopped, and it stays stopped (the carried Allow it wrote itself doesn't open it again)
    await fromAppletMenu(phone, "Revoke");
    await expect(phone.locator("iframe.applet-frame:visible")).toHaveCount(0);
    await expect.poll(async () => (await carriedRows())[0]?.metadata?.allowed?.allowed).toBe(false);
    await open(phone);
    await expect(card(phone)).toBeVisible({ timeout: 20_000 });
    await phone.waitForTimeout(2000);
    await expect(card(phone)).toBeVisible();
    await expect(phone.locator("iframe.applet-frame:visible")).toHaveCount(0);
    // the laptop, which opened it from the carried Allow, stops on its next open
    await open(laptop);
    await expect(card(laptop)).toBeVisible({ timeout: 20_000 });
    await expect(laptop.locator("iframe.applet-frame:visible")).toHaveCount(0);
    // an Allow on the phone's card carries again
    await phone.getByRole("button", { name: "Allow" }).click();
    await expect(frame(phone).getByRole("heading", { name: "Recipe cards" })).toBeVisible({ timeout: 20_000 });
    await expect.poll(async () => (await carriedRows())[0]?.metadata?.allowed?.allowed).toBe(true);
    await phone.context().close(); await laptop.context().close();
  });
});
