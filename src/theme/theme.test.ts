import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_ACCENT,
  auditContrast,
  deriveFromTheme,
  DEFAULT_LOOK,
  DEFAULT_THEME,
  HOURS,
  MOTION,
  TOKEN_KEYS,
  cssOf,
  fromV1,
  hourOf,
  isColor,
  isFontStack,
  migrateStoredTheme,
  onScreen,
  recordOf,
  themeFrom,
  tokensOf,
  withLook,
  withAccent,
  withTodays,
} from "./theme";
import { parseColor, parseHex, rgbToOklch } from "./derive";
import { THEME_KEY, _resetThemeStoreForTest, tokensNow, themeNow } from "./store";

describe("the theme record", () => {
  it("absent, or not a record, is the built-in theme (Paper, soft 10px, terracotta)", () => {
    for (const m of [undefined, null, {}, { theme: "red" }, { theme: [] }]) {
      expect(themeFrom(m)).toEqual(DEFAULT_THEME);
    }
    expect(DEFAULT_THEME.look).toBe("paper");
    expect(DEFAULT_THEME.accent).toBe(DEFAULT_ACCENT);
    expect(DEFAULT_THEME.corners).toBe("soft");
    expect(DEFAULT_THEME.density).toBe("regular");
    expect(DEFAULT_THEME.daylight).toBe(false);
  });

  it("a partial record changes only what it gives", () => {
    const t = themeFrom({ theme: { look: "ink", accent: "sage", corners: "sharp", density: "roomy", scheme: "dark" } });
    expect(t.look).toBe("ink");
    expect(t.accent).toBe("sage");
    expect(t.corners).toBe("sharp");
    expect(t.density).toBe("roomy");
    expect(t.scheme).toBe("dark");
    expect(t.fonts).toEqual(DEFAULT_THEME.fonts);
  });

  it("a value that doesn't read is the built-in value, and the rest stand", () => {
    const t = themeFrom({
      theme: {
        look: "sepia",
        accent: "url(https://x.example/a.png)",
        colors: { accent: "url(https://x.example/a.png)", bg: "#eceee9" },
        fonts: { serif: "x;}body{display:none" },
        density: "huge",
        scheme: "sepia",
        corners: "oval",
      },
    });
    expect(t.look).toBe(DEFAULT_LOOK);
    expect(t.accent).toBe(DEFAULT_ACCENT);
    expect(t.colors).toEqual({ bg: "#eceee9" });
    expect(t.fonts.serif).toBe(DEFAULT_THEME.fonts.serif);
    expect(t.density).toBe("regular");
    expect(t.scheme).toBe("system");
    expect(t.corners).toBe("soft");
  });

  it("what the person starts from reads back as the built-in theme", () => {
    expect(themeFrom({ theme: recordOf(DEFAULT_THEME) })).toEqual(DEFAULT_THEME);
  });
});

