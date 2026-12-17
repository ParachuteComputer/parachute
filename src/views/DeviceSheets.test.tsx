import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement, useState } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { heldFor, useDeviceSheets } from "./DeviceSheets";
import FootLine from "../shell/FootLine";
import { readJpegOrientation } from "../applet/stripExif";
import { setRecorderBackend, sheetControl, sheetOf } from "../shell/recorder";
import type { Live, Rec, RecorderBackend } from "../shell/recorder/types";
import { memorySpool, webRecorder, type Media } from "../shell/recorder/web";

// One sheet at a time (T-476): a second ask while one is open is a tap on another mic or attach control, and it is
// ignored in plain terms (nothing chosen, nothing recorded), not answered with "the app is already asking you something".
describe("a tap on another control while the recorder is open", () => {
  it("a pick answers no files, a second record answers none, and the open recorder stays open", async () => {
    const { result } = renderHook(() => useDeviceSheets("Rooms", true, "k|n"));
    let first: Promise<unknown> = Promise.resolve();
    act(() => { first = result.current.record(60); });
    expect(result.current.ui).not.toBeNull();
    await expect(result.current.pick(["image/*"], false)).resolves.toEqual([]);
    await expect(result.current.record(60)).resolves.toBeNull();
    // still the first recorder, still waiting for its person
    expect(result.current.ui).not.toBeNull();
    let settled = false;
    void first.then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    act(() => result.current.cancel());
    await expect(first).resolves.toBeNull();
  });
});

// A screen that goes (not hidden and kept: gone) while it records leaves the recording held for the way back: the frame
// that asked is gone, so it is saved or let go, never lost. The sheet records on the device's recorder (the page's own
// here, shell/recorder/web.ts, with its spool in memory); only the microphone and MediaRecorder are faked.
describe("a screen that goes while it records", () => {
  let spool = memorySpool();
  const media = (): Media => ({
    can: () => true,
    open: async () => ({ getTracks: () => [{ stop() {} }], getAudioTracks: () => [{ addEventListener() {} }] }) as unknown as MediaStream,
    recorder: () => {
      const listeners: (() => void)[] = [];
      const r = {
        state: "inactive", mimeType: "audio/webm", ondataavailable: null as ((e: { data: Blob }) => void) | null, onerror: null,
        start() { r.state = "recording"; }, pause() { r.state = "paused"; }, resume() { r.state = "recording"; },
        // its last piece ("words"), then `stop`
        stop() { if (r.state === "inactive") return; r.state = "inactive"; r.ondataavailable?.({ data: new Blob(["words"]) }); listeners.splice(0).forEach((f) => f()); },
        addEventListener(_: string, f: () => void) { listeners.push(f); },
      };
      return r as unknown as MediaRecorder;
    },
    mime: () => "audio/webm", meter: () => null, hold: () => () => {}, elsewhere: async () => false, awake: async () => () => {}, now: () => performance.now(),
  });
  beforeEach(() => {
    // jsdom's Blob can't hand over its bytes
    if (!Blob.prototype.arrayBuffer) Blob.prototype.arrayBuffer = async function () { return new TextEncoder().encode("words").buffer as ArrayBuffer; };
    spool = memorySpool();
    setRecorderBackend(webRecorder(spool, media()));
  });
  afterEach(() => { cleanup(); setRecorderBackend(null); });
  const asked: unknown[] = [];
  function Screen({ id }: { id: string }) { const d = useDeviceSheets("Journal", true, id); return createElement("div", null, createElement("button", { onClick: () => void d.record(60).then((r) => asked.push(r)) }, "Record"), d.ui); }
  const recording = async (id: string) => {
    const r = render(createElement(Screen, { id }));
    screen.getByText("Record").click();
    await waitFor(() => expect(screen.getByRole("timer").textContent).toContain("Recording"));
    return r;
  };

  it("holds what was heard, on the device, and shows it on the same screen's way back", async () => {
    const id = "kitchen|journal-1";
    const first = await recording(id);
    expect(heldFor(id)).toHaveLength(0);
    first.unmount();
    await waitFor(() => expect(heldFor(id)[0]?.parts).toBe(1));
    expect(spool.rows.get(heldFor(id)[0].id)).toMatchObject({ state: "done", bytes: 5 });
    render(createElement(Screen, { id }));
    expect(screen.getByRole("dialog", { name: "Kept recording for Journal" }).textContent).toContain("Your recording is kept");
    screen.getByRole("button", { name: "Discard" }).click();
    await waitFor(() => expect(heldFor(id)).toHaveLength(0));
    // let go from the device too
    await waitFor(() => expect(spool.rows.size).toBe(0));
  });

  it("holds nothing of a recording that was sent or cancelled before the screen went, and keeps nothing on the device", async () => {
    for (const [id, button] of [["kitchen|journal-2", "Cancel"], ["kitchen|journal-3", "Send"]] as const) {
      asked.length = 0;
      const r = await recording(id);
      if (button === "Send") await new Promise((res) => setTimeout(res, 450)); // Send waits a moment after it opens (SEND_ARM_MS)
      await act(async () => { screen.getByRole("button", { name: button }).click(); await new Promise((res) => setTimeout(res, 50)); });
      r.unmount();
      await new Promise((res) => setTimeout(res, 20));
      expect(heldFor(id), button).toHaveLength(0);
      expect(spool.rows.size, button).toBe(0);
      if (button === "Send") expect(asked[0]).toMatchObject({ type: "audio/webm" });
      if (button === "Send") expect(new TextDecoder().decode((asked[0] as { bytes: ArrayBuffer }).bytes)).toBe("words");
      cleanup();
    }
  });

  it("a second recording lost on the same screen does not replace the first", async () => {
    const id = "kitchen|journal-4";
    (await recording(id)).unmount();
    await waitFor(() => expect(heldFor(id)).toHaveLength(1));
    const again = await recording(id);
    again.unmount();
    await waitFor(() => expect(heldFor(id)).toHaveLength(2));
    render(createElement(Screen, { id }));
    expect(screen.getByRole("status").textContent).toContain("1 more kept");
    screen.getByRole("button", { name: "Discard" }).click();
    await waitFor(() => expect(heldFor(id)).toHaveLength(1));
    screen.getByRole("button", { name: "Discard" }).click();
    await waitFor(() => expect(heldFor(id)).toHaveLength(0));
  });

  it("one the sheet left on the device before the app closed is found again on that applet's screen; another applet's own recordings aren't", async () => {
    const id = "kitchen|journal-6";
    const row = { subject: sheetOf(id), name: "", started: 1, seconds: 42, parts: 1, bytes: 5, type: "audio/webm", state: "done" as const };
    await spool.put({ ...row, id: "rabc12345" });
    // the applet's own long recording, whatever it is named, is never the sheet's
    await spool.put({ ...row, id: "rdef12345", subject: id, name: "Voice" });
    render(createElement(Screen, { id }));
    await waitFor(() => expect(heldFor(id).map((h) => h.id)).toEqual(["rabc12345"]));
    expect(screen.getByRole("dialog", { name: "Kept recording for Journal" }).textContent).toContain("0:42");
    screen.getByRole("button", { name: "Discard" }).click();
    await waitFor(() => expect([...spool.rows.keys()]).toEqual(["rdef12345"]));
  });

  it("Save a copy saves it as a file named for the applet, and Done lets it go", async () => {
    const id = "kitchen|journal-5";
    (await recording(id)).unmount();
    await waitFor(() => expect(heldFor(id)).toHaveLength(1));
    const downloads: string[] = [];
    URL.createObjectURL = () => "blob:test"; URL.revokeObjectURL = () => {};
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { downloads.push(this.download); });
    render(createElement(Screen, { id }));
    screen.getByRole("button", { name: "Save a copy" }).click();
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/^Saved as Recording for Journal .*\.webm\.$/));
    expect(downloads).toHaveLength(1);
    screen.getByRole("button", { name: "Done" }).click();
    await waitFor(() => expect(heldFor(id)).toHaveLength(0));
    vi.restoreAllMocks();
  });
});

