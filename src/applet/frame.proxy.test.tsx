// @vitest-environment jsdom
// Lifecycle tests for useSealedFrame({ via }) (Gemini review round 1: N2):
// - StrictMode and a fast load event between render and passive effect must post only one { px: "load" } message.
// - Re-arming after stopOnViolation unmounted the iframe must not post before the new iframe loads or keep stale answered.
import { StrictMode, useLayoutEffect, useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { createRouter } from "./router";
import { useSealedFrame } from "./frame";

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
const from = (source: Window, data: unknown) => act(() => { window.dispatchEvent(new MessageEvent("message", { data, source, origin: "null" })); });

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
    from(first.contentWindow!, { px: "violation", directive: "frame-src", blockedURI: OUT });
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
});
