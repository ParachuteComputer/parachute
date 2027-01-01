// A person new to Parachute Cloud signs in from the app with no vault yet (T-476): the listing step keeps its token for
// the first vault, makes it with the account door's `create-vault`, ends the token, and asks for the new vault as home.
// The hub is answered here (the app doesn't control it); the app's own sign-in code runs as it is.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listVaults, removeVault, saveVault, tokensKept } from "./store";
import { finishStep, OwnedHere, SignInEnded, startShared, startSignIn, type FirstVault } from "./signInFlow";
import { describe as describeDoor, HubRefused, type Parachute } from "./parachute";
import { forgetWhoseCache, setWhose, whoseOf, whoseSaid } from "./whose";
import { noteRan, opensAs, resetNewVaults, runsHub } from "./newVaults";

const HUB = "https://cloud.example";
const P: Parachute = { hub: HUB, issuer: HUB, accountMcp: `${HUB}/account/mcp`, vaultTemplate: `${HUB}/vault/{name}`, door: "cloud" };
const PENDING = "parachute.oauth.pending.v1";

type Seen = { revoked: number; made: string[]; tools: string[] };
/** The hub: its token for the listing step (with `scope`), an empty list of vaults, create-vault as `create` says. */
function hub(scope: string, create: (name: string) => unknown, seen: Seen) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
    if (url === `${HUB}/oauth/token`) return json({ access_token: "acc", refresh_token: "ref", scope, token_type: "Bearer" });
    if (url === `${HUB}/oauth/revoke`) { seen.revoked++; return new Response("", { status: 200 }); }
    if (url === `${HUB}/account/mcp`) {
      const call = JSON.parse(String(init?.body)) as { params: { name: string; arguments: { name?: string } } };
      seen.tools.push(call.params.name);
      if (call.params.name === "list-vaults") return json({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: JSON.stringify({ vaults: [] }) }] } });
      if (call.params.name === "create-vault") { seen.made.push(call.params.arguments.name!); return json(create(call.params.arguments.name!)); }
    }
    if (url === `${HUB}/.well-known/oauth-authorization-server`) return json({ issuer: HUB, authorization_endpoint: `${HUB}/oauth/authorize`, token_endpoint: `${HUB}/oauth/token`, registration_endpoint: `${HUB}/oauth/register`, revocation_endpoint: `${HUB}/oauth/revoke`, code_challenge_methods_supported: ["S256"] });
    if (url === `${HUB}/oauth/register`) return json({ client_id: "c2" }, 201);
    return new Response("not here", { status: 404 });
  });
}
const made = (name: string) => ({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: JSON.stringify({ name, vault_id: "v1" }) }] } });
const VAULTS_AND_CREATE = "account:u1:vaults:*:write account:u1:vault-create";

const pendingStorage = () => (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window ? sessionStorage : localStorage);

function listingStep(whose: "mine" | "theirs" = "mine") {
  pendingStorage().setItem(PENDING, JSON.stringify({ parachute: P, step: "list", why: "signin", how: "page", whose, issuer: HUB, tokenEndpoint: `${HUB}/oauth/token`,
    revocationEndpoint: `${HUB}/oauth/revoke`, clientId: "c1", codeVerifier: "v", state: "s1", redirectUri: "http://localhost/oauth/callback", startedAt: Date.now() }));
}
async function first(seen: Seen, scope = VAULTS_AND_CREATE, create: (name: string) => unknown = made): Promise<FirstVault> {
  vi.stubGlobal("fetch", hub(scope, create, seen));
  listingStep();
  const next = await finishStep("code", "s1");
  if (!("first" in next)) throw new Error(`expected the first-vault step, got ${Object.keys(next)}`);
  return next.first;
}

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); forgetWhoseCache(); resetNewVaults(); });
afterEach(() => vi.unstubAllGlobals());

describe("a new person's first vault, made in the app", () => {
  it("keeps the listing token only for the first vault, makes it, ends the token once, then asks for it as the home at write", async () => {
    const seen: Seen = { revoked: 0, made: [], tools: [] };
    const f = await first(seen);
    expect(seen.revoked).toBe(0);
    const go = new URL(await f.make("practice"));
    expect(seen.made).toEqual(["practice"]);
    expect(seen.revoked).toBe(1);
    expect(go.origin + go.pathname).toBe(`${HUB}/oauth/authorize`);
    expect(go.searchParams.get("scope")).toBe("vault:practice:read vault:practice:write");
    const next = JSON.parse(localStorage.getItem(PENDING)!) as { step: string; vault: string; home?: boolean };
    expect([next.step, next.vault, next.home]).toEqual(["open", "practice", true]);
    // leaving afterwards ends nothing twice
    await f.end();
    expect(seen.revoked).toBe(1);
  });

  it("a name the hub refuses stays on the screen in the hub's words, with the same sign-in for the next try", async () => {
    const seen: Seen = { revoked: 0, made: [], tools: [] };
    const f = await first(seen, VAULTS_AND_CREATE, (name) => name === "practice"
      ? { jsonrpc: "2.0", id: 1, error: { code: -32602, message: "That vault name is already taken." } } : made(name));
    await expect(f.make("practice")).rejects.toThrow(HubRefused);
    expect(seen.revoked).toBe(0);
    await f.make("lena-practice");
    expect(seen.made).toEqual(["practice", "lena-practice"]);
    expect(seen.revoked).toBe(1);
  });

  it("an answer it can't read ends the token: the person signs in again rather than retrying into 'already taken'", async () => {
    const seen: Seen = { revoked: 0, made: [], tools: [] };
    const f = await first(seen, VAULTS_AND_CREATE, () => ({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: "<html>" }] } }));
    await expect(f.make("practice")).rejects.toThrow(SignInEnded);
    expect(seen.revoked).toBe(1);
    await expect(f.make("practice")).rejects.toThrow(SignInEnded);
    expect(seen.made).toEqual(["practice"]);
  });

  it("Not now ends the token, and nothing is made", async () => {
    const seen: Seen = { revoked: 0, made: [], tools: [] };
    const f = await first(seen);
    await f.end();
    await f.end();
    expect(seen.revoked).toBe(1);
    await expect(f.make("practice")).rejects.toThrow(SignInEnded);
    expect(seen.made).toEqual([]);
  });

  it("without the hub's leave to make vaults, or on someone else's Parachute: the token is ended at once and nothing is offered", async () => {
    for (const [scope, whose] of [["account:u1:vaults:*:write", "mine"], [VAULTS_AND_CREATE, "theirs"]] as const) {
      const seen: Seen = { revoked: 0, made: [], tools: [] };
      vi.stubGlobal("fetch", hub(scope, made, seen));
      listingStep(whose);
      await expect(finishStep("code", "s1")).rejects.toThrow(/no vault/);
      expect(seen.revoked).toBe(1);
      expect(seen.tools).not.toContain("create-vault");
    }
  });
});

