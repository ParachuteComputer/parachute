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

  it("renders all 6 semantic dials, live WCAG AA badge, and real kit parts preview (no fake .look-preview boxes)", () => {
    const { container } = render(<ThemeSettings />);
    expect(screen.getByRole("radiogroup", { name: "Look" })).toBeTruthy();
    expect(screen.getByRole("radiogroup", { name: "Appearance" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Accent" })).toBeTruthy();
    expect(screen.getByRole("radiogroup", { name: "Corners" })).toBeTruthy();
    expect(screen.getByRole("radiogroup", { name: "Density" })).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Daylight" })).toBeTruthy();

    // Live contrast badge confirms AA
    expect(container.querySelector(".look-aa-badge")?.textContent).toMatch(/^AA · \d+\.\d:1$/);

    // Live preview built from real kit parts (.pa-card, .pa-search, .pa-list, .pa-button, .pa-tag)
    const live = screen.getByRole("group", { name: "Live preview" });
    expect(live.querySelector(".pa-card")).toBeTruthy();
    expect(live.querySelector(".pa-search")).toBeTruthy();
    expect(live.querySelector(".pa-list")).toBeTruthy();
    expect(live.querySelector(".pa-button.pa-primary")).toBeTruthy();
    expect(live.querySelector(".pa-tag")).toBeTruthy();

    // Dead legacy preview classes are gone
    expect(container.querySelector(".look-preview")).toBeNull();
    expect(container.querySelector(".look-preview-screen")).toBeNull();
  });

  it("updates derived tokens live when switching Look, Accent, Corners, Density, Appearance, and Daylight", async () => {
    render(<ThemeSettings />);

    // Default Paper + Soft 10px
    expect(tokensNow().look).toBe("paper");
    expect(tokensNow()["radius-control"]).toBe("10px");
    const paperGround = tokensNow().ground;

    // Switch Look to Ink
    await act(async () => { fireEvent.click(screen.getByRole("radio", { name: "Ink" })); });
    expect(tokensNow().look).toBe("ink");
    expect(tokensNow().ground).not.toBe(paperGround);

    // Switch Accent to Sage
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Sage" })); });
    expect(tokensNow().accent).not.toBe("");

    // Switch Corners to Sharp (4px) and back to Soft (10px)
    await act(async () => { fireEvent.click(screen.getByRole("radio", { name: "Sharp" })); });
    expect(tokensNow()["radius-control"]).toBe("4px");
    await act(async () => { fireEvent.click(screen.getByRole("radio", { name: "Soft" })); });
    expect(tokensNow()["radius-control"]).toBe("10px");

    // Switch Density to Roomy
    await act(async () => { fireEvent.click(screen.getByRole("radio", { name: "Roomy" })); });
    expect(tokensNow().pad).toBe("20px");
    expect(tokensNow().gap).toBe("16px");

    // Switch Appearance to Dark
    await act(async () => { fireEvent.click(screen.getByRole("radio", { name: "Dark" })); });
    expect(tokensNow().scheme).toBe("dark");

    // Toggle Daylight on: collapses to #ffffff ground, #000000 ink, 2px borders, still motion
    const daylight = screen.getByRole("switch", { name: "Daylight" });
    await act(async () => { fireEvent.click(daylight); });
    expect(daylight.getAttribute("aria-checked")).toBe("true");
    expect(tokensNow().daylight).toBe("true");
    expect(tokensNow().ground).toBe("#ffffff");
    expect(tokensNow().ink).toBe("#000000");
    expect(tokensNow()["border-w"]).toBe("2px");
    expect(tokensNow().motion).toBe("still");

    // Toggle Daylight off: restores Dark Ink theme
    await act(async () => { fireEvent.click(daylight); });
    expect(daylight.getAttribute("aria-checked")).toBe("false");
    expect(tokensNow().daylight).toBe("false");
    expect(tokensNow().scheme).toBe("dark");
    expect(tokensNow().look).toBe("ink");
  });
});
