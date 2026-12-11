// What must survive a vault's move to schema 34 (T-643, DESIGN-TYPE-SYSTEM §8.3), on the real applets this app ships:
// read through the same door the app reads a vault through (vault/records.ts answerOut, vault/shape.ts answerFrom34)
// from the old shape and from the new, each one's signed approval hash (`asksHash`), its device grant key (`grantKey`)
// and its code hash are the same bytes, so no approval, Allow or grant made before the move asks again after it. A
// release kept on the device, the carried Allow and the "Make it mine" comparison hold across the two shapes too.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { asksForOf, codeOf, releaseOf, scopeOf, verifyRelease } from "./approvedStore";
import { readApplet } from "./discovery";
import { asksHash, type Subject } from "./approvals";
import { grantKey, grantOf } from "./grant";
import { appsShape, carriedBody, CARRIED_TAG, trustedRow, type Carried } from "./carried";
import { BUNDLED } from "./parachuteSource";
import { copyNoteOf, shippedCopy, type CopyNote } from "./mine";
import { answerOut } from "../vault/records";
import { answerFrom34 } from "../vault/shape";
import { reshape, typedOf, unshape } from "../vault/builtins";
import type { VaultRecord } from "../vault/store";

const rec = { key: "k-home", issuer: "https://hub.example", vault: "home", tokenEndpoint: "", clientId: "", accessToken: "", scope: "", addedAt: "" } as VaultRecord;
type Shipped = { path: string; extension: string; types?: string[]; tags?: string[]; fields: Record<string, unknown> };
const NAMES = ["capture", "vault", "parts", "starter"] as const;
const shipped = (name: string) => JSON.parse(readFileSync(join(process.cwd(), "applets", `${name}.json`), "utf8")) as Shipped;
const body = (name: string) => readFileSync(join(process.cwd(), "applets", `${name}.tsx`), "utf8");
/** Normalize a shipped record to its old (pre-34) shape regardless of whether its .json uses schema 34 or legacy shape. */
const asOld = (s: Shipped) => (Array.isArray(s.types) && typedOf(s.types)
  ? unshape({ types: s.types, tags: s.tags ?? [], fields: s.fields })
  : { types: [] as string[], tags: s.tags ?? [], fields: s.fields });

/** The record as the hub's record door answers it, read by the app: from an older vault, and from a schema-34 one. */
const wire = (s: Shipped, code: string) => ({ id: "rec-1", path: s.path, extension: s.extension, body: code, updated_at: "2026-12-01T00:00:00Z" });
const readOld = (s: Shipped, code: string) => {
  const o = asOld(s);
  return answerOut({ ...wire(s, code), tags: o.tags, types: [], fields: o.fields }) as Record<string, unknown>;
};
const readNew = (s: Shipped, code: string) => {
  const r = reshape({ types: s.types, tags: s.tags, fields: s.fields });
  return answerOut(answerFrom34({ ...wire(s, code), tags: r.tags, types: r.types, fields: r.fields })) as Record<string, unknown>;
};

/** Everything a device hashes for an applet as read: the screen's own three, and the approval's and grant's raw hashes. */
async function hashes(note: Record<string, unknown>) {
  const a = readApplet(note as never, rec.key);
  if (!a.ok) throw new Error(a.error);
  const subject: Subject = { hub: "https://hub.example", vault: "home", record: "rec-1", applet: a.entry.manifest.id };
  const fields = note.metadata as Record<string, unknown>;
  return {
    entry: a.entry,
    scope: await scopeOf(rec.key, a.entry, []),
    code: await codeOf("tsx", String(note.content), []),
    asks: await asksForOf(rec, "rec-1", a.entry, fields, [])(null),
    approval: await asksHash(subject, a.entry.path, fields, { opens: a.entry.opens.map((o) => ({ type: o.type, path: o.path, screen: o.screen ?? null })) }),
    grant: await grantKey(grantOf(a.entry.manifest, rec.key, a.entry.opens, a.entry.app, a.entry.services, a.entry.signals, a.entry.settings, a.entry.techne, !!a.entry.pickOne), a.entry.path),
  };
}

describe("approvals and device grants survive the move, byte for byte (§8.3)", () => {
  for (const name of NAMES) {
    it(`${name}: the same approval hash, grant key and code hash from the old shape and from schema 34's`, async () => {
      const s = shipped(name), code = body(name);
      const [before, after] = await Promise.all([hashes(readOld(s, code)), hashes(readNew(s, code))]);
      expect(after.approval).toBe(before.approval);
      expect(after.grant).toBe(before.grant);
      expect(after.asks).toBe(before.asks);
      expect(after.scope).toBe(before.scope);
      expect(after.code).toBe(before.code);
      expect(after.entry.manifest).toEqual(before.entry.manifest);
      // and what was hashed is the very object the old record held
      expect((readNew(s, code).metadata as Record<string, unknown>).applet).toEqual(asOld(s).fields.applet);
    });
  }
});

