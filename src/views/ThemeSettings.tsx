// Settings → Look: "Built-in look here" (this device draws the built-in look), then six semantic dials (Look,
// Appearance, Accent, Corners, Density, Daylight) plus Motion, and two materials, Depth and Texture, paired with a live
// preview built from real kit parts and live WCAG AA contrast verification.
// Changes sync to `Parachute/Theme` in the main vault (copy-on-write on first change), so the dials need one; Daylight
// and Built-in look here are this screen's own choices and work without a vault.
// Settings is a safety surface (styles.css, the shield): under any theme but the built-in one it is drawn in the
// built-in tokens. The preview sets the person's own tokens on itself, the one place in Settings that draws them.
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Button, Search } from "../kit/screen";
import { Card, Choice, List, Said } from "../kit/parts";
import { Tag } from "../kit/parts-figures";
import {
  builtInHere,
  loadEveryLookFonts,
  makeThemeMine,
  personalDerivedNow,
  personalTokensNow,
  readTheme,
  screenNow,
  setAccent,
  setBuiltInHere,
  setMaterial,
  setCorners,
  setDaylight,
  setDensity,
  setLook,
  setMotion,
  setScheme,
  setScreen,
  startPreview,
  personalThemeNow,
  previewNoteSheet,
  sheetStatusNow,
  turnSheetOffHere,
  useTheme,
} from "../theme/store";
import { readLooks, useSavedLooks } from "../theme/lookStore";
import { BUNDLED_LOOKS, bundledLookRecord, paletteOf } from "../theme/looks";
import {
  ACCENT_PRESETS,
  ACCENT_PRESET_KEYS,
  TOKEN_KEYS,
  TYPE_SCALE,
  auditContrast,
  tokensOf,
  typeStepCss,
  type AccentPresetKey,
  type Corners,
  type Density,
  type LookName,
  type Motion,
  type Scheme,
  type Theme,
  type Tokens,
  type TypeStep,
} from "../theme/theme";
import type { Materials, Texture } from "../theme/materials";
import { homeVault } from "../shell/frameSource";
import { openBundleNow } from "../shell/homeSettings";

const LOOK_NAME: Record<LookName, string> = { paper: "Paper", ink: "Ink" };
export const LOOK_SAYS: Record<LookName, string> = {
  paper: "Warm paper surfaces with earthy ink contrast.",
  ink: "Crisp stone surfaces with neutral ink.",
};
const SCHEME_NAME: Record<Scheme, string> = { system: "As the device", light: "Light", dark: "Dark" };
export const SCHEME_SAYS: Record<Scheme, string> = {
  system: "Light or dark, as this device is set.",
  light: "Always light.",
  dark: "Always dark.",
};
const CORNERS_NAME: Record<Corners, string> = { sharp: "Sharp", soft: "Soft", round: "Round" };
export const CORNERS_SAYS: Record<Corners, string> = {
  sharp: "Crisp 4px corners across buttons and fields.",
  soft: "Balanced 10px corners across buttons and inputs.",
  round: "Pill buttons with softer 18px cards.",
};
const DENSITY_NAME: Record<Density, string> = { compact: "Compact", regular: "Regular", roomy: "Roomy" };
export const DENSITY_SAYS: Record<Density, string> = {
  compact: "Smaller text and tighter rows: more on a screen.",
  regular: "The usual size and spacing.",
  roomy: "Larger text and more room around it.",
};
const MOTION_NAME: Record<Motion, string> = { flowing: "Flowing", still: "Still" };
export const MOTION_SAYS: Record<Motion, string> = {
  flowing: "Sheets rise and screens ease in, briefly.",
  still: "Nothing moves: sheets and screens change at once.",
};

/** Depth: the shadows of cards, sheets and the segmented control, as `materials.shadow`. Soft is the built-in one
 *  (no material: light and dark each have theirs). */
export type Depth = "flat" | "soft" | "lifted";
const SHADOW_PARTS = ["card", "sheet", "seg"] as const;
const SHADOW_PART_NAME: Record<(typeof SHADOW_PARTS)[number], string> = { card: "card", sheet: "sheet", seg: "choice" };
/** What a setup's theme holds of a dial while it is open, for the dial's note: the whole of it, or some of Depth's
 *  shadows, named (a setup's materials lay over the person's value by value). */
type SetupHolds = { sets: string; shows: string };
const HOLDS_WHOLE: SetupHolds = { sets: "its own", shows: "it shows" };
function setupHoldsDepth(shadow: Materials["shadow"]): SetupHolds | undefined {
  const held = SHADOW_PARTS.filter((k) => shadow?.[k] !== undefined);
  if (!held.length) return undefined;
  if (held.length === SHADOW_PARTS.length) return HOLDS_WHOLE;
  const named = `${held.map((k) => SHADOW_PART_NAME[k]).join(" and ")} shadow${held.length > 1 ? "s" : ""}`;
  return { sets: `its own ${named}`, shows: `your ${named} ${held.length > 1 ? "show" : "shows"}` };
}

