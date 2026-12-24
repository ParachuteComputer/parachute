// A renewal that lands while a vault is being signed out of: the hub has retired the token the sign-out began with, and
// revoking a retired token ends nothing there, so the newest one is the one to revoke.
import { beforeEach, expect, it, vi } from "vitest";
import { registerVaultForgetter } from "./forget";
import { signOutVault } from "./signOut";
import { findVault, listVaults, removeVault, saveVault, updateVault } from "./store";

beforeEach(() => { localStorage.clear(); for (const v of listVaults()) removeVault(v.key); });

it("revokes the token a renewal brought during the sign-out", async () => {
  const home = saveVault({ issuer: "https://hub.example", vault: "home", tokenEndpoint: "https://hub.example/oauth/token", revocationEndpoint: "https://hub.example/oauth/revoke", clientId: "c", accessToken: "a0", refreshToken: "r0", scope: "", addedAt: "" });
  registerVaultForgetter("test-renewal", (scope) => { updateVault(scope.vaultKey, { accessToken: "a1", refreshToken: "r1" }); });
  const hub = vi.fn(async (_url: string, _init: RequestInit) => new Response("{}"));
  await signOutVault(home, { fetch: hub as unknown as typeof fetch });
  const revoked = hub.mock.calls.filter(([url]) => String(url).endsWith("/oauth/revoke")).map(([, init]) => new URLSearchParams(String(init.body)).get("token"));
  expect(revoked).toEqual(["r1"]);
  expect(findVault(home.key)).toBeNull();
});
