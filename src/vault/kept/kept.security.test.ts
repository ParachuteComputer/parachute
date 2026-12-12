// @vitest-environment jsdom
// Security & lifecycle boundary tests for Tier-2 kept folders (§4.1 & §4.2, T-679 Phase 2 Slice 1):
// 1. Scope isolation across applets sharing a vault: applet A CANNOT read, search, count tags, fetch files,
//    or call vault.keep/unkeep/kept for folders kept by applet B outside applet A's own read grants.
// 2. Offline outside kept folder: falls back to Tier-1 readCache if available, else returns "not on this device".
// 3. Sign-out wipes all kept folders, records & files for that vault (without touching other vaults).
// 4. Hub refuses sign-in (401/403): wipes someone else's shared vault; locks own vault (never serves while locked,
//    preserves bytes on disk, resumes once unlocked on re-sign-in).
// 5. Revoke applet: removes kept folders kept ONLY by that applet; keeps folders also kept by another applet or user.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRouter } from "../../applet/router";
import { createVaultModule, type VaultDeps } from "../../applet/modules/vault";
import { createOutboxStore, memoryBackend } from "../outbox/store";
import { saveVault, type VaultRecord } from "../store";
import { setWhose } from "../whose";
import { signOutVault } from "../signOut";
import {
  USER_KEEPER,
  appletKept,
  createKeptStore,
  handleVaultAuthRefused,
  localVaultReads,
  memoryKeptBackend,
  recordByteSize,
  revokeAppletKept,
  setDeviceKept,
  type KeptRecord,
  type KeptStore,
} from "./index";

const WHO = "https://hub.example";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);

function makeVaultRec(vault: string): VaultRecord {
  return saveVault({
    issuer: WHO,
    vault,
    tokenEndpoint: `${WHO}/oauth/token`,
    clientId: "cid",
    accessToken: "tok",
    refreshToken: "ref",
    scope: `vault:${vault}:read vault:${vault}:write`,
    addedAt: "2026-12-01T00:00:00Z",
  });
}

function makeKeptRecord(vault: string, o: Partial<KeptRecord> & { id: string; path: string }): KeptRecord {
  const base = {
    vault,
    who: WHO,
    extension: "md",
    version: null,
    bodyRev: "rev1",
    tags: [],
    types: [],
    fields: {},
    content: "",
    attachments: [],
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
    syncedAt: 1000,
    ...o,
  };
  return { ...base, byteSize: recordByteSize(base) };
}

/** VaultDeps that always fails with an offline network error (simulating hub unreachable). */
function offlineDeps(keptFallback?: VaultDeps["kept"]): VaultDeps {
  const fail = async () => { throw new TypeError("Failed to fetch"); };
  return {
    listPaths: fail,
    getNote: fail,
    search: fail,
    listFields: fail,
    list: fail,
    query: fail,
    attachments: fail,
    file: fail,
    ...(keptFallback ? { kept: keptFallback } : {}),
  };
}

