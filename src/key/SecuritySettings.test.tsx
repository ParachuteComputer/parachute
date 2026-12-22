// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import SecuritySettings from "./SecuritySettings";
import { PinHost } from "../shell/pin";
import Security from "../shell/Security";
import { DEFAULTS, type LevelsStatus } from "../shell/levelRules";
import type { Native } from "../services/native";

let status: LevelsStatus = { levels: { ...DEFAULTS }, passcode: false, confirm: "unlock", pin_short: false, pin_numeric: true, locked: false, left_ms: null };

// the native shell (its levels) is the one thing faked: the app's own modules are real
// The Parachute PIN's commands as pin.rs answers them, in short: what each was called with is kept
const calls: unknown[][] = [];
vi.mock("../services/native", () => ({
  nativeNow: vi.fn(async () => ({
    levelsStatus: vi.fn(async () => status),
    idleTouch: vi.fn(async () => status),
    passcodeSet: vi.fn(async (old: string | null, next: string | null) => {
      calls.push(["set", old, next]);
      status = { ...status, passcode: next !== null, pin_short: false, pin_numeric: next === null || /^\d{6,32}$/.test(next) };
    }),
    pinConfirmWith: vi.fn(async (c: string, pin: string | null) => {
      calls.push(["confirm", c, pin]);
      if (pin !== "135790") throw { code: "passcode", message: "That PIN isn't it." };
      status = { ...status, confirm: c as LevelsStatus["confirm"] };
    }),
    pinReset: vi.fn(async (recovery: string, next: string) => {
      calls.push(["reset", recovery, next]);
      status = { ...status, passcode: true, pin_short: false, pin_numeric: /^\d{6,32}$/.test(next) };
    }),
    idleLockNow: vi.fn(async () => { calls.push(["lock"]); status = { ...status, locked: true }; return status; }),
    idleUnlock: vi.fn(async (pin: string | null) => {
      calls.push(["unlock", pin]);
      if (status.confirm === "pin" && pin !== "135790") throw { code: "passcode", message: "That PIN isn't it." };
      status = { ...status, locked: false };
      return status;
    }),
  }) as unknown as Native),
}));

