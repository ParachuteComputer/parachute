// Pre-beta round 2 (T-700 R2), against the real hub of e2e/hub.ts, as a person would meet each:
//   1. a [[wikilink]] in Vault to a plain note (no types: the engine leaves `types` off its link) opens that note
//   2. a note read online, edited offline in Vault: kept in the outbox, sent by itself when the device is back
//   3. an applet's Attach offline is kept on the device and sent by itself when the device is back (T-684: never the
//      card's out_of_scope, never a second copy), and its read of a
//      folder outside its card says out_of_scope in words (not "Vault rejected the token")
//   4. Capture's list: a row's second line reads without its markdown (**Speaker 1:** reads Speaker 1:)
//   5. a vault whose transcription is turned off says so in Capture, and Off in Settings
import { expect, test, type Page } from "./test";
import { api, hubState, record, VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });

const WALK = process.env.WALKTHROUGH_DIR;
const shot = async (page: Page, name: string) => { if (WALK) await page.screenshot({ path: `${WALK}/${name}.png` }); };
const ui = (page: Page) => page.frameLocator("iframe.applet-frame:visible");
type Row = { id: string; path: string; content?: string };
const under = async (prefix: string) => (await api(hubState(), "GET", `notes?path_prefix=${encodeURIComponent(prefix)}&include_content=true&limit=50`)) as Row[];
const made: string[] = [];
const folders = new Set<string>();
test.afterEach(async ({ context }) => {
  await context.setOffline(false);
  for (const f of folders) for (const n of await under(f).catch(() => [])) made.push(n.id);
  for (const id of made.splice(0).reverse()) await api(hubState(), "DELETE", `notes/${id}`).catch(() => {});
  folders.clear();
});
const openNote = (page: Page, id: string) => page.goto(`/v/${VAULT}/a/parachute%3Avault?vault=${VAULT}&record=${id}`);

test("a [[wikilink]] to a plain note (no types) opens it in Vault, never \"No note named … yet\"", async ({ page }) => {
  test.setTimeout(90_000);
  const stamp = Date.now().toString(36);
  folders.add(`R2links${stamp}/`);
  const plain = await api(hubState(), "POST", "notes", { path: `R2links${stamp}/Plain note ${stamp}`, content: `Plain note ${stamp}\n\nNothing typed here.` }) as Row;
  const from = await api(hubState(), "POST", "notes", { path: `R2links${stamp}/Reading list`, content: `Reading list\n\nSee [[Plain note ${stamp}]] first.` }) as Row;
  await openNote(page, from.id);
  const note = ui(page).getByRole("article", { name: "Reading list" });
  await expect(note).toContainText("first.", { timeout: 20_000 });
  const link = note.locator(".words a", { hasText: `Plain note ${stamp}` });
  await expect(link).toBeVisible();
  await expect(link).not.toHaveClass(/wikilink-unresolved/);
  await shot(page, "01-plain-wikilink");
  await link.click();
  await expect(ui(page).getByRole("article", { name: `Plain note ${stamp}` })).toContainText("Nothing typed here.", { timeout: 15_000 });
  await expect(page.getByText(/No note named/)).toHaveCount(0);
  expect(plain.id).toBeTruthy();
});

test("a note read online and edited offline waits in the outbox, then goes by itself when the device is back", async ({ page, context }) => {
  test.setTimeout(120_000);
  const stamp = Date.now().toString(36);
  folders.add(`R2offline${stamp}/`);
  const n = await api(hubState(), "POST", "notes", { path: `R2offline${stamp}/Packing`, content: "Packing\n\nTent." }) as Row;
  await openNote(page, n.id);
  const note = ui(page).getByRole("article", { name: "Packing" });
  await expect(note).toContainText("Tent.", { timeout: 20_000 });
  // read online once (its words and all): now the line goes
  await context.setOffline(true);
  await note.getByRole("button", { name: "Edit", exact: true }).click();
  const box = ui(page).getByRole("textbox", { name: "The note's words" });
  await box.press("Control+End");
  await box.pressSequentially(" Stove.");
  await expect(ui(page).getByText("Waiting to send")).toBeVisible({ timeout: 15_000 });
  await expect(ui(page).getByText(/changed offline only once/)).toHaveCount(0);
  const line = page.getByRole("button", { name: "1 waiting to send" });
  await expect(line).toBeVisible({ timeout: 15_000 });
  await shot(page, "02-offline-edit-waiting");
  // nothing reached the hub yet
  expect((await under(`R2offline${stamp}/`))[0]!.content).toBe("Packing\n\nTent.");
  await context.setOffline(false);
  await expect.poll(async () => (await under(`R2offline${stamp}/`))[0]!.content, { timeout: 30_000 }).toBe("Packing\n\nTent. Stove.");
  await expect(line).toHaveCount(0, { timeout: 15_000 });
});

