// The kit's side of an applet run as a website (docs/WRITE-AN-APPLET.md "As a website"): what the sealed frame's kit
// (src/applet/kits/frameKit.ts) gives an applet, here on a VaultClient the visitor linked (LinkParachute.tsx). It is
// installed as `globalThis.parachute`, as the frame's is, so the kit's own parts (useSaved, Page, Note, links,
// Attachments, Attachment, Gallery, Player, Attach, useAttachments) run unchanged.
// The vault speaks record words, as in the frame: body and fields, includeBody and includeFields.
import type { VaultClient } from "@openparachute/surface-client";
import { cssOf, DEFAULT_THEME, tokensOf } from "../../../src/theme/theme.ts";
import { FONTS_CSS } from "../../../src/theme/fonts.ts";
import {
  attachedMedia,
  bareName,
  checkListedAttachment,
  DEFAULT_TEXT_WINDOW,
  displayNameOfPath,
  embedMarkdown,
  extensionFor,
  fileKind,
  imageDimensions,
  isSafeTextBytes,
  linkOk,
  listedPicture,
  mediaType,
  normalizeAttachments,
  sliceTextWindow,
  storagePath,
  type Attachment,
  type PickedFile,
} from "../../../src/applet/files.ts";
import { diarizeHint, parseTranscribeProgress, parseTranscriptionCapability, toVaultTranscriptionInfo, type DiarizeOption } from "../../../src/vault/transcription.ts";
import { createMediaCache, MAX_THUMB_WIDTH, MIN_THUMB_WIDTH } from "../../../src/vault/mediaCache.ts";
import { ownLinksTo } from "../../../src/vault/links.ts";
import { cappedBytes, closeMediaViewer, MEDIA_MAX, openMediaViewer, TOO_LARGE, type MediaViewerItem, type MediaViewerSession } from "../../../src/shell/mediaViewerState.ts";
import { audioSegmentPaths, playableAudioMagicType, shellAudio, type AudioActiveState } from "../../../src/shell/audioPlayer.ts";

export type AppletInfo = { id: string; name: string };
type Rec = Record<string, unknown>;

// the frame's record words (frameKit.ts IN/OUT), both ways, and on a link's ends
const IN: Record<string, string> = { body: "content", fields: "metadata", includeBody: "includeContent", includeFields: "includeMetadata" };
const OUT: Record<string, string> = { content: "body", metadata: "fields" };
const EXTENSION: Record<string, string> = { "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/mpeg": "mp3", "audio/mp3": "mp3" };

const renamed = (o: unknown, map: Record<string, string>): Rec => {
  if (!o || typeof o !== "object") return o as Rec;
  const r: Rec = {};
  for (const [k, v] of Object.entries(o as Rec)) r[map[k] ?? k] = v;
  return r;
};
export const toRecord = (n: unknown): Rec => {
  const r = renamed(n, OUT);
  if (r && Array.isArray(r.links)) r.links = r.links.map((l: Rec) => (l && typeof l === "object" ? { ...renamed(l, OUT), sourceNote: l.sourceNote ? renamed(l.sourceNote, OUT) : l.sourceNote, targetNote: l.targetNote ? renamed(l.targetNote, OUT) : l.targetNote } : l));
  return r;
};

/** query-records' `type` on the note door, which has no such word: folded into the tag filter as core folds it (its
 *  tag-kind.ts foldTypeFilter), a type's tag taking in its subtypes. Several types: any of them; a type and a tag: both. */
export function foldType(q: Rec): Rec {
  if (q.type === undefined || q.type === null) return q;
  const { type, ...rest } = q;
  const types = (Array.isArray(type) ? type : [type]).map(String);
  if (rest.tag === undefined) return { ...rest, tag: types, ...(types.length > 1 ? { tagMatch: "any" } : {}) };
  const tags = (Array.isArray(rest.tag) ? rest.tag : [rest.tag]).map(String);
  if (types.length > 1 || tags.length > 1) throw new TypeError("type with tag finds records carrying both: pass one type and one tag. For either-or, make two queries.");
  return { ...rest, tag: [...tags, ...types], tagMatch: "all" };
}

let client: VaultClient | null = null;
let applet: AppletInfo = { id: "applet", name: "Applet" };
/** Whose vault the saved state is of: the hub and vault linked, so relinking elsewhere starts afresh. */
let linkedTo = "";
// the app's own full-screen viewer, drawn on the website's page the first time a file is opened (a website has no
// shell to draw it): the same one, so a website applet's Gallery and Note open what they do in the app
let viewerMounted = false;
function mountWebViewer() {
  if (viewerMounted || typeof document === "undefined") return;
  viewerMounted = true;
  void Promise.all([import("react"), import("react-dom/client"), import("../../../src/shell/MediaViewer.tsx")]).then(([react, dom, mv]) => {
    const host = document.createElement("div");
    host.className = "parachute-media-viewer";
    document.body.appendChild(host);
    dom.createRoot(host).render(react.createElement(mv.default));
  }, () => { viewerMounted = false; });
}
let viewerHandler: (session: MediaViewerSession) => void = (session) => drawViewer(session);
const webMediaCache = createMediaCache();
// one sound at a time on the page: the viewer's Play and every <Player> drive the same player
const webAudio = shellAudio;
const pickedHandles = new Map<string, File>();
let pickSeq = 0;

