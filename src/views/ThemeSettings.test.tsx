// @vitest-environment jsdom
// Settings → Look (src/views/ThemeSettings.tsx): Built-in look here, 6 semantic dials (Look, Appearance, Accent, Corners,
// Density, Daylight) plus Motion, Type, Depth and Texture, the five Looks and Yours, and a live preview in the person's own look.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import ThemeSettings, { DEPTHS, TYPE_PRESETS } from "./ThemeSettings";
import { BUILT_IN_KEY, THEME_KEY, _resetThemeStoreForTest, applyToDocument, builtInHere, previewNow, setPreviewShowing, tokensNow } from "../theme/store";
import { LOOK_TAG, PREVIOUS_LOOK_PATH, _resetLookStoreForTest, _seedSavedLooksForTest } from "../theme/lookStore";
import { DEFAULT_THEME, tokensOf } from "../theme/theme";
import { VAULTS_KEY } from "../vault/store";
import { WHOSE_KEY } from "../vault/whose";
import { SETTINGS_KEY } from "../shell/homeSettings";

/** A main vault whose theme note, as last read, is `theme`. */
function seedHome(theme: Record<string, unknown>) {
  localStorage.setItem(VAULTS_KEY, JSON.stringify([{ key: "home", issuer: "https://hub.example", vault: "home", tokenEndpoint: "https://hub.example/token", clientId: "cid", accessToken: "tok", scope: "vault:home:write", addedAt: "2026-12-01T00:00:00Z" }]));
  localStorage.setItem(WHOSE_KEY, JSON.stringify({ whose: { "https://hub.example home": "mine" }, ask: [] }));
  localStorage.setItem(THEME_KEY, JSON.stringify({ vault: "home", theme, noteId: "t1" }));
  _resetThemeStoreForTest();
}
const MINE = { look: "ink", accent: "sage", fonts: { sans: "Wingdings, serif" }, materials: { shadow: DEPTHS.lifted, texture: "dots", radius: { card: 24 } } };

