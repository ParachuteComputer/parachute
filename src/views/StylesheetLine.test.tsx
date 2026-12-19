// @vitest-environment jsdom
// The theme's stylesheet as the person meets it (T-1256 Slice 4): the Stylesheet line in Settings → Look (its size, whether
// it runs here and why not, View, Off on this device / Preview), and the line above the bar that asks about a sheet this
// device hasn't kept (Preview, Not here).
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { StylesheetLine } from "./ThemeSettings";
import FootLine from "../shell/FootLine";
import { THEME_KEY, _resetThemeStoreForTest, endPreview, keepPreview, previewNow, setBuiltInHere, setScreen, sheetCssNow } from "../theme/store";
import { _resetLookStoreForTest } from "../theme/lookStore";
import { VAULTS_KEY } from "../vault/store";
import { WHOSE_KEY } from "../vault/whose";

const SHEET = ".pa-card { outline: 2px solid red; }\na { background: url(https://evil.example/x); }";
function seed(sheet: string) {
  localStorage.clear();
  localStorage.setItem(VAULTS_KEY, JSON.stringify([{ key: "home", issuer: "https://hub.example", vault: "home", tokenEndpoint: "https://hub.example/token", clientId: "cid", accessToken: "tok", scope: "vault:home:write", addedAt: "2026-12-01T00:00:00Z" }]));
  localStorage.setItem(WHOSE_KEY, JSON.stringify({ whose: { "https://hub.example home": "mine" }, ask: [] }));
  localStorage.setItem(THEME_KEY, JSON.stringify({ vault: "home", theme: { look: "paper" }, noteId: "t1", ...(sheet ? { sheet } : {}) }));
  _resetThemeStoreForTest();
}

beforeEach(() => { _resetLookStoreForTest(); });
afterEach(() => { cleanup(); endPreview(); setBuiltInHere(false); setScreen("theme"); localStorage.clear(); _resetThemeStoreForTest(); });

