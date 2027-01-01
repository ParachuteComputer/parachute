import { beforeEach, describe, expect, it, vi } from "vitest";
import { beginSignIn, cloudClientName, cloudOwnName, dropPending, SHELL_RETURN, completeSignIn, PendingApprovalError, refresh, revoke, type Begin, type Pending } from "./oauth";
import { describe as describeHub } from "./parachute";
import { forgetHosted, readHosted } from "./hosted";

const PENDING_PREFIX = "parachute.oauth.pending.";
const pendingKey = (state = "s1") => `${PENDING_PREFIX}${state}`;
const putPending = (p: Pending, store: Storage = localStorage) => store.setItem(pendingKey(p.state), JSON.stringify(p));
const pendingKeys = (store: Storage = localStorage) => {
  const out: string[] = [];
  for (let i = 0; i < store.length; i++) {
    const k = store.key(i);
    if (k && k.startsWith(PENDING_PREFIX)) out.push(k);
  }
  return out;
};
const P = { hub: "https://hub.example", issuer: "https://hub.example", accountMcp: "https://hub.example/account/mcp", vaultTemplate: "https://hub.example/vault/{name}" };
const pending = (over: Partial<Pending> = {}): Pending => ({ parachute: P, step: "open", vault: "recipes", level: "read", why: "signin", how: "page", issuer: "https://hub.example", tokenEndpoint: "https://hub.example/oauth/token", clientId: "c1",
  codeVerifier: "v", state: "s1", redirectUri: "http://localhost/oauth/callback", startedAt: Date.now(), ...over });
// the hub's token endpoint, which this app does not control: answered here
const hub = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  // the device the app runs on names its registration on Cloud (cloudClientName): one fixed here, so the tests read the
  // same on any machine (jsdom's own user agent names the host's platform)
  Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36", configurable: true });
});
/** A token shaped as the hub's (a JWT whose audience names a vault); only its claims are read here. */
const jwt = (aud: string) => `x.${btoa(JSON.stringify({ aud })).replace(/=+$/, "")}.y`;

