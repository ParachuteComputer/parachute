// An applet's own view of the device's recorder (forApplet.ts): only its recording, told as it goes.
import { afterEach, describe, expect, it } from "vitest";
import { CAPTURE_RECORDINGS, tellLive, longDepsFor, longSubjects, onSheetSendFailed, recordingSource, toKept } from "./forApplet";
import { nativeRecorder } from "./native";
import { refreshLive, setRecorderBackend, sheetOf } from "./index";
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
    // sent as one stitched file (a long_audio hub): done when that file held every part it has now
    const stitched = { vault: "v", note: "n1", parts: ["whole.webm"], single: true, of: 3, transcribe: true, done: true };
    expect(toKept({ ...rec, sent: stitched }).sent).toEqual({ note: "n1", parts: 1, done: true, transcribe: true });
    expect(toKept({ ...rec, parts: 4, sent: stitched }).sent).toMatchObject({ done: false });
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

describe("Capture's long recordings (T-582: Recorder folded into Capture)", () => {
  const rec = (id: string) => ({ id, name: id, started: 1, seconds: 3, parts: 1, bytes: 9, type: "audio/ogg", state: "done" as const });
  /** A device holding recordings by subject; removes and renames say which subject they were asked of. */
  function device(held: Record<string, ReturnType<typeof rec>[]>): RecorderBackend {
    return { ...backend(() => null), list: async (s) => held[s] ?? [],
      rename: async (s, id) => { asked.push(`rename ${s} ${id}`); }, remove: async (s, id) => { asked.push(`remove ${s} ${id}`); } };
  }
  it("are kept under one subject of Capture's own, whichever vault it works in or is home, and list what Recorder kept under any vault held here", () => {
    const fromLetters = longSubjects("letters", "parachute:capture", ["kitchen", "letters"], true);
    expect(fromLetters).toEqual({ subject: CAPTURE_RECORDINGS, inherits: [`kitchen${NUL}parachute:recorder`, `letters${NUL}parachute:recorder`] });
    expect(longSubjects("kitchen", "parachute:capture", ["letters", "kitchen"], true).subject).toBe(CAPTURE_RECORDINGS);
    // any other applet: its own subject, in the vault it runs in
    expect(longSubjects("letters", "01APPLET", ["kitchen", "letters"], false)).toEqual({ subject: `letters${NUL}01APPLET`, inherits: [] });
  });
  it("list what Recorder kept on the device with Capture's own, and name or remove each where it is kept", async () => {
    const { subject, inherits } = longSubjects("kitchen", "parachute:capture", ["kitchen"], true);
    setRecorderBackend(device({ [subject]: [rec("r1capture")], [inherits[0]]: [rec("r2recorder")] }));
    const deps = longDepsFor(subject, () => true, () => new Error("no tap"), inherits);
    expect((await deps.recordings()).map((r) => r.id)).toEqual(["r1capture", "r2recorder"]);
    await deps.rename("r2recorder", "Bee course");
    await deps.remove("r1capture");
    expect(asked).toEqual([`rename ${inherits[0]} r2recorder`, `remove ${subject} r1capture`]);
  });
  it("send one Recorder kept as a recording of its own: kept on the device once sent, never let go as a quick sheet's is", async () => {
    const { subject, inherits } = longSubjects("kitchen", "parachute:capture", ["kitchen"], true);
    setRecorderBackend(device({ [inherits[0]]: [rec("r2recorder")] }));
    const src = await recordingSource(subject, "r2recorder", "kitchen", inherits);
    expect(src).not.toBeNull();
    expect(src!.failed).toBeUndefined();
    await src!.keep({ note: "n1", vault: "kitchen", parts: [], done: true, transcribe: true } as never);
    expect(asked.filter((a) => a.startsWith("remove"))).toEqual([]);
  });
  it("give back a quick note's recording its send failed, from the sheet of the vault it was said in", async () => {
    const { subject, inherits } = longSubjects("letters", "parachute:capture", ["kitchen", "letters"], true);
    const sheet = sheetOf(`letters${NUL}parachute:capture`);
    setRecorderBackend(device({ [sheet]: [rec("r3sheet")] }));
    const told: string[] = [];
    const off = onSheetSendFailed((of, id) => told.push(`${of === sheet ? "sheet" : of} ${id}`));
    try {
      await longDepsFor(subject, () => true, () => new Error("no tap"), inherits, `letters${NUL}parachute:capture`).unsent!("r3sheet");
      expect(told).toEqual(["sheet r3sheet"]);
    } finally { off(); }
  });
  it("say a recording was sent to another vault than the one it runs in, never which", () => {
    const r = { ...rec("r4"), sent: { vault: "letters", note: "n1", parts: ["p0"], transcribe: true, done: true } };
    expect(toKept(r as never, "letters").sent).toEqual({ note: "n1", parts: 1, done: true, transcribe: true });
    expect(toKept(r as never, "kitchen").sent).toEqual({ note: "n1", parts: 1, done: true, transcribe: true, elsewhere: true });
  });
});
