// Browser & Home Screen Web Push client (T-668 Phase 3.2):
// Detects browser Push API capability (including iOS Safari "Add to Home Screen" guidance),
// subscribes via PushManager.subscribe with the hub's VAPID public key, registers the `web`
// device endpoint with the person's Parachute hub (`POST /account/push/devices`), handles
// detail-level updates and Send test, and cleanly unregisters on turn-off or sign-out.
import { cloudOwnName, inShell } from "../vault/oauth";
import { findVault, listVaults, originOf, type VaultRecord } from "../vault/store";
import { withCurrentToken } from "../vault/client";
import { isMine } from "../vault/whose";
import { deviceNotify, setDeviceNotify } from "./toasts";
import { ensureServiceWorker, existingServiceWorker, postToServiceWorker } from "./swRegister";
import {
  capDetail,
  homesOf,
  hubDeviceBody,
  hubDeviceOf,
  hubFresh,
  hubKey,
  hubsKept,
  hubTest,
  keepHubs,
  vapidOk,
  type Detail,
  type Endpoint,
  type HubFetch,
  type HubKept,
  type HubKey,
  type TestOutcome,
} from "./senders";

const WEB_PUSH_KEY = "parachute.push.web.v1";

export type WebPushCapability =
  | { kind: "ready"; permission: NotificationPermission }
  | { kind: "ios-home-screen" }
  | { kind: "insecure" }
  | { kind: "unsupported"; reason: string };

export type WebPushState = {
  enabled: boolean;
  /** Unix timestamp (seconds) of the last push received by the service worker in this browser. */
  lastHeardAt?: number;
  /** Hubs this browser was signed out of (sign-out, My devices), and when: a sync doesn't register it there again until a
   *  vault there is signed in to (liftWebPushOff) or Turn on is pressed. */
  off?: { origin: string; at: number }[];
};

export type WebPushEnv = {
  inShell?: () => boolean;
  isSecureContext?: boolean;
  userAgent?: string;
  maxTouchPoints?: number;
  standalone?: boolean;
  hasServiceWorker?: boolean;
  hasPushManager?: boolean;
  notification?: {
    permission: NotificationPermission;
    requestPermission: () => Promise<NotificationPermission>;
  };
  ensureSw?: () => Promise<ServiceWorkerRegistration | null>;
  fetch?: HubFetch;
  vaults?: () => VaultRecord[];
  storage?: Pick<Storage, "getItem" | "setItem"> & Partial<Pick<Storage, "removeItem">>;
  now?: () => number;
  label?: () => string;
};

export type EnableWebPushResult =
  | { ok: true; registered: string[]; skipped: string[]; failed: { origin: string; why: string }[] }
  | { ok: false; error: string; permission?: NotificationPermission };

export type DisableWebPushResult = { ok: true; warnings: string[] };

const listeners = new Set<() => void>();
let cachedRaw: string | null | undefined;
let cachedState: WebPushState = { enabled: false };

const defaultStorage = () => {
  try { return globalThis.localStorage ?? null; } catch { return null; }
};

const defaultHubFetch: HubFetch = (rec, path, init) =>
  withCurrentToken(rec.key, fetch)(`${originOf(rec.issuer)}${path}`, {
    method: init?.method ?? "GET",
    cache: "no-store",
    redirect: "error",
    headers: {
      Authorization: `Bearer ${findVault(rec.key)?.accessToken ?? rec.accessToken}`,
      ...(init?.body !== undefined ? { "content-type": "application/json" } : {}),
    },
    ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });

const hostOf = (origin: string) => { try { return new URL(origin).host; } catch { return origin; } };

