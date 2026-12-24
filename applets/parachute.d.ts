// Ambient types for Parachute TSX/JSX applets (`import { ... } from "parachute"`).
// Kept in sync with src/applet/kits/partLevel.ts (PART_NAMES) and src/applet/kits/frameKit.ts: src/applet/check.test.ts
// holds every part name to it and type-checks applets/starter.tsx against it.
declare module "parachute" {
  import type { ButtonHTMLAttributes, KeyboardEvent, ReactNode, Ref } from "react";

  // ── Lifecycle & host context ──
  export interface ReadyContext {
    contract?: number;
    applet: { id: string; name: string };
    access: { path: string; verbs: ("read" | "create" | "update")[] }[];
    services: Record<string, unknown>[];
    theme?: Record<string, string>;
    open?: { note: { id: string; path: string }; screen: string };
    /** Where it was opened, the one launch object a notification's tap, a typed link and another applet's
     *  `app.open(href, launch)` all hand over: a room and a message in it (Rooms), a thread and a place in it (`at`: a
     *  door's notification), a record (a vault's notification), or Parachute's own Vault's vault. Plain text from
     *  elsewhere, untrusted: check it before use. */
    launch?: { room?: string; event?: string; record?: string; thread?: string; at?: string; vault?: string; show?: "changes" | "sharing" | "tables" | "new" | "rules" };
    place?: "settings";
    screen?: string;
    shown?: boolean;
    saved?: Record<string, unknown>;
  }
  export function ready(): Promise<ReadyContext>;
  export function launch(): Promise<ReadyContext["launch"] | null>;
  export function onLaunch(cb: (launch: NonNullable<ReadyContext["launch"]>) => void): () => void;
  export function shown(): boolean;
  export function onShown(cb: (isShown: boolean) => void): () => void;
  /** `cb` when what was read may have changed: a read answered from a kept copy came back different, or (`vaults`, for
   *  Parachute's own Vault) the vaults the person reaches changed (one made in the console, on another device, by an AI). */
  export function onFresh(cb: (what: { vaults: boolean }) => void): () => void;
  /** One of its writes kept on this device until its vault can be reached (`vault.queue`). `state`: waiting, sending,
   *  needs-sign-in (`refused`: this one alone, others still go), conflict (changed elsewhere meanwhile: its version saved beside it), rejected (the vault refused
   *  it: `last` says why), done. `record` the record it makes or changes; `last` what happened last, in plain words. */
  export interface Queued { id: string; record: string; kind: "create" | "change" | "attach"; path: string | null; state: "waiting" | "sending" | "needs-sign-in" | "conflict" | "rejected" | "done"; refused?: "read-only" | "this-one"; madeAt: string; last: string | null; recording?: string | null; attachment?: { name: string; type: string; kind: AttachmentKind; size: number; width?: number; height?: number; seconds?: number } | null; copy?: { id: string; path: string; of: string } | null }
  /** `cb(items)` as its kept writes change. Not on an app before 12-11. */
  export function onQueued(cb: (items: Queued[]) => void): () => void;
  /** Whether the app can reach the applet's vaults now, and when the oldest cached copy it answered from was read (ms, or null). */
  export function reach(): { offline: boolean; at: number | null };
  /** `cb` when reachability changes. */
  export function onReach(cb: (state: { offline: boolean; at: number | null }) => void): () => void;
  /** Its kept writes as state, `[]` at first (and in an app before 12-11): useQueued(). */
  export function useQueued(): Queued[];
  /** While held, the app's Back (its bar's ‹, the browser's, the phone's) calls `cb` instead of leaving: close a screen
   *  of your own. Each screen held is a step of the app's history, and the app's bar names where Back goes ("‹ Recipes", your
   *  applet's name; `label`, the screen under it, is shown for Parachute's own), so draw no back button of your own. Hold it in the tap that opened that screen.
   *  Returns the function that lets go. Not on an app before 11-23 (`label`: 12-01). */
  export function onBack(cb: () => void, label?: string): () => void;
  export function onOpen(cb: (open: { note: { id: string; path: string }; screen: string }) => void): () => void;
  export function props(): Record<string, unknown>;
  export function onProps(cb: (next: Record<string, unknown>) => void): () => void;
  export function signal(id: string, count: number): Promise<unknown>;

