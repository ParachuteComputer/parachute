// Pieces (T-562, docs/design/PIECES.md): one page per idea. The reader writes; when it feels complete they send it to a
// room with one tap, as themselves (kind 9, one fixed shape, through the card's relay service); Uni answers by adding
// artifacts to the same page (beside the paragraph each is on), and the reader answers Uni's questions there. Slice 1:
// work pieces, one round at a time. Plans, hand-off, writing and lessons are later phases.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Button, Card, Drawer, Empty, Field, link, List, Loading, onBack, onOpen, Page, Problem, ready, Record, services, toast, useSaved,
  useTranscripts, vault, voiceNote, when, Write, type SignedEvent,
} from "parachute";

// ── pure helpers (tested in src/applet/piecesApplet.test.ts) ──

type Rec = { id: string; path: string; createdAt?: string | null; updatedAt: string | null; tags?: string[]; types?: string[]; fields?: Record<string, unknown>; body?: string; body_rev?: string };
type Receipt = { round: number; room: string; name: string; at: string; event: string };
type Chapter = { n: number; sent: Receipt | null; answeredAt: string | null; artifacts: Rec[]; folded: boolean; state: "writing" | "with-uni" | "answered" };
type Option = { v: string; label: string; small: string; suggested: boolean };

/** Where work pieces live (writing pieces stay in Writing/Pieces/, which unforced.org publishes from). */
const FOLDER = "Pieces/";
/** Who wrote an artifact: Uni, or the person through this applet (one writer each). */
const UNI = "uni", PERSON = "person";
const IN_KINDS = ["room", "area", "project"] as const;

const nameOf = (path: string): string => (path.startsWith(FOLDER) ? path.slice(FOLDER.length) : path).split("/")[0];
/** A name a path can hold: one line, no folder in it, not hidden, 120 characters at most. */
const cleanName = (text: string): string => text.replace(/[/|]/g, "-").replace(/\s+/g, " ").trim().replace(/^\.+/, "").trim().slice(0, 120);
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && /^\d+$/.test(v) ? Number(v) : 0);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
/** A piece is the record one level under Pieces/; anything deeper is an artifact on it (the app may give either both
 *  types it opens there: docs/design/pieces/CORE-ASKS.md), so the place decides, not the tag. */
const isPiece = (r: Rec): boolean => r.path.startsWith(FOLDER) && !r.path.slice(FOLDER.length).includes("/") && r.path.length > FOLDER.length;
const isArtifact = (r: Rec): boolean => r.path.startsWith(FOLDER) && r.path.slice(FOLDER.length).split("/").length === 2;
const artifactPath = (piece: string, round: number, kind: string, n: number): string => `${FOLDER}${piece}/${round}-${kind}-${n}`;
const nextArtifactPath = (piece: string, round: number, kind: string, taken: readonly string[]): string => {
  const pre = `${FOLDER}${piece}/${round}-${kind}-`;
  const most = taken.reduce((m, p) => (p.startsWith(pre) && /^\d+$/.test(p.slice(pre.length)) ? Math.max(m, Number(p.slice(pre.length))) : m), 0);
  return artifactPath(piece, round, kind, most + 1);
};
/** A new work piece: never a `stage`, so the site that publishes ready and published writing never sees it. */
const newPieceFields = (): Record<string, unknown> => ({ kind: "work", round: 0 });

/** The reader's paragraphs: blocks between blank lines, numbered p1, p2, … in order (what an artifact's `on` names). */
const paragraphs = (body: string): string[] => body.split(/\n[ \t]*\n/).map((p) => p.trim()).filter(Boolean);
/** Where each artifact sits: beside the paragraph it is `on` (p1…), else on the piece (an `on` that doesn't resolve is
 *  shown, never dropped). */
const placeArtifacts = (count: number, artifacts: readonly Rec[]): { beside: Map<number, Rec[]>; onPiece: Rec[] } => {
  const beside = new Map<number, Rec[]>(), onPiece: Rec[] = [];
  for (const a of artifacts) {
    const m = /^p(\d+)$/.exec(str(a.fields?.on).trim());
    const n = m ? Number(m[1]) : 0;
    if (n >= 1 && n <= count) beside.set(n, [...(beside.get(n) ?? []), a]);
    else onPiece.push(a);
  }
  return { beside, onPiece };
};

/** A question's body, as a plan's decision lines: `? the question`, `* v: label | cost` (the suggested one), `- v: label | cost`. */
const parseQuestion = (body: string): { text: string; options: Option[] } => {
  const options: Option[] = [], words: string[] = [];
  let text = "";
  for (const raw of body.split("\n")) {
    const line = raw.trim();
    const m = /^([*-])\s+([^:|]+?)\s*:\s*([^|]+?)\s*(?:\|\s*(.*))?$/.exec(line);
    if (m) options.push({ v: m[2].trim(), label: m[3].trim(), small: (m[4] ?? "").trim(), suggested: m[1] === "*" });
    else if (line.startsWith("?")) text = line.slice(1).trim();
    else if (line) words.push(line);
  }
  return { text: text || words.join(" "), options };
};

/** The rounds sent, from the piece's `sent` field: one JSON line per round (a field holds plain values only). */
const receiptsOf = (fields: Record<string, unknown> | undefined): Receipt[] => {
  const list = Array.isArray(fields?.sent) ? (fields!.sent as unknown[]) : [];
  const out: Receipt[] = [];
  for (const line of list) {
    try {
      const r = JSON.parse(String(line));
      if (r && typeof r === "object" && num(r.round) > 0) out.push({ round: num(r.round), room: str(r.room), name: str(r.name), at: str(r.at), event: str(r.event) });
    } catch { /* a line it can't read is left out */ }
  }
  return out.sort((a, b) => a.round - b.round);
};
const addReceipt = (fields: Record<string, unknown> | undefined, r: Receipt): string[] =>
  [...(Array.isArray(fields?.sent) ? (fields!.sent as unknown[]).map(String) : []), JSON.stringify(r)];