// The quick sheet hands each whole part to its applet (`tell`), after asking the recorder which parts are whole. One
// answer lost there (the phone, 12-02: evidence/quicksheet25) must not stop the parts going: the look is let go after a
// few seconds and made again.
describe("a recording for a note, while it records", () => {
  afterEach(() => { cleanup(); setRecorderBackend(null); localStorage.removeItem("parachute.e2e.partSeconds"); vi.unstubAllEnvs(); });
  it("a look at the recording that is never answered doesn't stop the next whole part being told", async () => {
    // (the test build's short parts: a part is looked for from 3 s)
    vi.stubEnv("VITE_E2E_SIGNER", "1");
    localStorage.setItem("parachute.e2e.partSeconds", "4");
    const t0 = Date.now();
    const live = (): Live => ({ id: "r1abcdefg", subject: "s", name: "", state: "recording", held: "", seconds: (Date.now() - t0) / 1000, bytes: 0, levels: [], seq: Date.now() - t0 });
    // the sheet's first look (from 3 s) is never answered; the shell's look for kept recordings, on opening, is
    let looks = 0;
    const list = vi.fn((): Promise<Rec[]> => (Date.now() - t0 > 2000 && ++looks === 1 ? new Promise<Rec[]>(() => {})
      : Promise.resolve([{ ...live(), state: "recording", parts: 2, sealed: 1, type: "audio/ogg", started: t0 } as unknown as Rec])));
    setRecorderBackend({ background: true, start: async () => live(), pause: async () => {}, resume: async () => {}, stop: async () => null, status: async () => live(), list,
      part: async () => ({ bytes: new ArrayBuffer(0), type: "audio/ogg" }), whole: async () => null, rename: async () => {}, note: async () => {}, remove: async () => {} } as RecorderBackend);
    const tell = vi.fn();
    function Sheet() { const d = useDeviceSheets("Capture", true, "kitchen|capture"); return createElement("div", null, createElement("button", { onClick: () => void d.record(null, tell) }, "Say it"), d.ui); }
    render(createElement(Sheet));
    screen.getByText("Say it").click();
    await waitFor(() => expect(tell).toHaveBeenCalledWith(1, "r1abcdefg"), { timeout: 12_000 });
    expect(looks).toBeGreaterThan(1);
  }, 15_000);
});

