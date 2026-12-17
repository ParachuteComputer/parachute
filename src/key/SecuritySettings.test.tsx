// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import SecuritySettings from "./SecuritySettings";
import { PinHost } from "../shell/pin";
import { DEFAULTS, type LevelsStatus } from "../shell/levelRules";
import type { Native } from "../services/native";

let status: LevelsStatus = { levels: { ...DEFAULTS }, passcode: false, confirm: "unlock", pin_short: false, locked: false, left_ms: null };

// the native shell (its levels) is the one thing faked: the app's own modules are real
// The Parachute PIN's commands as pin.rs answers them, in short: what each was called with is kept
const calls: unknown[][] = [];
vi.mock("../services/native", () => ({
  nativeNow: vi.fn(async () => ({
    levelsStatus: vi.fn(async () => status),
    passcodeSet: vi.fn(async (old: string | null, next: string | null) => { calls.push(["set", old, next]); status = { ...status, passcode: next !== null, pin_short: false }; }),
    pinConfirmWith: vi.fn(async (c: string, pin: string | null) => {
      calls.push(["confirm", c, pin]);
      if (pin !== "135790") throw { code: "passcode", message: "That PIN isn't it." };
      status = { ...status, confirm: c as LevelsStatus["confirm"] };
    }),
    pinReset: vi.fn(async (recovery: string, next: string) => { calls.push(["reset", recovery, next]); }),
    idleLockNow: vi.fn(async () => { calls.push(["lock"]); status = { ...status, locked: true }; return status; }),
  }) as unknown as Native),
}));

afterEach(() => { cleanup(); calls.length = 0; status = { levels: { ...DEFAULTS }, passcode: false, confirm: "unlock", pin_short: false, locked: false, left_ms: null }; });

const joinRow = () => screen.queryByRole("group", { name: "Joining a network" });

describe("the Joining a network row (T-616)", () => {
  it("is hidden when no applet asks to join a network and it is at its default", async () => {
    render(<SecuritySettings join={false} />);
    await waitFor(() => expect(screen.getByRole("group", { name: "Approval cards" })).toBeTruthy());
    expect(joinRow()).toBeNull();
  });

  it("shows when an applet asks to join a network", async () => {
    render(<SecuritySettings join />);
    await waitFor(() => expect(joinRow()).toBeTruthy());
  });

  it("shows, as set, when it was set away from its default", async () => {
    status = { ...status, levels: { ...DEFAULTS, join: "unlock" } };
    render(<SecuritySettings join={false} />);
    await waitFor(() => expect(joinRow()).toBeTruthy());
    expect(joinRow()!.querySelector('button[aria-pressed="true"]')?.textContent).toBe("Unlock");
  });
});

const security = () => screen.getByRole("region", { name: "Security" });
const group = (name: string) => within(security()).getByRole("group", { name });
const pressed = (name: string) => [...group(name).querySelectorAll('button[aria-pressed="true"]')].map((b) => b.textContent);

const settings = () => render(<><PinHost /><SecuritySettings join={false} /></>);
const sheet = (name: string) => screen.getByRole("dialog", { name });
const enter = (where: HTMLElement, label: string, code: string) => fireEvent.change(within(where).getByLabelText(label), { target: { value: code } });
const press = (where: HTMLElement, name: string) => fireEvent.click(within(where).getByRole("button", { name }));

