// Gate G8 (T-668): a record of a built-in type this app doesn't know, `parachute/notification`, in a real vault. Core
// on schema 34 keeps `parachute/` for its own built-ins and refuses a type it doesn't have there, so the record is
// planted as a newer engine that has the type would leave it (its row in `types`, built-in and hidden). What this app
// does then: Vault's notes leave it out, as they leave out every one of Parachute's own records; by its address it opens
// in Vault with its type, words and fields, and nothing on the page throws.
import { execSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { expect, test, type Page } from "./test";
import { api, hubState, mintToken, onV34, VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });
const vaultUi = (page: Page) => page.frameLocator("iframe.applet-frame:visible");
const hub = () => hubState();
const TYPE = "parachute/notification";
const PATH = "Inbox/Garden ping";
const made: string[] = [];
const vaultDb = () => new DatabaseSync(execSync(`find ${JSON.stringify(hub().home)} -path '*/data/${VAULT}/vault.db'`).toString().trim());

test.describe("a record of a built-in type this app doesn't know (G8)", () => {
  test.beforeEach(async () => { test.skip(!(await onV34(hub())), "Parachute's own types are schema 34's"); });
  test.afterAll(async () => {
    if (!(await onV34(hub()))) return;
    for (const id of made.splice(0)) await api(hub(), "DELETE", `records/${id}`).catch(() => {});
    const d = vaultDb();
    d.exec("PRAGMA busy_timeout = 5000");
    d.prepare("DELETE FROM types WHERE name = ? AND NOT EXISTS (SELECT 1 FROM record_types WHERE type_name = ?)").run(TYPE, TYPE);
    d.close();
  });

  test("the engine refuses it today; planted as a newer one leaves it, Vault's notes leave it out and it opens by its address", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    // core keeps the namespace: neither the person nor the vault's admin can write one (Item 1.4 adds it to core first)
    const fields = { title: "Bob in Garden", body: "Bob wrote in Garden.", read_at: null, for: "npub1example" };
    for (const token of [hub().token, mintToken(`vault:${VAULT}:admin`)]) {
      const r = await fetch(`${hub().origin}/vault/${VAULT}/api/records`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ records: [{ path: PATH, content: fields.body, types: [TYPE], metadata: fields }] }) });
      expect(r.status).toBe(422);
      expect((await r.json()).error_type).toBe("reserved_namespace");
    }

    // as a newer engine leaves it: made under a type of the person's, then moved to the built-in one
    const out = await api(hub(), "POST", "records", { records: [{ path: PATH, content: fields.body, types: ["g8ping"], metadata: fields }] });
    const id = ((out.records ?? out) as { id: string }[])[0].id;
    made.push(id);
    const d = vaultDb();
    d.exec("PRAGMA busy_timeout = 5000");
    d.prepare("INSERT OR IGNORE INTO types (name, origin, hidden, created_at) VALUES (?, 'builtin', 1, datetime('now'))").run(TYPE);
    d.prepare("UPDATE record_types SET type_name = ? WHERE note_id = ?").run(TYPE, id);
    d.prepare("DELETE FROM types WHERE name = 'g8ping'").run();
    d.close();
    const read = await fetch(`${hub().origin}/vault/${VAULT}/api/records/${id}`, { headers: { authorization: `Bearer ${hub().token}` } });
    expect((await read.json()).types).toEqual([TYPE]);

    // Vault's notes: the vault opens, and this record isn't among them (Parachute's own, src/vault/notes.ts isHousekeeping)
    await page.goto("/vault");
    const v = vaultUi(page);
    await expect(v.getByText("Welcome")).toBeVisible();
    await expect(v.getByText("Garden ping")).toHaveCount(0);
    await expect(v.getByText("Inbox")).toHaveCount(0);

    // by its address it opens in Vault: Parachute's own, its type, its words, its fields
    await page.goto(`/v/${VAULT}/n/${id}`);
    await expect(page).toHaveURL(/\/a\/parachute%3Avault\?/);
    await expect(v.getByRole("heading", { name: "Garden ping" })).toBeVisible();
    await expect(v.getByText(TYPE, { exact: true })).toBeVisible();
    await expect(v.getByText("Bob wrote in Garden.").first()).toBeVisible();
    await expect(v.getByText("Parachute's own").first()).toBeVisible();
    for (const f of ["title", "body", "read at", "for"]) await expect(v.getByText(f, { exact: true }).first()).toBeVisible();
    expect(errors).toEqual([]);
  });
});
