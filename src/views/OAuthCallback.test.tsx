// The sign-in's return page (OAuthCallback.tsx), reached again after the app moved on from it (Back on a phone: T-476
// walk, dev 08b, iris 06). It goes into the app, never "This sign-in has expired or was already used. Start again."
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import OAuthCallback from "./OAuthCallback";
import * as hubPage from "../vault/hubPage";
import * as signInFlow from "../vault/signInFlow";
import { readHosted } from "../vault/hosted";
import { saveVault } from "../vault/store";

const pendingKey = (state: string) => `parachute.oauth.pending.${state}`;

afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** The app's routes around the return page, entered at it (`at`); where it is now is written out as `at:<path>`. */
function Where() { return <p>at:{useLocation().pathname}</p>; }
function app(at: string) {
  render(<MemoryRouter initialEntries={[at]}><Routes>
    <Route path="/oauth/callback" element={<OAuthCallback />} />
    <Route path="*" element={null} />
  </Routes><Where /></MemoryRouter>);
}
const where = () => screen.getByText(/^at:/).textContent;

describe("the sign-in's return page", () => {
  it("reached again by Back, after its sign-in finished here: into the app, not a dead page", async () => {
    saveVault({ issuer: "https://hub.example", vault: "home", tokenEndpoint: "https://hub.example/oauth/token", clientId: "c", accessToken: "t", scope: "", addedAt: "" });
    // the sign-in this tab started (as beginSignIn leaves it), and the hub's token address, which refuses its code
    localStorage.setItem(pendingKey("s1"), JSON.stringify({ parachute: { hub: "https://hub.example", issuer: "https://hub.example", accountMcp: "https://hub.example/account/mcp", vaultTemplate: "https://hub.example/vault/{name}" },
      step: "open", vault: "home", level: "read", why: "signin", how: "page", issuer: "https://hub.example", tokenEndpoint: "https://hub.example/oauth/token", clientId: "c", codeVerifier: "v", state: "s1", redirectUri: "http://localhost/oauth/callback", startedAt: Date.now() }));
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400, headers: { "content-type": "application/json" } }));
    // the first visit takes the return (whatever came of it)
    app("/oauth/callback?code=c1&state=s1");
    await waitFor(() => expect(where() === "at:/" || !!screen.queryByRole("alert")).toBe(true));
    cleanup();
    // Back to it
    app("/oauth/callback?code=c1&state=s1");
    await waitFor(() => expect(where()).toBe("at:/"));
    expect(screen.queryByText(/expired or was already used/)).toBeNull();
  });

  it("a return this tab never took still says it can't be used", async () => {
    app("/oauth/callback?code=c2&state=never-started");
    expect((await screen.findByRole("alert")).textContent).toMatch(/expired or was already used/);
  });

  it("shows plain Parachute wording on denied or failed sign-in without hub or raw OAuth codes", async () => {
    app("/oauth/callback?error=access_denied");
    const denied = (await screen.findByRole("alert")).textContent ?? "";
    expect(denied).toBe("You said no on your Parachute. Nothing changed.");
    expect(denied).not.toMatch(/\bhub\b|access_denied/i);
    cleanup();

    localStorage.setItem(pendingKey("s2"), JSON.stringify({ parachute: { hub: "https://hub.example", issuer: "https://hub.example", accountMcp: "https://hub.example/account/mcp", vaultTemplate: "https://hub.example/vault/{name}" },
      step: "open", vault: "home", level: "read", why: "signin", how: "page", issuer: "https://hub.example", tokenEndpoint: "https://hub.example/oauth/token", clientId: "c", codeVerifier: "v", state: "s2", redirectUri: "http://localhost/oauth/callback", startedAt: Date.now() }));
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400, headers: { "content-type": "application/json" } }));
    app("/oauth/callback?code=c2&state=s2");
    const failed = (await screen.findByRole("alert")).textContent ?? "";
    expect(failed).toContain("expired or was already used");
    expect(failed).not.toMatch(/\bhub\b|invalid_grant|\b400\b/i);
  });

  it("maps error=invalid_scope on Parachute Cloud in the installed app to a clear browser handoff message (P0-2)", async () => {
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    sessionStorage.setItem(pendingKey("s-cloud"), JSON.stringify({
      parachute: { hub: "https://cloud.parachute.computer", issuer: "https://cloud.parachute.computer", accountMcp: "https://my.parachute.computer/account/mcp", vaultTemplate: "https://my.parachute.computer/vault/{name}", door: "cloud" },
      step: "open", vault: "recipes", level: "read", why: "open", how: "page",
      issuer: "https://cloud.parachute.computer", tokenEndpoint: "https://cloud.parachute.computer/oauth/token",
      clientId: "parachute-app", codeVerifier: "v", state: "s-cloud", redirectUri: "http://127.0.0.1:47219/oauth/callback", startedAt: Date.now(),
    }));
    app("/oauth/callback?error=invalid_scope&state=s-cloud");
    const msg = (await screen.findByRole("alert")).textContent ?? "";
    expect(msg).toBe("Parachute Cloud opens a vault shared with you in the browser for now.");
    expect(screen.getByRole("button", { name: "Open Parachute Cloud" })).toBeTruthy();
    cleanup();

    sessionStorage.setItem(pendingKey("s-box"), JSON.stringify({
      parachute: { hub: "https://box.example", issuer: "https://box.example", accountMcp: "https://box.example/account/mcp", vaultTemplate: "https://box.example/vault/{name}" },
      step: "open", vault: "notes", level: "read", why: "open", how: "page",
      issuer: "https://box.example", tokenEndpoint: "https://box.example/oauth/token",
      clientId: "c", codeVerifier: "v", state: "s-box", redirectUri: "http://localhost/oauth/callback", startedAt: Date.now(),
    }));
    app("/oauth/callback?error=invalid_scope&state=s-box");
    expect((await screen.findByRole("alert")).textContent).toBe("Your Parachute stopped the sign-in. Nothing changed.");
    expect(screen.queryByRole("button", { name: "Open Parachute Cloud" })).toBeNull();
    cleanup();

    // in a browser, the browser is already where it opens: no handoff words
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    localStorage.setItem(pendingKey("s-web"), JSON.stringify({
      parachute: { hub: "https://cloud.parachute.computer", issuer: "https://cloud.parachute.computer", accountMcp: "https://my.parachute.computer/account/mcp", vaultTemplate: "https://my.parachute.computer/vault/{name}", door: "cloud" },
      step: "open", vault: "recipes", level: "read", why: "open", how: "page",
      issuer: "https://cloud.parachute.computer", tokenEndpoint: "https://cloud.parachute.computer/oauth/token",
      clientId: "parachute-web", codeVerifier: "v", state: "s-web", redirectUri: "http://localhost/oauth/callback", startedAt: Date.now(),
    }));
    app("/oauth/callback?error=invalid_scope&state=s-web");
    expect((await screen.findByRole("alert")).textContent).toBe("Your Parachute stopped the sign-in. Nothing changed.");
    expect(screen.queryByRole("button", { name: "Open Parachute Cloud" })).toBeNull();
  });

  it("offers an Open Parachute Cloud button when finishStep hands off to the browser in the installed app", async () => {
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    sessionStorage.setItem(pendingKey("s-shared-cloud"), JSON.stringify({
      parachute: { hub: "https://cloud.parachute.computer", issuer: "https://cloud.parachute.computer", accountMcp: "https://my.parachute.computer/account/mcp", vaultTemplate: "https://my.parachute.computer/vault/{name}", door: "cloud" },
      step: "list", why: "signin", whose: "mine", how: "page",
      issuer: "https://cloud.parachute.computer", tokenEndpoint: "https://cloud.parachute.computer/oauth/token",
      clientId: "parachute-app", codeVerifier: "v", state: "s-shared-cloud", redirectUri: "http://127.0.0.1:47219/oauth/callback", startedAt: Date.now(),
    }));
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/oauth/token")) {
        return new Response(JSON.stringify({ access_token: "tok", token_type: "Bearer", scope: "account:u1:vaults:*:read" }), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (url.endsWith("/account/mcp")) {
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: JSON.stringify({ vaults: [], shared: [{ name: "recipes", level: "read", may: "read" }] }) }] } }), { status: 200, headers: { "content-type": "application/json" } });
      }
      return new Response(null, { status: 404 });
    });
    app("/oauth/callback?code=c1&state=s-shared-cloud");
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Open Parachute Cloud in your browser");
    expect(screen.getByRole("button", { name: "Open Parachute Cloud" })).toBeTruthy();
  });

  it("offers an Open Parachute Cloud button when a signed-in Cloud account has no vault yet in the installed app", async () => {
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    sessionStorage.setItem(pendingKey("s-empty-cloud"), JSON.stringify({
      parachute: { hub: "https://cloud.parachute.computer", issuer: "https://cloud.parachute.computer", accountMcp: "https://my.parachute.computer/account/mcp", vaultTemplate: "https://my.parachute.computer/vault/{name}", door: "cloud" },
      step: "list", why: "signin", whose: "mine", how: "page",
      issuer: "https://cloud.parachute.computer", tokenEndpoint: "https://cloud.parachute.computer/oauth/token",
      clientId: "parachute-app", codeVerifier: "v", state: "s-empty-cloud", redirectUri: "http://127.0.0.1:47219/oauth/callback", startedAt: Date.now(),
    }));
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/oauth/token")) {
        return new Response(JSON.stringify({ access_token: "tok", token_type: "Bearer", scope: "account:u1:vaults:*:read" }), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (url.endsWith("/account/mcp")) {
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: JSON.stringify({ vaults: [] }) }] } }), { status: 200, headers: { "content-type": "application/json" } });
      }
      return new Response(null, { status: 404 });
    });
    app("/oauth/callback?code=c1&state=s-empty-cloud");
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Parachute Cloud's website");
    expect(screen.getByRole("button", { name: "Open Parachute Cloud" })).toBeTruthy();
  });

  it.each(["cloud", "personal"])("the owner of a door on their own Cloudflare (door: %s) with no vault yet gets a button to that door's page, never Parachute Cloud's", async (door) => {
    const opened: unknown[] = [];
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = { invoke: async (cmd: string, args: unknown) => { opened.push([cmd, args]); } };
    const at = "https://id.example";
    sessionStorage.setItem(pendingKey("s-own"), JSON.stringify({
      parachute: { hub: at, issuer: at, accountMcp: "https://notes.example/account/mcp", vaultTemplate: `${at}/vault/{name}`, door },
      step: "list", why: "signin", whose: "mine", how: "page", issuer: at, tokenEndpoint: `${at}/oauth/token`,
      clientId: "c", codeVerifier: "v", state: "s-own", redirectUri: "http://127.0.0.1:47219/oauth/callback", startedAt: Date.now(),
    }));
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => String(input).endsWith("/oauth/token") ? Response.json({ access_token: "tok", token_type: "Bearer", scope: "account:u1:vaults:*:read" })
      : String(input).endsWith("/account/mcp") ? Response.json({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: JSON.stringify({ vaults: [] }) }] } }) : new Response(null, { status: 404 }));
    app("/oauth/callback?code=c1&state=s-own");
    expect((await screen.findByRole("alert")).textContent).toContain("Make one on your Parachute's own page");
    expect(screen.queryByRole("button", { name: "Open Parachute Cloud" })).toBeNull();
    screen.getByRole("button", { name: "Open your Parachute" }).click();
    await waitFor(() => expect(opened).toContainEqual(["open_link", { url: "https://notes.example/console" }]));
  });

  it("in the browser, on the web app that door serves itself: the same words and button, not Parachute Cloud's", async () => {
    const at = window.location.origin, json = (b: unknown) => Response.json(b);
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => String(input).endsWith("/.well-known/parachute-account") ? json({ issuer: at, door: "cloud" })
      : String(input).endsWith("/oauth/token") ? json({ access_token: "tok", token_type: "Bearer", scope: "account:u1:vaults:*:read" })
      : String(input).endsWith("/account/mcp") ? json({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: JSON.stringify({ vaults: [] }) }] } }) : new Response(null, { status: 404 }));
    expect((await readHosted())?.cloud).toBe(true);
    localStorage.setItem(pendingKey("s-web"), JSON.stringify({
      parachute: { hub: at, issuer: at, accountMcp: "https://notes.example/account/mcp", vaultTemplate: `${at}/vault/{name}`, door: "cloud" },
      step: "list", why: "signin", whose: "mine", how: "page", issuer: at, tokenEndpoint: `${at}/oauth/token`,
      clientId: "c", codeVerifier: "v", state: "s-web", redirectUri: `${at}/oauth/callback`, startedAt: Date.now(),
    }));
    app("/oauth/callback?code=c1&state=s-web");
    expect((await screen.findByRole("alert")).textContent).toContain("Make one on your Parachute's own page");
    expect(screen.getByRole("button", { name: "Open your Parachute" })).toBeTruthy();
  });

  it("shows the error when goTo rejects after finishStep returns a hub page", async () => {
    const at = "https://box.example";
    localStorage.setItem(pendingKey("s-goto-fail"), JSON.stringify({
      parachute: { hub: at, issuer: at, accountMcp: `${at}/account/mcp`, vaultTemplate: `${at}/vault/{name}` },
      step: "list", why: "signin", whose: "mine", how: "page", issuer: at, tokenEndpoint: `${at}/oauth/token`,
      clientId: "c", codeVerifier: "v", state: "s-goto-fail", redirectUri: `${window.location.origin}/oauth/callback`, startedAt: Date.now(),
    }));
    vi.spyOn(signInFlow, "finishStep").mockResolvedValueOnce({ go: `${at}/oauth/authorize` });
    vi.spyOn(hubPage, "goTo").mockRejectedValueOnce(new Error("This device's key store couldn't save a renewed sign-in, so Parachute didn't leave this page. Unlock the key store and try again."));
    app("/oauth/callback?code=c1&state=s-goto-fail");
    expect((await screen.findByRole("alert")).textContent).toMatch(/Unlock the key store and try again/);
    expect(screen.queryByText("Asking your Parachute for your notes…")).toBeNull();
  });

  it("an error callback with missing or mismatched state leaves an active pending flow untouched, and a matching error clears only its own flow", async () => {
    const active = (state: string) => JSON.stringify({
      parachute: { hub: "https://hub.example", issuer: "https://hub.example", accountMcp: "https://hub.example/account/mcp", vaultTemplate: "https://hub.example/vault/{name}" },
      step: "open", vault: "home", level: "read", why: "signin", how: "page",
      issuer: "https://hub.example", tokenEndpoint: "https://hub.example/oauth/token",
      clientId: "c", codeVerifier: "v", state, redirectUri: "http://localhost/oauth/callback", startedAt: Date.now(),
    });
    localStorage.setItem(pendingKey("s-live"), active("s-live"));
    localStorage.setItem(pendingKey("s-denied"), active("s-denied"));

    app("/oauth/callback?error=access_denied");
    expect((await screen.findByRole("alert")).textContent).toBe("You said no on your Parachute. Nothing changed.");
    expect(localStorage.getItem(pendingKey("s-live"))).not.toBeNull();
    expect(localStorage.getItem(pendingKey("s-denied"))).not.toBeNull();
    cleanup();

    app("/oauth/callback?error=access_denied&state=other");
    expect((await screen.findByRole("alert")).textContent).toBe("You said no on your Parachute. Nothing changed.");
    expect(localStorage.getItem(pendingKey("s-live"))).not.toBeNull();
    expect(localStorage.getItem(pendingKey("s-denied"))).not.toBeNull();
    cleanup();

    app("/oauth/callback?error=access_denied&state=s-denied");
    expect((await screen.findByRole("alert")).textContent).toBe("You said no on your Parachute. Nothing changed.");
    expect(localStorage.getItem(pendingKey("s-denied"))).toBeNull();
    expect(localStorage.getItem(pendingKey("s-live"))).not.toBeNull();
  });

  it("rejects a corrupt pending record missing parachute without throwing", async () => {
    localStorage.setItem(pendingKey("s-corrupt"), JSON.stringify({
      step: "open", vault: "home", why: "signin", how: "page",
      issuer: "https://hub.example", tokenEndpoint: "https://hub.example/oauth/token",
      clientId: "c", codeVerifier: "v", state: "s-corrupt", redirectUri: "http://localhost/oauth/callback", startedAt: Date.now(),
    }));
    app("/oauth/callback?code=c1&state=s-corrupt");
    expect((await screen.findByRole("alert")).textContent).toMatch(/expired or was already used/);
    expect(localStorage.getItem(pendingKey("s-corrupt"))).toBeNull();
  });
});
