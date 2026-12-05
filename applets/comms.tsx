// Comms v1: simple, fast Matrix messaging applet for bridged networks (Signal, Telegram, WhatsApp, SMS, Instagram,
// Messenger, and plain Matrix). Single filtered /sync for fast startup across 700+ rooms, live long-poll updates,
// network tabs with subtle monochrome marks, human display names, lazy authenticated mxc:// media & avatars in bounded
// LRU caches, and read receipts strictly off by default. The applet never holds or prompts for passwords or tokens:
// the user gives the app a Matrix token in Settings → Applets → Comms.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { app, Button, Empty, List, Loading, onBack, Page, Problem, ready, Search, services, Tabs, toast, useSaved, when, Write } from "parachute";

// ── Types ─────────────────────────────────────────────────────────────────────

export type NetworkId = "signal" | "telegram" | "whatsapp" | "sms" | "instagram" | "messenger" | "matrix";

export type NetworkMeta = { id: NetworkId; label: string; mark: string };

export const NETWORK_META: Record<NetworkId, NetworkMeta> = {
  signal: { id: "signal", label: "Signal", mark: "SIG" },
  telegram: { id: "telegram", label: "Telegram", mark: "TG" },
  whatsapp: { id: "whatsapp", label: "WhatsApp", mark: "WA" },
  sms: { id: "sms", label: "SMS", mark: "SMS" },
  instagram: { id: "instagram", label: "Instagram", mark: "IG" },
  messenger: { id: "messenger", label: "Messenger", mark: "MSG" },
  matrix: { id: "matrix", label: "Matrix", mark: "MX" },
};

export const NETWORK_ORDER: readonly NetworkId[] = ["signal", "telegram", "whatsapp", "sms", "instagram", "messenger", "matrix"];

export type MxMember = { displayname?: string | null; avatar_url?: string | null; membership?: string | null };

export type MxBridgeContent = {
  bridgebot?: string;
  protocol?: { id?: string; displayname?: string };
  channel?: { id?: string; displayname?: string };
};

export type MxEvent = {
  event_id?: string;
  type: string;
  sender?: string;
  origin_server_ts?: number;
  state_key?: string;
  redacts?: string;
  content?: Record<string, any>;
  unsigned?: Record<string, any>;
};

export type MediaAttachment = {
  kind: "image" | "audio" | "video" | "file";
  mxcUrl: string;
  filename: string;
  caption: string;
  mimetype: string;
  size: number | null;
  w: number | null;
  h: number | null;
  duration: number | null;
  /** A recorded voice message (MSC3245), not any audio file. */
  voice: boolean;
};

export type ReactionSummary = { key: string; count: number; mine: boolean };

export type ReplySnippet = {
  eventId: string;
  sender: string;
  body: string;
  redacted: boolean;
  missing: boolean;
};

export type FoldedMessage = {
  eventId: string;
  sender: string;
  ts: number;
  msgtype: string;
  body: string;
  edited: boolean;
  redacted: boolean;
  media: MediaAttachment | null;
  reactions: ReactionSummary[];
  replyTo: ReplySnippet | null;
};

export type RoomRecord = {
  id: string;
  roomName: string | null;
  canonicalAlias: string | null;
  roomAvatar: string | null;
  bridge: MxBridgeContent | null;
  heroes: string[];
  members: Record<string, MxMember>;
  events: MxEvent[];
  prevBatch: string | null;
  /** Goes up when a limited sync starts the timeline again: history asked for before that is dropped. */
  epoch: number;
  historyLoaded: boolean;
  hasMore: boolean;
  notificationCount: number;
  highlightCount: number;
  isDirect: boolean;
  // Derived fields recomputed on merge
  network: NetworkId;
  isBridgeBot: boolean;
  displayName: string;
  avatarUrl: string | null;
  initials: string;
  lastTs: number;
  lastSender: string;
  lastSenderName: string;
  lastPreview: string;
  needsReply: boolean;
};

export type CommsStore = {
  nextBatch: string | null;
  directRooms: Set<string>;
  rooms: Record<string, RoomRecord>;
};

export type SyncResponse = {
  next_batch?: string;
  account_data?: { events?: MxEvent[] };
  rooms?: {
    join?: Record<string, {
      summary?: { "m.heroes"?: string[] };
      unread_notifications?: { notification_count?: number; highlight_count?: number };
      state?: { events?: MxEvent[] };
      timeline?: { events?: MxEvent[]; prev_batch?: string; limited?: boolean };
    }>;
    leave?: Record<string, unknown>;
  };
};

// ── Pure Matrix Protocol Helpers ──────────────────────────────────────────────

const BRIDGE_BOT_RE = /^(?:mautrix[-_]?)?(?:signal|telegram|whatsapp|gmessages|googlemessages|sms|rcs|instagram|facebook|messenger|meta|discord|slack|imessage|bridge)bot$/i;
const BRIDGE_PREFIX_RE = /^(?:signal|telegram|whatsapp|gmessages|googlemessages|sms|instagram|facebook|messenger|meta)_+/i;
const MXC_SERVER_RE = /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*|\[[0-9a-fA-F:]+\])(?::\d{1,5})?$/;
const MXC_MEDIA_ID_RE = /^[A-Za-z0-9._~-]+$/;

export function localpartOf(userId: string): string {
  const s = userId.replace(/^@/, "");
  const colon = s.indexOf(":");
  return colon >= 0 ? s.slice(0, colon) : s;
}

export function cleanLocalpart(userId: string): string {
  const raw = localpartOf(userId);
  if (!raw) return "Unknown";
  const stripped = raw.replace(BRIDGE_PREFIX_RE, "");
  const base = stripped || raw;
  return base.replace(/_/g, " ").trim() || raw;
}

function isBridgeBotUser(userId: string, bridgebot?: string | null): boolean {
  if (!userId) return false;
  if (bridgebot && userId === bridgebot) return true;
  return BRIDGE_BOT_RE.test(localpartOf(userId));
}

