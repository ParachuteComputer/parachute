// A frame's code, checked as the app reads it (docs/CHANGE-YOUR-FRAME.md): what it may import, whether it has a frame
// to show, whether it draws the navigation (`export function Bar`), and the hash its approval is of. The app uses these
// when it reads `Parachute/Frame` (shell/frameSource.ts) and draws its card (shell/FrameCard.tsx); `check-applet --frame`
// runs them on a file before it goes into a vault (`checkFrameFile`, below). Pure, but for that last one.
import { codeHash, transpile } from "../applet/code";
import { compositeHash, fileName, filesOf, IMPORT_PREFIX, importsOf, MAX_FILES, MAX_IMPORTS, plainFile, plainImportId, scanImports, skipQuoted } from "../applet/imports";
import { withoutComments } from "../kit/conformance";
import { MAX_CODE_CHARS } from "../vault/limited";
import { FRAME_IMPORTS } from "../shell/frameDoc";

/** What a frame's own files and the components it imports may import: the frame's runtime and one another. */
export const FRAME_MODULE_IMPORTS: readonly string[] = FRAME_IMPORTS;

/** Does this code export `Bar`, the navigation (docs/NAVIGATION.md)? Read from the code as written, comments out: an
 *  export the reading misses means no bar slot and no line on the card, never a slot the card didn't name. */
export function exportsBar(source: string): boolean {
  const code = withoutComments(source);
  if (/\bexport\s+(?:async\s+)?function\s*\*?\s*Bar\b/.test(code)) return true;
  if (/\bexport\s+(?:const|let|var|class)\s+Bar\b/.test(code)) return true;
  for (const m of code.matchAll(/\bexport\s*(?:type\s*)?\{([^}]*)\}/g)) {
    if (/^\s*type\b/.test(m[0].slice(6))) continue;
    if (m[1].split(",").some((item) => /(?:^|\bas\s+)Bar$/.test(item.trim()) && !/^type\s/.test(item.trim()))) return true;
  }
  return false;
}

/** What the hash of a frame that draws the navigation carries beside its code: an approval given before a `Bar` meant
 *  anything (an older app, whose card never said "Draws your navigation.") is not an approval of drawing it. */
export const BAR_MARK = { id: "#bar", hash: "draws-navigation:v1" } as const;

/** The hash a frame's approval is of. A frame that imports nothing and draws no navigation: its code's hash, as it always
 *  was (an approved frame keeps running with no new card). Otherwise its code with each import's id and hash, and the
 *  bar's mark: a change to any component or file it imports, or a `Bar` added, is a change to the frame and asks again. */
export async function frameHash(kind: "tsx" | "jsx", source: string, imports: readonly { id: string; hash: string }[] = []): Promise<string> {
  const bar = exportsBar(source);
  if (!imports.length && !bar) return codeHash(kind, source);
  return compositeHash(kind, source, [...imports.map((i) => ({ id: i.id, hash: i.hash })), ...(bar ? [BAR_MARK] : [])]);
}

