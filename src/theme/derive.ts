// Pure OKLCH design-system token derivation with automatic WCAG 2.1 contrast clamping.
// One pure `derive()` function replaces 32 hand-tuned STYLE_TOKENS with semantic dials:
//   Look (paper | ink) × Appearance (light | dark | daylight) × Accent (preset or hex)
//   × Corners (sharp | soft | round, 10px default) × Density (compact | regular | roomy).
// Zero external dependencies; all color math is exact Björn Ottosson OKLab/OKLCH + sRGB gamut mapping.
// Materials (materials.ts) take the place of a dial's value where a record gives one: corners, borders, shadows and
// the title's weight here; the ground's image and texture after the colours are clamped (theme.ts deriveFromTheme).
import type { Materials } from "./materials";

export const LOOK_NAMES = ["paper", "ink"] as const;
export type LookName = (typeof LOOK_NAMES)[number];

/** The five palette families (Fable §4.1): Paper and Ink, plus Studio, Gallery and Broadsheet.
 *  `look` in the record stays `paper` or `ink` (each family's nearer base, `PALETTE_NEARER`) so older apps
 *  draw the nearer family and keep `palette` intact. */
export const PALETTE_NAMES = ["paper", "ink", "studio", "gallery", "broadsheet"] as const;
export type PaletteName = (typeof PALETTE_NAMES)[number];

export const PALETTE_NEARER: Record<PaletteName, LookName> = {
  paper: "paper",
  ink: "ink",
  studio: "ink",
  gallery: "paper",
  broadsheet: "paper",
};

export const APPEARANCES = ["light", "dark", "daylight"] as const;
export type Appearance = (typeof APPEARANCES)[number];

export const CORNERS = ["sharp", "soft", "round"] as const;
export type Corners = (typeof CORNERS)[number];

export const DENSITIES = ["compact", "regular", "roomy"] as const;
export type Density = (typeof DENSITIES)[number];

export const ACCENT_PRESETS = {
  terracotta: { label: "Terracotta", hex: "#bf4a2a", note: "Warm clay coral" },
  slate:      { label: "Slate",      hex: "#36627d", note: "Coastal blue-grey" },
  sage:       { label: "Sage",       hex: "#446b4b", note: "Forest moss green" },
  plum:       { label: "Plum",       hex: "#6d4575", note: "Muted damson violet" },
  ochre:      { label: "Ochre",      hex: "#946319", note: "Amber raw sienna" },
  graphite:   { label: "Graphite",   hex: "#474b52", note: "Quiet monochrome ink" },
} as const;

export type AccentPresetKey = keyof typeof ACCENT_PRESETS;
export const ACCENT_PRESET_KEYS = Object.keys(ACCENT_PRESETS) as AccentPresetKey[];
export const DEFAULT_ACCENT: AccentPresetKey = "terracotta";

export type Rgb = { r: number; g: number; b: number }; // 0..1 sRGB
export type ParsedColor = { rgb: Rgb; alpha: number };
export type Oklch = { l: number; c: number; h: number }; // l: 0..1, c: >=0, h: 0..360

export type DeriveInput = {
  look: LookName;
  /** Optional palette family (`paper` | `ink` | `studio` | `gallery` | `broadsheet`): overrides `look`'s surface anchors when set. */
  palette?: PaletteName;
  appearance: Appearance;
  /** Either one of the six AccentPresetKey names or a custom #rrggbb / #rgb hex color. */
  accent: AccentPresetKey | string;
  corners?: Corners;
  density?: Density;
  /** Convenience override: when true, activates Daylight e-paper mode regardless of appearance. */
  daylight?: boolean;
  /** Internal/testing switch (default true). Disabling proves contrast clamping is what guarantees WCAG AA. */
  clamp?: boolean;
  /** Values held to their grammars (materials.ts `materialsOf`): each wins over the dial it refines. Daylight keeps
   *  the shape and type ones (corners, title weight) and draws its own borders and no shadows. */
  materials?: Materials | null;
};

export type DensityScale = {
  pad: string;
  gap: string;
  radius: string;
  size: string;
  leading: string;
  rowMin: string;
};

export type CornerScale = {
  control: string;
  input: string;
  card: string;
  pill: string;
  segOuter: string;
  segInner: string;
};

export type DerivedColors = {
  ground: string;
  surface: string;
  surfaceRaised: string;
  fill: string;
  track: string;
  tint: string;
  tintAlpha: number;
  accentFill: string;
  accentFillAlpha: number;
  accentFillSolid: string; // composited preview over ground for contrast checks
  ink: string;
  inkMuted: string;
  inkSubtle: string;
  accent: string;
  accentSolid: string;
  onAccent: string;
  accentText: string;
  danger: string;
  dangerFill: string;
  dangerFillSolid: string;
  success: string;
  successFill: string;
  successFillSolid: string;
  warning: string;
  warningFill: string;
  warningFillSolid: string;
  info: string;
  infoFill: string;
  infoFillSolid: string;
  line: string;
  lineAlpha: number;
  lineStrong: string;
  lineStrongAlpha: number;
  lineStrongOnGround: string;
  lineStrongOnSurface: string;
};

/** Daylight-collapsing surface & messaging tokens computed purely inside derive() — zero per-component CSS hacks. */
export type DerivedSurfaces = {
  fieldBorder: string;
  cardBorder: string;
  segTrack: string;
  segActiveBg: string;
  segActiveInk: string;
  barBg: string;
  currentBg: string;
  currentInk: string;
  meterBorder: string;
  tagWantsBg: string;
  tagWantsInk: string;
  bubbleMine: string;
  bubbleMineInk: string;
  bubbleTheirs: string;
  bubbleTheirsInk: string;
  bubbleBorder: string;
};

export type DerivedTheme = {
  input: {
    look: LookName;
    appearance: Appearance;
    accentHex: string;
    accentPreset: AccentPresetKey | null;
    corners: Corners;
    density: Density;
    daylight: boolean;
    clamped: boolean;
  };
  colors: DerivedColors;
  surfaces: DerivedSurfaces;
  corners: CornerScale;
  density: DensityScale;
  borderWidth: string;
  dividerWidth: string;
  shadowCard: string;
  shadowSheet: string;
  shadowSegment: string;
  titleWeight: string;
  measure: string;
  /** The page's ground image (a clamped gradient) and texture, as CSS images: `none` unless materials give one. */
  groundImage: string;
  texture: string;
  daylight: boolean;
};

