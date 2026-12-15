// The inbox (T-668 1.5) against a real hub (core with `parachute/notification`): a key of the person's own writes
// notifications over REST, as a script or their AI does; the bell counts them live, the sheet lists them under the
// shell's frame line, a tap opens the target and sets read_at at the hub, a read on another device takes one off at
// once, Mark all read, Mute this source; and Settings → Notifications at a phone's and a computer's width.
// A hub whose core has no `parachute/notification` (before core 462ff004) runs only the Settings page.
// SHOTS: a folder for the walkthrough's pictures.
import { expect, test, type Page } from "./test";
import { api, cli, hubState, VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });

const shot = async (page: Page, name: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };
const bar = (page: Page) => page.getByRole("navigation", { name: "Bar" });
const bell = (page: Page) => bar(page).getByRole("button", { name: /^Inbox/ });
const vaultFrame = (page: Page) => page.frameLocator('iframe.applet-frame[title="Vault"]:visible');
const sheet = (page: Page) => page.getByRole("dialog", { name: /Inbox/ });

/** A key of the person's own, as `parachute keys new` makes one: its token's writes are stamped `key:<name>`. */
let writer = "";
/** Its name: the source the frame shows (one per worker: a retried file makes another). */
const KEY = `reminders-${Math.random().toString(36).slice(2, 6)}`;
const made: string[] = [];
async function notify(title: string, meta: Record<string, unknown> = {}, content = "") {
  const h = hubState();
  const res = await fetch(`${h.origin}/vault/${VAULT}/api/notes`, {
    method: "POST", headers: { authorization: `Bearer ${writer}`, "content-type": "application/json" },
    body: JSON.stringify({ content, tags: ["parachute/notification"], metadata: { title, ...meta } }),
  });
  const b = await res.json() as { id?: string; error?: string; message?: string };
  if (res.status !== 201 || !b.id) throw new Error(`notification: ${res.status} ${JSON.stringify(b).slice(0, 300)}`);
  made.push(b.id);
  return b.id;
}
async function readAt(id: string): Promise<string | undefined> {
  return (await api(hubState(), "GET", `notes/${id}`)).metadata?.read_at;
}

/** Does this hub's core carry the notification type (core 462ff004)? Older cores refuse the write as reserved. */
let carried = false;
/** Set when the probe got an answer it can't read: the notification tests fail with it. */
let odd: string | null = null;
const NO_TYPE = "this hub's core has no parachute/notification (before core 462ff004)";
test.beforeAll(async () => {
  const h = hubState();
  const res = await fetch(`${h.origin}/vault/${VAULT}/api/types/${encodeURIComponent("parachute/notification")}`, { headers: { authorization: `Bearer ${h.token}` } });
  // a hub that has the type answers it; one before 462ff004 has no such type (404) or no types door at all. A 200
  // that isn't the type fails the notification tests (not a quiet skip), and leaves the Settings test to run
  carried = res.status === 200;
  if (!carried) return;
  const named = ((await res.json().catch(() => null)) as { name?: unknown } | null)?.name;
  if (named !== "parachute/notification") { odd = `the types door answered 200 but not the type: ${JSON.stringify(named)}`; return; }
  const k = cli(hubState(), ["keys", "new", KEY, "--vault", VAULT, "--can", "write", "--json"]) as { token?: string };
  if (!k.token) throw new Error(`keys new: ${JSON.stringify(k).slice(0, 200)}`);
  writer = k.token;
});
test.afterAll(async () => { for (const id of made) await api(hubState(), "DELETE", `notes/${id}`).catch(() => {}); });