function readState(s: Pick<Storage, "getItem"> | null = defaultStorage()): WebPushState {
  if (!s) return { enabled: false };
  try {
    const raw = JSON.parse(s.getItem(WEB_PUSH_KEY) ?? "{}") as Partial<WebPushState>;
    return {
      enabled: raw.enabled === true,
      ...(typeof raw.lastHeardAt === "number" && Number.isFinite(raw.lastHeardAt) ? { lastHeardAt: raw.lastHeardAt } : {}),
      ...(Array.isArray(raw.off) ? { off: raw.off.filter((o): o is { origin: string; at: number } => typeof o?.origin === "string" && typeof o?.at === "number").slice(-64) } : {}),
    };
  } catch {
    return { enabled: false };
  }
}

function writeState(next: WebPushState, s: WebPushEnv["storage"] | null = defaultStorage()) {
  try {
    if (!next.enabled && next.lastHeardAt === undefined) {
      if (s?.removeItem) s.removeItem(WEB_PUSH_KEY);
      else s?.setItem(WEB_PUSH_KEY, JSON.stringify({ enabled: false }));
    } else {
      s?.setItem(WEB_PUSH_KEY, JSON.stringify(next));
    }
  } catch { /* this session only */ }
  if (s === defaultStorage()) {
    cachedRaw = s ? s.getItem(WEB_PUSH_KEY) : null;
    cachedState = next;
  }
  listeners.forEach((fn) => fn());
}

/** Current persisted browser web push preference snapshot (for useSyncExternalStore). */
export function webPushState(): WebPushState {
  const s = defaultStorage();
  const raw = s ? s.getItem(WEB_PUSH_KEY) : null;
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedState = readState(s);
  }
  return cachedState;
}

/** Subscribe to changes in browser web push state (enabled, registrations, last heard). */
export function onWebPushChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Reset in-memory cache (for tests). */
export function _resetWebPushStateForTests() {
  cachedRaw = undefined;
  cachedState = { enabled: false };
}

/** A push reached this browser (public/sw.js says so to open tabs; swRegister.ts listens from the start). */
export function notePushHeard(at: unknown) {
  if (typeof at !== "number" || !Number.isFinite(at)) return;
  writeState({ ...readState(), lastHeardAt: at });
}

/** Validate a notification click target URL: strictly same-origin http(s) relative path. Never opens external URLs. */
export function safePushTarget(raw: unknown, origin: string): string {
  if (typeof raw !== "string") return "/";
  const trimmed = raw.trim();
  if (!trimmed || /[\u0000-\u001f\u007f\\]/.test(trimmed)) return "/";
  if (trimmed.startsWith("//")) return "/";
  let base: URL;
  try { base = new URL(origin); } catch { return "/"; }
  if (base.protocol !== "https:" && base.protocol !== "http:") return "/";
  let parsed: URL;
  try { parsed = new URL(trimmed, base); } catch { return "/"; }
  if (parsed.origin !== base.origin) return "/";
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "/";
  return `${parsed.pathname}${parsed.search}${parsed.hash}` || "/";
}

