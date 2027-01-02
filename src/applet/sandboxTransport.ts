// The sandbox proxy (docs/design/APPLET-ORIGIN.md, Option C): a frame's document goes over postMessage to
// sandbox/sandbox.html on an origin of its own, and runs in the proxy's own srcdoc frame there, so it never inherits the
// app page's policy. In the shell the proxy is served on loopback (src-tauri/src/sandbox_server.rs), and the page's
// frame-src names that one origin (lib.rs `start_sandbox`); under `tauri dev` Vite's dev server serves it, and the shell says
// where (`dev_sandbox_origin`). On the web the build names it (vite.config.ts,
// PARACHUTE_SANDBOX_ORIGIN; docs/HOSTING.md), and there a frame runs through it or not at all. Where there is none (a web
// build not told of one, tests) a frame keeps its srcdoc. What crosses: `{ px: "load", srcdoc, token, scheme? }`, `{ px: "scheme", scheme }`, and
// `{ px: "msg", data }` to the proxy; `{ px: "ack", token }` (sent before the inner document loads),
// `{ px: "load", token }`, `{ px: "msg", token, data }` (the document's own, always wrapped) and
// `{ px: "violation", token }` back.
import { useEffect, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { inShell } from "../vault/oauth";
import { parseSandboxOrigin } from "./sandboxOrigin";
import type { FrameReport } from "./report";

/** What sandbox.js takes as the shell's origin (its ORIGIN_RE): it posts to that origin alone. */
const SHELL_ORIGIN = /^(?:https?:\/\/[^/\s?#@]+|tauri:\/\/localhost)$/;
/** What the shell's server is at (sandbox_server.rs binds 127.0.0.1 only). */
const LOOPBACK = /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/;
/** How long the self-test probe waits for the proxy to answer before treating it as unreachable (or failing the stage),
 *  and how long a real host waits for `sandbox_origin` discovery before falling back to srcdoc. Real hosts use
 *  `HOST_PROXY_TIMEOUT_MS` (`frame.tsx`) for the `px:ack` handshake timeout. */
export const PROXY_ANSWER_MS = 5_000;
/** The same wait on a web build told of a sandbox origin: it is over the network there, and without an answer nothing runs. */
export const WEB_PROXY_ANSWER_MS = 10_000;
/** Color schemes accepted by sandbox.js for matching embed transparency across light/dark themes. */
export type ProxyScheme = "light" | "dark";

// Test seam, compiled in only when the build sets VITE_APPLET_TESTHOOKS=1 (the proxy's own Playwright build,
// playwright.sandbox.config.ts): the proxy's origin a browser test serves sandbox/ on, as the shell would give it.
const TEST_HOOKS = import.meta.env.VITE_APPLET_TESTHOOKS === "1";
const hooked = (): unknown => (TEST_HOOKS ? (window as unknown as { __appletTest?: { sandboxOrigin?: unknown } }).__appletTest?.sandboxOrigin : undefined);

/** What the app took from a frame's document: the proxy has it, a navigation of it was refused, or its report of its run
 *  (report.ts), each after the app's own checks (frame.tsx `useSealedFrame`). */
export type Took = "ack" | "refused" | FrameReport;
// Smoke seam, compiled in only by scripts/sandbox-smoke.vite.ts: the smoke check hears what the app took, and judges by that.
const SMOKE = import.meta.env.VITE_APPLET_SMOKE === "1";
export const tellSmoke = (frame: HTMLIFrameElement | null, took: Took) => {
  if (SMOKE && frame) (window as unknown as { __appletSmoke?: (frame: HTMLIFrameElement, took: Took) => void }).__appletSmoke?.(frame, took);
};

/** The page's own origin as the proxy must name it, or null when it can't be named (an opaque page): no proxy then. */
export function shellOrigin(): string | null {
  const o = typeof location === "undefined" ? "" : location.origin;
  return SHELL_ORIGIN.test(o) ? o : null;
}

const usable = (o: unknown): string | null => (typeof o === "string" && LOOPBACK.test(o) && shellOrigin() ? o : null);
/** Is this a web build told of a sandbox origin? Its page may frame that origin, so no frame here is ever srcdoc (one could
 *  go there with what it read): each waits for this window's self-test through the proxy, and is off without a pass. */
export const proxyOnly = (): boolean => !inShell() && __SANDBOX_ORIGIN__ !== null;
/** How long a self-test stage waits for the proxy's answer here. */
export const proxyAnswerMs = () => (proxyOnly() ? WEB_PROXY_ANSWER_MS : PROXY_ANSWER_MS);
/** The longest a self-test stage through the proxy may take, on its own clock (ProbeFrame.tsx); the whole run's bound is
 *  made of these (run.tsx). The main one: the answer, then every check's own timeout in `PROBE_HTML`, one after
 *  another (22.5 s) and some over. A navigation one: the answer, then its 2 s wait and a second over. */
export const proxyStageMaxMs = (nav: boolean) => proxyAnswerMs() + (nav ? 3_000 : 25_000);
/** The web build's own, if this page isn't on it: a proxy on the app's origin would be no origin of its own. Null in the
 *  shell, which has its own (`sandboxOrigin`). */
export const webSandboxOrigin = (): string | null => {
  if (inShell()) return null;
  const o = parseSandboxOrigin(__SANDBOX_ORIGIN__);
  return o && shellOrigin() && o !== shellOrigin() ? o : null;
};

// undefined: not known yet (the shell is being asked)
let known: string | null | undefined;
let answeredBefore = false;
let asking: Promise<string | null> | null = null;
const listeners = new Set<() => void>();

/** Note that the proxy answered at least once in this session: later silence is a failure, not an unreachable proxy. */
export function markProxyAnswered() {
  answeredBefore = true;
}
/** Has the proxy already proven it is reachable and answering in this session? */
export const hasProxyAnswered = () => answeredBefore;

/** The proxy's origin now: null where there is none, undefined while the shell is being asked. */
function current(): string | null | undefined {
  if (known !== undefined) return known;
  const h = hooked();
  if (h !== undefined) return (known = usable(h));
  if (!inShell()) return (known = webSandboxOrigin());
  return undefined;
}

/** The proxy's origin, or null: the web build names none, the shell has none, or it didn't answer. */
export function sandboxOrigin(): Promise<string | null> {
  const now = current();
  if (now !== undefined) return Promise.resolve(now);
  asking ??= invoke<string | null>("sandbox_origin").catch(() => null).then((o) => {
    known = usable(o);
    listeners.forEach((f) => f());
    return known;
  });
  return asking;
}

const subscribe = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };

/** The proxy's origin, live: undefined until the shell answers (at once outside it), then the origin or null. */
export function useSandboxOrigin(): string | null | undefined {
  const origin = useSyncExternalStore(subscribe, current, current);
  useEffect(() => { if (origin === undefined) void sandboxOrigin(); }, [origin]);
  return origin;
}

/** The proxy never answered the self-test's probe (a webview that won't frame loopback, a listener that died): there is
 *  none from here on, until the app starts again. Ignored once the proxy has already answered in this session (real
 *  hosts only fall back locally on their own mount). */
export function proxyUnreachable() {
  if (known === null || answeredBefore) return;
  console.warn("sandbox proxy: no answer from it; frames stay srcdoc");
  known = null;
  listeners.forEach((f) => f());
}

/** The proxy's page for a frame's `src`. */
export const proxySrc = (origin: string) => `${origin}/sandbox.html?shell=${encodeURIComponent(shellOrigin() ?? "")}`;

/** What the proxy in a frame said. */
export type ProxyNote =
  | { px: "msg"; data: unknown }
  | { px: "ack"; token: string }
  | { px: "load"; token: string }
  | { px: "violation"; directive: string; blockedURI: string };

/** What the proxy in `frame` said for the live `token`, or null when the message isn't from it. The document in it
 *  speaks only wrapped (`msg`): `ack`, `load`, and `violation` are the proxy's own (sandbox.js reads the inner frame's
 *  window for that, and emits `ack` before assigning srcdoc). The outer iframe uses sandbox="allow-scripts" (opaque
 *  origin), so its messages arrive with origin "null". */
export function fromProxy(e: MessageEvent, frame: HTMLIFrameElement | null, token: string | null): ProxyNote | null {
  if (!token || e.source === null || !frame || e.source !== frame.contentWindow) return null;
  if (e.origin !== "null") return null;
  const d = e.data as Record<string, unknown> | null;
  if (!d || typeof d !== "object" || Array.isArray(d)) return null;
  if (d.token !== token) return null;
  if (d.px === "msg") return Object.prototype.hasOwnProperty.call(d, "data") ? { px: "msg", data: d.data } : null;
  if (d.px === "ack") return { px: "ack", token };
  if (d.px === "load") return { px: "load", token };
  if (d.px === "violation") return { px: "violation", directive: String(d.directive ?? ""), blockedURI: String(d.blockedURI ?? "") };
  return null;
}

// targetOrigin must be "*": the proxy's frame is sandboxed, so its origin is opaque (Open experiments #2)
/** A message for the document in the proxy. */
export const toProxy = (frame: HTMLIFrameElement | null, data: unknown) => frame?.contentWindow?.postMessage({ px: "msg", data }, "*");
/** Tell the proxy page the shell's current light/dark color scheme so transparent embeds stay transparent. */
export const setProxyScheme = (frame: HTMLIFrameElement | null, scheme: ProxyScheme) => frame?.contentWindow?.postMessage({ px: "scheme", scheme }, "*");
/** A document for the proxy to load once in its frame; its `load`, `msg`, and `violation` come back with `token`. */
export const loadInProxy = (frame: HTMLIFrameElement | null, srcdoc: string, token: string, scheme?: ProxyScheme) =>
  frame?.contentWindow?.postMessage(scheme === "light" || scheme === "dark" ? { px: "load", srcdoc, token, scheme } : { px: "load", srcdoc, token }, "*");
