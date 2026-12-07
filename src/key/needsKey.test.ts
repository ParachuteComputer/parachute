import { describe, expect, it } from "vitest";
import { backPath, needsKey, needWords } from "./needsKey";
import type { Service } from "../applet/services";

const relay: Service = { id: "rooms", kind: "nostr-relay", url: "wss://relay.example", publish: [9], media: false, private: [] };
const signed: Service = { id: "mail", kind: "http", url: "https://mail.example/", auth: "nip98" };
const plain: Service = { id: "web", kind: "http", url: "https://web.example/", auth: "none" };
const token: Service = { id: "api", kind: "http", url: "https://api.example/", auth: "token" };

describe("which applets need the key", () => {
  it("a Buzz relay, a request signed as you, or Techne", () => {
    expect(needsKey({ services: [relay] })).toEqual({ buzz: true, techne: false, signed: false });
    expect(needsKey({ services: [signed] })).toEqual({ buzz: false, techne: false, signed: true });
    expect(needsKey({ services: [], techne: { at: "https://techne.computer/", can: ["read"] } })).toEqual({ buzz: false, techne: true, signed: false });
  });
  it("nothing else: an email-only person opens it without meeting a key", () => {
    expect(needsKey({ services: [] })).toBeNull();
    expect(needsKey({ services: [plain, token] })).toBeNull();
  });
  it("says why in plain words", () => {
    expect(needWords({ buzz: true, techne: true, signed: false })).toBe("It talks on Buzz and Techne as you");
    expect(needWords({ buzz: false, techne: false, signed: true })).toBe("It signs what it sends as you");
  });
});

describe("where pairing comes back to", () => {
  it("only an address inside the app", () => {
    expect(backPath("/v/home/a/rooms")).toBe("/v/home/a/rooms");
    for (const bad of ["//evil.example/x", "https://evil.example/", "/\\evil.example", "", null, "javascript:alert(1)"]) expect(backPath(bad)).toBeNull();
  });
});
