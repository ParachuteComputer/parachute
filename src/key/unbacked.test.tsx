// D2(b): a key made here whose recovery key the person hasn't said they saved (Make your key, then Later) is the one
// key that is nowhere else: Settings → You says "Not backed up yet" until I saved it. A key that came from elsewhere
// (pasted, paired) is never flagged, and removing the key takes the line with it. The shell is faked (the Tauri bridge).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { npubEncode } from "nostr-tools/nip19";
import KeySettings from "./KeySettings";
import { MakeKey } from "./KeyWays";
import { forgetKey, importKey, pairConfirm } from "./key";

let held: string | null = null;
let pasteGives: string | null = null; // the key a pasted recovery key is (null: a new one)
const fresh = () => npubEncode(getPublicKey(generateSecretKey()));
const invoke = vi.fn(async (cmd: string) => {
  switch (cmd) {
    case "key_status": return held ? { npub: held } : null;
    case "key_import": held = pasteGives ?? fresh(); return { npub: held };
    case "key_create": case "pair_confirm": held = fresh(); return { npub: held };
    case "key_forget": held = null; return undefined;
    case "key_backup": return "nsec1recoverykeyrecoverykeyabcdef";
    case "levels_status": return { levels: {}, passcode: false, locked: false, left_ms: null };
    case "screen_private": return undefined;
  }
  throw new Error(`not faked: ${cmd}`);
});
vi.mock("@tauri-apps/api/core", () => ({ invoke: (cmd: string) => invoke(cmd) }));

beforeEach(async () => {
  (window as unknown as { __TAURI_INTERNALS__: object }).__TAURI_INTERNALS__ = {};
  localStorage.clear(); pasteGives = null;
  if (held) await forgetKey();
});
afterEach(() => { cleanup(); delete (window as unknown as { __TAURI_INTERNALS__?: object }).__TAURI_INTERNALS__; });

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); for (let i = 0; i < 20; i++) await Promise.resolve(); });
const NAG = "Not backed up yet";
const settings = async () => { const r = render(<MemoryRouter><KeySettings /></MemoryRouter>); await flush(); return r; };
async function makeThen(choice: "Later" | "I saved it") {
  const r = render(<MemoryRouter><MakeKey onDone={() => {}} /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Make your key" }));
  await flush();
  if (choice === "I saved it") { fireEvent.click(screen.getByRole("button", { name: "Show my recovery key" })); await flush(); }
  fireEvent.click(screen.getByRole("button", { name: choice }));
  await flush();
  r.unmount();
}

describe("Not backed up yet, in Settings → You", () => {
  it("shows after Make your key → Later, and goes once the backup is done there", async () => {
    await makeThen("Later");
    await settings();
    expect(document.body.textContent).toContain(NAG);
    fireEvent.click(screen.getByRole("button", { name: "Back up your key" }));
    await flush();
    const saved = screen.getByRole("button", { name: "I saved it" }) as HTMLButtonElement;
    expect(saved.disabled).toBe(true); // only once the key was shown
    fireEvent.click(screen.getByRole("button", { name: "Show my recovery key" }));
    await flush();
    fireEvent.click(saved);
    await flush();
    expect(document.body.textContent).not.toContain(NAG);
    expect(screen.getByRole("button", { name: "Back up your key" })).toBeTruthy();
  });

  it("outlives leaving Settings and coming back", async () => {
    await makeThen("Later");
    (await settings()).unmount();
    await settings();
    expect(document.body.textContent).toContain(NAG);
  });

  it("never shows after Make your key → I saved it", async () => {
    await makeThen("I saved it");
    await settings();
    expect(document.body.textContent).not.toContain(NAG);
  });

  it("goes when the key is removed, and doesn't come back for the next key", async () => {
    await makeThen("Later");
    await settings();
    expect(document.body.textContent).toContain(NAG);
    await act(async () => { await forgetKey(); });
    await act(async () => { await importKey("whatever the shell takes"); });
    await flush();
    expect(document.body.textContent).not.toContain(NAG);
  });

  it("never shows for a pasted or paired key, even replacing an unbacked one", async () => {
    await makeThen("Later");
    await act(async () => { await forgetKey(); });
    await act(async () => { await pairConfirm(1); });
    await settings();
    expect(document.body.textContent).not.toContain(NAG);
    await act(async () => { await forgetKey(); });
    await act(async () => { await importKey("x"); });
    await flush();
    expect(document.body.textContent).not.toContain(NAG);
  });

  it("never shows again for the same key pasted back from its recovery key (the person has it)", async () => {
    await makeThen("Later");
    pasteGives = held;
    await act(async () => { await forgetKey(); });
    await act(async () => { await importKey("its recovery key"); });
    await settings();
    expect(document.body.textContent).not.toContain(NAG);
  });

  it("offers no I saved it in Settings for a key that is backed up", async () => {
    await act(async () => { await importKey("x"); });
    await settings();
    fireEvent.click(screen.getByRole("button", { name: "Back up your key" }));
    await flush();
    expect(screen.queryByRole("button", { name: "I saved it" })).toBeNull();
  });
});
