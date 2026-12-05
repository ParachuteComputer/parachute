// A stand-in Matrix homeserver for Comms' walkthrough screenshots (not used by CI: the Services workflow runs a real
// tuwunel). It answers the client-server calls Comms and e2e/comms.spec.ts make: whoami, a filtered /sync (first and
// long-poll), joined_rooms, a room's name, /messages back, send, and authenticated media. Seeded with bridged rooms
// (m.bridge state like mautrix's) across Signal, Telegram, WhatsApp, SMS, Instagram and Messenger, and a Garden room.
//   node walkthrough/comms/fake-matrix.mjs <port> <tokens-dir>   (writes alice.token and bob.token there)
import { createServer } from "node:http";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const PORT = Number(process.argv[2] ?? 18009);
const TOKENS = process.argv[3] ?? "/tmp/comms-fake-tokens";
const HS = "matrix.test";
const users = { alice: `@alice:${HS}`, bob: `@bob:${HS}` };
const tokens = { "alice-token": users.alice, "bob-token": users.bob };
mkdirSync(TOKENS, { recursive: true });
writeFileSync(join(TOKENS, "alice.token"), "alice-token");
writeFileSync(join(TOKENS, "bob.token"), "bob-token");

let pos = 0;
const rooms = new Map();
const waiters = new Set();
const now = Date.now();
const min = 60_000;

function room(id, { name, bridge, members, direct, unread = 0 }) {
  const r = { id, state: [], timeline: [], members: Object.keys(members), direct, unread };
  if (name) r.state.push({ type: "m.room.name", state_key: "", content: { name } });
  if (bridge) r.state.push({ type: "m.bridge", state_key: `net.example/${id}`, content: bridge });
  for (const [u, displayname] of Object.entries(members)) {
    r.state.push({ type: "m.room.member", state_key: u, sender: u, content: { membership: "join", displayname } });
  }
  rooms.set(id, r);
  return r;
}
function ev(roomId, sender, content, ago = 0, type = "m.room.message", extra = {}) {
  const r = rooms.get(roomId);
  const e = { event_id: `$e${++pos}`, type, sender, origin_server_ts: now - ago, content, room_id: roomId, ...extra, _pos: pos };
  r.timeline.push(e);
  for (const w of waiters) w();
  return e;
}
const live = (roomId, sender, content, type = "m.room.message") => {
  const r = rooms.get(roomId);
  const e = { event_id: `$e${++pos}`, type, sender, origin_server_ts: Date.now(), content, room_id: roomId, _pos: pos };
  r.timeline.push(e);
  for (const w of [...waiters]) w();
  return e;
};

const bridge = (id, displayname, bot) => ({ bridgebot: `@${bot}:${HS}`, protocol: { id, displayname }, channel: { id: "chat" } });
const A = users.alice;

const sig = room("!sig1:matrix.test", { bridge: bridge("signal", "Signal", "signalbot"), members: { [A]: "Aaron", "@signal_7f3a:matrix.test": "Mira Holt", "@signalbot:matrix.test": "Signal bridge bot" }, direct: true, unread: 2 });
ev(sig.id, "@signal_7f3a:matrix.test", { msgtype: "m.text", body: "Are you still up for the trail run Saturday?" }, 26 * 60 * min);
const yes = ev(sig.id, A, { msgtype: "m.text", body: "Yes! 8am at the trailhead?" }, 25 * 60 * min);
ev(sig.id, "@signal_7f3a:matrix.test", { "m.relates_to": { rel_type: "m.annotation", event_id: yes.event_id, key: "👍" } }, 25 * 60 * min - 1, "m.reaction");
const pic = ev(sig.id, "@signal_7f3a:matrix.test", { msgtype: "m.image", body: "ridge.jpg", url: `mxc://${HS}/ridge`, info: { mimetype: "image/svg+xml", w: 640, h: 400 } }, 40 * min);
ev(sig.id, "@signal_7f3a:matrix.test", { msgtype: "m.text", body: "The view from the ridge last week", "m.relates_to": { "m.in_reply_to": { event_id: pic.event_id } } }, 39 * min);
const typo = ev(sig.id, "@signal_7f3a:matrix.test", { msgtype: "m.text", body: "Bring the the headlamps" }, 12 * min);
ev(sig.id, "@signal_7f3a:matrix.test", { msgtype: "m.text", body: "* Bring the headlamps, it's dark at 7", "m.new_content": { msgtype: "m.text", body: "Bring the headlamps, it's dark at 7" }, "m.relates_to": { rel_type: "m.replace", event_id: typo.event_id } }, 11 * min);

