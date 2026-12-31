// Settings › Vaults on a Parachute of one's own (T-700): Download my vault is on the person's own vault, not only on
// Parachute Cloud (P1-6); a vault its hub says it can't read (503 vault_data_unreadable) says so in place of Open (P2-10).
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Settings from "./Settings";
import { saveVault, type VaultRecord } from "../vault/store";
import { forgetWhoseCache, HOME_KEY, setWhose } from "../vault/whose";
import { ownWrite, noteOwnWrite } from "../vault/writeAsk";
import { hubFetchFor } from "../vault/client";
import { forgetUnreadable } from "../vault/unreadable";
import * as hubPage from "../vault/hubPage";
import * as signInFlow from "../vault/signInFlow";
import * as newVaults from "../vault/newVaults";

const ISSUER = "https://box.example";

function box(vault: string): VaultRecord {
  return saveVault({
    issuer: ISSUER, vault, tokenEndpoint: `${ISSUER}/oauth/token`, clientId: "c1", accessToken: `t-${vault}`,
    scope: `vault:${vault}:write`, addedAt: "2026-12-10T00:00:00Z",
  });
}

const vaultsPage = () => render(
  <MemoryRouter initialEntries={["/settings/vaults"]}>
    <Routes><Route path="/settings/:page" element={<Settings />} /></Routes>
  </MemoryRouter>,
);
const rowOf = (name: string) => screen.getByText(name, { selector: ".vault-name" }).closest("li")!;

beforeEach(() => { localStorage.clear(); forgetWhoseCache(); forgetUnreadable(); newVaults.resetNewVaults(); });
afterEach(() => { cleanup(); localStorage.clear(); forgetWhoseCache(); forgetUnreadable(); newVaults.resetNewVaults(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("Settings › Vaults: Download my vault on a Parachute of one's own (P1-6)", () => {
  it("offers it on the person's own vault and saves the vault's export", async () => {
    const mine = box("kitchen");
    setWhose(mine, "mine");
    const theirs = box("letters");
    setWhose(theirs, "theirs");
    const asked: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/api/export")) {
        asked.push(`${url.pathname} ${new Headers(init?.headers).get("Authorization")}`);
        return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { "content-type": "application/x-tar" } });
      }
      return new Response(null, { status: 404 });
    }));
    const saved: Blob[] = [];
    // (jsdom has no blob addresses: the browser's save is where the bytes land)
    Object.assign(URL, { createObjectURL: (b: Blob) => { saved.push(b); return "blob:x"; }, revokeObjectURL: () => {} });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    vaultsPage();

    const button = within(rowOf("kitchen")).getByRole("button", { name: "Download my vault: kitchen" });
    expect(button.textContent).toBe("Download my vault");
    // someone else's vault has none (a guest's copy is Take a copy, on Cloud)
    expect(within(rowOf("letters")).queryByRole("button", { name: /Download/ })).toBeNull();
    // one place: the Cloud account page offers no second button
    expect(screen.getAllByRole("button", { name: /Download/ })).toHaveLength(1);

    fireEvent.click(button);
    await waitFor(() => expect(within(rowOf("kitchen")).getByRole("status").textContent).toMatch(/^Your browser is saving kitchen-export-\d{4}-\d\d-\d\d\.tar\.$/));
    expect(asked).toEqual(["/vault/kitchen/api/export Bearer t-kitchen"]);
    expect(saved).toHaveLength(1);
    expect(saved[0].size).toBe(4);
  });
});

