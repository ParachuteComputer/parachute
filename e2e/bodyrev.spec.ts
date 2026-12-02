// A transcript that lands while a person edits a note is never written over (T-476, core #210). The hub's trigger
// writes the transcript into the body without moving updatedAt (as core's transcription worker does), so a save checked
// only by if_updated_at went through and the transcript was gone. The editor now sends if_body_rev from the body it read;
// the hub refuses the save, the person's words stay on screen, and the transcript stays in the vault.
// Against a real core: one with #210 (core's next); an older hub has nothing to check it with, and the spec skips.
import { createServer, type Server } from "node:http";
import { expect, test } from "./test";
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

test("a transcript that lands while the note is open isn't written over by Save", async ({ page }) => {
  test.setTimeout(60_000);
  const hub = hubState();
  const stamp = Date.now().toString(36);
  const tag = `voice-${stamp}`;
  const admin = { origin: hub.origin, token: mintToken(`vault:${VAULT}:admin`) };
  const hook = await transcriber(`Heard: buy kale ${stamp}.`);
  const trigger = `bodyrev-${stamp}`;
  let id: string | null = null;
  try {
    const probe = await api(hub, "POST", "records", { path: `Probe ${stamp}`, body: "a\nb" }).catch(() => null) as Rec | null;
    const lines = probe ? await api(hub, "GET", `records/${probe.id}?lines=1-1`).catch(() => null) as Rec | null : null;
    if (probe) await api(hub, "DELETE", `records/${probe.id}`).catch(() => {});
    test.skip(!probe || !lines?.body_rev, "this hub has no body_rev (core #210)");

    await api(admin, "POST", "triggers", { name: trigger, when: { tags: [tag] }, action: { webhook: hook.url } });
    // a voice note, its transcript on the way: the trigger has the call and holds it
    const made = await api(hub, "POST", "notes", { path: `Voice ${stamp}`, content: "_Transcribing…_", tags: [tag] }) as { id: string; updatedAt: string };
    id = made.id;
    await hook.came;

    // the person opens the note while it waits for its words
    await page.goto(`/v/${VAULT}/n/${id}/edit`);
    const box = page.getByLabel("The note's words");
    await expect(box).toHaveValue("_Transcribing…_", { timeout: 20_000 });
    const before = await api(hub, "GET", `records/${id}`) as Rec;

    // the transcript lands: the body moves, updatedAt doesn't (it is the hub's own write, not a person's)
    hook.release();
    await expect.poll(async () => ((await api(hub, "GET", `records/${id}`)) as Rec).body, { timeout: 10_000 }).toContain(`Heard: buy kale ${stamp}.`);
    expect(((await api(hub, "GET", `records/${id}`)) as Rec).updatedAt).toBe(before.updatedAt);

    // the person saves what they typed over the old body: refused, their words still there, the transcript kept
    await box.fill(`Mine ${stamp}`);
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("This note changed since you opened it")).toBeVisible();
    await expect(box).toHaveValue(`Mine ${stamp}`);
    expect(((await api(hub, "GET", `records/${id}`)) as Rec).body).toContain(`Heard: buy kale ${stamp}.`);

    // Keep mine saves their words over the transcript, now knowingly: against the body as it is now
    await page.getByRole("button", { name: "Keep mine" }).click();
    await expect.poll(async () => ((await api(hub, "GET", `records/${id}`)) as Rec).body, { timeout: 10_000 }).toBe(`Mine ${stamp}`);
  } finally {
    await api(admin, "DELETE", `triggers/${encodeURIComponent(trigger)}`).catch(() => {});
    if (id) await api(hub, "DELETE", `notes/${id}`).catch(() => {});
    await hook.close();
  }
});
