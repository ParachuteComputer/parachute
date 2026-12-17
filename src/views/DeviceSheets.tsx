// The shell's own sheets over a running applet for what it asks of this device (docs/design/KEYRING.md "Voice, files,
// links, storage"): the recorder (`voice.record`) and the file picker (`app.pick`). Both run in the shell's document,
// never the frame. The recorder opens only on the person's tap in the applet (AppletScreen's tappingIn: live user
// activation, the focus in that applet's frame) and starts recording at once, as the Uni app's microphone button does;
// the applet gets the recording only on Send. It records on the device's own recorder (shell/recorder), so the sound is
// on the device as it is heard, in parts, never held in memory, and on Android it goes on with the screen off. It has
// no length of its own. An applet that makes a note of it (`voice.record({id})`, the kit's Record with `note`) is told
// of each part as it is whole and sends it at once, so the words are there by the time Send is pressed. It rests at the foot of the applet's screen, never over it, so the applet
// can still be read and scrolled while it records. Beside useShellSheets (ShellSheets.tsx), which draws the approvals'.
// Every word is the app's. Nothing pulses or loops: the recorder says what it is doing in words, a running time, and
// the shape of what it has heard so far.
//
// Leaving the screen while it records never throws the recording away (T-476, T-804), however the person leaves (the
// top bar's Back, a tab on the bar, the phone's Back). A screen kept running (shell/kept.tsx, which keeps this one
// while its recording waits) only hides: the recording goes on, and the shell's line (RecordingLine.tsx) says it, with
// Pause, Return and Send (once stopped, kept, with Return and Send). A screen that goes (or whose frame is made again)
// leaves the recording in `held`, which this applet's screen shows on coming back: the frame that asked for it is gone,
// so it can't be sent, but it can be saved or let go.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { bareName, FILE_MAX, mediaType, PICK_MAX } from "../applet/files";
import { isPhotoType, strippedFile, stripPhotoExif } from "../applet/stripExif";
import type { ChosenFile, PickedFile } from "../applet/modules/app";
import { UPLOAD_MAX } from "../applet/upload";
import type { Recording, RecordingKept } from "../applet/modules/voice";
import { isPhone, saveFileOut } from "../shell/device";
import { useModalFocus } from "../shell/modalFocus";
import { keepSent, onSheetSendFailed } from "../shell/recorder/forApplet";
import { sendingNow } from "../shell/recorder/send";
import { clock } from "../shell/RecordingLine";
import { answerWithin, askedAgain, deviceRecorder, markSheet, pauseRecording, recordsInBackground, refreshLive, resumeRecording, sheetOf, startRecording, stopRecording, UNANSWERED, unmarkSheet, updateSheet, useLive, type Rec } from "../shell/recorder";
import { partSeconds, QUIET_S } from "../shell/recorder/types";
import { unsentForRecording } from "../vault/outbox";
import { refusedWords } from "../vault/refused";
import { deviceOutbox } from "../vault/outbox/store";
import type { DiarizeOption } from "../vault/transcription";

/** `tell(sealed, recording)`: the applet makes a note of it (`voice.record({id})`), and is told each time a part is
 *  whole, so it can send it while the recording goes on. */
type Tell = (sealed: number, recording: string) => void;
type Asking =
  | { kind: "record"; id: number; max: number | null; tell?: Tell; done: (r: Recording | RecordingKept | null) => void }
  | { kind: "pick"; id: number; accept: string[]; multiple: boolean; max: number; note?: string; camera?: boolean; done: (files: PickedFile[]) => void }
  // a pick the app carries (`app.pick({bytes: false})`, then `vault.upload`): the files themselves, never read here
  | { kind: "choose"; id: number; accept: string[]; multiple: boolean; camera?: boolean; done: (files: ChosenFile[]) => void };
let asks = 0;

export { levelOf, recorderMime } from "../shell/recorder/sound";

type Phase = "starting" | "recording" | "stopped" | "failed";
/** Why a recording stopped before Send: the app went to the background where this device can't record there (a
 *  browser, the screen locked), it reached the most the applet asked for, the microphone went (a call took it, say),
 *  or the storage is full. What was recorded is kept. */
type Stopped = "away" | "max" | "mic" | "storage";
const STOPPED: Record<Stopped, string> = {
  away: "Stopped when Parachute went to the background.",
  max: "Stopped at the most it may be.",
  mic: "The microphone stopped.",
  storage: "Stopped: this device is out of room.",
};

/** A recording whose screen went before it was sent, with no frame left to send it to: kept on this device by the
 *  device's recorder (shell/recorder) and listed here per applet's screen until it is saved or let go. */
type Held = { subject: string; id: string; seconds: number; type: string; parts: number; /** Why it wasn't sent, when not because its screen went. */ why?: string;
  /** The note part of it reached (a note's recording whose send after Send failed): Send again goes on there. */ to?: { vault: string; note: string; transcribe?: boolean; diarize?: DiarizeOption } };
