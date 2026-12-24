// The app's own editor (docs/SIMPLE.md): a new note in a vault, or a note's words and fields changed (a typed record's
// fields, any type, each input shaped by the type's own definition: vault/fields.ts). A shell screen, so the frame
// (which a person's vault can replace) never writes: it only sends the person here. Only the person's own words: never
// an app's own note (settings, frame, theme, pointers) or code, which the note view offers no Edit for either.
import { heldLevel } from "../vault/reach";
import { cleanFolder } from "../vault/folder";
import { canWrite, DRAFT_LATEST, DRAFT_RETURN, isWriteRefusal, needWrite, NeedsWriteError } from "../vault/writeAsk";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { VaultConflictError, type Note } from "@openparachute/surface-client";
import { Bar } from "../ui/Bar";
import { useVault, useVaults } from "../vault/hooks";
import { clientFor, keptClientFor } from "../vault/client";
import { endedWords, signInAgainHref } from "../vault/failure";
import { listVaults, type VaultRecord } from "../vault/store";
import { isAppOwn, isCodeNote, noteHref } from "../vault/notes";
import { formatJsonText, structuredBadge, structuredFormatOf, validateStructured } from "../vault/structured";
import { atFirstEntry } from "../ui/history";
import { fieldChanges, fieldInputs, fieldLabel, fieldProblem, isUploadField, type FieldInput, type FieldSpec } from "../vault/fields";
import { bodyRev } from "../vault/bodyRev";
import { queueWrite } from "../vault/outbox";
import { deviceOutbox, inOrder } from "../vault/outbox/store";
import { going, needsYou, unsent, wantsSignIn, type OutboxBlob, type OutboxItem } from "../vault/outbox/types";
import { outboxHeader, useOutbox } from "../shell/Outbox";
import { EDITOR_DRAFT_PREFIX, newDraftKey, newDraftKeys, RETURN_DRAFT_PREFIX } from "../vault/drafts";
import { bytesOf, strippedFile } from "../applet/stripExif";
import { bareName, extensionFor, FILE_MAX, fileKind, imageDimensions, mediaType, normalizeAttachments, type Attachment } from "../applet/files";
import { vaultDeps } from "../applet/vaultDeps";
import { neverLanded } from "../applet/modules/vault";
import { cappedBytes, formatBytes, openMediaViewer } from "../shell/mediaViewerState";

