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
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { app, Button, ChipGroup, Drawer, Empty, Field, Icon, link, List, Loading, onBack, onLaunch, onOpen, Page, Problem, ready, Record, Row, Said, toast, useQueued, useSaved, useSettings, useTranscripts, vault, vaults, when, Write, type Queued } from "parachute";
import { DEFAULT_TX, LiveRecording, OpenedRecording, queuedNotice, readTranscription, RECORDING_CSS, RecordingList, useRecorder, type TranscriptionInfo } from "./recordings";
import {
  aOr, buildChoices, type CaptureMode, type Choices, computeModeSwap, DEFAULTS, explainChoices, folderOf, INBOX,
  ManageModesScreen, MODE_CSS, type ModeDraft, ModeEditorDrawer, modeFolderPrefix, modeHint, modeOfRecord, ModePicker, NAME, OFFERED,
  inModeFolder, RESERVED_TYPE, resolveFolderTemplate, resolveModeLabels, resolveModes, serializeMode, slugOf, starterModesFor, Title, typeInTagsError,
} from "./modes";

export { folderOf };

type Rec = { id: string; path: string; updatedAt: string | null; createdAt?: string | null; body?: string; preview?: string; types?: string[]; tags?: string[]; waiting?: boolean; queuedId?: string };
type PickedHandle = { name: string; type: string; size: number; file: string };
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
const LEADING_DATE = /^(\d{4}-\d{2}-\d{2})\s+(.+)$/;
/** Clean prose for capture snippets: strips image embeds (including truncated storage URLs), resolves wikilinks and links. */
const cleanProse = (s: string) => s
  .replace(/!\[[^\]]*\]\([^)]*(?:\)|$)/g, " ")
  .replace(/!?\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, a: string, b?: string) => b ?? a.split("/").pop() ?? a)
  .replace(/!?\[\[[^\]]*$/, " …")
  .replace(/\[([^\]]+)\]\([^)]*(?:\)|$)/g, "$1")
  .replace(/[#*_`>]/g, " ")
  .replace(/\s+/g, " ")
  .trim();
/** Truncates text cleanly at a word boundary with an ellipsis (never mid-word). */
const clipWords = (s: string, max = 140) => {
  const clean = s.trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const sp = cut.lastIndexOf(" ");
  return `${(sp > Math.floor(max * 0.55) ? cut.slice(0, sp) : cut).replace(/[.,;:–—\s-]+$/, "")}…`;
};
const firstOf = (r: Rec) => cleanProse((r.body ?? r.preview ?? "").replace(/ ?_Transcript pending(?: \(part \d+\))?\._/g, " ")).split(/\s+/).filter(Boolean).slice(0, 8).join(" ").slice(0, 80);
const nameOf = (r: Rec) => {
  const n = r.path.slice(r.path.lastIndexOf("/") + 1).replace(/^\d{4}-\d{2}-\d{2} \d{2}-\d{2}(-\d{2})? ?/, "");
  if (VOICE.test(n)) { const s = Number((r as { fields?: Record<string, unknown> }).fields?.seconds); return firstOf(r) || (s > 0 ? `Voice note · ${clockOf(s)}` : "Voice note"); }
  if (n && !ULID.test(n)) return n;
  return firstOf(r) || "Note";
};
/** Unambiguous short date for capture rows: today's time ("Today" for date-only), "Yesterday", "Tomorrow",
 *  or short month+day ("Dec 12" / "Dec 12, 2025") via `when.short` — never a bare weekday like "Sat". */
export function captureWhen(t: string | null | undefined, now = new Date()): string {
  if (t == null || t === "") return ""; // (when.ymd() with no moment is today)
  const ymd = when.ymd(t);
  if (!ymd) return "";
  const rel = when.day(t, now);
  if (rel === "Today" || rel === "Yesterday" || rel === "Tomorrow") return when.short(t, now);
  const d = when.parse(ymd);
  if (!d) return "";
  // when.short says month and day for a day a week or more from its `now`, with the year when the years differ: so
  // it is asked from a day weeks away in the same year, or from mid-year of this year for another year's day
  const sameYear = ymd.slice(0, 4) === when.ymd(now).slice(0, 4);
  // (the 15th of the next month for a day in Jan–Jun, of the month before for Jul–Dec: two weeks away at least)
  const m = Number(ymd.slice(5, 7));
  const ref = when.parse(sameYear ? `${ymd.slice(0, 4)}-${String(m <= 6 ? m + 1 : m - 1).padStart(2, "0")}-15` : `${when.ymd(now).slice(0, 4)}-07-01`);
  return when.short(d, ref ?? now);
}
/** Clean scan-line title & timestamp for recent captures: strips a leading YYYY-MM-DD when the date beside it is that day. */
const rowTitleAndWhen = (r: Rec): { raw: string; title: string; aside: string } => {
  const raw = nameOf(r);
  const dated = LEADING_DATE.exec(raw);
  const stamp = r.createdAt ?? r.updatedAt ?? dated?.[1] ?? null;
  const aside = captureWhen(stamp);
  // the name's date goes only when the date beside it is that same day: an older date in a name stays in it
  const title = dated && aside && dated[1] === when.ymd(stamp) ? Title(dated[2].trim()) : raw;
  return { raw, title, aside };
};
/** A line as read, its markdown marks and image embeds gone (a Meeting's `**Speaker 1:**` reads Speaker 1:). */
const unmarked = (l: string) => cleanProse(l);
const metaOf = (r: Rec, text: string) => {
  // a picture only: the hub writes every attachment (a voice note, a PDF) in the same ![name](…) form
  const hasPhoto = /!\[[^\]]*\]\([^)]*\.(?:png|jpe?g|gif|webp|heic|heif|avif|svg)(?:[?#][^)]*)?(?:\)|$)/i.test(text);
  const lines = text.split("\n").map(unmarked).filter(Boolean);
  const name = nameOf(r);
  const all = flat(lines.join(" ")), said = flat(name);
  let excerpt = "";
  if (!lines.length || !all.startsWith(said) || /^[\p{L}\p{N}]/u.test(all.slice(said.length))) {
    excerpt = clipWords(lines[0] ?? "", 140);
  } else {
    // (counted as the lines' words are: their marks gone, so a name like snake_case is two)
    let left = said.split(" ").filter(Boolean).length;
    for (const [i, line] of lines.entries()) {
      const words = line.split(/\s+/).filter(Boolean);
      let k = 0;
      while (k < words.length && left > 0) { left -= flat(words[k]).split(" ").filter(Boolean).length; k++; }
      if (k < words.length) { excerpt = clipWords(k ? words.slice(k).join(" ") : lines[i], 140); break; }
    }
  }
  return [hasPhoto ? "Photo" : "", excerpt].filter(Boolean).join(" · ");
};
const folderPart = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);
const filePart = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const kept = (types: { name: string; kind: string }[]) => types.filter((t) => t.kind === "type" && NAME.test(t.name) && !RESERVED_TYPE.test(t.name)).map((t) => t.name);
const vaultTypeNames = (types: { name: string; kind: string }[]) => types.filter((t) => t.kind === "type" && typeof t.name === "string" && t.name.length > 0).map((t) => t.name);

export default function Capture() {
  const [items, setItems] = useState<Rec[] | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  // what is being written is kept on this device as it is typed
  const [text, setText] = useSaved("draft", "");
  // the mode each voice note was made for, by its id, kept on this device until it is filed there: one whose sound the
  // vault refused at first is filed when Send again lands it, after a reload too (T-700 P0-1)
  const [voiceModes, setVoiceModes] = useSaved<Record<string, { mode: string; at: number }>>("voiceModes", {});
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<PickedHandle[]>([]);
  // what waits on this device to go to the vault (shell Outbox: vault.queue / vaults.queue)
  const queued = typeof useQueued === "function" ? useQueued() : [];
  // the vault Capture works in, through `vaults` (null: none to work in beyond Inbox/, as on an app without it)
  const [here, setHere] = useState<string | null>(null);
  const [types, setTypes] = useState<string[]>([]);
  const [vaultTypes, setVaultTypes] = useState<string[]>([]);
  const vaultTypesRef = useRef<string[]>([]);
  const learnedTypesRef = useRef<string[]>([]);
  const applyVaultTypes = (next: string[]) => {
    vaultTypesRef.current = next;
    setVaultTypes(next);
  };
  const mergeLearned = (names: string[]) => {
    const out = [...names];
    const seen = new Set(out.map((n) => n.toLowerCase()));
    for (const learned of learnedTypesRef.current) {
      if (!seen.has(learned.toLowerCase())) {
        seen.add(learned.toLowerCase());
        out.push(learned);
      }
    }
    return out;
  };
  // its record written the first time with the four modes it starts with (not an empty list), so the person sees them;
  // a starter tag that is a type in this vault (`journal`) is written as its type when the types are known by then, and
  // is sent as a type at every write either way (T-685)
  const [chosen, save, state] = useSettings<Choices>("Capture", DEFAULTS, { explain: explainChoices, initialSave: () => buildChoices(starterModesFor(vaultTypesRef.current), "inbox", DEFAULTS) });

  // Resolved modes from Parachute/Settings/Capture (or starter modes / legacy Settings/Capture migration).
  const resolved = here ? resolveModes(chosen, state.saved, vaultTypes) : resolveModes(DEFAULTS, false);
  const modes = resolved.modes;
  const defaultModeId = resolved.defaultMode;
  const defaultMode: CaptureMode = modes.find((m) => m.id === defaultModeId) ?? modes[0];
  // Sitting persistence: stays on the picked mode during this sitting, resets to defaultMode on fresh open.
  const [activeModeId, setActiveModeId] = useState<string | null>(null);
  const activeMode: CaptureMode = (here && activeModeId ? modes.find((m) => m.id === activeModeId) : null) ?? defaultMode;

  const [modeSheet, setModeSheet] = useState<"pick" | "add" | null>(null);
  const [routing, setRouting] = useState<Rec | null>(null);
  const [screen, setScreen] = useState<"capture" | "settings">("capture");
  const [tx, setTx] = useState<TranscriptionInfo>(DEFAULT_TX);
  // the long recorder, and a recording's note the app opened here (a tap on one in Vault, a link)
  const rec = useRecorder(queued, tx, activeMode.speakers);
  const [opened, setOpened] = useState<string | null>(null);
  // how many captures the list shows (More adds a page), and the one just saved (Open + Move to mode under the box)
  const [shownN, setShownN] = useState(PAGE);
  const [just, setJust] = useState<{ r: Rec; mode: CaptureMode; said: string; waiting?: boolean; recordingWaiting?: boolean } | null>(null);

  // the list shows the active mode's folder (a dated one from its fixed part: Journal/), or today's when it has none
  const listed = here ? modeFolderPrefix(activeMode.folder) || resolveFolderTemplate(activeMode.folder) : INBOX;
  // (the last read asked is the one that shows: one of another mode's folder, landing late, is left)
  const asked = useRef(0);
  const load = async () => {
    const n = ++asked.current;
    let rows: Rec[];
    try {
      rows = !here || listed === INBOX
        ? await vault.queryRecords({ pathPrefix: INBOX, includeBody: true, limit: shownN + 1 })
        : (await vaults.query(here, { path: listed, limit: shownN + 1 })).records.map((r: Rec) => ({ ...r, body: r.body ?? r.preview }));
    } catch (e) { if (n !== asked.current) return; throw e; }
    if (n !== asked.current) return;
    setItems(rows);
    setFailed(null);
  };
  const loadTx = () => (typeof vault.vaultInfo === "function"
    ? vault.vaultInfo(false).then((info) => setTx(readTranscription(info)), () => {})
    : Promise.resolve());
  const start = () => ready().then(load).catch((e: unknown) => setFailed(e));

  useEffect(() => {
    const take = (l: { record?: string } | null | undefined) => { if (l?.record) setOpened(l.record); };
    const given = (o: { note?: { id: string } } | null | undefined) => { if (o?.note?.id) setOpened(o.note.id); };
    ready().then((r: { launch?: { record?: string }; open?: { note: { id: string } } }) => { take(r.launch); given(r.open); void loadTx(); return rec.start(); }, () => {});
    const offs = [onLaunch(take), onOpen(given)];
    return () => offs.forEach((off) => off());
  }, []);
  const loadVaultTypes = (h: string) =>
    vaults.types(h).then((t: { name: string; kind: string }[]) => {
      const names = mergeLearned(vaultTypeNames(t));
      applyVaultTypes(names);
      setTypes(kept(t));
      return names;
    }, () => vaultTypesRef.current);

  /** Refreshes vault types and promotes any type name reported in a Core 0.9 `tag_kind` rejection. */
  const learnVaultTypes = async (h: string, promoted: string): Promise<string[]> => {
    if (promoted) {
      if (!learnedTypesRef.current.some((n) => n.toLowerCase() === promoted.toLowerCase())) {
        learnedTypesRef.current = [...learnedTypesRef.current, promoted];
      }
      const next = mergeLearned(vaultTypesRef.current);
      applyVaultTypes(next);
      void loadVaultTypes(h);
      return next;
    }
    return await loadVaultTypes(h);
  };

  useEffect(() => {
    if (!vaults?.list) return;
    let alive = true;
    vaults.list().then((l: { key: string; here?: boolean; level: string | null }[]) => {
      if (!alive) return;
      const h = l.find((v) => v.here);
      if (!h || h.level === "read") return;
      setHere(h.key);
      vaults.types(h.key).then((t: { name: string; kind: string }[]) => {
        if (!alive) return;
        applyVaultTypes(mergeLearned(vaultTypeNames(t)));
        setTypes(kept(t));
      }, () => {});
    }, () => {});
    return () => { alive = false; };
  }, []);
  useEffect(() => { if (state.ready) void start(); }, [state.ready, listed, shownN, here]);

  // what an AI or another device adds, changes or removes in the folder shown comes by itself (T-1720): one read for each
  // burst of changes. Inbox/ is watched alone; a mode's own folder through the vault, which has no watch by folder
  // (an app from before 11-29 has no watch: then the list is as it was read)
  const now = useRef({ load, items });
  now.current = { load, items };
  useEffect(() => {
    if (!state.ready) return;
    let soon: ReturnType<typeof setTimeout> | null = null;
    const changed = (e: { upsert?: Rec; remove?: string }) => {
      const id = e.upsert?.id ?? e.remove;
      const had = now.current.items?.find((r) => r.id === id);
      if (e.upsert ? !had && !e.upsert.path?.startsWith(listed) : !had) return;
      // (as it is shown already: the first word of a watch is what is there now)
      if (had && e.upsert && had.path === e.upsert.path && had.updatedAt === e.upsert.updatedAt) return;
      soon ??= setTimeout(() => { soon = null; void now.current.load().catch((e: unknown) => { if (!now.current.items) setFailed(e); }); }, 250);
    };
    const stop = !here || listed === INBOX ? vault.watch?.(INBOX, changed) : vaults.watch?.(here, null, changed);
    return () => { stop?.(); if (soon) clearTimeout(soon); };
  }, [state.ready, here, listed]);

  const words = useTranscripts((items ?? []).map((r) => r.body), load);

  // when any queued capture finishes sending, refresh the captured list and recordings list
  const doneCount = queued.filter((q) => q.state === "done").length;
  const prevDone = useRef(doneCount);
  useEffect(() => {
    if (doneCount > prevDone.current) {
      void load().catch(() => {});
      void rec.load().catch(() => {});
    }
    prevDone.current = doneCount;
  }, [doneCount]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => (screen === "settings" ? onBack(() => setScreen("capture"), "Capture") : undefined), [screen]);

  const plainInbox = (mode: CaptureMode, targetFolder: string, path: string, h = here) => {
    const { types: modeTypes, tags } = resolveModeLabels(mode, vaultTypesRef.current);
    return !h || (targetFolder === INBOX && path.startsWith(INBOX) && !modeTypes.length && !tags.length);
  };

  const canQueueFor = (mode: CaptureMode, targetFolder: string, path: string, h = here) =>
    plainInbox(mode, targetFolder, path, h)
      ? typeof vault.queue === "function"
      : typeof (vaults as { queue?: unknown } | undefined)?.queue === "function";

  /** Queue a new capture in the shell Outbox, locking its folder, resolved mode types/tags, and save-time timestamp immediately. */
  const queueCreate = async (mode: CaptureMode, body: string, targetFolder: string, path: string, at: Date, h = here): Promise<Rec> => {
    const { types: modeTypes, tags } = resolveModeLabels(mode, vaultTypesRef.current);
    const madeAt = at.toISOString();
    const res = plainInbox(mode, targetFolder, path, h)
      ? await vault.queue!({ path, body }, { madeAt })
      : await (vaults as unknown as { queue: (v: string, r: Record<string, unknown>, o?: { madeAt?: string }) => Promise<{ id: string; path: string | null; waiting: true; queuedId?: string }> })
          .queue(h!, { path, body, ...(modeTypes.length ? { types: modeTypes } : {}), ...(tags.length ? { tags } : {}) }, { madeAt });
    return {
      id: res.id,
      path: res.path ?? path,
      updatedAt: null,
      createdAt: madeAt,
      body,
      types: modeTypes,
      tags,
      waiting: true,
      queuedId: res.queuedId ?? res.id,
    };
  };

  /** Makes a capture for a mode: plain Inbox/ notes use vault.createRecord; typed, tagged, or other folders use vaults.create.
   *  Resolves mode tags against vault types and retries once transparently on a Core 0.9 type-in-tags rejection. */
  const creator = (mode: CaptureMode, body: string, targetFolder: string, h = here) => async (path: string): Promise<Rec> => {
    const run = (vt: readonly string[]) => {
      const { types: modeTypes, tags } = resolveModeLabels(mode, vt);
      if (!h || (targetFolder === INBOX && path.startsWith(INBOX) && !modeTypes.length && !tags.length)) return vault.createRecord({ path, body });
      return vaults.create(h, { path, body, ...(modeTypes.length ? { types: modeTypes } : {}), ...(tags.length ? { tags } : {}) });
    };
    const before = resolveModeLabels(mode, vaultTypesRef.current);
    try {
      return await run(vaultTypesRef.current);
    } catch (e) {
      const promoted = h ? typeInTagsError(e) : null;
      if (promoted === null) throw e;
      const nextVt = await learnVaultTypes(h!, promoted);
      const after = resolveModeLabels(mode, nextVt);
      if (before.types.join() === after.types.join() && before.tags.join() === after.tags.join()) throw e;
      return await run(nextVt);
    }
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
    let clashes = 0;
    let retriedType = false;
    let currentVt = vaultTypesRef.current;
    for (;;) {
      const was: Rec = await vaults.get(h!, id);
      const diff = computeModeSwap(was, fromMode, toMode, currentVt);
      if (!diff.addTags.length && !diff.removeTags.length && !diff.addTypes.length && !diff.removeTypes.length) return was;
      const patch = {
        if_updated_at: was.updatedAt,
        ...(diff.addTypes.length || diff.removeTypes.length ? { types: { ...(diff.addTypes.length ? { add: diff.addTypes } : {}), ...(diff.removeTypes.length ? { remove: diff.removeTypes } : {}) } } : {}),
        ...(diff.addTags.length || diff.removeTags.length ? { tags: { ...(diff.addTags.length ? { add: diff.addTags } : {}), ...(diff.removeTags.length ? { remove: diff.removeTags } : {}) } } : {}),
      };
      try { return await vaults.update(h!, id, patch); }
      catch (e) {
        const promoted = typeInTagsError(e);
        if (promoted !== null && !retriedType) {
          retriedType = true;
          const nextVt = await learnVaultTypes(h!, promoted);
          const nextDiff = computeModeSwap(was, fromMode, toMode, nextVt);
          if (JSON.stringify(nextDiff) !== JSON.stringify(diff)) {
            currentVt = nextVt;
            continue;
          }
        }
        if (!clash(e) || ++clashes > 2) throw e;
      }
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

  const canPick = typeof (app as { pick?: unknown } | undefined)?.pick === "function"
    && (typeof (vault as { attach?: unknown } | undefined)?.attach === "function" || typeof (vaults as { attach?: unknown } | undefined)?.attach === "function");

  const pickFiles = async () => {
    const picker = (app as unknown as { pick?: (o: { bytes: false; multiple: true }) => Promise<PickedHandle[]> } | undefined)?.pick;
    if (typeof picker !== "function") return;
    try {
      const files = await picker({ bytes: false, multiple: true });
      if (!Array.isArray(files) || !files.length) return;
      setJust(null);
      setPicked((was) => {
        const seen = new Set(was.map((x) => x.file));
        return [...was, ...files.filter((f) => f && typeof f.file === "string" && !seen.has(f.file))];
      });
    } catch (e: any) {
      toast(`Couldn't pick a file: ${e?.message ?? e}`, { error: true });
    }
  };

  const saving = useRef(false);
  const saveText = async () => {
    const body = text.trim();
    const filesToAttach = picked;
    if ((!body && !filesToAttach.length) || saving.current) return;
    saving.current = true;
    setBusy(true);
    const mode = activeMode;
    const at = new Date();
    const targetFolder = resolveFolderTemplate(mode.folder, at);
    const titleSeed = body || filesToAttach[0]!.name.replace(/\.[A-Za-z0-9]{1,8}$/, "") || `Attachment ${when.stamp(at)}`;
    const path = pathFor(titleSeed, at, targetFolder);
    const canQueue = canQueueFor(mode, targetFolder, path);
    let made: Rec;
    try {
      if (typeof navigator !== "undefined" && navigator.onLine === false && canQueue) {
        made = await queueCreate(mode, body, targetFolder, path, at);
      } else {
        made = await make(creator(mode, body, targetFolder), path, at);
      }
    } catch (e: any) {
      if (offline(e) && canQueue) {
        try {
          made = await queueCreate(mode, body, targetFolder, path, at);
        } catch (qe: any) {
          toast(`Not saved: ${qe?.message ?? qe}. Your words are still here.`, { error: true });
          saving.current = false; setBusy(false); return;
        }
      } else {
        toast(`Not saved: ${e?.message ?? e}. Your words are still here.`, { error: true });
        saving.current = false; setBusy(false); return;
      }
    }
    let attached = 0;
    let attachWaiting = false;
    let attachFailed = 0;
    const usePlainVault = plainInbox(mode, targetFolder, made.path);
    const attachViaVaults = (vaults as unknown as { attach?: (v: string, id: string, f: PickedHandle) => Promise<{ waiting?: boolean }> } | undefined)?.attach;
    const attachViaVault = (vault as unknown as { attach?: (id: string, f: PickedHandle) => Promise<{ waiting?: boolean }> } | undefined)?.attach;
    const notAttached: PickedHandle[] = [];
    for (const f of filesToAttach) {
      try {
        const res = usePlainVault && typeof attachViaVault === "function"
          ? await attachViaVault(made.id, f)
          : here && typeof attachViaVaults === "function"
            ? await attachViaVaults(here, made.id, f)
            : typeof attachViaVault === "function"
              ? await attachViaVault(made.id, f)
              : null;
        if (res) {
          attached++;
          if (res.waiting) attachWaiting = true;
        }
      } catch (ae: any) {
        attachFailed++;
        notAttached.push(f);
        toast(`Couldn't attach ${f.name}: ${ae?.message ?? ae}`, { error: true });
      }
    }
    setText("");
    // (a file that didn't go stays picked: the person sees it, and saves it again or drops it)
    setPicked(notAttached);
    // (the mode picked stays for the next capture, this sitting)
    if (made.waiting || attachWaiting) {
      setJust({ r: made, mode, said: queuedNotice(queued.some((q) => q.state === "needs-sign-in") ? [{ state: "needs-sign-in" }] : [{ state: "waiting" }]), waiting: true });
    } else {
      const withFiles = attached > 0 ? ` with ${attached === 1 ? "1 attachment" : `${attached} attachments`}` : "";
      const noteFailed = attachFailed > 0 ? ` (${attachFailed} failed to attach)` : "";
      setJust({ r: made, mode, said: `Saved to ${mode.name}${withFiles}.${noteFailed}` });
      await load().catch(() => {});
    }
    saving.current = false; setBusy(false);
  };

  // Voice recording refs: Record captures its callbacks when recording starts, so reading from refs guarantees
  // that a mode picked while recording is the one the recording lands in.
  const liveCtx = useRef({ activeMode, here, modes, tx, load, moveSafe, applyModeMetadata, keepSeconds, canQueueFor, queueCreate, creator, voiceModes, setVoiceModes });
  liveCtx.current = { activeMode, here, modes, tx, load, moveSafe, applyModeMetadata, keepSeconds, canQueueFor, queueCreate, creator, voiceModes, setVoiceModes };
  const voiceCreated = useRef<{ mode: CaptureMode; at: Date; asked: boolean } | null>(null);

  const voiced = async (body: string, at: Date): Promise<Rec> => {
    const { activeMode: mode, here: h, canQueueFor: canQ, queueCreate: qCreate, creator: makeCreator } = liveCtx.current;
    // (its words were asked for when it starts with the pending line: the recorder writes none when not)
    voiceCreated.current = { mode, at, asked: body !== "" };
    const targetFolder = resolveFolderTemplate(mode.folder, at);
    const offlinePath = `${targetFolder}Voice note ${when.stamp(at)}`;
    const canQueue = canQ(mode, targetFolder, offlinePath, h);
    if (typeof navigator !== "undefined" && navigator.onLine === false && canQueue) {
      return qCreate(mode, body, targetFolder, offlinePath, at, h);
    }
    // Online: create in Inbox/ first so vault.attach is allowed while recording; recorded() moves it cleanly.
    const createInInbox = makeCreator(mode, body, INBOX, h);
    try {
      const made = await make(createInInbox, voicePath(at), at, true);
      // (a week at most: one never sent again is let go)
      liveCtx.current.setVoiceModes((was) => ({ ...Object.fromEntries(Object.entries(was).filter(([, v]) => v.at > Date.now() - 7 * 86_400_000)), [made.id]: { mode: mode.id, at: at.getTime() } }));
      return made;
    } catch (e: any) {
      if (offline(e) && canQueue) return qCreate(mode, body, targetFolder, offlinePath, at, h);
      throw e;
    }
  };

  const recorded = async (r: { note: Rec; duration: number; again?: true }) => {
    words.again();
    const ctx = liveCtx.current;
    // sent again (the app's Send again) once the vault took it: filed in the mode it was made for, as kept on this
    // device; never with what a recording made since has set (voiceCreated is that one's)
    const created = r.again ? (() => {
      const kept = ctx.voiceModes[r.note.id];
      const mode = kept && ctx.modes.find((m) => m.id === kept.mode);
      return mode ? { mode, at: new Date(kept.at), asked: ctx.tx.ask, again: true } : null;
    })() : voiceCreated.current;
    if (!r.again) voiceCreated.current = null;
    ctx.setVoiceModes((was) => { if (!(r.note.id in was)) return was; const { [r.note.id]: _gone, ...rest } = was; return rest; });
    const at = created?.at ?? new Date();
    // (sent again with no mode kept for it, its kept word gone: the mode whose names it was made with, else Inbox)
    const byNames = () => {
      const rLabels = new Set([...(r.note.types ?? []), ...(r.note.tags ?? [])].map((x) => x.toLowerCase()));
      return ctx.modes.find((m) => {
        if (m.id === "inbox") return false;
        const { types: mTypes, tags: mTags } = resolveModeLabels(m, vaultTypesRef.current);
        return (mTypes.length > 0 && mTypes.every((t) => rLabels.has(t.toLowerCase())))
          || (mTags.length > 0 && mTags.every((t) => rLabels.has(t.toLowerCase())));
      });
    };
    const targetMode = r.again ? created?.mode ?? byNames() ?? ctx.modes.find((m) => m.id === "inbox") ?? ctx.activeMode : ctx.activeMode;
    const createdMode = created?.mode ?? (r.again ? targetMode : ctx.activeMode);
    const targetFolder = resolveFolderTemplate(targetMode.folder, at);

    // made offline (its create waits in the outbox, in its mode's folder already): nothing to move yet. A note the vault
    // has whose sound alone waits (the line dropped as it stopped) is filed in its mode as any other
    if (r.note.waiting && r.note.queuedId) {
      if (r.duration > 0 && typeof vault.queue === "function") {
        await vault.queue({ id: r.note.id, fields: { seconds: Math.round(r.duration) } }).catch(() => {});
      }
      setJust({ r: r.note, mode: createdMode, said: queuedNotice(queued.some((q) => q.state === "needs-sign-in") ? [{ state: "needs-sign-in" }] : [{ state: "waiting" }]), waiting: true });
      return;
    }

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
    setJust({ r: finalRec, mode: landedMode, ...(r.note.waiting ? { recordingWaiting: true } : {}), said: r.note.waiting
      ? `Saved to ${landedMode.name}. The recording is kept on this device and ${queued.some((q) => q.state === "needs-sign-in") ? "goes once you sign in again with write access." : "goes to your vault when it can be reached."}`
      // (words promised only when they were asked for: not of a vault that said it can't transcribe)
      : `Saved ${long(r.duration)} of voice to ${landedMode.name}.${created?.asked ?? ctx.tx.ask ? " The words follow in a moment." : ""}` });
    await ctx.load().catch(() => {});
  };

  /** Re-routes an existing note in place to `toMode`: moves the single record to the resolved folder and swaps
   *  previous mode's tag/type for target mode's tag/type cleanly (preserving unrelated user tags, body, attachments). */
  const routeNoteToMode = async (r: Rec, toMode: CaptureMode) => {
    if (!here) return;
    const was: Rec = await vaults.get(here, r.id);
    const fromMode = modeOfRecord(was, modes, vaultTypesRef.current);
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

  const addQuickMode = async (draft: ModeDraft) => {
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
        vaultTypes={vaultTypes}
        onSaveModes={saveModesConfig}
      />
    );
  }

  const listLabel = listed === INBOX ? "Captured" : activeMode.name;

  // Quiet Waiting list: one row a capture (what follows its create, its sound and its length, folded into it)
  const unsentQueued = queued.filter((q) => q.state !== "done");
  const waitingCreates = new Set(unsentQueued.filter((q) => q.kind === "create").map((q) => q.record));
  const attachedRecords = new Set(unsentQueued.filter((q) => q.kind === "attach").map((q) => q.record));
  const waitingRows = unsentQueued.filter((q) => q.kind === "create" || !waitingCreates.has(q.record));
  const waitingTitle = (q: Queued) => {
    const p = q.path ?? "";
    const last = p.slice(p.lastIndexOf("/") + 1);
    if (VOICE.test(last)) return "Voice note";
    return last || (q.kind === "attach" ? "Voice note" : "Note");
  };
  const waitingMeta = (q: Queued) => {
    const folder = q.path && q.path.includes("/") ? q.path.slice(0, q.path.lastIndexOf("/")) : "";
    const status = q.state === "sending" ? "Sending…"
      : q.state === "needs-sign-in" ? "Sign in again to send"
      : q.state === "rejected" ? (q.last || "Couldn't be sent")
      : attachedRecords.has(q.record) ? "Audio waiting to send"
      : "Waiting to send";
    return [folder, status].filter(Boolean).join(" · ");
  };

  const hasStream = !!(failed || waitingRows.length || rec.items?.length || (items && items.length > 0));
  // what the mode sends, as #432 sends it: a name the vault has as a type is a type, the rest are tags
  const activeLabels = resolveModeLabels(activeMode, vaultTypes);
  const modeTagsSummary = [...activeLabels.types, ...activeLabels.tags.map((t) => `#${t}`)].join(" · ");

  return (
    <Page
      title="Capture"
      wide={hasStream}
      onRefresh={() => Promise.all([load(), state.reload(), rec.load(), loadTx(), ...(here ? [loadVaultTypes(here)] : [])])}
      aside={here ? (
        <Button small kind="quiet" icon="sliders" className="cap-settings-btn" aria-label="Capture settings" disabled={!state.ready} onClick={() => setScreen("settings")}>
          Settings
        </Button>
      ) : undefined}
    >
      <style>{`${RECORDING_CSS}${MODE_CSS}`}</style>
      <LiveRecording r={rec} />
      {/* Two-column on desktop, stacked on phone (both composer and live stream remain visible together, unlike <Split>). */}
      <div className={`cap-layout${hasStream ? " cap-split" : ""}`}>
        <div className="cap-left">
          <div className="cap-composer">
            {here && (
              <div className="cap-composer-head">
                <span className="cap-composer-dest">
                  <Button
                    small
                    kind="plain"
                    icon="folder"
                    className={`cap-mode-pill${activeMode.id !== defaultMode.id ? " cap-mode-active" : ""}`}
                    aria-label={`Capture mode: ${activeMode.name}`}
                    aria-haspopup="dialog"
                    onClick={() => setModeSheet("pick")}
                  >
                    <span>{activeMode.name}</span>
                    <Icon name="chevron-down" size={13} />
                  </Button>
                  {modeTagsSummary && <span className="cap-composer-tags">{modeTagsSummary}</span>}
                </span>
                <span className="cap-kbd" aria-hidden="true">{/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘↵" : "Ctrl+Enter"} to save</span>
              </div>
            )}
            <Write label="Write it down" placeholder="What's on your mind?" value={text} onChange={(x: string) => { setText(x); if (x) setJust(null); }} onSend={saveText} canSend={!!(text.trim() || picked.length)} send={busy ? "Saving…" : "Save"} busy={busy}>
              <Record note={voiced} transcribe={tx.ask} diarize={activeMode.speakers} onRecorded={recorded} disabled={busy || !!rec.live} label="Say it: record a voice note">
                <span className="cap-btn-inner"><Icon name="mic" size={15} /><span>Say it</span></span>
              </Record>
              {rec.has && !rec.live && (
                <Button small kind="quiet" icon="radio" className="cap-tool-chip" busy={rec.busy} onClick={() => void rec.record()} aria-label="Long recording: as long as you like, kept on this device as it goes">
                  <span>Long <span className="cap-tool-long-short">rec</span><span className="cap-tool-long-full">recording</span></span>
                </Button>
              )}
              {canPick && (
                <Button small kind="quiet" icon="paperclip" className="cap-tool-chip" disabled={busy} onClick={() => void pickFiles()} aria-label="Attach photo or file">
                  Attach
                </Button>
              )}
            </Write>
            {picked.length > 0 && (
              <div className="cap-picked" role="list" aria-label="Pending attachments">
                {picked.map((f) => (
                  <span key={f.file} className="cap-picked-chip" role="listitem">
                    <Icon name="paperclip" size={13} />
                    <span className="cap-picked-name">{f.name}</span>
                    <Button small kind="quiet" aria-label={`Remove ${f.name}`} onClick={() => setPicked((was) => was.filter((x) => x.file !== f.file))}>×</Button>
                  </span>
                ))}
              </div>
            )}
          </div>
          {tx.notice && <p className="cap-notice">{tx.notice}</p>}
          {just && !text && (() => {
            const justQueued = unsentQueued.filter((q) => q.record === just.r.id || (just.r.queuedId && q.id === just.r.queuedId));
            const liveSaid = just.waiting
              ? (justQueued.length ? queuedNotice(justQueued) : just.said)
              : just.recordingWaiting && justQueued.length
                ? `Saved to ${just.mode.name}. The recording is kept on this device and ${
                    justQueued.some((q) => q.state === "needs-sign-in")
                      ? "goes once you sign in again with write access."
                      : justQueued.some((q) => q.state === "rejected" || q.state === "conflict")
                        ? "goes only once you choose what to do with it."
                        : "goes to your vault when it can be reached."
                  }`
                : just.said;
            return (
              <div className="cap-said-wrap">
                <Said then={just.waiting ? undefined : (
                  <span className="cap-said-actions">
                    <Button small kind="quiet" onClick={() => void link.open(just.r)}>Open</Button>
                    {here && (
                      <Button small kind="quiet" aria-label={`Move to mode (currently ${just.mode.name})`} onClick={() => setRouting(just.r)}>
                        Move
                      </Button>
                    )}
                  </span>
                )}>{liveSaid}</Said>
              </div>
            );
          })()}
        </div>
        <div className="cap-stream">
          {waitingRows.length > 0 && (
            <>
              <List
                label="Waiting"
                rows={waitingRows.map((q) => ({
                  key: q.id,
                  title: waitingTitle(q),
                  aside: captureWhen(q.madeAt),
                  meta: waitingMeta(q),
                }))}
              />
              {/* (said once: just after a Save it is said above) */}
              {!(just?.waiting && !text) && <Row quiet>{queuedNotice(unsentQueued)}</Row>}
            </>
          )}
          <RecordingList r={rec} />
          {failed ? <Problem error={failed} onRetry={() => void start()}>Couldn't read {(listed || activeMode.name).replace(/\/$/, "")}</Problem>
            : items === null ? <Loading /> : !items.length ? <Empty>Nothing captured yet.</Empty> : (
              <div className="cap-list-wrap" style={{ "--cap-count": `" · ${items.length > shownN ? `${shownN}+` : items.length}"` } as CSSProperties}>
                <List
                  label={listLabel}
                  more={items.length > shownN ? { label: "More", onPress: () => setShownN((n) => n + PAGE) } : undefined}
                  rows={items.slice(0, shownN).map((r) => {
                    const typed = (r.types ?? []).filter((x) => x !== "capture" && x !== "note");
                    const pending = words.say(r.body);
                    const { raw, title, aside } = rowTitleAndWhen(r);
                    return {
                      key: r.id,
                      title,
                      aside,
                      onPress: () => void link.open(r),
                      ...(here ? { action: { label: "Move", aria: `Move ${raw} to mode`, onPress: () => setRouting(r) } } : {}),
                      meta: pending ?? [typed.length ? Title(typed[0]) : "", metaOf(r, words.strip(r.body))].filter(Boolean).join(" · "),
                    };
                  })}
                />
              </div>
            )}
          {words.stalled && <Row quiet>A voice note has no words yet. <Button small kind="quiet" onClick={() => { words.again(); void load().catch(() => {}); }}>Check again</Button></Row>}
        </div>
      </div>
      {modeSheet === "pick" && here && (
        <ModePicker
          modes={modes}
          activeId={activeMode.id}
          defaultId={defaultModeId}
          vaultTypes={vaultTypes}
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
          vaultTypes={vaultTypes}
          onSave={addQuickMode}
          onClose={() => setModeSheet(null)}
        />
      )}
      {routing && here && (
        <RouteSheet
          r={routing}
          modes={modes}
          types={allTypes}
          vaultTypes={vaultTypes}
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
  r, modes, types, vaultTypes = [], close, toMode, move, type,
}: {
  r: Rec;
  modes: readonly CaptureMode[];
  types: string[];
  vaultTypes?: readonly string[];
  close: () => void;
  toMode: (m: CaptureMode) => Promise<void>;
  move: (folder: string, name: string) => Promise<void>;
  type: (t: string) => Promise<void>;
}) {
  const [sub, setSub] = useState<"move" | "type" | null>(null);
  const [folder, setFolder] = useState(folderPart(r.path).replace(/\/$/, ""));
  const [name, setName] = useState(filePart(r.path));
  const [busy, setBusy] = useState(false);
  const current = modeOfRecord(r, modes, vaultTypes);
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
          meta: modeHint(m, vaultTypes),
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
        // buttons, not a ChipGroup: each pick writes to the vault, and a radio group picks on every arrow key
        <div className="pa-actions" role="group" aria-label="Its type">
          {types.map((x) => <Button key={x} small kind={has.includes(x) ? "primary" : "quiet"} aria-pressed={has.includes(x)} disabled={busy} onClick={() => void run(() => type(x), "Not changed")}>{Title(x)}</Button>)}
          {has.length > 0 && <Button small kind="quiet" disabled={busy} onClick={() => void run(() => type(""), "Not changed")}>A plain note</Button>}
        </div>
      )}
    </Drawer>
  );
}
