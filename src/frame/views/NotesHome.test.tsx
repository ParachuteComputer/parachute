// P0-1: NotesHome is honest for a guest with a shared vault: hides New note on read-only vaults,
// shows "Shared with you · you can read it" or "Shared with you · you can change it", and omits write affordances on empty read-only vaults.
// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FrameVault } from "../../bridge/protocol";

let mockVaults: FrameVault[] = [];
let mockNotes: { id: string; path: string; content?: string; updatedAt?: string; tags?: string[] }[] = [];

vi.mock("../data", () => ({
  useVaults: () => mockVaults,
  useHome: () => ({ start: null, bar: [], parachutes: [] }),
  useShownAgain: () => 0,
  readerFor: () => ({
    queryNotes: async () => mockNotes,
    getNote: async () => null,
  }),
}));

import NotesHome from "./NotesHome";

afterEach(() => {
  cleanup();
  mockVaults = [];
  mockNotes = [];
});

describe("NotesHome for shared vaults (P0-1)", () => {
  it("hides New note and shows read-only shared badge for a read-only shared vault", async () => {
    mockVaults = [{ key: "recipes", vault: "recipes", host: "cloud.parachute.computer", issuer: "https://cloud.parachute.computer", whose: "theirs", level: "read", may: "read" }];
    mockNotes = [{ id: "n1", path: "Sourdough", updatedAt: "2026-12-07T10:00:00Z", tags: [] }];

    render(<MemoryRouter><NotesHome /></MemoryRouter>);
    await screen.findByText("Sourdough");

    expect(screen.queryByRole("link", { name: "New note" })).toBeNull();
    expect(screen.getByText(/Shared with you · you can read it/)).toBeTruthy();
  });

  it("hides write affordances on an empty read-only shared vault", async () => {
    mockVaults = [{ key: "recipes", vault: "recipes", host: "cloud.parachute.computer", issuer: "https://cloud.parachute.computer", whose: "theirs", level: "read" }];
    mockNotes = [];

    render(<MemoryRouter><NotesHome /></MemoryRouter>);
    await screen.findByText(/Shared with you · you can read it/);

    expect(screen.queryByRole("link", { name: "New note" })).toBeNull();
    expect(screen.queryByText("Write a note")).toBeNull();
  });

  it("shows New note and writable shared badge for a writable shared vault", async () => {
    mockVaults = [{ key: "recipes", vault: "recipes", host: "cloud.parachute.computer", issuer: "https://cloud.parachute.computer", whose: "theirs", level: "write", may: "write" }];
    mockNotes = [{ id: "n1", path: "Sourdough", updatedAt: "2026-12-07T10:00:00Z", tags: [] }];

    render(<MemoryRouter><NotesHome /></MemoryRouter>);
    await screen.findByText("Sourdough");

    expect(screen.getByRole("link", { name: "New note" }).getAttribute("href")).toBe("/v/recipes/new");
    expect(screen.getByText(/Shared with you · you can change it/)).toBeTruthy();
  });

  it("a vault held for reading whose door says they may change it: can change it (the first change asks for write)", async () => {
    mockVaults = [{ key: "recipes", vault: "recipes", host: "cloud.parachute.computer", issuer: "https://cloud.parachute.computer", whose: "theirs", level: "read", may: "write" }];
    mockNotes = [{ id: "n1", path: "Sourdough", updatedAt: "2026-12-07T10:00:00Z", tags: [] }];

    render(<MemoryRouter><NotesHome /></MemoryRouter>);
    await screen.findByText("Sourdough");

    expect(screen.getByRole("link", { name: "New note" })).toBeTruthy();
    expect(screen.getByText(/Shared with you · you can change it/)).toBeTruthy();
  });

  it("shows New note and no shared badge for the person's own vault", async () => {
    mockVaults = [{ key: "home", vault: "home", host: "cloud.parachute.computer", issuer: "https://cloud.parachute.computer", whose: "mine", home: true, level: "write" }];
    mockNotes = [{ id: "n1", path: "Welcome", updatedAt: "2026-12-07T10:00:00Z", tags: [] }];

    render(<MemoryRouter><NotesHome /></MemoryRouter>);
    await screen.findByText("Welcome");

    expect(screen.getByRole("link", { name: "New note" })).toBeTruthy();
    expect(screen.queryByText(/Shared with you/)).toBeNull();
  });
});