const pad = (n: number) => String(n).padStart(2, "0");
/** A new note's path, from its first line: plain words, no folder (where Parachute Cloud keeps a person's notes). */
export function pathFromText(text: string, at = new Date()): string {
  const first = (text.split("\n").find((l) => l.trim()) ?? "").replace(/^#+\s*/, "");
  const words = first.replace(/[\u0000-\u001f\\/:*?"<>|#[\]^]/g, " ").replace(/\s+/g, " ").replace(/^[.\s]+/, "").slice(0, 80).trim();
  return words || `Note ${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}-${pad(at.getMinutes())}`;
}
const updatedOf = (n: Note | null) => (n as { updatedAt?: string } | null)?.updatedAt ?? null;
const bodyRevOf = (n: Note | null) => { const r = (n as { body_rev?: unknown } | null)?.body_rev; return typeof r === "string" && r ? r : null; };
const conflictRevOf = (e: VaultConflictError) => {
  if (typeof e.body !== "string") return null;
  try { const r = (JSON.parse(e.body) as { current_body_rev?: unknown }).current_body_rev; return typeof r === "string" && r ? r : null; } catch { return null; }
};
/** The two reads differ only in what an attach moves: the note's stamp and its upload bookkeeping. */
const onlyAttached = (a: Note, b: Note) => {
  const rest = (n: Note) => JSON.stringify([n.content ?? "", n.path ?? null, [...(n.tags ?? [])].sort(), [...((n as { types?: string[] }).types ?? [])].sort(),
    Object.entries((n.metadata ?? {}) as Record<string, unknown>).filter(([k, v]) => !isUploadField(k, v)).sort(([x], [y]) => (x < y ? -1 : 1))]);
  return rest(a) === rest(b);
};

/** Did this offline edit reach the note itself (not saved beside it, or as a new one)? */
const landed = (i: OutboxItem | null) => i?.state === "done" && !i.rescued && !i.copy;
const same = (x: unknown, y: unknown) => JSON.stringify(x ?? null) === JSON.stringify(y ?? null);
/** The offline edits of a note that the editor's words were begun from: the outbox items as they were then, their words
 *  (`body`: the last one's), all their fields, and the version the words were first written on. `sent`: they have
 *  reached the vault. */
type Queued = { ids: string[]; items: OutboxItem[]; bodies: string[]; body: string | null; fields: Record<string, unknown>; base: { updatedAt: string; bodyRev: string | null } | null; sent: boolean };
/** Those waiting for the note, or else those of `ids` (what a kept draft was begun from) that reached the vault since. */
function queuedOn(items: OutboxItem[], vaultKey: string, id: string, ids: string[]): Queued | null {
  const all = items.filter((i) => i.vault.key === vaultKey && i.kind === "change" && i.record === id);
  const open = all.filter((i) => going(i) || i.state === "needs-sign-in");
  // (one kept apart from an earlier edit, `after` it: the words are its own and those since)
  const waiting = open.slice(open.reduce((from, i, n) => (i.after?.some((a) => all.some((e) => e.id === a)) ? n : from), 0));
  const from = waiting.length ? waiting : all.filter((i) => ids.includes(i.id) && landed(i));
  if (!from.length) return null;
  const worded = from.filter((i) => i.payload.body !== undefined);
  const bodies = worded.map((i) => i.payload.body!);
  const at = worded[0]?.payload.base;
  return { ids: from.map((i) => i.id), items: from, bodies, body: bodies.at(-1) ?? null, fields: Object.assign({}, ...from.map((i) => i.payload.fields)) as Record<string, unknown>,
    base: at?.updatedAt ? { updatedAt: at.updatedAt, bodyRev: at.bodyRev ?? null } : null, sent: !waiting.length };
}

/** Fields those edits have been given since (another tab's change laid on them): as `now` has them. */
const newerFields = (q: Queued, now: OutboxItem[]): Record<string, unknown> => Object.fromEntries(now.flatMap((i) => Object.entries(i.payload.fields ?? {}))
  .filter(([k, v]) => !q.items.some((was) => k in (was.payload.fields ?? {}) && same(was.payload.fields![k], v))));
/** What those edits say, kept with a draft begun from them: one changed since isn't what the draft was begun from. */
const saysOf = (q: Queued) => JSON.stringify([q.body, q.fields]);

const compareHref = (vaultKey: string, itemId: string) => `/v/${encodeURIComponent(vaultKey)}/compare/${encodeURIComponent(itemId)}`;

/** True when a save or read failed because the vault couldn't be reached (offline / network / 502-504), not a 4xx or 409. */
function isOfflineError(e: unknown): boolean {
  if (e instanceof VaultConflictError) return false;
  const err = e as { status?: unknown; name?: unknown; message?: unknown } | null;
  if (err?.name === "VaultAuthError") return false;
  if (typeof err?.status === "number") {
    if (err.status >= 400 && err.status < 500) return false;
    if ([0, 502, 503, 504].includes(err.status)) return true;
  }
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  return /\b50[234]\b|failed to fetch|networkerror|network error|offline|timed? ?out|unreachable|load failed/i.test(String(err?.message ?? e));
}

/** Calm plain-English message for a failed note save or read, never exposing raw HTTP paths or status codes (NEW-6). */
export function plainNoteError(e: unknown, action: "save" | "read"): string {
  const err = e as { status?: unknown; message?: unknown } | null;
  const raw = typeof err?.message === "string" ? err.message.trim() : "";
  const matchedStatus = /(?:\bfailed\s*\((\d{3})\)|→\s*(\d{3}))\b/.exec(raw);
  const status = typeof err?.status === "number" && err.status > 0
    ? err.status
    : matchedStatus ? Number(matchedStatus[1] ?? matchedStatus[2]) : null;
  const hasRawHttp = /\b(?:GET|POST|PUT|PATCH|DELETE)\s+(?:https?:\/\/|\/)\S*/i.test(raw) || !!matchedStatus;

  if (status !== null && status >= 500) {
    return action === "save"
      ? "Your Parachute couldn't save this note right now. Your words are still here — try again in a moment."
      : "Your Parachute couldn't load this note right now. Try again in a moment.";
  }
  if (status === 413) return "This note is too large for your vault to save.";
  if (status === 404 || status === 410) return "This note could no longer be found in your vault.";
  if (status === 408 || status === 429) {
    return action === "save"
      ? "Your Parachute is busy right now. Your words are still here — try again in a moment."
      : "Your Parachute is busy right now. Try again in a moment.";
  }
  if (status === 401 || status === 403) {
    return action === "save"
      ? "Your vault didn't allow saving this note."
      : "Your vault didn't allow reading this note.";
  }
  if (hasRawHttp || !raw) {
    return action === "save"
      ? "That couldn't be saved right now. Your words are still here — try again in a moment."
      : "The note couldn't be read right now. Try again in a moment.";
  }
  return raw;
}

type StoredDraft = { text: string; base: string | null; baseRev: string | null; into: string | null; values?: Record<string, string>; queued?: string[]; queuedSays?: string; fromReturn?: boolean; strayAt?: string };

function parseDraft(raw: string | null): StoredDraft | null {
  if (!raw) return null;
  try {
    const d = JSON.parse(raw) as { text?: unknown; base?: unknown; baseRev?: unknown; into?: unknown; values?: unknown; queued?: unknown; queuedSays?: unknown };
    if (typeof d.text !== "string") return null;
    const values = d.values && typeof d.values === "object" && !Array.isArray(d.values)
      ? Object.fromEntries(Object.entries(d.values as Record<string, unknown>).filter(([, v]) => typeof v === "string")) as Record<string, string>
      : undefined;
    return {
      text: d.text,
      base: typeof d.base === "string" ? d.base : null,
      baseRev: typeof d.baseRev === "string" && d.baseRev ? d.baseRev : null,
      into: typeof d.into === "string" ? d.into : null,
      ...(values && Object.keys(values).length ? { values } : {}),
      ...(Array.isArray(d.queued) ? { queued: d.queued.filter((x): x is string => typeof x === "string") } : {}),
      ...(typeof d.queuedSays === "string" ? { queuedSays: d.queuedSays } : {}),
    };
  } catch { return null; }
}

/** Restore either a WriteAsk return draft (sessionStorage) or a durable unsaved draft (localStorage, survives Back/reload),
 *  from the first of `keys` that holds one; it is kept on under `keyFor` the vault it goes into. */
function takeDraft(sessionKey: string, keys: string[], keyFor: (into: string | null) => string): StoredDraft | null {
  try {
    const back = sessionStorage.getItem(DRAFT_RETURN) === sessionKey;
    sessionStorage.removeItem(DRAFT_RETURN);
    const sRaw = sessionStorage.getItem(sessionKey);
    sessionStorage.removeItem(sessionKey);
    if (back && sRaw) {
      const parsed = parseDraft(sRaw);
      if (parsed) {
        // (a copy of these words storage kept under another vault than theirs, when it refused a move: cleared with them)
        const stray = keys.find((k) => { const d = k !== keyFor(parsed.into) ? parseDraft(localStorage.getItem(k)) : null; return d?.into === parsed.into && d.text === parsed.text; });
        return { ...parsed, fromReturn: true, ...(stray ? { strayAt: stray } : {}) };
      }
    }
  } catch { /* ignore */ }
  try {
    for (const k of keys) {
      const raw = localStorage.getItem(k), found = parseDraft(raw);
      if (!raw || !found) continue;
      const at = keyFor(found.into);
      // (no room for the move: it stays where it was, and comes back all the same)
      if (at !== k) { try { localStorage.setItem(at, raw); localStorage.removeItem(k); } catch { return { ...found, strayAt: k }; } }
      return found;
    }
  } catch { /* no storage */ }
  return null;
}

/** `false`: storage refused the durable copy. */
function keepDraft(sessionKey: string, durableKey: string, text: string, base: string | null, baseRev: string | null, into: string, values: Record<string, string> = {}, queued: Queued | null = null): boolean {
  const payload = JSON.stringify({ text, base, ...(baseRev ? { baseRev } : {}), into, ...(Object.keys(values).length ? { values } : {}), ...(queued ? { queued: queued.ids, queuedSays: saysOf(queued) } : {}) });
  try { sessionStorage.setItem(sessionKey, payload); sessionStorage.setItem(DRAFT_LATEST, sessionKey); } catch { /* this screen only */ }
  try { localStorage.setItem(durableKey, payload); return true; } catch { return false; }
}
/** A picked file that couldn't go with its note: that note (queued offline: its outbox item; else as saved), and why. */
type Leftover = { file: File; vault: string; item?: string; on?: { id: string; path: string | null }; name: string; why: string };

/** How long a save waits for a send under way. */
const SEND_WAIT_MS = 3000;
const leavingForHub = () => { try { return !!sessionStorage.getItem(DRAFT_RETURN); } catch { return false; } };

export default function NoteEdit() {
  const { vault: key, id } = useParams();
  const rec = useVault(key);
  const vaults = useVaults();
  const nav = useNavigate();
  const outboxItems = useOutbox();
  const isNew = id === undefined;
  // a new note in a folder (New vault's "Just me, for a topic" starts a folder: T-476): the folder's plain name
  const [params] = useSearchParams();
  const folder = isNew ? cleanFolder(params.get("folder") ?? "") ?? "" : "";
  const [note, setNote] = useState<Note | null>(null);
  // durable draft: kept in localStorage until the person saves or explicitly discards it (Back/reload never drops words),
  // and mirrored to sessionStorage while WriteAsk leaves for the hub
  const draftKey = `${RETURN_DRAFT_PREFIX}${key ?? ""}:${id ?? "new"}`;
  // (a new note's, per folder it was begun in: words begun in one folder never come back into another)
  // (kept with the vault it goes into, so signing out of that one is what asks about it: vault/drafts.ts)
  const durableFor = (into: string | null) => (isNew ? newDraftKey(into && listVaults().some((v) => v.key === into) ? into : key ?? "", folder, key ?? "") : `${EDITOR_DRAFT_PREFIX}${key ?? ""}:${id}`);
  const [draft] = useState(() => takeDraft(draftKey, isNew ? newDraftKeys(folder, key ?? "") : [durableFor(null)], durableFor));
  const [restored, setRestored] = useState(() => !!draft && !draft.fromReturn && (isNew ? !!draft.text.trim() : true));
  const [text, setTextNow] = useState(draft?.text ?? "");
  // the version the person's words were written against: the conflict check is against it, not a later read
  const base = useRef<string | null>(draft?.base ?? null);
  const baseRev = useRef<string | null>(draft?.baseRev ?? null);
  const intoRef = useRef<string>(draft?.into ?? key ?? "");
  const valuesRef = useRef<Record<string, string>>(draft?.values ?? {});
  // the offline edits these words were begun from (waiting to go when the note was opened)
  const queued = useRef<Queued | null>(null);
  // those waiting that a kept draft was not begun from: left to go by themselves, and what Discard draft goes back to
  const passedBy = useRef<Queued | null>(null);
  // the note's fields as it was opened
  const opened = useRef<Record<string, unknown>>({});
  /** The note's fields as the editor shows them: with what those edits change. */
  const shownMeta = (n: Note): Record<string, unknown> => ({ ...(n.metadata as Record<string, unknown> | null), ...queued.current?.fields });
  const textRef = useRef<string>(draft?.text ?? "");
  textRef.current = text;
  // where a new note's words are kept while storage refuses them a place under the vault they now go into: the one they
  // were under before the move, saying where they go (moved there when read again)
  const strayAt = useRef<string | null>(draft?.strayAt ?? null);
  const dropDraft = () => {
    try { sessionStorage.removeItem(draftKey); } catch { /* nothing kept */ }
    try { localStorage.removeItem(durableFor(intoRef.current)); } catch { /* nothing kept */ }
    if (strayAt.current) { try { localStorage.removeItem(strayAt.current); } catch { /* nothing kept */ } strayAt.current = null; }
  };
  /** `false`: storage refused the durable copy. */
  const syncDraft = (nextText: string, nextInto: string, nextValues: Record<string, string>): boolean => {
    if (isNew && !nextText && !Object.keys(nextValues).length) { dropDraft(); return true; }
    const at = durableFor(nextInto), keep = (k: string) => keepDraft(draftKey, k, nextText, base.current, baseRev.current, nextInto, nextValues, queued.current);
    if (keep(at)) {
      if (strayAt.current && strayAt.current !== at) { try { localStorage.removeItem(strayAt.current); } catch { /* left there */ } }
      strayAt.current = null;
      return true;
    }
    return !!strayAt.current && keep(strayAt.current);
  };
  const setText = (t: string) => { setTextNow(t); textRef.current = t; syncDraft(t, intoRef.current, valuesRef.current); };
  useEffect(() => () => { if (!leavingForHub()) { try { sessionStorage.removeItem(draftKey); } catch { /* nothing kept */ } } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // the vault a new note goes into, kept with the draft: back from the hub, it is the one the person chose
  const [into, setIntoNow] = useState(draft?.into ?? key ?? "");
  const setInto = (v: string) => {
    const was = durableFor(intoRef.current);
    intoRef.current = v; setIntoNow(v);
    // (the new copy first, the old one gone only once it is kept: until then the words stay where they were)
    if (was !== durableFor(v)) strayAt.current ??= was;
    syncDraft(textRef.current, v, valuesRef.current);
  };
  const [state, setState] = useState<"loading" | "ready" | "saving" | "error">(isNew ? "ready" : "loading");
  // (a new note saved whose files couldn't all go on: its editor says so, for the person to attach again)
  const attachFailed = (useLocation().state as { attachFailed?: unknown } | null)?.attachFailed;
  const [error, setError] = useState(typeof attachFailed === "string" ? attachFailed : "");
  const [queuedId, setQueuedId] = useState<string | null>(null);
  // a structured record's words that don't parse (.csv, .yaml, .json): said apart from a save's error, and gone as they change
  const [parseIssue, setParseIssue] = useState("");
  const [endedRec, setEndedRec] = useState<VaultRecord | null>(null);
  // the note changed elsewhere (an AI, another device, a transcript) since it was opened: the person's text stays, and they choose.
  // `conflictAt` / `conflictRev`: as the hub said (Keep mine works with them even if their version can't be read)
  const [theirs, setTheirs] = useState<Note | null>(null);
  const [conflictAt, setConflictAt] = useState<string | null>(null);
  const [conflictRev, setConflictRev] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // a big file going up in pieces stops when the editor is left
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // pending files picked for a new note before Save, and existing/queued attachments for an existing note
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  // files that couldn't go with a note queued offline: kept here, each with the note it is for
  const [leftovers, setLeftovers] = useState<Leftover[]>([]);
  // (a File can't be kept with the words: leaving the page while some are picked asks first)
  const holdsFiles = isNew && pendingFiles.length + leftovers.length > 0;
  useEffect(() => {
    if (!holdsFiles) return;
    const ask = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true; };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [holdsFiles]);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [attaching, setAttaching] = useState(false);
  const [attachStatus, setAttachStatus] = useState("");
  const [attachTick, setAttachTick] = useState(0);
  // the record's fields: the inputs (from its types' definitions and what it holds) and what the person typed
  const [fields, setFields] = useState<FieldInput[]>([]);
  const [fieldsRead, setFieldsRead] = useState(isNew);
  // a type of the record's whose definition couldn't be read (offline): a field only it declares has no input
  const [typesMissed, setTypesMissed] = useState(false);
  const [values, setValuesNow] = useState<Record<string, string>>(draft?.values ?? {});
  const setValues = (updater: (was: Record<string, string>) => Record<string, string>) => {
    setParseIssue("");
    setValuesNow((was) => {
      const next = updater(was);
      valuesRef.current = next;
      syncDraft(textRef.current, intoRef.current, next);
      return next;
    });
  };
  // the types' field definitions, kept to rebuild the inputs from their version on "Use theirs"
  const declaredRef = useRef<Record<string, FieldSpec>>({});

  // queued outbox items for this note (waiting / needs-sign-in / rejected edit indicator & conflict copy notice)
  const pendingChange = !isNew && rec && id
    // (one that needs the person first: what was written after it waits behind it)
    ? ((mine) => { const last = mine.map((i) => i.kind).lastIndexOf("change"); return last < 0 ? mine.find((i) => i.kind === "create" && needsYou(i)) ?? null : mine.slice(0, last).find(needsYou) ?? mine[last]!; })(
        outboxItems.filter((i) => i.vault.key === rec.key && i.record === id && unsent(i) && i.state !== "conflict"))
    : null;
  const queuedNewItem = isNew && queuedId
    ? outboxItems.find((i) => i.id === queuedId) ?? null
    : null;
  // the new note just queued, once the outbox has shown it: gone from it after (discarded in the sheet, or sent and
  // let go), nothing is said of it any more
  const queuedSeen = useRef(false);
  useEffect(() => {
    if (!queuedId) { queuedSeen.current = false; return; }
    if (queuedNewItem) queuedSeen.current = true;
    else if (queuedSeen.current) { queuedSeen.current = false; setQueuedId(null); }
  }, [queuedId, !!queuedNewItem]);
  const conflictItem = !isNew && rec && id
    ? outboxItems.find((i) => i.vault.key === rec.key && i.state === "conflict" && i.copy?.of === id) ?? null
    : null;
  const queuedAttachments: Attachment[] = !isNew && rec && id
    ? outboxItems
        .filter((i) => i.vault.key === rec.key && i.kind === "attach" && i.record === id && (going(i) || wantsSignIn(i)))
        .flatMap((i): Attachment[] => {
          const b = (i.blobs ?? []).find((x): x is Extract<OutboxBlob, { key: string }> => "key" in x);
          if (!b) return [];
          const fallback = `${b.type.startsWith("audio/") ? "voice" : "file"}${extensionFor(b.type) ? `.${extensionFor(b.type)}` : ""}`;
          const name = b.name ? bareName(b.name) : fallback;
          return [{
            id: null,
            path: "",
            name,
            type: b.type,
            kind: fileKind({ mimeType: b.type, name }),
            size: b.size,
            embed: "",
            recordId: id,
            ...(b.width !== undefined ? { width: b.width } : {}),
            ...(b.height !== undefined ? { height: b.height } : {}),
            waiting: true,
            queuedId: i.id,
            ...(i.state === "needs-sign-in" ? { waitingOn: "sign-in" as const } : {}),
          }];
        })
    : [];
  const allAttachments = [...attachments, ...queuedAttachments];
  // (a file attached while offline and sent since: the hub's list is read again as its outbox item moves on)
  const attachSending = !isNew && rec && id
    ? outboxItems.filter((i) => i.vault.key === rec.key && i.kind === "attach" && i.record === id).map((i) => `${i.id}:${i.state}`).join(" ")
    : "";

  useEffect(() => {
    if (isNew || !rec || !note) return;
    let live = true;
    void clientFor(rec).listAttachments(note.id).then(
      (list) => {
        if (!live) return;
        const raw = Array.isArray(list) ? list : [];
        setAttachments(normalizeAttachments(raw, { id: note.id, metadata: (note.metadata ?? null) as Record<string, unknown> | null }));
      },
      () => { /* offline: queued attachments still show */ },
    );
    return () => { live = false; };
  }, [isNew, rec?.key, note?.id, attachTick, attachSending]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (isNew || !rec || !id) return;
    let live = true;
    const readNote = () => clientFor(rec).getNote(id).catch((e: unknown) => {
      if (isOfflineError(e)) return keptClientFor(rec).getNote(id).catch(() => { throw e; });
      throw e;
    });
    // (what is queued for it is read once the outbox has read the disk: a restart shows the words waiting to go, never
    // the older ones, so the next save can't put back what an earlier offline save changed)
    const store = deviceOutbox();
    Promise.all([readNote(), store.ready().catch(() => {})]).then(([n]) => {
      if (!live) return;
      if (!n) { setState("error"); setError("There's no such note."); return; }
      if (isCodeNote(n) || isAppOwn(n)) { setState("error"); setError("This note is the app's own, or code: it isn't changed here."); return; }
      const noteText = n.content ?? "";
      // an offline edit waiting to go: the editor goes on from it, against the version it was written on
      const q = queuedOn(store.all(), rec.key, id, draft?.queued ?? []);
      // (a kept draft goes on from it only when begun from it as it is now: else it stays its own words on its own
      // version, and an edit the person hasn't seen here is never replaced by them)
      const begun = !!draft && !!q && q.ids.every((x) => draft.queued?.includes(x)) && draft.queuedSays === saysOf(q);
      // (one that says only what the vault holds is no draft)
      const kept = draft && (begun || draft.text !== noteText || Object.keys(draft.values ?? {}).length > 0) ? draft : null;
      queued.current = q && !q.sent && (!kept || begun) ? q : null;
      passedBy.current = q && !q.sent && kept && !begun ? q : null;
      const startText = queued.current?.body ?? noteText;
      const now = () => { base.current = updatedOf(n); baseRev.current = bodyRevOf(n); };
      if (queued.current?.base) { base.current = queued.current.base.updatedAt; baseRev.current = queued.current.base.bodyRev; }
      // (a kept draft begun from one that has reached the vault since, unchanged there: the note is what it was begun from)
      else if (!kept || (begun && ((q.body !== null ? q.body === noteText : !!kept.baseRev && bodyRevOf(n) === kept.baseRev) && Object.entries(q.fields).every(([k, v]) => same(v, (n.metadata as Record<string, unknown> | null)?.[k]))))) now();
      const hasDraftDiff = !!kept && (kept.text !== startText || Object.keys(kept.values ?? {}).length > 0);
      if (hasDraftDiff) {
        // (a draft with no version of its own takes this one whole: never this body's revision on an older stamp)
        if (!base.current) now();
        setTextNow(draft!.text);
        textRef.current = draft!.text;
        if (!draft!.fromReturn) setRestored(true);
      } else {
        if (draft) dropDraft();
        setRestored(false);
        if (!queued.current?.base) now();
        setTextNow(startText);
        textRef.current = startText;
      }
      opened.current = (n.metadata ?? {}) as Record<string, unknown>;
      setNote(n); setState("ready");
      // its types' field definitions (the vault's own), so each field gets the right input; a type that can't be read
      // leaves its fields as plain text
      const types = ((n as { types?: string[] }).types ?? n.tags ?? []).slice(0, 6);
      const c = clientFor(rec);
      void Promise.all(types.map((t) => c.getTag(t).catch(() => null))).then((defs) => {
        if (!live) return;
        const declared: Record<string, FieldSpec> = {};
        for (const d of defs) for (const [k, v] of Object.entries((d as { fields?: Record<string, FieldSpec> } | null)?.fields ?? {})) declared[k] ??= v;
        declaredRef.current = declared;
        setTypesMissed(defs.some((d) => !d));
        setFields(fieldInputs(shownMeta(n), declared)); setFieldsRead(true);
      });
    }, (e: unknown) => { if (live) { const ended = endedWords(rec, e); setEndedRec(ended ? rec : null); setState("error"); setError(ended ?? plainNoteError(e, "read")); } });
    return () => { live = false; };
  }, [rec?.key, id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (state === "ready") box.current?.focus(); }, [state]);

  // any vault this device reads takes a new note: one it may only read asks first (vault/reach.ts, the shell's WriteAsk)
  const writable = vaults;
  const target = writable.find((v) => v.key === into) ?? rec ?? null;
  // (field values kept in a draft are typed by the fields' kinds: a save waits until those are read, never drops them)
  const fieldsWait = !fieldsRead && Object.keys(values).length > 0;
  const asksFirst = !!target && heldLevel(target) !== "write";
  const fmt = !isNew && note ? structuredFormatOf(note) : null;
  const formatJson = () => {
    if (fmt !== "json") return;
    const res = formatJsonText(text);
    if (!res.ok) { setParseIssue(`Invalid JSON — ${res.error}`); return; }
    setParseIssue("");
    setText(res.formatted);
  };

  /** Attach one File onto an existing record in `v`, queueing offline in the outbox when unreachable. */
  async function attachOneFile(v: VaultRecord, recordId: string, recordPath: string | null, chosen: File, after: string[] = []): Promise<"sent" | "queued"> {
    // a photo goes without where and when it was taken, as from the Attach sheet (T-765)
    const file = await strippedFile(chosen);
    const cleanName = bareName(file.name);
    const type = mediaType(file.type) ?? "application/octet-stream";
    const stageOffline = async (): Promise<"queued"> => {
      if (file.size > FILE_MAX) throw new Error(`${cleanName} is over ${Math.round(FILE_MAX / (1024 * 1024))} MB and can't be queued offline.`);
      const bytes = await bytesOf(file);
      if (!bytes.byteLength) throw new Error(`${cleanName} is empty.`);
      const kind = fileKind({ mimeType: type, name: cleanName, bytes });
      const dims = kind === "image" ? imageDimensions(bytes) : null;
      await queueWrite(v, { kind: "shell", name: "Parachute" }, {
        kind: "attach",
        record: recordId,
        after,
        payload: recordPath ? { path: recordPath } : {},
        staged: [{ key: "file", bytes, type, name: cleanName, ...(dims ? { width: dims.width, height: dims.height } : {}) }],
      });
      return "queued";
    };
    if (after.length > 0 || (typeof navigator !== "undefined" && navigator.onLine === false)) return stageOffline();
    const deps = vaultDeps(clientFor(v), keptClientFor(v));
    try {
      if (file.size <= FILE_MAX) {
        const bytes = await bytesOf(file);
        if (!bytes.byteLength) throw new Error(`${cleanName} is empty.`);
        const kind = fileKind({ mimeType: type, name: cleanName, bytes });
        const dims = kind === "image" ? imageDimensions(bytes) : null;
        await deps.attach!(recordId, bytes, type, false, { name: cleanName, ...(dims ? { width: dims.width, height: dims.height } : {}) });
      } else {
        await deps.upload!(recordId, { name: cleanName, type, size: file.size, file }, () => {}, () => !mounted.current);
      }
      return "sent";
    } catch (e) {
      // (only a send that never reached the hub is kept to send again: after a 504 it may have landed, and twice is worse)
      if (!isWriteRefusal(e, v.vault) && !(e instanceof NeedsWriteError) && neverLanded(e)) return stageOffline();
      throw e;
    }
  }

  /** A new note's picked files onto it once it is made: those that couldn't go, and why. */
  async function attachPending(v: VaultRecord, recordId: string, recordPath: string | null, after: string[]): Promise<{ file: File; why: string }[]> {
    const failed: { file: File; why: string }[] = [];
    for (const file of pendingFiles) {
      try { await attachOneFile(v, recordId, recordPath, file, after); }
      catch (e) { failed.push({ file, why: e instanceof Error ? e.message : "it failed" }); }
    }
    return failed;
  }

  /** A file that couldn't go with a note queued offline, tried again: onto that note, wherever it has got to since. */
  async function attachLeftover(l: Leftover) {
    const v = vaults.find((x) => x.key === l.vault), item = l.item ? deviceOutbox().get(l.item) : null;
    setAttachStatus(""); setAttaching(true);
    try {
      if (!v || !(item || l.on)) throw new Error("That note isn't on this device any more.");
      const how = !item ? await attachOneFile(v, l.on!.id, l.on!.path, l.file) : unsent(item) ? await attachOneFile(v, item.record, item.payload.path ?? null, l.file, [item.id])
        : await attachOneFile(v, item.result?.id ?? item.record, item.result?.path ?? null, l.file);
      setLeftovers((was) => was.filter((x) => x !== l));
      setAttachStatus(how === "sent" ? `Attached to “${l.name}”.` : `Kept to send with “${l.name}”.`);
    } catch (e) {
      const why = e instanceof Error ? e.message : "it failed";
      setLeftovers((was) => was.map((x) => (x === l ? { ...l, why } : x)));
    } finally { setAttaching(false); }
  }

  async function onPickFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (!picked.length || !target) return;
    setError("");
    setAttachStatus("");
    if (isNew) {
      setPendingFiles((was) => [...was, ...picked]);
      return;
    }
    if (!note) return;
    setAttaching(true);
    let sent = 0, queued = 0;
    try {
      if (!canWrite(target.key)) needWrite(target.key);
      for (const f of picked) {
        const how = await attachOneFile(target, note.id, note.path ?? null, f);
        if (how === "queued") queued++; else sent++;
      }
      if (sent > 0) {
        // the hub's attach (and a big file's `upload` record) moves the note's updated_at, not its words: the next save
        // is judged against the note as it is now, so the person's own attachment is never a "changed since" conflict
        const fresh = await clientFor(target).getNote(note.id).catch(() => null);
        if (fresh) {
          // (only when nothing else moved: a field someone changed meanwhile is still a change since)
          if (base.current === updatedOf(note) && onlyAttached(note, fresh)) base.current = updatedOf(fresh);
          setNote(fresh);
        }
        setAttachTick((n) => n + 1);
      }
      if (queued > 0 && !sent) setAttachStatus(queued === 1 ? "Kept attachment to send when your vault can be reached." : `Kept ${queued} attachments to send when your vault can be reached.`);
      else if (sent > 0 && !queued) setAttachStatus(sent === 1 ? "Attached." : `Attached ${sent} files.`);
      else if (sent > 0 && queued > 0) setAttachStatus(`Attached ${sent}, kept ${queued} to send later.`);
    } catch (err) {
      const ended = endedWords(target, err);
      setEndedRec(ended ? target : null);
      setError(ended ?? (err instanceof Error ? err.message : "That file couldn't be attached."));
    } finally {
      setAttaching(false);
    }
  }

  function openAttachment(att: Attachment) {
    if (!rec || !note || !att.path || (att.parts ?? 0) > 1) return;
    // (a file in several pieces is opened from Vault, which reads it whole)
    const synced = allAttachments.filter((a) => !!a.path && (a.parts ?? 0) <= 1);
    const idx = Math.max(0, synced.findIndex((a) => a.path === att.path));
    const c = clientFor(rec);
    openMediaViewer({
      vault: rec.key,
      index: idx,
      items: synced.map((a) => ({
        vault: rec.key,
        recordId: note.id,
        attachment: a,
        fetchBytes: async () => {
          const blob = await c.fetchAttachmentBlob(`/api/storage/${a.path.split("/").map(encodeURIComponent).join("/")}`);
          return { type: blob.type || a.type || "application/octet-stream", bytes: await cappedBytes(blob) };
        },
      })),
    });
  }

  /** Run `f` with the outbox not sending, so an offline edit doesn't go while a save takes its place. A send under way
   *  is given a moment to finish; past that (a long upload) `f` runs beside it, and the edit then goes as a copy at worst. */
  async function holdingSend(f: () => Promise<void>) {
    const store = deviceOutbox();
    let late = false, giveUp: ReturnType<typeof setTimeout> | undefined;
    const waited = new Promise<"late">((ok) => { giveUp = setTimeout(() => { late = true; ok("late"); }, SEND_WAIT_MS); });
    const held = store.backend.exclusive(async () => { if (late) return; clearTimeout(giveUp); await store.reload().catch(() => {}); await f(); });
    if (await Promise.race([held, waited]) === "late") { held.catch(() => {}); await f(); }
  }
  /** The offline edits a save (or Use theirs) took the place of go: else they'd be sent after it, over it or as a copy
   *  beside it. One with other words by now (another tab's, laid on it) stays, and so do types, tags and newer fields it
   *  changes, on the version they now follow (`base`: a later offline edit is laid on it). `own`: the fields the
   *  person set in this save, which are the newest. */
  async function dropQueued(q: Queued, base: { updatedAt: string; bodyRev: string | null } | null, own: Record<string, unknown> = {}) {
    const store = deviceOutbox();
    for (const id of q.ids) {
      const i = store.get(id);
      if (!i || !(going(i) || i.state === "needs-sign-in") || (i.payload.body !== undefined && !q.bodies.includes(i.payload.body))) continue;
      const { path, types, tags } = i.payload;
      const newer = Object.entries(newerFields(q, [i])).filter(([k]) => !(k in own));
      const fields = newer.length ? { fields: Object.fromEntries(newer) } : null;
      // (what the disk refuses stays queued: at worst a copy beside the note, never words lost)
      await (types || tags || fields ? store.put({ ...i, payload: { ...(path ? { path } : {}), ...fields, ...(types ? { types } : {}), ...(tags ? { tags } : {}), ...(base ? { base } : {}) } }) : store.drop(id)).catch(() => {});
    }
  }
  /** Keep mine: the revision of the words being replaced, as the hub said or made from them; null when they can't be read. */
  async function revToReplace(): Promise<string | null> {
    const said = bodyRevOf(theirs) ?? conflictRev;
    if (said || !target || !note) return said;
    const cur = theirs ?? await clientFor(target).getNote(note.id).catch(() => null);
    // (moved again since the hub said so: its stamp refuses this save, and the choice is asked again)
    return typeof cur?.content === "string" && (theirs || updatedOf(cur) === conflictAt) ? bodyRev(cur.content) : null;
  }

  async function save(force = false) {
    if (!target || state === "saving" || fieldsWait) return;
    if (fmt) {
      const check = validateStructured(fmt, text);
      // (a save's earlier failure goes: this one is the words; a conflict's choice and an ended sign-in's way back stay)
      if (!check.ok) { setParseIssue(check.error); if (!theirs && !conflictAt && !conflictRev && !endedRec) setError(""); return; }
      setParseIssue("");
    }
    const typo = fieldProblem(fields, values);
    if (typo) { setParseIssue(typo); return; }
    // (a draft's value for a field the note doesn't hold, its type unread: it has no input, so saving would drop it)
    const unshown = typesMissed ? Object.keys(values).filter((k) => values[k].trim() && !fields.some((f) => f.name === k)) : [];
    if (unshown.length) {
      setParseIssue(`Your draft sets ${unshown.map(fieldLabel).join(", ")}, but the note's type couldn't be read just now, so it can't be saved yet. Your draft is kept: open the note again when your vault can be reached.`);
      return;
    }
    setState("saving"); setError(""); setEndedRec(null); setQueuedId(null); setAttachStatus("");
    const c = clientFor(target);
    const seedTitle = text.trim() ? text : (pendingFiles[0]?.name.replace(/\.[A-Za-z0-9]{1,8}$/, "") || "");
    const queueNew = async () => {
      const basePath = `${folder ? `${folder}/` : ""}${pathFromText(seedTitle)}`;
      const made = await queueWrite(target, { kind: "shell", name: "Parachute" }, { kind: "create", payload: { path: basePath, body: text, naming: "time" } });
      const failed = await attachPending(target, made.id, basePath, [made.id]);
      dropDraft();
      setRestored(false);
      setTextNow("");
      textRef.current = "";
      setPendingFiles([]);
      setQueuedId(made.id);
      setState("ready");
      // (the note isn't in the vault yet, so it has no editor to go to: its files wait here, each with the note it is for)
      if (failed.length) setLeftovers((was) => [...was, ...failed.map((f) => ({ ...f, vault: target.key, item: made.id, name: pathFromText(seedTitle) }))]);
    };
    const queueEdit = async () => {
      const at = base.current ?? updatedOf(note);
      const own = fieldChanges(fields, values);
      const q = queued.current;
      const put = async () => {
        // begun from offline edits, some of which may have reached the vault meanwhile: written on the last words that
        // did, not on the older ones (several may go as one, the first: the others are then gone from the outbox)
        const now = (q?.ids ?? []).flatMap((x) => deviceOutbox().get(x) ?? []);
        const there = now.filter((i) => landed(i) && i.payload.body !== undefined).at(-1)?.payload.body;
        // (words laid on them elsewhere, never seen here, aren't what these were written on)
        const rev = there !== undefined && q!.bodies.includes(there) ? await bodyRev(there) : baseRev.current;
        const left = now.filter((i) => !landed(i)), newer = q ? newerFields(q, left) : {};
        const waits = Object.entries(Object.assign({}, ...left.map((i) => i.payload.fields)) as Record<string, unknown>);
        // (behind any edit waiting that these words weren't begun from, never laid over it: two that clash end as a copy,
        // and a field one of them set since stays as it set it)
        const others = deviceOutbox().all().filter((i) => i.vault.key === target.key && i.kind === "change" && i.record === note!.id && (going(i) || i.state === "needs-sign-in") && !q?.ids.includes(i.id));
        const last = q?.items.at(-1);
        for (const i of others) if (last && inOrder(last, i) < 0) Object.assign(newer, i.payload.fields);
        const changed = { ...Object.fromEntries(waits.filter(([k]) => !(k in newer))), ...own };
        const after = others.map((i) => i.id);
        const on = { updatedAt: at ?? "", bodyRev: rev };
        await queueWrite(target, { kind: "shell", name: "Parachute" }, {
          kind: "change",
          record: note!.id,
          ...(after.length ? { after } : {}),
          payload: {
            path: note!.path ?? undefined,
            body: text,
            ...(Object.keys(changed).length ? { fields: changed } : {}),
            base: on,
          },
        });
        if (q) await dropQueued(q, on, own);
      };
      await (q ? holdingSend(put) : put());
      dropDraft();
      setRestored(false);
      // back to the note, as a save that reached the vault does (its waiting line says it is kept): staying here would
      // write the next words over the version this one was written on
      if (atFirstEntry()) nav(noteHref(target.key, note!.id), { replace: true }); else nav(-1);
    };
    try {
      // a vault this device may only read: the write ask, offline as online (the vault client asks only when it sends)
      if (!canWrite(target.key)) needWrite(target.key);
      if (isNew) {
        if (typeof navigator !== "undefined" && navigator.onLine === false) { await queueNew(); return; }
        const basePath = `${folder ? `${folder}/` : ""}${pathFromText(seedTitle)}`;
        // a note already at that path: the next free name
        let made: Note | null = null;
        for (let n = 1; !made; n++) {
          try { made = await c.createNote({ path: n === 1 ? basePath : `${basePath} ${n}`, content: text }); }
          catch (e) { if (!(e instanceof VaultConflictError) || n >= 20) throw e; }
        }
        // the note is made: its files go onto it, and one that can't is said on its editor, never a second note
        const failed = await attachPending(target, made.id, made.path ?? basePath, []);
        dropDraft();
        setPendingFiles([]);
        // files of an earlier note still wait here for the person: stay with them
        if (leftovers.length) {
          const name = pathFromText(seedTitle), on = { id: made.id, path: made.path ?? null };
          setTextNow(""); textRef.current = ""; setRestored(false); setState("ready");
          setAttachStatus(`“${name}” is saved.`);
          if (failed.length) setLeftovers((was) => [...was, ...failed.map((f) => ({ ...f, vault: target.key, on, name }))]);
        }
        else if (failed.length) nav(`/v/${encodeURIComponent(target.key)}/n/${encodeURIComponent(made.id)}/edit`, { replace: true, state: {
          attachFailed: `The note is saved, but ${failed.length === 1 ? "a file" : `${failed.length} files`} couldn't be attached (${failed.map((f) => `${bareName(f.file.name)}: ${f.why}`).join("; ")}). Attach again here.` } });
        else nav(noteHref(target.key, made.id), { replace: true });
        return;
      }
      if (!force && typeof navigator !== "undefined" && navigator.onLine === false) { await queueEdit(); return; }
      const at = force ? (updatedOf(theirs) ?? conflictAt ?? base.current ?? updatedOf(note)) : base.current ?? updatedOf(note);
      const rev = force ? await revToReplace() : baseRev.current;
      const own = fieldChanges(fields, values);
      const send = (over: string | null, overRev: string | null, changed: Record<string, unknown>) => c.updateNote(note!.id, {
        content: text,
        ...(Object.keys(changed).length ? { metadata: changed } : {}),
        ...(over ? { if_updated_at: over } : {}),
        ...(overRev ? { if_body_rev: overRev } : {}),
      } as Parameters<typeof c.updateNote>[1]);
      const q = queued.current;
      if (!q) await send(at, rev, own);
      // begun from an offline edit: this save takes its place
      else await holdingSend(async () => {
        const changed = { ...q.fields, ...own };
        let saved: Note;
        try { saved = await send(at, rev, changed); } catch (e) {
          // the note may have moved only by that edit reaching the vault, which is no one else's change
          const cur = !force && e instanceof VaultConflictError ? await c.getNote(note!.id).catch(() => null) : null;
          const now = (cur?.metadata ?? {}) as Record<string, unknown>, was = opened.current;
          // (or by a field or a file before it was opened here, its words still those the edit was written on)
          const curRev = cur ? bodyRevOf(cur) ?? await bodyRev(cur.content ?? "") : null;
          // the fields that edit has put there: any value but the one these words were begun from is a change since
          const went = q.ids.flatMap((x) => deviceOutbox().get(x) ?? []).filter(landed);
          const there = went.filter((i) => i.payload.body !== undefined).at(-1)?.payload.body;
          const itsWords = q.bodies.includes(cur?.content ?? "") && (there === undefined || cur?.content === there), asWritten = there === undefined && !!curRev && curRev === baseRev.current;
          const seen: Record<string, unknown> = Object.assign({}, ...q.items.filter((i) => { const x = deviceOutbox().get(i.id); return !x || landed(x) || !went.length; }).map((i) => i.payload.fields));
          const put: Record<string, unknown> = went.length ? Object.assign({}, ...went.map((i) => i.payload.fields)) : itsWords && !asWritten ? q.fields : {};
          if (!cur || !(itsWords || asWritten) || !Object.keys(changed).every((k) => (k in put ? same(now[k], seen[k]) : same(now[k], was[k]) || (k in q.fields && same(now[k], q.fields[k]))))) throw e;
          saved = await send(updatedOf(cur), curRev, changed);
        }
        await dropQueued(q, { updatedAt: updatedOf(saved) ?? "", bodyRev: await bodyRev(text) }, own);
      });
      dropDraft();
      setRestored(false);
      // back to the note the person came from (it reads itself again), so Back after it doesn't show it twice
      if (atFirstEntry()) nav(noteHref(target.key, note!.id), { replace: true }); else nav(-1);
    } catch (e) {
      if (e instanceof VaultConflictError && !isNew) {
        setConflictAt(e.currentUpdatedAt);
        setConflictRev(conflictRevOf(e));
        setTheirs(null);
        try { setTheirs(await c.getNote(note!.id)); } catch { /* Keep mine still works, from when the hub said it changed */ }
        setState("ready"); setError("This note changed since you opened it (an AI or another device wrote to it).");
        return;
      }
      const ended = endedWords(target, e);
      // (a vault this device may only read refuses before anything is sent: that is the write ask's, never "offline")
      if (!ended && !force && !isWriteRefusal(e, target.vault) && !(e instanceof NeedsWriteError) && isOfflineError(e)) {
        try {
          if (isNew) await queueNew(); else await queueEdit();
          return;
        } catch (qe) {
          setState("ready"); setError(qe instanceof Error ? qe.message : "That couldn't be kept for later.");
          return;
        }
      }
      setEndedRec(ended ? target : null);
      setState("ready"); setError(ended ?? plainNoteError(e, "save"));
    }
  }

  const discardDraft = () => {
    dropDraft();
    setRestored(false);
    setParseIssue("");
    if (passedBy.current && note) {
      queued.current = passedBy.current; passedBy.current = null;
      setFields(fieldInputs(shownMeta(note), declaredRef.current));
    }
    const q = queued.current;
    const resetText = isNew ? "" : (q?.body ?? note?.content ?? "");
    setTextNow(resetText);
    textRef.current = resetText;
    valuesRef.current = {};
    setValuesNow({});
    if (!isNew && note) { base.current = q?.base?.updatedAt ?? updatedOf(note); baseRev.current = q?.base ? q.base.bodyRev : bodyRevOf(note); }
  };
  const useTheirs = (n: Note) => {
    const q = queued.current;
    queued.current = null;
    if (q) void holdingSend(() => dropQueued(q, { updatedAt: updatedOf(n) ?? "", bodyRev: bodyRevOf(n) }));
    base.current = updatedOf(n); baseRev.current = bodyRevOf(n);
    setNote(n); dropDraft(); setRestored(false);
    setTextNow(n.content ?? ""); textRef.current = n.content ?? "";
    setFields(fieldInputs(n.metadata, declaredRef.current)); valuesRef.current = {}; setValuesNow({});
    setTheirs(null); setConflictAt(null); setConflictRev(null); setError(""); setParseIssue("");
  };

  if (!rec) return <main className="screen"><Bar title="Note" back={true} /><p className="error" role="alert">This device doesn't hold that vault.</p></main>;
  return (
    <main className="screen note-edit">
      <Bar title={isNew ? "New note" : "Edit"} back={true} />
      {state === "loading" && <p className="quiet" role="status">Reading the note…</p>}
      {state !== "loading" && state !== "error" && <>
        {conflictItem && conflictItem.copy && (
          <aside className="conflict-notice" role="status">
            Your offline edit was saved as a copy, because this note changed meanwhile.{" "}
            <Link to={compareHref(rec.key, conflictItem.id)}>Compare</Link>
          </aside>
        )}
        {(() => {
          const active = [
            ...(pendingChange ? [pendingChange] : []),
            ...(queuedNewItem && unsent(queuedNewItem) ? [queuedNewItem] : []),
          ];
          if (!active.length && !(queuedId && !queuedNewItem)) return null;
          const waiting = active.filter(going);
          const needs = active.filter(needsYou);
          const lead = needs.some(wantsSignIn)
            ? "Sign in again"
            : needs.length
              ? "Needs you"
              : "Waiting to send";
          // (refused for a reason of its own: said, as the choices are in the Waiting to send sheet)
          const why = needs.find((i) => i.refused === "this-one" || i.state === "rejected")?.last;
          return <p className="quiet small" role="status">{lead} · {why ? `Kept on this device. ${why}` : outboxHeader(waiting, needs)}</p>;
        })()}
        {restored && (
          <p className="quiet small" role="status">
            Restored unsaved draft.{" "}
            <button type="button" className="quiet-button" onClick={discardDraft}>Discard draft</button>
          </p>
        )}
        {isNew && writable.length > 1 && (
          <label className="field note-into"><span>In</span>
            <select value={into} disabled={state === "saving"} onChange={(e) => setInto(e.target.value)}>
              {writable.map((v) => <option key={v.key} value={v.key}>{v.vault}</option>)}
            </select>
          </label>
        )}
        {fields.length > 0 && <div className="note-edit-fields" role="group" aria-label="Fields">
          {fields.map((f) => <FieldBox key={f.name} f={f} disabled={state === "saving"} value={values[f.name] ?? f.value} onChange={(v) => setValues((was) => ({ ...was, [f.name]: v }))} />)}
        </div>}
        {fmt && <p className="note-fmt-row"><span className="note-fmt-badge">{structuredBadge(fmt)}</span></p>}
        <textarea ref={box} className={fmt ? "note-text note-text-mono" : "note-text"} spellCheck={fmt ? false : undefined} aria-label={isNew ? "The new note" : "The note's words"} placeholder={isNew ? "Write. The first line is its name." : ""}
          value={text} readOnly={state === "saving"} onChange={(e) => { setParseIssue(""); setText(e.target.value); }} />
        {parseIssue && <div className="error" role="alert"><p>{parseIssue}</p></div>}
        {error && <div className="error" role="alert"><p>{error}</p>
          {endedRec && <p className="small"><Link to={signInAgainHref(endedRec.key)}>Sign in again</Link></p>}
          {(theirs || conflictAt || conflictRev) && <>
            <p className="small">Keep mine saves your words over theirs. Use theirs drops your changes.</p>
            <div className="row-buttons">
              <button type="button" className="secondary" onClick={() => void save(true)}>Keep mine</button>
              {theirs && <button type="button" className="secondary" onClick={() => useTheirs(theirs)}>Use theirs</button>}
            </div>
          </>}
        </div>}
        {attachStatus && <p className="quiet small" role="status">{attachStatus}</p>}
        {isNew && pendingFiles.length > 0 && (
          <div className="note-edit-attachments" role="list" aria-label="Pending attachments">
            {pendingFiles.map((f, idx) => (
              <span key={`${f.name}-${f.size}-${idx}`} className="note-edit-att-chip small" role="listitem">
                <span>{f.name}{f.size ? ` · ${formatBytes(f.size)}` : ""}</span>
                <button type="button" className="quiet-button" aria-label={`Remove ${f.name}`} onClick={() => setPendingFiles((was) => was.filter((_, i) => i !== idx))}>×</button>
              </span>
            ))}
          </div>
        )}
        {isNew && pendingFiles.length > 0 && asksFirst && <p className="quiet small">Files aren't kept while your Parachute asks you: pick them again when you're back.</p>}
        {leftovers.map((l, n) => (
          <div key={`${l.item ?? l.on?.id}-${l.file.name}-${n}`} className="error" role="alert">
            <p>“{l.name}” is {l.item ? "kept on this device" : "saved"}, but {bareName(l.file.name)} couldn't be attached to it: {l.why}</p>
            <div className="row-buttons">
              <button type="button" className="secondary" disabled={attaching} onClick={() => void attachLeftover(l)}>Try again</button>
              <button type="button" className="secondary" disabled={attaching} onClick={() => setLeftovers((was) => was.filter((x) => x !== l))}>Leave it out</button>
            </div>
          </div>
        ))}
        {!isNew && allAttachments.length > 0 && (
          <div className="note-edit-attachments" role="list" aria-label="Attachments">
            {allAttachments.map((a) => (
              <span key={a.id ?? a.queuedId ?? a.path} className="note-edit-att-chip small" role="listitem">
                {a.path && (a.parts ?? 0) <= 1
                  ? <button type="button" className="quiet-button" onClick={() => openAttachment(a)}>{a.name}{a.size ? ` · ${formatBytes(a.size)}` : ""}</button>
                  : <span>{a.name}{a.size ? ` · ${formatBytes(a.size)}` : ""}{a.waiting ? ` · ${a.waitingOn === "sign-in" ? "Sign in again" : "Waiting to send"}` : ""}</span>}
              </span>
            ))}
          </div>
        )}
        <input ref={fileInput} type="file" multiple className="sr-only" aria-label="Choose photo or file to attach" onChange={(e) => void onPickFiles(e)} />
        <div className="row-buttons note-edit-actions">
          <button type="button" className="primary" disabled={state === "saving" || attaching || fieldsWait || !target || (isNew && !text.trim() && !pendingFiles.length)} onClick={() => void save()}>{state === "saving" ? "Saving…" : "Save"}</button>
          <button type="button" className="secondary" disabled={state === "saving" || attaching || !target} aria-label="Attach photo or file" onClick={() => fileInput.current?.click()}>{attaching ? "Attaching…" : "Attach"}</button>
          {fmt === "json" && <button type="button" className="secondary" disabled={state === "saving"} onClick={formatJson}>Format</button>}
          <span className="quiet small">{isNew ? (target ? `Into ${folder ? `${folder} in ` : ""}${target.vault}` : "No vault here takes new notes from this device.") : `In ${rec.vault}`}{asksFirst ? ". Your Parachute asks you first." : ""}</span>
        </div>
      </>}
      {state === "error" && <div className="error" role="alert"><p>{error}</p>
        {endedRec && <p className="small"><Link to={signInAgainHref(endedRec.key)}>Sign in again</Link></p>}
      </div>}
    </main>
  );
}

/** One field's input, by its kind: a choice of the type's values, a yes/no box, or text (a number too: a number box
 *  gives nothing back for words that aren't one, so they couldn't be said to the person; and a phone's number keys
 *  may have no minus or no dot). */
function FieldBox({ f, value, disabled, onChange }: { f: FieldInput; value: string; disabled: boolean; onChange: (v: string) => void }) {
  const id = `field-${f.name}`;
  const input = f.kind === "choice"
    ? <select id={id} disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">–</option>
        {[...new Set([...(f.choices ?? []), ...(value && !f.choices?.includes(value) ? [value] : [])])].map((c) => <option key={c} value={c}>{c}</option>)}
      </select>
    : f.kind === "yesno"
      ? <input id={id} type="checkbox" disabled={disabled} checked={value === "true"} onChange={(e) => onChange(e.target.checked ? "true" : "false")} />
      : <input id={id} type="text" disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)} />;
  return <><label htmlFor={id}>{f.label}</label>{input}</>;
}
