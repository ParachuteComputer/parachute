import { describe, expect, it } from "vitest";
import { findLinks, findNoteRefs, noteAddress, parseNoteRef } from "./note";

const ID = "01KA3Z9V6B2W8XQJ4M7N5P0R1S";

describe("noteAddress: the one form written", () => {
  it("is the note's view on its vault", () => {
    expect(noteAddress("https://hub.example/vault/kitchen", ID)).toBe(`https://hub.example/vault/kitchen/view/${ID}`);
    expect(noteAddress("https://hub.example/vault/kitchen/", ID)).toBe(`https://hub.example/vault/kitchen/view/${ID}`);
  });
  it("reads back as the note it was made for", () => {
    expect(parseNoteRef(noteAddress("https://hub.example/vault/kitchen", ID))).toEqual({ kind: "address", issuer: "https://hub.example", vault: "kitchen", note: ID });
  });
});

describe("parseNoteRef", () => {
  it.each([
    [`kitchen:${ID}`, { kind: "short", vault: "kitchen", note: ID }],
    [`uni:${ID}`, { kind: "short", vault: "uni", note: ID }],
    ["[[Recipes/Tomato toast]]", { kind: "wiki", target: "Recipes/Tomato toast" }],
    ["[[Tomato toast#Method|the toast]]", { kind: "wiki", target: "Tomato toast" }],
    [`https://hub.example/surface/parachute/v/kitchen/n/${ID}`, { kind: "address", issuer: "https://hub.example", vault: "kitchen", note: ID }],
    [`http://127.0.0.1:4000/vault/kitchen/view/${ID}`, { kind: "address", issuer: "http://127.0.0.1:4000", vault: "kitchen", note: ID }],
    // as an AI writes them: the web app's address with a closing slash, and its path with no hub (a vault by its name)
    [`https://hub.example/surface/parachute/v/uni/n/${ID}/`, { kind: "address", issuer: "https://hub.example", vault: "uni", note: ID }],
    [`/surface/parachute/v/uni/n/${ID}`, { kind: "short", vault: "uni", note: ID }],
    [`/surface/notes/v/uni/n/${ID}/`, { kind: "short", vault: "uni", note: ID }],
  ])("reads %s", (raw, ref) => expect(parseNoteRef(raw)).toEqual(ref));

  it.each([
    ["kitchen:not-a-ulid"],
    [`Kitchen:${ID}`], // a vault's name is lower case
    [`kitchen:${ID.toLowerCase()}`],
    [`kitchen:${ID}0`],
    ["https://hub.example/vault/kitchen"],
    [`http://hub.example/vault/kitchen/view/${ID}`], // plain http only on this machine
    [`https://u:p@hub.example/vault/kitchen/view/${ID}`],
    [`https://hub.example/vault/Kitchen/view/${ID}`],
    [`https://hub.example/vault/kitchen/view/..%2Fx`],
    [`https://hub.example/evil/vault/kitchen/view/${ID}`],
    ["[[]]"], ["[[a\nb]]"], [`[[${"a".repeat(600)}]]`],
    ["mailto:me@example.com"], [""],
    // a path with no hub names a note by its id only: no other path of the web app, no climbing
    ["/surface/parachute/v/uni"], ["/surface/parachute/v/uni/n/Journal"], [`/surface/parachute/v/uni/n/${ID}/edit`], [`/v/uni/n/${ID}`], [`/surface/../v/uni/n/${ID}`],
  ])("refuses %j", (raw) => expect(parseNoteRef(raw)).toBeNull());
});