export const DEPTHS: Record<Exclude<Depth, "soft">, NonNullable<Materials["shadow"]>> = {
  flat: { card: "none", sheet: "none", seg: "none" },
  lifted: {
    card: "0 1px 2px rgb(0 0 0 / 0.10), 0 12px 32px -12px rgb(0 0 0 / 0.34)",
    sheet: "0 -1px 0 rgb(0 0 0 / 0.10), 0 -20px 48px -20px rgb(0 0 0 / 0.45)",
    seg: "0 1px 3px rgb(0 0 0 / 0.22), 0 0 0 1px rgb(0 0 0 / 0.06)",
  },
};
export const DEPTH_SAYS: Record<Depth, string> = {
  flat: "No shadows: cards and sheets sit on the page.",
  soft: "A faint lift on cards and sheets.",
  lifted: "Cards and sheets float, with deeper shadows.",
};
const DEPTH_NAME: Record<Depth, string> = { flat: "Flat", soft: "Soft", lifted: "Lifted" };

/** Type dial (Fable §4.2): scale ratio, display tracking and label style as `materials.type`. Balanced is the built-in
 *  scale with plain labels. Preserves `titleWeight` when changing presets. */
export type TypePreset = "balanced" | "crisp" | "editorial";
export const TYPE_PRESETS: Record<Exclude<TypePreset, "balanced">, Pick<NonNullable<Materials["type"]>, "scale" | "titleTrack" | "label">> = {
  crisp: { scale: 1.18, titleTrack: "-0.02em", label: "caps" },
  editorial: { scale: 1.333, titleTrack: "-0.03em", label: "small-caps" },
};
export const TYPE_SAYS: Record<TypePreset, string> = {
  balanced: "The built-in type scale with plain labels.",
  crisp: "Tighter heading scale with uppercase tracked labels.",
  editorial: "Large display headings with small-caps labels.",
};
const TYPE_NAME: Record<TypePreset, string> = { balanced: "Balanced", crisp: "Crisp", editorial: "Editorial" };

/** Classify a record's `materials.type` into a Type dial preset; null for custom scale/tracking/label combinations. */
export function typePresetOf(type: Materials["type"] | undefined): TypePreset | null {
  if (!type) return "balanced";
  const { scale, titleTrack, label } = type;
  if (scale === undefined && titleTrack === undefined && (label === undefined || label === "plain")) return "balanced";
  for (const k of ["crisp", "editorial"] as const) {
    const p = TYPE_PRESETS[k];
    if (scale === p.scale && titleTrack === p.titleTrack && label === p.label) return k;
  }
  return null;
}

function setupHoldsType(type: Materials["type"] | undefined): SetupHolds | undefined {
  if (!type) return undefined;
  if (type.scale !== undefined || type.titleTrack !== undefined || type.label !== undefined) return HOLDS_WHOLE;
  return undefined;
}

/** Merge a Type dial choice into existing `materials.type`, preserving `titleWeight`. */
function nextTypeMaterial(current: Materials["type"] | undefined, preset: TypePreset): Materials["type"] | undefined {
  const next: NonNullable<Materials["type"]> = {};
  if (current?.titleWeight !== undefined) next.titleWeight = current.titleWeight;
  if (preset !== "balanced") Object.assign(next, TYPE_PRESETS[preset]);
  return Object.keys(next).length ? next : undefined;
}
/** What the record's shadows are, as a Depth; null for shadows written by hand (or by an agent). */
export function depthOf(shadow: Materials["shadow"] | undefined): Depth | null {
  if (!shadow || !Object.keys(shadow).length) return "soft";
  for (const d of ["flat", "lifted"] as const) {
    const p = DEPTHS[d];
    if (shadow.card === p.card && shadow.sheet === p.sheet && shadow.seg === p.seg) return d;
  }
  return null;
}
/** Texture in Settings: four of the five (a choice holds at most four); `grid` comes by the record. */
type TextureChoice = Exclude<Texture, "grid">;
export const TEXTURE_SAYS: Record<Texture, string> = {
  none: "A plain ground.",
  grain: "A fine grain over the ground, like paper.",
  linen: "A woven line over the ground.",
  dots: "A quiet dot grid over the ground.",
  grid: "A fine square grid over the ground.",
};
const TEXTURE_NAME: Record<Texture, string> = { none: "None", grain: "Grain", linen: "Linen", dots: "Dots", grid: "Grid" };

const DAYLIGHT_HOLDS = "This screen is on Daylight, so it doesn't show here.";

