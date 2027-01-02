// @vitest-environment node
// The app's stylesheets parse cleanly: a stray brace closes a layer early, and every rule after it then beats the
// layered ones whatever their specificity (T-476, caught in review of the Mac sidebar).
// A WebView older than Chromium 108 (the Daylight DC-1) doesn't know dvh/svh/lvh/dvw, color-mix() (111+) or
// light-dark() (123+). A plain declaration with no var() is dropped at parse time so the fallback right before it
// survives, but ANY declaration mixing var(...) or env(...) (both substitution functions) with a newer unit/function
// (or a custom property carrying one) is accepted at parse time and fails at computed-value time (CSS Variables Level 1 §3, IACVT → unset), clobbering the
// earlier fallback instead of falling back to it (T-683). Those MUST live inside a matching @supports (...) block.
import { readdirSync, readFileSync } from "node:fs";
import { transformSync } from "esbuild";
import { describe, expect, it } from "vitest";

const NEW_VIEWPORT = /\d[dsl]v(?:h|w|i|b|min|max)\b/i;
const NEW_VIEWPORT_ALL = /(\d)([dsl]v(?:h|w|i|b|min|max))\b/gi;
const NEW_VIEWPORT_FALLBACK = /(\d)[dsl]v(h|w|i|b|min|max)\b/gi;

type Decl = { text: string; line: number; prev: string; scopeKey: string; supports: string[] };

const AT_NESTING = /^@(?:media|supports|layer|container|scope|document|keyframes|-webkit-keyframes)\b/i;
const AT_SCOPE = /^@(?:media|container|scope|layer)\b/i;

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));
}

/** Parse declarations with their enclosing @supports conditions and selector scope. */
function collectDecls(css: string): Decl[] {
  const src = stripComments(css);
  const out: Decl[] = [];

  const walk = (start: number, end: number, startLine: number, isRule: boolean, scope: string[], supports: string[]) => {
    let i = start, line = startLine, paren = 0, quote = "", buf = "", bufLine = startLine, prev = "";
    const flushDecl = () => {
      const text = buf.replace(/\s+/g, " ").trim();
      if (text) {
        if (isRule) out.push({ text, line: bufLine, prev, scopeKey: scope.join(" | "), supports: [...supports] });
        prev = text;
      }
      buf = "";
    };
    while (i < end) {
      const ch = src[i];
      if (quote) {
        buf += ch;
        if (ch === "\\" && i + 1 < end) { i++; buf += src[i]; if (src[i] === "\n") line++; }
        else if (ch === quote) quote = "";
        else if (ch === "\n") line++;
        i++;
        continue;
      }
      if (ch === '"' || ch === "'") {
        if (!buf.trim()) bufLine = line;
        quote = ch; buf += ch; i++; continue;
      }
      if (ch === "(") { if (!buf.trim()) bufLine = line; paren++; buf += ch; i++; continue; }
      if (ch === ")") { paren = Math.max(0, paren - 1); buf += ch; i++; continue; }
      if (paren === 0 && ch === ";") { flushDecl(); i++; continue; }
      if (paren === 0 && ch === "{") {
        const header = buf.replace(/\s+/g, " ").trim();
        buf = "";
        // find matching }
        let depth = 1, j = i + 1, innerLine = line, q = "";
        while (j < end && depth > 0) {
          const c = src[j];
          if (q) {
            if (c === "\\" && j + 1 < end) { j++; if (src[j] === "\n") innerLine++; }
            else if (c === q) q = "";
            else if (c === "\n") innerLine++;
          } else if (c === '"' || c === "'") { q = c; }
          else if (c === "{") depth++;
          else if (c === "}") depth--;
          else if (c === "\n") innerLine++;
          j++;
        }
        const innerStart = i + 1, innerEnd = depth === 0 ? j - 1 : end;
        if (header.startsWith("@") && AT_NESTING.test(header)) {
          const nextSupports = /^@supports\b/i.test(header) ? [...supports, header] : supports;
          const nextScope = AT_SCOPE.test(header) ? [...scope, header] : scope;
          walk(innerStart, innerEnd, line, false, nextScope, nextSupports);
        } else {
          walk(innerStart, innerEnd, line, true, [...scope, header], supports);
        }
        i = j;
        line = innerLine;
        prev = "";
        continue;
      }
      if (!buf.trim() && !/\s/.test(ch)) bufLine = line;
      buf += ch;
      if (ch === "\n") line++;
      i++;
    }
    flushDecl();
  };

  walk(0, src.length, 1, false, [], []);
  return out;
}