export type ContrastCheck = {
  name: string;
  kind: "text" | "control";
  min: number;
  ratio: number;
  pass: boolean;
  fg: string;
  bg: string;
};

// ── sRGB ↔ Linear ↔ OKLab ↔ OKLCH ──

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

export function toLinear(c: number): number {
  const v = clamp01(c);
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

export function fromLinear(c: number): number {
  const v = clamp01(c);
  return v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}

export function parseHex(hex: string): Rgb | null {
  const s = hex.trim();
  const m6 = /^#([0-9a-f]{6})$/i.exec(s);
  if (m6) {
    const n = parseInt(m6[1], 16);
    return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };
  }
  const m3 = /^#([0-9a-f]{3})$/i.exec(s);
  if (m3) {
    const [r, g, b] = m3[1].split("").map((ch) => parseInt(ch + ch, 16) / 255);
    return { r, g, b };
  }
  return null;
}

function parseAngle(tok: string): number | null {
  const m = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))(deg|turn|rad)?$/i.exec(tok);
  if (!m) return null;
  const v = Number(m[1]);
  if (!Number.isFinite(v)) return null;
  const u = (m[2] ?? "deg").toLowerCase();
  return u === "turn" ? v * 360 : u === "rad" ? (v * 180) / Math.PI : v;
}

function parseNum(tok: string): { value: number; pct: boolean } | null {
  const m = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))(%?)$/.exec(tok);
  if (!m) return null;
  const value = Number(m[1]);
  if (!Number.isFinite(value)) return null;
  return { value, pct: m[2] === "%" };
}

function parseAlpha(tok: string): number | null {
  const n = parseNum(tok);
  if (!n) return null;
  return clamp01(n.pct ? n.value / 100 : n.value);
}

/** Parse any CSS color accepted by `isColor()` (3/4/6/8-digit hex, rgb/rgba, hsl/hsla, oklch, oklab) into sRGB + alpha. */
export function parseColor(input: string): ParsedColor | null {
  const s = input.trim();
  const hex = parseHex(s);
  if (hex) return { rgb: hex, alpha: 1 };

  const m8 = /^#([0-9a-f]{8})$/i.exec(s);
  if (m8) {
    const n = parseInt(m8[1], 16);
    return {
      rgb: { r: ((n >>> 24) & 255) / 255, g: ((n >>> 16) & 255) / 255, b: ((n >>> 8) & 255) / 255 },
      alpha: (n & 255) / 255,
    };
  }
  const m4 = /^#([0-9a-f]{4})$/i.exec(s);
  if (m4) {
    const [r, g, b, a] = m4[1].split("").map((ch) => parseInt(ch + ch, 16) / 255);
    return { rgb: { r, g, b }, alpha: a };
  }

  const fn = /^(rgba?|hsla?|oklch|oklab)\(([^)]+)\)$/i.exec(s);
  if (!fn) return null;
  const name = fn[1].toLowerCase();
  const body = fn[2].trim();
  let channels: string[];
  let alphaTok: string | null = null;
  const legacy = body.includes(",");
  if (legacy) {
    const parts = body.split(",").map((p) => p.trim());
    if (parts.length !== 3 && parts.length !== 4) return null;
    channels = parts.slice(0, 3);
    if (parts.length === 4) alphaTok = parts[3];
  } else {
    const slash = body.split("/");
    if (slash.length > 2) return null;
    channels = slash[0].trim().split(/[ \t]+/);
    if (channels.length !== 3) return null;
    if (slash.length === 2) alphaTok = slash[1].trim();
  }
  const alpha = alphaTok !== null ? parseAlpha(alphaTok) : 1;
  if (alpha === null) return null;

  if (name === "rgb" || name === "rgba") {
    const nums = channels.map(parseNum);
    if (nums.some((n) => !n)) return null;
    // the legacy comma form takes all numbers or all percentages; browsers drop a mix
    if (legacy && new Set(nums.map((n) => n!.pct)).size > 1) return null;
    const [r, g, b] = nums.map((n) => clamp01(n!.pct ? n!.value / 100 : n!.value / 255));
    return { rgb: quantizeRgb({ r, g, b }), alpha };
  }

  if (name === "hsl" || name === "hsla") {
    const hRaw = parseAngle(channels[0]);
    const sNum = parseNum(channels[1]);
    const lNum = parseNum(channels[2]);
    if (hRaw === null || !sNum || !lNum) return null;
    // the legacy comma form needs % on saturation and lightness; browsers drop `hsl(0, 0, 95)`
    if (legacy && (!sNum.pct || !lNum.pct)) return null;
    const h = ((hRaw % 360) + 360) % 360;
    const sat = clamp01(sNum.value / 100);
    const lig = clamp01(lNum.value / 100);
    const c = (1 - Math.abs(2 * lig - 1)) * sat;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = lig - c / 2;
    const [r1, g1, b1] =
      h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] :
      h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return { rgb: quantizeRgb({ r: r1 + m, g: g1 + m, b: b1 + m }), alpha };
  }

  if (name === "oklch") {
    const lNum = parseNum(channels[0]);
    const cNum = parseNum(channels[1]);
    const hRaw = parseAngle(channels[2]);
    if (!lNum || !cNum || hRaw === null) return null;
    const l = clamp01(lNum.pct ? lNum.value / 100 : lNum.value);
    const c = Math.max(0, cNum.pct ? (cNum.value / 100) * 0.4 : cNum.value);
    return { rgb: oklchToRgb({ l, c, h: hRaw }), alpha };
  }

  // oklab
  const lNum = parseNum(channels[0]);
  const aNum = parseNum(channels[1]);
  const bNum = parseNum(channels[2]);
  if (!lNum || !aNum || !bNum) return null;
  const l = clamp01(lNum.pct ? lNum.value / 100 : lNum.value);
  const a = aNum.pct ? (aNum.value / 100) * 0.4 : aNum.value;
  const b = bNum.pct ? (bNum.value / 100) * 0.4 : bNum.value;
  const c = Math.hypot(a, b);
  const h = c < 1e-6 ? 0 : (((Math.atan2(b, a) * 180) / Math.PI) + 360) % 360;
  return { rgb: oklchToRgb({ l, c, h }), alpha };
}

