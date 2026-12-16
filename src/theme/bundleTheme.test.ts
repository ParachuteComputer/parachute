// Bundle-as-World seam (T-625): optional `theme` inside `Parachute/Bundles/<id>`,
// resolution precedence (default -> Parachute/Theme -> active bundle.theme -> Daylight / prefers-reduced-motion),
// sanitization against CSS injection, and guaranteed-contrast safety surface tokens.
// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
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

    // Unclamped hostile bundle breaks page text contrast, while default derivation clamps it to AA
    const unclampedHostile = deriveFromTheme(effectiveThemeNow(), false, { clamp: false });
    expect(auditContrast(unclampedHostile).some((c) => !c.pass)).toBe(true);
    const hostileDerived = deriveFromTheme(effectiveThemeNow(), false);
    expect(auditContrast(hostileDerived).every((c) => c.pass)).toBe(true);
    expect(hostileDerived.colors.ink).not.toBe("#ffffff");

    // Safe tokens still preserve the shipped default WCAG AA palette independent of the bundle's theme
    const safe = safeTokensNow();
    expect(safe.ink).not.toBe("#ffffff");
    expect(document.documentElement.style.getPropertyValue("--safe-ink")).toBe(safe.ink);
    expect(document.documentElement.style.getPropertyValue("--safe-surface")).toBe(safe.surface);
    expect(document.documentElement.style.getPropertyValue("--safe-ground")).toBe(safe.ground);
    expect(safeTokensOf(false, false).ink).toBe(safe.ink);
    expect(auditContrast(deriveFromTheme(DEFAULT_THEME, false)).every((c) => c.pass)).toBe(true);
    expect(auditContrast(deriveFromTheme(DEFAULT_THEME, true)).every((c) => c.pass)).toBe(true);
  });

  it("derives safe-surface light/dark polarity from the active theme's resolved scheme (T-798)", () => {
    const mockColorScheme = (osDark: boolean) => {
      window.matchMedia = ((q: string) => ({
        matches: osDark && q.includes("prefers-color-scheme: dark"),
        addEventListener() {},
        removeEventListener() {},
      })) as unknown as typeof window.matchMedia;
    };

    // Dark personal theme on a light OS -> dark safe approval cards
    mockColorScheme(false);
    seedHome({ personalTheme: { look: "ink", scheme: "dark", accent: "plum" } });
    applyToDocument();
    expect(document.documentElement.dataset.themeSource).toBe("vault");
    expect(safeTokensNow().scheme).toBe("dark");
    expect(document.documentElement.style.getPropertyValue("--safe-ground")).toBe(safeTokensOf(true, false).ground);
    expect(document.documentElement.style.getPropertyValue("--safe-ink")).toBe(safeTokensOf(true, false).ink);

    // Light personal theme on a dark OS -> light safe approval cards
    mockColorScheme(true);
    seedHome({ personalTheme: { look: "paper", scheme: "light", accent: "sage" } });
    applyToDocument();
    expect(document.documentElement.dataset.themeSource).toBe("vault");
    expect(safeTokensNow().scheme).toBe("light");
    expect(document.documentElement.style.getPropertyValue("--safe-ground")).toBe(safeTokensOf(false, false).ground);
    expect(document.documentElement.style.getPropertyValue("--safe-ink")).toBe(safeTokensOf(false, false).ink);

    // A dark `bg` under a light scheme is drawn dark, so the safe cards are dark too
    mockColorScheme(false);
    seedHome({ personalTheme: { look: "paper", scheme: "light", colors: { bg: "#0f172a" } } });
    applyToDocument();
    expect(safeTokensNow().scheme).toBe("dark");
    expect(document.documentElement.style.getPropertyValue("color-scheme")).toBe("dark"); // the page's own controls too

    // System scheme still follows OS preference
    mockColorScheme(true);
    seedHome({ personalTheme: { look: "paper", scheme: "system", accent: "sage" } });
    applyToDocument();
    expect(safeTokensNow().scheme).toBe("dark");

    // Dark setup theme on a light OS -> dark safe cards too
    mockColorScheme(false);
    seedHome({
      bundle: { contract: 1, id: "night", name: "Night Studio", sources: [], theme: { look: "ink", scheme: "dark" } },
    });
    applyToDocument();
    expect(document.documentElement.dataset.themeSource).toBe("bundle");
    expect(safeTokensNow().scheme).toBe("dark");

    // Device-local Daylight override keeps safe surfaces in black-on-white Daylight
    setScreen("daylight");
    expect(safeTokensNow().daylight).toBe("true");
    expect(safeTokensNow().ground).toBe("#ffffff");
    expect(safeTokensNow().ink).toBe("#000000");
  });

  it("shields .grant-card, .sheet, and .home-bar-settings under [data-theme-source=vault] while leaving main.settings themed (T-798)", () => {
    const css = readFileSync(join(process.cwd(), "src", "styles.css"), "utf8");
    // Extract the selector list that binds --ground: var(--safe-ground)
    const safeTokenRule = css.match(/([^{}]+)\{\s*--ground:\s*var\(--safe-ground\);/);
    expect(safeTokenRule, "safe-palette CSS rule in styles.css").not.toBeNull();
    const safeTokenSelector = safeTokenRule![1].trim();

    const safeSurfaceBgRule = css.match(/([^{}]+)\{\s*background:\s*var\(--safe-surface\);/);
    expect(safeSurfaceBgRule, "safe-surface background CSS rule in styles.css").not.toBeNull();
    const safeSurfaceBgSelector = safeSurfaceBgRule![1].trim();

    const safeSettingsMainBgRule = css.match(/([^{}]+)\{\s*background:\s*var\(--safe-ground\);\s*\}/);
    expect(safeSettingsMainBgRule, "safe main.settings background CSS rule in styles.css").not.toBeNull();
    const safeSettingsMainBgSelector = safeSettingsMainBgRule![1].trim();

    const safeSettingsBtnRule = css.match(/([^{}]+)\{\s*background:\s*var\(--safe-ground\);\s*color:\s*var\(--safe-ink\);/);
    expect(safeSettingsBtnRule, "safe home-bar-settings CSS rule in styles.css").not.toBeNull();
    const safeSettingsBtnSelector = safeSettingsBtnRule![1].trim();

    const safeSettingsBtnActiveRule = css.match(/([^{}]+)\{\s*background:\s*var\(--safe-current-bg\);\s*color:\s*var\(--safe-current-ink\);/);
    expect(safeSettingsBtnActiveRule, "safe active home-bar-settings CSS rule in styles.css").not.toBeNull();
    const safeSettingsBtnActiveSelector = safeSettingsBtnActiveRule![1].trim();

    document.body.innerHTML = `
      <section class="card grant-card"></section>
      <section class="sheet"></section>
      <a class="home-bar-place home-bar-settings"></a>
      <a class="home-bar-place home-bar-settings" aria-current="page"></a>
      <main class="settings"></main>
    `;
    const grantCard = document.querySelector(".grant-card")!;
    const sheet = document.querySelector(".sheet")!;
    const settingsBtn = document.querySelector('.home-bar-settings:not([aria-current="page"])')!;
    const settingsBtnActive = document.querySelector('.home-bar-settings[aria-current="page"]')!;
    const settingsMain = document.querySelector("main.settings")!;

    // Every token the shell writes as --safe-* is bound inside the shield, so nothing personal leaks into a sheet
    const shieldBody = css.slice(css.indexOf(safeTokenRule![0]), css.indexOf("}", css.indexOf(safeTokenRule![0])));
    for (const k of ["accent-fill", "accent-text", "ink-subtle", "seg-active-bg", "tag-wants-ink", "bubble-mine", "bubble-border"]) {
      expect(shieldBody).toContain(`--${k}: var(--safe-${k})`);
      expect(document.documentElement.style.getPropertyValue(`--safe-${k}`)).not.toBe("");
    }

    // Under personal vault theme: approval cards, sheets, and Settings button use safe palette; main.settings stays themed
    document.documentElement.dataset.themeSource = "vault";
    expect(grantCard.matches(safeTokenSelector)).toBe(true);
    expect(sheet.matches(safeTokenSelector)).toBe(true);
    expect(settingsBtn.matches(safeTokenSelector)).toBe(true);
    expect(settingsBtnActive.matches(safeTokenSelector)).toBe(true);
    expect(settingsMain.matches(safeTokenSelector)).toBe(false);
    expect(grantCard.matches(safeSurfaceBgSelector)).toBe(true);
    expect(sheet.matches(safeSurfaceBgSelector)).toBe(true);
    expect(settingsMain.matches(safeSettingsMainBgSelector)).toBe(false);
    expect(settingsBtn.matches(safeSettingsBtnSelector)).toBe(true);
    expect(settingsBtnActive.matches(safeSettingsBtnActiveSelector)).toBe(true);

    // Under setup/bundle theme: all surfaces including main.settings stay shielded
    document.documentElement.dataset.themeSource = "bundle";
    expect(grantCard.matches(safeTokenSelector)).toBe(true);
    expect(sheet.matches(safeTokenSelector)).toBe(true);
    expect(settingsBtn.matches(safeTokenSelector)).toBe(true);
    expect(settingsBtnActive.matches(safeTokenSelector)).toBe(true);
    expect(settingsMain.matches(safeTokenSelector)).toBe(true);
    expect(grantCard.matches(safeSurfaceBgSelector)).toBe(true);
    expect(sheet.matches(safeSurfaceBgSelector)).toBe(true);
    expect(settingsMain.matches(safeSettingsMainBgSelector)).toBe(true);
    expect(settingsBtn.matches(safeSettingsBtnSelector)).toBe(true);
    expect(settingsBtnActive.matches(safeSettingsBtnActiveSelector)).toBe(true);

    delete document.documentElement.dataset.themeSource;
    document.body.innerHTML = "";
  });
});
