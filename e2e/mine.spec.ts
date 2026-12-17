// Parachute's own starting layout and Make it mine (T-476, Aaron 11-30; docs/SIMPLE.md, docs/design/PARACHUTE-SOURCE.md),
// against the real hub. A person with no bundle chosen opens on Vault, with only Applets and Settings beside it. Applets
// lists Parachute's own under From Parachute, each with Pin and Make it mine. A pin writes their bundle record. Make it
// mine writes a copy of Vault with `copied_from` into the home, which runs with no card and takes Vault's place on the
// bar; its first change shows the card; Go back puts Parachute's Vault on the bar again and keeps the copy.
import { expect, test } from "./test";
import { api, appletsNeedAdmin, hubState, noMainVault, VAULT } from "./hub";
import { approveUntilBack, signIn, ui } from "./helpers";

/** A screenshot for the walkthrough and film, only when WALKTHROUGH_DIR is set (as e2e/start.spec.ts does). */
const shot = async (page: import("./test").Page, name: string) => { if (!process.env.WALKTHROUGH_DIR) return; await page.waitForTimeout(600); await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/${name}.png` }); };

type Row = { id: string; path: string; content?: string; tags?: string[]; metadata?: Record<string, unknown> };

test("a new person's bar is Vault, Applets and Settings; Make it mine copies Vault into the home, runs it with no card, and the first change asks", async ({ page }) => {
  test.setTimeout(90_000);
  const hub = hubState();
  // a person with no bundle chosen and no record of their own (the start of the starting layout)
  const keep: Row[] = [];
  for (const tag of ["parachute-settings", "parachute-setup", "parachute-bundle", "parachute-app"]) for (const n of await api(hub, "GET", `notes?tag=${tag}&include_metadata=true&include_content=true`) as Row[]) { keep.push(n); await api(hub, "DELETE", `notes/${n.id}`); }
  const before = new Set((await api(hub, "GET", "notes?path_prefix=Parachute%2FApplets%2F&limit=500") as Row[]).map((n) => n.id));
  // nor a main vault the hub names: a spec before this one signed in to another vault, which tells a hub that keeps one
  // (core after 0.9.0-pre.2) that it is the main (e2e/parachutes.spec.ts tidy does the same)
  await noMainVault();
  try {
    await signIn(page);
    const bar = page.getByRole("navigation", { name: "Bar" });
    const vault = page.frameLocator('iframe.applet-frame[title="Vault"]');
    await expect(page).toHaveURL(/\/a\/parachute%3Avault$/);
    await expect(vault.getByRole("button", { name: "New note" })).toBeVisible();
    // Vault, then the app's own two places: nothing else is placed for a new person
    await expect(bar.getByRole("link")).toHaveText([/Vault/, /Applets/, /Settings/]);
    await shot(page, "01-vault-first");

    // Applets: Parachute's own under From Parachute, with Pin and Make it mine
    await bar.getByRole("link", { name: "Applets" }).click();
    await expect(page).toHaveURL(/\/applets$/);
    const list = ui(page).getByRole("list", { name: "From Parachute" });
    await expect(list.getByRole("link", { name: /Capture/ }).first()).toBeVisible();
    await expect(list.getByRole("link", { name: /Connect/ })).toHaveCount(0);
    await shot(page, "02-applets");
    // a pin writes the person's own record of the starting layout
    await list.getByRole("button", { name: /Pin Capture/ }).click();
    await expect(bar.getByRole("link")).toHaveText([/Vault/, /Capture/, /Applets/, /Settings/]);
    await shot(page, "03-capture-pinned");
    // (under whichever name this core accepts: Parachute/Setups on newer or untyped cores, Parachute/Bundles or Apps on cores without parachute/setup yet)
    const records = async () => [...await api(hub, "GET", "notes?tag=parachute-setup&include_metadata=true") as Row[], ...await api(hub, "GET", "notes?tag=parachute-bundle&include_metadata=true") as Row[], ...await api(hub, "GET", "notes?tag=parachute-app&include_metadata=true") as Row[]];
    await expect.poll(async () => (await records()).map((n) => n.path)).toContainEqual(expect.stringMatching(/^Parachute\/(Setups|Bundles|Apps)\/start$/));

    // Make it mine, from the list: the shell's sheet (one tap on pre-#317 cores; temporary admin step-up on core #317+)
    await list.getByRole("link", { name: "Make Vault mine" }).click();
    const sheet = page.getByRole("dialog", { name: "Make Vault yours" });
    await expect(sheet).toContainText("Yours stops following Parachute's updates");
    await shot(page, "04-make-it-mine");
    const appOrigin = new URL(page.url()).origin;
    const confirm = sheet.getByRole("button", { name: "Confirm permission" });
    await sheet.getByRole("button", { name: "Make it mine" }).click();
    // a hub where an applet takes admin (core #317): the sheet asks for it, the hub's page gives it, and back on the
    // sheet one more tap finishes; elsewhere the one tap did it
    if (await appletsNeedAdmin()) {
      await expect(sheet).toContainText("temporary admin permission");
      await shot(page, "04b-needs-admin");
      await confirm.click();
      // the hub's consent where it asks (one it gave before goes straight back), admin ticked (core #166 draws
      // admin unticked for every app), and back on the sheet
      await page.waitForURL((u) => u.origin !== appOrigin || u.pathname === "/oauth/callback");
      await approveUntilBack(page, new URL(hub.origin).origin, appOrigin, undefined, "/", async (p) => {
        const box = p.locator(`input[name="granted_scope"][value="vault:${VAULT}:admin"]`);
        if (await box.count() && !(await box.isChecked())) await box.check();
      });
      await expect(sheet).toBeVisible({ timeout: 20_000 });
      await expect(sheet).toContainText("Temporary permission is ready");
      await shot(page, "04c-permission-ready");
      await sheet.getByRole("button", { name: "Make it mine" }).click();
    }
    await expect(page).not.toHaveURL(/parachute%3Avault/);
    // it says it worked, in a line at the top (T-476 walk: the screen looked the same after the tap)
    await expect(page.frameLocator('iframe.applet-frame[title="Vault"]').getByRole("button", { name: "New note" })).toBeVisible();
    await shot(page, "b1-make-it-mine");
    const made = page.getByRole("status").filter({ hasText: "Vault is yours now" });
    await expect(made).toBeVisible();
    await expect(made).toHaveText(/Vault is yours now. Go back from its menu./);
    await made.getByRole("button", { name: "Hide this line" }).click();
    await expect(made).toHaveCount(0);
    // the copy runs, with no card
    await expect(vault.getByRole("button", { name: "New note" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Allow" })).toHaveCount(0);
    await page.getByRole("button", { name: "Menu" }).click();
    await expect(page.getByRole("dialog", { name: "Vault menu" })).toContainText("Yours, copied from Parachute's");
    await shot(page, "05-yours-no-card");
    await page.keyboard.press("Escape");
    const copy = (await api(hub, "GET", "notes?path_prefix=Parachute%2FApplets%2F&include_metadata=true&limit=500") as Row[]).find((n) => !before.has(n.id) && (n.metadata?.copied_from as { applet?: string } | undefined)?.applet === "vault")!;
    expect(copy.path).toMatch(/^Parachute\/Applets\/Vault/);
    expect(copy.metadata!.copied_from).toMatchObject({ publisher: "https://parachute.computer/applets/", applet: "vault" });
    expect(page.url()).toContain(encodeURIComponent(copy.id));
    const copyAt = new URL(page.url()).pathname;
    // it took Vault's place on the bar, and is the home now
    await expect(bar.getByRole("link")).toHaveText([/Vault/, /Capture/, /Applets/, /Settings/]);
    await expect(bar.getByRole("link", { name: "Vault" })).toHaveAttribute("href", new RegExp(encodeURIComponent(copy.id)));
    const rec = (await records()).find((n) => /^Parachute\/(Setups|Bundles|Apps)\/start$/.test(n.path))!;
    const body = (rec.metadata!.setup ?? rec.metadata!.bundle ?? rec.metadata!.app) as { bar: unknown[]; start: unknown };
    expect(body.bar[0]).toMatchObject({ applet: copy.path });
    expect(body.start).toMatchObject({ applet: copy.path });

    // Go back, from its menu: Parachute's Vault on the bar again; the copy stays, in Applets
    await page.getByRole("button", { name: "Menu" }).click();
    await page.getByRole("button", { name: "Go back to Parachute's Vault" }).click();
    await shot(page, "06-go-back");
    await page.getByRole("dialog", { name: "Go back to Parachute's Vault" }).getByRole("button", { name: "Go back" }).click();
    await expect(page).toHaveURL(/\/a\/parachute%3Avault$/);
    await expect(bar.getByRole("link", { name: "Vault" })).toHaveAttribute("href", "/");
    expect(await api(hub, "GET", `notes/${copy.id}`)).toBeTruthy();

    // its first change (an AI's, say): no longer Parachute's code, so its card asks
    const full = await api(hub, "GET", `notes/${copy.id}?include_content=true`) as Row;
    await api(hub, "PATCH", `notes/${copy.id}`, { content: `${full.content}\n// my change\n`, force: true });
    await page.goto(copyAt);
    await expect(page.getByRole("button", { name: "Allow" })).toBeVisible({ timeout: 15_000 });
    await shot(page, "07-first-change-asks");
  } finally {
    for (const n of await api(hub, "GET", "notes?path_prefix=Parachute%2FApplets%2F&limit=500") as Row[]) if (!before.has(n.id)) await api(hub, "DELETE", `notes/${n.id}`).catch(() => undefined);
    for (const tag of ["parachute-settings", "parachute-setup", "parachute-bundle", "parachute-app"]) for (const n of await api(hub, "GET", `notes?tag=${tag}`) as Row[]) await api(hub, "DELETE", `notes/${n.id}`).catch(() => undefined);
    for (const n of keep) await api(hub, "POST", "notes", { path: n.path, content: n.content ?? "", tags: n.tags, metadata: n.metadata }).catch(() => undefined);
  }
});

