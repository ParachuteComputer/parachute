// Whether a vault can transcribe, in one vocabulary, and how far a long recording's words have got (T-701 A1a).
//
// What hubs send in `GET /api/vault` → `transcription` (checked against parachute-core, 12-12):
//   - core 0.8 / 0.9.0, self-host: `{ enabled, provider? }`, provider one of whisper-cpp, transcribe-cpp,
//     parakeet-mlx, onnx-asr (local engines) or scribe-http (a remote one);
//   - core 0.9.1+: `{ enabled, provider?: "local" | "http", long_audio? }`; `enabled: false` covers off, no engine
//     installed and a broken engine alike;
//   - Cloud: `{ enabled, minutes_remaining }` (its own landing; its `/api/vault` carries none); Workers AI is `workers-ai`;
//   - older hubs: no `transcription` at all. That is "unknown", never "off".
// The newer readiness fields the design adds (`available`, `reason`, `hint`) are read when a hub sends them.
// A hub that can't transcribe still takes the recording. The app asks for words (`askTranscribe`) only when the hub
// can, or doesn't say: asked of one that can't, the note would wait for words that never come.

export type TranscriptionProvider = "local" | "http" | "cloud" | "off";
export type TranscriptionState = "ready" | "off" | "broken" | "unknown";
export type TranscribeStatus = "pending" | "transcribing" | "done" | "failed" | "skipped";
export type DiarizeOption = boolean | "auto";
export const isDiarizeOption = (v: unknown): v is DiarizeOption => typeof v === "boolean" || v === "auto";
/** The speakers hint on a sound's attach (core C6 `transcription: { diarize }`): nothing at all when none was given,
 *  so a hub before it sees the request it always saw. Never held back for a hub that can't transcribe or doesn't say
 *  it separates speakers: core marks it wanted, and another engine can write the turns in later. A picture or a
 *  document gets none: it has no speakers. */
export const diarizeHint = (d: unknown, mimeType: string): { transcription?: { diarize: DiarizeOption } } =>
  (isDiarizeOption(d) && /^(audio|video)\//i.test(mimeType) ? { transcription: { diarize: d } } : {});
export interface TranscribeProgress { done: number; of: number }

export interface TranscriptionReadiness {
  state: TranscriptionState;
  /** `local` | `http` | `cloud` | `off`, or null when the hub doesn't say. */
  provider: TranscriptionProvider | null;
  /** Plain words for the provider ("On this device", "Remote server", "Cloud", "Off"), never an engine's own name. */
  providerLabel: string | null;
  /** The hub's reason when it can't (`off`, `missing_provider`, `engine_broken`), or null. */
  reason: string | null;
  /** The hub's own fix, when it gives one and transcription is off or broken. */
  hint: string | null;
  /** The hub transcribes a long recording itself, window by window. */
  longAudio: boolean;
  /** Ask the hub for words with a recording (`transcribe: true`): it can, or doesn't say. */
  askTranscribe: boolean;
  /** Whether the hub itself can separate speakers (`GET /api/vault` → `transcription.diarize`), when advertised. Informational only. */
  diarize?: boolean;
}

/** What an applet reads in `GET /api/vault` → `transcription` (the shell's own answer, already in this vocabulary). */
export interface VaultTranscriptionInfo {
  state: TranscriptionState;
  enabled: boolean;
  provider: TranscriptionProvider | null;
  provider_label: string | null;
  reason: string | null;
  hint: string | null;
  long_audio: boolean;
  ask_transcribe: boolean;
  /** Whether the hub itself can separate speakers, when advertised by `GET /api/vault`. Informational only. */
  diarize?: boolean;
  /** The line to show before recording when it can't transcribe; null when it can or isn't known. */
  notice: string | null;
}

const PROVIDERS: Record<string, TranscriptionProvider> = {
  local: "local", "whisper-cpp": "local", "transcribe-cpp": "local", "parakeet-mlx": "local", "onnx-asr": "local",
  http: "http", "scribe-http": "http",
  cloud: "cloud", "workers-ai": "cloud",
  off: "off",
};
const LABELS: Record<TranscriptionProvider, string> = { local: "On this device", http: "Remote server", cloud: "Cloud", off: "Off" };
const BROKEN = new Set(["engine_broken"]);
const STATUSES = new Set<TranscribeStatus>(["pending", "transcribing", "done", "failed", "skipped"]);
const isPlain = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

/** A provider name, new or legacy, in the one vocabulary; null when it isn't one we know. */
export function normalizeTranscriptionProvider(raw: unknown): TranscriptionProvider | null {
  return typeof raw === "string" ? PROVIDERS[raw.trim().toLowerCase()] ?? null : null;
}

/** Plain words for a provider name; an unknown one is "Transcription service", never its raw name. */
export function transcriptionProviderLabel(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const p = normalizeTranscriptionProvider(raw);
  return p ? LABELS[p] : "Transcription service";
}

export const UNKNOWN_READINESS: TranscriptionReadiness = Object.freeze({
  state: "unknown", provider: null, providerLabel: null, reason: null, hint: null, longAudio: false, askTranscribe: true,
});

const cleanHint = (raw: unknown): string | null => {
  if (typeof raw !== "string") return null;
  const s = raw.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 240);
  return s || null;
};

