// @vitest-environment jsdom
// The Parachute PIN on the web side (shell/pin.tsx, T-765 Phase 2): a refused call asks the PIN on the app's own sheet
// and calls again with it; the sheet says what follows the PIN on this device. Rust's checks are cargo's (pin.rs).
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { askPin, PinField, PinHost, pinInput, PIN_CANCELLED, withPin } from "./pin";
import Security from "./Security";
import { DEFAULTS, type LevelsStatus } from "./levelRules";
import type { Native } from "../services/native";

let status: LevelsStatus = { levels: { ...DEFAULTS }, passcode: true, confirm: "pin", pin_short: false, locked: false, left_ms: null };
let pendingStatus: (() => Promise<LevelsStatus>) | null = null;
const idleUnlock = vi.fn(async (pin: string | null) => {
  if (pin !== "135790") throw { code: "passcode", message: "That PIN isn't it." };
  status = { ...status, locked: false };
  return status;
});
// the native shell is the one thing faked
vi.mock("../services/native", () => ({
  nativeNow: vi.fn(async () => ({
    levelsStatus: vi.fn(() => (pendingStatus ? pendingStatus() : Promise.resolve(status))),
    idleTouch: vi.fn(async () => status),
    idleUnlock,
  }) as unknown as Native),
}));

const origCSS = globalThis.CSS;
const origMatchMedia = window.matchMedia;
const stubTextSecurity = (supported: boolean) => {
  Object.defineProperty(globalThis, "CSS", {
    configurable: true,
    value: { supports: (prop: string, val?: string) => supported && prop === "-webkit-text-security" && val === "disc" },
  });
};
const stubCoarsePointer = (coarse: boolean) => {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn((query: string) => ({ matches: coarse && query === "(pointer: coarse)", media: query })),
  });
};

afterEach(() => {
  cleanup();
  pendingStatus = null;
  idleUnlock.mockClear();
  status = { levels: { ...DEFAULTS }, passcode: true, confirm: "pin", pin_short: false, locked: false, left_ms: null };
  Object.defineProperty(globalThis, "CSS", { configurable: true, value: origCSS });
  Object.defineProperty(window, "matchMedia", { configurable: true, value: origMatchMedia });
});

const refusing = (right: string) => vi.fn(async (pin: string | null) => {
  if (pin === null) throw { code: "passcode", message: "Your Parachute PIN is needed for this." };
  if (pin !== right) throw { code: "passcode", message: "That PIN isn't it." };
  return "done";
});

describe("withPin", () => {
  it("asks only when Rust does, again with Rust's words after a wrong one, and gives up on a cancel", async () => {
    const call = refusing("135790");
    const ask = vi.fn().mockResolvedValueOnce("000000").mockResolvedValueOnce("135790");
    await expect(withPin(ask, "Remove your key", call)).resolves.toBe("done");
    expect(ask.mock.calls.map((c) => c[0])).toEqual([{ what: "Remove your key", wrong: null }, { what: "Remove your key", wrong: "That PIN isn't it." }]);
    expect(call.mock.calls.map((c) => c[0])).toEqual([null, "000000", "135790"]);
    // nothing asked when Rust doesn't refuse; any other refusal is the caller's
    const plain = vi.fn(async () => "ok");
    const never = vi.fn();
    await expect(withPin(never, "x", plain)).resolves.toBe("ok");
    expect(never).not.toHaveBeenCalled();
    await expect(withPin(never, "x", async () => { throw { code: "unlock", message: "cancelled" }; })).rejects.toMatchObject({ code: "unlock" });
    await expect(withPin(async () => null, "x", call)).rejects.toMatchObject({ code: PIN_CANCELLED });
  });

  it("says a wait still running on the first sheet, before anything is typed", async () => {
    const wait = "Too many wrong PINs. Try again in 4 minutes.";
    const ask = vi.fn().mockResolvedValueOnce(null);
    await expect(withPin(ask, "Approve", async () => { throw { code: "passcode", message: wait }; })).rejects.toMatchObject({ code: PIN_CANCELLED });
    expect(ask.mock.calls[0][0]).toEqual({ what: "Approve", wrong: wait });
  });
});

