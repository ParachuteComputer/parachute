// @vitest-environment jsdom
// End-to-end host tests for AppletFrame and EmbedIframe on the sandbox proxy vs srcdoc fallback:
// - Both hosts use the proxy when sandbox_origin answers and this window's in-memory proxy self-test passed for the current gate mode.
// - Both hosts fall back to srcdoc without a sandbox origin (as on a web build not told of one), when proxy hasn't passed, failed, or is weaker than srcdoc.
// - A frame-src violation from a proxied host stops that frame (named); forged/stale/bad-origin messages do not.
// - RPC replies come only from the current session (closed or rotated sessions never answer or accept messages).
// - Later in-memory verdict changes (or unrelated storage changes) never reload a running host or clear `stopped`; newly mounted hosts read this window's verdict.
// - Real hosts arm one local 8 s timer (`HOST_PROXY_TIMEOUT_MS`) per mount attempt when the proxy `src` is set (covering
//   stalled navigations with no `load` too), measure only sandbox.js's `px:ack` acknowledgement of `px:load` written
//   synchronously to a ref, yield with a plain `setTimeout(0)` before judging, clear timers synchronously on Suspense
//   hide/unmount/reload, and switch only that mount to srcdoc. A host timeout never calls `proxyUnreachable()` or sets
//   a window-wide proxy verdict (a late `px:ack` leaves the window verdict untouched).
// - Replacing a proxied document after `px:load` was sent, or a subsequent proxy `load` starting a new session, re-arms the handshake timer.
// - Hosts pass the shell's light/dark scheme on `px:load` and update it via `px:scheme` on theme changes.
import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { createRouter } from "./router";
import { createThemeModule } from "./modules/theme";
import { proxySrc } from "./sandboxTransport";
import type { ProxyResult, GateMode } from "./selftest/gate";
import { dropAllKept } from "../vault/readCache";
import { listVaults, type VaultRecord } from "../vault/store";
import { forgetComponents } from "./useComponents";

const shell = vi.hoisted(() => ({ origin: null as string | null }));
const inShell = (on: boolean) => {
  if (on) (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  else delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
};
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn((cmd: string) => (cmd === "sandbox_origin" ? Promise.resolve(shell.origin) : Promise.resolve(null))),
}));

const GRANT = {};
const PROXY = "http://127.0.0.1:43210";
const OUT = "http://127.0.0.1:59999";
const VERSION = "1.0.0-test";
const RUNTIME = "wry-test";

type Posted = { msg: unknown; target: string };
function recordPosts(win: Window) {
  const seen: Posted[] = [];
  vi.spyOn(win, "postMessage").mockImplementation(((msg: unknown, target: string) => {
    seen.push({ msg, target });
  }) as typeof window.postMessage);
  return seen;
}
const lastLoad = (seen: Posted[]) =>
  seen.map((p) => p.msg as { px?: string; token?: string; srcdoc?: string }).filter((m) => m.px === "load").at(-1);
const from = (source: Window, data: unknown, origin = "null") =>
  act(() => { window.dispatchEvent(new MessageEvent("message", { data, source, origin })); });

async function seedPass(mode: GateMode, proxy?: ProxyResult, opts: { passedAt?: string; proxyCap?: "failed" | null; running?: boolean } = {}) {
  const { platformName, setProxyRunFacts, storeSelfTest } = await import("./selftest/gate");
  const platform = platformName(navigator.userAgent);
  storeSelfTest({
    platform,
    passedAt: opts.passedAt ?? new Date().toISOString(),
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
    proxyRunning: false,
    proxyMode: proxy ?? null,
  });
}

async function loadAppletFrame(opts: { html?: string; router?: ReturnType<typeof createRouter>; onElement?: (el: HTMLIFrameElement | null) => void } = {}) {
  const { default: AppletFrame, STOPPED_MESSAGE } = await import("./frame");
  const router = opts.router ?? createRouter([createThemeModule({ theme: () => ({ accent: "proxied" }) })]);
  const view = render(<AppletFrame html={opts.html ?? "<p>applet body</p>"} title="Demo" router={router} grant={{}} ready={{ applet: { id: "demo", name: "Demo" } }} onElement={opts.onElement} />);
  return { ...view, STOPPED_MESSAGE };
}

