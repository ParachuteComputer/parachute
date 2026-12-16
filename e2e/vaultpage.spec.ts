// Reading a long note in Vault (T-738), its frames (e2e/vaultreading.spec.ts is reading itself, T-593): a design note with headings, long prose, a wide table, a wide code block, a
// wikilink and an attached picture reads at a calm measure; the table and the code scroll inside their own frame, so a
// 390px phone never scrolls sideways; a code block has a Copy button; the picture is framed with its name under it.
// T-762: a picture attached that the words don't show is drawn under them in the same frame; a tap on any picture opens
// the app's viewer (Close, Escape or a tap outside closes it; Save keeps it); on a computer the list beside the note
// can be put away to read across the page, and brought back.
// Against the real hub (e2e/hub.ts): the note and its picture are made there, as the app would.
// WALKTHROUGH_DIR: where its screenshots go (walkthrough/t738), when set; WALK_PREFIX: a prefix for their names.
import { deflateSync } from "node:zlib";
import { expect, test, type Page } from "./test";
import { api, hubState, VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });

const WALK = process.env.WALKTHROUGH_DIR;
const PREFIX = process.env.WALK_PREFIX ?? "";
const vaultUi = (page: Page) => page.frameLocator('iframe.applet-frame[title="Vault"]:visible');
const made: string[] = [];
test.afterAll(async () => { for (const id of made) await api(hubState(), "DELETE", `notes/${encodeURIComponent(id)}`).catch(() => {}); });

/** A small PNG that looks like a screen mockup: a header band, a sidebar and two cards, in quiet colors. */
function mockupPng(width = 480, height = 300): Uint8Array {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c >>> 0; }
  const crc32 = (b: Uint8Array) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = crcTable[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length); const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length); for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8); dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length))); return out;
  };
  const ihdr = new Uint8Array(13); const idv = new DataView(ihdr.buffer);
  idv.setUint32(0, width); idv.setUint32(4, height); ihdr[8] = 8; ihdr[9] = 2;
  const raw = new Uint8Array(height * (1 + width * 3));
  const color = (x: number, y: number): [number, number, number] => {
    if (y < 36) return [62, 74, 92];
    if (x < 110) return [228, 224, 214];
    const inCard = (x0: number, y0: number, w: number, h: number) => x >= x0 && x < x0 + w && y >= y0 && y < y0 + h;
    if (inCard(130, 56, 150, 100) || inCard(300, 56, 160, 100)) return y < 76 && (inCard(130, 56, 150, 20) || inCard(300, 56, 160, 20)) ? [196, 120, 80] : [255, 255, 255];
    if (inCard(130, 176, 330, 100)) return [255, 255, 255];
    return [244, 240, 232];
  };
  for (let y = 0; y < height; y++) {
    const row = y * (1 + width * 3);
    for (let x = 0; x < width; x++) { const [r, g, b] = color(x, y); raw.set([r, g, b], row + 1 + x * 3); }
  }
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const parts = [sig, chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array(0))];
  const full = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0;
  for (const p of parts) { full.set(p, at); at += p.length; }
  return full;
}
async function upload(bytes: Uint8Array, name: string, type: string): Promise<string> {
  const h = hubState(); const fd = new FormData();
  fd.append("file", new Blob([bytes], { type }), name);
  const r = await fetch(`${h.origin}/vault/${VAULT}/api/storage/upload`, { method: "POST", headers: { authorization: `Bearer ${h.token}` }, body: fd });
  if (!r.ok) throw new Error(`upload: ${r.status} ${await r.text()}`);
  return ((await r.json()) as { path: string }).path;
}

const CODE = `export async function syncReadingPlace(vault: string, record: string, scroll: number, options: { remember?: boolean; device?: string } = {}) {
  const key = \`reading:\${vault}:\${record}\`; // where the person was, kept per device so a phone and a laptop don't fight
  return options.remember === false ? null : await saved.put(key, { scroll, device: options.device ?? "this", at: Date.now() });
}`;
const body = (picture: string) => `# Reading room design notes

A note in Vault should read like a page from a good book: a calm measure, generous leading, and headings that say where you are without shouting. This paragraph is long on purpose, so the measure and the rhythm between lines can be judged on a wide screen and on a phone held in one hand, the way design notes are usually read between other things.

The second paragraph links to [[Pantry staples]] and to [[A note not written yet]], and has a bit of \`inline code\` in it. Links should be easy to spot and quiet at once.

## What changes

- Prose sits at a comfortable reading width.
- Wide tables and code scroll inside their own frame.
- Pictures are framed, with their name under them.

> A quote stands apart from the prose, but doesn't shout over it.

### The layout grid

| Area | Phone | Tablet | Desktop | Daylight | Notes on the decision | Owner | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Reading measure | full width | 68ch | 68ch | 68ch | keeps lines between 60 and 75 characters | Design | Agreed |
| Tables | scroll | scroll | fit | scroll | never wider than the page; the frame scrolls instead | App | Draft |
| Code blocks | scroll | scroll | scroll | scroll | a Copy button on each one | App | Draft |

#### The sync call

\`\`\`ts
${CODE}
\`\`\`

### The mockup

![Reading room mockup](/api/storage/${picture})

That is the whole idea: the words first, and everything else framed so it never pushes the page sideways.
`;

