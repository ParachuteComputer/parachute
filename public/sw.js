// Parachute unified Web Service Worker (T-668 Phase 3.2 + T-685 F-06):
// 1. Legacy migration: on activate, deletes every cache not matching our current versioned shell cache
//    (purging older parachute-app caches and prior shell versions cleanly).
// 2. Offline app shell (F-06): network-first for same-origin SPA navigations falling back to the cached shell;
//    cache-first for immutable hashed build assets (/assets/*); stale-while-revalidate for manifest and icons.
//    NEVER caches authenticated API calls (/api/*, /vault/*, /oauth/*, /account/*, /mcp/*, /.well-known/*),
//    requests with Authorization headers, non-GET requests, or cross-origin requests.
// 3. Web Push (push + notificationclick): displays Declarative Web Push (web_push: 8030) and Parachute v2
//    envelopes respecting the device's detail level, and focuses or opens only validated same-origin paths.

const SHELL_CACHE = "parachute-shell-v1";
const SHELL_URL = "/";
/** Only the app's own page (index.html carries this) is kept as the shell: never another page the host serves. */
const SHELL_MARKER = '<meta name="parachute-shell"';
const DETAIL_KEY = "/.parachute-sw-state/detail";

const NEVER_CACHE_EXACT = new Set(["/sw.js", "/vault", "/oauth", "/mcp", "/login", "/health"]);
const NEVER_CACHE_PREFIXES = [
  "/api/",
  "/vault/",
  "/oauth/",
  "/account/",
  "/mcp/",
  "/.well-known/",
  "/login/",
  "/console/",
  "/.parachute-sw-state/",
  "/@vite/",
  "/@fs/",
  "/@id/",
  "/@react-refresh",
  "/src/",
  "/node_modules/",
];

const SHELL_META_EXACT = new Set([
  "/manifest.webmanifest",
  "/manifest.json",
  "/favicon.ico",
  "/favicon.svg",
  "/apple-touch-icon.png",
]);

/** A tab showing the app: every page this worker answers, and `/vault` (an older way in to Vault). Not the host's own
 *  pages (its console, its sign-in, its vault API), nor the sign-in's return, busy finishing a sign-in. */
function isAppPage(pathname) {
  return pathname === "/vault" || !isNeverCachePath(pathname);
}

function isNeverCachePath(pathname) {
  if (NEVER_CACHE_EXACT.has(pathname)) return true;
  for (const prefix of NEVER_CACHE_PREFIXES) {
    if (pathname.startsWith(prefix)) return true;
  }
  return false;
}

function isImmutableAssetPath(pathname) {
  return pathname.startsWith("/assets/");
}

function isShellMetaPath(pathname) {
  return SHELL_META_EXACT.has(pathname) || pathname.startsWith("/icons/");
}

function isCacheableResponse(res) {
  return Boolean(res && res.ok && res.status === 200 && res.type === "basic");
}

/** A hashed build file: never an HTML page (a host answers a missing file with index.html, status 200). */
function isCacheableAsset(res) {
  if (!isCacheableResponse(res)) return false;
  return !(res.headers.get("content-type") || "").toLowerCase().includes("text/html");
}

function isHtmlResponse(res) {
  if (!isCacheableResponse(res)) return false;
  const ct = (res.headers.get("content-type") || "").toLowerCase();
  return ct.includes("text/html");
}

/** Extract same-origin /assets/* and manifest/icon URLs from the app shell HTML so first-visit offline reload works. */
function extractShellAssets(html, origin) {
  const found = new Set();
  const attrRe = /\b(?:src|href)\s*=\s*["']([^"']+)["']/gi;
  let match;
  while ((match = attrRe.exec(html)) !== null) {
    const raw = match[1];
    if (!raw || raw.startsWith("//") || raw.startsWith("data:") || raw.startsWith("javascript:")) continue;
    try {
      const u = new URL(raw, origin);
      if (u.origin !== origin) continue;
      if (isImmutableAssetPath(u.pathname) || isShellMetaPath(u.pathname)) {
        found.add(`${u.pathname}${u.search}`);
      }
    } catch {
      // ignore malformed attributes
    }
  }
  return [...found].slice(0, 40);
}

