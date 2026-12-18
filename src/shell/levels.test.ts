import { describe, expect, it } from "vitest";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { approvalContent, dOf, type SignedEvent, type Subject } from "../applet/approvals";
import { askedOf, codeOf, DEFAULTS, fullOf, levelWords, loosens, parseCode, raise, subjectFor, syncLevels, type Asked, type Levels } from "./levels";
import { bundleOf } from "./bundles";

const home = { issuer: "https://hub.example", vault: "home" };
const now = Date.parse("2026-11-19T12:00:00Z");

/** A device: its levels raised as Rust raises them, and a lowering taken only through `levelsAdopt`. */
function device(start: Levels) {
  const d = { levels: start, adopted: [] as SignedEvent[] };
  return {
    d,
    native: {
      levelsRaise: async (asked: Asked) => (d.levels = raise(d.levels, asked)),
      levelsAdopt: async (ev: SignedEvent) => { d.adopted.push(ev); d.levels = parseCode(JSON.parse(ev.content).code)!; return d.levels; },
    },
  };
}
/** `code`: the text signed, when an earlier build wrote it (its `passcode`). */
function signed(sk: Uint8Array, s: Subject, levels: Levels, at = now - 60_000, code = codeOf(levels)): SignedEvent {
  const content = approvalContent({ subject: s, approved: true, code, scope: "", now: at, seen: null });
  return finalizeEvent({ kind: 30479, created_at: Math.floor(at / 1000), tags: [["d", dOf(s)]], content: JSON.stringify(content) }, sk) as SignedEvent;
}

