// Materials (src/theme/materials.ts; T-1256 Slice 2): every value held to its grammar and range, a hostile value the
// built-in one, and a record without materials drawn exactly as before materials existed.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PERSONAL_CASES, SETUP_CASES } from "./compat.cases";
import {
  DEFAULT_THEME,
  MATERIAL_KEYS,
  TOKEN_KEYS,
  TYPE_SCALE,
  auditContrast,
  bundleThemeOf,
  cssOf,
  deriveFromTheme,
  onScreen,
  recordOf,
  resolveTheme,
  safeTokensOf,
  themeFrom,
  tokensOf,
  withMaterial,
  withTodays,
  type Theme,
} from "./theme";
import {
  RANGES,
  borderOf,
  clampedGround,
  easeOf,
  fittedStrength,
  gradientOf,
  groundOf,
  materialsOf,
  msOf,
  radiusOf,
  scaleOf,
  shadowOf,
  textureImage,
  textureOf,
  textureStrengthOf,
  titleWeightOf,
} from "./materials";
import { contrastRatio, parseColor } from "./derive";
import { embedTokens } from "../applet/embeds";

const BUILT_IN_LIGHT = tokensOf(DEFAULT_THEME, false, "midday");
const BUILT_IN_DARK = tokensOf(DEFAULT_THEME, true, "midday");
/** `fg` at `alpha` over `bg`, rounded to 8 bits a channel as drawn. */
const onto = (fg: { r: number; g: number; b: number }, alpha: number, bg: { r: number; g: number; b: number }) =>
  parseColor(`#${(["r", "g", "b"] as const).map((k) => Math.round((fg[k] * alpha + bg[k] * (1 - alpha)) * 255).toString(16).padStart(2, "0")).join("")}`)!.rgb;
const withMaterials = (materials: unknown, extra: Record<string, unknown> = {}): Theme => themeFrom({ theme: { ...extra, materials } });

/** A record with every material set, each inside its range. */
const FULL = {
  radius: { control: "pill", input: "6px", card: 22 },
  border: "1.5px",
  shadow: { card: "0 1px 2px rgb(0 0 0 / 0.1), 0 12px 32px -12px rgb(0 0 0 / 0.34)", sheet: "none", seg: "inset 0 0 0 1px #00000022" },
  type: { titleWeight: 700, scale: 1.25, titleTrack: "-0.03em", label: "caps" as const },
  motion: { quick: 120, state: "160ms", sheet: 240, ease: [0.2, 0.9, 0.1, 1] },
  ground: "linear-gradient(180deg, #f6efe2, #e9dcc6)",
  texture: "grain",
  textureStrength: 0.08,
};

// ── The grammars ──

