// Materials (docs/THEME.md "Materials"; T-1256 Slice 2): more of a look than the dials give, by value, for the whole
// app: corners, borders, depth, the page's ground and texture, the type scale and motion times. Pure.
//
//   the record    an optional `materials` key beside the dials in `Parachute/Theme` (or a setup's `theme`):
//                   radius:   { control, input, card }    0–28px each, or `pill` for a control
//                   border:   1px | 1.5px | 2px           borders and dividers
//                   shadow:   { card, sheet, seg }        `none`, or up to three layers of
//                                                         [inset] <2–4 lengths within ±64px> <colour>
//                   type:     { titleWeight, scale }      300–800; a ratio 1.125–1.333 for the type scale
//                   motion:   { quick, state, sheet, ease } 0–400 ms each; ease four numbers of a cubic-bezier
//                   ground:   a linear- or radial-gradient of 2–6 colours, each clamped so text reads on it
//                   texture:  none | grain | linen | dots | grid, at textureStrength 0–0.12
//
// Each value has its own grammar, as a colour has (`isColor`): a value outside it, or outside its range, is the
// built-in value. No grammar admits `url(`, `var(`, `attr(`, `env(`, `image-set(`, a `;`, a brace, a comment or a
// backslash: each is a short list of numbers, colours and words, and what reaches CSS is written here from the parsed
// parts, never the record's text. The one image (the texture) is made by the app, from a name.

import {
  clampOklchContrast,
  compositeOver,
  contrastRatio,
  parseColor,
  quantizeRgb,
  rgbToHex,
  rgbToOklch,
  TEXTURE_MAX,
  TEXTURE_STRENGTH,
  type Rgb,
} from "./derive";

// ── Colours (the grammar the dials' colours use: theme.ts re-exports it) ──

const NUM = String.raw`[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:%|deg|turn|rad)?`;
const W = "[ \\t]*";
const FN = new RegExp(String.raw`^(?:rgba?|hsla?|oklch|oklab)\(${W}${NUM}(?:(?:${W},${W}${NUM}){2}(?:${W},${W}${NUM})?|(?:[ \t]+${NUM}){2}(?:${W}/${W}${NUM})?)${W}\)$`, "i");
/** A colour this reads: hex (3, 4, 6 or 8 digits), or rgb/hsl/oklch/oklab with numbers only. */
export const isColor = (v: unknown): v is string =>
  typeof v === "string" && v.length <= 64 && (/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v) || FN.test(v));

// ── The shape of `materials` ──

export const TEXTURES = ["none", "grain", "linen", "dots", "grid"] as const;
export type Texture = (typeof TEXTURES)[number];
export type Ease = [number, number, number, number];

export type Materials = {
  radius?: { control?: string; input?: string; card?: string };
  border?: string;
  shadow?: { card?: string; sheet?: string; seg?: string };
  type?: { titleWeight?: number; scale?: number };
  motion?: { quick?: number; state?: number; sheet?: number; ease?: Ease };
  ground?: string;
  texture?: Texture;
  textureStrength?: number;
};

/** The ranges, one place (the docs and the tests read them). */
export const RANGES = {
  radius: [0, 28],
  shadowLength: [-64, 64],
  titleWeight: [300, 800],
  scale: [1.125, 1.333],
  ms: [0, 400],
  easeX: [0, 1],
  easeY: [-1, 2],
  stops: [2, 6],
  shadowLayers: 3,
  textureStrength: [0, TEXTURE_MAX],
} as const;
export const BORDERS = ["1px", "1.5px", "2px"] as const;
export { TEXTURE_STRENGTH } from "./derive";

const plain = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
/** The record's own key only: it is free text, and `constructor` or `__proto__` must not answer. */
const own = (o: Record<string, unknown>, k: string): unknown => (Object.hasOwn(o, k) ? o[k] : undefined);
const within = (n: number, [lo, hi]: readonly [number, number]) => Number.isFinite(n) && n >= lo && n <= hi;
/** A plain decimal, short: no exponent, no sign but a leading minus, nothing after it. */
const DECIMAL = /^-?(?:\d{1,4}(?:\.\d{1,4})?|\.\d{1,4})$/;
const numberOf = (v: unknown, unit = ""): number | null => {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string" || v.length > 16) return null;
  const s = unit && v.endsWith(unit) ? v.slice(0, -unit.length) : v;
  return DECIMAL.test(s) ? Number(s) : null;
};
const px = (n: number) => (n === 0 ? "0" : `${Number(n.toFixed(2))}px`);

