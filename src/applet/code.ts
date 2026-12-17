// An applet's code: the content of its one note. The note's extension says what kind it is:
//   html        a page, run as written
//   tsx / jsx   one module whose default export is a React component. The app turns it into plain JavaScript once (with
//               sucrase, bundled in the app, so it works offline), caches that against the code's hash, and runs it in
//               the same sealed frame, with React and the kit (`parachute`) provided as imports.
// The code's hash is what "allowed" and "changed since" are judged on: of the content as written, and for TSX/JSX of its
// kind too, so the same bytes run another way (an extension changed, nothing else) ask again (`codeHash`).

import { transform } from "sucrase";
import { sha256Hex } from "./needs.ts";
import { scanImports, stringsAfter } from "./imports.ts";
import { withoutComments } from "../kit/conformance.ts";
import { updateLine } from "./level.ts";
import { PART_LEVEL } from "./kits/partLevel.ts";
import { inlineScript } from "./srcdoc.ts";
import { registerVaultForgetter } from "../vault/forget.ts";

export const CODE_KINDS = ["html", "tsx", "jsx"] as const;
export type CodeKind = (typeof CODE_KINDS)[number];

/** A note's extension, plain: lower case, no dot ("md" when the note has none). */
export const extensionOf = (n: { extension?: string | null }) => String(n.extension ?? "md").replace(/^\./, "").toLowerCase();

/** The kind of code a note holds, from its extension; null for anything an applet can't be. */
export function codeKindOf(n: { extension?: string | null }): CodeKind | null {
  const e = extensionOf(n);
  return (CODE_KINDS as readonly string[]).includes(e) ? (e as CodeKind) : null;
}

/** A path that names applet code by its suffix (`x.html`, `x.tsx`…): no applet may write one. */
export const CODE_PATH = /\.(html?|tsx|jsx)$/i;
/** A note that is code: by its extension, or a path that ends like code. An applet's own CSS file (extension css, beside
 *  its main record: imports.ts) is held as code too: no applet writes one, and it is the app's own, not a note. */
export const isCodeExtension = (n: { path?: string | null; extension?: string | null }) => codeKindOf(n) !== null || extensionOf(n) === "css" || CODE_PATH.test(n.path ?? "");

/** What the imports of a TSX/JSX applet may name. Anything else stops it with a plain message. */
export const PROVIDED_IMPORTS = ["react", "react-dom", "react-dom/client", "react/jsx-runtime", "parachute", "yaml"] as const;

/** Bumped when the transpiler or its options change (a test holds it to the installed sucrase): a cached result from another version is never used. */
export const TRANSPILER = "sucrase-3.35.1/2";

/**
 * The hash a grant holds for an applet's code. HTML: the SHA-256 of its content, bare hex (as before TSX, so earlier
 * grants hold). TSX/JSX: `tsx:<hex>` / `jsx:<hex>`. The kind is on the output, where no content can reach it, so a note
 * whose extension changes is new code whatever its content, and the transpile cache, keyed on this, never serves one
 * kind's output for the other.
 */
export const codeHash = async (kind: CodeKind, source: string): Promise<string> => (kind === "html" ? "" : `${kind}:`) + await sha256Hex(source);

export type Compiled = { ok: true; js: string } | { ok: false; error: string };

/** Turn one TSX or JSX module into CommonJS that the frame's loader runs. Sucrase is in the app's own bundle, never a
 *  chunk fetched later, so this works offline (a lazy chunk missed offline once blanked the screen, T-679 NEW-1); a
 *  failure resolves to `{ ok: false, error }`, never a rejection. */
export async function transpile(source: string, kind: "tsx" | "jsx"): Promise<Compiled> {
  try {
    const out = transform(source, {
      transforms: kind === "tsx" ? ["typescript", "jsx", "imports"] : ["jsx", "imports"],
      jsxRuntime: "automatic",
      production: true,
      disableESTransforms: true,
    });
    return { ok: true, js: out.code };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message.split("\n")[0] : "it couldn't be read" };
  }
}

