// A transcript that lands while a person edits a note is never written over (T-476, core #210). The hub's trigger
// writes the transcript into the body without moving updatedAt (as core's transcription worker does), so a save checked
// only by if_updated_at went through and the transcript was gone. The editor now sends if_body_rev from the body it read;
// the hub refuses the save, the person's words stay on screen, and the transcript stays in the vault.
// Against a real core: one with #210 (core's next); an older hub has nothing to check it with, and the spec skips.
import { createServer, type Server } from "node:http";
import { expect, test } from "./test";
import { appletRecord } from "../applets/record.ts";
import { api, hubState, mintToken, VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });

type Rec = { id: string; body?: string; updatedAt?: string; body_rev?: string };

/** A webhook the hub's trigger calls: it holds the call until `release`, then answers with the transcript. */
async function transcriber(transcript: string) {
  let arrived!: () => void, release!: () => void;
  const came = new Promise<void>((r) => { arrived = r; });
  const go = new Promise<void>((r) => { release = r; });
  const server: Server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => { raw += c; });
    req.on("end", async () => {
      const was = (JSON.parse(raw || "{}") as { note?: { content?: string } }).note?.content ?? "";
      arrived();
      await go;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ content: `${transcript}\n\n${was}` }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  return { url: `http://127.0.0.1:${port}/hook`, came, release, close: () => new Promise<void>((r) => server.close(() => r())) };
}

/** A voice note whose transcript is on its way: the hub's trigger has the call and holds it until `land`. */
async function voiceNote(stamp: string, path = `Voice ${stamp}`, tags: string[] = []) {
  const hub = hubState();
  const tag = `voice-${stamp}`;
  const admin = { origin: hub.origin, token: mintToken(`vault:${VAULT}:admin`) };
  const heard = `Heard: buy kale ${stamp}.`;
  const hook = await transcriber(heard);
  const trigger = `bodyrev-${stamp}`;
  let id: string | null = null;
  const done = async () => {
    await api(admin, "DELETE", `triggers/${encodeURIComponent(trigger)}`).catch(() => {});
    if (id) await api(hub, "DELETE", `notes/${id}`).catch(() => {});
    await hook.close();
  };
  const probe = await api(hub, "POST", "records", { path: `Probe ${stamp}`, body: "a\nb" }).catch(() => null) as Rec | null;
  const lines = probe ? await api(hub, "GET", `records/${probe.id}?lines=1-1`).catch(() => null) as Rec | null : null;
  if (probe) await api(hub, "DELETE", `records/${probe.id}`).catch(() => {});
  if (!lines?.body_rev) { await done(); return null; }
  await api(admin, "POST", "triggers", { name: trigger, when: { tags: [tag] }, action: { webhook: hook.url } });
  const made = await api(hub, "POST", "notes", { path, content: "_Transcribing…_", tags: [tag, ...tags] }) as { id: string };
  id = made.id;
  await hook.came;
  const body = async () => ((await api(hub, "GET", `records/${made.id}`)) as Rec);
  return {
    id: made.id, heard, body, done,
    /** the transcript lands: the body moves, updatedAt doesn't (the hub's own write, not a person's) */
    async land() {
      const before = await body();
      hook.release();
      await expect.poll(async () => (await body()).body, { timeout: 10_000 }).toContain(heard);
      expect((await body()).updatedAt).toBe(before.updatedAt);
    },
  };
}

test("the note editor: Save over a transcript that landed while it was open is refused, the words stay", async ({ page }) => {
  test.setTimeout(60_000);
  const stamp = Date.now().toString(36);
  const v = await voiceNote(stamp);
  test.skip(!v, "this hub has no body_rev (core #210)");
  try {
    // the person opens the note while it waits for its words
    await page.goto(`/v/${VAULT}/n/${v!.id}/edit`);
    const box = page.getByLabel("The note's words");
    await expect(box).toHaveValue("_Transcribing…_", { timeout: 20_000 });
    await v!.land();
    // they save what they typed over the old body: refused, their words still there, the transcript kept
    await box.fill(`Mine ${stamp}`);
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("This note changed since you opened it")).toBeVisible();
    await expect(box).toHaveValue(`Mine ${stamp}`);
    expect((await v!.body()).body).toContain(v!.heard);
    // Keep mine saves their words over the transcript, now knowingly: against the body as it is now
    await page.getByRole("button", { name: "Keep mine" }).click();
    await expect.poll(async () => (await v!.body()).body, { timeout: 10_000 }).toBe(`Mine ${stamp}`);
  } finally { await v!.done(); }
});

test("Vault's own editor: words typed over a transcript that landed meanwhile aren't saved over it", async ({ page }) => {
  test.setTimeout(60_000);
  const stamp = Date.now().toString(36);
  const v = await voiceNote(stamp);
  test.skip(!v, "this hub has no body_rev (core #210)");
  const ui = page.frameLocator("iframe.applet-frame:visible");
  try {
    await page.goto("/vault");
    const pick = ui.getByRole("region", { name: "Yours" }).getByRole("button", { name: new RegExp(`^${VAULT}\\b`) });
    await expect(ui.getByRole("heading", { level: 1 })).toBeVisible();
    if (await pick.isVisible()) await pick.click();
    await ui.getByRole("searchbox", { name: `Search ${VAULT}` }).fill(`Voice ${stamp}`);
    await ui.getByRole("region", { name: "Found" }).getByRole("button", { name: new RegExp(`Voice ${stamp}`) }).click();
    const note = ui.getByRole("article", { name: `Voice ${stamp}` });
    await note.getByRole("button", { name: "Edit words" }).click();
    const words = note.getByRole("textbox", { name: "The note's words" });
    await expect(words).toHaveValue("_Transcribing…_");
    await v!.land();
    await words.press("Control+End");
    await words.pressSequentially(" Mine.");
    await expect(note.getByText("It changed somewhere else while you wrote. Your words are still here.")).toBeVisible({ timeout: 10_000 });
    await expect(words).toHaveValue("_Transcribing…_ Mine.");
    expect((await v!.body()).body).toContain(v!.heard);
  } finally { await v!.done(); }
});

test("an applet's save (Starter, through the vault module) over a transcript that landed meanwhile is refused", async ({ page }) => {
  test.setTimeout(60_000);
  const stamp = Date.now().toString(36);
  const v = await voiceNote(stamp, `Notes/Voice ${stamp}`, ["note"]);
  test.skip(!v, "this hub has no body_rev (core #210)");
  const r = appletRecord("starter");
  const applet = await api(hubState(), "POST", "notes", { path: r.path, extension: r.extension, tags: r.tags, content: r.body, metadata: r.fields }) as { id: string };
  try {
    await page.goto(`/v/${VAULT}/a/${applet.id}`);
    await page.getByRole("button", { name: "Allow" }).click();
    const f = page.frameLocator("iframe.applet-frame:visible");
    await f.getByRole("button", { name: new RegExp(`Voice ${stamp}`) }).click();
    await f.getByRole("button", { name: "Edit" }).click();
    const box = f.getByRole("textbox", { name: "Note" });
    await expect(box).toHaveValue("_Transcribing…_");
    await v!.land();
    await box.fill(`Mine ${stamp}`);
    await f.getByRole("button", { name: "Save" }).click();
    await expect(f.getByText(`Someone else changed Voice ${stamp}.`, { exact: false })).toBeVisible({ timeout: 10_000 });
    expect((await v!.body()).body).toContain(v!.heard);
  } finally {
    await api(hubState(), "DELETE", `notes/${applet.id}`).catch(() => {});
    await v!.done();
  }
});
