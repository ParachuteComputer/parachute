// The look: one theme, a record the person (or their agent) can change, that the shell, the frame and every applet
// follow (docs/THEME.md). Pure: the record's metadata in, OKLCH-derived tokens out.
//
//   the record    `Parachute/Theme` in the home vault, tagged `parachute-theme`. Its fields/metadata `theme`:
//                   look:     paper | ink                       the surface personality (warm linen vs crisp stone)
//                   scheme:   system | light | dark             appearance (system follows the device)
//                   accent:   terracotta | slate | sage | plum | ochre | graphite | #rrggbb
//                   corners:  sharp | soft | round              control/card radius (soft = 10px default)
//                   density:  compact | regular | roomy         padding, gaps and text size
//                   motion:   flowing | still                   whether parts move (still: 0ms everywhere)
//                   daylight: boolean                           high-contrast e-paper mode (usually device-only)
//                   fonts:    { serif, sans, mono, display }    font stacks, by name
//                   colors?:  { bg?, surface?, text?, … }       optional explicit light overrides
//                   dark?:    { …the same keys }                optional explicit dark overrides
//                   materials?: { radius, border, shadow, type, motion, ground, texture, textureStrength }
//                                                               values beyond the dials, each held to its own grammar
//                                                               and range (materials.ts)
//                 Every key is optional: what it leaves out (or gives in a form this reads not) is the built-in value.
//                 Legacy v1 records (looks `almanac`/`book`/`daylight`, deprecated `STYLE_TOKENS`, full v1 palette dumps)
//                 migrate losslessly through `fromV1()` without losing dark mode, Daylight, density, or custom colors.
//
// Values are held to a strict grammar, because they end up in CSS that the shell, the frame and applets all apply: a
// colour is hex, rgb(), hsl(), oklch() or oklab() with numbers only; a font is a list of family names. Nothing that
// could load a URL (url(), image-set(), @import) or reach another value (var(), attr()) can pass. Materials are held the
// same way, one grammar per value (materials.ts).

import {
  ACCENT_PRESETS,
  ACCENT_PRESET_KEYS,
  CORNERS,
  DEFAULT_ACCENT,
  DENSITIES,
  DENSITY_SCALES,
  LOOK_NAMES,
  PALETTE_NAMES,
  PALETTE_NEARER,
  auditContrast,
  clampInkAlphaContrast,
  clampOklchContrast,
  compositeOver,
  contrastOver,
  contrastRatio,
  derive,
  markedGround,
  oklchToRgb,
  parseColor,
  parseHex,
  quantizeRgb,
  rgbToHex,
  rgbToOklch,
  rgbaString,
  type AccentPresetKey,
  type Corners,
  type Density,
  type DerivedTheme,
  type LookName,
  type PaletteName,
  type ParsedColor,
  type Rgb,
} from "./derive";
import {
  LABEL_STYLES,
  RANGES,
  TEXTURE_STRENGTH,
  clampedGround,
  easeOf,
  fittedStrength,
  gradientOf,
  isColor,
  labelStyleOf,
  materialsOf,
  msOf,
  resolveMaterials,
  scaleOf,
  textureImage,
  titleTrackOf,
  typeScaleOf,
  type GroundReaders,
  type LabelStyle,
  type MaterialFace,
  type Materials,
} from "./materials";

export { LABEL_STYLES, isColor, materialsOf, type LabelStyle, type MaterialFace, type Materials };

export {
  ACCENT_PRESETS,
  ACCENT_PRESET_KEYS,
  CORNERS,
  DEFAULT_ACCENT,
  DENSITIES,
  DENSITY_SCALES,
  LOOK_NAMES,
  PALETTE_NAMES,
  PALETTE_NEARER,
  auditContrast,
  derive,
  type AccentPresetKey,
  type Corners,
  type Density,
  type DerivedTheme,
  type LookName,
  type PaletteName,
};

export const COLOR_KEYS = ["bg", "surface", "text", "muted", "line", "accent", "danger"] as const;
export const FONT_KEYS = ["serif", "sans", "mono", "display"] as const;
export const SCHEMES = ["system", "light", "dark"] as const;
export const MOTIONS = ["flowing", "still"] as const;
export type ColorKey = (typeof COLOR_KEYS)[number];
export type FontKey = (typeof FONT_KEYS)[number];
export type Scheme = (typeof SCHEMES)[number];
export type Motion = (typeof MOTIONS)[number];
export type Palette = Record<ColorKey, string>;

export const DENSITY_KEYS = ["pad", "gap", "radius", "size", "leading"] as const;
export type DensityKey = (typeof DENSITY_KEYS)[number];
export const DENSITY: Record<Density, Record<DensityKey, string>> = {
  compact: { pad: DENSITY_SCALES.compact.pad, gap: DENSITY_SCALES.compact.gap, radius: DENSITY_SCALES.compact.radius, size: DENSITY_SCALES.compact.size, leading: DENSITY_SCALES.compact.leading },
  regular: { pad: DENSITY_SCALES.regular.pad, gap: DENSITY_SCALES.regular.gap, radius: DENSITY_SCALES.regular.radius, size: DENSITY_SCALES.regular.size, leading: DENSITY_SCALES.regular.leading },
  roomy:   { pad: DENSITY_SCALES.roomy.pad,   gap: DENSITY_SCALES.roomy.gap,   radius: DENSITY_SCALES.roomy.radius,   size: DENSITY_SCALES.roomy.size,   leading: DENSITY_SCALES.roomy.leading },
};

export const DEFAULT_LOOK: LookName = "paper";

/** The theme record after parsing and migrating any legacy v1 fields. */
export type Theme = {
  look: LookName;
  /** Optional extended palette family (`studio` | `gallery` | `broadsheet`, Fable §4.1); omitted for plain `paper`/`ink`. */
  palette?: PaletteName;
  scheme: Scheme;
  accent: string;
  corners: Corners;
  density: Density;
  motion: Motion;
  daylight: boolean;
  fonts: Record<FontKey, string>;
  colors?: Partial<Palette>;
  dark?: Partial<Palette>;
  /** Values beyond the dials (materials.ts); absent on every record written before them. */
  materials?: Materials;
};

/** What this one screen shows, whatever the theme note says (the note syncs to every device; a screen's own nature
 *  doesn't): `daylight` draws Daylight, black on white and still, for an e-paper screen. */
export const SCREENS = ["theme", "daylight"] as const;
export type ScreenChoice = (typeof SCREENS)[number];
export function onScreen(theme: Theme, screen: ScreenChoice): Theme {
  if (screen !== "daylight") return theme;
  // an e-paper screen is black on white whatever the device says of dark (as in v1); only a theme note's own Daylight
  // (an older note's `daylight` look) follows the scheme
  return { ...theme, daylight: true, motion: "still", scheme: "light" };
}

/** The built-in theme: Paper (warm linen/espresso) with Terracotta accent, calm 10px soft corners, regular density,
 *  and bundled Fraunces (display), Literata (reading serif), and Instrument Sans (UI chrome). */
export const DEFAULT_THEME: Theme = {
  look: DEFAULT_LOOK,
  scheme: "system",
  accent: DEFAULT_ACCENT,
  corners: "soft",
  density: "regular",
  motion: "flowing",
  daylight: false,
  fonts: {
    serif: `"Literata", "Literata fallback", "Iowan Old Style", "Palatino Linotype", Palatino, "Noto Serif", "Noto Serif Devanagari", "Kohinoor Devanagari", Georgia, serif`,
    sans: `"Instrument Sans", "Instrument Sans fallback", system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", "Noto Sans Devanagari", "Kohinoor Devanagari", sans-serif`,
    mono: `ui-monospace, "SF Mono", Menlo, Consolas, monospace`,
    display: `"Fraunces", "Fraunces fallback", "Literata", "Noto Serif Devanagari", "Kohinoor Devanagari", Georgia, serif`,
  },
};

/** The parts of the day, kept for backwards-compatible `theme.hour` readers. */
export const HOURS = ["morning", "midday", "evening", "night"] as const;
export type Hour = (typeof HOURS)[number];
export const hourOf = (d: Date = new Date()): Hour => {
  const h = d.getHours();
  return h < 5 ? "night" : h < 11 ? "morning" : h < 16 ? "midday" : h < 21 ? "evening" : "night";
};

/** Every derived token, as the CSS variable `--<key>` and as a key of the object applets get. One list, used everywhere. */
export const DERIVED_COLOR_KEYS = [
  "ground", "bg", "surface", "surface-raised", "fill", "track", "tint", "accent-fill",
  "ink", "text", "ink-muted", "muted", "ink-subtle",
  "accent", "accent-solid", "primary", "on-accent", "on-primary", "accent-text",
  "danger", "danger-fill", "success", "success-fill", "warning", "warning-fill", "info", "info-fill",
  "line", "line-strong",
] as const;