// New vault (T-476): the listing step carries the name; its token makes that vault, is ended, and the vault opens as the
// person's at write. Only the name asked for opens; a page with Create new vaults unticked makes nothing.
function makeStep(name: string) {
  localStorage.setItem(PENDING, JSON.stringify({ parachute: P, step: "list", why: "open", how: "page", whose: "mine", make: { name, line: "The podcast I make with Yun" }, back: "/vaults/new", issuer: HUB, tokenEndpoint: `${HUB}/oauth/token`,
    revocationEndpoint: `${HUB}/oauth/revoke`, clientId: "c1", codeVerifier: "v", state: "s2", redirectUri: "http://localhost/oauth/callback", startedAt: Date.now() }));
}
describe("New vault on Parachute Cloud", () => {
  it("makes the vault named, ends the token, then asks for it at write as the person's, carrying their line", async () => {
    const seen: Seen = { revoked: 0, made: [], tools: [] };
    vi.stubGlobal("fetch", hub(VAULTS_AND_CREATE, made, seen));
    makeStep("podcast");
    const next = await finishStep("code", "s2");
    expect(seen.made).toEqual(["podcast"]);
    expect(seen.revoked).toBe(1);
    expect("go" in next && next.go).toContain("scope=vault%3Apodcast%3Aread+vault%3Apodcast%3Awrite");
    const p = JSON.parse(localStorage.getItem(PENDING)!) as { step: string; vault: string; whose: string; say?: string };
    expect([p.step, p.vault, p.whose, p.say]).toEqual(["open", "podcast", "mine", "The podcast I make with Yun"]);
  });
  it("a token that may not make vaults makes nothing and says why; it is ended", async () => {
    const seen: Seen = { revoked: 0, made: [], tools: [] };
    vi.stubGlobal("fetch", hub("account:u1:vaults:*:write", made, seen));
    makeStep("podcast");
    await expect(finishStep("code", "s2")).rejects.toThrow(/Create new vaults was unticked/);
    expect(seen.made).toEqual([]);
    expect(seen.revoked).toBe(1);
  });
  it("an answer naming another vault opens nothing", async () => {
    const seen: Seen = { revoked: 0, made: [], tools: [] };
    vi.stubGlobal("fetch", hub(VAULTS_AND_CREATE, () => made("family"), seen));
    makeStep("podcast");
    await expect(finishStep("code", "s2")).rejects.toThrow(/named another vault/);
  });
});

// T-617: Auto-pick home vault from server metadata on sign-in while preserving EMBED.md security invariants.
const SELF_HUB = "https://self.example";
const SELF_P: Parachute = { hub: SELF_HUB, issuer: SELF_HUB, accountMcp: `${SELF_HUB}/account/mcp`, vaultTemplate: `${SELF_HUB}/vault/{name}` };

function multiHub(
  p: Parachute,
  listPayload: Record<string, unknown>,
  publicVaults: string[] | null,
) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
    if (url === `${p.hub}/oauth/token`) return json({ access_token: "acc", refresh_token: "ref", scope: "account:vaults", token_type: "Bearer" });
    if (url === `${p.hub}/oauth/revoke`) return new Response("", { status: 200 });
    if (url === `${p.hub}/.well-known/parachute.json`) {
      if (!publicVaults) return new Response("not found", { status: 404 });
      return json({ vaults: publicVaults.map((name) => ({ name })) });
    }
    if (url === p.accountMcp) {
      const call = JSON.parse(String(init?.body)) as { params: { name: string } };
      if (call.params.name === "list-vaults") return json({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: JSON.stringify(listPayload) }] } });
      if (call.params.name === "query-notes") return json({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: JSON.stringify({ results: [] }) }] } });
    }
    if (url === `${p.hub}/.well-known/oauth-authorization-server`) {
      return json({ issuer: p.issuer, authorization_endpoint: `${p.hub}/oauth/authorize`, token_endpoint: `${p.hub}/oauth/token`, registration_endpoint: `${p.hub}/oauth/register`, revocation_endpoint: `${p.hub}/oauth/revoke`, code_challenge_methods_supported: ["S256"] });
    }
    if (url === `${p.hub}/oauth/register`) return json({ client_id: "c2" }, 201);
    return new Response("not here", { status: 404 });
  });
}

function listPending(p: Parachute, whose: "mine" | "theirs", state = "s-auto") {
  pendingStorage().setItem(PENDING, JSON.stringify({
    parachute: p, step: "list", why: "signin", how: "page", whose, issuer: p.issuer,
    tokenEndpoint: `${p.hub}/oauth/token`, revocationEndpoint: `${p.hub}/oauth/revoke`,
    clientId: "c1", codeVerifier: "v", state, redirectUri: "http://localhost/oauth/callback", startedAt: Date.now(),
  }));
}

async function completeOpen(p: Parachute) {
  const pending = JSON.parse(pendingStorage().getItem(PENDING)!) as { state: string; vault: string; level?: "read" | "write" };
  const grantedScope = pending.level === "write" ? `vault:${pending.vault}:read vault:${pending.vault}:write` : `vault:${pending.vault}:read`;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === `${p.hub}/.well-known/parachute-account` && p.publicOrigin) return Response.json({ issuer: p.issuer, door: p.door, bound_origins: [p.issuer, p.publicOrigin], account_mcp_endpoint: p.accountMcp, vault_url_template: p.vaultTemplate });
    if (url === `${p.hub}/oauth/token`) {
      return new Response(JSON.stringify({ access_token: "v-acc", refresh_token: "v-ref", scope: grantedScope, token_type: "Bearer" }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response("not here", { status: 404 });
  }));
  return finishStep("code2", pending.state);
}

