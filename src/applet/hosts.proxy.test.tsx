// @vitest-environment jsdom
// End-to-end host tests for AppletFrame and EmbedIframe on the sandbox proxy vs srcdoc fallback:
// - Both hosts use the proxy when sandbox_origin answers and the proxy self-test passed for the current gate mode.
// - Both hosts fall back to srcdoc when on web, without a sandbox origin, when proxy hasn't passed, failed, or is weaker than srcdoc.
// - A frame-src violation from a proxied host stops that frame (named); forged/stale/bad-origin messages do not.
// - RPC replies come only from the current session (closed or rotated sessions never answer or accept messages).
// - Cross-window storage revocation switches hosts back to srcdoc.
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

async function seedPass(mode: GateMode, proxy?: ProxyResult) {
  const { platformName, setProxyRunFacts, storeSelfTest } = await import("./selftest/gate");
  const platform = platformName(navigator.userAgent);
  storeSelfTest({
    platform,
    passedAt: new Date().toISOString(),
    appVersion: VERSION,
    userAgent: navigator.userAgent,
    mode,
    runtime: RUNTIME,
    ...(proxy ? { proxy } : {}),
  });
  setProxyRunFacts({ platform, version: VERSION, runtime: RUNTIME, gateCap: null, proxyCap: null, running: false, proxyMode: null });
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
  vi.unstubAllGlobals();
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

  it("falls back to srcdoc if another window records a proxy failure in storage", async () => {
    inShell(true);
    shell.origin = PROXY;
    await seedPass("sealed", "sealed");
    const { container } = await loadAppletFrame();
    await waitFor(() => {
      const f = container.querySelector("iframe.applet-frame") as HTMLIFrameElement | null;
      if (!f?.getAttribute("src")) throw new Error("waiting for proxy src");
    });

    const { SELFTEST_KEY } = await import("./selftest/gate");
    const failed = { ...JSON.parse(localStorage.getItem(SELFTEST_KEY)!), proxy: "failed" };
    act(() => {
      localStorage.setItem(SELFTEST_KEY, JSON.stringify(failed));
      window.dispatchEvent(new StorageEvent("storage", { key: SELFTEST_KEY, newValue: JSON.stringify(failed) }));
    });
    const fallback = await waitFor(() => {
      const f = container.querySelector("iframe.applet-frame") as HTMLIFrameElement | null;
      if (!f?.getAttribute("srcdoc")) throw new Error("waiting for srcdoc fallback");
      return f;
    });
    expect(fallback.hasAttribute("src")).toBe(false);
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
          <Route path="/page" element={<PageEmbeds host={home} hostNote="A-page" embeds={[{ name: "stats", record: "A-stats", props }]} from={[]} />} />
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
});
