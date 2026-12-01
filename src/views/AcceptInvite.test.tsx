// The invite page a person opens from Parachute Cloud's mail (T-476 demo snag 5): it names who invites them by the name
// the owner gave, never the owner's sign-in address, even from a Cloud that still sends it (`from_email`).
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import AcceptInvite from "./AcceptInvite";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState(null, "", "/"); });

describe("an invite by email", () => {
  it("shows the owner's chosen name and not their address", async () => {
    window.history.replaceState(null, "", "/invite#c0de-made-up-invite-code");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ vault: "Recipes", from: "Wren", from_email: "wren.owner@example.com", name: "Priya", can: "read and write", email: "priya@example.com", expires_at: "2026-12-08T00:00:00Z", join: "email" })));
    const view = render(<MemoryRouter><AcceptInvite /></MemoryRouter>);
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(view.container.textContent).toContain("Wren invites you to Recipes");
    expect(view.container.textContent).not.toContain("wren.owner@example.com");
  });
});
