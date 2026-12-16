// A recording sent to a vault (send.ts): the hub is stood in for (it is the network's side); the order of what is
// asked of it, what is tried again, and what a second send skips are the real thing.
import { describe, expect, it } from "vitest";
import { partAttachment, pendingMark, sendRecording, tidyRecording, unavailableMark, type SendIo } from "./send";
import type { Rec, Sent } from "./types";

const rec = (parts: number, more: Partial<Rec> = {}): Rec => ({ id: "r1abcdefg", name: "Bee course", started: 1, seconds: parts * 600, parts, bytes: parts * 10, type: "audio/ogg", state: "done", ...more });
function hub(start = "# Bee course") {
  const h = {
    content: start, version: 1, puts: [] as string[], attached: [] as { path: string; index: number | "one"; transcribe: boolean }[], log: [] as string[], failPut: 0, failAttachAfter: false,
    io: null as unknown as SendIo,
  };
  h.io = {
    read: async () => ({ content: h.content, updatedAt: String(h.version) }),
    write: async (content, at) => { if (at !== String(h.version)) throw Object.assign(new Error("conflict"), { status: 409 }); h.content = content; h.version++; h.log.push("write"); },
    put: async (_bytes, name) => { if (h.failPut > 0) { h.failPut--; throw Object.assign(new Error("offline"), { status: 0 }); } h.puts.push(name); h.log.push(`put ${name}`); return { path: `2026/${name}` }; },
    attach: async (path, _type, transcribe, index) => { h.attached.push({ path, index: index ?? -1, transcribe }); h.log.push(`attach ${index}`); if (h.failAttachAfter) { h.failAttachAfter = false; throw Object.assign(new Error("lost"), { status: 0 }); } },
    attached: async (path) => h.attached.some((a) => a.path === path),
    online: () => true, whenOnline: async () => {}, sleep: async () => {}, closed: () => false,
  };
  return h;
}
const part = async (n: number) => ({ bytes: new Uint8Array([n]).buffer, type: "audio/ogg" });

