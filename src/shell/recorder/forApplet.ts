// The long recorder as one applet has it (applet/modules/voice.ts `long`, vault.ts `attachRecording`): its own
// recordings only, named by its grant's subject; start only on the person's tap; pause, resume and stop only for a
// recording it began.
import type { Going, Kept, LongDeps } from "../../applet/modules/voice";
import type { RecordingSource } from "../../applet/modules/vault";
import { deviceRecorder, liveNow, sheetOf, pauseRecording, recordsInBackground, refreshLive, resumeRecording, startRecording, stopRecording, watchLive } from "./index";
import type { Live, Rec, Sent } from "./types";
import { sendingNow } from "./send";
import { plainSubject } from "../../services/shellNative";

/** Whether a recording going is this applet's: the native recorder says its subject in plain text (native.ts). */
const isOf = (l: Live | null, subject: string): l is Live => !!l && plainSubject(l.subject) === plainSubject(subject);

export const toKept = (r: Rec): Kept => {
  // (`sealed` is the shell's own: how far a send may go while it records)
  const { sent, sealed: _s, ...rest } = r;
  // (sent only when every part it has now is there: one recovered late may hold more than was sent)
  return { ...rest, ...(sent ? { sent: { note: sent.note, parts: sent.parts.length, done: sent.done && sent.parts.length >= r.parts, transcribe: sent.transcribe } } : {}) };
};
const toGoing = (l: Live, background: boolean, levels = l.levels): Going => ({ id: l.id, name: l.name, state: l.state, held: l.held, seconds: l.seconds, levels, background });

/** `tapped`: whether the call comes during the person's tap in the applet; `notTapped`: the error when it doesn't. */
export function longDepsFor(subject: string, tapped: () => boolean, notTapped: () => Error): LongDeps {
  const mine = async (): Promise<Going | null> => { const l = await refreshLive(); return isOf(l, subject) ? toGoing(l, await recordsInBackground()) : null; };
  const own = () => isOf(liveNow(), subject);
  return {
    async start(name) {
      if (!tapped()) throw notTapped();
      return toGoing(await startRecording(subject, name), await recordsInBackground());
    },
    // (checked here, and again by the recorder itself, which is told whose call it is)
    async pause() { if (own()) await pauseRecording(subject); return mine(); },
    async resume() { if (own()) await resumeRecording(subject); return mine(); },
    async stop() { if (!(await mine())) return null; const r = await stopRecording(subject); return r ? toKept(r) : null; },
    // a quick sheet's recording, handed over for its note, that the applet couldn't make into one (its note() failed):
    // its screen keeps it again
    async unsent(id) {
      const of = sheetOf(subject);
      const rec = (await (await deviceRecorder()).list(of)).find((x) => x.id === id && x.state === "done");
      // (still being sent by the shell, the frame having stopped waiting: not given back while it goes)
      if (rec && !sendingNow.has(id)) for (const f of [...sheetFailed]) f(of, id);
    },
    now: mine,
    recordings: async () => (await (await deviceRecorder()).list(subject)).map(toKept),
    part: async (id, n) => (await deviceRecorder()).part(subject, id, n),
    rename: async (id, name) => (await deviceRecorder()).rename(subject, id, name),
    remove: async (id) => (await deviceRecorder()).remove(subject, id),
  };
}

/** Told when a quick sheet's recording, stopped, couldn't be sent to its note (DeviceSheets keeps it, with Send
 *  again): its sheet subject and id. */
const sheetFailed = new Set<(sheet: string, id: string) => void>();
export function onSheetSendFailed(f: (sheet: string, id: string) => void): () => void { sheetFailed.add(f); return () => { sheetFailed.delete(f); }; }

/** What was sent of a sheet's recording while it went, written beside it on the device (its note is then known
 *  after a restart, and to a kept recording's Send again). The note it went to, or null. */
export async function keepSent(sheet: string, id: string): Promise<{ vault: string; note: string; parts: number } | null> {
  const s = sentWhileGoing.get(id);
  if (!s) return null;
  await deviceRecorder().then((r) => r.note(sheet, id, s)).catch(() => {});
  return { vault: s.vault, note: s.note, parts: s.parts.length };
}

/** What was sent of a recording, as this page last noted it (the device keeps a `sent` only beside one that is done): here, in this
 *  page, until it is done and noted on the device. */
const sentWhileGoing = new Map<string, Sent>();

/** One of this applet's recordings, for a send to `vault` (null: not one of its own). One still going can be sent
 *  too: the parts that are whole (vault.attachRecording, as a note made with the quick recorder fills while it goes). */
export async function recordingSource(subject: string, id: string, vault: string): Promise<RecordingSource | null> {
  const r = await deviceRecorder();
  // its own, or one its quick sheet made for a note (the sheet's own subject: never in its list, and let go here once
  // it is sent)
  let of = subject;
  let found = (await r.list(subject)).find((x) => x.id === id);
  if (!found) { of = sheetOf(subject); found = (await r.list(of)).find((x) => x.id === id); }
  if (!found) return null;
  const going = found.state !== "done", sheet = of !== subject;
  // what this page sent is the newest it knows (every send's note lands here first; one on the device may have failed)
  const mem = sentWhileGoing.get(id);
  const rec = mem ? { ...found, sent: mem } : found;
  // stopped: what was sent while it went is kept beside it on the device now, before anything else can fail, so its
  // note is known after a restart too
  if (!going && rec.sent && rec.sent !== found.sent) await r.note(of, id, rec.sent).catch(() => {});
  return { vault, rec, part: (n) => r.part(of, id, n), whole: () => r.whole(of, id),
    // (a second send refused while the first goes isn't a failure: the first may yet land)
    ...(sheet ? { failed: () => { if (!sendingNow.has(id)) for (const f of [...sheetFailed]) f(of, id); } } : {}),
    keep: async (sent) => {
      // while it goes, kept here and, where the recorder takes it (the page's), beside it on the device too: a page
      // reloaded mid-recording still knows its note
      // (Android's recorder keeps it only once stopped: not asked while it goes)
      sentWhileGoing.set(id, sent);
      if (going) { if (!r.background) await r.note(of, id, sent).catch(() => {}); return; }
      await r.note(of, id, sent);
      if (sent.done) { sentWhileGoing.delete(id); if (sheet) await r.remove(of, id).catch(() => {}); }
    } };
}

/** Tells an applet of its own recording as it goes (`voice.live`): each change with the levels since the last one
 *  told, and null once when it ends. The way to stop telling. */
export function tellLive(subject: string, emit: (going: Going | null) => void): () => void {
  let told: { id: string; seq: number } | null = null;
  let background = false;
  void recordsInBackground().then((b) => { background = b; }, () => {});
  return watchLive(() => {
    const l = liveNow();
    if (!isOf(l, subject)) { if (told) { told = null; emit(null); } return; }
    const fresh = told && told.id === l.id ? Math.min(l.levels.length, Math.max(0, l.seq - told.seq)) : l.levels.length;
    told = { id: l.id, seq: l.seq };
    emit(toGoing(l, background, fresh ? l.levels.slice(-fresh) : []));
  });
}
