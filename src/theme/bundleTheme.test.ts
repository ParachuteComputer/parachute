// Bundle-as-World seam (T-625): optional `theme` inside `Parachute/Bundles/<id>`,
// resolution precedence (default -> Parachute/Theme -> active bundle.theme -> Daylight / prefers-reduced-motion),
// sanitization against CSS injection, and guaranteed-contrast safety surface tokens.
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bundleOf, recordOf } from "../shell/bundles";
import { SETTINGS_KEY } from "../shell/homeSettings";
import { VAULTS_KEY } from "../vault/store";
import { WHOSE_KEY } from "../vault/whose";
import {
  DEFAULT_THEME,
  auditContrast,
  bundleThemeOf,
  deriveFromTheme,
  resolveTheme,
  safeTokensOf,
} from "./theme";
import {
  SCREEN_KEY,
  THEME_KEY,
  _resetThemeStoreForTest,
  applyToDocument,
  effectiveThemeNow,
  safeTokensNow,
  setScreen,
  themeNow,
  tokensNow,
} from "./store";

const HOME = {
  key: "home",
  issuer: "https://hub.example",
  vault: "home",
  tokenEndpoint: "https://hub.example/token",
  clientId: "cid",
  accessToken: "tok",
  scope: "vault:home:write",
  addedAt: "2026-12-01T00:00:00Z",
};

function seedHome(opts: { personalTheme?: Record<string, unknown> | null; bundle?: Record<string, unknown> | null } = {}) {
  localStorage.clear();
  localStorage.setItem(VAULTS_KEY, JSON.stringify([HOME]));
  localStorage.setItem(WHOSE_KEY, JSON.stringify({ whose: { "https://hub.example home": "mine" }, ask: [] }));
  if (opts.personalTheme) {
    localStorage.setItem(THEME_KEY, JSON.stringify({ vault: "home", theme: opts.personalTheme, noteId: "t1" }));
  }
  if (opts.bundle) {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({
        vault: "home",
        settings: { bar: [], start: null, hubs: [], services: [], bundle: opts.bundle.id },
        noteId: "s1",
        updatedAt: "2026-12-01T00:00:00Z",
        found: {},
        apps: [{ app: opts.bundle, path: `Parachute/Bundles/${opts.bundle.id}`, noteId: "b1" }],
      }),
    );
  }
  _resetThemeStoreForTest();
}

describe("bundleThemeOf & bundles.ts integration", () => {
  it("parses valid bundle themes, round-trips through recordOf, and strips malicious CSS values", () => {
    const raw = {
      contract: 1,
      id: "studio",
      name: "Studio",
      sources: [],
      theme: {
        look: "ink",
        accent: "sage",
        corners: "sharp",
        density: "compact",
        fonts: { serif: "Georgia, serif", sans: "x;}body{display:none" },
        colors: { bg: "#eceee9", danger: "url(https://evil.example/a.png)" },
      },
    };
    const b = bundleOf(raw, "Parachute/Bundles/studio", "b1")!;
    expect(b.theme).toEqual({
      look: "ink",
      accent: "sage",
      corners: "sharp",
      density: "compact",
      fonts: { serif: "Georgia, serif" },
      colors: { bg: "#eceee9" },
    });
    const round = bundleOf(recordOf(b), "Parachute/Bundles/studio", "b1")!;
    expect(round.theme).toEqual(b.theme);
  });

  it("ignores empty or wholly invalid theme objects so personal Parachute/Theme remains active", () => {
    expect(bundleThemeOf(null)).toBeNull();
    expect(bundleThemeOf("dark")).toBeNull();
    expect(bundleThemeOf({})).toBeNull();
    expect(bundleThemeOf({ accent: "url(https://evil.example)", look: "neon" })).toBeNull();
    const b = bundleOf({ contract: 1, id: "plain", name: "Plain", theme: { accent: "var(--bg)" } }, "Parachute/Bundles/plain", "b1")!;
    expect(b.theme).toBeUndefined();
  });

  it("layers bundle theme over personal theme while inheriting unspecified dials", () => {
    const personal = { ...DEFAULT_THEME, density: "roomy" as const, scheme: "dark" as const, accent: "plum" };
    const resolved = resolveTheme(personal, bundleThemeOf({ look: "ink", accent: "sage" }));
    expect(resolved.look).toBe("ink");
    expect(resolved.accent).toBe("sage");
    expect(resolved.density).toBe("roomy");
    expect(resolved.scheme).toBe("dark");
  });
});

