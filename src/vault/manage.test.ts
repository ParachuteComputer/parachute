// The admin held for managing who reaches a vault (vault/manage.ts): for the applet that asked and no other, for this
// visit, never past its time, and ended at the hub (its access and refresh tokens) every way it is let go.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { endAllManage, endManageFor, holdManage, listReach, manageHeld, ManageEndedError, promoteWorkingRule, readWorkingRules, WorkingRuleRefusalError } from "./manage";
import { saveVault, type VaultRecord } from "./store";
import { forgetShapes } from "./shape";

const rec = { issuer: "https://hub.example", vault: "recipes" };
const pending = { issuer: "https://hub.example", clientId: "c1", revocationEndpoint: "https://hub.example/oauth/revoke", applet: "home:vault" };
let ended: string[] = [];
let answer: Response = new Response("{}");
beforeEach(() => {
  sessionStorage.clear();
  forgetShapes();
  ended = [];
  // the hub, which this app does not control: answered here
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).endsWith("/oauth/revoke")) { ended.push(new URLSearchParams(String(init?.body)).get("token") ?? ""); return new Response("{}"); }
    return answer;
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe("the admin held for managing a vault", () => {
  it("is the asking applet's alone and never stored in sessionStorage or localStorage", () => {
    holdManage(pending, { access_token: "a1", refresh_token: "r1", expires_in: 900 } as never, "recipes");
    expect(manageHeld(rec, "home:vault")?.access).toBe("a1");
    expect(manageHeld(rec, "home:other-applet")).toBeNull();
    expect(manageHeld({ ...rec, vault: "letters" }, "home:vault")).toBeNull();
    expect(sessionStorage.getItem("parachute.manage")).toBeNull();
    expect(sessionStorage.length).toBe(0);
    expect(localStorage.length).toBe(0);
    endAllManage();
  });
  it("runs out a minute before the hub's end, and is ended at the hub then", () => {
    const now = Date.now();
    holdManage(pending, { access_token: "a1", refresh_token: "r1", expires_in: 900 } as never, "recipes", now);
    expect(manageHeld(rec, "home:vault", now + 839_000)).not.toBeNull();
    expect(manageHeld(rec, "home:vault", now + 841_000)).toBeNull();
    expect(ended.sort()).toEqual(["a1", "r1"]);
    expect(sessionStorage.getItem("parachute.manage")).toBeNull();
  });
  it("is ended, access and refresh, when its applet is let go, and when the page goes", () => {
    holdManage(pending, { access_token: "a1", refresh_token: "r1" } as never, "recipes");
    holdManage({ ...pending, applet: "home:other" }, { access_token: "a2" } as never, "letters");
    endManageFor("home:vault");
    expect(ended.sort()).toEqual(["a1", "r1"]);
    expect(manageHeld({ ...rec, vault: "letters" }, "home:other")?.access).toBe("a2");
    dispatchEvent(new Event("pagehide"));
    expect(ended).toContain("a2");
    expect(sessionStorage.getItem("parachute.manage")).toBeNull();
  });
  it("a second ask for the same vault ends the first", () => {
    holdManage(pending, { access_token: "a1", refresh_token: "r1" } as never, "recipes");
    holdManage(pending, { access_token: "a2", refresh_token: "r2" } as never, "recipes");
    expect(ended.sort()).toEqual(["a1", "r1"]);
    expect(manageHeld(rec, "home:vault")?.access).toBe("a2");
    endAllManage();
  });
  it("a 401 from the hub drops it: the next call asks again", async () => {
    holdManage(pending, { access_token: "a1", refresh_token: "r1" } as never, "recipes");
    answer = new Response("{}", { status: 401 });
    await expect(listReach(rec, "home:vault")).rejects.toBeInstanceOf(ManageEndedError);
    expect(manageHeld(rec, "home:vault")).toBeNull();
    await expect(listReach(rec, "home:vault")).rejects.toBeInstanceOf(ManageEndedError);
  });
  it("sets redirect: error on revoke, statements probe, listReach, readWorkingRules, and promoteWorkingRule fetches", async () => {
    const redirects: (RequestRedirect | undefined)[] = [];
    const fetchSpy = vi.fn(async (u: unknown, init?: RequestInit) => {
      redirects.push(init?.redirect);
      if (String(u).endsWith("/api/vault")) return Response.json({ name: "novel" });
      if (String(u).endsWith("/statements")) return new Response("{}", { status: 401 });
      if (String(u).endsWith("/api/skills")) return Response.json({ rev: "a".repeat(64), skills: [] });
      return Response.json({ id: "r1", updatedAt: "t2" });
    });
    vi.stubGlobal("fetch", fetchSpy);
    const { hubLists } = await import("./manage");
    const vr = saveVault({
      issuer: "https://redirect.example",
      vault: "novel",
      tokenEndpoint: "https://redirect.example/oauth/token",
      clientId: "c1",
      accessToken: "everyday-tok",
      scope: "vault:novel:read vault:novel:write",
      addedAt: "2026-12-09T00:00:00Z",
    });
    const mp = { issuer: "https://redirect.example", clientId: "c1", revocationEndpoint: "https://redirect.example/oauth/revoke", applet: "home:vault" };
    holdManage(mp, { access_token: "admin-tok", refresh_token: "admin-ref", expires_in: 900 } as never, "novel");
    await hubLists({ issuer: vr.issuer, vault: vr.vault });
    await listReach({ issuer: vr.issuer, vault: vr.vault }, "home:vault").catch(() => {});
    // re-hold after 401 dropped it
    holdManage(mp, { access_token: "admin-tok", refresh_token: "admin-ref", expires_in: 900 } as never, "novel");
    await readWorkingRules(vr, fetchSpy as unknown as typeof fetch);
    await promoteWorkingRule(vr, "home:vault", "records", { id: "r1", body: "x", description: "d", ifUpdatedAt: "t1", ifSkillsRev: "rev1" }, fetchSpy as unknown as typeof fetch);
    endManageFor("home:vault");
    expect(redirects.length).toBeGreaterThanOrEqual(7);
    expect(redirects.every((r) => r === "error")).toBe(true);
  });
  it("loads cleanly when accessing sessionStorage throws SecurityError", async () => {
    const desc = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
    vi.resetModules();
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      get() { throw new DOMException("Access denied", "SecurityError"); },
    });
    try {
      const mod = await import("./manage");
      expect(mod.manageHeld(rec, "home:vault")).toBeNull();
    } finally {
      if (desc) Object.defineProperty(globalThis, "sessionStorage", desc);
      vi.resetModules();
    }
  });
});

