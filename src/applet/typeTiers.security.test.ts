// Type tiers (T-643, DESIGN-TYPE-SYSTEM §6.1): on a schema-34 vault Parachute's own records may live in any folder,
// so a path's tier alone no longer keeps them from applets. A record carrying a `parachute/*` type is off-limits to a
// sealed applet wherever it lives (read and write), but its own settings record; Vault (and `vaults`) never reads a
// trust record and writes no built-in but a saved view. A record with no such type is judged by its path, as before.
import { describe, expect, it } from "vitest";
import { parseManifest } from "./manifest";
import { RECIPES } from "./fixtures";
import { createRouter } from "./router";
import { createVaultModule, type VaultNote } from "./modules/vault";
import { createVaultsModule, type VaultsDeps } from "./modules/vaults";
import { canSealedAppletReadRecord, canVaultsReadRecord, canVaultsWriteRecord, classifyRecord, classifyType, parachuteNames } from "./tiers";
import type { Resolved } from "./needs";

void parseManifest(RECIPES);
const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).buffer;
const at = "2026-12-01";

describe("classifyRecord: the stricter of a record's path tier and its type tier", () => {
  it("names a trust type tier 1, its own settings tier 3, a saved view and any other built-in tier 2, anything else none", () => {
    expect(classifyType({ types: ["parachute/approval"] })).toEqual({ tier: 1, kind: "trust" });
    expect(classifyType({ tags: ["parachute/keys"] })).toEqual({ tier: 1, kind: "trust" });
    expect(classifyType({ types: ["parachute/applet-settings"] })).toEqual({ tier: 3, kind: "applet-settings" });
    expect(classifyType({ types: ["parachute/view"] })).toEqual({ tier: 2, kind: "view" });
    for (const t of ["parachute/bundle", "parachute/settings", "parachute/theme", "parachute/applet", "parachute/held", "parachute/someday"]) expect(classifyType({ types: [t] }), t).toEqual({ tier: 2, kind: "builtin" });
    expect(classifyType({ types: ["book"], tags: ["parachute-jumps", "pаrachute/bundle"] })).toBeNull();
    expect(classifyRecord({ path: "Projects/World/bundle", types: ["parachute/bundle"] })).toEqual({ path: { tier: "user", kind: "user" }, type: { tier: 2, kind: "builtin" } });
    expect(parachuteNames({ types: ["parachute/view", "x"], tags: ["parachute/view"] })).toEqual(["parachute/view"]);
  });

  it("a sealed applet: a user path is not enough when the record is one of the app's own", () => {
    expect(canSealedAppletReadRecord({ path: "Recipes/Soup", types: ["recipe"] })).toBe(true);
    expect(canSealedAppletReadRecord({ path: "Recipes/bundle", types: ["parachute/bundle"] })).toBe(false);
    expect(canSealedAppletReadRecord({ path: "Recipes/view", types: ["parachute/view"] })).toBe(false);
    // its own settings record: at its single settings path only
    expect(canSealedAppletReadRecord({ path: "Parachute/Settings/Recipes", types: ["parachute/applet-settings"] })).toBe(true);
    expect(canSealedAppletReadRecord({ path: "Recipes/settings", types: ["parachute/applet-settings"] })).toBe(false);
  });

  it("Vault: never a trust record; writes no built-in but a saved view", () => {
    expect(canVaultsReadRecord({ path: "Recipes/a", types: ["parachute/approval"] })).toBe(false);
    expect(canVaultsReadRecord({ path: "Recipes/b", types: ["parachute/bundle"] })).toBe(true);
    expect(canVaultsWriteRecord({ path: "Recipes/b", types: ["parachute/bundle"] })).toBe(false);
    expect(canVaultsWriteRecord({ path: "Recipes/v", types: ["parachute/view"] })).toBe(true);
    expect(canVaultsWriteRecord({ path: "Recipes/n", types: ["recipe"] })).toBe(true);
  });
});

