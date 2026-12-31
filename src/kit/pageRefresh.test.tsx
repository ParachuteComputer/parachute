// @vitest-environment jsdom
// Point 1 & Point 3 (Page refresh everywhere):
// - Page with onRefresh renders a Refresh button on desktop/computer (with or without a title),
//   triggers refresh on the `R` key when focus is not in a text field or dialog, keeps touch pull-to-refresh,
//   reports refreshability to the shell menu (`page.refreshable`) and responds to shell menu refresh (`onPageRefresh`),
//   and reads again unasked when the app comes back (`visibilitychange`, `online`).
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Page } from "./screen";

const calls: { ns: string; method: string; params: unknown }[] = [];
const pageRefreshListeners = new Set<() => void>();

beforeEach(() => {
  calls.length = 0;
  pageRefreshListeners.clear();
  (globalThis as unknown as { parachute: unknown }).parachute = {
    call: async (ns: string, method: string, params: unknown) => {
      calls.push({ ns, method, params });
      return null;
    },
    onPageRefresh: (cb: () => void) => {
      pageRefreshListeners.add(cb);
      return () => { pageRefreshListeners.delete(cb); };
    },
  };
});

afterEach(() => {
  cleanup();
  delete (globalThis as unknown as { parachute?: unknown }).parachute;
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
});

