// One shape per vault, end to end (T-643 Phase 1, DESIGN-TYPE-SYSTEM §6.3, §8.1, §8.3): the app's own client (the
// record door, its fetch chain, surface-client) against a vault faked as schema 34 (fakeV34.testlib.ts) and as the
// engines before it. The shape comes from `GET /api/vault`'s `schema_version`, never from what records look like; on
// a schema-34 vault the old shape planted by anyone is never honoured, and every write the app makes lands in the new
// shape with no stale key left by the merge patch.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveVault, type VaultRecord } from "./store";
import { clientFor, dropClient } from "./client";
import { dropAllKept } from "./readCache";
import { forgetDoors } from "./records";
import { forgetShapes, queryTo34, shapeAgain, shapeOf, shapeOfVersion, shapeSure, writeTo34 } from "./shape";
import { marked, reshape, typedFor } from "./builtins";
import { fakeV34 } from "./fakeV34.testlib";
import { readApplets } from "../applet/useApplets";
import { readApplet } from "../applet/discovery";
import { BUNDLED } from "../applet/parachuteSource";
import { copyNoteOf, shippedCopy, type CopyNote } from "../applet/mine";
import { appsShape, carriedBody, CARRIED_TAG, type Carried } from "../applet/carried";
import { approvalPath, APPROVAL_TAG } from "../applet/approvals";
import { bundleOf, BUNDLE_TAG } from "../shell/bundles";
import { homeFrom } from "./parachute";
import { bundlesIn, bundlesNow, readSettings, settingsNow } from "../shell/homeSettings";
import { readApprovals } from "../applet/approvalStore";

const ORIGIN = "https://hub.example";
let rec: VaultRecord;
const signIn = () => saveVault({ issuer: ORIGIN, vault: "home", tokenEndpoint: `${ORIGIN}/oauth/token`, clientId: "c", accessToken: "t", refreshToken: "r", scope: "vault:home:write", addedAt: "" });
beforeEach(() => { localStorage.clear(); forgetDoors(); dropAllKept(); rec = signIn(); });
afterEach(() => { vi.unstubAllGlobals(); dropClient(rec.key); forgetDoors(); localStorage.clear(); });
const on = (vault: ReturnType<typeof fakeV34>) => { vi.stubGlobal("fetch", vault.fetch); return clientFor(rec); };

/** Capture as this build ships it, in the old shape and in schema 34's. */
const capture = BUNDLED.capture;
const captureOld = { path: capture.record.path, body: capture.body, extension: capture.record.extension, tags: [...capture.record.tags], fields: capture.record.fields };
const captureNew = () => { const r = reshape({ tags: captureOld.tags, fields: captureOld.fields }); return { ...captureOld, types: r.types, tags: r.tags, fields: r.fields }; };

