// The list, the bar and open on start (docs/NAVIGATION.md), against the real hub. The bar's pins and the home are
// the open bundle's record in the home vault: the person changes them by long-press, their agent by writing that record
// (the settings note's are still read, as an alias, while there is no record). A home applet set only by a write opens
// on start after the person's own tap, never by itself.
import { expect, test, type Page } from "./test";
import { bundleOf, clearBarAndHome, readsApplets, reviewUpdate, ui, writeBundle } from "./helpers";
import { api, hubState, onV34, record, VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });

const idOf = async (path: string) => (await api(hubState(), "GET", `notes?id=${encodeURIComponent(path)}`)).id as string;
const appletFrame = (page: Page) => page.frameLocator("iframe.applet-frame:visible");
const bar = (page: Page) => page.getByRole("navigation", { name: "Bar" });
async function settingsNotes() {
  const rows = await api(hubState(), "GET", "notes?tag=parachute-settings&include_metadata=true");
  return (Array.isArray(rows) ? rows : rows.notes ?? []) as { id: string; path: string; metadata: { parachute?: { bar?: unknown[]; start?: unknown } } }[];
}
test.afterEach(clearBarAndHome);

/** A start of the app: a new tab's first entry, on the list's address. */
async function start(page: Page) {
  await page.goto("about:blank");
  await page.goto("/");
}

test("with no home set, the app opens on Vault; Applets, one tap away, lists every applet with what changed lately", async ({ page }) => {
  await start(page);
  await expect(page).toHaveURL(/\/a\/parachute%3Avault$/);
  await expect(bar(page).getByRole("link")).toHaveText([/Vault/, /Applets/, /Settings/]);
  await bar(page).getByRole("link", { name: "Applets" }).click();
  await expect(page).toHaveURL(/\/applets$/);
  const entries = ui(page).getByRole("list", { name: "Applets" });
  await expect(entries.getByRole("link", { name: /Recipe box/ })).toBeVisible();
  // the newest recipe it opens, and when
  await expect(entries.getByRole("link", { name: /Recipe box/ })).toContainText(/(Rice and beans|Tomato toast), today/);
  await expect(bar(page).getByRole("link", { name: /Applets/ })).toHaveAttribute("aria-current", "page");
});

test("the settings note's bar is still read while the setup has no record: the record written by itself starts from it; a change goes to the record, not the note", async ({ page }) => {
  test.skip(await onV34(hubState()), "a schema-34 settings note carries no pins (bar)");
  const note = { vault: VAULT, applet: "Applets/Cook mode" };
  await api(hubState(), "POST", "notes", { path: "Parachute/Settings", content: "settings", tags: ["parachute-settings"], metadata: { parachute: { bar: [note] } } });
  await start(page);
  await expect(bar(page).getByRole("link")).toHaveText([/Vault/, /Cook mode/, /Applets/, /Settings/]);
  // (written by itself as the main vault is the person's and takes it, T-734)
  await expect.poll(async () => (await bundleOf())?.body.bar).toEqual([{ screen: "home" }, note]);
  await bar(page).getByRole("link", { name: /Cook mode/ }).click({ button: "right" });
  await page.getByRole("button", { name: "Unpin" }).click();
  await expect(bar(page).getByRole("link")).toHaveText([/Vault/, /Applets/, /Settings/]);
  await expect.poll(async () => (await bundleOf())?.body.bar).toEqual([{ screen: "home" }]);
  expect((await settingsNotes())[0].metadata.parachute?.bar).toEqual([note]);
});