describe("modules/vault.ts: a sealed applet reaches no record of a parachute/* type, wherever it lives", () => {
  // all in a folder the applet is granted (Recipes/): only the type tells them apart. One row lists its type only among
  // its tags, as a live query's note does.
  const notes: VaultNote[] = [
    { id: "soup", path: "Recipes/Soup", content: "soup x", tags: ["recipe"], types: ["recipe"], updatedAt: at },
    { id: "bundle", path: "Recipes/World", content: "bundle x", tags: ["parachute/bundle", "parachute-bundle"], types: ["parachute/bundle"], metadata: { bundle: { id: "w" } }, updatedAt: at },
    { id: "settings", path: "Recipes/Settings", content: "settings x", tags: ["parachute/settings"], types: ["parachute/settings"], updatedAt: at },
    { id: "approval", path: "Recipes/Approval", content: "approval x", tags: ["parachute/approval"], types: ["parachute/approval"], updatedAt: at },
    { id: "view", path: "Recipes/View", content: "view x", tags: ["parachute/view"], types: ["parachute/view"], updatedAt: at },
    { id: "held", path: "Recipes/Held", content: "held x", tags: ["parachute/held"], types: ["parachute/held"], updatedAt: at },
    { id: "live", path: "Recipes/Live", content: "live x", tags: ["parachute/theme", "parachute-theme"], updatedAt: at },
    { id: "own", path: "Parachute/Settings/Recipes", content: "# own x", tags: ["parachute/applet-settings"], types: ["parachute/applet-settings"], metadata: { sort: "name" }, updatedAt: at },
  ];
  const names = (n: VaultNote) => { const own = parachuteNames(n); return own.length ? { types: own } : {}; };
  const saved: string[] = [];
  const mod = createVaultModule({
    // what vaultDeps.ts lists: each path row with the parachute/* names its note carries
    listPaths: async () => notes.map((n) => ({ id: n.id, path: n.path ?? null, updatedAt: n.updatedAt, ...names(n) })),
    getNote: async (ref) => { const hit = notes.find((n) => n.id === ref || n.path === ref); if (!hit) throw Object.assign(new Error("not found"), { status: 404 }); return hit; },
    search: async () => notes.map((n) => ({ id: n.id, path: n.path ?? null, snippet: "x", ...names(n) })),
    listFields: async (prefix) => notes.filter((n) => (n.path ?? "").startsWith(prefix)),
    list: async (prefix) => notes.filter((n) => (n.path ?? "").startsWith(prefix)),
    query: async (prefix) => notes.filter((n) => (n.path ?? "").startsWith(prefix)),
    create: async (path, content, tags, more) => ({ id: "new1", path, content, tags, metadata: more?.metadata, updatedAt: "2026-12-02" }),
    save: async (id, content) => { saved.push(id); return { ...(notes.find((n) => n.id === id)!), content, updatedAt: "2026-12-02" }; },
  });
  const scopes: Resolved = { "vault.read": ["Recipes/", "Parachute/Settings/Recipes"], "vault.create": ["Recipes/"], "vault.update": ["Recipes/", "Parachute/Settings/Recipes"] };
  const router = createRouter([mod]);
  const fetch = (method: string, path: string, body: unknown = null) =>
    router.call("vault", "fetch", { method, path, headers: {}, body: body === null ? null : JSON.stringify(body) }, scopes, { charge() {}, closed: () => false }) as Promise<{ status: number; body: string }>;
  const BLOCKED = ["bundle", "settings", "approval", "view", "held", "live"];

  it("get: not found; lists, searches and folder reads leave them out", async () => {
    for (const id of BLOCKED) expect((await fetch("GET", `/api/notes/${id}`)).status, id).toBe(404);
    expect((await fetch("GET", "/api/notes/soup")).status).toBe(200);
    for (const q of ["/api/notes", "/api/notes?search=x", "/api/notes?path_prefix=Recipes/", "/api/notes?path_prefix=Recipes/&include_content=true", "/api/notes?path_prefix=Recipes/&include_metadata=true"]) {
      const res = await fetch("GET", q);
      expect(res.status, q).toBe(200);
      const ids = (JSON.parse(res.body) as { id: string }[]).map((n) => n.id);
      expect(ids, q).toContain("soup");
      for (const b of BLOCKED) expect(ids, `${q} leaves out ${b}`).not.toContain(b);
    }
  });

  it("update: refused, the body included, so nothing is written", async () => {
    for (const id of BLOCKED) {
      const res = await fetch("PATCH", `/api/notes/${id}`, { if_updated_at: at, content: "mine now" });
      expect([403, 404], id).toContain(res.status);
    }
    expect(saved).toEqual([]);
  });

  it("its own settings record stays its own: read and changed, as before", async () => {
    expect((await fetch("GET", "/api/notes/own")).status).toBe(200);
    expect((await fetch("PATCH", "/api/notes/own", { if_updated_at: at, content: "ok", metadata: { sort: "date" } })).status).toBe(200);
    expect(saved).toEqual(["own"]);
  });
});

