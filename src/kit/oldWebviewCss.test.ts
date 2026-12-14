// @vitest-environment node
// The CSS every applet frame actually gets, read as a WebView older than Chromium 108 reads it (the Daylight DC-1,
// Android WebView 100). styles.test.ts holds the source sheets to their fallbacks; this holds what ships inside a frame
// (T-721 audit §4.2: no test read the inlined kit CSS, and in the unit tests it is empty: Vite's test mode hands a
// `?inline` sheet over as ""). So it builds it as the app does: frameHead (the layers, the faces, the look's tokens, the
// kit's base and parts sheets, the frame's column), the note renderer's sheet that its kit adds (virtual:react-note-kit),
// and the failure line's style (code.ts modulePage). Each :has(), color-mix(), light-dark() or dvh/svh/lvh in it is
// guarded (oldWebviewCss.testlib.ts) or one of the known :has() uses below, each with what the old WebView draws instead.
import { join } from "node:path";
import { build, type Plugin, type PluginOption, type Rollup } from "vite";
import { beforeAll, describe, expect, it } from "vitest";
import app from "../../vite.config";
import { asOldWebView } from "../../e2e/oldwebview";
import { modulePage } from "../applet/code";
import { cssOf, DEFAULT_THEME, onScreen, tokensOf } from "../theme/theme";
import { unguardedModernCss } from "./oldWebviewCss.testlib";

/** The :has() rules the kit ships unguarded today, each dropped whole by a WebView before Chromium 105, with what that
 *  WebView draws instead. Target is empty: every layout rule works via explicit classes, and any progressive-enhancement
 *  `:has()` fallback for raw non-React HTML is guarded inside `@supports selector(:has(a))`. A new unguarded `:has()`
 *  fails the test. */
const KNOWN_HAS: Record<string, string> = {};

type Shipped = { head: string; embed: string; note: string; failure: string };
let shipped: Shipped;
const kits = ((app as { plugins?: PluginOption[] }).plugins ?? []).flat().filter((p): p is Plugin => !!p && typeof p === "object" && "name" in p && String(p.name).startsWith("virtual:"));

/** frameHead and the note kit, built by Vite with the app's own plugins (as the app's build inlines them). */
async function buildShipped(): Promise<Shipped> {
  const entry = "\0old-webview-entry";
  const frameCss = join(process.cwd(), "src/kit/frameCss.ts");
  const out = await build({
    configFile: false, logLevel: "silent", resolve: app.resolve, define: { "process.env.NODE_ENV": JSON.stringify("production") },
    plugins: [...kits, { name: "old-webview-entry", resolveId: (id) => (id === entry ? id : null),
      load: (id) => (id === entry ? `import { frameHead } from ${JSON.stringify(frameCss)};\nimport note from "virtual:react-note-kit";\nexport const head = frameHead("");\nexport const embed = frameHead("", { page: false });\nexport { note };\n` : null) }],
    build: { write: false, minify: false, rollupOptions: { input: entry, preserveEntrySignatures: "strict", output: { format: "cjs", exports: "named" } } },
  }) as Rollup.RollupOutput | Rollup.RollupOutput[];
  const chunk = (Array.isArray(out) ? out[0] : out).output.find((o): o is Rollup.OutputChunk => o.type === "chunk")!;
  // a module of three strings, no imports: run as CommonJS
  const mod = { exports: {} as { head: string; embed: string; note: string } };
  new Function("module", "exports", chunk.code)(mod, mod.exports);
  const m = mod.exports;
  // the note kit adds its sheet with `s.textContent = "<its CSS>"` (vite.config.ts iifeKit)
  const css = /\.textContent=("(?:[^"\\]|\\.)*")/.exec(m.note);
  return { head: m.head, embed: m.embed, note: css ? JSON.parse(css[1]) as string : "", failure: modulePage("", "") };
}

/** The sheets in a piece of HTML, as one string. */
const sheetsOf = (html: string) => [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join("\n");
const KNOWN = new Set(Object.keys(KNOWN_HAS));

describe("the CSS inside every applet frame, on an older WebView (Daylight DC-1)", () => {
  beforeAll(async () => { shipped = await buildShipped(); }, 120_000);

  it("is the real thing: the kit's sheets, the column and the note renderer's sheet, not the test build's empty strings", () => {
    expect(shipped.head.length).toBeGreaterThan(50_000);
    expect(shipped.head).toContain(".pa-row");
    expect(shipped.head).toContain(".pa-has-page");
    expect(shipped.head).toContain(".pa-empty-root");
    expect(shipped.note.length).toBeGreaterThan(1_000);
    expect(shipped.failure).toContain(".parachute-error");
  });

  it.each(["head", "embed", "note", "failure"] as const)("the %s: no unguarded :has(), color-mix(), light-dark() or dvh/svh/lvh", (part) => {
    const css = part === "note" ? shipped.note : sheetsOf(shipped[part]);
    expect(unguardedModernCss(css, KNOWN).map((f) => `${f.what}: ${f.where} { ${f.text} }`)).toEqual([]);
  });

  it.each(["light", "dark", "daylight"] as const)("the look's own tokens (%s) carry none of them", (look) => {
    const t = look === "daylight" ? tokensOf(onScreen(DEFAULT_THEME, "daylight"), false) : tokensOf({ ...DEFAULT_THEME, scheme: look }, look === "dark");
    expect(unguardedModernCss(cssOf(t))).toEqual([]);
  });

  it("every known :has() use is still shipped (the list holds no stale entry)", () => {
    const all = [sheetsOf(shipped.head), sheetsOf(shipped.embed), shipped.note].join("\n");
    const found = new Set(unguardedModernCss(all).filter((f) => f.what === "has").map((f) => f.where));
    expect([...KNOWN].filter((s) => !found.has(s))).toEqual([]);
  });

  it("read as the old WebView reads it (e2e/oldwebview.ts, what the bench serves with webview=old), nothing newer is left", () => {
    const css = sheetsOf(shipped.head) + "\n" + shipped.note;
    expect(css).toMatch(/:has\(|color-mix\(/);
    expect(asOldWebView(css)).not.toMatch(/:has\(|color-mix\(|light-dark\(|\d[dsl]v(?:h|w|i|b|min|max)\b/i);
  });
});

// The shell's own sheets (T-734): the bar, the sidebar, the group panel, Settings, the recorder's dock. The Daylight
// DC-1 draws the shell in the same old WebView, so the shell holds to the same rules, with no known :has() at all:
// each layout that once read the page with :has() is told by a class the shell sets (Settings' Group, the applet
// screen's `applet-docked`, `.line-wrap`, `span.check`).
describe("the shell's own CSS, on an older WebView (Daylight DC-1)", () => {
  const sheets = ["src/styles.css", "src/shell/media-viewer.css"] as const;
  it.each(sheets)("%s: no :has() at all", async (file) => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(join(process.cwd(), file), "utf8");
    expect(css.length).toBeGreaterThan(file === "src/styles.css" ? 20_000 : 100);
    expect(unguardedModernCss(css).filter((f) => f.what === "has").map((f) => `${f.where} { ${f.text} }`)).toEqual([]);
    // not even guarded: the shell has no layout that waits on a newer WebView
    expect(css.replace(/\/\*[\s\S]*?\*\//g, "")).not.toMatch(/:has\(/);
  });
  it.each(sheets)("%s: no unguarded color-mix(), light-dark() or dvh/svh/lvh", async (file) => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(join(process.cwd(), file), "utf8");
    expect(unguardedModernCss(css).map((f) => `${f.what}: ${f.where} { ${f.text} }`)).toEqual([]);
  });
});