test("See what a new person sees: Vault, Applets and Settings with the person's data, and nothing written", async ({ page }) => {
  const hub = hubState();
  const keep: Row[] = [];
  for (const tag of ["parachute-setup", "parachute-bundle", "parachute-app"]) for (const n of await api(hub, "GET", `notes?tag=${tag}&include_metadata=true&include_content=true`) as Row[]) { keep.push(n); await api(hub, "DELETE", `notes/${n.id}`); }
  const rec = await api(hub, "POST", "notes", { path: "Parachute/Bundles/start", tags: ["parachute-bundle"], content: "bundle", metadata: { bundle: { contract: 1, id: "start", name: "Mine", bar: [{ screen: "home" }, { shipped: "capture" }] } } }) as Row;
  try {
    await signIn(page);
    await page.goto("/settings/you");
    const bar = page.getByRole("navigation", { name: "Bar" });
    await expect(bar.getByRole("link")).toHaveText([/Vault/, /Capture/, /Applets/, /Settings/]);
    await page.getByRole("button", { name: "See what a new person sees" }).click();
    await expect(bar.getByRole("link")).toHaveText([/Vault/, /Applets/, /Settings/]);
    await expect(page.getByText("This device shows what a new person sees")).toBeVisible();
    await shot(page, "08-new-person-view");
    await page.getByRole("button", { name: "Back to yours" }).click();
    await expect(bar.getByRole("link")).toHaveText([/Vault/, /Capture/, /Applets/, /Settings/]);
    // nothing was written
    expect((await api(hub, "GET", `notes/${rec.id}?include_metadata=true`) as Row).metadata).toEqual(rec.metadata);
  } finally {
    await api(hub, "DELETE", `notes/${rec.id}`).catch(() => undefined);
    for (const n of keep) await api(hub, "POST", "notes", { path: n.path, content: n.content ?? "", tags: n.tags, metadata: n.metadata }).catch(() => undefined);
  }
});