describe("auto-picking the home vault from server metadata (T-617)", () => {
  it("auto-selects the main: true vault on the user's own Parachute Cloud without blocking on PickVaults", async () => {
    vi.stubGlobal("fetch", multiHub(P, {
      vaults: [
        { name: "alpha", main: false, shared: false },
        { name: "personal", main: true, shared: false },
        { name: "work", main: false, shared: false },
      ],
      shared: [{ name: "club", level: "read" }],
    }, null));
    listPending(P, "mine");

    const next = await finishStep("code", "s-auto");
    expect("go" in next).toBe(true);
    expect("pick" in next).toBe(false);
    const pending = JSON.parse(localStorage.getItem(PENDING)!) as { step: string; vault: string; home?: boolean };
    expect([pending.step, pending.vault, pending.home]).toEqual(["open", "personal", true]);

    const done = await completeOpen(P);
    expect("done" in done && done.done.vault).toBe("personal");
    expect(whoseOf({ issuer: P.issuer, vault: "personal" })).toBe("mine");
    expect(whoseOf({ issuer: P.issuer, vault: "club" })).toBe("theirs");
    // SECURITY (T-700 R3 P2-3): a door that says it is Parachute Cloud holds many people's vaults on one origin, so its
    // `shared: false` never makes the person its admin, and a vault someone shares there later stays someone else's
    expect(runsHub(P.hub)).toBe(false);
    expect(opensAs(P.hub, "shared-later").whose).toBe("theirs");
  });

  it("on a hub the person runs alone, opens the main vault without the pick; the vaults no one else is in come in as theirs", async () => {
    vi.stubGlobal("fetch", multiHub(SELF_P, {
      covered: "all",
      vaults: [
        { name: "alpha", shared: false },
        { name: "aaron", main: true, shared: false },
      ],
    }, ["alpha", "aaron"]));
    listPending(SELF_P, "mine");

    const next = await finishStep("code", "s-auto");
    expect("pick" in next).toBe(false);
    const pending = JSON.parse(localStorage.getItem(PENDING)!) as { step: string; vault: string; home?: boolean };
    expect([pending.step, pending.vault, pending.home]).toEqual(["open", "aaron", true]);

    await completeOpen(SELF_P);
    expect(whoseSaid({ issuer: SELF_P.issuer, vault: "aaron" })).toBe("mine");
    expect(whoseSaid({ issuer: SELF_P.issuer, vault: "alpha" })).toBe("mine");
    // they run it (T-700 R3 P2-3): a vault made there later, in the hub's pages or by an AI, opens as theirs (with
    // Download my vault), with no key on this device
    expect(runsHub(SELF_P.hub)).toBe(true);
    expect(opensAs(SELF_P.hub, "made-later")).toEqual({ whose: "mine", line: "yours" });
  });

  it("SECURITY: a door that says it is Parachute Cloud never makes the person its admin, even listing every vault with no one else in them (T-700 R3 P2-3)", async () => {
    vi.stubGlobal("fetch", multiHub(P, {
      covered: "all",
      vaults: [{ name: "alpha", shared: false }, { name: "personal", main: true, shared: false }],
    }, ["alpha", "personal"]));
    listPending(P, "mine");
    await finishStep("code", "s-auto");
    await completeOpen(P);
    expect(runsHub(P.hub)).toBe(false);
    expect(opensAs(P.hub, "someone-elses").whose).toBe("theirs");
  });

  it("a later sign-in that no longer finds a vault the person has alone takes back that they run the hub (T-700 R3 P2-3)", async () => {
    const held = saveVault({ issuer: SELF_P.issuer, vault: "aaron", tokenEndpoint: `${SELF_P.hub}/oauth/token`, clientId: "c", accessToken: "t", scope: "vault:aaron:write", addedAt: "2026-12-01T00:00:00Z" });
    setWhose(held, "mine");
    noteRan(SELF_P.hub);
    expect(runsHub(SELF_P.hub)).toBe(true);
    vi.stubGlobal("fetch", multiHub(SELF_P, {
      covered: "all",
      vaults: [{ name: "alpha", shared: true }, { name: "aaron", main: true, shared: true }],
    }, ["alpha", "aaron"]));
    listPending(SELF_P, "mine");
    await finishStep("code", "s-auto");
    expect(runsHub(SELF_P.hub)).toBe(false);
  });

  it("on a hub the person runs where someone else is in a vault, still asks which are theirs, the main vault offered first", async () => {
    vi.stubGlobal("fetch", multiHub(SELF_P, {
      covered: "all",
      vaults: [
        { name: "alpha", shared: false },
        { name: "aaron", main: true, shared: false },
        { name: "family", shared: true },
      ],
    }, ["alpha", "aaron", "family"]));
    listPending(SELF_P, "mine");

    const next = await finishStep("code", "s-auto");
    expect("pick" in next).toBe(true);
    if (!("pick" in next)) return;
    expect([next.pick.askMine, next.pick.first, next.pick.home]).toEqual([true, "aaron", true]);
    // the person says family is someone else's
    await next.pick.go(["aaron", "alpha"], "aaron");
    await completeOpen(SELF_P);
    expect(whoseSaid({ issuer: SELF_P.issuer, vault: "family" })).toBe("theirs");
    expect(whoseSaid({ issuer: SELF_P.issuer, vault: "aaron" })).toBe("mine");
  });

  it("signing into someone else's Parachute still prompts for multi-vault hubs and never promotes any vault to mine, even if main: true is present", async () => {
    vi.stubGlobal("fetch", multiHub(SELF_P, {
      covered: "listed",
      vaults: [
        { name: "org-main", main: true, shared: false },
        { name: "org-board", shared: true },
      ],
    }, ["org-main", "org-board"]));
    listPending(SELF_P, "theirs");

    const next = await finishStep("code", "s-auto");
    expect("pick" in next).toBe(true);
    if (!("pick" in next)) return;
    expect(next.pick.askMine).toBe(false);
    expect(next.pick.home).toBe(false);
    expect(next.pick.mine).toEqual([]);

    await next.pick.go([], "org-main");
    await completeOpen(SELF_P);
    expect(whoseOf({ issuer: SELF_P.issuer, vault: "org-main" })).toBe("theirs");
    expect(whoseOf({ issuer: SELF_P.issuer, vault: "org-board" })).toBe("theirs");
    // a vault there alone isn't running the hub: one made there later is someone else's
    expect(runsHub(SELF_P.hub)).toBe(false);
    expect(opensAs(SELF_P.hub, "made-later").whose).toBe("theirs");
  });

  it("ambiguous shared/admin hub without main: true still prompts on PickVaults and never silently marks foreign vaults as mine", async () => {
    vi.stubGlobal("fetch", multiHub(SELF_P, {
      covered: "all",
      vaults: [
        { name: "kitchen" },
        { name: "letters" },
        { name: "pantry" },
      ],
    }, ["kitchen", "letters", "pantry"]));
    listPending(SELF_P, "mine");

    const next = await finishStep("code", "s-auto");
    expect("pick" in next).toBe(true);
    if (!("pick" in next)) return;
    expect(next.pick.askMine).toBe(true);
    expect(next.pick.vaults).toEqual(["kitchen", "letters", "pantry"]);
  });

  it("respects an existing explicit 'theirs' mark on this device even if the server later reports main: true on that vault", async () => {
    setWhose({ issuer: SELF_P.issuer, vault: "aaron" }, "theirs");
    vi.stubGlobal("fetch", multiHub(SELF_P, {
      covered: "all",
      vaults: [
        { name: "aaron", main: true, shared: false },
        { name: "work", shared: false },
      ],
    }, ["aaron", "work"]));
    listPending(SELF_P, "mine");

    const next = await finishStep("code", "s-auto");
    expect("pick" in next).toBe(true);
    if (!("pick" in next)) return;
    expect(next.pick.mine).toEqual(["work"]);
  });
});

describe("native shell Cloud shared-only account and startShared (P0-1 & P0-2)", () => {
  afterEach(() => { delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__; });

  it("in native shell on Cloud when an account has only shared vaults, directs the user to their browser instead of starting a doomed sign-in (P0-2)", async () => {
    (window as unknown as { __TAURI_INTERNALS__?: { invoke: (cmd: string) => Promise<unknown> } }).__TAURI_INTERNALS__ = {
      invoke: async (cmd: string) => {
        if (cmd === "vault_tokens_put" || cmd === "vault_tokens_drop") return null;
        if (cmd === "vault_tokens_get") return {};
        throw new Error(`unexpected invoke ${cmd}`);
      },
    };
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
      if (url === `${HUB}/oauth/token`) return json({ access_token: "acc", refresh_token: "ref", scope: "account:u1:vaults:*:read", token_type: "Bearer" });
      if (url === `${HUB}/oauth/revoke`) return new Response("", { status: 200 });
      if (url === `${HUB}/account/mcp`) {
        const call = JSON.parse(String(init?.body)) as { params: { name: string } };
        if (call.params.name === "list-vaults") {
          return json({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: JSON.stringify({ vaults: [], shared: [{ name: "recipes", level: "read", may: "read" }] }) }] } });
        }
      }
      return new Response("not here", { status: 404 });
    }));
    listingStep("mine");

    await expect(finishStep("code", "s1")).rejects.toThrow(/browser/i);
  });

  it("startShared sets back to /vault?vault=<key> so OAuth returns directly to the shared vault (P0-1)", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
      if (url === `${HUB}/.well-known/parachute-account`) return json({ issuer: HUB, account_mcp_endpoint: `${HUB}/account/mcp`, vault_url_template: `${HUB}/vault/{name}`, door: "cloud" });
      if (url === `${HUB}/.well-known/oauth-authorization-server`) return json({ issuer: HUB, authorization_endpoint: `${HUB}/oauth/authorize`, token_endpoint: `${HUB}/oauth/token`, registration_endpoint: `${HUB}/oauth/register`, code_challenge_methods_supported: ["S256"] });
      if (url === `${HUB}/oauth/register`) return json({ client_id: "c2" }, 201);
      return new Response("not here", { status: 404 });
    }));
    await startShared(HUB, "recipes", "read");
    const pending = JSON.parse(localStorage.getItem(PENDING)!) as { back?: string };
    expect(pending.back).toBe("/vault?vault=recipes");
  });
});

