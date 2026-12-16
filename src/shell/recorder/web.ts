// The long recorder where there is no native one (a browser, the Mac app, iOS, Android 8 and 9; not the Linux app,
// whose window has media capture turned off, src-tauri/src/lib.rs): the page's own MediaRecorder. Nothing is held in memory: each second of sound it hands over is written to IndexedDB at
// once (the spool), so a reload, a crash or a closed tab loses at most the last second, and the recording is there on
// the next open (`recovered`). At a pause in its last half minute, and at ten minutes at the most, a new MediaRecorder
// takes over on the same microphone, so each part is a whole file that plays alone (a few milliseconds may fall between
// two parts, in the pause, not in a word). Beside the parts, one more MediaRecorder on the same microphone records the
// whole recording as one file (`WHOLE`): the parts go to the vault while it records, so the words come meanwhile, and
// the one file is what the vault keeps (a browser's WebM or MP4 parts can't be joined after). Its honest limits: a phone's
// browser stops hearing when the tab goes to the background or the screen locks (the screen is asked to stay on
// while it records), and it keeps what the browser's storage allows.
import { mediaType } from "../../applet/files";
import { levelOf, recorderMime } from "./sound";
import { NAME_MAX, partSeconds, QUIET_LEVEL, QUIET_S, type Rec, type RecorderBackend, type Sent } from "./types";

export type Row = Rec & { subject: string; /** The whole recording is kept as one file too (spool part WHOLE). */ whole?: boolean };
/** Where the spool keeps the whole recording as one file: a part number no part reaches. */
export const WHOLE = 999;
/** Where the sound and what is known of each recording are kept (IndexedDB; a plain map in the tests). */
export type Spool = {
  put(row: Row): Promise<void>;
  get(id: string): Promise<Row | null>;
  all(): Promise<Row[]>;
  /** One second of sound: part `part`'s `seq`-th piece, `at` seconds into the recording when it ended. */
  add(id: string, part: number, seq: number, bytes: ArrayBuffer, at: number): Promise<void>;
  part(id: string, part: number): Promise<ArrayBuffer[]>;
  /** What the pieces themselves say (for a recording nobody ended). */
  ends(id: string): Promise<{ parts: number; seconds: number; bytes: number; whole: boolean; wholeSeconds: number }>;
  drop(id: string): Promise<void>;
};

/** The microphone and the recorder, as the page has them (stood in for in the tests). */
export type Media = {
  /** Whether this page can record at all. */
  can(): boolean;
  open(): Promise<MediaStream>;
  recorder(stream: MediaStream, mime: string): MediaRecorder;
  mime(): string;
  /** How loud the stream is now, 0 to 1 (null: no meter here); `close` lets its audio graph go. */
  meter(stream: MediaStream): { level(): number; close(): void } | null;
  /** Says to this browser's other tabs that recording `id` is being made here, for as long as this page lives (a tab
   *  that dies lets go by itself); the way to let go. `elsewhere`: whether another tab says so of `id`. */
  hold(id: string): () => void;
  elsewhere(id: string): Promise<boolean>;
  /** The screen kept on while it records (a phone's browser stops hearing once it locks); the way to let it go. */
  awake(): Promise<() => void>;
  now(): number;
};

const LEVELS = 600;
export const BIT_RATE = 24000;
const newId = () => `r${Date.now().toString(36)}${Math.floor(1000 + Math.random() * 9000)}`;
const pub = ({ subject: _s, whole: _w, ...rec }: Row): Rec => rec;