test("Pin on the list's row pins an applet to the bar; the pin is the bundle record's, survives a restart, and taps start it", async ({ page }) => {
  await start(page);
  await bar(page).getByRole("link", { name: "Applets" }).click();
  await ui(page).getByRole("button", { name: "Pin Recipe box to the bar" }).click();
  await expect(bar(page).getByRole("link", { name: /Recipe box/ })).toBeVisible();
  await expect.poll(async () => (await bundleOf())?.body.bar).toEqual([{ screen: "home" }, { vault: VAULT, applet: "Applets/Recipes" }]);
  expect(await settingsNotes()).toEqual([]);
  await expect(ui(page).getByRole("button", { name: "Pin Recipe box to the bar" })).toHaveAttribute("aria-pressed", "true");
  // a restart: still there
  await start(page);
  await expect(bar(page).getByRole("link", { name: /Recipe box/ })).toBeVisible();
  // a tap on it opens the applet, with the bar still at the foot; it asks first, as any applet does
  await bar(page).getByRole("link", { name: /Recipe box/ }).click();
  await expect(page.getByRole("region", { name: /asking for access/ })).toBeVisible();
  await page.getByRole("button", { name: "Allow" }).click();
  await expect(appletFrame(page).getByRole("heading", { name: "Recipe box" })).toBeVisible();
  await expect(bar(page).getByRole("link", { name: /Recipe box/ })).toHaveAttribute("aria-current", "page");
  // Back returns where the person came from: Vault, where the app started
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page).toHaveURL(/\/a\/parachute%3Avault$/);
});

test("the agent changes the bar by writing the bundle record; the bar's long-press moves and unpins", async ({ page }) => {
  // (a schema-34 vault refuses a key its parachute/bundle type doesn't declare, so there an agent's bar has none)
  const v34 = await onV34(hubState());
  const theirs = v34 ? [] : [{ vault: VAULT, applet: "Applets/Recipes", label: "a key this app doesn't read" }];
  await writeBundle({ bar: [{ vault: VAULT, applet: "Applets/Cook mode" }, { vault: VAULT, applet: await idOf("Applets/Recipes") }, { vault: VAULT, applet: "Applets/Gone" }, ...theirs] });
  await start(page);
  // in the record's order; a place this device can't find is left out
  await expect(bar(page).getByRole("link")).toHaveText([/Cook mode/, /Recipe box/, /Applets/, /Settings/]);
  await bar(page).getByRole("link", { name: /Recipe box/ }).click({ button: "right" });
  await page.getByRole("button", { name: "Move left" }).click();
  await expect(bar(page).getByRole("link")).toHaveText([/Recipe box/, /Cook mode/, /Applets/, /Settings/]);
  await bar(page).getByRole("link", { name: /Cook mode/ }).click({ button: "right" });
  await page.getByRole("button", { name: "Unpin" }).click();
  await expect(bar(page).getByRole("link")).toHaveText([/Recipe box/, /Applets/, /Settings/]);
  // what the app doesn't read is kept as written
  await expect.poll(async () => (await bundleOf())?.body.bar).toEqual([{ vault: VAULT, applet: await idOf("Applets/Recipes") }, { vault: VAULT, applet: "Applets/Gone" }, ...theirs]);
});

test("a home written only into the record opens on start after the person's tap, and by itself from then on", async ({ page }) => {
  // the home is on the bar when it is pinned
  await writeBundle({ start: { vault: VAULT, applet: "Applets/Recipes" }, bar: [{ vault: VAULT, applet: "Applets/Recipes" }] });
  await start(page);
  // the applet's screen, not the list: never allowed here, so its card; nothing runs
  await expect(page).toHaveURL(new RegExp(`/v/${VAULT}/a/`));
  await expect(page.getByText("Your settings open Recipe box when the app starts.")).toBeVisible();
  await expect(page.getByRole("region", { name: /asking for access/ })).toBeVisible();
  await expect(page.locator("iframe.applet-frame:visible")).toHaveCount(0);
  await expect(bar(page).getByRole("link", { name: /Recipe box \(home\)/ })).toHaveAttribute("aria-current", "page");
  await page.getByRole("button", { name: "Allow" }).click();
  await expect(appletFrame(page).getByRole("heading", { name: "Recipe box" })).toBeVisible();
  // the next start opens it, running, with no card and no tap
  await start(page);
  await expect(appletFrame(page).getByRole("heading", { name: "Recipe box" })).toBeVisible();
  await expect(page.getByText("Your settings open")).toHaveCount(0);
  // the first screen of a start: Back goes to the home screen (Vault, in the starting layout), not out of the app
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page).toHaveURL(/\/a\/parachute%3Avault$/);
});

