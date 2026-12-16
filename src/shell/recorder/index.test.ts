// @vitest-environment node
// The app's one view of the device's recorder (index.ts): asked one at a time, so no level is counted twice and an old
// answer can't land over a newer one; a recorder that can't be asked five times running is taken as gone; and a line
// that says Recording keeps being asked (its clock) through a failed ask (REVIEW-claude-2 S4, N2, N3).
import { afterEach, describe, expect, it, vi } from "vitest";
import { liveNow, markSheet, refreshLive, setRecorderBackend, sheetControl, sheetRecording, sheetScreens, startRecording, unmarkSheet, type SheetControl } from "./index";
import type { Live, RecorderBackend } from "./types";

const going = (seq: number, levels: number[]): Live => ({ id: "r1abcdefg", subject: "a", name: "", state: "recording", held: "", seconds: seq / 10, bytes: 0, levels, seq });
function backend(status: RecorderBackend["status"], start: RecorderBackend["start"] = async () => going(0, [])): RecorderBackend {
  return { background: true, start, pause: async () => {}, resume: async () => {}, stop: async () => null, status, list: async () => [],
    part: async () => ({ bytes: new ArrayBuffer(0), type: "audio/ogg" }), whole: async () => null, rename: async () => {}, note: async () => {}, remove: async () => {} };
}
const flush = () => new Promise((r) => setTimeout(r, 0));
afterEach(() => { setRecorderBackend(null); vi.useRealTimers(); });

describe("the device's recorder, as the app reads it", () => {
  it("one ask at a time: two reads while the first is unanswered make one ask, and its levels are counted once", async () => {
    let answer: (l: Live) => void = () => {};
    const status = vi.fn(() => new Promise<Live | null>((r) => { answer = r; }));
    setRecorderBackend(backend(status));
    const a = refreshLive(), b = refreshLive();
    await flush();
    answer(going(3, [0.1, 0.2, 0.3]));
    expect(await a).toBe(await b);
    expect(status).toHaveBeenCalledTimes(1);
    expect(liveNow()!.levels).toEqual([0.1, 0.2, 0.3]);
  });

  it("a recorder that can't be asked five times running is taken as gone; fewer leave the line as it was", async () => {
    let fail = false;
    setRecorderBackend(backend(async () => { if (fail) throw new Error("no answer"); return going(1, []); }));
    await refreshLive();
    fail = true;
    for (let i = 0; i < 4; i++) await refreshLive();
    expect(liveNow()).not.toBeNull();
    await refreshLive();
    expect(liveNow()).toBeNull();
  });

  it("a first ask that fails still leaves the line's clock asking", async () => {
    vi.useFakeTimers();
    let fails = 1;
    const status = vi.fn(async () => { if (fails-- > 0) throw new Error("no answer"); return going(5, []); });
    setRecorderBackend(backend(status));
    await startRecording("a", "");
    expect(status).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(300);
    expect(status.mock.calls.length).toBeGreaterThan(1);
    expect(liveNow()!.seconds).toBe(0.5);
  });

  it("an ask never answered doesn't stop the clock: it is asked again, and the recording is not taken as gone", async () => {
    // (the quick sheet on the phone, 12-02: one answer lost as the screen went off held the sheet at 0:09 for 25 minutes,
    // and no part went to the note: evidence/quicksheet25)
    vi.useFakeTimers();
    let n = 0;
    const status = vi.fn(() => (++n === 2 ? new Promise<Live | null>(() => {}) : Promise.resolve(going(n * 10, []))));
    setRecorderBackend(backend(status));
    await startRecording("a", "");
    await vi.advanceTimersByTimeAsync(250);
    expect(status).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(status.mock.calls.length).toBeGreaterThan(3);
    expect(liveNow()!.seconds).toBeGreaterThan(2);
  });

  it("a recorder that only answers late (Android: \"The recorder didn't answer.\") is asked again, never taken as gone", async () => {
    let slow = false;
    setRecorderBackend(backend(async () => { if (slow) throw new Error("The recorder didn't answer."); return going(1, []); }));
    await refreshLive();
    slow = true;
    for (let i = 0; i < 10; i++) await refreshLive();
    expect(liveNow()).not.toBeNull();
  });

  it("an ask sent before a start and answered after it doesn't hide the recording", async () => {
    let answer: (l: Live | null) => void = () => {};
    let first = true;
    const status = vi.fn(() => (first ? (first = false, new Promise<Live | null>((r) => { answer = r; })) : Promise.resolve(going(2, []))));
    setRecorderBackend(backend(status));
    const before = refreshLive();
    await flush();
    const started = startRecording("a", "");
    await flush();
    // the ask from before the start says nothing is going, and lands after the start's answer
    answer(null);
    await before;
    await started;
    expect(liveNow()).not.toBeNull();
    setRecorderBackend(null);
  });
});

// T-804: a sheet that stopped and waits for Send (on the shell's line, its screen kept) isn't lost when another opens
describe("the quick sheets open", () => {
  const sheet = (subject: string, stopped: boolean): SheetControl => ({ subject, name: subject, href: `/v/k/a/${subject}`, shown: false, armed: true, sending: false, stopped, failed: false, send: () => {} });
  it("a second sheet takes the line while it records; when it goes, the first, kept, is there again", () => {
    const a = markSheet(sheet("a", true));
    const b = markSheet(sheet("b", false));
    expect(sheetControl()?.subject).toBe("b");
    expect(sheetRecording()).toBe("b");
    expect(sheetScreens()).toEqual(["/v/k/a/a", "/v/k/a/b"]);
    unmarkSheet(b);
    expect(sheetControl()?.subject).toBe("a");
    expect(sheetRecording()).toBeNull();
    unmarkSheet(a);
    expect(sheetControl()).toBeNull();
  });
});
