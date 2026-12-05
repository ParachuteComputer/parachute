// Comms v1 (applets/comms.tsx): pure Matrix protocol helpers extracted directly from the shipped applet and tested
// against every requirement in BRIEF-T580-comms-v1.md: bridge network classification, human display name resolution,
// timeline folding (edits, redactions, reactions, replies), single-sync + incremental sync merging, safe mxc://
// media paths, bounded LRU blob eviction, and safety invariants (no raw HTML, no token leakage, no automatic m.read).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { transform } from "sucrase";
import { requestUrl, type HttpService } from "./services";

const APPLET_PATH = join(__dirname, "../../applets/comms.tsx");
const MANIFEST_PATH = join(__dirname, "../../applets/comms.json");

function loadCommsModule() {
  const src = readFileSync(APPLET_PATH, "utf8");
  const js = transform(src, { transforms: ["typescript", "jsx", "imports"], jsxRuntime: "classic", production: true }).code;
  const mod = { exports: {} as Record<string, any> };
  const stubReact = {
    createElement: (type: any, props: any, ...children: any[]) => ({ type, props: { ...props, children } }),
    Fragment: "Fragment",
    useState: (v: any) => [typeof v === "function" ? v() : v, () => {}],
    useEffect: () => {},
    useLayoutEffect: () => {},
    useMemo: (f: any) => f(),
    useRef: (v: any) => ({ current: v }),
    useCallback: (f: any) => f,
  };
  const stubParachute = new Proxy(
    {},
    { get: (_t, prop) => (typeof prop === "string" ? prop : undefined) },
  );
  const req = (id: string) => {
    if (id === "react") return stubReact;
    if (id === "parachute") return stubParachute;
    throw new Error(`unexpected require(${id}) in comms.tsx`);
  };
  new Function("require", "module", "exports", js)(req, mod, mod.exports);
  return { src, exports: mod.exports };
}

const HTTP_SVC: HttpService = {
  id: "matrix",
  kind: "http",
  url: "https://matrix.example/_matrix/client/",
  auth: "token",
};

