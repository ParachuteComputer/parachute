// @vitest-environment node
// The record's side of a tidy (tidy.ts tidyIo): the vault's client is stood in for; what is asked of it is the real
// thing.
import { describe, expect, it } from "vitest";
import type { VaultClient } from "@openparachute/surface-client";
import { tidyIo } from "./tidy";

type Handlers = { onSnapshot?: (ns: unknown[]) => void; onUpsert?: (n: unknown) => void; onRemove?: (id: string) => void };
function client(body: string, answer: (h: Handlers) => void) {
  let offs = 0, subs = 0;
  const c = {
    getNote: async () => ({ id: "n1", path: "Journal/a", content: body }),
    subscribe: (_q: unknown, h: Handlers) => { subs++; answer(h); return () => { offs++; }; },
  } as unknown as VaultClient;
  return { c, offs: () => offs, subs: () => subs };
}

describe("waiting for a recording's words", () => {
  it("lets the live query go even when its first answer comes inside subscribe itself", async () => {
    const k = client("_Transcript pending (part 1)._", (h) => h.onSnapshot?.([{ id: "n1", content: "Smoke first." }]));
    await expect(tidyIo(k.c, "n1").settled(["_Transcript pending (part 1)._"])).resolves.toBe("Smoke first.");
    expect(k.offs()).toBe(1);
  });

  it("asks nothing live when the words are in already; waits for the change that brings them otherwise", async () => {
    const done = client("Smoke first.", () => {});
    await expect(tidyIo(done.c, "n1").settled(["_Transcript pending (part 1)._"])).resolves.toBe("Smoke first.");
    expect(done.subs()).toBe(0);
    let later: Handlers = {};
    const k = client("_Transcript pending (part 1)._", (h) => { later = h; });
    const p = tidyIo(k.c, "n1").settled(["_Transcript pending (part 1)._"]);
    await new Promise((r) => setTimeout(r, 0));
    later.onUpsert?.({ id: "other", content: "x" });
    later.onUpsert?.({ id: "n1", content: "still _Transcript pending (part 1)._" });
    later.onUpsert?.({ id: "n1", content: "Smoke first." });
    await expect(p).resolves.toBe("Smoke first.");
    expect(k.offs()).toBe(1);
  });
});