const held = new Map<string, Held[]>();
const NONE: Held[] = [];
const heldWatchers = new Set<() => void>();
/** Hold one for a screen, after any already held there (a second one never replaces the first). */
/** A held recording's note, and what it says of it, from what was sent of it. */
const sentTo = (s: { vault: string; note: string; parts: unknown[] | number; transcribe?: boolean; diarize?: DiarizeOption }): Pick<Held, "to" | "why"> =>
  ({ to: { vault: s.vault, note: s.note, ...(s.transcribe !== undefined ? { transcribe: s.transcribe } : {}), ...(s.diarize !== undefined ? { diarize: s.diarize } : {}) }, why: (typeof s.parts === "number" ? s.parts : s.parts.length) ? "Part of it is on its note; the rest is kept here." : "It isn't on its note yet." });
const hold = (key: string, h: Held) => {
  const was = (held.get(key) ?? []).find((x) => x.id === h.id);
  // held already: only its note, once known, is added
  if (was) { if (!was.to && h.to) { held.set(key, (held.get(key) ?? []).map((x) => (x === was ? { ...x, to: h.to, why: h.why } : x))); heldWatchers.forEach((f) => f()); } return; }
  held.set(key, [...(held.get(key) ?? []), h]);
  heldWatchers.forEach((f) => f());
};
const release1 = (key: string) => { const [, ...rest] = held.get(key) ?? []; if (rest.length) held.set(key, rest); else held.delete(key); heldWatchers.forEach((f) => f()); };
const useHeld = (key: string): Held[] => useSyncExternalStore((f) => { heldWatchers.add(f); return () => { heldWatchers.delete(f); }; }, () => held.get(key) ?? NONE);
/** Recordings handed to the applet to send from the device (`RecordingKept`): it removes each once sent. And those
 *  let go here (their removal from the device may still be on its way). Neither is held again. */
const handed = new Set<string>();
/** The recordings a sheet is open on now (stopped by itself, it waits there for Send): never left over. */
const openNow = new Set<string>();
// a note's recording whose send after Send failed is no longer the applet's to send: its screen keeps it again
let rescan = 0;
const rescanWatchers = new Set<() => void>();
onSheetSendFailed((_of, id) => { handed.delete(id); rescan++; rescanWatchers.forEach((f) => f()); });
const useRescan = () => useSyncExternalStore((f) => { rescanWatchers.add(f); return () => { rescanWatchers.delete(f); }; }, () => rescan);
/** Test hook: what is held for a screen. */
export const heldFor = (key: string): Held[] => held.get(key) ?? NONE;
/** How long after the sheet opens Send waits: a quick second tap on the applet's button can't send a blink of sound. */
export const SEND_ARM_MS = 400;
/** The shape drawn while it records: one bar per tenth of a second, the newest at the right. */
const BARS = 48;
const ending = (ext: string) => (/ogg/.test(ext) ? "ogg" : /mp4/.test(ext) ? "m4a" : "webm");

/** The applet's quick recorder, on the device's own (shell/recorder: Android's service, else the page's, both keeping
 *  the sound on the device in parts as it is heard, never in memory). No length but the one the applet asks for. */
