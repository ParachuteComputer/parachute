// Imports: a TSX/JSX applet may import a component inline, `import Events from "component:events"`, when it comes from
// the applet's own vault, a vault of the person's, or one this device trusts (vault/whose.ts, docs/design/EMBED.md). The imported code
// runs inside the applet and sees what it sees, so the applet's code hash covers it: with imports, the hash is of the
// source and each import's id and hash; without, it is what it always was (no grant made before changes). Pure.

import { sha256Hex } from "./needs.ts";

export const IMPORT_PREFIX = "component:";
export const MAX_IMPORTS = 8;
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** The component ids a module imports (`from "component:<id>"`, or a bare `import "component:<id>"`), each once. Comments
 *  are not imports. A specifier that isn't a plain id is returned as is, for the caller to refuse. */
export function importsOf(code: string): string[] {
  const out: string[] = [];
  for (const spec of stringsAfter(code, String.raw`\bfrom\s*|\bimport\s*\(?\s*`)) {
    if (spec.startsWith(IMPORT_PREFIX) && !out.includes(spec.slice(IMPORT_PREFIX.length))) out.push(spec.slice(IMPORT_PREFIX.length));
  }
  return out;
}

const isSpaceCode = (c: number) => c === 32 || c === 9 || c === 13 || c === 10;
const isIdentCode = (c: number) =>
  (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 95 || c === 36;

/** Once a backtick never closes (a regex literal's, say), it and every later one count as one character, as the old
 *  regex had it: the code after it is still read, and no later backtick scans to the end again (that would be quadratic). */
export type Ticks = { open: boolean };

/** Skip a JS string or template literal starting at `start`; returns the index right after its closing quote (or line/input end). */
export function skipQuoted(code: string, start: number, ticks: Ticks): number {
  const n = code.length, q = code.charCodeAt(start);
  let j = start + 1;
  if (q === 96 /* ` */) {
    if (ticks.open) return start + 1;
    while (j < n) {
      const ch = code.charCodeAt(j);
      if (ch === 92 /* \ */) { j += 2; continue; }
      if (ch === 96) return j + 1;
      j++;
    }
    ticks.open = true;
    return start + 1;
  }
  while (j < n) {
    const ch = code.charCodeAt(j);
    if (ch === 92 /* \ */) { j += 2; continue; }
    if (ch === q) return j + 1;
    if (ch === 10 || ch === 13) return j;
    j++;
  }
  return n;
}

/** Each quoted string (not a template) that follows `prefix` (a regex source), in order. One linear pass over comments
 *  and strings (no backtracking across unclosed comments or long whitespace runs), so a string inside a comment or
 *  another string is never read. Also src/applet/check.ts: `require(`. */
export function stringsAfter(code: string, prefix: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`(?:${prefix})$`);
  const n = code.length, ticks: Ticks = { open: false };
  let unclosed = false;
  let i = 0, tokStart = 0;
  while (i < n) {
    const c = code.charCodeAt(i);
    // Line comment `//...`
    if (c === 47 /* / */ && i + 1 < n && code.charCodeAt(i + 1) === 47) {
      const end = code.indexOf("\n", i + 2);
      i = end < 0 ? n : end + 1;
      tokStart = i;
      continue;
    }
    // Block comment `/*...*/`
    // (one that never closes, a regex's `/[/*]/` say, is one character as the old regex had it; once none closes, no
    // later one will, so none is searched for again)
    if (c === 47 /* / */ && i + 1 < n && code.charCodeAt(i + 1) === 42 /* * */ && !unclosed) {
      const end = code.indexOf("*/", i + 2);
      if (end < 0) { unclosed = true; i++; continue; }
      i = end + 2;
      tokStart = i;
      continue;
    }
    // Template literal: skipped, never emitted
    if (c === 96 /* ` */) {
      i = skipQuoted(code, i, ticks);
      tokStart = i;
      continue;
    }
    // Quoted string `"..."` or `'...'`
    if (c === 34 /* " */ || c === 39 /* ' */) {
      const end = skipQuoted(code, i, ticks);
      if (end > i + 1 && code.charCodeAt(end - 1) === c) {
        // Collapse preceding whitespace (and whitespace before an optional `(`) into a tiny bounded snippet
        // so `re` runs in O(1) time regardless of input length.
        let a = i;
        while (a > tokStart && isSpaceCode(code.charCodeAt(a - 1))) a--;
        let snippet: string;
        if (a > tokStart && code.charCodeAt(a - 1) === 40 /* ( */) {
          let b = a - 1;
          while (b > tokStart && isSpaceCode(code.charCodeAt(b - 1))) b--;
          snippet = code.slice(Math.max(tokStart, b - 32), b) + (b < a - 1 ? " " : "") + "(" + (a < i ? " " : "");
        } else {
          snippet = code.slice(Math.max(tokStart, a - 32), a) + (a < i ? " " : "");
        }
        if (re.test(snippet)) out.push(code.slice(i + 1, end - 1));
      }
      i = end;
      tokStart = i;
      continue;
    }
    i++;
  }
  return out;
}

/** Parse every `import <clause> from "<source>"` in comment-free JS/TS in a single linear pass (O(n)),
 *  skipping string literals and never backtracking across lines or unclosed braces. */
