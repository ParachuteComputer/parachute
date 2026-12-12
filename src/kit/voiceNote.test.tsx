// A voice note from the kit (screen.tsx voiceNote, useTranscripts): the app (globalThis.parachute) is stood in for; what
// the kit asks of it and what it shows are the real thing.
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useTranscripts, voiceNote } from "./screen";

afterEach(() => { delete (globalThis as { parachute?: unknown }).parachute; });

describe("a voice note", () => {
  it("is one file on its note, however long: a long one's parts aren't attached apart", async () => {
    const attached: { bytes: number; part?: number }[] = [];
    (globalThis as { parachute?: unknown }).parachute = { vault: {
      attach: async (_id: string, bytes: ArrayBuffer, _t: string, o?: { part?: number }) => { attached.push({ bytes: bytes.byteLength, part: o?.part }); },
      updateRecord: async () => {},
    } };
    let body = "";
    const parts = [new ArrayBuffer(3), new ArrayBuffer(2)];
    await voiceNote({ bytes: new ArrayBuffer(5), parts, type: "audio/webm", duration: 1500 }, async (b) => { body = b; return { id: "n1" }; });
    expect(body).toBe("_Transcript pending._");
    expect(attached).toEqual([{ bytes: 5, part: undefined }]);
  });

  it("while its words come, it says so, and shows the words so far without the places, leaving the rest as written", () => {
    const { result } = renderHook(() => useTranscripts(["Smoke first, then _Transcript pending (part 2)._ _Transcript pending (part 3)._"], () => {}));
    expect(result.current.say("Smoke first, then _Transcript pending (part 2)._")).toBe("Transcribing…");
    expect(result.current.say("Smoke first, then lift the lid.")).toBeNull();
    expect(result.current.strip("Smoke first, then _Transcript pending (part 2)._ _Transcript pending (part 3)._")).toBe("Smoke first, then");
    expect(result.current.strip("- a\n  - b\n\n_Transcript pending._")).toBe("- a\n  - b");
  });

  it("reads again a few times by itself, then stops and says it is stalled; Check again (again()) reads again by itself", async () => {
    let reads = 0;
    const { result } = renderHook(() => useTranscripts(["_Transcript pending._"], () => { reads++; }, { every: 5, times: 2 }));
    expect(result.current.stalled).toBe(false);
    await waitFor(() => expect(result.current.stalled).toBe(true));
    expect(reads).toBe(2);
    expect(result.current.say("_Transcript pending._")).toBe("No words yet: still transcribing, or this Parachute doesn't transcribe");
    act(() => result.current.again());
    expect(result.current.stalled).toBe(false);
    await waitFor(() => expect(reads).toBe(4));
    // nothing waiting: never stalled
    const done = renderHook(() => useTranscripts(["Words in."], () => {}, { every: 5, times: 0 }));
    expect(done.result.current.stalled).toBe(false);
  });

  it("skips _Transcript pending._ and transcribe: true when transcribe: false is passed", async () => {
    const calls: { transcribe?: boolean }[] = [];
    (globalThis as { parachute?: unknown }).parachute = {
      vault: {
        attach: async (_id: string, _bytes: ArrayBuffer, _t: string, o?: { transcribe?: boolean }) => {
          calls.push({ transcribe: o?.transcribe });
          return { transcribe: o?.transcribe === true };
        },
        updateRecord: async () => {},
      },
    };
    let body = "unset";
    await voiceNote(
      { bytes: new ArrayBuffer(5), type: "audio/webm", duration: 12 },
      async (b) => { body = b; return { id: "n2" }; },
      { transcribe: false },
    );
    expect(body).toBe("");
    expect(calls).toEqual([{ transcribe: false }]);
  });
});
