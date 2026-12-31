// The app on a device: the vaults' sign-in tokens are in its key store (src-tauri/src/vault_tokens.rs), not in the
// app's own storage. The native side is played by a map with the commands' own behaviour; everything else is real.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Tokens = { accessToken: string; refreshToken?: string };
const keyStore = { kept: {} as Record<string, Tokens>, down: false, calls: [] as string[], hold: null as Promise<void> | null };
const invoke = async (cmd: string, args: Record<string, unknown> = {}) => {
  if (!cmd.startsWith("vault_tokens_")) return /_(list|keys)$/.test(cmd) ? [] : null; // nothing else kept here
  keyStore.calls.push(cmd);
  if (keyStore.hold) await keyStore.hold;
  if (keyStore.down) throw "This computer's keyring couldn't be read";
  if (cmd === "vault_tokens_get") return structuredClone(keyStore.kept);
  if (cmd === "vault_tokens_put") { Object.assign(keyStore.kept, structuredClone(args.tokens)); return null; }
  delete keyStore.kept[args.slot as string];
  return null;
};

import { _restartTokensForTest, findVault, listVaults, openTokens, saveVault, tokensKept, tokensToRead, updateVault, VAULTS_KEY } from "./store";
import { lastRefreshFailure, refreshOnce } from "./client";
import { pendingClears, registerVaultForgetter, retryClearVault, signOutVault, _resetPendingClearsForTest } from "./signOut";

