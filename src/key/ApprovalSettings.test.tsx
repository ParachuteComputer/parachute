// Settings -> Approving code (T-625): hide premature Root key npub1... input form unless an anchor is already set.
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import type { VaultRecord } from "../vault/store";

const ownHex = getPublicKey(generateSecretKey());
const anchorHex = getPublicKey(generateSecretKey());
let currentAnchor: string | null = null;
const setAnchorSpy = vi.fn((v: string | null) => { currentAnchor = v; });

const home: VaultRecord = {
  key: "home",
  issuer: "https://hub.example",
  vault: "home",
  tokenEndpoint: "https://hub.example/token",
  clientId: "cid",
  accessToken: "tok",
  scope: "vault:home:write",
  addedAt: "2026-12-01T00:00:00Z",
};

vi.mock("../services/native", () => ({
  nativeNow: async () => ({ keyring: async () => ({ everyday: ownHex }) }),
}));
vi.mock("../vault/hooks", () => ({ useVaults: () => [home] }));
vi.mock("../shell/frameSource", () => ({ homeVault: () => home }));
vi.mock("../applet/approvalStore", () => ({
  anchorNow: () => currentAnchor,
  forgetOwnKey: vi.fn(),
  ownKey: async () => ownHex,
  setAnchor: (v: string | null) => setAnchorSpy(v),
}));

import ApprovalSettings from "./ApprovalSettings";

describe("ApprovalSettings Root key UI (T-625)", () => {
  beforeEach(() => {
    currentAnchor = null;
    setAnchorSpy.mockClear();
  });
  afterEach(() => cleanup());

  it("hides the Root key npub1... input form when no anchor is set on this device", async () => {
    render(<ApprovalSettings />);
    await screen.findByText("Approving code");
    expect(screen.queryByText("Root key")).toBeNull();
    expect(screen.queryByPlaceholderText(/npub1/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /Keep it/i })).toBeNull();
  });

  it("shows the Root key details and Remove button when an anchor is already set", async () => {
    currentAnchor = anchorHex;
    render(<ApprovalSettings />);
    await screen.findByText("Root key");
    expect(screen.queryByPlaceholderText(/npub1/i)).toBeNull();
    const removeBtn = screen.getByRole("button", { name: /Remove it from this device/i });
    fireEvent.click(removeBtn);
    await waitFor(() => expect(setAnchorSpy).toHaveBeenCalledWith(null));
    await screen.findByText(/Root key removed from this device/i);
  });
});
