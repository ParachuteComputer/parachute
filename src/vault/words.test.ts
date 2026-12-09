// What the app tells a vault's door for the person's AI (words.ts). The door is the network: faked here; the door's own
// side is held by parachute-core's contract (contracts/suites/door/several-vaults.test.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readWords, sayLine, tellMain } from "./words";
import type { VaultRecord } from "./store";

const rec = (vault: string): VaultRecord => ({ key: `https://hub.example ${vault}`, issuer: "https://hub.example", vault, accessToken: "tok", scope: `vault:${vault}:write` }) as unknown as VaultRecord;
let calls: { url: string; method: string; body: unknown; auth: string | null }[];
let answer: (url: string, method: string) => Response;

beforeEach(() => {
  calls = [];
  answer = () => Response.json({ vault: "ari", for: null, main: false, shared: false });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const h = new Headers(init.headers);
    calls.push({ url, method: init.method ?? "GET", body: init.body ? JSON.parse(String(init.body)) : undefined, auth: h.get("authorization") });
    return answer(url, init.method ?? "GET");
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe("the person's words for their AI", () => {
  it("reads what the door keeps, with this device's own sign-in for that vault", async () => {
    answer = () => Response.json({ vault: "ari", for: "Own notes", main: true, shared: false });
    expect(await readWords(rec("ari"))).toEqual({ for: "Own notes", main: true, shared: false });
    expect(calls[0]).toMatchObject({ url: "https://hub.example/account/vaults/ari/brief", method: "GET", auth: "Bearer tok" });
  });

  it("preserves optional member skills payload from GET /account/vaults/<v>/brief and ignores absent/malformed values (T-641 A2)", async () => {
    answer = () => Response.json({
      vault: "novel", for: "Our book", main: false, shared: true,
      skills: { state: "followed", rev: "a".repeat(64), followed_rev: "a".repeat(64), count: 2, at: "2026-12-09T18:40:00Z" },
    });
    expect(await readWords(rec("novel"))).toEqual({
      for: "Our book", main: false, shared: true,
      skills: { state: "followed", rev: "a".repeat(64), followed_rev: "a".repeat(64), count: 2, at: "2026-12-09T18:40:00Z" },
    });

    answer = () => Response.json({
      vault: "novel", for: null, main: false, shared: true,
      skills: { state: "changed", rev: "b".repeat(64), followed_rev: "a".repeat(64), count: 1 },
    });
    expect(await readWords(rec("novel"))).toEqual({
      for: null, main: false, shared: true,
      skills: { state: "changed", rev: "b".repeat(64), followed_rev: "a".repeat(64), count: 1 },
    });

    // owner or older door: omits skills; invalid state is ignored cleanly
    answer = () => Response.json({ vault: "novel", for: null, main: false, shared: true, skills: { state: "bogus" } });
    expect(await readWords(rec("novel"))).toEqual({ for: null, main: false, shared: true });
  });

  it("a door from before this keeps none: nothing is shown, and nothing is thrown", async () => {
    answer = () => new Response("not found", { status: 404 });
    expect(await readWords(rec("ari"))).toBeNull();
    expect(await sayLine(rec("ari"), "x")).toBeNull();
    answer = () => { throw new TypeError("offline"); };
    expect(await readWords(rec("ari"))).toBeNull();
  });

  it("says the line, clears it with an empty one, and shows the door's own refusal", async () => {
    await sayLine(rec("family"), "The household: shopping, chores");
    await sayLine(rec("family"), "   ");
    expect(calls.map((c) => c.body)).toEqual([{ for: "The household: shopping, chores" }, { for: null }]);
    expect(calls[0]!.method).toBe("PUT");
    answer = () => Response.json({ error: "insufficient_scope", message: "this needs your own sign-in for the vault" }, { status: 403 });
    await expect(sayLine(rec("family"), "x")).rejects.toThrow("this needs your own sign-in for the vault");
  });

  it("tells the main vault's door once for this device, again at each choice, and never asks a door that refused twice", async () => {
    localStorage.clear();
    tellMain(rec("one"));
    tellMain(rec("one"));
    await new Promise((r) => setTimeout(r, 0));
    const puts = () => calls.filter((c) => c.method === "PUT");
    expect(puts()).toEqual([expect.objectContaining({ url: "https://hub.example/account/vaults/one/brief", body: { main: true } })]);
    // kept on the device: a later session says nothing more for the same vault
    expect(localStorage.getItem("parachute.main.told.v1")).toBe(rec("one").key);
    // the person chooses: told again, whatever was kept
    tellMain(rec("one"), true);
    expect(puts()).toHaveLength(2);
    // a door that refuses (the vault is shared) is settled: every later call in Vault sends nothing
    answer = () => Response.json({ error: "shared_vault", message: "shared" }, { status: 409 });
    for (let i = 0; i < 5; i++) tellMain(rec("two"));
    await new Promise((r) => setTimeout(r, 0));
    for (let i = 0; i < 5; i++) tellMain(rec("two"));
    expect(calls.filter((c) => c.url.includes("/two/"))).toHaveLength(1);
    expect(localStorage.getItem("parachute.main.told.v1")).toBe(rec("two").key);
    // offline: one try this session, nothing kept, so the next session asks again
    answer = () => { throw new TypeError("offline"); };
    for (let i = 0; i < 3; i++) tellMain(rec("three"));
    await new Promise((r) => setTimeout(r, 0));
    expect(calls.filter((c) => c.url.includes("/three/"))).toHaveLength(1);
    expect(localStorage.getItem("parachute.main.told.v1")).toBe(rec("two").key);
    // a sign-in that ran out is not a refusal: nothing is kept, so the next session asks again
    answer = () => Response.json({ error: "invalid_token" }, { status: 401 });
    tellMain(rec("four"));
    await new Promise((r) => setTimeout(r, 0));
    expect(localStorage.getItem("parachute.main.told.v1")).toBe(rec("two").key);
    tellMain(null);
  });
});
