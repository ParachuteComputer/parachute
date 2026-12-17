// A new applet shows up by itself (T-476 sims, FINDINGS 6: on Cloud the app opens in the simple bundle, and the applet
// the person's AI had just made hid under Vault › Applets; one person took 11 taps to find it). Against the real hub: an
// AI with a key of its own writes two applets; in Parachute Simplified they are on the bar by themselves, marked New.
// Opening one doesn't answer it; Not now takes it off on every device (the settings note says so); Pin keeps it on
// the bar for good. An applet the person wrote themselves (no AI's key) never shows as New.
import { expect, test, type Page } from "./test";
import { aiThatMakesApplets, api, appletsNeedAdmin, writersListed, cli, hubState, VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });

type Row = { id: string; path: string; metadata?: Record<string, any> };
const tagged = async (tag: string) => { const r = await api(hubState(), "GET", `notes?tag=${tag}&include_metadata=true`); return (Array.isArray(r) ? r : r.notes ?? []) as Row[]; };
const bar = (page: Page) => page.getByRole("navigation", { name: "Bar" });
const applet = (name: string, id: string) => ({ path: `Applets/${name}`, extension: "html", tags: ["applet"], content: `<h1>${name}</h1>`,
  metadata: { applet: { contract: 2, id, name, glyph: "≈" } } });

