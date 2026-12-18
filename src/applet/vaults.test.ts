// The `vaults` and `sharing` words (modules/vaults.ts): what an applet that asked for them may do across the person's
// vaults, and what it never may, whatever its card says.
import { describe, expect, it, vi } from "vitest";
import { createVaultsModule, queryPath, recOf, writablePath, type VaultsDeps } from "./modules/vaults";
import { storagePath } from "./files";
import { createRouter } from "./router";
// the browser's Blob (jsdom's has no arrayBuffer())
import { Blob as NodeBlob } from "node:buffer";

const enc = (x: unknown) => new TextEncoder().encode(JSON.stringify(x)).buffer;
type Call = { method: string; path: string; body?: unknown };

function setup(words: ("vaults" | "sharing")[] = ["vaults", "sharing"], records: Record<string, unknown> = {}, opts: { yes?: boolean; door?: "records" | "notes"; types?: unknown[]; view?: string | null } = {}) {
  const calls: Call[] = [];
  const revoked: string[] = [];
  const asked: string[] = [];
  const deps: VaultsDeps = {
    list: () => [{ key: "home", name: "home", host: "hub.example", mine: true, home: true, level: "write", connector: "https://hub.example/vault/home/mcp", view: opts.view === undefined ? "https://hub.example/vault/home/view/" : opts.view, reach: "anyone" }],
    door: async () => opts.door ?? "records",
    applets: async () => [{ id: "01APP", name: "Reading", glyph: "📚", href: "/v/home/a/01APP", allowed: false }],
    async request(_v, method, path, body) {
      calls.push({ method, path, body });
      if (path.startsWith("/types") || path.startsWith("/tags")) return [{ name: "book", kind: "type", count: 2, fields: { status: { type: "string", enum: ["to-read", "read"] } } }, ...(opts.types ?? [])];
      const m = /^\/(?:records|notes)\/([^?/]+)/.exec(path);
      if (method === "GET" && m) { const r = records[decodeURIComponent(m[1])]; if (!r) throw new Error("404 not found"); return r; }
      if (method === "GET") return [{ id: "a", path: "Books/A", types: ["book"], tags: [], fields: { status: "read" } }];
      return { id: "a", path: "Books/A", types: ["book"], tags: [], fields: {} };
    },
    watch: () => () => {},
    access: async () => ({ level: "write", mine: true, home: true, hub: "https://hub.example", connector: "https://hub.example/vault/home/mcp", applets: [{ noteId: "app1", name: "Recipe box", glyph: "❀", since: null, changes: false }] }),
    revoke: async (_v, id) => { revoked.push(id); },
    readOnly: async () => {},
    confirm: async (q) => { asked.push(q.title); return (opts.yes ?? true) ? "yes" : "no"; },
    emit: () => {},
  };
  const m = createVaultsModule(words, deps);
  const router = createRouter([m]);
  const call = (method: string, params: unknown) => router.call("vaults", method, params, {}, { charge() {}, closed: () => false });
  return { call, calls, revoked, asked };
}
const book = { id: "a", path: "Books/A", body: "words", types: ["book"], tags: [], fields: { status: "to-read" }, updatedAt: "2026-11-20T00:00:00.000Z" };

describe("vaults.hubs: each hub's one address for an AI (T-476)", () => {
  const hubs = [{ host: "hub.example", address: "https://hub.example/mcp", vaults: ["home"] }];
  const make = (words: ("vaults" | "sharing")[], withHubs = true) => {
    const deps = { list: () => [], ...(withHubs ? { hubs: async () => hubs } : {}) } as unknown as VaultsDeps;
    const router = createRouter([createVaultsModule(words, deps)]);
    return (params: unknown) => router.call("vaults", "hubs", params, {}, { charge() {}, closed: () => false });
  };
  it("needs the vaults word, takes nothing, and answers what the shell knows", async () => {
    await expect(make(["sharing"])({})).rejects.toThrow();
    await expect(make(["vaults"])({ host: "x" })).rejects.toThrow();
    expect(await make(["vaults"])({})).toEqual(hubs);
    // a shell that can't say (tests, an embed): none, so each vault keeps its own address
    expect(await make(["vaults"], false)({})).toEqual([]);
  });
});

describe("the vaults word", () => {
  it("without it, nothing: every call is not_granted", async () => {
    const { call } = setup([]);
    await expect(call("list", {})).rejects.toMatchObject({ code: "not_granted" });
    await expect(call("query", { vault: "home" })).rejects.toMatchObject({ code: "not_granted" });
  });
  it("sharing's calls need sharing, and vaults' need vaults", async () => {
    await expect(setup(["vaults"]).call("access", { vault: "home" })).rejects.toMatchObject({ code: "not_granted" });
    await expect(setup(["sharing"]).call("list", {})).rejects.toMatchObject({ code: "not_granted" });
  });
  it("applets: a vault's applets by name, glyph and address, never their code; vaults' word, a vault held", async () => {
    await expect(setup([]).call("applets", { vault: "home" })).rejects.toMatchObject({ code: "not_granted" });
    expect(await setup(["vaults"]).call("applets", { vault: "home" })).toEqual([{ id: "01APP", name: "Reading", glyph: "📚", href: "/v/home/a/01APP", allowed: false }]);
    await expect(setup(["vaults"]).call("applets", { vault: "elsewhere" })).rejects.toMatchObject({ code: "out_of_scope" });
  });
  it("a vault the device doesn't hold is refused", async () => {
    await expect(setup().call("query", { vault: "elsewhere" })).rejects.toMatchObject({ code: "out_of_scope" });
  });
  it("a query becomes the hub's: type, field filters, a field's sort, one more than asked (to know there is more)", async () => {
    const { call, calls } = setup();
    const r = await call("query", { vault: "home", type: "book", where: [{ field: "status", op: "eq", value: "read" }], sort: { by: "rating", dir: "desc" }, limit: 100, offset: 200 });
    expect(r.records[0]).toMatchObject({ id: "a", types: ["book"], fields: { status: "read" } });
    const q = new URLSearchParams(calls.at(-1)!.path.split("?")[1]);
    expect(JSON.parse(q.get("metadata")!)).toEqual({ status: { eq: "read" } });
    expect(Object.fromEntries(q)).toMatchObject({ tag: "book", order_by: "rating", sort: "desc", limit: "101", offset: "200", include_fields: "true" });
  });
  it("a field named for an object's machinery is refused: nothing reaches the shell's prototypes", async () => {
    const { call, calls } = setup();
    for (const field of ["__proto__", "constructor", "prototype"]) {
      await expect(call("query", { vault: "home", where: [{ field, op: "exists", value: true }] })).rejects.toMatchObject({ code: "bad_params" });
      await expect(call("query", { vault: "home", sort: { by: field, dir: "asc" } })).rejects.toMatchObject({ code: "bad_params" });
    }
    expect(({} as Record<string, unknown>).exists).toBeUndefined();
    expect(calls).toEqual([]);
  });
  it("a query it can't say is refused before the hub sees it", async () => {
    const { call } = setup();
    for (const bad of [{ vault: "home", limit: 5000 }, { vault: "home", where: [{ field: "x;drop", op: "eq", value: 1 }] }, { vault: "home", where: [{ field: "x", op: "like", value: 1 }] }, { vault: "home", path: "../x/" }, { vault: "home", nope: 1 }])
      await expect(call("query", bad)).rejects.toMatchObject({ code: "bad_params" });
  });
  it("a sort the hub can't do (by name) asks for the newest first, not the oldest", () => {
    const q = new URLSearchParams(queryPath({ vault: "v", type: "book", where: [], sort: { by: "title", dir: "asc" }, limit: 10, offset: 0 }, "records").split("?")[1]);
    expect([q.get("order_by"), q.get("sort")]).toEqual(["updated_at", "desc"]);
  });
  it("on core 0.8 (notes words) a record's types are the vault's typed names among its tags", () => {
    expect(recOf({ id: "a", path: "Books/A", content: "x", tags: ["book", "fav"], metadata: { s: 1 } }, new Set(["book"]))).toMatchObject({ types: ["book"], tags: ["fav"], body: "x", fields: { s: 1 } });
    expect(queryPath({ vault: "v", type: "book", where: [], limit: 10, offset: 0 }, "notes")).toContain("include_metadata=true");
  });
  it("a row read from a schema-34 vault says so (its working rules are parachute/skill there), and is the person's own words", () => {
    const r = recOf({ id: "a", path: "Rules/Tea", body: "Brew tea.", types: ["parachute/skill"], tags: [], fields: { description: "tea" }, shape: "v34" })!;
    expect(r).toMatchObject({ shape: "v34", types: ["parachute/skill"], own: false });
    expect("shape" in recOf({ id: "a", path: "Rules/Tea", types: ["skill"], tags: [] })!).toBe(false);
    // any other of Parachute's own types stays the app's own
    expect(recOf({ id: "b", path: "Themes/Dusk", types: ["parachute/theme"], tags: [], shape: "v34" })!.own).toBe(true);
  });
  it("a list row carries the hub's one-line preview (a list has no body): a notes list's line under the title", () => {
    expect(recOf({ id: "a", path: "Garden/Compost log", preview: "Turned the pile on Sunday. It steams.", displayTitle: "Turned the pile" })!.preview).toBe("Turned the pile on Sunday. It steams.");
    // none said, none carried; a long one is cut; anything but words is left out
    expect("preview" in recOf({ id: "a", path: "A" })!).toBe(false);
    expect(recOf({ id: "a", path: "A", preview: "x".repeat(900) })!.preview).toHaveLength(300);
    expect("preview" in recOf({ id: "a", path: "A", preview: { html: "<b>" } })!).toBe(false);
  });
  it("links come both ways", () => {
    const r = recOf({ id: "a", path: "A", links: [{ sourceId: "a", targetId: "b", targetNote: { path: "B" }, relationship: "wikilink" }, { sourceId: "c", targetId: "a", sourceNote: { path: "C" }, relationship: "wikilink" }] });
    expect(r!.links).toEqual([{ dir: "out", id: "b", path: "B", relationship: "wikilink" }, { dir: "in", id: "c", path: "C", relationship: "wikilink" }]);
  });
});