let theNote: Promise<{ id: string; title: string }> | null = null;
/** The design note, made once for both tests. */
const makeNote = () => (theNote ??= writeNote());
async function writeNote(): Promise<{ id: string; title: string }> {
  const h = hubState();
  const picture = await upload(mockupPng(), "reading-room-mockup.png", "image/png");
  const rec = await api(h, "POST", "notes", { path: "Design/Reading room design notes", content: body(picture), tags: ["design"] }) as { id: string };
  made.push(rec.id);
  await api(h, "POST", `notes/${rec.id}/attachments`, { path: picture, mimeType: "image/png", original_name: "reading-room-mockup.png", metadata: { name: "reading-room-mockup.png" } });
  // a picture attached that its words don't show (wider than a phone), and a file
  const wide = await upload(mockupPng(960, 420), "reading-room-wide.png", "image/png");
  await api(h, "POST", `notes/${rec.id}/attachments`, { path: wide, mimeType: "image/png", original_name: "reading-room-wide.png", metadata: { name: "reading-room-wide.png" } });
  const list = await upload(new TextEncoder().encode("1. Measure\n2. Tables\n3. Pictures\n"), "reading-checklist.txt", "text/plain");
  await api(h, "POST", `notes/${rec.id}/attachments`, { path: list, mimeType: "text/plain", original_name: "reading-checklist.txt", metadata: { name: "reading-checklist.txt" } });
  return { id: rec.id, title: "Reading room design notes" };
}
async function openNote(page: Page, id: string, title: string) {
  await page.goto(`/v/${VAULT}/a/parachute%3Avault?vault=${VAULT}&record=${id}`);
  const article = vaultUi(page).getByRole("article", { name: title });
  await expect(article).toBeVisible({ timeout: 20_000 });
  await expect(article.locator("table")).toBeVisible();
  // the picture drawn from its bytes
  await expect(article.locator(".pa-note img").first()).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => article.locator(".pa-note img").first().evaluate((i) => (i as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  return article;
}
const shot = async (page: Page, name: string, full = false) => {
  if (!WALK) return;
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${WALK}/${PREFIX}${name}.png`, fullPage: full });
};
/** How far the frame's page and the app's page are wider than their windows (0: nothing scrolls sideways). */
async function sideways(page: Page): Promise<{ frame: number; app: number }> {
  const frame = await vaultUi(page).locator("html").evaluate((el) => el.scrollWidth - el.clientWidth);
  const app = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  return { frame, app };
}
/** Scroll the note's own scroller (the paper beside the list, else the frame's page) so `el` is at the top. */
const bringUp = (page: Page, sel: string) => vaultUi(page).locator(sel).first().evaluate((el) => el.scrollIntoView({ block: "start" }));

test("a long design note reads calmly: tables and code scroll in their frame, never the page; code has Copy; the picture is framed", async ({ page, context }) => {
  test.setTimeout(180_000);
  const { id, title } = await makeNote();

  // a phone, 390px wide
  await page.setViewportSize({ width: 390, height: 844 });
  let a = await openNote(page, id, title);
  expect(await sideways(page)).toEqual({ frame: 0, app: 0 });
  // the table and the code are no wider than the note: each scrolls in its own frame
  const fits = await a.evaluate((art) => {
    const w = art.getBoundingClientRect().right + 0.5;
    return [...art.querySelectorAll(".pa-note table, .pa-note pre")].map((el) => ({ tag: el.tagName, fits: el.getBoundingClientRect().right <= w, scrolls: (el.tagName === "PRE" ? (el.querySelector("code") ?? el) : el).scrollWidth > (el.tagName === "PRE" ? (el.querySelector("code") ?? el) : el).clientWidth }));
  });
  expect(fits).toEqual([{ tag: "TABLE", fits: true, scrolls: true }, { tag: "PRE", fits: true, scrolls: true }]);
  // a column of the table is never squeezed to a letter or two
  const narrowest = await a.locator("table th").evaluateAll((ths) => Math.min(...ths.map((t) => t.getBoundingClientRect().width)));
  expect(narrowest).toBeGreaterThan(56);
  await shot(page, "phone-top");
  await bringUp(page, ".pa-note table");
  await shot(page, "phone-table");
  await bringUp(page, ".pa-note img");
  await shot(page, "phone-picture");

  // the picture: framed, its name under it, a tap opens it
  await expect(a.locator(".pa-note .note-cap-name")).toHaveText("Reading room mockup");
  // (its size too, where the hub lists one: core 0.9 lists none for a file attached by its path)
  await expect(a.getByRole("button", { name: "View Reading room mockup" })).toBeVisible();

  // Copy on the code block puts the code (and only the code) on the clipboard
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  // (the kit Note's own, in the code block's header with its language, T-805)
  const copy = a.locator(".pa-note .sr-code-copy");
  await expect(copy).toHaveCount(1);
  await expect(copy).toHaveAccessibleName("Copy code");
  await copy.click();
  await expect(copy).toHaveText("Copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(CODE);

  // a file its words don't show is listed under it, with what it is and its size
  // (by the name it came with on a hub that keeps one, T-700; core 0.9 names it by its stored path)
  const attached = a.locator(".attached");
  await expect(attached).toContainText(/(reading-checklist|[0-9a-f-]{36})\.txt/);
  await expect(attached).toContainText(/Text( · \d+ bytes)?/);
  // the picture its words show isn't listed again
  await expect(attached).not.toContainText(".png");
  // a thumb reaches Edit and Copy
  for (const b of [a.getByRole("button", { name: "Edit" }), copy]) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);

  // a computer: the list beside the note, the note at a reading measure
  await page.setViewportSize({ width: 1280, height: 800 });
  a = await openNote(page, id, title);
  expect(await sideways(page)).toEqual({ frame: 0, app: 0 });
  const measure = await a.locator(".pa-note p").first().evaluate((p) => { const fs = parseFloat(getComputedStyle(p).fontSize); return p.getBoundingClientRect().width / fs; });
  // the kit's 36em of Literata (about 66ch), the same as the box Edit opens; a narrow pane may hold it a little under
  expect(measure).toBeLessThanOrEqual(36.5);
  expect(measure).toBeGreaterThan(30);
  await shot(page, "desktop-top");
  await bringUp(page, ".pa-note table");
  await shot(page, "desktop-table");

  // dark
  await page.emulateMedia({ colorScheme: "dark" });
  a = await openNote(page, id, title);
  await shot(page, "desktop-dark");
  await page.setViewportSize({ width: 390, height: 844 });
  a = await openNote(page, id, title);
  await bringUp(page, ".pa-note table");
  await shot(page, "phone-dark-table");
  expect(await sideways(page)).toEqual({ frame: 0, app: 0 });
  await page.emulateMedia({ colorScheme: "light" });

  // Daylight (the e-ink screen): black on white, crisp rules
  await page.evaluate(() => localStorage.setItem("parachute.screen.v1", "daylight"));
  await page.setViewportSize({ width: 1024, height: 1280 });
  a = await openNote(page, id, title);
  await shot(page, "daylight-top");
  await bringUp(page, ".pa-note table");
  await shot(page, "daylight-table");
  expect(await sideways(page)).toEqual({ frame: 0, app: 0 });
  await page.evaluate(() => localStorage.removeItem("parachute.screen.v1"));

  // the list, on a phone
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/v/${VAULT}/a/parachute%3Avault?vault=${VAULT}`);
  await expect(vaultUi(page).locator(".pa-row").first()).toBeVisible({ timeout: 20_000 });
  await shot(page, "phone-list");
});

