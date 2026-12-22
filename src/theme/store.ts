// The theme the app shows now (theme.ts): the built-in one, or the home vault's theme record. Like the settings and the
// frame records, it lives on the person's side, so their agent can change it by writing that note, and the app keeps
// the last copy it read, so it opens in their look even when the vault can't be reached.
//
//   live           the shell holds a live query on the record's tag (the vault's `subscribe`, over a WebSocket): a change
//                  to the note restyles the shell, the frame and every applet at once, without a restart or a poll.
//   copy-on-write  the built-in theme until the first change: "Make this look mine" (or a change made in Settings) writes it
//                  into the home vault; from then on that note is the theme.
//   applied        the shell sets the derived tokens on its own document; the frame and applets receive them as theme events.
//   built-in here  a device can draw the built-in look whatever the note says ("Built-in look here" in Settings → Look,
//                  or `?look=built-in` on the web): the way back from a look nobody can read.
//   stylesheet     the note's body may hold CSS in fenced `css` blocks (sheet.ts). It never touches the shell's own
//                  document: it goes, checked and in its own layer, to the frame and to each applet's screen, and only
//                  once kept on this device or while previewed here (sheetChoice.ts). Never in Daylight, never under
//                  "Built-in look here".
import { useSyncExternalStore } from "react";
import type { Note } from "@openparachute/surface-client";
import { plain } from "../applet/contract";
import { clientFor, keptClientFor } from "../vault/client";
import { onFresh } from "../vault/readCache";
import { homeVault } from "../shell/frameSource";
import { openBundleNow, subscribeSettings } from "../shell/homeSettings";
import { registerVaultForgetter } from "../vault/forget";
import {
  DEFAULT_THEME,
  MOTION_CSS,
  PALETTE_NAMES,
  SAFE_TOKEN_KEYS,
  SPACE,
  TOKEN_KEYS,
  TYPE_SCALE,
  cssOf,
  deriveFromTheme,
  hourOf,
  migrateStoredTheme,
  onScreen,
  recordOf,
  resolveTheme,
  safeTokensOf,
  themeFrom,
  tokensOf,
  withAccent,
  withLook,
  withMaterial,
  withTodays,
  type Corners,
  type Density,
  type DerivedTheme,
  type Hour,
  type LookName,
  type Materials,
  type Motion,
  type Scheme,
  type ScreenChoice,
  type Theme,
  type Tokens,
  type TypeStep,
  typeStepCss,
} from "./theme";
import { FONTS_CSS, loadLookFonts, loadedLookFonts, lookFacesFor } from "./fonts";
import { paletteOf } from "./looks";
import {
  LOOK_TAG,
  THEME_PATH,
  THEME_BODY,
  THEME_TAG,
  isSavedLookPath,
  keepLookOnClient,
  pickThemeNote,
  rawThemeFromNote,
  type LookVaultClient,
} from "./lookRecords";
import { dismissOfferedLook, readLooks } from "./lookStore";
import { checkSheetCached, sheetSourceOf, type SheetCheck } from "./sheet";
import { atStart, chooseSheet, declinedHere, keptHere, runningNow, sessionEnded, unmarked, type SheetChoice, type SheetHere } from "./sheetChoice";

export { THEME_PATH, THEME_TAG, pickThemeNote };
export const THEME_KEY = "parachute.theme.v1";

/** `sheet`: the source of the note's stylesheet (its fenced `css` blocks), "" for none; kept so a kept look draws offline. */
type Kept = { vault: string; theme: Theme; noteId: string | null; raw: unknown; sheet: string };
const storage = () => (typeof localStorage === "undefined" ? null : localStorage);

// The copy in memory is the one used; storage is where it outlasts the app. Read once, migrated through `fromV1()`
// once per change, never per call.
let memory: Kept | null | undefined;
function kept(): Kept | null {
  if (memory !== undefined) return memory;
  try {
    const stored = storage()?.getItem(THEME_KEY) ?? null;
    const m = migrateStoredTheme(stored);
    const extra = stored ? JSON.parse(stored) as { theme?: unknown; sheet?: unknown } : null;
    memory = m ? { ...m, raw: extra?.theme ?? null, sheet: typeof extra?.sheet === "string" ? extra.sheet : "" } : null;
  } catch { memory = null; }
  return memory;
}
function keep(vault: string, raw: unknown, noteId: string | null, sheet: string) {
  memory = { vault, theme: themeFrom({ theme: raw }), noteId, raw, sheet };
  try { storage()?.setItem(THEME_KEY, JSON.stringify({ vault, theme: raw, noteId, ...(sheet ? { sheet } : {}) })); } catch { /* kept in memory, for this session */ }
}

/** The theme note as last read (its look and the source of its stylesheet), or none. */
function noteNow(): Kept | null {
  const k = kept();
  const home = homeVault();
  return k && home && k.vault === home.key && k.noteId ? k : null;
}

