// The gate for sealed applets (copied from the Uni app's src/interface/selftest/gate.ts). A platform is allowed only by
// a stored sandbox self-test pass for this platform AND this app version AND webview user agent AND webview runtime.
// Here the test runs by itself (selftest/run.ts), at first launch and after every update; Settings shows the result.
// A failed re-run clears the pass; a webview upgrade forces a re-test because the pass is also keyed on the
// webview runtime (`webview_runtime`: wry/Tauri versions, and on macOS, where the user agent is frozen, WebKit's).
export const LIVE_AREA_PLATFORMS: readonly string[] = [];
export const SELFTEST_KEY = "parachute.applets.selftest.v1";

/** `sealed`: every check passed. `approved-code`: only the WebRTC checks failed (every other check passed with
 *  positive evidence), so only code the user has approved runs. A result with any other failure is never stored. */
export type GateMode = "sealed" | "approved-code";
/** Result of the sandbox proxy self-test lane: a passing mode, or `"failed"`. */
export type ProxyResult = GateMode | "failed";
export const GATE_RANK: Record<GateMode | "closed", number> = { closed: 0, "approved-code": 1, sealed: 2 };
/** Session-only ceiling: it may close or narrow the stored gate, never open it or bypass `gateMode` checks. */
export const capGate = (stored: GateMode | "closed", cap: GateMode | "closed" | null | undefined): GateMode | "closed" =>
  cap != null && GATE_RANK[cap] < GATE_RANK[stored] ? cap : stored;
const PROXY_RANK: Record<ProxyResult, number> = { failed: 0, "approved-code": 1, sealed: 2 };
const narrowProxy = (a: ProxyResult, b: ProxyResult | undefined): ProxyResult =>
  b !== undefined && PROXY_RANK[b] < PROXY_RANK[a] ? b : a;
/** `runtime` is the wry and Tauri versions the pass was earned on; a dependency bump changes it and forces a re-run.
 *  `proxy` is the sandbox proxy lane's result for that pass (absent when no proxy ran or on older stored passes).
 *  `failedAt` is the ISO timestamp when a proxy failure was recorded (used to merge cross-window results). */
export type SelfTestPass = { platform: string; passedAt: string; appVersion: string; userAgent: string; mode: GateMode; runtime?: string; proxy?: ProxyResult; failedAt?: string };
export const MODE_LABEL: Record<GateMode, string> = { sealed: "Sealed", "approved-code": "Approved code only (WebRTC present)" };

/** Did the sandbox proxy pass well enough for the current gate mode?
 *  A proxy that failed, never ran, or is weaker than the srcdoc gate returns false so hosts fall back to srcdoc. */
export function proxyPassedFor(mode: GateMode | "closed", proxy: ProxyResult | null | undefined): boolean {
  if (mode === "sealed") return proxy === "sealed";
  if (mode === "approved-code") return proxy === "sealed" || proxy === "approved-code";
  return false;
}

/** `android` is checked first: Android user agents also say Linux; `ios` before `mac`: an iPhone's says "like Mac OS X". */
export function platformName(ua: string): string {
  return /Android/i.test(ua) ? "android" : /iPhone|iPad/i.test(ua) ? "ios" : /Mac OS X|Macintosh/i.test(ua) ? "mac" : /Linux|X11/i.test(ua) ? "linux" : "other";
}

export function parseSelfTest(raw: string | null): SelfTestPass | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (!v || typeof v !== "object") return null;
    const { platform, passedAt, appVersion, userAgent, mode = "sealed", runtime, proxy, failedAt } = v as Record<string, unknown>;
    const proxyMode: ProxyResult | undefined = proxy === "sealed" || proxy === "approved-code" || proxy === "failed" ? proxy : undefined;
    const failedTime = proxyMode === "failed" && typeof failedAt === "string" && failedAt ? failedAt : undefined;
    return typeof platform === "string" && typeof passedAt === "string" && typeof appVersion === "string" && typeof userAgent === "string" && platform && appVersion && userAgent && (mode === "sealed" || mode === "approved-code")
      ? { platform, passedAt, appVersion, userAgent, mode, ...(typeof runtime === "string" && runtime ? { runtime } : {}), ...(proxyMode ? { proxy: proxyMode } : {}), ...(failedTime ? { failedAt: failedTime } : {}) } : null;
  } catch { return null; }
}

const parseTs = (iso: string | undefined): number | null => {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
};
const samePassEnv = (a: Pick<SelfTestPass, "platform" | "appVersion" | "userAgent" | "runtime">, b: Pick<SelfTestPass, "platform" | "appVersion" | "userAgent" | "runtime">) =>
  a.platform === b.platform && a.appVersion === b.appVersion && a.userAgent === b.userAgent && a.runtime === b.runtime;

/** Merge a full self-test pass into whatever is currently in storage. A failure recorded concurrently by another
 *  window (or newer than when this run started) is never overwritten by an older pass or missing proxy result. */
