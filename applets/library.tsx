// Library: Shelf, Book, Read, Quotes (T-476), Texts (T-557).
// Folder-scoped to Books/ (read, update), Quotes/ (read, create, update), Texts/ (read, create, update: sitting with a
// verse, reflections) and Words/ (read, create: Languages words from a text).
// Record types (from the Library pack):
//   book     Books/<Title>                author, translator, language, kind, status, rating, finished, source, rights, at
//   chapter  Books/<Title>/<NN Chapter>   book, part, order, words
//   summary  Books/<Title>/Summaries/...  of, sources, by, made
//   quote    Quotes/<Book>/<stamp slug>   from, book, block, before, after, by, used_in
//   job      Jobs/Library/<date> <name>    do, kind, status, upload, by, result, note (docs/design/UPLOADS.md)
//   practice-text  Texts/<Title>          language, script, dir, verses (lines, words), recording, sit_* (SACRED-TEXTS.md)
//   reflection     Texts/<Title>/Reflections/<verse>   of, verse; the body is his
//
// Add a book: the person picks an epub or a PDF in the app's own picker; the app carries it onto a `job` record in
// pieces (the applet never holds the bytes), and an AI watching the vault (the book importer, Uni) takes the job and
// makes the book. "Being added" shows each job until its book is made.
// Scrolling everywhere (no page-turning). Quotes are marked directly in the reading view and round-trip via
// block + before/after context locators. Where you stopped (`book.fields.at`) is written to the book when you leave.
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  app, Button, Card, Drawer, Empty, Fields, Linked, List, Loading, Note, onBack, onOpen, onShown, Page, Problem,
  ready, Search, still as kitStill, Tabs, toast, useSaved, vault, when, Write,
} from "parachute";
import type { PickedFile } from "parachute";


import { isStill, LibraryRecord, BookFields, QuoteLocator, BlockSelection, LocatedQuote, ParsedQuote, ChapterGroup, BookBundle, OrganizedLibrary, JobUpload, Sending, jobUpload, mb, jobLine, jobPath, HighlightSlice, BOOKS_FOLDER, QUOTES_FOLDER, JOBS_FOLDER, BOOK_FILES, JOB_DO, BOOK_STATUSES, BOOK_KINDS, CONTEXT_LEN, str, num, stripMd, normalizeRef, hasRecordKind, basenameOf, bookTitleOf, chapterDisplayTitle, titleKey, chapterFor, plainLabel, readingBody, cleanPathSegment, readBookFields, extractCoverPath, formatReadingAt, parseReadingAt, formatQuoteBody, parseQuoteBody, makeQuotePath, markdownPreview, FlatDocument, flattenBlocks, blockOffsetToFlat, flatOffsetToBlock, normalizeWithMap, normalizePhrase, createQuoteLocator, suffixMatchScore, prefixMatchScore, locateQuote, buildHighlightRanges, parseQuoteRecord, compareChapters, organizeLibrary, readFolder, TEXTS_FOLDER, WORDS_FOLDER, TextWord, TextLine, TextRecording, TextVerse, PracticeText, TextPlace, LANGUAGE_NAMES, languageName, scriptNames, strList, numOr, objOf, recordingOf, isPracticeText, readPracticeText, lemmaKey, atOf, placeAt, occurrences, lineTokens, looseKey, alignTokens, DEVA_CONS_RE, FIRST_LETTER, firstLetter, fadeLine, recordingFor, lineSlice, lineAt, chantPlan, sitDay, reflectionPath, textWordRecord, VIRAMA, ANUSVARA, VISARGA, CANDRABINDU, AVAGRAHA, VOWELS, CONSONANTS, DEVA_INDEP, DEVA_MATRA, DEVA_CONS, devanagariToIast, knownWordKey, wordKeyOfRecord, textLemmaPlaces, verseBlock } from "./helpers";
import { DomBlock, BLOCK_SELECTOR, isFootnoteMarker, clearMarks, collectReadableBlocks, locatorFromSelection, applyMarks } from "./dom";
import { BookCover, ChapterProse } from "./parts";
import "./styles.css";

// ── A practice text: chant along, understand, sit with a verse (T-557) ──

type TextWay = "chant" | "understand" | "sit";
type ScriptShow = "native" | "translit" | "both";

/** A text's recordings as blob: URLs, fetched once each when first wanted. */
function useRecordings(text: PracticeText) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const asked = useRef(new Map<string, Promise<string | null>>());
  const urlsRef = useRef(urls);
  urlsRef.current = urls;
  useEffect(() => () => { for (const u of Object.values(urlsRef.current)) URL.revokeObjectURL(u); }, []);
  const want = useCallback((path: string): Promise<string | null> => {
    const have = urlsRef.current[path];
    if (have) return Promise.resolve(have);
    let p = asked.current.get(path);
    if (!p) {
      p = typeof vault.file !== "function" ? Promise.resolve(null) : vault.file(text.id, path).then((blob: Blob) => {
        const u = URL.createObjectURL(blob);
        setUrls((prev) => ({ ...prev, [path]: u }));
        return u;
      }, () => { asked.current.delete(path); return null; });
      asked.current.set(path, p);
    }
    return p;
  }, [text.id]);
  return want;
}

