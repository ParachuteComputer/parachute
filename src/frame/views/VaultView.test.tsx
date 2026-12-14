// T-629 P0-1: a guest with only a shared vault lands here (/vault → /v/<key>): the vault says it is shared with them,
// what they may do, and (on Cloud) leads to Leave and Take a copy; a read-only one has no New note.
// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FrameVault } from "../../bridge/protocol";

let mockVault: FrameVault | null = null;
let mockNotes: unknown[] = [];
vi.mock("../data", () => ({
  useVault: () => mockVault,
  useHome: () => ({ viewer: null, start: null, bar: [], parachutes: [] }),
  useHomeLoaded: () => true,
  useApplets: () => ({ ok: true, entries: [] }),
  useVaultQuery: () => ({ state: "ok", data: mockNotes }),
  useVaults: () => (mockVault ? [mockVault] : []),
}));

import VaultView, { loadVaultNotes } from "./VaultView";

const at = (v: FrameVault) => {
  mockVault = v;
  render(<MemoryRouter initialEntries={[`/v/${v.key}`]}><Routes><Route path="/v/:vault" element={<VaultView />} /></Routes></MemoryRouter>);
};
const recipes: FrameVault = { key: "recipes", vault: "recipes", host: "cloud.parachute.computer", issuer: "https://cloud.parachute.computer", whose: "theirs", level: "read", may: "read", cloud: true };

afterEach(() => { cleanup(); mockVault = null; mockNotes = []; });

describe("VaultView for a vault shared with the person (T-629)", () => {
  it("a read-only Cloud vault: the shared line, Leave or take a copy, no New note", () => {
    at(recipes);
    expect(screen.getByText(/Shared with you · you can read it/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Leave or take a copy" }).getAttribute("href")).toBe("/settings/vaults");
    expect(screen.queryByRole("link", { name: "New note" })).toBeNull();
  });

  it("one they may change: New note", () => {
    at({ ...recipes, may: "write" });
    expect(screen.getByText(/Shared with you · you can change it/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "New note" })).toBeTruthy();
  });

  it("the person's own: no shared line", () => {
    at({ ...recipes, whose: "mine", may: undefined, level: "write" });
    expect(screen.queryByText(/Shared with you/)).toBeNull();
    expect(screen.getByRole("link", { name: "New note" })).toBeTruthy();
  });
});

describe("VaultView on a schema-34 vault (T-643)", () => {
  it("an applet's record is listed with its plain tag, never its machine type", () => {
    mockNotes = [{ id: "a1", path: "Applets/Cook mode", tags: ["parachute/applet", "applet"], createdAt: "2026-12-01T00:00:00Z" }];
    at({ ...recipes, whose: "mine", may: undefined, level: "write" });
    expect(screen.getByText("Cook mode")).toBeTruthy();
    expect(document.body.textContent).toContain("#applet");
    expect(document.body.textContent).not.toMatch(/parachute\//);
  });
});

describe("loadVaultNotes paging past Parachute housekeeping (T-721)", () => {
  it("pages past Parachute/Reports and Parachute/Approvals so user notes aren't crowded off the first screen", async () => {
    const all = [
      ...Array.from({ length: 50 }, (_, i) => ({ id: `r${i}`, path: `Parachute/Reports/app-${i}`, tags: ["applet-report"] })),
      ...Array.from({ length: 20 }, (_, i) => ({ id: `a${i}`, path: `Parachute/Approvals/h/v/${i}`, tags: ["parachute-approval"] })),
      { id: "u1", path: "Recipes/Tomato toast", tags: ["recipe"] },
    ];
    const seenOffsets: Array<number | undefined> = [];
    const out = await loadVaultNotes({
      queryNotes: async (q) => {
        seenOffsets.push(q.offset);
        const start = q.offset ?? 0;
        return all.slice(start, start + (q.limit ?? 60)) as never;
      },
    }, "");
    expect(seenOffsets).toEqual([undefined, 60]);
    expect(out.map((n) => n.path)).toEqual(["Recipes/Tomato toast"]);
  });

  it("returns the first housekeeping page when no user notes exist so VaultView doesn't misread a full housekeeping vault as empty", async () => {
    const all = Array.from({ length: 65 }, (_, i) => ({ id: `r${i}`, path: `Parachute/Reports/app-${i}`, tags: ["applet-report"] }));
    const out = await loadVaultNotes({
      queryNotes: async (q) => all.slice(q.offset ?? 0, (q.offset ?? 0) + (q.limit ?? 60)) as never,
    }, "");
    expect(out).toHaveLength(60);
  });
});
