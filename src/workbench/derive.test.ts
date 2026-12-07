import { describe, expect, it } from "vitest";
import {
  ACCENT_PRESET_KEYS,
  ACCENT_PRESETS,
  WB_APPEARANCES,
  WB_CORNERS,
  WB_DENSITIES,
  WB_LOOKS,
  auditContrast,
  contrastRatio,
  cssVarsOf,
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
  for (const look of WB_LOOKS) {
    for (const appearance of WB_APPEARANCES) {
      for (const accent of ACCENT_PRESET_KEYS) {
        for (const density of WB_DENSITIES) {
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
    const adversarial = ["#ffff00", "#fafafa", "#050505", "#00ff88", "#ff69b4", "#d9e9f2", "#3a352d", "#ff9900"];
    for (const look of WB_LOOKS) {
      for (const appearance of WB_APPEARANCES) {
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

  it("proves tests catch contrast violations when contrast clamping is disabled", () => {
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

describe("derive() semantic dials & Daylight mode", () => {
  it("collapses fills to crisp 2px rules, inversion, and 0ms motion in Daylight mode", () => {
    const d = derive({ look: "paper", appearance: "dark", accent: "terracotta", daylight: true });
    expect(d.daylight).toBe(true);
    expect(d.colors.ground).toBe("#ffffff");
    expect(d.colors.surface).toBe("#ffffff");
    expect(d.colors.fill).toBe("#ffffff");
    expect(d.colors.accentFill).toBe("#ffffff");
    expect(d.colors.ink).toBe("#000000");
    expect(d.colors.accentSolid).toBe("#000000");
    expect(d.colors.onAccent).toBe("#ffffff");
    expect(d.borderWidth).toBe("2px");
    expect(d.shadowCard).toBe("none");
    expect(d.motionMs).toBe("0ms");
    expect(d.motionSlideMs).toBe("0ms");
  });

  it("maps Corners dial cleanly with 10px soft default", () => {
    const soft = derive({ look: "paper", appearance: "light", accent: "terracotta" });
    expect(soft.corners.control).toBe("10px");
    for (const corners of WB_CORNERS) {
      const t = derive({ look: "ink", appearance: "light", accent: "slate", corners });
      const vars = cssVarsOf(t);
      expect(vars["--wb-radius-control"]).toBe(t.corners.control);
    }
    expect(derive({ look: "paper", appearance: "light", accent: "sage", corners: "sharp" }).corners.control).toBe("4px");
    expect(derive({ look: "paper", appearance: "light", accent: "sage", corners: "round" }).corners.control).toBe("999px");
  });

  it("produces distinct surface ladders for paper (warm) vs ink (cool neutral)", () => {
    const paper = derive({ look: "paper", appearance: "light", accent: "terracotta" });
    const ink = derive({ look: "ink", appearance: "light", accent: "terracotta" });
    expect(paper.colors.ground).not.toBe(ink.colors.ground);
    // Paper ground is warmer (higher red than blue), ink ground is near-neutral
    const pRgb = parseHex(paper.colors.ground)!;
    const iRgb = parseHex(ink.colors.ground)!;
    expect(pRgb.r - pRgb.b).toBeGreaterThan(iRgb.r - iRgb.b);
    // All 6 presets resolve to their canonical hex
    expect(ACCENT_PRESET_KEYS).toHaveLength(6);
    for (const k of ACCENT_PRESET_KEYS) {
      expect(rgbToHex(parseHex(ACCENT_PRESETS[k].hex)!)).toBe(ACCENT_PRESETS[k].hex);
    }
  });

  it("emits complete CSS custom properties for scoped .wb-after styling", () => {
    const vars = cssVarsOf(derive({ look: "paper", appearance: "light", accent: "terracotta" }));
    for (const key of [
      "--wb-ground", "--wb-surface", "--wb-fill", "--wb-tint", "--wb-accent-fill",
      "--wb-ink", "--wb-ink-muted", "--wb-accent", "--wb-accent-solid", "--wb-on-accent",
      "--wb-line", "--wb-line-strong", "--wb-radius-control", "--wb-motion-ms",
    ]) {
      expect(vars[key]).toBeTruthy();
    }
  });
});
