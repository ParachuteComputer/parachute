// The sign-in's return page (OAuthCallback.tsx), reached again after the app moved on from it (Back on a phone: T-476
// walk, dev 08b, iris 06). It goes into the app, never "This sign-in has expired or was already used. Start again."
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import OAuthCallback from "./OAuthCallback";
import { saveVault } from "../vault/store";

afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); vi.unstubAllGlobals(); });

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
    // the hub's token address: its code is already used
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
});
