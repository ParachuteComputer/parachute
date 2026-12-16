// The long recorder (docs/design/RECORDER.md): what the shell asks of whatever records on this device. Two do:
// native.ts (Android 10+: a foreground service, files in the app's own folder) and web.ts (everywhere else: the page's
// MediaRecorder, every second written to IndexedDB). Both keep a recording in parts of at most ten minutes, each a whole
// file that plays alone, and both keep what was heard when a recording is cut off (the recorder killed, the page gone).
// The parts are this device's own detail: nothing a person sees says how long one is.

import { isDiarizeOption, type DiarizeOption } from "../../vault/transcription";

/** At most ten minutes a part: what one transcription call takes (core's `segment_index`). */
export const PART_S = 600;
/** A part ends at the first quiet moment in its last half minute (else at PART_S): each part is transcribed by
 *  itself, so an edge in a pause never cuts a word in two. */
export const QUIET_S = 30;
/** How loud (the meter's 0 to 1) a tenth of a second may be and still count as a pause between words. */
export const QUIET_LEVEL = 0.12;

/** A part's length in seconds: PART_S, or in the end-to-end tests' build a few seconds (`localStorage`
 *  "parachute.e2e.partSeconds"), so a long recording's parts can be watched in a minute. */
export function partSeconds(): number {
  if (import.meta.env?.VITE_E2E_SIGNER !== "1") return PART_S;
  try { const n = Number(globalThis.localStorage?.getItem("parachute.e2e.partSeconds")); return Number.isInteger(n) && n >= 4 && n <= PART_S ? n : PART_S; } catch { return PART_S; }
}
export const NAME_MAX = 100;

/** Where a recording was sent: the record it is on, and which parts are there (their stored paths, in order). */
export type Sent = { vault: string; note: string; parts: string[]; transcribe: boolean; diarize?: DiarizeOption; done: boolean;
  /** The next part's stored path, noted once it was uploaded and before it was attached to the record. */
  stored?: string;
  /** How many parts' places ("_Transcript pending (part n)._") were written into the record: never written again,
   *  since the hub puts each part's words where its place was (and the person may have edited them since). */
  marked?: number;
  /** Sent as one file whole, its words asked with no part number (one part, or stitched whole on a `long_audio` hub). */
  single?: boolean;
  /** To go as one stitched file (`whole()`, a hub that transcribes long audio itself), decided while it recorded;
   *  false: the hub refused the stitched file for its size, so it goes part by part. */
  stitch?: boolean;
  /** Sent as one stitched file: how many parts it held. */
  of?: number;
  /** The whole recording as one file, once stored (its path), and whether it is on the record. The parts are only how
   *  its words came while it was recorded: once they are in, the parts are taken off the record (tidy.ts). */
  whole?: string; wholeOn?: boolean };

/** A recording kept on this device. */
export type Rec = {
  id: string;
  name: string;
  /** When it began, epoch ms. */
  started: number;
  seconds: number;
  parts: number;
  bytes: number;
  /** Each part's type: "audio/ogg" (Android), "audio/webm" or "audio/mp4" (a browser's own). */
  type: string;
  state: "recording" | "paused" | "done";
  /** While it records: how many parts are whole on the device (each can be read and sent); absent, all but the last. */
  sealed?: number;
  /** Why it ended, when not by Stop: the storage ran out, the microphone went, or it was cut off (the recorder killed, the page gone) and recovered. */
  stopped?: "storage" | "mic" | "recovered";
  /** Stretches left out because something else had the microphone (a call): where in the recording, in seconds. */
  gaps?: { at: number; why: string }[];
  sent?: Sent;
};

/** The one being recorded now. */
export type Live = {
  id: string;
  /** The applet it is for. */
  subject: string;
  name: string;
  state: "recording" | "paused";
  /** Why it is waiting ("call": something else has the microphone), else "". */
  held: string;
  seconds: number;
  bytes: number;
  /** How loud each tenth of a second since `since` was, 0 to 1, and the count to ask from next time. */
  levels: number[];
  seq: number;
};