afterEach(() => { cleanup(); calls.length = 0; status = { levels: { ...DEFAULTS }, passcode: false, confirm: "unlock", pin_short: false, pin_numeric: true, locked: false, left_ms: null }; });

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
    status = { ...status, levels: { ...DEFAULTS, join: "none" } };
    render(<SecuritySettings join={false} />);
    await waitFor(() => expect(joinRow()).toBeTruthy());
    expect(joinRow()!.querySelector('button[aria-pressed="true"]')?.textContent).toBe("Tap only");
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
    // two levels: a tap, or this device's own way to confirm; no "PIN + unlock" (T-765)
    expect(within(group("Approval cards")).getAllByRole("button").map((b) => b.textContent)).toEqual(["Tap only", "Unlock"]);
    expect(within(group("Joining a network")).getAllByRole("button").map((b) => b.textContent)).toEqual(["Tap only", "Unlock"]);
    // approving code always confirms: a plain line, not a one-button choice
    expect(group("Approving an applet's code").textContent).toBe("Always unlock");
    expect(within(group("Approving an applet's code")).queryByRole("button")).toBeNull();
    expect(security().textContent).not.toContain("PIN + unlock");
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

  it("a PIN kept on a device that confirms with its unlock: a less careful choice asks the unlock alone, never the PIN sheet (T-765)", async () => {
    status = { ...status, passcode: true, confirm: "unlock" };
    settings();
    await waitFor(() => expect(group("Approval cards")).toBeTruthy());
    expect(security().querySelector(".security-intro")?.textContent).toContain("A looser one asks your unlock first.");
    fireEvent.click(within(group("Approval cards")).getByRole("button", { name: "Tap only" }));
    const form = await waitFor(() => security().querySelector(".levels-confirm") as HTMLElement);
    expect(form.textContent).toContain("Less careful: Approval cards, tap only.");
    expect(form.textContent).toContain("Asks your unlock, and is signed for your other devices.");
    expect(screen.queryByRole("dialog")).toBeNull();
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
    expect(security().textContent).toContain("Change it to one of 6 or more characters so it can confirm on its own.");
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

  it("shows clearly what asks for the PIN and whether Lock after is Off, updating with enabled gates", async () => {
    // 1. PIN set with Confirm with = device unlock, idle Off
    status = { ...status, passcode: true, confirm: "unlock", levels: { ...DEFAULTS, idle: 0 } };
    render(<SecuritySettings join={false} />);
    await screen.findByRole("region", { name: "Security" });
    const where1 = security().querySelector(".pin-where")!;
    expect(where1).toBeTruthy();
    expect(where1.textContent).toContain("Asks for this PIN: only changing it, removing it, or choosing it under Confirm with.");
    expect(where1.textContent).toContain("Lock after is Off. The lock opens with this device's unlock");
    cleanup();

    // 2. the same, with every action confirming: still nothing routine asks the PIN here (no "PIN + unlock")
    status = { ...status, passcode: true, confirm: "unlock", levels: { ...DEFAULTS, approvals: "unlock", code: "unlock", join: "unlock", idle: 0 } };
    render(<SecuritySettings join />);
    await screen.findByRole("region", { name: "Security" });
    const where2 = security().querySelector(".pin-where")!;
    expect(where2.textContent).toContain("Asks for this PIN: only changing it, removing it, or choosing it under Confirm with.");
    expect(security().textContent).toContain("Not asked while this device confirms with its own unlock.");
    expect(security().textContent).not.toContain("PIN, then your unlock");
    cleanup();

    // 3. PIN set with Confirm with = Parachute PIN, idle Off
    status = { ...status, passcode: true, confirm: "pin", levels: { ...DEFAULTS, idle: 0 } };
    render(<SecuritySettings join={false} />);
    await screen.findByRole("region", { name: "Security" });
    const where3 = security().querySelector(".pin-where")!;
    expect(where3.textContent).toContain("Asks for this PIN: approval cards, applet code, the lock, your key (Back up, Pair, Remove) and a less careful setting.");
    expect(where3.textContent).toContain("Lock after is Off, so Parachute doesn't lock by itself.");
    expect(where3.textContent).toContain("Lock now");
    cleanup();

    // 4. PIN set with Confirm with = Parachute PIN, idle 5 min, and Letters & numbers badge
    status = { ...status, passcode: true, confirm: "pin", pin_numeric: false, levels: { ...DEFAULTS, idle: 5 } };
    render(<SecuritySettings join={false} />);
    await screen.findByRole("region", { name: "Security" });
    expect(security().textContent).toContain("PIN set · Letters & numbers");
    const where4 = security().querySelector(".pin-where")!;
    expect(where4.textContent).toContain("the lock after 5 min");
    expect(where4.textContent).not.toContain("Lock after is Off");
  });

  it("Lock now in Security Settings immediately locks the app and unlocks cleanly with the PIN", async () => {
    status = { ...status, passcode: true, confirm: "pin", pin_numeric: true, levels: { ...DEFAULTS, idle: 0 }, locked: false };
    render(<><Security /><PinHost /><SecuritySettings join={false} /></>);
    await screen.findByRole("region", { name: "Security" });
    fireEvent.click(within(security()).getByRole("button", { name: "Lock now" }));
    const lockDialog = await screen.findByRole("dialog", { name: "Parachute is locked" });
    const input = within(lockDialog).getByLabelText("Your Parachute PIN") as HTMLInputElement;
    expect(input.inputMode).toBe("numeric");
    expect(input.getAttribute("pattern")).toBe("[0-9]*");
    fireEvent.change(input, { target: { value: "135790" } });
    fireEvent.click(within(lockDialog).getByRole("button", { name: "Unlock" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Parachute is locked" })).toBeNull());
    expect(calls).toEqual([["lock"], ["unlock", "135790"]]);
  });

  it("Forgot PIN? defaults to Numbers only (inputMode='numeric', pattern='[0-9]*') and switches cleanly to Letters & numbers", async () => {
    status = { ...status, passcode: true, confirm: "pin" };
    render(<SecuritySettings join={false} />);
    fireEvent.click(await screen.findByRole("button", { name: "Forgot PIN?" }));
    const form = screen.getByRole("form", { name: "Set a new PIN with your recovery key" });
    const pinBox = within(form).getByLabelText("New PIN") as HTMLInputElement;
    expect(pinBox.inputMode).toBe("numeric");
    expect(pinBox.getAttribute("pattern")).toBe("[0-9]*");
    fireEvent.click(within(form).getByRole("button", { name: "Letters & numbers" }));
    expect(pinBox.type).toBe("password");
    expect(pinBox.inputMode).toBe("text");
    expect(pinBox.getAttribute("pattern")).toBeNull();
    fireEvent.change(within(form).getByLabelText("Your recovery key"), { target: { value: "nsec1example" } });
    fireEvent.change(pinBox, { target: { value: "garden-gate" } });
    fireEvent.click(within(form).getByRole("button", { name: "Set new PIN" }));
    await waitFor(() => expect(calls).toEqual([["reset", "nsec1example", "garden-gate"]]));
  });
});

describe("Confirm with says what this device really asks (P1-2)", () => {
  const as = (ua: string) => vi.spyOn(navigator, "userAgent", "get").mockReturnValue(ua);
  const line = async () => {
    render(<SecuritySettings join={false} />);
    await waitFor(() => expect(group("Confirm with")).toBeTruthy());
    return group("Confirm with").parentElement!.textContent!;
  };
  afterEach(() => vi.restoreAllMocks());

  it("on Linux, where keyring.rs asks with an Approve or Cancel window, never claims a fingerprint or screen lock", async () => {
    as("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)");
    const text = await line();
    expect(text).toContain("Parachute's own Approve or Cancel window");
    expect(text).toContain("choose Parachute PIN");
    expect(text).not.toMatch(/fingerprint|face|screen lock/);
  });

  for (const [where, ua] of [
    ["a Mac", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)"],
    ["an iPhone", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148"],
    ["an Android phone", "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36"],
  ]) {
    it(`on ${where}, keeps the fingerprint, face or screen lock`, async () => {
      as(ua);
      expect(await line()).toContain("This device's fingerprint, face or screen lock.");
    });
  }
});
