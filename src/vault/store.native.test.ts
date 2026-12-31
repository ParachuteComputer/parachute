// The app on a device: the vaults' sign-in tokens are in its key store (src-tauri/src/vault_tokens.rs), not in the
// app's own storage. The native side is played by a map with the commands' own behaviour; everything else is real.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Tokens = { accessToken: string; refreshToken?: string };
const keyStore = {
  kept: {} as Record<string, Tokens>,
  down: false,
  putDown: false,
  dropDown: false,
  calls: [] as string[],
  hold: null as Promise<void> | null,
  onPut: null as ((tokens: Record<string, Tokens>) => Promise<void> | void) | null,
};
const invoke = async (cmd: string, args: Record<string, unknown> = {}) => {
  if (!cmd.startsWith("vault_tokens_")) return /_(list|keys)$/.test(cmd) ? [] : null; // nothing else kept here
  keyStore.calls.push(cmd);
  if (cmd === "vault_tokens_get") {
    if (keyStore.hold) await keyStore.hold;
    if (keyStore.down) throw "This computer's keyring couldn't be read";
    return structuredClone(keyStore.kept);
  }
  if (cmd === "vault_tokens_put") {
    const tokens = structuredClone(args.tokens) as Record<string, Tokens>;
    if (keyStore.onPut) await keyStore.onPut(tokens);
    if (keyStore.hold) await keyStore.hold;
    if (keyStore.down || keyStore.putDown) throw "This computer's keyring couldn't be written";
    Object.assign(keyStore.kept, tokens);
    return null;
  }
  if (keyStore.hold) await keyStore.hold;
  if (keyStore.down || keyStore.dropDown) throw "This computer's keyring couldn't be written";
  delete keyStore.kept[args.slot as string];
  return null;
};

