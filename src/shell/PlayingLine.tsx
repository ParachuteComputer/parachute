// Persistent compact audio playing bar above the bottom bar (T-684 Phase 1 Slice 2).
// Modeled on RecordingLine.tsx: shown when audio plays/pauses after its originating applet hides or switches,
// with track name, elapsed/total time, Play/Pause, and Stop.
import { useLayoutEffect } from "react";
import { clock } from "./RecordingLine";
import { shellAudio, type AudioActiveState } from "./audioPlayer";

export default function PlayingLine({ active }: { active: AudioActiveState }) {
  useLayoutEffect(() => {
    document.documentElement.classList.add("playing-showing");
    return () => document.documentElement.classList.remove("playing-showing");
  }, []);

  const playing = active.status === "playing";
  const loading = active.status === "loading";
  const timeText = active.duration > 0
    ? `${clock(active.currentTime)} / ${clock(active.duration)}`
    : clock(active.currentTime);

  return (
    <aside className="update-line playing-line" aria-label="Playing audio">
      <span className="playing-line-info">
        <strong className="playing-line-name">{active.name}</strong>{" "}
        <span className="playing-line-time" role="timer" aria-label={playing ? "Playing" : loading ? "Loading audio" : "Paused"}>
          {loading ? "Loading…" : timeText}
        </span>
      </span>
      <button
        type="button"
        className="quiet-button"
        disabled={loading}
        onClick={() => { if (playing) shellAudio.pause(); else void shellAudio.resume(); }}
      >
        {playing ? "Pause" : "Play"}
      </button>
      <button
        type="button"
        className="quiet-button"
        onClick={() => shellAudio.stop()}
      >
        Stop
      </button>
    </aside>
  );
}
