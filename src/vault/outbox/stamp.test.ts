// One stamp for a queued create's last words (T-679 audit P0-3): what the applet is told, what the kept copy shows and
// what the sender matches are the same, once a change was laid on the create.
import { afterEach, describe, expect, it } from "vitest";
import { appletOutbox } from "./applet";
import { changeQueuedCreate, stopOutbox } from "./index";
import { createOutboxStore, memoryBackend } from "./store";
import { lastMark } from "./types";
import { mergeKeptWithOutbox } from "../kept/query";
import type { KeptFolder } from "../kept/types";
import type { VaultRecord } from "../store";

const REC = { key: "kitchen", issuer: "http://hub", vault: "kitchen", tokenEndpoint: "", clientId: "", accessToken: "t", scope: "", addedAt: "" } as VaultRecord;
afterEach(() => stopOutbox());

describe("a queued create's stamp", () => {
  it("moves with a change laid on it, the same for the applet, the kept copy and the sender", async () => {
    const store = createOutboxStore(memoryBackend());
    const ob = appletOutbox(REC, "kitchen\u0000soup", "Soup", store);
    const row = await ob.queue({ kind: "create", item: { path: "Notes/Soup.md", content: "one" } } as never, { create: ["Notes/"], update: ["Notes/"] });
    const made = store.all()[0]!;
    expect(ob.created(row.id)?.updatedAt).toBe(made.madeAt);
    const laid = await changeQueuedCreate(made, { body: "one and two" }, store);
    expect(laid).not.toBeNull();
    const folder = { vault: "kitchen", who: "http://hub", pathPrefix: "Notes/", state: "ready" } as unknown as KeptFolder;
    const kept = mergeKeptWithOutbox([], [folder], store.all()).find((n) => n.id === made.record)!;
    expect(lastMark(laid!)).not.toBe(made.madeAt);
    expect(ob.created(made.record)?.updatedAt).toBe(lastMark(laid!));
    expect(kept.updatedAt).toBe(lastMark(laid!));
  });
});
