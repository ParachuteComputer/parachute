// @vitest-environment jsdom
// Launcher ComponentSheet "Add to home" admin step-up (T-685 / core #317):
// direct success (preserving e2e/worked.spec.ts:76), step-up prompt on { needsAdmin }, return with ?addEmbed params
// and temporary permission ready, completion on tap, and revoking unused permission on cancel.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import Launcher from "./Launcher";
import type { AddEmbedResult, FrameComponent, FrameHome } from "../../bridge/protocol";

const EVENTS_COMPONENT: FrameComponent = {
  noteId: "c1",
  path: "Components/Events",
  id: "events",
  name: "Events",
  glyph: "◷",
  note: "What's on at Techne",
  props: { days: "number" },
};

const mocks = vi.hoisted(() => ({
  home: { start: { vault: "home", noteId: "a1" }, bar: [], parachutes: [], official: [] } as FrameHome,
  addEmbed: vi.fn<(vault: string, noteId: string) => Promise<AddEmbedResult>>(async () => "added"),
  addEmbedAdmin: vi.fn<(vault: string, noteId: string) => Promise<void>>(async () => {}),
  endAddEmbedManage: vi.fn<() => Promise<void>>(async () => {}),
}));

vi.mock("../data", () => ({
  useVaults: () => [
    { key: "home", vault: "kitchen", host: "hub.example", issuer: "https://hub.example", home: true, whose: "mine" },
    { key: "techne", vault: "techne", host: "techne.example", issuer: "https://techne.example", whose: "theirs" },
  ],
  useVaultsLoaded: () => true,
  useHome: () => mocks.home,
  useHomeLoaded: () => true,
  useShownAgain: () => 0,
  usePointers: () => [],
  useComponents: (vault?: string) => (vault === "techne" ? { ok: true, entries: [EVENTS_COMPONENT] } : { ok: true, entries: [] }),
  useVaultQuery: () => ({ state: "ok", data: [] }),
  readerFor: () => ({ queryNotes: async () => [{ id: "n1", path: "Notes/Hello", tags: [] }] }),
  useApplets: () => ({ ok: true, skipped: 0, entries: [] }),
  addEmbed: mocks.addEmbed,
  addEmbedAdmin: mocks.addEmbedAdmin,
  endAddEmbedManage: mocks.endAddEmbedManage,
  addVault: vi.fn(),
  bringIn: vi.fn(async () => {}),
  dismissVault: vi.fn(),
  notNowApplet: vi.fn(),
  pinApplet: vi.fn(),
  startApplet: vi.fn(),
  createGroup: vi.fn(),
  addToGroup: vi.fn(),
  removeFromGroup: vi.fn(),
  renameGroup: vi.fn(),
  moveGroup: vi.fn(),
  moveGroupMember: vi.fn(),
  ungroup: vi.fn(),
}));

afterEach(() => {
  cleanup();
  mocks.home = { start: { vault: "home", noteId: "a1" }, bar: [], parachutes: [], official: [] };
  mocks.addEmbed.mockReset();
  mocks.addEmbed.mockResolvedValue("added");
  mocks.addEmbedAdmin.mockReset();
  mocks.addEmbedAdmin.mockResolvedValue(undefined);
  mocks.endAddEmbedManage.mockReset();
  mocks.endAddEmbedManage.mockResolvedValue(undefined);
});

