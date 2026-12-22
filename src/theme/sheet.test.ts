// The theme's stylesheet check (sheet.ts, Fable §3.1, §3.3) against the hostile corpus (sheet.cases.ts). The output is
// judged here by plain patterns of this file's own, never by the check's tokenizer, so a bug there can't hide itself;
// the bench reads the same corpus through Chromium's own parser (bench/main.ts `?sheets=corpus`, bench/matrix.spec.ts).
import { describe, expect, it } from "vitest";
import { SHEET_CASES } from "./sheet.cases";
import { SHEET_MAX_BYTES, checkSheet, isStillDataImage, sha256Hex, sheetSourceOf } from "./sheet";
import { createHash } from "node:crypto";

/** A name as CSS may spell it: each letter as itself, in either case, or as a hex escape (`\75 `, `\000055`). */
const spelled = (word: string) => word.split("").map((ch) => {
  if (!/[a-z]/i.test(ch)) return `(?:\\\\?${ch.replace(/[-.]/g, "\\$&")}|\\\\0{0,4}${ch.charCodeAt(0).toString(16)}\\s?)`;
  const lo = ch.toLowerCase().charCodeAt(0).toString(16), up = ch.toUpperCase().charCodeAt(0).toString(16);
  return `(?:${ch.toLowerCase()}|${ch.toUpperCase()}|\\\\0{0,4}(?:${lo}|${up})\\s?|\\\\${ch.toLowerCase()}|\\\\${ch.toUpperCase()})`;
}).join("");

const STRING = /"(?:[^"\\\n]|\\[\s\S])*"|'(?:[^'\\\n]|\\[\s\S])*'/g;
const unescape = (s: string) => s.replace(/\\([0-9a-fA-F]{1,6})\s?|\\([\s\S])/g, (_m, h: string | undefined, c: string | undefined) => (h ? String.fromCodePoint(parseInt(h, 16) || 0xfffd) : c!));

/** What a sheet as written out may never hold, whatever the check thought of it. Empty: nothing. */
function breaches(css: string): string[] {
  const out: string[] = [];
  if (!css.startsWith("@layer parachute.theme{") || !css.endsWith("}")) out.push("not wrapped in @layer parachute.theme");
  if (/<\//.test(css)) out.push("spells </");
  // the wrapper's braces: the first { closes only at the very end (strings and comments skipped)
  // (a comment separates what is either side of it, as in CSS: `u/**/rl(` is a `u`, then a function `rl(`)
  const bare = css.replace(STRING, '""').replace(/\/\*[\s\S]*?\*\//g, " ");
  let depth = 0;
  for (let k = 0; k < bare.length; k++) {
    if (bare[k] === "{") depth++;
    else if (bare[k] === "}") { depth--; if (depth === 0 && k !== bare.length - 1) out.push("the layer closes before the end"); if (depth < 0) out.push("a } with nothing open"); }
  }
  if (depth !== 0) out.push("braces don't pair");
  if (/\/\*(?![\s\S]*?\*\/)/.test(css.replace(STRING, '""'))) out.push("a comment never closed");
  // every url(…): only a quoted data: image
  for (const m of css.matchAll(new RegExp(`${spelled("url")}\\(\\s*`, "g"))) {
    const after = css.slice(m.index! + m[0].length);
    const str = /^"((?:[^"\\\n]|\\[\s\S])*)"\s*\)/.exec(after);
    if (!str || !/^data:image\/(png|jpeg|webp|svg\+xml)[;,]/i.test(unescape(str[1]))) out.push(`url( to ${after.slice(0, 40)}`);
  }
  const code = bare; // strings emptied, comments gone: what a parser reads as names
  for (const fn of ["image-set", "-webkit-image-set", "image", "src", "element", "-moz-element", "expression"])
    if (new RegExp(`(?:^|[^\\w-])${spelled(fn)}\\(`, "i").test(code)) out.push(`${fn}(`);
  for (const at of ["import", "font-face", "namespace", "charset", "page", "document", "-moz-document", "counter-style"])
    if (new RegExp(`@${spelled(at)}(?![\\w-])`, "i").test(code)) out.push(`@${at}`);
  for (const prop of ["behavior", "-moz-binding"]) if (new RegExp(`(?:^|[;{\\s])${spelled(prop)}\\s*:`, "i").test(code)) out.push(prop);
  // any address in a url-taking place (a network URL anywhere outside a string)
  if (/(?:https?:)?\/\/evil|https?:\/\//i.test(code)) {
    // allowed only as plain tokens in no url-taking function (u/**/rl( is two names and a function rl(): no address)
    if (new RegExp(`${spelled("url")}\\(`, "i").test(code)) out.push("a network address in a url(");
  }
  return out;
}

