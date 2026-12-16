// A recording going on this device (shell/recorder): said by the shell itself above the bar on every screen, with its
// time, Pause and Stop. It is how the person always knows the microphone is on, whichever applet began it and whatever
// that applet shows; Stop here keeps the recording, for the applet that began it to list.
import { useEffect, useLayoutEffect, useState } from "react";
import { askedAgain, pauseRecording, refreshLive, resumeRecording, stopRecording, type Live, type SheetControl } from "./recorder";
import { resumeTidies } from "./recorder/tidy";

export const clock = (s: number) => { const t = Math.floor(s); return t >= 3600 ? `${Math.floor(t / 3600)}:${String(Math.floor((t % 3600) / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}` : `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`; };

/** Looks for a recording already going (the app opened again while the phone records), now and on each return. */
export function useRecordingWatch() {
  useEffect(() => {
    // (and a sent recording whose parts are still on its record from an earlier run comes down to its one file)
    const look = () => { if (document.visibilityState === "visible") { void refreshLive(); resumeTidies(); } };
    look();
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, []);
}

/** `live`: the recording going; null for the few seconds after Stop, when it says the recording is kept.
 *  `sheet`: an applet's quick sheet (views/DeviceSheets.tsx) whose screen is out of sight: Pause, Return to its screen,
 *  and Send in place of Stop; once it stopped by itself (`live` null), kept, with Return and Send. */
export default function RecordingLine({ live, sheet, onReturn, onKept }: { live: Live | null; sheet?: SheetControl | null; onReturn?: () => void; onKept: () => void }) {
  const [busy, setBusy] = useState(false);
  // the foot grows by the line, as for the update's (styles.css), with the keyboard up too: nothing under it is covered.
  // Before the first paint: the line's height is the room it keeps (--update-h)
  useLayoutEffect(() => { document.documentElement.classList.add("recording-showing"); return () => document.documentElement.classList.remove("recording-showing"); }, []);
  const sending = !!sheet?.sending;
  const sheetActions = sheet && (
    <>
      {onReturn && <button type="button" className="quiet-button" disabled={sending} onClick={onReturn}>Return</button>}
      <button type="button" className="primary" disabled={!sheet.armed || sending || busy} onClick={() => sheet.send()}>{sending ? "Sending…" : "Send"}</button>
    </>
  );
  const named = sheet?.name ? <span className="quiet recording-line-name">· {sheet.name}</span> : null;
  if (!live && sheet) {
    return (
      <aside className="update-line recording-line" aria-label="Recording">
        <span className="recording-line-info"><span role="status">{sheet.failed ? "Not sent yet: it is kept" : "Your recording is kept"}</span>{named}</span>
        {sheetActions}
      </aside>
    );
  }
  if (!live) return <aside className="update-line recording-line" aria-label="Recording"><span role="status">The recording is kept</span></aside>;
  const act = (f: () => Promise<unknown>) => { setBusy(true); void f().catch(() => {}).finally(() => setBusy(false)); };
  const paused = live.state === "paused";
  return (
    <aside className="update-line recording-line" aria-label="Recording">
      <span className="recording-line-info">
        <span className="recording-line-timer" role="timer" aria-label={paused ? "Recording paused" : "Recording"}>
          <span className={paused || live.held ? "rec-dot rec-dot-off" : "rec-dot"} aria-hidden="true" />
          <strong>{paused ? "Paused" : live.held ? "Waiting for the microphone" : "Recording"}</strong>{" "}
          {clock(live.seconds)}
        </span>
        {named}
      </span>
      <button type="button" className="quiet-button" disabled={busy || sending} onClick={() => act(() => askedAgain(() => (paused ? resumeRecording(sheet?.subject ?? null) : pauseRecording(sheet?.subject ?? null))))}>{paused ? "Resume" : "Pause"}</button>
      {sheetActions ?? <button type="button" className="quiet-button" disabled={busy} onClick={() => act(async () => { if (await stopRecording()) onKept(); })}>Stop</button>}
    </aside>
  );
}
