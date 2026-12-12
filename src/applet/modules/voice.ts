// voice module: the microphone, for an applet whose manifest says `reach: [voice]` and was allowed on its card
// (docs/design/KEYRING.md "Voice, files, links, storage"; docs/design/RECORDER.md). The applet never touches the
// microphone. Two ways to record:
//
// The quick one. During a tap the shell opens its own recorder at the foot of the screen, beside the frame (which
// still scrolls), recording at once (a running time, its shape, Send, Cancel), and on Send hands over the recording.
// It records on the device's own recorder (below), so it has no length of its own and on Android goes on with the
// screen off.
//   voice.record({max_s?})   → {bytes: ArrayBuffer, type, duration: seconds} on Send, null on Cancel. `bytes` is the whole
//                              of it; a long one also `parts`, the pieces it was kept in (for Buzz). max_s: the
//                              most it may be, if the applet wants one
//   voice.record({id})       → for a note made of it (the kit's Record with `note`): each time a part of it is whole,
//                              the event `voice.part` {id, recording, sealed}, so the applet sends it at once
//                              (vault.attachRecording) while it goes on. On Send, however short: {recording, type,
//                              duration, parts}, kept on the device for attachRecording until its vault has it (a
//                              refused send brings it back to its screen with Send again; then the event
//                              `voice.sent` {note, recording, type, duration} once it lands)
//
// The long one (a talk, a meeting, an hour of thinking aloud). The device's recorder (shell/recorder) keeps it on this
// device as it is heard, in parts, with no length but the storage; on Android it goes on with the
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
//   voice.part(id, n)        → {bytes, type}: one part (about 2 MB at the most), to play it
//   voice.rename(id, name), voice.remove(id)
// A recording reaches a vault with `vault.attachRecording` (modules/vault.ts): the shell sends it, part by part.
import { ContractError, ERROR_CODES, hasHidden, hasOnly, plain } from "../contract.ts";
import type { UniModule } from "../router.ts";

/** The most an applet may ask a recording to be: a day. (None asked: as long as the person records.) */
export const RECORD_MOST_S = 86_400;
/** What `voice.record` hands over on Send: `bytes` the whole of it; `parts`, a longer one's pieces. */
export type Recording = { bytes: ArrayBuffer; type: string; duration: number; parts?: ArrayBuffer[] };
/** A recording made for a note and longer than a part (`voice.record({id})`): kept on this device, for
 *  vault.attachRecording, which sends what wasn't sent while it was heard. */
export type RecordingKept = { recording: string; type: string; duration: number; parts: number };
/** A long recording as an applet is told of it. `sent`: the record it was sent to, and how many parts are there;
 *  `elsewhere`: that record is in another vault than the one the applet runs in now (Capture keeps one list for all). */
export type Kept = {
  id: string; name: string; started: number; seconds: number; parts: number; bytes: number; type: string;
  state: "recording" | "paused" | "done"; stopped?: "storage" | "mic" | "recovered"; gaps?: { at: number; why: string }[];
  sent?: { note: string; parts: number; done: boolean; transcribe: boolean; diarize?: boolean | "auto"; elsewhere?: true };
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
  /** A quick sheet's recording handed over for a note that couldn't be sent: its screen keeps it again. */
  unsent?(id: string): Promise<void>;
};
export type VoiceDeps = {
  /** The shell's recorder: the recording on Send, null on Cancel. Throws `notTapped()` (app.ts) without a tap.
   *  `maxSeconds`: null for none. `id`: it is for a note, told of each part as it is whole (event `voice.part`). */
  record(maxSeconds: number | null, id: string | null): Promise<Recording | RecordingKept | null>;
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
          if (!plain(p) || !hasOnly(p, ["max_s", "id"])) return { ok: false };
          const max = p.max_s === undefined ? null : p.max_s;
          if (max !== null && !(Number.isInteger(max) && (max as number) >= 1 && (max as number) <= RECORD_MOST_S)) return { ok: false };
          if (p.id !== undefined && !(typeof p.id === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(p.id))) return { ok: false };
          return { ok: true, value: { max: max as number | null, id: typeof p.id === "string" ? p.id : null } };
        },
        run: async (v: { max: number | null; id: string | null }) => deps.record(v.max, v.id),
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
      unsent: { cap: null, validate: one, run: async (id: string) => { await run(async () => { await long().unsent?.(id); }); return null; } },
    },
  };
}
