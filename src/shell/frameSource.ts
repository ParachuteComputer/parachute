// Which frame runs: the built-in one, or the person's own, a record in their home vault. The shell never comes from a
// vault; the frame may. Copy-on-write: the built-in frame runs until the person (or their agent) makes a frame of their
// own, by "Make this mine" (which copies the built-in one into the home vault) or by writing the record. From then on
// it is theirs: a newer built-in frame is offered in Settings, never written over theirs.
//
//   home vault       the person's choice (Settings), else the first vault this device signed in to
//   the record       a note in the home vault tagged `parachute-frame`, extension tsx or jsx: one module whose default
//                    export is the frame. Its metadata `frame.based_on` names the built-in frame it was copied from. It
//                    may import components of the home vault (`component:<id>`) and files beside it (`./name`, in
//                    `Parachute/Frame/`): read with it, and inside the hash its approval is of (checkFrame.ts
//                    `frameHash`), so a change to any of them asks again. It may export `Bar`: the navigation, run in
//                    the bar's slot (FrameHost.tsx BarHost) once approved with its card saying so.
//   runs when        the self-test has passed on this device (and isn't running), and the person allowed this exact
//                    code, under this gate mode, on the frame's card (frameChoice.ts). Changed code asks again.
//   offline          the last allowed copy (kept on this device) runs while the home vault can't be read.
//   stops            a frame that fails gives way to the built-in one; one still marked as shown when the app starts
//                    again (it hung the app, or the app closed while it showed) asks again on its card.
import { tellMain } from "../vault/words";
import { useSyncExternalStore } from "react";
import defaultSource from "../frame/default-frame.tsx?raw";
import { codeHash, codeKindOf, prepare, TRANSPILER } from "../applet/code";
import { changeNoteOf } from "../applet/diff";
import { exportsBar, frameHash, importProblems } from "../frame/checkFrame";
import { filesOf, importsOf } from "../applet/imports";
import type { FrameModule } from "./frameDoc";
import { proxyOnly } from "../applet/sandboxTransport";
import { gateNow, runSelfTest, selfTestRunning, subscribeGate } from "../applet/selftest/run";
import { clientFor, onHubAnswered } from "../vault/client";
import { isMine, HOME_KEY } from "../vault/whose";
import { listVaults, subscribeVaults, type VaultRecord } from "../vault/store";
import { registerVaultForgetter } from "../vault/forget";
import { choose, type Approved, type Card, type Choice, type FrameImport, type Kept, type Mode, type Read } from "./frameChoice";
export type { Card, Choice, FrameImport, Kept, Read };

export const FRAME_TAG = "parachute-frame";
export const FRAME_PATH = "Parachute/Frame";
export { HOME_KEY } from "../vault/whose";
export const FRAMES_KEY = "parachute.frames.v1";
export const DEFAULT_FRAME_SOURCE = defaultSource;
export const defaultFrameHash = (): Promise<string> => codeHash("tsx", DEFAULT_FRAME_SOURCE);

// ── what this device keeps ──

const storage = () => (typeof localStorage === "undefined" ? null : localStorage);
function readJson<T>(key: string, fallback: T): T { try { const v: unknown = JSON.parse(storage()?.getItem(key) ?? "null"); return v && typeof v === "object" ? (v as T) : fallback; } catch { return fallback; } }
/** Whether it was kept (false: the device's storage full). With no storage at all, nothing lasts past this session. */
const writeJson = (key: string, v: unknown): boolean => { try { const s = storage(); if (!s) return true; s.setItem(key, JSON.stringify(v)); return true; } catch { return false; } };

/** The home vault, always one that is the person's own (vault/whose.ts): their choice if this device still holds it and
 *  it is theirs, else the first vault they signed in to that is theirs. Someone else's vault is never the home. */
export function homeVault(list: readonly VaultRecord[] = listVaults()): VaultRecord | null {
  let chosen: string | null = null;
  try { chosen = storage()?.getItem(HOME_KEY) ?? null; } catch { chosen = null; }
  const mine = list.filter(isMine);
  // at the same time: the first by name
  return mine.find((v) => v.key === chosen) ?? [...mine].sort((a, b) => a.addedAt.localeCompare(b.addedAt) || a.vault.localeCompare(b.vault))[0] ?? null;
}

/** Keep the home this device has now as its home, when it was only the default (the first of the person's own): a
 *  sign-in that keeps new records of earlier vaults must not move it. */
