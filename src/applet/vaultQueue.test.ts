// vault.queue (T-679 Phase 1): an applet's write kept on this device until its vault can be reached, judged now against
// its card as a direct write would be, kept on disk before it answers, and its own new record read back at once. The
// module, the router and the applet's view of the outbox are the real ones; only the vault's reads and the disk are in
// memory.
import { describe, expect, it } from "vitest";
import { createRouter } from "./router";
import { createVaultModule, type VaultDeps, type VaultNote } from "./modules/vault";
import { appletOutbox } from "../vault/outbox/applet";
import { createOutboxStore, memoryBackend } from "../vault/outbox/store";
import { stopOutbox } from "../vault/outbox/index";
import type { VaultRecord } from "../vault/store";

const REC = { key: "kitchen", issuer: "http://127.0.0.1:1", vault: "kitchen", accessToken: "t", scope: "vault:kitchen:write" } as VaultRecord;
const SUBJECT = "kitchen\u0000note-applet";
const AT = "2026-12-10T09:00:00.000Z";
const notes: Record<string, VaultNote> = {
  r1: { id: "r1", path: "Recipes/Soup", content: "Leeks.", tags: [], metadata: {}, updatedAt: AT, body_rev: "abcd" },
  own: { id: "own", path: "Parachute/Settings/Soup", content: "", tags: ["parachute-settings"], metadata: {}, updatedAt: AT },
};
const deps: VaultDeps = {
  listPaths: async () => [],
  getNote: async (ref) => { const n = notes[ref]; if (!n) throw new Error("not found"); return n; },
  search: async () => [],
  create: async () => { throw new Error("offline"); },
  save: async () => { throw new Error("offline"); },
};
const ctx = { charge() {}, closed: () => false };
// an ArrayBuffer of this realm (the test's TextEncoder may hand one of another)
const bytes = (o: unknown) => { const e = new TextEncoder().encode(JSON.stringify(o)); const b = new ArrayBuffer(e.length); new Uint8Array(b).set(e); return b; };
const GRANT = { "vault.read": ["Recipes/"], "vault.create": ["Recipes/"], "vault.update": ["Recipes/"] };

function setup() {
  stopOutbox();
  const backend = memoryBackend();
  const store = createOutboxStore(backend);
  const events: { event: string; data: unknown }[] = [];
  const mod = createVaultModule(deps, { opens: [{ type: "recipe", path: "Recipes/" }], emit: (event, data) => events.push({ event, data }), outbox: appletOutbox(REC, SUBJECT, "Soup", store) });
  const router = createRouter([mod]);
  const queue = (record: unknown, grant: Record<string, string[]> = GRANT, after?: string[]) => router.call("vault", "queue", { bytes: bytes(after ? { record, after } : { record }) }, grant, ctx);
  return { store, backend, router, queue, events, mod };
}

