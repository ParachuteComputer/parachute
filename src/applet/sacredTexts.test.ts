// Practice texts in Library (T-557, docs/design/SACRED-TEXTS.md): the text model as the loader writes it
// (tools/texts/load_text.py, run here on the fixtures), where a lemma recurs, which token of a line is which word, the
// fade for chanting from memory, where a line sounds in its recording, and the Languages word a text word makes, read
// back by the Languages applet's own pure block, its cards made, and the line it came from found again.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { transform } from "sucrase";
import { describe, expect, it } from "vitest";
import { L } from "../languages/applet";

// Library is a folder: its pure block is in its helpers file, as written (imports and `export` taken off)
const src = readFileSync(`${process.cwd()}/applets/library/helpers.tsx`, "utf8").replace(/^import[^;]*;\n/gm, "").replace(/^export /gm, "");
const block = src.slice(src.indexOf("// ── pure helpers (tested in src/applet/libraryApplet.test.ts) ──"), src.indexOf("// ── end pure helpers ──"));
const code = transform(block, { transforms: ["typescript"] }).code;
const NAMES = ["readPracticeText", "isPracticeText", "occurrences", "alignTokens", "lineTokens", "fadeLine", "firstLetter", "lineSlice", "lineAt", "chantPlan",
  "placeAt", "verseBlock", "devanagariToIast", "textWordRecord", "wordKeyOfRecord", "textLemmaPlaces", "scriptNames", "sitDay", "reflectionPath"] as const;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T = new Function(`${code}; return { ${NAMES.join(", ")} };`)() as Record<(typeof NAMES)[number], (...a: any[]) => any>;

type Rec = { id: string; path: string; updatedAt: string | null; types: string[]; fields: Record<string, unknown>; body: string };
/** A fixture as the loader would write it (its --print), as a record the hub hands back. */
function loaded(file: string, id: string): Rec {
  const out = execFileSync("python3", ["-I", "tools/texts/load_text.py", `e2e/fixtures/texts/${file}`, "--print"], { encoding: "utf8" });
  return { id, updatedAt: "2026-12-01T10:00:00Z", ...JSON.parse(out) };
}
const FOOD = loaded("food-prayer.json", "t1");
const SHEMA = loaded("shema.json", "t2");
const food = T.readPracticeText(FOOD), shema = T.readPracticeText(SHEMA);

