// The bench's vault (fakeV34.testlib.ts, bench/inMemoryVault.ts) answers as core does where an applet meets it (T-1256):
// through the app's own chain (client → vault deps → the applet's vault module), as the bench runs an applet. Before,
// it sent no `createdAt`/`updatedAt` (no save could pass `if_updated_at`, lists fell back to path order), ignored
// `order_by`, `sort` and `search`, found nothing for `queryRecords({ type })`, and counted no type.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveVault, type VaultRecord } from "./store";
import { clientFor, dropClient } from "./client";
import { dropAllKept } from "./readCache";
import { forgetDoors } from "./records";
import { forgetShapes } from "./shape";
import { fakeV34 } from "./fakeV34.testlib";
import { createRouter } from "../applet/router";
import { createVaultModule } from "../applet/modules/vault";
import { vaultDeps } from "../applet/vaultDeps";

const ORIGIN = "https://hub.example";
let rec: VaultRecord | null = null;
beforeEach(() => { localStorage.clear(); forgetDoors(); forgetShapes(); dropAllKept(); });
afterEach(() => { vi.unstubAllGlobals(); if (rec) dropClient(rec.key); rec = null; forgetDoors(); forgetShapes(); localStorage.clear(); });

type Row = { id: string; path: string; createdAt?: string | null; updatedAt?: string | null; metadata?: Record<string, unknown> };
/** A vault of three books, and an applet that may read and change Books/, called as the frame calls it. */
function shelf() {
  const v = fakeV34(ORIGIN, "home");
  v.plant({ path: "Books/Dune", types: ["book"], fields: { title: "Dune", year: 1965 }, body: "Spice and sand." });
  v.plant({ path: "Books/Emma", types: ["book"], tags: ["fav"], fields: { title: "Emma", year: 1815 }, body: "A matchmaker in Highbury." });
  v.plant({ path: "Books/Notes on reading", tags: ["fav"], fields: { title: "Notes on reading" }, body: "Read slowly." });
  v.plant({ path: "Films/Dune", types: ["film"], fields: { title: "Dune" } });
  vi.stubGlobal("fetch", v.fetch);
  rec = saveVault({ issuer: ORIGIN, vault: "home", tokenEndpoint: `${ORIGIN}/oauth/token`, clientId: "c", accessToken: "t", refreshToken: "r", scope: "vault:home:write", addedAt: "" });
  const router = createRouter([createVaultModule(vaultDeps(clientFor(rec)), {})]);
  const call = async (method: string, path: string, body: unknown = null) => {
    const r = await router.call("vault", "fetch", { method, path, headers: {}, body: body === null ? null : JSON.stringify(body) },
      { "vault.read": ["Books/"], "vault.update": ["Books/"] }, { charge() {}, closed: () => false }) as { status: number; body: string };
    return { status: r.status, rows: JSON.parse(r.body) as Row[] & Row };
  };
  return { v, call };
}

