// @vitest-environment jsdom
// Settings → Look (src/views/ThemeSettings.tsx): 6 semantic dials (Look, Appearance, Accent, Corners, Density, Daylight)
// plus live preview built from real kit parts and live WCAG AA contrast badge.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import ThemeSettings from "./ThemeSettings";
import { _resetThemeStoreForTest, tokensNow } from "../theme/store";

describe("ThemeSettings (Settings → Look)", () => {
  beforeEach(() => {
    localStorage.clear();
    _resetThemeStoreForTest();
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    _resetThemeStoreForTest();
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
});
