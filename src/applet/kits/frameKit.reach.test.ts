// The frame hears whether the shell can reach its vaults, and how old the copies it was answered from are (T-679 0.4):
// `uni.reach()`, `uni.onReach(cb)`, from the shell's `vault.reach` event (and `reach` in ready). The kit's Page draws
// its line from it (kit/reach.test.tsx). The frame kit runs as the frame runs it: its script, in this page.
// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { FRAME_KIT } from "./frameKit";

type Reach = { offline: boolean; at: number | null };
const g = globalThis as unknown as { uni?: unknown };
type Uni = { reach(): Reach; onReach(cb: (r: Reach) => void): () => void };
/** The shell's message to the frame, as it posts it. */
const fromShell = (event: string, data: unknown) => { window.dispatchEvent(new MessageEvent("message", { data: { uni: 1, event, data }, source: window })); };

describe("the frame hears its vaults' reach (frameKit)", () => {
  it("online at first; told offline with the copies' age, once per change; told back", () => {
    new Function(FRAME_KIT)();
    const uni = g.uni as Uni;
    expect(uni.reach()).toEqual({ offline: false, at: null });
    const heard: Reach[] = [];
    const off = uni.onReach((r) => heard.push(r));
    fromShell("vault.reach", { offline: true, at: 1_700_000_000_000 });
    fromShell("vault.reach", { offline: true, at: 1_700_000_000_000 });
    expect(heard).toEqual([{ offline: true, at: 1_700_000_000_000 }]);
    expect(uni.reach()).toEqual({ offline: true, at: 1_700_000_000_000 });
    // anything odd in what is said reads as no age
    fromShell("vault.reach", { offline: true, at: "soon" });
    expect(uni.reach()).toEqual({ offline: true, at: null });
    fromShell("vault.reach", { offline: false, at: null });
    expect(heard.at(-1)).toEqual({ offline: false, at: null });
    off();
  });
});