export function parseMxc(url: unknown): { server: string; mediaId: string } | null {
  if (typeof url !== "string" || !url.startsWith("mxc://")) return null;
  const rest = url.slice(6);
  if (!rest || /[\\?#%\s\u0000-\u001f\u007f]/.test(rest)) return null;
  const parts = rest.split("/");
  if (parts.length !== 2) return null;
  const [server, mediaId] = parts;
  if (!server || !mediaId) return null;
  if (server === "." || server === ".." || server.includes("..") || !MXC_SERVER_RE.test(server)) return null;
  if (mediaId === "." || mediaId === ".." || mediaId.includes("..") || !MXC_MEDIA_ID_RE.test(mediaId)) return null;
  return { server, mediaId };
}

export function mxcDownloadPath(url: unknown): string | null {
  const p = parseMxc(url);
  if (!p) return null;
  return `v1/media/download/${encodeURIComponent(p.server)}/${encodeURIComponent(p.mediaId)}`;
}

export function mxcThumbnailPath(url: unknown, width = 96, height = 96, method: "crop" | "scale" = "crop"): string | null {
  const p = parseMxc(url);
  if (!p) return null;
  const w = Math.max(16, Math.min(512, Math.round(width)));
  const h = Math.max(16, Math.min(512, Math.round(height)));
  const m = method === "scale" ? "scale" : "crop";
  return `v1/media/thumbnail/${encodeURIComponent(p.server)}/${encodeURIComponent(p.mediaId)}?width=${w}&height=${h}&method=${m}`;
}

function networkOf(id: string, name = ""): NetworkId | null {
  const protoId = id.toLowerCase().trim();
  const protoName = name.toLowerCase().trim();
  if (protoId.includes("signal") || protoName.includes("signal")) return "signal";
  if (protoId.includes("telegram") || protoName.includes("telegram")) return "telegram";
  if (protoId.includes("whatsapp") || protoName.includes("whatsapp")) return "whatsapp";
  if (
    protoId === "sms" || protoId === "rcs" || protoId === "phone" || protoId.includes("gmessages") || protoId.includes("googlemessages") || protoId.includes("androidsms") ||
    protoName.includes("google messages") || /\bsms\b/.test(protoName) || /\brcs\b/.test(protoName)
  ) return "sms";
  if (protoId === "ig" || protoId.includes("instagram") || protoName.includes("instagram")) return "instagram";
  if (protoId === "fb" || protoId.includes("facebook") || protoId.includes("messenger") || protoName.includes("facebook") || protoName.includes("messenger")) return "messenger";
  return null;
}

/** The network a bridge bot works for, from its name (`@signalbot`, `@mautrix-whatsappbot`): its management room sits
 *  under that network's tab. A bot whose name says none (`@metabot`, `@bridgebot`) is plain Matrix. */
function botNetwork(userId: string): NetworkId | null {
  return networkOf(localpartOf(userId).replace(/^mautrix[-_]?/i, "").replace(/bot$/i, ""));
}

export function classifyNetwork(input: {
  bridge?: MxBridgeContent | null;
  heroes?: string[];
  members?: Record<string, MxMember>;
  me?: string;
}): { network: NetworkId; isBridgeBot: boolean } {
  const bridge = input.bridge ?? null;
  const me = input.me ?? "";
  const bridgebot = typeof bridge?.bridgebot === "string" ? bridge.bridgebot : null;

  const candidateIds = (input.heroes && input.heroes.length ? input.heroes : Object.keys(input.members ?? {})).filter((u) => u && u !== me);
  const onlyBridgeBots = candidateIds.length > 0 && candidateIds.every((u) => isBridgeBotUser(u, bridgebot));
  const fromBridge = bridge ? networkOf(String(bridge.protocol?.id ?? ""), String(bridge.protocol?.displayname ?? "")) : null;

  // A room with only a bridge bot in it (no m.bridge, or one with no channel) is that bridge's management room
  if (onlyBridgeBots && !bridge?.channel?.id) {
    return { network: fromBridge ?? botNetwork(candidateIds[0]) ?? "matrix", isBridgeBot: true };
  }
  if (!bridge) return { network: "matrix", isBridgeBot: onlyBridgeBots };
  return { network: fromBridge ?? "matrix", isBridgeBot: fromBridge ? false : onlyBridgeBots };
}

export function initialsOf(name: string): string {
  const cleaned = name.replace(/^[#@]+/, "").trim();
  if (!cleaned) return "?";
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    const a = Array.from(words[0])[0] ?? "";
    const b = Array.from(words[words.length - 1])[0] ?? "";
    return (a + b).toUpperCase();
  }
  return (Array.from(words[0])[0] ?? "?").toUpperCase();
}

export function resolveRoomDisplay(input: {
  roomId: string;
  roomName?: string | null;
  canonicalAlias?: string | null;
  roomAvatar?: string | null;
  heroes?: string[];
  members?: Record<string, MxMember>;
  me?: string;
  bridgebot?: string | null;
  isDirect?: boolean;
}): { displayName: string; avatarUrl: string | null; initials: string } {
  const me = input.me ?? "";
  const members = input.members ?? {};
  const allOthers = (input.heroes && input.heroes.length ? input.heroes : Object.keys(members)).filter((u) => u && u !== me);
  const humanOthers = allOthers.filter((u) => !isBridgeBotUser(u, input.bridgebot));
  const partnerIds = humanOthers.length ? humanOthers : allOthers;

  // Avatar resolution: valid m.room.avatar -> single DM partner avatar_url -> null
  let avatarUrl: string | null = parseMxc(input.roomAvatar) ? (input.roomAvatar as string) : null;
  if (!avatarUrl && partnerIds.length === 1) {
    const heroAvatar = members[partnerIds[0]]?.avatar_url;
    if (parseMxc(heroAvatar)) avatarUrl = heroAvatar as string;
  }

  // Priority 1: explicit m.room.name
  const explicitName = typeof input.roomName === "string" ? input.roomName.trim() : "";
  if (explicitName) {
    return { displayName: explicitName, avatarUrl, initials: initialsOf(explicitName) };
  }

  // Priority 2: DM / hero displayname from summary.m.heroes + m.room.member
  const heroNames = partnerIds
    .map((id) => (typeof members[id]?.displayname === "string" ? members[id].displayname!.trim() : ""))
    .filter(Boolean);
  if (heroNames.length) {
    const label = heroNames.length <= 3 ? heroNames.join(", ") : `${heroNames.slice(0, 2).join(", ")} +${heroNames.length - 2}`;
    return { displayName: label, avatarUrl, initials: initialsOf(heroNames[0]) };
  }

  // Priority 3: m.room.canonical_alias (cleaned without :homeserver)
  const alias = typeof input.canonicalAlias === "string" ? input.canonicalAlias.trim() : "";
  if (alias) {
    const colon = alias.indexOf(":");
    const prettyAlias = colon > 0 ? alias.slice(0, colon) : alias;
    return { displayName: prettyAlias, avatarUrl, initials: initialsOf(prettyAlias) };
  }

  // Priority 4: cleaned localpart fallback (never raw @signal_1234:host or !roomId:host)
  if (partnerIds.length) {
    const names = partnerIds.slice(0, 2).map(cleanLocalpart);
    const label = names.join(", ");
    return { displayName: label, avatarUrl, initials: initialsOf(names[0]) };
  }

  const fallback = input.isDirect ? "Direct message" : "Unnamed room";
  return { displayName: fallback, avatarUrl, initials: initialsOf(fallback) };
}

function stripReplyFallback(body: string): string {
  if (!body.startsWith("> ")) return body;
  const lines = body.split("\n");
  let i = 0;
  while (i < lines.length && lines[i].startsWith(">")) i++;
  if (i > 0 && i < lines.length && lines[i].trim() === "") i++;
  const rest = lines.slice(i).join("\n");
  return rest.length > 0 ? rest : body;
}

function extractMedia(content: Record<string, any>): MediaAttachment | null {
  const msgtype = String(content.msgtype ?? "");
  const kind = msgtype === "m.image" ? "image" : msgtype === "m.audio" ? "audio" : msgtype === "m.video" ? "video" : msgtype === "m.file" ? "file" : null;
  if (!kind) return null;
  const url = content.url;
  if (!parseMxc(url)) return null;
  const info = (content.info && typeof content.info === "object" ? content.info : {}) as Record<string, any>;
  const rawBody = typeof content.body === "string" ? content.body : "";
  const rawFile = typeof content.filename === "string" && content.filename.trim() ? content.filename.trim() : "";
  const filename = rawFile || rawBody || kind;
  const caption = rawFile && rawBody && rawBody !== rawFile ? rawBody : "";
  return {
    kind,
    mxcUrl: url,
    filename,
    caption,
    mimetype: typeof info.mimetype === "string" ? info.mimetype : "application/octet-stream",
    size: typeof info.size === "number" && Number.isFinite(info.size) ? info.size : null,
    w: typeof info.w === "number" && info.w > 0 ? Math.round(info.w) : null,
    h: typeof info.h === "number" && info.h > 0 ? Math.round(info.h) : null,
    duration: typeof info.duration === "number" && info.duration >= 0 ? info.duration : null,
    voice: kind === "audio" && (content["org.matrix.msc3245.voice"] !== undefined || content["m.voice"] !== undefined),
  };
}

export function foldTimeline(events: readonly MxEvent[], me: string): FoldedMessage[] {
  // Deduplicate by event_id while preserving chronological order
  const seen = new Map<string, { ev: MxEvent; order: number }>();
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (!ev || typeof ev.event_id !== "string" || !ev.event_id) continue;
    if (!seen.has(ev.event_id)) seen.set(ev.event_id, { ev, order: i });
  }
  const ordered = [...seen.values()]
    .sort((a, b) => (a.ev.origin_server_ts ?? 0) - (b.ev.origin_server_ts ?? 0) || a.order - b.order)
    .map((x) => x.ev);

  // 1. Collect all redacted event IDs
  const redacted = new Set<string>();
  for (const ev of ordered) {
    if (ev.unsigned?.redacted_because && ev.event_id) redacted.add(ev.event_id);
    if (ev.type === "m.room.redaction") {
      const target = typeof ev.redacts === "string" ? ev.redacts : typeof ev.content?.redacts === "string" ? ev.content.redacts : "";
      if (target) redacted.add(target);
    }
  }

  // 2. Collect latest non-redacted m.replace edits per target event (sender checked against original below)
  const editsByTarget = new Map<string, MxEvent[]>();
  const reactionsByTarget = new Map<string, MxEvent[]>();
  const baseMessages: MxEvent[] = [];

  for (const ev of ordered) {
    const id = ev.event_id!;
    const c = ev.content ?? {};
    const rel = c["m.relates_to"];

    if (ev.type === "m.reaction") {
      if (redacted.has(id)) continue;
      if (rel?.rel_type === "m.annotation" && typeof rel.event_id === "string" && typeof rel.key === "string" && rel.key.trim()) {
        let list = reactionsByTarget.get(rel.event_id);
        if (!list) { list = []; reactionsByTarget.set(rel.event_id, list); }
        list.push(ev);
      }
      continue;
    }

    if (ev.type !== "m.room.message") continue;

    if (rel?.rel_type === "m.replace" && typeof rel.event_id === "string") {
      if (redacted.has(id)) continue;
      let list = editsByTarget.get(rel.event_id);
      if (!list) { list = []; editsByTarget.set(rel.event_id, list); }
      list.push(ev);
      continue;
    }

    baseMessages.push(ev);
  }

  // 3. Build folded messages with edits, redactions, and reactions
  const byId = new Map<string, FoldedMessage>();
  const replyTargets = new Map<string, string>();
  const out: FoldedMessage[] = [];

  for (const ev of baseMessages) {
    const id = ev.event_id!;
    const sender = ev.sender ?? "";
    const ts = ev.origin_server_ts ?? 0;
    const isRedacted = redacted.has(id);
    const origContent = ev.content ?? {};
    const origReplyId = typeof origContent["m.relates_to"]?.["m.in_reply_to"]?.event_id === "string"
      ? (origContent["m.relates_to"]["m.in_reply_to"].event_id as string)
      : null;

    let effectiveContent: Record<string, any> = origContent;
    let edited = false;

    if (!isRedacted) {
      // Check server-aggregated unsigned replacement first (when edit event wasn't in window)
      const aggReplace = ev.unsigned?.["m.relations"]?.["m.replace"] as MxEvent | undefined;
      if (aggReplace && aggReplace.sender === sender && !redacted.has(aggReplace.event_id ?? "") && aggReplace.content?.["m.new_content"]) {
        effectiveContent = aggReplace.content["m.new_content"];
        edited = true;
      }
      // Apply timeline edits from the SAME sender only (latest wins)
      const edits = editsByTarget.get(id);
      if (edits) {
        for (const ed of edits) {
          if (ed.sender === sender && ed.content?.["m.new_content"] && typeof ed.content["m.new_content"] === "object") {
            effectiveContent = ed.content["m.new_content"];
            edited = true;
          }
        }
      }
    }

    const msgtype = isRedacted ? "" : String(effectiveContent.msgtype ?? "m.text");
    const media = isRedacted ? null : extractMedia(effectiveContent);
    const rawBody = isRedacted ? "" : typeof effectiveContent.body === "string" ? effectiveContent.body : "";
    const body = isRedacted ? "" : media ? media.caption : origReplyId ? stripReplyFallback(rawBody) : rawBody;

    // Aggregate reactions (deduplicated per sender+key, preserving first-seen key order)
    const reactions: ReactionSummary[] = [];
    if (!isRedacted) {
      const rxEvents = reactionsByTarget.get(id) ?? [];
      const keyMap = new Map<string, Set<string>>();
      for (const rx of rxEvents) {
        const key = String(rx.content?.["m.relates_to"]?.key ?? "").trim();
        const rxSender = rx.sender ?? "";
        if (!key || !rxSender) continue;
        let senders = keyMap.get(key);
        if (!senders) { senders = new Set(); keyMap.set(key, senders); }
        senders.add(rxSender);
      }
      for (const [key, senders] of keyMap) {
        reactions.push({ key, count: senders.size, mine: senders.has(me) });
      }
    }

    const msg: FoldedMessage = {
      eventId: id,
      sender,
      ts,
      msgtype,
      body,
      edited,
      redacted: isRedacted,
      media,
      reactions,
      replyTo: null,
    };
    if (!isRedacted && origReplyId) replyTargets.set(id, origReplyId);
    byId.set(id, msg);
    out.push(msg);
  }

  // 4. Resolve reply snippets using post-edit, post-redaction targets
  for (const msg of out) {
    const targetId = replyTargets.get(msg.eventId);
    if (!targetId) continue;
    const target = byId.get(targetId);
    if (!target) {
      msg.replyTo = { eventId: targetId, sender: "", body: "", redacted: false, missing: true };
    } else {
      const snippet = target.redacted
        ? ""
        : target.body || (target.media ? `[${target.media.kind}] ${target.media.filename}` : "");
      msg.replyTo = {
        eventId: targetId,
        sender: target.sender,
        body: snippet.length > 140 ? `${snippet.slice(0, 140)}…` : snippet,
        redacted: target.redacted,
        missing: false,
      };
    }
  }

  return out;
}

export function previewTextOf(msg: FoldedMessage): string {
  if (msg.redacted) return "Message deleted";
  if (msg.media) {
    const label = msg.media.kind === "image" ? "Photo" : msg.media.kind === "audio" ? (msg.media.voice ? "Voice message" : "Audio") : msg.media.kind === "video" ? "Video" : msg.media.filename;
    return msg.body ? `${label}: ${msg.body}` : label;
  }
  return msg.body.replace(/\s+/g, " ").trim();
}

// the state Comms reads. It goes in the timeline filter too: a name or a member set within the timeline's window comes
// only there (a homeserver leaves it out of `state`), and a filter without it would drop it altogether
const STATE_TYPES = ["m.room.name", "m.room.canonical_alias", "m.room.avatar", "m.room.member", "m.bridge", "uk.half-shot.bridge"];

export function buildSyncFilter(timelineLimit = 5) {
  return {
    presence: { not_types: ["*"] },
    account_data: { types: ["m.direct"] },
    room: {
      ephemeral: { not_types: ["*"] },
      account_data: { not_types: ["*"] },
      state: {
        lazy_load_members: true,
        types: STATE_TYPES,
      },
      timeline: {
        limit: timelineLimit,
        types: ["m.room.message", "m.room.redaction", "m.reaction", ...STATE_TYPES],
      },
    },
  };
}

export function createStore(): CommsStore {
  return { nextBatch: null, directRooms: new Set(), rooms: {} };
}

/** `fillOnly`: state from history (older than what the room holds) fills what it lacks, never replacing it. */
function applyStateEvent(room: RoomRecord, ev: MxEvent, fillOnly = false): void {
  const c = ev.content ?? {};
  if (fillOnly) {
    const known = ev.type === "m.room.member" ? Boolean(ev.state_key && room.members[ev.state_key])
      : ev.type === "m.room.name" ? room.roomName !== null
      : ev.type === "m.room.canonical_alias" ? room.canonicalAlias !== null
      : ev.type === "m.room.avatar" ? room.roomAvatar !== null
      : room.bridge !== null;
    if (known) return;
  }
  if (ev.type === "m.room.name") {
    room.roomName = typeof c.name === "string" && c.name.trim() ? c.name.trim() : null;
  } else if (ev.type === "m.room.canonical_alias") {
    room.canonicalAlias = typeof c.alias === "string" && c.alias.trim() ? c.alias.trim() : null;
  } else if (ev.type === "m.room.avatar") {
    room.roomAvatar = typeof c.url === "string" && c.url.trim() ? c.url.trim() : null;
  } else if (ev.type === "m.bridge" || ev.type === "uk.half-shot.bridge") {
    if (c && typeof c === "object" && (c.protocol || c.bridgebot || c.channel)) {
      room.bridge = {
        bridgebot: typeof c.bridgebot === "string" ? c.bridgebot : undefined,
        protocol: c.protocol && typeof c.protocol === "object" ? { id: c.protocol.id, displayname: c.protocol.displayname } : undefined,
        channel: c.channel && typeof c.channel === "object" ? { id: c.channel.id, displayname: c.channel.displayname } : undefined,
      };
    }
  } else if (ev.type === "m.room.member" && typeof ev.state_key === "string" && ev.state_key) {
    room.members[ev.state_key] = {
      displayname: typeof c.displayname === "string" ? c.displayname : room.members[ev.state_key]?.displayname ?? null,
      avatar_url: typeof c.avatar_url === "string" ? c.avatar_url : room.members[ev.state_key]?.avatar_url ?? null,
      membership: typeof c.membership === "string" ? c.membership : room.members[ev.state_key]?.membership ?? null,
    };
  }
}

function mergeEventsDedup(existing: readonly MxEvent[], incoming: readonly MxEvent[]): MxEvent[] {
  if (!incoming.length) return [...existing];
  const byId = new Map<string, MxEvent>();
  for (const e of existing) if (e.event_id) byId.set(e.event_id, e);
  // the server's copy wins over ours (a sent message is stamped with this device's clock until sync brings it)
  for (const e of incoming) if (e.event_id) byId.set(e.event_id, e);
  return [...byId.values()].sort((a, b) => (a.origin_server_ts ?? 0) - (b.origin_server_ts ?? 0));
}

function recomputeRoom(room: RoomRecord, me: string): RoomRecord {
  const { network, isBridgeBot } = classifyNetwork({
    bridge: room.bridge,
    heroes: room.heroes,
    members: room.members,
    me,
  });
  const { displayName, avatarUrl, initials } = resolveRoomDisplay({
    roomId: room.id,
    roomName: room.roomName,
    canonicalAlias: room.canonicalAlias,
    roomAvatar: room.roomAvatar,
    heroes: room.heroes,
    members: room.members,
    me,
    bridgebot: room.bridge?.bridgebot ?? null,
    isDirect: room.isDirect,
  });

  const folded = foldTimeline(room.events, me);
  const last = folded.length ? folded[folded.length - 1] : null;
  // a room sorts by its newest activity (a reaction too), its preview by its newest message
  const newestTs = room.events.reduce((t, e) => (e.type === "m.redaction" || e.type === "m.room.redaction" ? t : Math.max(t, e.origin_server_ts ?? 0)), 0);
  const lastTs = Math.max(last ? last.ts : room.lastTs, newestTs);
  const lastSender = last ? last.sender : room.lastSender;
  const lastSenderName = !lastSender
    ? ""
    : lastSender === me
      ? "You"
      : room.members[lastSender]?.displayname?.trim() || cleanLocalpart(lastSender);
  const lastPreview = last ? previewTextOf(last) : room.lastPreview;
  const needsReply = !isBridgeBot && ((Boolean(last && !last.redacted && last.sender !== me)) || room.notificationCount > 0);

  return {
    ...room,
    network,
    isBridgeBot,
    displayName,
    avatarUrl,
    initials,
    lastTs,
    lastSender,
    lastSenderName,
    lastPreview,
    needsReply,
  };
}

function emptyRoom(id: string, isDirect: boolean): RoomRecord {
  return {
    id,
    roomName: null,
    canonicalAlias: null,
    roomAvatar: null,
    bridge: null,
    heroes: [],
    members: {},
    events: [],
    prevBatch: null,
    epoch: 0,
    historyLoaded: false,
    hasMore: true,
    notificationCount: 0,
    highlightCount: 0,
    isDirect,
    network: "matrix",
    isBridgeBot: false,
    displayName: isDirect ? "Direct message" : "Unnamed room",
    avatarUrl: null,
    initials: "?",
    lastTs: 0,
    lastSender: "",
    lastSenderName: "",
    lastPreview: "",
    needsReply: false,
  };
}

export function mergeSync(store: CommsStore, sync: SyncResponse, me: string): CommsStore {
  const directRooms = new Set(store.directRooms);
  for (const ev of sync.account_data?.events ?? []) {
    if (ev.type === "m.direct" && ev.content && typeof ev.content === "object") {
      directRooms.clear();
      for (const ids of Object.values(ev.content)) {
        if (Array.isArray(ids)) for (const id of ids) if (typeof id === "string") directRooms.add(id);
      }
    }
  }

  const rooms: Record<string, RoomRecord> = { ...store.rooms };

  for (const leftId of Object.keys(sync.rooms?.leave ?? {})) {
    delete rooms[leftId];
  }

  for (const [roomId, joined] of Object.entries(sync.rooms?.join ?? {})) {
    const prev = rooms[roomId];
    const next: RoomRecord = prev
      ? { ...prev, members: { ...prev.members }, heroes: [...prev.heroes], isDirect: directRooms.has(roomId) || prev.isDirect }
      : emptyRoom(roomId, directRooms.has(roomId));

    if (Array.isArray(joined.summary?.["m.heroes"])) {
      next.heroes = joined.summary["m.heroes"].filter((u): u is string => typeof u === "string");
    }
    if (typeof joined.unread_notifications?.notification_count === "number") {
      next.notificationCount = joined.unread_notifications.notification_count;
    }
    if (typeof joined.unread_notifications?.highlight_count === "number") {
      next.highlightCount = joined.unread_notifications.highlight_count;
    }

    for (const ev of joined.state?.events ?? []) applyStateEvent(next, ev);
    const tlEvents = joined.timeline?.events ?? [];
    for (const ev of tlEvents) {
      if (typeof ev.state_key === "string") applyStateEvent(next, ev);
    }

    const msgEvents = tlEvents.filter((e) => e.type === "m.room.message" || e.type === "m.room.redaction" || e.type === "m.reaction");
    const prevBatch = typeof joined.timeline?.prev_batch === "string" && joined.timeline.prev_batch ? joined.timeline.prev_batch : null;
    if (joined.timeline?.limited && prev && prevBatch) {
      // more came than this sync carries: what we held is cut off from it, so start again from here and let
      // Load older page back through the gap (never older messages shown right next to new ones)
      next.events = mergeEventsDedup([], msgEvents);
      next.prevBatch = prevBatch;
      next.hasMore = true;
      next.epoch = prev.epoch + 1;
    } else {
      next.events = mergeEventsDedup(next.events, msgEvents);
      if (!next.historyLoaded && prevBatch) next.prevBatch = prevBatch;
    }

    rooms[roomId] = recomputeRoom(next, me);
  }

  // Re-evaluate isDirect for untouched rooms if m.direct changed
  if (sync.account_data?.events?.some((e) => e.type === "m.direct")) {
    for (const [id, r] of Object.entries(rooms)) {
      const shouldBeDirect = directRooms.has(id);
      if (r.isDirect !== shouldBeDirect) rooms[id] = recomputeRoom({ ...r, isDirect: shouldBeDirect }, me);
    }
  }

  return {
    nextBatch: sync.next_batch ?? store.nextBatch,
    directRooms,
    rooms,
  };
}

export function mergeHistory(
  store: CommsStore,
  roomId: string,
  chunk: readonly MxEvent[],
  endToken: string | null | undefined,
  me: string,
  stateEvents: readonly MxEvent[] = [],
  epoch?: number,
): CommsStore {
  const prev = store.rooms[roomId];
  if (!prev) return store;
  // asked for before a limited sync started the timeline again: it belongs before a gap, so it is dropped
  if (epoch !== undefined && epoch !== prev.epoch) return store;
  const next: RoomRecord = { ...prev, members: { ...prev.members }, heroes: [...prev.heroes] };
  // newest first, and older than what sync gave: the first seen of each fills a gap, nothing is replaced
  for (const ev of stateEvents) applyStateEvent(next, ev, true);
  for (const ev of chunk) if (typeof ev.state_key === "string") applyStateEvent(next, ev, true);
  const msgEvents = chunk.filter((e) => e.type === "m.room.message" || e.type === "m.room.redaction" || e.type === "m.reaction");
  next.events = mergeEventsDedup(next.events, msgEvents);
  next.prevBatch = typeof endToken === "string" && endToken ? endToken : null;
  next.historyLoaded = true;
  next.hasMore = Boolean(next.prevBatch) && chunk.length > 0;
  return { ...store, rooms: { ...store.rooms, [roomId]: recomputeRoom(next, me) } };
}

export function appendSentMessage(store: CommsStore, roomId: string, ev: MxEvent, me: string): CommsStore {
  const prev = store.rooms[roomId];
  if (!prev) return store;
  const next: RoomRecord = {
    ...prev,
    notificationCount: 0,
    highlightCount: 0,
    events: mergeEventsDedup(prev.events, [ev]),
  };
  return { ...store, rooms: { ...store.rooms, [roomId]: recomputeRoom(next, me) } };
}

export function sortRooms(rooms: readonly RoomRecord[]): RoomRecord[] {
  return [...rooms].sort((a, b) => b.lastTs - a.lastTs || a.displayName.localeCompare(b.displayName) || a.id.localeCompare(b.id));
}

export function availableNetworkTabs(rooms: readonly RoomRecord[]): { key: string; label: string; count: number }[] {
  const counts = new Map<NetworkId, { total: number; reply: number }>();
  let totalReply = 0;
  for (const r of rooms) {
    const cur = counts.get(r.network) ?? { total: 0, reply: 0 };
    cur.total++;
    if (r.needsReply) { cur.reply++; totalReply++; }
    counts.set(r.network, cur);
  }
  const tabs: { key: string; label: string; count: number }[] = [{ key: "all", label: "All", count: totalReply }];
  for (const net of NETWORK_ORDER) {
    const c = counts.get(net);
    if (c && c.total > 0) tabs.push({ key: net, label: NETWORK_META[net].label, count: c.reply });
  }
  return tabs;
}

export function filterRooms(
  rooms: readonly RoomRecord[],
  opts: { tab: string; needsReplyOnly: boolean; query: string },
): RoomRecord[] {
  const q = opts.query.trim().toLowerCase();
  return rooms.filter((r) => {
    if (opts.tab !== "all" && r.network !== opts.tab) return false;
    if (opts.needsReplyOnly && !r.needsReply) return false;
    if (!q) return true;
    return (
      r.displayName.toLowerCase().includes(q) ||
      r.lastPreview.toLowerCase().includes(q) ||
      r.lastSenderName.toLowerCase().includes(q) ||
      NETWORK_META[r.network].label.toLowerCase().includes(q)
    );
  });
}

// ── Bounded LRU Object URL Cache ──────────────────────────────────────────────

export type BlobCache = {
  get(key: string): string | undefined;
  set(key: string, url: string): void;
  acquire(key: string): void;
  release(key: string): void;
  clear(): void;
  size(): number;
};

export function createBlobCache(maxSize: number, revoke: (url: string) => void = (u) => URL.revokeObjectURL(u)): BlobCache {
  const entries = new Map<string, string>();
  const refs = new Map<string, number>();

  const evict = (keep?: string) => {
    for (const [k, url] of entries) {
      if (entries.size <= maxSize) break;
      if (k === keep || (refs.get(k) ?? 0) > 0) continue;
      entries.delete(k);
      revoke(url);
    }
  };

  return {
    get(key: string) {
      const val = entries.get(key);
      if (val !== undefined) {
        entries.delete(key);
        entries.set(key, val);
      }
      return val;
    },
    set(key: string, url: string) {
      const prev = entries.get(key);
      if (prev && prev !== url) revoke(prev);
      entries.delete(key);
      entries.set(key, url);
      evict(key);
    },
    acquire(key: string) {
      refs.set(key, (refs.get(key) ?? 0) + 1);
    },
    release(key: string) {
      const next = (refs.get(key) ?? 1) - 1;
      if (next <= 0) refs.delete(key);
      else refs.set(key, next);
      evict();
    },
    clear() {
      for (const url of entries.values()) revoke(url);
      entries.clear();
      refs.clear();
    },
    size() {
      return entries.size;
    },
  };
}

// ── Matrix HTTP Client (via Parachute services broker) ────────────────────────

class NoTokenError extends Error {
  constructor() { super("NO_TOKEN"); }
}

/** A missing token: the homeserver's 401, or the app refusing to send without one (`no_token`, "Give it a token
 *  first."). Not any error that merely says "token" (a stale sync token is a 400 to retry). */
export function isNoToken(e: any): boolean {
  return e instanceof NoTokenError || e?.code === "no_token" || /\bno_token\b|give it a token|the token kept/i.test(String(e?.message ?? ""));
}

async function mxJson(path: string, init: { method?: string; body?: unknown } = {}): Promise<any> {
  const r: any = await services.fetch("matrix", path, {
    method: init.method ?? "GET",
    headers: { "content-type": "application/json", accept: "application/json" },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    as: "json",
  });
  if (r.status === 401) throw new NoTokenError();
  if (r.status >= 300) throw new Error(r.body?.error ?? `the homeserver said ${r.status}`);
  return r.body;
}

async function mxBytes(path: string): Promise<{ bytes: ArrayBuffer; contentType: string }> {
  const r: any = await services.fetch("matrix", path, { method: "GET", as: "bytes" });
  if (r.status === 401) throw new NoTokenError();
  if (r.status >= 300) throw new Error(`media fetch failed (${r.status})`);
  const ct = String(r.headers?.["content-type"] ?? r.headers?.["Content-Type"] ?? "application/octet-stream");
  return { bytes: r.body as ArrayBuffer, contentType: ct };
}

const roomSeg = (id: string) => encodeURIComponent(id);
// /messages with the members of the senders it returns (its `state`), so older senders show their names
const MESSAGES_FILTER = encodeURIComponent(JSON.stringify({ lazy_load_members: true }));
const fmtSize = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);

// Bounded media + avatar caches (revoked cleanly on eviction and applet unmount)
const avatarCache = createBlobCache(80);
const mediaCache = createBlobCache(48);
const inFlightBytes = new Map<string, Promise<string>>();

// A few avatar fetches at a time, so scrolling 700+ rooms never crowds /sync or send. The newest asked for goes first
// (the rows on screen now), and one whose row has gone is dropped when its turn comes; every promise settles.
let avatarInFlight = 0;
const avatarQueue: (() => void)[] = [];
const AVATAR_MAX_CONCURRENT = 3;

function runAvatarSlot<T>(task: () => Promise<T>, wanted: () => boolean): Promise<T> {
  return new Promise((resolve, reject) => {
    const start = () => {
      if (!wanted()) { reject(new Error("gone")); avatarQueue.pop()?.(); return; }
      avatarInFlight++;
      task().then(resolve, reject).finally(() => {
        avatarInFlight--;
        avatarQueue.pop()?.();
      });
    };
    if (avatarInFlight < AVATAR_MAX_CONCURRENT) start();
    else avatarQueue.push(start);
  });
}

function fetchCachedBlob(cache: BlobCache, path: string, fallbackMime: string, wanted?: () => boolean): Promise<string> {
  const hit = cache.get(path);
  if (hit) return Promise.resolve(hit);
  const existing = inFlightBytes.get(path);
  if (existing) return existing;

  const load = async () => {
    const { bytes, contentType } = await mxBytes(path);
    const url = URL.createObjectURL(new Blob([bytes], { type: contentType || fallbackMime }));
    cache.set(path, url);
    return url;
  };

  const p = (wanted ? runAvatarSlot(load, wanted) : load())
    .finally(() => { inFlightBytes.delete(path); });
  inFlightBytes.set(path, p);
  return p;
}

// ── Styles (theme tokens + 4px spacing rhythm only, monochrome Daylight-ready) ──

const CSS = `
.comms-root, .comms-split-page, .comms-thread-page { overflow-x: hidden; }
.pa-page.comms-split-page { max-width: none; padding: 0; }
.comms-split { display: grid; grid-template-columns: minmax(320px, 380px) minmax(0, 1fr); height: 100dvh; overflow: hidden; }
.comms-pane-list { display: flex; flex-direction: column; min-width: 0; height: 100dvh; overflow-y: auto; padding: var(--pad); border-right: 1px solid var(--line); background: var(--bg); box-sizing: border-box; }
.comms-pane-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 0 0 12px; }
.comms-pane-head h2 { margin: 0; font: var(--title-weight) var(--fs-title)/1.1 var(--display, var(--serif)); }
.comms-pane-thread { display: flex; flex-direction: column; min-width: 0; height: 100dvh; overflow: hidden; background: var(--bg); }
.comms-empty-pane { display: grid; place-items: center; height: 100%; padding: var(--pad); }

.comms-controls { margin-bottom: 8px; }
.comms-controls .pa-search { margin-bottom: 8px; }
.comms-controls .pa-tabs { margin-top: 0; }

.comms-list .pa-row { align-items: center; }
.comms-list .pa-row-title { min-width: 0; }
.comms-row-grid { display: flex; align-items: center; gap: 12px; min-width: 0; }
.comms-row-body { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1; }
.comms-row-top { display: flex; align-items: center; gap: 8px; min-width: 0; }
.comms-row-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.comms-row-sub { font: 400 var(--fs-small)/1.35 var(--sans); font-weight: 400; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.comms-row-aside { display: flex; flex-direction: column; align-items: flex-end; gap: 4px; }
.comms-row-aside-top { display: flex; align-items: center; gap: 8px; }
.comms-time { font: italic var(--fs-small) var(--serif); color: var(--muted); white-space: nowrap; font-variant-numeric: tabular-nums; }
.comms-net { display: inline-block; padding: 0 4px; border: 1px solid var(--line); border-radius: var(--radius-field); font: 600 var(--fs-label)/1.5 var(--mono); letter-spacing: .04em; color: var(--muted); background: var(--surface); white-space: nowrap; }
.comms-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--primary, var(--accent)); flex: none; }
.comms-unread { padding: 0 4px; border: 1px solid var(--text); border-radius: var(--radius-field); font: 600 var(--fs-label)/1.4 var(--sans); color: var(--text); font-variant-numeric: tabular-nums; }

.comms-avatar { position: relative; width: 36px; height: 36px; flex: none; border-radius: 50%; border: 1px solid var(--line); background: var(--surface); color: var(--text); display: inline-grid; place-items: center; font: 600 var(--fs-small) var(--serif); overflow: hidden; }
.comms-avatar.comms-avatar-sm { width: 28px; height: 28px; font-size: var(--fs-label); }
.comms-avatar img { width: 100%; height: 100%; object-fit: cover; display: block; }

.pa-page.comms-thread-page { max-width: none; padding: 0; height: 100dvh; display: flex; flex-direction: column; overflow: hidden; }
.comms-thread { display: flex; flex-direction: column; flex: 1; min-height: 0; min-width: 0; }
.comms-thread-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px var(--pad); border-bottom: 1px solid var(--line); background: var(--bg); flex: none; }
.comms-thread-head-left { display: flex; align-items: center; gap: 8px; min-width: 0; }
.comms-thread-ident { display: flex; flex-direction: column; min-width: 0; }
.comms-thread-title { margin: 0; font: 600 var(--fs-head)/1.2 var(--serif); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.comms-thread-sub { font: var(--fs-small)/1.3 var(--sans); color: var(--muted); }

.comms-scroll { flex: 1; min-height: 0; overflow-y: auto; overflow-x: hidden; padding: 16px var(--pad); }
.comms-scroll-inner { max-width: var(--measure); margin: 0 auto; display: flex; flex-direction: column; gap: 4px; }
.comms-older { display: flex; justify-content: center; margin: 0 0 12px; }

.comms-day { display: flex; align-items: center; gap: 12px; margin: 16px 0 8px; color: var(--muted); font: 600 var(--fs-label) var(--sans); }
.comms-day::before, .comms-day::after { content: ""; flex: 1; border-top: 1px solid var(--line); }

.comms-msg { display: flex; flex-direction: column; align-items: flex-start; margin-top: 8px; min-width: 0; max-width: 100%; }
.comms-msg.comms-grouped { margin-top: 2px; }
.comms-msg.comms-mine { align-items: flex-end; }
.comms-msg-meta { display: flex; align-items: baseline; gap: 8px; margin-bottom: 2px; font-size: var(--fs-small); }
.comms-msg-who { font-weight: 600; color: var(--text); }
.comms-msg-when { color: var(--muted); font-size: var(--fs-label); font-variant-numeric: tabular-nums; }

.comms-bubble { max-width: min(86%, 44em); padding: 8px 12px; border: 1px solid var(--line); border-radius: var(--radius-card); background: var(--surface); color: var(--text); overflow-wrap: anywhere; white-space: pre-wrap; box-sizing: border-box; }
.comms-mine .comms-bubble { background: var(--tint); border-color: var(--text); }
.comms-notice .comms-bubble { color: var(--muted); background: var(--bg); }
.comms-emote { font-style: italic; }
.comms-edited { margin-left: 8px; font-size: var(--fs-label); color: var(--muted); }
.comms-redacted { font-style: italic; color: var(--muted); font-size: var(--fs-small); }

.comms-reply { margin: 0 0 8px; padding: 4px 8px; border-left: var(--line-quote); background: var(--bg); font-size: var(--fs-small); color: var(--muted); overflow-wrap: anywhere; }
.comms-reply-who { font-weight: 600; color: var(--text); margin-right: 8px; }

.comms-reactions { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; }
.comms-rx { display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border: 1px solid var(--line); border-radius: var(--radius-field); background: var(--surface); font: var(--fs-label) var(--sans); font-variant-numeric: tabular-nums; color: var(--text); }
.comms-rx.comms-rx-mine { border-color: var(--text); font-weight: 600; }

.comms-media { margin-top: 4px; max-width: 100%; }
.comms-img { display: block; max-width: min(100%, 360px); height: auto; border-radius: var(--radius-field); border: 1px solid var(--line); }
.comms-img-wait { width: min(100%, 360px); max-width: 100%; border-radius: var(--radius-field); border: 1px solid var(--line); background: var(--bg); }
.comms-video { display: block; max-width: min(100%, 360px); border-radius: var(--radius-field); border: 1px solid var(--line); }
.comms-audio { display: block; max-width: 100%; }
.comms-file { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: var(--fs-small); }
.comms-caption { margin-top: 4px; white-space: pre-wrap; overflow-wrap: anywhere; }

.comms-composer { flex: none; border-top: 1px solid var(--line); background: var(--bg); padding: 8px var(--pad) 12px; }
.comms-composer-in { max-width: var(--measure); margin: 0 auto; }
.comms-composer-to { margin: 0 0 4px; font: var(--fs-label) var(--sans); color: var(--muted); }
.comms-quiet { color: var(--muted); font-size: var(--fs-small); }
`;

// ── UI Sub-components ─────────────────────────────────────────────────────────

function Avatar({ mxcUrl, initials, label, small }: { mxcUrl: string | null; initials: string; label: string; small?: boolean }) {
  const thumbPath = useMemo(() => (mxcUrl ? mxcThumbnailPath(mxcUrl, 72, 72, "crop") : null), [mxcUrl]);
  const [url, setUrl] = useState<string | null>(() => (thumbPath ? avatarCache.get(thumbPath) ?? null : null));
  const [visible, setVisible] = useState(false);
  const hostRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    if (!thumbPath || url) return;
    const el = hostRef.current;
    if (!el || typeof IntersectionObserver !== "function") { setVisible(true); return; }
    let timer: ReturnType<typeof setTimeout> | null = null;
    const io = new IntersectionObserver((entries) => {
      const shownNow = entries.some((e) => e.isIntersecting);
      if (shownNow) {
        timer = setTimeout(() => setVisible(true), 120);
      } else if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    }, { rootMargin: "120px" });
    io.observe(el);
    return () => { io.disconnect(); if (timer) clearTimeout(timer); };
  }, [thumbPath, url]);

  useEffect(() => {
    if (!thumbPath) { setUrl(null); return; }
    const cached = avatarCache.get(thumbPath);
    if (cached) {
      avatarCache.acquire(thumbPath);
      setUrl(cached);
      return () => avatarCache.release(thumbPath);
    }
    setUrl(null);
    if (!visible) return;
    let active = true;
    let acquired = false;
    fetchCachedBlob(avatarCache, thumbPath, "image/jpeg", () => active)
      .then((u) => {
        if (!active) return;
        avatarCache.acquire(thumbPath);
        acquired = true;
        setUrl(u);
      })
      .catch(() => { /* fall back calmly to initials */ });
    return () => {
      active = false;
      if (acquired) avatarCache.release(thumbPath);
    };
  }, [thumbPath, visible]);

  const px = small ? 28 : 36;
  return (
    <span ref={hostRef} className={`comms-avatar${small ? " comms-avatar-sm" : ""}`} aria-hidden="true">
      {url ? <img src={url} alt={label} width={px} height={px} /> : initials}
    </span>
  );
}