describe("multi-vault invite target (NEW-4)", () => {
  it("opens the invited vault directly instead of alphabetically first across a page sign-in list step", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
      if (url === `${SELF_HUB}/.well-known/parachute-account`) return json({ issuer: SELF_HUB, account_mcp_endpoint: `${SELF_HUB}/account/mcp`, vault_url_template: `${SELF_HUB}/vault/{name}` });
      if (url === `${SELF_HUB}/.well-known/oauth-authorization-server`) return json({ issuer: SELF_HUB, authorization_endpoint: `${SELF_HUB}/oauth/authorize`, token_endpoint: `${SELF_HUB}/oauth/token`, registration_endpoint: `${SELF_HUB}/oauth/register`, revocation_endpoint: `${SELF_HUB}/oauth/revoke`, code_challenge_methods_supported: ["S256"] });
      if (url === `${SELF_HUB}/oauth/register`) return json({ client_id: "c2" }, 201);
      if (url === `${SELF_HUB}/oauth/token`) return json({ access_token: "acc", refresh_token: "ref", scope: "account:vaults", token_type: "Bearer" });
      if (url === `${SELF_HUB}/oauth/revoke`) return new Response("", { status: 200 });
      if (url === `${SELF_HUB}/account/mcp`) {
        const call = JSON.parse(String(init?.body)) as { params: { name: string } };
        if (call.params.name === "list-vaults") {
          return json({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: JSON.stringify({ covered: "listed", vaults: [{ name: "handbook" }, { name: "studio" }] }) }] } });
        }
      }
      return new Response("not here", { status: 404 });
    }));

    const firstStep = await startSignIn(SELF_HUB, "theirs", false, "studio");
    expect("go" in firstStep).toBe(true);
    const listPendingNow = JSON.parse(localStorage.getItem(PENDING)!) as { state: string };

    const secondStep = await finishStep("code", listPendingNow.state);
    expect("pick" in secondStep).toBe(false);
    expect("go" in secondStep).toBe(true);
    if (!("go" in secondStep)) return;
    const authUrl = new URL(secondStep.go);
    expect(authUrl.searchParams.get("vault")).toBe("studio");
    const openPending = JSON.parse(localStorage.getItem(PENDING)!) as { vault?: string; back?: string };
    expect(openPending.vault).toBe("studio");
    expect(openPending.back).toBe("/vault?vault=studio");

    const done = await completeOpen(SELF_P);
    expect("done" in done).toBe(true);
    if (!("done" in done)) return;
    expect(done.done.vault).toBe("studio");
    expect(done.back).toBe("/vault?vault=studio");
    expect(whoseOf({ issuer: SELF_P.issuer, vault: "studio" })).toBe("theirs");
    expect(whoseOf({ issuer: SELF_P.issuer, vault: "handbook" })).toBe("theirs");
  });

  it("opens the invited vault when the hub lists it as shared beside vaults of the person's own", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
      if (url === `${SELF_HUB}/.well-known/parachute-account`) return json({ issuer: SELF_HUB, account_mcp_endpoint: `${SELF_HUB}/account/mcp`, vault_url_template: `${SELF_HUB}/vault/{name}` });
      if (url === `${SELF_HUB}/.well-known/oauth-authorization-server`) return json({ issuer: SELF_HUB, authorization_endpoint: `${SELF_HUB}/oauth/authorize`, token_endpoint: `${SELF_HUB}/oauth/token`, registration_endpoint: `${SELF_HUB}/oauth/register`, revocation_endpoint: `${SELF_HUB}/oauth/revoke`, code_challenge_methods_supported: ["S256"] });
      if (url === `${SELF_HUB}/oauth/register`) return json({ client_id: "c2" }, 201);
      if (url === `${SELF_HUB}/oauth/token`) return json({ access_token: "acc", refresh_token: "ref", scope: "account:vaults", token_type: "Bearer" });
      if (url === `${SELF_HUB}/oauth/revoke`) return new Response("", { status: 200 });
      if (url === `${SELF_HUB}/account/mcp`) {
        const call = JSON.parse(String(init?.body)) as { params: { name: string } };
        if (call.params.name === "list-vaults") {
          return json({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: JSON.stringify({ covered: "listed", vaults: [{ name: "notes" }], shared: [{ name: "studio", level: "write" }] }) }] } });
        }
      }
      return new Response("not here", { status: 404 });
    }));

    const firstStep = await startSignIn(SELF_HUB, "theirs", false, "studio");
    expect("go" in firstStep).toBe(true);
    const listPendingNow = JSON.parse(localStorage.getItem(PENDING)!) as { state: string };

    const secondStep = await finishStep("code", listPendingNow.state);
    expect("pick" in secondStep).toBe(false);
    expect("go" in secondStep).toBe(true);
    if (!("go" in secondStep)) return;
    const authUrl = new URL(secondStep.go);
    expect(authUrl.searchParams.get("vault")).toBe("studio");
    expect(authUrl.searchParams.get("scope")).toContain("vault:studio:write");
    const openPending = JSON.parse(localStorage.getItem(PENDING)!) as { vault?: string; back?: string };
    expect(openPending.vault).toBe("studio");
    expect(openPending.back).toBe("/vault?vault=studio");

    const done = await completeOpen(SELF_P);
    expect("done" in done).toBe(true);
    if (!("done" in done)) return;
    expect(done.done.vault).toBe("studio");
    expect(done.back).toBe("/vault?vault=studio");
    expect(whoseOf({ issuer: SELF_P.issuer, vault: "studio" })).toBe("theirs");
  });

  it("opens the invited vault directly with a key on a multi-vault hub and disambiguates colliding vault keys", async () => {
    // Existing vault named "studio" on another hub forces keyFor() to disambiguate SELF_HUB's "studio"
    saveVault({
      issuer: "https://other.example",
      vault: "studio",
      tokenEndpoint: "https://other.example/oauth/token",
      clientId: "c0",
      accessToken: "t0",
      scope: "vault:studio:read",
      addedAt: "2026-12-01T00:00:00Z",
    });
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
      if (url === `${SELF_HUB}/.well-known/parachute-account`) return json({ issuer: SELF_HUB, account_mcp_endpoint: `${SELF_HUB}/account/mcp`, vault_url_template: `${SELF_HUB}/vault/{name}` });
      if (url === `${SELF_HUB}/.well-known/oauth-authorization-server`) return json({ issuer: SELF_HUB, authorization_endpoint: `${SELF_HUB}/oauth/authorize`, token_endpoint: `${SELF_HUB}/oauth/token`, registration_endpoint: `${SELF_HUB}/oauth/register`, code_challenge_methods_supported: ["S256"] });
      if (url === `${SELF_HUB}/oauth/register`) return json({ client_id: "c2" }, 201);
      return new Response("not here", { status: 404 });
    }));
    (window as unknown as { __TAURI_INTERNALS__?: { invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> } }).__TAURI_INTERNALS__ = {
      invoke: async (cmd: string, args?: Record<string, unknown>) => {
        if (cmd === "hub_vaults") return { vaults: ["handbook", "studio"], all: false };
        if (cmd === "key_sign_in") return { go: String(args?.next ?? "") };
        throw new Error(`unexpected invoke ${cmd}`);
      },
    };

    try {
      const next = await startSignIn(SELF_HUB, "theirs", true, "studio");
      expect("pick" in next).toBe(false);
      expect("go" in next).toBe(true);
      if (!("go" in next)) return;
      const authUrl = new URL(next.go);
      expect(authUrl.searchParams.get("vault")).toBe("studio");
      const openPending = JSON.parse(sessionStorage.getItem(PENDING)!) as { vault?: string; back?: string };
      expect(openPending.vault).toBe("studio");
      expect(openPending.back).toBe(`/vault?${new URLSearchParams({ vault: "studio@self.example" })}`);
    } finally {
      delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    }
  });
});

