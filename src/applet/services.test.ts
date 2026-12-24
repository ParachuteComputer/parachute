import { describe, expect, it } from "vitest";
import vectors from "./command-approval.json";
import fuzz from "./command-approval-fuzz.json";
import notifyCases from "./http-notify.json";
import oauthCases from "./http-oauth.json";
import { DENIED, NAMED_KINDS, checkFilters, checkPublish, deniedKind, httpNotifyOf, isCommandApproval, normalUrl, oauthOf, parseServices, requestUrl, serviceLines, servicesKeyPart, type HttpService, type RelayService } from "./services";
import { canonical, grantKey, grantLines, grantOf } from "./grant";
import { faceOf, faceTexts } from "./face";
import { sha256Hex } from "./needs";
import { parseManifest } from "./manifest";
import { readApplet } from "./discovery";
import { parseEnvelope } from "./contract";

const relay = (x: Record<string, unknown> = {}) => ({ id: "rooms", kind: "nostr-relay", url: "wss://relay.example", publish: [9, 7], media: true, ...x });
const http = (x: Record<string, unknown> = {}) => ({ id: "mail", kind: "http", url: "https://mail.example/mail/", auth: "nip98", ...x });
const parse = (xs: unknown, isHub?: (o: string) => boolean) => parseServices(xs, isHub);
const one = <T>(xs: unknown) => { const r = parse([xs]); if (!r.ok) throw new Error(r.error); return r.services[0] as T; };