test("an applet the person's AI made is on the bar by itself, marked New, until Pin or Not now; opening it doesn't answer it", async ({ page }) => {
  test.setTimeout(90_000);
  test.skip(!(await writersListed()), "a vault that doesn't list its writers, nor makes an AI's key of kind agent (core before GET /api/writers)");
  const hub = hubState();
  const stamp = Date.now().toString(36);
  const made: string[] = [];
  for (const t of ["parachute-settings", "parachute-setup", "parachute-bundle", "parachute-app"]) for (const n of await tagged(t)) await api(hub, "DELETE", `notes/${n.id}`);
  // the person's settings say Parachute Simplified, as a person new to Parachute Cloud gets
  made.push((await api(hub, "POST", "notes", { path: "Parachute/Settings", tags: ["parachute-settings"], content: "settings", metadata: { parachute: { bundle: "simple" } } }) as Row).id);
  const can = (await appletsNeedAdmin()) ? "admin" : "write";
  // the AI's own key, as a person connects one (with admin over OAuth where an applet takes it): its writes are stamped key:<its name>
  const ai = { origin: hub.origin, token: await aiThatMakesApplets(page, `claude-${stamp}`) };
  try {
    const tide = await api(ai, "POST", "notes", applet(`Tide table ${stamp}`, `tide-${stamp}`)) as Row;
    const knots = await api(ai, "POST", "notes", applet(`Knots ${stamp}`, `knots-${stamp}`)) as Row;
    // one the person wrote themselves, with their own token: never New
    const own = await api(hub, "POST", "notes", applet(`Own list ${stamp}`, `own-${stamp}`)) as Row;
    made.push(tide.id, knots.id, own.id);
    // a hub that lists its writers (core after 0.9.0-pre.2) says a key made on its command line is a person's (the
    // person's own Parachute elsewhere, as far as the app can tell): never New there
    const lists = (await fetch(`${hub.origin}/vault/${VAULT}/api/writers`, { headers: { authorization: `Bearer ${hub.token}` } })).status === 200;
    const person = { origin: hub.origin, token: cli(hub, ["keys", "new", `phone-${stamp}`, "--vault", VAULT, "--can", can, "--json"]).token as string };
    if (lists) made.push((await api(person, "POST", "notes", applet(`From my phone ${stamp}`, `phone-${stamp}`)) as Row).id);

    await page.goto("/");
    // Parachute Simplified: Vault is the home, and the AI's applets are on the bar beside it, each marked New
    await expect(bar(page).getByRole("link", { name: "Vault" })).toHaveAttribute("aria-current", "page", { timeout: 20_000 });
    const tideLink = bar(page).getByRole("link", { name: new RegExp(`Tide table ${stamp}`) });
    await expect(tideLink).toBeVisible();
    await expect(tideLink).toContainText("New");
    await expect(tideLink).toHaveAccessibleName(new RegExp(`^Tide table ${stamp} ?, new: (Your AI|claude-${stamp}) made this$`));
    await expect(bar(page).getByRole("link", { name: new RegExp(`Knots ${stamp}`) })).toContainText("New");
    await expect(bar(page).getByRole("link", { name: new RegExp(`Own list ${stamp}`) })).toHaveCount(0);
    if (lists) await expect(bar(page).getByRole("link", { name: new RegExp(`From my phone ${stamp}`) })).toHaveCount(0);

    // opened, and back again: still New (opening it answers nothing)
    await tideLink.click();
    await expect(page).toHaveURL(new RegExp(`/a/${tide.id}$`));
    await expect(page.getByRole("button", { name: `Not now: take Tide table ${stamp} off the bar` })).toBeVisible();
    await page.reload();
    await expect(bar(page).getByRole("link", { name: new RegExp(`Tide table ${stamp}`) })).toContainText("New", { timeout: 20_000 });

    // Not now, from a long-press: off the bar, and the settings note keeps the answer for every device
    await bar(page).getByRole("link", { name: new RegExp(`Tide table ${stamp}`) }).click({ button: "right" });
    const sheet = page.getByRole("dialog", { name: `Tide table ${stamp}` });
    await expect(sheet).toContainText(new RegExp(`(Your AI|claude-${stamp}) made this`));
    await sheet.getByRole("button", { name: "Not now" }).click();
    await expect(bar(page).getByRole("link", { name: new RegExp(`Tide table ${stamp}`) })).toHaveCount(0);
    await expect.poll(async () => ((await tagged("parachute-settings"))[0]?.metadata?.parachute?.notNew ?? []).map((p: { applet: string }) => p.applet)).toEqual([tide.id]);
    await page.reload();
    await expect(bar(page).getByRole("link", { name: new RegExp(`Knots ${stamp}`) })).toBeVisible({ timeout: 20_000 });
    await expect(bar(page).getByRole("link", { name: new RegExp(`Tide table ${stamp}`) })).toHaveCount(0);

    // Pin, from a long-press: on the bar for good, no longer New, and answered too (unpinned later, it doesn't come back as New)
    await bar(page).getByRole("link", { name: new RegExp(`Knots ${stamp}`) }).click({ button: "right" });
    await page.getByRole("dialog", { name: `Knots ${stamp}` }).getByRole("button", { name: "Pin to the bar" }).click();
    await expect.poll(async () => ((await tagged("parachute-settings"))[0]?.metadata?.parachute?.notNew ?? []).map((p: { applet: string }) => p.applet)).toEqual([tide.id, knots.id]);
    await page.reload();
    const knotsLink = bar(page).getByRole("link", { name: `Knots ${stamp}` });
    await expect(knotsLink).toBeVisible({ timeout: 20_000 });
    await expect(knotsLink).not.toContainText("New");
    // unpinned later: off the bar, and not New again (pinning answered it)
    await knotsLink.click({ button: "right" });
    await page.getByRole("dialog", { name: `Knots ${stamp}` }).getByRole("button", { name: "Unpin from the bar" }).click();
    await expect(bar(page).getByRole("link", { name: new RegExp(`Knots ${stamp}`) })).toHaveCount(0);
    await page.reload();
    await expect(bar(page).getByRole("link", { name: "Vault" })).toBeVisible({ timeout: 20_000 });
    await expect(bar(page).getByRole("link", { name: new RegExp(`Knots ${stamp}`) })).toHaveCount(0);
  } finally {
    for (const id of made) await api(hub, "DELETE", `notes/${id}`).catch(() => {});
    for (const t of ["parachute-settings", "parachute-setup", "parachute-bundle", "parachute-app"]) for (const n of await tagged(t)) await api(hub, "DELETE", `notes/${n.id}`);
  }
});

