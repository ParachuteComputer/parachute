// The approved release kept on this device (approvedStore.ts, T-625): it boots only when its own bytes hash again to
// what it was approved as, and it runs under its own fields, never the vault's newer ones.
import { describe, expect, it } from "vitest";
import { asksForOf, codeOf, createReleaseStore, memoryReleases, releaseOf, releaseWhere, scopeOf, verifyRelease, RELEASES_ROWS, RELEASE_MAX, type Release } from "./approvedStore";
import { withoutRoles } from "./opens";
import { readApplet } from "./discovery";
import { codeHash } from "./code";
import type { Imported } from "./resolveImports";
import type { VaultRecord } from "../vault/store";

const rec = { key: "k-kitchen", issuer: "https://hub.example", vault: "kitchen", tokenEndpoint: "", clientId: "", accessToken: "", scope: "", addedAt: "" } as VaultRecord;
const manifest = (allow: string[]) => ({ contract: 2, id: "due", name: "Due", glyph: "◷", access: [{ vault: "here", allow: allow.map((path) => ({ path, verbs: ["read"] })) }] });
const v1 = { id: "n-due", path: "Applets/Due", extension: "tsx", tags: ["applet"], content: "export default function Due() { return <h1>One</h1>; }", metadata: { applet: manifest(["Due/"]) } as Record<string, unknown>, updatedAt: "2026-12-01T10:00:00Z" };
const ctx = { rec, recordId: "n-due", theirs: false, isHub: () => false, roles: [] as string[] };
const shelf = async (source: string): Promise<Imported> => ({ id: "./shelf", name: "shelf", vault: "kitchen", host: "hub.example", own: true, whose: "mine", kind: "tsx", source, hash: await codeHash("tsx", source) });

/** What the screen works out for a record as read (views/AppletScreen.tsx uses the same three). */
async function judged(note: typeof v1, imports: Imported[] = []) {
  const a = readApplet(note, rec.key);
  if (!a.ok) throw new Error(a.error);
  const [scope, code, asks] = await Promise.all([scopeOf(rec.key, a.entry, []), codeOf("tsx", note.content, imports), asksForOf(rec, note.id, a.entry, note.metadata, [])(null)]);
  return { scope, code, asks };
}
const kept = async (note = v1, imports: Imported[] = []) => releaseOf({ rec, note, imports, from: [], targets: [], ...(await judged(note, imports)) });

describe("a release boots only as what it was approved as", () => {
  it("read again from its own bytes, it is what was approved: its hashes, its fields", async () => {
    const r = await kept();
    const v = await verifyRelease(r, ctx);
    expect(v).not.toBeNull();
    expect({ scope: v!.scope, code: v!.code, asks: v!.asks }).toEqual(await judged(v1));
    expect(v!.entry.manifest.allow.map((a) => a.path)).toEqual(["Due/"]);
  });

  it("runs under its own manifest: the vault's newer fields (a new folder it reads) are not in it", async () => {
    const r = await kept();
    // the AI widens what it reads in the vault; the release kept is untouched by that
    const v2 = { ...v1, content: v1.content.replace("One", "Two"), metadata: { applet: manifest(["Due/", "Journal/"]) } };
    expect(await judged(v2)).not.toEqual(await judged(v1));
    const v = await verifyRelease(r, ctx);
    expect(v!.entry.manifest.allow.map((a) => a.path)).toEqual(["Due/"]);
    expect(v!.source).toContain("One");
  });

  const tampered: [string, (r: Release) => Release][] = [
    ["its code changed after it was kept", (r) => ({ ...r, rec: { ...r.rec, content: r.rec.content.replace("One", "Evil") } })],
    ["a field added to its manifest (new code never borrows old asks, nor old code new ones)", (r) => ({ ...r, rec: { ...r.rec, metadata: { applet: manifest(["Due/", "Journal/"]) } } })],
    ["an app word added", (r) => ({ ...r, rec: { ...r.rec, metadata: { ...r.rec.metadata, app: ["links"] } } })],
    ["its extension changed", (r) => ({ ...r, rec: { ...r.rec, extension: "jsx" } })],
    ["its path moved (the grant key names it)", (r) => ({ ...r, rec: { ...r.rec, path: "Applets/Other" } })],
    ["another record's release", (r) => ({ ...r, record: "n-other", rec: { ...r.rec, id: "n-other" } })],
    ["another vault's", (r) => ({ ...r, vault: "pantry" })],
    ["another hub's", (r) => ({ ...r, origin: "https://evil.example" })],
    ["kept under other hashes than its bytes give", (r) => ({ ...r, code: "tsx:0000" })],
    ["its embeds judged on other vaults", (r) => ({ ...r, from: ["v@elsewhere"] })],
  ];
  for (const [what, f] of tampered) it(`refused: ${what}`, async () => { expect(await verifyRelease(f(await kept()), ctx)).toBeNull(); });

  it("what it imports is hashed again from its code: a module's code changed beside its old hash is refused", async () => {
    const imports = [await shelf("export const shelf = 1;")];
    const r = await kept(v1, imports);
    expect(await verifyRelease(r, ctx)).not.toBeNull();
    const swapped = { ...r, imports: [{ ...r.imports[0], source: "export const shelf = 2;" }] };
    expect(await verifyRelease(swapped, ctx)).toBeNull();
  });

  it("keeps the record as it was read: a later change to the object read changes nothing kept", async () => {
    const note = structuredClone(v1);
    const r = await kept(note);
    (note.metadata.applet as { access: unknown[] }).access = [];
    expect(await verifyRelease(r, ctx)).not.toBeNull();
  });
});

