// The two rules behind fewer Allows on Cloud (carried.ts), as tables of attacks: each row is something an AI, another
// key, another person or a broken read could try, and what the device must do (the card, unless every check holds).
import { describe, expect, it } from "vitest";
import { carriedBody, carriedOf, carriedPath, carriesHere, codeWritesSince, ownVaultOnly, plainName, quietChange, trustedRow, CARRIED_TAG, type Carried, type QuietIn, type Row, type Version, type Writer } from "./carried";
import type { Grant } from "./grant";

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

const grant = (o: Partial<Grant> = {}): Grant => ({ applet: { id: "due", name: "Due" }, vault: "devnotes", allow: [{ path: "Exams/", verbs: ["read"] }] as Grant["allow"], opens: [], app: [], ...o });
describe("what reaches only the vault it lives in (an allowlist)", () => {
  const plain = { imports: [], embeds: 0, mine: true, brought: false };
  const cases: [string, boolean, boolean][] = [
    ["notes in its own vault", ownVaultOnly(grant(), plain), true],
    ["drafts, files picked, Downloads, the bar, taps to notes", ownVaultOnly(grant({ app: ["storage", "attach", "save", "pins", "open", "copy"] }), plain), true],
    ["links out", ownVaultOnly(grant({ app: ["links"] }), plain), false],
    ["pictures from the web", ownVaultOnly(grant({ app: ["pictures"] }), plain), false],
    ["the newest titles across vaults", ownVaultOnly(grant({ app: ["recent"] }), plain), false],
    ["other vaults' records", ownVaultOnly(grant({ app: ["vaults"] }), plain), false],
    ["sharing", ownVaultOnly(grant({ app: ["sharing"] }), plain), false],
    ["a server", ownVaultOnly(grant({ services: [{ kind: "http", url: "https://x.example" }] as Grant["services"] }), plain), false],
    ["Techne", ownVaultOnly(grant({ techne: {} as Grant["techne"] }), plain), false],
    ["embeds from another vault", ownVaultOnly(grant({ embedsFrom: ["v@h"] }), plain), false],
    ["an embed", ownVaultOnly(grant(), { ...plain, embeds: 1 }), false],
    ["an import, even its own", ownVaultOnly(grant(), { ...plain, imports: [{ own: true } as never] }), false],
    ["a count sent through a gateway", ownVaultOnly(grant({ signals: [{ id: "s", name: "s", from: { kind: "vault", path: "Due/" }, via: "https://push.example" }] }), plain), false],
    ["a count of a relay", ownVaultOnly(grant({ signals: [{ id: "s", name: "s", from: { kind: "relay", service: "r" } }] }), plain), false],
    ["the microphone (reach)", ownVaultOnly(grant({ reach: ["voice"] as Grant["reach"] }), plain), false],
    ["a section of Settings", ownVaultOnly(grant({ settings: { id: "s" } as unknown as Grant["settings"] }), plain), false],
    ["a pick across vaults", ownVaultOnly(grant({ pickOne: true }), plain), false],
    ["a field the rule doesn't know (added later)", ownVaultOnly({ ...grant(), later: ["x"] } as unknown as Grant, plain), false],
    ["empty fields ask nothing", ownVaultOnly(grant({ services: [], embedsFrom: [], signals: [], reach: [], pickOne: false }), plain), true],
    ["a count of its own notes", ownVaultOnly(grant({ signals: [{ id: "s", name: "s", from: { kind: "vault", path: "Due/" } }] }), plain), true],
    ["someone else's vault", ownVaultOnly(grant(), { ...plain, mine: false }), false],
    ["brought in from someone else's vault", ownVaultOnly(grant(), { ...plain, brought: true }), false],
  ];
  for (const [what, got, want] of cases) it(what, () => expect(got).toBe(want));
});