// ── One grammar per value. Each answers the value as CSS this writes, or null (the built-in one). ──

/** A corner: 0–28px (a number, or `12px`), or `pill` where `pill` is allowed. */
export function radiusOf(v: unknown, pill = false): string | null {
  if (pill && v === "pill") return "999px";
  const n = v === "0" ? 0 : typeof v === "string" ? (v.endsWith("px") ? numberOf(v, "px") : null) : numberOf(v);
  return n !== null && within(n, RANGES.radius) ? `${Number(n.toFixed(2))}px` : null;
}

/** A border's width: 1px, 1.5px or 2px. */
export function borderOf(v: unknown): string | null {
  const s = typeof v === "number" ? `${v}px` : v;
  return (BORDERS as readonly unknown[]).includes(s) ? (s as string) : null;
}

/** Split at the commas outside parentheses; null when a parenthesis doesn't balance. */
function topLevel(s: string): string[] | null {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "(") depth++;
    else if (c === ")") { if (--depth < 0) return null; }
    else if (c === "," && depth === 0) { out.push(s.slice(from, i).trim()); from = i + 1; }
  }
  if (depth !== 0) return null;
  out.push(s.slice(from).trim());
  return out;
}

const LENGTH = /^-?(?:\d{1,2}(?:\.\d{1,2})?)(?:px)?$/;
/** One shadow layer: [inset] <offset-x> <offset-y> [<blur> [<spread>]] <colour>, in that order. */
function shadowLayerOf(layer: string): string | null {
  const words = layer.trim().split(/\s+/);
  const inset = words[0] === "inset";
  if (inset) words.shift();
  const lengths: number[] = [];
  while (lengths.length < 4 && words.length && LENGTH.test(words[0])) {
    const w = words.shift()!;
    const n = Number(w.replace(/px$/, ""));
    if (n !== 0 && !w.endsWith("px")) return null; // only a zero goes without its unit, as in CSS
    lengths.push(n);
  }
  if (lengths.length < 2 || !lengths.every((n) => within(n, RANGES.shadowLength))) return null;
  if (lengths.length >= 3 && lengths[2] < 0) return null; // a blur is never negative
  const colour = words.join(" ");
  if (!isColor(colour)) return null;
  return `${inset ? "inset " : ""}${lengths.map(px).join(" ")} ${colour}`;
}

/** A shadow: `none`, or one to three layers. */
export function shadowOf(v: unknown): string | null {
  if (typeof v !== "string" || v.length > 300) return null;
  const s = v.trim();
  if (s === "none") return "none";
  const layers = topLevel(s);
  if (!layers || layers.length > RANGES.shadowLayers) return null;
  const out = layers.map(shadowLayerOf);
  return out.every((l): l is string => l !== null) ? out.join(", ") : null;
}

/** A title's weight: a whole number, 300–800. */
export function titleWeightOf(v: unknown): number | null {
  const n = numberOf(v);
  return n !== null && Number.isInteger(n) && within(n, RANGES.titleWeight) ? n : null;
}

/** The type scale's ratio, 1.125–1.333. */
export function scaleOf(v: unknown): number | null {
  const n = numberOf(v);
  return n !== null && within(n, RANGES.scale) ? n : null;
}

/** A time: 0–400, in ms (a number, or `150ms`). */
export function msOf(v: unknown): number | null {
  const n = typeof v === "string" && v.endsWith("ms") ? numberOf(v, "ms") : numberOf(v);
  return n !== null && within(n, RANGES.ms) ? Math.round(n) : null;
}

/** A curve: four numbers (or `cubic-bezier(a, b, c, d)`), the x of each point 0–1. */
export function easeOf(v: unknown): Ease | null {
  let parts: unknown[] | null = null;
  if (Array.isArray(v)) parts = v;
  else if (typeof v === "string" && v.length <= 80) {
    const m = /^cubic-bezier\(([^()]*)\)$/.exec(v.trim());
    if (m) parts = m[1].split(",").map((p) => p.trim());
  }
  if (!parts || parts.length !== 4) return null;
  const n = parts.map((p) => numberOf(p));
  if (n.some((x) => x === null)) return null;
  const [x1, y1, x2, y2] = n as number[];
  return within(x1, RANGES.easeX) && within(x2, RANGES.easeX) && within(y1, RANGES.easeY) && within(y2, RANGES.easeY) ? [x1, y1, x2, y2] : null;
}