export function rgbToHex(rgb: Rgb): string {
  const byte = (v: number) => Math.round(clamp01(v) * 255).toString(16).padStart(2, "0");
  return `#${byte(rgb.r)}${byte(rgb.g)}${byte(rgb.b)}`;
}

export function quantizeRgb(rgb: Rgb): Rgb {
  return {
    r: Math.round(clamp01(rgb.r) * 255) / 255,
    g: Math.round(clamp01(rgb.g) * 255) / 255,
    b: Math.round(clamp01(rgb.b) * 255) / 255,
  };
}

export function rgbToOklch(rgb: Rgb): Oklch {
  const r = toLinear(rgb.r);
  const g = toLinear(rgb.g);
  const b = toLinear(rgb.b);

  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;

  const l_ = Math.cbrt(l);
  const m_ = Math.cbrt(m);
  const s_ = Math.cbrt(s);

  const L = 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_;
  const a = 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_;
  const bk = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_;

  const C = Math.hypot(a, bk);
  let H = (Math.atan2(bk, a) * 180) / Math.PI;
  if (H < 0) H += 360;
  return { l: clamp01(L), c: C, h: C < 1e-6 ? 0 : H };
}

function oklchToLinearRaw(l: number, c: number, h: number): Rgb {
  const rad = (h * Math.PI) / 180;
  const a = c * Math.cos(rad);
  const b = c * Math.sin(rad);

  const l_ = l + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = l - 0.0894841775 * a - 1.2914855480 * b;

  const ll = l_ * l_ * l_;
  const mm = m_ * m_ * m_;
  const ss = s_ * s_ * s_;

  return {
    r: +4.0767416621 * ll - 3.3077115913 * mm + 0.2309699292 * ss,
    g: -1.2684380046 * ll + 2.6097574011 * mm - 0.3413193965 * ss,
    b: -0.0041960863 * ll - 0.7034186147 * mm + 1.7076147010 * ss,
  };
}

const inGamut = (lin: Rgb) =>
  lin.r >= -1e-6 && lin.r <= 1 + 1e-6 &&
  lin.g >= -1e-6 && lin.g <= 1 + 1e-6 &&
  lin.b >= -1e-6 && lin.b <= 1 + 1e-6;

/** Gamut-mapped OKLCH → quantized 8-bit sRGB (binary-searches chroma at fixed L and H when outside sRGB). */
export function oklchToRgb(color: Oklch): Rgb {
  const l = clamp01(color.l);
  const c = Math.max(0, color.c);
  const h = ((color.h % 360) + 360) % 360;

  const direct = oklchToLinearRaw(l, c, h);
  if (inGamut(direct)) {
    return quantizeRgb({ r: fromLinear(direct.r), g: fromLinear(direct.g), b: fromLinear(direct.b) });
  }
  let lo = 0;
  let hi = c;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) * 0.5;
    if (inGamut(oklchToLinearRaw(l, mid, h))) lo = mid;
    else hi = mid;
  }
  const fitted = oklchToLinearRaw(l, lo, h);
  return quantizeRgb({ r: fromLinear(fitted.r), g: fromLinear(fitted.g), b: fromLinear(fitted.b) });
}

export function oklchToHex(color: Oklch): string {
  return rgbToHex(oklchToRgb(color));
}

// ── WCAG 2.1 luminance, alpha compositing & contrast clamping ──

export function relativeLuminance(rgb: Rgb): number {
  return 0.2126 * toLinear(rgb.r) + 0.7152 * toLinear(rgb.g) + 0.0722 * toLinear(rgb.b);
}

export function contrastRatio(a: Rgb, b: Rgb): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

export function contrastOver(fg: ParsedColor, bg: Rgb): number {
  const effectiveFg = fg.alpha < 1 ? compositeOver(fg.rgb, fg.alpha, bg) : fg.rgb;
  return contrastRatio(effectiveFg, bg);
}

export function hexContrast(a: string, b: string): number {
  const pa = parseColor(a);
  const pb = parseColor(b);
  if (!pa || !pb) return 0;
  return contrastOver(pa, pb.rgb);
}

/** A texture named with no strength is drawn at this, and none stronger than the most (materials.ts re-exports the
 *  one and ranges by the other; they live here, where the inks are clamped for them). */
export const TEXTURE_STRENGTH = 0.05;
export const TEXTURE_MAX = 0.12;

/** Where a texture is drawn on the ground, the colour under its strongest mark, taken as black (white on a dark
 *  ground) at the texture's strength: text on the ground is clamped to read there too. Null with no texture. */
export function markedGround(m: Materials | null | undefined, ground: Rgb, groundIsDark: boolean): Rgb | null {
  if (!m?.texture || m.texture === "none") return null;
  const a = Math.min(TEXTURE_MAX, Math.max(0, m.textureStrength ?? TEXTURE_STRENGTH));
  return a ? compositeOver(groundIsDark ? { r: 1, g: 1, b: 1 } : { r: 0, g: 0, b: 0 }, a, ground) : null;
}

export function compositeOver(fg: Rgb, alpha: number, bg: Rgb): Rgb {
  const a = clamp01(alpha);
  return quantizeRgb({
    r: fg.r * a + bg.r * (1 - a),
    g: fg.g * a + bg.g * (1 - a),
    b: fg.b * a + bg.b * (1 - a),
  });
}

export function rgbaString(rgb: Rgb, alpha: number): string {
  const r = Math.round(clamp01(rgb.r) * 255);
  const g = Math.round(clamp01(rgb.g) * 255);
  const b = Math.round(clamp01(rgb.b) * 255);
  const a = Number(clamp01(alpha).toFixed(3));
  return `rgb(${r} ${g} ${b} / ${a})`;
}

/**
 * Clamp an OKLCH foreground color so its quantized sRGB achieves >= `minRatio` against every background in `bgs`.
 * Moves lightness monotonically in `direction` ("darker" on light grounds, "lighter" on dark grounds), preserving
 * hue and maximum perceptual chroma while guaranteeing exact WCAG AA compliance.
 */