/** Personal theme fallback: the home vault's `Parachute/Theme` record as last read, else the built-in default. Where
 *  the note's stylesheet is not the one kept here, the whole look kept here (sheetChoice.ts). */
export function personalThemeNow(): { theme: Theme; from: "built-in" | "vault"; noteId: string | null } {
  const k = noteNow();
  if (!k) return { theme: DEFAULT_THEME, from: "built-in", noteId: null };
  const here = sheetHere();
  if (lookChoice().look === "kept" && here.kept) return { theme: themeFrom({ theme: here.kept.raw }), from: "vault", noteId: k.noteId };
  return { theme: k.theme, from: "vault", noteId: k.noteId };
}

// ── the stylesheet on this device (sheetChoice.ts) ──

export const SHEET_KEY = "parachute.sheet.v1";
let sheetMemory: SheetHere | undefined;
function sheetHere(): SheetHere {
  if (sheetMemory !== undefined) return sheetMemory;
  try {
    const v = JSON.parse(storage()?.getItem(SHEET_KEY) ?? "null") as SheetHere | null;
    sheetMemory = v && typeof v === "object" ? v : {};
  } catch { sheetMemory = {}; }
  // a sheet still marked as starting showed when the app stopped (sheetChoice.ts `atStart`)
  const was = sheetMemory;
  sheetMemory = atStart(was);
  if (sheetMemory !== was) saveSheetHere(sheetMemory);
  return sheetMemory;
}
function saveSheetHere(next: SheetHere) {
  sheetMemory = next;
  const empty = !next.kept && !next.declined && !next.starting && !next.suspect && !next.proven;
  try { if (empty) storage()?.removeItem(SHEET_KEY); else storage()?.setItem(SHEET_KEY, JSON.stringify(next)); } catch { /* for this session only */ }
}

/** A sheet's hash, from the check's cache: the theme is read on every draw, and a sheet is hashed once per source. */
const hashOf = (source: string): string => checkSheetCached(source).hash;
const noteSheetHash = (k: Kept | null): string | null => (k?.sheet ? hashOf(k.sheet) : null);
const noteRefused = (k: Kept | null): boolean => !!k?.sheet && !checkSheetCached(k.sheet).ok;

/** Whose look is drawn (the note's, or the one kept here), with no preview, Daylight or "Built-in look here" weighed. */
function lookChoice(): SheetChoice {
  const n = noteNow();
  return chooseSheet({ home: homeVault()?.key ?? null, noteHash: noteSheetHash(n), noteRefused: noteRefused(n), here: sheetHere(), preview: null, builtIn: false, daylight: false });
}

/** The choice now, all weighed: which sheet the frames get, and what the line above the bar asks. */
export function sheetChoiceNow(): SheetChoice {
  const p = previewShowing();
  const n = noteNow();
  return chooseSheet({
    home: homeVault()?.key ?? null,
    noteHash: noteSheetHash(n),
    noteRefused: noteRefused(n),
    here: sheetHere(),
    preview: p ? { hash: p.sheet ? hashOf(p.sheet) : null } : null,
    builtIn: builtInHere(),
    daylight: tokensNow().daylight === "true",
  });
}

/** The source of the sheet the frames get now ("" for none). */
function runningSource(c: SheetChoice = sheetChoiceNow()): string {
  if (c.run === "note") return noteNow()?.sheet ?? "";
  if (c.run === "kept") return sheetHere().kept?.source ?? "";
  if (c.run === "preview") return previewShowing()?.sheet ?? "";
  return "";
}

/** The stylesheet the frame and each applet's screen get now: checked (sheet.ts) and in `@layer parachute.theme`, or "".
 *  Never put in the shell's own document. */
export function sheetCssNow(): string {
  const src = runningSource();
  if (!src) return "";
  const r = checkSheetCached(src);
  return r.ok ? r.css : "";
}

/** Whether a stylesheet runs in the frame now (kept here, or previewed): the frame is then asked as a frame from a vault
 *  is, so a sheet that dresses its screens can't make a tap there link out, write or save unasked (Fable §3.3). */
export const sheetRunsNow = (): boolean => sheetCssNow() !== "";

export type SheetStatus = {
  /** The note's sheet, checked; null when the note has none. */
  note: (SheetCheck & { source: string }) | null;
  /** What runs here now, and what the line asks. */
  choice: SheetChoice;
  /** The note's sheet is the one kept on this device (whether or not Daylight or a preview lets it run now). */
  kept: boolean;
  /** The note's sheet was turned off on this device. */
  off: boolean;
};
/** For Settings → Look's Stylesheet line. */
export function sheetStatusNow(): SheetStatus {
  const n = noteNow();
  const here = sheetHere();
  const hash = noteSheetHash(n);
  return {
    note: n?.sheet ? { ...checkSheetCached(n.sheet), source: n.sheet } : null,
    choice: sheetChoiceNow(),
    kept: lookChoice().run === "note",
    off: !!hash && here.declined?.vault === n?.vault && here.declined?.hash === hash,
  };
}

