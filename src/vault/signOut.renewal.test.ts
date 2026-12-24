// A renewal that lands while a vault is being signed out of: the hub has retired the token the sign-out began with, and
// revoking a retired token ends nothing there. Whenever it lands, no token of the sign-in is left live at the hub.
import { beforeEach, expect, it } from "vitest";
import { refreshOnce } from "./client";
import { registerVaultForgetter } from "./forget";
import { signOutVault } from "./signOut";
import { findVault, listVaults, removeVault, saveVault } from "./store";

const rec = { issuer: "https://hub.example", vault: "home", tokenEndpoint: "https://hub.example/oauth/token", revocationEndpoint: "https://hub.example/oauth/revoke", clientId: "c", accessToken: "a0", refreshToken: "r0", scope: "", addedAt: "" };

/** A hub that retires a refresh token as it hands out the next, and ignores a revoke of a retired one. */
function hubOf() {
  const hub = {
    live: new Set(["r0"]), n: 0,
    /** awaited before a renewal's answer, or a revoke's, leaves the hub */
    renewing: async () => {}, revoking: async () => {},
    fetch: (async (url: string, init: RequestInit) => {
      const p = new URLSearchParams(String(init.body));
      if (String(url).endsWith("/oauth/revoke")) {
        hub.live.delete(p.get("token")!);
        await hub.revoking();
        return new Response("{}");
      }
      if (!hub.live.delete(p.get("refresh_token")!)) return new Response(`{"error":"invalid_grant"}`, { status: 400 });
      const r = `r${++hub.n}`;
      hub.live.add(r);
      await hub.renewing();
      return new Response(JSON.stringify({ access_token: `a${hub.n}`, refresh_token: r, token_type: "Bearer", expires_in: 900 }), { headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch,
  };
  return hub;
}
let duringWipe: (key: string) => unknown = () => {};
registerVaultForgetter("test-renewal", async (scope) => { await duringWipe(scope.vaultKey); });
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => { localStorage.clear(); for (const v of listVaults()) removeVault(v.key); duringWipe = () => {}; });

it("one that lands during the wipe", async () => {
  const home = saveVault(rec), hub = hubOf();
  duringWipe = (key) => refreshOnce(key, hub.fetch);
  await signOutVault(home, { fetch: hub.fetch });
  expect(hub.n).toBe(1);
  expect([...hub.live]).toEqual([]);
  expect(findVault(home.key)).toBeNull();
});

it("one the hub answers only as the sign-out revokes", async () => {
  const home = saveVault(rec), hub = hubOf();
  let answer = () => {};
  const held = new Promise<void>((r) => { answer = r; });
  hub.renewing = () => held;
  let renewal: Promise<unknown> = Promise.resolve();
  duringWipe = (key) => { renewal = refreshOnce(key, hub.fetch); };
  hub.revoking = async () => { answer(); await settle(); };
  await signOutVault(home, { fetch: hub.fetch });
  await renewal; await settle();
  expect(hub.n).toBe(1);
  expect([...hub.live]).toEqual([]);
  expect(findVault(home.key)).toBeNull();
});

it("none starts once the revoke is on its way", async () => {
  const home = saveVault(rec), hub = hubOf();
  // (were the record still there, each revoke would end a token just renewed, and the last one stay live)
  const take = hub.fetch;
  const late = (async (url: string, init: RequestInit) => {
    if (String(url).endsWith("/oauth/revoke") && hub.n < 3) await refreshOnce(home.key, take);
    return take(url, init);
  }) as unknown as typeof fetch;
  await signOutVault(home, { fetch: late });
  await settle();
  expect(hub.n).toBe(0);
  expect([...hub.live]).toEqual([]);
  expect(findVault(home.key)).toBeNull();
});

it("a hub that never answers the revoke doesn't hold the sign-out", async () => {
  const home = saveVault(rec);
  let asked = false;
  await signOutVault(home, { fetch: (() => { asked = true; return new Promise(() => {}); }) as unknown as typeof fetch });
  expect(asked).toBe(true);
  expect(findVault(home.key)).toBeNull();
}, 2000);