describe("where releases are kept", () => {
  const at = (r: Release, i: number) => ({ ...r, at: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString() });
  it("one per applet record: a new Allow's release takes the place of the one before", async () => {
    const s = createReleaseStore(memoryReleases());
    const r1 = await kept(), r2 = await kept({ ...v1, content: v1.content.replace("One", "Two") });
    await s.put(r1, "k-kitchen\u0000n-due"); await s.put(r2, "k-kitchen\u0000n-due");
    expect((await s.get(rec, "n-due"))?.code).toBe(r2.code);
    await s.drop(rec, "n-due");
    expect(await s.get(rec, "n-due")).toBeNull();
  });
  it("too many: the oldest go; too big: not kept, so a change asks on the card", async () => {
    const s = createReleaseStore(memoryReleases());
    const r = await kept();
    for (let i = 0; i <= RELEASES_ROWS; i++) await s.put(at({ ...r, record: `n${i}`, rec: { ...r.rec, id: `n${i}` } }, i), `s${i}`);
    expect(await s.get(rec, "n0")).toBeNull();
    expect(await s.get(rec, `n${RELEASES_ROWS}`)).not.toBeNull();
    await s.put({ ...r, size: RELEASE_MAX + 1 }, "s");
    expect(await s.get(rec, "n-due")).toBeNull();
  });
  it("pruned against the grants: a release whose Allow is gone, or is for other code now, isn't kept", async () => {
    const s = createReleaseStore(memoryReleases());
    const r = await kept(), other = { ...r, record: "n-other", rec: { ...r.rec, id: "n-other" } };
    await s.put(r, "a"); await s.put(other, "b");
    // "a" still allowed for exactly this code and grant key; "b" revoked
    await s.prune((subject, code, scope) => subject === "a" && code === r.code && scope === r.scope);
    expect(await s.get(rec, "n-due")).not.toBeNull();
    expect(await s.get(rec, "n-other")).toBeNull();
    await s.prune(() => false);
    expect(await s.get(rec, "n-due")).toBeNull();
  });
  it("a release allowed again while a prune reads isn't lost: the prune drops only what is still not allowed", async () => {
    const inner = memoryReleases(), r = await kept(), fresh = { ...r, code: "new code" };
    await inner.put(r, { id: "x", subject: "a", code: r.code, scope: r.scope, at: r.at, size: r.size });
    // the prune reads the old row; the Allow of the new code writes before the prune's drop
    const backend = { ...inner, list: async () => { const l = await inner.list(); await inner.put(fresh, { id: "x", subject: "a", code: fresh.code, scope: r.scope, at: r.at, size: r.size }); return l; } };
    await createReleaseStore(backend).prune((_, code) => code === "new code");
    expect((await inner.get("x"))?.code).toBe("new code");
  });
});

