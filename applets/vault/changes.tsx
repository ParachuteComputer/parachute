import { useEffect, useMemo, useRef, useState } from "react";
import { app, Button, Empty, Field, Fields, List, Loading, Note, onBack, Page, Problem, toast, useSaved, vaults, when } from "parachute";
import { Change, Held, NOT_RECORDED, ReadProblem, Rec, Side, Sides, Where, byLine, honestWho, isShared, label, mayChange, merged, numberedWho, onRecord, openRuns, planOf, putBackOf, quiet, runWords, runsOf, said, shown } from "./helpers";

export const opWord = (c: Pick<Change, "op">) => (c.op === "created" ? "Made" : c.op === "deleted" ? "Deleted" : c.op === "restored" ? "Put back" : "Changed");
/** A record's history as changes, newest first: each kept version is the record before a write, so its after is the
 *  version above it (or the record as it is now); the first is its making. */
export function historyRows(r: Rec, history: { ix: number; at: string; via: string | null; op?: string; kind?: string | null; who?: string; mine?: boolean; from?: string }[], shared = false): Change[] {
  // the app's own records (an applet's code, its settings) aren't put back here, as in Changes
  const own = /^(?:applets|parachute|\.parachute)\//i.test(r.path) || /\.(?:html?|tsx|jsx)$/i.test(r.path)
    || [...r.types, ...r.tags].some((t) => /^parachute/i.test(t) || /^(?:applet|component)(?:\/|$)/.test(t));
  const base = { id: r.id, path: r.path, title: r.title, by: null, gone: false, own, seen: r.updatedAt };
  const rows: Change[] = history.map((h, i) => ({ ...base, key: `${r.id}:${h.ix}`, op: h.op === "restore" ? "restored" as const : h.op === "delete" ? "deleted" as const : "changed" as const,
    at: h.at, via: h.via, kind: h.kind ?? null, mine: !!h.mine, ...honestWho(h.who ?? h.via ?? NOT_RECORDED, r, h.op === "create", shared), from: h.from, before: h.ix, after: h.op === "delete" || i === 0 ? null : history[i - 1].ix,
    ...(h.op === "restore" && history[i + 1]?.op === "delete" ? { recreated: true } : {}) }));
  if (r.createdAt) rows.push({ ...base, key: `${r.id}:new`, op: "created", at: r.createdAt, via: r.createdVia ?? null, kind: null, mine: !!r.madeMine, ...honestWho(r.madeBy ?? r.createdVia ?? NOT_RECORDED, r, true, shared), from: r.madeFrom,
    before: null, after: history.length ? history[history.length - 1].ix : null });
  // its maker and its versions numbered together, when two writers read alike
  return numberedWho(rows);
}

