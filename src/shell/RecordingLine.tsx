// A recording going on this device (shell/recorder): said by the shell itself above the bar on every screen, with its
// time, Pause and Stop. It is how the person always knows the microphone is on, whichever applet began it and whatever
// that applet shows; Stop here keeps the recording, for the applet that began it to list.
import { useEffect, useLayoutEffect, useState } from "react";
import { pauseRecording, refreshLive, resumeRecording, stopRecording, type Live } from "./recorder";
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

/** `live`: the recording going; null for the few seconds after Stop, when it says the recording is kept. */
export default function RecordingLine({ live, onKept }: { live: Live | null; onKept: () => void }) {
  const [busy, setBusy] = useState(false);
  // the foot grows by the line, as for the update's (styles.css), with the keyboard up too: nothing under it is covered.
  // Before the first paint: the line's height is the room it keeps (--update-h)
  useLayoutEffect(() => { document.documentElement.classList.add("recording-showing"); return () => document.documentElement.classList.remove("recording-showing"); }, []);
  if (!live) return <aside className="update-line recording-line" aria-label="Recording"><span role="status">The recording is kept</span></aside>;
  const act = (f: () => Promise<unknown>) => { setBusy(true); void f().catch(() => {}).finally(() => setBusy(false)); };
  const paused = live.state === "paused";
  return (
    <aside className="update-line recording-line" aria-label="Recording">
      <span role="timer" aria-label={paused ? "Recording paused" : "Recording"}>
        <span className={paused || live.held ? "rec-dot rec-dot-off" : "rec-dot"} aria-hidden="true" />
        <strong>{paused ? "Paused" : live.held ? "Waiting for the microphone" : "Recording"}</strong> {clock(live.seconds)}
      </span>
      <button type="button" className="quiet-button" disabled={busy} onClick={() => act(() => (paused ? resumeRecording() : pauseRecording()))}>{paused ? "Resume" : "Pause"}</button>
      <button type="button" className="quiet-button" disabled={busy} onClick={() => act(async () => { if (await stopRecording()) onKept(); })}>Stop</button>
    </aside>
  );
}
