// The frame's vault module reaches the vault through these, on this app's VaultClient for the applet's own vault.
// `types` is not in surface-client's payload types (0.3.7); the hub takes it on 0.9 (the record door).
import { VaultConflictError, type CreateNotePayload, type UpdateNotePayload, type VaultClient } from "@openparachute/surface-client";
import type { RecordingSource, VaultDeps, VaultNote } from "./modules/vault";
import { wakeful } from "../vault/wakeful";
import { bareName, extensionFor, mediaType } from "./files";
import { sha256Hex, uploadInParts, type UploadIo } from "./upload";
import { partAttachment, sendingNow, sendRecording, type SendIo } from "../shell/recorder/send";
import { tidyAfter, tidyIo } from "../shell/recorder/tidy";
import { parachuteNames, type RecordRef } from "./tiers";
import { diarizeHint, noteVaultTranscription, vaultLongAudio, toVaultTranscriptionInfo, transcriptionKnown, type DiarizeOption, type TranscriptionReadiness } from "../vault/transcription";

/** A piece of an upload that sends nothing for this long is cut off and sent again. */
const STALL_MS = 60_000;

/** A stored file's ending, where the media type's own second half isn't the one the hub reads it by. */
const EXTENSION: Record<string, string> = { "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/mpeg": "mp3", "audio/mp3": "mp3" };

/** A note as a list of paths: with the `parachute/*` names it carries, if any, so the module's type tier judges it too
 *  (tiers.ts canSealedAppletReadRecord). */
const row = (n: { id: string; path?: string | null; extension?: string | null; updatedAt?: string | null; tags?: unknown; types?: unknown }) => {
  const own = parachuteNames(n as RecordRef);
  return { id: n.id, path: n.path ?? null, extension: n.extension ?? null, updatedAt: n.updatedAt ?? null, ...(own.length ? { types: own } : {}) };
};

/** The cleaned name a hub's upload answer gives back (core and cloud since T-700: `original_name`), when it gives one. */
const originalName = (r: unknown): { original_name?: string } => {
  const n = r && typeof r === "object" ? (r as { original_name?: unknown }).original_name : undefined;
  return typeof n === "string" && n.trim() ? { original_name: n.trim() } : {};
};

