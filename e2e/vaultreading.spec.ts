// Reading a note in Vault is reading (T-593): a tap in its words (a paragraph, a heading, a table's cell, code) never
// turns it into Markdown. Edit, in one bar held at the note's head, writes from where the person was reading: the page
// doesn't jump, the caret starts at the block on top, typing stays there; Escape and Done read again at the same place.
// A published note's Cancel asks before it throws words away. On a computer (the note scrolls beside the list) and on a
// phone (the page scrolls).
import { expect, test, type Page } from "./test";
import { api, hubState } from "./hub";

test.use({ storageState: "e2e/.signed-in.json" });
// walkthrough shots (WALKTHROUGH.md), only when WALKTHROUGH_DIR is set
const WALK = process.env.WALKTHROUGH_DIR;
const shot = async (page: Page, name: string) => { if (WALK) await page.screenshot({ path: `${WALK}/${name}.png` }); };
const vaultUi = (page: Page) => page.frameLocator("iframe.applet-frame:visible");
const hub = () => hubState();
type Row = { id: string; path: string; content?: string };
const PREFIX = "Reading/";
const under = async (prefix: string) => (await api(hub(), "GET", `notes?path_prefix=${encodeURIComponent(prefix)}&include_content=true&limit=50`)) as Row[];
async function cleanup() { for (const n of await under(PREFIX)) await api(hub(), "DELETE", `notes/${n.id}`).catch(() => {}); }

/** A long note: sections of paragraphs, a table and a code block in the middle. */
const LONG = (() => {
  const out: string[] = ["# Long read", ""];
  for (let s = 1; s <= 6; s++) {
    out.push(`## Section ${s}`, "");
    for (let p = 1; p <= 8; p++) out.push(`Paragraph ${s}.${p}: the beans go in after the last frost, and the squash a week later, when the soil is warm enough to hold them.`, "");
    if (s === 3) out.push("| Bed | Crop |", "| --- | --- |", "| North | Kale |", "| South | Tomato |", "", "```", "water(bed, 2)", "```", "");
  }
  return out.join("\n");
})();

/** Open a note from the Vault's search (the vault holds other tests' notes too). */
async function openNote(page: Page, title: string) {
  await page.goto("/vault");
  const ui = vaultUi(page);
  await expect(ui.getByRole("heading", { level: 1 })).toBeVisible();
  const pick = ui.getByRole("region", { name: "Yours" }).getByRole("button", { name: /^kitchen\b/ });
  if (await pick.isVisible()) await pick.click();
  await ui.getByRole("searchbox").first().fill(title);
  await ui.getByRole("region", { name: "Found" }).getByRole("button", { name: new RegExp(title) }).first().click();
  const note = ui.getByRole("article", { name: title });
  await expect(note.locator(".words [data-line]").first()).toBeVisible({ timeout: 20_000 });
  return note;
}

/** The note's scroller (the paper beside the list, else the page), and the scroll, caret and first block on top. */
const look = (page: Page) => vaultUi(page).locator("article").first().evaluate((art) => {
  let sc: HTMLElement = document.scrollingElement as HTMLElement;
  for (let x = art.parentElement; x && x !== document.body; x = x.parentElement) { const o = getComputedStyle(x).overflowY; if (o === "auto" || o === "scroll") { sc = x; break; } }
  const floor = Math.max(sc === document.scrollingElement ? 0 : sc.getBoundingClientRect().top, art.querySelector(".rbar")!.getBoundingClientRect().bottom);
  const box = art.querySelector("textarea");
  const block = [...art.querySelectorAll<HTMLElement>(".words [data-line]")].filter((b) => !b.querySelector("[data-line]")).find((b) => b.getBoundingClientRect().top >= floor - 1);
  return { scrollTop: Math.round(sc.scrollTop), caret: box ? box.selectionStart : null, length: box ? box.value.length : null, after: box ? box.value.slice(box.selectionStart, box.selectionStart + 20) : null,
    top: block ? (block.textContent ?? "").slice(0, 20) : null, offset: block ? Math.round(block.getBoundingClientRect().top - (sc === document.scrollingElement ? 0 : sc.getBoundingClientRect().top)) : null, barTop: Math.round(art.querySelector(".rbar")!.getBoundingClientRect().top - (sc === document.scrollingElement ? 0 : sc.getBoundingClientRect().top)) };
});
/** A tap on a control in the note's bar. Playwright's own click scrolls its target into view first, which for a control
 *  held in a sticky bar scrolls the note back to where the bar was laid out (its top): no person's tap does that. */