export function holdHome() {
  let chosen: string | null = null;
  try { chosen = storage()?.getItem(HOME_KEY) ?? null; } catch { chosen = null; }
  const list = listVaults();
  if (list.some((v) => v.key === chosen && isMine(v))) return;
  const home = homeVault(list);
  if (home) { try { storage()?.setItem(HOME_KEY, home.key); } catch { /* this session only */ } }
}

// ── the store ──

/** A write a frame of the person's asked for, which the shell asks about once more on its own sheet. */
export type WriteAsk = { title: string; body: string; act: string };
type State = { read: Read | null; reading: boolean; defaultHash: string | null; rev: number; linkOut: string | null; writeAsk: WriteAsk | null };
let state: State = { read: null, reading: false, defaultHash: null, rev: 0, linkOut: null, writeAsk: null };
const listeners = new Set<() => void>();
const set = (p: Partial<State>) => { state = { ...state, ...p, rev: state.rev + 1 }; listeners.forEach((f) => f()); };
const kept = (): Kept => readJson<Kept>(FRAMES_KEY, {});
const keep = (k: Kept): boolean => { const ok = writeJson(FRAMES_KEY, k); set({}); return ok; };
// a frame still marked as shown when the app starts: the app stopped while it showed (it may have hung the app, or the
// app was closed in a way that leaves no time to say so). Its card asks before it runs again.
{ const k = kept(); if (k.starting) writeJson(FRAMES_KEY, { ...k, starting: undefined, suspect: k.starting }); }
// and a preview still marked as on screen: the code on its card may hang the app, so its card says so (FrameArea.tsx)
{ const k = kept(); if (k.previewing) writeJson(FRAMES_KEY, { ...k, previewing: undefined, previewStopped: k.previewing }); }
void defaultFrameHash().then((h) => set({ defaultHash: h }));

/** The gate for a frame from a vault: the self-test's mode, or closed while it runs (a frame mounted during the
 *  self-test could be taken for one of its probes). */
const gate = (): Mode | "closed" => (selfTestRunning() ? "closed" : gateNow());

export function currentChoice(): Choice {
  const k = kept();
  return choose({ mode: gate(), home: homeVault()?.key ?? null, read: state.read, kept: failedNow && !k.failed ? { ...k, failed: failedNow } : k });
}

let generation = 0;
// a read that found the home vault out of reach is made again once its hub answers anything (once: a read made so
// that can't reach it either, while the hub answers the app's other calls, waits for the next time it is read)
let againOnAnswer = false, answerRead = 0;
/** Read the home vault's frame record again (when the frame is shown, and from Settings). A read that a newer one
 *  (or a change of home) overtook is dropped. Always the hub's own answer, never a copy kept of an earlier read
 *  (vault/readCache.ts): "no frame here" from a copy kept before Make this mine would take the frame the person allowed
 *  off this device (T-798). Until the hub answers, and while it can't be reached, the copy allowed last runs. */
export async function readFrameRecord(): Promise<void> {
  const home = homeVault();
  const mine = ++generation;
  if (!home) { set({ read: null, reading: false }); return; }
  set({ reading: true });
  let read: Read;
  try {
    const rows = await clientFor(home).queryNotes({ tag: FRAME_TAG, includeContent: true, includeMetadata: true, limit: 50 });
    const frames = rows.filter((r) => { const k = codeKindOf(r as { extension?: string }); return k === "tsx" || k === "jsx"; });
    if (!frames.length) read = rows.length ? { vault: home.key, state: "bad", error: "its frame note isn't a tsx or jsx note" } : { vault: home.key, state: "none" };
    else if (frames.length > 1) read = { vault: home.key, state: "many", paths: frames.map((f) => f.path ?? f.id) };
    else {
      const f = frames[0];
      const kind = codeKindOf(f as { extension?: string }) as "tsx" | "jsx";
      const source = f.content ?? "";
      const meta = (f.metadata ?? {}) as { frame?: { based_on?: unknown } };
      const rawRev = (f as { body_rev?: unknown }).body_rev;
      const bodyRev = typeof rawRev === "string" && rawRev ? rawRev : null;
      const path = f.path ?? f.id;
      // what it imports, read with it from the hub (never a copy), and inside its hash
      const imp = await frameImports(home, source, path, kind);
      read = !imp.ok ? { vault: home.key, state: "bad", error: imp.error }
        : { vault: home.key, state: "found", noteId: f.id, path, kind, source, hash: await frameHash(kind, source, imp.imports),
          basedOn: typeof meta.frame?.based_on === "string" ? meta.frame.based_on : null, updatedAt: (f as { updatedAt?: string }).updatedAt ?? null, bodyRev,
          imports: imp.imports, bar: exportsBar(source), note: changeNoteOf(f.metadata) };
    }
  } catch (e) {
    const status = (e as { status?: number } | null)?.status;
    read = status && status < 500 && status !== 408 && status !== 429 ? { vault: home.key, state: "bad", error: e instanceof Error ? e.message : "it couldn't be read" } : { vault: home.key, state: "unreachable" };
  }
  if (mine !== generation || homeVault()?.key !== home.key) return;
  // the person's frame is gone from their vault (or there are two): the copy kept of it goes too (it mustn't run offline
  // later). An error reply keeps it: the vault may only be refusing for now.
  const k = kept();
  if ((read.state === "none" || read.state === "many") && k.approved?.vault === home.key) keep({ ...k, approved: undefined });
  againOnAnswer = read.state === "unreachable" && mine !== answerRead;
  set({ read, reading: false });
}