/** The reads, on a client. */
const reads = (c: VaultClient): Pick<VaultDeps, "listPaths" | "getNote" | "search" | "listFields" | "list" | "query" | "aggregate"> => ({
  listPaths: async (prefix, limit = 500) => (await c.queryNotes({ ...(prefix ? { pathPrefix: prefix } : {}), orderBy: "updated_at", sort: "desc", limit })).map((n) => row(n as never)),
  getNote: async (ref, o) => {
    const opts: Record<string, unknown> = {};
    if (o?.links) opts.includeLinks = true;
    if (o?.attachments) opts.includeAttachments = true;
    const n = await c.getNote(ref, opts);
    if (!n) throw new Error("not found");
    return n as VaultNote;
  },
  search: async (query, limit, pathPrefix) => (await c.queryNotes({ search: query, limit: String(limit), ...(pathPrefix ? { path_prefix: pathPrefix } : {}) }))
    .map((n) => { const own = parachuteNames(n as RecordRef); return { id: n.id, path: n.path ?? null, snippet: "", ...(own.length ? { types: own } : {}) }; }),
  // surface-client's typed words (pathPrefix, not path_prefix: a mix of the two drops the folder)
  listFields: async (prefix, limit) => (await c.queryNotes({ ...(prefix ? { pathPrefix: prefix } : {}), includeMetadata: true, orderBy: "updated_at", sort: "desc", limit })).map((n) => n as VaultNote),
  // one ask for a folder's notes with a tag or their content (T-476: they were read one at a time, in a line)
  // the hub's own query words, the folder pinned (the module checked each word, and judges each note it gets back);
  // the wire's words as they are, in the order asked (meta[...] keys are the hub's grammar)
  query: async (prefix, q) => {
    const p = new URLSearchParams({ path_prefix: prefix, include_metadata: "true", limit: String(q.limit) });
    if (q.offset) p.set("offset", String(q.offset));
    if (q.tag) p.set("tag", q.alsoTag ? `${q.tag},${q.alsoTag}` : q.tag);
    if (q.tag && q.alsoTag) p.set("tag_match", "all");
    if (q.search) p.set("search", q.search);
    if (q.content) p.set("include_content", "true");
    if (q.links) p.set("include_links", "true");
    if (q.attachments) p.set("include_attachments", "true");
    if (q.orderBy) p.set("order_by", q.orderBy);
    if (q.sort) p.set("sort", q.sort);
    for (const [k, v] of q.meta) p.append(k, v);
    try { return (await c.queryNotes(p)).map((n) => n as VaultNote); } catch (e) {
      // the hub refusing the words (0.8 orders only by an indexed field): said as a 400, for the module to pass on
      if (/\bfailed \(400\)/.test(String((e as Error)?.message))) throw Object.assign(new Error("your Parachute refused the query"), { status: 400 });
      throw e;
    }
  },
  // a folder's rollup (core's aggregate[...] on the records read: /api/notes, /api/records on a 0.9 hub), the app's own
  // names left out; a hub before it answers the records themselves (the module says so), one that refuses says why
  aggregate: async (prefix, q) => {
    const p = new URLSearchParams({ path_prefix: prefix, "aggregate[op]": q.op });
    if (q.field) p.set("aggregate[field]", q.field);
    if (q.groupBy) p.set("aggregate[group_by]", q.groupBy);
    if (q.type || q.tag) p.set("tag", [q.type, q.tag].filter(Boolean).join(","));
    if (q.type && q.tag) p.set("tag_match", "all");
    if (q.exclude.length) p.set("exclude_tag", q.exclude.join(","));
    for (const [k, v] of q.meta) p.append(k, v);
    try { return await c.queryNotes(p) as unknown; } catch (e) {
      const m = /\bfailed \((\d{3})\):\s*([\s\S]*)$/.exec(String((e as Error)?.message ?? ""));
      const status = (e as { status?: unknown })?.status ?? (m ? Number(m[1]) : undefined);
      if (status === 404 || status === 405 || status === 501) throw Object.assign(new Error("this Parachute can't count records yet"), { unsupported: true });
      if (m?.[1] === "400") {
        let said = "";
        // core says why in `error` (its QueryError's words); a door that gives a code there says why in `message`
        try { const b = JSON.parse(m[2]) as { error?: unknown; message?: unknown }; said = typeof b.message === "string" ? b.message : typeof b.error === "string" ? b.error : ""; } catch { /* not JSON */ }
        throw Object.assign(new Error(said ? `your Parachute refused the aggregate query: ${said}` : "your Parachute refused the aggregate query"), { status: 400 });
      }
      throw e;
    }
  },
  list: async (prefix, o) => (await c.queryNotes({ ...(prefix ? { pathPrefix: prefix } : {}), ...(o.tag ? { tag: o.tag } : {}), includeMetadata: true, ...(o.content ? { includeContent: true } : {}), ...(o.attachments ? { includeAttachments: true } : {}), orderBy: "updated_at", sort: "desc", limit: o.limit })).map((n) => n as VaultNote),
});

/** `kept`: the same vault's client that answers a read from the copy kept of it (vault/client.ts keptClientFor), for a
 *  frame that draws itself again when the hub's answer differs. */