export function clampOklchContrast(
  fg: Oklch,
  bgs: readonly Rgb[],
  minRatio: number,
  direction: "darker" | "lighter",
): Rgb {
  const passes = (rgb: Rgb) => bgs.every((bg) => contrastRatio(rgb, bg) >= minRatio);
  const initial = oklchToRgb(fg);
  if (passes(initial)) return initial;

  const target = minRatio + 0.02;
  const passesTarget = (rgb: Rgb) => bgs.every((bg) => contrastRatio(rgb, bg) >= target);

  if (direction === "darker") {
    let lo = 0;
    let hi = clamp01(fg.l);
    if (!passes(oklchToRgb({ l: 0, c: fg.c, h: fg.h }))) {
      return { r: 0, g: 0, b: 0 };
    }
    for (let i = 0; i < 28; i++) {
      const mid = (lo + hi) * 0.5;
      if (passesTarget(oklchToRgb({ l: mid, c: fg.c, h: fg.h }))) lo = mid;
      else hi = mid;
    }
    const candidate = oklchToRgb({ l: lo, c: fg.c, h: fg.h });
    return passes(candidate) ? candidate : { r: 0, g: 0, b: 0 };
  }

  let lo = clamp01(fg.l);
  let hi = 1;
  if (!passes(oklchToRgb({ l: 1, c: fg.c, h: fg.h }))) {
    return { r: 1, g: 1, b: 1 };
  }
  for (let i = 0; i < 28; i++) {
    const mid = (lo + hi) * 0.5;
    if (passesTarget(oklchToRgb({ l: mid, c: fg.c, h: fg.h }))) hi = mid;
    else lo = mid;
  }
  const candidate = oklchToRgb({ l: hi, c: fg.c, h: fg.h });
  return passes(candidate) ? candidate : { r: 1, g: 1, b: 1 };
}

/** Find the lowest ink alpha >= `baseAlpha` whose composite over every background in `bgs` achieves >= `minRatio`. */
export function clampInkAlphaContrast(ink: Rgb, baseAlpha: number, bgs: readonly Rgb[], minRatio: number): number {
  // measured as drawn: the composite quantized to the hex the audit reads
  const passes = (a: number) => bgs.every((bg) => contrastRatio(quantizeRgb(compositeOver(ink, a, bg)), bg) >= minRatio);
  if (passes(baseAlpha)) return baseAlpha;
  let lo = baseAlpha;
  let hi = 1;
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) * 0.5;
    if (passes(mid)) hi = mid;
    else lo = mid;
  }
  // rounding to three places can land just short again (quantized contrast isn't monotonic in alpha): step up
  let a = Number(Math.min(1, Math.ceil(hi * 1000) / 1000).toFixed(3));
  while (a < 1 && !passes(a)) a = Number(Math.min(1, a + 0.001).toFixed(3));
  return a;
}

// ── Semantic scales ──

export const DENSITY_SCALES: Record<Density, DensityScale> = {
  compact: { pad: "12px", gap: "10px", radius: "8px",  size: "14px", leading: "1.42", rowMin: "48px" },
  regular: { pad: "16px", gap: "12px", radius: "10px", size: "15px", leading: "1.48", rowMin: "54px" },
  roomy:   { pad: "20px", gap: "16px", radius: "12px", size: "16px", leading: "1.55", rowMin: "60px" },
};

export const CORNER_SCALES: Record<Corners, CornerScale> = {
  sharp: { control: "4px",   input: "4px",  card: "6px",  pill: "999px", segOuter: "6px",   segInner: "4px"   },
  soft:  { control: "10px",  input: "10px", card: "14px", pill: "999px", segOuter: "10px",  segInner: "7px"   },
  round: { control: "999px", input: "14px", card: "18px", pill: "999px", segOuter: "999px", segInner: "999px" },
};

