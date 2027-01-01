// @vitest-environment jsdom
// Lifecycle tests for useSealedFrame({ via }) (Gemini review round 1: N2):
// - StrictMode and a fast load event between render and passive effect must post only one { px: "load" } message.
// - Re-arming after stopOnViolation unmounted the iframe must not post before the new iframe loads or keep stale answered.
import { StrictMode, Suspense, startTransition, useEffect, useLayoutEffect, useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { createRouter } from "./router";
import { useSealedFrame } from "./frame";
import * as violations from "./violations";

const PROXY = "http://127.0.0.1:43210";
const OUT = "http://127.0.0.1:59999";
const router = createRouter([]);
const grant = {};

type LoadMsg = { px?: string; srcdoc?: string; token?: string };
function recordPosts(win: Window) {
  const seen: LoadMsg[] = [];
  vi.spyOn(win, "postMessage").mockImplementation(((msg: unknown) => { seen.push(msg as LoadMsg); }) as typeof window.postMessage);
  return seen;
}
const loadMsgs = (seen: LoadMsg[]) => seen.filter((m) => m.px === "load");
const from = (source: Window, data: unknown, origin = "null") => act(() => { window.dispatchEvent(new MessageEvent("message", { data, source, origin })); });

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("useSealedFrame proxy lifecycle", () => {
  it("posts only one load message under StrictMode", () => {
    const seen: LoadMsg[] = [];
    const seenWins = new Set<Window>();
    function Host() {
      const { frame, onLoad, src } = useSealedFrame({ srcDoc: "<p>one</p>", router, grant, via: PROXY });
      const attach = (el: HTMLIFrameElement | null) => {
        frame.current = el;
        if (el?.contentWindow && !seenWins.has(el.contentWindow)) {
          seenWins.add(el.contentWindow);
          vi.spyOn(el.contentWindow, "postMessage").mockImplementation(((msg: unknown) => { seen.push(msg as LoadMsg); }) as typeof window.postMessage);
        }
      };
      return <iframe ref={attach} title="strict" src={src} onLoad={onLoad} />;
    }
    const { container } = render(<StrictMode><Host /></StrictMode>);
    const iframe = container.querySelector("iframe")!;
    if (iframe.contentWindow && !seenWins.has(iframe.contentWindow)) {
      seenWins.add(iframe.contentWindow);
      vi.spyOn(iframe.contentWindow, "postMessage").mockImplementation(((msg: unknown) => { seen.push(msg as LoadMsg); }) as typeof window.postMessage);
    }
    act(() => { iframe.dispatchEvent(new Event("load")); });
    expect(loadMsgs(seen)).toHaveLength(1);
  });

  it("posts only one load message if the proxy iframe loads between render and passive effect", () => {
    const seen: LoadMsg[] = [];
    function Host() {
      const { frame, onLoad, src } = useSealedFrame({ srcDoc: "<p>fast</p>", router, grant, via: PROXY });
      const fired = useRef(false);
      // Fires after render commit (when React has painted the element) and before passive useEffects flush.
      useLayoutEffect(() => {
        const el = frame.current;
        if (!el || fired.current) return;
        fired.current = true;
        vi.spyOn(el.contentWindow!, "postMessage").mockImplementation(((msg: unknown) => { seen.push(msg as LoadMsg); }) as typeof window.postMessage);
        el.dispatchEvent(new Event("load"));
      });
      return <iframe ref={frame} title="fast" src={src} onLoad={onLoad} />;
    }
    render(<Host />);
    expect(loadMsgs(seen)).toHaveLength(1);
  });

  it("resets proxyUp and answered when stopOnViolation unmounts the iframe and it later re-mounts", () => {
    const states: { stopped: false | "named" | "unnamed"; answered: boolean }[] = [];
    function Host({ srcDoc }: { srcDoc: string }) {
      const { frame, onLoad, src, stopped, answered } = useSealedFrame({ srcDoc, router, grant, via: PROXY, stopOnViolation: true });
      states.push({ stopped, answered });
      if (stopped) return <p>stopped</p>;
      return <iframe ref={frame} title="stoppable" src={src} onLoad={onLoad} />;
    }
    const view = render(<Host srcDoc="<p>v1</p>" />);
    const first = view.container.querySelector("iframe")!;
    const firstPosts = recordPosts(first.contentWindow!);
    act(() => { first.dispatchEvent(new Event("load")); });
    const firstLoad = loadMsgs(firstPosts);
    expect(firstLoad).toHaveLength(1);
    from(first.contentWindow!, { px: "load", token: firstLoad[0].token });
    expect(states.at(-1)).toEqual({ stopped: false, answered: true });

    // A frame-src violation stops and unmounts the iframe, clearing answered.
    from(first.contentWindow!, { px: "violation", token: firstLoad[0].token, directive: "frame-src", blockedURI: OUT });
    expect(view.container.querySelector("iframe")).toBeNull();
    expect(states.at(-1)).toEqual({ stopped: "named", answered: false });

    // Re-arming with a new document mounts a fresh iframe: no load message before it loads, and answered stays false.
    view.rerender(<Host srcDoc="<p>v2</p>" />);
    const second = view.container.querySelector("iframe")!;
    expect(second).not.toBe(first);
    const secondPosts = recordPosts(second.contentWindow!);
    expect(states.at(-1)).toEqual({ stopped: false, answered: false });
    expect(loadMsgs(firstPosts)).toHaveLength(1);
    expect(loadMsgs(secondPosts)).toHaveLength(0);

    // Once the new iframe loads and answers, the document is sent once and answered flips back to true.
    act(() => { second.dispatchEvent(new Event("load")); });
    const secondLoad = loadMsgs(secondPosts);
    expect(secondLoad).toHaveLength(1);
    expect(secondLoad[0].srcdoc).toBe("<p>v2</p>");
    from(second.contentWindow!, { px: "load", token: secondLoad[0].token });
    expect(states.at(-1)).toEqual({ stopped: false, answered: true });
  });

  it("drops forged px:msg, px:violation, and px:load after a reset, wrong/missing token, non-null origin, or unmount (Codex N1)", () => {
    const violationsSeen: string[] = [];
    const fromFrameSeen: unknown[] = [];
    const states: { answered: boolean }[] = [];
    let latestFromFrame!: (e: MessageEvent) => { data: unknown } | null;

    function Host({ srcDoc }: { srcDoc: string }) {
      const { frame, onLoad, src, answered, fromFrame } = useSealedFrame({
        srcDoc,
        router,
        grant,
        via: PROXY,
        onViolation: (b) => violationsSeen.push(b),
      });
      latestFromFrame = fromFrame;
      states.push({ answered });
      useEffect(() => {
        const listener = (e: MessageEvent) => {
          const msg = fromFrame(e);
          if (msg) fromFrameSeen.push(msg.data);
        };
        window.addEventListener("message", listener);
        return () => window.removeEventListener("message", listener);
      }, [fromFrame]);
      return <iframe ref={frame} title="proxy-n1" src={src} onLoad={onLoad} />;
    }

    const view = render(<Host srcDoc="<p>one</p>" />);
    const iframe = view.container.querySelector("iframe")!;
    const firstPosts = recordPosts(iframe.contentWindow!);
    act(() => { iframe.dispatchEvent(new Event("load")); });
    const liveToken = loadMsgs(firstPosts)[0].token!;
    from(iframe.contentWindow!, { px: "load", token: liveToken });
    expect(states.at(-1)?.answered).toBe(true);

    // While live: missing token, wrong token, or non-"null" origin are all dropped before reaching fromFrame or onViolation.
    from(iframe.contentWindow!, { px: "msg", data: { probe: 1, results: { bad: "missing" } } });
    from(iframe.contentWindow!, { px: "msg", token: "wrong.token", data: { probe: 1, results: { bad: "wrong" } } });
    from(iframe.contentWindow!, { px: "msg", token: liveToken, data: { probe: 1, results: { bad: "origin" } } }, PROXY);
    from(iframe.contentWindow!, { px: "violation", directive: "frame-src", blockedURI: OUT });
    from(iframe.contentWindow!, { px: "violation", token: "wrong.token", directive: "frame-src", blockedURI: OUT });
    from(iframe.contentWindow!, { px: "violation", token: liveToken, directive: "frame-src", blockedURI: OUT }, PROXY);
    expect(fromFrameSeen).toEqual([]);
    expect(violationsSeen).toEqual([]);

    // Non-proxy load resets the session token and answered.
    iframe.setAttribute("src", "http://127.0.0.1:59998/other.html");
    act(() => { iframe.dispatchEvent(new Event("load")); });
    expect(states.at(-1)?.answered).toBe(false);

    // Forged messages from the navigated iframe carrying the previous live token and origin "null" are all dropped.
    from(iframe.contentWindow!, { px: "msg", token: liveToken, data: { probe: 1, results: {} } });
    from(iframe.contentWindow!, { px: "violation", token: liveToken, directive: "frame-src", blockedURI: OUT });
    from(iframe.contentWindow!, { px: "load", token: liveToken });
    expect(states.at(-1)?.answered).toBe(false);
    expect(fromFrameSeen).toEqual([]);
    expect(violationsSeen).toEqual([]);

    // Restoring and reloading mints a new token; unmount clears it so a retained fromFrame drops subsequent messages.
    iframe.setAttribute("src", `${PROXY}/sandbox.html?shell=${encodeURIComponent(location.origin)}`);
    const restoredPosts = recordPosts(iframe.contentWindow!);
    act(() => { iframe.dispatchEvent(new Event("load")); });
    const restoredToken = loadMsgs(restoredPosts)[0].token!;
    expect(restoredToken).not.toBe(liveToken);
    from(iframe.contentWindow!, { px: "load", token: restoredToken });
    expect(states.at(-1)?.answered).toBe(true);
    from(iframe.contentWindow!, { px: "msg", token: restoredToken, data: { ok: 1 } });
    expect(fromFrameSeen).toEqual([{ ok: 1 }]);

    const winBeforeUnmount = iframe.contentWindow!;
    view.unmount();
    expect(latestFromFrame(new MessageEvent("message", { source: winBeforeUnmount, origin: "null", data: { px: "msg", token: restoredToken, data: { after: "unmount" } } }))).toBeNull();
  });

  it("refuses sendDoc and drops messages between a src or via change and the replacement load (Codex N2)", () => {
    const violationsSeen: string[] = [];
    const fromFrameSeen: unknown[] = [];
    const states: { answered: boolean }[] = [];

    function Host({ srcDoc, via = PROXY }: { srcDoc: string; via?: string }) {
      const { frame, onLoad, src, answered, fromFrame } = useSealedFrame({
        srcDoc,
        router,
        grant,
        via,
        onViolation: (b) => violationsSeen.push(b),
      });
      states.push({ answered });
      useEffect(() => {
        const listener = (e: MessageEvent) => {
          const msg = fromFrame(e);
          if (msg) fromFrameSeen.push(msg.data);
        };
        window.addEventListener("message", listener);
        return () => window.removeEventListener("message", listener);
      }, [fromFrame]);
      return <iframe ref={frame} title="proxy-n2" src={src} onLoad={onLoad} />;
    }

    const view = render(<Host srcDoc="<p>one</p>" />);
    const iframe = view.container.querySelector("iframe")!;
    const firstPosts = recordPosts(iframe.contentWindow!);
    act(() => { iframe.dispatchEvent(new Event("load")); });
    const firstToken = loadMsgs(firstPosts)[0].token!;
    from(iframe.contentWindow!, { px: "load", token: firstToken });
    expect(states.at(-1)?.answered).toBe(true);

    // Mutate src to another URL without firing load, then rerender with a new srcDoc: sendDoc must refuse to post.
    iframe.setAttribute("src", "http://127.0.0.1:59998/other.html");
    const badPosts = recordPosts(iframe.contentWindow!);
    view.rerender(<Host srcDoc="<p>two</p>" />);
    expect(loadMsgs(badPosts)).toHaveLength(0);
    expect(states.at(-1)?.answered).toBe(false);

    // Incoming messages carrying the old live token before the replacement load fires must be dropped.
    from(iframe.contentWindow!, { px: "msg", token: firstToken, data: { probe: 1, results: {} } });
    from(iframe.contentWindow!, { px: "violation", token: firstToken, directive: "frame-src", blockedURI: OUT });
    from(iframe.contentWindow!, { px: "load", token: firstToken });
    expect(states.at(-1)?.answered).toBe(false);
    expect(fromFrameSeen).toEqual([]);
    expect(violationsSeen).toEqual([]);

    // Reloading on the matching proxy src works again; changing via before load also clears session and refuses sendDoc.
    const realSrc = `${PROXY}/sandbox.html?shell=${encodeURIComponent(location.origin)}`;
    iframe.setAttribute("src", realSrc);
    const secondPosts = recordPosts(iframe.contentWindow!);
    act(() => { iframe.dispatchEvent(new Event("load")); });
    const secondToken = loadMsgs(secondPosts)[0].token!;
    from(iframe.contentWindow!, { px: "load", token: secondToken });
    expect(states.at(-1)?.answered).toBe(true);

    const otherProxy = "http://127.0.0.1:43211";
    const thirdPosts = recordPosts(iframe.contentWindow!);
    view.rerender(<Host srcDoc="<p>three</p>" via={otherProxy} />);
    expect(states.at(-1)?.answered).toBe(false);
    expect(loadMsgs(thirdPosts)).toHaveLength(0);
    from(iframe.contentWindow!, { px: "msg", token: secondToken, data: { stale: true } });
    expect(fromFrameSeen).toEqual([]);
  });

  it("clears an early load, reloads sandbox.html, and posts one load message under StrictMode", () => {
    const seen: LoadMsg[] = [];
    const states: { answered: boolean }[] = [];
    const seenWins = new Set<Window>();
    let srcSetCount = 0;
    const origSet = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "src")!.set!;
    const origGet = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "src")!.get!;
    function Host() {
      const { frame, onLoad, src, answered } = useSealedFrame({ srcDoc: "<p>strict-fast</p>", router, grant, via: PROXY });
      states.push({ answered });
      const fired = useRef(false);
      const attach = (el: HTMLIFrameElement | null) => {
        frame.current = el;
        if (el && !seenWins.has(el.contentWindow!)) {
          seenWins.add(el.contentWindow!);
          Object.defineProperty(el, "src", {
            configurable: true,
            get() { return origGet.call(this); },
            set(v: string) { srcSetCount++; origSet.call(this, v); },
          });
          vi.spyOn(el.contentWindow!, "postMessage").mockImplementation(((msg: unknown) => { seen.push(msg as LoadMsg); }) as typeof window.postMessage);
        }
      };
      useLayoutEffect(() => {
        const el = frame.current;
        if (!el || fired.current) return;
        fired.current = true;
        el.dispatchEvent(new Event("load"));
      });
      return <iframe ref={attach} title="strict-fast" src={src} onLoad={onLoad} />;
    }
    const { container } = render(<StrictMode><Host /></StrictMode>);
    expect(srcSetCount).toBe(1);
    expect(loadMsgs(seen)).toHaveLength(0);
    const iframe = container.querySelector("iframe")!;
    if (iframe.contentWindow && !seenWins.has(iframe.contentWindow)) {
      seenWins.add(iframe.contentWindow);
      vi.spyOn(iframe.contentWindow, "postMessage").mockImplementation(((msg: unknown) => { seen.push(msg as LoadMsg); }) as typeof window.postMessage);
    }
    act(() => { iframe.dispatchEvent(new Event("load")); });
    const loads = loadMsgs(seen);
    expect(loads).toHaveLength(1);
    from(iframe.contentWindow!, { px: "load", token: loads[0].token });
    expect(states.at(-1)?.answered).toBe(true);
  });

  it("tears down the RPC session when the proxy reloads and rotates the token even with identical srcDoc (Codex N2)", async () => {
    const pending: { closed: () => boolean; resolve: (v: unknown) => void }[] = [];
    const sameRouter = createRouter([{
      namespace: "test",
      methods: {
        slow: {
          cap: null,
          validate: () => ({ ok: true, value: null }),
          run: (_v, _s, ctx) => new Promise((resolve) => { pending.push({ closed: ctx.closed, resolve }); }),
        },
      },
    }]);

    function Host() {
      const { frame, onLoad, src } = useSealedFrame({ srcDoc: "<p>same</p>", router: sameRouter, grant, via: PROXY });
      return <iframe ref={frame} title="proxy-rpc-rotate" src={src} onLoad={onLoad} />;
    }

    const view = render(<Host />);
    const iframe = view.container.querySelector("iframe")!;
    const posts = recordPosts(iframe.contentWindow!);
    act(() => { iframe.dispatchEvent(new Event("load")); });
    const firstToken = loadMsgs(posts)[0].token!;
    from(iframe.contentWindow!, { px: "load", token: firstToken });

    // Start an RPC request on the first document token.
    from(iframe.contentWindow!, { px: "msg", token: firstToken, data: { uni: 1, id: "req-1", ns: "test", method: "slow", params: {} } });
    expect(pending).toHaveLength(1);
    expect(pending[0].closed()).toBe(false);

    // Reload the proxy iframe with the exact same srcDoc, rotating the token.
    posts.length = 0;
    act(() => { iframe.dispatchEvent(new Event("load")); });
    expect(pending[0].closed()).toBe(true);
    const secondToken = loadMsgs(posts)[0].token!;
    expect(secondToken).not.toBe(firstToken);
    from(iframe.contentWindow!, { px: "load", token: secondToken });

    // Resolving the old document's pending request must NOT deliver a reply to the replacement document.
    posts.length = 0;
    await act(async () => { pending[0].resolve({ from: "old-doc" }); await Promise.resolve(); });
    expect(posts.filter((m) => {
      const d = (m as { data?: { id?: string } }).data;
      return m.px === "msg" && d?.id === "req-1";
    })).toEqual([]);

    // A new request reusing id "req-1" on the replacement token gets its own fresh reply.
    from(iframe.contentWindow!, { px: "msg", token: secondToken, data: { uni: 1, id: "req-1", ns: "test", method: "slow", params: {} } });
    expect(pending).toHaveLength(2);
    expect(pending[1].closed()).toBe(false);
    await act(async () => { pending[1].resolve({ from: "new-doc" }); await Promise.resolve(); });
    expect(posts).toContainEqual({ px: "msg", data: { uni: 1, id: "req-1", result: { from: "new-doc" } } });
  });

  it("reloads the proxy iframe and clears docToken on an in-place srcDoc change before delivering the replacement doc", () => {
    const fromFrameSeen: unknown[] = [];
    const states: { answered: boolean }[] = [];
    let latestFromFrame!: (e: MessageEvent) => { data: unknown } | null;

    function Host({ srcDoc }: { srcDoc: string }) {
      const { frame, onLoad, src, answered, fromFrame } = useSealedFrame({ srcDoc, router, grant, via: PROXY });
      latestFromFrame = fromFrame;
      states.push({ answered });
      return <iframe ref={frame} title="proxy-doc-rotate" src={src} onLoad={onLoad} />;
    }

    const view = render(<Host srcDoc="<p>one</p>" />);
    const iframe = view.container.querySelector("iframe")!;
    const realSrc = iframe.getAttribute("src")!;
    let srcSetCount = 0;
    const origSet = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "src")!.set!;
    const origGet = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "src")!.get!;
    Object.defineProperty(iframe, "src", {
      configurable: true,
      get() { return origGet.call(this); },
      set(v: string) { srcSetCount++; origSet.call(this, v); },
    });

    const posts = recordPosts(iframe.contentWindow!);
    act(() => { iframe.dispatchEvent(new Event("load")); });
    const firstToken = loadMsgs(posts)[0].token!;
    from(iframe.contentWindow!, { px: "load", token: firstToken });
    expect(states.at(-1)?.answered).toBe(true);

    // Rerendering with a new srcDoc clears docToken, reloads the proxy iframe (no second px:load to doc one's page), and rejects the old token.
    view.rerender(<Host srcDoc="<p>two</p>" />);
    expect(srcSetCount).toBe(1);
    expect(iframe.getAttribute("src")).toBe(realSrc);
    expect(loadMsgs(posts)).toHaveLength(1);
    expect(states.at(-1)?.answered).toBe(false);

    // A message or load carrying the old docToken is dropped before and after reload.
    const oldMsg = new MessageEvent("message", { source: iframe.contentWindow, origin: "null", data: { px: "msg", token: firstToken, data: { old: true } } });
    expect(latestFromFrame(oldMsg)).toBeNull();
    from(iframe.contentWindow!, { px: "load", token: firstToken });
    expect(states.at(-1)?.answered).toBe(false);

    // Once the reloaded proxy iframe loads, the replacement doc is sent with a fresh docToken.
    const reloadedPosts = recordPosts(iframe.contentWindow!);
    act(() => { iframe.dispatchEvent(new Event("load")); });
    const loads = loadMsgs(reloadedPosts);
    expect(loads).toHaveLength(1);
    expect(loads[0].srcdoc).toBe("<p>two</p>");
    const secondToken = loads[0].token!;
    expect(secondToken).not.toBe(firstToken);

    expect(latestFromFrame(new MessageEvent("message", { source: iframe.contentWindow, origin: "null", data: { px: "msg", token: firstToken, data: { old: true } } }))).toBeNull();
    from(iframe.contentWindow!, { px: "load", token: secondToken });
    expect(states.at(-1)?.answered).toBe(true);
    const newMsg = new MessageEvent("message", { source: iframe.contentWindow, origin: "null", data: { px: "msg", token: secondToken, data: { fresh: true } } });
    const unwrapped = latestFromFrame(newMsg);
    if (unwrapped) fromFrameSeen.push(unwrapped.data);
    expect(fromFrameSeen).toEqual([{ fresh: true }]);
  });
});