describe("fromV1() backwards-compatibility migration for existing users", () => {
  it("migrates legacy looks losslessly: almanac → paper, book → paper, daylight → paper + daylight:true", () => {
    const almanac = fromV1({ look: "almanac", scheme: "dark", density: "compact", motion: "flowing" });
    expect(almanac.look).toBe("paper");
    expect(almanac.daylight).toBe(false);
    expect(almanac.scheme).toBe("dark");
    expect(almanac.density).toBe("compact");
    expect(almanac.motion).toBe("flowing");

    const book = fromV1({ look: "book", scheme: "light", density: "roomy" });
    expect(book.look).toBe("paper");
    expect(book.daylight).toBe(false);
    expect(book.scheme).toBe("light");
    expect(book.density).toBe("roomy");

    const daylight = fromV1({ look: "daylight", density: "regular" });
    expect(daylight.look).toBe("paper");
    expect(daylight.daylight).toBe(true);
    expect(daylight.motion).toBe("still");
    const dt = tokensOf(daylight, false);
    expect(dt.daylight).toBe("true");
    expect(dt.ground).toBe("#ffffff");
    expect(dt.ink).toBe("#000000");
    // v1's Daylight look had a dark palette: a dark device (or a dark scheme) keeps it, white on black
    const night = tokensOf(fromV1({ look: "daylight", scheme: "dark" }), false);
    expect([night.scheme, night.ground, night.ink, night.look]).toEqual(["dark", "#000000", "#ffffff", "daylight"]);
    expect(dt.motion).toBe("still");
  });

  it("migrates density aliases (comfortable → regular, spacious → roomy)", () => {
    expect(fromV1({ density: "comfortable" }).density).toBe("regular");
    expect(fromV1({ density: "spacious" }).density).toBe("roomy");
  });

  it("strips untouched v1 Make-this-look-mine palette dumps while preserving real user color overrides", () => {
    // Full v1 paper dump written by Make this look mine when the user only changed density
    const v1PaperDump = {
      look: "paper",
      density: "roomy",
      scheme: "dark",
      motion: "flowing",
      colors: { bg: "#fbf8f1", surface: "#ffffff", text: "#27221d", muted: "#6b6459", line: "#e6ddcc", accent: "#36627d", danger: "#a3341f" },
      dark: { bg: "#1a1814", surface: "#24211c", text: "#ede6d9", muted: "#a89f90", line: "#3a352d", accent: "#8fbad3", danger: "#f08f7f" },
      tokens: {},
    };
    const migrated = fromV1(v1PaperDump);
    expect(migrated.look).toBe("paper");
    expect(migrated.density).toBe("roomy");
    expect(migrated.scheme).toBe("dark");
    expect(migrated.accent).toBe(DEFAULT_ACCENT);
    expect(migrated.colors).toBeUndefined();
    expect(migrated.dark).toBeUndefined();

    // Full earlier moss-on-cream paper dump (pre-sky)
    const earlierDump = {
      look: "paper",
      colors: { bg: "#f2ede2", surface: "#fbf8f1", text: "#1d1a16", muted: "#6d665a", line: "#d9d1c1", accent: "#4f6b3a", danger: "#9a3324" },
      dark: { bg: "#171613", surface: "#201e1a", text: "#ece7dc", muted: "#a59d8e", line: "#3a362f", accent: "#a3bf8a", danger: "#f08f7f" },
    };
    expect(fromV1(earlierDump).colors).toBeUndefined();
    expect(fromV1(earlierDump).dark).toBeUndefined();

    // Full almanac dump with a custom user-chosen accent and bg
    const customAlmanac = {
      look: "almanac",
      colors: { bg: "#eceee9", surface: "#fbf8f1", text: "#1d1a16", muted: "#6d665a", line: "#d9d1c1", accent: "#2f5470", danger: "#9a3324" },
      dark: { bg: "#171613", surface: "#201e1a", text: "#ece7dc", muted: "#a59d8e", line: "#3a362f", accent: "#a3bf8a", danger: "#f08f7f" },
    };
    const mCustom = fromV1(customAlmanac);
    expect(mCustom.look).toBe("paper");
    expect(mCustom.accent).toBe("#2f5470");
    expect(mCustom.colors).toEqual({ bg: "#eceee9" });
    expect(mCustom.dark).toBeUndefined();
    const tok = tokensOf(mCustom, false);
    expect(tok.bg).toBe("#eceee9");
    expect(tok.accent).toBe("#2f5470");
  });

  it("gracefully maps or ignores deprecated v1 STYLE_TOKENS without throwing or crashing", () => {
    // Sharp corners hint from v1 book/almanac style override
    expect(fromV1({ look: "book", tokens: { "radius-card": "0px", "line-head": "3px double var(--text)", "label-caps": "all-small-caps" } }).corners).toBe("sharp");
    // Round corners hint
    expect(fromV1({ tokens: { "radius-button": "999px", "radius-card": "18px" } }).corners).toBe("round");
    // Custom primary hex promoted to accent when no custom colors.accent
    expect(fromV1({ tokens: { primary: "#6d4575", "shadow-card": "none", "sky-top": "#123456" } }).accent).toBe("plum");
    // Hostile or malformed v1 tokens never throw and never leak into CSS
    const hostile = fromV1({
      look: "almanac",
      tokens: {
        primary: "url(https://evil.example/x.png)",
        "line-row": "1px solid var(--accent);}body{display:none",
        "radius-card": 42,
        nested: { deep: true },
        nope: null,
      },
    });
    expect(hostile.look).toBe("paper");
    expect(hostile.accent).toBe(DEFAULT_ACCENT);
    const css = cssOf(tokensOf(hostile, false));
    expect(css).not.toContain("evil.example");
    expect(css).not.toContain("display:none");
  });

  it("upgrades untouched v1 system font stacks while keeping custom chosen fonts", () => {
    const earlier = {
      serif: `"Iowan Old Style", "Palatino Linotype", Palatino, "Noto Serif", Georgia, serif`,
      sans: `system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", sans-serif`,
      mono: "ui-monospace, monospace",
    };
    const t = themeFrom({ theme: { fonts: earlier } });
    expect(t.fonts.serif).toBe(DEFAULT_THEME.fonts.serif);
    expect(t.fonts.sans).toBe(DEFAULT_THEME.fonts.sans);
    expect(t.fonts.mono).toBe("ui-monospace, monospace");
    expect(themeFrom({ theme: { fonts: { serif: `"Iowan Old Style", Georgia, serif` } } }).fonts.serif).toBe(`"Iowan Old Style", Georgia, serif`);

    const back = withTodays({ look: "book", density: "roomy", fonts: { ...earlier, sans: "Inter, sans-serif" }, tokens: { "line-row": "1px dotted var(--muted)" } });
    expect(back.look).toBe("paper");
    expect(back.density).toBe("roomy");
    expect((back.fonts as Record<string, string>).serif).toBe(DEFAULT_THEME.fonts.serif);
    expect((back.fonts as Record<string, string>).sans).toBe("Inter, sans-serif");
    // what this version no longer reads stays in the note, for an older Parachute on another device
    expect(back.tokens).toEqual({ "line-row": "1px dotted var(--muted)" });
  });

  it("migrates legacy localStorage payloads safely via migrateStoredTheme()", () => {
    const legacyJson = JSON.stringify({
      vault: "https://cloud.example kitchen",
      noteId: "note-theme-1",
      theme: {
        look: "daylight",
        scheme: "dark",
        density: "compact",
        colors: { bg: "#ffffff", surface: "#ffffff", text: "#000000", muted: "#333333", line: "#555555", accent: "#000000", danger: "#000000" },
        tokens: { "line-card": "2px solid var(--text)", "radius-card": "10px" },
      },
    });
    const migrated = migrateStoredTheme(legacyJson);
    expect(migrated).not.toBeNull();
    expect(migrated!.vault).toBe("https://cloud.example kitchen");
    expect(migrated!.noteId).toBe("note-theme-1");
    expect(migrated!.theme.look).toBe("paper");
    expect(migrated!.theme.daylight).toBe(true);
    expect(migrated!.theme.density).toBe("compact");
    expect(migrated!.theme.motion).toBe("still");

    // Corrupted / invalid localStorage entries return null without throwing
    expect(migrateStoredTheme("{bad json")).toBeNull();
    expect(migrateStoredTheme(null)).toBeNull();
    expect(migrateStoredTheme({})).toBeNull();
    expect(migrateStoredTheme({ vault: 123 })).toBeNull();
  });

  it("keeps every colour a v2 record gives, even one equal to an old built-in (only a v1 palette dump is stripped)", () => {
    // as an agent writes it today: one colour, which happens to be v1 Paper's surface and accent
    const t = fromV1({ look: "ink", colors: { surface: "#ffffff", accent: "#36627d" } });
    expect(t.colors).toEqual({ surface: "#ffffff" });
    expect(t.accent).toBe("slate"); // the accent colour reads as its preset
    expect(tokensOf(t, false).surface).toBe("#ffffff");
    // a v1 record with the same partial palette still strips (a legacy look or `tokens` mark it as v1)
    expect(fromV1({ look: "almanac", colors: { surface: "#fbf8f1" } }).colors).toBeUndefined();
    // once written by this version (it keeps the old `tokens` for an older Parachute) it is v2: the colour stays
    const written = withTodays({ look: "almanac", tokens: {} });
    expect(fromV1({ ...written, colors: { bg: "#fbf8f1" } }).colors).toEqual({ bg: "#fbf8f1" });
    // a v2 record that gives all seven colours gives seven choices
    const seven = { bg: "#fbf8f1", surface: "#ffffff", text: "#27221d", muted: "#6b6459", line: "#e6ddcc", accent: "#36627d", danger: "#a3341f" };
    expect(fromV1({ accent: "slate", colors: seven }).colors).toEqual(seven);
  });

  it("a density or look named after an object's own property is a value that doesn't read, never a function in the tokens", () => {
    for (const v of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
      const t = fromV1({ density: v, look: v, colors: { bg: "#123456" }, tokens: {} });
      expect(t.density, v).toBe("regular");
      // the tokens go to every frame by postMessage, which can't send a function
      expect(() => structuredClone(tokensOf(t, false)), v).not.toThrow();
    }
  });

  it("choosing an accent clears an accent colour set by hand, in light and dark, and keeps the rest", () => {
    const v1 = { look: "paper", tokens: { "line-row": "1px dotted var(--muted)" }, colors: { accent: "#88ccff", bg: "#eceee9" }, dark: { accent: "oklch(0.7 0.1 250)" }, extra: 1 };
    const out = withAccent(v1, "sage");
    expect(out.accent).toBe("sage");
    expect(out.colors).toEqual({ bg: "#eceee9" });
    expect(out.dark).toBeUndefined();
    expect(out.extra).toBe(1);
    expect(out.tokens).toEqual(v1.tokens);
    const t = fromV1(out);
    for (const dark of [false, true]) expect(tokensOf(t, dark).primary).toBe(tokensOf({ ...DEFAULT_THEME, accent: "sage" }, dark).primary);
    expect(tokensOf(t, true).accent).toBe(tokensOf({ ...DEFAULT_THEME, accent: "sage" }, true).accent);
  });

  it("gives an applet the v1 style tokens as values, in code as in CSS", () => {
    const k = tokensOf(DEFAULT_THEME, false);
    expect(k["card-fill"]).toBe(k.surface);
    expect(k["radius-button"]).toBe("10px");
    expect(k["line-row"]).toBe(`1px solid ${k.line}`);
    expect(k["sky-top"]).toBe(k.ground);
    expect(cssOf(k)).toContain(`--card-fill:${k.surface};`);
  });

  it("reads an accent's preset name in any case, and a hex with alpha as the solid colour", () => {
    expect(fromV1({ accent: "Sage" }).accent).toBe("sage");
    expect(fromV1({ accent: "#446B4BFF" }).accent).toBe("sage");
    expect(fromV1({ accent: "#abcd" }).accent).toBe("#aabbcc");
    expect(fromV1({ accent: "nonsense" }).accent).toBe(DEFAULT_ACCENT);
  });

  it("keeps --radius the density's corner (as in v1), so an applet's card never turns into a pill under Round", () => {
    const round = tokensOf({ ...DEFAULT_THEME, corners: "round" }, false);
    expect(round["radius-control"]).toBe("999px");
    expect(round.radius).toBe("10px");
    expect(tokensOf({ ...DEFAULT_THEME, density: "compact" }, false).radius).toBe("8px");
  });

  it("audits what is drawn: a record's own colours are audited and clamped to WCAG AA", () => {
    const lowContrast = fromV1({ look: "paper", scheme: "light", colors: { text: "#cccccc" } });
    // Unclamped override fails ink-on-ground contrast (proves overrides are audited, not ignored)
    const unclampedFailing = auditContrast(deriveFromTheme(lowContrast, false, { clamp: false })).filter((c) => !c.pass).map((c) => c.name);
    expect(unclampedFailing).toContain("ink on ground");
    // Default path clamps low-contrast overrides so every check passes >= AA
    const clamped = deriveFromTheme(lowContrast, false);
    expect(auditContrast(clamped).every((c) => c.pass)).toBe(true);
    // Already-accessible overrides stay untouched and are audited verbatim
    const accessible = fromV1({ look: "paper", scheme: "light", colors: { text: "#2b2118" } });
    const derived = deriveFromTheme(accessible, false);
    expect(derived.colors.ink).toBe("#2b2118");
    expect(auditContrast(derived).find((c) => c.name === "ink on ground")?.fg).toBe("#2b2118");
    expect(auditContrast(derived).every((c) => c.pass)).toBe(true);
  });

  it("withLook switches between paper and ink while preserving user choices", () => {
    const moved = withLook({ look: "almanac", accent: "sage", scheme: "dark", corners: "sharp", density: "roomy" }, "ink");
    expect(moved.look).toBe("ink");
    expect(moved.accent).toBe("sage");
    expect(moved.scheme).toBe("dark");
    expect(moved.corners).toBe("sharp");
    expect(moved.density).toBe("roomy");
  });
});

