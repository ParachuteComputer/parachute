// The invite page a person opens from Parachute Cloud's mail (T-476 demo snag 5): it names who invites them by the name
// the owner gave, never the owner's sign-in address, even from a Cloud that still sends it (`from_email`).
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import AcceptInvite from "./AcceptInvite";
import { saveVault } from "../vault/store";
import { forgetWhoseCache, setWhose } from "../vault/whose";
import * as sharing from "../vault/sharing";
import * as signInFlow from "../vault/signInFlow";
import * as hubPage from "../vault/hubPage";
import { forgetHosted } from "../vault/hosted";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); forgetHosted(); window.history.replaceState(null, "", "/"); });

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
      // the page is Parachute Cloud's own: its host's descriptor says so
      if (url.endsWith("/.well-known/parachute-account")) return Response.json({ issuer: "https://cloud.parachute.computer", door: "cloud" });
      return new Response(null, { status: 404 });
    }));

    const first = render(<MemoryRouter><AcceptInvite /></MemoryRouter>);
    await screen.findByText(/Mara invites you to/);
    await waitFor(() => expect(first.container.textContent).toContain("on Parachute Cloud."));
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

  it("routes the pick fallback through goTo instead of window.location.assign directly", async () => {
    const hub = "https://alice.example";
    const inviteCode = "D".repeat(43);
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === `${hub}/account/invites/look`) {
        return Response.json({ vault: "studio", from: "Alice", name: "Bob", can: "write", expires_at: "2026-12-20T00:00:00Z" });
      }
      return new Response(null, { status: 404 });
    }));
    vi.spyOn(sharing, "acceptWithKey").mockResolvedValue({
      vault: "studio", from: "Alice", name: "Bob", can: "write", expires_at: "2026-12-20T00:00:00Z",
    });
    vi.spyOn(signInFlow, "startSignIn").mockResolvedValue({ pick: {} as never });
    const goToSpy = vi.spyOn(hubPage, "goTo").mockRejectedValueOnce(new Error("This device's key store couldn't save a renewed sign-in, so Parachute didn't leave this page. Unlock the key store and try again."));

    render(<MemoryRouter><AcceptInvite /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText(/The invite link/i), { target: { value: `${hub}/invite#${inviteCode}` } });
    fireEvent.click(screen.getByRole("button", { name: "Read the invite" }));
    fireEvent.click(await screen.findByRole("button", { name: "Accept" }));

    expect((await screen.findByRole("alert")).textContent).toMatch(/Unlock the key store and try again/);
    expect(goToSpy).toHaveBeenCalledWith(`/add?hub=${encodeURIComponent(hub)}`);
  });
});

describe("AcceptInvite: a link invite with parts missing or odd", () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
    sessionStorage.clear();
    forgetWhoseCache();
    vi.unstubAllGlobals();
    window.history.pushState({}, "", "/");
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  });

  async function openLinkInvite(payload: Record<string, unknown>, hub = "https://alice.example") {
    const inviteCode = "C".repeat(43);
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === `${hub}/account/invites/look`) return Response.json(payload);
      return new Response(null, { status: 404 });
    }));
    render(<MemoryRouter><AcceptInvite /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText(/The invite link/i), { target: { value: `${hub}/invite#${inviteCode}` } });
    fireEvent.click(screen.getByRole("button", { name: "Read the invite" }));
  }

  it("an invite with an empty sender, or no name to appear as, still opens", async () => {
    await openLinkInvite({ vault: "studio", from: "", name: "Bob", can: "write" });
    expect((await screen.findByText(/invites you to/)).textContent).toMatch(/^Someone invites you to studio/);
    // and one that names no one to appear as still opens, without that line
    cleanup();
    await openLinkInvite({ vault: "studio", from: "Alice", name: null, can: "write" });
    await screen.findByText(/Alice invites you to/);
    expect(screen.queryByText(/You'll appear as/)).toBeNull();
  });

  it("a preview not in an invite's shape is refused, not drawn", async () => {
    await openLinkInvite({ vault: { html: "<b>x</b>" }, from: "Alice", name: "Bob", can: "write" });
    expect(await screen.findByText("That Parachute's answer about the invite couldn't be read.")).toBeTruthy();
    expect(screen.queryByText(/invites you to/)).toBeNull();
  });
});

