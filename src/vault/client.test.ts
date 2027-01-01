import { forgetShapes, shapeOf } from "./shape";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clientFor, hubFetchFor, refreshOnce, withCurrentToken } from "./client";
import { findVault, removeVault, saveVault, updateVault, vaultUrlNow } from "./store";
import { copyOf } from "./sharing";
import { adminClientFor } from "./appletAdmin";

beforeEach(() => localStorage.clear());

describe("refreshOnce", () => {
  it("sends one refresh for two overlapping expiries, and stores the rotated token", async () => {
    saveVault({ issuer: "https://hub.example", vault: "recipes", tokenEndpoint: "https://hub.example/oauth/token", clientId: "c", accessToken: "old", refreshToken: "r1", scope: "", addedAt: "" });
    let calls = 0;
    // the hub's token endpoint: rotates r1 to r2 once; a second use of r1 would be a replay
    const hub = (async () => { calls++; await new Promise((r) => setTimeout(r, 10)); return new Response(JSON.stringify({ access_token: `new${calls}`, refresh_token: `r${calls + 1}` })); }) as unknown as typeof fetch;
    const [a, b] = await Promise.all([refreshOnce("recipes", hub), refreshOnce("recipes", hub)]);
    expect(calls).toBe(1);
    expect(a).toBe("new1"); expect(b).toBe("new1");
    expect(findVault("recipes")?.refreshToken).toBe("r2");
  });
  // Found in review (T-476): giving write back keeps a read-only sign-in and ends the one that could write. A refresh
  // of the old one still on its way then laid its read+write tokens over the record that said "reads".
  it("a refresh that comes back after the sign-in was replaced is ended at the hub, never laid over the record", async () => {
    const base = { issuer: "https://hub.example", vault: "letters", tokenEndpoint: "https://hub.example/oauth/token", revocationEndpoint: "https://hub.example/oauth/revoke", clientId: "c", addedAt: "" };
    saveVault({ ...base, accessToken: "rwA1", refreshToken: "rw1", scope: "vault:letters:read vault:letters:write" });
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const revoked: string[] = [];
    const hub = (async (u: unknown, init?: RequestInit) => {
      if (String(u).endsWith("/oauth/revoke")) { revoked.push(new URLSearchParams(String(init?.body)).get("token") ?? ""); return new Response("{}"); }
      await gate;
      return new Response(JSON.stringify({ access_token: "rwA2", refresh_token: "rw2" }));
    }) as unknown as typeof fetch;
    const running = refreshOnce("letters", hub);
    // the person gave write back meanwhile (signInFlow.ts keep): the record now holds the read-only sign-in
    saveVault({ ...base, accessToken: "readA", refreshToken: "read1", scope: "vault:letters:read" });
    release();
    expect(await running).toBe("readA");
    const rec = findVault("letters")!;
    expect({ refresh: rec.refreshToken, access: rec.accessToken, scope: rec.scope }).toEqual({ refresh: "read1", access: "readA", scope: "vault:letters:read" });
    await new Promise((r) => setTimeout(r, 0));
    expect(revoked).toEqual(["rw2"]);
  });
  it("the hub refusing a refresh of a sign-in that was replaced meanwhile isn't a refusal of the one held now", async () => {
    const base = { issuer: "https://hub.example", vault: "attic2", tokenEndpoint: "https://hub.example/oauth/token", clientId: "c", addedAt: "" };
    saveVault({ ...base, accessToken: "rwA1", refreshToken: "rw1", scope: "vault:attic2:read vault:attic2:write" });
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    // the old sign-in was ended at the hub (keep's revoke) before its refresh got there: 400
    const hub = (async () => { await gate; return new Response("{}", { status: 400 }); }) as unknown as typeof fetch;
    const running = refreshOnce("attic2", hub);
    saveVault({ ...base, accessToken: "readA", refreshToken: "read1", scope: "vault:attic2:read" });
    release();
    expect(await running).toBe("readA");
    expect(findVault("attic2")?.refreshToken).toBe("read1");
  });
  it("a request refused with a token since replaced goes again with the current one; a refusal of the current one stands", async () => {
    // on core 0.9 each refresh retires the token before it: a straggler that refreshed again would take the fresh token
    // away from every other request (seen in CI: a vault's page lost its token to its own parallel reads)
    saveVault({ issuer: "https://hub.example", vault: "pantry", tokenEndpoint: "https://hub.example/oauth/token", clientId: "c", accessToken: "fresh", refreshToken: "r1", scope: "", addedAt: "" });
    const seen: string[] = [];
    // the hub's vault: takes only the fresh token; one that is replaced it refuses, unreadably (no CORS headers)
    const hub = (async (_u: unknown, init?: RequestInit) => {
      const t = new Headers(init?.headers).get("Authorization") ?? "";
      seen.push(t);
      if (t === "Bearer old") throw new TypeError("Failed to fetch");
      return new Response("{}", { status: t === "Bearer fresh" ? 200 : 401 });
    }) as unknown as typeof fetch;
    const f = withCurrentToken("pantry", hub);
    expect((await f("https://hub.example/vault/pantry/api/records", { headers: { Authorization: "Bearer old" } })).status).toBe(200);
    expect(seen).toEqual(["Bearer old", "Bearer fresh"]);
    // a write whose fetch threw may have been saved: not sent twice
    seen.length = 0;
    await expect(f("https://hub.example/vault/pantry/api/records", { method: "POST", body: "{}", headers: { Authorization: "Bearer old" } })).rejects.toThrow("Failed to fetch");
    expect(seen).toEqual(["Bearer old"]);
    // a 403 for a replaced token goes again too; a stopped request stays stopped
    seen.length = 0;
    const forbids = (async (_u: unknown, init?: RequestInit) => { const t = new Headers(init?.headers).get("Authorization") ?? ""; seen.push(t); return new Response("{}", { status: t === "Bearer fresh" ? 200 : 403 }); }) as unknown as typeof fetch;
    expect((await withCurrentToken("pantry", forbids)("https://hub.example/x", { headers: { Authorization: "Bearer old" } })).status).toBe(200);
    seen.length = 0;
    const aborts = (async (_u: unknown, init?: RequestInit) => { seen.push(new Headers(init?.headers).get("Authorization") ?? ""); throw new DOMException("stopped", "AbortError"); }) as unknown as typeof fetch;
    await expect(withCurrentToken("pantry", aborts)("https://hub.example/x", { headers: { Authorization: "Bearer old" } })).rejects.toThrow("stopped");
    expect(seen).toEqual(["Bearer old"]);
    // the current token refused: nothing to retry with, the refusal goes to the caller (and its refresh)
    saveVault({ issuer: "https://hub.example", vault: "pantry", tokenEndpoint: "https://hub.example/oauth/token", clientId: "c", accessToken: "revoked", refreshToken: "r1", scope: "", addedAt: "" });
    seen.length = 0;
    expect((await f("https://hub.example/vault/pantry/api/records", { headers: { Authorization: "Bearer revoked" } })).status).toBe(401);
    expect(seen).toEqual(["Bearer revoked"]);
  });
  it("a refusal that arrives while the vault's refresh is on its way waits for it, then goes with the new token", async () => {
    saveVault({ issuer: "https://hub.example", vault: "attic", tokenEndpoint: "https://hub.example/oauth/token", clientId: "c", accessToken: "old", refreshToken: "r1", scope: "", addedAt: "" });
    let release!: () => void;
    const slowHub = (async () => { await new Promise<void>((r) => { release = r; }); return new Response(JSON.stringify({ access_token: "fresh", refresh_token: "r2" })); }) as unknown as typeof fetch;
    const refreshed = refreshOnce("attic", slowHub);
    const seen: string[] = [];
    const vault = (async (_u: unknown, init?: RequestInit) => { const t = new Headers(init?.headers).get("Authorization") ?? ""; seen.push(t); return new Response("{}", { status: t === "Bearer fresh" ? 200 : 401 }); }) as unknown as typeof fetch;
    const read = withCurrentToken("attic", vault)("https://hub.example/x", { headers: { Authorization: "Bearer old" } });
    await new Promise((r) => setTimeout(r, 5));
    release();
    expect((await read).status).toBe(200);
    expect(await refreshed).toBe("fresh");
    expect(seen).toEqual(["Bearer old", "Bearer fresh"]);
  });
  it("disables redirects on hub fetches and refuses an off-origin tokenEndpoint on refresh", async () => {
    const calls: { url: string; redirect: RequestRedirect | undefined }[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (u: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(u), redirect: init?.redirect });
      return Response.json([]);
    }) as typeof fetch;
    try {
      const ok = saveVault({ issuer: "https://hub.example", vault: "safe", tokenEndpoint: "https://hub.example/oauth/token", clientId: "c", accessToken: "tok", scope: "", addedAt: "" });
      await hubFetchFor(ok)("https://hub.example/vault/safe/api/notes", { headers: { Authorization: "Bearer tok" } });
      expect(calls.length).toBeGreaterThan(0);
      expect(calls.every((c) => c.redirect === "error")).toBe(true);
      expect(calls.some((c) => /\/vault\/safe\/api\/(notes|records)$/.test(c.url))).toBe(true);
    } finally {
      globalThis.fetch = real;
    }

    let called = 0;
    const tampered = saveVault({ issuer: "https://hub.example", vault: "tampered", tokenEndpoint: "https://evil.example/oauth/token", clientId: "c", accessToken: "tok", refreshToken: "r1", scope: "", addedAt: "" });
    const spy = (async () => { called++; return Response.json({ access_token: "x" }); }) as unknown as typeof fetch;
    expect(await refreshOnce(tampered.key, spy)).toBeNull();
    expect(called).toBe(0);
  });
});