const tap = (target: ReturnType<ReturnType<typeof vaultUi>["locator"]>) => target.dispatchEvent("click");
/** Scroll so a paragraph sits a little under the bar. */
const scrollTo = (page: Page, text: string) => vaultUi(page).getByText(text, { exact: false }).first().evaluate((el) => {
  // (the note's own scroller only, as a reader's wheel or finger does: scrollIntoView would move the page around it too)
  let sc: HTMLElement = document.scrollingElement as HTMLElement;
  for (let x = el.parentElement; x && x !== document.body; x = x.parentElement) { const o = getComputedStyle(x).overflowY; if (o === "auto" || o === "scroll") { sc = x; break; } }
  sc.scrollTop += el.getBoundingClientRect().top - (sc === document.scrollingElement ? 0 : sc.getBoundingClientRect().top) - 80;
});

async function readEditRead(page: Page, where: string) {
  const title = `Long read ${Date.now().toString(36)}`;
  await api(hub(), "POST", "notes", { path: `${PREFIX}${title}`, content: LONG.replace("# Long read", `# ${title}`) });
  const note = await openNote(page, title);
  const box = note.getByRole("textbox", { name: "The note's words" });

  // 1. a tap in a paragraph, a heading, a table's cell and the code reads on
  for (const target of [note.getByText("Paragraph 1.2:"), note.getByRole("heading", { name: "Section 2" }), note.getByRole("cell", { name: "Kale" }), note.locator("pre").first()]) {
    await target.click();
    await expect(box).toHaveCount(0);
  }
  expect(await note.locator(".words").evaluate((e) => getComputedStyle(e).cursor)).not.toBe("text");
  // reading: the chips can't be taken off, and the bar holds Edit
  await expect(note.getByRole("button", { name: /^Take off/ })).toHaveCount(0);

  // 2. Edit, from the middle of the note: the page stays, the caret starts at the block on top (not at the end)
  await scrollTo(page, "Paragraph 4.3:");
  const before = await look(page);
  expect(before.scrollTop).toBeGreaterThan(500);
  // the bar is held at the top of the view
  expect(Math.abs(before.barTop)).toBeLessThan(4);
  await shot(page, `${where}-1-reading`);
  // (on a computer the note's head, its bar, stays in view beside the list, wherever the page around it is scrolled)
  if (where === "computer") {
    // (scrolled to the page's end, as a wheel over a short list leaves it)
    const held = await note.evaluate((a) => { window.scrollTo(0, document.documentElement.scrollHeight); const p = a.closest(".paper")!.getBoundingClientRect(); return { top: Math.round(p.top), y: scrollY }; });
    expect(held.top, JSON.stringify(held)).toBeGreaterThanOrEqual(0);
  }
  await tap(note.getByRole("button", { name: "Edit", exact: true }));
  await expect(box).toBeFocused();
  const editing = await look(page);
  console.log(`[${where}] read → edit: scrollTop ${before.scrollTop} → ${editing.scrollTop}; first block "${before.top}" at ${before.offset}px; caret ${editing.caret} of ${editing.length}, at "${editing.after}"`);
  expect(editing.caret).not.toBe(editing.length);
  expect(editing.after).toBe(before.top);
  // (the Markdown is taller than the note drawn, blank lines and all: the same line in the same place is further down)
  expect(editing.scrollTop).toBeGreaterThanOrEqual(before.scrollTop);
  await shot(page, `${where}-2-writing`);

  // 3. typing stays at that paragraph: no jump
  await box.pressSequentially("Note: ");
  const typed = await look(page);
  console.log(`[${where}] typing: scrollTop ${editing.scrollTop} → ${typed.scrollTop}; caret ${typed.caret}`);
  expect(Math.abs(typed.scrollTop - editing.scrollTop)).toBeLessThan(4);
  expect(typed.caret).toBe((editing.caret ?? 0) + 6);
  expect(await box.inputValue()).toContain(`Note: ${before.top}`);

  // 4. Escape reads again at the same place; and again with Done
  await box.press("Escape");
  await expect(box).toHaveCount(0);
  await expect(note.getByText("Note: Paragraph")).toBeVisible();
  const back = await look(page);
  console.log(`[${where}] Escape → read: scrollTop ${typed.scrollTop} → ${back.scrollTop}; first block "${back.top}" at ${back.offset}px (was ${before.offset}px)`);
  expect(back.top).toBe(`Note: ${before.top}`.slice(0, 20));
  expect(Math.abs((back.offset ?? 0) - (before.offset ?? 0))).toBeLessThan(8);
  expect(Math.abs(back.scrollTop - before.scrollTop)).toBeLessThan(8);
  await expect.poll(async () => (await under(`${PREFIX}${title}`))[0]?.content ?? "", { timeout: 10_000 }).toContain(`Note: ${before.top}`);

  await scrollTo(page, "Paragraph 5.6:");
  const before2 = await look(page);
  await tap(note.getByRole("button", { name: "Edit", exact: true }));
  await expect(box).toBeFocused();
  const editing2 = await look(page);
  expect(editing2.after).toBe(before2.top);
  await tap(note.getByRole("button", { name: "Done" }));
  await expect(box).toHaveCount(0);
  const back2 = await look(page);
  console.log(`[${where}] Edit → Done: scrollTop ${before2.scrollTop} → ${editing2.scrollTop} → ${back2.scrollTop}; block at ${before2.offset}px → ${back2.offset}px`);
  expect(back2.top).toBe(before2.top);
  expect(Math.abs((back2.offset ?? 0) - (before2.offset ?? 0))).toBeLessThan(8);
}

