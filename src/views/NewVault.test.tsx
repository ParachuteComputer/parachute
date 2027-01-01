// P1-4 + T-684: NewVault Cloud slug rules (underscores -> hyphens, max 63 chars), quiet helper hint,
// invalid Latin slug explanation, form state preservation + refusal recovery from OAuthCallback,
// clear 2-way vault vs topic choice (plus legacy ?who=people / ?who=apart compatibility), and landing on Sharing.
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import NewVault, { nameFrom } from "./NewVault";
import OAuthCallback from "./OAuthCallback";
import { saveVault } from "../vault/store";
import { forgetWhoseCache, setWhose } from "../vault/whose";
import { finishStep } from "../vault/signInFlow";

const CLOUD_HUB = "https://cloud.parachute.computer";
const PENDING_PREFIX = "parachute.oauth.pending.";
const pendingKey = (state: string) => `${PENDING_PREFIX}${state}`;
const latestPending = (store: Storage = localStorage): Record<string, unknown> | null => {
  for (let i = 0; i < store.length; i++) {
    const k = store.key(i);
    if (k && k.startsWith(PENDING_PREFIX)) return JSON.parse(store.getItem(k)!) as Record<string, unknown>;
  }
  return null;
};

function seedCloudHome() {
  const rec = saveVault({
    issuer: CLOUD_HUB,
    vault: "home",
    tokenEndpoint: `${CLOUD_HUB}/oauth/token`,
    clientId: "c1",
    accessToken: "t1",
    scope: "vault:home:read vault:home:write",
    addedAt: "2026-12-07T00:00:00Z",
    door: "cloud",
  });
  setWhose(rec, "mine");
  return rec;
}

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); forgetWhoseCache(); });
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); forgetWhoseCache(); vi.unstubAllGlobals(); });