describe("what it never changes", () => {
  it("a field, a type, a tag and the words of a record: one call, judged on the record as it is now", async () => {
    const { call, calls } = setup(["vaults"], { a: book });
    await call("update", { vault: "home", id: "a", bytes: enc({ if_updated_at: book.updatedAt, fields: { status: "read" }, tags: { add: ["fav"] }, body: "new" }) });
    expect(calls.at(-1)).toMatchObject({ method: "PATCH", path: "/records/a", body: { fields: { status: "read" }, tags: { add: ["fav"] }, body: "new", if_updated_at: book.updatedAt } });
  });
  it("on core 0.8 a type's change is a tag's, in notes words", async () => {
    const { call, calls } = setup(["vaults"], { a: { ...book, content: "w", metadata: {}, tags: ["book"] } }, { door: "notes" });
    await call("update", { vault: "home", id: "a", bytes: enc({ if_updated_at: book.updatedAt, types: { add: ["read"] }, fields: { x: 1 } }) });
    expect(calls.at(-1)).toMatchObject({ method: "PATCH", path: "/notes/a", body: { metadata: { x: 1 }, tags: { add: ["read"], remove: [] } } });
  });
  it("never an applet, a component, the app's own record or code", async () => {
    const guarded = {
      app: { ...book, id: "app", tags: ["applet"] }, comp: { ...book, id: "comp", tags: ["component"] }, set: { ...book, id: "set", path: "Notes/S", tags: ["parachute-settings"] },
      code: { ...book, id: "code", path: "Tools/x.tsx", extension: "tsx" }, folder: { ...book, id: "folder", path: "Applets/Old", tags: [] },
    };
    const { call, calls } = setup(["vaults"], guarded);
    for (const id of Object.keys(guarded)) await expect(call("update", { vault: "home", id, bytes: enc({ if_updated_at: "x", body: "pwned" }) })).rejects.toMatchObject({ code: "out_of_scope" });
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
  });
  it("never gives or takes away an applet's or the app's own name", async () => {
    const { call } = setup(["vaults"], { a: book });
    for (const t of ["applet", "component", "parachute-app", "Parachute-Settings"])
      await expect(call("update", { vault: "home", id: "a", bytes: enc({ if_updated_at: "x", tags: { add: [t] } }) })).rejects.toMatchObject({ code: "out_of_scope" });
    await expect(call("create", { vault: "home", bytes: enc({ path: "Books/B", body: "", tags: ["applet"] }) })).rejects.toMatchObject({ code: "out_of_scope" });
  });
  it("writes nothing into Applets/, Parachute/ or .parachute/, nor code; saved views only as views", async () => {
    for (const p of ["Applets/X", "applets/X", "Parachute/Settings", "Parachute/Allowed/cloud.parachute.computer/v/n1", "parachute/allowed/x", "Parachute/Approvals/h/v/n1", ".parachute/x", "Books/x.tsx", "../x", "/x", "Books//x"]) expect(writablePath(p), p).toBe(false);
    expect(writablePath("Books/x")).toBe(true);
    expect(writablePath("Parachute/Views/book/Read")).toBe(true);
    const { call } = setup(["vaults"]);
    await expect(call("create", { vault: "home", bytes: enc({ path: "Parachute/Views/book/Read", body: "" }) })).rejects.toMatchObject({ code: "out_of_scope" });
    await expect(call("create", { vault: "home", bytes: enc({ path: "Books/B", body: "", tags: ["parachute-view"] }) })).rejects.toMatchObject({ code: "out_of_scope" });
    await expect(call("create", { vault: "home", bytes: enc({ path: "Parachute/Views/book/Read", body: "", tags: ["parachute-view"], fields: { view: { layout: "list" } } }) })).resolves.toBeTruthy();
  });
  it("a field's value is plain: no objects, nothing huge", async () => {
    const { call } = setup(["vaults"], { a: book });
    for (const fields of [{ x: { nested: 1 } }, { "bad key": 1 }, { x: "y".repeat(10_001) }, { x: [{ deep: { y: 1 } }] }, { days: Array.from({ length: 401 }, () => true) }])
      await expect(call("update", { vault: "home", id: "a", bytes: enc({ if_updated_at: "x", fields }) })).rejects.toMatchObject({ code: "bad_params" });
  });
  it("a record an AI wrote saves back as it was read: a list of small objects, a year of days (T-888)", async () => {
    const { call, calls } = setup(["vaults"], { a: book });
    const fields = { ingredients: [{ name: "flour", qty: "2 cups", checked: false }], days: Array.from({ length: 366 }, (_, i) => i % 2 === 0) };
    await call("update", { vault: "home", id: "a", bytes: enc({ if_updated_at: book.updatedAt, fields }) });
    expect(calls.at(-1)).toMatchObject({ method: "PATCH", path: "/records/a", body: { fields } });
  });
});

describe("watch", () => {
  it("a frame that went while the vault's names were read gets no watch", async () => {
    let watched = 0;
    const m = createVaultsModule(["vaults"], { list: () => [{ key: "home", name: "home", host: "h", mine: true, home: true, level: "write", connector: "https://h/vault/home/mcp", view: null, reach: "anyone" }], applets: async () => [], door: async () => "records", request: async () => [],
      watch: () => { watched++; return () => {}; }, access: async () => { throw new Error("x"); }, revoke: async () => {}, readOnly: async () => {}, confirm: async () => "no", emit: () => {} });
    const r = createRouter([m]);
    await expect(r.call("vaults", "watch", { vault: "home" }, {}, { charge() {}, closed: () => true })).rejects.toMatchObject({ code: "failed" });
    expect(watched).toBe(0);
    await r.call("vaults", "watch", { vault: "home" }, {}, { charge() {}, closed: () => false });
    expect(watched).toBe(1);
  });
});

describe("sharing", () => {
  it("takes an applet's access back only after the person's yes on the app's own sheet, naming it", async () => {
    const no = setup(["sharing"], {}, { yes: false });
    await expect(no.call("revoke", { vault: "home", noteId: "app1" })).rejects.toMatchObject({ code: "failed" });
    expect(no.revoked).toEqual([]);
    const yes = setup(["sharing"]);
    await yes.call("revoke", { vault: "home", noteId: "app1" });
    expect(yes.asked).toEqual(["Revoke Recipe box?"]);
    expect(yes.revoked).toEqual(["app1"]);
  });
  it("publishing is never something a change gives: not the tag (publish, published, any case), not the field", async () => {
    const { call, calls } = setup(["vaults"], { a: book });
    for (const c of [{ tags: { add: ["publish"] } }, { tags: { add: ["Published"] } }, { types: { add: ["PUBLISH"] } }, { fields: { published: true } }])
      await expect(call("update", { vault: "home", id: "a", bytes: enc({ if_updated_at: book.updatedAt, ...c }) })).rejects.toMatchObject({ code: "out_of_scope" });
    for (const r of [{ tags: ["publish"] }, { tags: ["published"] }, { fields: { published: true } }])
      await expect(call("create", { vault: "home", bytes: enc({ path: "Books/B", body: "x", ...r }) })).rejects.toMatchObject({ code: "out_of_scope" });
    await expect(call("publish", { vault: "home", id: "a", on: true })).rejects.toMatchObject({ code: "not_granted" });
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
  });
  it("sharing's publish sets the field the hub honours, after a yes naming the record's path", async () => {
    const no = setup(["sharing"], { a: book }, { yes: false });
    await expect(no.call("publish", { vault: "home", id: "a", on: true })).rejects.toMatchObject({ code: "failed" });
    expect(no.calls.filter((c) => c.method !== "GET")).toEqual([]);
    const yes = setup(["sharing"], { a: book });
    await yes.call("publish", { vault: "home", id: "a", on: true });
    expect(yes.asked).toEqual(["Publish “Books/A”?"]);
    expect(yes.calls.at(-1)).toMatchObject({ method: "PATCH", body: { fields: { published: true }, if_updated_at: book.updatedAt } });
    // off takes the field and any publish tag away, and isn't asked
    const off = setup(["sharing"], { a: { ...book, tags: ["publish"], fields: { published: true } } });
    await off.call("publish", { vault: "home", id: "a", on: false });
    expect(off.asked).toEqual([]);
    expect(off.calls.at(-1)).toMatchObject({ method: "PATCH", body: { fields: { published: null }, tags: { remove: ["publish"] } } });
  });
  it("a publish tag held as a type counts as public, and Unpublish takes it away: as a type, or on 0.8 as the tag it is", async () => {
    const off = setup(["sharing"], { a: { ...book, types: ["book", "publish"] } });
    await off.call("publish", { vault: "home", id: "a", on: false });
    expect(off.calls.at(-1)).toMatchObject({ method: "PATCH", body: { types: { remove: ["publish"] } } });
    // 0.8: no types; a tag with a schema reads as a type (recOf), and goes back out as a tag
    const old = setup(["sharing"], { a: { id: "a", path: "Books/A", content: "w", tags: ["book", "publish"], metadata: {}, updatedAt: book.updatedAt } }, { door: "notes", types: [{ name: "publish", kind: "type", count: 1, fields: { x: {} } }] });
    await old.call("publish", { vault: "home", id: "a", on: false });
    expect(old.calls.at(-1)).toMatchObject({ method: "PATCH", path: "/notes/a", body: { metadata: { published: null }, tags: { remove: ["publish"] } } });
  });
  it("where the hub has no page for published records (Parachute Cloud for now), publish is refused before any ask: no link to promise", async () => {
    const none = setup(["sharing"], { a: book }, { view: null });
    await expect(none.call("publish", { vault: "home", id: "a", on: true })).rejects.toMatchObject({ code: "out_of_scope", message: expect.stringMatching(/no link/) });
    expect(none.asked).toEqual([]);
    expect(none.calls.filter((c) => c.method !== "GET")).toEqual([]);
    // one marked published already is still taken back there
    const off = setup(["sharing"], { a: { ...book, fields: { published: true } } }, { view: null });
    expect(await off.call("publish", { vault: "home", id: "a", on: false })).toEqual({ published: false, changed: true });
  });
  it("sharing's publish hands back nothing of the record: only whether it is published and whether that changed", async () => {
    const already = setup(["sharing"], { a: { ...book, fields: { published: true, secret: "x" } } });
    expect(await already.call("publish", { vault: "home", id: "a", on: true })).toEqual({ published: true, changed: false });
    const off = setup(["sharing"], { a: { ...book, fields: { published: true, secret: "x" } } });
    expect(await off.call("publish", { vault: "home", id: "a", on: false })).toEqual({ published: false, changed: true });
  });
  it("a type whose schema gives published a default can't be given by a change (the hub would fill it in)", async () => {
    const post = { name: "post", kind: "type", count: 0, fields: { published: { type: "boolean", default: true } } };
    const { call, calls } = setup(["vaults"], { a: book }, { types: [post] });
    await expect(call("update", { vault: "home", id: "a", bytes: enc({ if_updated_at: book.updatedAt, types: { add: ["post"] } }) })).rejects.toMatchObject({ code: "out_of_scope" });
    await expect(call("create", { vault: "home", bytes: enc({ path: "Posts/A", body: "x", types: ["post"] }) })).rejects.toMatchObject({ code: "out_of_scope" });
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
    // a type without such a default goes in as any other
    await expect(call("update", { vault: "home", id: "a", bytes: enc({ if_updated_at: book.updatedAt, types: { add: ["book"] } }) })).resolves.toBeTruthy();
  });
  it("the sheet's words carry no hidden or direction-changing character from a record's path", async () => {
    const yes = setup(["sharing"], { a: { ...book, path: "Recipes/\u202Egnp.txet\u202C\u200B" } });
    await yes.call("publish", { vault: "home", id: "a", on: true });
    expect(yes.asked).toEqual(["Publish “Recipes/gnp.txet”?"]);
  });
  it("public is the hub's rule exactly: the tag publish (its case), or the field", async () => {
    const { isPublic } = await import("./modules/vaults");
    expect(isPublic({ tags: ["publish"], fields: {} })).toBe(true);
    expect(isPublic({ tags: ["Publish"], fields: {} })).toBe(false);
    expect(isPublic({ tags: ["published"], fields: {} })).toBe(false);
    expect(isPublic({ tags: [], fields: { published: true } })).toBe(true);
  });
  it("a published record changes only after the person's yes (anyone with its link reads it)", async () => {
    const pub = { ...book, fields: { published: true } };
    const no = setup(["vaults"], { a: pub }, { yes: false });
    await expect(no.call("update", { vault: "home", id: "a", bytes: enc({ if_updated_at: book.updatedAt, body: "my journal" }) })).rejects.toMatchObject({ code: "failed" });
    expect(no.calls.filter((c) => c.method !== "GET")).toEqual([]);
    const yes = setup(["vaults"], { a: { ...book, tags: ["publish"] } });
    await yes.call("update", { vault: "home", id: "a", bytes: enc({ if_updated_at: book.updatedAt, body: "ok" }) });
    expect(yes.asked).toEqual(["Change “Books/A”?"]);
  });
  it("a change is to the version it was judged on", async () => {
    const { call, calls } = setup(["vaults"], { a: book });
    await expect(call("update", { vault: "home", id: "a", bytes: enc({ if_updated_at: "2020-01-01T00:00:00.000Z", body: "x" }) })).rejects.toMatchObject({ code: "failed" });
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
  });
});

