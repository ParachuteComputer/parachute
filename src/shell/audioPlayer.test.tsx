// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { audioSegmentPaths, createShellAudioController, shellAudio, type AudioElementLike } from "./audioPlayer";
import PlayingLine from "./PlayingLine";
import { createAudioModule } from "../applet/modules/audio";
import { createMediaCache } from "../vault/mediaCache";
import { createRouter } from "../applet/router";

// Valid WebM header (EBML)
const makeWebm = (size = 16): ArrayBuffer => {
  const b = new Uint8Array(size);
  b.set([0x1a, 0x45, 0xdf, 0xa3]);
  return b.buffer;
};

class FakeAudio implements AudioElementLike {
  src = "";
  currentTime = 0;
  duration = 10;
  paused = true;
  private listeners = new Map<string, Set<() => void>>();

  addEventListener(type: string, fn: () => void) {
    let set = this.listeners.get(type);
    if (!set) this.listeners.set(type, (set = new Set()));
    set.add(fn);
  }
  removeEventListener(type: string, fn: () => void) {
    this.listeners.get(type)?.delete(fn);
  }
  emit(type: string) {
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn();
  }
  play() {
    this.paused = false;
    this.emit("loadedmetadata");
    this.emit("play");
    return Promise.resolve();
  }
  pause() {
    this.paused = true;
    this.emit("pause");
  }
}

afterEach(() => {
  shellAudio.stop();
  cleanup();
});