function TextView({ text, texts, known, today, onBack, onLearn, onOpenBook, onSaved }: {
  text: PracticeText;
  texts: readonly PracticeText[];
  /** The Languages words there are, by knownWordKey. */
  known: ReadonlySet<string>;
  today: string;
  onBack: () => void;
  onLearn: (places: TextPlace[]) => Promise<number>;
  onOpenBook: (path: string, verse: string) => void;
  onSaved: (fields: Record<string, unknown>) => Promise<void>;
}) {
  const [way, setWay] = useSaved<TextWay>("text-way", "chant");
  const [show, setShow] = useSaved<ScriptShow>("text-script", "both");
  const [fade, setFade] = useSaved<number>("text-fade", 0);
  const names = scriptNames(text);
  const native = text.script === "deva" ? "sa-Deva" : text.script === "hebr" ? "he" : undefined;
  const rtl = text.dir === "rtl";

  // ── the recording ──
  const wantRecording = useRecordings(text);
  const audio = useRef<HTMLAudioElement>(null);
  const plan = useMemo(() => chantPlan(text), [text]);
  const part = useRef(0);
  const playSeq = useRef(0);
  const stopAt = useRef<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [now, setNow] = useState<string | null>(null);
  const [loadingSound, setLoadingSound] = useState(false);
  const startPart = useCallback(async (i: number, from = 0, until: number | null = null) => {
    const a = audio.current, p = plan[i];
    if (!a || !p) { setPlaying(false); setNow(null); return; }
    setLoadingSound(true);
    const asked = ++playSeq.current;
    const url = await wantRecording(p.recording.path);
    setLoadingSound(false);
    if (asked !== playSeq.current) return; // another way in, or another play, since
    if (!url) { toast("This recording can't be played here."); setPlaying(false); return; }
    part.current = i;
    stopAt.current = until;
    if (a.src !== url) a.src = url;
    a.currentTime = from;
    setPlaying(true);
    await a.play().catch(() => setPlaying(false));
  }, [plan, wantRecording]);
  const onTime = () => {
    const a = audio.current, p = plan[part.current];
    if (!a || !p) return;
    if (stopAt.current !== null && a.currentTime >= stopAt.current) { a.pause(); stopAt.current = null; setPlaying(false); setNow(null); return; }
    const i = lineAt(p.lines, a.currentTime);
    setNow(i === null ? null : p.lines[i].at);
  };
  const onEnded = () => {
    if (stopAt.current === null && part.current + 1 < plan.length) void startPart(part.current + 1);
    else { setPlaying(false); setNow(null); }
  };
  const playAll = () => {
    const a = audio.current;
    if (playing) { a?.pause(); setPlaying(false); return; }
    // paused part way through the whole text: go on from there
    if (a && a.src && a.paused && !a.ended && stopAt.current === null && a.currentTime > 0) { setPlaying(true); void a.play().catch(() => setPlaying(false)); return; }
    void startPart(0);
  };
  const playLine = (v: number, l: number) => {
    const s = lineSlice(text, v, l), i = plan.findIndex((p) => p.recording.path === s?.recording.path && p.lines.some((x) => x.at === atOf(v, l)));
    if (s && i >= 0) void startPart(i, s.start, s.end);
  };
  // the line being chanted stays in view
  const lineEls = useRef(new Map<string, HTMLElement>());
  useEffect(() => {
    if (now && way === "chant") lineEls.current.get(now)?.scrollIntoView({ block: "nearest", behavior: isStill() ? "auto" : "smooth" });
  }, [now, way]);
  useEffect(() => () => audio.current?.pause(), []);
  // a way in of its own: what was playing stops, and plays from the start next time
  useEffect(() => {
    const a = audio.current;
    playSeq.current++;
    if (a) { a.pause(); a.removeAttribute("src"); }
    stopAt.current = null; setPlaying(false); setNow(null);
  }, [way]);

  // ── a word, tapped ──
  const [open, setOpen] = useState<TextPlace | null>(null);
  const [learning, setLearning] = useState(false);
  const learn = async (places: TextPlace[]) => {
    if (learning) return;
    setLearning(true);
    try {
      const n = await onLearn(places);
      toast(n ? (n === 1 ? "Added to Languages: its cards are there." : `${n} words added to Languages.`) : "Already in Languages.");
    } catch (e) {
      toast(`Couldn't add it to Languages: ${e instanceof Error ? e.message : String(e)}`, { error: true });
    } finally { setLearning(false); }
  };
  const openWord = open ? open.text.verses[open.v].lines[open.l].words[open.w] : null;
  const allWords = useMemo(() => textLemmaPlaces(text), [text]);
  const unlearned = allWords.filter((p) => !known.has(textWordRecord(p).key));

  // ── sitting with a verse ──
  const sitting = sitDay(text.sit, today);
  const sitV = text.sit ? text.verses.findIndex((v) => v.ref === text.sit!.verse) : -1;
  const [reflection, setReflection] = useState<{ ref: string; rec: LibraryRecord | null; body: string } | null>(null);
  const [savingSit, setSavingSit] = useState(false);
  useEffect(() => {
    if (way !== "sit" || sitV < 0) return;
    const ref = text.verses[sitV].ref;
    let on = true;
    void (vault.getRecord(reflectionPath(text, ref)) as Promise<LibraryRecord | null>).catch(() => null)
      .then((rec) => { if (on) setReflection({ ref, rec, body: rec?.body ?? "" }); });
    return () => { on = false; };
  }, [way, sitV, text.id, text.path]); // eslint-disable-line react-hooks/exhaustive-deps
  const sitWith = async (v: number, days: number) => {
    setSavingSit(true);
    try { await onSaved({ sit_verse: text.verses[v].ref, sit_since: today, sit_days: days }); }
    catch (e) { toast(`Couldn't save that: ${e instanceof Error ? e.message : String(e)}`, { error: true }); }
    finally { setSavingSit(false); }
  };
  const saveReflection = async () => {
    if (!reflection) return;
    setSavingSit(true);
    try {
      const path = reflectionPath(text, reflection.ref);
      const rec = reflection.rec
        ? await vault.updateRecord(reflection.rec.id, { if_updated_at: reflection.rec.updatedAt ?? "", body: reflection.body }) as LibraryRecord
        : await vault.createRecord({ path, body: reflection.body, types: ["reflection"], fields: { of: text.path, verse: reflection.ref } }) as LibraryRecord;
      setReflection({ ...reflection, rec: { ...rec, body: reflection.body } });
      toast("Kept.");
    } catch (e) {
      toast(`Your reflection wasn't kept: ${e instanceof Error ? e.message : String(e)}`, { error: true });
    } finally { setSavingSit(false); }
  };

  const lineView = (line: TextLine, v: number, l: number, faded: number) => {
    const at = atOf(v, l);
    const here = now === at;
    return (
      <div className={here ? "lib-tline lib-tline-now" : "lib-tline"} aria-current={here ? "true" : undefined}
        ref={(el) => { if (el) lineEls.current.set(at, el); else lineEls.current.delete(at); }}>
        {show !== "translit" && line.text && <p className="lib-tline-native" lang={native}>{fadeLine(line.text, faded) || " "}</p>}
        {show !== "native" && line.translit && <p className={show === "both" ? "lib-tline-translit lib-tline-second" : "lib-tline-translit"} lang={text.language === "sa" ? "sa-Latn" : undefined}>{fadeLine(line.translit, faded) || " "}</p>}
      </div>
    );
  };

  const wordButtons = (line: TextLine, v: number, l: number) => {
    const tokens = lineTokens(line.translit), map = alignTokens(tokens, line.words.map((w) => w.form));
    const surface = (w: number) => { const i = map.indexOf(w); return i >= 0 ? tokens[i] : line.words[w].form; };
    return (
      <div className="lib-interlinear" role="list" aria-label="Word by word">
        {line.words.map((word, w) => {
          const place = { text, v, l, w };
          const isOpen = open && open.text === text && open.v === v && open.l === l && open.w === w;
          return (
            <Button key={w} kind="quiet" role="listitem" className={isOpen ? "lib-iword lib-iword-open" : "lib-iword"} onClick={() => setOpen(place)} aria-label={`${surface(w)}: ${word.gloss}`}>
              {show !== "translit" && word.text && <span className="lib-iword-native" lang={native}>{word.text}</span>}
              {show !== "native" && <span className="lib-iword-translit">{surface(w)}</span>}
              <span className="lib-iword-gloss">{word.gloss}</span>
            </Button>
          );
        })}
      </div>
    );
  };

  const scriptSwitch = (
    <div className="lib-seg" role="group" aria-label="Script">
      {([["native", names.native], ["translit", names.translit], ["both", "Both"]] as const).map(([k, label]) => (
        <Button key={k} small kind="quiet" aria-pressed={show === k} className="lib-seg-b" onClick={() => setShow(k)}>{label}</Button>
      ))}
    </div>
  );
  const sitVerse = sitV >= 0 ? text.verses[sitV] : null;

  return (
    <Page title={text.title} kicker={[languageName(text.language), text.passages.join(" · ")].filter(Boolean).join(" · ")} back={{ label: "Library", onPress: onBack }}>
      <audio ref={audio} className="lib-taudio" preload="none" onTimeUpdate={onTime} onEnded={onEnded} />
      <Tabs label="Ways in" current={way} onChange={(k) => setWay(k as TextWay)} tabs={[
        { key: "chant", label: "Chant along" }, { key: "understand", label: "Understand" }, { key: "sit", label: "Sit with a verse" },
      ]} />
      {text.tradition && way !== "sit" && <p className="lib-ttradition">{text.tradition}</p>}

      {way === "chant" && (
        <>
          <div className="lib-tbar">
            {plan.length > 0
              ? <Button kind="primary" busy={loadingSound} onClick={playAll} aria-label={playing ? "Pause" : "Play"}>{playing ? "❚❚ Pause" : "▶ Play"}</Button>
              : <p className="lib-muted">No recording yet: chant it from the page.</p>}
            {scriptSwitch}
            <div className="lib-seg" role="group" aria-label="Fade">
              {(["Words", "First letters", "From memory"] as const).map((label, i) => (
                <Button key={label} small kind="quiet" aria-pressed={fade === i} className="lib-seg-b" onClick={() => setFade(i)}>{label}</Button>
              ))}
            </div>
          </div>
          <div className="lib-ttext" dir={rtl ? "rtl" : "ltr"}>
            {text.verses.map((verse, v) => (
              <section key={v} className="lib-tverse" aria-label={verse.ref}>
                <p className="lib-tref">{verse.ref}</p>
                {verse.lines.map((line, l) => <div key={l}>{lineView(line, v, l, fade)}</div>)}
              </section>
            ))}
          </div>
        </>
      )}

      {way === "understand" && (
        <>
          <div className="lib-tbar">
            {scriptSwitch}
            {unlearned.length > 0 && <Button small busy={learning} onClick={() => void learn(unlearned)}>Learn every word ({unlearned.length})</Button>}
          </div>
          <div className="lib-ttext" dir={rtl ? "rtl" : "ltr"}>
            {text.verses.map((verse, v) => (
              <section key={v} className="lib-tverse" aria-label={verse.ref}>
                <p className="lib-tref">{verse.ref}</p>
                {verse.lines.map((line, l) => (
                  <div key={l} className="lib-uline">
                    <div className="lib-uline-head">
                      {lineView(line, v, l, 0)}
                      {lineSlice(text, v, l) && <Button small kind="quiet" aria-label={`Play line ${l + 1} of ${verse.ref}`} onClick={() => playLine(v, l)}>▶</Button>}
                    </div>
                    {wordButtons(line, v, l)}
                  </div>
                ))}
                {verse.plain && <p className="lib-tplain" dir="ltr">{verse.plain}</p>}
                {verse.book && <p className="lib-tbook" dir="ltr"><Button small kind="quiet" className="lib-linkish" onClick={() => onOpenBook(verse.book!.path, verse.book!.verse)}>In your book: {basenameOf(verse.book.path).replace(/^\d+\s+/, "")}{verse.book.verse ? `, verse ${verse.book.verse}` : ""}</Button></p>}
              </section>
            ))}
          </div>
          {text.links.length > 0 && <div className="lib-tlinks"><Linked web text={text.links.map((x) => `[${x.label.replace(/[[\]]/g, "")}](${x.url})`).join(" · ")} /></div>}
        </>
      )}

      {way === "sit" && (sitting && sitVerse ? (
        <div className="lib-sit">
          <p className="lib-tref">{sitVerse.ref} · day {sitting} of {text.sit!.days}</p>
          <div className="lib-sit-verse" dir={rtl ? "rtl" : "ltr"}>
            {sitVerse.lines.map((line, l) => (
              <div key={l} className="lib-sit-line">
                {line.text && <p className="lib-tline-native" lang={native}>{line.text}</p>}
                {line.translit && <p className="lib-tline-translit lib-tline-second">{line.translit}</p>}
              </div>
            ))}
          </div>
          {sitVerse.plain && <p className="lib-tplain">{sitVerse.plain}</p>}
          {reflection && reflection.ref === sitVerse.ref ? (
            <Write label="Your reflection" labelled value={reflection.body} onChange={(b) => setReflection({ ...reflection, body: b })}
              onSend={saveReflection} send="Keep" canSend={!savingSit && reflection.body.trim() !== (reflection.rec?.body ?? "").trim()} busy={savingSit} enter="newline"
              placeholder="What this verse says to you today" />
          ) : <Loading>Opening your reflection…</Loading>}
          <div className="pa-actions"><Button small kind="quiet" disabled={savingSit} onClick={() => void onSaved({ sit_verse: "", sit_since: today, sit_days: 1 })}>Sit with another verse</Button></div>
        </div>
      ) : (
        <div className="lib-sit">
          <p className="lib-muted">One verse alone on the page, for a day or a week, with a place for what it says to you.</p>
          {text.verses.map((verse, v) => (
            <Card key={v} title={verse.ref}>
              <div dir={rtl ? "rtl" : "ltr"}>{verse.lines.map((line, l) => <p key={l} className="lib-sit-pick" lang={native}>{line.text || line.translit}</p>)}</div>
              <div className="pa-actions">
                <Button small disabled={savingSit} onClick={() => void sitWith(v, 1)}>For a day</Button>
                <Button small disabled={savingSit} onClick={() => void sitWith(v, 7)}>For a week</Button>
              </div>
            </Card>
          ))}
        </div>
      ))}

      <Drawer open={!!openWord} onClose={() => setOpen(null)} title={openWord ? (openWord.text || openWord.form) : ""} label="A word">
        {open && openWord && (() => {
          const rec = textWordRecord(open);
          const inLanguages = known.has(rec.key);
          const lemmas = openWord.lemmas.map((lemma) => ({ lemma, places: occurrences(texts, lemma).filter((p) => !(p.text.id === text.id && p.v === open.v && p.l === open.l)) }));
          return (
            <div className="lib-tword">
              <p className="lib-tword-form">{openWord.form}</p>
              <p className="lib-tword-gloss">{openWord.gloss}</p>
              <dl className="lib-tword-facts">
                <dt>Word</dt><dd><span className="lib-tword-lemma">{openWord.lemma}</span>{openWord.lemmaGloss && `: ${openWord.lemmaGloss}`}</dd>
                {openWord.root && <><dt>Root</dt><dd>{openWord.root}</dd></>}
                {openWord.grammar && <><dt>Case</dt><dd>{openWord.grammar}</dd></>}
                {openWord.parts.length > 0 && <><dt>Parts</dt><dd>{openWord.parts.join(" + ")}</dd></>}
                {openWord.also.length > 0 && <><dt>Also</dt><dd>{openWord.also.join("; ")}</dd></>}
                {openWord.note && <><dt>Note</dt><dd>{openWord.note}</dd></>}
              </dl>
              {lemmas.map(({ lemma, places }) => (
                <div key={lemma} className="lib-tword-also">
                  <p className="lib-section-label">{lemma} elsewhere</p>
                  {places.length ? places.map((p) => {
                    const line = p.text.verses[p.v].lines[p.l];
                    const inner = <><span className="lib-tword-where">{p.text.id === text.id ? "" : `${p.text.title}, `}{p.text.verses[p.v].ref}</span><span className="lib-tword-line">{line.translit || line.text}</span></>;
                    // a line of this text opens its word; one of another text is said where it is
                    return p.text.id === text.id
                      ? <Button key={`${p.text.id}:${p.v}.${p.l}`} kind="quiet" className="lib-tword-place" onClick={() => setOpen(p)}>{inner}</Button>
                      : <div key={`${p.text.id}:${p.v}.${p.l}`} className="lib-tword-place">{inner}</div>;
                  }) : <p className="lib-muted">Only here, in your texts so far.</p>}
                </div>
              ))}
              <div className="pa-actions">
                {inLanguages
                  ? <p className="lib-muted">In Languages: its cards show this line.</p>
                  : <Button kind="primary" busy={learning} onClick={() => void learn([open])}>Learn this word</Button>}
              </div>
            </div>
          );
        })()}
      </Drawer>
    </Page>
  );
}

// ── Main Applet ──