describe("what shows, from what was read before (T-476)", () => {
  /** A shell with `read` (the copies): each read says where it went; `publishes` is what the hub says of the type post. */
  function kept() {
    const reads: string[] = [], calls: Call[] = [];
    const deps: VaultsDeps = {
      list: () => [{ key: "home", name: "home", host: "hub.example", mine: true, home: true, level: "write", connector: "https://hub.example/vault/home/mcp", view: null, reach: "anyone" }],
      door: async () => "records",
      async request(_v, method, path, body) {
        calls.push({ method, path, body });
        // the hub, now: the type post gives `published` a default (it would publish what it is given)
        if (path.startsWith("/types")) return [{ name: "post", kind: "type", count: 0, fields: { published: { type: "boolean", default: true } } }];
        return method === "GET" ? (path.startsWith("/records/") ? book : [book]) : { ...book, body: "new" };
      },
      // the copy, from before: post published nothing
      async read(_v, path) { reads.push(path); if (path.startsWith("/types")) return [{ name: "post", kind: "type", count: 0, fields: {} }]; return path.startsWith("/records/") ? { ...book, updatedAt: "2026-11-01T00:00:00.000Z" } : [book]; },
      applets: async () => [], watch: () => () => {}, access: async () => { throw new Error("no"); }, revoke: async () => {}, readOnly: async () => {}, confirm: async () => "yes", emit: () => {},
    };
    const router = createRouter([createVaultsModule(["vaults"], deps)]);
    const c = (method: string, params: unknown) => router.call("vaults", method, params, {}, { charge() {}, closed: () => false });
    return { reads, calls, c };
  }
  it("a record is read through `read` (the kept copy); a list and the types from the hub", async () => {
    const { reads, calls, c } = kept();
    await c("get", { vault: "home", id: "a" });
    await c("query", { vault: "home", type: "book" });
    await c("types", { vault: "home" });
    // the record, and the names it is drawn with
    expect([...new Set(reads.map((p) => p.split("?")[0]))].sort()).toEqual(["/records/a", "/types"]);
    // a record that says no writer: the vault's writers aren't asked
    expect([...new Set(calls.filter((x) => x.method === "GET").map((x) => x.path.split("?")[0]))].sort()).toEqual(["/records", "/types"]);
  });
  it("a change is judged on the hub now: the record as it is, and the types that publish", async () => {
    const { calls, c } = kept();
    await c("update", { vault: "home", id: "a", bytes: enc({ body: "new", if_updated_at: book.updatedAt }) });
    expect(calls.map((x) => `${x.method} ${x.path.split("?")[0]}`)).toContain("PATCH /records/a");
    expect(calls.find((x) => x.method === "GET" && x.path.startsWith("/records/a"))).toBeTruthy();
    // the copy says post publishes nothing; the hub says it does: adding it is refused
    await expect(c("update", { vault: "home", id: "a", bytes: enc({ if_updated_at: book.updatedAt, types: { add: ["post"] } }) })).rejects.toThrow(/publish/);
  });
  it("a change refused as changed meanwhile: the record's next read for what shows is the hub's, not the copy from before", async () => {
    const { reads, calls, c } = kept();
    await expect(c("update", { vault: "home", id: "a", bytes: enc({ body: "mine", if_updated_at: "2026-01-01T00:00:00.000Z" }) })).rejects.toThrow(/conflict/);
    const before = calls.filter((x) => x.method === "GET" && x.path.startsWith("/records/a")).length;
    await c("get", { vault: "home", id: "a" });
    expect(calls.filter((x) => x.method === "GET" && x.path.startsWith("/records/a")).length).toBe(before + 1);
    expect(reads.filter((p) => p.startsWith("/records/a"))).toEqual([]);
    // and the one after that, from the copy again
    await c("get", { vault: "home", id: "a" });
    expect(reads.filter((p) => p.startsWith("/records/a"))).toHaveLength(1);
  });
});

describe("sharing: who reaches a vault, a key for an AI, ending one (level 6, T-476)", () => {
  const rows: import("./modules/vaults").ReachRow[] = [{ id: "claude", name: "claude", who: "app", app: null, can: "change", types: ["recipe"], until: "2027-11-21T00:00:00.000Z", lastUsed: null, self: false }];
  function make(words: ("vaults" | "sharing")[] = ["vaults", "sharing"], answer: "yes" | "no" | "untapped" = "yes", listed = rows) {
    const done: string[] = [];
    const revealed: string[] = [];
    const asked: { title: string; body: string }[] = [];
    const deps = {
      list: () => [{ key: "home", name: "home", host: "hub.example", mine: true, home: true, level: "write", connector: "https://hub.example/vault/home/mcp", view: null, reach: "anyone" }],
      reach: async () => listed,
      manage: async () => { done.push("manage"); },
      giveKey: async (_v: string, k: { name: string; can: string; types: string[] | null }) => { done.push(`give ${k.name} ${k.can} ${k.types?.join(",") ?? "all"}`); return { name: k.name, token: "t.o.k", until: "2027", types: k.types, address: "https://hub.example/vault/home/mcp" }; },
      endReach: async (_v: string, id: string) => { done.push(`end ${id}`); },
      stopManaging: () => { done.push("stop"); },
      reveal: async (k: { token: string }) => { revealed.push(k.token); },
      confirm: async (q: { title: string; body: string }) => { asked.push(q); return answer; },
    } as unknown as VaultsDeps;
    const router = createRouter([createVaultsModule(words, deps)]);
    const call = (method: string, params: unknown) => router.call("vaults", method, params, {}, { charge() {}, closed: () => false });
    return { call, done, asked, revealed };
  }
  it("ending a person in the list asks as ending their access does: their name, their key, every device; then ends them", async () => {
    const key = "ab".repeat(32);
    const bo: import("./modules/vaults").ReachRow = { id: `person:${key}`, name: "Bo", who: "person", app: null, can: "change", types: null, until: null, lastUsed: null, self: false, member: { key, role: "member" } };
    const { call, done, asked } = make(undefined, "yes", [...rows, bo]);
    await call("endReach", { vault: "home", id: `person:${key}` });
    expect(asked[0].title).toBe("End Bo's access to home?");
    expect(asked[0].body).toContain("key abababab…");
    expect(asked[0].body).toContain("on any device");
    expect(done).toEqual([`end person:${key}`]);
  });
  it("needs the sharing word", async () => {
    const { call, done } = make(["vaults"]);
    for (const [m, p] of [["reach", { vault: "home" }], ["giveKey", { vault: "home", name: "claude", can: "write", types: ["recipe"] }], ["endReach", { vault: "home", id: "claude" }]] as const) await expect(call(m, p)).rejects.toMatchObject({ code: "not_granted" });
    expect(done).toEqual([]);
  });
  it("makes a key, ends one and asks to manage only after the person's yes on the app's own sheet, which says what it grants", async () => {
    const { call, done, asked, revealed } = make();
    // the secret goes to the app's own sheet; the applet gets the key's name, date, types and address, never its secret
    const given = await call("giveKey", { vault: "home", name: "claude", can: "write", types: ["recipe"] });
    expect(given).toEqual({ name: "claude", until: "2027", types: ["recipe"], address: "https://hub.example/vault/home/mcp" });
    expect(revealed).toEqual(["t.o.k"]);
    expect(asked[0].title).toBe("Give claude a key to home?");
    expect(asked[0].body).toContain("read, add, change and delete recipe records");
    await call("endReach", { vault: "home", id: "claude" });
    await call("manage", { vault: "home" });
    expect(done).toEqual(["give claude write recipe", "end claude", "manage"]);
    for (const answer of ["no", "untapped"] as const) {
      const n = make(["vaults", "sharing"], answer);
      await expect(n.call("giveKey", { vault: "home", name: "claude", can: "read", types: null })).rejects.toMatchObject({ code: "failed" });
      await expect(n.call("endReach", { vault: "home", id: "claude" })).rejects.toMatchObject({ code: "failed" });
      await expect(n.call("manage", { vault: "home" })).rejects.toMatchObject({ code: "failed" });
      expect(n.done).toEqual([]);
    }
  });
  it("makes no key where nothing could show its secret", async () => {
    // a host of these words without the app's own sheet: no key made, so no secret shown to nobody
    const router = createRouter([createVaultsModule(["vaults", "sharing"], { ...({} as VaultsDeps), list: () => [{ key: "home", name: "home", host: "hub.example", mine: true, home: true, level: "write", connector: "c", view: null, reach: "anyone" }],
      giveKey: async () => { throw new Error("must not be called"); }, confirm: async () => "yes" } as VaultsDeps)]);
    await expect(router.call("vaults", "giveKey", { vault: "home", name: "claude", can: "read", types: null }, {}, { charge() {}, closed: () => false })).rejects.toMatchObject({ code: "out_of_scope" });
  });
  it("ends a row whose id isn't a name a key could be given here (an app's, a person's)", async () => {
    const { call, done } = make();
    rows.push({ id: "owner@hub.example", name: "owner@hub.example", who: "person", app: null, can: "change", types: null, until: null, lastUsed: null, self: false });
    try {
      await call("endReach", { vault: "home", id: "owner@hub.example" });
      expect(done).toEqual(["end owner@hub.example"]);
    } finally { rows.pop(); }
  });
  it("refuses what the hub couldn't hold, and ending something that doesn't reach the vault", async () => {
    const { call, done } = make();
    for (const p of [{ name: "has space", can: "write", types: null }, { name: "claude", can: "admin", types: null }, { name: "claude", can: "write", types: [] }, { name: "claude", can: "write", types: ["a b"] }, { name: "claude", can: "write", types: ["x", "x"] }, { name: "claude", can: "write" }])
      await expect(call("giveKey", { vault: "home", ...p })).rejects.toThrow();
    await expect(call("endReach", { vault: "home", id: "someone-else" })).rejects.toMatchObject({ code: "out_of_scope" });
    expect(done).toEqual([]);
  });
});

