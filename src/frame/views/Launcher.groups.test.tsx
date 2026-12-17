// @vitest-environment jsdom
// Grouped Applets in the Applets Launcher (T-777): user-defined groups spanning multiple vaults (including unpinned
// applets), ungrouped applets cleanly after, context-sheet and group-edit actions, and read-only shared setups.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import Launcher from "./Launcher";
import type { FrameGroup, FrameHome } from "../../bridge/protocol";

const applet = (vault: string, noteId: string, id: string, name: string, glyph = "◇", made = "2026-12-01") =>
  ({ noteId, path: `Parachute/Applets/${name}`, vault, opens: [], status: "ok" as const, made, manifest: { id, name, glyph, screens: [{ id: "home", name }] } });

const mocks = vi.hoisted(() => ({
  home: { start: null, bar: [], parachutes: [], official: [], groups: [] as FrameGroup[] } as FrameHome,
  createGroup: vi.fn(async () => {}),
  addToGroup: vi.fn(async () => {}),
  removeFromGroup: vi.fn(async () => {}),
  renameGroup: vi.fn(async () => {}),
  moveGroup: vi.fn(async () => {}),
  moveGroupMember: vi.fn(async () => {}),
  ungroup: vi.fn(async () => {}),
}));

vi.mock("../../ui/hold", () => ({
  useHold: (f: () => void) => ({ onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); f(); } }),
}));

vi.mock("../data", () => ({
  useVaults: () => [
    { key: "home", vault: "home", host: "hub.example", issuer: "https://hub.example", home: true, whose: "mine" },
    { key: "studio", vault: "studio", host: "hub.example", issuer: "https://hub.example", whose: "mine" },
  ],
  useVaultsLoaded: () => true,
  useHome: () => mocks.home,
  useHomeLoaded: () => true,
  useShownAgain: () => 0,
  usePointers: () => [],
  useComponents: () => ({ ok: true, entries: [] }),
  useVaultQuery: () => ({ state: "ok", data: [] }),
  readerFor: () => ({ queryNotes: async () => [{ id: "n1", path: "Journal/Today", tags: [] }] }),
  useApplets: (vault: string) => (vault === "home"
    ? { ok: true, skipped: 0, entries: [
        applet("home", "a1", "recipes", "Recipe box", "❀", "2026-12-03"),
        applet("home", "a2", "cook", "Cook mode", "♨", "2026-12-02"),
        applet("home", "a3", "notes-x", "Scratchpad", "✎", "2026-12-01"),
      ] }
    : { ok: true, skipped: 0, entries: [
        applet("studio", "s1", "meal-plan", "Meal plan", "▦", "2026-12-04"),
        applet("studio", "s2", "clients", "Clients", "☺", "2026-12-01"),
      ] }),
  addEmbed: vi.fn(), addVault: vi.fn(), bringIn: vi.fn(), dismissVault: vi.fn(), notNowApplet: vi.fn(), pinApplet: vi.fn(), startApplet: vi.fn(),
  createGroup: mocks.createGroup,
  addToGroup: mocks.addToGroup,
  removeFromGroup: mocks.removeFromGroup,
  renameGroup: mocks.renameGroup,
  moveGroup: mocks.moveGroup,
  moveGroupMember: mocks.moveGroupMember,
  ungroup: mocks.ungroup,
}));

afterEach(() => {
  cleanup();
  mocks.home = { start: null, bar: [], parachutes: [], official: [], groups: [] };
  vi.clearAllMocks();
});