/** Decode a base64url VAPID public key (65-byte uncompressed P-256 point) into a Uint8Array for PushManager. */
export function vapidKeyToBytes(vapid: string): Uint8Array<ArrayBuffer> {
  if (!vapidOk(vapid)) throw new Error("Invalid VAPID public key.");
  const b64 = vapid.replace(/-/g, "+").replace(/_/g, "/") + "=";
  const bin = atob(b64);
  const buf = new ArrayBuffer(bin.length);
  const out = new Uint8Array(buf);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Encode raw key bytes into unpadded base64url (as expected by Parachute Cloud / core `/account/push/devices`). */
export function bytesToBase64Url(input: ArrayBuffer | Uint8Array | null | undefined): string {
  if (!input) return "";
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function bytesEqual(a: ArrayBuffer | Uint8Array | null | undefined, b: Uint8Array): boolean {
  if (!a) return false;
  const x = a instanceof Uint8Array ? a : new Uint8Array(a);
  if (x.length !== b.length) return false;
  for (let i = 0; i < x.length; i++) if (x[i] !== b[i]) return false;
  return true;
}

/** Extract `{ endpoint, p256dh, auth }` from a browser PushSubscription. Returns null if incomplete. */
export function subscriptionToEndpoint(sub: PushSubscription | null | undefined): Endpoint | null {
  if (!sub || typeof sub.endpoint !== "string" || !sub.endpoint) return null;
  let p256dh = typeof sub.getKey === "function" ? bytesToBase64Url(sub.getKey("p256dh")) : "";
  let auth = typeof sub.getKey === "function" ? bytesToBase64Url(sub.getKey("auth")) : "";
  if ((!p256dh || !auth) && typeof sub.toJSON === "function") {
    const j = sub.toJSON();
    if (!p256dh && typeof j?.keys?.p256dh === "string") p256dh = j.keys.p256dh;
    if (!auth && typeof j?.keys?.auth === "string") auth = j.keys.auth;
  }
  if (!p256dh || !auth) return null;
  return { endpoint: sub.endpoint, p256dh, auth };
}

/** Detect whether this device is iOS/iPadOS Safari running in a regular browser tab (not installed to Home Screen). */
export function isIosNonStandalone(env: Pick<WebPushEnv, "userAgent" | "maxTouchPoints" | "standalone"> = {}): boolean {
  const ua = env.userAgent ?? (typeof navigator !== "undefined" ? navigator.userAgent : "");
  const touchPoints = env.maxTouchPoints ?? (typeof navigator !== "undefined" ? navigator.maxTouchPoints ?? 0 : 0);
  const isIos = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && touchPoints > 1);
  if (!isIos) return false;
  if (env.standalone !== undefined) return !env.standalone;
  const navStandalone = typeof navigator !== "undefined" && (navigator as { standalone?: boolean }).standalone === true;
  const mediaStandalone = typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(display-mode: standalone)").matches
    : false;
  return !(navStandalone || mediaStandalone);
}

/** Detect browser Web Push capability and current permission state. */
export function detectWebPushCapability(env: WebPushEnv = {}): WebPushCapability {
  const shell = env.inShell ?? inShell;
  if (shell()) return { kind: "unsupported", reason: "Native app handles notifications directly." };

  const hasSw = env.hasServiceWorker ?? (typeof navigator !== "undefined" && "serviceWorker" in navigator);
  const hasPush = env.hasPushManager ?? (typeof window !== "undefined" && "PushManager" in window);
  const notif = env.notification ?? (typeof window !== "undefined" && "Notification" in window ? window.Notification : undefined);

  // Check iOS Home Screen requirement before generic unsupported so Safari users get clear guidance
  if (isIosNonStandalone(env) && (!hasPush || !notif)) {
    return { kind: "ios-home-screen" };
  }

  const secure = env.isSecureContext ?? (typeof window !== "undefined" ? window.isSecureContext !== false : false);
  if (!secure) return { kind: "insecure" };

  if (!hasSw || !hasPush || !notif) {
    return { kind: "unsupported", reason: "This browser doesn't support push notifications while Parachute is closed." };
  }

  return { kind: "ready", permission: notif.permission };
}

/** Friendly label for this browser in My devices (e.g. "Parachute in Chrome on Linux"). */
export function browserDeviceLabel(ua?: string): string {
  return cloudOwnName(ua).slice(0, 80);
}

function ownedHomes(env: WebPushEnv, skipOff = false): { origin: string; rec: VaultRecord }[] {
  const all = env.vaults ? env.vaults() : listVaults();
  const off = new Set(skipOff ? (readState(env.storage ?? defaultStorage()).off ?? []).map((o) => o.origin) : []);
  return homesOf(all.filter((r) => isMine(r) && !!r.accessToken)).filter((h) => !off.has(h.origin));
}

function hubErrorMessage(origin: string, status: number, body: unknown): string {
  const o = body && typeof body === "object" && !Array.isArray(body) ? (body as { error?: unknown; message?: unknown }) : null;
  if (o?.error === "shell_required") {
    return `${hostOf(origin)} lets only Parachute's own app change this. Do it from the app on your phone or computer.`;
  }
  if (status >= 500) return `${hostOf(origin)} couldn't be reached (${status}).`;
  return `${hostOf(origin)} refused (${status}).`;
}

/** One subscription holds one hub's VAPID key: keep it with the hub it already has (so a hub that is briefly
 *  unreachable doesn't hand it to another and back), else the first. The hubs with that key share it. */
async function pickHubs<H extends { origin: string; key: HubKey; stale?: boolean }>(reg: ServiceWorkerRegistration, valid: readonly H[]): Promise<{ primary: H; compatible: H[]; skipped: string[] } | null> {
  const existing = await reg.pushManager.getSubscription().catch(() => null);
  const held = existing?.options?.applicationServerKey;
  // a key kept from before (its hub not answering now) leads only when the subscription already holds it
  const primary = (held && valid.find((h) => { try { return bytesEqual(held, vapidKeyToBytes(h.key.vapid)); } catch { return false; } })) || valid.find((h) => !h.stale);
  if (!primary) return null;
  const compatible = valid.filter((h) => h.key.vapid === primary.key.vapid);
  const skipped = valid.filter((h) => h.key.vapid !== primary.key.vapid).map((h) => h.origin);
  return { primary, compatible, skipped };
}

async function subscribeWithVapid(reg: ServiceWorkerRegistration, vapid: string): Promise<PushSubscription> {
  const vapidBytes = vapidKeyToBytes(vapid);
  const existing = await reg.pushManager.getSubscription();
  if (existing) {
    const existingKey = existing.options?.applicationServerKey;
    if (existingKey && bytesEqual(existingKey, vapidBytes)) {
      return existing;
    }
    // Different or missing VAPID key (e.g. key rotated): replace cleanly
    await existing.unsubscribe().catch(() => false);
  }
  return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: vapidBytes });
}