const need = () => {
  if (!client) throw Object.assign(new Error("No Parachute is linked yet."), { status: 401 });
  return client;
};
const vaultKeyNow = () => linkedTo || "home";
const filePathOf = (file: Attachment | string): string => {
  if (typeof file === "string") return file;
  if (file && typeof file === "object" && typeof file.path === "string") {
    return file.path.split("/").map(encodeURIComponent).join("/");
  }
  return "";
};
const rawListOf = (raw: unknown): unknown[] =>
  Array.isArray(raw) ? raw : raw && typeof raw === "object" && Array.isArray((raw as Rec).attachments) ? ((raw as Rec).attachments as unknown[]) : [];
const toArrayBuffer = (b: unknown): ArrayBuffer | null =>
  b instanceof ArrayBuffer ? b : b && ArrayBuffer.isView(b) ? b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer : null;

async function uploadAndAttachBytes(
  c: VaultClient,
  noteId: string,
  bytes: ArrayBuffer,
  mime: string,
  opts: { name?: string; transcribe?: boolean; diarize?: DiarizeOption; seconds?: number } = {},
): Promise<Attachment & { transcribe: boolean }> {
  const base = mediaType(mime) ?? "application/octet-stream";
  const ext = EXTENSION[base] ?? extensionFor(base, opts.name) ?? ((base.split("/")[1] ?? "").replace(/[^a-z0-9]/g, "").slice(0, 8) || "bin");
  const stem = opts.name ? bareName(opts.name).replace(/\.[A-Za-z0-9]{1,8}$/, "").slice(0, 120) : "";
  const filename = `${stem || (base.startsWith("audio/") ? "voice" : "file")}.${ext}`;
  const up = await c.uploadStorageFile(new File([bytes], filename, { type: base }));
  const dims = fileKind({ mimeType: base, bytes }) === "image" ? imageDimensions(bytes) : null;
  const extraMeta: Rec = {
    ...(opts.name ? { name: bareName(opts.name) } : {}),
    ...(dims ? { width: dims.width, height: dims.height } : {}),
    ...(typeof opts.seconds === "number" ? { seconds: opts.seconds } : {}),
  };
  const a = await c.addAttachment(noteId, {
    path: up.path,
    mimeType: base,
    ...(opts.transcribe ? { transcribe: true } : {}),
    ...diarizeHint(opts.diarize, base),
    ...(Object.keys(extraMeta).length ? { metadata: extraMeta } : {}),
  } as Parameters<VaultClient["addAttachment"]>[1]);
  const storedPath = a.path ?? up.path;
  const name = opts.name ? bareName(opts.name) : displayNameOfPath(storedPath);
  const type = mediaType(a.mimeType ?? base) ?? base;
  const kind = fileKind({ mimeType: type, name, path: storedPath, bytes });
  return {
    id: typeof a.id === "string" ? a.id : null,
    path: storedPath,
    name,
    type,
    kind,
    size: bytes.byteLength,
    embed: embedMarkdown(name, storedPath),
    recordId: noteId,
    ...(dims ? { width: dims.width, height: dims.height } : {}),
    ...(typeof opts.seconds === "number" ? { seconds: opts.seconds } : {}),
    transcribe: opts.transcribe === true,
  };
}

/** How `vault.view` opens its files: by default the app's viewer, drawn on the page; a host or a test may take it. */
const drawViewer = (session: MediaViewerSession) => { mountWebViewer(); openMediaViewer(session); };
export function setWebViewer(handler: ((session: MediaViewerSession) => void) | null) {
  viewerHandler = handler ?? drawViewer;
}