describe("each material's grammar", () => {
  it("reads values inside its range, written back in one form", () => {
    expect(radiusOf(0)).toBe("0px");
    expect(radiusOf("0")).toBe("0px");
    expect(radiusOf(12)).toBe("12px");
    expect(radiusOf("12.5px")).toBe("12.5px");
    expect(radiusOf(28)).toBe("28px");
    expect(radiusOf("pill", true)).toBe("999px");
    expect(borderOf("1.5px")).toBe("1.5px");
    expect(borderOf(2)).toBe("2px");
    expect(shadowOf("none")).toBe("none");
    expect(shadowOf("0 1px 2px #000")).toBe("0 1px 2px #000");
    expect(shadowOf("inset 0 0 0 1px rgb(0, 0, 0, .2), 0 -16px 40px -24px oklch(0.2 0.01 60 / 0.3)")).toBe("inset 0 0 0 1px rgb(0, 0, 0, .2), 0 -16px 40px -24px oklch(0.2 0.01 60 / 0.3)");
    expect(titleWeightOf(300)).toBe(300);
    expect(titleWeightOf("800")).toBe(800);
    expect(scaleOf(1.125)).toBe(1.125);
    expect(scaleOf("1.333")).toBe(1.333);
    expect(msOf(0)).toBe(0);
    expect(msOf("400ms")).toBe(400);
    expect(easeOf([0, -1, 1, 2])).toEqual([0, -1, 1, 2]);
    expect(easeOf("cubic-bezier(0.23, 1, 0.32, 1)")).toEqual([0.23, 1, 0.32, 1]);
    expect(groundOf("radial-gradient(circle at top, #fff, #eee, #ddd)")).toBe("radial-gradient(circle at top, #fff, #eee, #ddd)");
    expect(groundOf("linear-gradient(to bottom right, #fff, rgb(240 230 220))")).toBe("linear-gradient(to bottom right, #fff, rgb(240 230 220))");
    expect(textureOf("linen")).toBe("linen");
    expect(textureStrengthOf(0.12)).toBe(0.12);
  });

  it("reads what it wrote back as the same thing (a record round-trips)", () => {
    const m = materialsOf(FULL)!;
    expect(materialsOf(m)).toEqual(m);
    expect(themeFrom({ theme: recordOf(withMaterials(FULL)) })).toEqual(withMaterials(FULL));
  });

  it("refuses values just outside each range", () => {
    for (const v of [-1, 28.01, "29px", "-1px", "12", "12em", "pill"]) expect(radiusOf(v), String(v)).toBeNull();
    for (const v of ["0.5px", "3px", "1", "1.25px", 0]) expect(borderOf(v), String(v)).toBeNull();
    for (const v of [
      "0 65px 2px #000", "0 -65px 2px #000", "0 1px -2px #000", "0 1px 2px 3px 4px #000", "0 #000", "1 1px #000",
      "0 1px 2px #000, 0 1px 2px #000, 0 1px 2px #000, 0 1px 2px #000", "0 1px 2px", "#000 0 1px 2px", "0 1px 2px inset #000",
    ]) expect(shadowOf(v), v).toBeNull();
    for (const v of [299, 801, 500.5, "bold", "1e3"]) expect(titleWeightOf(v), String(v)).toBeNull();
    for (const v of [1.124, 1.334, 2, 0, "1.2e0"]) expect(scaleOf(v), String(v)).toBeNull();
    for (const v of [-1, 401, "1s", "401ms", Infinity, NaN]) expect(msOf(v), String(v)).toBeNull();
    for (const v of [[1.01, 0, 0, 1], [-0.01, 0, 0, 1], [0, 2.01, 1, 1], [0, 0, 1, -1.01], [0, 0, 1], [0, 0, 1, 1, 1], "ease-in", "steps(4)"]) expect(easeOf(v), JSON.stringify(v)).toBeNull();
    for (const v of [
      "linear-gradient(#fff)", "linear-gradient(#1, #2)", `linear-gradient(${Array(7).fill("#fff").join(", ")})`, "conic-gradient(#fff, #000)",
      "repeating-linear-gradient(#fff, #000)", "linear-gradient(#fff 10%, #000)", "linear-gradient(1000deg, #fff, #000)", "linear-gradient(to middle, #fff, #000)",
      "radial-gradient(circle 20px, #fff, #000)", "linear-gradient(#fff, #000) , linear-gradient(#fff, #000)",
    ]) expect(groundOf(v), v).toBeNull();
    for (const v of ["noise", "GRAIN", "", 1]) expect(textureOf(v), String(v)).toBeNull();
    for (const v of [0.121, -0.01, 1]) expect(textureStrengthOf(v), String(v)).toBeNull();
    expect(RANGES.radius).toEqual([0, 28]);
  });
});

// ── The abuse corpus: none passes, each is the built-in value ──

