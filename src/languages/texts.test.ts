// Sanskrit words drawn from the texts he practises (T-557): how many of his texts hold each word, and Today taking
// new Sanskrit words in that order, with the reason said. Spanish keeps its frequency list (coach.test.ts).
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { L } from "./applet";

const { addDays, planLines, planToday, schedFromCard, textCounts, wordKey } = L;
type PlanCard = Parameters<typeof planToday>[0][number];
const TODAY = "2026-12-01";

const loaded = (file: string, title?: string) => JSON.parse(execFileSync("python3",
  ["-I", "tools/texts/load_text.py", `e2e/fixtures/texts/${file}`, "--print", ...(title ? ["--title", title] : [])], { encoding: "utf8" }));
const FOOD = loaded("food-prayer.json");
const SHEMA = loaded("shema.json");
// a second Sanskrit text holding only the guru verse
const GURU = { ...FOOD, path: "Texts/Guru verse", fields: { ...FOOD.fields, verses: [FOOD.fields.verses[1]] } };

const sk = (iast: string) => ({ path: `Words/Sanskrit/${iast}`, language: "sanskrit", word: L.sanskritPair(iast).deva });
const fresh = (word: { path: string }, n: number): PlanCard => ({ id: `${word.path} c`, word: word.path, language: "sanskrit", ask: "word-to-meaning",
  sched: schedFromCard({ state: "new", due: addDays(TODAY, -n) }, "", TODAY), lines: [] } as PlanCard);

describe("how many of his texts hold a word", () => {
  it("counts each text once, by lemma, compounds too; in Devanagari or IAST alike", () => {
    const n = textCounts([FOOD, GURU, SHEMA]);
    const of = (language: string, word: string, translit: string | null = null) => n[wordKey({ language, word, translit })] ?? 0;
    expect(of("sanskrit", "guru")).toBe(2);
    expect(of("sanskrit", "गुरु")).toBe(2);
    expect(of("sanskrit", "brahman")).toBe(2); // paraṁ brahma is in the guru verse too
    expect(of("sanskrit", "havis")).toBe(1);
    expect(of("sanskrit", "agni")).toBe(1); // brahmāgnau
    expect(of("sanskrit", "yoga")).toBe(0);
    expect(of("hebrew", "שֵׁם", "shem")).toBe(1);
  });
});

describe("Today takes new Sanskrit words by how many of his texts hold them", () => {
  const words = ["havis", "yoga", "guru", "brahman"].map(sk);
  const cards = words.map((w, i) => fresh(w, 10 - i));
  const counts = textCounts([FOOD, GURU]);
  const texts = Object.fromEntries(words.map((w) => [w.path, counts[wordKey({ language: "sanskrit", word: w.word, translit: null })] ?? 0]));

  it("most-shared first, then the order he added them; a word in none of them last", () => {
    const plan = planToday(cards, words, { language: "sanskrit", today: TODAY, newWords: 4, texts });
    expect(plan.fresh.map((f) => f.path)).toEqual(["Words/Sanskrit/guru", "Words/Sanskrit/brahman", "Words/Sanskrit/havis", "Words/Sanskrit/yoga"]);
    const lines = planLines(plan);
    expect(lines.find((l) => l.key === "new")!.reason).toBe("The words most of your texts share first");
    expect(lines.filter((l) => l.key.startsWith("new:")).map((l) => l.reason)).toEqual(["In 2 of your texts", "In 2 of your texts", "In 1 of your texts", "Not in your texts yet"]);
  });

  it("with no texts, as before: the order he added them", () => {
    const plan = planToday(cards, words, { language: "sanskrit", today: TODAY, newWords: 4 });
    expect(plan.fresh.map((f) => f.path)).toEqual(words.map((w) => w.path));
    expect(planLines(plan).find((l) => l.key === "new")!.reason).toBe("In the order you added them");
  });
});
