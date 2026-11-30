// Languages as a daily coach (applets/languages.tsx, T-541) against a real hub, on a phone 412×915, on a synthetic deck
// shaped like a real one: twenty Spanish words with a saved sound and twenty-one Sanskrit words, a week of reviews
// written in the old SM-2 lines on a few of them. Today opens on Spanish with a plan, each line with its reason; a
// review's answer side plays the word, slowly, and records his own attempt beside it, kept only on Keep; the old cards
// move to FSRS by replaying their lines; the Words list shows each word's band.
// WALKTHROUGH_DIR=<dir> keeps a screenshot of each screen; BEFORE=1 only takes them (for the code before this change).
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "./test";
import { appletRecord } from "../applets/record.ts";
import { api, hubState, record, VAULT } from "./hub";

test.use({ storageState: "e2e/.signed-in.json", viewport: { width: 412, height: 915 }, launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] } });
test.setTimeout(300_000);
const BEFORE = !!process.env.BEFORE;
const shot = (page: Page, name: string) => (process.env.WALKTHROUGH_DIR ? page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/${name}.png` }) : Promise.resolve());
const starter = JSON.parse(readFileSync(new URL("./fixtures/languages/starter.json", import.meta.url), "utf8")) as { words: { path: string; types: string[]; fields: Record<string, string>; body: string }[] };
const day = (d = 0) => { const t = new Date(Date.now() + d * 86_400_000); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`; };
type Note = { id: string; path: string; content?: string; metadata?: Record<string, unknown> };

// a week of reviews, as the SM-2 applet wrote them: [days ago, rating, peeked?]; then the SM-2 fields it left
type Review = [ago: number, rating: "Again" | "Hard" | "Good" | "Easy", peeked?: true];
const WEEK: Record<string, { reviews: Review[]; due: number; interval: number; state?: string; lapses?: number }> = {
  "Words/Spanish/el agua picture-to-word": { reviews: [[6, "Good"], [5, "Good"], [2, "Good"]], due: 5, interval: 7 },
  "Words/Spanish/el pan picture-to-word": { reviews: [[6, "Good"], [5, "Again", true], [5, "Good"], [4, "Good"]], due: -1, interval: 3 },
  "Words/Spanish/la casa picture-to-word": { reviews: [[6, "Good"], [4, "Hard"], [1, "Again"], [1, "Again"], [1, "Good"]], due: 0, interval: 1, lapses: 1 },
  "Words/Spanish/el sol sound": { reviews: [[6, "Easy"], [2, "Good"]], due: 0, interval: 2 },
  "Words/Spanish/la luna picture-to-word": { reviews: [[5, "Good"], [3, "Good", true]], due: 0, interval: 3 },
  "Words/Spanish/el árbol picture-to-word": { reviews: [[6, "Easy"], [2, "Easy"]], due: 20, interval: 22 },
  "Words/Spanish/la mano word-to-meaning": { reviews: [[6, "Good"]], due: -5, interval: 1 },
  "Words/Spanish/el corazón script": { reviews: [[3, "Good"]], due: -2, interval: 1 },
  "Words/Sanskrit/अथ picture-to-word": { reviews: [[6, "Good"], [5, "Good"]], due: 1, interval: 3 },
  "Words/Sanskrit/योग picture-to-word": { reviews: [[6, "Again"], [6, "Good"]], due: -5, interval: 1 },
};
const line = ([ago, rating, peeked]: Review, i: number) => `- ${day(-ago)} 19-${String(10 + i).padStart(2, "0")} · ${rating} · new → 1d · ease 2.50 · due ${day(-ago + 1)}${peeked ? " · peeked" : ""}`;