/** The vault the applet reads and writes, as `import { vault } from "parachute"` gives it. */
export const vault = {
  queryRecords: async (q: Rec = {}) => {
    const c = need();
    const rows = await c.queryNotes(foldType(renamed(q, IN)) as never);
    if (!Array.isArray(rows)) return rows;
    const mapped = rows.map(toRecord);
    if (q.includeAttachments) {
      await Promise.all(mapped.map(async (r) => {
        if (typeof r.id === "string" && !Array.isArray(r.attachments)) {
          const raw = rawListOf(await c.listAttachments(r.id));
          r.attachments = normalizeAttachments(raw, { id: r.id, fields: r.fields as Rec | undefined });
        }
      }));
    }
    return mapped;
  },
  getRecord: async (id: string, o?: { includeLinks?: boolean; includeAttachments?: boolean }) => {
    const c = need();
    try {
      const opts: Rec = {};
      if (o?.includeLinks) opts.includeLinks = true;
      if (o?.includeAttachments) opts.includeAttachments = true;
      const n = await c.getNote(id, opts);
      if (!n) return null;
      const rec = toRecord(n);
      if (o?.includeAttachments && !Array.isArray(rec.attachments)) {
        const raw = rawListOf(await c.listAttachments(String(rec.id)));
        rec.attachments = normalizeAttachments(raw, { id: String(rec.id), fields: rec.fields as Rec | undefined });
      }
      return rec;
    } catch (e) {
      if ((e as { status?: number })?.status === 404) return null;
      throw e;
    }
  },
  createRecord: async (r: Rec) => toRecord(await need().createNote(renamed(r, IN) as never)),
  createRecords: async (recs: Rec[]) => {
    const rows = await need().createNotes(recs.map((r) => renamed(r, IN)) as never);
    return Array.isArray(rows) ? rows.map(toRecord) : rows;
  },
  updateRecord: async (id: string, c: Rec) => toRecord(await need().updateNote(id, renamed(c, IN) as never)),
  // one by one: core has no batch PATCH, and here there is no shell to judge them all first (a conflict partway leaves
  // the earlier ones saved, as in the frame)
  updateRecords: async (changes: Rec[]) => {
    const c = need();
    const out: Rec[] = [];
    for (const ch of changes) {
      const { id, ...rest } = ch;
      out.push(toRecord(await c.updateNote(String(id), renamed(rest, IN) as never)));
    }
    return out;
  },
  listTags: async () => need().listTags(),
  // core's rollup over a folder, in the frame kit's shape: { value }, or [{ group, value }] with a groupBy (the visitor's
  // own vault, so nothing of it is left out)
  aggregate: async (q: Rec = {}) => {
    const c = need();
    if (typeof q.pathPrefix !== "string" || !q.pathPrefix.endsWith("/")) throw Object.assign(new Error("vault.aggregate needs a pathPrefix: a folder, ending in /"), { status: 400 });
    const p = new URLSearchParams({ path_prefix: q.pathPrefix, "aggregate[op]": typeof q.op === "string" ? q.op : "count" });
    if (typeof q.field === "string") p.set("aggregate[field]", q.field);
    if (typeof q.groupBy === "string") p.set("aggregate[group_by]", q.groupBy);
    const names = [q.type, q.tag].filter((x): x is string => typeof x === "string" && !!x);
    if (names.length) p.set("tag", names.join(","));
    if (names.length > 1) p.set("tag_match", "all");
    for (const [k, v] of Object.entries((q.fields && typeof q.fields === "object" ? q.fields : {}) as Rec)) {
      if (v && typeof v === "object" && !Array.isArray(v)) {
        for (const [op, ov] of Object.entries(v as Rec)) {
          if (Array.isArray(ov)) for (const item of ov) p.append(`meta[${k}][${op}][]`, String(item));
          else if (ov !== undefined) p.append(`meta[${k}][${op}]`, String(ov));
        }
      } else if (v !== undefined) p.append(`meta[${k}]`, String(v));
    }
    const raw = (await c.queryNotes(p)) as unknown;
    const rows = Array.isArray(raw) && raw.every((r) => r && typeof r === "object" && !("id" in r) && "value" in r) ? raw as { group: string | null; value: number | null }[] : null;
    if (!rows) throw new Error("this Parachute hub can't count records yet (vault.aggregate)");
    return typeof q.groupBy === "string" ? rows.map((r) => ({ group: r.group ?? null, value: r.value })) : { value: rows[0]?.value ?? 0 };
  },
  link: async (sourceId: string, targetId: string, relationship: string) => {
    const c = need();
    const src = await c.getNote(sourceId);
    if (!src) throw new Error("source record not found");
    // core skips a link to a record it can't find: said here rather than a link that isn't there
    const target = await c.getNote(targetId);
    if (!target) throw new Error("target record not found");
    return toRecord(await c.updateNote(src.id, { if_updated_at: src.updatedAt ?? "", links: { add: [{ target: target.id, relationship }] } }));
  },
  unlink: async (sourceId: string, targetId: string, relationship?: string) => {
    const c = need();
    const src = await c.getNote(sourceId, { includeLinks: !relationship });
    if (!src) throw new Error("source record not found");
    const target = relationship ? targetId : (await c.getNote(targetId))?.id;
    const rels = relationship ? [relationship] : target ? ownLinksTo(src as unknown as Rec, target, Array.isArray(src.links) ? "hydrated" : "v35") : [];
    if (!rels) throw Object.assign(new Error("this record has more kinds of link than can be read at once: name the relationship to take away"), { status: 400 });
    if (!target || !rels.length) return toRecord(src);
    return toRecord(await c.updateNote(src.id, { if_updated_at: src.updatedAt ?? "", links: { remove: rels.map((r) => ({ target, relationship: r })) } }));
  },
  // as the app answers it: whether it transcribes in the one vocabulary, with its notice; none when the hub doesn't say
  vaultInfo: async (includeStats = false) => {
    const { transcription: _raw, ...info } = (await need().vaultInfo(includeStats)) as unknown as Rec;
    const r = parseTranscriptionCapability({ transcription: _raw });
    return r.state === "unknown" ? info : { ...info, transcription: toVaultTranscriptionInfo(r) };
  },
  queryNotes: (q: Rec = {}) => need().queryNotes(q as never),
  getNote: (id: string, o?: { includeLinks?: boolean; includeAttachments?: boolean }) => need().getNote(id, o),
  createNote: (p: Rec) => need().createNote(p as never),
  updateNote: (id: string, p: Rec) => need().updateNote(id, p as never),

  /** Normalized attachments on a record (collapsing legacy `.part` upload manifests into one entry). */
  attachments: async (id: string): Promise<Attachment[]> => {
    const c = need();
    const [note, raw] = await Promise.all([
      c.getNote(id).catch(() => null),
      c.listAttachments(id),
    ]);
    return normalizeAttachments(rawListOf(raw), { id: note?.id ?? id, metadata: note?.metadata as Rec | undefined });
  },

  /** Unified attach: accepts Blob/File, `{ bytes, type, name? }`, PickedFile handle, existing Attachment, or legacy 4-arg. */
  attach: async (
    noteId: string,
    source: unknown,
    optsOrType?: string | { name?: string; type?: string; transcribe?: boolean; diarize?: DiarizeOption; seconds?: number; from?: string; onProgress?(p: { sent: number; size?: number; parts?: number }): void },
    legacyOpts?: { transcribe?: boolean; diarize?: DiarizeOption; name?: string; seconds?: number },
  ): Promise<Attachment> => {
    const c = need();
    // Legacy 4-arg: attach(noteId, bytes, type, opts?)
    const rawBuf = toArrayBuffer(source);
    if (rawBuf && typeof optsOrType === "string") {
      return uploadAndAttachBytes(c, noteId, rawBuf, optsOrType, legacyOpts ?? {});
    }
    const o = typeof optsOrType === "string"
      ? { ...(legacyOpts ?? {}), type: optsOrType }
      : (optsOrType && typeof optsOrType === "object" ? optsOrType : {});

    // Blob / File
    if ((typeof Blob !== "undefined" && source instanceof Blob) || (source && typeof source === "object" && typeof (source as Blob).arrayBuffer === "function")) {
      const b = source as Blob & { name?: string };
      const ab = await b.arrayBuffer();
      const res = await uploadAndAttachBytes(c, noteId, ab, o.type || b.type || "application/octet-stream", {
        name: o.name || (typeof b.name === "string" && b.name ? b.name : undefined),
        transcribe: o.transcribe,
        diarize: o.diarize,
        seconds: o.seconds,
      });
      o.onProgress?.({ sent: ab.byteLength, size: ab.byteLength });
      return res;
    }

    if (source && typeof source === "object") {
      const s = source as Rec;
      // PickedFile handle from app.pick({ bytes: false })
      if (typeof s.file === "string") {
        const picked = pickedHandles.get(s.file);
        if (!picked) throw new Error("picked file handle expired: pick the file again");
        const ab = await picked.arrayBuffer();
        const res = await uploadAndAttachBytes(c, noteId, ab, o.type || picked.type || "application/octet-stream", {
          name: o.name || picked.name,
          transcribe: o.transcribe,
          diarize: o.diarize,
          seconds: o.seconds,
        });
        o.onProgress?.({ sent: ab.byteLength, size: ab.byteLength });
        return res;
      }
      // { bytes, type, name? }
      const objBuf = toArrayBuffer(s.bytes);
      if (objBuf) {
        const res = await uploadAndAttachBytes(c, noteId, objBuf, (typeof s.type === "string" && s.type) || o.type || "application/octet-stream", {
          name: o.name || (typeof s.name === "string" && s.name ? s.name : undefined),
          transcribe: o.transcribe,
          diarize: o.diarize,
          seconds: o.seconds,
        });
        o.onProgress?.({ sent: objBuf.byteLength, size: objBuf.byteLength });
        return res;
      }
      // Existing Attachment (re-attach picture with no new bytes)
      if (typeof s.path === "string") {
        const fromId = o.from || (typeof s.from === "string" ? s.from : undefined) || (typeof s.recordId === "string" ? s.recordId : undefined);
        if (!fromId) throw new TypeError("attaching an existing Attachment requires recordId or { from }");
        const want = storagePath(filePathOf(s as unknown as Attachment));
        if (!want) throw new Error("not attached to this record");
        const raw = rawListOf(await c.listAttachments(fromId));
        const att = raw.find((a): a is Rec => !!a && typeof a === "object" && (a as Rec).path === want);
        const picType = att ? listedPicture(att, want) : null;
        if (!att || !picType) throw new Error("only a picture attached to that record can be re-attached");
        const added = await c.addAttachment(noteId, { path: want, mimeType: picType });
        const name = displayNameOfPath(want);
        return {
          id: typeof added.id === "string" ? added.id : null,
          path: added.path ?? want,
          name,
          type: added.mimeType ?? picType,
          kind: "image",
          size: typeof att.size === "number" ? att.size : null,
          embed: embedMarkdown(name, want),
          recordId: noteId,
        };
      }
    }
    throw new TypeError("attach takes bytes (ArrayBuffer), a Blob, a picked file, or an attachment");
  },

  /** Detach an attachment (by Attachment or storage path) from a record. */
  detach: async (id: string, file: Attachment | string): Promise<null> => {
    const c = need();
    const want = storagePath(filePathOf(file));
    if (!want) throw new Error("not attached to this record");
    const raw = rawListOf(await c.listAttachments(id));
    const hit = raw.find((a): a is Rec => !!a && typeof a === "object" && (a as Rec).path === want);
    const attId = hit && typeof hit.id === "string" && hit.id ? hit.id : null;
    if (!hit || !attId) throw new Error("not attached to this record");
    await c.deleteAttachment(id, attId);
    webMediaCache.evictPath(vaultKeyNow(), want);
    return null;
  },

  /** Character-windowed reading of a text attachment or audio transcript. */
  text: async (id: string, file: Attachment | string, opts?: { offset?: number; length?: number }) => {
    const c = need();
    const want = storagePath(filePathOf(file));
    if (!want) throw new Error("not attached to this record");
    const offset = opts?.offset ?? 0;
    const length = opts?.length ?? DEFAULT_TEXT_WINDOW;
    const raw = rawListOf(await c.listAttachments(id));
    const entry = raw.find((a): a is Rec => !!a && typeof a === "object" && (a as Rec).path === want);
    if (!entry) throw new Error("not attached to this record");
    const mime = mediaType(entry.mimeType ?? entry.mime_type) ?? "";
    const kind = fileKind({ mimeType: mime, path: want });
    if (kind === "audio") {
      const meta = entry.metadata && typeof entry.metadata === "object" ? (entry.metadata as Rec) : null;
      const status = typeof meta?.transcribe_status === "string" ? meta.transcribe_status : null;
      const prog = parseTranscribeProgress(meta?.transcribe_progress);
      const progText = prog ? ` (Transcribing ${prog.done} of ${prog.of}…)` : "";
      if (status === "done") {
        const note = await c.getNote(id);
        return sliceTextWindow(note?.content ?? "", offset, length);
      }
      if (status === "pending" || status === "transcribing") throw new Error(`its transcript isn't ready yet${progText}`);
      if (status === "failed") throw new Error("its transcription failed");
      throw new Error("this sound has no transcript (attach it with transcribe: true)");
    }
    if (kind !== "text") throw new Error("vault.text reads only text files and audio transcripts");
    const got = await webMediaCache.resolve(
      vaultKeyNow(),
      want,
      { isImage: false, kind: "text" },
      () => attachedMedia(want, raw, (p) => c.fetchAttachmentBlob(`/api/storage/${p.split("/").map(encodeURIComponent).join("/")}`), (e) => e as never),
    );
    if (!isSafeTextBytes(got.bytes)) throw new Error("not a safe text file");
    return sliceTextWindow(new TextDecoder("utf-8", { fatal: false }).decode(got.bytes), offset, length);
  },

  // a picture, text file, or short sound attached to the record, with optional `{ width }` thumbnail resizing + caching
  file: async (id: string, file: Attachment | string, opts?: { width?: number }) => {
    const want = storagePath(filePathOf(file));
    if (!want) throw new Error("only a picture or a sound attached to the record");
    const c = need();
    const list = rawListOf(await c.listAttachments(id));
    const { rule } = checkListedAttachment(want, list, { sounds: true, text: true });
    const width = typeof opts?.width === "number" && Number.isFinite(opts.width)
      ? Math.max(MIN_THUMB_WIDTH, Math.min(MAX_THUMB_WIDTH, Math.round(opts.width)))
      : undefined;
    const got = await webMediaCache.resolve(
      vaultKeyNow(),
      want,
      { width, isImage: rule.kind === "image", kind: rule.kind },
      () => attachedMedia(want, list, (p) => c.fetchAttachmentBlob(`/api/storage/${p.split("/").map(encodeURIComponent).join("/")}`), (e) => e as never),
    );
    return new Blob([got.bytes], { type: got.type });
  },

  /** Open the shared Media Viewer for a verified attachment on this record (with optional `among` swipe list). */
  view: async (id: string, file: Attachment | string, opts?: { among?: readonly (Attachment | string)[] }): Promise<null> => {
    const c = need();
    const want = storagePath(filePathOf(file));
    if (!want) throw new Error("not attached to this record");
    const vk = vaultKeyNow();
    const loaded = new Map<string, { raw: unknown[]; atts: Attachment[] }>();
    const load = async (recId: string) => {
      const hit = loaded.get(recId);
      if (hit) return hit;
      const [note, raw] = await Promise.all([c.getNote(recId).catch(() => null), c.listAttachments(recId)]);
      const list = rawListOf(raw);
      const entry = { raw: list, atts: normalizeAttachments(list, { id: note?.id ?? recId, metadata: note?.metadata as Rec | undefined }) };
      loaded.set(recId, entry);
      return entry;
    };
    const primary = await load(id);
    const target = primary.atts.find((a) => a.path === want);
    if (!target) throw new Error("not attached to this record");

    const makeItem = (recId: string, entry: { raw: unknown[]; atts: Attachment[] }, att: Attachment): MediaViewerItem => {
      const pull = (segPath: string) => async () => {
        const fetchRaw = async () => {
          if (segPath === att.path && typeof att.size === "number" && att.size > MEDIA_MAX) throw new Error(TOO_LARGE);
          const blob = await c.fetchAttachmentBlob(`/api/storage/${segPath.split("/").map(encodeURIComponent).join("/")}`);
          return { type: mediaType(blob.type) ?? att.type ?? "application/octet-stream", bytes: await cappedBytes(blob) };
        };
        if (att.kind === "image" || att.kind === "text" || att.kind === "audio") {
          return webMediaCache.resolve(vk, segPath, { isImage: false, kind: `viewer:${att.kind}` }, fetchRaw);
        }
        return fetchRaw();
      };
      const fetchBytes = pull(att.path);
      const segs = att.kind === "audio" ? audioSegmentPaths(att.path, entry.raw) : [];
      return {
        vault: vk,
        recordId: recId,
        attachment: att,
        fetchBytes,
        ...(att.kind === "text" ? {
          fetchText: async (offset = 0, length = DEFAULT_TEXT_WINDOW) => {
            const { bytes } = await fetchBytes();
            if (!isSafeTextBytes(bytes)) throw new Error("not a safe text file");
            return sliceTextWindow(new TextDecoder("utf-8", { fatal: false }).decode(bytes), offset, length);
          },
        } : {}),
        ...(segs.length ? { audioSegments: segs.map((sp) => ({ path: sp, fetchBytes: pull(sp) })) } : {}),
      };
    };

    const items: MediaViewerItem[] = [];
    const seen = new Set<string>();
    const add = (recId: string, entry: { raw: unknown[]; atts: Attachment[] }, att: Attachment) => {
      const k = `${recId}\u0000${att.path}`;
      if (seen.has(k)) return;
      seen.add(k);
      items.push(makeItem(recId, entry, att));
    };

    for (const a of opts?.among ?? []) {
      const recId = typeof a === "object" && a && typeof a.recordId === "string" ? a.recordId : id;
      const sp = storagePath(filePathOf(a));
      if (!sp) continue;
      const entry = await load(recId).catch(() => null);
      const hit = entry?.atts.find((x) => x.path === sp);
      if (entry && hit) add(recId, entry, hit);
    }
    if (!seen.has(`${id}\u0000${target.path}`)) {
      items.unshift(makeItem(id, primary, target));
    }
    const index = Math.max(0, items.findIndex((it) => it.recordId === id && it.attachment.path === target.path));
    viewerHandler({ vault: vk, items, index });
    return null;
  },

  // the records under a folder as they are, then as they change (the vault's live query, straight from the visitor's
  // browser): the frame's vault.watch. After a reconnect, what changed meanwhile, removes too. onError: only when it
  // can't open at all (a dropped connection is tried again by itself)
  watch: (pathPrefix: string, cb: (e: { upsert: Rec } | { remove: string }) => void, onError?: (e: unknown) => void) => {
    const shown = new Set<string>();
    try {
      return need().subscribe({ pathPrefix, includeContent: false }, {
        onSnapshot: (notes: unknown) => {
          const now = (Array.isArray(notes) ? notes : []) as { id: string }[];
          const ids = new Set(now.map((n) => n.id));
          for (const gone of [...shown].filter((x) => !ids.has(x))) { shown.delete(gone); cb({ remove: gone }); }
          for (const n of now) { shown.add(n.id); cb({ upsert: toRecord(n as never) }); }
        },
        onUpsert: (n: unknown) => { shown.add((n as { id: string }).id); cb({ upsert: toRecord(n as never) }); },
        onRemove: (id: string) => { shown.delete(id); cb({ remove: id }); },
      });
    } catch (e) { onError?.(e); return () => {}; }
  },
};