describe("personal Cloudflare door preservation", () => {
  afterEach(() => { delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__; });

  it("preserves door: 'personal' and publicOrigin on VaultRecord without triggering Cloud browser-only block", async () => {
    const personalIssuer = "https://id.me.example";
    const personalPublic = "https://notes.me.example";
    const personalP: Parachute = {
      hub: personalIssuer,
      issuer: personalIssuer,
      publicOrigin: personalPublic,
      accountMcp: `${personalPublic}/account/mcp`,
      vaultTemplate: `${personalPublic}/vault/{name}`,
      door: "personal",
    };
    (window as unknown as { __TAURI_INTERNALS__?: { invoke: (cmd: string) => Promise<unknown> } }).__TAURI_INTERNALS__ = {
      invoke: async (cmd: string) => {
        if (cmd === "vault_tokens_put" || cmd === "vault_tokens_drop") return null;
        if (cmd === "vault_tokens_get") return {};
        throw new Error(`unexpected invoke ${cmd}`);
      },
    };
    listPending(personalP, "mine", "s-personal-list");
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
      if (url === `${personalIssuer}/.well-known/parachute-account`) return json({ issuer: personalIssuer, door: "personal", bound_origins: [personalIssuer, personalPublic], account_mcp_endpoint: `${personalPublic}/account/mcp`, vault_url_template: `${personalPublic}/vault/{name}` });
      if (url === `${personalIssuer}/oauth/token`) return json({ access_token: "acc", refresh_token: "ref", scope: "account:u1:vaults:*:read", token_type: "Bearer" });
      if (url === `${personalIssuer}/oauth/revoke`) return new Response("", { status: 200 });
      if (url === `${personalPublic}/account/mcp`) {
        const call = JSON.parse(String(init?.body)) as { params: { name: string } };
        if (call.params.name === "list-vaults") {
          return json({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: JSON.stringify({ vaults: [], shared: [{ name: "recipes", level: "read", may: "read" }] }) }] } });
        }
      }
      if (url === `${personalIssuer}/.well-known/oauth-authorization-server`) {
        return json({ issuer: personalIssuer, authorization_endpoint: `${personalIssuer}/oauth/authorize`, token_endpoint: `${personalIssuer}/oauth/token`, registration_endpoint: `${personalIssuer}/oauth/register`, revocation_endpoint: `${personalIssuer}/oauth/revoke`, code_challenge_methods_supported: ["S256"] });
      }
      if (url === `${personalIssuer}/oauth/register`) return json({ client_id: "c-personal" }, 201);
      return new Response("not here", { status: 404 });
    }));

    const next = await finishStep("code", "s-personal-list");
    expect("go" in next).toBe(true);
    const done = await completeOpen(personalP);
    expect("done" in done).toBe(true);
    if (!("done" in done)) return;
    expect(done.done.issuer).toBe(personalIssuer);
    expect(done.done.door).toBe("personal");
    expect(done.done.publicOrigin).toBe(personalPublic);
    expect(done.done.url).toBe(`${personalPublic}/vault/recipes`);
  });

  it.each(["personal", "cloud"] as const)("its owner with no vault yet is told where to make one, not to ask the owner or go to Parachute Cloud (door: %s)", async (door) => {
    const at = "https://id.example";
    listPending({ hub: at, issuer: at, accountMcp: `${at}/account/mcp`, vaultTemplate: `${at}/vault/{name}`, door }, "mine", "s-empty");
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { "content-type": "application/json" } });
      if (String(input) === `${at}/oauth/token`) return json({ access_token: "acc", refresh_token: "ref", scope: "account:u1:vaults:*:read", token_type: "Bearer" });
      if (String(input) === `${at}/account/mcp`) return json({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: JSON.stringify({ vaults: [] }) }] } });
      return new Response("", { status: 404 });
    }));
    await expect(finishStep("code", "s-empty")).rejects.toThrow("Make one on your Parachute's own page");
    // and the same with the key, whose listing comes first
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ issuer: at, door }), { status: 200 })));
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = { invoke: async (cmd: string) => { if (cmd === "hub_vaults") return { vaults: [], all: true }; throw new Error(cmd); } };
    await expect(startSignIn(at, "mine", true)).rejects.toMatchObject({ code: "no_vaults", message: expect.stringContaining("Make one on your Parachute's own page") });
  });
});