/** The look a sheet comes with: the note's own (Settings' row), or what the line asks about: the note's, or, where the
 *  sheet kept here stopped the app, that one. */
function lookAsked(line: boolean): { vault: string; raw: Record<string, unknown>; source: string } | null {
  const n = noteNow();
  if (!n) return null;
  const c = lookChoice();
  const k = sheetHere().kept;
  if (line && c.look === "kept" && c.ask === "stopped" && k) return { vault: k.vault, raw: k.raw, source: k.source };
  return { vault: n.vault, raw: plain(n.raw) ? n.raw : recordOf(n.theme), source: n.sheet };
}

/** "Off on this device" (Settings, the note's sheet) and "Not here" (the line, `line`): that sheet runs no more here, and
 *  is not asked about, until it changes or is kept again. Where the sheet kept here stopped the app, it goes, and the
 *  note's look is drawn. */
export function turnSheetOffHere(line = false) {
  const l = lookAsked(line);
  if (!l?.source) return;
  saveSheetHere(declinedHere(sheetHere(), l.vault, hashOf(l.source)));
  bump();
}

/** Preview the look with its stylesheet (the line's "Preview", or Settings'): the note's own, or the one kept here that
 *  stopped the app. Keep then keeps it here, and writes nothing. */
export function previewNoteSheet(line = false) {
  const l = lookAsked(line);
  if (!l) return;
  startPreview({ name: "Your look", raw: l.raw, source: "note", sheet: l.source });
}

/** Keep this look, with its sheet, on this device (a Keep). A sheet the check refuses can't run: what was kept here goes,
 *  and the note's look (the one just kept) is drawn, with no sheet. */
function keepSheetHere(vault: string, raw: Record<string, unknown>, source: string) {
  if (!source) return;
  if (!checkSheetCached(source).ok) {
    const here = sheetHere();
    if (here.kept?.vault === vault) saveSheetHere({ ...here, kept: undefined });
    return;
  }
  saveSheetHere(keptHere(sheetHere(), { vault, hash: hashOf(source), raw: structuredClone(raw), source }));
}

// "Built-in look here": this device draws the built-in theme, whatever the note or a setup says, until it is turned off.
// Kept on the device only, beside the screen's choice; on the web `?look=built-in` in the address does the same for the
// visit (for a look nobody can read, before Settings can be reached).
export const BUILT_IN_KEY = "parachute.builtInLook.v1";
let builtInKept: boolean | undefined;
let builtInAsked: boolean | undefined;
/** Whether this device draws the built-in look now. */
export function builtInHere(): boolean {
  if (builtInAsked === undefined) {
    try { builtInAsked = typeof location !== "undefined" && new URLSearchParams(location.search).get("look") === "built-in"; } catch { builtInAsked = false; }
  }
  if (builtInKept === undefined) {
    try { builtInKept = storage()?.getItem(BUILT_IN_KEY) === "true"; } catch { builtInKept = false; }
  }
  return builtInAsked || builtInKept;
}
export function setBuiltInHere(on: boolean) {
  builtInKept = on;
  if (!on) builtInAsked = false; // turning it off here ends the address's ask too
  try { if (on) storage()?.setItem(BUILT_IN_KEY, "true"); else storage()?.removeItem(BUILT_IN_KEY); } catch { /* for this session only */ }
  bump();
}

// Non-destructive Look preview (Fable §4.3): held strictly in memory on this device only (never persisted to
// localStorage, never written to the vault until Keep). Restarting the app ends the preview automatically.
export type PreviewState = {
  name: string;
  raw: Record<string, unknown>;
  theme: Theme;
  showing: "preview" | "mine";
  /** `note`: a look already in the vault (the theme note's own, or the one kept here whose sheet stopped the app), with a
   *  sheet not kept here; Keep keeps it here and writes nothing. */
  source: "bundled" | "saved" | "note";
  /** Its stylesheet's source ("" for none); `body`, the look note's body, written with it on Keep. */
  sheet: string;
  body?: string;
  noteId?: string;
  /** The main vault it was started under: a preview never outlives a change of main vault. */
  vault: string | null;
  /** Which tap began it: Mine and Preview keep it, a new tap gives a new one. */
  seq: number;
};
let previewSeq = 0;

let preview: PreviewState | null = null;