describe("NewVault Cloud rules and error recovery (P1-4)", () => {
  it("normalizes underscores to hyphens and caps at 63 chars on a Cloud hub", () => {
    expect(nameFrom("mara_recipes", true)).toBe("mara-recipes");
    expect(nameFrom("___my_cool_vault", true)).toBe("my-cool-vault");
    expect(nameFrom("a".repeat(70), true)).toHaveLength(63);
    expect(nameFrom("a".repeat(70), true)).toMatch(/^[a-z0-9][a-z0-9-]{1,62}$/);
  });

  it("shows the quiet Cloud helper hint and explains when a typed name yields no valid Latin slug", () => {
    seedCloudHome();
    render(
      <MemoryRouter initialEntries={["/vaults/new"]}>
        <Routes>
          <Route path="/vaults/new" element={<NewVault />} />
        </Routes>
      </MemoryRouter>,
    );

    // Defaults to a separate vault so the name field and Cloud hint are visible immediately
    expect(screen.getAllByRole("radio")).toHaveLength(2);
    expect((screen.getByLabelText(/A separate space \(for people, clients, or an AI\)/) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText(/Anyone or any AI you give access to sees only this vault, never your other vaults\./)).toBeTruthy();
    expect(screen.getByText(/Names are shared across Parachute Cloud, so make it yours \(for example, mara-recipes\)\./)).toBeTruthy();

    const input = screen.getByLabelText("Its name");
    fireEvent.change(input, { target: { value: "🎉日本語" } });
    expect((screen.getByRole("button", { name: "Make the vault" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/letters.*numbers/i)).toBeTruthy();
  });

  it("on a personal door (T-1137) keeps Cloud's workers' name rule, without the line about names shared across Cloud", () => {
    const me = "https://me.workers.example";
    const rec = saveVault({ issuer: me, vault: "home", tokenEndpoint: `${me}/oauth/token`, clientId: "c1", accessToken: "t1", scope: "vault:home:read vault:home:write", addedAt: "2026-12-07T00:00:00Z", door: "personal" });
    setWhose(rec, "mine");
    render(<MemoryRouter initialEntries={["/vaults/new"]}><Routes><Route path="/vaults/new" element={<NewVault />} /></Routes></MemoryRouter>);
    expect(screen.queryByText(/Names are shared across Parachute Cloud/)).toBeNull();
    fireEvent.change(screen.getByLabelText("Its name"), { target: { value: "my_notes" } });
    expect(screen.getByText("my-notes")).toBeTruthy();
  });

  it("maps legacy ?who=people and ?who=apart URLs cleanly to the separate vault choice", () => {
    seedCloudHome();
    for (const legacy of ["people", "apart"]) {
      cleanup();
      render(
        <MemoryRouter initialEntries={[`/vaults/new?who=${legacy}`]}>
          <Routes>
            <Route path="/vaults/new" element={<NewVault />} />
          </Routes>
        </MemoryRouter>,
      );
      expect((screen.getByLabelText(/A separate space \(for people, clients, or an AI\)/) as HTMLInputElement).checked).toBe(true);
    }
  });

  it("preserves typed name, audience, and description in back and passes share: true for new vaults", async () => {
    seedCloudHome();
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
      if (url === `${CLOUD_HUB}/.well-known/parachute-account`) return json({ issuer: CLOUD_HUB, account_mcp_endpoint: `${CLOUD_HUB}/account/mcp`, vault_url_template: `${CLOUD_HUB}/vault/{name}`, door: "cloud" });
      if (url === `${CLOUD_HUB}/.well-known/oauth-authorization-server`) return json({ issuer: CLOUD_HUB, authorization_endpoint: `${CLOUD_HUB}/oauth/authorize`, token_endpoint: `${CLOUD_HUB}/oauth/token`, registration_endpoint: `${CLOUD_HUB}/oauth/register`, code_challenge_methods_supported: ["S256"] });
      if (url === `${CLOUD_HUB}/oauth/register`) return json({ client_id: "c2" }, 201);
      return new Response("not found", { status: 404 });
    }));
    // prevent jsdom navigation error
    const assign = vi.fn();
    Object.defineProperty(window, "location", { value: { ...window.location, assign, replace: assign }, writable: true });

    render(
      <MemoryRouter initialEntries={["/vaults/new"]}>
        <Routes>
          <Route path="/vaults/new" element={<NewVault />} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText("Its name"), { target: { value: "mara_recipes" } });
    fireEvent.change(screen.getByLabelText(/What it's for/), { target: { value: "Family meals" } });
    fireEvent.click(screen.getByRole("button", { name: "Make the vault" }));

    await waitFor(() => expect(latestPending()).not.toBeNull());
    const pending = latestPending() as {
      back?: string;
      make?: { name: string; line?: string; share?: boolean };
    };
    expect(pending.make).toMatchObject({ name: "mara-recipes", line: "Family meals", share: true });
    expect(pending.back).toContain("/vaults/new?");
    const backParams = new URLSearchParams(pending.back!.split("?")[1]);
    expect(backParams.get("who")).toBe("vault");
    expect(backParams.get("name")).toBe("mara_recipes");
    expect(backParams.get("line")).toBe("Family meals");
  });

  it("lands directly on Sharing when finishStep creates a vault with make.share: true", async () => {
    const P = { hub: CLOUD_HUB, issuer: CLOUD_HUB, accountMcp: `${CLOUD_HUB}/account/mcp`, vaultTemplate: `${CLOUD_HUB}/vault/{name}`, door: "cloud" as const };
    localStorage.setItem(pendingKey("s-share"), JSON.stringify({
      parachute: P, step: "list", why: "open", how: "page", whose: "mine",
      make: { name: "mara-recipes", line: "Family meals", share: true },
      back: "/vaults/new?who=vault&name=mara-recipes",
      issuer: CLOUD_HUB, tokenEndpoint: `${CLOUD_HUB}/oauth/token`, revocationEndpoint: `${CLOUD_HUB}/oauth/revoke`,
      clientId: "c1", codeVerifier: "v", state: "s-share", redirectUri: "http://localhost/oauth/callback", startedAt: Date.now(),
    }));
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
      if (url === `${CLOUD_HUB}/oauth/token`) return json({ access_token: "acc", refresh_token: "ref", scope: "account:u1:vaults:*:write account:u1:vault-create", token_type: "Bearer" });
      if (url === `${CLOUD_HUB}/oauth/revoke`) return new Response("", { status: 200 });
      if (url === `${CLOUD_HUB}/account/mcp`) {
        const call = JSON.parse(String(init?.body)) as { params: { name: string; arguments: { name?: string } } };
        if (call.params.name === "create-vault") return json({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: JSON.stringify({ name: call.params.arguments.name, vault_id: "v1" }) }] } });
      }
      if (url === `${CLOUD_HUB}/.well-known/oauth-authorization-server`) return json({ issuer: CLOUD_HUB, authorization_endpoint: `${CLOUD_HUB}/oauth/authorize`, token_endpoint: `${CLOUD_HUB}/oauth/token`, registration_endpoint: `${CLOUD_HUB}/oauth/register`, revocation_endpoint: `${CLOUD_HUB}/oauth/revoke`, code_challenge_methods_supported: ["S256"] });
      if (url === `${CLOUD_HUB}/oauth/register`) return json({ client_id: "c2" }, 201);
      return new Response("not found", { status: 404 });
    }));

    const next = await finishStep("code", "s-share");
    expect("go" in next).toBe(true);
    const openPending = latestPending() as { back?: string };
    expect(openPending.back).toBe("/vault?vault=mara-recipes&show=sharing");
  });

  it("Go back from OAuthCallback after create-vault refusal restores form inputs and shows the refusal under the name field", async () => {
    seedCloudHome();
    const P = { hub: CLOUD_HUB, issuer: CLOUD_HUB, accountMcp: `${CLOUD_HUB}/account/mcp`, vaultTemplate: `${CLOUD_HUB}/vault/{name}`, door: "cloud" as const };
    const back = `/vaults/new?${new URLSearchParams({ who: "people", name: "recipes", line: "Family meals", hub: CLOUD_HUB })}`;
    localStorage.setItem(pendingKey("s-refused"), JSON.stringify({
      parachute: P, step: "list", why: "open", how: "page", whose: "mine",
      make: { name: "recipes", line: "Family meals", share: true }, back,
      issuer: CLOUD_HUB, tokenEndpoint: `${CLOUD_HUB}/oauth/token`, revocationEndpoint: `${CLOUD_HUB}/oauth/revoke`,
      clientId: "c1", codeVerifier: "v", state: "s-refused", redirectUri: "http://localhost/oauth/callback", startedAt: Date.now(),
    }));
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
      if (url === `${CLOUD_HUB}/oauth/token`) return json({ access_token: "acc", refresh_token: "ref", scope: "account:u1:vaults:*:write account:u1:vault-create", token_type: "Bearer" });
      if (url === `${CLOUD_HUB}/oauth/revoke`) return new Response("", { status: 200 });
      if (url === `${CLOUD_HUB}/account/mcp`) {
        const call = JSON.parse(String(init?.body)) as { params: { name: string } };
        if (call.params.name === "create-vault") return json({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: "That vault name is already taken." } });
      }
      return new Response("not found", { status: 404 });
    }));

    render(
      <MemoryRouter initialEntries={["/oauth/callback?code=c1&state=s-refused"]}>
        <Routes>
          <Route path="/oauth/callback" element={<OAuthCallback />} />
          <Route path="/vaults/new" element={<NewVault />} />
        </Routes>
      </MemoryRouter>,
    );

    const goBack = await screen.findByRole("link", { name: "Go back" });
    fireEvent.click(goBack);

    const nameInput = (await screen.findByLabelText("Its name")) as HTMLInputElement;
    const lineInput = screen.getByLabelText(/What it's for/) as HTMLInputElement;
    expect(nameInput.value).toBe("recipes");
    expect(lineInput.value).toBe("Family meals");
    expect((screen.getByLabelText(/A separate space \(for people, clients, or an AI\)/) as HTMLInputElement).checked).toBe(true);

    const alert = screen.getByRole("alert");
    expect(alert.textContent).toBe("That vault name is already taken.");
    // Refusal appears right under the name field (before the "What it's for" field)
    expect(Boolean(nameInput.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(Boolean(alert.compareDocumentPosition(lineInput) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
  });
});
