// @vitest-environment node
// The page's long recorder (web.ts): what it promises is that sound is on the device as soon as it is heard, so the
// tests kill it mid-recording and look at what a new one finds. The microphone and MediaRecorder are stood in for
// (they are the browser's); the recorder, its spool's use and its counting are the real ones. The real browser pieces
// (getUserMedia, MediaRecorder, IndexedDB) run in e2e/recorder.spec.ts.
import { describe, expect, it, vi } from "vitest";
import { memorySpool, webRecorder, type Media } from "./web";
import { PART_S, QUIET_S } from "./types";

type Fake = { state: "inactive" | "recording" | "paused"; give(bytes?: number): void; stops: number; fail(): void; pauseExternal(): void; muted: boolean };
/** A MediaRecorder the test hands pieces through. */
function media(loud?: () => number) {
  // the parts' recorders; and the whole file's, the first one each start makes (web.ts recordWhole)
  const made: Fake[] = [], wholes: Fake[] = [];
  let whole = false;
  let now = 0, tracks = 0, opened = 0, ended: (() => void) | null = null;
  // the microphone's track: what it is told when it ends, is muted, and comes back
  const on = new Map<string, () => void>();
  const held = new Set<string>(), elsewhere = new Set<string>();
  const m: Media = {
    can: () => true,
    open: async () => (opened++, whole = true, { getTracks: () => [{ stop: () => { tracks++; } }], getAudioTracks: () => [{ addEventListener: (e: string, f: () => void) => { if (e === "ended") ended = f; else on.set(e, f); } }] }) as unknown as MediaStream,
    recorder: () => {
      const listeners: (() => void)[] = [];
      const r = {
        state: "inactive" as Fake["state"], mimeType: "audio/webm", ondataavailable: null as ((e: { data: Blob }) => void) | null, onerror: null, onpause: null as (() => void) | null,
        start() { r.state = "recording"; }, pause() { r.state = "paused"; }, resume() { r.state = "recording"; },
        // its last piece, then `stop`
        stop() { if (r.state === "inactive") return; r.state = "inactive"; fake.stops++; r.ondataavailable?.({ data: new Blob([new Uint8Array(40)]) }); listeners.splice(0).forEach((f) => f()); },
        addEventListener(_: string, f: () => void) { listeners.push(f); },
      };
      const fake: Fake = { get state() { return r.state; }, give: (bytes = 100) => r.ondataavailable?.({ data: new Blob([new Uint8Array(bytes)]) }), stops: 0,
        fail: () => (r.onerror as unknown as (() => void) | null)?.(), pauseExternal: () => { r.state = "paused"; r.onpause?.(); }, muted: false };
      if (whole) { whole = false; wholes.push(fake); } else made.push(fake);
      return r as unknown as MediaRecorder;
    },
    mime: () => "audio/webm;codecs=opus",
    meter: () => (loud ? { level: loud, close: () => {} } : null),
    hold: (id) => { held.add(id); return () => { held.delete(id); }; },
    elsewhere: async (id) => elsewhere.has(id),
    awake: async () => () => {},
    now: () => now,
  };
  /** A second passes and the recorder hands over a piece. */
  const second = (n = 1) => { for (let i = 0; i < n; i++) { now += 1000; const w = wholes[wholes.length - 1]; if (w?.state === "recording" && !w.muted) w.give(); made[made.length - 1].give(); } };
  return { m, made, wholes, second, pass: (ms: number) => { now += ms; }, tracks: () => tracks, opened: () => opened, held, elsewhere, unplug: () => ended?.(), mute: () => on.get("mute")?.(), unmute: () => on.get("unmute")?.() };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("the page's long recorder", () => {
  it("keeps each second on the device as it is heard: killed mid-recording, a new one finds it and calls it recovered", async () => {
    const spool = memorySpool(), a = media();
    const first = webRecorder(spool, a.m);
    const live = await first.start("applet-a", "Bee course");
    a.second(3);
    await settle();
    // no stop: the page is gone. Only what is in the spool is left
    // three seconds, in the part and in the whole file beside it
    expect(spool.pieces.size).toBe(6);
    const again = webRecorder(spool, media().m);
    const found = await again.list("applet-a");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ id: live.id, name: "Bee course", state: "done", stopped: "recovered", parts: 1, bytes: 300 });
    expect(found[0].seconds).toBeCloseTo(3, 1);
    expect((await again.part("applet-a", live.id, 0)).bytes.byteLength).toBe(300);
  });

  it("keeps the whole recording as one file beside its parts, from a recorder of its own; killed, the file is kept too", async () => {
    const spool = memorySpool(), a = media();
    const r = webRecorder(spool, a.m);
    const live = await r.start("applet-a", "");
    a.second(PART_S + 3);
    const rec = await r.stop(null);
    expect(rec!.parts).toBe(2);
    expect(a.wholes).toHaveLength(1);
    // all the whole recorder handed over, in order: its pieces and its last
    expect((await r.whole("applet-a", live.id))!.bytes.byteLength).toBe((PART_S + 3) * 100 + 40);
    await expect(r.whole("applet-b", live.id)).rejects.toThrow("no such recording");
    // cut off: what the whole recorder had written is the file
    const b = media();
    const again = webRecorder(spool, b.m);
    const cut = await again.start("applet-a", "");
    b.second(4);
    await settle();
    const found = (await webRecorder(spool, media().m).list("applet-a")).find((x) => x.id === cut.id)!;
    expect(found).toMatchObject({ stopped: "recovered", parts: 1, bytes: 400 });
    expect((await webRecorder(spool, media().m).whole("applet-a", cut.id))!.bytes.byteLength).toBe(400);
  });

  it("a whole file that failed, or holds less than the parts (its recorder went quiet, then the page died), isn't given as the recording", async () => {
    const spool = memorySpool(), a = media();
    const r = webRecorder(spool, a.m);
    const failed = await r.start("applet-a", "");
    a.second(100);
    a.wholes[0].fail();
    a.second(PART_S);
    await r.stop(null);
    expect(await r.whole("applet-a", failed.id)).toBeNull();
    // the parts are all there
    expect((await r.part("applet-a", failed.id, 1)).bytes.byteLength).toBeGreaterThan(0);
    const b = media();
    const cut = await webRecorder(spool, b.m).start("applet-a", "");
    b.second(20);
    b.wholes[0].muted = true;
    b.second(20);
    await settle();
    const again = webRecorder(spool, media().m);
    await again.list("applet-a");
    // one part: that part is the whole of it, all forty seconds (the short file isn't)
    expect((await again.whole("applet-a", cut.id))!.bytes.byteLength).toBe(4000);
    // and no part past the last, nor the whole file's own place, is a part
    await expect(again.part("applet-a", cut.id, 1)).rejects.toThrow("no such part");
    await expect(again.part("applet-a", cut.id, 999)).rejects.toThrow("no such part");
  });

  it("where it was sent, noted while it records, stays beside it through Stop and Pause, and never undoes the Stop", async () => {
    const spool = memorySpool(), a = media();
    const r = webRecorder(spool, a.m);
    const live = await r.start("applet-a", "");
    a.second(3);
    const sent = { vault: "v", note: "n1", parts: ["p1"], transcribe: true, done: false };
    // noted, and the row written again by a pause, a rename, a resume
    await r.note("applet-a", live.id, sent);
    await r.pause(null); await r.rename("applet-a", live.id, "Bee"); await r.resume(null);
    a.second(2);
    // and noted again while Stop is under way
    const stopping = r.stop(null);
    await r.note("applet-a", live.id, { ...sent, parts: ["p1", "p2"] });
    const rec = await stopping;
    await settle();
    expect(rec).toMatchObject({ state: "done", sent: { note: "n1" } });
    expect(spool.rows.get(live.id)).toMatchObject({ state: "done", sent: { note: "n1", parts: ["p1", "p2"] }, name: "Bee" });
  });

  it("stops into a recording with its time and size, and lets the microphone go", async () => {
    const spool = memorySpool(), a = media();
    const r = webRecorder(spool, a.m);
    const live = await r.start("applet-a", "");
    // the recording is held as this tab's for as long as it goes (another tab must not take it as cut off)
    expect([...a.held]).toEqual([live.id]);
    a.second(5);
    a.pass(400);
    const rec = await r.stop(null);
    expect(a.held.size).toBe(0);
    expect(rec).toMatchObject({ state: "done", parts: 1, bytes: 540, type: "audio/webm" });
    expect(rec!.seconds).toBeCloseTo(5.4, 1);
    expect(rec!.stopped).toBeUndefined();
    expect(a.tracks()).toBe(1);
    expect(await r.status(0)).toBeNull();
  });

  it("starts a new part every ten minutes, each from a recorder of its own", async () => {
    const spool = memorySpool(), a = media();
    const r = webRecorder(spool, a.m);
    const live = await r.start("applet-a", "");
    a.second(PART_S);
    expect(a.made).toHaveLength(2);
    expect(a.made[0].stops).toBe(1);
    a.second(3);
    const rec = await r.stop(null);
    expect(rec!.parts).toBe(2);
    // the first part: its 600 pieces and its last, short one; the second: 3 and its last
    expect((await r.part("applet-a", live.id, 0)).bytes.byteLength).toBe(PART_S * 100 + 40);
    expect((await r.part("applet-a", live.id, 1)).bytes.byteLength).toBe(340);
    expect(rec!.seconds).toBeCloseTo(PART_S + 3, 0);
  });

  it("ends a part at a pause in its last half minute, never mid-word, and says when that part is whole", async () => {
    vi.useFakeTimers();
    try {
      let level = 0.5;
      const spool = memorySpool(), a = media(() => level);
      const r = webRecorder(spool, a.m);
      const live = await r.start("applet-a", "");
      const speak = (n: number) => { for (let i = 0; i < n; i++) { vi.advanceTimersByTime(1000); a.second(); } };
      // a pause before the last half minute doesn't end it
      level = 0.01; speak(PART_S - QUIET_S - 2);
      level = 0.5; speak(10);
      expect(a.made).toHaveLength(1);
      // a pause in the last half minute does, at once
      level = 0.01; speak(1);
      expect(a.made).toHaveLength(2);
      await vi.runOnlyPendingTimersAsync();
      expect((await r.list("applet-a"))[0]).toMatchObject({ id: live.id, state: "recording", parts: 2, sealed: 1 });
      expect((await r.part("applet-a", live.id, 0)).bytes.byteLength).toBe((PART_S - QUIET_S + 9) * 100 + 40);
      // talking without a pause, a part still ends at its most
      level = 0.5; speak(PART_S);
      expect(a.made).toHaveLength(3);
      await vi.runOnlyPendingTimersAsync();
      expect((await r.list("applet-a"))[0].sealed).toBe(2);
      await r.stop(null);
    } finally { vi.useRealTimers(); }
  });

  it("counts no time while paused, or while the browser had the page frozen", async () => {
    const a = media();
    const r = webRecorder(memorySpool(), a.m);
    await r.start("applet-a", "");
    a.second(2);
    await r.pause(null);
    a.pass(60_000);
    expect((await r.status(0))!.seconds).toBeCloseTo(2, 1);
    await r.resume(null);
    a.second(1);
    // an hour with no piece handed over (the tab frozen in the background), then one
    a.pass(3_600_000);
    a.second(1);
    expect((await r.status(0))!.seconds).toBeLessThan(6);
    expect((await r.stop(null))!.seconds).toBeLessThan(6);
  });

  it("an applet sees, reads, renames and removes only its own", async () => {
    const a = media();
    const r = webRecorder(memorySpool(), a.m);
    const live = await r.start("applet-a", "mine");
    a.second(2);
    await r.stop(null);
    expect(await r.list("applet-b")).toEqual([]);
    await expect(r.part("applet-b", live.id, 0)).rejects.toThrow("no such recording");
    await expect(r.rename("applet-b", live.id, "theirs")).rejects.toThrow("no such recording");
    await r.remove("applet-b", live.id);
    expect((await r.list("applet-a"))[0].name).toBe("mine");
    await r.remove("applet-a", live.id);
    expect(await r.list("applet-a")).toEqual([]);
  });

  it("one recording at a time; nothing heard keeps nothing", async () => {
    const spool = memorySpool(), a = media();
    const r = webRecorder(spool, a.m);
    await r.start("applet-a", "");
    await expect(r.start("applet-b", "")).rejects.toThrow("A recording is going already.");
    // stopped before anything was heard: this recorder hands over no last piece
    const silent: Media = { ...a.m, recorder: (...args) => { const x = a.m.recorder(...args); const stop = x.stop.bind(x); x.stop = () => { x.ondataavailable = null; stop(); }; return x; } };
    const r2 = webRecorder(memorySpool(), silent);
    await r2.start("applet-a", "");
    expect(a.held.size).toBe(2);
    expect(await r2.stop(null)).toBeNull();
    // the nothing-heard stop lets its hold go too (the first is still recording)
    expect(a.held.size).toBe(1);
    expect(await r2.list("applet-a")).toEqual([]);
  });

  it("the storage refusing a piece ends it and keeps what was written; the microphone going does too", async () => {
    const spool = memorySpool(), a = media();
    let full = false;
    const add = spool.add;
    spool.add = async (...args) => { if (full) throw new DOMException("full", "QuotaExceededError"); return add(...args); };
    const r = webRecorder(spool, a.m);
    await r.start("applet-a", "");
    a.second(2);
    await settle();
    full = true;
    a.second(1);
    await settle(); await settle();
    const [rec] = await r.list("applet-a");
    expect(rec).toMatchObject({ state: "done", stopped: "storage", bytes: 200 });
    expect(await r.status(0)).toBeNull();

    const b = media();
    const r2 = webRecorder(memorySpool(), b.m);
    await r2.start("applet-a", "");
    b.second(2);
    b.unplug();
    await settle(); await settle();
    expect((await r2.list("applet-a"))[0]).toMatchObject({ state: "done", stopped: "mic" });
  });

  it("two starts in the same tap: one recording, one microphone, and Stop ends all there is", async () => {
    const spool = memorySpool(), a = media();
    const r = webRecorder(spool, a.m);
    const both = await Promise.allSettled([r.start("applet-a", "one"), r.start("applet-a", "two")]);
    expect(both.map((x) => x.status)).toEqual(["fulfilled", "rejected"]);
    expect(a.opened()).toBe(1);
    expect(a.made).toHaveLength(1);
    a.second(2);
    await r.stop(null);
    // nothing is still listening, and nothing more is written after Stop
    expect(a.tracks()).toBe(1);
    const size = spool.pieces.size;
    a.made[0].give();
    await settle();
    expect(spool.pieces.size).toBe(size);
    expect(await r.list("applet-a")).toHaveLength(1);
  });

  it("stopped right at a ten-minute edge, before the new part holds any sound: that part isn't counted", async () => {
    const spool = memorySpool(), a = media();
    // this recorder hands over nothing when stopped (no last piece): the part begun at the edge stays empty
    let quiet = false;
    const m: Media = { ...a.m, recorder: (...args) => { const x = a.m.recorder(...args); if (quiet) { const stop = x.stop.bind(x); x.stop = () => { x.ondataavailable = null; stop(); }; } return x; } };
    const r = webRecorder(spool, m);
    const live = await r.start("applet-a", "");
    for (let i = 0; i < PART_S - 1; i++) a.second(1);
    quiet = true;
    a.second(1); // the edge: the second recorder is made here
    expect(a.made).toHaveLength(2);
    const rec = await r.stop(null);
    expect(rec!.parts).toBe(1);
    await expect(r.part("applet-a", live.id, 0)).resolves.toBeTruthy();
  });

  it("a recording being made in another tab is left alone; once that tab is gone it is recovered", async () => {
    const spool = memorySpool(), a = media();
    const first = webRecorder(spool, a.m);
    const live = await first.start("applet-a", "");
    a.second(3);
    await settle();
    // another tab of the same browser: the same spool, and the first tab still says the recording is its own
    const b = media();
    b.elsewhere.add(live.id);
    const second = webRecorder(spool, b.m);
    expect((await second.list("applet-a"))[0]).toMatchObject({ id: live.id, state: "recording" });
    expect((await spool.get(live.id))!.state).toBe("recording");
    // nor can the other tab remove it: its pieces stay, and the first tab's Stop keeps the whole of it
    await expect(second.remove("applet-a", live.id)).rejects.toThrow("It is still recording.");
    // three seconds, in the part and in the whole file beside it
    expect(spool.pieces.size).toBe(6);
    b.elsewhere.delete(live.id);
    expect((await second.list("applet-a"))[0]).toMatchObject({ state: "done", stopped: "recovered" });
  });

  it("a list that read its rows before a Stop doesn't call the stopped recording recovered", async () => {
    const spool = memorySpool(), a = media();
    const first = webRecorder(spool, a.m);
    const live = await first.start("applet-a", "");
    a.second(3);
    await settle();
    // the other tab's list reads the rows while the recording still goes; the first tab stops before that list
    // gets to it (it was busy asking whether the row is held)
    const b = media();
    let let_go: () => void = () => {};
    const asked = new Promise<void>((r) => { let_go = r; });
    const second = webRecorder(spool, { ...b.m, elsewhere: async () => { await asked; return false; } });
    const listed = second.list("applet-a");
    await settle();
    await first.stop(null);
    let_go();
    const [row] = await listed;
    expect(row.stopped).toBeUndefined();
    expect((await spool.get(live.id))!.stopped).toBeUndefined();
  });

  it("pause, resume and stop asked for another applet leave the recording alone", async () => {
    const a = media();
    const r = webRecorder(memorySpool(), a.m);
    await r.start("applet-a", "");
    a.second(2);
    await r.pause("applet-b");
    expect((await r.status(0))!.state).toBe("recording");
    expect(await r.stop("applet-b")).toBeNull();
    expect(await r.status(0)).not.toBeNull();
    await r.pause("applet-a");
    expect((await r.status(0))!.state).toBe("paused");
    await r.resume("applet-a");
    expect((await r.stop("applet-a"))!.state).toBe("done");
  });

  it("the microphone muted pauses it and its unmute goes on (never undoing the person's Pause); a recorder paused by the browser pauses it, for Resume", async () => {
    const spool = memorySpool(), a = media();
    const r = webRecorder(spool, a.m);
    const live = await r.start("applet-a", "");
    a.second(2);
    // OS/browser mutes the mic track (e.g. background interruption)
    a.mute();
    a.pass(15_000);
    expect(await r.status(0)).toMatchObject({ id: live.id, state: "paused" });
    expect((await r.status(0))!.seconds).toBeCloseTo(2, 1);
    expect(a.made[0].state).toBe("paused");
    expect(a.wholes[0].state).toBe("paused");
    // the microphone comes back: it goes on by itself
    a.unmute();
    expect(await r.status(0)).toMatchObject({ id: live.id, state: "recording" });
    a.second(1);
    // paused by the person, then muted and unmuted: it stays paused until they Resume
    await r.pause("applet-a");
    a.mute(); a.unmute();
    expect(await r.status(0)).toMatchObject({ id: live.id, state: "paused" });
    await r.resume("applet-a");
    expect(await r.status(0)).toMatchObject({ id: live.id, state: "recording" });
    a.second(1);
    // browser externally pauses MediaRecorder
    a.made[0].pauseExternal();
    a.pass(10_000);
    expect(await r.status(0)).toMatchObject({ id: live.id, state: "paused" });
    expect((await r.status(0))!.seconds).toBeCloseTo(4, 1);
    expect(a.wholes[0].state).toBe("paused");
    // stopping directly from paused state keeps all 4 seconds and releases mic
    const rec = await r.stop("applet-a");
    expect(rec).toMatchObject({ id: live.id, state: "done", parts: 1 });
    expect(rec!.seconds).toBeCloseTo(4, 1);
    expect(a.tracks()).toBe(1);
    expect((await r.whole("applet-a", live.id))!.bytes.byteLength).toBe(440);
  });

  it("does not rotate into a new active part recorder if a flush piece arrives while paused", async () => {
    const spool = memorySpool(), a = media();
    const r = webRecorder(spool, a.m);
    await r.start("applet-a", "");
    a.second(PART_S - 1);
    await r.pause("applet-a");
    // a browser flushing its final buffered chunk on pause reaches PART_S pieces while paused
    a.made[0].give();
    expect(a.made).toHaveLength(1);
    expect(a.made[0].state).toBe("paused");
    await r.stop("applet-a");
  });
});