describe("the grammar (values end up in CSS the shell, the frame and applets apply)", () => {
  it("reads colours as hex or rgb/hsl/oklch/oklab of numbers", () => {
    for (const c of ["#abc", "#abcd", "#a1b2c3", "#a1b2c3d4", "rgb(10, 20, 30)", "rgb(10 20 30 / 50%)", "rgba(1,2,3,.5)", "hsl(120deg 30% 40%)", "oklch(0.6 0.1 140)", "oklab(0.5 -0.1 0.1)"]) {
      expect(isColor(c), c).toBe(true);
    }
  });

  it("refuses anything that could load a URL, reach another value, or break out", () => {
    for (const c of ["red", "url(x)", "var(--x)", "rgb(var(--a),1,2)", "#abcde", "#12345g", "rgb(1,2,3);}x{", "image-set(\"a.png\" 1x)", "attr(x)", "expression(alert(1))", "#fff;", "", 7, null, "rgb(1)", "rgb(1,2,3,4,5)"]) {
      expect(isColor(c), String(c)).toBe(false);
    }
  });

  it("answers at once on a value built to be slow (ReDoS guard)", () => {
    for (const v of ["rgb(" + "1".repeat(59) + "x", "hsl(" + "1.".repeat(29) + "x", "oklch(" + "1 ".repeat(28) + "/", "rgb(" + "1,".repeat(29) + ")"]) {
      const t = performance.now();
      expect(isColor(v)).toBe(false);
      expect(performance.now() - t, v).toBeLessThan(50);
    }
    const t = performance.now();
    isFontStack(Array.from({ length: 12 }, () => " a".repeat(24)).join(","));
    expect(performance.now() - t).toBeLessThan(50);
  });

  it("reads font stacks as family names only", () => {
    for (const k of ["serif", "sans", "mono", "display"] as const) expect(isFontStack(DEFAULT_THEME.fonts[k]), k).toBe(true);
    expect(themeFrom({ theme: { fonts: { sans: `Inter, ${DEFAULT_THEME.fonts.sans}` } } }).fonts.sans).toBe(`Inter, ${DEFAULT_THEME.fonts.sans}`);
    expect(isFontStack(`"EB Garamond", Georgia, serif`)).toBe(true);
    for (const f of [`x;}body{color:red`, `url(a.woff)`, `"unclosed, serif`, `a</style>`, `var(--x)`, "", `"a\\" b"`]) {
      expect(isFontStack(f), f).toBe(false);
    }
  });
});