describe("§4.2 Scope isolation across applets sharing a vault", () => {
  let store: KeptStore;
  let rec: VaultRecord;

  beforeEach(async () => {
    localStorage.clear();
    store = createKeptStore(memoryKeptBackend(), { defaultCap: () => 50 * 1024 * 1024 });
    setDeviceKept(store);
    rec = makeVaultRec("shared-vault");
    setWhose(rec, "mine");

    // Applet B kept broader folders: "Books/" (which contains Books/Public/ and Books/Secret/) AND "Private/"
    await store.keepFolder({ vault: rec.key, who: WHO, pathPrefix: "Books/", filesMode: "all", keeper: `${rec.key}\u0000appletB` });
    await store.keepFolder({ vault: rec.key, who: WHO, pathPrefix: "Private/", filesMode: "all", keeper: `${rec.key}\u0000appletB` });
    // read from the hub once: only a synced folder answers offline
    await store.updateFolder(rec.key, "Books/", { state: "ready", syncedAt: 1000, complete: true });
    await store.updateFolder(rec.key, "Private/", { state: "ready", syncedAt: 1000, complete: true });

    await store.putRecordChecked(makeKeptRecord(rec.key, {
      id: "pub1",
      path: "Books/Public/OpenBook.md",
      tags: ["public-tag"],
      content: "Public chapter secretword",
      attachments: [{ id: "att-pub", path: "2026-12-01/pub.png", mimeType: "image/png", size: PNG.byteLength }],
    }));
    await store.putRecordChecked(makeKeptRecord(rec.key, {
      id: "sec1",
      path: "Books/Secret/HiddenBook.md",
      tags: ["secret-tag"],
      content: "Secret chapter secretword",
      attachments: [{ id: "att-sec", path: "2026-12-01/sec.png", mimeType: "image/png", size: PNG.byteLength }],
    }));
    await store.putRecordChecked(makeKeptRecord(rec.key, {
      id: "priv1",
      path: "Private/Diary.md",
      tags: ["diary-tag"],
      content: "Private diary secretword",
      attachments: [{ id: "att-priv", path: "2026-12-01/priv.png", mimeType: "image/png", size: PNG.byteLength }],
    }));
    await store.putFileChecked({ vault: rec.key, who: WHO, recordId: "pub1", path: "2026-12-01/pub.png", mimeType: "image/png", size: PNG.byteLength, bytes: PNG.slice().buffer, syncedAt: 1000 }, "Books/Public/OpenBook.md");
    await store.putFileChecked({ vault: rec.key, who: WHO, recordId: "sec1", path: "2026-12-01/sec.png", mimeType: "image/png", size: PNG.byteLength, bytes: PNG.slice().buffer, syncedAt: 1000 }, "Books/Secret/HiddenBook.md");
    await store.putFileChecked({ vault: rec.key, who: WHO, recordId: "priv1", path: "2026-12-01/priv.png", mimeType: "image/png", size: PNG.byteLength, bytes: PNG.slice().buffer, syncedAt: 1000 }, "Private/Diary.md");
  });

  afterEach(() => {
    setDeviceKept(null);
    vi.restoreAllMocks();
  });

  function appletA() {
    const outbox = createOutboxStore(memoryBackend());
    const mod = createVaultModule(offlineDeps(), {
      name: rec.vault,
      kept: appletKept(rec, `${rec.key}\u0000appletA`, store),
      local: localVaultReads(rec, store, outbox, { isOffline: () => true }),
    });
    const router = createRouter([mod]);
    // Applet A ONLY has read access to Books/Public/
    const grant = { "vault.read": ["Books/Public/"] };
    return {
      fetch: (path: string) => router.call("vault", "fetch", { method: "GET", path, headers: {}, body: null }, grant) as Promise<{ status: number; body: string; headers: Record<string, string> }>,
      call: (method: string, params: Record<string, unknown>) => router.call("vault", method, params, grant),
    };
  }

  it("applet A can read its own granted subfolder offline, but NEVER sees applet B's broader kept records in lists, search, lookup, tags, or vault.file", async () => {
    const a = appletA();

    // 1. Folder list returns ONLY Books/Public/OpenBook.md
    const listRes = await a.fetch("/api/notes?include_content=true&include_metadata=true");
    expect(listRes.status).toBe(200);
    const listed = JSON.parse(listRes.body) as { id: string; path: string }[];
    expect(listed.map((n) => n.id)).toEqual(["pub1"]);

    // 2. Local search for "secretword" (present in all 3 records) returns ONLY pub1
    const searchRes = await a.fetch("/api/notes?search=secretword&include_metadata=true");
    expect(searchRes.status).toBe(200);
    expect(searchRes.headers["x-parachute-local-search"]).toBe("1");
    expect((JSON.parse(searchRes.body) as { id: string }[]).map((n) => n.id)).toEqual(["pub1"]);

    // 3. Direct path_prefix outside grant is refused (403 out_of_scope)
    const outsidePrefix = await a.fetch("/api/notes?path_prefix=Private/");
    expect(outsidePrefix.status).toBe(403);
    const parentPrefix = await a.fetch("/api/notes?path_prefix=Books/");
    expect(parentPrefix.status).toBe(403);

    // 4. Direct ID lookup for applet B's kept records answers as an id that exists nowhere (no leak)
    const nowhere = await a.fetch("/api/notes/no-such-id");
    expect((await a.fetch("/api/notes/sec1")).status).toBe(nowhere.status);
    expect((await a.fetch("/api/notes/priv1")).status).toBe(nowhere.status);
    expect((await a.fetch("/api/notes/sec1")).body).toBe(nowhere.body);
    expect((await a.fetch("/api/notes/pub1")).status).toBe(200);

    // 5. Tag counts include ONLY public-tag, never secret-tag or diary-tag
    const tagsRes = await a.fetch("/api/tags");
    expect(tagsRes.status).toBe(200);
    expect(JSON.parse(tagsRes.body)).toEqual([{ name: "public-tag", count: 1 }]);

    // 6. vault.file serves pub.png offline from kept bytes, and answers sec.png / priv.png as a file that exists nowhere
    const pubFile = (await a.call("file", { id: "pub1", path: "2026-12-01/pub.png" })) as { bytes: ArrayBuffer; type: string };
    expect(pubFile.type).toBe("image/png");
    expect(pubFile.bytes.byteLength).toBe(PNG.byteLength);

    const said = async (p: Promise<unknown>) => p.then(() => "served", (e: { code?: string; message?: string }) => `${e.code}: ${e.message}`);
    const none = await said(a.call("file", { id: "no-such-id", path: "2026-12-01/sec.png" }));
    expect(none).not.toBe("served");
    expect(await said(a.call("file", { id: "sec1", path: "2026-12-01/sec.png" }))).toBe(none);
    expect(await said(a.call("file", { id: "priv1", path: "2026-12-01/priv.png" }))).toBe(none);
  });

  it("vault.keep and vault.kept refuse folders outside the applet's read grants; vault.unkeep only lets go of its own keep", async () => {
    const a = appletA();

    // Refuses keeping Private/ or broader Books/
    await expect(a.call("keep", { pathPrefix: "Private/", files: "all" })).rejects.toMatchObject({ code: "out_of_scope" });
    await expect(a.call("keep", { pathPrefix: "Books/", files: "all" })).rejects.toMatchObject({ code: "out_of_scope" });
    // unkeep only lets go of its own keep: applet B's Private/ stays kept
    await a.call("unkeep", { pathPrefix: "Private/" });
    expect(store.getFolder(rec.key, "Private/")?.keepers).toEqual([`${rec.key}\u0000appletB`]);

    // vault.kept() never leaks Private/ or Books/ (which are outside Books/Public/)
    expect(await a.call("kept", {})).toEqual([]);

    // Keeping a subfolder inside Books/Public/ succeeds and shows up in vault.kept()
    const kept = (await a.call("keep", { pathPrefix: "Books/Public/", files: "all" })) as { pathPrefix: string; files: string };
    expect(kept.pathPrefix).toBe("Books/Public/");
    expect(kept.files).toBe("all");
    expect(((await a.call("kept", {})) as { pathPrefix: string }[]).map((x) => x.pathPrefix)).toEqual(["Books/Public/"]);
  });

  it("outside a kept folder while offline: falls back to Tier-1 readCache if present, else returns plain 'not on this device' error", async () => {
    const outbox = createOutboxStore(memoryBackend());
    const grant = { "vault.read": ["Unkept/"] };

    // Case 1: no Tier-1 cache hit -> returns plain "not on this device"
    const modNoCache = createVaultModule(offlineDeps(), {
      name: rec.vault,
      local: localVaultReads(rec, store, outbox, { isOffline: () => true }),
    });
    const r1 = createRouter([modNoCache]);
    const miss = (await r1.call("vault", "fetch", { method: "GET", path: "/api/notes?path_prefix=Unkept/&include_metadata=true", headers: {}, body: null }, grant)) as { status: number; body: string };
    expect(miss.status).toBe(502);
    expect(JSON.parse(miss.body).message).toBe("not on this device");

    // Case 2: Tier-1 readCache (`deps.kept`) has a cached response -> serves Tier-1 fallback!
    const tier1: VaultDeps["kept"] = {
      listPaths: async () => [{ id: "u1", path: "Unkept/Cached.md", updatedAt: "2026-12-01T00:00:00Z" }],
      getNote: async () => ({ id: "u1", path: "Unkept/Cached.md", content: "From Tier-1", tags: [], metadata: {} }),
      search: async () => [],
      listFields: async () => [{ id: "u1", path: "Unkept/Cached.md", tags: [], metadata: {}, updatedAt: "2026-12-01T00:00:00Z" }],
      list: async () => [{ id: "u1", path: "Unkept/Cached.md", content: "From Tier-1", tags: [], metadata: {} }],
      query: async () => [{ id: "u1", path: "Unkept/Cached.md", content: "From Tier-1", tags: [], metadata: {} }],
    };
    const modWithTier1 = createVaultModule(offlineDeps(tier1), {
      name: rec.vault,
      local: localVaultReads(rec, store, outbox, { isOffline: () => true }),
    });
    const r2 = createRouter([modWithTier1]);
    const hit = (await r2.call("vault", "fetch", { method: "GET", path: "/api/notes?path_prefix=Unkept/&include_metadata=true", headers: { "x-parachute-redraws": "1" }, body: null }, grant)) as { status: number; body: string };
    expect(hit.status).toBe(200);
    expect((JSON.parse(hit.body) as { id: string }[]).map((n) => n.id)).toEqual(["u1"]);
  });
});

