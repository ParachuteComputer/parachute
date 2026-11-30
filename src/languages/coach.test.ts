// The coach in applets/languages.tsx, on a small deck built from review lines as the applet writes them: Today's plan
// (reviews most at risk first, new words in frequency order skipping words he has begun, a reason on each line), each
// word's strength and band, what is slipping, and the weekly line.
import { describe, expect, it } from "vitest";
import { L } from "./applet";

const { addDays, cardBand, lemmaOf, parseReviewLines, parseWordList, planLines, planToday, slipping, SPANISH_TOP, studyMinutes, weeklyProgress, wordStrength, schedFromCard } = L;
type PlanCard = Parameters<typeof planToday>[0][number];
const TODAY = "2026-11-29";

/** A card from its review lines: [days ago, "HH-MM", rating, peeked?]. */
const card = (id: string, word: string, ask: string, reviews: [number, string, string, boolean?][] = [], made = -10): PlanCard => {
  const body = reviews.map(([ago, hm, r, p]) => `- ${addDays(TODAY, -ago)} ${hm} · ${r} · x → y · due ${TODAY}${p ? " · peeked" : ""}`).join("\n");
  const lines = parseReviewLines(body);
  return { id, word: `Words/Spanish/${word}`, language: "spanish", ask, sched: schedFromCard({ state: "new", due: addDays(TODAY, made) }, body, TODAY), lines } as PlanCard;
};
const word = (w: string) => ({ path: `Words/Spanish/${w}`, language: "spanish", word: w });

describe("the frequency list", () => {
  it("a Spanish word's lemma leaves out its article; the list is a thousand lemmas, commonest first", () => {
    expect(lemmaOf("el agua", "spanish")).toBe("agua");
    expect(lemmaOf("La Casa", "spanish")).toBe("casa");
    expect(lemmaOf("comer", "spanish")).toBe("comer");
    expect(SPANISH_TOP).toHaveLength(1000);
    expect(SPANISH_TOP.slice(0, 3)).toEqual(["de", "ella", "que"]);
    expect(SPANISH_TOP.indexOf("casa")).toBeLessThan(SPANISH_TOP.indexOf("perro"));
    expect(new Set(SPANISH_TOP).size).toBe(1000);
    // no names, letters or noises: every entry a lower-case word
    for (const w of ["ox", "uh", "s", "OK", "José", "Madrid", "aforar"]) expect(SPANISH_TOP).not.toContain(w);
    expect(SPANISH_TOP.every((w) => w === w.toLowerCase())).toBe(true);
  });
});