describe("a recording sent to a vault", () => {
  it("puts a place for every part's words in the note first, then sends each part with its number", async () => {
    const h = hub();
    const kept: Sent[] = [];
    const sent = await sendRecording(rec(3), { vault: "v", note: "n1", transcribe: true }, part, h.io, async (s) => { kept.push(s); });
    // one paragraph: the parts' words read as one transcript
    expect(h.content).toBe(`# Bee course\n\n${pendingMark(0)} ${pendingMark(1)} ${pendingMark(2)}`);
    expect(pendingMark(2)).toBe("_Transcript pending (part 3)._");
    expect(h.log).toEqual(["write", "put Bee course 01.ogg", "attach 0", "put Bee course 02.ogg", "attach 1", "put Bee course 03.ogg", "attach 2"]);
    expect(h.attached.every((a) => a.transcribe)).toBe(true);
    expect(sent).toMatchObject({ vault: "v", note: "n1", done: true, parts: ["2026/Bee course 01.ogg", "2026/Bee course 02.ogg", "2026/Bee course 03.ogg"] });
    // noted as it goes, so a send cut off anywhere knows where it was: the record before anything is written to it,
    // the places once written (m: never written again), each part once it is stored (s) and again once it is on the record
    expect(kept.map((s) => `${s.parts.length}${s.marked ? "m" : ""}${s.stored ? "s" : ""}${s.done ? "!" : ""}`)).toEqual(["0", "0m", "0ms", "1m", "1ms", "2m", "2ms", "3m", "3m!"]);
    expect(kept[0]).toMatchObject({ vault: "v", note: "n1", parts: [] });
  });

  it("cut off after two parts, sending again goes on from the third and writes no place twice", async () => {
    const h = hub();
    let last: Sent | null = null;
    let n = 0;
    const cut = async (i: number) => { if (++n > 2) throw new Error("the part can't be read"); return part(i); };
    await expect(sendRecording(rec(4), { vault: "v", note: "n1", transcribe: true }, cut, h.io, async (s) => { last = s; })).rejects.toThrow("can't be read");
    expect(last!.parts).toHaveLength(2);
    // the hub wrote the first part's words meanwhile
    h.content = h.content.replace(pendingMark(0), "Smoke first, then lift the lid."); h.version++;
    h.log.length = 0;
    const sent = await sendRecording(rec(4, { sent: last! }), { vault: "v", note: "n1", transcribe: true }, part, h.io, async () => {});
    expect(h.log).toEqual(["put Bee course 03.ogg", "attach 2", "put Bee course 04.ogg", "attach 3"]);
    expect(h.content.match(/part \d/g)).toEqual(["part 2", "part 3", "part 4"]);
    expect(sent.parts).toHaveLength(4);
    expect(sent.done).toBe(true);
  });

  it("a part that fails on the network is tried again; an attach whose answer was lost isn't made twice", async () => {
    const h = hub();
    h.failPut = 2;
    h.failAttachAfter = true;
    const sent = await sendRecording(rec(1), { vault: "v", note: "n1", transcribe: false }, part, h.io, async () => {});
    expect(h.puts).toEqual(["Bee course 01.ogg"]);
    expect(h.attached).toHaveLength(1);
    expect(sent.done).toBe(true);
    // no transcription asked: the note's words are left alone
    expect(h.content).toBe("# Bee course");
  });

  it("what was sent to another note isn't counted for this one; one still recording isn't sent", async () => {
    const h = hub();
    await sendRecording(rec(2, { sent: { vault: "v", note: "other", parts: ["x", "y"], transcribe: true, done: true } }), { vault: "v", note: "n1", transcribe: false }, part, h.io, async () => {});
    expect(h.attached.map((a) => a.index)).toEqual([0, 1]);
    await expect(sendRecording(rec(1, { state: "recording" }), { vault: "v", note: "n1", transcribe: false }, part, h.io, async () => {})).rejects.toThrow("still recording");
  });

  it("while it records, the parts that are whole go as they come, each place after the last; the rest once it stops", async () => {
    const h = hub("");
    const to = { vault: "v", note: "n1", transcribe: true };
    // ten minutes in: one part whole, the second being recorded
    let sent = await sendRecording(rec(2, { state: "recording" }), to, part, h.io, async () => {}, { upTo: 1 });
    expect(sent).toMatchObject({ done: false, parts: ["2026/Bee course 01.ogg"] });
    expect(h.content).toBe(pendingMark(0));
    // the hub writes the first part's words while it goes on
    h.content = "Smoke first, then"; h.version++;
    sent = await sendRecording(rec(3, { state: "recording", sent }), to, part, h.io, async () => {}, { upTo: 2 });
    expect(h.content).toBe(`Smoke first, then ${pendingMark(1)}`);
    // nothing new is whole: nothing is written or sent
    h.log.length = 0;
    sent = await sendRecording(rec(3, { state: "recording", sent }), to, part, h.io, async () => {}, { upTo: 2 });
    expect(h.log).toEqual([]);
    // stopped: the last part goes, and it is done
    sent = await sendRecording(rec(3, { sent }), to, part, h.io, async () => {});
    expect(h.log).toEqual(["write", "put Bee course 03.ogg", "attach 2"]);
    expect(h.content).toBe(`Smoke first, then ${pendingMark(1)} ${pendingMark(2)}`);
    expect(sent.done).toBe(true);
    expect(h.attached.map((a) => a.index)).toEqual([0, 1, 2]);
  });

  it("the app closed between a part reaching the record and that being noted: the next send neither sends it again nor asks for its words again", async () => {
    const h = hub(`# Bee course\n\nSmoke first.\n\nThen lift the lid.\n\n${pendingMark(2)}`);
    // parts 1 and 2 are on the record (their words written already); only part 1 was noted, part 2 as stored
    h.attached.push({ path: "2026/a.ogg", index: 0, transcribe: true }, { path: "2026/b.ogg", index: 1, transcribe: true });
    const before: Sent = { vault: "v", note: "n1", parts: ["2026/a.ogg"], stored: "2026/b.ogg", transcribe: true, done: false };
    const sent = await sendRecording(rec(3, { sent: before }), { vault: "v", note: "n1", transcribe: true }, part, h.io, async () => {});
    expect(h.log).toEqual(["put Bee course 03.ogg", "attach 2"]);
    expect(sent.parts).toEqual(["2026/a.ogg", "2026/b.ogg", "2026/Bee course 03.ogg"]);
    expect(h.content.match(/part \d/g)).toEqual(["part 3"]);
  });

  it("the app closed after a part was stored and before it reached the record: it is attached, not sent again", async () => {
    const h = hub(`# Bee course\n\n${pendingMark(0)}\n\n${pendingMark(1)}`);
    const before: Sent = { vault: "v", note: "n1", parts: [], stored: "2026/a.ogg", transcribe: true, done: false };
    const sent = await sendRecording(rec(2, { sent: before }), { vault: "v", note: "n1", transcribe: true }, part, h.io, async () => {});
    expect(h.log).toEqual(["attach 0", "put Bee course 02.ogg", "attach 1"]);
    expect(h.attached[0]).toMatchObject({ path: "2026/a.ogg", index: 0 });
    expect(sent.done).toBe(true);
  });

  it("which record it goes to is noted before anything is written there, so a send that fails at once still goes on with that record", async () => {
    const h = hub();
    h.io.write = async () => { throw Object.assign(new Error("refused"), { status: 403 }); };
    const kept: Sent[] = [];
    await expect(sendRecording(rec(2), { vault: "v", note: "n1", transcribe: true }, part, h.io, async (s) => { kept.push(s); })).rejects.toThrow("refused");
    expect(kept).toEqual([{ vault: "v", note: "n1", parts: [], transcribe: true, done: false }]);
    // and where the note can't be kept beside the recording at all, nothing is sent
    const h2 = hub();
    await expect(sendRecording(rec(1), { vault: "v", note: "n1", transcribe: false }, part, h2.io, async () => { throw new Error("the device is full"); })).rejects.toThrow("the device is full");
    expect(h2.log).toEqual([]);
  });

  it("stopped, the whole of it goes up as one file onto the record, no words asked of it; sent again, it isn't sent twice", async () => {
    const h = hub();
    const whole = async () => ({ bytes: new Uint8Array([9, 9]).buffer, type: "audio/ogg" });
    const kept: Sent[] = [];
    const sent = await sendRecording(rec(2), { vault: "v", note: "n1", transcribe: true }, part, h.io, async (s) => { kept.push(s); }, { whole });
    expect(h.log.slice(-2)).toEqual(["put Bee course.ogg", "attach null"]);
    expect(h.attached.at(-1)).toMatchObject({ path: "2026/Bee course.ogg", transcribe: false });
    expect(sent).toMatchObject({ done: true, whole: "2026/Bee course.ogg", wholeOn: true });
    // its path noted before it was attached, so a send cut off there attaches it without sending it again
    expect(kept.some((k) => k.whole && !k.wholeOn)).toBe(true);
    h.log.length = 0;
    await sendRecording(rec(2, { sent: { ...kept.find((k) => k.whole && !k.wholeOn)! } }), { vault: "v", note: "n1", transcribe: true }, part, h.io, async () => {}, { whole });
    expect(h.log).toEqual([]);
    // one part is the whole of it: nothing more goes up
    const h1 = hub();
    await sendRecording(rec(1), { vault: "v", note: "n1", transcribe: true }, part, h1.io, async () => {}, { whole });
    expect(h1.log).toEqual(["write", "put Bee course 01.ogg", "attach one"]);
  });

  it("a recording of one part goes as one file with the hub's plain place, no part number; a note made with the part's place gets the plain one (CI #396)", async () => {
    const h = hub();
    await sendRecording(rec(1), { vault: "v", note: "n1", transcribe: true }, part, h.io, async () => {});
    expect(h.content).toBe("# Bee course\n\n_Transcript pending._");
    expect(partAttachment("p", "audio/webm", true, "one")).toEqual({ path: "p", mimeType: "audio/webm", transcribe: true });
    // no words asked: said, so no hub guesses
    expect(partAttachment("p", "audio/webm", false, "one")).toEqual({ path: "p", mimeType: "audio/webm", transcribe: false });
    // another voice note's plain place still waiting on the record: this one gets its own beside it
    const h3 = hub("_Transcript pending._");
    await sendRecording(rec(1), { vault: "v", note: "n1", transcribe: true }, part, h3.io, async () => {});
    expect(h3.content).toBe("_Transcript pending._\n\n_Transcript pending._");
    const h2 = hub(pendingMark(0));
    let last: Sent | null = null;
    await sendRecording(rec(1), { vault: "v", note: "n1", transcribe: true }, part, h2.io, async (s) => { last = s; });
    expect(h2.content).toBe("_Transcript pending._");
    expect(last!.single).toBe(true);
    // sent again (its answer lost): still one file, no place written twice
    h2.log.length = 0;
    await sendRecording(rec(1, { sent: { ...last!, parts: [], done: false } }), { vault: "v", note: "n1", transcribe: true }, part, h2.io, async () => {});
    expect(h2.content).toBe("_Transcript pending._");
    expect(h2.log.filter((l) => l.startsWith("attach"))).toEqual(["attach one"]);
  });

  it("no whole file kept: the parts are the recording; one that can't be read just now fails the send, to be tried again", async () => {
    const h = hub();
    const sent = await sendRecording(rec(2), { vault: "v", note: "n1", transcribe: true }, part, h.io, async () => {}, { whole: async () => null });
    expect(sent).toMatchObject({ done: true });
    expect(sent.wholeOn).toBeUndefined();
    const h2 = hub();
    let last: Sent | null = null;
    await expect(sendRecording(rec(2), { vault: "v", note: "n1", transcribe: true }, part, h2.io, async (s) => { last = s; }, { whole: async () => { throw new Error("unreadable"); } })).rejects.toThrow("unreadable");
    expect(last!.done).toBe(false);
    expect(h2.attached.map((a) => a.index)).toEqual([0, 1]);
  });

  it("the parts come off the record once all their words are in; the one file stays", async () => {
    let settle = () => {};
    let words = "Smoke first, then lift the lid.";
    const asked: string[][] = [], gone: string[] = [];
    const io = {
      settled: (marks: string[]) => { asked.push(marks); return new Promise<string>((r) => { settle = () => r(words); }); },
      list: async () => [{ id: "a1", path: "p1" }, { id: "a2", path: "p2" }, { id: "w", path: "whole" }, { id: "x", path: "a picture" }],
      detach: async (id: string) => { gone.push(id); },
    };
    const done = tidyRecording(io, { parts: ["p1", "p2"], whole: "whole", wholeOn: true });
    await Promise.resolve();
    expect(asked).toEqual([[pendingMark(0), pendingMark(1)]]);
    expect(gone).toEqual([]);
    settle();
    await done;
    expect(gone).toEqual(["a1", "a2"]);
    // a part whose words couldn't be made stays on the record, for the hub's retry
    gone.length = 0;
    words = `Smoke first, ${unavailableMark(1)}`;
    const again = tidyRecording(io, { parts: ["p1", "p2"], whole: "whole", wholeOn: true });
    await Promise.resolve();
    settle();
    await again;
    expect(gone).toEqual(["a1"]);
    // no one file on the record: the parts stay
    gone.length = 0;
    await tidyRecording(io, { parts: ["p1"], whole: "whole", wholeOn: false });
    expect(gone).toEqual([]);
  });

  it("carries diarize on every part and never on the archival whole (T-701 A2)", async () => {
    const calls: { path: string; transcribe: boolean; index: number | "one" | null; diarize?: boolean | "auto" }[] = [];
    const h = hub();
    const baseAttach = h.io.attach;
    h.io.attach = async (path, type, transcribe, index, diarize) => {
      calls.push({ path, transcribe, index, diarize });
      await baseAttach(path, type, transcribe, index, diarize);
    };
    const whole = async () => ({ bytes: new Uint8Array([9, 9]).buffer, type: "audio/ogg" });
    const sent = await sendRecording(rec(2), { vault: "v", note: "n1", transcribe: true, diarize: "auto" }, part, h.io, async () => {}, { whole });
    expect(sent.diarize).toBe("auto");
    expect(calls).toEqual([
      { path: "2026/Bee course 01.ogg", transcribe: true, index: 0, diarize: "auto" },
      { path: "2026/Bee course 02.ogg", transcribe: true, index: 1, diarize: "auto" },
      { path: "2026/Bee course.ogg", transcribe: false, index: null, diarize: undefined },
    ]);

    // no words asked (a hub that can't transcribe): the parts still carry the hint, the whole never does
    calls.length = 0;
    const h2 = hub();
    h2.io.attach = async (path, _type, transcribe, index, diarize) => { calls.push({ path, transcribe, index, diarize }); };
    await sendRecording(rec(2), { vault: "v", note: "n1", transcribe: false, diarize: true }, part, h2.io, async () => {}, { whole });
    expect(calls.map((c) => c.diarize)).toEqual([true, true, undefined]);
  });
  it("never puts back a part's place once it was written: words the hub wrote there, or the person's edit, stay (P1-5)", async () => {
    // a first send wrote every part's place and attached part 1, then was cut off; the hub wrote part 1's words since,
    // and the device's note of the send is from before part 1 was counted (a note that couldn't be kept, a restart)
    const h = hub(`# Bee course\n\nSmoke first, then lift the lid. ${pendingMark(1)} ${pendingMark(2)}`);
    const was: Sent = { vault: "v", note: "n1", parts: [], marked: 3, transcribe: true, done: false };
    await sendRecording(rec(3, { sent: was }), { vault: "v", note: "n1", transcribe: true }, part, h.io, async () => {});
    expect(h.content).not.toContain(pendingMark(0));
    expect(h.content).toContain("Smoke first, then lift the lid.");
  });

  it("a part's place is written once: a later pass while it records adds only the new parts' places", async () => {
    const h = hub();
    let last: Sent | null = null;
    await sendRecording(rec(3, { state: "recording" }), { vault: "v", note: "n1", transcribe: true }, part, h.io, async (s) => { last = s; }, { upTo: 1 });
    expect(last!.marked).toBe(1);
    // the hub filled part 1, then the person took out its words and the place both (an edit): not put back
    h.content = "# Bee course"; h.version++;
    await sendRecording(rec(3, { state: "recording", sent: last! }), { vault: "v", note: "n1", transcribe: true }, part, h.io, async (s) => { last = s; }, { upTo: 2 });
    expect(h.content).toBe(`# Bee course ${pendingMark(1)}`);
    expect(last!.marked).toBe(2);
  });

  it("asked for speakers, each part's place starts a paragraph of its own: one part's turns never run into the last sentence (P2-3)", async () => {
    const h = hub();
    await sendRecording(rec(3), { vault: "v", note: "n1", transcribe: true, diarize: "auto" }, part, h.io, async () => {});
    expect(h.content).toBe(`# Bee course\n\n${pendingMark(0)}\n\n${pendingMark(1)}\n\n${pendingMark(2)}`);
  });
});