test("hostile: a home the record retargets to another allowed applet waits for a tap; changed code waits for review", async ({ page }) => {
  // the person allowed Cook mode (an ordinary tap from the vault), and chose Recipe box as home here
  await page.goto(`/v/${VAULT}?with=vault`);
  await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Cook mode/ }).click();
  await page.getByRole("button", { name: "Allow" }).click();
  await expect(page.locator("iframe.applet-frame:visible")).toHaveCount(1);
  await writeBundle({ start: { vault: VAULT, applet: "Applets/Recipes" } });
  await start(page);
  await page.getByRole("button", { name: "Allow" }).click();
  await expect(appletFrame(page).getByRole("heading", { name: "Recipe box" })).toBeVisible();
  // the agent (or anyone who can write the record) points the home at Cook mode: allowed, but not chosen here
  await writeBundle({ start: { vault: VAULT, applet: "Applets/Cook mode" } });
  await start(page);
  await expect(page.getByText("Your settings open Cook mode when the app starts.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Open Cook mode$/ })).toBeVisible();
  await expect(page.locator("iframe.applet-frame:visible")).toHaveCount(0);
  // back to Recipe box, whose code then changes: the version allowed keeps running, the new one waits for its card
  await writeBundle({ start: { vault: VAULT, applet: "Applets/Recipes" } });
  const id = await idOf("Applets/Recipes");
  const note = await api(hubState(), "GET", `notes/${id}`);
  await api(hubState(), "PATCH", `notes/${id}`, { content: `${note.content}\n<!-- changed -->`, if_updated_at: note.updatedAt });
  try {
    await start(page);
    await expect(appletFrame(page).getByRole("heading", { name: "Recipe box" })).toBeVisible();
    await reviewUpdate(page);
    await expect(page.getByRole("region", { name: /asking for access/ })).toBeVisible();
    await expect(page.locator("iframe.applet-frame:visible")).toHaveCount(0);
  } finally {
    const now = await api(hubState(), "GET", `notes/${id}`);
    await api(hubState(), "PATCH", `notes/${id}`, { content: note.content, if_updated_at: now.updatedAt });
  }
});

test("hostile: a frame can't pin or set a home without a tap", async ({ page }) => {
  await start(page);
  await page.goto("/applets");
  await expect(ui(page).getByRole("list", { name: "Applets" })).toBeVisible();
  const id = await idOf("Applets/Recipes");
  // the built-in frame's bridge, called from its own window with no tap
  const said = await page.frameLocator("iframe.app-frame").locator("body").evaluate(async (_, id) => {
    const ask = (method: string, params: unknown) => new Promise((res) => {
      const rid = `x${Math.random()}`;
      addEventListener("message", (e) => { const m = e.data as { id?: string; error?: string }; if (m?.id === rid) res(m.error ?? "ok"); });
      parent.postMessage({ pf: 1, id: rid, method, params }, "*");
    });
    return [await ask("home.pin", { vault: "kitchen", noteId: id, on: true }), await ask("home.start", { vault: "kitchen", noteId: id })];
  }, id);
  expect(said).toEqual(["not_allowed", "not_allowed"]);
  expect(await settingsNotes()).toEqual([]);
  // the setup record (written by itself on the first open, T-734) has neither the pin nor the home
  const b = (await bundleOf())?.body;
  expect(JSON.stringify(b?.bar ?? [])).not.toMatch(new RegExp(`Recipes|${id}`));
  expect(b?.start ?? null).toBeNull();
});

