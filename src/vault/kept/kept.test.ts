// @vitest-environment node
// Tier-2 kept record store, caps, event-driven sync engine, and local query evaluator tests (T-679 Phase 2 Slice 1).

import { describe, expect, it, vi } from "vitest";
import { createOutboxStore, memoryBackend } from "../outbox/store";
import type { OutboxItem } from "../outbox/types";
import {
  DEFAULT_CAP_NATIVE,
  DEFAULT_CAP_WEB,
  SINGLE_FILE_CAP,
  USER_KEEPER,
  createKeptStore,
  createKeptSync,
  evaluateLocalQuery,
  evaluateLocalTags,
  formatBytes,
  lookupLocalRecord,
  memoryKeptBackend,
  recordByteSize,
  type KeptRecord,
  type KeptSyncHub,
} from "./index";
import type { VaultNote } from "../../applet/modules/vault";

const WHO = "https://hub.example";
const VAULT = "home";

function makeRecord(overrides: Partial<KeptRecord> & { id: string; path: string }): KeptRecord {
  const base = {
    vault: VAULT,
    who: WHO,
    extension: "md",
    version: null,
    bodyRev: "rev1",
    tags: [],
    types: [],
    fields: {},
    content: "",
    attachments: [],
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    syncedAt: 1000,
    ...overrides,
  };
  return { ...base, byteSize: recordByteSize(base) };
}

describe("KeptStore caps & never-silently-evicting guarantees", () => {
  it("uses 1 GB native / 200 MB web default caps and allows per-vault overrides", async () => {
    const webStore = createKeptStore(memoryKeptBackend(), { defaultCap: () => DEFAULT_CAP_WEB });
    const nativeStore = createKeptStore(memoryKeptBackend(), { defaultCap: () => DEFAULT_CAP_NATIVE });
    expect(webStore.getCap(VAULT)).toBe(200 * 1024 * 1024);
    expect(nativeStore.getCap(VAULT)).toBe(1024 * 1024 * 1024);
    await webStore.setCap(VAULT, 500 * 1024 * 1024);
    expect(webStore.getCap(VAULT)).toBe(500 * 1024 * 1024);
    expect(webStore.hasCustomCap(VAULT)).toBe(true);
    await webStore.setCap(VAULT, null);
    expect(webStore.getCap(VAULT)).toBe(DEFAULT_CAP_WEB);
  });

  it("refuses files over 100 MB with over_file_cap without writing or evicting", async () => {
    const store = createKeptStore(memoryKeptBackend(), { defaultCap: () => DEFAULT_CAP_NATIVE });
    await store.keepFolder({ vault: VAULT, who: WHO, pathPrefix: "Books/", filesMode: "all", keeper: USER_KEEPER });
    const okRec = makeRecord({ id: "b1", path: "Books/Dune.md", content: "Spice" });
    expect(await store.putRecordChecked(okRec)).toBe("ok");

    const hugeResult = await store.putFileChecked({
      vault: VAULT,
      who: WHO,
      recordId: "b1",
      path: "2026-12-01/huge.pdf",
      mimeType: "application/pdf",
      size: SINGLE_FILE_CAP + 1,
      bytes: new ArrayBuffer(16),
      syncedAt: Date.now(),
    }, "Books/Dune.md");
    expect(hugeResult).toBe("over_file_cap");
    expect(await store.getFile(VAULT, "b1", "2026-12-01/huge.pdf")).toBeNull();
    // Existing record is untouched
    expect(await store.getRecord(VAULT, "b1")).not.toBeNull();
  });

  it("never silently evicts kept folders/records when per-vault cap is reached; sync marks paused_cap and lists skipped items", async () => {
    const store = createKeptStore(memoryKeptBackend(), { defaultCap: () => 500 });
    await store.keepFolder({ vault: VAULT, who: WHO, pathPrefix: "Books/", filesMode: "all", keeper: USER_KEEPER });
    await store.keepFolder({ vault: VAULT, who: WHO, pathPrefix: "Notes/", filesMode: "none", keeper: USER_KEEPER });

    // First keep a record in Notes/
    const noteRec = makeRecord({ id: "n1", path: "Notes/KeepMe.md", content: "Important existing note" });
    expect(await store.putRecordChecked(noteRec)).toBe("ok");

    // Now sync Books/ which has a record + an attachment that pushes over the 500-byte cap, plus a >100MB attachment
    const hub: KeptSyncHub = {
      queryPage: async (prefix) =>
        prefix === "Books/"
          ? [{ id: "b1", path: "Books/Dune.md", content: "Short", tags: ["book"], types: ["book"], metadata: { author: "Herbert" }, createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z" }]
          : [],
      getNote: async () => null,
      listAttachments: async () => [
        { id: "a1", path: "2026-12-01/huge.epub", mimeType: "application/epub+zip", size: SINGLE_FILE_CAP + 500 },
        { id: "a2", path: "2026-12-01/cover.png", mimeType: "image/png", size: 400 },
      ],
      fetchFile: async () => ({ bytes: new Uint8Array(400).buffer, mimeType: "image/png" }),
    };

    const sync = createKeptSync({
      store,
      hubFor: () => ({ who: WHO, hub }),
      isOnline: () => true,
      now: () => 5000,
    });

    const folder = await sync.syncFolder(VAULT, "Books/");
    expect(folder?.state).toBe("paused_cap");
    expect(folder?.skippedFiles).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "2026-12-01/huge.epub", reason: "over_file_cap" }),
        expect.objectContaining({ path: "2026-12-01/cover.png", reason: "vault_cap" }),
      ]),
    );
    // Existing Notes/ record was NEVER evicted!
    expect(await store.getRecord(VAULT, "n1")).not.toBeNull();
    expect(store.getFolder(VAULT, "Notes/")).not.toBeNull();
  });
});

