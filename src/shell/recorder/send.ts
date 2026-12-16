// A recording sent to a vault (docs/design/RECORDER.md): each part goes up by itself (about 2 MB at the most) and
// is attached to the record with its number (`segment_index`), which is how the hub transcribes a long recording:
// part by part, each filling its own place in the record's words ("_Transcript pending (part 3)._", core's
// transcription-worker.ts; Cloud's is the same). The places sit in one paragraph, a space apart, so the words read as
// one transcript; a part ends in a pause (types.ts QUIET_S), so no word is cut at an edge. Asked for speakers, each
// place is a paragraph of its own: a part's speaker turns never run on from the last sentence. A place is written once
// (`marked`): the hub's words in it, or the person's edit, are never undone by a later send. A recording that stopped
// at one part goes as one file, its words asked as any file's (no part number, the hub's plain "_Transcript
// pending._"): a short voice note reads as it always did. A recording still going
// sends the parts that are whole (`upTo`), and the rest once it is stopped: its words come in while it records. A hub
// that transcribes long audio itself (`long_audio`, `wholeOnly`) gets no part while it records, only its plain place in
// the note: on Stop the one stitched file goes, its words asked as one file's (`of`: how many parts it held).
// Once stopped, the whole recording goes up as one file (`whole`) and onto the record with no transcription asked: that
// one file is what the vault keeps. The parts are taken off the record once their words are in (tidyRecording). So it resumes by nature: what landed is noted beside the recording
// after every part, and sending again goes on from there. A part that fails on the network is tried again, waiting
// longer each time and for the device to be back online (applet/upload.ts `stepper`).
import { conflict, stepper, type UploadIo } from "../../applet/upload";
import { diarizeHint, type DiarizeOption } from "../../vault/transcription";
import type { Rec, Sent } from "./types";

export type SendIo = Pick<UploadIo, "closed" | "online" | "whenOnline" | "sleep"> & {
  /** The record's words as the hub has them now, and the version read. */
  read(): Promise<{ content: string; updatedAt: string | null }>;
  /** The record's words set, on version `updatedAt`. */
  write(content: string, updatedAt: string | null): Promise<void>;
  /** One part into the vault's storage. */
  put(bytes: ArrayBuffer, name: string, type: string): Promise<{ path: string }>;
  /** A stored file onto the record: part `index` of the recording, (null) the whole of it with no words asked, or
   *  ("one") a recording of one part, whole, its words asked as any one file's (no part number). */
  attach(path: string, type: string, transcribe: boolean, index: number | null | "one", diarize?: DiarizeOption): Promise<void>;
  /** Whether a stored file is on the record already (asked only when an attach is tried again). */
  attached(path: string): Promise<boolean>;
};

/** The recordings being sent now (their ids): one send of a recording at a time, and a refusal of a second one isn't
 *  the send failing. */
export const sendingNow = new Set<string>();

/** Where part `n`'s transcript goes in the record's words (the hub's own marker, byte for byte). */
export const pendingMark = (n: number) => `_Transcript pending (part ${n + 1})._`;
/** What the hub writes there when a part's words couldn't be made (its retry needs the part on the record). */
export const unavailableMark = (n: number) => `_Transcription unavailable (part ${n + 1})._`;
const EXT: Record<string, string> = { "audio/ogg": "ogg", "audio/webm": "webm", "audio/mp4": "m4a" };

export type SendOpts = {
  /** After each part: how many are on the record, of how many. */
  progress?: (sent: number, parts: number) => void;
  /** For a recording still going: how many parts are whole and may go now (the answer is then not `done`). */
  upTo?: number;
  /** The whole recording as one file (null: none kept whole: its parts stay on the record as they are). */
  whole?: () => Promise<{ bytes: ArrayBuffer; type: string } | null>;
  /** false: no long tries on a hub out of reach (applet/upload.ts `stepper`): the send fails soon, for something else to
   *  keep it for later (the outbox). */
  patient?: boolean;
  /** Whether the hub transcribes long audio itself (`long_audio: true`), or how to ask it (asked only when it decides
   *  something): then nothing goes while it records, and on Stop the one stitched file (`whole`); part by part when
   *  there is none, or a send already began that way. */
  wholeOnly?: boolean | (() => Promise<boolean>);
};