export const pageMedia = (): Media => ({
  can: canRecordHere,
  open: () => navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }),
  recorder: (stream, mime) => new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: BIT_RATE }),
  mime: () => recorderMime((t) => MediaRecorder.isTypeSupported(t)),
  meter(stream) {
    try {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      const audio = new AC();
      const analyser = audio.createAnalyser();
      analyser.fftSize = 1024;
      audio.createMediaStreamSource(stream).connect(analyser);
      if (audio.state === "suspended") void audio.resume().catch(() => {});
      const frame = new Float32Array(analyser.fftSize);
      return { level: () => { analyser.getFloatTimeDomainData(frame); return levelOf(frame); }, close: () => { void audio.close().catch(() => {}); } };
    } catch { return null; }
  },
  async awake() {
    type Lock = { release(): Promise<void> };
    const wl = (navigator as unknown as { wakeLock?: { request(t: "screen"): Promise<Lock> } }).wakeLock;
    if (!wl) return () => {};
    let lock: Lock | null = null, over = false;
    const take = () => { if (!over && document.visibilityState === "visible") void wl.request("screen").then((l) => { if (over) void l.release().catch(() => {}); else lock = l; }, () => {}); };
    // the browser lets it go whenever the page is hidden: taken again on coming back
    document.addEventListener("visibilitychange", take);
    take();
    return () => { over = true; document.removeEventListener("visibilitychange", take); void lock?.release().catch(() => {}); };
  },
  hold(id) {
    const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
    if (!locks) return () => {};
    let over = false, let_go = () => {};
    void locks.request(lockName(id), () => (over ? undefined : new Promise<void>((r) => { let_go = r; }))).catch(() => {});
    return () => { over = true; let_go(); };
  },
  async elsewhere(id) {
    const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
    if (!locks?.query) return false;
    return ((await locks.query()).held ?? []).some((l) => l.name === lockName(id));
  },
  now: () => performance.now(),
});
const lockName = (id: string) => `parachute.recording.${id}`;

export const canRecordHere = () => typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function" && typeof MediaRecorder !== "undefined";

type Going = {
  row: Row; stream: MediaStream; recorder: MediaRecorder; part: number;
  /** The recorder of the whole file (null: none here, or a piece of it couldn't be written), and the one made, to stop. */
  whole: MediaRecorder | null; wholeRec: MediaRecorder | null;
  /** A part's most seconds, and from how many it may end at a pause. */
  partS: number; quietFrom: number;
  /** The parts whole in the spool: each one's recorder stopped and its last piece written. */
  sealed: number;
  /** The bytes written of each part: a part counts once it holds sound. */
  partBytes: number[];
  /** The seconds of sound in the pieces handed over so far, and when the last one came (null while paused). */
  acc: number; pieceAt: number | null;
  levels: number[]; levelSeq: number; meter: ReturnType<Media["meter"]>; ticker: ReturnType<typeof setInterval> | null;
  /** The writes, one after another; a failed one ends the recording (`failed`). */
  tail: Promise<void>; failed: "storage" | "mic" | null; closed: boolean; sleep: () => void; release: () => void;
  ended: Promise<void>; end: () => void; finishing: Promise<Rec | null> | null;
  /** Paused by the microphone going quiet (muted), not by the person: its unmute goes on. */
  bySystem?: boolean;
};