/** What a frame's code imports, read from the home vault (`fresh`: the hub's own answer): components there by their id,
 *  and files beside the record. Only the home vault's own: a pointer to another vault's component is refused, as is
 *  anything a frame can't run (checkFrame.ts `importProblems`). A frame that imports nothing reads nothing more. */
async function frameImports(home: VaultRecord, source: string, path: string, kind: "tsx" | "jsx"): Promise<{ ok: true; imports: FrameImport[] } | { ok: false; error: string }> {
  const problem = (await importProblems(source, "main", "it", kind))[0];
  if (problem) return { ok: false, error: problem };
  if (!importsOf(source).length && !filesOf(source).length) return { ok: true, imports: [] };
  // (loaded only here: the resolver reaches pointers.ts, which reads the home vault through this module)
  const { readImports } = await import("../applet/resolveImports");
  const r = await readImports(home, source, path, { fresh: true });
  if (!r.ok) {
    // what it imports couldn't be listed (out of reach, say): no fault of the frame's, so not "bad"; the read throws, as
    // one of the frame record does, and the copy allowed here runs (readFrameRecord's catch: unreachable)
    if (r.unreachable) throw new Error(r.error);
    return { ok: false, error: r.error };
  }
  const out: FrameImport[] = [];
  for (const i of r.imports) {
    const file = i.id.startsWith("./");
    if (!i.own || i.vault !== home.vault) return { ok: false, error: `it imports «${i.id}» from ${i.vault}: a frame imports only components in your main vault` };
    // (a CSS file is the app's own wrapper of its sheet: nothing of the author's to judge)
    const p = i.id.endsWith(".css") ? undefined : (await importProblems(i.source, file ? "file" : "component", `«${file ? i.id.slice(2) : i.id}»`, i.kind === "jsx" ? "jsx" : "tsx"))[0];
    if (p) return { ok: false, error: p };
    out.push({ id: i.id, name: i.name, kind: i.kind, source: i.source, hash: i.hash });
  }
  return { ok: true, imports: out };
}

/** Each import compiled, or why one doesn't. */
async function compileImports(imports: readonly FrameImport[]): Promise<{ ok: true; mods: (FrameImport & { js: string })[] } | { ok: false; error: string }> {
  const mods: (FrameImport & { js: string })[] = [];
  for (const i of imports) {
    const p = await prepare(i.source, i.kind);
    if (!p.compiled?.ok) return { ok: false, error: `«${i.id}» doesn't compile: ${p.compiled && !p.compiled.ok ? p.compiled.error : "?"}` };
    mods.push({ ...i, js: p.compiled.js });
  }
  return { ok: true, mods };
}

// (a read that found the home vault out of reach: againOnAnswer, above)
onHubAnswered((key) => {
  // (not an answer to a read of the frame on its way now: that read says for itself)
  if (!againOnAnswer || state.reading || key !== homeVault()?.key || state.read?.state !== "unreachable" || state.read.vault !== key) return;
  againOnAnswer = false;
  answerRead = generation + 1;
  void readFrameRecord();
});

