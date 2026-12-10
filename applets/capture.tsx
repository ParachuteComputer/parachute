// Capture: Parachute's configurable mode-based entry space (T-593, docs/SIMPLE.md). Write a line or say it; every
// capture is always one markdown note (including Journal — no appending, no Filed/ shadow copies), named by its first
// words (a voice note: "Voice note" and when), landing in the active mode's resolved folder with its type and tags.
//
// One calm Mode Pill right in the compose area works before typing/recording, while typing or actively recording voice,
// and after saving (on the "Saved to <Mode>" confirmation line and on every item in the recent captures list, moving
// the single note in place and swapping mode tags/types cleanly while keeping unrelated user tags).
// Picking a mode persists for the current sitting and resets to the default mode on fresh open.
// Configured modes live in Parachute/Settings/Capture (reading legacy Settings/Capture and older folder/type/tag/chips, AI-legible).
//
// Long recordings (T-582: ./recordings) stay on-device while recording and send to Recordings/ typed `recording`.
import { useEffect, useRef, useState } from "react";
import { Button, Drawer, Empty, Field, link, List, Loading, onBack, onLaunch, onOpen, Page, Problem, ready, Record, Row, Said, toast, useSaved, useSettings, useTranscripts, vault, vaults, when, Write } from "parachute";
import { LiveRecording, OpenedRecording, RECORDING_CSS, RecordingList, useRecorder } from "./recordings";
import {
  aOr, buildChoices, type CaptureMode, type Choices, computeModeSwap, DEFAULTS, explainChoices, folderOf, INBOX,
  ManageModesScreen, MODE_CSS, ModeEditorDrawer, modeFolderPrefix, modeHint, modeOfRecord, ModePicker, NAME, OFFERED,
  inModeFolder, resolveFolderTemplate, resolveModes, serializeMode, slugOf, Title,
} from "./modes";

export { folderOf };

type Rec = { id: string; path: string; updatedAt: string | null; createdAt?: string | null; body?: string; preview?: string; types?: string[]; tags?: string[] };
/** How many captures the list shows at first, and adds with More. */
const PAGE = 12;

/** <folder>/<the first words>: a capture is named by what it says (the same words again also get the time: make) */
export function pathFor(text: string, at = new Date(), folder = INBOX) {
  const words = text.replace(/[#*_`>\[\]\\/:?"<>|^]/g, " ").split(/\s+/).filter(Boolean).slice(0, 10).join(" ").slice(0, 80).replace(/^[.\s]+/, "").trim();
  return `${folder}${words || `Note ${when.stamp(at)}`}`;
}
const voicePath = (at: Date) => `${INBOX}Voice note ${when.stamp(at)}`;
/** A voice note still named by when it was made ("Voice note 2026-12-06 11-21"): shown by its words once it has them. */
const VOICE = /^Voice note \d{4}-\d{2}-\d{2} \d{2}-\d{2}(?:-\d{2})?(?: \d+)?$/;
/** 0:12, 4:07 */
const clockOf = (s: number) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.round(Math.max(0, s)) % 60).padStart(2, "0")}`;
/** A save that failed because the vault is out of reach (offline, the hub or its door down), not because it said no. */
export const offline = (e: any) => (typeof navigator !== "undefined" && navigator.onLine === false) || (typeof e?.status === "number" && [0, 502, 503, 504].includes(e.status))
  || /\b50[234]\b|failed to fetch|networkerror|network error|offline|timed? ?out|unreachable|load failed/i.test(String(e?.message ?? e));
/** Words as a capture's name is made of them (pathFor), to tell whether a line says the name again. */
const flat = (t: string) => t.replace(/[#*_`>\[\]\\/:?"<>|^]/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
/** "40 s", "12 min", "1 h 5 min" */
const long = (s: number) => { const m = Math.round(s / 60); return s < 60 ? `${Math.round(s)} s` : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`; };
/** The vault refused the name or version: a note is there already (409, path_taken, edited elsewhere). */
const clash = (e: any) => e?.status === 409 || /conflict|elsewhere|exists|path_taken|already taken/i.test(String(e?.message ?? e));
/** A new note at this path, made by `create`; a name already taken gets the time, then a number. */
async function make(create: (path: string) => Promise<Rec>, path: string, at = new Date(), timed = false): Promise<Rec> {
  const base = timed ? path : `${path} ${when.stamp(at)}`;
  const names = [path, ...(timed ? [] : [base]), ...Array.from({ length: 8 }, (_, i) => `${base} ${i + 2}`)];
  for (const [i, name] of names.entries()) {
    try { return await create(name); } catch (e) { if (!clash(e) || i === names.length - 1) throw e; }
  }
  throw new Error("no free name");
}
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const firstOf = (r: Rec) => (r.body ?? r.preview ?? "").replace(/ ?_Transcript pending(?: \(part \d+\))?\._/g, " ").replace(/[#*_`>]/g, " ").split(/\s+/).filter(Boolean).slice(0, 8).join(" ").slice(0, 80);
const nameOf = (r: Rec) => {
  const n = r.path.slice(r.path.lastIndexOf("/") + 1).replace(/^\d{4}-\d{2}-\d{2} \d{2}-\d{2}(-\d{2})? ?/, "");
  if (VOICE.test(n)) { const s = Number((r as { fields?: Record<string, unknown> }).fields?.seconds); return firstOf(r) || (s > 0 ? `Voice note · ${clockOf(s)}` : "Voice note"); }
  if (n && !ULID.test(n)) return n;
  return firstOf(r) || "Note";
};
const metaOf = (r: Rec, text: string) => {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const name = nameOf(r);
  const all = flat(lines.join(" ")), said = flat(name);
  if (!lines.length || !all.startsWith(said) || /^[\p{L}\p{N}]/u.test(all.slice(said.length))) return (lines[0] ?? "").slice(0, 140);
  let left = name.split(/\s+/).filter(Boolean).length;
  for (const [i, line] of lines.entries()) {
    const words = line.split(/\s+/).filter(Boolean);
    let k = 0;
    while (k < words.length && left > 0) { left -= flat(words[k]).split(" ").filter(Boolean).length; k++; }
    if (k < words.length) return (k ? words.slice(k).join(" ") : lines[i]).slice(0, 140);
  }
  return "";
};
const folderPart = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);
const filePart = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const kept = (types: { name: string; kind: string }[]) => types.filter((t) => t.kind === "type" && NAME.test(t.name) && !/^(applet|component|view|capture|parachute|recording$)/.test(t.name)).map((t) => t.name);

