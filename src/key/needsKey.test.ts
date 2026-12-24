import { describe, expect, it } from "vitest";
import { backPath, needsKey, needWords } from "./needsKey";
import type { Service } from "../applet/services";

const relay: Service = { id: "rooms", kind: "nostr-relay", url: "wss://relay.example", publish: [9], media: false, private: [] };
const signed: Service = { id: "mail", kind: "http", url: "https://mail.example/", auth: "nip98" };
const plain: Service = { id: "web", kind: "http", url: "https://web.example/", auth: "none" };
const oauth: Service = { id: "chat", kind: "http", url: "https://matrix.example/", auth: "oauth2", oauth: { issuer: "https://matrix.example", scope: ["read"] } };
const token: Service = { id: "api", kind: "http", url: "https://api.example/", auth: "token" };

describe("which applets need the key", () => {
  it("a Buzz relay, or a request signed as you (NIP-98)", () => {
    expect(needsKey({ services: [relay] })).toEqual({ buzz: true, signed: false });
    expect(needsKey({ services: [signed] })).toEqual({ buzz: false, signed: true });
    expect(needsKey({ services: [relay, signed], techne: { at: "https://techne.computer/", can: ["read", "post"] } })).toEqual({ buzz: true, signed: true });
  });
  it("not Techne: it signs in on Techne's own page (email, phone, passkey or key), so a Techne-only applet needs no key", () => {
    expect(needsKey({ services: [], techne: { at: "https://techne.computer/", can: ["read", "post", "follow"] } })).toBeNull();
    expect(needsKey({ services: [plain], techne: { at: "https://techne.computer/", can: ["read"] } })).toBeNull();
  });
  it("nothing else: an email-only person opens it without meeting a key", () => {
    expect(needsKey({ services: [] })).toBeNull();
    expect(needsKey({ services: [plain, token, oauth] })).toBeNull();
  });
  it("says why in plain words", () => {
    expect(needWords({ buzz: true, signed: false })).toBe("It talks on Buzz as you");
    expect(needWords({ buzz: false, signed: true })).toBe("It sends requests as you");
  });
});

describe("where pairing comes back to", () => {
  it("only an address inside the app", () => {
    expect(backPath("/v/home/a/rooms")).toBe("/v/home/a/rooms");
    for (const bad of ["//evil.example/x", "https://evil.example/", "/\\evil.example", "", null, "javascript:alert(1)"]) expect(backPath(bad)).toBeNull();
  });
});