  // ── Folder-scoped vault client (default for applets) ──
  export interface AppletRecord {
    id: string;
    path: string;
    createdAt?: string | null;
    updatedAt: string | null;
    /** The body's revision (core #210), on a record read with its body: pass it as `if_body_rev` when saving a new body. An app from before 12-01 gives none. */
    body_rev?: string | null;
    tags?: string[];
    types?: string[];
    fields?: Record<string, unknown>;
    metadata?: Record<string, unknown>;
    body?: string;
    content?: string;
    /** With includeLinks: its links both ways, only those whose other end is in a folder it may read. */
    links?: AppletLink[];
    /** With includeAttachments: its attachments, as `vault.attachments` gives them. Absent when they aren't known on
     *  this device (offline, in a kept folder that keeps no files). */
    attachments?: Attachment[];
  }
  /** One end of a link: a record in a folder it may read. */
  export interface AppletLinkEnd { id: string; path: string | null; tags: string[]; fields: Record<string, unknown>; createdAt: string | null; updatedAt: string | null }
  export interface AppletLink { sourceId: string; targetId: string; relationship: string | null; fields: Record<string, unknown>; createdAt: string | null; sourceNote?: AppletLinkEnd; targetNote?: AppletLinkEnd }
  /** Normalized attachment kind shared across the shell and applets. */
  export type AttachmentKind = "image" | "audio" | "video" | "pdf" | "text" | "file";
  export type TranscribeStatus = "pending" | "transcribing" | "done" | "failed" | "skipped";
  export interface TranscribeProgress {
    done: number;
    of: number;
  }
  /** Whether the vault transcribes, as the app says it (in plain words; an engine's own name never shows). */
  export interface VaultTranscriptionInfo {
    state?: "ready" | "off" | "broken" | "unknown";
    enabled?: boolean;
    provider?: "local" | "http" | "cloud" | "off" | null;
    /** "On this device", "Remote server", "Cloud", "Off" */
    provider_label?: string | null;
    reason?: string | null;
    hint?: string | null;
    long_audio?: boolean;
    /** Ask for words with a recording (`transcribe`): the vault can, or doesn't say. */
    ask_transcribe?: boolean;
    /** Whether the hub itself can separate speakers (`GET /api/vault` → `transcription.diarize`), when advertised. Informational only. */
    diarize?: boolean;
    /** The line to show before recording when it can't transcribe ("Recordings are still saved."); null when it can. */
    notice?: string | null;
  }
  export interface VaultInfo {
    name?: string;
    scope?: string[];
    transcription?: VaultTranscriptionInfo;
  }
  /** A file attached to a record (collapsing multi-part upload manifests into a single logical entry). */
  export interface Attachment {
    id: string | null;
    path: string;
    name: string;
    type: string;
    kind: AttachmentKind;
    /** Bytes, as the hub lists it; null when it doesn't say. */
    size: number | null;
    /** Markdown that shows it in a record's words: `![name](/api/storage/<path>)`. */
    embed: string;
    recordId?: string;
    width?: number;
    height?: number;
    seconds?: number;
    /** A file carried in pieces (`vault.upload`): how many. Its `path` is the first piece's; it has no `embed`, and
     *  `vault.file` and `vault.text` don't read it (its `kind` says what the whole is). */
    parts?: number;
    /** A long recording sent part by part (`vault.attachRecording`): this part's number, from 0. `<Attachments>` draws
     *  only the first; its `<Player>` plays every part in order. */
    segment?: number;
    transcribe?: boolean;
    transcribeStatus?: TranscribeStatus;
    transcribeProgress?: TranscribeProgress;
    done?: false;
    createdAt?: string | null;
    /** True when queued offline in the device outbox (`path` and `embed` are empty until synced). */
    waiting?: boolean;
    /** Device outbox item id while `waiting` is true. */
    queuedId?: string;
    /** While `waiting`: "sign-in" when it goes only once the person signs in again with write access. */
    waitingOn?: "sign-in";
  }
  /** Accepted inputs for unified `vault.attach(id, source, opts?)`. An `Attachment` (from a record it reads) is attached
   *  again with no new bytes, and only a picture: any other kind is refused. */
  export type AttachSource =
    | PickedFile
    | Blob
    | { bytes: ArrayBuffer | ArrayBufferView; type: string; name?: string }
    | KeptRecording
    | Attachment;
  export interface AttachOptions {
    name?: string;
    type?: string;
    transcribe?: boolean;
    /** Optional speaker-diarization hint (`true`, `false`, or `"auto"`), sent as `transcription: { diarize }`. */
    diarize?: boolean | "auto";
    seconds?: number;
    from?: string;
    onProgress?(p: { sent: number; size?: number; parts?: number }): void;
  }
  /** Character-windowed slice of a text file or audio transcript (`vault.text`). */
  export interface TextWindow {
    text: string;
    total: number;
    next: number | null;
  }
  /** A file picked for the app to carry (`app.pick({ bytes: false })`): its name, type and size, and a handle. */
  export type PickedFile = { name: string; type: string; size: number; file: string };
  /** What landed on a record (its `upload` field): the file, and its pieces in order (one: the whole file). */
  export type UploadManifest = { name: string; type: string; size: number; parts: { path: string; size: number; sha256: string; id: string | null }[] };
  /** A field filter: a value (equals: text, a number or yes/no), or one or more operators ({ gte: 2, lte: 5 }). An operator
   *  compares text and numbers, not yes/no; on a 0.8 hub it, or ordering by a field, needs the field indexed. An empty
   *  `in` filters nothing. */
  export type FieldFilter = string | number | boolean | { eq?: string | number; ne?: string | number; gt?: string | number; gte?: string | number; lt?: string | number; lte?: string | number; in?: (string | number)[]; not_in?: (string | number)[]; exists?: boolean };
  /** A record from `vaults.*` (every vault on the device): always with its title, types, tags and fields, and `own`
   *  for the app's own records (settings, approvals, an applet's code). */
  export interface VaultsRecord {
    id: string;
    path: string;
    title: string;
    createdAt: string | null;
    updatedAt: string | null;
    /** The body's revision (core #210), on a record read with its body: pass it as `if_body_rev` when saving a new body. An app from before 12-01 gives none. */
    body_rev?: string;
    types: string[];
    tags: string[];
    fields: Record<string, unknown>;
    own: boolean;
    /** its first words on one line, in a list (which carries no body) */
    preview?: string;
    body?: string;
    createdBy?: string | null;
    createdVia?: string | null;
    updatedBy?: string | null;
    updatedVia?: string | null;
    links?: { dir: "out" | "in"; id: string; path: string; relationship: string }[];
    /** asked with `named` (`get` gives `madeBy` alone): who made it as a person reads it, and as the Made by filter tells people
     *  apart (their stamp, their name, whether it was you, whether an AI or app of theirs) (T-641) */
    madeBy?: string;
    maker?: { by: string | null; via: string | null; person: string | null; you: boolean; ai: boolean };
  }
  /** A folder's records (docs/WRITE-AN-APPLET.md "vault.queryRecords"): 50 at most a page with bodies or links (and by
   *  default), or up to 500 when asking for fields/paths only (no bodies or links); newest changed first. */
  export interface RecordQuery {
    pathPrefix?: string;
    tag?: string;
    /** A type and the types declared under it; several: any of them. Only within its folders. */
    type?: string | string[];
    /** Ranked by the hub: one page, no offset, orderBy or sort with it. */
    search?: string;
    limit?: number;
    /** The next page: up to 5,000. */
    offset?: number;
    /** updated_at, created_at (on 0.9), or a field's name (one folder: pathPrefix). Never link_count. */
    orderBy?: string;
    sort?: "asc" | "desc";
    /** Filter by fields: { course: "soup" }, { serves: { gte: 2 } }. */
    fields?: Record<string, FieldFilter>;
    includeLinks?: boolean;
    includeAttachments?: boolean;
    id?: string;
    path?: string;
    includeBody?: boolean;
    includeFields?: boolean;
    includeContent?: boolean;
    includeMetadata?: boolean;
  }
  export interface AggregateQuery {
    /** The folder to count in, one it may read (`"Books/"`). */
    pathPrefix: string;
    /** `"count"` (the default) or `"sum"` (of a number field, with a `groupBy`). */
    op?: "count" | "sum";
    /** The number field a sum adds up. */
    field?: string;
    /** `"folder"` (the folders in it), `"tag"`, or an indexed field. */
    groupBy?: string;
    tag?: string;
    type?: string;
    fields?: Record<string, FieldFilter>;
  }
  export interface AggregateBucket { group: string | null; value: number | null }
  export interface AggregateScalar { value: number | null }
  /** A file skipped while keeping a folder offline (>100 MB single-file cap or per-vault storage cap). */
  export interface SkippedKeptFile {
    recordId: string;
    recordPath: string | null;
    path: string;
    size: number;
    mimeType?: string | null;
    reason: "over_file_cap" | "vault_cap";
  }
  /** Status of a folder kept on this device (`vault.keep`, `vault.kept`). */
  export interface KeptFolderInfo {
    pathPrefix: string;
    files: "all" | "none";
    state: "syncing" | "ready" | "paused_cap" | "locked";
    syncedAt: number | null;
    itemCount: number;
    byteSize: number;
    skippedFiles: SkippedKeptFile[];
    /** What went wrong at its last sync (no answer, a read refused); null when it went through. */
    lastError: string | null;
  }
  export interface AppletVault {
    queryRecords(q?: RecordQuery): Promise<AppletRecord[]>;
    getRecord(idOrPath: string, opts?: { includeLinks?: boolean; includeAttachments?: boolean }): Promise<AppletRecord | null>;
    /** The tags (and types) on the records in its folders, each with how many there carry it. */
    listTags(): Promise<{ name: string; count: number }[]>;
    /** How many records a folder it may read holds, or a number field's sum, without reading them: `{ value }`, or with a
     *  `groupBy`, `[{ group, value }]`. Absent in older apps (`typeof vault.aggregate`). */
    aggregate?(q: AggregateQuery & { groupBy: string }): Promise<AggregateBucket[]>;
    aggregate?(q: AggregateQuery & { groupBy?: undefined }): Promise<AggregateScalar>;
    aggregate?(q: AggregateQuery): Promise<AggregateScalar | AggregateBucket[]>;
    /** Add a typed link from `sourceId` (must be writable, never a protected `parachute/*` record) to `targetId` (must be readable).
     *  Absent in older apps (`typeof vault.link`). */
    link?(sourceId: string, targetId: string, relationship: string): Promise<AppletRecord>;
    /** Remove a typed link from `sourceId` (must be writable) to `targetId` (must be readable).
     *  Without `relationship`, every link from `sourceId` to `targetId` but one its body or a field makes. Absent in older apps (`typeof vault.unlink`). */
    unlink?(sourceId: string, targetId: string, relationship?: string): Promise<AppletRecord>;
    /** Basic vault metadata and normalized transcription readiness (absent in older apps: check `typeof vault.vaultInfo`). */
    vaultInfo?(includeStats?: boolean): Promise<VaultInfo>;
    /** A body up to 2 MB (before T-476, 500 KB; before 11-23, 7 KB). */
    createRecord(rec: { path: string; body: string; types?: string[]; tags?: string[]; fields?: Record<string, unknown> }): Promise<AppletRecord>;
    /** Batch-create up to 500 records in one frame call (core's batch create: all or none).
     *  Same grant and type checks per record as `createRecord`; counts once against the 60/10s budget. Absent in older apps (`typeof vault.createRecords`). */
    createRecords?(recs: { path: string; body: string; types?: string[]; tags?: string[]; fields?: Record<string, unknown> }[]): Promise<AppletRecord[]>;
    /** Kept on this device and sent by the app when the vault can be reached: a new record (its id made on this device:
     *  never give one) or a change to one read here (`id`; `if_updated_at` the version it was read at). Judged as
     *  createRecord / updateRecord are, then answered once it is kept on disk; `getRecord(id)` answers a new one at
     *  once. `after`: queued items it waits on. Not on an app before 12-11 (`typeof vault.queue`). */
    queue?(rec: { path: string; body: string; types?: string[]; tags?: string[]; fields?: Record<string, unknown> } | { id: string; body?: string; fields?: Record<string, unknown>; types?: { add?: string[]; remove?: string[] }; tags?: { add?: string[]; remove?: string[] }; if_updated_at?: string; if_body_rev?: string }, opts?: { after?: string | string[]; madeAt?: string }): Promise<{ id: string; path: string | null; waiting: true; queuedId?: string }>;
    /** Queue a file/audio clip onto a queued or existing note for the shell flusher to upload and attach when reachable. */
    queueAttach?(noteId: string, bytes: ArrayBuffer | Uint8Array, type: string, opts?: { transcribe?: boolean; diarize?: boolean | "auto"; after?: string | string[] }): Promise<{ id: string; record: string; path: string | null; waiting: true }>;
    /** Queue a local device recording onto a queued or existing note for the shell flusher to send when reachable. */
    queueAttachRecording?(noteId: string, recording: KeptRecording | string, opts?: { transcribe?: boolean; diarize?: boolean | "auto"; after?: string | string[] }): Promise<{ id: string; record: string; path: string | null; waiting: true }>;
    /** Its kept writes: waiting, needing the person, sent this week. */
    queued?(): Promise<Queued[]>;
    /** Whether its settings record (`Parachute/Settings/<Name>`) may be written now without asking anyone: the vault is
     *  the person's own and this device may change it. The kit's useSettings asks before writing that record the first
     *  time. Absent in older apps. */
    mayKeepSettings?(): Promise<boolean>;
    /** Keep a folder inside this applet's read grants on this device for offline queries and `vault.file` reads.
     *  `files`: `"all"` keeps attached files (up to 100 MB per file, subject to per-vault storage cap); `"none"` keeps records only. */
    keep?(opts: { pathPrefix: string; files?: "all" | "none" }): Promise<KeptFolderInfo>;
    /** Stop keeping a folder for this applet (preserved if another applet or the person also keeps it). */
    unkeep?(opts: { pathPrefix: string } | string): Promise<{ ok: true }>;
    /** Folders kept on this device within this applet's own read grants. */
    kept?(): Promise<KeptFolderInfo[]>;
    /** `if_updated_at` is the `updatedAt` it was read at. A record's `updatedAt` is null only from a vault that sends
     *  none (an engine from before the stamps): there is no version to save against, so say so and read again
     *  (`if (!rec.updatedAt) return;` narrows it to text for the call; never `rec.updatedAt!` or `?? ""`). */
    updateRecord(id: string, change: { if_updated_at: string; if_body_rev?: string; body?: string; fields?: Record<string, unknown>; types?: { add?: string[]; remove?: string[] }; tags?: { add?: string[]; remove?: string[] } }): Promise<AppletRecord>;
    /** Batch-update up to 500 records in one frame call: every record is checked (grant, scope, types) before any is
     *  written, then the shell saves them in order. Not all-or-none: a conflict partway rejects (409) with the earlier
     *  ones saved. Counts once per 50 records against the 60/10s budget. Absent in older apps (`typeof vault.updateRecords`). */
    updateRecords?(changes: { id: string; if_updated_at: string; if_body_rev?: string; body?: string; fields?: Record<string, unknown>; types?: { add?: string[]; remove?: string[] }; tags?: { add?: string[]; remove?: string[] } }[]): Promise<AppletRecord[]>;
    queryNotes(q?: Record<string, unknown>): Promise<AppletRecord[]>;
    getNote(idOrPath: string): Promise<AppletRecord | null>;
    createNote(rec: { path: string; content: string; types?: string[]; tags?: string[]; metadata?: Record<string, unknown> }): Promise<AppletRecord>;
    updateNote(id: string, change: { if_updated_at?: string; if_body_rev?: string; content?: string; metadata?: Record<string, unknown>; types?: { add?: string[]; remove?: string[] }; tags?: { add?: string[]; remove?: string[] } }): Promise<AppletRecord>;
    /** Normalized attachments on a record (collapsing legacy `.part` upload manifests into one logical entry). */
    attachments(id: string): Promise<Attachment[]>;
    /** Unified attach: accepts a picked file handle, Blob/File, `{ bytes, type, name? }`, kept recording, or existing Attachment. */
    attach(noteId: string, source: AttachSource, opts?: AttachOptions): Promise<Attachment>;
    /** Legacy 4-arg attach overload: raw bytes + MIME type + options. */
    attach(noteId: string, bytes: ArrayBuffer | ArrayBufferView, type: string, opts?: { transcribe?: boolean; diarize?: boolean | "auto"; name?: string; seconds?: number }): Promise<Attachment & { transcribe: boolean }>;
    /** Detach an attachment (by `Attachment` or storage path) from a record it may change. */
    detach(id: string, file: Attachment | string): Promise<null>;
    /** Character-windowed reading of a text attachment, or of a sound's transcript. The hub writes a sound's words into
     *  its record's own body, so for a transcribed sound this is that body; one not yet transcribed, or never asked to
     *  be (`transcribe: true`), is refused with words saying which. */
    text(id: string, file: Attachment | string, opts?: { offset?: number; length?: number }): Promise<TextWindow>;
    /** A picture, text file, or short sound (audio/mpeg, ogg, webm or mp4 by its first bytes, 1 MB at most) attached to
     *  a record in its folders. Pass `{ width }` for a cached on-device resized thumbnail. */
    file(id: string, file: Attachment | string, opts?: { width?: number }): Promise<Blob>;
    /** Open the shared app-level full-screen Media Viewer for an attachment on this record. Pass `{ among }` for
     *  prev/next swipe navigation across sibling attachments. */
    view?(id: string, file: Attachment | string, opts?: { among?: readonly (Attachment | string)[] }): Promise<null>;
    /** Older form of `attach(noteId, attachment)`: a picture attached to record `fromId` (one it reads) attached to
     *  `noteId` (one it may change) too, with no new bytes. Already there: nothing more. Absent in an app before 11-23. */
    attachFrom?(noteId: string, fromId: string, path: string): Promise<Attachment>;
    /** Older form of `attach(noteId, pickedFile)`, answering the record's `upload` field: a file picked with
     *  `app.pick({ bytes: false })`, carried by the app onto `noteId` in pieces, with `onProgress` as they land. Picking
     *  the same file again and uploading it onto the same record goes on from what landed. Absent in an app before 11-24. */
    upload?(noteId: string, file: PickedFile | string, opts?: { onProgress?(p: { sent: number; size: number }): void }): Promise<UploadManifest>;
    /** Older form of `attach(noteId, recording)`: one of its long recordings (`voice.recordings`) sent by the app onto a
     *  record it may change, part by part. With `transcribe` the hub writes each part's words into the record. Sending
     *  again goes on from what landed. Absent in an app before 12-01. */
    attachRecording?(noteId: string, recording: KeptRecording | string, opts?: { transcribe?: boolean; diarize?: boolean | "auto"; onProgress?(p: { sent: number; parts: number }): void }): Promise<{ parts: number }>;
    /** The records under one of its read folders as they are, then as they change (the vault's live query): `{ upsert }`
     *  for each there now and each new or changed (without its body), `{ remove }` for one gone or moved out. Returns the function that stops it. Eight at
     *  a time. Absent in an app before 11-29. */
    watch?(pathPrefix: string, cb: (e: { upsert: AppletRecord } | { remove: string }) => void, onError?: (e: unknown) => void): () => void;
  }
  export const vault: AppletVault;

