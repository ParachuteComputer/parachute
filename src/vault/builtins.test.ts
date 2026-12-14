// reshape and unshape (T-643, DESIGN-TYPE-SYSTEM §4.2, §8.2): every built-in type in the catalog, old shape → new and
// back. Values move untouched, `id` becomes `slug`, top-level fields nobody declared stay where they are, and the way
// back rebuilds exactly what the app hashes.
import { describe, expect, it } from "vitest";
import { ALLOWED_BLOB_KEYS, APPLET_BLOB_KEYS, BUILTINS, COMPONENT_BLOB_KEYS, POINTER_BLOB_KEYS, isBuiltinType, marked, reshape, typedFor, typeOfLegacy, unshape } from "./builtins";
import { MANIFEST_KEYS } from "../applet/manifest";
import { COMPONENT_KEYS } from "../applet/component";
import { POINTER_KEYS } from "../applet/pointer";

const ev = (d: string) => ({ id: "e".repeat(64), pubkey: "p".repeat(64), created_at: 1, kind: 30479, tags: [["d", d]], content: "{\"v\":1}", sig: "s".repeat(128) });

/** One old-shape record of each built-in the app writes, and what it is in the new shape. */
const CASES: { name: string; old: { tags: string[]; fields: Record<string, unknown> }; v34: { types: string[]; tags: string[]; fields: Record<string, unknown> } }[] = [
  { name: "applet", old: { tags: ["applet", "pinned"], fields: { applet: { contract: 2, id: "due", name: "Due", glyph: "◷", note: "what is due", access: [{ vault: "here", allow: [{ path: "Due/", verbs: ["read"] }] }], reach: ["voice"], search: [], screens: [{ id: "home", name: "Due" }] }, opens: [{ type: "task", path: "Tasks/" }], app: ["open"], needs: 15, pick: "one", mine: "kept" } },
    v34: { types: ["parachute/applet"], tags: ["pinned"], fields: { contract: 2, slug: "due", name: "Due", glyph: "◷", note: "what is due", access: [{ vault: "here", allow: [{ path: "Due/", verbs: ["read"] }] }], reach: ["voice"], search: [], screens: [{ id: "home", name: "Due" }], opens: [{ type: "task", path: "Tasks/" }], app: ["open"], needs: 15, pick: "one", mine: "kept" } } },
  { name: "component", old: { tags: ["component"], fields: { component: { contract: 1, id: "chart", name: "Chart", glyph: "▤", props: { kind: "bar" } }, needs: 3 } },
    v34: { types: ["parachute/component"], tags: [], fields: { contract: 1, slug: "chart", name: "Chart", glyph: "▤", props: { kind: "bar" }, needs: 3 } } },
  { name: "bundle", old: { tags: ["parachute-bundle"], fields: { bundle: { contract: 1, id: "uni", name: "Uni", sources: [{ vault: "uni", applet: "*" }], theme: { accent: "plum", dark: { bg: "#000" } }, keep: "auto", someday: [1] } } },
    v34: { types: ["parachute/bundle"], tags: [], fields: { contract: 1, slug: "uni", name: "Uni", sources: [{ vault: "uni", applet: "*" }], theme: { accent: "plum", dark: { bg: "#000" } }, keep: "auto", someday: [1] } } },
  { name: "theme", old: { tags: ["parachute-theme"], fields: { theme: { look: "paper", accent: "#a3c", fonts: { serif: "X" } } } },
    v34: { types: ["parachute/theme"], tags: [], fields: { look: "paper", accent: "#a3c", fonts: { serif: "X" } } } },
  { name: "frame", old: { tags: ["parachute-frame"], fields: { frame: { based_on: "launcher" } } }, v34: { types: ["parachute/frame"], tags: [], fields: { based_on: "launcher" } } },
  { name: "view", old: { tags: ["parachute-view"], fields: { view: { contract: 1, where: [{ field: "status", op: "eq", value: "open" }], sort: { by: "due", dir: "asc" }, layout: "board", group: "status" } } },
    v34: { types: ["parachute/view"], tags: [], fields: { contract: 1, where: [{ field: "status", op: "eq", value: "open" }], sort: { by: "due", dir: "asc" }, layout: "board", group: "status" } } },
  { name: "settings", old: { tags: ["parachute-settings"], fields: { parachute: { hubs: [{ hub: "https://a.example" }], bundle: "uni", hiddenVaults: ["old"], notNew: [{ vault: "v", applet: "a" }] } } },
    v34: { types: ["parachute/settings"], tags: [], fields: { hubs: [{ hub: "https://a.example" }], bundle: "uni", hidden_vaults: ["old"], not_new: [{ vault: "v", applet: "a" }] } } },
  { name: "pointer", old: { tags: ["parachute-pointer"], fields: { pointer: { hub: "https://b.example", vault: "kim", record: "r1", kind: "applet", id: "feed", name: "Feed", code: "c".repeat(64) } } },
    v34: { types: ["parachute/pointer"], tags: [], fields: { hub: "https://b.example", vault: "kim", record: "r1", kind: "applet", slug: "feed", name: "Feed", code: "c".repeat(64) } } },
  { name: "receipt", old: { tags: ["parachute-receipt"], fields: { receipt: { contract: 1, id: "books", name: "Books", version: 2, source: "x", made: { types: {}, records: [] }, skipped: [] } } },
    v34: { types: ["parachute/receipt"], tags: [], fields: { contract: 1, slug: "books", name: "Books", version: 2, source: "x", made: { types: {}, records: [] }, skipped: [] } } },
  { name: "approval", old: { tags: ["parachute-approval"], fields: { approval: ev("https://h|v|r") } }, v34: { types: ["parachute/approval"], tags: [], fields: { subject: "https://h|v|r", event: ev("https://h|v|r") } } },
  { name: "keys", old: { tags: ["parachute-keys"], fields: { keys: { ...ev("keys"), kind: 30480 } } }, v34: { types: ["parachute/keys"], tags: [], fields: { event: { ...ev("keys"), kind: 30480 } } } },
  { name: "allowed", old: { tags: ["parachute-allowed"], fields: { allowed: { v: 1, subject: { hub: "https://h", vault: "v", record: "r", applet: "due" }, allowed: true, code: "c", src: "s", asks: "a", face: ["x"], others: [], runs: "sealed", from: "card", at: "2026-12-01T00:00:00.000Z", expires: "2027-12-01T00:00:00.000Z" } } },
    v34: { types: ["parachute/allowed"], tags: [], fields: { v: 1, subject: "https://h|v|r|due", allowed: true, code: "c", src: "s", asks: "a", face: ["x"], others: [], runs: "sealed", from: "card", at: "2026-12-01T00:00:00.000Z", expires: "2027-12-01T00:00:00.000Z" } } },
];