/** Each material's place in the record, a value that reads there, and the tokens it moves. */
const PATHS: { path: string[]; ok: unknown; tokens: string[] }[] = [
  { path: ["radius", "control"], ok: "12px", tokens: ["radius-control", "radius-seg", "radius-seg-inner", "radius-button"] },
  { path: ["radius", "input"], ok: "12px", tokens: ["radius-input", "radius-field", "radius-entry"] },
  { path: ["radius", "card"], ok: "12px", tokens: ["radius-card"] },
  { path: ["border"], ok: "2px", tokens: ["border-w", "divider-w", "line-card", "card-edges"] },
  { path: ["shadow", "card"], ok: "0 1px 2px #000", tokens: ["shadow-card"] },
  { path: ["shadow", "sheet"], ok: "0 1px 2px #000", tokens: ["shadow-sheet"] },
  { path: ["shadow", "seg"], ok: "0 1px 2px #000", tokens: ["shadow-seg"] },
  { path: ["type", "titleWeight"], ok: "700", tokens: ["title-weight"] },
  { path: ["type", "scale"], ok: "1.25", tokens: ["k-display", "k-title", "k-head", "k-lead", "k-small", "k-label"] },
  { path: ["type", "titleTrack"], ok: "-0.03em", tokens: ["title-track"] },
  { path: ["type", "label"], ok: "caps", tokens: ["label-transform", "label-track"] },
  { path: ["motion", "quick"], ok: "120ms", tokens: ["m-quick"] },
  { path: ["motion", "state"], ok: "120ms", tokens: ["m-state"] },
  { path: ["motion", "sheet"], ok: "120ms", tokens: ["m-sheet"] },
  { path: ["motion", "ease"], ok: "cubic-bezier(0.2, 0.9, 0.1, 1)", tokens: ["m-ease"] },
  { path: ["ground"], ok: "linear-gradient(180deg, #f6efe2, #e9dcc6)", tokens: ["ground-image"] },
  { path: ["texture"], ok: "dots", tokens: ["texture"] },
];
const ATTACKS = ["url(https://x.example/a.png)", "var(--accent)", "attr(data-x)", "env(safe-area-inset-top)", "image-set(\"x.png\" 1x)", ";", "}", "/*", "\\", "{", "</style><script>alert(1)</script>", "expression(alert(1))", "-webkit-image-set(\"x\" 1x)", "\\75 rl(x)"];
const at = (path: string[], v: unknown): Record<string, unknown> => (path.length === 1 ? { [path[0]]: v } : { [path[0]]: { [path[1]]: v } });

/** Every way to set an attack into a value that otherwise reads: alone, before, after, in the middle, and as a
 *  10,000-character value. */
function corpus(ok: unknown): unknown[] {
  const s = String(ok);
  const mid = Math.floor(s.length / 2);
  const out: unknown[] = ["x".repeat(10_000), `${s}${" ".repeat(10_000)}`, s.repeat(800), [s], { v: s }, null, true];
  for (const a of ATTACKS) out.push(a, `${a} ${s}`, `${s} ${a}`, `${s}${a}`, `${s.slice(0, mid)}${a}${s.slice(mid)}`, `${a}${"x".repeat(10_000)}`);
  return out;
}