/** Current non-destructive Look preview on this device, or null. */
export function previewNow(): PreviewState | null {
  // a change of main vault ends a preview begun under another: it never comes back when the first is main again
  if (preview && preview.vault !== (homeVault()?.key ?? null)) preview = null;
  return preview;
}
/** The preview drawn now: one showing "Preview", not "Mine". */
const previewShowing = (): PreviewState | null => { const p = previewNow(); return p?.showing === "preview" ? p : null; };

/** Begin previewing a Look across the app without writing anything to the vault or localStorage. */
export function startPreview(spec: { name: string; raw: Record<string, unknown>; source: "bundled" | "saved" | "note"; noteId?: string; sheet?: string; body?: string }) {
  const raw = structuredClone(spec.raw);
  const theme = themeFrom({ theme: raw });
  const sheet = spec.sheet ?? (spec.body ? sheetSourceOf(spec.body) : "");
  preview = { name: spec.name, raw, theme, showing: "preview", source: spec.source, sheet, ...(spec.body ? { body: spec.body } : {}), ...(spec.noteId ? { noteId: spec.noteId } : {}), vault: homeVault()?.key ?? null, seq: ++previewSeq };
  if (spec.noteId) dismissOfferedLook(spec.noteId);
  bump();
}

/** Toggle the active preview between `preview` and `mine` on the same screen. */
export function setPreviewShowing(showing: "preview" | "mine") {
  if (!previewNow() || preview!.showing === showing) return;
  preview = { ...preview!, showing };
  bump();
}

/** End the current preview without writing anything to the vault. */
export function endPreview() {
  if (!preview) return;
  preview = null;
  bump();
}

/** Keep the currently previewed look: saves the exact prior `Parachute/Theme` into `Parachute/Looks/Previous`
 *  first, then writes the previewed look into `Parachute/Theme` and ends the preview. */
let keeping: Promise<void> | null = null;
/** Whether a Keep is writing now (the line that started it may have been taken by another meanwhile). */
export const keepingNow = (): boolean => keeping !== null;
export function keepPreview(clientOverride?: LookVaultClient): Promise<void> {
  // one Keep at a time: a second would save the look just kept as Previous, and lose the one before
  if (keeping) return keeping;
  keeping = keepOnce(clientOverride).finally(() => { keeping = null; bump(); });
  bump();
  return keeping;
}
async function keepOnce(clientOverride?: LookVaultClient): Promise<void> {
  const next = previewNow();
  if (!next) return;
  const home = homeVault();
  // the note's own look: it is already the theme; Keep keeps its sheet on this device, and writes nothing
  if (next.source === "note") {
    if (home && next.sheet) keepSheetHere(home.key, next.raw, next.sheet);
    if (preview?.seq === next.seq) preview = null;
    bump();
    return;
  }
  if (!clientOverride && !home) throw new Error("There's no main vault yet.");
  const client = clientOverride ?? (clientFor(home!) satisfies LookVaultClient);
  const fallbackPrior = recordOf(personalThemeNow().theme);
  // kept here first: the note read back after the write already has the sheet this device kept, so nothing asks
  const vault = home?.key ?? next.vault;
  const before = sheetHere();
  if (vault && next.sheet) keepSheetHere(vault, next.raw, next.sheet);
  const after = sheetHere();
  try {
    await keepLookOnClient(client, next.raw, fallbackPrior, next.body ?? "");
  } catch (e) {
    // not written: this device keeps what it kept before. Only what this Keep changed, and nothing changed since, goes
    // back: a mark, an Off, or the note read with this sheet while it wrote, stays
    const now = sheetHere();
    const undo = <K extends keyof SheetHere>(key: K) => (now[key] === after[key] ? before[key] : now[key]);
    const declined = undo("declined");
    let kept = undo("kept");
    // a sheet turned off while the Keep wrote isn't brought back
    if (kept && declined && kept.vault === declined.vault && kept.hash === declined.hash) kept = undefined;
    // no old first-session mark is put back (the next draw marks what runs then), and none is left on the sheet not kept
    const starting = now.starting && now.starting === after.kept?.hash && now.starting !== kept?.hash ? undefined : now.starting;
    if (after !== before) saveSheetHere({ ...now, kept, declined, suspect: undo("suspect"), starting });
    throw e;
  }
  // switching to a look without a stylesheet clears any stale kept sheet for this vault so its hash can't silently re-activate later
  if (vault && !next.sheet) {
    const now = sheetHere();
    if (now.kept?.vault === vault) {
      saveSheetHere({
        ...now,
        kept: undefined,
        starting: now.starting === now.kept.hash ? undefined : now.starting,
      });
    }
  }
  // a preview started while Keep was writing is the person's newer choice: it stays
  if (preview?.seq === next.seq) preview = null;
  if (next.noteId) dismissOfferedLook(next.noteId);
  if (!clientOverride) {
    await Promise.all([readTheme(), readLooks()]);
  } else {
    bump();
  }
}

