// The look reaches an applet's frame as a mark on its root, as it does the shell's own document (theme/store.ts):
// the kit's sheet draws a few things per look from it (parts.css: Daylight's edged Meter track, its inverted wanting
// Tag). Found in review (T-476 appletkit, #294): the frame applied every token but `look`, so those rules never matched.
import { describe, expect, it } from "vitest";
// @ts-expect-error jsdom ships no types; vitest's own environment uses it the same way
import { JSDOM } from "jsdom";
import { FRAME_KIT } from "./frameKit";

function frame() {
  const shell = { postMessage: () => {} };
  const dom = new JSDOM("<!doctype html><body></body>", { runScripts: "outside-only" });
  const w = dom.window as unknown as Window & typeof globalThis & { eval(s: string): unknown };
  Object.defineProperty(w, "parent", { value: shell, configurable: true });
  Object.assign(w, { TextEncoder, TextDecoder });
  w.eval(FRAME_KIT);
  const deliver = (data: unknown) => { const ev = new w.MessageEvent("message", { data }); Object.defineProperty(ev, "source", { value: shell }); w.dispatchEvent(ev); };
  return { root: w.document.documentElement, deliver };
}

describe("the look on an applet's frame", () => {
  it("is marked on the root from the theme the app sends, and follows a change", () => {
    const f = frame();
    f.deliver({ uni: 1, event: "ready", data: { contract: 1, theme: { look: "paper", accent: "#36627d" } } });
    expect(f.root.getAttribute("data-look")).toBe("paper");
    f.deliver({ uni: 1, event: "theme", data: { look: "daylight", accent: "#000000" } });
    expect(f.root.getAttribute("data-look")).toBe("daylight");
    // never a token: a look is a name, not a CSS variable
    expect(f.root.style.getPropertyValue("--look")).toBe("");
  });
  it("takes only a plain name", () => {
    const f = frame();
    f.deliver({ uni: 1, event: "theme", data: { look: "day light\"]{}" } });
    expect(f.root.hasAttribute("data-look")).toBe(false);
  });
});