/** A frame's code, ready to run: its module, and what it imports, each compiled. */
export type FrameCode = { js: string; hash: string; from: "built-in" | "vault"; imports: FrameModule[] };
const modules = (mods: readonly { id: string; js: string }[] | undefined): FrameModule[] => (mods ?? []).map((m) => ({ id: m.id, js: m.js }));

/** The frame's code to run now: the built-in one, or the home vault's (kept transpiled; made again for a newer transpiler). */
export async function frameCode(c: Choice): Promise<FrameCode | { error: string }> {
  if (c.run === "vault") {
    const a = c.approved;
    if (a.t === TRANSPILER) return { js: a.js, hash: c.hash, from: "vault", imports: modules(a.imports) };
    const p = await prepare(a.source, a.kind);
    if (!p.compiled?.ok) return { error: p.compiled && !p.compiled.ok ? p.compiled.error : "it couldn't be read" };
    const m = await compileImports(a.imports ?? []);
    if (!m.ok) return { error: m.error };
    // only if it is still the one allowed: a decline or sign-out while this compiled must not be undone
    const now = kept();
    if (now.approved?.vault === a.vault && now.approved.hash === a.hash) keep({ ...now, approved: { ...now.approved, js: p.compiled.js, t: TRANSPILER, ...(m.mods.length ? { imports: m.mods } : {}) } });
    return { js: p.compiled.js, hash: c.hash, from: "vault", imports: modules(m.mods) };
  }
  const p = await prepare(DEFAULT_FRAME_SOURCE, "tsx");
  if (!p.compiled?.ok) throw new Error("the built-in frame doesn't compile");
  return { js: p.compiled.js, hash: p.hash, from: "built-in", imports: [] };
}

/** The code its card asks about, to run sealed as a preview (FrameArea.tsx): the record as read now, if it is still the
 *  one on the card. Nothing of it is kept: a preview allows nothing (only that one is on screen: previewShown). */
export async function previewCode(card: Pick<Card, "vault" | "noteId" | "hash">): Promise<FrameCode | { error: string }> {
  const r = state.read;
  if (r?.state !== "found" || r.vault !== card.vault || r.noteId !== card.noteId || r.hash !== card.hash) return { error: "the frame changed again: look at it once more" };
  const p = await prepare(r.source, r.kind);
  if (!p.compiled?.ok) return { error: `its code doesn't compile: ${p.compiled && !p.compiled.ok ? p.compiled.error : "?"}` };
  const m = await compileImports(r.imports ?? []);
  if (!m.ok) return { error: m.error };
  return { js: p.compiled.js, hash: r.hash, from: "vault", imports: modules(m.mods) };
}

/** What the card shows of a change: its maker's note, the code before (the copy this device allowed of this record) and
 *  now, whether it draws the navigation, and what it imports, with the imports that changed since that copy. */
export function frameReview(card: Pick<Card, "vault" | "noteId" | "hash">): { note: string | null; before: string | null; after: string; bar: boolean; imports: FrameImport[]; changedImports: string[];
  /** the copy allowed here has this very code, of this kind, importing the same: what moved its hash is how it is counted */ sameCode: boolean } | null {
  const r = state.read;
  if (r?.state !== "found" || r.vault !== card.vault || r.noteId !== card.noteId || r.hash !== card.hash) return null;
  const a = kept().approved;
  const was = a && a.vault === card.vault && a.noteId === card.noteId ? a : null;
  const imports = r.imports ?? [];
  const changedImports = was ? imports.filter((i) => !was.imports?.some((x) => x.id === i.id && x.hash === i.hash)).map((i) => i.id) : [];
  return { note: r.note ?? null, before: was ? was.source : null, after: r.source, bar: !!r.bar, imports, changedImports,
    sameCode: !!was && was.source === r.source && was.kind === r.kind && changedImports.length === 0 && (was.imports?.length ?? 0) === imports.length };
}

/** Allow the record's code as it is now (the card's Use it). Keeps the transpiled copy, and its code, for offline.
 *  `confirm`: what must happen once it is known to be runnable and before it is kept (the signed approval, FrameCard.tsx);
 *  its throw is the caller's. The record and the gate are checked again after it (an unlock takes its time). */
