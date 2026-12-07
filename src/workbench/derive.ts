// Pure OKLCH design-system token derivation with automatic WCAG 2.1 contrast clamping.
// One pure `derive()` function replaces 32 hand-tuned STYLE_TOKENS with six semantic dials:
//   Look (paper | ink) × Appearance (light | dark | daylight) × Accent (preset or hex)
//   × Corners (sharp | soft | round) × Density (compact | regular | roomy).
// Zero external dependencies; all color math is exact Björn Ottosson OKLab/OKLCH + sRGB gamut mapping.

export const WB_LOOKS = ["paper", "ink"] as const;
export type WorkbenchLook = (typeof WB_LOOKS)[number];

export const WB_APPEARANCES = ["light", "dark", "daylight"] as const;
export type WorkbenchAppearance = (typeof WB_APPEARANCES)[number];

export const WB_CORNERS = ["sharp", "soft", "round"] as const;
export type WorkbenchCorners = (typeof WB_CORNERS)[number];

export const WB_DENSITIES = ["compact", "regular", "roomy"] as const;
export type WorkbenchDensity = (typeof WB_DENSITIES)[number];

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

export type Rgb = { r: number; g: number; b: number }; // 0..1 sRGB
export type Oklch = { l: number; c: number; h: number }; // l: 0..1, c: >=0, h: 0..360

export type DeriveInput = {
  look: WorkbenchLook;
  appearance: WorkbenchAppearance;
  /** Either one of the six AccentPresetKey names or a custom #rrggbb / #rgb hex color. */
  accent: AccentPresetKey | string;
  corners?: WorkbenchCorners;
  density?: WorkbenchDensity;
  /** Convenience override: when true, activates Daylight e-paper mode regardless of appearance. */
  daylight?: boolean;
  /** Internal/testing switch (default true). Disabling proves contrast clamping is what guarantees WCAG AA. */
  clamp?: boolean;
};

export type DensityScale = {
  pad: string;
  gap: string;
  rowMin: string;
  bodySize: string;
  leading: string;
  smallSize: string;
  labelSize: string;
  leadSize: string;
  headSize: string;
  titleSize: string;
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
  fill: string;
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
  line: string;
  lineAlpha: number;
  lineStrong: string;
  lineStrongAlpha: number;
  lineStrongOnGround: string;
  lineStrongOnSurface: string;
};

export type DerivedTheme = {
  input: {
    look: WorkbenchLook;
    appearance: WorkbenchAppearance;
    accentHex: string;
    accentPreset: AccentPresetKey | null;
    corners: WorkbenchCorners;
    density: WorkbenchDensity;
    daylight: boolean;
    clamped: boolean;
  };
  colors: DerivedColors;
  corners: CornerScale;
  density: DensityScale;
  borderWidth: string;
  dividerWidth: string;
  shadowCard: string;
  shadowSegment: string;
  motionMs: string;
  motionSlideMs: string;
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

export function hexContrast(a: string, b: string): number {
  const ra = parseHex(a);
  const rb = parseHex(b);
  if (!ra || !rb) return 0;
  return contrastRatio(ra, rb);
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
    // Check if pure dark at this hue/chroma reaches target; if not, fall back to pure black.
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

  // direction === "lighter"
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
  const passes = (a: number) => bgs.every((bg) => contrastRatio(compositeOver(ink, a, bg), bg) >= minRatio);
  if (passes(baseAlpha)) return baseAlpha;
  let lo = baseAlpha;
  let hi = 1;
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) * 0.5;
    if (passes(mid)) hi = mid;
    else lo = mid;
  }
  return Number(Math.min(1, Math.ceil(hi * 1000) / 1000).toFixed(3));
}

// ── Semantic scales ──

export const DENSITY_SCALES: Record<WorkbenchDensity, DensityScale> = {
  compact: {
    pad: "12px",
    gap: "10px",
    rowMin: "48px",
    bodySize: "14px",
    leading: "1.42",
    smallSize: "12.5px",
    labelSize: "11px",
    leadSize: "15.5px",
    headSize: "18px",
    titleSize: "24px",
  },
  regular: {
    pad: "16px",
    gap: "12px",
    rowMin: "56px",
    bodySize: "15px",
    leading: "1.48",
    smallSize: "13px",
    labelSize: "11.5px",
    leadSize: "16.5px",
    headSize: "20px",
    titleSize: "28px",
  },
  roomy: {
    pad: "20px",
    gap: "16px",
    rowMin: "64px",
    bodySize: "16px",
    leading: "1.55",
    smallSize: "14px",
    labelSize: "12px",
    leadSize: "17.5px",
    headSize: "22px",
    titleSize: "31px",
  },
};