export const SURFACE_KEYS = [
  "field-border", "card-border", "seg-track", "seg-active-bg", "seg-active-ink", "bar-bg",
  "current-bg", "current-ink", "meter-border", "tag-wants-bg", "tag-wants-ink",
  "bubble-mine", "bubble-mine-ink", "bubble-theirs", "bubble-theirs-ink", "bubble-border",
] as const;

export const STRUCTURE_KEYS = [
  "radius-control", "radius-input", "radius-card", "radius-pill", "radius-seg", "radius-seg-inner",
  "border-w", "divider-w", "shadow-card", "shadow-sheet", "shadow-seg",
  "title-weight", "measure",
] as const;

/** The v1 style tokens (the 32 `STYLE_TOKENS` before T-589), kept as tokens with values worked out from today's, so
 *  an applet that reads them (as CSS variables, or from `theme.now()` in code) keeps drawing as before. Nothing sets
 *  them on their own any more: a record's `tokens` are ignored. */
export const LEGACY_KEYS = [
  "card-fill", "field-fill", "entry-fill", "button-fill", "label-ink",
  "line-head", "line-row", "line-card", "line-quote", "field-line", "entry-line", "button-line",
  "card-edges", "field-edges", "field-pad", "radius-field", "radius-entry", "radius-button",
  "label-transform", "label-caps", "label-track", "sky-top", "sky-mid", "sky-foot",
] as const;

/** The tokens materials add (T-1256): the type scale's steps (`--k-head` …, each a multiple of `--size`), the motion
 *  times and curve (`--m-quick` …, read by MOTION_CSS under the still rules), and the page's ground image and texture.
 *  Unset, each is today's value, so a record without materials draws exactly as before. */
export const MATERIAL_KEYS = [
  "k-display", "k-title", "k-head", "k-lead", "k-body", "k-small", "k-label",
  "title-track",
  "m-quick", "m-state", "m-sheet", "m-ease",
  "ground-image", "texture",
] as const;

export const TOKEN_KEYS = [
  ...DERIVED_COLOR_KEYS,
  ...SURFACE_KEYS,
  ...STRUCTURE_KEYS,
  ...LEGACY_KEYS,
  ...DENSITY_KEYS,
  ...FONT_KEYS,
  ...MATERIAL_KEYS,
] as const;
export type TokenKey = (typeof TOKEN_KEYS)[number];

/** The tokens a safe surface does not pin (src/styles.css, the shield): the density's (`--pad`, `--gap`, `--size`,
 *  `--leading`, and `--radius`, the density's corner). Density is one of three built-in scales, not a value a record
 *  writes, and it is the person's text size; every other token on a safe surface is the built-in theme's. */
export const UNPINNED_KEYS = DENSITY_KEYS;
/** Every token a safe surface pins to the built-in theme's (`--safe-<key>`, store.ts applyToDocument), and `scheme`. */
export const SAFE_TOKEN_KEYS = [
  ...TOKEN_KEYS.filter((k) => !(UNPINNED_KEYS as readonly string[]).includes(k)),
  "scheme",
] as const as readonly (Exclude<TokenKey, (typeof UNPINNED_KEYS)[number]> | "scheme")[];

/** The look as applied: every token's value, active scheme, density, corners, motion, look, and Daylight state. */
export type Tokens = Record<TokenKey, string> & {
  scheme: "light" | "dark";
  density: Density;
  corners: Corners;
  motion: Motion;
  look: LookName | "daylight";
  daylight: "true" | "false";
  hour: Hour;
};

// ── Strict CSS value grammar (ReDoS-safe, no url(), no var(), no CSS breakout) ──
// (a colour: `isColor`, materials.ts, with every material's grammar)

const FAMILY = /^\s*(?:"[A-Za-z0-9 -]{1,60}"|'[A-Za-z0-9 -]{1,60}'|-?[A-Za-z][A-Za-z0-9 -]{0,60})\s*$/;
/** A font stack this reads: family names (quoted or bare), separated by commas. */
export const isFontStack = (v: unknown): v is string =>
  typeof v === "string" && v.length > 0 && v.length <= 300 && v.split(",").length <= 12 && v.split(",").every((f) => FAMILY.test(f));

/** Built-in font stacks of earlier versions: when stored verbatim by "Make this look mine", upgrade to today's faces. */
const EARLIER_FONTS: Partial<Record<FontKey, readonly string[]>> = {
  serif: [
    `"Iowan Old Style", "Palatino Linotype", Palatino, "Noto Serif", Georgia, serif`,
    `"Literata", "Literata fallback", "Iowan Old Style", "Palatino Linotype", Palatino, "Noto Serif", Georgia, serif`,
  ],
  sans: [
    `system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", sans-serif`,
    `"Instrument Sans", "Instrument Sans fallback", system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", sans-serif`,
  ],
  display: [
    `"Fraunces", "Fraunces fallback", "Literata", Georgia, serif`,
  ],
};

/** Legacy v1 built-in look palettes, recognized by `fromV1()` so untouched v1 defaults written out by
 *  "Make this look mine" upgrade cleanly to OKLCH Paper without being misread as custom user overrides. */
const V1_PALETTES: Record<string, { colors: Palette; dark: Palette }> = {
  paper: {
    colors: { bg: "#fbf8f1", surface: "#ffffff", text: "#27221d", muted: "#6b6459", line: "#e6ddcc", accent: "#36627d", danger: "#a3341f" },
    dark:   { bg: "#1a1814", surface: "#24211c", text: "#ede6d9", muted: "#a89f90", line: "#3a352d", accent: "#8fbad3", danger: "#f08f7f" },
  },
  earlierPaper: {
    colors: { bg: "#f2ede2", surface: "#fbf8f1", text: "#1d1a16", muted: "#6d665a", line: "#d9d1c1", accent: "#4f6b3a", danger: "#9a3324" },
    dark:   { bg: "#171613", surface: "#201e1a", text: "#ece7dc", muted: "#a59d8e", line: "#3a362f", accent: "#a3bf8a", danger: "#f08f7f" },
  },
  almanac: {
    colors: { bg: "#f2ede2", surface: "#fbf8f1", text: "#1d1a16", muted: "#6d665a", line: "#d9d1c1", accent: "#4f6b3a", danger: "#9a3324" },
    dark:   { bg: "#171613", surface: "#201e1a", text: "#ece7dc", muted: "#a59d8e", line: "#3a362f", accent: "#a3bf8a", danger: "#f08f7f" },
  },
  book: {
    colors: { bg: "#f6f1e7", surface: "#f6f1e7", text: "#23201b", muted: "#686155", line: "#d3c9b7", accent: "#7d3326", danger: "#7d3326" },
    dark:   { bg: "#1a1815", surface: "#1a1815", text: "#e9e2d4", muted: "#a39a8a", line: "#3d382f", accent: "#d99a86", danger: "#f08f7f" },
  },
  daylight: {
    colors: { bg: "#ffffff", surface: "#ffffff", text: "#000000", muted: "#333333", line: "#555555", accent: "#000000", danger: "#000000" },
    dark:   { bg: "#000000", surface: "#000000", text: "#ffffff", muted: "#d0d0d0", line: "#aaaaaa", accent: "#ffffff", danger: "#ffffff" },
  },
};

const plain = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

const DENSITY_ALIASES: Record<string, Density> = {
  compact: "compact",
  regular: "regular",
  comfortable: "regular",
  roomy: "roomy",
  spacious: "roomy",
};

function isV1DefaultColor(v1Look: string, which: "colors" | "dark", key: ColorKey, value: string): boolean {
  const lower = value.trim().toLowerCase();
  const candidates = v1Look !== "paper" && Object.hasOwn(V1_PALETTES, v1Look) ? [V1_PALETTES[v1Look]] : [V1_PALETTES.paper, V1_PALETTES.earlierPaper];
  return candidates.some((p) => p[which][key].toLowerCase() === lower);
}

/** A record's colours, as overrides. A v1 built-in colour is dropped only where the record is a v1 one ("Make this look
 *  mine" wrote the look's palette in full, or a legacy look or `tokens`): there it is the look of its day, not a choice.
 *  In a v2 record every colour given is a choice, even one that happens to equal an old default. */
function parsePaletteOverrides(given: unknown, v1Look: string, which: "colors" | "dark", legacy: boolean, v2: boolean): Partial<Palette> {
  const out: Partial<Palette> = {};
  if (!plain(given)) return out;
  const strip = legacy || (!v2 && COLOR_KEYS.every((k) => k in given));
  for (const k of COLOR_KEYS) {
    const raw = given[k];
    if (isColor(raw) && !(strip && isV1DefaultColor(v1Look, which, k, raw))) {
      out[k] = raw.trim();
    }
  }
  return out;
}

