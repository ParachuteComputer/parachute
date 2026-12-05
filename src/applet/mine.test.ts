import { describe, expect, it } from "vitest";
import { copiedFromOf, copyFilesOf, copyNoteOf, freePath, newerThanCopy, sameFiles, shippedCopy, shippedWith } from "./mine";
import type { Official } from "./parachuteSource";
import type { VaultRecord } from "../vault/store";
import { BUNDLED, PARACHUTE_PUBLISHER } from "./parachuteSource";

const AT = new Date("2026-11-30T12:00:00Z");
const copy = (name: "vault" | "capture" = "vault") => copyNoteOf(BUNDLED[name], `Applets/${name}`, AT);

describe("Make it mine: a copy runs with no card only while it is, byte for byte, what the app ships", () => {
  it("the copy Make it mine writes is Parachute's own code", () => {
    expect(shippedCopy(copy(), [BUNDLED.vault])).toBe("vault");
    expect(shippedCopy(copy("capture"), [BUNDLED.capture])).toBe("capture");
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
    expect(shippedCopy({ ...c, metadata: { ...c.metadata, app: ["open", "vaults", "sharing"] } }, [BUNDLED.capture])).toBeNull();
    expect(shippedCopy({ ...c, tags: ["applet", "component"] }, [BUNDLED.capture])).toBeNull();
    expect(shippedCopy({ ...c, extension: "html" }, [BUNDLED.capture])).toBeNull();
  });
  it("it names another applet than the code it holds, or none, or another publisher: not a copy", () => {
    const c = copy("capture");
    expect(shippedCopy({ ...c, metadata: { ...c.metadata, copied_from: { ...(c.metadata.copied_from as object), applet: "vault" } } }, [BUNDLED.vault, BUNDLED.capture])).toBeNull();
    const { copied_from: _, ...bare } = c.metadata;
    expect(shippedCopy({ ...c, metadata: bare }, [BUNDLED.capture])).toBeNull();
    expect(shippedCopy({ ...c, metadata: { ...c.metadata, copied_from: { publisher: "https://example.com/applets/", applet: "capture", version: 2 } } }, [BUNDLED.capture])).toBeNull();
  });
  it("a copy made of one retired since (T-582: Journal, Recorder, Home, Connect) is an applet of the person's own like any other", () => {
    for (const applet of ["journal", "recorder", "home", "connect", "notes"]) expect(copiedFromOf({ publisher: PARACHUTE_PUBLISHER, applet, version: 2, at: null }), applet).toBeNull();
    expect(copiedFromOf({ publisher: PARACHUTE_PUBLISHER, applet: "capture", version: 2, at: null })).toMatchObject({ applet: "capture" });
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
    // a folder applet's files sit in `<path>/`: a path whose folder holds records isn't free either
    expect(freePath("Applets/Vault", new Set(["Applets/Vault/helpers"]))).toBe("Applets/Vault 2");
  });
});

describe("Make it mine of a folder applet: its own files are copied, and must stay what Parachute's carries", () => {
  const main = `import { Shelf } from "./shelf";\nimport "./styles.css";\nexport default function Vault() { return <Shelf />; }\n`;
  const o: Official = { ...BUNDLED.vault, body: main, files: [{ name: "shelf", extension: "tsx", body: "export const Shelf = () => null;\n" }, { name: "styles", extension: "css", body: ".a { color: red; }\n" }] };
  const rec = { key: "home", vault: "home", issuer: "https://hub.example" } as VaultRecord;
  const note = copyNoteOf(o, "Applets/Vault 2", new Date("2026-12-02T00:00:00Z"));
  const files = copyFilesOf(o, note.path);
  const list = (rows: typeof files) => async () => rows.map((r) => ({ ...r }));
  it("writes each file into the copy's folder, no tags", () => {
    expect(files).toEqual([{ path: "Applets/Vault 2/shelf", content: o.files[0].body, extension: "tsx", tags: [] }, { path: "Applets/Vault 2/styles", content: o.files[1].body, extension: "css", tags: [] }]);
  });
  it("a copy whose folder holds exactly its files is still Parachute's; a file changed, missing or added is not", async () => {
    const n = { content: note.content, extension: note.extension, tags: note.tags, metadata: note.metadata };
    expect(await sameFiles(o, rec, main, note.path, list(files))).toBe(true);
    expect((await shippedWith(n, [o], (x) => sameFiles(x, rec, main, note.path, list(files))))?.name).toBe("vault");
    const changed = files.map((f) => (f.extension === "css" ? { ...f, content: "body { display: none }" } : f));
    expect(await shippedWith(n, [o], (x) => sameFiles(x, rec, main, note.path, list(changed)))).toBeNull();
    expect(await sameFiles(o, rec, main, note.path, list(files.slice(0, 1)))).toBe(false);
    // a file Parachute's doesn't carry, imported by a main record edited to import it: the main record differs, so not
    expect(shippedCopy({ ...n, content: `${main}import "./extra.css";\n` }, [o])).toBeNull();
  });
});