describe("completeSignIn", () => {
  it("refuses a state that isn't the flow's, before any call to the hub, and leaves the real flow waiting", async () => {
    putPending(pending());
    let called = 0;
    const counting = (async () => { called++; return new Response("{}"); }) as unknown as typeof fetch;
    await expect(completeSignIn("code", "other", counting)).rejects.toThrow(/doesn't match/);
    expect(called).toBe(0);
    expect(localStorage.getItem(pendingKey("s1"))).not.toBeNull();
  });
  it("keeps pending PKCE verifier and state in sessionStorage in the shell and ignores legacy localStorage entries", async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    try {
      putPending(pending(), localStorage);
      localStorage.setItem("parachute.oauth.pending.v1", JSON.stringify(pending()));
      let called = 0;
      const counting = (async () => { called++; return new Response("{}"); }) as unknown as typeof fetch;
      await expect(completeSignIn("code", "s1", counting)).rejects.toThrow(/expired or was already used/);
      expect(called).toBe(0);
      expect(pendingKeys(localStorage)).toEqual([]);
      const reg: string[] = [];
      putPending(pending(), localStorage);
      const authUrl = new URL(await beginSignIn(begin({ vault: "recipes", level: "read" }), discovery(META, reg)));
      const state = authUrl.searchParams.get("state")!;
      expect(sessionStorage.getItem(pendingKey(state))).not.toBeNull();
      expect(pendingKeys(localStorage)).toEqual([]);
    } finally {
      delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    }
  });
  it("in a browser, keeps pending PKCE verifier and state per state in localStorage so concurrent flows for different hubs succeed, and sweeps expired or corrupt records", async () => {
    const regA: string[] = [];
    const regB: string[] = [];
    const metaB = { ...META, issuer: "https://other.example", authorization_endpoint: "https://other.example/oauth/authorize", token_endpoint: "https://other.example/oauth/token", registration_endpoint: "https://other.example/oauth/register" };
    const authUrl1 = new URL(await beginSignIn(begin({ vault: "recipes", level: "read" }), discovery(META, regA)));
    const state1 = authUrl1.searchParams.get("state")!;
    const authUrl2 = new URL(await beginSignIn(begin({ vault: "notes", level: "read" }, "https://other.example"), discovery(metaB, regB)));
    const state2 = authUrl2.searchParams.get("state")!;
    expect(state1).not.toBe(state2);
    expect(localStorage.getItem(pendingKey(state1))).not.toBeNull();
    expect(localStorage.getItem(pendingKey(state2))).not.toBeNull();
    expect(pendingKeys(sessionStorage)).toEqual([]);

    // Dropping a missing or unrelated state leaves both flows untouched.
    dropPending(null);
    dropPending("unrelated");
    expect(localStorage.getItem(pendingKey(state1))).not.toBeNull();
    expect(localStorage.getItem(pendingKey(state2))).not.toBeNull();

    // Simulate mail client opening state1 in a fresh tab with an empty sessionStorage; other.example stays live.
    sessionStorage.clear();
    const done1 = await completeSignIn("code1", state1, hub(200, { access_token: jwt("vault.recipes"), scope: "vault:recipes:read" }));
    expect(done1.vault).toBe("recipes");
    expect(localStorage.getItem(pendingKey(state1))).toBeNull();
    expect(localStorage.getItem(pendingKey(state2))).not.toBeNull();

    const done2 = await completeSignIn("code2", state2, hub(200, { access_token: jwt("vault.notes"), scope: "vault:notes:read" }));
    expect(done2.vault).toBe("notes");
    expect(localStorage.getItem(pendingKey(state2))).toBeNull();

    // Expired browser pending entries are evicted on read and swept when starting a new flow.
    putPending(pending({ state: "expired-1", startedAt: Date.now() - 31 * 60_000 }));
    putPending(pending({ state: "expired-2", startedAt: Date.now() - 31 * 60_000 }));
    await expect(completeSignIn("code", "expired-1", hub(200, { access_token: jwt("vault.recipes"), scope: "vault:recipes:read" }))).rejects.toThrow(/expired/);
    expect(pendingKeys(localStorage)).toEqual([]);

    // Invalid records (schema mismatches, mismatched issuers, off-origin endpoints, bad marks) are rejected and cleared before any fetch.
    let called = 0;
    const counting = (async () => { called++; return new Response(JSON.stringify({ access_token: jwt("vault.recipes"), scope: "vault:recipes:read" })); }) as unknown as typeof fetch;
    for (const bad of [
      { ...pending({ state: "bad-str" }), startedAt: "not-a-number" },
      { ...pending({ state: "bad-nan" }), startedAt: null },
      { ...pending({ state: "bad-future" }), startedAt: Date.now() + 10 * 60_000 },
      { ...pending({ state: "bad-no-p" }), parachute: undefined },
      { ...pending({ state: "bad-no-v" }), vault: undefined },
      { ...pending({ state: "bad-p-issuer" }), parachute: { ...P, issuer: "https://evil.example" } },
      { ...pending({ state: "bad-p-hub" }), parachute: { ...P, hub: "https://evil.example" } },
      { ...pending({ state: "bad-issuer-path" }), issuer: "https://hub.example/sub", parachute: { ...P, issuer: "https://hub.example/sub", hub: "https://hub.example/sub" } },
      { ...pending({ state: "bad-token-origin" }), tokenEndpoint: "https://evil.example/oauth/token" },
      { ...pending({ state: "bad-token-http" }), tokenEndpoint: "http://hub.example/oauth/token" },
      { ...pending({ state: "bad-revoke-origin" }), revocationEndpoint: "https://evil.example/oauth/revoke" },
      { ...pending({ state: "bad-marks-empty" }), marks: {} },
      { ...pending({ state: "bad-marks-listed" }), marks: { listed: [1], whose: "mine", mine: null } },
      { ...pending({ state: "bad-marks-whose" }), marks: { listed: ["recipes"], whose: "other", mine: null } },
      { ...pending({ state: "bad-marks-mine" }), marks: { listed: ["recipes"], whose: "mine", mine: "recipes" } },
      { ...pending({ state: "bad-why" }), why: "bogus" },
      { ...pending({ state: "bad-home" }), home: "yes" },
      { ...pending({ state: "bad-make" }), make: { name: "" } },
      { ...pending({ state: "bad-move" }), move: { from: "a" } },
      { ...pending({ state: "bad-allow" }), allow: { subject: "s", scope: "x", html: "", mode: "bad" } },
      { ...pending({ state: "bad-mcp" }), parachute: { ...P, accountMcp: "javascript:alert(1)" } },
      { ...pending({ state: "bad-template" }), parachute: { ...P, vaultTemplate: "https://hub.example/no-placeholder" } },
      { ...pending({ state: "bad-template-host" }), issuer: "https://x.example", tokenEndpoint: "https://x.example/oauth/token", parachute: { hub: "https://x.example", issuer: "https://x.example", accountMcp: "https://x.example/account/mcp", vaultTemplate: "https://{name}.example/vault" } },
      { ...pending({ state: "bad-template-dup" }), parachute: { ...P, vaultTemplate: "https://hub.example/{name}/vault/{name}" } },
      { ...pending({ state: "bad-template-query" }), parachute: { ...P, vaultTemplate: "https://hub.example/v?at={name}" } },
      { ...pending({ state: "bad-template-hash" }), parachute: { ...P, vaultTemplate: "https://hub.example/v#{name}" } },
      { ...pending({ state: "bad-template-origin" }), parachute: { ...P, vaultTemplate: "https://evil.example/vault/{name}" } },
      { ...pending({ state: "bad-template-unlisted" }), parachute: { ...P, boundOrigins: [P.issuer, "https://vaults.hub.example"], vaultTemplate: "https://evil.example/vault/{name}" } },
      { ...pending({ state: "bad-template-bound-scheme" }), parachute: { ...P, boundOrigins: [P.issuer, "http://127.0.0.1:4100"], vaultTemplate: "http://127.0.0.1:4100/vault/{name}" } },
      { ...pending({ state: "bad-bound-type" }), parachute: { ...P, boundOrigins: "https://vaults.hub.example" } },
      { ...pending({ state: "bad-bound-slash" }), parachute: { ...P, boundOrigins: ["https://vaults.hub.example/"] } },
      { ...pending({ state: "bad-bound-too-many" }), parachute: { ...P, boundOrigins: Array.from({ length: 21 }, (_, i) => `https://v${i}.hub.example`) } },
      { ...pending({ state: "bad-template-creds" }), parachute: { ...P, vaultTemplate: "https://user:pw@hub.example/vault/{name}" } },
      { ...pending({ state: "bad-template-http" }), parachute: { ...P, vaultTemplate: "http://hub.example/vault/{name}" } },
      { ...pending({ state: "bad-template-pub-scheme" }), parachute: { ...P, publicOrigin: "http://127.0.0.1:4100", vaultTemplate: "http://127.0.0.1:4100/vault/{name}" } },
      { ...pending({ state: "bad-client-ok" }), clientOk: "yes" },
      { ...pending({ state: "bad-redirect" }), redirectUri: "javascript:alert(1)" },
    ]) {
      const s = bad.state;
      localStorage.setItem(pendingKey(s), JSON.stringify(bad));
      await expect(completeSignIn("code", s, counting), s).rejects.toThrow(/expired or was already used/);
      expect(localStorage.getItem(pendingKey(s)), s).toBeNull();
    }
    expect(called).toBe(0);

    // Valid marks and valid cross-origin Cloud/publicOrigin vaultTemplates pass schema validation.
    for (const marks of [
      { listed: ["recipes"], whose: "mine" as const, mine: null },
      { listed: ["recipes"], whose: "mine" as const, mine: ["recipes"] },
    ]) {
      putPending(pending({ state: "good-marks", marks }));
      const done = await completeSignIn("code", "good-marks", hub(200, { access_token: jwt("vault.recipes"), scope: "vault:recipes:read" }));
      expect(done.pending.marks).toEqual(marks);
    }
    const cloudIssuer = "https://cloud.parachute.computer";
    putPending(pending({
      state: "good-cloud-template",
      issuer: cloudIssuer,
      tokenEndpoint: `${cloudIssuer}/oauth/token`,
      parachute: { hub: cloudIssuer, issuer: cloudIssuer, accountMcp: "https://my.parachute.computer/account/mcp", vaultTemplate: "https://my.parachute.computer/vault/{name}", door: "cloud" },
    }));
    expect((await completeSignIn("code", "good-cloud-template", hub(200, { access_token: jwt("vault.recipes"), scope: "vault:recipes:read" }))).vault).toBe("recipes");
    putPending(pending({
      state: "good-public-template",
      parachute: { ...P, publicOrigin: "https://notes.hub.example", vaultTemplate: "https://notes.hub.example/vault/{name}" },
    }));
    expect((await completeSignIn("code", "good-public-template", hub(200, { access_token: jwt("vault.recipes"), scope: "vault:recipes:read" }))).vault).toBe("recipes");
  });
  it("signs in when vaultTemplate is on a listed bound_origins host that isn't publicOrigin, and refuses unlisted origins", async () => {
    const issuer = "https://id.hub.example";
    const vaults = "https://vaults.hub.example";
    const pub = "https://front.hub.example";
    const desc = (bound: string[], template: string) => (async () => Response.json({
      issuer,
      door: "personal",
      bound_origins: bound,
      account_mcp_endpoint: `${vaults}/account/mcp`,
      vault_url_template: template,
    })) as unknown as typeof fetch;
    const meta = {
      ...META,
      issuer,
      authorization_endpoint: `${issuer}/oauth/authorize`,
      token_endpoint: `${issuer}/oauth/token`,
      registration_endpoint: `${issuer}/oauth/register`,
    };

    // First sign-in by issuer address: publicOrigin is unset, vaults is listed in bound_origins.
    const p1 = await describeHub(issuer, desc([issuer, vaults], `${vaults}/vault/{name}`));
    expect(p1.publicOrigin).toBeUndefined();
    expect(p1.vaultTemplate).toBe(`${vaults}/vault/{name}`);
    const reg1: string[] = [];
    const auth1 = new URL(await beginSignIn({ parachute: p1, step: "open", vault: "recipes", level: "read", how: "page" }, discovery(meta, reg1)));
    const done1 = await completeSignIn("code-1", auth1.searchParams.get("state")!, hub(200, { access_token: jwt("vault.recipes"), scope: "vault:recipes:read" }));
    expect(done1.vault).toBe("recipes");

    // Sign-in by one listed name while vault_url_template lives on another listed origin.
    const p2 = await describeHub(pub, desc([issuer, pub, vaults], `${vaults}/vault/{name}`));
    expect(p2.publicOrigin).toBe(pub);
    expect(p2.vaultTemplate).toBe(`${vaults}/vault/{name}`);
    const auth2 = new URL(await beginSignIn({ parachute: p2, step: "open", vault: "recipes", level: "read", how: "page" }, discovery(meta, reg1)));
    const done2 = await completeSignIn("code-2", auth2.searchParams.get("state")!, hub(200, { access_token: jwt("vault.recipes"), scope: "vault:recipes:read" }));
    expect(done2.vault).toBe("recipes");

    // Unlisted vault_url_template is dropped by describe() and rejected outright if persisted in pending state.
    const p3 = await describeHub(issuer, desc([issuer, vaults], "https://unlisted.example/vault/{name}"));
    expect(p3.vaultTemplate).toBe(`${issuer}/vault/{name}`);
    let called = 0;
    const counting = (async () => { called++; return new Response(JSON.stringify({ access_token: "tok-a", scope: "vault:recipes:read" })); }) as unknown as typeof fetch;
    putPending(pending({
      state: "unlisted-vault-origin",
      issuer,
      tokenEndpoint: `${issuer}/oauth/token`,
      parachute: { ...p1, vaultTemplate: "https://unlisted.example/vault/{name}" },
    }));
    await expect(completeSignIn("code-3", "unlisted-vault-origin", counting)).rejects.toThrow(/expired or was already used/);
    expect(localStorage.getItem(pendingKey("unlisted-vault-origin"))).toBeNull();
    expect(called).toBe(0);
  });
  it("a successful sign-in clears only its own state record and leaves concurrent same-hub and other-hub flows intact", async () => {
    const other = { hub: "https://other.example", issuer: "https://other.example", accountMcp: "https://other.example/account/mcp", vaultTemplate: "https://other.example/vault/{name}" };
    const reg: string[] = [];
    // Two concurrent open flows for the same hub plus a flow for another hub.
    const authRecipes = new URL(await beginSignIn(begin({ vault: "recipes", level: "read" }), discovery(META, reg)));
    const stateRecipes = authRecipes.searchParams.get("state")!;
    const authNotes = new URL(await beginSignIn(begin({ vault: "notes", level: "read" }), discovery(META, reg)));
    const stateNotes = authNotes.searchParams.get("state")!;
    putPending(pending({ state: "other-hub", parachute: other, issuer: "https://other.example", tokenEndpoint: "https://other.example/oauth/token", clientId: "client-x" }));

    // Completing recipes clears only recipes; notes (same hub) and other-hub remain intact.
    const doneRecipes = await completeSignIn("code-r", stateRecipes, hub(200, { access_token: jwt("vault.recipes"), scope: "vault:recipes:read" }));
    expect(doneRecipes.vault).toBe("recipes");
    expect(localStorage.getItem(pendingKey(stateRecipes))).toBeNull();
    expect(localStorage.getItem(pendingKey(stateNotes))).not.toBeNull();
    expect(localStorage.getItem(pendingKey("other-hub"))).not.toBeNull();

    // Notes still has its PKCE verifier and completes cleanly afterward.
    const doneNotes = await completeSignIn("code-n", stateNotes, hub(200, { access_token: jwt("vault.notes"), scope: "vault:notes:read" }));
    expect(doneNotes.vault).toBe("notes");
    expect(localStorage.getItem(pendingKey(stateNotes))).toBeNull();
    expect(localStorage.getItem(pendingKey("other-hub"))).not.toBeNull();
  });
  it("disables redirects on token exchange, refresh, and revoke, and re-checks tokenEndpoint origin", async () => {
    const seen: { url: string; redirect?: RequestRedirect }[] = [];
    const spy = (async (u: RequestInfo | URL, init?: RequestInit) => {
      seen.push({ url: String(u), redirect: init?.redirect });
      return new Response(JSON.stringify({ access_token: jwt("vault.recipes"), scope: "vault:recipes:read" }));
    }) as unknown as typeof fetch;
    putPending(pending());
    await completeSignIn("code", "s1", spy);
    await refresh("https://hub.example/oauth/token", "c1", "r1", spy, "https://hub.example");
    await revoke({ issuer: "https://hub.example", clientId: "c1", refreshToken: "r1", revocationEndpoint: "https://hub.example/oauth/revoke" }, spy);
    expect(seen.map((s) => s.redirect)).toEqual(["error", "error", "error"]);

    seen.length = 0;
    await expect(refresh("https://evil.example/oauth/token", "c1", "r1", spy, "https://hub.example")).rejects.toThrow(/own site/);
    await expect(refresh("http://hub.example/oauth/token", "c1", "r1", spy)).rejects.toThrow(/own site/);
    putPending(pending({ tokenEndpoint: "https://evil.example/oauth/token" }));
    await expect(completeSignIn("code", "s1", spy)).rejects.toThrow(/expired or was already used/);
    expect(localStorage.getItem(pendingKey("s1"))).toBeNull();
    expect(seen).toEqual([]);
  });
  it("where the hub says who sent each return (RFC 9207), a code that comes back without that hub's issuer is refused before it goes anywhere", async () => {
    let called = 0;
    const counting = (async () => { called++; return new Response(JSON.stringify({ access_token: "t", scope: "vault:recipes:read" })); }) as unknown as typeof fetch;
    for (const iss of [null, "https://evil.example", "https://hub.example.evil"]) {
      putPending(pending({ iss: true }));
      await expect(completeSignIn("code", "s1", counting, iss)).rejects.toThrow(/came back from somewhere other than the Parachute/);
    }
    expect(called).toBe(0);
    putPending(pending({ iss: true }));
    await completeSignIn("code", "s1", counting, "https://hub.example");
    expect(called).toBe(1);
  });
  it("a return that names another issuer is refused even where the hub never said it names one (a stranger's hub that sent the person on)", async () => {
    let called = 0;
    const counting = (async () => { called++; return new Response(JSON.stringify({ access_token: "t", scope: "vault:recipes:read" })); }) as unknown as typeof fetch;
    putPending(pending());
    await expect(completeSignIn("code", "s1", counting, "https://cloud.parachute.computer")).rejects.toThrow(/came back from somewhere other than the Parachute/);
    expect(called).toBe(0);
    // none named, from a hub that never said it would: as before
    putPending(pending());
    await completeSignIn("code", "s1", counting, null);
    expect(called).toBe(1);
  });
  it("refuses a second use of the same flow", async () => {
    putPending(pending());
    await completeSignIn("code", "s1", hub(200, { access_token: "t", vault: "recipes", scope: "vault:recipes:read" }));
    await expect(completeSignIn("code", "s1", hub(200, { access_token: "t", vault: "recipes" }))).rejects.toThrow(/expired or was already used/);
  });
  it("refuses a flow older than half an hour", async () => {
    putPending(pending({ startedAt: Date.now() - 31 * 60_000 }));
    await expect(completeSignIn("code", "s1", hub(200, { access_token: "t", vault: "recipes" }))).rejects.toThrow(/expired/);
  });
  it("refuses an account-wide token for a vault step: it can't read the vault", async () => {
    putPending(pending());
    await expect(completeSignIn("code", "s1", hub(200, { access_token: "t", scope: "account:self:vaults" }))).rejects.toThrow(/didn't give this app the recipes vault/);
  });
  it("refuses a token for another vault than the one asked for", async () => {
    putPending(pending());
    await expect(completeSignIn("code", "s1", hub(200, { access_token: "t", scope: "vault:secret:read vault:secret:write" }))).rejects.toThrow(/didn't give this app the recipes vault/);
    putPending(pending());
    await expect(completeSignIn("code", "s1", hub(200, { access_token: jwt("vault.secret"), scope: "vault:recipes:read" }))).rejects.toThrow(/wasn't asked for/);
  });
  it("refuses more than was asked (extra access ticked on the hub's page): the app holds only what it asked for", async () => {
    putPending(pending());
    await expect(completeSignIn("code", "s1", hub(200, { access_token: jwt("vault.recipes"), scope: "vault:recipes:read vault:recipes:admin" }))).rejects.toThrow(/more access than this app asked for/);
    putPending(pending());
    await expect(completeSignIn("code", "s1", hub(200, { access_token: jwt("vault.recipes"), scope: "vault:recipes:read vault:recipes:write" }))).rejects.toThrow(/more access than this app asked for/);
  });
  it("says what the hub gave of the vault: read where read was asked, read where it capped a write ask", async () => {
    putPending(pending());
    const r = await completeSignIn("code", "s1", hub(200, { access_token: jwt("vault.recipes"), scope: "vault:recipes:read" }));
    expect([r.vault, r.level]).toEqual(["recipes", "read"]);
    putPending(pending({ level: "write", why: "allow" }));
    expect((await completeSignIn("code", "s1", hub(200, { access_token: jwt("vault.recipes"), scope: "vault:recipes:read" }))).level).toBe("read");
    putPending(pending({ level: "write", why: "allow" }));
    expect((await completeSignIn("code", "s1", hub(200, { access_token: jwt("vault.recipes"), scope: "vault:recipes:read vault:recipes:write" }))).level).toBe("write");
  });
  it("the listing step wants a token that may list the person's vaults", async () => {
    const list = () => pending({ step: "list", vault: undefined, level: undefined });
    putPending(list());
    await expect(completeSignIn("code", "s1", hub(200, { access_token: "t", scope: "vault:recipes:read" }))).rejects.toThrow(/see which vaults are yours/);
    putPending(list());
    expect((await completeSignIn("code", "s1", hub(200, { access_token: "t", scope: "account:self:vaults" }))).vault).toBeNull();
    // core 0.9 grants it per vault
    putPending(list());
    expect((await completeSignIn("code", "s1", hub(200, { access_token: "t", scope: "account:self:vaults:garden:read account:self:vaults:kitchen:read" }))).vault).toBeNull();
  });
  it("says the hub wants the app approved, with the hub's own approve address", async () => {
    putPending(pending());
    const e = await completeSignIn("code", "s1", hub(400, { error: "invalid_client", approve_url: "https://hub.example/admin/approve-client/c1" })).catch((x) => x);
    expect(e).toBeInstanceOf(PendingApprovalError);
    expect((e as PendingApprovalError).approveUrl).toBe("https://hub.example/admin/approve-client/c1");
  });
  it("never offers a non-web approve address", async () => {
    putPending(pending());
    const e = await completeSignIn("code", "s1", hub(400, { error: "invalid_client", approve_url: "javascript:alert(1)" })).catch((x) => x);
    expect(e).not.toBeInstanceOf(PendingApprovalError);
  });
});

// the hub's discovery, registration and nothing else: what beginSignIn reaches
function discovery(meta: Record<string, string>, registered: string[]) {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/.well-known/oauth-authorization-server")) return new Response(JSON.stringify(meta));
    if (url.endsWith("/oauth/register")) { registered.push(url); return new Response(JSON.stringify({ client_id: `client-${registered.length}` }), { status: 201 }); }
    return new Response("not found", { status: 404 });
  }) as unknown as typeof fetch;
}
const META = { issuer: "https://hub.example", authorization_endpoint: "https://hub.example/oauth/authorize", token_endpoint: "https://hub.example/oauth/token", registration_endpoint: "https://hub.example/oauth/register", code_challenge_methods_supported: ["S256"] } as unknown as Record<string, string>;

const begin = (b: Partial<Begin>, hub = "https://hub.example"): Begin => ({ parachute: { ...P, hub, issuer: hub, vaultTemplate: `${hub}/vault/{name}` }, step: "open", how: "page", ...b });

describe("beginSignIn", () => {
  it("asks for one vault at a time: read alone, or read and write; never another vault and never more than asked", async () => {
    const reg: string[] = [];
    const read = new URL(await beginSignIn(begin({ vault: "recipes", level: "read" }), discovery(META, reg)));
    expect(read.searchParams.get("scope")).toBe("vault:recipes:read");
    expect(read.searchParams.get("vault")).toBe("recipes");
    expect(read.searchParams.get("code_challenge_method")).toBe("S256");
    expect(read.searchParams.get("client_id")).toBe("client-1");
    localStorage.removeItem(pendingKey(read.searchParams.get("state")!));
    const write = new URL(await beginSignIn(begin({ vault: "journal", level: "write", why: "allow" }), discovery(META, reg)));
    expect(write.searchParams.get("scope")).toBe("vault:journal:read vault:journal:write");
    // the first flow came back: the listing uses the same registration
    localStorage.removeItem(pendingKey(write.searchParams.get("state")!));
    const list = new URL(await beginSignIn(begin({ step: "list" }), discovery(META, reg)));
    expect(list.searchParams.get("scope")).toBe("account:vaults");
    expect(list.searchParams.get("vault")).toBeNull();
    expect(reg).toHaveLength(1);
    await expect(beginSignIn(begin({ vault: undefined }), discovery(META, reg))).rejects.toThrow(/No vault/);
  });
  it("registers again when the last sign-in to that hub never came back, even after it expired", async () => {
    const reg: string[] = [];
    // with the key, the consent is the first step
    await beginSignIn(begin({ vault: "recipes", why: "signin", fresh: true, how: "key" }), discovery(META, reg));
    const again = new URL(await beginSignIn(begin({ vault: "recipes", why: "signin", fresh: true, how: "key" }), discovery(META, reg)));
    expect(again.searchParams.get("client_id")).toBe("client-2");

    // Even when the dead first-step pending record is past PENDING_TTL_MS, retry drops the cached registration and sweeps it.
    localStorage.clear();
    putPending(pending({ step: "list", vault: undefined, level: undefined, state: "stale-expired", clientId: "client-old", startedAt: Date.now() - 45 * 60_000 }));
    localStorage.setItem("parachute.oauth.clients.v1", JSON.stringify({ "https://hub.example http://localhost:3000/oauth/callback": "client-old" }));
    const reg2: string[] = [];
    const recovered = new URL(await beginSignIn(begin({ step: "list", fresh: true, how: "page" }), discovery(META, reg2)));
    expect(recovered.searchParams.get("client_id")).toBe("client-1");
    expect(reg2).toHaveLength(1);
    expect(localStorage.getItem(pendingKey("stale-expired"))).toBeNull();
  });
  it("keeps a working registration when an abandoned first step is followed by a completed sign-in, and ignores other clientIds", async () => {
    const reg: string[] = [];
    // Start a list sign-in (client-1) and abandon it.
    const abandoned = new URL(await beginSignIn(begin({ step: "list", fresh: true, how: "page" }), discovery(META, reg)));
    const abandonedState = abandoned.searchParams.get("state")!;
    expect(abandoned.searchParams.get("client_id")).toBe("client-1");

    // Complete a second sign-in to the same hub using client-1.
    const second = new URL(await beginSignIn(begin({ vault: "recipes", level: "read", how: "page" }), discovery(META, reg)));
    expect(second.searchParams.get("client_id")).toBe("client-1");
    await completeSignIn("code-ok", second.searchParams.get("state")!, hub(200, { access_token: jwt("vault.recipes"), scope: "vault:recipes:read" }));

    // Repeated fresh sign-ins keep client-1 while the earlier abandoned record stays waiting.
    const third = new URL(await beginSignIn(begin({ step: "list", fresh: true, how: "page" }), discovery(META, reg)));
    expect(third.searchParams.get("client_id")).toBe("client-1");
    expect(reg).toHaveLength(1);
    dropPending(third.searchParams.get("state"));
    const fourth = new URL(await beginSignIn(begin({ step: "list", fresh: true, how: "page" }), discovery(META, reg)));
    expect(fourth.searchParams.get("client_id")).toBe("client-1");
    expect(reg).toHaveLength(1);
    dropPending(fourth.searchParams.get("state"));

    // The earlier waiting list flow stays completable.
    const doneAbandoned = await completeSignIn("code-list", abandonedState, hub(200, { access_token: "tok-a", scope: "account:self:vaults" }));
    expect(doneAbandoned.vault).toBeNull();

    // A stale first-step record from a different clientId never drops the current cached clientId.
    putPending(pending({ state: "stale-other-client", step: "list", vault: undefined, level: undefined, clientId: "client-dead" }));
    const fifth = new URL(await beginSignIn(begin({ step: "list", fresh: true, how: "page" }), discovery(META, reg)));
    expect(fifth.searchParams.get("client_id")).toBe("client-1");
    expect(reg).toHaveLength(1);

    // A first-step flow started after confirmation (fifth) and never completed still triggers re-registration.
    const sixth = new URL(await beginSignIn(begin({ step: "list", fresh: true, how: "page" }), discovery(META, reg)));
    expect(sixth.searchParams.get("client_id")).toBe("client-2");
    expect(reg).toHaveLength(2);
  });
  it("drops an expired abandoned first-step record for the same client once a later sign-in succeeds", async () => {
    const reg: string[] = [];
    putPending(pending({ state: "expired-before-ok", step: "list", vault: undefined, level: undefined, clientId: "client-1", startedAt: Date.now() - 45 * 60_000 }));
    localStorage.setItem("parachute.oauth.clients.v1", JSON.stringify({ "https://hub.example http://localhost:3000/oauth/callback": "client-1" }));
    putPending(pending({ state: "ok-flow", vault: "recipes", level: "read", clientId: "client-1" }));
    await completeSignIn("code-ok", "ok-flow", hub(200, { access_token: jwt("vault.recipes"), scope: "vault:recipes:read" }));
    expect(localStorage.getItem(pendingKey("expired-before-ok"))).toBeNull();
    const next = new URL(await beginSignIn(begin({ step: "list", fresh: true, how: "page" }), discovery(META, reg)));
    expect(next.searchParams.get("client_id")).toBe("client-1");
    expect(reg).toHaveLength(0);
  });
  it("keeps the registration when the last sign-in stopped past its first step (the hub had taken it)", async () => {
    const reg: string[] = [];
    // without a key, the listing came back (the registration worked); the person left at the consent
    await beginSignIn(begin({ vault: "recipes", why: "signin", how: "page" }), discovery(META, reg));
    const again = new URL(await beginSignIn(begin({ step: "list", fresh: true, how: "page" }), discovery(META, reg)));
    expect(again.searchParams.get("client_id")).toBe("client-1");
  });
  it("keeps the registration from the listing step for the consent that follows it", async () => {
    const reg: string[] = [];
    await beginSignIn(begin({ step: "list", fresh: true }), discovery(META, reg));
    const next = new URL(await beginSignIn(begin({ vault: "recipes" }), discovery(META, reg)));
    expect(next.searchParams.get("client_id")).toBe("client-1");
  });
  it("on a page Parachute Cloud itself serves, the app is Parachute: Cloud keeps that name for its own addresses (T-476)", async () => {
    const names: string[] = [];
    const cloud = { ...P, hub: "https://cloud.example", issuer: "https://cloud.example", vaultTemplate: "https://cloud.example/vault/{name}", door: "cloud" as const };
    const meta = { ...META, issuer: "https://cloud.example", authorization_endpoint: "https://cloud.example/oauth/authorize", token_endpoint: "https://cloud.example/oauth/token", registration_endpoint: "https://cloud.example/oauth/register" };
    // a Cloud that takes the name from its own pages' return address
    const own = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/.well-known/oauth-authorization-server")) return new Response(JSON.stringify(meta));
      if (url.endsWith("/oauth/register")) { names.push(String(JSON.parse(String(init?.body ?? "{}")).client_name ?? "")); return new Response(JSON.stringify({ client_id: `client-${names.length}` }), { status: 201 }); }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;
    forgetHosted();
    await readHosted((async () => new Response(JSON.stringify({ issuer: "https://cloud.example", door: "cloud" }), { headers: { "content-type": "application/json" } })) as unknown as typeof fetch);
    try {
      await beginSignIn({ parachute: cloud, step: "list", how: "page" }, own);
      // with the browser and the kind of device: every browser returns to the same address there, and Cloud ends an
      // earlier sign-in of the same name (a phone's browser would sign the laptop's out)
      expect(names).toEqual([cloudOwnName()]);
      expect(names[0]).toMatch(/^Parachute( in \w+)?( on [\w ]+)?$/);
      expect(cloudOwnName("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15")).toBe("Parachute in Safari on a Mac");
      expect(cloudOwnName("Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36")).toBe("Parachute in Chrome on Android");
      expect(cloudOwnName("Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0")).toBe("Parachute in Firefox on Windows");
      expect(cloudOwnName("")).toBe("Parachute");
      // a Cloud that doesn't count this page as its own refuses the name: the other name, as from any app outside it
      localStorage.clear(); names.length = 0;
      const url = new URL(await beginSignIn({ parachute: cloud, step: "list", how: "page" }, cloudLike(meta, names)));
      expect(names).toEqual([cloudOwnName(), "Vault app on Linux"]);
      expect(url.searchParams.get("client_id")).toBe("client-2");
      // and that registration is the one kept: the next step registers nothing
      await beginSignIn({ parachute: cloud, step: "open", vault: "home", how: "page" }, cloudLike(meta, names));
      expect(names).toEqual([cloudOwnName(), "Vault app on Linux"]);
    } finally { forgetHosted(); }
  });
  it("on Parachute Cloud, registers under a name Cloud takes from an app outside it (it keeps \"Parachute\" for its own pages)", async () => {
    const names: string[] = [];
    const cloud = { ...P, hub: "https://cloud.example", issuer: "https://cloud.example", vaultTemplate: "https://cloud.example/vault/{name}", door: "cloud" as const };
    const meta = { ...META, issuer: "https://cloud.example", authorization_endpoint: "https://cloud.example/oauth/authorize", token_endpoint: "https://cloud.example/oauth/token", registration_endpoint: "https://cloud.example/oauth/register" };
    const url = new URL(await beginSignIn({ parachute: cloud, step: "list", how: "page" }, cloudLike(meta, names)));
    expect(url.searchParams.get("client_id")).toBe("client-1");
    expect(names).toEqual(["Vault app on Linux"]);
    // a hub of Parachute's own (core) still sees the app's own name
    localStorage.clear();
    await beginSignIn(begin({ step: "list" }), cloudLike(META, names)).catch(() => null);
    expect(names.at(-1)).toBe("Parachute");
  });
  it("on a personal door (door: \"personal\", T-1137), registers under the same name as on Cloud: it runs Cloud's workers, which keep \"Parachute\"", async () => {
    const names: string[] = [];
    const personal = { ...P, hub: "https://me.workers.example", issuer: "https://me.workers.example", vaultTemplate: "https://me.workers.example/vault/{name}", door: "personal" as const };
    const meta = { ...META, issuer: "https://me.workers.example", authorization_endpoint: "https://me.workers.example/oauth/authorize", token_endpoint: "https://me.workers.example/oauth/token", registration_endpoint: "https://me.workers.example/oauth/register" };
    const url = new URL(await beginSignIn({ parachute: personal, step: "list", how: "page" }, cloudLike(meta, names)));
    expect(url.searchParams.get("client_id")).toBe("client-1");
    expect(names).toEqual(["Vault app on Linux"]);
  });
  it("on a device, signs in under the id the hub reserves for the app (Cloud's parachute-app) where the hub says who sent each return: no registration, so its page names Parachute", async () => {
    const names: string[] = [];
    const cloud = { ...P, hub: "https://cloud.example", issuer: "https://cloud.example", vaultTemplate: "https://cloud.example/vault/{name}", door: "cloud" as const, appClientId: "parachute-app" };
    const meta = { ...META, issuer: "https://cloud.example", authorization_endpoint: "https://cloud.example/oauth/authorize", token_endpoint: "https://cloud.example/oauth/token", registration_endpoint: "https://cloud.example/oauth/register" };
    const withIss = { ...meta, authorization_response_iss_parameter_supported: true } as unknown as Record<string, string>;
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    try {
      const url = new URL(await beginSignIn({ parachute: cloud, step: "list", how: "page" }, cloudLike(withIss, names)));
      expect(url.searchParams.get("client_id")).toBe("parachute-app");
      expect(url.searchParams.get("redirect_uri")).toBe(SHELL_RETURN);
      expect(names).toEqual([]);
      // a hub that doesn't say who sent a return: the one loopback can't tell hubs apart, so the app registers
      localStorage.clear();
      const noIss = new URL(await beginSignIn({ parachute: cloud, step: "list", how: "page" }, cloudLike(meta, names)));
      expect(noIss.searchParams.get("client_id")).toBe("client-1");
    } finally { delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__; }
    // a browser tab's return address isn't the one the id is pinned to: it registers, as before
    localStorage.clear(); names.length = 0;
    const tab = new URL(await beginSignIn({ parachute: cloud, step: "list", how: "page" }, cloudLike(withIss, names)));
    expect(tab.searchParams.get("client_id")).toBe("client-1");
    expect(names).toEqual(["Vault app on Linux"]);
  });
  // T-476 journey: Lena signed in on her phone, then her Mac, and Cloud disconnected the phone ("the same app
  // reconnecting": same name, same loopback return). Each kind of device registers under its own name.
  it("on Parachute Cloud, a phone and a Mac register under different names, so one's sign-in never replaces the other's", () => {
    const phone = cloudClientName("Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36");
    const mac = cloudClientName("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)");
    expect([phone, mac]).toEqual(["Vault app on Android", "Vault app on a Mac"]);
    expect(cloudClientName("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)")).toBe("Vault app on iPhone");
    expect(cloudClientName("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)")).toBe("Vault app on iPad");
    // never the name Cloud keeps for itself
    for (const n of [phone, mac, cloudClientName("")]) expect(n).not.toMatch(/Parachute/);
  });
  it("a device that registered on Cloud as plain \"Vault app\" registers once more under its device's name, then keeps it", async () => {
    const names: string[] = [];
    const cloud = { ...P, hub: "https://cloud.example", issuer: "https://cloud.example", vaultTemplate: "https://cloud.example/vault/{name}", door: "cloud" as const };
    const meta = { ...META, issuer: "https://cloud.example", authorization_endpoint: "https://cloud.example/oauth/authorize", token_endpoint: "https://cloud.example/oauth/token", registration_endpoint: "https://cloud.example/oauth/register" };
    // what an earlier build kept: the registration under the hub and return address only
    localStorage.setItem("parachute.oauth.clients.v1", JSON.stringify({ "https://cloud.example http://localhost:3000/oauth/callback": "old-vault-app" }));
    const first = new URL(await beginSignIn({ parachute: cloud, step: "list", how: "page" }, cloudLike(meta, names)));
    expect(first.searchParams.get("client_id")).toBe("client-1");
    expect(names).toEqual(["Vault app on Linux"]);
    const again = new URL(await beginSignIn({ parachute: cloud, step: "open", vault: "recipes", how: "page" }, cloudLike(meta, names)));
    expect(again.searchParams.get("client_id")).toBe("client-1");
    expect(names).toHaveLength(1);
    // the plain-name registration it replaced is gone from the device
    expect(Object.values(JSON.parse(localStorage.getItem("parachute.oauth.clients.v1")!))).not.toContain("old-vault-app");
  });
  it("a hub that refused the reserved id gets a registration on the next sign-in", async () => {
    const cloud = { ...P, hub: "https://cloud.example", issuer: "https://cloud.example", vaultTemplate: "https://cloud.example/vault/{name}", door: "cloud" as const, appClientId: "parachute-app" };
    const meta = { ...META, issuer: "https://cloud.example", authorization_endpoint: "https://cloud.example/oauth/authorize", token_endpoint: "https://cloud.example/oauth/token", registration_endpoint: "https://cloud.example/oauth/register", authorization_response_iss_parameter_supported: true } as unknown as Record<string, string>;
    putPending(pending({ parachute: cloud, issuer: "https://cloud.example", tokenEndpoint: "https://cloud.example/oauth/token", clientId: "parachute-app", reserved: true, iss: true }));
    await expect(completeSignIn("code", "s1", hub(401, { error: "invalid_client" }), "https://cloud.example")).rejects.toThrow(/refused/);
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    try {
      const names: string[] = [];
      const url = new URL(await beginSignIn({ parachute: cloud, step: "list", how: "page" }, cloudLike(meta, names)));
      expect(url.searchParams.get("client_id")).toBe("client-1");
    } finally { delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__; }
  });
  it("refuses a hub that names another issuer", async () => {
    await expect(beginSignIn(begin({ vault: "notes" }, "https://a.example"), discovery({ ...META, issuer: "https://b.example" }, []))).rejects.toThrow(/calls itself/);
    expect(pendingKeys(localStorage)).toEqual([]);
  });
  it("refuses sign-in addresses off the hub's origin", async () => {
    await expect(beginSignIn(begin({ vault: "notes" }), discovery({ ...META, token_endpoint: "https://evil.example/token" }, []))).rejects.toThrow(/aren't on the same site/);
  });
});

// Parachute Cloud's registration as it answered on 2026-11-18: a name that looks like "Parachute" from an app whose
// return address isn't Cloud's own is refused with this 400 (parachute-cloud workers/identity/src/oauth-register.ts)
function cloudLike(meta: Record<string, string>, names: string[]) {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/.well-known/oauth-authorization-server")) return new Response(JSON.stringify(meta));
    if (url.endsWith("/oauth/register")) {
      const name = String(JSON.parse(String(init?.body ?? "{}")).client_name ?? "");
      names.push(name);
      if (/p\W*a\W*r\W*a\W*c\W*h\W*u\W*t\W*e/i.test(name)) return new Response(JSON.stringify({ error: "invalid_client_metadata", error_description: "client_name is reserved: an app registered here can't be named Parachute" }), { status: 400 });
      return new Response(JSON.stringify({ client_id: `client-${names.length}`, status: "pending" }), { status: 201 });
    }
    return new Response("not found", { status: 404 });
  }) as unknown as typeof fetch;
}

