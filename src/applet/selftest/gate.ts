// The gate for sealed applets (copied from the Uni app's src/interface/selftest/gate.ts). A platform is allowed only by
// a stored sandbox self-test pass for this platform AND this app version AND webview user agent AND webview runtime.
// Here the test runs by itself (selftest/run.ts), at first launch and after every update; Settings shows the result.
// A failed re-run clears the pass; a webview upgrade forces a re-test because the pass is also keyed on the
// webview runtime (`webview_runtime`: wry/Tauri versions, and on macOS, where the user agent is frozen, WebKit's).
import { proxyOnly } from "../sandboxTransport";

export const LIVE_AREA_PLATFORMS: readonly string[] = [];
export const SELFTEST_KEY = "parachute.applets.selftest.v1";

/** `sealed`: every check passed. `approved-code`: only the WebRTC checks failed (every other check passed with
 *  positive evidence), so only code the user has approved runs. A result with any other failure is never stored. */
export type GateMode = "sealed" | "approved-code";
/** Result of this window's in-memory sandbox proxy self-test lane: a passing mode, or `"failed"`. Never persisted. */
export type ProxyResult = GateMode | "failed";
export const GATE_RANK: Record<GateMode | "closed", number> = { closed: 0, "approved-code": 1, sealed: 2 };
/** Session-only ceiling: it may close or narrow the stored gate, never open it or bypass `gateMode` checks. */
export const capGate = (stored: GateMode | "closed", cap: GateMode | "closed" | null | undefined): GateMode | "closed" =>
  cap != null && GATE_RANK[cap] < GATE_RANK[stored] ? cap : stored;
/** `runtime` is the wry and Tauri versions the pass was earned on; a dependency bump changes it and forces a re-run. */
export type SelfTestPass = { platform: string; passedAt: string; appVersion: string; userAgent: string; mode: GateMode; runtime?: string };
export const MODE_LABEL: Record<GateMode, string> = { sealed: "Sealed", "approved-code": "Approved code only (WebRTC present)" };

/** Did this window's proxy verdict pass well enough for the current gate mode?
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
    const { platform, passedAt, appVersion, userAgent, mode = "sealed", runtime } = v as Record<string, unknown>;
    return typeof platform === "string" && typeof passedAt === "string" && typeof appVersion === "string" && typeof userAgent === "string" && platform && appVersion && userAgent && (mode === "sealed" || mode === "approved-code")
      ? { platform, passedAt, appVersion, userAgent, mode, ...(typeof runtime === "string" && runtime ? { runtime } : {}) } : null;
  } catch { return null; }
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

/** Live in-memory facts from `selftest/run.tsx` so frame hosts (`frame.tsx`, `Embeds.tsx`) can check this window's
 *  proxy verdict without importing `run.tsx` (which imports `ProbeFrame` -> `frame.tsx`). Absent facts are no pass. Proxy verdicts are never persisted or shared across windows, and only the self-test sets them. */
export type ProxyRunFacts = { platform: string; version: string | null; runtime: string | null; gateCap: GateMode | "closed" | null; proxyCap: "failed" | null; running: boolean; proxyRunning?: boolean; proxyMode: ProxyResult | null; /** The sandbox origin never answered this run. */ unanswered?: boolean };
let proxyFacts: ProxyRunFacts | null = null;
export function setProxyRunFacts(facts: ProxyRunFacts | null): void {
  proxyFacts = facts;
  factListeners.forEach((f) => f());
}
const factListeners = new Set<() => void>();
export const subscribeProxyRun = (cb: () => void) => { factListeners.add(cb); return () => { factListeners.delete(cb); }; };

/** Why a frame isn't drawn on a web build told of a sandbox origin (`proxyOnly`): the self-test is still to pass, or it
 *  failed, or the origin didn't answer. */
export type FrameOff = "waiting" | "failed" | "unanswered";
/** May a frame start there now? This window's self-test through the proxy decides, and nothing kept from before. */
export function proxyOnlyNow(): "open" | FrameOff {
  const f = proxyFacts;
  if (!f || f.running || !f.proxyMode) return "waiting";
  if (f.proxyMode !== "failed") return "open";
  return f.unanswered ? "unanswered" : "failed";
}
/** What a screen says after "off on this device:" when the sandbox origin didn't answer. */
export const UNANSWERED = "the address they run on didn't answer";
/** Whether real applet hosts in this window may run through the sandbox proxy right now (false falls back to srcdoc,
 *  except where there is none to fall back to, `proxyOnly`). */
export function proxyAllowedNow(): boolean {
  if (proxyOnly()) return proxyOnlyNow() === "open";
  const f = proxyFacts;
  if (!f || !f.version || !f.runtime || f.running || f.proxyRunning) return false;
  const stored = parseSelfTest(readSelfTestRaw());
  const mode = capGate(gateMode(f.platform, f.version, stored, currentUserAgent(), undefined, f.runtime), f.gateCap);
  if (mode === "closed" || f.proxyCap === "failed") return false;
  return proxyPassedFor(mode, f.proxyMode);
}
