// P0-2: In the native shell, Cloud shared vaults set open: null, browserOnly: true, and point page at Cloud's front door
// so Vault offers "Opens in your browser for now" + an Open in browser button instead of failing with invalid_scope.
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openOtherVault, otherVaults } from "./vaultList";
import { heldVaults } from "./vaultsDeps";
import { noteListed, resetNewVaults } from "../vault/newVaults";
import { saveVault } from "../vault/store";
import { forgetWhoseCache, setWhose } from "../vault/whose";

const CLOUD_HUB = "https://cloud.parachute.computer";
const FRONT = "https://my.parachute.computer";

function seedCloudWithShared() {
  const mine = saveVault({
    issuer: CLOUD_HUB,
    vault: "home",
    tokenEndpoint: `${CLOUD_HUB}/oauth/token`,
    clientId: "c1",
    accessToken: "t1",
    scope: "vault:home:read vault:home:write",
    addedAt: "2026-12-07T00:00:00Z",
    door: "cloud",
  });
  setWhose(mine, "mine");
  noteListed(CLOUD_HUB, ["home"], {
    shared: [{ name: "recipes", level: "read", may: "read" }],
    elsewhere: [],
    front: FRONT,
  });
}

beforeEach(() => {
  localStorage.clear();
  forgetWhoseCache();
  resetNewVaults();
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});
afterEach(() => {
  localStorage.clear();
  forgetWhoseCache();
  resetNewVaults();
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});

describe("vaultList in native shell (P0-2)", () => {
  it("marks Cloud shared vaults browserOnly with open: null and front door URL in the native shell", async () => {
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    seedCloudWithShared();

    const list = otherVaults(new Set());
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      name: "recipes",
      mine: false,
      may: "read",
      browserOnly: true,
      page: FRONT,
    });
    await expect(openOtherVault(list[0].ref, "/")).rejects.toThrow(/browser for now/i);
  });

  it("keeps Cloud shared vaults openable in a regular browser", () => {
    seedCloudWithShared();

    const list = otherVaults(new Set());
    expect(list).toHaveLength(1);
    expect(list[0].browserOnly).toBeFalsy();
  });

  it("heldVaults defaults may to 'read' on a Cloud shared vault held for reading before shared listing loads (P1-6)", () => {
    const shared = saveVault({
      issuer: CLOUD_HUB,
      vault: "recipes",
      tokenEndpoint: `${CLOUD_HUB}/oauth/token`,
      clientId: "c1",
      accessToken: "t1",
      scope: "vault:recipes:read",
      addedAt: "2026-12-07T00:00:00Z",
      door: "cloud",
    });
    setWhose(shared, "theirs");

    const list = heldVaults();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: "recipes", mine: false, cloud: true, level: "read", may: "read" });
  });

  it("heldVaults includes aiPage for a Cloud shared vault even when toWrite is false (T-641 A2 working rules review)", () => {
    const shared = saveVault({
      issuer: CLOUD_HUB,
      vault: "novel",
      tokenEndpoint: `${CLOUD_HUB}/oauth/token`,
      clientId: "c1",
      accessToken: "t1",
      scope: "vault:novel:read vault:novel:write",
      addedAt: "2026-12-09T00:00:00Z",
      door: "cloud",
    });
    setWhose(shared, "theirs");
    noteListed(CLOUD_HUB, [], { shared: [{ name: "novel", level: "write", may: "write" }], elsewhere: [], front: FRONT });

    const list = heldVaults(undefined, new Set());
    expect(list[0]?.aiPage).toBe(`${FRONT}/account/shared-vault?vault=novel`);
  });

  it("keeps door: 'personal' out of browserOnly / browserInvite and names the hub by its issuer, as every other list does", () => {
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    const personalIssuer = "https://id.me.example";
    const personalPublic = "https://notes.me.example";
    const mine = saveVault({
      issuer: personalIssuer,
      publicOrigin: personalPublic,
      vault: "home",
      tokenEndpoint: `${personalIssuer}/oauth/token`,
      clientId: "c1",
      accessToken: "t1",
      scope: "vault:home:read vault:home:write",
      addedAt: "2026-12-07T00:00:00Z",
      door: "personal",
    });
    setWhose(mine, "mine");
    noteListed(personalIssuer, ["home"], {
      shared: [{ name: "recipes", level: "read", may: "read" }],
      elsewhere: [],
      front: personalPublic,
    });

    const held = heldVaults(undefined, new Set());
    expect(held[0]).toMatchObject({
      name: "home",
      // one host per hub, as hubs() and otherVaults name it: the issuer's
      host: "id.me.example",
      ref: `${personalIssuer} home`,
      cloud: false,
    });
    expect(held[0]?.browserInvite).toBeUndefined();

    const others = otherVaults(new Set());
    expect(others).toHaveLength(1);
    expect(others[0]).toMatchObject({ name: "recipes", mine: false, may: "read" });
    expect(others[0]?.browserOnly).toBeFalsy();
  });
});
