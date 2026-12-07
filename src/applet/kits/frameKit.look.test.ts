// The look, Daylight, corners, and derived OKLCH tokens reach every applet's frame as attributes and CSS variables
// on its root, matching the shell's own document (theme/store.ts).
import { describe, expect, it } from "vitest";
// @ts-expect-error jsdom ships no types; vitest's own environment uses it the same way
import { JSDOM } from "jsdom";
import { FRAME_KIT } from "./frameKit";
import { DEFAULT_THEME, onScreen, tokensOf } from "../../theme/theme";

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

  it("propagates OKLCH derived tokens, Daylight mode, corners, and motion without leaking metadata keys as CSS vars", () => {
    const f = frame();
    const paper = tokensOf(DEFAULT_THEME, false);
    f.deliver({ uni: 1, event: "ready", data: { contract: 1, theme: paper } });
    expect(f.root.getAttribute("data-look")).toBe("paper");
    expect(f.root.getAttribute("data-daylight")).toBe("false");
    expect(f.root.getAttribute("data-corners")).toBe("soft");
    expect(f.root.getAttribute("data-motion")).toBe("flowing");
    expect(f.root.style.getPropertyValue("--ground")).toBe(paper.ground);
    expect(f.root.style.getPropertyValue("--bg")).toBe(paper.bg);
    expect(f.root.style.getPropertyValue("--radius-control")).toBe("10px");
    expect(f.root.style.getPropertyValue("--bubble-mine")).toBe(paper["bubble-mine"]);
    expect(f.root.style.getPropertyValue("--bubble-theirs")).toBe(paper["bubble-theirs"]);
    // metadata keys must not leak as CSS variables
    for (const meta of ["--look", "--scheme", "--density", "--motion", "--corners", "--daylight", "--hour"]) {
      expect(f.root.style.getPropertyValue(meta), meta).toBe("");
    }

    const day = tokensOf(onScreen(DEFAULT_THEME, "daylight"), false);
    f.deliver({ uni: 1, event: "theme", data: day });
    expect(f.root.getAttribute("data-daylight")).toBe("true");
    expect(f.root.getAttribute("data-motion")).toBe("still");
    expect(f.root.style.getPropertyValue("--ground")).toBe("#ffffff");
    expect(f.root.style.getPropertyValue("--ink")).toBe("#000000");
    expect(f.root.style.getPropertyValue("--border-w")).toBe("2px");
  });

  it("takes only a plain name", () => {
    const f = frame();
    f.deliver({ uni: 1, event: "theme", data: { look: "day light\"]{}" } });
    expect(f.root.hasAttribute("data-look")).toBe(false);
  });
});
