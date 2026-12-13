// What a WebView older than Chromium 108 (the Daylight DC-1, Android WebView 100) can't read in a stylesheet, found
// rule by rule (T-721 Phase 2, src/kit/oldWebviewCss.test.ts). Such a WebView drops a selector with :has() (105+) and the
// whole rule with it; drops a plain declaration with dvh/svh/lvh (108+), color-mix() (111+) or light-dark() (123+), so a
// fallback written just before it in the same rule stands; and takes one that also holds var() or env() at parse time,
// then loses it at computed-value time (IACVT: `unset`, clobbering the fallback). So each use must be:
//   :has()                 inside @supports selector(:has(…)), or named in the caller's list of known uses (each with
//                          what the old WebView shows instead)
//   color-mix(), light-dark()  inside a positive @supports naming it, or (no var()/env()) right after a fallback for
//                          the same property
//   dvh/svh/lvh/dv*        right after the same declaration in vh/vw (no var()/env() in it), or inside a positive
//                          @supports naming the unit
//   a custom property      carrying one only inside a positive @supports naming it (unguarded, every var() of it
//                          would go IACVT)
// `@supports not (…)` and `… or …` guard nothing (an old WebView may pass them).

export type CssRule = { selector: string; supports: string[]; decls: string[] };
export type CssFinding = { what: "has" | "color-mix" | "light-dark" | "viewport-unit" | "custom-property"; where: string; text: string };

const NEW_UNIT = /\d([dsl]v(?:h|w|i|b|min|max))\b/i;
const NEW_UNIT_ALL = /(\d)[dsl]v(h|w|i|b|min|max)\b/gi;
const FUNCS = [["color-mix", /\bcolor-mix\(/i], ["light-dark", /\blight-dark\(/i]] as const;

/** Split at top-level `;` (outside parentheses and strings). */
function splitDecls(body: string): string[] {
  const out: string[] = [];
  let start = 0, paren = 0, quote = "";
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (quote) { if (ch === "\\") i++; else if (ch === quote) quote = ""; continue; }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "(") paren++;
    else if (ch === ")") paren = Math.max(0, paren - 1);
    else if (ch === ";" && paren === 0) { out.push(body.slice(start, i)); start = i + 1; }
  }
  out.push(body.slice(start));
  return out.map((d) => d.replace(/\s+/g, " ").trim()).filter(Boolean);
}

/** Every style rule in a sheet, with the @supports conditions around it. */
export function rulesOf(css: string): CssRule[] {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out: CssRule[] = [];
  const walk = (from: number, to: number, supports: string[]) => {
    let i = from, start = from, quote = "", paren = 0;
    while (i < to) {
      const ch = src[i];
      if (quote) { if (ch === "\\") i++; else if (ch === quote) quote = ""; i++; continue; }
      if (ch === '"' || ch === "'") { quote = ch; i++; continue; }
      if (ch === "(") { paren++; i++; continue; }
      if (ch === ")") { paren = Math.max(0, paren - 1); i++; continue; }
      if (ch === ";" && paren === 0) { start = ++i; continue; }
      if (ch === "{" && paren === 0) {
        const header = src.slice(start, i).replace(/\s+/g, " ").trim();
        let depth = 1, j = i + 1, q = "";
        while (j < to && depth > 0) {
          const c = src[j];
          if (q) { if (c === "\\") j++; else if (c === q) q = ""; }
          else if (c === '"' || c === "'") q = c;
          else if (c === "{") depth++;
          else if (c === "}") depth--;
          j++;
        }
        const inner = [i + 1, depth === 0 ? j - 1 : to] as const;
        if (/^@supports\b/i.test(header)) walk(inner[0], inner[1], [...supports, header]);
        else if (/^@(?:media|layer|container|scope|document)\b/i.test(header)) walk(inner[0], inner[1], supports);
        else if (!header.startsWith("@")) out.push({ selector: header, supports, decls: splitDecls(src.slice(inner[0], inner[1])) });
        // @keyframes, @font-face, @property: read as written by every WebView
        i = j; start = j; continue;
      }
      i++;
    }
  };
  walk(0, src.length, []);
  return out;
}

/** Whether these @supports conditions guarantee `feature` (a positive test naming it). */
const guards = (supports: string[], feature: RegExp) => supports.some((s) => !/(?<![:\w-])(?:not|or)\b/i.test(s) && feature.test(s));

/** Each use in `css` an older WebView can't read and nothing guards. `knownHas`: selectors with :has() known and
 *  accepted (what the old WebView shows instead is said where the list is kept). */
export function unguardedModernCss(css: string, knownHas: ReadonlySet<string> = new Set()): CssFinding[] {
  const out: CssFinding[] = [];
  for (const r of rulesOf(css)) {
    if (/:has\(/i.test(r.selector) && !guards(r.supports, /selector\(\s*[^)]*:has\(/i) && !knownHas.has(r.selector)) out.push({ what: "has", where: r.selector, text: r.selector });
    r.decls.forEach((d, k) => {
      const colon = d.indexOf(":");
      if (colon < 0) return;
      const prop = d.slice(0, colon).trim(), val = d.slice(colon + 1).trim();
      const subst = /\b(?:var|env)\(/i.test(val);
      const prev = k > 0 ? r.decls[k - 1] : "";
      const prevProp = prev.slice(0, Math.max(0, prev.indexOf(":"))).trim();
      for (const [name, re] of FUNCS) {
        if (!re.test(val) || guards(r.supports, re)) continue;
        // a custom property is taken whole, whatever it holds: no fallback before it helps
        if (prop.startsWith("--")) { out.push({ what: "custom-property", where: r.selector, text: d }); continue; }
        const fallback = !subst && prevProp === prop && !FUNCS.some(([, f]) => f.test(prev));
        if (!fallback) out.push({ what: name, where: r.selector, text: d });
      }
      const unit = NEW_UNIT.exec(val);
      if (unit && !guards(r.supports, new RegExp(`\\d${unit[1]}\\b`, "i"))) {
        if (prop.startsWith("--")) { out.push({ what: "custom-property", where: r.selector, text: d }); return; }
        const fallback = !subst && prev === d.replace(NEW_UNIT_ALL, "$1v$2");
        if (!fallback) out.push({ what: "viewport-unit", where: r.selector, text: d });
      }
    });
  }
  return out;
}