// ── the cache: one transpile per code hash ──

export const COMPILED_KEY = "parachute.applets.compiled.v1";
const KEEP = 24;
/** At most this much transpiled code is kept on the device (in characters), and none of one module bigger than a quarter of it. */
const KEEP_CHARS = 1_000_000;
/** The biggest one module kept compiled on the device; a bigger one is transpiled again on each open. */
export const KEEP_ONE_CHARS = KEEP_CHARS / 4;
type StorageLike = Pick<Storage, "getItem" | "setItem"> & Partial<Pick<Storage, "removeItem">>;
type Cached = { t: string; js: string; at: number };

export function createCompileCache(storage: StorageLike | null = typeof localStorage === "undefined" ? null : localStorage) {
  const memory = new Map<string, Cached>();
  const read = (): Record<string, Cached> => {
    try { const v: unknown = JSON.parse(storage?.getItem(COMPILED_KEY) ?? "{}"); return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, Cached>) : {}; } catch { return {}; }
  };
  return {
    get(hash: string): string | null {
      const hit = memory.get(hash) ?? read()[hash];
      if (!hit || hit.t !== TRANSPILER || typeof hit.js !== "string") return null;
      memory.set(hash, hit);
      return hit.js;
    },
    put(hash: string, js: string) {
      const c: Cached = { t: TRANSPILER, js, at: Date.now() };
      memory.set(hash, c);
      // the newest few stay on the device, within a size; an older one is transpiled again if it is ever opened
      const all = Object.entries({ ...read(), [hash]: c }).filter(([, v]) => v?.t === TRANSPILER && typeof v.js === "string" && v.js.length <= KEEP_ONE_CHARS).sort((a, b) => (b[1]?.at ?? 0) - (a[1]?.at ?? 0));
      let size = 0;
      const kept = Object.fromEntries(all.slice(0, KEEP).filter(([, v]) => (size += v.js.length) <= KEEP_CHARS));
      try { storage?.setItem(COMPILED_KEY, JSON.stringify(kept)); } catch { try { storage?.setItem(COMPILED_KEY, "{}"); } catch { /* this session only */ } }
    },
    clear() {
      memory.clear();
      if (storage?.removeItem) storage.removeItem(COMPILED_KEY);
      else storage?.setItem(COMPILED_KEY, "{}");
    },
  };
}
export type CompileCache = ReturnType<typeof createCompileCache>;
let device: CompileCache | null = null;
export const deviceCompileCache = () => (device ??= createCompileCache());

registerVaultForgetter("compile-cache", (scope) => {
  if (scope.isLastVaultOnDevice) deviceCompileCache().clear();
});

/** The code hash, and for TSX/JSX the runnable JavaScript (from the cache, or transpiled now and cached). */
export async function prepare(source: string, kind: CodeKind, cache: CompileCache = deviceCompileCache()): Promise<{ hash: string; compiled: Compiled | null }> {
  const hash = await codeHash(kind, source);
  if (kind === "html") return { hash, compiled: null };
  const hit = cache.get(hash);
  if (hit !== null) return { hash, compiled: { ok: true, js: hit } };
  const c = await transpile(source, kind);
  if (c.ok) cache.put(hash, c.js);
  return { hash, compiled: c };
}

// ── what runs in the frame ──

/**
 * Two scripts before the module, kept free of backticks and `${`. The first only sets up how a failure shows (a short
 * line in the frame), so even a module the browser can't parse says why. The second is the loader: a `require` that
 * serves only the provided imports, then the module (an async function, so it may `await` at its top), then its default
 * export rendered into #root.
 */
