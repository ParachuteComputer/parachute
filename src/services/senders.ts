// Push senders besides the relay gateways (docs/design/SERVICES.md "Senders: doors and vault homes"; T-668 1.3): a
// door (an allowed applet's http service that declares `notify`) and a vault home (a hub of the person's own vaults that
// answers `GET /account/push/key`). They live in their own list, `senders`, never inside the relay `entries` the
// fallback listener (NotifyService.kt) reads, so that list keeps its shape. Each sender gets its own UnifiedPush
// instance (its origin), sealed to with its VAPID key when it gives one; its pushes are payload v2
// (packages/push/src/shape.ts), held on the phone to the device's detail (PushV2.kt).
//
// A door's requests are signed by Rust (`push_door`, NIP-98): this side only says which. A vault home's go here, with the
// vault's own sign-in (the person's own account only): `/account/push/key`, `/account/push/devices`, its DELETE and
// test. Every answer is read for the fields it needs; others are ignored.
import { subjectOf, type GrantStatus } from "../applet/grants";
import type { Read } from "../applet/useApplets";
import { originOf, type VaultRecord } from "../vault/store";
import { gidOf } from "./signals";
import { registerVaultForgetter } from "../vault/forget";

/** How much a notification on this phone may say: nothing but the app, who it's from, or that and the first words. */
export const DETAILS = ["none", "sender", "preview"] as const;
export type Detail = (typeof DETAILS)[number];
export const isDetail = (x: unknown): x is Detail => (DETAILS as readonly unknown[]).includes(x);
/** The lesser of two: the device's choice never lets a sender say more than it declared, nor the other way round. */
export const capDetail = (device: Detail, ceiling: Detail): Detail => DETAILS[Math.min(DETAILS.indexOf(device), DETAILS.indexOf(ceiling))];

/** A door: an allowed applet's http service with `notify`. `subject` is the opaque id its pushes name (never words),
 *  `open` the applet's address a tap opens, `me` the key it registers (its pushes' `to`). */
export type DoorSender = { kind: "door"; origin: string; gateway: string; subject: string; name: string; me: string; detail_ceiling: Detail; vapid?: string; open?: string };
/** A vault home: a hub of the person's own vaults that pushes (`/account/push/`). Its pushes' `to` is `account_id`. */
export type HubSender = { kind: "hub"; origin: string; gateway: string; account_id: string; name: string; detail_ceiling: Detail; vapid: string; key_id: string; device_id?: string };
export type Sender = DoorSender | HubSender;

/** At most this many senders (doors and homes together). */
export const MAX_SENDERS = 16;
const TOKEN = /^[A-Za-z0-9_-]{1,128}$/;
const B64U = /^[A-Za-z0-9_-]+$/;

/** A VAPID public key as a sender gives it: an uncompressed P-256 point, base64url (65 bytes: 87 characters, "B…"). */
export function vapidOk(x: unknown): x is string {
  if (typeof x !== "string" || x.length !== 87 || !B64U.test(x)) return false;
  try {
    const b = atob(x.replace(/-/g, "+").replace(/_/g, "/") + "=");
    return b.length === 65 && b.charCodeAt(0) === 4;
  } catch { return false; }
}

/** The doors among what was read: one per gateway (the first applet's subject and name), for the person's own key. */
export async function doorSendersFrom(me: string, reads: readonly { rec: VaultRecord; read: Read | null }[], status: (subject: string, scope: string, html: string) => GrantStatus): Promise<DoorSender[]> {
  const out = new Map<string, DoorSender>();
  for (const { rec, read } of reads) {
    for (const e of read?.entries ?? []) {
      const doors = e.services.filter((s) => s.kind === "http" && s.notify);
      if (!doors.length || status(subjectOf(rec.key, e.noteId), e.keys.scope, e.keys.html) !== "ok") continue;
      const subject = await gidOf(originOf(rec.issuer), rec.vault, e.noteId);
      for (const s of doors) {
        if (s.kind !== "http" || !s.notify || out.has(s.notify.gateway)) continue;
        out.set(s.notify.gateway, { kind: "door", origin: new URL(s.notify.gateway).origin, gateway: s.notify.gateway, subject, name: e.manifest.name, me, detail_ceiling: s.notify.detail,
          open: `/v/${encodeURIComponent(rec.key)}/a/${encodeURIComponent(e.noteId)}` });
      }
    }
  }
  return [...out.values()].slice(0, MAX_SENDERS);
}

