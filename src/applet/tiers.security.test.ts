// Red-first security tests for T-625 4-tier access policy (src/applet/tiers.ts):
// Closes Hole 1 (sealed applets requesting/reading Parachute/ or Applets/ or Components/)
// and Hole 2 (sealed applets requesting folder-wide Settings/ or Parachute/Settings/, or another applet's settings).
import { describe, expect, it } from "vitest";
import { classifyPath } from "./tiers";
import { parseManifest } from "./manifest";
import { RECIPES } from "./fixtures";
import { createRouter } from "./router";
import { createVaultModule, type VaultNote } from "./modules/vault";
import { createVaultsModule, writablePath, type VaultsDeps } from "./modules/vaults";
import type { Resolved } from "./needs";

const withAllow = (allow: unknown[], extra: Record<string, unknown> = {}) => ({
  ...RECIPES,
  ...extra,
  search: [],
  access: [{ vault: "here", allow }],
});

const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).buffer;

describe("Hole 1 & Hole 2 — manifest.ts refuses Tier 0, Tier 1, Tier 2, folder-wide Settings/, and other applets' settings", () => {
  it.each([
    // Tier 0 (Vault Engine)
    ".parachute/",
    ".Parachute/state/",
    // Tier 1 (Sealed Trust)
    "Parachute/Approvals/",
    "parachute/approvals/",
    "Parachute/Allowed/",
    "Parachute/Approved/",
    "Parachute/Keys/",
    // Tier 2 (Shell Config & Code, plus broad Parachute/ and legacy Applets/, Components/)
    "Parachute/",
    "parachute/",
    "Parachute/Bundles/",
    "Parachute/Apps/",
    "Parachute/Applets/",
    "Parachute/Components/",
    "Parachute/From/",
    "Parachute/Receipts/",
    "Parachute/Theme/",
    "Parachute/Looks/",
    "parachute/looks/",
    "Parachute/Looks/Studio",
    "Parachute/Looks/Previous",
    "Parachute/Settings",
    "Parachute/Theme",
    "Parachute/Keys",
    "Parachute/Frame",
    "Applets/",
    "applets/Recipes/",
    "Components/",
    "components/Events/",
    // Hole 2: folder-wide Settings/ and Parachute/Settings/
    "Settings/",
    "settings/",
    "Parachute/Settings/",
    "parachute/settings/",
    "Parachute/Settings/Sub/",
    // Another applet's settings record (RECIPES has name "Recipes", id "recipes")
    "Parachute/Settings/Other",
    // Tier 3 saved views (Vault-only via vaults.ts, not ordinary sealed applets)
    "Parachute/Views/",
    "Parachute/Views/book/",
  ])("manifest refuses %s", (path) => {
    const r = parseManifest(withAllow([{ path, verbs: ["read"] }]));
    expect(r.ok, `expected parseManifest to refuse ${path}`).toBe(false);
  });

  it("manifest keeps 0.9.0's legacy rules: another legacy Settings/<Name> record (stressed on the card) and a folder of the person's own inside Settings/", () => {
    for (const path of ["Settings/Other", "Settings/Home/"]) {
      const r = parseManifest(withAllow([{ path, verbs: ["read"] }]));
      expect(r.ok, `expected parseManifest to allow ${path}`).toBe(true);
    }
  });

  it("manifest allows the applet's own Tier 3 settings record (Parachute/Settings/<Name> and legacy Settings/<Name>)", () => {
    for (const path of ["Parachute/Settings/Recipes", "Settings/Recipes"]) {
      const r = parseManifest(withAllow([{ path: "Recipes/", verbs: ["read"] }, { path, verbs: ["read", "create", "update"] }]));
      expect(r.ok, path).toBe(true);
      if (r.ok) expect(r.manifest.allow.map((x) => x.path)).toContain(path);
    }
  });
});

