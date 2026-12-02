# A prayer you practise: sacred texts across Library and Languages (T-557)

**In one line:** the text is the curriculum. The reader already has the sound (they chant it); Library gives the
meaning word by word until the words are understood as they are chanted, and Languages turns those words into cards.

Spanish is learned for conversation, commonest words first. A prayer is learned the other way round: one text, said
often, memorised, then understood. So the texts a reader practises decide which words come first, not a frequency list.

[Before and after](sacred-texts/) (`before-*`: next's Library and Languages; `after-*`: this change, phone and desktop).

## The model

One record per text, `Texts/<title>`, type `practice-text` (Library pack 4, [PACKS.md](../PACKS.md)):

| Field | What it holds |
|---|---|
| `language` | the text's own language: `sa`, `hi`, `awa`, `he`, … |
| `script`, `dir` | `deva`, `hebr`, `latn`; `rtl` for Hebrew (and Arabic) |
| `tradition`, `passages`, `links` | how and when it is said; where its verses come from; pages about it |
| `recording`, `recording_by` | one recording of the whole text, attached (optional) |
| `verses` | `[{ ref, plain, book: { path, verse }, recording: { path, by }, lines: [{ text, translit, start, end, words }] }]` |
| `sit_verse`, `sit_since`, `sit_days` | the verse being sat with (Library writes these) |
| `loaded` | what the loader last wrote, as a hash: an edit since makes the record the reader's |

A word: `{ form, text, gloss, lemma, lemmas, lemma_gloss, lemma_translit, root, case, parts, also, note }`. `lemmas`
is every lemma the word holds, so a compound is found under each of its parts: *brahmārpaṇam* is under *arpaṇa* and
*brahman*. The loader fills it from the word's own lemma, the lemmas its `also` notes name, and a part that stands
alone elsewhere in the text.

- **A place** in a text is `verse.line.word`, counted from 1 (`1.1.3` is *havir*).
- **Line times** are seconds into the verse's own recording, or the text's when the verse has none. The food prayer
  has a recording per verse (two voices); a reader's own chanting later is one take for the whole text. A line with no
  times is shown but not marked.
- **Tokens and words.** Sandhi joins words (*havir brahmāgnau* is one Devanagari token, हविर्ब्रह्माग्नौ) and a line
  may repeat one (*gurur … gurur … gurur*). Tapping is always on the word-by-word row under a line, so it never depends
  on splitting the script. Marking a word in a line (a card's back) matches the transliteration's tokens by sound
  (`haviḥ` ↔ `havir`, `devaḥ` ↔ `devo`), and a repeat takes the word it repeats.
- **Reflections**: `Texts/<title>/Reflections/<verse ref>`, type `reflection` (`of`: the text, `verse`), the body the
  reader's own.

## The three ways in

1. **Chant along.** The recording plays, verse after verse; the line sounding is marked and kept in view. A fade
   takes the lines to first letters (a whole syllable: ब्र, not ब्) and then to nothing, so the text is carried from
   memory. Devanagari, IAST or both.
2. **Understand.** Under each line, its words: the word, how it sounds there, its gloss. Tap one for its lemma and
   meaning, root, case and parts, and every other line in the reader's texts where each of its lemmas appears. Each
   line plays on its own (▶). The plain rendering under each verse, and **In your book**, which opens the reader's own
   copy (for the Gita, their translation) at that verse: Library finds the paragraph that starts with the verse number.
3. **Sit with a verse.** One verse alone on the page for a day or a week, its rendering under it, and a place to
   write what it says. Kept beside the text, linked back to it.

## Languages

- **Learn this word** (and **Learn every word**) writes a Languages `word`: the lemma (Sanskrit in IAST, shown in
  Devanagari), its gloss, its root and the form it was met in, `from` (the text) and `at` (its place). Library writes it
  untyped, since a word claimed by two applets would make the app ask which one opens it; Languages gives it the `word`
  type when it makes its cards. A word the reader already has is left as it is.
- **A card's back** shows the line the word came from, the word marked, and ▶ The line plays that line's slice of the
  recording. The cards and their schedule are the same as any word's (FSRS).
- **New words in order**: for a language with no frequency list (Sanskrit, Hebrew), Today takes new words by how many
  of the reader's texts hold them, most-shared first, and says so ("In 2 of your texts"). Spanish keeps its list.
- Words made before this (the Yoga Sutras starters) have no `at`: their back says where they were met, as before.

## How Hindi, Awadhi and Hebrew fit

- The **aarti** (Hindi) and the **Hanuman Chalisa** (Awadhi, 40 verses plus dohas) are the same shape: `language` `hi`
  or `awa`, script `deva`, lines with words. The Chalisa's dohas and chaupais are verses; its many words shared with
  Sanskrit and Hindi (*rāma*, *deva*, *guru*) count across texts, so they come first in Languages. A word's lemma is
  its own language's: Hindi *karnā* is not Sanskrit *√kṛ*; `also` can name the Sanskrit it comes from.
- **Hebrew** reads right to left: `script: "hebr"`, `dir: "rtl"`, lemmas in Hebrew with `lemma_translit`. The fixture
  is the Shema (Deuteronomy 6:4, public domain; `e2e/fixtures/texts/shema.json`). Its lines, its word-by-word row and
  its fade are mirrored; the first word is rightmost (`e2e/texts.spec.ts`).

## Loading a text

`tools/texts/load_text.py` writes a text JSON (the shape of `e2e/fixtures/texts/food-prayer.json`) and its
recordings into a vault: idempotent (a second run says `unchanged`), never over a record someone edited since, `--dry`
to plan ([README](../../tools/texts/README.md)). The food prayer's line times came from the recording's loudness
(ffmpeg's `astats` and `silencedetect`), with Whisper's word times to say which phrase is which; nobody has checked
them by ear yet.

## What's next

- **The reader's own chanting**: one recording for the whole text, recorded in the app, its line times found the same
  way (a job on the box), then kept on the text. An applet plays a sound of 1 MB at most today (`vault.file`), so a
  whole Chalisa needs a larger limit or a recording per verse.
- **The aarti and the Chalisa**, then the Yoga Sutras and the Gita, verse by verse.
- **AI help with the word-by-word layer**: a `gloss-text` job (`jobs.leave`), once #parachute's jobs runner is
  released, drafts words, lemmas and line times for a new text; the reader corrects what is wrong.
- Opening a word's other text from its "elsewhere" list (today it says where; only this text's lines open).

**Subtract:** nothing is replaced. Words from a text are ordinary Languages words; the Sanskrit order by texts takes
the place of "the order you added them" only when the reader has texts.