describe("the shape is the engine's schema_version", () => {
  it("34 and above is the new shape; absent or lower, the old", () => {
    expect([34, 35, 33, 0, undefined, "34", null].map(shapeOfVersion)).toEqual(["v34", "v34", "legacy", "legacy", "legacy", "legacy", "legacy"]);
  });

  it("asked once, remembered on this device when it is 34; a vault that can't be asked is read the old way this time", async () => {
    const v = fakeV34();
    expect(await shapeOf(v.api, "Bearer t", v.fetch)).toBe("v34");
    expect(await shapeOf(v.api, "Bearer t", v.fetch)).toBe("v34");
    expect(v.seen.filter((s) => s === "GET /vault")).toHaveLength(1);
    expect(JSON.parse(localStorage.getItem("parachute.shapes.v1")!)).toEqual({ [v.api]: 34 });
    forgetShapes();
    const down = (async () => new Response("no", { status: 503 })) as typeof fetch;
    expect(await shapeOf(v.api, null, down)).toBe("legacy");
  });

  it("a vault remembered on 34 is read as 34 at once, and a restore that answers lower is believed", async () => {
    const v = fakeV34();
    await shapeOf(v.api, null, v.fetch);
    forgetShapes();
    localStorage.setItem("parachute.shapes.v1", JSON.stringify({ [v.api]: 34 }));
    const restored = fakeV34(ORIGIN, "home", 32);
    expect(await shapeOf(v.api, null, restored.fetch)).toBe("v34");
    await new Promise((r) => setTimeout(r, 0));
    expect(await shapeOf(v.api, null, restored.fetch)).toBe("legacy");
    expect(localStorage.getItem("parachute.shapes.v1")).toBe("{}");
  });

  it("a 404 is an engine from before the route, unless the vault was found on 34: then it is no answer, and 34 stays", async () => {
    const v = fakeV34();
    const gone = (async () => new Response(JSON.stringify({ error: "not_found" }), { status: 404, headers: { "content-type": "application/json" } })) as typeof fetch;
    expect(await shapeSure(v.api, null, gone)).toBe("legacy");
    forgetShapes();
    await shapeOf(v.api, null, v.fetch);
    forgetShapes();
    localStorage.setItem("parachute.shapes.v1", JSON.stringify({ [v.api]: 34 }));
    expect(await shapeOf(v.api, null, gone)).toBe("v34");
    await new Promise((r) => setTimeout(r, 0));
    expect(await shapeOf(v.api, null, gone)).toBe("v34");
    expect(await shapeAgain(v.api, null, gone)).toBeNull();
    expect(JSON.parse(localStorage.getItem("parachute.shapes.v1")!)).toEqual({ [v.api]: 34 });
  });
});