  /** A job: work left as a record for a helper the person's Parachute runs (docs/design/JOBS.md). */
  export interface JobFields {
    kind: string;
    status: "uploading" | "waiting" | "working" | "done" | "failed";
    /** The id of the record the result goes on. */
    target?: string;
    input?: string;
    /** What it is, in words for a person (never a prompt). */
    do?: string;
    /** Tries so far. */
    attempts?: number;
    /** Not to be tried again before this time (after a failed try). */
    after?: string;
    /** The record it made, or the one it changed. */
    result?: string;
    /** What happened: why it failed, or what was left out. */
    note?: string;
    by?: string;
    taken?: string;
    /** When its taker's lease ends. */
    until?: string;
  }
  /** Absent in an app before 11-29. */
  export const jobs: {
    /** A job record, `waiting`, in its Jobs/ folder (the first its card lets it add to, or `folder`). */
    leave(o: { kind: string; target?: string; input?: string; name?: string; do?: string; folder?: string }): Promise<AppletRecord>;
    /** `cb(job)` as it is now, then at each change to it (its status, note, result), `cb(null)` when it is removed;
     *  `onError` if the vault can't be watched. Returns the function that stops it. */
    watch(job: { id: string; path: string }, cb: (job: AppletRecord | null) => void, onError?: (e: unknown) => void): () => void;
  } | undefined;

