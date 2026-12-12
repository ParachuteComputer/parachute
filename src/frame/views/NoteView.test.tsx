// Phase 0.7: Shell's own NoteView has a working attachment fetcher and offers Save on links to stored non-image files.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Note } from "@openparachute/surface-client";

const mockCall = vi.fn();

vi.mock("../bridge", () => ({
  call: (...args: unknown[]) => mockCall(...args),
}));

vi.mock("../data", () => ({
  useVault: (key?: string) => (key ? { key, vault: "home", issuer: "https://hub.example", host: "hub.example", hub: "https://hub.example", url: "https://hub.example/vault/home" } : null),
  useVaultQuery: () => ({ state: "loading" as const }),
}));

import NoteView from "./NoteView";

describe("NoteView attachment fetcher and stored-file Save link (T-684 0.7)", () => {
  const origCreate = URL.createObjectURL;
  afterEach(() => {
    mockCall.mockReset();
    URL.createObjectURL = origCreate;
  });

  it("fetches attached images via vault.file and offers Save on stored non-image links via vault.saveFile", async () => {
    URL.createObjectURL = () => "blob:note-view-owl";
    mockCall.mockImplementation(async (method: string) => {
      if (method === "vault.file") return { bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).buffer, type: "image/png" };
      if (method === "vault.saveFile") return { saved: "report.pdf" };
      return null;
    });

    const note = {
      id: "n1",
      path: "Notes/Field",
      content: "![owl](2026-12-11/owl.png)\n\nSee [Quarterly Report](/api/storage/2026-12-11/report.pdf).",
      tags: [],
      metadata: {},
      createdAt: "2026-12-11T00:00:00Z",
      updatedAt: "2026-12-11T00:00:00Z",
    } as unknown as Note;

    render(
      <MemoryRouter initialEntries={["/v/home/n/n1"]}>
        <Routes>
          <Route path="/v/:vault/n/:id" element={<NoteView note={note} />} />
        </Routes>
      </MemoryRouter>,
    );

    const img = await screen.findByRole("img", { name: "owl" });
    expect(img.getAttribute("src")).toBe("blob:note-view-owl");
    expect(mockCall).toHaveBeenCalledWith("vault.file", { vault: "home", id: "n1", path: "2026-12-11/owl.png" });

    const saveBtn = screen.getByRole("button", { name: "Save Quarterly Report" });
    expect(saveBtn.textContent).toContain("Save");
    fireEvent.click(saveBtn);

    await waitFor(() => expect(saveBtn.textContent).toContain("Saved"));
    expect(mockCall).toHaveBeenCalledWith("vault.saveFile", {
      vault: "home",
      id: "n1",
      path: "/api/storage/2026-12-11/report.pdf",
    });
  });
});