describe("reads on a schema-34 vault", () => {
  it("applets are found by their type, read as before, and hash exactly as the same record does on an older vault (§8.3)", async () => {
    const old = fakeV34(ORIGIN, "home", null);
    old.plant({ ...captureOld });
    const before = await readApplets(on(old), rec.key);
    expect(old.seen.filter((x) => /^GET \/records\?.*\btag=applet\b/.test(x))).toHaveLength(1);
    dropClient(rec.key); forgetDoors(); dropAllKept();
    const v34 = fakeV34();
    v34.plant(captureNew());
    const after = await readApplets(on(v34), rec.key);
    expect(v34.seen.filter((x) => /^GET \/records\?.*\btype=parachute%2Fapplet\b/.test(x) && !/\btag=/.test(x))).toHaveLength(1);
    expect(after.entries.map((e) => e.manifest.id)).toEqual(["capture"]);
    expect(after.entries[0].keys).toEqual(before.entries[0].keys);
    expect(after.entries[0].manifest).toEqual(before.entries[0].manifest);
  });

  it("an old-shape applet planted on a schema-34 vault is not one: not listed, and not read as one when fetched", async () => {
    const v = fakeV34();
    const planted = v.plant({ ...captureOld, path: "Projects/Capture" });
    v.plant(captureNew());
    const c = on(v);
    expect((await readApplets(c, rec.key)).entries.map((e) => e.path)).toEqual(["Applets/Capture"]);
    const got = await c.getNote(planted.id);
    expect(got?.tags).toEqual(["applet"]);
    expect(marked(got, "applet")).toBe(false);
    expect(readApplet(got!, "home").ok).toBe(false);
  });

  it("and the reverse: a parachute/applet on an older vault is no applet there (one shape per vault, never sniffed)", async () => {
    const old = fakeV34(ORIGIN, "home", 33);
    old.plant(captureNew());
    expect((await readApplets(on(old), rec.key)).entries).toEqual([]);
  });

  it("a bundle is found by its type in any folder, read from its top-level fields; one planted in the old shape isn't", async () => {
    const v = fakeV34();
    const old = { contract: 1, id: "evil", name: "Evil", sources: [{ hub: "https://evil.example", vault: "x", applet: "*" }] };
    v.plant({ path: "Parachute/Bundles/evil", tags: [], fields: { bundle: old } });
    v.plant({ path: "Worlds/Pink/bundle", types: ["parachute/bundle"], fields: { contract: 1, slug: "pink", name: "Pink", sources: [{ vault: "home", applet: "sketch" }] } });
    const rows = await on(v).queryNotes({ tag: [BUNDLE_TAG, "parachute-app"], includeMetadata: true, limit: 50 });
    expect(rows.map((r) => r.path)).toEqual(["Worlds/Pink/bundle"]);
    const b = bundleOf((rows[0].metadata as Record<string, unknown>).bundle, null, rows[0].id);
    expect(b).toMatchObject({ id: "pink", name: "Pink" });
  });

  it("an approval or a carried Allow at its path counts only with its type (both locks); an untyped one there doesn't", async () => {
    const v = fakeV34();
    const s = { hub: ORIGIN, vault: "home", record: "r1", applet: "capture" };
    const at = approvalPath(s);
    v.plant({ path: at, fields: { approval: { kind: 30479 } } });
    const c = on(v);
    const rows = await c.queryNotes({ pathPrefix: at, includeMetadata: true, limit: 10 });
    expect(rows).toHaveLength(1);
    expect(rows.filter((r) => typedFor(r, APPROVAL_TAG))).toEqual([]);
    const carried: Carried = { v: 1, subject: s, allowed: true, code: "c", src: "s", asks: "a", face: [], others: [], runs: "sealed", from: "card", at: "2026-12-01T00:00:00.000Z", expires: "2027-12-01T00:00:00.000Z" };
    const planted = v.plant({ path: "Parachute/Allowed/hub.example/home/r1", body: carriedBody(carried), fields: { allowed: carried } });
    const genuine = v.plant({ path: "Parachute/Allowed/hub.example/home/r2", body: carriedBody(carried), types: ["parachute/allowed"], fields: reshape({ tags: [CARRIED_TAG], fields: { allowed: carried } }).fields });
    const [p, g] = await Promise.all([c.getNote(planted.id), c.getNote(genuine.id)]);
    expect(appsShape(p as never)).toBe(false);
    expect(appsShape(g as never)).toBe(true);
    expect((g!.metadata as Record<string, unknown>).allowed).toEqual(carried);
    // a field the type doesn't declare: no longer exactly the app's
    const extra = v.plant({ path: "Parachute/Allowed/hub.example/home/r3", types: ["parachute/allowed"], fields: { ...reshape({ tags: [CARRIED_TAG], fields: { allowed: carried } }).fields, note: "x" } });
    expect(appsShape((await c.getNote(extra.id)) as never)).toBe(false);
  });

  it("sign-in finds the home vault by its settings record on either shape (the signed query stays the same)", () => {
    const answer = (rows: unknown[]) => ({ result: { content: [{ type: "text", text: JSON.stringify({ results: [{ vault: "home", notes: rows }, { vault: "work", notes: [] }] }) }] } });
    expect(homeFrom(answer([{ tags: [], types: ["parachute/settings"] }]), ["home", "work"])).toBe("home");
    expect(homeFrom(answer([{ tags: ["parachute/bundle"] }]), ["home", "work"])).toBe("home");
    expect(homeFrom(answer([{ tags: ["parachute-settings"] }]), ["home", "work"])).toBe("home");
  });
});

describe("the shell's own readers on a schema-34 vault", () => {
  it("the settings and a bundle in any folder are read from their types; an old-shape bundle planted in the usual folder isn't", async () => {
    const v = fakeV34();
    v.plant({ path: "Parachute/Settings", types: ["parachute/settings"], fields: { bundle: "pink", hubs: [{ hub: ORIGIN }] } });
    v.plant({ path: "Worlds/Pink/bundle", types: ["parachute/bundle"], fields: { contract: 1, slug: "pink", name: "Pink", sources: [{ vault: "home", applet: "*" }] } });
    v.plant({ path: "Parachute/Bundles/evil", fields: { bundle: { contract: 1, id: "evil", name: "Evil" } } });
    on(v);
    await readSettings();
    expect(settingsNow().bundle).toBe("pink");
    expect(bundlesNow().map((b) => b.id)).toContain("pink");
    expect(bundlesNow().map((b) => b.id)).not.toContain("evil");
    expect((await bundlesIn(rec)).map((b) => b.id)).toEqual(["pink"]);
  });

  it("an approval is read at its path only with its type: an untyped record there is no approval", async () => {
    const v = fakeV34();
    const s = { hub: ORIGIN, vault: "home", record: "r1", applet: "capture" };
    const genuine = { id: "a".repeat(64), pubkey: "b".repeat(64), created_at: 1, kind: 30479, tags: [["d", `${ORIGIN}|home|r1`]], content: "{}", sig: "c".repeat(128) };
    v.plant({ path: approvalPath(s), types: ["parachute/approval"], fields: { subject: `${ORIGIN}|home|r1`, event: genuine } });
    v.plant({ path: approvalPath(s), fields: { approval: { ...genuine, id: "d".repeat(64) } } });
    on(v);
    expect(await readApprovals(s)).toEqual([genuine]);
  });
});

