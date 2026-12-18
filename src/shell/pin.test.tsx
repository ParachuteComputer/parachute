// @vitest-environment jsdom
// The Parachute PIN on the web side (shell/pin.tsx, T-765 Phase 2): a refused call asks the PIN on the app's own sheet
// and calls again with it; the sheet says what follows the PIN on this device. Rust's checks are cargo's (pin.rs).
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { askPin, PinDots, PinField, PinHost, pinInput, PinKeypad, PinSetupSheet, PIN_CANCELLED, PIN_TEXT_OK, textPinCut, withPin } from "./pin";
import Security, { lockNow } from "./Security";
import { DEFAULTS, type LevelsStatus } from "./levelRules";
import type { Native } from "../services/native";

let status: LevelsStatus = { levels: { ...DEFAULTS }, passcode: true, confirm: "pin", pin_short: false, pin_numeric: true, locked: false, left_ms: null };
let pendingStatus: (() => Promise<LevelsStatus>) | null = null;
const idleUnlock = vi.fn(async (pin: string | null) => {
  if (pin !== kept) throw { code: "passcode", message: "That PIN isn't it." };
  status = { ...status, locked: false };
  return status;
});
// the PIN's commands as pin.rs answers them, in short (the PIN kept here is `kept`); what each was called with is kept
let kept: string | null = "135790";
const calls: unknown[][] = [];
const fakeNative = {
  levelsStatus: vi.fn(() => (pendingStatus ? pendingStatus() : Promise.resolve(status))),
  idleTouch: vi.fn(async () => status),
  idleUnlock,
  idleLockNow: vi.fn(async () => {
    calls.push(["lock"]);
    if (status.confirm === "pin" && !status.passcode) throw { code: "passcode_unset", message: "Set a Parachute PIN first." };
    status = { ...status, locked: true };
    return status;
  }),
  passcodeSet: vi.fn(async (old: string | null, next: string | null) => {
    calls.push(["set", old, next]);
    if (kept !== null && old !== kept) throw { code: "passcode", message: "That PIN isn't it." };
    kept = next;
    status = { ...status, passcode: next !== null, pin_short: false, pin_numeric: next === null || /^\d{6,32}$/.test(next) };
  }),
  pinConfirmWith: vi.fn(async (c: string, pin: string | null) => {
    calls.push(["confirm", c, pin]);
    if (pin !== kept) throw { code: "passcode", message: "That PIN isn't it." };
    status = { ...status, confirm: c as LevelsStatus["confirm"] };
  }),
};
// the native shell is the one thing faked
vi.mock("../services/native", () => ({ nativeNow: vi.fn(async () => fakeNative as unknown as Native) }));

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
  calls.length = 0;
  kept = "135790";
  status = { levels: { ...DEFAULTS }, passcode: true, confirm: "pin", pin_short: false, pin_numeric: true, locked: false, left_ms: null };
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

