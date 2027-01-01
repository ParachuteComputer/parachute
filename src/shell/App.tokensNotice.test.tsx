import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Native } from "../services/native";

const fakeRef = { current: null as Native | null };
vi.mock("../services/native", async () => {
  const actual = await vi.importActual<typeof import("../services/native")>("../services/native");
  return { ...actual, nativeNow: () => Promise.resolve(fakeRef.current) };
});

import { AppRoutes } from "./App";

afterEach(() => {
  cleanup();
  localStorage.clear();
  fakeRef.current = null;
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  delete (window as unknown as Record<string, unknown>).__TAURI_EVENT_PLUGIN_INTERNALS__;
  vi.restoreAllMocks();
});

const fakeTauri = () => {
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
    transformCallback: () => 0,
    invoke: async () => undefined,
  };
  (window as unknown as Record<string, unknown>).__TAURI_EVENT_PLUGIN_INTERNALS__ = {
    unregisterListener: () => {},
  };
};
const baseNative = {
  levelsStatus: async () => ({ locked: false, left_ms: null, pin: false }),
  idleTouch: async () => ({ locked: false, left_ms: null, pin: false }),
};

describe("AppRoutes TokensProblemNotice", () => {
  it("renders backup notices above shell frames with Dismiss and Delete backup controls", async () => {
    fakeTauri();
    const backupMsg = "Some saved service sign-ins couldn't be read; a backup is kept at service-tokens.json.corrupt-1. Sign in again to restore them.";
    const tokensClearBackups = vi.fn(async () => {});
    fakeRef.current = {
      ...baseNative,
      tokensProblem: async () => backupMsg,
      tokensClearBackups,
    } as unknown as Native;

    render(<MemoryRouter initialEntries={["/"]}><AppRoutes /></MemoryRouter>);

    const dialog = await screen.findByRole("alertdialog", { name: "Service sign-in notice" });
    expect(dialog.parentElement?.className).toContain("sheet-scrim");
    expect(dialog.parentElement?.className).toContain("sheet-over-frames");
    expect(within(dialog).getByText(backupMsg)).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete backup" }));
    await vi.waitFor(() => expect(tokensClearBackups).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(screen.queryByRole("alertdialog", { name: "Service sign-in notice" })).toBeNull());
  });

  it("renders symlink refusal above shell frames without a Delete backup button, and supports Dismiss", async () => {
    fakeTauri();
    const symlinkMsg = "Saved service sign-ins couldn't be read because the token file is a symlink.";
    fakeRef.current = {
      ...baseNative,
      tokensProblem: async () => symlinkMsg,
      tokensClearBackups: vi.fn(async () => {}),
    } as unknown as Native;

    render(<MemoryRouter initialEntries={["/"]}><AppRoutes /></MemoryRouter>);

    const dialog = await screen.findByRole("alertdialog", { name: "Service sign-in notice" });
    expect(dialog.parentElement?.className).toContain("sheet-over-frames");
    expect(within(dialog).getByText(symlinkMsg)).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Delete backup" })).toBeNull();

    fireEvent.click(within(dialog).getByRole("button", { name: "Dismiss" }));
    await vi.waitFor(() => expect(screen.queryByRole("alertdialog", { name: "Service sign-in notice" })).toBeNull());
  });
});