describe("AcceptInvite: the vault name an invite opens becomes a sign-in's scope", () => {
  afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); vi.unstubAllGlobals(); vi.restoreAllMocks(); window.history.pushState({}, "", "/"); });
  it("a code accepted for something that isn't a vault's name opens nothing", async () => {
    const odd = "a vault:b:write";
    const code = "E".repeat(43);
    window.history.pushState({}, "", `/invite#${code}`);
    sessionStorage.setItem("parachute.invite.mailed.v1", JSON.stringify({ code, email: "bo@example.com" }));
    const shared = vi.spyOn(signInFlow, "startShared");
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/account/invites/look")) return Response.json({ vault: odd, from: "Mara", name: "Bo", can: "read", join: "email", email: "bo@example.com" });
      if (url.endsWith("/account/invites/accept")) return Response.json({ vault: odd, can: "read", signed_in: true });
      return new Response(null, { status: 404 });
    }));
    render(<MemoryRouter><AcceptInvite /></MemoryRouter>);
    fireEvent.change(await screen.findByLabelText(/The code .* mailed to bo@example\.com/), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: `Open ${odd}` }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(shared).not.toHaveBeenCalled();
  });
});

describe("an invite says only what is so of where it comes from and what it gives", () => {
  const pasted = "C".repeat(43);
  afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  async function paste(hub: string, view: Record<string, unknown>) {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => String(input) === `${hub}/account/invites/look`
      ? Response.json({ vault: "team", from: "Alice", name: "Bob", expires_at: "2026-12-30T00:00:00Z", ...view }) : new Response(null, { status: 404 })));
    const { container } = render(<MemoryRouter><AcceptInvite /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText("The invite link"), { target: { value: `${hub}/invite#${pasted}` } });
    fireEvent.click(screen.getByRole("button", { name: "Read the invite" }));
    await screen.findByText(/invites you to/);
    return container;
  }

  it("an invite by email from any other hub names that hub, and never Parachute Cloud", async () => {
    for (const hub of ["https://evil.example", "https://my.parachute.computer.evil.example"]) {
      const at = await paste(hub, { join: "email", email: "bob@example.com", can: "read" });
      expect(at.textContent).toContain(`a vault on ${hub.slice(8)}.`);
      expect(at.textContent).toContain(`${hub.slice(8)} mails a code to bob@example.com.`);
      expect(at.textContent).not.toMatch(/Parachute Cloud|No password, no app/);
      cleanup();
    }
  });

  it("Parachute Cloud's own invite says Parachute Cloud", async () => {
    const at = await paste("https://my.parachute.computer", { join: "email", email: "bob@example.com", can: "write" });
    expect(at.textContent).toContain("a vault on Parachute Cloud.");
    expect(at.textContent).toContain("We mail a code to bob@example.com. No password, no app, and it's free.");
  });

  it("a box's invite to read says read; one it calls \"read and write\" says change; one that says nothing known, read", async () => {
    for (const can of ["read", "admin", undefined]) {
      const at = await paste("https://alice.example", { can });
      expect(at.textContent, String(can)).toContain("You can read everything in it, and Alice can end your access any time.");
      expect(at.textContent, String(can)).not.toMatch(/change|You'll appear as/);
      cleanup();
    }
    const at = await paste("https://alice.example", { can: "read and write" });
    expect(at.textContent).toContain("You can read and change everything in it, and Alice can end your access any time.");
    expect(at.textContent).toContain("You'll appear as Bob here.");
  });

  it("a code accepted with no level said opens the vault to read, never to change", async () => {
    const hub = "https://alice.example", signIn = vi.spyOn(signInFlow, "startShared").mockResolvedValue({ go: "https://alice.example/go" });
    vi.spyOn(hubPage, "goTo").mockResolvedValue();
    for (const [said, level] of [[{}, "read"], [{ can: "owner" }, "read"], [{ can: "write" }, "write"]] as const) {
      await paste(hub, { join: "email", email: "bob@example.com" });
      const look = globalThis.fetch;
      vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => String(input).endsWith("/invites/join") ? Response.json({ email: "bob@example.com" })
        : String(input).endsWith("/invites/accept") ? Response.json({ vault: "team", signed_in: true, ...said }) : look(input, init)));
      fireEvent.click(screen.getByRole("button", { name: "Join as bob@example.com" }));
      fireEvent.change(await screen.findByLabelText(/The code alice\.example mailed to/), { target: { value: "123456" } });
      fireEvent.click(screen.getByRole("button", { name: "Open team" }));
      await waitFor(() => expect(signIn).toHaveBeenLastCalledWith(hub, "team", level));
      cleanup(); sessionStorage.clear(); signIn.mockClear();
    }
  });

  it("a sign-in that fails after the accept is tried again with the vault and level the accept gave, not the invite's (Codex N3)", async () => {
    const hub = "https://alice.example", signIn = vi.spyOn(signInFlow, "startShared").mockRejectedValue(new Error("offline"));
    vi.spyOn(hubPage, "goTo").mockResolvedValue();
    await paste(hub, { join: "email", email: "bob@example.com", can: "write" });
    const look = globalThis.fetch;
    let accepts = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => String(input).endsWith("/invites/join") ? Response.json({ email: "bob@example.com" })
      : String(input).endsWith("/invites/accept") ? (accepts++, Response.json({ vault: "team-2", can: "read", signed_in: true })) : look(input, init)));
    fireEvent.click(screen.getByRole("button", { name: "Join as bob@example.com" }));
    fireEvent.change(await screen.findByLabelText(/The code alice\.example mailed to/), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Open team" }));
    await screen.findByRole("alert");
    // the code is used: nothing to type, no new one to send
    expect(screen.queryByLabelText(/The code/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Send a new code" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Open team/ }));
    await waitFor(() => expect(signIn).toHaveBeenCalledTimes(2));
    expect(signIn.mock.calls).toEqual([[hub, "team-2", "read"], [hub, "team-2", "read"]]);
    expect(accepts).toBe(1);
    // held here as its owner's by then: a guest's sign-in never takes that one's place
    await waitFor(() => expect(screen.getByRole("button", { name: "Open team-2" })).toBeTruthy());
    setWhose(saveVault({ issuer: hub, vault: "team-2", tokenEndpoint: `${hub}/t`, clientId: "c", accessToken: "t", scope: "", addedAt: "" }), "mine");
    signIn.mockRestore();
    fireEvent.click(screen.getByRole("button", { name: "Open team-2" }));
    await screen.findByText(/accepted, but this browser is signed in as team-2's owner/);
  });

  it("the same with the key: the second try signs in to the vault the accept named", async () => {
    const hub = "https://alice.example", accept = vi.spyOn(sharing, "acceptWithKey").mockResolvedValue({ vault: "team-2", from: "Alice", name: "Bob", can: "read only", expires_at: "" });
    const signIn = vi.spyOn(signInFlow, "startSignIn").mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ go: "https://alice.example/go" });
    vi.spyOn(hubPage, "goTo").mockResolvedValue();
    await paste(hub, { can: "read and write" });
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    fireEvent.click(await screen.findByRole("button", { name: "Sign in to alice.example" }));
    await waitFor(() => expect(signIn).toHaveBeenCalledTimes(2));
    expect(signIn.mock.calls.map((c) => c[3])).toEqual(["team-2", "team-2"]);
    expect(accept).toHaveBeenCalledTimes(1);
  });

  describe("an owner's sign-in is never replaced by a guest's, whichever of the door's names the invite has (Codex r2 N1)", () => {
    const ISSUER = "https://id.me.example", PUBLIC = "https://notes.me.example";
    const own = (vault: string, over: Record<string, unknown> = {}) => setWhose(saveVault({ issuer: ISSUER, vault, tokenEndpoint: `${ISSUER}/t`, clientId: "c", accessToken: "owner", scope: "", addedAt: "", ...over }), "mine");
    /** Both names answer the door's descriptor; what is asked of the invite is noted. */
    function door(asked: string[], accepts = "team") {
      const look = globalThis.fetch;
      vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === `${PUBLIC}/.well-known/parachute-account` || url === `${ISSUER}/.well-known/parachute-account`) return Response.json({ issuer: ISSUER, door: "cloud", bound_origins: [ISSUER, PUBLIC] });
        if (/\/invites\/(join|accept)$/.test(url)) { asked.push(url); return Response.json(url.endsWith("join") ? { email: "bob@example.com" } : { vault: accepts, can: "write", signed_in: true }); }
        return look(input, init);
      }));
    }
    const says = async (words: RegExp) => { await screen.findByText(words); expect(JSON.parse(localStorage.getItem("parachute.vaults.v1")!).map((v: { accessToken: string }) => v.accessToken)).toEqual(["owner"]); };

    it("by email: before Join, whether or not a sign-in here confirmed the public name", async () => {
      for (const over of [{ publicOrigin: PUBLIC }, {}]) {
        const asked: string[] = [];
        own("team", over);
        await paste(PUBLIC, { join: "email", email: "bob@example.com" });
        door(asked);
        fireEvent.click(screen.getByRole("button", { name: "Join as bob@example.com" }));
        await says(/signed in as team's owner/);
        expect(asked).toEqual([]);
        cleanup(); localStorage.clear(); sessionStorage.clear(); forgetWhoseCache();
      }
    });

    it("by email: the vault the accept named, on the first try and the next", async () => {
      own("team-2");
      const goTo = vi.spyOn(hubPage, "goTo").mockResolvedValue();
      await paste(PUBLIC, { join: "email", email: "bob@example.com" });
      const asked: string[] = [];
      door(asked, "team-2");
      fireEvent.click(screen.getByRole("button", { name: "Join as bob@example.com" }));
      fireEvent.change(await screen.findByLabelText(/The code .* mailed to/), { target: { value: "123456" } });
      fireEvent.click(screen.getByRole("button", { name: "Open team" }));
      await says(/accepted, but this browser is signed in as team-2's owner/);
      fireEvent.click(screen.getByRole("button", { name: "Open team-2" }));
      await waitFor(() => expect(screen.getByRole("button", { name: "Open team-2" })).toHaveProperty("disabled", false));
      await says(/accepted, but this browser is signed in as team-2's owner/);
      expect(asked.filter((u) => u.endsWith("accept"))).toHaveLength(1);
      expect(goTo).not.toHaveBeenCalled();
    });

    it("with the key: before the accept, and after one that names another vault", async () => {
      own("team");
      const accept = vi.spyOn(sharing, "acceptWithKey").mockResolvedValue({ vault: "team", from: "Alice", name: "Bob", can: "read only", expires_at: "" });
      const goTo = vi.spyOn(hubPage, "goTo").mockResolvedValue();
      await paste(PUBLIC, { can: "read" });
      door([]);
      fireEvent.click(screen.getByRole("button", { name: "Accept" }));
      await says(/signed in as team's owner/);
      expect(accept).not.toHaveBeenCalled();
      cleanup();
      await paste(PUBLIC, { can: "read", vault: "other" });
      door([]);
      fireEvent.click(screen.getByRole("button", { name: "Accept" }));
      await says(/accepted, but .* signed in as team's owner/);
      expect(accept).toHaveBeenCalledTimes(1);
      expect(goTo).not.toHaveBeenCalled();
    });

    it("someone who holds that vault as a guest, or owns one of its name elsewhere, still joins", async () => {
      saveVault({ issuer: ISSUER, vault: "team", tokenEndpoint: `${ISSUER}/t`, clientId: "c", accessToken: "guest", scope: "", addedAt: "", publicOrigin: PUBLIC });
      // (its public name here is an old one: the door that answers there now is another)
      own("team", { issuer: "https://box.example", publicOrigin: PUBLIC });
      setWhose({ issuer: ISSUER, vault: "team" }, "theirs");
      const asked: string[] = [];
      await paste(PUBLIC, { join: "email", email: "bob@example.com" });
      door(asked);
      fireEvent.click(screen.getByRole("button", { name: "Join as bob@example.com" }));
      await screen.findByLabelText(/The code .* mailed to/);
      expect(asked).toHaveLength(1);
    });
  });
});
