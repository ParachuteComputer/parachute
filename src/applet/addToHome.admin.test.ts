// Add to home (applet/addToHome.ts) on a hub where updating an applet record takes admin (core #317), against a fake
// hub (only fetch is faked): everyday write token gets 403 applet_needs_admin -> throws AddToHomeNeedsAdminError (and
// rolls back any newly created pointer); with a held ADD_TO_HOME_MANAGE token -> updates with admin token, returns
// "added", and revokes the token; stale 401 managing token -> drops it and throws AddToHomeNeedsAdminError; other 403
// or network errors are never misclassified; Sharing's admin is never used or ended; pre-#317 happy path and "already"
// work identically.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetApplets, refreshApplets } from "./useApplets";
import { dropClient } from "../vault/client";
import { endAllManage, holdManage, manageHeld } from "../vault/manage";
import { forgetDoors } from "../vault/records";
import { forgetShapes } from "../vault/shape";
import { saveVault, type VaultRecord } from "../vault/store";
import { setWhose } from "../vault/whose";
import { setHome } from "../shell/frameSource";
import { readSettings } from "../shell/homeSettings";
import {
  ADD_TO_HOME_MANAGE,
  addToHome,
  AddToHomeNeedsAdminError,
  endAddToHomeManage,
  hasAddToHomeManage,
  startAddToHomeManage,
} from "./addToHome";
import { peekPending } from "../vault/oauth";

const ORIGIN = "https://hub.example";
const ORG_ORIGIN = "https://techne.example";
const VAULT = "kitchen";
const ORG_VAULT = "techne";
const WRITE_TOK = "write-tok";
const ORG_TOK = "org-tok";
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

const HOME_APPLET_RECORD = (embeds: { name: string; record: string }[] = []): Stored => ({
  id: "home-applet-1",
  path: "Applets/Home",
  extension: "tsx",
  body: "export default function Home() { return <main>Home</main>; }",
  types: ["parachute/applet"],
  tags: [],
  fields: {
    contract: 2,
    slug: "home",
    name: "Home",
    glyph: "⌂",
    access: [{ vault: "here", allow: [{ path: "Recipes/", verbs: ["read"] }] }],
    ...(embeds.length ? { embeds } : {}),
  },
  updatedAt: "2026-12-01T00:00:00Z",
});

const COMPONENT_RECORD = (id = "comp-1", path = "Components/Events", compId = "events", name = "Events"): Stored => ({
  id,
  path,
  extension: "tsx",
  body: `export default function ${name}() { return <div>${name}</div>; }`,
  types: ["parachute/component"],
  tags: [],
  fields: {
    contract: 1,
    slug: compId,
    name,
    glyph: "◷",
    access: [{ vault: "here", allow: [{ path: "Events/", verbs: ["read"] }] }],
  },
  updatedAt: "2026-12-01T00:00:00Z",
});

const SETUP_RECORD = (): Stored => ({
  id: "setup-1",
  path: "Parachute/Setups/main",
  extension: "md",
  body: "setup",
  types: ["parachute/setup"],
  tags: [],
  fields: {
    contract: 1,
    slug: "main",
    name: "Main",
    start: { vault: VAULT, applet: "Applets/Home" },
    bar: [],
  },
  updatedAt: "2026-12-01T00:00:00Z",
});

const SETTINGS_RECORD = (): Stored => ({
  id: "settings-1",
  path: "Parachute/Settings",
  extension: "md",
  body: "settings",
  types: ["parachute/settings"],
  tags: [],
  fields: {
    setup: "main",
    bar: [],
  },
  updatedAt: "2026-12-01T00:00:00Z",
});

