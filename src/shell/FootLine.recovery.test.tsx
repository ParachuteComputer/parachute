// Short notice in FootLine when the shell reloaded the window after a WebKitGTK web-process crash.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import FootLine from "./FootLine";
import { resetUpdates } from "./updates";
import { _resetThemeStoreForTest } from "../theme/store";
import { _resetLookStoreForTest } from "../theme/lookStore";
import { AUTO_DISMISS_MS, _resetReloadNoticeForTest, checkReloadNotice } from "./recovery";

const show = () => render(<MemoryRouter><FootLine /></MemoryRouter>);

describe("renderer reload notice in FootLine", () => {
  beforeEach(() => {
    resetUpdates();
    _resetThemeStoreForTest();
    _resetLookStoreForTest();
    _resetReloadNoticeForTest();
    localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
    _resetReloadNoticeForTest();
    _resetThemeStoreForTest();
    _resetLookStoreForTest();
  });

  it("shows a dismissible data-safe notice after a web-process crash reload", async () => {
    await act(async () => {
      checkReloadNotice(async () => ({ reason: "crashed", count: 1 }));
    });
    show();
    const aside = screen.getByLabelText("View reloaded");
    expect(aside.hasAttribute("data-safe")).toBe(true);
    expect(screen.getByRole("status").textContent).toBe("Parachute crashed and reloaded.");

    await act(async () => {
      screen.getByRole("button", { name: "Dismiss" }).click();
    });
    expect(screen.queryByLabelText("View reloaded")).toBeNull();
  });

  it("says out of memory for ExceededMemoryLimit and auto-dismisses", async () => {
    vi.useFakeTimers();
    await act(async () => {
      checkReloadNotice(async () => ({ reason: "exceeded_memory_limit", count: 2 }));
    });
    show();
    expect(screen.getByRole("status").textContent).toBe("Parachute ran out of memory and reloaded.");

    await act(async () => {
      vi.advanceTimersByTime(AUTO_DISMISS_MS);
    });
    expect(screen.queryByLabelText("View reloaded")).toBeNull();
  });
});
