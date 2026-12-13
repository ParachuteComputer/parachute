// Uncaught refusals for a missing grant (app.*, router.ts not_granted, out_of_scope) must surface an honest
// notice in the frame rather than failing silently.
import { describe, expect, it } from "vitest";
// @ts-expect-error jsdom ships no types; vitest's own environment uses it the same way
import { JSDOM } from "jsdom";
import { FRAME_KIT } from "./frameKit";
import { createSession } from "../session";
import { createRouter, type UniModule } from "../router";
import { createAppModule, type AppDeps } from "../modules/app";

function setupFrame(modules: UniModule[], grant: Record<string, string[]> = {}) {
  const dom = new JSDOM("<!doctype html><body><p>Running</p></body>", { runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window as unknown as Window & typeof globalThis & {
    eval(s: string): unknown;
    parachute: { app: { recent(): Promise<unknown> }; call(ns: string, method: string, params?: unknown): Promise<unknown> };
  };
  let deliver: (data: unknown) => void = () => {};
  const shell = { postMessage: (m: Record<string, unknown>) => {
    // JSDOM objects have JSDOM's Object.prototype; copy into this realm as structured clone would
    const params = m.params && typeof m.params === "object" ? { ...(m.params as Record<string, unknown>) } : {};
    session.handle({ ...m, params });
  } };
  const session = createSession({
    router: createRouter(modules),
    grant,
    post: (m) => setTimeout(() => deliver(m), 0),
  });
  Object.defineProperty(w, "parent", { value: shell, configurable: true });
  Object.assign(w, { TextEncoder, TextDecoder });
  w.eval(FRAME_KIT);
  deliver = (data: unknown) => {
    const ev = new w.MessageEvent("message", { data });
    Object.defineProperty(ev, "source", { value: shell });
    w.dispatchEvent(ev);
  };
  deliver({ uni: 1, event: "ready", data: { contract: 1, saved: {} } });

  // JSDOM does not automatically fire window "unhandledrejection" for rejected promises, so dispatch the
  // PromiseRejectionEvent the browser fires when an applet leaves a promise unhandled.
  const triggerUnhandled = (reason: unknown) => {
    const ev = new w.Event("unhandledrejection");
    Object.defineProperty(ev, "reason", { value: reason });
    w.dispatchEvent(ev);
  };

  return { w, dom, triggerUnhandled };
}

const dummyAppDeps = (): AppDeps => ({
  recent: async () => [],
  pins: () => [],
  changes: async () => ({ count: 0, names: [], more: false, href: null }),
  open: () => false,
  copy: async () => false,
  openLink: async () => false,
  links: async () => [],
  follow: async () => false,
  address: () => null,
  picture: async () => ({ type: "image/png", bytes: new ArrayBuffer(0) }),
  save: async (name) => name,
  pick: async () => [],
});

describe("ungranted call notice in FRAME_KIT", () => {
  it("surfaces a clear notice when an ungranted app.* call is rejected without being caught", async () => {
    const { w, dom, triggerUnhandled } = setupFrame([createAppModule([], dummyAppDeps())]);
    const err = await w.parachute.app.recent().catch((e: unknown) => e);
    expect(err).toMatchObject({ code: "not_granted" });
    triggerUnhandled(err);
    const notice = dom.window.document.querySelector(".parachute-notice");
    expect(notice, "expected .parachute-notice to be rendered").not.toBeNull();
    expect(notice!.getAttribute("role")).toBe("alert");
    expect(notice!.textContent).toContain("This applet couldn't do something.");
    expect(notice!.textContent).toContain('app: ["recent"]');
    expect(notice!.textContent).toContain("Tell the AI that made it what this says, so it can fix it.");
    // Dismiss button works
    const hide = notice!.querySelector('button[aria-label="Hide"]') as HTMLButtonElement | null;
    expect(hide).not.toBeNull();
    hide!.click();
    expect(dom.window.document.querySelector(".parachute-notice")).toBeNull();
  });

  it("surfaces a plain notice for a bare router not_granted refusal", async () => {
    const gated: UniModule = {
      namespace: "vault",
      methods: {
        secret: { cap: "vault.read", validate: () => ({ ok: true, value: null }), run: async () => null },
      },
    };
    const { w, dom, triggerUnhandled } = setupFrame([gated], {});
    const err = await w.parachute.call("vault", "secret", {}).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: "not_granted", message: "not_granted" });
    triggerUnhandled(err);
    const notice = dom.window.document.querySelector(".parachute-notice");
    expect(notice, "expected .parachute-notice for bare not_granted").not.toBeNull();
    expect(notice!.textContent).toContain("It asked for something its card doesn't allow.");
    expect(notice!.textContent).toContain("not_granted");
  });

  it("does not show a notice for ordinary non-grant rejections", () => {
    const { dom, triggerUnhandled } = setupFrame([createAppModule([], dummyAppDeps())]);
    triggerUnhandled(new Error("just a regular error"));
    expect(dom.window.document.querySelector(".parachute-notice")).toBeNull();
  });
});