describe("vaults.importNotion: shell wiring for attachments and re-import", () => {
  it("uploads and attaches images from the picked export zip and rewrites the record body", async () => {
    const { readFileSync } = await import("node:fs");
    const zipBytes = readFileSync(`${process.cwd()}/e2e/fixtures/notion-export.zip`);
    const ab = zipBytes.buffer.slice(zipBytes.byteOffset, zipBytes.byteOffset + zipBytes.byteLength);
    const created = new Map<string, { id: string; body: string; fields?: Record<string, unknown> }>();
    const uploaded: { name: string; mimeType: string; size: number }[] = [];
    const attachments: { recordId: string; path: string; mimeType: string }[] = [];
    const defined = new Map<string, { description?: string; fields: Record<string, unknown> }>();
    let seq = 0;
    const deps: VaultsDeps = {
      list: () => [{ key: "home", name: "home", host: "hub.example", mine: true, home: true, level: "write", connector: "c", view: null, reach: "anyone" }],
      door: async () => "records",
      pick: async () => [{ name: "Export-0c5e1b7a-notion.zip", type: "application/zip", bytes: ab }],
      upload: async (_v, name, bytes, mimeType) => { uploaded.push({ name, mimeType, size: bytes.byteLength }); return { path: `stored/${name}`, mimeType }; },
      async request(_v, method, path, body) {
        if (method === "GET" && path.startsWith("/types")) return [...defined].map(([name, t]) => ({ name, kind: "type", count: 0, description: t.description ?? null, fields: t.fields }));
        if (method === "PUT" && path.startsWith("/types/")) { const n = decodeURIComponent(path.slice("/types/".length)); const b = body as { description?: string; fields?: Record<string, unknown> }; defined.set(n, { description: b.description ?? defined.get(n)?.description, fields: { ...(defined.get(n)?.fields ?? {}), ...(b.fields ?? {}) } }); return { ok: true }; }
        if (method === "POST" && path === "/records") {
          const b = body as { path: string; body: string; fields?: Record<string, unknown> };
          const had = created.get(b.path);
          if (had) return { id: had.id, updatedAt: "t0", existed: true };
          const id = `rec${++seq}`; created.set(b.path, { id, body: b.body, fields: b.fields });
          return { id, updatedAt: "t0", existed: false };
        }
        const att = /^\/records\/([^/]+)\/attachments$/.exec(path);
        if (method === "POST" && att) {
          const b = body as { path: string; mimeType: string };
          attachments.push({ recordId: decodeURIComponent(att[1]), path: b.path, mimeType: b.mimeType });
          return { id: `att${attachments.length}`, path: b.path, mimeType: b.mimeType };
        }
        const rec = /^\/records\/([^?]+)/.exec(path);
        if (method === "GET" && rec) {
          const p = decodeURIComponent(rec[1]);
          const found = created.get(p);
          if (!found) throw Object.assign(new Error("404 not found"), { status: 404 });
          return { id: found.id, path: p, tags: ["parachute-receipt"], fields: found.fields ?? {}, updatedAt: "t0" };
        }
        if (method === "PATCH" && rec) {
          const id = decodeURIComponent(rec[1]);
          const b = body as { body?: string; fields?: Record<string, unknown> };
          for (const v of created.values()) if (v.id === id) { if (b.body !== undefined) v.body = b.body; if (b.fields) v.fields = b.fields; }
          return { id, updatedAt: "t1" };
        }
        return [];
      },
      applets: async () => [], watch: () => () => {}, access: async () => { throw new Error("no"); }, revoke: async () => {}, readOnly: async () => {}, confirm: async () => "yes", emit: () => {},
    };
    const router = createRouter([createVaultsModule(["vaults"], deps)]);
    const run = () => router.call("vaults", "importNotion", { vault: "home" }, {}, { charge() {}, closed: () => false }) as Promise<{ picked: boolean; attached: number; left: string[]; changed: boolean; found: { files: number } }>;
    const first = await run();
    expect(first).toMatchObject({ picked: true, attached: 1, left: [], changed: true });
    expect(first.found.files).toBe(1);
    expect(uploaded).toEqual([{ name: "owl-sketch.png", mimeType: "image/png", size: 641 }]);
    const ideas = created.get("Notion/Juno's studio/Home/Ideas")!;
    expect(ideas.body).toContain("![owl sketch](/api/storage/stored/owl-sketch.png)");
    expect(attachments).toEqual([{ recordId: ideas.id, path: "stored/owl-sketch.png", mimeType: "image/png" }]);
    // Second import changes and uploads nothing
    const second = await run();
    expect(second).toMatchObject({ picked: true, attached: 0, changed: false });
    expect(uploaded).toHaveLength(1);
  });
});

describe("vaults.file: a picture's bytes, only of a file attached to the record (docs/design/PICTURES.md)", () => {
  const OWL = "2026-11-22/1763-owl.png", OTHER = "2026-11-22/1764-letter.png";
  const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const make = (o: { words?: ("vaults" | "sharing")[]; file?: boolean; big?: boolean } = {}) => {
    const fetched: string[] = [], listed: string[] = [];
    const recs: Record<string, { id: string; path: string; types: string[]; tags: string[]; fields: Record<string, unknown> }> = {
      ideas: { id: "ideas", path: "Notes/Ideas", types: [], tags: [], fields: {} },
      letter: { id: "letter", path: "Notes/Letter", types: [], tags: [], fields: {} },
      song: { id: "song", path: "Notes/Song", types: [], tags: [], fields: {} },
      memo: { id: "memo", path: "Notes/Memo", types: [], tags: [], fields: {} },
    };
    const deps = {
      list: () => [{ key: "home", name: "home", host: "hub.example", mine: true, home: true, level: "read", connector: "", view: null, reach: "anyone" }],
      door: async () => "records",
      // the hub's list of each record's attachments: Ideas has the owl, Letter (another record) has a letter
      async request(_v: string, method: string, path: string) {
        if (method === "GET" && path.startsWith("/types")) return [];
        const recMatch = method === "GET" && /^\/records\/([^/?]+)\?/.exec(path);
        if (recMatch && recs[recMatch[1]]) return recs[recMatch[1]];
        if (path.endsWith("/attachments")) listed.push(path);
        if (method === "GET" && path === "/records/memo/attachments") return [{ id: "att6", path: "2026-11-22/1768-memo.webm", mimeType: "image/png" }];
        if (method === "GET" && path === "/records/ideas/attachments") return [{ id: "att1", path: OWL, mimeType: "image/png" }];
        if (method === "GET" && path === "/records/song/attachments") return [{ id: "att4", path: "2026-11-22/1766-song.png", mimeType: "image/jpeg" }, { id: "att5", path: "2026-11-22/1767-memo.webm", mimeType: "audio/webm" }];
        if (method === "GET" && path === "/records/letter/attachments") return [{ id: "att2", path: OTHER, mimeType: "image/png" }, { id: "att3", path: "2026-11-22/1765-tour.mp4", mimeType: "video/mp4" }];
        throw new Error("404 not found");
      },
      ...(o.file === false ? {} : { file: async (_v: string, p: string) => { fetched.push(p); return new NodeBlob([o.big ? new Uint8Array(25 * 1024 * 1024 + 1) : PNG_BYTES], { type: p.endsWith(".webm") ? "audio/webm" : "image/png" }); } }),
    } as unknown as VaultsDeps;
    const router = createRouter([createVaultsModule(o.words ?? ["vaults"], deps)]);
    return { fetched, listed, call: (params: unknown) => router.call("vaults", "file", params, {}, { charge() {}, closed: () => false }) as Promise<{ type: string; bytes: ArrayBuffer }> };
  };
  it("hands over the bytes of a file the hub lists as the record's own, as its words link it", async () => {
    const { call, fetched } = make();
    const got = await call({ vault: "home", id: "ideas", path: `/api/storage/${OWL}` });
    expect(got.type).toBe("image/png");
    expect(got.bytes.byteLength).toBe(8);
    expect(fetched).toEqual([OWL]);
  });
  it("refuses another record's file, one attached to nothing, and a way out of storage, and fetches none of them", async () => {
    const { call, fetched } = make();
    await expect(call({ vault: "home", id: "ideas", path: `/api/storage/${OTHER}` })).rejects.toMatchObject({ code: "out_of_scope" });
    await expect(call({ vault: "home", id: "ideas", path: "/api/storage/2026-11-22/nobody.png" })).rejects.toMatchObject({ code: "out_of_scope" });
    await expect(call({ vault: "home", id: "ideas", path: `/api/storage/2026-11-22/../../${OWL}` })).rejects.toMatchObject({ code: "out_of_scope" });
    await expect(call({ vault: "home", id: "ideas", path: `/api/storage/2026-11-22%2F..%2F..%2Fsecrets` })).rejects.toMatchObject({ code: "out_of_scope" });
    await expect(call({ vault: "home", id: "ideas", path: `/api/storage/${OWL}?x=1` })).rejects.toMatchObject({ code: "out_of_scope" });
    await expect(call({ vault: "home", id: "nosuch", path: `/api/storage/${OWL}` })).rejects.toMatchObject({ code: "failed" });
    expect(fetched).toEqual([]);
  });
  it("needs the vaults word and a vault this device holds; a shell without files hands none over", async () => {
    await expect(make({ words: ["sharing"] }).call({ vault: "home", id: "ideas", path: `/api/storage/${OWL}` })).rejects.toMatchObject({ code: "not_granted" });
    await expect(make().call({ vault: "elsewhere", id: "ideas", path: `/api/storage/${OWL}` })).rejects.toMatchObject({ code: "out_of_scope" });
    await expect(make({ file: false }).call({ vault: "home", id: "ideas", path: `/api/storage/${OWL}` })).rejects.toMatchObject({ code: "not_granted" });
    await expect(make().call({ vault: "home", id: "ideas", path: `/api/storage/${OWL}`, more: 1 })).rejects.toThrow();
  });
  it("hands over a picture only: a video or a voice memo is refused before it is read", async () => {
    const { call, fetched } = make();
    await expect(call({ vault: "home", id: "letter", path: "/api/storage/2026-11-22/1765-tour.mp4" })).rejects.toMatchObject({ code: "out_of_scope" });
    await expect(call({ vault: "home", id: "song", path: "/api/storage/2026-11-22/1767-memo.webm" })).rejects.toMatchObject({ code: "out_of_scope" });
    expect(fetched).toEqual([]);
  });
  it("says the hub's type, not the one the attacher wrote; one the hub serves as a sound is refused", async () => {
    expect((await make().call({ vault: "home", id: "song", path: "/api/storage/2026-11-22/1766-song.png" })).type).toBe("image/png");
    await expect(make().call({ vault: "home", id: "memo", path: "/api/storage/2026-11-22/1768-memo.webm" })).rejects.toMatchObject({ code: "out_of_scope" });
  });
  it("a note's pictures ask for the record's list once", async () => {
    const { call, listed } = make();
    await Promise.all([call({ vault: "home", id: "ideas", path: `/api/storage/${OWL}` }), call({ vault: "home", id: "ideas", path: `/api/storage/${OWL}` })]);
    await expect(call({ vault: "home", id: "ideas", path: `/api/storage/${OTHER}` })).rejects.toMatchObject({ code: "out_of_scope" });
    expect(listed).toEqual(["/records/ideas/attachments"]);
  });
  it("reads a path as the words link it: decoded once, never out of storage", () => {
    expect(storagePath(`/api/storage/2026-11-22/caf%C3%A9.png`)).toBe("2026-11-22/café.png");
    expect(storagePath("2026-11-22/a.png")).toBe("2026-11-22/a.png");
    for (const bad of ["/api/storage/2026-11-22/%2e%2e/x.png", "/api/storage/../x.png", "/api/storage/a/./b.png", "/api/storage//a/b.png", "/api/storage/a.png",
      "/api/storage/a/b.png?x", "/api/storage/a/b.png#f", "/api/storage/a%5Cb/c.png", "/api/storage/a/%0Ab.png", "/api/storage/a/%E0%A4%A.png", "https://elsewhere/api/storage/a/b.png"]) {
      expect(storagePath(bad), bad).toBeNull();
    }
  });
  it("refuses a file over 25 MB", async () => {
    await expect(make({ big: true }).call({ vault: "home", id: "ideas", path: `/api/storage/${OWL}` })).rejects.toMatchObject({ code: "too_large" });
  });
});