  // ── Whole-vault / cross-vault API (requires fields.app: ["vaults"] / ["sharing"]) ──
  export const vaults: {
    /** `here`: the vault the applet runs in (level 14). */
    list(): Promise<{ key: string; name: string; host: string; mine: boolean; home: boolean; here?: boolean; level: "read" | "write" | null; connector: string; view: string | null; reach: "this-device" | "network" | "anyone" }[]>;
    hubs(): Promise<{ host: string; address: string | null; vaults: string[] }[]>;
    /** During a tap: the shell's own sheet, which vaults this applet may reach (docs/ACCESS.md proposal 5). It never
     *  sees the list picked from; after a change the applet starts again on the new pick. */
    ask(): Promise<{ changed: boolean }>;
    /** Parachute's own Vault only (T-476): the vaults the person reaches that this device doesn't hold. Refused to any
     *  other applet; absent in an older app. */
    others?(): Promise<{ ref: string; name: string; host: string; mine: boolean; may: "read" | "write" | null; hidden: boolean; elsewhere: boolean; page: string | null }[]>;
    /** Parachute's own Vault only, during a tap: hide a vault (by its `ref`) from its list, or show it again. */
    hide?(ref: string, hidden: boolean): Promise<{ ok: true }>;
    /** Parachute's own Vault only: the list is given at once with what this device last read of what is hidden; this
     *  answers when the read under way lands, true when it changed the list (read the list again then). */
    settled?(): Promise<boolean>;
    /** Parachute's own Vault only: what the person says of a vault for their AI, kept by the vault's door (null: a
     *  door that keeps none). `say` sets the one line, during a tap; an empty line clears it. */
    words?(vault: string): Promise<{ for: string | null; main: boolean; shared: boolean; skills?: { state: "not_followed" | "followed" | "changed"; rev?: string | null; followed_rev?: string; count?: number; at?: string } } | null>;
    say?(vault: string, line: string): Promise<{ for: string | null; main: boolean; shared: boolean; skills?: { state: "not_followed" | "followed" | "changed"; rev?: string | null; followed_rev?: string; count?: number; at?: string } } | null>;
    /** Parachute's own Vault only, during a tap: open a vault this device doesn't hold, for reading. The page leaves for the hub. */
    openOther?(ref: string): Promise<{ ok: true }>;
    /** Parachute's own Vault: the shell's New vault screen, during a tap. */
    newVault?(share?: { vault: string; folder: string }): Promise<{ ok: true }>;
    /** A note to another folder ("" none) of the same vault (`to` the vault it is in), `name` its new name if given: the
     *  same note, a new path (level 14; before, Parachute's own Vault only). To another vault (a copy there, the original
     *  deleted): Parachute's own Vault only, during a tap. */
    move?(vault: string, id: string, ifUpdatedAt: string, to: string, folder: string, name?: string): Promise<{ id: string; vault: string; path: string }>;
    /** Its types and tags with counts and declared fields; `rules: true` on its working-rules type (a plain `skill`
     *  below core schema 34: on 34 working rules are Parachute's own `parachute/skill`, which isn't listed). */
    types(vault: string): Promise<{ name: string; kind: "type" | "tag"; count: number; description: string | null; fields: Record<string, { type?: string; enum?: unknown[]; description?: string }>; rules?: true }[]>;
    /** The top folders that hold notes of no type, from one read of the vault (the first 80 types are left out): by name, with how
     *  many notes each holds (at most 80: the biggest; a name with a comma is left out). An older app has none (check `typeof vaults.folders`); a vault from before it answers with an error.
     *  `under` a folder ("Notion/"): the folders in it, by their full names ("Notion/Wren's notes"); none from a vault that groups only by top folder. */
    folders(vault: string, under?: string): Promise<{ name: string; count: number }[]>;
    query(vault: string, q?: { type?: string; tag?: string; search?: string; path?: string; outside?: string[]; where?: { field: string; op: string; value: unknown }[]; sort?: { by: string; dir: "asc" | "desc" }; limit?: number; offset?: number;
      /** only what this person (their `by` stamp) made, and with `createdVia` only through this writer of theirs (T-641) */
      createdBy?: string; createdVia?: string;
      /** each record says who made it: `madeBy`, `maker` (T-641) */
      named?: boolean }): Promise<{ records: VaultsRecord[]; more: boolean }>;
    get(vault: string, id: string): Promise<VaultsRecord>;
    /** Normalized attachments on a record (collapsing legacy `.part` upload manifests into one logical entry). */
    attachments(vault: string, id: string): Promise<Attachment[]>;
    /** Attach a picked file handle (`app.pick({ bytes: false })`) onto a record (queues offline via outbox). */
    attach?(vault: string, id: string, file: { file: string } | string, opts?: { onProgress?: (p: { sent: number; size: number }) => void }): Promise<Attachment>;
    /** A picture or text file attached to that record (pass `{ width }` for a cached on-device resized thumbnail). */
    file(vault: string, id: string, file: Attachment | string, opts?: { width?: number }): Promise<Blob>;
    /** Open the shared app-level full-screen Media Viewer for an attachment on that record. */
    view?(vault: string, id: string, file: Attachment | string, opts?: { among?: readonly (Attachment | string)[] }): Promise<null>;
    history(vault: string, id: string): Promise<unknown[]>;
    version(vault: string, id: string, ix: number): Promise<unknown>;
    create(vault: string, rec: { path: string; body: string; types?: string[]; tags?: string[]; fields?: Record<string, unknown> }): Promise<VaultsRecord>;
    update(vault: string, id: string, change: { if_updated_at: string; if_body_rev?: string; body?: string; fields?: Record<string, unknown>; types?: { add?: string[]; remove?: string[] }; tags?: { add?: string[]; remove?: string[] } }): Promise<VaultsRecord>;
    watch(vault: string, type: string | null, cb: (ev: { upsert?: VaultsRecord } | { remove?: string }) => void): () => void;
    applets(vault: string): Promise<{ id: string; name: string; glyph: string; href: string; allowed: boolean }[]>;
    changes(vault: string, since: string, offset?: number): Promise<unknown>;
    compare(vault: string, id: string, before: number | null, after: number | null): Promise<unknown>;
    restore(vault: string, id: string, ix: number, ifUpdatedAt?: string): Promise<unknown>;
    /** `ask`: the person's own Delete, which asks on the app's own sheet first (whoever made it) */
    remove(vault: string, id: string, ifUpdatedAt: string, o?: { ask?: true }): Promise<unknown>;
    /** A write kept on this device until `vault` can be reached (as `vault.queue`, anywhere it may write there): judged
     *  as `create` / `update` are. Not on an app before 12-11. */
    queue?(vault: string, rec: { path: string; body: string; types?: string[]; tags?: string[]; fields?: Record<string, unknown> } | { id: string; path?: string; body?: string; fields?: Record<string, unknown>; types?: { add?: string[]; remove?: string[] }; tags?: { add?: string[]; remove?: string[] }; if_updated_at?: string; if_body_rev?: string }, opts?: { after?: string | string[]; madeAt?: string }): Promise<{ id: string; path: string | null; waiting: true; queuedId?: string }>;
    /** What waits to go to the vaults it was given (or to `vault`), with `vault` on each row. */
    queued?(vault?: string): Promise<(Queued & { vault: string; body?: string })[]>;
    /** `cb(rows)` as what waits changes. */
    onQueued?(cb: (items: (Queued & { vault: string; body?: string })[]) => void): () => void;
    /** During a tap: the app's Compare for an offline copy (a row in state `conflict`, by its `id`). */
    openCompare?(vault: string, id: string): Promise<null>;
    packs(vault: string): Promise<unknown>;
    addPack(vault: string, id: string): Promise<unknown>;
    importNotion(vault: string): Promise<unknown>;
    access(vault: string): Promise<unknown>;
    publish(vault: string, id: string, on?: boolean): Promise<unknown>;
    revoke(vault: string, noteId: string): Promise<unknown>;
    readOnly(vault: string): Promise<unknown>;
    people(vault: string): Promise<unknown>;
    /** `by`: on Parachute Cloud, the address the invite is mailed to and what they may do (T-476). */
    invite(vault: string, name: string, from?: string | null, by?: { email: string; can?: "read" | "write" }): Promise<unknown>;
    /** A vault someone shared with you, on Parachute Cloud: leave it; save a copy (its export) first. */
    leave(vault: string): Promise<unknown>;
    copy(vault: string): Promise<unknown>;
    takeBack(vault: string, id: string): Promise<unknown>;
    end(vault: string, key: string, name?: string): Promise<unknown>;
    reach(vault: string): Promise<unknown>;
    manage(vault: string, record?: string): Promise<unknown>;
    workingRules?(vault: string, id?: string): Promise<{ supported: boolean; rev: string | null; count: number; skills: { id: string; path: string; title: string; description: string | null; hash: string | null; updatedAt: string | null; updatedBy: string | null }[]; managing: boolean; record?: VaultsRecord & { changedBy?: string; changedByOther?: boolean } }>;
    useAsWorkingRules?(vault: string, id: string, opts: { body: string; description: string; if_updated_at: string; if_skills_rev: string }): Promise<{ id: string; updatedAt: string | null; skillsRevAfter: string | null }>;
    giveKey(vault: string, k: { name: string; can: "read" | "write"; types?: string[] | null }): Promise<unknown>;
    endReach(vault: string, id: string): Promise<unknown>;
    stopManaging(vault: string): Promise<unknown>;
  };

