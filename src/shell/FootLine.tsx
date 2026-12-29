// The line above the bar. A recording going on this device comes first (RecordingLine.tsx: the microphone is on).
// Then a look's preview, a crash the window came back from, a sound playing, a saved look offered, a stylesheet to ask about, then a newer build. While
// anything waits to be sent to a vault, its quiet count (Outbox.tsx, T-679) is always in sight: the line when nothing
// else holds the foot, else a second line above that one.
// A newer build is said once (shell/updates.ts): Download (on a Mac or a Linux AppImage that updates in place, Restart), or Later (until a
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
import { endPreview, keepPreview, keepingNow, previewNoteSheet, setPreviewShowing, sheetChoiceNow, startPreview, turnSheetOffHere, useTheme, type PreviewState } from "../theme/store";
import { homeVault } from "./frameSource";
import { dismissOfferedLook, useSavedLooks, type SavedLook } from "../theme/lookStore";
import { dismissReloadNotice, reloadNoticeText, useReloadNotice, type ReloadNotice } from "./recovery";

/** The one line above the bar: a recording going on this device (it comes first: the microphone is on), else a Look
 *  preview (Mine | Preview · Keep), else a reload after a crash, else a sound playing, else a new saved look offered, else a stylesheet not kept on
 *  this device, else a newer build. What waits to be sent has its own line: alone, or stacked above any of these. */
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
  const { preview } = useTheme();
  const reloaded = useReloadNotice();
  const sheetAsk = sheetChoiceNow().ask;
  const { offered } = useSavedLooks();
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
    // a look's preview (drawn in the built-in tokens, `data-safe`) is the one way to keep or end it: it takes the line
    // from a sound, until Keep, Mine and Done or a restart
    : preview ? <LookPreviewLine preview={preview} />
    // a short notice after the web process crashed and the shell reloaded the window (src-tauri/src/recovery.rs)
    : reloaded ? <ReloadNoticeLine notice={reloaded} />
    // a sound playing takes the line; a paused one gives it back to an offered look, a stylesheet to ask about, an
    // update or what waits to be sent
    : playing && (playing.status !== "paused" || (!offered && !sheetAsk && !updating && !waiting)) ? <PlayingLine active={playing} />
    : offered ? <LookOfferLine look={offered} />
    : sheetAsk ? <SheetAskLine ask={sheetAsk} />
    : null;
  // (the update line is drawn whenever no other line is: it checks for a newer build, and says one when there is)
  return <>{line ?? <UpdateLine />}<OutboxLine stacked={!!line || updating} /></>;
}

/** Short notice shown after the Linux WebKitGTK web process crashed and the shell reloaded the window. */
function ReloadNoticeLine({ notice }: { notice: ReloadNotice }) {
  useLayoutEffect(() => {
    document.documentElement.classList.add("update-showing");
    return () => document.documentElement.classList.remove("update-showing");
  }, []);
  return (
    <aside className="update-line" data-safe="" aria-label="View reloaded">
      <span role="status">{reloadNoticeText(notice)}</span>
      <button type="button" className="quiet-button" onClick={dismissReloadNotice}>Dismiss</button>
    </aside>
  );
}

/** Non-destructive Look preview bar (`data-safe`, Fable §4.3): `Previewing <Name> · [ Mine | Preview ] · Keep`. */
function LookPreviewLine({ preview }: { preview: PreviewState }) {
  const [mineBusy, setBusy] = useState(false);
  const busy = mineBusy || keepingNow(); // a Keep begun before this line was drawn again is still writing
  const [error, setError] = useState<string | null>(null);
  useLayoutEffect(() => {
    document.documentElement.classList.add("update-showing");
    return () => document.documentElement.classList.remove("update-showing");
  }, []);
  useEffect(() => { setError(null); }, [preview.name, preview.showing]);

  const onKeep = async () => {
    setBusy(true);
    setError(null);
    try {
      await keepPreview();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside className="update-line look-preview-line" data-safe="" aria-label="Look preview">
      <span className="look-preview-title">
        {error
          ? <span role="alert">{error}</span>
          : <><strong>{preview.showing === "preview" ? `Previewing ${preview.name}` : `Comparing ${preview.name}`}</strong></>}
      </span>
      <span className="look-preview-toggle" role="group" aria-label="Compare look">
        <button
          type="button"
          className={`look-preview-seg${preview.showing === "mine" ? " look-preview-seg-on" : ""}`}
          aria-pressed={preview.showing === "mine"}
          disabled={busy}
          onClick={() => setPreviewShowing("mine")}
        >
          Mine
        </button>
        <button
          type="button"
          className={`look-preview-seg${preview.showing === "preview" ? " look-preview-seg-on" : ""}`}
          aria-pressed={preview.showing === "preview"}
          disabled={busy}
          onClick={() => setPreviewShowing("preview")}
        >
          Preview
        </button>
      </span>
      {/* the look is kept in the main vault: with none, there is nowhere to keep it */}
      {homeVault() && (
        <button type="button" className="primary" disabled={busy} onClick={() => { void onKeep(); }}>
          {busy ? "Keeping…" : "Keep"}
        </button>
      )}
      <button type="button" className="quiet-button" disabled={busy} onClick={() => endPreview()}>
        Done
      </button>
    </aside>
  );
}

/** Live banner for a newly arrived or updated saved look in `Parachute/Looks/` (`data-safe`, Fable §4.3). */
function LookOfferLine({ look }: { look: SavedLook }) {
  useLayoutEffect(() => {
    document.documentElement.classList.add("update-showing");
    return () => document.documentElement.classList.remove("update-showing");
  }, []);
  return (
    <aside className="update-line look-offer-line" data-safe="" aria-label="A new look">
      <span>
        {look.by ? `${look.by} made a look` : "A new look is ready"}: <strong>{look.name}</strong>
      </span>
      <button
        type="button"
        className="primary"
        onClick={() => startPreview({ name: look.name, raw: look.raw, source: "saved", noteId: look.id, body: look.body })}
      >
        Preview
      </button>
      <button type="button" className="quiet-button" onClick={() => dismissOfferedLook(look.id)}>
        Later
      </button>
    </aside>
  );
}

/** The theme note holds a stylesheet this device hasn't kept (`data-safe`, Fable §3.4): it doesn't run until previewed
 *  and kept here. Preview shows it; Not here turns it off on this device until it changes. */
function SheetAskLine({ ask }: { ask: "changed" | "stopped" }) {
  useLayoutEffect(() => {
    document.documentElement.classList.add("update-showing");
    return () => document.documentElement.classList.remove("update-showing");
  }, []);
  return (
    <aside className="update-line look-offer-line sheet-ask-line" data-safe="" aria-label="Your look changed">
      <span>{ask === "stopped" ? <><strong>Your stylesheet is off</strong>: the app stopped while it showed</> : <strong>Your look has changed</strong>}</span>
      <button type="button" className="primary" onClick={() => previewNoteSheet(true)}>Preview</button>
      <button type="button" className="quiet-button" onClick={() => turnSheetOffHere(true)}>Not here</button>
    </aside>
  );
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
