// P0-1: In Settings › Vaults, a Cloud vault that is someone else's shows Take a copy and Leave actions,
// when Cloud answers not_owner or 403 on /people.
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Settings from "./Settings";
import { listVaults, saveVault } from "../vault/store";
import { forgetWhoseCache, setWhose } from "../vault/whose";

beforeEach(() => { localStorage.clear(); forgetWhoseCache(); });
afterEach(() => { cleanup(); localStorage.clear(); forgetWhoseCache(); vi.unstubAllGlobals(); });

describe("Settings › Vaults for a Cloud shared vault (P0-1)", () => {
  it("shows Take a copy and Leave even when /people returns 403, and Leave signs out cleanly", async () => {
    const rec = saveVault({
      issuer: "https://cloud.parachute.computer",
      vault: "recipes",
      tokenEndpoint: "https://cloud.parachute.computer/oauth/token",
      clientId: "c1",
      accessToken: "t1",
      scope: "vault:recipes:read",
      addedAt: "2026-12-07T00:00:00Z",
      door: "cloud",
    });
    setWhose(rec, "theirs");

    const seen: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      seen.push(`${init?.method ?? "GET"} ${new URL(url).pathname}`);
      if (url.endsWith("/people")) return new Response(JSON.stringify({ error: "forbidden" }), { status: 403, headers: { "content-type": "application/json" } });
      if (url.endsWith("/membership") && init?.method === "DELETE") return new Response(JSON.stringify({ left: true }), { status: 200, headers: { "content-type": "application/json" } });
      return new Response(null, { status: 404 });
    }));

    render(
      <MemoryRouter initialEntries={["/settings/vaults"]}>
        <Routes>
          <Route path="/settings/:page" element={<Settings />} />
        </Routes>
      </MemoryRouter>,
    );

    const copyBtn = await screen.findByRole("button", { name: /Take a copy of recipes/i });
    const leaveBtn = await screen.findByRole("button", { name: /^Leave recipes$/i });
    expect(copyBtn).toBeTruthy();
    expect(leaveBtn).toBeTruthy();

    fireEvent.click(leaveBtn);
    const confirmLeave = await screen.findByRole("button", { name: /Leave recipes now/i });
    fireEvent.click(confirmLeave);

    await waitFor(() => expect(seen).toContain("DELETE /account/vaults/recipes/membership"));
    await waitFor(() => expect(listVaults()).toHaveLength(0));
  });
});
