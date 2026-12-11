// @vitest-environment jsdom
// T-679 Phase 2 Slice 1: what a sync may and may not do to what is kept, which folders answer offline,
// and which sign-in refusal locks or wipes.

import { afterEach, describe, expect, it, vi } from "vitest";
import { createOutboxStore, memoryBackend } from "../outbox/store";
import type { OutboxItem } from "../outbox/types";
import { saveVault } from "../store";
import { setWhose } from "../whose";
import { refreshOnce } from "../client";
import { asksHash } from "../../applet/approvals";
import {
  USER_KEEPER,
  appletKept,
  keptBytes,
  startKept,
  stopKept,
  createKeptStore,
  createKeptSync,
  evaluateLocalQuery,
  memoryKeptBackend,
  recordByteSize,
  setDeviceKept,
  type KeptRecord,
  type KeptSyncHub,
} from "./index";
import type { VaultNote } from "../../applet/modules/vault";

const WHO = "https://hub.example";
const VAULT = "home";
const note = (i: number): VaultNote => ({ id: `n${i}`, path: `Books/N${i}.md`, content: `note ${i}`, tags: [], metadata: {}, updatedAt: "2026-12-01T00:00:00Z" });
function rec(id: string, path: string): KeptRecord {
  const base = { vault: VAULT, who: WHO, id, path, extension: "md", version: null, bodyRev: null, tags: [], types: [], fields: {}, content: "x", attachments: [], createdAt: null, updatedAt: null, syncedAt: 1 };
  return { ...base, byteSize: recordByteSize(base) };
}
const hubOf = (o: Partial<KeptSyncHub>): KeptSyncHub => ({ queryPage: async () => [], getNote: async () => null, listAttachments: async () => [], fetchFile: async () => ({ bytes: new ArrayBuffer(1), mimeType: "image/png" }), ...o });

afterEach(() => { setDeviceKept(null); vi.unstubAllGlobals(); });

describe("kept folder sync", () => {
  it("a 403 on one folder's read is that folder's error: what was kept stays, nothing is locked or wiped", async () => {
    const store = createKeptStore(memoryKeptBackend(), { defaultCap: () => 10 * 1024 * 1024 });
    await store.keepFolder({ vault: VAULT, who: WHO, pathPrefix: "Books/", filesMode: "none", keeper: USER_KEEPER });
    await store.putRecordChecked(rec("old", "Books/Old.md"));
    await store.updateFolder(VAULT, "Books/", { state: "ready", syncedAt: 1 });
    const sync = createKeptSync({ store, hubFor: () => ({ who: WHO, hub: hubOf({ queryPage: async () => { throw Object.assign(new Error("failed (403)"), { status: 403 }); } }) }), isOnline: () => true });
    const f = await sync.syncFolder(VAULT, "Books/");
    expect(f?.state).toBe("ready");
    expect(f?.lastError).toMatch(/403/);
    expect(await store.getRecord(VAULT, "old")).not.toBeNull();
  });

  it("a folder unkept while it is read keeps nothing written after it went", async () => {
    const store = createKeptStore(memoryKeptBackend(), { defaultCap: () => 10 * 1024 * 1024 });
    await store.keepFolder({ vault: VAULT, who: WHO, pathPrefix: "Books/", filesMode: "all", keeper: USER_KEEPER });
    let unkept = false;
    const hub = hubOf({
      queryPage: async () => [note(1), note(2), note(3)],
      // the person unkeeps the folder while the first record's files are read
      listAttachments: async () => { if (!unkept) { unkept = true; await store.unkeepFolder(VAULT, "Books/", USER_KEEPER); } return [{ path: "2026-12-01/a.png", size: 1 }]; },
    });
    const sync = createKeptSync({ store, hubFor: () => ({ who: WHO, hub }), isOnline: () => true });
    await sync.syncFolder(VAULT, "Books/");
    expect(store.getFolder(VAULT, "Books/")).toBeNull();
    expect(await store.listRecords(VAULT)).toEqual([]);
    expect(await store.listFileMetas(VAULT)).toEqual([]);
  });

  it("a folder longer than the pages read drops none of what wasn't reached", async () => {
    const store = createKeptStore(memoryKeptBackend(), { defaultCap: () => 10 * 1024 * 1024 });
    await store.keepFolder({ vault: VAULT, who: WHO, pathPrefix: "Books/", filesMode: "none", keeper: USER_KEEPER });
    await store.putRecordChecked(rec("far", "Books/Far.md"));
    // every page full: 100 pages of 1 never come back short
    const sync = createKeptSync({ store, hubFor: () => ({ who: WHO, hub: hubOf({ queryPage: async (_p, _l, offset) => [note(offset)] }) }), isOnline: () => true, pageSize: 1 });
    await sync.syncFolder(VAULT, "Books/");
    expect(await store.getRecord(VAULT, "far")).not.toBeNull();
  });
});