describe("Hole 1 & Hole 2 — modules/vault.ts blocks Tier 0/1/2 reads & writes even if a scope contains them", () => {
  const secretNotes: VaultNote[] = [
    { id: "t0", path: ".parachute/state", content: "engine", tags: [], updatedAt: "2026-12-01" },
    { id: "t1a", path: "Parachute/Approvals/hub/home/n1", content: "sig", tags: ["parachute-approval"], updatedAt: "2026-12-01" },
    { id: "t1b", path: "Parachute/Allowed/hub/home/n1", content: "allowed", tags: ["parachute-allowed"], updatedAt: "2026-12-01" },
    { id: "t1c", path: "Parachute/Keys", content: "keys", tags: ["parachute-keys"], updatedAt: "2026-12-01" },
    { id: "t1d", path: "Parachute/Approved/hub/home/n1", content: "approved", tags: [], updatedAt: "2026-12-01" },
    { id: "t2s", path: "Parachute/Settings", content: "shell settings", tags: ["parachute-settings"], updatedAt: "2026-12-01" },
    { id: "t2b", path: "Parachute/Bundles/start", content: "bundle", tags: ["parachute-bundle"], updatedAt: "2026-12-01" },
    { id: "t2t", path: "Parachute/Theme", content: "theme", tags: ["parachute-theme"], updatedAt: "2026-12-01" },
    { id: "t2lk", path: "Parachute/Looks/Studio", content: "look", tags: ["parachute-look"], updatedAt: "2026-12-01" },
    { id: "t2a", path: "Parachute/Applets/Vault", content: "code", tags: ["applet"], updatedAt: "2026-12-01" },
    { id: "t2la", path: "Applets/Vault", content: "legacy code", tags: ["applet"], updatedAt: "2026-12-01" },
    { id: "t2c", path: "Parachute/Components/Events", content: "comp", tags: ["component"], updatedAt: "2026-12-01" },
    { id: "t2lc", path: "Components/Events", content: "legacy comp", tags: ["component"], updatedAt: "2026-12-01" },
    { id: "own", path: "Parachute/Settings/Recipes", content: "# Recipes settings", tags: [], metadata: { sort: "name" }, updatedAt: "2026-12-01" },
    { id: "other", path: "Parachute/Settings/Other", content: "# Other settings", tags: [], metadata: { secret: "x" }, updatedAt: "2026-12-01" },
    { id: "r1", path: "Recipes/Soup", content: "soup", tags: ["recipe"], updatedAt: "2026-12-01" },
  ];

  function setupVault(scopes: Resolved) {
    const mod = createVaultModule({
      listPaths: async () => secretNotes.map((n) => ({ id: n.id, path: n.path ?? null, updatedAt: n.updatedAt })),
      getNote: async (ref) => {
        const hit = secretNotes.find((n) => n.id === ref || n.path === ref);
        if (!hit) throw Object.assign(new Error("not found"), { status: 404 });
        return hit;
      },
      search: async () => secretNotes.map((n) => ({ id: n.id, path: n.path ?? null, snippet: "x" })),
      listFields: async (prefix) => secretNotes.filter((n) => (n.path ?? "").startsWith(prefix)),
      list: async (prefix) => secretNotes.filter((n) => (n.path ?? "").startsWith(prefix)),
      query: async (prefix) => secretNotes.filter((n) => (n.path ?? "").startsWith(prefix)),
      create: async (path, content, tags, more) => ({ id: "new1", path, content, tags, metadata: more?.metadata, updatedAt: "2026-12-02" }),
      save: async (id, content) => ({ ...(secretNotes.find((n) => n.id === id)!), content, updatedAt: "2026-12-02" }),
    });
    const router = createRouter([mod]);
    const fetch = (method: string, path: string, body: unknown = null) =>
      router.call("vault", "fetch", { method, path, headers: {}, body: body === null ? null : JSON.stringify(body) }, scopes, { charge() {}, closed: () => false }) as Promise<{ status: number; body: string }>;
    return { fetch };
  }

  it("blocks reading Tier 0, Tier 1, and Tier 2 notes even if scopes were forced wide", async () => {
    const forcedWide: Resolved = {
      "vault.read": [".parachute/", "Parachute/", "Applets/", "Components/", "Recipes/", "Parachute/Settings/Recipes"],
      "vault.create": [".parachute/", "Parachute/", "Applets/", "Components/", "Recipes/", "Parachute/Settings/Recipes"],
      "vault.update": [".parachute/", "Parachute/", "Applets/", "Components/", "Recipes/", "Parachute/Settings/Recipes"],
    };
    const { fetch } = setupVault(forcedWide);

    for (const id of ["t0", "t1a", "t1b", "t1c", "t1d", "t2s", "t2b", "t2t", "t2lk", "t2a", "t2la", "t2c", "t2lc"]) {
      expect((await fetch("GET", `/api/notes/${id}`)).status, `GET /api/notes/${id}`).toBe(404);
    }

    const listed = JSON.parse((await fetch("GET", "/api/notes")).body) as { id: string; path: string }[];
    const ids = listed.map((n) => n.id);
    expect(ids).toContain("r1");
    expect(ids).toContain("own");
    for (const blocked of ["t0", "t1a", "t1b", "t1c", "t1d", "t2s", "t2b", "t2t", "t2lk", "t2a", "t2la", "t2c", "t2lc"]) {
      expect(ids, `list must exclude ${blocked}`).not.toContain(blocked);
    }

    const searched = JSON.parse((await fetch("GET", "/api/notes?search=x")).body) as { id: string }[];
    for (const blocked of ["t0", "t1a", "t1b", "t1c", "t1d", "t2s", "t2b", "t2t", "t2lk", "t2a", "t2la", "t2c", "t2lc"]) {
      expect(searched.map((n) => n.id), `search must exclude ${blocked}`).not.toContain(blocked);
    }
  });

  it("scopes Tier 3 settings record strictly to Parachute/Settings/Recipes (can read/write own, cannot read/write Other or Parachute/Settings)", async () => {
    const scopes: Resolved = {
      "vault.read": ["Recipes/", "Parachute/Settings/Recipes"],
      "vault.create": ["Recipes/", "Parachute/Settings/Recipes"],
      "vault.update": ["Recipes/", "Parachute/Settings/Recipes"],
    };
    const { fetch } = setupVault(scopes);

    expect((await fetch("GET", "/api/notes/own")).status).toBe(200);
    expect((await fetch("PATCH", "/api/notes/own", { if_updated_at: "2026-12-01", content: "ok", metadata: { sort: "date" } })).status).toBe(200);
    expect((await fetch("POST", "/api/notes", { path: "Parachute/Settings/Recipes", content: "ok" })).status).toBe(201);

    // Cannot read or write another applet's settings or shell Parachute/Settings
    expect((await fetch("GET", "/api/notes/other")).status).toBe(404);
    expect((await fetch("GET", "/api/notes/t2s")).status).toBe(404);
    expect((await fetch("POST", "/api/notes", { path: "Parachute/Settings/Other", content: "x" })).status).toBe(403);
    expect((await fetch("POST", "/api/notes", { path: "Parachute/Settings", content: "x" })).status).toBe(403);
    expect((await fetch("GET", "/api/notes?path_prefix=Parachute/Settings/")).status).toBe(403);
    expect((await fetch("GET", "/api/notes?path_prefix=Settings/")).status).toBe(403);
  });
});