export function vaultDeps(c: VaultClient, kept?: VaultClient): VaultDeps {
  const createOne = async (path: string, content: string, tags: string[], more?: { types?: string[]; metadata?: Record<string, unknown> }) =>
    (await c.createNote({ path, content, ...(tags.length ? { tags } : {}), ...(more?.types?.length ? { types: more.types } : {}), ...(more?.metadata ? { metadata: more.metadata } : {}) } as CreateNotePayload)) as VaultNote;
  const saveOne = async (id: string, content: string | undefined, ifUpdatedAt: string, more?: Record<string, unknown>) => {
    try { return (await c.updateNote(id, { ...(content !== undefined ? { content } : {}), ...more, if_updated_at: ifUpdatedAt } as UpdateNotePayload)) as VaultNote; } catch (e) {
      if (e instanceof VaultConflictError) throw new Error("conflict: the note changed since it was read");
      throw e;
    }
  };
  /** Whether this hub takes a batch POST /api/notes {notes: [...]}; remembered once a 405/501 says no. */
  let batchCreate: boolean | null = null;
  // the vault's `…/api`, the key shape.ts keeps what it read of GET /api/vault under
  const vaultApi = `${c.vaultBaseUrl}/api`;
  let txRead: Promise<TranscriptionReadiness | null> | null = null;
  let txAgain = false;
  const noBatch = (e: unknown) => {
    const st = (e as { status?: number })?.status;
    return st === 405 || st === 501 || /\bfailed \((?:405|501)\)/.test(String((e as Error)?.message ?? e));
  };
  return {
    ...reads(c),
    ...(kept ? { kept: reads(kept) } : {}),
    // types and fields ride the same call (T-476): on core 0.9's record door they land as `types` and `fields`
    create: createOne,
    createMany: async (items) => {
      if (!items.length) return [];
      const payloads = items.map((it) => ({
        path: it.path,
        content: it.content,
        ...(it.tags.length ? { tags: it.tags } : {}),
        ...(it.more?.types?.length ? { types: it.more.types } : {}),
        ...(it.more?.metadata ? { metadata: it.more.metadata } : {}),
      })) as CreateNotePayload[];
      if (batchCreate !== false) {
        try {
          const made = (await c.createNotes(payloads)) as unknown;
          if (!Array.isArray(made) || made.length !== items.length) throw new Error(`failed: your Parachute answered a batch of ${items.length} with ${Array.isArray(made) ? made.length : "no list"}`);
          batchCreate = true;
          return made as VaultNote[];
        } catch (e) {
          if (!noBatch(e)) throw e;
          batchCreate = false;
        }
      }
      const out: VaultNote[] = [];
      for (const it of items) out.push(await createOne(it.path, it.content, it.tags, it.more));
      return out;
    },
    // core's REST has no batch PATCH (0.8, 0.9): the vault module saves a batch one by one, each judged first
    save: saveOne,
    // the hub's own two steps: the file into the vault's storage (multipart), then onto the note; `transcribe` asks the
    // hub to transcribe audio (core 0.8 and 0.9 alike; on 0.9 the attach goes to the record door, vault/records.ts)
    attach: async (id, bytes, type, transcribe, meta) => {
      // the hub types a stored file by its name: audio/mp4 named .mp4 would be served as a video, audio/mpeg as .mpeg
      // as nothing at all, so a sound recorded on a Mac or iPhone (audio/mp4) wouldn't play back (vault.file)
      const base = mediaType(type) ?? "";
      const ext = EXTENSION[base] ?? extensionFor(base, meta?.name) ?? ((base.split("/")[1] ?? "").replace(/[^a-z0-9]/g, "").slice(0, 8) || "bin");
      // the file goes up under the name the applet gave, ending in the extension its type calls for: the hub stores it
      // under a name of its own, keeping only that extension, and serves it by it ("Owl sketch" as image/png goes up as
      // Owl sketch.png and is served as a PNG; memo.mp4 as audio/mp4 as memo.m4a, a sound). Core 0.9 keeps no name
      // given on this route; the name is sent in the attachment's metadata too, for a hub that keeps it
      const stem = meta?.name ? bareName(meta.name).replace(/\.[A-Za-z0-9]{1,8}$/, "").slice(0, 120) : "";
      const filename = `${stem || (type.startsWith("audio/") ? "voice" : "file")}.${ext}`;
      const up = await c.uploadStorageFile(new File([bytes], filename, { type }));
      const extraMeta = meta && (meta.width !== undefined || meta.height !== undefined || meta.seconds !== undefined || meta.name !== undefined)
        ? {
            ...(meta.name !== undefined ? { name: bareName(meta.name) } : {}),
            ...(meta.width !== undefined ? { width: meta.width } : {}),
            ...(meta.height !== undefined ? { height: meta.height } : {}),
            ...(meta.seconds !== undefined ? { seconds: meta.seconds } : {}),
          }
        : undefined;
      // the name it came with, for the attachment to show (core and cloud keep it as `original_name`, T-700 R2)
      // (the hub's clean copy of the name it went up under, with the extension its type is served by; else that name)
      const shownName = meta?.name !== undefined ? originalName(up).original_name ?? filename : undefined;
      const a = await c.addAttachment(id, {
        path: up.path,
        mimeType: type,
        ...(shownName ? { original_name: shownName } : {}),
        ...(transcribe ? { transcribe: true } : {}),
        ...diarizeHint(meta?.diarize, type),
        ...(extraMeta ? { metadata: extraMeta } : {}),
      } as Parameters<VaultClient["addAttachment"]>[1]);
      return { id: a.id, path: a.path ?? up.path, mimeType: a.mimeType ?? type };
    },
    detach: (id, attachmentId) => c.deleteAttachment(id, attachmentId),
    // a note's pictures (vault.ts `file` asks only for one the note's list names), with this device's sign-in
    attachments: (id) => c.listAttachments(id),
    file: (path) => c.fetchAttachmentBlob(`/api/storage/${path.split("/").map(encodeURIComponent).join("/")}`),
    // a file already in storage onto another note (the hub's attach route alone: no new bytes)
    attachPath: async (id, path, mimeType) => { const a = await c.addAttachment(id, { path, mimeType }); return { id: a.id, path: a.path ?? path, mimeType: a.mimeType ?? mimeType }; },
    // the live query for a folder, without bodies: the snapshot on each (re)connect, then each change (vault.watch)
    watch: (pathPrefix, on) => wakeful(() => c.subscribe({ pathPrefix, includeContent: false }, {
      onSnapshot: (notes: unknown) => on({ snapshot: (Array.isArray(notes) ? notes : []) as VaultNote[] }),
      onUpsert: (n: unknown) => on({ upsert: n as VaultNote }),
      onRemove: (id: string) => on({ remove: id }),
    })),
    // a picked file onto the note, in pieces (upload.ts): the hub's own upload and attach routes, and the note's
    // `upload` field (fields merge on the hub: nothing else of the note changes)
    upload: (id, chosen, progress, closed) => {
      const io: UploadIo = {
        read: async () => { const n = await c.getNote(id); if (!n) throw Object.assign(new Error("the record is gone"), { status: 404 }); const md = n.metadata as Record<string, unknown> | undefined; return { upload: md?.upload ?? null, uploaded: md?.uploaded ?? null, updatedAt: n.updatedAt ?? null }; },
        // a piece that stops moving for a minute (a phone between networks) is cut off and tried again
        put: (piece, name, type, onSent) => new Promise((resolve, reject) => {
          const stop = new AbortController();
          let still: ReturnType<typeof setTimeout> = setTimeout(() => stop.abort(), STALL_MS);
          const moved = () => { clearTimeout(still); still = setTimeout(() => stop.abort(), STALL_MS); };
          // all of it sent: the hub is storing it, which may take a while; it is cut off only after five minutes
          c.uploadStorageFile(new File([piece], name, { type }), { signal: stop.signal, onProgress: ({ loaded, total }) => {
            if (loaded >= total) { clearTimeout(still); still = setTimeout(() => stop.abort(), 5 * STALL_MS); } else moved();
            onSent(loaded);
          } })
            .then((r) => resolve({ path: r.path, ...originalName(r) }), (e: unknown) => reject(stop.signal.aborted ? Object.assign(new Error("the connection stalled"), { status: 0 }) : e))
            .finally(() => clearTimeout(still));
        }),
        attach: async (path, mimeType, name) => { const a = await c.addAttachment(id, { path, mimeType, ...(name ? { original_name: bareName(name) } : {}) } as Parameters<VaultClient["addAttachment"]>[1]); return { id: a.id ?? null }; },
        attached: async (path) => { const l = await c.listAttachments(id) as unknown; return Array.isArray(l) && l.some((a) => (a as { path?: unknown })?.path === path); },
        write: async (upload, at, uploaded) => { await c.updateNote(id, { metadata: { upload, ...(uploaded ? { uploaded } : {}) }, ...(at ? { if_updated_at: at } : { force: true }) } as UpdateNotePayload); },
        hash: sha256Hex,
        online: () => typeof navigator === "undefined" || navigator.onLine !== false,
        // back online, or a few seconds gone (the screen may have closed meanwhile: the upload looks again)
        whenOnline: () => new Promise<void>((r) => {
          const back = () => { clearTimeout(t); r(); };
          const t = setTimeout(() => { removeEventListener("online", back); r(); }, 5000);
          addEventListener("online", back, { once: true });
        }),
        sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
        closed,
      };
      return uploadInParts(chosen.file, chosen.name, chosen.type, io, progress);
    },
    // a long recording onto the note, a part at a time, each with its number (shell/recorder/send.ts): the hub's own
    // upload and attach routes, and a place in the note's words for each part's transcript
    sendRecording: (id, from, transcribe, progress, closed, diarize) => sendRecordingTo(c, id, from, transcribe, progress, closed, diarize),
    // whether it can transcribe: what this session knows (shape.ts's read of GET /api/vault) at once, read again behind
    // it once per applet open so a hub fixed since shows; read and waited for only when nothing is known yet.
    // A hub that doesn't say (core 0.8 without the flag, Cloud) gives none, not "off".
    transcription: () => {
      const hit = transcriptionKnown(vaultApi);
      const offline = typeof navigator !== "undefined" && navigator.onLine === false;
      const read = () => (txRead ??= c.vaultInfo(false).then((info) => noteVaultTranscription(vaultApi, info), () => null).finally(() => { txRead = null; }));
      const said = (r: TranscriptionReadiness | null) => (r && r.state !== "unknown" ? toVaultTranscriptionInfo(r) : null);
      if (hit) {
        if (!txAgain && !offline) { txAgain = true; void read(); }
        return Promise.resolve(said(hit));
      }
      if (offline) return Promise.resolve(null);
      txAgain = true;
      return read().then(said);
    },
  };
}