async function registerWithHomes(
  homes: readonly { origin: string; rec: VaultRecord; key: HubKey }[],
  ep: Endpoint,
  detail: Detail,
  label: string,
  f: HubFetch,
  storage: WebPushEnv["storage"] | null,
  now: number,
  force = false,
  others: readonly { origin: string; rec: VaultRecord }[] = [],
): Promise<{ kept: HubKept[]; registered: string[]; failed: { origin: string; why: string }[] }> {
  const prevKept = hubsKept(storage);
  const out: HubKept[] = [];
  const registered: string[] = [];
  const failed: { origin: string; why: string }[] = [];

  for (const h of homes) {
    const k = prevKept.find((x) => x.origin === h.origin);
    const body = hubDeviceBody(ep, h.key.key_id, capDetail(detail, "preview"), label, { platform: "web" });
    const hash = JSON.stringify(body);
    if (!force && k && hubFresh(k, ep.endpoint, hash, now)) {
      out.push({ ...k, key: h.key });
      registered.push(h.origin);
      continue;
    }
    try {
      const res = await f(h.rec, "/account/push/devices", { method: "POST", body });
      const json = await res.json().catch(() => null);
      const dev = res.ok ? hubDeviceOf(json) : null;
      if (!dev) {
        failed.push({ origin: h.origin, why: res.ok ? "its answer had no device id." : hubErrorMessage(h.origin, res.status, json) });
        if (k) out.push(k);
        continue;
      }
      if (k && k.id !== dev.id) {
        await f(h.rec, `/account/push/devices/${encodeURIComponent(k.id)}`, { method: "DELETE" }).catch(() => null);
      }
      out.push({ origin: h.origin, id: dev.id, endpoint: ep.endpoint, hash, at: now, key: h.key });
      registered.push(h.origin);
    } catch (e) {
      failed.push({ origin: h.origin, why: e instanceof Error ? e.message : String(e) });
      if (k) out.push(k);
    }
  }

  // A hub not asked here keeps its row while it still points at this subscription; one left on an older endpoint (the
  // subscription was replaced) gets no more pushes: it is taken off at that hub, best effort, and dropped here.
  const handled = new Set(homes.map((h) => h.origin));
  for (const k of prevKept) {
    if (handled.has(k.origin) || out.some((x) => x.origin === k.origin)) continue;
    if (k.endpoint === ep.endpoint) { out.push(k); continue; }
    const rec = others.find((o) => o.origin === k.origin)?.rec;
    if (rec) await f(rec, `/account/push/devices/${encodeURIComponent(k.id)}`, { method: "DELETE" }).catch(() => null);
  }
  keepHubs(out, storage);
  return { kept: out, registered, failed };
}