describe("the text model", () => {
  it("reads a text's verses, lines and words, and each verse's own recording", () => {
    expect(T.isPracticeText(FOOD)).toBe(true);
    expect(food).toMatchObject({ path: "Texts/Food prayer", title: "Food prayer", language: "sa", script: "deva", dir: "ltr", recording: null });
    expect(food.verses.map((v: { ref: string }) => v.ref)).toEqual(["Bhagavad Gita 4.24", "Guru Stotram (Guru Gītā tradition)"]);
    expect(food.verses[0].lines).toHaveLength(2);
    expect(food.verses[0].recording).toEqual({ path: "/api/storage/tone-1.mp3", by: expect.stringContaining("synthetic") });
    expect(food.verses[0].book).toEqual({ path: "Books/A Song of the Lord/04 Chapter Four", verse: "24" });
    expect(food.verses[0].plain).toMatch(/^The offering is Brahman/);
    const havir = food.verses[0].lines[0].words[2];
    expect(havir).toMatchObject({ form: "haviḥ", text: "हविः", gloss: "the oblation, what is offered", lemma: "havis", root: "√hu (to pour into the fire, to offer)" });
    expect(T.scriptNames(food)).toEqual({ native: "Devanagari", translit: "IAST" });
  });

  it("a Hebrew text reads right to left, with one recording for the whole text", () => {
    expect(shema).toMatchObject({ language: "he", script: "hebr", dir: "rtl", recording: { path: "/api/storage/tone-shema.mp3" } });
    expect(T.scriptNames(shema)).toEqual({ native: "Hebrew", translit: "Transliteration" });
    expect(T.lineSlice(shema, 1, 0)).toEqual({ recording: shema.recording, start: 3.3, end: 5.7 });
  });

  it("keeps what is well formed and drops the rest", () => {
    const t = T.readPracticeText({ id: "x", path: "Texts/Odd", updatedAt: null, fields: { verses: [
      { lines: [{ text: "one two", start: 3, end: 1, words: [{ form: "one" }, {}, "junk"] }, { words: [] }] }, "junk", { lines: [] },
    ] } });
    expect(t.verses).toHaveLength(3);
    expect(t.verses[0].ref).toBe("1");
    expect(t.verses[0].lines).toEqual([{ text: "one two", translit: "", start: null, end: null, words: [expect.objectContaining({ form: "one", lemmas: ["one"] })] }]);
    expect(T.readPracticeText({ id: "y", path: "Texts/None", updatedAt: null, fields: {} })).toBeNull();
    // a word written with only its text is known by it, never by an empty lemma
    const bare = T.readPracticeText({ id: "b", path: "Texts/Bare", updatedAt: null, fields: { verses: [{ lines: [{ text: "अथ", words: [{ text: "अथ" }] }] }] } });
    expect(bare.verses[0].lines[0].words[0]).toMatchObject({ form: "अथ", lemma: "अथ", lemmas: ["अथ"] });
    expect(T.occurrences([bare], "")).toEqual([]);
    // a reflection in a text's folder isn't a text
    expect(T.isPracticeText({ id: "z", path: "Texts/Food prayer/Reflections/4.24", updatedAt: null, fields: { verses: [] } })).toBe(false);
    // a reflection Library writes carries its folder's tags, practice-text among them
    expect(T.isPracticeText({ id: "y", path: "Texts/Food prayer/Reflections/4.24", updatedAt: null, tags: ["practice-text", "reflection"], types: ["reflection"], fields: { of: "Texts/Food prayer" } })).toBe(false);
  });
});

describe("where a lemma recurs", () => {
  const at = (ps: { text: { title: string }; v: number; l: number }[]) => ps.map((p) => `${p.text.title} ${p.v + 1}.${p.l + 1}`);
  it("finds brahman in every line that holds it, compounds too", () => {
    // brahmārpaṇam, brahmāgnau (line 1), brahmaiva, brahma-karma-samādhinā (line 2), paraṁ brahma (guru verse)
    expect(at(T.occurrences([food], "brahman"))).toEqual(["Food prayer 1.1", "Food prayer 1.2", "Food prayer 2.2"]);
    // tena (4.24) and tasmai (the guru verse) are both tad; brahmā the creator is not brahman
    expect(at(T.occurrences([food], "tad"))).toEqual(["Food prayer 1.2", "Food prayer 2.2"]);
    expect(at(T.occurrences([food], "brahmā"))).toEqual(["Food prayer 2.1"]);
    expect(at(T.occurrences([food], "guru"))).toEqual(["Food prayer 2.1", "Food prayer 2.2"]);
  });
  it("across texts, and in another script", () => {
    expect(at(T.occurrences([food, shema], "יְהוָה"))).toEqual(["Shema 1.1"]);
    expect(T.occurrences([food, shema], "nothing")).toEqual([]);
  });
});

describe("which token is which word", () => {
  it("a line whose tokens are its words maps one for one", () => {
    const line = food.verses[0].lines[0];
    const tokens = T.lineTokens(line.translit);
    expect(tokens[2]).toBe("havir");
    expect(T.alignTokens(tokens, line.words.map((w: { form: string }) => w.form))).toEqual([0, 1, 2, 3, 4, 5]);
  });
  it("sandhi and repeats match by sound: gurur said three times is one word", () => {
    const line = food.verses[1].lines[0];
    expect(T.lineTokens(line.translit)).toEqual(["gurur", "brahmā", "gurur", "viṣṇuḥ", "gurur", "devo", "maheśvaraḥ"]);
    expect(T.alignTokens(T.lineTokens(line.translit), line.words.map((w: { form: string }) => w.form))).toEqual([0, 1, 0, 2, 0, 3, 4]);
    expect(T.alignTokens(["pacāmy", "annaṁ", "x"], ["pacāmi", "annam"])).toEqual([0, 1, null]);
  });
  it("leaves out the danda", () => {
    expect(T.lineTokens("गुरुः साक्षात् परं ब्रह्म तस्मै श्रीगुरवे नमः ॥")).toHaveLength(7);
  });
});

