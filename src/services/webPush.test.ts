// Browser / Home Screen Web Push client tests (T-668 Phase 3.2):
// Capability detection, iOS Home Screen hint, safe click URL validation, subscription registration/unregistration,
// detail-level updates, Send test, and clean sign-out unregistration.
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  _resetWebPushStateForTests,
  bytesToBase64Url,
  detectWebPushCapability,
  disableWebPush,
  enableWebPush,
  forgetWebPushHub,
  liftWebPushOff,
  safePushTarget,
  sendWebPushTest,
  setWebPushDetail,
  subscriptionToEndpoint,
  syncWebPush,
  vapidKeyToBytes,
  type WebPushEnv,
} from "./webPush";
import { hubDeviceBody, hubsKept, keepHubs, type HubFetch } from "./senders";
import { unregisterVaultNotifications } from "./notify";
import { setDeviceNotify } from "./toasts";
import type { VaultRecord } from "../vault/store";

// RFC 8291 example uncompressed P-256 point (65 bytes, base64url)
const VAPID = "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4";
const VAPID_2 = "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U";

const rec = (issuer: string, vault = "kitchen"): VaultRecord => ({
  key: `${issuer}#${vault}`,
  issuer,
  vault,
  tokenEndpoint: `${issuer}/oauth/token`,
  clientId: "c1",
  accessToken: "tok",
  scope: `vault:${vault}:write`,
  addedAt: "2026-12-16T00:00:00Z",
});

function makeMemStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => { m.set(k, v); },
    removeItem: (k: string) => { m.delete(k); },
    raw: m,
  };
}

function makeFakeSub(endpoint: string, vapid = VAPID): PushSubscription & { unsubscribed: boolean } {
  const p256dh = new Uint8Array(65).fill(4);
  const auth = new Uint8Array(16).fill(9);
  const appKey = vapidKeyToBytes(vapid).buffer;
  const sub = {
    endpoint,
    unsubscribed: false,
    options: { userVisibleOnly: true, applicationServerKey: appKey },
    getKey: (name: PushEncryptionKeyName) => (name === "p256dh" ? p256dh.buffer : name === "auth" ? auth.buffer : null),
    toJSON: () => ({ endpoint, keys: { p256dh: bytesToBase64Url(p256dh), auth: bytesToBase64Url(auth) } }),
    unsubscribe: vi.fn(async () => { sub.unsubscribed = true; return true; }),
  };
  return sub as unknown as PushSubscription & { unsubscribed: boolean };
}

function makeFakeSw(initialSub: PushSubscription | null = null) {
  let currentSub = initialSub;
  const posted: unknown[] = [];
  const subscribe = vi.fn(async (opts: PushSubscriptionOptionsInit) => {
    const sub = makeFakeSub("https://push.browser.example/sub/new");
    (sub.options as { applicationServerKey: ArrayBuffer }).applicationServerKey = (opts.applicationServerKey as Uint8Array).buffer as ArrayBuffer;
    currentSub = sub;
    return sub;
  });
  const getSubscription = vi.fn(async () => currentSub);
  const reg = {
    active: { postMessage: (msg: unknown) => { posted.push(msg); } },
    pushManager: { getSubscription, subscribe },
  } as unknown as ServiceWorkerRegistration;
  return { reg, posted, subscribe, getSubscription, setSub: (s: PushSubscription | null) => { currentSub = s; } };
}

beforeEach(() => {
  localStorage.clear();
  _resetWebPushStateForTests();
  setDeviceNotify({ on: true, detail: "sender" });
});

