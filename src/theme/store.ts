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
  SAFE_TOKEN_KEYS,
  SPACE,
  TOKEN_KEYS,
  TYPE_SCALE,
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
import { FONTS_CSS, loadLookFonts, lookFontsCss } from "./fonts";
import { paletteOf } from "./looks";
import {
  LOOK_TAG,
  THEME_PATH,
  THEME_TAG,
  isSavedLookPath,
  keepLookOnClient,
  pickThemeNote,
  rawThemeFromNote,
  type LookVaultClient,
} from "./lookRecords";
import { dismissOfferedLook, readLooks } from "./lookStore";

export { THEME_PATH, THEME_TAG, pickThemeNote };
export const THEME_KEY = "parachute.theme.v1";

type Kept = { vault: string; theme: Theme; noteId: string | null };
const storage = () => (typeof localStorage === "undefined" ? null : localStorage);

// The copy in memory is the one used; storage is where it outlasts the app. Read once, migrated through `fromV1()`
// once per change, never per call.
let memory: Kept | null | undefined;
function kept(): Kept | null {
  if (memory !== undefined) return memory;
  try {
    memory = migrateStoredTheme(storage()?.getItem(THEME_KEY) ?? null);
  } catch { memory = null; }
  return memory;
}
function keep(vault: string, raw: unknown, noteId: string | null) {
  memory = { vault, theme: themeFrom({ theme: raw }), noteId };
  try { storage()?.setItem(THEME_KEY, JSON.stringify({ vault, theme: raw, noteId })); } catch { /* kept in memory, for this session */ }
}

/** Personal theme fallback: the home vault's `Parachute/Theme` record as last read, else the built-in default. */
export function personalThemeNow(): { theme: Theme; from: "built-in" | "vault"; noteId: string | null } {
  const k = kept();
  const home = homeVault();
  if (!k || !home || k.vault !== home.key || !k.noteId) return { theme: DEFAULT_THEME, from: "built-in", noteId: null };
  return { theme: k.theme, from: "vault", noteId: k.noteId };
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
  source: "bundled" | "saved";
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
export function startPreview(spec: { name: string; raw: Record<string, unknown>; source: "bundled" | "saved"; noteId?: string }) {
  const raw = structuredClone(spec.raw);
  const theme = themeFrom({ theme: raw });
  preview = { name: spec.name, raw, theme, showing: "preview", source: spec.source, ...(spec.noteId ? { noteId: spec.noteId } : {}), vault: homeVault()?.key ?? null, seq: ++previewSeq };
  if (spec.noteId) dismissOfferedLook(spec.noteId);
  const pal = paletteOf(theme);
  void loadLookFonts(pal).then(() => { if (lookFontsCss(pal)) bump(); }, () => {});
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
  if (!clientOverride && !home) throw new Error("There's no main vault yet.");
  const client = clientOverride ?? (clientFor(home!) satisfies LookVaultClient);
  const fallbackPrior = recordOf(personalThemeNow().theme);
  await keepLookOnClient(client, next.raw, fallbackPrior);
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
  listeners.forEach((f) => f());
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
  const lookCss = lookFontsCss(pal);
  const css = JSON.stringify([now.from, t, safe, lookCss]);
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
  // per-Look font chunk (lazy-loaded on demand; empty while on system slots so no extra <style> is added)
  const existingLookFonts = document.getElementById("pa-look-fonts");
  if (lookCss) {
    const lf = existingLookFonts ?? Object.assign(document.createElement("style"), { id: "pa-look-fonts" });
    if (lf.textContent !== lookCss) lf.textContent = lookCss;
    if (!existingLookFonts) document.head.appendChild(lf);
  } else if (existingLookFonts) {
    existingLookFonts.remove();
  }
  void loadLookFonts(pal).then((chunk) => { if (chunk.css && lookFontsCss(pal) !== lookCss) bump(); }, () => {});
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

/** Take what the vault holds now as the theme (or none). Never mistakes `Parachute/Looks/` for `Parachute/Theme`. */
function take(vault: string, rows: Note[]) {
  const n = pickThemeNote(rows);
  keep(vault, rawThemeFromNote(n), n?.id ?? null);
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
    const rows = await keptClientFor(home).queryNotes({ tag: THEME_TAG, includeMetadata: true, limit: 20 });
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
    stop = clientFor(home).subscribe({ tag: THEME_TAG, includeMetadata: true, limit: 20 }, {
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
async function changeTheme(change: (raw: Record<string, unknown>) => Record<string, unknown>): Promise<void> {
  const home = homeVault();
  if (!home) throw new Error("There's no main vault yet.");
  const c = clientFor(home);
  const rows = await c.queryNotes({ tag: THEME_TAG, includeMetadata: true, limit: 20 });
  const eligible = rows.filter((r) => !isSavedLookPath(r.path) && !(Array.isArray(r.tags) && r.tags.includes(LOOK_TAG)));
  const n = pickThemeNote(rows);
  if (!n && eligible.length > 1) throw new Error(`Your main vault has ${eligible.length} theme notes; keep one, at ${THEME_PATH}.`);
  if (n) {
    const was = rawThemeFromNote(n);
    const theme = change(plain(was) ? withTodays({ ...was }) : recordOf(DEFAULT_THEME));
    const updatedAt = (n as { updatedAt?: string }).updatedAt;
    await c.updateNote(n.id, { metadata: { ...(n.metadata ?? {}), theme }, ...(updatedAt ? { if_updated_at: updatedAt } : {}) } as Parameters<typeof c.updateNote>[1]);
  } else {
    const theme = change(recordOf(DEFAULT_THEME));
    await c.createNote({ path: THEME_PATH, content: "The look of the Parachute app: its look, accent, corners, density and appearance. See docs/THEME.md.", tags: [THEME_TAG], metadata: { theme } } as Parameters<typeof c.createNote>[0]);
  }
  await readTheme();
}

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
}

registerVaultForgetter("theme", (scope) => {
  forgetVaultTheme(scope.vaultKey);
});

/** Test-only helper to clear cached memory state when simulating fresh app loads from localStorage. */
export function _resetThemeStoreForTest() {
  memory = undefined;
  preview = null;
  screenHere = undefined;
  builtInKept = undefined;
  builtInAsked = undefined;
  appliedCss = "";
}