describe("fading a line to chant it from memory", () => {
  it("first letters, whole syllables: the consonants of a conjunct stay together", () => {
    const line = food.verses[0].lines[0].text;
    expect(T.fadeLine(line, 0)).toBe(line);
    expect(T.fadeLine(line, 1)).toBe("ब्र… ब्र… ह… ब्र… हु…");
    expect(T.fadeLine(line, 2)).toBe("");
    expect(T.fadeLine("brahmārpaṇaṁ brahma", 1)).toBe("b… b…");
  });
  it("a Hebrew letter keeps its points", () => {
    expect(T.firstLetter("שְׁמַע")).toBe("שְׁ");
    expect(T.fadeLine(shema.verses[0].lines[0].text, 1).split(" ")).toHaveLength(6);
  });
});

describe("where a line sounds", () => {
  it("a line's slice of its verse's recording", () => {
    expect(T.lineSlice(food, 0, 1)).toEqual({ recording: food.verses[0].recording, start: 3.3, end: 5.7 });
    expect(T.lineSlice(food, 1, 0)).toEqual({ recording: food.verses[1].recording, start: 0.3, end: 2.7 });
    expect(T.lineSlice(food, 5, 0)).toBeNull();
  });
  it("the line sounding at a moment, and none between lines", () => {
    const lines = food.verses[0].lines;
    expect(T.lineAt(lines, 0.1)).toBeNull();
    expect(T.lineAt(lines, 0.3)).toBe(0);
    expect(T.lineAt(lines, 3.0)).toBeNull();
    expect(T.lineAt(lines, 5.69)).toBe(1);
    expect(T.lineAt(lines, 5.7)).toBeNull();
  });
  it("plays verse recordings in turn; a whole-text recording once", () => {
    expect(T.chantPlan(food).map((p: { recording: { path: string }; lines: { at: string }[] }) => [p.recording.path, p.lines.map((l) => l.at)]))
      .toEqual([["/api/storage/tone-1.mp3", ["1.1", "1.2"]], ["/api/storage/tone-2.mp3", ["2.1", "2.2"]]]);
    expect(T.chantPlan(shema).map((p: { lines: { at: string }[] }) => p.lines.map((l) => l.at))).toEqual([["1.1", "2.1"]]);
  });
});

describe("a verse in his own book", () => {
  it("finds the paragraph a numbered verse starts, as the reader counts paragraphs", () => {
    const body = "# Chapter Four\n\n![ornament](/api/storage/x.png)\n\nIntroduction words.\n\n**23.** The one before.\n\nIts commentary.\n\n**24.** The offering.\n\n- a list\n- of two";
    expect(T.verseBlock(body, "24")).toBe(5);
    expect(T.verseBlock(body, "4.24")).toBe(5);
    expect(T.verseBlock("1. one\n\n24 twenty-four\n\n240. not it", "24")).toBe(2);
    expect(T.verseBlock("Intro words.\n\n23. The one before.\n\n24. The offering.", "24")).toBe(3);
    expect(T.verseBlock("Intro words.\n\n23. The one before.\n24. The offering.", "24")).toBe(3);
    expect(T.verseBlock(body, "99")).toBeNull();
    expect(T.verseBlock(body, "")).toBeNull();
  });
});

describe("sitting with a verse", () => {
  it("counts the days of its span, and ends", () => {
    const sit = { verse: "Bhagavad Gita 4.24", since: "2026-12-01", days: 7 };
    expect(T.sitDay(sit, "2026-12-01")).toBe(1);
    expect(T.sitDay(sit, "2026-12-07")).toBe(7);
    expect(T.sitDay(sit, "2026-12-08")).toBeNull();
    expect(T.sitDay(null, "2026-12-01")).toBeNull();
    expect(T.reflectionPath(food, "Bhagavad Gita 4.24")).toBe("Texts/Food prayer/Reflections/Bhagavad Gita 4.24");
  });
});

