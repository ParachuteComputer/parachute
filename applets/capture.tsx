// Capture: Parachute's quick way in (docs/SIMPLE.md). Write a line or say it; it lands in Inbox/ of this vault as a note
// of its own, named by its first words (a voice note: "Voice note" and when), where Vault and your AI read it.
// Nothing to set up and no AI needed. Below the box, the latest captures; a tap shows one, to open it, move it or give
// it a type.
//
// How it works is the person's to choose (T-568), with no AI: in the moment, chips under the box make this one capture
// a task or a book, or put it in another folder; for good, its settings (Settings/Capture, through the kit's
// useSettings: fields hold the choices, the body says what they mean) say where captures land, which chips show, and a
// type or tag for every one. Sorting by hand from the list: Move to… (a folder, a new name) and Make it a… (a type).
// What goes past Inbox/ (another folder, a type) is done through `vaults`, held to the vault Capture works in.
// Written on the kit: a voice note is recorded on the app's own sheet (Record) and made a note the hub writes the words
// into (Record with note, useTranscripts); it is made in Inbox/, where its recording is attached, then typed and moved.
//
// And long recordings (T-582: Parachute's own Recorder until then, folded in here; ./recordings): Long recording keeps
// what it hears on this device as it goes, with no length but the storage's; Stop names it and sends it to Recordings/
// as one note with its words and one sound file. A recording's note handed to it (open-with, for a copy of Capture in a
// vault, through `opens`) shows here with its words.
import { useEffect, useRef, useState } from "react";
import { Button, Drawer, Empty, Field, link, List, Loading, onBack, onLaunch, onOpen, Page, Problem, ready, Record, Row, Said, toast, useSaved, useSettings, useTranscripts, vault, vaults, when, Write } from "parachute";
import { LiveRecording, OpenedRecording, RECORDING_CSS, RecordingList, useRecorder } from "./recordings";

type Rec = { id: string; path: string; updatedAt: string | null; createdAt?: string | null; body?: string; preview?: string; types?: string[]; tags?: string[] };
type Choices = { folder: string; chips: string[]; put: boolean; type: string; tag: string };
const INBOX = "Inbox/";
/** Nothing chosen: Capture as it always was, and two chips a person may use or not. */
const DEFAULTS: Choices = { folder: INBOX, chips: ["task", "book"], put: true, type: "", tag: "" };
/** The types Capture offers when the vault has none of its own yet. */
const OFFERED = ["task", "book", "idea", "event"];

/** A folder as a person types it ("Ideas", "/Ideas/", "Work/Ideas") as Capture keeps it ("Ideas/"); "" is Inbox/; null:
 *  not one a note can go in (the app's own places, "..", a hidden character). */
