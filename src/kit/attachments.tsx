// Ready-made attachment kit parts & hook (T-684 Phase 1 Slice 2):
//   useAttachments(recordId)         -> [files, { ready, error, reload }]
//   <Attachments record={id} add? /> -> dedupes against <Note id={id} /> on the same screen
//   <Attachment of={a} as? />        -> thumb / row / full by kind, tapping opens shared Media Viewer
//   <Gallery of={attachments} />     -> lazy, aspect-sized photo grid opening viewer with `among`
//   <Player of={attachment} />       -> drives app-owned shell audio player + optional transcript
//   <Attach to={id | onFiles} />     -> picker/camera trigger calling unified vault.attach with progress
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { recordingRuns, storagePath, type Attachment, type AttachmentKind, type PickedFile } from "../applet/files";
import { formatTranscribeStatus } from "../vault/transcription";
import { notifyAttachmentsChanged, subscribeAttachmentsChanged, useInlinePaths } from "./inlineMedia";
import type { Queued } from "./queued";
import { Button, toast } from "./screen";
import "./parts.css";

interface KitAudioState {
  recordId: string;
  path: string;
  vault?: string;
  name: string;
  status: "loading" | "playing" | "paused" | "ended" | "error";
  currentTime: number;
  duration: number;
  segmentIndex: number;
  segmentCount: number;
  error?: string;
}

interface KitAudioBridge {
  play(id: string, file: Attachment | string, opts?: { vault?: string }): Promise<KitAudioState | null>;
  pause(): Promise<KitAudioState | null>;
  resume(): Promise<KitAudioState | null>;
  seek(seconds: number): Promise<KitAudioState | null>;
  stop(): Promise<null>;
  state(): Promise<KitAudioState | null>;
  now(): KitAudioState | null;
  onState(cb: (s: KitAudioState | null) => void): () => void;
}

interface KitVaultBridge {
  attachments?(id: string): Promise<Attachment[]>;
  attach?(id: string, source: unknown, opts?: { name?: string; type?: string; onProgress?(p: { sent: number; size?: number; parts?: number }): void }): Promise<Attachment>;
  detach?(id: string, file: Attachment | string): Promise<null>;
  text?(id: string, file: Attachment | string, opts?: { offset?: number; length?: number }): Promise<{ text: string; total: number; next: number | null }>;
  file?(id: string, file: Attachment | string, opts?: { width?: number }): Promise<Blob>;
  view?(id: string, file: Attachment | string, opts?: { among?: readonly (Attachment | string)[] }): Promise<null>;
  queued?(): Promise<Queued[]>;
}

interface KitAppBridge {
  pick?(opts?: { accept?: string; multiple?: boolean; bytes?: boolean; camera?: boolean }): Promise<Array<PickedFile | { name: string; type: string; bytes: ArrayBuffer }>>;
}

interface KitHost {
  vault?: KitVaultBridge;
  app?: KitAppBridge;
  audio?: KitAudioBridge;
  onQueued?(cb: (items: Queued[]) => void): () => void;
}

const host = (): KitHost => ((globalThis as unknown as { parachute?: KitHost }).parachute ?? {});

