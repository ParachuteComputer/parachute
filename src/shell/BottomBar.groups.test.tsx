// @vitest-environment jsdom
// T-734 Phase 1 bar group highlight polish: when a phone group panel is open, only the open group spot is highlighted
// (no dual highlight with the active place or another active group spot).
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import BottomBar from "./BottomBar";

const RECIPES = { vault: "home", noteId: "r1", name: "Recipe box", glyph: "❀", href: "/v/home/a/r1", place: { vault: "home", applet: "Applets/Recipes" } };
const COOK = { vault: "home", noteId: "c1", name: "Cook mode", glyph: "♨", href: "/v/home/a/c1", place: { vault: "home", applet: "Applets/Cook mode" } };
const MAIL = { vault: "home", noteId: "m1", name: "Mail", glyph: "✉", href: "/v/home/a/m1", place: { vault: "home", applet: "Applets/Mail" } };
const PEOPLE = { vault: "home", noteId: "p1", name: "People", glyph: "☺", href: "/v/home/a/p1", place: { vault: "home", applet: "Applets/People" } };

vi.mock("./homeSettings", () => ({
  useSettings: () => ({
    bar: {
      start: null,
      pins: [RECIPES, COOK, MAIL, PEOPLE],
      entries: [{ screen: "home" }, RECIPES, COOK, MAIL, PEOPLE],
      spots: [
        { kind: "one", entry: { screen: "home" } },
        { kind: "group", index: 0, group: { name: "Kitchen", places: [RECIPES.place, COOK.place] }, members: [RECIPES, COOK] },
        { kind: "group", index: 1, group: { name: "People", places: [MAIL.place, PEOPLE.place] }, members: [MAIL, PEOPLE] },
      ],
    },
    bundle: { id: "start", name: "Start", glyph: "▦", note: "", look: "notes", sources: [], hide: [], bar: null, base: [{ screen: "home" }], groups: [], opens: [], keep: "auto", security: {}, parachute: true, own: null, noteId: null },
  }),
  itemKey: (e: { vault?: string; noteId?: string; screen?: string }) => (e.vault ? `${e.vault}|${e.noteId}` : `screen:${e.screen}`),
  move: vi.fn(), pinApplet: vi.fn(), setStart: vi.fn(),
  groupWith: vi.fn(), moveMember: vi.fn(), moveSpot: vi.fn(), renameGroup: vi.fn(), takeOut: vi.fn(), ungroup: vi.fn(),
}));
vi.mock("../vault/hooks", () => ({ useVaults: () => [{ key: "home", vault: "home", issuer: "https://hub.example" }] }));
vi.mock("./frameSource", () => ({ homeVault: (v: { key: string }[]) => v[0] ?? null, useFrameBar: () => ({ slot: null, failedWhy: "" }) }));
vi.mock("../services/signals", () => ({ useBadge: () => 0, useBadges: () => 0, useBadgeOf: () => () => 0 }));
// (the bar's slot runs a frame's own Bar: none here, BottomBar.slot.test.tsx has it)
vi.mock("./BarSlot", () => ({ default: () => null }));
vi.mock("../applet/approvedStore", async (importOriginal) => ({ ...(await importOriginal<typeof import("../applet/approvedStore")>()), useUpdateWaits: () => false }));
vi.mock("./newApplets", () => ({ useNewPlaces: () => [], madeLine: () => "", notNow: vi.fn(), pinNew: vi.fn() }));
vi.mock("./InboxSheet", () => ({ default: () => null, BELL: "🔔", useInboxCount: () => 0 }));

afterEach(cleanup);

describe("BottomBar group highlight state (T-734 Phase 1)", () => {
  it("marks nav with home-bar-group-open when a group panel opens on phone, and dims another active group spot", () => {
    // Active route is Mail (inside People group)
    render(<MemoryRouter initialEntries={["/v/home/a/m1"]}><BottomBar /></MemoryRouter>);
    const nav = screen.getByRole("navigation", { name: "Bar" });
    const kitchen = screen.getByRole("button", { name: /^Kitchen/ });
    const people = screen.getByRole("button", { name: /^People/ });

    // Before opening Kitchen: People is lit, Kitchen is closed, nav has no group-open class
    expect(nav.className).not.toContain("home-bar-group-open");
    expect(people.className).toContain("lit");
    expect(kitchen.getAttribute("aria-expanded")).toBe("false");

    // Tap Kitchen: nav gets home-bar-group-open, Kitchen is expanded, People is no longer lit
    fireEvent.click(kitchen);
    expect(nav.className).toContain("home-bar-group-open");
    expect(kitchen.getAttribute("aria-expanded")).toBe("true");
    expect(people.className).not.toContain("lit");

    // Close Kitchen via Escape: People becomes lit again, nav loses home-bar-group-open
    fireEvent.keyDown(window, { key: "Escape" });
    expect(nav.className).not.toContain("home-bar-group-open");
    expect(kitchen.getAttribute("aria-expanded")).toBe("false");
    expect(people.className).toContain("lit");
  });

  it("sets home-bar-group-open when on Vault and opening Kitchen, so Vault does not dual-highlight", () => {
    render(<MemoryRouter initialEntries={["/"]}><BottomBar /></MemoryRouter>);
    const nav = screen.getByRole("navigation", { name: "Bar" });
    const vault = screen.getByRole("link", { name: "Vault" });
    const kitchen = screen.getByRole("button", { name: /^Kitchen/ });

    expect(vault.getAttribute("aria-current")).toBe("page");
    expect(nav.className).not.toContain("home-bar-group-open");

    fireEvent.click(kitchen);
    expect(nav.className).toContain("home-bar-group-open");
    expect(kitchen.getAttribute("aria-expanded")).toBe("true");
    // aria-current stays semantically on Vault while CSS suppresses the visual dual highlight
    expect(vault.getAttribute("aria-current")).toBe("page");
  });
});