test("a picture attached but not in the words is drawn under them; a tap opens the viewer; the list beside the note can be put away", async ({ page }) => {
  test.setTimeout(180_000);
  const { id, title } = await makeNote();
  const viewer = page.getByRole("dialog", { name: /^Viewing / });
  const seen = async () => {
    await expect(viewer).toBeVisible({ timeout: 15_000 });
    await expect(viewer.locator(".mv-stage img")).toBeVisible({ timeout: 15_000 });
  };

  // a phone: the attached picture under the words, once, in its frame, no wider than the note
  await page.setViewportSize({ width: 390, height: 844 });
  let a = await openNote(page, id, title);
  const fig = () => a.locator(".note-figs .note-fig");
  await expect(fig()).toHaveCount(1);
  await fig().scrollIntoViewIfNeeded();
  await expect.poll(() => fig().locator("img").evaluate((i) => (i as HTMLImageElement).naturalWidth).catch(() => 0), { timeout: 15_000 }).toBe(960);
  // (by the name it came with on a hub that keeps one, T-700; else by its stored path)
  await expect(fig().locator(".note-cap-name")).toHaveText(/(reading-room-wide|[0-9a-f-]{36})\.png/);
  expect(await a.evaluate((art) => { const f = art.querySelector(".note-fig")!.getBoundingClientRect(); return f.right <= art.getBoundingClientRect().right + 0.5 && f.width > 200; })).toBe(true);
  expect(await sideways(page)).toEqual({ frame: 0, app: 0 });
  // drawn, so not listed as a file; the picture in the words is not drawn a second time
  await expect(a.locator(".attached")).not.toContainText(".png");
  await expect(a.locator(".pa-note .pa-note-img")).toHaveCount(1);
  // a phone has the note alone: nothing to put away
  await expect(a.getByRole("button", { name: /sidebar/ })).toHaveCount(0);
  await shot(page, "phone-attached-picture");

  // a tap opens it in the app's viewer, the second of the note's two pictures; Escape closes it
  await fig().click();
  await seen();
  await expect(viewer.locator(".mv-meta")).toContainText("2 / 2");
  await expect(viewer.getByRole("button", { name: "Save" })).toBeVisible();
  await shot(page, "phone-viewer");
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();
  // the picture in the words opens the same viewer, the first of the two; Close closes it
  await a.getByRole("button", { name: "View Reading room mockup" }).click();
  await seen();
  await expect(viewer.locator(".mv-meta")).toContainText("1 / 2");
  await viewer.getByRole("button", { name: "Close viewer" }).click();
  await expect(viewer).toBeHidden();
  // and a tap outside the picture
  await fig().click();
  await seen();
  await viewer.locator(".mv-stage").click({ position: { x: 8, y: 8 } });
  await expect(viewer).toBeHidden();

  // a computer: the list beside the note, and a button at the note's head that puts it away
  await page.setViewportSize({ width: 1280, height: 800 });
  a = await openNote(page, id, title);
  const list = vaultUi(page).locator(".np > div").first();
  const width = () => a.evaluate((art) => art.getBoundingClientRect().width);
  await expect(list).toBeVisible();
  const hide = a.getByRole("button", { name: "Hide sidebar" });
  await expect(hide).toHaveAttribute("aria-expanded", "true");
  const beside = await width();
  await shot(page, "desktop-sidebar");
  const inWords = await a.locator(".pa-note img").first().elementHandle();
  await hide.click();
  const show = a.getByRole("button", { name: "Show sidebar" });
  // the picture in the words is the one that was there: not drawn again, its bytes not read again
  expect(await inWords!.evaluate((el) => el.isConnected)).toBe(true);
  await expect(show).toHaveAttribute("aria-expanded", "false");
  await expect(list).toBeHidden();
  // the note has the page: wider than beside the list, and in the middle of it
  expect(await width()).toBeGreaterThan(beside + 100);
  const gaps = await a.evaluate((art) => { const r = art.getBoundingClientRect(), p = art.parentElement!.getBoundingClientRect(); return { left: r.left - p.left, right: p.right - r.right }; });
  expect(Math.abs(gaps.left - gaps.right)).toBeLessThan(24);
  expect(await sideways(page)).toEqual({ frame: 0, app: 0 });
  await shot(page, "desktop-collapsed");
  await bringUp(page, ".note-figs");
  await expect.poll(() => fig().locator("img").evaluate((i) => (i as HTMLImageElement).naturalWidth).catch(() => 0), { timeout: 15_000 }).toBe(960);
  await shot(page, "desktop-collapsed-pictures");
  await fig().click();
  await seen();
  await shot(page, "desktop-viewer");
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();

  // opened again, it is still away; in dark and on the Daylight too
  a = await openNote(page, id, title);
  await expect(a.getByRole("button", { name: "Show sidebar" })).toBeVisible();
  await expect(list).toBeHidden();
  await page.emulateMedia({ colorScheme: "dark" });
  await bringUp(page, ".pa-note table");
  await shot(page, "desktop-collapsed-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await page.evaluate(() => localStorage.setItem("parachute.screen.v1", "daylight"));
  a = await openNote(page, id, title);
  await bringUp(page, ".note-figs");
  await shot(page, "daylight-collapsed-pictures");
  await page.evaluate(() => localStorage.removeItem("parachute.screen.v1"));

  // a phone, with the list put away on a computer: its list is its list, and a note opens alone as before
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/v/${VAULT}/a/parachute%3Avault?vault=${VAULT}`);
  await expect(vaultUi(page).locator(".pa-row").first()).toBeVisible({ timeout: 20_000 });
  a = await openNote(page, id, title);
  await expect(a.getByRole("button", { name: /sidebar/ })).toHaveCount(0);
  expect(await sideways(page)).toEqual({ frame: 0, app: 0 });

  // S brings the list back (and this device is left as it was found)
  await page.setViewportSize({ width: 1280, height: 800 });
  a = await openNote(page, id, title);
  await expect(list).toBeHidden();
  await a.getByRole("button", { name: "Show sidebar" }).focus();
  await page.keyboard.press("s");
  await expect(list).toBeVisible();
  await expect(a.getByRole("button", { name: "Hide sidebar" })).toHaveAttribute("aria-expanded", "true");
});