async function warmUrls(cache, urls) {
  const origin = self.location.origin;
  for (const raw of urls) {
    if (typeof raw !== "string") continue;
    let u;
    try {
      u = new URL(raw, origin);
    } catch {
      continue;
    }
    if (u.origin !== origin) continue;
    if (!isImmutableAssetPath(u.pathname) && !isShellMetaPath(u.pathname)) continue;
    const key = `${u.pathname}${u.search}`;
    try {
      const existing = await cache.match(key, { ignoreVary: true });
      if (existing) continue;
      const res = await fetch(key, { credentials: "same-origin" });
      if (isCacheableAsset(res)) {
        await cache.put(key, res.clone());
      }
    } catch {
      // best effort; never fail install or navigation
    }
  }
}

/** The page as kept: a redirected answer can't answer a page load later (Chrome refuses it), so it is kept as a plain
 *  one, its headers (the host's policy among them) without those of the transfer, which no longer fit the words. */
function plainPage(html, res) {
  if (!res.redirected) return res.clone();
  const headers = new Headers(res.headers);
  for (const h of ["content-encoding", "content-length", "transfer-encoding"]) headers.delete(h);
  return new Response(html, { status: 200, headers });
}

/** Keep `html` as the shell when it is the app's own page. On a new build, drop the build files the new page doesn't
 *  name (lazy chunks come back as they're used). `warm` false: the first install keeps the page alone, short (Turn on
 *  waits for it), and the page sends what it loaded (WARM_ASSETS). Otherwise the files the page names are fetched when
 *  missing, after an update too. */
async function cacheShellAndAssets(cache, htmlResponse, warm = true) {
  let html;
  try {
    html = await htmlResponse.clone().text();
  } catch {
    return;
  }
  if (!html.includes(SHELL_MARKER)) return;
  const prev = await cache.match(SHELL_URL, { ignoreVary: true });
  const prevHtml = prev ? await prev.text().catch(() => null) : null;
  const assets = extractShellAssets(html, self.location.origin);
  if (prevHtml !== html) {
    await cache.put(SHELL_URL, plainPage(html, htmlResponse));
    if (prevHtml !== null) {
      const keep = new Set(assets);
      for (const req of await cache.keys()) {
        const u = new URL(req.url);
        if (isImmutableAssetPath(u.pathname) && !keep.has(`${u.pathname}${u.search}`)) await cache.delete(req);
      }
    }
  }
  if ((warm || prevHtml !== null) && assets.length) await warmUrls(cache, assets);
}

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    (async () => {
      try {
        const cache = await self.caches.open(SHELL_CACHE);
        const res = await fetch(SHELL_URL, { cache: "reload", credentials: "same-origin" });
        // the page alone: install stays short (Turn on waits for it); the page sends what it loaded (WARM_ASSETS)
        if (isHtmlResponse(res)) {
          await cacheShellAndAssets(cache, res, false);
        }
      } catch {
        // offline during install or non-HTML environment: install still succeeds
      }
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await self.caches.keys();
      let legacy = false;
      for (const name of keys) {
        if (name !== SHELL_CACHE) {
          if (!name.startsWith("parachute-shell-")) legacy = true;
          await self.caches.delete(name);
        }
      }
      if (self.clients && typeof self.clients.claim === "function") {
        await self.clients.claim();
      }
      // The older hosted app's tabs ran from the caches just dropped: load them again from the network.
      if (legacy && self.clients && typeof self.clients.matchAll === "function") {
        for (const client of await self.clients.matchAll({ type: "window" })) {
          if (typeof client.navigate === "function") client.navigate(client.url).catch(() => {});
        }
      }
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (!request || request.method !== "GET") return;
  if (request.headers && request.headers.has("authorization")) return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (url.origin !== self.location.origin) return;
  if (isNeverCachePath(url.pathname)) return;

  // 1. Navigation requests: network-first, falling back to the cached app shell when offline.
  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const res = await fetch(request);
          if (isHtmlResponse(res)) {
            const copy = res.clone();
            event.waitUntil(self.caches.open(SHELL_CACHE).then((cache) => cacheShellAndAssets(cache, copy)).catch(() => {}));
          }
          return res;
        } catch (err) {
          const cache = await self.caches.open(SHELL_CACHE);
          const cached = await cache.match(SHELL_URL, { ignoreVary: true });
          if (cached) return cached;
          throw err;
        }
      })(),
    );
    return;
  }

  // 2. Immutable hashed build assets (/assets/*): cache-first.
  if (isImmutableAssetPath(url.pathname)) {
    const assetKey = `${url.pathname}${url.search}`;
    event.respondWith(
      (async () => {
        const cache = await self.caches.open(SHELL_CACHE);
        const cached = await cache.match(assetKey, { ignoreVary: true });
        if (cached) return cached;
        const res = await fetch(request);
        if (isCacheableAsset(res)) {
          const copy = res.clone();
          event.waitUntil(cache.put(assetKey, copy).catch(() => {}));
        }
        return res;
      })(),
    );
    return;
  }

  // 3. Manifest & icons: stale-while-revalidate.
  if (isShellMetaPath(url.pathname)) {
    const metaKey = `${url.pathname}${url.search}`;
    event.respondWith(
      (async () => {
        const cache = await self.caches.open(SHELL_CACHE);
        const cached = await cache.match(metaKey, { ignoreVary: true });
        const networkPromise = fetch(request)
          .then(async (res) => {
            if (isCacheableResponse(res)) {
              await cache.put(metaKey, res.clone());
            }
            return res;
          })
          .catch(() => null);
        if (cached) {
          if (typeof event.waitUntil === "function") event.waitUntil(networkPromise);
          return cached;
        }
        const net = await networkPromise;
        if (net) return net;
        return new Response("", { status: 503 });
      })(),
    );
  }
});

