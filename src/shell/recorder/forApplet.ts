// The long recorder as one applet has it (applet/modules/voice.ts `long`, vault.ts `attachRecording`): its own
// recordings only, named by its grant's subject; start only on the person's tap; pause, resume and stop only for a
// recording it began.
import type { Going, Kept, LongDeps } from "../../applet/modules/voice";
import type { RecordingSource } from "../../applet/modules/vault";
import { deviceRecorder, liveNow, sheetOf, pauseRecording, recordsInBackground, refreshLive, resumeRecording, startRecording, stopRecording, watchLive } from "./index";
import type { Live, Rec, Sent } from "./types";
import { sendingNow } from "./send";
import { plainSubject } from "../../services/shellNative";
import { deviceGrants, subjectOf } from "../../applet/grants";
import { appletsNow } from "../../applet/useApplets";
import { discardRecordingAttaches } from "../../vault/outbox";
import { deviceSaved } from "../saved";

/** Where Parachute's Capture keeps its long recordings on the device: one subject of its own, no vault's, so its list is
 *  the same whichever vault it works in (its pick, its "to" line) and whichever vault is home (T-582). */
export const CAPTURE_RECORDINGS = subjectOf("parachute", "parachute:capture");
/** Whose the device's long recordings are, for an applet `noteId` running in vault `key`: its own subject; Parachute's
 *  Capture (`capture`) keeps them under CAPTURE_RECORDINGS. `inherits`: the ones it lists too: Recorder's, retired into
 *  Capture, which kept them under the home vault of the day (`<vault>|parachute:recorder`): looked for under every vault
 *  this device holds (`held`), so none kept before is lost whichever vault is home now. */
export function longSubjects(key: string, noteId: string, held: readonly string[], capture: boolean): { subject: string; inherits: string[] } {
  if (!capture) return { subject: subjectOf(key, noteId), inherits: [] };
  return { subject: CAPTURE_RECORDINGS, inherits: [...new Set(held)].map((k) => subjectOf(k, "parachute:recorder")) };
}

/** Whether a recording going is this applet's (or one it took over: `inherits`): the native recorder says its subject
 *  in plain text (native.ts). */
const isOf = (l: Live | null, subject: string, inherits: readonly string[] = []): l is Live => !!l && [subject, ...inherits].some((s) => plainSubject(l.subject) === plainSubject(s));
/** Which of these subjects holds the recording `id` (the applet's own first); null when none does. */
async function holder(subjects: readonly string[], id: string): Promise<{ of: string; rec: Rec } | null> {
  const r = await deviceRecorder();
  // (one that can't be read is passed over: a store of one it took over never stands in the way of its own)
  for (const of of subjects) { const rec = (await r.list(of).catch(() => [] as Rec[])).find((x) => x.id === id); if (rec) return { of, rec }; }
  return null;
}

/** `here`: the vault the applet runs in now; a record sent to in another is said `elsewhere` (never which vault). */
export const toKept = (r: Rec, here?: string): Kept => {
  // (`sealed` is the shell's own: how far a send may go while it records)
  const { sent, sealed: _s, ...rest } = r;
  // (sent only when every part it has now is there: one recovered late may hold more than was sent)
  return { ...rest, ...(sent ? { sent: { note: sent.note, parts: sent.parts.length, done: sent.done && sent.parts.length >= r.parts, transcribe: sent.transcribe, ...(sent.diarize !== undefined ? { diarize: sent.diarize } : {}), ...(here && sent.vault !== here ? { elsewhere: true as const } : {}) } } : {}) };
};
const toGoing = (l: Live, background: boolean, levels = l.levels): Going => ({ id: l.id, name: l.name, state: l.state, held: l.held, seconds: l.seconds, levels, background });

/** `tapped`: whether the call comes during the person's tap in the applet; `notTapped`: the error when it doesn't.
 *  `inherits`: the subjects of applets whose recordings this one took over (Capture: Recorder's, retired in T-582), listed
 *  with its own and theirs to play, name, send and remove, so a recording kept on the device before is never lost. */