describe("whether a hub lists who reaches a vault", () => {
  it("a readable 401 says yes; a refusal or an unreadable answer says no; too slow is an error, asked again", async () => {
    const { hubLists } = await import("./manage");
    answer = new Response("{}", { status: 401 });
    expect(await hubLists({ issuer: "https://new.example", vault: "v" })).toBe(true);
    answer = new Response("{}", { status: 405 });
    expect(await hubLists({ issuer: "https://old.example", vault: "v" })).toBe(false);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    expect(await hubLists({ issuer: "https://cloud.example", vault: "v" })).toBe(false);
    vi.stubGlobal("fetch", vi.fn(async () => { throw Object.assign(new Error("timed out"), { name: "TimeoutError" }); }));
    await expect(hubLists({ issuer: "https://slow.example", vault: "v" })).rejects.toThrow(/in time/);
    // asked again at once, not kept as "no"
    answer = new Response("{}", { status: 401 });
    vi.stubGlobal("fetch", vi.fn(async () => answer));
    expect(await hubLists({ issuer: "https://slow.example", vault: "v" })).toBe(true);
  });
});

describe("working rules helpers (T-641 A2)", () => {
  let vaultRec: VaultRecord;
  beforeEach(() => {
    vaultRec = saveVault({
      issuer: "https://hub.example",
      vault: "novel",
      url: "https://vault.example/vault/novel",
      tokenEndpoint: "https://hub.example/oauth/token",
      clientId: "c1",
      accessToken: "everyday-tok",
      scope: "vault:novel:read vault:novel:write",
      addedAt: "2026-12-09T00:00:00Z",
    });
  });
  const managePending = { issuer: "https://hub.example", clientId: "c1", revocationEndpoint: "https://hub.example/oauth/revoke", applet: "home:vault" };

  it("readWorkingRules reads GET /api/skills using vault URL and degrades cleanly to null on 404", async () => {
    const seen: { url: string; auth: string | null }[] = [];
    const f = vi.fn(async (u: unknown, init?: RequestInit) => {
      seen.push({ url: String(u), auth: new Headers(init?.headers).get("authorization") });
      return Response.json({
        rev: "9c1e".repeat(16),
        skills: [
          { id: "s1", path: "Guides/How we work", title: "How we work", description: "Novel rules", hash: "5b0a", updated_at: "2026-12-09T17:00:00Z", updated_by: "u1" },
          { id: "s2", path: "Guides/Tone", name: "tone", fields: { description: "Noir tone" }, hash: "7d0c", updatedAt: "2026-12-09T17:05:00Z", last_updated_by: "u1" },
        ],
      });
    }) as unknown as typeof fetch;

    const snap = await readWorkingRules(vaultRec, f);
    expect(seen).toEqual([{ url: "https://vault.example/vault/novel/api/skills", auth: "Bearer everyday-tok" }]);
    expect(snap).toEqual({
      rev: "9c1e".repeat(16),
      count: 2,
      skills: [
        { id: "s1", path: "Guides/How we work", title: "How we work", description: "Novel rules", hash: "5b0a", updatedAt: "2026-12-09T17:00:00Z", updatedBy: "u1" },
        { id: "s2", path: "Guides/Tone", title: "tone", description: "Noir tone", hash: "7d0c", updatedAt: "2026-12-09T17:05:00Z", updatedBy: "u1" },
      ],
    });

    const older = vi.fn(async () => new Response("not found", { status: 404 })) as unknown as typeof fetch;
    expect(await readWorkingRules(vaultRec, older)).toBeNull();
  });

  it("promoteWorkingRule requires held managing sign-in (never everyday token) and sends ONE guarded admin PATCH without calling /brief", async () => {
    const calls: { url: string; method: string; auth: string | null; body: unknown }[] = [];
    const f = vi.fn(async (u: unknown, init?: RequestInit) => {
      // (the engine's description, asked once for the vault's shape: an engine before 34 says no schema_version)
      if (String(u).endsWith("/api/vault")) return Response.json({ name: "novel" });
      calls.push({ url: String(u), method: init?.method ?? "GET", auth: new Headers(init?.headers).get("authorization"), body: init?.body ? JSON.parse(String(init.body)) : null });
      return Response.json({ id: "r1", updatedAt: "2026-12-09T17:02:11Z", skills_rev_after: "ffff".repeat(16) });
    }) as unknown as typeof fetch;

    // Without managing sign-in: refused immediately, zero network calls
    await expect(promoteWorkingRule(vaultRec, "home:vault", "records", {
      id: "r1", body: "Ask before rewriting chapters.", description: "Novel rules", ifUpdatedAt: "2026-12-09T16:58:40Z", ifSkillsRev: "e3b0".repeat(16),
    }, f)).rejects.toMatchObject({ code: "managing_ended" });
    expect(calls).toHaveLength(0);

    // With managing sign-in: ONE admin PATCH on records door
    holdManage(managePending, { access_token: "admin-tok", refresh_token: "admin-ref", expires_in: 900 } as never, "novel");
    const res = await promoteWorkingRule(vaultRec, "home:vault", "records", {
      id: "r1", body: "Ask before rewriting chapters.", description: "Novel rules", ifUpdatedAt: "2026-12-09T16:58:40Z", ifSkillsRev: "e3b0".repeat(16),
    }, f);
    expect(res).toEqual({ id: "r1", updatedAt: "2026-12-09T17:02:11Z", skillsRevAfter: "ffff".repeat(16) });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({
      url: "https://vault.example/vault/novel/api/records/r1",
      method: "PATCH",
      auth: "Bearer admin-tok",
      body: {
        body: "Ask before rewriting chapters.",
        fields: { description: "Novel rules" },
        types: { add: ["skill"] },
        if_updated_at: "2026-12-09T16:58:40Z",
        if_skills_rev: "e3b0".repeat(16),
      },
    });
    // Notes door format
    await promoteWorkingRule(vaultRec, "home:vault", "notes", {
      id: "r2", body: "Notes door body", description: "Notes desc", ifUpdatedAt: "2026-12-09T16:58:40Z", ifSkillsRev: "e3b0".repeat(16),
    }, f);
    expect(calls[1]).toEqual({
      url: "https://vault.example/vault/novel/api/notes/r2",
      method: "PATCH",
      auth: "Bearer admin-tok",
      body: {
        content: "Notes door body",
        metadata: { description: "Notes desc" },
        tags: { add: ["skill"] },
        if_updated_at: "2026-12-09T16:58:40Z",
        if_skills_rev: "e3b0".repeat(16),
      },
    });
    // Owner never calls PUT /account/vaults/<v>/brief
    expect(calls.some((c) => c.url.includes("/brief"))).toBe(false);
  });

  it("promoteWorkingRule on a schema-34 vault adds parachute/skill (core refuses a plain skill there: old_platform_name)", async () => {
    holdManage(managePending, { access_token: "admin-tok", refresh_token: "admin-ref", expires_in: 900 } as never, "novel");
    const calls: { url: string; method: string; auth: string | null; body: unknown }[] = [];
    const f = vi.fn(async (u: unknown, init?: RequestInit) => {
      calls.push({ url: String(u), method: init?.method ?? "GET", auth: new Headers(init?.headers).get("authorization"), body: init?.body ? JSON.parse(String(init.body)) : null });
      if (String(u).endsWith("/api/vault")) return Response.json({ name: "novel", schema_version: 34 });
      // as core a5058d8c answers the write (routes.ts): the record in record words, and the rules' new rev
      return Response.json({ id: "r1", types: ["parachute/skill"], tags: [], updatedAt: "2026-12-09T17:02:11.805Z", created: false, skills_rev_after: "e773".repeat(16) });
    }) as unknown as typeof fetch;
    const res = await promoteWorkingRule(vaultRec, "home:vault", "records", {
      id: "r1", body: "Brew tea.", description: "tea", ifUpdatedAt: "2026-12-09T17:02:11.676Z", ifSkillsRev: "e3b0".repeat(16),
    }, f);
    expect(res).toEqual({ id: "r1", updatedAt: "2026-12-09T17:02:11.805Z", skillsRevAfter: "e773".repeat(16) });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(["GET https://vault.example/vault/novel/api/vault", "PATCH https://vault.example/vault/novel/api/records/r1"]);
    // the engine is asked with the admin held, never the everyday token
    expect(calls[0].auth).toBe("Bearer admin-tok");
    expect(calls[1].body).toEqual({ body: "Brew tea.", fields: { description: "tea" }, types: { add: ["parachute/skill"] }, if_updated_at: "2026-12-09T17:02:11.676Z", if_skills_rev: "e3b0".repeat(16) });
  });

  it("promoteWorkingRule writes nothing when the vault doesn't say its schema (a plain skill may be the person's own type on 34)", async () => {
    holdManage(managePending, { access_token: "admin-tok", refresh_token: "admin-ref", expires_in: 900 } as never, "novel");
    const calls: string[] = [];
    const f = vi.fn(async (u: unknown, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${String(u)}`);
      return String(u).endsWith("/api/vault") ? Response.json({ error: "unavailable" }, { status: 503 }) : Response.json({ id: "r1", types: ["skill"], updatedAt: "t2" });
    }) as unknown as typeof fetch;
    await expect(promoteWorkingRule(vaultRec, "home:vault", "records", { id: "r1", body: "x", description: "d", ifUpdatedAt: "t1", ifSkillsRev: "rev1" }, f))
      .rejects.toSatisfy((e: unknown) => e instanceof WorkingRuleRefusalError && e.code === "failed");
    expect(calls).toEqual(["GET https://vault.example/vault/novel/api/vault"]);
  });

  it("promoteWorkingRule on an engine with no /api/vault (older than 34) adds plain skill", async () => {
    holdManage(managePending, { access_token: "admin-tok", refresh_token: "admin-ref", expires_in: 900 } as never, "novel");
    const bodies: unknown[] = [];
    const f = vi.fn(async (u: unknown, init?: RequestInit) => {
      if (String(u).endsWith("/api/vault")) return Response.json({ error: "not_found" }, { status: 404 });
      bodies.push(JSON.parse(String(init?.body)));
      return Response.json({ id: "r1", types: ["skill"], updatedAt: "t2", skills_rev_after: "e773".repeat(16) });
    }) as unknown as typeof fetch;
    await promoteWorkingRule(vaultRec, "home:vault", "records", { id: "r1", body: "x", description: "d", ifUpdatedAt: "t1", ifSkillsRev: "rev1" }, f);
    expect(bodies).toMatchObject([{ types: { add: ["skill"] } }]);
  });

  it("promoteWorkingRule surfaces structured 409 skills_changed, 409 conflict, 403 admin_required, and 401 without retrying", async () => {
    holdManage(managePending, { access_token: "admin-tok", refresh_token: "admin-ref", expires_in: 900 } as never, "novel");
    let count = 0;
    const mk = (status: number, body: unknown) => vi.fn(async (u: unknown) => { if (String(u).endsWith("/api/vault")) return Response.json({ name: "novel" }); count++; return Response.json(body, { status }); }) as unknown as typeof fetch;

    await expect(promoteWorkingRule(vaultRec, "home:vault", "records", {
      id: "r1", body: "x", description: "d", ifUpdatedAt: "t1", ifSkillsRev: "rev1",
    }, mk(409, { error: "Conflict", error_type: "skills_changed", message: "The working rules changed since you read them." }))).rejects.toSatisfy((e: unknown) => e instanceof WorkingRuleRefusalError && e.code === "skills_changed");
    expect(count).toBe(1);

    await expect(promoteWorkingRule(vaultRec, "home:vault", "records", {
      id: "r1", body: "x", description: "d", ifUpdatedAt: "t1", ifSkillsRev: "rev1",
    }, mk(409, { error: "conflict", error_type: "conflict", message: "note changed" }))).rejects.toSatisfy((e: unknown) => e instanceof WorkingRuleRefusalError && e.code === "conflict");
    expect(count).toBe(2);

    await expect(promoteWorkingRule(vaultRec, "home:vault", "records", {
      id: "r1", body: "x", description: "d", ifUpdatedAt: "t1", ifSkillsRev: "rev1",
    }, mk(403, { error: "Forbidden", error_type: "skill_needs_admin", message: "admin required" }))).rejects.toSatisfy((e: unknown) => e instanceof WorkingRuleRefusalError && e.code === "admin_required");
    expect(count).toBe(3);
    // admin refused (the hub's yes came without its admin box): what is held is given back, so the panel asks again
    expect(manageHeld(vaultRec, "home:vault")).toBeNull();
    holdManage(managePending, { access_token: "admin-tok", refresh_token: "admin-ref", expires_in: 900 } as never, "novel");

    await expect(promoteWorkingRule(vaultRec, "home:vault", "records", {
      id: "r1", body: "x", description: "d", ifUpdatedAt: "t1", ifSkillsRev: "rev1",
    }, mk(401, { error: "invalid_token" }))).rejects.toSatisfy((e: unknown) => e instanceof WorkingRuleRefusalError && e.code === "managing_ended");
    expect(count).toBe(4);
    expect(manageHeld(vaultRec, "home:vault")).toBeNull();
  });
});
