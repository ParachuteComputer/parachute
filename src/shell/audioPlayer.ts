// App-owned shell audio playback controller (T-684 Phase 1 Slice 2).
// Enforces strictly ONE sound playing at a time across the entire app, fetches verified audio bytes
// through the shell's media cache (removing the 1 MiB applet-byte cap), supports sequential playback
// of multi-part `segment_index` recordings as a single logical track, and exposes reactive state for
// both `<Player>` inside applets and the shell's persistent PlayingLine mini-bar.
import { useSyncExternalStore } from "react";
import { audioMagicType, listedPath } from "../applet/files";
import { bytesToDataUrl } from "./mediaViewerState";

export interface AudioSegment {
  path: string;
  fetchBytes: () => Promise<{ type: string; bytes: ArrayBuffer }>;
}

export interface AudioTrackRequest {
  key: string;
  vault: string;
  recordId: string;
  path: string;
  name: string;
  originSubject?: string;
  durationHint?: number;
  segments: readonly AudioSegment[];
}

export interface AudioActiveState {
  key: string;
  vault: string;
  recordId: string;
  path: string;
  name: string;
  originSubject?: string;
  status: "loading" | "playing" | "paused" | "ended" | "error";
  currentTime: number;
  duration: number;
  segmentIndex: number;
  segmentCount: number;
  error?: string;
}

export interface AudioState {
  active: AudioActiveState | null;
}

/** Minimal HTMLAudioElement surface so unit tests in jsdom can inject a mock audio adapter cleanly. */
export interface AudioElementLike {
  src: string;
  currentTime: number;
  readonly duration: number;
  readonly paused: boolean;
  play(): Promise<void> | void;
  pause(): void;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

export type AudioElementFactory = () => AudioElementLike;

/** Verify playable audio container by leading magic bytes (WebM, Ogg, MP3, M4A/MP4, WAV, FLAC).
 *  Refuses HTML, SVG, scripts, or arbitrary non-audio bytes. */
export function playableAudioMagicType(bytes: ArrayBuffer | Uint8Array): string | null {
  const core = audioMagicType(bytes);
  if (core) return core;
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x41 && b[10] === 0x56 && b[11] === 0x45) return "audio/wav";
  if (b.length >= 4 && b[0] === 0x66 && b[1] === 0x4c && b[2] === 0x61 && b[3] === 0x43) return "audio/flac";
  return null;
}

/** Extract `segment_index` from a raw hub attachment row (top-level or inside `metadata`), or null. */
export function segmentIndexOf(raw: unknown): number | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const meta = o.metadata && typeof o.metadata === "object" ? (o.metadata as Record<string, unknown>) : null;
  const v = o.segment_index ?? o.segmentIndex ?? meta?.segment_index ?? meta?.segmentIndex;
  return typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null;
}

/** Order multi-part `segment_index` audio attachments belonging to the same recording sequentially.
 *  If `wantPath` is not part of a segmented recording, returns `[wantPath]`. */
export function audioSegmentPaths(wantPath: string, rawList: readonly unknown[]): string[] {
  const target = rawList.find((a) => a && typeof a === "object" && (a as Record<string, unknown>).path === wantPath);
  if (!target || segmentIndexOf(target) === null) return [wantPath];
  const parts: { path: string; index: number }[] = [];
  for (const row of rawList) {
    if (!row || typeof row !== "object") continue;
    const o = row as Record<string, unknown>;
    const idx = segmentIndexOf(o);
    if (idx === null || typeof o.path !== "string") continue;
    const sp = listedPath(o.path);
    if (!sp) continue;
    parts.push({ path: sp, index: idx });
  }
  if (!parts.length) return [wantPath];
  parts.sort((a, b) => a.index - b.index);
  // Deduplicate identical indices/paths while preserving order
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const p of parts) {
    if (!seen.has(p.path)) {
      seen.add(p.path);
      ordered.push(p.path);
    }
  }
  return ordered.includes(wantPath) ? ordered : [wantPath];
}

