// A frame's code, checked as the app reads it (docs/CHANGE-YOUR-FRAME.md): what it may import, whether it has a frame
// to show, whether it draws the navigation (`export function Bar`), and the hash its approval is of. The app uses these
// when it reads `Parachute/Frame` (shell/frameSource.ts) and draws its card (shell/FrameCard.tsx); `check-applet --frame`
// runs them on a file before it goes into a vault (`checkFrameFile`, below). Pure, but for that last one.
import { codeHash, transpile } from "../applet/code";
import { compositeHash, fileName, filesOf, IMPORT_PREFIX, importsOf, MAX_FILES, MAX_IMPORTS, plainFile, plainImportId, scanImports } from "../applet/imports";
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

// sucrase's own parser, from the build the app's `import "sucrase"` already holds (sucrase-parser.d.ts), loaded when
// first needed: every screen loads this file. (In the build it is in the main chunk with sucrase, so this import fetches
// nothing.) Its modules name one another without extensions, so it loads through Vite only (the app, vitest, vite-node)
let parser: Promise<[typeof import("sucrase/dist/esm/parser/index.js"), typeof import("sucrase/dist/esm/parser/tokenizer/types.js")]> | null = null;
// (a load that failed is tried again next time)
const loadParser = () => (parser ??= Promise.all([import("sucrase/dist/esm/parser/index.js"), import("sucrase/dist/esm/parser/tokenizer/types.js")])
  .catch((e: unknown) => { parser = null; throw e; }));

/** Each module a frame's code names: `import … from "…"`, `import "…"`, `export … from "…"`, `import("…")` and
 *  `require("…")`. Read from the tokens of sucrase, the compiler the app runs (applet/code.ts): what is a string, a
 *  template, a regular expression or a paragraph's text is decided as the compiler decides it, so words in them are
 *  never taken for an import. Code that doesn't parse: its plain `import … from` lines (it won't compile anyway). */
async function specifiers(source: string, kind: "tsx" | "jsx"): Promise<{ names: string[]; computed: boolean }> {
  const [{ parse }, { TokenType: tt }] = await loadParser();
  let tokens: { type: number; start: number; end: number }[];
  // parsed as it is compiled: TypeScript only for tsx (valid JSX can be invalid TypeScript)
  try { tokens = parse(source, true, kind === "tsx", false).tokens; }
  catch { return { names: [...new Set(scanImports(withoutComments(source)).map((i) => i.source))], computed: false }; }
  const text = (t: { start: number; end: number } | undefined) => (t ? source.slice(t.start, t.end) : "");
  const out = new Set<string>();
  const called = (i: number) => tokens[i - 1]?.type === tt.parenL && (tokens[i - 2]?.type === tt._import
    || (tokens[i - 2]?.type === tt.name && text(tokens[i - 2]) === "require" && tokens[i - 3]?.type !== tt.dot && tokens[i - 3]?.type !== tt.questionDot));
  // `import type … from` and `export type … from`: types only, gone once compiled (`import type from "x"` is a value)
  const typeOnly = (from: number) => {
    let k = from - 1;
    while (k >= 0 && tokens[k].type !== tt._import && tokens[k].type !== tt._export && tokens[k].type !== tt.semi) k--;
    const [w, next] = [tokens[k + 1], tokens[k + 2]];
    return k >= 0 && tokens[k].type !== tt.semi && w?.type === tt.name && text(w) === "type" && !(next?.type === tt.name && text(next) === "from") && next?.type !== tt.comma && next?.type !== tt.eq;
  };
  let computed = false;
  tokens.forEach((t, i) => {
    const p1 = tokens[i - 1];
    if (t.type === tt.string && ((p1?.type === tt.name && text(p1) === "from" && !typeOnly(i - 1)) || p1?.type === tt._import || called(i))) out.add(text(t).slice(1, -1));
    // import(`…`) and require(`…`), a template with nothing worked into it: its text
    else if (t.type === tt.backQuote && called(i) && tokens[i + 1]?.type === tt.template && tokens[i + 2]?.type === tt.backQuote) out.add(text(tokens[i + 1]));
    // any other: a module named as it runs
    else if (called(i)) computed = true;
  });
  return { names: [...out], computed };
}

/** What is wrong with what one module imports, by its place: the frame's main record (`main`, which may import components
 *  and files of its own), a file of its own, or a component it imports (which may import only the runtime). */
export async function importProblems(source: string, place: "main" | "file" | "component", who = "it", kind: "tsx" | "jsx" = "tsx"): Promise<string[]> {
  const out: string[] = [];
  const { names, computed } = await specifiers(source, kind);
  if (computed) out.push(`${who} imports a module by a name worked out as it runs: a frame names each import as written, import("…")`);
  for (const s of names) {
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
  errors.push(...await importProblems(source, "main", "it", kind));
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
      const ext = f.extension === "jsx" ? "jsx" : "tsx";
      const c = await transpile(f.body, ext);
      if (!c.ok) errors.push(`«${spec}» doesn't compile: ${c.error}`);
      errors.push(...await importProblems(f.body, "file", `«${spec}»`, ext));
      queue.push(...filesOf(f.body).filter(plainFile));
    }
  }
  const all = [source, ...(files ?? []).filter((f) => f.extension !== "css").map((f) => f.body)].map((s) => withoutComments(s)).join("\n");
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
