import { describe, expect, it } from "vitest";
import { choose, type Approved, type Kept, type Mode, type Read } from "./frameChoice";

const found = (hash = "tsx:aaa", noteId = "f1", vault = "home"): Read => ({ vault, state: "found", noteId, path: "Parachute/Frame", kind: "tsx", source: "export default () => null", hash, basedOn: null, updatedAt: null });
const ok = (hash = "tsx:aaa", vault = "home", noteId = "f1", mode: Mode = "sealed"): Approved => ({ vault, noteId, hash, js: "/* js */", t: "t", source: "s", kind: "tsx", mode });
const approved = (...a: Parameters<typeof ok>): Kept => ({ approved: ok(...a) });
const base = { mode: "sealed" as Mode | "closed", home: "home" as string | null, read: found() as Read | null, kept: {} as Kept };
const at = (state: "none" | "unreachable", vault = "home"): Read => ({ vault, state });

describe("which frame runs", () => {
  it("the built-in one with no home vault, or no frame record in it", () => {
    expect(choose({ ...base, home: null })).toEqual({ run: "built-in", why: "no-home" });
    expect(choose({ ...base, read: at("none") })).toEqual({ run: "built-in", why: "no-record" });
  });
  it("the built-in one until the self-test has passed (and isn't running), even for code allowed before", () => {
    expect(choose({ ...base, mode: "closed", kept: approved() })).toEqual({ run: "built-in", why: "gate" });
  });
  it("a record never allowed: its card", () => {
    expect(choose(base)).toMatchObject({ run: "built-in", why: "ask", card: { vault: "home", noteId: "f1", hash: "tsx:aaa", changed: null } });
  });
  it("the record, when this exact code was allowed", () => {
    expect(choose({ ...base, kept: approved() })).toMatchObject({ run: "vault", vault: "home", noteId: "f1", hash: "tsx:aaa", approved: { js: "/* js */" } });
  });
  it("changed code: the card again, saying it changed", () => {
    expect(choose({ ...base, read: found("tsx:bbb"), kept: approved("tsx:aaa") })).toMatchObject({ run: "built-in", why: "ask", card: { hash: "tsx:bbb", changed: "code" } });
  });
  it("allowed under a sealed pass, now approved code only here: the card again, online and offline", () => {
    expect(choose({ ...base, mode: "approved-code", kept: approved() })).toMatchObject({ why: "ask", card: { changed: "mode" } });
    expect(choose({ ...base, mode: "approved-code", read: at("unreachable"), kept: approved() })).toEqual({ run: "built-in", why: "unreachable" });
    expect(choose({ ...base, mode: "approved-code", kept: approved("tsx:aaa", "home", "f1", "approved-code") })).toMatchObject({ run: "vault" });
    // allowed under approved code only, now sealed: it still runs (sealed is the stronger seal)
    expect(choose({ ...base, mode: "sealed", kept: approved("tsx:aaa", "home", "f1", "approved-code") })).toMatchObject({ run: "vault" });
  });
  it("code allowed from another vault, or another note, is not this one's", () => {
    expect(choose({ ...base, kept: approved("tsx:aaa", "other") })).toMatchObject({ why: "ask", card: { changed: null } });
    expect(choose({ ...base, kept: approved("tsx:aaa", "home", "f0") })).toMatchObject({ why: "ask" });
  });
  it("a read of another vault than home counts as not read yet", () => {
    expect(choose({ ...base, read: found("tsx:aaa", "f1", "other") })).toEqual({ run: "built-in", why: "waiting" });
  });
  it("code the person chose the built-in one over isn't asked about again; changed code is", () => {
    const declined: Kept = { declined: { vault: "home", noteId: "f1", hash: "tsx:aaa" } };
    expect(choose({ ...base, kept: declined })).toEqual({ run: "built-in", why: "declined" });
    expect(choose({ ...base, read: found("tsx:ccc"), kept: declined })).toMatchObject({ why: "ask" });
  });
  it("offline or not read yet: the copy last allowed for this home vault, else the built-in one", () => {
    expect(choose({ ...base, read: at("unreachable"), kept: approved() })).toMatchObject({ run: "vault", hash: "tsx:aaa" });
    expect(choose({ ...base, read: null, kept: approved() })).toMatchObject({ run: "vault" });
    expect(choose({ ...base, read: at("unreachable") })).toEqual({ run: "built-in", why: "unreachable" });
    expect(choose({ ...base, read: null, kept: approved("tsx:aaa", "other") })).toEqual({ run: "built-in", why: "waiting" });
  });
  it("two frame records, or one that can't be read: the built-in one", () => {
    expect(choose({ ...base, read: { vault: "home", state: "many", paths: ["a", "b"] }, kept: approved() })).toEqual({ run: "built-in", why: "many" });
    expect(choose({ ...base, read: { vault: "home", state: "bad", error: "x" } })).toEqual({ run: "built-in", why: "bad" });
  });
  it("a frame that stopped (or hung the app) gives way to the built-in one until it changes, offline too", () => {
    const failed: Kept = { ...approved(), failed: { hash: "tsx:aaa", why: "boom" } };
    expect(choose({ ...base, kept: failed })).toEqual({ run: "built-in", why: "failed" });
    expect(choose({ ...base, read: null, kept: failed })).toEqual({ run: "built-in", why: "failed" });
    expect(choose({ ...base, read: found("tsx:ddd"), kept: failed })).toMatchObject({ why: "ask" });
  });
});

