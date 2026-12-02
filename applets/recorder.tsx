// Recorder: a voice recorder for long recordings (docs/design/RECORDER.md). One big button; while it records, the
// time, the shape of what it hears, Pause and Stop. The app keeps the recording on this device as it is heard (voice.start), in parts
// (each ends in a pause), so its length is only the storage, and one that was cut off is still here (Recovered). On an Android
// phone it goes on with the screen off; in a browser the page has to stay in front, and it says so.
// Stop opens the recording: name it and send it to this vault. Sending makes a note in Recordings/ (typed `recording`:
// the type this applet's record names in `opens`, so Vault lists them as a table) and the app carries the sound onto it
// part by part (vault.attachRecording); the hub writes each part's words into the note. A send cut off goes on from
// where it stopped. Each recording stays on this device until you remove it.
// Make it yours: the folder, the note's shape and what happens on Stop are all in this file.
import { useEffect, useRef, useState } from "react";
import { Button, Drawer, Empty, Field, link, List, Loading, Page, Problem, ready, toast, vault, voice, when } from "parachute";

type Kept = { id: string; name: string; started: number; seconds: number; parts: number; bytes: number; type: string; state: "recording" | "paused" | "done";
  stopped?: "storage" | "mic" | "recovered"; gaps?: { at: number; why: string }[]; sent?: { note: string; parts: number; done: boolean; transcribe: boolean } };
type Live = { id: string; name: string; state: "recording" | "paused"; held: string; seconds: number; levels: number[]; background: boolean };

const FOLDER = "Recordings/";
const BARS = 64;
/** 4:07, 1:02:45 */
export const clock = (s: number) => {
  const t = Math.max(0, Math.floor(s)), two = (n: number) => String(n).padStart(2, "0");
  return t >= 3600 ? `${Math.floor(t / 3600)}:${two(Math.floor((t % 3600) / 60))}:${two(t % 60)}` : `${Math.floor(t / 60)}:${two(t % 60)}`;
};
/** "12 min", "1 h 30 min", "45 s" */
export const long = (s: number) => (s < 60 ? `${Math.max(1, Math.round(s))} s` : s < 3600 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`);
export const size = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
export const titleOf = (r: { name: string; started: number }) => r.name || `Recording ${when.stamp(new Date(r.started))}`;
/** Where a recording's note goes: Recordings/2026/12-01/14-05 <its name> */
export const pathFor = (r: { name: string; started: number }) => {
  const words = r.name.replace(/[#*_`>\[\]\\/:?"<>|^]/g, " ").split(/\s+/).filter(Boolean).join(" ").slice(0, 80).trim();
  return `${FOLDER}${when.path(new Date(r.started))}${words ? ` ${words}` : ""}`;
};
/** What a row says under a recording's name. */
export const stateOf = (r: Kept, sending?: { sent: number; parts: number } | null) => {
  if (r.state !== "done") return "Recording now";
  if (sending) return `Sending part ${Math.min(sending.parts, sending.sent + 1)} of ${sending.parts}`;
  if (r.sent?.done) return "In your vault";
  if (r.sent) return `Sent ${r.sent.parts} of ${r.parts} parts`;
  if (r.stopped === "recovered") return "Recovered: it was cut off while recording";
  if (r.stopped === "storage") return "Stopped: the storage was full";
  if (r.stopped === "mic") return "Stopped: the microphone went";
  return "On this device";
};
/** attachRecording's word for a note a send began on that isn't in the vault any more. */
const gone = (e: any) => /^gone:/.test(String(e?.message ?? ""));
const clash = (e: any) => e?.status === 409 || /conflict|elsewhere/i.test(String(e?.message ?? e));

const CSS = `
.rec-now { display: grid; justify-items: center; gap: var(--s3); padding: var(--s5) 0 var(--s3); }
.rec-time { font: 600 var(--fs-display) var(--display); font-variant-numeric: tabular-nums; }
.rec-shape { display: block; width: 100%; max-width: 420px; height: 56px; fill: var(--accent); }
.rec-shape.rec-still { fill: var(--muted); }
.rec-main.pa-button { min-width: 168px; min-height: 64px; font-size: var(--fs-lead); }
.rec-actions { display: flex; gap: var(--s3); flex-wrap: wrap; justify-content: center; }
.rec-line { margin: 0; color: var(--muted); font-size: var(--fs-small); text-align: center; max-width: 34em; }
.rec-open { display: grid; gap: var(--s3); }
.rec-open audio { width: 100%; }
.rec-facts { margin: 0; color: var(--muted); font-size: var(--fs-small); }
`;

