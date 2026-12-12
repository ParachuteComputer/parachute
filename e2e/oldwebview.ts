// Models how a WebView older than Chromium 108 (the Daylight DC-1) reads a stylesheet, including CSS Variables
// Level 1 §3 Invalid at Computed-Value Time (IACVT):
// - @supports blocks testing unsupported features (dvh/svh/lvh/dvw, color-mix(), light-dark(), :has()) evaluate to
//   false and are dropped whole.
// - Rules whose selector contains :has() are dropped whole (Chromium < 105).
// - Unguarded declarations using dvh/svh/lvh/dvw, color-mix() or light-dark():
//     * without var(): rejected at parse time (dropped — an earlier fallback survives);
//     * with var() or env() (both substitution functions in Blink): accepted at parse time, then IACVT at computed-value time (replaced with `unset`, clobbering
//       any earlier fallback instead of falling back to it);
//     * custom properties (--*): modelled as `initial`. A real old WebView keeps the tokens and each var(--x) using it
//       goes IACVT, ignoring var(--x, fallback)'s fallback; styles.test.ts forbids such custom properties outright.

const UNSUPPORTED = /\d[dsl]v(?:h|w|i|b|min|max)\b|color-mix\(|light-dark\(/i;
const UNSUPPORTED_SUPPORTS = /\d[dsl]v(?:h|w|i|b|min|max)\b|color-mix\(|light-dark\(|:has\(/i;
const AT_CONTAINER = /^@(?:media|layer|container|scope|document)\b/i;
const AT_VERBATIM = /^@(?:keyframes|-webkit-keyframes|font-face|page|property)\b/i;

function splitDecls(body: string): string[] {
  const out: string[] = [];
  let start = 0, paren = 0, quote = "";
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (quote) {
      if (ch === "\\" && i + 1 < body.length) i++;
      else if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === "(") { paren++; continue; }
    if (ch === ")") { paren = Math.max(0, paren - 1); continue; }
    if (paren === 0 && ch === ";") {
      out.push(body.slice(start, i));
      start = i + 1;
    }
  }
  if (start < body.length) out.push(body.slice(start));
  return out;
}

function transformDecls(body: string): string {
  const kept: string[] = [];
  for (const raw of splitDecls(body)) {
    const decl = raw.trim();
    if (!decl) continue;
    const colon = decl.indexOf(":");
    if (colon === -1) { kept.push(decl); continue; }
    const prop = decl.slice(0, colon).trim();
    const val = decl.slice(colon + 1).trim();
    if (!UNSUPPORTED.test(val)) {
      kept.push(decl);
    } else if (prop.startsWith("--")) {
      kept.push(`${prop}:initial`);
    } else if (/\b(?:var|env)\(/i.test(val)) {
      kept.push(`${prop}:unset`);
    }
    // else: no var() → rejected at parse time, so drop and let the prior fallback stand
  }
  return kept.join(";");
}

function walkStatements(css: string): string {
  let out = "", i = 0, start = 0, paren = 0, quote = "";
  while (i < css.length) {
    const ch = css[i];
    if (quote) {
      if (ch === "\\" && i + 1 < css.length) i += 2;
      else { if (ch === quote) quote = ""; i++; }
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; i++; continue; }
    if (ch === "(") { paren++; i++; continue; }
    if (ch === ")") { paren = Math.max(0, paren - 1); i++; continue; }
    if (paren === 0 && ch === ";") {
      out += css.slice(start, i + 1);
      i++; start = i; continue;
    }
    if (paren === 0 && ch === "{") {
      const header = css.slice(start, i).trim();
      let depth = 1, j = i + 1, q = "";
      while (j < css.length && depth > 0) {
        const c = css[j];
        if (q) {
          if (c === "\\" && j + 1 < css.length) j += 2;
          else { if (c === q) q = ""; j++; }
        } else if (c === '"' || c === "'") { q = c; j++; }
        else if (c === "{") { depth++; j++; }
        else if (c === "}") { depth--; j++; }
        else j++;
      }
      const inner = css.slice(i + 1, depth === 0 ? j - 1 : css.length);
      if (/^@supports\b/i.test(header)) {
        if (!UNSUPPORTED_SUPPORTS.test(header) || /^@supports\s+not\b/i.test(header)) {
          out += `${header}{${walkStatements(inner)}}`;
        }
      } else if (AT_CONTAINER.test(header)) {
        out += `${header}{${walkStatements(inner)}}`;
      } else if (AT_VERBATIM.test(header)) {
        out += `${header}{${inner}}`;
      } else if (!/:has\(/i.test(header)) {
        out += `${header}{${transformDecls(inner)}}`;
      }
      i = j; start = j; continue;
    }
    i++;
  }
  if (start < css.length) out += css.slice(start);
  return out;
}

/** Whether a stylesheet holds anything such a WebView reads differently (so asOldWebView really changes it). */
export const hasNewerCss = (css: string) => UNSUPPORTED_SUPPORTS.test(css.replace(/\/\*[\s\S]*?\*\//g, ""));

/** Transform a stylesheet as a WebView older than Chromium 108 reads it (with CSS Variables IACVT). */
export function asOldWebView(css: string): string {
  return walkStatements(css.replace(/\/\*[\s\S]*?\*\//g, ""));
}