test.describe("Vault: reading a note, and writing in it", () => {
  test.beforeEach(cleanup);
  test.afterAll(cleanup);

  test("on a computer: taps read; Edit keeps the place and the caret there; typing, Escape and Done keep it too", async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1280, height: 800 });
    await readEditRead(page, "computer");
  });

  test("on a phone: the same, the page itself scrolling", async ({ page }) => {
    test.setTimeout(90_000);
    await readEditRead(page, "phone");
  });

  test("a published note: Cancel with words not saved asks first, and Discard leaves the vault's words as they were", async ({ page }) => {
    test.setTimeout(60_000);
    const title = `Published ${Date.now().toString(36)}`;
    await api(hub(), "POST", "notes", { path: `${PREFIX}${title}`, content: `# ${title}\n\nThe menu for Friday.`, tags: ["publish"] });
    const note = await openNote(page, title);
    await note.getByRole("button", { name: "Edit", exact: true }).click();
    const box = note.getByRole("textbox", { name: "The note's words" });
    await box.press("Control+End");
    await box.pressSequentially(" And soup.");
    await expect(note.getByText("Published · Save to update")).toBeVisible();
    await note.getByRole("button", { name: "Cancel" }).click();
    await expect(note.getByText("Discard changes?")).toBeVisible();
    await expect(box).toHaveValue(/And soup\./);
    await shot(page, "published-discard");
    await note.getByRole("button", { name: "Keep editing" }).click();
    await expect(box).toHaveValue(/And soup\./);
    await box.press("Escape");
    await expect(note.getByText("Discard changes?")).toBeVisible();
    await note.getByRole("button", { name: "Discard" }).click();
    await expect(box).toHaveCount(0);
    await expect(note).not.toContainText("And soup.");
    expect((await under(`${PREFIX}${title}`))[0]?.content).toBe(`# ${title}\n\nThe menu for Friday.`);
  });
});