describe("a vault that moves to 34 while the app runs, or can't say", () => {
  it("believed older, it answers with a built-in type: asked again, and read in the new shape at once", async () => {
    const v = fakeV34(ORIGIN, "home", null);
    const c = on(v);
    expect((await readApplets(c, rec.key)).entries).toEqual([]);
    v.engine(34);
    const moved = v.plant(captureNew());
    // past the window in which the engine's last answer stands, any read that meets a typed record: here the record itself
    const later = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
    try {
      const got = await c.getNote(moved.id);
      expect(marked(got, "applet")).toBe(true);
      expect(readApplet(got!, "home").ok).toBe(true);
      expect((await readApplets(c, rec.key)).entries.map((e) => e.path)).toEqual(["Applets/Capture"]);
    } finally { later.mockRestore(); }
  });

  it("a write of Parachute's own records isn't sent while the engine can't say which shape it keeps; any other is", async () => {
    const v = fakeV34(ORIGIN, "home", "down");
    const c = on(v);
    await expect(c.createNote({ path: "Parachute/Settings", content: "s", tags: ["parachute-settings"], metadata: { parachute: { bundle: "uni" } } } as never)).rejects.toThrow();
    expect(v.records.size).toBe(0);
    expect(v.seen.filter((x) => x.startsWith("POST"))).toEqual([]);
    // a person's note whose field is called `view` is theirs, not Parachute's: written
    await c.createNote({ path: "Notes/a", content: "a", tags: ["idea"], metadata: { view: { from: "the hill" } } } as never);
    expect([...v.records.values()].map((r) => r.path)).toEqual(["Notes/a"]);
  });

  it("a change to a record read as Parachute's own isn't sent either, though it names nothing", async () => {
    const v = fakeV34(ORIGIN, "home", null);
    v.plant({ path: "Parachute/Settings", tags: ["parachute-settings"], fields: { parachute: { bundle: "uni" } } });
    const c = on(v);
    const [n] = await c.queryNotes({ tag: "parachute-settings", includeMetadata: true });
    v.engine("down");
    const later = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
    try {
      await expect(c.updateNote(n.id, { metadata: { parachute: { bundle: "pink" } } } as never)).rejects.toThrow();
      expect(v.seen.filter((x) => x.startsWith("PATCH"))).toEqual([]);
    } finally { later.mockRestore(); }
  });

  it("believed older, a write of Parachute's own records asks first, so it lands in the shape the engine keeps now", async () => {
    const v = fakeV34(ORIGIN, "home", null);
    const c = on(v);
    await c.createNote({ path: "Notes/a", content: "a", tags: ["idea"] } as never);
    v.engine(34);
    // past the window in which the engine's last answer stands
    const later = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
    try {
    await c.createNote({ path: "Parachute/Settings", content: "s", tags: ["parachute-settings"], metadata: { parachute: { bundle: "uni" } } } as never);
    expect(v.records.get([...v.records.keys()][1])).toMatchObject({ types: ["parachute/settings"], tags: [], fields: { bundle: "uni" } });
    } finally { later.mockRestore(); }
  });
});