const PROBE = `import { useState } from "react";
import { Attachments, Page, vault } from "parachute";
export default function R2Probe() {
  const [out, setOut] = useState("ready");
  const say = (p: Promise<unknown>) => p.then((r) => setOut("ok: " + JSON.stringify(r)), (e) => setOut("error: " + String(e && e.code) + ": " + String(e && e.message || e)));
  const [board, setBoard] = useState("");
  return <Page title="R2 probe">
    <button onClick={() => say(vault.queryRecords({ pathPrefix: FOLDER }).then(async (rs) => { const id = (rs as { id: string }[])[0]!.id; await vault.getRecord(id); setBoard(id); return (rs as { path: string }[]).map((r) => r.path); }))}>Read mine</button>
    <button onClick={() => say(vault.queryRecords({ pathPrefix: "Private/" }))}>Read private</button>
    <button onClick={() => say(vault.attach!(board, { bytes: new TextEncoder().encode("abc"), type: "text/plain", name: "notes.txt" }))}>Attach</button>
    <pre id="out">{out}</pre>
    {board && <Attachments record={board} />}
  </Page>;
}
`;

test("an applet's Attach offline is kept and sent once, never out_of_scope; its read outside its card says out_of_scope in words", async ({ page, context }) => {
  test.setTimeout(120_000);
  const stamp = Date.now().toString(36);
  const folder = `R2probe${stamp}/`;
  folders.add(folder);
  await api(hubState(), "POST", "notes", { path: `${folder}Board`, content: "Board" });
  const applet = await record(hubState(), "create", {
    path: `Applets/R2 probe ${stamp}`, extension: "tsx", tags: ["applet"], body: PROBE.replace(/FOLDER/g, JSON.stringify(folder)),
    fields: { needs: 19, applet: { contract: 2, id: `r2-probe-${stamp}`, name: "R2 probe", access: [{ vault: "here", allow: [{ path: folder, verbs: ["read", "update"] }] }] } },
  });
  made.push(applet.id);
  await page.goto(`/v/${VAULT}/a/${applet.id}`);
  await page.getByRole("button", { name: "Allow" }).click();
  const f = ui(page);
  const out = f.locator("#out");
  await expect(out).toHaveText("ready", { timeout: 30_000 });
  await f.getByRole("button", { name: "Read mine" }).click();
  await expect(out).toContainText(`${folder}Board`);
  // outside its card: the shell's refusal, in words
  await f.getByRole("button", { name: "Read private" }).click();
  await expect(out).toHaveText("error: out_of_scope: That folder is not one this applet may read: its card's access gives it read on its folders");
  // offline: kept on the device, waiting to send (T-684), nothing about the card
  await context.setOffline(true);
  await f.getByRole("button", { name: "Attach" }).click();
  await expect(out).toContainText('"waiting":true', { timeout: 15_000 });
  await expect(out).toContainText('"name":"notes.txt"');
  // the kit's list shows it at once, marked as waiting
  const waitingRow = f.getByRole("button", { name: "notes.txt (Waiting to send)" });
  await expect(waitingRow).toBeVisible({ timeout: 15_000 });
  await shot(page, "03-attach-offline");
  // online again: it goes by itself, once, by its name, and the list's row becomes the sent file
  const board = (await under(folder))[0]!;
  await context.setOffline(false);
  await expect.poll(async () => ((await api(hubState(), "GET", `notes/${board.id}/attachments`)) as unknown[]).length, { timeout: 30_000 }).toBe(1);
  // (by the name the hub lists it by: the one sent, on a hub that keeps it; else its stored name)
  await expect(f.getByLabel("Attachments").getByRole("button", { name: /^View .+\.txt$/ })).toBeVisible({ timeout: 20_000 });
  await expect(waitingRow).toHaveCount(0);
  await shot(page, "04-attach-sent");
  // a hub that keeps the name a file came with (core and cloud since T-700: its upload answers with original_name)
  // keeps the one the app sent; an older one stores none
  const fd = new FormData();
  fd.append("file", new Blob(["x"], { type: "text/plain" }), "probe.txt");
  const h = hubState();
  const up = await (await fetch(`${h.origin}/vault/${VAULT}/api/storage/upload`, { method: "POST", headers: { authorization: `Bearer ${h.token}` }, body: fd })).json() as { original_name?: string };
  if (up.original_name) {
    const listed = await api(h, "GET", `notes/${board.id}/attachments`) as { metadata?: { original_name?: string } }[];
    expect(listed.map((a) => a.metadata?.original_name)).toEqual(["notes.txt"]);
  }
});

