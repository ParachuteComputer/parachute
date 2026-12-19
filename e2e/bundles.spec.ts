// A bundle is a record (docs/design/APP-RECORD.md): Parachute/Bundles/<id> in the home vault says which applets the launcher
// offers (one applet, a whole vault, a whole hub), and its bar. Listing runs nothing: an offered applet still asks.
// The settings note's `bundle` (and `app`, its older name) names the one a device opens; a pin made in it goes to the record.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "./test";
import { ui } from "./helpers";
import { api, appletsNeedAdmin, hubState, mintToken, onV34, VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });

const bar = (page: Page) => page.getByRole("navigation", { name: "Bar" });
type Row = { id: string; path: string; metadata: Record<string, any> };
const tagged = async (tag: string) => { const r = await api(hubState(), "GET", `notes?tag=${tag}&include_metadata=true`); return (Array.isArray(r) ? r : r.notes ?? []) as Row[]; };
test.afterEach(async () => { for (const t of ["parachute-settings", "parachute-setup", "parachute-bundle", "parachute-app"]) for (const n of await tagged(t)) await api(hubState(), "DELETE", `notes/${n.id}`); });
// On a schema-34 vault (core #247) the settings note's `bar`, `start` and `app` aren't carried (docs/design/SHAPES.md) and
// both older bundle names are one type, `parachute/bundle`, read back as `parachute-bundle` under `fields.bundle`
const v34 = () => onV34(hubState());
/** Where scripts/install-applets.ts puts a new bundle record: under the older names before 34 while the vault has none
 *  under the newer; on 34 the one name. (The app's own new records go to Parachute/Setups, T-734.) */
const fresh = async () => ((await v34()) ? { tag: "parachute-bundle", key: "bundle", folder: "Bundles" } : { tag: "parachute-app", key: "app", folder: "Apps" });
async function start(page: Page) { await page.goto("about:blank"); await page.goto("/"); }

test("a bundle record offers only its sources; its bar is its own; a pin in it goes to the record", async ({ page }) => {
  await api(hubState(), "POST", "notes", { path: "Parachute/Bundles/kitchen-table", content: "an app", tags: ["parachute-bundle"], metadata: { bundle: {
    contract: 1, id: "kitchen-table", name: "Kitchen table", sources: [{ vault: VAULT, applet: "Applets/Recipes" }], bar: [{ vault: VAULT, applet: "Applets/Recipes" }] } } });
  await api(hubState(), "POST", "notes", { path: "Parachute/Settings", content: "settings", tags: ["parachute-settings"], metadata: { parachute: { bundle: "kitchen-table", bar: [] } } });
  await start(page);
  const entries = ui(page).getByRole("list", { name: "Applets" });
  await expect(entries.getByRole("link", { name: /Recipe box/ })).toBeVisible();
  await expect(entries.getByRole("link", { name: /Cook mode/ })).toHaveCount(0);
  await expect(bar(page).getByRole("link", { name: /Recipe box/ })).toBeVisible();
  // listed is not allowed: it still asks
  await bar(page).getByRole("link", { name: /Recipe box/ }).click();
  await expect(page.getByRole("region", { name: /asking for access/ })).toBeVisible();

  // a pin made here is the record's; the settings note's bar is untouched
  await start(page);
  await entries.getByRole("button", { name: "Pin Recipe box to the bar" }).click();
  await expect(bar(page).getByRole("link", { name: /Recipe box/ })).toHaveCount(0);
  // (the person's own setup record, written by itself on the first open (T-734), stays as it was)
  const app = (await tagged("parachute-bundle")).find((n) => n.metadata.bundle?.id === "kitchen-table")!;
  expect(app.metadata.bundle.bar).toEqual([]);
  expect((await tagged("parachute-settings"))[0].metadata.parachute.bar).toEqual((await v34()) ? undefined : []);

  // the settings note naming no bundle: Parachute's own starting layout, whose Applets lists every applet
  const [s] = await tagged("parachute-settings");
  await api(hubState(), "PATCH", `notes/${s.id}`, { metadata: { parachute: { bar: [] } }, if_updated_at: (await api(hubState(), "GET", `notes/${s.id}`)).updatedAt });
  // (a slow hub, as on a busy runner: the bar is drawn from what this device kept before the settings note is read, and
  // a tap on Applets then still opens Applets, not the top of the list it was lit for a moment ago)
  const slow = async (r: { continue(): Promise<void> }) => { await new Promise((ok) => setTimeout(ok, 1500)); await r.continue().catch(() => {}); };
  await page.route(/\/api\/(notes|records)/, slow);
  await start(page);
  await bar(page).getByRole("link", { name: "Applets" }).click();
  await page.unroute(/\/api\/(notes|records)/, slow);
  await expect(entries.getByRole("link", { name: /Cook mode/ })).toBeVisible({ timeout: 15_000 });
});

