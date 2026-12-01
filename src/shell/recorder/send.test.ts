// A recording sent to a vault (send.ts): the hub is stood in for (it is the network's side); the order of what is
// asked of it, what is tried again, and what a second send skips are the real thing.
import { describe, expect, it } from "vitest";
import { pendingMark, sendRecording, type SendIo } from "./send";
import type { Rec, Sent } from "./types";

const rec = (parts: number, more: Partial<Rec> = {}): Rec => ({ id: "r1abcdefg", name: "Bee course", started: 1, seconds: parts * 600, parts, bytes: parts * 10, type: "audio/ogg", state: "done", ...more });
function hub(start = "# Bee course") {
  const h = {
    content: start, version: 1, puts: [] as string[], attached: [] as { path: string; index: number; transcribe: boolean }[], log: [] as string[], failPut: 0, failAttachAfter: false,
    io: null as unknown as SendIo,
  };
  h.io = {
    read: async () => ({ content: h.content, updatedAt: String(h.version) }),
    write: async (content, at) => { if (at !== String(h.version)) throw Object.assign(new Error("conflict"), { status: 409 }); h.content = content; h.version++; h.log.push("write"); },
    put: async (_bytes, name) => { if (h.failPut > 0) { h.failPut--; throw Object.assign(new Error("offline"), { status: 0 }); } h.puts.push(name); h.log.push(`put ${name}`); return { path: `2026/${name}` }; },
    attach: async (path, _type, transcribe, index) => { h.attached.push({ path, index, transcribe }); h.log.push(`attach ${index}`); if (h.failAttachAfter) { h.failAttachAfter = false; throw Object.assign(new Error("lost"), { status: 0 }); } },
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
    expect(h.content).toBe(`# Bee course\n\n${pendingMark(0)}\n\n${pendingMark(1)}\n\n${pendingMark(2)}`);
    expect(pendingMark(2)).toBe("_Transcript pending (part 3)._");
    expect(h.log).toEqual(["write", "put Bee course 01.ogg", "attach 0", "put Bee course 02.ogg", "attach 1", "put Bee course 03.ogg", "attach 2"]);
    expect(h.attached.every((a) => a.transcribe)).toBe(true);
    expect(sent).toMatchObject({ vault: "v", note: "n1", done: true, parts: ["2026/Bee course 01.ogg", "2026/Bee course 02.ogg", "2026/Bee course 03.ogg"] });
    // what landed is noted after every part, so a send cut off knows where it was
    expect(kept.map((s) => `${s.parts.length}${s.done ? "!" : ""}`)).toEqual(["1", "2", "3", "3!"]);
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
});