/** The person's own tokens as CSS on the preview, over the built-in ones Settings is drawn in. A type step and a time
 *  are worked out where they are declared, so they are declared here again; still stays still (rootStill: the screen
 *  around is still, so the built-in times it inherits are 0 already). */
function ownStyle(t: Tokens, rootStill: boolean): CSSProperties {
  const out: Record<string, string> = {};
  for (const k of TOKEN_KEYS) out[`--${k}`] = t[k];
  for (const k of Object.keys(TYPE_SCALE) as TypeStep[]) out[`--fs-${k}`] = typeStepCss(k);
  // (the older names are worked out where they are declared too, so each is declared again from these)
  const aliases = { "--t-press": "var(--t-quick)", "--t-swap": "var(--t-quick)", "--t-page": "var(--t-state)", "--t-turn": "var(--t-state)" };
  if (t.motion === "still") Object.assign(out, { "--t-instant": "0ms", "--t-quick": "0ms", "--t-state": "0ms", "--t-sheet": "0ms", "--t-step": "0ms", "--shift": "0px" }, aliases);
  else if (!rootStill) Object.assign(out, { "--t-quick": "var(--m-quick)", "--t-state": "var(--m-state)", "--t-sheet": "var(--m-sheet)", "--ease-out": "var(--m-ease)" }, aliases);
  out.colorScheme = t.scheme;
  return out as CSSProperties;
}

function heldStill(daylightActive: boolean): string | null {
  if (daylightActive) return "This screen is on Daylight, which is always still.";
  if (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) {
    return "This device is set to reduce motion, so it stays still here.";
  }
  if (typeof matchMedia === "function" && matchMedia("(update: slow)").matches) {
    return "This screen is slow to redraw, so it stays still here.";
  }
  return null;
}