describe("vaults.folders and the query's outside (T-476: a folder list that does not page)", () => {
  const lookup = (door: "records" | "notes" = "records", rows: unknown = [{ group: null, value: 4 }, { group: "House", value: 3 }, { group: "garden", value: 2 }, { group: "Parachute", value: 9 }, { group: ".parachute", value: 1 }]) => {
    const calls: string[] = [];
    const deps = {
      list: () => [{ key: "home", name: "home", host: "hub.example", mine: true, home: true, level: "write", connector: "", view: null, reach: "anyone" }],
      door: async () => door,
      request: async (_v: string, _m: string, path: string) => { calls.push(path); return path.startsWith("/types") || path.startsWith("/tags") ? [{ name: "book", kind: "type", count: 2, fields: {} }, { name: "task", kind: "type", count: 1, fields: {} }] : rows; },
      watch: () => () => {},
    } as unknown as VaultsDeps;
    const router = createRouter([createVaultsModule(["vaults"], deps)]);
    return { calls, call: (method: string, params: unknown) => router.call("vaults", method, params, {}, { charge() {}, closed: () => false }) };
  };
  it("asks the vault once for its folders of notes with no type, and gives their names, not the app's own, in order", async () => {
    const t = lookup();
    expect(await t.call("folders", { vault: "home" })).toEqual([{ name: "garden", count: 2 }, { name: "House", count: 3 }]);
    const asked = t.calls.find((c) => c.includes("aggregate"))!;
    const u = new URL(asked, "https://x");
    expect(u.pathname).toBe("/records");
    expect(u.searchParams.get("aggregate[group_by]")).toBe("folder");
    expect(u.searchParams.get("aggregate[op]")).toBe("count");
    expect(u.searchParams.get("exclude_tag")).toBe("book,task");
  });
  it("on the older door too, and a vault that can't group by folder is a failure the app can catch", async () => {
    expect(await lookup("notes").call("folders", { vault: "home" })).toHaveLength(2);
    await expect(lookup("records", { error: "bad" }).call("folders", { vault: "home" })).rejects.toThrow();
  });
  it("lists no folder the list couldn't leave out, so one odd name can't make the list unreadable", async () => {
    const got = await lookup("records", [{ group: "\u2764\uFE0F Health", value: 9 }, { group: "a..b", value: 1 }, { group: "House", value: 2 }, { group: "x".repeat(301), value: 3 }]).call("folders", { vault: "home" }) as { name: string }[];
    expect(got.map((f) => f.name)).toEqual(["a..b", "House"]);
  });
  it("keeps the 80 biggest folders at most, and leaves out a name with a comma (the vault reads it as two names)", async () => {
    const rows = [{ group: "Tidy, plain", value: 500 }, ...Array.from({ length: 90 }, (_, i) => ({ group: `F${String(i).padStart(2, "0")}`, value: i + 1 }))];
    const got = await lookup("records", rows).call("folders", { vault: "home" }) as { name: string; count: number }[];
    expect(got).toHaveLength(80);
    expect(got.some((f) => f.name.includes(","))).toBe(false);
    // the biggest are kept (F10 holds 11 notes, F09 holds 10: the 80th is F10), shown by name
    expect(got.map((f) => f.name)).toContain("F10");
    expect(got.map((f) => f.name)).not.toContain("F09");
    expect(got.map((f) => f.name)).toEqual([...got.map((f) => f.name)].sort());
  });
  it("takes only a vault, and a folder to look under", async () => {
    await expect(lookup().call("folders", { vault: "home", path: "House/" })).rejects.toThrow();
    await expect(lookup().call("folders", { vault: "home", under: "House" })).rejects.toThrow();
    await expect(lookup().call("folders", { vault: "home", under: "../x/" })).rejects.toThrow();
  });
  it("under a folder: the folders in it, by their full names; a vault that groups only by top folder gives none (T-476 demo snag 6)", async () => {
    const t = lookup("records", [{ group: null, value: 2 }, { group: "Notion/Wren's notes/Meetings", value: 20 }, { group: "notion/wren's notes/Ideas", value: 1 }]);
    expect(await t.call("folders", { vault: "home", under: "Notion/Wren's notes/" })).toEqual([{ name: "notion/wren's notes/Ideas", count: 1 }, { name: "Notion/Wren's notes/Meetings", count: 20 }]);
    expect(new URL(t.calls.find((c) => c.includes("aggregate"))!, "https://x").searchParams.get("path_prefix")).toBe("Notion/Wren's notes/");
    expect(await lookup("records", [{ group: "Notion", value: 44 }]).call("folders", { vault: "home", under: "Notion/" })).toEqual([]);
  });
  it("outside leaves each folder out of a read, and refuses what is no folder", async () => {
    const t = lookup();
    await t.call("query", { vault: "home", outside: ["House/", "garden/"], limit: 5 });
    const u = new URL(t.calls.find((c) => c.includes("exclude_path_prefix"))!, "https://x");
    expect(u.searchParams.getAll("exclude_path_prefix")).toEqual(["House/", "garden/"]);
    await expect(t.call("query", { vault: "home", outside: ["House"] })).rejects.toThrow();
    await expect(t.call("query", { vault: "home", outside: ["../x/"] })).rejects.toThrow();
    await expect(t.call("query", { vault: "home", outside: ["A, B/"] })).rejects.toThrow();
    await expect(t.call("query", { vault: "home", outside: ["\u2764\uFE0F Health/"] })).rejects.toThrow();
    await expect(t.call("query", { vault: "home", outside: Array.from({ length: 81 }, (_, i) => `f${i}/`) })).rejects.toThrow();
  });
});

describe("body_rev and if_body_rev on vaults (core #210)", () => {
  it("carries body_rev on reads and forwards if_body_rev on update; omits both when absent", async () => {
    expect("body_rev" in recOf({ id: "a", path: "Books/A" })!).toBe(false);
    expect(recOf({ id: "a", path: "Books/A", body_rev: "0123456789abcdef" })!.body_rev).toBe("0123456789abcdef");

    const { call, calls } = setup(["vaults"], { a: { ...book, body_rev: "0123456789abcdef" } });
    const got = await call("get", { vault: "home", id: "a" }) as { body_rev?: string };
    expect(got.body_rev).toBe("0123456789abcdef");

    await call("update", { vault: "home", id: "a", bytes: enc({ if_updated_at: book.updatedAt, if_body_rev: "0123456789abcdef", body: "edited" }) });
    expect(calls.at(-1)).toMatchObject({ method: "PATCH", path: "/records/a", body: { body: "edited", if_updated_at: book.updatedAt, if_body_rev: "0123456789abcdef" } });
  });

  it("refuses a stale if_body_rev as conflict even when updatedAt did not move, and forces a fresh read after conflict", async () => {
    const freshReads: string[] = [];
    const keptReads: string[] = [];
    let currentBodyRev = "bbbb2222bbbb2222";
    let includeRevOnGet = true;
    const deps: VaultsDeps = {
      list: () => [{ key: "home", name: "home", host: "hub.example", mine: true, home: true, level: "write", connector: "https://hub.example/vault/home/mcp", view: "https://hub.example/vault/home/view/", reach: "anyone" }],
      door: async () => "records",
      request: async (_v, m, path, body) => {
        if (m === "GET" && path.startsWith("/types")) return [];
        if (m === "GET") { freshReads.push(path); return { ...book, body: "transcript arrived", ...(includeRevOnGet ? { body_rev: currentBodyRev } : {}) }; }
        if (m === "PATCH") {
          const p = body as { if_body_rev?: string };
          if (p.if_body_rev && p.if_body_rev !== currentBodyRev) throw new Error("conflict: body changed");
          return { ...book, body: (body as { body: string }).body, body_rev: "cccc3333cccc3333" };
        }
        return {};
      },
      read: async (_v, path) => {
        if (path.startsWith("/types")) return [];
        keptReads.push(path);
        return { ...book, body: "_Transcript pending._", body_rev: "aaaa1111aaaa1111" };
      },
      watch: () => () => {},
      access: async () => ({ level: "write", mine: true, home: true, hub: "", connector: "", applets: [] }),
      applets: async () => [],
      revoke: async () => {},
      readOnly: async () => {},
      confirm: async () => "yes",
      emit: () => {},
    };
    const router = createRouter([createVaultsModule(["vaults"], deps)]);
    const call = (method: string, params: unknown) => router.call("vaults", method, params, {}, { charge() {}, closed: () => false });

    // Initial get reads from kept copy
    const initial = await call("get", { vault: "home", id: "a" }) as { body: string; body_rev?: string };
    expect(initial.body_rev).toBe("aaaa1111aaaa1111");
    expect(keptReads).toHaveLength(1);

    // Update with old body_rev and SAME updatedAt fails with conflict
    await expect(call("update", { vault: "home", id: "a", bytes: enc({ if_updated_at: book.updatedAt, if_body_rev: "aaaa1111aaaa1111", body: "my edit" }) }))
      .rejects.toThrow(/conflict/);

    // Next get bypasses stale kept copy and fetches fresh from hub
    const reloaded = await call("get", { vault: "home", id: "a" }) as { body: string; body_rev?: string };
    expect(reloaded.body).toBe("transcript arrived");
    expect(reloaded.body_rev).toBe("bbbb2222bbbb2222");
    expect(freshReads.length).toBeGreaterThanOrEqual(2);
    expect(keptReads).toHaveLength(1);

    // Even when GET?include_body=false omits body_rev, a 409 conflict from PATCH marks changedMeanwhile too
    includeRevOnGet = false;
    await expect(call("update", { vault: "home", id: "a", bytes: enc({ if_updated_at: book.updatedAt, if_body_rev: "aaaa1111aaaa1111", body: "my edit 2" }) }))
      .rejects.toThrow(/conflict/);
    includeRevOnGet = true;
    const reloaded2 = await call("get", { vault: "home", id: "a" }) as { body: string; body_rev?: string };
    expect(reloaded2.body_rev).toBe("bbbb2222bbbb2222");
    expect(keptReads).toHaveLength(1);
  });
});

