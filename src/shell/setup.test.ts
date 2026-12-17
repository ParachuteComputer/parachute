// The setup record (T-734), end to end through the app's own client against a faked hub (vault/fakeV34.testlib.ts):
// read under its three names (Parachute/Setups, Parachute/Bundles, Parachute/Apps), written in place under the names
// it has, made new as `parachute/setup` on a core that declares it and as `parachute/bundle` on one that refuses it,
// written by itself as soon as the main vault can take it (and never in a vault that can't, while showing what a new
// person sees, or when one is there), and its bar's groups changed by the bar's own taps.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveVault, type VaultRecord } from "../vault/store";
import { dropClient } from "../vault/client";
import { dropAllKept } from "../vault/readCache";
import { forgetDoors } from "../vault/records";
import { forgetShapes } from "../vault/shape";
import { fakeV34 } from "../vault/fakeV34.testlib";
import { addToGroup, bundlesNow, copyBundle, createGroup, forgetMaterialized, groupWith, materializeSetup, moveGroup, moveGroupMember, moveSpot, openBundleNow, readSettings, removeFromGroup, renameGroup, resolvedGroupsNow, setNewPersonView, settingsNow, takeOut, ungroup, barNow, pinApplet, itemKey } from "./homeSettings";
import { clearWriteAsk, pendingWriteAsk } from "../vault/writeAsk";
import { APPLET_GROUPS_LEVEL } from "../applet/level";
import { newerBundle } from "./bundles";
import { reshape } from "../vault/builtins";
import { forgetApplets, refreshApplets } from "../applet/useApplets";
import { BUNDLED } from "../applet/parachuteSource";

const ORIGIN = "https://hub.example";
let rec: VaultRecord;
const signIn = (scope = "vault:home:write") => saveVault({ issuer: ORIGIN, vault: "home", tokenEndpoint: `${ORIGIN}/oauth/token`, clientId: "c", accessToken: "t", refreshToken: "r", scope, addedAt: "" });
beforeEach(() => { localStorage.clear(); forgetDoors(); forgetShapes(); dropAllKept(); forgetMaterialized(); clearWriteAsk(); });
afterEach(() => { vi.unstubAllGlobals(); if (rec) { dropClient(rec.key); forgetApplets(rec.key); } forgetDoors(); forgetShapes(); localStorage.clear(); });
const on = (v: ReturnType<typeof fakeV34>, scope?: string) => { vi.stubGlobal("fetch", v.fetch); rec = signIn(scope); return v; };
const setups = (v: ReturnType<typeof fakeV34>) => [...v.records.values()].filter((r) => r.types.some((t) => t === "parachute/setup" || t === "parachute/bundle") || r.tags.some((t) => /^parachute-(setup|bundle|app)$/.test(t)));
const writes = (v: ReturnType<typeof fakeV34>) => v.seen.filter((x) => /^(POST|PATCH|PUT|DELETE) /.test(x));

