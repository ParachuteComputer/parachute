// A vault made elsewhere while the person has only one (T-564, the console-vault walk on staging): Vault opened on its
// one vault's notes, with no way to the list of vaults, and stayed so when the app found the new vault (the shell's
// listing said so, and told Vault with `vault.fresh`): only a reload showed it. Vault reads its list again when told.
// Loads applets/vault.tsx as the sealed frame does (folderApplet.testlib); the kit stands in for the shell.
// @vitest-environment jsdom
import React from "react";
import * as JSXRuntime from "react/jsx-runtime";
import { cleanup, configure, fireEvent, render, screen, act } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadFolderApplet } from "./folderApplet.testlib";
import * as KitParts from "../kit/parts";
import * as KitScreen from "../kit/screen";
import * as KitData from "../kit/parts-data";
import * as KitIcons from "../kit/icons";
import * as KitV2 from "../kit/parts-v2";
import { when } from "../kit/when";

configure({ asyncUtilTimeout: 5000 });

const cy = { key: "cy", name: "cy", host: "cloud.example", mine: true, home: true, level: "write" as const, cloud: true, view: null, hidden: false };
let several = false;
let held = cy;
let failList = false;
let others: unknown[] = [];
const fresh = new Set<(w: { vaults: boolean }) => void>();
const kit = {
  ...KitParts, ...KitScreen, ...KitData, ...KitIcons, ...KitV2, when,
  Note: ({ body }: { body: string }) => <div>{body}</div>,
  Link: ({ children }: { children?: React.ReactNode }) => <a>{children}</a>,
  link: { parse: () => null, follow: vi.fn() },
  app: { open: vi.fn(), copy: vi.fn() },
  toast: () => {},
  ready: vi.fn(async () => ({})),
  onLaunch: () => () => {}, onShown: () => () => {}, onBack: () => () => {},
  onFresh: (cb: (w: { vaults: boolean }) => void) => { fresh.add(cb); return () => { fresh.delete(cb); }; },
  vaults: {
    list: vi.fn(async () => { if (failList) throw new Error("The hub didn't answer."); return [{ ...held, several }]; }),
    others: vi.fn(async () => others),
    settled: vi.fn(async () => false),
    access: vi.fn(async () => ({ level: "write", mine: true, home: true, hub: "https://cloud.example", connector: null, applets: [] })),
    query: vi.fn(async () => ({ records: [] })),
    folders: vi.fn(async () => []),
    types: vi.fn(async () => []),
    people: vi.fn(async () => ({ people: [], invites: [] })),
    newVault: vi.fn(async () => {}),
    watch: vi.fn(() => () => {}),
  },
};
(globalThis as unknown as { parachute: unknown }).parachute = { saved: { get: () => undefined, set: () => {} } };

const out = await loadFolderApplet("vault", (id) => (id === "react" ? React : id === "react/jsx-runtime" ? JSXRuntime : id === "parachute" ? kit : (() => { throw new Error(id); })()));
const Vault = out.default as React.ComponentType;

describe("Vault with one vault, when the app finds another made elsewhere", () => {
  afterEach(() => { cleanup(); several = false; others = []; held = cy; failList = false; fresh.clear(); });

  it("shows the way to the list of vaults, and the list names the new one, with no reload", async () => {
    render(<Vault />);
    // one vault: its notes, no vault words
    await screen.findByRole("heading", { name: "Notes" });
    expect(screen.queryByRole("button", { name: "Your vaults" })).toBeNull();

    // a note that changed in the one vault: the list isn't asked again
    const asked = kit.vaults.list.mock.calls.length;
    await act(async () => { fresh.forEach((f) => f({ vaults: false })); });
    expect(kit.vaults.list.mock.calls.length).toBe(asked);

    // made in the console; the shell's listing finds it and tells Vault (vault.fresh, vaults)
    several = true;
    others = [{ ref: "cloud.example wren", name: "wren", host: "cloud.example", mine: true, may: null, hidden: false, elsewhere: false, page: null }];
    await act(async () => { fresh.forEach((f) => f({ vaults: true })); });

    fireEvent.click(await screen.findByRole("button", { name: "Your vaults" }));
    await screen.findByText("wren");
  }, 15_000);

  it("a list that can't be read then leaves the screen as it was, not an error over the notes", async () => {
    render(<Vault />);
    await screen.findByRole("heading", { name: "Notes" });
    failList = true;
    await act(async () => { fresh.forEach((f) => f({ vaults: true })); });
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(screen.queryByText("Your vaults couldn't be read")).toBeNull();
    expect(screen.getByRole("heading", { name: "Notes" })).toBeTruthy();
  });

  it("the one vault open stays open when it isn't the main one (shared with them, say)", async () => {
    held = { ...cy, key: "garden", name: "garden", home: false };
    render(<Vault />);
    await screen.findByRole("heading", { name: "Notes" });
    several = true;
    await act(async () => { fresh.forEach((f) => f({ vaults: true })); });
    // its notes, now under its name, with the way to the list: not the list in its place
    await screen.findByRole("heading", { name: "garden" });
    expect(screen.getByRole("button", { name: "Your vaults" })).toBeTruthy();
  });
});
