// T-721: a frame from the main vault reads every vault on the device, so its card says so first ("Can read all your
// vaults."), and on a device that holds the person's key Use it is a signed approval of that exact code, as an applet's
// Allow is: signed only once the frame is known to run here (this record and code, the gate open, its code compiles),
// and nothing is allowed when it can't be signed. A device without the key (a browser tab) allows it here, as before.
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { saveVault, VAULTS_KEY } from "../vault/store";
import { setWhose, WHOSE_KEY } from "../vault/whose";
import { codeHash } from "../applet/code";

// outside this app: the device's key store (holds a key or not; its unlock passes or is cancelled), the self-test's
// verdict on this webview (passed, approved code only), and the hub (one frame record; what is written to it)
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
vi.mock("../applet/selftest/run", () => ({ gateNow: () => "approved-code", selfTestRunning: () => false, subscribeGate: () => () => {}, useGate: () => "approved-code" }));
const SOURCE = "export default function Tiny() { return <main><h1>Tiny</h1></main>; }";
const hub = { rows: [] as Record<string, unknown>[], wrote: [] as { path?: string }[] };
const fakeClient = {
  queryNotes: async (q: { tag?: string }) => (q.tag === "parachute-frame" ? hub.rows : []),
  createNote: async (n: { path?: string }) => { hub.wrote.push(n); return { id: "a1", ...n }; },
  updateNote: async () => ({}),
};
vi.mock("../vault/client", () => ({ clientFor: () => fakeClient, keptClientFor: () => fakeClient, onHubAnswered: () => () => {} }));

const { default: FrameCard, approveFrame, FRAME_SCOPE, READS_ALL_LINE } = await import("./FrameCard");
const { readFrameRecord, currentChoice } = await import("./frameSource");
const { forgetOwnKey } = await import("../applet/approvalStore");

describe("the frame's card, signed", () => {
  let home: ReturnType<typeof saveVault>;
  let hash: string;
  beforeEach(async () => {
    for (const k of [VAULTS_KEY, WHOSE_KEY, "parachute.frames.v1"]) localStorage.removeItem(k);
    home = saveVault({ issuer: "https://hub.example", vault: "kitchen", tokenEndpoint: "https://hub.example/oauth/token", clientId: "c", accessToken: "t", scope: "vault:kitchen:read vault:kitchen:write", addedAt: "2026-12-01T00:00:00Z" });
    setWhose(home, "mine");
    Object.assign(device, { hasKey: true, cancel: false, signed: [] });
    forgetOwnKey();
    hub.rows = [{ id: "n1", path: "Parachute/Frame", extension: "tsx", tags: ["parachute-frame"], content: SOURCE, metadata: {} }];
    hub.wrote = [];
    hash = await codeHash("tsx", SOURCE);
    await readFrameRecord();
  });
  afterEach(() => { cleanup(); });

  it("says first, in bold, that it can read all your vaults", () => {
    const { container } = render(<MemoryRouter><FrameCard vault={home.key} noteId="n1" path="Parachute/Frame" hash={hash} changed={null} /></MemoryRouter>);
    const warn = container.querySelector(".grant-warn")!;
    expect(warn.querySelector("strong")!.textContent).toBe(READS_ALL_LINE);
    expect(READS_ALL_LINE).toBe("Can read all your vaults.");
  });

  it("with the person's key: signs an approval of this exact code for the frame record, keeps it in the main vault, and runs it", async () => {
    expect(await approveFrame({ vault: home.key, noteId: "n1", hash, passcode: null })).toEqual({ ok: true });
    expect(device.signed).toHaveLength(1);
    const c = JSON.parse(device.signed[0].content) as { subject: unknown; approved: boolean; code: string; scope: string; face: string[]; runs: string };
    expect(c).toMatchObject({ subject: { hub: "https://hub.example", vault: "kitchen", record: "n1", applet: "parachute-frame" }, approved: true, code: hash, scope: FRAME_SCOPE, runs: "approved-code" });
    expect(c.face[0]).toBe(READS_ALL_LINE);
    expect(device.signed[0].d).toBe("https://hub.example|kitchen|n1");
    expect(hub.wrote.map((w) => w.path)).toEqual(["Parachute/Approvals/hub.example/kitchen/n1"]);
    expect(currentChoice()).toMatchObject({ run: "vault" });
  });

  it("the unlock cancelled: not approved, and the built-in frame stays", async () => {
    device.cancel = true;
    expect(await approveFrame({ vault: home.key, noteId: "n1", hash, passcode: null })).toEqual({ ok: false, error: "Not approved: The device unlock was cancelled or failed." });
    expect(currentChoice()).toMatchObject({ run: "built-in" });
  });

  it("code other than the frame read here is neither signed nor allowed", async () => {
    expect(await approveFrame({ vault: home.key, noteId: "n1", hash: "tsx:other", passcode: null })).toEqual({ ok: false, error: "the frame changed again: look at it once more" });
    expect(device.signed).toHaveLength(0);
  });

  it("code that doesn't compile is not signed", async () => {
    hub.rows = [{ ...hub.rows[0], content: "export default function ( {" }];
    await readFrameRecord();
    const bad = await codeHash("tsx", "export default function ( {");
    const r = await approveFrame({ vault: home.key, noteId: "n1", hash: bad, passcode: null });
    expect(r.ok).toBe(false);
    expect(device.signed).toHaveLength(0);
  });

  it("without the person's key: nothing to sign, allowed on this device as before", async () => {
    device.hasKey = false;
    expect(await approveFrame({ vault: home.key, noteId: "n1", hash, passcode: null })).toEqual({ ok: true });
    expect(device.signed).toHaveLength(0);
    expect(currentChoice()).toMatchObject({ run: "vault" });
  });
});