describe("a release kept on the device still boots after its vault moved", () => {
  it("kept from an old-shape read, verified against what the app now reads from schema 34, and kept in either shape", async () => {
    const s = shipped("capture"), code = body("capture");
    const oldNote = readOld(s, code), newNote = readNew(s, code);
    const h = await hashes(oldNote);
    const release = releaseOf({ rec, note: oldNote as never, imports: [], from: [], targets: [], scope: h.scope, code: h.code, asks: h.asks });
    const ctx = { rec, recordId: "rec-1", theirs: false, isHub: () => false, roles: [] as string[] };
    const v = await verifyRelease(release, ctx);
    expect(v && { scope: v.scope, code: v.code, asks: v.asks }).toEqual({ scope: (await hashes(newNote)).scope, code: (await hashes(newNote)).code, asks: (await hashes(newNote)).asks });
    // a release a later build keeps in the new shape (its type, its fields at the top level) is read the same
    const r = reshape({ tags: release.rec.tags, fields: release.rec.metadata });
    const flat = { ...release, rec: { ...release.rec, tags: r.tags, types: r.types, metadata: r.fields } };
    expect(await verifyRelease(flat as never, ctx)).toMatchObject({ scope: v!.scope, code: v!.code, asks: v!.asks });
  });
});

describe("a carried Allow is still trusted after the move", () => {
  const subject = { hub: "https://hub.example", vault: "home", record: "rec-1", applet: "capture" };
  const c: Carried = { v: 1, subject, allowed: true, code: "c", src: "s", asks: "a", face: ["Read Inbox/"], others: [], runs: "approved-code", from: "card", at: "2026-12-01T00:00:00.000Z", expires: "2027-12-01T00:00:00.000Z" };
  const path = "Parachute/Allowed/hub.example/home/rec-1";
  const stamp = { lastUpdatedBy: "acct", lastUpdatedVia: "app-1" };
  const o = { cloud: true, subject, account: "acct", writers: [{ via: "app-1", name: "Parachute", kind: "person" }] };
  it("written by the app in the old shape, and moved to schema 34 by the migration (below the door: the same stamp)", () => {
    const old = { ...(answerOut({ id: "a1", path, body: carriedBody(c), tags: [CARRIED_TAG], types: [], fields: { allowed: c } }) as object), ...stamp };
    const moved = reshape({ tags: [CARRIED_TAG], fields: { allowed: c } });
    // §4.3: its subject is one string, so the engine's schema check takes it
    expect(moved.fields.subject).toBe("https://hub.example|home|rec-1|capture");
    const now = { ...(answerOut(answerFrom34({ id: "a1", path, body: carriedBody(c), tags: moved.tags, types: moved.types, fields: moved.fields })) as object), ...stamp };
    expect(trustedRow([old as never], o)).toEqual({ ok: true, carried: c });
    expect(trustedRow([now as never], o)).toEqual({ ok: true, carried: c });
  });
  it("on schema 34, a record dressed in the old shape at its path is not the app's", () => {
    const planted = { ...(answerOut(answerFrom34({ id: "a1", path, body: carriedBody(c), tags: [], types: [], fields: { allowed: c } })) as object), ...stamp };
    expect(appsShape(planted as never)).toBe(false);
    expect(trustedRow([planted as never], o)).toEqual({ ok: false, why: "it holds more than the app writes" });
  });
});

describe("Make it mine: a copy made before the move still runs as Parachute's own after it", () => {
  const capture = BUNDLED.capture;
  const at = new Date("2026-11-30T00:00:00Z");
  const asStored = (shape: "old" | "new") => {
    const n = copyNoteOf(capture, "Applets/Capture", at);
    const r = shape === "old" ? { tags: n.tags, types: [] as string[], fields: n.metadata } : reshape({ tags: n.tags, fields: n.metadata });
    const row = { id: "c1", path: n.path, body: n.content, extension: n.extension, tags: r.tags, types: r.types, fields: r.fields };
    return answerOut(shape === "old" ? row : answerFrom34(row)) as unknown as CopyNote;
  };
  it("old copy against this build's record, new copy against it, and against an update a publisher serves in either shape", () => {
    expect(shippedCopy(asStored("old"), [capture])).toBe("capture");
    expect(shippedCopy(asStored("new"), [capture])).toBe("capture");
    const r = reshape({ tags: capture.record.tags, fields: capture.record.fields });
    const update = { ...capture, from: "update" as const, record: { ...capture.record, tags: r.tags, types: r.types, fields: r.fields } };
    expect(shippedCopy(asStored("old"), [update as never])).toBe("capture");
    expect(shippedCopy(asStored("new"), [update as never])).toBe("capture");
  });
  it("a copy changed in either shape is not (its card asks)", () => {
    const changed = asStored("new");
    const m = changed.metadata as Record<string, unknown>;
    expect(shippedCopy({ ...changed, metadata: { ...m, applet: { ...(m.applet as object), note: "mine now" } } }, [capture])).toBeNull();
    expect(shippedCopy({ ...changed, tags: [...(changed.tags ?? []), "pinned"] }, [capture])).toBeNull();
    // unshape is what the reader sees; the round trip it rests on is exact for this record
    expect(unshape(reshape({ tags: capture.record.tags, fields: capture.record.fields })).fields).toEqual(capture.record.fields);
  });
});
