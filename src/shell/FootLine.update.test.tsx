// The line above the bar for a newer build (FootLine.tsx): a Mac that updates in place says Restart, and while it puts
// the build in place says so with nothing to press; a Mac on a feed without its signed build keeps Download (the dmg).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import FootLine from "./FootLine";
import { checkUpdates, download, OWN, resetUpdates } from "./updates";
import { _resetThemeStoreForTest, endPreview, previewNow, startPreview } from "../theme/store";
import { LOOK_TAG, _resetLookStoreForTest, _seedSavedLooksForTest } from "../theme/lookStore";
import { bundledLookRecord } from "../theme/looks";
import { VAULTS_KEY } from "../vault/store";
import { WHOSE_KEY } from "../vault/whose";

const FEED = "https://builds.example.org/parachute/latest.json";
const later = JSON.stringify({ v: 1, at: OWN.at + 60, commit: "fedcba9", files: { mac: "p.dmg" } });
const show = () => render(<MemoryRouter><FootLine /></MemoryRouter>);

describe("the update line on a Mac", () => {
  beforeEach(() => { resetUpdates(); _resetThemeStoreForTest(); _resetLookStoreForTest(); localStorage.clear(); });
  afterEach(() => { cleanup(); _resetThemeStoreForTest(); _resetLookStoreForTest(); });

  it("says Restart where the Mac updates in place, then that it is restarting, with no Later to press", async () => {
    await checkUpdates(true, async () => ({ feed: FEED, body: later, platform: "mac", in_place: true }));
    show();
    expect(screen.getByText(/A newer Parachute is ready/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Restart" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Download" })).toBeNull();
    let hold: () => void = () => {};
    await act(async () => {
      void download({ at: OWN.at + 60, commit: "fedcba9", url: "https://builds.example.org/parachute/p.dmg" }, true, (step) => new Promise<void>((done) => {
        step({ stage: "download", got: 5, total: 10 });
        step({ stage: "install", checked: true, commit: "fedcba9", at: OWN.at + 60 });
        hold = done; // the Mac restarts here: the answer never comes
      }));
    });
    expect(screen.getByRole("status").textContent).toBe("Restarting with the newer Parachute…");
    expect(screen.queryByRole("button")).toBeNull();
    hold();
  });

  it("keeps Download (the dmg in the browser) when the feed has no signed build for the Mac", async () => {
    await checkUpdates(true, async () => ({ feed: FEED, body: later, platform: "mac", in_place: false }));
    show();
    expect(screen.getByRole("button", { name: "Download" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Restart" })).toBeNull();
  });

  // T-670: a Linux AppImage updates in place as the Mac does (its own file, src-tauri/src/updates.rs)
  it("says Restart on a Linux AppImage that updates in place, and Download where it doesn't", async () => {
    const linux = JSON.stringify({ v: 1, at: OWN.at + 60, commit: "fedcba9", files: { linux: "p.AppImage" } });
    await checkUpdates(true, async () => ({ feed: FEED, body: linux, platform: "linux", in_place: true }));
    show();
    expect(screen.getByRole("button", { name: "Restart" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Download" })).toBeNull();
    let hold: () => void = () => {};
    await act(async () => {
      void download({ at: OWN.at + 60, commit: "fedcba9", url: "https://builds.example.org/parachute/p.AppImage" }, true, (step) => new Promise<void>((done) => {
        step({ stage: "install", checked: true, commit: "fedcba9", at: OWN.at + 60 });
        hold = done;
      }));
    });
    expect(screen.getByRole("status").textContent).toBe("Restarting with the newer Parachute…");
    hold();
    cleanup();
    resetUpdates();
    await checkUpdates(true, async () => ({ feed: FEED, body: linux, platform: "linux", in_place: false }));
    show();
    expect(screen.getByRole("button", { name: "Download" })).toBeTruthy();
  });

  it("renders a data-safe Look preview bar (Mine | Preview · Keep) and toggles without writing", async () => {
    startPreview({ name: "Gallery", raw: bundledLookRecord("gallery"), source: "bundled" });
    show();
    const aside = screen.getByLabelText("Look preview");
    expect(aside.hasAttribute("data-safe")).toBe(true);
    expect(aside.textContent).toContain("Previewing Gallery");
    const mineBtn = screen.getByRole("button", { name: "Mine" });
    const prevBtn = screen.getByRole("button", { name: "Preview" });
    expect(prevBtn.getAttribute("aria-pressed")).toBe("true");
    expect(mineBtn.getAttribute("aria-pressed")).toBe("false");

    await act(async () => { mineBtn.click(); });
    expect(previewNow()?.showing).toBe("mine");
    expect(mineBtn.getAttribute("aria-pressed")).toBe("true");

    await act(async () => { screen.getByRole("button", { name: "Stop preview" }).click(); });
    expect(previewNow()).toBeNull();
    endPreview();
  });

  it("offers a newly arrived look from another client on the data-safe foot line", async () => {
    localStorage.setItem(VAULTS_KEY, JSON.stringify([{ key: "home", issuer: "https://hub.example", vault: "home", tokenEndpoint: "https://hub.example/token", clientId: "cid", accessToken: "tok", scope: "vault:home:write", addedAt: "2026-12-01T00:00:00Z" }]));
    localStorage.setItem(WHOSE_KEY, JSON.stringify({ whose: { "https://hub.example home": "mine" }, ask: [] }));
    _seedSavedLooksForTest("home", [
      { id: "l-new", path: "Parachute/Looks/Midnight Studio", content: "", tags: [LOOK_TAG], metadata: { by: "Claude", theme: bundledLookRecord("studio") }, createdAt: "2026-12-19T12:00:00Z", updatedAt: "2026-12-19T12:00:00Z" },
    ], { offerChanges: true });
    show();
    const offer = screen.getByLabelText("A new look");
    expect(offer.hasAttribute("data-safe")).toBe(true);
    expect(offer.textContent).toContain("Claude made a look: Midnight Studio");

    await act(async () => { screen.getByRole("button", { name: "Preview" }).click(); });
    expect(previewNow()?.name).toBe("Midnight Studio");
    expect(screen.getByLabelText("Look preview")).toBeTruthy();
  });
});
