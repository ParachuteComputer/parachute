// P0-1: A guest with only a shared vault landing on /vault or /vault?vault=<key> never hits
// "Sign in to a vault of yours first." — they land cleanly on their shared vault's notes.
// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import OfficialRoute from "./OfficialRoute";
import { saveVault } from "../vault/store";
import { forgetWhoseCache, setWhose } from "../vault/whose";

function Where() {
  const l = useLocation();
  return <p data-testid="where">{`${l.pathname}${l.search}`}</p>;
}

function mount(path: string, which: "vault" | "capture" = "vault") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/vault" element={<OfficialRoute which={which} />} />
        <Route path="/capture" element={<OfficialRoute which="capture" />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => { localStorage.clear(); forgetWhoseCache(); });
afterEach(() => { cleanup(); localStorage.clear(); forgetWhoseCache(); });

describe("OfficialRoute for guest with only a shared vault (P0-1)", () => {
  it("redirects /vault?vault=<key> to /v/<key> when holding only a shared vault", () => {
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

    mount(`/vault?vault=${encodeURIComponent(rec.key)}`);
    expect(screen.queryByText(/Sign in to a vault of yours first/)).toBeNull();
    expect(screen.getByTestId("where").textContent).toBe(`/v/${encodeURIComponent(rec.key)}`);
  });

  it("redirects /vault (no query) to the shared vault when holding only a shared vault", () => {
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

    mount("/vault");
    expect(screen.queryByText(/Sign in to a vault of yours first/)).toBeNull();
    expect(screen.getByTestId("where").textContent).toBe(`/v/${encodeURIComponent(rec.key)}`);
  });

  it("redirects /vault?vault=<key>&record=<id> to the note view when holding only a shared vault", () => {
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

    mount(`/vault?vault=${encodeURIComponent(rec.key)}&record=note123`);
    expect(screen.getByTestId("where").textContent).toBe(`/v/${encodeURIComponent(rec.key)}/n/note123`);
  });

  it("a record in a vault not held here: the held vault, without the record", () => {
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

    mount("/vault?vault=elsewhere&record=note123");
    expect(screen.getByTestId("where").textContent).toBe(`/v/${encodeURIComponent(rec.key)}`);
  });

  it("still prompts when no vaults are held at all", () => {
    mount("/vault");
    expect(screen.getByText(/Sign in to a vault of yours first/)).toBeTruthy();
  });
});
