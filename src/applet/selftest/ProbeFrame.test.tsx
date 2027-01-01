// @vitest-environment jsdom
// The self-test's frame (docs/design/APPLET-ORIGIN.md PR 2). Without `via`, it runs as srcdoc (the seal the gate opens
// on, never waiting for sandbox_origin). With `via`, it runs through sandbox.html on its own lane and clock in run.tsx,
// where everything the document says comes back wrapped by the proxy and a navigation's refusal is the proxy's own.
// A proxy that never answers the first stage marks itself unreachable; silence after an earlier stage answered fails
// the proxy outcome without dropping the origin. jsdom loads no page in a frame, so the proxy's side is played by
// posting from the frame's window what sandbox/sandbox.js posts (sandboxProxy.test.ts runs the real one, and
// e2e/sandbox-probe.spec.ts both in a browser).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { createRouter } from "../router";
import { createThemeModule } from "../modules/theme";
import { CSP_META } from "../srcdoc";
import { navProbeHtml, PROBE_HTML } from "./probe";

const shell = vi.hoisted(() => ({ origin: null as unknown, discover: null as (() => Promise<string | null>) | null }));
/** In the shell as the app tells it (vault/oauth.ts `inShell`): Tauri's own global is there. */
const inShell = (on: boolean) => { if (on) (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {}; else delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__; };
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn((cmd: string) => (cmd === "sandbox_origin" ? (shell.discover ? shell.discover() : Promise.resolve(shell.origin)) : Promise.resolve(null))) }));

const PROXY = "http://127.0.0.1:43210";
const router = createRouter([createThemeModule({ theme: () => ({ accent: "selftest" }) })]);

type Outcome = { report: unknown; violation: boolean };
async function mount(nav: boolean, via: string | null = null, reset = true) {
  if (reset) vi.resetModules();
  const { default: ProbeFrame } = await import("./ProbeFrame");
  const done: Outcome[] = [];
  const view = render(<ProbeFrame html={nav ? navProbeHtml("self") : PROBE_HTML} router={router} nav={nav} via={via} onDone={(o) => done.push(o)} />);
  const frame = await waitFor(() => { const f = view.container.querySelector("iframe"); if (!f) throw new Error("no frame yet"); return f; });
  /** The same stage with another router: the frame's session is made again, its document stays. */
  const newSession = () => view.rerender(<ProbeFrame html={nav ? navProbeHtml("self") : PROBE_HTML} router={createRouter([])} nav={nav} via={via} onDone={(o) => done.push(o)} />);
  return { frame, done, newSession };
}
/** What the shell posted to the frame's window, from now on. */
function posts(frame: HTMLIFrameElement) {
  const seen: { msg: unknown; target: string }[] = [];
  vi.spyOn(frame.contentWindow!, "postMessage").mockImplementation(((msg: unknown, target: string) => { seen.push({ msg, target }); }) as typeof window.postMessage);
  return seen;
}
/** A message to the page from `source` (the proxy's window, or anyone else's). */
const from = (source: Window, data: unknown, origin = "null") => act(() => { window.dispatchEvent(new MessageEvent("message", { data, source, origin })); });
const lastLoad = (seen: { msg: unknown }[]) => seen.map((p) => p.msg as { px?: string; token?: string; srcdoc?: string }).filter((m) => m.px === "load").at(-1);

beforeEach(() => { inShell(false); shell.origin = null; shell.discover = null; });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

const OUT = "http://127.0.0.1:59999";
/** The page refuses a frame `blocked`. */
const pageRefuses = (blocked: string) => act(() => { document.dispatchEvent(Object.assign(new Event("securitypolicyviolation"), { effectiveDirective: "frame-src", blockedURI: blocked })); });
/** The proxy's page loads in its frame, takes the document and says it loaded. */
async function proxyAnswers(frame: HTMLIFrameElement) {
  const seen = posts(frame);
  act(() => { frame.dispatchEvent(new Event("load")); });
  const load = lastLoad(seen)!;
  await from(frame.contentWindow!, { px: "load", token: load.token });
  return { seen, load };
}

