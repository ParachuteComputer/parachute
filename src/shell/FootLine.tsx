// The line above the bar. A recording going on this device comes first (RecordingLine.tsx: the microphone is on).
// Then a sound playing, then a newer build. While anything waits to be sent to a vault, its quiet count (Outbox.tsx,
// T-679) is always in sight: the line when nothing else holds the foot, else a second line above that one.
// Else a newer build, said once (shell/updates.ts): Download (on a Mac or a Linux AppImage that updates in place, Restart), or Later (until a
// later build). Where it installs in place it then says how the download goes, when Android is asking or the Mac
// restarts, and that an update didn't install (Why: Settings → Updates, which says the same at length, and what this
// build is).
import { useEffect, useLayoutEffect, useState } from "react";
import { useNavigate } from "react-router";
import { builtOn, download, laterAt, putOff, share, useInstall, useUpdate, useUpdateChecks } from "./updates";
import RecordingLine, { useRecordingWatch } from "./RecordingLine";
import PlayingLine from "./PlayingLine";
import { useAudioFront, useAudioPlayer } from "./audioPlayer";
import { useLive, useSheetControl } from "./recorder";
import { plainSubject } from "../services/shellNative";
import { OutboxLine, useOutbox } from "./Outbox";
import { going as outboxGoing, needsYou } from "../vault/outbox/types";

/** The one line above the bar: a recording going on this device (it comes first: the microphone is on), else a newer
 *  build. */
export default function FootLine() {
  useRecordingWatch();
  const navigate = useNavigate();
  const going = useLive();
  // the quick sheet's own recording: while its screen is shown the sheet says it, with its own Send; while the person
  // is on another screen the line says it, with Pause, Return and Send (and once it stopped by itself, kept, for Send)
  const sheet = useSheetControl();
  const isSheet = !!(going && sheet && plainSubject(going.subject) === plainSubject(sheet.subject));
  const recording = going && !(isSheet && sheet.shown) ? going : null;
  const docked = sheet && !sheet.shown && (isSheet || (!going && sheet.stopped)) ? sheet : null;
  const [kept, setKept] = useState(false);
  useEffect(() => { if (!kept) return; const t = setTimeout(() => setKept(false), 4000); return () => clearTimeout(t); }, [kept]);
  // an update said takes the line; else what waits to be sent (Outbox.tsx), when anything does
  const audio = useAudioPlayer().active;
  const front = useAudioFront();
  const playing = audio && (audio.status === "loading" || audio.status === "playing" || audio.status === "paused")
    && (!audio.originSubject || audio.originSubject !== front)
    ? audio
    : null;
  const u = useUpdate();
  const updating = u.kind === "offer" && laterAt() < u.offer.at;
  const waiting = useOutbox().some((i) => outboxGoing(i) || needsYou(i));
  // the one line that holds the foot, if any (a new kind of line is one more branch here: what waits to be sent stays
  // in sight above it, never hidden behind it)
  const line = recording || docked || (kept && !going)
    ? <RecordingLine live={recording} sheet={docked} onReturn={docked?.href ? () => void navigate(docked.href!) : undefined} onKept={() => setKept(true)} />
    // a sound playing takes the line; a paused one gives it back to an update or what waits to be sent
    : playing && (playing.status !== "paused" || (!updating && !waiting)) ? <PlayingLine active={playing} />
    : null;
  // (the update line is drawn whenever no other line is: it checks for a newer build, and says one when there is)
  return <>{line ?? <UpdateLine />}<OutboxLine stacked={!!line || updating} /></>;
}

function UpdateLine() {
  useUpdateChecks();
  const s = useUpdate();
  const { install, after } = useInstall();
  const navigate = useNavigate();
  const showing = s.kind === "offer" && laterAt() < s.offer.at;
  // the foot grows by the line, so nothing under it (an Allow, a composer, a frame's foot) is covered
  useLayoutEffect(() => { document.documentElement.classList.toggle("update-showing", showing); return () => document.documentElement.classList.remove("update-showing"); }, [showing]);
  if (s.kind !== "offer" || !showing) return null;
  const go = () => void download(s.offer, s.inPlace);
  // the Mac and a Linux AppImage put the build in place and restart (src-tauri/src/updates.rs)
  const restarts = (s.platform === "mac" || s.platform === "linux") && s.inPlace;
  const missed = s.inPlace && (install.kind === "failed" || (install.kind === "idle" && after.kind === "stuck" && after.to === s.offer.commit));
  return (
    <aside className="update-line" aria-label="A newer Parachute">
      {install.kind === "downloading" ? <span role="status">Downloading the newer Parachute… {share(install.got, install.total)}</span>
        : install.kind === "installing" ? <span role="status">{restarts ? "Restarting with the newer Parachute…" : "Android is asking: tap Update"}</span>
        : install.kind === "installed" ? <span role="status">Installed: open Parachute again</span>
        : missed ? <span role="status">The update didn't install</span>
        : <span>A newer Parachute is ready <span className="quiet">(built {builtOn(s.offer.at)})</span></span>}
      {(install.kind === "idle" || install.kind === "failed") && (missed
        ? <button type="button" className="quiet-button" onClick={() => void navigate("/settings/about")}>Why</button>
        : <button type="button" className="quiet-button" onClick={go}>{restarts ? "Restart" : "Download"}</button>)}
      {/* Later even while Android asks: its question can go away without an answer (Settings has Download again) */}
      {install.kind !== "downloading" && install.kind !== "installed" && !(restarts && install.kind === "installing") && <button type="button" className="quiet-button" onClick={() => putOff(s.offer.at)}>Later</button>}
    </aside>
  );
}
