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

  it("tells the main vault's door once a session, again at a new choice, and tries again after a failure", async () => {
    tellMain(rec("one"));
    tellMain(rec("one"));
    await Promise.resolve();
    expect(calls.filter((c) => c.method === "PUT")).toEqual([expect.objectContaining({ url: "https://hub.example/account/vaults/one/brief", body: { main: true } })]);
    tellMain(rec("one"), true);
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(2);
    // a door that refuses (the vault is shared) or is offline changes nothing on screen, and is asked again next time
    answer = () => Response.json({ error: "shared_vault", message: "shared" }, { status: 409 });
    tellMain(rec("two"));
    await new Promise((r) => setTimeout(r, 0));
    tellMain(rec("two"));
    expect(calls.filter((c) => c.url.includes("/two/"))).toHaveLength(2);
    tellMain(null);
  });
});
