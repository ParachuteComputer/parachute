import { beforeEach, describe, expect, it } from "vitest";
import { chooseRoute, keyRefused, noteSeen, routeFor, switchWarning } from "./techneRoute";

const AT = "https://techne.computer/";
beforeEach(() => localStorage.clear());

describe("which way this device signs in to Techne", () => {
  it("by default: Techne's own page without a key; the key where there is one, until Techne refuses it", () => {
    expect(routeFor(AT, false)).toBe("page");
    // a device where the key route works keeps it, with no prompt
    expect(routeFor(AT, true)).toBe("key");
    expect(keyRefused(AT)).toBe(true);
    expect(routeFor(AT, true)).toBe("page");
    expect(routeFor("https://beacon-staging.gitcoin.co/", true)).toBe("key");
  });
  it("the person's choice wins: Use your key instead, or the page", () => {
    keyRefused(AT);
    chooseRoute("key");
    expect(routeFor(AT, true)).toBe("key");
    expect(keyRefused(AT)).toBe(false);
    expect(routeFor(AT, false)).toBe("page");
    chooseRoute("page");
    expect(routeFor(AT, true)).toBe("page");
    chooseRoute(null);
    expect(routeFor(AT, true)).toBe("page");
  });
});

describe("switching between two Techne accounts", () => {
  it("warns before switching when the key and the page signed in as different accounts", () => {
    expect(switchWarning(AT, "key")).toBeNull();
    noteSeen(AT, "page", { did: "did:plc:email", handle: "maya.techne.town" });
    expect(switchWarning(AT, "key")).toBeNull();
    noteSeen(AT, "key", { did: "did:plc:keyacct", handle: null });
    expect(switchWarning(AT, "key")).toBe("These are two different Techne accounts: Techne's sign-in page signed you in as @maya.techne.town, and your key as did:plc:keyacct. Applets will act as did:plc:keyacct from now on.");
    expect(switchWarning(AT, "page")).toContain("Applets will act as @maya.techne.town");
  });
  it("says nothing when both reach the same account", () => {
    noteSeen(AT, "page", { did: "did:plc:same" });
    noteSeen(AT, "key", { did: "did:plc:same", handle: "x" });
    expect(switchWarning(AT, "key")).toBeNull();
    expect(switchWarning(AT, "page")).toBeNull();
  });
});
