// P1-4: home.start respects asksFirst(from), so a stylesheet dressing the built-in frame cannot lure a tap into
// changing the start applet or calling chooseStart without shell confirmation.
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  sheetRuns: false,
  confirmResult: true,
  confirmWrite: vi.fn<(...args: unknown[]) => Promise<boolean>>(),
  startApplet: vi.fn<(...args: unknown[]) => Promise<void>>(),
  chooseStart: vi.fn(),
  forgetStart: vi.fn(),
}));

vi.mock("../theme/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../theme/store")>()),
  sheetRunsNow: () => state.sheetRuns,
}));
vi.mock("./frameSource", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./frameSource")>()),
  confirmWrite: (...args: unknown[]) => state.confirmWrite(...args),
}));
vi.mock("./homeSettings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./homeSettings")>()),
  startApplet: (...args: unknown[]) => state.startApplet(...args),
}));
vi.mock("./start", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./start")>()),
  chooseStart: (...args: unknown[]) => state.chooseStart(...args),
  forgetStart: (...args: unknown[]) => state.forgetStart(...args),
}));

import { shellDeps } from "./frameDeps";

beforeEach(() => {
  state.sheetRuns = false;
  state.confirmResult = true;
  state.confirmWrite.mockReset().mockImplementation(async () => state.confirmResult);
  state.startApplet.mockReset().mockResolvedValue(undefined);
  state.chooseStart.mockReset();
  state.forgetStart.mockReset();
});

const depsFor = (from: "built-in" | "vault") => shellDeps(() => {}, () => null, from, () => true);

describe("shellDeps home.start with asksFirst (P1-4)", () => {
  it("built-in frame without a stylesheet updates startApplet and chooseStart directly", async () => {
    state.sheetRuns = false;
    await depsFor("built-in").home.start("home", "a1");
    expect(state.confirmWrite).not.toHaveBeenCalled();
    expect(state.startApplet).toHaveBeenCalledWith("home", "a1");
    expect(state.chooseStart).toHaveBeenCalledWith("home", "a1");
  });

  it("built-in frame with a stylesheet running asks first, refuses when cancelled, and never calls chooseStart", async () => {
    state.sheetRuns = true;
    state.confirmResult = false;
    await expect(depsFor("built-in").home.start("home", "a1")).rejects.toThrow("not_allowed");
    expect(state.confirmWrite).toHaveBeenCalledTimes(1);
    expect(state.startApplet).not.toHaveBeenCalled();
    expect(state.chooseStart).not.toHaveBeenCalled();

    state.confirmResult = true;
    await depsFor("built-in").home.start("home", "a1");
    expect(state.confirmWrite).toHaveBeenCalledTimes(2);
    expect(state.startApplet).toHaveBeenCalledWith("home", "a1");
    expect(state.chooseStart).not.toHaveBeenCalled();
  });

  it("built-in frame clearing start with a stylesheet running asks first and calls forgetStart on confirm", async () => {
    state.sheetRuns = true;
    state.confirmResult = true;
    await depsFor("built-in").home.start("home", null);
    expect(state.confirmWrite).toHaveBeenCalledWith(expect.objectContaining({ title: "Clear your start applet?" }));
    expect(state.startApplet).toHaveBeenCalledWith("home", null);
    expect(state.forgetStart).toHaveBeenCalledTimes(1);
  });

  it("vault frame always asks first and never calls chooseStart", async () => {
    state.sheetRuns = false;
    state.confirmResult = false;
    await expect(depsFor("vault").home.start("home", "a1")).rejects.toThrow("not_allowed");
    expect(state.startApplet).not.toHaveBeenCalled();

    state.confirmResult = true;
    await depsFor("vault").home.start("home", "a1");
    expect(state.startApplet).toHaveBeenCalledWith("home", "a1");
    expect(state.chooseStart).not.toHaveBeenCalled();
  });
});
