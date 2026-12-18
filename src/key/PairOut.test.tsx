// Pair another device (Settings → Your key): the screen shows the shell's link and code, sends only when the person
// says the codes match, keeps the pairing through a refused unlock, stops it on Cancel or when it goes, and never holds
// the key. The shell is faked (the Tauri bridge); its own sending, gate and relay have Rust tests (tests/pair_send.rs).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { npubEncode } from "nostr-tools/nip19";
import KeySettings from "./KeySettings";
import { PairOut } from "./PairOut";
import { forgetKey } from "./key";

const NPUB = npubEncode(getPublicKey(generateSecretKey()));
const LINK = "nostrpair://aa?secret=00&relay=wss%3A%2F%2Fpairing.buzz.xyz&v=1";
let held: string | null = NPUB;
let passcodeKept = false;
let unlock: "pass" | "cancel" | "busy" | "lost" | "hang" | "bare" = "pass";
let hung: ((e: unknown) => void) | null = null;
let startFails = false;
let answer: (sas: string) => void = () => {};
const asked: { cmd: string; args?: Record<string, unknown> }[] = [];
const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>): Promise<unknown> => {
  asked.push({ cmd, args });
  switch (cmd) {
    case "key_status": return held ? { npub: held } : null;
    case "key_forget": held = null; return undefined;
    // `passcodeKept`: the PIN confirms here (Confirm with the PIN)
    case "levels_status": return { levels: {}, passcode: passcodeKept, confirm: passcodeKept ? "pin" : "unlock", locked: false, left_ms: null };
    case "pair_send_start": if (startFails) throw { code: "pairing", message: "The pairing relay couldn't be reached." }; return { id: asked.filter((a) => a.cmd === "pair_send_start").length, link: LINK, qr: "<svg xmlns='http://www.w3.org/2000/svg'/>" };
    case "pair_send_code": return new Promise<string>((r) => { answer = r; });
    case "pair_send_confirm":
      if (passcodeKept && args?.passcode !== "2468") throw { code: "passcode", message: "That passcode isn't it." };
      if (unlock === "cancel") throw { code: "unlock", message: "The device unlock was cancelled, so nothing was sent." };
      if (unlock === "busy") throw { code: "refused", message: "That was just cancelled. Try again in a moment." };
      if (unlock === "lost") throw { code: "pairing", message: "The pairing relay couldn't be reached." };
      if (unlock === "hang") return new Promise((_, reject) => { hung = reject; });
      if (unlock === "bare") throw "invalid args `id` for command `pair_send_confirm`";
      return { npub: NPUB };
    case "pair_send_cancel": return undefined;
  }
  throw new Error(`not faked: ${cmd}`);
});
vi.mock("@tauri-apps/api/core", () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

beforeEach(() => {
  (window as unknown as { __TAURI_INTERNALS__: object }).__TAURI_INTERNALS__ = {};
  held = NPUB; passcodeKept = false; startFails = false; hung = null; unlock = "pass"; asked.length = 0; answer = () => {};
});
afterEach(() => { cleanup(); delete (window as unknown as { __TAURI_INTERNALS__?: object }).__TAURI_INTERNALS__; });

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); for (let i = 0; i < 20; i++) await Promise.resolve(); });
const calls = (cmd: string) => asked.filter((a) => a.cmd === cmd);
const answered = async (sas = "123456") => { await act(async () => { answer(sas); }); await flush(); };