export function mergeFullPass(
  current: SelfTestPass | null,
  next: SelfTestPass,
  opts: { startedAt?: string; priorRaw?: string | null; currentRaw?: string | null } = {},
): SelfTestPass {
  if (!current || !samePassEnv(current, next)) return next;
  if (current.proxy === "failed") {
    const curFail = parseTs(current.failedAt) ?? parseTs(current.passedAt);
    if (next.proxy === "failed") {
      const nextFail = parseTs(next.failedAt) ?? parseTs(next.passedAt);
      if (curFail !== null && nextFail !== null && nextFail < curFail) {
        return { ...next, proxy: "failed", failedAt: current.failedAt ?? current.passedAt };
      }
      return next;
    }
    const startMs = parseTs(opts.startedAt ?? next.passedAt);
    const sameBaseline = opts.priorRaw !== undefined && opts.priorRaw === opts.currentRaw;
    if (
      (sameBaseline && (startMs === null || curFail === null || startMs >= curFail))
      || (!sameBaseline && startMs !== null && curFail !== null && startMs > curFail)
    ) {
      return next;
    }
    const curMs = parseTs(current.passedAt);
    const nextMs = parseTs(next.passedAt);
    if (curMs !== null && nextMs !== null && nextMs < curMs) return current;
    return { ...next, proxy: "failed", failedAt: current.failedAt ?? current.passedAt };
  }
  const curMs = parseTs(current.passedAt);
  const nextMs = parseTs(next.passedAt);
  if (curMs !== null && nextMs !== null && nextMs < curMs) return current;
  return next;
}

export type ProxyUpdate = {
  platform: string;
  appVersion: string;
  userAgent: string;
  runtime: string;
  mode?: GateMode;
  passedAt: string | null;
  proxy: ProxyResult;
  at: string;
};

/** Merge a proxy-only update into the current stored pass. Returns null when the update must not overwrite `current`:
 *  - a passing proxy result must match the original main pass (`mode` and `passedAt`) and never overwrites `"failed"`;
 *  - a failure compares `at` against the stored `failedAt`/`passedAt` so older failures never overwrite newer results. */
export function mergeProxyUpdate(current: SelfTestPass, update: ProxyUpdate): SelfTestPass | null {
  if (!samePassEnv(current, update)) return null;
  if (update.proxy === "failed") {
    const curTime = current.proxy === "failed" ? (parseTs(current.failedAt) ?? parseTs(current.passedAt)) : parseTs(current.passedAt);
    const inTime = parseTs(update.at);
    if (curTime !== null && inTime !== null) {
      if (inTime < curTime) return null;
      return { ...current, proxy: "failed", failedAt: update.at };
    }
    if (update.passedAt === null || update.passedAt === current.passedAt) {
      return { ...current, proxy: "failed", failedAt: update.at };
    }
    return null;
  }
  if (update.mode !== current.mode || update.passedAt === null || current.passedAt !== update.passedAt) return null;
  if (current.proxy === "failed") return null;
  if (current.proxy !== undefined) {
    return PROXY_RANK[update.proxy] < PROXY_RANK[current.proxy] ? { ...current, proxy: update.proxy } : null;
  }
  return { ...current, proxy: update.proxy };
}

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((f) => f());
/** Subscribe to stored-pass changes (this window and, via `storage`, other windows). */
export function subscribeSelfTest(cb: () => void): () => void {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => { if (!e.key || e.key === SELFTEST_KEY) cb(); };
  if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  return () => { listeners.delete(cb); if (typeof window !== "undefined") window.removeEventListener("storage", onStorage); };
}
/** The raw stored record (a string compares by value, so it is a stable snapshot). */
export function readSelfTestRaw(): string | null {
  try { return localStorage.getItem(SELFTEST_KEY); } catch { return null; }
}
export function readSelfTest(): SelfTestPass | null { return parseSelfTest(readSelfTestRaw()); }
export function storeSelfTest(pass: SelfTestPass): boolean {
  let ok = false;
  try { localStorage.setItem(SELFTEST_KEY, JSON.stringify(pass)); ok = true; } catch { /* storage unavailable: the gate stays closed */ }
  if (ok) notify();
  return ok;
}
export function clearSelfTest(): boolean {
  let ok = false;
  try { localStorage.removeItem(SELFTEST_KEY); ok = true; } catch { /* storage unavailable */ }
  if (ok) notify();
  return ok;
}

export const currentUserAgent = () => (typeof navigator === "undefined" ? "" : navigator.userAgent);

/**
 * `closed` unless the platform is proven in the constant (sealed), or a stored result matches this platform, app version, webview user agent
 * and, when `runtime` is passed, the wry/Tauri versions (`null` = host could not say, so closed; `undefined` = not checked).
 */
