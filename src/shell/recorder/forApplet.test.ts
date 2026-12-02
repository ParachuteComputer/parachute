// An applet's own view of the device's recorder (forApplet.ts): only its recording, told as it goes.
import { afterEach, describe, expect, it } from "vitest";
import { tellLive, longDepsFor, toKept } from "./forApplet";
import { nativeRecorder } from "./native";
import { refreshLive, setRecorderBackend } from "./index";
import type { Live, RecorderBackend } from "./types";

const NUL = "\u0000";
const asked: string[] = [];
function backend(live: () => Live | null): RecorderBackend {
  return { background: true, start: async () => live()!, pause: async (s) => { asked.push(`pause ${s}`); }, resume: async (s) => { asked.push(`resume ${s}`); },
    stop: async (s) => { asked.push(`stop ${s}`); return { id: "r1abcdefg", name: "", started: 1, seconds: 3, parts: 1, bytes: 9, type: "audio/ogg", state: "done" }; }, status: async () => live(), list: async () => [],
    part: async () => ({ bytes: new ArrayBuffer(0), type: "audio/ogg" }), whole: async () => null, rename: async () => {}, note: async () => {}, remove: async () => {} };
}
const going = (subject: string, seq: number, levels: number[]): Live => ({ id: "r1abcdefg", subject, name: "", state: "recording", held: "", seconds: seq / 10, bytes: 0, levels, seq });
afterEach(() => { setRecorderBackend(null); asked.length = 0; });

describe("an applet's own recording", () => {
  it("is told as it goes, with only the new levels each time, and once when it ends", async () => {
    let now: Live | null = going(`home${NUL}n1`, 2, [0.1, 0.2]);
    setRecorderBackend(backend(() => now));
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
    setRecorderBackend(backend(() => now));
    const mine: unknown[] = [], theirs: unknown[] = [];
    const a = tellLive(`home${NUL}n1`, (g) => mine.push(g)), b = tellLive(`home${NUL}n2`, (g) => theirs.push(g));
    await refreshLive();
    a(); b();
    expect(mine).toHaveLength(1);
    expect(theirs).toEqual([]);
    expect(await longDepsFor(`home${NUL}n1`, () => true, () => new Error("no tap")).now()).toMatchObject({ id: "r1abcdefg", background: true });
    expect(await longDepsFor(`home${NUL}n2`, () => true, () => new Error("no tap")).now()).toBeNull();
    // another applet can't stop, pause or resume what isn't its own: the device's recorder isn't even asked
    const other = longDepsFor(`home${NUL}n2`, () => true, () => new Error("no tap"));
    asked.length = 0;
    expect(await other.stop()).toBeNull();
    expect(await other.pause()).toBeNull();
    expect(await other.resume()).toBeNull();
    expect(asked).toEqual([]);
    // its own applet can, each of them
    const own = longDepsFor(`home${NUL}n1`, () => true, () => new Error("no tap"));
    await own.pause(); await own.resume();
    expect(await own.stop()).toMatchObject({ id: "r1abcdefg", seconds: 3 });
    // and each is said to the recorder as its own (the recorder checks it again: none said would be the shell's)
    expect(asked).toEqual([`pause home${NUL}n1`, `resume home${NUL}n1`, `stop home${NUL}n1`]);
  });

  it("starts only on the person's tap", async () => {
    setRecorderBackend(backend(() => going(`home${NUL}n1`, 0, [])));
    await expect(longDepsFor(`home${NUL}n1`, () => false, () => new Error("not_tapped")).start("x")).rejects.toThrow("not_tapped");
    expect((await longDepsFor(`home${NUL}n1`, () => true, () => new Error("not_tapped")).start("x")).id).toBe("r1abcdefg");
  });
});

describe("what an applet is told of a kept recording", () => {
  const rec = { id: "r1abcdefg", name: "", started: 1, seconds: 1500, parts: 3, bytes: 9, type: "audio/webm", state: "done" as const };
  it("is sent only when every part it has now is there (a recovery read late may find more parts than were sent)", () => {
    const sent = { vault: "v", note: "n1", parts: ["a 01.webm"], transcribe: true, done: true };
    expect(toKept({ ...rec, sent }).sent).toEqual({ note: "n1", parts: 1, done: false, transcribe: true });
    expect(toKept({ ...rec, parts: 1, sent }).sent).toMatchObject({ done: true });
    // never where it was sent in the vault's storage, nor which vault
    expect(JSON.stringify(toKept({ ...rec, sent }))).not.toContain("a 01.webm");
  });
});

describe("the native recorder's calls", () => {
  it("say the applet in plain text, and the shell's own line as null", async () => {
    const calls: [string, unknown][] = [];
    const r = nativeRecorder(async <T,>(cmd: string, args?: Record<string, unknown>) => { calls.push([cmd, args]); return null as T; });
    await r.pause(`home${NUL}n1`); await r.resume(null); await r.stop(null); await r.stop(`home${NUL}n1`);
    expect(calls).toEqual([["rec_pause", { subject: "home | n1" }], ["rec_resume", { subject: null }], ["rec_stop", { subject: null }], ["rec_stop", { subject: "home | n1" }]]);
  });
});