describe("vault.queue", () => {
  it("keeps a new record on disk with the device's ULID and its card's type, then answers; getRecord reads it back at once", async () => {
    const s = setup();
    const r = await s.queue({ path: "Recipes/Leek soup", body: "Leeks, slowly.", fields: { serves: 2 } }) as { id: string; path: string; waiting: boolean };
    expect(r.waiting).toBe(true);
    expect(r.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    const kept = [...s.backend.items.values()];
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ record: r.id, kind: "create", state: "waiting", subject: { kind: "applet", subject: SUBJECT, create: ["Recipes/"] }, payload: { path: "Recipes/Leek soup", body: "Leeks, slowly.", types: ["recipe"], fields: { serves: 2 } } });
    const got = await s.router.call("vault", "fetch", { method: "GET", path: `/api/notes/${r.id}`, headers: {}, body: null }, GRANT, ctx) as { status: number; body: string };
    expect(got.status).toBe(200);
    expect(JSON.parse(got.body)).toMatchObject({ id: r.id, path: "Recipes/Leek soup", content: "Leeks, slowly." });
    const listed = await s.router.call("vault", "queued", {}, GRANT, ctx) as { id: string; state: string }[];
    expect(listed).toEqual([expect.objectContaining({ record: r.id, state: "waiting" })]);
    expect(s.events.some((e) => e.event === "vault.queued")).toBe(true);
  });

  it("never takes an id from the applet, and holds a new record to its folders and the names its card gives", async () => {
    const s = setup();
    await expect(s.queue({ path: "Recipes/A", body: "x", id_: "01JF0000000000000000000000" })).rejects.toThrow();
    await expect(s.queue({ path: "Journal/A", body: "x" })).rejects.toMatchObject({ code: "out_of_scope" });
    await expect(s.queue({ path: "Recipes/A", body: "x", tags: ["parachute-settings"] })).rejects.toMatchObject({ code: "not_granted" });
    await expect(s.queue({ path: "Recipes/A", body: "x" }, { "vault.read": ["Recipes/"] })).rejects.toMatchObject({ code: "not_granted" });
    expect(s.backend.items.size).toBe(0);
  });

  it("a change: only to a record it may change, read on this device, laid on the version it read", async () => {
    const s = setup();
    const r = await s.queue({ id: "r1", body: "Leeks and thyme.", if_updated_at: AT }) as { id: string };
    expect(r.id).toBe("r1");
    const item = [...s.backend.items.values()][0];
    expect(item).toMatchObject({ kind: "change", record: "r1", payload: { body: "Leeks and thyme.", path: "Recipes/Soup", base: { updatedAt: AT, bodyRev: "abcd" } } });
    // the app's own record, a record it hasn't read, and a change with no grant to change
    await expect(s.queue({ id: "own", fields: { a: 1 } }, { ...GRANT, "vault.read": ["Recipes/", "Parachute/"], "vault.update": ["Recipes/", "Parachute/"] })).rejects.toMatchObject({ code: "out_of_scope" });
    await expect(s.queue({ id: "nowhere", body: "x" })).rejects.toThrow("This note was deleted");
    await expect(s.queue({ id: "r1", body: "x" }, { "vault.read": ["Recipes/"], "vault.create": ["Recipes/"] })).rejects.toMatchObject({ code: "not_granted" });
    expect(s.backend.items.size).toBe(1);
  });

  it("a change to a record the hub says isn't there is said as deleted; one it can't reach, as not read on this device (T-700)", async () => {
    const reach = (fail: Error) => {
      const router = createRouter([createVaultModule({ ...deps, getNote: async () => { throw fail; } }, { outbox: appletOutbox(REC, SUBJECT, "Soup", createOutboxStore(memoryBackend())) })]);
      return router.call("vault", "queue", { bytes: bytes({ record: { id: "r1", body: "x" } }) }, GRANT, ctx);
    };
    // online: the hub answered 404 (the note was deleted elsewhere), never "offline"
    await expect(reach(Object.assign(new Error("Vault not found"), { name: "VaultNotFoundError", status: 404 }))).rejects.toMatchObject({ code: "failed", message: "This note was deleted" });
    // the hub out of reach, and never read here: the offline words
    await expect(reach(Object.assign(new TypeError("Failed to fetch"), { status: 0 }))).rejects.toThrow(/can be changed offline only once it has been read on this device/);
  });

  it("a 404 the device kept from before isn't taken for deleted: the hub is asked now, and the change is queued (T-700)", async () => {
    const real = deps.getNote;
    const old404 = async () => { throw Object.assign(new Error("Vault not found"), { name: "VaultNotFoundError", status: 404 }); };
    const store = createOutboxStore(memoryBackend());
    const router = createRouter([createVaultModule({ ...deps, getNote: real, kept: { ...deps, getNote: old404 } }, { outbox: appletOutbox(REC, SUBJECT, "Soup", store) })]);
    await expect(router.call("vault", "queue", { bytes: bytes({ record: { id: "r1", body: "x" } }) }, GRANT, ctx)).resolves.toMatchObject({ waiting: true });
  });

  it("a change to its own new record not sent yet is laid on that record: it goes once, whole", async () => {
    const s = setup();
    const r = await s.queue({ path: "Recipes/B", body: "first" }) as { id: string };
    await s.queue({ id: r.id, body: "second", fields: { serves: 4 } });
    const kept = [...s.backend.items.values()];
    expect(kept).toHaveLength(1);
    expect(kept[0].payload).toMatchObject({ body: "second", fields: { serves: 4 } });
  });

  it("answers only once it is on disk: a disk that refuses keeps nothing and says so", async () => {
    const s = setup();
    s.backend.failPuts = true;
    await expect(s.queue({ path: "Recipes/C", body: "x" })).rejects.toThrow();
    expect(s.store.all()).toHaveLength(0);
  });

  it("a screen that keeps nothing for later refuses it", async () => {
    const router = createRouter([createVaultModule(deps, {})]);
    await expect(router.call("vault", "queue", { bytes: bytes({ record: { path: "Recipes/A", body: "x" } }) }, GRANT, ctx)).rejects.toMatchObject({ code: "not_granted" });
  });
});