export default function Capture() {
  const [items, setItems] = useState<Rec[] | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  // what is being written is kept on this device as it is typed
  const [text, setText] = useSaved("draft", "");
  // a Save the vault couldn't take yet (offline): when it was tapped and in which mode, kept with the draft, so the
  // capture lands where and when it was meant to even when it goes after midnight, or after the app was closed (T-679)
  const [held, setHeld] = useSaved<{ at: string; mode: string; text?: string } | null>("saving", null);
  const [busy, setBusy] = useState(false);
  // the vault Capture works in, through `vaults` (null: none to work in beyond Inbox/, as on an app without it)
  const [here, setHere] = useState<string | null>(null);
  const [types, setTypes] = useState<string[]>([]);
  const [chosen, save, state] = useSettings<Choices>("Capture", DEFAULTS, { explain: explainChoices });

  // Resolved modes from Parachute/Settings/Capture (or starter modes / legacy Settings/Capture migration).
  const resolved = here ? resolveModes(chosen, state.saved) : resolveModes(DEFAULTS, false);
  const modes = resolved.modes;
  const defaultModeId = resolved.defaultMode;
  const defaultMode: CaptureMode = modes.find((m) => m.id === defaultModeId) ?? modes[0];
  // Sitting persistence: stays on the picked mode during this sitting, resets to defaultMode on fresh open.
  const [activeModeId, setActiveModeId] = useState<string | null>(() => held?.mode ?? null);
  const activeMode: CaptureMode = (here && activeModeId ? modes.find((m) => m.id === activeModeId) : null) ?? defaultMode;

  const [modeSheet, setModeSheet] = useState<"pick" | "add" | null>(null);
  const [routing, setRouting] = useState<Rec | null>(null);
  const [screen, setScreen] = useState<"capture" | "settings">("capture");
  // the long recorder, and a recording's note the app opened here (a tap on one in Vault, a link)
  const rec = useRecorder();
  const [opened, setOpened] = useState<string | null>(null);
  // how many captures the list shows (More adds a page), and the one just saved (Open + Move to mode under the box)
  const [shownN, setShownN] = useState(PAGE);
  const [just, setJust] = useState<{ r: Rec; mode: CaptureMode; said: string } | null>(null);
  // a save the vault couldn't take (offline): said in plain words under the box, and tried again when the device is back
  const [away, setAway] = useState(false);

  // the list shows the active mode's folder (a dated one from its fixed part: Journal/), or today's when it has none
  const listed = here ? modeFolderPrefix(activeMode.folder) || resolveFolderTemplate(activeMode.folder) : INBOX;
  const load = async () => {
    const rows: Rec[] = !here || listed === INBOX
      ? await vault.queryRecords({ pathPrefix: INBOX, includeBody: true, limit: shownN + 1 })
      : (await vaults.query(here, { path: listed, limit: shownN + 1 })).records.map((r: Rec) => ({ ...r, body: r.body ?? r.preview }));
    setItems(rows);
    setFailed(null);
  };
  const start = () => ready().then(load).catch((e: unknown) => setFailed(e));

  useEffect(() => {
    const take = (l: { record?: string } | null | undefined) => { if (l?.record) setOpened(l.record); };
    const given = (o: { note?: { id: string } } | null | undefined) => { if (o?.note?.id) setOpened(o.note.id); };
    ready().then((r: { launch?: { record?: string }; open?: { note: { id: string } } }) => { take(r.launch); given(r.open); return rec.start(); }, () => {});
    const offs = [onLaunch(take), onOpen(given)];
    return () => offs.forEach((off) => off());
  }, []);
  useEffect(() => {
    if (!vaults?.list) return;
    vaults.list().then((l: { key: string; here?: boolean; level: string | null }[]) => {
      const h = l.find((v) => v.here);
      if (!h || h.level === "read") return;
      setHere(h.key);
      vaults.types(h.key).then((t: { name: string; kind: string }[]) => setTypes(kept(t)), () => {});
    }, () => {});
  }, []);
  useEffect(() => { if (state.ready) void start(); }, [state.ready, listed, shownN, here]);

  const words = useTranscripts((items ?? []).map((r) => r.body), load);

  const saveRef = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    if (!away) return;
    const back = () => { void saveRef.current(); };
    window.addEventListener("online", back);
    return () => window.removeEventListener("online", back);
  }, [away]);
  useEffect(() => (screen === "settings" ? onBack(() => setScreen("capture"), "Capture") : undefined), [screen]);

  /** Makes a capture for a mode: plain Inbox/ notes use vault.createRecord; typed, tagged, or other folders use vaults.create. */
  const creator = (mode: CaptureMode, body: string, targetFolder: string, h = here) => (path: string): Promise<Rec> => {
    const tags = mode.tags ?? [];
    const type = mode.type ?? "";
    if (!h || (targetFolder === INBOX && path.startsWith(INBOX) && !type && !tags.length)) return vault.createRecord({ path, body });
    return vaults.create(h, { path, body, ...(type ? { types: [type] } : {}), ...(tags.length ? { tags } : {}) });
  };

  /** Moves a note cleanly to targetFolder (with optional new name), retrying on version conflict and
   *  appending a timestamp/counter suffix on path_taken collisions so nothing is ever lost or duplicated. */
  const moveSafe = async (id: string, targetFolder: string, preferredName?: string, at = new Date(), h = here): Promise<{ id: string; path: string }> => {
    const folder = targetFolder.replace(/\/$/, "");
    let baseName = preferredName;
    // `taken`: how many names the target already had; a version changed meanwhile (its words landing) is read again
    // and tried with the same name, never counted as a name taken
    let taken = 0;
    for (let tries = 0; tries < 16; tries++) {
      const was: Rec = await vaults.get(h!, id);
      if (!baseName) baseName = filePart(was.path);
      const name = taken === 0 ? baseName
        : VOICE.test(baseName) ? `${baseName} ${taken + 1}`
        : taken === 1 ? `${baseName} ${when.stamp(at)}`
        : `${baseName} ${when.stamp(at)} ${taken}`;
      const expectedPath = folder ? `${folder}/${name}` : name;
      if (was.path === expectedPath) return { id: was.id, path: was.path };
      const passName = taken === 0 && preferredName === undefined ? undefined : name;
      try {
        return await vaults.move(h!, id, was.updatedAt, h!, folder, ...(passName !== undefined ? [passName] : []));
      } catch (e: any) {
        if (!clash(e)) throw e;
        const again: Rec = await vaults.get(h!, id);
        if (again.updatedAt !== was.updatedAt) continue;
        if (++taken >= 10) throw e;
      }
    }
    throw new Error("no free name");
  };

  /** Swaps previous mode's tag/type for target mode's tag/type cleanly, keeping all unrelated user tags and types. */
  const applyModeMetadata = async (id: string, fromMode: CaptureMode | null, toMode: CaptureMode, h = here): Promise<Rec> => {
    for (let tries = 0; ; tries++) {
      const was: Rec = await vaults.get(h!, id);
      const diff = computeModeSwap(was, fromMode, toMode);
      if (!diff.addTags.length && !diff.removeTags.length && !diff.addTypes.length && !diff.removeTypes.length) return was;
      const patch = {
        if_updated_at: was.updatedAt,
        ...(diff.addTypes.length || diff.removeTypes.length ? { types: { ...(diff.addTypes.length ? { add: diff.addTypes } : {}), ...(diff.removeTypes.length ? { remove: diff.removeTypes } : {}) } } : {}),
        ...(diff.addTags.length || diff.removeTags.length ? { tags: { ...(diff.addTags.length ? { add: diff.addTags } : {}), ...(diff.removeTags.length ? { remove: diff.removeTags } : {}) } } : {}),
      };
      try { return await vaults.update(h!, id, patch); }
      catch (e) { if (!clash(e) || tries >= 2) throw e; }
    }
  };

  /** A voice note's length, as a field (retries if transcript updated the note meanwhile). */
  const keepSeconds = async (id: string, seconds: number, h = here) => {
    if (!(seconds > 0)) return;
    for (let tries = 0; ; tries++) {
      const was: Rec | null = h ? await vaults.get(h, id) : await vault.getRecord(id);
      if (!was) return;
      const c = { if_updated_at: was.updatedAt, fields: { seconds: Math.round(seconds) } };
      try { await (h ? vaults.update(h, id, c) : vault.updateRecord(id, c)); return; }
      catch (e) { if (!clash(e) || tries >= 2) throw e; }
    }
  };

  /** Makes it a type ("" a plain note): takes away only the types Capture offers, never another the note has. */
  const typeIt = async (r: Rec, type: string, offered: string[]) => {
    const was: Rec = await vaults.get(here!, r.id);
    const drop = (was.types ?? []).filter((t) => t !== type && offered.includes(t));
    await vaults.update(here!, r.id, { if_updated_at: was.updatedAt, types: { ...(type ? { add: [type] } : {}), ...(drop.length ? { remove: drop } : {}) } });
  };

  const saving = useRef(false);
  const saveText = async () => {
    const body = text.trim();
    if (!body || saving.current) return;
    saving.current = true;
    setBusy(true);
    const mode = activeMode;
    // the moment Save was first tapped for these words: a retry (back online, Try again, the app opened again) files
    // them by that moment, never by when the vault took them (a journal entry at 23:50 stays on its day)
    // (the same capture: the words held, written on or cut short; other words are a capture of their own moment)
    const same = !!held && (held.text === undefined || body.startsWith(held.text) || held.text.startsWith(body));
    const was = held && same ? new Date(held.at) : null;
    const at = was && !Number.isNaN(was.getTime()) ? was : new Date();
    const targetFolder = resolveFolderTemplate(mode.folder, at);
    let made: Rec;
    try {
      made = await make(creator(mode, body, targetFolder), pathFor(body, at, targetFolder), at);
    } catch (e: any) {
      if (offline(e)) { setAway(true); setHeld({ at: at.toISOString(), mode: mode.id, text: body }); }
      else toast(`Not saved: ${e?.message ?? e}. Your words are still here.`, { error: true });
      saving.current = false; setBusy(false); return;
    }
    setAway(false);
    setHeld(null);
    setText("");
    // (the mode picked stays for the next capture, this sitting)
    setJust({ r: made, mode, said: `Saved to ${mode.name}.` });
    await load().catch(() => {});
    saving.current = false; setBusy(false);
  };
  saveRef.current = saveText;
  // the words emptied by hand: a held Save goes with them (the next words are a capture of their own moment)
  useEffect(() => { if (held && !text.trim() && !saving.current) setHeld(null); }, [text]); // eslint-disable-line react-hooks/exhaustive-deps

  // Voice recording refs: Record captures its callbacks when recording starts, so reading from refs guarantees
  // that a mode picked while recording is the one the recording lands in.
  const liveCtx = useRef({ activeMode, here, modes, load, moveSafe, applyModeMetadata, keepSeconds });
  liveCtx.current = { activeMode, here, modes, load, moveSafe, applyModeMetadata, keepSeconds };
  const voiceCreated = useRef<{ mode: CaptureMode; at: Date } | null>(null);

  const voiced = (body: string, at: Date) => {
    const { activeMode: mode, here: h } = liveCtx.current;
    voiceCreated.current = { mode, at };
    // Always create in Inbox/ first so vault.attach is allowed while recording; recorded() moves it cleanly.
    const createInInbox = (path: string): Promise<Rec> => {
      const tags = mode.tags ?? [];
      const type = mode.type ?? "";
      if (!h || (!type && !tags.length)) return vault.createRecord({ path, body });
      return vaults.create(h, { path, body, ...(type ? { types: [type] } : {}), ...(tags.length ? { tags } : {}) });
    };
    return make(createInInbox, voicePath(at), at, true);
  };

  const recorded = async (r: { note: Rec; duration: number }) => {
    words.again();
    const ctx = liveCtx.current;
    const created = voiceCreated.current;
    voiceCreated.current = null;
    const at = created?.at ?? new Date();
    const createdMode = created?.mode ?? ctx.activeMode;
    const targetMode = ctx.activeMode;
    const targetFolder = resolveFolderTemplate(targetMode.folder, at);

    let finalRec: Rec = r.note;
    let landedMode = targetMode;
    if (ctx.here && targetFolder !== INBOX) {
      try {
        const moved = await ctx.moveSafe(r.note.id, targetFolder, undefined, at, ctx.here);
        finalRec = { ...finalRec, path: moved.path };
      } catch (e: any) {
        toast(`The voice note stays in Inbox: ${e?.message ?? e}`, { error: true });
        // (it is in Inbox/ whatever modes there are: said so, and given no other mode's tags)
        landedMode = ctx.modes.find((m) => m.id === "inbox" && m.folder === INBOX) ?? { id: "inbox", name: "Inbox", folder: INBOX };
      }
    }
    // If the user switched modes while a multi-part recording was already created in Inbox/, swap tags/type cleanly.
    if (ctx.here && createdMode.id !== landedMode.id) {
      try {
        finalRec = await ctx.applyModeMetadata(r.note.id, createdMode, landedMode, ctx.here);
      } catch (e: any) {
        toast(`Couldn't update mode tags: ${e?.message ?? e}`, { error: true });
      }
    }
    await ctx.keepSeconds(r.note.id, r.duration, ctx.here).catch(() => {});
    setJust({ r: finalRec, mode: landedMode, said: `Saved ${long(r.duration)} of voice to ${landedMode.name}. The words follow in a moment.` });
    await ctx.load().catch(() => {});
  };

  /** Re-routes an existing note in place to `toMode`: moves the single record to the resolved folder and swaps
   *  previous mode's tag/type for target mode's tag/type cleanly (preserving unrelated user tags, body, attachments). */
  const routeNoteToMode = async (r: Rec, toMode: CaptureMode) => {
    if (!here) return;
    const was: Rec = await vaults.get(here, r.id);
    const fromMode = modeOfRecord(was, modes);
    const at = new Date();
    const targetFolder = resolveFolderTemplate(toMode.folder, at);
    let movedPath = was.path;
    // (already in that mode's folder, on any day for a dated one: it stays where it is)
    if (!inModeFolder(was.path, toMode) && folderPart(was.path) !== targetFolder) {
      const moved = await moveSafe(was.id, targetFolder, undefined, at);
      movedPath = moved.path;
    }
    let finalRec: Rec = { ...was, path: movedPath };
    let said = `Moved to ${toMode.name}.`;
    // (moved, but its tags not swapped: said so, never "Not moved")
    try { finalRec = { ...(await applyModeMetadata(was.id, fromMode, toMode)), path: movedPath }; }
    catch (e: any) { said = `Moved to ${toMode.name}, but its tags didn't change: ${e?.message ?? e}`; }
    setRouting(null);
    if (just && just.r.id === r.id) setJust({ r: finalRec, mode: toMode, said });
    else toast(said);
    await load().catch(() => {});
  };

  const saveModesConfig = async (nextModes: CaptureMode[], nextDefaultId: string) => {
    await save(buildChoices(nextModes, nextDefaultId, chosen));
  };

  const addQuickMode = async (draft: { name: string; folder: string; type: string; tags: string[] }) => {
    const used = new Set(modes.map((m) => m.id));
    const added = serializeMode({ id: slugOf(draft.name, used), ...draft });
    await saveModesConfig([...modes, added], defaultModeId);
    setActiveModeId(added.id);
    toast(`Added ${added.name}.`);
  };

  const allTypes = [...new Set([...types, ...OFFERED])];
  if (screen === "settings" && here) {
    return (
      <ManageModesScreen
        modes={modes}
        defaultId={defaultModeId}
        types={allTypes}
        onSaveModes={saveModesConfig}
      />
    );
  }

  const listLabel = listed === INBOX ? "Captured" : activeMode.name;

  return (
    <Page
      title="Capture"
      onRefresh={() => Promise.all([load(), state.reload(), rec.load()])}
      aside={here ? <Button small kind="quiet" aria-label="Capture settings" disabled={!state.ready} onClick={() => setScreen("settings")}>Settings</Button> : undefined}
    >
      <style>{`${RECORDING_CSS}${MODE_CSS}`}</style>
      <LiveRecording r={rec} />
      <Write label="Write it down" placeholder="What's on your mind?" value={text} onChange={(x: string) => { setText(x); if (x) setJust(null); }} onSend={saveText} send={busy ? "Saving…" : "Save"} busy={busy}>
        <Record note={voiced} onRecorded={recorded} disabled={busy || !!rec.live} label="Say it: record a voice note">Say it</Record>
        {rec.has && !rec.live && <Button small kind="quiet" busy={rec.busy} onClick={() => void rec.record()} aria-label="Long recording: as long as you like, kept on this device as it goes">Long recording</Button>}
        {here && (
          <Button
            small
            kind="plain"
            className={`cap-mode-pill${activeMode.id !== defaultMode.id ? " cap-mode-active" : ""}`}
            aria-label={`Capture mode: ${activeMode.name}`}
            aria-haspopup="dialog"
            onClick={() => setModeSheet("pick")}
          >
            → {activeMode.name}
          </Button>
        )}
      </Write>
      {away && text.trim() ? (
        <Row quiet>You're offline. Your words are kept here and will be ready when you're back. <Button small kind="quiet" busy={busy} onClick={() => void saveText()}>Try again</Button></Row>
      ) : just && !text ? (
        <div className="cap-said-wrap">
          <Said then={
            <span className="cap-said-actions">
              <Button small kind="quiet" onClick={() => void link.open(just.r)}>Open</Button>
              {here && (
                <Button small kind="quiet" aria-label={`Move to mode (currently ${just.mode.name})`} onClick={() => setRouting(just.r)}>
                  Move
                </Button>
              )}
            </span>
          }>{just.said}</Said>
        </div>
      ) : null}
      <RecordingList r={rec} />
      {failed ? <Problem error={failed} onRetry={() => void start()}>Couldn't read {(listed || activeMode.name).replace(/\/$/, "")}</Problem>
        : items === null ? <Loading /> : !items.length ? <Empty>Nothing captured yet.</Empty> : (
          <List
            label={listLabel}
            more={items.length > shownN ? { label: "More", onPress: () => setShownN((n) => n + PAGE) } : undefined}
            rows={items.slice(0, shownN).map((r) => {
              const typed = (r.types ?? []).filter((x) => x !== "capture");
              const pending = words.say(r.body);
              return {
                key: r.id,
                title: nameOf(r),
                aside: when.short(r.createdAt ?? r.updatedAt),
                onPress: () => void link.open(r),
                ...(here ? { action: { label: "Move", aria: `Move ${nameOf(r)} to mode`, onPress: () => setRouting(r) } } : {}),
                meta: pending ?? [typed.length ? Title(typed[0]) : "", metaOf(r, words.strip(r.body))].filter(Boolean).join(" · "),
              };
            })}
          />
        )}
      {words.stalled && <Row quiet>A voice note has no words yet. <Button small kind="quiet" onClick={() => { words.again(); void load().catch(() => {}); }}>Check again</Button></Row>}
      {modeSheet === "pick" && here && (
        <ModePicker
          modes={modes}
          activeId={activeMode.id}
          defaultId={defaultModeId}
          onSelect={(id) => setActiveModeId(id)}
          onAdd={() => setModeSheet("add")}
          onManage={() => setScreen("settings")}
          onClose={() => setModeSheet(null)}
        />
      )}
      {modeSheet === "add" && here && (
        <ModeEditorDrawer
          editing={null}
          isDefault={false}
          canRemove={false}
          canMoveUp={false}
          canMoveDown={false}
          types={allTypes}
          onSave={addQuickMode}
          onClose={() => setModeSheet(null)}
        />
      )}
      {routing && here && (
        <RouteSheet
          r={routing}
          modes={modes}
          types={allTypes}
          close={() => setRouting(null)}
          toMode={(m) => routeNoteToMode(routing, m)}
          move={async (folder, name) => {
            const moved = await moveSafe(routing.id, folder, name === filePart(routing.path) ? undefined : name);
            setRouting(null);
            // (a name already taken there gets the time: said, so the person knows what it is called now)
            const asName = filePart(moved.path);
            toast(`Moved to ${folder.replace(/\/$/, "")}${asName !== name ? ` as ${asName}` : ""}.`);
            await load().catch(() => {});
          }}
          type={async (type) => {
            await typeIt(routing, type, allTypes);
            setRouting(null);
            toast(type ? `Now ${aOr(type)} ${type}.` : "Now a plain note.");
            await load().catch(() => {});
          }}
        />
      )}
      {opened && <OpenedRecording id={opened} r={rec} close={() => setOpened(null)} />}
    </Page>
  );
}