describe("reading setups under their three names", () => {
  it("an older vault (before schema 34): Parachute/Setups, Parachute/Bundles and Parachute/Apps are all read, the newest name winning an id", async () => {
    const v = on(fakeV34(ORIGIN, "home", null, { oldShape: true }));
    v.plant({ path: "Parachute/Setups/work", tags: ["parachute-setup"], fields: { setup: { contract: 1, id: "work", name: "Work (setup)", sources: [{ vault: "home", applet: "*" }] } } });
    v.plant({ path: "Parachute/Bundles/work", tags: ["parachute-bundle"], fields: { bundle: { contract: 1, id: "work", name: "Work (bundle)" } } });
    v.plant({ path: "Parachute/Bundles/lab", tags: ["parachute-bundle"], fields: { bundle: { contract: 1, id: "lab", name: "Lab" } } });
    v.plant({ path: "Parachute/Apps/old", tags: ["parachute-app"], fields: { app: { contract: 1, id: "old", name: "Old" } } });
    // a record under the newest tag but in another folder isn't one (its id is the last part of its path)
    v.plant({ path: "Elsewhere/evil", tags: ["parachute-setup"], fields: { setup: { contract: 1, id: "evil", name: "Evil" } } });
    await readSettings();
    const names = Object.fromEntries(bundlesNow().filter((b) => b.noteId).map((b) => [b.id, b.name]));
    expect(names).toEqual({ work: "Work (setup)", lab: "Lab", old: "Old" });
  });

  it("a core that refuses to be asked for parachute/setup (422) holds none: the rest is read, and the read is whole", async () => {
    const v = on(fakeV34(ORIGIN, "home", 34, { unknown: ["parachute/setup"] }));
    v.plant({ path: "Parachute/Bundles/lab", types: ["parachute/bundle"], fields: { contract: 1, slug: "lab", name: "Lab" } });
    await readSettings();
    expect(bundlesNow().find((b) => b.id === "lab")?.noteId).toBeTruthy();
    // it had one already, so nothing was written by itself
    expect(writes(v)).toEqual([]);
  });

  it("the settings note's choice: `setup` while the older names agree; one an older build changed since wins", async () => {
    const { settingsFrom } = await import("./homeSettings");
    const choice = (p: Record<string, string>) => settingsFrom({ parachute: p }).bundle;
    expect(choice({ setup: "work", bundle: "work", app: "work" })).toBe("work");
    expect(choice({ setup: "work" })).toBe("work");
    // a build from 11-20 to T-734 chose lab (it writes `bundle` and `app`); one from before 11-20 chose old (`app` only)
    expect(choice({ setup: "work", bundle: "lab", app: "lab" })).toBe("lab");
    expect(choice({ setup: "work", bundle: "work", app: "old" })).toBe("old");
    expect(choice({ bundle: "lab" })).toBe("lab");
  });
});