describe("F-01: vault.queue offline update baseline for kept records read via queryRecords({ includeBody: true })", () => {
  it("succeeds offline after queryRecords({ includeBody: true }) even when getNote fails offline", async () => {
    stopOutbox();
    const backend = memoryBackend();
    const store = createOutboxStore(backend);
    let offline = false;
    const mod = createVaultModule(
      {
        ...deps,
        getNote: async (ref) => {
          if (offline) throw Object.assign(new TypeError("Failed to fetch"), { status: 0 });
          const n = notes[ref];
          if (!n) throw new Error("not found");
          return n;
        },
        query: async () => {
          if (offline) throw Object.assign(new TypeError("Failed to fetch"), { status: 0 });
          return [notes.r1];
        },
        list: async () => {
          if (offline) throw Object.assign(new TypeError("Failed to fetch"), { status: 0 });
          return [notes.r1];
        },
      },
      { outbox: appletOutbox(REC, SUBJECT, "Soup", store) },
    );
    const router = createRouter([mod]);

    // Applet reads records ONLY via queryRecords({ pathPrefix: "Recipes/", includeBody: true }) — never calling getRecord
    const listed = await router.call(
      "vault",
      "fetch",
      { method: "GET", path: "/api/notes?path_prefix=Recipes%2F&include_content=true&include_metadata=true", headers: {}, body: null },
      GRANT,
      ctx,
    ) as { status: number; body: string };
    expect(listed.status).toBe(200);
    expect(JSON.parse(listed.body)).toMatchObject([{ id: "r1", path: "Recipes/Soup", content: "Leeks." }]);

    // Now go offline and update r1 through vault.queue
    offline = true;
    const queued = await router.call(
      "vault",
      "queue",
      { bytes: bytes({ record: { id: "r1", body: "Leeks and garlic.", if_updated_at: AT } }) },
      GRANT,
      ctx,
    ) as { id: string; waiting: boolean };
    expect(queued).toMatchObject({ id: "r1", waiting: true });
    const item = [...backend.items.values()][0];
    expect(item).toMatchObject({
      kind: "change",
      record: "r1",
      payload: { body: "Leeks and garlic.", path: "Recipes/Soup", base: { updatedAt: AT, bodyRev: "abcd" } },
    });
  });

  it("succeeds offline on complete parachute-kept-v1 records read through queryRecords({ includeBody: true }) and rejects locked/unread records", async () => {
    stopOutbox();
    const { createKeptStore, memoryKeptBackend } = await import("../vault/kept/store");
    const { localVaultReads } = await import("../vault/kept/localReads");
    const { originOf } = await import("../vault/store");

    const outboxBackend = memoryBackend();
    const outboxStore = createOutboxStore(outboxBackend);
    await outboxStore.ready();

    const keptStore = createKeptStore(memoryKeptBackend());
    await keptStore.ready();
    const who = originOf(REC.issuer);
    await keptStore.keepFolder({ vault: REC.key, who, pathPrefix: "Recipes/", filesMode: "none", keeper: SUBJECT });
    await keptStore.putRecordChecked({
      vault: REC.key,
      who,
      id: "r1",
      path: "Recipes/Soup",
      extension: "md",
      bodyRev: "kept-rev-1",
      tags: [],
      types: ["recipe"],
      fields: { serves: 2 },
      content: "Leeks.",
      attachments: [],
      createdAt: AT,
      updatedAt: AT,
      byteSize: 64,
      syncedAt: Date.now(),
    });
    await keptStore.updateFolder(REC.key, "Recipes/", { state: "ready", complete: true, syncedAt: Date.now(), itemCount: 1 });

    let isOffline = true;
    const local = localVaultReads(REC, keptStore, outboxStore, { isOffline: () => isOffline });
    const offlineFail = async () => { throw Object.assign(new TypeError("Failed to fetch"), { status: 0 }); };
    const mod = createVaultModule(
      { ...deps, getNote: offlineFail, query: offlineFail, list: offlineFail },
      { outbox: appletOutbox(REC, SUBJECT, "Soup", outboxStore), local },
    );
    const router = createRouter([mod]);

    // Read offline from parachute-kept-v1 via queryRecords({ includeBody: true })
    const res = await router.call(
      "vault",
      "fetch",
      { method: "GET", path: "/api/notes?path_prefix=Recipes%2F&include_content=true&include_metadata=true", headers: {}, body: null },
      GRANT,
      ctx,
    ) as { status: number; body: string; headers: Record<string, string> };
    expect(res.status).toBe(200);
    expect(res.headers["x-parachute-local"]).toBe("1");

    // Offline vault.queue update succeeds against the kept baseline (no getRecord call ever made)
    const queued = await router.call(
      "vault",
      "queue",
      { bytes: bytes({ record: { id: "r1", body: "Leeks, updated offline." } }) },
      GRANT,
      ctx,
    ) as { id: string; waiting: boolean };
    expect(queued).toMatchObject({ id: "r1", waiting: true });
    expect([...outboxBackend.items.values()][0]).toMatchObject({
      kind: "change",
      record: "r1",
      payload: { body: "Leeks, updated offline.", path: "Recipes/Soup", base: { updatedAt: AT, bodyRev: "kept-rev-1" } },
    });

    // An unread record not in kept store still fails with the offline baseline message
    await expect(
      router.call("vault", "queue", { bytes: bytes({ record: { id: "missing-id", body: "nope" } }) }, GRANT, ctx),
    ).rejects.toThrow(/can be changed offline only once it has been read on this device/);
  });
});

describe("what follows a create queued through vaults (Capture's typed modes, T-679)", () => {
  it("a change queued beside it while it is sending goes as that create went: judged as a vaults write, not by the applet's folders", async () => {
    const s = setup();
    const ob = appletOutbox(REC, SUBJECT, "Soup", s.store);
    const { queueWrite } = await import("../vault/outbox/index");
    // a create in a folder outside the applet's own grant, queued through `vaults`, and on its way (so nothing is laid on it)
    const create = await queueWrite(REC, { kind: "applet", subject: SUBJECT, name: "Soup", create: [], update: [], vaults: true }, { kind: "create", payload: { path: "Brainstorming/Voice note", body: "_pending_" } }, s.store);
    await s.store.put({ ...create, state: "sending" });
    const row = await ob.queue({ kind: "change", id: create.record, path: null, more: { metadata: { seconds: 12 } }, base: null, after: [] }, { create: ["Recipes/"], update: ["Recipes/"] });
    const change = s.store.get(row.id)!;
    expect(change.kind).toBe("change");
    expect(change.subject).toMatchObject({ kind: "applet", subject: SUBJECT, vaults: true });
  });
});
