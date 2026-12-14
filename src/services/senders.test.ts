// Senders besides the relay gateways (T-668 1.3): doors from allowed applets, vault homes from /account/push/key, the
// detail a registration carries, what a Send test came to, and the count Settings says.
import { describe, expect, it } from "vitest";
import { capDetail, doorSendersFrom, homesOf, hubDeviceBody, hubDeviceOf, hubFresh, hubKey, hubKeyOf, hubSender, hubsKept, keepHubs, testOutcomeOf, vapidOk, type HubFetch, type HubKept } from "./senders";
import { askingCount, outcomeLines, syncHomes } from "./notify";
import type { VaultRecord } from "../vault/store";

// a real P-256 point (RFC 8291's example receiver key), base64url
const VAPID = "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4";
const rec = (issuer: string, vault = "uni"): VaultRecord => ({ key: `${issuer}#${vault}`, issuer, vault, tokenEndpoint: "", clientId: "", accessToken: "t", scope: "", addedAt: "" });

describe("detail: the device's choice and the sender's ceiling", () => {
  it("is the lesser of the two, whichever way round", () => {
    expect(capDetail("preview", "sender")).toBe("sender");
    expect(capDetail("sender", "preview")).toBe("sender");
    expect(capDetail("none", "preview")).toBe("none");
    expect(capDetail("preview", "none")).toBe("none");
    expect(capDetail("preview", "preview")).toBe("preview");
  });
});

describe("doors: an allowed applet's http service with notify", () => {
  const me = "a".repeat(64);
  const door = { id: "door", kind: "http", url: "https://door.example/msg/v1/", auth: "nip98", notify: { gateway: "https://door.example/msg/v1/push/", detail: "preview" } };
  const plainHttp = { id: "api", kind: "http", url: "https://api.example/", auth: "nip98" };
  const read = (services: unknown[]) => ({ skipped: 0, entries: [{ noteId: "n1", manifest: { name: "Mail" }, keys: { scope: "s", html: "h" }, services }, { noteId: "n2", manifest: { name: "Mail 2" }, keys: { scope: "s", html: "h" }, services }] }) as never;
  const r = rec("https://hub.example");
  it("makes one sender per gateway, with an opaque subject, the applet to open and its declared ceiling", async () => {
    const out = await doorSendersFrom(me, [{ rec: r, read: read([door, plainHttp]) }], () => "ok");
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: "door", origin: "https://door.example", gateway: "https://door.example/msg/v1/push/", name: "Mail", me, detail_ceiling: "preview", open: `/v/${encodeURIComponent(r.key)}/a/n1` });
    expect(out[0].subject).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    expect(out[0].subject).not.toContain("Mail");
  });
  it("none for an applet whose grant isn't ok, or a vault that couldn't be read", async () => {
    expect(await doorSendersFrom(me, [{ rec: r, read: read([door]) }], () => "updated")).toEqual([]);
    expect(await doorSendersFrom(me, [{ rec: r, read: null }], () => "ok")).toEqual([]);
  });
});