const FAILURE = String.raw`(function () {
  // mark <html> while #root is empty so frameCss.ts FRAME_PAGE skips the column before first render without :has()
  var rootEl = document.getElementById("root");
  if (rootEl && document.documentElement && document.documentElement.classList) {
    var syncRoot = function () { document.documentElement.classList.toggle("pa-empty-root", !rootEl.firstChild); };
    syncRoot();
    if (typeof MutationObserver === "function") new MutationObserver(syncRoot).observe(rootEl, { childList: true });
  }
  // what it asked of the kit that this app doesn't have (the loader notes it). A part's name (capitalised, or a hook: useX; not in this
  // build's PART_LEVEL) says this Parachute has no such part: true of a misspelled or invented one (Modal), and of a
  // newer part an applet used without saying needs, which only the AI that wrote it can tell apart and fix. Any other
  // name (a call of a newer kit, or a PART_LEVEL part a test's kit lacks) says to update, as before
  var missing = window.__parachuteMissing = [];
  var unknown = window.__parachuteUnknown = [];
  // a module page: the kit's report (kits/frameKit.ts) waits for the loader to say it drew, and leaves a load error
  // with nothing drawn to the line below, which says it as "compile"
  window.__parachuteModule = true;
  window.__parachuteFail = function (e, phase) {
    // what stopped it, for the shell's report on the device (src/applet/report.ts): the first line and a short stack
    if (typeof window.__parachuteReport === "function") window.__parachuteReport(phase || "runtime", e);
    var root = document.getElementById("root"); if (!root) return; root.textContent = "";
    // the line sits at the frame's edge, like the shell card's text (a style on the element, which the CSP allows; it
    // also takes the place of the kit's page column, which is the body's margin)
    if (document.body) document.body.style.margin = "0";
    // the whole error, stack and all, is for the applet's author, in the console
    try { console.warn("This applet stopped:", e); } catch (x) { /* no console */ }
    var box = document.createElement("div"), p = document.createElement("p");
    box.appendChild(p);
    if (unknown.length) {
      var u = document.createElement("strong"), m = document.createElement("p"), h = document.createElement("p");
      box.className = "parachute-error"; box.setAttribute("role", "alert"); u.textContent = "This applet stopped"; p.appendChild(u);
      m.textContent = (unknown.length === 1 ? "This Parachute has no part called " : "This Parachute has no parts called ") + unknown.join(", ") + "."; box.appendChild(m);
      // it may have looked for the part, fallen back, and stopped for another reason: that reason shows too, unless it is
      // React's own for drawing the part that isn't there (element type invalid, #130 in a production build)
      var said = String(e && e.message ? e.message : e).replace(/^\s+/, "").split("\n")[0];
      if (said && !/Element type is invalid|React error #130\b/.test(said)) { var w = document.createElement("p"); w.className = "quiet"; w.textContent = said.length > 300 ? said.slice(0, 299) + "…" : said; box.appendChild(w); }
      h.className = "quiet"; h.textContent = "Tell the AI that made it what this says, so it can fix it. If the part is from a newer Parachute, updating opens it."; box.appendChild(h);
      // and a call of a newer kit it also missed: that one only an update brings
      if (missing.length) { var n = document.createElement("p"); n.className = "quiet"; n.textContent = window.__parachuteUpdate + " It uses " + missing.join(", ") + ", which this Parachute doesn't have."; box.appendChild(n); }
    } else if (missing.length) {
      // one short line, what is missing in a quieter line under it, and none of the error. It may have fallen back for
      // the part and stopped for another reason: on an updated Parachute nothing is missing, and that reason shows.
      var b = document.createElement("strong"), q = document.createElement("p");
      box.className = "parachute-update"; box.setAttribute("role", "status"); b.textContent = window.__parachuteUpdate; p.appendChild(b);
      q.className = "quiet"; q.textContent = "It uses " + missing.join(", ") + ", which this Parachute doesn't have."; box.appendChild(q);
    } else {
      // that it stopped, why in plain words (and its own first line, never a stack), and what to do (frameKit.ts)
      var s = document.createElement("strong");
      box.className = "parachute-error"; box.setAttribute("role", "alert"); s.textContent = "This applet stopped"; p.appendChild(s);
      if (typeof window.__parachuteWhy === "function") window.__parachuteWhy(box, e);
      else { var line = String(e && e.message ? e.message : e).replace(/^\s+/, "").split("\n")[0]; var r = document.createElement("p"); r.textContent = line.length > 300 ? line.slice(0, 299) + "…" : line; box.appendChild(r); }
    }
    root.appendChild(box);
  };
  addEventListener("error", function (e) { var root = document.getElementById("root"); if (root && !root.firstChild) window.__parachuteFail(e.error || e.message, "compile"); });
})();`;
/** The failure line's look: the text of the shell's card for the same thing (styles.css `.card`, `.quiet`, `.error`;
 *  the frame itself is the card around it), on the theme's tokens, which the frame has (frame.tsx frameSrcDoc, Embeds). */