// Look surface anchors in OKLCH (paper = warm linen/espresso-obsidian; ink = crisp cool stone/slate-obsidian)
type LookPaletteSeed = {
  ground: Oklch;
  surface: Oklch;
  surfaceRaised: Oklch;
  fill: Oklch;
  track: Oklch;
  ink: Oklch;
  muted: Oklch;
  subtle: Oklch;
};
const LOOK_SEEDS: Record<PaletteName, { light: LookPaletteSeed; dark: LookPaletteSeed }> = {
  paper: {
    light: {
      ground:        { l: 0.955, c: 0.012, h: 82 },
      surface:       { l: 0.995, c: 0.004, h: 84 },
      surfaceRaised: { l: 1.000, c: 0.000, h: 84 },
      fill:          { l: 0.922, c: 0.013, h: 80 },
      track:         { l: 0.915, c: 0.013, h: 80 },
      ink:           { l: 0.235, c: 0.014, h: 58 },
      muted:         { l: 0.455, c: 0.015, h: 66 },
      subtle:        { l: 0.545, c: 0.014, h: 68 },
    },
    dark: {
      ground:        { l: 0.145, c: 0.006, h: 65 },
      surface:       { l: 0.205, c: 0.007, h: 65 },
      surfaceRaised: { l: 0.255, c: 0.008, h: 65 },
      fill:          { l: 0.238, c: 0.008, h: 65 },
      track:         { l: 0.115, c: 0.005, h: 65 },
      ink:           { l: 0.935, c: 0.010, h: 80 },
      muted:         { l: 0.755, c: 0.011, h: 76 },
      subtle:        { l: 0.640, c: 0.010, h: 72 },
    },
  },
  ink: {
    light: {
      ground:        { l: 0.960, c: 0.004, h: 255 },
      surface:       { l: 1.000, c: 0.000, h: 255 },
      surfaceRaised: { l: 1.000, c: 0.000, h: 255 },
      fill:          { l: 0.928, c: 0.005, h: 255 },
      track:         { l: 0.915, c: 0.005, h: 255 },
      ink:           { l: 0.205, c: 0.011, h: 255 },
      muted:         { l: 0.450, c: 0.012, h: 255 },
      subtle:        { l: 0.545, c: 0.010, h: 255 },
    },
    dark: {
      ground:        { l: 0.135, c: 0.006, h: 258 },
      surface:       { l: 0.205, c: 0.008, h: 258 },
      surfaceRaised: { l: 0.255, c: 0.009, h: 258 },
      fill:          { l: 0.238, c: 0.009, h: 258 },
      track:         { l: 0.115, c: 0.005, h: 258 },
      ink:           { l: 0.945, c: 0.005, h: 255 },
      muted:         { l: 0.760, c: 0.010, h: 255 },
      subtle:        { l: 0.635, c: 0.010, h: 255 },
    },
  },
  // Studio: crisp architectural drafting table — neutral cool-steel ground, deep charcoal dark
  studio: {
    light: {
      ground:        { l: 0.968, c: 0.003, h: 240 },
      surface:       { l: 0.998, c: 0.001, h: 240 },
      surfaceRaised: { l: 1.000, c: 0.000, h: 240 },
      fill:          { l: 0.935, c: 0.004, h: 240 },
      track:         { l: 0.918, c: 0.005, h: 240 },
      ink:           { l: 0.185, c: 0.010, h: 245 },
      muted:         { l: 0.440, c: 0.011, h: 245 },
      subtle:        { l: 0.535, c: 0.010, h: 245 },
    },
    dark: {
      ground:        { l: 0.130, c: 0.007, h: 248 },
      surface:       { l: 0.190, c: 0.009, h: 248 },
      surfaceRaised: { l: 0.240, c: 0.010, h: 248 },
      fill:          { l: 0.225, c: 0.009, h: 248 },
      track:         { l: 0.105, c: 0.006, h: 248 },
      ink:           { l: 0.945, c: 0.006, h: 240 },
      muted:         { l: 0.760, c: 0.010, h: 245 },
      subtle:        { l: 0.640, c: 0.010, h: 245 },
    },
  },
  // Gallery: soft white cards afloat on pale grey, matte museum graphite in dark
  gallery: {
    light: {
      ground:        { l: 0.942, c: 0.004, h: 95 },
      surface:       { l: 0.998, c: 0.001, h: 95 },
      surfaceRaised: { l: 1.000, c: 0.000, h: 95 },
      fill:          { l: 0.910, c: 0.005, h: 95 },
      track:         { l: 0.898, c: 0.005, h: 95 },
      ink:           { l: 0.215, c: 0.008, h: 90 },
      muted:         { l: 0.445, c: 0.009, h: 90 },
      subtle:        { l: 0.540, c: 0.008, h: 90 },
    },
    dark: {
      ground:        { l: 0.155, c: 0.004, h: 90 },
      surface:       { l: 0.222, c: 0.005, h: 90 },
      surfaceRaised: { l: 0.272, c: 0.006, h: 90 },
      fill:          { l: 0.250, c: 0.005, h: 90 },
      track:         { l: 0.125, c: 0.004, h: 90 },
      ink:           { l: 0.940, c: 0.005, h: 90 },
      muted:         { l: 0.755, c: 0.007, h: 90 },
      subtle:        { l: 0.645, c: 0.007, h: 90 },
    },
  },
  // Broadsheet: printed newsprint page — warm ivory ground, crisp ink, letterpress black in dark
  broadsheet: {
    light: {
      ground:        { l: 0.962, c: 0.014, h: 88 },
      surface:       { l: 0.986, c: 0.009, h: 88 },
      surfaceRaised: { l: 0.996, c: 0.005, h: 88 },
      fill:          { l: 0.928, c: 0.015, h: 86 },
      track:         { l: 0.916, c: 0.015, h: 86 },
      ink:           { l: 0.195, c: 0.012, h: 55 },
      muted:         { l: 0.435, c: 0.014, h: 64 },
      subtle:        { l: 0.530, c: 0.013, h: 66 },
    },
    dark: {
      ground:        { l: 0.132, c: 0.006, h: 60 },
      surface:       { l: 0.188, c: 0.007, h: 62 },
      surfaceRaised: { l: 0.236, c: 0.008, h: 62 },
      fill:          { l: 0.222, c: 0.008, h: 62 },
      track:         { l: 0.108, c: 0.005, h: 60 },
      ink:           { l: 0.942, c: 0.011, h: 85 },
      muted:         { l: 0.755, c: 0.012, h: 78 },
      subtle:        { l: 0.640, c: 0.011, h: 74 },
    },
  },
};

/** A dial's corners with a record's own laid over them: a control's corner moves the segmented control's with it. */
function cornersWith(base: CornerScale, r?: Materials["radius"]): CornerScale {
  if (!r) return base;
  const control = r.control === "pill" ? "999px" : r.control ?? base.control;
  const out: CornerScale = { ...base, control, input: r.input ?? base.input, card: r.card ?? base.card };
  if (r.control) {
    out.segOuter = control;
    out.segInner = control === "999px" ? "999px" : `${Number(Math.max(0, parseFloat(control) - 3).toFixed(2))}px`;
  }
  return out;
}

export function resolveAccent(accent: AccentPresetKey | string): { hex: string; preset: AccentPresetKey | null } {
  if (Object.hasOwn(ACCENT_PRESETS, accent)) {
    const key = accent as AccentPresetKey;
    return { hex: ACCENT_PRESETS[key].hex, preset: key };
  }
  const parsed = parseHex(accent);
  if (parsed) {
    const hex = rgbToHex(parsed);
    const matched = ACCENT_PRESET_KEYS.find((k) => ACCENT_PRESETS[k].hex === hex) ?? null;
    return { hex, preset: matched };
  }
  return { hex: ACCENT_PRESETS[DEFAULT_ACCENT].hex, preset: DEFAULT_ACCENT };
}

/**
 * Pure OKLCH design-system token derivation.
 * Computes the complete ink-relative surface ladder, accent roles, hairline/control borders,
 * Daylight surface collapse, corners, and density — with automatic WCAG 2.1 contrast clamping.
 */