function MediaBlock({ media }: { media: MediaAttachment }) {
  const path = useMemo(() => mxcDownloadPath(media.mxcUrl), [media.mxcUrl]);
  const [url, setUrl] = useState<string | null>(() => (path ? mediaCache.get(path) ?? null : null));
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  // a picture loads as the thread opens; a video or voice message only when the person plays it
  const [wanted, setWanted] = useState(media.kind === "image");
  const fileBytes = useRef<ArrayBuffer | null>(null);
  const player = useRef<HTMLMediaElement | null>(null);
  useEffect(() => {
    if (url && wanted && media.kind !== "image") player.current?.play().catch(() => { /* its controls are there */ });
  }, [url, wanted, media.kind]);

  useEffect(() => {
    if (!path || media.kind === "file") return;
    const cached = mediaCache.get(path);
    if (!cached && !wanted) return;
    if (cached) {
      mediaCache.acquire(path);
      setUrl(cached);
      return () => mediaCache.release(path);
    }
    let active = true;
    let acquired = false;
    setFailed(false);
    fetchCachedBlob(mediaCache, path, media.mimetype)
      .then((u) => {
        if (!active) return;
        mediaCache.acquire(path);
        acquired = true;
        setUrl(u);
      })
      .catch(() => { if (active) setFailed(true); });
    return () => {
      active = false;
      if (acquired) mediaCache.release(path);
    };
  }, [path, media.kind, media.mimetype, wanted]);

  const saveFile = async () => {
    if (!path) return;
    setSaving(true);
    try {
      if (!fileBytes.current) {
        const { bytes } = await mxBytes(path);
        fileBytes.current = bytes;
      }
      if (typeof app?.save === "function") {
        const res = await app.save(media.filename, fileBytes.current, media.mimetype || "application/octet-stream");
        toast(`Saved to Downloads as ${res.saved}`);
      } else {
        toast("Saving files isn't supported in this version of Parachute.", { error: true });
      }
    } catch (e: any) {
      if (fileBytes.current && /tap/i.test(String(e?.message ?? ""))) toast("Ready: tap Save again");
      else toast(`Couldn't save ${media.filename}: ${e?.message ?? e}`, { error: true });
    } finally {
      setSaving(false);
    }
  };

  if (!path) return <span className="comms-quiet">Media unavailable</span>;

  if (media.kind === "file") {
    return (
      <div className="comms-media">
        <div className="comms-file">
          <span>{media.filename}{media.size ? ` · ${fmtSize(media.size)}` : ""}</span>
          <Button kind="plain" small busy={saving} onClick={() => void saveFile()}>Save</Button>
        </div>
        {media.caption && <div className="comms-caption">{media.caption}</div>}
      </div>
    );
  }

  if (!url && !wanted) {
    const what = media.kind === "video" ? "video" : media.voice ? "voice message" : "audio";
    const secs = media.duration ? Math.round(media.duration / 1000) : 0;
    const len = secs ? ` · ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}` : media.size ? ` · ${fmtSize(media.size)}` : "";
    return (
      <div className="comms-media">
        <Button kind="plain" small onClick={() => setWanted(true)}>{`Play ${what}${len}`}</Button>
        {media.caption && <div className="comms-caption">{media.caption}</div>}
      </div>
    );
  }
  if (failed) return <div className="comms-media comms-quiet">{media.kind === "image" ? "Photo" : "Media"} unavailable</div>;
  if (!url) {
    if (media.kind === "image" && media.w && media.h) {
      const box = { aspectRatio: `${media.w} / ${media.h}`, width: `min(${media.w}px, 100%, 360px)` };
      return <div className="comms-media"><div className="comms-img-wait" role="img" style={box} aria-label={media.filename} />{media.caption && <div className="comms-caption">{media.caption}</div>}</div>;
    }
    return <div className="comms-media"><Loading>Loading {media.kind}…</Loading></div>;
  }

  if (media.kind === "image") {
    const w = media.w ?? 320;
    const h = media.h ?? 240;
    const box = media.w && media.h ? { aspectRatio: `${w} / ${h}`, width: `min(${w}px, 100%, 360px)`, height: "auto" } : undefined;
    return (
      <div className="comms-media">
        <img className="comms-img" src={url} alt={media.filename} width={w} height={h} style={box} />
        {media.caption && <div className="comms-caption">{media.caption}</div>}
      </div>
    );
  }
  if (media.kind === "video") {
    return (
      <div className="comms-media">
        <video ref={(el) => { player.current = el; }} className="comms-video" src={url} controls playsInline />
        {media.caption && <div className="comms-caption">{media.caption}</div>}
      </div>
    );
  }
  return (
    <div className="comms-media">
      <audio ref={(el) => { player.current = el; }} className="comms-audio" src={url} controls aria-label={media.filename} />
      {media.caption && <div className="comms-caption">{media.caption}</div>}
    </div>
  );
}