describe("a client held past a change of its vault's address", () => {
  it("sends no token to the old one (Codex r2 N2)", async () => {
    const sent: string[] = [], real = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => { sent.push(String(input instanceof Request ? input.url : input)); return Response.json([]); }) as typeof fetch;
    try {
      const old = "https://notes.me.example/vault/home";
      const rec = saveVault({ issuer: "https://id.me.example", vault: "home", tokenEndpoint: "https://id.me.example/t", clientId: "c", accessToken: "owner", scope: "", addedAt: "", url: old });
      const held = clientFor(rec), f = hubFetchFor(rec);
      await held.queryNotes({}).catch(() => {});
      expect(sent.some((u) => u.startsWith(old))).toBe(true);
      sent.length = 0;
      updateVault(rec.key, { url: undefined });
      // it goes on where the vault is now
      await held.queryNotes({}).catch(() => {});
      await f(`${old}/api/notes`, { headers: { Authorization: "Bearer owner" } });
      expect(sent.length).toBeGreaterThan(1);
      expect(sent.every((u) => u.startsWith("https://id.me.example/vault/home/"))).toBe(true);
      sent.length = 0;
      // a screen that still holds the record as it was asks where the vault is now
      await copyOf(rec);
      expect(sent).toEqual(["https://id.me.example/vault/home/api/export"]);
      await clientFor(findVault(rec.key)!).queryNotes({}).catch(() => {});
      expect(sent.every((u) => u.startsWith("https://id.me.example/vault/home"))).toBe(true);
      expect(sent.length).toBeGreaterThan(0);
      // signed out of: it sends nothing, anywhere
      sent.length = 0;
      removeVault(rec.key);
      await expect(held.queryNotes({})).rejects.toThrow("home isn't on this device any more.");
      await expect(f(`${old}/api/notes`, { headers: { Authorization: "Bearer owner" } })).rejects.toThrow("home isn't on this device any more.");
      expect(sent).toEqual([]);
    } finally { globalThis.fetch = real; }
  });

  it("goes on hearing live changes at the new one", async () => {
    const opened: { url: string; closed: boolean }[] = [], real = globalThis.WebSocket;
    globalThis.WebSocket = class { me; constructor(url: string) { opened.push(this.me = { url: String(url), closed: false }); } addEventListener() {} removeEventListener() {} send() {} close() { this.me.closed = true; } } as unknown as typeof WebSocket;
    try {
      const rec = saveVault({ issuer: "https://id.me.example", vault: "live", tokenEndpoint: "https://id.me.example/t", clientId: "c", accessToken: "owner", scope: "", addedAt: "", url: "https://notes.me.example/vault/live" });
      const stop = clientFor(rec).subscribe({ tag: "x" }, { onSnapshot: () => {}, onUpsert: () => {}, onRemove: () => {} });
      updateVault(rec.key, { expiresAt: 5 });
      await vi.waitFor(() => expect(opened.map((o) => new URL(o.url).host)).toEqual(["notes.me.example"]));
      updateVault(rec.key, { url: undefined });
      await vi.waitFor(() => expect(opened).toHaveLength(2));
      expect(opened.map((o) => [new URL(o.url).host, o.closed])).toEqual([["notes.me.example", true], ["id.me.example", false]]);
      stop();
      expect(opened[1].closed).toBe(true);
      // begun, or uploaded, by a caller still holding the old record
      const old = clientFor(rec);
      updateVault(rec.key, { expiresAt: 6 });
      old.subscribe({ tag: "x" }, { onSnapshot: () => {}, onUpsert: () => {}, onRemove: () => {} });
      await vi.waitFor(() => expect(opened).toHaveLength(3));
      expect(new URL(opened[2].url).host).toBe("id.me.example");
      const sent: string[] = [], realX = globalThis.XMLHttpRequest;
      const fakeX = class { upload = {}; open(_: string, url: string) { sent.push(new URL(url).host); } setRequestHeader(k: string, v: string) { if (k.toLowerCase() === "authorization") sent.push(v); } send() {} addEventListener() {} abort() {} } as unknown as typeof XMLHttpRequest;
      globalThis.XMLHttpRequest = fakeX;
      try {
        void old.uploadStorageFile(new File(["x"], "x.txt")).catch(() => {});
        await vi.waitFor(() => expect(sent).toEqual(["id.me.example", "Bearer owner"]));
      } finally { globalThis.XMLHttpRequest = realX; }
      sent.length = 0;
      // signed out of, and another hub's vault of that name signed in to: never followed there
      expect(opened[2].closed).toBe(false);
      removeVault(rec.key);
      await vi.waitFor(() => expect(opened[2].closed).toBe(true));
      old.subscribe({ tag: "x" }, { onSnapshot: () => {}, onUpsert: () => {}, onRemove: () => {} });
      expect(saveVault({ issuer: "https://box.example", vault: "live", tokenEndpoint: "https://box.example/t", clientId: "c", accessToken: "box", scope: "", addedAt: "" }).key).toBe(rec.key);
      expect(() => vaultUrlNow(rec)).toThrow(/isn't on this device/);
      await new Promise((r) => setTimeout(r, 20));
      expect(opened).toHaveLength(3);
      globalThis.XMLHttpRequest = fakeX;
      try {
        await expect(old.uploadStorageFile(new File(["x"], "x.txt"))).rejects.toThrow("live isn't on this device any more.");
        expect(sent).toEqual([]);
      } finally { globalThis.XMLHttpRequest = realX; }
    } finally { globalThis.WebSocket = real; }
  });

  it("a live query ends at sign-out, and never goes on under the next sign-in", async () => {
    const opened: { closed: boolean }[] = [], real = globalThis.WebSocket;
    globalThis.WebSocket = class { me; constructor() { opened.push(this.me = { closed: false }); } addEventListener() {} removeEventListener() {} send() {} close() { this.me.closed = true; } } as unknown as typeof WebSocket;
    try {
      const r = { issuer: "https://id.me.example", vault: "again", tokenEndpoint: "https://id.me.example/t", clientId: "c", accessToken: "owner", scope: "", addedAt: "" };
      const rec = saveVault(r);
      const stop = clientFor(rec).subscribe({ tag: "x" }, { onSnapshot: () => {}, onUpsert: () => {}, onRemove: () => {} });
      await vi.waitFor(() => expect(opened).toEqual([{ closed: false }]));
      removeVault(rec.key);
      await vi.waitFor(() => expect(opened).toEqual([{ closed: true }]));
      saveVault({ ...r, accessToken: "next" });
      updateVault(rec.key, { url: "https://notes.me.example/vault/again" });
      await new Promise((r) => setTimeout(r, 20));
      expect(opened).toHaveLength(1);
      stop();
    } finally { globalThis.WebSocket = real; }
  });

  it("the first thing sent there may be an upload: it goes with the vault's token", async () => {
    const sent: string[] = [], real = globalThis.XMLHttpRequest;
    globalThis.XMLHttpRequest = class { upload = {}; open(_: string, url: string) { sent.push(new URL(url).host); } setRequestHeader(k: string, v: string) { if (k.toLowerCase() === "authorization") sent.push(v); } send() {} addEventListener() {} abort() {} } as unknown as typeof XMLHttpRequest;
    try {
      const rec = saveVault({ issuer: "https://id.me.example", vault: "pictures", tokenEndpoint: "https://id.me.example/t", clientId: "c", accessToken: "owner", scope: "", addedAt: "", url: "https://notes.me.example/vault/pictures" });
      const held = clientFor(rec);
      updateVault(rec.key, { url: undefined });
      void held.uploadStorageFile(new File(["x"], "x.txt")).catch(() => {});
      await vi.waitFor(() => expect(sent).toEqual(["id.me.example", "Bearer owner"]));
    } finally { globalThis.XMLHttpRequest = real; }
  });

  it("a live query on a schema-34 vault asks in that vault's words at the new address too, before anything is read there", async () => {
    const opened: string[] = [], real = globalThis.WebSocket;
    globalThis.WebSocket = class { constructor(url: string) { opened.push(String(url)); } addEventListener() {} removeEventListener() {} send() {} close() {} } as unknown as typeof WebSocket;
    try {
      const old = "https://notes.me.example/vault/shaped";
      const rec = saveVault({ issuer: "https://id.me.example", vault: "shaped", tokenEndpoint: "https://id.me.example/t", clientId: "c", accessToken: "owner", scope: "", addedAt: "", url: old });
      expect(await shapeOf(`${old}/api`, null, (async () => Response.json({ schema_version: 34 })) as typeof fetch)).toBe("v34");
      const stop = clientFor(rec).subscribe({ tag: "applet" }, { onSnapshot: () => {}, onUpsert: () => {}, onRemove: () => {} });
      await vi.waitFor(() => expect(opened).toHaveLength(1));
      updateVault(rec.key, { url: undefined });
      await vi.waitFor(() => expect(opened).toHaveLength(2));
      const asked = opened.map((u) => { const q = new URL(u).searchParams; return [new URL(u).host, q.get("tag"), q.get("type")]; });
      expect(asked).toEqual([["notes.me.example", null, asked[0][2]], ["id.me.example", null, asked[0][2]]]);
      expect(asked[0][2]).toMatch(/^parachute\//);
      stop();
      // still asked there at the first read (a vault restored from a backup is older again)
      let reads = 0;
      await shapeOf("https://id.me.example/vault/shaped/api", null, (async () => { reads++; return Response.json({ schema_version: 33 }); }) as typeof fetch);
      expect(reads).toBe(1);
      // one last found older is asked at its new address: it may be newer by now
      const was = "https://notes.me.example/vault/older", now = "https://id.me.example/vault/older";
      const two = saveVault({ issuer: "https://id.me.example", vault: "older", tokenEndpoint: "https://id.me.example/t", clientId: "c", accessToken: "owner", scope: "", addedAt: "", url: was });
      expect(await shapeOf(`${was}/api`, null, (async () => Response.json({ schema_version: 33 })) as typeof fetch)).toBe("legacy");
      clientFor(two).subscribe({ tag: "applet" }, { onSnapshot: () => {}, onUpsert: () => {}, onRemove: () => {} });
      updateVault(two.key, { url: undefined });
      expect(await shapeOf(`${now}/api`, null, (async () => Response.json({ schema_version: 34 })) as typeof fetch)).toBe("v34");
    } finally { globalThis.WebSocket = real; forgetShapes(); }
  });

  it("a request sent again with a new token goes where the vault is by then (Codex r3 N3)", async () => {
    const ISSUER = "https://id.me.example", OLD = "https://notes.me.example/vault/home", real = globalThis.fetch;
    const save = () => saveVault({ issuer: ISSUER, vault: "home", tokenEndpoint: `${ISSUER}/t`, clientId: "c", accessToken: "old", refreshToken: "r", scope: "", addedAt: "", url: OLD });
    const sent: [string, string | null][] = [];
    let meanwhile = () => {};
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const token = new Headers(init?.headers).get("Authorization");
      sent.push([String(input), token]);
      if (token !== "Bearer old") return Response.json([]);
      meanwhile();
      return new Response("{}", { status: answers });
    }) as typeof fetch;
    let answers = 401;
    try {
      for (answers of [401, 403]) {
        const rec = save();
        meanwhile = () => updateVault("home", { url: undefined, accessToken: "new" });
        sent.length = 0;
        await copyOf(rec);
        expect(sent).toEqual([[`${OLD}/api/export`, "Bearer old"], [`${ISSUER}/vault/home/api/export`, "Bearer new"]]);
        save();
        sent.length = 0;
        expect((await hubFetchFor(findVault("home")!)(`${OLD}/api/tags?x=1`, { headers: { Authorization: "Bearer old" } })).status).toBe(200);
        expect(sent).toEqual([[`${OLD}/api/tags?x=1`, "Bearer old"], [`${ISSUER}/vault/home/api/tags?x=1`, "Bearer new"]]);
      }
      // another hub's vault under that name by then: its token never goes to the first one's hub, on a retry or a first try
      const rec = save();
      meanwhile = () => { removeVault("home"); saveVault({ issuer: "https://box.example", vault: "home", tokenEndpoint: "https://box.example/t", clientId: "c", accessToken: "box", scope: "", addedAt: "" }); };
      sent.length = 0;
      await expect(copyOf(rec)).rejects.toThrow();
      await expect(copyOf(rec)).rejects.toThrow();
      expect(sent.map((x) => x[1])).toEqual(["Bearer old"]);
      // the admin held for a moment goes there too
      removeVault("home");
      const admin = adminClientFor(save(), "admin");
      updateVault("home", { url: undefined });
      sent.length = 0;
      await admin.queryNotes({});
      expect(sent.length).toBeGreaterThan(0);
      expect(sent.every(([u]) => u.startsWith(`${ISSUER}/vault/home/`))).toBe(true);
    } finally { globalThis.fetch = real; }
  });
});
