// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import Launcher from "./Launcher";

vi.mock("../data", () => ({
  useVaults: () => [{ key: "home", vault: "Home", host: "hub.example", issuer: "https://hub.example", home: true, whose: "mine" }],
  useVaultsLoaded: () => true,
  useHome: () => ({ start: null, bar: [], parachutes: [], official: [] }),
  useHomeLoaded: () => true,
  useShownAgain: () => 0,
  usePointers: () => [],
  useComponents: () => ({ ok: true, entries: [] }),
  useVaultQuery: () => ({ state: "ok", data: [] }),
  readerFor: () => ({ queryNotes: async () => [{ id: "n1", path: "Notes/Hello", tags: [] }] }),
  useApplets: () => ({
    ok: true,
    skipped: 1,
    entries: [
      { noteId: "a1", path: "Parachute/Applets/Recipes", vault: "home", opens: [], status: "ok", manifest: { id: "recipes", name: "Recipes", glyph: "❀", screens: [{ id: "home", name: "Recipes" }] } },
    ],
    unreadable: [
      { noteId: "b1", path: "Parachute/Applets/Broken", name: "Broken", reason: "its manifest is invalid: id must be kebab-case" },
      { noteId: "c1", path: "Parachute/Applets/Recipes 2", name: "Recipes 2", reason: "another applet already uses the id recipes", duplicate: true },
    ],
  }),
  addEmbed: vi.fn(), addEmbedAdmin: vi.fn(), endAddEmbedManage: vi.fn(async () => {}), addVault: vi.fn(), bringIn: vi.fn(), dismissVault: vi.fn(), notNowApplet: vi.fn(), pinApplet: vi.fn(), startApplet: vi.fn(),
}));

afterEach(cleanup);

describe("Launcher unreadable applets", () => {
  it("renders skipped/unreadable applets with their reason and without a runnable link", async () => {
    render(<MemoryRouter><Launcher /></MemoryRouter>);
    expect(await screen.findByRole("link", { name: /Recipes/ })).toBeTruthy();
    expect(screen.getByText("Broken")).toBeTruthy();
    expect(screen.getByText("Can't be read: its manifest is invalid: id must be kebab-case")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Broken/ })).toBeNull();
    // a readable record whose id another uses isn't called unreadable
    expect(screen.getByText("Not shown: another applet already uses the id recipes")).toBeTruthy();
  });
});
