// vault module (copied from the Uni app's src/interface/modules/vault.ts): a REST subset compatible with surface-client's VaultClient,
// served over the frame. Every read is checked against the granted
// `vault.read` path prefixes, and so is every note that comes back (whatever
// key it was looked up by), so search, tag and id lookups can't leak.
//   GET   /api/vault
//   GET   /api/notes?path_prefix&tag&search&limit&id&path&include_content&include_metadata
//              &order_by&sort&offset&meta[field]&meta[field][op]&include_links
//   GET   /api/notes/:idOrPath?include_content&include_links
//   GET   /api/tags                                      the tags on the notes in its folders, each with its count
// The hub's own query words (T-476, docs/WRITE-AN-APPLET.md "Reading"): order, page and filter by a field, asked of
// the hub with the folder pinned and judged again on what comes back. Ordering by link count is not one of them (it
// counts links to notes outside the folders). A link comes back only when the note at its other end is in the folders
// too; the tags are counted from the folders' own notes, never the vault's whole list.
// Two writes (each single, or a batch `{notes: [...]}` of up to LIMITS.maxBatch), only for a grant that names them (a contract 2 sealed manifest):
//   POST  /api/notes            {path, content, types?, tags?, metadata?} | {notes: [...]}   new record(s), each path inside a `vault.create` folder
//   PATCH /api/notes/:idOrPath  {if_updated_at, if_body_rev?, content?, metadata?, types?: {add?, remove?}, tags?: {add?, remove?}}
//   PATCH /api/notes            {notes: [{id, if_updated_at, if_body_rev?, content?, metadata?, types?, tags?}, ...]}
//                                                          change(s) to record(s) inside `vault.update` folders, in one call
// A long note's write comes as bytes beside the request (contract.ts maxWriteBytes), read here as the same JSON text.
// Typed records end to end (T-476): a write may set a record's fields (`metadata`, merged; null removes a key: plain
// values only, never `published`), and give or take away the types its card names for that folder (what it opens
// there, `fields.opens`: "Open book notes in Books/"), so what an applet changes is what an AI reads back. No other
// type or tag (a tag can publish a note to the web: the vault's `publish`, or one its owner named), no links, move or
// force. A new note also gets the type the applet opens there (opens.ts `typesFor`), sent as a type. A write never touches a
// code note (HTML, TSX, JSX) or a note tagged `applet`, `component` or `parachute-pointer` (an applet can't rewrite itself, another, a component or a pointer),
// never gives or takes away one of those names or any `parachute-*` one, never changes the fields or tags of a note
// carrying a `parachute-*` name (the app's own: its settings), and is judged on the note as it is read now. A session
// that has ended writes nothing.
// One call beside the REST subset (docs/design/KEYRING.md): `vault.attach {noteId, bytes, type, transcribe?}` adds a
// file to a note the grant lets it change (the same judgment as a PATCH), through the hub's own upload and attach
// routes; `transcribe` asks the hub to transcribe audio. The kit names it `uni.vault.attach(noteId, bytes, type, {transcribe})`.
// And `vault.file {id, path}`: the bytes of a picture attached to a record in its `vault.read` folders, to draw its
// pictures, or of a short sound, to play it (docs/design/PICTURES.md): only one the hub lists as that record's own, the
// same check as `vaults.file` (which hands over pictures alone), and a sound's first bytes its type's.
// The kit names it `uni.vault.file(id, path)`, a Blob; the kit's Note asks it by itself when given the record's `id`.
// And `vault.watch {pathPrefix}` / `vault.unwatch {id}` (T-476, docs/design/JOBS.md): the changes to the notes under one
// of its read folders as they land (the vault's live query), each judged as a read is, as events `vault.events {id,
// upsert | remove}`: first what is there now (so a change between its own read and the watch is never lost), then
// each change; a remove only for a note it was shown, so it never learns of a note outside its folders. After a
// dropped connection, what changed meanwhile comes as upserts and removes. Eight at a time; each snapshot costs one.
// And `vault.attachFrom {noteId, from, path}`: a picture already attached to record `from` (one it reads) attached to
// `noteId` too (one it may change, judged as `attach` is), through the hub's attach route: no new bytes, so a picture
// shown on a second record is that record's own as well. It never attaches a file it couldn't already name.

import { CODE_PATH, codeKindOf, isCodeExtension } from "../code.ts";
import { attachedMedia, attachmentLists, bareName, checkListedAttachment, DEFAULT_TEXT_WINDOW, displayNameOfPath, embedMarkdown, extensionFor, FILE_MAX, fileKind, imageDimensions, isSafeTextBytes, listedPicture, MAX_TEXT_WINDOW, mediaType, normalizeAttachments, sliceTextWindow, storagePath, type Attachment, type AttachmentKind } from "../files.ts";
import { ContractError, ERROR_CODES, folderWithin, hasHidden, hasOnly, inScope, LIMITS, plain, safePrefix, type ErrorCode } from "../contract.ts";
import { canSealedAppletRead, canSealedAppletReadRecord, canSealedAppletWrite, canSealedAppletWriteRecord, canVaultsWriteRecord, type RecordRef } from "../tiers.ts";
import type { CallCtx, UniModule } from "../router.ts";
import type { Resolved } from "../needs.ts";
import { typesFor, type Opens } from "../opens.ts";
import type { FetchResult } from "./frameFetch.ts";
import type { ChosenFile } from "./app.ts";
import { asManifest, asManifests, type Manifest, type Progress } from "../upload.ts";
import { refusedWords } from "../../vault/refused";
import type { Rec, Sent } from "../../shell/recorder/types.ts";
import { linksOf, ownLinksTo } from "../../vault/links";
import { BUILTINS } from "../../vault/builtins";
import { MAX_THUMB_WIDTH, MIN_THUMB_WIDTH, resizeImage, type MediaCache } from "../../vault/mediaCache";
import { cappedBytes, MEDIA_MAX, TOO_LARGE, type MediaViewerItem, type MediaViewerSession } from "../../shell/mediaViewerState";
import { audioSegmentPaths } from "../../shell/audioPlayer";
import { isDiarizeOption, parseTranscribeProgress, parseTranscribeStatus, type DiarizeOption, type VaultTranscriptionInfo } from "../../vault/transcription";

export type PathRow = { id: string; path: string | null; extension?: string | null; updatedAt?: string | null };
/** One end of a link as the hub summarises it (`include_links`). */
export type LinkEnd = { id: string; path?: string | null; tags?: string[] | null; metadata?: Record<string, unknown> | null; createdAt?: string | null; updatedAt?: string | null };
/** A link on a note, both ways (`include_links`): the note it leaves and the one it reaches, each summarised. */
export type NoteLink = { sourceId: string; targetId: string; relationship?: string | null; metadata?: Record<string, unknown> | null; createdAt?: string | null; sourceNote?: LinkEnd | null; targetNote?: LinkEnd | null };
export type VaultNote = { id: string; path?: string | null; extension?: string | null; content?: string | null; tags?: string[] | null; types?: string[] | null; metadata?: Record<string, unknown> | null; createdAt?: string | null; updatedAt?: string | null; body_rev?: string | null;
  /** schema 34 and before: every link hydrated; from 35 (`links_shape: "v35"`, records.ts) the engine's groups, which
   *  `linksIn` hands on in the hydrated shape this module has always answered in (src/vault/links.ts) */
  links?: NoteLink[] | Record<string, unknown> | null; links_shape?: "v35";
  /** Attachments hydrated inline by the hub (`include_attachments=true`) or kept store. */
  attachments?: unknown[] | null };
/** A folder's notes as the hub orders, pages and filters them (`query`): what the module passes on, checked. */
/** `alsoTag`: the notes must carry it too (all of them, the hub's tag_match=all): `type` asked with a `tag`. */
export type FolderQuery = { limit: number; offset: number; tag: string | null; alsoTag?: string | null; search: string | null; content: boolean; links: boolean; attachments?: boolean; orderBy: string | null; sort: "asc" | "desc" | null; meta: [string, string][] };
/** What `vault.aggregate` does with the records: core's two rollups (`sum` needs a `groupBy` and a numeric field). */
export type AggregateOp = "count" | "sum";
/** A folder-scoped rollup as the module passes it on: `exclude`, the app's own names, whose records it never counts. */
export type AggregateDepsQuery = { op: AggregateOp; field: string | null; groupBy: string | null; tag: string | null; type: string | null; meta: [string, string][]; exclude: string[] };
/** One grouped aggregate result bucket. */
export type AggregateBucket = { group: string | null; value: number | null };
/** One ungrouped aggregate result. */
export type AggregateScalar = { value: number | null };
/** A change to a record's types or tags: names to add and to remove. */
export type NameChange = { add?: string[]; remove?: string[] };
/** A change to a record's typed links: targets and relationships to add or remove. */
export type LinkChange = { add?: { target: string; relationship: string }[]; remove?: { target: string; relationship: string }[] };
/** What a typed write sets beside the text: fields (merged; null removes a key), types, tags, links, and an optional body_rev guard. */
export type RecordChange = { metadata?: Record<string, unknown>; types?: NameChange; tags?: NameChange; links?: LinkChange; if_body_rev?: string };
/** One validated record in a batch create (`createMany`). */
export type CreateItem = { path: string; content: string; tags: string[]; more?: { types?: string[]; metadata?: Record<string, unknown> } };
/** One validated change in a batch update (`saveMany`). */
export type UpdateItem = { id: string; content?: string; ifUpdatedAt: string; more?: RecordChange };
export type VaultDeps = {
  /** Newest paths under `pathPrefix` (or across the vault when omitted/empty), up to `limit` (default 500). */
  listPaths(pathPrefix?: string, limit?: number): Promise<PathRow[]>;
  /** By id or path; rejects when missing. `links`: with its links, both ways (`include_links`). `attachments`: inline attachments. */
  getNote(ref: string, o?: { links?: boolean; attachments?: boolean }): Promise<VaultNote>;
  search(query: string, limit: number, pathPrefix: string | null): Promise<{ id: string; path: string | null; snippet: string }[]>;
  /** The newest notes under a folder with their tags and metadata, no content, in one ask. Absent: fields are read note by note. */
  listFields?(pathPrefix: string, limit: number): Promise<VaultNote[]>;
  /** The newest notes under a folder (with a tag, when given) with their tags, metadata and, when asked, content, in one
   *  ask. Absent, or failing: they are read note by note, as before. */
  list?(pathPrefix: string, o: { limit: number; tag: string | null; content: boolean; attachments?: boolean }): Promise<VaultNote[]>;
  /** The notes under a folder as the hub orders, pages and filters them, with their tags and metadata (and content and
   *  links when asked). Absent: those query words are refused (400). */
  query?(pathPrefix: string, q: FolderQuery): Promise<VaultNote[]>;
  /** Folder-scoped aggregation over records matching `pathPrefix` and filters (`GET /api/records?aggregate[...]`). */
  aggregate?(pathPrefix: string, q: AggregateDepsQuery): Promise<unknown>;
  /** The same reads, answered at once from what was read before while the hub is asked behind it (vault/readCache.ts),
   *  for a frame that draws itself again when told the hub's answer differs (the kit's `x-parachute-redraws`). Writes,
   *  and the reads a write is judged on, never use these. */
  kept?: Pick<VaultDeps, "listPaths" | "getNote" | "search" | "listFields" | "list" | "query">;
  /** A new note at `path` with these tags, and these types and fields (refused when one is there). Absent: the host can't write, and every write is 405. */
  create?(path: string, content: string, tags: string[], more?: { types?: string[]; metadata?: Record<string, unknown> }): Promise<VaultNote>;
  /** Batch-create notes in one hub call (all-or-none on hubs with batch REST). Absent: falls back to sequential `create` inside the shell. */
  createMany?(items: readonly CreateItem[]): Promise<VaultNote[]>;
  /** A change to the note `id` (new content, when given, and `more`), only if it is still at `ifUpdatedAt`; a rejection whose message starts "conflict:" is a conflict. */
  save?(id: string, content: string | undefined, ifUpdatedAt: string, more?: RecordChange): Promise<VaultNote>;
  /** Batch-update notes in one hub call (or sequential fallback inside the dep for hubs without batch PATCH). Absent: falls back to sequential `save` inside the shell. */
  saveMany?(items: readonly UpdateItem[]): Promise<VaultNote[]>;
  /** Upload the bytes to the vault's storage and attach them to the note `id`. Absent: the host can't, and attach is not_granted. */
  attach?(id: string, bytes: ArrayBuffer, type: string, transcribe: boolean, meta?: { name?: string; width?: number; height?: number; seconds?: number; diarize?: DiarizeOption }): Promise<{ id?: string; path: string; mimeType?: string }>;
  /** Detach an attachment by its attachment id from note `id`. Absent: detach is not_granted. */
  detach?(id: string, attachmentId: string): Promise<void>;
  /** The note `id`'s attachments as the hub lists them ({path: `<date>/<file>`, mimeType}). Absent (with `file`): no
   *  file is handed to the applet, and `file` is not_granted. */
  attachments?(id: string): Promise<unknown>;
  /** The bytes of a file in the vault's storage (`<date>/<file>`). Asked only for one the hub lists as the note's own. */
  file?(path: string): Promise<Blob>;
  /** Attach a file already in the vault's storage (`<date>/<file>`) to the note `id`. Absent: attachFrom is not_granted. */
  attachPath?(id: string, path: string, mimeType: string): Promise<{ id?: string; path: string; mimeType?: string }>;
  /** A file the person picked, carried onto the note `id` in pieces (upload.ts), the note's `upload` field saying what
   *  landed. Absent: upload is not_granted. */
  upload?(id: string, file: ChosenFile, progress: (p: Progress) => void, closed: () => boolean): Promise<Manifest>;
  /** One of the applet's long recordings (shell/recorder), carried onto the note `id` part by part, each attached with
   *  its number so the hub transcribes it part by part (shell/recorder/send.ts). Absent: not_granted. */
  sendRecording?(id: string, from: RecordingSource, transcribe: boolean, progress: (sent: number, parts: number) => void, closed: () => boolean, diarize?: DiarizeOption): Promise<{ parts: number; done?: false }>;
  /** The vault's live query for the notes under a folder, without their content: what is there on each (re)connect,
   *  then each change. Returns the function that stops it. Absent: watch is not_granted. */
  watch?(pathPrefix: string, on: (e: WatchEvent) => void): () => void;
  /** The vault's normalized transcription readiness (cached per session from `GET /api/vault`). */
  transcription?(): Promise<VaultTranscriptionInfo | null>;
};
/** One of the applet's own writes kept on this device until its vault can be reached (vault/outbox, `vault.queue`). */
export type QueuedRow = {
  id: string;
  record: string;
  kind: "create" | "change" | "attach";
  path: string | null;
  state: string;
  /** needs-sign-in for this one alone (the vault refused it): others still go. "read-only": the sign-in may not write;
   *  "this-one": something else it may not do there (`last` says what) */
  refused?: "read-only" | "this-one";
  madeAt: string;
  last: string | null;
  recording?: string | null;
  attachment?: { name: string; type: string; kind: AttachmentKind; size: number; width?: number; height?: number; seconds?: number };
  copy?: { id: string; path: string; of: string } | null;
};
/** A write to keep for later, judged here against the grant first. */
export type QueuedWrite =
  | { kind: "create"; item: CreateItem; after: string[]; madeAt?: string }
  | { kind: "change"; id: string; path: string | null; content?: string; more: RecordChange; base: { updatedAt: string; bodyRev: string | null } | null; after: string[] }
  | { kind: "attach"; id: string; path: string | null; bytes: ArrayBuffer; type: string; name?: string; width?: number; height?: number; seconds?: number; transcribe: boolean; diarize?: DiarizeOption; after: string[] }
  | { kind: "attachRecording"; id: string; path: string | null; recording: string; subject: string; inherits?: string[]; sheetFor?: string; type?: string; transcribe: boolean; diarize?: DiarizeOption; after: string[] };
/** What waits on this device to go to the applet's vault, its own items only (vault/outbox/applet.ts). Absent: the host
 *  keeps nothing for later, and `vault.queue` is not_granted. */
export type AppletOutbox = {
  /** Answers only once it is kept on disk: its row. `folders`: what the grant lets it add to and change now. */
  queue(w: QueuedWrite, folders: { create: string[]; update: string[] }): Promise<QueuedRow>;
  /** Wait until the store has read from disk (prevents empty race on page reload). */
  ready?(): Promise<void>;
  /** Its own items: waiting, needing the person, and those sent in the last week. */
  mine(): QueuedRow[];
  /** A create of its own not sent yet, as the record it will be (read your own writes); null for any other id. */
  created(id: string): VaultNote | null;
  /** Whether an unsent create of its own was queued through the `vaults` module (full-vault tier scope). */
  createdViaVaults?(id: string): boolean;
  /** Called when its items change. */
  subscribe(cb: () => void): () => void;
};
/** Applet-scoped Tier-2 kept-folder controls (`vault.keep`, `vault.unkeep`, `vault.kept`). */
export type AppletKeptFolderStatus = {
  pathPrefix: string;
  files: "all" | "none";
  state: "syncing" | "ready" | "paused_cap" | "locked";
  syncedAt: number | null;
  itemCount: number;
  byteSize: number;
  skippedFiles: { recordId: string; recordPath: string | null; path: string; size: number; mimeType?: string | null; reason: "over_file_cap" | "vault_cap" }[];
  lastError: string | null;
};
export type AppletKept = {
  keep(pathPrefix: string, files: "all" | "none"): Promise<AppletKeptFolderStatus>;
  unkeep(pathPrefix: string): Promise<void>;
  kept(grantedReadFolders: readonly string[]): Promise<AppletKeptFolderStatus[]>;
};
/** Offline Tier-2 local query + kept-file read adapter (vault/kept/localReads.ts). */
export type LocalVaultReads = {
  isOffline?(): boolean;
  /** `whole`: covered by folders read whole at their last sync (so a record not kept there doesn't exist). */
  hasCoverage(prefixes: readonly string[], whole?: boolean): Promise<boolean>;
  query(params: {
    granted: readonly string[];
    prefixes: readonly string[];
    tag?: string | null;
    types?: readonly string[];
    alsoTag?: string | null;
    search?: string | null;
    meta?: readonly [string, string][];
    orderBy?: string | null;
    sort?: "asc" | "desc" | null;
    limit: number;
    offset: number;
  }): Promise<{ notes: VaultNote[]; localSearch: boolean }>;
  getNote(ref: string, granted: readonly string[]): Promise<VaultNote | null>;
  tags(granted: readonly string[]): Promise<{ name: string; count: number }[]>;
  attachments?(id: string, granted: readonly string[]): Promise<unknown[] | "not_kept">;
  file(id: string, storagePath: string, granted: readonly string[]): Promise<{ bytes: ArrayBuffer; type: string } | "not_kept">;
};
/** What the live query says: the folder's notes as they are (on each connect), a note new or changed, one gone. */
export type WatchEvent = { snapshot: VaultNote[] } | { upsert: VaultNote } | { remove: string };
/** What attachRecording says when the note a recording's send began on is gone: removed, or moved where the applet may not change it. */
export const RECORD_GONE = "gone: the record it was being sent to isn't there any more (removed, or moved out of its folders)";
/** One of an applet's long recordings, as the send needs it: what it is, its parts' bytes, and where to note what landed. */
export type RecordingSource = { /** The vault it is being sent to (its key on this device). */ vault: string; rec: Rec; subject?: string; inherits?: string[]; sheetFor?: string; part(n: number): Promise<{ bytes: ArrayBuffer; type: string }>;
  /** The whole of it as one file (null: none kept whole). */ whole(): Promise<{ bytes: ArrayBuffer; type: string } | null>; keep(sent: Sent): Promise<void>;
  /** Its send after it stopped failed (a quick sheet's: kept for its screen, with Send again). */ failed?(): void };
type AttachBytesParams = { kind: "bytes"; noteId: string; bytes: ArrayBuffer; type: string; name?: string; transcribe: boolean; diarize?: DiarizeOption; seconds?: number };
type AttachFileParams = { kind: "file"; noteId: string; file: string; id: string | null };
type AttachRecordingParams = { kind: "recording"; noteId: string; recording: string; transcribe: boolean; diarize?: DiarizeOption; id: string | null };
type AttachFromUnifiedParams = { kind: "from"; noteId: string; from: string; path: string };
type UnifiedAttachParams = AttachBytesParams | AttachFileParams | AttachRecordingParams | AttachFromUnifiedParams;
type AttachParams = { noteId: string; bytes: ArrayBuffer; type: string; transcribe: boolean; diarize?: DiarizeOption };
type FileParams = { id: string; path: string; width?: number };
type DetachParams = { id: string; path: string };
type TextParams = { id: string; path: string; offset: number; length: number };
type AttachFromParams = { noteId: string; from: string; path: string };
type UploadParams = { noteId: string; file: string; id: string | null };
type RecordingParams = { noteId: string; recording: string; transcribe: boolean; diarize?: DiarizeOption; id: string | null };
/** One refusal for a record outside the folders, one it can't find and a file not attached to it: none tells it more. */
const notAttached = () => new ContractError(ERROR_CODES.outOfScope, "only a file attached to a record it reads");
type FetchParams = { method: string; path: string; headers: Record<string, string>; body: string | null };
/** A list read in pages, kept by its words and the offset its last page ended at: where the hub was read to, the notes
 *  it kept past that page, and every note it has seen (each is listed once). */
type Resume = { at: number; ahead: (VaultNote & { path: string })[]; seen: Set<string>; time: number };

const MAX_BODY = 2 * 1024 * 1024;
const NOTE_TTL_MS = 10_000;
const CACHE_MAX = 40;
const CACHE_MAX_CONTENT = 200_000;
// include_metadata (true, or a list of fields: either way, all of them) brings each note's tags and metadata (its fields):
// one ask per folder where the host can, else note by note as a tag filter is
const NOTES_PARAMS = ["path_prefix", "tag", "type", "search", "limit", "id", "path", "include_content", "include_metadata", "order_by", "sort", "offset", "include_links", "include_attachments"];
/** `type` (query-records' word, T-476 gptsim): a type and its subtypes; several (repeated, or by commas) mean any of them.
 *  It only narrows: each is a hub ask of its own inside the folders the applet may read, each note judged again. */
