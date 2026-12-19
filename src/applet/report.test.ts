// Device reports (T-721): what the frame posts is untrusted and cut to size; the guard writes only into the person's own
// vaults this device may change, unshared and in reach, never the same report twice, and never more than once per
// REPORT_EVERY_MS for the same code (new code always reports: the AI's fix).
// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { createReporter, parseFrameReport, REPORT_EVERY_MS, reportRecord, reportsInto, saysAlready, STACK_MAX, type FrameReport, type ReportTarget } from "./report";
import { saveVault, VAULTS_KEY, type VaultRecord } from "../vault/store";
import { NEW_VAULTS_KEY } from "../vault/newVaults";
import { setWhose, WHOSE_KEY } from "../vault/whose";

const HUB = "https://hub.example";
const vault = (name: string, scope = `vault:${name}:read vault:${name}:write`, whose: "mine" | "theirs" = "mine") => {
  const r = saveVault({ issuer: HUB, vault: name, tokenEndpoint: `${HUB}/oauth/token`, clientId: "c", accessToken: "t", scope, addedAt: "2026-12-01T00:00:00Z" });
  setWhose(r, whose);
  return r;
};
const msg = (report: unknown) => ({ uni: 1, type: "applet-report", report });
const err = (message: string, phase: FrameReport["phase"] = "render"): FrameReport => ({ status: "error", phase, message, stack: null, viewport: { w: 400, h: 800 } });
const OK: FrameReport = { status: "ok", phase: null, message: null, stack: null, viewport: { w: 400, h: 800 } };

describe("parseFrameReport", () => {
  it("keeps only what a report holds, each part checked", () => {
    const r = parseFrameReport(msg({ status: "error", phase: "call", message: "  refused\u0007 ", stack: "at x", viewport: { w: 411.6, h: -5 }, secret: "a note's text" }));
    expect(r).toEqual({ status: "error", phase: "call", message: "refused", stack: "at x", viewport: { w: 412, h: 0 } });
  });
  it("an ok says nothing but its size", () => {
    expect(parseFrameReport(msg({ status: "ok", message: "x", stack: "y", viewport: { w: 1, h: 2 } }))).toEqual({ status: "ok", phase: null, message: null, stack: null, viewport: { w: 1, h: 2 }, layout: null });
    // the layout facts: each of its kind, sizes held, nothing else kept; one of the wrong kind drops them all
    expect(parseFrameReport(msg({ status: "ok", viewport: { w: 1, h: 2 }, layout: { sideways: true, height: 2400.4, depth: 99, focal: false, text: "a note" } }))?.layout)
      .toEqual({ sideways: true, height: 2400, depth: 20, focal: false });
    expect(parseFrameReport(msg({ status: "ok", viewport: { w: 1, h: 2 }, layout: { sideways: "yes", height: 1, depth: 1, focal: true } }))?.layout).toBeNull();
    expect(parseFrameReport(msg({ status: "error", phase: "render", message: "m", viewport: { w: 1, h: 2 }, layout: { sideways: true, height: 1, depth: 1, focal: true } }))?.layout).toBeUndefined();
  });
  it("cuts the stack and the message, and reads an unknown phase as runtime", () => {
    const r = parseFrameReport(msg({ status: "error", phase: "steal", message: "m".repeat(900), stack: "s".repeat(5000) }))!;
    expect(r.phase).toBe("runtime");
    expect([...r.message!].length).toBe(300);
    expect([...r.stack!].length).toBe(STACK_MAX);
    expect(r.viewport).toEqual({ w: 0, h: 0 });
  });
  it("is null for anything else", () => {
    expect(parseFrameReport(null)).toBeNull();
    expect(parseFrameReport({ uni: 1, id: "1", ns: "vault" })).toBeNull();
    expect(parseFrameReport(msg({ status: "fine" }))).toBeNull();
    expect(parseFrameReport({ type: "applet-report", report: { status: "ok" } })).toBeNull();
  });
});

describe("reportsInto", () => {
  beforeEach(() => { for (const k of [VAULTS_KEY, NEW_VAULTS_KEY, WHOSE_KEY]) localStorage.removeItem(k); });
  it("the person's own vault this device may change, in reach", () => {
    expect(reportsInto(vault("kitchen"), true)).toBe(true);
  });
  it("never someone else's vault", () => {
    expect(reportsInto(vault("theirs", undefined, "theirs"), true)).toBe(false);
  });
  it("never offline, never a vault this device only reads", () => {
    expect(reportsInto(vault("kitchen"), false)).toBe(false);
    expect(reportsInto(vault("letters", "vault:letters:read"), true)).toBe(false);
  });
  it("never a vault someone shared with the person", () => {
    const shared = vault("club");
    localStorage.setItem(NEW_VAULTS_KEY, JSON.stringify({ shared: { [HUB]: [{ name: "club", level: "write" }] } }));
    expect(reportsInto(shared, true)).toBe(false);
  });
});