describe("which kept folders answer offline", () => {
  it("a folder kept but never read from the hub covers nothing (the Tier-1 copies answer meanwhile)", async () => {
    const store = createKeptStore(memoryKeptBackend());
    await store.keepFolder({ vault: VAULT, who: WHO, pathPrefix: "Books/", filesMode: "none", keeper: USER_KEEPER });
    expect(store.hasUnlockedCoverage(VAULT, WHO, ["Books/"])).toBe(false);
    await store.updateFolder(VAULT, "Books/", { state: "ready", syncedAt: 5 });
    expect(store.hasUnlockedCoverage(VAULT, WHO, ["Books/"])).toBe(true);
    expect(store.hasUnlockedCoverage(VAULT, WHO, ["Books/", "Notes/"])).toBe(false);
  });

  it("a write the hub refused isn't shown offline as if it were saved", async () => {
    const outbox = createOutboxStore(memoryBackend());
    const item = (id: string, state: OutboxItem["state"], path: string): OutboxItem => ({
      id, vault: { origin: WHO, name: VAULT, key: VAULT, account: null }, subject: { kind: "shell" }, kind: "create", madeAt: "2026-12-04T00:00:00.000Z",
      record: id, payload: { path, body: "b" }, state, tries: 0,
    });
    await outbox.put(item("01J00000000000000000000001", "waiting", "Books/Waiting.md"));
    await outbox.put(item("01J00000000000000000000002", "rejected", "Books/Rejected.md"));
    await outbox.put(item("01J00000000000000000000003", "conflict", "Books/Conflict.md"));
    const folders = [{ vault: VAULT, who: WHO, pathPrefix: "Books/", filesMode: "none" as const, syncedAt: 1, byteSize: 0, itemCount: 0, skippedFiles: [], state: "ready" as const, keepers: [USER_KEEPER] }];
    const got = evaluateLocalQuery([], folders, outbox.all(), { grantedPrefixes: ["Books/"], queryPrefixes: ["Books/"] });
    expect(got.notes.map((n) => n.path)).toEqual(["Books/Waiting.md"]);
  });
});

describe("Remove from this device", () => {
  it("removing a vault's folders stops its applets' declared keeps bringing them back", async () => {
    const store = createKeptStore(memoryKeptBackend());
    const app = `${VAULT}\u0000lib`;
    await store.keepFolder({ vault: VAULT, who: WHO, pathPrefix: "Books/", filesMode: "all", keeper: app });
    await store.removeVaultFromDevice(VAULT);
    expect(store.foldersForVault(VAULT)).toEqual([]);
    expect(store.isManifestKeepDisabled(app, "Books/")).toBe(true);
  });
});

describe("a refused sign-in, and only that, locks or wipes", () => {
  it("the hub refusing the token refresh locks your own vault's kept folders", async () => {
    const store = createKeptStore(memoryKeptBackend());
    setDeviceKept(store);
    const v = saveVault({ issuer: WHO, vault: "own", tokenEndpoint: `${WHO}/oauth/token`, clientId: "cid", accessToken: "tok", refreshToken: "ref", scope: "vault:own:read", addedAt: "2026-12-01T00:00:00Z" });
    setWhose(v, "mine");
    await store.keepFolder({ vault: v.key, who: WHO, pathPrefix: "Books/", filesMode: "none", keeper: USER_KEEPER });
    await store.updateFolder(v.key, "Books/", { state: "ready", syncedAt: 1 });
    expect(await refreshOnce(v.key, (async () => new Response("{}", { status: 400 })) as typeof fetch)).toBeNull();
    await vi.waitFor(() => expect(store.getFolder(v.key, "Books/")?.state).toBe("locked"));
  });

  it("a refresh that gets no answer leaves them as they are", async () => {
    const store = createKeptStore(memoryKeptBackend());
    setDeviceKept(store);
    const v = saveVault({ issuer: WHO, vault: "own2", tokenEndpoint: `${WHO}/oauth/token`, clientId: "cid", accessToken: "tok", refreshToken: "ref", scope: "vault:own2:read", addedAt: "2026-12-01T00:00:00Z" });
    setWhose(v, "mine");
    await store.keepFolder({ vault: v.key, who: WHO, pathPrefix: "Books/", filesMode: "none", keeper: USER_KEEPER });
    await store.updateFolder(v.key, "Books/", { state: "ready", syncedAt: 1 });
    await refreshOnce(v.key, (async () => { throw new TypeError("Failed to fetch"); }) as typeof fetch);
    await new Promise((r) => setTimeout(r, 20));
    expect(store.getFolder(v.key, "Books/")?.state).toBe("ready");
  });
});

