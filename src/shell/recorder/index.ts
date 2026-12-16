// The long recorder on this device (docs/design/RECORDER.md), one for the whole app: the native one where there is one
// (Android 10+), else the page's own. One recording at a time. While one goes, the shell says so on every screen with
// its own line (RecordingLine.tsx), outside every applet's frame, with Pause and Stop: an applet can start one only on
// the person's tap, and can never have one going unseen.
import { useSyncExternalStore } from "react";
import { inShell } from "../../vault/oauth";
import { nativeAvailable, nativeRecorder } from "./native";
import { idbSpool, webRecorder } from "./web";
import type { Live, Rec, RecorderBackend } from "./types";

let backend: Promise<RecorderBackend> | null = null;
/** For the tests: the recorder to use, or null for this device's own. */
export function setRecorderBackend(b: RecorderBackend | null) { backend = b ? Promise.resolve(b) : null; live = null; seq = 0; failures = 0; stopTicking(); }
export const deviceRecorder = (): Promise<RecorderBackend> =>
  (backend ??= (inShell() ? nativeAvailable().then((yes) => (yes ? nativeRecorder() : webRecorder(idbSpool()))) : Promise.resolve(webRecorder(idbSpool()))));

/** How many of the newest levels are kept for a screen that starts looking mid-recording: a minute. */
const KEEP = 600;
let live: Live | null = null;
let seq = 0;
let ticker: ReturnType<typeof setInterval> | null = null;
const subs = new Set<() => void>();
const stopTicking = () => { if (ticker) clearInterval(ticker); ticker = null; };

function set(next: Live | null) {
  // the levels gather here, so every listener has the last minute whenever it began listening
  if (next && live && next.id === live.id) next = { ...next, levels: [...live.levels, ...next.levels].slice(-KEEP) };
  live = next;
  seq = next ? next.seq : 0;
  for (const f of [...subs]) f();
}

/** Asks the recorder what is going now. While something is, it is asked again four times a second (the time and the
 *  meter are read, not pushed: the native recorder is another process, and keeps no listener of the page's). One ask
 *  at a time: a tick that comes while the last is unanswered gets that same answer, so no level is counted twice and
 *  an old answer can't land after a newer one. A recorder that can't be asked five times running is taken as gone.
 *  An ask with no answer in UNANSWERED_MS is let go and asked again (its answer, if it comes, is dropped): one answer
 *  lost between the recorder and the page (the quick sheet on the phone, 12-02, as the screen went off) held the clock,
 *  and every part's hand-off to the applet, for 25 minutes. Not counted as a failure: the recorder may only be slow.
 *  Nor is Android's own "The recorder didn't answer." (RecorderPlugin.kt: its service linked but slow, the screen just
 *  off): a recorder that died says so by its link going, which answers "nothing going". So a line whose answers are all
 *  lost goes on saying Recording, with its clock held, rather than end a recording that may still be going; the
 *  recording itself is on the device, and Android's notification can stop it. */
let asking: Promise<Live | null> | null = null;
let failures = 0;
const UNANSWERED_MS = 4000;
export const UNANSWERED: unique symbol = Symbol("unanswered");
/** Android's answer when its recorder is linked but didn't answer in a second (RecorderPlugin.kt `state`). */
const LATE: RegExp = /didn't answer/;
export const isLate = (e: unknown) => LATE.test(String((e as Error)?.message ?? e));
/** `f()`, asked again (half a second apart, ten times at the most) while the recorder answers late. */
export async function askedAgain<T>(f: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await f(); } catch (e) { if (!isLate(e) || i >= 9) throw e; await new Promise((r) => setTimeout(r, 500)); }
  }
}
/** What `p` answers, or UNANSWERED after `ms` (an answer lost between the recorder and the page never comes). */
export function answerWithin<T>(p: Promise<T>, ms = UNANSWERED_MS): Promise<T | typeof UNANSWERED> {
  let wait: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<typeof UNANSWERED>((res) => { wait = setTimeout(() => res(UNANSWERED), ms); })]).finally(() => clearTimeout(wait));
}
export function refreshLive(): Promise<Live | null> {
  return (asking ??= (async () => {
    try {
      const r = await deviceRecorder();
      let now: Live | null;
      try {
        const said = await answerWithin(r.status(live ? seq : 0).catch((e: unknown): typeof UNANSWERED => { if (isLate(e)) return UNANSWERED; throw e; }));
        if (said === UNANSWERED) {
          console.warn(`recorder: a status ask had no answer (in ${UNANSWERED_MS} ms, or the recorder was late); asked again`);
          if (live && !ticker) ticker = setInterval(() => { void refreshLive(); }, 250);
          return live;
        }
        now = said;
        failures = 0;
      } catch {
        if (++failures < 5) {
          // (asked again all the same: a line that says Recording is never left without its clock)
          if (live && !ticker) ticker = setInterval(() => { void refreshLive(); }, 250);
          return live;
        }
        now = null;
      }
      set(now);
      if (now && !ticker) ticker = setInterval(() => { void refreshLive(); }, 250);
      if (!now) stopTicking();
      return now;
    } finally { asking = null; }
  })());
}

