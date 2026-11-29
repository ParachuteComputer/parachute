// Languages' card fronts (applets/languages.tsx, T-532) against a real hub, on a phone 412 wide, on a deck shaped like a
// real one: the starter words with their cards, none of them with a picture yet. A card never shows only a picture
// idea: with no picture, picture → word shows the word itself. On a card that tests the word (a picture, the spelling,
// the Devanagari, the sound) the word is one tap away, Peek, and a peek is written on the review's line.
// WALKTHROUGH_DIR=<dir> keeps a screenshot of each front.
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "./test";
import { appletRecord } from "../applets/record.ts";
import { api, hubState, record, VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json", viewport: { width: 412, height: 915 } });
test.setTimeout(240_000);
const shot = (page: Page, name: string) => (process.env.WALKTHROUGH_DIR ? page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/${name}.png` }) : Promise.resolve());
const starter = JSON.parse(readFileSync(new URL("./fixtures/languages/starter.json", import.meta.url), "utf8")) as { words: { path: string; types: string[]; fields: Record<string, string>; body: string }[] };
const day = (d = 0) => { const t = new Date(Date.now() + d * 86_400_000); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`; };
type Note = { id: string; path: string; content?: string; metadata?: Record<string, unknown> };

test("Languages: no card shows only a picture idea, and the word is one tap away on every card", async ({ page }) => {
  const h = hubState();
  const made: string[] = [];
  const upload = async (file: string, type: string): Promise<string> => {
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(readFileSync(new URL(`./fixtures/languages/${file}`, import.meta.url)))], { type }), file);
    const up = await fetch(`${h.origin}/vault/${VAULT}/api/storage/upload`, { method: "POST", headers: { authorization: `Bearer ${h.token}` }, body: form });
    expect(up.status).toBeLessThan(300);
    return String(((await up.json()) as { path: string }).path).replace(/^\/?(api\/storage\/)?/, "");
  };
  // the cards to study today, in this order (the most overdue first); every other card is due in a month
  const today: [word: string, ask: string][] = [
    ["Words/Spanish/el agua", "picture-to-word"], ["Words/Spanish/la montaña", "picture-to-word"], ["Words/Spanish/el corazón", "script"],
    ["Words/Sanskrit/चित्त", "script"], ["Words/Spanish/el sol", "sound"], ["Words/Spanish/la casa", "word-to-meaning"],
  ];
  try {
    const lake = await upload("lake.png", "image/png"), sol = await upload("sol.mp3", "audio/mpeg");
    const extra: Record<string, Record<string, string>> = { "Words/Spanish/la montaña": { picture: `/api/storage/${lake}` }, "Words/Spanish/el sol": { sound: `/api/storage/${sol}` } };
    for (const w of starter.words) {
      const more = extra[w.path] ?? {};
      const body = more.picture ? `![A snowy peak in evening light](${more.picture})\n` : "";
      const rec = await api(h, "POST", "notes", { path: w.path, content: body, types: w.types, metadata: { ...w.fields, ...more } }) as Note;
      made.push(rec.id);
      for (const [k, p] of Object.entries(more)) await api(h, "POST", `notes/${rec.id}/attachments`, { path: p.replace(/^\/api\/storage\//, ""), mimeType: k === "picture" ? "image/png" : "audio/mpeg" });
      for (const ask of ["picture-to-word", "word-to-meaning", "script", ...(more.sound ? ["sound"] : [])]) {
        const i = today.findIndex(([word, a]) => word === w.path && a === ask);
        const name = w.path.slice("Words/".length);
        const card = await api(h, "POST", "notes", {
          path: `Cards/${name} ${ask}`, content: "- 2026-11-01 09-00 · Good · new → 3d · ease 2.50 · due 2026-11-04\n", types: ["card"],
          metadata: { word: w.path, ask, language: w.fields.language, state: "review", due: i >= 0 ? day(i - 10) : day(30), interval: 3, ease: 2.5, reps: 1, lapses: 0, last_reviewed: "2026-11-01T09:00:00.000Z" },
        }) as Note;
        made.push(card.id);
      }
    }
    const applet = await record(h, "create", appletRecord("languages"));
    made.push(applet.id);
    await page.goto(`/v/${VAULT}/a/${applet.id}`);
    await page.getByRole("button", { name: "Allow" }).click();
    const f = page.frameLocator("iframe.applet-frame");
    await expect(f.getByRole("heading", { name: "6 cards to review today" })).toBeVisible({ timeout: 60_000 });
    await f.getByRole("button", { name: "Review", exact: true }).click();
    const peek = f.getByRole("button", { name: "Peek at the word" });
    const answer = async () => {
      await f.getByRole("button", { name: "Show answer" }).click();
      const left = Number((await f.getByText(/^\d+ left · /).textContent())?.split(" ")[0]);
      await f.getByRole("button", { name: /^Good, next in/ }).click();
      await expect(left > 1 ? f.getByText(new RegExp(`^${left - 1} left · `)) : f.getByRole("heading", { name: "Done for now" })).toBeVisible({ timeout: 20_000 });
    };

    // 1. picture → word with no picture yet (every card of the real deck): the word itself, not its picture idea
    await expect(f.getByText("6 left · Picture → word")).toBeVisible();
    await shot(page, "01-picture-to-word-no-picture");
    await expect.soft(f.getByText("Cold water poured into a glass")).toHaveCount(0);
    await expect.soft(f.locator("p.lang-big[lang='es']")).toHaveText("el agua");
    await expect.soft(f.getByText("el A-gwa", { exact: true })).toBeVisible();
    await expect.soft(f.getByText("water", { exact: true })).toHaveCount(0);
    await expect.soft(peek).toHaveCount(0);
    await answer();

    // 2. picture → word with its picture: the word hidden, one tap away
    await expect(f.getByText("5 left · Picture → word")).toBeVisible();
    await expect.poll(() => f.locator("img.lang-pic").evaluate((i) => (i as HTMLImageElement).naturalWidth), { timeout: 30_000 }).toBe(480);
    await expect(f.getByText("la montaña")).toHaveCount(0);
    await shot(page, "02-picture-to-word-picture");
    await expect.soft(peek).toBeVisible();
    if (await peek.count()) {
      await peek.click();
      await expect.soft(f.locator("p.lang-big[lang='es']")).toHaveText("la montaña");
      await shot(page, "03-picture-to-word-peeked");
    }
    await answer();

    // 3. the spelling: its meaning, not the picture idea; the word one tap away
    await expect(f.getByText("4 left · Spelling")).toBeVisible();
    await shot(page, "04-spelling");
    await expect.soft(f.getByText("A hand over a beating heart")).toHaveCount(0);
    await expect.soft(f.getByText("heart", { exact: true })).toBeVisible();
    await expect(f.getByText("el corazón")).toHaveCount(0);
    await expect.soft(peek).toBeVisible();
    await answer();

    // 4. Devanagari: the word in IAST, its Devanagari one tap away
    await expect(f.getByText("3 left · Devanagari")).toBeVisible();
    await expect(f.getByText("citta", { exact: true })).toBeVisible();
    await expect(f.getByText("चित्त")).toHaveCount(0);
    await shot(page, "05-devanagari");
    await expect.soft(peek).toBeVisible();
    if (await peek.count()) { await peek.click(); await expect.soft(f.locator("p.lang-deva")).toHaveText("चित्त"); }
    await answer();

    // 5. the sound: the word one tap away
    await expect(f.getByText("2 left · Sound → word")).toBeVisible();
    await expect(f.locator("audio.lang-audio")).toHaveAttribute("src", /^blob:/, { timeout: 30_000 });
    await expect(f.getByText("el sol", { exact: true })).toHaveCount(0);
    await shot(page, "06-sound");
    await expect.soft(peek).toBeVisible();
    await answer();

    // 6. word → meaning: the word is the front
    await expect(f.getByText("1 left · Word → meaning")).toBeVisible();
    await expect(f.locator("p.lang-big[lang='es']")).toHaveText("la casa");
    await expect.soft(peek).toHaveCount(0);
    await shot(page, "07-word-to-meaning");
    await answer();
    await expect(f.getByRole("heading", { name: "Done for now" })).toBeVisible();

    // a peek is on the review's line; a review without one says nothing of it
    const line = async (path: string) => ((await api(h, "GET", `notes?id=${encodeURIComponent(path)}`) as Note).content ?? "").trim().split("\n").pop() ?? "";
    await expect.soft.poll(() => line("Cards/Spanish/la montaña picture-to-word"), { timeout: 15_000 }).toMatch(new RegExp(`^- ${day()} \\d{2}-\\d{2} · Good · 3d → \\d+d · ease 2\\.50 · due \\S+ · peeked$`));
    expect(await line("Cards/Spanish/el agua picture-to-word")).toMatch(new RegExp(`^- ${day()} .* · due \\S+$`));
  } finally {
    const all: Note[] = [];
    for (const prefix of ["Words/", "Cards/"]) all.push(...await api(h, "GET", `notes?path_prefix=${encodeURIComponent(prefix)}&limit=500`) as Note[]);
    for (const id of new Set([...made, ...all.map((n) => n.id)])) await api(h, "DELETE", `notes/${id}`).catch(() => {});
  }
});