export function webRecorder(spool: Spool, media: Media = pageMedia()): RecorderBackend {
  let cur: Going | null = null;
  // a start on its way (the microphone being opened): the one place is taken from its first moment, so a second
  // start in the same tap can't open a second microphone
  let starting = false;
  // the time is counted piece by piece (one about every second), each for no more than a piece can hold: a page the
  // browser froze for an hour counts nothing it didn't hear
  const since = (g: Going) => (g.pieceAt === null ? 0 : Math.min(1.5, (media.now() - g.pieceAt) / 1000));
  const seconds = (g: Going) => g.acc + since(g);
  /** The last three tenths of a second were quiet (no meter: never, so a part ends at its most). */
  const quiet = (g: Going) => !!g.meter && g.levels.length >= 3 && g.levels.slice(-3).every((l) => l < QUIET_LEVEL);

  /** Pauses `g` (the person's Pause, or the browser muting the microphone: `bySystem`, which its unmute takes back).
   *  Never while it is being finished. The row says paused only once the recorder is. */
  const hold = (g: Going, bySystem: boolean) => {
    if (cur !== g || g.finishing || g.row.state !== "recording") return null;
    try { if (g.recorder.state === "recording") g.recorder.pause(); } catch { return null; }
    try { if (g.whole?.state === "recording") g.whole.pause(); } catch { /* stopped */ }
    g.acc = seconds(g); g.pieceAt = null;
    g.row.state = "paused"; g.bySystem = bySystem;
    return spool.put({ ...g.row, seconds: g.acc }).catch(() => {});
  };
  const go = (g: Going) => {
    if (cur !== g || g.finishing || g.row.state !== "paused") return null;
    try { if (g.recorder.state === "paused") g.recorder.resume(); } catch { return null; }
    try { if (g.whole?.state === "paused") g.whole.resume(); } catch { /* stopped */ }
    g.pieceAt = media.now();
    g.row.state = "recording"; g.bySystem = false;
    return spool.put({ ...g.row, seconds: g.acc }).catch(() => {});
  };

  const record = (g: Going, part: number) => {
    const r = media.recorder(g.stream, media.mime());
    let seq = 0;
    r.ondataavailable = (e) => {
      // (after it is closed nothing more is taken: what is kept is what Stop said)
      if (!e.data.size || g.closed) return;
      const mine = seq++;
      // counted when it is handed over (the last piece of a part is a fraction of a second: not counted as one)
      const whole = r.state !== "inactive";
      if (whole && cur === g && g.pieceAt !== null) { g.acc += since(g); g.pieceAt = media.now(); }
      const at = seconds(g);
      const blob = e.data;
      g.tail = g.tail.then(async () => {
        if (g.failed === "storage") return;
        const bytes = await blob.arrayBuffer();
        await spool.add(g.row.id, part, mine, bytes, at);
        g.row.bytes += bytes.byteLength;
        g.partBytes[part] = (g.partBytes[part] ?? 0) + bytes.byteLength;
      }).catch(() => { if (!g.failed) { g.failed = "storage"; void finish(g); } });
      // the part is long enough and this is a pause (the last few tenths quiet), or it is as long as a part may be: the
      // next recorder takes over at once, on the same microphone. The part is whole once its last piece is written.
      // Never rotate into a fresh active recorder if the recording is paused (a browser may flush a chunk on pause).
      if (r.state === "recording" && g.row.state === "recording" && cur === g && g.part === part && !g.finishing && (seq >= g.partS || (seq >= g.quietFrom && quiet(g)))) {
        g.part++; g.row.parts = g.part + 1; g.recorder = record(g, g.part);
        r.addEventListener("stop", () => { g.tail = g.tail.then(() => { g.sealed = Math.max(g.sealed, part + 1); }); }, { once: true });
        try { r.stop(); } catch { /* stopped */ }
      }
    };
    r.onpause = () => { if (g.recorder === r) void hold(g, true); };
    r.onerror = () => { if (!g.failed) g.failed = "mic"; void finish(g); };
    r.start(1000);
    return r;
  };

  /** The whole recording as one file, beside the parts: each piece written as it comes, as theirs are. */
  const recordWhole = (g: Going) => {
    let r: MediaRecorder;
    try { r = media.recorder(g.stream, media.mime()); } catch { return null; }
    let seq = 0;
    r.ondataavailable = (e) => {
      if (!e.data.size || g.closed || !g.whole) return;
      const mine = seq++, blob = e.data, at = seconds(g);
      g.tail = g.tail.then(async () => {
        if (!g.whole) return;
        await spool.add(g.row.id, WHOLE, mine, await blob.arrayBuffer(), at);
      }).catch(() => { g.whole = null; g.row.whole = false; try { r.stop(); } catch { /* stopped */ } });
    };
    // it failed: the parts are what is kept (the vault gets them as they are)
    r.onerror = () => { g.whole = null; g.row.whole = false; void spool.put({ ...g.row }).catch(() => {}); };
    r.start(1000);
    return r;
  };
  const stopped = (r: MediaRecorder | null) => new Promise<void>((res) => { if (!r || r.state === "inactive") res(); else { r.addEventListener("stop", () => res(), { once: true }); try { r.stop(); } catch { res(); } } });

  const finish = (g: Going): Promise<Rec | null> => (g.finishing ??= (async () => {
    const total = seconds(g);
    if (g.ticker) clearInterval(g.ticker);
    g.sleep();
    // their last pieces come before `stop` is said
    await Promise.all([stopped(g.recorder), stopped(g.wholeRec)]);
    g.stream.getTracks().forEach((t) => t.stop());
    g.meter?.close();
    await g.tail;
    g.closed = true;
    g.end();
    if (!g.row.bytes) { await spool.drop(g.row.id).catch(() => {}); if (cur === g) cur = null; g.release(); return null; }
    // the parts that hold sound: one begun at a ten-minute edge and stopped before a piece came isn't one
    let parts = 0;
    while ((g.partBytes[parts] ?? 0) > 0) parts++;
    g.row = { ...g.row, state: "done", seconds: Math.round(total * 10) / 10, parts, ...(g.failed ? { stopped: g.failed } : {}) };
    await spool.put(g.row).catch(() => {});
    // only now is it no longer the one going: a list read meanwhile saw it as that, never as one nobody ended
    if (cur === g) cur = null;
    g.release();
    return pub(g.row);
  })());

  /** A recording nobody ended (the page was closed or died): what its pieces say, kept as recovered. */
  const recover = async (stale: Row): Promise<Row | null> => {
    // read again: it may have been stopped (here, or in another tab) since the list read its rows
    const row = (await spool.get(stale.id)) ?? stale;
    if (row.state === "done") return row;
    const e = await spool.ends(row.id);
    if (!e.bytes) { await spool.drop(row.id); return null; }
    const fixed: Row = { ...row, state: "done", seconds: e.seconds, parts: e.parts, bytes: e.bytes, whole: row.whole !== false && e.whole, stopped: row.stopped ?? "recovered" };
    await spool.put(fixed);
    return fixed;
  };
  /** The one going, if it is `subject`'s (or whichever, for the shell's own line: null). */
  const mine = (subject: string | null) => (cur && (subject === null || cur.row.subject === subject) ? cur : null);
  const owned = async (subject: string, id: string): Promise<Row> => {
    const row = await spool.get(id);
    if (!row || row.subject !== subject) throw new Error("no such recording");
    return row;
  };

  return {
    background: false,
    async start(subject, name) {
      if (cur || starting) throw new Error("A recording is going already.");
      if (!media.can()) throw new Error("This device can't record here: the microphone isn't open to Parachute on it.");
      starting = true;
      try {
        let stream: MediaStream;
        try { stream = await media.open(); } catch (e) {
          throw new Error((e as { name?: string })?.name === "NotAllowedError" ? "Parachute isn't allowed to use the microphone. Allow it in this device's settings, then try again." : "The microphone couldn't be opened.");
        }
        const type = mediaType(media.mime()) ?? "audio/webm";
        const row: Row = { id: newId(), subject, name: name.trim().slice(0, NAME_MAX), started: Date.now(), seconds: 0, parts: 1, bytes: 0, type, state: "recording" };
        let end = () => {};
        const partS = partSeconds();
        const g: Going = { row, stream, recorder: null as unknown as MediaRecorder, whole: null, wholeRec: null, part: 0, partS, quietFrom: partS - Math.min(QUIET_S, Math.floor(partS / 4)), sealed: 0, partBytes: [], acc: 0, pieceAt: media.now(), levels: [], levelSeq: 0, meter: null, ticker: null,
          tail: Promise.resolve(), failed: null, closed: false, sleep: () => {}, release: () => {}, ended: new Promise<void>((r) => { end = r; }), end: () => end(), finishing: null };
        try {
          row.whole = true;
          await spool.put(row);
          g.whole = g.wholeRec = recordWhole(g);
          if (!g.whole) row.whole = false;
          g.recorder = record(g, 0);
        } catch (e) {
          stream.getTracks().forEach((t) => t.stop());
          await spool.drop(row.id).catch(() => {});
          throw new Error(e instanceof DOMException && e.name === "NotSupportedError" ? "This device can't record in a format Parachute sends." : "The recording couldn't start.");
        }
        cur = g;
        g.release = media.hold(row.id);
        // the microphone muted by the browser or the system (another app took it a while, the page in the background):
        // paused, and going again when it comes back, unless the person paused it meanwhile; taken away for good
        // (unplugged, ended): what was heard is kept
        for (const t of stream.getAudioTracks()) {
          t.addEventListener("mute", () => void hold(g, true));
          t.addEventListener("unmute", () => { if (g.bySystem) void go(g); });
          t.addEventListener("ended", () => { if (!g.failed) g.failed = "mic"; void finish(g); });
        }
        g.meter = media.meter(stream);
        if (g.meter) g.ticker = setInterval(() => { if (g.recorder.state !== "recording") return; g.levels.push(g.meter!.level()); if (g.levels.length > LEVELS) g.levels.shift(); g.levelSeq++; }, 100);
        void media.awake().then((sleep) => { if (cur === g) g.sleep = sleep; else sleep(); });
        return { id: row.id, subject, name: row.name, state: "recording", held: "", seconds: 0, bytes: 0, levels: [], seq: 0 };
      } finally { starting = false; }
    },
    async pause(subject) { const g = mine(subject); if (g) await hold(g, false); },
    async resume(subject) { const g = mine(subject); if (g) await go(g); },
    stop: async (subject) => { const g = mine(subject); return g ? finish(g) : null; },
    async status(since) {
      const g = cur;
      if (!g) return null;
      const from = Math.max(since, g.levelSeq - g.levels.length, 0);
      return { id: g.row.id, subject: g.row.subject, name: g.row.name, state: g.row.state === "paused" ? "paused" : "recording", held: "", seconds: seconds(g), bytes: g.row.bytes,
        levels: g.levels.slice(g.levels.length - (g.levelSeq - from)), seq: g.levelSeq };
    },
    async list(subject) {
      const out: Rec[] = [];
      for (const row of await spool.all()) {
        let r: Row | null = row;
        if (cur?.row.id === row.id) r = { ...cur.row, seconds: seconds(cur), sealed: cur.sealed };
        // being recorded in another tab of this browser: left alone, and said as it is. Else nobody ended it: recovered
        // (and if its pieces can't be read just now, still listed as kept, to be read again next time)
        else if (row.state !== "done" && !(await media.elsewhere(row.id).catch(() => false))) r = await recover(row).catch((): Row => ({ ...row, state: "done", stopped: "recovered" }));
        if (r && r.subject === subject) out.push(pub(r));
      }
      return out.sort((a, b) => b.started - a.started);
    },
    async part(subject, id, n) {
      const row = await owned(subject, id);
      const pieces = n < row.parts || row.state !== "done" ? await spool.part(id, n) : [];
      if (!pieces.length || n >= WHOLE) throw new Error("no such part");
      return { bytes: await new Blob(pieces).arrayBuffer(), type: row.type };
    },
    async whole(subject, id) {
      const row = await owned(subject, id);
      if (row.state !== "done") throw new Error("It is still recording.");
      // the whole file kept beside the parts, trusted only if it holds as much as they do (a recorder that stopped
      // early leaves it short); else one part is the whole of it, and more have none
      const e = row.whole ? await spool.ends(id) : null;
      const pieces = e && e.wholeSeconds >= e.seconds - 3 ? await spool.part(id, WHOLE) : [];
      if (pieces.length) return { bytes: await new Blob(pieces).arrayBuffer(), type: row.type };
      if (row.parts !== 1) return null;
      const p = await spool.part(id, 0);
      return p.length ? { bytes: await new Blob(p).arrayBuffer(), type: row.type } : null;
    },
    async rename(subject, id, name) {
      const row = await owned(subject, id);
      const named = name.trim().slice(0, NAME_MAX);
      if (cur?.row.id === id) { cur.row.name = named; await spool.put(cur.row); } else await spool.put({ ...row, name: named });
    },
    async note(subject, id, sent: Sent) {
      // the one going (asked before anything is awaited): onto its own row, which every later write of it keeps. A
      // row read and written back could undo its Stop
      if (cur?.row.id === id) {
        if (cur.row.subject !== subject) throw new Error("no such recording");
        cur.row.sent = sent; await spool.put({ ...cur.row }); return;
      }
      const row = await owned(subject, id);
      // (stopped meanwhile by this page: the one going now writes it)
      if (cur?.row.id === id) { cur.row.sent = sent; await spool.put({ ...cur.row }); return; }
      await spool.put({ ...row, sent });
    },
    async remove(subject, id) {
      if (cur?.row.id === id) throw new Error("It is still recording.");
      const row = await spool.get(id);
      if (!row || row.subject !== subject) return;
      // one being made in another tab of this browser isn't this tab's to remove
      if (row.state !== "done" && await media.elsewhere(id).catch(() => false)) throw new Error("It is still recording.");
      await spool.drop(id);
    },
  };
}