describe("tokens & CSS generation", () => {
  it("follow the device's scheme unless the record names one", () => {
    const light = tokensOf(DEFAULT_THEME, false);
    const dark = tokensOf(DEFAULT_THEME, true);
    expect(light.scheme).toBe("light");
    expect(dark.scheme).toBe("dark");
    expect(light.ground).not.toBe(dark.ground);
    expect(tokensOf({ ...DEFAULT_THEME, scheme: "light" }, true).scheme).toBe("light");
    expect(tokensOf({ ...DEFAULT_THEME, scheme: "dark" }, false).scheme).toBe("dark");
  });

  it("give every token a value, emit --key declarations and legacy compatibility aliases", () => {
    const t = tokensOf(themeFrom({ theme: { density: "compact" } }), false);
    for (const k of TOKEN_KEYS) expect(t[k], k).toBeTruthy();
    expect(t.pad).toBe("12px");
    expect(t["radius-control"]).toBe("10px");
    expect(t.bg).toBe(t.ground);
    expect(t.text).toBe(t.ink);
    expect(t.muted).toBe(t["ink-muted"]);
    expect(t.primary).toBe(t["accent-solid"]);
    expect(t["on-primary"]).toBe(t["on-accent"]);
    const css = cssOf(t);
    for (const k of TOKEN_KEYS) expect(css).toContain(`--${k}:${t[k]};`);
    // Compatibility aliases for older third-party applets
    for (const legacy of ["--card-fill:", "--field-fill:", "--line-row:", "--radius-button:", "--radius-field:", "--sky-top:"]) {
      expect(css).toContain(legacy);
    }
    expect(css).not.toMatch(/[<>]/);
  });
});