function cornersFromLegacyTokens(tokens: Record<string, unknown>): Corners | null {
  const card = typeof tokens["radius-card"] === "string" ? tokens["radius-card"].trim() : "";
  const button = typeof tokens["radius-button"] === "string" ? tokens["radius-button"].trim() : "";
  if (/^(?:0|0px|[1-4]px)$/.test(card) || /^(?:0|0px|[1-4]px)$/.test(button)) return "sharp";
  const cardPx = /^(\d{1,3})px$/.exec(card);
  if (button === "999px" && cardPx && Number(cardPx[1]) >= 16) return "round";
  return null;
}

function accentFromLegacyTokens(tokens: Record<string, unknown>): string | null {
  const primary = typeof tokens.primary === "string" ? tokens.primary.trim() : "";
  if (!primary) return null;
  const parsed = parseHex(primary);
  if (!parsed) return null;
  const hex = rgbToHex(parsed);
  // Ignore v1 Paper's built-in coral defaults
  if (hex === "#bf4a2a" || hex === "#e07552") return null;
  return normalizeAccent(hex);
}

function normalizeAccent(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let s = raw.trim().toLowerCase();
  if (!s) return null;
  // #rgba / #rrggbbaa: the colour without its alpha (an accent is drawn solid)
  if (/^#[0-9a-f]{4}$/.test(s)) s = s.slice(0, 4);
  else if (/^#[0-9a-f]{8}$/.test(s)) s = s.slice(0, 7);
  if ((ACCENT_PRESET_KEYS as readonly string[]).includes(s)) return s;
  const parsed = parseHex(s);
  if (parsed) {
    const hex = rgbToHex(parsed);
    const preset = ACCENT_PRESET_KEYS.find((k) => ACCENT_PRESETS[k].hex === hex);
    return preset ?? hex;
  }
  return null;
}

/**
 * Migrate any v1 or v2 theme object losslessly into today's `Theme`:
 * - Legacy looks: `almanac` → `paper`, `book` → `paper`, `daylight` → `paper` + `daylight: true`
 * - Legacy `density` aliases (`comfortable` → `regular`, `spacious` → `roomy`)
 * - Legacy `STYLE_TOKENS` (`tokens`): gracefully maps safe radius/primary hints and ignores deprecated/invalid keys without throwing
 * - Legacy `colors` / `dark`: strips untouched v1 built-in defaults, promotes custom hex `colors.accent` to `accent`,
 *   and preserves any explicit non-default color overrides so existing user/agent themes keep working
 * - Legacy `fonts`: upgrades untouched system stacks to bundled faces while preserving chosen font stacks
 */
export function fromV1(raw: unknown): Theme {
  if (!plain(raw)) return structuredClone(DEFAULT_THEME);

  const rawLook = typeof raw.look === "string" ? raw.look.trim().toLowerCase() : "";
  const rawPalette = typeof raw.palette === "string" ? raw.palette.trim().toLowerCase() : "";
  const parsedPalette: PaletteName | null = (PALETTE_NAMES as readonly string[]).includes(rawPalette) ? (rawPalette as PaletteName) : null;
  const hasExplicitLook = rawLook === "paper" || rawLook === "ink" || rawLook === "almanac" || rawLook === "book" || rawLook === "daylight";
  let look: LookName = rawLook === "ink" ? "ink" : DEFAULT_LOOK;
  let palette: PaletteName | undefined;
  if (parsedPalette) {
    const nearer = PALETTE_NEARER[parsedPalette];
    if (!hasExplicitLook) {
      look = nearer;
      if (parsedPalette !== nearer) palette = parsedPalette;
    } else if (look === nearer && parsedPalette !== nearer) {
      palette = parsedPalette;
    }
    // If `look` was changed to the other base family by an older app, `look` wins and `palette` is dropped (Fable §4.1).
  }
  const migratedDaylight = rawLook === "daylight";
  const daylight = typeof raw.daylight === "boolean"
    ? raw.daylight
    : raw.appearance === "daylight"
      ? true
      : migratedDaylight;

  const rawScheme = typeof raw.scheme === "string" ? raw.scheme : typeof raw.appearance === "string" ? raw.appearance : "";
  const scheme: Scheme = (SCHEMES as readonly string[]).includes(rawScheme) ? (rawScheme as Scheme) : DEFAULT_THEME.scheme;

  const rawDensity = typeof raw.density === "string" ? raw.density.trim().toLowerCase() : "";
  // own keys only: the record is free text, and "constructor" or "__proto__" must not reach the tokens
  const density: Density = Object.hasOwn(DENSITY_ALIASES, rawDensity) ? DENSITY_ALIASES[rawDensity] : DEFAULT_THEME.density;

  const motion: Motion = (MOTIONS as readonly string[]).includes(raw.motion as string)
    ? (raw.motion as Motion)
    : daylight
      ? "still"
      : DEFAULT_THEME.motion;

  const legacyTokens = plain(raw.tokens) ? raw.tokens : null;

  const corners: Corners = (CORNERS as readonly string[]).includes(raw.corners as string)
    ? (raw.corners as Corners)
    : (legacyTokens ? cornersFromLegacyTokens(legacyTokens) : null) ?? DEFAULT_THEME.corners;

  const v1LookKey = rawLook || "paper";
  // a v1 record: a legacy look, or `tokens`, and none of v2's own keys (a record written since keeps `tokens` for an
  // older Parachute, but is v2: its colours are choices)
  const v2 = "accent" in raw || "corners" in raw || "daylight" in raw || "palette" in raw;
  const legacy = !v2 && (rawLook === "almanac" || rawLook === "book" || rawLook === "daylight" || legacyTokens !== null);
  const customColors = parsePaletteOverrides(raw.colors, v1LookKey, "colors", legacy, v2);
  const customDark = parsePaletteOverrides(raw.dark, v1LookKey, "dark", legacy, v2);

  let accent = normalizeAccent(raw.accent);
  if (!accent && customColors.accent && parseHex(customColors.accent)) {
    accent = normalizeAccent(customColors.accent);
    delete customColors.accent;
  }
  if (!accent && legacyTokens) {
    accent = accentFromLegacyTokens(legacyTokens);
  }
  if (!accent) accent = DEFAULT_ACCENT;

  const fonts = { ...DEFAULT_THEME.fonts };
  if (plain(raw.fonts)) {
    for (const k of FONT_KEYS) {
      const f = raw.fonts[k];
      if (isFontStack(f) && !EARLIER_FONTS[k]?.includes(f.trim())) fonts[k] = f.trim();
    }
  }

  const out: Theme = { look, scheme, accent, corners, density, motion, daylight, fonts };
  if (palette) out.palette = palette;
  if (Object.keys(customColors).length) out.colors = customColors;
  if (Object.keys(customDark).length) out.dark = customDark;
  const materials = materialsOf(raw.materials);
  if (materials) out.materials = materials;
  return out;
}

/** Migrate a legacy `localStorage` entry (`parachute.theme.v1`) safely without throwing on malformed data. */
export function migrateStoredTheme(raw: unknown): { vault: string; theme: Theme; noteId: string | null } | null {
  if (typeof raw === "string") {
    try { raw = JSON.parse(raw); } catch { return null; }
  }
  if (!plain(raw) || typeof raw.vault !== "string") return null;
  return {
    vault: raw.vault,
    theme: fromV1(raw.theme),
    noteId: typeof raw.noteId === "string" ? raw.noteId : null,
  };
}

/** An optional theme overlay carried by a setup record (`Parachute/Setups/<id>`; `Parachute/Bundles/<id>` before T-734), validated by the same strict grammar
 *  as `Parachute/Theme`. Any field left out inherits from the person's `Parachute/Theme` (or the built-in theme). */
export type BundleTheme = {
  look?: LookName;
  palette?: PaletteName;
  scheme?: Scheme;
  accent?: string;
  corners?: Corners;
  density?: Density;
  motion?: Motion;
  daylight?: boolean;
  fonts?: Partial<Record<FontKey, string>>;
  colors?: Partial<Palette>;
  dark?: Partial<Palette>;
  materials?: Materials;
};

/** Parse and sanitize an optional `theme` object on a bundle record through the exact same safe parser/sanitizer
 *  used for `Parachute/Theme`. Returns null when absent, not an object, or containing no valid theme dials. */
export function bundleThemeOf(raw: unknown): BundleTheme | null {
  if (!plain(raw)) return null;
  const out: BundleTheme = {};
  const rawLook = typeof raw.look === "string" ? raw.look.trim().toLowerCase() : "";
  const rawPalette = typeof raw.palette === "string" ? raw.palette.trim().toLowerCase() : "";
  const parsedPalette: PaletteName | null = (PALETTE_NAMES as readonly string[]).includes(rawPalette) ? (rawPalette as PaletteName) : null;
  if (rawLook === "paper" || rawLook === "ink") out.look = rawLook;
  else if (rawLook === "almanac" || rawLook === "book") out.look = "paper";
  else if (rawLook === "daylight") { out.look = "paper"; out.daylight = true; }
  if (parsedPalette) {
    const nearer = PALETTE_NEARER[parsedPalette];
    if (out.look === undefined) {
      out.look = nearer;
      if (parsedPalette !== nearer) out.palette = parsedPalette;
    } else if (out.look === nearer && parsedPalette !== nearer) {
      out.palette = parsedPalette;
    }
  }

  if (typeof raw.daylight === "boolean") out.daylight = raw.daylight;
  else if (raw.appearance === "daylight") out.daylight = true;

  const rawScheme = typeof raw.scheme === "string" ? raw.scheme : typeof raw.appearance === "string" ? raw.appearance : "";
  if ((SCHEMES as readonly string[]).includes(rawScheme)) out.scheme = rawScheme as Scheme;

  const rawDensity = typeof raw.density === "string" ? raw.density.trim().toLowerCase() : "";
  if (Object.hasOwn(DENSITY_ALIASES, rawDensity)) out.density = DENSITY_ALIASES[rawDensity];

  if ((MOTIONS as readonly string[]).includes(raw.motion as string)) out.motion = raw.motion as Motion;

  const legacyTokens = plain(raw.tokens) ? raw.tokens : null;
  if ((CORNERS as readonly string[]).includes(raw.corners as string)) out.corners = raw.corners as Corners;
  else if (legacyTokens) { const c = cornersFromLegacyTokens(legacyTokens); if (c) out.corners = c; }

  const v1LookKey = rawLook || "paper";
  const v2 = "accent" in raw || "corners" in raw || "daylight" in raw || "palette" in raw;
  const legacy = !v2 && (rawLook === "almanac" || rawLook === "book" || rawLook === "daylight" || legacyTokens !== null);
  const colors = parsePaletteOverrides(raw.colors, v1LookKey, "colors", legacy, v2);
  const dark = parsePaletteOverrides(raw.dark, v1LookKey, "dark", legacy, v2);

  let accent = normalizeAccent(raw.accent);
  if (!accent && colors.accent && parseHex(colors.accent)) {
    accent = normalizeAccent(colors.accent);
    delete colors.accent;
  }
  if (!accent && legacyTokens) accent = accentFromLegacyTokens(legacyTokens);
  if (accent) out.accent = accent;

  if (plain(raw.fonts)) {
    const fonts: Partial<Record<FontKey, string>> = {};
    for (const k of FONT_KEYS) {
      const f = raw.fonts[k];
      if (isFontStack(f) && !EARLIER_FONTS[k]?.includes(f.trim())) fonts[k] = f.trim();
    }
    if (Object.keys(fonts).length) out.fonts = fonts;
  }

  if (Object.keys(colors).length) out.colors = colors;
  if (Object.keys(dark).length) out.dark = dark;
  const materials = materialsOf(raw.materials);
  if (materials) out.materials = materials;
  return Object.keys(out).length ? out : null;
}

/** Layer a validated bundle theme overlay over the base theme (shipped default → personal `Parachute/Theme` → bundle). */
export function resolveTheme(base: Theme, overlay?: BundleTheme | null): Theme {
  if (!overlay) return base;
  const colors: Partial<Palette> = { ...(base.colors ?? {}), ...(overlay.colors ?? {}) };
  const dark: Partial<Palette> = { ...(base.dark ?? {}), ...(overlay.dark ?? {}) };
  // If the bundle sets an accent dial without an explicit colors.accent/dark.accent override, don't let a base override mask it
  if (overlay.accent !== undefined) {
    if (!overlay.colors?.accent) delete colors.accent;
    if (!overlay.dark?.accent) delete dark.accent;
  }
  const out: Theme = {
    look: overlay.look ?? base.look,
    scheme: overlay.scheme ?? base.scheme,
    accent: overlay.accent ?? base.accent,
    corners: overlay.corners ?? base.corners,
    density: overlay.density ?? base.density,
    motion: overlay.motion ?? (overlay.daylight ? "still" : base.motion),
    daylight: overlay.daylight ?? base.daylight,
    fonts: { ...base.fonts, ...(overlay.fonts ?? {}) },
  };
  const palette = overlay.palette ?? (overlay.look !== undefined ? undefined : base.palette);
  if (palette) out.palette = palette;
  if (Object.keys(colors).length) out.colors = colors;
  if (Object.keys(dark).length) out.dark = dark;
  const materials = resolveMaterials(base.materials, overlay.materials);
  if (materials) out.materials = materials;
  return out;
}

/** The built-in theme's tokens (no colour, font or material of a record's), for the safety surfaces: approval cards,
 *  sheets, Settings, the idle lock, the update line, the self-test and anything marked `data-safe` (styles.css). */
export function safeTokensOf(systemDark: boolean, daylight: boolean, hour: Hour = "midday"): Tokens {
  const safeTheme: Theme = daylight ? onScreen(DEFAULT_THEME, "daylight") : DEFAULT_THEME;
  return tokensOf(safeTheme, systemDark, hour);
}

/** The theme a record's metadata/fields gives, over the built-in one. Legacy v1 records migrate cleanly via `fromV1()`. */
export function themeFrom(metadata: unknown): Theme {
  const t = plain(metadata) && plain(metadata.theme) ? metadata.theme : null;
  if (!t) return structuredClone(DEFAULT_THEME);
  return fromV1(t);
}

const BLACK_RGB: Rgb = { r: 0, g: 0, b: 0 };
const WHITE_RGB: Rgb = { r: 1, g: 1, b: 1 };

/** Derive the full OKLCH theme model for the given `Theme` and system dark-mode preference, with the record's own
 *  colour overrides (`colors` / `dark`) laid over it and clamped to WCAG AA (leaving already-passing overrides
 *  untouched and preserving hue via OKLCH lightness adjustment). Daylight takes no overrides: it is black on white
 *  whatever the record says. Pass `{ clamp: false }` in tests to inspect unclamped override contrast. */
export function deriveFromTheme(theme: Theme, systemDark: boolean, opts?: { clamp?: boolean }): DerivedTheme {
  // held to their grammars again here, so a Theme made by hand can't put a value that doesn't read into CSS
  const materials = materialsOf(theme.materials);
  const d = deriveColours(theme, systemDark, materials, opts?.clamp !== false);
  if (d.daylight || !materials) return d;
  // the ground's gradient and texture, made after the colours, from what is drawn: the gradient clamped so all the
  // ground carries reads on every part of it, the texture in the ink, as strong as it can be and still let that read
  const groundRgb = parseColor(d.colors.ground)?.rgb;
  const ink = parseColor(d.colors.ink);
  if (!groundRgb || !ink) return d;
  // a see-through colour is measured as drawn over the plain ground: for an ink that reads there, that errs on the
  // safe side over a gradient (darker than the ground under a dark ink, lighter under a light one, it reads more;
  // no case of 4000 random see-through inks and gradients read short over the gradient as drawn)
  const solid = (c: string) => { const p = parseColor(c); return p ? (p.alpha < 1 ? compositeOver(p.rgb, p.alpha, groundRgb) : p.rgb) : null; };
  const readers: GroundReaders = {
    inks: [d.colors.ink, d.colors.inkMuted, d.colors.accent, d.colors.danger, d.colors.success, d.colors.warning, d.colors.info].map(solid).filter((c): c is Rgb => !!c),
    subtle: [solid(d.colors.inkSubtle)].filter((c): c is Rgb => !!c),
    // a border is the ink as drawn (a see-through ink is laid over the ground first) at the strong line's alpha
    lines: [{ rgb: solid(d.colors.ink)!, alpha: d.colors.lineStrongAlpha }],
  };
  const asked = materials.texture && materials.texture !== "none" ? Math.min(RANGES.textureStrength[1], materials.textureStrength ?? TEXTURE_STRENGTH) : 0;
  const groundIsDark = contrastRatio(WHITE_RGB, groundRgb) > contrastRatio(BLACK_RGB, groundRgb);
  const g = gradientOf(materials.ground);
  // the gradient leaves room for the texture's mark; the strength is then fitted to what is drawn (a guard: the
  // colours were clamped to read on the marked ground already, so it is the strength asked but at an extreme)
  const ground = g ? clampedGround(g, groundRgb, asked ? { ...readers, mark: { rgb: ink.rgb, alpha: asked } } : readers, groundIsDark) : null;
  const inkHex = rgbToHex(quantizeRgb(ink.rgb));
  const strength = asked ? fittedStrength(asked, quantizeRgb(ink.rgb), [quantizeRgb(groundRgb), ...(ground?.hardest ?? [])], readers) : 0;
  return { ...d, groundImage: ground?.css ?? "none", texture: textureImage(materials.texture, inkHex, strength) };
}

function deriveColours(theme: Theme, systemDark: boolean, materials: Materials | null, clamp: boolean): DerivedTheme {
  const dark = theme.scheme === "dark" || (theme.scheme === "system" && systemDark);
  const d = derive({
    look: theme.look,
    palette: theme.palette,
    appearance: dark ? "dark" : "light",
    accent: theme.accent,
    corners: theme.corners,
    density: theme.density,
    daylight: theme.daylight,
    clamp,
    materials,
  });
  const o = d.daylight ? undefined : dark ? theme.dark : theme.colors;
  if (!o || !Object.keys(o).length) return d;

  if (!clamp) {
    return {
      ...d,
      colors: {
        ...d.colors,
        ground: o.bg ?? d.colors.ground,
        surface: o.surface ?? d.colors.surface,
        ink: o.text ?? d.colors.ink,
        inkMuted: o.muted ?? d.colors.inkMuted,
        line: o.line ?? d.colors.line,
        accent: o.accent ?? d.colors.accent,
        danger: o.danger ?? d.colors.danger,
      },
    };
  }

  const canvas = dark ? BLACK_RGB : WHITE_RGB;

  // 1. Resolve ground and its actual luminance polarity (guarantees >= 4.58:1 exists towards anchorInk).
  const rawGround = o.bg ?? d.colors.ground;
  const parsedGround = parseColor(rawGround);
  const groundRgb = parsedGround
    ? (parsedGround.alpha < 1 ? compositeOver(parsedGround.rgb, parsedGround.alpha, canvas) : parsedGround.rgb)
    : parseColor(d.colors.ground)!.rgb;
  // a see-through ground is drawn as the colour it was measured as, so layers that stack it (body, bar) can't drift
  const ground = !parsedGround ? d.colors.ground : parsedGround.alpha < 1 ? rgbToHex(groundRgb) : rawGround;
  const groundIsDark = contrastRatio(WHITE_RGB, groundRgb) > contrastRatio(BLACK_RGB, groundRgb);
  const dir: "darker" | "lighter" = groundIsDark ? "lighter" : "darker";
  const anchorInk = groundIsDark ? WHITE_RGB : BLACK_RGB;

  // 2. Resolve surface; leave untouched unless it clashes with ground's polarity so no shared AA ink could exist.
  const rawSurface = o.surface ?? d.colors.surface;
  const parsedSurface = parseColor(rawSurface);
  let surfaceRgb = parsedSurface
    ? (parsedSurface.alpha < 1 ? compositeOver(parsedSurface.rgb, parsedSurface.alpha, groundRgb) : parsedSurface.rgb)
    : parseColor(d.colors.surface)!.rgb;
  let surface = !parsedSurface ? d.colors.surface : parsedSurface.alpha < 1 ? rgbToHex(surfaceRgb) : rawSurface;
  if (contrastRatio(anchorInk, surfaceRgb) < 4.5) {
    if (o.surface) {
      surfaceRgb = clampOklchContrast(rgbToOklch(surfaceRgb), [anchorInk], 4.5, groundIsDark ? "darker" : "lighter");
    } else {
      const gLch = rgbToOklch(groundRgb);
      const lifted = { l: Math.min(1, gLch.l + (groundIsDark ? 0.047 : 0.02)), c: gLch.c, h: gLch.h };
      surfaceRgb = clampOklchContrast(lifted, [anchorInk], 4.5, groundIsDark ? "darker" : "lighter");
    }
    surface = rgbToHex(surfaceRgb);
  }
  // a texture's marks are ground too (derive.ts `markedGround`)
  const marked = markedGround(materials, groundRgb, groundIsDark);
  const surfacePair = marked ? [groundRgb, surfaceRgb, marked] : [groundRgb, surfaceRgb];

  // Clamp a foreground color only when it fails minRatio against bgs; already-passing values stay verbatim.
  const clampFg = (
    override: string | undefined,
    fallback: string,
    bgs: readonly Rgb[],
    minRatio: number,
  ): { value: string; rgb: Rgb; parsed: ParsedColor } => {
    const raw = override ?? fallback;
    const parsed = parseColor(raw);
    if (parsed && bgs.every((bg) => contrastOver(parsed, bg) >= minRatio)) {
      const rgb = parsed.alpha < 1 ? compositeOver(parsed.rgb, parsed.alpha, bgs[0]) : parsed.rgb;
      return { value: raw, rgb, parsed };
    }
    const seed = parsed ? rgbToOklch(parsed.rgb) : rgbToOklch(parseColor(fallback)!.rgb);
    const clamped = clampOklchContrast(seed, bgs, minRatio, dir);
    return { value: rgbToHex(clamped), rgb: clamped, parsed: { rgb: clamped, alpha: 1 } };
  };

  // 3. Clamp text, muted, danger, accent (>= 4.5:1) and inkSubtle (>= 3.0:1) against ground & surface.
  const ink = clampFg(o.text, d.colors.ink, surfacePair, 4.5);
  const inkMuted = clampFg(o.muted, d.colors.inkMuted, surfacePair, 4.5);
  const danger = clampFg(o.danger, d.colors.danger, surfacePair, 4.5);
  const accent = clampFg(o.accent, d.colors.accent, surfacePair, 4.5);
  const inkSubtle = clampFg(undefined, d.colors.inkSubtle, surfacePair, 3.0);

  // 4. Keep tonal fill, raised surface, and recessed track compatible with ground/surface/ink (>= 4.5:1).
  const groundChanged = ground.trim().toLowerCase() !== d.colors.ground.toLowerCase();
  const surfaceChanged = surface.trim().toLowerCase() !== d.colors.surface.toLowerCase();
  const inkChanged = ink.value.trim().toLowerCase() !== d.colors.ink.toLowerCase();

  let fill = d.colors.fill;
  let fillRgb = parseColor(d.colors.fill)!.rgb;
  const fillPasses = (rgb: Rgb) => contrastOver(ink.parsed, rgb) >= 4.5 && contrastOver(inkMuted.parsed, rgb) >= 4.5;
  if (groundChanged || !fillPasses(fillRgb)) {
    const gLch = rgbToOklch(groundRgb);
    const tonalSeed = groundChanged
      ? { l: Math.max(0, Math.min(1, gLch.l + (groundIsDark ? 0.08 : -0.03))), c: gLch.c, h: gLch.h }
      : rgbToOklch(fillRgb);
    const candidate = quantizeRgb(oklchToRgb(tonalSeed)); // measured as the hex it is drawn as
    if (fillPasses(candidate)) {
      fillRgb = candidate;
    } else {
      const clampedFill = quantizeRgb(clampOklchContrast(tonalSeed, [ink.rgb, inkMuted.rgb], 4.5, groundIsDark ? "darker" : "lighter"));
      fillRgb = fillPasses(clampedFill) ? clampedFill : groundRgb;
    }
    fill = rgbToHex(fillRgb);
  }

  let surfaceRaised = d.colors.surfaceRaised;
  let surfaceRaisedRgb = parseColor(d.colors.surfaceRaised)!.rgb;
  const raisedPasses = (rgb: Rgb) => contrastOver(ink.parsed, rgb) >= 4.5;
  if (groundChanged || surfaceChanged || !raisedPasses(surfaceRaisedRgb)) {
    const sLch = rgbToOklch(surfaceRgb);
    const raisedSeed = { l: Math.max(0, Math.min(1, sLch.l + (groundIsDark ? 0.05 : 0.01))), c: sLch.c, h: sLch.h };
    const candidate = quantizeRgb(oklchToRgb(raisedSeed));
    if (raisedPasses(candidate)) {
      surfaceRaisedRgb = candidate;
    } else {
      const clampedRaised = quantizeRgb(clampOklchContrast(raisedSeed, [ink.rgb], 4.5, groundIsDark ? "darker" : "lighter"));
      surfaceRaisedRgb = raisedPasses(clampedRaised) ? clampedRaised : surfaceRgb;
    }
    surfaceRaised = rgbToHex(surfaceRaisedRgb);
  }

  // the segmented control's recessed track carries its unselected labels (inkMuted): held to the same >= 4.5:1 as fill,
  // and the fill itself when a track a step below the ground can't hold it
  let trackRgb = parseColor(d.colors.track)!.rgb;
  if (groundChanged) {
    const gLch = rgbToOklch(groundRgb);
    trackRgb = quantizeRgb(oklchToRgb({ l: Math.max(0, Math.min(1, gLch.l - (groundIsDark ? 0.03 : 0.04))), c: gLch.c, h: gLch.h }));
  }
  if (!fillPasses(trackRgb)) trackRgb = fillRgb;
  const track = rgbToHex(trackRgb);

  // 5. Keep solid accent (>= 3.0:1 against ground & surface) and onAccent (>= 4.5:1 against accentSolid).
  // `o.accent` overrides text accent (`--accent`) only; solid accent stays tied to `theme.accent` unless ground/surface
  // overrides push it below 3.0:1.
  let accentSolid = d.colors.accentSolid;
  let accentSolidRgb = parseColor(d.colors.accentSolid)!.rgb;
  const accentSolidChanged = !surfacePair.every((bg) => contrastRatio(accentSolidRgb, bg) >= 3.0);
  if (accentSolidChanged) {
    const solid = clampFg(undefined, d.colors.accentSolid, surfacePair, 3.0);
    accentSolid = solid.value;
    accentSolidRgb = solid.rgb;
  }

  let onAccent = d.colors.onAccent;
  const parsedOnAccent = parseColor(d.colors.onAccent);
  if (accentSolidChanged || !parsedOnAccent || contrastRatio(parsedOnAccent.rgb, accentSolidRgb) < 4.5) {
    const lightCand = { l: 0.99, c: 0.004, h: rgbToOklch(groundRgb).h };
    const darkCand = { l: 0.16, c: 0.010, h: rgbToOklch(ink.rgb).h };
    const lightRgb = oklchToRgb(lightCand);
    const darkRgb = oklchToRgb(darkCand);
    const useLight = contrastRatio(lightRgb, accentSolidRgb) >= contrastRatio(darkRgb, accentSolidRgb);
    const clampedOnAccent = clampOklchContrast(
      useLight ? lightCand : darkCand,
      [accentSolidRgb],
      4.5,
      useLight ? "lighter" : "darker",
    );
    onAccent = rgbToHex(clampedOnAccent);
    // a mid-tone solid can leave both inks short of 4.5:1: move the solid away from its ink, keeping 3:1 on the grounds
    if (contrastRatio(quantizeRgb(clampedOnAccent), accentSolidRgb) < 4.5) {
      const seed = rgbToOklch(accentSolidRgb);
      for (const [inkRgb, toward] of [[WHITE_RGB, "darker"], [BLACK_RGB, "lighter"]] as const) {
        const moved = quantizeRgb(clampOklchContrast(seed, [inkRgb], 4.5, toward));
        if (contrastRatio(inkRgb, moved) >= 4.5 && surfacePair.every((bg) => contrastRatio(moved, bg) >= 3.0)) {
          accentSolidRgb = moved;
          accentSolid = rgbToHex(moved);
          onAccent = rgbToHex(inkRgb);
          break;
        }
      }
    }
  }

  // 6. Keep accentFill wash and accentText (>= 4.5:1) consistent with overridden ground/text.
  let accentFill = d.colors.accentFill;
  let accentFillSolid = d.colors.accentFillSolid;
  let accentText = d.colors.accentText;
  if (groundChanged || inkChanged) {
    let washBase = parseColor(d.colors.accentFill)?.rgb ?? accent.rgb;
    const washAlpha = d.colors.accentFillAlpha;
    let washSolidRgb = compositeOver(washBase, washAlpha, groundRgb);
    if (contrastRatio(anchorInk, washSolidRgb) < 4.5) {
      washBase = clampOklchContrast(rgbToOklch(washBase), [anchorInk], 4.5, groundIsDark ? "darker" : "lighter");
      washSolidRgb = compositeOver(washBase, washAlpha, groundRgb);
      accentFill = rgbaString(washBase, washAlpha);
    }
    const parsedAccentText = parseColor(d.colors.accentText);
    if (!parsedAccentText || ![washSolidRgb, groundRgb].every((bg) => contrastOver(parsedAccentText, bg) >= 4.5)) {
      // on a mid-tone ground even black or white may miss 4.5:1 on the wash: thin the wash towards the ground
      // (which always carries an AA ink) until the clamped text reads on both
      const reads = (wash: Rgb) => clampFg(undefined, ink.value, [quantizeRgb(wash), groundRgb], 4.5);
      let text = reads(washSolidRgb);
      for (let a = washAlpha; !(contrastRatio(text.rgb, quantizeRgb(washSolidRgb)) >= 4.5) && a > 0; ) {
        a = a < 0.01 ? 0 : Number((a * 0.75).toFixed(3));
        washSolidRgb = compositeOver(washBase, a, groundRgb);
        accentFill = rgbaString(washBase, a);
        text = reads(washSolidRgb);
      }
      accentText = text.value;
    }
    accentFillSolid = rgbToHex(washSolidRgb);
  }

  // 6b. Keep semantic status inks & soft fills (>= 4.5:1 on ground, surface, and their own fill) consistent with overrides.
  const fitStatus = (
    fgInit: { value: string; rgb: Rgb; parsed: ParsedColor },
    rawFill: string,
    rawFillSolid: string,
    preserveFg: boolean,
  ): { fg: string; fill: string; fillSolid: string } => {
    const parsedFill = parseColor(rawFill);
    const baseRgb = parsedFill?.rgb ?? fgInit.rgb;
    let alpha = parsedFill?.alpha ?? (groundIsDark ? 0.18 : 0.13);
    let solidRgb = parseColor(rawFillSolid)?.rgb ?? compositeOver(baseRgb, alpha, groundRgb);
    let fg = fgInit;
    let fillOut = rawFill;
    const needsCheck = groundChanged || surfaceChanged || !preserveFg || contrastOver(fg.parsed, solidRgb) < 4.5;
    if (needsCheck) {
      solidRgb = compositeOver(baseRgb, alpha, groundRgb);
      if (!preserveFg) {
        fg = clampFg(undefined, fg.value, [groundRgb, surfaceRgb, solidRgb], 4.5);
      }
      // Thin the wash towards ground if the chosen/clamped fg misses 4.5:1 on the composited wash (e.g. mid-tone ground)
      for (let a = alpha; !(contrastOver(fg.parsed, solidRgb) >= 4.5) && a > 0; ) {
        a = a < 0.01 ? 0 : Number((a * 0.75).toFixed(3));
        solidRgb = compositeOver(baseRgb, a, groundRgb);
        fillOut = rgbaString(baseRgb, a);
        if (!preserveFg) fg = clampFg(undefined, fg.value, [groundRgb, surfaceRgb, solidRgb], 4.5);
      }
    }
    return { fg: fg.value, fill: fillOut, fillSolid: rgbToHex(solidRgb) };
  };

  const dangerFit = fitStatus(danger, d.colors.dangerFill, d.colors.dangerFillSolid, !!o.danger);
  const successInit = clampFg(undefined, d.colors.success, surfacePair, 4.5);
  const successFit = fitStatus(successInit, d.colors.successFill, d.colors.successFillSolid, false);
  const warningInit = clampFg(undefined, d.colors.warning, surfacePair, 4.5);
  const warningFit = fitStatus(warningInit, d.colors.warningFill, d.colors.warningFillSolid, false);
  const infoInit = clampFg(undefined, d.colors.info, surfacePair, 4.5);
  const infoFit = fitStatus(infoInit, d.colors.infoFill, d.colors.infoFillSolid, false);

  // 7. Keep ink-derived borders and hover tint consistent with overridden ground/surface/text (>= 3.0:1).
  let line = o.line ?? d.colors.line;
  let tint = d.colors.tint;
  let lineStrong = d.colors.lineStrong;
  let lineStrongAlpha = d.colors.lineStrongAlpha;
  let lineStrongOnGround = d.colors.lineStrongOnGround;
  let lineStrongOnSurface = d.colors.lineStrongOnSurface;
  if (groundChanged || surfaceChanged || inkChanged) {
    if (!o.line) line = rgbaString(ink.rgb, d.colors.lineAlpha);
    tint = rgbaString(ink.rgb, d.colors.tintAlpha);
    lineStrongAlpha = clampInkAlphaContrast(ink.rgb, d.colors.lineStrongAlpha, surfacePair, 3.0);
    lineStrong = rgbaString(ink.rgb, lineStrongAlpha);
    lineStrongOnGround = rgbToHex(compositeOver(ink.rgb, lineStrongAlpha, groundRgb));
    lineStrongOnSurface = rgbToHex(compositeOver(ink.rgb, lineStrongAlpha, surfaceRgb));
  }

  const colors = {
    ...d.colors,
    ground,
    surface,
    surfaceRaised,
    fill,
    track,
    tint,
    accentFill,
    accentFillSolid,
    ink: ink.value,
    inkMuted: inkMuted.value,
    inkSubtle: inkSubtle.value,
    accent: accent.value,
    accentSolid,
    onAccent,
    accentText,
    danger: dangerFit.fg,
    dangerFill: dangerFit.fill,
    dangerFillSolid: dangerFit.fillSolid,
    success: successFit.fg,
    successFill: successFit.fill,
    successFillSolid: successFit.fillSolid,
    warning: warningFit.fg,
    warningFill: warningFit.fill,
    warningFillSolid: warningFit.fillSolid,
    info: infoFit.fg,
    infoFill: infoFit.fill,
    infoFillSolid: infoFit.fillSolid,
    line,
    lineStrong,
    lineStrongAlpha,
    lineStrongOnGround,
    lineStrongOnSurface,
  };

  return {
    ...d,
    colors,
    surfaces: {
      ...d.surfaces,
      cardBorder: colors.line,
      segTrack: colors.track,
      segActiveBg: groundIsDark ? colors.surfaceRaised : colors.surface,
      segActiveInk: colors.ink,
      barBg: rgbaString(surfaceRgb, groundIsDark ? 0.84 : 0.88),
      currentBg: colors.accentFill,
      currentInk: colors.accentText,
      tagWantsBg: colors.accentFill,
      tagWantsInk: colors.accent,
      bubbleMine: colors.accentFill,
      bubbleMineInk: colors.accentText,
      bubbleTheirs: colors.fill,
      bubbleTheirsInk: colors.ink,
    },
  };
}

/** Whether a drawn ground is nearer black than white (null when it doesn't parse). */
const groundIsDarkHex = (ground: string): boolean | null => {
  const g = parseColor(ground)?.rgb;
  return g ? contrastRatio(WHITE_RGB, g) > contrastRatio(BLACK_RGB, g) : null;
};

/** The theme as applied, for a device in dark mode or not. All color, surface, corner, and Daylight values are
 *  derived by OKLCH `derive()`; a record's explicit colour overrides win over the derived ones. */
export function tokensOf(theme: Theme, systemDark: boolean, hour: Hour = "midday"): Tokens {
  const dark = theme.scheme === "dark" || (theme.scheme === "system" && systemDark);
  const d = deriveFromTheme(theme, systemDark);
  const ground = d.colors.ground;
  const surface = d.colors.surface;
  const ink = d.colors.ink;
  const inkMuted = d.colors.inkMuted;
  const line = d.colors.line;
  const accent = d.colors.accent;
  const danger = d.colors.danger;

  return {
    // OKLCH surface ladder & ink (+ public kit aliases bg/text/muted/primary/on-primary)
    "ground": ground,
    "bg": ground,
    "surface": surface,
    "surface-raised": d.colors.surfaceRaised,
    "fill": d.colors.fill,
    "track": d.colors.track,
    "tint": d.colors.tint,
    "accent-fill": d.colors.accentFill,
    "ink": ink,
    "text": ink,
    "ink-muted": inkMuted,
    "muted": inkMuted,
    "ink-subtle": d.colors.inkSubtle,
    "accent": accent,
    "accent-solid": d.colors.accentSolid,
    "primary": d.colors.accentSolid,
    "on-accent": d.colors.onAccent,
    "on-primary": d.colors.onAccent,
    "accent-text": d.colors.accentText,
    "danger": danger,
    "danger-fill": d.colors.dangerFill,
    "success": d.colors.success,
    "success-fill": d.colors.successFill,
    "warning": d.colors.warning,
    "warning-fill": d.colors.warningFill,
    "info": d.colors.info,
    "info-fill": d.colors.infoFill,
    "line": line,
    "line-strong": d.colors.lineStrong,

    // Daylight-collapsing surface & messaging bubble tokens
    "field-border": d.surfaces.fieldBorder,
    "card-border": d.surfaces.cardBorder,
    "seg-track": d.surfaces.segTrack,
    "seg-active-bg": d.surfaces.segActiveBg,
    "seg-active-ink": d.surfaces.segActiveInk,
    "bar-bg": d.surfaces.barBg,
    "current-bg": d.surfaces.currentBg,
    "current-ink": d.surfaces.currentInk,
    "meter-border": d.surfaces.meterBorder,
    "tag-wants-bg": d.surfaces.tagWantsBg,
    "tag-wants-ink": d.surfaces.tagWantsInk,
    "bubble-mine": d.surfaces.bubbleMine,
    "bubble-mine-ink": d.surfaces.bubbleMineInk,
    "bubble-theirs": d.surfaces.bubbleTheirs,
    "bubble-theirs-ink": d.surfaces.bubbleTheirsInk,
    "bubble-border": d.surfaces.bubbleBorder,

    // Corners, borders, elevation & layout
    // v1 meaning kept for applets: the density's corner (8–12px), never the pill a Round control is
    "radius": d.density.radius,
    "radius-control": d.corners.control,
    "radius-input": d.corners.input,
    "radius-card": d.corners.card,
    "radius-pill": d.corners.pill,
    "radius-seg": d.corners.segOuter,
    "radius-seg-inner": d.corners.segInner,
    "border-w": d.borderWidth,
    "divider-w": d.dividerWidth,
    "shadow-card": d.shadowCard,
    "shadow-sheet": d.shadowSheet,
    "shadow-seg": d.shadowSegment,
    "title-weight": d.titleWeight,
    "measure": d.measure,

    // v1 style tokens, from today's values (LEGACY_KEYS)
    "card-fill": surface,
    "field-fill": d.colors.fill,
    "entry-fill": d.colors.fill,
    "button-fill": surface,
    "label-ink": inkMuted,
    "line-head": `${d.dividerWidth} solid ${line}`,
    "line-row": `${d.dividerWidth} solid ${line}`,
    "line-card": `${d.borderWidth} solid ${d.surfaces.cardBorder}`,
    "line-quote": `3px solid ${accent}`,
    "field-line": `${d.borderWidth} solid ${d.surfaces.fieldBorder}`,
    "entry-line": `${d.borderWidth} solid ${d.surfaces.fieldBorder}`,
    "button-line": `${d.borderWidth} solid ${d.colors.lineStrong}`,
    "card-edges": d.borderWidth,
    "field-edges": d.borderWidth,
    "field-pad": "9px 12px",
    "radius-field": d.corners.input,
    "radius-entry": d.corners.input,
    "radius-button": d.corners.control,
    ...labelTokens(theme),
    "sky-top": ground,
    "sky-mid": ground,
    "sky-foot": ground,

    // Density & fonts
    "pad": d.density.pad,
    "gap": d.density.gap,
    "size": d.density.size,
    "leading": d.density.leading,
    ...theme.fonts,

    // Materials (materials.ts): the type scale's steps, the motion times and curve, the ground's image and texture
    ...materialTokens(theme, d),

    // Metadata
    // the ground as drawn decides, as for the clamp: a dark `bg` under a light scheme is a dark page to the
    // browser's own controls and to an applet's light-dark()
    scheme: (groundIsDarkHex(ground) ?? dark) ? "dark" : "light",
    density: theme.density,
    corners: theme.corners,
    motion: d.daylight ? "still" : theme.motion,
    // an applet of before T-589 knew Daylight as a look: it still reads so (Paper or Ink is `theme.look` in the record)
    look: d.daylight ? "daylight" : theme.look,
    daylight: d.daylight ? "true" : "false",
    hour,
  };
}

/** Label typography tokens derived from `materials.type.label`; unset or `plain` equals today's defaults byte-for-byte. */
function labelTokens(theme: Theme): { "label-transform": string; "label-caps": string; "label-track": string } {
  const style = labelStyleOf(materialsOf(theme.materials)?.type?.label);
  if (style === "caps") return { "label-transform": "uppercase", "label-caps": "normal", "label-track": "0.08em" };
  if (style === "small-caps") return { "label-transform": "none", "label-caps": "all-small-caps", "label-track": "0.06em" };
  return { "label-transform": "none", "label-caps": "normal", "label-track": "0.01em" };
}

/** The tokens of a theme's materials, each today's value where the theme gives none. Daylight keeps the type scale
 *  (shape and type follow the look, as the corners dial does) and draws no ground image or texture (derive). */
function materialTokens(theme: Theme, d: DerivedTheme): Record<(typeof MATERIAL_KEYS)[number], string> {
  const parsed = materialsOf(theme.materials);
  const m = d.daylight ? null : parsed;
  const ratio = scaleOf(parsed?.type?.scale);
  const steps = ratio === null ? null : typeScaleOf(ratio);
  const k = (step: TypeStep) => steps?.[step] ?? String(TYPE_SCALE[step]);
  const ms = (v: unknown, fallback: string) => { const n = msOf(v); return n === null ? fallback : `${n}ms`; };
  const ease = easeOf(m?.motion?.ease);
  return {
    "k-display": k("display"), "k-title": k("title"), "k-head": k("head"), "k-lead": k("lead"),
    "k-body": k("body"), "k-small": k("small"), "k-label": k("label"),
    "title-track": titleTrackOf(parsed?.type?.titleTrack) ?? "-0.02em",
    "m-quick": ms(m?.motion?.quick, MOTION["t-quick"]),
    "m-state": ms(m?.motion?.state, MOTION["t-state"]),
    "m-sheet": ms(m?.motion?.sheet, MOTION["t-sheet"]),
    "m-ease": ease ? `cubic-bezier(${ease.join(", ")})` : MOTION["ease-out"],
    "ground-image": d.groundImage,
    "texture": d.texture,
  };
}

/** The type scale: every text size the app and applets use, a step each, as a multiple of `--size`. A theme's
 *  `materials.type.scale` sets the multiples (`--k-<step>`); unset, they are these. */
export const TYPE_SCALE = { display: 2.6, title: 2, head: 1.35, lead: 1.12, body: 1, small: 0.875, label: 0.75 } as const;
export type TypeStep = keyof typeof TYPE_SCALE;
/** One step as CSS: the theme's multiple, else today's. */
export const typeStepCss = (k: TypeStep) => `calc(var(--size) * var(--k-${k}, ${TYPE_SCALE[k]}))`;
export const TYPE_SCALE_CSS = (Object.keys(TYPE_SCALE) as TypeStep[]).map((k) => `--fs-${k}:${typeStepCss(k)};`).join("");

/** The rhythm: every space is one of six steps (`--s1` to `--s6`, 4 to 32 px), and `--row` is minimum tappable row height. */
export const SPACE = { s1: 4, s2: 8, s3: 12, s4: 16, s5: 24, s6: 32 } as const;
export const SPACE_CSS = (Object.entries(SPACE) as [string, number][]).map(([k, v]) => `--${k}:${v}px;`).join("") + "--row:calc(var(--size) * 3.5);";

/**
 * Motion: three curves and four timing tokens (`t-instant`, `t-quick`, `t-state`, `t-sheet`).
 *   ease-out     arriving or leaving: fast at first, settling smoothly
 *   ease-in-out  moving from one place on screen to another
 *   ease-drawer  a sheet rising from the foot of the screen, and going back
 *   t-instant    0ms — immediate press highlights and direct manipulation
 *   t-quick      150ms — button press scale, hover and compact indicator transitions
 *   t-state      200ms — parts arriving, state changes, page slide (within 250ms)
 *   t-sheet      300ms — drawers, sheets, and toasts
 *   shift        18px — page slide distance (0px when still)
 * Compatibility aliases (`--t-press`, `--t-step`, `--t-swap`, `--t-page`, `--t-turn`) stay wired to these four
 * so existing user applets keep moving (and stilling) cleanly.
 */
export const MOTION = {
  "ease-out": "cubic-bezier(0.23, 1, 0.32, 1)",
  "ease-in-out": "cubic-bezier(0.77, 0, 0.175, 1)",
  "ease-drawer": "cubic-bezier(0.32, 0.72, 0, 1)",
  "t-instant": "0ms",
  "t-quick": "150ms",
  "t-state": "200ms",
  "t-sheet": "300ms",
  "shift": "18px",
} as const;

const LEGACY_MOTION_ALIASES = "--t-press:var(--t-quick);--t-step:40ms;--t-swap:var(--t-quick);--t-page:var(--t-state);--t-turn:var(--t-state);";
const TIMES = (Object.keys(MOTION) as (keyof typeof MOTION)[]).filter((k) => k.startsWith("t-"));
/** The times and the curve a theme's materials may set (`--m-quick` …), each read with today's value as its fallback. */
const THEMED_MOTION: Partial<Record<keyof typeof MOTION, string>> = { "t-quick": "m-quick", "t-state": "m-state", "t-sheet": "m-sheet", "ease-out": "m-ease" };
const STILL = TIMES.map((k) => `--${k}:0ms;`).join("") + "--t-step:0ms;--shift:0px;";
/** Still on a safe surface too: it moves by the built-in times (`--safe-t-*`, styles.css), 0 under the same four asks. */
const SAFE_STILL = TIMES.map((k) => `--safe-${k}:0ms;`).join("");

/** Motion CSS: canonical 4 timing tokens + curves + compatibility aliases, zeroed when reduced-motion, e-ink, still, or
 *  Daylight. A theme's materials reach the times through `--m-*`, and the still rules come after and set the times
 *  themselves, so no theme undoes still. The built-in times and curve, as `--safe-*`, are what a safe surface moves by. */
export const MOTION_CSS = `:root{${(Object.entries(MOTION) as [keyof typeof MOTION, string][]).map(([k, v]) => `--${k}:${THEMED_MOTION[k] ? `var(--${THEMED_MOTION[k]}, ${v})` : v};`).join("")}${LEGACY_MOTION_ALIASES}`
  + `${TIMES.map((k) => `--safe-${k}:${MOTION[k]};`).join("")}--safe-ease-out:${MOTION["ease-out"]};}`
  + `@media (prefers-reduced-motion: reduce),(update: slow){:root{${STILL}}}`
  + `:root[data-motion="still"],:root[data-daylight="true"]{${STILL}}`
  + `@media (prefers-reduced-motion: reduce),(update: slow){:root{${SAFE_STILL}}}`
  + `:root[data-motion="still"],:root[data-daylight="true"]{${SAFE_STILL}}`;


/** The tokens as CSS declarations for `:root` (values already validated/derived), plus type scale, rhythm, compat aliases, and motion. */
export const cssOf = (t: Tokens): string =>
  `:root{${TOKEN_KEYS.map((k) => `--${k}:${t[k]};`).join("")}${TYPE_SCALE_CSS}${SPACE_CSS}color-scheme:${t.scheme};}`
  + `${MOTION_CSS}${t.motion === "still" || t.daylight === "true" ? `:root:not([data-motion="flowing"]){${STILL}}` : ""}`;

/** The record written into the home vault ("Make this look mine" or a Settings change): clean v2 dials without v1 token bloat. */
export function recordOf(theme: Theme): Record<string, unknown> {
  const out: Record<string, unknown> = {
    look: theme.look,
    ...(theme.palette && theme.palette !== theme.look ? { palette: theme.palette } : {}),
    scheme: theme.scheme,
    accent: theme.accent,
    corners: theme.corners,
    density: theme.density,
    motion: theme.motion,
    daylight: theme.daylight,
    fonts: { ...theme.fonts },
  };
  if (theme.colors && Object.keys(theme.colors).length) out.colors = { ...theme.colors };
  if (theme.dark && Object.keys(theme.dark).length) out.dark = { ...theme.dark };
  if (theme.materials && Object.keys(theme.materials).length) out.materials = structuredClone(theme.materials);
  return out;
}

/** Upgrade a raw vault theme record to v2 form on write, keeping every choice. What this version doesn't read (a v1
 *  record's `tokens`, a key of the person's or their agent's own) stays in the note as it was: ignored here, but never
 *  deleted by a tap in Settings, so an older Parachute reading the same note still finds it. `materials` stays as the
 *  note has it, whole: a later version's material (a face, a label style) is kept for it, and a value this one can't
 *  read is still ignored on reading. */
export function withTodays(raw: Record<string, unknown>): Record<string, unknown> {
  const { colors: _c, dark: _d, ...rest } = raw;
  const today = recordOf(fromV1(raw));
  const out = { ...rest, ...today };
  // a palette this version knows and dropped (an older app changed `look`: look wins) goes; one it doesn't know stays
  // (a name only: anything else is dropped as before)
  if (!Object.hasOwn(today, "palette") && (typeof raw.palette !== "string" || !/^[a-z][a-z-]{0,31}$/.test(raw.palette.trim().toLowerCase())
    || (PALETTE_NAMES as readonly string[]).includes(raw.palette.trim().toLowerCase()))) delete out.palette;
  if (Object.hasOwn(raw, "materials")) out.materials = raw.materials;
  return out;
}

/** Set one material (a Settings dial: Depth, Texture), or clear it with `undefined`; the record's other materials, and
 *  what this version doesn't read among them, stay. */
export function withMaterial<K extends keyof Materials>(raw: Record<string, unknown>, key: K, value: Materials[K] | undefined): Record<string, unknown> {
  const out = withTodays(raw);
  const was = plain(out.materials) ? { ...out.materials } : {};
  if (value === undefined) delete was[key]; else was[key] = structuredClone(value);
  if (key === "texture" && (value === undefined || value === "none")) delete was.textureStrength;
  if (Object.keys(was).length) out.materials = was; else delete out.materials;
  return out;
}

/** Switch look while preserving all other user choices (accent, scheme, corners, density, motion, custom colors). */
export function withLook(raw: Record<string, unknown>, look: LookName): Record<string, unknown> {
  const out = withTodays(raw);
  delete out.palette;
  return { ...out, look };
}

/** Choose an accent: it is the accent everywhere, so an accent colour the record set by hand (`colors.accent`,
 *  `dark.accent`, kept from v1) goes, or the dial would say one colour and the app draw another. */
export function withAccent(raw: Record<string, unknown>, accent: string): Record<string, unknown> {
  const out: Record<string, unknown> = { ...withTodays(raw), accent };
  for (const which of ["colors", "dark"] as const) {
    const p = out[which];
    if (!plain(p) || !("accent" in p)) continue;
    const { accent: _a, ...others } = p;
    if (Object.keys(others).length) out[which] = others; else delete out[which];
  }
  return out;
}
