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
// that transcribes long audio itself (`long_audio`, `wholeOnly`) gets none of it while it records: on Stop the one
// stitched file goes, its words asked as one file's.
// Once stopped, the whole recording goes up as one file (`whole`) and onto the record with no transcription asked: that
// one file is what the vault keeps. The parts are taken off the record once their words are in (tidyRecording). So it resumes by nature: what landed is noted beside the recording
// after every part, and sending again goes on from there. A part that fails on the network is tried again, waiting
// longer each time and for the device to be back online (applet/upload.ts `stepper`).
import { conflict, statusOf, stepper, type UploadIo } from "../../applet/upload";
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
/** A file the hub won't take as it is (413 too large; 400 or 415, as a size limit or a door may say it): none stored,
 *  the parts stay the recording. Anything else fails, to be tried again. */
const tooBig = (e: unknown): null => { const s = statusOf(e); if (s === 413 || s === 400 || s === 415) return null; throw e; };
/** The archival whole, after every part is on the record: any refusal but a sign-in or a key that can't write, a
 *  timeout or too many leaves the parts as the recording; anything else fails, to be tried again. */
const refused = (e: unknown): null => { const s = statusOf(e); if (s >= 400 && s < 500 && s !== 401 && s !== 403 && s !== 408 && s !== 429) return null; throw e; };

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
   *  there is none, the hub refuses one that size, or a send already began that way. */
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
  // going on with what landed before, when it was sent to this same record (sent as one stitched file, with more parts
  // since, recovered late: sent again from the start, beside it)
  const prior = rec.sent && rec.sent.vault === to.vault && rec.sent.note === to.note ? rec.sent : null;
  const was = prior?.of !== undefined && rec.parts > prior.of ? null : prior;
  const diarize = to.diarize !== undefined ? to.diarize : prior?.diarize;
  const sent: Sent = { vault: to.vault, note: to.note, parts: was ? was.parts.slice(0, rec.parts) : [], transcribe: to.transcribe, ...(diarize !== undefined ? { diarize } : {}), done: false,
    ...(was?.marked ? { marked: was.marked } : {}), ...(was?.whole ? { whole: was.whole, wholeOn: was.wholeOn === true } : {}),
    ...(was?.stitch === false ? { stitch: false } : {}) };
  // to a hub that transcribes long audio itself (`long_audio`), a recording of more than one part goes as one stitched
  // file on Stop (`whole()`), its words asked as one file's (`of`: how many parts it held); nothing while it records.
  // A stitched send goes on as it began; one stitched and on the record that has more parts since (recovered late) is
  // sent again whole, nothing left off
  const stitching = !!was && rec.parts > 1 && (was.of !== undefined || was.stitch === true);
  const begun = !!was && !stitching && (was.parts.length > 0 || !!was.stored || !!was.marked);
  // (asked only when it decides something, with the send's own patience: a hub out of reach is asked again)
  const longAudio = !stitching && !begun && sent.stitch !== false && (upTo !== undefined ? until > 0 : rec.parts > 1)
    ? await step("asking the vault", typeof wholeOnly === "function" ? wholeOnly : async () => wholeOnly) : false;
  if (upTo !== undefined && (stitching || longAudio)) {
    // (the record it goes to noted, as one file: the note keeps the place it was made with until Stop)
    const planned: Sent = { ...sent, stitch: true };
    await keep(planned);
    return planned;
  }
  if (rec.state === "done" && (stitching || longAudio)) {
    const one = await sendStitched();
    if (one) return one;
  }
  // one file: stored, its place written, then attached (the hub fills the place as it attaches). Null when there is
  // no stitched file, or the hub refuses one that size: nothing written yet, it goes part by part
  async function sendStitched(): Promise<Sent | null> {
    const one: Sent = { ...sent, single: true, of: rec.parts };
    const note = (more: Partial<Sent> = {}) => keep({ ...one, parts: [...one.parts], ...more });
    progress(0, 1);
    if (!one.parts.length) {
      let at = was?.of !== undefined ? was.stored ?? null : null;
      let type = rec.type;
      if (!(at && await step("reading the record", () => io.attached(at!)))) {
        if (!at) {
          const f = whole ? await whole() : null;
          if (!f) return null;
          type = f.type;
          at = await step("the recording", () => io.put(f.bytes, `${base}.${EXT[f.type] ?? "ogg"}`, f.type).then((u) => u.path, tooBig));
          if (!at) { sent.stitch = false; return null; }
        }
        const path = at;
        await note({ stored: path });
        if (to.transcribe && !one.marked) {
          await step("writing the record", async () => {
            for (let k = 0; ; k++) {
              const now = await io.read();
              // (going on from a stored file: a place written then, cut off before it was noted, is this file's)
              if (was?.of !== undefined && now.content.includes(PENDING_ONE)) return;
              const body = now.content.includes(pendingMark(0)) ? now.content.replace(pendingMark(0), PENDING_ONE)
                : now.content.trim() ? `${now.content.replace(/\s+$/, "")}\n\n${PENDING_ONE}` : PENDING_ONE;
              try { await io.write(body, now.updatedAt); return; } catch (e) { if (!conflict(e) || k >= 3) throw e; }
            }
          });
          one.marked = 1;
          await note({ stored: path });
        }
        let tried = false;
        await step("attaching the recording", async () => { if (tried && await io.attached(path)) return; tried = true; await io.attach(path, type, to.transcribe, "one", diarize); });
      }
      one.parts = [at!];
    }
    one.done = true;
    progress(1, 1);
    await note().catch(() => {});
    return one;
  }
  // stopped at one part, none of it sent as a part yet: it goes as one file, its words asked as any file's, with the
  // hub's plain place ("_Transcript pending._", not "(part 1)"): a short voice note reads as it always did
  const single = rec.state === "done" && rec.parts === 1 && (!was || was.single === true || (!was.marked && !was.parts.length && !was.stored));
  if (single) sent.single = true;
  // a part that was stored last time with no word of whether it reached the record (the app closed in between): on
  // the record already, it counts; else it is attached below without being sent again
  let stored = was?.stored && sent.parts.length < until ? was.stored : null;
  if (stored && await step("reading the record", () => io.attached(stored!))) { sent.parts.push(stored); stored = null; }
  // which record it is going to is noted before anything is written there: a send cut off at any point goes on with
  // this record, never a second one
  await keep({ ...sent, parts: [...sent.parts], ...(stored ? { stored } : {}) });
  progress(sent.parts.length, rec.parts);
  // a place for each new part's transcript, in order, before any part goes up: parts are transcribed as they land, and
  // a later one may finish first. Only parts with no place written before (`marked`) and none in the words read just
  // now: a place written once may hold the hub's words by now, or the person's edit. Each written on the version read
  // (a conflict reads again), so nothing the hub wrote meanwhile is lost. The first part's place starts a paragraph of
  // its own; each later one follows the one before it on the same line, or (speakers asked) in a paragraph of its own
  const from = Math.max(sent.parts.length, sent.marked ?? 0);
  if (single && to.transcribe && from < until) {
    // (its note is made with the part's place: that place becomes the plain one. Else its own is added, even beside
    // another's plain place: each file's words fill one)
    await step("writing the record", async () => {
      for (let k = 0; ; k++) {
        const now = await io.read();
        const body = now.content.includes(pendingMark(0)) ? now.content.replace(pendingMark(0), PENDING_ONE)
          : now.content.trim() ? `${now.content.replace(/\s+$/, "")}\n\n${PENDING_ONE}` : PENDING_ONE;
        try { await io.write(body, now.updatedAt); return; } catch (e) { if (!conflict(e) || k >= 3) throw e; }
      }
    });
  } else if (to.transcribe && from < until) {
    const gap = diarize ? "\n\n" : " ";
    await step("writing the record", async () => {
      for (let k = 0; ; k++) {
        const now = await io.read();
        const missing = Array.from({ length: until - from }, (_, i) => from + i).filter((n) => !now.content.includes(pendingMark(n)));
        if (!missing.length) return;
        const marks = missing.map(pendingMark).join(gap);
        const body = now.content.replace(/\s+$/, "");
        try { await io.write(body.trim() ? `${body}${missing[0] > 0 ? gap : "\n\n"}${marks}` : marks, now.updatedAt); return; } catch (e) { if (!conflict(e) || k >= 3) throw e; }
      }
    });
  }
  if (to.transcribe && (sent.marked ?? 0) < until) {
    sent.marked = until;
    await keep({ ...sent, parts: [...sent.parts], ...(stored ? { stored } : {}) });
  }
  for (let n = sent.parts.length; n < until; n++) {
    const p = await part(n);
    let path = stored;
    stored = null;
    if (!path) {
      const name = `${base} ${String(n + 1).padStart(2, "0")}.${EXT[p.type] ?? "ogg"}`;
      path = (await step(`part ${n + 1} of ${rec.parts}`, () => io.put(p.bytes, name, p.type))).path;
      // noted before it is attached: if the app closes now, the next send finds whether it landed and doesn't send it
      // twice. (If this note itself can't be kept the send stops here: the stored file stays in the vault's storage
      // with nothing pointing at it, and the next send stores the part again.)
      await keep({ ...sent, parts: [...sent.parts], stored: path });
    }
    const at = path;
    let tried = false;
    await step(`attaching part ${n + 1}`, async () => {
      // tried before: it may have landed with its answer lost
      if (tried && await io.attached(at)) return;
      tried = true;
      await io.attach(at, p.type, to.transcribe, single ? "one" : n, diarize);
    });
    sent.parts.push(at);
    await keep({ ...sent, parts: [...sent.parts] }).catch(() => {});
    progress(sent.parts.length, rec.parts);
  }
  if (rec.state !== "done") return sent;
  // the one file the vault keeps: stored (noted), then onto the record with no words asked (they came by the parts)
  if (whole && sent.stitch !== false && rec.parts > 1 && !sent.wholeOn) {
    const on = sent.whole;
    if (on && await step("reading the record", () => io.attached(on))) sent.wholeOn = true;
    else {
      // (none kept whole: the parts stay the recording on the record. One that can't be read just now fails the
      // send, and sending again tries it again: the parts are on the record meanwhile, and the sound on the device)
      const w = on ? null : await whole();
      // (a hub that won't take it, `refused`: the parts stay the recording)
      const path = on ?? (w ? await step("the whole recording", () => io.put(w.bytes, `${base}.${EXT[w.type] ?? "ogg"}`, w.type).then((u) => u.path, refused)) : null);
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