describe("capability detection and iOS Home Screen hint", () => {
  it("detects ready, permission states, insecure context, native shell, and unsupported browsers", () => {
    const base: WebPushEnv = {
      inShell: () => false,
      isSecureContext: true,
      userAgent: "Mozilla/5.0 (X11; Linux x86_64) Chrome/130.0.0.0",
      hasServiceWorker: true,
      hasPushManager: true,
      notification: { permission: "default", requestPermission: async () => "granted" },
    };
    expect(detectWebPushCapability(base)).toEqual({ kind: "ready", permission: "default" });
    expect(detectWebPushCapability({ ...base, notification: { permission: "granted", requestPermission: async () => "granted" } })).toEqual({ kind: "ready", permission: "granted" });
    expect(detectWebPushCapability({ ...base, notification: { permission: "denied", requestPermission: async () => "denied" } })).toEqual({ kind: "ready", permission: "denied" });
    expect(detectWebPushCapability({ ...base, isSecureContext: false })).toEqual({ kind: "insecure" });
    expect(detectWebPushCapability({ ...base, hasPushManager: false }).kind).toBe("unsupported");
    expect(detectWebPushCapability({ ...base, inShell: () => true }).kind).toBe("unsupported");
  });

  it("shows iOS Add to Home Screen hint on non-standalone iOS/iPadOS Safari when PushManager is absent", () => {
    const iosUa = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1";
    expect(detectWebPushCapability({
      inShell: () => false,
      isSecureContext: true,
      userAgent: iosUa,
      standalone: false,
      hasServiceWorker: true,
      hasPushManager: false,
      notification: undefined,
    })).toEqual({ kind: "ios-home-screen" });

    // Once installed to Home Screen (standalone: true) with PushManager + Notification exposed, it's ready!
    expect(detectWebPushCapability({
      inShell: () => false,
      isSecureContext: true,
      userAgent: iosUa,
      standalone: true,
      hasServiceWorker: true,
      hasPushManager: true,
      notification: { permission: "default", requestPermission: async () => "granted" },
    })).toEqual({ kind: "ready", permission: "default" });

    // iPadOS desktop-mode Safari (Macintosh UA + multi-touch)
    expect(detectWebPushCapability({
      inShell: () => false,
      isSecureContext: true,
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15",
      maxTouchPoints: 5,
      standalone: false,
      hasServiceWorker: true,
      hasPushManager: false,
      notification: undefined,
    })).toEqual({ kind: "ios-home-screen" });
  });
});

describe("safe same-origin push click URL validation", () => {
  const origin = "https://my.parachute.computer";
  it("allows valid same-origin relative and absolute paths with query/hash", () => {
    expect(safePushTarget("/v/hub%23kitchen/a/note1", origin)).toBe("/v/hub%23kitchen/a/note1");
    expect(safePushTarget("/v/hub%23kitchen/n/n1?tab=1#top", origin)).toBe("/v/hub%23kitchen/n/n1?tab=1#top");
    expect(safePushTarget("https://my.parachute.computer/v/hub%23kitchen/n/n1", origin)).toBe("/v/hub%23kitchen/n/n1");
  });
  it("rejects external origins, protocol-relative URLs, javascript:, data:, blob:, backslashes, and control chars", () => {
    for (const bad of [
      "https://evil.example/steal",
      "http://my.parachute.computer/v/a",
      "//evil.example/steal",
      "javascript:alert(1)",
      "data:text/html,<script>1</script>",
      "blob:https://my.parachute.computer/abc",
      "/\\evil.example",
      "/v/a\r\nb",
      "",
      null,
      42,
    ]) {
      expect(safePushTarget(bad, origin), String(bad)).toBe("/");
    }
  });
});