const fmtTime = (s: number): string => {
  const t = Math.max(0, Math.floor(Number.isFinite(s) ? s : 0));
  return t >= 3600
    ? `${Math.floor(t / 3600)}:${String(Math.floor((t % 3600) / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`
    : `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
};

const fmtSize = (size: number | null | undefined): string => {
  if (typeof size !== "number" || !Number.isFinite(size) || size < 0) return "";
  if (size < 1024) return `${Math.round(size)} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(size < 10 * 1024 ? 1 : 0)} KB`;
  if (size < 1024 * 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  return `${(size / (1024 * 1024 * 1024)).toFixed(2)} GB`;
};

const kindBadge = (kind: AttachmentKind): string => {
  switch (kind) {
    case "pdf": return "PDF";
    case "video": return "VIDEO";
    case "text": return "TEXT";
    case "audio": return "AUDIO";
    case "image": return "IMG";
    default: return "FILE";
  }
};

const normPath = (p: string): string => storagePath(p) ?? p;

// ── Shared reactive audio store inside the frame ──
let cachedAudio: KitAudioState | null = null;
let audioSeq = 0;
let audioBoundTo: KitAudioBridge | null = null;
let audioUnbind: (() => void) | null = null;
const audioSubs = new Set<() => void>();

function setCachedAudio(next: KitAudioState | null) {
  audioSeq++;
  cachedAudio = next;
  for (const cb of audioSubs) cb();
}

function ensureAudioSub() {
  const bridge = host().audio ?? null;
  if (bridge === audioBoundTo) return;
  audioUnbind?.();
  audioUnbind = null;
  audioBoundTo = bridge;
  cachedAudio = bridge?.now?.() ?? null;
  const initSeq = ++audioSeq;
  if (bridge && typeof bridge.onState === "function") {
    audioUnbind = bridge.onState((next) => {
      setCachedAudio(next);
    });
    if (typeof bridge.state === "function") {
      void bridge.state().then((s) => {
        if (audioSeq !== initSeq) return;
        cachedAudio = s;
        for (const cb of audioSubs) cb();
      }, () => {});
    }
  }
}

function useKitAudio(): KitAudioState | null {
  return useSyncExternalStore(
    (cb) => {
      ensureAudioSub();
      audioSubs.add(cb);
      return () => { audioSubs.delete(cb); };
    },
    () => {
      ensureAudioSub();
      return cachedAudio;
    },
  );
}

const pendingForRecord = (items: readonly Queued[], recordId: string): Attachment[] =>
  items
    // (what the vault refused waits for the person in the Waiting to send sheet, not here as if it were going)
    .filter((q) => q.kind === "attach" && q.record === recordId && (q.state === "waiting" || q.state === "sending" || (q.state === "needs-sign-in" && q.refused !== "this-one")) && !!q.attachment)
    .map((q) => ({
      id: null,
      path: "",
      name: q.attachment!.name,
      type: q.attachment!.type,
      kind: q.attachment!.kind,
      size: q.attachment!.size,
      embed: "",
      recordId,
      waiting: true,
      queuedId: q.id,
      ...(q.state === "needs-sign-in" ? { waitingOn: "sign-in" as const } : {}),
      ...(q.attachment!.width !== undefined ? { width: q.attachment!.width } : {}),
      ...(q.attachment!.height !== undefined ? { height: q.attachment!.height } : {}),
      ...(q.attachment!.seconds !== undefined ? { seconds: q.attachment!.seconds } : {}),
    }));

const queuedSig = (items: readonly Queued[], recordId: string): string =>
  items
    .filter((q) => q.kind === "attach" && q.record === recordId)
    .map((q) => `${q.id}:${q.state}`)
    .join("|");

/** Reactive hook reading the normalized attachments on a record (`vault.attachments`), including pending offline outbox
 *  attachments (`waiting: true`) and refreshing automatically when queued attachments flush. */
export function useAttachments(
  recordId: string | null | undefined,
): [Attachment[], { ready: boolean; error: unknown; reload: () => Promise<void> }] {
  const [synced, setSynced] = useState<Attachment[]>([]);
  const [queued, setQueued] = useState<Attachment[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const seq = useRef(0);
  const lastSig = useRef<string>("");

  const reload = useCallback(async () => {
    const id = recordId;
    if (!id) {
      setSynced([]);
      setReady(true);
      setError(null);
      return;
    }
    const api = host().vault?.attachments;
    if (typeof api !== "function") {
      setSynced([]);
      setReady(true);
      setError(null);
      return;
    }
    const n = ++seq.current;
    try {
      const list = await api(id);
      if (n !== seq.current) return;
      setSynced(Array.isArray(list) ? list : []);
      setError(null);
      setReady(true);
    } catch (e) {
      if (n !== seq.current) return;
      setError(e);
      setReady(true);
    }
  }, [recordId]);

  useEffect(() => {
    setReady(false);
    setError(null);
    setQueued([]);
    lastSig.current = "";
    void reload();
    if (!recordId) return;
    let live = true;
    const applyQueued = (items: Queued[], triggerReload: boolean) => {
      if (!live || !Array.isArray(items)) return;
      const sig = queuedSig(items, recordId);
      setQueued(pendingForRecord(items, recordId));
      if (triggerReload && sig !== lastSig.current) {
        lastSig.current = sig;
        void reload();
      } else {
        lastSig.current = sig;
      }
    };
    const offChanged = subscribeAttachmentsChanged(recordId, () => { void reload(); });
    const h = host();
    const offQueued = h.onQueued?.((items) => applyQueued(items, true));
    void h.vault?.queued?.().then((items) => { if (Array.isArray(items)) applyQueued(items, false); }, () => {});
    return () => {
      live = false;
      offChanged();
      offQueued?.();
    };
  }, [recordId, reload]);

  const files = useMemo(() => {
    if (!queued.length) return synced;
    const seen = new Set(synced.flatMap((a) => (a.queuedId ? [a.queuedId] : [])));
    const extra = queued.filter((q) => !q.queuedId || !seen.has(q.queuedId));
    return extra.length ? [...synced, ...extra] : synced;
  }, [synced, queued]);

  return [files, { ready, error, reload }];
}

/** App-owned audio player control wired to the shell's single-sound audio service, with optional transcript display. */
export function Player({
  of: attachment,
  transcript,
  record,
  vault: vaultKey,
}: {
  of: Attachment;
  transcript?: boolean | string;
  record?: string;
  vault?: string;
}) {
  const audio = useKitAudio();
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [showTx, setShowTx] = useState(typeof transcript === "string" && transcript.length > 0);
  const [txText, setTxText] = useState<string | null>(typeof transcript === "string" ? transcript : null);
  const [txLoading, setTxLoading] = useState(false);
  const [txError, setTxError] = useState<string | null>(null);

  useEffect(() => {
    if (typeof transcript === "string") {
      setTxText(transcript);
      setShowTx(transcript.length > 0);
    }
  }, [transcript]);

  const recordId = record ?? attachment.recordId ?? "";
  const myPath = normPath(attachment.path);
  const isMe = !!audio
    && audio.recordId === recordId
    && normPath(audio.path) === myPath
    // the app leaves out `vault` for the applet's own: a Player given its own vault's key is the same sound
    && (!audio.vault || audio.vault === vaultKey);

  const status = isMe ? audio!.status : "idle";
  const playing = status === "playing";
  const loading = status === "loading" || busy;
  const currentTime = isMe ? audio!.currentTime : 0;
  const duration = isMe && audio!.duration > 0 ? audio!.duration : (attachment.seconds ?? 0);
  const errMsg = localError ?? (isMe ? audio?.error ?? null : null);
  const txStatus = formatTranscribeStatus(attachment.transcribeStatus, attachment.transcribeProgress);

  const togglePlay = async () => {
    const bridge = host().audio;
    if (!bridge || !recordId) {
      setLocalError("Audio playback isn't available here.");
      return;
    }
    setLocalError(null);
    setBusy(true);
    try {
      if (isMe && playing) {
        setCachedAudio(await bridge.pause());
      } else if (isMe && status === "paused") {
        setCachedAudio(await bridge.resume());
      } else {
        setCachedAudio(await bridge.play(recordId, attachment, vaultKey ? { vault: vaultKey } : undefined));
      }
    } catch (e) {
      setLocalError(e instanceof Error ? e.message : "Couldn't play audio");
    } finally {
      setBusy(false);
    }
  };

  const onSeek = (next: number) => {
    const bridge = host().audio;
    if (!bridge || !isMe) return;
    void bridge.seek(next).catch(() => {});
  };

  const toggleTranscript = async () => {
    if (typeof transcript === "string") {
      setShowTx((v) => !v);
      return;
    }
    if (showTx) {
      setShowTx(false);
      return;
    }
    setShowTx(true);
    if (txText !== null || txLoading) return;
    const readText = host().vault?.text;
    if (typeof readText !== "function" || !recordId) {
      setTxError("Transcript isn't available here.");
      return;
    }
    setTxLoading(true);
    setTxError(null);
    try {
      const win = await readText(recordId, attachment);
      setTxText(win.text);
    } catch (e) {
      setTxError(e instanceof Error ? e.message : "Couldn't load transcript");
    } finally {
      setTxLoading(false);
    }
  };

  return (
    <span className="pa-player" data-status={status}>
      <span className="pa-player-main">
        <button
          type="button"
          className="pa-player-btn"
          disabled={loading}
          aria-label={playing ? `Pause ${attachment.name}` : `Play ${attachment.name}`}
          onClick={() => void togglePlay()}
        >
          {loading ? "…" : playing ? "❚❚" : "▶"}
        </button>
        <span className="pa-player-body">
          <span className="pa-player-head">
            <span className="pa-player-name">{attachment.name}</span>
            <span className="pa-player-time">
              {duration > 0 ? `${fmtTime(currentTime)} / ${fmtTime(duration)}` : fmtTime(currentTime)}
            </span>
          </span>
          <input
            type="range"
            className="pa-player-scrub"
            aria-label={`Seek ${attachment.name}`}
            min={0}
            max={duration > 0 ? duration : 1}
            step={0.1}
            value={duration > 0 ? Math.min(currentTime, duration) : 0}
            disabled={!isMe || duration <= 0}
            onChange={(e) => onSeek(Number(e.target.value))}
          />
        </span>
        {transcript && (
          <button
            type="button"
            className="pa-button pa-quiet pa-small"
            aria-expanded={showTx}
            onClick={() => void toggleTranscript()}
          >
            Transcript
          </button>
        )}
      </span>
      {txStatus && <span className="pa-player-status" role="status">{txStatus}</span>}
      {errMsg && <span className="pa-player-err" role="alert">{errMsg}</span>}
      {transcript && showTx && (
        <span className="pa-player-tx">
          {txLoading ? <span className="pa-quiet">Loading transcript…</span>
            : txError ? <span className="pa-quiet">{txError}</span>
            : txText ? <span className="pa-player-tx-body">{txText}</span>
            : <span className="pa-quiet">No transcript text.</span>}
        </span>
      )}
    </span>
  );
}

/** Load an on-device resized thumbnail (or verified raster) via `vault.file(id, att, { width })`. */
function useThumbnailUrl(recordId: string, att: Attachment, targetWidth: number, enabled: boolean) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!enabled || !recordId || att.waiting || !att.path || att.kind !== "image" || att.type === "image/svg+xml" || (att.parts && att.parts > 1)) {
      setUrl(null);
      setFailed(false);
      return;
    }
    const readFile = host().vault?.file;
    if (typeof readFile !== "function") {
      setUrl(null);
      setFailed(true);
      return;
    }
    let cancelled = false;
    let objectUrl: string | null = null;
    setFailed(false);
    const dpr = typeof window !== "undefined" && Number.isFinite(window.devicePixelRatio) ? Math.min(2, Math.max(1, window.devicePixelRatio)) : 1;
    const width = Math.min(1600, Math.max(48, Math.round(targetWidth * dpr)));
    void readFile(recordId, att, { width }).then(
      (blob) => {
        if (cancelled) return;
        if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
          objectUrl = URL.createObjectURL(blob);
          setUrl(objectUrl);
        } else {
          setFailed(true);
        }
      },
      () => {
        if (!cancelled) setFailed(true);
      },
    );
    return () => {
      cancelled = true;
      if (objectUrl && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [recordId, att.path, att.kind, att.type, att.parts, targetWidth, enabled]);

  return { url, failed };
}

/** A picture attachment as a cover (a Card's `media`, level 24): the picture, or its name on a quiet tile when it isn't
 *  one or can't be read. Not a button: the card around it takes the tap. Not a part of its own (it isn't in PART_LEVEL). */
export function AttachmentCover({ of: att }: { of: Attachment }) {
  const raster = !att.waiting && att.kind === "image" && att.type !== "image/svg+xml" && !(att.parts && att.parts > 1);
  const { url } = useThumbnailUrl(att.recordId ?? "", att, 640, raster);
  const ratio = att.width && att.height ? `${att.width} / ${att.height}` : undefined;
  return url
    ? <img className="pa-card-cover" src={url} alt={att.name} width={att.width ?? undefined} height={att.height ?? undefined} style={ratio ? { aspectRatio: ratio } : undefined} />
    : <span className="pa-card-cover pa-card-cover-tile"><span className="pa-att-badge">{kindBadge(att.kind)}</span><span>{att.name}</span></span>;
}

/** Draws a single attachment for its `kind` (`"thumb" | "row" | "full"`). Tapping opens the shared Media Viewer. */
export function Attachment({
  of: attachment,
  as = "row",
  record,
  among,
  onPress,
  onRemove,
}: {
  of: Attachment;
  as?: "thumb" | "row" | "full";
  record?: string;
  among?: readonly Attachment[];
  onPress?: (attachment: Attachment) => void;
  onRemove?: (attachment: Attachment) => unknown;
}) {
  const recordId = record ?? attachment.recordId ?? "";
  const isWaiting = attachment.waiting === true;
  // what its badge says: true to why it hasn't gone (a sign-in that reads only, or ran out, holds it)
  const waitingSaid = attachment.waitingOn === "sign-in" ? "Sign in again to send" : "Waiting to send";
  const isRasterImage = !isWaiting && attachment.kind === "image" && attachment.type !== "image/svg+xml" && !(attachment.parts && attachment.parts > 1);
  const thumbWidth = as === "full" ? 960 : as === "thumb" ? 240 : 120;
  const { url, failed } = useThumbnailUrl(recordId, attachment, thumbWidth, isRasterImage);

  const open = () => {
    // a file waiting to send has no path yet: nothing to open or hand on
    if (isWaiting) return;
    if (onPress) {
      onPress(attachment);
      return;
    }
    const view = host().vault?.view;
    if (typeof view === "function" && recordId) {
      void view(recordId, attachment, among?.length ? { among } : undefined).catch((e: unknown) => {
        toast(e instanceof Error ? e.message : "Couldn't open file", { error: true });
      });
    }
  };

  if (attachment.kind === "audio" && as !== "thumb" && !isWaiting) {
    return (
      <div className={`pa-att-wrap pa-att-${as}`}>
        <Player of={attachment} record={recordId} />
        {onRemove && (
          <Button small kind="quiet" aria-label={`Remove ${attachment.name}`} onClick={() => void onRemove(attachment)}>Remove</Button>
        )}
      </div>
    );
  }

  const aspect = attachment.width && attachment.height ? `${attachment.width} / ${attachment.height}` : undefined;
  const txStatus = !isWaiting && attachment.kind === "audio" ? formatTranscribeStatus(attachment.transcribeStatus, attachment.transcribeProgress) : null;
  const meta = [txStatus, fmtSize(attachment.size), attachment.parts && attachment.parts > 1 ? `${attachment.parts} parts` : ""].filter(Boolean).join(" · ");

  if (as === "thumb" || (as === "full" && isRasterImage)) {
    return (
      <div className={`pa-att pa-att-${as}${isWaiting ? " pa-att-is-waiting" : ""}`}>
        <button
          type="button"
          className="pa-att-media-btn"
          aria-label={isWaiting ? `${attachment.name} (${waitingSaid})` : `View ${attachment.name}`}
          disabled={isWaiting}
          style={isWaiting ? undefined : as === "thumb" ? { aspectRatio: aspect ?? "1 / 1" } : aspect ? { aspectRatio: aspect } : undefined}
          onClick={open}
        >
          {isRasterImage ? (
            url ? (
              <img className="pa-att-img" src={url} alt={attachment.name} loading="lazy" />
            ) : (
              <span className="pa-att-placeholder">{failed ? attachment.name : "Loading…"}</span>
            )
          ) : (
            <span className="pa-att-tile">
              <span className="pa-att-badge">{kindBadge(attachment.kind)}</span>
              <span className="pa-att-tile-name">{attachment.name}</span>
              {meta && <span className="pa-att-meta">{meta}</span>}
              {isWaiting && <span className="pa-att-waiting" role="status">{waitingSaid}</span>}
            </span>
          )}
        </button>
        {onRemove && !isWaiting && (
          <Button small kind="quiet" aria-label={`Remove ${attachment.name}`} onClick={() => void onRemove(attachment)}>Remove</Button>
        )}
      </div>
    );
  }

  // Row presentation (default for PDFs, docs, videos, text, generic files, waiting files, or image rows)
  return (
    <div className={`pa-att pa-att-row${isWaiting ? " pa-att-is-waiting" : ""}`}>
      <button
        type="button"
        className="pa-att-row-btn"
        aria-label={isWaiting ? `${attachment.name} (${waitingSaid})` : `View ${attachment.name}`}
        disabled={isWaiting}
        onClick={open}
      >
        {isRasterImage && url ? (
          <img className="pa-att-row-thumb" src={url} alt="" loading="lazy" />
        ) : (
          <span className="pa-att-badge" aria-hidden="true">{kindBadge(attachment.kind)}</span>
        )}
        <span className="pa-att-row-info">
          <span className="pa-att-name">{attachment.name}</span>
          {meta && <span className="pa-att-meta">{meta}</span>}
        </span>
        {isWaiting && <span className="pa-att-waiting" role="status">{waitingSaid}</span>}
      </button>
      {onRemove && !isWaiting && (
        <Button small kind="quiet" aria-label={`Remove ${attachment.name}`} onClick={() => void onRemove(attachment)}>Remove</Button>
      )}
    </div>
  );
}

/** Lazy, aspect-sized photo/attachment grid; tapping any item opens the shared Media Viewer with `among={of}`. */
export function Gallery({
  of: attachments,
  record,
  columns,
  onPress,
  onRemove,
}: {
  of: readonly Attachment[];
  record?: string;
  columns?: number;
  onPress?: (attachment: Attachment) => void;
  onRemove?: (attachment: Attachment) => unknown;
}) {
  if (!attachments.length) return null;
  const style = columns && columns > 0
    ? { gridTemplateColumns: `repeat(${Math.min(6, Math.max(1, Math.round(columns)))}, minmax(0, 1fr))` }
    : undefined;
  // the viewer pages through the files that are there: one waiting to send has no path yet
  const sent = attachments.filter((a) => !a.waiting);
  return (
    <div className="pa-gallery" role="list" aria-label="Gallery" style={style}>
      {attachments.map((att) => (
        <div className="pa-gallery-item" role="listitem" key={att.queuedId ? `q:${att.queuedId}` : `${att.recordId ?? record ?? ""}:${att.path}`}>
          <Attachment of={att} as="thumb" record={record ?? att.recordId} among={sent} onPress={onPress} onRemove={onRemove} />
        </div>
      ))}
    </div>
  );
}

/** Picker / camera trigger calling unified `vault.attach` with live progress feedback (or handing files to `to`). */
export function Attach({
  to,
  accept,
  camera,
  multiple,
  onAttached,
  kind,
  small,
  disabled,
  children,
}: {
  to: string | ((files: (PickedFile | { name: string; type: string; bytes: ArrayBuffer })[]) => unknown);
  accept?: string;
  camera?: boolean;
  multiple?: boolean;
  onAttached?: (attached: Attachment[]) => void;
  kind?: "primary" | "plain" | "quiet";
  small?: boolean;
  disabled?: boolean;
  children?: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [progressText, setProgressText] = useState<string | null>(null);

  const label = children ?? (camera ? "Take photo" : "Attach");

  const run = async () => {
    if (busy || disabled) return;
    const pick = host().app?.pick;
    if (typeof pick !== "function") {
      toast("File picking isn't available here.", { error: true });
      return;
    }
    setBusy(true);
    setProgressText(null);
    const attached: Attachment[] = [];
    try {
      const picked = await pick({
        ...(accept ? { accept } : {}),
        ...(multiple ? { multiple: true } : {}),
        ...(camera ? { camera: true } : {}),
        bytes: false,
      });
      if (!Array.isArray(picked) || !picked.length) return;
      if (typeof to === "function") {
        await to(picked);
        return;
      }
      const attach = host().vault?.attach;
      if (typeof attach !== "function") {
        toast("Attaching files isn't available here.", { error: true });
        return;
      }
      for (let i = 0; i < picked.length; i++) {
        const item = picked[i];
        const prefix = picked.length > 1 ? `Attaching ${i + 1} of ${picked.length}…` : "Attaching…";
        setProgressText(prefix);
        const res = await attach(to, item, {
          onProgress: (p) => {
            if (p.size && p.size > 0) {
              const pct = Math.min(100, Math.round((p.sent / p.size) * 100));
              setProgressText(`${prefix} ${pct}%`);
            } else if (p.parts && p.parts > 0) {
              setProgressText(`${prefix} ${p.sent}/${p.parts}`);
            }
          },
        });
        attached.push(res);
      }
      notifyAttachmentsChanged(to);
      if (attached.some((a) => a.waiting)) {
        toast(attached.some((a) => a.waitingOn === "sign-in")
          ? "Kept on this device. It goes once you sign in again with write access."
          : "Kept on this device. It goes to your vault when it can be reached.");
      }
      onAttached?.(attached);
    } catch (e) {
      // the files that landed before one failed are on the record: the lists show them
      if (attached.length && typeof to === "string") {
        notifyAttachmentsChanged(to);
        onAttached?.(attached);
      }
      toast(e instanceof Error ? e.message : "Couldn't attach file", { error: true });
    } finally {
      setBusy(false);
      setProgressText(null);
    }
  };

  return (
    <span className="pa-attach">
      <Button kind={kind} small={small} busy={busy} disabled={disabled || busy} onClick={() => void run()}>
        {label}
      </Button>
      {progressText && <span className="pa-attach-progress" role="status">{progressText}</span>}
    </span>
  );
}

/** Renders all attachments on a record, automatically deduping any attachment already drawn inline by a `<Note id={record} />`
 *  on the same screen, with an optional `add` picker trigger. */
/** A recording sent in parts is one sound: its first part stands for it (its Player plays them all in order), with
 *  the parts' seconds added up when each says its own. A record may hold several (files.ts recordingRuns). */
function oneRowPerRecording(files: readonly Attachment[]): Attachment[] {
  const stand = new Map<Attachment, Attachment>();
  const hidden = new Set<Attachment>();
  for (const run of recordingRuns(files.filter((a) => a.kind === "audio"), (a) => a.segment)) {
    const total = run.every((a) => typeof a.seconds === "number") ? run.reduce((n, a) => n + a.seconds!, 0) : undefined;
    let first: Attachment = total !== undefined && run.length > 1 ? { ...run[0], seconds: total } : run[0];
    // a recording sent in parts: how many parts have their words, while any still waits for them
    // (every part still pending says nothing: a hub with no engine leaves them so)
    const done = run.filter((a) => a.transcribeStatus === "done").length;
    const waiting = run.filter((a) => a.transcribeStatus === "transcribing" || a.transcribeStatus === "pending").length;
    const failed = run.some((a) => a.transcribeStatus === "failed");
    // (none done yet and the hub working one in windows: its own count says more than "0 of 3")
    const windows = done === 0 ? run.find((a) => a.transcribeStatus === "transcribing" && a.transcribeProgress)?.transcribeProgress : undefined;
    if (run.length > 1 && waiting > 0 && (done > 0 || run.some((a) => a.transcribeStatus === "transcribing"))) {
      first = { ...first, transcribeStatus: "transcribing", transcribeProgress: windows ?? { done, of: run.length } };
    } else if (run.length > 1 && failed && waiting === 0) {
      // a part's words that won't come: said, not hidden behind the first part's own status
      first = { ...first, transcribeStatus: "failed" };
    }
    stand.set(run[0], first);
    for (const a of run.slice(1)) hidden.add(a);
  }
  return files.filter((a) => !hidden.has(a)).map((a) => stand.get(a) ?? a);
}

export function Attachments({
  record,
  add,
  onRemove,
}: {
  record: string;
  /** an Add file button under the files: `true`, or how it picks */
  add?: boolean | { accept?: string; camera?: boolean; multiple?: boolean; label?: ReactNode };
  onRemove?: (attachment: Attachment) => unknown;
}) {
  const [files, { ready, error, reload }] = useAttachments(record);
  const inlinePaths = useInlinePaths(record);

  const visible = useMemo(
    () => oneRowPerRecording(files).filter((a) => a.waiting || !inlinePaths.has(normPath(a.path))),
    [files, inlinePaths],
  );
  const images = useMemo(() => visible.filter((a) => a.kind === "image"), [visible]);
  const others = useMemo(() => visible.filter((a) => a.kind !== "image"), [visible]);
  const othersSent = useMemo(() => others.filter((a) => !a.waiting), [others]);

  const remove = onRemove ? async (a: Attachment) => { await onRemove(a); await reload(); } : undefined;
  const addOpts = typeof add === "object" && add !== null ? add : null;
  const showAdd = Boolean(add);

  if (!ready && !visible.length && !showAdd) return null;
  if (ready && !error && !visible.length && !showAdd) return null;

  return (
    <div className="pa-attachments" aria-label="Attachments">
      {error && !visible.some((a) => !a.waiting) ? (
        <p className="pa-att-meta" role="alert">Couldn't load attachments.</p>
      ) : null}
      {images.length > 0 && <Gallery of={images} record={record} onRemove={remove} />}
      {others.length > 0 && (
        <div className="pa-att-list">
          {others.map((att) => (
            <Attachment
              key={att.queuedId ? `q:${att.queuedId}` : `${record}:${att.path}`}
              of={att}
              as="row"
              record={record}
              among={othersSent}
              onRemove={remove}
            />
          ))}
        </div>
      )}
      {showAdd && (
        <div className="pa-att-add">
          <Attach
            to={record}
            small
            accept={addOpts?.accept}
            camera={addOpts?.camera}
            multiple={addOpts?.multiple ?? true}
          >
            {addOpts?.label ?? "Add file"}
          </Attach>
        </div>
      )}
    </div>
  );
}
