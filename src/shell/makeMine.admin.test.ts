// Make it mine (shell/makeMine.ts) on a hub where an applet takes admin (core #317), against a fake hub (only fetch is
// faked): the write key's copy is refused and taken back, and the sheet asks for admin; with the admin it asked for, the
// copy is written with it and the admin ends; Sharing's own admin is never used or ended; a hub that refuses even the
// admin says so rather than asking again. On an older hub, the write key does it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BUNDLED } from "../applet/parachuteSource";
import { copyFilesOf } from "../applet/mine";
import { forgetApplets } from "../applet/useApplets";
import { dropClient } from "../vault/client";
import { endAllManage, holdManage, manageHeld } from "../vault/manage";
import { forgetDoors } from "../vault/records";
import { forgetShapes } from "../vault/shape";
import { saveVault, type VaultRecord } from "../vault/store";
import { setWhose } from "../vault/whose";
import { setHome } from "./frameSource";
import { isAppletNeedsAdmin, MAKE_MINE_MANAGE, makeMine, MakeMineNeedsAdminError } from "./makeMine";

const ORIGIN = "https://hub.example";
const VAULT = "kitchen";
const WRITE_TOK = "write-tok";
const ADMIN_TOK = "admin-tok";
const ADMIN_REF = "admin-ref";

type Stored = {
  id: string;
  path: string;
  extension?: string;
  body: string;
  types: string[];
  tags: string[];
  fields: Record<string, unknown>;
  updatedAt: string;
};

/** Minimal in-memory schema-34 vault server that optionally enforces core #317 (`applet_needs_admin`). */
function fakeHub(opts: { requireAdminForApplet: boolean; adminToken?: string }) {
  const records = new Map<string, Stored>();
  const createdAuth: { path: string; types: string[]; auth: string | null }[] = [];
  const deleted: string[] = [];
  const revoked: string[] = [];
  let seq = 0;

  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    const method = (init?.method ?? "GET").toUpperCase();
    const auth = new Headers(init?.headers).get("authorization");

    if (url.pathname === "/oauth/revoke") {
      revoked.push(new URLSearchParams(String(init?.body ?? "")).get("token") ?? "");
      return Response.json({});
    }
    if (url.pathname === `/vault/${VAULT}/api/vault`) {
      return Response.json({ name: VAULT, schema_version: 34 });
    }
    if (url.pathname === `/vault/${VAULT}/api/types`) {
      return Response.json([
        { name: "parachute/applet" },
        { name: "parachute/setup" },
        { name: "parachute/bundle" },
        { name: "parachute/settings" },
      ]);
    }
    if (url.pathname === `/vault/${VAULT}/api/records` && method === "GET") {
      const prefix = url.searchParams.get("path_prefix");
      const type = url.searchParams.get("type");
      let rows = [...records.values()];
      if (prefix) rows = rows.filter((r) => r.path.startsWith(prefix));
      if (type) rows = rows.filter((r) => r.types.includes(type));
      return Response.json(rows);
    }
    if (url.pathname === `/vault/${VAULT}/api/records` && method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        path: string;
        body?: string;
        extension?: string;
        types?: string[];
        tags?: string[];
        fields?: Record<string, unknown>;
      };
      const types = Array.isArray(body.types) ? body.types : [];
      createdAuth.push({ path: body.path, types, auth });
      if (opts.requireAdminForApplet && types.includes("parachute/applet")) {
        if (opts.adminToken && auth === `Bearer ${opts.adminToken}`) {
          // allowed
        } else if (auth && auth !== `Bearer ${WRITE_TOK}` && !opts.adminToken) {
          return Response.json({ error: "invalid_token" }, { status: 401 });
        } else {
          return Response.json(
            { error: "Forbidden", error_type: "applet_needs_admin", message: "Creating an applet requires vault admin permission." },
            { status: 403 },
          );
        }
      }
      const id = `rec-${++seq}`;
      const row: Stored = {
        id,
        path: body.path,
        extension: body.extension,
        body: body.body ?? "",
        types,
        tags: Array.isArray(body.tags) ? body.tags : [],
        fields: body.fields ?? {},
        updatedAt: new Date().toISOString(),
      };
      records.set(id, row);
      return Response.json(row, { status: 201 });
    }
    const single = new RegExp(`^/vault/${VAULT}/api/records/([^/]+)$`).exec(url.pathname);
    if (single && method === "DELETE") {
      const id = decodeURIComponent(single[1]);
      deleted.push(id);
      records.delete(id);
      return new Response(null, { status: 204 });
    }
    if (single && method === "PATCH") {
      const id = decodeURIComponent(single[1]);
      const cur = records.get(id);
      if (!cur) return Response.json({ error: "not_found" }, { status: 404 });
      const patch = JSON.parse(String(init?.body ?? "{}")) as { body?: string; fields?: Record<string, unknown> };
      const next = { ...cur, ...(patch.body !== undefined ? { body: patch.body } : {}), ...(patch.fields ? { fields: { ...cur.fields, ...patch.fields } } : {}), updatedAt: new Date().toISOString() };
      records.set(id, next);
      return Response.json(next);
    }
    if (single && method === "GET") {
      const cur = records.get(decodeURIComponent(single[1]));
      return cur ? Response.json(cur) : Response.json({ error: "not_found" }, { status: 404 });
    }
    return Response.json({ error: "unhandled", path: url.pathname, method }, { status: 404 });
  }) as unknown as typeof fetch;

  return { fetchImpl, records, createdAuth, deleted, revoked };
}