/** The spool in memory (the tests). */
export function memorySpool(): Spool & { rows: Map<string, Row>; pieces: Map<string, { bytes: ArrayBuffer; at: number }> } {
  const rows = new Map<string, Row>();
  const pieces = new Map<string, { bytes: ArrayBuffer; at: number }>();
  const of = (id: string) => [...pieces.entries()].filter(([k]) => k.startsWith(`${id}|`)).map(([k, v]) => ({ part: Number(k.split("|")[1]), seq: Number(k.split("|")[2]), ...v }));
  return {
    rows, pieces,
    put: async (row) => { rows.set(row.id, structuredClone(row)); },
    get: async (id) => rows.get(id) ?? null,
    all: async () => [...rows.values()],
    add: async (id, part, seq, bytes, at) => { pieces.set(`${id}|${part}|${seq}`, { bytes, at }); },
    part: async (id, part) => of(id).filter((p) => p.part === part).sort((a, b) => a.seq - b.seq).map((p) => p.bytes),
    ends: async (id) => { const all = of(id).filter((p) => p.part !== WHOLE); return { parts: all.reduce((m, p) => Math.max(m, p.part + 1), 0), seconds: all.reduce((m, p) => Math.max(m, p.at), 0), bytes: all.reduce((n, p) => n + p.bytes.byteLength, 0), whole: of(id).some((p) => p.part === WHOLE), wholeSeconds: of(id).filter((p) => p.part === WHOLE).reduce((m, p) => Math.max(m, p.at), 0) }; },
    drop: async (id) => { rows.delete(id); for (const k of [...pieces.keys()]) if (k.startsWith(`${id}|`)) pieces.delete(k); },
  };
}

