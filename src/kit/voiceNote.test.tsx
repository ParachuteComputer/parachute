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

  it("forwards diarize to vault.attach and vault.queueAttach when set and omits it when unset (T-701 A2)", async () => {
    const attachCalls: Record<string, unknown>[] = [];
    const queueCalls: Record<string, unknown>[] = [];
    (globalThis as { parachute?: unknown }).parachute = {
      vault: {
        attach: async (_id: string, _bytes: ArrayBuffer, _t: string, o?: Record<string, unknown>) => { attachCalls.push(o ?? {}); },
        queueAttach: async (_id: string, _bytes: ArrayBuffer, _t: string, o?: Record<string, unknown>) => { queueCalls.push(o ?? {}); },
        updateRecord: async () => {},
      },
    };
    const rec = { bytes: new ArrayBuffer(5), type: "audio/webm", duration: 12 };
    await voiceNote(rec, async () => ({ id: "n1" }));
    expect("diarize" in attachCalls[0]).toBe(false);
    await voiceNote(rec, async () => ({ id: "n2" }), { transcribe: true, diarize: true } as never);
    expect(attachCalls[1]).toEqual({ transcribe: true, diarize: true });
    await voiceNote(rec, async () => ({ id: "n3", waiting: true, queuedId: "q1" } as never), { transcribe: true, diarize: "auto" } as never);
    expect(queueCalls[0]).toEqual({ transcribe: true, diarize: "auto", after: ["q1"] });
  });
});

describe("a Record's speakers hint (T-701 A2)", () => {
  it("is read when the note is made, so a mode changed while it records is the one asked", async () => {
    const { render, fireEvent } = await import("@testing-library/react");
    const { createElement } = await import("react");
    const { Record } = await import("./screen");
    let finish: (r: unknown) => void = () => {};
    let given: { diarize?: unknown } = {};
    const attached: Record<string, unknown>[] = [];
    (globalThis as { parachute?: unknown }).parachute = {
      voice: { record: (o: { diarize?: unknown }) => { given = o; return new Promise((r) => { finish = r; }); } },
      vault: { attach: async (_id: string, _b: ArrayBuffer, _t: string, o?: Record<string, unknown>) => { attached.push(o ?? {}); }, updateRecord: async () => {} },
    };
    const note = async () => ({ id: "n1" });
    const view = render(createElement(Record, { note, onRecorded: () => {}, children: "Say it" }));
    fireEvent.click(view.getByRole("button", { name: "Record" }));
    // the person picks a mode that asks for speakers while it records
    view.rerender(createElement(Record, { note, diarize: true, onRecorded: () => {}, children: "Say it" }));
    // a long one: the app reads it as it makes the note
    expect((given.diarize as () => unknown)()).toBe(true);
    // a short one: attached here, with the hint as it is now
    await act(async () => { finish({ bytes: new ArrayBuffer(4), type: "audio/webm", duration: 2 }); });
    await waitFor(() => expect(attached).toEqual([{ transcribe: true, diarize: true }]));
  });
});