/** One run at a time (turn on, turn off, a sync): two at once would each register this browser and leave a device twice. */
let running: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(f: () => Promise<T>): Promise<T> {
  const next = running.then(f, f);
  running = next.catch(() => {});
  return next;
}

/** A hub whose key couldn't be read just now keeps the key it was registered with, so the subscription it holds
 *  stays with it (notify.ts does the same for the phone). */
async function readKeys(homes: readonly { origin: string; rec: VaultRecord }[], f: HubFetch, storage: WebPushEnv["storage"] | null) {
  const kept = hubsKept(storage);
  const keys = await Promise.all(homes.map(async (h) => {
    const key = await hubKey(h.rec, f);
    const keptKey = key === "unknown" ? kept.find((k) => k.origin === h.origin)?.key : undefined;
    return { ...h, key: keptKey ?? key, stale: !!keptKey };
  }));
  return { keys, valid: keys.filter((x): x is { origin: string; rec: VaultRecord; key: HubKey; stale: boolean } => x.key !== "none" && x.key !== "unknown") };
}

/** Turn on browser Web Push on this device (must be called from a user tap so Notification.requestPermission works). */
export async function enableWebPush(env: WebPushEnv = {}): Promise<EnableWebPushResult> {
  const cap = detectWebPushCapability(env);
  if (cap.kind === "ios-home-screen") {
    return { ok: false, error: "Add Parachute to your Home Screen first, then open it from there to turn on notifications." };
  }
  if (cap.kind === "insecure") {
    return { ok: false, error: "Notifications on this device need a secure (https) address." };
  }
  if (cap.kind === "unsupported") {
    return { ok: false, error: cap.reason };
  }

  const homes = ownedHomes(env);
  if (!homes.length) {
    return { ok: false, error: "Sign in to a Parachute of your own to turn on notifications on this device." };
  }

  const notif = env.notification ?? window.Notification;
  let perm: NotificationPermission = notif.permission;
  if (perm === "default") {
    try {
      perm = await notif.requestPermission();
    } catch {
      return { ok: false, error: "Couldn't ask this browser for notification permission." };
    }
  }
  if (perm !== "granted") {
    return {
      ok: false,
      permission: perm,
      error: perm === "denied"
        ? "Notifications are blocked in this browser. Allow them in your browser's site settings, then try again."
        : "Notification permission wasn't granted.",
    };
  }

  // the permission is asked in the tap itself; the rest waits its turn (and reads the vaults as they are then)
  return oneAtATime(() => enableRest(env));
}