describe("vaults.move within a vault: any applet with vaults (T-568)", () => {
  const inbox = { id: "a", path: "Inbox/rye", body: "rye flour", types: [], tags: [], fields: {}, updatedAt: "2026-11-20T00:00:00.000Z" };
  it("moves a note to another folder of its vault, renamed, with no tap and no Vault of its own: the same note, a new path", async () => {
    const { call, calls } = setup(["vaults"], { a: inbox });
    expect(await call("move", { vault: "home", id: "a", if_updated_at: inbox.updatedAt, to: "home", folder: "Projects", name: "Rye flour" })).toEqual({ id: "a", vault: "home", path: "Projects/Rye flour" });
    expect(calls.at(-1)).toMatchObject({ method: "PATCH", path: "/records/a", body: { path: "Projects/Rye flour", if_updated_at: inbox.updatedAt } });
    // without a name it keeps its own
    const again = setup(["vaults"], { a: inbox });
    expect(await again.call("move", { vault: "home", id: "a", if_updated_at: inbox.updatedAt, to: "home", folder: "Ideas" })).toMatchObject({ path: "Ideas/rye" });
  });
  it("to another vault it is still Parachute's own Vault's alone, and only during a tap", async () => {
    await expect(setup(["vaults"], { a: inbox }).call("move", { vault: "home", id: "a", if_updated_at: inbox.updatedAt, to: "letters", folder: "" })).rejects.toMatchObject({ code: "not_granted" });
    const deps = { list: () => [{ key: "home", level: "write" }, { key: "letters", level: "write" }], moves: { tapped: () => false } } as unknown as VaultsDeps;
    const router = createRouter([createVaultsModule(["vaults"], deps)]);
    await expect(router.call("vaults", "move", { vault: "home", id: "a", if_updated_at: inbox.updatedAt, to: "letters", folder: "" }, {}, { charge() {}, closed: () => false })).rejects.toThrow(/tap/);
  });
  it("a published note moves within its vault only after the person's yes (its link stays); never into the saved views' folder", async () => {
    const published = { ...inbox, tags: ["publish"] };
    const yes = setup(["vaults"], { a: published }, { yes: true });
    expect(await yes.call("move", { vault: "home", id: "a", if_updated_at: inbox.updatedAt, to: "home", folder: "Ideas" })).toMatchObject({ path: "Ideas/rye" });
    expect(yes.asked).toEqual(["Move “Inbox/rye”?"]);
    const no = setup(["vaults"], { a: published }, { yes: false });
    await expect(no.call("move", { vault: "home", id: "a", if_updated_at: inbox.updatedAt, to: "home", folder: "Ideas" })).rejects.toThrow(/not_confirmed/);
    expect(no.calls.some((c) => c.method === "PATCH")).toBe(false);
    const views = setup(["vaults"], { a: inbox });
    await expect(views.call("move", { vault: "home", id: "a", if_updated_at: inbox.updatedAt, to: "home", folder: "Parachute/Views/mine" })).rejects.toThrow();
    expect(views.calls.some((c) => c.method === "PATCH")).toBe(false);
  });
  it("a name with a folder in it, or none, is refused; so is a version changed since, and the app's own places", async () => {
    const { call, calls } = setup(["vaults"], { a: inbox });
    for (const name of ["a/b", " ", "..", ".hidden", "x\u0000"]) await expect(call("move", { vault: "home", id: "a", if_updated_at: inbox.updatedAt, to: "home", folder: "Ideas", name })).rejects.toThrow();
    await expect(call("move", { vault: "home", id: "a", if_updated_at: "2026-01-01T00:00:00.000Z", to: "home", folder: "Ideas" })).rejects.toThrow(/conflict/);
    await expect(call("move", { vault: "home", id: "a", if_updated_at: inbox.updatedAt, to: "home", folder: "Applets" })).rejects.toThrow();
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
  });
});

describe("the kit's settings through vaults (settings.vaults(key), T-568), against this module", () => {
  // a vault of records by path, behind the module's own checks: what the kit asks must pass them
  function served() {
    const recs = new Map<string, Record<string, unknown>>();
    for (let i = 0; i < 30; i++) recs.set(`Settings/Other ${i}`, { id: `o${i}`, path: `Settings/Other ${i}`, body: "", types: [], tags: [], fields: {}, updatedAt: `2026-11-20T00:00:${String(i).padStart(2, "0")}.000Z` });
    let n = 0;
    const deps: VaultsDeps = {
      list: () => [{ key: "home", name: "home", host: "hub.example", mine: true, home: true, level: "write", connector: "", view: null, reach: "anyone" }],
      door: async () => "records",
      applets: async () => [],
      async request(_v, method, path, body) {
        if (path.startsWith("/types") || path.startsWith("/tags")) return [];
        const one = /^\/records\/([^?/]+)/.exec(path);
        if (method === "GET" && one) { const id = decodeURIComponent(one[1]); const r = [...recs.values()].find((x) => x.id === id); if (!r) throw new Error("404 not found"); return r; }
        if (method === "GET") {
          const u = new URLSearchParams(path.slice(path.indexOf("?") + 1));
          const all = [...recs.values()].filter((r) => String(r.path).startsWith(u.get("path_prefix") ?? "")).sort((a, b) => String(a.path).localeCompare(String(b.path)));
          const off = Number(u.get("offset") ?? 0), lim = Number(u.get("limit") ?? 50);
          return all.slice(off, off + lim);
        }
        const b = body as Record<string, unknown>;
        if (method === "POST") { const r = { id: `s${++n}`, path: b.path, body: b.body, fields: b.fields ?? {}, types: [], tags: [], updatedAt: `2026-12-04T00:00:0${n}.000Z` }; recs.set(String(b.path), r); return r; }
        if (method === "PATCH" && one) { const r = [...recs.values()].find((x) => x.id === decodeURIComponent(one[1]))!; const next = { ...r, fields: { ...(r.fields as object), ...(b.fields as object) }, body: b.body ?? r.body, updatedAt: `2026-12-04T00:01:0${++n}.000Z` }; recs.set(String(r.path), next); return next; }
        throw new Error("unexpected");
      },
      watch: () => () => {},
      access: async () => { throw new Error("unused"); },
      revoke: async () => {},
      readOnly: async () => {},
      confirm: async () => "yes",
      emit: () => {},
    };
    const router = createRouter([createVaultsModule(["vaults"], deps)]);
    const call = (method: string, params: unknown) => router.call("vaults", method, params, {}, { charge() {}, closed: () => false });
    // the frame's `vaults`, as frameKit hands each call over
    const vaults = {
      query: (vault: string, q: Record<string, unknown>) => call("query", { vault, ...q }),
      get: (vault: string, id: string) => call("get", { vault, id }),
      create: (vault: string, rec: unknown) => call("create", { vault, bytes: enc(rec) }),
      update: (vault: string, id: string, change: unknown) => call("update", { vault, id, bytes: enc(change) }),
    };
    return { recs, vaults };
  }
  it("reads nothing there as the defaults, saves the record, and reads it back, past a first page of other settings", async () => {
    const { settings } = await import("../kit/settings");
    const { recs, vaults } = served();
    (globalThis as unknown as { parachute: unknown }).parachute = { vaults };
    const s = settings("Zeta", { folder: "Inbox/" }, { store: settings.vaults("home") });
    expect(s.path).toBe("Settings/Zeta");
    expect(await s.read()).toEqual({ values: { folder: "Inbox/" }, saved: false });
    await s.save({ folder: "Ideas/" });
    // through vaults the record is kept at Settings/<Name>: vaults can't tell whose Parachute/Settings/<Name> it is (T-625)
    expect(recs.get("Parachute/Settings/Zeta")).toBeUndefined();
    expect(recs.get("Settings/Zeta")).toMatchObject({ fields: { folder: "Ideas/" } });
    expect(await s.read()).toEqual({ values: { folder: "Ideas/" }, saved: true });
    await s.save({ folder: "Later/" });
    expect(await s.read()).toEqual({ values: { folder: "Later/" }, saved: true });
    expect([...recs.keys()].filter((k) => k.endsWith("Settings/Zeta"))).toEqual(["Settings/Zeta"]);
  });

  it("backwards compat: reads and updates legacy Settings/Zeta when it already exists", async () => {
    const { settings } = await import("../kit/settings");
    const { recs, vaults } = served();
    recs.set("Settings/Zeta", { id: "legacy-z", path: "Settings/Zeta", body: "", types: [], tags: [], fields: { folder: "Old/" }, updatedAt: "2026-11-20T00:00:00.000Z" });
    (globalThis as unknown as { parachute: unknown }).parachute = { vaults };
    const s = settings("Zeta", { folder: "Inbox/" }, { store: settings.vaults("home") });
    expect(await s.read()).toEqual({ values: { folder: "Old/" }, saved: true });
    await s.save({ folder: "Updated/" });
    expect(recs.get("Settings/Zeta")).toMatchObject({ fields: { folder: "Updated/" } });
    expect(recs.has("Parachute/Settings/Zeta")).toBe(false);
  });
});

describe("non-Markdown extension metadata (T-625)", () => {
  it("preserves normalized extension on Rec returned by query, get, and create (default md)", async () => {
    const calls: Call[] = [];
    const recs: Record<string, Record<string, unknown>> = {
      a: { ...book, id: "a", path: "Data/config", extension: ".YAML" },
      b: { ...book, id: "b", path: "Books/Plain" },
    };
    const deps: VaultsDeps = {
      list: () => [{ key: "home", name: "home", host: "hub.example", mine: true, home: true, level: "write", connector: "", view: null, reach: "anyone" }],
      door: async () => "records",
      applets: async () => [],
      request: async (_v, method, path, body) => {
        calls.push({ method, path, body });
        if (path.startsWith("/types")) return [];
        const one = /^\/records\/([^?/]+)/.exec(path);
        if (method === "GET" && one) return recs[decodeURIComponent(one[1])];
        if (method === "GET") return Object.values(recs);
        if (method === "POST") { const b = body as Record<string, unknown>; return { id: "new", path: b.path, extension: b.extension, types: [], tags: [], fields: {}, updatedAt: "2026-12-01T00:00:00Z" }; }
        throw new Error("unexpected");
      },
      watch: () => () => {},
      access: async () => { throw new Error("unused"); },
      revoke: async () => {},
      readOnly: async () => {},
      confirm: async () => "yes",
      emit: () => {},
    };
    const router = createRouter([createVaultsModule(["vaults"], deps)]);
    const call = (method: string, params: unknown) => router.call("vaults", method, params, {}, { charge() {}, closed: () => false });

    const q = (await call("query", { vault: "home" })) as { records: { id: string; extension: string }[] };
    expect(q.records.find((r) => r.id === "a")?.extension).toBe("yaml");
    expect(q.records.find((r) => r.id === "b")?.extension).toBe("md");

    const got = (await call("get", { vault: "home", id: "a" })) as { extension: string };
    expect(got.extension).toBe("yaml");
    const gotDefault = (await call("get", { vault: "home", id: "b" })) as { extension: string };
    expect(gotDefault.extension).toBe("md");

    for (const ext of ["md", "yaml", "yml", "json", "csv", "txt"]) {
      const created = (await call("create", { vault: "home", bytes: enc({ path: `Data/item-${ext}`, body: "x", extension: `.${ext.toUpperCase()}` }) })) as { extension: string };
      expect(calls.at(-1)?.body).toMatchObject({ extension: ext });
      expect(created.extension).toBe(ext);
    }
  });

  it("hard-refuses code extensions (tsx, jsx, js, ts, html, css) on vaults.create, and paths that end like code the app runs", async () => {
    const { call, calls } = setup(["vaults"]);
    for (const ext of ["tsx", "jsx", "js", "ts", "html", "css", ".tsx", ".JS"]) {
      await expect(call("create", { vault: "home", bytes: enc({ path: "Data/evil", body: "alert(1)", extension: ext }) }), `extension=${ext}`).rejects.toMatchObject({ code: "bad_params" });
    }
    // a path that ends like code the app runs (html, tsx, jsx) is refused; a title like "Learning Next.js" is a note
    for (const p of ["Learning Next.js", "Notes/Node.ts", "Tech/app.css"]) expect(writablePath(p), p).toBe(true);
    for (const p of ["Data/a.tsx", "Data/a.jsx", "Data/a.html", "Data/a.htm"]) {
      expect(writablePath(p), p).toBe(false);
      await expect(call("create", { vault: "home", bytes: enc({ path: p, body: "alert(1)" }) }), `path=${p}`).rejects.toMatchObject({ code: "bad_params" });
    }
    expect(calls.filter((c) => c.method === "POST")).toEqual([]);
  });
});