/** Readiness from a `GET /api/vault` body: its `transcription`. Missing fields read as unknown. */
export function parseTranscriptionCapability(body: unknown): TranscriptionReadiness {
  const t = isPlain(body) ? body.transcription : null;
  if (!isPlain(t)) return UNKNOWN_READINESS;
  const provider = normalizeTranscriptionProvider(t.provider) ?? (typeof t.minutes_remaining === "number" ? "cloud" : null);
  // core and cloud say why in one word (`state`: ready, off, unavailable): `off` is the owner's choice, said as "Off"
  // (T-700 R2), not as "can't transcribe right now"; `unavailable`, an engine meant to run that isn't. (The shell's own
  // answer to an applet says `state: off` for both, with its `reason`: that reason is the word.)
  const reason = typeof t.reason === "string" && t.reason.trim() ? t.reason.trim().toLowerCase() : t.state === "off" && !("reason" in t) ? "off" : null;

  let state: TranscriptionState;
  if (t.state === "broken" || (reason && BROKEN.has(reason))) state = "broken";
  else if (t.available === true || t.state === "ready") state = "ready";
  else if (t.available === false || t.state === "off" || t.state === "unavailable" || t.enabled === false || provider === "off" || reason) state = "off";
  else if (t.enabled === true || provider) state = "ready";
  else return UNKNOWN_READINESS;

  const ask = typeof t.ask_transcribe === "boolean" ? t.ask_transcribe : state === "ready";
  const down = state === "off" || state === "broken";
  const diarize = typeof t.diarize === "boolean" ? t.diarize : undefined;
  return {
    state,
    provider,
    providerLabel: provider ? LABELS[provider] : transcriptionProviderLabel(t.provider),
    reason,
    hint: down ? [t.hint, t.fix_hint, t.fix_command].map(cleanHint).find((h) => h !== null) ?? null : null,
    longAudio: t.long_audio === true,
    askTranscribe: ask,
    ...(diarize !== undefined ? { diarize } : {}),
  };
}

/** The line to show before recording when the vault can't transcribe; null when it can or it isn't known. */
export function transcriptionNotice(r: TranscriptionReadiness | null | undefined): string | null {
  if (!r || (r.state !== "off" && r.state !== "broken")) return null;
  const first = r.state === "broken" ? "Transcription isn't working on this Parachute."
    : r.reason || r.provider === "off" ? "Transcription is off on this Parachute."
    : "This Parachute can't transcribe right now.";
  return [first, "Recordings are still saved.", r.hint].filter(Boolean).join(" ");
}

/** A short status for Settings: "On this device", "Off", "Not working"; null when unknown. */
export function transcriptionStatusLabel(r: TranscriptionReadiness | null | undefined): string | null {
  if (!r || r.state === "unknown") return null;
  if (r.state === "broken") return "Not working";
  if (r.state === "off") return r.reason || r.provider === "off" ? "Off" : "Not available";
  return r.providerLabel ?? "On";
}

/** The shell's answer to an applet's `GET /api/vault` → `transcription`. */
export function toVaultTranscriptionInfo(r: TranscriptionReadiness): VaultTranscriptionInfo {
  return {
    state: r.state,
    enabled: r.state === "ready",
    provider: r.provider,
    provider_label: r.providerLabel,
    reason: r.reason,
    hint: r.hint,
    long_audio: r.longAudio,
    ask_transcribe: r.askTranscribe,
    ...(typeof r.diarize === "boolean" ? { diarize: r.diarize } : {}),
    notice: transcriptionNotice(r),
  };
}

/** An attachment's `transcribe_status`, or null. */
export function parseTranscribeStatus(raw: unknown): TranscribeStatus | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim().toLowerCase() as TranscribeStatus;
  return STATUSES.has(s) ? s : null;
}