let home: VaultRecord;
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  forgetDoors();
  forgetShapes();
  home = saveVault({
    issuer: ORIGIN,
    vault: VAULT,
    tokenEndpoint: `${ORIGIN}/oauth/token`,
    revocationEndpoint: `${ORIGIN}/oauth/revoke`,
    clientId: "client-1",
    accessToken: WRITE_TOK,
    scope: `vault:${VAULT}:read vault:${VAULT}:write`,
    addedAt: "2026-12-01T00:00:00Z",
  });
  setWhose(home, "mine");
  setHome(home.key);
});

afterEach(() => {
  endAllManage();
  forgetApplets(home.key);
  dropClient(home.key);
  vi.unstubAllGlobals();
});

describe("makeMine admin step-up (T-685 / core #317)", () => {
  it("succeeds directly on pre-#317 hubs with everyday write token (zero admin prompts)", async () => {
    const hub = fakeHub({ requireAdminForApplet: false });
    vi.stubGlobal("fetch", hub.fetchImpl);

    const out = await makeMine("capture");
    expect(out.vault).toBe(home.key);
    const createdApplet = hub.createdAuth.find((c) => c.types.includes("parachute/applet"));
    expect(createdApplet?.auth).toBe(`Bearer ${WRITE_TOK}`);
    expect(hub.revoked).toEqual([]);
  });

  it("throws MakeMineNeedsAdminError on 403 applet_needs_admin without managing token and cleans up helper files written before failure", async () => {
    // Vault is a folder applet with helper files in copyFilesOf
    const expectedFiles = copyFilesOf(BUNDLED.vault, "Parachute/Applets/Vault");
    expect(expectedFiles.length).toBeGreaterThan(0);

    const hub = fakeHub({ requireAdminForApplet: true, adminToken: ADMIN_TOK });
    vi.stubGlobal("fetch", hub.fetchImpl);

    await expect(makeMine("vault")).rejects.toSatisfy(
      (e: unknown) => e instanceof MakeMineNeedsAdminError && e.vault === VAULT,
    );

    // Every helper file written before the applet 403 was rolled back
    expect(hub.deleted).toHaveLength(expectedFiles.length);
    expect([...hub.records.values()].filter((r) => r.path.startsWith("Parachute/Applets/"))).toEqual([]);
  });

  it("succeeds on applet_needs_admin hubs with active Make it mine managing token and revokes it afterwards", async () => {
    const hub = fakeHub({ requireAdminForApplet: true, adminToken: ADMIN_TOK });
    vi.stubGlobal("fetch", hub.fetchImpl);

    holdManage(
      { issuer: ORIGIN, clientId: "client-1", revocationEndpoint: `${ORIGIN}/oauth/revoke`, applet: MAKE_MINE_MANAGE },
      { access_token: ADMIN_TOK, refresh_token: ADMIN_REF, expires_in: 900, token_type: "bearer", scope: `vault:${VAULT}:admin` as never },
      VAULT,
    );

    const out = await makeMine("vault");
    expect(out.vault).toBe(home.key);
    expect(out.onBar).toBe(true);

    const createdApplet = hub.createdAuth.find((c) => c.types.includes("parachute/applet"));
    expect(createdApplet?.auth).toBe(`Bearer ${ADMIN_TOK}`);
    // Make it mine's own temporary admin session is revoked once the copy lands
    expect(manageHeld(home, MAKE_MINE_MANAGE)).toBeNull();
    expect(hub.revoked.sort()).toEqual([ADMIN_REF, ADMIN_TOK]);
    expect(hub.deleted).toEqual([]);
  });

  it("never writes with Sharing's admin, nor ends it: the sheet asks for its own", async () => {
    const hub = fakeHub({ requireAdminForApplet: true, adminToken: ADMIN_TOK });
    vi.stubGlobal("fetch", hub.fetchImpl);

    holdManage(
      { issuer: ORIGIN, clientId: "client-1", revocationEndpoint: `${ORIGIN}/oauth/revoke`, applet: "home:vault" },
      { access_token: ADMIN_TOK, refresh_token: ADMIN_REF, expires_in: 900, token_type: "bearer", scope: `vault:${VAULT}:admin` as never },
      VAULT,
    );

    await expect(makeMine("capture")).rejects.toBeInstanceOf(MakeMineNeedsAdminError);
    expect(hub.createdAuth.find((c) => c.types.includes("parachute/applet"))?.auth).toBe(`Bearer ${WRITE_TOK}`);
    expect(manageHeld(home, "home:vault")?.access).toBe(ADMIN_TOK);
    expect(hub.revoked).toEqual([]);
  });

  it("drops a held admin the hub no longer takes (401), takes back the files, and asks again", async () => {
    const expectedFiles = copyFilesOf(BUNDLED.vault, "Parachute/Applets/Vault");
    const hub = fakeHub({ requireAdminForApplet: true }); // answers an unknown token with 401
    vi.stubGlobal("fetch", hub.fetchImpl);

    holdManage(
      { issuer: ORIGIN, clientId: "client-1", revocationEndpoint: `${ORIGIN}/oauth/revoke`, applet: MAKE_MINE_MANAGE },
      { access_token: "expired-admin", refresh_token: "expired-ref", expires_in: 900, token_type: "bearer", scope: `vault:${VAULT}:admin` as never },
      VAULT,
    );

    await expect(makeMine("vault")).rejects.toBeInstanceOf(MakeMineNeedsAdminError);
    expect(manageHeld(home, MAKE_MINE_MANAGE)).toBeNull();
    expect(hub.deleted).toHaveLength(expectedFiles.length);
  });

  it("a refusal of the admin held other than for the applet is said plainly, and the admin ends", async () => {
    const hub = fakeHub({ requireAdminForApplet: true, adminToken: ADMIN_TOK });
    const plain = hub.fetchImpl;
    // the hub refuses this admin for another reason (a token for another vault)
    vi.stubGlobal("fetch", (async (input: RequestInfo | URL, init?: RequestInit) => {
      const auth = new Headers(init?.headers).get("authorization");
      if ((init?.method ?? "GET").toUpperCase() === "POST" && auth === `Bearer ${ADMIN_TOK}` && String(input).includes("/api/records"))
        return Response.json({ error: "Forbidden", error_type: "vault_scope_mismatch", message: "not this vault" }, { status: 403 });
      return plain(input, init);
    }) as typeof fetch);

    holdManage(
      { issuer: ORIGIN, clientId: "client-1", revocationEndpoint: `${ORIGIN}/oauth/revoke`, applet: MAKE_MINE_MANAGE },
      { access_token: ADMIN_TOK, refresh_token: ADMIN_REF, expires_in: 900, token_type: "bearer", scope: `vault:${VAULT}:admin` as never },
      VAULT,
    );

    const err = await makeMine("capture").catch((e: unknown) => e) as Error;
    expect(err).not.toBeInstanceOf(MakeMineNeedsAdminError);
    expect(err.message).toBe(`Your Parachute didn't take the copy in ${VAULT}. Nothing was copied.`);
    expect(manageHeld(home, MAKE_MINE_MANAGE)).toBeNull();
  });

  it("isAppletNeedsAdmin reads the hub's error_type, as the client carries it or names it, and nothing else", () => {
    expect(isAppletNeedsAdmin({ status: 403, errorType: "applet_needs_admin" })).toBe(true);
    expect(isAppletNeedsAdmin(new Error("Vault rejected the token (403: applet_needs_admin)"))).toBe(true);
    expect(isAppletNeedsAdmin({ status: 403, errorType: "insufficient_scope" })).toBe(false);
    expect(isAppletNeedsAdmin(new Error("Network failure"))).toBe(false);
    expect(isAppletNeedsAdmin(null)).toBe(false);
  });
});
