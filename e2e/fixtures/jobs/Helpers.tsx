// A test applet for e2e/jobs.spec.ts (docs/design/JOBS.md): it leaves a job for a helper the box runs and shows it go.
//   Words/   each word: "Make its sound" leaves a word-sound job; the sound plays once the helper set it
//   Books/   each book: "Summarize" leaves a summarize-book job; the summary shows once the helper made it
import { useEffect, useRef, useState } from "react";
import { Button, jobs, Page, vault } from "parachute";

type Rec = { id: string; path: string; updatedAt: string; fields?: Record<string, unknown>; body?: string };
const str = (v: unknown) => (typeof v === "string" ? v : "");
const nameOf = (r: Rec) => r.path.slice(r.path.lastIndexOf("/") + 1);

/** A job in words: where it stands, never who took it. */
function said(job: Rec | undefined): string {
  const s = str(job?.fields?.status);
  if (s === "waiting") return Number(job?.fields?.attempts ?? 0) > 0 ? "Trying again soon." : "Waiting for a helper.";
  if (s === "working") return "Being made.";
  if (s === "failed") return `Couldn't be made${str(job?.fields?.note) ? `: ${str(job?.fields?.note)}` : "."}`;
  return "";
}

export default function Helpers() {
  const [words, setWords] = useState<Rec[]>([]);
  const [books, setBooks] = useState<Rec[]>([]);
  /** The newest job for each record, by the record's id. */
  const [byTarget, setByTarget] = useState<Record<string, Rec>>({});
  const [sounds, setSounds] = useState<Record<string, { url: string; size: number }>>({});
  const [summaries, setSummaries] = useState<Record<string, string>>({});
  const asked = useRef(new Set<string>());

  const load = async () => {
    setWords(await vault.queryRecords({ pathPrefix: "Words/", includeFields: true, limit: 50 }) as Rec[]);
    setBooks(await vault.queryRecords({ pathPrefix: "Books/", includeFields: true, limit: 50 }) as Rec[]);
  };
  const seeJob = (j: Rec) => { const t = str(j.fields?.target); if (t) setByTarget((m) => ({ ...m, [t]: j })); };

  /** Each job it follows, as the kit hands it on: as it is now, then each change (one watch of the vault for all). */
  const stops = useRef<(() => void)[]>([]);
  const follow = (j: Rec) => { seeJob(j); stops.current.push(jobs!.watch(j, (now) => { if (now) seeJob(now as Rec); })); };
  useEffect(() => {
    void load();
    // the jobs left before this screen opened, still going
    void vault.queryRecords({ pathPrefix: "Jobs/Helpers/", includeFields: true, limit: 50, orderBy: "updated_at", sort: "asc" })
      .then((js) => (js as Rec[]).forEach((j) => (str(j.fields?.status) === "done" ? seeJob(j) : follow(j))));
    return () => stops.current.forEach((s) => s());
  }, []);

  // a job done: the record it was for is read again (its sound), or what it made (the summary)
  useEffect(() => {
    for (const j of Object.values(byTarget)) {
      if (str(j.fields?.status) !== "done" || asked.current.has(j.id + j.updatedAt)) continue;
      asked.current.add(j.id + j.updatedAt);
      if (str(j.fields?.kind) === "word-sound") {
        void vault.getRecord(str(j.fields?.target)).then(async (w) => {
          const sound = str((w as Rec | null)?.fields?.sound);
          if (!w || !sound) return;
          const blob = await vault.file!(w.id, sound);
          setSounds((m) => ({ ...m, [w.id]: { url: URL.createObjectURL(blob), size: blob.size } }));
        });
      } else if (str(j.fields?.result)) {
        void vault.getRecord(str(j.fields?.result)).then((s) => { if (s) setSummaries((m) => ({ ...m, [str(j.fields?.target)]: str((s as Rec).body) })); });
      }
    }
  }, [byTarget]);

  const leave = async (kind: string, r: Rec) => {
    // as JOBS.md says to: leave it, then watch it (a helper may be done before the watch opens: the kit says so)
    follow(await jobs!.leave({ kind, target: r.id, name: `${nameOf(r)} ${kind}` }) as Rec);
  };

  return (
    <Page title="Helpers">
      <h2>Words</h2>
      <ul aria-label="Words">
        {words.map((w) => (
          <li key={w.id} aria-label={nameOf(w)}>
            <strong>{nameOf(w)}</strong>{" "}
            {sounds[w.id]
              ? <audio controls src={sounds[w.id]!.url} aria-label={`${nameOf(w)}'s sound`} data-bytes={sounds[w.id]!.size} />
              : byTarget[w.id] && str(byTarget[w.id]!.fields?.status) !== "done"
                ? <span role="status">{said(byTarget[w.id])}</span>
                : <Button small onClick={() => void leave("word-sound", w)}>Make its sound</Button>}
          </li>
        ))}
      </ul>
      <h2>Books</h2>
      <ul aria-label="Books">
        {books.map((b) => (
          <li key={b.id} aria-label={nameOf(b)}>
            <strong>{nameOf(b)}</strong>{" "}
            {summaries[b.id]
              ? <p aria-label={`${nameOf(b)}'s summary`}>{summaries[b.id]}</p>
              : byTarget[b.id] && str(byTarget[b.id]!.fields?.status) !== "done"
                ? <span role="status">{said(byTarget[b.id])}</span>
                : <Button small onClick={() => void leave("summarize-book", b)}>Summarize</Button>}
          </li>
        ))}
      </ul>
    </Page>
  );
}