test("Languages: Today's plan opens on Spanish, a review plays, slows and records, old cards move to FSRS, words show their bands", async ({ page }) => {
  const h = hubState();
  const made: string[] = [];
  const upload = async (file: string, type: string): Promise<string> => {
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(readFileSync(new URL(`./fixtures/languages/${file}`, import.meta.url)))], { type }), file);
    const up = await fetch(`${h.origin}/vault/${VAULT}/api/storage/upload`, { method: "POST", headers: { authorization: `Bearer ${h.token}` }, body: form });
    expect(up.status).toBeLessThan(300);
    return String(((await up.json()) as { path: string }).path).replace(/^\/?(api\/storage\/)?/, "");
  };
  try {
    for (const w of starter.words) {
      const spanish = w.fields.language === "spanish";
      // each Spanish word has its saved sound, as Uni's speech job leaves it
      const sound = spanish ? `/api/storage/${await upload("sol.mp3", "audio/mpeg")}` : null;
      const fields = sound ? { ...w.fields, sound, sound_by: "a speech job", sound_text: w.path.split("/").pop()! } : w.fields;
      const rec = await api(h, "POST", "notes", { path: w.path, content: "", types: w.types, metadata: fields }) as Note;
      made.push(rec.id);
      if (sound) await api(h, "POST", `notes/${rec.id}/attachments`, { path: sound.replace(/^\/api\/storage\//, ""), mimeType: "audio/mpeg" });
      for (const ask of ["picture-to-word", "word-to-meaning", "script", ...(sound ? ["sound"] : [])]) {
        const week = WEEK[`${w.path} ${ask}`];
        const name = w.path.slice("Words/".length);
        const metadata = week
          ? { word: w.path, ask, language: w.fields.language, state: week.state ?? "review", due: day(week.due), interval: week.interval, ease: 2.5, reps: week.reviews.length, lapses: week.lapses ?? 0, last_reviewed: `${day(-week.reviews[week.reviews.length - 1][0])}T19:30:00.000Z` }
          : { word: w.path, ask, language: w.fields.language, state: "new", due: day(-7), interval: 0, ease: 2.5, reps: 0, lapses: 0 };
        const card = await api(h, "POST", "notes", { path: `Cards/${name} ${ask}`, content: week ? `${week.reviews.map(line).join("\n")}\n` : "", types: ["card"], metadata }) as Note;
        made.push(card.id);
      }
    }
    const applet = await record(h, "create", appletRecord("languages"));
    made.push(applet.id);
    await page.goto(`/v/${VAULT}/a/${applet.id}`);
    await page.getByRole("button", { name: "Allow" }).click();
    const f = page.frameLocator("iframe.applet-frame:visible");
    await expect(f.getByRole("heading", { name: "Languages" })).toBeVisible({ timeout: 60_000 });

    if (BEFORE) {
      await expect(f.getByRole("button", { name: "Review", exact: true })).toBeVisible({ timeout: 60_000 });
      await shot(page, "coach-before-01-today");
      await f.getByRole("region", { name: "By language" }).getByRole("button", { name: /Spanish/ }).click();
      for (let i = 0; i < 12; i++) {
        await f.getByRole("button", { name: "Show answer" }).click();
        if (await f.locator("audio.lang-audio").count()) break;
        await f.getByRole("button", { name: /^Good, next in/ }).click();
      }
      await shot(page, "coach-before-02-answer");
      await f.getByRole("button", { name: "← Today" }).click();
      await f.getByRole("button", { name: /^Words · / }).click();
      await f.getByRole("button", { name: "Spanish", exact: false }).first().click();
      await shot(page, "coach-before-03-words");
      return;
    }

    // Today: Spanish first, the plan with a reason on each line
    const plan = f.getByRole("region", { name: "Today's plan" });
    await expect(plan).toBeVisible({ timeout: 60_000 });
    await expect(f.getByRole("navigation", { name: "Language" }).getByRole("button", { name: /Spanish/ })).toHaveAttribute("aria-current", "page");
    await expect(plan).toContainText(/\d+ reviews?/);
    await expect(plan).toContainText("most at risk first");
    await expect(plan).toContainText("5 new words");
    await expect(plan).toContainText(/#\d+ on your list/);
    await expect(plan).toContainText("Ear drill");
    await expect(plan).toContainText("Shadowing");
    await expect(plan.getByText("coming", { exact: true })).toHaveCount(2);
    await expect(f.getByRole("region", { name: "This week" })).toContainText(/of the top 1,000/);
    await expect(f.getByRole("region", { name: "Slipping" })).toContainText("la casa");
    await shot(page, "coach-after-01-today");

    // swap a new word: another takes its place
    const firstNew = (await plan.getByRole("button", { name: /^Swap / }).first().getAttribute("aria-label"))!.replace(/^Swap /, "");
    await plan.getByRole("button", { name: `Swap ${firstNew}` }).click();
    await expect(plan.getByRole("button", { name: `Swap ${firstNew}` })).toHaveCount(0);
    await expect(plan).toContainText("5 new words");

    // a review: the most at risk first; on a word with a sound, the answer side plays it, slowly, and records him
    await f.getByRole("button", { name: /^Start · / }).click();
    for (let i = 0; i < 20; i++) {
      await f.getByRole("button", { name: "Show answer" }).click();
      if (await f.getByRole("button", { name: "Slow" }).count()) break;
      await f.getByRole("button", { name: /^Good, next in/ }).click();
    }
    await expect(f.getByRole("button", { name: "Listen" })).toBeVisible();
    await expect(f.getByRole("button", { name: "Slow" })).toBeVisible();
    await expect(f.getByRole("button", { name: "Record yourself" })).toBeVisible();
    await f.getByRole("button", { name: "Slow" }).click();
    await expect.poll(() => f.locator("audio.lang-model").evaluate((a) => (a as HTMLAudioElement).playbackRate)).toBeLessThan(1);
    await shot(page, "coach-after-02-answer");
    await f.getByRole("button", { name: "Record yourself" }).click();
    const sheet = page.getByRole("dialog", { name: "Recording for Languages" });
    await expect(sheet.getByRole("timer")).toContainText("0:01", { timeout: 30_000 });
    await sheet.getByRole("button", { name: "Send" }).click();
    await expect(sheet).toBeHidden();
    await expect(f.getByRole("button", { name: "Play yours" })).toBeVisible();
    await expect(f.getByRole("button", { name: "Keep" })).toBeVisible();
    await shot(page, "coach-after-03-compare");
    const heading = (await f.getByRole("heading", { level: 1 }).first().textContent()) ?? "";
    expect(heading).toBe("Spanish");
    await f.getByRole("button", { name: "Keep" }).click();
    await expect(f.getByText("Kept on the word.")).toBeVisible({ timeout: 20_000 });
    const words = await api(h, "GET", `notes?path_prefix=${encodeURIComponent("Words/Spanish/")}&include_metadata=true&limit=100`) as Note[];
    expect(words.filter((w) => typeof w.metadata?.attempt === "string")).toHaveLength(1);
    expect(words.every((w) => typeof w.metadata?.sound === "string")).toBe(true);
    await f.getByRole("button", { name: /^Good, next in/ }).click();

    // an old card reviewed now: its lines kept, a new one after them, and the schedule FSRS's
    const read = async () => (await api(h, "GET", `notes?path_prefix=${encodeURIComponent("Cards/")}&include_metadata=true&include_content=true&limit=200`) as Note[]).filter((c) => typeof c.metadata?.stability === "number");
    await expect.poll(async () => (await read()).length, { timeout: 20_000 }).toBeGreaterThan(0);
    const moved = await read();
    for (const c of moved) {
      expect(c.metadata).not.toHaveProperty("ease");
      expect(c.metadata?.difficulty).toEqual(expect.any(Number));
      const old = WEEK[`Words/${c.path.slice("Cards/".length)}`];
      const lines = (c.content ?? "").trim().split("\n");
      if (old) expect(lines.slice(0, old.reviews.length)).toEqual(old.reviews.map(line));
      expect(lines[lines.length - 1]).toMatch(new RegExp(`^- ${day()} \\d{2}-\\d{2} · \\w+ · .* · due \\d{4}-\\d{2}-\\d{2}`));
    }

    // Words: each with its band, weakest first
    await f.getByRole("button", { name: "← Today" }).click();
    await f.getByRole("button", { name: /^Words · / }).click();
    await f.getByRole("navigation", { name: "Language" }).getByRole("button", { name: /Spanish/ }).click();
    await f.getByRole("navigation", { name: "Sort" }).getByRole("button", { name: "Weakest first" }).click();
    const list = f.getByRole("region", { name: /^Spanish · / });
    await expect(list).toContainText("shaky");
    await expect(list).toContainText("new");
    await expect(list.getByRole("button").first()).toContainText(/shaky/);
    await shot(page, "coach-after-04-words");
  } finally {
    const all: Note[] = [];
    for (const prefix of ["Words/", "Cards/", "Lists/"]) all.push(...await api(h, "GET", `notes?path_prefix=${encodeURIComponent(prefix)}&limit=500`) as Note[]);
    for (const id of new Set([...made, ...all.map((n) => n.id)])) await api(h, "DELETE", `notes/${id}`).catch(() => {});
  }
});