const MAX_TYPES = 10;
const typesOf = (q: URLSearchParams): string[] | null => {
  const names = [...new Set(q.getAll("type").flatMap((v) => v.split(",")).map((t) => t.trim().replace(/^#/, "")).filter(Boolean))];
  return names.length <= MAX_TYPES && names.every((t) => t.length <= 100 && !hasHidden(t)) ? names : null;
};

const NOTE_PARAMS = ["include_content", "include_links", "include_attachments"];
/** The hub's query words beside the folder's: any of them asks the hub (`query`), the folder pinned. */
const HUB_WORDS = ["order_by", "sort", "offset", "include_links"];
/** `meta[field]` or `meta[field][op]` (`[in][]`, `[not_in][]` for a list): the hub's field filter. */
const META = /^meta\[([A-Za-z_][A-Za-z0-9_-]{0,63})\](?:\[(eq|ne|gt|gte|lt|lte|exists)\]|\[(in|not_in)\]\[\])?$/;
/** meta[...] values (a list's each value is one) */
const MAX_META = 40;
/** How far a list may page: the module reads the hub's pages up to offset + limit (see hubList). */
const MAX_OFFSET = 5_000;
/** The hub's page the module reads at a time, and how many more than asked it may read for the notes it drops. */
const HUB_PAGE = 200;
/** A field- or path-only list page asked for past HUB_PAGE (up to LIMITS.maxListNotes) reads the hub this many at a time. */
const HUB_PAGE_WIDE = 500;
const HUB_PAGE_FULL = 50;
const EXTRA_PAGES = 3;
/** A list going on from where its last page stopped reads this many of the hub's rows again first. */
const RESUME_BACK = 5;
/** How long a list read in pages may wait between pages and still go on (a page refused for the read budget waits). */
const RESUME_TTL_MS = 60_000;
/** Lists going on at once, per applet. */
const RESUMES_MAX = 8;
/** What a list may be ordered by: when it was made or changed, or a field (never link_count: it counts links to notes
 *  outside the folders). */
const orderable = (v: string) => v === "updated_at" || v === "created_at" || (/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(v) && v !== "link_count");
/** The tags a folder's notes carry are read this many at a time, and at most this many per folder (past that, the counts
 *  are of the first 5,000). */
const TAG_PAGE = 500;
const TAG_MAX = 5_000;
const VAULT_PARAMS = ["include_stats"];
const json = (status: number, statusText: string, data: unknown, extraHeaders?: Record<string, string>): FetchResult => {
  const body = JSON.stringify(data);
  return body.length > MAX_BODY
    ? { status: 413, statusText: "too_large", headers: { "content-type": "application/json" }, body: '{"error":"too_large"}' }
    : { status, statusText, headers: { "content-type": "application/json", ...extraHeaders }, body };
};
const fail = (status: number, code: ErrorCode | "not_found" | "method_not_allowed" | "conflict", message?: string) => json(status, code, message ? { error: code, message } : { error: code });
/** The hub out of reach (no answer, or its gateway's: what the read cache counts as down too), not a bug of ours: a
 *  TypeError counts only as fetch words it ("Failed to fetch", "Load failed", "NetworkError"). */
export const isOfflineFailure = (e: unknown): boolean => {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  if (!e || typeof e !== "object") return false;
  const o = e as { status?: unknown; name?: unknown; message?: unknown };
  if (o.name === "VaultUnreachableError") return true;
  if (o.status === 0 || o.status === 502 || o.status === 503 || o.status === 504) return true;
  return typeof o.message === "string" && /failed to fetch|load failed|networkerror|network error|unreachable|offline|internetdisconnected/i.test(o.message);
};
/** A send that failed out of reach in a way that can't have landed: a gateway's timeout (504) may come after the hub
 *  kept the file, so that one is said, never sent again from the outbox (a second copy on the record). */
export const neverLanded = (e: unknown): boolean => isOfflineFailure(e) && (e as { status?: unknown } | null)?.status !== 504;
/** The states of a queued attach that still go: by themselves, or once the person signs in again. */
const STILL_GOING: readonly string[] = ["waiting", "sending", "needs-sign-in"];
/** The hub answered, and the record isn't there (deleted, or never was): not the hub out of reach. */
const goneOnline = (e: unknown): boolean => {
  if (isOfflineFailure(e) || !e || typeof e !== "object") return false;
  const o = e as { status?: unknown; name?: unknown; message?: unknown };
  return o.status === 404 || o.name === "VaultNotFoundError" || (typeof o.message === "string" && /\bnot.?found\b|\b404\b/i.test(o.message));
};
/** An attach while the vault is out of reach (T-700 R2). */
export const ATTACH_OFFLINE = "Can't attach while offline. Try again once you're back online.";
/** A picked file too big to stage in browser/device outbox storage while offline (T-684). */
export const ATTACH_TOO_LARGE_OFFLINE = "Too large to queue offline (25 MB at most). Try again once you're back online.";
/** A change to a record the hub says is gone, said as that rather than as being offline (T-700). */
export const NOTE_DELETED = "This note was deleted";
/** A write's refusal in the guide's words (docs/WRITE-AN-APPLET.md): the kit makes them the error's message, so the AI that
 *  wrote the applet learns the cause (11-29 walk: a type the card didn't name came back as "Vault rejected the token"). */
const NOT_NAMED = "This applet's card doesn't let it give a record that type or tag: name it in fields.opens for this folder";
const NOT_READABLE = "That folder is not one this applet may read: its card's access gives it read on its folders";
const CANT_READ = "This applet's card doesn't let it read records: give it read on a folder in its access";
const CANT_ADD = "This applet's card doesn't let it add records: give it create on a folder in its access";
const NOT_ADDABLE = "That path is not in a folder this applet may add to: its card's access gives it create on its folders";
const CANT_CHANGE = "This applet's card doesn't let it change records: give it update on a folder in its access";
const NOT_CHANGEABLE = "That record is not in a folder this applet may change";
const APPS_OWN = "That record is the app's own: no applet changes its fields, types or tags";
const APPS_NAME = "applet, component and parachute-* are the app's own names: no applet gives a record one";
const CODE = "That record is an applet's code: no applet changes it";
/** The vault refused a name for its kind (core 0.9: 422 `tag_kind`) even as the vault holds it (vault/records.ts sends it
 *  again so): said plainly, with the vault's own words after it for whoever debugs it. */
const KIND = "The vault wouldn't add this record: it keeps one of its names as a type and the other as a tag. A type goes in types, a plain tag in tags";
const kindRefused = (e: unknown): FetchResult | null => {
  const said = `${(e as { body?: unknown })?.body ?? ""} ${(e as Error)?.message ?? e}`;
  return /tag_kind/.test(said) ? fail(422, "bad_params", `${KIND} (${said.replace(/\s+/g, " ").trim().slice(0, 300)})`) : null;
};
/** The refusal for types or tags a write gives: one of the app's own names, or one the card doesn't name there. */
const unnamed = (names: string[], named: Set<string>) => (names.some(appsOwnName) ? fail(403, "not_granted", APPS_NAME) : names.some((t) => !named.has(t)) ? fail(403, "not_granted", NOT_NAMED) : null);
const notFound = () => fail(404, "not_found");
const safeRef = (ref: string) => ref.length > 0 && ref.length <= 300 && !/[\u0000-\u001f\\]/.test(ref) && !ref.split("/").some((s) => s === ".." || s === ".");
/** A path a write may name: plain segments (inScope checks those), no hidden character, no encoded dot or slash, not a code file. */
const writablePath = (p: unknown): p is string => typeof p === "string" && p.length <= 300 && !hasHidden(p) && !/%(?:2e|2f|5c|25)/i.test(p)
  && !CODE_PATH.test(p) && p.trim() === p && !p.split("/").some((s) => s.trim() !== s);
/** A note no applet may change: a code note (HTML, TSX, JSX: an applet's or a component's code), or one tagged `applet`,
 *  `component` or `parachute-pointer` (docs/design/EMBED.md), or a setup record (and one under its older tags), an
 *  approval or the key list (docs/design/APP-RECORD.md). */
/** An applet's own settings record on a schema-34 vault (tiers.ts canSealedAppletWriteRecord keeps it to its own path). */
const APPLET_SETTINGS_TYPE = "parachute/applet-settings";
const GUARDED_TAGS = ["applet", "component", "parachute-pointer", "parachute-setup", "parachute-bundle", "parachute-app", "parachute-approval", "parachute-keys", "parachute-allowed"];
/** Runtime read/write gates backed by the canonical 4-tier policy (tiers.ts). */
/** A path, or a record: a record is judged by its type's tier too (tiers.ts, DESIGN-TYPE-SYSTEM §6.1), so one of the app's
 *  own (a `parachute/*` type) is out of reach wherever it lives, but the applet's own settings record. */
const readable = (prefixes: readonly string[], p: string | RecordRef | null | undefined) => typeof p === "string" || p == null
  ? canSealedAppletRead(p) && inScope(prefixes, p)
  : canSealedAppletReadRecord(p) && inScope(prefixes, p.path);
const writable = (folders: readonly string[], p: string | null | undefined) => canSealedAppletWrite(p) && inScope(folders, p);
/** A note no applet writes: its code, one of the app's own names, or a Tier 0/1/2 path. */
const unwritable = (n: VaultNote) => isAppletCode(n) || !canSealedAppletWrite(n.path) || !canSealedAppletWriteRecord(n);
export const isAppletCode = (n: VaultNote) => isCodeExtension(n)
  || (n.tags ?? []).some((t) => GUARDED_TAGS.some((g) => t === g || t.startsWith(`${g}/`)));
const bodyOf = (raw: string | null, keys: readonly string[], required: readonly string[]): Record<string, unknown> | null => {
  if (raw === null) return null;
  let b: unknown;
  try { b = JSON.parse(raw); } catch { return null; }
  if (!plain(b) || !hasOnly(b, keys) || !required.every((k) => k in b)) return null;
  return b;
};
/** A name the app keeps for itself: no applet changes a note that carries it. */
const appsOwnName = (t: string) => /^parachute/i.test(t) || GUARDED_TAGS.some((g) => t === g || t.startsWith(`${g}/`));
/** The names an applet may give or take away on a note at `path`: the types its card says it opens there. */
const namesFor = (opens: readonly Opens[], path: string | null | undefined) => new Set(opens.filter((o) => inScope([o.path], path)).map((o) => o.type));
const MAX_NAMES = 20;
/** A list of type or tag names: 1 to 100 plain characters each, no `#`, at most 20. Null when it isn't one. */
const namesOf = (v: unknown): string[] | null => Array.isArray(v) && v.length <= MAX_NAMES && v.every((t) => typeof t === "string" && t.length > 0 && t.length <= 100 && !hasHidden(t) && !t.includes("#") && t.trim() === t) ? v as string[] : null;
/** `{add?, remove?}` of names. Null when it isn't one. */
const changeOf = (v: unknown): NameChange | null => {
  if (!plain(v) || !hasOnly(v, ["add", "remove"])) return null;
  const add = v.add === undefined ? [] : namesOf(v.add), remove = v.remove === undefined ? [] : namesOf(v.remove);
  return add && remove ? { ...(add.length ? { add } : {}), ...(remove.length ? { remove } : {}) } : null;
};
const FIELD_KEY = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
/** Fields no applet sets: `published` puts a note on the open web (the hub's /view). */
const KEPT_FIELDS = /^published$/i;
/** Prototype-pollution keys forbidden at every level of `fields`. */
const FORBIDDEN_FIELD_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const MAX_FIELDS = 50;
const MAX_FIELD_STRING = 10_000;
const MAX_SCALAR_ARRAY = 400;
const MAX_OBJECT_ARRAY = 200;
const MAX_ITEM_KEYS = 24;
const MAX_FIELDS_BYTES = 64 * 1024;
const UTF8 = new TextEncoder();

export type FieldsValidation = { ok: true; fields: Record<string, unknown> } | { ok: false; error: string };

/** Validate `fields` (metadata) an applet may set, returning either the validated object or a field-named error:
 *  - Plain object, at most 50 keys, never `published` or prototype-pollution keys (`__proto__`, `constructor`, `prototype`).
 *  - Each value is a scalar (`string <= 10,000`, finite `number`, `boolean`, or `null` to remove), a scalar array
 *    (at most 400 non-null scalars), or an array of up to 200 1-level plain objects (at most 24 keys each, scalar values
 *    `string | number | boolean | null` only, no nested objects or arrays inside items).
 *  - The lists of objects at most 64 KB together (serialized UTF-8).
 *  `published`: Vault's own module (vaults.ts) may set it, the person's own act; an applet never. */
export function validateFields(v: unknown, opts: { published?: boolean } = {}): FieldsValidation {
  if (!plain(v)) return { ok: false, error: "fields must be a plain object" };
  for (const own of Object.getOwnPropertyNames(v)) {
    if (FORBIDDEN_FIELD_KEYS.has(own)) return { ok: false, error: `field "${own}": key "${own}" is forbidden` };
  }
  const entries = Object.entries(v);
  if (entries.length > MAX_FIELDS) return { ok: false, error: `fields allow at most ${MAX_FIELDS} keys (got ${entries.length})` };
  for (const [k, x] of entries) {
    if (FORBIDDEN_FIELD_KEYS.has(k)) return { ok: false, error: `field "${k}": key "${k}" is forbidden` };
    if (!FIELD_KEY.test(k)) return { ok: false, error: `field "${k}": key must start with a letter or underscore and use only letters, digits, "_" or "-" (max 64 chars)` };
    if (!opts.published && KEPT_FIELDS.test(k)) return { ok: false, error: `field "${k}": "${k}" is reserved and can't be set by an applet` };
    if (x === null || typeof x === "boolean") continue;
    if (typeof x === "number") {
      if (!Number.isFinite(x)) return { ok: false, error: `field "${k}": number must be finite` };
      continue;
    }
    if (typeof x === "string") {
      if (x.length > MAX_FIELD_STRING) return { ok: false, error: `field "${k}": string exceeds ${MAX_FIELD_STRING} characters` };
      continue;
    }
    if (Array.isArray(x)) {
      if (x.length === 0) continue;
      const first = x[0];
      if (first === null) return { ok: false, error: `field "${k}[0]": array items can't be null` };
      if (Array.isArray(first)) return { ok: false, error: `field "${k}[0]": nested arrays aren't allowed` };
      if (typeof first === "object") {
        if (x.length > MAX_OBJECT_ARRAY) return { ok: false, error: `field "${k}": arrays of objects allow at most ${MAX_OBJECT_ARRAY} items (got ${x.length})` };
        for (let i = 0; i < x.length; i++) {
          const item = x[i];
          if (item === null) return { ok: false, error: `field "${k}[${i}]": array items can't be null` };
          if (Array.isArray(item)) return { ok: false, error: `field "${k}[${i}]": nested arrays aren't allowed` };
          if (typeof item !== "object") return { ok: false, error: `field "${k}[${i}]": arrays can't mix objects and scalar values` };
          if (!plain(item)) return { ok: false, error: `field "${k}[${i}]": array objects must be plain objects` };
          for (const own of Object.getOwnPropertyNames(item)) {
            if (FORBIDDEN_FIELD_KEYS.has(own)) return { ok: false, error: `field "${k}[${i}].${own}": key "${own}" is forbidden` };
          }
          const itemEntries = Object.entries(item);
          if (itemEntries.length > MAX_ITEM_KEYS) return { ok: false, error: `field "${k}[${i}]": objects inside arrays allow at most ${MAX_ITEM_KEYS} keys (got ${itemEntries.length})` };
          for (const [ik, iv] of itemEntries) {
            if (FORBIDDEN_FIELD_KEYS.has(ik)) return { ok: false, error: `field "${k}[${i}].${ik}": key "${ik}" is forbidden` };
            if (!FIELD_KEY.test(ik)) return { ok: false, error: `field "${k}[${i}].${ik}": key must start with a letter or underscore and use only letters, digits, "_" or "-" (max 64 chars)` };
            if (iv === null || typeof iv === "boolean") continue;
            if (typeof iv === "number") {
              if (!Number.isFinite(iv)) return { ok: false, error: `field "${k}[${i}].${ik}": number must be finite` };
              continue;
            }
            if (typeof iv === "string") {
              if (iv.length > MAX_FIELD_STRING) return { ok: false, error: `field "${k}[${i}].${ik}": string exceeds ${MAX_FIELD_STRING} characters` };
              continue;
            }
            if (Array.isArray(iv)) return { ok: false, error: `field "${k}[${i}].${ik}": nested arrays inside array objects aren't allowed` };
            if (typeof iv === "object") return { ok: false, error: `field "${k}[${i}].${ik}": nested objects more than 1 level deep aren't allowed` };
            return { ok: false, error: `field "${k}[${i}].${ik}": values inside array objects must be scalars (string, number, boolean, or null)` };
          }
        }
      } else {
        if (x.length > MAX_SCALAR_ARRAY) return { ok: false, error: `field "${k}": arrays of scalars allow at most ${MAX_SCALAR_ARRAY} items (got ${x.length})` };
        for (let i = 0; i < x.length; i++) {
          const item = x[i];
          if (item === null) return { ok: false, error: `field "${k}[${i}]": array items can't be null` };
          if (Array.isArray(item)) return { ok: false, error: `field "${k}[${i}]": nested arrays aren't allowed` };
          if (typeof item === "object") return { ok: false, error: `field "${k}[${i}]": arrays can't mix objects and scalar values` };
          if (typeof item === "boolean") continue;
          if (typeof item === "number") {
            if (!Number.isFinite(item)) return { ok: false, error: `field "${k}[${i}]": number must be finite` };
            continue;
          }
          if (typeof item === "string") {
            if (item.length > MAX_FIELD_STRING) return { ok: false, error: `field "${k}[${i}]": string exceeds ${MAX_FIELD_STRING} characters` };
            continue;
          }
          return { ok: false, error: `field "${k}[${i}]": array items must be scalars (string, number, or boolean)` };
        }
      }
      continue;
    }
    if (typeof x === "object") return { ok: false, error: `field "${k}": nested objects aren't allowed (use a flat field or an array of 1-level objects)` };
    return { ok: false, error: `field "${k}": value must be a string, number, boolean, null, or an array of scalars or 1-level objects` };
  }
  // the lists of objects together (new in T-888): what an applet could write before (50 fields of 10,000 characters)
  // is kept as it was
  const lists = Object.fromEntries(entries.filter(([, x]) => Array.isArray(x) && x.length > 0 && typeof x[0] === "object"));
  const bytes = UTF8.encode(JSON.stringify(lists)).byteLength;
  if (bytes > MAX_FIELDS_BYTES) return { ok: false, error: `lists of objects in fields allow at most 64 KB together (got ${bytes} bytes)` };
  return { ok: true, fields: v };
}

/** Core's rollups and its two named groupings (any other `group_by` is an indexed field or a type name). */
const AGGREGATE_OPS = new Set<AggregateOp>(["count", "sum"]);
const AGGREGATE_GROUP_BUILTINS = new Set(["folder", "tag"]);
/** The app's own names (its built-in types and their old tags, vault/builtins.ts, and GUARDED_TAGS): a rollup leaves
 *  their records out (the hub's `exclude_tag`), as a read never shows them (canSealedAppletReadRecord). */
const AGGREGATE_EXCLUDED = [...new Set([...BUILTINS.flatMap((b) => [b.type, ...b.legacy]), ...GUARDED_TAGS])];
const FILTER_SCALAR_OPS = new Set(["eq", "ne", "gt", "gte", "lt", "lte", "exists"]);
const FILTER_LIST_OPS = new Set(["in", "not_in"]);
/** Valid typed-link relationship name (`vault.link` / `vault.unlink`). */
const LINK_REL = /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,63}$/;

/** Parse `fields` filter object for `vault.aggregate` into Core's `meta[field]` / `meta[field][op]` wire pairs. */
function aggregateMetaOf(raw: unknown): [string, string][] | null {
  if (raw === undefined) return [];
  if (!plain(raw)) return null;
  const out: [string, string][] = [];
  const pushVal = (key: string, val: unknown): boolean => {
    if (typeof val !== "string" && typeof val !== "number" && typeof val !== "boolean") return false;
    if (typeof val === "number" && !Number.isFinite(val)) return false;
    const s = String(val);
    if (s.length > 500 || hasHidden(s)) return false;
    out.push([key, s]);
    return out.length <= MAX_META;
  };
  for (const [k, v] of Object.entries(raw)) {
    if (!FIELD_KEY.test(k) || FORBIDDEN_FIELD_KEYS.has(k) || KEPT_FIELDS.test(k)) return null;
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
      if (!pushVal(`meta[${k}]`, v)) return null;
    } else if (plain(v)) {
      const ops = Object.entries(v);
      if (!ops.length) return null;
      for (const [op, ov] of ops) {
        if (FILTER_SCALAR_OPS.has(op)) {
          if (op === "exists") {
            if (typeof ov !== "boolean") return null;
            if (!pushVal(`meta[${k}][exists]`, ov)) return null;
          } else {
            if (typeof ov !== "string" && typeof ov !== "number") return null;
            if (!pushVal(`meta[${k}][${op}]`, ov)) return null;
          }
        } else if (FILTER_LIST_OPS.has(op)) {
          if (!Array.isArray(ov) || ov.length > MAX_META) return null;
          for (const item of ov) {
            if (typeof item !== "string" && typeof item !== "number") return null;
            if (!pushVal(`meta[${k}][${op}][]`, item)) return null;
          }
        } else {
          return null;
        }
      }
    } else {
      return null;
    }
  }
  return out;
}
const namesIn = (c: NameChange | undefined) => [...(c?.add ?? []), ...(c?.remove ?? [])];

const linkEnd = (e: LinkEnd) => ({ id: e.id, path: e.path ?? null, tags: e.tags ?? [], metadata: e.metadata ?? {}, createdAt: e.createdAt ?? null, updatedAt: e.updatedAt ?? null });
/** A note's links that stay inside the folders: the note at the other end is judged on its own path (one the hub
 *  doesn't name is left out), and only what it is told of that note (no link count). */
const linksIn = (n: VaultNote, prefixes: readonly string[]) => n.links_shape === "v35" ? groupedIn(n, prefixes) : (Array.isArray(n.links) ? n.links : []).flatMap((l) => {
  if (!l || typeof l !== "object") return [];
  const out = l.sourceId === n.id ? l.targetNote : l.targetId === n.id ? l.sourceNote : null;
  const here = l.sourceId === n.id ? l.sourceNote : l.targetNote;
  if (!out || !readable(prefixes, out as RecordRef)) return [];
  return [{ sourceId: l.sourceId, targetId: l.targetId, relationship: l.relationship ?? null, metadata: l.metadata ?? {}, createdAt: l.createdAt ?? null,
    ...(l.sourceId === n.id ? { targetNote: linkEnd(out), ...(here ? { sourceNote: linkEnd({ ...here, path: n.path }) } : {}) } : { sourceNote: linkEnd(out), ...(here ? { targetNote: linkEnd({ ...here, path: n.path }) } : {}) }) }];
});
/** Schema 35's groups (D11) as the hydrated links this module hands on: each far end in brief (no fields, no dates), judged
 *  on its own path and types as a hydrated one is; a link by its words alone, with no record, is left out. */
const groupedIn = (n: VaultNote, prefixes: readonly string[]) => (linksOf(n as unknown as Record<string, unknown>, "v35")?.rows ?? []).flatMap((l) => {
  const end = { id: l.id, path: l.path, tags: l.tags };
  if (!l.described || !readable(prefixes, { path: l.path, types: l.types, tags: l.tags })) return [];
  const here = { id: n.id, path: n.path ?? null, tags: n.tags ?? [] };
  return [{ sourceId: l.dir === "out" ? n.id : l.id, targetId: l.dir === "out" ? l.id : n.id, relationship: l.relationship, metadata: l.metadata ?? {}, createdAt: null,
    ...(l.dir === "out" ? { sourceNote: linkEnd(here), targetNote: linkEnd(end) } : { sourceNote: linkEnd(end), targetNote: linkEnd(here) }) }];
});
/** `links`: the folders its links are judged on (asked with include_links); null leaves links out. */
/** `rev`: with the body's revision, for a save to send as if_body_rev: where the body comes too, or a body was just saved. */
const shownNote = (n: VaultNote, content: boolean, links: readonly string[] | null = null, rev = content, attachments?: Attachment[]) => {
  const out: Record<string, unknown> = { id: n.id, path: n.path ?? null, createdAt: n.createdAt ?? null, updatedAt: n.updatedAt ?? null, ...(rev && typeof n.body_rev === "string" && n.body_rev ? { body_rev: n.body_rev } : {}), tags: n.tags ?? [], ...(n.types ? { types: n.types } : {}), metadata: n.metadata ?? {} };
  if (content) out.content = n.content ?? "";
  if (links) out.links = linksIn(n, links);
  if (attachments !== undefined) out.attachments = attachments;
  return out;
};

/** A download that failed under another caller's identical ask (the media cache shares one fetch between them): this
 *  caller's own offline mark was never set, so its failure (`failed`, never a refusal) may be the network's too, and the
 *  copy kept on the device is tried as it would be. */
const sharedFetchFailed = (e: unknown) => e instanceof ContractError && e.code === ERROR_CODES.failed;

/** `files`: the files picked on this screen by their handles (`app.pick({bytes: false})`); `emit`: an event to the frame
 *  (an upload's progress); `recordings`: this applet's long recordings by id (voice.recordings), for attachRecording. */
export function createVaultModule(deps: VaultDeps, opts: { now?: () => number; opens?: readonly Opens[]; name?: string; vaultKey?: string; mediaCache?: MediaCache; files?: (handle: string) => ChosenFile | undefined; emit?: (event: string, data: unknown) => void; recordings?: (id: string) => Promise<RecordingSource | null>; outbox?: AppletOutbox; kept?: AppletKept; local?: LocalVaultReads; view?: (session: MediaViewerSession) => void;
  /** Whether this applet's vault takes its settings record now with no ask (T-734): the person's own, and this device
   *  holds write of it. Asked by the kit's useSettings before it writes the record the first time; never raises the
   *  write-ask sheet. Absent: no. */
  quietWrite?: () => boolean } = {}): UniModule & { stop(): void } {
  const now = opts.now ?? Date.now;
  const opens = opts.opens ?? [];
  const vaultKey = opts.vaultKey ?? opts.name ?? "vault";
  /** Each note's attachments as the hub listed them in the last 10 s: a note's pictures ask once, not once each. */
  const lists = attachmentLists((id) => deps.attachments!(id));
  const cache = new Map<string, { at: number; note: VaultNote }>();
  /** Where each list read in pages stopped, by its words and the offset its last page ended at (one folder, no search;
   *  the last few), kept a minute: its next page goes on from there. */
  const resumes = new Map<string, Resume>();
  /** Writes of its own so far: a list page that began before one keeps no resume (what it read may be older). */
  let writes = 0;
  /** Its live watches (vault.watch), by id: each one's stop. */
  const watches = new Map<string, () => void>();
  let watchN = 0;
  // what it made in this sitting: a file queued onto one just made (its line dropped as it stopped) finds it, though no
  // kept copy has it yet
  const made = new Map<string, VaultNote>();
  const madeHere = (id: string, note: VaultNote) => { made.delete(id); made.set(id, note); while (made.size > 50) made.delete(made.keys().next().value as string); };
  // what it was handed this sitting (a list or a read: the hub gave it, and it may read it), without the words: an
  // offline attach onto a note it only listed is judged against the note as it was given (path, tags, extension), as
  // online (T-684)
  const handed = new Map<string, VaultNote>();
  const handedHere = (n: VaultNote) => {
    if (!n?.id) return;
    handed.delete(n.id);
    handed.set(n.id, { ...n, content: undefined, links: undefined, attachments: undefined } as VaultNote);
    while (handed.size > 500) handed.delete(handed.keys().next().value as string);
  };
  // records handed to this applet with their body (via getRecord or queryRecords({ includeBody: true })): seeds the
  // offline read baseline for `vault.queue` updates without keeping large bodies in memory (F-01)
  const readWithBody = new Map<string, VaultNote>();
  const recordReadBaseline = (n: VaultNote) => {
    if (!n?.id) return;
    const base: VaultNote = { ...n, content: undefined, links: undefined, attachments: undefined };
    readWithBody.delete(n.id);
    readWithBody.set(n.id, base);
    if (n.path) {
      readWithBody.delete(n.path);
      readWithBody.set(n.path, base);
    }
    while (readWithBody.size > 500) readWithBody.delete(readWithBody.keys().next().value as string);
  };
  /** A note as the applet is given it (shownNote), noted as handed (and as a read baseline when its body is included). */
  const publicNote = (...a: Parameters<typeof shownNote>) => {
    handedHere(a[0]);
    if (a[1]) recordReadBaseline(a[0]);
    return shownNote(...a);
  };
  const remember = (key: string, note: VaultNote) => {
    cache.delete(key);
    cache.set(key, { at: now(), note });
    while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
  };
  type Reads = Pick<VaultDeps, "listPaths" | "getNote" | "search" | "listFields" | "list" | "query">;
  /** Notes by ref, cached 10 s. Each underlying read costs one limiter token; a cache hit is free. A read from the kept
   *  copies (`d` is deps.kept) uses this cache too, and is never put in it (its copy may be older than the hub's). */
  async function getNote(ref: string, ctx: CallCtx, d: Reads = deps, links = false, attachments = false): Promise<VaultNote> {
    // with its links or attachments: asked each time (the cache keeps notes without them)
    if (links || attachments) { ctx.charge(1); return d.getNote(ref, { ...(links ? { links: true } : {}), ...(attachments ? { attachments: true } : {}) }); }
    const hit = cache.get(ref);
    if (hit && now() - hit.at < NOTE_TTL_MS) return hit.note;
    if (d !== deps) { ctx.charge(1); return d.getNote(ref); }
    ctx.charge(1);
    const note = await deps.getNote(ref);
    if ((note.content?.length ?? 0) <= CACHE_MAX_CONTENT) { remember(ref, note); if (note.id && note.id !== ref) remember(note.id, note); }
    return note;
  }

  /** Normalized attachments for one readable note: uses inline `note.attachments` when present, else kept local list
   *  (offline) or `deps.attachments` via the 10 s attachment-list cache. null: not known here (offline and not kept, or
   *  a host that lists none), and the record goes without `attachments` rather than with an empty list. */
  async function attachmentsForNote(note: VaultNote, ctx: CallCtx, granted: readonly string[], fresh = false, charge: () => void = () => ctx.charge(1)): Promise<Attachment[] | null> {
    const rec = { id: note.id, metadata: note.metadata };
    if (!fresh && Array.isArray(note.attachments)) return normalizeAttachments(note.attachments, rec);
    if (opts.local?.isOffline?.() && opts.local.attachments) {
      const loc = await opts.local.attachments(note.id, granted);
      if (loc !== "not_kept") return normalizeAttachments(loc, rec);
    }
    if (!deps.attachments) return null;
    try {
      const raw = await lists(note.id, charge, fresh);
      return normalizeAttachments(raw, rec);
    } catch (e) {
      if (e instanceof ContractError) throw e;
      if (opts.local?.attachments && isOfflineFailure(e)) {
        const loc = await opts.local.attachments(note.id, granted);
        if (loc !== "not_kept") return normalizeAttachments(loc, rec);
        return null;
      }
      // never "no attachments" for a list that couldn't be read
      throw new ContractError(ERROR_CODES.failed, "a record's attachments couldn't be read just now");
    }
  }

  /** Hydrate normalized attachments for a page of notes with bounded concurrency (6). Notes that already carry inline
   *  `attachments` resolve without extra hub calls. */
  async function hydrateAttachments(notesList: readonly VaultNote[], ctx: CallCtx, granted: readonly string[]): Promise<Map<string, Attachment[] | null>> {
    const out = new Map<string, Attachment[] | null>();
    const CONC = 6;
    // the lists asked of the hub cost one for each six asked together (a page of 50 isn't 50 of the applet's 60 reads,
    // nor one): a list the hub sent inline, or one asked a moment ago, costs nothing
    for (let i = 0; i < notesList.length; i += CONC) {
      const chunk = notesList.slice(i, i + CONC);
      let charged = false;
      const once = () => { if (!charged) { charged = true; ctx.charge(1); } };
      const settled = await Promise.all(chunk.map(async (n) => [n.id, await attachmentsForNote(n, ctx, granted, false, once)] as const));
      for (const [id, atts] of settled) out.set(id, atts);
    }
    return out;
  }

  /** A kept folder's status as an applet sees it: the files skipped there only on records it may read. */
  const ownStatus = (st: AppletKeptFolderStatus, folders: readonly string[]): AppletKeptFolderStatus =>
    ({ ...st, skippedFiles: st.skippedFiles.filter((s) => !!s.recordPath && readable(folders, s.recordPath)) });

  class OfflineNotKeptError extends Error { constructor() { super("not on this device"); } }

  /** `links`: the folders its links are judged on, when asked with include_links. */
  async function lookup(ref: string, prefixes: string[], content: boolean, ctx: CallCtx, d: Reads = deps, links: readonly string[] | null = null, attachments = false) {
    if (!safeRef(ref)) return null;
    // a path it may not read is none, without asking the hub (an id has no slash): the settings kit asks for
    // Parachute/Settings/<Name> before a legacy Settings/<Name>, and an applet granted only the legacy one gets null at once
    if (ref.includes("/") && !readable(prefixes, ref)) return null;
    if (opts.local?.isOffline?.()) {
      const localNote = await opts.local.getNote(ref, prefixes);
      if (localNote && readable(prefixes, localNote)) {
        const atts = attachments ? (await attachmentsForNote(localNote, ctx, prefixes)) ?? undefined : undefined;
        return publicNote(localNote, content, links, content, atts);
      }
      if (await opts.local.hasCoverage(prefixes, true)) return null;
    }
    let note: VaultNote;
    try { note = await getNote(ref, ctx, d, !!links, attachments); } catch (e) {
      if (e instanceof ContractError) throw e;
      if (opts.local && isOfflineFailure(e)) {
        const localNote = await opts.local.getNote(ref, prefixes);
        if (localNote && readable(prefixes, localNote)) {
          const atts = attachments ? (await attachmentsForNote(localNote, ctx, prefixes)) ?? undefined : undefined;
          return publicNote(localNote, content, links, content, atts);
        }
        if (await opts.local.hasCoverage(prefixes, true)) return null;
        throw new OfflineNotKeptError();
      }
      return null;
    }
    // Scope and tier are judged on the note we got back, not on the key it was asked for by.
    if (!readable(prefixes, note)) return null;
    const atts = attachments ? (await attachmentsForNote(note, ctx, prefixes)) ?? undefined : undefined;
    return publicNote(note, content, links, content, atts);
  }

  /** A list in the hub's own words (order_by, sort, offset, meta[...], include_links): asked of the hub one folder at a
   *  time with the folder pinned, each note judged again on its own path. The page is cut after that judging, never by
   *  the hub: the hub's folder is a case-blind string prefix (and a tag takes in its subtypes), so its limit and offset
   *  would count notes the applet never sees, and where a page ends would tell of them. It reads the hub's pages until
   *  it has offset + limit of its own (a bounded number), and is charged by what was asked, not by how many it read.
   *  A list read in pages (one folder, no search) goes on where its last page stopped, when the next asks for the offset
   *  that page ended at, with the same words, within a minute: the hub is read on from there (a few rows back, for a
   *  note removed meanwhile), not again from its first row, and it is charged for the page it asked for. It reads no
   *  further into the hub than a read from the start would, so with nothing changed it hands back just what that read
   *  would; each note comes once. A call that fails leaves where it was for a retry.
   *  Ordering by a field takes one folder (path_prefix, or a grant of one): two folders' fields can't be put together. */
  async function hubList(q: URLSearchParams, prefixes: string[], granted: string[], limit: number, content: boolean, ctx: CallCtx, d: Reads, types: readonly string[] = []): Promise<FetchResult> {
    if (!d.query) return fail(400, "bad_params");
    const rawOrder = q.get("order_by"), rawSort = q.get("sort"), rawOffset = q.get("offset"), rawLinks = q.get("include_links"), rawAtts = q.get("include_attachments");
    if (rawOrder !== null && !orderable(rawOrder)) return fail(400, "bad_params");
    if (rawSort !== null && rawSort !== "asc" && rawSort !== "desc") return fail(400, "bad_params");
    if (rawOffset !== null && (!/^\d{1,9}$/.test(rawOffset) || Number(rawOffset) > MAX_OFFSET)) return fail(400, "bad_params");
    if (rawLinks !== null && rawLinks !== "true" && rawLinks !== "false") return fail(400, "bad_params");
    if (rawAtts !== null && rawAtts !== "true" && rawAtts !== "false") return fail(400, "bad_params");
    const offset = rawOffset === null ? 0 : Number(rawOffset);
    const meta: [string, string][] = [];
    for (const [k, v] of q) {
      if (!META.test(k)) continue;
      if (v.length > 500 || hasHidden(v)) return fail(400, "bad_params");
      meta.push([k, v]);
    }
    if (meta.length > MAX_META) return fail(400, "bad_params");
    const search = q.get("search");
    if (search !== null && search.length > 500) return fail(400, "bad_params");
    // the hub's search ranks by itself and pages nothing (it drops offset and order_by): one page, as asked
    if (search && (rawOrder !== null || rawSort !== null || offset > 0)) return fail(400, "bad_params");
    // no order named: newest changed first, as every other list here
    const orderBy = rawOrder ?? "updated_at";
    const sort: "asc" | "desc" = rawSort === "desc" || (rawSort === null && rawOrder === null) ? "desc" : "asc";
    const byField = orderBy !== "updated_at" && orderBy !== "created_at";
    const links = rawLinks === "true";
    const attsAsked = rawAtts === "true";
    const tag = q.get("tag")?.replace(/^#/, "") || null;
    const evalLocal = async (): Promise<FetchResult | null> => {
      if (!opts.local || !(await opts.local.hasCoverage(prefixes))) return null;
      const res = await opts.local.query({
        granted,
        prefixes,
        tag: types.length ? null : tag,
        types,
        alsoTag: types.length ? tag : null,
        search: search || null,
        meta,
        orderBy,
        sort,
        limit,
        offset,
      });
      const safe = res.notes.filter((n) => n && n.path && readable(prefixes, n) && codeKindOf(n) === null);
      const attsMap = attsAsked ? await hydrateAttachments(safe, ctx, granted) : null;
      return json(200, "OK", safe.map((n) => publicNote(n, content, links ? granted : null, content, attsMap?.get(n.id) ?? undefined)), {
        "x-parachute-local": "1",
        ...(res.localSearch ? { "x-parachute-local-search": "1" } : {}),
      });
    };
    if (opts.local?.isOffline?.()) {
      const localRes = await evalLocal();
      if (localRes) return localRes;
    }
    // what the hub is asked: each folder, and with types each folder for each type, the type as the hub's tag (which takes
    // in its subtypes, the tags declared under it: the hub knows them, so which notes are of the type is the hub's answer;
    // a tag asked beside it goes too, both required, so the hub's pages hold only those; the folder is judged here, as
    // always, and the tag again)
    const asks: [string, string | null][] = types.length ? prefixes.flatMap((p) => types.map((t): [string, string] => [p, t])) : prefixes.map((p) => [p, tag]);
    if (asks.length > 1 && byField) return fail(400, "bad_params");
    const want = offset + limit;
    // a search is one page, so it is read whole (bodies and links for the notes it keeps are read after, one by one);
    // a list's page with bodies or links is smaller (what the hub sends for it is bigger)
    const later = !!search && (content || links || attsAsked);
    const size = !later && (content || links || attsAsked) ? HUB_PAGE_FULL : limit > HUB_PAGE ? HUB_PAGE_WIDE : HUB_PAGE;
    // the last page of this same list ended at this offset, a moment ago: go on from there
    const key = asks.length === 1 && !search ? JSON.stringify([prefixes[0], tag, types, content, links, attsAsked, orderBy, sort, meta, d === deps.kept]) : null;
    const slot = key !== null ? `${key}@${offset}` : null;
    const last = slot !== null ? resumes.get(slot) : undefined;
    const go = last && now() - last.time < RESUME_TTL_MS ? last : null;
    /** Where `mine` starts in its own list: 0, or the offset it goes on from. */
    const from = go ? offset : 0;
    // charged by what was asked: one page going on
    const pages = search ? 1 : Math.ceil((want - from) / size);
    // never further into the hub than a read of this page from the start goes (its pages and EXTRA_PAGES more): going on
    // hands back what that read would, no more
    const bound = ((search ? 1 : Math.ceil(want / size)) + EXTRA_PAGES) * size;
    // its own copy: a call that fails puts the resume back as it was, for the kit's retry
    const seen = new Set<string>(go?.seen);
    const writesAtStart = writes;
    const out: (VaultNote & { path: string })[] = [];
    try {
      for (const [p, hubTag] of asks) {
        ctx.charge(pages);
        // taken once charged (before anything waits, so a second call for the same page reads from the start)
        if (go) resumes.delete(slot!);
        const mine: (VaultNote & { path: string })[] = go ? [...go.ahead] : [];
        // a few pages more than asked, for the notes the judging drops; then what it has
        // (past EXTRA_PAGES of notes it drops ahead of the last one asked for, a page comes back short, and a search's past
        // HUB_PAGE less its limit; and a note changed
        // while it reads moves to the front, so one other may be missed: a list read in pages, as any is)
        // where the hub was read to; going on, its first read starts RESUME_BACK rows back, so up to that many notes
        // removed behind it move none past it (each listed once; more, and as many past RESUME_BACK are missed until the
        // list is read again, as a read from the start misses one for each note removed before its page)
        let at = go ? go.at : 0;
        for (let first = true; from + mine.length < want && at < bound; first = false) {
          const asked = go && first ? Math.max(0, at - RESUME_BACK) : at;
          const lim = Math.min(size, bound - asked);
          // a search too is asked for a whole page and cut after judging: the hub ranks it and drops offset, never limit
          const rows = await d.query(p, { limit: lim, offset: asked, tag: hubTag, ...(types.length && tag ? { alsoTag: tag } : {}), search: search || null, content: content && !later, links: links && !later, ...(attsAsked && !later ? { attachments: true } : {}), orderBy, sort, meta });
          at = Math.max(at, asked + rows.length);
          for (const n of rows) {
            if (!n || !n.path || seen.has(n.id) || !readable(prefixes, n) || codeKindOf(n) !== null || (tag && !(n.tags ?? []).includes(tag))) continue;
            seen.add(n.id); mine.push(n as VaultNote & { path: string });
          }
          if (search || rows.length < lim) break;
        }
        out.push(...mine.slice(0, want - from));
        // a page that came back short: where its list stands isn't the offset the next page will ask for; that one
        // reads from the start
        if (key !== null && from + mine.length >= want && writes === writesAtStart) {
          const next = `${key}@${want}`;
          resumes.delete(next);
          for (const [k, r] of resumes) if (now() - r.time >= RESUME_TTL_MS) resumes.delete(k);
          resumes.set(next, { at, ahead: mine.slice(want - from), seen, time: now() });
          while (resumes.size > RESUMES_MAX) resumes.delete(resumes.keys().next().value as string);
        }
      }
    } catch (e) {
      if (go && slot !== null && !resumes.has(slot) && writes === writesAtStart) {
        resumes.set(slot, go);
        while (resumes.size > RESUMES_MAX) resumes.delete(resumes.keys().next().value as string);
      }
      if (e instanceof ContractError) throw e;
      if (opts.local && isOfflineFailure(e)) {
        const localRes = await evalLocal();
        if (localRes) return localRes;
        return fail(502, "failed", "not on this device");
      }
      // the hub refusing the words (on 0.8, a field it doesn't index): the applet's to fix, not a failure
      return (e as { status?: number })?.status === 400 ? fail(400, "bad_params") : fail(502, "failed");
    }
    // two folders (or types), one order: put together as the hub ordered each (by when made or changed), ties by id as the hub breaks them
    if (asks.length > 1) {
      const key = orderBy === "created_at" ? "createdAt" : "updatedAt";
      const dir = sort === "desc" ? -1 : 1;
      out.sort((a, b) => dir * ((a[key] ?? "").localeCompare(b[key] ?? "") || a.id.localeCompare(b.id)));
    }
    // bodies and links read one by one after a search: at most maxScan of them, as a search with bodies always was
    let page = out.slice(offset - from, (later ? Math.min(want, offset + LIMITS.maxScan) : want) - from);
    if (later) {
      const full: (VaultNote & { path: string })[] = [];
      for (const n of page) {
        try { const x = await getNote(n.id, ctx, d, links, attsAsked); if (readable(prefixes, x)) full.push({ ...x, path: x.path as string }); } catch (e) { if (e instanceof ContractError) throw e; }
      }
      page = full;
    }
    const attsMap = attsAsked ? await hydrateAttachments(page, ctx, granted) : null;
    return json(200, "OK", page.map((n) => publicNote(n, content, links ? granted : null, content, attsMap?.get(n.id) ?? undefined)));
  }

  /** GET /api/tags: the tags on the notes in its folders, each with how many of those notes carry it. Never the vault's
   *  own list: a tag only on notes outside the folders isn't named. */
  async function tags(q: URLSearchParams, granted: string[], ctx: CallCtx, d: Reads): Promise<FetchResult> {
    if ([...q.keys()].length) return fail(400, "bad_params");
    if (opts.local?.isOffline?.() && (await opts.local.hasCoverage(granted))) {
      return json(200, "OK", await opts.local.tags(granted), { "x-parachute-local": "1" });
    }
    if (!d.query) return fail(400, "bad_params");
    const counts = new Map<string, number>();
    const seen = new Set<string>();
    try {
      for (const p of granted) {
        // charged once a folder, whatever it holds: how many pages it took mustn't tell of notes it then drops
        ctx.charge(1);
        for (let offset = 0; offset < TAG_MAX; offset += TAG_PAGE) {
          const page = await d.query(p, { limit: TAG_PAGE, offset, tag: null, search: null, content: false, links: false, orderBy: "updated_at", sort: "asc", meta: [] });
          for (const n of page) {
            if (!n || !n.path || seen.has(n.id) || !readable(granted, n) || codeKindOf(n) !== null) continue;
            seen.add(n.id);
            for (const t of new Set([...(n.tags ?? []), ...(n.types ?? [])])) if (typeof t === "string" && t) counts.set(t, (counts.get(t) ?? 0) + 1);
          }
          if (page.length < TAG_PAGE) break;
        }
      }
    } catch (e) {
      if (e instanceof ContractError) throw e;
      if (opts.local && isOfflineFailure(e)) {
        if (await opts.local.hasCoverage(granted)) {
          return json(200, "OK", await opts.local.tags(granted), { "x-parachute-local": "1" });
        }
        return fail(502, "failed", "not on this device");
      }
      return fail(502, "failed");
    }
    return json(200, "OK", [...counts].sort((a, b) => a[0].localeCompare(b[0])).map(([name, count]) => ({ name, count })));
  }

  async function notes(q: URLSearchParams, granted: string[], ctx: CallCtx, d: Reads = deps): Promise<FetchResult> {
    for (const k of q.keys()) if (!NOTES_PARAMS.includes(k) && !META.test(k)) return fail(400, "bad_params");
    let prefixes = granted;
    const asked = q.get("path_prefix");
    if (asked) {
      const sp = safePrefix(asked);
      if (!sp || !folderWithin(granted, sp) || !canSealedAppletRead(sp)) return fail(403, "out_of_scope", NOT_READABLE);
      prefixes = [sp];
    }
    const content = q.get("include_content") === "true";
    const linksAsked = q.get("include_links") === "true";
    const rawAtts = q.get("include_attachments");
    if (rawAtts !== null && rawAtts !== "true" && rawAtts !== "false") return fail(400, "bad_params");
    const attsAsked = rawAtts === "true";
    const fields = q.has("include_metadata") && q.get("include_metadata") !== "false";
    const maxLimit = content || linksAsked || attsAsked ? LIMITS.maxNotes : LIMITS.maxListNotes;
    const rawLimit = q.get("limit");
    let limit: number = LIMITS.maxNotes;
    if (rawLimit !== null) {
      if (!/^\d{1,9}$/.test(rawLimit) || Number(rawLimit) < 1) return fail(400, "bad_params");
      limit = Math.min(maxLimit, Number(rawLimit));
    }

    const key = q.get("id") ?? q.get("path");
    if (key !== null) {
      const links = q.get("include_links");
      if (links !== null && links !== "true" && links !== "false") return fail(400, "bad_params");
      const n = await lookup(key, prefixes, content, ctx, d, links === "true" ? granted : null, attsAsked);
      return json(200, "OK", n ? [n] : []);
    }
    const types = typesOf(q);
    if (!types) return fail(400, "bad_params");
    if (types.length || HUB_WORDS.some((k) => q.has(k)) || [...q.keys()].some((k) => META.test(k))) return hubList(q, prefixes, granted, limit, content, ctx, d, types);
    const tagAsked = q.get("tag")?.replace(/^#/, "") || null;
    const searchAsked = q.get("search");
    if (searchAsked && searchAsked.length > 500) return fail(400, "bad_params");
    const evalLocalSimple = async (): Promise<FetchResult | null> => {
      if (!opts.local || !(await opts.local.hasCoverage(prefixes))) return null;
      const res = await opts.local.query({
        granted,
        prefixes,
        tag: tagAsked,
        search: searchAsked || null,
        limit,
        offset: 0,
      });
      const safe = res.notes.filter((n) => n && n.path && readable(prefixes, n) && codeKindOf(n) === null);
      const headers = { "x-parachute-local": "1", ...(res.localSearch ? { "x-parachute-local-search": "1" } : {}) };
      if (tagAsked || content || fields || attsAsked) {
        const attsMap = attsAsked ? await hydrateAttachments(safe, ctx, granted) : null;
        return json(200, "OK", safe.map((n) => publicNote(n, content, null, content, attsMap?.get(n.id) ?? undefined)), headers);
      }
      return json(200, "OK", safe.map((n) => ({ id: n.id, path: n.path, updatedAt: n.updatedAt ?? null })), headers);
    };
    if (opts.local?.isOffline?.()) {
      const localRes = await evalLocalSimple();
      if (localRes) return localRes;
    }
    try {
      // a tag or the notes' content, without a search: one ask per granted folder, the hub filtering by tag (each note
      // still judged on its own path and tags, as any list is). Read note by note (below) where the host can't.
      if ((tagAsked || content || attsAsked) && !searchAsked && d.list) {
        const got = await (async () => {
          const seen = new Set<string>();
          const out: (VaultNote & { path: string })[] = [];
          for (const p of prefixes) {
            ctx.charge(1);
            for (const n of await d.list!(p, { limit, tag: tagAsked, content, ...(attsAsked ? { attachments: true } : {}) })) {
              if (!n.path || seen.has(n.id) || !readable(prefixes, n) || codeKindOf(n) !== null || (tagAsked && !(n.tags ?? []).includes(tagAsked))) continue;
              seen.add(n.id); out.push(n as VaultNote & { path: string });
            }
          }
          return out;
        })().catch((e: unknown) => { if (e instanceof ContractError) throw e; return null; });
        if (got) {
          got.sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "") || a.path.localeCompare(b.path));
          const page = got.slice(0, limit);
          const attsMap = attsAsked ? await hydrateAttachments(page, ctx, granted) : null;
          return json(200, "OK", page.map((n) => publicNote(n, content, null, content, attsMap?.get(n.id) ?? undefined)));
        }
      }

      const tag = tagAsked;
      const search = searchAsked;
      let rows: { id: string; path: string; updatedAt?: string | null }[];
      if (search) {
        const seen = new Set<string>();
        rows = [];
        for (const p of prefixes) {
          ctx.charge(1);
          for (const h of await d.search(search, limit, p)) {
            if (h.path && readable(prefixes, h as RecordRef) && !seen.has(h.id)) { seen.add(h.id); rows.push({ id: h.id, path: h.path }); }
          }
        }
      } else if (fields && !tag && !content && d.listFields) {
        // one ask per granted folder, each note judged on its own path, as any list is
        const seen = new Set<string>();
        const out: (VaultNote & { path: string })[] = [];
        for (const p of prefixes) {
          ctx.charge(1);
          for (const n of await d.listFields(p, limit)) {
            if (!n.path || seen.has(n.id) || !readable(prefixes, n) || codeKindOf(n) !== null) continue;
            seen.add(n.id); out.push(n as VaultNote & { path: string });
          }
        }
        out.sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "") || a.path.localeCompare(b.path));
        const page = out.slice(0, limit);
        const attsMap = attsAsked ? await hydrateAttachments(page, ctx, granted) : null;
        return json(200, "OK", page.map((n) => publicNote(n, false, null, false, attsMap?.get(n.id) ?? undefined)));
      } else {
        // one folder-scoped path listing per granted prefix, each row judged on its own path and type (uncharged, as the
        // one whole-vault listing it replaces was: a plain list costs an applet nothing more for having several folders)
        const seen = new Set<string>();
        rows = [];
        for (const p of prefixes) {
          for (const r of await d.listPaths(p, LIMITS.maxListNotes)) {
            if (!r.path || seen.has(r.id) || !readable(prefixes, r as RecordRef) || codeKindOf(r) !== null) continue;
            seen.add(r.id);
            rows.push({ id: r.id, path: r.path, updatedAt: r.updatedAt ?? null });
          }
        }
        rows.sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "") || a.path.localeCompare(b.path));
      }
      if (tag || content || fields || attsAsked) {
        // Tags and bodies need the notes themselves (the deps expose no tag filter, so
        // this is a bounded scan): read at most maxScan, charge each read, judge scope again on what comes back.
        const out: Record<string, unknown>[] = [];
        for (const r of rows.slice(0, LIMITS.maxScan)) {
          if (out.length >= limit) break;
          let note: VaultNote;
          try { note = await getNote(r.id, ctx, d, false, attsAsked); } catch (e) { if (e instanceof ContractError) throw e; continue; }
          if (!readable(prefixes, note) || (tag && !(note.tags ?? []).includes(tag))) continue;
          const atts = attsAsked ? (await attachmentsForNote(note, ctx, granted)) ?? undefined : undefined;
          out.push(publicNote(note, content, null, content, atts));
        }
        return json(200, "OK", out);
      }
      return json(200, "OK", rows.slice(0, limit).map((r) => ({ id: r.id, path: r.path, updatedAt: r.updatedAt ?? null })));
    } catch (e) {
      if (e instanceof ContractError) throw e;
      if (opts.local && isOfflineFailure(e)) {
        const localRes = await evalLocalSimple();
        if (localRes) return localRes;
        return fail(502, "failed", "not on this device");
      }
      throw e;
    }
  }

  // a write of its own: the notes it keeps for its lists going on may be older now, so those lists read from the start
  const forget = (...refs: (string | null | undefined)[]) => { for (const r of refs) if (r) cache.delete(r); resumes.clear(); writes++; };

  /** Validate one record to create against the grant and `opens`; returns the normalized item or a refusal. */
  function checkCreate(raw: unknown, folders: readonly string[]): { ok: true; item: CreateItem } | { ok: false; err: FetchResult } {
    if (!plain(raw) || !hasOnly(raw, ["path", "content", "types", "tags", "metadata"]) || !("path" in raw) || !("content" in raw)) return { ok: false, err: fail(400, "bad_params") };
    if (!writablePath(raw.path) || typeof raw.content !== "string") return { ok: false, err: fail(400, "bad_params") };
    const types = raw.types === undefined ? [] : namesOf(raw.types), tags = raw.tags === undefined ? [] : namesOf(raw.tags);
    const fieldsCheck = raw.metadata === undefined ? null : validateFields(raw.metadata);
    if (fieldsCheck && !fieldsCheck.ok) return { ok: false, err: fail(400, "bad_params", fieldsCheck.error) };
    const metadata = fieldsCheck ? fieldsCheck.fields : undefined;
    if (!types || !tags) return { ok: false, err: fail(400, "bad_params") };
    if (!writable(folders, raw.path)) return { ok: false, err: fail(403, "out_of_scope", NOT_ADDABLE) };
    const named = namesFor(opens, raw.path);
    const refused = unnamed([...types, ...tags], named);
    if (refused) return { ok: false, err: refused };
    // the types its card says it opens there go in `types` (core 0.9 refuses a type's name in `tags`: 422 tag_kind),
    // with any it named; a name sent as a type isn't sent again as a tag. Only names `unnamed` let through, so nothing
    // widens: the transport (vault/records.ts) sends a name as the vault holds it when the vault refuses its kind
    const all = [...new Set([...typesFor(opens, raw.path), ...types])];
    const more = all.length || (metadata && Object.keys(metadata).length) ? { ...(all.length ? { types: all } : {}), ...(metadata && Object.keys(metadata).length ? { metadata } : {}) } : undefined;
    return { ok: true, item: { path: raw.path, content: raw.content, tags: [...new Set(tags)].filter((t) => !all.includes(t)), ...(more ? { more } : {}) } };
  }

  const UPDATE_KEYS = ["content", "if_updated_at", "if_body_rev", "metadata", "types", "tags"] as const;
  /** Validate one record update's fields (without reading the record yet). */
  function checkUpdateFields(raw: unknown, keys: readonly string[], required: readonly string[]): { ok: true; ifUpdatedAt: string; content: string | undefined; more: RecordChange; typed: boolean; change: RecordChange | undefined } | { ok: false; err: FetchResult } {
    if (!plain(raw) || !hasOnly(raw, keys) || !required.every((k) => k in raw)) return { ok: false, err: fail(400, "bad_params") };
    if (typeof raw.if_updated_at !== "string" || !raw.if_updated_at || (raw.content !== undefined && typeof raw.content !== "string")) return { ok: false, err: fail(400, "bad_params") };
    if (raw.if_body_rev !== undefined && (typeof raw.if_body_rev !== "string" || !raw.if_body_rev || raw.if_body_rev.length > 64 || hasHidden(raw.if_body_rev))) return { ok: false, err: fail(400, "bad_params") };
    const ifBodyRev = raw.if_body_rev as string | undefined;
    const fieldsCheck = raw.metadata === undefined ? null : validateFields(raw.metadata);
    if (fieldsCheck && !fieldsCheck.ok) return { ok: false, err: fail(400, "bad_params", fieldsCheck.error) };
    const metadata = fieldsCheck ? fieldsCheck.fields : undefined;
    const types = raw.types === undefined ? undefined : changeOf(raw.types), tags = raw.tags === undefined ? undefined : changeOf(raw.tags);
    if (types === null || tags === null) return { ok: false, err: fail(400, "bad_params") };
    const more: RecordChange = { ...(metadata && Object.keys(metadata).length ? { metadata } : {}), ...(types && namesIn(types).length ? { types } : {}), ...(tags && namesIn(tags).length ? { tags } : {}) };
    const typed = Object.keys(more).length > 0;
    if (raw.content === undefined && !typed) return { ok: false, err: fail(400, "bad_params") };
    // what the save carries beside the text: the typed change, and the body's revision it was read at
    const change = typed || ifBodyRev ? { ...more, ...(ifBodyRev ? { if_body_rev: ifBodyRev } : {}) } : undefined;
    return { ok: true, ifUpdatedAt: raw.if_updated_at, content: raw.content as string | undefined, more, typed, change };
  }

  /** Judge one target record against `vault.update` / `opens` / guarded notes. */
  function checkUpdateNote(note: VaultNote, more: RecordChange, typed: boolean, folders: readonly string[], readFolders: readonly string[]): FetchResult | null {
    // a note it can't even read is absent (no existence oracle); one it reads but may not change is refused
    if (!writable(folders, note.path) || unwritable(note)) return readable(readFolders, note.path) ? fail(403, "out_of_scope", isAppletCode(note) ? CODE : NOT_CHANGEABLE) : notFound();
    // the app's own notes (its settings) keep their fields and names
    // (its own settings record's type, on a schema-34 vault, is not one: the gates above let only its own through)
    if (typed && [...(note.tags ?? []), ...(note.types ?? [])].some((t) => appsOwnName(t) && t !== APPLET_SETTINGS_TYPE)) return fail(403, "out_of_scope", APPS_OWN);
    const named = namesFor(opens, note.path);
    return unnamed([...namesIn(more.types), ...namesIn(more.tags)], named);
  }

  /** POST /api/notes {path, content, ...} or {notes: [...]}: new record(s) inside folders the grant lets it add to. */
  async function create(body: string | null, scopes: Resolved, ctx: CallCtx): Promise<FetchResult> {
    const folders = scopes["vault.create"] ?? [];
    if (!folders.length || (!deps.create && !deps.createMany)) return fail(403, "not_granted", CANT_ADD);
    if (body === null) return fail(400, "bad_params");
    let raw: unknown;
    try { raw = JSON.parse(body); } catch { return fail(400, "bad_params"); }
    if (!plain(raw)) return fail(400, "bad_params");
    if ("notes" in raw) {
      if (!hasOnly(raw, ["notes"]) || !Array.isArray(raw.notes)) return fail(400, "bad_params");
      if (raw.notes.length > LIMITS.maxBatch) return fail(413, "too_large", `at most ${LIMITS.maxBatch} records per batch`);
      const items: CreateItem[] = [];
      for (const entry of raw.notes) {
        const checked = checkCreate(entry, folders);
        if (!checked.ok) return checked.err;
        items.push(checked.item);
      }
      if (!items.length) return json(201, "Created", []);
      if (ctx.closed()) return fail(502, "failed");
      ctx.charge(1);
      const made: VaultNote[] = [];
      try {
        if (deps.createMany) {
          made.push(...await deps.createMany(items));
        } else {
          for (const it of items) {
            if (ctx.closed()) throw new Error("the frame closed mid-batch");
            made.push(await deps.create!(it.path, it.content, it.tags, it.more));
          }
        }
        forget(...made.flatMap((n, i) => [n.id, n.path, items[i]?.path]));
        return json(201, "Created", made.map((note, i) => publicNote({ ...note, path: note.path ?? items[i]?.path }, false, null, true)));
      } catch (e) {
        // a sequential fallback may have written some before it failed: forget every path of the batch
        forget(...made.map((n) => n.id), ...items.map((it) => it.path));
        if (e instanceof ContractError) throw e;
        const st = (e as { status?: number })?.status;
        if (st === 413) return fail(413, "too_large");
        const kind = kindRefused(e);
        if (kind) return kind;
        return st === 409 || /exist|conflict/i.test(String(e)) ? fail(409, "conflict") : fail(502, "failed");
      }
    }
    if (!deps.create) return fail(403, "not_granted", CANT_ADD);
    const checked = checkCreate(raw, folders);
    if (!checked.ok) return checked.err;
    const it = checked.item;
    if (ctx.closed()) return fail(502, "failed");
    ctx.charge(1);
    try {
      const note = await deps.create(it.path, it.content, it.tags, it.more);
      forget(note.id, note.path, it.path);
      madeHere(note.id, { ...note, path: note.path ?? it.path });
      return json(201, "Created", publicNote({ ...note, path: note.path ?? it.path }, false, null, true));
    } catch (e) {
      if (e instanceof ContractError) throw e;
      return kindRefused(e) ?? ((e as { status?: number })?.status === 409 || /exist|conflict/i.test(String(e)) ? fail(409, "conflict") : fail(502, "failed"));
    }
  }

  /** PATCH /api/notes {notes: [{id, if_updated_at, content?, metadata?, types?, tags?}, ...]}: batch change to records
   *  inside folders the grant lets it change, in one frame call. Every record is read and judged before any write lands. */
  async function updateBatch(body: string | null, scopes: Resolved, ctx: CallCtx): Promise<FetchResult> {
    const folders = scopes["vault.update"] ?? [];
    const readFolders = scopes["vault.read"] ?? [];
    if (!folders.length || (!deps.save && !deps.saveMany)) return fail(403, "not_granted", CANT_CHANGE);
    const b = bodyOf(body, ["notes"], ["notes"]);
    if (!b || !Array.isArray(b.notes)) return fail(400, "bad_params");
    if (b.notes.length > LIMITS.maxBatch) return fail(413, "too_large", `at most ${LIMITS.maxBatch} records per batch`);
    const parsed: { ref: string; ifUpdatedAt: string; content: string | undefined; more: RecordChange; typed: boolean; change: RecordChange | undefined }[] = [];
    for (const entry of b.notes) {
      const checked = checkUpdateFields(entry, ["id", ...UPDATE_KEYS], ["id", "if_updated_at"]);
      if (!checked.ok) return checked.err;
      const ref = (entry as Record<string, unknown>).id;
      if (typeof ref !== "string" || !ref) return fail(400, "bad_params");
      if (!safeRef(ref)) return notFound();
      parsed.push({ ref, ifUpdatedAt: checked.ifUpdatedAt, content: checked.content, more: checked.more, typed: checked.typed, change: checked.change });
    }
    if (!parsed.length) return json(200, "OK", []);
    if (ctx.closed()) return fail(502, "failed");
    // each record is read and saved on its own (core has no batch PATCH): one token per 50, as a page of 50 with bodies
    // is, so a loop of batches can't ask the hub for a thousand calls a token (a batch create is one hub call: one token)
    ctx.charge(Math.ceil(parsed.length / HUB_PAGE_FULL));
    // pre-flight every target note against live hub state in bounded chunks before writing any record
    const resolvedNotes: VaultNote[] = [];
    const fetchedByRef = new Map<string, VaultNote>();
    const PREFLIGHT_CONC = 8;
    for (let i = 0; i < parsed.length; i += PREFLIGHT_CONC) {
      if (ctx.closed()) return fail(502, "failed");
      const chunk = parsed.slice(i, i + PREFLIGHT_CONC);
      const uniqueRefs = [...new Set(chunk.map((c) => c.ref).filter((r) => !fetchedByRef.has(r)))];
      const settled = await Promise.all(uniqueRefs.map(async (ref) => {
        try { return { ref, ok: true as const, note: await deps.getNote(ref) }; }
        catch (e) { return { ref, ok: false as const, err: e }; }
      }));
      for (const s of settled) {
        if (s.ok) fetchedByRef.set(s.ref, s.note);
        else if (s.err instanceof ContractError) throw s.err;
      }
      for (const item of chunk) {
        const note = fetchedByRef.get(item.ref);
        if (!note) return notFound();
        const refused = checkUpdateNote(note, item.more, item.typed, folders, readFolders);
        if (refused) return refused;
        resolvedNotes.push(note);
      }
    }
    if (ctx.closed()) return fail(502, "failed");
    const items: UpdateItem[] = parsed.map((p, i) => ({
      id: resolvedNotes[i]!.id,
      ...(p.content !== undefined ? { content: p.content } : {}),
      ifUpdatedAt: p.ifUpdatedAt,
      ...(p.change ? { more: p.change } : {}),
    }));
    const out: VaultNote[] = [];
    try {
      if (deps.saveMany) {
        out.push(...await deps.saveMany(items));
      } else {
        for (const it of items) {
          if (ctx.closed()) throw new Error("the frame closed mid-batch");
          out.push(await deps.save!(it.id, it.content, it.ifUpdatedAt, it.more));
        }
      }
      forget(...out.flatMap((saved, i) => [parsed[i]?.ref, resolvedNotes[i]?.id, resolvedNotes[i]?.path, saved.id, saved.path]));
      return json(200, "OK", out.map((saved, i) => publicNote({ ...saved, path: saved.path ?? resolvedNotes[i]?.path }, false, null, parsed[i]?.content !== undefined)));
    } catch (e) {
      // a sequential fallback may have saved some before it failed: forget every record of the batch
      forget(...parsed.map((p) => p.ref), ...resolvedNotes.flatMap((n) => [n.id, n.path]), ...out.flatMap((saved) => [saved.id, saved.path]));
      if (e instanceof ContractError) throw e;
      return (e as { status?: number })?.status === 409 || /^(error:\s*)?conflict:/i.test(String(e)) ? fail(409, "conflict") : fail(502, "failed");
    }
  }

  /** PATCH /api/notes/:ref {if_updated_at, if_body_rev?, content?, metadata?, types?, tags?}: a change to a record inside a folder
   *  the grant lets it change, in one call, judged on the note as read now. */
  async function update(ref: string, body: string | null, scopes: Resolved, ctx: CallCtx): Promise<FetchResult> {
    const folders = scopes["vault.update"] ?? [];
    if (!folders.length || !deps.save) return fail(403, "not_granted", CANT_CHANGE);
    const b = bodyOf(body, UPDATE_KEYS, ["if_updated_at"]);
    const checked = b ? checkUpdateFields(b, UPDATE_KEYS, ["if_updated_at"]) : { ok: false as const, err: fail(400, "bad_params") };
    if (!checked.ok) return checked.err;
    if (!safeRef(ref)) return notFound();
    ctx.charge(1);
    let note: VaultNote;
    try { note = await deps.getNote(ref); } catch (e) { if (e instanceof ContractError) throw e; return notFound(); }
    const refused = checkUpdateNote(note, checked.more, checked.typed, folders, scopes["vault.read"] ?? []);
    if (refused) return refused;
    if (ctx.closed()) return fail(502, "failed");
    try {
      const saved = await deps.save(note.id, checked.content, checked.ifUpdatedAt, checked.change);
      forget(ref, note.id, note.path, saved.id, saved.path);
      // a change without a body answers without a body_rev: the hub's is of the body as it is now (a transcript's words
      // in it, maybe), not of the words the applet holds, and a save with it would write over them
      return json(200, "OK", publicNote({ ...saved, path: saved.path ?? note.path }, false, null, checked.content !== undefined));
    } catch (e) {
      if (e instanceof ContractError) throw e;
      return (e as { status?: number })?.status === 409 || /^(error:\s*)?conflict:/i.test(String(e)) ? fail(409, "conflict") : fail(502, "failed");
    }
  }

  /** The note to attach to couldn't be read: out of reach is said as that (a file is never kept for later here: it is
   *  judged on the note as the hub has it now, and half an upload kept offline is worse than none), never as the card's
   *  refusal (T-700 R2: offline, Attach said "only to notes it may change"). */
  const attachUnread = (e: unknown) => e instanceof ContractError ? e
    : isOfflineFailure(e) ? new ContractError(ERROR_CODES.failed, ATTACH_OFFLINE)
    : new ContractError(ERROR_CODES.outOfScope, "it may attach files only to notes it may change");

  const isNavigatorOffline = () => typeof navigator !== "undefined" && navigator.onLine === false;

  /** Pending outbox file attachments for one record, normalized into the Attachment shape (`waiting: true`). */
  const pendingAttachmentsFor = (recordId: string): Attachment[] => {
    const ob = opts.outbox;
    if (!ob) return [];
    return ob.mine()
      // (what the vault refused waits for the person in the Waiting to send sheet, not here as if it were going)
      .filter((r) => r.kind === "attach" && r.record === recordId && STILL_GOING.includes(r.state) && r.refused !== "this-one" && r.attachment)
      .map((r) => ({
        id: null,
        path: "",
        name: r.attachment!.name,
        type: r.attachment!.type,
        kind: r.attachment!.kind,
        size: r.attachment!.size,
        embed: "",
        recordId,
        waiting: true,
        queuedId: r.id,
        ...(r.state === "needs-sign-in" ? { waitingOn: "sign-in" as const } : {}),
        ...(r.attachment!.width !== undefined ? { width: r.attachment!.width } : {}),
        ...(r.attachment!.height !== undefined ? { height: r.attachment!.height } : {}),
        ...(r.attachment!.seconds !== undefined ? { seconds: r.attachment!.seconds } : {}),
      }));
  };

  /** Resolve a target note locally when offline (or when targeting a queued create), enforcing the exact same write scope
   *  as an online attach: never queues onto a code note, system record, or out-of-scope folder. */
  async function resolveOfflineAttachTarget(noteId: string, scopes: Resolved, ctx: CallCtx): Promise<{ note: VaultNote; after: string[] }> {
    const ob = opts.outbox;
    if (!ob) throw new ContractError(ERROR_CODES.failed, ATTACH_OFFLINE);
    const update = scopes["vault.update"] ?? [];
    const read = scopes["vault.read"] ?? [];
    let note: VaultNote | null = ob.created(noteId);
    const viaVaults = !!note && ob.createdViaVaults?.(noteId) === true;
    let after: string[] = [];
    if (note) {
      const createRow = ob.mine().find((r) => r.kind === "create" && r.record === note!.id && r.state !== "done");
      if (createRow) after = [createRow.id];
    } else {
      if (deps.kept) {
        try { note = await getNote(noteId, ctx, deps.kept); } catch (e) { if (e instanceof ContractError) throw e; note = null; }
      }
      if (!note && opts.local) {
        try { note = await opts.local.getNote(noteId, read); } catch { note = null; }
      }
      if (!note) note = made.get(noteId) ?? handed.get(noteId) ?? null;
    }
    if (!note) throw new ContractError(ERROR_CODES.failed, ATTACH_OFFLINE);
    if (unwritable(note) || (viaVaults ? !canVaultsWriteRecord(note) : !writable(update, note.path))) {
      throw new ContractError(ERROR_CODES.outOfScope, "it may attach files only to notes it may change");
    }
    return { note, after };
  }

  /** Stage bytes into the device outbox for an already scope-checked note and return the honest `waiting: true` Attachment. */
  async function queueOfflineAttach(
    noteIdRef: string,
    note: VaultNote,
    after: string[],
    file: { bytes: ArrayBuffer; type: string; name?: string; dims: { width: number; height: number } | null; seconds?: number; transcribe: boolean; diarize?: DiarizeOption },
    scopes: Resolved,
    ctx: CallCtx,
  ): Promise<Attachment> {
    const ob = opts.outbox;
    if (!ob) throw new ContractError(ERROR_CODES.failed, ATTACH_OFFLINE);
    if (ctx.closed()) throw new ContractError(ERROR_CODES.failed);
    if (file.bytes.byteLength > FILE_MAX) throw new ContractError(ERROR_CODES.tooLarge, ATTACH_TOO_LARGE_OFFLINE);
    const create = scopes["vault.create"] ?? [];
    const update = scopes["vault.update"] ?? [];
    let row: QueuedRow;
    try {
      row = await ob.queue({
        kind: "attach",
        id: note.id,
        path: note.path ?? null,
        bytes: file.bytes,
        type: file.type,
        ...(file.name ? { name: file.name } : {}),
        ...(file.dims ? { width: file.dims.width, height: file.dims.height } : {}),
        ...(file.seconds !== undefined ? { seconds: file.seconds } : {}),
        transcribe: file.transcribe,
        ...(file.diarize !== undefined ? { diarize: file.diarize } : {}),
        after,
      }, { create, update });
    } catch (e) {
      if (e instanceof ContractError) throw e;
      const msg = e instanceof Error ? e.message : String(e);
      if (/at most|too large/i.test(msg)) throw new ContractError(ERROR_CODES.tooLarge, ATTACH_TOO_LARGE_OFFLINE);
      throw new ContractError(ERROR_CODES.failed, msg || ATTACH_OFFLINE);
    }
    forget(noteIdRef, note.id, note.path);
    lists.forget(note.id);
    const ext = extensionFor(file.type, file.name);
    const fallbackName = `${file.type.startsWith("audio/") ? "voice" : "file"}${ext ? `.${ext}` : ""}`;
    const shownName = file.name ?? fallbackName;
    return {
      id: null,
      path: "",
      name: shownName,
      type: file.type,
      // (from its type and name, as its outbox row says it: the same kind before and after a restart)
      kind: fileKind({ mimeType: file.type, name: shownName }),
      size: file.bytes.byteLength,
      embed: "",
      recordId: note.id,
      waiting: true,
      queuedId: row.id,
      ...(row.state === "needs-sign-in" ? { waitingOn: "sign-in" as const } : {}),
      ...(file.dims ? { width: file.dims.width, height: file.dims.height } : {}),
      ...(file.seconds !== undefined ? { seconds: file.seconds } : {}),
    };
  }

  /** Single shared implementation behind `vault.attach` (bytes), keeping real file names and image dimensions. */
  async function attachBytesImpl(v: AttachBytesParams, scopes: Resolved, ctx: CallCtx): Promise<Attachment & { transcribe: boolean }> {
    if (!deps.attach) throw new ContractError(ERROR_CODES.notGranted, "this vault takes no files from applets here");
    const folders = scopes["vault.update"] ?? [];
    ctx.charge(1);
    const cleanName = v.name ? bareName(v.name) : undefined;
    const dims = fileKind({ mimeType: v.type, name: cleanName, bytes: v.bytes }) === "image" ? imageDimensions(v.bytes) : null;
    const queueFor = async (note: VaultNote, after: string[]) => ({
      ...(await queueOfflineAttach(v.noteId, note, after, {
        bytes: v.bytes,
        type: v.type,
        name: cleanName,
        dims,
        seconds: v.seconds,
        transcribe: v.transcribe,
        diarize: v.diarize,
      }, scopes, ctx)),
      transcribe: v.transcribe,
    });
    if (opts.outbox && (opts.outbox.created(v.noteId) || isNavigatorOffline())) {
      const target = await resolveOfflineAttachTarget(v.noteId, scopes, ctx);
      return queueFor(target.note, target.after);
    }
    let note: VaultNote;
    try { note = await deps.getNote(v.noteId); } catch (e) {
      if (e instanceof ContractError) throw e;
      if (opts.outbox && isOfflineFailure(e)) {
        const target = await resolveOfflineAttachTarget(v.noteId, scopes, ctx);
        return queueFor(target.note, target.after);
      }
      throw attachUnread(e);
    }
    // judged as a PATCH is: on the note as read now, never a code note or one the app guards
    if (!writable(folders, note.path) || unwritable(note)) throw new ContractError(ERROR_CODES.outOfScope, "it may attach files only to notes it may change");
    if (ctx.closed()) throw new ContractError(ERROR_CODES.failed);
    const meta = (cleanName || dims || v.seconds !== undefined || v.diarize !== undefined)
      ? {
          ...(cleanName ? { name: cleanName } : {}),
          ...(dims ? { width: dims.width, height: dims.height } : {}),
          ...(v.seconds !== undefined ? { seconds: v.seconds } : {}),
          ...(v.diarize !== undefined ? { diarize: v.diarize } : {}),
        }
      : undefined;
    let a: { id?: string; path: string; mimeType?: string };
    try {
      a = await deps.attach(note.id, v.bytes, v.type, v.transcribe, meta);
    } catch (e) {
      if (opts.outbox && neverLanded(e)) return queueFor(note, []);
      throw new ContractError(ERROR_CODES.failed, isOfflineFailure(e) ? ATTACH_OFFLINE : refusedWords(e));
    }
    forget(v.noteId, note.id, note.path);
    lists.forget(note.id);
    const path = a.path;
    const type = a.mimeType ?? v.type;
    const name = cleanName ?? displayNameOfPath(path);
    return {
      id: a.id ?? null,
      path,
      name,
      type,
      kind: fileKind({ mimeType: type, name, path, bytes: v.bytes }),
      size: v.bytes.byteLength,
      embed: embedMarkdown(name, path),
      recordId: note.id,
      ...(dims ? { width: dims.width, height: dims.height } : {}),
      ...(v.seconds !== undefined ? { seconds: v.seconds } : {}),
      transcribe: v.transcribe,
    };
  }

  /** Single shared implementation behind `vault.attach` (picked file handle) and legacy `vault.upload`. */
  async function attachFileImpl(v: UploadParams, scopes: Resolved, ctx: CallCtx, allowOffline = false): Promise<{ manifest: Manifest; attachment: Attachment }> {
    if (!deps.upload || !opts.files) throw new ContractError(ERROR_CODES.notGranted, "this vault takes no files from applets here");
    const chosen = opts.files(v.file);
    if (!chosen) throw new ContractError(ERROR_CODES.outOfScope, "only a file picked on this screen");
    ctx.charge(1);
    const queuePicked = async (note: VaultNote, after: string[]) => {
      if (chosen.size > FILE_MAX || (chosen.file && chosen.file.size > FILE_MAX)) {
        throw new ContractError(ERROR_CODES.tooLarge, ATTACH_TOO_LARGE_OFFLINE);
      }
      if (!chosen.file || typeof chosen.file.arrayBuffer !== "function") {
        throw new ContractError(ERROR_CODES.failed, ATTACH_OFFLINE);
      }
      const bytes = await chosen.file.arrayBuffer();
      if (bytes.byteLength > FILE_MAX) throw new ContractError(ERROR_CODES.tooLarge, ATTACH_TOO_LARGE_OFFLINE);
      if (!bytes.byteLength) throw new ContractError(ERROR_CODES.badParams, "empty files can't be queued offline");
      const cleanName = bareName(chosen.name);
      const type = mediaType(chosen.type) ?? mediaType(chosen.file.type) ?? "application/octet-stream";
      const dims = fileKind({ mimeType: type, name: cleanName, bytes }) === "image" ? imageDimensions(bytes) : null;
      const attachment = await queueOfflineAttach(v.noteId, note, after, {
        bytes,
        type,
        name: cleanName,
        dims,
        transcribe: false,
      }, scopes, ctx);
      return { manifest: { name: cleanName, type, size: bytes.byteLength, parts: [] }, attachment };
    };
    if (allowOffline && opts.outbox && (opts.outbox.created(v.noteId) || isNavigatorOffline())) {
      const target = await resolveOfflineAttachTarget(v.noteId, scopes, ctx);
      return queuePicked(target.note, target.after);
    }
    let note: VaultNote;
    try { note = await deps.getNote(v.noteId); } catch (e) {
      if (e instanceof ContractError) throw e;
      if (allowOffline && opts.outbox && isOfflineFailure(e)) {
        const target = await resolveOfflineAttachTarget(v.noteId, scopes, ctx);
        return queuePicked(target.note, target.after);
      }
      throw attachUnread(e);
    }
    if (!writable(scopes["vault.update"] ?? [], note.path) || unwritable(note)) throw new ContractError(ERROR_CODES.outOfScope, "it may attach files only to notes it may change");
    if (ctx.closed()) throw new ContractError(ERROR_CODES.failed);
    const dims = fileKind({ mimeType: chosen.type, name: chosen.name }) === "image" && chosen.file && typeof chosen.file.slice === "function"
      // a phone's photo can carry 64 KB of EXIF before its size: read past it
      ? await chosen.file.slice(0, 262144).arrayBuffer().then((b) => imageDimensions(b)).catch(() => null)
      : null;
    const say = (p: Progress) => { if (v.id && !ctx.closed()) opts.emit?.("vault.upload", { id: v.id, sent: p.sent, size: p.size }); };
    try {
      const manifest = await deps.upload(note.id, chosen, say, ctx.closed);
      const first = manifest.parts[0];
      const path = first?.path ?? "";
      const name = bareName(manifest.name || chosen.name);
      const type = manifest.type || chosen.type || "application/octet-stream";
      const attachment: Attachment = {
        id: first?.id ?? null,
        path,
        name,
        type,
        kind: fileKind({ mimeType: type, name, path }),
        size: manifest.size,
        embed: path && manifest.parts.length === 1 ? embedMarkdown(name, path) : "",
        recordId: note.id,
        ...(dims ? { width: dims.width, height: dims.height } : {}),
        ...(manifest.parts.length > 1 ? { parts: manifest.parts.length } : {}),
      };
      return { manifest, attachment };
    } catch (e) {
      if (allowOffline && opts.outbox && neverLanded(e)) return queuePicked(note, []);
      throw new ContractError(ERROR_CODES.failed, isOfflineFailure(e) ? ATTACH_OFFLINE : refusedWords(e));
    } finally {
      forget(v.noteId, note.id, note.path);
      lists.forget(note.id);
    }
  }

  /** Single shared implementation behind `vault.attach` (recording) and legacy `vault.attachRecording`. */
  /** `withId`: read the record's list for the attachment's id (vault.attach's answer; the older attachRecording's has none). */
  async function attachRecordingImpl(v: RecordingParams, scopes: Resolved, ctx: CallCtx, withId = false): Promise<{ result: { parts: number; done?: false }; attachment: Attachment & { parts: number; done?: false; transcribe: boolean } }> {
    if (!deps.sendRecording || !opts.recordings) throw new ContractError(ERROR_CODES.notGranted, "this vault takes no recordings from applets here");
    ctx.charge(1);
    // a stopped recording whose send fails here, however it fails (the vault out of reach, the note moved), is
    // told of: a quick sheet's comes back to its screen with Send again
    const told = await opts.recordings(v.recording).catch(() => null);
    return (async () => {
      if (!deps.sendRecording || !opts.recordings) throw new ContractError(ERROR_CODES.notGranted);
      let note: VaultNote;
      const sentHere = async () => { const was = await opts.recordings!(v.recording).catch(() => null); return !!was && was.rec.sent?.note === v.noteId && was.rec.sent.vault === was.vault; };
      const refused = async () => (await sentHere()) ? new ContractError(ERROR_CODES.failed, RECORD_GONE) : new ContractError(ERROR_CODES.outOfScope, "it may attach files only to notes it may change");
      try { note = await deps.getNote(v.noteId); } catch (e) {
        if (e instanceof ContractError) throw e;
        const x = e as { message?: string; status?: number; name?: string } | null;
        if (!(x?.message === "not found" || x?.status === 404 || x?.name === "VaultNotFoundError")) throw new ContractError(ERROR_CODES.failed, "the vault couldn't be read just now");
        throw await refused();
      }
      if (!writable(scopes["vault.update"] ?? [], note.path) || unwritable(note)) throw await refused();
      const from = await opts.recordings(v.recording).catch(() => null);
      if (!from) throw new ContractError(ERROR_CODES.outOfScope, "only a recording it made on this device");
      if (ctx.closed()) throw new ContractError(ERROR_CODES.failed);
      const say = (sent: number, parts: number) => { if (v.id && !ctx.closed()) opts.emit?.("vault.recording", { id: v.id, sent, parts }); };
      try {
        const result = await deps.sendRecording(note.id, from, v.transcribe, say, ctx.closed, v.diarize);
        const after = await opts.recordings(v.recording).catch(() => null);
        const rec = after?.rec ?? from.rec;
        // the one file on the record that is the recording: the whole once it is attached, or its only part; while
        // several parts stand for it, none is (path and embed empty, `parts` says how many)
        const sentPath = rec.sent?.whole && rec.sent.wholeOn ? rec.sent.whole : rec.sent?.parts?.length === 1 ? rec.sent.parts[0] : "";
        let attId: string | null = null;
        if (sentPath && withId) {
          // the recording is sent by now: a list that can't be read leaves its id unknown, never the send failed
          // (its charge can refuse at once, before any promise: caught the same)
          let listed: unknown[] = [];
          try { listed = await lists(note.id, () => ctx.charge(1), true); } catch { /* id unknown */ }
          const hit = listed.find((a): a is Record<string, unknown> => plain(a) && a.path === sentPath);
          attId = hit && typeof hit.id === "string" ? hit.id : null;
        }
        const type = rec.type || "audio/webm";
        const name = bareName(rec.name || (sentPath ? displayNameOfPath(sentPath) : "recording"));
        const attachment: Attachment & { parts: number; done?: false; transcribe: boolean } = {
          id: attId,
          path: sentPath,
          name,
          type,
          kind: fileKind({ mimeType: type, name, path: sentPath }),
          size: typeof rec.bytes === "number" ? rec.bytes : 0,
          embed: sentPath ? embedMarkdown(name, sentPath) : "",
          recordId: note.id,
          ...(typeof rec.seconds === "number" && Number.isFinite(rec.seconds) ? { seconds: rec.seconds } : {}),
          parts: result.parts,
          ...(result.done === false ? { done: false } : {}),
          transcribe: v.transcribe,
        };
        return { result, attachment };
      } catch (e) {
        // (in plain words: a refusal by what it means, never the request line or the hub's answer, T-700 P0-1)
        throw new ContractError(ERROR_CODES.failed, refusedWords(e, "the recording"));
      } finally {
        forget(v.noteId, note.id, note.path);
        lists.forget(note.id);
      }
    })().catch((e: unknown) => { if (told?.rec.state === "done") told.failed?.(); throw e; });
  }

  /** Single shared implementation behind `vault.attach` (existing Attachment) and legacy `vault.attachFrom`. */
  async function attachFromImpl(v: AttachFromParams, scopes: Resolved, ctx: CallCtx): Promise<Attachment> {
    const want = storagePath(v.path);
    if (!want) throw notAttached();
    if (!deps.attachments || !deps.attachPath) throw new ContractError(ERROR_CODES.notGranted, "this vault takes no files from applets here");
    // the file: one attached to a record it reads, as the hub lists it now
    ctx.charge(1);
    let from: VaultNote;
    try { from = await deps.getNote(v.from); } catch (e) { if (e instanceof ContractError) throw e; throw isOfflineFailure(e) ? attachUnread(e) : notAttached(); }
    if (!readable(scopes["vault.read"] ?? [], from)) throw notAttached();
    let had: unknown[];
    try { had = await lists(from.id, () => ctx.charge(1), true); } catch (e) { if (e instanceof ContractError) throw e; throw new ContractError(ERROR_CODES.failed); }
    // a picture only: one it could read itself (vault.file), never a document carried to a record others may see
    const att = had.find((a): a is Record<string, unknown> => plain(a) && a.path === want);
    const type = att && listedPicture(att, want);
    if (!att || !type) throw notAttached();
    const rawSize = typeof att.size === "number" && Number.isFinite(att.size) ? att.size : (typeof att.fileSize === "number" && Number.isFinite(att.fileSize) ? att.fileSize : 0);
    const rawName = typeof att.name === "string" && att.name.trim() ? bareName(att.name) : displayNameOfPath(want);
    // the record it goes onto: judged as attach is, on the note as read now
    ctx.charge(1);
    let note: VaultNote;
    try { note = await deps.getNote(v.noteId); } catch (e) { throw attachUnread(e); }
    if (!writable(scopes["vault.update"] ?? [], note.path) || unwritable(note)) throw new ContractError(ERROR_CODES.outOfScope, "it may attach files only to notes it may change");
    // there already: nothing to do (a save that attaches each time it is made stays one attachment)
    let has: unknown[];
    try { has = await lists(note.id, () => ctx.charge(1), true); } catch (e) { if (e instanceof ContractError) throw e; throw new ContractError(ERROR_CODES.failed); }
    const there = has.find((a): a is Record<string, unknown> => plain(a) && a.path === want);
    if (there) {
      return {
        id: typeof there.id === "string" ? there.id : null,
        path: want,
        name: rawName,
        type,
        kind: fileKind({ mimeType: type, name: rawName, path: want }),
        size: rawSize,
        embed: embedMarkdown(rawName, want),
        recordId: note.id,
      };
    }
    if (ctx.closed()) throw new ContractError(ERROR_CODES.failed);
    const a = await deps.attachPath(note.id, want, type).catch((e: unknown) => { throw new ContractError(ERROR_CODES.failed, refusedWords(e)); });
    forget(v.noteId, note.id, note.path);
    lists.forget(note.id);
    const finalPath = a.path ?? want;
    const finalType = a.mimeType ?? type;
    return {
      id: a.id ?? null,
      path: finalPath,
      name: rawName,
      type: finalType,
      kind: fileKind({ mimeType: finalType, name: rawName, path: finalPath }),
      size: rawSize,
      embed: embedMarkdown(rawName, finalPath),
      recordId: note.id,
    };
  }

  // its writes kept for later, as they change (the kit's onQueued, useQueued)
  // (from what is queued already: a module made while a file still waits, after a restart, forgets its list when it goes)
  let prevPendingAttachRecords = new Set<string>((opts.outbox?.mine() ?? []).filter((r) => r.kind === "attach" && r.state !== "done").map((r) => r.record));
  const unqueue = opts.outbox
    ? opts.outbox.subscribe(() => {
        const rows = opts.outbox!.mine();
        const cur = new Set(rows.filter((r) => r.kind === "attach" && r.state !== "done").map((r) => r.record));
        // when any pending attach finishes or is dropped, clear the 10 s attachment-list cache so the next read sees the hub's synced file immediately
        for (const recId of prevPendingAttachRecords) if (!cur.has(recId)) lists.forget(recId);
        prevPendingAttachRecords = cur;
        if (opts.emit) { try { opts.emit("vault.queued", rows); } catch { /* the screen went */ } }
      })
    : null;
  /** A refusal of a write kept for later, in the words a fetch's would have. */
  const refusal = (r: FetchResult): ContractError => {
    let m: string | undefined;
    try { m = (JSON.parse(r.body) as { message?: string }).message; } catch { /* none */ }
    return new ContractError(r.status === 403 ? (r.statusText === "out_of_scope" ? ERROR_CODES.outOfScope : ERROR_CODES.notGranted) : r.status === 413 ? ERROR_CODES.tooLarge : ERROR_CODES.badParams, m);
  };
  /** Shared implementation for `vault.link` and `vault.unlink`: requires `write` on `sourceId` (verified against
   *  `vault.update` and protected/code record guards) AND `read` on `targetId` (no existence oracle). */
  async function mutateLink(
    mode: "link" | "unlink",
    v: { sourceId: string; targetId: string; relationship?: string },
    scopes: Resolved,
    ctx: CallCtx,
  ) {
    const updateFolders = scopes["vault.update"] ?? [];
    const readFolders = scopes["vault.read"] ?? [];
    if (!updateFolders.length || !deps.save) throw new ContractError(ERROR_CODES.notGranted, CANT_CHANGE);
    if (!readFolders.length) throw new ContractError(ERROR_CODES.notGranted, CANT_READ);
    const sourceUnwritable = () => new ContractError(ERROR_CODES.outOfScope, NOT_CHANGEABLE);
    const targetUnreadable = () => new ContractError(ERROR_CODES.outOfScope, "target record is not in a folder this applet may read");
    // Pre-flight path refs so out-of-scope paths never hit the hub
    if (v.targetId.includes("/") && !readable(readFolders, v.targetId)) throw targetUnreadable();
    if (v.sourceId.includes("/") && !writable(updateFolders, v.sourceId)) throw sourceUnwritable();
    ctx.charge(1);
    const needLinks = mode === "unlink" && !v.relationship;
    let source: VaultNote;
    try { source = await deps.getNote(v.sourceId, needLinks ? { links: true } : undefined); } catch (e) {
      if (e instanceof ContractError) throw e;
      if (isOfflineFailure(e)) throw new ContractError(ERROR_CODES.failed, "the vault couldn't be reached just now");
      throw sourceUnwritable();
    }
    // never one of the app's own names, its own settings record's either (updateRecord takes that one): a link is the records'
    const sourceProtected = [...(source.tags ?? []), ...(source.types ?? [])].some((t) => appsOwnName(t));
    if (!writable(updateFolders, source.path) || unwritable(source) || sourceProtected) {
      if (!readable(readFolders, source)) throw sourceUnwritable();
      if (isAppletCode(source)) throw new ContractError(ERROR_CODES.outOfScope, CODE);
      if (sourceProtected) throw new ContractError(ERROR_CODES.outOfScope, APPS_OWN);
      throw sourceUnwritable();
    }
    let target: VaultNote;
    ctx.charge(1);
    try { target = await deps.getNote(v.targetId); } catch (e) {
      if (e instanceof ContractError) throw e;
      if (isOfflineFailure(e)) throw new ContractError(ERROR_CODES.failed, "the vault couldn't be reached just now");
      throw targetUnreadable();
    }
    if (!readable(readFolders, target) || isAppletCode(target)) throw targetUnreadable();
    if (ctx.closed()) throw new ContractError(ERROR_CODES.failed);
    let linksChange: LinkChange;
    if (mode === "link") {
      linksChange = { add: [{ target: target.id, relationship: v.relationship! }] };
    } else if (v.relationship) {
      linksChange = { remove: [{ target: target.id, relationship: v.relationship }] };
    } else {
      const rels = ownLinksTo(source as unknown as Record<string, unknown>, target.id, source.links_shape === "v35" ? "v35" : "hydrated");
      if (!rels) throw new ContractError(ERROR_CODES.badParams, "this record has more kinds of link than can be read at once: name the relationship to take away");
      if (!rels.length) return publicNote(source, false, null, false);
      linksChange = { remove: rels.map((relationship) => ({ target: target.id, relationship })) };
    }
    ctx.charge(1);
    try {
      const saved = await deps.save(source.id, undefined, source.updatedAt ?? "", { links: linksChange });
      forget(v.sourceId, source.id, source.path, saved.id, saved.path, v.targetId, target.id, target.path);
      return publicNote({ ...saved, path: saved.path ?? source.path }, false, null, false);
    } catch (e) {
      if (e instanceof ContractError) throw e;
      if ((e as { status?: number })?.status === 409 || /^(error:\s*)?conflict:/i.test(String(e))) {
        throw new ContractError(ERROR_CODES.failed, "conflict: the source record changed while updating links; try again");
      }
      if (isOfflineFailure(e)) throw new ContractError(ERROR_CODES.failed, "the vault couldn't be reached just now");
      throw new ContractError(ERROR_CODES.failed, "the vault couldn't update links just now");
    }
  }
  const RECORD_WORDS: Record<string, string> = { body: "content", fields: "metadata" };
  return {
    namespace: "vault",
    /** Ends every watch (the screen went, or a new session started). */
    stop() { for (const s of watches.values()) s(); watches.clear(); unqueue?.(); },
    methods: {
      // vault.aggregate({pathPrefix, op?, field?, groupBy?, tag?, type?, fields?}): core's rollup (`aggregate[...]` on the
      // records read) over one folder this applet may read, so a dashboard counts without reading every record. Always a
      // folder: the vault's top holds the app's own folders (Parachute/, .parachute/), which a rollup can't leave out, and
      // the app's own names are left out by the hub (`exclude_tag`), as a read never shows their records.
      aggregate: {
        cap: "vault.read",
        validate: (p: unknown) => {
          if (!plain(p) || !hasOnly(p, ["pathPrefix", "op", "field", "groupBy", "tag", "type", "fields"])) return { ok: false };
          if (typeof p.pathPrefix !== "string" || !p.pathPrefix || hasHidden(p.pathPrefix)) {
            throw new ContractError(ERROR_CODES.badParams, "vault.aggregate needs a pathPrefix: a folder this applet may read, ending in /");
          }
          const pathPrefix = safePrefix(p.pathPrefix);
          if (!pathPrefix) throw new ContractError(ERROR_CODES.badParams, "pathPrefix must be a folder ending in /");
          const op = p.op === undefined ? "count" : p.op;
          if (typeof op !== "string" || !AGGREGATE_OPS.has(op as AggregateOp)) throw new ContractError(ERROR_CODES.badParams, "aggregate op must be count or sum");
          const name = (x: unknown) => typeof x === "string" && FIELD_KEY.test(x) && !FORBIDDEN_FIELD_KEYS.has(x) && !KEPT_FIELDS.test(x) && x !== "link_count";
          if (p.field !== undefined && !name(p.field)) throw new ContractError(ERROR_CODES.badParams, "invalid aggregate field name");
          if (p.groupBy !== undefined && !(typeof p.groupBy === "string" && (AGGREGATE_GROUP_BUILTINS.has(p.groupBy) || name(p.groupBy)))) {
            throw new ContractError(ERROR_CODES.badParams, "groupBy must be \"folder\", \"tag\", or a field name");
          }
          const field = (p.field as string | undefined) ?? null, groupBy = (p.groupBy as string | undefined) ?? null;
          if (op === "sum" && (!field || !groupBy)) throw new ContractError(ERROR_CODES.badParams, "a sum needs a field and a groupBy");
          const label = (x: unknown): string | null | false => {
            if (x === undefined || x === null) return null;
            if (typeof x !== "string") return false;
            const t = x.trim().replace(/^#/, "");
            return t && t.length <= 100 && !hasHidden(t) && !t.includes("#") ? t : false;
          };
          const tag = label(p.tag), type = label(p.type);
          const meta = aggregateMetaOf(p.fields);
          if (tag === false || type === false || !meta) return { ok: false };
          return { ok: true, value: { pathPrefix, op: op as AggregateOp, field, groupBy, tag, type, meta, exclude: AGGREGATE_EXCLUDED } };
        },
        async run(v: { pathPrefix: string } & AggregateDepsQuery, scopes, ctx) {
          const granted = scopes["vault.read"] ?? [];
          if (!granted.length) throw new ContractError(ERROR_CODES.notGranted, CANT_READ);
          if (!folderWithin(granted, v.pathPrefix) || !canSealedAppletRead(v.pathPrefix)) throw new ContractError(ERROR_CODES.outOfScope, NOT_READABLE);
          const unsupported = () => new ContractError(ERROR_CODES.failed, "this Parachute can't count records yet");
          if (!deps.aggregate) throw unsupported();
          ctx.charge(1);
          const { pathPrefix, ...q } = v;
          let raw: unknown;
          try { raw = await deps.aggregate(pathPrefix, q); } catch (e) {
            if (e instanceof ContractError) throw e;
            const o = e as { status?: number; unsupported?: boolean; message?: string } | null;
            if (o?.unsupported) throw unsupported();
            if (o?.status === 400) throw new ContractError(ERROR_CODES.badParams, o.message || "your Parachute refused the aggregate query");
            if (isOfflineFailure(e)) throw new ContractError(ERROR_CODES.failed, "the vault couldn't be reached just now");
            throw new ContractError(ERROR_CODES.failed, "vault.aggregate failed");
          }
          // core answers rows of { group, value } (one { group: null, value } without a groupBy); a hub before the rollup
          // ignores aggregate[...] and answers the records themselves, which have an id and no value
          if (!Array.isArray(raw)) throw unsupported();
          const rows: AggregateBucket[] = [];
          for (const r of raw) {
            if (!plain(r) || "id" in r || !(r.value === null || (typeof r.value === "number" && Number.isFinite(r.value)))) throw unsupported();
            rows.push({ group: r.group === null || r.group === undefined ? null : String(r.group), value: r.value as number | null });
          }
          if (!v.groupBy) return { value: rows[0]?.value ?? (v.op === "count" ? 0 : null) } satisfies AggregateScalar;
          // a folder group under the prefix is named in full (the null group: the records right in it); a tag group of the
          // app's own is never said
          return rows.filter((r) => r.group === null
            || (v.groupBy === "folder" ? folderWithin([v.pathPrefix], `${r.group}/`) && canSealedAppletRead(`${r.group}/`) : !(v.groupBy === "tag" && appsOwnName(r.group))));
        },
      },
      // vault.link({sourceId, targetId, relationship}): add a typed link from a writable source record to a readable target record.
      link: {
        cap: "vault.update",
        validate: (p: unknown) => {
          if (!plain(p) || !hasOnly(p, ["sourceId", "targetId", "relationship"])) return { ok: false };
          if (typeof p.sourceId !== "string" || !safeRef(p.sourceId) || typeof p.targetId !== "string" || !safeRef(p.targetId)) return { ok: false };
          if (typeof p.relationship !== "string" || !LINK_REL.test(p.relationship) || hasHidden(p.relationship)) {
            throw new ContractError(ERROR_CODES.badParams, "relationship must be 1 to 64 plain characters");
          }
          return { ok: true, value: { sourceId: p.sourceId, targetId: p.targetId, relationship: p.relationship } };
        },
        run: (v: { sourceId: string; targetId: string; relationship: string }, scopes, ctx) => mutateLink("link", v, scopes, ctx),
      },
      // vault.unlink({sourceId, targetId, relationship?}): remove a typed link (or all outbound links when relationship is omitted)
      // from a writable source record to a readable target record.
      unlink: {
        cap: "vault.update",
        validate: (p: unknown) => {
          if (!plain(p) || !hasOnly(p, ["sourceId", "targetId", "relationship"])) return { ok: false };
          if (typeof p.sourceId !== "string" || !safeRef(p.sourceId) || typeof p.targetId !== "string" || !safeRef(p.targetId)) return { ok: false };
          let relationship: string | undefined;
          if (p.relationship !== undefined) {
            if (typeof p.relationship !== "string" || !LINK_REL.test(p.relationship) || hasHidden(p.relationship)) {
              throw new ContractError(ERROR_CODES.badParams, "relationship must be 1 to 64 plain characters");
            }
            relationship = p.relationship;
          }
          return { ok: true, value: { sourceId: p.sourceId, targetId: p.targetId, relationship } };
        },
        run: (v: { sourceId: string; targetId: string; relationship?: string }, scopes, ctx) => mutateLink("unlink", v, scopes, ctx),
      },
      // vault.queue({bytes}): a write kept on this device until the vault can be reached (docs/WRITE-AN-APPLET.md
      // "Writing offline"), judged now as a fetch's would be. bytes: {record, after?}, the record in record words:
      // a new one {path, body, types?, tags?, fields?} (its id is the device's, never the applet's), or a change
      // {id, body?, fields?, types?: {add, remove}, tags?: {add, remove}, if_updated_at?, if_body_rev?} to one it has read
      // on this device (or queued). Answers {id, path, waiting: true} once kept on disk.
      queue: {
        cap: null,
        validate: (p: unknown) => {
          if (!plain(p) || !hasOnly(p, ["bytes"]) || !(p.bytes instanceof ArrayBuffer)) return { ok: false };
          if (p.bytes.byteLength > LIMITS.maxWriteBytes) throw new ContractError(ERROR_CODES.tooLarge, "a write kept for later is 2 MB at most");
          let raw: unknown;
          try { raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(p.bytes)); } catch { return { ok: false }; }
          if (!plain(raw) || !hasOnly(raw, ["record", "after", "madeAt"]) || !plain(raw.record)) return { ok: false };
          const after = raw.after === undefined ? [] : raw.after;
          if (!Array.isArray(after) || after.length > 20 || !after.every((a) => typeof a === "string" && /^[0-9A-HJKMNP-TV-Z]{26}$/.test(a))) return { ok: false };
          const madeAt = raw.madeAt === undefined ? undefined : (typeof raw.madeAt === "string" && raw.madeAt.length <= 40 && !Number.isNaN(Date.parse(raw.madeAt)) ? raw.madeAt : null);
          if (madeAt === null) return { ok: false };
          return { ok: true, value: { record: raw.record as Record<string, unknown>, after: after as string[], madeAt } };
        },
        async run({ record, after, madeAt }: { record: Record<string, unknown>; after: string[]; madeAt?: string }, scopes, ctx) {
          const ob = opts.outbox;
          if (!ob) throw new ContractError(ERROR_CODES.notGranted, "this screen keeps no writes for later");
          const create = scopes["vault.create"] ?? [], update = scopes["vault.update"] ?? [];
          const raw = Object.fromEntries(Object.entries(record).map(([k, v]) => [RECORD_WORDS[k] ?? k, v]));
          ctx.charge(1);
          if (!("id" in raw)) {
            if (!create.length) throw new ContractError(ERROR_CODES.notGranted, CANT_ADD);
            const checked = checkCreate(raw, create);
            if (!checked.ok) throw refusal(checked.err);
            const row = await ob.queue({ kind: "create", item: checked.item, after, madeAt }, { create, update });
            return { id: row.record, path: row.path, waiting: true, queuedId: row.id };
          }
          if (!update.length) throw new ContractError(ERROR_CODES.notGranted, CANT_CHANGE);
          const ref = raw.id;
          if (typeof ref !== "string" || !safeRef(ref)) throw new ContractError(ERROR_CODES.badParams);
          const rest: Record<string, unknown> = { ...raw, if_updated_at: typeof raw.if_updated_at === "string" && raw.if_updated_at ? raw.if_updated_at : "-" };
          delete rest.id;
          const checked = checkUpdateFields(rest, UPDATE_KEYS, []);
          if (!checked.ok) throw refusal(checked.err);
          // the record as this device last read it (or as its own create will make it): what it is judged on, and the
          // version the change is laid on. Checks pending outbox creates, complete kept-folder records (when offline),
          // per-record read cache / hub, and records read with bodies via queryRecords({ includeBody: true }) (F-01).
          const readScopes = scopes["vault.read"] ?? [];
          let note: VaultNote | null = ob.created(ref);
          if (!note && opts.local?.isOffline?.()) {
            const loc = await opts.local.getNote(ref, readScopes);
            if (loc && readable(readScopes, loc)) note = loc;
            else note = readWithBody.get(ref) ?? null;
          }
          if (!note) {
            const d: Reads = deps.kept ?? deps;
            try { note = await getNote(ref, ctx, d); } catch (e) {
              if (e instanceof ContractError) throw e;
              note = null;
              // "gone" from the device's copies may be an old answer: said deleted only when the hub says so now
              if (goneOnline(e)) {
                ctx.charge(1);
                const live = await deps.getNote(ref).then((n) => n, (x: unknown) => (goneOnline(x) ? "gone" as const : null));
                if (live === "gone") throw new ContractError(ERROR_CODES.failed, NOTE_DELETED);
                note = live;
              } else if (isOfflineFailure(e)) {
                const loc = opts.local ? await opts.local.getNote(ref, readScopes) : null;
                note = (loc && readable(readScopes, loc) ? loc : null) ?? readWithBody.get(ref) ?? null;
              }
            }
          }
          if (!note) throw new ContractError(ERROR_CODES.failed, "it can be changed offline only once it has been read on this device");
          const viaVaults = ob.createdViaVaults?.(ref) === true;
          if (viaVaults) {
            if (!canVaultsWriteRecord(note) || unwritable(note)) throw new ContractError(ERROR_CODES.outOfScope, NOT_CHANGEABLE);
            // its names, and anything that publishes, are `vaults.queue`'s to judge (the publishing guard is there): here
            // only words and plain fields
            if (checked.more.types || checked.more.tags || (checked.more.metadata && Object.keys(checked.more.metadata).some((k) => /^publish/i.test(k)))) {
              throw new ContractError(ERROR_CODES.outOfScope, "its names change through vaults.queue");
            }
          } else {
            const refused = checkUpdateNote(note, checked.more, checked.typed, update, scopes["vault.read"] ?? []);
            if (refused) throw refusal(refused);
          }
          const asked = raw.if_updated_at;
          const base = ob.created(ref) ? null : { updatedAt: typeof asked === "string" && asked ? asked : note.updatedAt ?? "", bodyRev: typeof raw.if_body_rev === "string" ? raw.if_body_rev : note.body_rev ?? null };
          const row = await ob.queue({ kind: "change", id: note.id, path: note.path ?? null, ...(checked.content !== undefined ? { content: checked.content } : {}), more: checked.more, base, after }, { create, update });
          forget(ref, note.id, note.path);
          return { id: note.id, path: row.path ?? note.path ?? null, waiting: true, queuedId: row.id };
        },
      },
      // vault.queueAttach({noteId, bytes, type, transcribe?, diarize?, after?}): stage a file/voice clip in the outbox to attach
      // to a queued or existing note when the vault can be reached.
      queueAttach: {
        cap: "vault.update",
        validate: (p: unknown) => {
          if (!plain(p) || !hasOnly(p, ["noteId", "bytes", "type", "transcribe", "diarize", "after"]) || typeof p.noteId !== "string" || !safeRef(p.noteId)) return { ok: false };
          const type = mediaType(p.type);
          if (!type || !(p.bytes instanceof ArrayBuffer) || !p.bytes.byteLength || p.bytes.byteLength > FILE_MAX || (p.transcribe !== undefined && typeof p.transcribe !== "boolean") || (p.diarize !== undefined && !isDiarizeOption(p.diarize))) return { ok: false };
          const after = p.after === undefined ? [] : p.after;
          if (!Array.isArray(after) || after.length > 20 || !after.every((a) => typeof a === "string" && /^[0-9A-HJKMNP-TV-Z]{26}$/.test(a))) return { ok: false };
          return { ok: true, value: { noteId: p.noteId, bytes: p.bytes, type, transcribe: p.transcribe === true, ...(isDiarizeOption(p.diarize) ? { diarize: p.diarize } : {}), after: after as string[] } };
        },
        async run(v: AttachParams & { after: string[] }, scopes, ctx) {
          const ob = opts.outbox;
          if (!ob) throw new ContractError(ERROR_CODES.notGranted, "this screen keeps no writes for later");
          const create = scopes["vault.create"] ?? [], update = scopes["vault.update"] ?? [];
          ctx.charge(1);
          const readScopes = scopes["vault.read"] ?? [];
          let note: VaultNote | null = ob.created(v.noteId);
          const viaVaults = !!note && ob.createdViaVaults?.(v.noteId) === true;
          if (!note && opts.local?.isOffline?.()) {
            const loc = await opts.local.getNote(v.noteId, readScopes);
            if (loc && readable(readScopes, loc)) note = loc;
            else note = made.get(v.noteId) ?? readWithBody.get(v.noteId) ?? handed.get(v.noteId) ?? null;
          }
          if (!note) {
            const d: Reads = deps.kept ?? deps;
            try { note = await getNote(v.noteId, ctx, d); } catch (e) {
              if (e instanceof ContractError) throw e;
              const loc = opts.local && isOfflineFailure(e) ? await opts.local.getNote(v.noteId, readScopes) : null;
              note = (loc && readable(readScopes, loc) ? loc : null) ?? made.get(v.noteId) ?? readWithBody.get(v.noteId) ?? handed.get(v.noteId) ?? null;
            }
          }
          if (!note || unwritable(note) || (viaVaults ? !canVaultsWriteRecord(note) : !writable(update, note.path))) {
            throw new ContractError(ERROR_CODES.outOfScope, "it may attach files only to notes it may change");
          }
          const row = await ob.queue({ kind: "attach", id: note.id, path: note.path ?? null, bytes: v.bytes, type: v.type, transcribe: v.transcribe, ...(v.diarize !== undefined ? { diarize: v.diarize } : {}), after: v.after }, { create, update });
          return { id: row.id, record: note.id, path: row.path, waiting: true };
        },
      },
      // vault.queueAttachRecording({noteId, recording, transcribe?, diarize?, after?}): queue a local device recording to be
      // uploaded and attached automatically by the shell outbox flusher.
      queueAttachRecording: {
        cap: "vault.update",
        validate: (p: unknown) => {
          if (!plain(p) || !hasOnly(p, ["noteId", "recording", "transcribe", "diarize", "after"]) || typeof p.noteId !== "string" || !safeRef(p.noteId)) return { ok: false };
          if (typeof p.recording !== "string" || !/^r[a-z0-9]{6,24}$/.test(p.recording) || (p.transcribe !== undefined && typeof p.transcribe !== "boolean") || (p.diarize !== undefined && !isDiarizeOption(p.diarize))) return { ok: false };
          const after = p.after === undefined ? [] : p.after;
          if (!Array.isArray(after) || after.length > 20 || !after.every((a) => typeof a === "string" && /^[0-9A-HJKMNP-TV-Z]{26}$/.test(a))) return { ok: false };
          return { ok: true, value: { noteId: p.noteId, recording: p.recording, transcribe: p.transcribe === true, ...(isDiarizeOption(p.diarize) ? { diarize: p.diarize } : {}), after: after as string[] } };
        },
        async run(v: { noteId: string; recording: string; transcribe: boolean; diarize?: DiarizeOption; after: string[] }, scopes, ctx) {
          const ob = opts.outbox;
          if (!ob || !opts.recordings) throw new ContractError(ERROR_CODES.notGranted, "this screen keeps no recordings for later");
          const create = scopes["vault.create"] ?? [], update = scopes["vault.update"] ?? [];
          ctx.charge(1);
          const readScopes = scopes["vault.read"] ?? [];
          let note: VaultNote | null = ob.created(v.noteId);
          const viaVaults = !!note && ob.createdViaVaults?.(v.noteId) === true;
          if (!note && opts.local?.isOffline?.()) {
            const loc = await opts.local.getNote(v.noteId, readScopes);
            if (loc && readable(readScopes, loc)) note = loc;
            else note = made.get(v.noteId) ?? readWithBody.get(v.noteId) ?? handed.get(v.noteId) ?? null;
          }
          if (!note) {
            const d: Reads = deps.kept ?? deps;
            try { note = await getNote(v.noteId, ctx, d); } catch (e) {
              if (e instanceof ContractError) throw e;
              const loc = opts.local && isOfflineFailure(e) ? await opts.local.getNote(v.noteId, readScopes) : null;
              note = (loc && readable(readScopes, loc) ? loc : null) ?? made.get(v.noteId) ?? readWithBody.get(v.noteId) ?? handed.get(v.noteId) ?? null;
            }
          }
          if (!note || unwritable(note) || (viaVaults ? !canVaultsWriteRecord(note) : !writable(update, note.path))) {
            throw new ContractError(ERROR_CODES.outOfScope, "it may attach files only to notes it may change");
          }
          const from = await opts.recordings(v.recording).catch(() => null);
          if (!from) throw new ContractError(ERROR_CODES.outOfScope, "only a recording it made on this device");
          const row = await ob.queue({
            kind: "attachRecording",
            id: note.id,
            path: note.path ?? null,
            recording: v.recording,
            subject: from.subject ?? "",
            inherits: from.inherits,
            sheetFor: from.sheetFor,
            type: from.rec.type,
            transcribe: v.transcribe,
            ...(v.diarize !== undefined ? { diarize: v.diarize } : {}),
            after: v.after,
          }, { create, update });
          return { id: row.id, record: note.id, path: row.path, waiting: true };
        },
      },
      // vault.mayKeepSettings(): {ok} whether its settings record may be written now without asking anyone (T-734: the
      // kit writes an applet's settings the first time it runs in a vault of the person's own that this device may
      // write; in a vault that is someone else's, or one it may only read, it writes nothing and asks nothing)
      mayKeepSettings: {
        cap: null,
        validate: (p: unknown) => (plain(p) && hasOnly(p, []) ? { ok: true, value: null } : { ok: false }),
        async run() { try { return { ok: !!opts.quietWrite?.() }; } catch { return { ok: false }; } },
      },
      // vault.queued(): its writes kept for later, waiting, needing the person, or sent this week
      queued: {
        cap: null,
        validate: (p: unknown) => (plain(p) && hasOnly(p, []) ? { ok: true, value: null } : { ok: false }),
        async run() { await opts.outbox?.ready?.().catch(() => {}); return opts.outbox?.mine() ?? []; },
      },
      // vault.keep({pathPrefix, files?}): mark a folder inside this applet's read grants as kept offline on this device.
      keep: {
        cap: "vault.read",
        validate: (p: unknown) => {
          if (!plain(p) || !hasOnly(p, ["pathPrefix", "files"])) return { ok: false };
          const pathPrefix = typeof p.pathPrefix === "string" && !hasHidden(p.pathPrefix) ? safePrefix(p.pathPrefix) : null;
          if (!pathPrefix) return { ok: false };
          const files = p.files === undefined ? "none" : p.files === "all" || p.files === "none" ? p.files : null;
          if (!files) return { ok: false };
          return { ok: true, value: { pathPrefix, files } };
        },
        async run({ pathPrefix, files }: { pathPrefix: string; files: "all" | "none" }, scopes, ctx) {
          if (!opts.kept) throw new ContractError(ERROR_CODES.notGranted, "this screen keeps no folders offline");
          const folders = scopes["vault.read"] ?? [];
          if (!folderWithin(folders, pathPrefix) || !canSealedAppletRead(pathPrefix)) {
            throw new ContractError(ERROR_CODES.outOfScope, "it may keep only a folder it reads");
          }
          ctx.charge(1);
          try { return ownStatus(await opts.kept.keep(pathPrefix, files), folders); } catch (e) {
            // the person's off switch (vault/kept KeepTurnedOff): said in words the applet's author can act on
            if (e instanceof Error && e.name === "KeepTurnedOff") throw new ContractError(ERROR_CODES.notGranted, e.message);
            throw e;
          }
        },
      },
      // vault.unkeep({pathPrefix}): stop keeping a folder for this applet (preserved if another applet or user keeps it).
      unkeep: {
        cap: "vault.read",
        validate: (p: unknown) => {
          if (!plain(p) || !hasOnly(p, ["pathPrefix"])) return { ok: false };
          const pathPrefix = typeof p.pathPrefix === "string" && !hasHidden(p.pathPrefix) ? safePrefix(p.pathPrefix) : null;
          if (!pathPrefix) return { ok: false };
          return { ok: true, value: { pathPrefix } };
        },
        // no scope check: it only lets go of its own keep (another's stays), and says nothing either way; a folder it
        // read before a newer card narrowed its reads can still be let go
        async run({ pathPrefix }: { pathPrefix: string }, _scopes, ctx) {
          if (!opts.kept) throw new ContractError(ERROR_CODES.notGranted, "this screen keeps no folders offline");
          ctx.charge(1);
          await opts.kept.unkeep(pathPrefix);
          return { ok: true };
        },
      },
      // vault.kept(): kept folders inside this applet's own read grants.
      kept: {
        cap: "vault.read",
        validate: (p: unknown) => (plain(p) && hasOnly(p, []) ? { ok: true, value: null } : { ok: false }),
        async run(_v: null, scopes) {
          if (!opts.kept) return [];
          const folders = scopes["vault.read"] ?? [];
          return (await opts.kept.kept(folders)).map((st) => ownStatus(st, folders));
        },
      },
      watch: {
        cap: "vault.read",
        validate: (p: unknown) => (plain(p) && hasOnly(p, ["pathPrefix"]) && typeof p.pathPrefix === "string" && p.pathPrefix.length <= 300 && safeRef(p.pathPrefix) && !hasHidden(p.pathPrefix)
          ? { ok: true, value: { pathPrefix: p.pathPrefix } } : { ok: false }),
        async run({ pathPrefix }: { pathPrefix: string }, scopes, ctx) {
          if (!deps.watch || !opts.emit) throw new ContractError(ERROR_CODES.notGranted, "this screen can't watch the vault");
          const folders = scopes["vault.read"] ?? [];
          // a folder it reads, or one inside it: never the vault, nor a prefix that reaches past its folders or tiers
          if (!folderWithin(folders, pathPrefix) || !canSealedAppletRead(pathPrefix)) throw new ContractError(ERROR_CODES.outOfScope, "it may watch only a folder it reads");
          if (watches.size >= 8) throw new ContractError(ERROR_CODES.tooManyPending, "eight watches at most");
          ctx.charge(1);
          const id = `v${++watchN}`;
          const emit = opts.emit;
          /** The notes it was shown: only those can be said to be gone. */
          const shown = new Set<string>();
          let first = true;
          const fits = (n: VaultNote) => readable(folders, n) && n.path!.startsWith(pathPrefix) && !isAppletCode(n);
          let stop: () => void;
          try {
            stop = deps.watch(pathPrefix, (e) => {
              if (ctx.closed()) { watches.get(id)?.(); watches.delete(id); return; }
              if ("snapshot" in e) {
                const now = e.snapshot.filter((n) => n && typeof n.id === "string" && fits(n));
                // what is there now: the first, so nothing that changed since its own read is lost; a later one (a
                // dropped connection) with the ones that went meanwhile
                if (!first) {
                  try { ctx.charge(1); } catch { /* over its budget: the snapshot still says what changed */ }
                  const ids = new Set(now.map((n) => n.id));
                  for (const gone of [...shown].filter((x) => !ids.has(x))) { shown.delete(gone); emit("vault.events", { id, remove: gone }); }
                }
                for (const n of now) { shown.add(n.id); emit("vault.events", { id, upsert: publicNote(n, false) }); }
                first = false;
              } else if ("upsert" in e) {
                const n = e.upsert;
                if (n && typeof n.id === "string" && fits(n)) { shown.add(n.id); emit("vault.events", { id, upsert: publicNote(n, false) }); }
                // moved out of its folders, or now guarded: gone, as far as it may know
                else if (n && shown.has(n.id)) { shown.delete(n.id); emit("vault.events", { id, remove: n.id }); }
              } else if (shown.has(e.remove)) { shown.delete(e.remove); emit("vault.events", { id, remove: e.remove }); }
            });
          } catch { throw new ContractError(ERROR_CODES.failed, "the vault's live changes can't be reached from here"); }
          if (ctx.closed()) { stop(); throw new ContractError(ERROR_CODES.failed, "the applet's screen went"); }
          watches.set(id, stop);
          return { id };
        },
      },
      unwatch: {
        cap: "vault.read",
        validate: (p: unknown) => (plain(p) && hasOnly(p, ["id"]) && typeof p.id === "string" && /^v\d{1,9}$/.test(p.id) ? { ok: true, value: { id: p.id } } : { ok: false }),
        run: async ({ id }: { id: string }) => { watches.get(id)?.(); watches.delete(id); return null; },
      },
      attachments: {
        cap: "vault.read",
        validate: (p: unknown) => (plain(p) && hasOnly(p, ["id"]) && typeof p.id === "string" && safeRef(p.id)
          ? { ok: true, value: { id: p.id } } : { ok: false }),
        async run({ id }: { id: string }, scopes, ctx) {
          ctx.charge(1);
          const granted = scopes["vault.read"] ?? [];
          await opts.outbox?.ready?.().catch(() => {});
          const created = opts.outbox?.created(id) ?? null;
          if (created) {
            if (!readable(granted, created)) throw notAttached();
            return pendingAttachmentsFor(created.id);
          }
          const withPending = (recordId: string, synced: Attachment[]): Attachment[] => {
            const pending = pendingAttachmentsFor(recordId);
            return pending.length ? [...synced, ...pending] : synced;
          };
          const tryLocal = async (): Promise<Attachment[] | null> => {
            if (opts.local) {
              const localNote = await opts.local.getNote(id, granted);
              if (localNote && readable(granted, localNote)) {
                const rec = { id: localNote.id, metadata: localNote.metadata };
                if (opts.local.attachments) {
                  const loc = await opts.local.attachments(localNote.id, granted);
                  if (loc !== "not_kept") return withPending(localNote.id, normalizeAttachments(loc, rec));
                }
                if (Array.isArray(localNote.attachments)) return withPending(localNote.id, normalizeAttachments(localNote.attachments, rec));
              }
            }
            // offline fallback for a note with pending outbox attachments verifiable locally (kept cache or created this sitting)
            if (opts.outbox) {
              let localNote: VaultNote | null = null;
              if (deps.kept) {
                try { localNote = await getNote(id, ctx, deps.kept); } catch { localNote = null; }
              }
              if (!localNote) localNote = made.get(id) ?? null;
              if (localNote && readable(granted, localNote)) {
                const pending = pendingAttachmentsFor(localNote.id);
                // (the files a kept copy names stay listed beside what waits)
                const already = Array.isArray(localNote.attachments) ? normalizeAttachments(localNote.attachments, { id: localNote.id, metadata: localNote.metadata }) : [];
                if (pending.length || already.length) return [...already, ...pending.filter((p) => !already.some((k) => k.name === p.name && k.size === p.size))];
              }
            }
            return null;
          };
          if (opts.local?.isOffline?.() || (opts.outbox && isNavigatorOffline())) {
            const hit = await tryLocal();
            if (hit) return hit;
            if (!deps.attachments) throw new ContractError(ERROR_CODES.failed, "not on this device");
          }
          if (!deps.attachments) throw new ContractError(ERROR_CODES.notGranted, "this screen reads no attachments");
          let note: VaultNote;
          try { note = await getNote(id, ctx); } catch (e) {
            if (e instanceof ContractError) throw e;
            if ((opts.local || opts.outbox) && isOfflineFailure(e)) {
              const hit = await tryLocal();
              if (hit) return hit;
              throw new ContractError(ERROR_CODES.failed, "not on this device");
            }
            throw notAttached();
          }
          if (!readable(granted, note)) throw notAttached();
          let raw: unknown[];
          try { raw = await lists(note.id, () => ctx.charge(1)); } catch (e) {
            if (e instanceof ContractError) throw e;
            if ((opts.local || opts.outbox) && isOfflineFailure(e)) {
              const hit = await tryLocal();
              if (hit) return hit;
              throw new ContractError(ERROR_CODES.failed, "not on this device");
            }
            throw new ContractError(ERROR_CODES.failed);
          }
          return withPending(note.id, normalizeAttachments(raw, { id: note.id, metadata: note.metadata }));
        },
      },
      attach: {
        cap: "vault.update",
        validate: (p: unknown): { ok: true; value: UnifiedAttachParams } | { ok: false } => {
          if (!plain(p) || typeof p.noteId !== "string" || !safeRef(p.noteId)) return { ok: false };
          // Picked file handle
          if ("file" in p) {
            if (!hasOnly(p, ["noteId", "file", "id"]) || typeof p.file !== "string" || !/^f\d{1,9}$/.test(p.file)) return { ok: false };
            if (p.id !== undefined && (typeof p.id !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(p.id))) return { ok: false };
            return { ok: true, value: { kind: "file", noteId: p.noteId, file: p.file, id: typeof p.id === "string" ? p.id : null } };
          }
          // Kept device recording
          if ("recording" in p) {
            if (!hasOnly(p, ["noteId", "recording", "transcribe", "diarize", "id"]) || typeof p.recording !== "string" || !/^r[a-z0-9]{6,24}$/.test(p.recording)) return { ok: false };
            if (p.transcribe !== undefined && typeof p.transcribe !== "boolean") return { ok: false };
            if (p.diarize !== undefined && !isDiarizeOption(p.diarize)) return { ok: false };
            if (p.id !== undefined && (typeof p.id !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(p.id))) return { ok: false };
            return { ok: true, value: { kind: "recording", noteId: p.noteId, recording: p.recording, transcribe: p.transcribe === true, ...(isDiarizeOption(p.diarize) ? { diarize: p.diarize } : {}), id: typeof p.id === "string" ? p.id : null } };
          }
          // Existing attachment on another readable record
          if ("from" in p) {
            if (!hasOnly(p, ["noteId", "from", "path"]) || typeof p.from !== "string" || !safeRef(p.from) || typeof p.path !== "string") return { ok: false };
            return { ok: true, value: { kind: "from", noteId: p.noteId, from: p.from, path: p.path } };
          }
          // Raw bytes / Blob / legacy 4-arg
          if (!hasOnly(p, ["noteId", "bytes", "type", "name", "transcribe", "diarize", "seconds"])) return { ok: false };
          const type = mediaType(p.type);
          if (!type || !(p.bytes instanceof ArrayBuffer) || !p.bytes.byteLength || p.bytes.byteLength > FILE_MAX) return { ok: false };
          if (p.transcribe !== undefined && typeof p.transcribe !== "boolean") return { ok: false };
          if (p.diarize !== undefined && !isDiarizeOption(p.diarize)) return { ok: false };
          if (p.name !== undefined && (typeof p.name !== "string" || !p.name.trim() || p.name.length > 200 || hasHidden(p.name))) return { ok: false };
          if (p.seconds !== undefined && (typeof p.seconds !== "number" || !Number.isFinite(p.seconds) || p.seconds < 0 || p.seconds > 604800)) return { ok: false };
          return {
            ok: true,
            value: {
              kind: "bytes",
              noteId: p.noteId,
              bytes: p.bytes,
              type,
              ...(typeof p.name === "string" ? { name: p.name } : {}),
              transcribe: p.transcribe === true,
              ...(isDiarizeOption(p.diarize) ? { diarize: p.diarize } : {}),
              ...(typeof p.seconds === "number" ? { seconds: p.seconds } : {}),
            },
          };
        },
        async run(v: UnifiedAttachParams, scopes, ctx) {
          if (v.kind === "bytes") return attachBytesImpl(v, scopes, ctx);
          if (v.kind === "file") return (await attachFileImpl(v, scopes, ctx, true)).attachment;
          if (v.kind === "recording") return (await attachRecordingImpl(v, scopes, ctx, true)).attachment;
          return attachFromImpl(v, scopes, ctx);
        },
      },
      // Legacy alias: a file the person picked on this screen (its handle), carried onto a note it may change;
      // returns Manifest for backwards compatibility while sharing attachFileImpl with `vault.attach`.
      upload: {
        cap: "vault.update",
        validate: (p: unknown) => (plain(p) && hasOnly(p, ["noteId", "file", "id"]) && typeof p.noteId === "string" && safeRef(p.noteId)
          && typeof p.file === "string" && /^f\d{1,9}$/.test(p.file) && (p.id === undefined || (typeof p.id === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(p.id)))
          ? { ok: true, value: { noteId: p.noteId, file: p.file, id: typeof p.id === "string" ? p.id : null } } : { ok: false }),
        async run(v: UploadParams, scopes, ctx) {
          return (await attachFileImpl(v, scopes, ctx)).manifest;
        },
      },
      // Legacy alias: one of its long recordings (voice.recordings) onto a note it may change;
      // returns `{ parts, done? }` for backwards compatibility while sharing attachRecordingImpl with `vault.attach`.
      attachRecording: {
        cap: "vault.update",
        validate: (p: unknown) => (plain(p) && hasOnly(p, ["noteId", "recording", "transcribe", "diarize", "id"]) && typeof p.noteId === "string" && safeRef(p.noteId)
          && typeof p.recording === "string" && /^r[a-z0-9]{6,24}$/.test(p.recording) && (p.transcribe !== undefined && typeof p.transcribe !== "boolean" ? false : true)
          && (p.diarize === undefined || isDiarizeOption(p.diarize))
          && (p.id === undefined || (typeof p.id === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(p.id)))
          ? { ok: true, value: { noteId: p.noteId, recording: p.recording, transcribe: p.transcribe === true, ...(isDiarizeOption(p.diarize) ? { diarize: p.diarize } : {}), id: typeof p.id === "string" ? p.id : null } } : { ok: false }),
        async run(v: RecordingParams, scopes, ctx) {
          return (await attachRecordingImpl(v, scopes, ctx)).result;
        },
      },
      // Legacy alias: a picture already attached to `from`, attached to `noteId` too; shares attachFromImpl with `vault.attach`.
      attachFrom: {
        cap: "vault.update",
        validate: (p: unknown) => (plain(p) && hasOnly(p, ["noteId", "from", "path"]) && typeof p.noteId === "string" && safeRef(p.noteId)
          && typeof p.from === "string" && safeRef(p.from) && typeof p.path === "string" ? { ok: true, value: { noteId: p.noteId, from: p.from, path: p.path } } : { ok: false }),
        async run(v: AttachFromParams, scopes, ctx) {
          return attachFromImpl(v, scopes, ctx);
        },
      },
      detach: {
        cap: "vault.update",
        validate: (p: unknown) => (plain(p) && hasOnly(p, ["id", "path"]) && typeof p.id === "string" && safeRef(p.id) && typeof p.path === "string"
          ? { ok: true, value: { id: p.id, path: p.path } } : { ok: false }),
        async run({ id, path }: DetachParams, scopes, ctx) {
          const want = storagePath(path);
          if (!want) throw notAttached();
          if (!deps.detach || !deps.attachments) throw new ContractError(ERROR_CODES.notGranted, "this vault detaches no files from applets here");
          ctx.charge(1);
          let note: VaultNote;
          try { note = await deps.getNote(id); } catch (e) { if (e instanceof ContractError) throw e; throw new ContractError(ERROR_CODES.outOfScope, "it may detach files only from notes it may change"); }
          if (!writable(scopes["vault.update"] ?? [], note.path) || unwritable(note)) throw new ContractError(ERROR_CODES.outOfScope, "it may detach files only from notes it may change");
          let raw: unknown[];
          try { raw = await lists(note.id, () => ctx.charge(1), true); } catch (e) { if (e instanceof ContractError) throw e; throw new ContractError(ERROR_CODES.failed); }
          // the file in pieces it is: the upload now on the record, or an earlier file's finished one (`uploaded`)
          const current = asManifest(note.metadata?.upload);
          const manifest = [current, ...asManifests(note.metadata?.uploaded)].find((m) => m && m.parts.some((p) => p.path === want)) ?? null;
          if (manifest) {
            if (ctx.closed()) throw new ContractError(ERROR_CODES.failed);
            const partIds: string[] = [];
            // only the pieces still on the record: a detach that stopped part way goes on from there
            for (const part of manifest.parts) {
              const hit = raw.find((a): a is Record<string, unknown> => plain(a) && a.path === part.path);
              const attId = hit ? (typeof hit.id === "string" && hit.id ? hit.id : part.id) : null;
              if (attId) partIds.push(attId);
            }
            let off = 0;
            try {
              for (const attId of partIds) { await deps.detach(note.id, attId); off++; }
            } catch (e) {
              // what came off is gone from what is kept here too; detaching again takes the rest
              for (const part of manifest.parts) opts.mediaCache?.evictPath(vaultKey, part.path);
              forget(id, note.id, note.path);
              lists.forget(note.id);
              if (e instanceof ContractError) throw e;
              throw new ContractError(ERROR_CODES.failed, `the vault detached ${off} of its ${partIds.length} pieces, then didn't: ${e instanceof Error ? e.message.slice(0, 200) : "it failed"} (detach it again for the rest)`);
            }
            for (const part of manifest.parts) opts.mediaCache?.evictPath(vaultKey, part.path);
            // its upload record goes too, or a later upload of the same file would find every piece "already there"
            // (upload.ts) and attach none. Judged on the note as read after the detach (which may have moved it).
            if (deps.save) {
              try {
                const now = await deps.getNote(note.id);
                // still one it may change (it may have moved meanwhile)
                const ours = (m: Manifest | null) => !!m && m.name === manifest.name && m.size === manifest.size && m.parts[0]?.path === manifest.parts[0]?.path;
                const left = asManifests(now.metadata?.uploaded).filter((m) => !ours(m));
                const meta = ours(asManifest(now.metadata?.upload)) ? { upload: null } : left.length < asManifests(now.metadata?.uploaded).length ? { uploaded: left.length ? left : null } : null;
                if (meta && now.updatedAt && writable(scopes["vault.update"] ?? [], now.path) && !unwritable(now)) await deps.save(note.id, undefined, now.updatedAt, { metadata: meta });
              } catch (e) {
                forget(id, note.id, note.path);
                lists.forget(note.id);
                throw new ContractError(ERROR_CODES.failed, `the file is detached, but its upload record stayed on the note: ${e instanceof Error ? e.message.slice(0, 200) : "it failed"}`);
              }
            }
          } else {
            const att = raw.find((a): a is Record<string, unknown> => plain(a) && a.path === want);
            const attId = att && typeof att.id === "string" && att.id ? att.id : null;
            if (!att || !attId) throw notAttached();
            if (ctx.closed()) throw new ContractError(ERROR_CODES.failed);
            await deps.detach(note.id, attId).catch((e: unknown) => { throw new ContractError(ERROR_CODES.failed, `the vault didn't detach it: ${e instanceof Error ? e.message.slice(0, 200) : "it failed"}`); });
            opts.mediaCache?.evictPath(vaultKey, want);
          }
          forget(id, note.id, note.path);
          lists.forget(note.id);
          return null;
        },
      },
      text: {
        cap: "vault.read",
        validate: (p: unknown) => {
          if (!plain(p) || !hasOnly(p, ["id", "path", "offset", "length"])) return { ok: false };
          if (typeof p.id !== "string" || !safeRef(p.id) || typeof p.path !== "string") return { ok: false };
          const offset = p.offset === undefined ? 0 : p.offset;
          const length = p.length === undefined ? DEFAULT_TEXT_WINDOW : p.length;
          if (typeof offset !== "number" || !Number.isInteger(offset) || offset < 0 || offset > 50_000_000) return { ok: false };
          if (typeof length !== "number" || !Number.isInteger(length) || length < 1 || length > MAX_TEXT_WINDOW) return { ok: false };
          return { ok: true, value: { id: p.id, path: p.path, offset, length } };
        },
        async run({ id, path, offset, length }: TextParams, scopes, ctx) {
          ctx.charge(1);
          const want = storagePath(path);
          if (!want) throw notAttached();
          const granted = scopes["vault.read"] ?? [];
          let note: VaultNote | null = null;
          let list: unknown[] | null = null;
          let offline = false;
          if (opts.local?.isOffline?.()) {
            note = await opts.local.getNote(id, granted);
            if (note && readable(granted, note)) {
              const loc = opts.local.attachments ? await opts.local.attachments(note.id, granted) : (Array.isArray(note.attachments) ? note.attachments : "not_kept");
              if (loc !== "not_kept") { list = loc; offline = true; }
            }
          }
          if (!note || !list) {
            if (!deps.attachments) throw new ContractError(ERROR_CODES.notGranted, "this screen reads no attachments");
            try { note = await getNote(id, ctx); } catch (e) {
              if (e instanceof ContractError) throw e;
              if (opts.local && isOfflineFailure(e)) {
                const localNote = await opts.local.getNote(id, granted);
                if (localNote && readable(granted, localNote)) {
                  const loc = opts.local.attachments ? await opts.local.attachments(localNote.id, granted) : (Array.isArray(localNote.attachments) ? localNote.attachments : "not_kept");
                  if (loc !== "not_kept") { note = localNote; list = loc; offline = true; }
                }
                if (!note || !list) throw new ContractError(ERROR_CODES.failed, "not on this device");
              } else {
                throw notAttached();
              }
            }
            if (!readable(granted, note)) throw notAttached();
            if (!list) {
              try { list = await lists(note.id, () => ctx.charge(1)); } catch (e) {
                if (e instanceof ContractError) throw e;
                if (opts.local && isOfflineFailure(e)) {
                  const loc = opts.local.attachments ? await opts.local.attachments(note.id, granted) : "not_kept";
                  if (loc !== "not_kept") { list = loc; offline = true; }
                  else throw new ContractError(ERROR_CODES.failed, "not on this device");
                } else {
                  throw new ContractError(ERROR_CODES.failed);
                }
              }
            }
          }
          const rawEntry = list.find((a): a is Record<string, unknown> => plain(a) && a.path === want);
          if (!rawEntry) throw notAttached();
          const mime = mediaType(rawEntry.mimeType ?? rawEntry.mime_type ?? rawEntry.type) ?? "";
          const kind = fileKind({ mimeType: mime, path: want });
          if (kind === "audio") {
            const meta = plain(rawEntry.metadata) ? rawEntry.metadata : null;
            // the hub writes a sound's words into its record's own body (its transcription worker, at the
            // "_Transcript pending_" place) and marks the attachment `transcribe_status`: done, pending, transcribing or failed
            const status = parseTranscribeStatus(meta?.transcribe_status);
            const progress = parseTranscribeProgress(meta?.transcribe_progress);
            // the words as they are now, not a body read before they landed (the note kept 10 s)
            if (status === "done") {
              if (offline) return sliceTextWindow(note.content ?? "", offset, length);
              ctx.charge(1);
              const now = await deps.getNote(note.id).catch(() => note!);
              return sliceTextWindow((readable(granted, now) ? now : note).content ?? "", offset, length);
            }
            // a list kept on the device doesn't carry how its transcription went
            if (status === null && offline) throw new ContractError(ERROR_CODES.failed, "not on this device");
            if (status === "pending" || status === "transcribing") {
              throw new ContractError(
                ERROR_CODES.failed,
                progress ? `its transcript isn't ready yet (Transcribing ${progress.done} of ${progress.of}…)` : "its transcript isn't ready yet",
              );
            }
            if (status === "failed") throw new ContractError(ERROR_CODES.failed, "its transcription failed");
            throw new ContractError(ERROR_CODES.failed, "this sound has no transcript (attach it with transcribe: true)");
          }
          if (kind !== "text") throw new ContractError(ERROR_CODES.outOfScope, "vault.text reads only text files and audio transcripts");
          checkListedAttachment(want, list, { sounds: false, text: true });
          const tryLocalBytes = async (): Promise<ArrayBuffer | null> => {
            if (!opts.local) return null;
            const res = await opts.local.file(note!.id, want, granted);
            if (res === "not_kept") return null;
            if (res.bytes.byteLength > FILE_MAX) throw new ContractError(ERROR_CODES.tooLarge);
            if (!isSafeTextBytes(res.bytes)) throw new ContractError(ERROR_CODES.outOfScope);
            return res.bytes;
          };
          let bytes: ArrayBuffer | null = offline ? await tryLocalBytes() : null;
          if (!bytes) {
            if (!deps.file) throw new ContractError(ERROR_CODES.notGranted, "this screen hands over no files");
            let unreached = false;
            try {
              const res = opts.mediaCache
                ? await opts.mediaCache.resolve(vaultKey, want, { isImage: false, kind: "text" }, () => attachedMedia(want, list!, (p) => deps.file!(p).catch((e: unknown) => { if (isOfflineFailure(e)) unreached = true; throw e; }), (e) => (e instanceof ContractError ? e : new ContractError(ERROR_CODES.failed))))
                : await attachedMedia(want, list, (p) => deps.file!(p).catch((e: unknown) => { if (isOfflineFailure(e)) unreached = true; throw e; }), (e) => (e instanceof ContractError ? e : new ContractError(ERROR_CODES.failed)));
              bytes = res.bytes;
            } catch (e) {
              if (opts.local && (unreached || isOfflineFailure(e) || sharedFetchFailed(e))) {
                const hit = await tryLocalBytes();
                if (hit) bytes = hit;
                else if (unreached || isOfflineFailure(e)) throw new ContractError(ERROR_CODES.failed, "not on this device");
                else throw e;
              } else if (e instanceof ContractError) throw e;
              else throw new ContractError(ERROR_CODES.failed);
            }
          }
          const decoded = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
          return sliceTextWindow(decoded, offset, length);
        },
      },
      file: {
        cap: "vault.read",
        validate: (p: unknown) => {
          if (!plain(p) || !hasOnly(p, ["id", "path", "width"]) || typeof p.id !== "string" || !safeRef(p.id) || typeof p.path !== "string") return { ok: false };
          // a width worked out from the screen (CSS width × pixel ratio) may be a fraction: taken to the nearest
          if (p.width !== undefined && (typeof p.width !== "number" || !Number.isFinite(p.width) || Math.round(p.width) < MIN_THUMB_WIDTH || Math.round(p.width) > MAX_THUMB_WIDTH)) return { ok: false };
          return { ok: true, value: { id: p.id, path: p.path, ...(typeof p.width === "number" ? { width: Math.round(p.width) } : {}) } };
        },
        // no more reach than a read: a picture, text file, or short sound the hub lists as attached to a note in its
        // folders, judged on the note as the hub gives it back (whatever it was asked for by), under the sign-in its
        // reads use; when offline, served from kept file bytes after enforcing the exact same scope and attachment checks.
        async run({ id, path, width }: FileParams, scopes, ctx) {
          // each call costs one, as vaults.file does
          ctx.charge(1);
          const want = storagePath(path);
          if (!want) throw notAttached();
          const granted = scopes["vault.read"] ?? [];
          const maybeResize = async (hit: { bytes: ArrayBuffer; type: string }) =>
            width && fileKind({ mimeType: hit.type, path: want, bytes: hit.bytes }) === "image" ? resizeImage(hit.bytes, hit.type, width) : hit;
          const tryLocal = async () => {
            if (!opts.local) return null;
            const res = await opts.local.file(id, want, granted);
            if (res === "not_kept") return null;
            return maybeResize(res);
          };
          if (opts.local?.isOffline?.()) {
            const localHit = await tryLocal();
            if (localHit) return localHit;
            if (!deps.attachments || !deps.file) throw new ContractError(ERROR_CODES.failed, "not on this device");
          }
          if (!deps.attachments || !deps.file) throw new ContractError(ERROR_CODES.notGranted, "this screen hands over no files");
          let note: VaultNote;
          try { note = await getNote(id, ctx); } catch (e) {
            if (e instanceof ContractError) throw e;
            if (opts.local && isOfflineFailure(e)) {
              const localHit = await tryLocal();
              if (localHit) return localHit;
              throw new ContractError(ERROR_CODES.failed, "not on this device");
            }
            throw notAttached();
          }
          if (!readable(granted, note)) throw notAttached();
          let list: unknown[];
          try { list = await lists(note.id, () => ctx.charge(1)); } catch (e) {
            if (e instanceof ContractError) throw e;
            if (opts.local && isOfflineFailure(e)) {
              const localHit = await tryLocal();
              if (localHit) return localHit;
              throw new ContractError(ERROR_CODES.failed, "not on this device");
            }
            throw new ContractError(ERROR_CODES.failed);
          }
          // Check attachment list + listed size + allowed kind BEFORE hitting cache or downloading
          const { rule } = checkListedAttachment(want, list, { sounds: true, text: true });
          // the download itself reaching no one (attachedMedia says it as `failed`): marked here, before it is worded
          let unreached = false;
          const fetchVerified = () => attachedMedia(
            want,
            list,
            (p) => deps.file!(p).catch((e: unknown) => { if (isOfflineFailure(e)) unreached = true; throw e; }),
            (e) => (e instanceof ContractError ? e : new ContractError(ERROR_CODES.failed)),
          );
          try {
            if (opts.mediaCache) {
              return await opts.mediaCache.resolve(vaultKey, want, { width, isImage: rule.kind === "image", kind: rule.kind }, fetchVerified);
            }
            const res = await fetchVerified();
            return width && rule.kind === "image" ? await resizeImage(res.bytes, res.type, width) : res;
          } catch (e) {
            if (opts.local && (unreached || isOfflineFailure(e) || sharedFetchFailed(e))) {
              const localHit = await tryLocal();
              if (localHit) return localHit;
              // a hub that answered (a 404, a 500) is said as it was, never as the network
              if (unreached || isOfflineFailure(e)) throw new ContractError(ERROR_CODES.failed, "not on this device");
            }
            if (e instanceof ContractError) throw e;
            throw new ContractError(ERROR_CODES.failed);
          }
        },
      },
      view: {
        cap: "vault.read",
        validate: (p: unknown) => {
          if (!plain(p) || !hasOnly(p, ["id", "path", "among"]) || typeof p.id !== "string" || !safeRef(p.id) || typeof p.path !== "string") return { ok: false };
          let among: { recordId?: string; path: string }[] | undefined;
          if (p.among !== undefined) {
            if (!Array.isArray(p.among) || p.among.length > 100) return { ok: false };
            among = [];
            for (const entry of p.among) {
              if (typeof entry === "string") {
                if (!entry || entry.length > 500) return { ok: false };
                among.push({ path: entry });
              } else if (plain(entry) && hasOnly(entry, ["recordId", "path"]) && typeof entry.path === "string" && entry.path.length > 0 && entry.path.length <= 500
                && (entry.recordId === undefined || (typeof entry.recordId === "string" && safeRef(entry.recordId)))) {
                among.push({ ...(entry.recordId ? { recordId: entry.recordId } : {}), path: entry.path });
              } else {
                return { ok: false };
              }
            }
          }
          return { ok: true, value: { id: p.id, path: p.path, among } };
        },
        async run({ id, path, among }: { id: string; path: string; among?: { recordId?: string; path: string }[] }, scopes, ctx) {
          ctx.charge(1);
          if (!opts.view) throw new ContractError(ERROR_CODES.notGranted, "this screen has no media viewer");
          const want = storagePath(path);
          if (!want) throw notAttached();
          const granted = scopes["vault.read"] ?? [];

          type RecordEntry = { note: VaultNote; raw: unknown[]; atts: Attachment[] };
          const loaded = new Map<string, RecordEntry | null>();
          const loadRecord = async (recRef: string): Promise<RecordEntry | null> => {
            if (loaded.has(recRef)) return loaded.get(recRef) ?? null;
            if (loaded.size >= 20) return null;
            let note: VaultNote | null = null;
            let raw: unknown[] | null = null;
            if (opts.local?.isOffline?.()) {
              note = await opts.local.getNote(recRef, granted);
              if (note && readable(granted, note)) {
                const loc = opts.local.attachments ? await opts.local.attachments(note.id, granted) : (Array.isArray(note.attachments) ? note.attachments : "not_kept");
                if (loc !== "not_kept") raw = loc;
              }
            }
            if (!note || !raw) {
              if (!deps.attachments) { loaded.set(recRef, null); return null; }
              try { note = await getNote(recRef, ctx); } catch (e) {
                if (e instanceof ContractError) throw e;
                if (opts.local && isOfflineFailure(e)) {
                  const localNote = await opts.local.getNote(recRef, granted);
                  if (localNote && readable(granted, localNote)) {
                    const loc = opts.local.attachments ? await opts.local.attachments(localNote.id, granted) : (Array.isArray(localNote.attachments) ? localNote.attachments : "not_kept");
                    if (loc !== "not_kept") { note = localNote; raw = loc; }
                  }
                }
              }
              if (!note || !readable(granted, note)) { loaded.set(recRef, null); return null; }
              if (!raw) {
                try { raw = await lists(note.id, () => ctx.charge(1)); } catch (e) {
                  if (e instanceof ContractError) throw e;
                  if (opts.local?.attachments && isOfflineFailure(e)) {
                    const loc = await opts.local.attachments(note.id, granted);
                    if (loc !== "not_kept") raw = loc;
                  }
                }
              }
            }
            if (!note || !raw) { loaded.set(recRef, null); return null; }
            const atts = normalizeAttachments(raw, { id: note.id, metadata: note.metadata });
            const entry = { note, raw, atts };
            loaded.set(recRef, entry);
            loaded.set(note.id, entry);
            return entry;
          };

          const primary = await loadRecord(id);
          if (!primary) throw notAttached();
          const targetAtt = primary.atts.find((a) => a.path === want);
          if (!targetAtt) throw notAttached();

          const makeViewerItem = (recEntry: RecordEntry, att: Attachment): MediaViewerItem => {
            const fetchRaw = (segPath: string) => async (): Promise<{ type: string; bytes: ArrayBuffer }> => {
              const tryLocal = async () => {
                if (!opts.local) return null;
                const hit = await opts.local.file(recEntry.note.id, segPath, granted);
                if (hit === "not_kept") return null;
                if (hit.bytes.byteLength > MEDIA_MAX) throw new Error(TOO_LARGE);
                return hit;
              };
              // held whole in memory to draw, save or share it: MEDIA_MAX at most (a phone's webview runs out well before a large video)
              if (opts.local?.isOffline?.()) {
                const hit = await tryLocal();
                if (hit) return hit;
              }
              if (!deps.file) throw new ContractError(ERROR_CODES.notGranted, "this screen reads no files");
              const pull = async () => {
                if (segPath === att.path && typeof att.size === "number" && att.size > MEDIA_MAX) throw new Error(TOO_LARGE);
                const blob = await deps.file!(segPath);
                const bytes = await cappedBytes(blob);
                return { type: mediaType(blob.type) ?? att.type ?? "application/octet-stream", bytes };
              };
              try {
                if (opts.mediaCache && (att.kind === "image" || att.kind === "text" || att.kind === "audio")) {
                  return await opts.mediaCache.resolve(vaultKey, segPath, { isImage: false, kind: `viewer:${att.kind}` }, pull);
                }
                return await pull();
              } catch (e) {
                if (opts.local && isOfflineFailure(e)) {
                  const hit = await tryLocal();
                  if (hit) return hit;
                }
                throw e;
              }
            };
            const fetchBytes = fetchRaw(att.path);
            const segPaths = att.kind === "audio" ? audioSegmentPaths(att.path, recEntry.raw) : [];
            return {
              vault: vaultKey,
              recordId: recEntry.note.id,
              attachment: att,
              fetchBytes,
              ...(att.kind === "text" ? {
                fetchText: async (offset = 0, length = DEFAULT_TEXT_WINDOW) => {
                  const { bytes } = await fetchBytes();
                  if (!isSafeTextBytes(bytes)) throw new ContractError(ERROR_CODES.outOfScope, "not a safe text file");
                  return sliceTextWindow(new TextDecoder("utf-8", { fatal: false }).decode(bytes), offset, length);
                },
              } : {}),
              ...(segPaths.length ? { audioSegments: segPaths.map((sp) => ({ path: sp, fetchBytes: fetchRaw(sp) })) } : {}),
            };
          };

          const items: MediaViewerItem[] = [];
          const seen = new Set<string>();
          const pushItem = (recEntry: RecordEntry, att: Attachment) => {
            const key = `${recEntry.note.id}\u0000${att.path}`;
            if (seen.has(key)) return;
            seen.add(key);
            items.push(makeViewerItem(recEntry, att));
          };

          if (among && among.length) {
            for (const entry of among) {
              const sp = storagePath(entry.path);
              if (!sp) continue;
              const recEntry = !entry.recordId || entry.recordId === id || entry.recordId === primary.note.id
                ? primary
                : await loadRecord(entry.recordId).catch(() => null);
              if (!recEntry) continue;
              const hit = recEntry.atts.find((a) => a.path === sp);
              if (hit) pushItem(recEntry, hit);
            }
          }
          const targetKey = `${primary.note.id}\u0000${targetAtt.path}`;
          if (!seen.has(targetKey)) {
            items.unshift(makeViewerItem(primary, targetAtt));
          }
          const index = Math.max(0, items.findIndex((it) => it.recordId === primary.note.id && it.attachment.path === targetAtt.path));
          if (ctx.closed()) return null;
          opts.view({ vault: vaultKey, items, index });
          return null;
        },
      },
      fetch: {
        // each method its own grant, checked below: a read needs `vault.read`, a new record `vault.create`, a change
        // `vault.update`. (It was `vault.read` for all, so an applet granted only to add, Home's line into Inbox/, was
        // refused every write.)
        cap: null,
        validate: (p: unknown) => {
          const o = p as FetchParams | null;
          return o && typeof o === "object" && typeof o.method === "string" && typeof o.path === "string" ? { ok: true, value: o } : { ok: false };
        },
        async run(req: FetchParams, scopes, ctx) {
          const granted = scopes["vault.read"] ?? [];
          if (req.method !== "GET" && req.method !== "POST" && req.method !== "PATCH") return fail(405, "method_not_allowed");
          if (req.method === "GET" && !granted.length) return fail(403, "not_granted", CANT_READ);
          if (!req.path.startsWith("/") || req.path.startsWith("//") || /[\\\u0000-\u001f]/.test(req.path)) return fail(400, "bad_request" as ErrorCode);
          const cut = req.path.indexOf("?");
          const pathname = cut < 0 ? req.path : req.path.slice(0, cut);
          const query = new URLSearchParams(cut < 0 ? "" : req.path.slice(cut + 1));
          try {
            const only = (allowed: string[]) => [...query.keys()].every((k) => allowed.includes(k));
            if (req.method === "POST") return pathname === "/api/notes" && only([]) ? await create(req.body, scopes, ctx) : fail(405, "method_not_allowed");
            if (req.method === "PATCH") {
              if (pathname === "/api/notes" && only([])) return await updateBatch(req.body, scopes, ctx);
              const rest = pathname.startsWith("/api/notes/") ? pathname.slice("/api/notes/".length) : "";
              if (!rest || rest.includes("/") || !only([])) return fail(405, "method_not_allowed");
              let ref: string;
              try { ref = decodeURIComponent(rest); } catch { return fail(400, "bad_request" as ErrorCode); }
              return await update(ref, req.body, scopes, ctx);
            }
            if (pathname === "/api/vault") {
              if (!only(VAULT_PARAMS)) return fail(400, "bad_params");
              const tx = deps.transcription ? await deps.transcription().catch(() => null) : null;
              return json(200, "OK", { name: opts.name ?? "vault", scope: granted, ...(tx ? { transcription: tx } : {}) });
            }
            // a frame that draws itself again when told (the kit's onFresh) may be answered from the kept copies
            const d: Reads = req.method === "GET" && req.headers?.["x-parachute-redraws"] === "1" && deps.kept ? deps.kept : deps;
            if (pathname === "/api/notes") return await notes(query, granted, ctx, d);
            if (pathname === "/api/tags") return await tags(query, granted, ctx, d);
            if (pathname.startsWith("/api/notes/")) {
              const rest = pathname.slice("/api/notes/".length);
              if (!rest || rest.includes("/")) return notFound();
              let ref: string;
              try { ref = decodeURIComponent(rest); } catch { return fail(400, "bad_request" as ErrorCode); }
              if (!only(NOTE_PARAMS)) return fail(400, "bad_params");
              const links = query.get("include_links");
              if (links !== null && links !== "true" && links !== "false") return fail(400, "bad_params");
              const atts = query.get("include_attachments");
              if (atts !== null && atts !== "true" && atts !== "false") return fail(400, "bad_params");
              // its own record, made while offline and not sent yet: as it will be (read your own writes)
              const mineNow = opts.outbox?.created(ref);
              if (mineNow) return json(200, "OK", publicNote(mineNow, true, null, false, atts === "true" ? [] : undefined));
              const n = await lookup(ref, granted, true, ctx, d, links === "true" ? granted : null, atts === "true");
              return n ? json(200, "OK", n) : notFound();
            }
            return notFound();
          } catch (e) {
            if (e instanceof OfflineNotKeptError) return fail(502, "failed", "not on this device");
            if (e instanceof ContractError && e.code === ERROR_CODES.rateLimited) return fail(429, "rate_limited");
            return fail(502, "failed");
          }
        },
      },
    },
  };
}
