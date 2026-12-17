// @vitest-environment jsdom
// Settings → Storage screen UI tests (§5.1, T-679 Phase 2 Slice 1).

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import Settings from "./Settings";
import { saveVault } from "../vault/store";
import {
  SINGLE_FILE_CAP,
  USER_KEEPER,
  createKeptStore,
  memoryKeptBackend,
  setDeviceKept,
  type KeptStore,
} from "../vault/kept";

describe("Settings → Storage screen", () => {
  let store: KeptStore;

  beforeEach(async () => {
    localStorage.clear();
    store = createKeptStore(memoryKeptBackend(), { defaultCap: () => 200 * 1024 * 1024 });
    setDeviceKept(store);
    const v = saveVault({
      issuer: "https://hub.example",
      vault: "library",
      tokenEndpoint: "https://hub.example/oauth/token",
      clientId: "c",
      accessToken: "t",
      refreshToken: "r",
      scope: "vault:library:read vault:library:write",
      addedAt: "2026-12-01T00:00:00Z",
    });

    await store.keepFolder({ vault: v.key, who: "https://hub.example", pathPrefix: "Books/", filesMode: "all", keeper: USER_KEEPER });
    await store.updateFolder(v.key, "Books/", {
      state: "ready",
      syncedAt: Date.now() - 120_000,
      itemCount: 14,
      byteSize: Math.round(12.4 * 1024 * 1024),
      skippedFiles: [
        { recordId: "r1", recordPath: "Books/Big.md", path: "2026-12-01/audiobook.mp3", size: SINGLE_FILE_CAP + 5 * 1024 * 1024, reason: "over_file_cap" },
      ],
    });
  });

  afterEach(() => {
    cleanup();
    setDeviceKept(null);
  });

  it("shows Storage row in Settings list and per-vault/per-folder usage, skipped >100 MB files, cap selector, and Remove from this device", async () => {
    render(
      <MemoryRouter initialEntries={["/settings/storage"]}>
        <Routes>
          <Route path="/settings" element={<Settings />} />
          <Route path="/settings/:page" element={<Settings />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText("Books/ · 14 items · 12.4 MB")).toBeTruthy();
    expect(screen.getByText(/12\.4 MB of 200 MB used/)).toBeTruthy();
    expect(screen.getByText(/Skipped audiobook\.mp3/)).toBeTruthy();
    expect(screen.getByText(/over 100 MB file limit/)).toBeTruthy();

    // Change per-vault storage limit
    const capSelect = screen.getByLabelText("Storage limit for library") as HTMLSelectElement;
    fireEvent.change(capSelect, { target: { value: String(500 * 1024 * 1024) } });
    await waitFor(() => {
      expect(screen.getByText(/12\.4 MB of 500 MB used/)).toBeTruthy();
    });

    // Click "Remove from this device" for Books/
    fireEvent.click(screen.getByRole("button", { name: "Remove Books/ from this device" }));
    await waitFor(() => {
      expect(screen.queryByText("Books/ · 14 items · 12.4 MB")).toBeNull();
      expect(screen.getByText("Nothing kept offline yet.")).toBeTruthy();
    });
  });

  it("shows Storage row with live total size in the Settings root list", async () => {
    render(
      <MemoryRouter initialEntries={["/settings"]}>
        <Routes>
          <Route path="/settings" element={<Settings />} />
          <Route path="/settings/:page" element={<Settings />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText("Storage")).toBeTruthy();
    expect(await screen.findByText("12.4 MB")).toBeTruthy();
  });

  it("lets the user keep a new folder offline, toggle notes-only vs with-files, and rejects system folders", async () => {
    render(
      <MemoryRouter initialEntries={["/settings/storage"]}>
        <Routes>
          <Route path="/settings/:page" element={<Settings />} />
        </Routes>
      </MemoryRouter>,
    );

    const input = (await screen.findByLabelText("Folder to keep offline in library")) as HTMLInputElement;
    // System folder refused cleanly
    fireEvent.change(input, { target: { value: "Parachute/Settings" } });
    fireEvent.click(screen.getByRole("button", { name: "Keep offline" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("System folders");

    // Add a real folder (auto-appends trailing slash, respects Include files checkbox)
    const filesCheckbox = screen.getByLabelText("Include files") as HTMLInputElement;
    expect(filesCheckbox.checked).toBe(true);
    fireEvent.click(filesCheckbox);
    expect(filesCheckbox.checked).toBe(false);

    fireEvent.change(input, { target: { value: "Inbox" } });
    fireEvent.click(screen.getByRole("button", { name: "Keep offline" }));

    await waitFor(() => {
      expect(screen.getByText(/Inbox\/ · 0 items/)).toBeTruthy();
      expect(screen.getByText(/notes only/)).toBeTruthy();
    });
    expect(store.foldersForVault("library").some((f) => f.pathPrefix === "Inbox/" && f.filesMode === "none" && f.keepers.includes(USER_KEEPER))).toBe(true);
  });
});