/** The theme now: shipped default → personal `Parachute/Theme` (or active preview) → active bundle's `theme`
 *  (if present); the built-in one on a device that asks for it ("Built-in look here"). */
export function themeNow(): { theme: Theme; from: "built-in" | "vault" | "bundle" | "preview"; noteId: string | null; bundleName?: string; previewName?: string } {
  const base = personalThemeNow();
  if (builtInHere()) return { theme: DEFAULT_THEME, from: "built-in", noteId: base.noteId };
  const previewing = previewShowing();
  const personalOrPreview = previewing ? previewing.theme : base.theme;
  const bundle = openBundleNow();
  if (bundle.theme) {
    return {
      theme: resolveTheme(personalOrPreview, bundle.theme),
      from: "bundle",
      noteId: base.noteId,
      bundleName: bundle.name,
      ...(previewing ? { previewName: previewing.name } : {}),
    };
  }
  if (previewing) return { theme: previewing.theme, from: "preview", noteId: base.noteId, previewName: previewing.name };
  return base;
}

const darkQuery = () => (typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null);
const reducedMotionQuery = () => (typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null);

// This screen's own choice, kept on the device only (the theme note syncs to every device): `theme` draws the note's
// look; `daylight` draws Daylight, black on white and still. With no choice made, a screen that says it is e-paper
// (slow to redraw, or grey only) gets Daylight by itself.
export const SCREEN_KEY = "parachute.screen.v1";
const einkQuery = () => (typeof matchMedia === "function" ? matchMedia("(update: slow), (monochrome)") : null);
let screenHere: ScreenChoice | null | undefined;
export function screenChoice(): ScreenChoice | null {
  if (screenHere === undefined) {
    try {
      const v = storage()?.getItem(SCREEN_KEY);
      screenHere = v === "theme" || v === "daylight" ? v : null;
    } catch { screenHere = null; }
  }
  return screenHere;
}
/** What this screen draws now: its own choice, else Daylight on an e-paper screen, else the theme. */
export const screenNow = (): ScreenChoice => screenChoice() ?? (einkQuery()?.matches ? "daylight" : "theme");
export function setScreen(v: ScreenChoice) {
  screenHere = v;
  try { storage()?.setItem(SCREEN_KEY, v); } catch { /* for this session only */ }
  bump();
}

let hourHere: Hour = hourOf();
/** Update `hour` on navigation / return to foreground (kept for backwards-compatible `theme.hour` readers). */
export function lookAtTheHour() {
  const now = hourOf();
  if (now === hourHere) return;
  hourHere = now;
  bump();
}
if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") lookAtTheHour(); });

/** The effective theme on this screen:
 *  shipped default → personal `Parachute/Theme` → active bundle's `theme` → device-local overrides (Daylight e-paper,
 *  OS `prefers-reduced-motion`). */
export const effectiveThemeNow = (): Theme => {
  const screened = onScreen(themeNow().theme, screenNow());
  return reducedMotionQuery()?.matches ? { ...screened, motion: "still" } : screened;
};

/** The built-in tokens the safety surfaces are pinned to (styles.css, the shield: cards, sheets, Settings, the lock), in
 *  the light or dark of the ground as drawn (`scheme` follows it): a dark theme, or a dark `bg` under a light scheme,
 *  gets dark safe cards, and a light one light. */
export const safeTokensNow = (drawn: Tokens = tokensNow()): Tokens =>
  safeTokensOf(drawn.scheme === "dark", drawn.daylight === "true" || screenNow() === "daylight", hourHere);

/** The full derived OKLCH theme model now (for contrast auditing & Settings → Look live readouts). */
export const derivedNow = (): DerivedTheme => deriveFromTheme(effectiveThemeNow(), !!darkQuery()?.matches);

/** The tokens as applied now: OKLCH-derived from the effective theme and the device's light/dark scheme. */
export const tokensNow = (): Tokens => tokensOf(effectiveThemeNow(), !!darkQuery()?.matches, hourHere);

/** The Look's own faces as they are now (fonts.ts `lookFacesFor`): those of its loaded chunk that its stacks name, "" for
 *  Paper or before the chunk is loaded. The shell's document and each frame that carries faces (the frame, the Bar, an
 *  applet's screen) hold these beside the carried ones; a change is a `fonts` event to a frame. */
export const lookFontsNow = (): string => lookFacesFor(cssOf(tokensNow()));

/** Load every bundled Look's faces (Settings → Look: each tile is drawn in its Look's own), into the shell's document. */
export function loadEveryLookFonts(): void {
  // the ones that load are drawn, whichever doesn't (offline, a build gone)
  void Promise.allSettled(PALETTE_NAMES.map((id) => loadLookFonts(id))).then(() => bump());
}