function RecorderSheet({ name, subject, max, tell, away: left, href, transcriptionNotice, keep, done }: { name: string; subject: string; max: number | null; tell?: Tell; away: boolean; href?: string | null; transcriptionNotice?: string | null; keep: (h: Held) => void; done: (r: Recording | RecordingKept | null) => void }) {
  const [phase, setPhase] = useState<Phase>("starting");
  const [why, setWhy] = useState("");
  const [stopped, setStopped] = useState<Stopped | null>(null);
  const [secs, setSecs] = useState(0);
  // how many parts the applet was told of (it sends each as it is told): from the first, its words are on their way
  const [told, setTold] = useState(0);
  const [pausing, setPausing] = useState(false);
  const [sending, setSending] = useState(false);
  const [armed, setArmed] = useState(false);
  // a Send that failed (said on the sheet, and on the shell's line while the sheet is out of sight)
  const [failedSend, setFailedSend] = useState(false);
  const live = useLive();
  const id = useRef<string | null>(null);
  const background = useRef(false);
  // the recording as kept, once it is stopped (by Send, or by itself)
  const ended = useRef<Promise<Rec | null> | null>(null);
  // the recording's id once the microphone is open (null: it couldn't start)
  const begun = useRef<Promise<string | null> | null>(null);
  // the person answered it (Send, Cancel): what is left of it is theirs. Else its screen went: it is held
  const answered = useRef(false);
  const gone = useRef(false);
  const tellRef = useRef(tell);
  const toldRef = useRef(0);
  // about where the last whole part ended (seconds into the recording): the next ends a part's length after it
  const toldAt = useRef(0);
  const mark = useRef(0);
  const looking = useRef<{ at: number; busy: boolean }>({ at: 0, busy: false });
  const phaseRef = useRef<Phase>(phase);
  phaseRef.current = phase;
  const armedRef = useRef(armed);
  armedRef.current = armed;
  const sendingRef = useRef(false);
  // the stop has answered (end): read on unmount, which may come before a render says "stopped"
  const stoppedNow = useRef(false);
  const sendRef = useRef<() => Promise<void>>(async () => {});

  /** This recording as the device keeps it (null: nothing was heard, or it is gone). */
  const kept = async (): Promise<Rec | null> => (id.current ? (await (await deviceRecorder()).list(subject)).find((r) => r.id === id.current) ?? null : null);
  const end = (reason: Stopped | null) => (ended.current ??= (async () => {
    if (reason) setStopped(reason);
    // (a recorder that answers late is asked again: a late answer isn't "nothing kept")
    const r = await askedAgain(() => stopRecording(subject)).catch(() => null);
    // (stopped by itself already: the microphone went, the storage ran out)
    return r && r.id === id.current ? r : (await askedAgain(kept).catch(() => null));
  })().then((r) => {
    stoppedNow.current = true;
    // kept: marked still, so out of sight the shell's line says it (with Return and Send) until the sheet goes
    if (gone.current || !r) unmarkSheet(mark.current);
    if (!gone.current) { setPhase("stopped"); if (r) setSecs(r.seconds); }
    return r;
  }));

  // it records from the moment the sheet opens: the tap that opened it was the person's, in the applet (tappingIn)
  useEffect(() => {
    let mounted = true;
    begun.current = (async () => {
      try {
        // (marked before it goes live: while shown the sheet owns the UI; while away, RecordingLine docks it)
        // (one mark for this sheet: an effect run twice, as React's strict mode does, leaves no other)
        if (mark.current) unmarkSheet(mark.current);
        mark.current = markSheet({ subject, name, href: href ?? null, shown: !left, armed: false, sending: false, stopped: false, failed: false, send: () => void sendRef.current() });
        const l = await startRecording(subject, "");
        id.current = l.id;
        openNow.add(l.id);
        background.current = await recordsInBackground().catch(() => false);
        if (mounted) setPhase("recording");
        return l.id;
      } catch (e) {
        unmarkSheet(mark.current);
        if (mounted) { setWhy(e instanceof Error && e.message ? e.message : "The microphone couldn't be opened."); setPhase("failed"); }
        return null;
      }
    })();
    // its screen went (not answered): stop, and keep what was heard for the way back
    return () => {
      mounted = false; gone.current = true;
      // stopped already (Send, or by itself): nothing of it is going, so the shell's line lets it go
      if (stoppedNow.current) unmarkSheet(mark.current);
      if (answered.current) return;
      void begun.current?.then(async (rid) => {
        if (!rid || answered.current) return;
        try { const r = await end(null); if (r) await keepHeld(r); } finally { openNow.delete(rid); }
      });
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // keep the shell's docked recording bar in sync with whether this sheet is on screen and ready to send
  useEffect(() => {
    if (!mark.current) return;
    // (Send only once it records: before, the sheet's own Send does nothing either)
    updateSheet(mark.current, { name, href: href ?? null, shown: !left, armed: armed && phase !== "starting" && phase !== "failed", sending, stopped: phase === "stopped", failed: failedSend });
  }, [name, href, left, armed, sending, phase, failedSend]);

  const mine = live && id.current && live.id === id.current ? live : null;
  const paused = phase === "recording" && mine?.state === "paused";
  // the running time; the most the applet asked for; a part made whole, told to the applet; and the recording ended
  // by itself (the microphone went, the storage ran out), said with what was kept
  useEffect(() => {
    if (phase !== "recording") return;
    if (!mine) { if (!ended.current) void answerWithin(kept()).then((r) => end(r !== UNANSWERED && r?.stopped === "storage" ? "storage" : "mic"), () => end("mic")); return; }
    setSecs(mine.seconds);
    if (max !== null && mine.seconds >= max) { void end("max"); return; }
    // a part ends in a pause within its last half minute: from then on, looked for every three seconds
    const from = toldAt.current + partSeconds() - Math.min(QUIET_S, partSeconds() / 4);
    const l = looking.current;
    if (!tellRef.current || mine.seconds < from || l.busy || mine.seconds - l.at < 3) return;
    l.busy = true; l.at = mine.seconds;
    // (let go after a few seconds without an answer, so one lost answer doesn't stop the parts going: the next look asks again)
    void answerWithin(kept()).then((r) => {
      if (r === UNANSWERED) return;
      const whole = r && r.state !== "done" ? r.sealed ?? Math.max(0, r.parts - 1) : 0;
      if (r && whole > toldRef.current && !ended.current) { toldRef.current = whole; toldAt.current = l.at; setTold(whole); tellRef.current?.(whole, r.id); }
    }, () => {}).finally(() => { l.busy = false; });
  }, [mine, phase]); // eslint-disable-line react-hooks/exhaustive-deps

  // Another tab or window in front (a computer's browser, the Mac app): it goes on recording, as a browser records
  // there (one that mutes the microphone meanwhile pauses it, web.ts, and its unmute goes on), and is asked afresh on
  // coming back. A phone's browser or webview may freeze the page out of sight: there it stops and keeps what was
  // recorded, for Send or Cancel on coming back (Android's own recorder goes on with the screen off). Closing the page
  // stops it everywhere, and keeps it.
  useEffect(() => {
    if (phase !== "recording" || background.current) return;
    const phone = isPhone();
    const away = () => { if (document.visibilityState === "hidden") { if (phone) void end("away"); } else void refreshLive(); };
    if (phone) away();
    const hide = () => void end("away");
    document.addEventListener("visibilitychange", away);
    addEventListener("pagehide", hide);
    return () => { document.removeEventListener("visibilitychange", away); removeEventListener("pagehide", hide); };
  }, [phase]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Held for the way back; one whose words went to a note already keeps that note, for Send again. */
  const keepHeld = async (r: Rec) => {
    const to = (toldRef.current > 0 ? await keepSent(subject, r.id).catch(() => null) : null) ?? r.sent ?? null;
    keep({ subject, id: r.id, seconds: r.seconds, type: r.type, parts: r.parts, ...(to ? sentTo(to) : {}) });
  };
  const drop = async (r: Rec | null) => { if (r) await (await deviceRecorder()).remove(subject, r.id).catch(() => {}); };
  const togglePause = () => {
    if (phase !== "recording" || pausing || sending) return;
    setPausing(true);
    void askedAgain(() => (paused ? resumeRecording(subject) : pauseRecording(subject)))
      .catch(() => {})
      .finally(() => { if (!gone.current) setPausing(false); });
  };
  const cancel = () => {
    answered.current = true;
    // (still opening the microphone: stopped and let go once it is open). Never held after: it was let go
    void begun.current?.then(async (rid) => { if (rid) { handed.add(rid); openNow.delete(rid); await drop(await end(null)); } else unmarkSheet(mark.current); });
    done(null);
  };
  const send = async () => {
    if (sendingRef.current || !armedRef.current || phaseRef.current === "starting" || phaseRef.current === "failed") return;
    sendingRef.current = true;
    setSending(true); setFailedSend(false);
    // answered from the tap: the screen going while it stops (or its parts are read) doesn't also hold it
    answered.current = true;
    const r = await end(null);
    // answered: no look for what the sheet left (another's failed send asks for one) takes it as left over; and
    // whatever the stop said, the sheet no longer holds it open
    if (id.current) openNow.delete(id.current);
    if (r) handed.add(r.id);
    // the screen went meanwhile: nobody is waiting for it, so it is held for the way back
    const heldNow = () => { if (r && gone.current) { void keepHeld(r); return true; } return false; };
    if (!r) { done(null); return; }
    if (heldNow()) return;
    // made for a note, however short: the applet sends it from the device, and it stays here until its vault has it
    // (or the outbox keeps it for later). A send the vault refuses brings it back to this screen, with Send again: the
    // sound is never only in memory (T-700 P0-1)
    if (tellRef.current) { handed.add(r.id); done({ recording: r.id, type: r.type, duration: Math.round(r.seconds * 10) / 10, parts: r.parts }); return; }
    try {
      const dev = await deviceRecorder();
      // the one file; and for a longer one its parts too, for a place that takes sound a part at a time (Buzz)
      const one = await dev.whole(subject, r.id);
      // longer than a part and not kept as one file (its whole recorder failed): not sent as less than it is
      if (!one) { keep({ subject, id: r.id, seconds: r.seconds, type: r.type, parts: r.parts, why: "It couldn't be kept as one file, so it wasn't sent." }); done(null); return; }
      const parts: ArrayBuffer[] = [];
      if (r.parts > 1) for (let n = 0; n < r.parts; n++) parts.push((await dev.part(subject, r.id, n)).bytes);
      if (heldNow()) return;
      await drop(r);
      done({ bytes: one.bytes, type: r.type, duration: Math.round(r.seconds * 10) / 10, ...(parts.length > 1 ? { parts } : {}) });
    } catch {
      answered.current = false; sendingRef.current = false; setSending(false);
      if (heldNow()) return;
      setFailedSend(true);
      setWhy("It couldn't be read just now. It is kept on this device: try Send again.");
    }
  };
  sendRef.current = send;
  useEffect(() => { const t = setTimeout(() => setArmed(true), SEND_ARM_MS); return () => clearTimeout(t); }, []);
  const going = phase === "recording";
  const levels = (mine?.levels ?? []).slice(-BARS);
  return (
    // not over the applet but at the foot of its screen, beside it: what it shows (the message being answered) still
    // scrolls under a finger while it records, and the frame above is shortened so its foot stays in sight (T-476)
    <div className="recorder-dock">
      <section className="sheet device-sheet recorder" role="dialog" aria-modal="false" aria-label={`Recording for ${name}`}>
        {/* one row: what it is doing and its time, then Cancel, Pause/Resume and Send; the talk above keeps the most of the screen.
            Its name ("Recording for Rooms") is the dialog's label, not a heading that says "Recording" twice */}
        <div className="record-head">
          {phase === "starting" && <p className="quiet" role="status">Opening the microphone…</p>}
          {(phase === "recording" || phase === "stopped") && (
            <p className="record-time" role="timer" aria-label={going ? (paused ? "Recording paused" : "Recording time") : "Recorded time"}>
              <strong>{going ? (paused ? "Paused" : mine?.held ? "Waiting for the microphone" : "Recording") : "Recorded"}</strong> {clock(secs)}{max !== null && <span className="quiet"> of {clock(max)}</span>}
            </p>
          )}
          {phase === "failed" && <p role="alert">{why}</p>}
          <div className="grant-actions">
            {/* once its words are going to the applet there is nothing to take back: Send finishes it */}
            {(told === 0 || phase === "failed") && <button type="button" className="quiet-button" disabled={sending} onClick={cancel}>{phase === "failed" ? "Close" : "Cancel"}</button>}
            {phase === "recording" && <button type="button" className="quiet-button" disabled={pausing || sending} onClick={togglePause}>{paused ? "Resume" : "Pause"}</button>}
            {phase !== "failed" && <button type="button" className="primary" disabled={!armed || phase === "starting" || sending} onClick={() => void send()}>Send</button>}
          </div>
        </div>
        {(phase === "recording" || phase === "stopped") && levels.length > 0 && (
          <svg className="record-shape" viewBox={`0 0 ${BARS * 3} 24`} preserveAspectRatio="none" aria-hidden="true">
            {levels.map((l, i) => { const h = Math.max(1.5, l * 24); return <rect key={i} x={(BARS - levels.length + i) * 3} y={(24 - h) / 2} width="2" height={h} rx="1" />; })}
          </svg>
        )}
        {phase === "stopped" && stopped && <p className="quiet small" role="status">{`${STOPPED[stopped]} What was recorded is here.`}</p>}
        {phase !== "failed" && why && <p role="alert">{why}</p>}
        {phase !== "failed" && transcriptionNotice && <p className="quiet small" role="status">{transcriptionNotice}</p>}
        {phase !== "failed" && <p className="quiet small">{told > 0 ? `${transcriptionNotice ? "It's" : "Its words are"} going to ${name} as you speak.` : `${name} gets it only when you press Send.`}</p>}
      </section>
    </div>
  );
}

/** A recording whose screen went before it was sent: the applet that asked for it isn't waiting any more, so it can be
 *  kept as a file or let go, not sent. At the foot of the applet's screen, as the recorder is. */
/** `resend(note, id, o)`: the recording sent again onto its note, as its applet would (its grant judges it), or none.
 *  `o`: what it was sent with (its words asked, the speakers hint) and what it is (its type, how long), for the applet
 *  to be told it landed. */
export type Resend = (note: string, id: string, o: { transcribe?: boolean; diarize?: DiarizeOption; type: string; seconds: number }) => Promise<unknown>;
function HeldSheet({ name, held: h, more, resend, onGone }: { name: string; held: Held; more: number; resend?: Resend; onGone: () => void }) {
  const [saved, setSaved] = useState<string | null>(null);
  const [why, setWhy] = useState("");
  const [busy, setBusy] = useState(false);
  const save = () => {
    setBusy(true); setWhy("");
    const base = `Recording for ${name} ${new Date().toISOString().slice(0, 16).replace("T", " ")}`;
    void (async () => {
      const dev = await deviceRecorder();
      let last = "";
      // (a long one is saved as the files the device keeps it in, one after another)
      for (let n = 0; n < h.parts; n++) last = await saveFileOut(`${base}${h.parts > 1 ? ` ${n + 1}` : ""}.${ending(h.type)}`, (await dev.part(h.subject, h.id, n)).bytes, h.type);
      return h.parts > 1 ? `${h.parts} files, the last ${last}` : last;
    })().then(setSaved, () => setWhy("It couldn't be saved. It is still kept here.")).finally(() => setBusy(false));
  };
  const gone = () => {
    if (sendingNow.has(h.id)) { setWhy("It is still being sent. Wait a moment."); return; }
    handed.add(h.id);
    void deviceRecorder().then((d) => d.remove(h.subject, h.id)).catch(() => {});
    onGone();
  };
  const canResend = !!h.to && !!resend;
  // onto the note part of it reached, from where it stopped (the note's words go on in the same paragraph)
  const sendAgain = () => {
    const to = h.to;
    if (!to || !resend) return;
    setBusy(true); setWhy("");
    void resend(to.note, h.id, { ...(to.transcribe !== undefined ? { transcribe: to.transcribe } : {}), ...(to.diarize !== undefined ? { diarize: to.diarize } : {}), type: h.type, seconds: h.seconds })
      .then(() => { handed.add(h.id); onGone(); }, (e: unknown) => setWhy(`It couldn't be sent: ${refusedWords(e)}. It is still kept here.`)).finally(() => setBusy(false));
  };
  return (
    <div className="recorder-dock">
      <section className="sheet device-sheet recorder" role="dialog" aria-modal="false" aria-label={`Kept recording for ${name}`}>
        <div className="record-head">
          <p className="record-time" role="timer" aria-label="Recorded time"><strong>Recorded</strong> {clock(h.seconds)}</p>
          <div className="grant-actions">
            {saved === null ? <>
              <button type="button" className="quiet-button" onClick={gone}>Discard</button>
              <button type="button" className={canResend ? "quiet-button" : "primary"} disabled={busy} onClick={save}>Save a copy</button>
              {canResend && <button type="button" className="primary" disabled={busy} onClick={sendAgain}>Send again</button>}
            </> : <button type="button" className="primary" onClick={gone}>Done</button>}
          </div>
        </div>
        {why && <p role="alert">{why}</p>}
        <p className="quiet small" role="status">{saved === null
          ? `Your recording is kept. ${h.why ?? `${name} had closed before you sent it.`} ${canResend ? "Send it again, save a copy, or discard it." : "Save a copy, or discard it."}${more ? ` ${more} more kept after it.` : ""}`
          : `Saved as ${saved}.`}</p>
      </section>
    </div>
  );
}

const IMAGE_ACCEPT_EXTS = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".heic", ".heif", ".avif"]);

/** True when the pick accepts photos (unrestricted pick, camera hint, or any image MIME/extension). */
function acceptsPhotos(accept: readonly string[], camera?: boolean): boolean {
  if (camera || accept.length === 0) return true;
  return accept.some((a) => {
    const lower = a.toLowerCase();
    return lower.startsWith("image/") || IMAGE_ACCEPT_EXTS.has(lower);
  });
}

async function readFileBytes(f: File): Promise<ArrayBuffer> {
  if (typeof f.arrayBuffer === "function") return f.arrayBuffer();
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as ArrayBuffer);
    r.onerror = () => reject(r.error ?? new Error("read failed"));
    r.readAsArrayBuffer(f);
  });
}

