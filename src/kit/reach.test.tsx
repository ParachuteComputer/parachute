// Offline, a page drawn from what the app kept says so (T-679 0.4): the shell tells the frame whether it can reach the
// applet's vaults and when the oldest copy it answered from was read (frameKit `reach`, the `vault.reach` event), and
// the kit's Page draws one quiet line, "Offline · as of 10:42 AM", only then. Online, or offline with nothing kept shown,
// no line. (The frame kit's side: applet/kits/frameKit.reach.test.ts.)
// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Page } from "./screen";
import { when } from "./when";

type Reach = { offline: boolean; at: number | null };
const g = globalThis as unknown as { parachute?: unknown };

afterEach(() => { cleanup(); delete g.parachute; });

describe("Page's offline line", () => {
  /** The kit as the frame gives it: its reach now, and the shell's word when it changes. */
  function kitWith(r: Reach) {
    const cbs: ((r: Reach) => void)[] = [];
    let now = r;
    g.parachute = { reach: () => now, onReach: (cb: (r: Reach) => void) => { cbs.push(cb); return () => { cbs.splice(cbs.indexOf(cb), 1); }; } };
    return (next: Reach) => act(() => { now = next; cbs.forEach((f) => f(next)); });
  }
  const at = new Date(); at.setHours(10, 42, 0, 0);

  it("offline and drawn from what was kept: one quiet line, and when it was read", () => {
    kitWith({ offline: true, at: at.getTime() });
    render(<Page title="Kitchen"><p>Bread</p></Page>);
    const line = screen.getByRole("status");
    expect(line.textContent).toBe(`Offline · as of ${when.time(at)}`);
    expect(line.className).toBe("pa-stale");
  });
  it("online: no line; offline with nothing kept shown: none either; it comes and goes with the shell's word", () => {
    const tell = kitWith({ offline: false, at: null });
    render(<Page title="Kitchen"><p>Bread</p></Page>);
    expect(screen.queryByText(/^Offline/)).toBeNull();
    tell({ offline: true, at: null });
    expect(screen.queryByText(/^Offline/)).toBeNull();
    const day = new Date(at.getTime() - 3 * 86_400_000);
    tell({ offline: true, at: day.getTime() });
    expect(screen.getByText(/^Offline · as of /).textContent).toBe(`Offline · as of ${when.short(day)}, ${when.time(day)}`);
    tell({ offline: false, at: null });
    expect(screen.queryByText(/^Offline/)).toBeNull();
  });
  it("an app before 12-10 (no reach in its kit): no line, nothing breaks", () => {
    g.parachute = {};
    render(<Page title="Kitchen"><p>Bread</p></Page>);
    expect(screen.getByText("Bread")).toBeTruthy();
    expect(screen.queryByText(/^Offline/)).toBeNull();
  });
});
