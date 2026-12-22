// Five bundled Looks (Fable §4.1): Paper, Ink, Studio, Gallery and Broadsheet.
// Each Look is a whole values-only recipe (palette family, accent, corners, density, font stacks and materials):
// no stylesheet, guaranteed to hold in the shell, in Daylight, and under WCAG AA contrast clamping.
// Each Look names its own bundled faces first (SIL OFL 1.1, Latin, in its lazy chunk `src/theme/fonts/<look>.ts`,
// loaded only when the Look is drawn or previewed), with the carried faces and system stacks behind them.
import {
  DEFAULT_THEME,
  PALETTE_NAMES,
  PALETTE_NEARER,
  recordOf,
  themeFrom,
  type PaletteName,
  type Scheme,
  type Theme,
} from "./theme";

export type BundledLook = {
  id: PaletteName;
  name: string;
  says: string;
  /** Nearer base `look` (`paper` or `ink`) written alongside `palette` for older-app compatibility (Fable §4.1). */
  nearer: "paper" | "ink";
  theme: Theme;
};

const MONO_STACK = `ui-monospace, "SF Mono", Menlo, Consolas, monospace`;
const PLEX_MONO_STACK = `"IBM Plex Mono", ${MONO_STACK}`;

const PAPER_THEME: Theme = structuredClone(DEFAULT_THEME);

const INK_THEME: Theme = {
  look: "ink",
  scheme: "system",
  accent: "slate",
  corners: "soft",
  density: "regular",
  motion: "flowing",
  daylight: false,
  fonts: {
    display: `"Inter", ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`,
    sans: `"Inter", ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`,
    serif: `"Source Serif 4", "Literata", "Literata fallback", ui-serif, Georgia, serif`,
    mono: PLEX_MONO_STACK,
  },
  materials: {
    radius: { control: "8px", input: "8px", card: "8px" },
    border: "1px",
    shadow: { card: "none", sheet: "none", seg: "none" },
    motion: { quick: 120, state: 160, sheet: 240 },
  },
};

const STUDIO_THEME: Theme = {
  look: "ink",
  palette: "studio",
  scheme: "system",
  accent: "graphite",
  corners: "sharp",
  density: "compact",
  motion: "flowing",
  daylight: false,
  fonts: {
    display: `"Space Grotesk", "Instrument Sans", "Instrument Sans fallback", ui-sans-serif, system-ui, sans-serif`,
    sans: `"IBM Plex Sans", "Instrument Sans", "Instrument Sans fallback", ui-sans-serif, system-ui, sans-serif`,
    serif: `ui-serif, Georgia, serif`,
    mono: PLEX_MONO_STACK,
  },
  materials: {
    radius: { control: "2px", input: "2px", card: "2px" },
    border: "1.5px",
    shadow: { card: "none", sheet: "none", seg: "none" },
    type: { titleWeight: 600, scale: 1.2, titleTrack: "-0.02em", label: "caps" },
    motion: { quick: 0, state: 80, sheet: 160 },
    texture: "grid",
    textureStrength: 0.04,
  },
};

const GALLERY_THEME: Theme = {
  look: "paper",
  palette: "gallery",
  scheme: "system",
  accent: "plum",
  corners: "round",
  density: "roomy",
  motion: "flowing",
  daylight: false,
  fonts: {
    display: `"Bricolage Grotesque", ui-rounded, "Instrument Sans", "Instrument Sans fallback", system-ui, sans-serif`,
    sans: `"Figtree", ui-sans-serif, -apple-system, "Segoe UI", Roboto, sans-serif`,
    serif: `"Source Serif 4", "Literata", "Literata fallback", ui-serif, Georgia, serif`,
    mono: MONO_STACK,
  },
  materials: {
    radius: { control: "12px", input: "12px", card: "20px" },
    border: "1px",
    shadow: {
      card: "0 1px 2px rgb(0 0 0 / 0.06), 0 12px 30px -14px rgb(0 0 0 / 0.24)",
      sheet: "0 -1px 0 rgb(0 0 0 / 0.06), 0 -20px 44px -20px rgb(0 0 0 / 0.34)",
      seg: "0 1px 3px rgb(0 0 0 / 0.12)",
    },
    type: { titleWeight: 600, scale: 1.22, titleTrack: "-0.015em", label: "plain" },
    motion: { quick: 180, state: 240, sheet: 340 },
  },
};

const BROADSHEET_THEME: Theme = {
  look: "paper",
  palette: "broadsheet",
  scheme: "system",
  accent: "ochre",
  corners: "sharp",
  density: "regular",
  motion: "flowing",
  daylight: false,
  fonts: {
    display: `"Instrument Serif", "Fraunces", "Fraunces fallback", ui-serif, Georgia, serif`,
    serif: `"Newsreader", "Literata", "Literata fallback", ui-serif, Georgia, serif`,
    sans: `"Instrument Sans", "Instrument Sans fallback", ui-sans-serif, system-ui, sans-serif`,
    mono: MONO_STACK,
  },
  materials: {
    radius: { control: "0px", input: "0px", card: "0px" },
    border: "2px",
    shadow: { card: "none", sheet: "none", seg: "none" },
    type: { titleWeight: 400, scale: 1.333, titleTrack: "-0.03em", label: "small-caps" },
    motion: { quick: 100, state: 140, sheet: 220 },
  },
};

export const BUNDLED_LOOKS: readonly BundledLook[] = [
  { id: "paper", name: "Paper", says: "Warm linen and espresso, with a faint lift.", nearer: PALETTE_NEARER.paper, theme: PAPER_THEME },
  { id: "ink", name: "Ink", says: "Cool stone, flat and exact.", nearer: PALETTE_NEARER.ink, theme: INK_THEME },
  { id: "studio", name: "Studio", says: "A drafting table: crisp, square, tracked caps.", nearer: PALETTE_NEARER.studio, theme: STUDIO_THEME },
  { id: "gallery", name: "Gallery", says: "Soft white cards afloat on pale grey.", nearer: PALETTE_NEARER.gallery, theme: GALLERY_THEME },
  { id: "broadsheet", name: "Broadsheet", says: "A printed page: big serif heads and crisp rules.", nearer: PALETTE_NEARER.broadsheet, theme: BROADSHEET_THEME },
] as const;

export const BUNDLED_LOOK_IDS: readonly PaletteName[] = PALETTE_NAMES;

/** Look up one of the five bundled Looks by id. */
export function bundledLook(id: PaletteName): BundledLook {
  return BUNDLED_LOOKS.find((l) => l.id === id) ?? BUNDLED_LOOKS[0];
}

/** Build the vault record object for a bundled Look, optionally keeping the person's current light/dark/system scheme. */
export function bundledLookRecord(id: PaletteName, scheme?: Scheme): Record<string, unknown> {
  const base = bundledLook(id).theme;
  return recordOf(scheme ? { ...base, scheme } : base);
}

/** Parse a bundled Look through `themeFrom` (identical to reading its record from a vault). */
export function themeOfLook(id: PaletteName, scheme?: Scheme): Theme {
  return themeFrom({ theme: bundledLookRecord(id, scheme) });
}

/** The active palette family of a parsed `Theme` (`paper` | `ink` | `studio` | `gallery` | `broadsheet`). */
export const paletteOf = (theme: Theme): PaletteName => theme.palette ?? theme.look;