const tg = room("!tg1:matrix.test", { name: "Climbing crew", bridge: bridge("telegram", "Telegram", "telegrambot"), members: { [A]: "Aaron", "@telegram_41:matrix.test": "Jonas", "@telegram_42:matrix.test": "Priya" }, unread: 5 });
ev(tg.id, "@telegram_41:matrix.test", { msgtype: "m.text", body: "Gym at 6 tonight?" }, 3 * 60 * min);
const gone = ev(tg.id, "@telegram_42:matrix.test", { msgtype: "m.text", body: "wrong chat sorry" }, 2 * 60 * min);
ev(tg.id, "@telegram_42:matrix.test", { redacts: gone.event_id }, 2 * 60 * min - 1, "m.room.redaction", { redacts: gone.event_id });
const priya = ev(tg.id, "@telegram_42:matrix.test", { msgtype: "m.text", body: "I'm in. Who has the rope?" }, 55 * min);
for (const u of ["@telegram_41:matrix.test", A]) ev(tg.id, u, { "m.relates_to": { rel_type: "m.annotation", event_id: priya.event_id, key: "🧗" } }, 54 * min, "m.reaction");

const wa = room("!wa1:matrix.test", { bridge: bridge("whatsapp", "WhatsApp", "whatsappbot"), members: { [A]: "Aaron", "@whatsapp_13035550142:matrix.test": "Dad" }, direct: true });
ev(wa.id, "@whatsapp_13035550142:matrix.test", { msgtype: "m.text", body: "Call when you can, no rush" }, 5 * 60 * min);
ev(wa.id, A, { msgtype: "m.text", body: "Will do tonight" }, 4 * 60 * min);

const sms = room("!sms1:matrix.test", { bridge: bridge("gmessages", "Google Messages", "gmessagesbot"), members: { [A]: "Aaron", "@gmessages_1_7205550199:matrix.test": "Dr. Alvarez Office" }, direct: true, unread: 1 });
ev(sms.id, "@gmessages_1_7205550199:matrix.test", { msgtype: "m.text", body: "Reminder: your appointment is Tue 10:30. Reply C to confirm." }, 20 * min);

const ig = room("!ig1:matrix.test", { bridge: bridge("instagram", "Instagram", "instagrambot"), members: { [A]: "Aaron", "@instagram_998:matrix.test": "sam.makes" }, direct: true });
ev(ig.id, "@instagram_998:matrix.test", { msgtype: "m.audio", body: "voice.ogg", url: `mxc://${HS}/voice`, info: { mimetype: "audio/ogg", duration: 4000 }, "org.matrix.msc3245.voice": {} }, 2 * 24 * 60 * min);

const fb = room("!fb1:matrix.test", { bridge: bridge("facebook", "Messenger", "facebookbot"), members: { [A]: "Aaron", "@facebook_5:matrix.test": "Aunt Ruth" }, direct: true });
ev(fb.id, A, { msgtype: "m.text", body: "Happy birthday Ruth!" }, 3 * 24 * 60 * min);

const bot = room("!bot1:matrix.test", { bridge: { bridgebot: `@signalbot:${HS}`, protocol: { id: "signal", displayname: "Signal" } }, members: { [A]: "Aaron", "@signalbot:matrix.test": "Signal bridge bot" }, direct: true });
ev(bot.id, "@signalbot:matrix.test", { msgtype: "m.notice", body: "Logged in as +1 303 555 0100" }, 6 * 24 * 60 * min);

// Garden's name is set late, so (as tuwunel does) it comes in the timeline only, not in `state`
const garden = room("!garden:matrix.test", { members: { [A]: "Aaron", [users.bob]: "Bob" } });
ev(garden.id, users.bob, { name: "Garden" }, 9 * 60 * min, "m.room.name", { state_key: "" });
ev(garden.id, users.bob, { msgtype: "m.text", body: "The peas are up" }, 8 * 60 * min);

const strip = ({ _pos, room_id, ...e }) => e;
const direct = { [users.bob]: [...rooms.values()].filter((r) => r.direct).map((r) => r.id) };
const joinedBy = (u) => [...rooms.values()].filter((r) => u === A || r.members.includes(u));

function syncBody(user, since, limit, types) {
  const join = {};
  for (const r of joinedBy(user)) {
    const fresh = r.timeline.filter((e) => e._pos > since);
    if (since && !fresh.length) continue;
    // the window is taken first, then the filter's types (an event of another type is in neither section)
    const tl = (since ? fresh : r.timeline.slice(-limit)).filter((e) => !types || types.includes(e.type));
    const others = r.members.filter((u) => u !== user && !r.state.some((s) => s.type === "m.room.name"));
    join[r.id] = {
      summary: { "m.heroes": others.slice(0, 5) },
      unread_notifications: { notification_count: since ? 0 : r.unread, highlight_count: 0 },
      state: { events: since ? [] : r.state },
      timeline: { events: tl.map(strip), prev_batch: tl.length ? `p${tl[0]._pos}` : `p${pos + 1}`, limited: !since && r.timeline.length > tl.length },
    };
  }
  return { next_batch: String(pos), account_data: { events: since ? [] : [{ type: "m.direct", content: direct }] }, rooms: { join } };
}