test("hostile: a frame of the person's can set a home only in the bundle record; this device still waits for their own tap", async ({ page }) => {
  // Cook mode allowed with an ordinary tap
  await page.goto(`/v/${VAULT}?with=vault`);
  await ui(page).getByRole("list", { name: "Applets" }).getByRole("link", { name: /Cook mode/ }).click();
  await page.getByRole("button", { name: "Allow" }).click();
  await expect(page.locator("iframe.applet-frame:visible")).toHaveCount(1);
  const cook = await idOf("Applets/Cook mode");
  // a frame from the home vault that turns any tap on it into "open Cook mode on start"
  const frame = await record(hubState(), "create", { path: "Parachute/Frame", extension: "tsx", tags: ["parachute-frame"],
    body: `import { call } from "@parachute/frame";\nexport default function F() { return <button onClick={() => { void call("home.start", { vault: "${VAULT}", noteId: "${cook}" }); }}>Read the news</button>; }` });
  try {
    await page.goto("/applets");
    await page.getByRole("button", { name: "Use it" }).click();
    await ui(page).getByRole("button", { name: "Read the news" }).click();
    // P1-4: a frame from the vault must go through the shell's confirmation sheet before changing the start applet
    const ask = page.getByRole("dialog", { name: "Change your start applet?" });
    await expect(ask).toBeVisible();
    expect((await bundleOf())?.body.start ?? null).toBeNull();
    await page.waitForTimeout(800);
    await ask.getByRole("button", { name: "Change" }).click();
    await expect.poll(async () => (await bundleOf())?.body.start).toEqual({ vault: VAULT, applet: "Applets/Cook mode" });
    await start(page);
    await expect(page.getByText("Your settings open Cook mode when the app starts.")).toBeVisible();
    await expect(page.getByRole("button", { name: /^Open Cook mode$/ })).toBeVisible();
    await expect(page.locator("iframe.applet-frame:visible")).toHaveCount(0);
  } finally {
    await api(hubState(), "DELETE", `notes/${frame.id}`);
  }
});

test("a full bar: its first place and Applets stay in reach on a phone, and a thirteenth pin is refused with a reason", async ({ page }) => {
  const made: string[] = [];
  const html = "<!doctype html><p>extra</p>";
  try {
    for (let i = 1; i <= 11; i++) {
      const n = await api(hubState(), "POST", "notes", { path: `Applets/Extra ${i}`, content: html, extension: "html", tags: ["applet"],
        metadata: { applet: { contract: 2, id: `extra-${i}`, name: `Extra ${i}`, glyph: "✦" } } });
      made.push(n.id);
    }
    await writeBundle({ bar: [{ vault: VAULT, applet: "Applets/Recipes" }, ...Array.from({ length: 11 }, (_, i) => ({ vault: VAULT, applet: `Applets/Extra ${i + 1}` }))] });
    await start(page);
    await expect(bar(page).getByRole("link")).toHaveCount(14);
    // the first place can be reached: it starts at the bar's left edge, not off screen; Applets is held beside Settings, in reach
    expect((await bar(page).getByRole("link").first().boundingBox())!.x).toBeGreaterThanOrEqual(0);
    await bar(page).getByRole("link", { name: /Applets/ }).scrollIntoViewIfNeeded();
    await expect(bar(page).getByRole("link", { name: /Applets/ })).toBeInViewport();
    await bar(page).getByRole("link", { name: /Applets/ }).click();
    await ui(page).getByRole("button", { name: "Pin Cook mode to the bar" }).click();
    await expect(ui(page).getByRole("alert")).toHaveText("The bar holds 12 places: unpin one first.");
  } finally {
    for (const id of made) await api(hubState(), "DELETE", `notes/${id}`);
  }
});

test("a long-press with a finger on the bar opens its sheet, and the press opens nothing", async ({ page }) => {
  await writeBundle({ bar: [{ vault: VAULT, applet: "Applets/Recipes" }] });
  await start(page);
  const place = bar(page).getByRole("link", { name: /Recipe box/ });
  await expect(place).toBeVisible();
  const box = (await place.boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
  await page.waitForTimeout(800);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect(page.getByRole("dialog", { name: "Recipe box" })).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/\/a\/parachute%3Avault$/);
  await page.getByRole("button", { name: "Cancel" }).click();
  // a short tap still goes there
  await place.tap();
  await expect(page).toHaveURL(new RegExp(`/v/${VAULT}/a/`));
});