export const liveNow = () => live;
export function watchLive(f: () => void): () => void { subs.add(f); return () => { subs.delete(f); }; }
/** The recording going now, for the shell's own screens. */
export const useLive = (): Live | null => useSyncExternalStore(watchLive, liveNow, liveNow);

/** The applet whose quick sheet (views/DeviceSheets.tsx) is recording, marked before it starts: while its screen is
 *  shown, the sheet shows its own time, Pause/Resume, Cancel and Send so the shell's line doesn't say it twice; while
 *  the person navigates to another screen, the shell's line (RecordingLine.tsx) docks it with Pause/Resume, Return, and Send. */
export type SheetControl = {
  subject: string;
  name: string;
  /** Its screen's address, for Return. */
  href: string | null;
  /** Its screen is the one on screen: the sheet says it all, and the line stays out of the way. */
  shown: boolean;
  /** Send may be pressed (SEND_ARM_MS after it opened). */
  armed: boolean;
  sending: boolean;
  /** It stopped by itself (the most it may be, the microphone went) while waiting for Send. */
  stopped: boolean;
  /** A Send failed: it is kept, for Send again. */
  failed: boolean;
  send: () => void;
};
/** Every sheet open now, by its token (one per applet's screen; one stopped waits for Send while another records). */
const sheets = new Map<number, SheetControl>();
let token = 0;
const told = () => { for (const f of [...subs]) f(); };
/** The subject the quick sheet records under for an applet: its own, apart from the applet's long recordings. */
export const sheetOf = (subject: string) => `${subject}\u0000sheet`;
/** Marks a sheet as recording; its token updates or clears only that mark. */
export function markSheet(info: SheetControl): number { sheets.set(++token, info); told(); return token; }
export function updateSheet(t: number, patch: Partial<Omit<SheetControl, "subject">>) {
  const was = sheets.get(t);
  if (!was || (Object.keys(patch) as (keyof typeof patch)[]).every((k) => was[k] === patch[k])) return;
  sheets.set(t, { ...was, ...patch });
  told();
}
export function unmarkSheet(t: number) { if (sheets.delete(t)) told(); }
/** The sheet the shell's line speaks for: the one whose recording is going, else the newest not stopped, else the newest. */
// (the native recorder says a subject with " | " for its NUL: services/shellNative.ts plainSubject)
const plain = (s: string) => s.replace(/\u0000/g, " | ");
const recordingSheet = (newest: SheetControl[]) => {
  const going = liveNow();
  return newest.find((x) => going && !x.stopped && plain(x.subject) === plain(going.subject)) ?? newest.find((x) => !x.stopped) ?? null;
};
export function sheetControl(): SheetControl | null {
  const newest = [...sheets.values()].reverse();
  return recordingSheet(newest) ?? newest[0] ?? null;
}
/** The subject of the quick sheet recording now (not one stopped and waiting for Send). */
export const sheetRecording = (): string | null => recordingSheet([...sheets.values()].reverse())?.subject ?? null;
/** The screens of every sheet open now (shell/kept.tsx keeps them while they wait for Send). */
export const sheetScreens = (): string[] => [...sheets.values()].flatMap((x) => (x.href ? [x.href] : []));
export const useSheetControl = (): SheetControl | null => useSyncExternalStore(watchLive, sheetControl, sheetControl);

/** Whether a recording here goes on with the screen off and the app in the background. */
export const recordsInBackground = async () => (await deviceRecorder()).background;

/** After a change, the state is asked afresh: an ask sent before the change (and answered after it) is let land first. */
const afterChange = async () => { await asking?.catch(() => {}); return refreshLive(); };

export async function startRecording(subject: string, name: string): Promise<Live> {
  const l = await (await deviceRecorder()).start(subject, name);
  await asking?.catch(() => {});
  set(l);
  await refreshLive();
  return l;
}
/** `subject`: the applet asking, for its own recording only; none: the shell's own line, for whichever is going. */
export async function pauseRecording(subject: string | null = null) { await (await deviceRecorder()).pause(subject); await afterChange(); }
export async function resumeRecording(subject: string | null = null) { await (await deviceRecorder()).resume(subject); await afterChange(); }
export async function stopRecording(subject: string | null = null): Promise<Rec | null> {
  const rec = await (await deviceRecorder()).stop(subject);
  await afterChange();
  return rec;
}

export type { Live, Rec, RecorderBackend, Sent } from "./types";