const SIDE = "(?:top|bottom|left|right)";
const PLACE = "(?:center|top|bottom|left|right)";
const LINEAR_DIR = new RegExp(`^(?:-?\\d{1,3}(?:\\.\\d{1,2})?deg|to ${SIDE}(?: ${SIDE})?)$`);
const RADIAL_SHAPE = new RegExp(`^(?:(?:circle|ellipse)(?: at ${PLACE}(?: ${PLACE})?)?|at ${PLACE}(?: ${PLACE})?)$`);
export type Gradient = { kind: "linear" | "radial"; dir: string | null; stops: string[] };

/** A ground: `linear-gradient(...)` or `radial-gradient(...)`: an optional direction (`180deg`, `to bottom right`) or
 *  shape (`circle at top`), then two to six colours. */
export function gradientOf(v: unknown): Gradient | null {
  if (typeof v !== "string" || v.length > 400) return null;
  const m = /^(linear|radial)-gradient\((.*)\)$/.exec(v.trim());
  if (!m) return null;
  const args = topLevel(m[2]);
  if (!args) return null;
  const kind = m[1] as "linear" | "radial";
  const first = args[0].replace(/\s+/g, " ");
  const dir = !isColor(args[0]) && (kind === "linear" ? LINEAR_DIR : RADIAL_SHAPE).test(first) ? first : null;
  const stops = dir ? args.slice(1) : args;
  if (stops.length < RANGES.stops[0] || stops.length > RANGES.stops[1] || !stops.every(isColor)) return null;
  return { kind, dir, stops };
}
export const gradientCss = (g: Gradient) => `${g.kind}-gradient(${g.dir ? `${g.dir}, ` : ""}${g.stops.join(", ")})`;

/** A ground as written back: the gradient as this reads it. */
export const groundOf = (v: unknown): string | null => { const g = gradientOf(v); return g ? gradientCss(g) : null; };

export const textureOf = (v: unknown): Texture | null => ((TEXTURES as readonly unknown[]).includes(v) ? (v as Texture) : null);

export function textureStrengthOf(v: unknown): number | null {
  const n = numberOf(v);
  return n !== null && within(n, RANGES.textureStrength) ? n : null;
}

/** The `materials` a record gives, each value through its grammar: what doesn't read is left out (the built-in value).
 *  Null when nothing reads. */
export function materialsOf(raw: unknown): Materials | null {
  if (!plain(raw)) return null;
  const out: Materials = {};
  const r = own(raw, "radius");
  if (plain(r)) {
    const radius: NonNullable<Materials["radius"]> = {};
    const control = radiusOf(own(r, "control"), true), input = radiusOf(own(r, "input")), card = radiusOf(own(r, "card"));
    if (control !== null) radius.control = control === "999px" ? "pill" : control;
    if (input !== null) radius.input = input;
    if (card !== null) radius.card = card;
    if (Object.keys(radius).length) out.radius = radius;
  }
  const border = borderOf(own(raw, "border"));
  if (border) out.border = border;
  const sh = own(raw, "shadow");
  if (plain(sh)) {
    const shadow: NonNullable<Materials["shadow"]> = {};
    for (const k of ["card", "sheet", "seg"] as const) { const s = shadowOf(own(sh, k)); if (s) shadow[k] = s; }
    if (Object.keys(shadow).length) out.shadow = shadow;
  }
  const ty = own(raw, "type");
  if (plain(ty)) {
    const type: NonNullable<Materials["type"]> = {};
    const w = titleWeightOf(own(ty, "titleWeight")), s = scaleOf(own(ty, "scale"));
    if (w !== null) type.titleWeight = w;
    if (s !== null) type.scale = s;
    if (Object.keys(type).length) out.type = type;
  }
  const mo = own(raw, "motion");
  if (plain(mo)) {
    const motion: NonNullable<Materials["motion"]> = {};
    for (const k of ["quick", "state", "sheet"] as const) { const t = msOf(own(mo, k)); if (t !== null) motion[k] = t; }
    const e = easeOf(own(mo, "ease"));
    if (e) motion.ease = e;
    if (Object.keys(motion).length) out.motion = motion;
  }
  const ground = groundOf(own(raw, "ground"));
  if (ground) out.ground = ground;
  const texture = textureOf(own(raw, "texture"));
  if (texture) out.texture = texture; // `none` too: a setup's `none` wins over the person's grain
  const strength = textureStrengthOf(own(raw, "textureStrength"));
  if (strength !== null && out.texture && out.texture !== "none") out.textureStrength = strength;
  return Object.keys(out).length ? out : null;
}