/** The person's own theme (or the active previewed look) as this screen would draw it (its Daylight, its reduced
 *  motion), whatever a setup or "Built-in look here" draws around it: what Settings → Look's preview shows. */
const personalOnScreen = (): Theme => {
  const active = previewShowing()?.theme ?? personalThemeNow().theme;
  const screened = onScreen(active, screenNow());
  return reducedMotionQuery()?.matches ? { ...screened, motion: "still" } : screened;
};
export const personalTokensNow = (): Tokens => tokensOf(personalOnScreen(), !!darkQuery()?.matches, hourHere);
/** The derived model of the same (for the preview's contrast readout). */
export const personalDerivedNow = (): DerivedTheme => deriveFromTheme(personalOnScreen(), !!darkQuery()?.matches);

// ── the store ──

let rev = 0;
let read: "none" | "reading" | "read" | "unreachable" = "none";
let live = false;
const listeners = new Set<() => void>();
let appliedCss = "";
function bump() {
  rev++;
  applyToDocument();
  markRunningSheet();
  listeners.forEach((f) => f());
}

/** A kept sheet running in its first session here is marked while a frame draws it (an applet's own, Parts, the
 *  person's frame in FrameHost.tsx, and their frame's Bar in the bar's slot, on every screen while it runs) and the app is in sight, so a sheet that hangs the app is found at the next start
 *  (sheetChoice.ts). Marked and cleared as the person's frame is (frameShown and frameHidden, shell/frameSource.ts):
 *  when no frame draws it any more the mark goes, unproven, and the next frame marks it again; so quitting from a list
 *  or Settings never reads as a stop (unless a Bar draws it there), and a gap (a frame read again, a card, a load) never switches the guard off.
 *  Unlike a frame, a sheet is then proven, and not marked again, once a session with it drawn is seen through: the app
 *  went to the background with it showing, or the page was told it closed (`pagehide`; a computer's window may close
 *  telling the page nothing, and then the next start asks). */
let sheetFramesShowing = 0;
/** A frame that draws the stylesheet is on screen. Returns its leaving. */
export function sheetFrameShown(): () => void {
  sheetFramesShowing++;
  markRunningSheet();
  let gone = false;
  return () => {
    if (gone) return;
    gone = true;
    sheetFramesShowing = Math.max(0, sheetFramesShowing - 1);
    if (sheetFramesShowing === 0) { const here = sheetHere(); const next = unmarked(here); if (next !== here) saveSheetHere(next); }
  };
}
function markRunningSheet() {
  if (typeof document === "undefined" || sheetFramesShowing === 0 || document.visibilityState === "hidden") return;
  const c = sheetChoiceNow();
  if (c.run !== "note" && c.run !== "kept") return;
  const src = runningSource(c);
  if (!src || !checkSheetCached(src).ok) return;
  const here = sheetHere();
  const next = runningNow(here, hashOf(src));
  if (next !== here) saveSheetHere(next);
}
const sessionDone = () => { const here = sheetHere(); const next = sessionEnded(here); if (next !== here) saveSheetHere(next); };
if (typeof document !== "undefined") {
  // in sight again (a start in the background, then brought forward): a frame on screen marks it now
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") sessionDone(); else markRunningSheet(); });
  addEventListener("pagehide", sessionDone);
}


let followingBundles = false;
function followBundles() {
  if (followingBundles) return;
  followingBundles = true;
  subscribeSettings(() => bump());
}