/** Jobs (docs/design/JOBS.md), as the frame's kit has them; a website names no folders on a card, so a job goes in
 *  `folder` or `Jobs/<the applet's name>/`. */
const two = (n: number) => String(n).padStart(2, "0");
const plainName = (s: string) => s.replace(/[/\u0000-\u001f]/g, " ").trim().slice(0, 80);
export const jobs = {
  leave: async (o: { kind: string; target?: string; input?: string; name?: string; do?: string; folder?: string }) => {
    if (typeof o?.kind !== "string" || !/^[a-z][a-z0-9-]{0,62}$/.test(o.kind)) throw new TypeError("a job needs a kind, like word-sound");
    if (o.input !== undefined && typeof o.input !== "string") throw new TypeError("a job's input is text");
    const t = new Date();
    const stamp = `${t.getFullYear()}-${two(t.getMonth() + 1)}-${two(t.getDate())} ${two(t.getHours())}.${two(t.getMinutes())}.${two(t.getSeconds())}`;
    const fields: Rec = { kind: o.kind, status: "waiting", ...(o.target ? { target: o.target } : {}), ...(o.input !== undefined ? { input: o.input } : {}), ...(o.do ? { do: o.do } : {}) };
    return vault.createRecord({ path: `${o.folder ?? `Jobs/${plainName(applet.name) || "Applet"}/`}${stamp} ${plainName(o.name || o.kind) || o.kind}`, body: "", types: ["job"], fields });
  },
  watch: (job: { id: string; path: string }, cb: (j: Rec | null) => void, onError?: (e: unknown) => void) => {
    if (!job || typeof job.id !== "string" || typeof job.path !== "string") throw new TypeError("watch takes a job record");
    return vault.watch(job.path.slice(0, job.path.lastIndexOf("/") + 1), (e) => {
      if ("upsert" in e && (e.upsert as { id?: string }).id === job.id) cb(e.upsert);
      else if ("remove" in e && e.remove === job.id) cb(null);
    }, onError);
  },
};