describe("Page refresh affordances (button, R key, touch pull, menu hook, wake/online)", () => {
  it("renders a Refresh button when onRefresh is given and invokes onRefresh on click without concurrent duplicates", async () => {
    let release!: () => void;
    const onRefresh = vi.fn(() => new Promise<void>((r) => { release = r; }));
    render(<Page title="Notes" onRefresh={onRefresh}><p>Hello</p></Page>);

    const btn = screen.getByRole("button", { name: "Refresh" });
    expect(btn).toBeTruthy();

    fireEvent.click(btn);
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(btn.getAttribute("aria-busy")).toBe("true");

    // Second click while busy does not double-run
    fireEvent.click(btn);
    expect(onRefresh).toHaveBeenCalledTimes(1);

    await act(async () => { release(); await Promise.resolve(); });
    await waitFor(() => expect(btn.getAttribute("aria-busy")).toBeNull());
  });

  it("renders a Refresh button even on a bare Page without title/aside, and renders none when onRefresh is omitted", () => {
    const onRefresh = vi.fn();
    const { rerender } = render(<Page onRefresh={onRefresh}><p>Bare</p></Page>);
    expect(screen.getByRole("button", { name: "Refresh" })).toBeTruthy();

    rerender(<Page title="Static"><p>No refresh</p></Page>);
    expect(screen.queryByRole("button", { name: "Refresh" })).toBeNull();
  });

  it("triggers onRefresh on R key when focus is not in a text field or dialog, and ignores modifiers", async () => {
    const onRefresh = vi.fn();
    render(
      <Page title="Notes" onRefresh={onRefresh}>
        <input aria-label="Field" />
        <textarea aria-label="Area" />
        <div contentEditable suppressContentEditableWarning data-testid="ce">edit</div>
      </Page>,
    );

    // Inside input / textarea / contenteditable: ignored
    fireEvent.keyDown(screen.getByLabelText("Field"), { key: "r" });
    fireEvent.keyDown(screen.getByLabelText("Area"), { key: "r" });
    fireEvent.keyDown(screen.getByTestId("ce"), { key: "r" });
    expect(onRefresh).not.toHaveBeenCalled();

    // With modifiers (Ctrl+R, Cmd+R, Alt+R, Shift+R): ignored so browser refresh isn't hijacked
    fireEvent.keyDown(document.body, { key: "r", ctrlKey: true });
    fireEvent.keyDown(document.body, { key: "r", metaKey: true });
    fireEvent.keyDown(document.body, { key: "r", altKey: true });
    fireEvent.keyDown(document.body, { key: "R", shiftKey: true });
    expect(onRefresh).not.toHaveBeenCalled();

    // Plain R outside fields: refreshes
    fireEvent.keyDown(document.body, { key: "r" });
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));

    // While a modal dialog is open: ignored
    const dlg = document.createElement("div");
    dlg.setAttribute("role", "dialog");
    document.body.appendChild(dlg);
    try {
      fireEvent.keyDown(document.body, { key: "r" });
      expect(onRefresh).toHaveBeenCalledTimes(1);
    } finally {
      dlg.remove();
    }
  });

  it("keeps touch pull-to-refresh working", async () => {
    const onRefresh = vi.fn();
    render(<Page title="Notes" onRefresh={onRefresh}><p>Body</p></Page>);
    Object.defineProperty(window, "scrollY", { configurable: true, value: 0 });
    fireEvent.touchStart(window, { touches: [{ clientY: 10 }] });
    fireEvent.touchMove(window, { touches: [{ clientY: 110 }] });
    fireEvent.touchEnd(window);
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
  });

  it("reports refreshability to the shell menu and runs onRefresh when the shell requests refresh", async () => {
    const onRefresh = vi.fn();
    const { unmount } = render(<Page title="Notes" onRefresh={onRefresh}><p>Body</p></Page>);
    await waitFor(() => {
      expect(calls.some((c) => c.ns === "page" && c.method === "refreshable" && (c.params as { canRefresh: boolean }).canRefresh === true)).toBe(true);
    });

    await act(async () => {
      for (const cb of pageRefreshListeners) cb();
      await Promise.resolve();
    });
    expect(onRefresh).toHaveBeenCalledTimes(1);

    unmount();
    await waitFor(() => {
      const last = calls.filter((c) => c.ns === "page" && c.method === "refreshable").at(-1);
      expect(last?.params).toEqual({ canRefresh: false });
    });
  });

  it("leaves R to an applet that uses it", () => {
    const onRefresh = vi.fn();
    render(<Page title="Notes" onRefresh={onRefresh}><p>Body</p></Page>);
    const own = (e: KeyboardEvent) => { if (e.key === "r") e.preventDefault(); };
    document.addEventListener("keydown", own);
    try { fireEvent.keyDown(document.body, { key: "r" }); } finally { document.removeEventListener("keydown", own); }
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it("reads again unasked after a while away, but not after a glance at another tab, nor while offline", async () => {
    const now = vi.spyOn(Date, "now");
    const t0 = 1_800_000_000_000;
    const onRefresh = vi.fn(), onReread = vi.fn();
    render(<Page title="Notes" onRefresh={onRefresh} onReread={onReread}><p>Body</p></Page>);
    const away = async (ms: number) => {
      now.mockReturnValue(t0);
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
      now.mockReturnValue(t0 + ms);
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    };
    try {
      await away(2_000);
      expect(onReread).not.toHaveBeenCalled();
      await away(60_000);
      expect(onReread).toHaveBeenCalledTimes(1);
      const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
      await away(60_000);
      expect(onReread).toHaveBeenCalledTimes(1);
      onLine.mockRestore();
      await act(async () => { window.dispatchEvent(new Event("online")); });
      expect(onReread).toHaveBeenCalledTimes(2);
      // back online while hidden, a moment only: read when it is seen
      now.mockReturnValue(t0);
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("online"));
      expect(onReread).toHaveBeenCalledTimes(2);
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
      expect(onReread).toHaveBeenCalledTimes(3);
      // (nobody asked: never the person's own refresh)
      expect(onRefresh).not.toHaveBeenCalled();
    } finally { now.mockRestore(); }
  });

  it("without onReread, coming back online runs onRefresh", async () => {
    const onRefresh = vi.fn();
    render(<Page title="Notes" onRefresh={onRefresh}><p>Body</p></Page>);

    window.dispatchEvent(new Event("online"));
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
  });
});