describe("createReporter", () => {
  let now = 0;
  let wrote: { slug: string; status: string; message: string | null; code: string }[] = [];
  let fail = false;
  const rec = { key: "k", vault: "kitchen" } as VaultRecord;
  const reporter = (may = true) => createReporter({ now: () => now, may: () => may, write: async (t, r) => { wrote.push({ slug: t.slug, status: r.status, message: r.message, code: t.codeHash }); if (fail) throw new Error("offline"); } });
  const at = (code: string, slug = "notes"): ReportTarget => ({ rec, slug, codeHash: code, record: "r1" });
  beforeEach(() => { now = 1_000_000; wrote = []; fail = false; });

  it("a run whose layout now scrolls sideways is news; one only taller isn't", () => {
    const r = reporter(), L = { sideways: false, height: 900, depth: 1, focal: true };
    expect(r.report(at("c1"), { ...OK, layout: L })).toBe("written");
    expect(r.report(at("c1"), { ...OK, layout: { ...L, height: 2400 } })).toBe("same");
    now += REPORT_EVERY_MS;
    expect(r.report(at("c1"), { ...OK, layout: { ...L, sideways: true } })).toBe("written");
  });

  it("writes a report, and never the same one twice", () => {
    const r = reporter();
    expect(r.report(at("c1"), err("boom"))).toBe("written");
    now += REPORT_EVERY_MS * 10;
    expect(r.report(at("c1"), err("boom"))).toBe("same");
    expect(wrote).toHaveLength(1);
  });
  it("a render loop with changing words writes once per REPORT_EVERY_MS", () => {
    const r = reporter();
    for (let i = 0; i < 200; i++) { r.report(at("c1"), err(`boom ${i}`)); now += 100; }
    expect(wrote).toHaveLength(1);
    now += REPORT_EVERY_MS;
    expect(r.report(at("c1"), err("later"))).toBe("written");
    expect(wrote).toHaveLength(2);
  });
  it("new code reports at once: the fix's ok replaces the crash", () => {
    const r = reporter();
    r.report(at("broken"), err("boom"));
    now += 2000;
    expect(r.report(at("fixed"), OK)).toBe("written");
    expect(wrote.map((w) => `${w.code}:${w.status}`)).toEqual(["broken:error", "fixed:ok"]);
  });
  it("another outcome for the same code reports at once: it drew, then a tap made it stop", () => {
    const r = reporter();
    r.report(at("c1"), OK);
    now += 6500;
    expect(r.report(at("c1"), err("thrown on tap", "runtime"))).toBe("written");
    expect(wrote.map((w) => w.status)).toEqual(["ok", "error"]);
  });
  it("an applet that draws then stops on every open writes each outcome once per REPORT_EVERY_MS", () => {
    const r = reporter();
    for (let i = 0; i < 10; i++) { r.report(at("c1"), OK); now += 1000; r.report(at("c1"), err(`stop ${i}`, "runtime")); now += 1000; }
    expect(wrote.map((w) => w.status)).toEqual(["ok", "error"]);
  });
  it("each applet is throttled on its own", () => {
    const r = reporter();
    r.report(at("c1", "a"), err("x"));
    expect(r.report(at("c1", "b"), err("x"))).toBe("written");
  });
  it("writes nothing where it may not, and a failed write is swallowed, not tried again", async () => {
    expect(reporter(false).report(at("c1"), err("x"))).toBe("not-here");
    expect(wrote).toHaveLength(0);
    fail = true;
    const r = reporter();
    expect(r.report(at("c1"), err("x"))).toBe("written");
    await Promise.resolve();
    expect(r.report(at("c1"), err("x"))).toBe("same");
    expect(wrote).toHaveLength(1);
  });
  it("no slug, nothing", () => {
    expect(reporter().report(at("c1", ""), OK)).toBe("not-here");
  });
});