// Send while the recorder is slow to answer (Android: "The recorder didn't answer."): asked again, never taken as
// nothing kept (REVIEW-quicksheet-3 #1).
describe("Send while the recorder answers late", () => {
  afterEach(() => { cleanup(); setRecorderBackend(null); });
  it("stops it and hands over the recording, not nothing", async () => {
    const t0 = Date.now();
    const live = (): Live => ({ id: "r1abcdefg", subject: "s", name: "", state: "recording", held: "", seconds: (Date.now() - t0) / 1000, bytes: 0, levels: [], seq: Date.now() - t0 });
    const rec = () => ({ ...live(), state: "done", parts: 2, sealed: 2, type: "audio/ogg", started: t0 } as unknown as Rec);
    const late = () => Promise.reject(new Error("The recorder didn't answer."));
    let stops = 0, lists = 0;
    setRecorderBackend({ background: true, start: async () => live(), pause: async () => {}, resume: async () => {}, status: async () => live(),
      stop: () => (++stops === 1 ? late() : Promise.resolve(rec())), list: () => (++lists === 1 ? Promise.resolve([]) : lists === 2 ? late() : Promise.resolve([rec()])),
      part: async () => ({ bytes: new ArrayBuffer(0), type: "audio/ogg" }), whole: async () => null, rename: async () => {}, note: async () => {}, remove: async () => {} } as RecorderBackend);
    let got: unknown = "unanswered";
    function Sheet() { const d = useDeviceSheets("Capture", true, "kitchen|capture-2"); return createElement("div", null, createElement("button", { onClick: () => void d.record(null, () => {}).then((r) => { got = r; }) }, "Say it"), d.ui); }
    render(createElement(Sheet));
    screen.getByText("Say it").click();
    await waitFor(() => expect(screen.getByRole("timer").textContent).toContain("Recording"));
    // (Send is armed a moment after the sheet opens)
    await waitFor(() => expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(false));
    screen.getByRole("button", { name: "Send" }).click();
    await waitFor(() => expect(got).toMatchObject({ recording: "r1abcdefg" }), { timeout: 8000 });
    expect(stops).toBeGreaterThan(1);
    // sent and gone: the shell's line holds nothing of it (nor keeps its screen for it)
    await waitFor(() => expect(sheetControl()).toBeNull());
  }, 12_000);
});

