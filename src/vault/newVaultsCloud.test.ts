// A vault made elsewhere on Parachute Cloud (T-476): asked with the sign-in the app holds for one of the person's vaults
// there (Cloud's /account/vaults/<vault>/listing), opened as theirs only on Parachute Cloud itself (a hub that only
// calls itself "cloud" can't make a vault the person's), and a listing that says the same again tells nobody.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newVaultsOn, noteListed, opensAs, relistVaults, resetNewVaults, sharedOn, subscribeNewVaults } from "./newVaults";
import { CLOUD } from "./parachute";
import { saveVault } from "./store";
import { setWhose } from "./whose";

const FAKE = "https://claims-cloud.example";
const hold = (issuer: string, vault: string) => saveVault({ issuer, vault, tokenEndpoint: `${issuer}/oauth/token`, clientId: "c", accessToken: `t-${vault}`, scope: `vault:${vault}:write`, addedAt: "2026-12-01T00:00:00Z", door: "cloud" });
let calls: { url: string; auth: string | null }[] = [];

beforeEach(() => {
  localStorage.clear();
  resetNewVaults();
  calls = [];
  // Cloud's listing (the network is the one thing faked): the account's own vaults, and one shared with them
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, auth: new Headers(init?.headers).get("authorization") });
    if (url.endsWith("/listing")) return new Response(JSON.stringify({ vaults: [{ name: "ari" }, { name: "wren-demo" }], shared: [{ name: "family", vault: "family", level: "write" }] }), { status: 200 });
    return new Response("{}", { status: 404 });
  }));
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("a vault made in the Cloud console", () => {
  it("is found with the sign-in held for one of the person's own vaults, and is theirs", async () => {
    hold(CLOUD, "ari");
    setWhose({ issuer: CLOUD, vault: "ari" }, "mine");
    await relistVaults(0);
    expect(calls.map((c) => c.url)).toContain(`${CLOUD}/account/vaults/ari/listing`);
    expect(calls.find((c) => c.url.endsWith("/listing"))?.auth).toBe("Bearer t-ari");
    expect(newVaultsOn(CLOUD)).toEqual(["wren-demo"]);
    expect(opensAs(CLOUD, "wren-demo").whose).toBe("mine");
    expect(sharedOn(CLOUD).map((s) => s.name)).toEqual(["family"]);
  });

  it("on a hub that only calls itself cloud, a vault it lists is not made the person's", async () => {
    hold(FAKE, "ari");
    setWhose({ issuer: FAKE, vault: "ari" }, "mine");
    await relistVaults(0);
    expect(newVaultsOn(FAKE)).toEqual(["wren-demo"]);
    expect(opensAs(FAKE, "wren-demo").whose).toBe("theirs");
  });

  it("an older Cloud without the listing (404) offers nothing, and says nothing", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
    hold(CLOUD, "ari");
    await relistVaults(0);
    expect(newVaultsOn(CLOUD)).toEqual([]);
  });
});

describe("telling the screens", () => {
  it("a listing that says the same again tells nobody", () => {
    const told = vi.fn();
    const off = subscribeNewVaults(told);
    noteListed("https://hub.example", ["a", "b"]);
    expect(told).toHaveBeenCalledTimes(1);
    noteListed("https://hub.example", ["a", "b"]);
    expect(told).toHaveBeenCalledTimes(1);
    noteListed("https://hub.example", ["a", "b", "c"]);
    expect(told).toHaveBeenCalledTimes(2);
    off();
  });
});

describe("asking Cloud again", () => {
  it("a second listing that says the same tells nobody and writes nothing", async () => {
    hold(CLOUD, "ari");
    setWhose({ issuer: CLOUD, vault: "ari" }, "mine");
    const told = vi.fn();
    const off = subscribeNewVaults(told);
    await relistVaults(0);
    const n = told.mock.calls.length;
    const kept = localStorage.getItem("parachute.newvaults.v1");
    await relistVaults(10 * 60_000);
    expect(told.mock.calls.length).toBe(n);
    expect(localStorage.getItem("parachute.newvaults.v1")).toBe(kept);
    off();
  });
});