/** What it saved (useSaved), kept in this browser, under the applet's id and the vault linked. */
const savedPrefix = () => `parachute.applet.${applet.id}.`;
const savedKey = (k: string) => `${savedPrefix()}${linkedTo}.${k}`;
export const saved = {
  get: (k: string): unknown => { try { const v = localStorage.getItem(savedKey(k)); return v === null ? null : JSON.parse(v); } catch { return null; } },
  set: (k: string, v: unknown) => { try { if (v === null || v === undefined) localStorage.removeItem(savedKey(k)); else localStorage.setItem(savedKey(k), JSON.stringify(v)); } catch { /* full or off: kept for this visit only */ } },
  all: (): Record<string, unknown> => Object.fromEntries(Object.keys(localStorage).filter((k) => k.startsWith(`${savedPrefix()}${linkedTo}.`)).map((k) => [k.slice(`${savedPrefix()}${linkedTo}.`.length), saved.get(k.slice(`${savedPrefix()}${linkedTo}.`.length))])),
  flush: () => Promise.resolve(null),
};
/** Forget everything this applet saved in this browser (Unlink). */
export function forgetSaved() {
  try { for (const k of Object.keys(localStorage)) if (k.startsWith(savedPrefix())) localStorage.removeItem(k); } catch { /* nothing kept */ }
}

