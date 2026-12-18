// @vitest-environment jsdom
// A sub-applet (docs/SUB-APPLETS.md) in the list of applets: under its parent, set in, saying whose part it is, and with
// no Pin of its own (the bar never holds it).
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import Launcher from "./Launcher";

const applet = (noteId: string, id: string, name: string, path: string, made: string, parent?: { noteId: string; name: string }) =>
  ({ noteId, path, vault: "home", opens: [], status: "ok", made, manifest: { id, name, glyph: "◇", screens: [{ id: "home", name }] }, ...(parent ? { parent } : {}) });

const shared = vi.hoisted(() => ({ newApplets: [] as { vault: string; noteId: string }[] }));

vi.mock("../data", () => ({
  useVaults: () => [{ key: "home", vault: "Home", host: "hub.example", issuer: "https://hub.example", home: true, whose: "mine" }],
  useVaultsLoaded: () => true,
  useHome: () => ({ start: null, bar: [], parachutes: [], official: [], newApplets: shared.newApplets }),
  useHomeLoaded: () => true,
  useShownAgain: () => 0,
  usePointers: () => [],
  useComponents: () => ({ ok: true, entries: [] }),
  useVaultQuery: () => ({ state: "ok", data: [] }),
  readerFor: () => ({ queryNotes: async () => [] }),
  // newest first: Stats was made after Recipes, and still sits under Reading, not above Recipes
  useApplets: () => ({ ok: true, skipped: 0, entries: [
    applet("r1", "reading", "Reading", "Parachute/Applets/Reading", "2026-12-01"),
    applet("s1", "stats", "Stats", "Parachute/Applets/Reading/Stats", "2026-12-03", { noteId: "r1", name: "Reading" }),
    applet("c1", "recipes", "Recipes", "Parachute/Applets/Recipes", "2026-12-02"),
  ] }),
  addEmbed: vi.fn(), addEmbedAdmin: vi.fn(), endAddEmbedManage: vi.fn(async () => {}), addVault: vi.fn(), bringIn: vi.fn(), dismissVault: vi.fn(), notNowApplet: vi.fn(), pinApplet: vi.fn(), startApplet: vi.fn(),
}));

afterEach(() => { cleanup(); shared.newApplets = []; });

describe("Launcher sub-applets", () => {
  it("lists a sub-applet right under its parent, with no Pin of its own", async () => {
    render(<MemoryRouter><Launcher /></MemoryRouter>);
    const list = await screen.findByRole("list", { name: "Applets" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows.map((r) => within(r).getAllByRole("link")[0].querySelector(".entry-name")?.textContent)).toEqual(["Recipes", "Reading", "Stats"]);
    const stats = rows[2];
    expect(stats.className).toContain("entry-sub");
    expect(within(stats).getByText(/part of Reading/)).toBeTruthy();
    expect(within(stats).getByRole("link").getAttribute("href")).toBe("/v/home/a/s1");
    expect(within(stats).queryByRole("button", { name: /Pin/ })).toBeNull();
    expect(within(rows[1]).getByRole("button", { name: /Pin Reading/ })).toBeTruthy();
  });

  it("with its parent under New, it is listed on its own, saying whose part it is, still with no Pin", async () => {
    shared.newApplets = [{ vault: "home", noteId: "r1" }];
    render(<MemoryRouter><Launcher /></MemoryRouter>);
    const list = await screen.findByRole("list", { name: "Applets" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows.map((r) => r.querySelector(".entry-name")?.textContent)).toEqual(["Stats", "Recipes"]);
    expect(within(rows[0]).getByText(/part of Reading/)).toBeTruthy();
    expect(within(rows[0]).queryByRole("button", { name: /Pin/ })).toBeNull();
  });

  it("a sub-applet under New is listed there only, not again under its parent", async () => {
    shared.newApplets = [{ vault: "home", noteId: "s1" }];
    render(<MemoryRouter><Launcher /></MemoryRouter>);
    const list = await screen.findByRole("list", { name: "Applets" });
    expect(within(list).getAllByRole("listitem").map((r) => r.querySelector(".entry-name")?.textContent)).toEqual(["Recipes", "Reading"]);
    expect(await within(screen.getByRole("list", { name: "New" })).findByText("Stats")).toBeTruthy();
  });
});