/** A long recording onto the record `id`, a part at a time, each with its number (shell/recorder/send.ts): the hub's
 *  own upload and attach routes, and a place in the record's words for each part's transcript. Then the one file, and
 *  the parts come off once their words are in. */
export async function sendRecordingTo(c: VaultClient, id: string, from: RecordingSource, transcribe: boolean, progress: (sent: number, parts: number) => void, closed: () => boolean, diarize?: DiarizeOption): Promise<{ parts: number; done?: false }> {
  // one send of a recording at a time: a second (Send again while a slow one still goes) would send it twice
  if (sendingNow.has(from.rec.id)) throw new Error("it is being sent already");
  sendingNow.add(from.rec.id);
  try { return await sendOnce(c, id, from, transcribe, progress, closed, diarize); } finally { sendingNow.delete(from.rec.id); }
}
async function sendOnce(c: VaultClient, id: string, from: RecordingSource, transcribe: boolean, progress: (sent: number, parts: number) => void, closed: () => boolean, diarize?: DiarizeOption): Promise<{ parts: number; done?: false }> {
  const io: SendIo = {
    read: async () => { const n = await c.getNote(id); if (!n) throw Object.assign(new Error("the record is gone"), { status: 404 }); return { content: n.content ?? "", updatedAt: n.updatedAt ?? null }; },
    write: async (content, at) => { await c.updateNote(id, { content, ...(at ? { if_updated_at: at } : { force: true }) } as UpdateNotePayload); },
    put: async (bytes, name, type) => ({ path: (await c.uploadStorageFile(new File([bytes], name, { type }))).path }),
    // a part with its number, its words asked; the whole of it with none asked (said, so no hub guesses and
    // transcribes it again: its words came by the parts)
    attach: async (path, mimeType, transcribe, index, diarize) => { await c.addAttachment(id, partAttachment(path, mimeType, transcribe, index, diarize) as Parameters<VaultClient["addAttachment"]>[1]); },
    attached: async (path) => { const l = await c.listAttachments(id) as unknown; return Array.isArray(l) && l.some((a) => (a as { path?: unknown })?.path === path); },
    online: () => typeof navigator === "undefined" || navigator.onLine !== false,
    whenOnline: () => new Promise<void>((r) => {
      const back = () => { clearTimeout(t); r(); };
      const t = setTimeout(() => { removeEventListener("online", back); r(); }, 5000);
      addEventListener("online", back, { once: true });
    }),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    closed,
  };
  // (one still going: the parts that are whole; the rest when it is sent again after it stops)
  const going = from.rec.state !== "done";
  // a short voice note from the recorder sheet (one part, stopped): as when its bytes went up in one, a hub out of reach
  // isn't waited on for minutes. It fails soon, and the applet keeps it for later (the outbox), or its screen keeps it
  // with Send again; the sound stays on the device meanwhile (T-700 P0-1)
  const quick = !going && from.rec.parts === 1 && !!from.failed;
  const sent = await sendRecording(from.rec, { vault: from.vault, note: id, transcribe, ...(diarize !== undefined ? { diarize } : {}) }, from.part, io, from.keep,
    { progress, upTo: going ? from.rec.sealed ?? Math.max(0, from.rec.parts - 1) : undefined, whole: from.whole, patient: !quick, wholeOnly: () => vaultLongAudio(`${c.vaultBaseUrl}/api`, () => c.vaultInfo(false)) });
  // the one file is on the record: the parts come off it once their words are in (shell/recorder/tidy.ts). Sent as
  // one file, there are no parts to take off
  if (sent.done && !sent.single && sent.whole && sent.wholeOn) void tidyAfter({ vault: from.vault, note: id, parts: sent.parts, whole: sent.whole }, tidyIo(c, id));
  return { parts: sent.parts.length, ...(going ? { done: false } : {}) };
}
