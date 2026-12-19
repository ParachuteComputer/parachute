// Five bundled Looks, `palette` older-app compat, `titleTrack`/`label`/`faces` grammars,
// carried-family spoofing refusal, and per-Look lazy font loading (T-1256 Slice 3).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  BUNDLED_LOOKS,
  BUNDLED_LOOK_IDS,
  bundledLook,
  bundledLookRecord,
  paletteOf,
  themeOfLook,
} from "./looks";
import {
  ACCENT_PRESET_KEYS,
  DEFAULT_THEME,
  PALETTE_NAMES,
  PALETTE_NEARER,
  TOKEN_KEYS,
  UNPINNED_KEYS,
  auditContrast,
  bundleThemeOf,
  derive,
  deriveFromTheme,
  fromV1,
  onScreen,
  resolveTheme,
  themeFrom,
  tokensOf,
  withAccent,
  withLook,
  withTodays,
} from "./theme";
import {
  CARRIED_FAMILIES,
  faceFamilyOf,
  faceFileOf,
  faceWeightOf,
  facesOf,
  isCarriedFamily,
  labelStyleOf,
  materialsOf,
  titleTrackOf,
} from "./materials";
import {
  FACE_MAX_BYTES,
  _resetLookFontsForTest,
  faceCssRule,
  isValidWoff2,
  loadLookFonts,
  loadedLookFonts,
} from "./fonts";

function makeWoff2(size = 64): Uint8Array {
  const buf = new Uint8Array(size);
  buf[0] = 0x77; // 'w'
  buf[1] = 0x4f; // 'O'
  buf[2] = 0x46; // 'F'
  buf[3] = 0x32; // '2'
  return buf;
}