describe("§4.1 Lifecycle boundaries: sign-out wipe, 401/403 lock vs wipe, applet revoke", () => {
  let store: KeptStore;

  beforeEach(() => {
    localStorage.clear();
    store = createKeptStore(memoryKeptBackend(), { defaultCap: () => 50 * 1024 * 1024 });
    setDeviceKept(store);
    vi.stubGlobal("fetch", (async () => new Response("", { status: 200 })) as typeof fetch);
  });

  afterEach(() => {
    setDeviceKept(null);
    vi.unstubAllGlobals();
  });

  it("signing out of a vault wipes ALL kept folders, records & files for that vault only", async () => {
    const v1 = makeVaultRec("mine");
    const v2 = makeVaultRec("other");
    setWhose(v1, "mine");
    setWhose(v2, "mine");

    await store.keepFolder({ vault: v1.key, who: WHO, pathPrefix: "Books/", filesMode: "all", keeper: USER_KEEPER });
    await store.putRecordChecked(makeKeptRecord(v1.key, { id: "r1", path: "Books/A.md", content: "A" }));
    await store.putFileChecked({ vault: v1.key, who: WHO, recordId: "r1", path: "2026-12-01/a.png", mimeType: "image/png", size: PNG.byteLength, bytes: PNG.slice().buffer, syncedAt: 1000 }, "Books/A.md");

    await store.keepFolder({ vault: v2.key, who: WHO, pathPrefix: "Notes/", filesMode: "none", keeper: USER_KEEPER });
    await store.putRecordChecked(makeKeptRecord(v2.key, { id: "r2", path: "Notes/B.md", content: "B" }));

    signOutVault(v1);
    await vi.waitFor(async () => {
      expect(store.foldersForVault(v1.key)).toEqual([]);
      expect(await store.listRecords(v1.key)).toEqual([]);
      expect(await store.listFileMetas(v1.key)).toEqual([]);
    });

    // Other vault's kept data stays untouched
    expect(store.foldersForVault(v2.key)).toHaveLength(1);
    expect(await store.listRecords(v2.key)).toHaveLength(1);
  });

  it("refused sign-in (401/403) WIPES someone else's shared vault", async () => {
    const shared = makeVaultRec("friends");
    setWhose(shared, "theirs");

    await store.keepFolder({ vault: shared.key, who: WHO, pathPrefix: "Shared/", filesMode: "all", keeper: USER_KEEPER });
    await store.putRecordChecked(makeKeptRecord(shared.key, { id: "s1", path: "Shared/Doc.md", content: "Shared secret" }));
    await store.putFileChecked({ vault: shared.key, who: WHO, recordId: "s1", path: "2026-12-01/s.png", mimeType: "image/png", size: PNG.byteLength, bytes: PNG.slice().buffer, syncedAt: 1000 }, "Shared/Doc.md");

    const action = await handleVaultAuthRefused(shared.key, { store, rec: shared });
    expect(action).toBe("wiped");
    expect(store.foldersForVault(shared.key)).toEqual([]);
    expect(await store.listRecords(shared.key)).toEqual([]);
    expect(await store.listFileMetas(shared.key)).toEqual([]);
  });

  it("refused sign-in (401/403) LOCKS your own vault: bytes remain on disk, nothing is served to applets until unlocked", async () => {
    const own = makeVaultRec("personal");
    setWhose(own, "mine");

    await store.keepFolder({ vault: own.key, who: WHO, pathPrefix: "Books/", filesMode: "all", keeper: USER_KEEPER });
    await store.updateFolder(own.key, "Books/", { state: "ready", syncedAt: 1234 });
    await store.putRecordChecked(makeKeptRecord(own.key, {
      id: "b1",
      path: "Books/Dune.md",
      content: "Arrakis",
      attachments: [{ id: "a1", path: "2026-12-01/cover.png", mimeType: "image/png", size: PNG.byteLength }],
    }));
    await store.putFileChecked({ vault: own.key, who: WHO, recordId: "b1", path: "2026-12-01/cover.png", mimeType: "image/png", size: PNG.byteLength, bytes: PNG.slice().buffer, syncedAt: 1000 }, "Books/Dune.md");

    const action = await handleVaultAuthRefused(own.key, { store, rec: own });
    expect(action).toBe("locked");

    // Folder is locked, NOT wiped (bytes stay on disk!)
    expect(store.getFolder(own.key, "Books/")?.state).toBe("locked");
    expect(await store.listRecords(own.key)).toHaveLength(1);
    expect(await store.listFileMetas(own.key)).toHaveLength(1);

    // While locked, an applet querying offline gets NO records and NO files!
    const outbox = createOutboxStore(memoryBackend());
    const mod = createVaultModule(offlineDeps(), {
      name: own.vault,
      local: localVaultReads(own, store, outbox, { isOffline: () => true }),
    });
    const router = createRouter([mod]);
    const grant = { "vault.read": ["Books/"] };

    const res = (await router.call("vault", "fetch", { method: "GET", path: "/api/notes?path_prefix=Books/&include_content=true", headers: {}, body: null }, grant)) as { status: number; body: string };
    expect(res.status).toBe(502);
    expect(JSON.parse(res.body).message).toBe("not on this device");
    await expect(router.call("vault", "file", { id: "b1", path: "2026-12-01/cover.png" }, grant)).rejects.toMatchObject({ message: "not on this device" });

    // Once user signs in again and vault is unlocked, kept records & files are served again!
    expect(await store.unlockVault(own.key)).toBe(true);
    expect(store.getFolder(own.key, "Books/")?.state).toBe("ready");

    const after = (await router.call("vault", "fetch", { method: "GET", path: "/api/notes?path_prefix=Books/&include_content=true", headers: {}, body: null }, grant)) as { status: number; body: string };
    expect(after.status).toBe(200);
    expect((JSON.parse(after.body) as { id: string }[]).map((n) => n.id)).toEqual(["b1"]);
    const fileAfter = (await router.call("vault", "file", { id: "b1", path: "2026-12-01/cover.png" }, grant)) as { bytes: ArrayBuffer; type: string };
    expect(fileAfter.type).toBe("image/png");
  });

  it("revoking an applet removes folders kept ONLY by that applet, while preserving folders shared with another applet or the user", async () => {
    const v = makeVaultRec("home");
    setWhose(v, "mine");

    const subA = `${v.key}\u0000appA`;
    const subB = `${v.key}\u0000appB`;

    // Solo/ kept only by applet A
    await store.keepFolder({ vault: v.key, who: WHO, pathPrefix: "Solo/", filesMode: "all", keeper: subA });
    await store.putRecordChecked(makeKeptRecord(v.key, { id: "solo1", path: "Solo/One.md", content: "Only A" }));

    // SharedByApplets/ kept by both A and B
    await store.keepFolder({ vault: v.key, who: WHO, pathPrefix: "SharedByApplets/", filesMode: "none", keeper: subA });
    await store.keepFolder({ vault: v.key, who: WHO, pathPrefix: "SharedByApplets/", filesMode: "none", keeper: subB });
    await store.putRecordChecked(makeKeptRecord(v.key, { id: "sh1", path: "SharedByApplets/Both.md", content: "A and B" }));

    // SharedWithUser/ kept by A and the user
    await store.keepFolder({ vault: v.key, who: WHO, pathPrefix: "SharedWithUser/", filesMode: "none", keeper: subA });
    await store.keepFolder({ vault: v.key, who: WHO, pathPrefix: "SharedWithUser/", filesMode: "none", keeper: USER_KEEPER });
    await store.putRecordChecked(makeKeptRecord(v.key, { id: "su1", path: "SharedWithUser/Mine.md", content: "A and user" }));

    const removed = await revokeAppletKept(subA, store);
    expect(removed).toEqual(["Solo/"]);

    // Solo/ and its record are gone
    expect(store.getFolder(v.key, "Solo/")).toBeNull();
    expect(await store.getRecord(v.key, "solo1")).toBeNull();

    // Shared folders remain, with subA stripped from their keepers
    expect(store.getFolder(v.key, "SharedByApplets/")?.keepers).toEqual([subB]);
    expect(await store.getRecord(v.key, "sh1")).not.toBeNull();

    expect(store.getFolder(v.key, "SharedWithUser/")?.keepers).toEqual([USER_KEEPER]);
    expect(await store.getRecord(v.key, "su1")).not.toBeNull();
  });
});