describe("writing a setup record", () => {
  const pinVault = async () => {
    await readSettings();
    await pinApplet(rec.key, "vault", true).catch(() => undefined);
  };

  it("on a core that declares parachute/setup: a new record is Parachute/Setups/<id>, typed parachute/setup, with a plain body", async () => {
    const v = on(fakeV34(ORIGIN, "home", 34));
    expect(await materializeSetup(rec)).toBe(true);
    const [r] = setups(v);
    expect(r.path).toBe("Parachute/Setups/start");
    expect(r.types).toEqual(["parachute/setup"]);
    expect(r.fields.slug).toBe("start");
    expect(r.body).toMatch(/^# Your setup\n\nThis is how Parachute is arranged for you\. You or your AI can change it here; nothing in this note runs code\.\n\n- On your bar: Vault\n- Opens on: Vault\n- Look: yours, in \[\[Parachute\/Theme\]\]\n- Applet settings: none yet\n$/);
    await readSettings();
    expect(openBundleNow().noteId).toBe(r.id);
  });

  it("on a core from before parachute/setup: written as parachute/bundle at Parachute/Bundles/<id>, and it never fails", async () => {
    const v = on(fakeV34(ORIGIN, "home", 34, { unknown: ["parachute/setup"] }));
    expect(await materializeSetup(rec)).toBe(true);
    const all = setups(v);
    expect(all.map((r) => [r.path, r.types])).toEqual([["Parachute/Bundles/start", ["parachute/bundle"]]]);
    await readSettings();
    expect(openBundleNow().noteId).toBe(all[0].id);
  });

  it("on a vault before schema 34: the newest tag, folder and field (`parachute-setup`, `fields.setup`)", async () => {
    const v = on(fakeV34(ORIGIN, "home", null, { oldShape: true }));
    expect(await materializeSetup(rec)).toBe(true);
    const [r] = setups(v);
    expect([r.path, r.tags, Object.keys(r.fields)]).toEqual(["Parachute/Setups/start", ["parachute-setup"], ["setup"]]);
  });

  it("a record under an older name is changed in place, under its names: never moved, never a second record", async () => {
    const v = on(fakeV34(ORIGIN, "home", null, { oldShape: true }));
    const was = v.plant({ path: "Parachute/Bundles/start", tags: ["parachute-bundle"], body: "My own words about my bar.", fields: { bundle: { contract: 1, id: "start", name: "Start", bar: [{ screen: "home" }] } } });
    await pinVault();
    await readSettings();
    const all = setups(v);
    expect(all.map((r) => r.id)).toEqual([was.id]);
    expect(all[0].path).toBe("Parachute/Bundles/start");
    expect(Object.keys(all[0].fields)).toEqual(["bundle"]);
    // the person's own words in its body are theirs
    expect(all[0].body).toBe("My own words about my bar.");
  });

  it("on schema 34 (whose lists leave bodies out) the person's or their AI's own words are kept; the app's own wording is kept current", async () => {
    const v = on(fakeV34(ORIGIN, "home", 34));
    const r = reshape({ tags: [...BUNDLED.capture.record.tags], fields: BUNDLED.capture.record.fields });
    const app = v.plant({ path: "Applets/Capture", body: BUNDLED.capture.body, extension: BUNDLED.capture.record.extension, types: r.types, tags: r.tags, fields: { ...r.fields, slug: "capture" } });
    const theirs = "# Your setup\n\nMy AI keeps this one: Capture stays first.\n";
    const rec_ = v.plant({ path: "Parachute/Setups/start", types: ["parachute/setup"], body: theirs, fields: { contract: 1, slug: "start", name: "Start", bar: [{ screen: "home" }] } });
    await readSettings();
    await pinApplet(rec.key, app.id, true);
    expect(v.records.get(rec_.id)!.body).toBe(theirs);
    // the app's own wording is the app's to keep current
    v.records.get(rec_.id)!.body = "# Your setup\n\nThis is how Parachute is arranged for you. You or your AI can change it here; nothing in this note runs code.\n\n- On your bar: Vault, Capture\n- Opens on: Vault\n- Look: yours, in [[Parachute/Theme]]\n- Applet settings: none yet\n";
    await pinApplet(rec.key, app.id, false);
    expect(v.records.get(rec_.id)!.body).toContain("- On your bar: Vault\n");
  });

  it("the record this device read is gone, and another is there of its id (written again meanwhile): the change goes to that one", async () => {
    const v = on(fakeV34(ORIGIN, "home", 34));
    const r = reshape({ tags: [...BUNDLED.capture.record.tags], fields: BUNDLED.capture.record.fields });
    const app = v.plant({ path: "Applets/Capture", body: BUNDLED.capture.body, extension: BUNDLED.capture.record.extension, types: r.types, tags: r.tags, fields: { ...r.fields, slug: "capture" } });
    const was = v.plant({ path: "Parachute/Setups/start", types: ["parachute/setup"], fields: { contract: 1, slug: "start", name: "Start", bar: [{ screen: "home" }] } });
    await readSettings();
    expect(openBundleNow().noteId).toBe(was.id);
    v.records.delete(was.id);
    const now = v.plant({ path: "Parachute/Setups/start", types: ["parachute/setup"], fields: { contract: 1, slug: "start", name: "Start", bar: [{ screen: "home" }] } });
    await pinApplet(rec.key, app.id, true);
    expect(setups(v).map((x) => x.id)).toEqual([now.id]);
    expect((v.records.get(now.id)!.fields.bar as { applet?: string }[]).map((p) => p.applet)).toEqual([undefined, "Applets/Capture"]);
  });

  it("the record this device read is gone and none is there of its id: written again from the setup on screen, all of it", async () => {
    const v = on(fakeV34(ORIGIN, "home", 34));
    const r = reshape({ tags: [...BUNDLED.capture.record.tags], fields: BUNDLED.capture.record.fields });
    const app = v.plant({ path: "Applets/Capture", body: BUNDLED.capture.body, extension: BUNDLED.capture.record.extension, types: r.types, tags: r.tags, fields: { ...r.fields, slug: "capture" } });
    const was = v.plant({ path: "Parachute/Setups/start", types: ["parachute/setup"], fields: { contract: 1, slug: "start", name: "Start", look: "notes", bar: [{ screen: "home" }] } });
    await readSettings();
    v.records.delete(was.id);
    await pinApplet(rec.key, app.id, true);
    const now = setups(v);
    expect(now).toHaveLength(1);
    expect(now[0].fields.look).toBe("notes");
  });

  it("a record of its id made for a newer Parachute (written again there): refused, never merged into", async () => {
    const v = on(fakeV34(ORIGIN, "home", 34));
    const r = reshape({ tags: [...BUNDLED.capture.record.tags], fields: BUNDLED.capture.record.fields });
    const app = v.plant({ path: "Applets/Capture", body: BUNDLED.capture.body, extension: BUNDLED.capture.record.extension, types: r.types, tags: r.tags, fields: { ...r.fields, slug: "capture" } });
    const was = v.plant({ path: "Parachute/Setups/start", types: ["parachute/setup"], fields: { contract: 1, slug: "start", name: "Start", bar: [{ screen: "home" }] } });
    await readSettings();
    v.records.delete(was.id);
    const newer = v.plant({ path: "Parachute/Setups/start", types: ["parachute/setup"], fields: { contract: 2, slug: "start", name: "Start", bar: [{ screen: "home" }] } });
    await expect(pinApplet(rec.key, app.id, true)).rejects.toThrow(/Update Parachute/);
    expect(v.records.get(newer.id)!.fields.bar).toEqual([{ screen: "home" }]);
  });

  it("a record written meanwhile (by itself on this device, or by another device): the change goes into it, not a refusal", async () => {
    const v = on(fakeV34(ORIGIN, "home", 34, { unknown: ["parachute/setup"] }));
    const r = reshape({ tags: [...BUNDLED.capture.record.tags], fields: BUNDLED.capture.record.fields });
    const app = v.plant({ path: "Applets/Capture", body: BUNDLED.capture.body, extension: BUNDLED.capture.record.extension, types: r.types, tags: r.tags, fields: { ...r.fields, slug: "capture" } });
    setNewPersonView(true);
    await readSettings();
    setNewPersonView(false);
    // the record lands just before this device's own first write of it
    let planted = false;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!planted && (init?.method ?? "GET").toUpperCase() === "POST" && String(input).includes("/records")) {
        planted = true;
        v.plant({ path: "Parachute/Bundles/start", types: ["parachute/bundle"], fields: { contract: 1, slug: "start", name: "Start", bar: [{ screen: "home" }], start: null } });
      }
      return v.fetch(input, init);
    });
    await pinApplet(rec.key, app.id, true);
    const all = setups(v);
    expect(all.map((x) => x.path)).toEqual(["Parachute/Bundles/start"]);
    expect((all[0].fields.bar as { applet?: string }[]).map((p) => p.applet)).toEqual([undefined, "Applets/Capture"]);
  });
});

