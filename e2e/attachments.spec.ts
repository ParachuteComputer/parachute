// The attachments API an applet has (T-684 Phase 1 slice 1), against the real hub of e2e/hub.ts, with a small applet
// (e2e/fixtures/attachments-probe.tsx): files attached by their names and served as their types, listed, a picture
// made smaller on the device, a text file read by characters, a record with its attachments, and a detach.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { expect, test, type Page } from "./test";
import { api, hubState, VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });

const PROBE = readFileSync(new URL("./fixtures/attachments-probe.tsx", import.meta.url), "utf8");
const ATTACH_MANY = readFileSync(new URL("./fixtures/attach-many.tsx", import.meta.url), "utf8");
const PHOTO_JOURNAL = readFileSync(new URL("./fixtures/photo-journal.tsx", import.meta.url), "utf8");
const frame = (page: Page) => page.frameLocator("iframe.applet-frame:visible");
const shot = (page: Page, name: string) => (process.env.WALKTHROUGH_DIR ? page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/${name}.png` }) : Promise.resolve());

/** Build a valid solid-color RGBA PNG buffer in pure Node. */
function makePng(width: number, height: number, r: number, g: number, b: number): Uint8Array {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf: Uint8Array) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length, false);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
    return out;
  };
  const ihdr = new Uint8Array(13);
  const idv = new DataView(ihdr.buffer);
  idv.setUint32(0, width, false);
  idv.setUint32(4, height, false);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const raw = new Uint8Array(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const row = y * (1 + width * 4);
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      const px = row + 1 + x * 4;
      raw[px] = r; raw[px + 1] = g; raw[px + 2] = b; raw[px + 3] = 255;
    }
  }
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const c1 = chunk("IHDR", ihdr);
  const c2 = chunk("IDAT", deflateSync(raw));
  const c3 = chunk("IEND", new Uint8Array(0));
  const full = new Uint8Array(sig.length + c1.length + c2.length + c3.length);
  full.set(sig, 0); full.set(c1, sig.length); full.set(c2, sig.length + c1.length); full.set(c3, sig.length + c1.length + c2.length);
  return full;
}

/** Build a valid playable 0.5-second 8kHz 8-bit mono PCM WAV file. */
function makeWav(seconds = 0.5): Uint8Array {
  const sampleRate = 8000;
  const numSamples = Math.floor(sampleRate * seconds);
  const buf = new Uint8Array(44 + numSamples);
  const dv = new DataView(buf.buffer);
  const wStr = (off: number, s: string) => { for (let i = 0; i < s.length; i++) buf[off + i] = s.charCodeAt(i); };
  wStr(0, "RIFF"); dv.setUint32(4, 36 + numSamples, true); wStr(8, "WAVE");
  wStr(12, "fmt "); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, sampleRate, true); dv.setUint32(28, sampleRate, true); dv.setUint16(32, 1, true); dv.setUint16(34, 8, true);
  wStr(36, "data"); dv.setUint32(40, numSamples, true);
  buf.fill(0x80, 44);
  return buf;
}

async function uploadToHub(bytes: Uint8Array, filename: string, mimeType: string): Promise<string> {
  const h = hubState();
  const fd = new FormData();
  fd.append("file", new Blob([bytes], { type: mimeType }), filename);
  const r = await fetch(`${h.origin}/vault/${VAULT}/api/storage/upload`, {
    method: "POST",
    headers: { authorization: `Bearer ${h.token}` },
    body: fd,
  });
  if (!r.ok) throw new Error(`storage upload failed: ${r.status} ${await r.text()}`);
  const j = (await r.json()) as { path: string };
  return j.path;
}

test("an applet attaches, lists, shrinks, reads and detaches files on its record", async ({ page }) => {
  test.setTimeout(120_000);
  const made: string[] = [];
  try {
    const rec = await api(hubState(), "POST", "notes", { path: "Attached/Field trip", content: "A trip." });
    made.push(rec.id);
    const applet = await api(hubState(), "POST", "notes", { path: "Applets/Attachments", content: PROBE, extension: "tsx", tags: ["applet"],
      metadata: { applet: { contract: 2, id: "attachments", name: "Attachments", glyph: "📎", access: [{ vault: "here", allow: [{ path: "Attached/", verbs: ["read", "update"] }] }] }, needs: 13 } });
    made.push(applet.id);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/v/${VAULT}/a/${applet.id}`);
    await page.getByRole("button", { name: "Allow" }).click();
    await expect(frame(page).getByRole("heading", { name: "Attachments" })).toBeVisible({ timeout: 30_000 });
    await frame(page).getByRole("button", { name: "Run" }).click();
    const answers = frame(page).getByLabel("Answers");
    await expect(answers).not.toBeEmpty({ timeout: 30_000 });
    const text = (await answers.textContent()) ?? "";
    await shot(page, "04-attachments-api");
    expect(text, text).not.toMatch(/^failed/);
    const got = JSON.parse(text);
    // the answer: the name it was given; stored with its type's extension (the hub serves a stored file by it)
    expect(got.owl).toMatchObject({ name: "Owl sketch", kind: "image", width: 64, height: 48 });
    expect(got.owl.embed).toMatch(/^!\[Owl sketch\]\(\/api\/storage\/\d{4}-\d{2}-\d{2}\/.+\.png\)$/);
    expect(got.notes).toEqual({ name: "notes.txt", kind: "text" });
    expect(got.listed.map((a: string[]) => a[1]).sort()).toEqual(["image", "text"]);
    // made 32 wide on the device; the original as it is
    expect(got.thumb).toEqual({ type: "image/png", width: 32 });
    expect(got.whole).toEqual({ type: "image/png", width: 64 });
    expect(got.window).toEqual({ text: "cde", total: 10, next: 5 });
    expect(got.memo).toEqual({ name: "memo", kind: "audio" });
    // the hub's own mark (no transcriber here: pending, or failed), said as it is, never "no transcript"
    expect(got.transcript).toMatch(/isn't ready yet|transcription failed/);
    expect(got.included).toBe(3);
    // core 0.9 stores each file under a name of its own (keeping its extension) and keeps no name given with it
    expect(got.after).toHaveLength(2);
    const left = (await api(hubState(), "GET", `notes/${rec.id}/attachments`)) as { path: string; metadata?: Record<string, unknown> }[];
    expect(left.map((a) => a.path.split(".").pop()).sort()).toEqual(["png", "webm"]);
  } finally {
    for (const id of made.reverse()) await api(hubState(), "DELETE", `notes/${id}`).catch(() => {});
  }
});

