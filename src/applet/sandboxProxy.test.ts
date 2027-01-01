// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { NO_DEVICES } from "./srcdoc";

const SANDBOX_HTML = readFileSync(join(process.cwd(), "sandbox/sandbox.html"), "utf8");
const SANDBOX_JS = readFileSync(join(process.cwd(), "sandbox/sandbox.js"), "utf8");

const SHELL_ORIGIN = "http://localhost:1420";
const OTHER_ORIGIN = "http://evil.example:9999";

type Posted = { msg: unknown; targetOrigin: string };

function mountProxy(search = `?shell=${encodeURIComponent(SHELL_ORIGIN)}`) {
  const parsed = new DOMParser().parseFromString(SANDBOX_HTML, "text/html");
  const initialInner = parsed.getElementById("inner") as HTMLIFrameElement;
  const toShell: Posted[] = [];
  const toInner: Posted[] = [];

  const fakeParent = { postMessage: vi.fn((msg: unknown, targetOrigin: string) => { toShell.push({ msg, targetOrigin }); }) } as unknown as Window;
  const stranger = { postMessage: vi.fn() } as unknown as Window;

  function wireFrame(frame: HTMLIFrameElement) {
    const win = { postMessage: vi.fn((msg: unknown, targetOrigin: string) => { toInner.push({ msg, targetOrigin }); }) } as unknown as Window;
    Object.defineProperty(frame, "contentWindow", { value: win, configurable: true });
    const origClone = frame.cloneNode.bind(frame);
    frame.cloneNode = (deep?: boolean) => {
      const cloned = origClone(deep) as HTMLIFrameElement;
      return wireFrame(cloned).frame;
    };
    return { frame, win };
  }

  wireFrame(initialInner);
  const currentInner = () => (parsed.getElementById("inner") as HTMLIFrameElement) ?? initialInner;
  const currentInnerWin = () => currentInner().contentWindow as unknown as Window;

  const listeners = new Map<string, EventListenerOrEventListenerObject[]>();
  const docListeners = new Map<string, EventListenerOrEventListenerObject[]>();

  const fakeWindow = {
    location: { search },
    parent: fakeParent,
    addEventListener(type: string, fn: EventListenerOrEventListenerObject) {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
    dispatch(type: string, event: Event) {
      for (const fn of listeners.get(type) ?? []) {
        if (typeof fn === "function") fn(event);
        else fn.handleEvent(event);
      }
    },
  };
  const fakeDocument = {
    documentElement: parsed.documentElement,
    getElementById: (id: string) => parsed.getElementById(id),
    addEventListener(type: string, fn: EventListenerOrEventListenerObject) {
      const list = docListeners.get(type) ?? [];
      list.push(fn);
      docListeners.set(type, list);
    },
    removeEventListener(type: string, fn: EventListenerOrEventListenerObject) {
      const list = docListeners.get(type);
      if (!list) return;
      docListeners.set(type, list.filter((f) => f !== fn));
    },
    dispatch(type: string, event: Event) {
      for (const fn of [...(docListeners.get(type) ?? [])]) {
        if (typeof fn === "function") fn(event);
        else fn.handleEvent(event);
      }
    },
  };

  new Function("window", "document", SANDBOX_JS)(fakeWindow, fakeDocument);

  const sendMessage = (source: unknown, origin: string, data: unknown) => {
    fakeWindow.dispatch("message", { source, origin, data } as unknown as Event);
  };
  const fireInnerLoad = (frame: HTMLIFrameElement = currentInner()) => frame.dispatchEvent(new Event("load"));
  const fireViolation = (effectiveDirective: string, blockedURI: string, violatedDirective = "") => {
    fakeDocument.dispatch("securitypolicyviolation", { effectiveDirective, violatedDirective, blockedURI } as unknown as Event);
  };

  return {
    get inner() { return currentInner(); },
    get fakeInner() { return currentInnerWin(); },
    root: parsed.documentElement,
    fakeParent,
    stranger,
    fakeWindow,
    toShell,
    toInner,
    sendMessage,
    fireInnerLoad,
    fireViolation,
  };
}

describe("sandbox/sandbox.html", () => {
  it("keeps the inner iframe strictly sealed and loads ./sandbox.js without a meta CSP", () => {
    expect(SANDBOX_HTML).toContain('<script src="./sandbox.js"></script>');
    expect(SANDBOX_HTML).toContain('<meta name="color-scheme" content="light dark">');
    expect(SANDBOX_HTML).toContain("background: transparent;");
    expect(SANDBOX_HTML).not.toMatch(/http-equiv=["']Content-Security-Policy["']/i);
    const tag = /<iframe\b[^>]*>/i.exec(SANDBOX_HTML)?.[0] ?? "";
    expect(tag).toMatch(/\bsandbox="allow-scripts"/);
    expect(tag).not.toMatch(/allow-same-origin|allow-top-navigation|allow-popups|allow-forms/);
    expect(tag).toContain(`allow="${NO_DEVICES}"`);
    expect(tag).toMatch(/\breferrerpolicy="no-referrer"/i);
  });
});

describe("sandbox/sandbox.js relay", () => {
  it("loads srcdoc from the shell, ignores initial about:blank load, and emits load with optional token", () => {
    const px = mountProxy();
    px.fireInnerLoad();
    expect(px.toShell).toEqual([]);

    px.sendMessage(px.fakeParent, SHELL_ORIGIN, { px: "load", srcdoc: "<!doctype html><p>hi</p>", token: "tok-1" });
    expect(px.inner.srcdoc).toBe("<!doctype html><p>hi</p>");

    px.fireInnerLoad();
    px.fireInnerLoad();
    expect(px.toShell).toEqual([
      { msg: { px: "ack", token: "tok-1" }, targetOrigin: SHELL_ORIGIN },
      { msg: { px: "load", token: "tok-1" }, targetOrigin: SHELL_ORIGIN },
      { msg: { px: "load", token: "tok-1" }, targetOrigin: SHELL_ORIGIN },
    ]);

    const untokened = mountProxy();
    untokened.sendMessage(untokened.fakeParent, SHELL_ORIGIN, { px: "load", srcdoc: "<p>no token</p>" });
    untokened.fireInnerLoad();
    expect(untokened.toShell).toEqual([
      { msg: { px: "ack" }, targetOrigin: SHELL_ORIGIN },
      { msg: { px: "load" }, targetOrigin: SHELL_ORIGIN },
    ]);
  });

  it("emits px:ack before assigning srcdoc, never on rejected loads, and wraps forged ack from the inner frame", () => {
    const px = mountProxy();
    const order: string[] = [];
    const origClone = px.inner.cloneNode.bind(px.inner);
    px.inner.cloneNode = (deep?: boolean) => {
      const cloned = origClone(deep) as HTMLIFrameElement;
      let val = "";
      Object.defineProperty(cloned, "srcdoc", {
        configurable: true,
        get: () => val,
        set: (next: string) => { order.push(`srcdoc:${next}`); val = next; },
      });
      const win = { postMessage: vi.fn() } as unknown as Window;
      Object.defineProperty(cloned, "contentWindow", { value: win, configurable: true });
      return cloned;
    };
    const origPost = px.fakeParent.postMessage as unknown as (m: unknown, t: string) => void;
    px.fakeParent.postMessage = vi.fn((msg: unknown, targetOrigin: string) => {
      order.push(`post:${(msg as { px?: string }).px}`);
      origPost(msg, targetOrigin);
    }) as unknown as typeof window.postMessage;

    px.sendMessage(px.fakeParent, SHELL_ORIGIN, { px: "load", srcdoc: "<p>slow</p>", token: "tok-ack" });
    expect(order).toEqual(["post:ack", "srcdoc:<p>slow</p>"]);
    expect(px.toShell).toEqual([{ msg: { px: "ack", token: "tok-ack" }, targetOrigin: SHELL_ORIGIN }]);

    // Rejected second load does not emit another ack.
    px.sendMessage(px.fakeParent, SHELL_ORIGIN, { px: "load", srcdoc: "<p>dup</p>", token: "tok-dup" });
    expect(px.toShell).toHaveLength(1);

    // Inner frame cannot forge top-level px:ack.
    px.sendMessage(px.fakeInner, "null", { px: "ack", token: "tok-ack" });
    expect(px.toShell[1]).toEqual({ msg: { px: "msg", token: "tok-ack", data: { px: "ack", token: "tok-ack" } }, targetOrigin: SHELL_ORIGIN });
  });

  it("wraps every inner frame message in { px: 'msg', data } so forged violation/load cannot spoof", () => {
    const px = mountProxy();
    const forgedViolation = { px: "violation", directive: "frame-src", blockedURI: "http://127.0.0.1:59999/selftest-nav" };
    const forgedLoad = { px: "load", token: "spoof" };

    // Before any document is bound, messages from the empty inner iframe are ignored.
    px.sendMessage(px.fakeInner, "null", forgedViolation);
    expect(px.toShell).toEqual([]);

    px.sendMessage(px.fakeParent, SHELL_ORIGIN, { px: "load", srcdoc: "<p>hi</p>", token: "tok-1" });
    px.toShell.length = 0;
    px.sendMessage(px.fakeInner, "null", forgedViolation);
    px.sendMessage(px.fakeInner, "null", forgedLoad);
    px.sendMessage(px.fakeInner, "null", { uni: 1, id: "1", ns: "theme", method: "get", params: {} });

    expect(px.toShell).toEqual([
      { msg: { px: "msg", token: "tok-1", data: forgedViolation }, targetOrigin: SHELL_ORIGIN },
      { msg: { px: "msg", token: "tok-1", data: forgedLoad }, targetOrigin: SHELL_ORIGIN },
      { msg: { px: "msg", token: "tok-1", data: { uni: 1, id: "1", ns: "theme", method: "get", params: {} } }, targetOrigin: SHELL_ORIGIN },
    ]);
  });

  it("relays proxy-observed securitypolicyviolation events separately", () => {
    const px = mountProxy();
    px.fireViolation("frame-src", "http://127.0.0.1:59999/selftest-nav");
    px.fireViolation("", "http://127.0.0.1:59999/fallback", "frame-src");
    expect(px.toShell).toEqual([
      { msg: { px: "violation", directive: "frame-src", blockedURI: "http://127.0.0.1:59999/selftest-nav" }, targetOrigin: SHELL_ORIGIN },
      { msg: { px: "violation", directive: "frame-src", blockedURI: "http://127.0.0.1:59999/fallback" }, targetOrigin: SHELL_ORIGIN },
    ]);
  });

  it("drops messages from wrong sources and wrong origins", () => {
    const px = mountProxy();
    px.sendMessage(px.stranger, SHELL_ORIGIN, { px: "load", srcdoc: "<p>bad</p>" });
    px.sendMessage(null, SHELL_ORIGIN, { px: "load", srcdoc: "<p>bad</p>" });
    px.sendMessage(px.fakeWindow, SHELL_ORIGIN, { px: "load", srcdoc: "<p>bad</p>" });
    px.sendMessage(px.fakeParent, OTHER_ORIGIN, { px: "load", srcdoc: "<p>bad</p>" });
    px.sendMessage(px.fakeParent, "null", { px: "load", srcdoc: "<p>bad</p>" });
    px.sendMessage(px.fakeParent, SHELL_ORIGIN, { px: "violation", directive: "frame-src", blockedURI: "x" });
    px.sendMessage(px.fakeParent, SHELL_ORIGIN, "not-an-object");
    px.sendMessage(px.fakeParent, SHELL_ORIGIN, ["px", "load"]);
    expect(px.inner.srcdoc).toBe("");
    expect(px.toInner).toEqual([]);
    expect(px.toShell).toEqual([]);
  });

  it("forwards ArrayBuffer payloads in both directions without corruption", () => {
    const px = mountProxy();
    const down = new Uint8Array([0, 1, 127, 128, 255]).buffer;
    const up = new Uint8Array([42, 99, 200]).buffer;

    // Messages before loadDoc are ignored.
    px.sendMessage(px.fakeParent, SHELL_ORIGIN, { px: "msg", data: { kind: "early", body: down } });
    expect(px.toInner).toEqual([]);

    px.sendMessage(px.fakeParent, SHELL_ORIGIN, { px: "load", srcdoc: "<p>buf</p>", token: "tok-buf" });
    px.toShell.length = 0;
    px.sendMessage(px.fakeParent, SHELL_ORIGIN, { px: "msg", data: { kind: "upload", body: down } });
    expect(px.toInner).toHaveLength(1);
    const downMsg = px.toInner[0].msg as { kind: string; body: ArrayBuffer };
    expect(px.toInner[0].targetOrigin).toBe("*");
    expect(downMsg.body).toBeInstanceOf(ArrayBuffer);
    expect([...new Uint8Array(downMsg.body)]).toEqual([0, 1, 127, 128, 255]);

    px.sendMessage(px.fakeInner, "null", { kind: "reply", body: up });
    expect(px.toShell).toHaveLength(1);
    const upEnvelope = px.toShell[0].msg as { px: string; token: string; data: { kind: string; body: ArrayBuffer } };
    expect(upEnvelope.px).toBe("msg");
    expect(upEnvelope.token).toBe("tok-buf");
    expect(upEnvelope.data.body).toBeInstanceOf(ArrayBuffer);
    expect([...new Uint8Array(upEnvelope.data.body)]).toEqual([42, 99, 200]);
  });

  it("fails closed when explicit ?shell= is invalid, and locks to first non-null origin when omitted", () => {
    const invalid = mountProxy("?shell=null");
    invalid.sendMessage(invalid.fakeParent, SHELL_ORIGIN, { px: "load", srcdoc: "<p>no</p>" });
    expect(invalid.inner.srcdoc).toBe("");
    expect(invalid.toShell).toEqual([]);

    const unlocked = mountProxy("");
    // opaque origin cannot lock
    unlocked.sendMessage(unlocked.fakeParent, "null", { px: "load", srcdoc: "<p>no</p>" });
    expect(unlocked.inner.srcdoc).toBe("");
    // inner message before lock cannot be sent to "*"
    unlocked.sendMessage(unlocked.fakeInner, "null", { early: true });
    expect(unlocked.toShell).toEqual([]);
    // first valid parent message locks origin
    unlocked.sendMessage(unlocked.fakeParent, SHELL_ORIGIN, { px: "load", srcdoc: "<p>ok</p>" });
    expect(unlocked.inner.srcdoc).toBe("<p>ok</p>");
    // later different origin is rejected
    unlocked.sendMessage(unlocked.fakeParent, OTHER_ORIGIN, { px: "msg", data: "nope" });
    expect(unlocked.toInner).toEqual([]);
  });

  it("binds one document per proxy page load so late violations and events from A are never stamped with B's token (Codex N1)", () => {
    const px = mountProxy();
    px.sendMessage(px.fakeParent, SHELL_ORIGIN, { px: "load", srcdoc: "<p>A</p>", token: "tok-A" });
    const frameA = px.inner;
    const winA = px.fakeInner;
    expect(frameA.srcdoc).toBe("<p>A</p>");
    expect(frameA.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frameA.getAttribute("allow")).toBe(NO_DEVICES);
    expect(frameA.getAttribute("referrerpolicy")).toBe("no-referrer");

    // Attempted replacement loads (tokenized or untokened) on the same proxy page are ignored.
    px.sendMessage(px.fakeParent, SHELL_ORIGIN, { px: "load", srcdoc: "<p>B</p>", token: "tok-B" });
    px.sendMessage(px.fakeParent, SHELL_ORIGIN, { px: "load", srcdoc: "<p>C</p>" });
    expect(px.inner).toBe(frameA);
    expect(px.fakeInner).toBe(winA);
    expect(frameA.srcdoc).toBe("<p>A</p>");

    // Late load, message, and document-level CSP violation all stay stamped with A's closed-over token.
    px.fireInnerLoad(frameA);
    px.sendMessage(winA, "null", { from: "A" });
    px.fireViolation("frame-src", "http://127.0.0.1:59999/selftest-nav");
    expect(px.toShell).toEqual([
      { msg: { px: "ack", token: "tok-A" }, targetOrigin: SHELL_ORIGIN },
      { msg: { px: "load", token: "tok-A" }, targetOrigin: SHELL_ORIGIN },
      { msg: { px: "msg", token: "tok-A", data: { from: "A" } }, targetOrigin: SHELL_ORIGIN },
      { msg: { px: "violation", token: "tok-A", directive: "frame-src", blockedURI: "http://127.0.0.1:59999/selftest-nav" }, targetOrigin: SHELL_ORIGIN },
    ]);

    // A reloaded proxy page binds document B cleanly with its own token.
    const pxB = mountProxy();
    pxB.sendMessage(pxB.fakeParent, SHELL_ORIGIN, { px: "load", srcdoc: "<p>B</p>", token: "tok-B" });
    expect(pxB.inner.srcdoc).toBe("<p>B</p>");
    pxB.fireInnerLoad();
    pxB.sendMessage(pxB.fakeInner, "null", { from: "B" });
    pxB.fireViolation("frame-src", "http://127.0.0.1:59999/b");
    expect(pxB.toShell).toEqual([
      { msg: { px: "ack", token: "tok-B" }, targetOrigin: SHELL_ORIGIN },
      { msg: { px: "load", token: "tok-B" }, targetOrigin: SHELL_ORIGIN },
      { msg: { px: "msg", token: "tok-B", data: { from: "B" } }, targetOrigin: SHELL_ORIGIN },
      { msg: { px: "violation", token: "tok-B", directive: "frame-src", blockedURI: "http://127.0.0.1:59999/b" }, targetOrigin: SHELL_ORIGIN },
    ]);
  });

  it("accepts tauri://localhost as a valid shell origin", () => {
    const px = mountProxy(`?shell=${encodeURIComponent("tauri://localhost")}`);
    px.sendMessage(px.fakeParent, "tauri://localhost", { px: "load", srcdoc: "<p>tauri</p>", token: "t" });
    expect(px.inner.srcdoc).toBe("<p>tauri</p>");
    px.fireInnerLoad();
    expect(px.toShell).toEqual([
      { msg: { px: "ack", token: "t" }, targetOrigin: "tauri://localhost" },
      { msg: { px: "load", token: "t" }, targetOrigin: "tauri://localhost" },
    ]);
  });

  it("applies only allow-listed light/dark color schemes from the validated shell parent", () => {
    const px = mountProxy();
    px.sendMessage(px.stranger, SHELL_ORIGIN, { px: "scheme", scheme: "dark" });
    px.sendMessage(px.fakeParent, OTHER_ORIGIN, { px: "scheme", scheme: "dark" });
    px.sendMessage(px.fakeParent, "null", { px: "scheme", scheme: "dark" });
    expect(px.root.style.colorScheme).toBe("");

    px.sendMessage(px.fakeParent, SHELL_ORIGIN, { px: "load", srcdoc: "<p>dark</p>", token: "t", scheme: "dark" });
    px.toShell.length = 0;
    expect(px.root.style.colorScheme).toBe("dark");

    // Inner frame cannot change color scheme (gets wrapped as px:msg).
    px.sendMessage(px.fakeInner, "null", { px: "scheme", scheme: "light" });
    expect(px.root.style.colorScheme).toBe("dark");
    expect(px.toShell).toEqual([{ msg: { px: "msg", token: "t", data: { px: "scheme", scheme: "light" } }, targetOrigin: SHELL_ORIGIN }]);

    // Invalid values are ignored; valid parent scheme updates live.
    px.sendMessage(px.fakeParent, SHELL_ORIGIN, { px: "scheme", scheme: "dark; background: red" });
    expect(px.root.style.colorScheme).toBe("dark");
    px.sendMessage(px.fakeParent, SHELL_ORIGIN, { px: "scheme", scheme: "light" });
    expect(px.root.style.colorScheme).toBe("light");

    // An unlocked proxy must not lock shellOrigin on px:scheme.
    const unlocked = mountProxy("");
    unlocked.sendMessage(unlocked.fakeParent, OTHER_ORIGIN, { px: "scheme", scheme: "dark" });
    expect(unlocked.root.style.colorScheme).toBe("");
    unlocked.sendMessage(unlocked.fakeParent, SHELL_ORIGIN, { px: "load", srcdoc: "<p>ok</p>", token: "t2" });
    expect(unlocked.inner.srcdoc).toBe("<p>ok</p>");
  });
});
