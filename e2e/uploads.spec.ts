// A picked file carried onto a record in parts (T-476, docs/design/UPLOADS.md; was Library's Add a book, T-582): the
// applet picks a handle in the shell's own picker (app.pick({ bytes: false }): it never holds the bytes) and hands it
// to vault.upload. Against the real hub of e2e/hub.ts, with a small applet (e2e/fixtures/upload-probe.tsx):
//   1. a small file: one piece, attached to the record, its hash the file's
//   2. 210 MB of made-up bytes: 8 MiB parts, through a reload (picked again, it goes on from the parts already there)
//      and a dropped network; the parts, joined, hash the same as the file
import { createHash, randomBytes } from "node:crypto";
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "./test";
import { api, hubState, VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });

const PART = 8 * 1024 * 1024;
const PROBE = readFileSync(new URL("./fixtures/upload-probe.tsx", import.meta.url), "utf8");
const frame = (page: Page) => page.frameLocator("iframe.applet-frame:visible");
type Upload = { name: string; type: string; size: number; parts: { path: string; size: number; sha256: string }[] };
type Rec = { id: string; path: string; metadata?: Record<string, unknown> };

async function uploads(): Promise<Rec[]> {
  const rows = (await api(hubState(), "GET", "notes?path_prefix=Uploads%2F&include_metadata=true&limit=50")) as Rec[];
  return rows.filter((r) => r.path.startsWith("Uploads/"));
}
const manifest = async () => (await uploads())[0]?.metadata?.upload as Upload | undefined;