// ── Web Push helpers ──

/** Plain words for one line, as the app's inbox makes them (src/services/inbox.ts plainLine). */
function plainText(value, max) {
  if (typeof value !== "string") return "";
  const cleaned = value
    .replace(/[\p{Cf}\p{Cs}]/gu, "")
    .replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ")
    .trim();
  if (!cleaned) return "";
  const chars = Array.from(cleaned);
  return chars.length <= max ? cleaned : `${chars.slice(0, max - 1).join("")}…`;
}

/** Who a v2 push says it is from. The hub names it (its own "You" and "An app" stand); one calling itself Parachute is
 *  said to, as in the inbox (src/services/inbox.ts sourceLabel). */
function senderName(from) {
  const name = from && typeof from === "object" ? plainText(from.name, 64) : "";
  const squashed = name.normalize("NFKC").toLowerCase().replace(/[^a-z0-9]/g, "");
  return squashed.startsWith("parachute") ? `an app calling itself "${name}"` : name;
}

/** Validate a notification target URL: strictly same-origin http(s) path; never opens arbitrary external URLs. */
function safeTargetPath(raw, origin) {
  if (typeof raw !== "string") return "/";
  const trimmed = raw.trim();
  if (!trimmed || /[\u0000-\u001f\u007f\\]/.test(trimmed)) return "/";
  if (trimmed.startsWith("//")) return "/";
  let base;
  try {
    base = new URL(origin);
  } catch {
    return "/";
  }
  if (base.protocol !== "https:" && base.protocol !== "http:") return "/";
  let parsed;
  try {
    parsed = new URL(trimmed, base);
  } catch {
    return "/";
  }
  if (parsed.origin !== base.origin) return "/";
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "/";
  return `${parsed.pathname}${parsed.search}${parsed.hash}` || "/";
}

async function readStoredDetail() {
  try {
    const cache = await self.caches.open(SHELL_CACHE);
    const res = await cache.match(DETAIL_KEY);
    if (!res) return null;
    const text = (await res.text()).trim();
    return text === "none" || text === "sender" || text === "preview" ? text : null;
  } catch {
    return null;
  }
}

async function writeStoredDetail(detail) {
  if (detail !== "none" && detail !== "sender" && detail !== "preview") return;
  try {
    const cache = await self.caches.open(SHELL_CACHE);
    await cache.put(DETAIL_KEY, new Response(detail, { headers: { "content-type": "text/plain" } }));
  } catch {
    // ignore storage errors
  }
}