async function enableRest(env: WebPushEnv): Promise<EnableWebPushResult> {
  const homes = ownedHomes(env);
  if (!homes.length) return { ok: false, error: "Sign in to a Parachute of your own to turn on notifications on this device." };
  const f = env.fetch ?? defaultHubFetch;
  const { keys, valid } = await readKeys(homes, f, env.storage ?? defaultStorage());
  if (!valid.length) {
    const allNone = keys.every((x) => x.key === "none");
    return {
      ok: false,
      error: allNone
        ? "Your Parachute doesn't support web push notifications yet."
        : "Couldn't reach your Parachute to set up notifications just now.",
    };
  }

  const ensureSw = env.ensureSw ?? (() => ensureServiceWorker());
  const reg = await ensureSw();
  if (!reg || !reg.pushManager) {
    return { ok: false, error: "Couldn't start the background worker for notifications in this browser." };
  }

  const picked = await pickHubs(reg, valid);
  if (!picked) return { ok: false, error: "Couldn't reach your Parachute to set up notifications just now." };
  const { primary, compatible, skipped } = picked;

  let sub: PushSubscription;
  try {
    sub = await subscribeWithVapid(reg, primary.key.vapid);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Couldn't subscribe to push notifications in this browser." };
  }

  const ep = subscriptionToEndpoint(sub);
  if (!ep) {
    return { ok: false, error: "This browser returned an incomplete push subscription." };
  }

  const detail = deviceNotify().detail;
  postToServiceWorker(reg, { type: "SET_DETAIL", detail });
  const label = env.label ? env.label() : browserDeviceLabel(env.userAgent);
  const storage = env.storage ?? defaultStorage();
  const now = (env.now ?? Date.now)();

  const { registered, failed } = await registerWithHomes(compatible, ep, detail, label, f, storage, now, true, homes);
  if (!registered.length) {
    const why = failed[0]?.why ?? "Registration failed.";
    return { ok: false, error: why };
  }

  const { off: _off, ...cur } = readState(storage);
  writeState({ ...cur, enabled: true }, storage);
  return { ok: true, registered, skipped, failed };
}

/** Turn off browser Web Push: DELETE hub registrations, unsubscribe PushManager, and clear local state. */
export function disableWebPush(env: WebPushEnv = {}): Promise<DisableWebPushResult> {
  return oneAtATime(() => disableNow(env));
}

async function disableNow(env: WebPushEnv): Promise<DisableWebPushResult> {
  const f = env.fetch ?? defaultHubFetch;
  const storage = env.storage ?? defaultStorage();
  const kept = hubsKept(storage);
  const allVaults = env.vaults ? env.vaults() : listVaults();
  const warnings: string[] = [];

  for (const k of kept) {
    const rec = allVaults.find((r) => isMine(r) && !!r.accessToken && originOf(r.issuer) === k.origin);
    if (!rec) continue;
    const res = await f(rec, `/account/push/devices/${encodeURIComponent(k.id)}`, { method: "DELETE" }).catch(() => null);
    if (!res) {
      warnings.push(`${hostOf(k.origin)} couldn't be reached while removing this device.`);
    } else if (!res.ok && res.status !== 404) {
      const json = await res.json().catch(() => null);
      warnings.push(hubErrorMessage(k.origin, res.status, json));
    }
  }

  try {
    const ensureSw = env.ensureSw ?? (() => ensureServiceWorker());
    const reg = await ensureSw();
    const sub = await reg?.pushManager?.getSubscription();
    if (sub) await sub.unsubscribe().catch(() => false);
  } catch { /* best effort */ }

  keepHubs([], storage);
  const cur = readState(storage);
  writeState({ ...cur, enabled: false }, storage);
  return { ok: true, warnings };
}

/** Non-prompting background sync for browser Web Push: renews stale registrations or updates detail when already enabled. */
export function syncWebPush(env: WebPushEnv & { force?: boolean } = {}): Promise<void> {
  return oneAtATime(() => syncNow(env));
}

async function syncNow(env: WebPushEnv & { force?: boolean }): Promise<void> {
  const shell = env.inShell ?? inShell;
  if (shell()) return;
  const storage = env.storage ?? defaultStorage();
  const state = readState(storage);
  if (!state.enabled) return;

  const cap = detectWebPushCapability(env);
  if (cap.kind !== "ready" || cap.permission !== "granted") {
    // Permission was revoked outside the app: reflect cleanly without prompting
    writeState({ ...state, enabled: false }, storage);
    return;
  }

  const homes = ownedHomes(env, true);
  if (!homes.length) return;

  const ensureSw = env.ensureSw ?? (() => ensureServiceWorker());
  const reg = await ensureSw();
  if (!reg?.pushManager) return;

  const detail = deviceNotify().detail;
  postToServiceWorker(reg, { type: "SET_DETAIL", detail });

  const f = env.fetch ?? defaultHubFetch;
  const { valid } = await readKeys(homes, f, storage);
  if (!valid.length) return;

  const picked = await pickHubs(reg, valid);
  if (!picked) return;
  const { primary, compatible } = picked;

  let sub: PushSubscription | null = null;
  try {
    sub = await subscribeWithVapid(reg, primary.key.vapid);
  } catch {
    return;
  }
  const ep = subscriptionToEndpoint(sub);
  if (!ep) return;

  const label = env.label ? env.label() : browserDeviceLabel(env.userAgent);
  const now = (env.now ?? Date.now)();
  await registerWithHomes(compatible, ep, detail, label, f, storage, now, Boolean(env.force), homes);
  listeners.forEach((fn) => fn());
}