describe("completeSignIn, managing who reaches a vault (T-476)", () => {
  const manage = () => pending({ step: "manage", why: "manage", level: undefined, revocationEndpoint: "https://hub.example/oauth/revoke", applet: "home:vault" });
  /** The hub's token endpoint, and its revoke endpoint (which counts what was ended). */
  const hubWith = (body: unknown) => {
    const ended: string[] = [];
    const f = (async (url: string, init?: RequestInit) => {
      if (String(url).endsWith("/oauth/revoke")) { ended.push(new URLSearchParams(String(init?.body)).get("token") ?? ""); return new Response("{}"); }
      return new Response(JSON.stringify(body));
    }) as unknown as typeof fetch;
    return { f, ended };
  };
  it("takes that vault's admin, and only that", async () => {
    putPending(manage());
    const { f } = hubWith({ access_token: jwt("vault.recipes"), refresh_token: "r", scope: "vault:recipes:admin" });
    const r = await completeSignIn("code", "s1", f);
    expect([r.vault, r.level, r.pending.applet]).toEqual(["recipes", null, "home:vault"]);
  });
  it("refuses, and ends at the hub, a token without the admin, with anything else, or for another vault", async () => {
    for (const [scope, aud] of [["vault:recipes:read vault:recipes:write", "vault.recipes"], ["vault:recipes:admin vault:other:read", "vault.recipes"], ["vault:recipes:admin account:self:vaults", "vault.recipes"], ["vault:recipes:admin", "vault.other"], ["vault:other:admin", "vault.other"]]) {
      putPending(manage());
      const { f, ended } = hubWith({ access_token: jwt(aud), refresh_token: "r-ended", scope });
      // the end goes out on the app's own fetch
      vi.stubGlobal("fetch", f);
      try {
        await expect(completeSignIn("code", "s1", f)).rejects.toThrow(/didn't let this app manage who reaches recipes/);
      } finally { vi.unstubAllGlobals(); }
      expect(ended).toEqual(["r-ended"]);
    }
  });
});