export function scanImports(clean: string): { clause: string; source: string }[] {
  const out: { clause: string; source: string }[] = [];
  const n = clean.length, ticks: Ticks = { open: false };
  const wordAt = (pos: number, word: string): boolean => {
    if (pos + word.length > n) return false;
    if (pos > 0 && isIdentCode(clean.charCodeAt(pos - 1))) return false;
    for (let k = 0; k < word.length; k++) if (clean.charCodeAt(pos + k) !== word.charCodeAt(k)) return false;
    return pos + word.length === n || !isIdentCode(clean.charCodeAt(pos + word.length));
  };
  // an import statement starts a line or follows a `;` or `}` (as `^\s*import` had it): "we import notes from 'Inbox'"
  // in a paragraph's text is not one
  const startsStatement = (pos: number): boolean => {
    let k = pos - 1;
    while (k >= 0 && (clean.charCodeAt(k) === 32 || clean.charCodeAt(k) === 9 || clean.charCodeAt(k) === 0xfeff)) k--;
    if (k < 0) return true;
    const ch = clean.charCodeAt(k);
    return ch === 10 || ch === 13 || ch === 59 /* ; */ || ch === 125 /* } */;
  };
  let i = 0;
  while (i < n) {
    const c = clean.charCodeAt(i);
    if (c === 34 || c === 39 || c === 96) { i = skipQuoted(clean, i, ticks); continue; }
    if (c === 105 /* i */ && wordAt(i, "import") && startsStatement(i)) {
      let j = i + 6;
      while (j < n && isSpaceCode(clean.charCodeAt(j))) j++;
      if (j >= n) break;
      const next = clean.charCodeAt(j);
      // side-effect `import "x"`, dynamic `import(...)`, or `import.meta`
      if (next === 34 || next === 39 || next === 40 || next === 46) {
        i = next === 34 || next === 39 ? skipQuoted(clean, j, ticks) : j + 1;
        continue;
      }
      const clauseStart = j;
      let braceDepth = 0;
      while (j < n) {
        const ch = clean.charCodeAt(j);
        if (ch === 59 /* ; */) { j++; break; }
        if (ch === 123 /* { */) {
          if (braceDepth > 0) break;
          braceDepth = 1; j++; continue;
        }
        if (ch === 125 /* } */) {
          if (braceDepth === 0) { j++; break; }
          braceDepth = 0; j++; continue;
        }
        if (ch === 34 || ch === 39 || ch === 96) {
          const end = skipQuoted(clean, j, ticks);
          j = end;
          if (braceDepth === 0) break;
          continue;
        }
        if (braceDepth === 0) {
          if (ch === 102 /* f */ && wordAt(j, "from")) {
            const clauseEnd = j;
            let k = j + 4;
            while (k < n && isSpaceCode(clean.charCodeAt(k))) k++;
            if (k < n && (clean.charCodeAt(k) === 34 || clean.charCodeAt(k) === 39)) {
              const q = clean.charCodeAt(k);
              const strEnd = skipQuoted(clean, k, ticks);
              if (strEnd > k + 1 && clean.charCodeAt(strEnd - 1) === q) {
                out.push({ clause: clean.slice(clauseStart, clauseEnd).trim(), source: clean.slice(k + 1, strEnd - 1) });
                j = strEnd;
                if (j < n && clean.charCodeAt(j) === 59) j++;
                break;
              }
            }
            j = k;
            break;
          }
          if ((ch === 105 && wordAt(j, "import")) || (ch === 101 && wordAt(j, "export"))) break;
        }
        j++;
      }
      i = j;
      continue;
    }
    i++;
  }
  return out;
}
// An applet's own files (T-476 appletkit, Aaron's yes to call d): a big applet is a folder of records. Its main record
// (`Applets/Reading`, tagged applet) imports the records beside it in `Applets/Reading/` by path: `import { Shelf } from
// "./shelf"` (a TSX or JSX module) and `import "./styles.css"` (its own CSS). Only its own folder, one level, plain names.
export const MAX_FILES = 24;
const FILE = /^\.\/[a-z0-9][a-z0-9-]{0,39}(?:\.css)?$/;
/** The files of its own a module imports (`./name`, `./name.css`), each once, in order. A relative import that isn't a
 *  plain name (`../x`, `./a/b`) is returned as is, for the caller to refuse. */
export function filesOf(code: string): string[] {
  return [...new Set(stringsAfter(code, String.raw`\bfrom\s*|\bimport\s*\(?\s*`).filter((s) => s.startsWith(".")))];
}
export const plainFile = (spec: string) => FILE.test(spec);
/** A file's name in its folder, from the way it is imported: `./shelf` is `shelf`, `./styles.css` is `styles`. */
export const fileName = (spec: string) => spec.slice(2).replace(/\.css$/, "");
/** The folder an applet's own files sit in: its record's path, `/` after it. */
export const filesFolder = (path: string) => `${path.replace(/\.(tsx|jsx|html?)$/i, "")}/`;
/** A file's module, as the frame runs it: TSX or JSX as written; CSS as a module that adds its sheet to the frame once. */
export const fileModule = (css: boolean, body: string) => (css ? `const sheet = document.createElement("style");\nsheet.textContent = ${JSON.stringify(body)};\ndocument.head.appendChild(sheet);\n` : body);

export const plainImportId = (id: string) => id.length <= 40 && ID.test(id);

/** The code hash of an applet with what it imports: `<kind>:` + SHA-256 of its source and each `id=hash`, sorted. */
export async function compositeHash(kind: "tsx" | "jsx", source: string, imports: { id: string; hash: string }[]): Promise<string> {
  const lines = imports.map((i) => `${i.id}=${i.hash}`).sort();
  return `${kind}:${await sha256Hex(`${source}\n\u0000imports\n${lines.join("\n")}`)}`;
}