// Made by (T-641): a list asks the hub for what one person, or one writer of theirs, made (the hub's write stamps,
// vault#298), and with `named` each row says who made it, as `get` names one record's maker.
describe("vaults.query: who made each note (T-641)", () => {
  const stamped = [
    { id: "a", path: "Pie", tags: [], createdBy: "u-bo", createdVia: "key:3f2a0000-0000-4000-8000-000000000000", lastUpdatedBy: "u-bo", lastUpdatedVia: null },
    { id: "b", path: "Jam", tags: [], createdBy: "u-bo", createdVia: "key:claude", lastUpdatedBy: null, lastUpdatedVia: null },
    { id: "c", path: "Soup", tags: [], createdBy: "u-me", createdVia: "key:self-client", lastUpdatedBy: null, lastUpdatedVia: null },
    { id: "d", path: "Old stew", tags: [], createdBy: null, createdVia: null, lastUpdatedBy: null, lastUpdatedVia: null },
  ];
  const make = (over: Partial<Record<"names" | "knownNames" | "emit", unknown>> = {}) => {
    const paths: string[] = [];
    const deps = {
      list: () => [{ key: "home", name: "home", host: "hub.example", mine: true, home: true, level: "write", connector: "", view: null, reach: "anyone" }],
      door: async () => "records",
      async request(_v: string, _m: string, path: string) { paths.push(path); return path.startsWith("/writers") ? { writers: [] } : path.startsWith("/types") || path.startsWith("/tags") ? [] : stamped; },
      self: () => "self-client", account: () => "u-me",
      knownNames: () => ({ "u-bo": { name: "Bo", you: false }, "u-me": { name: "Aaron", you: true } }),
      names: async () => ({ "u-bo": { name: "Bo", you: false }, "u-me": { name: "Aaron", you: true } }),
      watch: () => () => {}, emit: () => {},
      ...over,
    } as unknown as VaultsDeps;
    const router = createRouter([createVaultsModule(["vaults"], deps)]);
    let charged = 0, room = Infinity;
    return { paths, charged: () => charged, room: (n: number) => { room = n; }, call: (p: unknown) => router.call("vaults", "query", p, {}, { charge(n: number) { if (charged + n > room) throw Object.assign(new Error("rate_limited"), { code: "rate_limited" }); charged += n; }, closed: () => false }) as Promise<{ records: { id: string; madeBy?: string; maker?: { person: string | null } }[] }> };
  };
  it("asks the hub for one person's, or one writer's, notes", () => {
    const u = new URLSearchParams(queryPath({ vault: "v", where: [], limit: 10, offset: 0, createdBy: "u-bo", createdVia: "key:claude" }, "records").split("?")[1]);
    expect([u.get("created_by"), u.get("created_via")]).toEqual(["u-bo", "key:claude"]);
    expect(queryPath({ vault: "v", where: [], limit: 10, offset: 0 }, "notes")).not.toContain("created_by");
  });
  it("refuses a stamp that isn't plain words, or `named` that isn't yes or no", async () => {
    const { call } = make();
    for (const bad of [{ vault: "home", createdBy: "" }, { vault: "home", createdBy: "x".repeat(201) }, { vault: "home", createdVia: "a‮b" }, { vault: "home", named: "yes" }])
      await expect(call(bad)).rejects.toMatchObject({ code: "bad_params" });
  });
  it("with `named`, each row says who made it: you, Bo, Bo's AI apart from Bo; a note stamped by no one, nobody", async () => {
    const { call } = make();
    const { records } = await call({ vault: "home", named: true });
    const by = Object.fromEntries(records.map((r) => [r.id, { madeBy: r.madeBy, maker: r.maker }]));
    expect(by.a.maker).toEqual({ by: "u-bo", via: "key:3f2a0000-0000-4000-8000-000000000000", person: "Bo", you: false, ai: false });
    expect(by.b).toEqual({ madeBy: "Bo's claude", maker: { by: "u-bo", via: "key:claude", person: "Bo", you: false, ai: true } });
    expect(by.c.maker).toMatchObject({ you: true, ai: false });
    expect(by.d).toEqual({ madeBy: undefined, maker: undefined });
    // without `named`, a list names no one (and reads nothing more)
    const plain = await call({ vault: "home" });
    expect(plain.records.every((r) => r.maker === undefined && r.madeBy === undefined)).toBe(true);
  });
  it("never waits more than 2 s on the sharing hub's names; a stamp is asked once a minute at most, and only that read is charged", async () => {
    vi.useFakeTimers();
    try {
      // a hub that hangs: the list draws unnamed at 2 s, a second list asks nothing more, and names come late are drawn
      let asked = 0, answer: (n: Record<string, { name: string; you: boolean }>) => void = () => {};
      const fresh: string[] = [];
      const hung = make({ knownNames: () => ({}), names: () => { asked++; return new Promise((ok) => { answer = ok; }); }, emit: (e: string) => fresh.push(e) });
      const read = hung.call({ vault: "home", named: true });
      await vi.advanceTimersByTimeAsync(2000);
      expect((await read).records.find((r) => r.id === "a")?.maker?.person).toBeNull();
      const again = hung.call({ vault: "home", named: true });
      await vi.advanceTimersByTimeAsync(2000);
      await again;
      expect(asked).toBe(1);
      answer({ "u-bo": { name: "Bo", you: false } });
      await vi.advanceTimersByTimeAsync(1000);
      expect(fresh).toEqual(["vault.fresh"]);
      // a list that needs no name waits on no one's read; a read with no answer in 10 s is let go, asked again after the minute
      let known: Record<string, { name: string; you: boolean }> = {}, asks = 0;
      const stuck = make({ knownNames: () => known, names: () => { asks++; return new Promise(() => {}); } });
      void stuck.call({ vault: "home", named: true });
      await vi.advanceTimersByTimeAsync(0);
      known = { "u-bo": { name: "Bo", you: false }, "u-me": { name: "Aaron", you: true } };
      let drawn = false;
      void stuck.call({ vault: "home", named: true }).then(() => { drawn = true; });
      await vi.advanceTimersByTimeAsync(0);
      expect(drawn).toBe(true);
      known = {};
      await vi.advanceTimersByTimeAsync(61_000);
      let after = false;
      void stuck.call({ vault: "home", named: true }).then(() => { after = true; });
      await vi.advanceTimersByTimeAsync(2000);
      expect([asks, after]).toEqual([2, true]);
      // two reads a list waits on: past 2 s, the names of the one that came are kept, though the other hangs
      let some: Record<string, { name: string; you: boolean }> = { "u-me": { name: "Aaron", you: true } };
      const two = make({ knownNames: () => some, names: (_v: string, bys: string[]) => bys.includes("u-bo") ? new Promise((ok) => setTimeout(() => ok({ "u-bo": { name: "Bo", you: false } }), 300)) : new Promise(() => {}) });
      void two.call({ vault: "home", named: true });
      await vi.advanceTimersByTimeAsync(0);
      some = {};
      const both = two.call({ vault: "home", named: true });
      await vi.advanceTimersByTimeAsync(2000);
      expect((await both).records.find((r) => r.id === "a")?.maker?.person).toBe("Bo");
      // a hub that says wait: the shell's read answers with no names (never fails); not asked, or charged, again for a minute
      let refused = 0;
      const no = make({ knownNames: () => ({}), names: async () => { refused++; return {}; } });
      await no.call({ vault: "home", named: true });
      const charged = no.charged();
      await no.call({ vault: "home", named: true });
      expect([refused, no.charged() - charged]).toEqual([1, 1]); // (the list itself)
      await vi.advanceTimersByTimeAsync(61_000);
      await no.call({ vault: "home", named: true });
      expect(refused).toBe(2);
    } finally { vi.useRealTimers(); }
  });
  it("a frame out of calls still has its list, drawn with the names known: the names read is the one left out", async () => {
    vi.useFakeTimers();
    try {
      let asked = 0;
      const { call, room, charged } = make({ knownNames: () => ({}), names: async () => { asked++; return {}; } });
      await call({ vault: "home", named: true });
      // past the minute: the list (1) and the writers with their receipts (2) fit, the names read doesn't
      await vi.advanceTimersByTimeAsync(61_000);
      room(charged() + 3);
      const { records } = await call({ vault: "home", named: true });
      expect([records.length, asked]).toEqual([4, 1]);
    } finally { vi.useRealTimers(); }
  });
});

describe("the vault's working-rules type among its types (T-643)", () => {
  const typesWith = async (door: "records" | "notes", shape: (() => Promise<"v34" | "legacy" | null>) | undefined) => {
    const deps = {
      list: () => [{ key: "home", name: "home", host: "h", mine: true, home: true, level: "write", connector: "https://h/vault/home/mcp", view: null, reach: "anyone" }],
      door: async () => door, ...(shape ? { shape } : {}),
      request: async () => [{ name: "skill", kind: "type", count: 2, fields: { description: { type: "string" } } }, { name: "book", kind: "type", count: 1, fields: { status: { type: "string" } } }],
      applets: async () => [], watch: () => () => {}, access: async () => { throw new Error("no"); }, revoke: async () => {}, readOnly: async () => {}, confirm: async () => "yes", emit: () => {},
    } as unknown as VaultsDeps;
    const router = createRouter([createVaultsModule(["vaults"], deps)]);
    const rows = await router.call("vaults", "types", { vault: "home" }, {}, { charge() {}, closed: () => false }) as { name: string; rules?: true }[];
    return Object.fromEntries(rows.map((r) => [r.name, r.rules ?? false]));
  };
  it("a plain skill type is working rules below schema 34, the person's own type on 34, and nothing is said when the vault doesn't say", async () => {
    expect(await typesWith("records", async () => "legacy")).toEqual({ skill: true, book: false });
    expect(await typesWith("notes", undefined)).toEqual({ skill: true, book: false });
    expect(await typesWith("records", async () => "v34")).toEqual({ skill: false, book: false });
    expect(await typesWith("records", async () => null)).toEqual({ skill: false, book: false });
    expect(await typesWith("records", async () => { throw new Error("offline"); })).toEqual({ skill: false, book: false });
  });
});