// the theme's tokens for the system's light or dark, made once each (useTheme reads them as a store: the same object
// until the scheme changes), and told to whoever listens when it does
const dark = () => typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches;
const made: { light?: Record<string, string>; dark?: Record<string, string> } = {};
const tokens = (): Record<string, string> => {
  const d = dark();
  return (made[d ? "dark" : "light"] ??= tokensOf(DEFAULT_THEME, d) as unknown as Record<string, string>);
};
const themeCbs = new Set<(t: Record<string, string>) => void>();
const paint = () => {
  if (typeof document === "undefined") return;
  let el = document.getElementById("parachute-theme");
  if (!el) { el = document.createElement("style"); el.id = "parachute-theme"; document.head.appendChild(el); }
  // the app's own faces (data: URLs, nothing fetched), then the theme's variables that name them
  el.textContent = FONTS_CSS + cssOf(tokens() as never);
};
if (typeof matchMedia === "function") matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", () => { paint(); for (const cb of themeCbs) cb(tokens()); });
export const theme = {
  now: tokens,
  get: async () => tokens(),
  on: (cb: (t: Record<string, string>) => void) => { themeCbs.add(cb); return () => { themeCbs.delete(cb); }; },
};

// a link out opens in a new tab (http, https or mailto only); a note link has no app to open in here, so it reads as nothing to follow
export const app = {
  openLink: async (url: string) => {
    if (!linkOk(url)) return false;
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:" && parsed.protocol !== "mailto:") return false;
    if (parsed.protocol === "mailto:" && !parsed.pathname && !parsed.search) return false;
    window.open(parsed.href, "_blank", "noopener,noreferrer");
    return true;
  },
  follow: async () => false,
  links: async (ls: string[]) => ls.map(() => null),
  address: async () => null,
  pick: async (opts: { accept?: string; multiple?: boolean; bytes?: boolean; camera?: boolean } = {}): Promise<Array<PickedFile | { name: string; type: string; bytes: ArrayBuffer }>> => {
    if (typeof document === "undefined") return [];
    const files = await new Promise<File[]>((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      if (opts.accept) input.accept = opts.accept;
      if (opts.multiple) input.multiple = true;
      if (opts.camera) input.setAttribute("capture", "environment");
      input.onchange = () => resolve(Array.from(input.files ?? []));
      input.oncancel = () => resolve([]);
      input.click();
    });
    if (opts.bytes === false) {
      return files.map((f) => {
        const handle = `f${++pickSeq}`;
        pickedHandles.set(handle, f);
        return { name: f.name, type: f.type || "application/octet-stream", size: f.size, file: handle };
      });
    }
    return Promise.all(files.map(async (f) => ({ name: f.name, type: f.type || "application/octet-stream", bytes: await f.arrayBuffer() })));
  },
};