export default function ThemeSettings() {
  const t = useTheme();
  // the controls change the person's own theme (Parachute/Theme); an active bundle's theme only layers over it
  const mine = t.personal;
  const home = homeVault();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<{ line: string; of: string } | null>(null);
  const [previewSearch, setPreviewSearch] = useState("");
  const [previewTab, setPreviewTab] = useState<"all" | "active" | "saved">("all");
  // the custom colour while the picker is open: shown at once, written to the vault once, when the person settles on it
  const [picking, setPicking] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const commitPick = useRef<(hex: string) => void>(() => {});
  useEffect(() => {
    const el = picker.current;
    if (!el) return;
    // the native `change` (the picker closed on a colour), not React's onChange, which fires on every drag step
    const done = () => commitPick.current(el.value);
    el.addEventListener("change", done);
    return () => el.removeEventListener("change", done);
  }, [home?.key]);

  useEffect(() => { void readTheme(); void readLooks(); }, [home?.key]);
  // each tile is drawn in its Look's own faces
  useEffect(() => loadEveryLookFonts(), []);

  const savedLooks = useSavedLooks();
  const preview = t.preview;
  const builtIn = builtInHere();
  // the person's own look (or active preview), as the preview pane draws it, and its contrast
  const own = personalTokensNow();
  const daylight = own.daylight === "true";
  // the notes say where a choice shows: on this screen unless it is drawn on Daylight. Under Built-in look here it
  // shows in the preview, which draws the person's look (on Daylight when that look is): the line at the top says so
  // once, for every dial
  const drawnDaylight = t.tokens.daylight === "true";
  const previewDaylight = builtIn && daylight && !drawnDaylight;
  const still = previewDaylight ? "Your look is on Daylight, which is always still." : heldStill(drawnDaylight);
  const daylightStill = drawnDaylight || previewDaylight;
  // a setup's theme that gives a material wins over the person's, value by value, so while it's open a dial changes
  // only what the setup leaves: the note names what it holds
  const setupTheme = t.from === "bundle" ? openBundleNow().theme : undefined;
  // (a setup holds the accent through its palette for the scheme drawn too)
  const setupPalette = t.tokens.scheme === "dark" ? setupTheme?.dark : setupTheme?.colors;
  const setupHolds = (k: "look" | "scheme" | "accent" | "corners" | "density" | "motion") =>
    (setupTheme?.[k] !== undefined || (k === "accent" && setupPalette?.accent !== undefined) ? HOLDS_WHOLE : undefined);
  const setupDepth = setupHoldsDepth(setupTheme?.materials?.shadow);
  const setupTexture = setupTheme?.materials?.texture !== undefined ? HOLDS_WHOLE : undefined;
  const setupType = setupHoldsType(setupTheme?.materials?.type);
  const ownDerived = personalDerivedNow();
  const typePreset = typePresetOf(mine.theme.materials?.type);
  const depth = depthOf(mine.theme.materials?.shadow);
  const texture: Texture = mine.theme.materials?.texture ?? "none";
  const previewing = preview?.showing === "preview" ? preview : null;
  const activePalette = paletteOf(previewing?.theme ?? mine.theme);
  // while a look is previewed the pane shows it, not the person's own: the dials wait for Keep, Mine or Done
  const dialsLocked = busy || !!previewing;
  const of = (n: { theme: Theme; from: string }) =>
    `${n.theme.look} ${n.theme.palette ?? ""} ${n.theme.scheme} ${n.theme.accent} ${n.theme.corners} ${n.theme.density} ${n.theme.motion} ${n.theme.daylight} ${JSON.stringify(n.theme.materials ?? {})} ${n.from} ${screenNow()} ${builtInHere()}`;
  const choices = of(mine);

  const say = (line: string) => setSaid({ line, of: of(personalThemeNow()) });

  const act = (f: () => Promise<void>, changed: string, holds: (now: Theme) => boolean = () => true) => async () => {
    setBusy(true);
    setError(null);
    setSaid(null);
    try {
      await f();
      if (holds(personalThemeNow().theme)) say(changed);
      else setError("Saved, but this device couldn't read it back yet. It shows when it has.");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  // (Daylight keeps the corners and the density: they show on it)
  // (said: the line said after a change, which a screen reader announces, says where it shows under Built-in look here
  // too; the notes leave that to the line at the top)
  const showsHere = (line: string, setup?: SetupHolds, daylightKeeps = false, said = false) => (drawnDaylight && !daylightKeeps ? `${line} ${DAYLIGHT_HOLDS}`
    : previewDaylight && !daylightKeeps ? `${line} Your look is on Daylight, so it shows in neither the screen nor the preview.`
    : builtIn ? (said ? `${line} It shows in the preview.` : line)
    : setup ? `${line} Your setup${t.bundleName ? ` ${t.bundleName}` : ""} sets ${setup.sets}, so ${setup.shows} in the preview and outside the setup.`
    : line);
  const here = (line: string, k?: Parameters<typeof setupHolds>[0], said = false) => showsHere(line, k && setupHolds(k), k === "corners" || k === "density", said);
  commitPick.current = (hex) => { void act(() => setAccent(hex), here(`Accent is ${hex.toUpperCase()} now.`, "accent", true), (n) => n.accent === hex.toLowerCase() || ACCENT_PRESETS[n.accent as AccentPresetKey]?.hex === hex.toLowerCase())().finally(() => setPicking(null)); };

  const contrastChecks = auditContrast(ownDerived);
  const failingChecks = contrastChecks.filter((c) => !c.pass).length;
  const minTextRatio = Math.min(...contrastChecks.filter((c) => c.kind === "text").map((c) => c.ratio));
  const minControlRatio = Math.min(...contrastChecks.filter((c) => c.kind === "control").map((c) => c.ratio));

  const toggleDaylight = async () => {
    setError(null);
    setSaid(null);
    if (daylight) {
      setScreen("theme");
      // A theme note that asks for Daylight (an older `daylight` look, migrated) holds every device on it: turning it off
      // here clears it there too, or the switch would do nothing.
      if (mine.theme.daylight) {
        setBusy(true);
        try {
          await setDaylight(false);
          say("Daylight is off, here and on your other devices.");
        } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
        return;
      }
      say("This screen follows the theme now.");
    } else {
      setScreen("daylight");
      say("This screen is on Daylight now: black on white, heavier rules, and nothing moves.");
    }
  };

  const toggleBuiltIn = () => {
    setError(null);
    setBuiltInHere(!builtIn);
    say(builtIn ? "This device draws your look again." : "This device draws the built-in look now. Your look is kept, and shows in the preview.");
  };

  const accentLabel = ownDerived.input.accentPreset
    ? ACCENT_PRESETS[ownDerived.input.accentPreset].label
    : ownDerived.input.accentHex.toUpperCase();
  const rootStill = t.tokens.motion === "still" || (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce), (update: slow)").matches);

  return (
    <section className="card" aria-labelledby="s-look">
      {/* the way back from a look nobody can read: first, and drawn in the built-in look whatever the theme */}
      <div className="look-daylight look-builtin" data-safe="">
        <div>
          <span className="look-daylight-title" id="s-builtin-label">Built-in look here</span>
          <p className="look-daylight-says">This device draws the built-in look, whatever your theme says. Your theme is kept.</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-labelledby="s-builtin-label"
          aria-checked={builtIn}
          className={`look-switch${builtIn ? " look-switch-on" : ""}`}
          onClick={toggleBuiltIn}
        >
          <span className="look-switch-knob" />
        </button>
      </div>

      <div className="look-head">
        <div>
          <h3 id="s-look" className="sr-only">Look</h3>
          <p role="status" className="look-status">
            {builtIn
              ? <>This device draws the built-in look. {mine.from === "vault" ? <>Your own theme stays in <strong>{home?.vault}</strong>; the preview shows it{daylight ? ", on Daylight" : ""}.</> : home ? <>The preview shows your own look{daylight ? ", on Daylight" : ""}.</> : null}</>
              : preview && preview.showing === "preview"
              ? <>Previewing <strong>{preview.name}</strong> on this device only. {home ? "Nothing is saved until you tap Keep on the line below; the dials wait till then." : "With no main vault there is nowhere to keep it."}</>
              : t.from === "bundle"
              ? <>Styled by your active setup <strong>{t.bundleName}</strong>. Your own theme in <strong>{home?.vault ?? "your main vault"}</strong> applies to setups without a theme.</>
              : t.from === "vault"
                ? <>Your own theme, kept in <strong>{home?.vault}</strong>. Change it here or in your vault.</>
                : "The built-in theme."}
          </p>
        </div>
      </div>

      {/* Five bundled Looks: tapping any tile previews immediately without writing to the vault (Fable §4.2) */}
      <div className="look-section" role="group" aria-label="Bundled looks">
        <div className="look-section-head">
          <span className="pa-choice-label">Looks</span>
          <span className="look-section-sub">Tap to preview — nothing saves until Keep.</span>
        </div>
        <div className="look-tiles">
          {BUNDLED_LOOKS.map((l) => {
            const tileTokens = tokensOf({ ...l.theme, scheme: own.scheme }, own.scheme === "dark");
            const selected = preview
              ? preview.source === "bundled" && preview.name === l.name && preview.showing === "preview"
              : activePalette === l.id;
            return (
              <button
                key={l.id}
                type="button"
                className="look-tile"
                aria-pressed={selected}
                disabled={busy}
                onClick={() => {
                  setError(null);
                  startPreview({ name: l.name, raw: bundledLookRecord(l.id, mine.theme.scheme), source: "bundled" });
                  say(`Previewing ${l.name}. Tap Keep to save it.`);
                }}
              >
                <span className="look-tile-sample" style={ownStyle(tileTokens, rootStill)} aria-hidden="true">
                  <span className="look-tile-card">
                    <span className="look-tile-kicker">Today</span>
                    <span className="look-tile-heading">{l.name}</span>
                    <span className="look-tile-row">
                      <span>Notes</span>
                      <span className="look-tile-pill">Open</span>
                    </span>
                  </span>
                </span>
                <span className="look-tile-meta">
                  <span className="look-tile-name">{l.name}</span>
                  <span className="look-tile-says">{l.says}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Yours: saved looks in Parachute/Looks/ (including Previous written automatically on Keep) */}
      {(home || savedLooks.looks.length > 0) && (
        <div className="look-section" role="group" aria-label="Yours">
          <div className="look-section-head">
            <span className="pa-choice-label">Yours</span>
            <span className="look-section-sub">Parachute/Looks/</span>
          </div>
          {savedLooks.looks.length > 0 ? (
            <div className="look-yours-list">
              {savedLooks.looks.map((saved) => {
                const chipTokens = tokensOf(saved.theme, own.scheme === "dark");
                const selected = preview?.source === "saved" && preview.noteId === saved.id && preview.showing === "preview";
                return (
                  <button
                    key={saved.id}
                    type="button"
                    className="look-yours-chip"
                    aria-pressed={selected}
                    disabled={busy}
                    title={saved.isPrevious ? "Your look before the last Keep" : saved.path}
                    onClick={() => {
                      setError(null);
                      startPreview({ name: saved.name, raw: saved.raw, source: "saved", noteId: saved.id, body: saved.body });
                      say(`Previewing ${saved.name}. Tap Keep to save it.`);
                    }}
                  >
                    <span className="look-yours-swatch" style={{ background: chipTokens["accent-solid"] }} aria-hidden="true" />
                    <span>{saved.name}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="look-yours-empty">Saved looks in Parachute/Looks/ appear here, along with Previous after you keep a look.</p>
          )}
        </div>
      )}

      <div className="look-grid">
        <div className="look-dials">
          {/* the theme lives in the main vault: without one, only this screen's own Daylight can change */}
          {home && (<>
          <Choice<LookName>
            label="Look"
            disabled={dialsLocked}
            value={mine.theme.palette ? ("" as LookName) : mine.theme.look}
            onChange={(l) => { void act(() => setLook(l), here(`Look is ${LOOK_NAME[l]} now. ${LOOK_SAYS[l]}`, "look", true), (n) => n.look === l)(); }}
            options={[
              { value: "paper", label: "Paper", says: here(LOOK_SAYS.paper, "look") },
              { value: "ink", label: "Ink", says: here(LOOK_SAYS.ink, "look") },
            ]}
          />

          <Choice<Scheme>
            label="Appearance"
            disabled={dialsLocked}
            value={mine.theme.scheme}
            onChange={(s) => { void act(() => setScheme(s), here(`Appearance is ${SCHEME_NAME[s]} now. ${SCHEME_SAYS[s]}`, "scheme", true), (n) => n.scheme === s)(); }}
            options={[
              { value: "system", label: "System", says: here(SCHEME_SAYS.system, "scheme") },
              { value: "light", label: "Light", says: here(SCHEME_SAYS.light, "scheme") },
              { value: "dark", label: "Dark", says: here(SCHEME_SAYS.dark, "scheme") },
            ]}
          />

          <div className="look-accent-group">
            <div className="look-accent-head">
              <span className="pa-choice-label">Accent</span>
              <span className="look-accent-readout">{accentLabel}</span>
            </div>
            <div className="look-accents" role="group" aria-label="Accent">
              {ACCENT_PRESET_KEYS.map((key: AccentPresetKey) => {
                const preset = ACCENT_PRESETS[key];
                const selected = ownDerived.input.accentPreset === key;
                return (
                  <button
                    key={key}
                    type="button"
                    disabled={dialsLocked}
                    className={`look-swatch${selected ? " look-swatch-active" : ""}`}
                    aria-label={preset.label}
                    aria-pressed={selected}
                    title={`${preset.label} — ${preset.note}`}
                    onClick={act(() => setAccent(key), here(`Accent is ${preset.label} now.`, "accent", true), (n) => n.accent === key)}
                  >
                    <span className="look-swatch-dot" style={{ background: preset.hex }} />
                  </button>
                );
              })}
              <label className="look-color-picker" title="Pick a custom accent color">
                <input
                  ref={picker}
                  type="color"
                  disabled={dialsLocked}
                  value={picking ?? ownDerived.input.accentHex}
                  aria-label="Custom accent color"
                  onChange={(e) => setPicking(e.target.value)}
                />
                <span>Custom</span>
              </label>
            </div>
          </div>

          <Choice<Corners>
            label="Corners"
            disabled={dialsLocked}
            value={mine.theme.corners}
            onChange={(c) => { void act(() => setCorners(c), here(`Corners are ${CORNERS_NAME[c]} now. ${CORNERS_SAYS[c]}`, "corners", true), (n) => n.corners === c)(); }}
            options={[
              { value: "sharp", label: "Sharp", says: here(CORNERS_SAYS.sharp, "corners") },
              { value: "soft", label: "Soft", says: here(CORNERS_SAYS.soft, "corners") },
              { value: "round", label: "Round", says: here(CORNERS_SAYS.round, "corners") },
            ]}
          />

          <Choice<Density>
            label="Density"
            disabled={dialsLocked}
            value={mine.theme.density}
            onChange={(d) => { void act(() => setDensity(d), here(`Density is ${DENSITY_NAME[d]} now. ${DENSITY_SAYS[d]}`, "density", true), (n) => n.density === d)(); }}
            options={[
              { value: "compact", label: "Compact", says: here(DENSITY_SAYS.compact, "density") },
              { value: "regular", label: "Regular", says: here(DENSITY_SAYS.regular, "density") },
              { value: "roomy", label: "Roomy", says: here(DENSITY_SAYS.roomy, "density") },
            ]}
          />

          <Choice<Motion>
            label="Motion"
            disabled={dialsLocked}
            value={mine.theme.motion}
            onChange={(m) => {
              void act(
                () => setMotion(m),
                // on Daylight, Still is what is drawn already: only Flowing is held there
                m === "flowing" && still ? `Motion is ${MOTION_NAME[m]} now. ${still}`
                  : m === "still" && daylightStill ? `Motion is ${MOTION_NAME[m]} now. ${MOTION_SAYS[m]}`
                  : here(`Motion is ${MOTION_NAME[m]} now. ${MOTION_SAYS[m]}`, "motion", true),
                (n) => n.motion === m,
              )();
            }}
            options={[
              { value: "flowing", label: "Flowing", says: still ? `${MOTION_SAYS.flowing} ${still}` : here(MOTION_SAYS.flowing, "motion") },
              { value: "still", label: "Still", says: daylightStill ? MOTION_SAYS.still : here(MOTION_SAYS.still, "motion") },
            ]}
          />

          {/* materials (docs/THEME.md "Materials"): Type, Depth and Texture as dials; the rest an AI writes in the note */}
          <Choice<TypePreset>
            label="Type"
            disabled={dialsLocked}
            value={typePreset ?? ("" as TypePreset)}
            onChange={(tp) => {
              void act(
                () => setMaterial("type", nextTypeMaterial(mine.theme.materials?.type, tp)),
                showsHere(`Type is ${TYPE_NAME[tp]} now. ${TYPE_SAYS[tp]}`, setupType, true, true),
                (n) => typePresetOf(n.materials?.type) === tp,
              )();
            }}
            options={[
              { value: "balanced", label: "Balanced", says: showsHere(TYPE_SAYS.balanced, setupType, true) },
              { value: "crisp", label: "Crisp", says: showsHere(TYPE_SAYS.crisp, setupType, true) },
              { value: "editorial", label: "Editorial", says: showsHere(TYPE_SAYS.editorial, setupType, true) },
            ]}
          />
          {typePreset === null && <p className="look-note">Your theme note sets its own type scale or labels. Choosing one here replaces them.</p>}

          <Choice<Depth>
            label="Depth"
            disabled={dialsLocked}
            value={depth ?? ("" as Depth)}
            onChange={(d) => { void act(() => setMaterial("shadow", d === "soft" ? undefined : DEPTHS[d]), showsHere(`Depth is ${DEPTH_NAME[d]} now. ${DEPTH_SAYS[d]}`, setupDepth, false, true), (n) => depthOf(n.materials?.shadow) === d)(); }}
            options={[
              { value: "flat", label: "Flat", says: showsHere(DEPTH_SAYS.flat, setupDepth) },
              { value: "soft", label: "Soft", says: showsHere(DEPTH_SAYS.soft, setupDepth) },
              { value: "lifted", label: "Lifted", says: showsHere(DEPTH_SAYS.lifted, setupDepth) },
            ]}
          />
          {depth === null && <p className="look-note">Your theme note sets its own shadows. Choosing one here replaces them.</p>}

          <Choice<TextureChoice>
            label="Texture"
            disabled={dialsLocked}
            value={texture as TextureChoice}
            onChange={(x) => { void act(() => setMaterial("texture", x === "none" ? undefined : x), showsHere(`Texture is ${TEXTURE_NAME[x]} now. ${TEXTURE_SAYS[x]}`, setupTexture, false, true), (n) => (n.materials?.texture ?? "none") === x)(); }}
            options={[
              { value: "none", label: "None", says: showsHere(TEXTURE_SAYS.none, setupTexture) },
              { value: "grain", label: "Grain", says: showsHere(TEXTURE_SAYS.grain, setupTexture) },
              { value: "linen", label: "Linen", says: showsHere(TEXTURE_SAYS.linen, setupTexture) },
              { value: "dots", label: "Dots", says: showsHere(TEXTURE_SAYS.dots, setupTexture) },
            ]}
          />
          {texture === "grid" && <p className="look-note">{TEXTURE_SAYS.grid} (set in your theme note)</p>}

          </>)}

          <div className="look-daylight">
            <div>
              <span className="look-daylight-title" id="s-daylight-label">Daylight</span>
              <p className="look-daylight-says">Black on white, heavier rules and nothing moving, for an e-paper screen. This screen only.</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-labelledby="s-daylight-label"
              aria-checked={daylight}
              disabled={busy}
              className={`look-switch${daylight ? " look-switch-on" : ""}`}
              onClick={() => { void toggleDaylight(); }}
            >
              <span className="look-switch-knob" />
            </button>
          </div>

          <Said>{said && said.of === choices ? said.line : ""}</Said>

          {home && mine.from === "built-in" && (
            <div className="look-mine-row">
              <Button kind="plain" small disabled={busy} onClick={act(makeThemeMine, `This look is yours now, kept in ${home.vault}.`)}>
                Make this look mine
              </Button>
            </div>
          )}
          {error && <p className="error" role="alert">{error}</p>}
        </div>

        {/* Live preview built from real kit parts — no fake CSS preview boxes */}
        <div className="look-live" role="group" aria-label="Live preview">
          <div className="look-live-head">
            <span className="pa-choice-label">Live preview</span>
          </div>

          {/* the person's own look, on this pane alone */}
          <div className="look-own" style={ownStyle(own, rootStill)}>
          <Card>
            <Search
              label="Preview search"
              placeholder="Search notes"
              value={previewSearch}
              onChange={setPreviewSearch}
              onSearch={setPreviewSearch}
            />
            <Choice<"all" | "active" | "saved">
              label="Filter"
              value={previewTab}
              onChange={setPreviewTab}
              options={[
                { value: "all", label: "All" },
                { value: "active", label: "Active" },
                { value: "saved", label: "Saved" },
              ]}
            />
            <List
              label="Preview items"
              hideLabel
              rows={[
                { key: "sourdough", glyph: "¶", title: "Sourdough notes", meta: "Changed today · Kitchen", aside: "9:42", onPress: () => say("Opened preview row.") },
                { key: "seeds", glyph: "❦", title: "Spring seed list", meta: "Last week · Garden", aside: "4 min", onPress: () => say("Opened preview row.") },
              ]}
            />
            <div className="look-live-actions">
              <Button kind="primary" onClick={() => say("Primary button tapped.")}>Save</Button>
              <Button kind="plain" onClick={() => say("Secondary button tapped.")}>Preview</Button>
              <Button kind="quiet" onClick={() => say("Quiet action tapped.")}>Reset</Button>
              <Tag>Note</Tag>
              <Tag wants>Needs review</Tag>
            </div>
          </Card>
          </div>

          <details className="look-a11y">
            <summary>Accessibility details</summary>
            <div className="look-a11y-body">
              <div className="look-a11y-row">
                <span className="look-aa-badge" title={`Live WCAG AA verification across all ${contrastChecks.length} color pairs`}>
                  {failingChecks ? `${failingChecks} below AA` : "AA"} · {minTextRatio.toFixed(1)}:1
                </span>
                <span className="look-live-ratios">
                  Text ≥ {minTextRatio.toFixed(1)}:1 · Controls ≥ {minControlRatio.toFixed(1)}:1
                </span>
              </div>
              {/* the person's own colours, named in Settings' own type */}
              <div className="look-ladder" aria-label="Surface ladder">
                <div className="look-ladder-chip" style={{ background: own.ground, color: own.ink }}><span>ground</span></div>
                <div className="look-ladder-chip" style={{ background: own.surface, color: own.ink }}><span>surface</span></div>
                <div className="look-ladder-chip" style={{ background: own.fill, color: own.ink }}><span>fill</span></div>
                <div className="look-ladder-chip" style={{ background: own["accent-fill"], color: own["accent-text"] }}><span>wash</span></div>
                <div className="look-ladder-chip look-ladder-chip-solid" style={{ background: own["accent-solid"], color: own["on-accent"] }}>
                  <span>accent</span>
                </div>
              </div>
            </div>
          </details>
        </div>
      </div>

      <StylesheetLine />
    </section>
  );
}

const kb = (bytes: number) => (bytes < 1024 ? `${bytes} bytes` : `${(bytes / 1024).toFixed(1)} KB`);

/** The theme note's stylesheet (Fable §4.2, 4): its size and rules, whether it runs on this device and why not, View
 *  (the CSS as written), and Off on this device / Preview. Shown only when the note holds one. */
export function StylesheetLine() {
  const daylight = useTheme().tokens.daylight === "true";
  const st = sheetStatusNow();
  if (!st.note) return null;
  const n = st.note;
  const c = st.choice;
  const builtIn = builtInHere();
  const state = !n.ok
    ? `Not used: ${n.why}`
    : builtIn
      ? "Not sent while this device draws the built-in look."
      : c.run === "preview"
        ? "In the preview on this device."
        : c.ask === "stopped" && c.look === "note"
          ? "Off: it was showing when Parachute stopped. Preview it, then Keep, to use it again."
          : c.ask === "stopped"
            ? "Not on this device: the one kept here was showing when Parachute stopped, and is off. The line above the bar brings it back; Preview here shows this one."
          : st.kept
            ? daylight ? "Kept on this device." : "On, on this device: in your applets and your notes' screens, never in Settings or the bar."
            : st.off
              ? "Off on this device."
              : c.look === "kept"
                ? "Changed since you kept your look here. This device draws the look you kept until you Keep the new one."
                : "Not on this device yet: it runs once you preview and Keep it here.";
  return (
    <div className="look-section look-sheet" role="group" aria-label="Stylesheet">
      <div className="look-section-head">
        <span className="pa-choice-label">Stylesheet</span>
        <span className="look-section-sub">{n.ok ? `${kb(n.bytes)} · ${n.rules} ${n.rules === 1 ? "rule" : "rules"}${n.cut ? ` · ${n.cut} cut` : ""}` : kb(n.bytes)}</span>
      </div>
      <p className="look-sheet-state" role="status">
        {state}{n.ok && !builtIn && daylight && c.ask !== "stopped" && (st.kept || c.look === "kept") ? " Not sent in Daylight." : ""}
        {n.ok && n.cut ? ` ${n.cut === 1 ? "One part was" : `${n.cut} parts were`} cut: a stylesheet can't load anything or import, so links, imports and fonts by address never run.` : ""}
      </p>
      <div className="look-sheet-actions">
        {n.ok && !builtIn && (st.kept && c.ask !== "stopped"
          ? <Button kind="plain" onClick={() => turnSheetOffHere()}>Off on this device</Button>
          : c.run !== "preview" && <Button kind="plain" onClick={() => previewNoteSheet()}>Preview</Button>)}
      </div>
      <details className="look-sheet-view">
        <summary>View</summary>
        <pre className="look-sheet-source">{n.source}</pre>
      </details>
    </div>
  );
}