type HomeTab = "shelf" | "texts" | "quotes";
type BookTab = "contents" | "summaries" | "quotes";
type Route =
  | { view: "home" }
  | { view: "book"; bookId: string }
  | { view: "read"; bookId: string; chapterId: string; focusQuoteId: string | null; targetBlock: number | null }
  | { view: "text"; textId: string };

export default function Library() {
  const [records, setRecords] = useState<LibraryRecord[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [homeTab, setHomeTab] = useSaved<HomeTab>("homeTab", "shelf");
  const [bookTab, setBookTab] = useSaved<BookTab>("bookTab", "contents");
  const [route, setRoute] = useSaved<Route>("route", { view: "home" });
  const [shelfQuery, setShelfQuery] = useState("");
  // Add a book: the jobs in Jobs/Library/, and the uploads going now on this screen (by job id)
  const [jobs, setJobs] = useState<LibraryRecord[]>([]);
  const [sending, setSending] = useState<Record<string, Sending>>({});
  const [quotesQuery, setQuotesQuery] = useState("");
  // the texts he practises (Texts/), and the Languages words there are (Words/), by knownWordKey
  const [textRecs, setTextRecs] = useState<LibraryRecord[]>([]);
  const [wordKeys, setWordKeys] = useState<ReadonlySet<string>>(new Set());

  // Loaded full chapter record for Read view (with body)
  const [activeChapter, setActiveChapter] = useState<LibraryRecord | null>(null);
  const [chapterLoading, setChapterLoading] = useState(false);
  const [chapterError, setChapterError] = useState<unknown>(null);

  // Loaded full summaries (by record id) when viewing summary drawer or Book Summaries tab
  const [summaryBodies, setSummaryBodies] = useState<Record<string, LibraryRecord>>({});
  // more records than one read reaches (5,000 a folder): said, not hidden
  const [capped, setCapped] = useState(false);
  const summaryAsked = useRef<Set<string>>(new Set());
  const [summaryFailed, setSummaryFailed] = useState<ReadonlySet<string>>(new Set());

  // Cover blob URL cache (keyed by `${bookId}|${coverSrc}`)
  const [coverUrls, setCoverUrls] = useState<Record<string, string>>({});
  const coverCache = useRef<Map<string, string>>(new Map());
  const coverInflight = useRef<Set<string>>(new Set());
  const coverFailed = useRef<Map<string, number>>(new Map());
  const coverQueue = useRef<{ key: string; id: string; path: string }[]>([]);
  const coverRunning = useRef(false);

  // Read view UI state: selection bar, mark-quote drawer, quote detail drawer, summary drawer, chapter quotes drawer
  const [pendingSel, setPendingSel] = useState<QuoteLocator | null>(null);
  const [quoteDrawerOpen, setQuoteDrawerOpen] = useState(false);
  const [draftLocator, setDraftLocator] = useState<QuoteLocator | null>(null);
  const [quoteNote, setQuoteNote] = useState("");
  const [savingQuote, setSavingQuote] = useState(false);

  const [viewedQuoteId, setViewedQuoteId] = useState<string | null>(null);
  const [editingQuoteNote, setEditingQuoteNote] = useState<string | null>(null);
  const [savingQuoteEdit, setSavingQuoteEdit] = useState(false);

  const [summaryDrawerOpen, setSummaryDrawerOpen] = useState(false);
  const [summaryDrawerIds, setSummaryDrawerIds] = useState<string[]>([]);
  const [summaryDrawerTitle, setSummaryDrawerTitle] = useState("Summary");
  const [chapterQuotesOpen, setChapterQuotesOpen] = useState(false);
  const [detailsDrawerOpen, setDetailsDrawerOpen] = useState(false);

  // Track active reading position without re-rendering on scroll
  const stoppedBlockRef = useRef<number>(1);
  const activeReadRef = useRef<{ bookId: string; chapterPath: string } | null>(null);
  const versions = useRef<Map<string, string>>(new Map());
  const saveChain = useRef<Promise<unknown>>(Promise.resolve());
  const mounted = useRef(true);

  useEffect(() => () => {
    mounted.current = false;
    for (const u of coverCache.current.values()) URL.revokeObjectURL(u);
    coverCache.current.clear();
    coverQueue.current = [];
  }, []);

  const drainCovers = useCallback(async () => {
    if (coverRunning.current) return;
    coverRunning.current = true;
    try {
      for (let next = coverQueue.current.shift(); next; next = coverQueue.current.shift()) {
        try {
          const blob = await vault.file!(next.id, next.path);
          if (!mounted.current) return;
          const url = URL.createObjectURL(blob);
          coverCache.current.set(next.key, url);
          setCoverUrls((prev) => ({ ...prev, [next.key]: url }));
        } catch {
          coverFailed.current.set(next.key, Date.now());
        } finally {
          coverInflight.current.delete(next.key);
        }
      }
    } finally {
      coverRunning.current = false;
    }
  }, []);

  const ensureCover = useCallback((bookId: string, coverSrc: string, priority = false) => {
    if (!coverSrc || typeof vault.file !== "function") return;
    const key = `${bookId}|${coverSrc}`;
    if (coverCache.current.has(key) || coverInflight.current.has(key)) return;
    const failedAt = coverFailed.current.get(key);
    if (failedAt !== undefined && Date.now() - failedAt < 60_000) return;
    coverInflight.current.add(key);
    const item = { key, id: bookId, path: coverSrc };
    if (priority) coverQueue.current.unshift(item); else coverQueue.current.push(item);
    void drainCovers();
  }, [drainCovers]);

  // Load Books/ (fields; plus book & summary bodies) and Quotes/ (with bodies so quote text & notes show at once)
  const loadingRef = useRef<Promise<void> | null>(null);
  const againRef = useRef(false);
  const load = useCallback((): Promise<void> => {
    if (loadingRef.current) { againRef.current = true; return loadingRef.current; }
    const run = async () => {
      do {
        againRef.current = false;
        try {
          const q = (params: Record<string, unknown>) => vault.queryRecords(params) as Promise<LibraryRecord[]>;
          // Books/ with fields (books, chapters, parts, summaries); the books again with their bodies (the cover is
          // in the body); Quotes/ with bodies (the quoted words and the note). Summary bodies load per book, on open.
          const none = () => ({ rows: [] as LibraryRecord[], capped: false });
          const [booksRes, quotesRes, bookBodies, jobsRes, textsRes, wordsRes] = await Promise.all([
            readFolder(q, { pathPrefix: BOOKS_FOLDER, includeFields: true }),
            readFolder(q, { pathPrefix: QUOTES_FOLDER, includeFields: true, includeBody: true }),
            // without them the covers show as words: not a reason to show nothing
            readFolder(q, { pathPrefix: BOOKS_FOLDER, tag: "book", includeFields: true, includeBody: true })
              .catch(() => ({ rows: [] as LibraryRecord[], capped: false })),
            // the books being added (an install from before Add a book can't read Jobs/: none)
            readFolder(q, { pathPrefix: JOBS_FOLDER, includeFields: true }).catch(() => ({ rows: [] as LibraryRecord[], capped: false })),
            // texts and words: an install from before texts can't read Texts/ or Words/; none then
            readFolder(q, { pathPrefix: TEXTS_FOLDER, includeFields: true }).catch(none),
            readFolder(q, { pathPrefix: WORDS_FOLDER, includeFields: true }).catch(none),
          ]);
          if (mounted.current) {
            setTextRecs(textsRes.rows.filter(isPracticeText));
            setWordKeys(new Set(wordsRes.rows.map(wordKeyOfRecord).filter((k): k is string => !!k)));
          }
          if (mounted.current) setJobs(jobsRes.rows.filter((j) => hasRecordKind(j, "job")));
          const merged = new Map<string, LibraryRecord>();
          for (const r of [...booksRes.rows, ...bookBodies.rows, ...quotesRes.rows]) {
            const prev = merged.get(r.id);
            merged.set(r.id, prev ? { ...prev, ...r } : r);
          }
          // a book the read above didn't bring a body for (not typed `book`, or that read failed): a few, for their covers
          const needsCoverBody = [...merged.values()].filter((r) => {
            const clean = stripMd(r.path);
            if (!clean.startsWith(BOOKS_FOLDER)) return false;
            const depth = clean.slice(BOOKS_FOLDER.length).split("/").filter(Boolean).length;
            return (depth === 1 || hasRecordKind(r, "book")) && r.body === undefined && !str(r.fields?.cover);
          });
          await Promise.all(needsCoverBody.slice(0, 12).map(async (b) => {
            try {
              const full = await vault.getRecord(b.id) as LibraryRecord | null;
              if (full) merged.set(full.id, { ...b, ...full });
            } catch { /* its cover shows as words */ }
          }));
          setCapped(booksRes.capped || quotesRes.capped);
          summaryAsked.current.clear(); // a refresh reads the summaries again too
          setSummaryFailed(new Set());
          if (!mounted.current) return;
          setRecords([...merged.values()]);
          setError(null);
        } catch (e) {
          if (mounted.current) setError(e);
        }
      } while (againRef.current);
      loadingRef.current = null;
    };
    loadingRef.current = run();
    return loadingRef.current;
  }, []);

  const lib = useMemo(() => organizeLibrary(records ?? []), [records]);
  const texts = useMemo(() => textRecs.map(readPracticeText).filter((t): t is PracticeText => !!t).sort((a, b) => a.title.localeCompare(b.title)), [textRecs]);
  const textsRef = useRef(texts);
  textsRef.current = texts;
  const libRef = useRef(lib);
  libRef.current = lib;

  // Patch book fields cleanly with serialized versions + single conflict retry
  const patchBookFields = useCallback((bookId: string, patch: Record<string, unknown>, quiet = false): Promise<boolean> => {
    const run = async () => {
      const bundle = libRef.current.bookByKey.get(bookId);
      if (!bundle) throw new Error("this book isn't in your library any more");
      const mine = versions.current.get(bookId);
      let base = mine && (!bundle.book.updatedAt || mine > bundle.book.updatedAt) ? mine : bundle.book.updatedAt;
      if (!base) {
        const fresh = await vault.getRecord(bookId) as LibraryRecord | null;
        base = fresh?.updatedAt ?? null;
      }
      if (!base) throw new Error("this book couldn't be read again to save it; refresh and try again");
      const apply = async (ifUpdatedAt: string) =>
        await vault.updateRecord(bookId, { if_updated_at: ifUpdatedAt, fields: patch }) as LibraryRecord;

      let updated: LibraryRecord;
      try {
        updated = await apply(base);
      } catch (e) {
        if ((e as { status?: number })?.status !== 409) throw e;
        const fresh = await vault.getRecord(bookId) as LibraryRecord | null;
        if (!fresh?.updatedAt) throw e;
        updated = await apply(fresh.updatedAt);
      }
      if (updated.updatedAt) versions.current.set(bookId, updated.updatedAt);
      if (mounted.current) setRecords((prev) => (prev ? prev.map((r) => (r.id === bookId ? { ...r, ...updated, fields: { ...r.fields, ...patch } } : r)) : prev));
    };
    const next = saveChain.current.then(run, run);
    saveChain.current = next.catch(() => {});
    return next.then(() => true, (e) => {
      if (!quiet) toast(`Could not save book: ${e instanceof Error ? e.message : String(e)}`, { error: true });
      return false;
    });
  }, []);

  // Write where the reader stopped to `book.fields.at` (and bump "want to read" -> "reading")
  const persistReadingPosition = useCallback((override?: { bookId: string; chapterPath: string; block: number }) => {
    const cur = override ?? (activeReadRef.current ? { ...activeReadRef.current, block: stoppedBlockRef.current } : null);
    if (!cur) return;
    const bundle = libRef.current.bookByKey.get(cur.bookId);
    if (!bundle) return;
    const nextAt = formatReadingAt(cur.chapterPath, cur.block);
    if (!nextAt) return;
    const patch: Record<string, unknown> = {};
    if (bundle.fields.at !== nextAt) patch.at = nextAt;
    if (!bundle.fields.status || bundle.fields.status === "want to read") patch.status = "reading";
    if (!Object.keys(patch).length) return;
    void patchBookFields(bundle.book.id, patch, true);
  }, [patchBookFields]);

  // Open a chapter in Read view
  const chapterLoadSeq = useRef(0);
  const openChapter = useCallback(async (
    bookId: string,
    chapterId: string,
    opts: { focusQuoteId?: string | null; targetBlock?: number | null; fresh?: boolean } = {},
  ) => {
    // leaving a chapter writes where you stopped in it; from here on you are in the new one, even while it loads
    const known = libRef.current.chapterByKey.get(chapterId)?.chapter ?? null;
    if (activeReadRef.current && activeReadRef.current.chapterPath !== known?.path) persistReadingPosition();
    activeReadRef.current = known ? { bookId, chapterPath: known.path } : null;
    const seq = ++chapterLoadSeq.current;
    const initialBlock = opts.targetBlock ?? 1;
    stoppedBlockRef.current = initialBlock;
    setPendingSel(null);
    setQuoteDrawerOpen(false);
    setViewedQuoteId(null);
    setSummaryDrawerOpen(false);
    setChapterQuotesOpen(false);
    setRoute({ view: "read", bookId, chapterId, focusQuoteId: opts.focusQuoteId ?? null, targetBlock: opts.targetBlock ?? null });

    const existing = known;
    if (existing?.body !== undefined && !opts.fresh) {
      setActiveChapter(existing);
      setChapterError(null);
      setChapterLoading(false);
      return;
    }

    setChapterLoading(true);
    setChapterError(null);
    try {
      const full = await vault.getRecord(chapterId) as LibraryRecord | null;
      if (seq !== chapterLoadSeq.current || !mounted.current) return;
      if (!full) {
        setChapterError(new Error("This chapter could not be found."));
        setActiveChapter(null);
      } else {
        activeReadRef.current = { bookId, chapterPath: full.path };
        setActiveChapter(full);
        setRecords((prev) => (prev ? prev.map((r) => (r.id === full.id ? { ...r, ...full } : r)) : prev));
      }
    } catch (e) {
      if (seq === chapterLoadSeq.current && mounted.current) setChapterError(e);
    } finally {
      if (seq === chapterLoadSeq.current && mounted.current) setChapterLoading(false);
    }
  }, [persistReadingPosition, setRoute]);

  const leaveChapter = useCallback((to: Route) => {
    persistReadingPosition();
    activeReadRef.current = null;
    setPendingSel(null);
    setQuoteDrawerOpen(false);
    setViewedQuoteId(null);
    setSummaryDrawerOpen(false);
    setChapterQuotesOpen(false);
    setRoute(to);
  }, [persistReadingPosition, setRoute]);

  // Open a record handed to the applet via `onOpen` (book, chapter, summary, or quote)
  const openExternalRecord = useCallback((note: { id: string; path: string }) => {
    const l = libRef.current;
    const textHit = textsRef.current.find((t) => t.id === note.id || t.path === stripMd(note.path) || stripMd(note.path).startsWith(`${t.path}/`));
    if (textHit) { leaveChapter({ view: "text", textId: textHit.id }); return; }
    const bookHit = l.bookByKey.get(note.id) ?? l.bookByKey.get(stripMd(note.path));
    if (bookHit) {
      leaveChapter({ view: "book", bookId: bookHit.book.id });
      return;
    }
    const chHit = l.chapterByKey.get(note.id) ?? l.chapterByKey.get(stripMd(note.path));
    if (chHit) {
      void openChapter(chHit.book.book.id, chHit.chapter.id);
      return;
    }
    const qHit = l.quoteByKey.get(note.id) ?? l.quoteByKey.get(stripMd(note.path));
    if (qHit) {
      const qCh = chapterFor(l.chapterByKey, qHit.chapterRef);
      if (qCh) {
        void openChapter(qCh.book.book.id, qCh.chapter.id, { focusQuoteId: qHit.record.id, targetBlock: qHit.block ?? 1 });
        return;
      }
    }
    const sumHit = l.summaryByKey.get(note.id) ?? l.summaryByKey.get(stripMd(note.path));
    if (sumHit) {
      leaveChapter({ view: "book", bookId: sumHit.book.book.id });
      setBookTab("summaries");
    }
  }, [leaveChapter, openChapter, setBookTab]);

  // Lifecycle: ready, onOpen, onShown (persist reading stop when hidden), pagehide
  const pendingOpenRef = useRef<{ id: string; path: string } | null>(null);
  useEffect(() => {
    ready().then((ctx) => {
      if (ctx.open?.note) pendingOpenRef.current = ctx.open.note;
      void load();
    });
    const offOpen = onOpen((o: { note: { id: string; path: string } }) => {
      if (libRef.current.books.length || textsRef.current.length) openExternalRecord(o.note);
      else pendingOpenRef.current = o.note;
    });
    const offShown = typeof onShown === "function" ? onShown((isShown: boolean) => {
      if (!isShown) persistReadingPosition();
    }) : undefined;
    const onHide = () => persistReadingPosition();
    window.addEventListener("pagehide", onHide);
    return () => {
      offOpen();
      if (typeof offShown === "function") offShown();
      window.removeEventListener("pagehide", onHide);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Process any deferred `onOpen` or restore saved Read route once library records arrive
  useEffect(() => {
    if (!records) return;
    if (pendingOpenRef.current) {
      const note = pendingOpenRef.current;
      pendingOpenRef.current = null;
      openExternalRecord(note);
      return;
    }
    if (route.view === "read" && (!activeChapter || activeChapter.id !== route.chapterId) && !chapterLoading) {
      const chHit = lib.chapterByKey.get(route.chapterId);
      if (chHit) {
        void openChapter(chHit.book.book.id, chHit.chapter.id, { focusQuoteId: route.focusQuoteId, targetBlock: route.targetBlock });
      }
    }
  }, [records]); // eslint-disable-line react-hooks/exhaustive-deps

  // Hold app Back while inside Book or Read views
  useEffect(() => {
    if (route.view === "home" || typeof onBack !== "function") return;
    return onBack(() => {
      if (route.view === "read") leaveChapter({ view: "book", bookId: route.bookId });
      else setRoute({ view: "home" });
    });
  }, [route.view, route.view === "home" ? "" : route.view === "text" ? route.textId : route.bookId, leaveChapter, setRoute]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load summary bodies on demand (the summary drawer, a book's contents and Summaries): a book's in one folder read,
  // any left one at a time; each asked once, so one that fails isn't asked again in a loop
  const bodyById = useMemo(() => new Set((records ?? []).filter((r) => r.body !== undefined).map((r) => r.id)), [records]);
  const bodyByIdRef = useRef(bodyById);
  bodyByIdRef.current = bodyById;
  const ensureSummaryBodies = useCallback(async (ids: readonly string[], folder?: string, again = false) => {
    if (again) for (const id of ids) summaryAsked.current.delete(id);
    const missing = ids.filter((id) => !summaryAsked.current.has(id) && !bodyByIdRef.current.has(id));
    if (!missing.length) return;
    for (const id of missing) summaryAsked.current.add(id);
    setSummaryFailed((prev) => (missing.some((id) => prev.has(id)) ? new Set([...prev].filter((id) => !missing.includes(id))) : prev));
    const got = new Map<string, LibraryRecord>();
    if (folder && missing.length > 1) {
      try {
        const q = (params: Record<string, unknown>) => vault.queryRecords(params) as Promise<LibraryRecord[]>;
        const res = await readFolder(q, { pathPrefix: folder, tag: "summary", includeFields: true, includeBody: true });
        for (const r of res.rows) got.set(r.id, r);
      } catch { /* one at a time below */ }
    }
    const rest = missing.filter((id) => !got.has(id));
    for (let i = 0; i < rest.length; i += 6) {
      await Promise.all(rest.slice(i, i + 6).map(async (id) => {
        try {
          const r = await vault.getRecord(id) as LibraryRecord | null;
          if (r) got.set(r.id, r);
        } catch { /* said in place, with Try again */ }
      }));
    }
    if (!mounted.current) return;
    // a failed one stays asked: Try again or a refresh asks again, not every change to the library
    const failed = missing.filter((id) => !got.has(id));
    if (failed.length) setSummaryFailed((prev) => new Set([...prev, ...failed]));
    if (!got.size) return;
    setSummaryBodies((prev) => {
      const next = { ...prev };
      for (const r of got.values()) next[r.id] = r;
      return next;
    });
  }, []);

  const openSummaryDrawer = useCallback((title: string, summaries: readonly LibraryRecord[]) => {
    const ids = summaries.map((s) => s.id);
    setSummaryDrawerTitle(title);
    setSummaryDrawerIds(ids);
    setSummaryDrawerOpen(true);
    void ensureSummaryBodies(ids);
  }, [ensureSummaryBodies]);

  // A book's summaries, for its contents (a line under each chapter) and its Summaries tab
  useEffect(() => {
    if (route.view !== "book") return;
    const bundle = lib.bookByKey.get(route.bookId);
    if (!bundle) return;
    const allIds = [
      ...bundle.bookSummaries.map((s) => s.id),
      ...[...bundle.summariesByChapter.values()].flat().map((s) => s.id),
    ];
    void ensureSummaryBodies(allIds, `${stripMd(bundle.book.path)}/`);
  }, [route, lib, ensureSummaryBodies]);

  // Preload cover for active book view
  useEffect(() => {
    if (route.view !== "book") return;
    const bundle = lib.bookByKey.get(route.bookId);
    if (bundle?.coverSrc) ensureCover(bundle.book.id, bundle.coverSrc, true);
  }, [route, lib, ensureCover]);

  const currentBook = route.view === "book" || route.view === "read" ? lib.bookByKey.get(route.bookId) ?? null : null;

  // Where an internal wikilink in a chapter leads (e.g. `[[02 Water|watering]]` or `[[Books/Walden/02 Where I Lived]]`):
  // a chapter, a book or a summary in the library, or nowhere (drawn as plain words: readingBody)
  type LinkEnd = { chapter: LibraryRecord; book: BookBundle } | { book: BookBundle; chapter?: undefined; summary?: undefined }
    | { summary: LibraryRecord; book?: undefined; chapter?: undefined };
  const resolveLink = useCallback((target: string): LinkEnd | null => {
    const clean = normalizeRef(target);
    if (!clean) return null;
    const l = libRef.current;
    const direct = chapterFor(l.chapterByKey, clean);
    if (direct) return direct;
    // relative to the book being read (e.g. `[[02 Water]]`)
    const b = activeReadRef.current ? l.bookByKey.get(activeReadRef.current.bookId) : undefined;
    if (b) {
      const hit = chapterFor(l.chapterByKey, `${stripMd(b.book.path)}/${clean}`)?.chapter
        ?? b.chapters.find((c) => basenameOf(c.path).toLowerCase() === clean.toLowerCase() || chapterDisplayTitle(c).toLowerCase() === clean.toLowerCase());
      if (hit) return { chapter: hit, book: b };
    }
    const bHit = l.bookByKey.get(clean) ?? l.bookByKey.get(clean.toLowerCase());
    if (bHit) return { book: bHit };
    const sHit = l.summaryByKey.get(clean) ?? l.summaryByKey.get(clean.toLowerCase());
    return sHit ? { summary: sHit.summary } : null;
  }, []);
  const followLink = useCallback((target: string) => {
    const end = resolveLink(target);
    if (!end) { if (normalizeRef(target)) toast(`Could not find “${normalizeRef(target)}” in your library.`); return; }
    if (end.chapter) void openChapter(end.book.book.id, end.chapter.id);
    else if (end.book) leaveChapter({ view: "book", bookId: end.book.book.id });
    else openSummaryDrawer(chapterDisplayTitle(end.summary), [end.summary]);
  }, [resolveLink, openChapter, leaveChapter, openSummaryDrawer]);
  // a new function when the library changes, so a chapter's links are drawn again against it
  const linkLeads = useCallback((target: string) => resolveLink(target) !== null, [resolveLink, lib]); // eslint-disable-line react-hooks/exhaustive-deps
  // the same function for the life of the applet: a Note given a new one draws again, and the chapter's Note holds the
  // quote marks, which React must not redraw under
  const followLinkRef = useRef(followLink);
  followLinkRef.current = followLink;
  const handleChapterLink = useCallback((target: string) => followLinkRef.current(target), []);

  // Save a newly marked quote
  const saveNewQuote = async () => {
    if (!draftLocator || !currentBook || !activeChapter || savingQuote) return;
    setSavingQuote(true);
    try {
      const stamp = when.path(Date.now(), true);
      const path = makeQuotePath(currentBook.title, draftLocator.quote, stamp);
      const body = formatQuoteBody(draftLocator.quote, quoteNote);
      const fields: Record<string, unknown> = {
        from: stripMd(activeChapter.path),
        book: stripMd(currentBook.book.path),
        block: draftLocator.block,
        before: draftLocator.before,
        after: draftLocator.after,
      };
      if (currentBook.fields.author) fields.by = currentBook.fields.author;

      const created = await vault.createRecord({ path, body, fields }) as LibraryRecord;
      const fullRec: LibraryRecord = {
        ...created,
        path: created.path || path,
        tags: created.tags?.length ? created.tags : ["quote"],
        fields: { ...fields, ...(created.fields ?? {}) },
        body,
      };
      if (!mounted.current) return;
      setRecords((prev) => (prev ? [fullRec, ...prev] : [fullRec]));
      setQuoteDrawerOpen(false);
      setDraftLocator(null);
      setQuoteNote("");
      setPendingSel(null);
      window.getSelection()?.removeAllRanges();
      toast("Quote saved.");
    } catch (e) {
      toast(`Could not save quote: ${e instanceof Error ? e.message : String(e)}`, { error: true });
    } finally {
      if (mounted.current) setSavingQuote(false);
    }
  };

  // Save edited note on an existing quote
  const saveQuoteNoteEdit = async (q: ParsedQuote) => {
    if (editingQuoteNote === null || savingQuoteEdit) return;
    const base = q.record.updatedAt;
    if (!base) {
      toast("This quote has no version to save against.", { error: true });
      return;
    }
    setSavingQuoteEdit(true);
    try {
      const nextBody = formatQuoteBody(q.text, editingQuoteNote);
      const updated = await vault.updateRecord(q.record.id, { if_updated_at: base, ...(q.record.body_rev ? { if_body_rev: q.record.body_rev } : {}), body: nextBody }) as LibraryRecord;
      if (!mounted.current) return;
      setRecords((prev) => (prev ? prev.map((r) => (r.id === q.record.id ? { ...r, ...updated, body_rev: updated.body_rev, body: nextBody } : r)) : prev));
      setEditingQuoteNote(null);
      toast("Quote note saved.");
    } catch (e) {
      const conflict = (e as { status?: number })?.status === 409;
      toast(conflict ? "Someone else changed this quote. Close and open it again." : `Could not save note: ${e instanceof Error ? e.message : String(e)}`, { error: true });
    } finally {
      if (mounted.current) setSavingQuoteEdit(false);
    }
  };

  const openQuoteFromList = useCallback((q: ParsedQuote) => {
    const chHit = q.chapterRef ? (chapterFor(lib.chapterByKey, q.chapterRef)) : undefined;
    if (chHit) {
      void openChapter(chHit.book.book.id, chHit.chapter.id, { focusQuoteId: q.record.id, targetBlock: q.block ?? 1 });
      return;
    }
    const bHit = q.bookRef ? (lib.bookByKey.get(q.bookRef) ?? lib.bookByKey.get(q.bookRef.toLowerCase())) : undefined;
    if (bHit) {
      setRoute({ view: "book", bookId: bHit.book.id });
      setBookTab("quotes");
      toast("Could not locate that chapter; opened the book.");
      return;
    }
    toast("Could not find the chapter for this quote.");
  }, [lib, openChapter, setRoute, setBookTab]);

  // ── Add a book ──
  /** The jobs alone, read again (an upload or a retry changed only them). */
  const loadJobs = useCallback(async () => {
    try {
      const q = (params: Record<string, unknown>) => vault.queryRecords(params) as Promise<LibraryRecord[]>;
      const { rows } = await readFolder(q, { pathPrefix: JOBS_FOLDER, includeFields: true });
      if (mounted.current) setJobs(rows.filter((j) => hasRecordKind(j, "job")));
    } catch { /* the list stays as it was; the next refresh reads it */ }
  }, []);
  const canAdd = typeof vault.upload === "function" && typeof app?.pick === "function";

  // ── texts (T-557) ──
  /** Learn this word (or every word): a Languages word for each lemma not there yet; Languages makes its cards. */
  const learnWords = useCallback(async (places: TextPlace[]): Promise<number> => {
    let made = 0;
    const added = new Set<string>();
    for (const place of places) {
      const rec = textWordRecord(place);
      if (wordKeys.has(rec.key) || added.has(rec.key)) continue;
      try {
        // untyped: Library doesn't claim words (Languages opens them, and gives the type when it makes their cards)
        await vault.createRecord({ path: rec.path, fields: rec.fields, body: rec.body });
        made++;
      } catch (e) {
        // already there (made meanwhile, or by another name for the same path): it is known
        if (!/409|conflict|exists/i.test(String((e as { status?: number })?.status ?? "") + String((e as Error)?.message ?? e))) throw e;
      }
      added.add(rec.key);
    }
    if (mounted.current) setWordKeys((prev) => new Set([...prev, ...added]));
    return made;
  }, [wordKeys]);
  /** A verse's place in his own copy of the book: the chapter, opened at the verse when it can be found. */
  const openBookVerse = useCallback(async (path: string, verse: string) => {
    const hit = lib.chapterByKey.get(stripMd(path)) ?? chapterFor(lib.chapterByKey, stripMd(path));
    if (!hit) { toast("That book isn't in your library."); return; }
    let block: number | null = null;
    try {
      const full = await vault.getRecord(hit.chapter.id) as LibraryRecord | null;
      block = verse ? verseBlock(full?.body ?? "", verse) : null;
    } catch { /* opened at its start */ }
    void openChapter(hit.book.book.id, hit.chapter.id, { targetBlock: block });
  }, [lib, openChapter]);
  /** Fields Library keeps on a text (sitting with a verse), written on the version read. */
  const saveText = useCallback(async (id: string, fields: Record<string, unknown>) => {
    const cur = textRecs.find((r) => r.id === id);
    if (!cur) return;
    const next = await vault.updateRecord(id, { if_updated_at: cur.updatedAt ?? "", fields }) as LibraryRecord;
    if (mounted.current) setTextRecs((prev) => prev.map((r) => (r.id === id ? { ...r, ...next, fields: { ...r.fields, ...fields, ...(next?.fields ?? {}) } } : r)));
  }, [textRecs]);
  /** The file onto job `job`, with its progress shown; then the job waits for an AI. */
  const sendFile = useCallback(async (job: LibraryRecord, file: PickedFile) => {
    setSending((m) => ({ ...m, [job.id]: { name: file.name, sent: 0, size: file.size } }));
    try {
      await vault.upload!(job.id, file, { onProgress: (p) => { if (mounted.current) setSending((m) => ({ ...m, [job.id]: { name: file.name, sent: p.sent, size: p.size } })); } });
      // the file is all there: an AI may take it now (on the version the upload left)
      const fresh = await vault.getRecord(job.id) as LibraryRecord | null;
      if (!fresh?.updatedAt) throw new Error("the job couldn't be read again");
      await vault.updateRecord(job.id, { if_updated_at: fresh.updatedAt, fields: { status: "waiting" } });
    } catch (e) {
      toast(`${file.name} didn't finish: ${e instanceof Error ? e.message : String(e)}. Pick it again to go on.`, { error: true });
    } finally {
      if (mounted.current) setSending((m) => { const n = { ...m }; delete n[job.id]; return n; });
      void loadJobs();
    }
  }, [loadJobs]);

  const addBook = useCallback(async () => {
    let picked: PickedFile[];
    try { picked = await app.pick({ accept: BOOK_FILES, bytes: false }); } catch (e) { toast(`Could not open the picker: ${e instanceof Error ? e.message : String(e)}`, { error: true }); return; }
    const f = picked[0];
    if (!f) return;
    let job: LibraryRecord | null = null;
    const now = new Date();
    try {
      // the same file added twice in a minute: the second is "… 2"
      for (let n = 1; !job; n++) job = await vault.createRecord({
        path: jobPath(f.name, now, n),
        body: `Add *${f.name.replace(/[*_[\]]/g, "")}* to the library.\n\nThe file is attached to this record. Its \`upload\` field lists its pieces in order, each with its SHA-256: join them in that order.\n`,
        // its `job` type comes from the folder (the manifest opens job in Jobs/Library/), as a quote's does
        fields: { do: JOB_DO, kind: "import-book", status: "uploading" },
      }).catch((e: unknown) => { if (n < 4 && (e as { status?: number })?.status === 409) return null; throw e; }) as LibraryRecord | null;
    } catch (e) {
      toast(`Could not add ${f.name}: ${e instanceof Error ? e.message : String(e)}`, { error: true });
      return;
    }
    const made = job;
    setJobs((js) => [made, ...js]);
    await sendFile(made, f);
  }, [sendFile]);

  /** An unfinished upload: the same file picked again goes on from the pieces already there. */
  const resumeJob = useCallback(async (job: LibraryRecord) => {
    const was = jobUpload(job);
    let picked: PickedFile[];
    try { picked = await app.pick({ accept: BOOK_FILES, bytes: false }); } catch (e) { toast(`Could not open the picker: ${e instanceof Error ? e.message : String(e)}`, { error: true }); return; }
    const f = picked[0];
    if (!f) return;
    if (was && (f.name !== was.name || f.size !== was.size)) { toast(`That's another file. Pick ${was.name} to go on.`, { error: true }); return; }
    await sendFile(job, f);
  }, [sendFile]);

  /** A job that couldn't be added, asked again: an AI takes it as a new one. */
  const retryJob = useCallback(async (job: LibraryRecord) => {
    try {
      const fresh = await vault.getRecord(job.id) as LibraryRecord | null;
      if (!fresh?.updatedAt) throw new Error("it couldn't be read again");
      await vault.updateRecord(job.id, { if_updated_at: fresh.updatedAt, fields: { status: "waiting", note: null, by: null } });
    } catch (e) {
      toast(`Could not ask again: ${e instanceof Error ? e.message : String(e)}`, { error: true });
    }
    void loadJobs();
  }, [loadJobs]);

  // one upload at a time: each holds one of the frame's few open calls while it goes
  const busy = Object.keys(sending).length > 0;
  const openJobs = jobs.filter((j) => str(j.fields?.status) !== "done").sort((a, b) => (b.path > a.path ? 1 : -1));

  const shelfFilter = shelfQuery.trim().toLowerCase();
  const visibleBooks = useMemo(() => {
    if (!shelfFilter) return lib.books;
    return lib.books.filter((b) => {
      const hay = [b.title, b.fields.author, b.fields.translator, b.fields.status, b.fields.kind, ...b.chapters.map(chapterDisplayTitle)]
        .join(" ")
        .toLowerCase();
      return hay.includes(shelfFilter);
    });
  }, [lib.books, shelfFilter]);

  const readingNow = useMemo(
    () => visibleBooks.filter((b) => b.fields.status === "reading" || (Boolean(b.fields.at) && b.fields.status !== "read")),
    [visibleBooks],
  );

  const quoteFilter = quotesQuery.trim().toLowerCase();
  const quotesByBookGroups = useMemo(() => {
    const filteredQuotes = !quoteFilter
      ? lib.quotes
      : lib.quotes.filter((q) => {
        const chHit = chapterFor(lib.chapterByKey, q.chapterRef);
        const bHit = chHit?.book ?? lib.bookByKey.get(q.bookRef) ?? lib.bookByKey.get(q.bookRef.toLowerCase());
        const hay = [q.text, q.note, q.by, bHit?.title ?? basenameOf(q.bookRef), chHit ? chapterDisplayTitle(chHit.chapter) : basenameOf(q.chapterRef)]
          .join(" ")
          .toLowerCase();
        return hay.includes(quoteFilter);
      });

    const map = new Map<string, { title: string; book: BookBundle | null; quotes: ParsedQuote[] }>();
    for (const q of filteredQuotes) {
      const chHit = chapterFor(lib.chapterByKey, q.chapterRef);
      const bHit = chHit?.book ?? lib.bookByKey.get(q.bookRef) ?? lib.bookByKey.get(q.bookRef.toLowerCase()) ?? null;
      const key = bHit?.book.id ?? (q.bookRef.toLowerCase() || "__other__");
      const title = bHit?.title ?? (q.bookRef ? bookTitleOf(q.bookRef) : "Other quotes");
      const entry = map.get(key) ?? { title, book: bHit, quotes: [] };
      entry.quotes.push(q);
      map.set(key, entry);
    }
    return [...map.values()];
  }, [lib, quoteFilter]);

  // ── Render: READ VIEW ──
  const openText = route.view === "text" ? texts.find((t) => t.id === route.textId) ?? null : null;
  if (openText) {
    return (
      <>
        <TextView key={openText.id} text={openText} texts={texts} known={wordKeys} today={when.stamp(Date.now()).slice(0, 10)}
          onBack={() => setRoute({ view: "home" })} onLearn={learnWords} onOpenBook={(p, v) => void openBookVerse(p, v)}
          onSaved={(f) => saveText(openText.id, f)} />
      </>
    );
  }

  if (route.view === "read" && currentBook) {
    const chapter = activeChapter && activeChapter.id === route.chapterId
      ? activeChapter
      : (lib.chapterByKey.get(route.chapterId)?.chapter ?? null);
    const chTitle = chapter ? chapterDisplayTitle(chapter) : "Chapter";

    // Ordered readable chapters for Previous / Next navigation
    const idx = currentBook.chapters.findIndex((c) => c.id === route.chapterId);
    const prevCh = idx > 0 ? currentBook.chapters[idx - 1] : null;
    const nextCh = idx >= 0 && idx + 1 < currentBook.chapters.length ? currentBook.chapters[idx + 1] : null;

    // Summaries for this chapter (or its part / book as fallback)
    const chSummaries = chapter ? (currentBook.summariesByChapter.get(chapter.id) ?? []) : [];
    const partRef = chapter ? normalizeRef(chapter.fields?.part) : "";
    const partHit = partRef ? (chapterFor(lib.chapterByKey, partRef)) : undefined;
    const partSummaries = partHit ? (currentBook.summariesByChapter.get(partHit.chapter.id) ?? []) : [];
    const availableSummaries = chSummaries.length ? chSummaries : (partSummaries.length ? partSummaries : currentBook.bookSummaries);
    const summaryLabel = chSummaries.length ? "Chapter summary" : (partSummaries.length ? "Part summary" : "Book summary");

    const chapterKey = chapter ? stripMd(chapter.path).toLowerCase() : "";
    const chapterQuotes = currentBook.quotes.filter(
      (q) => q.chapterRef.toLowerCase() === chapterKey || q.chapterRef === chapter?.id
        || (!!chapter && chapterFor(lib.chapterByKey, q.chapterRef)?.chapter.id === chapter.id),
    );
    const viewedQuote = viewedQuoteId ? lib.quoteByKey.get(viewedQuoteId) ?? null : null;

    return (
      <>
        <Page
          title={chTitle}
          kicker={currentBook.title}
          back={{ label: currentBook.title, onPress: () => leaveChapter({ view: "book", bookId: currentBook.book.id }) }}
          aside={(
            <>
              {availableSummaries.length > 0 && (
                <Button small onClick={() => openSummaryDrawer(summaryLabel, availableSummaries)}>Summary</Button>
              )}
              {chapterQuotes.length > 0 && (
                <Button small kind="quiet" onClick={() => setChapterQuotesOpen(true)}>
                  Quotes · {chapterQuotes.length}
                </Button>
              )}
            </>
          )}
          onRefresh={async () => {
            await load();
            await openChapter(currentBook.book.id, route.chapterId, { focusQuoteId: route.focusQuoteId, targetBlock: stoppedBlockRef.current, fresh: true });
          }}
        >
          {chapterError ? (
            <Problem error={chapterError} onRetry={() => void openChapter(currentBook.book.id, route.chapterId)}>
              Could not open this chapter.
            </Problem>
          ) : chapterLoading && !chapter?.body ? (
            <Loading>Opening chapter…</Loading>
          ) : chapter ? (
            <>
              <ChapterProse
                chapter={chapter}
                quotes={chapterQuotes}
                focusQuoteId={route.focusQuoteId}
                targetBlock={route.targetBlock}
                onLink={handleChapterLink}
                linkLeads={linkLeads}
                onOpenQuote={(qid) => { setEditingQuoteNote(null); setViewedQuoteId(qid); }}
                onSelection={setPendingSel}
                onActiveBlock={(blk) => { stoppedBlockRef.current = blk; }}
              />
              {(prevCh || nextCh) && (
                <div className="lib-chapter-nav">
                  {prevCh ? (
                    <Button small onClick={() => void openChapter(currentBook.book.id, prevCh.id)}>
                      ← {chapterDisplayTitle(prevCh)}
                    </Button>
                  ) : <span />}
                  {nextCh ? (
                    <Button small kind="primary" onClick={() => {
                      // on to the next chapter: that is where you are now, from its start
                      activeReadRef.current = null;
                      persistReadingPosition({ bookId: currentBook.book.id, chapterPath: nextCh.path, block: 1 });
                      void openChapter(currentBook.book.id, nextCh.id);
                    }}>
                      {chapterDisplayTitle(nextCh)} →
                    </Button>
                  ) : <span />}
                </div>
              )}
            </>
          ) : (
            <Empty>This chapter is not in your library.</Empty>
          )}

          {pendingSel && !quoteDrawerOpen && (
            <div className="lib-sel-bar">
              <span className="lib-sel-preview">“{pendingSel.quote}”</span>
              <Button
                kind="primary"
                small
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setDraftLocator(pendingSel);
                  setQuoteNote("");
                  setQuoteDrawerOpen(true);
                }}
              >
                Quote
              </Button>
              <Button
                kind="quiet"
                small
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setPendingSel(null);
                  window.getSelection()?.removeAllRanges();
                }}
              >
                Cancel
              </Button>
            </div>
          )}

          {/* Mark quote drawer */}
          <Drawer
            open={quoteDrawerOpen}
            onClose={() => { setQuoteDrawerOpen(false); setDraftLocator(null); }}
            title="Mark quote"
          >
            {draftLocator && (
              <>
                <p className="lib-summary-meta">{chTitle} · ¶ {draftLocator.block}</p>
                <div className="lib-quote-preview">“{draftLocator.quote}”</div>
                <Write
                  label="Note (optional)"
                  labelled
                  placeholder="Add a note about this passage, or save it as is…"
                  value={quoteNote}
                  onChange={setQuoteNote}
                  onSend={saveNewQuote}
                  send={savingQuote ? "Saving…" : "Save quote"}
                  canSend={!savingQuote}
                  busy={savingQuote}
                >
                  <Button kind="quiet" onClick={() => { setQuoteDrawerOpen(false); setDraftLocator(null); }}>Cancel</Button>
                </Write>
              </>
            )}
          </Drawer>

          {/* View / edit existing marked quote drawer */}
          <Drawer
            open={viewedQuote !== null}
            onClose={() => { setViewedQuoteId(null); setEditingQuoteNote(null); }}
            title="Marked quote"
          >
            {viewedQuote && (
              <>
                <p className="lib-summary-meta">
                  {chTitle}
                  {viewedQuote.block ? ` · ¶ ${viewedQuote.block}` : ""}
                  {viewedQuote.record.createdAt || viewedQuote.record.updatedAt
                    ? ` · ${when.short(viewedQuote.record.createdAt ?? viewedQuote.record.updatedAt)}`
                    : ""}
                </p>
                <div className="lib-quote-preview">“{viewedQuote.text}”</div>
                {editingQuoteNote !== null ? (
                  <Write
                    label="Your note"
                    labelled
                    placeholder="Write a note…"
                    value={editingQuoteNote}
                    onChange={setEditingQuoteNote}
                    onSend={() => saveQuoteNoteEdit(viewedQuote)}
                    send={savingQuoteEdit ? "Saving…" : "Save note"}
                    canSend={!savingQuoteEdit}
                    busy={savingQuoteEdit}
                  >
                    <Button kind="quiet" onClick={() => setEditingQuoteNote(null)}>Cancel</Button>
                  </Write>
                ) : (
                  <>
                    {viewedQuote.note && <p className="lib-quote-note">{viewedQuote.note}</p>}
                    <div className="pa-actions">
                      <Button small onClick={() => setEditingQuoteNote(viewedQuote.note)}>
                        {viewedQuote.note ? "Edit note" : "Add note"}
                      </Button>
                      <Button
                        small
                        kind="quiet"
                        onClick={async () => {
                          const ok = await app.copy(`“${viewedQuote.text}” — ${currentBook.title}${viewedQuote.note ? `\n\n${viewedQuote.note}` : ""}`);
                          toast(ok ? "Copied quote." : "Could not copy.", { error: !ok });
                        }}
                      >
                        Copy
                      </Button>
                    </div>
                  </>
                )}
              </>
            )}
          </Drawer>

          {/* Summary drawer (a tap away while reading) */}
          <Drawer
            open={summaryDrawerOpen}
            onClose={() => setSummaryDrawerOpen(false)}
            title={summaryDrawerTitle}
          >
            {summaryDrawerIds.map((sid) => {
              const rec = summaryBodies[sid] ?? records?.find((r) => r.id === sid);
              if (!rec) return null;
              const by = str(rec.fields?.by);
              const made = str(rec.fields?.made);
              return (
                <div key={sid} className="lib-summary-block">
                  {(by || made) && (
                    <p className="lib-summary-meta">
                      {[by ? `By ${by}` : "", made ? when.short(made) : ""].filter(Boolean).join(" · ")}
                    </p>
                  )}
                  {rec.body !== undefined
                    ? <Note id={rec.id} body={rec.body} path={rec.path} tags={rec.tags} fields={rec.fields} onLink={handleChapterLink} />
                    : summaryFailed.has(rec.id)
                      ? <Problem error={null} onRetry={() => void ensureSummaryBodies([rec.id], undefined, true)}>Could not open this summary.</Problem>
                      : <Loading>Opening summary…</Loading>}
                </div>
              );
            })}
          </Drawer>

          {/* Quotes in this chapter drawer */}
          <Drawer
            open={chapterQuotesOpen}
            onClose={() => setChapterQuotesOpen(false)}
            title={`Quotes in ${chTitle}`}
          >
            <List
              label={`Quotes in ${chTitle}`}
              hideLabel
              rows={chapterQuotes.map((q) => ({
                key: q.record.id,
                title: `“${q.text.length > 110 ? `${q.text.slice(0, 109).trimEnd()}…` : q.text}”`,
                meta: q.note || undefined,
                aside: q.block ? `¶ ${q.block}` : undefined,
                onPress: () => {
                  setChapterQuotesOpen(false);
                  setRoute({ view: "read", bookId: currentBook.book.id, chapterId: route.chapterId, focusQuoteId: q.record.id, targetBlock: q.block ?? 1 });
                },
              }))}
            />
          </Drawer>
        </Page>
      </>
    );
  }

  // ── Render: BOOK VIEW ──
  if (route.view === "book" && currentBook) {
    const coverUrl = currentBook.coverSrc ? coverUrls[`${currentBook.book.id}|${currentBook.coverSrc}`] : undefined;
    const stopped = parseReadingAt(currentBook.fields.at);
    const stoppedHit = stopped
      ? (chapterFor(lib.chapterByKey, stopped.chapterRef))
      : undefined;
    const partIds = new Set(currentBook.groups.map((g) => g.part?.id).filter((id): id is string => Boolean(id)));
    const chapterCount = currentBook.chapters.filter((c) => !partIds.has(c.id)).length || currentBook.chapters.length;
    const firstChapter = currentBook.chapters.find((c) => !partIds.has(c.id)) ?? currentBook.chapters[0] ?? null;
    const resumeTarget = stoppedHit?.chapter ?? firstChapter;
    const totalWords = currentBook.chapters.reduce((sum, c) => sum + (num(c.fields?.words) ?? 0), 0);

    const allSummaries: { summary: LibraryRecord; targetTitle: string; chapter: LibraryRecord | null }[] = [
      ...currentBook.bookSummaries.map((s) => ({ summary: s, targetTitle: chapterDisplayTitle(s) || currentBook.title, chapter: null })),
      ...currentBook.chapters.flatMap((ch) =>
        (currentBook.summariesByChapter.get(ch.id) ?? []).map((s) => ({ summary: s, targetTitle: chapterDisplayTitle(ch), chapter: ch })),
      ),
    ];

    return (
      <>
        <Page
          title={currentBook.title}
          kicker={currentBook.fields.author || "Book"}
          back={{ label: "Shelf", onPress: () => setRoute({ view: "home" }) }}
          aside={<Button small onClick={() => setDetailsDrawerOpen(true)}>Details</Button>}
          onRefresh={load}
        >
          <div className="lib-book-hero">
            <BookCover
              title={currentBook.title}
              author={currentBook.fields.author}
              url={coverUrl}
              size="hero"
              want={currentBook.coverSrc ? () => ensureCover(currentBook.book.id, currentBook.coverSrc, true) : undefined}
            />
            <div className="lib-book-hero-body">
              <div className="lib-book-stats">
                <span>{currentBook.fields.status}</span>
                {currentBook.fields.translator && <span>Tr. {currentBook.fields.translator}</span>}
                <span>{chapterCount} {chapterCount === 1 ? "chapter" : "chapters"}</span>
                {totalWords > 0 && <span>{totalWords.toLocaleString()} words</span>}
                {currentBook.quotes.length > 0 && <span>{currentBook.quotes.length} {currentBook.quotes.length === 1 ? "quote" : "quotes"}</span>}
              </div>
              {stoppedHit && (
                <p className="lib-muted">
                  Stopped at {chapterDisplayTitle(stoppedHit.chapter)}{stopped && stopped.block > 1 ? ` · ¶ ${stopped.block}` : ""}
                </p>
              )}
              <div className="pa-actions">
                {resumeTarget && (
                  <Button
                    kind="primary"
                    onClick={() => void openChapter(currentBook.book.id, resumeTarget.id, { targetBlock: stoppedHit ? (stopped?.block ?? 1) : 1 })}
                  >
                    {stoppedHit ? "Continue reading" : "Start reading"}
                  </Button>
                )}
                {currentBook.bookSummaries.length > 0 && (
                  <Button onClick={() => openSummaryDrawer("Book summary", currentBook.bookSummaries)}>
                    Book summary
                  </Button>
                )}
              </div>
            </div>
          </div>

          <Tabs
            label="Book sections"
            current={bookTab}
            onChange={(k) => setBookTab(k as BookTab)}
            tabs={[
              { key: "contents", label: "Contents", count: chapterCount },
              { key: "summaries", label: "Summaries", count: allSummaries.length },
              { key: "quotes", label: "Quotes", count: currentBook.quotes.length },
            ]}
          />

          {bookTab === "contents" && (
            currentBook.chapters.length === 0 ? (
              <Empty>No chapters in this book yet.</Empty>
            ) : (
              currentBook.groups.map((grp, gi) => {
                const groupChapters = grp.part ? [grp.part, ...grp.chapters] : grp.chapters;
                return (
                  <List
                    key={grp.part?.id ?? `g-${gi}`}
                    label={grp.title || (gi === 0 ? "Contents" : "Contents, continued")}
                    hideLabel={!grp.title && (currentBook.groups.length === 1 || gi > 0)}
                    rows={groupChapters.map((ch) => {
                      const isPart = grp.part?.id === ch.id;
                      const chKey = stripMd(ch.path).toLowerCase();
                      const chQuotes = currentBook.quotes.filter((q) => q.chapterRef.toLowerCase() === chKey || q.chapterRef === ch.id
                        || chapterFor(lib.chapterByKey, q.chapterRef)?.chapter.id === ch.id);
                      const chSums = currentBook.summariesByChapter.get(ch.id) ?? [];
                      const sumBody = chSums[0] ? (summaryBodies[chSums[0].id]?.body ?? chSums[0].body) : "";
                      const sumPreview = markdownPreview(sumBody, 120);
                      const words = num(ch.fields?.words);
                      const isHere = stoppedHit?.chapter.id === ch.id;
                      return {
                        key: ch.id,
                        title: isPart ? "Part opening" : chapterDisplayTitle(ch),
                        meta: sumPreview || (chSums.length ? "Summary available" : undefined),
                        aside: words ? `${words.toLocaleString()} w` : (chSums.length ? "Summary" : undefined),
                        badge: chQuotes.length > 0 ? chQuotes.length : undefined,
                        strong: isHere,
                        current: isHere,
                        under: isHere ? `Where you stopped${stopped && stopped.block > 1 ? ` · ¶ ${stopped.block}` : ""}` : undefined,
                        onPress: () => void openChapter(currentBook.book.id, ch.id, { targetBlock: isHere ? (stopped?.block ?? 1) : 1 }),
                      };
                    })}
                  />
                );
              })
            )
          )}

          {bookTab === "summaries" && (
            allSummaries.length === 0 ? (
              <Empty>No summaries for this book yet.</Empty>
            ) : (
              allSummaries.map(({ summary, targetTitle, chapter }) => {
                const full = summaryBodies[summary.id] ?? summary;
                const by = str(full.fields?.by);
                const made = str(full.fields?.made);
                return (
                  <div key={summary.id} className="lib-summary-block">
                    <div className="lib-summary-head">
                      <span className="lib-summary-title">{targetTitle}</span>
                      {chapter && (
                        <Button small kind="quiet" onClick={() => void openChapter(currentBook.book.id, chapter.id)}>
                          Read chapter
                        </Button>
                      )}
                    </div>
                    {(by || made) && (
                      <p className="lib-summary-meta">
                        {[by ? `By ${by}` : "", made ? when.short(made) : ""].filter(Boolean).join(" · ")}
                      </p>
                    )}
                    {full.body !== undefined
                      ? <Note id={full.id} body={full.body} path={full.path} tags={full.tags} fields={full.fields} onLink={handleChapterLink} />
                      : summaryFailed.has(full.id)
                        ? <Problem error={null} onRetry={() => void ensureSummaryBodies([full.id], undefined, true)}>Could not open this summary.</Problem>
                        : <Loading>Opening summary…</Loading>}
                  </div>
                );
              })
            )
          )}

          {bookTab === "quotes" && (
            currentBook.quotes.length === 0 ? (
              <Empty>No quotes marked in this book yet. Select text while reading to mark one.</Empty>
            ) : (
              <List
                label={`Quotes · ${currentBook.quotes.length}`}
                hideLabel
                rows={currentBook.quotes.map((q) => {
                  const chHit = chapterFor(lib.chapterByKey, q.chapterRef);
                  const place = [
                    chHit ? chapterDisplayTitle(chHit.chapter) : basenameOf(q.chapterRef),
                    q.block ? `¶ ${q.block}` : "",
                  ].filter(Boolean).join(" · ");
                  return {
                    key: q.record.id,
                    title: `“${q.text}”`,
                    meta: [q.note, place].filter(Boolean).join(" — "),
                    aside: when.short(q.record.createdAt ?? q.record.updatedAt),
                    onPress: () => openQuoteFromList(q),
                  };
                })}
              />
            )
          )}

          {/* Book Details Drawer (status, rating, finished, metadata) */}
          <Drawer open={detailsDrawerOpen} onClose={() => setDetailsDrawerOpen(false)} title="Book details">
            <Fields
              label="Book details"
              fields={[
                { name: "status", label: "Status", kind: "choice", choices: BOOK_STATUSES, value: currentBook.fields.status },
                { name: "rating", label: "Rating", kind: "number", value: currentBook.fields.rating },
                { name: "finished", label: "Finished", kind: "date", value: currentBook.fields.finished || null },
                { name: "author", label: "Author", kind: "text", value: currentBook.fields.author, readOnly: true },
                ...(currentBook.fields.translator ? [{ name: "translator", label: "Translator", kind: "text" as const, value: currentBook.fields.translator, readOnly: true }] : []),
                ...(currentBook.fields.language ? [{ name: "language", label: "Language", kind: "text" as const, value: currentBook.fields.language, readOnly: true }] : []),
                ...(currentBook.fields.kind ? [{ name: "kind", label: "Kind", kind: "choice" as const, choices: BOOK_KINDS, value: currentBook.fields.kind, readOnly: true }] : []),
                ...(currentBook.fields.rights ? [{ name: "rights", label: "Rights", kind: "text" as const, value: currentBook.fields.rights, readOnly: true }] : []),
                ...(currentBook.fields.source ? [{ name: "source", label: "Source", kind: "text" as const, value: currentBook.fields.source, readOnly: true }] : []),
              ]}
              onSave={async (name, value) => {
                const patch: Record<string, unknown> = { [name]: value };
                if (name === "status" && value === "read" && !currentBook.fields.finished) {
                  patch.finished = when.stamp(Date.now()).slice(0, 10);
                }
                if (await patchBookFields(currentBook.book.id, patch)) toast("Updated book.");
              }}
            />
          </Drawer>

          {/* Book Summary Drawer */}
          <Drawer open={summaryDrawerOpen} onClose={() => setSummaryDrawerOpen(false)} title={summaryDrawerTitle}>
            {summaryDrawerIds.map((sid) => {
              const rec = summaryBodies[sid] ?? records?.find((r) => r.id === sid);
              if (!rec) return null;
              return (
                <div key={sid} className="lib-summary-block">
                  {rec.body !== undefined
                    ? <Note id={rec.id} body={rec.body} path={rec.path} tags={rec.tags} fields={rec.fields} onLink={handleChapterLink} />
                    : summaryFailed.has(rec.id)
                      ? <Problem error={null} onRetry={() => void ensureSummaryBodies([rec.id], undefined, true)}>Could not open this summary.</Problem>
                      : <Loading>Opening summary…</Loading>}
                </div>
              );
            })}
          </Drawer>
        </Page>
      </>
    );
  }

  // ── Render: HOME (SHELF & QUOTES) ──
  return (
    <>
      <Page
        title="Library"
        wide={homeTab === "shelf"}
        onRefresh={load}
      >
        <Tabs
          label="Library views"
          current={homeTab}
          onChange={(k) => setHomeTab(k as HomeTab)}
          tabs={[
            { key: "shelf", label: "Shelf", count: lib.books.length },
            ...(texts.length ? [{ key: "texts", label: "Texts", count: texts.length }] : []),
            { key: "quotes", label: "Quotes", count: lib.quotes.length },
          ]}
        />

        {capped && !error && (
          <p className="lib-summary-meta">Your library has more than 5,000 records in one folder; only the first 5,000 are shown.</p>
        )}
        {error ? (
          <Problem error={error} onRetry={load}>Could not read your library.</Problem>
        ) : records === null ? (
          <Loading>Opening your library…</Loading>
        ) : homeTab === "shelf" ? (
          <>
            {canAdd && (
              <div className="pa-actions lib-add">
                <Button kind="primary" disabled={busy} onClick={() => void addBook()}>Add a book</Button>
              </div>
            )}
            {openJobs.length > 0 && (
              <section className="lib-shelf-section" aria-label="Being added">
                <p className="lib-section-label">Being added</p>
                {openJobs.map((j) => {
                  const up = jobUpload(j);
                  const now = sending[j.id];
                  const name = now?.name ?? up?.name ?? basenameOf(j.path);
                  return (
                    <Card key={j.id}>
                      <div className="lib-job">
                        <p className="lib-job-name">{name}</p>
                        <p className="lib-muted">{jobLine(j, now)}</p>
                        {now && <progress max={now.size || 1} value={now.sent} aria-label={`Uploading ${name}`} />}
                        {!now && str(j.fields?.status) === "uploading" && canAdd && (
                          <div className="pa-actions"><Button small disabled={busy} onClick={() => void resumeJob(j)}>Pick it again</Button></div>
                        )}
                        {str(j.fields?.status) === "failed" && (
                          <div className="pa-actions"><Button small onClick={() => void retryJob(j)}>Try again</Button></div>
                        )}
                      </div>
                    </Card>
                  );
                })}
              </section>
            )}
            {lib.books.length > 0 && (
              <Search
                label="Search books"
                placeholder="Search books, authors, chapters"
                value={shelfQuery}
                onChange={setShelfQuery}
                onSearch={setShelfQuery}
                live={150}
              />
            )}

            {visibleBooks.length === 0 ? (shelfFilter || !openJobs.length) && (
              <Empty>
                {shelfFilter
                  ? `No books match “${shelfQuery}”.`
                  : canAdd ? "No books yet. Add one: an epub or a PDF." : "No books in Books/ yet. Import a book into your vault to see it on the shelf."}
              </Empty>
            ) : (
              <>
                {readingNow.length > 0 && !shelfFilter && (
                  <section className="lib-shelf-section" aria-label="Reading now">
                    <p className="lib-section-label">Reading now</p>
                    <div className="lib-reading-grid">
                      {readingNow.map((b) => {
                        const coverUrl = b.coverSrc ? coverUrls[`${b.book.id}|${b.coverSrc}`] : undefined;
                        const stopped = parseReadingAt(b.fields.at);
                        const stoppedCh = stopped
                          ? (chapterFor(lib.chapterByKey, stopped.chapterRef))?.chapter
                          : undefined;
                        const firstCh = b.chapters.find((c) => !b.groups.some((g) => g.part?.id === c.id)) ?? b.chapters[0];
                        const resumeCh = stoppedCh ?? firstCh;
                        return (
                          <Card key={b.book.id}>
                            <div className="lib-reading-card">
                              <BookCover
                                title={b.title}
                                author={b.fields.author}
                                url={coverUrl}
                                want={b.coverSrc ? () => ensureCover(b.book.id, b.coverSrc, true) : undefined}
                              />
                              <div className="lib-reading-meta">
                                <p className="lib-reading-title">{b.title}</p>
                                {b.fields.author && <p className="lib-muted">{b.fields.author}</p>}
                                {stoppedCh && (
                                  <p className="lib-muted">
                                    Stopped at {chapterDisplayTitle(stoppedCh)}{stopped && stopped.block > 1 ? ` · ¶ ${stopped.block}` : ""}
                                  </p>
                                )}
                                <div className="pa-actions">
                                  {resumeCh && (
                                    <Button
                                      kind="primary"
                                      small
                                      onClick={() => void openChapter(b.book.id, resumeCh.id, { targetBlock: stoppedCh ? (stopped?.block ?? 1) : 1 })}
                                    >
                                      Continue
                                    </Button>
                                  )}
                                  <Button
                                    small
                                    onClick={() => { setBookTab("contents"); setRoute({ view: "book", bookId: b.book.id }); }}
                                  >
                                    Contents
                                  </Button>
                                </div>
                              </div>
                            </div>
                          </Card>
                        );
                      })}
                    </div>
                  </section>
                )}

                <section className="lib-shelf-section" aria-label="All books">
                  <p className="lib-section-label">
                    {shelfFilter ? `Matches · ${visibleBooks.length}` : `Shelf · ${visibleBooks.length}`}
                  </p>
                  <div className="lib-shelf-grid">
                    {visibleBooks.map((b) => {
                      const coverUrl = b.coverSrc ? coverUrls[`${b.book.id}|${b.coverSrc}`] : undefined;
                      const openBook = () => {
                        setBookTab("contents");
                        setRoute({ view: "book", bookId: b.book.id });
                      };
                      return (
                        <div
                          key={b.book.id}
                          role="button"
                          tabIndex={0}
                          className="lib-book-card"
                          aria-label={b.title}
                          onClick={openBook}
                          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openBook(); } }}
                        >
                          <BookCover
                            title={b.title}
                            author={b.fields.author}
                            url={coverUrl}
                            want={b.coverSrc ? () => ensureCover(b.book.id, b.coverSrc) : undefined}
                          />
                          <span className="lib-book-card-title">{b.title}</span>
                          {b.fields.author && <span className="lib-book-card-author">{b.fields.author}</span>}
                          <span className="lib-book-card-status">
                            {[
                              b.fields.status,
                              b.quotes.length ? `${b.quotes.length} ${b.quotes.length === 1 ? "quote" : "quotes"}` : "",
                            ].filter(Boolean).join(" · ")}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </section>
              </>
            )}
          </>
        ) : homeTab === "texts" && texts.length ? (
          <section className="lib-texts" aria-label="Texts">
            <p className="lib-muted">Prayers and verses you practise: chant along, take them word by word, or sit with one verse.</p>
            <List label="Texts" hideLabel rows={texts.map((t) => ({
              key: t.id,
              title: t.title,
              meta: <>
                <span className="lib-text-first" lang={t.script === "deva" ? "sa-Deva" : t.script === "hebr" ? "he" : undefined} dir={t.dir}>{t.verses[0]?.lines[0]?.text || t.verses[0]?.lines[0]?.translit}</span>
                <span className="lib-text-meta">{[languageName(t.language), `${t.verses.length} ${t.verses.length === 1 ? "verse" : "verses"}`, sitDay(t.sit, when.stamp(Date.now()).slice(0, 10)) ? "sitting with a verse" : ""].filter(Boolean).join(" · ")}</span>
              </>,
              onPress: () => setRoute({ view: "text", textId: t.id }),
            }))} />
          </section>
        ) : (
          <>
            {lib.quotes.length > 0 && (
              <Search
                label="Search quotes"
                placeholder="Search quotes, notes, books"
                value={quotesQuery}
                onChange={setQuotesQuery}
                onSearch={setQuotesQuery}
                live={150}
              />
            )}

            {quotesByBookGroups.length === 0 ? (
              <Empty>
                {quoteFilter
                  ? `No quotes match “${quotesQuery}”.`
                  : "No quotes yet. Select any passage while reading a chapter to mark it."}
              </Empty>
            ) : (
              quotesByBookGroups.map((grp) => (
                <List
                  key={grp.book?.book.id ?? grp.title}
                  label={`${grp.title} · ${grp.quotes.length}`}
                  rows={grp.quotes.map((q) => {
                    const chHit = chapterFor(lib.chapterByKey, q.chapterRef);
                    const place = [
                      chHit ? chapterDisplayTitle(chHit.chapter) : basenameOf(q.chapterRef),
                      q.block ? `¶ ${q.block}` : "",
                    ].filter(Boolean).join(" · ");
                    return {
                      key: q.record.id,
                      title: `“${q.text}”`,
                      meta: [q.note, place].filter(Boolean).join(" — "),
                      aside: when.short(q.record.createdAt ?? q.record.updatedAt),
                      onPress: () => openQuoteFromList(q),
                    };
                  })}
                />
              ))
            )}
          </>
        )}
      </Page>
    </>
  );
}