describe("useSealedFrame srcdoc arming gap", () => {
  const readyMsgs = (seen: { uni?: number; event?: string }[]) => seen.filter((m) => m.uni === 1 && m.event === "ready");

  function mountWithSiblingLoad(initialDoc: string) {
    const seen: { uni?: number; event?: string }[] = [];
    const seenWins = new Set<Window>();
    const firedDocs = new Set<string>();
    const gapState: { doc: string; hasSrcDoc: boolean }[] = [];
    let iframeEl: HTMLIFrameElement | null = null;
    const loadedAgainSpy = vi.spyOn(violations, "loadedAgain");

    function attach(frameRef: { current: HTMLIFrameElement | null }, el: HTMLIFrameElement | null) {
      frameRef.current = el;
      iframeEl = el;
      if (el?.contentWindow && !seenWins.has(el.contentWindow)) {
        seenWins.add(el.contentWindow);
        vi.spyOn(el.contentWindow, "postMessage").mockImplementation(((msg: unknown) => {
          seen.push(msg as { uni?: number; event?: string });
        }) as typeof window.postMessage);
      }
    }

    function Host({ srcDoc }: { srcDoc: string }) {
      const { frame, onLoad, srcDoc: liveDoc } = useSealedFrame({ srcDoc, router, grant });
      return <iframe ref={(el) => attach(frame, el)} title="srcdoc-gap" srcDoc={liveDoc} onLoad={onLoad} />;
    }

    // Sibling passive effect runs right after Host's session useEffect and before setArmed(srcDoc) commits.
    function FireBlankLoad({ targetDoc }: { targetDoc: string | null }) {
      useEffect(() => {
        if (!targetDoc || firedDocs.has(targetDoc) || !iframeEl) return;
        firedDocs.add(targetDoc);
        gapState.push({ doc: targetDoc, hasSrcDoc: iframeEl.hasAttribute("srcdoc") });
        iframeEl.dispatchEvent(new Event("load"));
      }, [targetDoc]);
      return null;
    }

    const view = render(<><Host srcDoc={initialDoc} /><FireBlankLoad targetDoc={initialDoc} /></>);
    return {
      seen,
      gapState,
      loadedAgainSpy,
      iframe: () => iframeEl!,
      rerenderDoc: (doc: string, fireGap: boolean) => view.rerender(<><Host srcDoc={doc} /><FireBlankLoad targetDoc={fireGap ? doc : null} /></>),
    };
  }

  it("ignores an about:blank load between initial session effect and setArmed commit", () => {
    const h = mountWithSiblingLoad("<p>first</p>");
    expect(h.gapState).toEqual([{ doc: "<p>first</p>", hasSrcDoc: false }]);
    expect(readyMsgs(h.seen)).toHaveLength(0);
    expect(h.iframe().getAttribute("srcdoc")).toBe("<p>first</p>");

    act(() => { h.iframe().dispatchEvent(new Event("load")); });
    expect(readyMsgs(h.seen)).toHaveLength(1);
    expect(h.loadedAgainSpy).not.toHaveBeenCalled();
  });

  it("ignores an about:blank load between an in-place srcDoc change effect and setArmed commit", () => {
    const h = mountWithSiblingLoad("<p>one</p>");
    act(() => { h.iframe().dispatchEvent(new Event("load")); });
    expect(readyMsgs(h.seen)).toHaveLength(1);
    h.seen.length = 0;

    h.rerenderDoc("<p>two</p>", true);
    expect(h.gapState.at(-1)).toEqual({ doc: "<p>two</p>", hasSrcDoc: false });
    expect(readyMsgs(h.seen)).toHaveLength(0);
    expect(h.iframe().getAttribute("srcdoc")).toBe("<p>two</p>");

    act(() => { h.iframe().dispatchEvent(new Event("load")); });
    expect(readyMsgs(h.seen)).toHaveLength(1);
    expect(h.loadedAgainSpy).not.toHaveBeenCalled();
  });

  it("ignores an about:blank load while a setArmed render suspends before committing srcdoc", async () => {
    const seen: { uni?: number; event?: string }[] = [];
    const loadedAgainSpy = vi.spyOn(violations, "loadedAgain");
    let iframeEl: HTMLIFrameElement | null = null;
    let release!: () => void;
    let suspend = true;
    let sawArmedRender = false;
    const gate = new Promise<void>((r) => { release = r; });

    function Host() {
      const { frame, onLoad, srcDoc: liveDoc } = useSealedFrame({ srcDoc: "<p>suspended</p>", router, grant });
      const attach = (el: HTMLIFrameElement | null) => {
        frame.current = el;
        if (el && !iframeEl) {
          iframeEl = el;
          vi.spyOn(el.contentWindow!, "postMessage").mockImplementation(((msg: unknown) => {
            seen.push(msg as { uni?: number; event?: string });
          }) as typeof window.postMessage);
        }
      };
      if (liveDoc !== undefined && suspend) {
        sawArmedRender = true;
        throw gate;
      }
      return <iframe ref={attach} title="srcdoc-suspend" srcDoc={liveDoc} onLoad={onLoad} />;
    }

    render(<Suspense fallback={<p>waiting</p>}><Host /></Suspense>);
    expect(sawArmedRender).toBe(true);
    expect(iframeEl).not.toBeNull();
    expect(iframeEl!.hasAttribute("srcdoc")).toBe(false);

    // An about:blank load fires while the setArmed render is suspended and uncommitted.
    act(() => { iframeEl!.dispatchEvent(new Event("load")); });
    expect(readyMsgs(seen)).toHaveLength(0);
    expect(loadedAgainSpy).not.toHaveBeenCalled();

    // Once the suspended render commits srcdoc and the real document loads, ready fires once with no false second load.
    suspend = false;
    await act(async () => { release(); await gate; });
    expect(iframeEl!.getAttribute("srcdoc")).toBe("<p>suspended</p>");
    // jsdom fires load automatically when srcdoc is applied; dispatch only if it has not yet fired.
    if (readyMsgs(seen).length === 0) act(() => { iframeEl!.dispatchEvent(new Event("load")); });
    expect(loadedAgainSpy).not.toHaveBeenCalled();
    expect(readyMsgs(seen)).toHaveLength(1);
  });

  it("ignores an about:blank load fired during layout effect on an in-place srcDoc change", () => {
    const seen: { uni?: number; event?: string }[] = [];
    const loadedAgainSpy = vi.spyOn(violations, "loadedAgain");
    let iframeEl: HTMLIFrameElement | null = null;
    const sawNoSrcDoc: boolean[] = [];
    const readyAfterLayoutLoad: number[] = [];

    function Host({ srcDoc, fireLayoutLoad }: { srcDoc: string; fireLayoutLoad: boolean }) {
      const { frame, onLoad, srcDoc: liveDoc } = useSealedFrame({ srcDoc, router, grant });
      const attach = (el: HTMLIFrameElement | null) => {
        frame.current = el;
        if (el && !iframeEl) {
          iframeEl = el;
          vi.spyOn(el.contentWindow!, "postMessage").mockImplementation(((msg: unknown) => {
            seen.push(msg as { uni?: number; event?: string });
          }) as typeof window.postMessage);
        }
      };
      useLayoutEffect(() => {
        if (!fireLayoutLoad || !iframeEl) return;
        sawNoSrcDoc.push(iframeEl.hasAttribute("srcdoc"));
        iframeEl.dispatchEvent(new Event("load"));
        readyAfterLayoutLoad.push(readyMsgs(seen).length);
      });
      return <iframe ref={attach} title="srcdoc-layout-change" srcDoc={liveDoc} onLoad={onLoad} />;
    }

    const view = render(<Host srcDoc="<p>one</p>" fireLayoutLoad={false} />);
    act(() => { iframeEl!.dispatchEvent(new Event("load")); });
    expect(readyMsgs(seen)).toHaveLength(1);
    seen.length = 0;

    // Re-rendering with a new srcDoc removes the srcdoc attribute during commit; a layout-phase load fires before passive effects update sessionDocRef.
    view.rerender(<Host srcDoc="<p>two</p>" fireLayoutLoad={true} />);
    expect(sawNoSrcDoc[0]).toBe(false);
    expect(readyAfterLayoutLoad[0]).toBe(0);
    expect(loadedAgainSpy).not.toHaveBeenCalled();

    // Once document two commits and loads, ready fires once with no false second load.
    expect(iframeEl!.getAttribute("srcdoc")).toBe("<p>two</p>");
    if (readyMsgs(seen).length === 0) act(() => { iframeEl!.dispatchEvent(new Event("load")); });
    expect(readyMsgs(seen)).toHaveLength(1);
    expect(loadedAgainSpy).not.toHaveBeenCalled();
  });

  it("accepts the committed srcdoc load when a replacement render is suspended/abandoned", async () => {
    const seen: { uni?: number; event?: string }[] = [];
    const loadedAgainSpy = vi.spyOn(violations, "loadedAgain");
    let iframeEl: HTMLIFrameElement | null = null;
    let release!: () => void;
    let suspend = true;
    let sawTwoRender = false;
    const gate = new Promise<void>((r) => { release = r; });

    function Host({ srcDoc }: { srcDoc: string }) {
      const { frame, onLoad, srcDoc: liveDoc } = useSealedFrame({ srcDoc, router, grant });
      const attach = (el: HTMLIFrameElement | null) => {
        frame.current = el;
        if (el && !iframeEl) {
          iframeEl = el;
          vi.spyOn(el.contentWindow!, "postMessage").mockImplementation(((msg: unknown) => {
            seen.push(msg as { uni?: number; event?: string });
          }) as typeof window.postMessage);
        }
      };
      if (srcDoc === "<p>two</p>" && suspend) {
        sawTwoRender = true;
        throw gate;
      }
      return <iframe ref={attach} title="srcdoc-abandoned" srcDoc={liveDoc} onLoad={onLoad} />;
    }

    const view = render(<Suspense fallback={<p>waiting</p>}><Host srcDoc="<p>one</p>" /></Suspense>);
    expect(iframeEl!.getAttribute("srcdoc")).toBe("<p>one</p>");
    // Start a transition to "<p>two</p>" that suspends after calling useSealedFrame, leaving "<p>one</p>" committed.
    await act(async () => {
      startTransition(() => { view.rerender(<Suspense fallback={<p>waiting</p>}><Host srcDoc="<p>two</p>" /></Suspense>); });
    });
    expect(sawTwoRender).toBe(true);
    expect(iframeEl!.getAttribute("srcdoc")).toBe("<p>one</p>");
    // Committed document one finishes loading while replacement render two is suspended/abandoned.
    seen.length = 0;
    act(() => { iframeEl!.dispatchEvent(new Event("load")); });
    // Either this was doc one's first load (ready sent) or a second load on already-loaded doc one (loadedAgain called).
    expect(readyMsgs(seen).length + loadedAgainSpy.mock.calls.length).toBe(1);
    suspend = false;
    await act(async () => { release(); await gate; });
  });

  it("ignores a proxy load event whose committed src does not match proxySrc(via)", () => {
    function Host() {
      const { frame, onLoad, src } = useSealedFrame({ srcDoc: "<p>one</p>", router, grant, via: PROXY });
      return <iframe ref={frame} title="proxy-src-mismatch" src={src} onLoad={onLoad} />;
    }
    const view = render(<Host />);
    const iframe = view.container.querySelector("iframe")!;
    // Mutate committed src attribute to a non-matching value and spy on its current contentWindow (jsdom replaces contentWindow on src changes).
    const realSrc = iframe.getAttribute("src")!;
    iframe.setAttribute("src", "about:blank");
    const blankPosts = recordPosts(iframe.contentWindow!);
    act(() => { iframe.dispatchEvent(new Event("load")); });
    expect(loadMsgs(blankPosts)).toHaveLength(0);
    // Restore matching committed src and spy on its new contentWindow: document is sent once.
    iframe.setAttribute("src", realSrc);
    const realPosts = recordPosts(iframe.contentWindow!);
    act(() => { iframe.dispatchEvent(new Event("load")); });
    expect(loadMsgs(realPosts)).toHaveLength(1);
  });

  it("accepts a committed proxy px:load message when a replacement srcDoc render is suspended/abandoned", async () => {
    const seen: { px?: string; token?: string; data?: { uni?: number; event?: string } }[] = [];
    let iframeEl: HTMLIFrameElement | null = null;
    let release!: () => void;
    let suspend = true;
    let sawTwoRender = false;
    const gate = new Promise<void>((r) => { release = r; });

    function Host({ srcDoc }: { srcDoc: string }) {
      const { frame, onLoad, src } = useSealedFrame({ srcDoc, router, grant, via: PROXY });
      const attach = (el: HTMLIFrameElement | null) => {
        frame.current = el;
        if (el && !iframeEl) {
          iframeEl = el;
          vi.spyOn(el.contentWindow!, "postMessage").mockImplementation(((msg: unknown) => {
            seen.push(msg as { px?: string; token?: string; data?: { uni?: number; event?: string } });
          }) as typeof window.postMessage);
        }
      };
      if (srcDoc === "<p>two</p>" && suspend) {
        sawTwoRender = true;
        throw gate;
      }
      return <iframe ref={attach} title="proxy-abandoned" src={src} onLoad={onLoad} />;
    }

    const view = render(<Suspense fallback={<p>waiting</p>}><Host srcDoc="<p>one</p>" /></Suspense>);
    act(() => { iframeEl!.dispatchEvent(new Event("load")); });
    const sent = loadMsgs(seen);
    expect(sent).toHaveLength(1);
    await act(async () => {
      startTransition(() => { view.rerender(<Suspense fallback={<p>waiting</p>}><Host srcDoc="<p>two</p>" /></Suspense>); });
    });
    expect(sawTwoRender).toBe(true);
    from(iframeEl!.contentWindow!, { px: "load", token: sent[0].token });
    expect(seen.filter((m) => m.px === "msg" && m.data?.uni === 1 && m.data?.event === "ready")).toHaveLength(1);
    suspend = false;
    await act(async () => { release(); await gate; });
  });

  it("invalidates proxyUp, proxyEl, and answered on non-proxy loads so later srcDoc changes do not post to a mismatched iframe", () => {
    const states: { answered: boolean }[] = [];
    function Host({ srcDoc }: { srcDoc: string }) {
      const { frame, onLoad, src, answered } = useSealedFrame({ srcDoc, router, grant, via: PROXY });
      states.push({ answered });
      return <iframe ref={frame} title="proxy-invalidate" src={src} onLoad={onLoad} />;
    }
    const view = render(<Host srcDoc="<p>one</p>" />);
    const iframe = view.container.querySelector("iframe")!;
    const realSrc = iframe.getAttribute("src")!;
    const firstPosts = recordPosts(iframe.contentWindow!);

    // Initial matching proxy load succeeds and receives px:load.
    act(() => { iframe.dispatchEvent(new Event("load")); });
    const firstLoad = loadMsgs(firstPosts);
    expect(firstLoad).toHaveLength(1);
    from(iframe.contentWindow!, { px: "load", token: firstLoad[0].token });
    expect(states.at(-1)?.answered).toBe(true);

    for (const badSrc of ["about:blank", "http://127.0.0.1:59998/other.html"]) {
      // Navigate iframe to a non-proxy URL and fire load: must clear proxy state and answered.
      iframe.setAttribute("src", badSrc);
      const badPosts = recordPosts(iframe.contentWindow!);
      act(() => { iframe.dispatchEvent(new Event("load")); });
      expect(states.at(-1)?.answered).toBe(false);
      expect(loadMsgs(badPosts)).toHaveLength(0);

      // A subsequent srcDoc change must not post to the mismatched iframe through the passive sendDoc effect.
      view.rerender(<Host srcDoc={`<p>after-${badSrc}</p>`} />);
      expect(loadMsgs(badPosts)).toHaveLength(0);

      // A stale px:load token from before invalidation must be ignored.
      from(iframe.contentWindow!, { px: "load", token: firstLoad[0].token });
      expect(states.at(-1)?.answered).toBe(false);

      // Restoring the matching proxy src and loading sends the latest srcDoc once.
      iframe.setAttribute("src", realSrc);
      const restoredPosts = recordPosts(iframe.contentWindow!);
      act(() => { iframe.dispatchEvent(new Event("load")); });
      const restoredLoad = loadMsgs(restoredPosts);
      expect(restoredLoad).toHaveLength(1);
      expect(restoredLoad[0].srcdoc).toBe(`<p>after-${badSrc}</p>`);
      from(iframe.contentWindow!, { px: "load", token: restoredLoad[0].token });
      expect(states.at(-1)?.answered).toBe(true);
    }
  });

  it("does not leak ready, tokens, or sheet from a suspended srcdoc render into the committed load", async () => {
    type Msg = { uni?: number; event?: string; data?: { launch?: string; theme?: Record<string, string> } };
    const seen: Msg[] = [];
    let iframeEl: HTMLIFrameElement | null = null;
    let release!: () => void;
    let suspend = true;
    let sawSuspended = false;
    const gate = new Promise<void>((r) => { release = r; });

    function Host({ srcDoc, launch, accent, sheet }: { srcDoc: string; launch: string; accent: string; sheet: boolean }) {
      const { frame, onLoad, srcDoc: liveDoc } = useSealedFrame({
        srcDoc,
        router,
        grant,
        ready: { launch },
        tokens: () => ({ "--accent": accent }),
        sheet,
      });
      const attach = (el: HTMLIFrameElement | null) => {
        frame.current = el;
        if (el && !iframeEl) {
          iframeEl = el;
          vi.spyOn(el.contentWindow!, "postMessage").mockImplementation(((msg: unknown) => {
            seen.push(msg as Msg);
          }) as typeof window.postMessage);
        }
      };
      if (launch === "second" && suspend) {
        sawSuspended = true;
        throw gate;
      }
      return <iframe ref={attach} title="srcdoc-ready-isolation" srcDoc={liveDoc} onLoad={onLoad} />;
    }

    const view = render(
      <Suspense fallback={<p>waiting</p>}>
        <Host srcDoc="<p>one</p>" launch="first" accent="first" sheet={false} />
      </Suspense>,
    );
    expect(iframeEl!.getAttribute("srcdoc")).toBe("<p>one</p>");
    await act(async () => {
      startTransition(() => {
        view.rerender(
          <Suspense fallback={<p>waiting</p>}>
            <Host srcDoc="<p>two</p>" launch="second" accent="second" sheet={true} />
          </Suspense>,
        );
      });
    });
    expect(sawSuspended).toBe(true);
    expect(iframeEl!.getAttribute("srcdoc")).toBe("<p>one</p>");

    // Load of committed doc one (jsdom may fire it automatically during act) must receive only committed ready/tokens/sheet.
    if (seen.filter((m) => m.uni === 1 && m.event === "ready").length === 0) {
      act(() => { iframeEl!.dispatchEvent(new Event("load")); });
    }
    const ready = seen.filter((m) => m.uni === 1 && m.event === "ready");
    expect(ready).toHaveLength(1);
    expect(ready[0].data?.launch).toBe("first");
    expect(ready[0].data?.theme).toEqual({ "--accent": "first" });
    expect(seen.filter((m) => m.uni === 1 && m.event === "sheet")).toHaveLength(0);

    // Once the replacement render commits and loads, it receives the new values.
    seen.length = 0;
    suspend = false;
    await act(async () => { release(); await gate; });
    expect(iframeEl!.getAttribute("srcdoc")).toBe("<p>two</p>");
    if (seen.filter((m) => m.uni === 1 && m.event === "ready").length === 0) {
      act(() => { iframeEl!.dispatchEvent(new Event("load")); });
    }
    const ready2 = seen.filter((m) => m.uni === 1 && m.event === "ready");
    expect(ready2).toHaveLength(1);
    expect(ready2[0].data?.launch).toBe("second");
    expect(ready2[0].data?.theme).toEqual({ "--accent": "second" });
    expect(seen.filter((m) => m.uni === 1 && m.event === "sheet")).toHaveLength(1);
  });

  it("does not leak ready, tokens, or sheet from a suspended proxy render into the committed px:load", async () => {
    type Msg = { px?: string; token?: string; data?: { uni?: number; event?: string; data?: { launch?: string; theme?: Record<string, string> } } };
    const seen: Msg[] = [];
    let iframeEl: HTMLIFrameElement | null = null;
    let release!: () => void;
    let suspend = true;
    let sawSuspended = false;
    const gate = new Promise<void>((r) => { release = r; });

    function Host({ srcDoc, launch, accent, sheet }: { srcDoc: string; launch: string; accent: string; sheet: boolean }) {
      const { frame, onLoad, src } = useSealedFrame({
        srcDoc,
        router,
        grant,
        via: PROXY,
        ready: { launch },
        tokens: () => ({ "--accent": accent }),
        sheet,
      });
      const attach = (el: HTMLIFrameElement | null) => {
        frame.current = el;
        if (el && !iframeEl) {
          iframeEl = el;
          vi.spyOn(el.contentWindow!, "postMessage").mockImplementation(((msg: unknown) => {
            seen.push(msg as Msg);
          }) as typeof window.postMessage);
        }
      };
      if (launch === "second" && suspend) {
        sawSuspended = true;
        throw gate;
      }
      return <iframe ref={attach} title="proxy-ready-isolation" src={src} onLoad={onLoad} />;
    }

    const view = render(
      <Suspense fallback={<p>waiting</p>}>
        <Host srcDoc="<p>one</p>" launch="first" accent="first" sheet={false} />
      </Suspense>,
    );
    act(() => { iframeEl!.dispatchEvent(new Event("load")); });
    const sent = loadMsgs(seen);
    expect(sent).toHaveLength(1);

    await act(async () => {
      startTransition(() => {
        view.rerender(
          <Suspense fallback={<p>waiting</p>}>
            <Host srcDoc="<p>two</p>" launch="second" accent="second" sheet={true} />
          </Suspense>,
        );
      });
    });
    expect(sawSuspended).toBe(true);

    from(iframeEl!.contentWindow!, { px: "load", token: sent[0].token });
    const ready = seen.filter((m) => m.px === "msg" && m.data?.uni === 1 && m.data?.event === "ready");
    expect(ready).toHaveLength(1);
    expect(ready[0].data?.data?.launch).toBe("first");
    expect(ready[0].data?.data?.theme).toEqual({ "--accent": "first" });
    expect(seen.filter((m) => m.px === "msg" && m.data?.uni === 1 && m.data?.event === "sheet")).toHaveLength(0);

    suspend = false;
    await act(async () => { release(); await gate; });
    // Committed srcDoc change reloads the proxy iframe (replacing contentWindow in jsdom) so doc two runs in a fresh proxy page.
    expect(loadMsgs(seen)).toHaveLength(1);
    vi.spyOn(iframeEl!.contentWindow!, "postMessage").mockImplementation(((msg: unknown) => {
      seen.push(msg as Msg);
    }) as typeof window.postMessage);
    act(() => { iframeEl!.dispatchEvent(new Event("load")); });
    const sent2 = loadMsgs(seen);
    expect(sent2).toHaveLength(2);
    from(iframeEl!.contentWindow!, { px: "load", token: sent2[1].token });
    const ready2 = seen.filter((m) => m.px === "msg" && m.data?.uni === 1 && m.data?.event === "ready");
    expect(ready2).toHaveLength(2);
    expect(ready2[1].data?.data?.launch).toBe("second");
    expect(ready2[1].data?.data?.theme).toEqual({ "--accent": "second" });
    expect(seen.filter((m) => m.px === "msg" && m.data?.uni === 1 && m.data?.event === "sheet")).toHaveLength(1);
  });

  it("ignores a proxy load that arrives while hidden and reloads from scratch on reveal", async () => {
    let iframeEl: HTMLIFrameElement | null = null;
    let release!: () => void;
    let triggerSuspend!: (v: boolean) => void;
    const gate = new Promise<void>((r) => { release = r; });

    let suspend = false;
    function Blocker() {
      const [, setS] = useState(0);
      triggerSuspend = (v) => { suspend = v; setS((n) => n + 1); };
      if (suspend) throw gate;
      return null;
    }

    function Host() {
      const { frame, onLoad, src, answered } = useSealedFrame({ srcDoc: "<p>after-suspense</p>", router, grant, via: PROXY });
      return <iframe ref={(el) => { frame.current = el; if (el) iframeEl = el; }} data-answered={String(answered)} title="proxy-suspense-hide" src={src} onLoad={onLoad} />;
    }

    const view = render(
      <Suspense fallback={<p>waiting</p>}>
        <Host />
        <Blocker />
      </Suspense>,
    );
    expect(iframeEl).not.toBeNull();
    const realSrc = iframeEl!.getAttribute("src")!;
    let srcSetCount = 0;
    const origSet = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "src")!.set!;
    const origGet = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "src")!.get!;
    Object.defineProperty(iframeEl!, "src", {
      configurable: true,
      get() { return origGet.call(this); },
      set(v: string) { srcSetCount++; origSet.call(this, v); },
    });
    const hiddenPosts = recordPosts(iframeEl!.contentWindow!);

    // Hide the already-mounted Suspense boundary while sandbox.html is still loading.
    act(() => { triggerSuspend(true); });
    expect(view.container.textContent).toBe("waiting");
    expect(iframeEl!.style.display).toBe("none");

    // A proxy load arriving while hidden is ignored.
    act(() => { iframeEl!.dispatchEvent(new Event("load")); });
    expect(loadMsgs(hiddenPosts)).toHaveLength(0);

    // Reveal always reloads sandbox.html from scratch and delivers once the reloaded page loads.
    suspend = false;
    await act(async () => { release(); await gate; });
    expect(iframeEl!.style.display).toBe("");
    expect(srcSetCount).toBe(1);
    expect(iframeEl!.getAttribute("src")).toBe(realSrc);
    expect(iframeEl!.getAttribute("data-answered")).toBe("false");

    const posts = recordPosts(iframeEl!.contentWindow!);
    act(() => { iframeEl!.dispatchEvent(new Event("load")); });
    const loads = loadMsgs(posts);
    expect(loads).toHaveLength(1);
    expect(loads[0].srcdoc).toBe("<p>after-suspense</p>");
    from(iframeEl!.contentWindow!, { px: "load", token: loads[0].token });
    expect(iframeEl!.getAttribute("data-answered")).toBe("true");
  });

  it("reloads the proxy when an already-mounted Suspense boundary reveals without a recorded session", async () => {
    let iframeEl: HTMLIFrameElement | null = null;
    let release!: () => void;
    let triggerSuspend!: (v: boolean) => void;
    const gate = new Promise<void>((r) => { release = r; });

    let suspend = false;
    function Blocker() {
      const [, setS] = useState(0);
      triggerSuspend = (v) => { suspend = v; setS((n) => n + 1); };
      if (suspend) throw gate;
      return null;
    }

    function Host() {
      const { frame, onLoad, src, answered } = useSealedFrame({ srcDoc: "<p>after-suspense-reload</p>", router, grant, via: PROXY });
      return <iframe ref={(el) => { frame.current = el; if (el) iframeEl = el; }} data-answered={String(answered)} title="proxy-suspense-reload" src={src} onLoad={onLoad} />;
    }

    const view = render(
      <Suspense fallback={<p>waiting</p>}>
        <Host />
        <Blocker />
      </Suspense>,
    );
    expect(iframeEl).not.toBeNull();
    const realSrc = iframeEl!.getAttribute("src")!;
    let srcSetCount = 0;
    const origSet = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "src")!.set!;
    const origGet = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "src")!.get!;
    Object.defineProperty(iframeEl!, "src", {
      configurable: true,
      get() { return origGet.call(this); },
      set(v: string) { srcSetCount++; origSet.call(this, v); },
    });

    act(() => { triggerSuspend(true); });
    expect(view.container.textContent).toBe("waiting");
    expect(iframeEl!.style.display).toBe("none");

    // Reveal without a proxy load having been recorded: reload the proxy and deliver once the reloaded page loads.
    suspend = false;
    await act(async () => { release(); await gate; });
    expect(iframeEl!.style.display).toBe("");
    expect(srcSetCount).toBe(1);
    expect(iframeEl!.getAttribute("src")).toBe(realSrc);

    const posts = recordPosts(iframeEl!.contentWindow!);
    act(() => { iframeEl!.dispatchEvent(new Event("load")); });
    const loads = loadMsgs(posts);
    expect(loads).toHaveLength(1);
    expect(loads[0].srcdoc).toBe("<p>after-suspense-reload</p>");
    from(iframeEl!.contentWindow!, { px: "load", token: loads[0].token });
    expect(iframeEl!.getAttribute("data-answered")).toBe("true");
  });

  it("reloads and redelivers the document when hidden after send before acknowledgement, then revealed", async () => {
    let iframeEl: HTMLIFrameElement | null = null;
    let release!: () => void;
    let triggerSuspend!: (v: boolean) => void;
    const gate = new Promise<void>((r) => { release = r; });

    let suspend = false;
    function Blocker() {
      const [, setS] = useState(0);
      triggerSuspend = (v) => { suspend = v; setS((n) => n + 1); };
      if (suspend) throw gate;
      return null;
    }

    function Host() {
      const { frame, onLoad, src, answered } = useSealedFrame({ srcDoc: "<p>lost-ack</p>", router, grant, via: PROXY });
      return <iframe ref={(el) => { frame.current = el; if (el) iframeEl = el; }} data-answered={String(answered)} title="proxy-suspense-lost-ack" src={src} onLoad={onLoad} />;
    }

    const view = render(
      <Suspense fallback={<p>waiting</p>}>
        <Host />
        <Blocker />
      </Suspense>,
    );
    expect(iframeEl).not.toBeNull();
    const realSrc = iframeEl!.getAttribute("src")!;
    let srcSetCount = 0;
    const origSet = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "src")!.set!;
    const origGet = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "src")!.get!;
    Object.defineProperty(iframeEl!, "src", {
      configurable: true,
      get() { return origGet.call(this); },
      set(v: string) { srcSetCount++; origSet.call(this, v); },
    });

    const firstWin = iframeEl!.contentWindow!;
    const firstPosts = recordPosts(firstWin);
    act(() => { iframeEl!.dispatchEvent(new Event("load")); });
    const firstLoads = loadMsgs(firstPosts);
    expect(firstLoads).toHaveLength(1);
    const firstToken = firstLoads[0].token!;
    expect(iframeEl!.getAttribute("data-answered")).toBe("false");

    // Hide after loadInProxy was posted, before the proxy's load acknowledgement arrives.
    act(() => { triggerSuspend(true); });
    expect(view.container.textContent).toBe("waiting");

    // The acknowledgement arrives while hidden and is discarded.
    from(firstWin, { px: "load", token: firstToken });
    expect(iframeEl!.getAttribute("data-answered")).toBe("false");

    // Reveal reloads sandbox.html from scratch and redelivers the document under a fresh token.
    suspend = false;
    await act(async () => { release(); await gate; });
    expect(iframeEl!.style.display).toBe("");
    expect(srcSetCount).toBe(1);
    expect(iframeEl!.getAttribute("src")).toBe(realSrc);
    expect(iframeEl!.getAttribute("data-answered")).toBe("false");

    const secondPosts = recordPosts(iframeEl!.contentWindow!);
    act(() => { iframeEl!.dispatchEvent(new Event("load")); });
    const secondLoads = loadMsgs(secondPosts);
    expect(secondLoads).toHaveLength(1);
    expect(secondLoads[0].srcdoc).toBe("<p>lost-ack</p>");
    const secondToken = secondLoads[0].token!;
    expect(secondToken).not.toBe(firstToken);

    // The old token is ignored; acknowledging the fresh token completes the load and sends ready.
    from(iframeEl!.contentWindow!, { px: "load", token: firstToken });
    expect(iframeEl!.getAttribute("data-answered")).toBe("false");
    from(iframeEl!.contentWindow!, { px: "load", token: secondToken });
    expect(iframeEl!.getAttribute("data-answered")).toBe("true");
    expect(secondPosts.filter((m) => m.px === "msg" && (m as { data?: { uni?: number; event?: string } }).data?.event === "ready")).toHaveLength(1);
  });

  it("drops a violation while hidden, reloads away the old document, and starts a new session on reveal", async () => {
    const pending: { closed: () => boolean; resolve: (v: unknown) => void }[] = [];
    const violationsSeen: string[] = [];
    let latestFromFrame!: (e: MessageEvent) => { data: unknown } | null;
    const rpcRouter = createRouter([{
      namespace: "test",
      methods: {
        slow: {
          cap: null,
          validate: () => ({ ok: true, value: null }),
          run: (_v, _s, ctx) => new Promise((resolve) => { pending.push({ closed: ctx.closed, resolve }); }),
        },
      },
    }]);

    let iframeEl: HTMLIFrameElement | null = null;
    let release!: () => void;
    let triggerSuspend!: (v: boolean) => void;
    const gate = new Promise<void>((r) => { release = r; });

    let suspend = false;
    function Blocker() {
      const [, setS] = useState(0);
      triggerSuspend = (v) => { suspend = v; setS((n) => n + 1); };
      if (suspend) throw gate;
      return null;
    }

    function Host() {
      const { frame, onLoad, src, answered, stopped, fromFrame } = useSealedFrame({
        srcDoc: "<p>violate-while-hidden</p>",
        router: rpcRouter,
        grant,
        via: PROXY,
        stopOnViolation: true,
        onViolation: (b) => violationsSeen.push(b),
      });
      latestFromFrame = fromFrame;
      if (stopped) return <p>stopped:{stopped}</p>;
      return <iframe ref={(el) => { frame.current = el; if (el) iframeEl = el; }} data-answered={String(answered)} title="proxy-suspense-violation" src={src} onLoad={onLoad} />;
    }

    const view = render(
      <Suspense fallback={<p>waiting</p>}>
        <Host />
        <Blocker />
      </Suspense>,
    );
    expect(iframeEl).not.toBeNull();
    const realSrc = iframeEl!.getAttribute("src")!;
    let srcSetCount = 0;
    const origSet = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "src")!.set!;
    const origGet = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "src")!.get!;
    Object.defineProperty(iframeEl!, "src", {
      configurable: true,
      get() { return origGet.call(this); },
      set(v: string) { srcSetCount++; origSet.call(this, v); },
    });

    const firstWin = iframeEl!.contentWindow!;
    const firstPosts = recordPosts(firstWin);
    act(() => { iframeEl!.dispatchEvent(new Event("load")); });
    const firstToken = loadMsgs(firstPosts)[0].token!;
    from(firstWin, { px: "load", token: firstToken });
    expect(iframeEl!.getAttribute("data-answered")).toBe("true");

    // Start an RPC request on the running document before hiding.
    from(firstWin, { px: "msg", token: firstToken, data: { uni: 1, id: "req-1", ns: "test", method: "slow", params: {} } });
    expect(pending).toHaveLength(1);
    expect(pending[0].closed()).toBe(false);

    // Hiding immediately closes the active session.
    act(() => { triggerSuspend(true); });
    expect(view.container.textContent).toBe("waiting");
    expect(pending[0].closed()).toBe(true);

    // A violation and stale reply arriving while hidden are discarded; nothing carries over.
    from(firstWin, { px: "violation", token: firstToken, directive: "frame-src", blockedURI: OUT });
    await act(async () => { pending[0].resolve({ from: "old-doc" }); await Promise.resolve(); });
    expect(violationsSeen).toEqual([]);
    expect(firstPosts.filter((m) => (m as { data?: { id?: string } }).data?.id === "req-1")).toEqual([]);

    // Reveal reloads sandbox.html from scratch: the old document is gone and old token is rejected.
    suspend = false;
    await act(async () => { release(); await gate; });
    expect(view.container.querySelector("iframe")).toBe(iframeEl);
    expect(iframeEl!.style.display).toBe("");
    expect(srcSetCount).toBe(1);
    expect(iframeEl!.getAttribute("src")).toBe(realSrc);
    expect(iframeEl!.getAttribute("data-answered")).toBe("false");
    expect(latestFromFrame(new MessageEvent("message", { source: iframeEl!.contentWindow, origin: "null", data: { px: "msg", token: firstToken, data: { stale: true } } }))).toBeNull();

    // Reload finishes: a fresh document and RPC session run under a new token.
    const secondPosts = recordPosts(iframeEl!.contentWindow!);
    act(() => { iframeEl!.dispatchEvent(new Event("load")); });
    const secondLoads = loadMsgs(secondPosts);
    expect(secondLoads).toHaveLength(1);
    const secondToken = secondLoads[0].token!;
    expect(secondToken).not.toBe(firstToken);
    from(iframeEl!.contentWindow!, { px: "load", token: secondToken });
    expect(iframeEl!.getAttribute("data-answered")).toBe("true");

    from(iframeEl!.contentWindow!, { px: "msg", token: secondToken, data: { uni: 1, id: "req-1", ns: "test", method: "slow", params: {} } });
    expect(pending).toHaveLength(2);
    expect(pending[1].closed()).toBe(false);
    await act(async () => { pending[1].resolve({ from: "new-doc" }); await Promise.resolve(); });
    expect(secondPosts).toContainEqual({ px: "msg", data: { uni: 1, id: "req-1", result: { from: "new-doc" } } });
  });
});
