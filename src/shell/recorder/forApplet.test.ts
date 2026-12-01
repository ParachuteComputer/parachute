// An applet's own view of the device's recorder (forApplet.ts): only its recording, told as it goes.
import { afterEach, describe, expect, it } from "vitest";
import { tellLive, longDepsFor } from "./forApplet";
import { refreshLive, useRecorderBackend } from "./index";
import type { Live, RecorderBackend } from "./types";

const NUL = "\u0000";
function backend(live: () => Live | null): RecorderBackend {
  return { background: true, start: async () => live()!, pause: async () => {}, resume: async () => {}, stop: async () => null, status: async () => live(), list: async () => [],
    part: async () => ({ bytes: new ArrayBuffer(0), type: "audio/ogg" }), rename: async () => {}, note: async () => {}, remove: async () => {} };
}
const going = (subject: string, seq: number, levels: number[]): Live => ({ id: "r1abcdefg", subject, name: "", state: "recording", held: "", seconds: seq / 10, bytes: 0, levels, seq });
afterEach(() => useRecorderBackend(null));

describe("an applet's own recording", () => {
  it("is told as it goes, with only the new levels each time, and once when it ends", async () => {
    let now: Live | null = going(`home${NUL}n1`, 2, [0.1, 0.2]);
    useRecorderBackend(backend(() => now));
    const told: (number[] | null)[] = [];
    const stop = tellLive(`home${NUL}n1`, (g) => told.push(g ? g.levels : null));
    await refreshLive();
    now = going(`home${NUL}n1`, 3, [0.3]);
    await refreshLive();
    now = null;
    await refreshLive();
    stop();
    expect(told).toEqual([[0.1, 0.2], [0.3], null]);
  });

  it("is its own also when the native recorder names the applet in plain text; another applet's is none of its", async () => {
    // Android's service says the subject as it was given it: the NUL between vault and note written " | "
    const now: Live | null = going("home | n1", 5, [0.5]);
    useRecorderBackend(backend(() => now));
    const mine: unknown[] = [], theirs: unknown[] = [];
    const a = tellLive(`home${NUL}n1`, (g) => mine.push(g)), b = tellLive(`home${NUL}n2`, (g) => theirs.push(g));
    await refreshLive();
    a(); b();
    expect(mine).toHaveLength(1);
    expect(theirs).toEqual([]);
    expect(await longDepsFor(`home${NUL}n1`, () => true, () => new Error("no tap")).now()).toMatchObject({ id: "r1abcdefg", background: true });
    expect(await longDepsFor(`home${NUL}n2`, () => true, () => new Error("no tap")).now()).toBeNull();
    // and it can't stop or pause what isn't its own
    expect(await longDepsFor(`home${NUL}n2`, () => true, () => new Error("no tap")).stop()).toBeNull();
  });

  it("starts only on the person's tap", async () => {
    useRecorderBackend(backend(() => going(`home${NUL}n1`, 0, [])));
    await expect(longDepsFor(`home${NUL}n1`, () => false, () => new Error("not_tapped")).start("x")).rejects.toThrow("not_tapped");
    expect((await longDepsFor(`home${NUL}n1`, () => true, () => new Error("not_tapped")).start("x")).id).toBe("r1abcdefg");
  });
});