describe("locks, edits during a sync, the person's off switch", () => {
  it("a lock holds against a sync that was already running, and nothing new is written into a locked folder", async () => {
    const store = createKeptStore(memoryKeptBackend());
    await store.keepFolder({ vault: VAULT, who: WHO, pathPrefix: "Books/", filesMode: "none", keeper: USER_KEEPER });
    await store.putRecordChecked(rec("kept", "Books/Kept.md"));
    await store.updateFolder(VAULT, "Books/", { state: "ready", syncedAt: 1 });
    await store.lockVault(VAULT);
    // what a sync finishing after the lock writes
    await store.updateFolder(VAULT, "Books/", { state: "ready", syncedAt: 2 });
    expect(store.getFolder(VAULT, "Books/")?.state).toBe("locked");
    expect(await store.putRecordChecked(rec("new", "Books/New.md"))).toBe("gone");
    expect(await store.getRecord(VAULT, "new")).toBeNull();
    expect(await store.getRecord(VAULT, "kept")).not.toBeNull();
  });

  it("a record edited while the pages were read (so not listed) is asked for, and kept", async () => {
    const store = createKeptStore(memoryKeptBackend());
    await store.keepFolder({ vault: VAULT, who: WHO, pathPrefix: "Books/", filesMode: "none", keeper: USER_KEEPER });
    await store.putRecordChecked(rec("moved", "Books/Moved.md"));
    await store.putRecordChecked(rec("gone", "Books/Gone.md"));
    const hub = hubOf({
      queryPage: async () => [note(1)],
      getNote: async (id) => (id === "moved" ? { id, path: "Books/Moved.md", content: "edited meanwhile", tags: [], metadata: {} } : null),
    });
    const sync = createKeptSync({ store, hubFor: () => ({ who: WHO, hub }), isOnline: () => true });
    await sync.syncFolder(VAULT, "Books/");
    expect((await store.getRecord(VAULT, "moved"))?.content).toBe("edited meanwhile");
    expect(await store.getRecord(VAULT, "gone")).toBeNull();
  });

  it("an applet's vault.keep doesn't override the person turning the folder off", async () => {
    const store = createKeptStore(memoryKeptBackend());
    const v = saveVault({ issuer: WHO, vault: "lib", tokenEndpoint: `${WHO}/oauth/token`, clientId: "cid", accessToken: "tok", refreshToken: "ref", scope: "vault:lib:read", addedAt: "2026-12-01T00:00:00Z" });
    const subject = `${v.key}\u0000app`;
    const kept = appletKept(v, subject, store);
    await kept.keep("Books/", "none");
    await store.setManifestKeepDisabled(subject, "Books/", true);
    await store.unkeepFolder(v.key, "Books/", subject);
    await expect(kept.keep("Books/", "all")).rejects.toThrow(/turned off/);
    expect(store.getFolder(v.key, "Books/")).toBeNull();
  });

  it("a synced parent covers a child kept after it and not synced yet", async () => {
    const store = createKeptStore(memoryKeptBackend());
    await store.keepFolder({ vault: VAULT, who: WHO, pathPrefix: "Books/Fiction/", filesMode: "none", keeper: USER_KEEPER });
    await store.keepFolder({ vault: VAULT, who: WHO, pathPrefix: "Books/", filesMode: "none", keeper: USER_KEEPER });
    await store.updateFolder(VAULT, "Books/", { state: "ready", syncedAt: 1 });
    expect(store.hasUnlockedCoverage(VAULT, WHO, ["Books/Fiction/"])).toBe(true);
  });

  it("unlocking keeps a folder paused at the limit paused", async () => {
    const store = createKeptStore(memoryKeptBackend());
    await store.keepFolder({ vault: VAULT, who: WHO, pathPrefix: "Books/", filesMode: "all", keeper: USER_KEEPER });
    await store.updateFolder(VAULT, "Books/", { state: "paused_cap", syncedAt: 1, skippedFiles: [{ recordId: "r", recordPath: "Books/R.md", path: "2026-12-01/x.png", size: 9, reason: "vault_cap" }] });
    await store.lockVault(VAULT);
    await store.unlockVault(VAULT);
    expect(store.getFolder(VAULT, "Books/")?.state).toBe("paused_cap");
  });

  it("an applet's approval hashes the same with or without fields.offline (a build from before it agrees)", async () => {
    const fields = { applet: { contract: 2, id: "lib", name: "Library" } };
    expect(await asksHash("x" as never, "Applets/Library", { ...fields, offline: { keep: [{ folder: "Books/" }] } })).toBe(await asksHash("x" as never, "Applets/Library", fields));
  });
});