describe("the hostile stylesheets (sheet.cases.ts)", () => {
  it("are at least 60", () => {
    expect(SHEET_CASES.length).toBeGreaterThanOrEqual(60);
    expect(new Set(SHEET_CASES.map((c) => c.name)).size).toBe(SHEET_CASES.length);
  });

  it.each(SHEET_CASES.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    const r = checkSheet(c.css);
    if (c.refused) {
      expect(r.ok, r.ok ? r.css.slice(0, 200) : "").toBe(false);
      return;
    }
    expect(r.ok, r.ok ? "" : r.why).toBe(true);
    if (!r.ok) return;
    expect(breaches(r.css)).toEqual([]);
    for (const k of c.keeps ?? []) expect(r.css).toContain(k);
  });

  it("no output, across the corpus, holds a network URL, an @import, a breakout or a </", () => {
    const all = SHEET_CASES.map((c) => checkSheet(c.css)).filter((r) => r.ok).map((r) => (r.ok ? r.css : ""));
    expect(all.length).toBeGreaterThan(80);
    for (const css of all) expect(breaches(css)).toEqual([]);
  });

  it("the judge here catches what it should (each breach, written out by hand, is seen)", () => {
    expect(breaches(`@layer parachute.theme{a{background:url(https://evil.example/x)}}`)).toContain("url( to https://evil.example/x)}}");
    expect(breaches(`@layer parachute.theme{a{background:\\75rl("https://evil")}}`).join()).toMatch(/url\(/);
    expect(breaches(`@layer parachute.theme{@import "x";}`)).toContain("@import");
    expect(breaches(`@layer parachute.theme{@\\69mport "x";}`)).toContain("@import");
    expect(breaches(`@layer parachute.theme{a{}}b{}`)).toContain("the layer closes before the end");
    expect(breaches(`@layer parachute.theme{a{content:"</style>"}}`)).toContain("spells </");
    expect(breaches(`@layer parachute.theme{a{background:image-set("x" 1x)}}`)).toContain("image-set(");
    expect(breaches(`@layer parachute.theme{a{background:url("data:image/png;base64,AAAA")}}`)).toEqual([]);
  });
});

describe("checkSheet", () => {
  it("keeps the spec's example whole, inside its layer (Fable §3.1)", () => {
    const example = ".pa-card { box-shadow: 0 1px 0 var(--line), 0 18px 40px -22px rgb(0 0 0 / .35); }\n.launcher-group { margin-block: 14px; }\n@keyframes settle { from { transform: translateY(6px); opacity: .85; } }\n.pa-list li { animation: settle var(--t-state) var(--ease-out) both; }";
    const r = checkSheet(example);
    expect(r).toMatchObject({ ok: true, rules: 5, cut: 0 });
    if (!r.ok) return;
    expect(r.css).toBe("@layer parachute.theme{.pa-card{box-shadow: 0 1px 0 var(--line), 0 18px 40px -22px rgb(0 0 0 / .35);}.launcher-group{margin-block: 14px;}@keyframes settle {from{transform: translateY(6px);opacity: .85;}}.pa-list li{animation: settle var(--t-state) var(--ease-out) both;}}");
  });

  it("cuts only the declaration that loads, never its neighbours", () => {
    const r = checkSheet(`a{color:red;background:url(https://evil.example/x);padding:4px}`);
    expect(r.ok && r.css).toBe("@layer parachute.theme{a{color:red;padding:4px;}}");
    expect(r.ok && r.cut).toBe(1);
  });

  it("keeps modern CSS: nesting, @media ranges, @container, @supports, @property, @scope, @starting-style, !important", () => {
    const css = `.a{&:hover{color:red}} @media (width <= 600px){a{color:red}} @container (min-width: 30em){a{gap:1px}} @supports (display:grid){a{display:grid}} @property --x{syntax:"<length>";inherits:false;initial-value:0px} @scope (.card){p{margin:0}} @starting-style{a{opacity:0}} a{color:red!important}`;
    const r = checkSheet(css);
    expect(r.ok && r.cut).toBe(0);
    if (!r.ok) return;
    for (const k of ["&:hover", "(width <= 600px)", "@container", "@supports", "@property --x", "@scope", "@starting-style", "!important"]) expect(r.css).toContain(k);
  });

  it("refuses a sheet over 64 KB, and takes one at the cap", () => {
    const at = `/*${"x".repeat(SHEET_MAX_BYTES - 7)}*/a{}`;
    expect(new TextEncoder().encode(at).length).toBe(SHEET_MAX_BYTES);
    expect(checkSheet(at).ok).toBe(true);
    expect(checkSheet(`${at} `).ok).toBe(false);
  });

  it("says why it refused, in words for Settings", () => {
    const r = checkSheet("a{color:red}}");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.why).toBe('It has a "}" with nothing open.');
  });

  it("names a sheet by the SHA-256 of its source, as written (a stricter check later never un-keeps it)", () => {
    const src = "a{color:red}";
    expect(checkSheet(src).hash).toBe(createHash("sha256").update(src).digest("hex"));
    expect(checkSheet("}").hash).toBe(createHash("sha256").update("}").digest("hex"));
  });

  it("checks a 1 MB sheet quickly (refused by its size before it is read)", () => {
    const big = "a{color:red}".repeat(90_000);
    const t = performance.now();
    expect(checkSheet(big).ok).toBe(false);
    expect(performance.now() - t).toBeLessThan(500);
  });

  it("reads 64 KB of rules in well under a second", () => {
    const sheet = Array.from({ length: 1900 }, (_, k) => `.r${k}{color:red;padding:${k}px}`).join("").slice(0, SHEET_MAX_BYTES - 10);
    const t = performance.now();
    checkSheet(sheet);
    expect(performance.now() - t).toBeLessThan(1000);
  });
});