describe("Comms v1 pure Matrix helpers", () => {
  test("1. network classification from m.bridge state events and bridge-bot management rooms", () => {
    const { exports: m } = loadCommsModule();
    const { classifyNetwork } = m;

    // Standard mautrix m.bridge protocol.id mappings
    expect(classifyNetwork({ bridge: { protocol: { id: "signal", displayname: "Signal" }, channel: { id: "c1" } } })).toEqual({ network: "signal", isBridgeBot: false });
    expect(classifyNetwork({ bridge: { protocol: { id: "telegram", displayname: "Telegram" }, channel: { id: "c2" } } })).toEqual({ network: "telegram", isBridgeBot: false });
    expect(classifyNetwork({ bridge: { protocol: { id: "whatsapp", displayname: "WhatsApp" }, channel: { id: "c3" } } })).toEqual({ network: "whatsapp", isBridgeBot: false });
    expect(classifyNetwork({ bridge: { protocol: { id: "gmessages", displayname: "Google Messages" }, channel: { id: "c4" } } })).toEqual({ network: "sms", isBridgeBot: false });
    expect(classifyNetwork({ bridge: { protocol: { id: "sms" }, channel: { id: "c5" } } })).toEqual({ network: "sms", isBridgeBot: false });
    expect(classifyNetwork({ bridge: { protocol: { id: "phone" }, channel: { id: "c6" } } })).toEqual({ network: "sms", isBridgeBot: false });
    expect(classifyNetwork({ bridge: { protocol: { id: "instagram", displayname: "Instagram" }, channel: { id: "c7" } } })).toEqual({ network: "instagram", isBridgeBot: false });
    expect(classifyNetwork({ bridge: { protocol: { id: "facebook", displayname: "Facebook Messenger" }, channel: { id: "c8" } } })).toEqual({ network: "messenger", isBridgeBot: false });
    expect(classifyNetwork({ bridge: { protocol: { id: "messenger" }, channel: { id: "c9" } } })).toEqual({ network: "messenger", isBridgeBot: false });
    // mautrix-meta distinguishes Instagram vs Messenger via displayname or id
    expect(classifyNetwork({ bridge: { protocol: { id: "meta", displayname: "Instagram" }, channel: { id: "c10" } } })).toEqual({ network: "instagram", isBridgeBot: false });
    expect(classifyNetwork({ bridge: { protocol: { id: "meta", displayname: "Messenger" }, channel: { id: "c11" } } })).toEqual({ network: "messenger", isBridgeBot: false });

    // Plain Matrix fallback when m.bridge is absent
    expect(classifyNetwork({
      bridge: null,
      me: "@aaron:unforced.org",
      heroes: ["@mira:unforced.org"],
      members: { "@mira:unforced.org": { displayname: "Mira" } },
    })).toEqual({ network: "matrix", isBridgeBot: false });

    // Bridged room that ALSO contains the bridgebot as a member is a real bridged room, NOT a management room
    expect(classifyNetwork({
      bridge: { protocol: { id: "signal" }, bridgebot: "@signalbot:unforced.org", channel: { id: "sig-1" } },
      me: "@aaron:unforced.org",
      heroes: ["@signalbot:unforced.org", "@signal_12345:unforced.org"],
      members: {
        "@signalbot:unforced.org": { displayname: "Signal bridge bot" },
        "@signal_12345:unforced.org": { displayname: "Mira" },
      },
    })).toEqual({ network: "signal", isBridgeBot: false });

    // Bridge-bot management room (no m.bridge, sole non-me hero is a bridge bot): under the bot's own network
    for (const [bot, network] of [
      ["@signalbot:unforced.org", "signal"], ["@whatsappbot:unforced.org", "whatsapp"], ["@telegrambot:unforced.org", "telegram"],
      ["@gmessagesbot:unforced.org", "sms"], ["@metabot:unforced.org", "matrix"], ["@instagrambot:unforced.org", "instagram"],
      ["@mautrix-facebookbot:unforced.org", "messenger"],
    ]) {
      expect(classifyNetwork({
        bridge: null,
        me: "@aaron:unforced.org",
        heroes: [bot],
        members: { [bot]: { displayname: "Bridge bot" } },
      }), bot).toEqual({ network, isBridgeBot: true });
    }

    // Bridge-bot management room where m.bridge exists without a channel and only bridgebot is present
    expect(classifyNetwork({
      bridge: { protocol: { id: "signal" }, bridgebot: "@signalbot:unforced.org" },
      me: "@aaron:unforced.org",
      heroes: ["@signalbot:unforced.org"],
      members: { "@signalbot:unforced.org": { displayname: "Signal bridge bot" } },
    })).toEqual({ network: "signal", isBridgeBot: true });
  });

  test("2. room display name and avatar resolution follows strict priority order", () => {
    const { exports: m } = loadCommsModule();
    const { resolveRoomDisplay } = m;

    // Priority 1: m.room.name wins over hero displayname and alias
    expect(resolveRoomDisplay({
      roomId: "!r1:unforced.org",
      roomName: "Family Group",
      canonicalAlias: "#family:unforced.org",
      roomAvatar: "mxc://unforced.org/roompic",
      heroes: ["@signal_123:unforced.org"],
      members: { "@signal_123:unforced.org": { displayname: "Mira", avatar_url: "mxc://unforced.org/mira" } },
      me: "@aaron:unforced.org",
    })).toEqual({ displayName: "Family Group", avatarUrl: "mxc://unforced.org/roompic", initials: "FG" });

    // Priority 2: DM hero displayname (ignoring me and bridgebot) wins over alias and raw @signal_12345:host
    expect(resolveRoomDisplay({
      roomId: "!r2:unforced.org",
      roomName: null,
      canonicalAlias: "#fallback:unforced.org",
      heroes: ["@signalbot:unforced.org", "@signal_12345:unforced.org"],
      members: {
        "@signalbot:unforced.org": { displayname: "Signal bridge bot" },
        "@signal_12345:unforced.org": { displayname: "Mira Chen", avatar_url: "mxc://unforced.org/mirapic" },
      },
      me: "@aaron:unforced.org",
      bridgebot: "@signalbot:unforced.org",
    })).toEqual({ displayName: "Mira Chen", avatarUrl: "mxc://unforced.org/mirapic", initials: "MC" });

    // Multi-hero group without explicit m.room.name
    expect(resolveRoomDisplay({
      roomId: "!r3:unforced.org",
      heroes: ["@u1:unforced.org", "@u2:unforced.org"],
      members: {
        "@u1:unforced.org": { displayname: "Mira" },
        "@u2:unforced.org": { displayname: "Sam" },
      },
      me: "@aaron:unforced.org",
    }).displayName).toBe("Mira, Sam");

    // Priority 3: canonical alias when no m.room.name and no hero displayname
    expect(resolveRoomDisplay({
      roomId: "!r4:unforced.org",
      canonicalAlias: "#design:unforced.org",
      heroes: ["@signal_999:unforced.org"],
      members: {},
      me: "@aaron:unforced.org",
    })).toEqual({ displayName: "#design", avatarUrl: null, initials: "D" });

    // Priority 4: cleaned localpart fallback (never raw @signal_12345:unforced.org)
    const fallback = resolveRoomDisplay({
      roomId: "!r5:unforced.org",
      heroes: ["@signal_mira_chen:unforced.org"],
      members: {},
      me: "@aaron:unforced.org",
    });
    expect(fallback.displayName).not.toContain("@");
    expect(fallback.displayName).not.toContain(":unforced.org");
    expect(fallback.displayName.toLowerCase()).toContain("mira");

    // Empty metadata never exposes raw !roomId:host
    const empty = resolveRoomDisplay({
      roomId: "!opaque123:unforced.org",
      members: {},
      me: "@aaron:unforced.org",
      isDirect: true,
    });
    expect(empty.displayName).not.toContain("!opaque123");
    expect(empty.displayName).toBe("Direct message");

    // Invalid avatar mxc:// is ignored safely
    expect(resolveRoomDisplay({
      roomId: "!r6:unforced.org",
      roomName: "Safe",
      roomAvatar: "https://evil.example/a.png",
      me: "@aaron:unforced.org",
    }).avatarUrl).toBeNull();
  });

  test("3. timeline folding: m.replace (same-sender), redactions, reactions, and reply lookup", () => {
    const { exports: m } = loadCommsModule();
    const { foldTimeline } = m;
    const me = "@aaron:unforced.org";

    const events = [
      // Original message
      {
        event_id: "$m1",
        type: "m.room.message",
        sender: "@mira:unforced.org",
        origin_server_ts: 1000,
        content: { msgtype: "m.text", body: "Meet at 5?", formatted_body: "<img src=x onerror=alert(1)>Meet at 5?" },
      },
      // Spoofed edit from ANOTHER sender -> MUST be ignored
      {
        event_id: "$e_spoof",
        type: "m.room.message",
        sender: "@mallory:unforced.org",
        origin_server_ts: 1100,
        content: {
          msgtype: "m.text",
          body: "* Meet at 9pm",
          "m.new_content": { msgtype: "m.text", body: "Meet at 9pm" },
          "m.relates_to": { rel_type: "m.replace", event_id: "$m1" },
        },
      },
      // Legitimate edit from same sender -> applied and marked edited
      {
        event_id: "$e1",
        type: "m.room.message",
        sender: "@mira:unforced.org",
        origin_server_ts: 1200,
        content: {
          msgtype: "m.text",
          body: "* Meet at 6?",
          "m.new_content": { msgtype: "m.text", body: "Meet at 6?" },
          "m.relates_to": { rel_type: "m.replace", event_id: "$m1" },
        },
      },
      // Reactions to $m1 (with duplicate from same sender + one later redacted)
      {
        event_id: "$rx1",
        type: "m.reaction",
        sender: me,
        origin_server_ts: 1300,
        content: { "m.relates_to": { rel_type: "m.annotation", event_id: "$m1", key: "👍" } },
      },
      {
        event_id: "$rx1_dup",
        type: "m.reaction",
        sender: me,
        origin_server_ts: 1310,
        content: { "m.relates_to": { rel_type: "m.annotation", event_id: "$m1", key: "👍" } },
      },
      {
        event_id: "$rx2",
        type: "m.reaction",
        sender: "@sam:unforced.org",
        origin_server_ts: 1320,
        content: { "m.relates_to": { rel_type: "m.annotation", event_id: "$m1", key: "👍" } },
      },
      {
        event_id: "$rx3",
        type: "m.reaction",
        sender: "@sam:unforced.org",
        origin_server_ts: 1330,
        content: { "m.relates_to": { rel_type: "m.annotation", event_id: "$m1", key: "❤️" } },
      },
      // Redact $rx3 -> ❤️ reaction disappears
      {
        event_id: "$red_rx3",
        type: "m.room.redaction",
        sender: "@sam:unforced.org",
        origin_server_ts: 1340,
        redacts: "$rx3",
        content: {},
      },
      // Reply to $m1 with Matrix legacy fallback prefix
      {
        event_id: "$m2",
        type: "m.room.message",
        sender: me,
        origin_server_ts: 1400,
        content: {
          msgtype: "m.text",
          body: "> <@mira:unforced.org> Meet at 5?\n\nSounds great!",
          "m.relates_to": { "m.in_reply_to": { event_id: "$m1" } },
        },
      },
      // Image message that gets redacted
      {
        event_id: "$m3",
        type: "m.room.message",
        sender: "@mira:unforced.org",
        origin_server_ts: 1500,
        content: {
          msgtype: "m.image",
          body: "secret.jpg",
          url: "mxc://unforced.org/secretimg",
          info: { mimetype: "image/jpeg", w: 800, h: 600, size: 12000 },
        },
      },
      {
        event_id: "$red_m3",
        type: "m.room.redaction",
        sender: "@mira:unforced.org",
        origin_server_ts: 1600,
        redacts: "$m3",
        content: {},
      },
      // Media image with caption (MSC2530 filename != body)
      {
        event_id: "$m4",
        type: "m.room.message",
        sender: "@mira:unforced.org",
        origin_server_ts: 1700,
        content: {
          msgtype: "m.image",
          filename: "garden.jpg",
          body: "Peas are sprouting",
          url: "mxc://unforced.org/gardenimg",
          info: { mimetype: "image/jpeg", w: 640, h: 480, size: 42000 },
        },
      },
    ];

    const folded = foldTimeline(events, me);
    // Only 4 real messages ($m1, $m2, $m3, $m4) — edits, reactions, redactions are folded, never separate bubbles
    expect(folded.map((x: any) => x.eventId)).toEqual(["$m1", "$m2", "$m3", "$m4"]);

    const [m1, m2, m3, m4] = folded;
    // $m1: edited by Mira (not Mallory), no raw HTML, 👍 count 2 (mine: true), ❤️ redacted away
    expect(m1.body).toBe("Meet at 6?");
    expect(m1.edited).toBe(true);
    expect(m1.redacted).toBe(false);
    expect(m1.reactions).toEqual([{ key: "👍", count: 2, mine: true }]);

    // $m2: fallback quote stripped, replyTo points to $m1's EDITED text
    expect(m2.body).toBe("Sounds great!");
    expect(m2.replyTo).toEqual({
      eventId: "$m1",
      sender: "@mira:unforced.org",
      body: "Meet at 6?",
      redacted: false,
      missing: false,
    });

    // $m3: redacted — body and media completely cleared
    expect(m3.redacted).toBe(true);
    expect(m3.body).toBe("");
    expect(m3.media).toBeNull();

    // $m4: media extracted with filename and caption
    expect(m4.media).toMatchObject({
      kind: "image",
      mxcUrl: "mxc://unforced.org/gardenimg",
      filename: "garden.jpg",
      caption: "Peas are sprouting",
      w: 640,
      h: 480,
    });
  });

  test("4. sync merging: initial + incremental sync deduplicates, sorts newest-first, and computes needsReply", () => {
    const { exports: m } = loadCommsModule();
    const { buildSyncFilter, createStore, mergeSync, mergeHistory, sortRooms, availableNetworkTabs, filterRooms } = m;
    const me = "@aaron:unforced.org";

    // Filter is compact, uses lazy_load_members, requests m.bridge + state + m.direct, and passes services requestUrl
    const filter = buildSyncFilter(5);
    expect(filter.room.state.lazy_load_members).toBe(true);
    expect(filter.room.state.types).toEqual(expect.arrayContaining(["m.bridge", "m.room.name", "m.room.canonical_alias", "m.room.avatar", "m.room.member"]));
    expect(filter.account_data.types).toContain("m.direct");
    expect(filter.room.timeline.limit).toBe(5);
    // a name set within the timeline's window comes only in the timeline: the filter must let it through
    expect(filter.room.timeline.types).toEqual(expect.arrayContaining(filter.room.state.types));
    expect(mergeSync(createStore(), { next_batch: "n", rooms: { join: { "!g:x": { timeline: { events: [
      { event_id: "$n", type: "m.room.name", state_key: "", sender: me, origin_server_ts: 1, content: { name: "Garden" } },
    ] } } } } }, me).rooms["!g:x"].displayName).toBe("Garden");
    const syncPath = `v3/sync?timeout=0&filter=${encodeURIComponent(JSON.stringify(filter))}`;
    expect(requestUrl(HTTP_SVC, syncPath).ok).toBe(true);

    // Initial sync with 3 rooms: Signal DM (needs reply), WhatsApp DM (replied by me), Signal bridge bot (no needsReply)
    let store = createStore();
    store = mergeSync(store, {
      next_batch: "s1",
      account_data: { events: [{ type: "m.direct", content: { "@signal_1:unforced.org": ["!sig:unforced.org"] } }] },
      rooms: {
        join: {
          "!sig:unforced.org": {
            summary: { "m.heroes": ["@signal_1:unforced.org", "@signalbot:unforced.org"] },
            unread_notifications: { notification_count: 1, highlight_count: 0 },
            state: {
              events: [
                { type: "m.bridge", state_key: "sig", content: { protocol: { id: "signal" }, bridgebot: "@signalbot:unforced.org", channel: { id: "ch1" } } },
                { type: "m.room.member", state_key: "@signal_1:unforced.org", content: { displayname: "Mira", membership: "join" } },
                { type: "m.room.member", state_key: "@signalbot:unforced.org", content: { displayname: "Signal bridge bot", membership: "join" } },
              ],
            },
            timeline: {
              prev_batch: "pb_sig_1",
              events: [
                { event_id: "$s1", type: "m.room.message", sender: "@signal_1:unforced.org", origin_server_ts: 2000, content: { msgtype: "m.text", body: "Are you free?" } },
              ],
            },
          },
          "!wa:unforced.org": {
            summary: { "m.heroes": ["@wa_2:unforced.org"] },
            unread_notifications: { notification_count: 0, highlight_count: 0 },
            state: {
              events: [
                { type: "m.bridge", state_key: "wa", content: { protocol: { id: "whatsapp" }, channel: { id: "ch2" } } },
                { type: "m.room.member", state_key: "@wa_2:unforced.org", content: { displayname: "Sam", membership: "join" } },
              ],
            },
            timeline: {
              prev_batch: "pb_wa_1",
              events: [
                { event_id: "$w1", type: "m.room.message", sender: me, origin_server_ts: 3000, content: { msgtype: "m.text", body: "On my way!" } },
              ],
            },
          },
          "!bot:unforced.org": {
            summary: { "m.heroes": ["@signalbot:unforced.org"] },
            unread_notifications: { notification_count: 0, highlight_count: 0 },
            state: {
              events: [
                { type: "m.room.member", state_key: "@signalbot:unforced.org", content: { displayname: "Signal bridge bot", membership: "join" } },
              ],
            },
            timeline: {
              events: [
                { event_id: "$b1", type: "m.room.message", sender: "@signalbot:unforced.org", origin_server_ts: 4000, content: { msgtype: "m.notice", body: "Connected" } },
              ],
            },
          },
        },
      },
    }, me);

    expect(store.nextBatch).toBe("s1");
    let ordered = sortRooms(Object.values(store.rooms));
    expect(ordered.map((r: any) => r.id)).toEqual(["!bot:unforced.org", "!wa:unforced.org", "!sig:unforced.org"]);
    expect(store.rooms["!sig:unforced.org"]).toMatchObject({ displayName: "Mira", network: "signal", needsReply: true, lastPreview: "Are you free?" });
    expect(store.rooms["!wa:unforced.org"]).toMatchObject({ displayName: "Sam", network: "whatsapp", needsReply: false, lastPreview: "On my way!" });
    expect(store.rooms["!bot:unforced.org"]).toMatchObject({ network: "signal", isBridgeBot: true, needsReply: false });

    // Tabs only include networks present in rooms (All, Signal, WhatsApp: the bot room sits under Signal)
    const tabs = availableNetworkTabs(ordered);
    expect(tabs.map((t: any) => t.key)).toEqual(["all", "signal", "whatsapp"]);
    expect(tabs[0].count).toBe(1);

    // Search + tab + needsReply filtering
    expect(filterRooms(ordered, { tab: "all", needsReplyOnly: true, query: "" }).map((r: any) => r.id)).toEqual(["!sig:unforced.org"]);
    expect(filterRooms(ordered, { tab: "whatsapp", needsReplyOnly: false, query: "way" }).map((r: any) => r.id)).toEqual(["!wa:unforced.org"]);

    // Incremental sync: duplicate $s1 + new message $s2 from Mira bumps !sig to top without duplicating $s1
    store = mergeSync(store, {
      next_batch: "s2",
      rooms: {
        join: {
          "!sig:unforced.org": {
            unread_notifications: { notification_count: 2 },
            timeline: {
              events: [
                { event_id: "$s1", type: "m.room.message", sender: "@signal_1:unforced.org", origin_server_ts: 2000, content: { msgtype: "m.text", body: "Are you free?" } },
                { event_id: "$s2", type: "m.room.message", sender: "@signal_1:unforced.org", origin_server_ts: 5000, content: { msgtype: "m.text", body: "Ping!" } },
              ],
            },
          },
        },
        leave: {
          "!bot:unforced.org": {},
        },
      },
    }, me);

    expect(store.nextBatch).toBe("s2");
    expect(store.rooms["!bot:unforced.org"]).toBeUndefined();
    expect(store.rooms["!sig:unforced.org"].events.map((e: any) => e.event_id)).toEqual(["$s1", "$s2"]);
    expect(store.rooms["!sig:unforced.org"].lastPreview).toBe("Ping!");
    ordered = sortRooms(Object.values(store.rooms));
    expect(ordered[0].id).toBe("!sig:unforced.org");

    // Pagination merge (dir=b returns newest-first) deduplicates $s1 and prepends $s0
    store = mergeHistory(store, "!sig:unforced.org", [
      { event_id: "$s1", type: "m.room.message", sender: "@signal_1:unforced.org", origin_server_ts: 2000, content: { msgtype: "m.text", body: "Are you free?" } },
      { event_id: "$s0", type: "m.room.message", sender: me, origin_server_ts: 1000, content: { msgtype: "m.text", body: "Hey Mira" } },
    ], "pb_sig_0", me);
    expect(store.rooms["!sig:unforced.org"].events.map((e: any) => e.event_id)).toEqual(["$s0", "$s1", "$s2"]);
    expect(store.rooms["!sig:unforced.org"].prevBatch).toBe("pb_sig_0");
    expect(store.rooms["!sig:unforced.org"].hasMore).toBe(true);
  });

  test("4b. a limited sync leaves no silent gap, and a reaction counts as a room's activity", () => {
    const { exports: m } = loadCommsModule();
    const { createStore, mergeSync, mergeHistory, foldTimeline } = m;
    const me = "@aaron:unforced.org";
    const msg = (id: string, ts: number, body: string, sender = "@mira:unforced.org") => ({ event_id: id, type: "m.room.message", sender, origin_server_ts: ts, content: { msgtype: "m.text", body } });
    let store = mergeSync(createStore(), { next_batch: "s1", rooms: { join: { "!r:x": { timeline: { events: [msg("$a", 100, "old")], prev_batch: "p0" } } } } }, me);
    store = mergeHistory(store, "!r:x", [msg("$z", 50, "older")], "e1", me);
    expect(store.rooms["!r:x"].prevBatch).toBe("e1");

    // 200 messages came while asleep; the sync carries the newest only, limited
    store = mergeSync(store, { next_batch: "s2", rooms: { join: { "!r:x": { timeline: { events: [msg("$n", 900, "new")], prev_batch: "gap", limited: true } } } } }, me);
    const r = store.rooms["!r:x"];
    expect(foldTimeline(r.events, me).map((x: any) => x.body)).toEqual(["new"]);
    expect(r.prevBatch).toBe("gap");
    expect(r.hasMore).toBe(true);

    // a reaction newer than the last message sorts the room by it; the preview stays the message
    store = mergeSync(store, { next_batch: "s3", rooms: { join: { "!r:x": { timeline: { events: [{ event_id: "$rx", type: "m.reaction", sender: "@mira:unforced.org", origin_server_ts: 1000, content: { "m.relates_to": { rel_type: "m.annotation", event_id: "$n", key: "👍" } } }] } } } } }, me);
    expect(store.rooms["!r:x"]).toMatchObject({ lastTs: 1000, lastPreview: "new" });

    // my message, stamped by a clock running ahead, is replaced by the server's copy when sync brings it
    store = m.appendSentMessage(store, "!r:x", msg("$mine", 5000, "on my way", me), me);
    store = mergeSync(store, { next_batch: "s4", rooms: { join: { "!r:x": { timeline: { events: [msg("$mine", 1100, "on my way", me), msg("$theirs", 1200, "great")] } } } } }, me);
    expect(store.rooms["!r:x"]).toMatchObject({ lastPreview: "great", needsReply: true });

    // history carries older state: it adds a member sync hadn't loaded and never brings back an older name
    store = mergeSync(store, { next_batch: "s5", rooms: { join: { "!r:x": { state: { events: [
      { type: "m.room.member", state_key: "@mira:unforced.org", content: { membership: "join", displayname: "Mira Chen" } },
    ] } } } } }, me);
    const renamed = mergeHistory(store, "!r:x", [
      { event_id: "$m1", type: "m.room.member", state_key: "@mira:unforced.org", sender: "@mira:unforced.org", origin_server_ts: 60, content: { membership: "join", displayname: "Mira" } },
      { event_id: "$m2", type: "m.room.name", state_key: "", sender: "@mira:unforced.org", origin_server_ts: 59, content: { name: "Old name" } },
    ], "e2", me, [{ type: "m.room.member", state_key: "@sam:unforced.org", content: { membership: "join", displayname: "Sam" } }]);
    expect(renamed.rooms["!r:x"].members["@mira:unforced.org"].displayname).toBe("Mira Chen");
    expect(renamed.rooms["!r:x"].members["@sam:unforced.org"].displayname).toBe("Sam");
    expect(renamed.rooms["!r:x"].roomName).toBeNull();

    // history asked for before the gap (an older epoch) is dropped, so the gap stays pageable
    const before = mergeHistory(store, "!r:x", [msg("$old", 80, "from before")], "stale", me, [], 0);
    expect(before.rooms["!r:x"].prevBatch).toBe("gap");
    expect(foldTimeline(before.rooms["!r:x"].events, me).map((x: any) => x.body)).toEqual(["new", "on my way", "great"]);
  });

  test("5. mxc:// parsing produces safe authenticated media paths and rejects traversal/malformed URLs", () => {
    const { exports: m } = loadCommsModule();
    const { parseMxc, mxcDownloadPath, mxcThumbnailPath } = m;

    expect(parseMxc("mxc://unforced.org/AbC123_x-y")).toEqual({ server: "unforced.org", mediaId: "AbC123_x-y" });
    expect(parseMxc("mxc://matrix.example:8448/media.id")).toEqual({ server: "matrix.example:8448", mediaId: "media.id" });

    const dl = mxcDownloadPath("mxc://unforced.org/AbC123");
    const th = mxcThumbnailPath("mxc://unforced.org/AbC123", 96, 96, "crop");
    expect(dl).toBe("v1/media/download/unforced.org/AbC123");
    expect(th).toBe("v1/media/thumbnail/unforced.org/AbC123?width=96&height=96&method=crop");
    expect(requestUrl(HTTP_SVC, dl).ok).toBe(true);
    expect(requestUrl(HTTP_SVC, th).ok).toBe(true);

    const bad = [
      "",
      null,
      undefined,
      "https://unforced.org/abc",
      "javascript:alert(1)",
      "mxc://",
      "mxc://unforced.org",
      "mxc://unforced.org/",
      "mxc:///abc",
      "mxc://unforced.org/a/b",
      "mxc://unforced.org/..",
      "mxc://unforced.org/.",
      "mxc://../abc",
      "mxc://./abc",
      "mxc://unforced..org/abc",
      "mxc://unforced.org/a..b",
      "mxc://unforced.org/%2e%2e",
      "mxc://unforced.org/a%2fb",
      "mxc://unforced.org/a\\b",
      "mxc://unforced.org/abc?foo=bar",
      "mxc://unforced.org/abc#frag",
      "mxc://unforced.org/abc def",
      "mxc://user:pass@unforced.org/abc",
    ];
    for (const u of bad) {
      expect(parseMxc(u), String(u)).toBeNull();
      expect(mxcDownloadPath(u), String(u)).toBeNull();
      expect(mxcThumbnailPath(u), String(u)).toBeNull();
    }
  });

  test("5b. bounded LRU blob cache evicts and revokes object URLs cleanly without leaking", () => {
    const { exports: m } = loadCommsModule();
    const { createBlobCache } = m;
    const revoked: string[] = [];
    const cache = createBlobCache(2, (u: string) => revoked.push(u));

    cache.set("k1", "blob:1");
    cache.set("k2", "blob:2");
    // Acquire k1 so it is actively mounted (pinned)
    cache.acquire("k1");
    // Adding k3 exceeds max=2 -> should evict k2 (unreferenced), NOT k1
    cache.set("k3", "blob:3");
    expect(cache.get("k1")).toBe("blob:1");
    expect(cache.get("k2")).toBeUndefined();
    expect(cache.get("k3")).toBe("blob:3");
    expect(revoked).toEqual(["blob:2"]);

    // Release k1, touch k3, add k4 -> k1 is now LRU and gets evicted
    cache.release("k1");
    expect(cache.get("k3")).toBe("blob:3");
    cache.set("k4", "blob:4");
    expect(revoked).toEqual(["blob:2", "blob:1"]);

    // An entry just put in is never the one evicted, even when every older one is still shown
    const held: string[] = [];
    const small = createBlobCache(1, (u: string) => held.push(u));
    small.set("a", "blob:a");
    small.acquire("a");
    small.set("b", "blob:b");
    expect(held).toEqual([]);
    expect(small.get("b")).toBe("blob:b");

    // Clear on unmount revokes remaining URLs
    cache.clear();
    expect(revoked.sort()).toEqual(["blob:1", "blob:2", "blob:3", "blob:4"]);
  });

  test("6. safety invariants: no raw HTML injection, no token leakage/prompts, no automatic m.read receipts", () => {
    const { src } = loadCommsModule();
    const manifest = JSON.parse(readFileSync(MANIFEST_PATH, "utf8"));

    // No raw HTML injection
    expect(src).not.toMatch(/dangerouslySetInnerHTML/);
    expect(src).not.toMatch(/\.innerHTML\b/);
    expect(src).not.toMatch(/document\.write\b/);
    // Never renders Matrix formatted_body directly as HTML
    expect(src).not.toMatch(/formatted_body/);

    // No password/token input or direct credential handling
    expect(src).not.toMatch(/type\s*=\s*["']password["']/i);
    expect(src).not.toMatch(/m\.login\.password/);
    expect(src).not.toMatch(/Authorization/i);

    // Read receipts strictly off by default: never send m.read or read_markers
    expect(src).not.toMatch(/\/receipt\/m\.read/);
    expect(src).not.toMatch(/\/read_markers/);
    expect(src).not.toMatch(/["']m\.read["']/);

    // A missing token: the native shell's refusal (it sends nothing) as well as a homeserver's 401; a stale sync token isn't
    const { isNoToken } = loadCommsModule().exports;
    expect(isNoToken(Object.assign(new Error("Give it a token first."), { code: "failed" }))).toBe(true);
    expect(isNoToken({ code: "no_token" })).toBe(true);
    expect(isNoToken(new Error("Invalid stream token"))).toBe(false);

    // No vault access: Comms reads Matrix only, through the shell's token service
    expect(manifest.fields.applet.access).toEqual([]);
    // one service, the homeserver's client API only (never its root or admin API), with the shell's token
    expect(manifest.fields.services).toEqual([{ id: "matrix", kind: "http", url: "{{homeserver}}/_matrix/client/", auth: "token" }]);
  });
});