describe("Today's plan", () => {
  it("reviews due: those being learned first, then the lowest chance of recall first", () => {
    const cards = [
      card("ok", "el sol", "sound", [[2, "09-00", "Good"]]), // due today, recall about 90%
      card("risky", "la mano", "picture-to-word", [[9, "09-00", "Good"]]), // a week overdue
      card("learning", "el pan", "picture-to-word", [[0, "08-00", "Again"]]),
      card("notyet", "el árbol", "picture-to-word", [[1, "09-00", "Easy"]]),
    ];
    const plan = planToday(cards, ["el sol", "la mano", "el pan", "el árbol"].map(word), { language: "spanish", today: TODAY, list: SPANISH_TOP });
    expect(plan.reviews.map((c) => c.id)).toEqual(["learning", "risky", "ok"]);
    const lines = planLines(plan);
    expect(lines[0]).toMatchObject({ key: "reviews", title: "3 reviews" });
    expect(lines[0].reason).toBe("Due now, the most at risk first: el pan (being learned), la mano 78%, el sol 91%");
  });

  it("new words: up to N in frequency order, skipping words begun, those started today counted, swaps passed over", () => {
    const words = ["el perro", "la casa", "el agua", "comer", "despacio", "el sol"].map(word);
    const fresh = (w: string) => [card(`${w} p`, w, "picture-to-word"), card(`${w} m`, w, "word-to-meaning")];
    const cards = [...fresh("el perro"), ...fresh("la casa"), ...fresh("el agua"), ...fresh("comer"), ...fresh("despacio"), card("sol", "el sol", "sound", [[3, "09-00", "Good"]])];
    const list = ["casa", "agua", "sol", "comer", "perro"];
    const plan = planToday(cards, words, { language: "spanish", today: TODAY, newWords: 3, list });
    expect(plan.fresh.map((f) => [f.word, f.rank, f.card.id])).toEqual([["la casa", 1, "la casa p"], ["el agua", 2, "el agua p"], ["comer", 4, "comer p"]]);
    expect(plan.unstarted).toBe(5);
    // swap la casa: the next in line takes its place
    expect(planToday(cards, words, { language: "spanish", today: TODAY, newWords: 3, list, skip: ["Words/Spanish/la casa"] }).fresh.map((f) => f.word)).toEqual(["el agua", "comer", "el perro"]);
    // a word started today counts against the five; a word not on the list comes after those that are
    const started = [...cards.filter((c) => !c.word.endsWith("la casa")), card("casa p", "la casa", "picture-to-word", [[0, "08-00", "Good"]]), card("casa m", "la casa", "word-to-meaning")];
    expect(planToday(started, words, { language: "spanish", today: TODAY, newWords: 3, list }).fresh.map((f) => f.word)).toEqual(["el agua", "comer"]);
    expect(planToday(cards, words, { language: "spanish", today: TODAY, newWords: 5, list }).fresh.map((f) => f.word)).toEqual(["la casa", "el agua", "comer", "el perro", "despacio"]);
    const lines = planLines(plan);
    expect(lines.find((l) => l.key === "new")).toMatchObject({ title: "3 new words", reason: "Commonest first, from your list" });
    expect(lines.find((l) => l.key === "new:Words/Spanish/la casa")).toMatchObject({ title: "la casa", reason: "#1 on your list" });
  });

  it("when his own new words run out, it names the next on the list he hasn't got, and makes nothing up", () => {
    const plan = planToday([card("sol", "el sol", "sound", [[3, "09-00", "Good"]])], [word("el sol")], { language: "spanish", today: TODAY, list: ["de", "sol", "casa", "agua"] });
    expect(plan.fresh).toEqual([]);
    expect(plan.next.map((n) => n.lemma)).toEqual(["de", "casa", "agua"]);
    expect(planLines(plan).find((l) => l.key === "new")).toMatchObject({ title: "No new words left", reason: "Next on your list: de, casa, agua. Add one to learn it." });
  });

  it("a begun word's next new card comes one a day, never with another card of the word due today", () => {
    const cards = [
      card("a1", "el agua", "picture-to-word", [[3, "09-00", "Easy"]]), card("a2", "el agua", "word-to-meaning"), card("a3", "el agua", "script"),
      card("b1", "el pan", "picture-to-word", [[2, "09-00", "Good"]]), card("b2", "el pan", "word-to-meaning"),
    ];
    const plan = planToday(cards, [word("el agua"), word("el pan")], { language: "spanish", today: TODAY, list: SPANISH_TOP });
    expect(plan.reviews.map((c) => c.id)).toEqual(["b1"]);
    expect(plan.siblings.map((c) => c.id)).toEqual(["a2"]);
  });

  it("with no list (Sanskrit), new words come in the order he added them, and a reason names a word once", () => {
    const words = ["el agua", "el pan"].map(word);
    const cards = [card("a1", "el agua", "picture-to-word", [[9, "09-00", "Good"]]), card("a2", "el agua", "script", [[8, "09-00", "Good"]]), card("p1", "el pan", "picture-to-word")];
    const lines = planLines(planToday(cards, words, { language: "spanish", today: TODAY, list: [] }));
    expect(lines.find((l) => l.key === "reviews")!.reason).toBe("Due now, the most at risk first: el agua 78%");
    expect(lines.find((l) => l.key === "new")!.reason).toBe("In the order you added them");
    expect(lines.find((l) => l.key === "new:Words/Spanish/el pan")!.reason).toBe("Next of your words");
  });

  it("the ellipsis counts words, not cards; none a day says new words are paused", () => {
    const cards = [card("a1", "el agua", "picture-to-word", [[9, "09-00", "Good"]]), card("a2", "el agua", "script", [[9, "09-00", "Good"]]), card("b1", "el pan", "sound", [[9, "09-00", "Good"]]), card("c1", "el sol", "sound", [[9, "09-00", "Good"]])];
    const plan = planToday(cards, ["el agua", "el pan", "el sol"].map(word), { language: "spanish", today: TODAY, newWords: 0, list: SPANISH_TOP });
    const lines = planLines(plan);
    expect(lines[0]).toMatchObject({ title: "4 reviews" });
    expect(lines[0].reason).not.toContain("…");
    expect(lines.find((l) => l.key === "new")).toMatchObject({ title: "New words paused" });
  });

  it("a pasted list loses its bullets and numbers", () => {
    expect(parseWordList("1. casa\n2) perro\n- 10 gatos\n• agua, sol\n\ncasa")).toEqual(["casa", "perro", "10 gatos", "agua", "sol"]);
  });

  it("ear drill and shadowing are there, said to be coming, with nothing made up", () => {
    const lines = planLines(planToday([], [], { language: "spanish", today: TODAY, list: SPANISH_TOP }));
    expect(lines.filter((l) => l.coming).map((l) => l.key)).toEqual(["ear", "shadow"]);
    expect(lines.find((l) => l.key === "ear")!.ids).toEqual([]);
  });
});

