// @vitest-environment jsdom
// The Parachute PIN on the web side (shell/pin.tsx, T-765 Phase 2): a refused call asks the PIN on the app's own sheet
// and calls again with it; the sheet says what follows the PIN on this device. Rust's checks are cargo's (pin.rs).
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { askPin, PinHost, PIN_CANCELLED, withPin } from "./pin";
import { DEFAULTS, type LevelsStatus } from "./levelRules";
import type { Native } from "../services/native";

let status: LevelsStatus = { levels: { ...DEFAULTS }, passcode: true, confirm: "pin", pin_short: false, locked: false, left_ms: null };
// the native shell is the one thing faked
vi.mock("../services/native", () => ({ nativeNow: vi.fn(async () => ({ levelsStatus: vi.fn(async () => status) }) as unknown as Native) }));
afterEach(() => { cleanup(); status = { ...status, confirm: "pin", pin_short: false }; });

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
});
