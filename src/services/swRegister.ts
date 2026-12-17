// Web-only Service Worker registration (T-668 Phase 3.2 + T-685 F-06):
// Registers `/sw.js` only in a real browser (never inside Tauri native webviews), never blocking startup,
// and safely skips Vite dev mode where unbundled modules and HMR are served.
import { inShell } from "../vault/oauth";

export const SW_URL = "/sw.js";

export type SwRegisterOptions = {
  /** Override dev-mode skip (used in tests or explicit registration). */
  force?: boolean;
  /** Injectable environment for unit testing. */
  env?: {
    inShell?: () => boolean;
    isDev?: boolean;
    isSecureContext?: boolean;
    serviceWorker?: Pick<ServiceWorkerContainer, "register" | "getRegistration" | "ready">;
    origin?: string;
    loadedAssets?: () => string[];
  };
};

let inflight: Promise<ServiceWorkerRegistration | null> | null = null;

/** Collect same-origin `/assets/*` URLs already loaded before the SW controlled the page, so first-visit offline reload has them. */
function loadedSameOriginAssets(origin: string): string[] {
  try {
    if (typeof performance === "undefined" || typeof performance.getEntriesByType !== "function") return [];
    const entries = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
    const out = new Set<string>();
    for (const e of entries) {
      if (!e?.name) continue;
      try {
        const u = new URL(e.name, origin);
        if (u.origin === origin && u.pathname.startsWith("/assets/")) {
          out.add(`${u.pathname}${u.search}`);
        }
      } catch { /* ignore invalid entry */ }
    }
    return [...out].slice(0, 40);
  } catch {
    return [];
  }
}

/** Whether this environment should register `/sw.js`. Pure check for callers and tests. */
export function canRegisterServiceWorker(opts: SwRegisterOptions = {}): boolean {
  const shell = opts.env?.inShell ?? inShell;
  if (shell()) return false;
  const isDev = opts.env?.isDev ?? Boolean(import.meta.env?.DEV);
  if (isDev && !opts.force) return false;
  const secure = opts.env?.isSecureContext ?? (typeof window !== "undefined" ? window.isSecureContext !== false : false);
  if (!secure) return false;
  const sw = opts.env?.serviceWorker ?? (typeof navigator !== "undefined" ? navigator.serviceWorker : undefined);
  return Boolean(sw && typeof sw.register === "function");
}

/** Post a message to the active/waiting/installing worker of a registration (best effort). */
export function postToServiceWorker(reg: ServiceWorkerRegistration | null | undefined, msg: unknown): boolean {
  const target = reg?.active ?? reg?.waiting ?? reg?.installing;
  if (!target || typeof target.postMessage !== "function") return false;
  try {
    target.postMessage(msg);
    return true;
  } catch {
    return false;
  }
}

/** A notification tap with the app open (public/sw.js `notificationclick`): go there in the app, not by a page load
 *  that would lose what is being typed or recorded. The entry is written as react-router writes its own (`idx` one on,
 *  a new `key`) and the router told by a popstate, so Back returns to where the person was. (This sits here, not with
 *  the router in shell/App.tsx, because that file was closed to this change; it can move there.) */
export function openFromNotification(path: string, w: Window = window): void {
  if (!path.startsWith("/") || path.startsWith("//")) return;
  const here = `${w.location.pathname}${w.location.search}${w.location.hash}`;
  if (here === path) return;
  const idx = ((w.history.state as { idx?: number } | null)?.idx ?? 0) + 1;
  w.history.pushState({ usr: null, key: Math.random().toString(36).slice(2, 10), idx }, "", path);
  w.dispatchEvent(new PopStateEvent("popstate", { state: w.history.state }));
}