export function folderOf(x: string): string | null {
  const parts = x.trim().replace(/\\/g, "/").split("/").map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return INBOX;
  // (Settings/ holds the applets' settings notes, Capture's among them: no capture lands there)
  if (parts.some((s) => s === "." || s === ".." || /[\u0000-\u001f%]/.test(s)) || /^(applets|parachute|\.parachute|settings)$/i.test(parts[0])) return null;
  return `${parts.join("/")}/`;
}
/** <folder>/<the first words>: a capture is named by what it says (the same words again also get the time: make) */
export function pathFor(text: string, at = new Date(), folder = INBOX) {
  const words = text.replace(/[#*_`>\[\]\\/:?"<>|^]/g, " ").split(/\s+/).filter(Boolean).slice(0, 10).join(" ").slice(0, 80).replace(/^[.\s]+/, "").trim();
  return `${folder}${words || `Note ${when.stamp(at)}`}`;
}
const voicePath = (at: Date) => `${INBOX}Voice note ${when.stamp(at)}`;
/** "40 s", "12 min", "1 h 5 min" */
const long = (s: number) => { const m = Math.round(s / 60); return s < 60 ? `${Math.round(s)} s` : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`; };
/** The vault refused the name: a note is there already (the kit's vault client says 409, "edited elsewhere"). */
const clash = (e: any) => e?.status === 409 || /conflict|elsewhere|exists/i.test(String(e?.message ?? e));
/** A new note at this path, made by `create`; a name already taken (the same words again) gets the time, then a number:
 *  "milk", "milk 2026-11-18 14-05", "milk 2026-11-18 14-05 2", … so only the same words ten times in one minute fail. */
async function make(create: (path: string) => Promise<Rec>, path: string, at = new Date(), timed = false): Promise<Rec> {
  // (a name that has the time already, a voice note's, gets only the number)
  const base = timed ? path : `${path} ${when.stamp(at)}`;
  const names = [path, ...(timed ? [] : [base]), ...Array.from({ length: 8 }, (_, i) => `${base} ${i + 2}`)];
  for (const [i, name] of names.entries()) {
    try { return await create(name); } catch (e) { if (!clash(e) || i === names.length - 1) throw e; }
  }
  throw new Error("no free name");
}
// (a capture made before it was named by its words starts with the time: shown without it; one an AI wrote with no
// name of its own, its id for a path, is named by its first words)
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const nameOf = (r: Rec) => {
  const n = r.path.slice(r.path.lastIndexOf("/") + 1).replace(/^\d{4}-\d{2}-\d{2} \d{2}-\d{2}(-\d{2})? ?/, "");
  if (n && !ULID.test(n)) return n;
  return (r.body ?? r.preview ?? "").replace(/[#*_`>]/g, " ").split(/\s+/).filter(Boolean).slice(0, 8).join(" ").slice(0, 80) || "Note";
};
const folderPart = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);
const Title = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const aOr = (t: string) => (/^[aeiou]/i.test(t) ? "an" : "a");
/** What the choices mean, in plain words: the settings record's body. */
const explain = (c: Choices) => [
  `Captures land in ${c.folder}${c.folder === INBOX ? " (as they do with nothing set)" : ""}.`,
  c.type ? `Each is ${aOr(c.type)} ${c.type}${c.tag ? `, tagged ${c.tag}` : ""}.` : c.tag ? `Each is tagged ${c.tag}.` : "Each is a plain note.",
  c.chips.length || c.put ? `Under the box: ${[...c.chips.map(Title), ...(c.put ? ["Put it in…"] : [])].join(", ")}, to change that for one capture.` : "No chips under the box.",
].join(" ");
/** The one line under the box when a choice differs from nothing set. */
const lineOf = (c: Choices) => [`Captures land in ${c.folder}`, c.type ? `as ${aOr(c.type)} ${c.type}` : "", c.tag ? `tagged ${c.tag}` : ""].filter(Boolean).join(", ");
const NAME = /^[a-z][a-z0-9-]{0,40}$/;
const TAG = /^[\p{L}\p{N}][\p{L}\p{N}_/-]{0,40}$/u;
/** The choices as Capture would have written them: the note may have been changed by hand or by an AI. A folder
 *  without its slash is that folder, one a capture can't go in is Inbox/; a type, chip or tag that isn't one is left out. */
const clean = (c: Choices): Choices => ({
  folder: folderOf(c.folder) ?? INBOX,
  chips: [...new Set(c.chips.filter((x) => typeof x === "string" && NAME.test(x)))],
  put: c.put,
  type: NAME.test(c.type) ? c.type : "",
  tag: TAG.test(c.tag) ? c.tag : "",
});
const kept = (types: { name: string; kind: string }[]) => types.filter((t) => t.kind === "type" && NAME.test(t.name) && !/^(applet|component|view|capture|parachute)/.test(t.name)).map((t) => t.name);

