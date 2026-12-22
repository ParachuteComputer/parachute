// Saved looks are read and followed by their folder, never by a tag: Core 0.9 refuses a `parachute-look` tag (422
// `reserved_namespace`), so a look written now carries none, and a query by that tag would find nothing. Here the real
// vault client and read cache, the hub faked at fetch: what the store asks for, and that the hub's newer answer to that
// very read reaches it again.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveVault } from "../vault/store";
import { dropAllKept } from "../vault/readCache";
import { LOOKS_READ, readLooks, savedLooksNow, _resetLookStoreForTest } from "./lookStore";

let notes: unknown[] = [];
const asked: string[] = [];
const answer = async (input: RequestInfo | URL) => {
  const url = String(input instanceof Request ? input.url : input);
  asked.push(url);
  if (url.includes("/api/records") || url.endsWith("/api/vault")) return new Response('{"error":"not_found"}', { status: 404, headers: { "content-type": "application/json" } });
  if (url.includes("/api/notes")) {
    const q = new URL(url).searchParams;
    const prefix = q.get("path_prefix");
    const rows = (notes as { path: string; tags: string[] }[]).filter((n) => (!prefix || n.path.startsWith(prefix)) && (!q.get("tag") || n.tags.includes(q.get("tag")!)));
    return new Response(JSON.stringify(rows), { status: 200, headers: { "content-type": "application/json" } });
  }
  return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
};

beforeEach(() => {
  localStorage.clear(); dropAllKept(); asked.length = 0; _resetLookStoreForTest();
  vi.stubGlobal("fetch", vi.fn(answer));
  saveVault({ issuer: "https://hub.example", vault: "home", tokenEndpoint: "https://hub.example/oauth/token", clientId: "c", accessToken: "tok", scope: "vault:home:read vault:home:write", addedAt: "2026-12-01T00:00:00Z" });
});
afterEach(() => { vi.unstubAllGlobals(); });

const look = (id: string, path: string, tags: string[] = []) => ({ id, path, tags, content: "", metadata: { theme: { look: "ink" } }, createdAt: "2026-12-19T10:00:00Z", updatedAt: "2026-12-19T10:00:00Z" });

describe("saved looks are found by their folder (Core 0.9.1)", () => {
  it("a look with no tag, as written now, is read; so is one an older build tagged", async () => {
    notes = [look("l1", "Parachute/Looks/Midnight"), look("l2", "Parachute/Looks/Older", ["parachute-look"]), look("x", "Recipes/Soup")];
    await readLooks();
    expect(savedLooksNow().map((l) => l.name).sort()).toEqual(["Midnight", "Older"]);
    const read = asked.find((u) => u.includes("/api/notes"))!;
    expect(read).toContain("path_prefix=Parachute%2FLooks%2F");
    expect(read).not.toContain("tag=");
  });

  it("the hub's answer to that read, as onFresh names it, is matched", async () => {
    notes = [look("l1", "Parachute/Looks/Midnight")];
    await readLooks();
    const url = new URL(asked.find((u) => u.includes("/api/notes"))!);
    const read = `${url.pathname}${url.search}`;
    expect(LOOKS_READ.test(read)).toBe(true);
    // a read of another folder, or by the old tag, is not this one
    expect(LOOKS_READ.test("/vault/home/api/notes?path_prefix=Parachute%2FLooksElsewhere%2F")).toBe(false);
    expect(LOOKS_READ.test("/vault/home/api/notes?tag=parachute-look")).toBe(false);
  });
});