const DB = "parachute.recordings.v1";
type Piece = { id: string; part: number; seq: number; bytes: ArrayBuffer; at: number };

/** The spool in the browser's own database: `recs` a row a recording, `pieces` a row a second of sound. */
export function idbSpool(idb: IDBFactory | null = typeof indexedDB === "undefined" ? null : indexedDB): Spool {
  let db: Promise<IDBDatabase> | null = null;
  const open = () => (db ??= new Promise<IDBDatabase>((res, rej) => {
    if (!idb) { rej(new Error("this browser keeps no recordings")); return; }
    const r = idb.open(DB, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore("recs", { keyPath: "id" }); r.result.createObjectStore("pieces", { keyPath: ["id", "part", "seq"] }); };
    r.onsuccess = () => {
      // the browser closed it under us (its storage cleared, another tab's newer version): opened again next time
      r.result.onclose = () => { db = null; };
      r.result.onversionchange = () => { r.result.close(); db = null; };
      res(r.result);
    };
    r.onerror = () => { db = null; rej(r.error ?? new Error("the recordings can't be opened")); };
  }));
  const run = async <T>(stores: string[], mode: IDBTransactionMode, f: (tx: IDBTransaction) => IDBRequest<T> | void): Promise<T | undefined> => {
    const tx = (await open()).transaction(stores, mode);
    const req = f(tx);
    return new Promise<T | undefined>((res, rej) => {
      tx.oncomplete = () => res(req ? req.result : undefined);
      tx.onerror = () => rej(tx.error ?? new Error("the recording couldn't be written"));
      tx.onabort = () => rej(tx.error ?? new Error("the recording couldn't be written"));
    });
  };
  const range = (id: string, part?: number) => (part === undefined ? IDBKeyRange.bound([id, 0, 0], [id, Infinity, Infinity]) : IDBKeyRange.bound([id, part, 0], [id, part, Infinity]));
  const pieces = async (id: string, part?: number) => ((await run<Piece[]>(["pieces"], "readonly", (tx) => tx.objectStore("pieces").getAll(range(id, part)))) ?? []);
  return {
    put: async (row) => { await run(["recs"], "readwrite", (tx) => { tx.objectStore("recs").put(row); }); },
    get: async (id) => ((await run<Row | undefined>(["recs"], "readonly", (tx) => tx.objectStore("recs").get(id))) ?? null),
    all: async () => ((await run<Row[]>(["recs"], "readonly", (tx) => tx.objectStore("recs").getAll())) ?? []),
    add: async (id, part, seq, bytes, at) => { await run(["pieces"], "readwrite", (tx) => { tx.objectStore("pieces").put({ id, part, seq, bytes, at } satisfies Piece); }); },
    part: async (id, part) => (await pieces(id, part)).map((p) => p.bytes),
    // a piece at a time (a cursor), never the whole recording in memory: two hours are some 20 MB
    ends: async (id) => {
      const tx = (await open()).transaction(["pieces"], "readonly");
      const out = { parts: 0, seconds: 0, bytes: 0, whole: false, wholeSeconds: 0 };
      return new Promise<typeof out>((res, rej) => {
        const req = tx.objectStore("pieces").openCursor(range(id));
        req.onsuccess = () => {
          const c = req.result;
          if (!c) return;
          const p = c.value as Piece;
          if (p.part === WHOLE) { out.whole = true; out.wholeSeconds = Math.max(out.wholeSeconds, p.at); c.continue(); return; }
          out.parts = Math.max(out.parts, p.part + 1); out.seconds = Math.max(out.seconds, p.at); out.bytes += p.bytes.byteLength;
          c.continue();
        };
        tx.oncomplete = () => res(out);
        tx.onerror = () => rej(tx.error ?? new Error("the recording couldn't be read"));
        tx.onabort = () => rej(tx.error ?? new Error("the recording couldn't be read"));
      });
    },
    drop: async (id) => { await run(["recs", "pieces"], "readwrite", (tx) => { tx.objectStore("recs").delete(id); tx.objectStore("pieces").delete(range(id)); }); },
  };
}