describe("a record's own names", () => {
  it("on schema 34 the two older names are one type, answered to both: a change is written under the record's own field, whichever answer found it", async () => {
    const v = on(fakeV34(ORIGIN, "home", 34, { unknown: ["parachute/setup"] }));
    const r = reshape({ tags: [...BUNDLED.capture.record.tags], fields: BUNDLED.capture.record.fields });
    const app = v.plant({ path: "Applets/Capture", body: BUNDLED.capture.body, extension: BUNDLED.capture.record.extension, types: r.types, tags: r.tags, fields: { ...r.fields, slug: "capture" } });
    v.plant({ path: "Parachute/Bundles/start", types: ["parachute/bundle"], fields: { contract: 1, slug: "start", name: "Start", bar: [{ screen: "home" }], start: null } });
    await readSettings();
    // the asking for `parachute-bundle` answered before the record was there (a copy kept from before), the asking for
    // `parachute-app` after: the same type, the same record
    let n = 0;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("type=parachute%2Fbundle") && n++ % 2 === 0) return new Response("[]", { status: 200, headers: { "content-type": "application/json" } });
      return v.fetch(input, init);
    });
    await pinApplet(rec.key, app.id, true);
    const [x] = setups(v);
    expect(Object.keys(x.fields).sort()).not.toContain("app");
    expect((x.fields.bar as { applet?: string }[]).map((p) => p.applet)).toEqual([undefined, "Applets/Capture"]);
  });
});