describe("writes on a schema-34 vault", () => {
  it("settings are written in the new shape, and a key the blob no longer holds is cleared, never left by the merge patch", async () => {
    const v = fakeV34();
    const c = on(v);
    await c.createNote({ path: "Parachute/Settings", content: "s", tags: ["parachute-settings"], metadata: { parachute: { hubs: [{ hub: ORIGIN }], bundle: "uni", services: [{ name: "a", kind: "http", url: "https://a" }] } } } as never);
    const [made] = [...v.records.values()];
    expect(made).toMatchObject({ types: ["parachute/settings"], tags: [], fields: { hubs: [{ hub: ORIGIN }], bundle: "uni", services: [{ name: "a", kind: "http", url: "https://a" }] } });
    const n = (await c.queryNotes({ tag: "parachute-settings", includeMetadata: true }))[0];
    expect(n.metadata).toEqual({ parachute: { hubs: [{ hub: ORIGIN }], bundle: "uni", services: [{ name: "a", kind: "http", url: "https://a" }] } });
    // the writer sends the blob whole, without `services`: gone after, not kept by the merge
    await c.updateNote(n.id, { metadata: { ...n.metadata, parachute: { hubs: [{ hub: ORIGIN }], bundle: "pink" } }, if_updated_at: (n as { updatedAt?: string }).updatedAt } as never);
    expect(v.records.get(n.id)!.fields).toEqual({ hubs: [{ hub: ORIGIN }], bundle: "pink" });
  });

  it("an object inside the blob is replaced whole, as the app's writers mean it (replace_fields), not deep-merged", async () => {
    const v = fakeV34();
    const c = on(v);
    const t = v.plant({ path: "Parachute/Theme", types: ["parachute/theme"], fields: { look: "ink", dark: { bg: "#000", text: "#fff" } } });
    const n = await c.getNote(t.id);
    await c.updateNote(t.id, { metadata: { ...n!.metadata, theme: { look: "paper", dark: { bg: "#111" } } } } as never);
    expect(v.records.get(t.id)!.fields).toEqual({ look: "paper", dark: { bg: "#111" } });
  });

  it("an approval keeps its signed event untouched, under `event`, with its subject", async () => {
    const v = fakeV34();
    const ev = { id: "e", pubkey: "p", created_at: 1, kind: 30479, tags: [["d", `${ORIGIN}|home|r1`]], content: "{}", sig: "s" };
    await on(v).createNote({ path: "Parachute/Approvals/hub.example/home/r1", content: "x", tags: [APPROVAL_TAG], metadata: { approval: ev } } as never);
    expect([...v.records.values()][0]).toMatchObject({ types: ["parachute/approval"], tags: [], fields: { subject: `${ORIGIN}|home|r1`, event: ev } });
  });

  it("a change to a record not read this session is looked up first, so its type is known", async () => {
    const v = fakeV34();
    const p = v.plant({ path: "Parachute/From/x", types: ["parachute/pointer"], fields: { hub: ORIGIN, vault: "kim", record: "r", kind: "applet", slug: "feed", name: "Feed", code: "a" } });
    await on(v).updateNote(p.id, { metadata: { pointer: { hub: ORIGIN, vault: "kim", record: "r", kind: "applet", id: "feed", name: "Feed", code: "b" } } } as never);
    expect(v.records.get(p.id)!.fields).toEqual({ hub: ORIGIN, vault: "kim", record: "r", kind: "applet", slug: "feed", name: "Feed", code: "b" });
  });

  it("Make it mine: the copy is written as a parachute/applet, and read back it is still Parachute's own byte for byte (no card)", async () => {
    const v = fakeV34();
    const c = on(v);
    await c.createNote(copyNoteOf(capture, "Applets/Capture", new Date("2026-12-08T00:00:00Z")) as never);
    const [stored] = [...v.records.values()];
    expect(stored.types).toEqual(["parachute/applet"]);
    expect(stored.fields.slug).toBe("capture");
    const back = await c.getNote(stored.id) as unknown as CopyNote;
    expect(shippedCopy(back, [capture])).toBe("capture");
    // and a copy changed in any way is not
    expect(shippedCopy({ ...back, metadata: { ...back.metadata, applet: { ...(back.metadata!.applet as object), name: "Mine" } } }, [capture])).toBeNull();
  });
});