describe("strength, bands and slipping", () => {
  it("a card's band from its stability: new, shaky (being learned or under a week), solid (to three weeks), known", () => {
    expect(cardBand(card("n", "x", "sound").sched)).toBe("new");
    expect(cardBand(card("l", "x", "sound", [[0, "09-00", "Again"]]).sched)).toBe("shaky");
    expect(cardBand(card("g", "x", "sound", [[0, "09-00", "Good"]]).sched)).toBe("shaky");
    expect(cardBand(card("s", "x", "sound", [[30, "09-00", "Good"], [28, "09-00", "Good"]]).sched)).toBe("solid");
    expect(cardBand(card("k", "x", "sound", [[60, "09-00", "Easy"], [52, "09-00", "Easy"]]).sched)).toBe("known");
  });

  it("a word is as strong as its weakest begun card, and not known while a card is still unseen", () => {
    const known = card("k", "x", "sound", [[60, "09-00", "Easy"], [52, "09-00", "Easy"]]);
    const solid = card("s", "x", "sound", [[30, "09-00", "Good"], [28, "09-00", "Good"]]);
    expect(wordStrength([known], TODAY).band).toBe("known");
    expect(wordStrength([known, solid], TODAY)).toMatchObject({ band: "solid" });
    expect(wordStrength([known, card("n", "x", "script")], TODAY).band).toBe("solid");
    expect(wordStrength([card("n", "x", "script")], TODAY)).toEqual({ band: "new", recall: null });
    expect(wordStrength([known, solid], TODAY).recall).toBeCloseTo(Math.min(...[known, solid].map((c) => L.recallChance(c.sched, TODAY)!)), 8);
  });

  it("slipping: recall under 80%, Again twice in a week, or a peek this week", () => {
    expect(slipping(card("fine", "x", "sound", [[2, "09-00", "Good"]]), TODAY)).toEqual([]);
    expect(slipping(card("late", "x", "sound", [[9, "09-00", "Good"]]), TODAY)).toEqual(["recall 78%"]);
    expect(slipping(card("again", "x", "sound", [[5, "09-00", "Again"], [5, "09-01", "Good"], [3, "09-00", "Again"], [3, "09-01", "Good"]]), TODAY)).toContain("Again twice this week");
    expect(slipping(card("peek", "x", "sound", [[1, "09-00", "Good", true], [1, "09-01", "Good"]]), TODAY)).toContain("peeked");
    // older than a week: neither the Agains nor the peek count
    const old = slipping(card("old", "x", "sound", [[30, "09-00", "Again"], [29, "09-00", "Again"], [29, "09-01", "Easy", true], [20, "09-00", "Easy"]]), TODAY);
    expect(old).not.toContain("Again twice this week");
    expect(old).not.toContain("peeked");
  });
});

describe("the weekly line", () => {
  it("minutes from the review times: a minute for each, the gap of a short pause, a new start after a long one", () => {
    const lines = parseReviewLines(["- 2026-11-29 19-10 · Good", "- 2026-11-29 19-10 · Good", "- 2026-11-29 19-11 · Good", "- 2026-11-29 19-13 · Good", "- 2026-11-29 20-00 · Good", "- 2026-11-20 08-00 · Good"].join("\n"));
    expect(studyMinutes(lines, "2026-11-23", "2026-11-29")).toBe(5);
    expect(studyMinutes(lines, "2026-11-16", "2026-11-22")).toBe(1);
    expect(studyMinutes([], "2026-11-16", "2026-11-22")).toBe(0);
  });

  it("words known, minutes and the share of the top thousand begun, each week from the review lines", () => {
    const cards = [
      card("k", "la casa", "sound", [[60, "09-00", "Easy"], [52, "09-00", "Easy"]]),
      card("a", "el agua", "sound", [[3, "09-00", "Good"], [3, "09-01", "Good"]]),
      card("n", "el perro", "sound"),
    ];
    const weeks = weeklyProgress(cards, ["la casa", "el agua", "el perro"].map(word), { language: "spanish", today: TODAY, list: SPANISH_TOP, weeks: 2 });
    expect(weeks).toEqual([
      { from: "2026-11-23", to: TODAY, known: 1, minutes: 2, covered: 2, of: 1000 },
      { from: "2026-11-16", to: "2026-11-22", known: 1, minutes: 0, covered: 1, of: 1000 },
    ]);
  });
});