describe("motion (4 canonical timing tokens: instant, quick, state, sheet)", () => {
  it("exposes exactly 4 timing tokens in MOTION plus curves and shift", () => {
    const timingKeys = Object.keys(MOTION).filter((k) => k.startsWith("t-"));
    expect(timingKeys).toEqual(["t-instant", "t-quick", "t-state", "t-sheet"]);
    expect(MOTION["t-instant"]).toBe("0ms");
    expect(parseInt(MOTION["t-quick"], 10)).toBeLessThanOrEqual(200);
    expect(parseInt(MOTION["t-state"], 10)).toBeLessThanOrEqual(250);
  });

  it("flows unless the record says still; anything else is flowing", () => {
    expect(DEFAULT_THEME.motion).toBe("flowing");
    expect(themeFrom({ theme: { motion: "still" } }).motion).toBe("still");
    for (const m of ["bouncy", "", 0, null, ["still"]]) {
      expect(themeFrom({ theme: { motion: m } }).motion, String(m)).toBe("flowing");
    }
    expect(tokensOf(themeFrom({ theme: { motion: "still" } }), false).motion).toBe("still");
  });

  it("every frame gets the 4 canonical times + compat aliases, all 0 under reduce-motion, still, or Daylight", () => {
    const css = cssOf(tokensOf(DEFAULT_THEME, false));
    // the three times and the out curve a theme's materials may set, read through `--m-*` with today's value as fallback
    const themed: Record<string, string> = { "t-quick": "m-quick", "t-state": "m-state", "t-sheet": "m-sheet", "ease-out": "m-ease" };
    for (const [k, v] of Object.entries(MOTION)) expect(css).toContain(themed[k] ? `--${k}:var(--${themed[k]}, ${v});` : `--${k}:${v};`);
    expect(css).toContain("--t-press:var(--t-quick);");
    expect(css).toContain("--t-page:var(--t-state);");
    expect(css).toContain(`@media (prefers-reduced-motion: reduce),(update: slow){:root{--t-instant:0ms;--t-quick:0ms;--t-state:0ms;--t-sheet:0ms;--t-step:0ms;--shift:0px;}}`);
    expect(css).toContain(`:root[data-motion="still"],:root[data-daylight="true"]{--t-instant:0ms;`);
    expect(css).not.toContain(`:root:not([data-motion="flowing"])`);
    expect(css).not.toMatch(/[<>]/);
  });

  it("a still or Daylight theme is still from a frame's first paint", () => {
    const stillCss = cssOf(tokensOf(themeFrom({ theme: { motion: "still" } }), false));
    expect(stillCss).toContain(`:root:not([data-motion="flowing"]){--t-instant:0ms;--t-quick:0ms;--t-state:0ms;--t-sheet:0ms;--t-step:0ms;--shift:0px;}`);
    const daylightCss = cssOf(tokensOf(onScreen(DEFAULT_THEME, "daylight"), false));
    expect(daylightCss).toContain(`:root:not([data-motion="flowing"]){--t-instant:0ms;--t-quick:0ms;--t-state:0ms;--t-sheet:0ms;--t-step:0ms;--shift:0px;}`);
  });
});