export type RecorderBackend = {
  /** Whether it goes on with the screen off and the app in the background. */
  background: boolean;
  start(subject: string, name: string): Promise<Live>;
  /** `subject`: the applet whose recording it is (another's is left alone); null: the shell's own line, for
   *  whichever is going. */
  pause(subject: string | null): Promise<void>;
  resume(subject: string | null): Promise<void>;
  /** Ends it; the recording as kept, or null when nothing was heard (or it isn't `subject`'s). */
  stop(subject: string | null): Promise<Rec | null>;
  status(since: number): Promise<Live | null>;
  /** This applet's recordings, newest first. One that was cut off comes back here as `recovered`. */
  list(subject: string): Promise<Rec[]>;
  part(subject: string, id: string, n: number): Promise<{ bytes: ArrayBuffer; type: string }>;
  /** The whole recording as one file (null: none was kept whole, as before 12-01 in a browser). */
  whole(subject: string, id: string): Promise<{ bytes: ArrayBuffer; type: string } | null>;
  rename(subject: string, id: string, name: string): Promise<void>;
  /** Where it was sent, kept beside it. */
  note(subject: string, id: string, sent: Sent): Promise<void>;
  remove(subject: string, id: string): Promise<void>;
};

const isSent = (x: unknown): x is Sent => !!x && typeof x === "object" && typeof (x as Sent).vault === "string" && typeof (x as Sent).note === "string"
  && Array.isArray((x as Sent).parts) && (x as Sent).parts.every((p) => typeof p === "string");

/** A recording as a backend said it, read strictly (the native side's answer is another program's). */
export function asRec(x: unknown): Rec | null {
  if (!x || typeof x !== "object") return null;
  const r = x as Record<string, unknown>;
  if (typeof r.id !== "string" || !/^r[a-z0-9]{6,24}$/.test(r.id) || typeof r.started !== "number") return null;
  const state = r.state === "recording" || r.state === "paused" ? r.state : "done";
  const stopped = r.stopped === "storage" || r.stopped === "mic" || r.stopped === "recovered" ? r.stopped : undefined;
  const gaps = Array.isArray(r.gaps) ? r.gaps.flatMap((g) => (g && typeof g === "object" && typeof (g as { at?: unknown }).at === "number" ? [{ at: (g as { at: number }).at, why: String((g as { why?: unknown }).why ?? "") }] : [])) : [];
  return {
    id: r.id, name: typeof r.name === "string" ? r.name.slice(0, NAME_MAX) : "", started: r.started,
    seconds: typeof r.seconds === "number" && r.seconds >= 0 ? r.seconds : 0,
    parts: typeof r.parts === "number" && Number.isInteger(r.parts) && r.parts >= 0 ? r.parts : 0,
    bytes: typeof r.bytes === "number" && r.bytes >= 0 ? r.bytes : 0,
    type: typeof r.type === "string" ? r.type : "audio/ogg", state,
    ...(typeof r.sealed === "number" && Number.isInteger(r.sealed) && r.sealed >= 0 ? { sealed: r.sealed } : {}),
    ...(stopped ? { stopped } : {}), ...(gaps.length ? { gaps } : {}), ...(isSent(r.sent) ? { sent: { vault: r.sent.vault, note: r.sent.note, parts: r.sent.parts, transcribe: r.sent.transcribe === true, ...(isDiarizeOption(r.sent.diarize) ? { diarize: r.sent.diarize } : {}), done: r.sent.done === true, ...(typeof r.sent.stored === "string" ? { stored: r.sent.stored } : {}),
      ...(r.sent.single === true ? { single: true } : {}),
      ...(typeof r.sent.stitch === "boolean" ? { stitch: r.sent.stitch } : {}),
      ...(typeof r.sent.of === "number" && Number.isInteger(r.sent.of) && r.sent.of > 1 ? { of: r.sent.of } : {}),
      ...(typeof r.sent.marked === "number" && Number.isInteger(r.sent.marked) && r.sent.marked >= 0 ? { marked: r.sent.marked } : {}),
      ...(typeof r.sent.whole === "string" ? { whole: r.sent.whole, wholeOn: r.sent.wholeOn === true } : {}) } } : {}),
  };
}

export function asLive(x: unknown): Live | null {
  if (!x || typeof x !== "object") return null;
  const l = x as Record<string, unknown>;
  if (l.live === false || typeof l.id !== "string" || typeof l.subject !== "string") return null;
  return {
    id: l.id, subject: l.subject, name: typeof l.name === "string" ? l.name : "", state: l.state === "paused" ? "paused" : "recording",
    held: typeof l.held === "string" ? l.held : "", seconds: typeof l.seconds === "number" ? l.seconds : 0, bytes: typeof l.bytes === "number" ? l.bytes : 0,
    levels: Array.isArray(l.levels) ? l.levels.filter((v): v is number => typeof v === "number") : [], seq: typeof l.seq === "number" ? l.seq : 0,
  };
}