export function gateMode(platform: string, appVersion: string | null, stored: SelfTestPass | null = readSelfTest(), userAgent: string = currentUserAgent(), proven: readonly string[] = LIVE_AREA_PLATFORMS, runtime?: string | null): GateMode | "closed" {
  if (proven.includes(platform)) return "sealed";
  if (!stored || !appVersion || !userAgent || stored.platform !== platform || stored.appVersion !== appVersion || stored.userAgent !== userAgent) return "closed";
  if (runtime !== undefined && (!runtime || stored.runtime !== runtime)) return "closed";
  return stored.mode === "approved-code" ? "approved-code" : stored.mode === "sealed" ? "sealed" : "closed";
}

/** Allowed iff the gate is open in either mode. */
export function liveAreaApps(platform: string, appVersion: string | null, stored: SelfTestPass | null = readSelfTest(), userAgent: string = currentUserAgent(), proven: readonly string[] = LIVE_AREA_PLATFORMS, runtime?: string | null): boolean {
  return gateMode(platform, appVersion, stored, userAgent, proven, runtime) !== "closed";
}

export type RunDecision = "closed" | "ask" | "ask-updated" | "run";
/**
 * What the applet screen does with an applet, from the gate mode and the grant status. Changed code shows the card
 * again in both modes. In approved-code mode a grant made under a sealed pass asks again too.
 */
export function runDecision(mode: GateMode | "closed", status: "none" | "ok" | "updated", grantedUnder?: GateMode | null): RunDecision {
  if (mode !== "sealed" && mode !== "approved-code") return "closed";
  if (status === "none") return "ask";
  if (status === "updated") return "ask-updated";
  return mode === "approved-code" && grantedUnder !== "approved-code" ? "ask-updated" : "run";
}

/** Live facts from `selftest/run.tsx` so frame hosts (`frame.tsx`, `Embeds.tsx`) can check the proxy gate without
 *  importing `run.tsx` (which imports `ProbeFrame` -> `frame.tsx`). Absent facts fail closed to srcdoc. */
export type ProxyRunFacts = { platform: string; version: string | null; runtime: string | null; gateCap: GateMode | "closed" | null; proxyCap: "failed" | null; running: boolean; proxyRunning?: boolean; proxyMode: ProxyResult | null };
let proxyFacts: ProxyRunFacts | null = null;
let runtimeProxyFailed = false;
const proxyListeners = new Set<() => void>();
const proxyFailureListeners = new Set<() => void>();
export function setProxyRunFacts(facts: ProxyRunFacts | null): void {
  proxyFacts = facts;
  proxyListeners.forEach((f) => f());
}
export function subscribeProxy(cb: () => void): () => void {
  proxyListeners.add(cb);
  const off = subscribeSelfTest(cb);
  return () => { proxyListeners.delete(cb); off(); };
}
/** Subscribe to runtime proxy failures reported by real hosts (used by `run.tsx` to update Settings immediately). */
export function subscribeProxyFailure(cb: () => void): () => void {
  proxyFailureListeners.add(cb);
  return () => { proxyFailureListeners.delete(cb); };
}
/** Clear the session-level host proxy failure latch when a fresh self-test begins. */
export function clearProxyFailure(): void {
  runtimeProxyFailed = false;
}
/** Record a proxy failure observed by a real host handshake timeout: persists `proxy: "failed"` with `failedAt` when
 *  a matching pass is stored, and latches a session-level cap so subsequent mounts fall back to srcdoc even if storage
 *  cannot be written or the proxy previously answered in this session. */
export function recordProxyFailure(): void {
  const at = new Date().toISOString();
  const f = proxyFacts;
  if (f && f.version && f.runtime) {
    const current = readSelfTest();
    if (current) {
      const merged = mergeProxyUpdate(current, {
        platform: f.platform,
        appVersion: f.version,
        userAgent: currentUserAgent(),
        runtime: f.runtime,
        passedAt: null,
        proxy: "failed",
        at,
      });
      if (merged) storeSelfTest(merged);
    }
  }
  runtimeProxyFailed = true;
  proxyFailureListeners.forEach((cb) => cb());
  proxyListeners.forEach((cb) => cb());
}
/** Whether real applet hosts may run through the sandbox proxy right now (false falls back to srcdoc). */
export function proxyAllowedNow(): boolean {
  const f = proxyFacts;
  if (!f || !f.version || !f.runtime || f.running || f.proxyRunning) return false;
  const stored = parseSelfTest(readSelfTestRaw());
  const mode = capGate(gateMode(f.platform, f.version, stored, currentUserAgent(), undefined, f.runtime), f.gateCap);
  if (mode === "closed" || f.proxyCap === "failed" || runtimeProxyFailed) return false;
  const effective = f.proxyMode !== null ? narrowProxy(f.proxyMode, stored?.proxy) : stored?.proxy;
  return proxyPassedFor(mode, effective);
}