describe("this screen's own choice (theme.ts onScreen)", () => {
  it("Daylight on this screen overrides any theme, a dark one too, into black on white, 2px rules, still motion", () => {
    const t = themeFrom({ theme: { look: "ink", accent: "plum", scheme: "dark", corners: "sharp" } });
    const d = onScreen(t, "daylight");
    expect(d.daylight).toBe(true);
    expect(d.motion).toBe("still");
    expect(d.look).toBe("ink"); // keeps underlying look preference intact!
    const k = tokensOf(d, true);
    expect(k.daylight).toBe("true");
    expect(k.ground).toBe("#ffffff");
    expect(k.ink).toBe("#000000");
    expect(k.accent).toBe("#000000");
    // this screen's own Daylight (an e-paper screen) is black on white even on a device set to dark
    const screen = tokensOf(onScreen(DEFAULT_THEME, "daylight"), true);
    expect([screen.ground, screen.ink, screen.scheme]).toEqual(["#ffffff", "#000000", "light"]);
    expect(k["border-w"]).toBe("2px");
    expect(k["shadow-card"]).toBe("none");
    expect(k.motion).toBe("still");
    expect(onScreen(t, "theme")).toBe(t);
  });

  it("safeTokensNow stays pure Daylight when the drawn theme is Daylight even without device screen override (T-685 PR1)", async () => {
    const { safeTokensNow } = await import("./store");
    const daylightNote = tokensOf(fromV1({ look: "paper", daylight: true }), false);
    expect(daylightNote.daylight).toBe("true");
    const safe = safeTokensNow(daylightNote);
    expect(safe.daylight).toBe("true");
    expect(safe.ground).toBe("#ffffff");
    expect(safe.ink).toBe("#000000");
  });
});

describe("hour & display font compatibility", () => {
  it("maps clock hours cleanly to parts of the day", () => {
    const at = (h: number) => hourOf(new Date(2026, 10, 22, h, 30));
    expect([4, 5, 10, 11, 15, 16, 20, 21, 23].map(at)).toEqual(["night", "morning", "morning", "midday", "midday", "evening", "evening", "night", "night"]);
    expect(HOURS).toEqual(["morning", "midday", "evening", "night"]);
  });

  it("keeps Fraunces as the display face, Literata for reading, Instrument Sans for UI", () => {
    expect(DEFAULT_THEME.fonts.display).toMatch(/^"Fraunces"/);
    expect(DEFAULT_THEME.fonts.serif).toMatch(/^"Literata"/);
    expect(DEFAULT_THEME.fonts.sans).toMatch(/^"Instrument Sans"/);
    expect(cssOf(tokensOf(DEFAULT_THEME, false))).toContain("--display:");
  });
});

describe("store integration with legacy localStorage", () => {
  afterEach(() => {
    if (typeof localStorage !== "undefined") localStorage.clear();
    _resetThemeStoreForTest();
  });

  it("loads cleanly without crashing when localStorage holds legacy v1 theme data", () => {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(THEME_KEY, JSON.stringify({
      vault: "https://example.com kitchen",
      noteId: "n1",
      theme: { look: "almanac", tokens: { "line-row": "1px dotted var(--muted)" } },
    }));
    _resetThemeStoreForTest();
    expect(() => themeNow()).not.toThrow();
    expect(() => tokensNow()).not.toThrow();
    expect(tokensNow()["radius-control"]).toBe("10px");
  });
});