describe("vaults.queue: a write kept for later is judged as vaults.create / update are (T-679)", () => {
  const blog = { name: "blog-post", kind: "type", count: 1, fields: { published: { type: "boolean", default: true } } };
  const make = (o: { words?: ("vaults" | "sharing")[]; online?: boolean; kept?: boolean } = {}) => {
    const queued: unknown[] = [];
    const emitted: string[] = [];
    let changed: (() => void) | null = null;
    const typesRow = [{ name: "book", kind: "type", count: 2, fields: {} }, blog];
    const deps = {
      list: () => [{ key: "home", name: "home", host: "hub.example", mine: true, home: true, level: "write", connector: "c", view: null, reach: "anyone" }],
      door: async () => "records",
      async request(_v: string, _m: string, path: string) {
        if (o.online === false) throw Object.assign(new Error("Failed to fetch"), { status: 0 });
        if (path.startsWith("/types")) return typesRow;
        throw new Error("404 not found");
      },
      ...(o.kept ? { kept: async (_v: string, path: string) => { if (path.startsWith("/types")) return typesRow; throw new Error("not kept"); } } : {}),
      outbox: {
        async queue(_v: string, w: unknown) { queued.push(w); return { id: "01KQ0000000000000000000000", vault: "home", record: "01KQ0000000000000000000000", kind: "create", path: "Notes/x", state: "waiting", madeAt: "2026-12-10T00:00:00.000Z", last: null }; },
        list: () => [],
        ownCreate: (_v: string, id: string) => (id === "01KQOWNCREATE0000000000000" ? { path: "Notes/mine" } : null),
        subscribe(cb: () => void) { changed = cb; return () => {}; },
      },
      emit: (e: string) => { emitted.push(e); },
    } as unknown as VaultsDeps;
    const router = createRouter([createVaultsModule(o.words ?? ["vaults"], deps)]);
    const call = (record: unknown) => router.call("vaults", "queue", { vault: "home", bytes: enc({ record }) }, {}, { charge() {}, closed: () => false });
    return { call, queued, emitted, changed: () => changed?.() };
  };
  it("a type that publishes what it is given is refused, online or from the kept copy offline; unjudged names aren't kept", async () => {
    await expect(make().call({ path: "Notes/x", body: "w", types: ["blog-post"] })).rejects.toThrow(/publishing is sharing's/);
    await expect(make({ online: false, kept: true }).call({ path: "Notes/x", body: "w", types: ["blog-post"] })).rejects.toThrow(/publishing is sharing's/);
    await expect(make({ online: false, kept: true }).call({ id: "01KQ0000000000000000000001", path: "Notes/y", types: { add: ["blog-post"] } })).rejects.toThrow(/publishing is sharing's/);
    await expect(make({ online: false }).call({ path: "Notes/x", body: "w", types: ["book"] })).rejects.toThrow(/can be checked only/);
    const ok = make({ online: false, kept: true });
    await ok.call({ path: "Notes/x", body: "w", types: ["book"] });
    expect(ok.queued).toHaveLength(1);
  });
  it("a change is judged on the record as read here, never on a path the applet names; one to its own unsent create has no version of its own", async () => {
    const m = make({ online: false, kept: true });
    // a published note, never read on this device: naming an ordinary path doesn't get it kept
    await expect(m.call({ id: "01KQ0000000000000000000009", path: "Notes/ok", body: "new words" })).rejects.toThrow(/only once it has been read/);
    expect(m.queued).toHaveLength(0);
    await m.call({ id: "01KQOWNCREATE0000000000000", body: "more words", if_updated_at: "2026-12-10T00:00:00.000Z" });
    expect(m.queued).toEqual([expect.objectContaining({ kind: "change", id: "01KQOWNCREATE0000000000000", path: "Notes/mine", base: null })]);
  });
  it("offline, a note opened online (its read kept with its words) takes a change into the outbox (T-700 R2)", async () => {
    const id = "01KQ0000000000000000000005";
    const note = { id, path: "Notes/Soup", body: "Leeks.", body_rev: "r1", types: [], tags: [], fields: {}, createdAt: "2026-12-10T00:00:00.000Z", updatedAt: "2026-12-10T00:00:00.000Z" };
    const asked: string[] = [];
    const deps = {
      list: () => [{ key: "home", name: "home", host: "hub.example", mine: true, home: true, level: "write", connector: "c", view: null, reach: "anyone" }],
      door: async () => "records",
      async request() { throw Object.assign(new Error("Failed to fetch"), { status: 0 }); },
      // the read cache, offline: only the read the Vault made when it opened the note (with its words) is kept
      async read(_v: string, path: string) {
        if (path.startsWith("/types")) return [];
        asked.push(path);
        if (path === `/records/${id}?include_links=true`) return note;
        throw Object.assign(new Error("Failed to fetch"), { status: 0 });
      },
      outbox: { async queue(_v: string, w: Record<string, unknown>) { queued.push(w); return { id: "01KQQ000000000000000000000", vault: "home", record: id, kind: "change", path: "Notes/Soup", state: "waiting", madeAt: "2026-12-10T00:00:00.000Z", last: null }; },
        list: () => [], ownCreate: () => null, subscribe() { return () => {}; } },
      emit() {},
    } as unknown as VaultsDeps;
    const queued: Record<string, unknown>[] = [];
    const router = createRouter([createVaultsModule(["vaults"], deps)]);
    const r = await router.call("vaults", "queue", { vault: "home", bytes: enc({ record: { id, body: "Leeks and thyme." } }) }, {}, { charge() {}, closed: () => false });
    expect(r).toMatchObject({ id, waiting: true });
    expect(queued).toEqual([expect.objectContaining({ kind: "change", id, path: "Notes/Soup", body: "Leeks and thyme.", base: { updatedAt: "2026-12-10T00:00:00.000Z", bodyRev: "r1" } })]);
    expect(asked).toEqual([`/records/${id}?include_links=true&include_body=false`, `/records/${id}?include_links=true`]);
  });
  it("a change to a record the hub answers is gone (online) is said as deleted, not as offline (T-700)", async () => {
    const m = make();
    await expect(m.call({ id: "01KQ0000000000000000000009", body: "new words" })).rejects.toThrow(/^not_found: this note was deleted$/);
    expect(m.queued).toHaveLength(0);
  });
  it("a file of its own kind (an extension) isn't kept for later: it would land as a note", async () => {
    const m = make();
    await expect(m.call({ path: "Data/list", body: "a,b", extension: "csv" })).rejects.toThrow(/saved while your vault can be reached/);
    expect(m.queued).toHaveLength(0);
  });
  it("only an applet with the vaults word hears what waits to go (sharing alone hears nothing)", () => {
    const sharing = make({ words: ["sharing"] });
    sharing.changed();
    expect(sharing.emitted).toEqual([]);
    const full = make();
    full.changed();
    expect(full.emitted).toEqual(["vaults.queued"]);
  });
});

describe("vaults.attach: picked files online and offline via outbox (T-601)", () => {
  it("uploads picked file handles online and queues them offline when unreachable (surfaced by vaults.attachments)", async () => {
    const id = "01KQ0000000000000000000010";
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 4, 0, 0, 0, 3]);
    const file = new File([png], "dish.png", { type: "image/png" });
    Object.defineProperty(file, "arrayBuffer", { value: async () => png.buffer.slice(0) });
    Object.defineProperty(file, "slice", { value: () => ({ arrayBuffer: async () => png.buffer.slice(0) }) });
    const chosen = { name: "dish.png", type: "image/png", size: png.byteLength, file };
    const rec = { id, path: "Recipes/Soup", body: "Broth", fields: {}, tags: [], types: [], updatedAt: "2026-12-15T00:00:00Z" };
    let online = true;
    const queued: Record<string, unknown>[] = [];
    const deps = {
      list: () => [{ key: "home", name: "home", host: "hub", mine: true, home: true, level: "write" as const }],
      door: async () => "records" as const,
      request: async (_v: string, _m: string, path: string) => {
        if (!online) throw new TypeError("Failed to fetch");
        if (path.startsWith(`/records/${id}/attachments`)) return [];
        if (path.startsWith(`/records/${id}`)) return rec;
        return [];
      },
      kept: async (_v: string, path: string) => (path.startsWith(`/records/${id}`) ? rec : null),
      files: (h: string) => (h === "f1" ? chosen : undefined),
      attachFile: async () => ({ name: "dish.png", type: "image/png", size: png.byteLength, parts: [{ path: "2026-12-15/dish.png", size: png.byteLength, sha256: "aa", id: "att-1" }] }),
      outbox: {
        queue: async (_v: string, w: Record<string, unknown>) => {
          const row = {
            id: "01KQ0000000000000000000099", vault: "home", record: id, kind: "attach" as const, path: rec.path, state: "waiting", madeAt: "2026-12-15T00:00:01Z", last: null,
            attachment: { name: "dish.png", type: "image/png", kind: "image" as const, size: png.byteLength, width: 4, height: 3 },
          };
          queued.push({ ...w, row });
          return row;
        },
        list: () => queued.map((q) => q.row),
        subscribe: () => () => {},
      },
      watch: () => () => {},
      access: async () => ({ level: "write", scope: "" }),
      applets: async () => [],
      revoke: async () => {},
      readOnly: async () => {},
      confirm: async () => "yes" as const,
      emit() {},
    } as unknown as VaultsDeps;
    const router = createRouter([createVaultsModule(["vaults"], deps)]);
    const ctx = { charge() {}, closed: () => false };

    // Online upload
    const up = await router.call("vaults", "attach", { vault: "home", id, file: "f1" }, {}, ctx) as Record<string, unknown>;
    expect(up).toMatchObject({ id: "att-1", path: "2026-12-15/dish.png", name: "dish.png", kind: "image", width: 4, height: 3 });

    // Offline fallback stages in outbox and shows up in vaults.attachments with waiting: true
    online = false;
    const off = await router.call("vaults", "attach", { vault: "home", id, file: "f1" }, {}, ctx) as Record<string, unknown>;
    expect(off).toMatchObject({ name: "dish.png", kind: "image", waiting: true, queuedId: "01KQ0000000000000000000099", width: 4, height: 3 });
    const listed = await router.call("vaults", "attachments", { vault: "home", id }, {}, ctx) as Record<string, unknown>[];
    expect(listed).toEqual([expect.objectContaining({ name: "dish.png", waiting: true, queuedId: "01KQ0000000000000000000099" })]);
  });
});
