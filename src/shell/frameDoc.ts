// The frame's document: the CSP first (no network, no frames, no forms), WebRTC removed from its own realm, its styles,
// a line for a failure, the runtime (React, react-router, "@parachute/frame"), the components and files it imports (read
// from the home vault and inside its approved hash, frameSource.ts), then the frame's code: one module (transpiled by the
// shell) whose default export is the frame (or, in the bar's slot, whose `Bar` is the navigation), run with only those as
// its imports. It
// runs in a srcdoc iframe with sandbox="allow-scripts": an opaque origin, so no storage of its own, nothing of the
// shell's, no popups and no way to move the shell. (WebRTC ignores CSP; removing it here is not a seal: the self-test is
// what proves a frame sealed on this device.) Pure.
import { inlineScript, NO_RTC } from "../applet/srcdoc";
import { GUARD_CSS, LAYERS, sheetStyle } from "../kit/frameCss";

export const FRAME_DOC_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'";
/** What a frame's code may import. */
export const FRAME_IMPORTS = ["react", "react-dom", "react-dom/client", "react/jsx-runtime", "react-router", "@parachute/frame"] as const;

// Kept free of backticks and `${`. A failure shows one line and tells the shell, which then shows the built-in frame.
const FAILURE = String.raw`(function () {
  window.__parachuteFail = function (e) {
    var m = e && e.message ? e.message : String(e), root = document.getElementById("root");
    // the first line of its words, never a stack, here and in Settings (the shell shows the built-in frame next)
    var line = String(m).replace(/^\s+/, "").split("\n")[0];
    if (line.length > 300) line = line.slice(0, 299).replace(/[\uD800-\uDBFF]$/, "") + "…";
    if (root) { root.textContent = ""; var p = document.createElement("p"); p.className = "parachute-error"; p.textContent = "This frame stopped: " + line; root.appendChild(p); }
    parent.postMessage({ pf: 1, failed: line }, "*");
  };
  addEventListener("error", function (e) { var root = document.getElementById("root"); if (root && !root.firstChild) window.__parachuteFail(e.error || e.message); });
})();`;
const LOADER_HEAD = String.raw`(function () {
  var F = window.__ParachuteFrame, fail = window.__parachuteFail;
  // the components it imports and its own files (frameSource.ts read them, inside the approved hash), each run once
  var imports = Object.freeze(window.__ParachuteImports || {}), done = {};
  function require(name) {
    if (Object.prototype.hasOwnProperty.call(F.modules, name)) return F.modules[name];
    if (Object.prototype.hasOwnProperty.call(imports, name)) {
      if (!done[name]) { var m = { exports: {} }; done[name] = m; imports[name](require, m, m.exports); }
      return done[name].exports;
    }
    throw new Error("it imports " + name + ", and a frame can import only " + Object.keys(F.modules).concat(Object.keys(imports)).join(", "));
  }
  var module = { exports: {} };
  (async function (require, module, exports) {
`;
const LOADER_TAIL = String.raw`
  })(require, module, module.exports).then(function () {
    // in the bar's slot (FrameHost.tsx BarHost) its Bar, the navigation; elsewhere its default export, the frame
    var bar = window.__parachuteSlot === "bar", C = module.exports && (bar ? module.exports.Bar : module.exports.default);
    if (typeof C !== "function" && !(C && typeof C === "object" && C.$$typeof)) throw new Error(bar ? "its module exports no Bar to draw the navigation (export function Bar() …)" : "its module has no default export to show (export default function Frame() …)");
    F.mount(C);
  }).catch(fail);
})();`;
/** How often a frame in the bar's slot says it is still running (FrameHost.tsx BarHost): captures parent.postMessage
 *  before frame code runs and beats only while #root has rendered children; a slot silent for its watchdog (a loop
 *  that holds its page, an empty mount, a page it navigated away from) gives way to the app's own bar. */
export const BAR_BEAT_MS = 2_000;
const BAR_SLOT = `(function (post) { window.__parachuteSlot = "bar"; setInterval(function () { var r = document.getElementById("root"); if (r && r.childNodes.length > 0) post({ pf: 1, beat: 1 }, "*"); }, ${BAR_BEAT_MS}); })(parent.postMessage.bind(parent));`;

/** A module a frame imports, compiled: a component (`component:<id>`) or a file of its own (`./name`). */
export type FrameModule = { id: string; js: string };
/** The import table: one script per module, keyed by the name it is imported by. Ids are checked plain before they get
 *  here (checkFrame.ts); JSON-quoted anyway. */
const importTable = (imports: readonly FrameModule[]) => imports.map((i) => inlineScript(`(window.__ParachuteImports = window.__ParachuteImports || {})[${JSON.stringify(i.id.startsWith("./") ? i.id : `component:${i.id}`)}] = function (require, module, exports) {\n${i.js}\n};`)).join("");

/** The layers' order and the guard come first (kit/frameCss.ts: the first statement to name a layer fixes its place).
 *  `theme`: the look's tokens as CSS for :root (theme.ts cssOf), after the frame's own styles; later changes come as
 *  `theme` events. `sheet`: the person's stylesheet, checked and in its layer (theme/store.ts `sheetCssNow`), last; later
 *  changes come as `sheet` events. `imports`: what its code imports beside the runtime, compiled. `slot`: "bar" runs its
 *  `Bar` export in the bar's slot, and beats (BAR_BEAT_MS). */
export const frameDocument = (runtime: string, css: string, frameJs: string, theme = "", sheet = "", imports: readonly FrameModule[] = [], slot: "frame" | "bar" = "frame"): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${FRAME_DOC_CSP}">${NO_RTC}<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><style>${LAYERS}${GUARD_CSS}</style><style>${css.replace(/<\/(style)/gi, "<\\/$1")}</style><style>${theme.replace(/</g, "")}</style>${sheetStyle(sheet)}</head><body${slot === "bar" ? ' class="parachute-bar-slot"' : ""}><div id="root"></div>${inlineScript(FAILURE)}${slot === "bar" ? inlineScript(BAR_SLOT) : ""}${inlineScript(runtime)}${importTable(imports)}${inlineScript(`${LOADER_HEAD}${frameJs}${LOADER_TAIL}`)}</body></html>`;