test("Capture's list: a row's second line has no markdown marks (a Meeting's **Speaker 1:**)", async ({ page }) => {
  test.setTimeout(60_000);
  const stamp = Date.now().toString(36);
  const n = await api(hubState(), "POST", "notes", { path: `Inbox/Standup ${stamp}`, content: `Standup ${stamp}\n**Speaker 1:** we _ship_ on Friday` }) as Row;
  made.push(n.id);
  await page.goto(`/v/${VAULT}/a/parachute%3Acapture`);
  const list = ui(page).getByRole("region", { name: "Captured" });
  await expect(list).toContainText("Speaker 1: we ship on Friday", { timeout: 30_000 });
  await expect(list).not.toContainText("**Speaker");
  await shot(page, "04-capture-second-line");
});

test("a vault whose transcription is turned off (state: off) says so in Capture, and Off in Settings", async ({ page }) => {
  test.setTimeout(60_000);
  const h = hubState();
  const info = await fetch(`${h.origin}/vault/${VAULT}/api/vault`, { headers: { authorization: `Bearer ${h.token}` } });
  test.skip(!info.ok, "a hub before GET /api/vault (core 0.8) says nothing of transcription");
  // these hubs have no engine (state: unavailable); the answer says off, as a hub with TRANSCRIPTION_ENGINE=off does
  await page.route(new RegExp(`/vault/${VAULT}/api/vault(\\?|$)`), async (route) => {
    const res = await route.fetch();
    const body = await res.json() as Record<string, unknown>;
    await route.fulfill({ response: res, json: { ...body, transcription: { enabled: false, state: "off" } } });
  });
  // Capture, before recording: off said as off
  await page.goto(`/v/${VAULT}/a/parachute%3Acapture`);
  await expect(ui(page).getByText("Transcription is off on this Parachute. Recordings are still saved.", { exact: true })).toBeVisible({ timeout: 30_000 });
  await shot(page, "05-capture-transcription-off");
  // and in Settings, on the vault's row: read where the app reads the vault's shape at start (a hub that says its
  // schema_version; on core 0.8 Settings shows only what this visit has read, and a fresh page has read nothing)
  if (typeof (await info.json() as { schema_version?: unknown }).schema_version !== "number") {
    test.info().annotations.push({ type: "skipped", description: "Settings half: a hub with no schema_version (core 0.8) is read only when a screen asks" });
    return;
  }
  await page.goto("/settings/vaults");
  const row = page.locator("li.vault-row", { hasText: VAULT }).first();
  if (!(await row.locator("details").evaluate((d) => (d as HTMLDetailsElement).open))) await row.locator("summary").click();
  await expect(row.getByText("Transcription: Off")).toBeVisible({ timeout: 30_000 });
  await shot(page, "06-settings-transcription-off");
});