test("in a bundle with the list, it is first there too, under New, with Not now", async ({ page }) => {
  test.setTimeout(90_000);
  test.skip(!(await writersListed()), "a vault that doesn't list its writers, nor makes an AI's key of kind agent (core before GET /api/writers)");
  const hub = hubState();
  const stamp = Date.now().toString(36);
  // no settings note: Everything, which opens on the list
  for (const t of ["parachute-settings", "parachute-setup", "parachute-bundle", "parachute-app"]) for (const n of await tagged(t)) await api(hub, "DELETE", `notes/${n.id}`);
  const ai = { origin: hub.origin, token: await aiThatMakesApplets(page, `claude-${stamp}`) };
  const made: string[] = [];
  try {
    const shells = await api(ai, "POST", "notes", applet(`Shells ${stamp}`, `shells-${stamp}`)) as Row;
    made.push(shells.id);
    // the list of applets (since 12-05 the starting layout opens on Vault, with the list one tap away on the bar; this
    // spec runs only on a hub that lists its writers, so the 0.9 leg never ran it)
    await page.goto("/applets");
    const list = page.frameLocator("iframe.app-frame").getByRole("list", { name: "New" });
    await expect(list.getByRole("link", { name: new RegExp(`Shells ${stamp}`) })).toBeVisible({ timeout: 20_000 });
    await expect(bar(page).getByRole("link", { name: new RegExp(`Shells ${stamp}`) })).toContainText("New");
    await list.getByRole("button", { name: `Not now: Shells ${stamp}` }).click();
    await expect(bar(page).getByRole("link", { name: new RegExp(`Shells ${stamp}`) })).toHaveCount(0);
    await expect(list).toHaveCount(0);
    await expect.poll(async () => ((await tagged("parachute-settings"))[0]?.metadata?.parachute?.notNew ?? []).map((p: { applet: string }) => p.applet)).toEqual([shells.id]);
  } finally {
    for (const id of made) await api(hub, "DELETE", `notes/${id}`).catch(() => {});
    for (const t of ["parachute-settings", "parachute-setup", "parachute-bundle", "parachute-app"]) for (const n of await tagged(t)) await api(hub, "DELETE", `notes/${n.id}`);
  }
});

// T-476 walk (tomas 27, iris 51): the AI's new applet was listed twice in Applets, under New and again under Yours. New
// is where it is until Pin or Not now; Yours is the rest of the person's own. Here by the rule alone (a key that is not
// this device's Parachute), so it runs on a hub that doesn't list its writers too.
test("an applet under New is listed once: not again under Yours", async ({ page }) => {
  test.setTimeout(90_000);
  const hub = hubState();
  const lists = (await fetch(`${hub.origin}/vault/${VAULT}/api/writers`, { headers: { authorization: `Bearer ${hub.token}` } })).status === 200;
  const stamp = Date.now().toString(36);
  for (const t of ["parachute-settings", "parachute-setup", "parachute-bundle", "parachute-app"]) for (const n of await tagged(t)) await api(hub, "DELETE", `notes/${n.id}`);
  const can = (await appletsNeedAdmin()) ? "admin" : "write";
  // a key of its own that the hub calls an agent where it lists its writers, else any named key (the rule alone)
  let token: string | null = null;
  try { token = lists ? await aiThatMakesApplets(page, `claude-${stamp}`) : cli(hub, ["keys", "new", `claude-${stamp}`, "--vault", VAULT, "--can", can, "--json"]).token as string; } catch { /* a hub with no named keys (core 0.8) */ }
  test.skip(!token, "a hub that makes no named keys (core 0.8)");
  const writer = { origin: hub.origin, token: token! };
  const made: string[] = [];
  try {
    const own = await api(hub, "POST", "notes", applet(`Own tally ${stamp}`, `owntally-${stamp}`)) as Row;
    made.push(own.id);
    const kiln = await api(writer, "POST", "notes", applet(`Kiln log ${stamp}`, `kiln-${stamp}`)) as Row;
    made.push(kiln.id);
    await page.goto("/applets");
    const app = page.frameLocator("iframe.app-frame");
    const fresh = app.getByRole("list", { name: "New" });
    await expect(fresh.getByRole("link", { name: new RegExp(`Kiln log ${stamp}`) })).toBeVisible({ timeout: 20_000 });
    const yours = app.getByRole("list", { name: "Applets" });
    await expect(yours.getByRole("link", { name: new RegExp(`Own tally ${stamp}`) })).toBeVisible();
    if (process.env.WALKTHROUGH_DIR) await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/b2-applets.png` });
    // the person's own, made by them, is under Yours as before; the AI's new one is not there again
    await expect(yours.getByRole("link", { name: new RegExp(`Kiln log ${stamp}`) })).toHaveCount(0);
    await expect(app.getByRole("link", { name: new RegExp(`Kiln log ${stamp}`) })).toHaveCount(1);
    // answered (Not now): it is one of the person's own now, under Yours
    await fresh.getByRole("button", { name: `Not now: Kiln log ${stamp}` }).click();
    await expect(fresh).toHaveCount(0);
    await expect(yours.getByRole("link", { name: new RegExp(`Kiln log ${stamp}`) })).toBeVisible();
  } finally {
    for (const id of made) await api(hub, "DELETE", `notes/${id}`).catch(() => {});
    for (const t of ["parachute-settings", "parachute-setup", "parachute-bundle", "parachute-app"]) for (const n of await tagged(t)) await api(hub, "DELETE", `notes/${n.id}`);
  }
});
