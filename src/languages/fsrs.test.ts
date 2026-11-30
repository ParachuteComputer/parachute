// The scheduler in applets/languages.tsx: FSRS-6, ported from ts-fsrs 6.0.1 (MIT) into the applet's pure block, which
// can import nothing. fsrs-golden.json is ts-fsrs's own output (FSRS6Algorithm, default weights, short-term on: the
// stability, difficulty, recall and interval at 90% after each review of five histories), so the port is held to the
// package, not to a copy of its formulas. Then the applet's own rules around it: whole days, "again today" in place of
// minute steps, a peek, the review line, and moving an SM-2 card over by replaying its lines.
import { describe, expect, it } from "vitest";
import golden from "./fsrs-golden.json";
import { L } from "./applet";

const { addDays, daysBetween, formatReviewLine, fsrsInterval, fsrsStep, forgettingCurve, isDue, newSched, parseReviewLines, previewIntervals, recallChance, replay, schedFields, schedFromCard, schedule } = L;
const TODAY = "2026-11-23";

describe("date helpers", () => {
  it("adds days across month, year and leap-year boundaries, and refuses an impossible date", () => {
    expect(addDays("2026-11-23", 8)).toBe("2026-12-01");
    expect(addDays("2026-12-30", 5)).toBe("2027-01-04");
    expect(addDays("2024-02-28", 1)).toBe("2024-02-29");
    expect(daysBetween("2026-11-29", "2026-11-23")).toBe(-6);
    expect(() => addDays("2026-02-30", 1)).toThrow();
  });
});

describe("FSRS-6, as ts-fsrs 6.0.1 computes it", () => {
  it("matches the package's stability, difficulty, recall and interval after every review", () => {
    for (const seq of golden as { t: number; g: 1 | 2 | 3 | 4; r: number | null; s: number; d: number; ivl: number }[][]) {
      let m: { stability: number; difficulty: number } | null = null;
      for (const step of seq) {
        if (m) expect(forgettingCurve(step.t, m.stability)).toBeCloseTo(step.r!, 8);
        m = fsrsStep(m, step.t, step.g);
        expect(m.stability).toBeCloseTo(step.s, 8);
        expect(m.difficulty).toBeCloseTo(step.d, 8);
        expect(fsrsInterval(m.stability)).toBe(step.ivl);
      }
    }
  });
});

describe("the applet's schedule, in whole days", () => {
  it("a new card: Again or Hard keep it for today, Good and Easy graduate it, Easy further", () => {
    const n = newSched(TODAY);
    expect(isDue(n, TODAY)).toBe(true);
    for (const r of ["again", "hard"] as const) expect(schedule(n, r, TODAY).card).toMatchObject({ state: "learning", interval: 0, due: TODAY, reps: 1 });
    const good = schedule(n, "good", TODAY).card, easy = schedule(n, "easy", TODAY).card;
    expect(good).toMatchObject({ state: "review", interval: 2, due: "2026-11-25", stability: 2.3065 });
    expect(easy.interval).toBe(8);
    expect(previewIntervals(n, TODAY)).toEqual({ again: 0, hard: 0, good: 2, easy: 8 });
  });

  it("a card in review grows on Good, less on Hard, more on Easy; Again sends it to relearn today, a lapse", () => {
    const c = schedule(newSched(TODAY), "good", TODAY).card;
    const later = c.due;
    const p = previewIntervals(c, later);
    expect(p.hard).toBeLessThan(p.good);
    expect(p.good).toBeLessThan(p.easy);
    expect(p.good).toBe(11);
    const lapse = schedule(c, "again", later);
    expect(lapse.card).toMatchObject({ state: "relearning", interval: 0, due: later, lapses: 1 });
    expect(lapse.recall).toBeCloseTo(0.90949326, 6);
    // relearned the same day: graduates again, by FSRS's same-day stability
    expect(schedule(lapse.card, "good", later).card).toMatchObject({ state: "review", interval: 1 });
  });

  it("recall chance: none before the first review, falling with the days since the last", () => {
    const c = schedule(newSched(TODAY), "good", TODAY).card;
    expect(recallChance(newSched(TODAY), TODAY)).toBeNull();
    expect(recallChance(c, TODAY)).toBe(1);
    expect(recallChance(c, "2026-11-25")!).toBeCloseTo(0.909, 3);
    expect(recallChance(c, "2026-12-03")!).toBeLessThan(0.8);
  });
});