describe("wholeOnly: single stitched file when hub supports long_audio (T-701)", () => {
  it("multi-part finished recording calls whole() once, uploads 1 file, attaches with no segment_index + transcribe + diarize, writes plain marker, sets single+done", async () => {
    const h = hub();
    const attachCalls: { path: string; type: string; transcribe: boolean; index: number | "one" | null; diarize?: boolean | "auto" }[] = [];
    const baseAttach = h.io.attach;
    h.io.attach = async (path, type, transcribe, index, diarize) => {
      attachCalls.push({ path, type, transcribe, index, diarize });
      await baseAttach(path, type, transcribe, index, diarize);
    };
    let wholeCalls = 0;
    let partCalls = 0;
    const whole = async () => { wholeCalls++; return { bytes: new Uint8Array([9, 8, 7]).buffer, type: "audio/ogg" }; };
    const countedPart = async (n: number) => { partCalls++; return part(n); };
    const kept: Sent[] = [];

    const sent = await sendRecording(
      rec(12),
      { vault: "v", note: "n1", transcribe: true, diarize: "auto" },
      countedPart,
      h.io,
      async (s) => { kept.push(s); },
      { whole, wholeOnly: true },
    );

    expect(wholeCalls).toBe(1);
    expect(partCalls).toBe(0);
    expect(h.puts).toEqual(["Bee course.ogg"]);
    expect(h.content).toBe("# Bee course\n\n_Transcript pending._");
    expect(h.content).not.toMatch(/part \d/);
    expect(attachCalls).toEqual([
      { path: "2026/Bee course.ogg", type: "audio/ogg", transcribe: true, index: "one", diarize: "auto" },
    ]);
    expect(partAttachment("2026/Bee course.ogg", "audio/ogg", true, "one", "auto")).toEqual({
      path: "2026/Bee course.ogg",
      mimeType: "audio/ogg",
      transcribe: true,
      transcription: { diarize: "auto" },
    });
    expect(sent).toMatchObject({
      vault: "v",
      note: "n1",
      parts: ["2026/Bee course.ogg"],
      single: true,
      of: 12,
      done: true,
      diarize: "auto",
    });
    expect(sent.whole).toBeUndefined();
    expect(sent.wholeOn).toBeUndefined();
    // persisted stored path before attach so crash recovery never uploads twice
    expect(kept.some((k) => k.single === true && k.stored === "2026/Bee course.ogg")).toBe(true);
  });

  it("crash/resume between put() and attach() reuses stored and does not upload or write markers twice", async () => {
    const h = hub("# Bee course\n\n_Transcript pending._");
    const before: Sent = {
      vault: "v",
      note: "n1",
      parts: [],
      transcribe: true,
      diarize: true,
      single: true,
      of: 12,
      marked: 1,
      stored: "2026/Bee course.ogg",
      done: false,
    };
    let wholeCalls = 0;
    const sent = await sendRecording(
      rec(12, { sent: before }),
      { vault: "v", note: "n1", transcribe: true, diarize: true },
      part,
      h.io,
      async () => {},
      { whole: async () => { wholeCalls++; return { bytes: new Uint8Array([9]).buffer, type: "audio/ogg" }; }, wholeOnly: true },
    );
    expect(wholeCalls).toBe(0);
    expect(h.puts).toEqual([]);
    expect(h.log).toEqual(["attach one"]);
    expect(h.attached).toEqual([{ path: "2026/Bee course.ogg", index: "one", transcribe: true }]);
    expect(h.content).toBe("# Bee course\n\n_Transcript pending._");
    expect(sent).toMatchObject({ single: true, done: true, parts: ["2026/Bee course.ogg"] });

    // also idempotent if attach already succeeded on the hub before crash
    h.log.length = 0;
    const sent2 = await sendRecording(
      rec(12, { sent: before }),
      { vault: "v", note: "n1", transcribe: true, diarize: true },
      part,
      h.io,
      async () => {},
      { whole: async () => { wholeCalls++; return { bytes: new Uint8Array([9]).buffer, type: "audio/ogg" }; }, wholeOnly: true },
    );
    expect(wholeCalls).toBe(0);
    expect(h.log).toEqual([]);
    expect(h.attached).toHaveLength(1);
    expect(sent2).toMatchObject({ single: true, done: true, parts: ["2026/Bee course.ogg"] });
  });

  it("falls back to part-by-part when whole() returns null or when parts were already uploaded", async () => {
    // whole() returns null (e.g. older browser recording without WHOLE spool)
    const h1 = hub();
    const s1 = await sendRecording(
      rec(3),
      { vault: "v", note: "n1", transcribe: true },
      part,
      h1.io,
      async () => {},
      { whole: async () => null, wholeOnly: true },
    );
    expect(h1.content).toBe(`# Bee course\n\n${pendingMark(0)} ${pendingMark(1)} ${pendingMark(2)}`);
    expect(h1.attached.map((a) => a.index)).toEqual([0, 1, 2]);
    expect(s1.single).toBeUndefined();
    expect(s1.done).toBe(true);

    // parts were already uploaded mid-recording (was.parts.length > 0)
    const h2 = hub(`# Bee course\n\n${pendingMark(0)}`);
    const was: Sent = { vault: "v", note: "n1", parts: ["2026/Bee course 01.ogg"], marked: 1, transcribe: true, done: false };
    const whole = async () => ({ bytes: new Uint8Array([9, 9]).buffer, type: "audio/ogg" });
    const s2 = await sendRecording(
      rec(3, { sent: was }),
      { vault: "v", note: "n1", transcribe: true },
      part,
      h2.io,
      async () => {},
      { whole, wholeOnly: true },
    );
    expect(h2.attached.map((a) => a.index)).toEqual([1, 2, -1]);
    expect(s2.single).toBeUndefined();
    expect(s2.wholeOn).toBe(true);
    expect(s2.done).toBe(true);
  });

  it("a one-part recording goes as it always did: its own part, whole() not read", async () => {
    const h = hub();
    let wholeCalls = 0;
    const sent = await sendRecording(rec(1), { vault: "v", note: "n1", transcribe: true }, part, h.io, async () => {},
      { whole: async () => { wholeCalls++; throw new Error("It is still recording."); }, wholeOnly: true });
    expect(wholeCalls).toBe(0);
    expect(h.log).toEqual(["write", "put Bee course 01.ogg", "attach one"]);
    expect(sent).toMatchObject({ single: true, done: true });
    expect(sent.of).toBeUndefined();
  });

  it("a send that began part by part goes on part by part while it records", async () => {
    const h = hub(`# Bee course\n\n${pendingMark(0)}`);
    const was: Sent = { vault: "v", note: "n1", parts: ["2026/Bee course 01.ogg"], marked: 1, transcribe: true, done: false };
    const sent = await sendRecording(rec(3, { state: "recording", sent: was }), { vault: "v", note: "n1", transcribe: true }, part, h.io, async () => {}, { upTo: 2, wholeOnly: true });
    expect(h.log).toEqual(["write", "put Bee course 02.ogg", "attach 1"]);
    expect(sent.parts).toHaveLength(2);
  });

  it("while it records, nothing goes and the note is left as made; the record is noted, and Stop sends one file", async () => {
    const h = hub(`# Bee course\n\n${pendingMark(0)}`);
    let wholeCalls = 0;
    let partCalls = 0;
    let asked = 0;
    let last: Sent | null = null;
    const whole = async () => { wholeCalls++; return { bytes: new Uint8Array([1]).buffer, type: "audio/ogg" }; };
    const countedPart = async (n: number) => { partCalls++; return part(n); };
    for (const upTo of [1, 2]) {
      const sent = await sendRecording(rec(3, { state: "recording", ...(last ? { sent: last } : {}) }), { vault: "v", note: "n1", transcribe: true }, countedPart, h.io,
        async (s) => { last = s; }, { whole, upTo, wholeOnly: async () => { asked++; return true; } });
      expect(sent).toMatchObject({ vault: "v", note: "n1", done: false, parts: [], stitch: true });
    }
    expect(h.log).toEqual([]);
    // (asked once: a planned stitched send goes on without asking again)
    expect(asked).toBe(1);
    expect(wholeCalls + partCalls).toBe(0);
    // stopped (and sent with no word of the hub's: the plan holds), the one file goes into the note's first place
    const done = await sendRecording(rec(3, { sent: last! }), { vault: "v", note: "n1", transcribe: true }, countedPart, h.io, async () => {}, { whole });
    expect(h.log).toEqual(["put Bee course.ogg", "write", "attach one"]);
    expect(h.content).toBe("# Bee course\n\n_Transcript pending._");
    expect(done).toMatchObject({ single: true, of: 3, done: true, marked: 1 });
    expect(partCalls).toBe(0);
  });

  it("planned as one file but none to be had on Stop, or the hub refuses one that size (413): part by part, the note's first place kept", async () => {
    for (const how of ["none", "too big"] as const) {
      const h = hub(`# Bee course\n\n${pendingMark(0)}`);
      const planned: Sent = { vault: "v", note: "n1", parts: [], transcribe: true, stitch: true, done: false };
      let puts = 0;
      const put = h.io.put;
      h.io.put = async (b, name, type) => { if (how === "too big" && ++puts === 1) throw Object.assign(new Error("too large"), { status: 413 }); return put(b, name, type); };
      const sent = await sendRecording(rec(3, { sent: planned }), { vault: "v", note: "n1", transcribe: true }, part, h.io, async () => {},
        { whole: async () => (how === "none" ? null : { bytes: new Uint8Array([7]).buffer, type: "audio/ogg" }), wholeOnly: true });
      expect(h.content).toBe(`# Bee course\n\n${pendingMark(0)} ${pendingMark(1)} ${pendingMark(2)}`);
      expect(h.attached.filter((a) => a.transcribe).map((a) => a.index)).toEqual([0, 1, 2]);
      expect(sent.of).toBeUndefined();
      expect(sent.done).toBe(true);
    }
  });

  it("a one-part send cut off before its place is no plan to stitch: grown since, the hub is asked", async () => {
    const h = hub();
    const before: Sent = { vault: "v", note: "n1", parts: [], transcribe: true, single: true, done: false };
    let asked = 0;
    await sendRecording(rec(3, { sent: before }), { vault: "v", note: "n1", transcribe: true }, part, h.io, async () => {},
      { whole: async () => ({ bytes: new Uint8Array([7]).buffer, type: "audio/ogg" }), wholeOnly: async () => { asked++; return false; } });
    expect(asked).toBe(1);
    expect(h.attached.filter((a) => a.transcribe).map((a) => a.index)).toEqual([0, 1, 2]);
  });

  it("a hub that refuses the stitched file as too large another way (400, 415): part by part, never stuck", async () => {
    for (const status of [400, 415]) {
      const h = hub();
      const put = h.io.put;
      h.io.put = async (b, name, type) => { if (name === "Bee course.ogg") throw Object.assign(new Error("file too large"), { status }); return put(b, name, type); };
      const sent = await sendRecording(rec(2), { vault: "v", note: "n1", transcribe: true }, part, h.io, async () => {},
        { whole: async () => ({ bytes: new Uint8Array([7]).buffer, type: "audio/ogg" }), wholeOnly: true });
      expect(h.attached.map((a) => a.index)).toEqual([0, 1]);
      expect(sent).toMatchObject({ done: true, stitch: false });
    }
  });

  it("every part on the record, the archival whole refused (422): done, the parts are the recording", async () => {
    const h = hub();
    const put = h.io.put;
    h.io.put = async (b, name, type) => { if (name === "Bee course.ogg") throw Object.assign(new Error("unprocessable"), { status: 422 }); return put(b, name, type); };
    const sent = await sendRecording(rec(2), { vault: "v", note: "n1", transcribe: true }, part, h.io, async () => {}, { whole: async () => ({ bytes: new Uint8Array([7]).buffer, type: "audio/ogg" }) });
    expect(sent).toMatchObject({ done: true });
    expect(sent.wholeOn).toBeUndefined();
  });

  it("a stitched file refused other than for its size (401, 403, 404, 409) isn't taken as too big: the send fails, to be tried again", async () => {
    for (const status of [401, 403, 404, 409]) {
      const h = hub();
      h.io.put = async () => { throw Object.assign(new Error("no"), { status }); };
      let last: Sent | null = null;
      await expect(sendRecording(rec(2), { vault: "v", note: "n1", transcribe: true }, part, h.io, async (s) => { last = s; },
        { whole: async () => ({ bytes: new Uint8Array([7]).buffer, type: "audio/ogg" }), wholeOnly: true, patient: false })).rejects.toThrow();
      expect((last as Sent | null)?.stitch).toBeUndefined();
      expect(h.attached).toEqual([]);
    }
  });

  it("refused for its size (413), the stitched file isn't sent a second time as the archival whole", async () => {
    const h = hub();
    const put = h.io.put;
    h.io.put = async (b, name, type) => { if (name === "Bee course.ogg") { h.log.push("413"); throw Object.assign(new Error("too large"), { status: 413 }); } return put(b, name, type); };
    const sent = await sendRecording(rec(2), { vault: "v", note: "n1", transcribe: true }, part, h.io, async () => {},
      { whole: async () => ({ bytes: new Uint8Array([7]).buffer, type: "audio/ogg" }), wholeOnly: true });
    expect(h.log.filter((l) => l === "413")).toHaveLength(1);
    expect(sent).toMatchObject({ done: true });
    expect(sent.wholeOn).toBeUndefined();
  });

  it("stitched and sent, then more parts turned up (recovered late): sent again whole, never marked done short", async () => {
    const h = hub("# Bee course\n\nFirst words.");
    h.attached.push({ path: "2026/Bee course.ogg", index: "one", transcribe: true });
    const before: Sent = { vault: "v", note: "n1", parts: ["2026/Bee course.ogg"], transcribe: true, single: true, of: 2, marked: 1, done: true };
    let wholeCalls = 0;
    const sent = await sendRecording(rec(3, { sent: before }), { vault: "v", note: "n1", transcribe: true }, part, h.io, async () => {},
      { whole: async () => { wholeCalls++; return { bytes: new Uint8Array([7]).buffer, type: "audio/ogg" }; }, wholeOnly: true });
    expect(wholeCalls).toBe(1);
    expect(h.content).toBe("# Bee course\n\nFirst words.\n\n_Transcript pending._");
    expect(h.log).toEqual(["put Bee course.ogg", "write", "attach one"]);
    expect(sent).toMatchObject({ single: true, of: 3, done: true });
  });

  it("going on from a stored stitched file whose place was written but not noted: no second place", async () => {
    const h = hub("# Bee course\n\n_Transcript pending._");
    const before: Sent = { vault: "v", note: "n1", parts: [], transcribe: true, single: true, of: 3, stored: "2026/Bee course.ogg", done: false };
    const sent = await sendRecording(rec(3, { sent: before }), { vault: "v", note: "n1", transcribe: true }, part, h.io, async () => {}, { wholeOnly: true });
    expect(h.content).toBe("# Bee course\n\n_Transcript pending._");
    expect(h.log).toEqual(["attach one"]);
    expect(sent).toMatchObject({ done: true, marked: 1 });
  });

  it("a hub that refused the stitched file for its size is remembered: a send cut off after it doesn't send it again", async () => {
    const h = hub();
    const put = h.io.put;
    let n = 0;
    h.io.put = async (b, name, type) => {
      if (name === "Bee course.ogg") { h.log.push("413"); throw Object.assign(new Error("too large"), { status: 413 }); }
      if (++n === 2) throw Object.assign(new Error("can't be read"), { status: 400 });
      return put(b, name, type);
    };
    let last: Sent | null = null;
    const opts = { whole: async () => ({ bytes: new Uint8Array([7]).buffer, type: "audio/ogg" }), wholeOnly: true };
    await expect(sendRecording(rec(3), { vault: "v", note: "n1", transcribe: true }, part, h.io, async (s) => { last = s; }, opts)).rejects.toThrow();
    expect(last!.stitch).toBe(false);
    const sent = await sendRecording(rec(3, { sent: last! }), { vault: "v", note: "n1", transcribe: true }, part, h.io, async () => {}, opts);
    expect(h.log.filter((l) => l === "413")).toHaveLength(1);
    expect(sent).toMatchObject({ done: true, stitch: false });
  });
});