  // ── App, saved state, storage, voice, services, theme ──
  export const app: {
    recent(opts?: { limit?: number }): Promise<{ vaultName: string; title: string; updatedAt: string | null; href: string }[]>;
    pins(): Promise<{ name: string; glyph: string; href: string; home: boolean }[]>;
    changes(): Promise<{ count: number; names: string[]; more: boolean; href: string | null }>;
    /** (open) During a tap: go to a note, an applet, a vault, the list (`/`) or Applets (`/applets`): whether it went.
     *  `launch`: open an applet (its address, no query) at a place, which it hears as its launch (`onLaunch`): a room, a
     *  message in that room (its 64-hex id), a record, a thread, a place in it (`at`), each plain text (up to 200
     *  characters, no control or invisible character). It grants nothing. An app before 12-09 refuses a launch; one
     *  before 12-15 refuses `at`. */
    open(href: string, launch?: { room?: string; event?: string; record?: string; thread?: string; at?: string }): Promise<boolean>;
    /** (open) During a tap: go to Settings › Your account (on Parachute Cloud: export, connected AIs, deleting it). */
    yourAccount(): Promise<boolean>;
    /** (open) During a tap: Settings › Vaults, with this vault's row open at its Sign in again (`vault`: a vault given
     *  to the applet, or the one it runs in; any other, or `settings`, opens Settings › Vaults). An older app leaves it out. */
    signInAgain(opts?: { vault?: string; settings?: boolean }): Promise<boolean>;
    copy(text: string): Promise<boolean>;
    links(links: string[], from?: string): Promise<Record<string, "note" | "away" | null>>;
    follow(link: string, opts?: { from?: string; choose?: boolean }): Promise<boolean>;
    address(noteId: string): Promise<string | null>;
    openLink(url: string): Promise<boolean>;
    /** With `pictures`: a web picture the shell fetched (public addresses only, 10 MB, PNG/JPEG/GIF/WebP). */
    picture(url: string): Promise<{ type: string; bytes: ArrayBuffer }>;
    save(name: string, bytes: ArrayBuffer | ArrayBufferView, type: string): Promise<{ saved: string }>;
    pick(opts?: { accept?: string; multiple?: boolean; bytes?: true; camera?: boolean }): Promise<{ name: string; type: string; bytes: ArrayBuffer }[]>;
    /** With `bytes: false`: no bytes, a handle (`file`) for `vault.attach` / `vault.upload`, which the app carries; up to 2 GB a file. */
    pick(opts: { accept?: string; multiple?: boolean; bytes: false; camera?: boolean }): Promise<PickedFile[]>;
  };
  /** A long recording kept on this device (`voice.recordings`). `parts`: the files it is kept in, each ending in a
   *  pause (about 2 MB at the most). `stopped`: why it ended when
   *  not by Stop (`recovered`: it was cut off while recording; what was heard is kept). `sent`: the record it was sent
   *  to and how many parts are there; `elsewhere`: that record is in another vault than the one the applet runs in now. `state` other than "done": still being made in another tab of this browser (it
   *  can be played, not sent or removed from here). */
  export type KeptRecording = {
    id: string; name: string; started: number; seconds: number; parts: number; bytes: number; type: string;
    state: "recording" | "paused" | "done"; stopped?: "storage" | "mic" | "recovered"; gaps?: { at: number; why: string }[];
    sent?: { note: string; parts: number; done: boolean; transcribe: boolean; diarize?: boolean | "auto"; elsewhere?: true };
  };
  /** The recording going now. `levels`: how loud each tenth of a second was, 0 to 1. `held`: "call" while something
   *  else has the microphone. `background`: it goes on with the screen off (Android); else only while the app is in front. */
  export type LiveRecording = { id: string; name: string; state: "recording" | "paused"; held: string; seconds: number; levels: number[]; background: boolean };
  export const voice: {
    /** The app's recorder, on the person's tap; no length unless `max_s` asks for one. `bytes` on Send (a long one also
     *  `parts`, the pieces it was kept in, for a place that takes sound a few minutes at a time), null on Cancel. `bytes` is the whole of it. With `note`: see the kit's Record, which is built on it. */
    record(opts?: { max_s?: number }): Promise<{ bytes: ArrayBuffer; type: string; duration: number; parts?: ArrayBuffer[] } | null>;
    /** With `note`: the note, made and sent from the device, however short (an older app hands one part's `bytes`). A
     *  send the vault refuses rejects with `kept: true`: the app keeps the sound on this screen, with Send again. */
    record<R extends { id: string }>(opts: { max_s?: number; note: (body: string, at: Date) => Promise<R>; transcribe?: boolean; diarize?: boolean | "auto" }): Promise<{ bytes: ArrayBuffer; type: string; duration: number } | { note: R; type: string; duration: number; parts: number } | null>;
    /** The long recorder (`reach: [voice]`; absent in an app before 12-01): during the person's tap. Any length; kept on
     *  the device as it is heard. The app shows its own line with the time and Stop while it goes. */
    start?(opts?: { name?: string }): Promise<LiveRecording>;
    pause?(): Promise<LiveRecording | null>;
    resume?(): Promise<LiveRecording | null>;
    stop?(): Promise<KeptRecording | null>;
    now?(): Promise<LiveRecording | null>;
    recordings?(): Promise<KeptRecording[]>;
    part?(id: string, n: number): Promise<{ bytes: ArrayBuffer; type: string }>;
    rename?(id: string, name: string): Promise<null>;
    remove?(id: string): Promise<null>;
    /** `cb(live)` as its own recording goes (`levels`: only the new ones), `cb(null)` when it ends. Returns the way to stop. */
    onLive?(cb: (live: LiveRecording | null) => void): () => void;
    /** A voice note's recording the vault refused at first (the app kept it on the device, with Send again) is on its
     *  note now: `note` its id. The kit's Record hands it to `onRecorded` again by itself. Absent in an older app. */
    onSent?(cb: (sent: { note: string; recording: string; type: string; duration: number }) => void): () => void;
  };
  export const saved: {
    get(key: string): unknown;
    set(key: string, value: unknown): void;
    all(): Record<string, unknown>;
    flush(): Promise<null>;
  };
  export const storage: {
    get(key: string): Promise<unknown>;
    set(key: string, value: unknown): Promise<unknown>;
    keys(): Promise<string[]>;
    /** A file kept on this device until you let it go (what it hasn't sent yet), 25 MB each, 100 MB in all; null removes it. */
    setFile(key: string, bytes: ArrayBuffer | ArrayBufferView | null): Promise<null>;
    getFile(key: string): Promise<ArrayBuffer | null>;
    fileKeys(): Promise<string[]>;
  };
  /** As you on Techne, with `fields.techne` (docs/design/TECHNE.md, level 8): reads at once, and asks you the first
   *  time it uses a write (post, follow). `call` answers the method's output, or rejects with Techne's refusal. */
  export const techne: {
    me(): Promise<{ did: string; handle?: string }>;
    call<T = unknown>(method: string, o?: { params?: Record<string, string | number | boolean>; input?: unknown }): Promise<T>;
  };
  export type SignedEvent = { id: string; pubkey: string; created_at: number; kind: number; content: string; tags: string[][]; sig: string };
  export const services: {
    me(): Promise<{ pubkey: string }>;
    fetch(id: string, path: string, init?: { method?: string; headers?: Record<string, string>; body?: unknown; as?: "text" | "json" | "bytes" }): Promise<{ status: number; headers: Record<string, string>; body: unknown }>;
    relay(id: string): {
      subscribe(filters: Record<string, unknown>[], onEvents: (events: unknown[]) => void, onEose?: () => void): () => void;
      subscribeMany(filterSets: Record<string, unknown>[][], onEvents: (events: unknown[]) => void, onEose?: () => void): () => void;
      query(filters: Record<string, unknown>[]): Promise<unknown[]>;
      /** Sign and send; or send an event signed before (by `sign`, or a publish's answer) as it is: a retry, never a copy. */
      publish(ev: { kind: number; content: string; tags?: string[][] } | SignedEvent): Promise<{ ok: boolean; id: string; message?: string; event?: SignedEvent }>;
      /** Sign without sending: keep it, then publish it (and again, the same event, if it didn't go). */
      sign(ev: { kind: number; content: string; tags?: string[][] }): Promise<SignedEvent>;
      loadPrivate(prefix: string): Promise<unknown[]>;
      savePrivate(d: string, text: string): Promise<unknown>;
      onStatus(cb: (s: unknown) => void): () => void;
    };
    /** A file to the relay's media server, the bytes as given: the server's descriptor `{ url, sha256, size, type, … }`.
     *  `fitToServer`: ask the server first and, if it says too large, shrink a still picture only as far as it needs
     *  (a remade picture keeps no metadata). Without it a refusal comes back in the server's own words. */
    upload(id: string, bytes: ArrayBuffer | ArrayBufferView, type: string, opts?: { fitToServer?: boolean }): Promise<unknown>;
    /** A picture without its hidden metadata (place, time, camera or phone, colour profile), upright, at its own size;
     *  a video or an M4A (MP4, MOV) rebuilt without its tags, the sound and picture copied as they are. A voice note in
     *  Opus (WebM or Ogg) comes back as an MP4 (`video/mp4`: AAC beside a still frame, exactly as long), since stock
     *  Buzz takes no WebM or Ogg; MP3, WAV and other sound Buzz refuses are refused in words. Anything else comes back
     *  as it is. For a file about to go to other people: the shell never cleans on its own, since a file that stays the
     *  person's own keeps every byte. Absent before 12-01; sound and video pass through untouched before 12-09; Opus
     *  stays Opus before 12-15. */
    cleanImage?(bytes: ArrayBuffer | ArrayBufferView): Promise<ArrayBuffer>;
    media(id: string, sha256: string, ext: string): Promise<{ bytes: ArrayBuffer; type: string }>;
    /** Uni's card in a room message, as Parachute checks it. Hand over every card you draw: one still open is kept for
     *  this session, so approving one shows the others on Parachute's sheet ("1 of N", and "Approve all" for routine ones). */
    card(id: string, event: unknown): Promise<unknown>;
    /** `{ view, sent, failed? }` for this card; after "Approve all" on Parachute's sheet, also `also`: the other cards it
     *  answered, each `{ card, view, sent, failed? }`, to draw them answered too. */
    answer(id: string, event: unknown, decision: "approve" | "deny", rids?: string[]): Promise<unknown>;
    secret(id: string, event: unknown): Promise<unknown>;
    trust(id: string, event: unknown): Promise<unknown>;
    forgetSecret(id: string, event: unknown): Promise<unknown>;
  };
  export const theme: {
    get(): Promise<Record<string, string>>;
    now(): Record<string, string> | null;
    on(cb: (t: Record<string, string>) => void): () => void;
  };

