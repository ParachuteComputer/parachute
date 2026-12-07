// Techne's key step shows for Techne's own refusal of the sign-in, which only the shell's answer marks
// (services.rs `DOOR_HEADER`); a method's own 403 access_denied, from Techne or an instance an applet names, doesn't.
import { describe, expect, it } from "vitest";
import { keyNotLinked } from "./techneDeps";

const denied = { error: "access_denied", message: "the key isn't on an account here" };

describe("Techne's key step", () => {
  it("for the sign-in's own refusal", () => {
    expect(keyNotLinked({ status: 403, headers: { "x-parachute-door": "program" }, body: denied })).toBe(true);
  });
  it("never for a server's answer, nor another refusal", () => {
    expect(keyNotLinked({ status: 403, headers: { "content-type": "application/json" }, body: denied })).toBe(false);
    expect(keyNotLinked({ status: 403, body: denied })).toBe(false);
    expect(keyNotLinked({ status: 401, headers: { "x-parachute-door": "program" }, body: denied })).toBe(false);
    expect(keyNotLinked({ status: 403, headers: { "x-parachute-door": "program" }, body: { error: "invalid_scope" } })).toBe(false);
  });
});