/** One recording played through, part after part. */
function Player({ rec }: { rec: Kept }) {
  const [n, setN] = useState(0);
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const going = useRef(false);
  useEffect(() => {
    let on = true, made: string | null = null;
    setUrl(null); setFailed(false);
    voice.part!(rec.id, n).then((p) => { if (!on) return; made = URL.createObjectURL(new Blob([p.bytes], { type: p.type })); setUrl(made); }, () => { if (on) setFailed(true); });
    return () => { on = false; if (made) URL.revokeObjectURL(made); };
  }, [rec.id, n]);
  if (failed) return <p className="rec-facts">This part can't be read from this device.</p>;
  return <>
    {url ? <audio controls src={url} autoPlay={going.current} aria-label={`Play ${titleOf(rec)}`}
      onPlay={() => { going.current = true; }} onPause={(e) => { if (!e.currentTarget.ended) going.current = false; }}
      onEnded={() => { if (n + 1 < rec.parts) setN(n + 1); else { going.current = false; setN(0); } }} /> : <Loading />}
    {rec.parts > 1 && <p className="rec-facts">Part {n + 1} of {rec.parts}{n > 0 && <> · <Button kind="quiet" small onClick={() => setN(0)}>From the start</Button></>}</p>}
  </>;
}

export default function Recorder() {
  const [recs, setRecs] = useState<Kept[] | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const [live, setLive] = useState<Live | null>(null);
  const [levels, setLevels] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [sending, setSending] = useState<Record<string, { sent: number; parts: number }>>({});
  const [sure, setSure] = useState(false);
  const has = typeof voice?.start === "function" && typeof vault.attachRecording === "function";

  const load = async () => { setRecs(await voice.recordings!()); setFailed(null); };
  const start = () => ready().then(async () => {
    if (!has) { setRecs([]); return; }
    const now = await voice.now!();
    setLive(now); setLevels(now ? now.levels.slice(-BARS) : []);
    await load();
  }).catch((e: unknown) => setFailed(e));
  useEffect(() => { void start(); }, []);
  // its own recording as it goes: the time and the shape; when it ends (Stop here, on the app's line, or in the
  // phone's notification) the list is read again
  useEffect(() => (has ? voice.onLive!((l: Live | null) => {
    setLive(l);
    if (l) setLevels((was) => [...was, ...l.levels].slice(-BARS)); else { setLevels([]); void load().catch(() => {}); }
  }) : undefined), [has]);

  const open = (r: Kept) => { setOpenId(r.id); setName(r.name); setSure(false); };
  const opened = recs?.find((r) => r.id === openId) ?? null;

  const record = async () => {
    setBusy(true);
    try { const l = await voice.start!({}); setLive(l); setLevels([]); } catch (e: any) { toast(`Not recording: ${e?.message ?? e}`, { error: true }); }
    setBusy(false);
  };
  const pause = async () => { try { setLive(await (live?.state === "paused" ? voice.resume!() : voice.pause!())); } catch (e: any) { toast(String(e?.message ?? e), { error: true }); } };
  const stop = async () => {
    setBusy(true);
    try {
      const kept: Kept | null = await voice.stop!();
      setLive(null); setLevels([]);
      await load();
      // Stop opens it: name it and send it, or leave it here
      if (kept) open(kept); else toast("Nothing was recorded.");
    } catch (e: any) { toast(`It couldn't be stopped: ${e?.message ?? e}`, { error: true }); }
    setBusy(false);
  };
  const rename = async (r: Kept, to: string) => {
    if (to.trim() === r.name) return;
    try { await voice.rename!(r.id, to.trim()); await load(); } catch (e: any) { toast(`Not renamed: ${e?.message ?? e}`, { error: true }); }
  };
  // a new note for it, named by when it was recorded
  const newNote = async (r: Kept, named: string): Promise<{ id: string }> => {
    const rec = { ...r, name: named };
    const made = { body: `# ${titleOf(rec)}\n\n${long(r.seconds)}, recorded ${when.full(new Date(r.started))}.`, fields: { source: "voice", seconds: Math.round(r.seconds), recorded_at: new Date(r.started).toJSON() } };
    for (const path of [pathFor(rec), `${pathFor(rec)} ${when.stamp(new Date())}`]) {
      try { return await vault.createRecord({ path, ...made }); } catch (e) { if (!clash(e)) throw e; }
    }
    throw new Error("a note of that name is there already");
  };
  const send = async (r: Kept) => {
    const named = name.trim();
    setSending((s) => ({ ...s, [r.id]: { sent: r.sent?.parts ?? 0, parts: r.parts } }));
    try {
      if (named !== r.name) await voice.rename!(r.id, named);
      const onto = (note: string) => vault.attachRecording!(note, r.id, { transcribe: true, onProgress: (p) => setSending((s) => ({ ...s, [r.id]: p })) });
      // a send that began goes on onto the same note (the vault out of reach is an error: Send again goes on); a new
      // note only when that one isn't there any more
      if (!r.sent) await onto((await newNote(r, named)).id);
      else await onto(r.sent.note).catch(async (e: any) => { if (!gone(e)) throw e; await onto((await newNote(r, named)).id); });
      toast("Sent to your vault. Its words follow, part by part.");
    } catch (e: any) { toast(`Not all of it was sent: ${e?.message ?? e}. It is kept here; Send goes on from where it stopped.`, { error: true }); }
    setSending((s) => { const { [r.id]: _done, ...rest } = s; return rest; });
    await load().catch(() => {});
  };
  const remove = async (r: Kept) => {
    if (!sure) { setSure(true); return; }
    try { await voice.remove!(r.id); setOpenId(null); await load(); toast("Removed from this device."); } catch (e: any) { toast(`Not removed: ${e?.message ?? e}`, { error: true }); }
  };

  const paused = live?.state === "paused";
  const waiting = !!live?.held && !paused;
  return <Page title="Recorder" onRefresh={has ? load : undefined}>
    <style>{CSS}</style>
    {!has ? <Empty>This Parachute is older than the recorder. Update the app to record here.</Empty> : <>
      <section className="rec-now" aria-label={live ? "Recording" : "Record"}>
        {live ? <>
          <div className="rec-time" role="timer" aria-label={paused ? "Paused at" : "Recording time"}>{clock(live.seconds)}</div>
          <svg className={paused || waiting ? "rec-shape rec-still" : "rec-shape"} viewBox={`0 0 ${BARS * 4} 56`} preserveAspectRatio="none" aria-hidden="true">
            {levels.map((l, i) => { const h = Math.max(2, l * 56); return <rect key={i} x={(BARS - levels.length + i) * 4} y={(56 - h) / 2} width="2.5" height={h} rx="1.25" />; })}
          </svg>
          <div className="rec-actions">
            <Button onClick={() => void pause()} disabled={busy}>{paused ? "Resume" : "Pause"}</Button>
            <Button kind="primary" onClick={() => void stop()} busy={busy}>Stop</Button>
          </div>
          <p className="rec-line">{paused ? "Paused. Resume goes on in the same recording."
            : waiting ? (live.held === "call" ? "A call has the microphone. It goes on by itself when the call ends." : "Waiting for the microphone. It goes on by itself when it is back.")
            : live.background ? "It keeps recording with the screen off or in another app. It is kept on this phone as it goes."
            : "Keep Parachute in front while it records: here it stops hearing in the background. It is kept on this device as it goes."}</p>
        </> : <>
          <Button kind="primary" className="rec-main" onClick={() => void record()} busy={busy}>Record</Button>
          <p className="rec-line">As long as you like. Stop, then send it to your vault with its words.</p>
        </>}
      </section>
      {failed ? <Problem error={failed} onRetry={() => void start()}>Couldn't read the recordings</Problem>
        : recs === null ? <Loading /> : !recs.filter((r) => r.id !== live?.id).length ? (live ? null : <Empty>No recordings yet.</Empty>) : (
        <List label="Recordings" rows={recs.filter((r) => r.id !== live?.id).map((r) => ({
          key: r.id, title: titleOf(r), aside: when.short(new Date(r.started)), onPress: () => open(r),
          meta: `${long(r.seconds)} · ${size(r.bytes)}`, under: r.sent?.done && !sending[r.id] ? undefined : stateOf(r, sending[r.id]), badge: r.sent?.done ? "sent" : undefined,
        }))} />
      )}
      <Drawer open={!!opened} onClose={() => setOpenId(null)} title={opened ? titleOf(opened) : ""}>
        {opened && <div className="rec-open">
          <p className="rec-facts">{long(opened.seconds)} · {size(opened.bytes)} · {when.full(new Date(opened.started))}<br />{stateOf(opened, sending[opened.id])}{opened.gaps?.length ? ` · ${opened.gaps.length === 1 ? "one stretch without the microphone was left out" : `${opened.gaps.length} stretches without the microphone were left out`}` : ""}</p>
          <Player rec={opened} />
          <Field label="Name" placeholder="What is it?" value={name} onChange={setName} action="Rename" onAction={(t) => void rename(opened, t)} clearOnAction={false} />
          {opened.state === "done" && <div className="rec-actions">
            {opened.sent?.done
              ? <Button kind="primary" onClick={() => void link.open(opened.sent!.note)}>Open its note</Button>
              : <Button kind="primary" busy={!!sending[opened.id]} onClick={() => void send(opened)}>{opened.sent ? "Send the rest" : "Send to your vault"}</Button>}
            <Button kind="quiet" disabled={!!sending[opened.id]} onClick={() => void remove(opened)}>{sure ? (opened.sent?.done ? "Remove it from this device?" : "It isn't in your vault. Remove it?") : "Remove"}</Button>
          </div>}
        </div>}
      </Drawer>
    </>}
  </Page>;
}