let openWired = false;
function wireOpen(sw: Pick<ServiceWorkerContainer, "addEventListener"> | undefined) {
  if (openWired || !sw || typeof sw.addEventListener !== "function") return;
  openWired = true;
  sw.addEventListener("message", (event: MessageEvent) => {
    const d = event.data as { type?: unknown; path?: unknown; at?: unknown } | null;
    if (d?.type === "OPEN" && typeof d.path === "string") openFromNotification(d.path);
    // (webPush.ts loads on its own: this runs at every start, notifications on or not)
    if (d?.type === "PUSH_RECEIVED") void import("./webPush").then((w) => w.notePushHeard(d.at)).catch(() => {});
  });
}

/** Register `/sw.js` in a real browser without blocking startup. Resolves to the registration or null. */
export function registerServiceWorker(opts: SwRegisterOptions = {}): Promise<ServiceWorkerRegistration | null> {
  if (!canRegisterServiceWorker(opts)) return Promise.resolve(null);
  const sw = opts.env?.serviceWorker ?? navigator.serviceWorker;
  const origin = opts.env?.origin ?? (typeof window !== "undefined" ? window.location.origin : "");
  const getAssets = opts.env?.loadedAssets ?? (() => (origin ? loadedSameOriginAssets(origin) : []));

  const run = async (): Promise<ServiceWorkerRegistration | null> => {
    if (!opts.env) wireOpen(sw as unknown as ServiceWorkerContainer);
    try {
      const reg = await sw.register(SW_URL, { scope: "/" });
      // Warm any already-loaded /assets/* chunks once a worker is available so immediate offline reload works.
      const warm = () => {
        const urls = getAssets();
        if (urls.length) postToServiceWorker(reg, { type: "WARM_ASSETS", urls });
      };
      if (reg.active) {
        warm();
      } else if (sw.ready) {
        void sw.ready.then((readyReg) => {
          const urls = getAssets();
          if (urls.length) postToServiceWorker(readyReg, { type: "WARM_ASSETS", urls });
        }).catch(() => {});
      }
      return reg;
    } catch {
      return null;
    }
  };

  // Memoize only for the default (non-injected) singleton path
  if (!opts.env) {
    // a registration that failed (offline at the start) is tried again by the next call
    inflight ??= run().then((reg) => { if (!reg) inflight = null; return reg; });
    return inflight;
  }
  return run();
}

/** Get the active/ready ServiceWorkerRegistration in a browser, registering `/sw.js` if needed (e.g. for Web Push). */
export async function ensureServiceWorker(opts: SwRegisterOptions = {}): Promise<ServiceWorkerRegistration | null> {
  const shell = opts.env?.inShell ?? inShell;
  if (shell()) return null;
  const secure = opts.env?.isSecureContext ?? (typeof window !== "undefined" ? window.isSecureContext !== false : false);
  if (!secure) return null;
  const sw = opts.env?.serviceWorker ?? (typeof navigator !== "undefined" ? navigator.serviceWorker : undefined);
  if (!sw || typeof sw.register !== "function") return null;
  if (!opts.env) wireOpen(sw as unknown as ServiceWorkerContainer);
  try {
    const existing = typeof sw.getRegistration === "function" ? await sw.getRegistration("/") : undefined;
    const reg = existing ?? await registerServiceWorker({ ...opts, force: true });
    if (!reg) return null;
    // PushManager.subscribe needs an active worker: wait for the one installing (it keeps the shell first)
    const coming = reg.installing ?? reg.waiting;
    if (!reg.active && coming) {
      await new Promise<void>((done) => {
        const check = () => { if (coming.state === "activated" || coming.state === "redundant") { coming.removeEventListener("statechange", check); done(); } };
        coming.addEventListener("statechange", check);
        check();
      });
    }
    return reg;
  } catch {
    return null;
  }
}

/** The registration already made, if any: never registers one (dev mode stays without a worker). */
export async function existingServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (inShell() || typeof navigator === "undefined" || !navigator.serviceWorker?.getRegistration) return null;
  wireOpen(navigator.serviceWorker);
  try { return (await navigator.serviceWorker.getRegistration("/")) ?? null; } catch { return null; }
}

/** Reset cached singleton promise (tests only). */
export function _resetSwRegisterForTests() {
  inflight = null;
}