describe("sha256Hex", () => {
  it("is SHA-256 (as node:crypto has it), for text in any script", () => {
    for (const s of ["", "abc", "a".repeat(55), "a".repeat(56), "a".repeat(64), "a".repeat(1000), "日本語 ✓ 🎉", "\u0000"])
      expect(sha256Hex(s)).toBe(createHash("sha256").update(s, "utf8").digest("hex"));
  });
});

describe("sheetSourceOf (the fenced css blocks of a note's body)", () => {
  it("today's theme note, one sentence, has none", () => {
    expect(sheetSourceOf("The look of the Parachute app: its look, accent, corners, density and appearance. See docs/THEME.md.")).toBe("");
    expect(sheetSourceOf(undefined)).toBe("");
    expect(sheetSourceOf("")).toBe("");
  });
  it("joins the css blocks in order, and ignores the words around them and other fences", () => {
    const body = "A warmer look.\n\n```css\na{b:c}\n```\n\nThen:\n\n~~~ CSS\nd{e:f}\n~~~\n\n```js\nnot(css)\n```\n";
    expect(sheetSourceOf(body)).toBe("a{b:c}\nd{e:f}");
  });
  it("a css fence inside another fence is that fence's text", () => {
    expect(sheetSourceOf("````md\n```css\nx{y:z}\n```\n````")).toBe("");
  });
  it("a fence closes only with its own kind, as long or longer", () => {
    expect(sheetSourceOf("````css\na{}\n```\nb{}\n````")).toBe("a{}\n```\nb{}");
  });
  it("an unclosed fence runs to the end of the note (CommonMark), and CRLF reads as LF", () => {
    expect(sheetSourceOf("```css\r\na{}\r\nb{}")).toBe("a{}\nb{}");
  });
});