/** Lay one setup's materials over the person's: each value the setup gives wins, the rest stay. */
export function resolveMaterials(base?: Materials, over?: Materials | null): Materials | undefined {
  if (!over) return base;
  if (!base) return over;
  const out: Materials = { ...base, ...over };
  for (const k of ["radius", "shadow", "type", "motion"] as const) {
    if (base[k] || over[k]) (out as Record<string, unknown>)[k] = { ...(base[k] ?? {}), ...(over[k] ?? {}) };
  }
  if (over.texture && over.textureStrength === undefined) delete out.textureStrength;
  return out;
}

// ── What the screen draws ──

/** The type scale's steps, as powers of the ratio: unset, today's numbers (theme.ts TYPE_SCALE). Body is 1; small and
 *  label sit below it; lead, head, title and display above. At 1.26 the steps are near today's. */
export const TYPE_POWERS = { display: 4, title: 3, head: 1.25, lead: 0.5, body: 0, small: -0.5, label: -1 } as const;
export type TypeStepName = keyof typeof TYPE_POWERS;
export const typeScaleOf = (ratio: number): Record<TypeStepName, string> =>
  Object.fromEntries(Object.entries(TYPE_POWERS).map(([k, p]) => [k, String(Number((ratio ** p).toFixed(3)))])) as Record<TypeStepName, string>;

/** What is drawn on the page's ground, and must read there: text (4.5:1), quiet marks such as subtle icons (3:1), and
 *  control borders, drawn as the ink at an alpha over whatever is beneath (3:1 as drawn). */
export type GroundReaders = {
  inks: readonly Paint[];
  subtle: readonly Paint[];
  lines: readonly { rgb: Rgb; alpha: number }[];
  /** A texture's mark, which must leave all the rest reading where it falls. */
  mark?: { rgb: Rgb; alpha: number };
};

/** A colour as written: solid, or see-through (drawn over whatever is beneath it). */
export type Paint = Rgb | { rgb: Rgb; alpha: number };
/** `p` as drawn over `bg`. */
export const drawnOver = (p: Paint, bg: Rgb): Rgb => ("alpha" in p ? compositeOver(p.rgb, p.alpha, bg) : p);

const mix = (a: Rgb, b: Rgb, t: number): Rgb => ({ r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t });
const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const luminance = (c: Rgb) => 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);

/** Does everything drawn on the ground read on `c`, with `slack` to spare? */
export function readsOn(c: Rgb, r: GroundReaders, slack = 0): boolean {
  if (r.mark && !readsOn(compositeOver(r.mark.rgb, r.mark.alpha, c), { ...r, mark: undefined }, slack)) return false;
  const q = quantizeRgb(c);
  return r.inks.every((i) => contrastRatio(drawnOver(i, q), q) >= 4.5 + slack)
    && r.subtle.every((i) => contrastRatio(drawnOver(i, q), q) >= 3 + slack)
    && r.lines.every((l) => contrastRatio(quantizeRgb(compositeOver(l.rgb, l.alpha, q)), q) >= 3 + slack);
}

/** What the gradient keeps to spare: the browser rounds each colour it blends to 8 bits a channel, and a border's
 *  colour over it too, which moves a ratio near the line by up to about 0.01 either way. */
const ROUNDING = 0.03;

/** The colours a gradient draws that are hardest to read on: its stops, and between each two the one nearest the
 *  inks. The browser blends stops in sRGB as written; along such a blend luminance is convex, so on a light ground
 *  (dark inks) the darkest point is found by a ternary search, and on a dark ground the lightest is a stop. */
export function hardestOf(stops: readonly Rgb[], groundIsDark: boolean): Rgb[] {
  const out = [...stops];
  if (groundIsDark) return out;
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1], b = stops[i];
    let lo = 0, hi = 1;
    for (let k = 0; k < 40; k++) {
      const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3;
      if (luminance(mix(a, b, m1)) < luminance(mix(a, b, m2))) hi = m2; else lo = m1;
    }
    out.push(mix(a, b, (lo + hi) / 2));
  }
  return out;
}

/** The ground's gradient clamped so all it carries reads on every stop and everywhere between two (a blend of two
 *  hues can be darker than either). A see-through stop is drawn over the ground, as a see-through `bg` is. Where
 *  clamping the stops alone leaves a blend short, they are pushed further, step by step (each colour is held a little
 *  past the line, for the browser's rounding); failing that, the gradient is
 *  the plain ground, which the inks were clamped to. Stops come back as #rrggbb. */
