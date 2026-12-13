// T-721: a frame from the main vault reads every vault on the device, so its card says so first ("Can read all your
// vaults."), and on a device that holds the person's key Use it is a signed approval of that exact code, as an applet's
// Allow is: nothing is allowed when it can't be signed. A device without the key (a browser tab) allows it here, as before.
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { saveVault, VAULTS_KEY } from "../vault/store";
import { setWhose, WHOSE_KEY } from "../vault/whose";
import { forgetOwnKey } from "../applet/approvalStore";

// the device's key store (the native side, outside this app): holds a key or not; its unlock passes or is cancelled
const sk = generateSecretKey();
const device = { hasKey: true, cancel: false, signed: [] as { content: string; d: string; name: string }[] };
vi.mock("../services/native", () => ({
  nativeNow: async () => (device.hasKey ? {
    keyring: async () => ({ everyday: getPublicKey(sk) }),
    levelsStatus: async () => ({ levels: { code: "unlock" } }),
    approvalSign: async (content: string, d: string, name: string) => {
      if (device.cancel) throw { code: "unlock", message: "The device unlock was cancelled or failed." };
      device.signed.push({ content, d, name });
      return finalizeEvent({ kind: 30479, created_at: Math.floor(Date.now() / 1000), tags: [["d", d]], content }, sk);
    },
  } : null),
}));

const { default: FrameCard, approveFrame, FRAME_SCOPE, READS_ALL_LINE } = await import("./FrameCard");

describe("the frame's card, signed", () => {
  let home: ReturnType<typeof saveVault>;
  beforeEach(() => {
    for (const k of [VAULTS_KEY, WHOSE_KEY]) localStorage.removeItem(k);
    home = saveVault({ issuer: "https://hub.example", vault: "kitchen", tokenEndpoint: "https://hub.example/oauth/token", clientId: "c", accessToken: "t", scope: "vault:kitchen:read vault:kitchen:write", addedAt: "2026-12-01T00:00:00Z" });
    setWhose(home, "mine");
    Object.assign(device, { hasKey: true, cancel: false, signed: [] });
    forgetOwnKey();
    // the hub is out of reach: the approval can't be kept in the main vault, which never stops it being signed here
    vi.stubGlobal("fetch", async () => { throw new TypeError("offline"); });
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("says first, in bold, that it can read all your vaults", () => {
    const { container } = render(<MemoryRouter><FrameCard vault={home.key} noteId="n1" path="Parachute/Frame" hash="tsx:abc" changed={null} /></MemoryRouter>);
    const warn = container.querySelector(".grant-warn")!;
    expect(warn.querySelector("strong")!.textContent).toBe(READS_ALL_LINE);
    expect(READS_ALL_LINE).toBe("Can read all your vaults.");
  });

  it("with the person's key: signs an approval of this exact code for the frame record, then allows it", async () => {
    const r = await approveFrame({ vault: home.key, noteId: "n1", hash: "tsx:abc", mode: "approved-code", passcode: null });
    expect(device.signed).toHaveLength(1);
    const c = JSON.parse(device.signed[0].content) as { subject: unknown; approved: boolean; code: string; scope: string; face: string[]; runs: string };
    expect(c).toMatchObject({ subject: { hub: "https://hub.example", vault: "kitchen", record: "n1", applet: "parachute-frame" }, approved: true, code: "tsx:abc", scope: FRAME_SCOPE, runs: "approved-code" });
    expect(c.face[0]).toBe(READS_ALL_LINE);
    expect(device.signed[0].d).toBe("https://hub.example|kitchen|n1");
    // then the device's own Allow (which, with no frame record read here, says it changed again: it was reached)
    expect(r).toEqual({ ok: false, error: "the frame changed again: look at it once more" });
  });

  it("the unlock cancelled: not approved, and not allowed", async () => {
    device.cancel = true;
    const r = await approveFrame({ vault: home.key, noteId: "n1", hash: "tsx:abc", mode: "sealed", passcode: null });
    expect(r).toEqual({ ok: false, error: "Not approved: The device unlock was cancelled or failed." });
  });

  it("without the person's key: nothing to sign, allowed on this device as before", async () => {
    device.hasKey = false;
    const r = await approveFrame({ vault: home.key, noteId: "n1", hash: "tsx:abc", mode: "sealed", passcode: null });
    expect(device.signed).toHaveLength(0);
    expect(r).toEqual({ ok: false, error: "the frame changed again: look at it once more" });
  });
});