/** Minimal in-memory schema-34 vault server that optionally enforces core #317 (`applet_needs_admin`) on PATCH. */
function fakeHubs(opts: {
  requireAdminForApplet: boolean;
  adminToken?: string;
  initialEmbeds?: { name: string; record: string }[];
  extraHomeRecords?: Stored[];
  orgRecords?: Stored[];
  patchOverride?: (auth: string | null, id: string, cur: Stored) => Response | null;
}) {
  const homeRecords = new Map<string, Stored>();
  const orgRecords = new Map<string, Stored>();
  for (const r of [HOME_APPLET_RECORD(opts.initialEmbeds), SETUP_RECORD(), SETTINGS_RECORD(), COMPONENT_RECORD(), ...(opts.extraHomeRecords ?? [])]) {
    homeRecords.set(r.id, r);
  }
  for (const r of opts.orgRecords ?? [COMPONENT_RECORD("org-comp-1", "Components/OrgEvents", "org-events", "OrgEvents")]) {
    orgRecords.set(r.id, r);
  }

  const patchedAuth: { id: string; auth: string | null }[] = [];
  const createdPaths: string[] = [];
  const deletedIds: string[] = [];
  const revoked: string[] = [];
  let seq = 0;

  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    const method = (init?.method ?? "GET").toUpperCase();
    const auth = new Headers(init?.headers).get("authorization");

    if (url.origin === ORIGIN && url.pathname === "/oauth/revoke") {
      revoked.push(new URLSearchParams(String(init?.body ?? "")).get("token") ?? "");
      return Response.json({});
    }

    const isOrg = url.origin === ORG_ORIGIN;
    const vaultName = isOrg ? ORG_VAULT : VAULT;
    const store = isOrg ? orgRecords : homeRecords;

    if (url.pathname === `/vault/${vaultName}/api/vault`) {
      return Response.json({ name: vaultName, schema_version: 34 });
    }
    if (url.pathname === `/vault/${vaultName}/api/types`) {
      return Response.json([
        { name: "parachute/applet" },
        { name: "parachute/component" },
        { name: "parachute/pointer" },
        { name: "parachute/setup" },
        { name: "parachute/bundle" },
        { name: "parachute/settings" },
      ]);
    }
    if (url.pathname === `/vault/${vaultName}/api/records` && method === "GET") {
      const id = url.searchParams.get("id");
      const prefix = url.searchParams.get("path_prefix");
      const type = url.searchParams.get("type");
      const tag = url.searchParams.get("tag");
      let rows = [...store.values()];
      if (id) rows = rows.filter((r) => r.id === id);
      if (prefix) rows = rows.filter((r) => r.path.startsWith(prefix));
      if (type) rows = rows.filter((r) => r.types.includes(type) || r.tags.includes(type));
      if (tag) rows = rows.filter((r) => r.tags.includes(tag) || r.types.includes(tag));
      return Response.json(rows);
    }
    if (url.pathname === `/vault/${vaultName}/api/records` && method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        path: string;
        body?: string;
        extension?: string;
        types?: string[];
        tags?: string[];
        fields?: Record<string, unknown>;
      };
      const id = `rec-${++seq}`;
      const row: Stored = {
        id,
        path: body.path,
        extension: body.extension,
        body: body.body ?? "",
        types: Array.isArray(body.types) ? body.types : [],
        tags: Array.isArray(body.tags) ? body.tags : [],
        fields: body.fields ?? {},
        updatedAt: new Date().toISOString(),
      };
      store.set(id, row);
      if (!isOrg) createdPaths.push(row.path);
      return Response.json(row, { status: 201 });
    }
    const single = new RegExp(`^/vault/${vaultName}/api/records/([^/]+)$`).exec(url.pathname);
    if (single && method === "GET") {
      const cur = store.get(decodeURIComponent(single[1]));
      return cur ? Response.json(cur) : Response.json({ error: "not_found" }, { status: 404 });
    }
    if (single && method === "DELETE") {
      const id = decodeURIComponent(single[1]);
      if (!isOrg) deletedIds.push(id);
      store.delete(id);
      return new Response(null, { status: 204 });
    }
    if (single && method === "PATCH") {
      const id = decodeURIComponent(single[1]);
      const cur = store.get(id);
      if (!cur) return Response.json({ error: "not_found" }, { status: 404 });
      if (!isOrg) patchedAuth.push({ id, auth });
      if (!isOrg && opts.patchOverride) {
        const overridden = opts.patchOverride(auth, id, cur);
        if (overridden) return overridden;
      }
      if (!isOrg && opts.requireAdminForApplet && cur.types.includes("parachute/applet")) {
        if (opts.adminToken && auth === `Bearer ${opts.adminToken}`) {
          // allowed
        } else if (auth && auth !== `Bearer ${WRITE_TOK}` && !opts.adminToken) {
          return Response.json({ error: "invalid_token" }, { status: 401 });
        } else {
          return Response.json(
            { error: "Forbidden", error_type: "applet_needs_admin", message: "Updating an applet requires vault admin permission." },
            { status: 403 },
          );
        }
      }
      const patch = JSON.parse(String(init?.body ?? "{}")) as { body?: string; fields?: Record<string, unknown> };
      const next: Stored = {
        ...cur,
        ...(patch.body !== undefined ? { body: patch.body } : {}),
        ...(patch.fields ? { fields: { ...cur.fields, ...patch.fields } } : {}),
        updatedAt: new Date(Date.now() + 1000).toISOString(),
      };
      store.set(id, next);
      return Response.json(next);
    }
    return Response.json({ error: "unhandled", path: url.pathname, method }, { status: 404 });
  }) as unknown as typeof fetch;

  return { fetchImpl, homeRecords, orgRecords, patchedAuth, createdPaths, deletedIds, revoked };
}