/** The attach body for part `index` of a recording, its words asked (with the speakers hint when one was given), or
 *  (null) the whole of it with none asked: said, so no hub guesses and transcribes it again, its words came by the
 *  parts. The hint goes even when no words are asked: a hub that can't transcribe keeps it wanted for an engine that
 *  comes later (core C6). One body for every place that sends a recording (applet/vaultDeps.ts, vault/outbox/hub.ts). */
export const partAttachment = (path: string, mimeType: string, transcribe: boolean, index: number | null | "one", diarize?: DiarizeOption) =>
  index === null ? { path, mimeType, transcribe: false }
    // (one file with no words asked says so: a hub given no word may guess, and transcribe it)
    : { path, mimeType, ...(transcribe ? { transcribe: true } : index === "one" ? { transcribe: false } : {}), ...diarizeHint(diarize, mimeType), ...(index === "one" ? {} : { segment_index: index }) };
/** The hub's place for the words of one file attached whole (a short voice note): no part number. */
export const PENDING_ONE = "_Transcript pending._";

export type SendTo = { vault: string; note: string; transcribe: boolean; diarize?: DiarizeOption };

/**
 * Sends `rec`'s parts onto the record `io` writes to, then the whole of it as one file. `part(n)` gives a part's
 * bytes; `keep` notes what landed beside the recording. The answer says every part's stored path, in order, and the
 * one file's.
 */