/** The one message shape it sends (DESIGN.md Appendix C): the ◆ line, then the link that opens the piece. */
const message = ({ title, round, link: to }: { title: string; round: number; link: string }): string => `◆ New on «${title}» · round ${round}\n${to}`;
/** Its tags: the room, Uni (a `p` tag wakes the room), the piece (record id and path) and the round. */
const messageTags = ({ room, uni, piece, round }: { room: string; uni: string; piece: { id: string; path: string }; round: number }): string[][] =>
  [["h", room], ["p", uni], ["piece", piece.id, piece.path], ["round", String(round)]];

const byWhen = (a: Rec, b: Rec) => String(a.createdAt ?? a.updatedAt ?? "").localeCompare(String(b.createdAt ?? b.updatedAt ?? "")) || a.path.localeCompare(b.path);
const isUnis = (a: Rec) => str(a.fields?.by) === UNI;
/** The rounds as chapters: each sent round (with Uni, or answered once Uni's first artifact for it lands), then the next
 *  one being written. A round folds to one line once a later round is sent. */
const chapters = (piece: Rec, artifacts: readonly Rec[]): Chapter[] => {
  const sentRounds = num(piece.fields?.round);
  const receipts = receiptsOf(piece.fields);
  const out: Chapter[] = [];
  for (let n = 1; n <= sentRounds; n++) {
    const arts = artifacts.filter((a) => num(a.fields?.round) === n).sort(byWhen);
    const first = arts.find(isUnis);
    out.push({ n, sent: receipts.find((r) => r.round === n) ?? null, answeredAt: first ? String(first.createdAt ?? first.updatedAt ?? "") : null, artifacts: arts,
      folded: n < sentRounds && !openQuestions(arts).length, state: first ? "answered" : "with-uni" });
  }
  out.push({ n: sentRounds + 1, sent: null, answeredAt: null, artifacts: [], folded: false, state: "writing" });
  return out;
};

const kindOf = (a: Rec) => str(a.fields?.kind);
const responseFor = (question: Rec, artifacts: readonly Rec[]): Rec | null =>
  artifacts.filter((a) => kindOf(a) === "response" && str(a.fields?.by) === PERSON && str(a.fields?.to) === question.id).sort(byWhen).at(-1) ?? null;
const openQuestions = (artifacts: readonly Rec[]): Rec[] => artifacts.filter((a) => kindOf(a) === "question" && isUnis(a) && !responseFor(a, artifacts));
/** What a piece wants of the reader: its open questions, else a round Uni answered since they last looked. */
const wantsYou = (piece: Rec, artifacts: readonly Rec[], seen: string | null): { count: number; why: string } | null => {
  const open = openQuestions(artifacts).length;
  if (open) return { count: open, why: `${open} ${open === 1 ? "question" : "questions"} to answer` };
  const fresh = artifacts.filter((a) => isUnis(a) && (!seen || String(a.createdAt ?? a.updatedAt ?? "") > seen));
  if (!fresh.length) return null;
  return { count: 1, why: `Uni answered round ${Math.max(...fresh.map((a) => num(a.fields?.round)))}` };
};

/** Where a piece sits: `room:<id>`, `area:<name>` or `project:<name>`; empty is loose. */
const parseIn = (v: unknown): { kind: "room" | "area" | "project"; id: string } | null => {
  const m = /^([a-z]+):(.+)$/.exec(str(v).trim());
  return m && (IN_KINDS as readonly string[]).includes(m[1]) ? { kind: m[1] as "room" | "area" | "project", id: m[2] } : null;
};
const inLabel = (fields: Record<string, unknown> | undefined): string => {
  const at = parseIn(fields?.in);
  if (!at) return "Loose";
  return at.kind === "room" ? `#${str(fields?.in_name) || at.id.slice(0, 8)}` : at.id;
};
/** Uni's key, as the card allowed it: the relay service's notify list, else its approvals. */
const uniKeyOf = (svcs: readonly Record<string, unknown>[]): string => {
  const s = svcs.find((x) => x?.id === "rooms") as { notify?: { from?: unknown[] }; approvals?: { from?: unknown[] } } | undefined;
  return str(s?.notify?.from?.[0]) || str(s?.approvals?.from?.[0]);
};
/** A response: the person's own record, answering one of Uni's questions on the round it came in. */
const responseFields = ({ piece, question, choice }: { piece: Rec; question: Rec; choice?: string }): Record<string, unknown> => {
  const on = str(question.fields?.on);
  return { piece: piece.id, round: num(question.fields?.round), by: PERSON, kind: "response", ...(on ? { on } : {}), to: question.id, ...(choice ? { choice } : {}) };
};

/** A dictation's words, written by the hub in place of `marker` (in `base`, the body as last saved), put into the
 *  reader's own text where the marker still is. Null when that isn't what changed. */
const withTranscript = (mine: string, base: string, now: string, marker: string): string | null => {
  const i = marker ? base.indexOf(marker) : -1;
  if (i < 0 || !mine.includes(marker) || now.includes(marker)) return null;
  const pre = base.slice(0, i), post = base.slice(i + marker.length);
  if (now.length < pre.length + post.length || !now.startsWith(pre) || !now.endsWith(post)) return null;
  return mine.replace(marker, now.slice(pre.length, now.length - post.length));
};

// ── end pure helpers ──

type Room = { id: string; name: string };
type Ev = { id: string; pubkey: string; created_at: number; kind: number; tags: string[][]; content: string };
const tagOf = (e: Ev, n: string) => e.tags.find((t) => t[0] === n)?.[1];
const chunk = <T,>(xs: readonly T[], n: number): T[][] => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
const relay = () => services.relay("rooms");

/** The reader's rooms on the relay, as Rooms reads them: the member lists that name them (39002), then each room's
 *  description (39000); archived rooms and direct messages left out. */