export async function allowFrame(vault: string, noteId: string, hash: string, confirm?: (g: Mode) => Promise<void>): Promise<{ ok: true } | { ok: false; error: string }> {
  const readNow = () => (state.read?.state === "found" && state.read.vault === vault && state.read.noteId === noteId && state.read.hash === hash ? state.read : null);
  const r = readNow();
  if (!r) return { ok: false, error: "the frame changed again: look at it once more" };
  const g = gate();
  if (g === "closed") return { ok: false, error: "frames from a vault run only once the self-test has passed here" };
  const p = await prepare(r.source, r.kind);
  if (!p.compiled?.ok) return { ok: false, error: `its code doesn't compile: ${p.compiled && !p.compiled.ok ? p.compiled.error : "?"}` };
  const m = await compileImports(r.imports ?? []);
  if (!m.ok) return { ok: false, error: m.error };
  if (confirm) {
    await confirm(g);
    if (!readNow()) return { ok: false, error: "the frame changed again: look at it once more" };
    if (gate() !== g) return { ok: false, error: "how frames run here changed meanwhile: look at it once more" };
  }
  const approved: Approved = { vault, noteId, hash, js: p.compiled.js, t: TRANSPILER, source: r.source, kind: r.kind, mode: g, ...(m.mods.length ? { imports: m.mods } : {}), ...(r.bar ? { bar: true } : {}) };
  // the device's storage full (a frame and all it imports is kept whole, so it runs offline): nothing was kept, so say so
  if (!keep({ ...kept(), approved, declined: undefined, failed: undefined, starting: undefined, suspect: undefined, barFailed: undefined, previewStopped: undefined })) return { ok: false, error: "this device couldn't keep it: its storage is full. Make room, or make the frame smaller" };
  barFailedNow = null;
  failedNow = null;
  return { ok: true };
}
export function declineFrame(vault: string, noteId: string, hash: string) {
  const k = kept();
  // "use the built-in frame" is the person's latest word: no copy of this vault's frame runs (offline, or before a read
  // lands), whichever version was allowed before
  keep({ ...k, declined: { vault, noteId, hash }, suspect: undefined, ...(k.approved?.vault === vault ? { approved: undefined } : {}) });
}
/** Ask again about the person's frame: forget that they chose the built-in one, or that theirs (or its navigation) stopped. */
export function askAgain() { failedNow = null; barFailedNow = null; keep({ ...kept(), declined: undefined, failed: undefined, starting: undefined, barFailed: undefined, previewStopped: undefined }); }
/** Try the frame's navigation again (Settings): only that; the frame's own marks stay as they are. */
export function retryBar() { barFailedNow = null; keep({ ...kept(), barFailed: undefined }); }
/** Run the self-test again, asked for by the person. On a web build told of a sandbox origin it may be that the address
 *  frames run on didn't answer, and does now: a frame's navigation that only stopped for this session is tried again too. */
export function checkAgain() { if (proxyOnly()) { barFailedNow = null; set({}); } runSelfTest(); }
/** A card's Preview is on screen (its code's hash), or no longer (null): kept, so a preview that hangs the app is known
 *  at the next start (`previewStopped`, which its card says; shown again, it is that preview's mark again). */
export function previewShown(hash: string | null) {
  const k = kept();
  if ((k.previewing ?? null) !== hash || (hash && k.previewStopped)) keep({ ...k, previewing: hash ?? undefined, ...(hash ? { previewStopped: undefined } : {}) });
}
/** Stop using the person's frame on this device: the built-in one runs until they ask for theirs again. */
export function useBuiltIn() {
  const r = state.read;
  const k = kept();
  keep({ ...k, approved: undefined, suspect: undefined, declined: r?.state === "found" ? { vault: r.vault, noteId: r.noteId, hash: r.hash } : k.declined });
}
/** Signing out of a vault forgets the frame this device kept from it. */
export function forgetVaultFrame(vault: string) {
  const k = kept();
  const next: Kept = {
    ...k,
    ...(k.approved?.vault === vault ? { approved: undefined } : {}),
    ...(k.declined?.vault === vault ? { declined: undefined } : {}),
    // (a preview's marks name only a version's hash: gone with any vault forgotten, at worst a warning unsaid)
    previewing: undefined, previewStopped: undefined,
  };
  const empty = !next.approved && !next.declined && !next.failed && !next.starting && !next.suspect && !next.barFailed && !next.previewing && !next.previewStopped;
  if (empty) {
    storage()?.removeItem(FRAMES_KEY);
    set(state.read?.vault === vault ? { read: null } : {});
  } else {
    keep(next);
  }
  const home = homeVault();
  if (home && home.key !== vault) void readFrameRecord();
}