const v = (before: string | null, via: string | null, by: string | null = ME, at = "2026-11-29T11:59:00Z"): Version => ({ content_hash: before, via, actor: by, superseded_at: at });
describe("(c) a change by the person's own AI that asks nothing new runs with a quiet line", () => {
  const base: QuietIn = { runs: "sealed", cloud: true, was: { code: "c1", src: "s1", from: "card", scopeSame: true, held: [] }, code: "c2", src: "s2", change: { kind: "code", nothingNew: true }, reach: true,
    versions: [v("s1", CLAUDE)], writers: WRITERS, account: ME, live: { createdBy: ME, createdVia: CLAUDE, updatedBy: ME, updatedVia: CLAUDE } };
  const cases: [string, QuietIn, boolean][] = [
    ["Claude (connected by OAuth) changed it, nothing new", base, true],
    ["two changes, both Claude's, one only of fields between", { ...base, versions: [v("s1b", CLAUDE), v("s1b", CLAUDE), v("s1", CLAUDE)] }, true],
    ["not on Cloud", { ...base, cloud: false }, false],
    ["applets run as approved code here (a browser: the new code could send what it reads out)", { ...base, runs: "approved-code" }, false],
    ["never allowed here or carried", { ...base, was: null }, false],
    ["the version allowed came without a card (a copy the app made)", { ...base, was: { ...base.was!, from: null } }, false],
    ["an older grant, its source unknown", { ...base, was: { ...base.was!, src: null } }, false],
    ["the person stopped this version", { ...base, was: { ...base.was!, held: ["c2"] } }, false],
    ["the person stopped an earlier change (every later one asks, until a card's Allow)", { ...base, was: { ...base.was!, held: ["c1b"] } }, false],
    ["the note was deleted and made again under its id by a minted key", { ...base, live: { ...base.live, createdVia: MINTED } }, false],
    ["its note was last written by an agent's key (a field write after Claude's)", { ...base, live: { ...base.live, updatedVia: AGENT } }, false],
    ["its note was made for someone else", { ...base, live: { ...base.live, createdBy: OTHER } }, false],
    ["the hub doesn't say who made its note", { ...base, live: { ...base.live, createdVia: null } }, false],
    ["it asks for something else", { ...base, change: { kind: "asks", nothingNew: false } }, false],
    ["its card says a new line", { ...base, change: { kind: "code", nothingNew: false } }, false],
    ["its year ran out too", { ...base, change: { kind: "expired", nothingNew: true } }, false],
    ["the asks' hash moved (carried record)", { ...base, was: { ...base.was!, scopeSame: false } }, false],
    ["it reaches beyond its vault", { ...base, reach: false }, false],
    ["a key minted on the account page wrote it", { ...base, versions: [v("s1", MINTED)] }, false],
    ["a key minted on the account page as an app's, by name (it may be narrow and typed)", { ...base, versions: [v("s1", "key:my-claude")] }, false],
    ["an agent's key with a UUID name", { ...base, versions: [v("s1", AGENT)] }, false],
    ["the person's own app (kind person) wrote it", { ...base, versions: [v("s1", APP_VIA)] }, false],
    ["through MCP with no key", { ...base, versions: [v("s1", "mcp")] }, false],
    ["a UUID key the vault doesn't name", { ...base, versions: [v("s1", "key:00000000-0000-4000-8000-000000000000")] }, false],
    ["Claude, for another person's account", { ...base, versions: [v("s1", CLAUDE, OTHER)] }, false],
    ["a minted key changed it, then Claude changed it again", { ...base, versions: [v("s1b", CLAUDE), v("s1", MINTED)] }, false],
    ["history doesn't reach the version allowed (pruned)", { ...base, versions: [v("s0", CLAUDE)] }, false],
    ["a version whose hash the hub didn't give", { ...base, versions: [v(null, CLAUDE)] }, false],
    ["history off or unread", { ...base, versions: null }, false],
    ["/api/writers is 404", { ...base, writers: null }, false],
    ["its own account unknown", { ...base, account: null }, false],
  ];
  for (const [what, i, want] of cases) it(what, () => { const q = quietChange(i); expect(q.quiet, q.quiet ? "" : q.why).toBe(want); });
  it("names the writer as the hub says, in plain words; none: the screen says 'Your AI'", () => {
    expect(quietChange(base)).toEqual({ quiet: true, name: "Claude", at: "2026-11-29T11:59:00Z" });
    expect(quietChange({ ...base, writers: [{ ...WRITERS[1], name: null }] })).toMatchObject({ quiet: true, name: null });
    expect(plainName("Claude‮ evil\n\n")).toBe("Claude evil");
    expect(plainName("x".repeat(80))!.length).toBe(40);
  });
  it("the writes since: none when the code is as allowed; field-only writes don't count", () => {
    expect(codeWritesSince("s1", [], "s1")).toEqual([]);
    expect(codeWritesSince("s2", [v("s2", MINTED), v("s1", CLAUDE)], "s1")).toEqual([{ via: CLAUDE, by: ME, at: "2026-11-29T11:59:00Z" }]);
  });
});