const toKitAudioState = (a: AudioActiveState | null) => (a ? {
  recordId: a.recordId,
  path: a.path,
  name: a.name,
  status: a.status,
  currentTime: a.currentTime,
  duration: a.duration,
  segmentIndex: a.segmentIndex,
  segmentCount: a.segmentCount,
  ...(a.error ? { error: a.error } : {}),
} : null);

/** Browser-side singleton audio player for `<Player>` in standalone web applets. */
const webAudioBridge = {
  play: async (id: string, file: Attachment | string) => {
    const c = need();
    const want = storagePath(filePathOf(file));
    if (!want) throw new Error("not attached to this record");
    const raw = rawListOf(await c.listAttachments(id));
    const entry = raw.find((a): a is Rec => !!a && typeof a === "object" && (a as Rec).path === want);
    if (!entry) throw new Error("not attached to this record");
    const segPaths = audioSegmentPaths(want, raw);
    const vk = vaultKeyNow();
    const name = typeof file === "object" && file && typeof file.name === "string" ? file.name : displayNameOfPath(want);
    await webAudio.play({
      key: `${vk}\u0000${id}\u0000${want}`,
      vault: vk,
      recordId: id,
      path: want,
      name,
      segments: segPaths.map((sp) => ({
        path: sp,
        fetchBytes: () => webMediaCache.resolve(vk, sp, { isImage: false, kind: "audio-full" }, async () => {
          const blob = await c.fetchAttachmentBlob(`/api/storage/${sp.split("/").map(encodeURIComponent).join("/")}`);
          const bytes = await cappedBytes(blob);
          const verified = playableAudioMagicType(bytes);
          if (!verified) throw new Error("not a playable audio file");
          return { type: verified, bytes };
        }),
      })),
    });
    return toKitAudioState(webAudio.getSnapshot().active);
  },
  pause: async () => { webAudio.pause(); return toKitAudioState(webAudio.getSnapshot().active); },
  resume: async () => { await webAudio.resume(); return toKitAudioState(webAudio.getSnapshot().active); },
  seek: async (seconds: number) => { await webAudio.seek(seconds); return toKitAudioState(webAudio.getSnapshot().active); },
  stop: async () => { webAudio.stop(); return null; },
  state: async () => toKitAudioState(webAudio.getSnapshot().active),
  now: () => toKitAudioState(webAudio.getSnapshot().active),
  onState: (cb: (s: ReturnType<typeof toKitAudioState>) => void) => webAudio.subscribe(() => cb(toKitAudioState(webAudio.getSnapshot().active))),
};