describe("Unified Attach sheet & EXIF strip default (T-765 Phase 1 / T-684)", () => {
  // (the recorder tests above make every Blob read as "words": a cleaned photo is a new File, read for real here)
  const was = Object.getOwnPropertyDescriptor(Blob.prototype, "arrayBuffer");
  beforeEach(() => {
    Object.defineProperty(Blob.prototype, "arrayBuffer", { configurable: true, writable: true, value(this: Blob) {
      return new Promise<ArrayBuffer>((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result as ArrayBuffer); r.onerror = () => no(r.error); r.readAsArrayBuffer(this); });
    } });
  });
  afterEach(() => {
    cleanup();
    if (was) Object.defineProperty(Blob.prototype, "arrayBuffer", was); else delete (Blob.prototype as { arrayBuffer?: unknown }).arrayBuffer;
  });

  it("on a computer, no Take photo: a computer's browser ignores `capture`", async () => {
    function Sheet() {
      const d = useDeviceSheets("Journal", true, "kitchen|desk");
      return createElement("div", null, createElement("button", { onClick: () => void d.pick([], false) }, "Attach"), d.ui);
    }
    render(createElement(Sheet));
    fireEvent.click(screen.getByText("Attach"));
    expect(screen.queryByRole("button", { name: "Take photo" })).toBeNull();
    expect(screen.getByRole("button", { name: "Choose photo" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Choose file" })).toBeTruthy();
  });

  it("on a phone: Take photo, Choose photo, Choose file, and Keep where and when it was taken (off by default)", async () => {
    const ua = vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Linux; Android 14) Mobile");
    function Sheet() {
      const d = useDeviceSheets("Journal", true, "kitchen|cam");
      return createElement("div", null,
        createElement("iframe", { title: "applet-bg" }),
        createElement("button", { onClick: () => void d.pick([], false, undefined, undefined, true) }, "Camera"),
        d.ui,
      );
    }
    const { container } = render(createElement(Sheet));
    const trigger = screen.getByText("Camera");
    trigger.focus();
    fireEvent.click(trigger);
    await waitFor(() => expect(container.querySelector('input[type="file"]')).not.toBeNull());
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input.getAttribute("capture")).toBe("environment");
    expect(input.getAttribute("accept")).toBe("image/*");

    const takePhoto = screen.getByRole("button", { name: "Take photo" });
    const choosePhoto = screen.getByRole("button", { name: "Choose photo" });
    const chooseFile = screen.getByRole("button", { name: "Choose file" });
    const toggle = screen.getByRole("switch", { name: "Keep where and when it was taken" }) as HTMLInputElement;
    expect(takePhoto).toBeTruthy();
    expect(choosePhoto).toBeTruthy();
    expect(chooseFile).toBeTruthy();
    expect(toggle.checked).toBe(false);

    // Clicking each unified option configures the single hidden file input appropriately
    const clicks = vi.spyOn(input, "click").mockImplementation(() => {});
    fireEvent.click(choosePhoto);
    expect(input.getAttribute("capture")).toBeNull();
    expect(input.getAttribute("accept")).toBe("image/*");
    fireEvent.click(takePhoto);
    expect(input.getAttribute("capture")).toBe("environment");
    expect(input.getAttribute("accept")).toBe("image/*");
    fireEvent.click(chooseFile);
    expect(input.getAttribute("capture")).toBeNull();
    expect(clicks).toHaveBeenCalledTimes(3);
    clicks.mockRestore();

    // Background iframe is marked inert while the modal sheet is open, and Escape cancels + restores focus
    const iframe = container.querySelector("iframe")!;
    expect(iframe.hasAttribute("inert")).toBe(true);
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(iframe.hasAttribute("inert")).toBe(false);
    expect(document.activeElement).toBe(trigger);
    ua.mockRestore();
  });

  it("strips photo EXIF metadata by default and preserves EXIF when Keep where and when it was taken is turned on", async () => {
    const fixture = readFileSync(join(__dirname, "../../e2e/fixtures/exif-photo.jpg"));
    expect(fixture.includes("Made-up Phone")).toBe(true);
    expect(readJpegOrientation(fixture)).toBe(6);

    const makeFile = () => {
      const f = new File([new Uint8Array(fixture)], "lake.jpg", { type: "image/jpeg" });
      Object.defineProperty(f, "arrayBuffer", { value: async () => new Uint8Array(fixture).buffer });
      return f;
    };

    const results: { name: string; type: string; bytes: ArrayBuffer }[][] = [];
    function Sheet() {
      const d = useDeviceSheets("Capture", true, "kitchen|exif-test");
      return createElement("div", null,
        createElement("button", { onClick: () => void d.pick([], false).then((r) => results.push(r)) }, "Attach"),
        d.ui,
      );
    }
    const { container } = render(createElement(Sheet));

    // Default (switch OFF): EXIF Make/metadata stripped, orientation=6 preserved, smaller size
    fireEvent.click(screen.getByText("Attach"));
    const input1 = container.querySelector("input[data-shell-pick]") as HTMLInputElement;
    fireEvent.change(input1, { target: { files: [makeFile()] } });
    await waitFor(() => expect(results).toHaveLength(1));
    const stripped = Buffer.from(results[0]![0]!.bytes);
    expect(stripped.includes("Made-up Phone")).toBe(false);
    expect(readJpegOrientation(stripped)).toBe(6);
    expect(stripped.length).toBeLessThan(fixture.length);

    // Opt-in (switch ON): original EXIF preserved byte-for-byte
    fireEvent.click(screen.getByText("Attach"));
    const toggle = screen.getByRole("switch", { name: "Keep where and when it was taken" });
    fireEvent.click(toggle);
    const input2 = container.querySelector("input[data-shell-pick]") as HTMLInputElement;
    fireEvent.change(input2, { target: { files: [makeFile()] } });
    await waitFor(() => expect(results).toHaveLength(2));
    const kept = Buffer.from(results[1]![0]!.bytes);
    expect(kept.equals(fixture)).toBe(true);
  });

  it("strips photo EXIF on handle-based picks (choose / bytes: false) by default too", async () => {
    const fixture = readFileSync(join(__dirname, "../../e2e/fixtures/exif-photo.jpg"));
    const makeFile = () => {
      const f = new File([new Uint8Array(fixture)], "trail.jpg", { type: "image/jpeg" });
      Object.defineProperty(f, "arrayBuffer", { value: async () => new Uint8Array(fixture).buffer });
      return f;
    };

    let chosen: { name: string; type: string; size: number; file: File }[] = [];
    function Sheet() {
      const d = useDeviceSheets("Vault", true, "kitchen|choose-exif");
      return createElement("div", null,
        createElement("button", { onClick: () => void d.choose([], false).then((r) => { chosen = r; }) }, "Choose"),
        d.ui,
      );
    }
    const { container } = render(createElement(Sheet));
    fireEvent.click(screen.getByText("Choose"));
    const input = container.querySelector("input[data-shell-pick]") as HTMLInputElement;
    fireEvent.change(input, { target: { files: [makeFile()] } });
    await waitFor(() => expect(chosen).toHaveLength(1));
    const outBytes = await new Promise<ArrayBuffer>((ok) => {
      const fr = new FileReader();
      fr.onload = () => ok(fr.result as ArrayBuffer);
      fr.readAsArrayBuffer(chosen[0]!.file);
    });
    expect(Buffer.from(outBytes).includes("Made-up Phone")).toBe(false);
    expect(chosen[0]!.size).toBe(outBytes.byteLength);
  });

  it("hides photo options and EXIF toggle when accept excludes images (e.g. .zip import)", async () => {
    function Sheet() {
      const d = useDeviceSheets("Vault", true, "kitchen|zip-only");
      return createElement("div", null,
        createElement("button", { onClick: () => void d.pick([".zip"], false, undefined, "Import Notion export.") }, "Import"),
        d.ui,
      );
    }
    render(createElement(Sheet));
    fireEvent.click(screen.getByText("Import"));
    expect(screen.queryByRole("button", { name: "Take photo" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Choose photo" })).toBeNull();
    expect(screen.queryByRole("switch", { name: "Keep where and when it was taken" })).toBeNull();
    expect(screen.getByRole("button", { name: "Choose a file" })).toBeTruthy();
  });

  it("shows a calm transcription readiness notice in RecorderSheet without blocking recording", async () => {
    const spool = memorySpool();
    setRecorderBackend(webRecorder(spool, {
      can: () => true,
      open: async () => ({ getTracks: () => [{ stop() {} }], getAudioTracks: () => [{ addEventListener() {} }] }) as unknown as MediaStream,
      recorder: () => {
        const listeners: (() => void)[] = [];
        const r = {
          state: "inactive", mimeType: "audio/webm", ondataavailable: null as ((e: { data: Blob }) => void) | null, onerror: null,
          start() { r.state = "recording"; }, pause() {}, resume() {},
          stop() { if (r.state === "inactive") return; r.state = "inactive"; r.ondataavailable?.({ data: new Blob(["ok"]) }); listeners.splice(0).forEach((f) => f()); },
          addEventListener(_: string, f: () => void) { listeners.push(f); },
        };
        return r as unknown as MediaRecorder;
      },
      mime: () => "audio/webm", meter: () => null, hold: () => () => {}, elsewhere: async () => false, awake: async () => () => {}, now: () => performance.now(),
    }));
    try {
      const notice = "Transcription is off on this Parachute. Recordings are still saved.";
      function Sheet() {
        const d = useDeviceSheets("Capture", true, "kitchen|cap-tx-off", undefined, notice);
        return createElement("div", null, createElement("button", { onClick: () => void d.record(60) }, "Rec"), d.ui);
      }
      render(createElement(Sheet));
      screen.getByText("Rec").click();
      await waitFor(() => expect(screen.getByRole("timer").textContent).toContain("Recording"));
      expect(screen.getByText(notice)).toBeTruthy();
      screen.getByRole("button", { name: "Cancel" }).click();
    } finally {
      setRecorderBackend(null);
    }
  });
});

// T-804: Pause/Resume, Send-while-paused, Cancel-while-paused, desktop tab-switch continuity, and cross-screen continuity.
describe("quick recorder Pause/Resume & continuity (T-804)", () => {
  let spool = memorySpool();
  let clockNow = 0;
  let stoppedTracks = 0;
  let loud = 0.6;
  let partsRecs: { state: string; give: (text?: string) => void }[] = [];
  let wholeRecs: { state: string; give: (text?: string) => void }[] = [];
  // the microphone's track: what it is told on mute and unmute
  let audioTrack: { addEventListener: (e: string, f: () => void) => void; on: Map<string, () => void> } | null = null;

  const makeMedia = (): Media => {
    let nextWhole = false;
    return {
      can: () => true,
      open: async () => {
        nextWhole = true;
        const on = new Map<string, () => void>();
        audioTrack = { addEventListener(e: string, f: () => void) { on.set(e, f); }, on };
        return { getTracks: () => [{ stop() { stoppedTracks++; } }], getAudioTracks: () => [audioTrack!] } as unknown as MediaStream;
      },
      recorder: () => {
        const listeners: (() => void)[] = [];
        const r = {
          state: "inactive", mimeType: "audio/webm", ondataavailable: null as ((e: { data: Blob }) => void) | null, onerror: null, onpause: null as (() => void) | null,
          start() { r.state = "recording"; },
          pause() { r.state = "paused"; },
          resume() { r.state = "recording"; },
          stop() {
            if (r.state === "inactive") return;
            r.state = "inactive";
            r.ondataavailable?.({ data: new Blob(["tail"]) });
            listeners.splice(0).forEach((f) => f());
          },
          addEventListener(_: string, f: () => void) { listeners.push(f); },
        };
        const ctrl = { get state() { return r.state; }, give: (text = "part") => r.ondataavailable?.({ data: new Blob([text]) }) };
        if (nextWhole) { nextWhole = false; wholeRecs.push(ctrl); } else partsRecs.push(ctrl);
        return r as unknown as MediaRecorder;
      },
      mime: () => "audio/webm",
      meter: () => ({ level: () => loud, close: () => {} }),
      hold: () => () => {},
      elsewhere: async () => false,
      awake: async () => () => {},
      now: () => clockNow,
    };
  };

  const tickSecond = (text = "chunk") => {
    clockNow += 1000;
    const w = wholeRecs[wholeRecs.length - 1];
    if (w?.state === "recording") w.give(text);
    const p = partsRecs[partsRecs.length - 1];
    if (p?.state === "recording") p.give(text);
  };

  let origArrayBuffer: typeof Blob.prototype.arrayBuffer;

  beforeEach(() => {
    // jsdom's Blob lacks arrayBuffer(); FileReader reads real Blob parts (strings & ArrayBuffers) accurately
    origArrayBuffer = Blob.prototype.arrayBuffer;
    Blob.prototype.arrayBuffer = function () {
      return new Promise<ArrayBuffer>((res, rej) => {
        const fr = new FileReader();
        fr.onload = () => res(fr.result as ArrayBuffer);
        fr.onerror = () => rej(fr.error);
        fr.readAsArrayBuffer(this);
      });
    };
    spool = memorySpool();
    clockNow = 0;
    stoppedTracks = 0;
    loud = 0.6;
    partsRecs = [];
    wholeRecs = [];
    audioTrack = null;
    setRecorderBackend(webRecorder(spool, makeMedia()));
  });

  afterEach(() => {
    cleanup();
    setRecorderBackend(null);
    Blob.prototype.arrayBuffer = origArrayBuffer;
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
  });

  it("Pause freezes clock and waveform, Resume continues the same recording, and Send delivers combined audio", async () => {
    const got: unknown[] = [];
    function Sheet() {
      const d = useDeviceSheets("Rooms", true, "v|rooms-1");
      return createElement("div", null, createElement("button", { onClick: () => void d.record(60).then((r) => got.push(r)) }, "Record"), d.ui);
    }
    const { container } = render(createElement(Sheet));
    screen.getByText("Record").click();
    await waitFor(() => expect(screen.getByRole("timer").textContent).toContain("Recording"));

    await act(async () => { tickSecond("aaa"); tickSecond("bbb"); await new Promise((r) => setTimeout(r, 450)); });
    await waitFor(() => expect(screen.getByRole("timer").textContent).toContain("0:02"));
    const barsBeforePause = container.querySelectorAll("svg.record-shape rect").length;
    expect(barsBeforePause).toBeGreaterThan(0);

    // Pause
    await act(async () => { screen.getByRole("button", { name: "Pause" }).click(); });
    await waitFor(() => expect(screen.getByRole("timer").textContent).toContain("Paused"));
    expect(screen.getByRole("button", { name: "Resume" })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(false);

    // Time passes while paused: clock and waveform must stay frozen
    const barsAtPause = container.querySelectorAll("svg.record-shape rect").length;
    await act(async () => { clockNow += 10_000; await new Promise((r) => setTimeout(r, 350)); });
    expect(screen.getByRole("timer").textContent).toContain("Paused 0:02");
    expect(container.querySelectorAll("svg.record-shape rect").length).toBe(barsAtPause);

    // Resume continues same recording
    await act(async () => { screen.getByRole("button", { name: "Resume" }).click(); });
    await waitFor(() => expect(screen.getByRole("timer").textContent).toContain("Recording"));
    await act(async () => { tickSecond("ccc"); tickSecond("ddd"); await new Promise((r) => setTimeout(r, 350)); });
    await waitFor(() => expect(screen.getByRole("timer").textContent).toContain("0:04"));
    expect(container.querySelectorAll("svg.record-shape rect").length).toBeGreaterThan(barsAtPause);

    // Send delivers combined audio from before and after pause
    await act(async () => { screen.getByRole("button", { name: "Send" }).click(); });
    await waitFor(() => expect(got).toHaveLength(1));
    expect(new TextDecoder().decode((got[0] as { bytes: ArrayBuffer }).bytes)).toBe("aaabbbcccdddtail");
    expect((got[0] as { duration: number }).duration).toBeGreaterThanOrEqual(4);
    expect(stoppedTracks).toBe(1);
    expect(spool.rows.size).toBe(0);
  });

  it("Send directly from paused state delivers audio without needing Resume first", async () => {
    const got: unknown[] = [];
    function Sheet() {
      const d = useDeviceSheets("Capture", true, "v|cap-paused-send");
      return createElement("div", null, createElement("button", { onClick: () => void d.record(60).then((r) => got.push(r)) }, "Say it"), d.ui);
    }
    render(createElement(Sheet));
    screen.getByText("Say it").click();
    await waitFor(() => expect(screen.getByRole("timer").textContent).toContain("Recording"));
    await act(async () => { tickSecond("hello"); await new Promise((r) => setTimeout(r, 450)); });
    await act(async () => { screen.getByRole("button", { name: "Pause" }).click(); });
    await waitFor(() => expect(screen.getByRole("timer").textContent).toContain("Paused"));
    await act(async () => { clockNow += 8_000; await new Promise((r) => setTimeout(r, 50)); });

    await act(async () => { screen.getByRole("button", { name: "Send" }).click(); });
    await waitFor(() => expect(got).toHaveLength(1));
    expect(new TextDecoder().decode((got[0] as { bytes: ArrayBuffer }).bytes)).toBe("hellotail");
    expect(stoppedTracks).toBe(1);
    expect(spool.rows.size).toBe(0);
  });

  it("Cancel from paused state cleans up the recording and releases the microphone", async () => {
    const got: unknown[] = [];
    function Sheet() {
      const d = useDeviceSheets("Rooms", true, "v|rooms-paused-cancel");
      return createElement("div", null, createElement("button", { onClick: () => void d.record(60).then((r) => got.push(r)) }, "Record"), d.ui);
    }
    render(createElement(Sheet));
    screen.getByText("Record").click();
    await waitFor(() => expect(screen.getByRole("timer").textContent).toContain("Recording"));
    await act(async () => { tickSecond("discardme"); });
    await act(async () => { screen.getByRole("button", { name: "Pause" }).click(); });
    await waitFor(() => expect(screen.getByRole("timer").textContent).toContain("Paused"));

    await act(async () => { screen.getByRole("button", { name: "Cancel" }).click(); await new Promise((r) => setTimeout(r, 50)); });
    expect(got).toEqual([null]);
    expect(stoppedTracks).toBe(1);
    expect(spool.rows.size).toBe(0);
    expect(heldFor("v|rooms-paused-cancel")).toHaveLength(0);
  });

  it("visibilitychange (hidden -> visible) keeps recording live on desktop, while track mute pauses resumably and pagehide stops safely", async () => {
    const got: unknown[] = [];
    function Sheet() {
      const d = useDeviceSheets("Rooms", true, "v|rooms-vis");
      return createElement("div", null, createElement("button", { onClick: () => void d.record(60).then((r) => got.push(r)) }, "Record"), d.ui);
    }
    render(createElement(Sheet));
    screen.getByText("Record").click();
    await waitFor(() => expect(screen.getByRole("timer").textContent).toContain("Recording"));
    await act(async () => { tickSecond("one"); await new Promise((r) => setTimeout(r, 450)); });

    // Switch browser tab away and back: stays Recording (not stopped!)
    await act(async () => {
      Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
      tickSecond("two");
      await new Promise((r) => setTimeout(r, 300));
    });
    expect(screen.getByRole("timer").textContent).toContain("Recording");
    expect(stoppedTracks).toBe(0);

    await act(async () => {
      Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
      await new Promise((r) => setTimeout(r, 300));
    });
    expect(screen.getByRole("timer").textContent).toContain("Recording 0:02");

    // the browser mutes the microphone meanwhile: it says Paused, and goes on when the microphone comes back
    await act(async () => {
      audioTrack?.on.get("mute")?.();
      await new Promise((r) => setTimeout(r, 300));
    });
    await waitFor(() => expect(screen.getByRole("timer").textContent).toContain("Paused"));
    await act(async () => { audioTrack?.on.get("unmute")?.(); await new Promise((r) => setTimeout(r, 300)); });
    await waitFor(() => expect(screen.getByRole("timer").textContent).toContain("Recording"));

    // pagehide (closing tab) flushes and stops safely without losing recorded bytes
    await act(async () => { window.dispatchEvent(new Event("pagehide")); await new Promise((r) => setTimeout(r, 100)); });
    await waitFor(() => expect(screen.getByRole("timer").textContent).toContain("Recorded"));
    expect(stoppedTracks).toBe(1);
    await act(async () => { screen.getByRole("button", { name: "Send" }).click(); });
    await waitFor(() => expect(got).toHaveLength(1));
    expect(new TextDecoder().decode((got[0] as { bytes: ArrayBuffer }).bytes)).toBe("onetwotail");
  });

  it("navigating away keeps recording live in FootLine with Pause/Resume, Return, and Send", async () => {
    const got: unknown[] = [];
    function Host() {
      const [shown, setShown] = useState(true);
      const d = useDeviceSheets("Rooms", shown, "v|rooms-away", undefined, null, "/v/v/a/rooms");
      return createElement(
        MemoryRouter,
        null,
        createElement("div", null,
          createElement("button", { onClick: () => setShown((s) => !s) }, shown ? "Leave" : "Back"),
          createElement("div", { hidden: !shown },
            createElement("button", { onClick: () => void d.record(60).then((r) => got.push(r)) }, "Record"),
            d.ui,
          ),
          createElement(FootLine),
        ),
      );
    }
    render(createElement(Host));
    screen.getByText("Record").click();
    await waitFor(() => expect(screen.getByRole("timer").textContent).toContain("Recording"));
    await act(async () => { tickSecond("first"); await new Promise((r) => setTimeout(r, 450)); });
    // While on screen, FootLine does not duplicate the recorder bar
    expect(screen.queryByRole("complementary", { name: "Recording" })).toBeNull();

    // Navigate to another screen inside Parachute: recording stays live and docks in FootLine
    await act(async () => { screen.getByText("Leave").click(); await new Promise((r) => setTimeout(r, 50)); });
    const bar = await screen.findByRole("complementary", { name: "Recording" });
    expect(bar.textContent).toContain("Recording");
    expect(bar.textContent).toContain("Rooms");
    expect(stoppedTracks).toBe(0);

    // Pause and Resume directly from FootLine while away
    await act(async () => { bar.querySelector("button")!.click(); await new Promise((r) => setTimeout(r, 50)); });
    await waitFor(() => expect(bar.textContent).toContain("Paused"));
    await act(async () => {
      const resumeBtn = Array.from(bar.querySelectorAll("button")).find((b) => b.textContent === "Resume")!;
      resumeBtn.click();
      await new Promise((r) => setTimeout(r, 50));
    });
    await waitFor(() => expect(bar.textContent).toContain("Recording"));
    await act(async () => { tickSecond("second"); await new Promise((r) => setTimeout(r, 300)); });

    // Return to applet screen: FootLine hides, RecorderSheet is still Recording
    await act(async () => { screen.getByText("Back").click(); await new Promise((r) => setTimeout(r, 50)); });
    expect(screen.queryByRole("complementary", { name: "Recording" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Recording for Rooms" }).textContent).toContain("Recording");

    // Leave again and Send directly from FootLine
    await act(async () => { screen.getByText("Leave").click(); await new Promise((r) => setTimeout(r, 50)); });
    const bar2 = await screen.findByRole("complementary", { name: "Recording" });
    const sendBtn = Array.from(bar2.querySelectorAll("button")).find((b) => b.textContent === "Send")!;
    await act(async () => { sendBtn.click(); });
    await waitFor(() => expect(got).toHaveLength(1));
    expect(new TextDecoder().decode((got[0] as { bytes: ArrayBuffer }).bytes)).toBe("firstsecondtail");
    expect(stoppedTracks).toBe(1);
  });

  it("one that stops by itself while its screen is out of sight stays on the line, kept, with Send", async () => {
    const got: unknown[] = [];
    function Host() {
      const [shown, setShown] = useState(true);
      const d = useDeviceSheets("Rooms", shown, "v|rooms-max", undefined, null, "/v/v/a/rooms");
      return createElement(MemoryRouter, null,
        createElement("div", null,
          createElement("button", { onClick: () => setShown((s) => !s) }, shown ? "Leave" : "Back"),
          createElement("div", { hidden: !shown }, createElement("button", { onClick: () => void d.record(2).then((r) => got.push(r)) }, "Record"), d.ui),
          createElement(FootLine)));
    }
    render(createElement(Host));
    screen.getByText("Record").click();
    await waitFor(() => expect(screen.getByRole("timer").textContent).toContain("Recording"));
    await act(async () => { screen.getByText("Leave").click(); await new Promise((r) => setTimeout(r, 50)); });
    await screen.findByRole("complementary", { name: "Recording" });
    // the most the applet asked for is reached out of sight: it stops, and the line says it is kept, still with Send
    await act(async () => { tickSecond("one"); await new Promise((r) => setTimeout(r, 450)); tickSecond("two"); await new Promise((r) => setTimeout(r, 450)); });
    await waitFor(() => expect(screen.getByRole("complementary", { name: "Recording" }).textContent).toContain("Your recording is kept"));
    expect(stoppedTracks).toBe(1);
    const line = screen.getByRole("complementary", { name: "Recording" });
    await act(async () => { Array.from(line.querySelectorAll("button")).find((b) => b.textContent === "Send")!.click(); });
    await waitFor(() => expect(got).toHaveLength(1));
    expect(new TextDecoder().decode((got[0] as { bytes: ArrayBuffer }).bytes)).toBe("onetwotail");
    await waitFor(() => expect(screen.queryByRole("complementary", { name: "Recording" })).toBeNull());
  });
});