/** An attachment's `transcribe_progress: { done, of }`, or null. */
export function parseTranscribeProgress(raw: unknown): TranscribeProgress | null {
  if (!isPlain(raw) || typeof raw.done !== "number" || typeof raw.of !== "number") return null;
  if (!Number.isFinite(raw.done) || !Number.isFinite(raw.of)) return null;
  const of = Math.floor(raw.of);
  if (of <= 0) return null;
  return { done: Math.min(of, Math.max(0, Math.floor(raw.done))), of };
}

/** The line for a sound whose words are coming: "Transcribing 4 of 9…", "Transcribing…", "Transcription failed". A bare
 *  `pending` says nothing: on a hub with no engine it can stay pending, and the note's own line already says it waits. */
export function formatTranscribeStatus(status: unknown, progress: unknown): string | null {
  const s = parseTranscribeStatus(status);
  const p = parseTranscribeProgress(progress);
  if (p && (s === "transcribing" || s === "pending" || !s)) return `Transcribing ${p.done} of ${p.of}…`;
  if (s === "transcribing") return "Transcribing…";
  if (s === "failed") return "Transcription failed";
  return null;
}

// ── What this session knows per vault: filled from the `GET /api/vault` shape.ts already makes (no extra calls).
// Not kept on the device: a hub fixed since must not be taken as off after a reload. Each applet open reads it again
// behind the answer (vaultDeps). ──

const known = new Map<string, TranscriptionReadiness>();
const listeners = new Set<() => void>();
const notify = () => { for (const cb of listeners) { try { cb(); } catch { /* the listener's own trouble */ } } };

/** Keep what a `GET /api/vault` body says (`vaultApi`: the vault's `…/api`). */
export function noteVaultTranscription(vaultApi: string, body: unknown): TranscriptionReadiness {
  const r = parseTranscriptionCapability(body);
  const was = known.get(vaultApi);
  known.set(vaultApi, r);
  if (!was || JSON.stringify(was) !== JSON.stringify(r)) notify();
  return r;
}

/** What this session knows of a vault's transcription, without asking it. */
export const transcriptionKnown = (vaultApi: string): TranscriptionReadiness | null => known.get(vaultApi) ?? null;

/** Whether a vault transcribes long audio itself (`long_audio: true`, core 0.9.1+), so a long recording goes to it as
 *  one stitched file: what this session knows, else read once (`read`, its `GET /api/vault`), waited for `ms` at most.
 *  A hub that answers without the flag, refuses the read or answers something else says no. One out of reach
 *  (offline, no answer in time, a sign-in to renew, a hub restarting) throws: the send tries again (send.ts asks in
 *  its stepper), not sending part by part to a hub that would take it whole. */
export async function vaultLongAudio(vaultApi: string, read: () => Promise<unknown>, ms = 15000): Promise<boolean> {
  const hit = known.get(vaultApi);
  if (hit) return hit.longAudio;
  if (typeof navigator !== "undefined" && navigator.onLine === false) throw new Error("offline");
  let t: ReturnType<typeof setTimeout> | undefined;
  try {
    const body = await Promise.race([read(), new Promise<never>((_, no) => { t = setTimeout(() => no(Object.assign(new Error("the vault timed out"), { status: 408 })), ms); })]);
    return noteVaultTranscription(vaultApi, body).longAudio;
  } catch (e) {
    // (the status as applet/upload.ts statusOf reads it). Out of reach (no answer, a sign-in to renew, too many, a hub
    // restarting) is tried again; any other answer (refused, not JSON: a door's page) doesn't say, so part by part
    const st = (e as { status?: unknown } | null)?.status;
    const s = typeof st === "number" ? st : Number(/\bfailed \((\d{3})\)/.exec(String((e as Error)?.message ?? ""))?.[1] ?? 0);
    const away = s === 401 || s === 408 || s === 429 || (s >= 500 && s !== 501 && s !== 505)
      || (s === 0 && /failed to fetch|network|unreachable|offline|timed? ?out|load failed|econn|aborted/i.test(`${(e as Error)?.name ?? ""} ${(e as Error)?.message ?? e}`));
    if (away) throw e;
    return false;
  } finally {
    clearTimeout(t);
  }
}

export function subscribeTranscription(cb: () => void): () => void {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

/** Forget it all (tests, and with shape.ts's own forgetting). */
export function forgetTranscriptions(): void {
  known.clear();
  notify();
}

/** Forget one vault's (or its hub's) transcription readiness. */
export function forgetVaultTranscription(vaultApi: string, origin: string, isLastVaultOnHub: boolean): void {
  const match = (k: string) => k === vaultApi || (isLastVaultOnHub && (k === origin || k.startsWith(`${origin}/`)));
  let changed = false;
  for (const k of [...known.keys()]) if (match(k)) { known.delete(k); changed = true; }
  if (changed) notify();
}
