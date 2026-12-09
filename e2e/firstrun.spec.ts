// The first sign-in on a device whose person already has a home applet in their settings (Aaron's Uni app: Home opens
// on start). Found on the emulator walk (T-476 dogfood): the app started with no vault, so it never decided the start;
// the sign-in landed on the list, Home was allowed from the bar, and the next start found it stopped ("Home is
// stopped. Open Home"). Now the first vault's arrival decides it as a start does: the card on the home's screen, and
// Allow there is the person's choice of it as home on this device.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "./test";
import { api, hubState, mintToken, MORE_VAULTS, onV34, VAULT } from "./hub";
import { approveUntilBack } from "./helpers";

type Row = { id: string };

/** The layouts `homeIn` took away, to put back after (later specs start from the vault's own). */
const putBack: (() => Promise<void>)[] = [];
const restoreHomes = async () => { while (putBack.length) await putBack.shift()!(); };

/** The person's home as their records name it, in `vault`: the settings note's `start` (and `bar`); on schema 34, which
 *  carries neither there, the open bundle's record (Parachute's own starting layout's, its id unique) says them. */
async function homeIn(t: { origin: string; token: string }, vault: string, start: unknown, bar?: unknown[]): Promise<Row[]> {
  const made = [await api(t, "POST", "notes", { path: "Parachute/Settings", tags: ["parachute-settings"], content: "settings",
    metadata: { parachute: { start, ...(bar ? { bar } : {}) } } }, vault) as Row];
  if (await onV34(t, vault)) {
    for (const tag of ["parachute-app", "parachute-bundle"]) for (const n of await api(t, "GET", `notes?tag=${tag}`, undefined, vault) as Row[]) {
      const whole = await api(t, "GET", `notes/${n.id}`, undefined, vault) as { path: string; tags?: string[]; content?: string; metadata?: unknown };
      await api(t, "DELETE", `notes/${n.id}`, undefined, vault);
      putBack.push(() => api(t, "POST", "notes", { path: whole.path, tags: whole.tags, content: whole.content, metadata: whole.metadata }, vault).then(() => {}));
    }
    made.push(await api(t, "POST", "notes", { path: "Parachute/Apps/start", tags: ["parachute-app"], content: "an app",
      metadata: { app: { contract: 1, id: "start", name: "Parachute's own", start, ...(bar ? { bar } : {}) } } }, vault) as Row);
  }
  return made;
}

/** Sign in on this new device with a password and the hub's consent, until the app is back: on the home's screen. At
 *  the pick, `home` is chosen; or, with `offered`, the test only checks the app offers it and takes what is offered. */
async function signInToHome(page: Page, home = VAULT, offered = false) {
  const hub = hubState();
  await page.goto("/");
  const app = new URL(page.url()).origin;
  await page.getByLabel("Your Parachute's address").fill(hub.origin);
  await page.getByRole("radio", { name: "Mine" }).check();
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => u.origin === hub.origin);
  if (await page.locator('input[type="password"]').isVisible().catch(() => false)) {
    await page.locator('input[name="username"]').fill("owner");
    await page.locator('input[type="password"]').fill(hub.password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
  }
  // the vaults to pick (home: the e2e vault), then the hub's consent, until the app is back: on the home's screen
  const approve = page.getByRole("button", { name: "Approve" }), pick = page.getByRole("button", { name: "Continue" });
  const where = async () => {
    const u = new URL(page.url());
    if (u.origin === app && u.pathname.startsWith(`/v/${home}/a/`)) return "home";
    if (u.origin === app && u.pathname === "/" && !(await pick.isVisible().catch(() => false))) return "list";
    if (u.origin === app && await pick.isVisible().catch(() => false)) return "pick";
    return u.origin === hub.origin && await approve.isVisible().catch(() => false) ? "asked" : "wait";
  };
  for (let i = 0; i < 6; i++) {
    await expect.poll(where, { timeout: 30_000 }).not.toBe("wait");
    const at = await where();
    if (at === "home" || at === "list") break;
    if (at === "pick") {
      const radio = page.getByRole("radio", { name: home, exact: true });
      if (offered) await expect(radio).toBeChecked();
      else if (await radio.count()) await radio.check();
      await pick.click();
    }
    else await approve.click();
    await page.waitForTimeout(500);
  }
}