export const CORNER_SCALES: Record<WorkbenchCorners, CornerScale> = {
  sharp: { control: "4px",   input: "4px",  card: "6px",  pill: "999px", segOuter: "6px",  segInner: "4px"  },
  soft:  { control: "10px",  input: "10px", card: "14px", pill: "999px", segOuter: "10px", segInner: "7px"  },
  round: { control: "999px", input: "14px", card: "18px", pill: "999px", segOuter: "999px", segInner: "999px" },
};

// Look surface anchors in OKLCH (paper = warm linen/espresso; ink = crisp cool stone/slate-obsidian)
const LOOK_SEEDS: Record<WorkbenchLook, {
  light: { ground: Oklch; surface: Oklch; fill: Oklch; ink: Oklch; muted: Oklch; subtle: Oklch };
  dark:  { ground: Oklch; surface: Oklch; fill: Oklch; ink: Oklch; muted: Oklch; subtle: Oklch };
}> = {
  paper: {
    light: {
      ground:  { l: 0.976, c: 0.011, h: 84 },
      surface: { l: 0.996, c: 0.004, h: 84 },
      fill:    { l: 0.946, c: 0.013, h: 82 },
      ink:     { l: 0.235, c: 0.014, h: 58 },
      muted:   { l: 0.475, c: 0.015, h: 66 },
      subtle:  { l: 0.565, c: 0.014, h: 68 },
    },
    dark: {
      ground:  { l: 0.195, c: 0.011, h: 65 },
      surface: { l: 0.242, c: 0.012, h: 65 },
      fill:    { l: 0.285, c: 0.013, h: 65 },
      ink:     { l: 0.935, c: 0.013, h: 80 },
      muted:   { l: 0.755, c: 0.014, h: 76 },
      subtle:  { l: 0.640, c: 0.012, h: 72 },
    },
  },
  ink: {
    light: {
      ground:  { l: 0.985, c: 0.003, h: 255 },
      surface: { l: 1.000, c: 0.000, h: 255 },
      fill:    { l: 0.950, c: 0.005, h: 255 },
      ink:     { l: 0.205, c: 0.011, h: 255 },
      muted:   { l: 0.460, c: 0.012, h: 255 },
      subtle:  { l: 0.555, c: 0.010, h: 255 },
    },
    dark: {
      ground:  { l: 0.175, c: 0.010, h: 258 },
      surface: { l: 0.222, c: 0.011, h: 258 },
      fill:    { l: 0.268, c: 0.012, h: 258 },
      ink:     { l: 0.945, c: 0.005, h: 255 },
      muted:   { l: 0.760, c: 0.010, h: 255 },
      subtle:  { l: 0.635, c: 0.010, h: 255 },
    },
  },
};

function resolveAccent(accent: AccentPresetKey | string): { hex: string; preset: AccentPresetKey | null } {
  if (Object.hasOwn(ACCENT_PRESETS, accent)) {
    const key = accent as AccentPresetKey;
    return { hex: ACCENT_PRESETS[key].hex, preset: key };
  }
  const parsed = parseHex(accent);
  if (parsed) return { hex: rgbToHex(parsed), preset: null };
  return { hex: ACCENT_PRESETS.terracotta.hex, preset: "terracotta" };
}

/**
 * Pure OKLCH design-system token derivation.
 * Computes the complete ink-relative surface ladder, accent roles, hairline/control borders,
 * corners, density, and motion from the six semantic dials — with automatic WCAG 2.1 contrast clamping.
 */