describe("a peek", () => {
  // The word shown before the answer is not a recall: it counts as Again for the schedule (FSRS models whether he
  // retrieved the word, and he didn't), but not as a lapse, since he didn't get it wrong either.
  it("counts as Again for the schedule, whatever was pressed, and not as a lapse", () => {
    const c = schedule(newSched(TODAY), "good", TODAY).card;
    const peeked = schedule(c, "good", c.due, true);
    const again = schedule(c, "again", c.due);
    expect(peeked.counted).toBe("again");
    expect(peeked.card.stability).toBe(again.card.stability);
    expect(peeked.card).toMatchObject({ state: "relearning", interval: 0, lapses: 0 });
    expect(previewIntervals(c, c.due, true)).toEqual({ again: 0, hard: 0, good: 0, easy: 0 });
  });

  it("on a card's first review, with nothing to recall yet, counts as Hard: again today, not at the top difficulty", () => {
    const first = schedule(newSched(TODAY), "again", TODAY, true);
    expect(first.counted).toBe("hard");
    expect(first.card).toMatchObject({ state: "learning", interval: 0, lapses: 0, difficulty: fsrsStep(null, 0, 2).difficulty });
    expect(first.card.difficulty).toBeLessThan(fsrsStep(null, 0, 1).difficulty);
  });
});

describe("the review line, and reading the lines back", () => {
  it("writes the answer pressed, the intervals, the recall before it, the due day and a peek", () => {
    const c = schedule(newSched(TODAY), "good", TODAY);
    expect(formatReviewLine(c, "2026-11-23 19-05")).toBe("- 2026-11-23 19-05 · Good · new → 2d · due 2026-11-25");
    const next = schedule(c.card, "good", "2026-11-25", true);
    expect(formatReviewLine(next, "2026-11-25 08-00", true)).toBe("- 2026-11-25 08-00 · Good · 2d → relearning · recall 91% · due 2026-11-25 · peeked");
  });

  it("reads lines of both schedulers, SM-2's and this one's", () => {
    const body = [
      "- 2026-11-22 09-00 · Good · new → 1d · ease 2.50 · due 2026-11-23",
      "- 2026-11-23 08-10 · Again · 1d → relearning · ease 2.30 · due 2026-11-23 · peeked",
      "a note he wrote",
      "- 2026-11-23 08-12 · Easy · relearning → 2d · recall 100% · due 2026-11-25",
    ].join("\n");
    expect(parseReviewLines(body)).toEqual([
      { day: "2026-11-22", minute: 540, rating: "good", peeked: false, sm2: true },
      { day: "2026-11-23", minute: 490, rating: "again", peeked: true, sm2: true },
      { day: "2026-11-23", minute: 492, rating: "easy", peeked: false, sm2: false },
    ]);
  });
});