async function readRooms(): Promise<Room[]> {
  const me = (await services.me()).pubkey;
  const members = (await relay().query([{ kinds: [39002], "#p": [me], limit: 500 }])) as Ev[];
  const ids = [...new Set(members.map((e) => tagOf(e, "d")).filter(Boolean))] as string[];
  const metas = (await Promise.all(chunk(ids, 100).map((c) => relay().query([{ kinds: [39000], "#d": c }])))).flat() as Ev[];
  const latest = new Map<string, Ev>();
  for (const m of metas) { const d = tagOf(m, "d"); if (d && (!latest.has(d) || latest.get(d)!.created_at < m.created_at)) latest.set(d, m); }
  return [...latest.values()]
    .filter((m) => tagOf(m, "archived") !== "true" && !m.tags.some((t) => (t[0] === "t" && t[1] === "dm") || t[0] === "hidden"))
    .map((m) => ({ id: tagOf(m, "d")!, name: tagOf(m, "name") || "A room with no name" }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Every record under Pieces/ (pieces and their artifacts), with fields, a page at a time. */
async function readAll(): Promise<Rec[]> {
  const out = new Map<string, Rec>();
  // the vault reads at most 5,000 in: past that the list says so
  for (let offset = 0; offset <= 5000; offset += 50) {
    const page = (await vault.queryRecords({ pathPrefix: FOLDER, includeFields: true, limit: 50, offset })) as Rec[];
    for (const r of page) out.set(r.id, r);
    if (page.length < 50) return [...out.values()];
  }
  toast("Only the 5,000 newest records in Pieces/ are shown.");
  return [...out.values()];
}

/** The app gives a record it adds under Pieces/ every type opened there; keep only the one it is (docs/design/pieces/CORE-ASKS.md). */
async function onlyType(made: Rec, keep: "piece" | "artifact"): Promise<Rec> {
  const other = keep === "piece" ? "artifact" : "piece";
  if (![...(made.tags ?? []), ...(made.types ?? [])].includes(other)) return made;
  const change = (made.types ?? []).includes(other) ? { types: { remove: [other] } } : { tags: { remove: [other] } };
  return (await vault.updateRecord(made.id, { if_updated_at: made.updatedAt ?? "", ...change }).catch(() => made)) as Rec;
}

const STATE_GLYPH: Record<Chapter["state"], string> = { writing: "◌", "with-uni": "→", answered: "✓" };

export default function Pieces() {
  const [all, setAll] = useState<Rec[] | null>(null);
  const [problem, setProblem] = useState<unknown>(null);
  const [openId, setOpenId] = useSaved<string>("open", "");
  const [seen, setSeen] = useSaved<Record<string, string>>("seen", {});
  const [uni, setUni] = useState("");
  const [starting, setStarting] = useState(false);
  const bodies = useRef(new Map<string, string>());
  const [, bump] = useState(0);

  const merge = useCallback((recs: Rec[]) => setAll((prev) => {
    const m = new Map((prev ?? []).map((r) => [r.id, r]));
    for (const r of recs) m.set(r.id, { ...m.get(r.id), ...r, body: r.body ?? m.get(r.id)?.body });
    return [...m.values()];
  }), []);
  const load = useCallback(async () => {
    try { setAll(await readAll()); setProblem(null); } catch (e) { setProblem(e); }
  }, []);

  useEffect(() => {
    let stop: (() => void) | undefined;
    let on = true;
    (async () => {
      const ctx = await ready();
      if (!on) return;
      setUni(uniKeyOf((ctx.services ?? []) as Record<string, unknown>[]));
      await load();
      // what lands while it is open (Uni's artifacts, the transcript of a dictation) comes as it lands: the vault's live
      // query, no polling. An app before 11-29 has none: pull down to read again there.
      if (on && typeof vault.watch === "function") {
        stop = vault.watch(FOLDER, (e) => {
          if ("remove" in e) setAll((prev) => (prev ?? []).filter((r) => r.id !== e.remove));
          else merge([e.upsert as Rec]);
        }, () => toast("Not following new answers here: pull down to read again.", { error: true }));
      }
    })();
    const off = onOpen((o) => {
      // a piece (or one of its artifacts) opened from a link or the vault: its piece opens here
      const path = o.note.path ?? "";
      if (path.startsWith(FOLDER)) setOpenId(o.note.id + "|" + `${FOLDER}${nameOf(path)}`);
    });
    return () => { on = false; stop?.(); off(); };
  }, [load, merge, setOpenId]);

  const pieces = useMemo(() => (all ?? []).filter(isPiece), [all]);
  const artifactsOf = useCallback((p: Rec) => (all ?? []).filter((a) => isArtifact(a) && a.path.startsWith(`${p.path}/`)), [all]);
  // an id, or an id and the piece's path when it was opened from one of its artifacts
  const cut = openId.indexOf("|");
  const [wantId, wantPath] = cut < 0 ? [openId, ""] : [openId.slice(0, cut), openId.slice(cut + 1)];
  const open = pieces.find((p) => p.id === wantId || (wantPath && p.path === wantPath)) ?? null;
  useEffect(() => (open ? onBack(() => setOpenId("")) : undefined), [open?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const start = async (name: string) => {
    const title = cleanName(name);
    const refuse = (why: string) => { toast(why, { error: true }); throw new Error(why); };
    if (!title) refuse("Give it a name first.");
    if (pieces.some((p) => nameOf(p.path).toLowerCase() === title.toLowerCase())) refuse(`There is a piece called ${title} already.`);
    setStarting(true);
    try {
      const made = await onlyType((await vault.createRecord({ path: `${FOLDER}${title}`, body: "", fields: newPieceFields() })) as Rec, "piece");
      merge([{ ...made, body: "" }]);
      bodies.current.set(made.id, "");
      setOpenId(made.id);
    } catch (e) {
      toast(`Not started: ${e instanceof Error ? e.message : String(e)}`, { error: true });
      throw e;
    } finally { setStarting(false); }
  };

  if (open) {
    return <PiecePage key={open.id} piece={open} artifacts={artifactsOf(open)} uni={uni} merge={merge} bodies={bodies.current} onBody={() => bump((n) => n + 1)}
      onClose={() => setOpenId("")} onSeen={(at) => setSeen((s) => ({ ...s, [open.id]: at }))} />;
  }
  return <Home pieces={pieces} artifactsOf={artifactsOf} seen={seen} problem={problem} loading={all === null} onRefresh={load}
    onOpen={(p) => setOpenId(p.id)} onStart={start} starting={starting} />;
}

function Home({ pieces, artifactsOf, seen, problem, loading, onRefresh, onOpen: openPiece, onStart, starting }: {
  pieces: Rec[]; artifactsOf: (p: Rec) => Rec[]; seen: Record<string, string>; problem: unknown; loading: boolean; onRefresh: () => unknown;
  onOpen: (p: Rec) => void; onStart: (name: string) => Promise<void>; starting: boolean;
}) {
  const [naming, setNaming] = useState(false);
  const rows = pieces.map((p) => {
    const arts = artifactsOf(p);
    const ch = chapters(p, arts);
    const last = ch.length > 1 ? ch[ch.length - 2] : null;
    const wants = wantsYou(p, arts, seen[p.id] ?? null);
    const state = !last ? "Not sent yet" : last.state === "with-uni" ? `With Uni · round ${last.n}` : `Round ${last.n} answered`;
    return { p, wants, state, glyph: wants ? "◆" : STATE_GLYPH[last ? last.state : "writing"] };
  }).sort((a, b) => String(b.p.updatedAt ?? "").localeCompare(String(a.p.updatedAt ?? "")));
  const wanting = rows.filter((r) => r.wants);
  const groups = new Map<string, typeof rows>();
  // by where each sits (its `in`), headed by its label: an area and a project of one name stay apart
  for (const r of rows) { const g = parseIn(r.p.fields?.in) ? str(r.p.fields?.in) : ""; groups.set(g, [...(groups.get(g) ?? []), r]); }
  const heading = (g: string) => { const r = groups.get(g)![0]; const at = parseIn(g); return !at ? "Loose" : at.kind === "room" ? inLabel(r.p.fields) : `${at.kind === "area" ? "Area" : "Project"} · ${at.id}`; };
  const order = [...groups.keys()].sort((a, b) => (!a ? -1 : !b ? 1 : heading(a).localeCompare(heading(b))));
  const row = (r: (typeof rows)[number], why: boolean) => ({
    key: r.p.id, title: nameOf(r.p.path), glyph: r.glyph, strong: !!r.wants,
    meta: why ? `${inLabel(r.p.fields)} · ${r.wants!.why}` : r.state, aside: when.short(r.p.updatedAt), onPress: () => openPiece(r.p),
    label: `${nameOf(r.p.path)}, ${why ? r.wants!.why : r.state}`,
  });
  return (
    <Page title="Pieces" kicker="What you are thinking through, and what came back" onRefresh={onRefresh} start="first">
      <style>{CSS}</style>
      <div className="pa-actions"><Button kind="primary" onClick={() => setNaming(true)} busy={starting}>New piece</Button></div>
      {problem ? <Problem error={problem} onRetry={onRefresh}>Couldn't read your pieces</Problem>
        : loading ? <Loading />
        : !rows.length ? <Empty>Nothing here yet. Start a piece with what you are thinking about; send it to a room when it feels complete.</Empty>
        : <>
          {wanting.length > 0 && <List label="Wants you" rows={wanting.map((r) => row(r, true))} />}
          {order.map((g) => <List key={g || "loose"} label={heading(g)} rows={groups.get(g)!.map((r) => row(r, false))} />)}
        </>}
      <Drawer open={naming} onClose={() => setNaming(false)} title="New piece">
        <Field label="What it is about" placeholder="A few words: its name" action="Start" onAction={async (t) => { await onStart(t); setNaming(false); }} />
      </Drawer>
    </Page>
  );
}

function PiecePage({ piece, artifacts, uni, merge, bodies, onBody, onClose, onSeen }: {
  piece: Rec; artifacts: Rec[]; uni: string; merge: (r: Rec[]) => void; bodies: Map<string, string>; onBody: () => void;
  onClose: () => void; onSeen: (at: string) => void;
}) {
  const name = nameOf(piece.path);
  const [body, setBody] = useState<string | null>(bodies.get(piece.id) ?? null);
  const [editing, setEditing] = useState(false);
  const [problem, setProblem] = useState<unknown>(null);
  const [full, setFull] = useState(new Map<string, string>()); // artifact id → its body
  const [unfolded, setUnfolded] = useState<Set<number>>(new Set());
  const [sending, setSending] = useState(false);
  const [placing, setPlacing] = useState(false);
  const at = useRef(piece.updatedAt);
  // the body's revision as last read or saved: a save sends it, so the hub refuses it when a dictation's words landed
  // since (they move the body, not updatedAt) and the conflict below puts them in
  const rev = useRef<string | undefined>(undefined);
  const guard = (r: string | undefined) => (r ? { if_body_rev: r } : {});
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saving = useRef<Promise<unknown> | null>(null);
  const latest = useRef(body ?? "");
  // the body as the vault last had it (read or saved), and the hub's marker while a dictation's words are on the way
  const base = useRef(body ?? "");
  // kept on the device, so a dictation whose words land after the page was left and opened again still finds its place
  const [mark, setMark] = useSaved<string>(`marker:${piece.id}`, "");
  const marker = useRef(mark);
  const remember = (m: string) => { marker.current = m; setMark(m); };
  const answering = useRef(new Set<string>());

  const readBody = useCallback(async () => {
    try {
      const r = (await vault.getRecord(piece.id)) as Rec | null;
      if (!r) return;
      if (dirty.current) {
        // words wait to be saved: a dictation's words that landed meanwhile go into them now; anything else is left for
        // the save, which meets it as a conflict (moving on to this version here would let the save write over it)
        const merged = withTranscript(latest.current, base.current, r.body ?? "", marker.current);
        if (merged === null) return;
        latest.current = merged; setBody(merged); remember("");
        // and saved soon, so the merged words never wait on the next keystroke
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => { void save().catch(() => {}); }, 0);
      } else {
        setBody(r.body ?? ""); latest.current = r.body ?? ""; bodies.set(piece.id, r.body ?? ""); onBody();
        if (marker.current && !(r.body ?? "").includes(marker.current)) remember("");
      }
      at.current = r.updatedAt; base.current = r.body ?? ""; rev.current = r.body_rev;
      merge([{ ...r }]);
    } catch (e) { setProblem(e); }
  }, [piece.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void readBody().then(() => setEditing((e) => e || !latest.current.trim())); }, [readBody]);
  // a change to the piece made elsewhere (the hub writing a dictation's words in): read again, unless words wait to be saved
  useEffect(() => { if (piece.updatedAt && piece.updatedAt !== at.current && !dirty.current) void readBody(); }, [piece.updatedAt, readBody]);
  // Uni's artifacts arrive with their fields: their words are read once each
  useEffect(() => {
    const missing = artifacts.filter((a) => !full.has(a.id + a.updatedAt));
    if (!missing.length) return;
    void Promise.all(missing.map((a) => vault.getRecord(a.id).then((r) => [a.id + a.updatedAt, (r as Rec | null)?.body ?? ""] as const).catch(() => null)))
      .then((got) => setFull((m) => { const n = new Map(m); for (const g of got) if (g) n.set(g[0], g[1]); return n; }));
  }, [artifacts]); // eslint-disable-line react-hooks/exhaustive-deps
  // looking at the page is reading what came back
  // (by the hub's time on the newest artifact shown, never this device's clock)
  const newest = artifacts.reduce((m, a) => { const t = String(a.createdAt ?? a.updatedAt ?? ""); return t > m ? t : m; }, "");
  useEffect(() => { if (newest) onSeen(newest); }, [newest]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = useCallback(async (): Promise<void> => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    if (saving.current) await saving.current;
    if (!dirty.current) return;
    let text = latest.current;
    const run = (async () => {
      let saved: Rec;
      try {
        saved = (await vault.updateRecord(piece.id, { if_updated_at: at.current ?? "", ...guard(rev.current), body: text })) as Rec;
      } catch (e) {
        if ((e as { status?: number })?.status !== 409) throw e;
        // changed meanwhile: the hub wrote a dictation's words in place of its marker while the reader typed. Those words
        // go into the reader's text where the marker is, never lost; any other change elsewhere is written over, said
        const now = (await vault.getRecord(piece.id)) as Rec;
        const merged = withTranscript(text, base.current, now.body ?? "", marker.current);
        if (merged !== null) {
          const was = text;
          text = merged; remember("");
          if (latest.current === was) { latest.current = merged; setBody(merged); }
        } else toast("This piece changed elsewhere; your words here are kept.");
        saved = (await vault.updateRecord(piece.id, { if_updated_at: now.updatedAt ?? "", ...guard(now.body_rev), body: text })) as Rec;
      }
      at.current = saved.updatedAt; base.current = text; rev.current = saved.body_rev;
      if (latest.current === text) dirty.current = false;
      bodies.set(piece.id, text);
      // the list's copy of the piece moves on too, so a change made from the list (where it belongs) isn't refused as stale
      merge([{ id: piece.id, path: piece.path, updatedAt: saved.updatedAt }]);
    })();
    saving.current = run;
    try { await run; } finally { saving.current = null; }
  }, [piece.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const change = (text: string) => {
    setBody(text); latest.current = text; dirty.current = true;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { void save().catch((e) => toast(`Not saved: ${e instanceof Error ? e.message : String(e)}`, { error: true })); }, 800);
  };
  useEffect(() => () => { if (timer.current) { clearTimeout(timer.current); void save().catch(() => {}); } }, [save]);

  const tx = useTranscripts([body], readBody);
  const dictate = async (rec: { bytes: ArrayBuffer; type: string; duration: number }) => {
    await save();
    await voiceNote(rec, async (m) => {
      const next = [latest.current.trim(), m].filter(Boolean).join("\n\n");
      const saved = (await vault.updateRecord(piece.id, { if_updated_at: at.current ?? "", ...guard(rev.current), body: next })) as Rec;
      remember(m);
      at.current = saved.updatedAt; base.current = next; rev.current = saved.body_rev; latest.current = next; setBody(next); bodies.set(piece.id, next);
      return saved;
    });
    tx.again();
  };

  const shown = body === null ? null : paragraphs(tx.strip(body));
  const ch = chapters(piece, artifacts);
  const openRound = ch.filter((c) => c.sent && !c.folded);
  const besideAll = openRound.flatMap((c) => c.artifacts.filter((a) => kindOf(a) !== "response"));
  const { beside, onPiece } = placeArtifacts(shown?.length ?? 0, besideAll);
  const open = openQuestions(artifacts).length;
  const writing = ch[ch.length - 1];

  const answer = async (q: Rec, o: { choice?: Option; words?: string }) => {
    const text = o.choice ? o.choice.label : (o.words ?? "").trim();
    if (!text || answering.current.has(q.id)) return;
    answering.current.add(q.id);
    const had = responseFor(q, artifacts);
    try {
      if (had) {
        const saved = (await vault.updateRecord(had.id, { if_updated_at: had.updatedAt ?? "", body: text, fields: { choice: o.choice?.v ?? null } })) as Rec;
        merge([{ ...had, ...saved, body: text }]);
      } else {
        const path = nextArtifactPath(name, num(q.fields?.round), "response", artifacts.map((a) => a.path));
        const made = await onlyType((await vault.createRecord({ path, body: text, fields: responseFields({ piece, question: q, choice: o.choice?.v }) })) as Rec, "artifact");
        merge([{ ...made, body: text }]);
      }
      setFull((m) => new Map(m).set("own:" + q.id, text));
    } catch (e) {
      toast(`Not saved: ${e instanceof Error ? e.message : String(e)}`, { error: true });
      throw e; // written words stay in their box, to try again
    } finally { answering.current.delete(q.id); }
  };
  const bodyOf = (a: Rec) => full.get(a.id + a.updatedAt) ?? a.body ?? "";

  const margin = (arts: Rec[]) => arts.map((a) => <Artifact key={a.id} a={a} body={bodyOf(a)} response={responseFor(a, artifacts)} responseBody={(r) => full.get("own:" + a.id) ?? bodyOf(r)} onAnswer={(o) => answer(a, o)} />);
  const words = (
    <section aria-label="Your words" className="pc-words">
      {shown === null ? <Loading /> : editing ? (
        <div className="pc-edit">
          <Write label="Your words" labelled value={body ?? ""} onChange={change} placeholder="Write it as it comes. Nothing leaves until you send it." />
          {tx.say(body) && <p className="pc-quiet">{tx.say(body)}</p>}
          <div className="pa-actions">
            <Record onRecorded={dictate} label="Dictate" small>Dictate</Record>
            <Button small onClick={() => { void save().then(() => setEditing(false), (e) => toast(`Not saved: ${e instanceof Error ? e.message : String(e)}`, { error: true })); }}>Done</Button>
          </div>
        </div>
      ) : (
        <>
          {!shown.length && <Empty>Nothing written yet.</Empty>}
          {shown.map((p, i) => (
            <div className="pc-row" key={i} data-p={`p${i + 1}`}>
              <p className="pc-para"><span className="pc-num" aria-hidden="true">{i + 1}</span>{p}</p>
              {beside.get(i + 1) && <aside className="pc-margin" aria-label={`Beside paragraph ${i + 1}`}>{margin(beside.get(i + 1)!)}</aside>}
            </div>
          ))}
          {tx.say(body) && <p className="pc-quiet">{tx.say(body)}</p>}
          <div className="pa-actions">
            <Button small onClick={() => setEditing(true)}>Write</Button>
            <Record onRecorded={dictate} label="Dictate" small>Dictate</Record>
          </div>
        </>
      )}
    </section>
  );

  return (
    <Page title={name} kicker={`${inLabel(piece.fields)} · ${open ? `${open} ${open === 1 ? "question wants" : "questions want"} you` : "nothing wants you"}`}
      back={{ label: "Pieces", onPress: onClose }} wide onRefresh={readBody}>
      <style>{CSS}</style>
      {problem ? <Problem error={problem} onRetry={readBody}>Couldn't read this piece</Problem> : null}
      <div className="pa-actions pc-place"><Button small kind="quiet" onClick={() => setPlacing(true)}>{inLabel(piece.fields) === "Loose" ? "Loose · attach it" : `In ${inLabel(piece.fields)} · move`}</Button></div>
      {words}
      {ch.map((c) => c.state === "writing" ? (
        <section key={c.n} className="pc-round" aria-label={`Round ${c.n}`}>
          <h2 className="pc-round-head">Round {c.n}</h2>
          <div className="pc-send">
            <p className="pc-quiet">{!shown?.length ? "Write first; send it when it feels complete." : c.n === 1 ? "Ready when it feels complete." : open ? `${open} still open above` : "Ready"}</p>
            <Button kind="primary" disabled={!shown?.length} onClick={() => { void save().then(() => setSending(true), (e) => toast(`Not saved: ${e instanceof Error ? e.message : String(e)}`, { error: true })); }}>
              Send round {c.n}
            </Button>
          </div>
        </section>
      ) : c.folded && !unfolded.has(c.n) ? (
        <section key={c.n} className="pc-round pc-folded" aria-label={`Round ${c.n}`}>
          <Button kind="quiet" small onClick={() => setUnfolded((s) => new Set(s).add(c.n))}>
            {`Round ${c.n} · ${c.sent ? `${when.day(c.sent.at)} · #${c.sent.name}` : "sent"} · ${c.state === "answered" ? `${c.artifacts.filter(isUnis).length} from Uni` : "with Uni"}`}
          </Button>
        </section>
      ) : (
        <section key={c.n} className="pc-round" aria-label={`Round ${c.n}`}>
          <h2 className="pc-round-head">Round {c.n}{c.sent ? <span className="pc-quiet"> · {when.date(c.sent.at)}</span> : null}</h2>
          <p className="pc-receipt">{c.sent ? <><span aria-hidden="true">→ </span><strong>Sent as you</strong> to #{c.sent.name} · {when.time(c.sent.at)}</> : "Sent"}</p>
          <p className="pc-receipt">{c.state === "answered" ? <><span aria-hidden="true">✓ </span><strong>Uni answered</strong> {when.time(c.answeredAt)}</> : <><span aria-hidden="true">◌ </span>Uni is reading</>}</p>
          {c.folded && <Button kind="quiet" small onClick={() => setUnfolded((s) => { const n = new Set(s); n.delete(c.n); return n; })}>Fold</Button>}
          {c.folded ? <div className="pc-onpiece">{margin(c.artifacts.filter((a) => kindOf(a) !== "response"))}</div>
            : onPiece.filter((a) => num(a.fields?.round) === c.n).length > 0 && <div className="pc-onpiece">{margin(onPiece.filter((a) => num(a.fields?.round) === c.n))}</div>}
        </section>
      ))}
      <SendSheet open={sending} onClose={() => setSending(false)} piece={piece} round={writing.n} uni={uni} merge={merge} />
      <PlaceSheet open={placing} onClose={() => setPlacing(false)} piece={piece} merge={merge} />
    </Page>
  );
}

function Artifact({ a, body, response, responseBody, onAnswer }: {
  a: Rec; body: string; response: Rec | null; responseBody: (r: Rec) => string; onAnswer: (o: { choice?: Option; words?: string }) => Promise<void>;
}) {
  const kind = kindOf(a);
  const who = isUnis(a) ? "Uni" : "You";
  if (kind !== "question") {
    return (
      <div className="pc-art pc-new" data-kind={kind}>
        <p className="pc-strand"><span className="pc-shape" aria-hidden="true">—</span>{body || "…"}</p>
        <p className="pc-by">{who} · round {num(a.fields?.round)}</p>
      </div>
    );
  }
  const q = parseQuestion(body);
  const chosen = str(response?.fields?.choice);
  return (
    <div className="pc-art pc-new" data-kind="question">
      <p className="pc-q"><span className="pc-shape" aria-hidden="true">{response ? "✓" : "?"}</span>{q.text || "…"}</p>
      {q.options.length > 0 && (
        <List label={q.text || "Options"} hideLabel rows={q.options.map((o) => ({
          key: o.v, title: o.label, meta: o.small || undefined, check: chosen === o.v, badge: o.suggested ? "◇ suggested" : undefined,
          label: `${o.label}${o.suggested ? ", suggested" : ""}${chosen === o.v ? ", chosen" : ""}`, onPress: () => { onAnswer({ choice: o }).catch(() => {}); },
        }))} />
      )}
      {response && !chosen && <p className="pc-answer"><span className="pc-quiet">You: </span>{responseBody(response)}</p>}
      <Field label={q.options.length ? "Or write your answer" : "Your answer"} placeholder="Your answer" action="Answer" onAction={(t) => onAnswer({ words: t })} />
      <p className="pc-by">Uni · round {num(a.fields?.round)}</p>
    </div>
  );
}

function useRooms(open: boolean) {
  const [rooms, setRooms] = useState<Room[] | null>(null);
  const [problem, setProblem] = useState<unknown>(null);
  const read = useCallback(() => { setProblem(null); readRooms().then(setRooms, setProblem); }, []);
  useEffect(() => { if (open && rooms === null) read(); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  return { rooms, problem, read };
}

function SendSheet({ open, onClose, piece, round, uni, merge }: { open: boolean; onClose: () => void; piece: Rec; round: number; uni: string; merge: (r: Rec[]) => void }) {
  const { rooms, problem, read } = useRooms(open);
  const at = parseIn(piece.fields?.in);
  const [room, setRoom] = useState<Room | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [linkProblem, setLinkProblem] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  // a message signed for this round: sent again as it is (a retry, never a copy) until the piece holds its receipt
  const [pending, setPending] = useSaved<{ round: number; room: Room; event: SignedEvent; published: boolean } | null>(`pending:${piece.id}`, null);
  const held = pending && pending.round === round ? pending : null;
  useEffect(() => { if (open) link.to(piece).then(setTo, setLinkProblem); }, [open, piece.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // each time it opens: the room a sent message went to, else the piece's own room, chosen
  useEffect(() => {
    if (!open) return;
    setRoom(held?.published ? held.room : rooms && at?.kind === "room" ? rooms.find((r) => r.id === at.id) ?? null : null);
  }, [open, rooms, piece.fields?.in]); // eslint-disable-line react-hooks/exhaustive-deps
  const title = nameOf(piece.path);
  const text = to ? message({ title, round, link: to }) : null;
  const send = async () => {
    if (!room || !text) return;
    setBusy(true);
    let p = held && held.room.id === room.id ? held : null;
    try {
      if (!p) {
        const ev = await relay().sign({ kind: 9, content: text, tags: messageTags({ room: room.id, uni, piece: { id: piece.id, path: piece.path }, round }) });
        p = { round, room, event: ev, published: false };
        setPending(p);
      }
      if (!p.published) {
        const res = await relay().publish(p.event);
        // a relay that already has this very event (an answer lost on the way, then this retry) has taken it
        if (!res.ok && !/^duplicate:/i.test(res.message ?? "")) throw new Error(res.message || "the relay didn't take it");
        p = { ...p, published: true };
        setPending(p);
      }
    } catch (e) {
      toast(`Not sent: ${e instanceof Error ? e.message : String(e)}`, { error: true });
      setBusy(false);
      return;
    }
    try {
      // the receipt and the round, only once the relay has it; a write that loses to another is tried on the newer version
      const receipt: Receipt = { round, room: room.id, name: room.name, at: new Date(p.event.created_at * 1000).toISOString(), event: p.event.id };
      // on the record as read: its receipt added once (a retry finds it there), its round never moved back
      const fieldsFor = (rec: Rec) => ({ round: Math.max(num(rec.fields?.round), round),
        sent: receiptsOf(rec.fields).some((r) => r.event === receipt.event) ? (rec.fields!.sent as string[]) : addReceipt(rec.fields, receipt) });
      let wrote = fieldsFor(piece);
      let saved: Rec;
      try { saved = (await vault.updateRecord(piece.id, { if_updated_at: piece.updatedAt ?? "", fields: wrote })) as Rec; } catch (e) {
        if ((e as { status?: number })?.status !== 409) throw e;
        const now = (await vault.getRecord(piece.id)) as Rec;
        wrote = fieldsFor(now);
        saved = (await vault.updateRecord(piece.id, { if_updated_at: now.updatedAt ?? "", fields: wrote })) as Rec;
      }
      merge([{ ...piece, ...saved, fields: { ...piece.fields, ...saved.fields, ...wrote } }]);
      setPending(null);
      toast(`Sent to #${room.name}`);
      onClose();
    } catch (e) {
      toast(`Sent to #${room.name}, but not saved on the piece: ${e instanceof Error ? e.message : String(e)}. Tap again to save it.`, { error: true });
    } finally { setBusy(false); }
  };
  const list = rooms ? [...rooms].sort((a, b) => (a.id === at?.id ? -1 : b.id === at?.id ? 1 : 0)) : null;
  return (
    <Drawer open={open} onClose={onClose} title={`Send round ${round}`}>
      {!uni ? <Problem>This card names no key for Uni, so the room wouldn't wake. Install Pieces again with Uni's key.</Problem> : null}
      {problem ? <Problem error={problem} onRetry={read}>Couldn't read your rooms</Problem>
        : !list ? <Loading>Reading your rooms…</Loading>
        : !list.length ? <Empty>You are in no rooms on this relay yet.</Empty>
        : held?.published ? <p className="pc-receipt">{`Sent to #${held.room.name} at ${when.time(held.event.created_at)}; not yet saved on the piece.`}</p>
        : <List label="To" rows={list.map((r) => ({ key: r.id, title: `#${r.name}`, check: room?.id === r.id, onPress: () => setRoom(r), label: `#${r.name}${room?.id === r.id ? ", chosen" : ""}` }))} />}
      <Card title="The message the room sees">
        {linkProblem ? <Problem error={linkProblem}>Couldn't make the link to this piece</Problem> : text ? <p className="pc-message">{text}</p> : <Loading />}
      </Card>
      <div className="pa-actions">
        <Button kind="primary" busy={busy} disabled={!room || !text || !uni} onClick={() => { void send(); }}>{held?.published ? "Save it on the piece" : room ? `Send as you to #${room.name}` : "Choose a room"}</Button>
      </div>
    </Drawer>
  );
}

function PlaceSheet({ open, onClose, piece, merge }: { open: boolean; onClose: () => void; piece: Rec; merge: (r: Rec[]) => void }) {
  const { rooms, problem, read } = useRooms(open);
  const now = str(piece.fields?.in);
  const put = async (value: string, label: string) => {
    try {
      const fields = { in: value || null, in_name: label || null };
      const write = async (v: string | null) => (await vault.updateRecord(piece.id, { if_updated_at: v ?? "", fields })) as Rec;
      let saved: Rec;
      try { saved = await write(piece.updatedAt); } catch (e) {
        if ((e as { status?: number })?.status !== 409) throw e;
        saved = await write(((await vault.getRecord(piece.id)) as Rec).updatedAt);
      }
      merge([{ ...piece, ...saved, fields: { ...piece.fields, ...saved.fields, in: value || undefined, in_name: label || undefined } }]);
      toast(value ? `In ${inLabel({ in: value, in_name: label })}` : "Loose");
      onClose();
    } catch (e) { toast(`Not moved: ${e instanceof Error ? e.message : String(e)}`, { error: true }); }
  };
  return (
    <Drawer open={open} onClose={onClose} title="Where it belongs">
      <List label="Loose" hideLabel rows={[{ key: "loose", title: "Loose", meta: "Just thinking: you pick the room when you send it", check: !now, onPress: () => { void put("", ""); } }]} />
      {problem ? <Problem error={problem} onRetry={read}>Couldn't read your rooms</Problem>
        : !rooms ? <Loading>Reading your rooms…</Loading>
        : <List label="A room" rows={rooms.map((r) => ({ key: r.id, title: `#${r.name}`, check: now === `room:${r.id}`, onPress: () => { void put(`room:${r.id}`, r.name); } }))} />}
      <Field label="An area" placeholder="Its name" action="Attach" onAction={(t) => put(`area:${cleanName(t)}`, "")} />
      <Field label="A project" placeholder="Its name" action="Attach" onAction={(t) => put(`project:${cleanName(t)}`, "")} />
    </Drawer>
  );
}

const CSS = `
.pc-words { max-width: 46rem; }
.pc-row { display: grid; grid-template-columns: minmax(0, 1fr); gap: calc(var(--gap) * .5); margin-bottom: var(--gap); }
.pc-para { position: relative; margin: 0; font-family: var(--serif); font-size: var(--fs-lead); line-height: var(--leading); white-space: pre-wrap; }
.pc-num { position: absolute; left: -1.6rem; top: .2em; color: var(--muted); font: italic var(--fs-label) var(--serif); }
.pc-margin { border-left: var(--line-row); padding-left: var(--gap); margin-left: calc(var(--gap) * .5); }
.pc-art { margin: 0 0 var(--gap); }
.pc-new { animation: pc-in var(--t-state) var(--ease-out) both; }
@keyframes pc-in { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
.pc-strand, .pc-q { margin: 0; font-family: var(--serif); font-size: var(--fs-body); }
.pc-strand { font-style: italic; }
.pc-shape { display: inline-block; width: 1.4em; color: var(--muted); font-style: normal; }
.pc-by, .pc-quiet { margin: .2em 0 0; color: var(--muted); font: var(--fs-small) var(--sans); }
.pc-answer { margin: .3em 0; font-family: var(--serif); }
.pc-round { max-width: 46rem; margin-top: calc(var(--gap) * 2); border-top: var(--line-head); padding-top: var(--gap); }
.pc-round-head { margin: 0 0 calc(var(--gap) * .5); font: italic var(--fs-head) var(--serif); }
.pc-folded { border-top: var(--line-row); padding-top: calc(var(--gap) * .5); margin-top: var(--gap); }
.pc-receipt { margin: .15em 0; font: var(--fs-small) var(--sans); }
.pc-onpiece { margin-top: var(--gap); }
.pc-send { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--gap); }
.pc-place { margin-bottom: var(--gap); }
.pc-message { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; font: var(--fs-small) var(--mono); }
@media (min-width: 900px) {
  .pc-words, .pc-round { max-width: none; }
  .pc-row { grid-template-columns: minmax(0, 44rem) minmax(14rem, 20rem); column-gap: calc(var(--gap) * 2); }
  .pc-margin { margin-left: 0; }
  .pc-round, .pc-edit { max-width: 44rem; }
}
`;