describe("personal-theme color override contrast clamping (T-798)", () => {
  const hueDistance = (a: string, b: string) => {
    const ha = rgbToOklch(parseHex(a)!).h;
    const hb = rgbToOklch(parseHex(b)!).h;
    const diff = Math.abs(ha - hb) % 360;
    return Math.min(diff, 360 - diff);
  };

  it("clamps adversarial low-contrast light overrides so every auditContrast check passes AA", () => {
    const cases: Array<{ label: string; raw: Record<string, unknown> }> = [
      {
        label: "white text/muted/accent/danger on white bg",
        raw: {
          look: "paper",
          scheme: "light",
          accent: "terracotta",
          colors: { bg: "#ffffff", surface: "#ffffff", text: "#ffffff", muted: "#f4f4f4", accent: "#ffff00", danger: "#ffefef" },
        },
      },
      {
        label: "yellow text and muted on paper",
        raw: {
          look: "paper",
          scheme: "light",
          colors: { text: "#ffff00", muted: "#ffee55" },
        },
      },
      {
        label: "invisible danger matching paper ground",
        raw: {
          look: "paper",
          scheme: "light",
          colors: { danger: "#f4f0e7" },
        },
      },
      {
        label: "translucent near-invisible text and danger",
        raw: {
          look: "paper",
          scheme: "light",
          colors: { text: "rgb(0 0 0 / 0.05)", muted: "#00000010", danger: "rgba(180, 30, 30, 0.08)" },
        },
      },
      {
        label: "dark bg override on light theme without surface override",
        raw: {
          look: "paper",
          scheme: "light",
          colors: { bg: "#0f172a" },
        },
      },
      {
        label: "conflicting dark bg and light surface with grey text",
        raw: {
          look: "paper",
          scheme: "light",
          colors: { bg: "#333333", surface: "#cccccc", text: "#888888", muted: "#777777", danger: "#998888" },
        },
      },
    ];

    for (const c of cases) {
      const derived = deriveFromTheme(fromV1(c.raw), false);
      const checks = auditContrast(derived);
      expect(checks).toHaveLength(31);
      const failures = checks.filter((x) => !x.pass);
      expect(
        failures.map((f) => `${f.name}: ${f.ratio}:1 < ${f.min}:1 (${f.fg} on ${f.bg})`),
        c.label,
      ).toEqual([]);
    }
  });

  it("clamps adversarial low-contrast dark overrides (near-black on ink, dark accent/danger) to AA", () => {
    const t = fromV1({
      look: "ink",
      scheme: "dark",
      accent: "slate",
      dark: {
        text: "#15171c",
        muted: "#22262e",
        accent: "#1d2230",
        danger: "#2b1010",
      },
    });
    const derived = deriveFromTheme(t, true);
    const failures = auditContrast(derived).filter((c) => !c.pass);
    expect(failures.map((f) => `${f.name}: ${f.ratio}:1 < ${f.min}:1 (${f.fg} on ${f.bg})`)).toEqual([]);
  });

  it("preserves user hue intent when clamping lightness", () => {
    // Pale pink danger on white -> darkened red-family hue, not replaced with unrelated color
    const lightDanger = deriveFromTheme(fromV1({ look: "paper", scheme: "light", colors: { bg: "#ffffff", surface: "#ffffff", danger: "#ff9999" } }), false);
    expect(auditContrast(lightDanger).every((c) => c.pass)).toBe(true);
    expect(hueDistance(lightDanger.colors.danger, "#ff9999")).toBeLessThan(15);

    // Dark blue text on dark navy -> lightened blue-family hue
    const darkText = deriveFromTheme(fromV1({ look: "ink", scheme: "dark", dark: { bg: "#0f172a", surface: "#1e293b", text: "#1e3a8a" } }), true);
    expect(auditContrast(darkText).every((c) => c.pass)).toBe(true);
    expect(hueDistance(darkText.colors.ink, "#1e3a8a")).toBeLessThan(15);
  });

  it("leaves already-accessible custom light, dark, and non-hex palettes completely untouched", () => {
    const lightColors = {
      bg: "#f4f1ea",
      surface: "#ffffff",
      text: "#1c1917",
      muted: "#57534e",
      line: "#d6d3d1",
      accent: "#1d4ed8",
      danger: "#b91c1c",
    };
    const lightDerived = deriveFromTheme(fromV1({ look: "paper", scheme: "light", accent: "slate", colors: lightColors }), false);
    expect(auditContrast(lightDerived).every((c) => c.pass)).toBe(true);
    expect(lightDerived.colors.ground).toBe(lightColors.bg);
    expect(lightDerived.colors.surface).toBe(lightColors.surface);
    expect(lightDerived.colors.ink).toBe(lightColors.text);
    expect(lightDerived.colors.inkMuted).toBe(lightColors.muted);
    expect(lightDerived.colors.line).toBe(lightColors.line);
    expect(lightDerived.colors.accent).toBe(lightColors.accent);
    expect(lightDerived.colors.danger).toBe(lightColors.danger);

    const darkColors = {
      bg: "#0f172a",
      surface: "#1e293b",
      text: "#f8fafc",
      muted: "#cbd5e1",
      line: "#334155",
      accent: "#38bdf8",
      danger: "#f87171",
    };
    const darkDerived = deriveFromTheme(fromV1({ look: "ink", scheme: "dark", accent: "slate", dark: darkColors }), true);
    expect(auditContrast(darkDerived).every((c) => c.pass)).toBe(true);
    expect(darkDerived.colors.ground).toBe(darkColors.bg);
    expect(darkDerived.colors.surface).toBe(darkColors.surface);
    expect(darkDerived.colors.ink).toBe(darkColors.text);
    expect(darkDerived.colors.inkMuted).toBe(darkColors.muted);
    expect(darkDerived.colors.line).toBe(darkColors.line);
    expect(darkDerived.colors.accent).toBe(darkColors.accent);
    expect(darkDerived.colors.danger).toBe(darkColors.danger);

    // Accessible non-hex CSS color syntax (rgb/hsl/oklch) passes through untouched and passes auditContrast
    const fnDerived = deriveFromTheme(
      fromV1({
        look: "paper",
        scheme: "light",
        accent: "slate",
        colors: { text: "rgb(28, 25, 23)", muted: "hsl(25deg 5% 32%)", danger: "oklch(0.45 0.16 25)" },
      }),
      false,
    );
    expect(auditContrast(fnDerived).every((c) => c.pass)).toBe(true);
    expect(fnDerived.colors.ink).toBe("rgb(28, 25, 23)");
    expect(fnDerived.colors.inkMuted).toBe("hsl(25deg 5% 32%)");
    expect(fnDerived.colors.danger).toBe("oklch(0.45 0.16 25)");
  });

  it("draws a see-through ground or surface as the opaque colour it was measured as", () => {
    const d = deriveFromTheme(fromV1({ look: "paper", scheme: "light", colors: { bg: "rgb(0 0 0 / 0.5)", surface: "#ffffff00" } }), false);
    expect(d.colors.ground).toMatch(/^#[0-9a-f]{6}$/);
    expect(d.colors.surface).toMatch(/^#[0-9a-f]{6}$/);
    expect(auditContrast(d).every((c) => c.pass)).toBe(true);
  });

  it("does not vouch for colour syntax browsers drop (legacy hsl without %, mixed legacy rgb)", () => {
    expect(parseColor("hsl(220, 20, 18)")).toBeNull();
    expect(parseColor("rgb(50%, 0, 0)")).toBeNull();
    expect(parseColor("hsl(220 20 18)")).not.toBeNull(); // the modern form takes bare numbers
    const d = deriveFromTheme(fromV1({ look: "ink", scheme: "dark", dark: { surface: "hsl(220, 20, 18)", text: "hsl(0, 0, 95)" } }), true);
    expect(d.colors.surface).not.toBe("hsl(220, 20, 18)");
    expect(d.colors.ink).not.toBe("hsl(0, 0, 95)");
    expect(auditContrast(d).every((c) => c.pass)).toBe(true);
  });
});

describe("the clamp holds for any palette an agent might write (T-798)", () => {
  // a seeded walk through random overrides, mid-tones and see-through values included: every audited pair passes
  it("passes every auditContrast pair over 6000 random override sets, light and dark", () => {
    let seed = 798;
    const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const hex = () => "#" + Array.from({ length: 3 }, () => Math.floor(rnd() * 256).toString(16).padStart(2, "0")).join("") + (rnd() < 0.15 ? Math.floor(rnd() * 256).toString(16).padStart(2, "0") : "");
    const keys = ["bg", "surface", "text", "muted", "accent", "danger"] as const;
    const failures: string[] = [];
    for (let i = 0; i < 6000; i++) {
      const o: Record<string, string> = {};
      for (const k of keys) if (rnd() < 0.6) o[k] = hex();
      const scheme = (["light", "dark", "system"] as const)[Math.floor(rnd() * 3)];
      const systemDark = rnd() < 0.5;
      const look = rnd() < 0.5 ? "paper" : "ink";
      const d = deriveFromTheme(fromV1({ look, scheme, colors: o, dark: o }), systemDark);
      const bad = auditContrast(d).filter((c) => !c.pass);
      if (bad.length) failures.push(`${JSON.stringify({ look, scheme, systemDark, o })}: ${bad.map((b) => `${b.name} ${b.ratio}`).join(", ")}`);
    }
    expect({ count: failures.length, first: failures.slice(0, 4) }).toEqual({ count: 0, first: [] });
  }, 20_000); // 6000 derives × 31 pairs: about 2 s alone, longer beside the whole suite
});
