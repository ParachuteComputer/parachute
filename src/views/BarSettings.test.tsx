// @vitest-environment jsdom
// Settings → Your setup (BarSettings.tsx): a shared setup's Applet groups stay read-only. (The group changes themselves: setup.test.ts, e2e/appletgroups.spec.ts.)
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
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