const FAILURE_STYLE = "<style>.parachute-update,.parachute-error{padding:12px var(--pad);font:var(--size)/var(--leading) var(--sans);color:var(--text);overflow-wrap:anywhere}"
  + ".parachute-update p,.parachute-error p{margin:0 0 6px}.parachute-update .quiet,.parachute-error .quiet{color:var(--muted)}.parachute-error strong{color:var(--danger)}</style>";
const LOADER_HEAD = String.raw`(function () {
  var root = document.getElementById("root"), fail = window.__parachuteFail;
  var M = window.__ParachuteModules || {};
  var kit = M.parts ? Object.freeze(Object.assign({}, window.parachute, M.parts)) : window.parachute;
  // a part or call of the kit this app doesn't have reads as undefined, as always (an applet may fall back for it); a
  // capitalised name or a hook (useX) that isn't in PART_LEVEL is noted in unknown (no such part), any other in missing (update Parachute)
  var missing = window.__parachuteMissing || [];
  var unknown = window.__parachuteUnknown || [];
  var parts = window.__parachuteParts || {};
  var asked = kit && typeof Proxy === "function" ? new Proxy(kit, { get: function (t, k, self) {
    // read as a module, so a namespace import (import * as P) and a default import keep this proxy: the transpiler
    // copies a plain object into a new one, which would no longer note what is missing
    if (k === "__esModule") return true;
    if (k === "default" && !("default" in t)) return self;
    var v = t[k];
    // only a name a part could have: not a probe that looks for something on any object ($$typeof, @@iterator, toJSON)
    if (v === undefined && typeof k === "string" && /^[A-Za-z][\w$]*$/.test(k) && k !== "then" && k !== "toJSON" && !(k in t)) {
      var list = /^(?:[A-Z]|use[A-Z])/.test(k) && !Object.prototype.hasOwnProperty.call(parts, k) ? unknown : missing;
      if (list.indexOf(k) < 0) list.push(k);
    }
    return v;
  } }) : kit;
  var mods = { react: M.react, "react-dom": M["react-dom"], "react-dom/client": M["react-dom/client"], "react/jsx-runtime": M["react/jsx-runtime"], parachute: asked, yaml: window.__ParachuteYaml };
  // the components it imports (imports.ts), each its own module, run once when first required
  var imports = Object.freeze(window.__ParachuteImports || {}), done = {};
  function require(name) {
    if (Object.prototype.hasOwnProperty.call(mods, name) && mods[name]) return mods[name];
    if (Object.prototype.hasOwnProperty.call(imports, name)) {
      if (!done[name]) { var m = { exports: {} }; done[name] = m; imports[name](require, m, m.exports); }
      return done[name].exports;
    }
    // a component it imports whose own code didn't load (each is its own script, so one error stays its own)
    if (name.indexOf("component:") === 0) throw new Error(name.slice(10) + ", which it imports, couldn't load: its code has an error");
    throw new Error("it imports " + name + ", and an applet can import only " + Object.keys(mods).concat(Object.keys(imports)).join(", "));
  }
  var module = { exports: {} }, begun = false;
  // a module still waiting at its top after this long, with nothing drawn, stops: a blank frame says nothing
  setTimeout(function () { if (!begun && !root.firstChild) fail(new Error("It was still starting after 20 seconds, and drew nothing."), "compile"); }, 20000);
  (async function (require, module, exports) {
`;
const LOADER_TAIL = String.raw`
  })(require, module, module.exports).then(function () {
    begun = true;
    var C = module.exports && module.exports.default;
    // a function component, or what memo, forwardRef or lazy return
    if (typeof C !== "function" && !(C && typeof C === "object" && C.$$typeof)) throw new Error("its module has no default export to show (export default function App() …)");
    // a component gets its props (plain data from the page's record), and again when they change
    var R = M.react;
    function WithProps() {
      var s = R.useState(kit.props ? kit.props() : {});
      R.useEffect(function () { return kit.onProps ? kit.onProps(function (p) { s[1](p); }) : undefined; }, []);
      return R.createElement(C, s[0]);
    }
    // first paint after the shell's ready, which hands back what it saved (a draft shows at once, never blank first);
    // an app that never sends ready still paints, a moment later
    // a throw while it draws, or in an effect, after it first drew: React takes the whole tree down, which left the frame
    // blank; it stops with the reason instead
    var go = function () { M["react-dom/client"].createRoot(root, { onUncaughtError: function (e) { fail(e, "render"); } }).render(R.createElement(WithProps)); };
    // drawn: the kit says so to the shell a moment later, if nothing went wrong meanwhile
    var once = false, start = function () { if (!once) { once = true; try { go(); if (typeof window.__parachuteMounted === "function") window.__parachuteMounted(); } catch (e) { fail(e, "render"); } } };
    if (kit.ready) { kit.ready().then(start, start); setTimeout(start, 1500); } else start();
  }).catch(function (e) { begun = true; fail(e, "compile"); });
})();`;

