// The rule behind fewer Allows on Cloud (carried.ts), as a table of attacks: each row is something an AI, another
// key, another person or a broken read could try, and what the device must do (the card, unless every check holds).
import { describe, expect, it } from "vitest";
import { carriedBody, carriedOf, carriedPath, carriesHere, trustedRow, CARRIED_TAG, type Carried, type Row, type Writer } from "./carried";

const NOW = Date.parse("2026-11-29T12:00:00Z");
const ME = "user-aaron", OTHER = "user-priya";
const APP_VIA = "key:parachute-web-7", CLAUDE = "key:3f2a9c4e-1b7d-4c2a-9e8f-0a1b2c3d4e5f", MINTED = "key:claude", AGENT = "key:5a5a5a5a-1b7d-4c2a-9e8f-0a1b2c3d4e5f";
const WRITERS: Writer[] = [
  { via: APP_VIA, name: "Parachute", kind: "person" },
  { via: CLAUDE, name: "Claude", kind: "app" },
  { via: MINTED, name: "claude", kind: "agent" },
  { via: AGENT, name: "Helper", kind: "agent" },
  // a key minted on Cloud's account page, kind app, by a name the person gave it
  { via: "key:my-claude", name: "my-claude", kind: "app" },
];
const subject = { hub: "https://cloud.parachute.computer", vault: "devnotes", record: "n-due", applet: "due" };
const PATH = carriedPath(subject);
const carried: Carried = { v: 1, subject, allowed: true, code: "c1", src: "s1", asks: "a1", face: ["Read notes in Exams/"], others: [], runs: "approved-code", from: "card", at: "2026-11-27T10:00:00Z", expires: "2027-11-27T10:00:00Z" };
/** A record as the app writes it: its words made from its field (or, for a garbled field, from the good one). */
const row = (o: Partial<Row> = {}, c: unknown = carried): Row => ({ path: PATH, tags: [CARRIED_TAG], metadata: { allowed: c }, content: carriedBody(carriedOf(c) ?? carried), lastUpdatedBy: ME, lastUpdatedVia: APP_VIA, ...o });
const ctx = { cloud: true, subject, account: ME, writers: WRITERS };
const asked = { code: "c1", asks: "a1", face: ["Read notes in Exams/"], others: [], runs: "approved-code" as const };

describe("(b) a carried Allow opens the applet on another device only when the person's own Parachute wrote it", () => {
  const cases: [string, () => ReturnType<typeof trustedRow>, boolean][] = [
    ["written by the person's own web app, for their account", () => trustedRow([row()], ctx), true],
    ["the AI (OAuth app) wrote it", () => trustedRow([row({ lastUpdatedVia: CLAUDE })], ctx), false],
    ["the AI edited it after the person wrote it", () => trustedRow([row({ lastUpdatedVia: CLAUDE, lastUpdatedBy: ME })], ctx), false],
    ["a key minted on the account page wrote it", () => trustedRow([row({ lastUpdatedVia: MINTED })], ctx), false],
    ["a writer the vault doesn't name", () => trustedRow([row({ lastUpdatedVia: "key:unknown" })], ctx), false],
    ["no writer stamped", () => trustedRow([row({ lastUpdatedVia: null })], ctx), false],
    ["another person's web app (kind person) wrote it", () => trustedRow([row({ lastUpdatedBy: OTHER })], ctx), false],
    ["this device doesn't know its own account", () => trustedRow([row()], { ...ctx, account: null }), false],
    ["/api/writers is 404 (a released core)", () => trustedRow([row()], { ...ctx, writers: null }), false],
    ["not on Cloud (a box: any minted key is kind person there)", () => trustedRow([row()], { ...ctx, cloud: false }), false],
    ["copied to another path", () => trustedRow([row({ path: `${PATH}-copy` })], ctx), false],
    ["copied from another applet's record (its subject names another)", () => trustedRow([row({}, { ...carried, subject: { ...subject, record: "n-other" } })], ctx), false],
    ["copied from another vault", () => trustedRow([row({}, { ...carried, subject: { ...subject, vault: "elsewhere" } })], ctx), false],
    ["without the app's tag", () => trustedRow([row({ tags: [] })], ctx), false],
    ["also tagged as another of the app's records (settings: its writes would lend their stamp)", () => trustedRow([row({ tags: [CARRIED_TAG, "parachute-settings"] })], ctx), false],
    ["a field beside the app's (one another writer merged in)", () => trustedRow([row({ metadata: { allowed: carried, parachute: { bar: [] } } })], ctx), false],
    ["two records at the path", () => trustedRow([row(), row({ path: `${PATH}.md` })], ctx), false],
    ["the home vault couldn't be read", () => trustedRow(null, ctx), false],
    ["the AI wrote the field, then the person's app wrote only the words (its own, for another Allow)", () => trustedRow([row({ content: carriedBody({ ...carried, code: "c0" }) }, { ...carried, code: "c9" })], ctx), false],
    ["words someone else wrote, fields the app's", () => trustedRow([row({ content: "forged" })], ctx), false],
    ["a garbled record", () => trustedRow([row({}, { ...carried, from: "copy" })], ctx), false],
  ];
  for (const [what, run, ok] of cases) it(what, () => expect(run().ok, run().ok ? "" : (run() as { why: string }).why).toBe(ok));

  const t = trustedRow([row()], ctx);
  const here: [string, Parameters<typeof carriesHere>[1], number, boolean][] = [
    ["the exact code, asks and card", asked, NOW, true],
    ["a stale record for older code", { ...asked, code: "c2" }, NOW, false],
    ["the AI widened the asks", { ...asked, asks: "a2" }, NOW, false],
    ["this card would say another line", { ...asked, face: [...asked.face, "Opens web addresses"] }, NOW, false],
    ["a new import from someone else's vault", { ...asked, others: ["x@v@h:theirs"] }, NOW, false],
    ["its year ran out", asked, Date.parse("2027-12-01T00:00:00Z"), false],
  ];
  for (const [what, now, at, ok] of here) it(`then: ${what}`, () => expect(carriesHere(t, now, at).ok).toBe(ok));
  it("allowed where applets were sealed opens with the card on a device that runs approved code (the internet line is seen once)", () => {
    expect(carriesHere(trustedRow([row({}, { ...carried, runs: "sealed" })], ctx), asked, NOW).ok).toBe(false);
    expect(carriesHere(trustedRow([row({}, { ...carried, runs: "sealed" })], ctx), { ...asked, runs: "sealed" }, NOW).ok).toBe(true);
  });
  it("taken back, or a version the person stopped: the card", () => {
    expect(carriesHere(trustedRow([row({}, { ...carried, allowed: false })], ctx), asked, NOW).ok).toBe(false);
    expect(carriesHere(trustedRow([row({}, { ...carried, held: ["c1"] })], ctx), asked, NOW).ok).toBe(false);
  });
});