describe("Confirm with and the Parachute PIN (T-765 Phase 2)", () => {
  it("says Parachute PIN, never passcode, and confirms with the device's unlock until the person chooses the PIN", async () => {
    render(<SecuritySettings join />);
    await waitFor(() => expect(group("Confirm with")).toBeTruthy());
    expect(pressed("Confirm with")).toEqual(["This device's unlock"]);
    expect(within(group("Approval cards")).getAllByRole("button").map((b) => b.textContent)).toEqual(["Tap only", "Unlock", "PIN + unlock"]);
    expect(security().textContent).toContain("Parachute PIN");
    expect(security().textContent?.toLowerCase()).not.toContain("passcode");
    // plain words: none of the old jargon
    for (const jargon of ["slow hash", "held sends", "Parachute's sheet", "in Parachute's own", "Stricter is a tap"]) expect(security().textContent).not.toContain(jargon);
    // no PIN box in Settings itself: the PIN is typed on its sheet
    expect(security().querySelector("input")).toBeNull();
  });

  it("Set a PIN opens its sheet (no box in Settings): 6+ digits, then again; kept, Confirm with stays the unlock and says how to use it", async () => {
    settings();
    await screen.findByRole("region", { name: "Security" });
    fireEvent.click(within(security()).getByRole("button", { name: "Set a PIN" }));
    const s1 = sheet("Set a Parachute PIN");
    for (const bad of ["1234", "12345"]) {
      enter(s1, "New PIN", bad);
      expect((within(s1).getByRole("button", { name: "Next" }) as HTMLButtonElement).disabled).toBe(true);
    }
    enter(s1, "New PIN", "135790");
    press(s1, "Next");
    enter(s1, "New PIN, again", "135790");
    press(s1, "Save PIN");
    await waitFor(() => expect(calls).toEqual([["set", null, "135790"]]));
    await waitFor(() => expect(within(security()).getByRole("status").textContent).toBe("PIN set. To confirm everything with it, choose Parachute PIN under Confirm with."));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(pressed("Confirm with")).toEqual(["This device's unlock"]);
    expect(security().textContent).toContain("PIN set");
    expect(within(security()).getByRole("button", { name: "Change PIN" })).toBeTruthy();
    expect(within(security()).getByRole("button", { name: "Remove" })).toBeTruthy();
  });

  it("Parachute PIN under Confirm with, no PIN yet: the Set a Parachute PIN sheet, and Save sets it and confirms with it in one go", async () => {
    settings();
    await waitFor(() => expect(group("Confirm with")).toBeTruthy());
    fireEvent.click(within(group("Confirm with")).getByRole("button", { name: "Parachute PIN" }));
    expect(within(security()).queryByRole("alert")).toBeNull();
    const s = sheet("Set a Parachute PIN");
    expect(s.textContent).toContain("This device will confirm actions with this PIN instead of its screen lock.");
    enter(s, "New PIN", "135790");
    press(s, "Next");
    enter(s, "New PIN, again", "135790");
    press(s, "Save PIN");
    await waitFor(() => expect(pressed("Confirm with")).toEqual(["Parachute PIN"]));
    expect(calls).toEqual([["set", null, "135790"], ["confirm", "pin", "135790"]]);
    expect(within(security()).getByRole("status").textContent).toBe("PIN set. This device now confirms with it.");
  });

  it("with a PIN kept, switching asks it on the PIN sheet (a wrong one said there); then the levels ask the PIN alone", async () => {
    status = { ...status, passcode: true };
    settings();
    await waitFor(() => expect(group("Confirm with")).toBeTruthy());
    fireEvent.click(within(group("Confirm with")).getByRole("button", { name: "Parachute PIN" }));
    let s = await screen.findByRole("dialog", { name: "Your Parachute PIN" });
    expect(s.textContent).toContain("Confirm with your Parachute PIN from now on, never this device's unlock.");
    enter(s, "Your Parachute PIN", "000000");
    press(s, "Continue");
    s = await screen.findByRole("dialog", { name: "Your Parachute PIN" });
    await waitFor(() => expect(within(s).getByRole("alert").textContent).toBe("That PIN isn't it."));
    enter(s, "Your Parachute PIN", "135790");
    press(s, "Continue");
    await waitFor(() => expect(pressed("Confirm with")).toEqual(["Parachute PIN"]));
    expect(calls).toEqual([["confirm", "pin", "000000"], ["confirm", "pin", "135790"]]);
    // the levels that confirm read as the PIN, one choice; the grace's words are gone
    expect(within(group("Approval cards")).getAllByRole("button").map((b) => b.textContent)).toEqual(["Tap only", "Parachute PIN"]);
    expect(pressed("Approval cards")).toEqual(["Parachute PIN"]);
    // approving code: a plain line, not a one-button choice
    expect(group("Approving an applet's code").textContent).toBe("Always Parachute PIN");
    expect(within(group("Approving an applet's code")).queryByRole("button")).toBeNull();
    expect(security().textContent).not.toContain("5 minutes");
    // and it can't be removed while it confirms
    expect(within(security()).queryByRole("button", { name: "Remove" })).toBeNull();
  });

  it("a cancelled PIN sheet changes nothing and says nothing", async () => {
    status = { ...status, passcode: true };
    settings();
    await waitFor(() => expect(group("Confirm with")).toBeTruthy());
    fireEvent.click(within(group("Confirm with")).getByRole("button", { name: "Parachute PIN" }));
    press(await screen.findByRole("dialog", { name: "Your Parachute PIN" }), "Cancel");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls).toEqual([]);
    expect(within(security()).queryByRole("alert")).toBeNull();
    expect(pressed("Confirm with")).toEqual(["This device's unlock"]);
  });

  it("Lock now: shown with a PIN or the idle lock on, and locks at once", async () => {
    render(<SecuritySettings join={false} />);
    await waitFor(() => expect(group("Confirm with")).toBeTruthy());
    expect(within(security()).queryByRole("button", { name: "Lock now" })).toBeNull();
    cleanup();
    status = { ...status, passcode: true };
    render(<SecuritySettings join={false} />);
    await screen.findByRole("region", { name: "Security" });
    fireEvent.click(within(security()).getByRole("button", { name: "Lock now" }));
    await waitFor(() => expect(calls).toEqual([["lock"]]));
    cleanup();
    calls.length = 0;
    status = { ...status, passcode: false, levels: { ...DEFAULTS, idle: 5 } };
    render(<SecuritySettings join={false} />);
    await screen.findByRole("region", { name: "Security" });
    expect(within(security()).getByRole("button", { name: "Lock now" })).toBeTruthy();
  });

  it("Forgot PIN? sets a new one with the recovery key, and says the device's unlock can't", async () => {
    status = { ...status, passcode: true, confirm: "pin" };
    render(<SecuritySettings join={false} />);
    fireEvent.click(await screen.findByRole("button", { name: "Forgot PIN?" }));
    const form = screen.getByRole("form", { name: "Set a new PIN with your recovery key" });
    expect(form.textContent).toContain("This device's own unlock can't.");
    fireEvent.change(within(form).getByLabelText("Your recovery key"), { target: { value: " nsec1example " } });
    fireEvent.change(within(form).getByLabelText("New PIN"), { target: { value: "1234" } });
    const go = within(form).getByRole("button", { name: "Set new PIN" }) as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    fireEvent.change(within(form).getByLabelText("New PIN"), { target: { value: "975310" } });
    fireEvent.click(go);
    await waitFor(() => expect(calls).toEqual([["reset", "nsec1example", "975310"]]));
    await waitFor(() => expect(within(security()).getByRole("status").textContent).toBe("New PIN kept."));
  });

  it("a PIN kept from before 6 digits reads as from before, goes to Rust to be judged, and its change sheet takes letters", async () => {
    status = { ...status, passcode: true, pin_short: true };
    settings();
    await waitFor(() => expect(group("Confirm with")).toBeTruthy());
    expect(security().textContent).toContain("Set, from before Parachute PINs");
    expect(security().textContent).toContain("Change it to 6 or more digits so it can confirm on its own.");
    fireEvent.click(within(group("Confirm with")).getByRole("button", { name: "Parachute PIN" }));
    const s = await screen.findByRole("dialog", { name: "Your Parachute PIN" });
    await waitFor(() => expect((within(s).getByLabelText("Your Parachute PIN") as HTMLInputElement).inputMode).toBe("text"));
    enter(s, "Your Parachute PIN", "135790");
    press(s, "Continue");
    await waitFor(() => expect(calls.at(-1)).toEqual(["confirm", "pin", "135790"]));
    fireEvent.click(within(security()).getByRole("button", { name: "Change PIN" }));
    const c = sheet("Change your PIN");
    expect((within(c).getByLabelText("Your PIN now") as HTMLInputElement).type).toBe("password");
  });

  it("confirming with the PIN with none kept here (its file gone) offers only the recovery key", async () => {
    status = { ...status, passcode: false, confirm: "pin" };
    render(<SecuritySettings join={false} />);
    const form = await screen.findByRole("form", { name: "Set a new PIN with your recovery key" });
    // no Set a PIN that the PIN gate would refuse, and no Lock now it couldn't open: only the recovery key sets one
    expect(within(security()).queryByRole("button", { name: "Set a PIN" })).toBeNull();
    expect(within(security()).queryByRole("button", { name: "Lock now" })).toBeNull();
    fireEvent.change(within(form).getByLabelText("Your recovery key"), { target: { value: "nsec1example" } });
    fireEvent.change(within(form).getByLabelText("New PIN"), { target: { value: "975310" } });
    fireEvent.click(within(form).getByRole("button", { name: "Set new PIN" }));
    await waitFor(() => expect(calls).toEqual([["reset", "nsec1example", "975310"]]));
  });
});