describe("Launcher ComponentSheet Add to home (T-685 / core #317)", () => {
  it("succeeds directly without admin prompt when addEmbed returns 'added' or 'already'", async () => {
    render(<MemoryRouter initialEntries={["/applets"]}><Launcher /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: /Events/ }));
    const sheet = screen.getByRole("dialog", { name: "Events" });
    fireEvent.click(within(sheet).getByRole("button", { name: "Add to home" }));

    expect(mocks.addEmbed).toHaveBeenCalledWith("techne", "c1");
    expect((await within(sheet).findByRole("status")).textContent).toContain("Added to your home.");
    expect(mocks.addEmbedAdmin).not.toHaveBeenCalled();
    expect(mocks.endAddEmbedManage).not.toHaveBeenCalled();

    mocks.addEmbed.mockResolvedValueOnce("already");
    fireEvent.click(within(sheet).getByRole("button", { name: "Add to home" }));
    expect((await within(sheet).findByRole("status")).textContent).toBe("It's on your home already.");
  });

  it("shows plain-word admin step-up prompt when addEmbed returns { needsAdmin } and starts managing flow on Confirm", async () => {
    mocks.addEmbed.mockResolvedValueOnce({ needsAdmin: "kitchen" });
    render(<MemoryRouter initialEntries={["/applets"]}><Launcher /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: /Events/ }));
    const sheet = screen.getByRole("dialog", { name: "Events" });
    fireEvent.click(within(sheet).getByRole("button", { name: "Add to home" }));

    expect(await within(sheet).findByText(/updates your home applet in kitchen, which needs temporary admin permission/i)).toBeTruthy();
    expect(within(sheet).getByText(/Nothing was added yet\. On your Parachute's page, tick admin for kitchen/i)).toBeTruthy();

    const confirmBtn = within(sheet).getByRole("button", { name: "Confirm permission" });
    fireEvent.click(confirmBtn);
    expect(mocks.addEmbedAdmin).toHaveBeenCalledWith("techne", "c1");
    expect(within(sheet).getByRole("button", { name: "Opening your Parachute…" })).toBeTruthy();
  });

  it("reopens ComponentSheet on return (?addEmbed&addEmbedNote) with ready status and completes Add to home on tap", async () => {
    mocks.home = { start: { vault: "home", noteId: "a1" }, bar: [], parachutes: [], official: [], addEmbedReady: true };
    render(<MemoryRouter initialEntries={["/applets?addEmbed=techne&addEmbedNote=c1"]}><Launcher /></MemoryRouter>);

    const sheet = await screen.findByRole("dialog", { name: "Events" });
    expect(within(sheet).getByRole("status").textContent).toBe("Temporary permission is ready. Tap Add to home to finish.");

    fireEvent.click(within(sheet).getByRole("button", { name: "Add to home" }));
    expect(mocks.addEmbed).toHaveBeenCalledWith("techne", "c1");
    expect((await within(sheet).findByText(/Added to your home\./)).getAttribute("role")).toBe("status");

    // Completing Add to home already revoked the token in addToHome's finally; closing should not double-revoke
    fireEvent.click(within(sheet).getByRole("button", { name: "Done" }));
    expect(mocks.endAddEmbedManage).not.toHaveBeenCalled();
  });

  it("revokes unused temporary admin permission when cancelling ComponentSheet on return", async () => {
    mocks.home = { start: { vault: "home", noteId: "a1" }, bar: [], parachutes: [], official: [], addEmbedReady: true };
    render(<MemoryRouter initialEntries={["/applets?addEmbed=techne&addEmbedNote=c1"]}><Launcher /></MemoryRouter>);

    const sheet = await screen.findByRole("dialog", { name: "Events" });
    fireEvent.click(within(sheet).getByRole("button", { name: "Cancel" }));
    expect(mocks.endAddEmbedManage).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog", { name: "Events" })).toBeNull();
  });

  it("shows non-admin errors as an alert without entering the admin step-up UI", async () => {
    mocks.addEmbed.mockRejectedValueOnce(new Error("Your home shows 6 things already: take one off first."));
    render(<MemoryRouter initialEntries={["/applets"]}><Launcher /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: /Events/ }));
    const sheet = screen.getByRole("dialog", { name: "Events" });
    fireEvent.click(within(sheet).getByRole("button", { name: "Add to home" }));

    expect((await within(sheet).findByRole("alert")).textContent).toBe("Your home shows 6 things already: take one off first.");
    expect(within(sheet).queryByRole("button", { name: "Confirm permission" })).toBeNull();
  });
});
