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
const FOLDER = "G8 unknown type";
const PATH = `${FOLDER}/Garden ping`;
const made: string[] = [];
/** The home hub's vault file: exactly one. */
function vaultDb() {
  const found = execSync(`find ${JSON.stringify(hub().home)} -path '*/data/${VAULT}/vault.db'`).toString().split("\n").filter(Boolean);
  if (found.length !== 1) throw new Error(`expected one ${VAULT}/vault.db under the hub's home, found ${found.length}`);
  const d = new DatabaseSync(found[0]);
  d.exec("PRAGMA busy_timeout = 5000");
  return d;
}

test.describe("a record of a built-in type this app doesn't know (G8)", () => {
  test.beforeEach(async () => { test.skip(!(await onV34(hub())), "Parachute's own types are schema 34's"); });
  test.afterAll(async () => {
    if (!(await onV34(hub()))) return;
    try {
      // the type a newer engine would have had first, so a failed delete below leaves no row of it in the shared vault
      const d = vaultDb();
      let left: { n: number };
      try {
        d.prepare("DELETE FROM record_types WHERE type_name = ?").run(TYPE);
        d.prepare("DELETE FROM types WHERE name = ?").run(TYPE);
        left = d.prepare("SELECT count(*) AS n FROM types WHERE name = ?").get(TYPE) as { n: number };
      } finally {
        d.close();
      }
      expect(left.n).toBe(0);
    } finally {
      // each record goes on its own: one that fails to delete doesn't keep the rest
      for (const id of made.splice(0)) await api(hub(), "DELETE", `records/${id}`).catch((e: unknown) => console.warn(`records/${id} not deleted: ${e}`));
    }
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

    // as a newer engine leaves it: a plain record, given the built-in type in the vault's own tables (core read the
    // change on its next request when this was written)
    const out = await api(hub(), "POST", "records", { records: [{ path: PATH, content: fields.body, metadata: fields }] });
    const id = ((out.records ?? out) as { id: string }[])[0].id;
    made.push(id);
    const d = vaultDb();
    d.prepare("INSERT OR IGNORE INTO types (name, origin, hidden, created_at) VALUES (?, 'builtin', 1, datetime('now'))").run(TYPE);
    d.prepare("INSERT INTO record_types (note_id, type_name) VALUES (?, ?)").run(id, TYPE);
    d.close();
    const read = await fetch(`${hub().origin}/vault/${VAULT}/api/records/${id}`, { headers: { authorization: `Bearer ${hub().token}` } });
    expect((await read.json()).types).toEqual([TYPE]);

    // Vault's notes: the vault opens, and this record isn't among them (Parachute's own, src/vault/notes.ts isHousekeeping)
    await page.goto("/vault");
    const v = vaultUi(page);
    await expect(v.getByText("Welcome", { exact: true })).toBeVisible();
    await expect(v.getByText("Garden ping")).toHaveCount(0);
    await expect(v.getByText(FOLDER)).toHaveCount(0);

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