describe("Pair another device", () => {
  it("shows the link and its QR code, then the code, and sends only once the codes match", async () => {
    const closed = vi.fn();
    render(<PairOut onClose={closed} />);
    await flush();
    expect(screen.getByAltText("Pairing code to scan")).toBeTruthy();
    expect(screen.getByText("Waiting for the other device…")).toBeTruthy();
    expect(calls("pair_send_code")[0].args).toEqual({ id: 1 });
    expect(calls("pair_send_confirm")).toHaveLength(0);
    await answered("123456");
    expect(screen.getByLabelText("Code 1 2 3 4 5 6").textContent).toBe("123 456");
    expect(calls("pair_send_confirm")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "The codes match: send my key" }));
    await flush();
    expect(calls("pair_send_confirm")[0].args).toEqual({ id: 1, passcode: null });
    expect(screen.getByRole("status").textContent).toContain("Your key is on the other device now");
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(closed).toHaveBeenCalled();
    // done: leaving cancels nothing
    cleanup();
    await flush();
    expect(calls("pair_send_cancel")).toHaveLength(0);
  });

  it("copies the link for pasting on the other device", async () => {
    let clip = "";
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { clip = t; } } });
    render(<PairOut onClose={() => {}} />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Copy the link" }));
    await flush();
    expect(clip).toBe(LINK);
    expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy();
  });

  it("a cancelled unlock sends nothing and keeps the pairing, so the person can try again", async () => {
    unlock = "cancel";
    render(<PairOut onClose={() => {}} />);
    await flush();
    await answered();
    fireEvent.click(screen.getByRole("button", { name: "The codes match: send my key" }));
    await flush();
    expect(screen.getByRole("alert").textContent).toBe("The device unlock was cancelled, so nothing was sent.");
    expect(calls("pair_send_cancel")).toHaveLength(0);
    unlock = "pass";
    fireEvent.click(screen.getByRole("button", { name: "The codes match: send my key" }));
    await flush();
    expect(calls("pair_send_confirm").map((c) => c.args?.id)).toEqual([1, 1]);
    expect(screen.getByRole("status").textContent).toContain("Your key is on the other device now");
  });

  it("an unlock that can't show yet keeps the pairing; a pairing that broke is ended in the shell too", async () => {
    unlock = "busy";
    render(<PairOut onClose={() => {}} />);
    await flush();
    await answered();
    fireEvent.click(screen.getByRole("button", { name: "The codes match: send my key" }));
    await flush();
    expect(screen.getByRole("alert").textContent).toBe("That was just cancelled. Try again in a moment.");
    expect(screen.getByRole("button", { name: "The codes match: send my key" })).toBeTruthy();
    expect(calls("pair_send_cancel")).toHaveLength(0);
    unlock = "lost";
    fireEvent.click(screen.getByRole("button", { name: "The codes match: send my key" }));
    await flush();
    expect(calls("pair_send_cancel")[0].args).toEqual({ id: 1, codesDiffer: false });
    expect(screen.getByRole("button", { name: "Start again" })).toBeTruthy();
  });

  it("once the codes are confirmed, Stop asks the shell and shows what it says, never closing silently", async () => {
    unlock = "hang";
    const closed = vi.fn();
    render(<PairOut onClose={closed} />);
    await flush();
    await answered();
    fireEvent.click(screen.getByRole("button", { name: "The codes match: send my key" }));
    await flush();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(screen.queryByRole("button", { name: "They're different" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await flush();
    expect((screen.getByRole("button", { name: "Stopping…" }) as HTMLButtonElement).disabled).toBe(true);
    expect(calls("pair_send_cancel")[0].args).toEqual({ id: 1, codesDiffer: false });
    expect(closed).not.toHaveBeenCalled();
    // the shell answers the waiting confirm: its words show
    await act(async () => { hung?.({ code: "pairing", message: "Your key was sent before the pairing stopped. Check the other device." }); });
    await flush();
    expect(screen.getByRole("alert").textContent).toBe("Your key was sent before the pairing stopped. Check the other device.");
    expect(screen.getByRole("button", { name: "Start again" })).toBeTruthy();
  });

  it("an error without a gate's code ends the pairing", async () => {
    unlock = "bare";
    render(<PairOut onClose={() => {}} />);
    await flush();
    await answered();
    fireEvent.click(screen.getByRole("button", { name: "The codes match: send my key" }));
    await flush();
    expect(calls("pair_send_cancel")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Start again" })).toBeTruthy();
  });

  it("asks this device's PIN when it confirms with it", async () => {
    passcodeKept = true;
    render(<PairOut onClose={() => {}} />);
    await flush();
    await answered();
    const send = screen.getByRole("button", { name: "The codes match: send my key" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Your Parachute PIN"), { target: { value: "1111" } });
    fireEvent.click(send);
    await flush();
    expect(screen.getByRole("alert").textContent).toBe("That passcode isn't it.");
    fireEvent.change(screen.getByLabelText("Your Parachute PIN"), { target: { value: "2468" } });
    fireEvent.click(screen.getByRole("button", { name: "The codes match: send my key" }));
    await flush();
    expect(calls("pair_send_confirm").at(-1)?.args).toEqual({ id: 1, passcode: "2468" });
    expect(screen.getByRole("status").textContent).toContain("Your key is on the other device now");
  });

  it("codes that differ stop the pairing and say nothing was sent; Start again opens a new one", async () => {
    render(<PairOut onClose={() => {}} />);
    await flush();
    await answered();
    fireEvent.click(screen.getByRole("button", { name: "They're different" }));
    await flush();
    expect(calls("pair_send_cancel")[0].args).toEqual({ id: 1, codesDiffer: true });
    expect(calls("pair_send_confirm")).toHaveLength(0);
    expect(screen.getByRole("alert").textContent).toBe("The codes didn't match, so nothing was sent.");
    fireEvent.click(screen.getByRole("button", { name: "Start again" }));
    await flush();
    expect(calls("pair_send_start")).toHaveLength(2);
    expect(calls("pair_send_code").at(-1)?.args).toEqual({ id: 2 });
  });

  it("Cancel, or leaving the screen, stops the pairing", async () => {
    const closed = vi.fn();
    const r = render(<PairOut onClose={closed} />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await flush();
    expect(calls("pair_send_cancel")[0].args).toEqual({ id: 1, codesDiffer: false });
    expect(closed).toHaveBeenCalled();
    r.unmount();
    asked.length = 0;
    render(<PairOut onClose={() => {}} />);
    await flush();
    cleanup();
    await flush();
    expect(calls("pair_send_cancel")).toHaveLength(1);
    // an answer that comes after the screen went changes nothing
    await act(async () => { answer("654321"); });
  });

  it("a pairing that can't start says why and offers to start again", async () => {
    startFails = true;
    render(<PairOut onClose={() => {}} />);
    await flush();
    expect(screen.getByRole("alert").textContent).toBe("The pairing relay couldn't be reached.");
    startFails = false;
    fireEvent.click(screen.getByRole("button", { name: "Start again" }));
    await flush();
    expect(screen.getByAltText("Pairing code to scan")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("Settings → Your key", () => {
  it("offers Pair another device when this device holds a key, and opens it in place", async () => {
    render(<MemoryRouter><KeySettings /></MemoryRouter>);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Pair another device" }));
    await flush();
    expect(calls("pair_send_start")).toHaveLength(1);
    expect(screen.getByAltText("Pairing code to scan")).toBeTruthy();
  });

  it("offers nothing to pair when this device has no key", async () => {
    await forgetKey();
    render(<MemoryRouter><KeySettings /></MemoryRouter>);
    await flush();
    expect(screen.queryByRole("button", { name: "Pair another device" })).toBeNull();
  });

  it("is not there outside the app (a browser tab holds no key)", async () => {
    delete (window as unknown as { __TAURI_INTERNALS__?: object }).__TAURI_INTERNALS__;
    render(<MemoryRouter><KeySettings /></MemoryRouter>);
    await flush();
    expect(screen.queryByRole("button", { name: "Pair another device" })).toBeNull();
    expect(calls("pair_send_start")).toHaveLength(0);
  });
});
