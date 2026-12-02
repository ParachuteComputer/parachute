// Languages types a word Library wrote (T-557) in one batch (T-476). A batch update saves in order and can stop partway
// with those before saved: then what Languages shows of them is older, and it reads again (`stale`).
import { describe, expect, it } from "vitest";
import { L } from "./applet";

type Rec = { id: string; path: string; updatedAt: string; types?: string[]; fields?: Record<string, unknown> };
const word = (id: string) => ({ rec: { id, path: `Words/Sanskrit/${id}`, updatedAt: "1", types: [], fields: { at: "Texts/Gita 2.47" } } as Rec });
const err = (status?: number) => Object.assign(new Error("refused"), status ? { status } : {});

function hub(fail?: { at: string; status?: number }) {
  const saved: string[] = [];
  const save = (id: string) => { saved.push(id); return { id, path: `Words/Sanskrit/${id}`, updatedAt: `t${saved.length}` }; };
  return {
    saved,
    updateRecord: async (id: string) => save(id),
    updateRecords: async (cs: { id: string }[]) => cs.map((c) => { if (c.id === fail?.at) throw err(fail.status); return save(c.id); }),
  };
}

describe("typeWords", () => {
  it("types every untyped word in one batch and keeps each saved updatedAt; a typed or Languages-made word is left", async () => {
    const h = hub();
    const mine = { rec: { id: "m", path: "Words/Sanskrit/m", updatedAt: "1", types: [], fields: {} } };
    const done = { rec: { ...word("d").rec, types: ["word"] } };
    const r = await L.typeWords([word("a"), word("b"), mine, done] as never, h as never);
    expect(r.stale).toBe(false);
    expect(r.typed.map((w: { rec: { id: string; updatedAt?: string | null; types?: string[] | null } }) => [w.rec.id, w.rec.updatedAt, w.rec.types])).toEqual([["a", "t1", ["word"]], ["b", "t2", ["word"]]]);
    expect(h.saved).toEqual(["a", "b"]);
  });

  it("a batch that fails (409, a refusal, a failure, a timeout) or comes back short: stale, so Languages reads again", async () => {
    for (const status of [409, 403, 502, 429, undefined]) {
      const h = hub({ at: "b", status });
      const r = await L.typeWords([word("a"), word("b"), word("c")] as never, h as never);
      expect(h.saved).toEqual(["a"]);
      expect(r.stale).toBe(true);
    }
  });

  it("a batch that fails doesn't stop the ones after it (more than 500 words)", async () => {
    const ws = Array.from({ length: 1200 }, (_, i) => word(`w${i}`));
    const h = hub({ at: "w3", status: 409 });
    const r = await L.typeWords(ws as never, h as never);
    // the first 500 stopped at w3 (w0..w2 saved), the next 700 all typed
    expect(h.saved).toHaveLength(3 + 700);
    expect(r.typed).toHaveLength(700);
    expect(r.stale).toBe(true);
  });
});