export async function sendRecording(rec: Rec, to: SendTo, part: (n: number) => Promise<{ bytes: ArrayBuffer; type: string }>,
  io: SendIo, keep: (sent: Sent) => Promise<void>, { progress = () => {}, upTo, whole, patient = true, wholeOnly = false }: SendOpts = {}): Promise<Sent> {
  if (rec.state !== "done" && upTo === undefined) throw new Error("it is still recording");
  const base = (rec.name || "recording").replace(/[^\p{L}\p{N} _-]+/gu, " ").trim().slice(0, 60) || "recording";
  const until = rec.state === "done" ? rec.parts : Math.min(upTo ?? 0, rec.parts);
  if (!rec.parts) throw new Error("the recording is empty");
  const step = stepper(io, () => io.read(), patient);
  // going on with what landed before, when it was sent to this same record. Sent before as one stitched file of fewer
  // parts than it has now (one recovered late): it is sent again from the start, so nothing of it is left off
  const prior = rec.sent && rec.sent.vault === to.vault && rec.sent.note === to.note ? rec.sent : null;
  const diarize = to.diarize !== undefined ? to.diarize : prior?.diarize;
  const was = prior?.of !== undefined && rec.parts > prior.of ? null : prior;
  // (a plain place written for one stitched file to come, nothing stored yet, is no part-by-part send begun)
  const begun = !!was && (was.parts.length > 0 || !!was.stored || (!!was.marked && was.single !== true));
  // one file planned while it recorded, or stitched and sent: it goes on that way
  const stitching = !!was && (was.of !== undefined || (was.single === true && !begun));
  const sent: Sent = { vault: to.vault, note: to.note, parts: was ? was.parts.slice(0, rec.parts) : [], transcribe: to.transcribe, ...(diarize !== undefined ? { diarize } : {}), done: false,
    ...(was?.marked ? { marked: was.marked } : {}), ...(was?.whole ? { whole: was.whole, wholeOn: was.wholeOn === true } : {}) };
  // the hub's plain place for one file's words: the part's place the note was made with becomes it, else it is added,
  // even beside another's plain place (each file's words fill one)
  const placeOne = () => step("writing the record", async () => {
    for (let k = 0; ; k++) {
      const now = await io.read();
      const body = now.content.includes(pendingMark(0)) ? now.content.replace(pendingMark(0), PENDING_ONE)
        : now.content.trim() ? `${now.content.replace(/\s+$/, "")}\n\n${PENDING_ONE}` : PENDING_ONE;
      try { await io.write(body, now.updatedAt); return; } catch (e) { if (!conflict(e) || k >= 3) throw e; }
    }
  });
  // whether the hub transcribes long audio itself (`long_audio`): asked only when it decides something (parts to send
  // while it records, or more than one once stopped, and none sent yet), with the send's own patience
  const longAudio = !begun && !stitching && (upTo !== undefined ? until > 0 : rec.parts > 1)
    ? await step("asking the vault", typeof wholeOnly === "function" ? wholeOnly : async () => wholeOnly) : false;
  const planned = stitching || longAudio;
  // to such a hub nothing goes while it records: the record it goes to is noted, and the note gets the hub's plain
  // place, so one cut off now is still sent there whole, its words in that place
  if (upTo !== undefined && planned) {
    sent.single = true;
    await keep({ ...sent, parts: [...sent.parts] });
    if (to.transcribe && !sent.marked) {
      await placeOne();
      sent.marked = 1;
      await keep({ ...sent, parts: [...sent.parts] });
    }
    return sent;
  }
  // once stopped, the one stitched file (`whole()`): stored or on the record already, or read now
  let file: { bytes: ArrayBuffer; type: string } | null = null;
  let stitched = false;
  if (rec.state === "done" && rec.parts > 1 && planned) {
    if (was?.of !== undefined && (was.parts.length || was.stored)) stitched = true;
    else if (whole && (file = await whole())) stitched = true;
  }
  // no stitched file to be had after its plain place was written: it goes part by part, the parts' places taking it
  const unstitched = stitching && !stitched && rec.state === "done" && rec.parts > 1 && !!was?.marked;
  if (unstitched) delete sent.marked;
  // stopped at one part, none of it sent as a part yet: it goes as one file, its words asked as any file's, with the
  // hub's plain place ("_Transcript pending._", not "(part 1)"): a short voice note reads as it always did
  const single = rec.state === "done" && (stitched || (rec.parts === 1 && (!was || was.single === true || !begun)));
  if (single) sent.single = true;
  if (stitched) sent.of = rec.parts;
  const target = single ? 1 : until;
  // a part that was stored last time with no word of whether it reached the record (the app closed in between): on
  // the record already, it counts; else it is attached below without being sent again
  let stored = was?.stored && sent.parts.length < target ? was.stored : null;
  if (stored && await step("reading the record", () => io.attached(stored!))) { sent.parts.push(stored); stored = null; }
  // which record it is going to is noted before anything is written there: a send cut off at any point goes on with
  // this record, never a second one
  await keep({ ...sent, parts: [...sent.parts], ...(stored ? { stored } : {}) });
  progress(sent.parts.length, single ? 1 : rec.parts);
  // a place for each new part's transcript, in order, before any part goes up: parts are transcribed as they land, and
  // a later one may finish first. Only parts with no place written before (`marked`) and none in the words read just
  // now: a place written once may hold the hub's words by now, or the person's edit. Each written on the version read
  // (a conflict reads again), so nothing the hub wrote meanwhile is lost. The first part's place starts a paragraph of
  // its own; each later one follows the one before it on the same line, or (speakers asked) in a paragraph of its own
  const from = Math.max(sent.parts.length, sent.marked ?? 0);
  if (single && to.transcribe && from < target) {
    await placeOne();
  } else if (to.transcribe && from < target) {
    const gap = diarize ? "\n\n" : " ";
    await step("writing the record", async () => {
      for (let k = 0; ; k++) {
        const now = await io.read();
        const missing = Array.from({ length: target - from }, (_, i) => from + i).filter((n) => !now.content.includes(pendingMark(n)));
        if (!missing.length) return;
        const marks = missing.map(pendingMark).join(gap);
        // (a stitched send's plain place, written before its file could no longer be read, becomes the parts' places)
        const at = unstitched ? now.content.lastIndexOf(PENDING_ONE) : -1;
        if (at >= 0) {
          try { await io.write(`${now.content.slice(0, at)}${marks}${now.content.slice(at + PENDING_ONE.length)}`, now.updatedAt); return; } catch (e) { if (!conflict(e) || k >= 3) throw e; continue; }
        }
        const body = now.content.replace(/\s+$/, "");
        try { await io.write(body.trim() ? `${body}${missing[0] > 0 ? gap : "\n\n"}${marks}` : marks, now.updatedAt); return; } catch (e) { if (!conflict(e) || k >= 3) throw e; }
      }
    });
  }
  if (to.transcribe && (sent.marked ?? 0) < target) {
    sent.marked = target;
    await keep({ ...sent, parts: [...sent.parts], ...(stored ? { stored } : {}) });
  }
  for (let n = sent.parts.length; n < target; n++) {
    let path = stored;
    stored = null;
    let mimeType = rec.type;
    if (!path) {
      const p = stitched ? file! : await part(n);
      mimeType = p.type;
      const name = stitched ? `${base}.${EXT[p.type] ?? "ogg"}` : `${base} ${String(n + 1).padStart(2, "0")}.${EXT[p.type] ?? "ogg"}`;
      path = (await step(stitched ? "the recording" : `part ${n + 1} of ${rec.parts}`, () => io.put(p.bytes, name, p.type))).path;
      // noted before it is attached: if the app closes now, the next send finds whether it landed and doesn't send it
      // twice. (If this note itself can't be kept the send stops here: the stored file stays in the vault's storage
      // with nothing pointing at it, and the next send stores the part again.)
      await keep({ ...sent, parts: [...sent.parts], stored: path });
    }
    const at = path;
    let tried = false;
    await step(stitched ? "attaching the recording" : `attaching part ${n + 1}`, async () => {
      // tried before: it may have landed with its answer lost
      if (tried && await io.attached(at)) return;
      tried = true;
      await io.attach(at, mimeType, to.transcribe, single ? "one" : n, diarize);
    });
    sent.parts.push(at);
    await keep({ ...sent, parts: [...sent.parts] }).catch(() => {});
    progress(sent.parts.length, single ? 1 : rec.parts);
  }
  if (rec.state !== "done") return sent;
  // the one file the vault keeps: stored (noted), then onto the record with no words asked (they came by the parts)
  if (whole && !single && rec.parts > 1 && !sent.wholeOn) {
    const on = sent.whole;
    if (on && await step("reading the record", () => io.attached(on))) sent.wholeOn = true;
    else {
      // (none kept whole: the parts stay the recording on the record. One that can't be read just now fails the
      // send, and sending again tries it again: the parts are on the record meanwhile, and the sound on the device)
      const w = on ? null : await whole();
      const path = on ?? (w ? (await step("the whole recording", () => io.put(w.bytes, `${base}.${EXT[w.type] ?? "ogg"}`, w.type))).path : null);
      if (path) {
        sent.whole = path;
        await keep({ ...sent, parts: [...sent.parts] });
        let tried = false;
        await step("attaching the whole recording", async () => { if (tried && await io.attached(path)) return; tried = true; await io.attach(path, w?.type ?? rec.type, false, null); });
        sent.wholeOn = true;
      }
    }
  }
  sent.done = true;
  await keep({ ...sent, parts: [...sent.parts] }).catch(() => {});
  return sent;
}

export type TidyIo = {
  /** Resolves, with the record's words, once they hold none of `marks` (each part's words are in, or said unavailable). */
  settled(marks: string[]): Promise<string>;
  /** The record's attachments. */
  list(): Promise<{ id: string; path: string }[]>;
  detach(id: string): Promise<void>;
};
/** Once a sent recording's words are all in, its parts come off the record: the one file stays. A part whose words
 *  the hub couldn't make stays, so they can be asked for again (the hub's retry works on the part). */
export async function tidyRecording(io: TidyIo, sent: Pick<Sent, "parts" | "whole" | "wholeOn">): Promise<void> {
  if (!sent.whole || !sent.wholeOn || !sent.parts.length) return;
  const words = await io.settled(sent.parts.map((_p, n) => pendingMark(n)));
  const parts = new Set(sent.parts.filter((_p, n) => !words.includes(unavailableMark(n))));
  for (const a of await io.list()) if (parts.has(a.path) && a.path !== sent.whole) await io.detach(a.id);
}