/** Does this module import `Note` or `Markdown` (by name, or the whole kit as a namespace)? Then its frame gets the note renderer. */
export const usesNote = (code: string) => {
  for (const { clause, source } of scanImports(withoutComments(code))) {
    if (source !== "parachute" || /^type(?:\s|\{)/.test(clause)) continue;
    const braces = /\{([^}]*)\}/.exec(clause);
    if (braces && /\b(?:Note|Markdown)\b/.test(braces[1])) return true;
    if (clause.replace(/\{[^}]*\}/, "").trim()) return true;
  }
  return false;
};

/** Does this module import `yaml`? Then its frame gets the YAML parser (kits/yamlEntry.ts, kits/kitFor.ts); no other
 *  frame carries it. */
export const usesYaml = (code: string) => stringsAfter(code, String.raw`\bfrom\s*|\bimport\s*\(?\s*`).includes("yaml");

/** The page a TSX/JSX applet runs as: a root, React, the components it imports, then its module. `reactSource` sets
 *  `window.__ParachuteModules` (and `window.__ParachuteYaml` when it imports yaml: kits/kitFor.ts). `name`: the
 *  applet's, for the update line a failure shows (level.ts updateLine). */
export function modulePage(js: string, reactSource: string, imports: readonly { id: string; js: string }[] = [], name?: string): string {
  // each import in its own script, so a mistake in one fails that one, by name
  const table = imports.map((i) => inlineScript(`(window.__ParachuteImports = window.__ParachuteImports || {})[${JSON.stringify(i.id.startsWith("./") ? i.id : `component:${i.id}`)}] = function (require, module, exports) {\n${i.js}\n};`)).join("");
  const update = `window.__parachuteUpdate = ${JSON.stringify(updateLine(name || "this applet"))};\nwindow.__parachuteParts = ${JSON.stringify(PART_LEVEL)};\n`;
  return `${FAILURE_STYLE}<div id="root"></div>${inlineScript(update + FAILURE)}${inlineScript(reactSource)}${table}${inlineScript(`${LOADER_HEAD}${js}${LOADER_TAIL}`)}`;
}