function capDeclarativeBody(body, localDetail) {
  if (localDetail === "none") return "Something new";
  // its lines (the title, then the words) stay lines; each is plain
  const lines = (typeof body === "string" ? body : "").split(/\r?\n/).map((line) => plainText(line, 280)).filter(Boolean);
  if (localDetail === "sender") return lines[0];
  const clean = Array.from(lines.join("\n"));
  return (clean.length <= 280 ? clean.join("") : `${clean.slice(0, 279).join("")}…`) || undefined;
}

async function closeMatchingNotifications(matchFn) {
  if (!self.registration || typeof self.registration.getNotifications !== "function") return;
  try {
    const list = await self.registration.getNotifications();
    for (const n of list) {
      if (matchFn(n)) n.close();
    }
  } catch {
    // ignore
  }
}

async function updateAppBadge(badge) {
  if (typeof badge !== "number" || !Number.isSafeInteger(badge) || badge < 0) return;
  try {
    if (badge === 0 && self.navigator && typeof self.navigator.clearAppBadge === "function") {
      await self.navigator.clearAppBadge();
    } else if (self.navigator && typeof self.navigator.setAppBadge === "function") {
      await self.navigator.setAppBadge(badge);
    }
  } catch {
    // badge API optional
  }
}

async function notifyWindowClients(msg) {
  if (!self.clients || typeof self.clients.matchAll !== "function") return;
  try {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const w of wins) {
      try {
        w.postMessage(msg);
      } catch {
        // ignore closed client
      }
    }
  } catch {
    // ignore
  }
}

function parsePushData(event) {
  if (!event || !event.data) return { json: null, text: "" };
  try {
    return { json: event.data.json(), text: "" };
  } catch {
    try {
      return { json: null, text: event.data.text() || "" };
    } catch {
      return { json: null, text: "" };
    }
  }
}