describe("theme resolution precedence & device overrides", () => {
  const origMatchMedia = window.matchMedia;
  beforeEach(() => {
    localStorage.clear();
    _resetThemeStoreForTest();
  });
  afterEach(() => {
    window.matchMedia = origMatchMedia;
    localStorage.clear();
    _resetThemeStoreForTest();
  });

  it("follows shipped default -> Parachute/Theme -> active bundle.theme -> Daylight (SCREEN_KEY) -> OS prefers-reduced-motion", () => {
    // 1. Shipped default
    seedHome();
    expect(themeNow().from).toBe("built-in");
    expect(effectiveThemeNow().look).toBe("paper");
    expect(effectiveThemeNow().accent).toBe(DEFAULT_THEME.accent);

    // 2. Personal Parachute/Theme (active bundle has no theme)
    seedHome({
      personalTheme: { look: "paper", accent: "plum", density: "roomy", motion: "flowing" },
      bundle: { contract: 1, id: "plain", name: "Plain", sources: [] },
    });
    expect(themeNow().from).toBe("vault");
    expect(effectiveThemeNow().accent).toBe("plum");
    expect(effectiveThemeNow().density).toBe("roomy");

    // 3. Active bundle specifies optional theme: overrides personal theme's overlapping dials, inherits others
    seedHome({
      personalTheme: { look: "paper", accent: "plum", density: "roomy", motion: "flowing" },
      bundle: { contract: 1, id: "world", name: "Studio World", sources: [], theme: { look: "ink", accent: "sage", motion: "flowing" } },
    });
    expect(themeNow().from).toBe("bundle");
    expect(themeNow().bundleName).toBe("Studio World");
    expect(effectiveThemeNow().look).toBe("ink");
    expect(effectiveThemeNow().accent).toBe("sage");
    expect(effectiveThemeNow().density).toBe("roomy");

    // 4. Device-local Daylight override (SCREEN_KEY) beats bundle theme
    setScreen("daylight");
    expect(localStorage.getItem(SCREEN_KEY)).toBe("daylight");
    expect(effectiveThemeNow().daylight).toBe(true);
    expect(effectiveThemeNow().motion).toBe("still");
    expect(effectiveThemeNow().scheme).toBe("light");
    expect(tokensNow().ground).toBe("#ffffff");
    expect(tokensNow().ink).toBe("#000000");

    // 5. OS prefers-reduced-motion beats bundle's flowing motion even when not on Daylight
    setScreen("theme");
    window.matchMedia = ((q: string) => ({
      matches: q.includes("prefers-reduced-motion"),
      addEventListener() {},
      removeEventListener() {},
    })) as unknown as typeof window.matchMedia;
    expect(effectiveThemeNow().motion).toBe("still");
    expect(tokensNow().motion).toBe("still");
  });

  it("sets data-theme-source=bundle and guaranteed-AA --safe-* tokens even for hostile low-contrast bundle themes", () => {
    seedHome({
      bundle: {
        contract: 1,
        id: "hostile",
        name: "Hostile World",
        sources: [],
        theme: {
          colors: { bg: "#ffffff", surface: "#ffffff", text: "#ffffff", muted: "#ffffff", accent: "#ffffff", danger: "#ffffff" },
        },
      },
    });
    applyToDocument();
    expect(document.documentElement.dataset.themeSource).toBe("bundle");

    // Hostile bundle breaks page text contrast, while safe tokens preserve full WCAG AA contrast
    const hostileDerived = deriveFromTheme(effectiveThemeNow(), false);
    expect(auditContrast(hostileDerived).some((c) => !c.pass)).toBe(true);

    const safe = safeTokensNow();
    expect(safe.ink).not.toBe("#ffffff");
    expect(document.documentElement.style.getPropertyValue("--safe-ink")).toBe(safe.ink);
    expect(document.documentElement.style.getPropertyValue("--safe-surface")).toBe(safe.surface);
    expect(document.documentElement.style.getPropertyValue("--safe-ground")).toBe(safe.ground);
    expect(safeTokensOf(false, false).ink).toBe(safe.ink);
    expect(auditContrast(deriveFromTheme(DEFAULT_THEME, false)).every((c) => c.pass)).toBe(true);
    expect(auditContrast(deriveFromTheme(DEFAULT_THEME, true)).every((c) => c.pass)).toBe(true);
  });
});
