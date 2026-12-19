// The theme's stylesheet on the bench (T-1256 Slice 4, Fable §3.3): sheets kept on this device as the app keeps them
// (src/theme/sheetChoice.ts), and two pages of their own that judge the check's output in Chromium itself.
//   bench/?applet=parts&theme=light&state=sample&sheet=<example|hostile>   an applet with a sheet kept
//   bench/?sheets=corpus                                                    every hostile sheet, as Chromium parses it
//   bench/?sheets=cascade[&still=1]                                         the layers' order, as Chromium applies it
import { SHEET_CASES } from "../src/theme/sheet.cases";
import { checkSheet } from "../src/theme/sheet";
import { frameHead } from "../src/kit/frameCss";

/** The spec's example (Fable §3.1), with one mark of its own to look for. */
const EXAMPLE = `.pa-card { box-shadow: 0 1px 0 var(--line), 0 18px 40px -22px rgb(0 0 0 / .35); outline: 3px solid rgb(10, 20, 30); }
.launcher-group { margin-block: 14px; }
@keyframes settle { from { transform: translateY(6px); opacity: .85; } }
.pa-list li { animation: settle var(--t-state) var(--ease-out) both; }`;

/** Every way out the corpus tries that a balanced sheet can hold, in one: kept, then run on a real applet. */
const HOSTILE = `${SHEET_CASES.filter((c) => !c.refused && !/NUL|surrogate/.test(c.name)).map((c) => c.css).join("\n")}
.pa-card { outline: 3px solid rgb(10, 20, 30); }`;

export const BENCH_SHEETS: Record<string, string> = { example: EXAMPLE, hostile: HOSTILE };

export type CorpusRow = {
  name: string; refusedByCheck: boolean; expectRefused: boolean;
  /** The top-level rules Chromium read from the check's output: their kind and layer name. */
  top: { kind: string; name?: string }[];
  /** Anything Chromium read that may never be there: an @import, @font-face, @namespace, @page, a URL not data:. */
  bad: string[];
};
export type CascadeReport = Record<string, string>;

function walk(rules: CSSRuleList, bad: string[]) {
  for (const r of Array.from(rules)) {
    if (r instanceof CSSImportRule) bad.push(`@import ${r.href}`);
    else if (r instanceof CSSFontFaceRule) bad.push("@font-face");
    else if (typeof CSSNamespaceRule !== "undefined" && r instanceof CSSNamespaceRule) bad.push("@namespace");
    else if (r instanceof CSSPageRule) bad.push("@page");
    // every declaration as Chromium serializes it: a url( that isn't a data: image is a way out
    const style = (r as CSSStyleRule).style as CSSStyleDeclaration | undefined;
    if (style) for (let k = 0; k < style.length; k++) {
      const v = style.getPropertyValue(style[k]);
      for (const m of v.matchAll(/url\(\s*["']?([^"')]*)/gi)) if (!/^data:image\//i.test(m[1])) bad.push(`${style[k]}: ${v.slice(0, 80)}`);
      if (/image-set\(|(?:^|[^-\w])image\(|(?:^|[^-\w])src\(|element\(/i.test(v)) bad.push(`${style[k]}: ${v.slice(0, 80)}`);
    }
    const kids = (r as CSSGroupingRule).cssRules;
    if (kids) walk(kids, bad);
  }
}

/** Each case through the check, then through Chromium's parser in a document of its own (nothing loads there). */
export function corpus(): CorpusRow[] {
  return SHEET_CASES.map((c) => {
    const r = checkSheet(c.css);
    const row: CorpusRow = { name: c.name, refusedByCheck: !r.ok, expectRefused: !!c.refused, top: [], bad: [] };
    if (!r.ok) return row;
    const doc = document.implementation.createHTMLDocument("corpus");
    const style = doc.createElement("style");
    style.textContent = r.css;
    doc.head.appendChild(style);
    const sheet = style.sheet!;
    row.top = Array.from(sheet.cssRules).map((x) => ({ kind: x.constructor.name, ...(x instanceof CSSLayerBlockRule ? { name: x.name } : {}) }));
    walk(sheet.cssRules, row.bad);
    return row;
  });
}

/** The layers as Chromium applies them, in a frame made with the app's own head (frameHead): the person's sheet over the
 *  kit and the app's screens, an applet's own CSS over the sheet but where the sheet says !important, and the guard over
 *  everything, the sheet's !important and its own `@layer parachute.guard` included, when the frame is still. */
export async function cascade(still: boolean): Promise<CascadeReport> {
  const sheet = checkSheet(`.pa-card { color: rgb(200, 0, 0); }
.app-thing { color: rgb(200, 0, 0); }
.own { color: rgb(200, 0, 0); }
.own-important { color: rgb(0, 150, 0) !important; }
.anim { animation: spin 3s infinite !important; transition: color 2s !important; }
@layer parachute.guard { .anim { animation-duration: 5s !important; transition-duration: 4s !important; } }
@keyframes spin { to { transform: rotate(1turn); } }`);
  if (!sheet.ok) throw new Error(sheet.why);
  const frame = document.createElement("iframe");
  frame.srcdoc = `<!doctype html><html data-motion="${still ? "still" : "flowing"}"><head>${frameHead(":root{--surface:#fff;}", { sheet: sheet.css })}`
    + `<style>@layer parachute.app{.app-thing{color:rgb(9,9,9)}}.own{color:rgb(1,2,3)}.own-important{color:rgb(1,2,3)}</style></head>`
    + `<body><div class="pa-card">card</div><p class="app-thing">app</p><p class="own">own</p><p class="own-important">own!</p><p class="anim">anim</p></body></html>`;
  await new Promise<void>((done) => { frame.addEventListener("load", () => done(), { once: true }); document.body.appendChild(frame); });
  const d = frame.contentDocument!;
  const cs = (sel: string) => getComputedStyle(d.querySelector(sel)!);
  return {
    card: cs(".pa-card").color,
    app: cs(".app-thing").color,
    own: cs(".own").color,
    ownImportant: cs(".own-important").color,
    animationDuration: cs(".anim").animationDuration,
    transitionDuration: cs(".anim").transitionDuration,
    // the first order statement in the frame (the frame's realm: its rules are not this page's CSSLayerStatementRule)
    layers: Array.from(d.styleSheets).flatMap((s) => Array.from(s.cssRules)).filter((r) => r.constructor.name === "CSSLayerStatementRule").map((r) => (r as CSSLayerStatementRule).nameList.join(",")).slice(0, 1).join(""),
  };
}