async function proxyHandshake(frame: HTMLIFrameElement) {
  const seen = recordPosts(frame.contentWindow!);
  act(() => { frame.dispatchEvent(new Event("load")); });
  const load = lastLoad(seen);
  if (!load?.token) throw new Error("expected proxy load message with token");
  await from(frame.contentWindow!, { px: "ack", token: load.token });
  await from(frame.contentWindow!, { px: "load", token: load.token });
  return { seen, load };
}

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  inShell(false);
  shell.origin = null;
});
afterEach(() => {
  cleanup();
  for (const v of listVaults()) forgetComponents(v.key);
  dropAllKept();
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("AppletFrame proxy routing and isolation", { timeout: 20_000 }, () => {
  it("loads through the proxy when on Tauri and the proxy self-test passed", async () => {
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed");
    const els: (HTMLIFrameElement | null)[] = [];
    const { container } = await loadAppletFrame({ onElement: (el) => els.push(el) });
    const frame = await waitFor(() => {
      const f = container.querySelector("iframe.applet-frame") as HTMLIFrameElement | null;
      if (!f?.getAttribute("src")) throw new Error("waiting for proxy src");
      return f;
    });
    expect(frame.getAttribute("src")).toBe(proxySrc(PROXY));
    expect(frame.hasAttribute("srcdoc")).toBe(false);
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(els.at(-1)).toBe(frame);

    const { seen, load } = await proxyHandshake(frame);
    expect(load.srcdoc).toContain("<p>applet body</p>");
    expect(seen.every((p) => p.target === "*")).toBe(true);
    expect(seen.map((p) => p.msg)).toContainEqual({ px: "msg", data: expect.objectContaining({ uni: 1, event: "ready" }) });

    // RPC works through the proxy envelope
    await from(frame.contentWindow!, { px: "msg", token: load.token, data: { uni: 1, id: "t1", ns: "theme", method: "get", params: {} } });
    await waitFor(() =>
      expect(seen.map((p) => p.msg)).toContainEqual({ px: "msg", data: expect.objectContaining({ uni: 1, id: "t1", result: { accent: "proxied" } }) }),
    );
  });

  it("tells the smoke check what it took from the frame, and nothing it refused", async () => {
    vi.stubEnv("VITE_APPLET_SMOKE", "1");
    const took: unknown[] = [];
    vi.stubGlobal("__appletSmoke", (el: HTMLIFrameElement, t: unknown) => took.push([el, t]));
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed");
    const { container } = await loadAppletFrame();
    const frame = await waitFor(() => {
      const f = container.querySelector("iframe.applet-frame") as HTMLIFrameElement | null;
      if (!f?.getAttribute("src")) throw new Error("waiting for proxy src");
      return f;
    });
    const { load } = await proxyHandshake(frame);
    expect(took.splice(0)).toEqual([[frame, "ack"]]);
    const win = frame.contentWindow!, drew = { uni: 1, type: "applet-report", report: { status: "ok" } };
    await from(win, drew);
    await from(win, { px: "msg", token: "stale.1", data: drew });
    await from(win, { px: "msg", token: load.token, data: drew }, PROXY);
    await from(win, { px: "msg", token: load.token, data: { ...drew, uni: 2 } });
    await from(win, { px: "msg", token: load.token, data: { ...drew, report: { status: ["ok"] } } });
    await from(win, { px: "ack", token: "stale.1" });
    await from(win, { px: "violation", token: "stale.1", directive: "frame-src", blockedURI: OUT });
    await from(win, { px: "violation", token: load.token, directive: "connect-src", blockedURI: OUT });
    expect(took).toEqual([]);
    await from(win, { px: "msg", token: load.token, data: drew });
    await from(win, { px: "violation", token: load.token, directive: "frame-src", blockedURI: OUT });
    expect(took).toEqual([[frame, expect.objectContaining({ status: "ok" })], [frame, "refused"]]);
  });

  it("also uses the proxy when both srcdoc and proxy passed as approved-code", async () => {
    inShell(true);
    shell.origin = PROXY;
    await seedPass("approved-code", "approved-code");
    const { container } = await loadAppletFrame();
    const frame = await waitFor(() => {
      const f = container.querySelector("iframe.applet-frame") as HTMLIFrameElement | null;
      if (!f?.getAttribute("src")) throw new Error("waiting for proxy src");
      return f;
    });
    expect(frame.getAttribute("src")).toBe(proxySrc(PROXY));
    expect(frame.hasAttribute("srcdoc")).toBe(false);
  });

  it.each([
    ["web build (not in shell)", false, PROXY, "sealed", "sealed"],
    ["no sandbox origin", true, null, "sealed", "sealed"],
    ["proxy never recorded", true, PROXY, "sealed", undefined],
    ["proxy failed", true, PROXY, "sealed", "failed"],
    ["proxy weaker than srcdoc (approved-code < sealed)", true, PROXY, "sealed", "approved-code"],
  ] as const)("keeps srcdoc when %s", async (_label, shellOn, origin, mode, proxy) => {
    inShell(shellOn);
    shell.origin = origin;
    await seedPass(mode, proxy);
    const { container } = await loadAppletFrame();
    const frame = await waitFor(() => {
      const f = container.querySelector("iframe.applet-frame") as HTMLIFrameElement | null;
      if (!f?.getAttribute("srcdoc")) throw new Error("waiting for srcdoc");
      return f;
    });
    expect(frame.hasAttribute("src")).toBe(false);
    expect(frame.getAttribute("srcdoc")).toContain("<p>applet body</p>");
  });

  it("loads through the proxy on a web build told of a sandbox origin", async () => {
    vi.stubGlobal("__SANDBOX_ORIGIN__", "https://frames.example");
    await seedPass("sealed", "sealed");
    const { container } = await loadAppletFrame();
    const frame = container.querySelector("iframe.applet-frame") as HTMLIFrameElement;
    expect(frame.getAttribute("src")).toBe(proxySrc("https://frames.example"));
    expect(frame.hasAttribute("srcdoc")).toBe(false);
  });

  it("a srcdoc applet drawn afresh after it was stopped is told it is ready, and isn't taken for one that left", async () => {
    await seedPass("sealed");
    const { default: AppletFrame } = await import("./frame");
    const violations = await import("./violations");
    const left = vi.spyOn(violations, "loadedAgain");
    const told: unknown[][] = [];
    const onElement = (el: HTMLIFrameElement | null) => {
      if (!el) return;
      const got: unknown[] = [];
      told.push(got);
      Object.defineProperty(el, "contentWindow", { value: { postMessage: (m: unknown) => got.push(m) } });
    };
    const draw = (router: ReturnType<typeof createRouter>) => <AppletFrame html="<p>again</p>" title="Demo" router={router} grant={GRANT} ready={{}} onElement={onElement} />;
    const view = render(draw(createRouter([])));
    const drawn = () => waitFor(() => { const f = view.container.querySelector("iframe.applet-frame"); expect(f?.getAttribute("srcdoc")).toBeTruthy(); return f!; });
    const first = await drawn();
    act(() => { first.dispatchEvent(new Event("load")); });
    act(() => { first.dispatchEvent(new Event("load")); });
    act(() => { document.dispatchEvent(Object.assign(new Event("securitypolicyviolation"), { effectiveDirective: "frame-src", blockedURI: "https://out.example/" })); });
    await waitFor(() => expect(view.getByRole("alert")).toBeTruthy());
    left.mockClear();
    view.rerender(draw(createRouter([])));
    const second = await drawn();
    expect(second).not.toBe(first);
    await waitFor(() => expect(told.at(-1)).toContainEqual(expect.objectContaining({ uni: 1, event: "ready" })));
    expect(left).not.toHaveBeenCalled();
  });

  it("stops on a frame-src violation from the proxy, and ignores forged, stale, or bad-origin violations", async () => {
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed");
    const els: (HTMLIFrameElement | null)[] = [];
    const { container, getByRole, STOPPED_MESSAGE } = await loadAppletFrame({ onElement: (el) => els.push(el) });
    const frame = await waitFor(() => {
      const f = container.querySelector("iframe.applet-frame") as HTMLIFrameElement | null;
      if (!f?.getAttribute("src")) throw new Error("waiting for proxy src");
      return f;
    });
    const { load } = await proxyHandshake(frame);

    // Forged violation wrapped as inner msg, stale token, bad origin, and unwrapped message are ignored.
    await from(frame.contentWindow!, { px: "msg", token: load.token, data: { px: "violation", directive: "frame-src", blockedURI: OUT } });
    await from(frame.contentWindow!, { px: "violation", token: "stale.1", directive: "frame-src", blockedURI: OUT });
    await from(frame.contentWindow!, { px: "violation", token: load.token, directive: "frame-src", blockedURI: OUT }, PROXY);
    await from(frame.contentWindow!, { px: "violation", directive: "connect-src", blockedURI: OUT });
    await from(frame.contentWindow!, { px: "violation", token: load.token, directive: "connect-src", blockedURI: OUT });
    expect(container.querySelector("iframe.applet-frame")).toBe(frame);

    // Real proxy-observed frame-src violation stops the applet and detaches the iframe element.
    await from(frame.contentWindow!, { px: "violation", token: load.token, directive: "frame-src", blockedURI: OUT });
    expect(container.querySelector("iframe.applet-frame")).toBeNull();
    expect(getByRole("alert").textContent).toBe(STOPPED_MESSAGE);
    expect(els.at(-1)).toBeNull();
  });

  it("drops RPC replies from a previous session after reload or router change", async () => {
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed");

    let resolveOld!: (v: unknown) => void;
    const oldRouter = createRouter([{
      namespace: "theme",
      methods: { get: { cap: null, validate: () => ({ ok: true, value: {} }), run: () => new Promise((r) => { resolveOld = r; }) } },
    }]);
    const newRouter = createRouter([createThemeModule({ theme: () => ({ accent: "fresh" }) })]);

    const { default: AppletFrame } = await import("./frame");
    const view = render(<AppletFrame html="<p>rpc</p>" title="Demo" router={oldRouter} grant={{}} ready={{}} />);
    const frame = await waitFor(() => {
      const f = view.container.querySelector("iframe.applet-frame") as HTMLIFrameElement | null;
      if (!f?.getAttribute("src")) throw new Error("waiting for proxy src");
      return f;
    });
    const { seen, load } = await proxyHandshake(frame);

    // Start an async call in session 1.
    await from(frame.contentWindow!, { px: "msg", token: load.token, data: { uni: 1, id: "old-call", ns: "theme", method: "get", params: {} } });
    seen.length = 0;

    // Replace the router (session 2 starts while the same document stays loaded).
    view.rerender(<AppletFrame html="<p>rpc</p>" title="Demo" router={newRouter} grant={{}} ready={{}} />);
    await act(async () => { resolveOld({ accent: "stale" }); await Promise.resolve(); });
    expect(seen.some((p) => (p.msg as { data?: { id?: string } }).data?.id === "old-call")).toBe(false);

    // Current session answers normally.
    await from(frame.contentWindow!, { px: "msg", token: load.token, data: { uni: 1, id: "new-call", ns: "theme", method: "get", params: {} } });
    await waitFor(() =>
      expect(seen.map((p) => p.msg)).toContainEqual({ px: "msg", data: expect.objectContaining({ uni: 1, id: "new-call", result: { accent: "fresh" } }) }),
    );

    // Reloading the proxy iframe rotates the token: messages claiming the old token are ignored.
    seen.length = 0;
    act(() => { frame.dispatchEvent(new Event("load")); });
    const load2 = lastLoad(seen)!;
    expect(load2.token).not.toBe(load.token);
    await from(frame.contentWindow!, { px: "load", token: load2.token });
    seen.length = 0;
    await from(frame.contentWindow!, { px: "msg", token: load.token, data: { uni: 1, id: "old-tok", ns: "theme", method: "get", params: {} } });
    await from(frame.contentWindow!, { px: "msg", token: load2.token, data: { uni: 1, id: "new-tok", ns: "theme", method: "get", params: {} } });
    await waitFor(() =>
      expect(seen.map((p) => p.msg)).toContainEqual({ px: "msg", data: expect.objectContaining({ uni: 1, id: "new-tok", result: { accent: "fresh" } }) }),
    );
    expect(seen.some((p) => (p.msg as { data?: { id?: string } }).data?.id === "old-tok")).toBe(false);
  });

  it("keeps a running host on its latched transport across verdict changes, while new mounts use the new verdict", async () => {
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed");
    const first = await loadAppletFrame();
    const frame1 = await waitFor(() => {
      const f = first.container.querySelector("iframe.applet-frame") as HTMLIFrameElement | null;
      if (!f?.getAttribute("src")) throw new Error("waiting for proxy src");
      return f;
    });
    const { seen } = await proxyHandshake(frame1);
    const loadsBefore = seen.filter((p) => (p.msg as { px?: string }).px === "load").length;

    // In-memory failure and a rerun starting must NOT reload or switch the running applet to srcdoc.
    const { platformName, setProxyRunFacts } = await import("./selftest/gate");
    act(() => {
      setProxyRunFacts({ platform: platformName(navigator.userAgent), version: VERSION, runtime: RUNTIME, gateCap: null, proxyCap: "failed", running: true, proxyMode: "sealed" });
    });
    expect(first.container.querySelector("iframe.applet-frame")).toBe(frame1);
    expect(frame1.getAttribute("src")).toBe(proxySrc(PROXY));
    expect(frame1.hasAttribute("srcdoc")).toBe(false);
    expect(seen.filter((p) => (p.msg as { px?: string }).px === "load").length).toBe(loadsBefore);

    // A newly mounted AppletFrame reads the updated verdict and runs as srcdoc.
    const second = await loadAppletFrame();
    const frame2 = await waitFor(() => {
      const f = second.container.querySelector("iframe.applet-frame") as HTMLIFrameElement | null;
      if (!f?.getAttribute("srcdoc")) throw new Error("waiting for srcdoc on new mount");
      return f;
    });
    expect(frame2.hasAttribute("src")).toBe(false);

    // Turning the proxy verdict back to passing must NOT reload the running srcdoc applet.
    await seedPass("sealed", "sealed");
    expect(second.container.querySelector("iframe.applet-frame")).toBe(frame2);
    expect(frame2.hasAttribute("src")).toBe(false);
  });

  it("ignores a proxy failure written to localStorage by another window", async () => {
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed");
    const { SELFTEST_KEY, proxyAllowedNow } = await import("./selftest/gate");
    const bogus = { ...JSON.parse(localStorage.getItem(SELFTEST_KEY)!), proxy: "failed", failedAt: new Date().toISOString() };
    act(() => {
      localStorage.setItem(SELFTEST_KEY, JSON.stringify(bogus));
      window.dispatchEvent(new StorageEvent("storage", { key: SELFTEST_KEY, newValue: JSON.stringify(bogus) }));
    });
    expect(proxyAllowedNow()).toBe(true);
    const view = await loadAppletFrame();
    const frame = await waitFor(() => {
      const f = view.container.querySelector("iframe.applet-frame") as HTMLIFrameElement | null;
      if (!f?.getAttribute("src")) throw new Error("waiting for proxy src");
      return f;
    });
    expect(frame.getAttribute("src")).toBe(proxySrc(PROXY));
  });

  it("keeps a stopped proxied applet stopped when the verdict changes, until remounted", async () => {
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed");
    const view = await loadAppletFrame();
    const frame = await waitFor(() => {
      const f = view.container.querySelector("iframe.applet-frame") as HTMLIFrameElement | null;
      if (!f?.getAttribute("src")) throw new Error("waiting for proxy src");
      return f;
    });
    const { load } = await proxyHandshake(frame);
    await from(frame.contentWindow!, { px: "violation", token: load.token, directive: "frame-src", blockedURI: OUT });
    expect(view.getByRole("alert").textContent).toBe(view.STOPPED_MESSAGE);

    // An in-memory proxy failure and rerun toggling running must NOT clear stopped or execute in srcdoc.
    const { platformName, setProxyRunFacts } = await import("./selftest/gate");
    act(() => {
      setProxyRunFacts({ platform: platformName(navigator.userAgent), version: VERSION, runtime: RUNTIME, gateCap: null, proxyCap: null, running: true, proxyMode: null });
      setProxyRunFacts({ platform: platformName(navigator.userAgent), version: VERSION, runtime: RUNTIME, gateCap: null, proxyCap: "failed", running: false, proxyMode: null });
    });
    expect(view.container.querySelector("iframe.applet-frame")).toBeNull();
    expect(view.getByRole("alert").textContent).toBe(view.STOPPED_MESSAGE);

    // Explicit user restart (remount) starts fresh on the updated verdict (srcdoc).
    view.unmount();
    const restarted = await loadAppletFrame();
    const f2 = await waitFor(() => {
      const f = restarted.container.querySelector("iframe.applet-frame") as HTMLIFrameElement | null;
      if (!f?.getAttribute("srcdoc")) throw new Error("waiting for srcdoc restart");
      return f;
    });
    expect(f2.hasAttribute("src")).toBe(false);
  });

  it("keeps a stopped srcdoc applet stopped when the proxy verdict later passes", async () => {
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", undefined);
    const view = await loadAppletFrame();
    await waitFor(() => {
      const f = view.container.querySelector("iframe.applet-frame") as HTMLIFrameElement | null;
      if (!f?.getAttribute("srcdoc")) throw new Error("waiting for srcdoc");
      return f;
    });
    act(() => {
      document.dispatchEvent(Object.assign(new Event("securitypolicyviolation"), { effectiveDirective: "frame-src", blockedURI: OUT }));
    });
    await waitFor(() => expect(view.getByRole("alert").textContent).toBeTruthy());
    await seedPass("sealed", "sealed");
    expect(view.container.querySelector("iframe.applet-frame")).toBeNull();
    expect(view.getByRole("alert")).toBeTruthy();
  });

  it("falls back only that mount to srcdoc on a stalled navigation with no load, leaving the window verdict untouched", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed", { passedAt: "2026-12-01T00:00:00.000Z" });
    const { HOST_PROXY_TIMEOUT_MS } = await import("./frame");
    const { sandboxOrigin } = await import("./sandboxTransport");
    await sandboxOrigin();
    const view = await loadAppletFrame();
    const frame = view.container.querySelector("iframe.applet-frame") as HTMLIFrameElement;
    expect(frame.getAttribute("src")).toBe(proxySrc(PROXY));

    // Never dispatch `load`: the navigation hangs indefinitely.
    vi.advanceTimersByTime(HOST_PROXY_TIMEOUT_MS - 1);
    expect(view.container.querySelector("iframe.applet-frame")).toBe(frame);
    expect(frame.getAttribute("src")).toBe(proxySrc(PROXY));

    // Fire the 8 s timer and its plain setTimeout(0) yield.
    vi.advanceTimersByTime(1);
    await act(async () => { vi.runOnlyPendingTimers(); });
    const fallback = view.container.querySelector("iframe.applet-frame") as HTMLIFrameElement;
    expect(fallback.getAttribute("src")).toBeNull();
    expect(fallback.getAttribute("srcdoc")).toContain("<p>applet body</p>");

    const { SELFTEST_KEY, proxyAllowedNow } = await import("./selftest/gate");
    expect(await sandboxOrigin()).toBe(PROXY);
    expect(proxyAllowedNow()).toBe(true);
    expect(warn).not.toHaveBeenCalled();
    const raw = JSON.parse(localStorage.getItem(SELFTEST_KEY)!) as Record<string, unknown>;
    expect(raw.proxy).toBeUndefined();
    expect(raw.failedAt).toBeUndefined();

    // A subsequent mount still gets the proxy.
    const second = await loadAppletFrame();
    const f2 = second.container.querySelector("iframe.applet-frame") as HTMLIFrameElement;
    expect(f2.getAttribute("src")).toBe(proxySrc(PROXY));
    vi.useRealTimers();
  });

  it("falls back locally when a px:ack arrives after the timer, leaving the window verdict untouched", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed", { passedAt: "2026-12-01T00:00:00.000Z" });
    const { HOST_PROXY_TIMEOUT_MS } = await import("./frame");
    const { sandboxOrigin } = await import("./sandboxTransport");
    await sandboxOrigin();
    const view = await loadAppletFrame();
    const frame = view.container.querySelector("iframe.applet-frame") as HTMLIFrameElement;
    const seen = recordPosts(frame.contentWindow!);
    act(() => { frame.dispatchEvent(new Event("load")); });
    const tok = lastLoad(seen)!.token!;

    // Proxy fails to send px:ack before the 8 s timer and setTimeout(0) yield finish.
    vi.advanceTimersByTime(HOST_PROXY_TIMEOUT_MS);
    await act(async () => { vi.runOnlyPendingTimers(); });
    const fallback = view.container.querySelector("iframe.applet-frame") as HTMLIFrameElement;
    expect(fallback.getAttribute("src")).toBeNull();
    expect(fallback.hasAttribute("srcdoc")).toBe(true);

    // Late px:ack arrives after the host already switched to srcdoc.
    await from(frame.contentWindow!, { px: "ack", token: tok });
    const { SELFTEST_KEY, proxyAllowedNow } = await import("./selftest/gate");
    expect(await sandboxOrigin()).toBe(PROXY);
    expect(proxyAllowedNow()).toBe(true);
    expect(warn).not.toHaveBeenCalled();
    const raw = JSON.parse(localStorage.getItem(SELFTEST_KEY)!) as Record<string, unknown>;
    expect(raw.proxy).toBeUndefined();
    expect(raw.failedAt).toBeUndefined();
    vi.useRealTimers();
  });

  it("measures only px:ack (never px:load or applet px:msg), and stays on proxy when slow inner doc follows px:ack", async () => {
    vi.useFakeTimers();
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed");
    const { HOST_PROXY_TIMEOUT_MS } = await import("./frame");
    const { sandboxOrigin } = await import("./sandboxTransport");
    await sandboxOrigin();

    // 1. px:load and px:msg without px:ack must NOT satisfy the handshake timeout.
    const unacked = await loadAppletFrame();
    const f1 = unacked.container.querySelector("iframe.applet-frame") as HTMLIFrameElement;
    const seen1 = recordPosts(f1.contentWindow!);
    act(() => { f1.dispatchEvent(new Event("load")); });
    const tok1 = lastLoad(seen1)!.token!;
    // Forged ack wrapped in px:msg, real px:load, and real inner msg do NOT cancel the ack timeout.
    await from(f1.contentWindow!, { px: "msg", token: tok1, data: { px: "ack", token: tok1 } });
    await from(f1.contentWindow!, { px: "load", token: tok1 });
    await from(f1.contentWindow!, { px: "msg", token: tok1, data: { uni: 1, id: "t1", ns: "theme", method: "get", params: {} } });
    vi.advanceTimersByTime(HOST_PROXY_TIMEOUT_MS);
    await act(async () => { vi.runOnlyPendingTimers(); });
    const fb1 = unacked.container.querySelector("iframe.applet-frame") as HTMLIFrameElement;
    expect(fb1.getAttribute("src")).toBeNull();
    expect(fb1.hasAttribute("srcdoc")).toBe(true);
    const { proxyAllowedNow } = await import("./selftest/gate");
    expect(proxyAllowedNow()).toBe(true);
    unacked.unmount();

    // 2. px:ack followed by a slow inner document (> 8 s without px:load or msg) stays on the proxy.
    const slow = await loadAppletFrame({ html: "<p>slow startup</p>" });
    const f2 = slow.container.querySelector("iframe.applet-frame") as HTMLIFrameElement;
    const seen2 = recordPosts(f2.contentWindow!);
    act(() => { f2.dispatchEvent(new Event("load")); });
    const tok2 = lastLoad(seen2)!.token!;
    await from(f2.contentWindow!, { px: "ack", token: tok2 });
    await act(async () => { vi.advanceTimersByTime(HOST_PROXY_TIMEOUT_MS + 1_500); });
    expect(slow.container.querySelector("iframe.applet-frame")).toBe(f2);
    expect(f2.getAttribute("src")).toBe(proxySrc(PROXY));
    expect(f2.hasAttribute("srcdoc")).toBe(false);
    expect(proxyAllowedNow()).toBe(true);
    vi.useRealTimers();
  });

  it("uses one timer per mount attempt and does not reset it when load arrives late", async () => {
    vi.useFakeTimers();
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed");
    const { HOST_PROXY_TIMEOUT_MS } = await import("./frame");
    const { sandboxOrigin } = await import("./sandboxTransport");
    await sandboxOrigin();
    const view = await loadAppletFrame();
    const frame = view.container.querySelector("iframe.applet-frame") as HTMLIFrameElement;

    // `load` arrives 7 s after proxy `src` was set; without `px:ack`, the original 8 s timer still fires at 8 s total.
    vi.advanceTimersByTime(HOST_PROXY_TIMEOUT_MS - 1_000);
    act(() => { frame.dispatchEvent(new Event("load")); });
    vi.advanceTimersByTime(1_000);
    await act(async () => { vi.runOnlyPendingTimers(); });
    const fallback = view.container.querySelector("iframe.applet-frame") as HTMLIFrameElement;
    expect(fallback.getAttribute("src")).toBeNull();
    expect(fallback.hasAttribute("srcdoc")).toBe(true);
    const { proxyAllowedNow } = await import("./selftest/gate");
    expect(proxyAllowedNow()).toBe(true);
    expect(await sandboxOrigin()).toBe(PROXY);
    vi.useRealTimers();
  });

  it("re-arms the handshake timer when a replacement document triggers a proxy reload", async () => {
    vi.useFakeTimers();
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed");
    const { default: AppletFrame, HOST_PROXY_TIMEOUT_MS } = await import("./frame");
    const { sandboxOrigin } = await import("./sandboxTransport");
    await sandboxOrigin();
    const router = createRouter([createThemeModule({ theme: () => ({ accent: "proxied" }) })]);
    const view = render(<AppletFrame html="<p>first</p>" title="Demo" router={router} grant={{}} ready={{}} />);
    const frame = view.container.querySelector("iframe.applet-frame") as HTMLIFrameElement;
    const seen = recordPosts(frame.contentWindow!);
    act(() => { frame.dispatchEvent(new Event("load")); });
    const tok1 = lastLoad(seen)!.token!;
    // Advance 7.9 s without ack, then replace the document (reloading sandbox.html).
    vi.advanceTimersByTime(HOST_PROXY_TIMEOUT_MS - 100);
    view.rerender(<AppletFrame html="<p>second</p>" title="Demo" router={router} grant={{}} ready={{}} />);
    // Proxy reloads for document 2 and emits a new token.
    const seen2 = recordPosts(frame.contentWindow!);
    act(() => { frame.dispatchEvent(new Event("load")); });
    const tok2 = lastLoad(seen2)!.token!;
    expect(tok2).not.toBe(tok1);
    // 200 ms later (8.1 s after initial mount, past the old timer), stale tok1 ack is ignored
    // and healthy tok2 ack keeps the host on the proxy.
    vi.advanceTimersByTime(200);
    await from(frame.contentWindow!, { px: "ack", token: tok1 });
    await from(frame.contentWindow!, { px: "ack", token: tok2 });
    await act(async () => { vi.advanceTimersByTime(HOST_PROXY_TIMEOUT_MS + 100); });
    expect(view.container.querySelector("iframe.applet-frame")).toBe(frame);
    expect(frame.getAttribute("src")).toBe(proxySrc(PROXY));
    expect(frame.hasAttribute("srcdoc")).toBe(false);
    const { proxyAllowedNow } = await import("./selftest/gate");
    expect(proxyAllowedNow()).toBe(true);
    vi.useRealTimers();
  });

  it("re-arms the handshake timer when a second proxy load arrives after the first timer expired and falls back if unacked", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed", { passedAt: "2026-12-01T00:00:00.000Z" });
    const { HOST_PROXY_TIMEOUT_MS } = await import("./frame");
    const { sandboxOrigin } = await import("./sandboxTransport");
    await sandboxOrigin();
    const view = await loadAppletFrame();
    const frame = view.container.querySelector("iframe.applet-frame") as HTMLIFrameElement;
    const seen = recordPosts(frame.contentWindow!);
    act(() => { frame.dispatchEvent(new Event("load")); });
    const tok1 = lastLoad(seen)!.token!;
    await from(frame.contentWindow!, { px: "ack", token: tok1 });

    // Let the first session's 8 s timer expire harmlessly while the healthy proxy stays mounted.
    await act(async () => { vi.advanceTimersByTime(HOST_PROXY_TIMEOUT_MS + 1_000); });
    expect(view.container.querySelector("iframe.applet-frame")).toBe(frame);
    expect(frame.getAttribute("src")).toBe(proxySrc(PROXY));

    // A later load of the same iframe starts a new session that never acknowledges (a stale tok1 ack is ignored).
    seen.length = 0;
    act(() => { frame.dispatchEvent(new Event("load")); });
    const tok2 = lastLoad(seen)!.token!;
    expect(tok2).not.toBe(tok1);
    await from(frame.contentWindow!, { px: "ack", token: tok1 });

    vi.advanceTimersByTime(HOST_PROXY_TIMEOUT_MS - 1);
    expect(view.container.querySelector("iframe.applet-frame")).toBe(frame);
    expect(frame.getAttribute("src")).toBe(proxySrc(PROXY));

    vi.advanceTimersByTime(1);
    await act(async () => { vi.runOnlyPendingTimers(); });
    const fallback = view.container.querySelector("iframe.applet-frame") as HTMLIFrameElement;
    expect(fallback.getAttribute("src")).toBeNull();
    expect(fallback.getAttribute("srcdoc")).toContain("<p>applet body</p>");
    const { SELFTEST_KEY, proxyAllowedNow } = await import("./selftest/gate");
    const raw = JSON.parse(localStorage.getItem(SELFTEST_KEY)!) as Record<string, unknown>;
    expect(raw.proxy).toBeUndefined();
    expect(raw.failedAt).toBeUndefined();
    expect(proxyAllowedNow()).toBe(true);
    expect(await sandboxOrigin()).toBe(PROXY);
    expect(warn).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("gives a full fresh timer when a second proxy load arrives just before the original deadline", async () => {
    vi.useFakeTimers();
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed");
    const { HOST_PROXY_TIMEOUT_MS } = await import("./frame");
    const { sandboxOrigin } = await import("./sandboxTransport");
    await sandboxOrigin();
    const view = await loadAppletFrame();
    const frame = view.container.querySelector("iframe.applet-frame") as HTMLIFrameElement;
    const seen = recordPosts(frame.contentWindow!);
    act(() => { frame.dispatchEvent(new Event("load")); });
    const tok1 = lastLoad(seen)!.token!;
    await from(frame.contentWindow!, { px: "ack", token: tok1 });

    // Reload just before the original 8 s deadline.
    vi.advanceTimersByTime(HOST_PROXY_TIMEOUT_MS - 100);
    seen.length = 0;
    act(() => { frame.dispatchEvent(new Event("load")); });
    const tok2 = lastLoad(seen)!.token!;
    expect(tok2).not.toBe(tok1);

    // Past the original deadline (8.1 s after mount), the new session still has time left and stays on proxy.
    await act(async () => { vi.advanceTimersByTime(200); });
    expect(view.container.querySelector("iframe.applet-frame")).toBe(frame);
    expect(frame.getAttribute("src")).toBe(proxySrc(PROXY));

    // A healthy px:ack for tok2 keeps the host on proxy; stale tok1 ack was not needed.
    await from(frame.contentWindow!, { px: "ack", token: tok2 });
    await act(async () => { vi.advanceTimersByTime(HOST_PROXY_TIMEOUT_MS + 100); });
    expect(view.container.querySelector("iframe.applet-frame")).toBe(frame);
    expect(frame.getAttribute("src")).toBe(proxySrc(PROXY));
    expect(frame.hasAttribute("srcdoc")).toBe(false);
    vi.useRealTimers();
  });

  it("gives a reload arriving while an expired fallback is queued its full 8 s without waiting for React commit", async () => {
    vi.useFakeTimers();
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed");
    const { HOST_PROXY_TIMEOUT_MS } = await import("./frame");
    const { sandboxOrigin } = await import("./sandboxTransport");
    await sandboxOrigin();
    const view = await loadAppletFrame();
    const frame = view.container.querySelector("iframe.applet-frame") as HTMLIFrameElement;
    const seen = recordPosts(frame.contentWindow!);
    act(() => { frame.dispatchEvent(new Event("load")); });
    const tok1 = lastLoad(seen)!.token!;

    // Fire the 8 s timer so its setTimeout(0) fallback check is queued, but do not run it yet.
    vi.runOnlyPendingTimers();

    // A reload arrives before the queued fallback check runs and before React commits the new attempt state.
    // `onLoad` rotates `sessionTokenRef` synchronously via `sendDoc`, while `px:load` waits for the session effect commit.
    seen.length = 0;
    frame.dispatchEvent(new Event("load"));

    // Run the queued setTimeout(0) fallback check before React flushes proxyAttempt state, then flush React.
    vi.runOnlyPendingTimers();
    await act(async () => {});
    expect(view.container.querySelector("iframe.applet-frame")).toBe(frame);
    expect(frame.getAttribute("src")).toBe(proxySrc(PROXY));
    expect(frame.hasAttribute("srcdoc")).toBe(false);
    const tok2 = lastLoad(seen)!.token!;
    expect(tok2).not.toBe(tok1);

    // The reloaded session keeps its full fresh 8 s window and falls back only after it elapses.
    vi.advanceTimersByTime(HOST_PROXY_TIMEOUT_MS - 1);
    expect(view.container.querySelector("iframe.applet-frame")).toBe(frame);
    expect(frame.getAttribute("src")).toBe(proxySrc(PROXY));
    vi.advanceTimersByTime(1);
    await act(async () => { vi.runOnlyPendingTimers(); });
    const fallback = view.container.querySelector("iframe.applet-frame") as HTMLIFrameElement;
    expect(fallback.getAttribute("src")).toBeNull();
    expect(fallback.getAttribute("srcdoc")).toContain("<p>applet body</p>");
    vi.useRealTimers();
  });

  it("treats a remount's first load after stopping as the initial load, not a reload", async () => {
    vi.useFakeTimers();
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed");
    const { default: AppletFrame, HOST_PROXY_TIMEOUT_MS, STOPPED_MESSAGE } = await import("./frame");
    const { sandboxOrigin } = await import("./sandboxTransport");
    await sandboxOrigin();

    for (const trigger of ["html", "router"] as const) {
      const router = createRouter([createThemeModule({ theme: () => ({ accent: "proxied" }) })]);
      const view = render(<AppletFrame html="<p>first</p>" title="Demo" router={router} grant={{}} ready={{}} />);
      const f1 = view.container.querySelector("iframe.applet-frame") as HTMLIFrameElement;
      const { load } = await proxyHandshake(f1);

      // Stop the proxied frame via a real frame-src violation (unmounts the iframe).
      await from(f1.contentWindow!, { px: "violation", token: load.token, directive: "frame-src", blockedURI: OUT });
      expect(view.container.querySelector("iframe.applet-frame")).toBeNull();
      expect(view.getByRole("alert").textContent).toBe(STOPPED_MESSAGE);

      // Replacing html or router clears stopped and mounts a fresh iframe on the proxy.
      const nextHtml = trigger === "html" ? "<p>second</p>" : "<p>first</p>";
      const nextRouter = trigger === "router" ? createRouter([createThemeModule({ theme: () => ({ accent: "fresh" }) })]) : router;
      view.rerender(<AppletFrame html={nextHtml} title="Demo" router={nextRouter} grant={{}} ready={{}} />);
      const f2 = view.container.querySelector("iframe.applet-frame") as HTMLIFrameElement;
      expect(f2).not.toBe(f1);
      expect(f2.getAttribute("src")).toBe(proxySrc(PROXY));

      // Its first load arrives at 7.9 s without px:ack: it must keep the original 8 s deadline, not restart it.
      vi.advanceTimersByTime(HOST_PROXY_TIMEOUT_MS - 100);
      act(() => { f2.dispatchEvent(new Event("load")); });
      vi.advanceTimersByTime(100);
      await act(async () => { vi.runOnlyPendingTimers(); });
      const fallback = view.container.querySelector("iframe.applet-frame") as HTMLIFrameElement;
      expect(fallback.getAttribute("src")).toBeNull();
      expect(fallback.getAttribute("srcdoc")).toContain(nextHtml);
      view.unmount();
    }
    vi.useRealTimers();
  });

  it("handles px:ack synchronously before the deadline and yields via setTimeout(0) before falling back", async () => {
    vi.useFakeTimers();
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed");
    const { HOST_PROXY_TIMEOUT_MS } = await import("./frame");
    const { sandboxOrigin } = await import("./sandboxTransport");
    await sandboxOrigin();
    const view = await loadAppletFrame();
    const frame = view.container.querySelector("iframe.applet-frame") as HTMLIFrameElement;
    expect(frame.getAttribute("src")).toBe(proxySrc(PROXY));
    const seen = recordPosts(frame.contentWindow!);
    act(() => { frame.dispatchEvent(new Event("load")); });
    const tok = lastLoad(seen)!.token!;

    // Advance just short of HOST_PROXY_TIMEOUT_MS, dispatch px:ack directly without act()/React commit,
    // and let the scheduled timer and yield run.
    vi.advanceTimersByTime(HOST_PROXY_TIMEOUT_MS - 1);
    window.dispatchEvent(new MessageEvent("message", { data: { px: "ack", token: tok }, source: frame.contentWindow, origin: "null" }));
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(view.container.querySelector("iframe.applet-frame")).toBe(frame);
    expect(frame.getAttribute("src")).toBe(proxySrc(PROXY));
    expect(frame.hasAttribute("srcdoc")).toBe(false);
    const { proxyAllowedNow } = await import("./selftest/gate");
    expect(proxyAllowedNow()).toBe(true);
    expect(await sandboxOrigin()).toBe(PROXY);

    // Without px:ack on a new loaded mount, fallback waits for the plain setTimeout(0) yield after HOST_PROXY_TIMEOUT_MS.
    view.unmount();
    const unacked = await loadAppletFrame();
    const f2 = unacked.container.querySelector("iframe.applet-frame") as HTMLIFrameElement;
    const seen2 = recordPosts(f2.contentWindow!);
    act(() => { f2.dispatchEvent(new Event("load")); });
    const tok2 = lastLoad(seen2)!.token!;
    vi.runOnlyPendingTimers();
    // After the 8 s timer fires but before setTimeout(0) runs, the host has not fallen back yet.
    expect(unacked.container.querySelector("iframe.applet-frame")).toBe(f2);
    // An ack arriving before the setTimeout(0) turn saves the mount.
    window.dispatchEvent(new MessageEvent("message", { data: { px: "ack", token: tok2 }, source: f2.contentWindow, origin: "null" }));
    await act(async () => { vi.runOnlyPendingTimers(); });
    expect(unacked.container.querySelector("iframe.applet-frame")).toBe(f2);
    expect(f2.getAttribute("src")).toBe(proxySrc(PROXY));
    expect(proxyAllowedNow()).toBe(true);
    vi.useRealTimers();
  });

  it("clears the timer when Suspense hides before load, and starts a fresh attempt on reveal", async () => {
    vi.useFakeTimers();
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed");
    const { default: AppletFrame, HOST_PROXY_TIMEOUT_MS } = await import("./frame");
    const { sandboxOrigin } = await import("./sandboxTransport");
    await sandboxOrigin();
    const router = createRouter([createThemeModule({ theme: () => ({ accent: "proxied" }) })]);
    const never = new Promise<never>(() => {});
    const Suspender = () => { throw never; };

    const view = render(
      <Suspense fallback={<p>hidden</p>}>
        <AppletFrame html="<p>before load</p>" title="Demo" router={router} grant={{}} ready={{}} />
      </Suspense>,
    );
    const frame = view.container.querySelector("iframe.applet-frame") as HTMLIFrameElement;
    expect(frame.getAttribute("src")).toBe(proxySrc(PROXY));

    // Advance partway, then hide via Suspense before `load` fires.
    vi.advanceTimersByTime(HOST_PROXY_TIMEOUT_MS / 2);
    view.rerender(
      <Suspense fallback={<p>hidden</p>}>
        <AppletFrame html="<p>before load</p>" title="Demo" router={router} grant={{}} ready={{}} />
        <Suspender />
      </Suspense>,
    );
    expect(view.getByText("hidden")).toBeTruthy();

    // Advance well past HOST_PROXY_TIMEOUT_MS while hidden: no timer fires and window verdict stays healthy.
    await act(async () => { vi.advanceTimersByTime(HOST_PROXY_TIMEOUT_MS + 2_000); });
    const { proxyAllowedNow } = await import("./selftest/gate");
    expect(proxyAllowedNow()).toBe(true);
    expect(await sandboxOrigin()).toBe(PROXY);

    // Reveal again: frame stays on the proxy and gets a fresh 8 s attempt.
    view.rerender(
      <Suspense fallback={<p>hidden</p>}>
        <AppletFrame html="<p>before load</p>" title="Demo" router={router} grant={{}} ready={{}} />
      </Suspense>,
    );
    const revealed = view.container.querySelector("iframe.applet-frame") as HTMLIFrameElement;
    expect(revealed.getAttribute("src")).toBe(proxySrc(PROXY));
    const seen = recordPosts(revealed.contentWindow!);
    act(() => { revealed.dispatchEvent(new Event("load")); });
    const tok = lastLoad(seen)!.token!;
    await from(revealed.contentWindow!, { px: "ack", token: tok });
    await act(async () => { vi.advanceTimersByTime(HOST_PROXY_TIMEOUT_MS + 1_000); });
    expect(view.container.querySelector("iframe.applet-frame")).toBe(revealed);
    expect(proxyAllowedNow()).toBe(true);
    vi.useRealTimers();
  });

  it("clears a pending handshake timer and setTimeout(0) yield when Suspense hides after load before px:ack", async () => {
    vi.useFakeTimers();
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed");
    const { default: AppletFrame, HOST_PROXY_TIMEOUT_MS } = await import("./frame");
    const { sandboxOrigin } = await import("./sandboxTransport");
    await sandboxOrigin();
    const router = createRouter([createThemeModule({ theme: () => ({ accent: "proxied" }) })]);
    const never = new Promise<never>(() => {});
    const Suspender = () => { throw never; };

    const view = render(
      <Suspense fallback={<p>hidden</p>}>
        <AppletFrame html="<p>after load</p>" title="Demo" router={router} grant={{}} ready={{}} />
      </Suspense>,
    );
    const frame = view.container.querySelector("iframe.applet-frame") as HTMLIFrameElement;
    act(() => { frame.dispatchEvent(new Event("load")); });
    // Fire the 8 s timer so its setTimeout(0) yield is queued, then hide before the yield executes.
    vi.runOnlyPendingTimers();

    view.rerender(
      <Suspense fallback={<p>hidden</p>}>
        <AppletFrame html="<p>after load</p>" title="Demo" router={router} grant={{}} ready={{}} />
        <Suspender />
      </Suspense>,
    );
    expect(view.getByText("hidden")).toBeTruthy();

    await act(async () => { vi.advanceTimersByTime(2_000); });
    const { proxyAllowedNow } = await import("./selftest/gate");
    expect(proxyAllowedNow()).toBe(true);
    expect(await sandboxOrigin()).toBe(PROXY);

    // Revealing returns to the proxy (the cancelled yield never called fallback()).
    view.rerender(
      <Suspense fallback={<p>hidden</p>}>
        <AppletFrame html="<p>after load</p>" title="Demo" router={router} grant={{}} ready={{}} />
      </Suspense>,
    );
    const revealed = view.container.querySelector("iframe.applet-frame") as HTMLIFrameElement;
    expect(revealed.getAttribute("src")).toBe(proxySrc(PROXY));
    expect(revealed.hasAttribute("srcdoc")).toBe(false);
    // If the revealed navigation stalls, the fresh attempt falls back locally after HOST_PROXY_TIMEOUT_MS.
    vi.advanceTimersByTime(HOST_PROXY_TIMEOUT_MS);
    await act(async () => { vi.runOnlyPendingTimers(); });
    const fallback = view.container.querySelector("iframe.applet-frame") as HTMLIFrameElement;
    expect(fallback.getAttribute("src")).toBeNull();
    expect(fallback.hasAttribute("srcdoc")).toBe(true);
    expect(proxyAllowedNow()).toBe(true);
    vi.useRealTimers();
  });

  it("leaves the window verdict untouched on a local timeout even after markProxyAnswered", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed", { passedAt: "2026-12-01T00:00:00.000Z" });
    const { HOST_PROXY_TIMEOUT_MS } = await import("./frame");
    const { markProxyAnswered, sandboxOrigin } = await import("./sandboxTransport");
    await sandboxOrigin();
    markProxyAnswered();
    const view = await loadAppletFrame();
    const frame = view.container.querySelector("iframe.applet-frame") as HTMLIFrameElement;
    act(() => { frame.dispatchEvent(new Event("load")); });
    vi.advanceTimersByTime(HOST_PROXY_TIMEOUT_MS);
    await act(async () => { vi.runOnlyPendingTimers(); });
    const fallback = view.container.querySelector("iframe.applet-frame") as HTMLIFrameElement;
    expect(fallback.getAttribute("src")).toBeNull();
    expect(fallback.hasAttribute("srcdoc")).toBe(true);
    const { SELFTEST_KEY, proxyAllowedNow } = await import("./selftest/gate");
    const raw = JSON.parse(localStorage.getItem(SELFTEST_KEY)!) as Record<string, unknown>;
    expect(raw.proxy).toBeUndefined();
    expect(raw.failedAt).toBeUndefined();
    expect(proxyAllowedNow()).toBe(true);
    expect(await sandboxOrigin()).toBe(PROXY);
    expect(warn).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("sends the current color scheme on px:load and updates it via px:scheme on theme changes", async () => {
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed");
    const origMatch = window.matchMedia;
    let isDark = true;
    const listeners = new Set<() => void>();
    window.matchMedia = ((q: string) => ({
      matches: isDark && q.includes("prefers-color-scheme: dark"),
      media: q,
      addEventListener: (_: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => true,
      onchange: null,
    })) as unknown as typeof window.matchMedia;
    try {
      const themeStore = await import("../theme/store");
      themeStore._resetThemeStoreForTest();
      const view = await loadAppletFrame();
      const frame = await waitFor(() => {
        const f = view.container.querySelector("iframe.applet-frame") as HTMLIFrameElement | null;
        if (!f?.getAttribute("src")) throw new Error("waiting for proxy src");
        return f;
      });
      const { seen, load } = await proxyHandshake(frame);
      expect((load as { scheme?: string }).scheme).toBe("dark");
      seen.length = 0;
      isDark = false;
      act(() => { listeners.forEach((fn) => fn()); });
      expect(seen.map((p) => p.msg)).toContainEqual({ px: "scheme", scheme: "light" });
    } finally {
      window.matchMedia = origMatch;
    }
  });
});

describe("EmbedIframe proxy routing and isolation", { timeout: 20_000 }, () => {
  const STATS_HTML = "<!doctype html><p>Stats</p>";
  let home: VaultRecord;

  async function renderEmbed(props: Record<string, unknown> = {}) {
    const { fakeHub, appletNote } = await import("./fakeHub.testlib");
    const { deviceGrants } = await import("./grants");
    const { embedKey, embedSubject } = await import("./embeds");
    const { codeHash } = await import("./code");
    const { originOf } = await import("../vault/store");
    ({ recs: { home } } = fakeHub({
      home: [appletNote("stats", "Parachute/Applets/Reading/Stats", STATS_HTML, { extension: "html" }, { app: ["open", "links"] })],
    }));
    const scope = await embedKey({ hub: originOf(home.issuer), vault: home.vault, record: "A-stats", allow: [{ path: "Notes/", verbs: ["read"] }], props, app: ["open", "links"], applet: true });
    deviceGrants().grant(embedSubject(home.key, "A-page", "stats", home.key), scope, await codeHash("html", STATS_HTML), "sealed");
    const { PageEmbeds } = await import("../views/Embeds");
    const view = render(
      <MemoryRouter initialEntries={["/page"]}>
        <Routes>
          <Route path="/page" element={<PageEmbeds host={home} hostNote="A-page" embeds={[{ name: "stats", record: "A-stats", props }]} from={[]} opening="here" />} />
        </Routes>
      </MemoryRouter>,
    );
    return { view, PageEmbeds };
  }

  it("loads through the proxy when available and passed, exchanges RPC, and stops only itself on a violation", async () => {
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed");
    vi.doMock("./selftest/run", () => ({
      useGate: () => "sealed",
      useSelfTestRun: () => ({ running: false, pending: false, last: null, timedOut: false, requested: 0, version: VERSION, runtime: RUNTIME, known: true }),
      runSelfTest: () => {},
      selfTestChecking: () => false,
    }));

    const { view } = await renderEmbed({});
    const frame = await waitFor(() => {
      const f = view.container.querySelector("iframe.embed-frame[title=Stats]") as HTMLIFrameElement | null;
      if (!f?.getAttribute("src")) throw new Error("waiting for embed proxy src");
      return f;
    }, { timeout: 8000 });
    expect(frame.getAttribute("src")).toBe(proxySrc(PROXY));
    expect(frame.hasAttribute("srcdoc")).toBe(false);
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");

    const { seen, load } = await proxyHandshake(frame);
    expect(load.srcdoc).toContain("<p>Stats</p>");
    expect(seen.map((p) => p.msg)).toContainEqual({ px: "msg", data: expect.objectContaining({ uni: 1, event: "ready" }) });

    // RPC works through the proxy envelope.
    await from(frame.contentWindow!, { px: "msg", token: load.token, data: { uni: 1, id: "e1", ns: "theme", method: "get", params: {} } });
    await waitFor(() =>
      expect(seen.map((p) => p.msg)).toContainEqual({ px: "msg", data: expect.objectContaining({ uni: 1, id: "e1", result: expect.any(Object) }) }),
    );

    // Reloading the proxy rotates the token: messages claiming the old token are dropped.
    seen.length = 0;
    act(() => { frame.dispatchEvent(new Event("load")); });
    const load2 = lastLoad(seen)!;
    expect(load2.token).not.toBe(load.token);
    await from(frame.contentWindow!, { px: "load", token: load2.token });
    seen.length = 0;
    await from(frame.contentWindow!, { px: "msg", token: load.token, data: { uni: 1, id: "old-e", ns: "theme", method: "get", params: {} } });
    await from(frame.contentWindow!, { px: "msg", token: load2.token, data: { uni: 1, id: "new-e", ns: "theme", method: "get", params: {} } });
    await waitFor(() =>
      expect(seen.map((p) => p.msg)).toContainEqual({ px: "msg", data: expect.objectContaining({ uni: 1, id: "new-e", result: expect.any(Object) }) }),
    );
    expect(seen.some((p) => (p.msg as { data?: { id?: string } }).data?.id === "old-e")).toBe(false);

    // Forged violation wrapped in px:msg does not stop the embed.
    await from(frame.contentWindow!, { px: "msg", token: load2.token, data: { px: "violation", directive: "frame-src", blockedURI: OUT } });
    expect(view.container.querySelector("iframe.embed-frame")).toBe(frame);

    // Real proxy-observed frame-src violation stops only this embed (not PAGE_STOPPED_MESSAGE).
    await from(frame.contentWindow!, { px: "violation", token: load2.token, directive: "frame-src", blockedURI: OUT });
    expect(view.container.querySelector("iframe.embed-frame")).toBeNull();
    expect(view.getByRole("alert").textContent).toBe("«Stats» tried to leave its sealed frame and was stopped.");
  });

  it("keeps srcdoc when the proxy self-test failed", async () => {
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "failed");
    vi.doMock("./selftest/run", () => ({
      useGate: () => "sealed",
      useSelfTestRun: () => ({ running: false, pending: false, last: null, timedOut: false, requested: 0, version: VERSION, runtime: RUNTIME, known: true }),
      runSelfTest: () => {},
      selfTestChecking: () => false,
    }));

    const { view } = await renderEmbed();
    const frame = await waitFor(() => {
      const f = view.container.querySelector("iframe.embed-frame[title=Stats]") as HTMLIFrameElement | null;
      if (!f?.getAttribute("srcdoc")) throw new Error("waiting for embed srcdoc");
      return f;
    }, { timeout: 8000 });
    expect(frame.hasAttribute("src")).toBe(false);
    expect(frame.getAttribute("srcdoc")).toContain("<p>Stats</p>");
  });

  it("falls back only EmbedIframe to srcdoc on a stalled navigation with no load, leaving the window verdict untouched", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed", { passedAt: "2026-12-01T00:00:00.000Z" });
    const { HOST_PROXY_TIMEOUT_MS } = await import("./frame");
    const { sandboxOrigin } = await import("./sandboxTransport");
    vi.doMock("./selftest/run", () => ({
      useGate: () => "sealed",
      useSelfTestRun: () => ({ running: false, pending: false, last: null, timedOut: false, requested: 0, version: VERSION, runtime: RUNTIME, known: true }),
      runSelfTest: () => {},
      selfTestChecking: () => false,
    }));

    const { view } = await renderEmbed({});
    await waitFor(() => {
      const f = view.container.querySelector("iframe.embed-frame[title=Stats]") as HTMLIFrameElement | null;
      if (!f?.getAttribute("src")) throw new Error("waiting for embed proxy src");
      return f;
    }, { timeout: 8000 });
    // Never dispatch `load`: the navigation stalls.
    await act(async () => { vi.advanceTimersByTime(HOST_PROXY_TIMEOUT_MS + 50); });
    const fallback = await waitFor(() => {
      const f = view.container.querySelector("iframe.embed-frame[title=Stats]") as HTMLIFrameElement | null;
      if (!f?.getAttribute("srcdoc")) throw new Error("waiting for embed srcdoc fallback");
      return f;
    }, { timeout: 8000 });
    expect(fallback.hasAttribute("src")).toBe(false);
    const { SELFTEST_KEY, proxyAllowedNow } = await import("./selftest/gate");
    const raw = JSON.parse(localStorage.getItem(SELFTEST_KEY)!) as Record<string, unknown>;
    expect(raw.proxy).toBeUndefined();
    expect(raw.failedAt).toBeUndefined();
    expect(proxyAllowedNow()).toBe(true);
    expect(await sandboxOrigin()).toBe(PROXY);
    expect(warn).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("falls back only EmbedIframe to srcdoc when the proxy never acknowledges the load, leaving the window verdict untouched", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed", { passedAt: "2026-12-01T00:00:00.000Z" });
    const { HOST_PROXY_TIMEOUT_MS } = await import("./frame");
    const { sandboxOrigin } = await import("./sandboxTransport");
    vi.doMock("./selftest/run", () => ({
      useGate: () => "sealed",
      useSelfTestRun: () => ({ running: false, pending: false, last: null, timedOut: false, requested: 0, version: VERSION, runtime: RUNTIME, known: true }),
      runSelfTest: () => {},
      selfTestChecking: () => false,
    }));

    const { view } = await renderEmbed({});
    const frame = await waitFor(() => {
      const f = view.container.querySelector("iframe.embed-frame[title=Stats]") as HTMLIFrameElement | null;
      if (!f?.getAttribute("src")) throw new Error("waiting for embed proxy src");
      return f;
    }, { timeout: 8000 });
    act(() => { frame.dispatchEvent(new Event("load")); });
    await act(async () => { vi.advanceTimersByTime(HOST_PROXY_TIMEOUT_MS + 50); });
    const fallback = await waitFor(() => {
      const f = view.container.querySelector("iframe.embed-frame[title=Stats]") as HTMLIFrameElement | null;
      if (!f?.getAttribute("srcdoc")) throw new Error("waiting for embed srcdoc fallback");
      return f;
    }, { timeout: 8000 });
    expect(fallback.hasAttribute("src")).toBe(false);
    const { SELFTEST_KEY, proxyAllowedNow } = await import("./selftest/gate");
    const raw = JSON.parse(localStorage.getItem(SELFTEST_KEY)!) as Record<string, unknown>;
    expect(raw.proxy).toBeUndefined();
    expect(raw.failedAt).toBeUndefined();
    expect(proxyAllowedNow()).toBe(true);
    expect(await sandboxOrigin()).toBe(PROXY);
    expect(warn).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("keeps a stopped proxied EmbedIframe stopped when this window records a proxy failure", async () => {
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed");
    vi.doMock("./selftest/run", () => ({
      useGate: () => "sealed",
      useSelfTestRun: () => ({ running: false, pending: false, last: null, timedOut: false, requested: 0, version: VERSION, runtime: RUNTIME, known: true }),
      runSelfTest: () => {},
      selfTestChecking: () => false,
    }));

    const { view } = await renderEmbed({});
    const frame = await waitFor(() => {
      const f = view.container.querySelector("iframe.embed-frame[title=Stats]") as HTMLIFrameElement | null;
      if (!f?.getAttribute("src")) throw new Error("waiting for embed proxy src");
      return f;
    }, { timeout: 8000 });
    const { load } = await proxyHandshake(frame);
    await from(frame.contentWindow!, { px: "violation", token: load.token, directive: "frame-src", blockedURI: OUT });
    expect(view.getByRole("alert").textContent).toBe("«Stats» tried to leave its sealed frame and was stopped.");

    const { platformName, setProxyRunFacts } = await import("./selftest/gate");
    act(() => {
      setProxyRunFacts({ platform: platformName(navigator.userAgent), version: VERSION, runtime: RUNTIME, gateCap: null, proxyCap: "failed", running: false, proxyRunning: false, proxyMode: null });
    });
    expect(view.container.querySelector("iframe.embed-frame")).toBeNull();
    expect(view.getByRole("alert").textContent).toBe("«Stats» tried to leave its sealed frame and was stopped.");
  });
});
