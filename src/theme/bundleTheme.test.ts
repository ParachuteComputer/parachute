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
  MOTION_CSS,
  SAFE_TOKEN_KEYS,
  TOKEN_KEYS,
  TYPE_SCALE,
  UNPINNED_KEYS,
  auditContrast,
  bundleThemeOf,
  deriveFromTheme,
  resolveTheme,
  safeTokensOf,
  typeStepCss,
  type TypeStep,
} from "./theme";
import {
  SCREEN_KEY,
  THEME_KEY,
  _resetThemeStoreForTest,
  applyToDocument,
  effectiveThemeNow,
  endPreview,
  keepPreview,
  previewNow,
  safeTokensNow,
  setPreviewShowing,
  setScreen,
  startPreview,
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

  it("one rule draws every safety surface in the built-in look under any theme but the built-in one: a setup's, the person's own, and a Look preview (T-1256)", () => {
    const shield = shieldOf();
    document.body.innerHTML = SURFACES.map((s) => s.html).join("");
    for (const source of ["vault", "bundle", "preview"]) {
      document.documentElement.dataset.themeSource = source;
      for (const s of SURFACES) expect(document.querySelector(s.at)!.matches(shield.selector), `${s.at} under ${source}`).toBe(true);
      // a card and a sheet sit on the safe surface colour, Settings and its place on the bar on the safe ground
      expect(document.querySelector(".grant-card")!.matches(shield.surfaceBg)).toBe(true);
      expect(document.querySelector(".sheet")!.matches(shield.surfaceBg)).toBe(true);
      expect(document.querySelector("main.settings")!.matches(shield.settingsBg)).toBe(true);
    }
    // under the built-in theme (and in a frame's own document, which has no source) nothing needs pinning
    for (const source of ["built-in", undefined]) {
      if (source) document.documentElement.dataset.themeSource = source; else delete document.documentElement.dataset.themeSource;
      for (const s of SURFACES) expect(document.querySelector(s.at)!.matches(shield.selector), `${s.at} under ${source}`).toBe(false);
    }
    // the rest of the shell is the person's: a list, a card, the bar's other places
    document.documentElement.dataset.themeSource = "vault";
    document.body.innerHTML += `<section class="card other"></section><a class="home-bar-place other"></a>`;
    for (const el of document.querySelectorAll(".other")) expect(el.matches(shield.selector)).toBe(false);
    delete document.documentElement.dataset.themeSource;
    document.body.innerHTML = "";
  });

  it("the rule pins every token but density's to the built-in one, and works the type steps and times out again from them", () => {
    const { body } = shieldOf();
    // one list, walked: drop a token from the rule and this goes red
    for (const k of TOKEN_KEYS) {
      if ((UNPINNED_KEYS as readonly string[]).includes(k)) expect(body, `--${k} stays the person's`).not.toContain(`--${k}:`);
      else expect(body, `--${k} pinned`).toContain(`--${k}: var(--safe-${k});`);
    }
    expect([...UNPINNED_KEYS].sort()).toEqual(["gap", "leading", "pad", "radius", "size"]);
    for (const k of Object.keys(TYPE_SCALE)) expect(body).toContain(`--fs-${k}: calc(var(--size) * var(--k-${k}));`);
    for (const k of ["t-instant", "t-quick", "t-state", "t-sheet"]) expect(body).toContain(`--${k}: var(--safe-${k});`);
    for (const [k, v] of [["t-press", "t-quick"], ["t-swap", "t-quick"], ["t-page", "t-state"], ["t-turn", "t-state"]]) expect(body).toContain(`--${k}: var(--${v});`);
    expect(body).toContain("--ease-out: var(--safe-ease-out);");
    // text that sets no face of its own takes the card's
    expect(body).toContain("font-family: var(--safe-sans);");
    expect(body).toContain("color: var(--safe-ink);");
    expect(body).toContain("color-scheme: var(--safe-scheme);");
    // the safe times are the built-in ones, and 0 under every still ask, as the page's are
    expect(MOTION_CSS).toContain("--safe-t-quick:150ms;");
    expect(MOTION_CSS).toContain("--safe-ease-out:cubic-bezier(0.23, 1, 0.32, 1);");
    expect(MOTION_CSS).toContain(`@media (prefers-reduced-motion: reduce),(update: slow){:root{--safe-t-instant:0ms;--safe-t-quick:0ms;--safe-t-state:0ms;--safe-t-sheet:0ms;}}`);
    expect(MOTION_CSS).toContain(`:root[data-motion="still"],:root[data-daylight="true"]{--safe-t-instant:0ms;--safe-t-quick:0ms;`);
  });

  it("lock-out: under symbol fonts and the most a theme can give, every safe token is the built-in theme's (T-1256)", () => {
    const hostile = {
      scheme: "light", accent: "#ffff00", corners: "round", density: "roomy", motion: "flowing",
      fonts: { sans: "Wingdings, Webdings", serif: "Wingdings", display: "Webdings", mono: "Wingdings" },
      colors: { bg: "#0000ff", text: "#0000fe", line: "#ff00ff" },
      materials: {
        radius: { control: 28, input: 28, card: 28 }, border: "2px",
        shadow: { card: "inset 64px 64px 64px 64px #ff00ff, 64px 64px 64px 64px #00ff00, -64px -64px 64px 64px #0000ff", sheet: "64px 64px 64px 64px #ff00ff", seg: "64px 64px 64px 64px #ff00ff" },
        type: { titleWeight: 300, scale: 1.333 }, motion: { quick: 400, state: 400, sheet: 400, ease: [1, -1, 0, 2] },
        ground: "radial-gradient(circle at top, #ff00ff, #00ff00, #0000ff, #ffff00, #00ffff, #ff0000)", texture: "grid", textureStrength: 0.12,
      },
    };
    seedHome({ personalTheme: hostile });
    applyToDocument();
    const root = document.documentElement.style;
    expect(document.documentElement.dataset.themeSource).toBe("vault");
    // the page is the person's...
    expect(root.getPropertyValue("--sans")).toBe("Wingdings, Webdings");
    expect(root.getPropertyValue("--radius-card")).toBe("28px");
    expect(root.getPropertyValue("--texture")).toMatch(/^url\("data:image\/svg\+xml,/);
    // ...and every token a safe surface reads is the built-in theme's, in the light or dark of the ground as drawn
    const safe = safeTokensNow();
    const builtIn = safeTokensOf(safe.scheme === "dark", false);
    for (const k of SAFE_TOKEN_KEYS) expect(root.getPropertyValue(`--safe-${k}`), `--safe-${k}`).toBe(builtIn[k]);
    expect(root.getPropertyValue("--safe-sans")).toBe(DEFAULT_THEME.fonts.sans);
    expect(root.getPropertyValue("--safe-radius-card")).toBe("14px");
    expect(root.getPropertyValue("--safe-border-w")).toBe("1px");
    expect(root.getPropertyValue("--safe-texture")).toBe("none");
    expect(root.getPropertyValue("--safe-ground-image")).toBe("none");
    expect(root.getPropertyValue("--safe-k-head")).toBe("1.35");
    expect(root.getPropertyValue("--safe-m-quick")).toBe("150ms");
  });

  it("the invariant (3.3): under a hostile record in every field, the shell takes no style of the record's, and every property it sets on <html> is a value of ours", () => {
    const attack = "url(https://x.example/a);}body{display:none}/*";
    const hostile = {
      look: attack, scheme: attack, accent: attack, corners: attack, density: attack, motion: attack, daylight: attack,
      fonts: { serif: attack, sans: attack, mono: attack, display: attack }, colors: { bg: attack, text: attack }, dark: { bg: attack },
      materials: { radius: { control: attack, input: attack, card: attack }, border: attack, shadow: { card: attack, sheet: attack, seg: attack },
        type: { titleWeight: attack, scale: attack }, motion: { quick: attack, state: attack, sheet: attack, ease: attack }, ground: attack, texture: attack, textureStrength: attack },
      css: "body { display: none }", body: "```css\n* { display: none !important }\n```",
    };
    document.head.innerHTML = "";
    seedHome({ personalTheme: hostile, bundle: { contract: 1, id: "h", name: "H", sources: [], theme: hostile } });
    applyToDocument();
    // the shell adds no <style>, and under Paper no <link> (motion.css and fonts.css are static imports in src/main.tsx)
    expect([...document.querySelectorAll("style, link[rel=stylesheet]")].map((e) => e.id)).toEqual([]);
    // and src/theme/motion.css matches MOTION_CSS (used inside frames) exactly
    const norm = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s*([{:;,}])\s*/g, "$1").replace(/\s+/g, " ").trim();
    const motionCss = readFileSync(join(process.cwd(), "src", "theme", "motion.css"), "utf8");
    expect(norm(motionCss)).toBe(norm(MOTION_CSS));
    // every custom property on <html>: a value made here (the type steps, the texture's tile) or one with no way out
    const st = document.documentElement.style;
    for (let i = 0; i < st.length; i++) {
      const k = st[i];
      const v = st.getPropertyValue(k);
      if (/^--fs-/.test(k)) expect(v).toBe(typeStepCss(k.slice(5) as TypeStep));
      else if (k === "--row") expect(v).toBe("calc(var(--size) * 3.5)");
      else if (/^--(safe-)?texture$/.test(k)) expect(v === "none" || /^url\("data:image\/svg\+xml,%3Csvg%20[^"\\]*"\)$/.test(v), `${k}: ${v}`).toBe(true);
      else expect(v, k).not.toMatch(/url\(|var\(|attr\(|env\(|image-set|expression|[;{}\\<>]|\/\*/i);
    }
    // and the record's values are the built-in ones
    expect(st.getPropertyValue("--sans")).toBe(DEFAULT_THEME.fonts.sans);
    expect(st.getPropertyValue("--texture")).toBe("none");
    expect(st.getPropertyValue("--ground-image")).toBe("none");
  });

  it("Keep ends the preview it kept, but not a newer one started while it wrote (T-1256 Slice 3)", async () => {
    seedHome({ personalTheme: { look: "paper" } });
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const written: string[] = [];
    const client = {
      getNote: async () => { throw Object.assign(new Error("Not found"), { status: 404 }); },
      queryNotes: async () => [],
      createNote: async (input: { path: string }) => { written.push(input.path); await gate; return { id: input.path, path: input.path } as never; },
      updateNote: async () => ({}) as never,
    };
    startPreview({ name: "Studio", raw: { look: "ink", palette: "studio" }, source: "bundled" });
    const keeping = keepPreview(client);
    await Promise.resolve();
    startPreview({ name: "Gallery", raw: { look: "paper", palette: "gallery" }, source: "bundled" });
    release();
    await keeping;
    expect(written).toEqual(["Parachute/Looks/Previous", "Parachute/Theme"]);
    expect(previewNow()?.name).toBe("Gallery");

    // a flip to Mine and back while Keep writes is still the same preview: Keep ends it
    const keeping2 = keepPreview(client);
    await Promise.resolve();
    setPreviewShowing("mine");
    setPreviewShowing("preview");
    await keeping2;
    expect(previewNow()).toBeNull();
  });

  it("non-destructive preview: applies across the document with zero storage writes, flips Mine|Preview, shields safety surfaces, and resets on reload (T-1256 Slice 3)", () => {
    seedHome({ personalTheme: { look: "paper", accent: "terracotta" } });
    const beforeStorage = localStorage.getItem(THEME_KEY);

    // Preview a hostile look with symbol fonts and carried-family face spoofing
    startPreview({
      name: "Hostile Preview",
      source: "saved",
      raw: {
        look: "ink",
        palette: "studio",
        accent: "plum",
        fonts: { sans: "Wingdings, serif" },
        materials: {
          radius: { card: 24 },
          faces: [{ family: "Instrument Sans", file: "spoof.woff2" }],
        },
      },
    });
    expect(previewNow()?.showing).toBe("preview");
    expect(themeNow().from).toBe("preview");
    expect(document.documentElement.dataset.themeSource).toBe("preview");
    expect(tokensNow().sans).toBe("Wingdings, serif");
    expect(tokensNow()["radius-card"]).toBe("24px");
    // Spoofed carried family was refused; safety surfaces remain pinned to built-in tokens
    expect(effectiveThemeNow().materials?.faces).toBeUndefined();
    expect(document.documentElement.style.getPropertyValue("--safe-sans")).toBe(DEFAULT_THEME.fonts.sans);
    expect(document.documentElement.style.getPropertyValue("--safe-radius-card")).toBe("14px");
    // Zero writes to localStorage during preview
    expect(localStorage.getItem(THEME_KEY)).toBe(beforeStorage);

    // Flip to Mine on the same screen -> restores personal theme immediately
    setPreviewShowing("mine");
    expect(themeNow().from).toBe("vault");
    expect(tokensNow().sans).toBe(DEFAULT_THEME.fonts.sans);

    // Flip back to Preview
    setPreviewShowing("preview");
    expect(themeNow().from).toBe("preview");

    // Simulate reload -> preview ends automatically
    _resetThemeStoreForTest();
    expect(previewNow()).toBeNull();
    expect(themeNow().from).toBe("vault");
    endPreview();
  });
});

/** The shield as styles.css writes it: its one selector list, its body, and the rules for the backgrounds. */
function shieldOf() {
  const css = readFileSync(join(process.cwd(), "src", "styles.css"), "utf8");
  const rule = css.match(/([^{}]+)\{\s*--ground:\s*var\(--safe-ground\);[^}]*\}/);
  expect(rule, "the shield rule in styles.css").not.toBeNull();
  const bg = (decl: string) => { const m = css.match(new RegExp(`([^{}]+)\\{\\s*${decl.replace(/[()-]/g, (c) => `\\${c}`)}\\s*\\}`)); expect(m, decl).not.toBeNull(); return m![1].trim(); };
  return {
    selector: rule![1].replace(/\/\*[\s\S]*?\*\//g, "").trim(),
    body: rule![0],
    surfaceBg: bg("background: var(--safe-surface);"),
    settingsBg: bg("background: var(--safe-ground);"),
  };
}

/** Every safety surface, as the shell draws it (section 2's "Never" row). */
const SURFACES = [
  { at: ".grant-card", html: `<section class="card grant-card"></section>` },
  { at: ".sheet", html: `<section class="sheet"></section>` },
  { at: ".home-bar-settings:not([aria-current])", html: `<a class="home-bar-place home-bar-settings"></a>` },
  { at: ".home-bar-settings[aria-current]", html: `<a class="home-bar-place home-bar-settings" aria-current="page"></a>` },
  { at: "main.settings", html: `<main class="settings"></main>` },
  { at: ".idle-lock", html: `<div class="idle-lock" role="dialog"></div>` },
  { at: ".update-line", html: `<aside class="update-line"></aside>` },
  { at: ".selftest", html: `<div class="selftest selftest-frames"></div>` },
  { at: "[data-safe]", html: `<div class="look-builtin" data-safe=""></div>` },
];
