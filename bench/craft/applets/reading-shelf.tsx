// Reading Shelf: my books, what I'm reading, what's next, and how the year's reading goes. Books are records in Books/
// (fields: title, author, shelf reading|want|read, pages, page, started, finished, rating, genre).
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Bars, Button, Card, ChipGroup, Choice, Drawer, Empty, Facts, Field, Icon, Lead, Loading, Meter, Page, Problem, ready,
  Said, Search, Section, StatGrid, Tag, theme, toast, useSaved, vault, when, num,
} from "parachute";

const FOLDER = "Books/";
const GOAL = 24; // books a year
type Shelf = "reading" | "want" | "read";
const SHELVES: { value: Shelf; label: string; icon: "book-open" | "bookmark" | "check-circle" }[] = [
  { value: "reading", label: "Reading", icon: "book-open" },
  { value: "want", label: "Up next", icon: "bookmark" },
  { value: "read", label: "Read", icon: "check-circle" },
];
type Book = {
  id: string; path: string; updatedAt: string;
  title: string; author: string; shelf: Shelf; pages: number; page: number;
  started: string; finished: string; rating: number; genre: string;
};

const str = (v: unknown) => (typeof v === "string" ? v : "");
const int = (v: unknown) => { const n = typeof v === "number" ? v : Number(v); return Number.isFinite(n) && n > 0 ? Math.round(n) : 0; };
const toBook = (r: { id: string; path: string; updatedAt: string | null; fields?: Record<string, unknown> }): Book => {
  const f = r.fields ?? {};
  const shelf = (["reading", "want", "read"] as const).find((s) => s === f.shelf) ?? "want";
  return {
    id: r.id, path: r.path, updatedAt: r.updatedAt ?? "",
    title: str(f.title) || r.path.slice(FOLDER.length), author: str(f.author), shelf,
    pages: int(f.pages), page: int(f.page), started: str(f.started), finished: str(f.finished),
    rating: Math.min(5, int(f.rating)), genre: str(f.genre),
  };
};
const fieldsOf = (b: Book): Record<string, unknown> => ({ title: b.title, author: b.author, shelf: b.shelf, pages: b.pages, page: b.page, started: b.started, finished: b.finished, rating: b.rating, genre: b.genre });
const cleanName = (s: string) => s.replace(/[\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ── A cover drawn from the book's own title ───────────────────────────────────────────────────────────────────────────
// The data has no pictures, so each book gets a pattern made from its title (the same title, the same cover), in the
// theme's own colours read from its tokens, as a `data:` SVG for Card's `media` (no part draws a cover).
type Ink = { desk: string; cloth: string; wash: string; mark: string; rule: string; edge: number };
const readInk = (): Ink => {
  const css = getComputedStyle(document.documentElement);
  const v = (n: string) => css.getPropertyValue(n).trim();
  return document.documentElement.dataset.daylight === "true"
    ? { desk: v("--bg"), cloth: v("--bg"), wash: v("--bg"), mark: v("--ink"), rule: v("--ink"), edge: 2 }
    : { desk: v("--track"), cloth: v("--surface"), wash: v("--accent-fill"), mark: v("--ink-subtle"), rule: v("--line-strong"), edge: 1.5 };
};
const hash = (s: string) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.codePointAt(0)!, 16777619); return h >>> 0; };
// the picture's size: a short band, the book's cloth seen up close, its spine at the left (the card keeps this shape);
// the pattern stops short of the right end, where the card draws its ›
const W = 300, H = 64;
function coverOf(title: string, ink: Ink): string {
  const h = hash(title), pick = (n: number, shift: number) => (h >>> shift) % n;
  const cloth = pick(2, 3) ? ink.cloth : ink.wash, x = 22;
  let art = "";
  switch (pick(4, 0)) {
    case 0: // bands along it
      for (let i = 0, y = 10 + pick(8, 4); i < 4 && y < H; i++, y += 9 + pick(6, 8 + i)) art += `<rect x="${x}" y="${y}" width="${W}" height="${2 + pick(4, 12 + i)}" fill="${ink.mark}"/>`;
      break;
    case 1: // rings from a corner
      for (let r = 12; r < 260; r += 12 + pick(6, 14)) art += `<circle cx="${pick(2, 6) ? W : x}" cy="${pick(2, 7) ? H : 0}" r="${r}" fill="none" stroke="${ink.mark}" stroke-width="1.5"/>`;
      break;
    case 2: { // slanting lines
      const step = 9 + pick(6, 7), lean = pick(2, 11) ? 1 : -1;
      for (let xx = x - H; xx < W + H; xx += step) art += `<path d="M${xx} ${H}l${lean * H} ${-H}" stroke="${ink.mark}" stroke-width="1.25"/>`;
      break;
    }
    default: { // dots
      const gap = 10 + pick(5, 7);
      for (let yy = gap / 2; yy < H; yy += gap) for (let xx = x + gap; xx < W; xx += gap) if (hash(`${title}${xx},${yy}`) % 3) art += `<circle cx="${xx}" cy="${yy}" r="2" fill="${ink.mark}"/>`;
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`
    + `<rect width="${W}" height="${H}" fill="${ink.desk}"/><rect x="${x}" width="${W - x}" height="${H}" fill="${cloth}"/>`
    + `<clipPath id="b"><rect x="${x}" width="${W - x - 48}" height="${H}"/></clipPath><g clip-path="url(#b)">${art}</g>`
    + `<path d="M${x} 0V${H}M${x - 8} 0V${H}" stroke="${ink.rule}" stroke-width="${ink.edge}"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
/** The theme's colours for the covers, read again whenever the look changes. */
function useInk(): Ink | null {
  // read at once when the look is already on the page, so the covers come with the first paint (no shift)
  const [ink, setInk] = useState<Ink | null>(() => { const i = readInk(); return i.desk ? i : null; });
  useEffect(() => theme.on(() => requestAnimationFrame(() => setInk(readInk()))), []);
  return ink;
}

// ── The year ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const dayOfYear = (ymd: string) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return { day: Math.round((Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 1)) / 86_400_000) + 1, of: (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 366 : 365 };
};
const plural = (n: number, one: string, many = `${one}s`) => `${num.count(n)} ${n === 1 ? one : many}`;

export default function ReadingShelf() {
  const [books, setBooks] = useState<Book[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [shelf, setShelf] = useSaved<Shelf>("shelf", "reading");
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const ink = useInk();

  const load = async () => {
    try {
      const all: Book[] = [];
      for (let offset = 0; ; offset += 500) {
        const rows = await vault.queryRecords({ pathPrefix: FOLDER, includeFields: true, limit: 500, ...(offset ? { offset } : {}) });
        all.push(...rows.map(toBook));
        if (rows.length < 500) break;
      }
      setBooks(all);
      setError(null);
    } catch (e) {
      setError(e);
    }
  };
  useEffect(() => { ready().then(load); }, []);

  const today = when.ymd();
  const year = today.slice(0, 4);
  const put = (b: Book) => setBooks((all) => (all ?? []).filter((x) => x.id !== b.id).concat(b));

  /** A change to a book, against the version read; a book changed elsewhere meanwhile is read again, not written over. */
  const change = async (b: Book, fields: Record<string, unknown>) => {
    try {
      const saved = await vault.updateRecord(b.id, { if_updated_at: b.updatedAt, fields });
      put(toBook({ ...saved, fields: { ...fieldsOf(b), ...fields, ...(saved.fields ?? {}) } }));
      return true;
    } catch (e) {
      if ((e as { status?: number })?.status === 409) {
        toast(`${b.title} was changed somewhere else. It's read again: try once more.`, { error: true });
        void load();
      } else toast(`${b.title} not saved: ${errText(e)}`, { error: true });
      return false;
    }
  };

  const add = async (d: { title: string; author: string; pages: number; shelf: Shelf }) => {
    const title = cleanName(d.title);
    if (!title) return false;
    if (books?.some((b) => b.path === `${FOLDER}${title}`)) { toast(`${title} is already on your shelf.`, { error: true }); return false; }
    const fields: Record<string, unknown> = { title, author: d.author.trim(), shelf: d.shelf, pages: d.pages, page: d.shelf === "read" ? d.pages : 0 };
    if (d.shelf === "reading") fields.started = today;
    if (d.shelf === "read") fields.finished = today;
    try {
      const made = await vault.createRecord({ path: `${FOLDER}${title}`, body: "", types: ["book"], fields });
      put(toBook({ ...made, fields: { ...fields, ...(made.fields ?? {}) } }));
      setShelf(d.shelf);
      setQuery("");
      toast(`${title} is on ${SHELVES.find((s) => s.value === d.shelf)!.label}.`);
      return true;
    } catch (e) {
      toast(`${title} not added: ${errText(e)}`, { error: true });
      return false;
    }
  };

  const view = useMemo(() => {
    const list = books ?? [];
    const q = query.trim().toLowerCase();
    const match = (b: Book) => !q || `${b.title} ${b.author} ${b.genre}`.toLowerCase().includes(q);
    const on = (s: Shelf) => list.filter((b) => b.shelf === s && match(b));
    const order: Record<Shelf, (a: Book, b: Book) => number> = {
      reading: (a, b) => b.started.localeCompare(a.started),
      want: (a, b) => a.title.localeCompare(b.title),
      read: (a, b) => b.finished.localeCompare(a.finished),
    };
    const thisYear = list.filter((b) => b.shelf === "read" && b.finished.startsWith(year));
    return { on, order, thisYear, reading: list.filter((b) => b.shelf === "reading").sort(order.reading) };
  }, [books, query, year]);

  const open = books?.find((b) => b.id === openId) ?? null;
  // the book last opened stays drawn while its drawer goes away
  const last = useRef<Book | null>(null);
  if (open) last.current = open;

  if (error) return (
    <Page title="Reading Shelf" wide onRefresh={load}>
      <Problem error={error} onRetry={load}>Couldn't read your books.</Problem>
    </Page>
  );
  if (books === null) return <Page title="Reading Shelf" wide><Loading>Reading your shelf…</Loading></Page>;

  const addDrawer = <AddBook open={adding} shelf={shelf} onClose={() => setAdding(false)} onAdd={add} />;

  if (books.length === 0) return (
    <Page title="Reading Shelf" wide onRefresh={load}>
      <Empty icon="book-open" title="Your shelf starts here" action={{ label: "Add a book", onPress: () => setAdding(true) }}>
        Add what you're reading and what you want to read next. Finished books fill this year's goal of {GOAL}.
      </Empty>
      {addDrawer}
    </Page>
  );

  // the year: how many finished, against the pace a goal of GOAL asks by today
  const done = view.thisYear.length;
  const { day, of } = dayOfYear(today);
  const due = Math.floor((GOAL * day) / of);
  const left = Math.max(0, GOAL - done);
  const status: { tone: "success" | "warning"; word: string; line: string } = done >= GOAL
    ? { tone: "success", word: "Goal reached", line: `${plural(done - GOAL, "book")} past ${GOAL}.` }
    : done >= due
      ? { tone: "success", word: "On pace", line: done > due ? `${plural(done - due, "book")} ahead; ${plural(left, "book")} to go.` : `${plural(left, "book")} to go.` }
      : { tone: "warning", word: "Behind pace", line: `${plural(due - done, "book")} short of where ${GOAL} a year would be by now; ${plural(left, "book")} to go.` };
  const now = view.reading.length
    ? `Reading ${view.reading.slice(0, 2).map((b) => b.title).join(" and ")}${view.reading.length > 2 ? ` and ${view.reading.length - 2} more` : ""}.`
    : "Nothing on the go: pick one from Up next.";

  const months = Array.from({ length: 12 }, (_, i) => {
    const key = `${year}-${String(i + 1).padStart(2, "0")}`;
    return { key, label: when.month(`${key}-01`).slice(0, 1), value: view.thisYear.filter((b) => b.finished.startsWith(key)).length };
  });
  const best = months.reduce((a, m) => (m.value > a.value ? m : a), months[0]);
  const rated = view.thisYear.filter((b) => b.rating);
  const genres = new Map<string, number>();
  for (const b of view.thisYear) if (b.genre) genres.set(b.genre, (genres.get(b.genre) ?? 0) + 1);
  const topGenre = [...genres].sort((a, b) => b[1] - a[1])[0];
  const pagesRead = view.thisYear.reduce((n, b) => n + b.pages, 0) + view.reading.reduce((n, b) => n + b.page, 0);

  const shown = view.on(shelf).sort(view.order[shelf]);
  const shelfName = SHELVES.find((s) => s.value === shelf)!.label;

  return (
    <Page title="Reading Shelf" wide onRefresh={load} className="shelf">
      <style>{css}</style>
      <Lead
        kicker={`${year} goal`}
        title="Books finished this year"
        value={`${done} of ${GOAL}`}
        tone={status.tone}
        note={<><Tag tone={status.tone}>{status.word}</Tag> {status.line} {now}</>}
        actions={<Button kind="primary" icon="plus" onClick={() => setAdding(true)}>Add a book</Button>}
      />
      <div className="pa-aside">
        <div className="pa-stack">
          <div className="pa-stack" data-gap="tight">
            <Search label="Search your books" placeholder="Title, author or genre" value={query} onChange={setQuery} onSearch={setQuery} live={150} />
            <ChipGroup label="Shelf" value={shelf} onChange={setShelf}
              options={SHELVES.map((s) => ({ value: s.value, label: s.label, icon: s.icon, count: view.on(s.value).length }))} />
          </div>
          {shown.length ? (
            <div className="pa-grid shelf-cards">
              {shown.map((b) => (
                <Card key={b.id} level="flat" kicker={b.author || "Author unknown"} title={b.title} onPress={() => setOpenId(b.id)}
                  media={ink ? { src: coverOf(b.title, ink), alt: "", width: W, height: H } : undefined}
                  aside={b.shelf === "read" && b.rating ? <Stars n={b.rating} /> : undefined}
                  footer={footerOf(b)}>
                  {b.shelf === "reading" && b.pages > 0 && (
                    <Meter value={b.page} of={b.pages} label={`${b.title}: page ${b.page} of ${b.pages}`} />
                  )}
                </Card>
              ))}
            </div>
          ) : query ? (
            <Empty icon="search" title={`Nothing on ${shelfName} matches “${query}”`}
              action={{ label: "Clear the search", onPress: () => setQuery("") }}>
              The counts beside each shelf say where it is.
            </Empty>
          ) : (
            <Empty icon={SHELVES.find((s) => s.value === shelf)!.icon} title={emptyTitle[shelf]}
              action={{ label: "Add a book", onPress: () => setAdding(true) }}>{emptyLine[shelf]}</Empty>
          )}
        </div>
        <div className="pa-stack shelf-year" data-gap="section">
          <Section title="Finished by month" note={`${year}, against ${GOAL / 12} a month`}>
            <Bars items={months} max={Math.max(GOAL / 12 + 1, best.value)} format={(n) => num.count(n)}
              target={{ value: GOAL / 12, label: `${GOAL / 12} a month reaches ${GOAL}` }} table
              label={done ? `${plural(done, "book")} finished in ${year}; the most in a month was ${best.value}, in ${when.month(`${best.key}-01`)}` : `No books finished yet in ${year}`} />
          </Section>
          <Section title="This year">
            <StatGrid label="This year" columns={2} items={[
              { key: "pages", label: "Pages read", value: num.count(pagesRead), icon: "book" },
              { key: "rating", label: "Average rating", value: rated.length ? `${num.count(rated.reduce((n, b) => n + b.rating, 0) / rated.length, 1)} / 5` : "–", icon: "star" },
              { key: "month", label: "A month", value: num.count(done / Math.max(1, Number(today.slice(5, 7))), 1), delta: `${GOAL / 12} for the goal`, icon: "calendar" },
              { key: "genre", label: "Most read", value: topGenre ? topGenre[0] : "–", delta: topGenre ? plural(topGenre[1], "book") : undefined, icon: "bookmark" },
            ]} />
          </Section>
        </div>
      </div>
      {last.current && <BookDrawer key={last.current.id} open={!!open} book={last.current} today={today} onClose={() => setOpenId(null)} change={change} />}
      {addDrawer}
    </Page>
  );
}

const emptyTitle: Record<Shelf, string> = { reading: "Nothing on the go", want: "No books waiting", read: "No books finished yet" };
const emptyLine: Record<Shelf, string> = {
  reading: "Start one from Up next, or add the book you've picked up.",
  want: "Books you'd like to read next go here.",
  read: "Books you finish move here, with the day you finished.",
};

function footerOf(b: Book) {
  if (b.shelf === "reading") return b.pages ? `Page ${num.count(b.page)} of ${num.count(b.pages)} · ${num.percent(b.page / b.pages)}` : "Reading";
  if (b.shelf === "read") return b.finished ? `Finished ${when.md(b.finished)}${b.finished.slice(0, 4) !== when.ymd().slice(0, 4) ? `, ${b.finished.slice(0, 4)}` : ""}` : "Finished";
  return [b.pages ? `${num.count(b.pages)} pages` : "", b.genre].filter(Boolean).join(" · ") || "Up next";
}

function Stars({ n }: { n: number }) {
  return (
    <span className="pa-cluster shelf-stars" role="img" aria-label={`${n} of 5`}>
      <Icon name="star-filled" size={14} />
      <span className="pa-t-small pa-t-num">{n}</span>
    </span>
  );
}

/** One book: its facts, and what to do next on its shelf. */
function BookDrawer({ open, book, today, onClose, change }: {
  open: boolean; book: Book; today: string; onClose: () => void; change: (b: Book, f: Record<string, unknown>) => Promise<boolean>;
}) {
  const [said, setSaid] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async (f: Record<string, unknown>, words: string, close = false) => {
    setBusy(true);
    const ok = await change(book, f);
    setBusy(false);
    if (!ok) return;
    if (close) { toast(words); onClose(); } else setSaid(words);
  };
  const logPage = (text: string) => {
    if (!text.trim()) return;
    const n = Math.round(Number(text.trim()));
    if (!Number.isFinite(n) || n < 0) { setSaid(""); toast("Give the page as a number.", { error: true }); return; }
    if (book.pages && n >= book.pages) return run({ page: book.pages, shelf: "read", finished: today }, `${book.title} is finished. Well read.`, true);
    return run({ page: n }, `On page ${num.count(n)}${book.pages ? ` of ${num.count(book.pages)}` : ""}.`);
  };
  return (
    <Drawer open={open} onClose={onClose} title={book.title}>
      <div className="pa-stack">
        <Facts items={[
          { label: "Author", value: book.author },
          { label: "Genre", value: book.genre },
          { label: "Pages", value: book.pages ? num.count(book.pages) : "" },
          book.shelf === "read"
            ? { label: "Finished", value: book.finished ? when.date(book.finished) : "" }
            : { label: "Started", value: book.started ? when.date(book.started) : "" },
        ]} />
        {book.shelf === "reading" && (
          <>
            {book.pages > 0 && <Meter value={book.page} of={book.pages} label={`Page ${book.page} of ${book.pages}`} />}
            <Field label="Page you're on" placeholder={book.page ? String(book.page) : "A page number"} action="Save page" onAction={logPage} />
            <div className="pa-actions">
              <Button icon="check" busy={busy} onClick={() => run({ shelf: "read", finished: today, ...(book.pages ? { page: book.pages } : {}) }, `${book.title} moved to Read.`, true)}>Finished it</Button>
            </div>
          </>
        )}
        {book.shelf === "want" && (
          <div className="pa-actions">
            <Button icon="book-open" busy={busy} onClick={() => run({ shelf: "reading", started: today, page: 0 }, `Started ${book.title}.`, true)}>Start reading</Button>
          </div>
        )}
        {book.shelf === "read" && (
          <Choice label="Your rating" value={String(book.rating || "")} onChange={(v) => run({ rating: Number(v) }, `Rated ${v} of 5.`)}
            options={[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: String(n), says: ratingWords[n - 1] }))} />
        )}
        <Said>{said}</Said>
      </div>
    </Drawer>
  );
}
const ratingWords = ["Didn't take to it.", "Had its moments.", "Good.", "Very good.", "One to keep."];

/** A new book: its title, author and length, and the shelf it starts on. */
function AddBook({ open, shelf, onClose, onAdd }: {
  open: boolean; shelf: Shelf; onClose: () => void;
  onAdd: (d: { title: string; author: string; pages: number; shelf: Shelf }) => Promise<boolean>;
}) {
  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState("");
  const [pages, setPages] = useState("");
  const [to, setTo] = useState<Shelf>(shelf === "read" ? "want" : shelf);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setTo(shelf === "read" ? "want" : shelf); }, [open]);
  const submit = async () => {
    if (!title.trim()) { toast("Give the book a title.", { error: true }); return; }
    setBusy(true);
    const ok = await onAdd({ title, author, pages: int(pages), shelf: to });
    setBusy(false);
    if (ok) { setTitle(""); setAuthor(""); setPages(""); onClose(); }
  };
  return (
    <Drawer open={open} onClose={onClose} title="Add a book">
      <form className="pa-stack" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <Field label="Title" placeholder="The book's title" value={title} onChange={setTitle} />
        <Field label="Author" placeholder="Who wrote it" value={author} onChange={setAuthor} />
        <Field label="Pages" placeholder="How many pages" value={pages} onChange={setPages} />
        <ChipGroup label="Put it on" labelled value={to} onChange={setTo}
          options={SHELVES.map((s) => ({ value: s.value, label: s.label, icon: s.icon }))} />
        <div className="pa-actions">
          <Button kind="primary" icon="plus" busy={busy} onClick={() => void submit()}>Add to shelf</Button>
          <Button kind="quiet" onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Drawer>
  );
}

const css = `
.shelf .shelf-stars { gap: var(--s1); color: var(--ink); }
@media (max-width: 959px) { .shelf .shelf-year { padding-top: var(--s5); } }
`;