registerVaultForgetter("frame-source", (scope) => {
  forgetVaultFrame(scope.vaultKey);
});
/** The frame said it stopped (its own words, shown quoted in Settings): the built-in one runs, now and on later starts,
 *  until its code changes or the person asks for it again. */
export function frameFailed(hash: string, why: string, persist = true) {
  if (persist) keep({ ...kept(), failed: { hash, why: why.slice(0, 200) }, starting: undefined });
  // only slow, perhaps: the built-in one for this session
  else { failedNow = { hash, why }; set({}); }
}
/** A frame that didn't start in time this session (it may only have been slow): the built-in one runs until restart. */
let failedNow: { hash: string; why: string } | null = null;
/** A frame from a vault is shown, in the foreground: if the app starts again with this mark still there, the app stopped
 *  while it showed (a page that hangs can't clear it; one that is left, hidden or closed does), and its card asks again.
 *  Its screens and its `Bar` hold the mark each (`who`): it goes only when neither shows. */
const showing = new Set<string>();
export function frameShown(hash: string, who: "frame" | "bar" = "frame") { showing.add(`${who} ${hash}`); const k = kept(); if (k.starting !== hash) keep({ ...k, starting: hash }); }
export function frameHidden(hash: string, who: "frame" | "bar" = "frame") {
  showing.delete(`${who} ${hash}`);
  if (showing.has(`frame ${hash}`) || showing.has(`bar ${hash}`)) return;
  const k = kept(); if (k.starting === hash) keep({ ...k, starting: undefined });
}

// ── the navigation a frame draws (its `Bar`, in the bar's slot: FrameHost.tsx BarHost) ──

/** A `Bar` that didn't start, or went silent, this session: the app's own bar until restart. */
let barFailedNow: string | null = null;
/** The frame's `Bar` stopped (`persist`: with an error of its own; else it went silent): the app's own bar is drawn, on
 *  later starts too when it said why, until its code changes. The frame's screens go on running. */
export function barFailed(hash: string, why: string, persist = true) {
  if (persist) keep({ ...kept(), barFailed: { hash, why: why.slice(0, 200) } });
  else { barFailedNow = hash; set({}); }
}
/** The frame whose `Bar` runs in the bar's slot now, or null for the app's own bar: only a frame from the vault running
 *  here, approved with its card saying it draws the navigation, whose `Bar` hasn't stopped. */
export function barNow(c: Choice = currentChoice(), k: Kept = kept()): { hash: string } | null {
  if (c.run !== "vault" || !c.approved.bar) return null;
  if (k.barFailed?.hash === c.hash || barFailedNow === c.hash) return null;
  return { hash: c.hash };
}

export function setHome(key: string) { try { storage()?.setItem(HOME_KEY, key); } catch { /* session only */ } set({ read: null }); void readFrameRecord(); tellMain(homeVault(), true); }

/** Allow what was just written, only if the vault holds exactly that: the built-in frame, in the note just written.
 *  Anything else (someone changed it in between) is the card's to ask about. */
async function allowWritten(noteId: string): Promise<void> {
  await readFrameRecord();
  const r = state.read;
  const home = homeVault();
  if (!home || r?.state !== "found" || r.vault !== home.key || r.noteId !== noteId || r.hash !== await defaultFrameHash()) return;
  const ok = await allowFrame(home.key, r.noteId, r.hash);
  if (!ok.ok) throw new Error(ok.error);
}

/** "Make this mine": copy the built-in frame into the home vault, as its record, and run it. */
export async function makeThisMine(): Promise<void> {
  const home = homeVault();
  if (!home) throw new Error("There's no main vault yet.");
  const based = await defaultFrameHash();
  const made = await clientFor(home).createNote({ path: FRAME_PATH, content: DEFAULT_FRAME_SOURCE, tags: [FRAME_TAG], metadata: { frame: { based_on: based } }, extension: "tsx" } as Parameters<ReturnType<typeof clientFor>["createNote"]>[0]);
  await allowWritten(made.id);
}