describe("the setup record written by itself (as soon as the main vault can take it)", () => {
  it("in the person's own writable main vault with none: written once, and read", async () => {
    const v = on(fakeV34(ORIGIN, "home", 34));
    await readSettings();
    await vi.waitFor(() => expect(setups(v)).toHaveLength(1));
    await vi.waitFor(() => expect(openBundleNow().noteId).toBe(setups(v)[0].id));
    // read again: one there, nothing more written
    const before = writes(v).length;
    await readSettings();
    expect(writes(v).length).toBe(before);
    // it says only what isn't the default's (its id and name): a later default's bar and home still reach the person
    expect(Object.keys(setups(v)[0].fields).sort()).toEqual(["contract", "name", "slug"]);
    expect(setups(v)[0].body).toContain("- On your bar: Vault\n");
  });

  it("the settings note's pins (read until 2026-12-20) go into it, so they outlast that", async () => {
    const v = on(fakeV34(ORIGIN, "home", null, { oldShape: true }));
    v.plant({ path: "Parachute/Settings", tags: ["parachute-settings"], fields: { parachute: { bar: [{ vault: "home", applet: "Applets/Post" }] } } });
    await readSettings();
    await vi.waitFor(() => expect(setups(v)).toHaveLength(1));
    expect((setups(v)[0].fields.setup as { bar?: unknown }).bar).toEqual([{ screen: "home" }, { vault: "home", applet: "Applets/Post" }]);
  });

  it("a main vault this device may only read: nothing written, and no write-ask raised", async () => {
    const v = on(fakeV34(ORIGIN, "home", 34), "vault:home:read");
    expect(await materializeSetup(rec)).toBe(false);
    await readSettings();
    await new Promise((r) => setTimeout(r, 30));
    expect(writes(v)).toEqual([]);
    expect(pendingWriteAsk()).toBeNull();
  });

  it("while this device shows what a new person sees: nothing written", async () => {
    const v = on(fakeV34(ORIGIN, "home", 34));
    setNewPersonView(true);
    expect(await materializeSetup(rec)).toBe(false);
    await readSettings();
    await new Promise((r) => setTimeout(r, 30));
    expect(writes(v)).toEqual([]);
  });

  it("one there already (another device's, or under an older name): left as it is", async () => {
    const v = on(fakeV34(ORIGIN, "home", null, { oldShape: true }));
    v.plant({ path: "Parachute/Apps/simple", tags: ["parachute-app"], fields: { app: { contract: 1, id: "simple", name: "Simple" } } });
    await readSettings();
    expect(await materializeSetup(rec)).toBe(false);
    expect(writes(v)).toEqual([]);
  });

  it("a vault that isn't the person's own is never their main vault: nothing is written there", async () => {
    const v = on(fakeV34(ORIGIN, "home", 34));
    localStorage.setItem("parachute.whose.v1", JSON.stringify({ whose: { [`${ORIGIN} home`]: "theirs" }, ask: [] }));
    await readSettings();
    expect(await materializeSetup(rec)).toBe(false);
    expect(writes(v)).toEqual([]);
  });
});