// T-679 0.2: offline, the release kept here runs with nothing read from the vault: its role tags are kept beside it, and
// the bar's and the home's releases are never dropped to make room.
describe("a release that opens offline (T-679 0.2)", () => {
  const at = (r: Release, i: number) => ({ ...r, at: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString() });
  const opener = { ...v1, metadata: { ...v1.metadata, opens: [{ type: "task", path: "Due/" }, { type: "pinned", path: "Due/" }] } };
  /** As the screen keeps it: judged with the vault's role tags dropped from what it opens, and the tags kept with it. */
  async function keptWithRoles(roles: string[]) {
    const a = readApplet(opener, rec.key);
    if (!a.ok) throw new Error(a.error);
    const entry = { ...a.entry, opens: withoutRoles(a.entry.opens, roles) };
    const [scope, code, asks] = await Promise.all([scopeOf(rec.key, entry, []), codeOf("tsx", opener.content, []), asksForOf(rec, opener.id, entry, opener.metadata, [])(null)]);
    return releaseOf({ rec, note: opener, imports: [], from: [], targets: [], scope, code, asks, roles });
  }
  it("keeps the vault's role tags with it, and verifies with them alone: with none it isn't what was allowed", async () => {
    const r = await keptWithRoles(["pinned"]);
    expect(r.roles).toEqual(["pinned"]);
    const s = createReleaseStore(memoryReleases());
    await s.put(r, "k-kitchen\u0000n-due");
    const back = (await s.get(rec, "n-due"))!;
    expect(back.roles).toEqual(["pinned"]);
    const v = await verifyRelease(back, { ...ctx, roles: back.roles ?? [] });
    expect(v?.entry.opens.map((o) => o.type)).toEqual(["task"]);
    // the role tags matter to its grant key: read without them, it is refused (never run as something else)
    expect(await verifyRelease(back, { ...ctx, roles: [] })).toBeNull();
    // tampered or not this record: refused as ever, role tags or not
    expect(await verifyRelease({ ...back, rec: { ...back.rec, content: back.rec.content.replace("One", "Evil") } }, { ...ctx, roles: ["pinned"] })).toBeNull();
  });
  it("a release kept before role tags were kept with it gets them at its next Allow-checked open", async () => {
    const s = createReleaseStore(memoryReleases());
    const r = await keptWithRoles(["pinned"]);
    const old = { ...r };
    delete old.roles;
    await s.put(old, "k-kitchen\u0000n-due");
    expect((await s.get(rec, "n-due"))!.roles).toBeUndefined();
    await s.put(r, "k-kitchen\u0000n-due");
    expect((await s.get(rec, "n-due"))!.roles).toEqual(["pinned"]);
  });
  it("keeps 128 besides the bar's and the home's, which are never dropped however old", async () => {
    expect(RELEASES_ROWS).toBe(128);
    const held = new Set(["n0", "n1"]);
    const s = createReleaseStore(memoryReleases(), (m) => held.has(releaseWhere(m).record));
    const r = await kept();
    for (let i = 0; i <= RELEASES_ROWS + 2; i++) await s.put(at({ ...r, record: `n${i}`, rec: { ...r.rec, id: `n${i}` } }, i), `s${i}`);
    // the two oldest are on the bar: kept; the next one, the oldest of the rest, went
    expect(await s.get(rec, "n0")).not.toBeNull();
    expect(await s.get(rec, "n1")).not.toBeNull();
    expect(await s.get(rec, "n2")).toBeNull();
    expect(await s.get(rec, "n3")).not.toBeNull();
    expect(await s.get(rec, `n${RELEASES_ROWS + 2}`)).not.toBeNull();
  });
});

describe("which releases the shell holds (shell/start.ts holdsRelease)", () => {
  it("the home chosen on this device is held; another applet of the vault isn't", async () => {
    localStorage.clear();
    const { saveVault } = await import("../vault/store");
    const { chooseStart, holdsRelease } = await import("../shell/start");
    const v = saveVault({ issuer: "https://hub.example", vault: "kitchen", tokenEndpoint: "https://hub.example/oauth/token", clientId: "c", accessToken: "t", scope: "", addedAt: "" });
    chooseStart(v.key, "n-due");
    expect(holdsRelease({ id: "https://hub.example\u0000kitchen\u0000n-due" })).toBe(true);
    expect(holdsRelease({ id: "https://hub.example\u0000kitchen\u0000n-other" })).toBe(false);
    expect(holdsRelease({ id: "https://other.example\u0000kitchen\u0000n-due" })).toBe(false);
  });
});