export default function Capture() {
  const [items, setItems] = useState<Rec[] | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  // what is being written is kept on this device as it is typed
  const [text, setText] = useSaved("draft", "");
  const [busy, setBusy] = useState(false);
  // the vault Capture works in, through `vaults` (null: none to work in beyond Inbox/, as on an app without it)
  const [here, setHere] = useState<string | null>(null);
  const [types, setTypes] = useState<string[]>([]);
  const [folders, setFolders] = useState<string[]>([]);
  const [chosen, save, state] = useSettings<Choices>("Capture", DEFAULTS, { explain });
  // with no vault to work in, Capture is as it was: Inbox/, a plain note
  const c: Choices = here ? clean(chosen) : DEFAULTS;
  // in the moment: this one capture's type ("" a plain note; null as set) and folder (null as set)
  const [kind, setKind] = useState<string | null>(null);
  const [put, setPut] = useState<string | null>(null);
  const [putting, setPutting] = useState(false);
  const [open, setOpen] = useState<Rec | null>(null);
  const [screen, setScreen] = useState<"capture" | "settings">("capture");
  // the long recorder, and a recording's note the app opened here (a tap on one in Vault, a link)
  const rec = useRecorder();
  const [opened, setOpened] = useState<string | null>(null);

  const listed = here && c.folder !== INBOX ? c.folder : INBOX;
  const load = async () => {
    const rows: Rec[] = listed === INBOX
      ? await vault.queryRecords({ pathPrefix: INBOX, includeBody: true, limit: 12 })
      : (await vaults.query(here!, { path: listed, limit: 12 })).records.map((r: Rec) => ({ ...r, body: r.body ?? r.preview }));
    setItems(rows);
    setFailed(null);
  };
  const start = () => ready().then(load).catch((e: unknown) => setFailed(e));
  useEffect(() => {
    // a recording's note handed over: as open-with does (`opens`: a copy of Capture in a vault is offered recording
    // notes), or as a launch naming a record
    const take = (l: { record?: string } | null | undefined) => { if (l?.record) setOpened(l.record); };
    const given = (o: { note?: { id: string } } | null | undefined) => { if (o?.note?.id) setOpened(o.note.id); };
    ready().then((r: { launch?: { record?: string }; open?: { note: { id: string } } }) => { take(r.launch); given(r.open); return rec.start(); }, () => {});
    const offs = [onLaunch(take), onOpen(given)];
    return () => offs.forEach((off) => off());
  }, []);
  useEffect(() => {
    // the vault it works in: the one it runs in, which `vaults` marks here, and only to write. Given another (a copy's
    // pick of one), it stays with Inbox/ here: never half its captures in one vault and half in another
    if (!vaults?.list) return;
    vaults.list().then((l: { key: string; here?: boolean; level: string | null }[]) => {
      const h = l.find((v) => v.here);
      if (!h || h.level === "read") return;
      setHere(h.key);
      vaults.types(h.key).then((t: { name: string; kind: string }[]) => setTypes(kept(t)), () => {});
      if (typeof vaults.folders === "function") vaults.folders(h.key).then((f: { name: string }[]) => setFolders(f.map((x) => x.name).filter((x) => folderOf(x) && folderOf(x) !== INBOX).slice(0, 8)), () => {});
    }, () => {});
  }, []);
  useEffect(() => { if (state.ready) void start(); }, [state.ready, listed]);
  // a transcript awaited: read again a few times
  const words = useTranscripts((items ?? []).map((r) => r.body), load);
  // its settings are a screen of its own: Back closes them
  useEffect(() => (screen === "settings" ? onBack(() => setScreen("capture"), "Capture") : undefined), [screen]);

  /** Where this capture goes and what it is: the chips', else the settings'. */
  const now = () => ({ folder: put ?? c.folder, type: kind ?? c.type, tag: c.tag });
  /** Makes a capture: as ever in Inbox/ (the folder's own vault calls); typed, tagged or elsewhere through `vaults`. */
  const creator = (t: { folder: string; type: string; tag: string }, body: string) => (path: string): Promise<Rec> => {
    if (!here || (t.folder === INBOX && path.startsWith(INBOX) && !t.type && !t.tag)) return vault.createRecord({ path, body });
    return vaults.create(here, { path, body, ...(t.type ? { types: [t.type] } : {}), ...(t.tag ? { tags: [t.tag] } : {}) });
  };
  const saveText = async () => {
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true);
    const t = now();
    try {
      await make(creator(t, body), pathFor(body, new Date(), t.folder));
    } catch (e: any) { toast(`Not saved: ${e?.message ?? e}. Your words are still here.`, { error: true }); setBusy(false); return; }
    setText(""); setKind(null); setPut(null); setPutting(false);
    toast(`Saved to ${t.folder.replace(/\/$/, "")}.`);
    // (saved: a list that can't be read just now doesn't make it unsaved)
    await load().catch(() => {});
    setBusy(false);
  };
  // a voice note: made in Inbox/ when there is something to put in it (its recording is attached there), typed and
  // tagged as it is made, and moved where captures land once its recording is all sent
  const voiceTo = useRef<{ folder: string; type: string; tag: string } | null>(null);
  const voiced = (body: string, at: Date) => { const t = now(); voiceTo.current = t; return make(creator({ ...t, folder: INBOX }, body), voicePath(at), at, true); };
  const recorded = async (r: { note: Rec; duration: number }) => {
    words.again();
    const t = voiceTo.current ?? now();
    voiceTo.current = null;
    setKind(null); setPut(null); setPutting(false);
    let where = INBOX;
    if (here && t.folder !== INBOX) {
      try { await moveTo(r.note.id, t.folder); where = t.folder; } catch (e: any) { toast(`The voice note stays in Inbox: ${e?.message ?? e}`, { error: true }); }
    }
    toast(`Saved ${long(r.duration)} of voice to ${where.replace(/\/$/, "")}. The words follow in a moment.`);
    await load().catch(() => {});
  };
  /** Moves a note within the vault (a new name if given), from the version as it is now: its words may have landed
   *  meanwhile (each a new version), so a version changed between the read and the move is read once more. */
  const moveTo = async (id: string, folder: string, name?: string) => {
    for (let tries = 0; ; tries++) {
      const was: Rec = await vaults.get(here!, id);
      try { return await vaults.move(here!, id, was.updatedAt, here!, folder.replace(/\/$/, ""), ...(name !== undefined ? [name] : [])); }
      catch (e) { if (!clash(e) || tries >= 2) throw e; }
    }
  };
  /** Makes it a type ("" a plain note): takes away only the types Capture offers, never another the note has. */
  const typeIt = async (r: Rec, type: string, offered: string[]) => {
    const was: Rec = await vaults.get(here!, r.id);
    const drop = (was.types ?? []).filter((t) => t !== type && offered.includes(t));
    await vaults.update(here!, r.id, { if_updated_at: was.updatedAt, types: { ...(type ? { add: [type] } : {}), ...(drop.length ? { remove: drop } : {}) } });
  };

  if (screen === "settings" && here) return <CaptureSettings c={c} types={[...new Set([...OFFERED, ...types])]} save={save} done={() => setScreen("capture")} />;

  const chips = here ? c.chips : [];
  const t = now();
  return <Page title="Capture" onRefresh={() => Promise.all([load(), state.reload(), rec.load()])} aside={here ? <Button small kind="quiet" aria-label="Capture settings" disabled={!state.ready} onClick={() => setScreen("settings")}>Settings</Button> : undefined}>
    <style>{RECORDING_CSS}</style>
    <LiveRecording r={rec} />
    <Write label="Write it down" placeholder="What's on your mind?" value={text} onChange={setText} onSend={saveText} send={busy ? "Saving…" : "Save"} busy={busy}>
      <Record note={voiced} onRecorded={recorded} disabled={busy || !!rec.live} label="Say it: record a voice note">Say it</Record>
      {rec.has && !rec.live && <Button small kind="quiet" busy={rec.busy} onClick={() => void rec.record()} aria-label="Long recording: as long as you like, kept on this device as it goes">Long recording</Button>}
    </Write>
    {here && (chips.length > 0 || c.put) && <>
      <div className="pa-actions" role="group" aria-label="Make it a">
        {chips.length > 0 && ["", ...chips].map((k) => (
          <Button key={k || "note"} small kind={t.type === k ? "primary" : "quiet"} aria-pressed={t.type === k} onClick={() => setKind(k === c.type ? null : k)}>{k ? Title(k) : "Note"}</Button>))}
        {c.put && <Button small kind={put ? "primary" : "quiet"} aria-pressed={!!put || putting} onClick={() => { if (put) { setPut(null); setPutting(false); } else setPutting((x) => !x); }}>{put ? `In ${put}` : "Put it in…"}</Button>}
      </div>
      {putting && !put && <PutIn folders={folders} here={c.folder} choose={(f) => { setPut(f === c.folder ? null : f); setPutting(false); }} />}
    </>}
    {here && lineOf(c) !== lineOf(DEFAULTS) && <Row quiet>{lineOf(c)}.</Row>}
    <RecordingList r={rec} />
    {failed ? <Problem error={failed} onRetry={() => void start()}>Couldn't read {listed.replace(/\/$/, "")}</Problem>
      : items === null ? <Loading /> : !items.length ? <Empty>Nothing captured yet.</Empty> : (
      // a tap shows the capture: open it in the app, move it, give it a type
      <List label={listed === INBOX ? "Captured" : `In ${listed}`} rows={items.map((r) => {
        const first = words.strip(r.body).split("\n")[0].slice(0, 140);
        const typed = (r.types ?? []).filter((x) => x !== "capture");
        return { key: r.id, title: nameOf(r), aside: when.short(r.createdAt ?? r.updatedAt), onPress: () => (here ? setOpen(r) : void link.open(r)),
          meta: words.say(r.body) ?? [typed.length ? Title(typed[0]) : "", first && !first.startsWith(nameOf(r)) ? first : ""].filter(Boolean).join(" · ") };
      })} />
    )}
    {open && here && <Sort r={open} types={[...new Set([...OFFERED, ...types])]} close={() => setOpen(null)}
      move={async (folder, name) => { await moveTo(open.id, folder, name === open.path.slice(open.path.lastIndexOf("/") + 1) ? undefined : name); setOpen(null); toast(`Moved to ${folder.replace(/\/$/, "")}.`); await load().catch(() => {}); }}
      type={async (type) => { await typeIt(open, type, [...new Set([...OFFERED, ...types])]); setOpen(null); toast(type ? `Now ${aOr(type)} ${type}.` : "Now a plain note."); await load().catch(() => {}); }} />}
    {opened && <OpenedRecording id={opened} r={rec} close={() => setOpened(null)} />}
  </Page>;
}