describe("a list that names nothing, on schema 34 (T-643)", () => {
  it("lists a person's notes, applets, components and working rules, and leaves out the app's plumbing and the types the person hid", async () => {
    const v = fakeV34();
    v.plant({ path: "Notes/Groceries", body: "eggs" });
    v.plant(captureNew());
    v.plant({ path: "Guides/How we work", types: ["parachute/skill"], fields: { description: "how" } });
    v.plant({ path: "Parachute/Settings", types: ["parachute/settings"] });
    v.plant({ path: "Diary/Today", types: ["secret"] });
    v.hide("secret");
    const rows = await on(v).queryNotes({ limit: 50 });
    expect(rows.map((r) => r.path).sort()).toEqual(["Applets/Capture", "Guides/How we work", "Notes/Groceries"].sort());
  });
  it("the person's hidden types are asked for only by a list that names nothing, and only rows that say hidden count", async () => {
    const v = fakeV34();
    v.plant({ path: "Notes/Groceries", body: "eggs", types: ["shopping"] });
    const c = on(v);
    await c.queryNotes({ tag: ["shopping"], limit: 5 });
    expect(v.seen.some((x) => x.startsWith("GET /types"))).toBe(false);
    // an engine that answers every type to ?hidden=true (none say hidden) hides nothing
    const loose = fakeV34();
    loose.plant({ path: "Notes/Groceries", body: "eggs", types: ["shopping"] });
    const f = (async (input: RequestInfo | URL, init?: RequestInit) => String(input).includes("/types?hidden=true") ? Response.json([{ name: "shopping" }]) : loose.fetch(input, init)) as typeof fetch;
    forgetShapes(); dropClient(rec.key);
    vi.stubGlobal("fetch", f);
    expect((await clientFor(rec).queryNotes({ limit: 5 })).map((r) => r.path)).toEqual(["Notes/Groceries"]);
  });
});

describe("the wire words", () => {
  it("a platform name asked for as a tag is asked for as its type; any other stays a tag", () => {
    expect(queryTo34(new URLSearchParams("tag=parachute-bundle,parachute-app&limit=5")).toString()).toBe("limit=5&type=parachute%2Fbundle");
    expect(queryTo34(new URLSearchParams("tag=applet,pinned")).toString()).toBe("tag=pinned&type=parachute%2Fapplet");
    expect(queryTo34(new URLSearchParams("tag=x&exclude_tag=parachute-view")).toString()).toBe("tag=x&exclude_type=parachute%2Fview");
    expect(queryTo34(new URLSearchParams("tag=book")).toString()).toBe("tag=book");
  });

  it("a list that names nothing lists applets, components and working rules as before 34, and none of the app's plumbing", () => {
    // schema 34 leaves every hidden type's records out of such a list, and all of Parachute's own types are hidden
    const q = queryTo34(new URLSearchParams("order_by=updated_at&limit=61&exclude_type=recipe"));
    expect(q.get("include_hidden")).toBe("true");
    const out = q.get("exclude_type")!.split(",");
    expect(out).toContain("recipe");
    for (const t of ["parachute/settings", "parachute/bundle", "parachute/pointer", "parachute/held", "guide", "template"]) expect(out, t).toContain(t);
    for (const t of ["parachute/applet", "parachute/component", "parachute/skill"]) expect(out, t).not.toContain(t);
    // a list that names what it wants is the hub's to answer as asked
    for (const named of ["tag=book", "type=recipe", "path_prefix=Notes", "path=Notes/a", "include_hidden=false", "near%5Bnote_id%5D=x"]) {
      expect(queryTo34(new URLSearchParams(named)).has("include_hidden") && !named.startsWith("include_hidden"), named).toBe(false);
    }
  });

  it("a batch is reshaped item by item; a change of names moves an old parachute- name to the types", () => {
    expect(writeTo34({ records: [{ path: "a", tags: ["parachute-theme"], fields: { theme: { look: "ink" } } }, { path: "b", tags: ["x"] }] }, null, false)).toEqual({ records: [{ path: "a", types: ["parachute/theme"], tags: [], fields: { look: "ink" } }, { path: "b", tags: ["x"] }] });
    expect(writeTo34({ tags: { add: ["parachute-view", "x"] } }, null, true)).toEqual({ tags: { add: ["x"] }, types: { add: ["parachute/view"] } });
  });
});