/** `GET /account/push/key`: the hub's push key. Null when the answer isn't one (other fields are ignored). */
export function hubKeyOf(x: unknown): HubKey | null {
  if (!x || typeof x !== "object" || Array.isArray(x)) return null;
  const o = x as Record<string, unknown>;
  if (typeof o.key_id !== "string" || !TOKEN.test(o.key_id) || !vapidOk(o.vapid)) return null;
  return { key_id: o.key_id, vapid: o.vapid, ...(typeof o.account_id === "string" && TOKEN.test(o.account_id) ? { account_id: o.account_id } : {}) };
}

/** `POST /account/push/devices`'s answer: the device's id (and when it lapses). Null when it isn't one. */
export function hubDeviceOf(x: unknown): { id: string; expires_at?: number | string } | null {
  if (!x || typeof x !== "object" || Array.isArray(x)) return null;
  const o = x as Record<string, unknown>;
  const id = typeof o.id === "number" && Number.isSafeInteger(o.id) ? String(o.id) : o.id;
  if (typeof id !== "string" || !TOKEN.test(id)) return null;
  return { id, ...(typeof o.expires_at === "number" || typeof o.expires_at === "string" ? { expires_at: o.expires_at } : {}) };
}

/** Where the distributor delivers for one sender, and the keys its pushes are sealed to (notify.rs `Endpoint`). */
export type Endpoint = { endpoint: string; p256dh: string; auth: string };

/** Platform identifier sent on `POST /account/push/devices`. */
export type PushPlatform = "android" | "web";

/** The body of `POST /account/push/devices`: built here, from the endpoint the device's push service gave and the
 *  detail this device lets through. Nothing else about the device. */
export const hubDeviceBody = (
  ep: Endpoint,
  keyId: string,
  detail: Detail,
  label: string,
  opts?: { platform?: PushPlatform; visibleOnly?: boolean },
) => {
  const platform = opts?.platform ?? "android";
  const visibleOnly = opts?.visibleOnly ?? (platform === "web");
  return {
    endpoint: ep.endpoint,
    keys: { p256dh: ep.p256dh, auth: ep.auth },
    key_id: keyId,
    platform,
    label,
    visible_only: visibleOnly ? 1 : 0,
    detail,
  };
};

/** What a Send test came to: the sender sent it (then the phone shows it, and Settings shows when it was last heard),
 *  refused it (with the HTTP status and its reason), or couldn't be reached. */
export type TestOutcome = { status: "sent" | "refused" | "unreachable"; http?: number; reason?: string };

const plainLine = (s: unknown, max = 120) => (typeof s === "string" ? s.replace(/\p{Cf}/gu, "").replace(/[\p{Cc}\s]+/gu, " ").trim().slice(0, max) : "");

/** A test's answer, read the one way for a door and a home: a 2xx says what happened (`status`, `sent` when it doesn't
 *  say); a 4xx refused; a 5xx, or no answer, is unreachable. Pure. */
export function testOutcomeOf(http: number | null, body: unknown): TestOutcome {
  if (http === null) return { status: "unreachable" };
  const o = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  const reason = plainLine(o.reason ?? o.error);
  const why = reason ? { reason } : {};
  if (http >= 200 && http < 300) {
    const s = o.status === "refused" || o.status === "unreachable" ? o.status : "sent";
    return { status: s, http, ...why };
  }
  return { status: http >= 500 ? "unreachable" : "refused", http, ...why };
}

/** A sender's origin as a short name for Settings: its host. */
export const senderHost = (s: Pick<Sender, "gateway">) => { try { return new URL(s.gateway).host; } catch { return s.gateway; } };

// ── vault homes ──

/** The registrations this device made with vault homes, kept on the device: the device id each gave (to remove it and
 *  test it), the endpoint and what was sent (sent again only when that changed, or a week passed). */
export type HubKept = { origin: string; id: string; endpoint: string; hash: string; at: number; key?: HubKey };
/** A vault home's push key, as `GET /account/push/key` gives it (kept with its registration, so a home that can't be
 *  asked for a moment stays a sender). */
export type HubKey = { key_id: string; vapid: string; account_id?: string };
const HUBS_KEY = "parachute.push.hubs.v1";
type Store = Pick<Storage, "getItem" | "setItem"> & Partial<Pick<Storage, "removeItem">>;
const store = (): Store | null => { try { return globalThis.localStorage ?? null; } catch { return null; } };