export function derive(input: DeriveInput): DerivedTheme {
  const look: WorkbenchLook = input.look;
  const daylight = Boolean(input.daylight) || input.appearance === "daylight";
  const appearance: WorkbenchAppearance = daylight ? "daylight" : input.appearance;
  const cornersKey: WorkbenchCorners = input.corners ?? "soft";
  const densityKey: WorkbenchDensity = input.density ?? "regular";
  const clamp = input.clamp !== false;
  const resolved = resolveAccent(input.accent);

  const corners = CORNER_SCALES[cornersKey];
  const density = DENSITY_SCALES[densityKey];

  // Daylight e-paper mode: collapses fills to crisp 2px rules, high-contrast black-on-white inversion, 0ms motion.
  // Handled entirely in `derive()` so zero per-component Daylight CSS hacks are required.
  if (daylight) {
    const white: Rgb = { r: 1, g: 1, b: 1 };
    const black: Rgb = { r: 0, g: 0, b: 0 };
    const muted: Rgb = parseHex("#262626")!;
    const subtle: Rgb = parseHex("#404040")!;
    const colors: DerivedColors = {
      ground: rgbToHex(white),
      surface: rgbToHex(white),
      fill: rgbToHex(white),
      tint: "transparent",
      tintAlpha: 0,
      accentFill: rgbToHex(white),
      accentFillAlpha: 0,
      accentFillSolid: rgbToHex(white),
      ink: rgbToHex(black),
      inkMuted: rgbToHex(muted),
      inkSubtle: rgbToHex(subtle),
      accent: rgbToHex(black),
      accentSolid: rgbToHex(black),
      onAccent: rgbToHex(white),
      accentText: rgbToHex(black),
      danger: rgbToHex(black),
      line: rgbToHex(black),
      lineAlpha: 1,
      lineStrong: rgbToHex(black),
      lineStrongAlpha: 1,
      lineStrongOnGround: rgbToHex(black),
      lineStrongOnSurface: rgbToHex(black),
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
      corners,
      density,
      borderWidth: "2px",
      dividerWidth: "1.5px",
      shadowCard: "none",
      shadowSegment: "none",
      motionMs: "0ms",
      motionSlideMs: "0ms",
      daylight: true,
    };
  }

  const isDark = appearance === "dark";
  const seed = LOOK_SEEDS[look][isDark ? "dark" : "light"];
  const dir: "darker" | "lighter" = isDark ? "lighter" : "darker";

  const groundRgb = oklchToRgb(seed.ground);
  const surfaceRgb = oklchToRgb(seed.surface);
  const fillRgb = oklchToRgb(seed.fill);
  const surfacePair = [groundRgb, surfaceRgb];
  const allSurfaces = [groundRgb, surfaceRgb, fillRgb];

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
  const accentSolidSeed: Oklch = isDark
    ? { l: Math.max(accentRaw.l, 0.64), c: Math.min(accentRaw.c, 0.16), h: accentRaw.h }
    : accentRaw;
  const accentSolidRgb = clamp
    ? clampOklchContrast(accentSolidSeed, surfacePair, 3.0, dir)
    : oklchToRgb(accentRaw);

  // Choose light or dark ink on solid accent — whichever achieves higher contrast — and clamp >= 4.5:1
  const lightCandidate: Oklch = { l: 0.99, c: 0.004, h: seed.ground.h };
  const darkCandidate: Oklch = { l: 0.16, c: 0.010, h: seed.ink.h };
  const lightOnAccent = oklchToRgb(lightCandidate);
  const darkOnAccent = oklchToRgb(darkCandidate);
  const useLightOnAccent = contrastRatio(lightOnAccent, accentSolidRgb) >= contrastRatio(darkOnAccent, accentSolidRgb);
  const onAccentRgb = clamp
    ? clampOklchContrast(
        useLightOnAccent ? lightCandidate : darkCandidate,
        [accentSolidRgb],
        4.5,
        useLightOnAccent ? "lighter" : "darker",
      )
    : (useLightOnAccent ? lightOnAccent : darkOnAccent);

  // Quiet accent wash (`--wb-accent-fill`) for editorial "yours" transcript & active badges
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

  // Semantic danger ink, contrast-clamped >= 4.5:1 against ground & surface
  const dangerSeed: Oklch = isDark
    ? { l: 0.72, c: 0.145, h: 25 }
    : { l: 0.48, c: 0.165, h: 27 };
  const dangerRgb = clamp
    ? clampOklchContrast(dangerSeed, surfacePair, 4.5, dir)
    : oklchToRgb(dangerSeed);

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
    fill: rgbToHex(fillRgb),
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
    danger: rgbToHex(dangerRgb),
    line: rgbaString(inkRgb, lineAlpha),
    lineAlpha,
    lineStrong: rgbaString(inkRgb, lineStrongAlpha),
    lineStrongAlpha,
    lineStrongOnGround: rgbToHex(lineStrongOnGround),
    lineStrongOnSurface: rgbToHex(lineStrongOnSurface),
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
    corners,
    density,
    borderWidth: "1px",
    dividerWidth: "1px",
    shadowCard: isDark
      ? "0 1px 2px rgb(0 0 0 / 0.35), 0 8px 24px -12px rgb(0 0 0 / 0.55)"
      : "0 1px 2px rgb(20 16 12 / 0.04), 0 8px 24px -14px rgb(20 16 12 / 0.10)",
    shadowSegment: isDark
      ? "0 1px 2px rgb(0 0 0 / 0.45)"
      : "0 1px 2px rgb(20 16 12 / 0.08)",
    motionMs: "160ms",
    motionSlideMs: "180ms",
    daylight: false,
  };
}