describe("a kept record's attachments offline (review, T-684)", () => {
  afterEach(() => { setDeviceKept(null); });

  it("lists them where its folder keeps files, and says not on this device where it keeps none (never an empty list)", async () => {
    localStorage.clear();
    const store = createKeptStore(memoryKeptBackend(), { defaultCap: () => 50 * 1024 * 1024 });
    setDeviceKept(store);
    const rec = makeVaultRec("attachments-vault");
    setWhose(rec, "mine");
    await store.keepFolder({ vault: rec.key, who: WHO, pathPrefix: "Photos/", filesMode: "all", keeper: `${rec.key}\u0000a` });
    await store.keepFolder({ vault: rec.key, who: WHO, pathPrefix: "Notes/", filesMode: "none", keeper: `${rec.key}\u0000a` });
    for (const p of ["Photos/", "Notes/"]) await store.updateFolder(rec.key, p, { state: "ready", syncedAt: 1000, complete: true });
    await store.putRecordChecked(makeKeptRecord(rec.key, { id: "ph1", path: "Photos/Lake.md", attachments: [{ id: "att-lake", path: "2026-12-01/lake.png", mimeType: "image/png", size: 10 }] }));
    await store.putRecordChecked(makeKeptRecord(rec.key, { id: "nt1", path: "Notes/Trip.md", attachments: [] }));
    const mod = createVaultModule(offlineDeps(), { name: rec.vault, local: localVaultReads(rec, store, createOutboxStore(memoryBackend()), { isOffline: () => true }) });
    const router = createRouter([mod]);
    const grant = { "vault.read": ["Photos/", "Notes/"] };
    const listed = await router.call("vault", "attachments", { id: "ph1" }, grant) as { path: string }[];
    expect(listed.map((a) => a.path)).toEqual(["2026-12-01/lake.png"]);
    await expect(router.call("vault", "attachments", { id: "nt1" }, grant)).rejects.toThrow(/not on this device/);
  });
});