describe("vault homes: the hub's push routes, read for what they need", () => {
  it("reads the push key and ignores fields it doesn't know", () => {
    expect(hubKeyOf({ key_id: "k1", vapid: VAPID, relay: "https://relay.example/", play: true, later: { x: 1 } })).toEqual({ key_id: "k1", vapid: VAPID });
    expect(hubKeyOf({ key_id: "k1", vapid: VAPID, account_id: "acct_9" })).toEqual({ key_id: "k1", vapid: VAPID, account_id: "acct_9" });
    for (const bad of [null, [], {}, { key_id: "k1" }, { key_id: "k 1", vapid: VAPID }, { key_id: "k1", vapid: "B".repeat(86) }, { key_id: "k1", vapid: VAPID.slice(0, -1) + "!" }]) expect(hubKeyOf(bad), JSON.stringify(bad)).toBeNull();
  });
  it("tells a home that doesn't push from one that couldn't be asked just now", async () => {
    const r = rec("https://a.example");
    const answering = (res: () => Response): HubFetch => async () => res();
    expect(await hubKey(r, answering(() => Response.json({ key_id: "k1", vapid: VAPID, later: 1 })))).toEqual({ key_id: "k1", vapid: VAPID });
    for (const status of [404, 405, 501]) expect(await hubKey(r, answering(() => new Response("", { status }))), String(status)).toBe("none");
    for (const status of [401, 429, 500, 502, 503]) expect(await hubKey(r, answering(() => new Response("", { status }))), String(status)).toBe("unknown");
    expect(await hubKey(r, answering(() => new Response("<html>", { status: 200 })))).toBe("unknown");
    expect(await hubKey(r, async () => { throw new TypeError("offline"); })).toBe("unknown");
  });
  it("checks a VAPID key is an uncompressed P-256 point's size", () => {
    expect(vapidOk(VAPID)).toBe(true);
    expect(vapidOk("A" + VAPID.slice(1))).toBe(false); // not 0x04 first
    expect(vapidOk(VAPID + "A")).toBe(false);
  });
  it("reads the device's id from the registration's answer, whatever else it says", () => {
    expect(hubDeviceOf({ id: "dev_1", expires_at: 1767225600, extra: [1] })).toEqual({ id: "dev_1", expires_at: 1767225600 });
    expect(hubDeviceOf({ id: 42 })).toEqual({ id: "42" });
    expect(hubDeviceOf({ id: "../x" })).toBeNull();
    expect(hubDeviceOf("ok")).toBeNull();
  });
  it("builds the registration from the endpoint and the device's detail, nothing else", () => {
    const ep = { endpoint: "https://ntfy.example/upX?up=1", p256dh: "B".repeat(87), auth: "A".repeat(22) };
    expect(hubDeviceBody(ep, "k1", "sender", "Parachute on Android")).toEqual({ endpoint: ep.endpoint, keys: { p256dh: ep.p256dh, auth: ep.auth }, key_id: "k1", platform: "android", label: "Parachute on Android", visible_only: 0, detail: "sender" });
  });
  it("one home per origin; the person's key as `to` when the home names no account", () => {
    expect(homesOf([rec("https://a.example"), rec("https://a.example", "work"), rec("https://b.example")]).map((h) => h.origin)).toEqual(["https://a.example", "https://b.example"]);
    const s = hubSender("https://a.example", { key_id: "k1", vapid: VAPID }, "f".repeat(64));
    expect(s).toEqual({ kind: "hub", origin: "https://a.example", gateway: "https://a.example/account/push/", account_id: "f".repeat(64), name: "a.example", detail_ceiling: "preview", vapid: VAPID, key_id: "k1" });
    expect(hubSender("https://a.example", { key_id: "k1", vapid: VAPID, account_id: "acct" }, "f".repeat(64)).account_id).toBe("acct");
  });
  it("keeps its registrations on the device, dropping rows that don't read", () => {
    const mem = new Map<string, string>();
    const st = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); } };
    const k: HubKept = { origin: "https://a.example", id: "d1", endpoint: "https://e/", hash: "h", at: 1 };
    keepHubs([k], st);
    expect(hubsKept(st)).toEqual([k]);
    mem.set("parachute.push.hubs.v1", JSON.stringify([k, { origin: 1 }, "x", { ...k, id: "a b" }]));
    expect(hubsKept(st)).toEqual([k]);
    mem.set("parachute.push.hubs.v1", "{not json");
    expect(hubsKept(st)).toEqual([]);
    expect(hubFresh(k, "https://e/", "h", 1 + 1000)).toBe(true);
    expect(hubFresh(k, "https://other/", "h", 2)).toBe(false);
    expect(hubFresh(k, "https://e/", "h2", 2)).toBe(false);
    expect(hubFresh(k, "https://e/", "h", 1 + 8 * 24 * 3600 * 1000)).toBe(false);
  });
});

