// Unified Web Service Worker (`public/sw.js`) & registration (`src/services/swRegister.ts`) tests:
// Runs the real `public/sw.js` source inside a simulated ServiceWorkerGlobalScope to verify
// legacy cache cleanup, offline app-shell caching, strict API/cross-origin exclusions,
// Web Push payload formatting & detail capping, and same-origin click URL validation.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { canRegisterServiceWorker, registerServiceWorker } from "./swRegister";

const SW_SOURCE = readFileSync("public/sw.js", "utf8");

type FakeResponse = {
  ok: boolean;
  status: number;
  type: ResponseType;
  headers: Headers;
  body: string;
  text: () => Promise<string>;
  clone: () => FakeResponse;
};

function makeResponse(body: string, init: { status?: number; contentType?: string; type?: ResponseType } = {}): FakeResponse {
  const status = init.status ?? 200;
  const headers = new Headers(init.contentType ? { "content-type": init.contentType } : {});
  const type = init.type ?? "basic";
  const res: FakeResponse = {
    ok: status >= 200 && status < 300,
    status,
    type,
    headers,
    body,
    text: async () => body,
    clone: () => makeResponse(body, { status, contentType: headers.get("content-type") ?? undefined, type }),
  };
  return res;
}

type FakeRequest = {
  url: string;
  method: string;
  mode: RequestMode;
  headers: Headers;
};

function makeRequest(url: string, init: { method?: string; mode?: RequestMode; headers?: Record<string, string> } = {}): FakeRequest {
  return {
    url,
    method: init.method ?? "GET",
    mode: init.mode ?? "cors",
    headers: new Headers(init.headers),
  };
}