/** Put it in…: the folders the vault has, Inbox, or another named. */
function PutIn({ folders, here, choose }: { folders: string[]; here: string; choose: (folder: string) => void }) {
  const [other, setOther] = useState("");
  const pick = (x: string) => { const f = folderOf(x); if (f) choose(f); else toast("That isn't a folder a note can go in.", { error: true }); };
  return <section aria-label="Put it in">
    <div className="pa-actions">
      {[...new Set([INBOX.replace(/\/$/, ""), ...folders])].filter((f) => `${f}/` !== here).map((f) => <Button key={f} small kind="quiet" onClick={() => pick(f)}>{f}</Button>)}
    </div>
    <Field label="Another folder" placeholder="A folder's name" value={other} onChange={setOther} action="Use" onAction={pick} />
  </section>;
}

/** One capture, from the list: open it, move it (a folder, a new name), or make it a type. */
function Sort({ r, types, close, move, type }: { r: Rec; types: string[]; close: () => void; move: (folder: string, name: string) => Promise<void>; type: (t: string) => Promise<void> }) {
  const [mode, setMode] = useState<"move" | "type" | null>(null);
  const [folder, setFolder] = useState(folderPart(r.path).replace(/\/$/, ""));
  const [name, setName] = useState(r.path.slice(r.path.lastIndexOf("/") + 1));
  const [busy, setBusy] = useState(false);
  const run = async (f: () => Promise<void>, failed: string) => { setBusy(true); try { await f(); } catch (e: any) { toast(`${failed}: ${e?.message ?? e}`, { error: true }); } finally { setBusy(false); } };
  const has = (r.types ?? []).filter((x) => x !== "capture");
  const go = () => {
    const f = folderOf(folder), n = name.trim();
    if (!f) { toast("That isn't a folder a note can go in.", { error: true }); return; }
    if (!n || /[/\\]/.test(n)) { toast("A name has no slash in it.", { error: true }); return; }
    void run(() => move(f, n), "Not moved");
  };
  return <Drawer open onClose={close} title={nameOf(r)}>
    <div className="pa-actions">
      <Button small onClick={() => void link.open(r)}>Open</Button>
      <Button small kind={mode === "move" ? "primary" : "quiet"} aria-pressed={mode === "move"} onClick={() => setMode(mode === "move" ? null : "move")}>Move to…</Button>
      <Button small kind={mode === "type" ? "primary" : "quiet"} aria-pressed={mode === "type"} onClick={() => setMode(mode === "type" ? null : "type")}>Make it a…</Button>
    </div>
    {mode === "move" && <section aria-label="Move it">
      <Field label="Folder" value={folder} onChange={setFolder} placeholder="Inbox" />
      <Field label="Name" value={name} onChange={setName} />
      <div className="pa-actions"><Button small kind="primary" busy={busy} onClick={go}>Move it</Button></div>
    </section>}
    {mode === "type" && <div className="pa-actions" role="group" aria-label="Its type">
      {types.map((x) => <Button key={x} small kind={has.includes(x) ? "primary" : "quiet"} aria-pressed={has.includes(x)} disabled={busy} onClick={() => void run(() => type(x), "Not changed")}>{Title(x)}</Button>)}
      {has.length > 0 && <Button small kind="quiet" disabled={busy} onClick={() => void run(() => type(""), "Not changed")}>A plain note</Button>}
    </div>}
  </Drawer>;
}