describe("VAPID conversion and hubDeviceBody for web platform", () => {
  it("decodes valid VAPID public keys to 65-byte uncompressed P-256 point and rejects malformed ones", () => {
    const bytes = vapidKeyToBytes(VAPID);
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes.length).toBe(65);
    expect(bytes[0]).toBe(4);
    expect(() => vapidKeyToBytes("not-a-vapid")).toThrow();
  });

  it("extracts base64url endpoint keys from PushSubscription", () => {
    const sub = makeFakeSub("https://fcm.googleapis.com/fcm/send/abc");
    const ep = subscriptionToEndpoint(sub);
    expect(ep?.endpoint).toBe("https://fcm.googleapis.com/fcm/send/abc");
    expect(ep?.p256dh).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(ep?.auth).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it("builds platform: web with visible_only: 1 while keeping Android default unchanged", () => {
    const ep = { endpoint: "https://push.example/1", p256dh: "B".repeat(87), auth: "A".repeat(22) };
    expect(hubDeviceBody(ep, "k1", "sender", "Parachute in Chrome on Linux", { platform: "web" })).toEqual({
      endpoint: ep.endpoint,
      keys: { p256dh: ep.p256dh, auth: ep.auth },
      key_id: "k1",
      platform: "web",
      label: "Parachute in Chrome on Linux",
      visible_only: 1,
      detail: "sender",
    });
    expect(hubDeviceBody(ep, "k1", "sender", "Parachute on Android")).toMatchObject({ platform: "android", visible_only: 0 });
  });
});

describe("enable, detail update, test, disable, sync, and sign-out flows", () => {
  const issuer = "https://hub.example";
  const myVault = rec(issuer, "kitchen");

  function baseEnv(overrides: Partial<WebPushEnv> = {}) {
    localStorage.setItem("parachute.whose.v1", JSON.stringify({ whose: { [`${issuer} kitchen`]: "mine" }, ask: [] }));
    const storage = makeMemStorage();
    const sw = makeFakeSw();
    const calls: { method: string; path: string; body?: unknown }[] = [];
    const handlers: Record<string, () => Response> = {
      "GET /account/push/key": () => Response.json({ key_id: "k1", vapid: VAPID, account_id: "acct_1" }),
      "POST /account/push/devices": () => Response.json({ id: "webdev1", expires_at: 9999999 }),
      "DELETE /account/push/devices/webdev1": () => new Response(null, { status: 204 }),
      "POST /account/push/devices/webdev1/test": () => Response.json({ status: "sent" }),
    };
    const fetchFn: HubFetch = async (_r, path, init) => {
      const method = init?.method ?? "GET";
      calls.push({ method, path, ...(init?.body !== undefined ? { body: init.body } : {}) });
      const fn = handlers[`${method} ${path}`];
      return fn ? fn() : new Response("{}", { status: 404 });
    };
    let perm: NotificationPermission = "default";
    const env: WebPushEnv = {
      inShell: () => false,
      isSecureContext: true,
      userAgent: "Mozilla/5.0 (X11; Linux x86_64) Chrome/130.0.0.0",
      hasServiceWorker: true,
      hasPushManager: true,
      notification: {
        get permission() { return perm; },
        requestPermission: vi.fn(async () => { perm = "granted"; return perm; }),
      },
      ensureSw: async () => sw.reg,
      fetch: fetchFn,
      vaults: () => [myVault],
      storage,
      now: () => 10_000,
      label: () => "Parachute in Chrome on Linux",
      ...overrides,
    };
    return { env, storage, sw, calls, handlers, setPerm: (p: NotificationPermission) => { perm = p; } };
  }

  it("enables web push: requests permission, subscribes with hub VAPID key, registers platform: web, tests, updates detail, and disables cleanly", async () => {
    const { env, storage, sw, calls, handlers } = baseEnv();

    const enabled = await enableWebPush(env);
    expect(enabled).toEqual({ ok: true, registered: [issuer], skipped: [], failed: [] });
    expect(sw.subscribe).toHaveBeenCalledTimes(1);
    expect(calls[0]).toEqual({ method: "GET", path: "/account/push/key" });
    expect(calls[1]?.method).toBe("POST");
    expect(calls[1]?.path).toBe("/account/push/devices");
    expect(calls[1]?.body).toMatchObject({
      endpoint: "https://push.browser.example/sub/new",
      key_id: "k1",
      platform: "web",
      visible_only: 1,
      detail: "sender",
      label: "Parachute in Chrome on Linux",
    });
    expect(hubsKept(storage)).toHaveLength(1);
    expect(hubsKept(storage)[0]?.id).toBe("webdev1");
    expect(sw.posted).toContainEqual({ type: "SET_DETAIL", detail: "sender" });

    // Send test hits /account/push/devices/webdev1/test
    const testRes = await sendWebPushTest(issuer, env);
    expect(testRes).toEqual({ status: "sent", http: 200 });

    // Detail change updates SW and re-registers with hub (deleting replaced device id)
    handlers["POST /account/push/devices"] = () => Response.json({ id: "webdev2" });
    handlers["DELETE /account/push/devices/webdev2"] = () => new Response(null, { status: 204 });
    calls.length = 0;
    await setWebPushDetail("preview", env);
    expect(sw.posted).toContainEqual({ type: "SET_DETAIL", detail: "preview" });
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "GET /account/push/key",
      "POST /account/push/devices",
      "DELETE /account/push/devices/webdev1",
    ]);
    expect((calls[1]?.body as { detail: string }).detail).toBe("preview");
    expect(hubsKept(storage)[0]?.id).toBe("webdev2");

    // Disable DELETEs hub registration, unsubscribes PushSubscription, and clears kept state
    calls.length = 0;
    const subBefore = (await sw.getSubscription()) as PushSubscription & { unsubscribed?: boolean };
    const off = await disableWebPush(env);
    expect(off).toEqual({ ok: true, warnings: [] });
    expect(calls).toEqual([{ method: "DELETE", path: "/account/push/devices/webdev2" }]);
    expect(subBefore.unsubscribed).toBe(true);
    expect(hubsKept(storage)).toEqual([]);
  });

  it("replaces an existing PushSubscription when the hub's VAPID key rotated", async () => {
    const oldSub = makeFakeSub("https://push.browser.example/sub/old", VAPID_2);
    const { env, sw } = baseEnv();
    sw.setSub(oldSub);

    const res = await enableWebPush(env);
    expect(res.ok).toBe(true);
    expect(oldSub.unsubscribed).toBe(true);
    expect(sw.subscribe).toHaveBeenCalledTimes(1);
  });

  it("keeps the subscription with the hub whose key it holds, and takes off a hub's row left on an old endpoint", async () => {
    const a = "https://a.example", b = "https://b.example";
    localStorage.setItem("parachute.whose.v1", JSON.stringify({ whose: { [`${a} kitchen`]: "mine", [`${b} kitchen`]: "mine" }, ask: [] }));
    const held = makeFakeSub("https://push.browser.example/sub/held", VAPID_2);
    const sw = makeFakeSw(held);
    const storage = makeMemStorage();
    const calls: string[] = [];
    const fetchFn: HubFetch = async (r, path, init) => {
      const o = new URL(r.issuer).origin, m = init?.method ?? "GET";
      calls.push(`${m} ${o}${path}`);
      if (path === "/account/push/key") return Response.json({ key_id: "k1", vapid: o === a ? VAPID : VAPID_2 });
      if (m === "POST" && path === "/account/push/devices") return Response.json({ id: o === a ? "devA" : "devB" });
      return new Response(null, { status: 204 });
    };
    const env: WebPushEnv = {
      inShell: () => false, isSecureContext: true, userAgent: "Chrome", hasServiceWorker: true, hasPushManager: true,
      notification: { permission: "granted", requestPermission: async () => "granted" },
      ensureSw: async () => sw.reg, fetch: fetchFn, vaults: () => [rec(a), rec(b)], storage, now: () => 10_000, label: () => "x",
    };
    // a row A kept from an earlier subscription (another endpoint)
    keepHubs([{ origin: a, id: "oldA", endpoint: "https://push.browser.example/sub/gone", hash: "h", at: 1 }], storage);

    const res = await enableWebPush(env);
    // B's key is the one the subscription holds: it stays, B is registered on it, A is said skipped
    expect(res).toMatchObject({ ok: true, registered: [b], skipped: [a] });
    expect(held.unsubscribed).toBe(false);
    expect(sw.subscribe).not.toHaveBeenCalled();
    // A's row pointed at a dead endpoint: taken off at A and dropped here
    expect(calls).toContain(`DELETE ${a}/account/push/devices/oldA`);
    expect(hubsKept(storage).map((k) => k.origin)).toEqual([b]);
  });

  it("runs one at a time: two syncs at once leave no device behind at the hub", async () => {
    const { env, storage, calls, handlers } = baseEnv();
    await enableWebPush(env);
    let n = 1;
    handlers["POST /account/push/devices"] = () => Response.json({ id: `webdev${++n}` });
    calls.length = 0;
    await Promise.all([syncWebPush({ ...env, force: true }), syncWebPush({ ...env, force: true })]);
    // every id the hub gave is either the one kept or taken off again: none left sending twice
    const kept = hubsKept(storage).map((k) => k.id);
    const given = ["webdev2", "webdev3"];
    const deleted = calls.filter((c) => c.method === "DELETE").map((c) => c.path.split("/").pop());
    expect(kept).toHaveLength(1);
    for (const id of given) expect(kept.includes(id) || deleted.includes(id), id).toBe(true);
  });

  it("a hub that can't be reached just now keeps the subscription it holds", async () => {
    const a = "https://a.example", b = "https://b.example";
    localStorage.setItem("parachute.whose.v1", JSON.stringify({ whose: { [`${a} kitchen`]: "mine", [`${b} kitchen`]: "mine" }, ask: [] }));
    const held = makeFakeSub("https://push.browser.example/sub/held", VAPID);
    const sw = makeFakeSw(held);
    const storage = makeMemStorage();
    keepHubs([{ origin: a, id: "devA", endpoint: held.endpoint, hash: "h", at: 1, key: { key_id: "k1", vapid: VAPID } }], storage);
    const fetchFn: HubFetch = async (r, path) => {
      const o = new URL(r.issuer).origin;
      if (path === "/account/push/key") return o === a ? new Response("", { status: 503 }) : Response.json({ key_id: "k2", vapid: VAPID_2 });
      return Response.json({ id: "devB" });
    };
    const env: WebPushEnv = {
      inShell: () => false, isSecureContext: true, userAgent: "Chrome", hasServiceWorker: true, hasPushManager: true,
      notification: { permission: "granted", requestPermission: async () => "granted" },
      ensureSw: async () => sw.reg, fetch: fetchFn, vaults: () => [rec(a), rec(b)], storage, now: () => 10_000, label: () => "x",
    };
    storage.setItem("parachute.push.web.v1", JSON.stringify({ enabled: true }));
    await syncWebPush(env);
    expect(held.unsubscribed).toBe(false);
    expect(sw.subscribe).not.toHaveBeenCalled();
    expect(hubsKept(storage).map((k) => k.origin)).toEqual([a]);
  });

  it("a key kept from before leads only when the subscription holds it; with no hub answering, Turn on says so", async () => {
    const a = "https://a.example", b = "https://b.example";
    localStorage.setItem("parachute.whose.v1", JSON.stringify({ whose: { [`${a} kitchen`]: "mine", [`${b} kitchen`]: "mine" }, ask: [] }));
    const sw = makeFakeSw(null);
    const storage = makeMemStorage();
    keepHubs([{ origin: a, id: "devA", endpoint: "https://push.browser.example/sub/gone", hash: "h", at: 1, key: { key_id: "k1", vapid: VAPID } }], storage);
    let bUp = true;
    const posted: string[] = [];
    const fetchFn: HubFetch = async (r, path, init) => {
      const o = new URL(r.issuer).origin;
      if (path === "/account/push/key") return o === a || !bUp ? new Response("", { status: 503 }) : Response.json({ key_id: "k2", vapid: VAPID_2 });
      if (init?.method === "POST") posted.push(o);
      return Response.json({ id: "devB" });
    };
    const env: WebPushEnv = {
      inShell: () => false, isSecureContext: true, userAgent: "Chrome", hasServiceWorker: true, hasPushManager: true,
      notification: { permission: "granted", requestPermission: async () => "granted" },
      ensureSw: async () => sw.reg, fetch: fetchFn, vaults: () => [rec(a), rec(b)], storage, now: () => 10_000, label: () => "x",
    };
    // A is down with a kept key, B answers: B's key is subscribed, not A's old one
    const res = await enableWebPush(env);
    expect(res).toMatchObject({ ok: true, registered: [b] });
    expect(posted).toEqual([b]);
    // no hub answering at all, and no subscription holding a kept key: the plain sentence, not a raw error
    sw.setSub(null);
    bUp = false;
    keepHubs([{ origin: a, id: "devA", endpoint: "https://push.browser.example/sub/gone", hash: "h", at: 1, key: { key_id: "k1", vapid: VAPID } }], storage);
    expect(await enableWebPush(env)).toEqual({ ok: false, error: "Couldn't reach your Parachute to set up notifications just now." });
  });

  it("a hub this browser was signed out of stays so through syncs, until a vault there is signed in to again or Turn on", async () => {
    const a = "https://a.example", b = "https://b.example";
    localStorage.setItem("parachute.whose.v1", JSON.stringify({ whose: { [`${a} kitchen`]: "mine", [`${b} kitchen`]: "mine" }, ask: [] }));
    const sw = makeFakeSw(null);
    const storage = makeMemStorage();
    const posted: string[] = [];
    const fetchFn: HubFetch = async (r, path, init) => {
      const o = new URL(r.issuer).origin;
      if (path === "/account/push/key") return Response.json({ key_id: "k1", vapid: VAPID });
      if (init?.method === "POST") { posted.push(o); return Response.json({ id: `dev-${o.slice(8, 9)}` }); }
      return new Response(null, { status: 204 });
    };
    const env: WebPushEnv = {
      inShell: () => false, isSecureContext: true, userAgent: "Chrome", hasServiceWorker: true, hasPushManager: true,
      notification: { permission: "granted", requestPermission: async () => "granted" },
      ensureSw: async () => sw.reg, fetch: fetchFn, vaults: () => vaults, storage, now: () => Date.parse("2026-12-17T00:00:00Z"), label: () => "x",
    };
    const vaults = [rec(a), rec(b)];
    expect(await enableWebPush(env)).toMatchObject({ ok: true, registered: [a, b] });
    await forgetWebPushHub(a, async () => true, env);
    posted.length = 0;
    await syncWebPush({ ...env, force: true });
    expect(posted).toEqual([b]);
    expect(hubsKept(storage).map((k) => k.origin)).toEqual([b]);
    // signed in to a vault there again (the same vault: its record keeps its date): syncs register it there again
    liftWebPushOff(a, env);
    posted.length = 0;
    await syncWebPush(env);
    expect(posted).toEqual([a]);
    // and Turn on does at once
    await forgetWebPushHub(a, async () => true, env);
    posted.length = 0;
    await enableWebPush(env);
    expect(posted.sort()).toEqual([a, b]);
  });

  it("degrades gracefully when permission is denied, hub returns 404 (no push), or hub returns shell_required", async () => {
    const denied = baseEnv();
    denied.setPerm("denied");
    const r1 = await enableWebPush(denied.env);
    expect(r1).toMatchObject({ ok: false, permission: "denied" });

    const oldHub = baseEnv();
    oldHub.handlers["GET /account/push/key"] = () => new Response("", { status: 404 });
    const r2 = await enableWebPush(oldHub.env);
    expect(r2).toEqual({ ok: false, error: "Your Parachute doesn't support web push notifications yet." });

    const shellOnly = baseEnv();
    shellOnly.handlers["POST /account/push/devices"] = () => Response.json({ error: "shell_required" }, { status: 403 });
    const r3 = await enableWebPush(shellOnly.env);
    expect(r3.ok).toBe(false);
    if (!r3.ok) expect(r3.error).toContain("lets only Parachute's own app change this");
  });

  it("syncWebPush never prompts when disabled, and unsubscribes cleanly on browser sign-out", async () => {
    const { env, sw, calls } = baseEnv();
    await syncWebPush(env);
    expect(calls).toEqual([]);
    expect(env.notification?.requestPermission).not.toHaveBeenCalled();

    // Sign-out cleanup when last hub registration is removed
    const activeSub = makeFakeSub("https://push.browser.example/sub/signout");
    sw.setSub(activeSub);
    keepHubs([{ origin: issuer, id: "dev9", endpoint: activeSub.endpoint, hash: "h", at: 1 }]);
    const delCalls: string[] = [];
    await unregisterVaultNotifications(
      myVault,
      { origin: issuer, vaultKey: myVault.key, isLastOwnedVaultOnHub: true },
      {
        fetch: async (_r, path, init) => {
          delCalls.push(`${init?.method ?? "GET"} ${path}`);
          return new Response(null, { status: 204 });
        },
      },
    );
    expect(delCalls).toEqual(["DELETE /account/push/devices/dev9"]);
    expect(hubsKept()).toEqual([]);

    // signing this browser out at its last hub drops its subscription too; a hub that refused keeps its row
    const row = { origin: issuer, id: "dev9", endpoint: activeSub.endpoint, hash: "h", at: 1 };
    keepHubs([row]);
    await forgetWebPushHub(issuer, async () => false, { ...env, storage: localStorage });
    expect(hubsKept()).toHaveLength(1);
    expect(activeSub.unsubscribed).toBe(false);
    await forgetWebPushHub(issuer, async () => true, { ...env, storage: localStorage });
    expect(hubsKept()).toEqual([]);
    expect(activeSub.unsubscribed).toBe(true);
  });

  it("defaultHubFetch disables redirects when sending the vault bearer token", async () => {
    const redirects: (RequestRedirect | undefined)[] = [];
    const fetchSpy = vi.fn(async (_u: unknown, init?: RequestInit) => {
      redirects.push(init?.redirect);
      return Response.json({ status: "sent" });
    });
    vi.stubGlobal("fetch", fetchSpy);
    try {
      const storage = makeMemStorage();
      localStorage.setItem("parachute.whose.v1", JSON.stringify({ whose: { [`${issuer} kitchen`]: "mine" }, ask: [] }));
      keepHubs([{ origin: issuer, id: "dev1", endpoint: "https://push.browser.example/sub/1", hash: "h", at: 1 }], storage);
      const outcome = await sendWebPushTest(issuer, { vaults: () => [myVault], storage });
      expect(outcome).toEqual({ status: "sent", http: 200 });
      expect(redirects).toEqual(["error"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