describe("modules/vaults.ts: Vault never reads a trust record, and changes no built-in but a saved view", () => {
  const rec = (id: string, types: string[], tags: string[] = [], fields: Record<string, unknown> = {}) => ({ id, path: `Books/${id}`, body: id, types, tags, fields, updatedAt: "2026-12-01T00:00:00Z" });
  const recs: Record<string, Record<string, unknown>> = {
    dune: rec("dune", ["book"]),
    trust: rec("trust", ["parachute/allowed"], ["parachute-allowed"]),
    bundle: rec("bundle", ["parachute/bundle"], ["parachute-bundle"], { bundle: { id: "b" } }),
    view: rec("view", ["parachute/view"], ["parachute-view"], { view: { layout: "list" } }),
  };
  const patched: string[] = [], posted: string[] = [];
  // a deleted bundle, at a folder of the person's (bundles are found by their type anywhere on schema 34)
  const goneBundle = { path: "Worlds/Pink/bundle", types: ["parachute/bundle"], tags: [], fields: { contract: 1, slug: "pink" } };
  const deps: VaultsDeps = {
    list: () => [{ key: "home", name: "home", host: "h", mine: true, home: true, level: "write", connector: "", view: null, reach: "anyone" }],
    door: async () => "records",
    applets: async () => [],
    request: async (_v, method, path) => {
      if (path.startsWith("/types")) return [];
      if (path === "/records/gone/versions/0") return { version: goneBundle };
      if (path.startsWith("/records/gone/versions?")) return { versions: [goneBundle] };
      if (method === "POST") { posted.push(path); return { id: "new", path: "x", types: [], tags: [], fields: {}, body: "", updatedAt: "2026-12-01T00:00:00Z" }; }
      const one = /^\/records\/([^?/]+)/.exec(path);
      if (method === "PATCH" && one) { patched.push(decodeURIComponent(one[1])); return recs[decodeURIComponent(one[1])]; }
      if (method === "GET" && one) { const r = recs[decodeURIComponent(one[1])]; if (!r) throw Object.assign(new Error("404"), { status: 404 }); return r; }
      if (method === "GET") return Object.values(recs);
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

  it("a trust record in an ordinary folder: refused to get, left out of a query", async () => {
    await expect(call("get", { vault: "home", id: "trust" })).rejects.toMatchObject({ code: "out_of_scope" });
    const ids = ((await call("query", { vault: "home", path: "Books/" })) as { records: { id: string }[] }).records.map((r) => r.id);
    expect(ids).toEqual(expect.arrayContaining(["dune", "bundle", "view"]));
    expect(ids).not.toContain("trust");
  });

  it("a bundle can't be changed there; a saved view and the person's own record can", async () => {
    const change = { if_updated_at: "2026-12-01T00:00:00Z", body: "changed" };
    await expect(call("update", { vault: "home", id: "bundle", bytes: enc(change) })).rejects.toMatchObject({ code: "out_of_scope" });
    await expect(call("update", { vault: "home", id: "view", bytes: enc(change) })).resolves.toBeTruthy();
    await expect(call("update", { vault: "home", id: "dune", bytes: enc(change) })).resolves.toBeTruthy();
    expect(patched).toEqual(["view", "dune"]);
  });

  it("a deleted built-in isn't put back, and a saved view's name goes only on a saved view in its folder", async () => {
    await expect(call("restore", { vault: "home", id: "gone", ix: 0 })).rejects.toMatchObject({ code: "out_of_scope" });
    await expect(call("create", { vault: "home", bytes: enc({ path: "Notes/x", body: "", types: ["parachute/view"] }) })).rejects.toMatchObject({ code: "out_of_scope" });
    await expect(call("update", { vault: "home", id: "dune", bytes: enc({ if_updated_at: "2026-12-01T00:00:00Z", types: { add: ["parachute/view"] } }) })).rejects.toMatchObject({ code: "out_of_scope" });
    expect(posted).toEqual([]);
    expect(patched).toEqual(["view", "dune"]);
  });
});