describe("the abuse corpus (T-1256 Slice 2: no grammar admits a way out)", () => {
  it("every value in it, in every material, reads as nothing, and the screen draws the built-in value", () => {
    let tried = 0;
    for (const { path, ok, tokens } of PATHS) {
      // the value that reads does move its tokens (or this test would prove nothing)
      const good = tokensOf(withMaterials(at(path, ok)), false, "midday");
      expect(tokens.some((k) => good[k as keyof typeof good] !== BUILT_IN_LIGHT[k as keyof typeof BUILT_IN_LIGHT]), path.join(".")).toBe(true);
      for (const bad of corpus(ok)) {
        tried++;
        const t = withMaterials(at(path, bad));
        expect(t.materials, `${path.join(".")} = ${String(bad).slice(0, 80)}`).toBeUndefined();
        for (const dark of [false, true]) {
          const drawn = tokensOf(t, dark, "midday");
          const built = dark ? BUILT_IN_DARK : BUILT_IN_LIGHT;
          for (const k of TOKEN_KEYS) expect(drawn[k], `${path.join(".")} → --${k}`).toBe(built[k]);
        }
      }
    }
    expect(tried).toBeGreaterThan(1000);
  });

  it("answers at once on a value built to be slow (ReDoS guard)", () => {
    const slow = [
      `0 ${"1".repeat(5000)}px 2px #000`, `linear-gradient(${"(".repeat(5000)}`, `cubic-bezier(${"1,".repeat(5000)})`,
      `${"0 ".repeat(5000)}#000`, `linear-gradient(${"#fff, ".repeat(2000)}#000)`, `inset ${"-".repeat(10000)}`,
    ];
    const start = performance.now();
    for (const v of slow) { shadowOf(v); groundOf(v); easeOf(v); radiusOf(v); msOf(v); materialsOf({ shadow: { card: v }, ground: v, motion: { ease: v } }); }
    expect(performance.now() - start).toBeLessThan(200);
  });

  it("no token a theme record can reach holds a way out, whatever the record (hostile in every field)", () => {
    const hostile = (a: string) => ({
      look: a, scheme: a, accent: a, corners: a, density: a, motion: a, daylight: a,
      fonts: { serif: a, sans: a, mono: a, display: a }, colors: { bg: a, text: a, accent: a }, dark: { bg: a },
      materials: { radius: { control: a, input: a, card: a }, border: a, shadow: { card: a, sheet: a, seg: a }, type: { titleWeight: a, scale: a },
        motion: { quick: a, state: a, sheet: a, ease: a }, ground: `linear-gradient(${a}, #fff)`, texture: a, textureStrength: a },
    });
    for (const a of ATTACKS) {
      for (const dark of [false, true]) {
        const t = tokensOf(themeFrom({ theme: hostile(a) }), dark, "midday");
        const css = cssOf(t);
        for (const [k, v] of Object.entries(t)) {
          expect(String(v), `--${k} under ${a}`).not.toMatch(/url\(|var\(|attr\(|env\(|image-set|expression|[;{}\\<>]|\/\*/i);
        }
        expect(css).not.toMatch(/url\(|attr\(|env\(|image-set|expression|[\\<>]|\/\*/i);
      }
    }
  });
});

describe("a Theme made by hand, not read from a record", () => {
  it("still can't put a material that doesn't read into CSS: the tokens are worked out from it again", () => {
    const bad = { radius: { card: "var(--x)" }, border: "9px;}", shadow: { card: "url(https://x.example/a)" }, ground: "url(https://x.example/a)", texture: "url(x)", type: { titleWeight: "900;" }, motion: { ease: "url(x)" } };
    const t = { ...DEFAULT_THEME, materials: bad } as unknown as Theme;
    for (const dark of [false, true]) {
      const drawn = tokensOf(t, dark, "midday");
      for (const k of TOKEN_KEYS) expect(drawn[k], `--${k}`).toBe((dark ? BUILT_IN_DARK : BUILT_IN_LIGHT)[k]);
    }
  });
});

// ── What a record with materials draws ──

describe("a record with every material set", () => {
  it("draws each in the tokens the shell, the frame and an applet read", () => {
    const t = tokensOf(withMaterials(FULL), false, "midday");
    expect(t["radius-control"]).toBe("999px");
    expect(t["radius-seg"]).toBe("999px");
    expect(t["radius-input"]).toBe("6px");
    expect(t["radius-card"]).toBe("22px");
    expect(t["border-w"]).toBe("1.5px");
    expect(t["divider-w"]).toBe("1.5px");
    expect(t["line-card"]).toMatch(/^1\.5px solid /);
    expect(t["shadow-card"]).toBe(FULL.shadow.card);
    expect(t["shadow-sheet"]).toBe("none");
    expect(t["shadow-seg"]).toBe("inset 0 0 0 1px #00000022");
    expect(t["title-weight"]).toBe("700");
    expect(t["k-display"]).toBe("2.441");
    expect(t["k-title"]).toBe("1.953");
    expect(t["k-body"]).toBe("1");
    expect(t["k-label"]).toBe("0.8");
    expect(t["m-quick"]).toBe("120ms");
    expect(t["m-state"]).toBe("160ms");
    expect(t["m-sheet"]).toBe("240ms");
    expect(t["m-ease"]).toBe("cubic-bezier(0.2, 0.9, 0.1, 1)");
    expect(t["ground-image"]).toMatch(/^linear-gradient\(180deg, #[0-9a-f]{6}, #[0-9a-f]{6}\)$/);
    expect(t.texture).toMatch(/^url\("data:image\/svg\+xml,%3Csvg%20/);
    // and the frame's and the applets' CSS carries them, with the type scale and the times reading them
    const css = cssOf(t);
    expect(css).toContain("--radius-card:22px;");
    expect(css).toContain("--fs-head:calc(var(--size) * var(--k-head, 1.35));");
    expect(css).toContain("--t-quick:var(--m-quick, 150ms);");
    expect(css).not.toContain("<");
  });

  it("an unset material is today's value: the type scale, the times, no ground image or texture", () => {
    for (const [k, v] of Object.entries(TYPE_SCALE)) expect(BUILT_IN_LIGHT[`k-${k}` as "k-head"]).toBe(String(v));
    expect(BUILT_IN_LIGHT["m-quick"]).toBe("150ms");
    expect(BUILT_IN_LIGHT["m-state"]).toBe("200ms");
    expect(BUILT_IN_LIGHT["m-sheet"]).toBe("300ms");
    expect(BUILT_IN_LIGHT["m-ease"]).toBe("cubic-bezier(0.23, 1, 0.32, 1)");
    expect(BUILT_IN_LIGHT["ground-image"]).toBe("none");
    expect(BUILT_IN_LIGHT.texture).toBe("none");
  });

  it("clamps the ground so text reads (≥ 4.5:1) and quiet marks show (≥ 3:1) on every stop and everywhere between, light and dark", () => {
    const cases = [
      ["light", ["#000000", "#5a5a5a", "#ffffff"]], ["dark", ["#ffffff", "#9a9a9a", "#000000"]], ["light", ["rgb(200 0 0 / 0.5)", "#7f7f7f"]],
      // two hues blended in sRGB come out darker between than at either stop (review of T-1256 Slice 2)
      ["light", ["#ff0000", "#00ffff"]], ["light", ["#ff00ff", "#00ff00"]], ["light", ["#e0a0ff", "#a0ffa0"]], ["dark", ["#0000ff", "#ffff00"]],
      ["light", ["#ff0000", "#00ff00", "#0000ff", "#ffff00", "#00ffff", "#ff00ff"]],
    ] as const;
    // with no texture the inks are clamped to the plain ground, so the gradient alone has to make room
    for (const [scheme, stops] of cases) for (const textured of [false, true]) {
      const d = deriveFromTheme(withMaterials({ ground: `linear-gradient(${stops.join(", ")})`, ...(textured ? { texture: "dots", textureStrength: 0.12 } : {}) }, { scheme }), false);
      const drawn = [...d.groundImage.matchAll(/#[0-9a-f]{6}/g)].map((m) => parseColor(m[0])!.rgb);
      expect(drawn, d.groundImage).toHaveLength(stops.length);
      // and it stays a gradient: clamped, not given up for the plain ground
      expect(new Set(d.groundImage.match(/#[0-9a-f]{6}/g)).size, d.groundImage).toBeGreaterThan(1);
      // as the browser draws it: every stop, and 16 points between each two, in sRGB
      const along = drawn.flatMap((a, i) => (i === 0 ? [a] : Array.from({ length: 17 }, (_, j) => { const b = drawn[i - 1], t = j / 16; return { r: b.r + (a.r - b.r) * t, g: b.g + (a.g - b.g) * t, b: b.b + (a.b - b.b) * t }; })))
        .map((c) => parseColor(`#${[c.r, c.g, c.b].map((x) => Math.round(x * 255).toString(16).padStart(2, "0")).join("")}`)!.rgb);
      for (const ink of [d.colors.ink, d.colors.inkMuted, d.colors.accent, d.colors.danger, d.colors.success, d.colors.warning, d.colors.info]) {
        const worst = Math.min(...along.map((s) => contrastRatio(parseColor(ink)!.rgb, s)));
        expect(worst, `${ink} along ${stops.join(" → ")} (${scheme}): ${d.groundImage}`).toBeGreaterThanOrEqual(4.5);
      }
      expect(Math.min(...along.map((s) => contrastRatio(parseColor(d.colors.inkSubtle)!.rgb, s))), `subtle along ${stops.join(" → ")}`).toBeGreaterThanOrEqual(3);
      // a control's border, the ink at its alpha, as drawn over each colour
      const inkRgb = parseColor(d.colors.ink)!.rgb;
      expect(Math.min(...along.map((s) => contrastRatio(onto(inkRgb, d.colors.lineStrongAlpha, s), s))), `line along ${stops.join(" → ")}`).toBeGreaterThanOrEqual(3);
      // and where a texture mark falls (the ink at the drawn strength over the colour), text still reads
      const a = Number(/(?:fill-opacity|stroke-opacity|opacity)='([\d.]+)'/.exec(decodeURIComponent(d.texture))?.[1] ?? 0);
      for (const s of along) {
        const under = onto(inkRgb, a, s);
        for (const ink of [d.colors.ink, d.colors.inkMuted, d.colors.accent]) expect(contrastRatio(parseColor(ink)!.rgb, under), `${ink} on a mark at ${a} (${stops.join(" → ")})`).toBeGreaterThanOrEqual(4.5);
      }
      expect(auditContrast(d).every((c) => c.pass)).toBe(true);
    }
  });

  it("a see-through text colour, measured over the plain ground, still reads over each colour of the gradient as drawn", () => {
    // the stops are pushed away from the ink, so over each the ink as drawn reads at least as well as over the ground
    for (const [scheme, text, stops] of [["light", "rgba(0, 0, 0, 0.62)", "#ffffff, #8a8a8a"], ["dark", "rgba(255, 255, 255, 0.7)", "#000000, #6a6a6a"]] as const) {
      const d = deriveFromTheme(themeFrom({ theme: { scheme, [scheme === "light" ? "colors" : "dark"]: { text }, materials: { ground: `linear-gradient(${stops})` } } }), false);
      const ink = parseColor(d.colors.ink)!;
      expect(ink.alpha, d.colors.ink).toBeLessThan(1);
      const [a, b] = [...d.groundImage.matchAll(/#[0-9a-f]{6}/g)].map((m) => parseColor(m[0])!.rgb);
      for (let j = 0; j <= 32; j++) {
        const bg = onto({ r: a.r + (b.r - a.r) * (j / 32), g: a.g + (b.g - a.g) * (j / 32), b: a.b + (b.b - a.b) * (j / 32) }, 1, a);
        expect(contrastRatio(onto(ink.rgb, ink.alpha, bg), bg), `${d.colors.ink} over ${d.groundImage} at ${j / 32}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("finds the darkest colour between two stops, where a blend of two hues is darker than either (the gradient alone)", () => {
    const white = { r: 1, g: 1, b: 1 };
    // an ink that magenta and green each hold 4.5:1 against, and their sRGB midpoint (#808080) doesn't
    const grey = parseColor("#222222")!.rgb;
    for (const stops of [["#ff00ff", "#00ff00"], ["#ff0000", "#00ffff"], ["#0000ff", "#ffff00"]]) {
      const { css } = clampedGround(gradientOf(`linear-gradient(${stops.join(", ")})`)!, white, { inks: [grey], subtle: [], lines: [] }, false);
      const [a, b] = [...css.matchAll(/#[0-9a-f]{6}/g)].map((m) => parseColor(m[0])!.rgb);
      for (let j = 0; j <= 64; j++) {
        const t = j / 64;
        const c = parseColor(`#${(["r", "g", "b"] as const).map((k) => Math.round((a[k] + (b[k] - a[k]) * t) * 255).toString(16).padStart(2, "0")).join("")}`)!.rgb;
        expect(contrastRatio(grey, c), `${css} at ${t}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("clamps the inks to read where a texture mark falls, so the texture is drawn as strong as asked", () => {
    const strengthOf = (t: Theme) => Number(/opacity='([\d.]+)'/.exec(decodeURIComponent(deriveFromTheme(t, false).texture))?.[1] ?? 0);
    expect(strengthOf(withMaterials({ texture: "dots", textureStrength: 0.06 }))).toBe(0.06);
    for (const scheme of ["light", "dark"] as const) {
      // muted ink set right at the line on a plain ground is pushed further, to read on the strongest mark too
      const colors = scheme === "light" ? { bg: "#ffffff", muted: "#767676" } : { bg: "#000000", muted: "#767676" };
      const tight = withMaterials({ texture: "dots", textureStrength: 0.12 }, { scheme, [scheme === "light" ? "colors" : "dark"]: colors });
      const d = deriveFromTheme(tight, false);
      expect(strengthOf(tight), scheme).toBe(0.12);
      const under = onto(parseColor(d.colors.ink)!.rgb, 0.12, parseColor(d.colors.ground)!.rgb);
      for (const ink of [d.colors.ink, d.colors.inkMuted, d.colors.accent, d.colors.danger, d.colors.success, d.colors.warning, d.colors.info])
        expect(contrastRatio(parseColor(ink)!.rgb, under), `${ink} on a mark (${scheme})`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(parseColor(d.colors.inkSubtle)!.rgb, under)).toBeGreaterThanOrEqual(3);
      expect(auditContrast(d).every((c) => c.pass)).toBe(true);
    }
  });

  it("fits the texture fainter, or out, where the colours drawn leave no room for its mark (the guard)", () => {
    const white = { r: 1, g: 1, b: 1 }, black = { r: 0, g: 0, b: 0 };
    const grey = parseColor("#767676")!.rgb; // 4.54:1 on white
    const readers = { inks: [grey], subtle: [], lines: [] };
    const a = fittedStrength(0.12, black, [white], readers);
    expect(a).toBeGreaterThan(0);
    expect(a).toBeLessThan(0.01);
    expect(contrastRatio(grey, onto(black, a, white))).toBeGreaterThanOrEqual(4.5);
    expect(fittedStrength(0.12, black, [parseColor("#949494")!.rgb], readers)).toBe(0);
    expect(fittedStrength(0.06, black, [white], { inks: [black], subtle: [], lines: [] })).toBe(0.06);
    // never drawn above the strength checked: to three places, down
    expect(fittedStrength(0.0995, black, [white], { inks: [black], subtle: [], lines: [] })).toBe(0.099);
  });

  it("Daylight draws its own borders, no shadow, no ground image or texture, and keeps the corners and the type", () => {
    const t = tokensOf(onScreen(withMaterials(FULL), "daylight"), false, "midday");
    const day = tokensOf(onScreen(DEFAULT_THEME, "daylight"), false, "midday");
    expect(t["border-w"]).toBe(day["border-w"]);
    expect(t["shadow-card"]).toBe("none");
    expect(t["ground-image"]).toBe("none");
    expect(t.texture).toBe("none");
    expect(t["m-quick"]).toBe(day["m-quick"]);
    expect(t["radius-card"]).toBe("22px");
    expect(t["title-weight"]).toBe("700");
    expect(t["k-head"]).toBe(String(Number((1.25 ** 1.25).toFixed(3))));
    expect(t.motion).toBe("still");
  });

  it("the texture is one of the app's own tiles, still, in the ink; nothing a record writes", () => {
    for (const x of ["grain", "linen", "dots", "grid"] as const) {
      const img = textureImage(x, "#231d18", 0.06);
      expect(img).toMatch(/^url\("data:image\/svg\+xml,[^"()]*(?:url\(%23g\)[^"()]*)?"\)$/);
      const svg = decodeURIComponent(img.slice('url("data:image/svg+xml,'.length, -2)).replace("xmlns='http://www.w3.org/2000/svg'", "");
      expect(svg).toMatch(/^<svg /);
      expect(svg).not.toMatch(/<animate|<set|<style|<script|<foreignObject|href|https?:/i);
    }
    expect(textureImage("none", "#231d18")).toBe("none");
    expect(textureImage("dots", "url(x)")).toBe("none");
    expect(textureImage("dots", "#231d18", 0)).toBe("none");
  });
});

// ── Setups, writes, embeds ──

describe("materials through setups, writes and embeds", () => {
  it("a setup's materials lay over the person's, value by value; its `none` texture wins", () => {
    const mine = withMaterials({ radius: { card: 4 }, texture: "grain", textureStrength: 0.1, type: { scale: 1.2 } });
    const setup = bundleThemeOf({ materials: { radius: { input: 3 }, texture: "none", type: { titleWeight: 650 } }, accent: "sage" })!;
    expect(setup.materials).toEqual({ radius: { input: "3px" }, texture: "none", type: { titleWeight: 650 } });
    const t = resolveTheme(mine, setup);
    expect(t.materials).toEqual({ radius: { card: "4px", input: "3px" }, texture: "none", type: { scale: 1.2, titleWeight: 650 } });
    expect(tokensOf(t, false).texture).toBe("none");
    expect(bundleThemeOf({ materials: { ground: "url(x)" } })).toBeNull();
  });

  it("a tap in Settings keeps the note's materials as written, a later version's too; Depth and Texture set only theirs", () => {
    const raw = { look: "ink", materials: { radius: { card: "8px" }, faces: [{ family: "Mine" }], type: { label: "caps", scale: 1.2 } } };
    expect(withTodays(raw).materials).toEqual(raw.materials);
    const lifted = withMaterial(raw, "shadow", { card: "none", sheet: "none", seg: "none" });
    expect(lifted.materials).toEqual({ ...raw.materials, shadow: { card: "none", sheet: "none", seg: "none" } });
    const tex = withMaterial(withMaterial(raw, "texture", "dots"), "texture", undefined);
    expect(tex.materials).toEqual(raw.materials);
    expect(withMaterial({ look: "paper", materials: { texture: "grain", textureStrength: 0.1 } }, "texture", undefined).materials).toBeUndefined();
  });

  it("an embed never gets the host's materials: built-in corners, borders, shadows, type, times, no ground image", () => {
    const host = tokensOf(withMaterials(FULL), false) as unknown as Record<string, string>;
    const e = embedTokens(host, "terracotta");
    for (const k of [...MATERIAL_KEYS, "radius-card", "border-w", "shadow-card", "title-weight"]) expect(e[k], k).toBe(BUILT_IN_LIGHT[k as keyof typeof BUILT_IN_LIGHT]);
  });
});

// ── Kept as it was ──

const canon = (v: unknown): unknown => Array.isArray(v) ? v.map(canon) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon((v as Record<string, unknown>)[k])])) : v;
const h = (v: unknown) => createHash("sha256").update(JSON.stringify(canon(v) ?? null)).digest("hex").slice(0, 32);

describe("every existing record draws exactly as before materials (compat.fixture.json, made from 701935c0)", () => {
  const fixture = JSON.parse(readFileSync(join(process.cwd(), "src", "theme", "compat.fixture.json"), "utf8"));
  const before = new Set<string>(fixture.keys);
  /** The tokens there were then, and the facts beside them. */
  const then = (t: Record<string, unknown>) => Object.fromEntries(Object.entries(t).filter(([k]) => before.has(k) || !TOKEN_KEYS.includes(k as never)));
  const modes = (t: Theme) => ({ light: h(then(tokensOf(t, false, "midday"))), dark: h(then(tokensOf(t, true, "midday"))), daylight: h(then(tokensOf(onScreen(t, "daylight"), false, "midday"))) });

  it("the built-in theme's tokens, value for value", () => {
    expect(then(BUILT_IN_LIGHT)).toEqual(fixture.builtIn.light);
    expect(then(BUILT_IN_DARK)).toEqual(fixture.builtIn.dark);
    expect([...TOKEN_KEYS].filter((k) => !before.has(k))).toEqual([...MATERIAL_KEYS]);
  });

  it("each personal record reads to the same theme and draws the same tokens, light, dark and Daylight", () => {
    for (const [name, raw] of Object.entries(PERSONAL_CASES)) {
      const t = themeFrom({ theme: raw });
      expect(t.materials, name).toBeUndefined();
      expect({ theme: h(t), ...modes(t) }, name).toEqual(fixture.personal[name]);
    }
  });

  it("each setup theme reads to the same overlay, and over a personal theme draws the same tokens", () => {
    const base = themeFrom({ theme: PERSONAL_CASES.colours });
    for (const [name, raw] of Object.entries(SETUP_CASES)) {
      const o = bundleThemeOf(raw);
      const t = resolveTheme(base, o);
      expect({ overlay: h(o), theme: h(t), ...modes(t) }, name).toEqual(fixture.setup[name]);
    }
  });

  it("the safe surfaces' tokens are the same", () => {
    expect({ light: h(then(safeTokensOf(false, false))), dark: h(then(safeTokensOf(true, false))), daylight: h(then(safeTokensOf(false, true))) }).toEqual(fixture.safe);
  });
});