// where a statement starts (a line, or after `;` or `}`), as scanImports has it: "copied from "Kitchen"" in a paragraph's
// text is not an import
const AT_STATEMENT = String.raw`(?:^|[;}\n])[ \t]*`;
const BARE_IMPORT = new RegExp(String.raw`${AT_STATEMENT}import\s*(["'])([^"'\n]+)\1`, "g");
const RE_EXPORT = new RegExp(String.raw`${AT_STATEMENT}export\s*(?:\*(?:\s*as\s+[\w$]+)?|\{[^}]*\})\s*from\s*(["'])([^"'\n]+)\1`, "g");
// a call in code: after an operator or bracket, or `await` / `return` (in a paragraph's text a word comes before it)
const CALLED = /(?:^|[=(,:;{}[!&|?+\-*/%<>~^\n]|\b(?:await|return|void|yield|typeof))\s*(?:import|require)\s*\(\s*(["'])([^"'\n]+)\1\s*(?:,[^)]*)?\)/g;
/** Is this place in `code` inside a string or a template literal (whose words are not code)? */
function inQuotes(code: string): (at: number) => boolean {
  const spans: [number, number][] = [], ticks = { open: false };
  for (let i = 0; i < code.length;) {
    const c = code.charCodeAt(i);
    if (c === 34 || c === 39 || c === 96) { const end = skipQuoted(code, i, ticks); spans.push([i, end]); i = Math.max(end, i + 1); continue; }
    i++;
  }
  return (at) => spans.some(([a, b]) => at > a && at < b);
}

/** Each module a frame's code names (`import … from`, a bare `import "…"`, `export … from`, `import(…)`, `require(…)`). */
function specifiers(source: string): string[] {
  const clean = withoutComments(source);
  const quoted = inQuotes(clean);
  // each match whose keyword is in code, not in a string's or a template's words
  const found = (re: RegExp) => [...clean.matchAll(re)].filter((m) => !quoted(m.index + m[0].search(/import|require|export/))).map((m) => m[2]);
  return [...new Set([...scanImports(clean).map((i) => i.source), ...found(BARE_IMPORT), ...found(RE_EXPORT), ...found(CALLED)])];
}

/** What is wrong with what one module imports, by its place: the frame's main record (`main`, which may import components
 *  and files of its own), a file of its own, or a component it imports (which may import only the runtime). */
export function importProblems(source: string, place: "main" | "file" | "component", who = "it"): string[] {
  const out: string[] = [];
  for (const s of specifiers(source)) {
    if (FRAME_MODULE_IMPORTS.includes(s)) continue;
    if (s.startsWith(IMPORT_PREFIX)) {
      if (place !== "main") out.push(`${who} imports «${s}»: only the frame's own note may import a component`);
      else if (!plainImportId(s.slice(IMPORT_PREFIX.length))) out.push(`${who} imports «${s.slice(0, 50)}», which isn't a component's id (short kebab-case)`);
      continue;
    }
    if (s.startsWith(".")) {
      if (place === "component") out.push(`${who} imports «${s}»: a component a frame imports can't have files of its own`);
      else if (!plainFile(s)) out.push(`${who} imports «${s.slice(0, 50)}»: a file of the frame's own is ./name or ./name.css, beside it in Parachute/Frame/`);
      continue;
    }
    out.push(s === "parachute"
      ? `${who} imports "parachute", the applets' kit: in a frame the parts come from "@parachute/frame"`
      : `${who} imports «${s.slice(0, 60)}», and a frame can import only ${FRAME_MODULE_IMPORTS.join(", ")}, component:<id> and ./<file>`);
  }
  return out;
}

export type FrameCheck = { ok: boolean; errors: string[]; warnings: string[]; bar: boolean; components: string[]; files: string[] };

/** Check a frame's main module as the app will read it: it compiles, it has a frame to show, it imports only what a frame
 *  may. `files`: its own files by name (`shelf`, `styles`), when the caller has them. Warnings: what a sealed frame can't
 *  do (it has no network and no storage of its own), which fails only when it runs. */
export async function checkFrame(source: string, kind: "tsx" | "jsx" = "tsx", files?: readonly { name: string; extension: string; body: string }[]): Promise<FrameCheck> {
  const errors: string[] = [], warnings: string[] = [];
  if (source.length > MAX_CODE_CHARS) errors.push(`it is ${source.length} characters, and a frame may be ${MAX_CODE_CHARS} at most`);
  const compiled = await transpile(source, kind);
  if (!compiled.ok) errors.push(`its code doesn't compile: ${compiled.error}`);
  else if (!/\bexports\.default\s*=/.test(compiled.js) && !/\bexport\s+default\b/.test(withoutComments(source))) errors.push("its module has no default export to show (export default function Frame() …)");
  errors.push(...importProblems(source, "main"));
  const components = importsOf(source).filter(plainImportId);
  const ownFiles = filesOf(source).filter(plainFile);
  if (components.length > MAX_IMPORTS) errors.push(`it imports ${components.length} components, and a frame may import ${MAX_IMPORTS}`);
  if (files) {
    const seen = new Set<string>(), queue = [...ownFiles];
    while (queue.length) {
      const spec = queue.shift()!;
      if (seen.has(spec)) continue;
      seen.add(spec);
      if (seen.size > MAX_FILES) { errors.push(`it has more than ${MAX_FILES} files`); break; }
      const css = spec.endsWith(".css"), name = fileName(spec);
      const f = files.find((x) => x.name === name && (css ? x.extension === "css" : x.extension === "tsx" || x.extension === "jsx"));
      if (!f) { errors.push(`it imports «${spec}», and there is no ${css ? "CSS" : "TSX or JSX"} file Parachute/Frame/${name} beside it`); continue; }
      if (css) continue;
      const c = await transpile(f.body, f.extension as "tsx" | "jsx");
      if (!c.ok) errors.push(`«${spec}» doesn't compile: ${c.error}`);
      errors.push(...importProblems(f.body, "file", `«${spec}»`));
      queue.push(...filesOf(f.body).filter(plainFile));
    }
  }
  const all = [source, ...(files ?? []).filter((f) => f.extension !== "css").map((f) => f.body)].map(withoutComments).join("\n");
  if (/\b(?:fetch|XMLHttpRequest|WebSocket|EventSource)\s*\(|\bnew\s+(?:XMLHttpRequest|WebSocket|EventSource)\b/.test(all)) warnings.push("it reaches for the network, which a frame has none of: read the vaults with useVaultQuery or readerFor");
  if (/\b(?:localStorage|sessionStorage|indexedDB)\b/.test(all)) warnings.push("it uses the browser's storage, which a sealed frame has none of (it throws): keep what it needs in a note");
  if (/\b(?:window\.)?(?:top|parent)\.(?:location|document)\b/.test(all)) warnings.push("it reaches for the app's own page, which a frame can't: send the person on with a link or call(\"nav.go\")");
  return { ok: errors.length === 0, errors, warnings, bar: exportsBar(source), components, files: ownFiles };
}

/** `check-applet --frame <file.tsx>`: the frame in that file, and its own files in the folder beside it (`<stem>/`, as
 *  `Parachute/Frame/<name>` holds them). Prints what it found; the exit code (`--strict`: warnings fail too). */
export async function checkFrameFile(path: string | undefined, strict = false): Promise<number> {
  const { existsSync, readdirSync, readFileSync } = await import("node:fs");
  if (!path || !existsSync(path)) { console.error(`Usage: npx vite-node scripts/check-applet.ts --frame <path/to/Frame.tsx> [--strict]${path ? ` (not found: ${path})` : ""}`); return 2; }
  const kind = path.endsWith(".jsx") ? "jsx" : "tsx";
  const dir = path.replace(/\.(tsx|jsx)$/, "");
  const files = existsSync(dir) ? readdirSync(dir).flatMap((f) => { const m = /^([a-z0-9][a-z0-9-]*)\.(tsx|jsx|css)$/.exec(f); return m ? [{ name: m[1], extension: m[2], body: readFileSync(`${dir}/${f}`, "utf8") }] : []; }) : [];
  const res = await checkFrame(readFileSync(path, "utf8"), kind, files);
  console.log(`Checked the frame ${path}${res.files.length ? `, with ${res.files.length} file${res.files.length === 1 ? "" : "s"} of its own` : ""}`);
  for (const e of res.errors) console.error(`  ERROR: ${e}`);
  for (const w of res.warnings) console.warn(`  WARN:  ${w}`);
  for (const c of res.components) console.log(`  NOTE:  imports the component «${c}»: read from your main vault (its own component, not a pointer) and inside the approval`);
  if (res.bar) console.log("  NOTE:  exports Bar: it draws your navigation, and its card says so");
  const failed = !res.ok || (strict && res.warnings.length > 0);
  if (!failed) console.log(`OK (${res.errors.length} errors, ${res.warnings.length} warnings)`);
  return failed ? 1 : 0;
}
