// Changes (T-476): reading what changed from the hub's history, and putting a change back. What it may never put back
// (code, the app's own records), what asks the person first (what comes back published), and how a version becomes a
// change (version k is the record before write k; its after is version k+1 or the record now).
import { describe, expect, it } from "vitest";
import { createVaultsModule, type VaultsDeps } from "./modules/vaults";
import { createRouter } from "./router";
import { countChanged, readChanges, readWriters, writer, writerName, type PeopleNames, type Writers } from "./changes";
import { cloudClientName, cloudOwnName } from "../vault/oauth";
import { NOTION_SOURCE } from "../kit/notion";

type Call = { method: string; path: string; body?: unknown };

/** A hub with records (by id), their versions (newest first) and deleted records. */
function hub(opts: { records?: Record<string, Record<string, unknown>>; versions?: Record<string, Record<string, unknown>[]>; deleted?: Record<string, unknown>[] | "refused"; yes?: boolean; self?: string;
  /** what `GET /writers` answers (absent: 404, as a released core) */ writers?: Record<string, unknown>[]; receipts?: Record<string, unknown>[]; account?: string }) {
  const calls: Call[] = [];
  const asked: string[] = [];
  const records = opts.records ?? {}, versions = opts.versions ?? {};
  const deps: VaultsDeps = {
    list: () => [{ key: "home", name: "home", host: "hub.example", mine: true, home: true, level: "write", connector: "https://hub.example/vault/home/mcp", view: null, reach: "this-device" }],
    door: async () => "records",
    applets: async () => [],
    self: () => opts.self ?? null,
    account: () => opts.account ?? null,
    async request(_v, method, path, body) {
      calls.push({ method, path, body });
      if (path.startsWith("/types")) return [];
      if (path === "/writers") { if (!opts.writers) throw Object.assign(new Error("404 not found"), { status: 404 }); return { writers: opts.writers }; }
      if (path.startsWith("/records?") && path.includes("tag=parachute-receipt")) return { records: opts.receipts ?? [] };
      if (path.startsWith("/history/deleted")) { if (opts.deleted === "refused") throw Object.assign(new Error("403 insufficient_scope"), { status: 403 }); return { notes: opts.deleted ?? [], total: 0 }; }
      const ver = /^\/records\/([^/?]+)\/versions\/(\d+)$/.exec(path);
      if (ver) { const v = (versions[ver[1]] ?? []).find((x) => x.version_ix === Number(ver[2])); if (!v) throw Object.assign(new Error("404 not found"), { status: 404 }); return v; }
      const list = /^\/records\/([^/?]+)\/versions/.exec(path);
      if (list) return { versions: versions[list[1]] ?? [], total: (versions[list[1]] ?? []).length };
      const one = /^\/records\/([^/?]+)/.exec(path);
      if (method === "GET" && one) { const r = records[decodeURIComponent(one[1])]; if (!r) throw Object.assign(new Error("404 not found"), { status: 404 }); return r; }
      if (method === "GET") return Object.values(records);
      return { id: "x", path: "X", types: [], tags: [], fields: {} };
    },
    watch: () => () => {},
    access: async () => ({ level: "write", mine: true, home: true, hub: "https://hub.example", connector: "", applets: [] }),
    revoke: async () => {}, readOnly: async () => {},
    confirm: async (q) => { asked.push(q.title); return (opts.yes ?? true) ? "yes" : "no"; },
    emit: () => {},
  };
  const router = createRouter([createVaultsModule(["vaults"], deps)]);
  const call = (method: string, params: unknown) => router.call("vaults", method, params, {}, { charge() {}, closed: () => false });
  return { call, calls, asked, deps };
}
const soup = { id: "S", path: "Recipes/Soup", body: "by the AI", types: ["recipe"], tags: [], fields: { serves: 4 }, createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-21T09:05:00.000Z", createdBy: "u1", createdVia: "api", lastUpdatedBy: "u1", lastUpdatedVia: "key:claude" };
const v0 = { version_ix: 0, op: "update", path: "Recipes/Soup", body: "first", fields: { serves: 2 }, superseded_at: "2026-11-21T09:05:00.000Z", via: "key:claude", via_kind: "person", actor: "u1" };

describe("putting a change back", () => {
  it("restores the version before it, to the record as it is now, and asks nothing of a private record", async () => {
    const { call, calls, asked } = hub({ records: { S: soup }, versions: { S: [v0] } });
    await call("restore", { vault: "home", id: "S", ix: 0, if_updated_at: soup.updatedAt });
    expect(calls.find((c) => c.method === "POST")).toEqual({ method: "POST", path: "/records/S/restore", body: { version_ix: 0, if_updated_at: soup.updatedAt } });
    expect(asked).toEqual([]);
  });
  it("a record changed since it was read is refused as a conflict, and nothing is restored", async () => {
    const { call, calls } = hub({ records: { S: soup }, versions: { S: [v0] } });
    await expect(call("restore", { vault: "home", id: "S", ix: 0, if_updated_at: "2026-11-21T09:00:00.000Z" })).rejects.toMatchObject({ message: expect.stringMatching(/conflict/) });
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });
  it("a deleted record comes back from its tombstone with no if_updated_at; with one, it is a conflict", async () => {
    const tomb = { ...v0, op: "delete", version_ix: 1 };
    const { call, calls } = hub({ versions: { S: [tomb, v0] } });
    await call("restore", { vault: "home", id: "S", ix: 1 });
    expect(calls.find((c) => c.method === "POST")).toEqual({ method: "POST", path: "/records/S/restore", body: { version_ix: 1 } });
    await expect(hub({ versions: { S: [tomb, v0] } }).call("restore", { vault: "home", id: "S", ix: 1, if_updated_at: soup.updatedAt })).rejects.toMatchObject({ message: expect.stringMatching(/conflict/) });
  });
  it("never code, an applet's record or the app's own folders, live or deleted", async () => {
    const cases: [Record<string, Record<string, unknown>>, Record<string, unknown>][] = [
      [{ S: { ...soup, path: "Applets/Reading", extension: "tsx", tags: ["applet"] } }, { ...v0, path: "Applets/Reading", extension: "tsx" }],
      [{ S: { ...soup, tags: ["applet"] } }, v0],
      [{ S: { ...soup, path: "Parachute/Theme" } }, { ...v0, path: "Parachute/Theme" }],
      [{}, { ...v0, op: "delete", path: "Applets/Reading", extension: "html" }],
      [{}, { ...v0, op: "delete", path: ".parachute/keys" }],
    ];
    for (const [records, version] of cases) {
      const { call, calls } = hub({ records, versions: { S: [version] } });
      await expect(call("restore", { vault: "home", id: "S", ix: 0, ...(records.S ? { if_updated_at: soup.updatedAt } : {}) })).rejects.toMatchObject({ code: "out_of_scope" });
      expect(calls.some((c) => c.method === "POST")).toBe(false);
    }
  });
  it("what comes back published, or a change to a published record, asks the person first; a no restores nothing", async () => {
    const published = { ...v0, fields: { serves: 2, published: true } };
    const yes = hub({ records: { S: soup }, versions: { S: [published] } });
    await yes.call("restore", { vault: "home", id: "S", ix: 0, if_updated_at: soup.updatedAt });
    expect(yes.asked).toEqual(["Put back “Recipes/Soup”?"]);
    const no = hub({ records: { S: { ...soup, fields: { published: true } } }, versions: { S: [v0] }, yes: false });
    await expect(no.call("restore", { vault: "home", id: "S", ix: 0, if_updated_at: soup.updatedAt })).rejects.toMatchObject({ message: expect.stringMatching(/not_confirmed/) });
    expect(no.calls.some((c) => c.method === "POST")).toBe(false);
  });
  it("taking away a record an AI made is a plain delete (its tombstone is kept), judged on it as it is now", async () => {
    const { call, calls } = hub({ records: { S: soup }, versions: { S: [v0] } });
    await call("remove", { vault: "home", id: "S", if_updated_at: soup.updatedAt });
    expect(calls.find((c) => c.method === "DELETE")).toEqual({ method: "DELETE", path: "/records/S", body: undefined });
    await expect(hub({ records: { S: soup }, versions: { S: [v0] } }).call("remove", { vault: "home", id: "S", if_updated_at: "2020-01-01T00:00:00.000Z" })).rejects.toMatchObject({ message: expect.stringMatching(/conflict/) });
    await expect(hub({ records: { S: { ...soup, tags: ["applet"] } } }).call("remove", { vault: "home", id: "S", if_updated_at: soup.updatedAt })).rejects.toMatchObject({ code: "out_of_scope" });
  });
  it("comparing never hands over an applet's code", async () => {
    const { call } = hub({ records: { S: { ...soup, path: "Applets/Reading", extension: "tsx" } }, versions: { S: [{ ...v0, path: "Applets/Reading", extension: "tsx" }] } });
    await expect(call("compare", { vault: "home", id: "S", before: 0, after: null })).rejects.toMatchObject({ code: "out_of_scope" });
  });
});

describe("reading what changed", () => {
  const get = (h: ReturnType<typeof hub>) => (p: string) => h.deps.request("home", "GET", p);
  const own = () => null;
  it("each kept version is a change by the key that made the next write; its after is the version above it, or now", async () => {
    const v1 = { ...v0, version_ix: 1, op: "restore", superseded_at: "2026-11-21T09:30:00.000Z", via: "key:0f8a6c2e-1111-4222-8333-944455556666" };
    const h = hub({ records: { S: soup }, versions: { S: [v1, v0] }, self: "0f8a6c2e-1111-4222-8333-944455556666" });
    const page = await readChanges({ get: get(h), door: "records", since: "2026-11-20T00:00:00.000Z", charge: () => {}, self: (via) => via === "key:0f8a6c2e-1111-4222-8333-944455556666", own });
    expect(page.changes.map((c) => [c.op, c.who, c.before, c.after])).toEqual([["restored", "You, here", 1, null], ["changed", "claude", 0, 1]]);
    expect(page.deletes).toBe("shown");
  });
  it("a record made since is a change of its own; a record deleted since comes from the deleted list, its tombstone the change", async () => {
    const made = { ...soup, id: "N", path: "Inbox/New", createdAt: "2026-11-21T08:00:00.000Z", createdVia: "key:claude" };
    const tomb = { ...v0, version_ix: 0, op: "delete", path: "Recipes/Jam", superseded_at: "2026-11-21T09:10:00.000Z" };
    const h = hub({ records: { N: made }, versions: { J: [tomb] }, deleted: [{ id: "J", path: "Recipes/Jam", deleted_at: "2026-11-21T09:10:00.000Z", versions: 1 }] });
    const page = await readChanges({ get: get(h), door: "records", since: "2026-11-20T00:00:00.000Z", charge: () => {}, self: () => false, own });
    expect(page.changes.map((c) => [c.title, c.op, c.who, c.before, c.after, c.gone])).toEqual([["Jam", "deleted", "claude", 0, null, true], ["New", "created", "claude", null, null, false]]);
  });
  it("on a hub that lists deleted records only to its admin, deletes are said to be hidden, not left out silently", async () => {
    const h = hub({ records: { S: soup }, versions: { S: [v0] }, deleted: "refused" });
    expect((await readChanges({ get: get(h), door: "records", since: "2026-11-20T00:00:00.000Z", charge: () => {}, self: () => false, own })).deletes).toBe("hidden");
  });
  it("a writer reads as its key's name; an app the hub named for its client id, as an app", () => {
    expect(writerName("key:claude", false)).toBe("claude");
    expect(writerName("key:0f8a6c2e-1111-4222-8333-944455556666-2", false)).toBe("An app (0f8a6c2e)");
    expect(writerName("key:anything", true)).toBe("You, here");
    expect(writerName(null, false)).toBe("Not recorded");
  });
  it("a write by no named key says who it was in plain words: yours, another person's, or an app without a name; never REST, MCP or key", () => {
    const me = "u-aaron";
    // the person's own sign-in, or an app or token of theirs: for their account, by no named key
    expect(writerName("api", false, { by: me, account: me })).toBe("You, in another app");
    expect(writerName("mcp", false, { by: me, account: me })).toBe("You, in another app");
    // another account on the hub is a person, not an app
    expect(writerName("api", false, { by: "u-other", account: me })).toBe("Someone else on your hub");
    // the hub's own operator label is the operator, not another person
    expect(writerName("api", false, { by: "operator", account: me })).toBe("Your hub's operator");
    // a hub token's own label, nothing recorded, or an account this device can't tell: an app without a name
    for (const who of [{ by: "token:9f2", account: me }, { by: null, account: me }, { by: me, account: null }, undefined])
      for (const via of ["api", "mcp"]) expect(writerName(via, false, who)).toBe("An app without a name");
    for (const via of ["api", "mcp"]) expect(writerName(via, false, { by: "token:9f2", account: me })).not.toMatch(/REST|MCP|\bkey\b/i);
    // this device's Parachute is still "You, here", whatever the channel
    expect(writerName("api", true, { by: me, account: me })).toBe("You, here");
  });
  it("Changes groups an unnamed app by that name and says it is unnamed; a person's own write is theirs", async () => {
    const rec = (id: string, by: string) => ({ id, path: `Pantry/${id}`, createdAt: "2026-11-19T10:00:00.000Z", updatedAt: "2026-11-20T10:00:00.000Z", createdVia: "key:claude", createdBy: "u-aaron", lastUpdatedVia: "api", lastUpdatedBy: by });
    const ver = (by: string) => ({ version_ix: 0, superseded_at: "2026-11-20T10:00:00.000Z", op: "update", via: "api", actor: by, path: "x", body: "", fields: {} });
    const h = hub({ records: { A: rec("A", "token:9f2"), B: rec("B", "u-aaron") }, versions: { A: [ver("token:9f2")], B: [ver("u-aaron")] }, deleted: [] });
    const page = await readChanges({ get: (p) => h.deps.request("home", "GET", p), door: "records", since: "2026-11-20T00:00:00.000Z", charge: () => {}, self: () => false, account: "u-aaron", own: () => null });
    expect(page.changes.map((c) => [c.id, c.who, c.unnamed]).sort()).toEqual([["A", "An app without a name", true], ["B", "You, in another app", false]]);
  });
});

describe("a vault's people by name (sharing, docs/design/SHARING.md)", () => {
  const APP = "key:0f8a6c2e-1111-4222-8333-944455556666-3";
  const names: PeopleNames = { "u-aaron": { name: "Aaron", you: false }, "u-bo": { name: "Bo", you: true }, "u-cy": { name: null, you: false } };
  it("someone else, through their app, reads as their name; their AI key as theirs", () => {
    expect(writer("u-aaron", APP, false, names)).toBe("Aaron");
    expect(writer("u-aaron", "key:claude", false, names)).toBe("Aaron's claude");
    expect(writer("u-aaron", "mcp", false, names)).toBe("Aaron");
    expect(writer("u-aaron", "nostr:" + "ab".repeat(32), false, names)).toBe("Aaron");
  });
  it("your own writes: this device's as you; your AI by its key's name; your other sign-ins stay an app", () => {
    expect(writer("u-bo", APP, true, names)).toBe("You, here");
    expect(writer("u-bo", "key:claude", false, names)).toBe("claude");
    expect(writer("u-bo", APP, false, names)).toBe("An app (0f8a6c2e)");
  });
  it("no name known (an older hub, someone with no name, a stamp not of this vault): as the key reads", () => {
    expect(writer("u-aaron", APP, false, {})).toBe("An app (0f8a6c2e)");
    expect(writer("u-cy", "key:claude", false, names)).toBe("claude");
    expect(writer(null, "key:claude", false, names)).toBe("claude");
    expect(writer("u-zed", APP, false, names)).toBe("An app (0f8a6c2e)");
  });
  it("Changes asks the names once for the page and groups by them", async () => {
    const asked: string[][] = [];
    const h = hub({ records: { S: { id: "S", path: "Soup", createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-20T10:00:00.000Z" } },
      versions: { S: [{ version_ix: 1, superseded_at: "2026-11-20T10:00:00.000Z", op: "update", via: APP, actor: "u-aaron" }, { version_ix: 0, superseded_at: "2026-11-20T09:00:00.000Z", op: "update", via: APP, actor: "u-aaron" }] } });
    const page = await readChanges({ get: (p) => h.deps.request("home", "GET", p), door: "records", since: "2026-11-20T00:00:00.000Z", charge: () => {}, self: () => false, own: () => null,
      people: async (bys) => { asked.push(bys); return names; } });
    expect(asked).toEqual([["u-aaron"]]);
    expect(page.changes.map((c) => c.who)).toEqual(["Aaron", "Aaron"]);
  });
});

describe("who wrote, in plain words (T-476: the vault's writers, GET /api/writers)", () => {
  const CLAUDE = "key:3f2a0000-1111-4222-8333-944455556666", OTHER = "key:9b1c0000-1111-4222-8333-944455556666";
  const PHONE = "key:5e5e0000-1111-4222-8333-944455556666", MAC = "key:7a7a0000-1111-4222-8333-944455556666";
  const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36";
  const SAFARI_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";
  const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
  const ws = async (list: Record<string, unknown>[]) => readWriters(async () => ({ writers: list }));
  const names: PeopleNames = { "u-me": { name: "Aaron", you: true }, "u-bo": { name: "Bo", you: false } };
  it("one rule: you here, you elsewhere, a named app, someone else's; no name known reads as today", async () => {
    const w: Writers = await ws([
      { via: CLAUDE, name: "Claude", kind: "app" },
      { via: PHONE, name: cloudOwnName(ANDROID), kind: "person" },
      { via: MAC, name: cloudOwnName(SAFARI_MAC), kind: "person" },
      { via: "key:aaaa0000-1111-4222-8333-944455556666", name: null, kind: "person" },
      // an app with the app's own name but no kind the vault vouches for (a box): the words only, and only for your own writes
      { via: "key:bbbb0000-1111-4222-8333-944455556666", name: cloudClientName(IPHONE), kind: null },
      { via: "key:cccc0000-1111-4222-8333-944455556666", name: null, kind: "app" },
      { via: "key:helper", name: null, kind: "person" },
    ]);
    const cases: [string | null, string, boolean, string][] = [
      ["u-me", CLAUDE, true, "You, here"],
      ["u-me", PHONE, false, "You, on your phone"],
      ["u-me", MAC, false, "You, in Parachute on Mac"],
      ["u-me", "key:aaaa0000-1111-4222-8333-944455556666", false, "You, in Parachute on another device"],
      ["u-me", "key:bbbb0000-1111-4222-8333-944455556666", false, "You, on your phone"],
      ["u-zed", "key:bbbb0000-1111-4222-8333-944455556666", false, "Vault app on iPhone"],
      ["u-me", CLAUDE, false, "Claude"],
      ["u-bo", CLAUDE, false, "Bo's Claude"],
      ["u-bo", PHONE, false, "Bo"],
      // someone not named here (their name unknown), on their phone: never "you"
      ["u-zed", PHONE, false, "Parachute in Chrome on Android"],
      ["u-me", "key:cccc0000-1111-4222-8333-944455556666", false, "An app (cccc0000)"],
      ["u-me", "key:claude", false, "claude"],
      // a key the person minted by name is theirs too (a box says `person` of it): it reads by its name, not as a device
      ["u-me", "key:helper", false, "helper"],
      ["u-bo", "key:helper", false, "Bo's helper"],
    ];
    for (const [by, via, mine, want] of cases) expect([by, via, writer(by, via, mine, names, "u-me", w)]).toEqual([by, via, want]);
    // the label of a phone is only words: the vault saying "person" is what makes a writer you, never its name
    expect(cloudOwnName(ANDROID)).toBe("Parachute in Chrome on Android");
  });
  it("a vault that doesn't list its writers (404 on a released core, 403 for a tag-scoped reader, a failure): every writer as today", async () => {
    for (const fail of [Object.assign(new Error("404 not found"), { status: 404 }), Object.assign(new Error("403"), { status: 403 }), new Error("offline")]) {
      const w = await readWriters(async () => { throw fail; });
      expect(w.size).toBe(0);
      expect(writer("u-me", CLAUDE, false, names, "u-me", w)).toBe("An app (3f2a0000)");
    }
    expect((await readWriters(async () => ({ writers: [] }))).size).toBe(0);
  });
  it("two apps of one name are two writers: numbered, each its own run, and the screen asks the vault once", async () => {
    const now = Date.now(), at = (m: number) => new Date(now - m * 60_000).toISOString();
    const rec = (id: string) => ({ id, path: `Pantry/${id}`, createdAt: at(60 * 24 * 30), updatedAt: at(5) });
    const ver = (via: string, m: number) => ({ version_ix: 0, superseded_at: at(m), op: "update", via, actor: "u-me", path: "x", body: "", fields: {} });
    const PHONE2 = "key:6e6e0000-1111-4222-8333-944455556666";
    const h = hub({ records: { A: rec("A"), B: rec("B"), C: rec("C"), P: rec("P"), Q: rec("Q") },
      versions: { A: [ver(CLAUDE, 10)], B: [ver(OTHER, 20)], C: [ver("key:me0000aa-1111-4222-8333-944455556666", 30)], P: [ver(PHONE, 40)], Q: [ver(PHONE2, 41)] }, deleted: [],
      self: "me0000aa-1111-4222-8333-944455556666", account: "u-me", writers: [{ via: OTHER, name: "Claude", kind: "app" }, { via: CLAUDE, name: "Claude", kind: "app" },
        // two phones of the person's, read alike: still two writers, so putting back one's changes leaves the other's
        { via: PHONE, name: cloudOwnName(ANDROID), kind: "person" }, { via: PHONE2, name: cloudOwnName(ANDROID), kind: "person" }] });
    const since = new Date(now - 7 * 864e5).toISOString().replace(/\.\d+Z$/, ".000Z");
    const page = await h.call("changes", { vault: "home", since }) as { changes: { id: string; who: string; from: string }[] };
    const by = Object.fromEntries(page.changes.map((c) => [c.id, c]));
    // numbered by stamp, the same on every screen: CLAUDE (3f2a…) before OTHER (9b1c…)
    expect([by.A.who, by.B.who, by.C.who]).toEqual(["Claude", "Claude (2)", "You, here"]);
    expect(new Set([by.A.from, by.B.from, by.C.from]).size).toBe(3);
    expect([by.P.who, by.Q.who]).toEqual(["You, on your phone", "You, on your phone"]);
    expect(by.P.from).not.toBe(by.Q.from);
    // read again (an AI writing as you look): the writers aren't asked again
    await h.call("changes", { vault: "home", since });
    expect(h.calls.filter((c) => c.path === "/writers")).toHaveLength(1);
  });
  it("a released core answers 404 once for the screen: names as today, not asked again on every read", async () => {
    const now = Date.now(), since = new Date(now - 7 * 864e5).toISOString().replace(/\.\d+Z$/, ".000Z");
    const h = hub({ records: { A: { id: "A", path: "A", createdAt: new Date(now - 30 * 864e5).toISOString(), updatedAt: new Date(now - 6e5).toISOString() } },
      versions: { A: [{ version_ix: 0, superseded_at: new Date(now - 6e5).toISOString(), op: "update", via: CLAUDE, actor: "u-me" }] }, deleted: [] });
    for (let i = 0; i < 3; i++) expect(((await h.call("changes", { vault: "home", since })) as { changes: { who: string }[] }).changes.map((c) => c.who)).toEqual(["An app (3f2a0000)"]);
    await h.call("history", { vault: "home", id: "A" });
    expect(h.calls.filter((c) => c.path === "/writers")).toHaveLength(1);
  });
  it("records an import made are the import's (one read of its receipts), in a run of their own; not what it didn't make", async () => {
    const now = Date.now(), at = (m: number) => new Date(now - m * 60_000).toISOString(), since = new Date(now - 7 * 864e5).toISOString().replace(/\.\d+Z$/, ".000Z");
    const ME = "key:me0000aa-1111-4222-8333-944455556666";
    const made = (id: string, via: string) => ({ id, path: `Notion/${id}`, createdAt: at(30), updatedAt: at(30), createdVia: via, createdBy: "u-me" });
    const receipt = (id: string, name: string, source: string, ids: string[], via: string) => ({ id: `R-${id}`, path: `Parachute/Receipts/${id}`, createdVia: via, tags: ["parachute-receipt"],
      fields: { receipt: { contract: 1, id, name, version: 1, source, made: { types: {}, records: ids.map((x) => ({ path: `Notion/${x}`, id: x, updated_at: null })) } } } });
    const h = hub({ records: { N1: made("N1", ME), N2: made("N2", ME), X: made("X", CLAUDE), Y: made("Y", CLAUDE) }, deleted: [], self: "me0000aa-1111-4222-8333-944455556666",
      writers: [{ via: CLAUDE, name: "Claude", kind: "app" }],
      // the Notion import's receipt, and one an AI wrote claiming a record it didn't make the import's (Y is Claude's; the receipt is this device's)
      receipts: [receipt("notion-1", "Notion: Recipes", NOTION_SOURCE, ["N1", "N2", "Y"], ME), receipt("garden", "Garden: starter", "https://example.com/garden", ["X"], CLAUDE)] });
    const page = await h.call("changes", { vault: "home", since }) as { changes: { id: string; who: string; from: string }[] };
    const by = Object.fromEntries(page.changes.map((c) => [c.id, c]));
    expect([by.N1.who, by.N2.who, by.X.who, by.Y.who]).toEqual(["The Notion import", "The Notion import", "The Garden import", "Claude"]);
    expect(by.N1.from).toBe(by.N2.from);
    expect(by.N1.from).not.toBe("self");
    expect(by.X.from).not.toBe(by.Y.from);
    expect(h.calls.filter((c) => c.path.includes("tag=parachute-receipt"))).toHaveLength(1);
    // the record's made-by line says the same
    expect(((await h.call("get", { vault: "home", id: "N1" })) as { madeBy: string; madeMine: boolean })).toMatchObject({ madeBy: "The Notion import", madeMine: true });
  });
  it("Home's line names writers by the same rule", async () => {
    const now = new Date().toISOString();
    const r = await countChanged({ get: async (p) => (p.startsWith("/records?") ? { records: [{ id: "A", path: "A", updatedAt: now, lastUpdatedVia: CLAUDE, lastUpdatedBy: "u-me" }, { id: "B", path: "B", updatedAt: now, lastUpdatedVia: PHONE, lastUpdatedBy: "u-me" }] } : {}),
      door: "records", since: "2026-01-01T00:00:00.000Z", charge: () => {}, self: () => false, own: () => null, account: "u-me",
      writers: () => ws([{ via: CLAUDE, name: "Claude", kind: "app" }, { via: PHONE, name: cloudOwnName(ANDROID), kind: "person" }]) });
    expect([...r.names.keys()].sort()).toEqual(["Claude", "You, on your phone"]);
  });
});

describe("what the review found (T-476 round 1)", () => {
  const get = (h: ReturnType<typeof hub>) => (p: string) => h.deps.request("home", "GET", p);
  it("a deleted record comes back at its tombstone's place: one deleted from the app's own folders isn't put back, whatever version is asked", async () => {
    const tomb = { ...v0, version_ix: 1, op: "delete", path: "Parachute/Approvals/x" };
    const { call, calls } = hub({ versions: { S: [tomb, { ...v0, path: "Recipes/Soup" }] } });
    await expect(call("restore", { vault: "home", id: "S", ix: 0 })).rejects.toMatchObject({ code: "out_of_scope" });
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });
  it("a hub with no deleted list at all (404) shows edits, and says deletes are hidden", async () => {
    const h = hub({ records: { S: soup }, versions: { S: [v0] } });
    const orig = h.deps.request;
    h.deps.request = async (v, m, p, b) => { if (p.startsWith("/history/deleted")) throw Object.assign(new Error("404 not found"), { status: 404 }); return orig(v, m, p, b); };
    const page = await readChanges({ get: get(h), door: "records", since: "2026-11-20T00:00:00.000Z", charge: () => {}, self: () => false, own: () => null });
    expect(page.deletes).toBe("hidden");
    expect(page.changes).toHaveLength(1);
  });
  it("a deletion's after is nothing, and a put back that re-made it is marked: putting that back deletes it again", async () => {
    const tomb = { ...v0, version_ix: 1, op: "delete", superseded_at: "2026-11-21T09:10:00.000Z" };
    const marker = { ...v0, version_ix: 2, op: "restore", superseded_at: "2026-11-21T09:20:00.000Z", via: "key:me" };
    const h = hub({ records: { S: soup }, versions: { S: [marker, tomb, v0] } });
    const page = await readChanges({ get: get(h), door: "records", since: "2026-11-20T00:00:00.000Z", charge: () => {}, self: () => false, own: () => null });
    const by = Object.fromEntries(page.changes.map((c) => [c.op, c]));
    expect(by.deleted.after).toBeNull();
    expect(by.restored.recreated).toBe(true);
    expect(by.changed.after).toBe(1);
    expect(by.changed.seen).toBe(soup.updatedAt);
  });
  it("the app's own records show when another writer changed them (an AI editing an approval), but not this device's own keeping", async () => {
    const approval = { ...soup, id: "A", path: "Parachute/Approvals/x", tags: ["parachute-approval"] };
    const h = hub({ records: { A: approval }, versions: { A: [{ ...v0, path: "Parachute/Approvals/x" }, { ...v0, version_ix: 0, via: "key:me", superseded_at: "2026-11-21T09:00:00.000Z" }].map((x, i) => ({ ...x, version_ix: 1 - i })) } });
    const own = () => "app" as const;
    const page = await readChanges({ get: get(h), door: "records", since: "2026-11-20T00:00:00.000Z", charge: () => {}, self: (via) => via === "key:me", own });
    expect(page.changes.map((c) => [c.who, c.own])).toEqual([["claude", true]]);
  });
  it("a put back where another record now is says so, and isn't read as a change meanwhile", async () => {
    const h = hub({ versions: { S: [{ ...v0, op: "delete", version_ix: 1 }, v0] } });
    const orig = h.deps.request;
    h.deps.request = async (v, m, p, b) => { if (m === "POST") throw new Error("409 path_conflict: Recipes/Soup is taken"); return orig(v, m, p, b); };
    await expect(h.call("restore", { vault: "home", id: "S", ix: 1 })).rejects.toMatchObject({ message: expect.stringMatching(/^path_taken/) });
  });
  it("Home's count: another writer's records, not this device's and not the app's own keeping; the writer who wrote last first", async () => {
    const recs = {
      a: { id: "a", path: "Notes/a", lastUpdatedVia: "key:claude", updatedAt: "2026-11-21T09:00:00.000Z", tags: [] },
      b: { id: "b", path: "Notes/b", lastUpdatedVia: "key:notes-bot", updatedAt: "2026-11-21T09:30:00.000Z", tags: [] },
      c: { id: "c", path: "Notes/c", lastUpdatedVia: "key:me", updatedAt: "2026-11-21T09:40:00.000Z", tags: [] },
      d: { id: "d", path: "Parachute/Settings", lastUpdatedVia: "key:other-device", updatedAt: "2026-11-21T09:50:00.000Z", tags: ["parachute-settings"] },
    };
    const h = hub({ records: recs, deleted: [{ id: "g", path: "Notes/g", deleted_at: "2026-11-21T09:45:00.000Z" }], versions: { g: [{ ...v0, op: "delete", path: "Notes/g", superseded_at: "2026-11-21T09:45:00.000Z" }] } });
    const { countChanged } = await import("./changes");
    const r = await countChanged({ get: get(h), door: "records", since: "2026-11-21T00:00:00.000Z", charge: () => {}, self: (via) => via === "key:me", own: (x) => (x.path.startsWith("Parachute/") ? "app" : null) });
    expect(r.count).toBe(3);
    expect([...r.names].sort((x, y) => (x[1] < y[1] ? 1 : -1)).map(([n]) => n)).toEqual(["claude", "notes-bot"]);
  });
});

describe("remove takes away only what putting back takes away (T-476 round 2)", () => {
  it("never a record this device's Parachute made, nor one with no maker recorded; one a put back re-made, yes", async () => {
    const mine = hub({ records: { S: { ...soup, createdVia: "key:0f8a6c2e-1111-4222-8333-944455556666" } }, versions: { S: [v0] }, self: "0f8a6c2e-1111-4222-8333-944455556666" });
    await expect(mine.call("remove", { vault: "home", id: "S", if_updated_at: soup.updatedAt })).rejects.toMatchObject({ code: "out_of_scope" });
    expect(mine.calls.some((c) => c.method === "DELETE")).toBe(false);
    const unknown = hub({ records: { S: { ...soup, createdVia: null } }, versions: { S: [v0] } });
    await expect(unknown.call("remove", { vault: "home", id: "S", if_updated_at: soup.updatedAt })).rejects.toMatchObject({ code: "out_of_scope" });
    const remade = hub({ records: { S: { ...soup, createdVia: "key:0f8a6c2e-1111-4222-8333-944455556666" } }, self: "0f8a6c2e-1111-4222-8333-944455556666",
      versions: { S: [{ ...v0, version_ix: 2, op: "restore" }, { ...v0, version_ix: 1, op: "delete" }, v0] } });
    await remade.call("remove", { vault: "home", id: "S", if_updated_at: soup.updatedAt });
    expect(remade.calls.some((c) => c.method === "DELETE")).toBe(true);
  });
  it("a vault that keeps no history: nothing is deleted, since nothing could bring it back", async () => {
    const h = hub({ records: { S: soup } });
    const orig = h.deps.request;
    h.deps.request = async (v, m, p, b) => { if (/\/versions/.test(p)) throw Object.assign(new Error("404 not found"), { status: 404 }); return orig(v, m, p, b); };
    await expect(h.call("remove", { vault: "home", id: "S", if_updated_at: soup.updatedAt })).rejects.toMatchObject({ code: "out_of_scope" });
    expect(h.calls.some((c) => c.method === "DELETE")).toBe(false);
  });
});