const typed_ = (sheet: HTMLElement) => within(sheet).getByLabelText(/PIN/, { selector: "input" }) as HTMLInputElement;
const dots = (el: HTMLElement) => [...el.querySelectorAll(".pin-dot")].map((d) => (d.classList.contains("filled") ? "●" : "○")).join("");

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

  it("with Confirm with the device's unlock, says the unlock follows, a wrong PIN too; a PIN from before digits gets the full keyboard", async () => {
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

  it("draws dots, not a text box: the keypad fills them, Backspace takes one, holding it clears, 6 never auto-submits", async () => {
    render(<PinHost />);
    let typed: Promise<string | null> = Promise.resolve(null);
    act(() => { typed = askPin({ what: "Approve «Journal»", wrong: null }); });
    const sheet = await screen.findByRole("dialog", { name: "Your Parachute PIN" });
    const pad = await within(sheet).findByRole("group", { name: "PIN keypad" });
    const box = typed_(sheet);
    const tap = (name: string) => fireEvent.click(within(pad).getByRole("button", { name }));
    // 0–9 and Backspace: no text Clear key
    expect(within(pad).getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "Backspace"]);
    expect(dots(sheet)).toBe("○○○○○○");
    tap("1"); tap("2"); tap("3");
    expect(box.value).toBe("123");
    expect(dots(sheet)).toBe("●●●○○○");
    tap("Backspace");
    expect(box.value).toBe("12");
    vi.useFakeTimers();
    try {
      const back = within(pad).getByRole("button", { name: "Backspace" });
      fireEvent.pointerDown(back);
      act(() => { vi.advanceTimersByTime(600); });
      fireEvent.pointerUp(back);
      fireEvent.click(back);
    } finally { vi.useRealTimers(); }
    expect(box.value).toBe("");
    // 6 must NOT auto-submit: PINs are 6–32 digits; past 6, a dot more for each
    for (const d of ["1", "3", "5", "7", "9", "0"]) tap(d);
    expect(screen.getByRole("dialog", { name: "Your Parachute PIN" })).toBeTruthy();
    tap("2"); tap("4");
    expect(box.value).toBe("13579024");
    expect(dots(sheet)).toBe("●●●●●●●●");
    // a hardware keyboard: letters never get in
    fireEvent.change(box, { target: { value: "13579024a" } });
    expect(box.value).toBe("13579024");
    fireEvent.click(within(sheet).getByRole("button", { name: "Continue" }));
    await expect(typed).resolves.toBe("13579024");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("hides the 0–9 keypad and the dots when pin_short is true, and cancels on Escape", async () => {
    status = { ...status, pin_short: true };
    render(<PinHost />);
    let typed: Promise<string | null> = Promise.resolve("x");
    act(() => { typed = askPin({ what: "Legacy passcode", wrong: null }); });
    const sheet = await screen.findByRole("dialog", { name: "Your Parachute PIN" });
    await waitFor(() => expect(sheet.querySelector("input")!.inputMode).toBe("text"));
    expect(within(sheet).queryByRole("group", { name: "PIN keypad" })).toBeNull();
    expect(sheet.querySelector(".pin-dots")).toBeNull();
    const box = sheet.querySelector("input")!;
    expect(box.type).toBe("password");
    fireEvent.change(box, { target: { value: "garden-gate" } });
    expect(box.value).toBe("garden-gate");
    fireEvent.keyDown(box, { key: "Escape" });
    await expect(typed).resolves.toBeNull();
  });

  it("uses inputMode=none on coarse-pointer touch devices while the keypad is active, the box in focus", async () => {
    stubTextSecurity(true);
    stubCoarsePointer(true);
    render(<PinHost />);
    let typed: Promise<string | null> = Promise.resolve(null);
    act(() => { typed = askPin({ what: "Approve", wrong: null }); });
    const sheet = await screen.findByRole("dialog", { name: "Your Parachute PIN" });
    const box = sheet.querySelector("input")!;
    expect(box.type).toBe("tel");
    expect(box.inputMode).toBe("none");
    expect(box.className).toContain("pin-entry-input");
    // in focus, so a hardware keyboard and Escape reach the sheet; inputMode none keeps the phone's keyboard down
    expect(document.activeElement).toBe(box);
    fireEvent.click(within(sheet).getByRole("button", { name: "Cancel" }));
    await expect(typed).resolves.toBeNull();
  });

  it("shows no keypad until the PIN is known to be digits, so a kept letter passcode is never met by digits alone", async () => {
    let resolveStatus!: (s: LevelsStatus) => void;
    pendingStatus = () => new Promise<LevelsStatus>((r) => { resolveStatus = r; });
    render(<PinHost />);
    let typed: Promise<string | null> = Promise.resolve(null);
    act(() => { typed = askPin({ what: "Approve", wrong: null }); });
    const sheet = await screen.findByRole("dialog", { name: "Your Parachute PIN" });
    expect(within(sheet).queryByRole("group", { name: "PIN keypad" })).toBeNull();
    await act(async () => { resolveStatus({ ...status, pin_short: false }); });
    await waitFor(() => expect(within(sheet).getByRole("group", { name: "PIN keypad" })).toBeTruthy());
    fireEvent.click(within(sheet).getByRole("button", { name: "Cancel" }));
    await expect(typed).resolves.toBeNull();
  });

  it("before it is known whether the kept PIN is digits, letters typed on a keyboard are kept as typed", async () => {
    pendingStatus = () => new Promise<LevelsStatus>(() => {});
    render(<PinHost />);
    let typed: Promise<string | null> = Promise.resolve(null);
    act(() => { typed = askPin({ what: "Approve", wrong: null }); });
    const sheet = await screen.findByRole("dialog", { name: "Your Parachute PIN" });
    fireEvent.change(typed_(sheet), { target: { value: "garden-gate" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Continue" }));
    await expect(typed).resolves.toBe("garden-gate");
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

describe("PinDots and PinKeypad", () => {
  it("six outlines to start, filling as digits come, one more for each past six, to 32", () => {
    const { container, rerender } = render(<PinDots length={0} />);
    expect(dots(container)).toBe("○○○○○○");
    rerender(<PinDots length={4} />);
    expect(dots(container)).toBe("●●●●○○");
    rerender(<PinDots length={12} />);
    expect(dots(container)).toBe("●".repeat(12));
    rerender(<PinDots length={40} />);
    expect(dots(container)).toBe("●".repeat(32));
  });

  it("stops at 32 digits and does nothing disabled", () => {
    const onChange = vi.fn();
    const { rerender } = render(<PinKeypad value={"1".repeat(32)} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "5" }));
    expect(onChange).not.toHaveBeenCalled();
    rerender(<PinKeypad value="12" onChange={onChange} disabled />);
    fireEvent.click(screen.getByRole("button", { name: "5" }));
    expect(onChange).not.toHaveBeenCalled();
  });
});

const setupSheet = (props: Partial<Parameters<typeof PinSetupSheet>[0]> & { mode: "set" | "change" | "remove" }) => {
  const onDone = vi.fn();
  const onCancel = vi.fn();
  render(<PinSetupSheet native={fakeNative as unknown as Native} onDone={onDone} onCancel={onCancel} {...props} />);
  return { onDone, onCancel };
};
const sheetIn = (name: string) => screen.getByRole("dialog", { name });
const enter = (sheet: HTMLElement, label: string, code: string) => fireEvent.change(within(sheet).getByLabelText(label), { target: { value: code } });
const press = (sheet: HTMLElement, name: string) => fireEvent.click(within(sheet).getByRole("button", { name }));

describe("setting, changing and removing the PIN on its own sheet", () => {
  it("set: choose 6+ digits, then again; a mismatch says so, clears the second, and Back chooses again", async () => {
    kept = null;
    status = { ...status, passcode: false, confirm: "unlock" };
    const { onDone } = setupSheet({ mode: "set" });
    const sheet = sheetIn("Set a Parachute PIN");
    expect(sheet.textContent).toContain("Step 1 of 2");
    expect(sheet.textContent).toContain("6 or more digits");
    const next = within(sheet).getByRole("button", { name: "Next" }) as HTMLButtonElement;
    const pad = within(sheet).getByRole("group", { name: "PIN keypad" });
    for (const d of ["2", "4", "6", "8", "1"]) fireEvent.click(within(pad).getByRole("button", { name: d }));
    expect(next.disabled).toBe(true);
    expect(sheet.textContent).toContain("5 of 6 digits");
    fireEvent.click(within(pad).getByRole("button", { name: "0" }));
    expect(next.disabled).toBe(false);
    expect(sheet.textContent).toContain("6 digits — tap Next, or keep adding");
    press(sheet, "Next");
    expect(sheet.textContent).toContain("Enter it again");
    expect(sheet.textContent).toContain("Step 2 of 2");
    enter(sheet, "New PIN, again", "246811");
    press(sheet, "Save PIN");
    expect(within(sheet).getByRole("alert").textContent).toBe("Those didn't match. Try again.");
    expect((within(sheet).getByLabelText("New PIN, again") as HTMLInputElement).value).toBe("");
    expect(calls).toEqual([]);
    // Back: choose again
    press(sheet, "Back");
    expect((within(sheet).getByLabelText("New PIN") as HTMLInputElement).value).toBe("");
    enter(sheet, "New PIN", "13579135");
    press(sheet, "Next");
    enter(sheet, "New PIN, again", "13579135");
    press(sheet, "Save PIN");
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("PIN set. To confirm everything with it, choose Parachute PIN under Confirm with."));
    expect(calls).toEqual([["set", null, "13579135"]]);
  });

  it("set from Confirm with: on Save the PIN is kept and then confirms, in one go", async () => {
    kept = null;
    status = { ...status, passcode: false, confirm: "unlock" };
    const { onDone } = setupSheet({ mode: "set", confirm: true });
    const sheet = sheetIn("Set a Parachute PIN");
    expect(sheet.textContent).toContain("This device will confirm actions with this PIN instead of its screen lock.");
    enter(sheet, "New PIN", "246810");
    press(sheet, "Next");
    enter(sheet, "New PIN, again", "246810");
    press(sheet, "Save PIN");
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("PIN set. This device now confirms with it."));
    expect(calls).toEqual([["set", null, "246810"], ["confirm", "pin", "246810"]]);
    expect(status.confirm).toBe("pin");
  });

  it("change: the PIN now, a new one, again; a wrong PIN now goes back to it with Rust's words", async () => {
    const { onDone } = setupSheet({ mode: "change" });
    const sheet = sheetIn("Change your PIN");
    expect(sheet.textContent).toContain("Step 1 of 3");
    enter(sheet, "Your PIN now", "000000");
    press(sheet, "Next");
    enter(sheet, "New PIN", "975310");
    press(sheet, "Next");
    enter(sheet, "New PIN, again", "975310");
    press(sheet, "Save PIN");
    await waitFor(() => expect(within(sheet).getByRole("alert").textContent).toBe("That PIN isn't it."));
    expect(sheet.textContent).toContain("Enter your PIN now");
    enter(sheet, "Your PIN now", "135790");
    press(sheet, "Next");
    // the new one is kept between tries
    expect((within(sheet).getByLabelText("New PIN") as HTMLInputElement).value).toBe("975310");
    press(sheet, "Next");
    enter(sheet, "New PIN, again", "975310");
    press(sheet, "Save PIN");
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("PIN changed."));
    expect(calls.at(-1)).toEqual(["set", "135790", "975310"]);
  });

  it("change: a refusal that isn't a wrong PIN (the unlock cancelled) keeps the PIN now, so Save again never sends an empty one", async () => {
    fakeNative.passcodeSet.mockImplementationOnce(async (old: string | null, next: string | null) => { calls.push(["set", old, next]); throw { code: "unlock", message: "The device unlock was cancelled or failed." }; });
    const { onDone } = setupSheet({ mode: "change" });
    const sheet = sheetIn("Change your PIN");
    enter(sheet, "Your PIN now", "135790");
    press(sheet, "Next");
    enter(sheet, "New PIN", "975310");
    press(sheet, "Next");
    enter(sheet, "New PIN, again", "975310");
    press(sheet, "Save PIN");
    await waitFor(() => expect(within(sheet).getByRole("alert").textContent).toBe("The device unlock was cancelled or failed."));
    enter(sheet, "New PIN, again", "975310");
    press(sheet, "Save PIN");
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("PIN changed."));
    expect(calls).toEqual([["set", "135790", "975310"], ["set", "135790", "975310"]]);
  });

  it("change with a PIN from before digits: the one now in a plain password box, the new one on the keypad", async () => {
    kept = "garden-gate";
    setupSheet({ mode: "change", short: true });
    const sheet = sheetIn("Change your PIN");
    const now = within(sheet).getByLabelText("Your PIN now") as HTMLInputElement;
    expect([now.type, now.inputMode]).toEqual(["password", "text"]);
    expect(within(sheet).queryByRole("group", { name: "PIN keypad" })).toBeNull();
    enter(sheet, "Your PIN now", "garden-gate");
    expect(now.value).toBe("garden-gate");
    press(sheet, "Next");
    expect(within(sheet).getByRole("group", { name: "PIN keypad" })).toBeTruthy();
  });

  it("remove: one step, the PIN to remove it; Escape cancels", async () => {
    const { onDone, onCancel } = setupSheet({ mode: "remove" });
    const sheet = sheetIn("Remove your PIN");
    expect(sheet.textContent).toContain("Enter your PIN to remove it");
    expect(sheet.textContent).not.toContain("Step");
    fireEvent.keyDown(within(sheet).getByLabelText("Your PIN now"), { key: "Escape" });
    expect(onCancel).toHaveBeenCalled();
    enter(sheet, "Your PIN now", "135790");
    press(sheet, "Remove PIN");
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("PIN removed."));
    expect(calls).toEqual([["set", "135790", null]]);
  });
});

describe("pinInput and PinField", () => {
  it("uses tel + numeric + pin-masked when -webkit-text-security is supported, and falls back to password for short or unsupported browsers", () => {
    stubTextSecurity(true);
    expect(pinInput(false, "text-input")).toMatchObject({ type: "tel", inputMode: "numeric", pattern: "[0-9]*", maxLength: 32, className: "text-input pin-masked" });
    expect(pinInput(true, "text-input")).toMatchObject({
      type: "password",
      inputMode: "text",
      autoComplete: "off",
      className: "text-input",
    });
    expect("pattern" in pinInput(true, "text-input")).toBe(false);

    stubTextSecurity(false);
    const fallback = pinInput(false, "text-input");
    expect(fallback).toMatchObject({
      type: "password",
      inputMode: "numeric",
      pattern: "[0-9]*",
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

describe("the idle lock's cover", () => {
  it("dots and the 0–9 keypad, a wrong PIN said in place, unlocks with tapped digits; says Locked after its minutes", async () => {
    stubTextSecurity(true);
    stubCoarsePointer(true);
    status = { ...status, levels: { ...DEFAULTS, idle: 5 }, confirm: "pin", pin_short: false, locked: true };
    // the app's own root, as in the shell: made inert under the cover
    const root = document.body.appendChild(Object.assign(document.createElement("div"), { id: "root" }));
    render(<Security />, { container: root });
    const dialog = await screen.findByRole("dialog", { name: "Parachute is locked" });
    expect(dialog.textContent).toContain("Locked after 5 min");
    const box = within(dialog).getByLabelText("Your Parachute PIN") as HTMLInputElement;
    // in focus at once, so a hardware keyboard types the PIN with no click first
    await waitFor(() => expect(document.activeElement).toBe(box));
    expect(box.type).toBe("tel");
    expect(box.inputMode).toBe("none");
    expect(dots(dialog)).toBe("○○○○○○");
    const pad = within(dialog).getByRole("group", { name: "PIN keypad" });
    for (const d of ["0", "0", "0", "0", "0", "0"]) fireEvent.click(within(pad).getByRole("button", { name: d }));
    expect(dots(dialog)).toBe("●●●●●●");
    fireEvent.click(within(dialog).getByRole("button", { name: "Unlock" }));
    await waitFor(() => expect(within(dialog).getByRole("alert").textContent).toBe("That PIN isn't it."));
    expect(dots(dialog)).toBe("○○○○○○");
    for (const d of ["1", "3", "5", "7", "9", "0"]) fireEvent.click(within(pad).getByRole("button", { name: d }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Unlock" }));
    await waitFor(() => expect(idleUnlock).toHaveBeenCalledWith("135790"));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Parachute is locked" })).toBeNull());
    expect(root.hasAttribute("inert")).toBe(false);
    root.remove();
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

  it("Lock now covers the app at once, without saying after how long; with the PIN to confirm and none kept, it refuses", async () => {
    status = { ...status, levels: { ...DEFAULTS, idle: 0 }, confirm: "pin", locked: false };
    render(<Security />);
    await act(async () => { await lockNow(fakeNative as unknown as Native); });
    const dialog = await screen.findByRole("dialog", { name: "Parachute is locked" });
    expect(dialog.querySelector(".idle-lock-when")).toBeNull();
    cleanup();
    status = { ...status, passcode: false, locked: false };
    await expect(lockNow(fakeNative as unknown as Native)).rejects.toMatchObject({ code: "passcode_unset" });
    expect(status.locked).toBe(false);
  });
});

describe("Numbers only (default) vs Letters & numbers PIN mode", () => {
  it("numeric-only mode sets inputMode='numeric' and pattern='[0-9]*' on setup, unlock/confirm sheet, and idle-lock prompts", async () => {
    kept = null;
    status = { ...status, passcode: false, confirm: "unlock", pin_numeric: true };
    const { onDone } = setupSheet({ mode: "set" });
    const setup = sheetIn("Set a Parachute PIN");
    const kindGroup = within(setup).getByRole("group", { name: "PIN type" });
    expect(within(kindGroup).getByRole("button", { name: "Numbers only" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(kindGroup).getByRole("button", { name: "Letters & numbers" }).getAttribute("aria-pressed")).toBe("false");
    const step1 = within(setup).getByLabelText("New PIN") as HTMLInputElement;
    expect(step1.inputMode).toBe("numeric");
    expect(step1.getAttribute("pattern")).toBe("[0-9]*");
    enter(setup, "New PIN", "246810");
    press(setup, "Next");
    const step2 = within(setup).getByLabelText("New PIN, again") as HTMLInputElement;
    expect(step2.inputMode).toBe("numeric");
    expect(step2.getAttribute("pattern")).toBe("[0-9]*");
    enter(setup, "New PIN, again", "246810");
    press(setup, "Save PIN");
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    cleanup();

    // Unlock / confirm sheet
    status = { ...status, passcode: true, confirm: "pin", pin_short: false, pin_numeric: true, locked: false };
    render(<PinHost />);
    let typed: Promise<string | null> = Promise.resolve(null);
    act(() => { typed = askPin({ what: "Confirm action", wrong: null }); });
    const confirmSheet = await screen.findByRole("dialog", { name: "Your Parachute PIN" });
    await within(confirmSheet).findByRole("group", { name: "PIN keypad" });
    const confirmInput = typed_(confirmSheet);
    expect(confirmInput.inputMode).toBe("numeric");
    expect(confirmInput.getAttribute("pattern")).toBe("[0-9]*");
    fireEvent.click(within(confirmSheet).getByRole("button", { name: "Cancel" }));
    await expect(typed).resolves.toBeNull();
    cleanup();

    // Idle-lock cover (desktop / fine pointer)
    status = { ...status, passcode: true, confirm: "pin", pin_short: false, pin_numeric: true, locked: true };
    render(<Security />);
    const lockDialog = await screen.findByRole("dialog", { name: "Parachute is locked" });
    const lockInput = within(lockDialog).getByLabelText("Your Parachute PIN") as HTMLInputElement;
    expect(lockInput.inputMode).toBe("numeric");
    expect(lockInput.getAttribute("pattern")).toBe("[0-9]*");
  });

  it("Letters & numbers toggle switches cleanly on setup, clears partial input, and prompts with full keyboard on unlock and idle lock", async () => {
    kept = null;
    status = { ...status, passcode: false, confirm: "unlock", pin_numeric: true };
    const { onDone } = setupSheet({ mode: "set" });
    const setup = sheetIn("Set a Parachute PIN");
    enter(setup, "New PIN", "123");
    const kindGroup = within(setup).getByRole("group", { name: "PIN type" });
    fireEvent.click(within(kindGroup).getByRole("button", { name: "Letters & numbers" }));
    expect(within(kindGroup).getByRole("button", { name: "Letters & numbers" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(kindGroup).getByRole("button", { name: "Numbers only" }).getAttribute("aria-pressed")).toBe("false");
    expect(within(setup).queryByRole("group", { name: "PIN keypad" })).toBeNull();
    const box1 = within(setup).getByLabelText("New PIN") as HTMLInputElement;
    expect(box1.value).toBe("");
    expect([box1.type, box1.inputMode]).toEqual(["password", "text"]);
    expect(box1.getAttribute("pattern")).toBeNull();

    // Switching back to Numbers only restores numeric input and keypad
    fireEvent.click(within(kindGroup).getByRole("button", { name: "Numbers only" }));
    expect(within(setup).getByRole("group", { name: "PIN keypad" })).toBeTruthy();
    expect((within(setup).getByLabelText("New PIN") as HTMLInputElement).inputMode).toBe("numeric");

    // Switch back to Letters & numbers and save a passphrase
    fireEvent.click(within(kindGroup).getByRole("button", { name: "Letters & numbers" }));
    enter(setup, "New PIN", "garden-gate");
    press(setup, "Next");
    const box2 = within(setup).getByLabelText("New PIN, again") as HTMLInputElement;
    expect([box2.type, box2.inputMode]).toEqual(["password", "text"]);
    expect(box2.getAttribute("pattern")).toBeNull();
    enter(setup, "New PIN, again", "garden-gate");
    press(setup, "Save PIN");
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(calls).toEqual([["set", null, "garden-gate"]]);
    expect(status.pin_numeric).toBe(false);
    cleanup();

    // Confirm sheet opens full text keyboard for stored Letters & numbers PIN
    status = { ...status, passcode: true, confirm: "pin", pin_short: false, pin_numeric: false, locked: false };
    render(<PinHost />);
    let typed: Promise<string | null> = Promise.resolve(null);
    act(() => { typed = askPin({ what: "Confirm passphrase", wrong: null }); });
    const sheet = await screen.findByRole("dialog", { name: "Your Parachute PIN" });
    await waitFor(() => expect(typed_(sheet).inputMode).toBe("text"));
    expect(within(sheet).queryByRole("group", { name: "PIN keypad" })).toBeNull();
    fireEvent.change(typed_(sheet), { target: { value: "garden-gate" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Continue" }));
    await expect(typed).resolves.toBe("garden-gate");
    cleanup();

    // Idle-lock cover opens full text keyboard and unlocks with the passphrase
    status = { ...status, passcode: true, confirm: "pin", pin_short: false, pin_numeric: false, locked: true };
    render(<Security />);
    const lockDialog = await screen.findByRole("dialog", { name: "Parachute is locked" });
    expect(within(lockDialog).queryByRole("group", { name: "PIN keypad" })).toBeNull();
    const lockInput = within(lockDialog).getByLabelText("Your Parachute PIN") as HTMLInputElement;
    expect([lockInput.type, lockInput.inputMode]).toEqual(["password", "text"]);
    fireEvent.change(lockInput, { target: { value: "garden-gate" } });
    fireEvent.click(within(lockDialog).getByRole("button", { name: "Unlock" }));
    await waitFor(() => expect(idleUnlock).toHaveBeenCalledWith("garden-gate"));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Parachute is locked" })).toBeNull());
  });
});

describe("a Letters & numbers PIN, as pin.rs `new_ok` counts it", () => {
  it("counts characters, not UTF-16 units, refuses control characters and a blank one, and is cut whole", () => {
    expect(PIN_TEXT_OK.test("garden-gate")).toBe(true);
    expect(PIN_TEXT_OK.test("😀😀😀")).toBe(false); // 3 characters, 6 units
    expect(PIN_TEXT_OK.test("😀😀😀😀😀😀")).toBe(true);
    expect(PIN_TEXT_OK.test("abc\u0085def")).toBe(false); // a C1 control: Rust's is_control
    expect(PIN_TEXT_OK.test("      ")).toBe(false);
    expect(PIN_TEXT_OK.test("a".repeat(65))).toBe(false);
    expect(Array.from(textPinCut("😀".repeat(70)))).toHaveLength(64);
    expect(textPinCut("😀".repeat(70)).endsWith("😀")).toBe(true);
  });
});