/** Update detail level locally, inform the service worker, and re-sync hub registrations if browser push is enabled. */
export async function setWebPushDetail(detail: Detail, env: WebPushEnv = {}): Promise<void> {
  setDeviceNotify({ detail });
  try {
    // the worker as it is: a detail chosen while notifications are off registers none
    const ensureSw = env.ensureSw ?? existingServiceWorker;
    const reg = await ensureSw();
    postToServiceWorker(reg, { type: "SET_DETAIL", detail });
  } catch { /* best effort */ }
  await syncWebPush({ ...env, force: true });
}

/** Send a test push from one registered hub to this browser (`POST /account/push/devices/<id>/test`). */
export async function sendWebPushTest(origin: string, env: WebPushEnv = {}): Promise<TestOutcome> {
  const storage = env.storage ?? defaultStorage();
  const kept = hubsKept(storage).find((x) => x.origin === origin);
  const allVaults = env.vaults ? env.vaults() : listVaults();
  const rec = allVaults.find((r) => isMine(r) && !!r.accessToken && originOf(r.issuer) === origin);
  if (!kept || !rec) {
    return { status: "refused", reason: "This browser isn't registered there yet." };
  }
  const f = env.fetch ?? defaultHubFetch;
  return hubTest(rec, kept.id, f);
}

/** Sign this browser out at one hub (`del` takes the device off there), in turn with any sync, turn on or turn off: one
 *  running beside it could write the row back. With no hub left, the subscription goes too. */
export function forgetWebPushHub(origin: string, del: () => Promise<boolean>, env: WebPushEnv = {}): Promise<void> {
  return oneAtATime(async () => {
    const storage = env.storage ?? defaultStorage();
    // (the hub refused: the row stays, as the device does there)
    if (!(await del().catch(() => false))) return;
    keepHubs(hubsKept(storage).filter((k) => k.origin !== origin), storage);
    const st = readState(storage);
    writeState({ ...st, off: [...(st.off ?? []).filter((o) => o.origin !== origin), { origin, at: (env.now ?? Date.now)() }] }, storage);
    await cleanupNow(env);
  });
}

/** A vault on this hub was signed in to (vault/signInFlow.ts): syncs may register this browser there again. */
export function liftWebPushOff(origin: string, env: Pick<WebPushEnv, "storage"> = {}) {
  const storage = env.storage ?? defaultStorage();
  const st = readState(storage);
  if (st.off?.some((o) => o.origin === origin)) writeState({ ...st, off: st.off.filter((o) => o.origin !== origin) }, storage);
}

/** If no hub registrations remain in a browser, unsubscribe cleanly. */
async function cleanupNow(env: WebPushEnv): Promise<void> {
  const shell = env.inShell ?? inShell;
  if (shell()) return;
  const storage = env.storage ?? defaultStorage();
  if (hubsKept(storage).length > 0) return;
  const state = readState(storage);
  try {
    const ensureSw = env.ensureSw ?? (() => ensureServiceWorker());
    const reg = await ensureSw();
    const sub = await reg?.pushManager?.getSubscription();
    if (sub) await sub.unsubscribe().catch(() => false);
  } catch { /* best effort */ }
  if (state.enabled) {
    writeState({ ...state, enabled: false }, storage);
  }
}