/** Put the tokens on the shell's own document (inline on <html>, over styles.css). Only when they changed. */
export function applyToDocument() {
  followBundles();
  if (typeof document === "undefined") return;
  const now = themeNow();
  const t = tokensNow();
  const safe = safeTokensNow(t);
  const pal = paletteOf(effectiveThemeNow());
  // the Looks' own faces in the shell: every chunk loaded (the drawn Look's, and each one Settings → Look shows), keyed
  // by which are loaded rather than by their ~MB of text
  const looksLoaded = loadedLookFonts().join(",");
  const css = JSON.stringify([now.from, t, safe, looksLoaded]);
  if (css === appliedCss) return;
  appliedCss = css;
  const s = document.documentElement.style;
  for (const k of TOKEN_KEYS) s.setProperty(`--${k}`, t[k]);
  // every token a safe surface pins (theme.ts SAFE_TOKEN_KEYS), as the built-in theme's (styles.css, the shield)
  for (const k of SAFE_TOKEN_KEYS) s.setProperty(`--safe-${k}`, safe[k]);
  for (const k of Object.keys(TYPE_SCALE) as TypeStep[]) s.setProperty(`--fs-${k}`, typeStepCss(k));
  for (const [k, v] of Object.entries(SPACE)) s.setProperty(`--${k}`, `${v}px`);
  s.setProperty("--row", "calc(var(--size) * 3.5)");
  s.setProperty("color-scheme", t.scheme);
  // motion curves & 4 canonical timing tokens (+ compat aliases), once
  if (!document.getElementById("pa-motion")) {
    const m = document.createElement("style");
    m.id = "pa-motion";
    m.textContent = MOTION_CSS;
    document.head.appendChild(m);
  }
  // the faces the app carries (fonts.ts), once
  if (!document.getElementById("pa-fonts")) {
    const f = document.createElement("style");
    f.id = "pa-fonts";
    f.textContent = FONTS_CSS;
    document.head.appendChild(f);
  }
  // the Looks' own faces (their lazy chunks, once loaded; none for Paper, so no extra <style>)
  const lookCss = looksLoaded ? lookFacesFor() : "";
  const existingLookFonts = document.getElementById("pa-look-fonts");
  if (lookCss) {
    const lf = existingLookFonts ?? Object.assign(document.createElement("style"), { id: "pa-look-fonts" });
    if (lf.textContent !== lookCss) lf.textContent = lookCss;
    if (!existingLookFonts) document.head.appendChild(lf);
  } else if (existingLookFonts) {
    existingLookFonts.remove();
  }
  void loadLookFonts(pal).then(() => { if (loadedLookFonts().join(",") !== looksLoaded) bump(); }, () => {});
  document.documentElement.dataset.motion = t.motion;
  document.documentElement.dataset.hour = t.hour;
  document.documentElement.dataset.look = t.look;
  document.documentElement.dataset.corners = t.corners;
  document.documentElement.dataset.daylight = t.daylight;
  document.documentElement.dataset.themeSource = now.from;
}
darkQuery()?.addEventListener?.("change", () => bump());
einkQuery()?.addEventListener?.("change", () => bump());
reducedMotionQuery()?.addEventListener?.("change", () => bump());

export function subscribeTheme(f: () => void): () => void {
  followBundles();
  listeners.add(f);
  return () => { listeners.delete(f); };
}
export function useTheme() {
  useSyncExternalStore(subscribeTheme, () => `${rev}:${homeVault()?.key ?? ""}:${openBundleNow().id}`);
  return { ...themeNow(), personal: personalThemeNow(), preview: previewNow(), tokens: tokensNow(), derived: derivedNow(), read, live };
}

/** Take what the vault holds now as the theme (or none). Never mistakes `Parachute/Looks/` for `Parachute/Theme`. A row
 *  whose body was not sent keeps the sheet last read of the same note. */
function take(vault: string, rows: Note[]) {
  const n = pickThemeNote(rows);
  const was = kept();
  const sheet = !n ? "" : typeof n.content === "string" ? sheetSourceOf(n.content) : was?.vault === vault && was.noteId === n.id ? was.sheet : "";
  const raw = rawThemeFromNote(n);
  keep(vault, raw, n?.id ?? null, sheet);
  // the note's sheet is the one kept here: its dials change live, and the look kept here follows them
  const here = sheetHere();
  if (sheet && here.kept?.vault === vault && here.kept.hash === hashOf(sheet) && plain(raw) && JSON.stringify(raw) !== JSON.stringify(here.kept.raw)) {
    saveSheetHere({ ...here, kept: { ...here.kept, raw: structuredClone(raw) } });
  }
  read = "read";
  bump();
}

let generation = 0;
// read from the copy kept of it (vault/readCache.ts), and again when the server's answer differs
onFresh((vault, key) => { if (vault === homeVault()?.key && /[?&]tag=parachute-theme(?:&|$)/.test(key)) void readTheme(); });

/** Read the record again. A read a newer one (or a change of home) overtook is dropped. */
export async function readTheme(): Promise<void> {
  const home = homeVault();
  const mine = ++generation;
  if (!home) { read = "read"; bump(); return; }
  try {
    const rows = await keptClientFor(home).queryNotes({ tag: THEME_TAG, includeMetadata: true, includeContent: true, limit: 20 });
    if (mine !== generation || homeVault()?.key !== home.key) return;
    take(home.key, rows);
  } catch {
    if (mine !== generation) return;
    read = "unreachable";
    bump();
  }
}

/** Follow the home vault's record live. Returns the way to stop (call it when the home vault changes). */
export function watchTheme(): () => void {
  const home = homeVault();
  if (!home) return () => {};
  const rows = new Map<string, Note>();
  const now = () => { if (homeVault()?.key === home.key) { generation++; take(home.key, [...rows.values()]); } };
  let stop: () => void = () => {};
  try {
    stop = clientFor(home).subscribe({ tag: THEME_TAG, includeMetadata: true, includeContent: true, limit: 20 }, {
      onSnapshot: (notes) => { rows.clear(); for (const n of notes) rows.set(n.id, n); now(); },
      onUpsert: (n) => { rows.set(n.id, n); now(); },
      onRemove: (id) => { if (rows.delete(id)) now(); },
      onStatus: (s) => { const was = live; live = s === "open"; if (was !== live) bump(); },
      onError: () => { /* the subscription retries; until then the record is read at the usual times */ },
    });
  } catch { /* no live query here: the record is read at the usual times */ }
  return () => { stop(); if (live) { live = false; bump(); } };
}

