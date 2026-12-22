// Signing out of a vault in the app on a device (T-679 audit P0-4): the native wipe is told the vault's key, so it
// takes every applet file noted for that vault (src-tauri/src/subjects.rs) even when the vault's applet list never
// loaded (a cold, offline start), with another vault still signed in here.
import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: { cmd: string; args: Record<string, unknown> }[] = [];
vi.mock("@tauri-apps/api/core", () => ({ invoke: async (cmd: string, args: Record<string, unknown> = {}) => { calls.push({ cmd, args }); return null; } }));
vi.mock("./oauth", async (orig) => ({ ...(await orig<typeof import("./oauth")>()), inShell: () => true }));

import { buildForgetScope } from "./signOut";
import { runVaultForgetters } from "./forget";
import { listVaults, removeVault, saveVault } from "./store";

const rec = (vault: string) => ({ issuer: "https://hub.example", vault, tokenEndpoint: "https://hub.example/oauth/token", clientId: "c", accessToken: "t", refreshToken: "r", scope: "", addedAt: "" });

beforeEach(() => { calls.length = 0; localStorage.clear(); for (const v of listVaults()) removeVault(v.key); });

describe("the native wipe on sign-out", () => {
  it("names the vault, so its applets' files go though its applet list never loaded", async () => {
    const home = saveVault(rec("home"));
    saveVault(rec("work"));
    const scope = buildForgetScope(home.key);
    // nothing of the vault's applets was read this run: no tokens to name
    expect(scope.tokens).toEqual([]);
    await runVaultForgetters(scope, ["native-hub"]);
    const forget = calls.find((c) => c.cmd === "forget_hub");
    expect(forget?.args).toMatchObject({ origin: "https://hub.example", vault: home.key, lastOnDevice: false, wholeHub: false });
  });
});
