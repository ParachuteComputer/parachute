// A recording sent to a vault (docs/design/RECORDER.md): each part goes up by itself (about 2 MB for ten minutes) and
// is attached to the record with its number (`segment_index`), which is how the hub transcribes a long recording:
// part by part, each filling its own place in the record's words ("_Transcript pending (part 3)._", core's
// transcription-worker.ts; Cloud's is the same). So it resumes by nature: what landed is noted beside the recording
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
 */
export async function sendRecording(rec: Rec, to: { vault: string; note: string; transcribe: boolean }, part: (n: number) => Promise<{ bytes: ArrayBuffer; type: string }>,
  io: SendIo, keep: (sent: Sent) => Promise<void>, progress: (sent: number, parts: number) => void = () => {}): Promise<Sent> {
  if (rec.state !== "done") throw new Error("it is still recording");
  if (!rec.parts) throw new Error("the recording is empty");
  const step = stepper(io, () => io.read());
  // going on with what landed before, when it was sent to this same record
  const before = rec.sent && rec.sent.vault === to.vault && rec.sent.note === to.note ? rec.sent.parts.slice(0, rec.parts) : [];
  const sent: Sent = { vault: to.vault, note: to.note, parts: [...before], transcribe: to.transcribe, done: false };
  progress(sent.parts.length, rec.parts);
  if (to.transcribe && sent.parts.length < rec.parts) {
    // a place for each part's transcript, in order, before any part goes up: parts are transcribed as they land, and
    // a later one may finish first. Places already there (a send resumed) are left alone
    await step("writing the record", async () => {
      for (let k = 0; ; k++) {
        const now = await io.read();
        const missing = Array.from({ length: rec.parts }, (_, n) => n).filter((n) => n >= sent.parts.length && !now.content.includes(pendingMark(n)));
        if (!missing.length) return;
        const marks = missing.map(pendingMark).join("\n\n");
        try { await io.write(now.content.trim() ? `${now.content.replace(/\s+$/, "")}\n\n${marks}` : marks, now.updatedAt); return; } catch (e) { if (!conflict(e) || k >= 3) throw e; }
      }
    });
  }
  for (let n = sent.parts.length; n < rec.parts; n++) {
    const p = await part(n);
    const name = `${(rec.name || "recording").replace(/[^\p{L}\p{N} _-]+/gu, " ").trim().slice(0, 60) || "recording"} ${String(n + 1).padStart(2, "0")}.${EXT[p.type] ?? "ogg"}`;
    const stored = await step(`part ${n + 1} of ${rec.parts}`, () => io.put(p.bytes, name, p.type));
    let tried = false;
    await step(`attaching part ${n + 1}`, async () => {
      // tried before: it may have landed with its answer lost
      if (tried && await io.attached(stored.path)) return;
      tried = true;
      await io.attach(stored.path, p.type, to.transcribe, n);
    });
    sent.parts.push(stored.path);
    await keep({ ...sent, parts: [...sent.parts] }).catch(() => {});
    progress(sent.parts.length, rec.parts);
  }
  sent.done = true;
  await keep({ ...sent, parts: [...sent.parts] }).catch(() => {});
  return sent;
}
