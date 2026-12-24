// A renewal that lands while a vault is being signed out of: the hub has retired the token the sign-out began with, and
// revoking a retired token ends nothing there, so the newest one is the one to revoke.
import { beforeEach, expect, it, vi } from "vitest";
import { registerVaultForgetter } from "./forget";
import { signOutVault } from "./signOut";
import { findVault, listVaults, removeVault, saveVault, updateVault } from "./store";

beforeEach(() => { localStorage.clear(); for (const v of listVaults()) removeVault(v.key); });

const rec = { issuer: "https://hub.example", vault: "home", tokenEndpoint: "https://hub.example/oauth/token", revocationEndpoint: "https://hub.example/oauth/revoke", clientId: "c", accessToken: "a0", refreshToken: "r0", scope: "", addedAt: "" };
const revokedAt = (hub: { mock: { calls: [string, RequestInit][] } }) => hub.mock.calls.filter(([url]) => String(url).endsWith("/oauth/revoke")).map(([, init]) => new URLSearchParams(String(init.body)).get("token"));

it("revokes the token a renewal brought during the sign-out", async () => {
  const home = saveVault(rec);
  let renewed = false;
  registerVaultForgetter("test-renewal", (scope) => { if (!renewed) updateVault(scope.vaultKey, { accessToken: "a1", refreshToken: "r1" }); renewed = true; });
  const hub = vi.fn(async (_url: string, _init: RequestInit) => new Response("{}"));
  await signOutVault(home, { fetch: hub as unknown as typeof fetch });
  expect(revokedAt(hub)).toEqual(["r1"]);
  expect(findVault(home.key)).toBeNull();
});

it("revokes one that lands while the hub answers, too", async () => {
  const home = saveVault(rec);
  let late = true;
  const hub = vi.fn(async (_url: string, _init: RequestInit) => {
    if (late) updateVault(home.key, { accessToken: "a2", refreshToken: "r2" });
    late = false;
    return new Response("{}");
  });
  await signOutVault(home, { fetch: hub as unknown as typeof fetch });
  expect(revokedAt(hub)).toContain("r2");
});