/** Change the theme (a tap's): read the record as it is now, upgrade any v1 fields, change only what was asked, and
 *  write it back. The first change writes the built-in theme in full, with the change, as the person's own (copy-on-write). */
type ThemeClient = Pick<LookVaultClient, "queryNotes" | "updateNote" | "createNote">;
async function changeTheme(change: (raw: Record<string, unknown>) => Record<string, unknown>, clientOverride?: ThemeClient): Promise<void> {
  const home = homeVault();
  if (!home) throw new Error("There's no main vault yet.");
  const c = clientOverride ?? clientFor(home);
  // this device draws the look kept here, not the note's (the note's sheet isn't kept here): the tap changes it too
  const keptDrawn = lookChoice().look === "kept";
  const rows = await c.queryNotes({ tag: THEME_TAG, includeMetadata: true, limit: 20 });
  const eligible = rows.filter((r) => !isSavedLookPath(r.path) && !(Array.isArray(r.tags) && r.tags.includes(LOOK_TAG)));
  const n = pickThemeNote(rows);
  if (!n && eligible.length > 1) throw new Error(`Your main vault has ${eligible.length} theme notes; keep one, at ${THEME_PATH}.`);
  if (n) {
    const was = rawThemeFromNote(n);
    const theme = change(plain(was) ? withTodays({ ...was }) : recordOf(DEFAULT_THEME));
    const updatedAt = (n as { updatedAt?: string }).updatedAt;
    await c.updateNote(n.id, { metadata: { ...(n.metadata ?? {}), theme }, ...(updatedAt ? { if_updated_at: updatedAt } : {}) });
  } else {
    const theme = change(recordOf(DEFAULT_THEME));
    await c.createNote({ path: THEME_PATH, content: THEME_BODY, tags: [THEME_TAG], metadata: { theme } });
  }
  const k = sheetHere().kept;
  if (keptDrawn && k) saveSheetHere({ ...sheetHere(), kept: { ...k, raw: change(withTodays({ ...k.raw })) } });
  if (clientOverride) bump();
  else await readTheme();
}
export const _changeThemeForTest = changeTheme;

/** Copy the built-in theme into the home vault, to change it there (by hand, or by the person's agent). */
export const makeThemeMine = () => changeTheme((r) => r);
export const setLook = (look: LookName) => changeTheme((r) => withLook(r, look));
export const setScheme = (scheme: Scheme) => changeTheme((r) => ({ ...r, scheme }));
export const setAccent = (accent: string) => changeTheme((r) => withAccent(r, accent));
export const setCorners = (corners: Corners) => changeTheme((r) => ({ ...r, corners }));
export const setDensity = (density: Density) => changeTheme((r) => ({ ...r, density }));
export const setMotion = (motion: Motion) => changeTheme((r) => ({ ...r, motion }));
export const setDaylight = (daylight: boolean) => changeTheme((r) => ({ ...r, daylight }));
/** One material, or none (`undefined`: the built-in value): Settings → Look's Depth and Texture. */
export const setMaterial = <K extends keyof Materials>(key: K, value: Materials[K] | undefined) => changeTheme((r) => withMaterial(r, key, value));

/** Signing out of a vault: the copy kept from it goes, and any active preview ends. */
export function forgetVaultTheme(vault: string) {
  if (preview?.vault === vault) { preview = null; bump(); }
  if (kept()?.vault === vault) { memory = null; storage()?.removeItem(THEME_KEY); bump(); }
  const here = sheetHere();
  if (here.kept?.vault === vault || here.declined?.vault === vault) {
    saveSheetHere({ ...here, kept: here.kept?.vault === vault ? undefined : here.kept, declined: here.declined?.vault === vault ? undefined : here.declined });
    bump();
  }
}

registerVaultForgetter("theme", (scope) => {
  forgetVaultTheme(scope.vaultKey);
});

/** Test-only: the theme note as a read or the live query brings it (`take`), without a vault. */
export const _takeThemeRowsForTest = (vault: string, rows: Note[]) => take(vault, rows);

/** Test-only helper to clear cached memory state when simulating fresh app loads from localStorage. */
export function _resetThemeStoreForTest() {
  memory = undefined;
  preview = null;
  screenHere = undefined;
  builtInKept = undefined;
  builtInAsked = undefined;
  sheetMemory = undefined;
  sheetFramesShowing = 0;
  appliedCss = "";
}