function createSwHarness(origin = "https://my.parachute.example") {
  const store = new Map<string, Map<string, FakeResponse>>();
  const keyOf = (req: string | FakeRequest) => {
    const raw = typeof req === "string" ? req : req.url;
    const u = new URL(raw, origin);
    return `${u.pathname}${u.search}`;
  };

  const caches = {
    open: vi.fn(async (name: string) => {
      let bucket = store.get(name);
      if (!bucket) { bucket = new Map(); store.set(name, bucket); }
      return {
        match: vi.fn(async (req: string | FakeRequest) => bucket!.get(keyOf(req))?.clone()),
        put: vi.fn(async (req: string | FakeRequest, res: FakeResponse) => { bucket!.set(keyOf(req), res.clone()); }),
        keys: vi.fn(async () => [...bucket!.keys()].map((k) => ({ url: `${origin}${k}` }))),
        delete: vi.fn(async (req: string | FakeRequest) => bucket!.delete(keyOf(req))),
      };
    }),
    keys: vi.fn(async () => [...store.keys()]),
    delete: vi.fn(async (name: string) => store.delete(name)),
  };

  const listeners = new Map<string, ((ev: unknown) => void)[]>();
  const shownNotifications: { title: string; options: Record<string, unknown> }[] = [];
  const activeNotifications: { tag?: string; close: ReturnType<typeof vi.fn> }[] = [];
  const windowClients: { url: string; focused?: boolean; visibilityState?: string; focus: ReturnType<typeof vi.fn>; navigate: ReturnType<typeof vi.fn>; postMessage: ReturnType<typeof vi.fn> }[] = [];
  const openWindow = vi.fn(async (url: string) => ({ url }));
  const claim = vi.fn(async () => {});
  const skipWaiting = vi.fn();
  const setAppBadge = vi.fn(async () => {});
  const clearAppBadge = vi.fn(async () => {});
  const fetchMock = vi.fn(async (_input: string | FakeRequest, _init?: unknown): Promise<FakeResponse> => makeResponse("", { status: 404 }));

  const selfObj = {
    location: new URL(`${origin}/sw.js`),
    caches,
    skipWaiting,
    navigator: { setAppBadge, clearAppBadge },
    clients: {
      claim,
      matchAll: vi.fn(async () => windowClients),
      openWindow,
    },
    registration: {
      showNotification: vi.fn(async (title: string, options: Record<string, unknown> = {}) => {
        shownNotifications.push({ title, options });
      }),
      getNotifications: vi.fn(async () => activeNotifications),
    },
    addEventListener: (type: string, fn: (ev: unknown) => void) => {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
  };

  const context = vm.createContext({
    self: selfObj,
    fetch: (input: string | FakeRequest, init?: unknown) => fetchMock(input, init as never),
    URL,
    Headers,
    Response: class {
      ok = true;
      status = 200;
      type = "basic" as ResponseType;
      headers: Headers;
      body: string;
      constructor(body: string, init?: { status?: number; headers?: Record<string, string> }) {
        this.body = body;
        this.status = init?.status ?? 200;
        this.ok = this.status >= 200 && this.status < 300;
        this.headers = new Headers(init?.headers);
      }
      async text() { return this.body; }
      clone() { return this; }
    },
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Date,
    Promise,
  });

  vm.runInContext(SW_SOURCE, context, { filename: "public/sw.js" });

  async function dispatch(type: string, event: Record<string, unknown> = {}): Promise<{ handled: boolean; response: FakeResponse | null }> {
    const waits: Promise<unknown>[] = [];
    let responsePromise: Promise<FakeResponse> | null = null;
    const ev = {
      ...event,
      waitUntil: (p: Promise<unknown>) => { waits.push(Promise.resolve(p)); },
      respondWith: (p: Promise<FakeResponse> | FakeResponse) => { responsePromise = Promise.resolve(p); },
    };
    for (const fn of listeners.get(type) ?? []) fn(ev);
    await Promise.all(waits);
    const rp = responsePromise as Promise<FakeResponse> | null;
    const response = rp ? await rp : null;
    // work a response hands to waitUntil (caching after answering) settles too
    for (let n = 0; n < waits.length; n = waits.length) await Promise.all(waits.slice(n));
    return { handled: rp !== null, response };
  }

  return {
    origin,
    store,
    caches,
    fetchMock,
    skipWaiting,
    claim,
    shownNotifications,
    activeNotifications,
    windowClients,
    openWindow,
    setAppBadge,
    clearAppBadge,
    dispatch,
  };
}

describe("public/sw.js — legacy migration and offline app shell (F-06)", () => {
  it("installs with skipWaiting and keeps the page alone (short, so Turn on isn't held); the page's files come by WARM_ASSETS", async () => {
    const sw = createSwHarness();
    sw.fetchMock.mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.url;
      if (url === "/" || url === `${sw.origin}/`) {
        return makeResponse(
          '<!doctype html><meta name="parachute-shell" content="1"><link rel="stylesheet" href="/assets/index-aaa.css"><script src="/assets/index-bbb.js"></script><script src="https://evil.example/assets/x.js"></script>',
          { contentType: "text/html; charset=utf-8" },
        );
      }
      if (url === "/assets/index-aaa.css") return makeResponse("body{}", { contentType: "text/css" });
      if (url === "/assets/index-bbb.js") return makeResponse("console.log(1)", { contentType: "text/javascript" });
      return makeResponse("", { status: 404 });
    });

    await sw.dispatch("install");
    expect(sw.skipWaiting).toHaveBeenCalledTimes(1);
    const bucket = sw.store.get("parachute-shell-v1");
    expect(bucket?.has("/")).toBe(true);
    expect(bucket?.size).toBe(1);
    await sw.dispatch("message", { data: { type: "WARM_ASSETS", urls: ["/assets/index-aaa.css", "/assets/index-bbb.js", "https://evil.example/assets/x.js"] } });
    expect(bucket?.has("/assets/index-aaa.css")).toBe(true);
    expect(bucket?.has("/assets/index-bbb.js")).toBe(true);
    // Cross-origin assets are never warmed
    expect(bucket?.size).toBe(3);
  });

  it("purges legacy parachute-app and stale shell caches on activate while keeping the current shell cache", async () => {
    const sw = createSwHarness();
    sw.store.set("parachute-app-v1", new Map([["/", makeResponse("old")]]));
    sw.store.set("parachute-app-static", new Map([["/a.js", makeResponse("old")]]));
    sw.store.set("parachute-shell-v0", new Map([["/", makeResponse("older")]]));
    sw.store.set("parachute-shell-v1", new Map([["/", makeResponse("current")]]));

    await sw.dispatch("activate");
    expect([...sw.store.keys()]).toEqual(["parachute-shell-v1"]);
    expect(sw.claim).toHaveBeenCalledTimes(1);
  });

  it("serves navigation network-first and falls back to the cached shell when offline", async () => {
    const sw = createSwHarness();
    const v1 = '<html><meta name="parachute-shell" content="1">v1</html>';
    sw.fetchMock.mockResolvedValueOnce(makeResponse(v1, { contentType: "text/html" }));

    // Online navigation to an SPA route updates the cached shell
    const online = await sw.dispatch("fetch", {
      request: makeRequest(`${sw.origin}/v/vault1/a/note1`, { mode: "navigate" }),
    });
    expect(online.handled).toBe(true);
    expect(await online.response?.text()).toBe(v1);

    // Offline reload on another SPA route falls back to the cached shell
    sw.fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const offline = await sw.dispatch("fetch", {
      request: makeRequest(`${sw.origin}/settings/notifications`, { mode: "navigate" }),
    });
    expect(offline.handled).toBe(true);
    expect(await offline.response?.text()).toBe(v1);
  });

  it("keeps only the app's own page as the shell, never another page the host serves", async () => {
    const sw = createSwHarness();
    sw.store.set("parachute-shell-v1", new Map([["/", makeResponse('<meta name="parachute-shell" content="1">app', { contentType: "text/html" })]]));
    // a signed-in host page (an account page, a hub's front page) is answered, never kept
    sw.fetchMock.mockResolvedValueOnce(makeResponse("<html>Account: a@b.example</html>", { contentType: "text/html" }));
    const online = await sw.dispatch("fetch", { request: makeRequest(`${sw.origin}/billing`, { mode: "navigate" }) });
    expect(await online.response?.text()).toBe("<html>Account: a@b.example</html>");
    sw.fetchMock.mockRejectedValueOnce(new TypeError("offline"));
    const offline = await sw.dispatch("fetch", { request: makeRequest(`${sw.origin}/`, { mode: "navigate" }) });
    expect(await offline.response?.text()).toBe('<meta name="parachute-shell" content="1">app');
  });

  it("on a new build, drops the old build's files and fetches the new ones", async () => {
    const sw = createSwHarness();
    sw.store.set("parachute-shell-v1", new Map([
      ["/", makeResponse('<meta name="parachute-shell" content="1"><script src="/assets/index-old.js"></script>', { contentType: "text/html" })],
      ["/assets/index-old.js", makeResponse("old", { contentType: "text/javascript" })],
      ["/assets/lazy-old.js", makeResponse("old lazy", { contentType: "text/javascript" })],
    ]));
    sw.fetchMock.mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.url;
      if (url.endsWith("/assets/index-new.js")) return makeResponse("new", { contentType: "text/javascript" });
      return makeResponse('<meta name="parachute-shell" content="1"><script src="/assets/index-new.js"></script>', { contentType: "text/html" });
    });
    await sw.dispatch("fetch", { request: makeRequest(`${sw.origin}/`, { mode: "navigate" }) });
    expect([...sw.store.get("parachute-shell-v1")!.keys()].sort()).toEqual(["/", "/assets/index-new.js"]);
  });

  it("after an update, the new page's files are fetched as the old build's go (no page left naming files not kept)", async () => {
    const sw = createSwHarness();
    sw.store.set("parachute-shell-v1", new Map([
      ["/", makeResponse('<meta name="parachute-shell" content="1"><script src="/assets/index-A.js"></script>', { contentType: "text/html" })],
      ["/assets/index-A.js", makeResponse("A", { contentType: "text/javascript" })],
    ]));
    sw.fetchMock.mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.url;
      if (url.endsWith("/assets/index-B.js")) return makeResponse("B", { contentType: "text/javascript" });
      return makeResponse('<meta name="parachute-shell" content="1"><script src="/assets/index-B.js"></script>', { contentType: "text/html" });
    });
    // a new worker installs (the browser's update check) while build A is kept
    await sw.dispatch("install");
    expect([...sw.store.get("parachute-shell-v1")!.keys()].sort()).toEqual(["/", "/assets/index-B.js"]);
  });

  it("never keeps an HTML page under a build file's address (a host's fallback during a deploy)", async () => {
    const sw = createSwHarness();
    sw.fetchMock.mockResolvedValueOnce(makeResponse("<html>index</html>", { contentType: "text/html" }));
    const res = await sw.dispatch("fetch", { request: makeRequest(`${sw.origin}/assets/chunk-new.js`) });
    expect(await res.response?.text()).toBe("<html>index</html>");
    expect(sw.store.get("parachute-shell-v1")?.has("/assets/chunk-new.js") ?? false).toBe(false);
  });

  it("loads the older hosted app's open tabs again after dropping its caches, and only then", async () => {
    const sw = createSwHarness();
    const tab = { url: `${sw.origin}/old`, focus: vi.fn(), navigate: vi.fn(async () => {}), postMessage: vi.fn() };
    sw.windowClients.push(tab);
    sw.store.set("parachute-shell-v0", new Map());
    await sw.dispatch("activate");
    expect(tab.navigate).not.toHaveBeenCalled();
    sw.store.set("parachute-app-v1", new Map());
    await sw.dispatch("activate");
    expect(tab.navigate).toHaveBeenCalledWith(`${sw.origin}/old`);
  });

  it("keeps a page that came by a redirect as a plain answer (Chrome won't answer a page load with a redirected one)", async () => {
    const sw = createSwHarness();
    const page = '<meta name="parachute-shell" content="1">app';
    // (a redirected answer stays one through clone(), as a browser's does)
    const redirected = (): FakeResponse => {
      const r = makeResponse(page, { contentType: "text/html" });
      r.headers.set("content-security-policy", "default-src 'self'");
      r.headers.set("content-encoding", "gzip");
      return Object.assign(r, { redirected: true, clone: redirected });
    };
    sw.fetchMock.mockImplementation(async () => redirected());
    await sw.dispatch("install");
    sw.fetchMock.mockReset().mockRejectedValue(new TypeError("offline"));
    const offline = await sw.dispatch("fetch", { request: makeRequest(`${sw.origin}/settings`, { mode: "navigate" }) });
    expect(await offline.response?.text()).toBe(page);
    expect((offline.response as unknown as { redirected?: boolean }).redirected).toBeFalsy();
    // the host's policy rides along; the transfer's encoding, which no longer fits the words, doesn't
    expect(offline.response?.headers.get("content-security-policy")).toBe("default-src 'self'");
    expect(offline.response?.headers.get("content-encoding")).toBeNull();
  });

  it("serves /assets/* cache-first and caches fresh 200 basic responses on miss", async () => {
    const sw = createSwHarness();
    sw.fetchMock.mockResolvedValueOnce(makeResponse("export const x = 1;", { contentType: "text/javascript" }));

    const first = await sw.dispatch("fetch", { request: makeRequest(`${sw.origin}/assets/chunk-123.js`) });
    expect(first.handled).toBe(true);
    expect(await first.response?.text()).toBe("export const x = 1;");
    expect(sw.fetchMock).toHaveBeenCalledTimes(1);

    // Offline second request comes straight from cache without hitting fetch
    sw.fetchMock.mockRejectedValueOnce(new TypeError("offline"));
    const second = await sw.dispatch("fetch", { request: makeRequest(`${sw.origin}/assets/chunk-123.js`) });
    expect(second.handled).toBe(true);
    expect(await second.response?.text()).toBe("export const x = 1;");
    expect(sw.fetchMock).toHaveBeenCalledTimes(1);
  });

  it("caches lazy Look CSS chunks and WOFF2 fonts under /assets/* and serves them offline, warming past 40 URLs", async () => {
    const sw = createSwHarness();
    sw.fetchMock.mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.url;
      if (url.endsWith(".css")) return makeResponse("@font-face{font-family:Inter}", { contentType: "text/css" });
      if (url.endsWith(".woff2")) return makeResponse("wOF2", { contentType: "font/woff2" });
      return makeResponse("ok", { contentType: "text/javascript" });
    });

    const cssReq = makeRequest(`${sw.origin}/assets/ink-abc.css`);
    const fontReq = makeRequest(`${sw.origin}/assets/inter-def.woff2`);
    await sw.dispatch("fetch", { request: cssReq });
    await sw.dispatch("fetch", { request: fontReq });
    expect(sw.fetchMock).toHaveBeenCalledTimes(2);

    // Offline reload serves both the lazy Look CSS and its font file from cache
    sw.fetchMock.mockRejectedValue(new TypeError("offline"));
    const cssOffline = await sw.dispatch("fetch", { request: cssReq });
    const fontOffline = await sw.dispatch("fetch", { request: fontReq });
    expect(await cssOffline.response?.text()).toBe("@font-face{font-family:Inter}");
    expect(await fontOffline.response?.text()).toBe("wOF2");
    expect(sw.fetchMock).toHaveBeenCalledTimes(2);

    // WARM_ASSETS warms beyond the old 40-item cap so lazy CSS and WOFF2 files are not dropped
    const many = Array.from({ length: 45 }, (_, i) => `/assets/f-${i}.woff2`);
    sw.fetchMock.mockImplementation(async () => makeResponse("wOF2", { contentType: "font/woff2" }));
    await sw.dispatch("message", { data: { type: "WARM_ASSETS", urls: many } });
    expect(sw.store.get("parachute-shell-v1")?.has("/assets/f-44.woff2")).toBe(true);
  });

  it("NEVER intercepts or caches API, vault, oauth, account, mcp, sw.js, POST, authorized, or cross-origin requests", async () => {
    const sw = createSwHarness();
    const bypassRequests: FakeRequest[] = [
      makeRequest(`${sw.origin}/api/notes`),
      makeRequest(`${sw.origin}/vault`),
      makeRequest(`${sw.origin}/vault/uni/api/notes`),
      makeRequest(`${sw.origin}/oauth/callback?code=abc`, { mode: "navigate" }),
      makeRequest(`${sw.origin}/oauth/token`, { method: "POST" }),
      makeRequest(`${sw.origin}/account/push/devices`),
      makeRequest(`${sw.origin}/mcp`),
      makeRequest(`${sw.origin}/mcp/tools`),
      makeRequest(`${sw.origin}/.well-known/parachute-account`),
      makeRequest(`${sw.origin}/sw.js`),
      makeRequest(`${sw.origin}/assets/secret.js`, { headers: { Authorization: "Bearer tok" } }),
      makeRequest(`${sw.origin}/v/uni`, { method: "POST" }),
      makeRequest("https://hub.other.example/assets/index.js"),
      makeRequest("https://hub.other.example/", { mode: "navigate" }),
    ];

    for (const req of bypassRequests) {
      const res = await sw.dispatch("fetch", { request: req });
      expect(res.handled, `${req.method} ${req.url}`).toBe(false);
    }
    expect(sw.store.size).toBe(0);
  });
});

