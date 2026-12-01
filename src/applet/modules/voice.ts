// voice module: the microphone, for an applet whose manifest says `reach: [voice]` and was allowed on its card
// (docs/design/KEYRING.md "Voice, files, links, storage"; docs/design/RECORDER.md). The applet never touches the
// microphone. Two ways to record:
//
// The quick one. During a tap the shell opens its own recorder at the foot of the screen, beside the frame (which
// still scrolls), recording at once (a running time, its shape, Send, Cancel), and on Send hands over the recording.
//   voice.record({max_s?})   → {bytes: ArrayBuffer, type: "audio/webm", duration: seconds} on Send, null on Cancel.
//                              max_s: 1 to 600 (10 minutes, the default)
//
// The long one (a talk, a meeting, an hour of thinking aloud). The device's recorder (shell/recorder) keeps it on this
// device as it is heard, in parts of ten minutes, with no length but the storage; on Android it goes on with the
// screen off. The applet draws the screen and says start, pause, stop; the shell shows its own line with the time and
// Stop on every screen meanwhile, so nothing records unseen. One recording at a time on the device, and an applet
// sees only the recordings it made.
//   voice.start({name?})     → (during a tap) the recording now going: {id, state, held, seconds, levels, background}
//   voice.pause() / resume() → the same, as it is now (null: none of its own is going)
//   voice.stop()             → the recording as kept ({id, name, started, seconds, parts, bytes, type, …}), null when
//                              nothing was heard
//   voice.now()              → the one going now, or null. Its changes come as the event `voice.live` (the same
//                              shape; `levels` only the new ones; null when it ends)
//   voice.recordings()       → the ones kept on this device, newest first. One that was cut off is there, `stopped:
//                              "recovered"`
//   voice.part(id, n)        → {bytes, type}: one part (ten minutes, about 2 MB), to play it
//   voice.rename(id, name), voice.remove(id)
// A recording reaches a vault with `vault.attachRecording` (modules/vault.ts): the shell sends it, part by part.
import { ContractError, ERROR_CODES, hasHidden, hasOnly, plain } from "../contract.ts";
import type { UniModule } from "../router.ts";
import { RECORD_MAX_S } from "../files.ts";

export type Recording = { bytes: ArrayBuffer; type: string; duration: number };
/** A long recording as an applet is told of it. `sent`: the record it was sent to, and how many parts are there. */
export type Kept = {
  id: string; name: string; started: number; seconds: number; parts: number; bytes: number; type: string;
  state: "recording" | "paused" | "done"; stopped?: "storage" | "mic" | "recovered"; gaps?: { at: number; why: string }[];
  sent?: { note: string; parts: number; done: boolean; transcribe: boolean };
};
/** The one going now. `background`: it goes on with the screen off (Android); else only while this page is in front. */
export type Going = { id: string; name: string; state: "recording" | "paused"; held: string; seconds: number; levels: number[]; background: boolean };
export type LongDeps = {
  /** Throws `notTapped()` (app.ts) without a tap. */
  start(name: string): Promise<Going>;
  pause(): Promise<Going | null>;
  resume(): Promise<Going | null>;
  stop(): Promise<Kept | null>;
  now(): Promise<Going | null>;
  recordings(): Promise<Kept[]>;
  part(id: string, n: number): Promise<{ bytes: ArrayBuffer; type: string }>;
  rename(id: string, name: string): Promise<void>;
  remove(id: string): Promise<void>;
};
export type VoiceDeps = {
  /** The shell's recorder: the recording on Send, null on Cancel. Throws `notTapped()` (app.ts) without a tap. */
  record(maxSeconds: number): Promise<Recording | null>;
  /** The long recorder, for this applet's own recordings. Absent: not offered here. */
  long?: LongDeps;
};

export const REC_ID = /^r[a-z0-9]{6,24}$/;
const NAME_MAX = 100;
const nameOk = (x: unknown): x is string => typeof x === "string" && x.length <= NAME_MAX && !hasHidden(x) && !/[\u0000-\u001f\u007f]/.test(x);

export function createVoiceModule(allowed: boolean, deps: VoiceDeps): UniModule {
  const granted = () => { if (!allowed) throw new ContractError(ERROR_CODES.notGranted); };
  const long = (): LongDeps => { if (!deps.long) throw new ContractError(ERROR_CODES.notGranted, "the long recorder isn't offered here"); return deps.long; };
  const none = (p: unknown) => { granted(); return plain(p) && hasOnly(p, []) ? { ok: true as const, value: null } : { ok: false as const }; };
  const one = (p: unknown) => { granted(); return plain(p) && hasOnly(p, ["id"]) && typeof p.id === "string" && REC_ID.test(p.id) ? { ok: true as const, value: p.id } : { ok: false as const }; };
  const said = (e: unknown) => (e instanceof ContractError ? e : new ContractError(ERROR_CODES.failed, e instanceof Error ? e.message.slice(0, 200) : typeof e === "string" ? e.slice(0, 200) : "the recorder failed"));
  const run = <T,>(f: () => Promise<T>) => f().catch((e: unknown) => { throw said(e); });
  return {
    namespace: "voice",
    methods: {
      record: {
        cap: null,
        validate: (p) => {
          granted();
          if (!plain(p) || !hasOnly(p, ["max_s"])) return { ok: false };
          const max = p.max_s === undefined ? RECORD_MAX_S : p.max_s;
          return Number.isInteger(max) && (max as number) >= 1 && (max as number) <= RECORD_MAX_S ? { ok: true, value: max as number } : { ok: false };
        },
        run: async (max: number) => deps.record(max),
      },
      start: {
        cap: null,
        validate: (p) => { granted(); return plain(p) && hasOnly(p, ["name"]) && (p.name === undefined || nameOk(p.name)) ? { ok: true, value: typeof p.name === "string" ? p.name.trim() : "" } : { ok: false }; },
        run: async (name: string) => run(() => long().start(name)),
      },
      pause: { cap: null, validate: none, run: async () => run(() => long().pause()) },
      resume: { cap: null, validate: none, run: async () => run(() => long().resume()) },
      stop: { cap: null, validate: none, run: async () => run(() => long().stop()) },
      now: { cap: null, validate: none, run: async () => run(() => long().now()) },
      recordings: { cap: null, validate: none, run: async () => run(() => long().recordings()) },
      part: {
        cap: null,
        validate: (p) => { granted(); return plain(p) && hasOnly(p, ["id", "n"]) && typeof p.id === "string" && REC_ID.test(p.id) && Number.isInteger(p.n) && (p.n as number) >= 0 && (p.n as number) < 1000 ? { ok: true, value: { id: p.id, n: p.n as number } } : { ok: false }; },
        run: async (v: { id: string; n: number }) => run(() => long().part(v.id, v.n)),
      },
      rename: {
        cap: null,
        validate: (p) => { granted(); return plain(p) && hasOnly(p, ["id", "name"]) && typeof p.id === "string" && REC_ID.test(p.id) && nameOk(p.name) ? { ok: true, value: { id: p.id, name: p.name.trim() } } : { ok: false }; },
        run: async (v: { id: string; name: string }) => { await run(() => long().rename(v.id, v.name)); return null; },
      },
      remove: { cap: null, validate: one, run: async (id: string) => { await run(() => long().remove(id)); return null; } },
    },
  };
}