/** Audit every text (>= 4.5:1) and control/border (>= 3.0:1) contrast pair in a DerivedTheme. */
export function auditContrast(t: DerivedTheme): ContrastCheck[] {
  const c = t.colors;
  const check = (name: string, kind: "text" | "control", fg: string, bg: string): ContrastCheck => {
    const min = kind === "text" ? 4.5 : 3.0;
    const ratio = Number(hexContrast(fg, bg).toFixed(2));
    return { name, kind, min, ratio, pass: ratio >= min, fg, bg };
  };
  return [
    check("ink on ground",          "text",    c.ink,                 c.ground),
    check("ink on surface",         "text",    c.ink,                 c.surface),
    check("ink on fill",            "text",    c.ink,                 c.fill),
    check("inkMuted on ground",     "text",    c.inkMuted,            c.ground),
    check("inkMuted on surface",    "text",    c.inkMuted,            c.surface),
    check("inkMuted on fill",       "text",    c.inkMuted,            c.fill),
    check("accent on ground",       "text",    c.accent,              c.ground),
    check("accent on surface",      "text",    c.accent,              c.surface),
    check("onAccent on accentSolid","text",    c.onAccent,            c.accentSolid),
    check("accentText on accentFill","text",   c.accentText,          c.accentFillSolid),
    check("danger on ground",       "text",    c.danger,              c.ground),
    check("danger on surface",      "text",    c.danger,              c.surface),
    check("accentSolid on ground",  "control", c.accentSolid,         c.ground),
    check("accentSolid on surface", "control", c.accentSolid,         c.surface),
    check("lineStrong on ground",   "control", c.lineStrongOnGround,  c.ground),
    check("lineStrong on surface",  "control", c.lineStrongOnSurface, c.surface),
    check("inkSubtle on ground",    "control", c.inkSubtle,           c.ground),
    check("inkSubtle on surface",   "control", c.inkSubtle,           c.surface),
  ];
}

/** Convert a DerivedTheme into scoped `--wb-*` CSS custom properties for `.wb-after`. */
export function cssVarsOf(t: DerivedTheme): Record<string, string> {
  return {
    "--wb-ground": t.colors.ground,
    "--wb-surface": t.colors.surface,
    "--wb-fill": t.colors.fill,
    "--wb-tint": t.colors.tint,
    "--wb-accent-fill": t.colors.accentFill,
    "--wb-ink": t.colors.ink,
    "--wb-ink-muted": t.colors.inkMuted,
    "--wb-ink-subtle": t.colors.inkSubtle,
    "--wb-accent": t.colors.accent,
    "--wb-accent-solid": t.colors.accentSolid,
    "--wb-on-accent": t.colors.onAccent,
    "--wb-accent-text": t.colors.accentText,
    "--wb-danger": t.colors.danger,
    "--wb-line": t.colors.line,
    "--wb-line-strong": t.colors.lineStrong,

    "--wb-radius-control": t.corners.control,
    "--wb-radius-input": t.corners.input,
    // blocks that hold content (message cards, code, quotes, menu rows, bar places): follow Corners, never the pill lean
    "--wb-radius-block": t.corners.input,
    "--wb-radius-card": t.corners.card,
    "--wb-radius-pill": t.corners.pill,
    "--wb-radius-seg": t.corners.segOuter,
    "--wb-radius-seg-inner": t.corners.segInner,

    "--wb-pad": t.density.pad,
    "--wb-gap": t.density.gap,
    "--wb-row-min": t.density.rowMin,
    "--wb-fs-body": t.density.bodySize,
    "--wb-leading": t.density.leading,
    "--wb-fs-small": t.density.smallSize,
    "--wb-fs-label": t.density.labelSize,
    "--wb-fs-lead": t.density.leadSize,
    "--wb-fs-head": t.density.headSize,
    "--wb-fs-title": t.density.titleSize,

    "--wb-border-w": t.borderWidth,
    "--wb-divider-w": t.dividerWidth,
    "--wb-shadow-card": t.shadowCard,
    "--wb-shadow-seg": t.shadowSegment,
    "--wb-motion-ms": t.motionMs,
    "--wb-motion-slide-ms": t.motionSlideMs,

    "--wb-font-sans": `"Instrument Sans", "Instrument Sans fallback", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`,
    "--wb-font-serif": `"Literata", "Literata fallback", "Iowan Old Style", Palatino, Georgia, serif`,
    "--wb-font-display": `"Fraunces", "Fraunces fallback", "Literata", Georgia, serif`,
    "--wb-font-mono": `ui-monospace, "SF Mono", Menlo, Consolas, monospace`,
  };
}
