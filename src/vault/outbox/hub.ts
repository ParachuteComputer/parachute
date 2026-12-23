// The outbox's sender talks to a vault's hub through the same fetch every client of that vault sends on
// (vault/client.ts: the record door, the current token, the read copies told of a write), and reads the answers
// itself: the status and the hub's own words (`error_type: "id_conflict"`), which surface-client's errors don't keep.
import { clientFor, hubFetchFor, lastRefreshFailure, refreshOnce, senderClientFor, versionsOf } from "../client";
import { findVault, vaultUrlOf, type VaultRecord } from "../store";
import { canWrite } from "../writeAsk";
import { bareName, extensionFor, mediaType } from "../../applet/files";
import { statusOf, UploadError } from "../../applet/upload";
import { diarizeHint, vaultLongAudio } from "../transcription";
import { CAPTURE_RECORDINGS, recordingSource } from "../../shell/recorder/forApplet";
import { partAttachment, sendingNow, sendRecording, type SendIo } from "../../shell/recorder/send";
import { tidyAfter, tidyIo } from "../../shell/recorder/tidy";
import type { UpdateNotePayload } from "@openparachute/surface-client";
import type { HubAnswer, OutboxHub, RefreshOutcome } from "./flusher";

const EXTENSION: Record<string, string> = { "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/mpeg": "mp3", "audio/mp3": "mp3" };

/** Who a sign-in is: the subject its token names, when the token is one the app can read (a JWT); else null. */
export function accountOf(rec: Pick<VaultRecord, "accessToken">): string | null {
  const part = rec.accessToken?.split(".")[1];
  if (!part) return null;
  try {
    const json = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "="))) as { sub?: unknown };
    return typeof json.sub === "string" && json.sub ? json.sub : null;
  } catch { return null; }
}

/** What a write to a vault this device only reads is answered with here, before it is sent (as the hub would). */
const READS_ONLY: HubAnswer = { status: 403, body: { error_type: "insufficient_scope", message: "this device only reads this vault" } };

/** What a failed call of surface-client's says: a refusal's own body as the hub sent it, else the error's words. */
const bodyOf = (e: unknown): unknown => {
  const raw = statusOf(e) === 403 ? (e as { body?: unknown }).body : null;
  if (typeof raw === "string") { try { const b: unknown = JSON.parse(raw); if (b && typeof b === "object") return b; } catch { /* not JSON */ } }
  return { message: e instanceof Error ? e.message : String(e) };
};

const retryAfter = (res: Response): number | null => {
  const h = res.headers.get("retry-after");
  if (!h) return null;
  const n = Number(h);
  if (Number.isFinite(n)) return Math.min(3600, Math.max(0, n));
  const t = Date.parse(h);
  return Number.isNaN(t) ? null : Math.min(3600, Math.max(0, (t - Date.now()) / 1000));
};