/** Take the newer built-in frame into the person's record. Their code is kept beside it, in a note of its own. */
export async function takeNewDefault(): Promise<void> {
  const home = homeVault();
  const r = state.read;
  if (!home || r?.state !== "found" || r.vault !== home.key) throw new Error("There's no frame of yours to update.");
  const c = clientFor(home);
  const day = new Date().toISOString().slice(0, 10);
  await c.createNote({ path: `${r.path} (yours, ${day})`, content: r.source, extension: r.kind } as Parameters<typeof c.createNote>[0]);
  const based = await defaultFrameHash();
  await c.updateNote(r.noteId, { content: DEFAULT_FRAME_SOURCE, metadata: { frame: { based_on: based } }, ...(r.updatedAt ? { if_updated_at: r.updatedAt } : {}), ...(r.bodyRev ? { if_body_rev: r.bodyRev } : {}) } as Parameters<typeof c.updateNote>[1]);
  await allowWritten(r.noteId);
}
/** Keep their frame as it is: this newer built-in frame isn't offered again. */
export function keepMine(defaultHash: string) { keep({ ...kept(), keptMine: defaultHash }); }

/** Is a newer built-in frame on offer? The record was copied from another built-in frame, and they didn't say keep mine. */
export function proposal(s: State = state, k: Kept = kept()): boolean {
  return s.read?.state === "found" && !!s.defaultHash && s.read.basedOn !== null && s.read.basedOn !== s.defaultHash && k.keptMine !== s.defaultHash;
}

// ── a link out from a frame of the person's: the shell shows the whole address first ──

/** After the question is answered, no new one for longer than a tap lasts (5 s): the next asks need a new tap in the frame. */
export const LINK_OUT_REST_MS = 6_000;
/** Open counts only for a tap that began this long after the question was on screen (FrameArea's LinkOutQuestion):
 *  the second tap of a double tap can't answer it, even if the frame held the page up between the two. */
export const LINK_OUT_HOLD_MS = 700;
let pendingOpen: ((open: boolean) => void) | null = null;
let restUntil = 0;
/** Ask the person, on the shell's own screen, before a frame from a vault opens an address outside the app. One
 *  question at a time (a new ask while one is up is refused, never swapped in), and none for a while after. */
export function confirmLinkOut(url: string, now: () => number = Date.now): Promise<boolean> {
  if (pendingOpen || now() < restUntil) return Promise.resolve(false);
  return new Promise((res) => {
    pendingOpen = (open) => { pendingOpen = null; restUntil = now() + LINK_OUT_REST_MS; set({ linkOut: null }); res(open); };
    set({ linkOut: url });
  });
}
/** The person's answer. */
export function answerLinkOut(open: boolean) { pendingOpen?.(open); }
/** Ask the person, on the shell's own sheet, before a frame from a vault writes into their vault (bringing something
 *  in, adding to home: docs/design/EMBED.md). The same one-at-a-time rule and timing as a link out. */
export function confirmWrite(q: WriteAsk, now: () => number = Date.now): Promise<boolean> {
  if (pendingOpen || now() < restUntil) return Promise.resolve(false);
  return new Promise((res) => {
    pendingOpen = (yes) => { pendingOpen = null; restUntil = now() + LINK_OUT_REST_MS; set({ writeAsk: null }); res(yes); };
    set({ writeAsk: q });
  });
}

const subscribe = (f: () => void) => {
  listeners.add(f);
  const a = subscribeGate(f), b = subscribeVaults(f);
  return () => { listeners.delete(f); a(); b(); };
};
/** The bar's slot (BottomBar.tsx): the frame whose `Bar` it runs, and the reason the app's own bar is drawn in its place
 *  when it stopped with an error (Settings says it). */
export function useFrameBar(): { slot: { hash: string } | null; failedWhy: string } {
  useSyncExternalStore(subscribe, () => `${state.rev}:${gate()}:${homeVault()?.key ?? ""}`);
  const c = currentChoice(), k = kept();
  return { slot: barNow(c, k), failedWhy: c.run === "vault" && k.barFailed?.hash === c.hash ? k.barFailed.why : "" };
}

export function useFrameSource() {
  useSyncExternalStore(subscribe, () => `${state.rev}:${gate()}:${homeVault()?.key ?? ""}`);
  const k = kept();
  return { choice: currentChoice(), read: state.read, reading: state.reading, failedWhy: k.failed?.why ?? failedNow?.why ?? "", proposal: proposal(), defaultHash: state.defaultHash, linkOut: state.linkOut, writeAsk: state.writeAsk,
    /** how frames from a vault run here now ("closed" also while the self-test runs): a preview is offered only "sealed" */
    gate: gate(),
    /** the hash of a card's code whose Preview was on screen when the app last stopped */
    previewStopped: k.previewStopped ?? null };
}