/** The kept list; a row that doesn't read is dropped (never fatal). */
export function hubsKept(s: Store | null = store()): HubKept[] {
  let raw: unknown;
  try { raw = JSON.parse(s?.getItem(HUBS_KEY) ?? "[]"); } catch { return []; }
  if (!Array.isArray(raw)) return [];
  return raw.filter((k): k is HubKept => !!k && typeof k === "object" && typeof k.origin === "string" && typeof k.id === "string" && TOKEN.test(k.id)
    && typeof k.endpoint === "string" && typeof k.hash === "string" && typeof k.at === "number" && (k.key === undefined || hubKeyOf(k.key) !== null));
}
export function keepHubs(list: HubKept[], s: Store | null = store()) {
  try {
    if (list.length) s?.setItem(HUBS_KEY, JSON.stringify(list));
    else if (s?.removeItem) s.removeItem(HUBS_KEY);
    else s?.setItem(HUBS_KEY, "[]");
  } catch { /* this session only */ }
}

/** Forget push-hub registration metadata for a hub when its last owned vault (or last vault) leaves this device. */
export function forgetPushHub(origin: string, s: Store | null = store()) {
  if (!s || s.getItem(HUBS_KEY) === null) return;
  const next = hubsKept(s).filter((k) => k.origin !== origin);
  if (next.length) s.setItem(HUBS_KEY, JSON.stringify(next));
  else if (s.removeItem) s.removeItem(HUBS_KEY);
  else s.setItem(HUBS_KEY, "[]");
}

registerVaultForgetter("push-hubs", (scope) => {
  if (scope.isLastOwnedVaultOnHub || scope.isLastVaultOnHub) {
    forgetPushHub(scope.origin);
  }
});

const RENEW_MS = 7 * 24 * 3600 * 1000;
/** Is a kept registration still good for this body: the same endpoint and request, sent less than a week ago? */
export const hubFresh = (k: HubKept | undefined, endpoint: string, hash: string, now: number) => !!k && k.endpoint === endpoint && k.hash === hash && now - k.at < RENEW_MS;

/** A vault's sign-in for its hub's account routes (vault/words.ts asks the same way). */
export type HubFetch = (rec: VaultRecord, path: string, init?: { method?: string; body?: unknown }) => Promise<Response>;

/** The home's push key; "none" when it doesn't push (404, 405, 501: an older hub, said nowhere); "unknown" when it
 *  couldn't be asked just now (no answer, a 5xx, a refused sign-in, an answer that doesn't read): then what was kept
 *  stands, rather than one bad moment taking the phone off its pushes. */
export async function hubKey(rec: VaultRecord, f: HubFetch): Promise<HubKey | "none" | "unknown"> {
  const res = await f(rec, "/account/push/key").catch(() => null);
  if (!res) return "unknown";
  if (res.status === 404 || res.status === 405 || res.status === 501) return "none";
  if (!res.ok) return "unknown";
  return hubKeyOf(await res.json().catch(() => null)) ?? "unknown";
}

/** One home per origin among the person's own vaults: the first vault there signs its requests. */
export function homesOf(recs: readonly VaultRecord[]): { origin: string; rec: VaultRecord }[] {
  const out = new Map<string, VaultRecord>();
  for (const r of recs) { const o = originOf(r.issuer); if (!out.has(o)) out.set(o, r); }
  return [...out].map(([origin, rec]) => ({ origin, rec }));
}

/** A home as a sender: its words may ride (it holds the person's own vaults); `to` is its account id, or the person's
 *  key when it doesn't name one. */
export const hubSender = (origin: string, key: HubKey, me: string, kept?: HubKept): HubSender =>
  ({ kind: "hub", origin, gateway: `${origin}/account/push/`, account_id: key.account_id ?? me, name: new URL(origin).host, detail_ceiling: "preview", vapid: key.vapid, key_id: key.key_id,
    ...(kept ? { device_id: kept.id } : {}) });

/** Send test to a home: `POST /account/push/devices/<id>/test`. */
export async function hubTest(rec: VaultRecord, id: string, f: HubFetch): Promise<TestOutcome> {
  const res = await f(rec, `/account/push/devices/${encodeURIComponent(id)}/test`, { method: "POST", body: {} }).catch(() => null);
  if (!res) return testOutcomeOf(null, null);
  return testOutcomeOf(res.status, await res.json().catch(() => null));
}
