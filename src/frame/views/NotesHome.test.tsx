// P0-1: NotesHome is honest for a guest with a shared vault: hides New note on read-only vaults,
// shows "Shared with you · you can read it" or "Shared with you · you can change it", and omits write affordances on empty read-only vaults.
// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FrameVault } from "../../bridge/protocol";

let mockVaults: FrameVault[] = [];
let mockNotes: { id: string; path: string; content?: string; updatedAt?: string; tags?: string[] }[] = [];
let mockQueryError: Error | null = null;

vi.mock("../data", () => ({
  useVaults: () => mockVaults,
  useHome: () => ({ start: null, bar: [], parachutes: [] }),
  useShownAgain: () => 0,
  readerFor: () => ({
    queryNotes: async () => { if (mockQueryError) throw mockQueryError; return mockNotes; },
    getNote: async () => null,
  }),
}));

import NotesHome from "./NotesHome";

afterEach(() => {
  cleanup();
  mockVaults = [];
  mockNotes = [];
  mockQueryError = null;
  vi.restoreAllMocks();
});

describe("NotesHome for shared vaults (P0-1)", () => {
  it("hides New note and shows read-only shared badge for a read-only shared vault", async () => {
    mockVaults = [{ key: "recipes", vault: "recipes", host: "cloud.parachute.computer", issuer: "https://cloud.parachute.computer", whose: "theirs", level: "read", may: "read", cloud: true }];
    mockNotes = [{ id: "n1", path: "Sourdough", updatedAt: "2026-12-07T10:00:00Z", tags: [] }];

    render(<MemoryRouter><NotesHome /></MemoryRouter>);
    await screen.findByText("Sourdough");

    expect(screen.queryByRole("link", { name: "New note" })).toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: "Notes" })).toBeTruthy();
    expect(screen.getByText(/recipes · Shared with you · you can read it/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Leave or take a copy" }).getAttribute("href")).toBe("/settings/vaults");
  });

  it("hides write affordances on an empty read-only shared vault", async () => {
    mockVaults = [{ key: "recipes", vault: "recipes", host: "cloud.parachute.computer", issuer: "https://cloud.parachute.computer", whose: "theirs", level: "read", cloud: true }];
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

  it("a box vault held for reading with no word against writing: can change it, and no Leave link (Cloud's only)", async () => {
    mockVaults = [{ key: "notes", vault: "notes", host: "box.example", issuer: "https://box.example", whose: "theirs", level: "read" }];
    mockNotes = [{ id: "n1", path: "Plans", updatedAt: "2026-12-07T10:00:00Z", tags: [] }];

    render(<MemoryRouter><NotesHome /></MemoryRouter>);
    await screen.findByText("Plans");

    expect(screen.getByRole("link", { name: "New note" })).toBeTruthy();
    expect(screen.getByText(/Shared with you · you can change it/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Leave or take a copy" })).toBeNull();
  });

  it("an empty vault said to be someone else's that they may write in: the same welcome as their own", async () => {
    mockVaults = [{ key: "attic", vault: "attic", host: "box.example", issuer: "https://box.example", whose: "theirs", level: "read" }];
    mockNotes = [];

    render(<MemoryRouter><NotesHome /></MemoryRouter>);
    await screen.findByText(/A vault keeps your notes\./);
    expect(screen.getByText("Write a note")).toBeTruthy();
  });

  it("an empty Cloud vault shared with them that they may change: the shared line and Write a note, not the owner's welcome", async () => {
    mockVaults = [{ key: "recipes", vault: "recipes", host: "cloud.parachute.computer", issuer: "https://cloud.parachute.computer", whose: "theirs", level: "write", may: "write", cloud: true }];
    mockNotes = [];

    render(<MemoryRouter><NotesHome /></MemoryRouter>);
    await screen.findByText(/Nothing written in recipes yet\./);
    expect(screen.getByText(/recipes · Shared with you · you can change it/)).toBeTruthy();
    expect(screen.getByText("Write a note")).toBeTruthy();
    expect(screen.queryByText(/A vault keeps your notes/)).toBeNull();
    expect(screen.queryByText("Connect your AI")).toBeNull();
  });

  it("a Cloud vault only filed here as someone else's (no door's word, as an unanswered one of their own): the welcome", async () => {
    mockVaults = [{ key: "notes2", vault: "notes2", host: "cloud.parachute.computer", issuer: "https://cloud.parachute.computer", whose: "theirs", level: "write", cloud: true }];
    mockNotes = [];

    render(<MemoryRouter><NotesHome /></MemoryRouter>);
    await screen.findByText(/A vault keeps your notes/);
    expect(screen.getByText("Connect your AI")).toBeTruthy();
  });

  it("All with two shared vaults, both empty, and no home of their own: no one vault named for both", async () => {
    mockVaults = [
      { key: "recipes", vault: "recipes", host: "cloud.parachute.computer", issuer: "https://cloud.parachute.computer", whose: "theirs", level: "write", may: "write", cloud: true },
      { key: "garden", vault: "garden", host: "cloud.parachute.computer", issuer: "https://cloud.parachute.computer", whose: "theirs", level: "write", may: "write", cloud: true },
    ];
    mockNotes = [];

    render(<MemoryRouter><NotesHome /></MemoryRouter>);
    await screen.findByText("Nothing written here yet.");
    expect(screen.queryByText(/Nothing written in recipes/)).toBeNull();
  });

  it("a shared vault's tab among several: the line without the vault's name (the tab says it)", async () => {
    mockVaults = [
      { key: "home", vault: "home", host: "cloud.parachute.computer", issuer: "https://cloud.parachute.computer", whose: "mine", home: true, level: "write" },
      { key: "recipes", vault: "recipes", host: "cloud.parachute.computer", issuer: "https://cloud.parachute.computer", whose: "theirs", level: "read", may: "read", cloud: true },
    ];
    mockNotes = [{ id: "n1", path: "Sourdough", updatedAt: "2026-12-07T10:00:00Z", tags: [] }];

    render(<MemoryRouter initialEntries={["/?in=recipes"]}><NotesHome /></MemoryRouter>);
    await screen.findByText("Sourdough");
    const line = screen.getByText(/Shared with you · you can read it/);
    expect(line.textContent?.startsWith("Shared with you")).toBe(true);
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

describe("NotesHome offline reload state (T-601 / T-679)", () => {
  it("offline with cached notes: renders cached notes with calm status line and no red error or empty-vault onboarding", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    mockVaults = [{ key: "personal", vault: "personal", host: "hub.example", issuer: "https://hub.example", whose: "mine", home: true, level: "write" }];
    mockNotes = [{ id: "n1", path: "Journal/Morning", updatedAt: "2026-12-15T08:00:00Z", tags: [] }];

    render(<MemoryRouter><NotesHome /></MemoryRouter>);
    await screen.findByText("Morning");
    expect(screen.getByRole("status").textContent).toContain("Offline · showing cached notes");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/A vault keeps your notes/)).toBeNull();
  });

  it("offline with unreachable vault and no cached notes: shows calm offline notice and never flashes empty-vault onboarding", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    mockVaults = [{ key: "personal", vault: "personal", host: "hub.example", issuer: "https://hub.example", whose: "mine", home: true, level: "write" }];
    mockQueryError = new Error("personal can't be reached right now.");

    render(<MemoryRouter><NotesHome /></MemoryRouter>);
    const status = await screen.findByText(/Offline · personal couldn't be reached/);
    expect(status.closest("[role=status]")).not.toBeNull();
    expect(screen.queryByText(/Couldn't read personal just now/)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/A vault keeps your notes/)).toBeNull();
    expect(screen.queryByText("Connect your AI")).toBeNull();
  });

  it("online read error: shows problem banner without falsely rendering empty-vault onboarding underneath", async () => {
    mockVaults = [{ key: "personal", vault: "personal", host: "hub.example", issuer: "https://hub.example", whose: "mine", home: true, level: "write" }];
    mockQueryError = new Error("Internal server error (500)");

    render(<MemoryRouter><NotesHome /></MemoryRouter>);
    await screen.findByText("Couldn't read personal just now");
    expect(screen.queryByText(/A vault keeps your notes/)).toBeNull();
    expect(screen.queryByText("Nothing written here yet.")).toBeNull();
  });
});