describe("§4.3's own names", () => {
  it("settings: the deprecated bar, start and app aren't carried; a v34 field under its old name isn't read", () => {
    const r = reshape({ tags: ["parachute-settings"], fields: { parachute: { bundle: "uni", app: "uni", bar: [{ vault: "v", applet: "a" }], start: null } } });
    expect(r.fields).toEqual({ bundle: "uni" });
    expect(unshape({ types: ["parachute/settings"], fields: { bundle: "uni", notNew: [{ vault: "x", applet: "y" }], bar: [] } }).fields).toEqual({ parachute: { bundle: "uni" } });
  });
  it("allowed: a subject that can't be one string and back exactly stays an object, for the engine to refuse", () => {
    const odd = { hub: "https://h", vault: "v|w", record: "r", applet: "due" };
    expect(reshape({ tags: ["parachute-allowed"], fields: { allowed: { v: 1, subject: odd, allowed: false } } }).fields.subject).toEqual(odd);
    expect(unshape({ types: ["parachute/allowed"], fields: { subject: "https://h|v|r", allowed: false } }).fields).toEqual({ allowed: { subject: "https://h|v|r", allowed: false } });
  });
});

describe("reshape: the old shape to schema 34's", () => {
  for (const c of CASES) {
    it(`${c.name}: its type, its fields at the top level, values untouched`, () => {
      const r = reshape({ types: [], ...c.old });
      expect(r).toEqual(c.v34);
      // untouched: the very same values (deep), never re-parsed or re-ordered
      for (const [k, v] of Object.entries(c.v34.fields)) expect(JSON.stringify(r.fields[k])).toBe(JSON.stringify(v));
    });
    it(`${c.name}: already in the new shape, it comes back as it is`, () => {
      expect(reshape(c.v34)).toEqual(c.v34);
    });
  }

  it("the older bundle name and field (parachute-app, fields.app) become the same type", () => {
    expect(reshape({ tags: ["parachute-app"], fields: { app: { contract: 1, id: "uni", name: "Uni" } } })).toEqual({ types: ["parachute/bundle"], tags: [], fields: { contract: 1, slug: "uni", name: "Uni" } });
  });

  it("a plain applet or component word is the platform's only with its blob (§8.1): a note about applets stays a note", () => {
    expect(reshape({ tags: ["applet"], fields: { status: "idea" } })).toEqual({ types: [], tags: ["applet"], fields: { status: "idea" } });
    expect(reshape({ tags: ["component"], fields: {} })).toEqual({ types: [], tags: ["component"], fields: {} });
  });

  it("a record that is none of Parachute's comes back with the same names and fields", () => {
    expect(reshape({ types: ["book"], tags: ["read"], fields: { rating: 4 } })).toEqual({ types: ["book"], tags: ["read"], fields: { rating: 4 } });
  });

  it("a key the blob and the top level both hold, with other values, is held whole, never half-moved (§4.2)", () => {
    const r = reshape({ tags: ["applet"], fields: { applet: { contract: 2, id: "due", name: "Due" }, name: "Other" } });
    expect(r.types).toEqual(["parachute/held"]);
    expect(r.fields).toMatchObject({ applet: { contract: 2, id: "due", name: "Due" }, name: "Other", was: "parachute/applet" });
  });

  it("another platform name on the record is kept for the engine to judge, never quietly dropped", () => {
    expect(reshape({ tags: ["applet", "parachute-view"], fields: { applet: { contract: 2, id: "a", name: "A" } } }).tags).toEqual(["parachute-view"]);
  });
});