test("photo-journal 2-line screen renders deduped Gallery thumbnails, opens shared Media Viewer with swipe, and plays audio via Player", async ({ page }) => {
  test.setTimeout(120_000);
  const made: string[] = [];
  try {
    const h = hubState();
    // Upload 3 valid raster PNGs (1 embedded inline in body, 2 shown in Gallery) and 1 playable WAV audio clip
    const inlinePath = await uploadToHub(makePng(32, 24, 60, 140, 200), "inline.png", "image/png");
    const photo1Path = await uploadToHub(makePng(48, 36, 220, 120, 60), "sunset.png", "image/png");
    const photo2Path = await uploadToHub(makePng(48, 36, 80, 180, 90), "trail.png", "image/png");
    const audioPath = await uploadToHub(makeWav(20), "memo.wav", "audio/wav");

    const rec = await api(h, "POST", "notes", {
      path: "PhotoJournal/Trail day",
      content: `Walked up the ridge.\n\n![Inline ridge](/api/storage/${inlinePath})`,
    });
    made.push(rec.id);
    await api(h, "POST", `notes/${rec.id}/attachments`, { path: inlinePath, mimeType: "image/png" });
    await api(h, "POST", `notes/${rec.id}/attachments`, { path: photo1Path, mimeType: "image/png" });
    await api(h, "POST", `notes/${rec.id}/attachments`, { path: photo2Path, mimeType: "image/png" });
    await api(h, "POST", `notes/${rec.id}/attachments`, { path: audioPath, mimeType: "audio/wav" });

    const applet = await api(h, "POST", "notes", {
      path: "Applets/PhotoJournal",
      content: PHOTO_JOURNAL,
      extension: "tsx",
      tags: ["applet"],
      metadata: {
        applet: {
          contract: 2,
          id: "photo-journal",
          name: "Photo Journal",
          glyph: "📷",
          access: [{ vault: "here", allow: [{ path: "PhotoJournal/", verbs: ["read", "update"] }] }],
        },
        needs: 19,
      },
    });
    made.push(applet.id);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/v/${VAULT}/a/${applet.id}`);
    await page.getByRole("button", { name: "Allow" }).click();

    const f = frame(page);
    await expect(f.getByRole("heading", { name: "Photo Journal" })).toBeVisible({ timeout: 30_000 });

    // Inline photo is rendered by <Note>
    await expect(f.locator(".pa-note img[alt='Inline ridge']")).toBeVisible({ timeout: 20_000 });

    // <Attachments add /> dedupes the inline photo -> Gallery shows exactly the 2 remaining photos as thumbnails
    const galleryItems = f.locator(".pa-gallery .pa-gallery-item");
    await expect(galleryItems).toHaveCount(2, { timeout: 20_000 });
    await expect(galleryItems.locator("img")).toHaveCount(2, { timeout: 20_000 });

    // Add button from <Attachments add /> is present
    await expect(f.getByRole("button", { name: "Add file" })).toBeVisible();

    // Tapping the first Gallery thumbnail opens the shell-owned full-screen Media Viewer OUTSIDE the iframe
    await galleryItems.first().locator("button").click();
    const viewer = page.getByRole("dialog");
    await expect(viewer).toBeVisible({ timeout: 15_000 });
    await expect(viewer.getByText(/1 \/ 2/)).toBeVisible();
    await expect(viewer.locator("img.mv-img")).toBeVisible();

    await shot(page, "05-viewer");
    // a swipe to the left goes to the next photo in `among` (and its end on the stage doesn't close the viewer)
    const stage = viewer.locator(".mv-stage");
    const box = (await stage.boundingBox())!;
    const y = box.y + box.height * 0.8;
    await page.mouse.move(box.x + box.width * 0.8, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.5, y, { steps: 5 });
    await page.mouse.move(box.x + box.width * 0.2, y, { steps: 5 });
    await page.mouse.up();
    await expect(viewer.getByText(/2 \/ 2/)).toBeVisible();
    // and Previous goes back: a tap on a button is the button's, never a tap on the stage behind it
    await viewer.getByRole("button", { name: "Previous" }).click();
    await expect(viewer.getByText(/1 \/ 2/)).toBeVisible();

    // Zoom in, pan, and the viewer stays open; Close closes it
    await viewer.getByRole("button", { name: "Zoom in" }).click();
    await expect(viewer.getByRole("button", { name: "Reset zoom" })).toHaveText("150%");
    const img = (await viewer.locator("img.mv-img").boundingBox())!;
    await page.mouse.move(img.x + img.width / 2, img.y + img.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 10, box.y + box.height - 10, { steps: 6 });
    await page.mouse.up();
    await expect(viewer).toBeVisible();
    // Close is a finger's size on this phone (T-700 P2-8: 44 px each way at least)
    const close = viewer.getByRole("button", { name: "Close viewer" });
    const closeBox = (await close.boundingBox())!;
    expect(closeBox.width, "Close is 44 px wide at least").toBeGreaterThanOrEqual(44);
    expect(closeBox.height, "Close is 44 px tall at least").toBeGreaterThanOrEqual(44);
    await close.click();
    await expect(viewer).toBeHidden();

    // Play audio attachment via <Player> (drives shell audio player with real WAV bytes)
    const playBtn = f.locator(".pa-player button.pa-player-btn").first();
    await expect(playBtn).toBeVisible();
    await playBtn.click();
    await expect(f.locator(".pa-player")).toHaveAttribute("data-status", "playing", { timeout: 15_000 });
    await expect(f.locator(".pa-player-err")).toHaveCount(0);
    await shot(page, "06-player");

    // leave the applet: the sound plays on, with its line above the bar; Stop ends it
    await page.getByRole("navigation", { name: "Bar" }).getByRole("link", { name: "Settings" }).click();
    const line = page.getByRole("complementary", { name: "Playing audio" });
    await expect(line).toBeVisible({ timeout: 15_000 });
    await expect(line.getByRole("timer", { name: "Playing" })).toBeVisible();
    await shot(page, "07-playing-line");
    await line.getByRole("button", { name: "Stop" }).click();
    await expect(line).toBeHidden();
  } finally {
    for (const id of made.reverse()) await api(hubState(), "DELETE", `notes/${id}`).catch(() => {});
  }
});

// T-700: a record took one file, then refused the next ("holds another file's upload"). Five picked at once, then a
// sixth later (over 8 MiB, so it goes in pieces), all land on the one record.
test("five files picked at once, then a sixth later, all land on one record", async ({ page }) => {
  test.setTimeout(180_000);
  const made: string[] = [];
  const dir = mkdtempSync(join(tmpdir(), "attach-many-"));
  try {
    const rec = await api(hubState(), "POST", "notes", { path: "Attached/Many", content: "Many files." });
    made.push(rec.id);
    const applet = await api(hubState(), "POST", "notes", { path: "Applets/AttachMany", content: ATTACH_MANY, extension: "tsx", tags: ["applet"],
      metadata: { applet: { contract: 2, id: "attach-many", name: "Attach many", glyph: "📎", access: [{ vault: "here", allow: [{ path: "Attached/", verbs: ["read", "update"] }] }] },
        needs: 19, app: ["attach"] } });
    made.push(applet.id);
    const five = [1, 2, 3, 4, 5].map((i) => { const f = join(dir, `note-${i}.txt`); writeFileSync(f, `note ${i}\n`.repeat(i * 10)); return f; });
    const sixth = join(dir, "big.bin");
    writeFileSync(sixth, randomBytes(9 * 1024 * 1024));

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/v/${VAULT}/a/${applet.id}`);
    await page.getByRole("button", { name: "Allow" }).click();
    const f = frame(page);
    await expect(f.getByRole("heading", { name: "Attach many" })).toBeVisible({ timeout: 30_000 });
    const listed = async () => ((await api(hubState(), "GET", `notes/${rec.id}/attachments`)) as { path: string }[]).length;

    await f.getByRole("button", { name: "Add file" }).click();
    await expect(page.getByRole("dialog", { name: /Attach many asks for/ })).toBeVisible();
    await page.locator("input[data-shell-pick]").setInputFiles(five);
    await expect.poll(listed, { timeout: 60_000 }).toBe(5);
    // the hub keeps no name given with a file: the screen shows five rows
    const rows = f.locator(".pa-att-list .pa-att-row");
    await expect(rows).toHaveCount(5, { timeout: 20_000 });

    await f.getByRole("button", { name: "Add file" }).click();
    await expect(page.getByRole("dialog", { name: /Attach many asks for/ })).toBeVisible();
    await page.locator("input[data-shell-pick]").setInputFiles(sixth);
    // in two pieces: 5 + 2 stored files on the record, and the record's upload field is the sixth's
    await expect.poll(listed, { timeout: 60_000 }).toBe(7);
    await expect.poll(async () => {
      const now = (await api(hubState(), "GET", `notes/${rec.id}?include_metadata=true`)) as { metadata?: { upload?: { name: string; parts: unknown[] } } };
      return now.metadata?.upload?.name === "big.bin" ? now.metadata.upload.parts?.length ?? 0 : 0;
    }, { timeout: 20_000 }).toBe(2);
    // its two pieces are one file on screen
    await expect(rows).toHaveCount(6, { timeout: 20_000 });
    await expect(f.locator(".pa-toast-error")).toHaveCount(0);
    await expect(page.locator(".pa-toast-error")).toHaveCount(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    for (const id of made.reverse()) await api(hubState(), "DELETE", `notes/${id}`).catch(() => {});
  }
});