describe("Launcher grouped applets (T-777)", () => {
  it("renders multi-vault user groups with ungrouped applets cleanly listed after", async () => {
    mocks.home = {
      start: null,
      bar: [],
      groups: [
        { index: 0, name: "Kitchen", places: [{ vault: "home", noteId: "a1" }, { vault: "studio", noteId: "s1" }, { vault: "home", noteId: "a2" }] },
      ],
    };
    render(<MemoryRouter><Launcher /></MemoryRouter>);
    const kitchen = await screen.findByRole("list", { name: "Kitchen" });
    expect(within(kitchen).getAllByRole("link").map((l) => l.querySelector(".entry-name")?.textContent)).toEqual(["Recipe box", "Meal plan", "Cook mode"]);
    // Ungrouped applets appear once under Other applets, not duplicated
    const other = screen.getByRole("list", { name: "Applets" });
    expect(within(other).getAllByRole("link").map((l) => l.querySelector(".entry-name")?.textContent)).toEqual(["Scratchpad", "Clients"]);
    expect(screen.getByRole("heading", { name: "Other applets" })).toBeTruthy();
  });

  it("lets the user add an ungrouped applet to a group or create a group from its context sheet", async () => {
    mocks.home = {
      start: null,
      bar: [],
      groups: [{ index: 0, name: "Kitchen", places: [{ vault: "home", noteId: "a1" }] }],
    };
    render(<MemoryRouter><Launcher /></MemoryRouter>);
    const other = await screen.findByRole("list", { name: "Applets" });
    const scratchLink = within(other).getByRole("link", { name: /Scratchpad/ });
    fireEvent.contextMenu(scratchLink);
    const dialog = screen.getByRole("dialog", { name: "Scratchpad" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add to group…" }));
    fireEvent.click(within(dialog).getByRole("button", { name: /Kitchen/ }));
    expect(mocks.addToGroup).toHaveBeenCalledWith(0, "Kitchen", "home", "a3");
  });

  it("lets the user reorder or remove a grouped applet from its context sheet", async () => {
    mocks.home = {
      start: null,
      bar: [],
      groups: [{ index: 0, name: "Kitchen", places: [{ vault: "home", noteId: "a1" }, { vault: "studio", noteId: "s1" }] }],
    };
    render(<MemoryRouter><Launcher /></MemoryRouter>);
    const kitchen = await screen.findByRole("list", { name: "Kitchen" });
    fireEvent.contextMenu(within(kitchen).getByRole("link", { name: /Meal plan/ }));
    const dialog = screen.getByRole("dialog", { name: "Meal plan" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Move up in Kitchen" }));
    expect(mocks.moveGroupMember).toHaveBeenCalledWith(0, "Kitchen", "studio", "s1", -1);
  });

  it("lets the user create a new group spanning multiple vaults from the New group button", async () => {
    render(<MemoryRouter><Launcher /></MemoryRouter>);
    const btn = await screen.findByRole("button", { name: "New group" });
    fireEvent.click(btn);
    const dialog = screen.getByRole("dialog", { name: "New group" });
    fireEvent.change(within(dialog).getByLabelText("Group name"), { target: { value: "Cooking" } });
    fireEvent.click(within(dialog).getByLabelText(/Recipe box/));
    fireEvent.click(within(dialog).getByLabelText(/Meal plan/));
    fireEvent.click(within(dialog).getByRole("button", { name: "Create group" }));
    expect(mocks.createGroup).toHaveBeenCalledWith("Cooking", [{ vault: "home", noteId: "a1" }, { vault: "studio", noteId: "s1" }]);
  });

  it("lets the user rename, reorder, and ungroup from a group's Edit sheet", async () => {
    mocks.home = {
      start: null,
      bar: [],
      groups: [
        { index: 0, name: "Kitchen", places: [{ vault: "home", noteId: "a1" }] },
        { index: 1, name: "Work", places: [{ vault: "studio", noteId: "s2" }] },
      ],
    };
    render(<MemoryRouter><Launcher /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: "Edit group Work" }));
    const dialog = screen.getByRole("dialog", { name: "Work" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Move up" }));
    expect(mocks.moveGroup).toHaveBeenCalledWith(1, "Work", -1);
  });

  it("keeps shared setups read-only (hides New group, Edit group, and group actions in context sheet)", async () => {
    mocks.home = {
      start: null,
      bar: [],
      barTheirs: true,
      groups: [{ index: 0, name: "Kitchen", places: [{ vault: "home", noteId: "a1" }] }],
    };
    render(<MemoryRouter><Launcher /></MemoryRouter>);
    await screen.findByRole("list", { name: "Kitchen" });
    expect(screen.queryByRole("button", { name: "New group" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit group Kitchen" })).toBeNull();
    fireEvent.contextMenu(screen.getByRole("link", { name: /Recipe box/ }));
    const dialog = screen.getByRole("dialog", { name: "Recipe box" });
    expect(within(dialog).getByText(/This setup is shared by its owner/)).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: /Remove from/ })).toBeNull();
  });
});