const svg = (w, h, label) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#d9d4c7"/><path d="M0 ${h * 0.75} L${w * 0.3} ${h * 0.35} L${w * 0.5} ${h * 0.55} L${w * 0.7} ${h * 0.25} L${w} ${h * 0.7} V${h} H0Z" fill="#5d5a52"/><text x="16" y="32" font-family="sans-serif" font-size="20" fill="#222">${label}</text></svg>`;

createServer(async (req, res) => {
  const send = (status, body, type = "application/json") => {
    res.writeHead(status, { "content-type": type, "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type, accept", "access-control-allow-methods": "GET, PUT, POST, OPTIONS" });
    res.end(type === "application/json" ? JSON.stringify(body) : body);
  };
  if (req.method === "OPTIONS") return send(204, "", "text/plain");
  const url = new URL(req.url, `http://${req.headers.host}`);
  const path = url.pathname.replace(/^\/_matrix\/client\//, "");
  const user = tokens[(req.headers.authorization ?? "").replace(/^Bearer /, "")];
  if (!user) return send(401, { errcode: "M_MISSING_TOKEN", error: "Missing access token" });
  let m;
  if (path === "v3/account/whoami") return send(200, { user_id: user });
  if (path === "v3/joined_rooms") return send(200, { joined_rooms: joinedBy(user).map((r) => r.id) });
  if (path === "v3/sync") {
    const since = Number(url.searchParams.get("since") ?? 0);
    const tf = (() => { try { return JSON.parse(url.searchParams.get("filter") ?? "{}").room?.timeline ?? {}; } catch { return {}; } })();
    const limit = tf.limit ?? 10;
    const timeout = Number(url.searchParams.get("timeout") ?? 0);
    if (since && pos <= since && timeout > 0) {
      await new Promise((resolve) => { const w = () => { waiters.delete(w); clearTimeout(t); resolve(); }; const t = setTimeout(w, timeout); waiters.add(w); });
    }
    return send(200, syncBody(user, since, limit, tf.types));
  }
  if ((m = path.match(/^v3\/rooms\/([^/]+)\/state\/m\.room\.name\/?$/))) {
    const r = rooms.get(decodeURIComponent(m[1]));
    const n = [...(r?.state ?? []), ...(r?.timeline ?? [])].filter((s) => s.type === "m.room.name").pop();
    return n ? send(200, n.content) : send(404, { errcode: "M_NOT_FOUND", error: "no name" });
  }
  if ((m = path.match(/^v3\/rooms\/([^/]+)\/messages$/))) {
    const r = rooms.get(decodeURIComponent(m[1]));
    if (!r) return send(404, { errcode: "M_NOT_FOUND", error: "no room" });
    const from = url.searchParams.get("from");
    const before = from ? Number(from.slice(1)) : Infinity;
    const limit = Number(url.searchParams.get("limit") ?? 10);
    const older = r.timeline.filter((e) => e._pos < before).reverse();
    const chunk = older.slice(0, limit);
    const body = { chunk: chunk.map(strip), start: from ?? `p${pos + 1}` };
    if (older.length > limit) body.end = `p${chunk[chunk.length - 1]._pos}`;
    return send(200, body);
  }
  if ((m = path.match(/^v3\/rooms\/([^/]+)\/send\/([^/]+)\/([^/]+)$/)) && req.method === "PUT") {
    let raw = ""; for await (const c of req) raw += c;
    const e = live(decodeURIComponent(m[1]), user, JSON.parse(raw), decodeURIComponent(m[2]));
    return send(200, { event_id: e.event_id });
  }
  if ((m = path.match(/^v1\/media\/(thumbnail|download)\/([^/]+)\/([^/]+)$/))) {
    if (m[3] === "voice") return send(200, Buffer.alloc(0), "audio/ogg");
    return send(200, svg(m[1] === "thumbnail" ? 96 : 640, m[1] === "thumbnail" ? 96 : 400, m[3]), "image/svg+xml");
  }
  send(404, { errcode: "M_UNRECOGNIZED", error: `not here: ${path}` });
}).listen(PORT, "127.0.0.1", () => console.log(`fake matrix on http://127.0.0.1:${PORT}`));