describe("moving an SM-2 card to FSRS", () => {
  // shaped like the real deck: SM-2's fields (ease, interval, its due) and its lines
  const sm2 = { word: "Words/Spanish/el pan", ask: "picture-to-word", language: "spanish", state: "review", due: "2026-11-29", interval: 4, ease: 2.5, reps: 1, lapses: 0, last_reviewed: "2026-11-26T02:21:00.000Z" };
  const body = [
    "- 2026-11-25 19-19 · Again · new → learning · ease 2.50 · due 2026-11-25",
    "- 2026-11-25 19-20 · Again · new → learning · ease 2.50 · due 2026-11-25",
    "- 2026-11-25 19-20 · Hard · new → learning · ease 2.50 · due 2026-11-25",
    "- 2026-11-25 19-21 · Easy · new → 4d · ease 2.50 · due 2026-11-29",
  ].join("\n") + "\n";

  it("replays every line, in the local days they were written (not last_reviewed's UTC day), to a due day", () => {
    const s = schedFromCard(sm2, body, "2026-11-29");
    let m: { stability: number; difficulty: number } | null = null;
    for (const g of [1, 1, 2, 4] as const) m = fsrsStep(m, 0, g);
    expect(s).toMatchObject({ state: "review", reps: 4, lapses: 0, last: "2026-11-25", stability: m!.stability, difficulty: m!.difficulty });
    // Easy goes a day past Good, which after three misses that day is FSRS's shortest, one day
    expect(fsrsInterval(m!.stability)).toBe(1);
    expect(s).toMatchObject({ interval: 2, due: "2026-11-27" });
    expect(replay(parseReviewLines(body))).toEqual(s);
  });

  it("writes the schedule back without SM-2's ease, and nothing of the body is lost", () => {
    const s = schedFromCard(sm2, body, "2026-11-29");
    const f = schedFields(s, "2026-11-29T10:00:00.000Z");
    expect(f).toMatchObject({ state: "review", due: s.due, interval: s.interval, stability: s.stability, difficulty: s.difficulty, reps: 4, lapses: 0, ease: null });
    // once answered here, the fields are read as they are (a hand-set due stands)
    const answered = `${body}- 2026-11-29 08-00 · Good · 2d → 5d · recall 90% · due 2026-12-04\n`;
    expect(schedFromCard({ ...sm2, ...f, due: "2026-12-24" }, answered, "2026-11-29").due).toBe("2026-12-24");
    // an old build answering after: its line counts, its SM-2 fields don't
    const more = `${body}- 2026-11-29 08-00 · Good · 4d → 10d · ease 2.50 · due 2026-12-09\n`;
    expect(schedFromCard({ ...sm2, ...f, interval: 10, reps: 2 }, more, "2026-11-29").reps).toBe(5);
  });

  it("gives every card a due day: a new card's stays as made; one with a schedule but no lines starts from its interval", () => {
    expect(schedFromCard({ state: "new", due: "2026-11-20", interval: 0, ease: 2.5 }, "", TODAY)).toMatchObject({ state: "new", due: "2026-11-20", reps: 0 });
    const bare = schedFromCard({ state: "review", due: "2026-11-30", interval: 9, ease: 2.5, reps: 3, lapses: 1 }, "", TODAY);
    expect(bare).toMatchObject({ state: "review", due: "2026-11-30", interval: 9, stability: 9, reps: 3, lapses: 1 });
    expect(bare.difficulty).toBeGreaterThanOrEqual(1);
    expect(schedFromCard(undefined, "", TODAY)).toEqual(newSched(TODAY));
  });

  it("a card scheduled by hand, once answered here, keeps the schedule that answer wrote", () => {
    const hand = { state: "review", due: "2026-11-23", interval: 60, reps: 5, lapses: 0 };
    const before = schedFromCard(hand, "", TODAY);
    const res = schedule(before, "good", TODAY);
    expect(res.card.interval).toBeGreaterThan(60);
    const body = `${formatReviewLine(res, "2026-11-23 09-00")}\n`;
    expect(schedFromCard({ ...hand, ...schedFields(res.card, "2026-11-23T09:00:00Z") }, body, TODAY)).toEqual({ ...res.card, reps: 6 });
  });

  it("a peek on a line SM-2 wrote counts as Again too, whatever was pressed then: it was never a recall", () => {
    const old = "- 2026-11-01 09-00 · Good · new → 1d · ease 2.50 · due 2026-11-02\n- 2026-11-03 09-00 · Good · 1d → 3d · ease 2.50 · due 2026-11-06 · peeked\n";
    const unpeeked = replay(parseReviewLines(old.replace(" · peeked", "")))!;
    expect(replay(parseReviewLines(old))).toMatchObject({ state: "relearning", lapses: 0 });
    expect(replay(parseReviewLines(old))!.stability).toBeLessThan(unpeeked.stability);
  });

  it("every card of a deck like the real one gets a schedule and keeps its history", () => {
    const deck = Array.from({ length: 123 }, (_, i) => i < 4 ? body : "");
    for (const b of deck) {
      const s = schedFromCard(b ? sm2 : { state: "new", due: "2026-11-25", interval: 0, ease: 2.5, reps: 0, lapses: 0 }, b, "2026-11-29");
      expect(s.due).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(s.reps).toBe(parseReviewLines(b).length);
    }
  });
});