describe("findLinks", () => {
  it("finds Uni's short form in a sentence, and an address with its sentence's full stop left out", () => {
    const text = `Logged it as uni:${ID}, see https://hub.example/vault/kitchen/view/${ID}.`;
    const f = findLinks(text);
    expect(f.map((x) => x.raw)).toEqual([`uni:${ID}`, `https://hub.example/vault/kitchen/view/${ID}`]);
    expect(f.map((x) => text.slice(x.start, x.end))).toEqual(f.map((x) => x.raw));
    expect(f[1].ref).toMatchObject({ kind: "address", vault: "kitchen" });
  });
  it("gives other web addresses with no ref, and keeps a bracket the address opened", () => {
    const f = findLinks("see (https://en.wikipedia.org/wiki/Bean_(plant)) and https://example.com/a?b=c!");
    expect(f.map((x) => [x.raw, x.ref])).toEqual([["https://en.wikipedia.org/wiki/Bean_(plant)", null], ["https://example.com/a?b=c", null]]);
  });
  it("finds a web app's path with no hub, alone in a sentence, and not inside an address or another path", () => {
    const text = `Filed at /surface/parachute/v/uni/n/${ID}/. Also https://hub.example/surface/parachute/v/uni/n/${ID}/ (same note).`;
    const f = findLinks(text);
    expect(f.map((x) => x.raw)).toEqual([`/surface/parachute/v/uni/n/${ID}/`, `https://hub.example/surface/parachute/v/uni/n/${ID}/`]);
    expect(f.map((x) => x.ref?.kind)).toEqual(["short", "address"]);
    expect(findNoteRefs(`~/Code/surface/parachute/v/uni/n/${ID}`)).toEqual([]);
    expect(findNoteRefs(`/surface/parachute/v/uni/n/${ID}/edit`)).toEqual([]);
  });
  it("doesn't take a short form inside an address, a mail address or a word", () => {
    expect(findNoteRefs(`https://hub.example/x?ref=kitchen:${ID}`)).toEqual([]);
    expect(findNoteRefs(`me@kitchen:${ID}`)).toEqual([]);
    expect(findNoteRefs(`xkitchen:${ID}abc`)).toEqual([]);
    expect(findNoteRefs(`[kitchen:${ID}](https://x.example)`)).toHaveLength(0);
  });
});

// T-476: what an AI hands the person after it makes or changes an applet (core's app-links.ts writes these).
describe("an applet's address in the web app", () => {
  const A = "01KA3Z9V6B2W8XQJ4M7N5P0R1A", N = "01KA3Z9V6B2W8XQJ4M7N5P0R1S";
  it("names the applet's record, and the record to open in it with its screen", () => {
    expect(parseNoteRef(`https://my.example/v/home/a/${A}`)).toEqual({ kind: "address", issuer: "https://my.example", vault: "home", note: A, applet: {} });
    expect(parseNoteRef(`https://my.example/v/home/a/${A}?note=${N}`)).toEqual({ kind: "address", issuer: "https://my.example", vault: "home", note: A, applet: { note: N } });
    expect(parseNoteRef(`https://my.example/v/home/a/${A}?note=${N}&screen=one`)).toEqual({ kind: "address", issuer: "https://my.example", vault: "home", note: A, applet: { note: N, screen: "one" } });
    expect(parseNoteRef(`https://hub.example/v/home/a/${A}/`)?.kind).toBe("address");
    // the app lives at its origin's root: an older web app's mount has no applets
    expect(parseNoteRef(`https://hub.example/app/v/home/a/${A}`)).toBeNull();
  });
  it("leaves out what isn't an id or a screen's name, and is no link at all for Parachute's own applets or another path", () => {
    expect(parseNoteRef(`https://my.example/v/home/a/${A}?note=../x&screen=one`)).toMatchObject({ note: A, applet: {} });
    // a record to open in it is named by its id only: a path or a title is left out
    expect(parseNoteRef(`https://my.example/v/home/a/${A}?note=Journal`)).toMatchObject({ note: A, applet: {} });
    expect(parseNoteRef(`https://my.example/v/home/a/${A}?note=${N}&screen=One%20Two&vault=other`)).toMatchObject({ applet: { note: N } });
    // a screen with no note names nothing to open on it
    expect(parseNoteRef(`https://my.example/v/home/a/${A}?screen=one`)).toMatchObject({ applet: {} });
    expect(parseNoteRef("https://my.example/v/home/a/parachute:vault")).toBeNull();
    expect(parseNoteRef("https://my.example/v/home/a/index")).toBeNull();
    expect(parseNoteRef(`https://my.example/v/home/a/${A}/edit`)).toBeNull();
    expect(parseNoteRef(`http://my.example/v/home/a/${A}`)).toBeNull();
  });
  it("is found in running text like any address", () => {
    const [f] = findLinks(`Your applet: https://my.example/v/home/a/${A}?note=${N}.`);
    expect(f.raw).toBe(`https://my.example/v/home/a/${A}?note=${N}`);
    expect(f.ref).toMatchObject({ note: A, applet: { note: N } });
  });
});