describe("KeptSync event-driven pagination & live updates", () => {
  it("pages a folder from the hub, stores records & attachments, removes stale records, and applies live upserts/removes", async () => {
    const store = createKeptStore(memoryKeptBackend(), { defaultCap: () => 10 * 1024 * 1024 });
    await store.keepFolder({ vault: VAULT, who: WHO, pathPrefix: "Books/", filesMode: "all", keeper: USER_KEEPER });

    // Pre-populate a stale record that was deleted on the hub
    await store.putRecordChecked(makeRecord({ id: "stale", path: "Books/Deleted.md", content: "Old" }));

    const allRemote: VaultNote[] = [
      { id: "b1", path: "Books/Dune.md", content: "Fear is the mind-killer", tags: ["book", "sci-fi"], types: ["book"], metadata: { rating: 5 }, createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-02T00:00:00Z" },
      { id: "b2", path: "Books/Foundation.md", content: "Psychohistory", tags: ["book"], types: ["book"], metadata: { rating: 4 }, createdAt: "2026-12-01T01:00:00Z", updatedAt: "2026-12-01T01:00:00Z" },
      { id: "b3", path: "Books/Hyperion.md", content: "Shrike", tags: ["book"], types: ["book"], metadata: { rating: 5 }, createdAt: "2026-12-01T02:00:00Z", updatedAt: "2026-12-01T02:00:00Z" },
    ];
    let liveCb: ((e: { upsert?: VaultNote; remove?: string }) => void) | null = null;
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).buffer;

    const hub: KeptSyncHub = {
      queryPage: async (_p, limit, offset) => allRemote.slice(offset, offset + limit),
      getNote: async (id) => allRemote.find((n) => n.id === id) ?? null,
      listAttachments: async (id) => (id === "b1" ? [{ id: "att1", path: "2026-12-01/dune.png", mimeType: "image/png", size: 8 }] : []),
      fetchFile: async () => ({ bytes: pngBytes, mimeType: "image/png" }),
      subscribe: (_p, on) => { liveCb = on; return () => { liveCb = null; }; },
    };

    const sync = createKeptSync({
      store,
      hubFor: () => ({ who: WHO, hub }),
      isOnline: () => true,
      now: () => 9999,
      pageSize: 2, // force 2 pages for 3 records
    });

    const folder = await sync.syncFolder(VAULT, "Books/");
    expect(folder?.state).toBe("ready");
    expect(folder?.syncedAt).toBe(9999);
    expect(folder?.itemCount).toBe(3);
    expect(await store.getRecord(VAULT, "stale")).toBeNull();
    expect((await store.getFile(VAULT, "b1", "2026-12-01/dune.png"))?.bytes.byteLength).toBe(8);

    // Live upsert adds a 4th record without polling
    expect(liveCb).not.toBeNull();
    liveCb!({
      upsert: { id: "b4", path: "Books/Neuromancer.md", content: "Sky above the port", tags: ["book"], types: ["book"], metadata: { rating: 5 }, createdAt: "2026-12-03T00:00:00Z", updatedAt: "2026-12-03T00:00:00Z" },
    });
    await vi.waitFor(async () => {
      expect(await store.getRecord(VAULT, "b4")).not.toBeNull();
    });
    expect(store.getFolder(VAULT, "Books/")?.itemCount).toBe(4);

    // Live remove drops b2
    liveCb!({ remove: "b2" });
    await vi.waitFor(async () => {
      expect(await store.getRecord(VAULT, "b2")).toBeNull();
    });
    expect(store.getFolder(VAULT, "Books/")?.itemCount).toBe(3);
    sync.stop();
  });
});