import { _restartTokensForTest, ensureTokensKept, findVault, listVaults, openTokens, saveVault, saveVaultKept, tokensKept, tokensToRead, updateVault, VAULTS_KEY } from "./store";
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
  Object.assign(keyStore, { kept: {}, down: false, putDown: false, dropDown: false, calls: [], hold: null, onPut: null });
  onDevice(true);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => { onDevice(false); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("moving an earlier version's tokens", () => {
  it("takes them out of the app's storage once the key store has them, and the next start reads them back", async () => {
    before(rec("home", "h"), rec("work", "w"));
    await restart();
    expect(keyStore.kept).toMatchObject({ [`${HUB} home`]: { accessToken: "h-access", refreshToken: "h-refresh", issuedAt: expect.any(Number) }, [`${HUB} work`]: { accessToken: "w-access", refreshToken: "w-refresh", issuedAt: expect.any(Number) } });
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
    expect(keyStore.kept[`${HUB} home`]).toMatchObject({ accessToken: "h2-access", refreshToken: "h2-refresh", issuedAt: expect.any(Number) });
    await restart();
    expect(findVault("home")).toMatchObject({ accessToken: "h2-access", refreshToken: "h2-refresh" });
  });

  it("keeps the renewal that lands while the old tokens are on their way", async () => {
    before(rec("home", "h"));
    let go = () => {};
    let started = false;
    let first = true;
    keyStore.onPut = () => { if (first) { first = false; started = true; return new Promise<void>((r) => { go = r; }); } };
    await openTokens();
    updateVault("home", { accessToken: "h2-access", refreshToken: "h2-refresh" });
    expect(raw()).not.toContain("h2-refresh"); // stays in memory only, never plaintext localStorage
    expect(findVault("home")?.refreshToken).toBe("h2-refresh");
    await vi.waitFor(() => expect(started).toBe(true));
    go();
    await tokensKept();
    expect(keyStore.kept[`${HUB} home`]?.refreshToken).toBe("h2-refresh");
    expect(raw()).not.toMatch(/-access|-refresh/);
    expect(findVault("home")?.accessToken).toBe("h2-access");
  });

  it("preserves an untouched legacy vault's tokens when migration fails and another write runs (renewal, patch, sign-out)", async () => {
    before(rec("home", "h"), rec("work", "w"));
    keyStore.down = true;
    await restart();
    expect(raw()).toContain("h-refresh");
    expect(raw()).toContain("w-refresh");

    // renew home (must stay in memory, never overwrite disk with h2), patch home metadata, then sign out of home
    updateVault("home", { accessToken: "h2-access", refreshToken: "h2-refresh" });
    await tokensKept();
    expect(findVault("home")).toMatchObject({ accessToken: "h2-access", refreshToken: "h2-refresh" });
    expect(raw()).not.toContain("h2-access");
    expect(raw()).not.toContain("h2-refresh");
    expect(raw()).toContain("w-access");
    expect(raw()).toContain("w-refresh");

    updateVault("home", { url: `${HUB}/vault/home` });
    expect(findVault("home")).toMatchObject({ accessToken: "h2-access", refreshToken: "h2-refresh", url: `${HUB}/vault/home` });
    expect(raw()).toContain("w-access");
    expect(raw()).toContain("w-refresh");

    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
    await signOutVault(findVault("home")!);
    expect(raw()).toContain("w-access");
    expect(raw()).toContain("w-refresh");

    // next start with a working empty keyring: work is still signed in and now migrates cleanly
    keyStore.down = false;
    await restart();
    expect(findVault("work")).toMatchObject({ accessToken: "w-access", refreshToken: "w-refresh", inKeyStore: true });
    expect(keyStore.kept[`${HUB} work`]).toMatchObject({ accessToken: "w-access", refreshToken: "w-refresh", issuedAt: expect.any(Number) });
    expect(raw()).not.toMatch(/-access|-refresh/);
  });

  it("keeps legacy tokens in storage in a mixed list until vault_tokens_put confirms them", async () => {
    keyStore.kept[`${HUB} moved`] = { accessToken: "m-access", refreshToken: "m-refresh" };
    localStorage.setItem(VAULTS_KEY, JSON.stringify([
      { ...rec("moved", "m"), key: "moved", accessToken: undefined, refreshToken: undefined, inKeyStore: true },
      { ...rec("legacy", "l"), key: "legacy" },
    ]));

    // put fails while get succeeds: legacy record must keep its tokens and stay unmarked
    keyStore.putDown = true;
    await restart();
    expect(findVault("moved")).toMatchObject({ accessToken: "m-access", refreshToken: "m-refresh", inKeyStore: true });
    expect(findVault("legacy")).toMatchObject({ accessToken: "l-access", refreshToken: "l-refresh" });
    expect(findVault("legacy")?.inKeyStore).toBeFalsy();
    expect(raw()).toContain("l-access");
    expect(raw()).toContain("l-refresh");

    // put held (not yet confirmed): legacy tokens stay on disk until put finishes
    keyStore.putDown = false;
    let go = () => {};
    let started = false;
    keyStore.onPut = () => { started = true; return new Promise<void>((r) => { go = r; }); };
    _restartTokensForTest();
    await openTokens();
    await vi.waitFor(() => expect(started).toBe(true));
    expect(raw()).toContain("l-access");
    expect(raw()).toContain("l-refresh");
    expect(findVault("legacy")?.inKeyStore).toBeFalsy();
    go();
    await tokensKept();
    expect(raw()).not.toMatch(/-access|-refresh/);
    expect(findVault("legacy")?.inKeyStore).toBe(true);
    expect(keyStore.kept[`${HUB} legacy`]).toMatchObject({ accessToken: "l-access", refreshToken: "l-refresh", issuedAt: expect.any(Number) });
  });

  it("keeps legacy tokens on disk when migration times out, and strips them only if a late put confirms", async () => {
    before(rec("home", "h"));
    vi.useFakeTimers();
    try {
      let release = () => {};
      keyStore.onPut = () => new Promise<void>((r) => { release = r; });
      await openTokens();
      await vi.advanceTimersByTimeAsync(5000);
      await tokensKept();
      expect(raw()).toContain("h-access");
      expect(raw()).toContain("h-refresh");
      expect(findVault("home")?.inKeyStore).toBeFalsy();

      // if the app restarts without the prompt ever finishing, home is still signed in
      const snap = raw();
      _restartTokensForTest();
      localStorage.setItem(VAULTS_KEY, snap);
      expect(tokensToRead()).toBe(true);
      expect(findVault("home")).toMatchObject({ accessToken: "h-access", refreshToken: "h-refresh" });

      // start again and let the timed-out put succeed late: only then are legacy tokens stripped
      keyStore.onPut = (() => {
        let first = true;
        return () => { if (first) { first = false; return new Promise<void>((r) => { release = r; }); } };
      })();
      _restartTokensForTest();
      await openTokens();
      await vi.advanceTimersByTimeAsync(5000);
      await tokensKept();
      expect(raw()).toContain("h-refresh");
      release();
      await vi.waitFor(() => expect(raw()).not.toMatch(/-access|-refresh/));
      await tokensKept();
      expect(keyStore.kept[`${HUB} home`]).toMatchObject({ accessToken: "h-access", refreshToken: "h-refresh", issuedAt: expect.any(Number) });
      expect(findVault("home")?.inKeyStore).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it("adopts newer stamped key store tokens at startup instead of overwriting them with stale legacy tokens", async () => {
    // Previous migration failed/timed out so h1 remained on disk without inKeyStore, then a renewal stamped and put h2 on exit.
    before(rec("home", "h1"));
    (keyStore.kept as Record<string, Tokens & { issuedAt?: number }>)[`${HUB} home`] = { accessToken: "h2-access", refreshToken: "h2-refresh", issuedAt: 2000 };
    const puts: Record<string, Tokens>[] = [];
    keyStore.onPut = (t) => { puts.push(t); };
    await restart();
    expect(puts).toEqual([]);
    expect(keyStore.kept[`${HUB} home`]).toMatchObject({ accessToken: "h2-access", refreshToken: "h2-refresh", issuedAt: 2000 });
    expect(findVault("home")).toMatchObject({ accessToken: "h2-access", refreshToken: "h2-refresh", inKeyStore: true });
    expect(raw()).not.toMatch(/-access|-refresh/);
  });

  it("does not overwrite the key store with stale legacy tokens when reading the key store at startup fails", async () => {
    before(rec("home", "h1"));
    keyStore.kept[`${HUB} home`] = { accessToken: "h2-access", refreshToken: "h2-refresh" };
    const puts: Record<string, Tokens>[] = [];
    keyStore.onPut = (t) => { puts.push(t); };
    keyStore.down = true;
    await restart();
    expect(puts).toEqual([]);
    expect(keyStore.kept[`${HUB} home`]).toEqual({ accessToken: "h2-access", refreshToken: "h2-refresh" });
    expect(raw()).toContain("h1-refresh");
  });

  it("preserves newer disk tokens on upgrade from 8dd69be9 shape (inKeyStore: true, unstamped) until the key store confirms them", async () => {
    // 8dd69be9 kept h2 in localStorage beside inKeyStore: true when a renewal was refused while h1 stayed in the key store.
    localStorage.setItem(VAULTS_KEY, JSON.stringify([{ ...rec("home", "h2"), key: "home", inKeyStore: true }]));
    keyStore.kept[`${HUB} home`] = { accessToken: "h1-access", refreshToken: "h1-refresh" };
    // Failure/timeout first: h2 must stay on disk and in memory, never replaced by retired h1.
    keyStore.putDown = true;
    await restart();
    expect(findVault("home")).toMatchObject({ accessToken: "h2-access", refreshToken: "h2-refresh" });
    expect(raw()).toContain("h2-refresh");
    expect(keyStore.kept[`${HUB} home`]).toEqual({ accessToken: "h1-access", refreshToken: "h1-refresh" });
    // Once the key store accepts writes, h2 is written with an issuedAt stamp and only then stripped from disk.
    keyStore.putDown = false;
    await restart();
    expect(findVault("home")).toMatchObject({ accessToken: "h2-access", refreshToken: "h2-refresh", inKeyStore: true });
    expect(keyStore.kept[`${HUB} home`]).toMatchObject({ accessToken: "h2-access", refreshToken: "h2-refresh", issuedAt: expect.any(Number) });
    expect(raw()).not.toMatch(/-access|-refresh/);
  });

  it("picks the newest stamped pair between disk and key store, and lets stamped beat unstamped", async () => {
    type Stamped = Tokens & { issuedAt?: number };
    const kept = keyStore.kept as Record<string, Stamped>;
    // 1. Disk newer (2000) beats key store older (1000); disk stays until put confirms.
    localStorage.setItem(VAULTS_KEY, JSON.stringify([{ ...rec("home", "h2"), key: "home", inKeyStore: true, issuedAt: 2000 }]));
    kept[`${HUB} home`] = { accessToken: "h1-access", refreshToken: "h1-refresh", issuedAt: 1000 };
    keyStore.putDown = true;
    await restart();
    expect(findVault("home")).toMatchObject({ accessToken: "h2-access", refreshToken: "h2-refresh" });
    expect(raw()).toContain("h2-refresh");
    keyStore.putDown = false;
    await restart();
    expect(kept[`${HUB} home`]).toMatchObject({ accessToken: "h2-access", refreshToken: "h2-refresh", issuedAt: 2000 });
    expect(raw()).not.toMatch(/-access|-refresh/);

    // 2. Key store newer (3000) beats disk older (2000); no put, disk stripped.
    const puts: Record<string, Tokens>[] = [];
    keyStore.onPut = (t) => { puts.push(t); };
    localStorage.setItem(VAULTS_KEY, JSON.stringify([{ ...rec("home", "h2"), key: "home", inKeyStore: true, issuedAt: 2000 }]));
    kept[`${HUB} home`] = { accessToken: "h3-access", refreshToken: "h3-refresh", issuedAt: 3000 };
    await restart();
    expect(puts).toEqual([]);
    expect(findVault("home")).toMatchObject({ accessToken: "h3-access", refreshToken: "h3-refresh", inKeyStore: true });
    expect(raw()).not.toMatch(/-access|-refresh/);

    // 3. Stamped key store (4000) beats unstamped legacy disk; no put, disk stripped.
    localStorage.setItem(VAULTS_KEY, JSON.stringify([{ ...rec("home", "h1"), key: "home" }]));
    kept[`${HUB} home`] = { accessToken: "h4-access", refreshToken: "h4-refresh", issuedAt: 4000 };
    await restart();
    expect(puts).toEqual([]);
    expect(findVault("home")).toMatchObject({ accessToken: "h4-access", refreshToken: "h4-refresh", inKeyStore: true });
    expect(raw()).not.toMatch(/-access|-refresh/);

    // 4. Stamped disk (5000) beats unstamped key store; disk wins and is kept in key store before stripping.
    keyStore.onPut = null;
    localStorage.setItem(VAULTS_KEY, JSON.stringify([{ ...rec("home", "h5"), key: "home", inKeyStore: true, issuedAt: 5000 }]));
    kept[`${HUB} home`] = { accessToken: "h4-access", refreshToken: "h4-refresh" };
    await restart();
    expect(kept[`${HUB} home`]).toMatchObject({ accessToken: "h5-access", refreshToken: "h5-refresh", issuedAt: 5000 });
    expect(raw()).not.toMatch(/-access|-refresh/);
  });

  it("strips an identical disk copy without an extra put once the key store reads back the same pair", async () => {
    before(rec("home", "h1"));
    keyStore.kept[`${HUB} home`] = { accessToken: "h1-access", refreshToken: "h1-refresh" };
    const puts: Record<string, Tokens>[] = [];
    keyStore.onPut = (t) => { puts.push(t); };
    await restart();
    expect(puts).toEqual([]);
    expect(findVault("home")).toMatchObject({ accessToken: "h1-access", refreshToken: "h1-refresh", inKeyStore: true });
    expect(raw()).not.toMatch(/-access|-refresh/);
  });

  it("marks disk records as needing a key-store check at startup so stale disk tokens aren't used while reading", async () => {
    localStorage.setItem(VAULTS_KEY, JSON.stringify([{ ...rec("home", "h1"), key: "home", inKeyStore: true }]));
    (keyStore.kept as Record<string, Tokens & { issuedAt?: number }>)[`${HUB} home`] = { accessToken: "h2-access", refreshToken: "h2-refresh", issuedAt: 2000 };
    expect(tokensToRead()).toBe(true);
    let releaseGet = () => {};
    keyStore.hold = new Promise<void>((r) => { releaseGet = r; });
    vi.useFakeTimers();
    try {
      const opening = openTokens();
      let settled = false;
      void opening.then(() => { settled = true; });
      await vi.advanceTimersByTimeAsync(10_000);
      expect(settled).toBe(false); // no 5s timeout abandoning the check while OpenSignIns waits
      releaseGet();
      await opening;
      await tokensKept();
      expect(findVault("home")).toMatchObject({ accessToken: "h2-access", refreshToken: "h2-refresh", inKeyStore: true });
      expect(raw()).not.toMatch(/-access|-refresh/);
    } finally { vi.useRealTimers(); }
  });

  it("rejects openTokens when a disk record has inKeyStore: true and the key store can't be read", async () => {
    localStorage.setItem(VAULTS_KEY, JSON.stringify([{ ...rec("home", "h1"), key: "home", inKeyStore: true }]));
    keyStore.down = true;
    await expect(openTokens()).rejects.toBeTruthy();
    expect(raw()).toContain("h1-refresh");
    expect(findVault("home")).toMatchObject({ accessToken: "h1-access", refreshToken: "h1-refresh" });
  });
});

describe("a sign-in kept in the key store", () => {
  it("stamps strictly increasing issuedAt across saveVault, saveVaultKept, and updateVault", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(1_700_000_000_000);
      const a = saveVault(rec("home", "h1"));
      await tokensKept();
      const b = await saveVaultKept(rec("home", "h2"));
      updateVault("home", { accessToken: "h3-access", refreshToken: "h3-refresh" });
      await tokensKept();
      const c = findVault("home")!;
      expect(a.issuedAt).toBe(1_700_000_000_000);
      expect(b.issuedAt).toBeGreaterThan(a.issuedAt!);
      expect(c.issuedAt).toBeGreaterThan(b.issuedAt!);
      expect((keyStore.kept[`${HUB} home`] as Tokens & { issuedAt?: number }).issuedAt).toBe(c.issuedAt);
    } finally { vi.useRealTimers(); }
  });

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

  it("restores the prior sign-in when a timed-out re-sign-in put succeeds late, and defers revocation until replaced", async () => {
    await saveVaultKept(rec("home", "h1"));
    vi.useFakeTimers();
    try {
      let release = () => {};
      let first = true;
      keyStore.onPut = () => {
        if (first) { first = false; return new Promise<void>((r) => { release = r; }); }
      };
      const onNotKept = vi.fn();
      const p = saveVaultKept(rec("home", "h2"), undefined, onNotKept);
      const check = expect(p).rejects.toThrow(/didn't answer/i);
      await vi.advanceTimersByTimeAsync(5000);
      await check;
      // timeout must NOT revoke tokens the store may still have saved
      expect(onNotKept).not.toHaveBeenCalled();
      expect(findVault("home")).toMatchObject({ accessToken: "h1-access", refreshToken: "h1-refresh" });

      // user unlocks keyring after 5s: late put writes h2, then compensation restores h1 before revoking h2
      release();
      await vi.waitFor(() => expect(keyStore.kept[`${HUB} home`]).toMatchObject({ accessToken: "h1-access", refreshToken: "h1-refresh", issuedAt: expect.any(Number) }));
      await vi.waitFor(() => expect(onNotKept).toHaveBeenCalledTimes(1));
      await tokensKept();
      await restart();
      expect(findVault("home")).toMatchObject({ accessToken: "h1-access", refreshToken: "h1-refresh" });
    } finally { vi.useRealTimers(); }
  });

  it("does not revoke a timed-out re-sign-in if restoring the prior sign-in fails, and retries restoring it later", async () => {
    await saveVaultKept(rec("home", "h1"));
    vi.useFakeTimers();
    try {
      let release = () => {};
      let n = 0;
      keyStore.onPut = () => {
        n++;
        if (n === 1) return new Promise<void>((r) => { release = r; });
        if (n === 2) { keyStore.putDown = true; }
      };
      const onNotKept = vi.fn();
      const p = saveVaultKept(rec("home", "h2"), undefined, onNotKept);
      const check = expect(p).rejects.toThrow(/didn't answer/i);
      await vi.advanceTimersByTimeAsync(5000);
      await check;
      release();
      await vi.waitFor(() => expect(n).toBe(2));
      await tokensKept();
      expect(keyStore.kept[`${HUB} home`]).toMatchObject({ accessToken: "h2-access", refreshToken: "h2-refresh", issuedAt: expect.any(Number) });
      expect(onNotKept).not.toHaveBeenCalled();

      // once the key store works again, a later write restores h1 and revokes h2
      keyStore.putDown = false;
      saveVault(rec("work", "w"));
      await tokensKept();
      expect(keyStore.kept[`${HUB} home`]).toMatchObject({ accessToken: "h1-access", refreshToken: "h1-refresh", issuedAt: expect.any(Number) });
      expect(onNotKept).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });

  it("ensureTokensKept refuses to leave while a timed-out saveVaultKept put is still pending, until it reconciles", async () => {
    vi.useFakeTimers();
    try {
      let release = () => {};
      keyStore.onPut = () => new Promise<void>((r) => { release = r; });
      const onNotKept = vi.fn();
      const p = saveVaultKept(rec("fresh", "f1"), undefined, onNotKept);
      const check = expect(p).rejects.toThrow(/didn't answer/i);
      await vi.advanceTimersByTimeAsync(5000);
      await check;
      await expect(ensureTokensKept("leave this page")).rejects.toThrow(/key store/i);
      expect(onNotKept).not.toHaveBeenCalled();

      release();
      await vi.waitFor(() => expect(onNotKept).toHaveBeenCalledTimes(1));
      await ensureTokensKept("leave this page");
      expect(keyStore.kept).toEqual({});
    } finally { vi.useRealTimers(); }
  });

  it("retries a failed late orphan drop on the next flush or ensureTokensKept and only then revokes", async () => {
    vi.useFakeTimers();
    try {
      let release = () => {};
      keyStore.onPut = () => new Promise<void>((r) => { release = r; });
      keyStore.dropDown = true;
      const onNotKept = vi.fn();
      const p = saveVaultKept(rec("fresh", "f1"), undefined, onNotKept);
      const check = expect(p).rejects.toThrow(/didn't answer/i);
      await vi.advanceTimersByTimeAsync(5000);
      await check;
      release();
      await vi.waitFor(() => expect(keyStore.calls).toContain("vault_tokens_drop"));
      await tokensKept();
      expect(keyStore.kept[`${HUB} fresh`]).toMatchObject({ accessToken: "f1-access", refreshToken: "f1-refresh", issuedAt: expect.any(Number) });
      expect(onNotKept).not.toHaveBeenCalled();
      await expect(ensureTokensKept("leave this page")).rejects.toThrow(/key store/i);

      keyStore.dropDown = false;
      await ensureTokensKept("leave this page");
      expect(keyStore.kept).toEqual({});
      expect(onNotKept).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });

  it("fires earlier pending revokes when a second timed-out saveVaultKept's late drop succeeds (N3 path A)", async () => {
    vi.useFakeTimers();
    try {
      let release1 = () => {};
      let release2 = () => {};
      let n = 0;
      keyStore.onPut = () => {
        n++;
        if (n === 1) return new Promise<void>((r) => { release1 = r; });
        if (n === 2) return new Promise<void>((r) => { release2 = r; });
      };
      keyStore.dropDown = true;
      const onNotKept1 = vi.fn();
      const p1 = saveVaultKept(rec("fresh", "f1"), undefined, onNotKept1);
      const check1 = expect(p1).rejects.toThrow(/didn't answer/i);
      await vi.advanceTimersByTimeAsync(5000);
      await check1;
      release1();
      await vi.waitFor(() => expect(keyStore.calls.filter((c) => c === "vault_tokens_drop")).toHaveLength(1));
      await tokensKept();
      expect(onNotKept1).not.toHaveBeenCalled();

      // second attempt for the same slot also times out, then its late drop succeeds
      keyStore.dropDown = false;
      const onNotKept2 = vi.fn();
      const p2 = saveVaultKept(rec("fresh", "f2"), undefined, onNotKept2);
      const check2 = expect(p2).rejects.toThrow(/didn't answer/i);
      await vi.advanceTimersByTimeAsync(5000);
      await check2;
      release2();
      await vi.waitFor(() => expect(onNotKept2).toHaveBeenCalledTimes(1));
      await vi.waitFor(() => expect(onNotKept1).toHaveBeenCalledTimes(1));
      await ensureTokensKept("leave this page");
      expect(keyStore.kept).toEqual({});
    } finally { vi.useRealTimers(); }
  });

  it("retries pending revokes via ensureTokensKept after a failed restore and failed sign-out drop (N3 path B)", async () => {
    await saveVaultKept(rec("home", "h1"));
    vi.useFakeTimers();
    try {
      let release = () => {};
      let n = 0;
      keyStore.onPut = () => {
        n++;
        if (n === 1) return new Promise<void>((r) => { release = r; });
        if (n === 2) { keyStore.putDown = true; }
      };
      const onNotKept = vi.fn();
      const p = saveVaultKept(rec("home", "h2"), undefined, onNotKept);
      const check = expect(p).rejects.toThrow(/didn't answer/i);
      await vi.advanceTimersByTimeAsync(5000);
      await check;
      release();
      await vi.waitFor(() => expect(n).toBe(2));
      await tokensKept();
      expect(onNotKept).not.toHaveBeenCalled();

      // user signs out and that drop fails too
      vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
      keyStore.dropDown = true;
      await signOutVault(findVault("home")!);
      expect(onNotKept).not.toHaveBeenCalled();
      await expect(ensureTokensKept("leave this page")).rejects.toThrow(/key store/i);

      // unlocking keyring lets ensureTokensKept retry the drop and fire the pending revoke
      keyStore.dropDown = false;
      keyStore.putDown = false;
      await ensureTokensKept("leave this page");
      expect(keyStore.kept).toEqual({});
      expect(onNotKept).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });

  it("drops and revokes a timed-out re-sign-in that lands late when the record has no tokens in memory", async () => {
    // Locked keyring at start + "Open without them": record exists with inKeyStore, no tokens in memory.
    keyStore.kept[`${HUB} home`] = { accessToken: "old-access", refreshToken: "old-refresh" };
    localStorage.setItem(VAULTS_KEY, JSON.stringify([{ ...rec("home", "old"), key: "home", accessToken: undefined, refreshToken: undefined, inKeyStore: true }]));
    expect(findVault("home")?.accessToken).toBe("");

    vi.useFakeTimers();
    try {
      let release = () => {};
      keyStore.onPut = () => new Promise<void>((r) => { release = r; });
      const onNotKept = vi.fn();
      const p = saveVaultKept(rec("home", "h2"), undefined, onNotKept);
      const check = expect(p).rejects.toThrow(/didn't answer/i);
      await vi.advanceTimersByTimeAsync(5000);
      await check;
      expect(onNotKept).not.toHaveBeenCalled();

      release();
      await vi.waitFor(() => expect(onNotKept).toHaveBeenCalledTimes(1));
      await tokensKept();
      expect(keyStore.kept[`${HUB} home`]).toBeUndefined();
      expect(findVault("home")?.inKeyStore).toBeFalsy();
      expect(findVault("home")?.accessToken).toBe("");
    } finally { vi.useRealTimers(); }
  });

  it("drops the orphan entry when a timed-out new-vault put succeeds late, and revokes on late rejection", async () => {
    vi.useFakeTimers();
    try {
      let release = () => {};
      let first = true;
      keyStore.onPut = () => {
        if (first) { first = false; return new Promise<void>((r) => { release = r; }); }
      };
      const onNotKept = vi.fn();
      const p = saveVaultKept(rec("fresh", "f1"), undefined, onNotKept);
      const check = expect(p).rejects.toThrow(/didn't answer/i);
      await vi.advanceTimersByTimeAsync(5000);
      await check;
      expect(onNotKept).not.toHaveBeenCalled();
      release();
      await vi.waitFor(() => expect(onNotKept).toHaveBeenCalledTimes(1));
      await tokensKept();
      expect(keyStore.kept).toEqual({});

      // late rejection: nothing stored, onNotKept called once the native put actually rejects
      let fail = (_e: unknown) => {};
      keyStore.onPut = () => new Promise<void>((_r, no) => { fail = no; });
      const onLateFail = vi.fn();
      const p2 = saveVaultKept(rec("fresh2", "f2"), undefined, onLateFail);
      const check2 = expect(p2).rejects.toThrow(/didn't answer/i);
      await vi.advanceTimersByTimeAsync(5000);
      await check2;
      expect(onLateFail).not.toHaveBeenCalled();
      fail(new Error("cancelled"));
      await vi.waitFor(() => expect(onLateFail).toHaveBeenCalledTimes(1));
      expect(keyStore.kept).toEqual({});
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
    expect(JSON.parse(raw())).toEqual([
      { ...rec("home", "h2"), key: "home", issuedAt: expect.any(Number) },
      { ...rec("work", "w"), key: "work", issuedAt: expect.any(Number) },
    ]);
    // a record with no token is no sign-in there
    localStorage.setItem(VAULTS_KEY, JSON.stringify([{ ...rec("home"), key: "home", accessToken: undefined }]));
    expect(listVaults()).toEqual([]);
    expect(keyStore.calls).toEqual([]);
  });
});