describe("security levels", () => {
  it("names the levels exactly as the native side reads them back", () => {
    // the same line as src-tauri/src/levels.rs `the_levels_text_reads_back_exactly`
    expect(codeOf({ approvals: "none", code: "unlock", join: "unlock", idle: 15 })).toBe("levels:v1:approvals=none,code=unlock,join=unlock,idle=15");
    // and reads one back as Rust does (`parse_code`): an earlier build's "passcode" is the level that confirms
    expect(parseCode("levels:v1:approvals=none,code=passcode,join=passcode,idle=15")).toEqual({ approvals: "none", code: "unlock", join: "unlock", idle: 15 });
    for (const bad of ["levels:v1:approvals=none,code=none,join=unlock,idle=15", "levels:v1:approvals=pin,code=unlock,join=unlock,idle=1", "levels:v1:approvals=none,code=unlock,join=unlock,idle=99999", "tsx:abc"]) expect(parseCode(bad)).toBeNull();
  });

  it("has two levels: a tap, or what confirms on this device (T-765)", () => {
    expect(DEFAULTS).toEqual({ approvals: "unlock", code: "unlock", join: "unlock", idle: 0 });
    expect(levelWords("unlock")).toEqual({ none: "Tap only", unlock: "Unlock" });
    expect(levelWords("pin")).toEqual({ none: "Tap only", unlock: "Parachute PIN" });
    expect(Object.values(levelWords("unlock")).concat(Object.values(levelWords("pin")))).not.toContain("PIN + unlock");
  });

  it("reads an earlier build's PIN + unlock (`passcode`) in a record as confirm, never as a tap and never as more", () => {
    expect(askedOf({ approvals: "passcode", code: "passcode", join: "passcode" })).toEqual({ approvals: "unlock", code: "unlock", join: "unlock" });
    // a device already confirming has nothing to raise (no write, no loop); one at a tap is raised to confirm
    expect(raise(DEFAULTS, askedOf({ approvals: "passcode", join: "passcode" }))).toEqual(DEFAULTS);
    expect(raise({ ...DEFAULTS, approvals: "none", join: "none" }, askedOf({ approvals: "passcode", join: "passcode" }))).toEqual(DEFAULTS);
    expect(loosens(DEFAULTS, fullOf(askedOf({ approvals: "passcode", code: "passcode", join: "passcode" })))).toBe(false);
  });

  it("reads a record's security strictly, and the record's older word for approving code", () => {
    expect(askedOf({ approve: "passcode" })).toEqual({ code: "unlock" });
    expect(askedOf({ approvals: "nothing", join: "PASSCODE", idle: -1, code: "none" })).toEqual({ code: "none" });
    expect(fullOf({ code: "none" }).code).toBe("unlock");
    expect(askedOf({ idle: 99999 })).toEqual({ idle: 1440 });
    expect(bundleOf({ contract: 1, id: "uni", name: "Uni", security: { approvals: "passcode", idle: 5 } }, "Parachute/Bundles/uni", "01A")!.security).toEqual({ approvals: "unlock", idle: 5 });
    expect(bundleOf({ contract: 1, id: "uni", name: "Uni" }, "Parachute/Bundles/uni", "01A")!.security).toEqual({});
  });

  it("lets a record make a device stricter, never looser", () => {
    const strict: Levels = { approvals: "unlock", code: "unlock", join: "unlock", idle: 5 };
    for (const asked of [{ approvals: "none", code: "unlock", join: "none", idle: 0 }, { idle: 60 }, {}] as Asked[]) expect(raise(strict, asked)).toEqual(strict);
    expect(raise({ ...DEFAULTS, approvals: "none" }, { idle: 10, approvals: "unlock" })).toEqual({ ...DEFAULTS, idle: 10, approvals: "unlock" });
    expect(loosens({ ...DEFAULTS, idle: 5 }, DEFAULTS)).toBe(true);
    expect(loosens(DEFAULTS, { ...DEFAULTS, idle: 5 })).toBe(false);
  });

  it("an unsigned record edit weakens nothing; only the person's own signed approval of exactly those levels does", async () => {
    const mine = generateSecretKey(), me = getPublicKey(mine);
    const strict: Levels = { ...DEFAULTS, idle: 5, approvals: "unlock" };
    const loose: Levels = { ...DEFAULTS, idle: 0, approvals: "none" };
    const app = { id: "uni", security: loose as Asked };
    const s = subjectFor(home, "uni");
    const deps = (events: unknown[]) => ({ approvals: async () => events, trusted: async () => new Set([me]), floor: () => null, raiseFloor: () => {}, now });

    // someone who can write the vault turns the idle lock off and the cards to a tap: nothing changes
    let dev = device(strict);
    expect(await syncLevels(app, home, { native: dev.native, ...deps([]) })).toEqual(strict);
    expect(dev.d.adopted).toEqual([]);
    // with an approval signed by a key of theirs
    dev = device(strict);
    expect(await syncLevels(app, home, { native: dev.native, ...deps([signed(generateSecretKey(), s, loose)]) })).toEqual(strict);
    // with the person's approval of other levels (an older lowering, put beside a newer edit)
    dev = device(strict);
    expect(await syncLevels(app, home, { native: dev.native, ...deps([signed(mine, s, { ...loose, idle: 15 })]) })).toEqual(strict);
    // with the person's approval edited after signing
    const edited = { ...signed(mine, s, loose) };
    edited.content = edited.content.replace("join=unlock", "join=none");
    dev = device(strict);
    expect(await syncLevels({ id: "uni", security: { ...loose, join: "none" } }, home, { native: dev.native, ...deps([edited]) })).toEqual(strict);
    expect(dev.d.adopted).toEqual([]);
    // with another app's approval moved over
    dev = device(strict);
    expect(await syncLevels(app, home, { native: dev.native, ...deps([signed(mine, subjectFor(home, "simple"), loose)]) })).toEqual(strict);

    // the person's own signed approval of exactly the record's levels: taken (Rust checks it again)
    dev = device(strict);
    const ok = signed(mine, s, loose);
    expect(await syncLevels(app, home, { native: dev.native, ...deps([ok]) })).toEqual(loose);
    expect(dev.d.adopted.map((e) => e.id)).toEqual([ok.id]);
    // one an earlier build signed, naming "passcode" where the record now says unlock: the same levels, taken
    dev = device(strict);
    const legacy = signed(mine, s, loose, now - 60_000, "levels:v1:approvals=none,code=passcode,join=passcode,idle=0");
    expect(await syncLevels(app, home, { native: dev.native, ...deps([legacy]) })).toEqual(loose);
    expect(dev.d.adopted.map((e) => e.id)).toEqual([legacy.id]);
    // and lowering unlock to a tap still takes the signed approval: none, nothing changes
    dev = device(DEFAULTS);
    expect(await syncLevels({ id: "uni", security: { approvals: "none" } }, home, { native: dev.native, ...deps([]) })).toEqual(DEFAULTS);
  });

  it("a stricter record is taken at once, with nothing signed", async () => {
    const dev = device(DEFAULTS);
    expect(await syncLevels({ id: "uni", security: { idle: 5, join: "unlock" } }, home, { native: dev.native, approvals: async () => { throw new Error("not read"); }, trusted: async () => new Set(), floor: () => null, raiseFloor: () => {} })).toEqual({ ...DEFAULTS, idle: 5 });
  });
});