export function hubFor(rec: VaultRecord, f: typeof fetch = hubFetchFor(rec)): OutboxHub {
  const base = `${vaultUrlOf(rec).replace(/\/+$/, "")}/api`;
  const call = async (method: string, path: string, body?: unknown): Promise<HubAnswer> => {
    // a vault this device only reads is refused here, before it is sent (the hub would): it waits for a sign-in with write
    if (method !== "GET" && !canWrite(rec.key)) return READS_ONLY;
    const token = findVault(rec.key)?.accessToken ?? rec.accessToken;
    let res: Response;
    try {
      res = await f(`${base}${path}`, { method, headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...(body !== undefined ? { "Content-Type": "application/json" } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}), cache: "no-store" });
    } catch { return { status: 0, body: null }; }
    let json: unknown = null;
    try { json = res.status === 204 ? null : await res.json(); } catch { json = null; }
    return { status: res.status, body: json, retryAfter: res.status === 429 || res.status === 503 ? retryAfter(res) : null };
  };
  return {
    create: (b) => call("POST", "/notes", b),
    get: (ref) => call("GET", `/notes/${encodeURIComponent(ref)}?include_content=true`),
    patch: (id, b) => call("PATCH", `/notes/${encodeURIComponent(id)}`, b),
    versions: async (id) => (await versionsOf(rec, id))?.flatMap((v) => (v.content_hash ? [{ hash: v.content_hash.replace(/^sha256:/, ""), at: v.superseded_at }] : [])) ?? null,
    attach: async (id, bytes, type, transcribe = false, diarize, meta, uploaded, stored) => {
      if (!canWrite(rec.key)) return READS_ONLY;
      const c = senderClientFor(rec);
      // the device's own disk refusing to keep the path is no answer of the hub's: it breaks the lane, as any put does
      let kept: { error: unknown } | null = null;
      try {
        const base = mediaType(type) ?? "";
        const ext = EXTENSION[base] ?? extensionFor(base, meta?.name) ?? ((base.split("/")[1] ?? "").replace(/[^a-z0-9]/g, "").slice(0, 8) || "bin");
        const stem = meta?.name ? bareName(meta.name).replace(/\.[A-Za-z0-9]{1,8}$/, "").slice(0, 120) : "";
        const filename = `${stem || (type.startsWith("audio/") ? "voice" : "file")}.${ext}`;
        // (sent to storage on an earlier try: put on the record as it is; core links a stored path as given)
        const up: { path: string } = stored ? { path: stored } : await c.uploadStorageFile(new File([bytes], filename, { type }));
        // kept on the item before it goes on the record: an answer that never comes is looked for there next time
        if (!stored) await uploaded?.(up.path).catch((error: unknown) => { kept = { error }; throw error; });
        const extraMeta = meta && (meta.width !== undefined || meta.height !== undefined || meta.seconds !== undefined || meta.name !== undefined)
          ? {
              ...(meta.name !== undefined ? { name: bareName(meta.name) } : {}),
              ...(meta.width !== undefined ? { width: meta.width } : {}),
              ...(meta.height !== undefined ? { height: meta.height } : {}),
              ...(meta.seconds !== undefined ? { seconds: meta.seconds } : {}),
            }
          : undefined;
        const rawOrig = up && typeof up === "object" ? (up as { original_name?: unknown }).original_name : undefined;
        const upOrig = typeof rawOrig === "string" ? rawOrig.trim() : "";
        const shownName = meta?.name !== undefined ? (upOrig || filename) : undefined;
        const a = await c.addAttachment(id, {
          path: up.path,
          mimeType: type,
          ...(shownName ? { original_name: shownName } : {}),
          ...(transcribe ? { transcribe: true } : {}),
          ...diarizeHint(meta?.diarize ?? diarize, type),
          ...(extraMeta ? { metadata: extraMeta } : {}),
        } as Parameters<typeof c.addAttachment>[1]);
        return { status: 201, body: a };
      } catch (e) {
        if (kept) throw (kept as { error: unknown }).error;
        const status = statusOf(e);
        return { status, body: bodyOf(e) };
      }
    },
    attachments: async (id) => {
      try {
        const l = await senderClientFor(rec).listAttachments(id);
        return { status: 200, body: Array.isArray(l) ? l.map((a) => ({ path: (a as { path?: unknown }).path })) : [] };
      } catch (e) {
        return { status: statusOf(e), body: bodyOf(e) };
      }
    },
    attachRecording: async (id, blob, item) => {
      if (!canWrite(rec.key)) return READS_ONLY;
      const subject = blob.subject ?? (item.subject.kind === "applet" ? item.subject.subject : CAPTURE_RECORDINGS);
      const sheetFor = blob.sheetFor ?? (item.subject.kind === "applet" ? item.subject.subject : subject);
      const from = await recordingSource(subject, blob.recording, rec.key, blob.inherits ?? [], sheetFor).catch(() => null);
      if (!from) {
        // gone from the device: let go once it was sent whole (the app stopped before the send was marked done), so
        // the note holding its sound already says it went
        // (a look the hub didn't answer, or refused, says nothing of the recording: answered as it was)
        let l: unknown;
        try { l = await senderClientFor(rec).listAttachments(id); } catch (e) { return { status: statusOf(e), body: bodyOf(e) }; }
        if (Array.isArray(l) && l.some((a) => /^audio\//.test(String((a as { mimeType?: unknown; mime_type?: unknown }).mimeType ?? (a as { mime_type?: unknown }).mime_type ?? "")))) return { status: 200, body: null };
        return { status: 410, body: { message: "recording not on this device" } };
      }
      // (one sent as a stitched file that has more parts since, recovered late, is sent again)
      if (from.rec.sent?.done && from.rec.sent.note === id && from.rec.sent.vault === rec.key && (from.rec.sent.of ?? from.rec.parts) >= from.rec.parts) return { status: 200, body: { parts: from.rec.parts } };
      if (sendingNow.has(from.rec.id)) return { status: 429, retryAfter: 5, body: { message: "recording is already sending" } };
      const c = senderClientFor(rec);
      sendingNow.add(from.rec.id);
      let lastErr: unknown = null;
      const track = <T,>(p: Promise<T>): Promise<T> => p.catch((e: unknown) => { lastErr = e; throw e; });
      const io: SendIo = {
        read: () => track(c.getNote(id).then((n) => { if (!n) throw Object.assign(new Error("the record is gone"), { status: 404 }); return { content: n.content ?? "", updatedAt: n.updatedAt ?? null }; })),
        write: (content, at) => track(c.updateNote(id, { content, ...(at ? { if_updated_at: at } : { force: true }) } as UpdateNotePayload).then(() => {})),
        put: (bytes, name, type) => track(c.uploadStorageFile(new File([bytes], name, { type })).then((u) => ({ path: u.path }))),
        attach: (path, mimeType, transcribe, index, diarize) => track(c.addAttachment(id, partAttachment(path, mimeType, transcribe, index, diarize) as Parameters<typeof c.addAttachment>[1]).then(() => {})),
        attached: (path) => track(c.listAttachments(id).then((l) => Array.isArray(l) && l.some((a) => (a as { path?: unknown })?.path === path))),
        online: () => true,
        whenOnline: () => Promise.resolve(),
        // let the outbox flusher handle backoff, 401 refresh, and lane pauses instead of blocking inside stepper
        sleep: () => Promise.reject(lastErr ?? new Error("network")),
        closed: () => false,
      };
      try {
        const sent = await sendRecording(from.rec, { vault: rec.key, note: id, transcribe: blob.transcribe !== false, ...(blob.diarize !== undefined ? { diarize: blob.diarize } : {}) }, from.part, io, from.keep, { whole: from.whole, wholeOnly: () => track(vaultLongAudio(base, () => c.vaultInfo(false))) });
        if (sent.done && !sent.single && sent.whole && sent.wholeOn) void tidyAfter({ vault: rec.key, note: id, parts: sent.parts, whole: sent.whole }, tidyIo(clientFor(rec), id));
        return { status: 201, body: { parts: sent.parts.length } };
      } catch (e) {
        // (the hub's own answer when a step to it gave up; else what failed here, such as a part read on the device:
        // an answer passed over before, like a 413 for the stitched file, isn't its cause)
        const cause = e instanceof UploadError ? lastErr ?? e : e;
        const status = statusOf(cause) || ((cause as { name?: string })?.name === "VaultNotFoundError" ? 404 : 0);
        return { status, body: bodyOf(cause) };
      } finally {
        sendingNow.delete(from.rec.id);
      }
    },
    refresh: async (): Promise<RefreshOutcome> => {
      if (await refreshOnce(rec.key)) return "ok";
      // no refresh token to ask with (or the sign-in gone): only a sign-in again brings one
      if (!findVault(rec.key)?.refreshToken) return "refused";
      // the hub's no is a refusal; no answer (offline, a timeout, its own trouble) is not
      return lastRefreshFailure(rec.key) === "refused" ? "refused" : "unreachable";
    },
  };
}