describe("public/sw.js — Web Push and safe notificationclick (T-668 Phase 3.2)", () => {
  it("displays Declarative Web Push (web_push: 8030) and respects local detail caps + app badge", async () => {
    const sw = createSwHarness();
    const client = { url: `${sw.origin}/`, focused: true, visibilityState: "visible", focus: vi.fn(), navigate: vi.fn(), postMessage: vi.fn() };
    sw.windowClients.push(client);

    const payload = {
      web_push: 8030,
      notification: {
        title: "Reminders · kitchen",
        body: "Water plants\nFour pots on the porch",
        navigate: `${sw.origin}/v/hub%23kitchen/n/abc`,
        tag: "thread-1",
      },
      app_badge: 3,
    };

    await sw.dispatch("message", { data: { type: "SET_DETAIL", detail: "preview" } });
    await sw.dispatch("push", { data: { json: () => payload, text: () => JSON.stringify(payload) } });
    expect(sw.shownNotifications).toEqual([
      {
        title: "Reminders · kitchen",
        options: {
          body: "Water plants\nFour pots on the porch",
          tag: "thread-1",
          data: { url: "/v/hub%23kitchen/n/abc" },
        },
      },
    ]);
    expect(sw.setAppBadge).toHaveBeenCalledWith(3);
    expect(client.postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: "PUSH_RECEIVED", tag: "thread-1" }));

    // Detail "sender" caps declarative body to first line only
    await sw.dispatch("message", { data: { type: "SET_DETAIL", detail: "sender" } });
    sw.shownNotifications.length = 0;
    await sw.dispatch("push", { data: { json: () => payload, text: () => JSON.stringify(payload) } });
    expect(sw.shownNotifications[0]?.options.body).toBe("Water plants");

    // Detail "none" strips sender and words
    await sw.dispatch("message", { data: { type: "SET_DETAIL", detail: "none" } });
    sw.shownNotifications.length = 0;
    await sw.dispatch("push", { data: { json: () => payload, text: () => JSON.stringify(payload) } });
    expect(sw.shownNotifications[0]?.title).toBe("Parachute");
    expect(sw.shownNotifications[0]?.options.body).toBe("Something new");
  });

  it("shows plain lines only, and says when a sender calls itself Parachute", async () => {
    const sw = createSwHarness();
    await sw.dispatch("message", { data: { type: "SET_DETAIL", detail: "preview" } });
    const push = async (json: unknown) => { await sw.dispatch("push", { data: { json: () => json, text: () => "" } }); return sw.shownNotifications.at(-1)!; };
    const env = { v: 2, kind: "notice", subject: "hub", to: "acct", thread: "t", id: "i", ts: 1 };
    const odd = await push({ ...env, from: { name: "a\u061cb\u2028c\u202e", vault: "kit\u0085chen" }, title: "One\nTwo\u2067", body: "x\u200by" });
    expect(odd.title).toBe("ab c · kit chen");
    expect(odd.options.body).toBe("One Two\nxy");
    for (const kind of ["notice", "test", "signal"]) {
      expect((await push({ ...env, kind, count: 2, from: { name: "Para\u200bchute" } })).title, kind).toBe('an app calling itself "Parachute"');
      // the hub's own names for the person's app and for no key stand
      expect((await push({ ...env, kind, count: 2, from: { name: "You" } })).title, kind).toBe("You");
    }
    // a declarative push keeps its lines, each plain
    const lines = await push({ web_push: 8030, notification: { title: "R\u202e · kitchen", body: "Water\u2028 plants\r\nFour\u061c pots", navigate: "/", tag: "t" } });
    expect([lines.title, lines.options.body]).toEqual(["R · kitchen", "Water plants\nFour pots"]);
  });

  it("handles Parachute v2 push envelopes (notice, test, read)", async () => {
    const sw = createSwHarness();

    const testEnv = { v: 2, kind: "test", subject: "hub", to: "acct", thread: "t1", id: "id1", ts: 100 };
    await sw.dispatch("push", { data: { json: () => testEnv, text: () => "" } });
    expect(sw.shownNotifications.at(-1)).toEqual({
      title: "Parachute",
      options: { body: "Test notification", tag: "test:id1", data: { url: "/" } },
    });

    const noticeEnv = {
      v: 2,
      kind: "notice",
      subject: "sub1",
      to: "acct",
      thread: "thr1",
      id: "id2",
      ts: 101,
      from: { name: "Mail", vault: "kitchen" },
      title: "Hello",
      body: "World",
      at: "/v/hub%23kitchen/n/n1",
    };
    // nothing kept of the device's choice (site data cleared): the app's default, Sender only, never more
    await sw.dispatch("push", { data: { json: () => noticeEnv, text: () => "" } });
    expect(sw.shownNotifications.at(-1)).toEqual({
      title: "Mail · kitchen",
      options: { body: "Hello", tag: "sub1/thr1", data: { url: "/v/hub%23kitchen/n/n1" } },
    });
    await sw.dispatch("message", { data: { type: "SET_DETAIL", detail: "preview" } });
    await sw.dispatch("push", { data: { json: () => noticeEnv, text: () => "" } });
    expect(sw.shownNotifications.at(-1)).toEqual({
      title: "Mail · kitchen",
      options: { body: "Hello\nWorld", tag: "sub1/thr1", data: { url: "/v/hub%23kitchen/n/n1" } },
    });

    // A "read" push closes matching active notifications without showing a new one
    const active = { tag: "sub1/thr1", close: vi.fn() };
    sw.activeNotifications.push(active);
    const beforeCount = sw.shownNotifications.length;
    await sw.dispatch("push", { data: { json: () => ({ v: 2, kind: "read", subject: "sub1", to: "acct", thread: "thr1", id: "id3", ts: 102, badge: 0 }), text: () => "" } });
    expect(active.close).toHaveBeenCalledTimes(1);
    expect(sw.clearAppBadge).toHaveBeenCalledTimes(1);
    expect(sw.shownNotifications.length).toBe(beforeCount);
  });

  it("focuses an existing same-origin window on notificationclick and rejects cross-origin/unsafe URLs", async () => {
    const sw = createSwHarness();
    const close = vi.fn();
    const client = {
      url: `${sw.origin}/settings/notifications`,
      focused: false,
      visibilityState: "visible",
      focus: vi.fn(async () => {}),
      navigate: vi.fn(async () => {}),
      postMessage: vi.fn(),
    };
    sw.windowClients.push(client);

    await sw.dispatch("notificationclick", {
      notification: { close, data: { url: "/v/hub%23uni/n/note42" } },
    });
    expect(close).toHaveBeenCalledTimes(1);
    // the open app goes there itself: no page load that would lose what is being typed
    expect(client.navigate).not.toHaveBeenCalled();
    expect(client.postMessage).toHaveBeenCalledWith({ type: "OPEN", path: "/v/hub%23uni/n/note42" });
    expect(client.focus).toHaveBeenCalledTimes(1);
    expect(sw.openWindow).not.toHaveBeenCalled();

    // the app at /vault (an older way in to Vault, still the app) goes there itself
    sw.windowClients.length = 0;
    const vaultTab = { url: `${sw.origin}/vault`, focused: true, visibilityState: "visible", focus: vi.fn(async () => {}), navigate: vi.fn(), postMessage: vi.fn() };
    sw.windowClients.push(vaultTab);
    sw.openWindow.mockClear();
    await sw.dispatch("notificationclick", { notification: { close: vi.fn(), data: { url: "/v/hub%23uni/n/note42" } } });
    expect(vaultTab.postMessage).toHaveBeenCalledWith({ type: "OPEN", path: "/v/hub%23uni/n/note42" });
    expect(sw.openWindow).not.toHaveBeenCalled();

    // a host's own page on this origin (its console, its vault pages) isn't the app: a tap opens the app in a window of its own
    sw.windowClients.length = 0;
    sw.windowClients.push({ url: `${sw.origin}/vault/kitchen/view`, focused: false, visibilityState: "visible", focus: vi.fn(async () => {}), navigate: vi.fn(), postMessage: vi.fn() });
    const consoleTab = { url: `${sw.origin}/console/users`, focused: true, visibilityState: "visible", focus: vi.fn(async () => {}), navigate: vi.fn(), postMessage: vi.fn() };
    sw.windowClients.push(consoleTab);
    await sw.dispatch("notificationclick", { notification: { close: vi.fn(), data: { url: "/v/hub%23uni/n/note42" } } });
    expect(consoleTab.postMessage).not.toHaveBeenCalled();
    expect(sw.openWindow).toHaveBeenCalledWith(`${sw.origin}/v/hub%23uni/n/note42`);

    // Unsafe external URLs never leave Parachute's origin
    sw.windowClients.length = 0;
    for (const bad of ["https://evil.example/phish", "//evil.example/x", "javascript:alert(1)", "data:text/html,hi"]) {
      sw.openWindow.mockClear();
      await sw.dispatch("notificationclick", { notification: { close: vi.fn(), data: { url: bad } } });
      expect(sw.openWindow, bad).toHaveBeenCalledWith(`${sw.origin}/`);
    }
  });
});