export function longDepsFor(subject: string, tapped: () => boolean, notTapped: () => Error, inherits: readonly string[] = [], sheetFor: string = subject, here?: string): LongDeps {
  const mine = async (): Promise<Going | null> => { const l = await refreshLive(); return isOf(l, subject, inherits) ? toGoing(l, await recordsInBackground()) : null; };
  const own = () => isOf(liveNow(), subject, inherits);
  const liveOf = () => plainSubject(liveNow()?.subject ?? "") === plainSubject(subject) ? subject : inherits.find((s) => plainSubject(liveNow()?.subject ?? "") === plainSubject(s)) ?? subject;
  const by = async (id: string) => (await holder([subject, ...inherits], id))?.of ?? subject;
  return {
    async start(name) {
      if (!tapped()) throw notTapped();
      return toGoing(await startRecording(subject, name), await recordsInBackground());
    },
    // (checked here, and again by the recorder itself, which is told whose call it is)
    async pause() { if (own()) await pauseRecording(liveOf()); return mine(); },
    async resume() { if (own()) await resumeRecording(liveOf()); return mine(); },
    async stop() { if (!(await mine())) return null; const r = await stopRecording(liveOf()); return r ? toKept(r, here) : null; },
    // a quick sheet's recording, handed over for its note, that the applet couldn't make into one (its note() failed):
    // its screen keeps it again
    async unsent(id) {
      // (its quick sheet records under `sheetFor`: the vault's own subject when its long recordings are kept elsewhere)
      const of = sheetOf(sheetFor);
      const rec = (await (await deviceRecorder()).list(of)).find((x) => x.id === id && x.state === "done");
      // (still being sent by the shell, the frame having stopped waiting: not given back while it goes)
      if (rec && !sendingNow.has(id)) for (const f of [...sheetFailed]) f(of, id);
    },
    now: mine,
    // (its own list failing says so; one it took over that can't be read is left out)
    recordings: async () => { const r = await deviceRecorder(); return [...await r.list(subject), ...(await Promise.all(inherits.map((s) => r.list(s).catch(() => [] as Rec[])))).flat()].map((x) => toKept(x, here)); },
    part: async (id, n) => (await deviceRecorder()).part(await by(id), id, n),
    rename: async (id, name) => (await deviceRecorder()).rename(await by(id), id, name),
    remove: async (id) => {
      await (await deviceRecorder()).remove(await by(id), id);
      // after the person confirmed removing a local recording, drop any unsent outbox attach referencing it
      await discardRecordingAttaches(id).catch(() => {});
    },
  };
}

/** Told when a quick sheet's recording, stopped, couldn't be sent to its note (DeviceSheets keeps it, with Send
 *  again): its sheet subject and id. */
const sheetFailed = new Set<(sheet: string, id: string) => void>();
export function onSheetSendFailed(f: (sheet: string, id: string) => void): () => void { sheetFailed.add(f); return () => { sheetFailed.delete(f); }; }

/** What was sent of a sheet's recording while it went, written beside it on the device (its note is then known
 *  after a restart, and to a kept recording's Send again). The note it went to, or null. */
export async function keepSent(sheet: string, id: string): Promise<{ vault: string; note: string; parts: number; transcribe: boolean; diarize?: Sent["diarize"] } | null> {
  const s = sentWhileGoing.get(id);
  if (!s) return null;
  await deviceRecorder().then((r) => r.note(sheet, id, s)).catch(() => {});
  return { vault: s.vault, note: s.note, parts: s.parts.length, transcribe: s.transcribe, ...(s.diarize !== undefined ? { diarize: s.diarize } : {}) };
}

/** What was sent of a recording, as this page last noted it (the device keeps a `sent` only beside one that is done): here, in this
 *  page, until it is done and noted on the device. */
const sentWhileGoing = new Map<string, Sent>();

/** One of this applet's recordings, for a send to `vault` (null: not one of its own). One still going can be sent
 *  too: the parts that are whole (vault.attachRecording, as a note made with the quick recorder fills while it goes). */