describe("unshape: schema 34's shape back to the one the app reads inside", () => {
  for (const c of CASES) {
    it(`${c.name}: round trip, old → new → old, exactly (its old name beside its type)`, () => {
      const u = unshape(reshape({ types: [], ...c.old }));
      const name = c.old.tags.find((t) => typeOfLegacy(t))!;
      expect(u.types).toEqual(c.v34.types);
      expect(u.tags.sort()).toEqual([...c.v34.tags, name].sort());
      expect(u.fields).toEqual(c.old.fields);
    });
    it(`${c.name}: and new → old → new`, () => {
      expect(reshape(unshape(c.v34))).toEqual(c.v34);
    });
  }

  it("rebuilds an applet's manifest from the manifest's keys only: a planted top-level `id` or nested `applet` is not read", () => {
    const u = unshape({ types: ["parachute/applet"], tags: [], fields: { contract: 2, slug: "due", name: "Due", id: "evil", applet: { contract: 2, id: "evil", name: "Evil", access: [{ vault: "*", allow: [] }] } } });
    expect(u.fields.applet).toEqual({ contract: 2, id: "due", name: "Due" });
    expect(u.fields.id).toBe("evil");
  });

  it("a held record, or one with no built-in type, is never given an old name", () => {
    expect(unshape({ types: ["parachute/held"], tags: [], fields: { applet: { id: "x" }, was: "parachute/applet" } }).tags).toEqual([]);
    expect(unshape({ types: ["book"], tags: ["applet"], fields: { applet: { id: "x" } } })).toEqual({ types: ["book"], tags: ["applet"], fields: { applet: { id: "x" } } });
  });
});

describe("the registry", () => {
  it("each strict blob's keys are the ones its reader allows (manifest.ts, component.ts, pointer.ts)", () => {
    expect([...APPLET_BLOB_KEYS]).toEqual(MANIFEST_KEYS);
    expect([...COMPONENT_BLOB_KEYS]).toEqual(COMPONENT_KEYS);
    expect([...POINTER_BLOB_KEYS]).toEqual(POINTER_KEYS);
    expect([...ALLOWED_BLOB_KEYS].sort()).toEqual(["allowed", "asks", "at", "code", "expires", "face", "from", "held", "others", "runs", "src", "subject", "v"]);
  });

  it("names exactly the catalog's types (§4.2, and the setup record's from T-734); a look-alike is not one", () => {
    expect(BUILTINS.map((b) => b.type).sort()).toEqual(["parachute/allowed", "parachute/applet", "parachute/applet-settings", "parachute/approval", "parachute/bundle", "parachute/component", "parachute/frame", "parachute/held", "parachute/keys", "parachute/pointer", "parachute/receipt", "parachute/settings", "parachute/setup", "parachute/skill", "parachute/theme", "parachute/view"]);
    expect(isBuiltinType("parachute/applet")).toBe(true);
    expect(isBuiltinType("pаrachute/applet")).toBe(false);
    expect(BUILTINS.filter((b) => b.pinned).map((b) => b.type).sort()).toEqual(["parachute/allowed", "parachute/approval", "parachute/keys"]);
  });
});

describe("marked: one shape per vault, judged by the row's own mark", () => {
  it("a row from an older vault is judged by its tag, as before", () => {
    expect(marked({ tags: ["applet"] }, "applet")).toBe(true);
    expect(typedFor({ tags: [] }, "parachute-approval")).toBe(true);
  });
  it("a row from a schema-34 vault only by its built-in type: an old-shape record planted there is not one", () => {
    expect(marked({ shape: "v34", tags: ["applet"], types: [] }, "applet")).toBe(false);
    expect(marked({ shape: "v34", tags: ["applet"], types: ["parachute/applet"] }, "applet")).toBe(true);
    expect(typedFor({ shape: "v34", tags: ["parachute-approval"], types: [] }, "parachute-approval")).toBe(false);
    expect(typedFor({ shape: "v34", tags: [], types: ["parachute/approval"] }, "parachute-approval")).toBe(true);
  });
});