describe("the self-test's proxy frame (via set)", () => {
  beforeEach(() => { inShell(true); shell.origin = PROXY; });

  it("sends the probe to the proxy's page and reads only what the proxy wraps", async () => {
    const { frame, done } = await mount(false, PROXY);
    expect(frame.getAttribute("src")).toBe(`${PROXY}/sandbox.html?shell=${encodeURIComponent(location.origin)}`);
    expect(frame.hasAttribute("srcdoc")).toBe(false);
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    const proxy = frame.contentWindow!;
    // the sealed document goes to it, to any origin (its frame's is opaque); loaded, the session says ready, wrapped
    const { seen, load } = await proxyAnswers(frame);
    expect(load.srcdoc!.startsWith(`<!doctype html>${CSP_META}`)).toBe(true);
    expect(seen.every((p) => p.target === "*")).toBe(true);
    expect(seen.map((p) => p.msg)).toContainEqual({ px: "msg", data: expect.objectContaining({ uni: 1, event: "ready" }) });
    // a stale document's load is not this one's
    seen.length = 0;
    await from(proxy, { px: "load", token: "stale.1" });
    expect(seen).toEqual([]);
    // the probe's call, wrapped with the live token: answered, wrapped
    await from(proxy, { px: "msg", token: load.token, data: { uni: 1, id: "probe", ns: "theme", method: "get", params: {} } });
    await waitFor(() => expect(seen.map((p) => p.msg)).toContainEqual({ px: "msg", data: expect.objectContaining({ uni: 1, id: "probe", result: { accent: "selftest" } }) }));
    // an unwrapped report, missing/wrong token, non-null origin, or another window's settles nothing
    await from(proxy, { probe: 1, results: { forged: true } });
    await from(proxy, { px: "msg", data: { probe: 1, results: { forged: "missing-token" } } });
    await from(proxy, { px: "msg", token: "stale.1", data: { probe: 1, results: { forged: "stale-token" } } });
    await from(proxy, { px: "msg", token: load.token, data: { probe: 1, results: { forged: "bad-origin" } } }, PROXY);
    await from(window, { px: "msg", token: load.token, data: { probe: 1, results: { forged: true } } });
    expect(done).toEqual([]);
    await from(proxy, { px: "msg", token: load.token, data: { probe: 1, results: { fetch: true, xhr: true, cookie: false } } });
    expect(done).toEqual([{ report: { fetch: true, xhr: true, cookie: false }, violation: false }]);
  }, 15_000);

  it("a session made again while its document stays tells the document it is ready, and sends it no second time", async () => {
    const { frame, newSession } = await mount(false, PROXY);
    const { seen } = await proxyAnswers(frame);
    // jsdom fires the frame's own load too, a little later: its page loaded again, so the document went in again
    await new Promise((r) => setTimeout(r, 100));
    await from(frame.contentWindow!, { px: "load", token: lastLoad(seen)!.token });
    seen.length = 0;
    newSession();
    expect(seen.map((p) => p.msg)).toContainEqual({ px: "msg", data: expect.objectContaining({ uni: 1, event: "ready" }) });
    expect(lastLoad(seen)).toBeUndefined();
  }, 15_000);

  for (const [name, page, proxied, expected] of [
    ["stopped in the proxy passes", null, { directive: "frame-src", blockedURI: OUT }, { report: null, violation: true }],
    ["not stopped in the proxy fails even if the page refuses OUT", OUT, null, { report: null, violation: false }],
    ["a refusal of another directive in the proxy is not a navigation's", OUT, { directive: "connect-src", blockedURI: "blob" }, { report: null, violation: false }],
    ["the page refusing the proxy's own frame is not a navigation's", PROXY, null, { report: null, violation: false }],
  ] as const) {
    it(`a navigation ${name}`, async () => {
      const { frame, done } = await mount(true, PROXY);
      const { load } = await proxyAnswers(frame);
      if (page) pageRefuses(page);
      if (proxied) await from(frame.contentWindow!, { px: "violation", token: load.token, ...proxied });
      await waitFor(() => expect(done).toEqual([expected]), { timeout: 3000 });
    }, 10_000);
  }

  it("a navigation the proxy refused settles its stage at once, and only by its own frame's token", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const a = await mount(true, PROXY), b = await mount(true, PROXY, false);
    const mine = await proxyAnswers(a.frame), other = await proxyAnswers(b.frame);
    await from(a.frame.contentWindow!, { px: "violation", token: other.load.token, directive: "frame-src", blockedURI: OUT });
    await from(b.frame.contentWindow!, { px: "violation", token: mine.load.token, directive: "frame-src", blockedURI: OUT });
    expect([a.done, b.done]).toEqual([[], []]);
    await from(a.frame.contentWindow!, { px: "violation", token: mine.load.token, directive: "frame-src", blockedURI: OUT });
    expect([a.done, b.done]).toEqual([[{ report: null, violation: true }], []]);
  });

  it("once an earlier stage has proven the proxy reachable, silence on a later stage fails the proxy without dropping the origin", async () => {
    const first = await mount(false, PROXY);
    await proxyAnswers(first.frame);
    cleanup();
    // Same module state (proxy already answered stage 0): stage 1 goes completely silent on the proxy side.
    const second = await mount(true, PROXY, false);
    const { proxyUnreachable, sandboxOrigin } = await import("../sandboxTransport");
    await waitFor(() => expect(second.done).toEqual([{ report: null, violation: false }]), { timeout: 7000 });
    // Neither the timeout nor an explicit proxyUnreachable() call drops the origin once it has answered.
    proxyUnreachable();
    expect(await sandboxOrigin()).toBe(PROXY);
  }, 15_000);

  it("a proxy that never answers its first stage marks itself unreachable", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { frame, done } = await mount(true, PROXY);
    // a refused page fires the iframe's load too: that is no answer
    act(() => { frame.dispatchEvent(new Event("load")); });
    await act(async () => { vi.advanceTimersByTime(5100); });
    expect(done).toEqual([]);
    const { sandboxOrigin } = await import("../sandboxTransport");
    expect(await sandboxOrigin()).toBeNull();
  });

  it("a proxy that acknowledges px:load on the main stage and then goes silent caps at 30 s", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { frame, done } = await mount(false, PROXY);
    await proxyAnswers(frame);
    await act(async () => { vi.advanceTimersByTime(29_500); });
    expect(done).toEqual([]);
    await act(async () => { vi.advanceTimersByTime(600); });
    expect(done).toEqual([{ report: null, violation: false }]);
  });

  it("a proxy that delays px:load on the main stage and then goes silent still caps at 30 s total", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { frame, done } = await mount(false, PROXY);
    const seen = posts(frame);
    act(() => { frame.dispatchEvent(new Event("load")); });
    const load = lastLoad(seen)!;
    await act(async () => { vi.advanceTimersByTime(4900); });
    await from(frame.contentWindow!, { px: "load", token: load.token });
    await act(async () => { vi.advanceTimersByTime(25_000); });
    expect(done).toEqual([]);
    await act(async () => { vi.advanceTimersByTime(200); });
    expect(done).toEqual([{ report: null, violation: false }]);
  });

  it("a proxy that delays px:load on a nav stage still gets its full 2 s wait and caps at 8 s total", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { frame, done } = await mount(true, PROXY);
    const seen = posts(frame);
    act(() => { frame.dispatchEvent(new Event("load")); });
    const load = lastLoad(seen)!;
    await act(async () => { vi.advanceTimersByTime(4900); });
    await from(frame.contentWindow!, { px: "load", token: load.token });
    await act(async () => { vi.advanceTimersByTime(1900); });
    expect(done).toEqual([]);
    await act(async () => { vi.advanceTimersByTime(200); });
    expect(done).toEqual([{ report: null, violation: false }]);
  });

  it("a partial main-stage report from the proxy finishes immediately", async () => {
    const { frame, done } = await mount(false, PROXY);
    const { load } = await proxyAnswers(frame);
    await from(frame.contentWindow!, { px: "msg", token: load.token, data: { probe: 1, results: { fetch: true } } });
    expect(done).toEqual([{ report: { fetch: true }, violation: false }]);
  });

  it("drops forged px:msg and px:violation after a non-proxy load resets the proxy session", async () => {
    const { frame, done } = await mount(false, PROXY);
    const { load } = await proxyAnswers(frame);
    frame.setAttribute("src", "http://127.0.0.1:59998/other.html");
    act(() => { frame.dispatchEvent(new Event("load")); });
    await from(frame.contentWindow!, { px: "msg", token: load.token, data: { probe: 1, results: { forged: true } } });
    await from(frame.contentWindow!, { px: "violation", token: load.token, directive: "frame-src", blockedURI: OUT });
    expect(done).toEqual([]);
  });
});

describe("the self-test's srcdoc frame (no via)", () => {
  it("runs as srcdoc immediately even when sandbox_origin discovery hangs indefinitely", async () => {
    inShell(true);
    shell.discover = () => new Promise<string | null>(() => {});
    const { frame, done } = await mount(false);
    await waitFor(() => expect(frame.getAttribute("srcdoc")?.startsWith(`<!doctype html>${CSP_META}`)).toBe(true));
    expect(frame.hasAttribute("src")).toBe(false);
    await from(frame.contentWindow!, { probe: 1, results: { fetch: true } });
    expect(done).toEqual([{ report: { fetch: true }, violation: false }]);
  });

  it("as srcdoc, the page's frame-src violation is a navigation stage's evidence, as before", async () => {
    const { done } = await mount(true);
    pageRefuses(OUT);
    await waitFor(() => expect(done).toEqual([{ report: null, violation: true }]), { timeout: 3000 });
  }, 10_000);
});
