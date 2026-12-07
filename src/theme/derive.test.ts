import { describe, expect, it } from "vitest";
import {
  ACCENT_PRESETS,
  ACCENT_PRESET_KEYS,
  APPEARANCES,
  CORNERS,
  DENSITIES,
  LOOK_NAMES,
  auditContrast,
  contrastRatio,
  derive,
  hexContrast,
  oklchToHex,
  parseHex,
  rgbToHex,
  rgbToOklch,
} from "./derive";

describe("OKLCH color math", () => {
  it("round-trips sRGB hex through OKLCH with high accuracy", () => {
    for (const hex of ["#fbf8f1", "#27221d", "#bf4a2a", "#36627d", "#446b4b", "#6d4575", "#946319", "#474b52", "#ffffff", "#000000"]) {
      const rgb = parseHex(hex)!;
      const oklch = rgbToOklch(rgb);
      const back = parseHex(oklchToHex(oklch))!;
      expect(Math.abs(back.r - rgb.r)).toBeLessThanOrEqual(2 / 255);
      expect(Math.abs(back.g - rgb.g)).toBeLessThanOrEqual(2 / 255);
      expect(Math.abs(back.b - rgb.b)).toBeLessThanOrEqual(2 / 255);
    }
  });

  it("computes standard WCAG 2.1 contrast ratios accurately", () => {
    expect(hexContrast("#000000", "#ffffff")).toBeCloseTo(21, 2);
    expect(hexContrast("#777777", "#ffffff")).toBeCloseTo(4.48, 1);
    expect(hexContrast("#767676", "#ffffff")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio({ r: 0.5, g: 0.5, b: 0.5 }, { r: 0.5, g: 0.5, b: 0.5 })).toBe(1);
  });
});

describe("derive() WCAG AA contrast matrix", () => {
  for (const look of LOOK_NAMES) {
    for (const appearance of APPEARANCES) {
      for (const accent of ACCENT_PRESET_KEYS) {
        for (const density of DENSITIES) {
          it(`meets >= 4.5:1 text & >= 3:1 control contrast for ${look} / ${appearance} / ${accent} / ${density}`, () => {
            const theme = derive({ look, appearance, accent, density });
            const checks = auditContrast(theme);
            expect(checks.length).toBe(18);
            const failures = checks.filter((c) => !c.pass);
            expect(
              failures.map((f) => `${f.name}: ${f.ratio}:1 < ${f.min}:1 (${f.fg} on ${f.bg})`),
              `contrast failure in ${look}/${appearance}/${accent}/${density}`,
            ).toEqual([]);
          });
        }
      }
    }
  }

  it("clamps arbitrary adversarial custom hex accents to WCAG AA across light, dark, and daylight", () => {
    const adversarial = ["#ffff00", "#fafafa", "#050505", "#00ff88", "#ff69b4", "#d9e9f2", "#3a352d", "#ff9900", "#e6e6e6", "#111111"];
    for (const look of LOOK_NAMES) {
      for (const appearance of APPEARANCES) {
        for (const hex of adversarial) {
          const theme = derive({ look, appearance, accent: hex });
          const failures = auditContrast(theme).filter((c) => !c.pass);
          expect(
            failures.map((f) => `${f.name}: ${f.ratio}:1 < ${f.min}:1 (${f.fg} on ${f.bg})`),
            `adversarial hex ${hex} failed in ${look}/${appearance}`,
          ).toEqual([]);
        }
      }
    }
  });

  it("proves tests catch contrast violations when contrast clamping is disabled (red-first proof)", () => {
    const unclampedLight = derive({ look: "paper", appearance: "light", accent: "#ffff00", clamp: false });
    const lightFailures = auditContrast(unclampedLight).filter((c) => !c.pass);
    expect(lightFailures.length).toBeGreaterThan(0);
    expect(lightFailures.some((f) => f.name === "accent on ground")).toBe(true);

    const unclampedDark = derive({ look: "ink", appearance: "dark", accent: "#1c1a17", clamp: false });
    const darkFailures = auditContrast(unclampedDark).filter((c) => !c.pass);
    expect(darkFailures.length).toBeGreaterThan(0);
    expect(darkFailures.some((f) => f.name === "accent on ground")).toBe(true);

    // Same adversarial colors WITH clamping enabled pass every single check
    expect(auditContrast(derive({ look: "paper", appearance: "light", accent: "#ffff00" })).every((c) => c.pass)).toBe(true);
    expect(auditContrast(derive({ look: "ink", appearance: "dark", accent: "#1c1a17" })).every((c) => c.pass)).toBe(true);
  });
});