export function clampedGround(g: Gradient, ground: Rgb, r: GroundReaders, groundIsDark: boolean): { css: string; hardest: Rgb[] } {
  const dir = groundIsDark ? "darker" : "lighter";
  const seeds = g.stops.map((s) => {
    const p = parseColor(s);
    return p ? (p.alpha < 1 ? compositeOver(p.rgb, p.alpha, ground) : p.rgb) : ground;
  });
  const clampAt = (margin: number) => seeds.map((rgb) => {
    if (margin === 0 && readsOn(rgb, r)) return quantizeRgb(rgb);
    // (a see-through ink is clamped against as drawn on the stop it starts from; the check below measures it as drawn)
    let c = clampOklchContrast(rgbToOklch(rgb), r.inks.map((i) => drawnOver(i, rgb)), 4.5 + margin, dir);
    if (r.subtle.length) c = clampOklchContrast(rgbToOklch(c), r.subtle.map((i) => drawnOver(i, rgb)), 3 + margin, dir);
    return quantizeRgb(c);
  });
  for (let margin = 0; margin <= 4; margin += 0.25) {
    const stops = clampAt(margin);
    const hardest = hardestOf(stops, groundIsDark);
    if (hardest.every((c) => readsOn(c, r, ROUNDING))) return { css: gradientCss({ ...g, stops: stops.map(rgbToHex) }), hardest };
  }
  const plain = quantizeRgb(ground);
  return { css: gradientCss({ ...g, stops: seeds.map(() => rgbToHex(plain)) }), hardest: [plain] };
}

/** The texture's strength, at most the one asked, at which all the ground carries still reads where a mark falls (a
 *  mark is the ink at the strength, over the ground or the gradient's hardest colours): a look near the limit gets a
 *  fainter texture, or none. */
export function fittedStrength(strength: number, mark: Rgb, under: readonly Rgb[], r: GroundReaders): number {
  const reads = (a: number) => under.every((c) => readsOn(compositeOver(mark, a, c), { ...r, mark: undefined }));
  // to three places, down: the strength drawn is never above the one checked
  const top = Math.floor(Math.min(RANGES.textureStrength[1], Math.max(0, strength)) * 1000 + 1e-9) / 1000;
  if (reads(top)) return top;
  let lo = 0, hi = top;
  for (let k = 0; k < 16; k++) { const m = (lo + hi) / 2; if (reads(m)) lo = m; else hi = m; }
  return Math.floor(lo * 1000) / 1000;
}

/** The four textures, as small tiles the app draws in the ink at a strength: an SVG the app writes, never one a
 *  record gives. Each still (no animation), as a `data:` URL both content policies allow. No mark is darker than the
 *  ink at the strength (12% at most): a fine pattern under the text, not a ground of its own. */
const TILES: Record<Exclude<Texture, "none">, (ink: string, a: number) => string> = {
  // noise in the ink's colour: the matrix keeps the noise's alpha and paints every pixel the ink
  grain: (ink, a) => { const { r, g, b } = parseColor(ink)!.rgb; const c = (x: number) => Number(x.toFixed(3)); return `<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><filter id='g'><feTurbulence type='fractalNoise' baseFrequency='.85' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 ${c(r)} 0 0 0 0 ${c(g)} 0 0 0 0 ${c(b)} 0 0 0 1 0'/></filter><rect width='160' height='160' opacity='${a}' filter='url(#g)'/></svg>`; },
  linen: (ink, a) => `<svg xmlns='http://www.w3.org/2000/svg' width='6' height='6'><path d='M0 .5H6M.5 0V6' stroke='${ink}' stroke-opacity='${a}'/></svg>`,
  dots: (ink, a) => `<svg xmlns='http://www.w3.org/2000/svg' width='14' height='14'><circle cx='2' cy='2' r='1' fill='${ink}' fill-opacity='${a}'/></svg>`,
  grid: (ink, a) => `<svg xmlns='http://www.w3.org/2000/svg' width='24' height='24'><path d='M0 .5H24M.5 0V24' stroke='${ink}' stroke-opacity='${a}'/></svg>`,
};
/** The texture as a CSS image: `none`, or a tile drawn in `ink` (#rrggbb) at `strength` (0–0.12). */
export function textureImage(texture: Texture | undefined, ink: string, strength = TEXTURE_STRENGTH): string {
  if (!texture || texture === "none" || !/^#[0-9a-f]{6}$/i.test(ink)) return "none";
  const a = Number(Math.min(RANGES.textureStrength[1], Math.max(0, strength)).toFixed(3));
  if (a === 0) return "none";
  return `url("data:image/svg+xml,${encodeURIComponent(TILES[texture](ink, a))}")`;
}