describe("registering with vault homes", () => {
  const home = { origin: "https://a.example", rec: rec("https://a.example"), sender: hubSender("https://a.example", { key_id: "k1", vapid: VAPID }, "f".repeat(64)) };
  const ep = { endpoint: "https://ntfy.example/upX?up=1", p256dh: "B".repeat(87), auth: "A".repeat(22) };
  const fake = (answers: Record<string, () => Response>) => {
    const calls: { path: string; method: string; body?: unknown }[] = [];
    const f: HubFetch = async (_r, path, init) => {
      calls.push({ path, method: init?.method ?? "GET", ...(init?.body !== undefined ? { body: init.body } : {}) });
      const a = answers[`${init?.method ?? "GET"} ${path}`];
      return a ? a() : new Response("{}", { status: 404 });
    };
    return { f, calls };
  };
  it("registers with the device's detail capped by the home's, keeps the id, and sends nothing again while fresh", async () => {
    const { f, calls } = fake({ "POST /account/push/devices": () => Response.json({ id: "dev1", expires_at: 9, more: "ignored" }) });
    const failed: { gateway: string; why: string }[] = [];
    const kept = await syncHomes([home], "sender", true, async () => ep, f, [], 1000, failed);
    expect(failed).toEqual([]);
    expect(calls).toEqual([{ path: "/account/push/devices", method: "POST", body: hubDeviceBody(ep, "k1", "sender", "Parachute on Android") }]);
    expect(kept).toMatchObject([{ origin: "https://a.example", id: "dev1", endpoint: ep.endpoint, at: 1000, key: { key_id: "k1", vapid: VAPID, account_id: "f".repeat(64) } }]);
    calls.length = 0;
    expect(await syncHomes([home], "sender", true, async () => ep, f, kept, 2000, failed)).toEqual(kept);
    expect(calls).toEqual([]);
  });
  it("a new registration (new endpoint, changed detail, a week on) removes the one before it once it's in", async () => {
    const { f, calls } = fake({ "POST /account/push/devices": () => Response.json({ id: "dev2" }), "DELETE /account/push/devices/dev1": () => new Response(null, { status: 204 }) });
    const sameEndpoint: HubKept = { origin: "https://a.example", id: "dev1", endpoint: ep.endpoint, hash: JSON.stringify(hubDeviceBody(ep, "k1", "sender", "Parachute on Android")), at: 1 };
    const kept = await syncHomes([home], "preview", true, async () => ep, f, [sameEndpoint], 1000, []);
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(["POST /account/push/devices", "DELETE /account/push/devices/dev1"]);
    expect((calls[0].body as { detail: string }).detail).toBe("preview");
    expect(kept[0].id).toBe("dev2");
    // a home that upserts (the same id back) keeps it: nothing is removed
    const up = fake({ "POST /account/push/devices": () => Response.json({ id: "dev1" }) });
    await syncHomes([home], "none", true, async () => ep, up.f, [sameEndpoint], 1000, []);
    expect(up.calls.map((c) => c.method)).toEqual(["POST"]);
  });
  it("a home that couldn't be asked just now keeps its registration untouched, and isn't removed", async () => {
    const { f, calls } = fake({});
    const k: HubKept = { origin: "https://a.example", id: "dev1", endpoint: "https://ntfy.example/old", hash: "x", at: 1, key: { key_id: "k1", vapid: VAPID } };
    expect(await syncHomes([{ ...home, held: true }], "sender", true, async () => ep, f, [k], 1000, [])).toEqual([k]);
    expect(calls).toEqual([]);
    // one kept from before keys were kept, not asked this time: not removed either
    const old: HubKept = { origin: "https://a.example", id: "dev0", endpoint: "https://ntfy.example/old", hash: "x", at: 1 };
    expect(await syncHomes([], "sender", true, async () => ep, f, [old], 1000, [], new Set(["https://a.example"]))).toEqual([old]);
    expect(calls).toEqual([]);
  });
  it("a refusal is said, and the kept registration stays; without a push service nothing is sent", async () => {
    const { f, calls } = fake({ "POST /account/push/devices": () => new Response("no", { status: 403 }) });
    const failed: { gateway: string; why: string }[] = [];
    const k: HubKept = { origin: "https://a.example", id: "dev1", endpoint: "https://ntfy.example/old", hash: "x", at: 1 };
    expect(await syncHomes([home], "sender", true, async () => ep, f, [k], 1000, failed)).toEqual([k]);
    expect(failed).toEqual([{ gateway: "https://a.example/account/push/", why: "it answered 403." }]);
    calls.length = 0;
    expect(await syncHomes([home], "sender", false, async () => ep, f, [k], 1000, [])).toEqual([k]);
    expect(calls).toEqual([]);
  });
});

describe("Send test, and what Settings counts", () => {
  it("reads a test's answer as sent, refused or unreachable", () => {
    expect(testOutcomeOf(200, { status: "sent", extra: 1 })).toEqual({ status: "sent", http: 200 });
    expect(testOutcomeOf(202, null)).toEqual({ status: "sent", http: 202 });
    expect(testOutcomeOf(200, { status: "unreachable", reason: "push server said 410" })).toEqual({ status: "unreachable", http: 200, reason: "push server said 410" });
    expect(testOutcomeOf(200, { status: "refused" })).toEqual({ status: "refused", http: 200 });
    expect(testOutcomeOf(403, { error: "not\u202Eyours\nhere" })).toEqual({ status: "refused", http: 403, reason: "notyours here" });
    expect(testOutcomeOf(404, "<html>")).toEqual({ status: "refused", http: 404 });
    expect(testOutcomeOf(502, null)).toEqual({ status: "unreachable", http: 502 });
    expect(testOutcomeOf(null, null)).toEqual({ status: "unreachable" });
  });
  it("counts every sender, so a door or a home alone never reads as nobody asking", () => {
    const door = { kind: "door" as const, origin: "https://d.example", gateway: "https://d.example/push/", subject: "abcdefgh", name: "Mail", me: "a".repeat(64), detail_ceiling: "sender" as const };
    expect(askingCount([], [door])).toBe(1);
    expect(askingCount(null, [])).toBe(0);
    expect(askingCount([{}], [door, hubSender("https://a.example", { key_id: "k", vapid: VAPID }, "f".repeat(64))])).toBe(3);
    const host = (u: string) => new URL(u).host;
    expect(outcomeLines({ unread: [], noKey: false, asking: askingCount([], [door]), failed: [] }, host)).toEqual([]);
    expect(outcomeLines({ unread: [], noKey: false, asking: askingCount([], []), failed: [] }, host)).toEqual(["No applet asks to tell you anything yet. Rooms does once you allow it."]);
  });
});
