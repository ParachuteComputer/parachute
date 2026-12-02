// A voice note from the kit (screen.tsx voiceNote, useTranscripts): the app (globalThis.parachute) is stood in for; what
// the kit asks of it and what it shows are the real thing.
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useTranscripts, voiceNote } from "./screen";

afterEach(() => { delete (globalThis as { parachute?: unknown }).parachute; });

describe("a voice note", () => {
  it("a long one (in parts) gets a place for each part's words on one line, and every part attached with its number", async () => {
    const attached: { bytes: number; part?: number }[] = [];
    (globalThis as { parachute?: unknown }).parachute = { vault: {
      attach: async (_id: string, bytes: ArrayBuffer, _t: string, o?: { part?: number }) => { attached.push({ bytes: bytes.byteLength, part: o?.part }); },
      updateRecord: async () => {},
    } };
    let body = "";
    const parts = [new ArrayBuffer(3), new ArrayBuffer(2), new ArrayBuffer(1)];
    await voiceNote({ bytes: parts[0], parts, type: "audio/webm", duration: 1500 }, async (b) => { body = b; return { id: "n1" }; });
    expect(body).toBe("_Transcript pending (part 1)._ _Transcript pending (part 2)._ _Transcript pending (part 3)._");
    expect(attached).toEqual([{ bytes: 3, part: 0 }, { bytes: 2, part: 1 }, { bytes: 1, part: 2 }]);
    // one part: as ever, the bare place and no number
    attached.length = 0;
    await voiceNote({ bytes: parts[0], type: "audio/webm", duration: 30 }, async (b) => { body = b; return { id: "n2" }; });
    expect(body).toBe("_Transcript pending._");
    expect(attached).toEqual([{ bytes: 3, part: undefined }]);
  });

  it("while its words come, it says so, and shows the words so far without the places, leaving the rest as written", () => {
    const { result } = renderHook(() => useTranscripts(["Smoke first, then _Transcript pending (part 2)._ _Transcript pending (part 3)._"], () => {}));
    expect(result.current.say("Smoke first, then _Transcript pending (part 2)._")).toBe("Transcribing…");
    expect(result.current.say("Smoke first, then lift the lid.")).toBeNull();
    expect(result.current.strip("Smoke first, then _Transcript pending (part 2)._ _Transcript pending (part 3)._")).toBe("Smoke first, then");
    expect(result.current.strip("- a\n  - b\n\n_Transcript pending._")).toBe("- a\n  - b");
  });
});