/** Post-Chromium-108 features referenced in a CSS declaration value. */
function newerFeatures(decl: string): string[] {
  const feats = new Set<string>();
  for (const m of decl.matchAll(NEW_VIEWPORT_ALL)) feats.add(m[2].toLowerCase());
  if (/\bcolor-mix\(/i.test(decl)) feats.add("color-mix(");
  if (/\blight-dark\(/i.test(decl)) feats.add("light-dark(");
  return [...feats];
}

function supportsFeature(supports: string[], feat: string): boolean {
  // A header with `not` or `or` may hold on an old WebView without the feature, so it guards nothing.
  const positive = supports.filter((s) => !/\b(?:not|or)\b/i.test(s)).join(" ");
  if (!positive) return false;
  if (feat === "color-mix(") return /color-mix\(/i.test(positive);
  if (feat === "light-dark(") return /light-dark\(/i.test(positive);
  return new RegExp(`\\d${feat}\\b`, "i").test(positive);
}

/** Each declaration in a dynamic, small or large viewport unit without a matching plain vh/vw base fallback. */
function dvhWithoutFallback(file: string, css = readFileSync(file, "utf8")): string[] {
  const decls = collectDecls(css);
  const unconditional = new Map<string, Set<string>>();
  for (const d of decls) {
    if (d.supports.length === 0) {
      let set = unconditional.get(d.scopeKey);
      if (!set) { set = new Set(); unconditional.set(d.scopeKey, set); }
      set.add(d.text);
    }
  }
  const out: string[] = [];
  for (const d of decls) {
    if (!NEW_VIEWPORT.test(d.text)) continue;
    const fallback = d.text.replace(NEW_VIEWPORT_FALLBACK, "$1v$2");
    const units = [...new Set([...d.text.matchAll(NEW_VIEWPORT_ALL)].map((m) => m[2].toLowerCase()))];
    const guarded = units.every((u) => supportsFeature(d.supports, u));
    if (guarded) {
      if (!unconditional.get(d.scopeKey)?.has(fallback)) out.push(`${file}:${d.line}: ${d.text} (missing unconditional ${fallback})`);
    } else if (d.text.startsWith("--") || d.prev !== fallback) {
      out.push(`${file}:${d.line}: ${d.text}`);
    }
  }
  return out;
}

/** Each declaration mixing var(...) or env(...) (or a custom property) with a post-Chromium-108 feature outside a matching @supports. */
function unguardedIacvt(file: string, css = readFileSync(file, "utf8")): string[] {
  const out: string[] = [];
  for (const d of collectDecls(css)) {
    const feats = newerFeatures(d.text);
    if (feats.length === 0) continue;
    if (!/\b(?:var|env)\(/i.test(d.text) && !d.text.startsWith("--")) continue;
    const missing = feats.filter((f) => !supportsFeature(d.supports, f));
    if (missing.length > 0) out.push(`${file}:${d.line}: ${d.text} (missing @supports for ${missing.join(", ")})`);
  }
  return out;
}

const cssFiles = () => ["src", "applets", "packages"].flatMap((d) =>
  readdirSync(d, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".css") && !f.includes("node_modules") && !f.includes("/dist/") && !f.startsWith("dist/"))
    .map((f) => `${d}/${f}`));

describe("the stylesheets", () => {
  for (const f of ["src/styles.css", "src/theme/motion.css", "src/theme/fonts.css", "src/theme/fonts/ink.css", "src/theme/fonts/studio.css", "src/theme/fonts/gallery.css", "src/theme/fonts/broadsheet.css", "src/kit/base.css", "src/kit/parts.css", "packages/surface-render/rich-notes-kit.css"]) it(`${f} parses with no warnings`, () => {
    expect(transformSync(readFileSync(f, "utf8"), { loader: "css" }).warnings.map((w) => `${w.location?.line}: ${w.text}`)).toEqual([]);
  });

  it("every dvh/svh/lvh/dvw declaration has a matching vh/vw base fallback", () => {
    const files = cssFiles();
    expect(files.length).toBeGreaterThan(2);
    expect(files.flatMap((f) => dvhWithoutFallback(f))).toEqual([]);
  });

  it("never mixes var() or custom properties with post-Chromium-108 features outside matching @supports (IACVT)", () => {
    const files = cssFiles();
    expect(files.length).toBeGreaterThan(2);
    expect(files.flatMap((f) => unguardedIacvt(f))).toEqual([]);
  });

  it("catches IACVT and missing-fallback edge cases in the guard itself", () => {
    const badDvhVar = `.a { min-height: calc(100vh - var(--h)); min-height: calc(100dvh - var(--h)); }`;
    expect(unguardedIacvt("test.css", badDvhVar)).toHaveLength(1);

    const goodDvhVar = `.a { min-height: calc(100vh - var(--h)); } @supports (height: 100dvh) { .a { min-height: calc(100dvh - var(--h)); } }`;
    expect(unguardedIacvt("test.css", goodDvhVar)).toEqual([]);
    expect(dvhWithoutFallback("test.css", goodDvhVar)).toEqual([]);

    const missingBase = `@supports (height: 100dvh) { .a { min-height: calc(100dvh - var(--h)); } }`;
    expect(dvhWithoutFallback("test.css", missingBase)).toHaveLength(1);

    const partialGuard = `@supports (color: color-mix(in srgb, black, white)) { .a { background: light-dark(color-mix(in srgb, var(--ink) 22%, transparent), rgb(0 0 0 / .45)); } }`;
    expect(unguardedIacvt("test.css", partialGuard)).toHaveLength(1);

    const dvhEnv = `.a { max-height: calc(100vh - env(safe-area-inset-bottom)); max-height: calc(100dvh - env(safe-area-inset-bottom)); }`;
    expect(unguardedIacvt("test.css", dvhEnv)).toHaveLength(1);

    const orGuard = `@supports (height: 100dvh) or (display: grid) { .a { min-height: calc(100dvh - var(--h)); } }`;
    expect(unguardedIacvt("test.css", orGuard)).toHaveLength(1);

    const customProp = `.a { --sunk: color-mix(in srgb, var(--line) 45%, var(--surface)); }`;
    expect(unguardedIacvt("test.css", customProp)).toHaveLength(1);
  });
});