/** How Capture works, for good: kept in Settings/Capture (fields the choices, the body what they mean). */
function CaptureSettings({ c, types, save, done }: { c: Choices; types: string[]; save: (next: Choices) => Promise<void>; done: () => void }) {
  const [folder, setFolder] = useState(c.folder.replace(/\/$/, ""));
  const [chips, setChips] = useState<string[]>(c.chips);
  const [put, setPut] = useState(c.put);
  const [type, setType] = useState(c.type);
  const [tag, setTag] = useState(c.tag);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  const offered = [...new Set([...types, ...chips])];
  const keep = async () => {
    const f = folderOf(folder);
    const g = tag.trim().replace(/^#/, "");
    if (!f) { toast("That isn't a folder a note can go in.", { error: true }); return; }
    if (g && !TAG.test(g)) { toast("A tag is one word.", { error: true }); return; }
    setBusy(true);
    const next: Choices = { folder: f, chips: offered.filter((x) => chips.includes(x)), put, type, tag: g };
    try { await save(next); setSaid(`Saved. ${explain(next)}`); }
    catch (e: any) { toast(`Not saved: ${e?.message ?? e}`, { error: true }); }
    finally { setBusy(false); }
  };
  return <Page title="Capture settings">
    <p>How Capture works on every device. Kept in your vault as the note Settings/Capture, which your AI can read too.</p>
    <Field label="Captures land in" placeholder="Inbox" value={folder} onChange={setFolder} />
    <List label="Chips under the box" rows={[
      ...offered.map((x) => ({ key: x, title: Title(x), check: chips.includes(x), onPress: () => setChips((was) => (was.includes(x) ? was.filter((y) => y !== x) : [...was, x])) })),
      { key: "put", title: "Put it in…", meta: "a folder for one capture", check: put, onPress: () => setPut((x) => !x) },
    ]} />
    <h3 className="pa-list-label" id="capture-type">Every capture is a</h3>
    <div className="pa-actions" role="group" aria-labelledby="capture-type">
      {["", ...offered].map((x) => <Button key={x || "note"} small kind={type === x ? "primary" : "quiet"} aria-pressed={type === x} onClick={() => setType(x)}>{x ? Title(x) : "Plain note"}</Button>)}
    </div>
    <Field label="Every capture gets the tag" placeholder="No tag" value={tag} onChange={setTag} />
    <div className="pa-actions">
      <Button kind="primary" busy={busy} onClick={() => void keep()}>Save settings</Button>
      <Button kind="quiet" onClick={done}>Done</Button>
    </div>
    <Said>{said}</Said>
  </Page>;
}