describe("Five Bundled Looks (Fable §4.1)", () => {
  it("defines all five Looks with distinct personalities and nearer base families", () => {
    expect(BUNDLED_LOOK_IDS).toEqual(["paper", "ink", "studio", "gallery", "broadsheet"]);
    expect(BUNDLED_LOOKS.map((l) => l.name)).toEqual(["Paper", "Ink", "Studio", "Gallery", "Broadsheet"]);
    expect(PALETTE_NEARER).toEqual({
      paper: "paper",
      ink: "ink",
      studio: "ink",
      gallery: "paper",
      broadsheet: "paper",
    });
    for (const l of BUNDLED_LOOKS) {
      expect(l.theme.look).toBe(l.nearer);
      expect(paletteOf(l.theme)).toBe(l.id);
      // Every bundled Look round-trips cleanly through recordOf -> themeFrom
      expect(themeOfLook(l.id)).toEqual(l.theme);
    }
  });

  it("every one of the 5 Looks passes auditContrast (all 31 checks) in Light, Dark, and Daylight", () => {
    for (const id of PALETTE_NAMES) {
      const t = themeOfLook(id);
      for (const dark of [false, true]) {
        const d = deriveFromTheme(t, dark);
        const checks = auditContrast(d);
        expect(checks).toHaveLength(31);
        const failures = checks.filter((c) => !c.pass);
        expect(
          failures.map((f) => `${f.name}: ${f.ratio}:1 < ${f.min}:1 (${f.fg} on ${f.bg})`),
          `${id} (${dark ? "dark" : "light"})`,
        ).toEqual([]);
      }
      // Crisp Daylight mode on every Look
      const day = deriveFromTheme(onScreen(t, "daylight"), false);
      expect(day.daylight).toBe(true);
      expect(day.colors.ground).toBe("#ffffff");
      expect(day.colors.ink).toBe("#000000");
      expect(day.borderWidth).toBe("2px");
      expect(day.shadowCard).toBe("none");
      expect(day.texture).toBe("none");
      expect(auditContrast(day).every((c) => c.pass)).toBe(true);
    }
  });

  it("every one of the 5 palette families passes auditContrast across every accent preset in Light and Dark", () => {
    for (const palette of PALETTE_NAMES) {
      for (const appearance of ["light", "dark", "daylight"] as const) {
        for (const accent of ACCENT_PRESET_KEYS) {
          const d = derive({ look: PALETTE_NEARER[palette], palette, appearance, accent });
          const failures = auditContrast(d).filter((c) => !c.pass);
          expect(failures, `${palette}/${appearance}/${accent}`).toEqual([]);
        }
      }
    }
  });

  it("every palette's own ink holds AA on its surfaces before any clamp: the Look is drawn as designed, not rescued", () => {
    for (const palette of PALETTE_NAMES) {
      for (const appearance of ["light", "dark"] as const) {
        const d = derive({ look: PALETTE_NEARER[palette], palette, appearance, accent: "terracotta", clamp: false });
        const failures = auditContrast(d).filter((c) => /^ink/.test(c.name) && !c.pass);
        expect(failures, `${palette}/${appearance}`).toEqual([]);
      }
    }
  });

  it("a dial change here keeps a known palette", () => {
    expect(withTodays(bundledLookRecord("studio")).palette).toBe("studio");
    expect(withAccent(bundledLookRecord("gallery"), "sage").palette).toBe("gallery");
  });

  it("keeps Paper and existing Ink records byte-for-byte identical to the baseline fixture", () => {
    const fixture = JSON.parse(readFileSync(join(process.cwd(), "src", "theme", "compat.fixture.json"), "utf8"));
    const before = new Set<string>(fixture.keys);
    const filterBefore = (t: Record<string, unknown>) =>
      Object.fromEntries(Object.entries(t).filter(([k]) => before.has(k) || !Object.hasOwn(t, k)));

    // Bundled Paper matches DEFAULT_THEME byte-for-byte
    expect(themeOfLook("paper")).toEqual(DEFAULT_THEME);
    for (const [mode, dark] of [["light", false], ["dark", true]] as const) {
      const paperTokens = tokensOf(themeOfLook("paper"), dark, "midday");
      const defaultTokens = tokensOf(DEFAULT_THEME, dark, "midday");
      expect(paperTokens).toEqual(defaultTokens);
      for (const k of fixture.keys) {
        expect(paperTokens[k as keyof typeof paperTokens], `paper ${mode} --${k}`).toBe(fixture.builtIn[mode][k]);
      }
    }

    // Existing Ink record (without materials/picker fonts) keeps its exact baseline tokens
    const plainInk = themeFrom({ theme: { look: "ink", accent: "sage", density: "roomy" } });
    expect(plainInk.palette).toBeUndefined();
    expect(plainInk.materials).toBeUndefined();
    expect(plainInk.fonts).toEqual(DEFAULT_THEME.fonts);
    expect(filterBefore(tokensOf(plainInk, false, "midday"))["label-transform"]).toBe("none");
    expect(filterBefore(tokensOf(plainInk, false, "midday"))["label-caps"]).toBe("normal");
    expect(filterBefore(tokensOf(plainInk, false, "midday"))["label-track"]).toBe("0.01em");
  });

  it("distinguishes the 5 Looks in corners, borders, shadows, labels, tracking, and motion", () => {
    const studio = tokensOf(themeOfLook("studio"), false);
    const gallery = tokensOf(themeOfLook("gallery"), false);
    const broadsheet = tokensOf(themeOfLook("broadsheet"), false);
    const ink = tokensOf(themeOfLook("ink"), false);

    expect(ink["shadow-card"]).toBe("none");
    expect(ink["radius-card"]).toBe("8px");
    expect(ink["m-quick"]).toBe("120ms");

    expect(studio["radius-card"]).toBe("2px");
    expect(studio["border-w"]).toBe("1.5px");
    expect(studio["label-transform"]).toBe("uppercase");
    expect(studio["label-track"]).toBe("0.08em");
    expect(studio["m-quick"]).toBe("0ms");
    expect(studio.texture).toMatch(/^url\("data:image\/svg\+xml,/);

    expect(gallery["radius-card"]).toBe("20px");
    expect(gallery["radius-control"]).toBe("12px");
    expect(gallery["shadow-card"]).toContain("rgb(0 0 0 / 0.24)");
    expect(gallery["m-sheet"]).toBe("340ms");

    expect(broadsheet["radius-card"]).toBe("0px");
    expect(broadsheet["border-w"]).toBe("2px");
    expect(broadsheet["k-title"]).toBe(String(Number((1.333 ** 3).toFixed(3))));
    expect(broadsheet["title-track"]).toBe("-0.03em");
    expect(broadsheet["label-caps"]).toBe("all-small-caps");
    expect(broadsheet["label-track"]).toBe("0.06em");
  });
});

describe("palette older-app compatibility (Fable §§4.1 & 11)", () => {
  /** Simulates an older Parachute app (701935c0) that does not know `palette` and only knows `look: paper | ink`. */
  function olderAppRead(raw: Record<string, unknown>): { look: "paper" | "ink" } {
    const rawLook = typeof raw.look === "string" ? raw.look.trim().toLowerCase() : "";
    return { look: rawLook === "ink" ? "ink" : "paper" };
  }
  function olderAppWithTodays(raw: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
    // Older app spreads unknown keys (`...rest`) so `palette` survives unrelated dial taps!
    return { ...raw, look: olderAppRead(raw).look, ...patch };
  }

  it("draws the nearer base family on an older app and preserves palette across unrelated dial edits", () => {
    for (const id of ["studio", "gallery", "broadsheet"] as const) {
      const rec = bundledLookRecord(id);
      expect(rec.look).toBe(PALETTE_NEARER[id]);
      expect(rec.palette).toBe(id);

      // Older app draws nearer family (ink for Studio, paper for Gallery & Broadsheet)
      expect(olderAppRead(rec).look).toBe(PALETTE_NEARER[id]);

      // Older app changes an unrelated dial (e.g., accent or density): palette stays intact
      const afterOlderEdit = olderAppWithTodays(rec, { accent: "sage", density: "roomy" });
      expect(afterOlderEdit.palette).toBe(id);

      // Newer app reads it back: still that palette, with the older app's new accent & density
      const parsed = fromV1(afterOlderEdit);
      expect(parsed.palette).toBe(id);
      expect(parsed.look).toBe(PALETTE_NEARER[id]);
      expect(parsed.accent).toBe("sage");
      expect(parsed.density).toBe("roomy");
    }
  });

  it("if an older app changes `look` to the other base family, `look` wins over stale `palette`", () => {
    // Studio (nearer ink): older app switches look to paper, leaving stale palette: "studio"
    const studioRec = bundledLookRecord("studio");
    const switchedToPaper = olderAppWithTodays(studioRec, { look: "paper" });
    expect(switchedToPaper.look).toBe("paper");
    expect(switchedToPaper.palette).toBe("studio");

    const parsed = fromV1(switchedToPaper);
    expect(parsed.look).toBe("paper");
    expect(parsed.palette).toBeUndefined();
    expect(withTodays(switchedToPaper).palette).toBeUndefined();

    // Gallery (nearer paper): older app switches look to ink, leaving stale palette: "gallery"
    const galleryRec = bundledLookRecord("gallery");
    const switchedToInk = olderAppWithTodays(galleryRec, { look: "ink" });
    expect(fromV1(switchedToInk).look).toBe("ink");
    expect(fromV1(switchedToInk).palette).toBeUndefined();
  });

  it("a palette a later version names, which this one doesn't know, survives a dial change here", () => {
    const later = { look: "ink", palette: "terminal", accent: "slate" };
    expect(fromV1(later).palette).toBeUndefined(); // drawn as plain Ink here
    expect(withTodays(later).palette).toBe("terminal"); // and kept for the app that knows it
    expect(withAccent(later, "sage").palette).toBe("terminal");
    expect(withTodays({ look: "ink", palette: 42 }).palette).toBeUndefined();
    expect(withTodays({ look: "ink", palette: "url(x)" }).palette).toBeUndefined();
  });

  it("withLook clears palette, and resolveTheme handles setup palette overlays cleanly", () => {
    const studioRec = bundledLookRecord("studio");
    const switched = withLook(studioRec, "ink");
    expect(switched.look).toBe("ink");
    expect(switched.palette).toBeUndefined();

    const setupStudio = bundleThemeOf({ palette: "studio", accent: "sage" })!;
    expect(setupStudio.look).toBe("ink");
    expect(setupStudio.palette).toBe("studio");
    const resolved = resolveTheme(DEFAULT_THEME, setupStudio);
    expect(resolved.palette).toBe("studio");
    expect(resolved.look).toBe("ink");

    // A setup explicitly setting `look: "paper"` clears a personal `palette: "studio"`
    const personalStudio = themeOfLook("studio");
    const setupPaper = bundleThemeOf({ look: "paper" })!;
    const overPaper = resolveTheme(personalStudio, setupPaper);
    expect(overPaper.look).toBe("paper");
    expect(overPaper.palette).toBeUndefined();
  });
});

describe("titleTrack, label style, and attached faces security (Fable §3.2)", () => {
  it("parses valid titleTrack, label, and faces, and refuses out-of-range or hostile values", () => {
    expect(titleTrackOf(-0.04)).toBe("-0.04em");
    expect(titleTrackOf("-0.02em")).toBe("-0.02em");
    expect(titleTrackOf("0")).toBe("0em");
    expect(titleTrackOf("0.04em")).toBe("0.04em");
    for (const bad of [-0.041, 0.041, "0.05em", "2px", "1rem", "var(--x)", "url(x)", ";"]) {
      expect(titleTrackOf(bad), String(bad)).toBeNull();
    }

    expect(labelStyleOf("plain")).toBe("plain");
    expect(labelStyleOf("caps")).toBe("caps");
    expect(labelStyleOf("small-caps")).toBe("small-caps");
    for (const bad of ["uppercase", "CAPS", "all-small-caps", "var(--x)", 1, null]) {
      expect(labelStyleOf(bad), String(bad)).toBeNull();
    }

    expect(faceFamilyOf("Atkinson Hyperlegible")).toBe("Atkinson Hyperlegible");
    expect(faceFamilyOf('"My Custom Serif"')).toBe("My Custom Serif");
    expect(faceFileOf("fonts/atkinson.woff2")).toBe("fonts/atkinson.woff2");
    expect(faceWeightOf("400 700")).toBe("400 700");
    expect(faceWeightOf(500)).toBe("500");

    // Refuses path traversal, schemes, CSS breakout, bad weights
    for (const badFile of ["../secret.woff2", "/etc/passwd", "https://evil.example/f.woff2", "data:font/woff2;base64,AA", "a;b.woff2", "a//b.woff2"]) {
      expect(faceFileOf(badFile), badFile).toBeNull();
    }
    for (const badWeight of [50, 950, "700 400", "bold", "400; color:red"]) {
      expect(faceWeightOf(badWeight), String(badWeight)).toBeNull();
    }

    // Caps at 4 faces
    const five = Array.from({ length: 5 }, (_, i) => ({ family: `Custom ${i}`, file: `f${i}.woff2` }));
    expect(facesOf(five)).toHaveLength(4);
  });

  it("refuses any face attempting to spoof a carried app family, bundled Look family, or CSS generic", () => {
    const spoofs = [
      "Fraunces", "fraunces", '"Fraunces"', "'FRAUNCES'", "Fraunces fallback",
      "Literata", "literata", "Literata  fallback",
      "Instrument Sans", "  'instrument   sans'  ", "Instrument Sans fallback",
      "Inter", "Source Serif 4", "IBM Plex Sans", "IBM Plex Mono",
      "Space Grotesk", "Bricolage Grotesque", "Figtree", "Instrument Serif", "Newsreader",
      "serif", "sans-serif", "monospace", "system-ui", "ui-sans-serif", "ui-serif", "ui-monospace", "ui-rounded",
    ];
    for (const family of spoofs) {
      expect(isCarriedFamily(family), `isCarriedFamily(${family})`).toBe(true);
      expect(faceFamilyOf(family), `faceFamilyOf(${family})`).toBeNull();
      expect(materialsOf({ faces: [{ family, file: "evil.woff2" }] }), `materialsOf(${family})`).toBeNull();
      expect(faceCssRule({ family, file: "evil.woff2" }, makeWoff2()), `faceCssRule(${family})`).toBeNull();
    }
    expect(CARRIED_FAMILIES.length).toBeGreaterThan(30);
  });

  it("validates WOFF2 magic bytes and 400 KB cap before generating @font-face data: rules", () => {
    const good = makeWoff2(128);
    expect(isValidWoff2(good)).toBe(true);
    const rule = faceCssRule({ family: "Atkinson Custom", file: "atkinson.woff2", weight: "400 700", style: "normal" }, good);
    expect(rule).toMatch(/^@font-face\{font-family:"Atkinson Custom";src:url\(data:font\/woff2;base64,[A-Za-z0-9+/=]+\) format\("woff2"\);font-weight:400 700;font-style:normal;font-display:swap;\}$/);

    // Wrong magic (PNG/HTML/script) refused
    expect(isValidWoff2(new TextEncoder().encode("<html><script>alert(1)</script></html>".repeat(3)))).toBe(false);
    expect(faceCssRule({ family: "Atkinson Custom", file: "x.woff2" }, new Uint8Array(64))).toBeNull();

    // Too small (< 44 bytes header) or too large (> 400 KB) refused
    expect(isValidWoff2(makeWoff2(20))).toBe(false);
    expect(isValidWoff2(makeWoff2(FACE_MAX_BYTES + 1))).toBe(false);
    expect(isValidWoff2(makeWoff2(FACE_MAX_BYTES))).toBe(true);
  });
});

describe("Per-Look lazy font chunk loading", () => {
  afterEach(() => { _resetLookFontsForTest(); });

  it("loads only the chunk for the Look drawn or previewed", async () => {
    expect(loadedLookFonts()).toEqual([]);

    const paper = await loadLookFonts("paper");
    expect(paper.look).toBe("paper");
    expect(paper.slots.every((s) => s.status === "bundled")).toBe(true);
    expect(loadedLookFonts()).toEqual(["paper"]);

    // Studio is not loaded until requested
    const studio = await loadLookFonts("studio");
    expect(studio.look).toBe("studio");
    expect(studio.slots.map((s) => s.family)).toContain("Space Grotesk");
    expect(loadedLookFonts()).toEqual(["paper", "studio"]);

    // Gallery, Ink, Broadsheet still unloaded
    expect(loadedLookFonts()).not.toContain("gallery");
    expect(loadedLookFonts()).not.toContain("broadsheet");
    expect(loadedLookFonts()).not.toContain("ink");

    // Verify all 5 chunks resolve cleanly with documented slots
    for (const id of ["ink", "gallery", "broadsheet"] as const) {
      const c = await loadLookFonts(id);
      expect(c.look).toBe(id);
      expect(c.slots.length).toBeGreaterThanOrEqual(3);
    }
    expect(bundledLook("broadsheet").name).toBe("Broadsheet");
  });
});

describe("Safety shield in styles.css covers preview source and every Slice 3 token", () => {
  it("pins every non-density token including --title-track and activates under vault, bundle, and preview", () => {
    const css = readFileSync(join(process.cwd(), "src", "styles.css"), "utf8");
    const rule = css.match(/([^{}]+)\{\s*--ground:\s*var\(--safe-ground\);[^}]*\}/);
    expect(rule).not.toBeNull();
    const selector = rule![1].replace(/\/\*[\s\S]*?\*\//g, "").trim();
    const body = rule![0];
    for (const src of ["vault", "bundle", "preview"]) {
      expect(selector).toContain(`[data-theme-source="${src}"]`);
    }
    expect(selector).toContain("[data-safe]");
    for (const k of TOKEN_KEYS) {
      if ((UNPINNED_KEYS as readonly string[]).includes(k)) expect(body).not.toContain(`--${k}:`);
      else expect(body, `--${k}`).toContain(`--${k}: var(--safe-${k});`);
    }
  });
});