  // ── Kit UI parts & helpers (matches PART_NAMES in src/applet/kits/partLevel.ts) ──
  /** Bundled SVG icon names shipped in `<Icon />` (level 23; the domain icons after `info`, level 25). */
  export type IconName =
    | "plus" | "search" | "chevron-right" | "chevron-down" | "chevron-left" | "chevron-up"
    | "arrow-left" | "arrow-right" | "arrow-up-right" | "more-horizontal" | "x" | "check" | "sliders" | "settings"
    | "file-text" | "folder" | "folder-open" | "table" | "layers" | "list" | "code" | "panel-left" | "book-open" | "calendar" | "clock" | "tag" | "hash" | "link" | "paperclip"
    | "image" | "mic" | "mic-off" | "play" | "pause" | "sparkles" | "star" | "flame" | "heart" | "home" | "inbox" | "mail"
    | "edit" | "trash" | "share" | "copy" | "download" | "upload" | "pin" | "refresh" | "filter" | "sort"
    | "eye" | "eye-off" | "lock" | "users" | "bot" | "radio" | "send" | "bell" | "bookmark" | "check-circle" | "alert-circle" | "info"
    // level 25: by domain (an older app draws nothing for these: give the item words too)
    | "wallet" | "coins" | "credit-card" | "receipt" | "piggy-bank" | "banknote" | "trending-up" | "trending-down" | "percent" | "bar-chart" | "calculator" | "shopping-cart"
    | "footprints" | "droplet" | "moon" | "activity" | "heart-pulse" | "dumbbell" | "bed" | "pill" | "timer" | "weight" | "smile" | "meh"
    | "frown" | "apple" | "sun" | "utensils" | "coffee" | "chef-hat" | "wine" | "cake" | "leaf" | "plane" | "car" | "bike"
    | "train" | "map" | "map-pin" | "compass" | "globe" | "luggage" | "tent" | "mountain" | "ticket" | "cloud" | "cloud-rain" | "snowflake"
    | "wind" | "thermometer" | "umbrella" | "zap" | "music" | "headphones" | "film" | "camera" | "video" | "book" | "newspaper" | "palette"
    | "user" | "user-plus" | "message-circle" | "phone" | "gift" | "thumbs-up" | "briefcase" | "kanban" | "clipboard" | "list-checks" | "target" | "flag"
    | "trophy" | "lightbulb" | "calendar-check" | "archive" | "circle" | "sofa" | "key" | "sprout" | "wrench" | "lamp" | "paw" | "star-filled"
    | "heart-filled";
  /** Semantic status tone; collapses cleanly to ink/outline in Daylight (level 23). */
  export type Tone = "neutral" | "accent" | "success" | "warning" | "danger" | "info";
  /** One KPI tile inside `<StatGrid />` (level 23). */
  export interface StatItem { key?: string; label: ReactNode; value: ReactNode; delta?: ReactNode; icon?: IconName; tone?: Tone }
  /** One option inside `<ChipGroup />` (level 23). */
  export interface ChipOption<T extends string = string> { value: T; label: ReactNode; icon?: IconName; count?: number; disabled?: boolean }
  /** A List's row (the `rows` of `List`). Not the `Row` part, which lays things on one line: one import gives both. */
  export interface Row {
    key?: string;
    title: ReactNode;
    meta?: ReactNode;
    aside?: ReactNode;
    glyph?: string;
    /** bundled SVG icon drawn in the mark slot (level 23) */
    icon?: IconName;
    check?: boolean;
    onPress?: () => void;
    badge?: ReactNode;
    strong?: boolean;
    current?: boolean;
    under?: ReactNode;
    label?: string;
    data?: Record<string, string>;
    /** it opens a page of its own: a › at its end (level 10; an older app leaves it out) */
    go?: boolean;
    /** a second, quiet button at the row's end, beside its tap ("Sort" by a capture the tap opens); `aria` is what a
     *  screen reader says for it. An app before 12-06 leaves it out: keep what it does reachable another way too */
    action?: { label: string; onPress: () => void; aria?: string };
    /** finished: its title struck through and quiet (level 24; an older app draws it as any row) */
    done?: boolean;
  }
  export function Page(props: { title?: ReactNode; kicker?: ReactNode; aside?: ReactNode; back?: { label: string; onPress: () => void }; onRefresh?: () => unknown; wide?: boolean; scroll?: boolean; start?: "first" | "last"; className?: string; children?: ReactNode }): ReactNode;
  export function Pages(props: { start?: "first" | "last"; name?: string; handle?: Ref<{ toElement(el: Element): void; toEnd(): void; toStart(): void } | null>; className?: string; children?: ReactNode }): ReactNode;
  export function List(props: { label?: ReactNode; hideLabel?: boolean; rows: readonly Row[]; more?: { label: string; onPress: () => void; busy?: boolean } }): ReactNode;
  /** A block that stands apart, with a title. Level 24 adds `kicker`, `aside`, `footer`, `media` (a cover: an attachment,
   *  or a `data:`/`blob:` picture with its size), `level`, `tone` (an edge: say the status in words too) and `onPress`
   *  (the whole card one button, with a ›); an older app draws the title and children only. */
  export function Card(props: { title?: ReactNode; children?: ReactNode; kicker?: ReactNode; aside?: ReactNode; footer?: ReactNode;
    media?: { of: Attachment } | { src: string; alt: string; width: number; height: number }; level?: "sunken" | "flat" | "raised"; tone?: Tone; onPress?: () => void }): ReactNode;
  /** A figure that matters, with its name (a count, a total); several side by side in a `pa-grid` (level 12). `plain`:
   *  no box of its own, inside a Card or a Lead (level 24). */
  export function Figure(props: { label: ReactNode; value: ReactNode; note?: ReactNode; plain?: boolean }): ReactNode;
  /** A status as a word in a quiet box; `tone` sets a semantic tint, `wants` marks what wants the person. Always paired with words (level 12; `tone` level 23). */
  export function Tag(props: { wants?: boolean; tone?: Tone; children?: ReactNode }): ReactNode;
  /** How far along, as a bar; `label` is what a screen reader says. It shows; it is not a control (level 12). Level 24:
   *  `tone`; `limit`, a mark on the bar, past which it is over (the part past it hatched); `over`, over in any case. */
  export function Meter(props: { value: number; of: number; label: string; tone?: Tone; limit?: number; over?: boolean }): ReactNode;
  /** Things on one line, apart, wrapping when there is no room; `quiet` in the small quiet text (level 12). */
  export function Row(props: { quiet?: boolean; children?: ReactNode }): ReactNode;
  /** One of two to four, side by side, and a line under it saying what the chosen one does (level 10); up to seven from
   *  level 24 (they wrap where they don't fit). */
  export function Choice<T extends string>(props: { label: string; options: readonly { value: T; label: string; says?: ReactNode }[]; value: T; onChange: (value: T) => void; disabled?: boolean }): ReactNode;
  /** The one line that says what a tap just did, under the thing tapped; empty, it says nothing (level 10). */
  export function Said(props: { children?: ReactNode; then?: ReactNode }): ReactNode;
  /** A tile a day in weeks under M T W T F S S, deeper for a busier day (level 1); `tone`, the ramp in a status's colour or `neutral`'s muted ink, not the accent (level 25). */
  export function Days(props: { counts?: readonly number[]; times?: readonly (string | number | null | undefined)[]; days?: number; label?: string; inline?: boolean; tone?: Tone }): ReactNode;
  export function Field(props: { label: ReactNode; placeholder?: string; action?: string; onAction?: (text: string) => unknown; value?: string; onChange?: (text: string) => void; clearOnAction?: boolean; secret?: boolean }): ReactNode;
  export function Search(props: { label: string; placeholder?: string; value?: string; onChange?: (text: string) => void; onSearch: (text: string) => void; live?: number }): ReactNode;
  export function Write(props: { label: string; labelled?: boolean; value: string; onChange: (text: string) => void; onSend?: () => unknown; send?: ReactNode; sendLabel?: string; canSend?: boolean; busy?: boolean; enter?: "send" | "newline"; line?: boolean; dock?: boolean; maxLength?: number; placeholder?: string; inputRef?: Ref<HTMLTextAreaElement | null>; onKeyDown?: (e: KeyboardEvent<HTMLTextAreaElement>) => void; onEscape?: () => void; children?: ReactNode }): ReactNode;
  /** One column inside `<Table />`. */
  export interface TableColumn { key: string; label: ReactNode; align?: "start" | "end"; width?: number; sortable?: boolean }
  /** One row inside `<Table />`. */
  export interface TableRow { key: string; cells: Record<string, ReactNode>; onPress?: () => void; current?: boolean; label?: string }
  /** One grouped section of rows inside `<Table />`. */
  export interface TableGroup { key: string; label: ReactNode; count?: number; rows: readonly TableRow[] }
  /** One editable or read-only field inside `<Fields />`. */
  export interface FieldItem { name: string; label?: ReactNode; kind?: "text" | "number" | "yesno" | "choice" | "date" | "list" | "long"; choices?: readonly string[]; value: unknown; readOnly?: boolean }
  /** One tab inside `<Tabs />`. */
  export interface TabItem { key: string; label: ReactNode; count?: number; icon?: IconName }
  export function Button(props: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type"> & { kind?: "primary" | "plain" | "quiet"; small?: boolean; busy?: boolean; icon?: IconName }): ReactNode;
  export function Tabs(props: { label: string; tabs: readonly TabItem[]; current: string; onChange: (key: string) => void }): ReactNode;
  export function Table(props: { label: string; columns: readonly TableColumn[]; rows?: readonly TableRow[]; groups?: readonly TableGroup[]; sort?: { by: string; dir: "asc" | "desc" }; onSort?: (key: string) => void; more?: { label: string; onPress: () => void; busy?: boolean } }): ReactNode;
  export function Fields(props: { label?: string; fields: readonly FieldItem[]; onSave?: (name: string, value: unknown) => Promise<unknown> | void }): ReactNode;
  export function Drawer(props: { open: boolean; onClose: () => void; title?: ReactNode; label?: string; children?: ReactNode }): ReactNode;
  /** What shows when there is nothing yet. Level 24: `title`, what this will become; `action`, the one thing that
   *  starts it (an older app draws the line alone: say the way in the words too). */
  export function Empty(props: { icon?: IconName; title?: ReactNode; action?: { label: string; onPress: () => void }; children?: ReactNode }): ReactNode;
  /** Bundled 1.5px stroke SVG icon (1.75px in Daylight; level 23). Decorative by default; give `label` when standalone. */
  export function Icon(props: { name: IconName; size?: number; strokeWidth?: number; label?: string; className?: string }): ReactNode;
  /** Compact responsive KPI strip: 2–3-up horizontally on a phone, up to 4-up on desktop (level 23). */
  export function StatGrid(props: { items: readonly StatItem[]; columns?: 2 | 3 | 4; label?: string }): ReactNode;
  /** Accessible toggle switch (`role="switch"`, 44px touch target; level 23). */
  export function Switch(props: { checked: boolean; onChange: (checked: boolean) => void; label?: ReactNode; says?: ReactNode; disabled?: boolean; busy?: boolean; id?: string }): ReactNode;
  /** Selectable pill/chip group for filters, tags, and type pickers (single or multi-select; level 23). */
  /** `labelled`: the label shown above the chips (level 24); without it, said to a screen reader only. */
  export function ChipGroup<T extends string>(props: { label: string; options: readonly ChipOption<T>[]; value: T; onChange: (value: T) => void; multiple?: false; wrap?: boolean; labelled?: boolean }): ReactNode;
  export function ChipGroup<T extends string>(props: { label: string; options: readonly ChipOption<T>[]; value: readonly T[]; onChange: (value: T[]) => void; multiple: true; wrap?: boolean; labelled?: boolean }): ReactNode;
  /** Responsive master-detail container: side-by-side on desktop (>= 960px), stack + back button on phone (level 23). */
  export function Split(props: { list: ReactNode; detail?: ReactNode; open: boolean; onBack?: () => void; backLabel?: string; empty?: ReactNode; ratio?: "default" | "even"; className?: string }): ReactNode;
  /** A titled group of the screen: an <h2> at the head size (`display`: the display face), a quiet `note`, an `aside`
   *  (an action) at its right (level 24). */
  export function Section(props: { title: ReactNode; note?: ReactNode; aside?: ReactNode; display?: boolean; children?: ReactNode }): ReactNode;
  /** The one thing this screen is about: a `value` in the display face, its `title`, a `kicker`, a `note`, `actions` and a
   *  `media` beside the figure (on a phone too), on the accent's tint or a `tone`'s; one per screen (level 24). `plain`:
   *  no surface, on the page with a rule under it (a `tone` an edge at its start; level 25). */
  export function Lead(props: { kicker?: ReactNode; title: ReactNode; value?: ReactNode; note?: ReactNode; tone?: Tone; media?: ReactNode; actions?: ReactNode; plain?: boolean }): ReactNode;
  /** Something to know or to do, in the flow of the page: a tone's tint, an edge and an icon, a title, one action (level 24). */
  export function Callout(props: { tone?: Tone; icon?: IconName; title?: ReactNode; action?: { label: string; onPress: () => void }; children?: ReactNode }): ReactNode;
  /** A record's facts to read, label over value, one to three across (two from 640px by default; level 24). */
  export function Facts(props: { items: readonly { label: ReactNode; value: ReactNode; icon?: IconName }[]; columns?: 1 | 2 | 3 }): ReactNode;
  /** A line of values (oldest first), small, the last one dotted; `label` says the finding in words (level 24). */
  export function Spark(props: { values: readonly number[]; label: string; tone?: Tone }): ReactNode;
  /** One bar of `Bars`: its name, its value, a `tone`, and its own `limit` (marked; what is past it hatched). */
  export interface BarItem { key?: string; label: string; value: number; tone?: Tone; limit?: number }
  /** A few values as bars, named and with their figures (down, on each bar's end; across, beside them): down, or `across`; `max` the full length; `format` writes each
   *  figure; `target` a dashed line through them all, named; `label` the finding in words; `table` the figures as a table
   *  for a screen reader (level 24). */
  export function Bars(props: { items: readonly BarItem[]; label: string; max?: number; format?: (n: number) => string; across?: boolean; table?: boolean; target?: { value: number; label: string } }): ReactNode;
  /** How far along as a ring (`value` of `of`), with `children` in its middle; `label` is what a screen reader says (level 24). */
  export function Ring(props: { value: number; of: number; label: string; tone?: Tone; children?: ReactNode }): ReactNode;
  /** One series of a `Trend`: its `name` (written at its line's end), its points (`x` a number, a date (`2026-12-19`) or a label, oldest first), a `tone`. */
  export interface TrendSeries { name: string; points: readonly { x: string | number; y: number }[]; tone?: Tone }
  /** Up to four series as lines, each its own dash and end mark and named at its end; up to five x under it, evenly
   *  spaced, the ends always, three on a phone (`formatX` writes one; a date is "Nov 17" by itself; level 25), the lowest
   *  and highest y beside it (`format`); `area` shades under each; `target` a dashed line across, named; `label`
   *  the finding in words; `table` the figures as a table for a screen reader. Numbers and dates ("2026-12-19") are on a
   *  scale, in their own order; word x keep each series' order, and `order` (the words in order; for words only) says
   *  it where they can't, as when one series has Mon and another Tue; it wins over any series, as an earlier series
   *  wins over a later one (level 25). */
  export function Trend(props: { series: readonly TrendSeries[]; label: string; area?: boolean; format?: (n: number) => string; formatX?: (x: string | number) => string; table?: boolean; target?: { value: number; label: string }; order?: readonly string[] }): ReactNode;
  /** A card of a `Board`: `onPress` makes the whole card one button; `tags` are words (each drawn as a `Tag`) or parts;
   *  `tone` an edge at its start in a status's colour (say it in its words too; level 25). Its button is named by its
   *  title; its Move button is "Move <title>". */
  export interface BoardItem { key: string; title: ReactNode; meta?: ReactNode; tags?: readonly ReactNode[]; tone?: Tone; onPress?: () => void }
  /** A column of a `Board`: its title over a rule, no box of its own; a `tone` colours the rule (its title says the status). */
  export interface BoardColumn { key: string; title: ReactNode; tone?: Tone; items: readonly BoardItem[] }
  /** Stages of work as columns of cards, side by side from 960px, a column most of the screen on a phone. With `onMove`
   *  a card moves by its Move button (a drawer of the columns) or Shift with an arrow key; no drag (level 25). */
  export function Board(props: { label: string; columns: readonly BoardColumn[]; onMove?: (itemKey: string, toColumn: string) => void }): ReactNode;
  /** One item of a `Timeline`: `at` its moment (a date alone has no time drawn), an `icon` or a dot in its `tone`. */
  export interface TimelineItem { key: string; at: Date | string | number; title: ReactNode; meta?: ReactNode; icon?: IconName; tone?: Tone; body?: ReactNode; onPress?: () => void }
  /** What happened, in the order given, under a heading a day (`when.day`), on a line with a mark per item (level 25). */
  export function Timeline(props: { label: string; items: readonly TimelineItem[] }): ReactNode;
  /** A month's days as a grid, weeks from Monday: `month` "2026-12"; `counts` a number a day ("2026-12-19": 3), a dot and
   *  the figure, in the accent or `tone`'s colour; `marks` a tone a day (say what it means in words beside it); today's
   *  number on an ink disc; `selected` outlined. `onSelect` makes each day a button, walked with the arrow keys, Home and
   *  End; `onMonth` adds previous and next (level 25). */
  export function Month(props: { month: string; counts?: Readonly<Record<string, number>>; marks?: Readonly<Record<string, Tone>>; selected?: string; onSelect?: (day: string) => void; onMonth?: (month: string) => void; label: string; tone?: Tone }): ReactNode;
  /** Tinted monogram or icon badge for Vaults, People, and Applets (level 23). */
  export function Mark(props: { icon?: IconName; text?: string; tone?: Tone; size?: "sm" | "md" | "lg"; label?: string }): ReactNode;
  export function Loading(props: { children?: ReactNode }): ReactNode;
  /** `action`: buttons or links beside Try again (an older app leaves them out). */
  export function Problem(props: { error?: unknown; onRetry?: () => unknown; action?: ReactNode; children?: ReactNode }): ReactNode;
  /** The microphone button: the app's own recorder, for as long as the person records. With `note`, a voice note:
   *  `note(body, at)` makes the record your way, with `body` as its words for now and `at` when it began, and the hub writes the words in; a long
   *  one is sent while it records (a vault that transcribes long audio itself takes it as one file on Send instead). A note whose sound the vault refused is kept on the device with Send again: once
   *  that lands, `onRecorded` is called again for it with `again: true`. Without `note`, `onRecorded` gets the sound as
   *  one file (a long one also `parts`, its pieces). */
  export function Record(props: { note?: undefined; onRecorded: (r: { bytes: ArrayBuffer; type: string; duration: number; parts?: ArrayBuffer[] }) => unknown; label?: string; max_s?: number; disabled?: boolean; kind?: "primary" | "plain" | "quiet"; small?: boolean; children?: ReactNode }): ReactNode;
  export function Record<R extends { id: string; updatedAt?: string | null }>(props: { note: (body: string, at: Date) => Promise<R>; onRecorded?: (r: { note: R; type: string; duration: number; again?: true }) => unknown; transcribe?: boolean; diarize?: boolean | "auto"; label?: string; max_s?: number; disabled?: boolean; kind?: "primary" | "plain" | "quiet"; small?: boolean; children?: ReactNode }): ReactNode;
  /** `id`: the record's, in its own vault: the pictures attached to it are drawn. `fetchBlob`: a picture's bytes, in place
   *  of `id`'s (Vault's, for a record of any vault). `onView`: open a stored file in the shared viewer. */
  export function Note(props: { id?: string; body: string; path?: string; tags?: readonly string[]; fields?: Record<string, unknown>; onLink?: (target: string) => void; /** with onLink: does a [[wikilink]]'s target lead to a note (false: drawn as not there yet) */ linkExists?: (target: string) => boolean; fetchBlob?: (src: string) => Promise<Blob>; onView?: (src: string, among?: readonly string[]) => unknown }): ReactNode;
  /** Safe prose-only inline token rule (e.g. `@mentions`) passed to `<Markdown tokens={…} />`. `resolve`'s `href`: http(s), mailto,
   *  tel or relative (a `<vault>:<ULID>` is the kit's own); another scheme is dropped, and `renderToken` gets the token without it. */
  export interface MarkdownToken { kind: string; pattern: RegExp; resolve?: (match: RegExpExecArray) => { label?: string; href?: string; className?: string } | null }
  /** Token match passed to `<Markdown renderToken />`. */
  export interface MarkdownTokenMatch { kind: string; raw: string; label: string; href?: string }
  /** Link render callback for `<Markdown renderLink={…} />` (safe hrefs only). */
  export type MarkdownLinkRenderer = (link: { href: string; target: string; kind: "wiki" | "note" | "web"; className?: string; children: ReactNode }) => ReactNode;
  /** Token render callback for `<Markdown renderToken={…} />`. */
  export type MarkdownTokenRenderer = (token: MarkdownTokenMatch) => ReactNode;
  /** Lightweight GFM/CommonMark markdown for chat, cards, and feeds (level 21). `compact` tightens spacing and headings; fenced code blocks include language header + Copy; `onLink`/`renderLink` and `tokens`/`renderToken` customize links and `@mentions` safely. */
  export function Markdown(props: { text: string; compact?: boolean; breaks?: boolean; copyCode?: boolean; /** the note it is in: a [[wikilink]] resolves from there */ path?: string; onLink?: (target: string) => void; /** with onLink: does a [[wikilink]]'s target lead to a note */ linkExists?: (target: string) => boolean; renderLink?: MarkdownLinkRenderer; tokens?: readonly MarkdownToken[]; renderToken?: MarkdownTokenRenderer; className?: string }): ReactNode;
  /** Reactive hook reading the normalized attachments on a record (`vault.attachments`, level 19). */
  export function useAttachments(recordId: string | null | undefined): [Attachment[], { ready: boolean; error: unknown; reload(): Promise<void> }];
  /** Renders all attachments on a record, deduping any already drawn inline by a `<Note id={record} />` on the same screen (level 19). */
  export function Attachments(props: { record: string; add?: boolean | { accept?: string; camera?: boolean; multiple?: boolean; label?: ReactNode }; onRemove?: (attachment: Attachment) => unknown }): ReactNode;
  /** Draws one attachment for its `kind` (`"thumb" | "row" | "full"`); tapping opens the shared Media Viewer (level 19). */
  export function Attachment(props: { of: Attachment; as?: "thumb" | "row" | "full"; record?: string; among?: readonly Attachment[]; onPress?: (attachment: Attachment) => void; onRemove?: (attachment: Attachment) => unknown }): ReactNode;
  /** Lazy, aspect-sized photo grid; tapping any item opens the shared Media Viewer with `among` swipe navigation (level 19). */
  export function Gallery(props: { of: readonly Attachment[]; record?: string; columns?: number; onPress?: (attachment: Attachment) => void; onRemove?: (attachment: Attachment) => unknown }): ReactNode;
  /** App-owned audio player control wired to the shell's single-sound audio service, with optional transcript (level 19). */
  export function Player(props: { of: Attachment; transcript?: boolean | string; record?: string; vault?: string }): ReactNode;
  /** File picker or camera trigger calling unified `vault.attach` with progress feedback (level 19). */
  export function Attach(props: { to: string | ((files: (PickedFile | { name: string; type: string; bytes: ArrayBuffer })[]) => unknown); accept?: string; camera?: boolean; multiple?: boolean; onAttached?: (attached: Attachment[]) => void; kind?: "primary" | "plain" | "quiet"; small?: boolean; disabled?: boolean; children?: ReactNode }): ReactNode;
  export function Link(props: { to: string; from?: string; children?: ReactNode }): ReactNode;
  export function Linked(props: { text: string; web?: boolean }): ReactNode;
  export const link: {
    /** a note's address on its hub; throws when it has none here (does the applet ask for open?) */
    to(record: string | { id: string }): Promise<string>;
    follow(target: string, opts?: { from?: string; choose?: boolean }): Promise<boolean>;
    open(record: string | { id: string }): Promise<boolean>;
    parse(text: string): unknown;
    find(text: string): unknown[];
  };
  export function toast(text: string, opts?: { error?: boolean }): void;
  export function still(): boolean;
  export function useSaved<T>(key: string, initial: T): [T, (next: T | ((prev: T) => T)) => void];
  /** Where an applet's settings record is kept: the applet's own vault through `vault` by default. */
  export interface SettingsStore {
    get(path: string): Promise<{ id: string; updatedAt?: string | null; fields?: Record<string, unknown> | null; body?: string | null } | null>;
    create(rec: { path: string; body: string; fields: Record<string, unknown> }): Promise<{ id: string }>;
    update(id: string, change: { if_updated_at?: string; body: string; fields: Record<string, unknown> }): Promise<{ id: string }>;
  }
  export interface SettingsOptions<T> {
    /** What the choices mean, in plain words: the record's body under its heading. */
    explain?: (values: T) => string;
    /** The applet's name as the body says it (the record's name by default). */
    title?: string;
    /** Where the record is kept (default: this vault, through `vault`; `settings.vaults(key)`: a vault through `vaults`). */
    store?: SettingsStore;
    /** useSettings only: what the record is written with the first time the applet runs and has none (the defaults, or
     *  the choices it really starts with), so the person and their AI see its choices in their vault from the start.
     *  Written only in a vault of the person's own this device may change, asking no one; `false`: not until a save. */
    initialSave?: T | (() => T) | false;
  }
  /** An applet's settings record, `Parachute/Settings/<name>` (level 14; a rule naming it, level 15): its fields hold the
   *  choices, its body says what they mean. Ask for it in `access` like any note:
   *  `{ path: "Parachute/Settings/<name>", verbs: [read, create, update] }`. A legacy `Settings/<name>` is read when the
   *  new one isn't there. Never the applet's own record, never `useSaved` (one device only). Reading writes nothing;
   *  `save` makes or changes it. */
  export const settings: {
    <T extends Record<string, unknown>>(name: string, defaults: T, opts?: SettingsOptions<T>): {
      path: string;
      read(): Promise<{ values: T; saved: boolean }>;
      save(values: T): Promise<T>;
      body(values: T): string;
    };
    /** The store for a vault reached through `vaults` (an applet held to the vault the person picked). */
    vaults(key: string): SettingsStore;
  };
  /** An applet's settings as state (level 14): the defaults, then the record's choices once read; `save` shows the new
   *  choices at once and keeps them in `Parachute/Settings/<name>`. With none there, it is written the first time with
   *  `initialSave` (or the defaults), in a vault of the person's own this device may change. */
  export function useSettings<T extends Record<string, unknown>>(name: string, defaults: T, opts?: SettingsOptions<T>): [T, (next: T) => Promise<void>, { ready: boolean; saved: boolean; error: unknown; reload(): Promise<void> }];
  /** The look as values (null until the app has sent it): every token by its CSS variable's name without the `--`
   *  (`theme.accent`, `theme["accent-solid"]`, `theme.ink`, `theme.bg`, `theme.surface`, `theme.line`, …), and these.
   *  Each is text: Daylight is `theme.daylight === "true"`. */
  export interface AppletTheme {
    scheme: "light" | "dark";
    density: "compact" | "regular" | "roomy";
    corners: "sharp" | "soft" | "round";
    /** "still": nothing should move (reduced motion, Daylight, a still theme); `still()` says the same */
    motion: "flowing" | "still";
    /** "daylight" on a Daylight screen, as `daylight` is "true" */
    look: "paper" | "ink" | "daylight";
    daylight: "true" | "false";
    hour: "morning" | "midday" | "evening" | "night";
  }
  export function useTheme(): (AppletTheme & Record<string, string>) | null;
  export function voiceNote<R extends { id: string; updatedAt?: string | null; body_rev?: string | null }>(recording: { bytes: ArrayBuffer; type: string; duration: number; parts?: ArrayBuffer[] }, create: (body: string) => Promise<R>, opts?: { transcribe?: boolean; diarize?: boolean | "auto" }): Promise<R>;
  export function useTranscripts(bodies: readonly (string | null | undefined)[], reload: () => unknown, opts?: { every?: number; times?: number }): { /** the line to show while this note waits for its words; null once they are in */ say(body: string | null | undefined): string | null; /** the note's text without the hub's marker */ strip(body: string | null | undefined): string; again(): void; /** the reads by themselves ran out with a note still waiting: offer "Check again" (again(), then read) */ stalled?: boolean };
  export const when: {
    time(t: unknown): string;
    day(t: unknown, now?: Date): string;
    date(t: unknown, now?: Date): string;
    short(t: unknown, now?: Date): string;
    full(t: unknown, now?: Date): string;
    ago(t: unknown, now?: Date): string;
    /** "2026-11-17 09-41", a moment in a note's name; now when no moment is given (level 25: an older app answers ""), "" for one given that isn't a moment (a field not there). */
    stamp(t?: unknown): string;
    path(t: unknown, seconds?: boolean): string;
    /** The local day as `YYYY-MM-DD` (today when no moment is given), never the UTC one. */
    ymd(t?: unknown): string;
    /** "Nov 17", whatever day it is: an axis, a label that mustn't become "Mon" near today (level 24). */
    md(t: unknown): string;
    /** "November", or "November 2025" in another year (level 24). */
    month(t: unknown, now?: Date): string;
    /** "Nov", whatever year ("N" with `"narrow"`): an axis, a strip of months (level 25). */
    monthShort(t: unknown, form?: "short" | "narrow"): string;
    /** "Mon", whatever day it is ("Monday" with `"long"`, "M" with `"narrow"`); never `getDay` and words of your own (level 25). */
    weekday(t: unknown, form?: "short" | "long" | "narrow"): string;
    /** How long until: "now", "in 5m", "in 3h", then as `short`; a moment past says `ago` (level 24). */
    until(t: unknown, now?: Date): string;
    /** A length of time from milliseconds: "45s", "12m", "1h 20m", "2d 3h" (level 24). */
    duration(ms: number): string;
    parse(t: unknown): Date | null;
  };
  /** Numbers said one way, in the person's language (level 24); "" for what isn't a finite number. */
  export const num: {
    /** "1,204", at most `digits` (1) after the point. */
    count(x: number, digits?: number): string;
    /** "1.2K", "3.4M": short enough for a tile or an axis. */
    compact(x: number): string;
    /** "42%" from 0.42; `digits` (0) after the point. */
    percent(x: number, digits?: number): string;
    /** "$1,234.50" from 1234.5 and "USD": an amount in a currency, by its ISO code. */
    money(x: number, currency: string): string;
  };
}

/** A component from a vault (`import Events from "component:events"`): a React component, its props its own. */
declare module "component:*" {
  const Component: (props: Record<string, unknown>) => import("react").ReactNode;
  export default Component;
}
