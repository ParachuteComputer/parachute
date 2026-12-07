// The invite page a person opens from Parachute Cloud's mail (T-476 demo snag 5): it names who invites them by the name
// the owner gave, never the owner's sign-in address, even from a Cloud that still sends it (`from_email`).
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import AcceptInvite from "./AcceptInvite";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState(null, "", "/"); });

describe("an invite by email", () => {
  it("shows the owner's chosen name and not their address", async () => {
    window.history.replaceState(null, "", "/invite#c0de-made-up-invite-code");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ vault: "Recipes", from: "Wren", from_email: "wren.owner@example.com", name: "Priya", can: "read and write", email: "priya@example.com", expires_at: "2026-12-08T00:00:00Z", join: "email" })));
    const view = render(<MemoryRouter><AcceptInvite /></MemoryRouter>);
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(view.container.textContent).toContain("Wren invites you to Recipes, a vault on");
    expect(view.container.textContent).not.toMatch(/notebook/i);
    expect(view.container.textContent).not.toContain("wren.owner@example.com");
  });
});

// A read-only invite (T-476 sims) said "Your changes show under the name Priya", for someone who can make no changes.
const code = "A".repeat(43);
function invite(can: "read" | "write") {
  window.history.pushState({}, "", `/invite#${code}`);
  vi.stubGlobal("fetch", (async () => new Response(JSON.stringify({ vault: "shared", from: "Mara", name: "Priya", can, expires_at: "2026-12-07T00:00:00.000Z", join: "email", email: "priya@example.com" }))) as unknown as typeof fetch);
  render(<MemoryRouter><AcceptInvite /></MemoryRouter>);
}

describe("an invite by email says what it gives", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.pushState({}, "", "/"); });
  it("can only read: no word of changes made under a name", async () => {
    invite("read");
    const said = (await screen.findByText(/You can read everything in it/)).textContent ?? "";
    expect(said).not.toMatch(/change/i);
    expect(said).toContain("Mara can end your access any time");
  });
  it("can change: their changes show under the name they were given", async () => {
    invite("write");
    expect((await screen.findByText(/You can read and change everything in it/)).textContent).toContain("Your changes show under the name Priya");
  });
});
