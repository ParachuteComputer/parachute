import { describe, expect, it } from "vitest";
import { copiedFromOf, copyNoteOf, freePath, newerThanCopy, shippedCopy } from "./mine";
import { BUNDLED, PARACHUTE_PUBLISHER } from "./parachuteSource";

const AT = new Date("2026-11-30T12:00:00Z");
const copy = (name: "vault" | "journal" | "capture" = "vault") => copyNoteOf(BUNDLED[name], `Applets/${name}`, AT);

describe("Make it mine: a copy runs with no card only while it is, byte for byte, what the app ships", () => {
  it("the copy Make it mine writes is Parachute's own code", () => {
    expect(shippedCopy(copy(), [BUNDLED.vault])).toBe("vault");
    expect(shippedCopy(copy("journal"), [BUNDLED.journal])).toBe("journal");
  });
  it("the order of a record's keys doesn't matter; its values do", () => {
    const c = copy();
    const reordered = Object.fromEntries(Object.entries(c.metadata).reverse());
    expect(shippedCopy({ ...c, metadata: reordered }, [BUNDLED.vault])).toBe("vault");
  });
  it("one character of code changed (an AI's first change): an ordinary applet, its card asks", () => {
    const c = copy();
    expect(shippedCopy({ ...c, content: `${c.content} ` }, [BUNDLED.vault])).toBeNull();
  });
  it("the record asks for something more (a service, a wider reach, another app word): its card asks", () => {
    const c = copy("capture");
    expect(shippedCopy({ ...c, metadata: { ...c.metadata, services: [{ id: "x", kind: "http", url: "https://example.com/" }] } }, [BUNDLED.capture])).toBeNull();
    expect(shippedCopy({ ...c, metadata: { ...c.metadata, app: ["open", "vaults"] } }, [BUNDLED.capture])).toBeNull();
    expect(shippedCopy({ ...c, tags: ["applet", "component"] }, [BUNDLED.capture])).toBeNull();
    expect(shippedCopy({ ...c, extension: "html" }, [BUNDLED.capture])).toBeNull();
  });
  it("it names another applet than the code it holds, or none, or another publisher: not a copy", () => {
    const c = copy("journal");
    expect(shippedCopy({ ...c, metadata: { ...c.metadata, copied_from: { ...(c.metadata.copied_from as object), applet: "vault" } } }, [BUNDLED.vault, BUNDLED.journal])).toBeNull();
    const { copied_from: _, ...bare } = c.metadata;
    expect(shippedCopy({ ...c, metadata: bare }, [BUNDLED.journal])).toBeNull();
    expect(shippedCopy({ ...c, metadata: { ...c.metadata, copied_from: { publisher: "https://example.com/applets/", applet: "journal", version: 2 } } }, [BUNDLED.journal])).toBeNull();
  });
  it("Connect is a setting, not an applet to make one's own", () => {
    const c = copyNoteOf(BUNDLED.connect, "Applets/Connect", AT);
    expect(shippedCopy(c, [BUNDLED.connect])).toBeNull();
  });
  it("after an app update changes Parachute's own code, an untouched copy is no longer what the app ships", () => {
    const c = copy();
    const newer = { ...BUNDLED.vault, version: BUNDLED.vault.version + 1, body: `${BUNDLED.vault.body}\n// newer` };
    expect(shippedCopy(c, [newer])).toBeNull();
    expect(newerThanCopy(copiedFromOf(c.metadata.copied_from)!, newer)).toBe(true);
    expect(newerThanCopy(copiedFromOf(c.metadata.copied_from)!, BUNDLED.vault)).toBe(false);
  });
});

describe("what a copy says of itself", () => {
  it("copied_from is read strictly", () => {
    expect(copiedFromOf({ publisher: PARACHUTE_PUBLISHER, applet: "vault", version: 5, at: AT.toISOString() })).toEqual({ publisher: PARACHUTE_PUBLISHER, applet: "vault", version: 5, at: AT.toISOString() });
    expect(copiedFromOf({ publisher: PARACHUTE_PUBLISHER, applet: "vault", version: 5 })?.at).toBeNull();
    expect(copiedFromOf({ publisher: PARACHUTE_PUBLISHER, applet: "mail", version: 5 })).toBeNull();
    expect(copiedFromOf({ publisher: PARACHUTE_PUBLISHER, applet: "vault", version: 0 })).toBeNull();
    expect(copiedFromOf("vault")).toBeNull();
  });
  it("the copy takes the record's own path, or the next one free", () => {
    expect(freePath("Applets/Vault", new Set(["Applets/Capture"]))).toBe("Applets/Vault");
    expect(freePath("Applets/Vault", new Set(["Applets/Vault.tsx"]))).toBe("Applets/Vault 2");
    expect(freePath("Applets/Vault", new Set(["Applets/vault", "Applets/Vault 2"]))).toBe("Applets/Vault 3");
  });
});