describe("Local query evaluator & read-your-own-writes outbox merge", () => {
  const folders = [
    { vault: VAULT, who: WHO, pathPrefix: "Books/", filesMode: "all" as const, syncedAt: 1000, byteSize: 1000, itemCount: 3, skippedFiles: [], state: "ready" as const, keepers: [USER_KEEPER] },
  ];
  const records: KeptRecord[] = [
    makeRecord({ id: "b1", path: "Books/Dune.md", tags: ["sci-fi"], types: ["book"], fields: { author: "Frank Herbert", rating: 5, status: "reading" }, content: "Fear is the mind-killer.", createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-03T00:00:00Z" }),
    makeRecord({ id: "b2", path: "Books/Foundation.md", tags: ["classic"], types: ["book/scifi"], fields: { author: "Isaac Asimov", rating: 4, status: "done" }, content: "Seldon plan.", createdAt: "2026-12-02T00:00:00Z", updatedAt: "2026-12-02T00:00:00Z" }),
    makeRecord({ id: "b3", path: "Books/Cooking.md", tags: ["kitchen"], types: ["guide"], fields: { author: "Samin Nosrat", rating: 5, status: "done" }, content: "Salt fat acid heat.", createdAt: "2026-12-03T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z" }),
  ];

  it("filters by folder, tag, type (including subtypes), exact fields & operators, plain word search, order, limit & offset", () => {
    // Type + subtype matching
    const books = evaluateLocalQuery(records, folders, [], {
      grantedPrefixes: ["Books/"],
      queryPrefixes: ["Books/"],
      types: ["book"],
    });
    expect(books.notes.map((n) => n.id)).toEqual(["b1", "b2"]);
    expect(books.localSearch).toBe(false);

    // Exact field equality + numeric operator
    const fiveStarDone = evaluateLocalQuery(records, folders, [], {
      grantedPrefixes: ["Books/"],
      queryPrefixes: ["Books/"],
      meta: [["meta[status]", "done"], ["meta[rating][gte]", "5"]],
    });
    expect(fiveStarDone.notes.map((n) => n.id)).toEqual(["b3"]);

    // Plain case-insensitive word search across title/body/fields
    const searchRes = evaluateLocalQuery(records, folders, [], {
      grantedPrefixes: ["Books/"],
      queryPrefixes: ["Books/"],
      search: "HERBERT mind-killer",
    });
    expect(searchRes.localSearch).toBe(true);
    expect(searchRes.notes.map((n) => n.id)).toEqual(["b1"]);

    // Order by path asc with limit & offset
    const paged = evaluateLocalQuery(records, folders, [], {
      grantedPrefixes: ["Books/"],
      queryPrefixes: ["Books/"],
      orderBy: "path",
      sort: "asc",
      offset: 1,
      limit: 1,
    });
    expect(paged.notes.map((n) => n.path)).toEqual(["Books/Dune.md"]);

    // Order by created_at desc
    const newest = evaluateLocalQuery(records, folders, [], {
      grantedPrefixes: ["Books/"],
      queryPrefixes: ["Books/"],
      orderBy: "created_at",
      sort: "desc",
    });
    expect(newest.notes.map((n) => n.id)).toEqual(["b3", "b2", "b1"]);
  });

  it("merges pending outbox creates and changes into local queries and lookups (read your own writes)", async () => {
    const outboxStore = createOutboxStore(memoryBackend());
    const pendingCreate: OutboxItem = {
      id: "01J00000000000000000000001",
      vault: { origin: WHO, name: VAULT, key: VAULT, account: null },
      subject: { kind: "applet", subject: `${VAULT}\u0000app1`, name: "Library", create: ["Books/"], update: ["Books/"] },
      kind: "create",
      madeAt: "2026-12-04T00:00:00.000Z",
      record: "01J00000000000000000000001",
      payload: { path: "Books/Highlight.md", body: "Offline highlight about Arrakis", types: ["highlight"], tags: ["offline-note"], fields: { status: "reading" } },
      state: "waiting",
      tries: 0,
    };
    const pendingEdit: OutboxItem = {
      id: "01J00000000000000000000002",
      vault: { origin: WHO, name: VAULT, key: VAULT, account: null },
      subject: { kind: "applet", subject: `${VAULT}\u0000app1`, name: "Library", create: ["Books/"], update: ["Books/"] },
      kind: "change",
      madeAt: "2026-12-04T01:00:00.000Z",
      record: "b2",
      payload: { body: "Updated Seldon plan offline.", fields: { status: "rereading" }, tags: { add: ["favorite"] } },
      state: "waiting",
      tries: 0,
    };
    await outboxStore.put(pendingCreate);
    await outboxStore.put(pendingEdit);

    // Pending create appears in local search immediately
    const q1 = evaluateLocalQuery(records, folders, outboxStore.all(), {
      grantedPrefixes: ["Books/"],
      queryPrefixes: ["Books/"],
      search: "arrakis",
    });
    expect(q1.notes.map((n) => n.path)).toEqual(["Books/Highlight.md"]);

    // Pending change overlays body, fields & tags on existing kept record
    const hit = lookupLocalRecord(records, folders, outboxStore.all(), ["Books/"], "b2");
    expect(hit?.note.content).toBe("Updated Seldon plan offline.");
    expect(hit?.note.metadata?.status).toBe("rereading");
    expect(hit?.note.tags).toContain("favorite");

    // Local tags include pending outbox tags
    const tags = evaluateLocalTags(records, folders, outboxStore.all(), ["Books/"]);
    expect(tags.find((t) => t.name === "offline-note")?.count).toBe(1);
    expect(tags.find((t) => t.name === "favorite")?.count).toBe(1);
  });

  it("formats byte sizes cleanly", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(12.4 * 1024 * 1024)).toBe("12.4 MB");
    expect(formatBytes(1024 * 1024 * 1024)).toBe("1.0 GB");
  });
});