describe("swRegister.ts — web-only registration", () => {
  it("skips registration inside Tauri shell, in dev mode (unless forced), and in insecure contexts", async () => {
    const register = vi.fn();
    const swMock = { register, getRegistration: vi.fn(), ready: Promise.resolve({} as ServiceWorkerRegistration) };

    expect(canRegisterServiceWorker({ env: { inShell: () => true, isDev: false, isSecureContext: true, serviceWorker: swMock } })).toBe(false);
    expect(canRegisterServiceWorker({ env: { inShell: () => false, isDev: true, isSecureContext: true, serviceWorker: swMock } })).toBe(false);
    expect(canRegisterServiceWorker({ env: { inShell: () => false, isDev: false, isSecureContext: false, serviceWorker: swMock } })).toBe(false);
    expect(canRegisterServiceWorker({ env: { inShell: () => false, isDev: false, isSecureContext: true, serviceWorker: swMock } })).toBe(true);
    expect(canRegisterServiceWorker({ force: true, env: { inShell: () => false, isDev: true, isSecureContext: true, serviceWorker: swMock } })).toBe(true);

    expect(await registerServiceWorker({ env: { inShell: () => true, isDev: false, isSecureContext: true, serviceWorker: swMock } })).toBeNull();
    expect(register).not.toHaveBeenCalled();
  });

  it("registers /sw.js in a real browser and warms already-loaded /assets/* chunks", async () => {
    const postMessage = vi.fn();
    const fakeReg = { active: { postMessage } } as unknown as ServiceWorkerRegistration;
    const register = vi.fn(async () => fakeReg);
    const swMock = { register, getRegistration: vi.fn(), ready: Promise.resolve(fakeReg) };

    const reg = await registerServiceWorker({
      env: {
        inShell: () => false,
        isDev: false,
        isSecureContext: true,
        serviceWorker: swMock,
        origin: "https://my.parachute.example",
        loadedAssets: () => ["/assets/index-abc.js", "/assets/index-def.css"],
      },
    });

    expect(reg).toBe(fakeReg);
    expect(register).toHaveBeenCalledWith("/sw.js", { scope: "/" });
    expect(postMessage).toHaveBeenCalledWith({
      type: "WARM_ASSETS",
      urls: ["/assets/index-abc.js", "/assets/index-def.css"],
    });
  });
});