/** One capture, from the confirmation line or the list: 1-tap Move to mode, plus Open, custom Move to…, Make it a…. */
function RouteSheet({
  r, modes, types, close, toMode, move, type,
}: {
  r: Rec;
  modes: readonly CaptureMode[];
  types: string[];
  close: () => void;
  toMode: (m: CaptureMode) => Promise<void>;
  move: (folder: string, name: string) => Promise<void>;
  type: (t: string) => Promise<void>;
}) {
  const [sub, setSub] = useState<"move" | "type" | null>(null);
  const [folder, setFolder] = useState(folderPart(r.path).replace(/\/$/, ""));
  const [name, setName] = useState(filePart(r.path));
  const [busy, setBusy] = useState(false);
  const current = modeOfRecord(r, modes);
  const run = async (f: () => Promise<void>, failed: string) => {
    if (busy) return;
    setBusy(true);
    try { await f(); }
    catch (e: any) { toast(`${failed}: ${e?.message ?? e}`, { error: true }); }
    finally { setBusy(false); }
  };
  const has = (r.types ?? []).filter((x) => x !== "capture");
  const go = () => {
    const f = folderOf(folder), n = name.trim();
    if (!f) { toast("That isn't a folder a note can go in.", { error: true }); return; }
    if (!n || /[/\\]/.test(n)) { toast("A name has no slash in it.", { error: true }); return; }
    void run(() => move(f, n), "Not moved");
  };
  return (
    <Drawer open onClose={close} title={nameOf(r)}>
      <List
        label="Move to mode"
        rows={modes.map((m) => ({
          key: m.id,
          title: m.name,
          meta: modeHint(m),
          check: current?.id === m.id,
          onPress: () => void run(() => toMode(m), "Not moved"),
        }))}
      />
      <div className="pa-actions">
        <Button small onClick={() => void link.open(r)}>Open</Button>
        <Button small kind={sub === "move" ? "primary" : "quiet"} aria-pressed={sub === "move"} onClick={() => setSub(sub === "move" ? null : "move")}>Move to…</Button>
        <Button small kind={sub === "type" ? "primary" : "quiet"} aria-pressed={sub === "type"} onClick={() => setSub(sub === "type" ? null : "type")}>Make it a…</Button>
      </div>
      {sub === "move" && (
        <section aria-label="Move it">
          <Field label="Folder" value={folder} onChange={setFolder} placeholder="Inbox" />
          <Field label="Name" value={name} onChange={setName} />
          <div className="pa-actions"><Button small kind="primary" busy={busy} onClick={go}>Move it</Button></div>
        </section>
      )}
      {sub === "type" && (
        <div className="pa-actions" role="group" aria-label="Its type">
          {types.map((x) => <Button key={x} small kind={has.includes(x) ? "primary" : "quiet"} aria-pressed={has.includes(x)} disabled={busy} onClick={() => void run(() => type(x), "Not changed")}>{Title(x)}</Button>)}
          {has.length > 0 && <Button small kind="quiet" disabled={busy} onClick={() => void run(() => type(""), "Not changed")}>A plain note</Button>}
        </div>
      )}
    </Drawer>
  );
}