describe("the record", () => {
  it("holds the report's fields and a short body, and says nothing twice", () => {
    const { fields, body } = reportRecord({ slug: "notes", codeHash: "tsx:abc", record: "r1" }, { ...err("x is not defined", "runtime"), stack: "at A ```x```" }, new Date("2026-12-13T10:00:00Z"), "Android");
    expect(fields).toEqual({ applet: "notes", record: "r1", status: "error", phase: "runtime", message: "x is not defined", stack: "at A ```x```", code_hash: "tsx:abc", viewport: { w: 400, h: 800 }, layouts: [], reported_at: "2026-12-13T10:00:00.000Z", device: "Android" });
    expect(body).toContain("It stopped on Android (runtime): x is not defined");
    // a stack can't close the body's code block
    expect(body.match(/```/g)).toHaveLength(2);
    expect(saysAlready(fields, { ...fields, reported_at: "later", viewport: { w: 1, h: 1 } })).toBe(true);
    expect(saysAlready(fields, { ...fields, status: "ok", phase: null, message: null })).toBe(false);
    expect(saysAlready(undefined, fields)).toBe(false);
  });

  it("a layout that now scrolls sideways, goes deeper or loses its focal part is news; its height alone isn't", () => {
    const L = { sideways: false, height: 900, depth: 1, focal: true };
    const f = (l: typeof L) => reportRecord({ slug: "n", codeHash: "c", record: "r" }, { ...OK, layout: l }, new Date(0), "Mac").fields;
    expect(saysAlready(f(L), f({ ...L, height: 2400 }))).toBe(true);
    expect(saysAlready(f(L), f({ ...L, sideways: true }))).toBe(false);
    expect(saysAlready(f(L), f({ ...L, depth: 3 }))).toBe(false);
    expect(saysAlready(f(L), f({ ...L, focal: false }))).toBe(false);
  });

  it("each kind of screen keeps its own layout: a phone that scrolls sideways isn't hidden by a computer, and two devices never take turns", () => {
    const L = { sideways: false, height: 900, depth: 1, focal: true };
    const run = (l: typeof L, device: string, w: number, earlier?: Record<string, unknown>, code = "c", record = "r") => reportRecord({ slug: "n", codeHash: code, record }, { ...OK, viewport: { w, h: 800 }, layout: l }, new Date(0), device, earlier).fields;
    const mac = run(L, "Mac", 1440);
    // the phone's first run: news, and the note now holds both
    const phone = run({ ...L, sideways: true }, "Android", 390, mac);
    expect(saysAlready(mac, phone)).toBe(false);
    expect(phone.layouts).toEqual([{ screen: "Mac, wide", code: "c", ...L }, { screen: "Android, narrow", code: "c", ...L, sideways: true }]);
    // then each opens again as it was: nothing new, on either
    expect(saysAlready(phone, run(L, "Mac", 1440, phone))).toBe(true);
    expect(saysAlready(phone, run({ ...L, sideways: true, height: 1200 }, "Android", 412, phone))).toBe(true);
    // new code: each screen's layout says the code it was measured on, kept until that screen runs again, and the
    // body says which are from other code
    const fixed = reportRecord({ slug: "n", codeHash: "c2", record: "r" }, { ...OK, viewport: { w: 1440, h: 800 }, layout: L }, new Date(0), "Mac", phone);
    expect(fixed.fields.layouts).toEqual([{ screen: "Android, narrow", code: "c", ...L, sideways: true }, { screen: "Mac, wide", code: "c2", ...L }]);
    expect(fixed.body).toContain("- Layout (Android, narrow, other code): it scrolls sideways");
    expect(fixed.body).toContain("- Layout (Mac, wide): no sideways scroll");
    // an error keeps the layouts it had; what comes back from the vault is read as untrusted, and kept to a few
    expect(reportRecord({ slug: "n", codeHash: "c", record: "r" }, err("boom"), new Date(0), "Mac", phone).fields.layouts).toEqual(phone.layouts);
    const junk = [{ screen: 3, code: "c", ...L }, { screen: "x", code: "c", sideways: "no" }, { screen: "y", ...L }, "z", ...Array.from({ length: 9 }, (_, i) => ({ screen: `S${i}`, code: "c", ...L }))];
    const kept = run(L, "Mac", 1440, { code_hash: "c", record: "r", layouts: junk }).layouts as { screen: string }[];
    expect(kept.map((l) => l.screen)).toEqual(["S2", "S3", "S4", "S5", "S6", "S7", "S8", "Mac, wide"]);
    // one screen twice (an older write): the newest is kept
    const twice = run(L, "Mac", 1440, { layouts: [{ screen: "A", code: "c", ...L, depth: 1 }, { screen: "A", code: "c", ...L, depth: 2 }] }).layouts as { screen: string; depth: number }[];
    expect(twice.map((l) => [l.screen, l.depth])).toEqual([["A", 2], ["Mac, wide", 1]]);
  });

  it("says how the screen was laid out, once it drew", () => {
    const { fields, body } = reportRecord({ slug: "notes", codeHash: "tsx:abc", record: "r1" }, { ...OK, layout: { sideways: true, height: 2000, depth: 3, focal: false } }, new Date("2026-12-13T10:00:00Z"), "Android");
    expect(fields.layouts).toEqual([{ screen: "Android, narrow", code: "tsx:abc", sideways: true, height: 2000, depth: 3, focal: false }]);
    expect(body).toContain("- Layout (Android, narrow): it scrolls sideways (it shouldn't); 2000px tall (2.5 screens); 3 surfaces deep (two at most reads best); no focal part on its first screen");
    expect(reportRecord({ slug: "n", codeHash: "c", record: "r" }, { ...OK, viewport: { w: 1440, h: 800 }, layout: { sideways: false, height: 700, depth: 1, focal: true } }, new Date(0), "Mac").body)
      .toContain("- Layout (Mac, wide): no sideways scroll; 700px tall (0.9 screens); 1 surface deep; a focal part on its first screen");
    expect(reportRecord({ slug: "n", codeHash: "c", record: "r" }, OK, new Date(0), "Mac").body).not.toContain("Layout");
  });
});
