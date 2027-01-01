// @vitest-environment jsdom
// Proxy routing, handshake timeout, fallback, violation stop, CSP meta, and RPC token-isolation tests for FrameHost and
// BarHost (src/shell/FrameHost.tsx).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ReactNode, useLayoutEffect } from "react";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import type { BarState } from "../bridge/protocol";
import type { GateMode, ProxyResult } from "../applet/selftest/gate";
import { proxySrc } from "../applet/sandboxTransport";
import { FRAME_DOC_CSP } from "./frameDoc";
import { saveVault, type VaultRecord } from "../vault/store";
import { dropAllKept } from "../vault/readCache";

const shell = vi.hoisted(() => ({ origin: null as string | null }));
const inShell = (on: boolean) => {
  if (on) (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  else delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
};
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn((cmd: string) => (cmd === "sandbox_origin" ? Promise.resolve(shell.origin) : Promise.resolve(null))),
}));
vi.mock("virtual:frame-kit", () => ({ default: { js: "", css: "" } }));

const PROXY = "http://127.0.0.1:43210";
const OUT = "http://127.0.0.1:59999";
const VERSION = "1.0.0-test";
const RUNTIME = "wry-test";
const BAR_STATE: BarState = {
  here: "/",
  layout: "strip",
  places: [
    { href: "/", name: "Notes", glyph: "✎", count: 0, current: true },
    { href: "/v/home/a/r1", name: "Recipes", glyph: "❀", count: 2, current: false },
  ],
};

type Posted = { msg: unknown; target: string };
function recordPosts(win: Window) {
  const seen: Posted[] = [];
  vi.spyOn(win, "postMessage").mockImplementation(((msg: unknown, target: string) => {
    seen.push({ msg, target });
  }) as typeof window.postMessage);
  return seen;
}
const lastLoad = (seen: Posted[]) =>
  seen.map((p) => p.msg as { px?: string; token?: string; srcdoc?: string; scheme?: string }).filter((m) => m.px === "load").at(-1);
const from = (source: Window, data: unknown, origin = "null") =>
  act(() => { window.dispatchEvent(new MessageEvent("message", { data, source, origin })); });

async function seedPass(mode: GateMode, proxy?: ProxyResult, opts: { proxyCap?: "failed" | null; running?: boolean; proxyRunning?: boolean } = {}) {
  const { platformName, setProxyRunFacts, storeSelfTest } = await import("../applet/selftest/gate");
  const platform = platformName(navigator.userAgent);
  storeSelfTest({
    platform,
    passedAt: new Date().toISOString(),
    appVersion: VERSION,
    userAgent: navigator.userAgent,
    mode,
    runtime: RUNTIME,
  });
  setProxyRunFacts({
    platform,
    version: VERSION,
    runtime: RUNTIME,
    gateCap: null,
    proxyCap: opts.proxyCap ?? null,
    running: opts.running ?? false,
    proxyRunning: opts.proxyRunning ?? false,
    proxyMode: proxy ?? null,
  });
}

async function mountFrameHost(opts: { js?: string; from?: "built-in" | "vault"; preview?: boolean; shown?: boolean; onFailed?: (why: string, persist: boolean) => void } = {}) {
  const mod = await import("./FrameHost");
  const onFailed = opts.onFailed ?? vi.fn();
  const view = render(
    <MemoryRouter initialEntries={["/"]}>
      <mod.default js={opts.js ?? "export default function Frame() { return null; }"} from={opts.from ?? "vault"} preview={opts.preview ?? false} shown={opts.shown ?? true} onFailed={onFailed} />
    </MemoryRouter>,
  );
  return { ...view, onFailed, mod };
}

async function mountBarHost(opts: { hash?: string; js?: string; state?: BarState; onFailed?: (why: string, persist: boolean) => void } = {}) {
  const mod = await import("./FrameHost");
  const onFailed = opts.onFailed ?? vi.fn();
  const view = render(
    <MemoryRouter initialEntries={["/"]}>
      <mod.BarHost hash={opts.hash ?? "tsx:bar1"} js={opts.js ?? "export function Bar() { return null; }"} imports={[]} state={opts.state ?? BAR_STATE} onFailed={onFailed} />
    </MemoryRouter>,
  );
  return { ...view, onFailed, mod };
}

async function waitForProxyIframe(container: HTMLElement, selector: string) {
  return waitFor(() => {
    const f = container.querySelector<HTMLIFrameElement>(selector);
    if (!f?.getAttribute("src")) throw new Error(`waiting for proxy src on ${selector}`);
    return f;
  });
}

async function proxyHandshake(frame: HTMLIFrameElement, opts: { sendLoad?: boolean; sendHello?: boolean } = {}) {
  const seen = recordPosts(frame.contentWindow!);
  act(() => { frame.dispatchEvent(new Event("load")); });
  const load = lastLoad(seen);
  if (!load?.token) throw new Error("expected px:load with token");
  await from(frame.contentWindow!, { px: "ack", token: load.token });
  if (opts.sendLoad !== false) await from(frame.contentWindow!, { px: "load", token: load.token });
  if (opts.sendHello !== false) await from(frame.contentWindow!, { px: "msg", token: load.token, data: { pf: 1, hello: 1 } });
  return { seen, load };
}

