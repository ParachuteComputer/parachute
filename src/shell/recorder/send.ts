// A recording sent to a vault (docs/design/RECORDER.md): each part goes up by itself (about 2 MB at the most) and
// is attached to the record with its number (`segment_index`), which is how the hub transcribes a long recording:
// part by part, each filling its own place in the record's words ("_Transcript pending (part 3)._", core's
// transcription-worker.ts; Cloud's is the same). The places sit in one paragraph, a space apart, so the words read as
// one transcript; a part ends in a pause (types.ts QUIET_S), so no word is cut at an edge. A recording still going
// sends the parts that are whole (`upTo`), and the rest once it is stopped: its words come in while it records. So it resumes by nature: what landed is noted beside the recording
// after every part, and sending again goes on from there. A part that fails on the network is tried again, waiting
// longer each time and for the device to be back online (applet/upload.ts `stepper`).
import { conflict, stepper, type UploadIo } from "../../applet/upload";
import type { Rec, Sent } from "./types";

export type SendIo = Pick<UploadIo, "closed" | "online" | "whenOnline" | "sleep"> & {
  /** The record's words as the hub has them now, and the version read. */
  read(): Promise<{ content: string; updatedAt: string | null }>;
  /** The record's words set, on version `updatedAt`. */
  write(content: string, updatedAt: string | null): Promise<void>;
  /** One part into the vault's storage. */
  put(bytes: ArrayBuffer, name: string, type: string): Promise<{ path: string }>;
  /** A stored part onto the record, as part `index` of the recording. */
  attach(path: string, type: string, transcribe: boolean, index: number): Promise<void>;
  /** Whether a stored file is on the record already (asked only when an attach is tried again). */
  attached(path: string): Promise<boolean>;
};

/** Where part `n`'s transcript goes in the record's words (the hub's own marker, byte for byte). */
export const pendingMark = (n: number) => `_Transcript pending (part ${n + 1})._`;
const EXT: Record<string, string> = { "audio/ogg": "ogg", "audio/webm": "webm", "audio/mp4": "m4a" };

/**
 * Sends `rec`'s parts onto the record `io` writes to. `part(n)` gives a part's bytes; `keep` notes what landed beside
 * the recording; `progress(sent, parts)` after each part. The answer says every part's stored path, in order.
 * `upTo`: for a recording still going, how many parts are whole and may go now (the answer is then not `done`).
 */
export async function sendRecording(rec: Rec, to: { vault: string; note: string; transcribe: boolean }, part: (n: number) => Promise<{ bytes: ArrayBuffer; type: string }>,
  io: SendIo, keep: (sent: Sent) => Promise<void>, progress: (sent: number, parts: number) => void = () => {}, upTo?: number): Promise<Sent> {
  if (rec.state !== "done" && upTo === undefined) throw new Error("it is still recording");
  const until = rec.state === "done" ? rec.parts : Math.min(upTo ?? 0, rec.parts);
  if (!rec.parts) throw new Error("the recording is empty");
  const step = stepper(io, () => io.read());
  // going on with what landed before, when it was sent to this same record
  const was = rec.sent && rec.sent.vault === to.vault && rec.sent.note === to.note ? rec.sent : null;
  const sent: Sent = { vault: to.vault, note: to.note, parts: was ? was.parts.slice(0, rec.parts) : [], transcribe: to.transcribe, done: false };
  // a part that was stored last time with no word of whether it reached the record (the app closed in between): on
  // the record already, it counts; else it is attached below without being sent again
  let stored = was?.stored && sent.parts.length < until ? was.stored : null;
  if (stored && await step("reading the record", () => io.attached(stored!))) { sent.parts.push(stored); stored = null; }
  // which record it is going to is noted before anything is written there: a send cut off at any point goes on with
  // this record, never a second one
  await keep({ ...sent, parts: [...sent.parts], ...(stored ? { stored } : {}) });
  progress(sent.parts.length, rec.parts);
  if (to.transcribe && sent.parts.length < until) {
    // a place for each part's transcript, in order, before any part goes up: parts are transcribed as they land, and
    // a later one may finish first. Places already there (a send resumed) are left alone. The first part's place
    // starts a paragraph of its own; each later one follows the one before it on the same line
    await step("writing the record", async () => {
      for (let k = 0; ; k++) {
        const now = await io.read();
        const missing = Array.from({ length: until }, (_, n) => n).filter((n) => n >= sent.parts.length && !now.content.includes(pendingMark(n)));
        if (!missing.length) return;
        const marks = missing.map(pendingMark).join(" ");
        const body = now.content.replace(/\s+$/, "");
        try { await io.write(body.trim() ? `${body}${missing[0] > 0 ? " " : "\n\n"}${marks}` : marks, now.updatedAt); return; } catch (e) { if (!conflict(e) || k >= 3) throw e; }
      }
    });
  }
  for (let n = sent.parts.length; n < until; n++) {
    const p = await part(n);
    let path = stored;
    stored = null;
    if (!path) {
      const name = `${(rec.name || "recording").replace(/[^\p{L}\p{N} _-]+/gu, " ").trim().slice(0, 60) || "recording"} ${String(n + 1).padStart(2, "0")}.${EXT[p.type] ?? "ogg"}`;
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
      await io.attach(at, p.type, to.transcribe, n);
    });
    sent.parts.push(at);
    await keep({ ...sent, parts: [...sent.parts] }).catch(() => {});
    progress(sent.parts.length, rec.parts);
  }
  if (rec.state !== "done") return sent;
  sent.done = true;
  await keep({ ...sent, parts: [...sent.parts] }).catch(() => {});
  return sent;
}