test("first sign-in with a home in the settings: its card first, and after Allow the next start opens it running", async ({ page }) => {
  test.setTimeout(120_000);
  const hub = hubState();
  for (const n of await api(hub, "GET", "notes?tag=parachute-settings") as Row[]) await api(hub, "DELETE", `notes/${n.id}`);
  const made: Row[] = [];
  try {
    made.push(...await homeIn(hub, VAULT, { vault: VAULT, applet: "Applets/Recipes" }, [{ vault: VAULT, applet: "Applets/Recipes" }]));
    await signInToHome(page);
    // the home's screen, not the list: its card once this new device's self-test has passed, nothing running
    await expect(page).toHaveURL(new RegExp(`/v/${VAULT}/a/`));
    await expect(page.getByText("Your settings open Recipe box when the app starts.")).toBeVisible();
    await expect(page.getByRole("region", { name: /asking for access/ })).toBeVisible({ timeout: 45_000 });
    await expect(page.locator("iframe.applet-frame:visible")).toHaveCount(0);
    await page.getByRole("button", { name: "Allow" }).click();
    // the sign-in asked the home at read and write: the hub has nothing more to ask, and the home runs
    await expect(page.frameLocator("iframe.applet-frame:visible").getByRole("heading", { name: "Recipe box" })).toBeVisible();
    // the next start opens it running: no card, no "stopped", no tap
    await page.goto("about:blank");
    await page.goto("/");
    await expect(page.frameLocator("iframe.applet-frame:visible").getByRole("heading", { name: "Recipe box" })).toBeVisible();
    await expect(page.getByText(/is stopped/)).toHaveCount(0);
  } finally {
    for (const n of made) await api(hub, "DELETE", `notes/${n.id}`).catch(() => {});
    await restoreHomes();
  }
});

test("Allow on the first start's home asks nothing more of the hub (the sign-in asked the home at write), and records the choice of it", async ({ page }) => {
  test.setTimeout(120_000);
  const hub = hubState();
  for (const n of await api(hub, "GET", "notes?tag=parachute-settings") as Row[]) await api(hub, "DELETE", `notes/${n.id}`);
  const made: Row[] = [];
  try {
    made.push(...await homeIn(hub, VAULT, { vault: VAULT, applet: "Applets/Recipes" }));
    await signInToHome(page);
    await expect(page.getByRole("region", { name: /asking for access/ })).toBeVisible({ timeout: 45_000 });
    await page.getByRole("button", { name: "Allow" }).click();
    await expect(page.frameLocator("iframe.applet-frame:visible").getByRole("heading", { name: "Recipe box" })).toBeVisible();
    expect(new URL(page.url()).origin).not.toBe(hub.origin);
    expect(await page.evaluate(() => localStorage.getItem("parachute.start.v1"))).not.toBeNull();
  } finally {
    for (const n of made) await api(hub, "DELETE", `notes/${n.id}`).catch(() => {});
    await restoreHomes();
  }
});

