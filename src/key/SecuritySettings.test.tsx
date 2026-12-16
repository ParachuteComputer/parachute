// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import SecuritySettings from "./SecuritySettings";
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

describe("Confirm with and the Parachute PIN (T-765 Phase 2)", () => {
  it("says Parachute PIN, never passcode, and confirms with the device's unlock until the person chooses the PIN", async () => {
    render(<SecuritySettings join />);
    await waitFor(() => expect(group("Confirm with")).toBeTruthy());
    expect(pressed("Confirm with")).toEqual(["This device's unlock"]);
    expect(within(group("Approval cards")).getAllByRole("button").map((b) => b.textContent)).toEqual(["Tap only", "Unlock", "PIN + unlock"]);
    expect(security().textContent).toContain("Parachute PIN");
    expect(security().textContent?.toLowerCase()).not.toContain("passcode");
  });

  it("a new PIN is 6 digits or more", async () => {
    render(<SecuritySettings join={false} />);
    const box = await screen.findByLabelText("New PIN");
    const set = within(security()).getByRole("button", { name: "Set PIN" }) as HTMLButtonElement;
    for (const bad of ["1234", "12345", "garden-gate", "12345a"]) {
      fireEvent.change(box, { target: { value: bad } });
      expect(set.disabled).toBe(true);
    }
    fireEvent.change(box, { target: { value: "135790" } });
    expect(set.disabled).toBe(false);
    fireEvent.click(set);
    await waitFor(() => expect(calls).toEqual([["set", null, "135790"]]));
    await waitFor(() => expect(within(security()).getByRole("status").textContent).toBe("PIN kept."));
  });

  it("the PIN can't confirm until one of 6+ digits is kept; then switching asks it, and the levels ask the PIN alone", async () => {
    render(<SecuritySettings join={false} />);
    await waitFor(() => expect(group("Confirm with")).toBeTruthy());
    fireEvent.click(within(group("Confirm with")).getByRole("button", { name: "Parachute PIN" }));
    expect(within(security()).getByRole("alert").textContent).toBe("First set a Parachute PIN of 6 digits or more.");
    expect(calls).toEqual([]);
    cleanup();
    status = { ...status, passcode: true };
    render(<SecuritySettings join={false} />);
    await waitFor(() => expect(group("Confirm with")).toBeTruthy());
    fireEvent.click(within(group("Confirm with")).getByRole("button", { name: "Parachute PIN" }));
    const box = screen.getByLabelText("Your Parachute PIN, to change what confirms");
    fireEvent.change(box, { target: { value: "000000" } });
    fireEvent.click(within(security()).getByRole("button", { name: "Change" }));
    await waitFor(() => expect(within(security()).getByRole("alert").textContent).toBe("That PIN isn't it."));
    fireEvent.change(screen.getByLabelText("Your Parachute PIN, to change what confirms"), { target: { value: "135790" } });
    fireEvent.click(within(security()).getByRole("button", { name: "Change" }));
    await waitFor(() => expect(pressed("Confirm with")).toEqual(["Parachute PIN"]));
    expect(calls.at(-1)).toEqual(["confirm", "pin", "135790"]);
    // the levels that confirm read as the PIN, one choice; the grace's words are gone
    expect(within(group("Approval cards")).getAllByRole("button").map((b) => b.textContent)).toEqual(["Tap only", "Parachute PIN"]);
    expect(pressed("Approval cards")).toEqual(["Parachute PIN"]);
    expect(security().textContent).not.toContain("5 minutes");
    // and it can't be removed while it confirms
    fireEvent.change(screen.getByLabelText("Your PIN now"), { target: { value: "135790" } });
    expect((within(security()).getByRole("button", { name: "Change PIN" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("Forgot your PIN? sets a new one with the recovery key, and says the device's unlock can't", async () => {
    status = { ...status, passcode: true, confirm: "pin" };
    render(<SecuritySettings join={false} />);
    fireEvent.click(await screen.findByRole("button", { name: "Forgot your PIN?" }));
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

  it("a PIN kept from before 6 digits goes to Rust to be judged (an old long one is kept again there), and reads as from before", async () => {
    status = { ...status, passcode: true, pin_short: true };
    render(<SecuritySettings join={false} />);
    await waitFor(() => expect(group("Confirm with")).toBeTruthy());
    expect(security().textContent).toContain("Your PIN is from before Parachute PINs.");
    fireEvent.click(within(group("Confirm with")).getByRole("button", { name: "Parachute PIN" }));
    fireEvent.change(screen.getByLabelText("Your Parachute PIN, to change what confirms"), { target: { value: "135790" } });
    fireEvent.click(within(security()).getByRole("button", { name: "Change" }));
    await waitFor(() => expect(calls.at(-1)).toEqual(["confirm", "pin", "135790"]));
  });

  it("confirming with the PIN with none kept here (its file gone) offers only the recovery key", async () => {
    status = { ...status, passcode: false, confirm: "pin" };
    render(<SecuritySettings join={false} />);
    const form = await screen.findByRole("form", { name: "Set a new PIN with your recovery key" });
    // no Set PIN that the PIN gate would refuse: only the recovery key sets one
    expect(within(security()).queryByRole("button", { name: "Set PIN" })).toBeNull();
    fireEvent.change(within(form).getByLabelText("Your recovery key"), { target: { value: "nsec1example" } });
    fireEvent.change(within(form).getByLabelText("New PIN"), { target: { value: "975310" } });
    fireEvent.click(within(form).getByRole("button", { name: "Set new PIN" }));
    await waitFor(() => expect(calls).toEqual([["reset", "nsec1example", "975310"]]));
  });
});