/** Unified one-shot Attach sheet (T-765 Phase 1): presents Take photo, Choose photo, and Choose file when photos are
 *  allowed, stripping photo EXIF location and timestamp metadata by default unless the person turns on "Keep where and
 *  when it was taken". `done` with the bytes read (`app.pick`), or with `chosen` the files as handles
 *  (`app.pick({bytes: false})`: the app uploads them itself, in pieces, up to UPLOAD_MAX). */
function PickSheet({ name, accept, multiple, max, note, camera, done, chosen: keep }: { name: string; accept: string[]; multiple: boolean; max: number; note?: string; camera?: boolean; done: (files: PickedFile[]) => void; chosen?: (files: ChosenFile[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const [why, setWhy] = useState("");
  const [busy, setBusy] = useState(false);
  const [keepMetadata, setKeepMetadata] = useState(false);
  const keepMetaRef = useRef(keepMetadata);
  keepMetaRef.current = keepMetadata;
  useModalFocus(dialogRef, () => { if (!busy) done([]); });

  const photosAllowed = acceptsPhotos(accept, camera);
  const onlyPhotos = accept.length > 0 && accept.every((a) => a.toLowerCase().startsWith("image/") || IMAGE_ACCEPT_EXTS.has(a.toLowerCase()));
  const phone = isPhone();
  const what = camera ? (multiple ? "photos" : "a photo") : (multiple ? "files" : "a file");
  const effectiveAccept = accept.join(",") || (camera ? "image/*" : undefined);
  const imageAccept = accept.filter((a) => a.toLowerCase().startsWith("image/") || IMAGE_ACCEPT_EXTS.has(a.toLowerCase())).join(",") || "image/*";

  const triggerPick = (mode: "camera" | "photo" | "file") => {
    const el = input.current;
    if (!el || busy) return;
    if (mode === "camera") {
      el.accept = "image/*";
      el.setAttribute("capture", "environment");
    } else if (mode === "photo") {
      el.accept = imageAccept;
      el.removeAttribute("capture");
    } else {
      if (effectiveAccept) el.accept = effectiveAccept;
      else el.removeAttribute("accept");
      el.removeAttribute("capture");
    }
    el.click();
  };

  const chosen = async (list: FileList | null) => {
    const files = Array.from(list ?? []);
    if (!files.length) return;
    if (files.length > PICK_MAX) { setWhy(`Choose at most ${PICK_MAX} files.`); return; }
    const big = files.find((f) => f.size > max);
    if (big) { setWhy(`${big.name} is over ${size(max)}. Choose a smaller one.`); return; }
    const empty = files.find((f) => !f.size);
    if (empty) { setWhy(`${empty.name} is empty. Choose another.`); return; }
    const keepMeta = keepMetaRef.current;
    const resolveType = (f: File) => mediaType(f.type) ?? BY_ENDING[f.name.split(".").pop()?.toLowerCase() ?? ""] ?? "application/octet-stream";

    if (keep) {
      setBusy(true);
      try {
        // a photo (up to FILE_MAX: it is read whole to strip) goes without where and when it was taken
        const out = await Promise.all(files.map((f) => keepMeta ? f : strippedFile(f, resolveType(f), FILE_MAX)));
        keep(out.map((f) => ({ name: bareName(f.name), type: resolveType(f), size: f.size, file: f })));
      } catch { setBusy(false); setWhy("That file couldn't be read. Choose it again."); }
      return;
    }

    setBusy(true);
    try {
      const out = await Promise.all(files.map(async (f): Promise<PickedFile> => {
        const type = resolveType(f);
        const name = bareName(f.name);
        const raw = await readFileBytes(f);
        if (!keepMeta && isPhotoType(type, raw)) {
          const cleaned = await stripPhotoExif(raw, type, name);
          return { name: cleaned.name, type: cleaned.type, bytes: cleaned.bytes };
        }
        return { name, type, bytes: raw };
      }));
      done(out);
    } catch { setBusy(false); setWhy("That file couldn't be read. Choose it again."); }
  };

  return (
    <div className="sheet-scrim sheet-over-frames" role="presentation" onClick={(e) => { if (e.target === e.currentTarget && !busy) done([]); }}>
      <section ref={dialogRef} tabIndex={-1} className="sheet device-sheet" role="dialog" aria-modal="true" aria-label={`${name} asks for ${what}`}>
        <h2>{name} asks for {what}</h2>
        <p className="quiet">{note ? `${note} At most ${size(max)}.` : keep ? `Parachute puts what you choose here into your vault, at most ${size(max)}${multiple ? ` a file, up to ${PICK_MAX} files` : ""}. ${name} gets its name and where it went, not the file itself.` : `It gets only what you choose here${multiple ? `, up to ${PICK_MAX} files` : ""}, each at most ${size(max)}.`}</p>
        {why && <p role="alert">{why}</p>}
        <input ref={input} type="file" hidden data-shell-pick="" aria-label={`Choose ${what} for ${name}`} accept={effectiveAccept} capture={camera ? "environment" : undefined} multiple={multiple}
          onChange={(e) => { void chosen(e.target.files); e.target.value = ""; }} />
        {photosAllowed ? (
          <>
            <ul className="plain sheet-list attach-choices">
              {/* a computer's browser ignores `capture`: there Take photo would only open the same chooser */}
              {phone && <li><button type="button" className="sheet-choice" disabled={busy} onClick={() => triggerPick("camera")}>Take photo</button></li>}
              <li><button type="button" className="sheet-choice" disabled={busy} onClick={() => triggerPick("photo")}>{multiple ? "Choose photos" : "Choose photo"}</button></li>
              {!onlyPhotos && <li><button type="button" className="sheet-choice" disabled={busy} onClick={() => triggerPick("file")}>{multiple ? "Choose files" : "Choose file"}</button></li>}
            </ul>
            {busy && <p className="quiet">Reading…</p>}
            <label className="sheet-always attach-meta-toggle">
              <input type="checkbox" role="switch" checked={keepMetadata} disabled={busy} onChange={(e) => setKeepMetadata(e.target.checked)} />
              <span>Keep where and when it was taken</span>
            </label>
            <div className="grant-actions">
              <button type="button" className="quiet-button" disabled={busy} onClick={() => done([])}>Cancel</button>
            </div>
          </>
        ) : (
          <div className="grant-actions">
            <button type="button" className="quiet-button" disabled={busy} onClick={() => done([])}>Cancel</button>
            <button type="button" className="primary" disabled={busy} onClick={() => triggerPick("file")}>{busy ? "Reading…" : multiple ? "Choose files" : "Choose a file"}</button>
          </div>
        )}
      </section>
    </div>
  );
}

/** A file's type by its ending, for a picker that gives none (Android's often doesn't for a book). */
const BY_ENDING: Record<string, string> = { epub: "application/epub+zip", pdf: "application/pdf", zip: "application/zip", txt: "text/plain", md: "text/markdown" };

/** A size as the picker says it: "25 MB", "2 GB". */
const size = (n: number) => (n >= 1024 ** 3 ? `${Math.round(n / 1024 ** 3)} GB` : `${Math.round(n / 1024 / 1024)} MB`);

/** The shell's recorder and picker for one applet's screen. `record` and `pick` are stable (the frame's router keeps
 *  them); one sheet at a time, and an open one answers "none" when the screen goes or `cancel` is called (its frame's
 *  session ended). `ui` goes last in the applet's screen: the recorder rests at its foot, the picker over the frame. */
export function useDeviceSheets(name: string, shown = true, screen: string | null = null, resend?: Resend, transcriptionNotice: string | null = null, href: string | null = null) {
  const key = screen ?? name;
  const [asking, setAsking] = useState<Asking | null>(null);
  const keptHere = useHeld(key);
  const open = useRef<Asking | null>(null);
  useEffect(() => () => api.current?.cancel(), []);
  const again = useRescan();
  // what the sheet left on this device for this applet and nobody is holding (the app was closed or its page died
  // while it recorded or before it was sent, or the send after Send failed): held here, to save or let go
  useEffect(() => {
    let on = true;
    const of = sheetOf(key);
    // (one an unsent outbox item will send is not left over: the outbox holds it, and sends it on its own)
    const outbox = deviceOutbox();
    void Promise.all([deviceRecorder().then((d) => d.list(of)), outbox.ready().catch(() => {})]).then(([recs]) => {
      if (!on) return;
      for (const r of recs) if (r.state === "done" && !handed.has(r.id) && !openNow.has(r.id) && !unsentForRecording(r.id, outbox).length) hold(key, { subject: of, id: r.id, seconds: r.seconds, type: r.type, parts: r.parts,
        ...(r.sent ? sentTo(r.sent) : {}) });
    }, () => {});
    return () => { on = false; };
  }, [key, again]);
  // one the outbox takes after its send failed (a short voice note whose vault was out of reach: the applet keeps it for
  // later) is the outbox's to send now, not this screen's to hold
  useEffect(() => {
    const outbox = deviceOutbox();
    return outbox.subscribe(() => {
      const now = held.get(key) ?? [];
      const left = now.filter((h) => !unsentForRecording(h.id, outbox).length);
      if (left.length === now.length) return;
      if (left.length) held.set(key, left); else held.delete(key);
      heldWatchers.forEach((f) => f());
    });
  }, [key]);
  const api = useRef<{ record(max: number | null, tell?: Tell): Promise<Recording | RecordingKept | null>; pick(accept: string[], multiple: boolean, max?: number, note?: string, camera?: boolean): Promise<PickedFile[]>; choose(accept: string[], multiple: boolean, camera?: boolean): Promise<ChosenFile[]>; cancel(): void; leave(): void } | null>(null);
  if (!api.current) {
    // one sheet at a time. A tap on another mic or attach control while one is open changes nothing: it answers "none"
    // (no recording, no files) and the open one stays as it is
    const ask = <T,>(none: T, make: (done: (x: T) => void) => Asking) => new Promise<T>((resolve) => {
      if (open.current) { resolve(none); return; }
      const a = make((x) => { if (open.current !== a) return; open.current = null; setAsking(null); resolve(x); });
      open.current = a;
      setAsking(a);
    });
    api.current = {
      record: (max, tell) => ask<Recording | RecordingKept | null>(null, (done) => ({ kind: "record", id: ++asks, max, ...(tell ? { tell } : {}), done })),
      pick: (accept, multiple, max = FILE_MAX, note?: string, camera?: boolean) => ask<PickedFile[]>([], (done) => ({ kind: "pick", id: ++asks, accept, multiple, max, ...(note ? { note } : {}), ...(camera ? { camera: true } : {}), done })),
      choose: (accept, multiple, camera?: boolean) => ask<ChosenFile[]>([], (done) => ({ kind: "choose", id: ++asks, accept, multiple, ...(camera ? { camera: true } : {}), done })),
      cancel: () => { const a = open.current; if (a?.kind === "record") a.done(null); else if (a?.kind === "pick" || a?.kind === "choose") a.done([]); },
      // its screen is out of sight but kept: an open picker closes (nothing chosen); a recorder stays live and docks in RecordingLine
      leave: () => { if (open.current?.kind === "pick" || open.current?.kind === "choose") api.current?.cancel(); },
    };
  }
  const keep = (h: Held) => hold(key, h);
  const ui = asking?.kind === "record" ? <RecorderSheet key={asking.id} name={name} subject={sheetOf(key)} max={asking.max} tell={asking.tell} away={!shown} href={href} transcriptionNotice={transcriptionNotice} keep={keep} done={asking.done} />
    : asking?.kind === "pick" ? <PickSheet key={asking.id} name={name} accept={asking.accept} multiple={asking.multiple} max={asking.max} note={asking.note} camera={asking.camera} done={asking.done} />
    : asking?.kind === "choose" ? <PickSheet key={asking.id} name={name} accept={asking.accept} multiple={asking.multiple} max={UPLOAD_MAX} camera={asking.camera} done={() => asking.done([])} chosen={asking.done} />
    : keptHere.length ? <HeldSheet key={`${keptHere[0].id}|${keptHere.length}`} name={name} held={keptHere[0]} more={keptHere.length - 1} resend={resend} onGone={() => release1(key)} /> : null;
  // `docked`: the recorder (or a recording kept here, HeldSheet) rests at the screen's foot, so the frame above gives up its least height (styles.css: no :has(), for the Daylight's WebView)
  return { record: api.current.record, pick: api.current.pick, choose: api.current.choose, cancel: api.current.cancel, leave: api.current.leave, ui, docked: asking?.kind === "record" || (!asking && keptHere.length > 0) };
}