// Aaron's case on every new device (wknd audit, walk 1 rows 3 and 7): more than one vault of his own, and the one holding
// his settings isn't the first by name. Here `kitchen` is first by name and holds no settings; `pantry` holds them and
// the home applet. The pick offers pantry as home without a tap; the sign-in opens its home applet; Allow there (the sign-in
// asked the home at write: no page of the hub's in between) is the choice of it, so the next start opens it running.
test("several vaults: the one holding the settings is offered as home, and Allow on its home applet is the choice", async ({ page }) => {
  test.setTimeout(150_000);
  const hub = hubState();
  const home = MORE_VAULTS.find((m) => m.vault === "pantry")!.vault;
  const at = { origin: hub.origin, token: mintToken(`vault:${home}:write`) };
  for (const v of [VAULT, ...MORE_VAULTS.map((m) => m.vault)]) {
    const t = v === VAULT ? hub : { origin: hub.origin, token: mintToken(`vault:${v}:write`) };
    for (const n of await api(t, "GET", "notes?tag=parachute-settings", undefined, v) as Row[]) await api(t, "DELETE", `notes/${n.id}`, undefined, v);
  }
  // a hub that keeps the person's main vault (core 0.9.1 and later) names the one an earlier sign-in made home: none here,
  // so the sign-in decides by the settings (an older core has no such door)
  const noMain = async () => { for (const v of [VAULT, ...MORE_VAULTS.map((m) => m.vault)]) await fetch(`${hub.origin}/account/vaults/${v}/brief`, { method: "PUT", headers: { authorization: `Bearer ${mintToken(`vault:${v}:write`)}`, "content-type": "application/json" }, body: JSON.stringify({ main: false }) }).then(async (r) => expect(r.ok || !(await onV34(hub, v)), `no main vault: ${r.status}`).toBe(true)); }; // (a hub before 34 keeps none: 405)
  await noMain();
  const fixture = join(import.meta.dirname, "fixtures/vault/Applets/Recipes");
  const made: Row[] = [];
  try {
    made.push(await api(at, "POST", "notes", { path: "Applets/Recipes", extension: "html", tags: ["applet"], content: readFileSync(`${fixture}.html`, "utf8"), metadata: JSON.parse(readFileSync(`${fixture}.json`, "utf8")) }, home) as Row);
    made.push(...await homeIn(at, home, { vault: home, applet: "Applets/Recipes" }, [{ vault: home, applet: "Applets/Recipes" }]));
    await signInToHome(page, home, true);
    expect(await page.evaluate(() => (JSON.parse(localStorage.getItem("parachute.vaults.v1") ?? "[]") as { vault: string }[]).map((v) => v.vault))).toEqual([home]);
    await expect(page).toHaveURL(new RegExp(`/v/${home}/a/`));
    await expect(page.getByRole("region", { name: /asking for access/ })).toBeVisible({ timeout: 45_000 });
    await page.getByRole("button", { name: "Allow" }).click();
    // the sign-in asked the home at read and write: no page of the hub's in between
    await expect(page.frameLocator("iframe.applet-frame:visible").getByRole("heading", { name: "Recipe box" })).toBeVisible();
    // the second open: running, no "Recipe box is stopped. Open Recipe box"
    await page.goto("about:blank");
    await page.goto("/");
    await expect(page).toHaveURL(new RegExp(`/v/${home}/a/`));
    await expect(page.frameLocator("iframe.applet-frame:visible").getByRole("heading", { name: "Recipe box" })).toBeVisible();
    await expect(page.getByText(/is stopped/)).toHaveCount(0);
  } finally {
    for (const n of made) await api(at, "DELETE", `notes/${n.id}`, undefined, home).catch(() => {});
    await restoreHomes();
    // (its sign-in told the hub pantry is the main vault: the specs after it sign in where the hub hasn't said)
    await noMain();
  }
});

// T-476: a link an AI handed over (core's app-links), opened in a browser that holds no vault yet. It used to be an
// empty page. Now the first screen shows there, to sign in (shell/App.tsx `signedOut`), and the sign-in comes back to
// the address the person came for (links/wanted.ts), not to the start.
test("an applet's link in a browser that holds no vault opens the first screen, and the sign-in comes back to the link", async ({ page }) => {
  const hub = hubState();
  const applet = await api(hub, "GET", `notes?id=${encodeURIComponent("Applets/Recipes")}`) as Row;
  const link = `/v/${VAULT}/a/${applet.id}`;
  await page.goto(link);
  // the first screen, at the link's own address
  await expect(page.getByLabel("Your Parachute's address")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${link}$`));
  const app = new URL(page.url()).origin;
  await page.getByLabel("Your Parachute's address").fill(hub.origin);
  await page.getByRole("radio", { name: "Mine" }).check();
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => u.origin === hub.origin);
  if (await page.locator('input[type="password"]').isVisible().catch(() => false)) {
    await page.locator('input[name="username"]').fill("owner");
    await page.locator('input[type="password"]').fill(hub.password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
  }
  await approveUntilBack(page, hub.origin, app, async (p) => { const home = p.getByRole("radio", { name: VAULT, exact: true }); if (await home.count()) await home.check(); }, link);
  await expect(page).toHaveURL(new RegExp(`${link}$`));
  // it arrives as any link from outside does: its card (never allowed on this device), and nothing running
  await expect(page.getByRole("heading", { name: /^Allow / })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("iframe.applet-frame:visible")).toHaveCount(0);
});
