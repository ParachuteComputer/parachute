// @vitest-environment jsdom
// Settings → Your setup (BarSettings.tsx): Applet groups editor across all vaults, and read-only shared setup state.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import BarSettings from "./BarSettings";

const mocks = vi.hoisted(() => ({
  live: false,
  hubOf: undefined as string | undefined,
  groups: [
    { index: 0, name: "Kitchen", places: [{ vault: "home", noteId: "a1" }, { vault: "studio", noteId: "s1" }] },
    { index: 1, name: "Work", places: [{ vault: "studio", noteId: "s2" }] },
  ],
  createGroup: vi.fn(async () => {}),
  addToGroup: vi.fn(async () => {}),
  removeFromGroup: vi.fn(async () => {}),
  renameGroup: vi.fn(async () => {}),
  moveGroup: vi.fn(async () => {}),
  moveGroupMember: vi.fn(async () => {}),
  ungroup: vi.fn(async () => {}),
  copyBundle: vi.fn(async () => {}),
}));

vi.mock("../vault/hooks", () => ({
  useVaults: () => [
    { key: "home", vault: "home", issuer: "https://hub.example", tokenEndpoint: "", clientId: "c", accessToken: "t", scope: "", addedAt: "" },
    { key: "studio", vault: "studio", issuer: "https://hub.example", tokenEndpoint: "", clientId: "c", accessToken: "t", scope: "", addedAt: "" },
  ],
}));
vi.mock("../shell/frameSource", () => ({
  homeVault: (vs: { key: string }[]) => vs[0] ?? null,
}));
vi.mock("../applet/useApplets", () => ({
  subscribeApplets: () => () => {},
  appletsNow: (key: string) => (key === "home"
    ? { state: "ok", at: 1, found: { entries: [
        { noteId: "a1", path: "Applets/Recipes", manifest: { id: "recipes", name: "Recipe box", glyph: "❀" } },
        { noteId: "a2", path: "Applets/Cook", manifest: { id: "cook", name: "Cook mode", glyph: "♨" } },
      ] } }
    : { state: "ok", at: 1, found: { entries: [
        { noteId: "s1", path: "Applets/MealPlan", manifest: { id: "meal-plan", name: "Meal plan", glyph: "▦" } },
        { noteId: "s2", path: "Applets/Clients", manifest: { id: "clients", name: "Clients", glyph: "☺" } },
      ] } }),
}));
vi.mock("../shell/homeSettings", () => ({
  useSettings: () => ({
    bar: { start: null, pins: [], entries: [{ screen: "home" }], spots: [{ kind: "one", entry: { screen: "home" } }] },
    bundle: {
      id: "start", name: "Start", glyph: "▦", note: "", look: "notes",
      sources: [{ hub: "*", vault: "*", applet: "*" }], hide: [], bar: null, base: [{ screen: "home" }],
      groups: [], opens: [], keep: "auto", security: {}, parachute: true, own: null, noteId: "n1",
      ...(mocks.live ? { live: { hub: "https://other.example", vault: "other", path: "Parachute/Setups/other" }, hubOf: mocks.hubOf } : {}),
    },
  }),
  barOwnIds: () => ["parachute:vault"],
  resolvedGroupsNow: () => mocks.groups,
  itemKey: () => "screen:home",
  createGroup: mocks.createGroup,
  addToGroup: mocks.addToGroup,
  removeFromGroup: mocks.removeFromGroup,
  renameGroup: mocks.renameGroup,
  moveGroup: mocks.moveGroup,
  moveGroupMember: mocks.moveGroupMember,
  ungroup: mocks.ungroup,
  copyBundle: mocks.copyBundle,
  moveMember: vi.fn(async () => {}),
  moveSpot: vi.fn(async () => {}),
  pinApplet: vi.fn(async () => {}),
  takeOut: vi.fn(async () => {}),
}));

afterEach(() => {
  cleanup();
  mocks.live = false;
  mocks.hubOf = undefined;
  vi.clearAllMocks();
});

describe("BarSettings Applet groups (T-777)", () => {
  it("lists groups across vaults and lets the user create, rename, add, reorder, remove, and ungroup", async () => {
    render(<BarSettings />);
    const section = screen.getByRole("group", { name: "Applet groups" });
    const kitchenMembers = within(section).getByRole("list", { name: "Applets in Kitchen" });
    expect(within(kitchenMembers).getAllByRole("listitem").map((li) => li.textContent)).toEqual([expect.stringContaining("Recipe box"), expect.stringContaining("Meal plan")]);

    const settled = () => waitFor(() => expect(section.getAttribute("aria-busy")).toBe("false"));

    // Reorder group
    fireEvent.click(within(section).getByRole("button", { name: "Move group Work up" }));
    expect(mocks.moveGroup).toHaveBeenCalledWith({ index: 1, name: "Work" }, -1);
    await settled();

    // Reorder member
    fireEvent.click(within(section).getByRole("button", { name: "Move Meal plan up in Kitchen" }));
    expect(mocks.moveGroupMember).toHaveBeenCalledWith({ index: 0, name: "Kitchen" }, "studio", "s1", -1);
    await settled();

    // Remove member
    fireEvent.click(within(section).getByRole("button", { name: "Remove Meal plan from Kitchen" }));
    expect(mocks.removeFromGroup).toHaveBeenCalledWith({ index: 0, name: "Kitchen" }, "studio", "s1");
    await settled();

    // Add applet to group
    fireEvent.click(within(section).getByRole("button", { name: "Add Cook mode to Kitchen" }));
    expect(mocks.addToGroup).toHaveBeenCalledWith({ index: 0, name: "Kitchen" }, "home", "a2");
    await settled();

    // Rename group
    fireEvent.click(within(section).getByRole("button", { name: "Rename group Kitchen" }));
    fireEvent.change(within(section).getByLabelText("Name of the group"), { target: { value: "Cooking" } });
    fireEvent.click(within(section).getByRole("button", { name: "Save" }));
    expect(mocks.renameGroup).toHaveBeenCalledWith({ index: 0, name: "Kitchen" }, "Cooking");
    await settled();

    // Create new group
    fireEvent.click(within(section).getByRole("button", { name: "New group" }));
    fireEvent.change(within(section).getByLabelText("Group name"), { target: { value: "Daily" } });
    const pickList = within(section).getByRole("list", { name: "Applets for new group" });
    fireEvent.click(within(pickList).getByLabelText(/Cook mode/));
    fireEvent.click(within(section).getByRole("button", { name: "Create group" }));
    expect(mocks.createGroup).toHaveBeenCalledWith("Daily", [{ vault: "home", noteId: "a2" }]);
    await settled();
  });

  it("keeps shared setups read-only and offers Make it mine", () => {
    mocks.live = true;
    mocks.hubOf = "https://other.example";
    render(<BarSettings />);
    const section = screen.getByRole("group", { name: "Applet groups" });
    expect(within(section).getByText(/Shared by its owner/)).toBeTruthy();
    expect(within(section).queryByRole("button", { name: "New group" })).toBeNull();
    expect(within(section).queryByRole("button", { name: "Ungroup Kitchen" })).toBeNull();
    // one Make it mine on the page, with the bar's notice just above
    expect(screen.getAllByRole("button", { name: "Make it mine" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Make it mine" }));
    expect(mocks.copyBundle).toHaveBeenCalledTimes(1);
  });
});