describe("the app's PIN sheet", () => {
  it("opens over the app, says the PIN alone with Confirm with the PIN, and hands back what was typed", async () => {
    render(<PinHost />);
    let typed: Promise<string | null> = Promise.resolve(null);
    act(() => { typed = askPin({ what: "Stop trusting Uni's key", wrong: null }); });
    const sheet = await screen.findByRole("dialog", { name: "Your Parachute PIN" });
    expect(sheet.textContent).toContain("Stop trusting Uni's key");
    await waitFor(() => expect(sheet.textContent).toContain("Your PIN"));
    expect(sheet.textContent).not.toContain("unlock");
    const box = sheet.querySelector("input")!;
    // digits on a phone's keyboard, never kept by the browser
    expect([box.type, box.inputMode, box.getAttribute("autocomplete")]).toEqual(["password", "numeric", "off"]);
    // one at a time: a second ask while it is open is null at once
    await expect(askPin({ what: "another", wrong: null })).resolves.toBeNull();
    fireEvent.change(box, { target: { value: "135790" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await expect(typed).resolves.toBe("135790");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("with Confirm with the device's unlock, says the unlock follows; a PIN from before digits gets the full keyboard", async () => {
    status = { ...status, confirm: "unlock", pin_short: true };
    render(<PinHost />);
    let typed: Promise<string | null> = Promise.resolve("x");
    act(() => { typed = askPin({ what: "Approve «Journal»", wrong: "That PIN isn't it." }); });
    const sheet = await screen.findByRole("dialog", { name: "Your Parachute PIN" });
    await waitFor(() => expect(sheet.textContent).toContain("Your PIN, then this device's unlock"));
    expect(screen.getByRole("alert").textContent).toBe("That PIN isn't it.");
    expect(sheet.querySelector("input")!.inputMode).toBe("text");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await expect(typed).resolves.toBeNull();
  });

  it("with no sheet mounted, nothing is asked", async () => {
    await expect(askPin({ what: "x", wrong: null })).resolves.toBeNull();
  });

  it("enters digits with the on-sheet keypad, supports backspace and clear, never auto-submits at 6 digits, and submits on Continue", async () => {
    render(<PinHost />);
    let typed: Promise<string | null> = Promise.resolve(null);
    act(() => { typed = askPin({ what: "Approve «Journal»", wrong: null }); });
    const sheet = await screen.findByRole("dialog", { name: "Your Parachute PIN" });
    const pad = within(sheet).getByRole("group", { name: "PIN keypad" });
    const box = sheet.querySelector("input")!;
    const tap = (name: string) => fireEvent.click(within(pad).getByRole("button", { name }));

    tap("1"); tap("2"); tap("3");
    expect(box.value).toBe("123");
    tap("Backspace");
    expect(box.value).toBe("12");
    tap("Clear");
    expect(box.value).toBe("");

    // 6 digits must NOT auto-submit because Parachute PINs are 6–32 digits
    for (const d of ["1", "3", "5", "7", "9", "0"]) tap(d);
    expect(screen.getByRole("dialog", { name: "Your Parachute PIN" })).toBeTruthy();
    tap("2"); tap("4");
    expect(box.value).toBe("13579024");

    fireEvent.click(within(sheet).getByRole("button", { name: "Continue" }));
    await expect(typed).resolves.toBe("13579024");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("hides the 0–9 keypad when pin_short is true and cancels on Escape", async () => {
    status = { ...status, pin_short: true };
    render(<PinHost />);
    let typed: Promise<string | null> = Promise.resolve("x");
    act(() => { typed = askPin({ what: "Legacy passcode", wrong: null }); });
    const sheet = await screen.findByRole("dialog", { name: "Your Parachute PIN" });
    await waitFor(() => expect(within(sheet).queryByRole("group", { name: "PIN keypad" })).toBeNull());
    const box = sheet.querySelector("input")!;
    expect(box.type).toBe("password");
    expect(box.inputMode).toBe("text");
    fireEvent.keyDown(box, { key: "Escape" });
    await expect(typed).resolves.toBeNull();
  });

  it("uses inputMode=none on coarse-pointer touch devices while the keypad is active", async () => {
    stubTextSecurity(true);
    stubCoarsePointer(true);
    render(<PinHost />);
    let typed: Promise<string | null> = Promise.resolve(null);
    act(() => { typed = askPin({ what: "Approve", wrong: null }); });
    const sheet = await screen.findByRole("dialog", { name: "Your Parachute PIN" });
    const box = sheet.querySelector("input")!;
    expect(box.type).toBe("tel");
    expect(box.inputMode).toBe("none");
    expect(box.className).toContain("pin-masked");
    // in focus, so a hardware keyboard and Escape reach the sheet; inputMode none keeps the phone's keyboard down
    expect(document.activeElement).toBe(box);
    fireEvent.click(within(sheet).getByRole("button", { name: "Cancel" }));
    await expect(typed).resolves.toBeNull();
  });

  it("shows no keypad until the PIN is known to be digits, so a kept letter passcode is never met by digits alone", async () => {
    let resolveStatus!: (s: LevelsStatus) => void;
    pendingStatus = () => new Promise<LevelsStatus>((r) => { resolveStatus = r; });
    render(<PinHost />);
    act(() => { void askPin({ what: "Approve", wrong: null }); });
    const sheet = await screen.findByRole("dialog", { name: "Your Parachute PIN" });
    expect(within(sheet).queryByRole("group", { name: "PIN keypad" })).toBeNull();
    await act(async () => { resolveStatus({ ...status, pin_short: false }); });
    await waitFor(() => expect(within(sheet).getByRole("group", { name: "PIN keypad" })).toBeTruthy());
    fireEvent.click(within(sheet).getByRole("button", { name: "Cancel" }));
  });

  it("Escape on the sheet cancels the PIN and goes no further than the sheet", async () => {
    const outside = vi.fn();
    window.addEventListener("keydown", outside);
    render(<PinHost />);
    let typed: Promise<string | null> = Promise.resolve("x");
    act(() => { typed = askPin({ what: "Approve", wrong: null }); });
    const sheet = await screen.findByRole("dialog", { name: "Your Parachute PIN" });
    fireEvent.keyDown(sheet.querySelector("input")!, { key: "Escape" });
    await expect(typed).resolves.toBeNull();
    expect(outside).not.toHaveBeenCalled();
    window.removeEventListener("keydown", outside);
  });
});

describe("pinInput and PinField", () => {
  it("uses tel + numeric + pin-masked when -webkit-text-security is supported, and falls back to password for short or unsupported browsers", () => {
    stubTextSecurity(true);
    expect(pinInput(false, "text-input")).toMatchObject({ type: "tel", inputMode: "numeric", maxLength: 32, className: "text-input pin-masked" });
    expect(pinInput(true, "text-input")).toMatchObject({
      type: "password",
      inputMode: "text",
      autoComplete: "off",
      className: "text-input",
    });

    stubTextSecurity(false);
    const fallback = pinInput(false, "text-input");
    expect(fallback).toMatchObject({
      type: "password",
      inputMode: "numeric",
      autoComplete: "off",
      className: "text-input",
    });
    expect(fallback.className).not.toContain("pin-masked");
  });

  it("PinField starts in numeric mode before levelsStatus resolves and only switches to text if pin_short is true", async () => {
    stubTextSecurity(true);
    let resolveStatus!: (s: LevelsStatus) => void;
    const deferred = new Promise<LevelsStatus>((r) => { resolveStatus = r; });
    pendingStatus = () => deferred;

    function Wrap() {
      const [v, setV] = useState("");
      return <PinField value={v} onChange={setV} label="Your Parachute PIN" className="text-input" autoFocus />;
    }
    render(<Wrap />);
    const box = screen.getByLabelText("Your Parachute PIN") as HTMLInputElement;
    // Before async levelsStatus resolves: already numeric (never locked into "text")
    expect(box.type).toBe("tel");
    expect(box.inputMode).toBe("numeric");
    expect(box.className).toContain("pin-masked");

    await act(async () => { resolveStatus({ ...status, pin_short: true }); });
    await waitFor(() => expect(box.inputMode).toBe("text"));
    expect(box.type).toBe("password");
    expect(box.className).not.toContain("pin-masked");
  });
});

describe("idle lock PIN keypad", () => {
  it("renders the 0–9 keypad on the idle-lock cover and unlocks with tapped digits", async () => {
    stubTextSecurity(true);
    stubCoarsePointer(true);
    status = { ...status, confirm: "pin", pin_short: false, locked: true };
    render(<Security />);
    const dialog = await screen.findByRole("dialog", { name: "Parachute is locked" });
    const box = within(dialog).getByLabelText("Your Parachute PIN") as HTMLInputElement;
    expect(box.type).toBe("tel");
    expect(box.inputMode).toBe("none");
    const pad = within(dialog).getByRole("group", { name: "PIN keypad" });
    for (const d of ["1", "3", "5", "7", "9", "0"]) fireEvent.click(within(pad).getByRole("button", { name: d }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Unlock" }));
    await waitFor(() => expect(idleUnlock).toHaveBeenCalledWith("135790"));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Parachute is locked" })).toBeNull());
  });

  it("hides the keypad on the idle-lock cover for legacy pin_short passcodes", async () => {
    status = { ...status, confirm: "pin", pin_short: true, locked: true };
    render(<Security />);
    const dialog = await screen.findByRole("dialog", { name: "Parachute is locked" });
    expect(within(dialog).queryByRole("group", { name: "PIN keypad" })).toBeNull();
    const box = within(dialog).getByLabelText("Your Parachute PIN") as HTMLInputElement;
    expect(box.type).toBe("password");
    expect(box.inputMode).toBe("text");
  });
});