describe("what counts, and what is read again", () => {
  it("a folder whose sync keeps failing isn't read again on every hub answer", async () => {
    const store = createKeptStore(memoryKeptBackend());
    await store.keepFolder({ vault: VAULT, who: WHO, pathPrefix: "Books/", filesMode: "none", keeper: USER_KEEPER });
    let asked = 0;
    let t = 1_000_000;
    const sync = createKeptSync({ store, now: () => t, isOnline: () => true, hubFor: () => ({ who: WHO, hub: hubOf({ queryPage: async () => { asked++; throw Object.assign(new Error("failed (403)"), { status: 403 }); } }) }) });
    await sync.syncAll(VAULT, 60_000);
    await sync.syncAll(VAULT, 60_000);
    expect(asked).toBe(1);
    t += 61_000;
    await sync.syncAll(VAULT, 60_000);
    expect(asked).toBe(2);
  });

  it("a folder paused at the limit says nothing of a record it lacks: only a folder read whole does", async () => {
    const store = createKeptStore(memoryKeptBackend(), { defaultCap: () => 1 });
    await store.keepFolder({ vault: VAULT, who: WHO, pathPrefix: "Books/", filesMode: "none", keeper: USER_KEEPER });
    const sync = createKeptSync({ store, isOnline: () => true, hubFor: () => ({ who: WHO, hub: hubOf({ queryPage: async () => [note(1)] }) }) });
    expect((await sync.syncFolder(VAULT, "Books/"))?.state).toBe("paused_cap");
    expect(store.hasUnlockedCoverage(VAULT, WHO, ["Books/"])).toBe(true);
    expect(store.hasUnlockedCoverage(VAULT, WHO, ["Books/"], true)).toBe(false);
    await store.setCap(VAULT, 10 * 1024 * 1024);
    await sync.syncFolder(VAULT, "Books/");
    expect(store.hasUnlockedCoverage(VAULT, WHO, ["Books/"], true)).toBe(true);
  });

  it("a record moved out of a watched folder goes from it", async () => {
    const store = createKeptStore(memoryKeptBackend());
    await store.keepFolder({ vault: VAULT, who: WHO, pathPrefix: "Books/", filesMode: "none", keeper: USER_KEEPER });
    let live: ((e: { upsert?: VaultNote; remove?: string }) => void) | null = null;
    const sync = createKeptSync({ store, isOnline: () => true, hubFor: () => ({ who: WHO, hub: hubOf({ queryPage: async () => [note(1)], subscribe: (_p, on) => { live = on; return () => {}; } }) }) });
    await sync.syncFolder(VAULT, "Books/");
    expect(await store.getRecord(VAULT, "n1")).not.toBeNull();
    live!({ upsert: { id: "n1", path: "Archive/N1.md", content: "moved", tags: [], metadata: {} } });
    await vi.waitFor(async () => expect(await store.getRecord(VAULT, "n1")).toBeNull());
    sync.stop();
  });

  it("a vault no longer on this device keeps nothing once the app starts (a sign-out's wipe that didn't finish)", async () => {
    const store = createKeptStore(memoryKeptBackend());
    await store.keepFolder({ vault: "gone-vault", who: WHO, pathPrefix: "Books/", filesMode: "none", keeper: USER_KEEPER });
    await store.backend.putRecord({ ...rec("left", "Books/Left.md"), vault: "gone-vault" });
    startKept(store);
    try {
      await vi.waitFor(async () => expect(store.foldersForVault("gone-vault")).toEqual([]));
      expect(await store.listRecords("gone-vault")).toEqual([]);
    } finally { stopKept(); }
  });

  it("a folder inside another kept folder is counted once", () => {
    expect(keptBytes([{ vault: VAULT, pathPrefix: "Books/", byteSize: 150 }, { vault: VAULT, pathPrefix: "Books/Fiction/", byteSize: 100 }, { vault: VAULT, pathPrefix: "Notes/", byteSize: 5 }])).toBe(155);
  });
});

