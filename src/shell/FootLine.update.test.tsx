// The line above the bar for a newer build (FootLine.tsx): a Mac that updates in place says Restart, and while it puts
// the build in place says so with nothing to press; a Mac on a feed without its signed build keeps Download (the dmg).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import FootLine from "./FootLine";
import { checkUpdates, download, OWN, resetUpdates } from "./updates";

const FEED = "https://builds.example.org/parachute/latest.json";
const later = JSON.stringify({ v: 1, at: OWN.at + 60, commit: "fedcba9", files: { mac: "p.dmg" } });
const show = () => render(<MemoryRouter><FootLine /></MemoryRouter>);

describe("the update line on a Mac", () => {
  beforeEach(() => { resetUpdates(); localStorage.clear(); });
  afterEach(cleanup);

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
});