describe("the bench's vault answers as core does (T-1256)", () => {
  it("each record comes with createdAt and updatedAt, so a save with if_updated_at lands, and a stale one is refused", async () => {
    const { v, call } = shelf();
    const { rows } = await call("GET", "/api/notes?path_prefix=Books/&include_metadata=true");
    const dune = rows.find((r) => r.path === "Books/Dune")!;
    expect(dune.createdAt).toMatch(/^2026-/);
    expect(dune.updatedAt).toMatch(/^2026-/);
    const saved = await call("PATCH", `/api/notes/${dune.id}`, { metadata: { title: "Dune (1965)" }, if_updated_at: dune.updatedAt });
    expect(saved.status).toBe(200);
    expect(v.records.get(dune.id)!.fields.title).toBe("Dune (1965)");
    expect(saved.rows.updatedAt).not.toBe(dune.updatedAt);
    expect(saved.rows.createdAt).toBe(dune.createdAt);
    // the same stamp again is stale now
    const stale = await call("PATCH", `/api/notes/${dune.id}`, { metadata: { title: "Lost" }, if_updated_at: dune.updatedAt });
    expect(stale.status).toBe(409);
    expect(v.records.get(dune.id)!.fields.title).toBe("Dune (1965)");
  });

  it("a list comes newest changed first, and order_by with sort orders it", async () => {
    const { call } = shelf();
    const paths = async (q: string) => (await call("GET", `/api/notes?path_prefix=Books/&include_metadata=true${q}`)).rows.map((r) => r.path);
    expect(await paths("")).toEqual(["Books/Notes on reading", "Books/Emma", "Books/Dune"]);
    expect(await paths("&order_by=created_at&sort=asc")).toEqual(["Books/Dune", "Books/Emma", "Books/Notes on reading"]);
    // by a field: a record without it goes last
    expect(await paths("&order_by=year&sort=asc")).toEqual(["Books/Emma", "Books/Dune", "Books/Notes on reading"]);
    expect(await paths("&order_by=year&sort=desc")).toEqual(["Books/Dune", "Books/Emma", "Books/Notes on reading"]);
  });

  it("a search finds the words in a record's path, body or text fields, and nothing else", async () => {
    const { call } = shelf();
    expect((await call("GET", "/api/notes?path_prefix=Books/&search=highbury")).rows.map((r) => r.path)).toEqual(["Books/Emma"]);
    expect((await call("GET", "/api/notes?path_prefix=Books/&search=read%20slowly")).rows.map((r) => r.path)).toEqual(["Books/Notes on reading"]);
    expect((await call("GET", "/api/notes?path_prefix=Books/&search=nowhere")).rows).toEqual([]);
  });

  it("queryRecords({ type }) finds the records of that type, in the applet's folders only", async () => {
    const { call } = shelf();
    const { status, rows } = await call("GET", "/api/notes?path_prefix=Books/&type=book&include_metadata=true");
    expect(status).toBe(200);
    expect(rows.map((r) => r.path).sort()).toEqual(["Books/Dune", "Books/Emma"]);
  });

  it("GET /types counts each type's records; offset and limit page a list", async () => {
    const { v } = shelf();
    const types = await (await v.fetch(`${v.api}/types`)).json();
    expect(types).toEqual(expect.arrayContaining([{ name: "book", count: 2 }, { name: "film", count: 1 }]));
    const page = await (await v.fetch(`${v.api}/records?path_prefix=Books/&order_by=path&sort=asc&offset=1&limit=1`)).json();
    expect(page.map((r: Row) => r.path)).toEqual(["Books/Emma"]);
  });

  it("stamps every write a second apart on a real clock: the 61st and later are real times, each newer than the last", async () => {
    const v = fakeV34(ORIGIN, "home");
    const made = Array.from({ length: 70 }, (_, i) => v.plant({ path: `Log/${i}` }));
    const stamps = made.map((r) => r.updated_at);
    for (const s of stamps) expect(Number.isNaN(Date.parse(s)), s).toBe(false);
    expect(stamps[60]).toBe("2026-12-08T10:01:00.000Z");
    expect(stamps[69]).toBe("2026-12-08T10:01:09.000Z");
    for (let k = 1; k < stamps.length; k++) expect(Date.parse(stamps[k])).toBeGreaterThan(Date.parse(stamps[k - 1]));
    // and a save past the 60th still lands on the version it read
    const last = made[69];
    const saved = await v.fetch(`${v.api}/records/${last.id}`, { method: "PATCH", body: JSON.stringify({ fields: { n: 1 }, if_updated_at: last.updated_at }) });
    expect(saved.status).toBe(200);
    expect((await saved.json()).updatedAt).toBe("2026-12-08T10:01:10.000Z");
  });

  it("a field filter (eq, exists, gte, lte, a list) narrows a list as core's does, through the applet's queryRecords words", async () => {
    const { v, call } = shelf();
    v.plant({ path: "Books/Middlemarch", types: ["book"], fields: { title: "Middlemarch", year: 1871, read: "2026-12-01" } });
    v.plant({ path: "Books/Piranesi", types: ["book"], fields: { title: "Piranesi", year: 2020, read: "2026-12-15" } });
    const paths = async (q: string) => {
      const { status, rows } = await call("GET", `/api/notes?path_prefix=Books/&include_metadata=true&${q}`);
      expect(status, q).toBe(200);
      return rows.map((r) => r.path).sort();
    };
    expect(await paths("meta[year][gte]=1866")).toEqual(["Books/Dune", "Books/Middlemarch", "Books/Piranesi"]);
    expect(await paths("meta[year][lte]=1871")).toEqual(["Books/Emma", "Books/Middlemarch"]);
    expect(await paths("meta[year][gte]=1866&meta[year][lte]=2000")).toEqual(["Books/Dune", "Books/Middlemarch"]);
    expect(await paths("meta[read][gte]=2026-12-10")).toEqual(["Books/Piranesi"]);
    expect(await paths("meta[read][exists]=true")).toEqual(["Books/Middlemarch", "Books/Piranesi"]);
    expect(await paths("meta[read][exists]=false")).toEqual(["Books/Dune", "Books/Emma", "Books/Notes on reading"]);
    expect(await paths("meta[title]=Emma")).toEqual(["Books/Emma"]);
    expect(await paths("meta[year][eq]=1965")).toEqual(["Books/Dune"]);
    expect(await paths("meta[year][ne]=1965&meta[year][exists]=true")).toEqual(["Books/Emma", "Books/Middlemarch", "Books/Piranesi"]);
    expect(await paths("meta[year][in][]=1815&meta[year][in][]=2020")).toEqual(["Books/Emma", "Books/Piranesi"]);
    // the hub's JSON form (the vaults door sends it so a value keeps its type)
    const json = encodeURIComponent(JSON.stringify({ year: { gt: 1900, lt: 2021 } }));
    expect((await (await v.fetch(`${v.api}/records?path_prefix=Books/&metadata=${json}`)).json()).map((r: Row) => r.path).sort()).toEqual(["Books/Dune", "Books/Piranesi"]);
  });
});
