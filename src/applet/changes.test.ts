// Changes (T-476): reading what changed from the hub's history, and putting a change back. What it may never put back
// (code, the app's own records), what asks the person first (what comes back published), and how a version becomes a
// change (version k is the record before write k; its after is version k+1 or the record now).
import { describe, expect, it } from "vitest";
import { createVaultsModule, type VaultsDeps } from "./modules/vaults";
import { createRouter } from "./router";
import { countChanged, makerOf, readChanges, readWriters, writer, writerName, type PeopleNames, type Writers } from "./changes";
import { cloudClientName, cloudOwnName } from "../vault/oauth";
import { NOTION_SOURCE } from "../kit/notion";
import { forgetWriters } from "../vault/writersKept";

type Call = { method: string; path: string; body?: unknown };

/** A hub with records (by id), their versions (newest first) and deleted records. */
function hub(opts: { records?: Record<string, Record<string, unknown>>; versions?: Record<string, Record<string, unknown>[]>; deleted?: Record<string, unknown>[] | "refused"; yes?: boolean; self?: string;
  /** what `GET /writers` answers (absent: 404, as a released core) */ writers?: Record<string, unknown>[]; receipts?: Record<string, unknown>[]; account?: string;
  /** the writers list answers only once this settles */ writersWait?: Promise<void> }) {
  const calls: Call[] = [];
  const asked: string[] = [];
  const emitted: string[] = [];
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
      if (path === "/writers") { if (opts.writersWait) await opts.writersWait; if (!opts.writers) throw Object.assign(new Error("404 not found"), { status: 404 }); return { writers: opts.writers }; }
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
    emit: (event) => { emitted.push(event); },
  };
  const router = createRouter([createVaultsModule(["vaults"], deps)]);
  const call = (method: string, params: unknown) => router.call("vaults", method, params, {}, { charge() {}, closed: () => false });
  return { call, calls, asked, deps, emitted };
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
  it("a note named by its id is called by its first line, as the notes list calls it, not \"A note from …\"", async () => {
    const ulid = "01KQ7Z3V9M4T2B8XJ6R5N1C0HD";
    const note = { ...soup, id: ulid, path: `Notes/${ulid}`, types: [], preview: "Call the roofer about the flashing", createdAt: "2026-11-21T08:00:00.000Z", createdVia: "key:claude" };
    const h = hub({ records: { [ulid]: note }, versions: { [ulid]: [{ ...v0, path: `Notes/${ulid}` }] } });
    const page = await readChanges({ get: get(h), door: "records", since: "2026-11-20T00:00:00.000Z", charge: () => {}, self: () => false, own });
    expect(page.changes.map((c) => c.title)).toEqual(["Call the roofer about the flashing", "Call the roofer about the flashing"]);
  });
  it("says how late an unread change can be (`until`): the next record past the page, or the next deletion; none when all is read (T-709)", async () => {
    const at = (k: number) => new Date(Date.parse("2026-11-21T09:59:59.000Z") - k * 1000).toISOString();
    // 21 records answered for a page of 20 (the hub's list is newest first): the 21st is the latest an unread one can be
    const recs = Object.fromEntries(Array.from({ length: 21 }, (_, k) => [`R${k}`, { ...soup, id: `R${k}`, path: `Beds/${k}`, createdAt: "2026-11-01T00:00:00.000Z", updatedAt: at(k) }]));
    const page = await readChanges({ get: get(hub({ records: recs })), door: "records", since: "2026-11-20T00:00:00.000Z", charge: () => {}, self: () => false, own });
    expect(page.more).toBe(true);
    expect(page.until).toBe(at(20));
    // 13 deletions for a page of 12: the 13th's time, the later of the two when both have more
    const gone = Array.from({ length: 13 }, (_, k) => ({ id: `D${k}`, path: `Old/${k}`, deleted_at: at(k * 2), versions: 1 }));
    const both = await readChanges({ get: get(hub({ records: recs, deleted: gone })), door: "records", since: "2026-11-20T00:00:00.000Z", charge: () => {}, self: () => false, own });
    expect(both.until).toBe(at(20));
    const onlyGone = await readChanges({ get: get(hub({ deleted: gone })), door: "records", since: "2026-11-20T00:00:00.000Z", charge: () => {}, self: () => false, own });
    expect([onlyGone.more, onlyGone.until]).toEqual([true, at(24)]);
    // one page holds it all: nothing unread
    const all = await readChanges({ get: get(hub({ records: { S: soup }, versions: { S: [v0] } })), door: "records", since: "2026-11-20T00:00:00.000Z", charge: () => {}, self: () => false, own });
    expect([all.more, all.until]).toEqual([false, null]);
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
    expect(writerName("api", false, { by: "u-other", account: me })).toBe("Someone else on your Parachute");
    // the hub's own operator label is the operator, not another person
    expect(writerName("api", false, { by: "operator", account: me })).toBe("Your Parachute's operator");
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
  const uuid = (p: string) => `key:${p}0000-1111-4222-8333-944455556666`;
  const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36";
  const SAFARI_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";
  const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
  const ws = async (list: Record<string, unknown>[]) => readWriters(async () => ({ writers: list }));
  const names: PeopleNames = { "u-me": { name: "Aaron", you: true }, "u-bo": { name: "Bo", you: false } };
  const since = () => new Date(Date.now() - 7 * 864e5).toISOString().replace(/\.\d+Z$/, ".000Z");
  const at = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
  it("one rule: you here; you elsewhere only on the vault's word (kind person); a named app; someone else's; no name known as today", async () => {
    const w: Writers = await ws([
      { via: CLAUDE, name: "Claude", kind: "app" },
      // Parachute's own app, which the vault says is the person's (Cloud: its own web app; a box: a key the person holds)
      { via: PHONE, name: cloudOwnName(ANDROID), kind: "person" },
      { via: MAC, name: cloudOwnName(SAFARI_MAC), kind: "person" },
      { via: uuid("aaaa"), name: null, kind: "person" },
      { via: uuid("dddd"), name: "Claude desktop", kind: "person" },
      // the app's own name, but the vault vouches for nothing: a name never makes a writer you
      { via: uuid("bbbb"), name: cloudClientName(IPHONE), kind: null },
      { via: uuid("eeee"), name: cloudOwnName(ANDROID), kind: "app" },
      { via: uuid("cccc"), name: null, kind: "app" },
      // a key the person minted by name: the vault says person of it too; it reads by its name
      { via: "key:helper", name: null, kind: "person" },
    ]);
    const cases: [string | null, string, boolean, string][] = [
      ["u-me", CLAUDE, true, "You, here"],
      ["u-me", PHONE, false, "You, on your phone"],
      [null, PHONE, false, "You, on your phone"],
      ["u-me", MAC, false, "You, in Parachute on Mac"],
      ["u-me", uuid("aaaa"), false, "You, in another app of yours"],
      ["u-me", uuid("dddd"), false, "You, in another app of yours"],
      ["u-me", uuid("bbbb"), false, "Vault app on iPhone (an app)"],
      [null, uuid("bbbb"), false, "Vault app on iPhone (an app)"],
      ["u-me", uuid("eeee"), false, "Parachute in Chrome on Android (an app)"],
      // someone not named here, on a key the vault says is a person's: never you (yours only on a positive match)
      ["u-zed", PHONE, false, "Someone else's Parachute"],
      ["u-me", CLAUDE, false, "Claude (an app)"],
      ["u-bo", CLAUDE, false, "Bo's Claude (an app)"],
      ["u-bo", PHONE, false, "Bo"],
      ["u-me", uuid("cccc"), false, "An app (cccc0000)"],
      ["u-me", "key:claude", false, "claude"],
      ["u-me", "key:helper", false, "helper"],
      ["u-bo", "key:helper", false, "Bo's helper"],
    ];
    for (const [by, via, mine, want] of cases) expect([by, via, writer(by, via, mine, names, "u-me", w)]).toEqual([by, via, want]);
  });
  it("a name an app chose never reads as a person, as you, or as the app's own words: look-alikes aren't shown, the rest carry the app mark", async () => {
    // not shown at all (the stamp's words instead): two scripts, an invisible character, the app's own words even with
    // accents, a person of the vault
    const hidden = ["Y\u043eu, here", "Y\u200bou, here", "You\u2060", "\u00ddou, here", "Y\u0301ou, here", "YOU", "  \u201cYou\u201d", "Your hub's operator", "Someone else on your hub",
      "The Notion import", "An app (3f2a0000)", "An app without a name", "A key (ab12cd34\u2026)", "An import", "Not recorded", "Bo", "Bo's Claude", "bo\u2019s phone", "Aaron", "Claude\u00a0desktop"];
    const vias = hidden.map((_, i) => uuid(`f${i.toString(16).padStart(3, "0")}`));
    const w: Writers = await ws(hidden.map((name, i) => ({ via: vias[i], name, kind: "app" })));
    hidden.forEach((name, i) => {
      const app = `An app (${vias[i].slice(4, 12)})`;
      expect([name, writer("u-me", vias[i], false, names, "u-me", w)]).toEqual([name, app]);
      expect([name, writer(null, vias[i], false, names, "u-me", w)]).toEqual([name, app]);
      // written for Bo: Bo, by the vault's word, never the name it chose
      expect([name, writer("u-bo", vias[i], false, names, "u-me", w)]).toEqual([name, "Bo"]);
    });
    // shown, never bare: with the app mark, also a name of another script, and one that looks numbered
    const shown = await ws([{ via: CLAUDE, name: "Claude", kind: "app" }, { via: OTHER, name: "Claude (2)", kind: "app" }, { via: uuid("1111"), name: "\u65e5\u8a18\u30a2\u30d7\u30ea", kind: "app" },
      { via: uuid("2222"), name: "Notes for you", kind: "app" }, { via: uuid("3333"), name: "Bobcat", kind: "app" }]);
    expect(writer("u-me", CLAUDE, false, names, "u-me", shown)).toBe("Claude (an app)");
    expect(writer("u-me", OTHER, false, names, "u-me", shown)).toBe("Claude (2) (an app)");
    expect(writer("u-me", uuid("1111"), false, names, "u-me", shown)).toBe("\u65e5\u8a18\u30a2\u30d7\u30ea (an app)");
    expect(writer("u-me", uuid("2222"), false, names, "u-me", shown)).toBe("Notes for you (an app)");
    expect(writer("u-me", uuid("3333"), false, names, "u-me", shown)).toBe("Bobcat (an app)");
    // a key the person minted by name and an app that named itself the same never read alike
    const alike = await ws([{ via: uuid("4444"), name: "claude", kind: "app" }]);
    expect(writer("u-me", "key:claude", false, names, "u-me", alike)).not.toBe(writer("u-me", uuid("4444"), false, names, "u-me", alike));
    // none of these is a "You…" label: only the app makes one, for a writer the vault says is the person's
    for (const via of vias) expect(writer("u-me", via, false, names, "u-me", w)).not.toMatch(/^you/i);
  });
  it("a vault that doesn't list its writers (404 on a released core, 403 for a tag-scoped reader, a failure): every writer as today", async () => {
    for (const fail of [Object.assign(new Error("404 not found"), { status: 404 }), Object.assign(new Error("403"), { status: 403 }), new Error("offline")]) {
      const w = await readWriters(async () => { throw fail; });
      expect(w.size).toBe(0);
      expect(writer("u-me", CLAUDE, false, names, "u-me", w)).toBe("An app (3f2a0000)");
    }
    expect((await readWriters(async () => ({ writers: [] }))).size).toBe(0);
  });
  it("two apps of one name are two writers; two phones read alike stay two writers", async () => {
    const rec = (id: string) => ({ id, path: `Pantry/${id}`, createdAt: at(60 * 24 * 30), updatedAt: at(5) });
    const ver = (via: string, m: number) => ({ version_ix: 0, superseded_at: at(m), op: "update", via, actor: "u-me", path: "x", body: "", fields: {} });
    const PHONE2 = uuid("6e6e");
    // OTHER (9b1c…) changed something first: it is "Claude", whatever the ids' order
    const h = hub({ records: { A: rec("A"), B: rec("B"), C: rec("C"), P: rec("P"), Q: rec("Q") },
      versions: { A: [ver(CLAUDE, 10)], B: [ver(OTHER, 20)], C: [ver("key:me0000aa-1111-4222-8333-944455556666", 30)], P: [ver(PHONE, 40)], Q: [ver(PHONE2, 41)] }, deleted: [],
      self: "me0000aa-1111-4222-8333-944455556666", account: "u-me", writers: [{ via: OTHER, name: "Claude", kind: "app" }, { via: CLAUDE, name: "Claude", kind: "app" },
        { via: PHONE, name: cloudOwnName(ANDROID), kind: "person" }, { via: PHONE2, name: cloudOwnName(ANDROID), kind: "person" }] });
    const page = await h.call("changes", { vault: "home", since: since() }) as { changes: { id: string; who: string; from: string }[] };
    const by = Object.fromEntries(page.changes.map((c) => [c.id, c]));
    // shown alike here; the screen numbers them by which changed first (applets/vault.tsx numberedWho, vaultChanges.test.ts)
    expect([by.B.who, by.A.who, by.C.who]).toEqual(["Claude (an app)", "Claude (an app)", "You, here"]);
    expect(new Set([by.A.from, by.B.from, by.C.from]).size).toBe(3);
    expect([by.P.who, by.Q.who]).toEqual(["You, on your phone", "You, on your phone"]);
    expect(by.P.from).not.toBe(by.Q.from);
    // read again (an AI writing as you look): the writers aren't asked again
    await h.call("changes", { vault: "home", since: since() });
    expect(h.calls.filter((c) => c.path === "/writers")).toHaveLength(1);
  });
  it("a released core answers 404 once for the screen: names as today, not asked again on every read", async () => {
    const h = hub({ records: { A: { id: "A", path: "A", createdAt: at(60 * 24 * 30), updatedAt: at(10) } },
      versions: { A: [{ version_ix: 0, superseded_at: at(10), op: "update", via: CLAUDE, actor: "u-me" }] }, deleted: [] });
    for (let i = 0; i < 3; i++) expect(((await h.call("changes", { vault: "home", since: since() })) as { changes: { who: string }[] }).changes.map((c) => c.who)).toEqual(["An app (3f2a0000)"]);
    await h.call("history", { vault: "home", id: "A" });
    expect(h.calls.filter((c) => c.path === "/writers")).toHaveLength(1);
  });
  it("what was kept of a vault's writers goes with its sign-in (sign-out, the vault removed)", async () => {
    const h = hub({ records: {}, deleted: [], writers: [] });
    await h.call("changes", { vault: "home", since: since() });
    forgetWriters("home");
    await h.call("changes", { vault: "home", since: since() });
    expect(h.calls.filter((c) => c.path === "/writers")).toHaveLength(2);
  });
  it("records an import made are the import's (one small read of its receipts); another writer's import says whose; not what it didn't make", async () => {
    const ME = "key:me0000aa-1111-4222-8333-944455556666";
    const made = (id: string, via: string) => ({ id, path: `Notion/${id}`, createdAt: at(30), updatedAt: at(30), createdVia: via, createdBy: "u-me" });
    const receipt = (id: string, name: string, source: string, ids: string[], via: string) => ({ id: `R-${id}`, path: `Parachute/Receipts/${id}`, createdVia: via, tags: ["parachute-receipt"],
      fields: { receipt: { contract: 1, id, name, version: 1, source, made: { types: {}, records: ids.map((x) => ({ path: `Notion/${x}`, id: x, updated_at: null })) } } } });
    const h = hub({ records: { N1: made("N1", ME), N2: made("N2", ME), X: made("X", CLAUDE), Y: made("Y", CLAUDE), Z: made("Z", CLAUDE) }, deleted: [], self: "me0000aa-1111-4222-8333-944455556666",
      writers: [{ via: CLAUDE, name: "Claude", kind: "app" }],
      // this device's Notion import, which lists Y too (Y is Claude's: not the import's); and an import Claude says it made
      receipts: [receipt("notion-1", "Notion: Recipes", NOTION_SOURCE, ["N1", "N2", "Y"], ME), receipt("garden", "Garden: starter", "https://example.com/garden", ["X"], CLAUDE),
        // a receipt whose name is the app's own words: no name ("An import"), never "The You, here import"
        receipt("odd", "You, here: x", "https://example.com/odd", ["Z"], CLAUDE)] });
    const page = await h.call("changes", { vault: "home", since: since() }) as { changes: { id: string; who: string; from: string }[] };
    const by = Object.fromEntries(page.changes.map((c) => [c.id, c]));
    expect([by.N1.who, by.N2.who, by.X.who, by.Y.who, by.Z.who]).toEqual(["The Notion import", "The Notion import", "The Garden import, by Claude (an app)", "Claude (an app)", "An import, by Claude (an app)"]);
    expect(by.N1.from).toBe(by.N2.from);
    expect(by.N1.from).not.toBe("self");
    expect(by.X.from).not.toBe(by.Y.from);
    const receipts = h.calls.filter((c) => c.path.includes("tag=parachute-receipt"));
    expect(receipts).toHaveLength(1);
    expect(receipts[0].path).toContain("limit=20");
    // the record's made-by line says the same, once the names are read
    expect(((await h.call("get", { vault: "home", id: "N1" })) as { madeBy: string; madeMine: boolean })).toMatchObject({ madeBy: "The Notion import", madeMine: true });
  });
  it("opening a record never waits on the writers: drawn with the stamp's words, then told to draw again once they are read", async () => {
    let open!: () => void;
    const h = hub({ records: { S: { ...soup, lastUpdatedVia: CLAUDE, updatedVia: CLAUDE, updatedBy: "u-me" } }, writers: [{ via: CLAUDE, name: "Claude", kind: "app" }], account: "u-me",
      writersWait: new Promise<void>((r) => { open = r; }) });
    const first = await h.call("get", { vault: "home", id: "S" }) as { changedBy: string };
    expect(first.changedBy).toBe("An app (3f2a0000)");
    expect(h.emitted).not.toContain("vault.fresh");
    open();
    await expect.poll(() => h.emitted).toContain("vault.fresh");
    expect(((await h.call("get", { vault: "home", id: "S" })) as { changedBy: string }).changedBy).toBe("Claude (an app)");
  });
  it("Home's line names writers by the same rule", async () => {
    const now = new Date().toISOString();
    const r = await countChanged({ get: async (p) => (p.startsWith("/records?") ? { records: [{ id: "A", path: "A", updatedAt: now, lastUpdatedVia: CLAUDE, lastUpdatedBy: "u-me" }, { id: "B", path: "B", updatedAt: now, lastUpdatedVia: PHONE, lastUpdatedBy: "u-me" }] } : {}),
      door: "records", since: "2026-01-01T00:00:00.000Z", charge: () => {}, self: () => false, own: () => null, account: "u-me",
      writers: () => ws([{ via: CLAUDE, name: "Claude", kind: "app" }, { via: PHONE, name: cloudOwnName(ANDROID), kind: "person" }]) });
    expect([...r.names.keys()].sort()).toEqual(["Claude (an app)", "You, on your phone"]);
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

describe("remove: what putting back takes away goes unasked; the person's own only by their Delete, after their yes (T-476 round 2, T-700)", () => {
  it("never a record this device's Parachute made, nor one with no maker recorded, by putting back; one a put back re-made, yes", async () => {
    const mine = hub({ records: { S: { ...soup, createdVia: "key:0f8a6c2e-1111-4222-8333-944455556666" } }, versions: { S: [v0] }, self: "0f8a6c2e-1111-4222-8333-944455556666" });
    await expect(mine.call("remove", { vault: "home", id: "S", if_updated_at: soup.updatedAt })).rejects.toMatchObject({ code: "out_of_scope" });
    expect(mine.calls.some((c) => c.method === "DELETE")).toBe(false);
    expect(mine.asked).toEqual([]);
    const unknown = hub({ records: { S: { ...soup, createdVia: null } }, versions: { S: [v0] } });
    await expect(unknown.call("remove", { vault: "home", id: "S", if_updated_at: soup.updatedAt })).rejects.toMatchObject({ code: "out_of_scope" });
    // another's record (putting its making back) goes without a sheet
    const theirs = hub({ records: { S: soup }, versions: { S: [v0] } });
    await theirs.call("remove", { vault: "home", id: "S", if_updated_at: soup.updatedAt });
    expect(theirs.asked).toEqual([]);
    expect(theirs.calls.some((c) => c.method === "DELETE")).toBe(true);
    const remade = hub({ records: { S: { ...soup, createdVia: "key:0f8a6c2e-1111-4222-8333-944455556666" } }, self: "0f8a6c2e-1111-4222-8333-944455556666",
      versions: { S: [{ ...v0, version_ix: 2, op: "restore" }, { ...v0, version_ix: 1, op: "delete" }, v0] } });
    await remade.call("remove", { vault: "home", id: "S", if_updated_at: soup.updatedAt });
    expect(remade.calls.some((c) => c.method === "DELETE")).toBe(true);
  });
  it("the person's own Delete (`ask`) asks on the app's own sheet whoever made it: no, nothing goes; yes, it goes", async () => {
    for (const createdVia of ["key:0f8a6c2e-1111-4222-8333-944455556666", null, "api"]) {
      const no = hub({ records: { S: { ...soup, createdVia } }, versions: { S: [v0] }, self: "0f8a6c2e-1111-4222-8333-944455556666", yes: false });
      await expect(no.call("remove", { vault: "home", id: "S", if_updated_at: soup.updatedAt, ask: true })).rejects.toThrow(/not_confirmed/);
      expect(no.asked).toEqual(["Delete “Recipes/Soup”?"]);
      expect(no.calls.some((c) => c.method === "DELETE")).toBe(false);
      const yes = hub({ records: { S: { ...soup, createdVia } }, versions: { S: [v0] }, self: "0f8a6c2e-1111-4222-8333-944455556666" });
      await yes.call("remove", { vault: "home", id: "S", if_updated_at: soup.updatedAt, ask: true });
      expect(yes.calls.filter((c) => c.method === "DELETE").map((c) => c.path)).toEqual(["/records/S"]);
    }
    await expect(hub({ records: { S: soup }, versions: { S: [v0] } }).call("remove", { vault: "home", id: "S", if_updated_at: soup.updatedAt, ask: false })).rejects.toMatchObject({ code: "bad_params" });
    // never the app's own, asked or not
    await expect(hub({ records: { S: { ...soup, tags: ["applet"] } }, versions: { S: [v0] } }).call("remove", { vault: "home", id: "S", if_updated_at: soup.updatedAt, ask: true })).rejects.toMatchObject({ code: "out_of_scope" });
  });
  it("a vault that keeps no history: nothing is deleted, since nothing could bring it back", async () => {
    const h = hub({ records: { S: soup } });
    const orig = h.deps.request;
    h.deps.request = async (v, m, p, b) => { if (/\/versions/.test(p)) throw Object.assign(new Error("404 not found"), { status: 404 }); return orig(v, m, p, b); };
    await expect(h.call("remove", { vault: "home", id: "S", if_updated_at: soup.updatedAt })).rejects.toMatchObject({ code: "out_of_scope" });
    expect(h.calls.some((c) => c.method === "DELETE")).toBe(false);
  });
});

// Made by (T-641): the person behind a stamp, and whether it was an AI or app of theirs, as the notes list tells them apart.
describe("makerOf: who made a record, for Made by", () => {
  const names: PeopleNames = { "u-bo": { name: "Bo", you: false }, "u-me": { name: "Aaron", you: true } };
  const writers: Writers = new Map([["key:bo-phone", { name: "Parachute in Chrome on Android", kind: "person" }], ["key:9b1d0000-0000-4000-8000-000000000000", { name: "Claude", kind: "app" }]]);
  it("you: this device, your account, or the stamp the vault says is yours; never an AI by being yours", () => {
    expect(makerOf("u-me", "key:self", true, names, "u-me", writers)).toEqual({ by: "u-me", via: "key:self", person: null, you: true, ai: false });
    expect(makerOf("u-me", "api", false, names, null, writers)).toMatchObject({ you: true, ai: false });
    expect(makerOf("u-me", "key:claude", false, names, "u-me", writers)).toMatchObject({ you: true, ai: true });
  });
  it("someone else: by their name; their own Parachute and a bare sign-in are them, a named key or an app is their AI", () => {
    expect(makerOf("u-bo", "key:bo-phone", false, names, "u-me", writers)).toEqual({ by: "u-bo", via: "key:bo-phone", person: "Bo", you: false, ai: false });
    expect(makerOf("u-bo", "key:3f2a0000-0000-4000-8000-000000000000", false, names, "u-me", writers)).toMatchObject({ person: "Bo", ai: false });
    expect(makerOf("u-bo", "key:9b1d0000-0000-4000-8000-000000000000", false, names, "u-me", writers)).toMatchObject({ person: "Bo", ai: true });
    expect(makerOf("u-bo", "key:claude", false, names, "u-me", writers)).toMatchObject({ person: "Bo", ai: true });
    expect(makerOf("u-bo", "mcp", false, names, "u-me", writers)).toMatchObject({ person: "Bo", ai: false });
    // someone the vault names no one: no name, never "you"
    expect(makerOf("u-x", "api", false, names, "u-me", writers)).toMatchObject({ person: null, you: false });
  });
});

describe("someone else's own Parachute where the hub calls every sign-in an app (core 0.9.1 keys.ts ownerOf, T-643)", () => {
  // core a5058d8c names the app's OAuth sign-in `{name: "Parachute…", kind: "app"}`; its `by` stamp says whose it is
  const names: PeopleNames = { "u-bo": { name: "Bo", you: false }, "u-me": { name: "Aaron", you: true } };
  const bo = "key:e0293128-cef3-4b0b-b5aa-458438d35d1d-3", mine = "key:d36eca3b-623c-4434-82e8-64ec013f9221-4", claude = "key:9b1d0000-0000-4000-8000-000000000000";
  const writers: Writers = new Map([[bo, { name: "Parachute", kind: "app" }], [mine, { name: "Parachute on Mac", kind: "app" }], [claude, { name: "Claude", kind: "app" }], ["key:parachute", { name: "Parachute", kind: "app" }]]);
  it("reads as that person; an AI of theirs as theirs; and never makes a writer you", () => {
    expect(writer("u-bo", bo, false, names, "u-me", writers)).toBe("Bo");
    expect(makerOf("u-bo", bo, false, names, "u-me", writers)).toMatchObject({ person: "Bo", ai: false });
    expect(writer("u-bo", claude, false, names, "u-me", writers)).toBe("Bo's Claude (an app)");
    expect(makerOf("u-bo", claude, false, names, "u-me", writers)).toMatchObject({ person: "Bo", ai: true });
    // yours only on the vault's word (kind person): the name alone never says so
    expect(writer("u-me", mine, false, names, "u-me", writers)).toBe("Parachute on Mac (an app)");
    // a key minted by that name is no client id the hub made: it keeps its name
    expect(writer("u-bo", "key:parachute", false, names, "u-me", writers)).toBe("Bo's Parachute (an app)");
  });
  it("a key minted by name for someone (core 0.9.1: kind person, no name) is an AI or app of theirs, by its name", () => {
    const minted: Writers = new Map([["key:bo-claude", { name: null, kind: "person" }]]);
    expect(writer("u-bo", "key:bo-claude", false, names, "u-me", minted)).toBe("Bo's bo-claude");
    expect(makerOf("u-bo", "key:bo-claude", false, names, "u-me", minted)).toMatchObject({ person: "Bo", ai: true });
  });
});