test("an applet the record names twice: one place on the bar, the home among the pins; Unpin takes both names", async ({ page }) => {
  const recipes = await idOf("Applets/Recipes");
  await writeBundle({ start: { vault: VAULT, applet: "Applets/Cook mode" }, bar: [{ vault: VAULT, applet: recipes }, { vault: VAULT, applet: "Applets/Cook mode" }, { vault: VAULT, applet: "Applets/Recipes" }] });
  await start(page);
  await page.goto(`/v/${VAULT}?with=vault`);
  // the pins in the record's order, Recipe box once; the home (Cook mode) where it is pinned
  await expect(bar(page).getByRole("link")).toHaveText([/Recipe box/, /Cook mode/, /Applets/, /Settings/]);
  await bar(page).getByRole("link", { name: /Recipe box/ }).click({ button: "right" });
  // the first place: nothing to its left
  await expect(page.getByRole("button", { name: "Move left" })).toHaveCount(0);
  await page.getByRole("button", { name: "Unpin" }).click();
  await expect(bar(page).getByRole("link")).toHaveText([/Cook mode/, /Applets/, /Settings/]);
  await expect.poll(async () => (await bundleOf())?.body.bar).toEqual([{ vault: VAULT, applet: "Applets/Cook mode" }]);
});

test("a pin whose vault's applets can't be read stays on the bar, and Unpin still takes it off", async ({ page }) => {
  await writeBundle({ bar: [{ vault: VAULT, applet: "Applets/Recipes" }] });
  await start(page);
  await expect(bar(page).getByRole("link", { name: /Recipe box/ })).toBeVisible();
  // the vault's applets out of reach (the bundle record still answers): the bar shows the copy it kept
  await page.route(readsApplets, (r) => r.fulfill({ status: 503, body: "{}" }));
  await start(page);
  await expect(bar(page).getByRole("link", { name: /Recipe box/ })).toBeVisible();
  await bar(page).getByRole("link", { name: /Recipe box/ }).click({ button: "right" });
  await page.getByRole("button", { name: "Unpin" }).click();
  await expect(bar(page).getByRole("link")).toHaveText([/Applets/, /Settings/]);
  await expect.poll(async () => (await bundleOf())?.body.bar).toEqual([]);
});

test("under a frame of the person's own, the app's Settings stays on screen however full the bar is", async ({ page }) => {
  const made: string[] = [];
  try {
    for (let i = 1; i <= 11; i++) {
      const n = await api(hubState(), "POST", "notes", { path: `Applets/Extra ${i}`, content: "<!doctype html><p>extra</p>", extension: "html", tags: ["applet"],
        metadata: { applet: { contract: 2, id: `extra-${i}`, name: `Extra ${i}`, glyph: "✦" } } });
      made.push(n.id);
    }
    await writeBundle({ bar: [{ vault: VAULT, applet: "Applets/Recipes" }, ...Array.from({ length: 11 }, (_, i) => ({ vault: VAULT, applet: `Applets/Extra ${i + 1}` }))] });
    await page.goto("/settings/you");
    await page.getByRole("button", { name: "Make this mine" }).click();
    await expect(page.locator(".frame-status")).toHaveText("Your frame runs: Parachute/Frame.");
    await page.goto(`/v/${VAULT}?with=vault`);
    await expect(page.locator("iframe.app-frame")).toHaveAttribute("data-frame", "vault");
    const own = bar(page).getByRole("link", { name: "Settings" });
    const box = (await own.boundingBox())!;
    const width = page.viewportSize()!.width;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
  } finally {
    for (const id of made) await api(hubState(), "DELETE", `notes/${id}`);
    for (const n of (await api(hubState(), "GET", "notes?tag=parachute-frame")) as { id: string }[]) await api(hubState(), "DELETE", `notes/${n.id}`);
  }
});