describe("keepers, the limit, live updates", () => {
  it("when the keeper that asked for files goes, the files go and the folder keeps notes only", async () => {
    const store = createKeptStore(memoryKeptBackend());
    const app = `${VAULT}\u0000app`;
    await store.keepFolder({ vault: VAULT, who: WHO, pathPrefix: "Books/", filesMode: "none", keeper: USER_KEEPER });
    await store.keepFolder({ vault: VAULT, who: WHO, pathPrefix: "Books/", filesMode: "all", keeper: app });
    expect(store.getFolder(VAULT, "Books/")?.filesMode).toBe("all");
    await store.putRecordChecked(rec("b", "Books/B.md"));
    await store.putFileChecked({ vault: VAULT, who: WHO, recordId: "b", path: "2026-12-01/b.png", mimeType: "image/png", size: 4, bytes: new ArrayBuffer(4), syncedAt: 1 }, "Books/B.md");
    await store.removeKeeper(VAULT, app);
    expect(store.getFolder(VAULT, "Books/")?.filesMode).toBe("none");
    expect(await store.listFileMetas(VAULT)).toEqual([]);
    expect(await store.getRecord(VAULT, "b")).not.toBeNull();
  });

  it("two puts at once never both fit in the room left for one", async () => {
    const one = rec("a", "Books/A.md");
    const store = createKeptStore(memoryKeptBackend(), { defaultCap: () => one.byteSize * 3 });
    await store.keepFolder({ vault: VAULT, who: WHO, pathPrefix: "Books/", filesMode: "all", keeper: USER_KEEPER });
    expect(await store.putRecordChecked(one)).toBe("ok");
    const file = (id: string) => ({ vault: VAULT, who: WHO, recordId: "a", path: `2026-12-01/${id}.png`, mimeType: "image/png", size: one.byteSize * 1.5, bytes: new ArrayBuffer(Math.ceil(one.byteSize * 1.5)), syncedAt: 1 });
    const got = await Promise.all([store.putFileChecked(file("x"), "Books/A.md"), store.putFileChecked(file("y"), "Books/A.md")]);
    expect(got.sort()).toEqual(["cap", "ok"]);
  });

  it("a live update left out for the limit is listed, and the folder no longer says it holds everything", async () => {
    const store = createKeptStore(memoryKeptBackend(), { defaultCap: () => 1024 * 1024 });
    await store.keepFolder({ vault: VAULT, who: WHO, pathPrefix: "Books/", filesMode: "none", keeper: USER_KEEPER });
    let live: ((e: { upsert?: VaultNote; remove?: string }) => void) | null = null;
    const sync = createKeptSync({ store, isOnline: () => true, hubFor: () => ({ who: WHO, hub: hubOf({ queryPage: async () => [note(1)], subscribe: (_p, on) => { live = on; return () => {}; } }) }) });
    await sync.syncFolder(VAULT, "Books/");
    expect(store.getFolder(VAULT, "Books/")?.complete).toBe(true);
    live!({ upsert: { id: "big", path: "Books/Big.md", content: "x".repeat(2 * 1024 * 1024), tags: [], metadata: {} } });
    await vi.waitFor(() => expect(store.getFolder(VAULT, "Books/")?.state).toBe("paused_cap"));
    expect(store.getFolder(VAULT, "Books/")?.complete).toBe(false);
    expect(store.getFolder(VAULT, "Books/")?.skippedFiles.map((s) => s.recordId)).toEqual(["big"]);
    sync.stop();
  });
});
