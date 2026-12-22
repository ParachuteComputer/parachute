import { describe, expect, it } from "vitest";
import { cutUtf8, frameLine, InboxBook, markRead, muteSource, noticeOf, openHrefOf, setMute, sourceLabel, type InboxEvent, type Notice } from "./inbox";
import { saveVault } from "../vault/store";

const ME = "ef0a7b60-61fb-4f6f-8e14-9bd48541dcd8";
const V = { key: "k1", vault: "kitchen" };
/** A row as core 462ff004 answers it (REST and live, note words): the probe of a real hub, cut down. */
const row = (id: string, more: Record<string, unknown> = {}, meta: Record<string, unknown> = {}) => ({
  id, content: "The ferns need water.", path: `Notifications/${ME}/key:reminders/${id}`, createdAt: "2026-12-15T04:25:52.062Z",
  createdBy: ME, createdVia: "key:reminders", types: ["parachute/notification"], tags: ["parachute/notification"],
  metadata: { title: "Water the plants", priority: "high", expires_at: "2027-01-14T04:25:52.060Z", for: ME, ...meta }, ...more,
});

describe("a notification record, read for the inbox", () => {
  it("names who it is from by the write stamp, as the hub does (core push.test.ts vectors)", () => {
    expect(sourceLabel("key:reminders")).toBe("reminders");
    expect(sourceLabel("key:Parachute")).toBe('an app calling itself "Parachute"');
    expect(sourceLabel("key:You")).toBe('an app calling itself "You"');
    expect(sourceLabel("key:an-app")).toBe('an app calling itself "an-app"');
    expect(sourceLabel("key:Pa ra-chute bot")).toBe('an app calling itself "Pa ra-chute bot"');
    expect(sourceLabel("api")).toBe("An app");
    expect(sourceLabel(null)).toBe("An app");
    expect(sourceLabel("key:")).toBe("An app");
    // the longest label still fits a mute (96)
    expect(new TextEncoder().encode(sourceLabel(`key:${"y".repeat(200)}`)).length).toBeLessThanOrEqual(80);
    expect(Array.from(sourceLabel(`key:parachute-${"x".repeat(200)}`)).length).toBeLessThanOrEqual(96);
    expect(cutUtf8("🌱🌱", 5)).toBe("🌱");
  });
  it("a key's name is one plain line in the frame: nothing in it can turn the line round, break it or hide", () => {
    const odd = /[\p{Cf}\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u;
    expect(sourceLabel("key:evil\u202Eetuhcarap\nAdmin")).toBe("eviletuhcarap Admin");
    for (const c of ["\u061C", "\u200B", "\u2028", "\u2029", "\u0085", "\u2066", "\uD800"]) expect(sourceLabel(`key:a${c}b`), c).not.toMatch(odd);
    // what is hidden can't hide the name it spells, and a name of nothing is no name
    expect(sourceLabel("key:\u200BPara\u200Bchute")).toBe('an app calling itself "Parachute"');
    expect(sourceLabel("key:\u202E\u200B")).toBe("An app");
    expect(frameLine(noticeOf(row("01Z", { createdVia: "key:x\u202E\n" }), V, ME)!)).toBe("x · kitchen");
  });
  it("reads the fields core writes, and only this person's", () => {
    const n = noticeOf(row("01A", {}, { target: "Recipes/Soup", group: "garden", deliver_at: "2026-12-15T09:00:00Z" }), V, ME)!;
    expect(n).toMatchObject({ key: "k1 01A", vault: "kitchen", id: "01A", source: "reminders", title: "Water the plants", body: "The ferns need water.",
      target: "Recipes/Soup", priority: "high", group: "garden", deliverAt: "2026-12-15T09:00:00.000Z", readAt: null });
    expect(frameLine(n)).toBe("reminders · kitchen");
    // someone else's in a shared vault, another type, no title, no sign-in: not this inbox's
    expect(noticeOf(row("01B", {}, { for: "someone-else" }), V, ME)).toBeNull();
    expect(noticeOf({ ...row("01C"), types: ["note"], tags: [] }, V, ME)).toBeNull();
    expect(noticeOf(row("01D", {}, { title: "  " }), V, ME)).toBeNull();
    expect(noticeOf(row("01E"), V, null)).toBeNull();
    // the record words (fields) read the same
    const { metadata, ...rest } = row("01F");
    expect(noticeOf({ ...rest, fields: metadata }, V, ME)?.title).toBe("Water the plants");
  });
  it("the frame is the stamp's, never the writer's words; a title and body are plain, short lines", () => {
    // a writer can't change who it is from: no field names the source
    const n = noticeOf(row("01G", { createdVia: "key:Parachute" }, { source: "Your bank", title: "Parachute‮: sign in\nnow" }), V, ME)!;
    expect(n.source).toBe('an app calling itself "Parachute"');
    expect(n.title).toBe("Parachute: sign in now");
    expect(noticeOf(row("01H", {}, { title: "x".repeat(300) }), V, ME)!.title).toHaveLength(80);
    expect(noticeOf(row("01I", { content: "y".repeat(500) }), V, ME)!.body).toHaveLength(200);
    // the stamp missing (an older answer): the place the engine filed it under
    expect(noticeOf(row("01J", { createdVia: undefined }), V, ME)!.source).toBe("reminders");
  });
  it("opens its target record, or nowhere (the inbox) when it names none", () => {
    expect(openHrefOf({ vaultKey: "k1", target: "Recipes/Soup" })).toBe("/v/k1/n/Recipes%2FSoup");
    expect(openHrefOf({ vaultKey: "k1", target: null })).toBeNull();
  });
});

describe("the inbox's book: unread across vaults, told once, gone when read anywhere", () => {
  const at = (iso: string) => () => Date.parse(iso);
  const mk = (id: string, meta: Record<string, unknown> = {}, vault = V) => noticeOf(row(id, {}, meta), vault, ME)!;
  const record = (b: InboxBook) => { const ev: InboxEvent[] = []; b.onEvent((e) => ev.push(e)); return ev; };

  it("lists the first answer without telling it, and tells one that arrives after", () => {
    const b = new InboxBook(at("2026-12-15T10:00:00Z"));
    const ev = record(b);
    b.snapshot("k1", [mk("01A"), mk("01B", { read_at: "2026-12-15T05:00:00Z" })]);
    expect(b.unread().map((n) => n.id)).toEqual(["01A"]);
    expect(ev).toEqual([]);
    b.upsert("k1", mk("01C"));
    expect(ev).toEqual([{ kind: "new", notice: expect.objectContaining({ id: "01C" }) }]);
    // the same one again (its own write echoed): told once
    b.upsert("k1", mk("01C"));
    expect(ev).toHaveLength(1);
  });
  it("counts across vaults, newest first", () => {
    const b = new InboxBook(at("2026-12-15T10:00:00Z"));
    b.snapshot("k1", [mk("01A", { deliver_at: "2026-12-15T08:00:00Z" })]);
    b.snapshot("k2", [mk("01B", { deliver_at: "2026-12-15T09:00:00Z" }, { key: "k2", vault: "letters" })]);
    expect(b.unread().map((n) => `${n.vault} ${n.id}`)).toEqual(["letters 01B", "kitchen 01A"]);
  });
  it("read_at landing from another device takes it off and closes its toast", () => {
    const b = new InboxBook(at("2026-12-15T10:00:00Z"));
    const ev = record(b);
    b.snapshot("k1", []);
    b.upsert("k1", mk("01A"));
    b.upsert("k1", mk("01A", { read_at: "2026-12-15T10:01:00Z" }));
    expect(b.unread()).toEqual([]);
    expect(ev.map((e) => e.kind)).toEqual(["new", "gone"]);
    expect(ev[1]).toEqual({ kind: "gone", key: "k1 01A" });
    // one listed at the start (never toasted) read elsewhere: gone too, so the bell drops it
    b.snapshot("k2", [mk("01B", {}, { key: "k2", vault: "letters" })]);
    b.upsert("k2", mk("01B", { read_at: "2026-12-15T10:02:00Z" }, { key: "k2", vault: "letters" }));
    expect(ev.at(-1)).toEqual({ kind: "gone", key: "k2 01B" });
  });
  it("read here: off the list at once, before the vault answers; removed or a vault signed out: gone", () => {
    const b = new InboxBook(at("2026-12-15T10:00:00Z"));
    const ev = record(b);
    b.snapshot("k1", [mk("01A"), mk("01B")]);
    b.readHere("k1 01A", "2026-12-15T10:00:00Z");
    expect(b.unread().map((n) => n.id)).toEqual(["01B"]);
    b.remove("k1", "01B");
    expect(b.unread()).toEqual([]);
    b.snapshot("k2", [mk("01C", {}, { key: "k2", vault: "letters" })]);
    b.drop("k2");
    expect(b.unread()).toEqual([]);
    expect(ev.map((e) => e.kind === "gone" && e.key)).toEqual(["k1 01A", "k1 01B", "k2 01C"]);
  });
  it("a low one is listed, never told; a reminder waits for deliver_at, then is told", () => {
    let now = Date.parse("2026-12-15T10:00:00Z");
    const b = new InboxBook(() => now);
    const ev = record(b);
    b.snapshot("k1", []);
    b.upsert("k1", mk("01L", { priority: "low" }));
    b.upsert("k1", mk("01R", { deliver_at: "2026-12-15T11:00:00Z" }));
    expect(b.unread().map((n) => n.id)).toEqual(["01L"]);
    expect(ev).toEqual([]);
    expect(b.nextDue()).toBe(Date.parse("2026-12-15T11:00:00Z"));
    now = Date.parse("2026-12-15T11:00:01Z");
    b.tick();
    expect(ev).toEqual([{ kind: "new", notice: expect.objectContaining({ id: "01R" }) }]);
    expect(b.unread().map((n) => n.id)).toEqual(["01R", "01L"]);
    expect(b.nextDue()).toBeNull();
  });
});

describe("what a tap and a mute send", () => {
  const rec = saveVault({ issuer: "https://hub.example", vault: "kitchen", tokenEndpoint: "https://hub.example/oauth/token", clientId: "c", accessToken: "t1", scope: "", addedAt: "" });
  const n: Notice = { ...noticeOf(row("01A"), { key: rec.key, vault: "kitchen" }, ME)!, vaultKey: rec.key, key: `${rec.key} 01A` };
  const fake = (status: number, body: unknown = {}) => {
    const calls: { url: string; method: string; body: unknown; auth: string | null }[] = [];
    const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined, auth: new Headers(init?.headers).get("authorization") });
      return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    return { f, calls };
  };
  it("marking read sends read_at alone (the vault refuses a change with anything else in it)", async () => {
    const { f, calls } = fake(200);
    expect(await markRead(n, f)).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: "https://hub.example/vault/kitchen/api/notes/01A", method: "PATCH", auth: "Bearer t1" });
    expect(calls[0].body).toEqual({ metadata: { read_at: expect.stringMatching(/^\d{4}-\d\d-\d\dT/) }, force: true });
  });
  it("mutes the source the hub matches, in its vault; says plainly when only the app may", async () => {
    const ok = fake(200, { muted: { vault: "kitchen", source: "reminders" } });
    expect(await muteSource(n, ok.f)).toEqual({ status: "muted" });
    expect(ok.calls[0]).toMatchObject({ url: "https://hub.example/account/push/mutes", method: "PUT", body: { vault: "kitchen", source: "reminders" } });
    expect(await setMute(rec, "kitchen", "reminders", true, fake(403, { error: "shell_required", message: "only Parachute's own app" }).f)).toEqual({ status: "app_only" });
    expect(await setMute(rec, "kitchen", "", false, fake(400, { error: "invalid_request", message: "vault: the vault's name" }).f)).toEqual({ status: "refused", reason: "vault: the vault's name" });
    expect(await setMute(rec, "kitchen", "", false, (async () => { throw new TypeError("offline"); }) as typeof fetch)).toEqual({ status: "unreachable" });
  });
});
