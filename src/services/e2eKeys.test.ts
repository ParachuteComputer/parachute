import { afterEach, describe, expect, it } from "vitest";
import { e2eKeyCommand, PIN_GONE } from "./e2eKeys";

// The test key store follows key.rs: with Confirm with the PIN and none kept here, Remove key and Back up are refused as
// levels.rs refuses them (`passcode_unset`, which opens the recovery-key reset), never `passcode` (which would open a
// PIN sheet for a PIN the device doesn't have). With Confirm with the unlock, a PIN kept here is never asked (T-765).
const levels = (v: { passcode: string | null; confirm?: string }) => sessionStorage.setItem("parachute.e2e.levels", JSON.stringify(v));
const unlock = (pass: boolean) => { (window as unknown as { __parachuteE2EUnlock?: string }).__parachuteE2EUnlock = pass ? "pass" : undefined; };

describe("the test key store's gate", () => {
  afterEach(() => { sessionStorage.clear(); unlock(false); });

  it("with Confirm with the PIN and none kept: passcode_unset, for Remove key and Back up", async () => {
    await e2eKeyCommand("key_create");
    levels({ passcode: null, confirm: "pin" });
    unlock(true);
    await expect(e2eKeyCommand("key_backup", { passcode: "1234" })).rejects.toEqual({ code: "passcode_unset", message: PIN_GONE });
    await expect(e2eKeyCommand("key_forget", { passcode: null })).rejects.toEqual({ code: "passcode_unset", message: PIN_GONE });
  });

  it("with Confirm with the PIN: the PIN alone; with the unlock: a PIN kept here is never asked", async () => {
    await e2eKeyCommand("key_create");
    levels({ passcode: "246810", confirm: "pin" });
    await expect(e2eKeyCommand("key_backup", {})).rejects.toMatchObject({ code: "passcode" });
    expect(await e2eKeyCommand("key_backup", { passcode: "246810" })).toMatch(/^nsec1/);
    levels({ passcode: "246810", confirm: "unlock" });
    await expect(e2eKeyCommand("key_backup", {})).rejects.toMatchObject({ code: "unlock" });
    unlock(true);
    expect(await e2eKeyCommand("key_backup", {})).toMatch(/^nsec1/);
  });
});