describe("derive() semantic dials, messaging bubbles & Daylight mode", () => {
  it("collapses fills to crisp 2px rules and black-on-white inversion purely in derive() for Daylight", () => {
    // on a dark device it is the same, inverted: white on black, as v1's Daylight look was
    const night = derive({ look: "paper", appearance: "dark", accent: "terracotta", daylight: true });
    expect([night.colors.ground, night.colors.ink, night.colors.accentSolid]).toEqual(["#000000", "#ffffff", "#ffffff"]);
    const d = derive({ look: "paper", appearance: "light", accent: "terracotta", daylight: true });
    expect(d.daylight).toBe(true);
    expect(d.colors.ground).toBe("#ffffff");
    expect(d.colors.surface).toBe("#ffffff");
    expect(d.colors.fill).toBe("#ffffff");
    expect(d.colors.accentFill).toBe("#ffffff");
    expect(d.colors.ink).toBe("#000000");
    expect(d.colors.accentSolid).toBe("#000000");
    expect(d.colors.onAccent).toBe("#ffffff");
    expect(d.borderWidth).toBe("2px");
    expect(d.dividerWidth).toBe("1.5px");
    expect(d.shadowCard).toBe("none");
    expect(d.shadowSheet).toBe("none");
    expect(d.shadowSegment).toBe("none");
    // Daylight surface collapse tokens eliminate per-component CSS hacks
    expect(d.surfaces.fieldBorder).toBe("#000000");
    expect(d.surfaces.cardBorder).toBe("#000000");
    expect(d.surfaces.segActiveBg).toBe("#000000");
    expect(d.surfaces.segActiveInk).toBe("#ffffff");
    expect(d.surfaces.currentBg).toBe("#000000");
    expect(d.surfaces.currentInk).toBe("#ffffff");
    expect(d.surfaces.meterBorder).toBe("#000000");
    expect(d.surfaces.tagWantsBg).toBe("#000000");
    expect(d.surfaces.tagWantsInk).toBe("#ffffff");
  });

  it("derives filled tonal chat bubble tokens (yours tinted, theirs tonal fill, no borders in light/dark)", () => {
    const light = derive({ look: "paper", appearance: "light", accent: "terracotta" });
    expect(light.surfaces.bubbleMine).toBe(light.colors.accentFill);
    expect(light.surfaces.bubbleMineInk).toBe(light.colors.accentText);
    expect(light.surfaces.bubbleTheirs).toBe(light.colors.fill);
    expect(light.surfaces.bubbleTheirsInk).toBe(light.colors.ink);
    expect(light.surfaces.bubbleBorder).toBe("transparent");

    const day = derive({ look: "paper", appearance: "light", accent: "terracotta", daylight: true });
    expect(day.surfaces.bubbleMine).toBe("#000000");
    expect(day.surfaces.bubbleMineInk).toBe("#ffffff");
    expect(day.surfaces.bubbleTheirs).toBe("#ffffff");
    expect(day.surfaces.bubbleTheirsInk).toBe("#000000");
    expect(day.surfaces.bubbleBorder).toBe("#000000");
  });

  it("maps Corners dial cleanly with calm 10px soft default and pill reserved for pills", () => {
    const soft = derive({ look: "paper", appearance: "light", accent: "terracotta" });
    expect(soft.corners.control).toBe("10px");
    expect(soft.corners.input).toBe("10px");
    expect(soft.corners.card).toBe("14px");
    expect(soft.corners.pill).toBe("999px");
    expect(derive({ look: "paper", appearance: "light", accent: "sage", corners: "sharp" }).corners.control).toBe("4px");
    expect(derive({ look: "paper", appearance: "light", accent: "sage", corners: "round" }).corners.control).toBe("999px");
    for (const c of CORNERS) {
      expect(derive({ look: "ink", appearance: "light", accent: "slate", corners: c }).corners.pill).toBe("999px");
    }
  });

  it("produces distinct surface ladders for paper (warm) vs ink (cool neutral)", () => {
    const paper = derive({ look: "paper", appearance: "light", accent: "terracotta" });
    const ink = derive({ look: "ink", appearance: "light", accent: "terracotta" });
    expect(paper.colors.ground).not.toBe(ink.colors.ground);
    const pRgb = parseHex(paper.colors.ground)!;
    const iRgb = parseHex(ink.colors.ground)!;
    expect(pRgb.r - pRgb.b).toBeGreaterThan(iRgb.r - iRgb.b);
    expect(ACCENT_PRESET_KEYS).toHaveLength(6);
    for (const k of ACCENT_PRESET_KEYS) {
      expect(rgbToHex(parseHex(ACCENT_PRESETS[k].hex)!)).toBe(ACCENT_PRESETS[k].hex);
    }
  });
});
