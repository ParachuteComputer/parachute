// Settings after the 0.9.1 walk-through (T-601): signing out of the last vault on the device leaves Settings for the
// first screen, with a word that it is done (not "None yet." and a New vault row with nothing under it); a Parachute
// with one vault offers one Sign in again / Sign out pair (the vault's), not the Parachute's same two again under it;
// Settings › Applets says "Applets" once, and its self-test button says what it checks.
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Settings from "./Settings";
import { listVaults, saveVault, type VaultRecord } from "../vault/store";
import { forgetWhoseCache, setWhose } from "../vault/whose";
import { _resetPendingClearsForTest, pendingClears, registerVaultForgetter } from "../vault/signOut";
import { createKeptStore, memoryKeptBackend, setDeviceKept } from "../vault/kept/store";
import { createOutboxStore, memoryBackend, setDeviceOutbox } from "../vault/outbox/store";
import { createReleaseStore, memoryReleases, setApprovedReleases } from "../applet/approvedStore";

const ISSUER = "https://box.example";

function box(vault: string): VaultRecord {
  return saveVault({
    issuer: ISSUER, vault, tokenEndpoint: `${ISSUER}/oauth/token`, clientId: "c1", accessToken: `t-${vault}`,
    scope: `vault:${vault}:write`, addedAt: "2026-12-10T00:00:00Z",
  });
}

let at = "";
function Where() { at = useLocation().pathname; return null; }
const page = (p: string) => render(
  <MemoryRouter initialEntries={[`/settings/${p}`]}>
    <Where />
    <Routes>
      <Route path="/" element={<p>First screen</p>} />
      <Route path="/settings/:page" element={<Settings />} />
    </Routes>
  </MemoryRouter>,
);
const rowOf = (name: string) => screen.getByText(name, { selector: ".vault-name" }).closest("li")!;
const toasts = () => [...document.querySelectorAll(".pa-toast")].map((t) => t.textContent);

beforeEach(() => {
  localStorage.clear(); forgetWhoseCache(); at = ""; _resetPendingClearsForTest();
  // the device's stores, in memory (jsdom has no IndexedDB): a sign-out clears them as on a device
  setDeviceOutbox(createOutboxStore(memoryBackend())); setDeviceKept(createKeptStore(memoryKeptBackend())); setApprovedReleases(createReleaseStore(memoryReleases()));
  // the hub answers a sign-out's revoke; nothing else is asked of it here
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } })));
});
afterEach(() => { setDeviceOutbox(null); setDeviceKept(null); setApprovedReleases(null); _resetPendingClearsForTest(); cleanup(); document.querySelectorAll(".pa-toasts").forEach((t) => t.remove()); localStorage.clear(); forgetWhoseCache(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("Settings › Vaults: signing out of the last vault", () => {
  it("goes to the first screen and says it signed out of it", async () => {
    setWhose(box("kitchen"), "mine");
    page("vaults");
    fireEvent.click(within(rowOf("kitchen")).getByRole("button", { name: "Sign out of kitchen" }));
    await waitFor(() => expect(at).toBe("/"));
    expect(screen.getByText("First screen")).toBeTruthy();
    expect(listVaults()).toHaveLength(0);
    // (said a moment after its live region is there, as every toast is)
    await waitFor(() => expect(toasts()).toContain("Signed out of kitchen."));
    expect(screen.queryByText("None yet.")).toBeNull();
  });

  it("a wipe that didn't finish: stays on Vaults, where Clear again is, and says no \"signed out\" over it", async () => {
    setWhose(box("kitchen"), "mine");
    const off = registerVaultForgetter("busy-store", async () => { throw new Error("disk busy"); });
    try {
      page("vaults");
      fireEvent.click(within(rowOf("kitchen")).getByRole("button", { name: "Sign out of kitchen" }));
      await waitFor(() => expect(pendingClears()).toHaveLength(1));
      expect(await screen.findByText(/Signed out, not fully cleared/)).toBeTruthy();
      await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
      expect(at).toBe("/settings/vaults");
      expect(toasts()).toEqual([]);
      // Clear again, and this time it clears: nothing is left here, so the first screen, as a sign-out goes
      off();
      fireEvent.click(screen.getByRole("button", { name: "Clear again" }));
      await waitFor(() => expect(at).toBe("/"));
      await waitFor(() => expect(toasts()).toContain("Signed out of kitchen."));
    } finally { off(); }
  });

  it("with another vault still here: stays on Vaults, no word", async () => {
    setWhose(box("kitchen"), "mine");
    setWhose(box("garden"), "mine");
    page("vaults");
    fireEvent.click(within(rowOf("kitchen")).getByRole("button", { name: "Sign out of kitchen" }));
    await waitFor(() => expect(listVaults().map((v) => v.vault)).toEqual(["garden"]));
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
    expect(at).toBe("/settings/vaults");
    expect(toasts()).toEqual([]);
  });
});

describe("Settings › Vaults: a Parachute with one vault", () => {
  it("one pair: the vault's own Sign in again and Sign out; the Parachute's line only looks for more", () => {
    setWhose(box("kitchen"), "mine");
    page("vaults");
    const hub = screen.getByRole("region", { name: /^Parachute: / });
    expect(within(hub).getAllByRole("button", { name: /^Sign out/ }).map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["Sign out of kitchen"]);
    expect(within(hub).getAllByText(/^Sign in again$/).length).toBe(1);
    expect(within(hub).getByRole("link", { name: "Look for other vaults there" }).getAttribute("href")).toBe(`/add?hub=${encodeURIComponent(ISSUER)}`);
  });

  it("two vaults there: the Parachute's own Sign in again and Sign out stay, for both at once", () => {
    setWhose(box("kitchen"), "mine");
    setWhose(box("garden"), "mine");
    page("vaults");
    const hub = screen.getByRole("region", { name: /^Parachute: / });
    expect(within(hub).getByRole("link", { name: "Sign in again" })).toBeTruthy();
    expect(within(hub).getByRole("button", { name: /^Sign out of your Parachute$|^Sign out of box\.example$/ })).toBeTruthy();
    expect(within(hub).queryByRole("link", { name: "Look for other vaults there" })).toBeNull();
  });
});

describe("Settings › Applets", () => {
  it("says Applets once (the bar), and its self-test button says what it checks", async () => {
    setWhose(box("kitchen"), "mine");
    page("applets");
    const shown = [...document.querySelectorAll("h1, h2, h3, h4")].filter((h) => !h.closest(".sr-only") && !h.classList.contains("sr-only") && !(h as HTMLElement).hidden);
    expect(shown.filter((h) => h.textContent === "Applets")).toHaveLength(1);
    // (a screen reader still has the section named)
    expect(screen.getByRole("region", { name: "Applets on this device" })).toBeTruthy();
    await waitFor(() => expect(screen.getByRole("button", { name: "Check again that applets are sealed" })).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Run again" })).toBeNull();
  });
});