describe("the declaration", () => {
  it("reads a relay and an http service, made plain", () => {
    const r = parse([relay({ url: "wss://Relay.Example.:443/" }), http({ url: "https://MAIL.example:443/mail/" })]);
    expect(r).toEqual({ ok: true, services: [
      { id: "rooms", kind: "nostr-relay", url: "wss://relay.example", publish: [7, 9], media: true, private: [] },
      { id: "mail", kind: "http", url: "https://mail.example/mail/", auth: "nip98" },
    ] });
  });
  it("is none when absent, and refuses the whole list for one bad service", () => {
    expect(parse(undefined)).toEqual({ ok: true, services: [] });
    expect(parse([relay(), http({ auth: "basic" })]).ok).toBe(false);
  });
  it.each([
    ["an unknown key", relay({ extra: 1 })],
    ["plain ws to another machine", relay({ url: "ws://relay.example" })],
    ["http to another machine", http({ url: "http://mail.example/mail/" })],
    ["a user in the url", http({ url: "https://me@mail.example/mail/" })],
    ["a query", http({ url: "https://mail.example/mail/?a=1" })],
    ["a dot segment", http({ url: "https://mail.example/a/../mail/" })],
    ["an encoded dot", http({ url: "https://mail.example/%2e%2e/mail/" })],
    ["a prefix without its slash", http({ url: "https://mail.example/mail" })],
    ["the profile", relay({ publish: [0] })],
    ["a gift wrap", relay({ publish: [1059] })],
    ["a sign-in", relay({ publish: [22242] })],
    ["an HTTP sign-in (NIP-98)", relay({ publish: [9, 27235] })],
    ["the relay list", relay({ publish: [10002] })],
    ["a room admin's deletion", relay({ publish: [9005] })],
    ["an approval", relay({ publish: [30479] })],
    ["remote signing", relay({ publish: [24133] })],
    ["a kind no event has", relay({ publish: [65536] })],
    ["a kind that isn't a number", relay({ publish: ["9"] })],
    ["too many kinds", relay({ publish: [1, 2, 5, 6, 7, 9, 16, 1063, 1068, 1111, 1311, 1617, 1618, 1619, 1621, 1984, 30023] })],
    ["a kind twice", relay({ publish: [9, 9] })],
    ["auth on a relay", relay({ auth: "nip98" })],
    ["publish on http", http({ publish: [9] })],
    ["a private note of another kind", relay({ private: [{ kind: 10000, d: "x:", t: "x" }] })],
    ["a private prefix without its colon", relay({ private: [{ kind: 30078, d: "read-state", t: "read-state" }] })],
    ["overlapping private prefixes", relay({ private: [{ kind: 30078, d: "a:", t: "a" }, { kind: 30078, d: "a:b:", t: "b" }] })],
    ["a hidden character", relay({ url: "wss://relay.example​" })],
  ])("refuses %s", (_why, x) => { expect(parse([x]).ok).toBe(false); });
  it("keeps room admin in its rooms, by one h tag", () => {
    const s = one<RelayService>(relay({ publish: [9000, 9002], rooms: [{ id: "garden", name: "Garden" }] }));
    for (const kind of [9000, 9002]) {
      expect(checkPublish(s, { kind, content: "", tags: [["h", "garden"], ["p", "ab".repeat(32), "member"]] }).ok, `kind ${kind}`).toBe(true);
      for (const tags of [[], [["h", "finance"]], [["h", "garden"], ["h", "finance"]]]) expect(checkPublish(s, { kind, content: "", tags }), `kind ${kind}`).toEqual({ ok: false, error: "it may post only in its rooms there" });
    }
    expect(checkPublish(s, { kind: 9007, content: "", tags: [["h", "garden"]] }).ok).toBe(false);
  });
  it("takes any kind its service declares, but none on the shell's deny list", () => {
    expect(one<RelayService>(relay({ publish: [30023, 1, 9] })).publish).toEqual([1, 9, 30023]);
    expect(parse([relay({ publish: [20002, 9100, 8999, 50000] })]).ok).toBe(true);
    expect(parse([relay({ publish: [1, 27235] })])).toEqual({ ok: false, error: "rooms: no applet may publish kind 27235: it would sign as you in a way the shell keeps for itself" });
    for (const k of [4, 41, 1985, 3063, 30000, 30001, 30003, 30024, 39999, 443, 30443, 2022, 34128, 0, 3, 62, 9734, 9735, 13194, 23194, 23195, 30078, 30480, 30617, 46042, 1630, 1633, 5000, 7000, 9001, 9003, 9004, 9005, 9006, 9008, 9009, 9010, 9029, 9030, 9033, 9035, 9036, 9040, 9044, 9099, 10000, 19999, 20000, 29999, 30174, 30179, 30620, 30622, 40000, 49999]) expect(deniedKind(k), `kind ${k}`).toBe(true);
    for (const k of [1, 1629, 1634, 4999, 7001, 8999, 9000, 9002, 9007, 9100, 20002, 30023, 40003, 50000]) expect(deniedKind(k), `kind ${k}`).toBe(false);
    // what a denied range lets through is said in words on the card
    for (const k of DENIED.except) expect(NAMED_KINDS[k], `kind ${k}`).toBeTruthy();
  });
  it("takes room admin (NIP-29 9007, 9000, 9002), but never making a room on a service limited to rooms", () => {
    expect(one<RelayService>(relay({ publish: [9, 7, 5, 40003, 20002, 9007, 9000, 9002] })).publish).toEqual([5, 7, 9, 9000, 9002, 9007, 20002, 40003]);
    expect(parse([relay({ publish: [9, 9000, 9002], rooms: [{ id: "garden", name: "Garden" }] })]).ok).toBe(true);
    expect(parse([relay({ publish: [9, 9007], rooms: [{ id: "garden", name: "Garden" }] })])).toEqual({ ok: false, error: "rooms: a service limited to rooms can't make rooms (kind 9007): a new room isn't one of them" });
    for (const k of [9001, 9005, 9008, 9009]) expect(parse([relay({ publish: [9, k] })])).toEqual({ ok: false, error: `rooms: no applet may publish kind ${k}: it would sign as you in a way the shell keeps for itself` });
  });
  it("takes plain http and ws to this device", () => {
    expect(parse([relay({ url: "ws://localhost:3871" }), http({ url: "http://127.0.0.1:8452/mail/" })]).ok).toBe(true);
  });
  it("refuses a Parachute hub, a relay's media origin included", () => {
    const hubs = ["https://hub.example", "https://relay.example"];
    expect(parse([http({ url: "https://hub.example/vault/" })], (o) => hubs.includes(o)).ok).toBe(false);
    expect(parse([relay()], (o) => hubs.includes(o)).ok).toBe(false);
    expect(parse([http()], (o) => hubs.includes(o)).ok).toBe(true);
  });
  it("names an id once", () => { expect(parse([relay(), relay({ url: "wss://b.example" })]).ok).toBe(false); });
  it("gives an applet in someone else's vault no service", () => {
    const row = { id: "n1", path: "Applets/Rooms", tags: ["applet"], metadata: { applet: { contract: 2, id: "rooms", name: "Rooms" }, services: [relay()] } };
    const mine = readApplet(row, "v", false);
    const theirs = readApplet(row, "v", true);
    expect(mine.ok && mine.entry.services.length).toBe(1);
    expect(theirs.ok && theirs.entry.services).toEqual([]);
    expect(theirs.ok && theirs.entry.servicesError).toMatch(/someone else's/);
  });
});

describe("the card and the key", () => {
  const m = (() => { const r = parseManifest({ contract: 2, id: "rooms", name: "Rooms", access: [{ vault: "here", allow: [{ path: "Rooms/", verbs: ["read"] }] }] }); if (!r.ok) throw new Error(r.error); return r.manifest; })();
  it("says each service, as whom, and where what it reads could go", () => {
    const lines = serviceLines([one<RelayService>(relay({ publish: [9, 7, 5, 20002], private: [{ kind: 30078, d: "read-state:", t: "read-state" }] })), one<HttpService>(http())]).map((l) => l.text);
    expect(lines).toEqual([
      "With your everyday key: sign in to relay.example as you",
      "With your everyday key: post as you in your rooms there: messages, reactions and typing",
      "With your everyday key: delete your messages and reactions there",
      "With your everyday key: send and open files there as you",
      "Keep private notes there (read-state:…), sealed to your key: other apps of yours may share them",
      "What it reads here could reach relay.example",
      "With your everyday key: send requests to mail.example signed as you",
      "What it reads here could reach mail.example",
    ]);
  });
  it("says every kind it posts: the named ones in words, any other as its number", () => {
    const lines = serviceLines([one<RelayService>(relay({ publish: [30023, 9, 1, 5, 20002] }))]).map((l) => l.text);
    expect(serviceLines([one<RelayService>(relay({ publish: [9, 40003, 5] }))]).map((l) => l.text)).toContain("With your everyday key: delete your messages and edits there");
    expect(lines).toContain("With your everyday key: post as you in your rooms there: messages and typing");
    expect(lines).toContain("With your everyday key: post as you anywhere there: articles (it can replace yours) and kind 1 events");
    expect(lines).toContain("With your everyday key: delete your messages, articles and kind 1 events there");
    expect(serviceLines([one<RelayService>(relay({ publish: [1, 5] }))]).map((l) => l.text)).toEqual(expect.arrayContaining([
      "With your everyday key: post as you anywhere there: kind 1 events", "With your everyday key: delete your kind 1 events there"]));
  });
  it("says room admin on a line of its own, never as posts, and never as something a deletion undoes", () => {
    const lines = serviceLines([one<RelayService>(relay({ publish: [9, 7, 5, 40003, 20002, 9007, 9000, 9002], media: false }))]);
    expect(lines.map((l) => l.text)).toEqual([
      "With your everyday key: sign in to relay.example as you",
      "With your everyday key: post as you in your rooms there: messages, reactions, edits of your messages and typing",
      "With your everyday key: manage rooms as you there: make rooms; add people and set or take away their roles, admin included; and change a room's name, who can see and join it, or whether it is archived",
      "With your everyday key: delete your messages, reactions and edits there",
      "What it reads here could reach relay.example",
    ]);
    expect(lines[2].stress).toBe(true);
    const scoped = serviceLines([one<RelayService>(relay({ publish: [9000], media: false, rooms: [{ id: "garden", name: "Garden" }] }))]).map((l) => l.text);
    expect(scoped).toContain("With your everyday key: manage rooms as you there, only in «Garden» (garden), named by the applet: add people and set or take away their roles, admin included");
    expect(serviceLines([one<RelayService>(relay({ publish: [9000, 9002], media: false }))]).map((l) => l.text)).toContain("With your everyday key: manage rooms as you there: add people and set or take away their roles, admin included; change a room's name, who can see and join it, or whether it is archived");
    expect(serviceLines([one<RelayService>(relay({ publish: [9002], media: false }))]).map((l) => l.text)).toContain("With your everyday key: manage rooms as you there: change a room's name, who can see and join it, or whether it is archived");
    for (const l of serviceLines([one<RelayService>(relay({ publish: [9, 9007, 9000, 9002] }))])) expect(l.text).not.toMatch(l.text.includes(": post as you") ? /make rooms|people|archive|kind 900\d/ : /kind 900\d/);
  });
  it("asks again when room admin is added or taken away, one kind at a time", async () => {
    const k = (publish: number[]) => grantKey(grantOf(m, "v", [], [], [one(relay({ publish }))]), "Applets/Rooms");
    const keys = await Promise.all([[9, 7], [9, 7, 9007], [9, 7, 9000], [9, 7, 9002], [9, 7, 9000, 9002], [9, 7, 9000, 9002, 9007]].map(k));
    expect(new Set(keys).size).toBe(keys.length);
  });
  it("says only room kinds stay in its rooms: a note or an article goes anywhere on the relay, whatever its h tag", () => {
    const lines = serviceLines([one<RelayService>(relay({ publish: [9, 1, 30023], rooms: [{ id: "garden", name: "Garden" }] }))]).map((l) => l.text);
    expect(lines).toContain("With your everyday key: post as you only in «Garden» (garden), named by the applet there: messages");
    expect(lines).toContain("With your everyday key: post as you anywhere there: articles (it can replace yours) and kind 1 events");
    expect(lines.some((l) => /only in «Garden».*(articles|kind 1)/.test(l))).toBe(false);
  });
  it("shows a look-alike host as written and as punycode, and a loopback one as on this device", () => {
    expect(serviceLines([one<HttpService>(http({ url: "https://аpple.example/x/", auth: "none" }))])[0].text).toBe("Send requests to аpple.example (xn--pple-43d.example)");
    expect(serviceLines([one<HttpService>(http({ url: "http://localhost:8452/mail/" }))])[0].text).toBe("With your everyday key: send requests to localhost:8452 on this device signed as you");
  });
  it("leaves the keys of applets without services as they were, and asks again for a changed address or kind", async () => {
    const plainKey = await grantKey(grantOf(m, "v", []), "Applets/Rooms");
    expect(await grantKey(grantOf(m, "v", [], [], []), "Applets/Rooms")).toBe(plainKey);
    const a = await grantKey(grantOf(m, "v", [], [], [one(relay())]), "Applets/Rooms");
    expect(a).not.toBe(plainKey);
    expect(await grantKey(grantOf(m, "v", [], [], [one(relay({ publish: [7, 9] }))]), "Applets/Rooms")).toBe(a);
    expect(await grantKey(grantOf(m, "v", [], [], [one(relay({ url: "wss://other.example" }))]), "Applets/Rooms")).not.toBe(a);
    expect(await grantKey(grantOf(m, "v", [], [], [one(relay({ publish: [9, 7, 5] }))]), "Applets/Rooms")).not.toBe(a);
    expect(await grantKey(grantOf(m, "v", [], [], [one(relay({ publish: [9, 7, 1] }))]), "Applets/Rooms")).not.toBe(a);
    expect(await grantKey(grantOf(m, "v", [], [], [one(relay({ media: false }))]), "Applets/Rooms")).not.toBe(a);
    expect(grantLines(grantOf(m, "v", [], [], [one(relay())]), "Applets/").some((l) => l.text === "With your everyday key: sign in to relay.example as you")).toBe(true);
  });
});

describe("the checks on each call", () => {
  const r = one<RelayService>(relay({ publish: [9, 5] }));
  const id = "a".repeat(64);
  it("takes NIP-01 filters and refuses the rest", () => {
    expect(checkFilters([{ kinds: [9], "#h": ["room"], limit: 50, since: 1 }]).ok).toBe(true);
    expect(checkFilters([]).ok).toBe(false);
    expect(checkFilters([{ limit: 501 }]).ok).toBe(false);
    expect(checkFilters([{ authors: ["npub1x"] }]).ok).toBe(false);
    expect(checkFilters([{ "#hh": ["x"] }]).ok).toBe(false);
    expect(checkFilters([{ evil: 1 }]).ok).toBe(false);
    expect(checkFilters(Array.from({ length: 11 }, () => ({ kinds: [9] }))).ok).toBe(false);
  });
  it("signs only its kinds, with no tag shaped like a sign-in", () => {
    expect(checkPublish(r, { kind: 9, content: "hi", tags: [["h", "room"], ["p", id]] }).ok).toBe(true);
    expect(checkPublish(r, { kind: 7, content: "+", tags: [] }).ok).toBe(false);
    expect(checkPublish(r, { kind: 22242, content: "", tags: [] }).ok).toBe(false);
    for (const t of ["u", "method", "payload", "challenge", "relay", "server", "expiration"]) expect(checkPublish(r, { kind: 9, content: "", tags: [[t, "x"]] }).ok).toBe(false);
    expect(checkPublish(r, { kind: 9, content: "x".repeat(64 * 1024 + 1), tags: [] }).ok).toBe(false);
    expect(checkPublish(r, { kind: 9, content: "", tags: [], pubkey: id }).ok).toBe(false);
    expect(checkPublish(r, { kind: 9, content: "{}", tags: [["t", "uni-sealed-enroll"]] }).ok).toBe(false);
  });
  it("signs an ordinary kind it declared, and never a denied one", () => {
    const blog = one<RelayService>(relay({ publish: [1, 30023] }));
    expect(checkPublish(blog, { kind: 30023, content: "# Beds", tags: [["d", "beds"]] }).ok).toBe(true);
    expect(checkPublish(blog, { kind: 1, content: "hi", tags: [] }).ok).toBe(true);
    expect(checkPublish(blog, { kind: 9, content: "hi", tags: [] }).ok).toBe(false);
    // a declaration that slipped past the parse is still refused at the call
    expect(checkPublish({ ...blog, publish: [27235] }, { kind: 27235, content: "", tags: [] }).ok).toBe(false);
  });
  it("deletes only by event id", () => {
    expect(checkPublish(r, { kind: 5, content: "", tags: [["e", id], ["h", "room"]] }).ok).toBe(true);
    expect(checkPublish(r, { kind: 5, content: "", tags: [["a", "30078:x:read-state:1"]] }).ok).toBe(false);
    expect(checkPublish(r, { kind: 5, content: "", tags: [["k", "30078"], ["e", id]] }).ok).toBe(false);
    expect(checkPublish(r, { kind: 5, content: "", tags: [["h", "room"]] }).ok).toBe(false);
  });
  it("keeps a request under the prefix on its origin", () => {
    const h = one<HttpService>(http());
    expect(requestUrl(h, "session")).toEqual({ ok: true, value: "https://mail.example/mail/session" });
    expect(requestUrl(h, "/jmap?x=1")).toEqual({ ok: true, value: "https://mail.example/mail/jmap?x=1" });
    expect(requestUrl(h, "//evil.example/x")).toEqual({ ok: true, value: "https://mail.example/mail//evil.example/x" });
    for (const bad of ["../account/mcp", "a/../../x", "%2e%2e/x", "a%2fb", "a\\b", "a#b", "a b", "./x", "a/%25"]) expect(requestUrl(h, bad).ok, bad).toBe(false);
  });
});

describe("the frame's envelope for services", () => {
  it("takes a request that subscribes to a few dozen rooms at once (its filters nest seven deep)", () => {
    const subs = Array.from({ length: 25 }, (_, i) => ({ sub: `s${i}`, filters: [{ kinds: [9, 5, 7, 40003, 9005], "#h": [crypto.randomUUID()], since: 1794937000 }, { kinds: [20002], "#h": [crypto.randomUUID()], since: 1794937000 }] }));
    expect(parseEnvelope({ uni: 1, id: "k1", ns: "services", method: "subscribe", params: { service: "rooms", subs } }).kind).toBe("uni");
  });
  it("lets bytes past the request's budget, within their own (200 MB for media upload/cleanImage, 25 MB for fetch)", () => {
    expect(parseEnvelope({ uni: 1, id: "k2", ns: "services", method: "upload", params: { service: "rooms", bytes: new ArrayBuffer(1024 * 1024), type: "image/png" } }).kind).toBe("uni");
    expect(parseEnvelope({ uni: 1, id: "k2b", ns: "services", method: "upload", params: { service: "rooms", bytes: new ArrayBuffer(30 * 1024 * 1024), type: "audio/mp4" } }).kind).toBe("uni");
    expect(parseEnvelope({ uni: 1, id: "k2c", ns: "services", method: "cleanImage", params: { bytes: new ArrayBuffer(30 * 1024 * 1024) } }).kind).toBe("uni");
    expect(parseEnvelope({ uni: 1, id: "k3", ns: "services", method: "upload", params: { service: "rooms", bytes: new ArrayBuffer(201 * 1024 * 1024), type: "audio/mp4" } })).toMatchObject({ kind: "bad", error: "too_large" });
    expect(parseEnvelope({ uni: 1, id: "k3b", ns: "services", method: "cleanImage", params: { bytes: new ArrayBuffer(201 * 1024 * 1024) } })).toMatchObject({ kind: "bad", error: "too_large" });
    expect(parseEnvelope({ uni: 1, id: "k3c", ns: "services", method: "fetch", params: { service: "mail", path: "send", method: "POST", bytes: new ArrayBuffer(26 * 1024 * 1024) } })).toMatchObject({ kind: "bad", error: "too_large" });
    // bytes ride only where a call takes them: services, app (save) and vault (attach)
    expect(parseEnvelope({ uni: 1, id: "k4", ns: "theme", method: "x", params: { bytes: new ArrayBuffer(10) } })).toMatchObject({ kind: "bad" });
  });
});

describe("the keyring's additions (docs/design/KEYRING.md)", () => {
  const uni = "b".repeat(64), other = "c".repeat(64);
  const garden = { id: "3f2a1b2c-0000-4000-8000-000000000001", name: "Garden" };
  const scoped = () => one<RelayService>(relay({ publish: [9, 7, 40003, 5], rooms: [garden], approvals: { from: [uni] }, notify: { mentions: true, from: [uni] } }));
  it("reads rooms, approvals, notify and approve, and refuses them malformed", () => {
    const s = scoped();
    expect(s.rooms).toEqual([garden]);
    expect(s.approvals).toEqual({ from: [uni] });
    expect(s.notify).toEqual({ mentions: true, from: [uni] });
    expect(one<HttpService>(http({ approve: { field: "op", ops: ["send.approve"] } })).approve).toEqual({ field: "op", ops: ["send.approve"] });
    for (const bad of [
      relay({ rooms: [] }), relay({ rooms: [{ id: "a b", name: "x" }] }), relay({ rooms: [garden, garden] }), relay({ rooms: [{ id: "x", name: "a«b" }] }),
      relay({ approvals: { from: [] } }), relay({ approvals: { from: ["npub1x"] } }), relay({ approvals: { from: [uni], extra: 1 } }), relay({ approvals: { from: [uni, uni] } }),
      relay({ notify: {} }), relay({ notify: { mentions: "yes" } }), relay({ notify: { from: Array(5).fill(0).map((_, i) => String(i).repeat(64)) } }),
      http({ approve: { path: "op", ops: ["send.approve"] } }), http({ auth: "none", approve: { field: "op", ops: ["x"] } }), http({ approve: { field: "op", ops: [] } }),
    ]) expect(parse([bad]).ok, JSON.stringify(bad)).toBe(false);
  });
  it("names each key on the card, the approvals line apart and in words, approvers by the device's list", () => {
    const lines = serviceLines([scoped()], { approverName: (h) => (h === uni ? "Uni" : null) }).map((l) => l.text);
    expect(lines).toContain("With your everyday key: post as you only in «Garden» (3f2a1b2c…), named by the applet there: messages, reactions and edits of your messages");
    expect(lines).toContain("High risk. With your key: answer approval cards and secret requests there from Uni. Powerful ones ask for your device unlock");
    expect(lines).toContain("Tell you about messages only in «Garden» (3f2a1b2c…), named by the applet there that name you, and every message from Uni, even when Parachute is closed");
    const unknown = serviceLines([one<RelayService>(relay({ approvals: { from: [other] } }))]).map((l) => l.text).join("\n");
    expect(unknown).toMatch(/from a key you haven't trusted on this device \(npub1/);
    expect(serviceLines([one<HttpService>(http({ approve: { field: "op", ops: ["send.approve"] } }))]).map((l) => l.text)).toContain("High risk. With your key: sign its send.approve requests to mail.example with your approval key");
    // any op, and several: the same words, the ops as named
    expect(serviceLines([one<HttpService>(http({ approve: { field: "op", ops: ["job.run", "send.approve"] } }))]).map((l) => l.text)).toContain("High risk. With your key: sign its job.run and send.approve requests to mail.example with your approval key");
  });
  it("keeps the keys of grants made before, and asks again for any change to rooms, approvers, notify or approve", async () => {
    const m = (() => { const r = parseManifest({ contract: 2, id: "rooms", name: "Rooms", access: [{ vault: "here", allow: [{ path: "Rooms/", verbs: ["read"] }] }] }); if (!r.ok) throw new Error(r.error); return r.manifest; })();
    const k = (x: Record<string, unknown>) => grantKey(grantOf(m, "v", [], [], [one(relay(x))]), "Applets/Rooms");
    const base = await k({});
    const variants = [{ rooms: [garden] }, { rooms: [{ ...garden, name: "Finance" }] }, { approvals: { from: [uni] } }, { approvals: { from: [other] } }, { notify: { mentions: true } }, { notify: { mentions: true, from: [uni] } }];
    const keys = await Promise.all(variants.map(k));
    expect(new Set([base, ...keys]).size).toBe(variants.length + 1);
    const hk = (x: Record<string, unknown>) => grantKey(grantOf(m, "v", [], [], [one(http(x))]), "Applets/Rooms");
    expect(await hk({})).not.toBe(await hk({ approve: { field: "op", ops: ["send.approve"] } }));
  });
  it("keeps a scoped applet's filters and posts inside its rooms", () => {
    const s = scoped();
    const id = "a".repeat(64);
    expect(checkFilters([{ kinds: [9], "#h": [garden.id] }], s.rooms).ok).toBe(true);
    expect(checkFilters([{ kinds: [39000], "#d": [garden.id] }], s.rooms).ok).toBe(true);
    expect(checkFilters([{ kinds: [0], authors: [id] }], s.rooms).ok).toBe(true);
    for (const f of [{ kinds: [9] }, { kinds: [9], "#h": ["other"] }, { kinds: [9], "#h": [garden.id, "other"] }, { kinds: [9], "#h": [garden.id], search: "x" }, { ids: [id] }, { authors: [id] },
      { kinds: [9, 0], authors: [id] }, { kinds: [39002], "#p": [id] }, { kinds: [9], "#d": [garden.id] }, { kinds: [39000], "#d": ["other"] }])
      expect(checkFilters([f], s.rooms).ok, JSON.stringify(f)).toBe(false);
    expect(checkPublish(s, { kind: 9, content: "hi", tags: [["h", garden.id]] }).ok).toBe(true);
    expect(checkPublish(s, { kind: 9, content: "hi", tags: [["h", "other"]] }).ok).toBe(false);
    expect(checkPublish(s, { kind: 9, content: "hi", tags: [] }).ok).toBe(false);
    expect(checkPublish(s, { kind: 9, content: "hi", tags: [["h", garden.id], ["h", "other"]] }).ok).toBe(false);
    expect(checkPublish(s, { kind: 7, content: "+", tags: [["e", id], ["h", garden.id]] }).ok).toBe(true);
  });
});

describe("an http service narrowed to some methods (T-676)", () => {
  const m = (() => { const r = parseManifest({ contract: 2, id: "people", name: "People", access: [{ vault: "here", allow: [{ path: "People/", verbs: ["read"] }] }] }); if (!r.ok) throw new Error(r.error); return r.manifest; })();
  const people = (x: Record<string, unknown> = {}) => http({ id: "people", url: "https://msg.example/msg/v1/people/", ...x });
  it("reads methods made upper case, each once and sorted, and refuses any other shape", () => {
    expect(one<HttpService>(people({ methods: ["get"] })).methods).toEqual(["GET"]);
    expect(one<HttpService>(people({ methods: ["post", "GET", "get", "Head"] })).methods).toEqual(["GET", "HEAD", "POST"]);
    expect(one<HttpService>(people()).methods).toBeUndefined();
    expect(one<HttpService>(people({ methods: ["GET", "POST"], approve: { field: "op", ops: ["send.approve"] } })).methods).toEqual(["GET", "POST"]);
    for (const bad of [people({ methods: [] }), people({ methods: "GET" }), people({ methods: ["TRACE"] }), people({ methods: ["GET", "CONNECT"] }), people({ methods: [1] }),
      people({ methods: ["GET "] }), people({ methods: ["poſt"] }), people({ methods: ["GET", "HEAD"], approve: { field: "op", ops: ["send.approve"] } }), people({ methods: ["GET"], join: { field: "op", ops: ["mesh.join"] } }), people({ methods: null }), people({ methods: Array(13).fill("GET") }), relay({ methods: ["GET"] })]) expect(parse([bad]).ok, JSON.stringify(bad)).toBe(false);
  });
  it("says on the card which methods and under which path, in every auth; without methods, the words as before", () => {
    const lines = (x: Record<string, unknown>) => serviceLines([one<HttpService>(people(x))]).map((l) => l.text)[0];
    expect(lines({ methods: ["GET"] })).toBe("With your everyday key: send only GET requests to msg.example, under /msg/v1/people/, signed as you");
    expect(lines({ methods: ["HEAD", "GET"] })).toBe("With your everyday key: send only GET and HEAD requests to msg.example, under /msg/v1/people/, signed as you");
    // as before methods: a card kept with an approval marks nothing new (face.ts changeOf)
    expect(lines({})).toBe("With your everyday key: send requests to msg.example signed as you");
    expect(lines({ auth: "token" })).toBe("Use a token you give it for msg.example");
    expect(lines({ url: "https://msg.example/", methods: ["GET"] })).toBe("With your everyday key: send only GET requests to msg.example signed as you");
    expect(lines({ url: "https://msg.example/" })).toBe("With your everyday key: send requests to msg.example signed as you");
    expect(lines({ auth: "token", methods: ["GET"] })).toBe("Use a token you give it for only GET requests to msg.example, under /msg/v1/people/");
    expect(lines({ auth: "none", methods: ["GET"] })).toBe("Send only GET requests to msg.example, under /msg/v1/people/");
    // the card's face says the same, beside the host
    const face = (x: Record<string, unknown>) => faceTexts(faceOf(grantOf(m, "v", [], [], [one(people(x))]), "Applets/"));
    expect(face({ methods: ["GET"] })).toContain("As you on msg.example (your everyday key): sends only GET requests, under /msg/v1/people/, signed as you. What it reads can go there.");
    expect(face({})).toContain("As you on msg.example (your everyday key): sends requests signed as you. What it reads can go there.");
    expect(face({ auth: "token" })).toContain("With a token you give it, sends requests to msg.example. What it reads can go there.");
    expect(face({ auth: "none" })).toContain("Sends requests to msg.example. What it reads can go there.");
    expect(face({ url: "https://msg.example/" })).toContain("As you on msg.example (your everyday key): sends requests signed as you. What it reads can go there.");
    expect(face({ auth: "none", methods: ["GET", "HEAD"] })).toContain("Sends only GET and HEAD requests to msg.example, under /msg/v1/people/. What it reads can go there.");
    expect(face({ auth: "token", methods: ["GET"] })).toContain("With a token you give it, sends only GET requests to msg.example, under /msg/v1/people/. What it reads can go there.");
  });
  it("keeps the key of a grant without methods byte for byte, and asks again when methods are added or widened", async () => {
    const k = (x: Record<string, unknown>) => grantKey(grantOf(m, "v", [], [], [one(people(x))]), "Applets/People");
    const s = one<HttpService>(people());
    // the key as it was computed before methods existed (this commit's parent): its services part, written out
    const before = await sha256Hex(canonical({ v: 3, note: "Applets/People", applet: "people", vault: "v", allow: [canonical({ path: "People/", verbs: ["read"] })], opens: [],
      services: [{ id: s.id, kind: "http", url: s.url, auth: "nip98" }] }));
    expect(await k({})).toBe(before);
    const get = await k({ methods: ["GET"] });
    expect(get).not.toBe(before);
    expect(await k({ methods: ["get", "GET"] })).toBe(get);
    const both = await k({ methods: ["GET", "POST"] });
    expect(both).not.toBe(get);
    expect(await k({ methods: ["POST", "get"] })).toBe(both);
  });
});

describe("notifications through a push gateway (docs/design/SERVICES.md)", () => {
  const gw = (gateway: unknown) => relay({ notify: { mentions: true, gateway } });
  it("reads the gateway like an http service's url, and never a hub", () => {
    expect(one<RelayService>(gw("https://Push.Example./")).notify).toEqual({ mentions: true, from: [], gateway: "https://push.example/" });
    expect(one<RelayService>(gw("http://localhost:8790/")).notify?.gateway).toBe("http://localhost:8790/");
    expect(one<RelayService>(gw("https://push.example")).notify?.gateway).toBe("https://push.example/");
    for (const bad of ["http://push.example/", "https://push.example/push", "https://push.example/a?x=1", "https://u@push.example/", "wss://push.example/", 5, ""])
      expect(parse([gw(bad)]).ok, String(bad)).toBe(false);
    expect(parse([gw("https://hub.example/")], (o) => o === "https://hub.example").ok).toBe(false);
  });
  it("says on the card whom it goes through and what that server gets", () => {
    const lines = serviceLines([one<RelayService>(gw("https://push.example/"))]).map((l) => l.text);
    expect(lines).toContain("Tell you about messages in your rooms there that name you, even when Parachute is closed, through push.example");
    expect(lines).toContain("push.example gets your public key and where to reach this phone. It reads the rooms their admins added it to, and sends this phone only which room and message, sealed");
    expect(serviceLines([one<RelayService>(relay({ notify: { mentions: true } }))]).map((l) => l.text).join("\n")).not.toMatch(/gets your public key/);
  });
  it("keeps the key of a grant without a gateway exactly as before, and asks again for a new gateway", async () => {
    const [plain] = servicesKeyPart([one<RelayService>(relay({ notify: { mentions: true } }))]) as { notify: unknown }[];
    expect(plain.notify).toEqual({ mentions: true, from: [] });
    const m = (() => { const r = parseManifest({ contract: 2, id: "rooms", name: "Rooms", access: [{ vault: "here", allow: [{ path: "Rooms/", verbs: ["read"] }] }] }); if (!r.ok) throw new Error(r.error); return r.manifest; })();
    const k = (x: Record<string, unknown>) => grantKey(grantOf(m, "v", [], [], [one(relay(x))]), "Applets/Rooms");
    const keys = await Promise.all([k({ notify: { mentions: true } }), k({ notify: { mentions: true, gateway: "https://push.example/" } }), k({ notify: { mentions: true, gateway: "https://other.example/" } })]);
    expect(new Set(keys).size).toBe(3);
  });
});

describe("a bot's approval, read as leniently as the bot reads it", () => {
  it("catches /approve and /deny behind white space, controls, invisible characters and leading mentions (the vectors Rust's test reads too)", () => {
    for (const t of vectors.approves) expect(isCommandApproval(t), JSON.stringify(t)).toBe(true);
    for (const t of vectors.fine) expect(isCommandApproval(t), JSON.stringify(t)).toBe(false);
  });
  it("gives the answers Rust's test holds it to, on a few thousand mixed strings", () => {
    for (const [t, want] of fuzz as [string, boolean][]) expect(isCommandApproval(t), JSON.stringify(t)).toBe(want);
  });
});

describe("signing in with OAuth (auth: oauth2)", () => {
  const matrix = (x: Record<string, unknown> = {}) => ({ id: "chat", kind: "http", url: "https://matrix.example/_matrix/client/v3/", auth: "oauth2", methods: ["GET", "PUT"],
    oauth: { issuer: "https://account.matrix.example/", scope: ["urn:matrix:client:api:*", "urn:matrix:client:device:{device}"] }, ...x });
  it("reads and refuses the same cases as oauth2.rs (http-oauth.json)", () => {
    for (const c of oauthCases.cases) {
      const raw: Record<string, unknown> = { id: "chat", kind: "http", url: "https://matrix.example/_matrix/client/v3/", auth: "oauth2", ...c.with };
      const r = parse([raw]);
      expect(r.ok, JSON.stringify(c.with)).toBe(c.oauth !== null);
      if (c.oauth === null) continue;
      expect((one(raw) as HttpService).oauth, JSON.stringify(c.with)).toEqual(c.oauth);
      expect(oauthOf(raw.oauth, new URL(raw.url as string))).toEqual({ ok: true, value: c.oauth });
    }
  });
  it("is never a Parachute hub, as the server or as where it signs in", () => {
    for (const hub of ["https://matrix.example", "https://account.matrix.example"]) {
      const r = parse([matrix()], (o) => o === hub);
      expect(r.ok ? "" : r.error, hub).toMatch(/is a Parachute hub/);
    }
  });
  it("is in the grant's key: another issuer, scope, prefix or methods asks again, and a grant made before it holds", () => {
    const key = (raw: Record<string, unknown>) => JSON.stringify(servicesKeyPart([one<HttpService>(raw)]));
    const was = key(matrix());
    expect(key(matrix({ oauth: { issuer: "https://account.matrix.example/", scope: ["urn:matrix:client:device:{device}", "urn:matrix:client:api:*"] } })), "the same words in another order").toBe(was);
    for (const change of [{ oauth: { issuer: "https://account.matrix.example", scope: ["urn:matrix:client:api:*", "urn:matrix:client:device:{device}"] } }, { oauth: { issuer: "https://account.matrix.example/", scope: ["urn:matrix:client:api:*"] } },
      { url: "https://matrix.example/_matrix/client/" }, { methods: ["GET"] }]) expect(key(matrix(change)), JSON.stringify(change)).not.toBe(was);
    expect(key(http())).not.toContain("oauth");
  });
  it("says the server, what the sign-in covers, what holds the applet to less, and where what it reads can go", () => {
    expect(serviceLines([one<HttpService>(matrix())])).toEqual([
      { text: "Sign in to matrix.example as you, on account.matrix.example's page. That sign-in covers your whole account there. Parachute holds this applet to GET and PUT requests to matrix.example, under /_matrix/client/v3/", stress: true },
      { text: "What it reads here could reach matrix.example", stress: true }]);
    // elsewhere the scope's own words, and the same address said once; no methods, no claim of any
    expect(serviceLines([one<HttpService>(matrix({ methods: undefined, url: "https://files.example/", oauth: { issuer: "https://files.example", scope: ["files.read", "openid"] } }))])[0].text)
      .toBe("Sign in to files.example as you, on its own page. That sign-in asks for files.read and openid. Parachute holds this applet to requests to files.example");
    // a word beside Matrix's own is never folded into "your whole account"
    expect(serviceLines([one<HttpService>(matrix({ oauth: { issuer: "https://account.matrix.example/", scope: ["urn:matrix:client:api:*", "urn:matrix:client:device:{device}", "urn:synapse:admin:*"] } }))])[0].text)
      .toContain("That sign-in covers your whole account there and asks for urn:synapse:admin:*.");
  });
});

describe("notify on an http service: read, held to its rules, acted on (T-668 1.1, 1.3)", () => {
  const door = (x: Record<string, unknown> = {}) => http({ id: "door", url: "https://door.example/msg/v1/", ...x });
  it("reads and refuses the same cases as services.rs (http-notify.json)", () => {
    for (const c of notifyCases.cases) {
      const raw = door(c.with);
      const r = parse([raw]);
      expect(r.ok, JSON.stringify(c.with)).toBe(c.notify !== null);
      if (c.notify === null) continue;
      const u = normalUrl(raw.url, ["https", "http"], true);
      if (!u.ok) throw new Error(u.error);
      expect(httpNotifyOf((raw as Record<string, unknown>).notify, u.value, raw.auth), JSON.stringify(c.with)).toEqual({ ok: true, value: c.notify });
    }
  });
  it("says why: nip98 only, and no words to another origin's gateway", () => {
    const why = (x: Record<string, unknown>) => { const r = parse([door(x)]); return r.ok ? "" : r.error; };
    expect(why({ auth: "token", notify: {} })).toMatch(/notify needs auth nip98/);
    expect(why({ notify: { gateway: "https://push.example/" } })).toMatch(/another origin.*detail: none/);
    expect(why({ notify: { detail: "full" } })).toMatch(/none, sender or preview/);
    expect(why({ notify: { gateway: "https://hub.example/push/", detail: "none" } })).toBe("");
    expect(parse([door({ notify: { gateway: "https://hub.example/push/", detail: "none" } })], (o) => o === "https://hub.example").ok).toBe(false);
    // a service on a hub is refused for that, not for its default gateway there
    const onHub = parse([door({ url: "https://hub.example/x/", notify: {} })], (o) => o === "https://hub.example");
    expect(onHub.ok ? "" : onHub.error).toMatch(/that address is a Parachute hub/);
    expect(why({ notify: { gateway: "https://door.example/push" } })).toMatch(/a gateway's url ends in \//);
  });
  it("is on the service, its card and its grant key only when declared: a grant made before it holds", async () => {
    const m = (() => { const r = parseManifest({ contract: 2, id: "door", name: "Door", access: [{ vault: "here", allow: [{ path: "Door/", verbs: ["read"] }] }] }); if (!r.ok) throw new Error(r.error); return r.manifest; })();
    const k = (x: Record<string, unknown>) => grantKey(grantOf(m, "v", [], [], [one(door(x))]), "Applets/Door");
    const without = one<HttpService>(door());
    expect(without.notify).toBeUndefined();
    // the key as it was before notify was read on an http service (9870fd32), written out
    const before = await sha256Hex(canonical({ v: 3, note: "Applets/Door", applet: "door", vault: "v", allow: [canonical({ path: "Door/", verbs: ["read"] })], opens: [],
      services: [{ id: "door", kind: "http", url: "https://door.example/msg/v1/", auth: "nip98" }] }));
    expect(await k({})).toBe(before);
    const keys = new Set<string>();
    for (const notify of [{}, { detail: "preview" }, { gateway: "https://push.example/", detail: "none" }]) {
      const s = one<HttpService>(door({ notify }));
      expect(s.notify).toEqual(httpNotifyOf(notify, new URL("https://door.example/msg/v1/"), "nip98").ok ? (httpNotifyOf(notify, new URL("https://door.example/msg/v1/"), "nip98") as { value: unknown }).value : null);
      const key = await k({ notify });
      expect(key).not.toBe(before);
      keys.add(key);
      const lines = serviceLines([s]).map((l) => l.text);
      expect(lines.length).toBe(serviceLines([without]).length + 2);
      expect(lines.join("\n")).toMatch(/even when Parachute is closed, through/);
      expect(lines.join("\n")).toMatch(/gets your public key and where to reach this phone/);
    }
    expect(keys.size, "a changed gateway or detail asks again").toBe(3);
    expect(serviceLines([one<HttpService>(door({ notify: { detail: "none" } }))]).map((l) => l.text).join("\n")).toMatch(/only that something is new, no words/);
    // methods still narrow it, beside notify
    expect(one<HttpService>(door({ methods: ["get"], notify: {} })).methods).toEqual(["GET"]);
  });
});