describe("a personal door reached by its public name (T-1137)", () => {
  const ISSUER = "https://id.me.example";
  const PUBLIC = "https://notes.me.example";
  const shell = () => window as unknown as { __TAURI_INTERNALS__?: { invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> } };
  afterEach(() => { delete shell().__TAURI_INTERNALS__; });

  let listed = [ISSUER, PUBLIC];
  let missing = false;
  let granted = "vault:home:read vault:home:write";
  function door(seen: string[]) {
    // both names answer the same descriptor (one worker); OAuth is on the issuer alone
    listed = [ISSUER, PUBLIC];
    missing = false;
    granted = "vault:home:read vault:home:write";
    const descriptor = () => ({ issuer: ISSUER, door: "personal", bound_origins: listed, account_mcp_endpoint: `${ISSUER}/account/mcp`, vault_url_template: `${ISSUER}/vault/{name}` });
    return vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      seen.push(url);
      const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
      if (url === `${PUBLIC}/.well-known/parachute-account` || url === `${ISSUER}/.well-known/parachute-account`) return missing ? new Response("no", { status: 404 }) : json(descriptor());
      if (url === `${ISSUER}/.well-known/oauth-authorization-server`) return json({ issuer: ISSUER, authorization_endpoint: `${ISSUER}/oauth/authorize`, token_endpoint: `${ISSUER}/oauth/token`, registration_endpoint: `${ISSUER}/oauth/register`, code_challenge_methods_supported: ["S256"] });
      if (url === `${ISSUER}/oauth/register`) return json({ client_id: "c-personal" }, 201);
      if (url === `${ISSUER}/oauth/token`) return json({ access_token: "v-acc", refresh_token: "v-ref", scope: granted, token_type: "Bearer" });
      return new Response("not here", { status: 404 });
    });
  }
  /** The shell as door.rs answers: a key request signs for the hub it is given, and the sign-in's next step must be on that
   *  same origin (`next_path`), else `bad_hub`. */
  function keyDoor(asked: { cmd: string; hub: unknown }[], vaults = ["home"]) {
    shell().__TAURI_INTERNALS__ = {
      invoke: async (cmd, args) => {
        asked.push({ cmd, hub: args?.hub });
        if (cmd === "hub_vaults") return { vaults, all: true };
        if (cmd === "hub_home_records") return null;
        if (cmd === "key_sign_in") {
          if (new URL(String(args?.next)).origin !== new URL(String(args?.hub)).origin) throw { code: "bad_hub", message: "The sign-in's next step isn't on that Parachute." };
          return { go: String(args?.next) };
        }
        if (cmd === "vault_tokens_put" || cmd === "vault_tokens_drop") return null;
        if (cmd === "vault_tokens_get") return {};
        throw new Error(`unexpected invoke ${cmd}`);
      },
    };
  }

  it("signs in with the key on the issuer, keeps one record keyed by it, and shows the public name", async () => {
    const seen: string[] = [];
    const asked: { cmd: string; hub: unknown }[] = [];
    vi.stubGlobal("fetch", door(seen));
    keyDoor(asked);
    const next = await startSignIn(PUBLIC, "mine", true);
    expect("go" in next).toBe(true);
    if (!("go" in next)) return;
    expect(new URL(next.go).origin).toBe(ISSUER);
    // the key door is only ever asked for the issuer: the public name is never signed for
    expect(asked.map((a) => a.hub)).toEqual(asked.map(() => ISSUER));
    expect(asked.map((a) => a.cmd)).toContain("key_sign_in");
    const pending = JSON.parse(sessionStorage.getItem(PENDING)!) as { state: string };
    const done = await finishStep("code", pending.state);
    expect("done" in done).toBe(true);
    if (!("done" in done)) return;
    expect(done.done).toMatchObject({ issuer: ISSUER, vault: "home", door: "personal", publicOrigin: PUBLIC });
    expect(runsHub(ISSUER)).toBe(true);
    expect(runsHub(PUBLIC)).toBe(false);

    // signing in again by the issuer's own address (a later ask for the vault): still one record, the public name kept
    asked.length = 0;
    const again = await startSignIn(ISSUER, "mine", true);
    if (!("go" in again)) throw new Error("expected a sign-in");
    const p2 = JSON.parse(sessionStorage.getItem(PENDING)!) as { state: string };
    const done2 = await finishStep("code", p2.state);
    if (!("done" in done2)) throw new Error("expected the vault");
    const kept = JSON.parse(localStorage.getItem("parachute.vaults.v1")!) as { issuer: string; publicOrigin?: string }[];
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ issuer: ISSUER, publicOrigin: PUBLIC });

    // the door no longer lists that name: the next sign-in drops it, from every vault kept on that door
    // (kept by 0.9.1, when a personal door said "cloud": it reads as the door says now, too)
    saveVault({ issuer: ISSUER, vault: "work", tokenEndpoint: `${ISSUER}/oauth/token`, clientId: "c", accessToken: "t", scope: "", addedAt: "", door: "cloud", publicOrigin: PUBLIC, url: `${PUBLIC}/vault/work` });
    listed = [ISSUER];
    await startSignIn(ISSUER, "mine", true);
    const p3 = JSON.parse(sessionStorage.getItem(PENDING)!) as { state: string };
    await finishStep("code", p3.state);
    const after = JSON.parse(localStorage.getItem("parachute.vaults.v1")!) as { vault: string; publicOrigin?: string; door?: string; url?: string }[];
    expect(after.map((v) => v.vault).sort()).toEqual(["home", "work"]);
    expect(after.map((v) => v.publicOrigin)).toEqual([undefined, undefined]);
    expect(after.map((v) => v.door)).toEqual(["personal", "personal"]);
    // and no vault there keeps its address on the dropped name (its token would go there)
    expect(after.map((v) => v.url)).toEqual([undefined, undefined]);

    // a sign-in while the door answers no descriptor (404: read as a plain hub) changes no other vault kept there
    missing = true;
    await startSignIn(ISSUER, "mine", true);
    const p4 = JSON.parse(sessionStorage.getItem(PENDING)!) as { state: string };
    await finishStep("code", p4.state);
    const later = JSON.parse(localStorage.getItem("parachute.vaults.v1")!) as { vault: string; door?: string }[];
    expect(later.find((v) => v.vault === "work")?.door).toBe("personal");
    // nor the vault signed in to: one door reads one way
    expect(later.map((v) => v.door)).toEqual(["personal", "personal"]);
  });

  it("a door that answers no descriptor (404) is still the door it was, and lists no public name: a vault new here reads as the others there", async () => {
    vi.stubGlobal("fetch", door([]));
    keyDoor([]);
    missing = true;
    granted = "vault:home:read"; // what a plain hub's sign-in asks of a vault it doesn't know as the person's home
    saveVault({ issuer: ISSUER, vault: "work", tokenEndpoint: `${ISSUER}/oauth/token`, clientId: "c", accessToken: "t", scope: "", addedAt: "", door: "personal", publicOrigin: PUBLIC, url: `${PUBLIC}/vault/work` });
    const read = () => JSON.parse(localStorage.getItem("parachute.vaults.v1")!) as { vault: string; door?: string; publicOrigin?: string; url?: string }[];
    const signIn = async () => {
      await startSignIn(ISSUER, "mine", true);
      const p = JSON.parse(sessionStorage.getItem(PENDING)!) as { state: string };
      const done = await finishStep("code", p.state);
      if (!("done" in done)) throw new Error("expected the vault");
      return done.done;
    };
    const home = await signIn();
    // no token goes to a name nothing lists now
    expect(home).toMatchObject({ vault: "home", door: "personal" });
    expect(read().map((v) => [v.door, v.publicOrigin, v.url])).toEqual([["personal", undefined, undefined], ["personal", undefined, undefined]]);
    // one kept by 0.9.1 says "cloud": a vault new here takes the door they all run ("personal" beside it)
    saveVault({ issuer: ISSUER, vault: "old", tokenEndpoint: `${ISSUER}/oauth/token`, clientId: "c", accessToken: "t", scope: "", addedAt: "", door: "cloud" });
    removeVault(home.key);
    const fresh = await signIn();
    expect(fresh.door).toBe("personal");
    expect(fresh.publicOrigin).toBeUndefined();
    // nor a door they don't all run
    saveVault({ issuer: ISSUER, vault: "plain", tokenEndpoint: `${ISSUER}/oauth/token`, clientId: "c", accessToken: "t", scope: "", addedAt: "" });
    removeVault(fresh.key);
    expect((await signIn()).door).toBeUndefined();
  });

  it("a public name withdrawn while the person was on the door's pages is not written back at the end (Codex r2 N2)", async () => {
    const fetched = door([]);
    // the door advertises its vaults on the public name, and goes on doing so
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => String(input).endsWith("/.well-known/parachute-account")
      ? missing ? new Response("no", { status: 404 }) : says ? says() : Response.json({ issuer: ISSUER, door: "personal", bound_origins: listed, vault_url_template: `${PUBLIC}/vault/{name}` }) : fetched(input)));
    keyDoor([]);
    let says: (() => Response) | null = null;
    const signIn = async (meanwhile: () => void | Promise<unknown>, together = true) => {
      localStorage.clear(); says = null; listed = [ISSUER, PUBLIC]; missing = false;
      await startSignIn(PUBLIC, "mine", true);
      saveVault({ issuer: ISSUER, vault: "work", tokenEndpoint: `${ISSUER}/oauth/token`, clientId: "c", accessToken: "t", scope: "", addedAt: "", door: "personal", publicOrigin: PUBLIC, url: `${PUBLIC}/vault/work` });
      await meanwhile();
      const done = await finishStep("code", (JSON.parse(sessionStorage.getItem(PENDING)!) as { state: string }).state);
      if (!("done" in done)) throw new Error("expected the vault");
      // every vault kept on that door goes the same way
      const work = (JSON.parse(localStorage.getItem("parachute.vaults.v1")!) as { vault: string; url?: string; publicOrigin?: string }[]).find((v) => v.vault === "work")!;
      if (together) expect([work.publicOrigin, work.url]).toEqual([done.done.publicOrigin, done.done.url?.replace("home", "work")]);
      return [done.done.publicOrigin, done.done.url, done.done.door];
    };
    expect(await signIn(() => {})).toEqual([PUBLIC, `${PUBLIC}/vault/home`, "personal"]);
    expect(await signIn(() => { listed = [ISSUER]; })).toEqual([undefined, undefined, "personal"]);
    expect(await signIn(() => { missing = true; })).toEqual([undefined, undefined, "personal"]);
    // one that no longer speaks for itself lists nothing; one that only couldn't answer just then didn't say no
    expect(await signIn(() => { says = () => new Response(null, { status: 302, headers: { location: "https://evil.example" } }); })).toEqual([undefined, undefined, "personal"]);
    // (nor one that calls itself another door by then: the token is the first one's)
    const NEXT = "https://id.next.example";
    expect(await signIn(() => { says = () => Response.json({ issuer: NEXT, door: "personal", bound_origins: [NEXT, ISSUER] }); })).toEqual([undefined, undefined, "personal"]);
    expect((JSON.parse(localStorage.getItem("parachute.vaults.v1")!) as { issuer: string }[]).map((v) => v.issuer)).toEqual([ISSUER, ISSUER]);
    const cut = () => new Response(new ReadableStream({ start(c) { c.error(new DOMException("late", "TimeoutError")); } }), { headers: { "content-type": "application/json" } });
    // one that couldn't answer didn't say no, but nothing says yes either: this sign-in goes by the issuer only (Codex r3
    // N1), and what is kept of the door's other vaults stays
    const read = (v: string) => (JSON.parse(localStorage.getItem("parachute.vaults.v1")!) as { vault: string; url?: string; publicOrigin?: string }[]).find((x) => x.vault === v)!;
    for (const silent of [cut, () => new Response("busy", { status: 503 })]) {
      // withdrawn by another read while the person was away, then no answer at the end
      expect(await signIn(async () => { listed = [ISSUER]; await describeDoor(ISSUER); says = silent; })).toEqual([undefined, undefined, "personal"]);
      // never withdrawn: the other vault is left as it was
      expect(await signIn(() => { says = silent; }, false)).toEqual([undefined, undefined, "personal"]);
      expect([read("work").publicOrigin, read("work").url]).toEqual([PUBLIC, `${PUBLIC}/vault/work`]);
      // signed in to again: the name kept of it stays its name, and its token goes to the issuer until the door is read again
      expect(await signIn(() => { saveVault({ issuer: ISSUER, vault: "home", tokenEndpoint: `${ISSUER}/oauth/token`, clientId: "c", accessToken: "t", scope: "", addedAt: "", door: "personal", publicOrigin: PUBLIC, url: `${PUBLIC}/vault/home` }); says = silent; }, false)).toEqual([PUBLIC, undefined, "personal"]);
      says = null;
      await describeDoor(ISSUER);
      expect(read("home").url).toBe(`${PUBLIC}/vault/home`);
    }
  });

  it("the first vault is made where the door says when its name is typed, not where it said when the sign-in ended (Codex r3 N1)", async () => {
    const hub = door([]), made: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/.well-known/parachute-account")) return Response.json({ issuer: ISSUER, door: "personal", bound_origins: listed, account_mcp_endpoint: `${PUBLIC}/account/mcp`, vault_url_template: `${PUBLIC}/vault/{name}` });
      if (url.endsWith("/account/mcp")) {
        const tool = (JSON.parse(String(init?.body)) as { params: { name: string } }).params.name;
        if (tool === "create-vault") made.push(url);
        return Response.json({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: JSON.stringify(tool === "create-vault" ? { name: "first" } : { vaults: [] }) }] } });
      }
      return hub(input);
    }));
    granted = "account:u1:vaults:*:read account:u1:vault-create";
    await startSignIn(PUBLIC, "mine", false);
    const step = await finishStep("code", (JSON.parse(localStorage.getItem(PENDING)!) as { state: string }).state);
    if (!("first" in step)) throw new Error("expected the first vault");
    listed = [ISSUER];
    await step.first.make("first");
    expect(made).toEqual([`${ISSUER}/account/mcp`]);
  });

  it("a guest's sign-in never takes the place of the owner's, whichever vault it would open (Codex r2 N1)", async () => {
    vi.stubGlobal("fetch", door([]));
    keyDoor([]);
    const own = (vault: string, accessToken = "owner") => setWhose(saveVault({ issuer: ISSUER, vault, tokenEndpoint: `${ISSUER}/oauth/token`, clientId: "c", accessToken, refreshToken: "owner-r", scope: "", addedAt: "" }), "mine");
    const kept = () => listVaults().map((v) => [v.vault, v.accessToken]);
    own("home");
    // the invited vault isn't listed (the invite was taken back): the one listed is the owner's
    await expect(startSignIn(PUBLIC, "theirs", true, "team")).rejects.toThrow(/doesn't reach team/);
    expect(kept()).toEqual([["home", "owner"]]);
    // nor another vault in the place of the one asked for, when that one is the owner's
    keyDoor([], ["home", "recipes"]);
    own("home");
    await expect(startSignIn(PUBLIC, "theirs", true, "home")).rejects.toThrow(/home's owner/);
    localStorage.clear(); forgetWhoseCache();
    const list = await startSignIn(PUBLIC, "theirs", false, "home");
    expect("go" in list).toBe(true);
    own("home");
    const listing = vi.fn(globalThis.fetch);
    let listedNow: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === `${ISSUER}/account/mcp`) return Response.json({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: JSON.stringify({ vaults: listedNow.map((name) => ({ name })), shared: [{ name: "home", level: "read" }, { name: "recipes", level: "read" }] }) }] } });
      return listing(input, init);
    }));
    granted = "account:u1:vaults:*:read";
    await expect(finishStep("code", (JSON.parse(sessionStorage.getItem(PENDING)!) as { state: string }).state)).rejects.toThrow(/home's owner/);
    localStorage.clear(); forgetWhoseCache();
    listedNow = ["home", "garden"];
    await startSignIn(PUBLIC, "theirs", false, "home");
    own("home");
    await expect(finishStep("code", (JSON.parse(sessionStorage.getItem(PENDING)!) as { state: string }).state)).rejects.toThrow(/home's owner/);
    keyDoor([]);
    // and one that became the owner's here while the guest was on the hub's pages, or a vault added with no invite
    // (made-up tokens naming who signed in)
    const as = (sub: string) => `x.${btoa(JSON.stringify({ sub }))}.x`;
    const hub = vi.fn(door([]));
    let who = "guest", token: string | null = null;
    const revoked: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === `${ISSUER}/oauth/token`) return Response.json({ access_token: token ?? as(who), refresh_token: "guest-r", scope: "vault:home:read", token_type: "Bearer" });
      if (url === `${ISSUER}/oauth/revoke`) { revoked.push(new URLSearchParams(String(init?.body)).get("token") ?? ""); return new Response("{}"); }
      if (url === `${ISSUER}/.well-known/oauth-authorization-server`) return Response.json({ ...await (await hub(input)).json() as object, revocation_endpoint: `${ISSUER}/oauth/revoke` });
      return hub(input);
    }));
    for (const invited of ["home", undefined]) {
      localStorage.clear(); forgetWhoseCache();
      await startSignIn(PUBLIC, "theirs", true, invited);
      own("home", as("owner"));
      await expect(finishStep("code", (JSON.parse(sessionStorage.getItem(PENDING)!) as { state: string }).state)).rejects.toBeInstanceOf(OwnedHere);
      expect(kept()).toEqual([["home", as("owner")]]);
    }
    // a token that names no one, the owner's or the guest's, can't be told from another person's: refused, and said (Codex r3 N2)
    for (const [mine, theirs] of [["owner", as("guest")], [as("owner"), "guest"], ["owner", "guest"], ["", as("owner")], [`x.${btoa("{}")}.x`, as("owner")]]) {
      localStorage.clear(); forgetWhoseCache();
      token = theirs;
      await startSignIn(PUBLIC, "theirs", true);
      own("home", mine);
      await tokensKept();
      const before = localStorage.getItem("parachute.vaults.v1");
      revoked.length = 0;
      await expect(finishStep("code", (JSON.parse(sessionStorage.getItem(PENDING)!) as { state: string }).state)).rejects.toThrow(/couldn't tell whether.*sign in again as yours/i);
      expect(localStorage.getItem("parachute.vaults.v1")).toBe(before);
      // the refused one is ended at the hub, never the owner's
      await vi.waitFor(() => expect(revoked).toContain("guest-r"));
      expect(revoked).not.toContain("owner-r");
    }
    token = null;
    localStorage.clear(); forgetWhoseCache();
    own("home", as("owner"));
    // the owner's own sign-in, answering "someone else's", is taken, and the vault stays theirs (e2e/parachutes.spec.ts)
    who = "owner";
    await startSignIn(PUBLIC, "theirs", true);
    const same = await finishStep("code", (JSON.parse(sessionStorage.getItem(PENDING)!) as { state: string }).state);
    expect("done" in same).toBe(true);
    expect(whoseOf({ issuer: ISSUER, vault: "home" })).toBe("mine");
    vi.stubGlobal("fetch", door([]));
    // their own sign-in there again is as before
    granted = "vault:home:read vault:home:write";
    const again = await startSignIn(ISSUER, "mine", true);
    expect("go" in again).toBe(true);
    await finishStep("code", (JSON.parse(sessionStorage.getItem(PENDING)!) as { state: string }).state);
    expect(kept()).toEqual([["home", "v-acc"]]);
  });

  it("fails the sign-in visibly on a device when the key store refuses to save tokens, writes nothing to localStorage, and revokes the new token", async () => {
    const revoked: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
      if (url === `${ISSUER}/.well-known/parachute-account`) return json({ issuer: ISSUER, door: "personal", bound_origins: [ISSUER], account_mcp_endpoint: `${ISSUER}/account/mcp`, vault_url_template: `${ISSUER}/vault/{name}` });
      if (url === `${ISSUER}/.well-known/oauth-authorization-server`) return json({ issuer: ISSUER, authorization_endpoint: `${ISSUER}/oauth/authorize`, token_endpoint: `${ISSUER}/oauth/token`, registration_endpoint: `${ISSUER}/oauth/register`, revocation_endpoint: `${ISSUER}/oauth/revoke`, code_challenge_methods_supported: ["S256"] });
      if (url === `${ISSUER}/oauth/register`) return json({ client_id: "c-personal" }, 201);
      if (url === `${ISSUER}/oauth/token`) return json({ access_token: "secret-acc", refresh_token: "secret-ref", scope: "vault:home:read vault:home:write", token_type: "Bearer" });
      if (url === `${ISSUER}/oauth/revoke`) { revoked.push(new URLSearchParams(String(init?.body)).get("token") ?? ""); return new Response("", { status: 200 }); }
      return new Response("not here", { status: 404 });
    }));
    shell().__TAURI_INTERNALS__ = {
      invoke: async (cmd, args) => {
        if (cmd === "hub_vaults") return { vaults: ["home"], all: true };
        if (cmd === "hub_home_records") return null;
        if (cmd === "key_sign_in") return { go: String(args?.next) };
        if (cmd === "vault_tokens_put") throw new Error("keyring locked");
        throw new Error(`unexpected invoke ${cmd}`);
      },
    };
    const next = await startSignIn(ISSUER, "mine", true);
    expect("go" in next).toBe(true);
    const pending = JSON.parse(sessionStorage.getItem(PENDING)!) as { state: string };
    await expect(finishStep("code", pending.state)).rejects.toThrow(/key store/i);
    expect(localStorage.getItem("parachute.vaults.v1")).toBeNull();
    await vi.waitFor(() => expect(revoked.sort()).toEqual(["secret-acc", "secret-ref"]));
  });

  it("does not revoke a timed-out re-sign-in immediately, restores prior tokens if the late put lands, then revokes the new token", async () => {
    const kept: Record<string, { accessToken: string; refreshToken?: string }> = {
      [`${ISSUER} home`]: { accessToken: "old-acc", refreshToken: "old-ref" },
    };
    const revoked: string[] = [];
    let tokenCalls = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
      if (url === `${ISSUER}/.well-known/parachute-account`) return json({ issuer: ISSUER, door: "personal", bound_origins: [ISSUER], account_mcp_endpoint: `${ISSUER}/account/mcp`, vault_url_template: `${ISSUER}/vault/{name}` });
      if (url === `${ISSUER}/.well-known/oauth-authorization-server`) return json({ issuer: ISSUER, authorization_endpoint: `${ISSUER}/oauth/authorize`, token_endpoint: `${ISSUER}/oauth/token`, registration_endpoint: `${ISSUER}/oauth/register`, revocation_endpoint: `${ISSUER}/oauth/revoke`, code_challenge_methods_supported: ["S256"] });
      if (url === `${ISSUER}/oauth/register`) return json({ client_id: "c-personal" }, 201);
      if (url === `${ISSUER}/oauth/token`) {
        tokenCalls++;
        return json(tokenCalls === 1
          ? { access_token: "old-acc", refresh_token: "old-ref", scope: "vault:home:read vault:home:write", token_type: "Bearer" }
          : { access_token: "new-acc", refresh_token: "new-ref", scope: "vault:home:read vault:home:write", token_type: "Bearer" });
      }
      if (url === `${ISSUER}/oauth/revoke`) { revoked.push(new URLSearchParams(String(init?.body)).get("token") ?? ""); return new Response("", { status: 200 }); }
      return new Response("not here", { status: 404 });
    }));
    let releaseLate = () => {};
    let holdNext = false;
    shell().__TAURI_INTERNALS__ = {
      invoke: async (cmd, args) => {
        if (cmd === "hub_vaults") return { vaults: ["home"], all: true };
        if (cmd === "hub_home_records") return null;
        if (cmd === "key_sign_in") return { go: String(args?.next) };
        if (cmd === "vault_tokens_get") return structuredClone(kept);
        if (cmd === "vault_tokens_put") {
          const tokens = structuredClone(args?.tokens as Record<string, { accessToken: string; refreshToken?: string }>);
          if (holdNext) {
            holdNext = false;
            await new Promise<void>((r) => { releaseLate = r; });
          }
          Object.assign(kept, tokens);
          return null;
        }
        if (cmd === "vault_tokens_drop") { delete kept[String(args?.slot)]; return null; }
        throw new Error(`unexpected invoke ${cmd}`);
      },
    };
    // first sign-in succeeds
    await startSignIn(ISSUER, "mine", true);
    await finishStep("code", (JSON.parse(sessionStorage.getItem(PENDING)!) as { state: string }).state);
    expect(kept[`${ISSUER} home`]).toMatchObject({ accessToken: "old-acc", refreshToken: "old-ref", issuedAt: expect.any(Number) });

    // second sign-in times out, then its late put lands
    await startSignIn(ISSUER, "mine", true);
    const p2 = JSON.parse(sessionStorage.getItem(PENDING)!) as { state: string };
    vi.useFakeTimers();
    try {
      holdNext = true;
      const done = finishStep("code", p2.state);
      const check = expect(done).rejects.toThrow(/didn't answer/i);
      await vi.advanceTimersByTimeAsync(5000);
      await check;
      expect(revoked).toEqual([]);
      releaseLate();
      await vi.waitFor(() => expect(kept[`${ISSUER} home`]).toMatchObject({ accessToken: "old-acc", refreshToken: "old-ref", issuedAt: expect.any(Number) }));
      await vi.waitFor(() => expect(revoked.sort()).toEqual(["new-acc", "new-ref"]));
      await tokensKept();
    } finally { vi.useRealTimers(); }
  });
});