describe("Shell audio player controller", () => {
  it("enforces strictly ONE active sound at a time (playing B stops A)", async () => {
    const made: FakeAudio[] = [];
    const ctrl = createShellAudioController(() => { const a = new FakeAudio(); made.push(a); return a; });

    await ctrl.play({
      key: "v1\0r1\0a.webm",
      vault: "v1",
      recordId: "r1",
      path: "2026-12-11/a.webm",
      name: "Track A",
      segments: [{ path: "2026-12-11/a.webm", fetchBytes: async () => ({ type: "audio/webm", bytes: makeWebm() }) }],
    });
    expect(ctrl.getSnapshot().active?.name).toBe("Track A");
    expect(ctrl.getSnapshot().active?.status).toBe("playing");
    expect(made[0].paused).toBe(false);
    const srcA = made[0].src;

    await ctrl.play({
      key: "v1\0r2\0b.webm",
      vault: "v1",
      recordId: "r2",
      path: "2026-12-11/b.webm",
      name: "Track B",
      segments: [{ path: "2026-12-11/b.webm", fetchBytes: async () => ({ type: "audio/webm", bytes: makeWebm(32) }) }],
    });
    // one element for every sound: B's bytes replaced A's, so A can't go on under B
    expect(made).toHaveLength(1);
    expect(made[0].src).not.toBe(srcA);
    expect(ctrl.getSnapshot().active?.name).toBe("Track B");
    expect(ctrl.getSnapshot().active?.status).toBe("playing");
    ctrl.stop();
    expect(made[0].paused).toBe(true);
    expect(made[0].src).toBe("");
  });

  it("plays multi-part segment_index recordings sequentially as one logical track", async () => {
    const made: FakeAudio[] = [];
    const ctrl = createShellAudioController(() => { const a = new FakeAudio(); a.duration = 5; made.push(a); return a; });

    // listed out of order (the hub's created_at says the order), beside a second recording in two parts on the same record
    const listed = [
      { path: "2026-12-11/part2.webm", segment_index: 2, mimeType: "audio/webm", created_at: "2026-12-11T10:20:00Z" },
      { path: "2026-12-11/other1.webm", segment_index: 1, mimeType: "audio/webm", created_at: "2026-12-11T11:10:00Z" },
      { path: "2026-12-11/part0.webm", segment_index: 0, mimeType: "audio/webm", created_at: "2026-12-11T10:00:00Z" },
      { path: "2026-12-11/other0.webm", segment_index: 0, mimeType: "audio/webm", created_at: "2026-12-11T11:00:00Z" },
      { path: "2026-12-11/part1.webm", segment_index: 1, mimeType: "audio/webm", created_at: "2026-12-11T10:10:00Z" },
    ];
    const segs = audioSegmentPaths("2026-12-11/part0.webm", listed);
    expect(segs).toEqual(["2026-12-11/part0.webm", "2026-12-11/part1.webm", "2026-12-11/part2.webm"]);
    expect(audioSegmentPaths("2026-12-11/other1.webm", listed)).toEqual(["2026-12-11/other0.webm", "2026-12-11/other1.webm"]);
    // a part attached twice is one part; with no created_at, as the hub lists them (two recordings kept apart)
    const noTimes = [
      { path: "2026-12-11/p0.webm", segment_index: 0 },
      { path: "2026-12-11/p1.webm", segment_index: 1 },
      { path: "2026-12-11/p1.webm", segment_index: 1 },
      { path: "2026-12-11/p2.webm", segment_index: 2 },
      { path: "2026-12-11/q0.webm", segment_index: 0 },
      { path: "2026-12-11/q1.webm", segment_index: 1 },
    ];
    expect(audioSegmentPaths("2026-12-11/p0.webm", noTimes)).toEqual(["2026-12-11/p0.webm", "2026-12-11/p1.webm", "2026-12-11/p2.webm"]);
    expect(audioSegmentPaths("2026-12-11/q1.webm", noTimes)).toEqual(["2026-12-11/q0.webm", "2026-12-11/q1.webm"]);

    const fetched: string[] = [];
    await ctrl.play({
      key: "v1\0r1\0part0.webm",
      vault: "v1",
      recordId: "r1",
      path: "2026-12-11/part0.webm",
      name: "Long memo",
      segments: segs.map((p) => ({
        path: p,
        fetchBytes: async () => { fetched.push(p); return { type: "audio/webm", bytes: makeWebm() }; },
      })),
    });
    expect(ctrl.getSnapshot().active?.segmentIndex).toBe(0);
    expect(ctrl.getSnapshot().active?.segmentCount).toBe(3);

    // End segment 0 -> advances seamlessly to segment 1
    made[0].emit("ended");
    await new Promise((r) => setTimeout(r, 10));
    expect(ctrl.getSnapshot().active?.segmentIndex).toBe(1);
    expect(ctrl.getSnapshot().active?.status).toBe("playing");

    // End segment 1 -> advances to segment 2
    made[0].emit("ended");
    await new Promise((r) => setTimeout(r, 10));
    expect(ctrl.getSnapshot().active?.segmentIndex).toBe(2);

    // End segment 2 -> track ends with cumulative duration 15s
    made[0].emit("ended");
    expect(ctrl.getSnapshot().active?.status).toBe("ended");
    expect(ctrl.getSnapshot().active?.duration).toBe(15);
    expect(fetched).toEqual(segs);
    // moved back within its last part after the end: paused there, so Play goes on from it
    await ctrl.seek(12);
    expect(ctrl.getSnapshot().active?.status).toBe("paused");
    await ctrl.resume();
    expect(ctrl.getSnapshot().active?.segmentIndex).toBe(2);
    expect(made[0].currentTime).toBe(2);
    // every part on the one element a tap let play (a new one, started from an `ended`, may be refused on iOS)
    expect(made).toHaveLength(1);
  });

  it("a finished sound moved back along its bar plays on from there, not from the start", async () => {
    const made: FakeAudio[] = [];
    const ctrl = createShellAudioController(() => { const a = new FakeAudio(); made.push(a); return a; });
    const fetches = vi.fn(async () => ({ type: "audio/webm", bytes: makeWebm() }));
    await ctrl.play({ key: "k", vault: "v1", recordId: "r1", path: "2026-12-11/a.webm", name: "A", segments: [{ path: "2026-12-11/a.webm", fetchBytes: fetches }] });
    made[0].emit("ended");
    expect(ctrl.getSnapshot().active?.status).toBe("ended");
    await ctrl.seek(4);
    expect(ctrl.getSnapshot().active?.status).toBe("paused");
    await ctrl.resume();
    expect(ctrl.getSnapshot().active?.status).toBe("playing");
    expect(made[0].currentTime).toBe(4);
    expect(fetches).toHaveBeenCalledTimes(1);
  });

  it("audio module fetches >1 MiB audio via media cache (no 1 MiB cap) and enforces scope", async () => {
    const made: FakeAudio[] = [];
    const ctrl = createShellAudioController(() => { const a = new FakeAudio(); made.push(a); return a; });
    const cache = createMediaCache();
    // 1.5 MiB valid WebM audio (exceeds the old 1 MiB vault.file audio cap!)
    const bigAudio = makeWebm(1.5 * 1024 * 1024);
    const fileSpy = vi.fn(async () => ({ size: bigAudio.byteLength, type: "audio/webm", arrayBuffer: async () => bigAudio } as unknown as Blob));

    const mod = createAudioModule({
      vaultKey: "home",
      subject: "applet:journal",
      player: ctrl,
      mediaCache: cache,
      vaultDeps: {
        getNote: async (ref) => ref === "r1"
          ? { id: "r1", path: "Journal/Today" }
          : { id: "r2", path: "Private/Secret" },
        attachments: async (id) => id === "r1"
          ? [{ id: "a1", path: "2026-12-11/long.webm", mimeType: "audio/webm", metadata: { name: "Long memo.webm" } }, { id: "a9", path: "2026-12-11/clip.webm", mimeType: "video/webm" }]
          : [{ id: "a2", path: "2026-12-11/secret.webm", mimeType: "audio/webm" }],
        file: fileSpy,
      },
    });
    const router = createRouter([mod]);
    const grant = { "vault.read": ["Journal/"] };

    // Out-of-scope record is refused
    await expect(router.call("audio", "play", { id: "r2", path: "2026-12-11/secret.webm" }, grant)).rejects.toThrow();

    // Unattached path is refused
    await expect(router.call("audio", "play", { id: "r1", path: "2026-12-11/other.webm" }, grant)).rejects.toThrow();

    // Valid >1 MiB audio plays and hits media cache on replay
    // answered once the sound is on its way (a long one on a slow line would outlast the frame's wait); it plays next
    const state1 = await router.call("audio", "play", { id: "r1", path: "2026-12-11/long.webm" }, grant);
    expect(state1.status).toBe("loading");
    expect(state1.name).toBe("Long memo.webm");
    await vi.waitFor(() => expect(ctrl.getSnapshot().active?.status).toBe("playing"));
    expect(fileSpy).toHaveBeenCalledTimes(1);

    // a .webm the hub lists as a video plays its sound (the Note draws it as a Player)
    const asVideo = await router.call("audio", "play", { id: "r1", path: "2026-12-11/clip.webm" }, grant);
    expect(asVideo.name).toBe("clip.webm");
    await vi.waitFor(() => expect(ctrl.getSnapshot().active?.path).toBe("2026-12-11/clip.webm"));
    await router.call("audio", "play", { id: "r1", path: "2026-12-11/long.webm" }, grant);

    // Replaying uses mediaCache instead of fetching again
    await router.call("audio", "play", { id: "r1", path: "2026-12-11/long.webm" }, grant);
    await vi.waitFor(() => expect(ctrl.getSnapshot().active?.status).toBe("playing"));
    expect(fileSpy).toHaveBeenCalledTimes(2); // long.webm once (then from the cache), clip.webm once
    mod.stop();
  });

  it("an applet that can't see the sound playing is told so once, not on every tick", async () => {
    const made: FakeAudio[] = [];
    const ctrl = createShellAudioController(() => { const a = new FakeAudio(); made.push(a); return a; });
    const told: unknown[] = [];
    const other = createAudioModule({ vaultKey: "work", subject: "applet:other", player: ctrl, vaultDeps: { getNote: async () => null as never }, emit: (_e, d) => told.push(d) });
    await ctrl.play({ key: "home\0r1\0a.webm", vault: "home", recordId: "r1", path: "2026-12-11/a.webm", name: "A", originSubject: "applet:journal", segments: [{ path: "2026-12-11/a.webm", fetchBytes: async () => ({ type: "audio/webm", bytes: makeWebm() }) }] });
    for (let i = 0; i < 20; i++) { made[0].currentTime = i / 4; made[0].emit("timeupdate"); }
    expect(told).toEqual([null]);
    other.stop();
  });

  it("PlayingLine mini-bar renders track name, time, and Play/Pause/Stop controls", () => {
    const pauseSpy = vi.spyOn(shellAudio, "pause").mockImplementation(() => {});
    const stopSpy = vi.spyOn(shellAudio, "stop").mockImplementation(() => {});

    render(
      <PlayingLine
        active={{
          key: "k",
          vault: "home",
          recordId: "r1",
          path: "2026-12-11/memo.webm",
          name: "Morning memo",
          status: "playing",
          currentTime: 12,
          duration: 65,
          segmentIndex: 0,
          segmentCount: 1,
        }}
      />,
    );

    expect(screen.getByText("Morning memo")).toBeTruthy();
    expect(screen.getByText("0:12 / 1:05")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect(pauseSpy).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(stopSpy).toHaveBeenCalledTimes(1);

    pauseSpy.mockRestore();
    stopSpy.mockRestore();
  });
});