/** The kit object the frame would give, for the parts that read it (screen.tsx, parts.tsx, links.tsx, useTheme.ts, attachments.tsx). */
const kit = {
  vault,
  saved,
  theme,
  app,
  audio: webAudioBridge,
  onFresh: () => () => {},
  onShown: () => () => {},
  onQueued: () => () => {},
};

/** Put the theme's look on the page (its CSS variables) and the kit where the parts read it. */
export function installWebKit(info: AppletInfo) {
  applet = info;
  (globalThis as unknown as { parachute?: unknown }).parachute = kit;
  paint();
}

/** The VaultClient the visitor linked (or null when they unlink), and whose vault it is (hub and vault). */
export function linkClient(c: VaultClient | null, to = "") {
  if (!c || to !== linkedTo) {
    // what was open was read through the client going away: nothing of it stays on the page
    closeMediaViewer();
    webAudio.stop();
    webMediaCache.clear();
    pickedHandles.clear();
  }
  client = c;
  linkedTo = to;
}

// ── the lifecycle a frame has, as a website has it: always shown, started at once, nothing handed to it ──
export const ready = () => Promise.resolve({ applet, access: [] as { path: string; verbs: string[] }[], services: [] as unknown[], shown: true });
export const shown = () => true;
export const onShown = (_cb: (on: boolean) => void) => () => {};
export const onFresh = (_cb: () => void) => () => {};
// a website keeps no writes for later: it writes to the linked vault at once (vault.createRecord), so nothing is queued
export const onQueued = (_cb: (items: unknown[]) => void) => () => {};
export const reach = () => ({ offline: false, at: null as number | null });
export const onReach = (_cb: (s: { offline: boolean; at: number | null }) => void) => () => {};
export const onOpen = (_cb: (o: { note: { id: string; path: string }; screen: string }) => void) => () => {};
export const onLaunch = (_cb: (l: unknown) => void) => () => {};
export const launch = () => null;
// the browser's own Back leaves a website; an applet's own screens close with their own ←
export const onBack = (_cb: () => void, _label?: string) => () => {};
// what a website has nothing to give for: props (an embed's), and what is the app's (every vault, servers, Techne, the
// device's storage and microphone, the bar's counts). Undefined, as an older app's missing call is, so an applet can
// fall back (typeof vaults === "undefined": Capture's `vaults?.list`). A website links one vault: `vault` is it.
export const props = () => ({});
export const onProps = (_cb: (p: Record<string, unknown>) => void) => () => {};
export const vaults = undefined;
export const services = undefined;
// Techne as the person (docs/design/TECHNE.md) is the app's: a website signs in to Techne itself, with techne-sdk
export const techne = undefined;
export const storage = undefined;
export const voice = undefined;
export const signal = undefined;