self.addEventListener("push", (event) => {
  event.waitUntil(
    (async () => {
      const origin = self.location.origin;
      // nothing kept (site data cleared): the app's own default, never more
      const localDetail = (await readStoredDetail()) || "sender";
      const { json, text } = parsePushData(event);

      let title = "Parachute";
      let body = "Something new";
      let tag;
      let silent = false;
      let target = "/";
      let badge;
      let shouldShow = true;

      if (json && typeof json === "object" && !Array.isArray(json)) {
        if (json.web_push === 8030 && json.notification && typeof json.notification === "object") {
          // Format A: Declarative Web Push JSON (packages/push/src/shape.ts shapeWebPush)
          const n = json.notification;
          title = localDetail === "none" ? "Parachute" : (plainText(n.title, 80) || "Parachute");
          body = capDeclarativeBody(n.body, localDetail);
          tag = typeof n.tag === "string" && n.tag.length > 0 && n.tag.length <= 128 ? n.tag : undefined;
          silent = Boolean(n.silent);
          target = safeTargetPath(n.navigate, origin);
          badge = json.app_badge;
        } else if (json.v === 2 && typeof json.kind === "string") {
          // Format B: Parachute Push v2 envelope (packages/push/src/shape.ts shape)
          badge = json.badge;
          const subject = typeof json.subject === "string" ? json.subject : "";
          const thread = typeof json.thread === "string" ? json.thread : "";

          if (json.kind === "read") {
            shouldShow = false;
            const exact = subject && thread ? `${subject}/${thread}` : null;
            const prefix = subject ? `${subject}/` : null;
            await closeMatchingNotifications((n) => (exact ? n.tag === exact : prefix ? String(n.tag || "").startsWith(prefix) : false));
          } else if (json.kind === "signal") {
            tag = subject ? `signal:${subject}:${typeof json.signal === "string" ? json.signal : ""}` : undefined;
            if (json.count === 0) {
              shouldShow = false;
              if (tag) await closeMatchingNotifications((n) => n.tag === tag);
            } else {
              const fromName = senderName(json.from);
              title = localDetail === "none" ? "Parachute" : (fromName || "Parachute");
              body = typeof json.count === "number" ? `${json.count} new` : "Something new";
            }
          } else if (json.kind === "test") {
            const fromName = senderName(json.from);
            title = localDetail === "none" ? "Parachute" : (fromName || "Parachute");
            body = "Test notification";
            tag = `test:${typeof json.id === "string" ? json.id : "test"}`;
          } else {
            const fromObj = json.from && typeof json.from === "object" ? json.from : null;
            const fromName = senderName(fromObj);
            const fromVault = fromObj ? plainText(fromObj.vault, 64) : "";
            const frame = fromName ? (fromVault ? `${fromName} · ${fromVault}` : fromName) : "Parachute";
            const effectiveDetail = localDetail;
            if (effectiveDetail === "none") {
              title = "Parachute";
              body = "Something new";
            } else if (effectiveDetail === "sender") {
              title = frame;
              body = plainText(json.title, 80) || "Something new";
            } else {
              title = frame;
              body = [plainText(json.title, 80), plainText(json.body, 200)].filter(Boolean).join("\n") || "Something new";
            }
            tag = subject && thread ? `${subject}/${thread}` : undefined;
            const rawTarget = json.navigate || json.url || (typeof json.at === "string" && json.at.startsWith("/") ? json.at : "/");
            target = safeTargetPath(rawTarget, origin);
          }
        } else {
          // Unrecognized JSON object: show calm generic notification
          title = "Parachute";
          body = "Something new";
        }
      } else if (text) {
        title = "Parachute";
        body = localDetail === "none" ? "Something new" : (plainText(text, 200) || "Something new");
      }

      if (badge !== undefined) {
        await updateAppBadge(badge);
      }

      if (shouldShow) {
        const opts = { data: { url: target } };
        if (body) opts.body = body;
        if (tag) opts.tag = tag;
        if (silent) opts.silent = true;
        await self.registration.showNotification(title, opts);
      }

      await notifyWindowClients({ type: "PUSH_RECEIVED", at: Math.floor(Date.now() / 1000), tag: tag || null });
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification && event.notification.data ? event.notification.data : {};
  const targetPath = safeTargetPath(data.url ?? data.navigate, self.location.origin);
  const targetUrl = new URL(targetPath, self.location.origin).href;

  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      // the app's own tabs only: a host page on this origin (its console, a sign-in) can't go there
      const sameOrigin = wins.filter((w) => {
        try {
          const u = new URL(w.url);
          return u.origin === self.location.origin && isAppPage(u.pathname);
        } catch {
          return false;
        }
      });
      const chosen = sameOrigin.find((w) => w.focused) || sameOrigin.find((w) => w.visibilityState === "visible") || sameOrigin[0];
      if (chosen) {
        // the open app goes there itself (src/services/swRegister.ts): a page load would lose what is being typed or recorded
        if (chosen.url !== targetUrl) {
          try {
            chosen.postMessage({ type: "OPEN", path: targetPath });
          } catch {
            // a closed client: focus below still brings the window forward
          }
        }
        if (typeof chosen.focus === "function") {
          await chosen.focus().catch(() => null);
        }
        return;
      }
      if (typeof self.clients.openWindow === "function") {
        await self.clients.openWindow(targetUrl);
      }
    })(),
  );
});

self.addEventListener("message", (event) => {
  const msg = event && event.data;
  if (!msg || typeof msg !== "object") return;
  if (msg.type === "SKIP_WAITING") {
    self.skipWaiting();
    return;
  }
  if (msg.type === "SET_DETAIL") {
    const task = writeStoredDetail(msg.detail);
    if (typeof event.waitUntil === "function") event.waitUntil(task);
    return;
  }
  if (msg.type === "WARM_ASSETS" && Array.isArray(msg.urls)) {
    const urls = msg.urls.filter((u) => typeof u === "string").slice(0, 40);
    if (!urls.length) return;
    const task = self.caches.open(SHELL_CACHE).then((cache) => warmUrls(cache, urls)).catch(() => {});
    if (typeof event.waitUntil === "function") event.waitUntil(task);
  }
});