describe("Settings → Look: the Stylesheet line", () => {
  it("is absent for a note with no stylesheet (today's one sentence)", () => {
    seed("");
    const { container } = render(<StylesheetLine />);
    expect(container.textContent).toBe("");
  });

  it("a sheet not kept here: its size and rules, what was cut, View shows it as written, and Preview", async () => {
    seed(SHEET);
    render(<StylesheetLine />);
    const line = screen.getByRole("group", { name: "Stylesheet" });
    expect(line.textContent).toMatch(/\d+ bytes · 2 rules · 1 cut/);
    expect(screen.getByRole("status").textContent).toMatch(/^Not on this device yet: it runs once you preview and Keep it here\. One part was cut/);
    expect(line.querySelector("pre")!.textContent).toBe(SHEET);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Preview" })); });
    expect(previewNow()?.source).toBe("note");
    expect(screen.getByRole("status").textContent).toMatch(/^In the preview on this device\./);
    await act(async () => { await keepPreview(); });
    expect(screen.getByRole("status").textContent).toMatch(/^On, on this device: in your applets and your notes' screens, never in Settings or the bar\./);
  });

  it("kept: Off on this device turns it off here, and says so", async () => {
    seed(SHEET);
    render(<StylesheetLine />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Preview" })); });
    await act(async () => { await keepPreview(); });
    expect(sheetCssNow()).not.toBe("");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Off on this device" })); });
    expect(sheetCssNow()).toBe("");
    expect(screen.getByRole("status").textContent).toMatch(/^Off on this device\./);
    expect(screen.getByRole("button", { name: "Preview" })).toBeTruthy();
  });

  it("says it isn't sent in Daylight, nor under Built-in look here", async () => {
    seed(SHEET);
    render(<StylesheetLine />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Preview" })); });
    await act(async () => { await keepPreview(); });
    await act(async () => { setScreen("daylight"); });
    expect(screen.getByRole("status").textContent).toMatch(/^Kept on this device\. Not sent in Daylight\./);
    await act(async () => { setScreen("theme"); setBuiltInHere(true); });
    expect(screen.getByRole("status").textContent).toMatch(/^Not sent while this device draws the built-in look\./);
    expect(screen.queryByRole("button", { name: "Off on this device" })).toBeNull();
  });

  it("a refused sheet says why, and offers nothing to run", () => {
    seed("a { color: red; }}");
    render(<StylesheetLine />);
    expect(screen.getByRole("status").textContent).toBe('Not used: It has a "}" with nothing open.');
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("the line above the bar: a stylesheet this device hasn't kept", () => {
  const foot = () => render(<MemoryRouter><FootLine /></MemoryRouter>);

  it("asks, in the built-in look (data-safe); Preview previews the note's look with its sheet", async () => {
    seed(SHEET);
    foot();
    const line = screen.getByRole("complementary", { name: "Your look changed" });
    expect(line.hasAttribute("data-safe")).toBe(true);
    expect(line.textContent).toMatch(/^Your look has changedPreviewNot here$/);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Preview" })); });
    expect(previewNow()?.source).toBe("note");
    expect(sheetCssNow()).toContain("outline: 2px solid red");
    // the preview takes the line: Keep is there
    expect(screen.getByRole("button", { name: "Keep" })).toBeTruthy();
  });

  it("Not here turns it off on this device, and the line goes", async () => {
    seed(SHEET);
    foot();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Not here" })); });
    expect(screen.queryByRole("complementary", { name: "Your look changed" })).toBeNull();
    expect(sheetCssNow()).toBe("");
  });

  it("says nothing for a note with no stylesheet", () => {
    seed("");
    foot();
    expect(screen.queryByRole("complementary", { name: "Your look changed" })).toBeNull();
  });
});

describe("an applet's frame and the kept sheet's first-session mark", () => {
  it("is marked only while the frame is on screen, not while its screen is kept hidden; leaving it proves the sheet", async () => {
    const { default: AppletFrame } = await import("../applet/frame");
    const { createRouter } = await import("../applet/router");
    const { SHEET_KEY, previewNoteSheet } = await import("../theme/store");
    seed(SHEET);
    act(() => { previewNoteSheet(); });
    await act(async () => { await keepPreview(); });
    _resetThemeStoreForTest(); // a later start: kept, not yet shown
    const frame = (shown: boolean) => <AppletFrame sheet shown={shown} html="<p>hi</p>" title="Notes" router={createRouter([])} grant={{}} ready={{}} />;
    const view = render(frame(false));
    expect(localStorage.getItem(SHEET_KEY)).not.toMatch(/starting/);
    view.rerender(frame(true));
    expect(JSON.parse(localStorage.getItem(SHEET_KEY)!).starting).toBeTruthy();
    view.unmount();
    await act(async () => {});
    expect(JSON.parse(localStorage.getItem(SHEET_KEY)!).proven).toBeTruthy();
  });
});

describe("the kept sheet that stopped the app, in Settings", () => {
  it("in Daylight, the stopped state stands alone: no Daylight note under it", async () => {
    const { SHEET_KEY, previewNoteSheet, sheetFrameShown, _takeThemeRowsForTest } = await import("../theme/store");
    seed(SHEET);
    act(() => { previewNoteSheet(); });
    await act(async () => { await keepPreview(); });
    // the note gets another sheet, and the one kept here stops the app
    _takeThemeRowsForTest("home", [{ id: "t1", path: "Parachute/Theme", tags: ["parachute-theme"], metadata: { theme: { look: "ink" } }, content: "```css\n.pa-card{outline:1px solid}\n```\n", createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-19T00:00:00Z" } as never]);
    sheetFrameShown();
    expect(JSON.parse(localStorage.getItem(SHEET_KEY)!).starting).toBeTruthy();
    _resetThemeStoreForTest();
    setScreen("daylight");
    render(<StylesheetLine />);
    expect(screen.getByRole("status").textContent).toMatch(/^Not on this device: the one kept here was showing when Parachute stopped, and is off\. The line above the bar brings it back; Preview here shows this one\.$/);
  });
});