describe("Settings › Vaults: a vault its Parachute can't read (P2-10)", () => {
  it("says Can't be read in place of Open once the hub answers vault_data_unreadable, and Open again once it reads", async () => {
    const mine = box("kitchen");
    setWhose(mine, "mine");
    let answer: "gateway" | "unreadable" | "ok" = "gateway";
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname.startsWith("/vault/kitchen/api/") && answer === "gateway") return new Response("Service Unavailable", { status: 503 });
      if (url.pathname.startsWith("/vault/kitchen/api/") && answer === "unreadable") return new Response(JSON.stringify({ error: "vault_data_unreadable", message: "The vault's data can't be read." }), { status: 503, headers: { "content-type": "application/json" } });
      if (url.pathname.startsWith("/vault/kitchen/api/")) return new Response("[]", { status: 200, headers: { "content-type": "application/json" } });
      return new Response(null, { status: 404 });
    }));
    vaultsPage();
    expect(within(rowOf("kitchen")).getByRole("link", { name: "Open kitchen" })).toBeTruthy();

    // a gateway's 503 (the hub down) is not this: Open stays
    await hubFetchFor(mine)(`${ISSUER}/vault/kitchen/api/notes?limit=1`);
    expect(within(rowOf("kitchen")).getByRole("link", { name: "Open kitchen" })).toBeTruthy();

    // any read through the vault's clients (the app's start, an applet's list) is where the hub's answer is heard
    answer = "unreadable";
    await hubFetchFor(mine)(`${ISSUER}/vault/kitchen/api/notes?limit=1`);
    await waitFor(() => expect(within(rowOf("kitchen")).queryByRole("link", { name: "Open kitchen" })).toBeNull());
    // never a dead end: Try again opens it, which reads it
    expect(within(rowOf("kitchen")).getByRole("link", { name: "Try kitchen again" })).toBeTruthy();
    expect(within(rowOf("kitchen")).getByText("Can't be read")).toBeTruthy();
    expect(rowOf("kitchen").textContent).toContain("Its Parachute couldn't read kitchen when last asked. Try again opens it once it can.");

    // once it reads again, Open is back
    answer = "ok";
    await hubFetchFor(mine)(`${ISSUER}/vault/kitchen/api/notes?limit=1`);
    await waitFor(() => expect(within(rowOf("kitchen")).getByRole("link", { name: "Open kitchen" })).toBeTruthy());
    expect(within(rowOf("kitchen")).queryByText("Can't be read")).toBeNull();
  });
});

describe("Settings › Vaults: goTo rejection handling", () => {
  it("shows the error when Sign in again fails in goTo", async () => {
    box("kitchen");
    vi.spyOn(signInFlow, "askVault").mockResolvedValueOnce(`${ISSUER}/oauth/authorize`);
    vi.spyOn(hubPage, "goTo").mockRejectedValueOnce(new Error("This device's key store couldn't save a renewed sign-in, so Parachute didn't leave this page. Unlock the key store and try again."));
    vaultsPage();
    fireEvent.click(within(rowOf("kitchen")).getByRole("button", { name: "Sign in again to kitchen" }));
    expect((await within(rowOf("kitchen")).findByRole("alert")).textContent).toMatch(/Unlock the key store and try again/);
  });

  it("shows the error and re-enables VaultsToAdd buttons when goTo rejects", async () => {
    box("kitchen");
    newVaults.noteListed(ISSUER, ["kitchen", "garden"]);
    vi.spyOn(newVaults, "startAddVault").mockResolvedValueOnce(`${ISSUER}/oauth/authorize`);
    vi.spyOn(hubPage, "goTo").mockRejectedValueOnce(new Error("This device's key store couldn't save a renewed sign-in, so Parachute didn't leave this page. Unlock the key store and try again."));
    vaultsPage();
    const btn = await screen.findByRole("button", { name: /Open garden/ });
    fireEvent.click(btn);
    expect((await screen.findByRole("alert")).textContent).toMatch(/Unlock the key store and try again/);
    expect((btn as HTMLButtonElement).disabled).toBe(false);
  });

  it("shows the error and restores ownWrite when Read only fails in goTo", async () => {
    const home = box("home");
    const notes = box("notes");
    setWhose(home, "mine");
    setWhose(notes, "mine");
    localStorage.setItem(HOME_KEY, home.key);
    noteOwnWrite(notes);
    vi.spyOn(signInFlow, "askVault").mockResolvedValueOnce(`${ISSUER}/oauth/authorize`);
    vi.spyOn(hubPage, "goTo").mockRejectedValueOnce(new Error("This device's key store couldn't save a renewed sign-in, so Parachute didn't leave this page. Unlock the key store and try again."));
    vaultsPage();
    fireEvent.click(within(rowOf("notes")).getByRole("button", { name: "Read only: notes" }));
    expect((await within(rowOf("notes")).findByRole("alert")).textContent).toMatch(/Unlock the key store and try again/);
    expect(ownWrite(notes)).toBe(true);
  });
});
