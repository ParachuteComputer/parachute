// home.start from a frame (T-1256 P1-4): where the frame is the person's own, or a stylesheet dresses the built-in one,
// changing what opens at start is asked about on the shell's own sheet, and it is never chosen as this device's start
// by itself. Here the real theme store (a kept sheet that runs), the real ask (answered as the person would) and the real
// start choice on the device; only the write into the vault's settings note is faked.
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const writes = vi.hoisted(() => ({ startApplet: vi.fn<(vault: string, noteId: string | null) => Promise<void>>() }));
vi.mock("./homeSettings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./homeSettings")>()),
  startApplet: (vault: string, noteId: string | null) => writes.startApplet(vault, noteId),
}));

import { shellDeps } from "./frameDeps";
import { answerLinkOut, LINK_OUT_REST_MS, useFrameSource } from "./frameSource";
import { START_KEY } from "./start";
import { checkSheet } from "../theme/sheet";
import { SHEET_KEY, _resetThemeStoreForTest, _takeThemeRowsForTest, sheetRunsNow } from "../theme/store";
import { canWriteVault } from "../frame/vaultAccess";
import { saveVault } from "../vault/store";
import { frameVault } from "./frameBridge";

const CSS = ".pa-card { border-radius: 4px; }";
let now = 1_000_000;
beforeEach(() => {
  localStorage.clear(); _resetThemeStoreForTest();
  saveVault({ issuer: "https://hub.example", vault: "home", tokenEndpoint: "https://hub.example/oauth/token", clientId: "c", accessToken: "tok", scope: "vault:home:read vault:home:write", addedAt: "2026-12-01T00:00:00Z" });
  writes.startApplet.mockReset().mockResolvedValue(undefined);
  // each answer rests the next ask (LINK_OUT_REST_MS): every test starts past the last one's rest
  now += 10 * LINK_OUT_REST_MS;
  vi.spyOn(Date, "now").mockImplementation(() => now);
});
afterEach(() => { vi.restoreAllMocks(); });

/** A stylesheet kept on this device, and the theme note that holds it: it runs in every frame here. */
function keepSheet() {
  const checked = checkSheet(CSS);
  if (!checked.ok) throw new Error("the sheet should check");
  localStorage.setItem(SHEET_KEY, JSON.stringify({ kept: { vault: "home", hash: checked.hash, raw: { look: "paper" }, source: CSS } }));
  _takeThemeRowsForTest("home", [{ id: "t1", path: "Parachute/Theme", tags: ["parachute-theme"], metadata: { theme: { look: "paper" } }, content: "```css\n" + CSS + "\n```\n", createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-19T00:00:00Z" } as never]);
  expect(sheetRunsNow()).toBe(true);
}
const depsFor = (from: "built-in" | "vault") => shellDeps(() => {}, () => null, from, () => true);
const chosenStart = () => JSON.parse(localStorage.getItem(START_KEY) ?? "null");

/** Start the call, see the shell's sheet ask (its title), and answer it. */
async function asked(call: () => Promise<void>, yes: boolean): Promise<{ title: string | undefined; result: Promise<void> }> {
  const source = renderHook(() => useFrameSource());
  const result = call();
  result.catch(() => {});
  await act(async () => { await Promise.resolve(); });
  const title = source.result.current.writeAsk?.title;
  act(() => answerLinkOut(yes));
  source.unmount();
  return { title, result };
}

describe("home.start from a frame (P1-4)", () => {
  it("the built-in frame with no stylesheet: set at once, and chosen as this device's start", async () => {
    expect(sheetRunsNow()).toBe(false);
    const source = renderHook(() => useFrameSource());
    await depsFor("built-in").home.start("home", "a1");
    expect(source.result.current.writeAsk).toBeNull();
    expect(writes.startApplet).toHaveBeenCalledWith("home", "a1");
    expect(chosenStart()).toEqual({ vault: "home", noteId: "a1" });
  });

  it("the built-in frame dressed by a stylesheet: asked first; No changes nothing, Change sets it but chooses nothing here", async () => {
    keepSheet();
    const no = await asked(() => depsFor("built-in").home.start("home", "a1"), false);
    expect(no.title).toBe("Change your start applet?");
    await expect(no.result).rejects.toThrow("not_allowed");
    expect(writes.startApplet).not.toHaveBeenCalled();

    now += 10 * LINK_OUT_REST_MS;
    const yes = await asked(() => depsFor("built-in").home.start("home", "a1"), true);
    await yes.result;
    expect(writes.startApplet).toHaveBeenCalledWith("home", "a1");
    expect(chosenStart()).toBeNull();
  });

  it("clearing the start under a stylesheet is asked too, and forgets this device's start on yes", async () => {
    localStorage.setItem(START_KEY, JSON.stringify({ vault: "home", noteId: "a1" }));
    keepSheet();
    const yes = await asked(() => depsFor("built-in").home.start("home", null), true);
    expect(yes.title).toBe("Clear your start applet?");
    await yes.result;
    expect(writes.startApplet).toHaveBeenCalledWith("home", null);
    expect(chosenStart()).toBeNull();
  });

  it("a frame from the vault is always asked, and never chooses this device's start", async () => {
    const no = await asked(() => depsFor("vault").home.start("home", "a1"), false);
    expect(no.title).toBe("Change your start applet?");
    await expect(no.result).rejects.toThrow("not_allowed");
    expect(writes.startApplet).not.toHaveBeenCalled();

    now += 10 * LINK_OUT_REST_MS;
    const yes = await asked(() => depsFor("vault").home.start("home", "a1"), true);
    await yes.result;
    expect(writes.startApplet).toHaveBeenCalledWith("home", "a1");
    expect(chosenStart()).toBeNull();
  });
});

describe("what a frame hears of someone else's vault", () => {
  it("one on a personal door, held for reading, isn't offered as one to change (T-1137), as on Cloud; a box's says nothing", () => {
    const deps = depsFor("built-in");
    const said = (door?: "cloud" | "personal") => {
      const r = saveVault({ issuer: `https://${door ?? "box"}.example`, vault: "recipes", tokenEndpoint: "https://x.example/t", clientId: "c", accessToken: "tok", scope: "vault:recipes:read", addedAt: "2026-12-01T00:00:00Z", ...(door ? { door } : {}) });
      return canWriteVault(frameVault(r, "theirs", false, "read", deps.may?.(r), deps.cloud?.(r)));
    };
    expect([said("personal"), said("cloud"), said()]).toEqual([false, false, true]);
  });
});
