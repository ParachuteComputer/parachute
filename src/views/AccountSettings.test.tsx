// Settings › Your account › Your name (T-641): reads from GET /account/summary and saves via PUT /account/display-name,
// and hides cleanly when GET /account/summary omits display_name or returns 404.
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AccountSettings from "./AccountSettings";
import { forgetHosted } from "../vault/hosted";
import { saveVault } from "../vault/store";

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); forgetHosted(); });
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); forgetHosted(); vi.unstubAllGlobals(); });

function setupCloud(issuer: string) {
  sessionStorage.setItem("parachute.hosted.v1", JSON.stringify({ issuer }));
  sessionStorage.setItem("parachute.hosted.v1.cloud", "1");
  saveVault({
    issuer,
    vault: "home",
    tokenEndpoint: `${issuer}/oauth/token`,
    clientId: "c1",
    accessToken: "t1",
    scope: "vault:home:write",
    addedAt: "2026-12-08T00:00:00Z",
    door: "cloud",
  });
}

describe("AccountSettings › Your name (T-641)", () => {
  it("reads display_name from GET /account/summary and saves via PUT /account/display-name", async () => {
    const issuer = "https://acct-c2.example";
    setupCloud(issuer);
    const calls: { call: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ call: `${method} ${url.pathname}`, body });
      if (method === "GET" && url.pathname === "/account/summary") {
        return new Response(JSON.stringify({ email: "aaron@example.com", handle: "aaron", display_name: "Aaron", plan: "free" }), { status: 200 });
      }
      if (method === "PUT" && url.pathname === "/account/display-name") {
        return new Response(JSON.stringify({ display_name: (body as { display_name: string }).display_name.replace(/ +/g, " ") }), { status: 200 });
      }
      return new Response(null, { status: 404 });
    }));

    render(<MemoryRouter><AccountSettings /></MemoryRouter>);

    const input = await screen.findByLabelText("Your name, as the people you share with see it");
    expect((input as HTMLInputElement).value).toBe("Aaron");

    fireEvent.change(input, { target: { value: "  Mara   B  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await screen.findByText("Saved.");
    expect(calls.filter((c) => c.call.startsWith("GET /account/summary"))).toHaveLength(1);
    expect(calls.find((c) => c.call === "PUT /account/display-name")?.body).toEqual({ display_name: "Mara   B" });
    // the name as Cloud kept it, and Save has nothing left to do
    expect((input as HTMLInputElement).value).toBe("Mara B");
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("hides Your name when GET /account/summary omits display_name", async () => {
    const issuer = "https://acct-older.example";
    setupCloud(issuer);
    let summaryAsked = false;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname === "/account/summary") {
        summaryAsked = true;
        return new Response(JSON.stringify({ email: "aaron@example.com", handle: "aaron", plan: "free" }), { status: 200 });
      }
      return new Response(null, { status: 404 });
    }));

    render(<MemoryRouter><AccountSettings /></MemoryRouter>);

    await waitFor(() => expect(summaryAsked).toBe(true));
    await act(() => new Promise((r) => setTimeout(r, 50))); // the answer settles before it's judged
    expect(screen.queryByRole("heading", { name: "Your name" })).toBeNull();
  });

  it("hides Your name when GET /account/summary returns 404", async () => {
    const issuer = "https://acct-404.example";
    setupCloud(issuer);
    let summaryAsked = false;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname === "/account/summary") summaryAsked = true;
      return new Response(null, { status: 404 });
    }));

    render(<MemoryRouter><AccountSettings /></MemoryRouter>);

    await waitFor(() => expect(summaryAsked).toBe(true));
    await act(() => new Promise((r) => setTimeout(r, 50))); // the answer settles before it's judged
    expect(screen.queryByRole("heading", { name: "Your name" })).toBeNull();
  });
});