/** Lines that went and came between two texts (a longest common run of lines); long stretches the same are folded. */
export type Line = { t: "same" | "del" | "ins" | "gap"; s: string };
function diffLines(a: string, b: string): Line[] | null {
  const x = a.split("\n"), y = b.split("\n");
  // a book against a book isn't compared line by line here
  if (x.length * y.length > 2_000_000) return null;
  let lo = 0;
  while (lo < x.length && lo < y.length && x[lo] === y[lo]) lo++;
  let hx = x.length, hy = y.length;
  while (hx > lo && hy > lo && x[hx - 1] === y[hy - 1]) { hx--; hy--; }
  const xs = x.slice(lo, hx), ys = y.slice(lo, hy);
  const n = xs.length, m = ys.length;
  const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = xs[i] === ys[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const mid: Line[] = [];
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && xs[i] === ys[j]) { mid.push({ t: "same", s: xs[i] }); i++; j++; }
    else if (j < m && (i >= n || L[i][j + 1] >= L[i + 1][j])) { mid.push({ t: "ins", s: ys[j] }); j++; }
    else { mid.push({ t: "del", s: xs[i] }); i++; }
  }
  const all: Line[] = [...x.slice(0, lo).map((s) => ({ t: "same" as const, s })), ...mid, ...x.slice(hx).map((s) => ({ t: "same" as const, s }))];
  // keep two lines of what stayed around each change
  const near = (k: number) => all.slice(Math.max(0, k - 2), k + 3).some((l) => l.t !== "same");
  const out: Line[] = [];
  let folded = 0;
  all.forEach((l, k) => {
    if (l.t !== "same" || near(k)) { if (folded) out.push({ t: "gap", s: `${folded} ${folded === 1 ? "line" : "lines"} the same` }); folded = 0; out.push(l); }
    else folded++;
  });
  if (folded && out.length) out.push({ t: "gap", s: `${folded} ${folded === 1 ? "line" : "lines"} the same` });
  return out;
}
const linksIn = (body: string) => new Set([...body.matchAll(/\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]/g)].map((m) => m[1].trim()));
export const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** What a change did, in a few words: the fields it changed, its words, a move ("" when it changed none of those: its
 *  types or tags, which history doesn't keep, so the row says no more than who and when). */
export function summaryOf(c: Change, d: Sides | undefined): string {
  if (c.op === "created") return d?.after ? [Object.keys(d.after.fields).length ? `${Object.keys(d.after.fields).length} ${Object.keys(d.after.fields).length === 1 ? "field" : "fields"}` : "", d.after.body.trim() ? "words" : ""].filter(Boolean).join(", ") : "";
  if (c.op === "deleted" || !d?.before || !d.after) return "";
  const fields = [...new Set([...Object.keys(d.before.fields), ...Object.keys(d.after.fields)])].filter((k) => !same(d.before!.fields[k], d.after!.fields[k]));
  // two fields or fewer say their values; more, only their names
  const parts = fields.slice(0, 3).map((k) => (fields.length <= 2 && [d.before!.fields[k], d.after!.fields[k]].every((x) => x === undefined || x === null || typeof x !== "object") ? `${label(k)} ${shown(d.before!.fields[k]) || "–"} → ${shown(d.after!.fields[k]) || "–"}` : label(k)));
  if (fields.length > 3) parts.push(`${fields.length - 3} more ${fields.length - 3 === 1 ? "field" : "fields"}`);
  if (d.before.body !== d.after.body) parts.push("the words");
  if (d.before.path !== d.after.path) parts.push("moved");
  return parts.join(", ");
}

/** A change's two sides: its fields before and after, its words line by line, a move, links, types and tags. */
export function ChangeView({ v, c, all, canWrite, done, sides, puts, put }: { v: Held; c: Change; all: Change[]; canWrite: boolean; done: () => void; sides?: Sides; puts: string[]; put: (keys: string[]) => void }) {
  const [d, setD] = useState<Sides | null>(sides ?? null);
  const [failed, setFailed] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  // read again when the record changed since (a burst by one key moves "now" without a new version)
  useEffect(() => { if (sides) { setD(sides); return; } setD(null); setFailed(null); vaults.compare(v.key, c.id, c.before, c.after).then(setD, setFailed); }, [c.key, c.seen]);
  // later changes to the same record, which putting this one back undoes too
  const later = all.filter((x) => x.id === c.id && x.at > c.at && x.key !== c.key);
  const back = putBackOf(c, all, puts);
  const takes = c.op === "created" || !!c.recreated;
  // a record made here isn't taken away here (the module refuses it): it is the person's own (its Delete is on the note)
  const go = async () => {
    setBusy(true);
    try {
      await putBack(v, c);
      // the later changes it undid too are put back with it
      put([c.key, ...later.map((x) => x.key)]);
      toast(takes ? `${c.title} is deleted (it can be put back too).` : moved ? `${c.title} is back as it was; it stays at ${a!.path}.` : `${c.title} is back as it was.`);
      done();
    } catch (e) {
      if (/changed_again/.test(said(e))) { toast("It changed again since you looked. The changes are read again: look, then put it back.", { error: true }); done(); }
      else quiet(e, "Not put back");
    }
    setBusy(false);
  };
  // a deletion's after is nothing (the record as it is now, if it came back, is a later change's)
  const b = d?.before, a = c.op === "deleted" ? null : d?.after;
  const moved = !!(b && a && b.path !== a.path);
  const fields = b && a ? [...new Set([...Object.keys(b.fields), ...Object.keys(a.fields)])].filter((k) => !same(b.fields[k], a.fields[k]))
    : a ? Object.keys(a.fields) : b ? Object.keys(b.fields) : [];
  const lines = b && a && b.body !== a.body ? diffLines(b.body, a.body) : null;
  const linksGone = b && a ? [...linksIn(b.body)].filter((l) => !linksIn(a.body).has(l)) : [];
  const linksNew = b && a ? [...linksIn(a.body)].filter((l) => !linksIn(b.body).has(l)) : [];
  const names = (x?: Side | null) => (x?.types || x?.tags ? [...(x?.types ?? []), ...(x?.tags ?? []).map((t) => `#${t}`)] : null);
  const nb = names(b), na = names(a);
  return (
    <article aria-label={`${opWord(c)} ${c.title}`}>
      <p className="note-meta">{byLine(c, opWord(c), isShared(v))}{c.kind && !c.mine && c.kind !== "person" && !/\(an app\)/.test(c.who) ? ` (${c.kind === "agent" ? "an agent" : c.kind === "app" ? "an app" : "a service"})` : ""} · {when.full(c.at)}{c.via && c.via !== "api" && c.via !== "mcp" && !/^key:[0-9a-f]{8}-[0-9a-f]{4}-/i.test(c.via) && c.who !== c.via.replace(/^key:/, "") && !c.mine ? ` · its key: ${c.via.replace(/^key:/, "")}` : ""}</p>
      {failed ? <Problem error={failed} onRetry={() => vaults.compare(v.key, c.id, c.before, c.after).then((x: Sides) => { setD(x); setFailed(null); }, setFailed)}>This change couldn't be read</Problem>
        : !d ? <Loading />
        : <>
          {b && a && b.path !== a.path && <p className="lede">Moved from {b.path} to {a.path}.</p>}
          {c.op === "created" && <p className="lede">Made as {a?.path ?? c.path}.</p>}
          {c.op === "deleted" && <p className="lede">Deleted. It was {b?.path ?? c.path}.</p>}
          {fields.length > 0 && <div className="fdiff" role="table" aria-label="Fields">
            <span className="h" role="columnheader">Field</span><span className="h" role="columnheader">{b && a ? "Was" : c.op === "created" ? "" : "Was"}</span><span className="h" role="columnheader">{b && a ? "Now" : c.op === "created" ? "Set to" : ""}</span>
            {fields.slice(0, 40).map((k) => <span key={k} role="row" style={{ display: "contents" }}>
              <span role="cell">{label(k)}</span>
              <span role="cell" className="was">{b ? shown(b.fields[k]) || "–" : ""}</span>
              <span role="cell" className="now">{a && b ? shown(a.fields[k]) || "–" : a ? shown(a.fields[k]) || "–" : ""}</span>
            </span>)}
          </div>}
          {lines && <div className="ldiff" aria-label="Words">{lines.map((l, i) => <p key={i} className={l.t}>{l.t === "gap" ? `… ${l.s} …` : <><span className="sign" aria-label={l.t === "ins" ? "added" : l.t === "del" ? "removed" : undefined}>{l.t === "ins" ? "+" : l.t === "del" ? "−" : ""}</span>{l.s || " "}</>}</p>)}</div>}
          {b && a && b.body !== a.body && !lines && <p className="lede">Its words changed (too long to compare here).</p>}
          {(c.op === "created" || c.op === "deleted") && (a ?? b)?.body.trim() && <Note body={(a ?? b)!.body} path={(a ?? b)!.path} />}
          {(linksNew.length > 0 || linksGone.length > 0) && <p className="lede">{[linksNew.length ? `Links added: ${linksNew.join(", ")}` : "", linksGone.length ? `Links gone: ${linksGone.join(", ")}` : ""].filter(Boolean).join(". ")}.</p>}
          {nb && na && !same(nb, na) && <p className="lede">Types and tags: {nb.join(", ") || "none"} → {na.join(", ") || "none"}.</p>}
          {b && a && !fields.length && b.body === a.body && b.path === a.path && <p className="lede">No difference in its words, fields or place: its types or tags may have changed (this Parachute doesn't keep those in history).</p>}
        </>}
      {canWrite && !c.own && !back && (c.before !== null || (c.op === "created" && !c.mine)) && <>
        {later.length > 0 && sure && <p className="warn">It changed again after this ({later.map((x) => `${x.who}, ${when.short(x.at)}`).join("; ")}). Putting it back undoes that too.</p>}
        {c.op === "deleted" && !nb && <p className="lede">It comes back with its words and fields. Its types and tags weren't kept in history, so add them again if it had any.{c.made && c.made >= c.at.slice(0, 10) ? ` It was made ${when.full(c.made)}.` : ""}</p>}
        {moved && <p className="lede">Its words and fields go back; its place doesn't: it stays at {a!.path}.</p>}
        {(() => {
          // named for its record: two of these side by side (a list of deletions) are never the same button
          const w = onRecord(takes ? "Delete" : "Put back", c.title, later.length > 0 && sure);
          return <Button small kind="primary" busy={busy} aria-label={w.name} onClick={() => (later.length > 0 && !sure ? setSure(true) : void go())}>{w.text}</Button>;
        })()}
      </>}
      {back && <p className="lede">Put back since{back.who ? ` (${back.who}, ${when.short(back.at!)})` : ""}.</p>}
      {c.own && <p className="lede">The app's own record (an applet's code, a setting): it isn't put back here.</p>}
    </article>
  );
}

/** Where a change's two sides are kept: a side that is the record "now" is read again once the record changes. */
const sideKey = (c: Change) => `${c.key}|${c.after === null ? c.seen ?? "" : ""}`;

/** Put one change back: the record as it was before it (a made one, or one a put back re-made, is deleted; a deleted
 *  one comes back). Judged on the record as the hub has it now, against what the list saw (`seen`): a write since then
 *  stops it (`changed_again`), and the person looks again. Only a stale copy of the read (a conflict on a record that
 *  didn't change since the list) is read once more. */
async function putBack(v: Held, c: Change) {
  const fresh = async (): Promise<Rec | null> => vaults.get(v.key, c.id).catch((e: unknown) => { if (/not_found/.test(said(e))) return null; throw e; });
  for (let tries = 0; ; tries++) {
    const now = await fresh();
    // a live record changed since the list was read, or one the list saw deleted that is back now: the person looks again
    if (now && (c.seen === null ? c.gone : c.seen && now.updatedAt && now.updatedAt > c.seen)) throw new Error("changed_again: it changed again since you looked");
    // and one the list saw live that is deleted now: putting it back would undo that delete without a word
    if (!now && !c.gone) throw new Error("changed_again: it was deleted since you looked");
    try {
      if (c.op === "created" || c.recreated) { if (!now) return; await vaults.remove(v.key, c.id, now.updatedAt); return; }
      if (c.before === null) return;
      await vaults.restore(v.key, c.id, c.before, now ? now.updatedAt ?? undefined : undefined);
      return;
    } catch (e) { if (tries > 0 || !/^conflict|failed: conflict|\bconflict:/.test(said(e)) || /path_taken/.test(said(e))) throw e; }
  }
}

/** How many pages past the one the person asked for are read by themselves to finish a run that crosses a page's end
 *  (20 records a page: a run of up to about a hundred records shows whole). */
const RUN_PAGES = 4;
/** A frame's reads are counted over ten seconds, and a read of changes takes 34 of its 60: one such read per window. */
const READS_WINDOW = 10_250;
type ChangesRead = { changes: Change[]; deletes: "shown" | "hidden"; more: boolean; until?: string | null };

export function ChangesScreen({ v, open }: { v: Held; open: (id: string) => void }) {
  const [days, setDays] = useState(7);
  const [page, setPage] = useState<ChangesRead | null>(null);
  // where Older changes reads from next, as of now (a read takes it when its turn comes), and what the pages read are of
  // (the vault and the days: changed, an older page on its way isn't theirs)
  const offsetRef = useRef(0);
  // each move counted: an older page read from before one (even back to the same place) isn't merged
  const moves = useRef(0);
  const moveOffset = (n: number) => { offsetRef.current = n; moves.current++; };
  const scope = useRef(0);
  const [failed, setFailed] = useState<unknown>(null);
  const [sides, setSides] = useState<Record<string, Sides>>({});
  const [opened, setOpened] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [sure, setSure] = useState<string | null>(null);
  // the changes this device put back (a record's history can't always say which version a put back went to)
  const [puts, setPuts] = useSaved<string[]>(`puts:${v.key}`, []);
  const put = (keys: string[]) => setPuts((p: string[]) => [...keys, ...p.filter((k) => !keys.includes(k))].slice(0, 500));
  const seq = useRef(0);
  const shownRef = useRef(false);
  // when changes were last read (the next read waits for the frame's reads to allow it), and the run being read to its end
  const lastRead = useRef(0);
  const chase = useRef<{ run: string | null; pages: number; tries: number; done: boolean }>({ run: null, pages: 0, tries: 0, done: false });
  const [reading, setReading] = useState(false);
  /** The person asked for a page (Changes opened, Older changes): a run crossing its end is read to its end anew. */
  const askedFresh = () => { chase.current = { run: null, pages: 0, tries: 0, done: false }; };
  /** A read of changes, in turn: each waits until the frame's reads allow it (a read again while an AI writes, the run
   *  read on, the person's Older changes), so none is refused for another's sake. */
  const turn = useRef<Promise<void>>(Promise.resolve());
  const changesRead = (d: number, at?: () => number): Promise<ChangesRead> => {
    const mine = turn.current.then(async () => {
      const wait = lastRead.current + READS_WINDOW - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      lastRead.current = Date.now();
    });
    turn.current = mine;
    // a read still waiting when the screen is gone (a record opened from it) isn't made
    return mine.then(() => (alive.current ? vaults.changes(v.key, since(d), at?.()) : Promise.reject(new Error("gone"))));
  };
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  // the older page on its way (one at a time: a tap while it is, waits on it, and hears if it fails); `nudge` reads the
  // run on again once it has landed
  const olderOut = useRef<{ person: boolean } | null>(null);
  const [nudge, setNudge] = useState(0);
  const putting = useRef(false);
  const pageRef = useRef(page);
  pageRef.current = page;
  // one read at a time: a read asked for while one runs is made once, after it
  const flight = useRef<{ running: boolean; again: number | null }>({ running: false, again: null });
  const since = (d: number) => new Date(Date.now() - d * 864e5).toISOString().replace(/\.\d+Z$/, ".000Z");
  const load = async (d = days): Promise<void> => {
    // not while a run is put back (each put back is a write, so the watch and the page's own refresh ask again): its
    // reads go first, and it reads the list once, after
    if (putting.current) return;
    if (flight.current.running) { flight.current.again = d; return; }
    flight.current.running = true;
    const n = ++seq.current;
    try {
      const x = await changesRead(d);
      if (n === seq.current) {
        // more written since than a page holds: what was read before no longer meets the first page, so Older changes
        // reads on from the top again
        if (pageRef.current && d === days && merged(pageRef.current, x).gap) moveOffset(0);
        // older pages already read stay; what is "now" in a change read before is read again
        setPage((p) => (p && d === days ? { ...x, more: merged(p, x).more, until: merged(p, x).until, changes: [...x.changes, ...p.changes.filter((c) => !x.changes.some((y) => y.key === c.key) && !x.changes.some((y) => y.id === c.id))].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)) } : x));
        // a change's two sides stay read while the record is as the list saw it (a side that is "now" changes with it)
        setSides((s) => Object.fromEntries(Object.entries(s).filter(([k]) => x.changes.some((c) => sideKey(c) === k))));
        setFailed(null); shownRef.current = true;
      }
    } catch (e) {
      if (!alive.current) return;
      // a read again that fails keeps what shows, and says so
      if (n === seq.current) { if (shownRef.current) toast(`Couldn't read the changes again: ${said(e)}`, { error: true }); else setFailed(e); }
      // a run being read on waits for this read's page: without it, it stops where it is, and says so
      if (chase.current.run && !chase.current.done) { chase.current.done = true; setReading(false); }
    } finally {
      flight.current.running = false;
      const again = flight.current.again;
      flight.current.again = null;
      if (again !== null) void load(again);
    }
  };
  // another vault: nothing of the last one's pages stays
  // (a read of the last one still on its way is dropped: seq)
  useEffect(() => { scope.current++; seq.current++; askedFresh(); moveOffset(0); setPage(null); void load(); }, [v.key]);
  // an AI writing as you look: read again, once every eight seconds at most (a read costs up to 34 of the frame's 60
  // reads in ten seconds, charged before it starts)
  useEffect(() => {
    let soon: ReturnType<typeof setTimeout> | null = null;
    const stop = vaults.watch(v.key, null, () => { soon ??= setTimeout(() => { soon = null; void load(); }, 8000); });
    return () => { stop(); if (soon) clearTimeout(soon); };
  }, [v.key, days]);
  // what each change did, read a few at a time behind the list (each is two reads of the frame's budget)
  useEffect(() => {
    // (beside a run read on to its end: a read of changes, 34, and these ten, 20, fit a frame's 60 in ten seconds)
    if (!page) return;
    let on = true;
    // (five while a run is read on: its next read of changes keeps its room)
    const want = page.changes.filter((c) => !sides[sideKey(c)] && !c.own && c.op !== "deleted").slice(0, reading ? 5 : 10);
    // (read again once the run is whole: ten again)
    (async () => {
      for (const c of want) {
        if (!on) return;
        try { const d: Sides = await vaults.compare(v.key, c.id, c.before, c.after); if (on) setSides((s) => ({ ...s, [sideKey(c)]: d })); } catch { return; }
        await new Promise((r) => setTimeout(r, 500));
      }
    })();
    return () => { on = false; };
  }, [page, reading]);
  /** Older changes: the person's (`byItself` false), or read by itself to finish a run that crosses the page's end. */
  const olderChanges = (byItself = false) => {
    if (!page) return;
    if (!byItself) askedFresh();
    if (page.more) {
      if (olderOut.current) { if (!byItself) olderOut.current.person = true; return; }
      const out = { person: !byItself }, sc = scope.current;
      olderOut.current = out;
      // (counted on the chase it was read for: a tap meanwhile starts a fresh one)
      const mineCh = chase.current;
      if (byItself) mineCh.tries++;
      let at = 0, moved = 0;
      changesRead(days, () => { moved = moves.current; return (at = offsetRef.current + 20); }).then((x: ChangesRead) => {
        // the vault or the days changed, or the first page read again moved where Older changes reads from: not this one's
        if (sc !== scope.current || !alive.current || moves.current !== moved) return;
        moveOffset(at);
        if (byItself) mineCh.pages++;
        setPage((p) => p && { ...p, more: x.more, until: x.until ?? null, changes: [...p.changes, ...x.changes.filter((c) => !p.changes.some((y) => y.key === c.key))].sort((a, b) => (a.at < b.at ? 1 : -1)) });
      }, (e: unknown) => {
        if (!alive.current) return;
        // refused (the frame's reads spent, the hub away): a run read on stays as far as it was read, and says so
        const ch = chase.current;
        if (byItself || (ch.run && !ch.done)) { ch.done = true; setReading(false); }
        if (out.person) toast(`Older changes couldn't be read: ${said(e)}`, { error: true });
      }).finally(() => { if (olderOut.current === out) olderOut.current = null; if (alive.current) setNudge((k) => k + 1); });
    } else { const d = days < 30 ? 30 : 180; scope.current++; setDays(d); moveOffset(0); void load(d); }
  };

  const canWrite = mayChange(v);
  // two writers shown alike, numbered over all that shows (pages merged by Older changes too)
  // a write the hub stamped nothing on says what is known of it, run together apart from any writer's (T-641)
  const all = useMemo(() => numberedWho((page?.changes ?? []).map((c) => (c.who === NOT_RECORDED ? { ...c, ...honestWho(c.who, null, false, isShared(v)), from: `unstamped|${c.from ?? ""}` } : c))), [page, v.key, isShared(v)]);
  // each writer's changes in a row, by which writer it was (helpers.tsx `runsOf`)
  const runs = runsOf(all, when.day);
  // the runs that may go on in changes not read yet: their Put back counts only what is read, and says so
  const openSet = openRuns(runs, !!page?.more, page?.until ?? null, when.day);
  // a run the person sees crossing the page's end is read to its end by itself, a page per window of the frame's reads,
  // RUN_PAGES at most; its Put back says "Put back these N" until it is whole, never "Put all N back"
  useEffect(() => {
    const ch = chase.current;
    if (!page || !page.more || !canWrite || ch.done) { setReading(false); return; }
    const target = ch.run ? runs.find((r) => r.changes.some((x) => x.key === ch.run)) : runs.find((r) => openSet.has(r) && planOf(r.changes, all, puts).plan.length > 0);
    if (!target || !openSet.has(target) || ch.pages >= RUN_PAGES || ch.tries >= 2 * RUN_PAGES) { ch.done = true; setReading(false); return; }
    ch.run = target.changes[0].key;
    setReading(true);
    // in turn with the frame's other reads of changes (`changesRead`)
    olderChanges(true);
  }, [page, nudge]); // eslint-disable-line react-hooks/exhaustive-deps
  /** A run put back: each record to how it was before the run's first change to it. */
  const putRun = async (run: (typeof runs)[number]) => {
    const { plan } = planOf(run.changes, all, puts);
    const outside = plan.flatMap((c) => all.filter((x) => x.id === c.id && x.at > c.at && !run.changes.includes(x)));
    if (outside.length && sure !== run.key) { setSure(run.key); return; }
    setBusy(run.key); setSure(null);
    let ok = 0;
    const missed: string[] = [];
    const done: string[] = [];
    putting.current = true;
    try {
      for (const c of plan) {
        try { await putBack(v, c); ok++; done.push(...run.changes.filter((x) => x.id === c.id).map((x) => x.key)); }
        catch (e) { missed.push(`${c.title}: ${/changed_again/.test(said(e)) ? "it changed again since you looked" : said(e).replace(/^\w+: /, "")}`); }
      }
    } finally { putting.current = false; }
    put(done);
    setBusy(null);
    toast(missed.length ? `Put back ${ok} of ${plan.length}. Not put back: ${missed.join("; ")}` : ok === 1 ? `${plan[0].title} is back as it was.` : `${ok} records are back as they were.`, { error: missed.length > 0 });
    await load();
  };
  const openC = all.find((c) => c.key === opened) ?? null;
  // a change open beside the list is a step of its own: Back (the app's ‹, the phone's) closes it, back to Changes
  useEffect(() => (openC ? onBack(() => setOpened(null), "Changes") : undefined), [!!openC]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Page title="Changes" kicker={`${v.name} · ${days === 7 ? "the last 7 days" : `the last ${days} days`}`} wide className="vlt" onRefresh={() => load()}>
      {page?.deletes === "hidden" && <p className="lede">Deleted records aren't listed: this vault's Parachute shows them only to whoever runs it.</p>}
      <div className={`cols${openC ? " peek" : ""}`}>
        <section>
          {failed ? <ReadProblem error={failed} v={v} onRetry={() => load()}>{`What changed in ${v.name} couldn't be read`}</ReadProblem>
            : !page ? <Loading />
            : !all.length ? <Empty>Nothing changed in {v.name} in the last {days} days.</Empty>
            : runs.map((run, i) => {
                const { plan: left, notes } = planOf(run.changes, all, puts);
                const outside = sure === run.key;
                // a run that may go on in older changes puts back these, not all
                const going = openSet.has(run);
                const readingIt = going && reading && !!chase.current.run && run.changes.some((x) => x.key === chase.current.run);
                const words = runWords(left.length, left[0]?.title ?? "", going, outside);
                // why the button's number is less than the run's changes (not while it asks "Put back anyway")
                const covers = canWrite && left.length > 0 && notes.length > 0 && !outside
                  ? `${left.length} ${left.length === 1 ? "record" : "records"} to put back. Not counted: ${notes.join(", ")}.` : "";
                return <div key={run.key}>
                  {(i === 0 || runs[i - 1].day !== run.day) && <p className="sect">{run.day}</p>}
                  <div className="run">
                    <span className="who">{run.who}</span>
                    <span className="when">{run.changes.length} {run.changes.length === 1 ? "change" : "changes"} · {when.time(run.changes[run.changes.length - 1].at)}{when.time(run.changes[0].at) !== when.time(run.changes[run.changes.length - 1].at) ? `–${when.time(run.changes[0].at)}` : ""}</span>
                    {canWrite && left.length > 0 && <Button small busy={busy === run.key} aria-label={`${words.name}, by ${run.who}`} onClick={() => void putRun(run)}>{words.text}</Button>}
                    {canWrite && !left.length && run.changes.some((c) => putBackOf(c, all, puts)) && <span className="done">put back</span>}
                  </div>
                  {(covers || run.changes[0].unnamed) && <p className="lede">
                    {covers}{covers && run.changes[0].unnamed ? " " : ""}
                    {run.changes[0].unnamed ? "Your Parachute doesn't say which app this was. Name an app's key when you make it, and its changes show here under that name." : ""}</p>}
                  {canWrite && left.length > 0 && going && (readingIt ? <Loading>Reading on to the end of this run…</Loading> : <p className="lede">More of this run may be in older changes.</p>)}
                  {outside && <p className="warn">Some of these records changed again after. Putting them back undoes that too.</p>}
                  <div className="chg"><List label={`${run.who}, ${run.day}`} hideLabel rows={run.changes.map((c) => {
                    const b = putBackOf(c, all, puts);
                    return { key: c.key, title: c.title, current: c.key === opened, label: `${opWord(c)} ${c.title}: see what changed`,
                      meta: [opWord(c).toLowerCase(), summaryOf(c, sides[sideKey(c)]), b ? "put back since" : "", c.own ? "the app's own" : ""].filter(Boolean).join(" · "),
                      aside: when.time(c.at), onPress: () => setOpened(c.key === opened ? null : c.key) };
                  })} /></div>
                </div>;
              })}
          {page && (page.more || days < 180) && <Button small kind="quiet" onClick={() => olderChanges()}>Older changes</Button>}
        </section>
        {openC && <aside className="side">
          <h2 className="pa-title">{openC.title}</h2>
          <ChangeView key={openC.key} v={v} c={openC} all={all} canWrite={canWrite} sides={sides[sideKey(openC)]} puts={puts} put={put} done={() => { setOpened(null); void load(); }} />
          {!openC.gone && <Button small kind="quiet" onClick={() => open(openC.id)}>Open the record</Button>}
        </aside>}
      </div>
    </Page>
  );
}