// ── Thread View ───────────────────────────────────────────────────────────────

function ThreadView({
  room,
  me,
  draft,
  onDraft,
  onSent,
  onHistory,
  onBackPress,
  showBack,
}: {
  room: RoomRecord;
  me: string;
  draft: string;
  onDraft: (text: string) => void;
  onSent: (ev: MxEvent) => void;
  onHistory: (chunk: MxEvent[], endToken: string | null, state: MxEvent[], epoch: number) => void;
  onBackPress?: () => void;
  showBack: boolean;
}) {
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [historyProblem, setHistoryProblem] = useState<unknown>(null);
  const [sending, setSending] = useState(false);
  const [sendProblem, setSendProblem] = useState<unknown>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const pinnedBottom = useRef(true);
  // the parent hands a fresh callback each render (every live sync); the history load must not restart on that
  const onHistoryRef = useRef(onHistory);
  onHistoryRef.current = onHistory;

  const folded = useMemo(() => foldTimeline(room.events, me), [room.events, me]);
  const net = NETWORK_META[room.network];
  const composerLabel = `Message ${room.displayName} (${net.label})`;

  const senderName = (userId: string) => {
    if (!userId) return "Someone";
    if (userId === me) return "You";
    return room.members[userId]?.displayname?.trim() || cleanLocalpart(userId);
  };

  // Load recent history once on opening a room (never sends m.read!)
  useEffect(() => {
    if (room.historyLoaded) return;
    let active = true;
    setLoadingHistory(true);
    setHistoryProblem(null);
    const epoch = room.epoch;
    mxJson(`v3/rooms/${roomSeg(room.id)}/messages?dir=b&limit=40&filter=${MESSAGES_FILTER}`)
      .then((res) => {
        if (!active) return;
        const chunk = Array.isArray(res?.chunk) ? (res.chunk as MxEvent[]) : [];
        const state = Array.isArray(res?.state) ? (res.state as MxEvent[]) : [];
        onHistoryRef.current(chunk, typeof res?.end === "string" ? res.end : null, state, epoch);
      })
      .catch((e) => { if (active) setHistoryProblem(e); })
      .finally(() => { if (active) setLoadingHistory(false); });
    return () => { active = false; };
  }, [room.id, room.historyLoaded]);

  // Stick to bottom when opening a room, receiving new messages, or as media finishes sizing while near the bottom
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (pinnedBottom.current) el.scrollTop = el.scrollHeight;
  }, [room.id, folded.length]);

  useEffect(() => {
    const el = scrollRef.current;
    const inner = innerRef.current;
    if (!el || !inner || typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(() => {
      if (pinnedBottom.current) el.scrollTop = el.scrollHeight;
    });
    ro.observe(inner);
    return () => ro.disconnect();
  }, [room.id]);

  useEffect(() => {
    pinnedBottom.current = true;
    setSendProblem(null);
  }, [room.id]);

  const loadOlder = async () => {
    if (!room.prevBatch || loadingOlder) return;
    const el = scrollRef.current;
    const prevHeight = el ? el.scrollHeight : 0;
    const prevTop = el ? el.scrollTop : 0;
    pinnedBottom.current = false;
    setLoadingOlder(true);
    setHistoryProblem(null);
    const epoch = room.epoch;
    try {
      const res = await mxJson(`v3/rooms/${roomSeg(room.id)}/messages?dir=b&limit=40&from=${encodeURIComponent(room.prevBatch)}&filter=${MESSAGES_FILTER}`);
      const chunk = Array.isArray(res?.chunk) ? (res.chunk as MxEvent[]) : [];
      const state = Array.isArray(res?.state) ? (res.state as MxEvent[]) : [];
      onHistory(chunk, typeof res?.end === "string" ? res.end : null, state, epoch);
      requestAnimationFrame(() => {
        if (el) el.scrollTop = prevTop + (el.scrollHeight - prevHeight);
      });
    } catch (e) {
      setHistoryProblem(e);
    } finally {
      setLoadingOlder(false);
    }
  };

  const send = async () => {
    const body = draft.trim();
    if (!body || sending) return;
    setSending(true);
    setSendProblem(null);
    try {
      const txn = `c${Date.now()}${Math.random().toString(36).slice(2, 8)}`;
      const res = await mxJson(`v3/rooms/${roomSeg(room.id)}/send/m.room.message/${txn}`, {
        method: "PUT",
        body: { msgtype: "m.text", body },
      });
      pinnedBottom.current = true;
      onSent({
        event_id: res.event_id,
        type: "m.room.message",
        sender: me,
        origin_server_ts: Date.now(),
        content: { msgtype: "m.text", body },
      });
      onDraft("");
    } catch (e) {
      setSendProblem(e);
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="comms-thread" aria-label={`Conversation with ${room.displayName}`}>
      <header className="comms-thread-head">
        <div className="comms-thread-head-left">
          {showBack && onBackPress && (
            <Button kind="quiet" small onClick={onBackPress} aria-label="Back to Comms">← Comms</Button>
          )}
          <Avatar mxcUrl={room.avatarUrl} initials={room.initials} label={room.displayName} small />
          <div className="comms-thread-ident">
            <h2 className="comms-thread-title">{room.displayName}</h2>
            <span className="comms-thread-sub">{net.label}</span>
          </div>
        </div>
        <span className="comms-net">{net.mark}</span>
      </header>

      <div
        className="comms-scroll"
        ref={scrollRef}
        onScroll={() => {
          const el = scrollRef.current;
          if (!el) return;
          pinnedBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 64;
        }}
      >
        <div className="comms-scroll-inner" ref={innerRef} role="log" aria-label={`Messages with ${room.displayName}`}>
          {room.hasMore && room.prevBatch && (
            <div className="comms-older">
              <Button kind="plain" small busy={loadingOlder} onClick={() => void loadOlder()}>Load older</Button>
            </div>
          )}
          {loadingHistory && folded.length === 0 && <Loading>Reading messages…</Loading>}
          {historyProblem ? <Problem error={historyProblem}>Couldn't load messages</Problem> : null}
          {!loadingHistory && folded.length === 0 && <Empty>No messages in this conversation yet.</Empty>}

          {folded.map((msg, idx) => {
            const prev = idx > 0 ? folded[idx - 1] : null;
            const day = when.day(msg.ts);
            const prevDay = prev ? when.day(prev.ts) : "";
            const showDay = Boolean(day && day !== prevDay);
            const grouped = !showDay && Boolean(prev && prev.sender === msg.sender && msg.ts - prev.ts < 300_000 && msg.msgtype !== "m.emote" && prev.msgtype !== "m.emote");
            const mine = msg.sender === me;
            const isNotice = msg.msgtype === "m.notice";
            const isEmote = msg.msgtype === "m.emote";

            return (
              <div key={msg.eventId}>
                {showDay && <div className="comms-day"><span>{day}</span></div>}
                <article className={`comms-msg${mine ? " comms-mine" : ""}${grouped ? " comms-grouped" : ""}${isNotice ? " comms-notice" : ""}`}>
                  {!grouped && (
                    <div className="comms-msg-meta">
                      <span className="comms-msg-who">{senderName(msg.sender)}</span>
                      <span className="comms-msg-when">{when.time(msg.ts)}</span>
                    </div>
                  )}
                  <div className="comms-bubble">
                    {msg.replyTo && (
                      <div className="comms-reply">
                        {msg.replyTo.missing ? (
                          <span>Replying to an earlier message</span>
                        ) : msg.replyTo.redacted ? (
                          <span>Replying to a deleted message</span>
                        ) : (
                          <>
                            <span className="comms-reply-who">{senderName(msg.replyTo.sender)}</span>
                            <span>{msg.replyTo.body}</span>
                          </>
                        )}
                      </div>
                    )}
                    {msg.redacted ? (
                      <span className="comms-redacted">Message deleted</span>
                    ) : (
                      <>
                        {msg.media && <MediaBlock key={msg.media.mxcUrl} media={msg.media} />}
                        {!msg.media && (
                          <span className={isEmote ? "comms-emote" : undefined}>
                            {isEmote ? `* ${senderName(msg.sender)} ${msg.body}` : msg.body}
                          </span>
                        )}
                        {msg.edited && <span className="comms-edited">(edited)</span>}
                      </>
                    )}
                  </div>
                  {msg.reactions.length > 0 && (
                    <div className="comms-reactions">
                      {msg.reactions.map((rx) => (
                        <span key={rx.key} className={`comms-rx${rx.mine ? " comms-rx-mine" : ""}`} aria-label={`${rx.key} ${rx.count}`}>
                          <span>{rx.key}</span>
                          <span>{rx.count}</span>
                        </span>
                      ))}
                    </div>
                  )}
                </article>
              </div>
            );
          })}
        </div>
      </div>

      <div className="comms-composer">
        <div className="comms-composer-in">
          {sendProblem ? <Problem error={sendProblem}>Not sent</Problem> : null}
          <div className="comms-composer-to">Sending via {net.label}</div>
          <Write
            line
            enter="send"
            label={composerLabel}
            placeholder={composerLabel}
            value={draft}
            onChange={onDraft}
            onSend={send}
            send="Send"
            busy={sending}
          />
        </div>
      </div>
    </section>
  );
}

// ── Main Comms Applet ─────────────────────────────────────────────────────────

export default function Comms() {
  const [wide, setWide] = useState(() => typeof matchMedia === "function" && matchMedia("(min-width: 900px)").matches);
  const [me, setMe] = useState("");
  const [store, setStore] = useState<CommsStore>(createStore);
  const [synced, setSynced] = useState(false);
  const [problem, setProblem] = useState<string>("");
  const [runId, setRunId] = useState(0);

  const [tab, setTab] = useSaved("tab", "all");
  const [needsReplyOnly, setNeedsReplyOnly] = useState(false);
  const [query, setQuery] = useState("");
  const [openRoomId, setOpenRoomId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  // Scroll restoration across tabs and list <-> thread navigation
  const listScrollRef = useRef<HTMLDivElement | null>(null);
  const tabScroll = useRef<Record<string, number>>({});
  const phoneScrollY = useRef<number>(0);

  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const mq = matchMedia("(min-width: 900px)");
    const update = () => setWide(mq.matches);
    mq.addEventListener?.("change", update);
    return () => mq.removeEventListener?.("change", update);
  }, []);

  // Revoke cached object URLs cleanly on unmount
  useEffect(() => () => {
    avatarCache.clear();
    mediaCache.clear();
  }, []);

  // The app's Back (its bar, a phone's back) returns from a thread to the list, at the same place; an older app
  // without onBack gets the thread's own Back button instead
  useEffect(() => {
    if (wide || !openRoomId || typeof onBack !== "function") return;
    return onBack(() => closeRoomRef.current(), "Comms");
  }, [wide, openRoomId]);

  // Initial single filtered /sync + continuous long-poll /sync
  useEffect(() => {
    let alive = true;
    setProblem("");

    (async () => {
      await ready();
      try {
        const who = await mxJson("v3/account/whoami");
        if (!alive) return;
        const userId = String(who?.user_id ?? "");
        setMe(userId);

        const initFilter = encodeURIComponent(JSON.stringify(buildSyncFilter(20)));
        const first = (await mxJson(`v3/sync?timeout=0&filter=${initFilter}`)) as SyncResponse;
        if (!alive) return;
        let since = first.next_batch ?? "";
        setStore((prev) => mergeSync(prev, first, userId));
        setSynced(true);

        const liveFilter = encodeURIComponent(JSON.stringify(buildSyncFilter(50)));
        let backoffMs = 3000;
        while (alive && since) {
          try {
            const next = (await mxJson(`v3/sync?timeout=25000&since=${encodeURIComponent(since)}&filter=${liveFilter}`)) as SyncResponse;
            if (!alive) return;
            if (next.next_batch) since = next.next_batch;
            setStore((prev) => mergeSync(prev, next, userId));
            backoffMs = 3000;
          } catch (e: any) {
            if (!alive) return;
            if (isNoToken(e)) {
              setProblem("The homeserver needs a token. Give this applet one in Settings → Applets → Comms: the app keeps it, never the applet.");
              return;
            }
            await new Promise((r) => setTimeout(r, backoffMs));
            backoffMs = Math.min(backoffMs * 2, 10_000);
          }
        }
      } catch (e: any) {
        if (!alive) return;
        const missingToken = isNoToken(e);
        setProblem(
          missingToken
            ? "The homeserver needs a token. Give this applet one in Settings → Applets → Comms: the app keeps it, never the applet."
            : `Couldn't read your messages: ${e?.message ?? e}`,
        );
      }
    })();

    return () => { alive = false; };
  }, [runId]);

  const orderedRooms = useMemo(() => sortRooms(Object.values(store.rooms)), [store.rooms]);
  const tabs = useMemo(() => availableNetworkTabs(orderedRooms), [orderedRooms]);
  const activeTab = useMemo(() => (tabs.some((t) => t.key === tab) ? tab : "all"), [tabs, tab]);
  const visibleRooms = useMemo(() => filterRooms(orderedRooms, { tab: activeTab, needsReplyOnly, query }), [orderedRooms, activeTab, needsReplyOnly, query]);
  const totalNeedsReply = useMemo(() => orderedRooms.filter((r) => r.needsReply).length, [orderedRooms]);

  const switchTab = (nextTab: string) => {
    const curY = wide ? (listScrollRef.current?.scrollTop ?? 0) : window.scrollY;
    tabScroll.current[activeTab] = curY;
    setTab(nextTab);
    requestAnimationFrame(() => {
      const savedY = tabScroll.current[nextTab] ?? 0;
      if (wide && listScrollRef.current) listScrollRef.current.scrollTop = savedY;
      else if (!wide) window.scrollTo(0, savedY);
    });
  };

  const openRoom = (id: string) => {
    if (!wide) phoneScrollY.current = window.scrollY;
    setOpenRoomId(id);
  };

  const closeRoom = () => {
    setOpenRoomId(null);
    requestAnimationFrame(() => window.scrollTo(0, phoneScrollY.current));
  };
  const closeRoomRef = useRef(closeRoom);
  closeRoomRef.current = closeRoom;

  const handleHistory = useCallback((roomId: string) => (chunk: MxEvent[], endToken: string | null, state: MxEvent[], epoch: number) => {
    setStore((prev) => mergeHistory(prev, roomId, chunk, endToken, me, state, epoch));
  }, [me]);

  const handleSent = useCallback((roomId: string) => (ev: MxEvent) => {
    setStore((prev) => appendSentMessage(prev, roomId, ev, me));
  }, [me]);

  const openRoomRecord = openRoomId ? store.rooms[openRoomId] ?? null : null;

  const listRows = useMemo(() => visibleRooms.map((r) => {
    const net = NETWORK_META[r.network];
    // "You:" always; another's name only where it isn't the conversation's own (a group, not a DM)
    const previewPrefix = r.lastSenderName && r.lastPreview && r.lastSenderName !== r.displayName ? `${r.lastSenderName}: ` : "";
    const preview = r.lastPreview ? `${previewPrefix}${r.lastPreview}` : "No messages yet";
    return {
      key: r.id,
      data: { room: r.id, network: r.network },
      strong: r.needsReply,
      current: wide && r.id === openRoomId,
      label: `${r.displayName}, ${net.label}${r.needsReply ? ", needs reply" : ""}`,
      onPress: () => openRoom(r.id),
      title: (
        <span className="comms-row-grid">
          <Avatar mxcUrl={r.avatarUrl} initials={r.initials} label={r.displayName} />
          <span className="comms-row-body">
            <span className="comms-row-top">
              <span className="comms-row-name">{r.displayName}</span>
              {r.needsReply && <span className="comms-dot" aria-hidden="true" />}
            </span>
            <span className="comms-row-sub">{preview}</span>
          </span>
        </span>
      ),
      aside: (
        <span className="comms-row-aside">
          <span className="comms-row-aside-top">
            {activeTab === "all" && <span className="comms-net">{net.mark}</span>}
            {r.lastTs > 0 && <span className="comms-time">{when.short(r.lastTs)}</span>}
          </span>
          {r.notificationCount > 0 && <span className="comms-unread">{r.notificationCount > 99 ? "99+" : r.notificationCount}</span>}
        </span>
      ),
    };
  }), [visibleRooms, activeTab, wide, openRoomId]);

  const retry = () => setRunId((n) => n + 1);

  const needsReplyButton = (
    <Button
      small
      kind={needsReplyOnly ? "primary" : "plain"}
      aria-pressed={needsReplyOnly}
      onClick={() => setNeedsReplyOnly((v) => !v)}
    >
      Needs reply{totalNeedsReply > 0 ? ` · ${totalNeedsReply}` : ""}
    </Button>
  );

  const listBody = (
    <>
      {problem && <Problem onRetry={retry}>{problem}</Problem>}
      {!problem && !synced && <Loading>Reading your conversations…</Loading>}
      {synced && (
        <>
          <div className="comms-controls">
            <Search
              label="Search conversations"
              placeholder="Search people or messages"
              value={query}
              onChange={setQuery}
              onSearch={setQuery}
              live={120}
            />
            {tabs.length > 1 && <Tabs label="Networks" tabs={tabs} current={activeTab} onChange={switchTab} />}
          </div>
          {visibleRooms.length === 0 ? (
            <Empty>
              {query.trim()
                ? `No conversations match "${query.trim()}".`
                : needsReplyOnly
                  ? "Nothing waiting for a reply here."
                  : "No conversations yet."}
            </Empty>
          ) : (
            <div className="comms-list">
              <List label="Conversations" hideLabel rows={listRows} />
            </div>
          )}
        </>
      )}
    </>
  );

  // Desktop / Daylight (>= 900px): two-pane split
  if (wide) {
    return (
      <Page className="comms-split-page">
        <style>{CSS}</style>
        <div className="comms-split">
          <section className="comms-pane-list" ref={listScrollRef} aria-label="Conversations list">
            <div className="comms-pane-head">
              <h2>Comms</h2>
              {synced && needsReplyButton}
            </div>
            {listBody}
          </section>
          <section className="comms-pane-thread" aria-label="Active conversation">
            {openRoomRecord ? (
              <ThreadView
                key={openRoomRecord.id}
                room={openRoomRecord}
                me={me}
                draft={drafts[openRoomRecord.id] ?? ""}
                onDraft={(text) => setDrafts((d) => ({ ...d, [openRoomRecord.id]: text }))}
                onSent={handleSent(openRoomRecord.id)}
                onHistory={handleHistory(openRoomRecord.id)}
                showBack={false}
              />
            ) : (
              <div className="comms-empty-pane">
                <Empty>Choose a conversation to read.</Empty>
              </div>
            )}
          </section>
        </div>
      </Page>
    );
  }

  // Phone (< 900px): full-screen thread when a room is open
  if (openRoomRecord) {
    return (
      <Page className="comms-thread-page">
        <style>{CSS}</style>
        <ThreadView
          key={openRoomRecord.id}
          room={openRoomRecord}
          me={me}
          draft={drafts[openRoomRecord.id] ?? ""}
          onDraft={(text) => setDrafts((d) => ({ ...d, [openRoomRecord.id]: text }))}
          onSent={handleSent(openRoomRecord.id)}
          onHistory={handleHistory(openRoomRecord.id)}
          onBackPress={closeRoom}
          showBack={typeof onBack !== "function"}
        />
      </Page>
    );
  }

  // Phone (< 900px): full-screen conversation list
  return (
    <Page title="Comms" className="comms-root" aside={synced ? needsReplyButton : undefined} onRefresh={retry}>
      <style>{CSS}</style>
      {listBody}
    </Page>
  );
}