test("the bell counts this person's notifications live; the sheet lists them under the shell's frame; a tap opens and reads", async ({ page }) => {
  expect(odd, "the inbox's probe of the hub's types door").toBeNull();
  test.skip(!carried, NO_TYPE);
  const welcome = (await api(hubState(), "GET", `notes?id=${encodeURIComponent("Welcome")}`)).id as string;
  const soup = await notify("The soup recipe changed", { target: welcome }, "Two new steps, and less salt.");
  await notify("Backup failed", { priority: "high" }, "The disk is full. Free 2 GB and run it again.");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(bell(page)).toBeVisible({ timeout: 30_000 });
  await expect(bell(page).locator(".home-bar-badge")).toHaveText("2", { timeout: 30_000 });
  // one more arrives while the app is open: counted at once, no reload (the vault's live feed)
  const later = await notify("Plants watered", {}, "All four pots.");
  await expect(bell(page).locator(".home-bar-badge")).toHaveText("3", { timeout: 15_000 });
  // Settings stays on screen beside it, the bell's tap target is a full one
  await expect(bar(page).getByRole("link", { name: "Settings", exact: true })).toBeInViewport();
  const box = (await bell(page).boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(44);
  await shot(page, "01-bell-phone");

  await bell(page).click();
  await expect(sheet(page)).toBeVisible();
  await expect(sheet(page).getByRole("heading", { name: /Inbox · 3 unread/ })).toBeVisible();
  // the frame line is the shell's: the key that wrote it, and the vault
  await expect(sheet(page).getByText(new RegExp(`^${KEY} · ${VAULT}`)).first()).toBeVisible();
  await expect(sheet(page).getByText("Backup failed")).toBeVisible();
  await shot(page, "02-inbox-phone");

  // read on another device (its own app sets read_at): gone here at once
  const h = hubState();
  const res = await fetch(`${h.origin}/vault/${VAULT}/api/notes/${later}`, {
    method: "PATCH", headers: { authorization: `Bearer ${writer}`, "content-type": "application/json" },
    body: JSON.stringify({ metadata: { read_at: new Date().toISOString() }, force: true }),
  });
  expect(res.status, await res.clone().text()).toBe(200);
  await expect(sheet(page).getByText("Plants watered")).toHaveCount(0, { timeout: 15_000 });
  await expect(bell(page).locator(".home-bar-badge")).toHaveText("2");

  // a tap opens the record it names, and the hub has read_at
  await sheet(page).getByRole("button", { name: /The soup recipe changed/ }).click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/n/${welcome}$`));
  await expect.poll(() => readAt(soup), { timeout: 10_000 }).toBeTruthy();
  await expect(bell(page).locator(".home-bar-badge")).toHaveText("1");
});

test("Mute this source and Mark all read, at a phone's and a computer's width", async ({ page }) => {
  expect(odd, "the inbox's probe of the hub's types door").toBeNull();
  test.skip(!carried, NO_TYPE);
  await notify("Backup failed again", {}, "Still full.");
  await notify("Backup failed a third time", {}, "Still full.");
  for (const size of [{ width: 1280, height: 800, tag: "desktop" }, { width: 390, height: 844, tag: "phone" }]) {
    await page.setViewportSize(size);
    await page.goto("/");
    await expect(bell(page).locator(".home-bar-badge")).toHaveText(/\d/, { timeout: 30_000 });
    if (size.tag === "desktop") {
      // the sidebar: the bell named, first, above the places; Settings still at the foot
      await expect(bell(page)).toContainText("Inbox");
      const b = (await bell(page).boundingBox())!, v = (await bar(page).getByRole("link").first().boundingBox())!;
      expect(b.y + b.height).toBeLessThanOrEqual(v.y + 1);
      await expect(bar(page).getByRole("link", { name: "Settings", exact: true })).toBeInViewport();
      // the records themselves are the inbox's: Vault's list doesn't show them as a folder of notes
      await expect(vaultFrame(page).getByText("Recipes", { exact: true })).toBeVisible({ timeout: 15_000 });
      await expect(vaultFrame(page).getByText("Notifications", { exact: true })).toHaveCount(0);
      await shot(page, "03-bell-desktop");
      await bell(page).click();
      await expect(sheet(page)).toBeVisible();
      await shot(page, "04-inbox-desktop");
      // Mute: the hub says what came of it, in plain words (only Parachute's own app's sign-in may mute)
      await sheet(page).getByRole("button", { name: `Mute ${KEY}` }).first().click();
      await expect(sheet(page).getByRole("status")).toHaveText(new RegExp(`^(Muted ${KEY} in ${VAULT}\\.|.* lets only Parachute's own app change mutes\\.)`));
      await sheet(page).getByRole("button", { name: "Close" }).click();
    }
  }
  await bell(page).click();
  await sheet(page).getByRole("button", { name: "Mark all read" }).click();
  await expect(sheet(page).getByText("Nothing new.")).toBeVisible({ timeout: 15_000 });
  for (const id of made) await expect.poll(() => readAt(id), { timeout: 10_000 }).toBeTruthy();
  // the sheet's way to the settings
  await sheet(page).getByRole("link", { name: "Settings" }).click();
  await expect(page).toHaveURL(/\/settings\/notifications$/);
});

test("Settings → Notifications, on every hub: this device, my devices, muted; Settings' list names it", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/settings");
  await page.getByRole("button", { name: /^Notifications/ }).click();
  await expect(page).toHaveURL(/\/settings\/notifications$/);
  await expect(page.getByRole("heading", { name: "This device" })).toBeVisible();
  await expect(page.getByText(/In a browser, new notifications show in the Inbox/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "My devices" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("heading", { name: "Muted" })).toBeVisible();
  await shot(page, "05-settings-notifications-phone");
  await page.setViewportSize({ width: 1280, height: 800 });
  await shot(page, "06-settings-notifications-desktop");
});