async function openProbe(page: Page, made: string[]) {
  const applet = await api(hubState(), "POST", "notes", { path: "Applets/Uploads", content: PROBE, extension: "tsx", tags: ["applet"],
    metadata: { applet: { contract: 2, id: "uploads", name: "Uploads", glyph: "⇪", access: [{ vault: "here", allow: [{ path: "Uploads/", verbs: ["read", "create", "update"] }] }] },
      needs: 13, app: ["attach"] } });
  made.push(applet.id);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/v/${VAULT}/a/${applet.id}`);
  const card = page.getByRole("region", { name: /asking for access/ });
  await expect(card).toContainText("Uploads/");
  await expect(card).toContainText(/photos and files you pick|pick a photo or a file/i);
  await page.getByRole("button", { name: "Allow" }).click();
  await expect(frame(page).getByRole("heading", { name: "Uploads" })).toBeVisible({ timeout: 30_000 });
}
async function reopen(page: Page) {
  await page.reload();
  await page.getByRole("button", { name: "Open Uploads" }).click();
  await expect(frame(page).getByRole("heading", { name: "Uploads" })).toBeVisible({ timeout: 30_000 });
}
async function choose(page: Page, file: string) {
  await expect(page.getByRole("dialog", { name: /Uploads asks for a file/ })).toBeVisible();
  await page.locator("input[data-shell-pick]").setInputFiles(file);
}
async function cleanup(made: string[]) {
  for (const r of await uploads().catch(() => [])) made.push(r.id);
  for (const id of [...new Set(made)].reverse()) await api(hubState(), "DELETE", `notes/${id}`).catch(() => {});
}

test("a small picked file goes up in one piece, attached to its record", async ({ page }) => {
  test.setTimeout(120_000);
  const made: string[] = [];
  const dir = mkdtempSync(join(tmpdir(), "uploads-small-"));
  try {
    const file = join(dir, "Field notes.pdf");
    const bytes = randomBytes(300_000);
    writeFileSync(file, bytes);
    await openProbe(page, made);
    await frame(page).getByRole("button", { name: "Add a file" }).click();
    await choose(page, file);
    await expect(frame(page).getByRole("region", { name: "Being added" })).toContainText("Field notes.pdf: Uploaded", { timeout: 30_000 });
    const [rec] = await uploads();
    const up = rec.metadata!.upload as Upload;
    expect(up).toMatchObject({ name: "Field notes.pdf", type: "application/pdf", size: 300_000 });
    expect(up.parts).toHaveLength(1);
    expect(up.parts[0].sha256).toBe(createHash("sha256").update(bytes).digest("hex"));
    const attached = (await api(hubState(), "GET", `notes/${rec.id}/attachments`)) as { path: string }[];
    expect(attached.map((a) => a.path)).toEqual([up.parts[0].path]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    await cleanup(made);
  }
});

test("a 210 MB file goes up in parts through a reload and a dropped network, and comes back whole", async ({ page, context }) => {
  test.setTimeout(420_000);
  const h = hubState();
  const made: string[] = [];
  const dir = mkdtempSync(join(tmpdir(), "uploads-big-"));
  try {
    // made-up bytes: 210 MB, so 26 parts of 8 MiB (the last one short)
    const big = join(dir, "Big Atlas.pdf");
    const whole = createHash("sha256");
    const fd = openSync(big, "w");
    for (let left = 210_000_000; left > 0; left -= PART) { const b = randomBytes(Math.min(PART, left)); whole.update(b); writeSync(fd, b); }
    closeSync(fd);
    const sha = whole.digest("hex");
    const count = Math.ceil(210_000_000 / PART);

    // a phone's upload speed (about 16 MB/s), so the reload and the drop land midway on any machine
    const slow = async () => (await context.newCDPSession(page)).send("Network.emulateNetworkConditions", { offline: false, latency: 20, downloadThroughput: -1, uploadThroughput: 16 * 1024 * 1024 });
    await openProbe(page, made);
    await slow();
    const f = frame(page);
    await f.getByRole("button", { name: "Add a file" }).click();
    await choose(page, big);
    await expect(f.getByRole("region", { name: "Being added" }).getByRole("progressbar")).toBeVisible();

    // three parts in, the app goes away (a reload): the record keeps what landed
    await expect.poll(async () => (await manifest())?.parts.length ?? 0, { timeout: 120_000 }).toBeGreaterThanOrEqual(3);
    await reopen(page);
    const landed = (await manifest())!.parts.map((p) => p.path);
    const before = landed.length;
    expect(before).toBeLessThan(count);
    await expect(f.getByRole("region", { name: "Being added" })).toContainText("Big Atlas.pdf: Not finished");

    // picked again, it goes on from there: only the parts it lacks go up
    await slow();
    let sent = 0;
    page.on("request", (r) => { if (r.method() === "POST" && r.url().includes("/api/storage/upload")) sent++; });
    await f.getByRole("button", { name: "Pick it again" }).click();
    await choose(page, big);
    // and the network drops for a moment midway: it waits and goes on
    await expect.poll(async () => (await manifest())!.parts.length, { timeout: 120_000 }).toBeGreaterThanOrEqual(before + 2);
    await context.setOffline(true);
    const midway = (await manifest())!.parts.length;
    expect(midway).toBeLessThan(count);
    await page.waitForTimeout(4000);
    expect((await manifest())!.parts.length).toBeLessThanOrEqual(midway + 1); // nothing goes while it is offline
    await context.setOffline(false);
    await expect(f.getByRole("region", { name: "Being added" })).toContainText("Big Atlas.pdf: Uploaded", { timeout: 240_000 });

    const up = (await manifest())!;
    expect(up).toMatchObject({ name: "Big Atlas.pdf", type: "application/pdf", size: 210_000_000 });
    expect(up.parts).toHaveLength(count);
    // the pieces there before the reload are the same stored files, not sent again; only a piece the drop cut off goes twice
    expect(up.parts.slice(0, before).map((p) => p.path)).toEqual(landed);
    expect(sent).toBeLessThanOrEqual(count - before + 1);
    expect(up.parts.reduce((n, p) => n + p.size, 0)).toBe(210_000_000);

    // the parts, read back and joined in order, are the file
    const joined = createHash("sha256");
    for (const p of up.parts) {
      const r = await fetch(`${h.origin}/vault/${VAULT}/api/storage/${p.path}`, { headers: { authorization: `Bearer ${h.token}` } });
      expect(r.status).toBe(200);
      const b = Buffer.from(await r.arrayBuffer());
      expect(createHash("sha256").update(b).digest("hex")).toBe(p.sha256);
      joined.update(b);
    }
    expect(joined.digest("hex")).toBe(sha);
  } finally {
    await context.setOffline(false);
    rmSync(dir, { recursive: true, force: true });
    await cleanup(made);
  }
});