const defaultAudioFactory: AudioElementFactory = () => {
  if (typeof Audio === "function") return new Audio();
  if (typeof document !== "undefined" && typeof document.createElement === "function") {
    return document.createElement("audio");
  }
  throw new Error("Audio playback is not available in this environment");
};

export interface ShellAudioController {
  getSnapshot(): AudioState;
  subscribe(listener: () => void): () => void;
  play(req: AudioTrackRequest): Promise<void>;
  pause(): void;
  resume(): Promise<void>;
  toggle(req: AudioTrackRequest): Promise<void>;
  seek(seconds: number): Promise<void>;
  stop(): void;
  stopForVault(vault: string): void;
}

export function createShellAudioController(createAudio: AudioElementFactory = defaultAudioFactory): ShellAudioController {
  let state: AudioState = { active: null };
  const listeners = new Set<() => void>();
  let seq = 0;
  let currentReq: AudioTrackRequest | null = null;
  let currentEl: AudioElementLike | null = null;
  // one element for every sound and every part of one: a webview that let it play once (a tap) lets it play the next
  // part too, where a new element, started from the last one's end, may be refused
  let shared: AudioElementLike | null = null;
  let detachEl: (() => void) | null = null;
  let segmentDurations: number[] = [];

  const emit = () => {
    for (const l of listeners) l();
  };

  const setActive = (next: AudioActiveState | null) => {
    state = { active: next };
    emit();
  };

  /** `release`: let the sound's bytes go (stop); between parts the next `src` replaces them (an empty src would
   *  answer with an error event, heard by the next part's listeners). */
  const cleanupEl = (release = false) => {
    if (detachEl) {
      detachEl();
      detachEl = null;
    }
    if (currentEl) {
      try { currentEl.pause(); } catch { /* ignore */ }
      if (release) { try { currentEl.src = ""; } catch { /* ignore */ } }
      currentEl = null;
    }
  };

  const priorOffset = (segIdx: number): number => {
    let sum = 0;
    for (let i = 0; i < segIdx; i++) sum += segmentDurations[i] || 0;
    return sum;
  };

  const totalDuration = (fallback: number): number => {
    const known = segmentDurations.reduce((a, b) => a + (Number.isFinite(b) && b > 0 ? b : 0), 0);
    return Math.max(known, fallback || 0);
  };

  const loadAndPlaySegment = async (runId: number, req: AudioTrackRequest, segIdx: number, seekInSegment = 0): Promise<void> => {
    const seg = req.segments[segIdx];
    if (!seg) return;
    cleanupEl();
    setActive({
      key: req.key,
      vault: req.vault,
      recordId: req.recordId,
      path: req.path,
      name: req.name,
      originSubject: req.originSubject,
      status: "loading",
      currentTime: priorOffset(segIdx) + seekInSegment,
      duration: totalDuration(req.durationHint ?? 0),
      segmentIndex: segIdx,
      segmentCount: req.segments.length,
    });

    let bytes: ArrayBuffer;
    try {
      const fetched = await seg.fetchBytes();
      bytes = fetched.bytes;
    } catch (e) {
      if (runId !== seq) return;
      setActive({
        key: req.key,
        vault: req.vault,
        recordId: req.recordId,
        path: req.path,
        name: req.name,
        originSubject: req.originSubject,
        status: "error",
        currentTime: priorOffset(segIdx),
        duration: totalDuration(req.durationHint ?? 0),
        segmentIndex: segIdx,
        segmentCount: req.segments.length,
        error: e instanceof Error ? e.message : "Couldn't load audio",
      });
      return;
    }

    if (runId !== seq) return;
    const verified = playableAudioMagicType(bytes);
    if (!verified) {
      setActive({
        key: req.key,
        vault: req.vault,
        recordId: req.recordId,
        path: req.path,
        name: req.name,
        originSubject: req.originSubject,
        status: "error",
        currentTime: priorOffset(segIdx),
        duration: totalDuration(req.durationHint ?? 0),
        segmentIndex: segIdx,
        segmentCount: req.segments.length,
        error: "Unsupported or invalid audio file",
      });
      return;
    }

    let el: AudioElementLike;
    try {
      el = shared ?? (shared = createAudio());
    } catch (e) {
      if (runId !== seq) return;
      setActive({
        key: req.key,
        vault: req.vault,
        recordId: req.recordId,
        path: req.path,
        name: req.name,
        originSubject: req.originSubject,
        status: "error",
        currentTime: priorOffset(segIdx),
        duration: totalDuration(req.durationHint ?? 0),
        segmentIndex: segIdx,
        segmentCount: req.segments.length,
        error: e instanceof Error ? e.message : "Audio playback unavailable",
      });
      return;
    }

    currentEl = el;
    const onLoadedMetadata = () => {
      if (runId !== seq || currentEl !== el) return;
      if (Number.isFinite(el.duration) && el.duration > 0) segmentDurations[segIdx] = el.duration;
      if (seekInSegment > 0) {
        try { el.currentTime = Math.min(seekInSegment, Number.isFinite(el.duration) ? el.duration : seekInSegment); } catch { /* ignore */ }
      }
      if (state.active) {
        setActive({
          ...state.active,
          duration: totalDuration(req.durationHint ?? 0),
          currentTime: priorOffset(segIdx) + (Number.isFinite(el.currentTime) ? el.currentTime : 0),
        });
      }
    };
    const onTimeUpdate = () => {
      if (runId !== seq || currentEl !== el || !state.active) return;
      if (Number.isFinite(el.duration) && el.duration > 0) segmentDurations[segIdx] = el.duration;
      const cur = priorOffset(segIdx) + (Number.isFinite(el.currentTime) ? el.currentTime : 0);
      setActive({
        ...state.active,
        currentTime: cur,
        duration: Math.max(totalDuration(req.durationHint ?? 0), cur),
      });
    };
    const onPlay = () => {
      if (runId !== seq || currentEl !== el || !state.active) return;
      setActive({ ...state.active, status: "playing", error: undefined });
    };
    const onPause = () => {
      if (runId !== seq || currentEl !== el || !state.active) return;
      if (state.active.status === "playing") {
        setActive({ ...state.active, status: "paused" });
      }
    };
    const onEnded = () => {
      if (runId !== seq || currentEl !== el) return;
      if (Number.isFinite(el.duration) && el.duration > 0) segmentDurations[segIdx] = el.duration;
      else if (Number.isFinite(el.currentTime) && el.currentTime > 0) segmentDurations[segIdx] = el.currentTime;
      if (segIdx + 1 < req.segments.length) {
        void loadAndPlaySegment(runId, req, segIdx + 1, 0);
      } else if (state.active) {
        const dur = Math.max(totalDuration(req.durationHint ?? 0), priorOffset(segIdx) + (segmentDurations[segIdx] || 0));
        setActive({ ...state.active, status: "ended", currentTime: dur, duration: dur });
      }
    };
    const onError = () => {
      if (runId !== seq || currentEl !== el || !state.active) return;
      setActive({ ...state.active, status: "error", error: "Couldn't play this audio file" });
    };

    el.addEventListener("loadedmetadata", onLoadedMetadata);
    el.addEventListener("timeupdate", onTimeUpdate);
    el.addEventListener("play", onPlay);
    el.addEventListener("pause", onPause);
    el.addEventListener("ended", onEnded);
    el.addEventListener("error", onError);
    detachEl = () => {
      el.removeEventListener("loadedmetadata", onLoadedMetadata);
      el.removeEventListener("timeupdate", onTimeUpdate);
      el.removeEventListener("play", onPlay);
      el.removeEventListener("pause", onPause);
      el.removeEventListener("ended", onEnded);
      el.removeEventListener("error", onError);
    };

    el.src = bytesToDataUrl(bytes, verified);
    if (seekInSegment > 0) {
      try { el.currentTime = seekInSegment; } catch { /* will retry on loadedmetadata */ }
    }

    try {
      const p = el.play();
      if (p && typeof p.then === "function") await p;
      if (runId !== seq) return;
      if (state.active && state.active.status === "loading") {
        setActive({ ...state.active, status: "playing", error: undefined });
      }
    } catch (e) {
      if (runId !== seq) return;
      if (state.active) {
        setActive({
          ...state.active,
          status: "error",
          error: e instanceof Error ? e.message : "Playback was blocked",
        });
      }
    }
  };

  const play = async (req: AudioTrackRequest): Promise<void> => {
    const runId = ++seq;
    currentReq = req;
    segmentDurations = new Array(req.segments.length).fill(0);
    await loadAndPlaySegment(runId, req, 0, 0);
  };

  const pause = (): void => {
    if (!currentEl || !state.active) return;
    if (state.active.status !== "playing") return;
    try { currentEl.pause(); } catch { /* ignore */ }
    setActive({ ...state.active, status: "paused" });
  };

  const resume = async (): Promise<void> => {
    if (!state.active || !currentReq) return;
    if (state.active.status === "ended" || state.active.status === "error") {
      await play(currentReq);
      return;
    }
    if (!currentEl) {
      await play(currentReq);
      return;
    }
    const runId = seq;
    try {
      const p = currentEl.play();
      if (p && typeof p.then === "function") await p;
      if (runId === seq && state.active) setActive({ ...state.active, status: "playing", error: undefined });
    } catch (e) {
      if (runId === seq && state.active) {
        setActive({ ...state.active, status: "error", error: e instanceof Error ? e.message : "Playback was blocked" });
      }
    }
  };

  const toggle = async (req: AudioTrackRequest): Promise<void> => {
    if (state.active && state.active.key === req.key) {
      if (state.active.status === "playing") { pause(); return; }
      if (state.active.status === "paused") { await resume(); return; }
    }
    await play(req);
  };

  const seek = async (seconds: number): Promise<void> => {
    if (!state.active || !currentReq || !Number.isFinite(seconds)) return;
    const target = Math.max(0, Math.min(seconds, state.active.duration || seconds));
    if (currentReq.segments.length <= 1) {
      if (currentEl) {
        try { currentEl.currentTime = target; } catch { /* ignore */ }
      }
      setActive({ ...state.active, currentTime: target });
      return;
    }
    // Multi-segment seek: locate the segment whose cumulative span contains `target`
    let acc = 0;
    let targetSeg = state.active.segmentIndex;
    let localTime = target - priorOffset(targetSeg);
    for (let i = 0; i < currentReq.segments.length; i++) {
      const d = segmentDurations[i] || 0;
      if (d > 0 && target <= acc + d) {
        targetSeg = i;
        localTime = Math.max(0, target - acc);
        break;
      }
      acc += d;
    }
    if (targetSeg === state.active.segmentIndex && currentEl) {
      try { currentEl.currentTime = Math.max(0, localTime); } catch { /* ignore */ }
      setActive({ ...state.active, currentTime: target });
    } else {
      const wasPlaying = state.active.status === "playing";
      const runId = ++seq;
      await loadAndPlaySegment(runId, currentReq, targetSeg, Math.max(0, localTime));
      if (!wasPlaying && runId === seq) pause();
    }
  };

  const stop = (): void => {
    seq++;
    cleanupEl(true);
    currentReq = null;
    segmentDurations = [];
    if (state.active !== null) setActive(null);
  };

  const stopForVault = (vault: string): void => {
    if (state.active?.vault === vault) stop();
  };

  return {
    getSnapshot: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    play,
    pause,
    resume,
    toggle,
    seek,
    stop,
    stopForVault,
  };
}

/** Singleton app-owned audio player shared across all applets, the Media Viewer, and PlayingLine. */
export const shellAudio: ShellAudioController = createShellAudioController();

export function useAudioPlayer(): AudioState {
  return useSyncExternalStore(shellAudio.subscribe, shellAudio.getSnapshot);
}

// Track which applet subject is currently in front so PlayingLine shows when the originating applet hides/switches.
let frontSubject: string | null = null;
const frontListeners = new Set<() => void>();

export function setAudioFront(subject: string | null): void {
  if (frontSubject === subject) return;
  frontSubject = subject;
  for (const l of frontListeners) l();
}

export function useAudioFront(): string | null {
  return useSyncExternalStore(
    (cb) => {
      frontListeners.add(cb);
      return () => { frontListeners.delete(cb); };
    },
    () => frontSubject,
  );
}