describe("groups on the bar, changed by taps", () => {
  /** A setup with five places on its bar: Vault (the home), then four applets of the vault's. */
  const five = (v: ReturnType<typeof fakeV34>) => {
    for (const n of ["People", "Mail", "Calendar", "Reading"]) {
      // an applet as the app ships Capture, under another name
      const r = reshape({ tags: [...BUNDLED.capture.record.tags], fields: BUNDLED.capture.record.fields });
      v.plant({ path: `Applets/${n}`, body: BUNDLED.capture.body, extension: BUNDLED.capture.record.extension, types: r.types, tags: r.tags, fields: JSON.parse(JSON.stringify({ ...r.fields, slug: n.toLowerCase(), name: n }).replace(/Parachute\/Settings\/Capture/g, `Parachute/Settings/${n}`)) as Record<string, unknown> });
    }
    v.plant({ path: "Parachute/Setups/start", types: ["parachute/setup"], fields: { contract: 1, slug: "start", name: "Start", bar: [{ screen: "home" }, ...["People", "Mail", "Calendar", "Reading"].map((n) => ({ vault: "home", applet: `Applets/${n}` }))] } });
  };
  const record = (v: ReturnType<typeof fakeV34>) => setups(v)[0].fields as Record<string, unknown>;
  const order = () => barNow().spots.map((s) => (s.kind === "one" ? ("href" in s.entry ? s.entry.name : "Vault") : `${s.group.name}(${s.members.map((m) => ("href" in m ? m.name : "Vault")).join(",")})`));
  const key = (name: string) => itemKey(barNow().pins.find((p) => p.name === name)!);

  it("group with another place, then with the group; the group draws where its first member is, its members kept together", async () => {
    const v = on(fakeV34(ORIGIN, "home", 34));
    five(v);
    await readSettings();
    await vi.waitFor(() => expect(barNow().pins.map((p) => p.name)).toEqual(["People", "Mail", "Calendar", "Reading"]));
    await groupWith(key("Reading"), { key: key("People"), name: "People" });
    expect(order()).toEqual(["Vault", "People(People,Reading)", "Mail", "Calendar"]);
    // written in the record: the bar with the group's members together, and the group
    expect((record(v).bar as unknown[]).slice(1)).toEqual(["People", "Reading", "Mail", "Calendar"].map((n) => ({ vault: "home", applet: `Applets/${n}` })));
    expect(record(v).groups).toEqual([{ name: "People", places: [{ vault: "home", applet: "Applets/People" }, { vault: "home", applet: "Applets/Reading" }] }]);
    // every member on the bar: an older build keeps these groups, so the record asks no newer level
    expect(record(v).needs).toBeUndefined();
    await groupWith(key("Mail"), { group: { index: 0, name: "People" } });
    expect(order()).toEqual(["Vault", "People(People,Reading,Mail)", "Calendar"]);
  });

  it("a group moves as one block, past its neighbour; Rename, Take out and Ungroup", async () => {
    const v = on(fakeV34(ORIGIN, "home", 34));
    five(v);
    await readSettings();
    await vi.waitFor(() => expect(barNow().pins).toHaveLength(4));
    await groupWith(key("Mail"), { key: key("People"), name: "People" });
    const people = { index: 0, name: "People" };
    await moveSpot({ group: people }, 1);
    expect(order()).toEqual(["Vault", "Calendar", "People(People,Mail)", "Reading"]);
    await moveSpot({ group: people }, 1);
    expect(order()).toEqual(["Vault", "Calendar", "Reading", "People(People,Mail)"]);
    // the app's own places alone don't move, and nothing moves past the end
    await moveSpot({ group: people }, 1);
    expect(order()).toEqual(["Vault", "Calendar", "Reading", "People(People,Mail)"]);
    await renameGroup(people, "  Friends\nand   family, all of them together ");
    expect(barNow().spots.find((s) => s.kind === "group")!.kind === "group" && (barNow().spots.find((s) => s.kind === "group") as { group: { name: string } }).group.name).toBe("Friends and family, all");
    const friends = { index: 0, name: "Friends and family, all" };
    await takeOut(friends, key("People"));
    // one member left: drawn as that place alone, still a group in the record
    expect(order()).toEqual(["Vault", "Calendar", "Reading", "Mail", "People"]);
    expect((record(v).groups as unknown[]).length).toBe(1);
    await ungroup(friends);
    expect(record(v).groups).toBeUndefined();
    expect(order()).toEqual(["Vault", "Calendar", "Reading", "Mail", "People"]);
  });

  it("a change to a group that another device or an AI changed meanwhile never lands on another group", async () => {
    const v = on(fakeV34(ORIGIN, "home", 34));
    five(v);
    await readSettings();
    await vi.waitFor(() => expect(barNow().pins).toHaveLength(4));
    await groupWith(key("Mail"), { key: key("People"), name: "People" });
    await groupWith(key("Reading"), { key: key("Calendar"), name: "Work" });
    // their change: People is gone, so Work is the first group now
    const r = setups(v)[0];
    r.fields = { ...r.fields, groups: (r.fields.groups as { name: string }[]).filter((g) => g.name !== "People") };
    r.updated_at = new Date(Date.now() + 1000).toISOString();
    // as this device showed it: People at 0, Work at 1
    await expect(renameGroup({ index: 0, name: "People" }, "Friends")).rejects.toThrow(/changed meanwhile/);
    await renameGroup({ index: 1, name: "Work" }, "Office");
    expect((record(v).groups as { name: string }[]).map((g) => g.name)).toEqual(["Office"]);
  });

  it("unpinning a group's member keeps it in the group for Applets while the bar draws the remaining pinned member alone", async () => {
    const v = on(fakeV34(ORIGIN, "home", 34));
    five(v);
    await readSettings();
    await vi.waitFor(() => expect(barNow().pins).toHaveLength(4));
    await groupWith(key("Mail"), { key: key("People"), name: "People" });
    const mail = barNow().pins.find((p) => p.name === "Mail")!;
    await pinApplet(mail.vault, mail.noteId, false);
    expect(record(v).groups).toEqual([{ name: "People", places: [{ vault: "home", applet: "Applets/People" }, { vault: "home", applet: "Applets/Mail" }] }]);
    // Mail is in the group but off the bar now: an older build would drop it, so the record needs this level
    expect(record(v).needs).toBe(APPLET_GROUPS_LEVEL);
    expect(order()).toEqual(["Vault", "People", "Calendar", "Reading"]);
    // pinned again, every member is on the bar: the record no longer needs it, and older builds open it again
    await pinApplet(mail.vault, mail.noteId, true);
    expect(record(v).needs).toBeUndefined();
  });

  it("applet groups across multiple vaults and >12 unpinned applets: create, add, reorder groups & members, remove, ungroup (T-777)", async () => {
    const vHome = fakeV34(ORIGIN, "home", 34);
    const vStudio = fakeV34(ORIGIN, "studio", 34);
    vi.stubGlobal("fetch", ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      return url.includes("/vault/studio/") ? vStudio.fetch(input, init) : vHome.fetch(input, init);
    }) as typeof fetch);
    rec = signIn("vault:home:write");
    const studioRec = saveVault({ issuer: ORIGIN, vault: "studio", tokenEndpoint: `${ORIGIN}/oauth/token`, clientId: "c", accessToken: "t", refreshToken: "r", scope: "vault:studio:read", addedAt: "z" });
    const plantApplet = (target: ReturnType<typeof fakeV34>, name: string) => {
      const r = reshape({ tags: [...BUNDLED.capture.record.tags], fields: BUNDLED.capture.record.fields });
      return target.plant({ path: `Applets/${name}`, body: BUNDLED.capture.body, extension: BUNDLED.capture.record.extension, types: r.types, tags: r.tags,
        fields: JSON.parse(JSON.stringify({ ...r.fields, slug: name.toLowerCase().replace(/\s+/g, "-"), name }).replace(/Parachute\/Settings\/Capture/g, `Parachute/Settings/${name}`)) as Record<string, unknown> });
    };
    const homeIds: string[] = [];
    for (let i = 1; i <= 10; i++) homeIds.push(plantApplet(vHome, `App ${i}`).id);
    const studioIds: string[] = [];
    for (let i = 11; i <= 15; i++) studioIds.push(plantApplet(vStudio, `App ${i}`).id);
    vHome.plant({ path: "Parachute/Setups/start", types: ["parachute/setup"], fields: { contract: 1, slug: "start", name: "Start", bar: [{ screen: "home" }] } });
    await readSettings();
    // Create a group spanning both vaults with 14 unpinned applets (beyond the 12-place bar cap)
    const fourteen = [...homeIds.slice(0, 9).map((id) => ({ vault: rec.key, noteId: id })), ...studioIds.map((id) => ({ vault: studioRec.key, noteId: id }))];
    await createGroup("Everyday", fourteen);
    // a build before the level that keeps such groups would drop them on its next change: the record says so
    expect(record(vHome).needs).toBe(APPLET_GROUPS_LEVEL);
    expect(newerBundle(record(vHome), APPLET_GROUPS_LEVEL - 1)).toBe(true);
    expect(resolvedGroupsNow()).toHaveLength(1);
    expect(resolvedGroupsNow()[0].places).toHaveLength(14);
    // Bar stays uncluttered (still just Vault)
    expect(barNow().pins).toHaveLength(0);
    // Create a second group and reorder groups
    await createGroup("Work", [{ vault: rec.key, noteId: homeIds[9] }]);
    expect(resolvedGroupsNow().map((g) => g.name)).toEqual(["Everyday", "Work"]);
    await moveGroup({ index: 1, name: "Work" }, -1);
    expect(resolvedGroupsNow().map((g) => g.name)).toEqual(["Work", "Everyday"]);
    // Add an applet from Everyday into Work (moves it cleanly out of Everyday)
    await addToGroup({ index: 0, name: "Work" }, studioRec.key, studioIds[0]);
    expect(resolvedGroupsNow()[0].places).toEqual([{ vault: rec.key, noteId: homeIds[9] }, { vault: studioRec.key, noteId: studioIds[0] }]);
    expect(resolvedGroupsNow()[1].places).toHaveLength(13);
    // Reorder members inside Work
    await moveGroupMember({ index: 0, name: "Work" }, studioRec.key, studioIds[0], -1);
    expect(resolvedGroupsNow()[0].places).toEqual([{ vault: studioRec.key, noteId: studioIds[0] }, { vault: rec.key, noteId: homeIds[9] }]);
    // Remove one member and ungroup
    await removeFromGroup({ index: 0, name: "Work" }, studioRec.key, studioIds[0]);
    expect(resolvedGroupsNow()[0].places).toEqual([{ vault: rec.key, noteId: homeIds[9] }]);
    await ungroup({ index: 0, name: "Work" });
    expect(resolvedGroupsNow().map((g) => g.name)).toEqual(["Everyday"]);
    // an applet deleted from its vault leaves its group on the next change (once the vault is read again)
    vHome.records.delete(homeIds[0]);
    await refreshApplets(rec, true);
    await moveGroup({ index: 0, name: "Everyday" }, 1);
    expect((record(vHome).groups as { places: unknown[] }[])[0].places).toHaveLength(12);
    dropClient(studioRec.key);
    forgetApplets(studioRec.key);
  });
});

