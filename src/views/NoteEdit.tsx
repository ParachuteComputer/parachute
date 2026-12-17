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
import type { VaultRecord } from "../vault/store";
import { isAppOwn, isCodeNote, noteHref } from "../vault/notes";
import { formatJsonText, structuredBadge, structuredFormatOf, validateStructured } from "../vault/structured";
import { atFirstEntry } from "../ui/history";
import { fieldChanges, fieldInputs, type FieldInput, type FieldSpec } from "../vault/fields";
import { queueWrite } from "../vault/outbox";
import { deviceOutbox } from "../vault/outbox/store";
import { going, needsYou, unsent, type OutboxBlob } from "../vault/outbox/types";
import { outboxHeader, useOutbox } from "../shell/Outbox";
import { EDITOR_DRAFT_PREFIX, RETURN_DRAFT_PREFIX } from "../vault/drafts";
import { strippedFile } from "../applet/stripExif";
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
/** May this device write in the vault? Its sign-in's scope says (a vault given to read only can't be changed here). */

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

type StoredDraft = { text: string; base: string | null; baseRev: string | null; into: string | null; values?: Record<string, string>; fromReturn?: boolean };

function parseDraft(raw: string | null): StoredDraft | null {
  if (!raw) return null;
  try {
    const d = JSON.parse(raw) as { text?: unknown; base?: unknown; baseRev?: unknown; into?: unknown; values?: unknown };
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
    };
  } catch { return null; }
}

/** Restore either a WriteAsk return draft (sessionStorage) or a durable unsaved draft (localStorage, survives Back/reload). */
function takeDraft(sessionKey: string, durableKey: string): StoredDraft | null {
  try {
    const back = sessionStorage.getItem(DRAFT_RETURN) === sessionKey;
    sessionStorage.removeItem(DRAFT_RETURN);
    const sRaw = sessionStorage.getItem(sessionKey);
    sessionStorage.removeItem(sessionKey);
    if (back && sRaw) {
      const parsed = parseDraft(sRaw);
      if (parsed) return { ...parsed, fromReturn: true };
    }
  } catch { /* ignore */ }
  try {
    return parseDraft(localStorage.getItem(durableKey));
  } catch { return null; }
}