export function derive(input: DeriveInput): DerivedTheme {
  const look: LookName = (LOOK_NAMES as readonly string[]).includes(input.look) ? input.look : "paper";
  const daylight = Boolean(input.daylight) || input.appearance === "daylight";
  const appearance: Appearance = daylight ? "daylight" : input.appearance === "dark" ? "dark" : "light";
  const cornersKey: Corners = input.corners && (CORNERS as readonly string[]).includes(input.corners) ? input.corners : "soft";
  const densityKey: Density = input.density && (DENSITIES as readonly string[]).includes(input.density) ? input.density : "regular";
  const clamp = input.clamp !== false;
  const resolved = resolveAccent(input.accent);

  const m = input.materials ?? null;
  const corners = cornersWith(CORNER_SCALES[cornersKey], m?.radius);
  const density = DENSITY_SCALES[densityKey];
  const titleWeight = m?.type?.titleWeight !== undefined ? String(m.type.titleWeight) : "500";

  // Daylight e-paper mode: collapses tonal fills to crisp 2px ink rules, high-contrast black-on-white inversion, 0ms motion.
  // Handled entirely in `derive()` so zero per-component Daylight CSS hacks are required.
  if (daylight) {
    // on a dark device it is white on black, as the Daylight look of v1 was (an older note's Daylight keeps its dark)
    const inverted = input.appearance === "dark";
    const white = inverted ? "#000000" : "#ffffff"; // the paper
    const black = inverted ? "#ffffff" : "#000000"; // the ink
    const colors: DerivedColors = {
      ground: white,
      surface: white,
      surfaceRaised: white,
      fill: white,
      track: white,
      tint: "transparent",
      tintAlpha: 0,
      accentFill: white,
      accentFillAlpha: 0,
      accentFillSolid: white,
      ink: black,
      inkMuted: inverted ? "#d9d9d9" : "#262626",
      inkSubtle: inverted ? "#bfbfbf" : "#404040",
      accent: black,
      accentSolid: black,
      onAccent: white,
      accentText: black,
      danger: black,
      dangerFill: white,
      dangerFillSolid: white,
      success: black,
      successFill: white,
      successFillSolid: white,
      warning: black,
      warningFill: white,
      warningFillSolid: white,
      info: black,
      infoFill: white,
      infoFillSolid: white,
      line: black,
      lineAlpha: 1,
      lineStrong: black,
      lineStrongAlpha: 1,
      lineStrongOnGround: black,
      lineStrongOnSurface: black,
    };
    const surfaces: DerivedSurfaces = {
      fieldBorder: black,
      cardBorder: black,
      segTrack: white,
      segActiveBg: black,
      segActiveInk: white,
      barBg: white,
      currentBg: black,
      currentInk: white,
      meterBorder: black,
      tagWantsBg: black,
      tagWantsInk: white,
      bubbleMine: black,
      bubbleMineInk: white,
      bubbleTheirs: white,
      bubbleTheirsInk: black,
      bubbleBorder: black,
    };
    return {
      input: {
        look,
        appearance,
        accentHex: resolved.hex,
        accentPreset: resolved.preset,
        corners: cornersKey,
        density: densityKey,
        daylight: true,
        clamped: clamp,
      },
      colors,
      surfaces,
      corners,
      density,
      borderWidth: "2px",
      dividerWidth: "1.5px",
      shadowCard: "none",
      shadowSheet: "none",
      shadowSegment: "none",
      titleWeight,
      measure: "760px",
      groundImage: "none",
      texture: "none",
      daylight: true,
    };
  }

  const isDark = appearance === "dark";
  const palette: PaletteName = input.palette && (PALETTE_NAMES as readonly string[]).includes(input.palette) ? input.palette : look;
  const seed = LOOK_SEEDS[palette][isDark ? "dark" : "light"];
  const dir: "darker" | "lighter" = isDark ? "lighter" : "darker";

  const groundRgb = oklchToRgb(seed.ground);
  const surfaceRgb = oklchToRgb(seed.surface);
  const surfaceRaisedRgb = oklchToRgb(seed.surfaceRaised);
  const fillRgb = oklchToRgb(seed.fill);
  const trackRgb = oklchToRgb(seed.track);
  // a texture's marks are ground too: what reads on the ground reads where one falls
  const marked = markedGround(m, groundRgb, isDark);
  const surfacePair = marked ? [groundRgb, surfaceRgb, marked] : [groundRgb, surfaceRgb];
  const allSurfaces = [...surfacePair, surfaceRaisedRgb, fillRgb, trackRgb];

  const inkRgb = clamp
    ? clampOklchContrast(seed.ink, allSurfaces, 4.5, dir)
    : oklchToRgb(seed.ink);
  const inkMutedRgb = clamp
    ? clampOklchContrast(seed.muted, allSurfaces, 4.5, dir)
    : oklchToRgb(seed.muted);
  const inkSubtleRgb = clamp
    ? clampOklchContrast(seed.subtle, surfacePair, 3.0, dir)
    : oklchToRgb(seed.subtle);

  // Derive accent roles in OKLCH from the chosen preset or custom hex
  const accentRaw = rgbToOklch(parseHex(resolved.hex)!);

  // In dark mode, lift dark accents slightly before clamping so dark hues (like slate or graphite) breathe nicely
  const accentForTextSeed: Oklch = isDark
    ? { l: Math.max(accentRaw.l, 0.72), c: Math.min(accentRaw.c, 0.14), h: accentRaw.h }
    : accentRaw;
  const accentRgb = clamp
    ? clampOklchContrast(accentForTextSeed, surfacePair, 4.5, dir)
    : oklchToRgb(accentRaw);

  // Solid accent for primary buttons / active controls: >= 3:1 against ground & surface, with >= 4.5:1 button text.
  // In dark mode, keep rich accents (terracotta/slate/sage/plum/graphite) at L≈0.52–0.56 with crisp white (#ffffff)
  // text; only flip to dark ink for genuinely bright yellow/ochre/light accents.
  const whiteRgb: Rgb = { r: 1, g: 1, b: 1 };
  const darkCandidate: Oklch = { l: 0.16, c: 0.010, h: seed.ink.h };
  const darkOnAccent = oklchToRgb(darkCandidate);
  const isBrightAccent = isDark && (
    accentRaw.l >= 0.72 ||
    (accentRaw.h >= 62 && accentRaw.h <= 112 && accentRaw.c >= 0.08 && accentRaw.l >= 0.54)
  );
  const accentSolidSeed: Oklch = isDark
    ? (isBrightAccent
        ? { l: Math.max(accentRaw.l, 0.72), c: Math.min(accentRaw.c, 0.16), h: accentRaw.h }
        : { l: Math.min(Math.max(accentRaw.l, 0.52), 0.56), c: Math.min(accentRaw.c, 0.16), h: accentRaw.h })
    : accentRaw;
  let accentSolidRgb = clamp
    ? clampOklchContrast(accentSolidSeed, surfacePair, 3.0, dir)
    : oklchToRgb(accentRaw);

  let onAccentRgb: Rgb;
  if (isDark && !isBrightAccent) {
    if (!clamp || contrastRatio(whiteRgb, accentSolidRgb) >= 4.5) {
      onAccentRgb = whiteRgb;
    } else {
      // Nudge rich dark-mode solid slightly darker if needed to hold crisp #ffffff >= 4.5:1 while keeping >= 3:1 on surfaces
      const nudged = clampOklchContrast(rgbToOklch(accentSolidRgb), [whiteRgb], 4.5, "darker");
      if (surfacePair.every((bg) => contrastRatio(nudged, bg) >= 3.0) && contrastRatio(whiteRgb, nudged) >= 4.5) {
        accentSolidRgb = nudged;
        onAccentRgb = whiteRgb;
      } else {
        onAccentRgb = clampOklchContrast(darkCandidate, [accentSolidRgb], 4.5, "darker");
      }
    }
  } else {
    const useLightOnAccent = contrastRatio(whiteRgb, accentSolidRgb) >= contrastRatio(darkOnAccent, accentSolidRgb);
    if (useLightOnAccent) {
      if (clamp && contrastRatio(whiteRgb, accentSolidRgb) < 4.5) {
        const nudged = clampOklchContrast(rgbToOklch(accentSolidRgb), [whiteRgb], 4.5, "darker");
        if (surfacePair.every((bg) => contrastRatio(nudged, bg) >= 3.0) && contrastRatio(whiteRgb, nudged) >= 4.5) {
          accentSolidRgb = nudged;
        }
      }
      onAccentRgb = whiteRgb;
    } else {
      onAccentRgb = clamp
        ? clampOklchContrast(darkCandidate, [accentSolidRgb], 4.5, "darker")
        : darkOnAccent;
    }
  }

  // Quiet accent wash (`--accent-fill`) for "yours" chat bubbles, active rows/badges, and callouts
  const accentFillAlpha = isDark ? 0.18 : 0.11;
  const accentFillBase = oklchToRgb({
    l: isDark ? 0.66 : 0.56,
    c: Math.min(accentRaw.c, 0.15),
    h: accentRaw.h,
  });
  const accentFillSolidRgb = compositeOver(accentFillBase, accentFillAlpha, groundRgb);
  const accentTextRgb = clamp
    ? clampOklchContrast(seed.ink, [accentFillSolidRgb, groundRgb], 4.5, dir)
    : inkRgb;

  // WCAG-AA-clamped semantic status palette (danger, success, warning, info + soft fills)
  const deriveStatus = (inkSeed: Oklch, fillSeed: Oklch, alpha: number) => {
    const fillBase = oklchToRgb(fillSeed);
    const fillOnGround = compositeOver(fillBase, alpha, groundRgb);
    const fillOnSurface = compositeOver(fillBase, alpha, surfaceRgb);
    const ink = clamp
      ? clampOklchContrast(inkSeed, [...surfacePair, fillOnGround, fillOnSurface], 4.5, dir)
      : oklchToRgb(inkSeed);
    return {
      ink: rgbToHex(ink),
      fill: rgbaString(fillBase, alpha),
      fillSolid: rgbToHex(fillOnGround),
    };
  };

  const dangerStatus = deriveStatus(
    isDark ? { l: 0.72, c: 0.145, h: 25 } : { l: 0.46, c: 0.165, h: 27 },
    isDark ? { l: 0.62, c: 0.15, h: 25 } : { l: 0.56, c: 0.15, h: 26 },
    isDark ? 0.18 : 0.12,
  );
  const successStatus = deriveStatus(
    isDark ? { l: 0.74, c: 0.135, h: 152 } : { l: 0.43, c: 0.125, h: 152 },
    isDark ? { l: 0.64, c: 0.13, h: 152 } : { l: 0.56, c: 0.12, h: 152 },
    isDark ? 0.18 : 0.13,
  );
  const warningStatus = deriveStatus(
    isDark ? { l: 0.78, c: 0.135, h: 76 } : { l: 0.44, c: 0.125, h: 68 },
    isDark ? { l: 0.70, c: 0.13, h: 76 } : { l: 0.68, c: 0.13, h: 76 },
    isDark ? 0.18 : 0.16,
  );
  const infoStatus = deriveStatus(
    isDark ? { l: 0.75, c: 0.125, h: 242 } : { l: 0.44, c: 0.125, h: 245 },
    isDark ? { l: 0.65, c: 0.12, h: 242 } : { l: 0.58, c: 0.12, h: 245 },
    isDark ? 0.18 : 0.13,
  );

  // Ink-alpha borders & hover tint
  const tintAlpha = isDark ? 0.08 : 0.05;
  const lineAlpha = isDark ? 0.14 : 0.11;
  const baseLineStrongAlpha = isDark ? 0.44 : 0.42;
  const lineStrongAlpha = clamp
    ? clampInkAlphaContrast(inkRgb, baseLineStrongAlpha, surfacePair, 3.0)
    : baseLineStrongAlpha;

  const lineStrongOnGround = compositeOver(inkRgb, lineStrongAlpha, groundRgb);
  const lineStrongOnSurface = compositeOver(inkRgb, lineStrongAlpha, surfaceRgb);

  const colors: DerivedColors = {
    ground: rgbToHex(groundRgb),
    surface: rgbToHex(surfaceRgb),
    surfaceRaised: rgbToHex(surfaceRaisedRgb),
    fill: rgbToHex(fillRgb),
    track: rgbToHex(trackRgb),
    tint: rgbaString(inkRgb, tintAlpha),
    tintAlpha,
    accentFill: rgbaString(accentFillBase, accentFillAlpha),
    accentFillAlpha,
    accentFillSolid: rgbToHex(accentFillSolidRgb),
    ink: rgbToHex(inkRgb),
    inkMuted: rgbToHex(inkMutedRgb),
    inkSubtle: rgbToHex(inkSubtleRgb),
    accent: rgbToHex(accentRgb),
    accentSolid: rgbToHex(accentSolidRgb),
    onAccent: rgbToHex(onAccentRgb),
    accentText: rgbToHex(accentTextRgb),
    danger: dangerStatus.ink,
    dangerFill: dangerStatus.fill,
    dangerFillSolid: dangerStatus.fillSolid,
    success: successStatus.ink,
    successFill: successStatus.fill,
    successFillSolid: successStatus.fillSolid,
    warning: warningStatus.ink,
    warningFill: warningStatus.fill,
    warningFillSolid: warningStatus.fillSolid,
    info: infoStatus.ink,
    infoFill: infoStatus.fill,
    infoFillSolid: infoStatus.fillSolid,
    line: rgbaString(inkRgb, lineAlpha),
    lineAlpha,
    lineStrong: rgbaString(inkRgb, lineStrongAlpha),
    lineStrongAlpha,
    lineStrongOnGround: rgbToHex(lineStrongOnGround),
    lineStrongOnSurface: rgbToHex(lineStrongOnSurface),
  };

  // Messaging bubbles & surface elevation roles (recessed track + raised active thumb in Dark; frosted bar in Light/Dark)
  const surfaces: DerivedSurfaces = {
    fieldBorder: "transparent",
    cardBorder: colors.line,
    segTrack: colors.track,
    segActiveBg: isDark ? colors.surfaceRaised : colors.surface,
    segActiveInk: colors.ink,
    barBg: rgbaString(surfaceRgb, isDark ? 0.84 : 0.88),
    currentBg: colors.accentFill,
    currentInk: colors.accentText,
    meterBorder: "transparent",
    tagWantsBg: colors.accentFill,
    tagWantsInk: colors.accent,
    bubbleMine: colors.accentFill,
    bubbleMineInk: colors.accentText,
    bubbleTheirs: colors.fill,
    bubbleTheirsInk: colors.ink,
    bubbleBorder: "transparent",
  };

  return {
    input: {
      look,
      appearance,
      accentHex: resolved.hex,
      accentPreset: resolved.preset,
      corners: cornersKey,
      density: densityKey,
      daylight: false,
      clamped: clamp,
    },
    colors,
    surfaces,
    corners,
    density,
    borderWidth: m?.border ?? "1px",
    dividerWidth: m?.border ?? "1px",
    shadowCard: m?.shadow?.card ?? (isDark
      ? "inset 0 1px 0 rgb(255 255 255 / 0.06), 0 1px 2px rgb(0 0 0 / 0.40), 0 8px 24px -12px rgb(0 0 0 / 0.60)"
      : "0 1px 2px rgb(20 16 12 / 0.05), 0 6px 18px -10px rgb(20 16 12 / 0.12)"),
    shadowSheet: m?.shadow?.sheet ?? (isDark
      ? "0 -1px 0 rgb(255 255 255 / 0.10), 0 -16px 40px -24px rgb(0 0 0 / 0.72)"
      : "0 -1px 0 rgb(20 16 12 / 0.08), 0 -16px 40px -24px rgb(20 16 12 / 0.30)"),
    shadowSegment: m?.shadow?.seg ?? (isDark
      ? "inset 0 1px 0 rgb(255 255 255 / 0.10), 0 1px 3px rgb(0 0 0 / 0.50)"
      : "0 1px 2px rgb(20 16 12 / 0.08), inset 0 0 0 1px rgb(20 16 12 / 0.06)"),
    titleWeight,
    measure: "760px",
    groundImage: "none",
    texture: "none",
    daylight: false,
  };
}