describe("ThemeSettings (Settings → Look)", () => {
  beforeEach(() => {
    localStorage.clear();
    _resetThemeStoreForTest();
    _resetLookStoreForTest();
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    _resetThemeStoreForTest();
    _resetLookStoreForTest();
  });

  it("without a main vault: only this screen's Daylight can change, with contrast telemetry folded inside Accessibility details", () => {
    const { container } = render(<ThemeSettings />);
    // the dials write the vault's theme note: none to write to, so none shown (and nothing kept on the side)
    expect(screen.queryByRole("radiogroup", { name: "Look" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Accent" })).toBeNull();
    expect(screen.getByRole("switch", { name: "Daylight" })).toBeTruthy();

    // Developer contrast telemetry & swatch names live inside a collapsed <details> disclosure
    const details = container.querySelector<HTMLDetailsElement>("details.look-a11y");
    expect(details).toBeTruthy();
    expect(details!.open).toBe(false);
    expect(details!.querySelector("summary")?.textContent).toBe("Accessibility details");
    expect(details!.querySelector(".look-aa-badge")?.textContent).toMatch(/^AA · \d+\.\d:1$/);
    expect(details!.querySelector(".look-ladder")).toBeTruthy();

    const live = screen.getByRole("group", { name: "Live preview" });
    expect(live.querySelector(".pa-card")).toBeTruthy();
    expect(live.querySelector(".pa-search")).toBeTruthy();
    expect(live.querySelector(".pa-list")).toBeTruthy();
    expect(live.querySelector(".pa-button.pa-primary")).toBeTruthy();
    expect(live.querySelector(".pa-tag")).toBeTruthy();
    expect(container.querySelector(".look-preview")).toBeNull();
  });

  it("the Daylight switch draws this screen black on white and still, keeps it on the device, and turns it back", async () => {
    render(<ThemeSettings />);
    const paperGround = tokensNow().ground;
    const daylight = screen.getByRole("switch", { name: "Daylight" });
    await act(async () => { fireEvent.click(daylight); });
    expect(daylight.getAttribute("aria-checked")).toBe("true");
    expect(localStorage.getItem("parachute.screen.v1")).toBe("daylight");
    expect(tokensNow().ground).toBe("#ffffff");
    expect(tokensNow().ink).toBe("#000000");
    expect(tokensNow()["border-w"]).toBe("2px");
    expect(tokensNow().motion).toBe("still");

    await act(async () => { fireEvent.click(daylight); });
    expect(daylight.getAttribute("aria-checked")).toBe("false");
    expect(tokensNow().daylight).toBe("false");
    expect(tokensNow().ground).toBe(paperGround);
  });

  it("draws Settings in the built-in look and the person's own look on the preview alone, with Depth and Texture read from the note (T-1256)", () => {
    seedHome(MINE);
    applyToDocument();
    const { container } = render(<ThemeSettings />);
    // the page around is the person's...
    expect(document.documentElement.dataset.themeSource).toBe("vault");
    expect(tokensNow().sans).toBe("Wingdings, serif");
    // ...and the preview pane sets the person's tokens on itself, the one place in Settings that does
    const own = container.querySelector<HTMLElement>(".look-own")!;
    expect(own.closest('[role="group"]')?.getAttribute("aria-label")).toBe("Live preview");
    expect(own.style.getPropertyValue("--sans")).toBe("Wingdings, serif");
    expect(own.style.getPropertyValue("--radius-card")).toBe("24px");
    expect(own.style.getPropertyValue("--shadow-card")).toBe(DEPTHS.lifted.card);
    expect(own.style.getPropertyValue("--texture")).toMatch(/^url\("data:image\/svg\+xml,/);
    expect(own.style.getPropertyValue("--fs-head")).toBe("calc(var(--size) * var(--k-head, 1.35))");
    // only the live preview pane (.look-own) and the bundled Look miniature samples (.look-tile-sample) carry --* tokens;
    // no Settings control, label, or heading carries custom theme tokens
    const styled = [...container.querySelectorAll<HTMLElement>("[style]")].filter((el) => Array.from({ length: el.style.length }, (_, i) => el.style[i]).some((p) => p.startsWith("--")));
    const allowed = new Set([own, ...container.querySelectorAll<HTMLElement>(".look-tile-sample")]);
    expect(styled.length).toBe(allowed.size);
    for (const el of styled) expect(allowed.has(el)).toBe(true);
    // the dials read the note: Depth Lifted, Texture Dots, Type Balanced
    expect(screen.getByRole("radiogroup", { name: "Type" }).querySelector('[aria-checked="true"]')?.textContent).toBe("Balanced");
    expect(screen.getByRole("radiogroup", { name: "Depth" }).querySelector('[aria-checked="true"]')?.textContent).toBe("Lifted");
    expect(screen.getByRole("radiogroup", { name: "Texture" }).querySelector('[aria-checked="true"]')?.textContent).toBe("Dots");
  });

  it("Built-in look here draws the built-in theme on this device, keeps it there, and leaves the preview in the person's look", async () => {
    seedHome(MINE);
    render(<ThemeSettings />);
    const sw = screen.getByRole("switch", { name: "Built-in look here" });
    // first in Settings → Look, on a line marked safe
    expect(sw.closest("[data-safe]")).toBeTruthy();
    expect(sw.getAttribute("aria-checked")).toBe("false");
    await act(async () => { fireEvent.click(sw); });
    expect(sw.getAttribute("aria-checked")).toBe("true");
    expect(localStorage.getItem(BUILT_IN_KEY)).toBe("true");
    const builtIn = tokensOf(DEFAULT_THEME, false);
    for (const k of ["sans", "accent", "radius-card", "shadow-card", "texture"] as const) expect(tokensNow()[k], k).toBe(builtIn[k]);
    applyToDocument();
    expect(document.documentElement.dataset.themeSource).toBe("built-in");
    expect(document.querySelector<HTMLElement>(".look-own")!.style.getPropertyValue("--sans")).toBe("Wingdings, serif");
    // it outlasts the app
    _resetThemeStoreForTest();
    expect(builtInHere()).toBe(true);
    await act(async () => { fireEvent.click(screen.getByRole("switch", { name: "Built-in look here" })); });
    expect(localStorage.getItem(BUILT_IN_KEY)).toBeNull();
    expect(tokensNow().sans).toBe("Wingdings, serif");
  });

  it("the preview goes still with the person's look, older time names too, while the screen around it flows", async () => {
    seedHome({ ...MINE, motion: "still" });
    render(<ThemeSettings />);
    await act(async () => { fireEvent.click(screen.getByRole("switch", { name: "Built-in look here" })); });
    expect(tokensNow().motion).toBe("flowing");
    const own = document.querySelector<HTMLElement>(".look-own")!.style;
    for (const k of ["--t-instant", "--t-quick", "--t-state", "--t-sheet", "--t-step"]) expect(own.getPropertyValue(k), k).toBe("0ms");
    // each older name is worked out where it is declared: declared again here, from the 0s above
    expect(own.getPropertyValue("--t-press")).toBe("var(--t-quick)");
    expect(own.getPropertyValue("--t-page")).toBe("var(--t-state)");
    expect(own.getPropertyValue("--shift")).toBe("0px");
  });

  it("under Built-in look here, says once at the top that the choices show in the preview, and on a dial Daylight drops that it shows in neither", async () => {
    const texture = () => screen.getByRole("radiogroup", { name: "Texture" }).parentElement!.textContent ?? "";
    const top = () => document.querySelector(".look-status")!.textContent ?? "";
    seedHome(MINE);
    render(<ThemeSettings />);
    expect(top()).not.toContain("preview");
    expect(texture()).not.toMatch(/preview|Daylight/);
    await act(async () => { fireEvent.click(screen.getByRole("switch", { name: "Built-in look here" })); });
    expect(top()).toContain("Your own theme stays in home; the preview shows it.");
    expect(texture()).not.toMatch(/preview|Daylight/);
    cleanup();
    localStorage.clear();

    // the person's look asks for Daylight: the screen is on it, so the dials don't show here
    seedHome({ ...MINE, daylight: true });
    render(<ThemeSettings />);
    expect(screen.getByRole("switch", { name: "Daylight" }).getAttribute("aria-checked")).toBe("true");
    expect(texture()).toContain("This screen is on Daylight");
    // under Built-in look here the screen draws the built-in look and the preview that look on Daylight; the switch
    // still reads the person's look
    await act(async () => { fireEvent.click(screen.getByRole("switch", { name: "Built-in look here" })); });
    expect(tokensNow().daylight).toBe("false");
    expect(screen.getByRole("switch", { name: "Daylight" }).getAttribute("aria-checked")).toBe("true");
    expect(top()).toContain("the preview shows it, on Daylight.");
    expect(texture()).not.toContain("This screen is on Daylight");
    // Daylight draws no texture, so the choice shows in neither; it keeps the corners, so those show in the preview
    expect(texture()).toContain("Your look is on Daylight, so it shows in neither the screen nor the preview.");
    expect(screen.getByRole("radiogroup", { name: "Corners" }).parentElement!.textContent).not.toContain("neither");
  });

  it("with a setup open, a dial the setup's theme holds says so, naming the shadows it holds of Depth", () => {
    const open = (theme: Record<string, unknown>) => {
      cleanup();
      seedHome(MINE);
      const bundle = { contract: 1, id: "studio", name: "Studio", sources: [], theme };
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ vault: "home", settings: { bar: [], start: null, hubs: [], services: [], bundle: "studio" }, noteId: "s1", updatedAt: "2026-12-01T00:00:00Z", found: {}, apps: [{ app: bundle, path: "Parachute/Bundles/studio", noteId: "b1" }] }));
      _resetThemeStoreForTest();
      render(<ThemeSettings />);
    };
    const note = (name: string) => screen.getByRole("radiogroup", { name }).parentElement!.textContent ?? "";
    open({ motion: "flowing", materials: { shadow: { card: "none", seg: "none" }, texture: "none" } });
    expect(note("Depth")).toContain("Your setup Studio sets its own card and choice shadows, so your card and choice shadows show in the preview and outside the setup.");
    expect(note("Texture")).toContain("Your setup Studio sets its own, so it shows in the preview and outside the setup.");
    expect(note("Motion")).toContain("Your setup Studio sets its own");
    expect(note("Look")).not.toContain("Your setup");
    open({ materials: { shadow: { card: "none" } } });
    expect(note("Depth")).toContain("sets its own card shadow, so your card shadow shows in the preview");
    open({ materials: { shadow: { card: "none", sheet: "none", seg: "none" } } });
    expect(note("Depth")).toContain("sets its own, so it shows in the preview");
    expect(note("Motion")).not.toContain("Your setup");
  });

  it("on a screen that is still already, Still doesn't say it is held: only Flowing is", async () => {
    seedHome({ ...MINE, motion: "still" });
    render(<ThemeSettings />);
    await act(async () => { fireEvent.click(screen.getByRole("switch", { name: "Daylight" })); });
    const motion = screen.getByRole("radiogroup", { name: "Motion" }).parentElement!.textContent ?? "";
    expect(motion).toContain("Nothing moves");
    expect(motion).not.toContain("doesn't show here");
  });

  it("?look=built-in in the address draws the built-in look for the visit, with nothing kept", () => {
    seedHome(MINE);
    window.history.replaceState(null, "", "/settings/look?look=built-in");
    try {
      _resetThemeStoreForTest();
      expect(builtInHere()).toBe(true);
      expect(tokensNow().sans).toBe(DEFAULT_THEME.fonts.sans);
      expect(localStorage.getItem(BUILT_IN_KEY)).toBeNull();
    } finally {
      window.history.replaceState(null, "", "/");
      _resetThemeStoreForTest();
    }
    expect(builtInHere()).toBe(false);
  });

  it("shows the 5 bundled Look tiles, Yours (including Previous), and the Type dial; tapping a Look previews without writing", async () => {
    const calls: { method: string; url: string }[] = [];
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      calls.push({ method: (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase(), url: String(input instanceof Request ? input.url : input) });
      return new Response("{}", { status: 503 });
    });
    const hubWrites = () => calls.filter((c) => c.method !== "GET");
    onTestFinished(() => fetchSpy.mockRestore());
    seedHome({ look: "paper", accent: "terracotta", materials: { type: TYPE_PRESETS.editorial } });
    _seedSavedLooksForTest("home", [
      { id: "prev-1", path: PREVIOUS_LOOK_PATH, content: "", tags: [LOOK_TAG], metadata: { theme: { look: "ink", accent: "sage" } }, createdAt: "2026-12-19T09:00:00Z", updatedAt: "2026-12-19T09:00:00Z" },
      { id: "saved-1", path: "Parachute/Looks/Midnight Studio", content: "", tags: [LOOK_TAG], metadata: { theme: { look: "ink", palette: "studio", accent: "plum" } }, createdAt: "2026-12-19T10:00:00Z", updatedAt: "2026-12-19T10:00:00Z" },
    ]);
    render(<ThemeSettings />);

    // Five bundled Look tiles present
    const looksGroup = screen.getByRole("group", { name: "Bundled looks" });
    for (const name of ["Paper", "Ink", "Studio", "Gallery", "Broadsheet"]) {
      expect(looksGroup.textContent).toContain(name);
    }
    // Type dial reads Editorial from the note
    expect(screen.getByRole("radiogroup", { name: "Type" }).querySelector('[aria-checked="true"]')?.textContent).toBe("Editorial");

    // Yours lists Previous and Midnight Studio
    const yoursGroup = screen.getByRole("group", { name: "Yours" });
    expect(yoursGroup.textContent).toContain("Previous");
    expect(yoursGroup.textContent).toContain("Midnight Studio");

    // Tapping Studio tile previews it immediately with zero vault writes
    const beforeStorage = localStorage.getItem(THEME_KEY);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^Studio\b/i }));
    });
    expect(previewNow()?.name).toBe("Studio");
    expect(previewNow()?.showing).toBe("preview");
    expect(localStorage.getItem(THEME_KEY)).toBe(beforeStorage);
    // one preview line, the foot line's: Settings says so and holds its dials until Keep, Mine or Done
    expect(screen.queryByRole("region", { name: "Active look preview" })).toBeNull();
    expect(document.querySelector(".look-status")?.textContent).toContain("Previewing Studio");
    const typeRadio = screen.getByRole("radiogroup", { name: "Type" }).querySelector("button")!;
    expect(typeRadio.disabled).toBe(true);
    await act(async () => { setPreviewShowing("mine"); });
    expect(screen.getByRole("radiogroup", { name: "Type" }).querySelector("button")!.disabled).toBe(false);
    await act(async () => { setPreviewShowing("preview"); });
    // previewing wrote nothing to the hub: no request but reads
    expect(hubWrites()).toEqual([]);

    // Tapping Previous previews the saved Previous look
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    });
    expect(previewNow()?.name).toBe("Previous");
    expect(previewNow()?.source).toBe("saved");
  });

  it("on a Studio record the Look dial checks neither Paper nor Ink, so a tap on Ink goes back to plain Ink", () => {
    seedHome({ look: "ink", palette: "studio" });
    render(<ThemeSettings />);
    const look = screen.getByRole("radiogroup", { name: "Look" });
    expect(look.querySelector('[aria-checked="true"]')).toBeNull();
  });
});
