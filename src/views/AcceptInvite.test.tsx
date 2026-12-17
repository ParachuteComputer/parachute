// The invite page a person opens from Parachute Cloud's mail (T-476 demo snag 5): it names who invites them by the name
// the owner gave, never the owner's sign-in address, even from a Cloud that still sends it (`from_email`).
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import AcceptInvite from "./AcceptInvite";
import { saveVault } from "../vault/store";
import { forgetWhoseCache, setWhose } from "../vault/whose";
import * as sharing from "../vault/sharing";
import * as signInFlow from "../vault/signInFlow";
import * as hubPage from "../vault/hubPage";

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
    await screen.findByText(/You can read everything in it/);
    expect(screen.queryByText(/You'll appear as/)).toBeNull();
    const said = (await screen.findByText(/You can read everything in it/)).textContent ?? "";
    expect(said).not.toMatch(/change/i);
    expect(said).toContain("Mara can end your access any time");
  });
  it("can change: they appear under the name they were given", async () => {
    invite("write");
    expect((await screen.findByText(/You can read and change everything in it/)).textContent).toContain("Mara can end your access any time");
    expect(screen.getByText("You'll appear as Priya here.")).toBeTruthy();
  });
});

describe("AcceptInvite in the native shell (P0-2)", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    window.history.pushState({}, "", "/");
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  });

  it("offers an Open in browser button alongside the browser handoff message", async () => {
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    invite("read");
    await screen.findByText(/Open this invite in your browser for now/);
    expect(screen.getByRole("button", { name: "Open in browser" })).toBeTruthy();
  });
});

describe("AcceptInvite owner same-browser guard (P0-3)", () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
    sessionStorage.clear();
    forgetWhoseCache();
    vi.unstubAllGlobals();
    window.history.pushState({}, "", "/");
  });

  it("stops cleanly without calling joinInvite when this browser already holds the vault as mine", async () => {
    const rec = saveVault({
      issuer: window.location.origin,
      vault: "shared",
      tokenEndpoint: `${window.location.origin}/oauth/token`,
      clientId: "c1",
      accessToken: "t1",
      scope: "vault:shared:read vault:shared:write",
      addedAt: "2026-12-07T00:00:00Z",
      door: "cloud",
    });
    setWhose(rec, "mine");

    window.history.pushState({}, "", `/invite#${code}`);
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith("/account/invites/look")) {
        return Response.json({ vault: "shared", from: "Mara", name: "Priya", can: "write", expires_at: "2026-12-07T00:00:00.000Z", join: "email", email: "priya@example.com" });
      }
      if (url.endsWith("/account/invites/join")) {
        return Response.json({ email: "priya@example.com" });
      }
      return new Response(null, { status: 404 });
    }));

    render(<MemoryRouter><AcceptInvite /></MemoryRouter>);
    const joinBtn = await screen.findByRole("button", { name: "Join as priya@example.com" });
    fireEvent.click(joinBtn);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(
      "This browser is signed in as shared's owner. Open the invite in a private window or another browser to try it as priya@example.com.",
    );
    expect(calls.some((u) => u.endsWith("/account/invites/join"))).toBe(false);
  });
});

describe("AcceptInvite polish (P1-6)", () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
    sessionStorage.clear();
    forgetWhoseCache();
    vi.unstubAllGlobals();
    window.history.pushState({}, "", "/");
  });

  it("links Back to /, says 'on Parachute Cloud' for email invites, and persists mailed state in sessionStorage across reloads", async () => {
    window.history.pushState({}, "", `/invite#${code}`);
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/account/invites/look")) {
        return Response.json({ vault: "shared", from: "Mara", name: "Priya", can: "read", expires_at: "2026-12-07T00:00:00.000Z", join: "email", email: "priya@example.com" });
      }
      if (url.endsWith("/account/invites/join")) {
        return Response.json({ email: "priya@example.com" });
      }
      return new Response(null, { status: 404 });
    }));

    const first = render(<MemoryRouter><AcceptInvite /></MemoryRouter>);
    await screen.findByText(/Mara invites you to/);
    expect(first.container.textContent).toContain("on Parachute Cloud.");
    expect(screen.getByRole("link", { name: /Back/i }).getAttribute("href")).toBe("/");

    fireEvent.click(screen.getByRole("button", { name: "Join as priya@example.com" }));
    await screen.findByLabelText(/The code we mailed to priya@example\.com/);

    // Simulate switching to Mail app and tab reloading on mobile
    cleanup();
    render(<MemoryRouter><AcceptInvite /></MemoryRouter>);
    expect(await screen.findByLabelText(/The code we mailed to priya@example\.com/)).toBeTruthy();
  });

  it("shows 'Already joined? Open Parachute' link to / when an invite returns 404", async () => {
    window.history.pushState({}, "", `/invite#${code}`);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 404 })));

    render(<MemoryRouter><AcceptInvite /></MemoryRouter>);
    await screen.findByRole("alert");
    const openLink = screen.getByRole("link", { name: "Already joined? Open Parachute" });
    expect(openLink.getAttribute("href")).toBe("/");
  });
});

describe("AcceptInvite multi-vault hub target (NEW-4)", () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
    sessionStorage.clear();
    forgetWhoseCache();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    window.history.pushState({}, "", "/");
  });

  it("passes invite.vault to startSignIn when accepting a link invite on a multi-vault hub", async () => {
    const hub = "https://alice.example";
    const inviteCode = "B".repeat(43);
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === `${hub}/account/invites/look`) {
        return Response.json({ vault: "studio", from: "Alice", name: "Bob", can: "write", expires_at: "2026-12-20T00:00:00Z" });
      }
      return new Response(null, { status: 404 });
    }));
    const acceptSpy = vi.spyOn(sharing, "acceptWithKey").mockResolvedValue({
      vault: "studio",
      from: "Alice",
      name: "Bob",
      can: "write",
      expires_at: "2026-12-20T00:00:00Z",
    });
    const signInSpy = vi.spyOn(signInFlow, "startSignIn").mockResolvedValue({ go: `${hub}/oauth/authorize?vault=studio` });
    const goToSpy = vi.spyOn(hubPage, "goTo").mockResolvedValue();

    render(<MemoryRouter><AcceptInvite /></MemoryRouter>);
    const input = screen.getByLabelText(/The invite link/i);
    fireEvent.change(input, { target: { value: `${hub}/invite#${inviteCode}` } });
    fireEvent.click(screen.getByRole("button", { name: "Read the invite" }));

    const acceptBtn = await screen.findByRole("button", { name: "Accept" });
    fireEvent.click(acceptBtn);

    await vi.waitFor(() => expect(goToSpy).toHaveBeenCalledWith(`${hub}/oauth/authorize?vault=studio`));
    expect(acceptSpy).toHaveBeenCalledWith(hub, inviteCode);
    expect(signInSpy).toHaveBeenCalledWith(hub, "theirs", false, "studio");
  });
});