/** Audit every text (>= 4.5:1) and control/border (>= 3.0:1) contrast pair in a DerivedTheme. */
export function auditContrast(t: DerivedTheme): ContrastCheck[] {
  const c = t.colors;
  const s = t.surfaces;
  const check = (name: string, kind: "text" | "control", fg: string, bg: string): ContrastCheck => {
    const min = kind === "text" ? 4.5 : 3.0;
    const ratio = Number(hexContrast(fg, bg).toFixed(2));
    return { name, kind, min, ratio, pass: ratio >= min, fg, bg };
  };
  return [
    check("ink on ground",            "text",    c.ink,                 c.ground),
    check("ink on surface",           "text",    c.ink,                 c.surface),
    check("ink on surfaceRaised",     "text",    c.ink,                 c.surfaceRaised),
    check("ink on fill",              "text",    c.ink,                 c.fill),
    check("inkMuted on ground",       "text",    c.inkMuted,            c.ground),
    check("inkMuted on surface",      "text",    c.inkMuted,            c.surface),
    check("inkMuted on fill",         "text",    c.inkMuted,            c.fill),
    check("inkMuted on track",        "text",    c.inkMuted,            c.track),
    check("segActiveInk on segActiveBg", "text", s.segActiveInk,        s.segActiveBg),
    check("accent on ground",         "text",    c.accent,              c.ground),
    check("accent on surface",        "text",    c.accent,              c.surface),
    check("onAccent on accentSolid",  "text",    c.onAccent,            c.accentSolid),
    check("accentText on accentFill", "text",    c.accentText,          c.accentFillSolid),
    check("danger on ground",         "text",    c.danger,              c.ground),
    check("danger on surface",        "text",    c.danger,              c.surface),
    check("danger on dangerFill",     "text",    c.danger,              c.dangerFillSolid),
    check("success on ground",        "text",    c.success,             c.ground),
    check("success on surface",       "text",    c.success,             c.surface),
    check("success on successFill",   "text",    c.success,             c.successFillSolid),
    check("warning on ground",        "text",    c.warning,             c.ground),
    check("warning on surface",       "text",    c.warning,             c.surface),
    check("warning on warningFill",   "text",    c.warning,             c.warningFillSolid),
    check("info on ground",           "text",    c.info,                c.ground),
    check("info on surface",          "text",    c.info,                c.surface),
    check("info on infoFill",         "text",    c.info,                c.infoFillSolid),
    check("accentSolid on ground",    "control", c.accentSolid,         c.ground),
    check("accentSolid on surface",   "control", c.accentSolid,         c.surface),
    check("lineStrong on ground",     "control", c.lineStrongOnGround,  c.ground),
    check("lineStrong on surface",    "control", c.lineStrongOnSurface, c.surface),
    check("inkSubtle on ground",      "control", c.inkSubtle,           c.ground),
    check("inkSubtle on surface",     "control", c.inkSubtle,           c.surface),
  ];
}