describe("a text word becomes a Languages word, and its cards show the line", () => {
  const TODAY = "2026-12-01";
  it("Learn this word: havir makes the lemma havis, with where it was met", () => {
    const rec = T.textWordRecord(T.placeAt(food, "1.1.3"));
    expect(rec.path).toBe("Words/Sanskrit/havis");
    expect(rec.fields).toEqual({
      language: "sanskrit", translit: "havis", gloss: "oblation, offering poured into the fire (ghee, grain, food)",
      grammar: "root √hu (to pour into the fire, to offer); met as haviḥ: the oblation, what is offered",
      from: "Texts/Food prayer", at: "1.1.3", form: "haviḥ",
    });
    // Library knows it again by the key Languages' record gives back
    expect(T.wordKeyOfRecord({ id: "w", path: rec.path, updatedAt: null, fields: rec.fields })).toBe(rec.key);
    expect(T.wordKeyOfRecord({ id: "w", path: "Words/Sanskrit/हविस्", updatedAt: null, fields: { translit: "havis" } })).toBe(rec.key);
    // one Languages has under its Devanagari name alone (Uni may write one so): known too, not made twice
    expect(T.wordKeyOfRecord({ id: "w", path: "Words/Sanskrit/हविस्", updatedAt: null, fields: {} })).toBe(rec.key);
    expect(T.wordKeyOfRecord({ id: "w", path: "Words/Sanskrit/ब्रह्मन्", updatedAt: null, fields: {} })).toBe(T.textWordRecord(T.placeAt(food, "1.1.2")).key);
  });

  it("Library's copy of Devanagari to IAST gives Languages' answers", () => {
    for (const w of ["हविस्", "ब्रह्मन्", "गुरुः", "प्राणापानसमायुक्तः", "अहं", "श्रीगुरवे", "चतुर्विधम्"]) expect(T.devanagariToIast(w)).toBe(L.devanagariToIast(w));
  });

  it("Languages reads it in Devanagari, makes its cards, and finds its line and its slice", () => {
    const rec = T.textWordRecord(T.placeAt(food, "1.1.3"));
    const w = L.wordFromRecord(rec);
    expect(w).toMatchObject({ language: "sanskrit", word: "हविस्", translit: "havis", from: "Texts/Food prayer" });
    const cards = L.missingCards(w, rec.path, TODAY, new Set());
    expect(cards.map((c) => c.path)).toEqual(["Cards/Sanskrit/havis picture-to-word", "Cards/Sanskrit/havis word-to-meaning", "Cards/Sanskrit/havis script"]);
    const back = L.textBack(FOOD, rec.fields.at);
    expect(back).toMatchObject({ title: "Food prayer", ref: "Bhagavad Gita 4.24", text: food.verses[0].lines[0].text, word: "हविः", slice: { path: "/api/storage/tone-1.mp3", start: 0.3, end: 2.7 } });
    expect(back!.tokens.filter((t: { mark: boolean }) => t.mark).map((t: { t: string }) => t.t)).toEqual(["havir"]);
  });

  it("a word with no place in a text has no line on its back", () => {
    expect(L.textBack(FOOD, "9.9.9")).toBeNull();
    expect(L.textBack({ path: "Texts/x", fields: {} }, "1.1.1")).toBeNull();
  });

  it("Learn every word: each lemma once, at its first place", () => {
    const places = T.textLemmaPlaces(food);
    const at = places.map((p: { v: number; l: number; w: number }) => `${p.v + 1}.${p.l + 1}.${p.w + 1}`);
    expect(at[0]).toBe("1.1.1");
    expect(new Set(places.map((p: { text: typeof food; v: number; l: number; w: number }) => T.textWordRecord(p).path)).size).toBe(places.length);
    // guru is in both lines of the guru verse; it's learned once
    expect(places.filter((p: { text: typeof food; v: number; l: number; w: number }) => T.textWordRecord(p).path === "Words/Sanskrit/guru")).toHaveLength(1);
  });
});
