// signMain (T-625): writes MAIN_SUBJECT only to home / own unshared writable vaults, never spamming shared vaults.
// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools/pure";
import type { VaultRecord } from "../vault/store";

const sk = generateSecretKey();
const pk = getPublicKey(sk);

const mkVault = (key: string, vault: string, scope = `vault:${vault}:write`): VaultRecord => ({
  key,
  issuer: "https://hub.example",
  vault,
  tokenEndpoint: "https://hub.example/token",
  clientId: "cid",
  accessToken: "tok",
  scope,
  addedAt: "2026-12-01T00:00:00Z",
});

const vaultsList: VaultRecord[] = [
  mkVault("home", "home"),
  mkVault("notes", "notes"),
  mkVault("shared-by-me", "shared-by-me"),
  mkVault("shared-with-me", "shared-with-me"),
  mkVault("theirs", "theirs"),
  mkVault("readonly", "readonly", "vault:readonly:read"),
  // a door that says no words (before core 0.9's): kept there, as in 0.9.0
  mkVault("quiet", "quiet"),
];

const wroteTo: string[] = [];

vi.mock("../services/native", () => ({
  nativeNow: async () => ({
    keyring: async () => ({ everyday: pk }),
    approvalSign: async (content: string, d: string) =>
      finalizeEvent({ kind: 30479, created_at: Math.floor(Date.now() / 1000), tags: [["d", d]], content }, sk),
  }),
}));
vi.mock("../vault/store", () => ({
  listVaults: () => vaultsList,
  originOf: (issuer: string) => new URL(issuer).origin,
}));
vi.mock("../vault/whose", () => ({
  isMine: (v: VaultRecord) => v.vault !== "theirs",
}));
vi.mock("../vault/newVaults", () => ({
  sharedOn: () => [{ name: "shared-with-me", level: "write", may: "write" }],
}));
vi.mock("../vault/words", () => ({
  readWords: async (v: VaultRecord) =>
    v.vault === "quiet" ? null
    : v.vault === "shared-by-me"
      ? { for: null, main: false, shared: true }
      : { for: null, main: v.vault === "home", shared: false },
}));
vi.mock("../vault/client", () => ({
  clientFor: (v: VaultRecord) => ({
    queryNotes: async () => [],
    createNote: async () => { wroteTo.push(v.vault); return { id: `id-${v.vault}` }; },
    updateNote: async () => { wroteTo.push(v.vault); return { id: `id-${v.vault}` }; },
  }),
  keptClientFor: () => ({ queryNotes: async () => [] }),
}));
vi.mock("../shell/frameSource", () => ({ homeVault: () => vaultsList[0] }));
vi.mock("./carriedStore", () => ({ withdrawCarried: async () => {} }));

import { forgetOwnKey, signMain } from "./approvalStore";

describe("signMain does not spam MAIN_SUBJECT into shared vaults (T-625)", () => {
  beforeEach(() => {
    localStorage.clear();
    wroteTo.length = 0;
    forgetOwnKey();
  });

  it("writes MAIN_SUBJECT only to own unshared writable vaults", async () => {
    const count = await signMain(vaultsList[0]);
    expect(count).toBe(3);
    expect(wroteTo.sort()).toEqual(["home", "notes", "quiet"]);
    expect(wroteTo).not.toContain("shared-by-me");
    expect(wroteTo).not.toContain("shared-with-me");
    expect(wroteTo).not.toContain("theirs");
    expect(wroteTo).not.toContain("readonly");

  });

  it("always keeps it in the main vault chosen, even one other people share, so a new device finds it", async () => {
    const count = await signMain(vaultsList[2]);
    expect(wroteTo.sort()).toEqual(["home", "notes", "quiet", "shared-by-me"]);
    expect(count).toBe(4);
  });
});