function keepDraft(sessionKey: string, durableKey: string, text: string, base: string | null, baseRev: string | null, into: string, values: Record<string, string> = {}) {
  const payload = JSON.stringify({ text, base, ...(baseRev ? { baseRev } : {}), into, ...(Object.keys(values).length ? { values } : {}) });
  try { sessionStorage.setItem(sessionKey, payload); sessionStorage.setItem(DRAFT_LATEST, sessionKey); } catch { /* this screen only */ }
  try { localStorage.setItem(durableKey, payload); } catch { /* storage full */ }
}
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
  const durableKey = `${EDITOR_DRAFT_PREFIX}${key ?? ""}:${id ?? `new${folder ? `:${folder}` : ""}`}`;
  const [draft] = useState(() => takeDraft(draftKey, durableKey));
  const [restored, setRestored] = useState(() => !!draft && !draft.fromReturn && (isNew ? !!draft.text.trim() : true));
  const [text, setTextNow] = useState(draft?.text ?? "");
  // the version the person's words were written against: the conflict check is against it, not a later read
  const base = useRef<string | null>(draft?.base ?? null);
  const baseRev = useRef<string | null>(draft?.baseRev ?? null);
  const intoRef = useRef<string>(draft?.into ?? key ?? "");
  const valuesRef = useRef<Record<string, string>>(draft?.values ?? {});
  const textRef = useRef<string>(draft?.text ?? "");
  textRef.current = text;
  const dropDraft = () => {
    try { sessionStorage.removeItem(draftKey); } catch { /* nothing kept */ }
    try { localStorage.removeItem(durableKey); } catch { /* nothing kept */ }
  };
  const syncDraft = (nextText: string, nextInto: string, nextValues: Record<string, string>) => {
    if (isNew && !nextText && !Object.keys(nextValues).length) { dropDraft(); return; }
    keepDraft(draftKey, durableKey, nextText, base.current, baseRev.current, nextInto, nextValues);
  };
  const setText = (t: string) => { setTextNow(t); textRef.current = t; syncDraft(t, intoRef.current, valuesRef.current); };
  useEffect(() => () => { if (!leavingForHub()) { try { sessionStorage.removeItem(draftKey); } catch { /* nothing kept */ } } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // the vault a new note goes into, kept with the draft: back from the hub, it is the one the person chose
  const [into, setIntoNow] = useState(draft?.into ?? key ?? "");
  const setInto = (v: string) => { intoRef.current = v; setIntoNow(v); syncDraft(textRef.current, v, valuesRef.current); };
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
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [attaching, setAttaching] = useState(false);
  const [attachStatus, setAttachStatus] = useState("");
  const [attachTick, setAttachTick] = useState(0);
  // the record's fields: the inputs (from its types' definitions and what it holds) and what the person typed
  const [fields, setFields] = useState<FieldInput[]>([]);
  const [values, setValuesNow] = useState<Record<string, string>>(draft?.values ?? {});
  const setValues = (updater: (was: Record<string, string>) => Record<string, string>) => {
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
    ? [...outboxItems].reverse().find((i) => i.vault.key === rec.key && i.kind === "change" && i.record === id && unsent(i) && i.state !== "conflict") ?? null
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
        .filter((i) => i.vault.key === rec.key && i.kind === "attach" && i.record === id && (going(i) || i.state === "needs-sign-in"))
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
    const queuedBody = () => [...store.all()].reverse().find((i) => i.vault.key === rec.key && i.kind === "change" && i.record === id && (going(i) || i.state === "needs-sign-in"))?.payload.body;
    Promise.all([readNote(), store.ready().catch(() => {})]).then(([n]) => {
      if (!live) return;
      if (!n) { setState("error"); setError("There's no such note."); return; }
      if (isCodeNote(n) || isAppOwn(n)) { setState("error"); setError("This note is the app's own, or code: it isn't changed here."); return; }
      const noteText = n.content ?? "";
      const hasDraftDiff = !!draft && (draft.text !== noteText || Object.keys(draft.values ?? {}).length > 0);
      if (hasDraftDiff) {
        if (!base.current) base.current = updatedOf(n);
        if (!baseRev.current) baseRev.current = bodyRevOf(n);
        setTextNow(draft!.text);
        textRef.current = draft!.text;
        if (!draft!.fromReturn) setRestored(true);
      } else {
        if (draft) dropDraft();
        setRestored(false);
        base.current = updatedOf(n);
        baseRev.current = bodyRevOf(n);
        const startText = queuedBody() ?? noteText;
        setTextNow(startText);
        textRef.current = startText;
      }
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
        setFields(fieldInputs(n.metadata, declared));
      });
    }, (e: unknown) => { if (live) { const ended = endedWords(rec, e); setEndedRec(ended ? rec : null); setState("error"); setError(ended ?? plainNoteError(e, "read")); } });
    return () => { live = false; };
  }, [rec?.key, id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (state === "ready") box.current?.focus(); }, [state]);

  // any vault this device reads takes a new note: one it may only read asks first (vault/reach.ts, the shell's WriteAsk)
  const writable = vaults;
  const target = writable.find((v) => v.key === into) ?? rec ?? null;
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
    const file = await strippedFile(chosen, mediaType(chosen.type) ?? "", FILE_MAX);
    const cleanName = bareName(file.name);
    const type = mediaType(file.type) ?? "application/octet-stream";
    const stageOffline = async (): Promise<"queued"> => {
      if (file.size > FILE_MAX) throw new Error(`${cleanName} is over ${Math.round(FILE_MAX / (1024 * 1024))} MB and can't be queued offline.`);
      const bytes = await file.arrayBuffer();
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
        const bytes = await file.arrayBuffer();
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

  /** A new note's picked files onto it once it is made: what couldn't go, in words (null: all went or were kept). */
  async function attachPending(v: VaultRecord, recordId: string, recordPath: string | null, after: string[]): Promise<string | null> {
    const failed: string[] = [];
    for (const f of pendingFiles) {
      try { await attachOneFile(v, recordId, recordPath, f, after); }
      catch (e) { failed.push(`${bareName(f.name)}: ${e instanceof Error ? e.message : "it failed"}`); }
    }
    return failed.length ? `The note is saved, but ${failed.length === 1 ? "a file" : `${failed.length} files`} couldn't be attached (${failed.join("; ")}). Attach again here.` : null;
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
          if (base.current === updatedOf(note) && (bodyRevOf(fresh) === baseRev.current || (fresh.content ?? "") === (note.content ?? ""))) base.current = updatedOf(fresh);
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

  async function save(force = false) {
    if (!target || state === "saving") return;
    if (fmt) {
      const check = validateStructured(fmt, text);
      // (a save's earlier failure goes: this one is the words; a conflict's choice and an ended sign-in's way back stay)
      if (!check.ok) { setParseIssue(check.error); if (!theirs && !conflictAt && !conflictRev && !endedRec) setError(""); return; }
      setParseIssue("");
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
      if (failed) setError(failed);
    };
    const queueEdit = async () => {
      const at = base.current ?? updatedOf(note);
      const rev = baseRev.current;
      const changed = fieldChanges(fields, values);
      await queueWrite(target, { kind: "shell", name: "Parachute" }, {
        kind: "change",
        record: note!.id,
        payload: {
          path: note!.path ?? undefined,
          body: text,
          ...(Object.keys(changed).length ? { fields: changed } : {}),
          base: { updatedAt: at ?? "", bodyRev: rev },
        },
      });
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
        if (failed) nav(`/v/${encodeURIComponent(target.key)}/n/${encodeURIComponent(made.id)}/edit`, { replace: true, state: { attachFailed: failed } });
        else nav(noteHref(target.key, made.id), { replace: true });
        return;
      }
      if (!force && typeof navigator !== "undefined" && navigator.onLine === false) { await queueEdit(); return; }
      const at = force ? (updatedOf(theirs) ?? conflictAt ?? base.current ?? updatedOf(note)) : base.current ?? updatedOf(note);
      const rev = force ? (bodyRevOf(theirs) ?? conflictRev) : baseRev.current;
      const changed = fieldChanges(fields, values);
      await c.updateNote(note!.id, {
        content: text,
        ...(Object.keys(changed).length ? { metadata: changed } : {}),
        ...(at ? { if_updated_at: at } : {}),
        ...(rev ? { if_body_rev: rev } : {}),
      } as Parameters<typeof c.updateNote>[1]);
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
    const resetText = isNew ? "" : (note?.content ?? "");
    setTextNow(resetText);
    textRef.current = resetText;
    valuesRef.current = {};
    setValuesNow({});
    if (!isNew && note) { base.current = updatedOf(note); baseRev.current = bodyRevOf(note); }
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
          const lead = needs.some((i) => i.state === "needs-sign-in")
            ? "Sign in again"
            : needs.length
              ? "Needs you"
              : "Waiting to send";
          return <p className="quiet small" role="status">{lead} · {outboxHeader(waiting, needs)}</p>;
        })()}
        {restored && (
          <p className="quiet small" role="status">
            Restored unsaved draft.{" "}
            <button type="button" className="quiet-button" onClick={discardDraft}>Discard draft</button>
          </p>
        )}
        {isNew && writable.length > 1 && (
          <label className="field note-into"><span>In</span>
            <select value={into} onChange={(e) => setInto(e.target.value)}>
              {writable.map((v) => <option key={v.key} value={v.key}>{v.vault}</option>)}
            </select>
          </label>
        )}
        {fields.length > 0 && <div className="note-edit-fields" role="group" aria-label="Fields">
          {fields.map((f) => <FieldBox key={f.name} f={f} value={values[f.name] ?? f.value} onChange={(v) => setValues((was) => ({ ...was, [f.name]: v }))} />)}
        </div>}
        {fmt && <p className="note-fmt-row"><span className="note-fmt-badge">{structuredBadge(fmt)}</span></p>}
        <textarea ref={box} className={fmt ? "note-text note-text-mono" : "note-text"} spellCheck={fmt ? false : undefined} aria-label={isNew ? "The new note" : "The note's words"} placeholder={isNew ? "Write. The first line is its name." : ""}
          value={text} onChange={(e) => { setParseIssue(""); setText(e.target.value); }} />
        {parseIssue && <div className="error" role="alert"><p>{parseIssue}</p></div>}
        {error && <div className="error" role="alert"><p>{error}</p>
          {endedRec && <p className="small"><Link to={signInAgainHref(endedRec.key)}>Sign in again</Link></p>}
          {(theirs || conflictAt || conflictRev) && <>
            <p className="small">Keep mine saves your words over theirs. Use theirs drops your changes.</p>
            <div className="row-buttons">
              <button type="button" className="secondary" onClick={() => void save(true)}>Keep mine</button>
              {theirs && <button type="button" className="secondary" onClick={() => { base.current = updatedOf(theirs); baseRev.current = bodyRevOf(theirs); setNote(theirs); dropDraft(); setRestored(false); setTextNow(theirs.content ?? ""); textRef.current = theirs.content ?? ""; setFields(fieldInputs(theirs.metadata, declaredRef.current)); valuesRef.current = {}; setValuesNow({}); setTheirs(null); setConflictAt(null); setConflictRev(null); setError(""); }}>Use theirs</button>}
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
          <button type="button" className="primary" disabled={state === "saving" || attaching || !target || (isNew && !text.trim() && !pendingFiles.length)} onClick={() => void save()}>{state === "saving" ? "Saving…" : "Save"}</button>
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

/** One field's input, by its kind: a choice of the type's values, a yes/no box, a number, or text. */
function FieldBox({ f, value, onChange }: { f: FieldInput; value: string; onChange: (v: string) => void }) {
  const id = `field-${f.name}`;
  const input = f.kind === "choice"
    ? <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">–</option>
        {[...new Set([...(f.choices ?? []), ...(value && !f.choices?.includes(value) ? [value] : [])])].map((c) => <option key={c} value={c}>{c}</option>)}
      </select>
    : f.kind === "yesno"
      ? <input id={id} type="checkbox" checked={value === "true"} onChange={(e) => onChange(e.target.checked ? "true" : "false")} />
      : <input id={id} type={f.kind === "number" ? "number" : "text"} value={value} onChange={(e) => onChange(e.target.value)} />;
  return <><label htmlFor={id}>{f.label}</label>{input}</>;
}