const seedVault = (): VaultRecord => saveVault({
  issuer: "https://hub.example",
  vault: "home",
  tokenEndpoint: "https://hub.example/oauth/token",
  clientId: "c",
  accessToken: "t",
  scope: "vault:home:read vault:home:write",
  addedAt: "2026-12-01T00:00:00Z",
});

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  dropAllKept();
  inShell(false);
  shell.origin = null;
  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
});
afterEach(() => {
  cleanup();
  dropAllKept();
  localStorage.clear();
  Reflect.deleteProperty(navigator, "userActivation");
  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
  vi.useRealTimers();
  vi.doUnmock("../applet/selftest/run");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("FrameHost and BarHost proxy selection and fallback", { timeout: 20_000 }, () => {
  it("loads FrameHost through the proxy with FRAME_DOC_CSP and exchanges events and RPC", async () => {
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed");
    seedVault();
    const { container } = await mountFrameHost({ js: "// frame-marker" });
    const frame = await waitForProxyIframe(container, "iframe.app-frame");
    expect(frame.getAttribute("src")).toBe(proxySrc(PROXY));
    expect(frame.hasAttribute("srcdoc")).toBe(false);
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");

    const { seen, load } = await proxyHandshake(frame);
    expect(load.srcdoc).toContain(`<meta http-equiv="Content-Security-Policy" content="${FRAME_DOC_CSP}">`);
    expect(load.srcdoc!.indexOf(FRAME_DOC_CSP)).toBeLessThan(load.srcdoc!.indexOf("// frame-marker"));
    expect(seen.every((p) => p.target === "*")).toBe(true);
    expect(seen.map((p) => p.msg)).toContainEqual({ px: "msg", data: expect.objectContaining({ pf: 1, event: "location" }) });
    expect(seen.map((p) => p.msg)).toContainEqual({ px: "msg", data: expect.objectContaining({ pf: 1, event: "theme" }) });

    await from(frame.contentWindow!, { px: "msg", token: load.token, data: { pf: 1, id: "v1", method: "vaults.list", params: {} } });
    await waitFor(() =>
      expect(seen.map((p) => p.msg)).toContainEqual({
        px: "msg",
        data: expect.objectContaining({ pf: 1, id: "v1", result: expect.arrayContaining([expect.objectContaining({ vault: "home" })]) }),
      }),
    );
  });

  it("loads BarHost through the proxy with FRAME_DOC_CSP, handles hello/bar/beat, and allows nav.go only on a tap", async () => {
    inShell(true);
    shell.origin = PROXY;
    await seedPass("approved-code", "approved-code");
    const { container } = await mountBarHost({ js: "// bar-marker" });
    const frame = await waitForProxyIframe(container, 'iframe[data-frame="bar"]');
    expect(frame.getAttribute("src")).toBe(proxySrc(PROXY));
    expect(frame.hasAttribute("srcdoc")).toBe(false);
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");

    const { seen, load } = await proxyHandshake(frame);
    expect(load.srcdoc).toContain(`<meta http-equiv="Content-Security-Policy" content="${FRAME_DOC_CSP}">`);
    expect(load.srcdoc).toContain('class="parachute-bar-slot"');
    expect(load.srcdoc!.indexOf(FRAME_DOC_CSP)).toBeLessThan(load.srcdoc!.indexOf("// bar-marker"));
    expect(seen.map((p) => p.msg)).toContainEqual({ px: "msg", data: expect.objectContaining({ pf: 1, event: "bar", data: BAR_STATE }) });

    // nav.go without tap is refused; with tap and focus succeeds.
    frame.getClientRects = () => [new DOMRect(0, 0, 300, 56)] as unknown as DOMRectList;
    Object.defineProperty(navigator, "userActivation", { value: { isActive: false }, configurable: true });
    await from(frame.contentWindow!, { px: "msg", token: load.token, data: { pf: 1, id: "g0", method: "nav.go", params: { to: "/v/home/a/r1" } } });
    await waitFor(() =>
      expect(seen.map((p) => p.msg)).toContainEqual({ px: "msg", data: { pf: 1, id: "g0", error: "not_allowed" } }),
    );
    Object.defineProperty(navigator, "userActivation", { value: { isActive: true }, configurable: true });
    frame.focus();
    await from(frame.contentWindow!, { px: "msg", token: load.token, data: { pf: 1, id: "g1", method: "nav.go", params: { to: "/v/home/a/r1" } } });
    await waitFor(() =>
      expect(seen.map((p) => p.msg)).toContainEqual({ px: "msg", data: { pf: 1, id: "g1", result: null } }),
    );
  });

  it.each([
    ["web build (not in shell)", false, PROXY, "sealed", "sealed", false],
    ["no sandbox origin", true, null, "sealed", "sealed", false],
    ["proxy never recorded", true, PROXY, "sealed", undefined, false],
    ["proxy failed", true, PROXY, "sealed", "failed", false],
    ["proxy weaker than srcdoc", true, PROXY, "sealed", "approved-code", false],
    ["proxy probe still running", true, PROXY, "sealed", "sealed", true],
  ] as const)("keeps srcdoc on both FrameHost and BarHost when %s", async (_label, shellOn, origin, mode, proxy, proxyRunning) => {
    inShell(shellOn);
    shell.origin = origin;
    await seedPass(mode, proxy, { proxyRunning });
    const fh = await mountFrameHost();
    const bh = await mountBarHost();
    await waitFor(() => {
      const f = fh.container.querySelector<HTMLIFrameElement>("iframe.app-frame");
      const b = bh.container.querySelector<HTMLIFrameElement>('iframe[data-frame="bar"]');
      expect(f).not.toBeNull();
      expect(b).not.toBeNull();
      expect(f!.getAttribute("src")).toBeNull();
      expect(f!.hasAttribute("srcdoc")).toBe(true);
      expect(b!.getAttribute("src")).toBeNull();
      expect(b!.hasAttribute("srcdoc")).toBe(true);
    });
  });

  it("picks transport once per mount: later verdict changes never reload running hosts or clear stopped", async () => {
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed");
    const fh = await mountFrameHost();
    const bh = await mountBarHost();
    const f = await waitForProxyIframe(fh.container, "iframe.app-frame");
    const b = await waitForProxyIframe(bh.container, 'iframe[data-frame="bar"]');
    const { load: fLoad } = await proxyHandshake(f);
    await proxyHandshake(b);

    // Flip window verdict to failed: already-mounted hosts stay on the proxy.
    await seedPass("sealed", "failed", { proxyCap: "failed" });
    expect(fh.container.querySelector("iframe.app-frame")).toBe(f);
    expect(bh.container.querySelector('iframe[data-frame="bar"]')).toBe(b);
    expect(f.getAttribute("src")).toBe(proxySrc(PROXY));
    expect(b.getAttribute("src")).toBe(proxySrc(PROXY));

    // A violation stops FrameHost; restoring the proxy verdict does not clear stopped.
    await from(f.contentWindow!, { px: "violation", token: fLoad.token, directive: "frame-src", blockedURI: OUT });
    expect(fh.container.querySelector("iframe.app-frame")).toBeNull();
    expect(fh.container.textContent).toContain("This frame tried to leave its sealed frame and was stopped.");
    await seedPass("sealed", "sealed");
    expect(fh.container.querySelector("iframe.app-frame")).toBeNull();

    // A newly mounted host sees the failed verdict when set.
    await seedPass("sealed", "failed", { proxyCap: "failed" });
    const fh2 = await mountFrameHost();
    await waitFor(() => {
      const el = fh2.container.querySelector<HTMLIFrameElement>("iframe.app-frame");
      expect(el?.hasAttribute("srcdoc")).toBe(true);
      expect(el?.getAttribute("src")).toBeNull();
    });
  });

  it("times out one host locally after 8 s without px:ack, falling back to srcdoc without affecting siblings or window verdict", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed");
    const { HOST_PROXY_TIMEOUT_MS } = await import("../applet/frame");
    const { sandboxOrigin } = await import("../applet/sandboxTransport");
    const { proxyAllowedNow } = await import("../applet/selftest/gate");
    const { WATCHDOG_MS } = await import("./FrameHost");
    await sandboxOrigin();
    const fh = await mountFrameHost({ from: "vault" });
    const bh = await mountBarHost();
    const f = fh.container.querySelector<HTMLIFrameElement>("iframe.app-frame")!;
    const b = bh.container.querySelector<HTMLIFrameElement>('iframe[data-frame="bar"]')!;
    expect(f.getAttribute("src")).toBe(proxySrc(PROXY));
    expect(b.getAttribute("src")).toBe(proxySrc(PROXY));

    // BarHost acknowledges px:load; FrameHost stays silent.
    await proxyHandshake(b);

    // Advance to HOST_PROXY_TIMEOUT_MS (8 s): setTimeout(0) yield hasn't run yet so FrameHost is still on proxy.
    act(() => { vi.advanceTimersByTime(HOST_PROXY_TIMEOUT_MS); });
    expect(fh.container.querySelector("iframe.app-frame")?.getAttribute("src")).toBe(proxySrc(PROXY));
    act(() => { vi.advanceTimersByTime(1); });

    const fallen = fh.container.querySelector<HTMLIFrameElement>("iframe.app-frame")!;
    expect(fallen.getAttribute("src")).toBeNull();
    expect(fallen.hasAttribute("srcdoc")).toBe(true);
    expect(fh.onFailed).not.toHaveBeenCalled();

    // BarHost stayed on the proxy and the window verdict stayed open (no proxyUnreachable warning).
    expect(bh.container.querySelector<HTMLIFrameElement>('iframe[data-frame="bar"]')?.getAttribute("src")).toBe(proxySrc(PROXY));
    expect(proxyAllowedNow()).toBe(true);
    expect(warn).not.toHaveBeenCalled();

    // Fallback srcdoc frame gets a fresh WATCHDOG_MS.
    act(() => { vi.advanceTimersByTime(WATCHDOG_MS - 100); });
    expect(fh.onFailed).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(200); });
    expect(fh.onFailed).toHaveBeenCalledWith("it didn't start in time", false);

    // A newly mounted host still tries the proxy.
    const fh2 = await mountFrameHost();
    expect(fh2.container.querySelector<HTMLIFrameElement>("iframe.app-frame")?.getAttribute("src")).toBe(proxySrc(PROXY));
    expect(f).not.toBe(fallen);
    vi.useRealTimers();
  });

  it("BarHost falls back to srcdoc at 8 s before WATCHDOG_MS (10 s) and keeps working on srcdoc", async () => {
    vi.useFakeTimers();
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed");
    const { HOST_PROXY_TIMEOUT_MS } = await import("../applet/frame");
    const { sandboxOrigin } = await import("../applet/sandboxTransport");
    const { WATCHDOG_MS } = await import("./FrameHost");
    await sandboxOrigin();
    const { container, onFailed } = await mountBarHost();
    const first = container.querySelector<HTMLIFrameElement>('iframe[data-frame="bar"]')!;
    expect(first.getAttribute("src")).toBe(proxySrc(PROXY));

    // Stalled proxy navigation (never fires load or px:ack).
    act(() => { vi.advanceTimersByTime(HOST_PROXY_TIMEOUT_MS); });
    act(() => { vi.advanceTimersByTime(1); });
    const fallen = container.querySelector<HTMLIFrameElement>('iframe[data-frame="bar"]')!;
    expect(fallen).not.toBe(first);
    expect(fallen.getAttribute("src")).toBeNull();
    expect(fallen.hasAttribute("srcdoc")).toBe(true);
    expect(onFailed).not.toHaveBeenCalled();

    // Saying hello on the fallback srcdoc bar cancels the fresh watchdog.
    act(() => { vi.advanceTimersByTime(WATCHDOG_MS - 100); });
    await from(fallen.contentWindow!, { pf: 1, hello: 1 });
    act(() => { vi.advanceTimersByTime(1000); });
    expect(onFailed).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("stops waiting for fallback once px:ack arrives, and lets WATCHDOG_MS catch a frame that never sends hello", async () => {
    vi.useFakeTimers();
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed");
    const { HOST_PROXY_TIMEOUT_MS } = await import("../applet/frame");
    const { sandboxOrigin } = await import("../applet/sandboxTransport");
    const { NAME_WAIT_MS } = await import("../applet/violations");
    const { WATCHDOG_MS } = await import("./FrameHost");
    await sandboxOrigin();
    const fh = await mountFrameHost({ from: "vault" });
    const bh = await mountBarHost();
    const f = fh.container.querySelector<HTMLIFrameElement>("iframe.app-frame")!;
    const b = bh.container.querySelector<HTMLIFrameElement>('iframe[data-frame="bar"]')!;

    await proxyHandshake(f, { sendHello: false });
    await proxyHandshake(b, { sendHello: false });

    act(() => { vi.advanceTimersByTime(HOST_PROXY_TIMEOUT_MS + 10); });
    expect(f.getAttribute("src")).toBe(proxySrc(PROXY));
    expect(b.getAttribute("src")).toBe(proxySrc(PROXY));

    act(() => { vi.advanceTimersByTime(WATCHDOG_MS - HOST_PROXY_TIMEOUT_MS - 10); });
    expect(fh.onFailed).toHaveBeenCalledWith("it didn't start in time", false);
    // BarHost hides and closes RPC immediately while waiting NAME_WAIT_MS for a queued frame-src violation.
    expect(b.style.display).toBe("none");
    expect(bh.onFailed).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(NAME_WAIT_MS); });
    expect(bh.onFailed).toHaveBeenCalledWith("it didn't start in time", false);
    vi.useRealTimers();
  });

  it("cancels timeout if px:ack arrives during the setTimeout(0) yield, and clears timers on unmount", async () => {
    vi.useFakeTimers();
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed");
    const { HOST_PROXY_TIMEOUT_MS } = await import("../applet/frame");
    const { sandboxOrigin } = await import("../applet/sandboxTransport");
    await sandboxOrigin();
    const fh = await mountFrameHost();
    const f = fh.container.querySelector<HTMLIFrameElement>("iframe.app-frame")!;
    const posts = recordPosts(f.contentWindow!);
    act(() => { f.dispatchEvent(new Event("load")); });
    const load = lastLoad(posts)!;

    act(() => { vi.advanceTimersByTime(HOST_PROXY_TIMEOUT_MS); });
    await from(f.contentWindow!, { px: "ack", token: load.token });
    act(() => { vi.advanceTimersByTime(1); });
    expect(fh.container.querySelector<HTMLIFrameElement>("iframe.app-frame")?.getAttribute("src")).toBe(proxySrc(PROXY));
    fh.unmount();
    vi.useRealTimers();
  });

  it("re-arms the handshake timer when a replacement js prop reloads sandbox.html or a second proxy load fires", async () => {
    vi.useFakeTimers();
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed");
    const { HOST_PROXY_TIMEOUT_MS } = await import("../applet/frame");
    const { sandboxOrigin } = await import("../applet/sandboxTransport");
    await sandboxOrigin();
    const { container, rerender, mod } = await mountFrameHost({ js: "export default function A() { return null; }" });
    const f = container.querySelector<HTMLIFrameElement>("iframe.app-frame")!;
    await proxyHandshake(f);

    // Rerender with replacement js right before the original timer would have mattered: fresh 8 s timer runs.
    rerender(
      <MemoryRouter initialEntries={["/"]}>
        <mod.default js="export default function B() { return null; }" from="vault" shown onFailed={vi.fn()} />
      </MemoryRouter>,
    );
    act(() => { vi.advanceTimersByTime(HOST_PROXY_TIMEOUT_MS - 10); });
    expect(container.querySelector<HTMLIFrameElement>("iframe.app-frame")?.getAttribute("src")).toBe(proxySrc(PROXY));
    act(() => { vi.advanceTimersByTime(10); });
    act(() => { vi.advanceTimersByTime(1); });
    expect(container.querySelector<HTMLIFrameElement>("iframe.app-frame")?.hasAttribute("srcdoc")).toBe(true);

    // Also test a subsequent outer proxy load on BarHost re-arming the timer.
    const bh = await mountBarHost();
    const b = bh.container.querySelector<HTMLIFrameElement>('iframe[data-frame="bar"]')!;
    await proxyHandshake(b);
    act(() => { b.dispatchEvent(new Event("load")); });
    act(() => { vi.advanceTimersByTime(HOST_PROXY_TIMEOUT_MS - 10); });
    expect(bh.container.querySelector<HTMLIFrameElement>('iframe[data-frame="bar"]')?.getAttribute("src")).toBe(proxySrc(PROXY));
    act(() => { vi.advanceTimersByTime(10); });
    act(() => { vi.advanceTimersByTime(1); });
    expect(bh.container.querySelector<HTMLIFrameElement>('iframe[data-frame="bar"]')?.hasAttribute("srcdoc")).toBe(true);
    vi.useRealTimers();
  });

  it("stops FrameHost and BarHost on a frame-src violation and ignores non-frame-src violations", async () => {
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed");
    const fh = await mountFrameHost({ from: "vault" });
    const bh = await mountBarHost();
    const f = await waitForProxyIframe(fh.container, "iframe.app-frame");
    const b = await waitForProxyIframe(bh.container, 'iframe[data-frame="bar"]');
    const { load: fLoad } = await proxyHandshake(f);
    const { load: bLoad } = await proxyHandshake(b);

    // Non-frame-src violation does not stop either host.
    await from(f.contentWindow!, { px: "violation", token: fLoad.token, directive: "img-src", blockedURI: "https://x.invalid/a.png" });
    await from(b.contentWindow!, { px: "violation", token: bLoad.token, directive: "connect-src", blockedURI: "https://x.invalid/" });
    expect(fh.container.querySelector("iframe.app-frame")).toBe(f);
    expect(bh.container.querySelector('iframe[data-frame="bar"]')).toBe(b);

    // frame-src violation stops both hosts immediately.
    await from(f.contentWindow!, { px: "violation", token: fLoad.token, directive: "frame-src", blockedURI: OUT });
    await from(b.contentWindow!, { px: "violation", token: bLoad.token, directive: "frame-src", blockedURI: OUT });
    expect(fh.container.querySelector("iframe.app-frame")).toBeNull();
    expect(fh.onFailed).toHaveBeenCalledWith("it tried to leave its sealed frame", true);
    expect(bh.container.querySelector('iframe[data-frame="bar"]')).toBeNull();
    expect(bh.onFailed).toHaveBeenCalledWith("it tried to leave its sealed frame", true);
  });

  it("handles BarHost beats, duplicate hello, and second px:load (leaving its page) through the proxy", async () => {
    vi.useFakeTimers();
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed");
    const { sandboxOrigin } = await import("../applet/sandboxTransport");
    const { NAME_WAIT_MS } = await import("../applet/violations");
    const { WATCHDOG_MS } = await import("./FrameHost");
    await sandboxOrigin();
    const bh = await mountBarHost();
    const b = bh.container.querySelector<HTMLIFrameElement>('iframe[data-frame="bar"]')!;
    const { seen, load } = await proxyHandshake(b);

    const countAfterHello = seen.length;
    await from(b.contentWindow!, { px: "msg", token: load.token, data: { pf: 1, hello: 1 } });
    expect(seen.length).toBe(countAfterHello);

    for (let i = 0; i < 6; i++) {
      act(() => { vi.advanceTimersByTime(2000); });
      await from(b.contentWindow!, { px: "msg", token: load.token, data: { pf: 1, beat: 1 } });
    }
    expect(bh.onFailed).not.toHaveBeenCalled();

    // Second px:load for the same token closes RPC and hides the iframe immediately, then waits NAME_WAIT_MS for a
    // co-emitted frame-src violation before reporting "it left its page" (e.g., about:blank).
    await from(b.contentWindow!, { px: "load", token: load.token });
    expect(b.style.display).toBe("none");
    expect(bh.onFailed).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(NAME_WAIT_MS); });
    expect(bh.onFailed).toHaveBeenCalledWith("it left its page", false);
    expect(bh.container.querySelector('iframe[data-frame="bar"]')).toBeNull();

    // Fresh BarHost going silent after hello hides immediately and waits NAME_WAIT_MS before failing.
    const bh2 = await mountBarHost();
    const b2 = bh2.container.querySelector<HTMLIFrameElement>('iframe[data-frame="bar"]')!;
    await proxyHandshake(b2);
    act(() => { vi.advanceTimersByTime(WATCHDOG_MS + 10); });
    expect(b2.style.display).toBe("none");
    expect(bh2.onFailed).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(NAME_WAIT_MS); });
    expect(bh2.onFailed).toHaveBeenCalledWith("it went silent", false);
    vi.useRealTimers();
  });

  it("persists a BarHost frame-src violation even when a second px:load arrives first", async () => {
    vi.useFakeTimers();
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed");
    const { sandboxOrigin } = await import("../applet/sandboxTransport");
    const { NAME_WAIT_MS } = await import("../applet/violations");
    await sandboxOrigin();

    // Case 1: second px:load arrives before px:violation; RPC is closed and iframe hidden immediately, then violation wins.
    const bh1 = await mountBarHost();
    const b1 = bh1.container.querySelector<HTMLIFrameElement>('iframe[data-frame="bar"]')!;
    const { seen, load } = await proxyHandshake(b1);
    b1.getClientRects = () => [new DOMRect(0, 0, 300, 56)] as unknown as DOMRectList;
    Object.defineProperty(navigator, "userActivation", { value: { isActive: true }, configurable: true });
    b1.focus();
    const before = seen.length;
    await from(b1.contentWindow!, { px: "load", token: load.token });
    expect(b1.style.display).toBe("none");
    expect(bh1.onFailed).not.toHaveBeenCalled();
    // RPC sent after the second px:load is ignored immediately.
    await from(b1.contentWindow!, { px: "msg", token: load.token, data: { pf: 1, id: "g-after-load", method: "nav.go", params: { to: "/v/home/a/r1" } } });
    expect(seen.length).toBe(before);
    // Co-emitted frame-src violation arrives within NAME_WAIT_MS and persists barFailed.
    act(() => { vi.advanceTimersByTime(25); });
    await from(b1.contentWindow!, { px: "violation", token: load.token, directive: "frame-src", blockedURI: OUT });
    expect(bh1.onFailed).toHaveBeenCalledTimes(1);
    expect(bh1.onFailed).toHaveBeenCalledWith("it tried to leave its sealed frame", true);
    expect(bh1.container.querySelector('iframe[data-frame="bar"]')).toBeNull();
    act(() => { vi.advanceTimersByTime(NAME_WAIT_MS * 2); });
    expect(bh1.onFailed).toHaveBeenCalledTimes(1);

    // Case 2: outer proxy reload during the grace wait is ignored; the session stays terminal and hidden,
    // no replacement token is sent, and "it left its page" still fires once after NAME_WAIT_MS.
    const bh2 = await mountBarHost();
    const b2 = bh2.container.querySelector<HTMLIFrameElement>('iframe[data-frame="bar"]')!;
    const { seen: seen2, load: load2 } = await proxyHandshake(b2);
    await from(b2.contentWindow!, { px: "load", token: load2.token });
    expect(b2.style.display).toBe("none");
    const sentBeforeReload = seen2.length;
    act(() => { b2.dispatchEvent(new Event("load")); });
    expect(seen2.length).toBe(sentBeforeReload);
    expect(lastLoad(seen2)!.token).toBe(load2.token);
    expect(bh2.container.querySelector<HTMLIFrameElement>('iframe[data-frame="bar"]')?.style.display).toBe("none");
    act(() => { vi.advanceTimersByTime(NAME_WAIT_MS); });
    expect(bh2.onFailed).toHaveBeenCalledTimes(1);
    expect(bh2.onFailed).toHaveBeenCalledWith("it left its page", false);
    expect(bh2.container.querySelector('iframe[data-frame="bar"]')).toBeNull();
    act(() => { vi.advanceTimersByTime(NAME_WAIT_MS); });
    expect(bh2.onFailed).toHaveBeenCalledTimes(1);

    // Case 3: a second px:load cancels the watchdog so "it went silent" cannot preempt the grace wait.
    const { WATCHDOG_MS } = await import("./FrameHost");
    const bh3 = await mountBarHost();
    const b3 = bh3.container.querySelector<HTMLIFrameElement>('iframe[data-frame="bar"]')!;
    const { load: load3 } = await proxyHandshake(b3);
    act(() => { vi.advanceTimersByTime(WATCHDOG_MS - 10); });
    await from(b3.contentWindow!, { px: "load", token: load3.token });
    act(() => { vi.advanceTimersByTime(25); });
    // Even if visibilitychange fires during the grace wait, the watchdog stays cancelled.
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await from(b3.contentWindow!, { px: "violation", token: load3.token, directive: "frame-src", blockedURI: OUT });
    expect(bh3.onFailed).toHaveBeenCalledTimes(1);
    expect(bh3.onFailed).toHaveBeenCalledWith("it tried to leave its sealed frame", true);
    vi.useRealTimers();
  });

  it("waits NAME_WAIT_MS on watchdog expiry through BottomBar/BarSlot so a queued violation persists barFailed", async () => {
    vi.useFakeTimers();
    inShell(true);
    shell.origin = PROXY;
    // Mock selftest/run before importing BottomBar/FrameHost so frameSource sees an open gate while gate.ts stays real.
    vi.doMock("../applet/selftest/run", () => ({
      gateNow: () => "sealed",
      selfTestRunning: () => false,
      subscribeGate: () => () => {},
      useGate: () => "sealed",
    }));
    const { sandboxOrigin } = await import("../applet/sandboxTransport");
    const { NAME_WAIT_MS } = await import("../applet/violations");
    const { WATCHDOG_MS } = await import("./FrameHost");
    const { default: BottomBar } = await import("./BottomBar");
    const { FRAMES_KEY, FRAME_TAG, allowFrame, currentChoice, readFrameRecord } = await import("./frameSource");
    const WITH_BAR = "export function Bar() { return null; }\nexport default function Frame() { return null; }";
    const mountRealBar = async () => {
      localStorage.clear();
      dropAllKept();
      seedVault();
      await seedPass("sealed", "sealed");
      await sandboxOrigin();
      vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url.includes("/api/records") || url.endsWith("/api/vault")) {
          return new Response('{"error":"not_found"}', { status: 404, headers: { "content-type": "application/json" } });
        }
        const notes = [{ id: "f1", path: "Parachute/Frame", extension: "tsx", tags: [FRAME_TAG], content: WITH_BAR, metadata: { frame: {} }, createdAt: "2026-12-19T00:00:00Z", updatedAt: "2026-12-19T00:00:00Z" }];
        return new Response(JSON.stringify(url.includes("/api/notes") ? notes : {}), { status: 200, headers: { "content-type": "application/json" } });
      }));
      await readFrameRecord();
      const choice = currentChoice();
      if (choice.run !== "built-in" || choice.why !== "ask") {
        throw new Error(`expected ask choice, got ${JSON.stringify(choice)}`);
      }
      expect(await allowFrame(choice.card.vault, choice.card.noteId, choice.card.hash)).toEqual({ ok: true });
      const view = render(<MemoryRouter initialEntries={["/"]}><BottomBar /></MemoryRouter>);
      await act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); });
      const iframe = view.container.querySelector<HTMLIFrameElement>('iframe[data-frame="bar"]');
      if (!iframe) throw new Error("expected BarSlot to mount BarHost iframe");
      expect(iframe.getAttribute("src")).toBe(proxySrc(PROXY));
      return { ...view, iframe, hash: choice.card.hash };
    };

    // Case 4: through the real BottomBar/BarSlot path (production barFailed), when the watchdog expires the iframe is
    // hidden and RPC is closed while BarHost stays mounted for NAME_WAIT_MS; a queued frame-src violation persists
    // barFailed in localStorage before unmount.
    const real1 = await mountRealBar();
    const { seen: seen4, load: load4 } = await proxyHandshake(real1.iframe);
    real1.iframe.getClientRects = () => [new DOMRect(0, 0, 300, 56)] as unknown as DOMRectList;
    Object.defineProperty(navigator, "userActivation", { value: { isActive: true }, configurable: true });
    real1.iframe.focus();
    const before4 = seen4.length;
    act(() => { vi.advanceTimersByTime(WATCHDOG_MS); });
    // Hidden and RPC closed immediately, but still mounted (production barFailed has not unmounted BarHost yet).
    expect(real1.iframe.style.display).toBe("none");
    expect(real1.container.querySelector('iframe[data-frame="bar"]')).toBe(real1.iframe);
    expect(JSON.parse(localStorage.getItem(FRAMES_KEY)!).barFailed).toBeUndefined();
    await from(real1.iframe.contentWindow!, { px: "msg", token: load4.token, data: { pf: 1, id: "g-after-wd", method: "nav.go", params: { to: "/v/home/a/r1" } } });
    expect(seen4.length).toBe(before4);
    // A beat or visibilitychange during the grace wait must not revive the bar or re-arm the watchdog.
    await from(real1.iframe.contentWindow!, { px: "msg", token: load4.token, data: { pf: 1, beat: 1 } });
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    // A violation arriving within NAME_WAIT_MS persists barFailed in localStorage and unmounts BarHost.
    act(() => { vi.advanceTimersByTime(25); });
    await from(real1.iframe.contentWindow!, { px: "violation", token: load4.token, directive: "frame-src", blockedURI: OUT });
    expect(real1.container.querySelector('iframe[data-frame="bar"]')).toBeNull();
    expect(JSON.parse(localStorage.getItem(FRAMES_KEY)!).barFailed).toEqual({
      hash: real1.hash,
      why: "it tried to leave its sealed frame",
    });
    act(() => { vi.advanceTimersByTime(NAME_WAIT_MS * 2); });
    expect(JSON.parse(localStorage.getItem(FRAMES_KEY)!).barFailed).toEqual({
      hash: real1.hash,
      why: "it tried to leave its sealed frame",
    });
    real1.unmount();

    // Without a violation in NAME_WAIT_MS, the watchdog unmounts BarHost and does NOT persist barFailed.
    const real2 = await mountRealBar();
    await proxyHandshake(real2.iframe);
    act(() => { vi.advanceTimersByTime(WATCHDOG_MS); });
    expect(real2.iframe.style.display).toBe("none");
    expect(real2.container.querySelector('iframe[data-frame="bar"]')).toBe(real2.iframe);
    act(() => { vi.advanceTimersByTime(NAME_WAIT_MS); });
    expect(real2.container.querySelector('iframe[data-frame="bar"]')).toBeNull();
    expect(JSON.parse(localStorage.getItem(FRAMES_KEY)!).barFailed).toBeUndefined();
    real2.unmount();
    vi.useRealTimers();
  });

  it("ignores outer proxy loads during the watchdog grace wait, keeps the bar hidden, and still lets a queued violation win", async () => {
    vi.useFakeTimers();
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed");
    const { sandboxOrigin } = await import("../applet/sandboxTransport");
    const { NAME_WAIT_MS } = await import("../applet/violations");
    const { WATCHDOG_MS } = await import("./FrameHost");
    await sandboxOrigin();

    // Watchdog expires, outer iframe fires load within NAME_WAIT_MS: token does not rotate, RPC stays closed,
    // bar stays hidden, and onFailed("it went silent", false) fires once after NAME_WAIT_MS.
    const bh1 = await mountBarHost();
    const b1 = bh1.container.querySelector<HTMLIFrameElement>('iframe[data-frame="bar"]')!;
    const { seen: seen1, load: load1 } = await proxyHandshake(b1);
    b1.getClientRects = () => [new DOMRect(0, 0, 300, 56)] as unknown as DOMRectList;
    Object.defineProperty(navigator, "userActivation", { value: { isActive: true }, configurable: true });
    b1.focus();
    act(() => { vi.advanceTimersByTime(WATCHDOG_MS); });
    expect(b1.style.display).toBe("none");
    const before1 = seen1.length;
    act(() => {
      vi.advanceTimersByTime(25);
      b1.dispatchEvent(new Event("load"));
    });
    expect(seen1.length).toBe(before1);
    expect(lastLoad(seen1)!.token).toBe(load1.token);
    expect(bh1.container.querySelector<HTMLIFrameElement>('iframe[data-frame="bar"]')?.style.display).toBe("none");
    await from(b1.contentWindow!, { px: "msg", token: load1.token, data: { pf: 1, id: "g-during-grace", method: "nav.go", params: { to: "/v/home/a/r1" } } });
    expect(seen1.length).toBe(before1);
    expect(bh1.onFailed).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(NAME_WAIT_MS - 25); });
    expect(bh1.onFailed).toHaveBeenCalledTimes(1);
    expect(bh1.onFailed).toHaveBeenCalledWith("it went silent", false);
    expect(bh1.container.querySelector('iframe[data-frame="bar"]')).toBeNull();
    act(() => { vi.advanceTimersByTime(NAME_WAIT_MS); });
    expect(bh1.onFailed).toHaveBeenCalledTimes(1);

    // Same setup, but a queued frame-src violation with the old token arrives after the ignored outer load and wins.
    const bh2 = await mountBarHost();
    const b2 = bh2.container.querySelector<HTMLIFrameElement>('iframe[data-frame="bar"]')!;
    const { seen: seen2, load: load2 } = await proxyHandshake(b2);
    act(() => { vi.advanceTimersByTime(WATCHDOG_MS); });
    expect(b2.style.display).toBe("none");
    const before2 = seen2.length;
    act(() => {
      vi.advanceTimersByTime(25);
      b2.dispatchEvent(new Event("load"));
    });
    expect(seen2.length).toBe(before2);
    expect(b2.style.display).toBe("none");
    await from(b2.contentWindow!, { px: "violation", token: load2.token, directive: "frame-src", blockedURI: OUT });
    expect(bh2.onFailed).toHaveBeenCalledTimes(1);
    expect(bh2.onFailed).toHaveBeenCalledWith("it tried to leave its sealed frame", true);
    expect(bh2.container.querySelector('iframe[data-frame="bar"]')).toBeNull();
    act(() => { vi.advanceTimersByTime(NAME_WAIT_MS * 2); });
    expect(bh2.onFailed).toHaveBeenCalledTimes(1);

    // Replacing js during the grace wait clears the terminal flag so the replacement doc's outer load proceeds.
    const bh3 = await mountBarHost({ js: "export function Bar() { return null; } // a" });
    const b3 = bh3.container.querySelector<HTMLIFrameElement>('iframe[data-frame="bar"]')!;
    const { load: load3 } = await proxyHandshake(b3);
    act(() => { vi.advanceTimersByTime(WATCHDOG_MS); });
    expect(b3.style.display).toBe("none");
    bh3.rerender(
      <MemoryRouter initialEntries={["/"]}>
        <bh3.mod.BarHost hash="tsx:bar2" js="export function Bar() { return null; } // b" imports={[]} state={BAR_STATE} onFailed={bh3.onFailed} />
      </MemoryRouter>,
    );
    const b3Next = bh3.container.querySelector<HTMLIFrameElement>('iframe[data-frame="bar"]')!;
    const seen3Next = recordPosts(b3Next.contentWindow!);
    act(() => { b3Next.dispatchEvent(new Event("load")); });
    const load3Next = lastLoad(seen3Next)!;
    expect(load3Next.token).not.toBe(load3.token);
    expect(b3Next.style.display).toBe("");
    act(() => { vi.advanceTimersByTime(NAME_WAIT_MS * 2); });
    expect(bh3.onFailed).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("accepts the Bar's own failed message matched against the old token during the grace wait", async () => {
    vi.useFakeTimers();
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed");
    const { sandboxOrigin } = await import("../applet/sandboxTransport");
    const { NAME_WAIT_MS } = await import("../applet/violations");
    const { WATCHDOG_MS } = await import("./FrameHost");
    await sandboxOrigin();

    // Startup watchdog expires before hello; wrong-token and non-null-origin failed messages are dropped,
    // an outer load is ignored, and the Bar's own { pf: 1, failed } for the old token wins and persists.
    const bh1 = await mountBarHost();
    const b1 = bh1.container.querySelector<HTMLIFrameElement>('iframe[data-frame="bar"]')!;
    const { seen: seen1, load: load1 } = await proxyHandshake(b1, { sendHello: false });
    act(() => { vi.advanceTimersByTime(WATCHDOG_MS); });
    expect(b1.style.display).toBe("none");
    expect(bh1.onFailed).not.toHaveBeenCalled();
    const before1 = seen1.length;
    act(() => { b1.dispatchEvent(new Event("load")); });
    expect(seen1.length).toBe(before1);
    await from(b1.contentWindow!, { px: "msg", token: "wrong", data: { pf: 1, failed: "spoofed" } });
    await from(b1.contentWindow!, { px: "msg", token: load1.token, data: { pf: 1, failed: "bad origin" } }, PROXY);
    expect(bh1.onFailed).not.toHaveBeenCalled();
    expect(b1.style.display).toBe("none");
    act(() => { vi.advanceTimersByTime(25); });
    await from(b1.contentWindow!, { px: "msg", token: load1.token, data: { pf: 1, failed: "TypeError: bar blew up" } });
    expect(bh1.onFailed).toHaveBeenCalledTimes(1);
    expect(bh1.onFailed).toHaveBeenCalledWith("TypeError: bar blew up", true);
    expect(bh1.container.querySelector('iframe[data-frame="bar"]')).toBeNull();
    act(() => { vi.advanceTimersByTime(NAME_WAIT_MS * 2); });
    expect(bh1.onFailed).toHaveBeenCalledTimes(1);

    // Same on a grace wait started by a second px:load.
    const bh2 = await mountBarHost();
    const b2 = bh2.container.querySelector<HTMLIFrameElement>('iframe[data-frame="bar"]')!;
    const { load: load2 } = await proxyHandshake(b2);
    await from(b2.contentWindow!, { px: "load", token: load2.token });
    expect(b2.style.display).toBe("none");
    await from(b2.contentWindow!, { px: "msg", token: "wrong", data: { pf: 1, failed: "spoofed" } });
    expect(bh2.onFailed).not.toHaveBeenCalled();
    await from(b2.contentWindow!, { px: "msg", token: load2.token, data: { pf: 1, failed: "ReferenceError: late" } });
    expect(bh2.onFailed).toHaveBeenCalledTimes(1);
    expect(bh2.onFailed).toHaveBeenCalledWith("ReferenceError: late", true);
    expect(bh2.container.querySelector('iframe[data-frame="bar"]')).toBeNull();
    act(() => { vi.advanceTimersByTime(NAME_WAIT_MS * 2); });
    expect(bh2.onFailed).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("drops wrong-token, missing-token, and non-null-origin messages and pending RPC replies from rotated tokens", async () => {
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed");
    let resolveSlow!: (v: unknown) => void;
    const rec = seedVault();
    const vaultClient = await import("../vault/client");
    vi.spyOn(vaultClient, "clientFor").mockReturnValue({
      getNote: () => new Promise((res) => { resolveSlow = res; }),
      queryNotes: async () => [],
    } as never);

    const fh = await mountFrameHost();
    const f = await waitForProxyIframe(fh.container, "iframe.app-frame");
    const { seen, load } = await proxyHandshake(f);
    const tok1 = load.token!;
    const before = seen.length;

    // Forged messages are dropped.
    await from(f.contentWindow!, { px: "msg", data: { pf: 1, id: "x1", method: "vaults.list", params: {} } });
    await from(f.contentWindow!, { px: "msg", token: "wrong", data: { pf: 1, id: "x2", method: "vaults.list", params: {} } });
    await from(f.contentWindow!, { px: "msg", token: tok1, data: { pf: 1, id: "x3", method: "vaults.list", params: {} } }, PROXY);
    await from(f.contentWindow!, { px: "violation", token: "wrong", directive: "frame-src", blockedURI: OUT });
    await from(f.contentWindow!, { px: "violation", token: tok1, directive: "frame-src", blockedURI: OUT }, PROXY);
    expect(seen.length).toBe(before);
    expect(fh.container.querySelector("iframe.app-frame")).toBe(f);

    // Start a slow RPC on tok1.
    await from(f.contentWindow!, { px: "msg", token: tok1, data: { pf: 1, id: "slow-1", method: "vault.note", params: { vault: rec.key, id: "n1" } } });
    await waitFor(() => expect(resolveSlow).toBeTypeOf("function"));

    // Reload the proxy iframe with identical js, rotating to tok2.
    const seen2 = recordPosts(f.contentWindow!);
    act(() => { f.dispatchEvent(new Event("load")); });
    const tok2 = lastLoad(seen2)!.token!;
    expect(tok2).not.toBe(tok1);
    await from(f.contentWindow!, { px: "ack", token: tok2 });
    await from(f.contentWindow!, { px: "load", token: tok2 });
    await from(f.contentWindow!, { px: "msg", token: tok2, data: { pf: 1, hello: 1 } });

    // Resolving tok1's pending call must NOT post a reply into tok2's session.
    seen2.length = 0;
    await act(async () => { resolveSlow({ id: "n1", path: "secret", content: "old-session" }); await Promise.resolve(); });
    expect(seen2.filter((p) => {
      const m = p.msg as { px?: string; data?: { id?: string } };
      return m.px === "msg" && m.data?.id === "slow-1";
    })).toEqual([]);

    // Stale RPC from tok1 is ignored.
    await from(f.contentWindow!, { px: "msg", token: tok1, data: { pf: 1, id: "old-call", method: "vaults.list", params: {} } });
    expect(seen2.filter((p) => {
      const m = p.msg as { px?: string; data?: { id?: string } };
      return m.px === "msg" && m.data?.id === "old-call";
    })).toEqual([]);

    // A fresh call on tok2 works.
    await from(f.contentWindow!, { px: "msg", token: tok2, data: { pf: 1, id: "new-call", method: "vaults.list", params: {} } });
    await waitFor(() =>
      expect(seen2.map((p) => p.msg)).toContainEqual({
        px: "msg",
        data: expect.objectContaining({ pf: 1, id: "new-call", result: expect.arrayContaining([expect.objectContaining({ vault: "home" })]) }),
      }),
    );
  });

  it("passes scheme on px:load and sends px:scheme when theme changes", async () => {
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed");
    const rec = seedVault();
    const theme = await import("../theme/store");
    theme._resetThemeStoreForTest();
    act(() => {
      theme._takeThemeRowsForTest(rec.key, [{ id: "t1", path: "Parachute/Theme", tags: ["parachute-theme"], metadata: { theme: { scheme: "dark" } }, content: "", createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-19T00:00:00Z" } as never]);
    });
    const fh = await mountFrameHost();
    const bh = await mountBarHost();
    const f = await waitForProxyIframe(fh.container, "iframe.app-frame");
    const b = await waitForProxyIframe(bh.container, 'iframe[data-frame="bar"]');
    const { seen: fSeen, load: fLoad } = await proxyHandshake(f);
    const { seen: bSeen, load: bLoad } = await proxyHandshake(b);
    expect(fLoad.scheme).toBe("dark");
    expect(bLoad.scheme).toBe("dark");

    act(() => {
      theme._takeThemeRowsForTest(rec.key, [{ id: "t1", path: "Parachute/Theme", tags: ["parachute-theme"], metadata: { theme: { scheme: "light" } }, content: "", createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-20T00:00:00Z" } as never]);
    });
    await waitFor(() => {
      expect(fSeen.map((p) => p.msg)).toContainEqual({ px: "scheme", scheme: "light" });
      expect(bSeen.map((p) => p.msg)).toContainEqual({ px: "scheme", scheme: "light" });
    });
  });

  it("detects a second srcdoc load on BarHost even when the first fires synchronously during commit", async () => {
    inShell(false);
    const mod = await import("./FrameHost");
    const onFailed = vi.fn();
    let firstFired = false;
    function SyncLoad({ children }: { children: ReactNode }) {
      useLayoutEffect(() => {
        const el = document.querySelector<HTMLIFrameElement>('iframe[data-frame="bar"]');
        if (el && !firstFired) {
          firstFired = true;
          el.dispatchEvent(new Event("load"));
        }
      }, []);
      return <>{children}</>;
    }
    const { container, rerender } = render(
      <MemoryRouter initialEntries={["/"]}>
        <SyncLoad>
          <mod.BarHost hash="tsx:bar1" js="// bar-sync-a" imports={[]} state={BAR_STATE} onFailed={onFailed} />
        </SyncLoad>
      </MemoryRouter>,
    );
    const b = container.querySelector<HTMLIFrameElement>('iframe[data-frame="bar"]')!;
    expect(firstFired).toBe(true);
    expect(b.getAttribute("src")).toBeNull();
    expect(b.hasAttribute("srcdoc")).toBe(true);
    expect(onFailed).not.toHaveBeenCalled();

    // A later self-navigation (e.g. about:blank) triggers a second load for the same doc and stops the bar.
    act(() => { b.dispatchEvent(new Event("load")); });
    expect(onFailed).toHaveBeenCalledTimes(1);
    expect(onFailed).toHaveBeenCalledWith("it left its page", false);

    // Replacing js resets tracking for the new doc: its first load is allowed, its second load fails.
    const onFailed2 = vi.fn();
    rerender(
      <MemoryRouter initialEntries={["/"]}>
        <SyncLoad>
          <mod.BarHost hash="tsx:bar2" js="// bar-sync-b" imports={[]} state={BAR_STATE} onFailed={onFailed2} />
        </SyncLoad>
      </MemoryRouter>,
    );
    const b2 = container.querySelector<HTMLIFrameElement>('iframe[data-frame="bar"]')!;
    act(() => { b2.dispatchEvent(new Event("load")); });
    expect(onFailed2).not.toHaveBeenCalled();
    act(() => { b2.dispatchEvent(new Event("load")); });
    expect(onFailed2).toHaveBeenCalledWith("it left its page", false);
  });

  it("re-arms the FrameHost and BarHost watchdogs when the proxy page reloads with the same doc", async () => {
    vi.useFakeTimers();
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed");
    const { sandboxOrigin } = await import("../applet/sandboxTransport");
    const { NAME_WAIT_MS } = await import("../applet/violations");
    const { WATCHDOG_MS } = await import("./FrameHost");
    await sandboxOrigin();

    // Reload shortly before 10 s: the frame must NOT time out 1 s later, and gets a full fresh 10 s deadline.
    const fh1 = await mountFrameHost({ from: "vault" });
    const f1 = fh1.container.querySelector<HTMLIFrameElement>("iframe.app-frame")!;
    const { seen: f1Posts } = await proxyHandshake(f1);
    act(() => { vi.advanceTimersByTime(WATCHDOG_MS - 1_000); });
    expect(fh1.onFailed).not.toHaveBeenCalled();
    act(() => { f1.dispatchEvent(new Event("load")); });
    const f1Tok2 = lastLoad(f1Posts)!.token!;
    await from(f1.contentWindow!, { px: "ack", token: f1Tok2 });
    await from(f1.contentWindow!, { px: "load", token: f1Tok2 });
    act(() => { vi.advanceTimersByTime(2_000); });
    expect(fh1.onFailed).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(WATCHDOG_MS - 2_000 + 10); });
    expect(fh1.onFailed).toHaveBeenCalledWith("it didn't start in time", false);

    // Reload after 10 s: a fresh deadline is still armed, so a reloaded doc that acks without hello times out.
    const fh2 = await mountFrameHost({ from: "vault" });
    const f2 = fh2.container.querySelector<HTMLIFrameElement>("iframe.app-frame")!;
    const { seen: f2Posts } = await proxyHandshake(f2);
    act(() => { vi.advanceTimersByTime(WATCHDOG_MS + 2_000); });
    expect(fh2.onFailed).not.toHaveBeenCalled();
    act(() => { f2.dispatchEvent(new Event("load")); });
    const f2Tok2 = lastLoad(f2Posts)!.token!;
    await from(f2.contentWindow!, { px: "ack", token: f2Tok2 });
    await from(f2.contentWindow!, { px: "load", token: f2Tok2 });
    act(() => { vi.advanceTimersByTime(WATCHDOG_MS - 100); });
    expect(fh2.onFailed).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(200); });
    expect(fh2.onFailed).toHaveBeenCalledWith("it didn't start in time", false);

    // BarHost also re-arms on outer reload after 10 s (reports "it didn't start in time", not "it went silent" or stale deadline).
    const bh = await mountBarHost();
    const b = bh.container.querySelector<HTMLIFrameElement>('iframe[data-frame="bar"]')!;
    const { seen: bPosts, load: bLoad1 } = await proxyHandshake(b);
    for (let i = 0; i < 6; i++) {
      act(() => { vi.advanceTimersByTime(2_000); });
      await from(b.contentWindow!, { px: "msg", token: bLoad1.token, data: { pf: 1, beat: 1 } });
    }
    act(() => { b.dispatchEvent(new Event("load")); });
    const bTok2 = lastLoad(bPosts)!.token!;
    await from(b.contentWindow!, { px: "ack", token: bTok2 });
    await from(b.contentWindow!, { px: "load", token: bTok2 });
    act(() => { vi.advanceTimersByTime(WATCHDOG_MS - 100); });
    expect(bh.onFailed).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(200); });
    expect(b.style.display).toBe("none");
    expect(bh.onFailed).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(NAME_WAIT_MS); });
    expect(bh.onFailed).toHaveBeenCalledWith("it didn't start in time", false);
    vi.useRealTimers();
  });
});