export async function recordingSource(subject: string, id: string, vault: string, inherits: readonly string[] = [], sheetFor: string = subject): Promise<RecordingSource | null> {
  const r = await deviceRecorder();
  // its own (or one it took over: `inherits`), or one its quick sheet made for a note (the sheet's own subject: never in
  // its list, and let go here once it is sent)
  // (`sheetFor`: the subject its quick sheet records under, when its long recordings are kept under another)
  const h = await holder([subject, ...inherits, sheetOf(sheetFor)], id);
  if (!h) return null;
  const of = h.of, found = h.rec;
  const going = found.state !== "done", sheet = of === sheetOf(sheetFor);
  // what this page sent is the newest it knows (every send's note lands here first; one on the device may have failed)
  const mem = sentWhileGoing.get(id);
  const rec = mem ? { ...found, sent: mem } : found;
  // stopped: what was sent while it went is kept beside it on the device now, before anything else can fail, so its
  // note is known after a restart too
  if (!going && rec.sent && rec.sent !== found.sent) await r.note(of, id, rec.sent).catch(() => {});
  return { vault, rec, subject, inherits: [...inherits], sheetFor, part: (n) => r.part(of, id, n), whole: () => r.whole(of, id),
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
export function tellLive(subject: string, emit: (going: Going | null) => void, inherits: readonly string[] = []): () => void {
  let told: { id: string; seq: number } | null = null;
  let background = false;
  void recordsInBackground().then((b) => { background = b; }, () => {});
  return watchLive(() => {
    const l = liveNow();
    if (!isOf(l, subject, inherits)) { if (told) { told = null; emit(null); } return; }
    const fresh = told && told.id === l.id ? Math.min(l.levels.length, Math.max(0, l.seq - told.seq)) : l.levels.length;
    told = { id: l.id, seq: l.seq };
    emit(toGoing(l, background, fresh ? l.levels.slice(-fresh) : []));
  });
}

/** A long recording kept on this device that belongs to (or was sent to) a vault being signed out of. */
export type KeptRecording = { subject: string; rec: Rec };

/** Long recordings kept on this device associated with `vaultKeys` (legacy Recorder, applet-owned recordings,
 *  quick-sheet leftovers, Capture recordings sent to those vaults, and all Capture recordings when signing out of the
 *  last vault on this device). Returns `[]` if the device recorder is unavailable. */
export async function keptRecordingsFor(vaultKeys: readonly string[], removingAllVaults: boolean, appletIds: readonly string[] = []): Promise<KeptRecording[]> {
  let r;
  try { r = await deviceRecorder(); } catch { return []; }
  const keySet = new Set(vaultKeys);
  const subjects = new Set<string>();
  for (const key of vaultKeys) {
    subjects.add(subjectOf(key, "parachute:recorder"));
    subjects.add(sheetOf(subjectOf(key, "parachute:capture")));
    subjects.add(sheetOf(subjectOf(key, "parachute:recorder")));
    // the applets known when the sign-out began (ForgetScope.appletIds): the wipe drops grants and the applet list as it runs
    for (const id of appletIds) { const s = subjectOf(key, id); subjects.add(s); subjects.add(sheetOf(s)); }
    const prefix = `${key}\u0000`;
    for (const s of deviceGrants().subjects()) {
      if (s.startsWith(prefix)) { subjects.add(s); subjects.add(sheetOf(s)); }
    }
    const read = appletsNow(key);
    if (read?.state === "ok") {
      for (const e of read.found.entries) {
        const s = subjectOf(key, e.noteId);
        subjects.add(s);
        subjects.add(sheetOf(s));
      }
    }
  }
  const found = new Map<string, KeptRecording>();
  for (const subject of subjects) {
    const list = await r.list(subject).catch(() => [] as Rec[]);
    for (const rec of list) found.set(`${subject}\u0000${rec.id}`, { subject, rec });
  }
  const captureList = await r.list(CAPTURE_RECORDINGS).catch(() => [] as Rec[]);
  for (const rec of captureList) {
    if (removingAllVaults || (rec.sent && keySet.has(rec.sent.vault))) {
      found.set(`${CAPTURE_RECORDINGS}\u0000${rec.id}`, { subject: CAPTURE_RECORDINGS, rec });
    }
  }
  return [...found.values()];
}

/** Remove the given kept recordings from this device (and any unsent outbox attachments pointing to them). */
export async function removeKeptRecordings(items: readonly KeptRecording[], clearCaptureMeta = false): Promise<void> {
  if (!items.length) return;
  const r = await deviceRecorder();
  const removedCaptureIds: string[] = [];
  for (const { subject, rec } of items) {
    await r.remove(subject, rec.id);
    await discardRecordingAttaches(rec.id).catch(() => {});
    if (subject === CAPTURE_RECORDINGS) removedCaptureIds.push(rec.id);
  }
  if (removedCaptureIds.length) {
    const remaining = await r.list(CAPTURE_RECORDINGS).catch(() => [] as Rec[]);
    if (clearCaptureMeta || remaining.length === 0) {
      await deviceSaved().clear(CAPTURE_RECORDINGS);
    } else {
      const saved = await deviceSaved().read(CAPTURE_RECORDINGS).catch(() => ({}) as Record<string, unknown>);
      const names = saved.names && typeof saved.names === "object" && !Array.isArray(saved.names) ? { ...(saved.names as Record<string, unknown>) } : null;
      if (names) {
        for (const id of removedCaptureIds) delete names[id];
        await deviceSaved().put(CAPTURE_RECORDINGS, { names: Object.keys(names).length ? names : null });
      }
    }
  }
}