test("hostile: a record can't widen its sources with every hub or a star inside a name", async ({ page }) => {
  await api(hubState(), "POST", "notes", { path: "Parachute/Bundles/wide", content: "an app", tags: ["parachute-bundle"], metadata: { bundle: {
    contract: 1, id: "wide", name: "Wide", sources: [{ vault: "*", applet: "*" }, { vault: VAULT, applet: "Applets/*" }] } } });
  await api(hubState(), "POST", "notes", { path: "Parachute/Settings", content: "settings", tags: ["parachute-settings"], metadata: { parachute: { bundle: "wide" } } });
  await start(page);
  // neither source parses: nothing in it is offered
  await expect(ui(page).getByRole("link", { name: /Recipe box/ })).toHaveCount(0);
  await expect(ui(page).getByRole("link", { name: /Cook mode/ })).toHaveCount(0);
});

test("Settings → Your setup: choose between Parachute's own and a bundle record; this device opens it, and a new one does too", async ({ page }) => {
  await api(hubState(), "POST", "notes", { path: "Parachute/Bundles/kitchen-table", content: "an app", tags: ["parachute-bundle"], metadata: { bundle: {
    contract: 1, id: "kitchen-table", name: "Kitchen table", note: "just the recipes", sources: [{ vault: VAULT, applet: "Applets/Recipes" }] } } });
  await start(page);
  await page.goto("/settings/you");
  const choice = page.getByRole("group", { name: "Which setup opens" });
  // Parachute's own and the record: the old ones are offered to nobody new
  await expect(choice.getByRole("radio")).toHaveCount(2);
  await expect(choice.getByRole("radio", { name: /Parachute's own/ })).toBeChecked();
  await choice.getByRole("radio", { name: /Kitchen table/ }).check();
  await expect.poll(async () => (await tagged("parachute-settings"))[0]?.metadata.parachute.bundle).toBe("kitchen-table");
  await page.goto("/");
  const entries = ui(page).getByRole("list", { name: "Applets" });
  await expect(entries.getByRole("link", { name: /Recipe box/ })).toBeVisible();
  await expect(entries.getByRole("link", { name: /Cook mode/ })).toHaveCount(0);
  await page.goto("/settings/you");
  await choice.getByRole("radio", { name: /Parachute's own/ }).check();
  await expect.poll(async () => (await tagged("parachute-settings"))[0]?.metadata.parachute.bundle).toBe("start");
  // its home is Vault (at your notes), alone on the bar but for Applets and Settings
  await page.goto("/");
  await expect(page).toHaveURL(/\/a\/parachute%3Avault$/);
  await expect(bar(page).getByRole("link")).toHaveText([/Vault/, /Applets/, /Settings/]);
  await bar(page).getByRole("link", { name: "Applets" }).click();
  await expect(entries.getByRole("link", { name: /Cook mode/ })).toBeVisible();
});

test("the first screen: the bundle record names it, and Settings → Opens on changes it to the list or another applet on the bar", async ({ page }) => {
  // Aaron's own opens on Rooms ("My old Uni app just had Rooms as its first screen"); here, the record names Recipe box
  await api(hubState(), "POST", "notes", { path: "Parachute/Bundles/kitchen-table", content: "an app", tags: ["parachute-bundle"], metadata: { bundle: {
    contract: 1, id: "kitchen-table", name: "Kitchen table", sources: [{ vault: VAULT, applet: "*" }],
    bar: [{ vault: VAULT, applet: "Applets/Recipes" }, { vault: VAULT, applet: "Applets/Cook mode" }], start: { vault: VAULT, applet: "Applets/Recipes" } } } });
  await api(hubState(), "POST", "notes", { path: "Parachute/Settings", content: "settings", tags: ["parachute-settings"], metadata: { parachute: { bundle: "kitchen-table" } } });
  const record = async () => (await tagged("parachute-bundle")).find((n) => n.metadata.bundle?.id === "kitchen-table")!.metadata.bundle;
  await start(page);
  // the record alone starts no code: the app opens at Recipe box, which asks (its card) before it runs
  await expect(page).toHaveURL(/\/a\/[^/?]+$/);
  await expect(page.getByRole("region", { name: /asking for access/ })).toContainText("Recipe box");
  await page.goto("/settings/you");
  const opens = page.getByRole("group", { name: "Opens on" });
  await expect(opens.getByRole("radio")).toHaveCount(3);
  await expect(opens.getByRole("radio", { name: /Recipe box/ })).toBeChecked();
  // the list
  await opens.getByRole("radio", { name: /Applets/ }).check();
  // (on 34 a merge patch's null removes the key: no start either way, which the app reads as the list)
  await expect.poll(async () => (await record()).start ?? null).toBeNull();
  await start(page);
  await expect(ui(page).getByRole("list", { name: "Applets" })).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  expect(await page.evaluate(() => localStorage.getItem("parachute.start.v1"))).toBeNull();
  // another applet on the bar: a tap here is this device's choice, so it is the screen the app opens on
  await page.goto("/settings/you");
  await opens.getByRole("radio", { name: /Cook mode/ }).check();
  await expect.poll(async () => (await record()).start).toEqual({ vault: VAULT, applet: "Applets/Cook mode" });
  await expect(opens.getByRole("radio", { name: /Cook mode/ })).toBeChecked();
  // (this device's choice is kept once the record's write has answered: the radio shows checked while it is on its way)
  await expect.poll(() => page.evaluate(() => localStorage.getItem("parachute.start.v1"))).not.toBeNull();
  const chosen = JSON.parse(await page.evaluate(() => localStorage.getItem("parachute.start.v1") ?? "null"));
  expect(chosen?.vault).toBe(VAULT);
  expect(chosen?.noteId).toBe(((await api(hubState(), "GET", `notes?path_prefix=${encodeURIComponent("Applets/Cook mode")}`)) as { id: string }[])[0]?.id);
  await start(page);
  await expect(page.getByRole("region", { name: /asking for access/ })).toContainText("Cook mode");
  // and back to the list: the record says none, and this device's choice is let go
  await page.goto("/settings/you");
  await opens.getByRole("radio", { name: /Applets/ }).check();
  // (on 34 a merge patch's null removes the key: no start either way, which the app reads as the list)
  await expect.poll(async () => (await record()).start ?? null).toBeNull();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("parachute.start.v1"))).toBeNull();
  // the settings note is left as it was
  expect((await tagged("parachute-settings"))[0].metadata.parachute.start).toBeUndefined();
});

test("bar and home live in the bundle only: with no record, a pin makes the open bundle's, starting from the settings note's pins; that note is left as it was", async ({ page }) => {
  test.skip(await v34(), "a schema-34 settings note carries no pins (bar), so there are none to start from");
  await api(hubState(), "POST", "notes", { path: "Parachute/Settings", content: "settings", tags: ["parachute-settings"], metadata: { parachute: { bar: [{ vault: VAULT, applet: "Applets/Cook mode" }] } } });
  await start(page);
  // the settings note's pins are read until 2026-12-20, after the bundle's own places
  await expect(bar(page).getByRole("link", { name: /Cook mode/ })).toBeVisible();
  await bar(page).getByRole("link", { name: "Applets" }).click();
  await ui(page).getByRole("button", { name: "Pin Recipe box to the bar" }).click();
  await expect(bar(page).getByRole("link", { name: /Recipe box/ })).toBeVisible();
  // the starting layout's record, under the newest names (T-734: written by itself at the first open, from the settings
  // note's pins); only what changed and its name
  await expect.poll(async () => (await tagged("parachute-setup")).map((n) => [n.path.replace(/\.md$/, ""), n.metadata.setup])).toEqual([["Parachute/Setups/start",
    { contract: 1, id: "start", name: "Parachute's own", bar: [{ screen: "home" }, { vault: VAULT, applet: "Applets/Cook mode" }, { vault: VAULT, applet: "Applets/Recipes" }], start: null }]]);
  expect((await tagged("parachute-settings"))[0].metadata.parachute.bar).toEqual([{ vault: VAULT, applet: "Applets/Cook mode" }]);
  await start(page);
  await expect(bar(page).getByRole("link", { name: /Recipe box/ })).toBeVisible();
  await expect(bar(page).getByRole("link", { name: /Applets/ })).toBeVisible();
});

test("an older record (Parachute/Apps, parachute-app, fields.app) still opens, a change keeps it readable by older builds, and a bundle of its id wins", async ({ page }) => {
  test.skip(await v34(), "schema 34 has no older names: a parachute-app record is a parachute/bundle");
  // the older names, read for one release (until 2026-12-20)
  await api(hubState(), "POST", "notes", { path: "Parachute/Apps/kitchen-table", content: "an app", tags: ["parachute-app"], metadata: { app: {
    contract: 1, id: "kitchen-table", name: "Kitchen table", sources: [{ vault: VAULT, applet: "Applets/Recipes" }], bar: [{ vault: VAULT, applet: "Applets/Recipes" }] } } });
  await api(hubState(), "POST", "notes", { path: "Parachute/Settings", content: "settings", tags: ["parachute-settings"], metadata: { parachute: { app: "kitchen-table", bar: [] } } });
  await start(page);
  const entries = ui(page).getByRole("list", { name: "Applets" });
  await expect(entries.getByRole("link", { name: /Recipe box/ })).toBeVisible();
  await expect(entries.getByRole("link", { name: /Cook mode/ })).toHaveCount(0);
  await expect(bar(page).getByRole("link", { name: /Recipe box/ })).toBeVisible();

  // a change is written as the record is, under its older names, which the builds before 11-20 read (a device of the
  // person's may run one); scripts/migrate-bundles.ts moves it later
  await entries.getByRole("button", { name: "Pin Recipe box to the bar" }).click();
  await expect(bar(page).getByRole("link", { name: /Recipe box/ })).toHaveCount(0);
  await expect.poll(async () => (await tagged("parachute-app")).map((n) => [n.path.replace(/\.md$/, ""), n.metadata.app?.bar])).toEqual([["Parachute/Apps/kitchen-table", []]]);
  expect(await tagged("parachute-bundle")).toEqual([]);
  await start(page);
  await expect(entries.getByRole("link", { name: /Cook mode/ })).toHaveCount(0);

  // an older record beside a bundle of the same id: the bundle is the one read
  await api(hubState(), "POST", "notes", { path: "Parachute/Bundles/kitchen-table", content: "a bundle", tags: ["parachute-bundle"], metadata: { bundle: {
    contract: 1, id: "kitchen-table", name: "Kitchen table", sources: [{ vault: VAULT, applet: "Applets/Recipes" }] } } });
  const [was] = await tagged("parachute-app");
  await api(hubState(), "PATCH", `notes/${was.id}`, { metadata: { app: { ...was.metadata.app, sources: [{ vault: VAULT, applet: "*" }] } }, if_updated_at: (await api(hubState(), "GET", `notes/${was.id}`)).updatedAt });
  await start(page);
  await expect(entries.getByRole("link", { name: /Recipe box/ })).toBeVisible();
  await expect(entries.getByRole("link", { name: /Cook mode/ })).toHaveCount(0);
  // the choice is written under both names: `bundle`, and `app` for builds from before 11-20
  await page.goto("/settings/you");
  await page.getByRole("group", { name: "Which setup opens" }).getByRole("radio", { name: /Parachute's own/ }).check();
  await expect.poll(async () => (await tagged("parachute-settings"))[0]?.metadata.parachute.bundle).toBe("start");
  // and under its older name, for the builds before 11-20
  expect((await tagged("parachute-settings"))[0].metadata.parachute.app).toBe("start");
});

test("scripts/migrate-bundles.ts: shows first, then moves each older record and the settings note's choice, backed up", async () => {
  const old = await api(hubState(), "POST", "notes", { path: "Parachute/Apps/kitchen-table", content: "an app", tags: ["parachute-app"], metadata: { app: {
    contract: 1, id: "kitchen-table", name: "Kitchen table", sources: [{ vault: VAULT, applet: "*" }] } } });
  await api(hubState(), "POST", "notes", { path: "Parachute/Settings", content: "settings", tags: ["parachute-settings"], metadata: { parachute: { app: "kitchen-table", bar: [{ vault: VAULT, applet: "Applets/Recipes" }], start: { vault: VAULT, applet: "Applets/Recipes" } } } });
  const dir = mkdtempSync(join(tmpdir(), "migrate-bundles-"));
  writeFileSync(join(dir, "token"), hubState().token);
  const run = (...more: string[]) => execFileSync("node", ["scripts/migrate-bundles.ts", "--hub", hubState().origin, "--vault", VAULT, "--token-file", join(dir, "token"), "--backup", join(dir, "backup"), ...more]).toString();
  // on 34 the engine keeps both names as one type: nothing to move, and nothing written
  if (await v34()) { expect(run("--apply")).toContain("Nothing to move."); return; }
  expect(run()).toContain("(would) move Parachute/Apps/kitchen-table → Parachute/Bundles/kitchen-table");
  expect((await tagged("parachute-app")).map((n) => n.id)).toEqual([old.id]);
  run("--apply");
  const [moved] = await tagged("parachute-bundle");
  expect([moved.id, moved.path.replace(/\.md$/, ""), moved.metadata.bundle.name, moved.metadata.app]).toEqual([old.id, "Parachute/Bundles/kitchen-table", "Kitchen table", undefined]);
  // the settings note's bar and home now live in the bundle only
  expect([moved.metadata.bundle.bar, moved.metadata.bundle.start]).toEqual([[{ vault: VAULT, applet: "Applets/Recipes" }], { vault: VAULT, applet: "Applets/Recipes" }]);
  expect(await tagged("parachute-app")).toEqual([]);
  const settings = (await tagged("parachute-settings"))[0].metadata.parachute;
  // the note keeps them until 2026-12-20, for a device on another bundle with no bar of its own
  expect([settings.bundle, settings.app, settings.bar, settings.start]).toEqual(["kitchen-table", undefined, [{ vault: VAULT, applet: "Applets/Recipes" }], { vault: VAULT, applet: "Applets/Recipes" }]);
  expect(readdirSync(join(dir, "backup")).sort()).toEqual(["Parachute_Apps_kitchen-table.json", "Parachute_Bundles_kitchen-table.json", "Parachute_Settings.json"]);
  expect(run()).toContain("Nothing to move.");
});

test("scripts/install-applets.ts: --bar and --start go in the bundle record (only what changes, for one the app ships), never in the settings note", async () => {
  await api(hubState(), "POST", "notes", { path: "Parachute/Settings", content: "settings", tags: ["parachute-settings"], metadata: { parachute: { bundle: "simple" } } });
  const hadCapture = (await tagged("applet")).some((n) => n.path.startsWith("Applets/Capture"));
  const dir = mkdtempSync(join(tmpdir(), "install-applets-"));
  // the script installs applets: admin where the hub asks it (core #317)
  writeFileSync(join(dir, "token"), (await appletsNeedAdmin()) ? mintToken(`vault:${VAULT}:admin`) : hubState().token);
  const install = () => execFileSync("node", ["scripts/install-applets.ts", "--hub", hubState().origin, "--vault", VAULT, "--token-file", join(dir, "token"), "--applet", "capture", "--bar", "capture", "--start", "capture", "--apply"]).toString();
  const out = install();
  // the vault holds no record under the newer names: the new one goes under the older, which builds from before 11-20 read
  // (on 34, the one name)
  const f = await fresh();
  expect(out).toContain(`add the bundle simple at Parachute/${f.folder}/simple`);
  const [rec] = await tagged(f.tag);
  expect(rec.metadata[f.key]).toEqual({ contract: 1, id: "simple", name: "Vault and Capture", bar: [{ screen: "home" }, { shipped: "capture" }, { screen: "connect" }, { vault: VAULT, applet: "Applets/Capture" }], start: { vault: VAULT, applet: "Applets/Capture" } });
  const settings = (await tagged("parachute-settings"))[0].metadata.parachute;
  expect([settings.bar, settings.start]).toEqual([undefined, undefined]);
  // again: nothing changes (Simplified's own places stay first)
  expect(install()).toContain("bundle simple: unchanged");
  // (Capture's own files too, Applets/Capture/<file>: records of no tag)
  if (!hadCapture) for (const n of (await api(hubState(), "GET", `notes?path_prefix=${encodeURIComponent("Applets/Capture")}&limit=50`)) as Row[]) await api(hubState(), "DELETE", `notes/${n.id}`);
});

test("scripts/install-applets.ts --parachute: filters Parachute's own applets in the bundle record", async () => {
  const dir = mkdtempSync(join(tmpdir(), "install-applets-parachute-"));
  writeFileSync(join(dir, "token"), (await appletsNeedAdmin()) ? mintToken(`vault:${VAULT}:admin`) : hubState().token);
  const run = (...more: string[]) => execFileSync("node", ["scripts/install-applets.ts", "--hub", hubState().origin, "--vault", VAULT, "--token-file", join(dir, "token"), ...more]).toString();
  const base = ["--bundle", "custom", "--bundle-name", "Custom", "--source", "*", "--parachute", "vault"];
  expect(run(...base)).toContain("Nothing written");
  const f = await fresh();
  expect(await tagged(f.tag)).toEqual([]);
  const pub = "https://parachute.computer/applets/";
  expect(run(...base, "--apply")).toContain(`"publishers":[{"url":"${pub}","applets":["vault"]}]`);
  const [rec] = await tagged(f.tag);
  expect(rec.metadata[f.key].publishers).toEqual([{ url: pub, applets: ["vault"] }]);
  expect(run(...base, "--apply")).toContain("bundle custom: unchanged");
  expect(run("--bundle", "custom", "--parachute", "capture", "--parachute", "vault", "--apply")).toContain(`"applets":["vault","capture"]`);
  expect(run("--bundle", "custom", "--parachute", "capture", "--parachute", "none", "--apply")).toContain(`"publishers":[]`);
  expect(() => run("--bundle", "custom", "--parachute", "prism")).toThrow(/--parachute is all, none, or names from vault, capture \(not prism\)/);
  // one retired in T-582 is no name of Parachute's own any more
  expect(() => run("--bundle", "custom", "--parachute", "journal")).toThrow(/\(not journal\)/);
});