describe("when the app stopped while the person's frame showed", () => {
  const suspect: Kept = { ...approved(), suspect: "tsx:aaa" };
  it("its card asks before it runs again", () => {
    expect(choose({ ...base, kept: suspect })).toMatchObject({ run: "built-in", why: "ask", card: { hash: "tsx:aaa", changed: "stopped" } });
  });
  it("offline it doesn't run; before the read it waits", () => {
    expect(choose({ ...base, read: at("unreachable"), kept: suspect })).toEqual({ run: "built-in", why: "failed" });
    expect(choose({ ...base, read: null, kept: suspect })).toEqual({ run: "built-in", why: "waiting" });
  });
  it("changed code since: the usual card", () => {
    expect(choose({ ...base, read: found("tsx:eee"), kept: suspect })).toMatchObject({ card: { changed: "code" } });
  });
});

describe("the person's latest word", () => {
  it("after Use the built-in frame on a changed version, the older allowed copy doesn't run (offline, or before the read)", () => {
    // what declineFrame keeps: the decline, and no allowed copy for that vault
    const after: Kept = { declined: { vault: "home", noteId: "f1", hash: "tsx:bbb" } };
    expect(choose({ ...base, read: at("unreachable"), kept: after })).toEqual({ run: "built-in", why: "unreachable" });
    expect(choose({ ...base, read: null, kept: after })).toEqual({ run: "built-in", why: "waiting" });
    expect(choose({ ...base, read: found("tsx:bbb"), kept: after })).toEqual({ run: "built-in", why: "declined" });
  });
});

// T-1256 Slice 5: what a frame's approval is of (checkFrame.ts frameHash). The literals are the hashes this app gave
// before Slice 5 (sha256 of the code, as codeHash made them), so an approved frame that imports nothing and exports no
// Bar keeps its approval: no new card.
import { BAR_MARK, exportsBar, frameHash } from "../frame/checkFrame";
import { codeHash } from "../applet/code";
import { compositeHash } from "../applet/imports";
import { DEFAULT_FRAME_SOURCE } from "./frameSource";

describe("the hash a frame's approval is of", () => {
  const PLAIN = "export default function Frame() { return null; }";
  it("a frame with no imports and no Bar: the same hash as before, byte for byte", async () => {
    expect(await frameHash("tsx", DEFAULT_FRAME_SOURCE)).toBe("tsx:e5b6ce0cf1528a482da6e7c032ae31c1aaa93d5a8b17c90d5b49e4a4b1c76f62");
    expect(await frameHash("tsx", PLAIN)).toBe("tsx:99ccf1db0d4c147b429493059eea9321f9f6be5d8a4212d268620ac9101a1d3f");
    expect(await frameHash("tsx", PLAIN, [])).toBe(await codeHash("tsx", PLAIN));
    // so the copy this device allowed before still runs, with no card
    const h = await frameHash("tsx", PLAIN);
    expect(choose({ ...base, read: { ...(found(h) as Extract<Read, { state: "found" }>), source: PLAIN, imports: [] }, kept: approved(h) })).toMatchObject({ run: "vault", hash: h });
  });
  it("a component or file it imports that changes moves the hash: the card asks again", async () => {
    const src = 'import Clock from "component:clock";\nimport "./styles.css";\nexport default function Frame() { return <Clock />; }';
    const a = await frameHash("tsx", src, [{ id: "clock", hash: "tsx:1" }, { id: "./styles.css", hash: "tsx:2" }]);
    const b = await frameHash("tsx", src, [{ id: "clock", hash: "tsx:1b" }, { id: "./styles.css", hash: "tsx:2" }]);
    const c = await frameHash("tsx", src, [{ id: "clock", hash: "tsx:1" }, { id: "./styles.css", hash: "tsx:2b" }]);
    expect(new Set([a, b, c, await codeHash("tsx", src)]).size).toBe(4);
    // in either order, the same
    expect(await frameHash("tsx", src, [{ id: "./styles.css", hash: "tsx:2" }, { id: "clock", hash: "tsx:1" }])).toBe(a);
    expect(choose({ ...base, read: found(b), kept: approved(a) })).toMatchObject({ run: "built-in", why: "ask", card: { hash: b, changed: "code" } });
  });
  it("a frame that exports Bar is approved as drawing the navigation: never by an approval of the same code without that", async () => {
    const src = "export function Bar() { return null; }\nexport default function Frame() { return null; }";
    expect(exportsBar(src)).toBe(true);
    expect(await frameHash("tsx", src)).not.toBe(await codeHash("tsx", src));
    expect(await frameHash("tsx", src)).toBe(await compositeHash("tsx", src, [BAR_MARK]));
  });
  it("reads the ways a module exports Bar, and not a Bar it only imports or names in a comment", () => {
    for (const yes of ["export function Bar() {}", "export async function Bar() {}", "export const Bar = () => null;", "export let Bar = 1;", "export class Bar {}", "function Nav() {}\nexport { Nav as Bar };", "export { Bar } from \"@parachute/frame\";", "const Bar = 1; export { X, Bar };"]) expect(exportsBar(yes), yes).toBe(true);
    for (const no of ["import { Bar } from \"@parachute/frame\";", "// export function Bar() {}", "/* export const Bar = 1 */", "export function BarChart() {}", "export const Bars = 1;", "export { Bar as Top };", "export type { Bar };", "export default function Bar() {}"]) expect(exportsBar(no), no).toBe(false);
  });
});