describe("Make it mine (a setup someone else offers)", () => {
  it("keeps its groups, each of their places naming their hub as its bar's places do", async () => {
    const THEIRS = "https://techne.example";
    const home = fakeV34(ORIGIN, "home", 34);
    const theirs = fakeV34(THEIRS, "techne", 34);
    vi.stubGlobal("fetch", ((input: RequestInfo | URL, init?: RequestInit) => (String(input instanceof Request ? input.url : input).startsWith(THEIRS) ? theirs.fetch : home.fetch)(input, init)) as typeof fetch);
    rec = signIn();
    saveVault({ issuer: THEIRS, vault: "techne", tokenEndpoint: `${THEIRS}/oauth/token`, clientId: "c", accessToken: "t", refreshToken: "r", scope: "vault:techne:read", addedAt: "z" });
    localStorage.setItem("parachute.whose.v1", JSON.stringify({ whose: { [`${ORIGIN} home`]: "mine", [`${THEIRS} techne`]: "theirs" }, ask: [] }));
    home.plant({ path: "Parachute/Settings", types: ["parachute/settings"], fields: { setup: "techne" } });
    home.plant({ path: "Parachute/Setups/techne", types: ["parachute/setup"], fields: { contract: 1, slug: "techne", name: "Techne", live: { hub: THEIRS, vault: "techne", path: "Parachute/Setups/techne" } } });
    theirs.plant({ path: "Parachute/Setups/techne", types: ["parachute/setup"], fields: { contract: 1, slug: "techne", name: "Techne", sources: [{ vault: "techne", applet: "*" }],
      bar: [{ vault: "techne", applet: "Applets/Rooms" }, { vault: "techne", applet: "Applets/Board" }], groups: [{ name: "Org", glyph: "◆", places: [{ vault: "techne", applet: "Applets/Rooms" }, { vault: "techne", applet: "Applets/Board" }, { shipped: "capture" }] }] } });
    await readSettings();
    expect(openBundleNow().live).toBeTruthy();
    await copyBundle();
    const mine = [...home.records.values()].find((r) => r.path === "Parachute/Setups/techne")!;
    expect(mine.fields.live).toBeUndefined();
    expect(mine.fields.groups).toEqual([{ name: "Org", glyph: "◆", places: [{ vault: "techne", applet: "Applets/Rooms", hub: THEIRS }, { vault: "techne", applet: "Applets/Board", hub: THEIRS }, { shipped: "capture" }] }]);
    expect(mine.fields.bar).toEqual([{ vault: "techne", applet: "Applets/Rooms", hub: THEIRS }, { vault: "techne", applet: "Applets/Board", hub: THEIRS }]);
    expect(settingsNow().bundle).toBe("techne");
  });
});