let home: VaultRecord;
let org: VaultRecord;

async function bootHome(hub: ReturnType<typeof fakeHubs>) {
  vi.stubGlobal("fetch", hub.fetchImpl);
  await refreshApplets(home, true);
  await readSettings();
}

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
  org = saveVault({
    issuer: ORG_ORIGIN,
    vault: ORG_VAULT,
    tokenEndpoint: `${ORG_ORIGIN}/oauth/token`,
    clientId: "client-2",
    accessToken: ORG_TOK,
    scope: `vault:${ORG_VAULT}:read`,
    addedAt: "2026-12-01T00:00:00Z",
  });
  setWhose(org, "theirs");
});

afterEach(() => {
  endAllManage();
  forgetApplets(home.key);
  dropClient(home.key);
  dropClient(org.key);
  vi.unstubAllGlobals();
});

describe("addToHome admin step-up (T-685 / core #317)", () => {
  it("succeeds directly on pre-#317 hubs with everyday write token (zero admin prompts)", async () => {
    const hub = fakeHubs({ requireAdminForApplet: false });
    await bootHome(hub);

    const res = await addToHome(home.key, "comp-1");
    expect(res).toBe("added");
    expect(hub.patchedAuth).toEqual([{ id: "home-applet-1", auth: `Bearer ${WRITE_TOK}` }]);
    expect(hub.homeRecords.get("home-applet-1")?.fields.embeds).toEqual([{ name: "events", record: "Components/Events" }]);
    expect(hub.revoked).toEqual([]);
  });

  it("returns 'already' when the component is already embedded on the home applet", async () => {
    const hub = fakeHubs({
      requireAdminForApplet: true,
      initialEmbeds: [{ name: "events", record: "Components/Events" }],
    });
    await bootHome(hub);

    const res = await addToHome(home.key, "comp-1");
    expect(res).toBe("already");
    expect(hub.patchedAuth).toEqual([]);
  });

  it("throws AddToHomeNeedsAdminError on 403 applet_needs_admin and rolls back any newly created cross-vault pointer", async () => {
    const hub = fakeHubs({ requireAdminForApplet: true, adminToken: ADMIN_TOK });
    await bootHome(hub);

    await expect(addToHome(org.key, "org-comp-1")).rejects.toSatisfy(
      (e: unknown) => e instanceof AddToHomeNeedsAdminError && e.vault === VAULT,
    );

    // Cross-vault pointer created before the applet PATCH 403 was rolled back
    expect(hub.createdPaths).toHaveLength(1);
    expect(hub.deletedIds).toHaveLength(1);
    expect([...hub.homeRecords.values()].filter((r) => r.types.includes("parachute/pointer"))).toEqual([]);
  });

  it("preserves a pre-existing cross-vault pointer on 403 applet_needs_admin", async () => {
    const existingPointer: Stored = {
      id: "ptr-existing",
      path: "Parachute/From/techne.example/techne/component-org-events",
      body: "OrgEvents",
      types: ["parachute/pointer"],
      tags: [],
      fields: {
        hub: ORG_ORIGIN,
        vault: ORG_VAULT,
        record: "org-comp-1",
        kind: "component",
        slug: "org-events",
        name: "OrgEvents",
        code: `tsx:${"a".repeat(64)}`,
      },
      updatedAt: "2026-12-01T00:00:00Z",
    };
    const hub = fakeHubs({ requireAdminForApplet: true, adminToken: ADMIN_TOK, extraHomeRecords: [existingPointer] });
    await bootHome(hub);

    await expect(addToHome(org.key, "org-comp-1")).rejects.toBeInstanceOf(AddToHomeNeedsAdminError);
    expect(hub.createdPaths).toEqual([]);
    expect(hub.deletedIds).toEqual([]);
    expect(hub.homeRecords.has("ptr-existing")).toBe(true);
  });

  it("does NOT misclassify other 403 or network errors as AddToHomeNeedsAdminError", async () => {
    const hub = fakeHubs({
      requireAdminForApplet: false,
      patchOverride: () => Response.json({ error: "Forbidden", error_type: "insufficient_scope", message: "no write" }, { status: 403 }),
    });
    await bootHome(hub);

    const err = await addToHome(home.key, "comp-1").catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(AddToHomeNeedsAdminError);

    const netHub = fakeHubs({
      requireAdminForApplet: false,
      patchOverride: () => { throw new TypeError("Failed to fetch"); },
    });
    await bootHome(netHub);
    const netErr = await addToHome(home.key, "comp-1").catch((e: unknown) => e);
    expect(netErr).not.toBeInstanceOf(AddToHomeNeedsAdminError);
  });

  it("takes a newly written pointer back when a held admin's write is refused with another 403", async () => {
    const hub = fakeHubs({ requireAdminForApplet: true, adminToken: ADMIN_TOK,
      patchOverride: () => Response.json({ error: "Forbidden", error_type: "insufficient_scope", message: "no" }, { status: 403 }) });
    await bootHome(hub);
    holdManage(
      { issuer: ORIGIN, clientId: "client-1", revocationEndpoint: `${ORIGIN}/oauth/revoke`, applet: ADD_TO_HOME_MANAGE },
      { access_token: ADMIN_TOK, refresh_token: ADMIN_REF, expires_in: 900, token_type: "bearer", scope: `vault:${VAULT}:admin` as never },
      VAULT,
    );
    const err = await addToHome(org.key, "org-comp-1").catch((e: unknown) => e);
    expect(String(err)).toMatch(/Nothing was added/);
    expect(hub.deletedIds.length).toBe(1);
  });

  it("takes a newly written pointer back when the hub refuses the write with a 4xx the client gives no status (422)", async () => {
    const hub = fakeHubs({ requireAdminForApplet: false, patchOverride: () => Response.json({ error: "Unprocessable" }, { status: 422 }) });
    await bootHome(hub);
    await expect(addToHome(org.key, "org-comp-1")).rejects.toThrow();
    expect(hub.deletedIds.length).toBe(1);
  });

  it("keeps a newly written pointer when the write's answer is lost (the embed may be in)", async () => {
    const hub = fakeHubs({ requireAdminForApplet: false, patchOverride: () => { throw new TypeError("Failed to fetch"); } });
    await bootHome(hub);
    const err = await addToHome(org.key, "org-comp-1").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(AddToHomeNeedsAdminError);
    expect(hub.deletedIds).toEqual([]);
  });

  it("uses held ADD_TO_HOME_MANAGE token for updateNote, returns 'added', and revokes the managing token afterwards", async () => {
    const hub = fakeHubs({ requireAdminForApplet: true, adminToken: ADMIN_TOK });
    await bootHome(hub);

    holdManage(
      { issuer: ORIGIN, clientId: "client-1", revocationEndpoint: `${ORIGIN}/oauth/revoke`, applet: ADD_TO_HOME_MANAGE },
      { access_token: ADMIN_TOK, refresh_token: ADMIN_REF, expires_in: 900, token_type: "bearer", scope: `vault:${VAULT}:admin` as never },
      VAULT,
    );
    expect(hasAddToHomeManage()).toBe(true);

    const res = await addToHome(org.key, "org-comp-1");
    expect(res).toBe("added");
    expect(hub.patchedAuth).toEqual([{ id: "home-applet-1", auth: `Bearer ${ADMIN_TOK}` }]);
    expect(hub.homeRecords.get("home-applet-1")?.fields.embeds).toEqual([
      { name: "org-events", record: "Parachute/From/techne.example/techne/component-org-events" },
    ]);
    expect(manageHeld(home, ADD_TO_HOME_MANAGE)).toBeNull();
    expect(hasAddToHomeManage()).toBe(false);
    expect(hub.revoked.sort()).toEqual([ADMIN_REF, ADMIN_TOK]);
    expect(hub.deletedIds).toEqual([]);
  });

  it("never uses or ends Sharing's admin token: asks for its own ADD_TO_HOME_MANAGE token", async () => {
    const hub = fakeHubs({ requireAdminForApplet: true, adminToken: ADMIN_TOK });
    await bootHome(hub);

    holdManage(
      { issuer: ORIGIN, clientId: "client-1", revocationEndpoint: `${ORIGIN}/oauth/revoke`, applet: "home:vault" },
      { access_token: ADMIN_TOK, refresh_token: ADMIN_REF, expires_in: 900, token_type: "bearer", scope: `vault:${VAULT}:admin` as never },
      VAULT,
    );

    await expect(addToHome(home.key, "comp-1")).rejects.toBeInstanceOf(AddToHomeNeedsAdminError);
    expect(hub.patchedAuth).toEqual([{ id: "home-applet-1", auth: `Bearer ${WRITE_TOK}` }]);
    expect(manageHeld(home, "home:vault")?.access).toBe(ADMIN_TOK);
    expect(hub.revoked).toEqual([]);
  });

  it("drops a stale held managing token (401), rolls back any new pointer, and throws AddToHomeNeedsAdminError", async () => {
    const hub = fakeHubs({ requireAdminForApplet: true }); // unknown token -> 401
    await bootHome(hub);

    holdManage(
      { issuer: ORIGIN, clientId: "client-1", revocationEndpoint: `${ORIGIN}/oauth/revoke`, applet: ADD_TO_HOME_MANAGE },
      { access_token: "expired-admin", refresh_token: "expired-ref", expires_in: 900, token_type: "bearer", scope: `vault:${VAULT}:admin` as never },
      VAULT,
    );

    await expect(addToHome(org.key, "org-comp-1")).rejects.toBeInstanceOf(AddToHomeNeedsAdminError);
    expect(manageHeld(home, ADD_TO_HOME_MANAGE)).toBeNull();
    expect(hub.revoked.sort()).toEqual(["expired-admin", "expired-ref"]);
    expect(hub.deletedIds).toHaveLength(1);
  });

  it("reports a non-applet_needs_admin 403 refusal of a held managing token plainly and revokes it", async () => {
    const hub = fakeHubs({
      requireAdminForApplet: true,
      adminToken: ADMIN_TOK,
      patchOverride: (auth) => auth === `Bearer ${ADMIN_TOK}`
        ? Response.json({ error: "Forbidden", error_type: "vault_scope_mismatch", message: "wrong vault" }, { status: 403 })
        : null,
    });
    await bootHome(hub);

    holdManage(
      { issuer: ORIGIN, clientId: "client-1", revocationEndpoint: `${ORIGIN}/oauth/revoke`, applet: ADD_TO_HOME_MANAGE },
      { access_token: ADMIN_TOK, refresh_token: ADMIN_REF, expires_in: 900, token_type: "bearer", scope: `vault:${VAULT}:admin` as never },
      VAULT,
    );

    const err = await addToHome(home.key, "comp-1").catch((e: unknown) => e) as Error;
    expect(err).not.toBeInstanceOf(AddToHomeNeedsAdminError);
    expect(err.message).toBe(`Your Parachute didn't update your home applet in ${VAULT}. Nothing was added.`);
    expect(manageHeld(home, ADD_TO_HOME_MANAGE)).toBeNull();
    expect(hub.revoked.sort()).toEqual([ADMIN_REF, ADMIN_TOK]);
  });

  it("endAddToHomeManage revokes an unused held managing token on cancel", async () => {
    const hub = fakeHubs({ requireAdminForApplet: true, adminToken: ADMIN_TOK });
    await bootHome(hub);

    holdManage(
      { issuer: ORIGIN, clientId: "client-1", revocationEndpoint: `${ORIGIN}/oauth/revoke`, applet: ADD_TO_HOME_MANAGE },
      { access_token: ADMIN_TOK, refresh_token: ADMIN_REF, expires_in: 900, token_type: "bearer", scope: `vault:${VAULT}:admin` as never },
      VAULT,
    );
    expect(hasAddToHomeManage()).toBe(true);
    endAddToHomeManage();
    expect(hasAddToHomeManage()).toBe(false);
    expect(hub.revoked.sort()).toEqual([ADMIN_REF, ADMIN_TOK]);
  });

  it("startAddToHomeManage requests vault:<host>:admin with ADD_TO_HOME_MANAGE and a clean Launcher return URL", async () => {
    const hub = fakeHubs({ requireAdminForApplet: true, adminToken: ADMIN_TOK });
    const baseFetch = hub.fetchImpl;
    const oauthFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
      if (url.origin === ORIGIN && url.pathname === "/.well-known/parachute") {
        return Response.json({
          issuer: ORIGIN,
          account_mcp: `${ORIGIN}/account/mcp`,
          vault_url_template: `${ORIGIN}/vault/{name}`,
        });
      }
      if (url.origin === ORIGIN && url.pathname === "/.well-known/oauth-authorization-server") {
        return Response.json({
          issuer: ORIGIN,
          authorization_endpoint: `${ORIGIN}/oauth/authorize`,
          token_endpoint: `${ORIGIN}/oauth/token`,
          registration_endpoint: `${ORIGIN}/oauth/register`,
          revocation_endpoint: `${ORIGIN}/oauth/revoke`,
          code_challenge_methods_supported: ["S256"],
        });
      }
      if (url.origin === ORIGIN && url.pathname === "/oauth/register") {
        return Response.json({ client_id: "client-1" }, { status: 201 });
      }
      return baseFetch(input, init);
    }) as unknown as typeof fetch;

    vi.stubGlobal("fetch", oauthFetch);
    await refreshApplets(home, true);
    await readSettings();

    const authorizeUrl = await startAddToHomeManage(org.key, "org-comp-1", "http://localhost:5173/applets");
    const parsed = new URL(authorizeUrl);
    expect(parsed.origin).toBe(ORIGIN);
    expect(parsed.pathname).toBe("/oauth/authorize");
    expect(parsed.searchParams.get("scope")).toBe(`vault:${VAULT}:admin`);
    expect(parsed.searchParams.get("vault")).toBe(VAULT);

    const pending = peekPending(parsed.searchParams.get("state"));
    expect(pending?.step).toBe("manage");
    expect(pending?.applet).toBe(ADD_TO_HOME_MANAGE);
    expect(pending?.back).toBe(`/applets?addEmbed=${encodeURIComponent(org.key)}&addEmbedNote=org-comp-1`);
    // from the home screen too: back to the list, which the start never moves on from
    const fromHome = peekPending(new URL(await startAddToHomeManage(org.key, "org-comp-1", "http://localhost:5173/")).searchParams.get("state"));
    expect(fromHome?.back).toBe(`/applets?addEmbed=${encodeURIComponent(org.key)}&addEmbedNote=org-comp-1`);
  });
});