describe("Tier 0 & Tier 1 — modules/vaults.ts refuses .parachute/ and sealed trust records even for Vault", () => {
  const recs: Record<string, Record<string, unknown>> = {
    t0: { id: "t0", path: ".parachute/state", body: "engine", types: [], tags: [], fields: {}, updatedAt: "2026-12-01T00:00:00Z" },
    t1a: { id: "t1a", path: "Parachute/Approvals/h/v/n1", body: "sig", types: [], tags: ["parachute-approval"], fields: {}, updatedAt: "2026-12-01T00:00:00Z" },
    t1b: { id: "t1b", path: "Parachute/Allowed/h/v/n1", body: "allow", types: [], tags: ["parachute-allowed"], fields: {}, updatedAt: "2026-12-01T00:00:00Z" },
    t1c: { id: "t1c", path: "Parachute/Keys", body: "keys", types: [], tags: ["parachute-keys"], fields: {}, updatedAt: "2026-12-01T00:00:00Z" },
    t1d: { id: "t1d", path: "Parachute/Approved/h/v/n1", body: "approved", types: [], tags: [], fields: {}, updatedAt: "2026-12-01T00:00:00Z" },
    t2f: { id: "t2f", path: "Parachute/From/techne/notes", body: "pointer", types: [], tags: ["parachute-pointer"], fields: {}, updatedAt: "2026-12-01T00:00:00Z" },
    t3v: { id: "t3v", path: "Parachute/Views/book/Read", body: "", types: [], tags: ["parachute-view"], fields: { view: {} }, updatedAt: "2026-12-01T00:00:00Z" },
    u1: { id: "u1", path: "Books/Dune", body: "spice", types: ["book"], tags: [], fields: {}, updatedAt: "2026-12-01T00:00:00Z" },
    // a record with no path of its own (an AI's, named by its id): the person's, and listed as before
    np: { id: "np", body: "words", types: [], tags: [], fields: {}, updatedAt: "2026-12-01T00:00:00Z" },
  };
  const deps: VaultsDeps = {
    list: () => [{ key: "home", name: "home", host: "h", mine: true, home: true, level: "write", connector: "", view: null, reach: "anyone" }],
    door: async () => "records",
    applets: async () => [],
    request: async (_v, method, path) => {
      if (path.startsWith("/types")) return [];
      const one = /^\/records\/([^?/]+)/.exec(path);
      if (method === "GET" && one) {
        const r = recs[decodeURIComponent(one[1])];
        if (!r) throw Object.assign(new Error("404"), { status: 404 });
        return r;
      }
      if (method === "GET") return Object.values(recs);
      return { id: "new", path: "Parachute/Settings/Capture", body: "", types: [], tags: [], fields: {}, updatedAt: "2026-12-02T00:00:00Z" };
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

  it("refuses direct query and get on Tier 0 and Tier 1, and filters them out of broad Parachute/ queries", async () => {
    for (const path of [".parachute/", "Parachute/Approvals/", "Parachute/Allowed/", "Parachute/Keys/", "Parachute/Approved/"]) {
      await expect(call("query", { vault: "home", path }), `query ${path}`).rejects.toMatchObject({ code: "out_of_scope" });
    }
    for (const id of ["t0", "t1a", "t1b", "t1c", "t1d"]) {
      await expect(call("get", { vault: "home", id }), `get ${id}`).rejects.toMatchObject({ code: "out_of_scope" });
    }
    const q = (await call("query", { vault: "home", path: "Parachute/" })) as { records: { id: string }[] };
    const ids = q.records.map((r) => r.id);
    for (const blocked of ["t0", "t1a", "t1b", "t1c", "t1d"]) expect(ids, `broad query must filter ${blocked}`).not.toContain(blocked);
    expect(ids).toContain("t2f");
    expect(ids).toContain("t3v");
    expect(ids).toContain("np");
  });

  it("an old version of a trust record, or its history, is no applet's: by the version's path and the record's now, and refused when neither is known", async () => {
    const versions: Record<string, unknown> = {
      t1a: { version: { version_ix: 0, path: "Parachute/Approvals/h/v/n1", body: "old sig", superseded_at: "2026-11-30T00:00:00Z" } },
      t1c: { version: { version_ix: 0, body: "old keys", superseded_at: "2026-11-30T00:00:00Z" } },
      u1: { version: { version_ix: 0, path: "Books/Dune", body: "old spice", superseded_at: "2026-11-30T00:00:00Z" } },
      gone: { version: { version_ix: 0, body: "no path kept", superseded_at: "2026-11-30T00:00:00Z" } },
      // a deleted note that had no path of its own: the person's, its history shown as before
      pathless: { version: { version_ix: 0, path: null, body: "an AI's note", superseded_at: "2026-11-30T00:00:00Z" } },
    };
    const was = deps.request;
    deps.request = async (v, method, path, body) => {
      const m = /^\/records\/([^/]+)\/versions\/0$/.exec(path);
      if (m) return versions[decodeURIComponent(m[1])];
      const all = /^\/records\/([^/]+)\/versions\?/.exec(path);
      if (all) { const one = versions[decodeURIComponent(all[1])] as { version: Record<string, unknown> } | undefined; return { versions: one ? [{ ...one.version, op: "update" }] : [] }; }
      return was(v, method, path, body);
    };
    try {
      for (const id of ["t1a", "t1c", "gone"]) {
        await expect(call("version", { vault: "home", id, ix: 0 }), `version ${id}`).rejects.toMatchObject({ code: "out_of_scope" });
        await expect(call("compare", { vault: "home", id, before: 0, after: null }), `compare ${id}`).rejects.toMatchObject({ code: "out_of_scope" });
      }
      for (const id of ["t1a", "t1c", "gone"]) await expect(call("history", { vault: "home", id }), `history ${id}`).rejects.toMatchObject({ code: "out_of_scope" });
      await expect(call("version", { vault: "home", id: "u1", ix: 0 })).resolves.toMatchObject({ body: "old spice" });
      await expect(call("history", { vault: "home", id: "u1" })).resolves.toHaveLength(1);
      await expect(call("version", { vault: "home", id: "pathless", ix: 0 })).resolves.toMatchObject({ body: "an AI's note" });
      await expect(call("history", { vault: "home", id: "pathless" })).resolves.toHaveLength(1);
    } finally { deps.request = was; }
  });

  it("allows writing a legacy Settings/<Name> and Parachute/Views/<type>/** but refuses Tier 0/1/2 and Parachute/Settings/<Name> (vaults can't tell whose it is)", async () => {
    expect(writablePath("Settings/Capture")).toBe(true);
    expect(writablePath("Settings")).toBe(true);
    expect(writablePath("Settings/Home/Wifi")).toBe(true);
    expect(writablePath("Parachute/Views/book/Read")).toBe(true);
    for (const p of [
      ".parachute/x",
      "Parachute/Approvals/h/v/n1",
      "Parachute/Allowed/h/v/n1",
      "Parachute/Approved/h/v/n1",
      "Parachute/Keys",
      "Parachute/Settings",
      "Parachute/Settings/Capture",
      "Parachute/Theme",
      "Parachute/Looks/",
      "Parachute/Looks/Studio",
      "Parachute/Looks/Previous",
      "Parachute/Bundles/start",
      "Parachute/Apps/start",
      "Parachute/Frame",
      "Parachute/Applets/Vault",
      "Parachute/Components/Events",
      "Parachute/From/h/v/p",
      "Parachute/Receipts/r1",
      "Applets/Vault",
      "Components/Events",
    ]) {
      expect(writablePath(p), p).toBe(false);
    }
    await expect(call("create", { vault: "home", bytes: enc({ path: "Settings/Capture", body: "# Capture" }) })).resolves.toBeTruthy();
    await expect(call("create", { vault: "home", bytes: enc({ path: "Parachute/Settings/Capture", body: "# Capture" }) })).rejects.toMatchObject({ code: "bad_params" });
    await expect(call("create", { vault: "home", bytes: enc({ path: "Parachute/Looks/Studio", body: "" }) })).rejects.toMatchObject({ code: "bad_params" });
  });

  it("classifyPath keeps Parachute/Looks/ and every saved look under it strictly in Tier 2 (T-1256 Slice 3)", () => {
    for (const p of ["Parachute/Looks", "Parachute/Looks/", "Parachute/Looks/Studio", "Parachute/Looks/Previous", "parachute/looks/Midnight.md"]) {
      expect(classifyPath(p), p).toEqual({ tier: 2, kind: "shell" });
    }
  });
});