describe("isStillDataImage", () => {
  it("binds each declared MIME type to its own magic bytes and rejects hostile SVG payloads", () => {
    expect(isStillDataImage("data:image/png;base64,R0lGODlhAAAAAAAAAAAAAAAAAAAAAAAAAAA=")).toBe(false); // a GIF called PNG
    expect(isStillDataImage("data:image/gif;base64,/9j/4AAQSkZJRgAAAAAAAAAAAAD/2Q==")).toBe(false); // a JPEG called GIF
    expect(isStillDataImage("data:image/png;base64,/9j/4AAQSkZJRgAAAAAAAAAAAAD/2Q==")).toBe(false); // a JPEG called PNG
    expect(isStillDataImage("data:image/svg+xml;base64,/9j/PHN2Zw==")).toBe(false); // JPEG magic called SVG
    expect(isStillDataImage("data:image/jpeg;base64,/9j/4AAQSkZJRgAAAAAAAAAAAAD/2Q==")).toBe(true);
    expect(isStillDataImage("data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%3E%3C%2Fsvg%3E")).toBe(true);
    expect(isStillDataImage("data:image/svg+xml;charset=utf-7,%3Csvg%3E%3C%2Fsvg%3E")).toBe(false);
    expect(isStillDataImage("https://evil.example/x.png")).toBe(false);
    expect(isStillDataImage("data:image/png;base64,not base64!")).toBe(false);
  });

  it("cuts all 7 verified SVG bypass probes and <filter>/<fe*> paint bombs, and refuses bare @layer floods", () => {
    const probes = [
      `data:image/svg+xml,${encodeURIComponent('<?xml-stylesheet type="text/css" href="https://evil.example/x.css"?><svg></svg>')}`,
      `data:image/svg+xml,${encodeURIComponent('<svg><rect style="background:url(https://evil.example/x)"/></svg>')}`,
      `data:image/svg+xml,${encodeURIComponent('<svg><rect style="background:&#x75;rl(https://evil.example)"/></svg>')}`,
      `data:image/svg+xml,${encodeURIComponent('<svg><rect fill="url(https://evil.example/g#x)"/></svg>')}`,
      `data:image/svg+xml,${encodeURIComponent('<svg><use href="https://evil.example/s.svg#x"/></svg>')}`,
      `data:image/svg+xml,${encodeURIComponent('<svg><a href="javascript:alert(1)"></a></svg>')}`,
      `data:image/svg+xml,${encodeURIComponent('<svg><a xlink:href="https://evil.example"></a></svg>')}`,
      `data:image/svg+xml,${encodeURIComponent('<svg/onload=alert(1)></svg>')}`,
      `data:image/svg+xml;charset=utf-7,${encodeURIComponent('<svg></svg>')}`,
      "data:image/svg+xml;base64,/9j/PHN2Zw==",
      `data:image/svg+xml,${encodeURIComponent('<!--c--><?xml version="1.0" encoding="ISO-8859-1"?><svg></svg>')}`,
      `data:image/svg+xml,${encodeURIComponent('<svg><filter id="b"><feGaussianBlur stdDeviation="10000"/></filter><rect/></svg>')}`,
      `data:image/svg+xml,${encodeURIComponent('<svg><text>&#x75;</text></svg>')}`,
      `data:image/svg+xml,${encodeURIComponent('<svg><rect width="9999" height="9999" filter="blur(10000px)"/></svg>')}`,
      `data:image/svg+xml,${encodeURIComponent('<svg><rect fill="\\75rl(https://evil.example/g#x)"/></svg>')}`,
      `data:image/svg+xml,${encodeURIComponent('<svg><rect fill="url(#g), url(https://evil.example/x)"/></svg>')}`,
      `data:image/svg+xml,${encodeURIComponent('<svg><use href="https://evil.example/s.svg#x"/></svg>')}`,
      `data:image/svg+xml,${encodeURIComponent('<svg><g id="a0"><rect/></g><g id="a1"><use href="#a0"/><use href="#a0"/></g><use href="#a1"/></svg>')}`,
      `data:image/svg+xml,${encodeURIComponent('<svg><pattern id="p" width="1" height="1"><rect/></pattern><rect fill="url(#p)"/></svg>')}`,
    ];
    for (const p of probes) {
      expect(isStillDataImage(p), p).toBe(false);
      const r = checkSheet(`a{background:url("${p}");color:red}`);
      expect(r.ok, p).toBe(true);
      if (!r.ok) continue;
      expect(r.cut, p).toBe(1);
      expect(r.css, p).not.toContain("data:image/svg+xml");
      expect(r.css, p).toContain("color:red");
    }
    // a plain picture's own references stay: a gradient by its local #id, and a JPEG called image/jpg
    expect(isStillDataImage(`data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"><linearGradient id="g"/><linearGradient id="h" href="#g"/><rect fill="url(#h)" stroke="url( \'#g\')"/></svg>')}`)).toBe(true);
    expect(isStillDataImage("data:image/jpg;base64,/9j/4AAQSkZJRgAAAAAAAAAAAAD/2Q==")).toBe(true);
    const flood = checkSheet("@layer a;".repeat(2001));
    expect(flood.ok).toBe(false);
  });
});