const HUB = "https://hub.example";
const rec = (vault: string, t = "t", issuer = HUB) => ({ issuer, vault, tokenEndpoint: `${issuer}/oauth/token`, revocationEndpoint: `${issuer}/oauth/revoke`, clientId: "c", accessToken: `${t}-access`, refreshToken: `${t}-refresh`, scope: `vault:${vault}:write`, addedAt: "" });
const raw = () => localStorage.getItem(VAULTS_KEY) ?? "";
/** What an earlier version of the app left: whole records, tokens and all. */
const before = (...recs: ReturnType<typeof rec>[]) => localStorage.setItem(VAULTS_KEY, JSON.stringify(recs.map((r) => ({ ...r, key: r.vault }))));
const restart = async () => { await tokensKept(); _restartTokensForTest(); await openTokens(); await tokensKept(); };
const onDevice = (yes: boolean) => { if (yes) (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = { invoke }; else delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__; };

beforeEach(() => {
  localStorage.clear(); _restartTokensForTest(); _resetPendingClearsForTest();
  Object.assign(keyStore, { kept: {}, down: false, calls: [], hold: null });
  onDevice(true);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => { onDevice(false); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("moving an earlier version's tokens", () => {
  it("takes them out of the app's storage once the key store has them, and the next start reads them back", async () => {
    before(rec("home", "h"), rec("work", "w"));
    await restart();
    expect(keyStore.kept).toEqual({ [`${HUB} home`]: { accessToken: "h-access", refreshToken: "h-refresh" }, [`${HUB} work`]: { accessToken: "w-access", refreshToken: "w-refresh" } });
    expect(raw()).not.toMatch(/-access|-refresh/);
    expect(findVault("home")).toMatchObject(rec("home", "h"));
    await restart();
    expect(listVaults().map((r) => [r.key, r.accessToken, r.refreshToken])).toEqual([["home", "h-access", "h-refresh"], ["work", "w-access", "w-refresh"]]);
  });

  it("keeps a legacy record's migration in memory without falling back to plaintext for renewals, and retries on a later write", async () => {
    before(rec("home", "h"));
    keyStore.down = true;
    await restart();
    expect(findVault("home")).toMatchObject({ accessToken: "h-access", refreshToken: "h-refresh" });
    expect(raw()).toContain("h-refresh"); // pre-existing legacy record left untouched on failed startup migration
    // a renewal meanwhile stays in memory only: NEVER written to plaintext localStorage
    updateVault("home", { accessToken: "h2-access", refreshToken: "h2-refresh" });
    await tokensKept();
    expect(findVault("home")).toMatchObject({ accessToken: "h2-access", refreshToken: "h2-refresh" });
    expect(raw()).not.toContain("h2-access");
    expect(raw()).not.toContain("h2-refresh");
    // once the key store recovers, the next write retries the unsaved renewal
    keyStore.down = false;
    updateVault("home", { accessToken: "h2-access", refreshToken: "h2-refresh" });
    await tokensKept();
    expect(raw()).not.toMatch(/-access|-refresh/);
    expect(keyStore.kept[`${HUB} home`]).toEqual({ accessToken: "h2-access", refreshToken: "h2-refresh" });
    await restart();
    expect(findVault("home")).toMatchObject({ accessToken: "h2-access", refreshToken: "h2-refresh" });
  });

  it("keeps the renewal that lands while the old tokens are on their way", async () => {
    before(rec("home", "h"));
    let go = () => {};
    keyStore.hold = new Promise((r) => { go = r; });
    await openTokens();
    updateVault("home", { accessToken: "h2-access", refreshToken: "h2-refresh" });
    expect(raw()).not.toContain("h2-refresh"); // stays in memory only, never plaintext localStorage
    expect(findVault("home")?.refreshToken).toBe("h2-refresh");
    go();
    await tokensKept();
    expect(keyStore.kept[`${HUB} home`]?.refreshToken).toBe("h2-refresh");
    expect(raw()).not.toMatch(/-access|-refresh/);
    expect(findVault("home")?.accessToken).toBe("h2-access");
  });
});

describe("a sign-in kept in the key store", () => {
  it("never puts a new sign-in or a renewal in the app's storage", async () => {
    const written: string[] = [];
    const set = localStorage.setItem.bind(localStorage);
    vi.spyOn(localStorage, "setItem").mockImplementation((k, v) => { written.push(v); set(k, v); });
    saveVault(rec("home", "h"));
    expect(findVault("home")?.accessToken).toBe("h-access");
    await tokensKept();
    updateVault("home", { accessToken: "h2-access", refreshToken: "h2-refresh", expiresAt: 5 });
    await tokensKept();
    expect(written.length).toBeGreaterThan(1);
    expect(written.join()).not.toMatch(/-access|-refresh/);
    await restart();
    expect(findVault("home")).toMatchObject({ accessToken: "h2-access", refreshToken: "h2-refresh", expiresAt: 5 });
  });

  it("keeps renewed tokens in memory only when the key store refuses, never falling back to plaintext localStorage, and retries on the next write", async () => {
    saveVault(rec("home", "h"));
    await tokensKept();
    keyStore.down = true;
    updateVault("home", { accessToken: "h2-access", refreshToken: "h2-refresh" });
    await tokensKept();
    expect(findVault("home")).toMatchObject({ accessToken: "h2-access", refreshToken: "h2-refresh" });
    expect(raw()).not.toMatch(/-access|-refresh/);
    // a later write retries the failed renewal once the key store works again
    keyStore.down = false;
    saveVault(rec("work", "w"));
    await tokensKept();
    expect(keyStore.kept[`${HUB} home`]?.refreshToken).toBe("h2-refresh");
    expect(keyStore.kept[`${HUB} work`]?.refreshToken).toBe("w-refresh");
    await restart();
    expect(findVault("home")?.refreshToken).toBe("h2-refresh");
    expect(raw()).not.toMatch(/-access|-refresh/);
  });

  it("keeps tokens in memory only when a keyring that locked doesn't answer, never writing plaintext localStorage, and a sign-out then says what may be left", async () => {
    saveVault(rec("home", "h"));
    await tokensKept();
    vi.useFakeTimers();
    try {
      keyStore.hold = new Promise(() => {});
      updateVault("home", { accessToken: "h2-access", refreshToken: "h2-refresh" });
      expect(raw()).not.toContain("h2-refresh");
      await vi.advanceTimersByTimeAsync(5000);
      await tokensKept();
      expect(findVault("home")?.refreshToken).toBe("h2-refresh");
      expect(raw()).not.toMatch(/-access|-refresh/);
      vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
      const out = signOutVault(findVault("home")!);
      await vi.advanceTimersByTimeAsync(20_000);
      expect((await out).errors.map((e) => e.name)).toEqual(["sign-in-tokens"]);
    } finally { vi.useRealTimers(); }
  });

  it("saveVaultKept fails visibly when the key store refuses or times out, writes nothing to localStorage, and keeps any prior record untouched", async () => {
    const store = await import("./store");
    const saveVaultKept = (store as Record<string, unknown>).saveVaultKept as (r: ReturnType<typeof rec>) => Promise<unknown>;
    expect(typeof saveVaultKept).toBe("function");
    keyStore.down = true;
    await expect(saveVaultKept(rec("home", "h"))).rejects.toThrow(/key store/i);
    expect(listVaults()).toEqual([]);
    expect(raw()).toBe("");
    // succeeds when key store works
    keyStore.down = false;
    await expect(saveVaultKept(rec("home", "h"))).resolves.toMatchObject({ key: "home", accessToken: "h-access", inKeyStore: true });
    expect(raw()).not.toMatch(/-access|-refresh/);
    // re-sign-in timeout leaves prior record intact and writes no plaintext tokens
    vi.useFakeTimers();
    try {
      keyStore.hold = new Promise(() => {});
      const p = saveVaultKept(rec("home", "h2"));
      const check = expect(p).rejects.toThrow(/didn't answer/i);
      await vi.advanceTimersByTimeAsync(5000);
      await check;
      expect(findVault("home")?.accessToken).toBe("h-access");
      expect(raw()).not.toMatch(/-access|-refresh/);
    } finally { vi.useRealTimers(); }
  });

  it("stays listed, changed in nothing, while the key store can't be read; one it has lost asks to sign in again", async () => {
    saveVault(rec("home", "h"));
    await tokensKept();
    const was = raw();
    keyStore.down = true;
    _restartTokensForTest();
    expect(tokensToRead()).toBe(true);
    await expect(openTokens()).rejects.toBeTruthy();
    expect(findVault("home")).toMatchObject({ key: "home", accessToken: "" });
    expect(raw()).toBe(was);
    keyStore.down = false;
    await openTokens();
    expect(findVault("home")?.refreshToken).toBe("h-refresh");
    keyStore.kept = {};
    await restart();
    expect(await refreshOnce("home")).toBeNull();
    expect(lastRefreshFailure("home")).toBe("refused");
    expect(listVaults()).toHaveLength(1);
    // and signing in again is an ordinary sign-in
    saveVault(rec("home", "again"));
    await restart();
    expect(findVault("home")?.accessToken).toBe("again-access");
  });
});

describe("signing out", () => {
  const hub = () => { const bodies: string[] = []; vi.stubGlobal("fetch", vi.fn(async (_u: unknown, init?: RequestInit) => { if (init?.body) bodies.push(String(init.body)); return new Response("{}", { status: 200, headers: { "content-type": "application/json" } }); })); return bodies; };

  it("takes the vault's tokens from the key store, ends them at the hub, and leaves another vault's", async () => {
    saveVault(rec("home", "h")); saveVault(rec("work", "w"));
    await tokensKept();
    const bodies = hub();
    expect((await signOutVault(findVault("home")!)).errors.map((e) => `${e.name}: ${e.message}`)).toEqual([]);
    expect(Object.keys(keyStore.kept)).toEqual([`${HUB} work`]);
    expect(bodies.join()).toContain("h-refresh");
    expect(listVaults().map((r) => r.key)).toEqual(["work"]);
  });

  it("isn't undone by a renewal that lands while it runs", async () => {
    saveVault(rec("home", "h"));
    await tokensKept();
    vi.stubGlobal("fetch", vi.fn(async (u: unknown) => {
      if (String(u).endsWith("/oauth/revoke")) updateVault("home", { accessToken: "late-access", refreshToken: "late-refresh" });
      return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
    }));
    await signOutVault(findVault("home")!);
    await tokensKept();
    expect(keyStore.kept).toEqual({});
    expect(raw()).not.toContain("late");
  });

  it("says so when the key store wouldn't let them go, and Clear again takes them", async () => {
    saveVault(rec("home", "h"));
    await tokensKept();
    hub();
    keyStore.down = true;
    expect((await signOutVault(findVault("home")!)).ok).toBe(false);
    expect(listVaults()).toEqual([]);
    expect(pendingClears()[0]).toMatchObject({ failed: ["sign-in-tokens"], errors: ["The sign-in couldn't be removed from this device's key store."] });
    keyStore.down = false;
    expect((await retryClearVault("home", HUB))?.ok).toBe(true);
    expect(keyStore.kept).toEqual({});
  });

  it("clears a leftover by its hub: never the new sign-in to it, and still when another hub's vault took its key", async () => {
    hub();
    const B = "https://other.example";
    const leave = async (key: string) => { await tokensKept(); keyStore.down = true; await signOutVault(findVault(key)!); keyStore.down = false; };
    // A's home goes with its tokens left, B's home takes the key: A's are still listed, and go alone
    saveVault(rec("home", "a"));
    await leave("home");
    _restartTokensForTest();
    saveVault(rec("home", "b", B));
    await tokensKept();
    expect(pendingClears()).toHaveLength(1);
    // signing out of B's leaves A's listed
    await signOutVault(findVault("home")!);
    expect(pendingClears().map((p) => p.origin)).toEqual([HUB]);
    saveVault(rec("home", "b", B));
    await tokensKept();
    await retryClearVault("home", HUB);
    expect(Object.keys(keyStore.kept)).toEqual([`${B} home`]);
    expect(pendingClears()).toEqual([]);
    // A's home under the longer key, left; then signed in again under the short one
    saveVault(rec("home", "a"));
    await leave("home@hub.example");
    _restartTokensForTest();
    await openTokens();
    await signOutVault(findVault("home")!);
    saveVault(rec("home", "a2"));
    await tokensKept();
    await retryClearVault("home@hub.example", HUB);
    expect(keyStore.kept[`${HUB} home`]?.refreshToken).toBe("a2-refresh");
  });

  it("clears the row pressed, when two hubs' vaults left theirs under one key", async () => {
    hub();
    const B = "https://other.example";
    for (const [who, on] of [["a", HUB], ["b", B]] as const) {
      saveVault(rec("home", who, on));
      await tokensKept();
      keyStore.down = true;
      await signOutVault(findVault("home")!);
      keyStore.down = false;
      _restartTokensForTest();
      await openTokens();
    }
    expect(pendingClears().map((p) => p.origin)).toEqual([HUB, B]);
    expect((await retryClearVault("home", B))?.ok).toBe(true);
    expect(Object.keys(keyStore.kept)).toEqual([`${HUB} home`]);
    expect(pendingClears().map((p) => p.origin)).toEqual([HUB]);
  });

  it("never clears under a key what another hub's vault left there since", async () => {
    hub();
    const cleared: string[] = [];
    let fail = true;
    const off = registerVaultForgetter("by-key", (scope) => { if (fail) throw new Error("no"); cleared.push(scope.origin); });
    try {
      saveVault(rec("home", "a"));
      await tokensKept();
      keyStore.down = true;
      await signOutVault(findVault("home")!);
      keyStore.down = false;
      fail = false;
      expect(pendingClears()[0]!.failed.sort()).toEqual(["by-key", "sign-in-tokens"]);
      _restartTokensForTest();
      await openTokens();
      saveVault(rec("home", "b", "https://other.example"));
      await tokensKept();
      await signOutVault(findVault("home")!);
      cleared.length = 0;
      expect(pendingClears()).toMatchObject([{ origin: HUB, failed: ["sign-in-tokens"], errors: ["The sign-in couldn't be removed from this device's key store."] }]);
      await retryClearVault("home", HUB);
      expect(cleared).toEqual([]);
      expect(keyStore.kept).toEqual({});
      expect(pendingClears()).toEqual([]);
    } finally { off(); }
  });

  it("never writes tokens to localStorage on a computer with no keyring, and signs out cleanly", async () => {
    keyStore.down = true;
    saveVault(rec("home", "h"));
    await tokensKept();
    expect(findVault("home")?.refreshToken).toBe("h-refresh");
    expect(raw()).not.toMatch(/-access|-refresh/);
    hub();
    expect((await signOutVault(findVault("home")!)).ok).toBe(true);
    expect(raw()).toBe("");
  });

  it("never hands one hub's tokens to another hub's vault of the same name", async () => {
    saveVault(rec("home", "a"));
    await tokensKept();
    hub();
    keyStore.down = true;
    await signOutVault(findVault("home")!);
    // the same key, another hub; the app closed before its tokens were kept
    localStorage.setItem(VAULTS_KEY, JSON.stringify([{ ...rec("home", "b", "https://other.example"), key: "home", accessToken: undefined, refreshToken: undefined }]));
    keyStore.down = false;
    await restart();
    expect(findVault("home")?.accessToken).toBe("");
  });
});

describe("in a browser", () => {
  it("keeps the tokens with the record, as before, and asks no key store", async () => {
    onDevice(false);
    before(rec("home", "h"));
    await restart();
    saveVault(rec("work", "w"));
    updateVault("home", { accessToken: "h2-access", refreshToken: "h2-refresh" });
    await tokensKept();
    expect(JSON.parse(raw())).toEqual([{ ...rec("home", "h2"), key: "home" }, { ...rec("work", "w"), key: "work" }]);
    // a record with no token is no sign-in there
    localStorage.setItem(VAULTS_KEY, JSON.stringify([{ ...rec("home"), key: "home", accessToken: undefined }]));
    expect(listVaults()).toEqual([]);
    expect(keyStore.calls).toEqual([]);
  });
});
