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
  addEmbed: vi.fn(), addEmbedAdmin: vi.fn(), endAddEmbedManage: vi.fn(async () => {}), addVault: vi.fn(), bringIn: vi.fn(), dismissVault: vi.fn(), notNowApplet: vi.fn(), pinApplet: vi.fn(), startApplet: vi.fn(),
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

  it("places Parts for building applets in a quiet footer below the lists and groups row actions in .entry-actions (T-685 PR1)", async () => {
    const { container } = render(<MemoryRouter><Launcher /></MemoryRouter>);
    await screen.findByRole("list", { name: "Applets" });
    const footer = container.querySelector("footer.launcher-foot");
    expect(footer).toBeTruthy();
    expect(within(footer as HTMLElement).getByRole("link", { name: "Parts for building applets" })).toBeTruthy();
    // Footer sits after the applet lists (never interrupting the middle of the consumer list)
    const lists = container.querySelectorAll("ol.entries");
    const lastList = lists[lists.length - 1];
    expect(lastList.compareDocumentPosition(footer!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelector(".entry-actions")).toBeTruthy();
  });
});
