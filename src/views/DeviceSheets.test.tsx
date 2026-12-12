import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { heldFor, useDeviceSheets } from "./DeviceSheets";
import { setRecorderBackend, sheetOf } from "../shell/recorder";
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
        start() { r.state = "recording"; }, pause() {}, resume() {},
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
  }, 12_000);
});

describe("PickSheet camera option (T-684 Phase 1)", () => {
  afterEach(() => { cleanup(); });
  it("sets capture=environment and defaults accept=image/* when camera is requested", async () => {
    function Sheet() {
      const d = useDeviceSheets("Journal", true, "kitchen|cam");
      return createElement("div", null, createElement("button", { onClick: () => void d.pick([], false, undefined, undefined, true) }, "Camera"), d.ui);
    }
    const { container } = render(createElement(Sheet));
    screen.getByText("Camera").click();
    await waitFor(() => expect(container.querySelector('input[type="file"]')).not.toBeNull());
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input.getAttribute("capture")).toBe("environment");
    expect(input.getAttribute("accept")).toBe("image/*");
    expect(screen.getByRole("button", { name: "Take a photo" })).toBeTruthy();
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
