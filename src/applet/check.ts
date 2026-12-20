// Local validation for an applet record before it goes into a vault. It runs what the app runs: readApplet (the
// manifest and every field the app reads: opens, app, services, signals, settings), the sucrase transpile, and the
// frame's import rule on the compiled module; then the older-app level check and kit conformance. Pure: no FS or
// network. scripts/check-applet.ts runs it from the command line (through vite-node, which reads the app's modules).
import { codeKindOf, KEEP_ONE_CHARS, PROVIDED_IMPORTS, transpile } from "./code.ts";
import { readApplet, type AppletEntry } from "./discovery.ts";
import { fileName, filesOf, IMPORT_PREFIX, importsOf, MAX_FILES, MAX_IMPORTS, plainFile, plainImportId, scanImports, stringsAfter } from "./imports.ts";
import { BARE_CALL_LEVEL, MEMBER_LEVEL, PART_LEVEL, PART_NAMES } from "./kits/partLevel.ts";
import { APP_LEVEL, FILES_LEVEL, HTTP_SERVICE_LEVEL, ROOM_ADMIN_LEVEL, YAML_LEVEL, levelNeeded, neededWhy, tooNew } from "./level.ts";
import { ROOM_ADMIN_KINDS } from "./services.ts";
import { check as checkConformance, withoutComments, type Finding } from "../kit/conformance.ts";
import { typedOf, unshape } from "../vault/builtins.ts";
import { MAX_CODE_CHARS } from "../vault/limited.ts";

export type AppletRecordInput = {
  path: string;
  extension: string;
  types?: string[];
  tags?: string[];
  fields: Record<string, unknown>;
  body: string;
  /** Its own files, as the records beside it in its folder hold them (\`Applets/Reading/shelf\`): name, extension, body. */
  files?: readonly { name: string; extension: string; body: string }[];
};

export type AppletCheckResult = {
  ok: boolean;
  errors: string[];
  warnings: string[];
  conformance: Finding[];
  imports: string[];
  /** What the app reads from the record (readApplet in your own vault), or null when it refuses it. */
  entry: AppletEntry | null;
  bytes: number;
};

/** Every module the compiled code requires: what the frame's loader will be asked for, re-exports included (a
 *  `require("x")` written in a comment or a string is not one). Known limit, shared with importsOf: a regex literal
 *  holding a quote (`/"/`) reads as the start of a string, so what follows it may go unseen (on one line of minified
 *  code, the rest of the file): scripts/bundle-applet.ts says every import at the top for that reason. */
export function requiresOf(js: string): string[] {
  return [...new Set(stringsAfter(js, String.raw`\brequire\s*\(\s*`))];
}

/** Does the compiled module set a default export (`exports.default = …`, `exports. default = …`, `export { x as default } from`)? */
const hasDefault = (js: string) => /\bexports\s*\.\s*default\s*=/.test(js) || /_createNamedExportFrom\([^,]{1,1000},\s*'default'/.test(js);

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The keys of every pattern taken apart from `from` (`const { until, stamp: s = f } = when`, a parameter's
 *  `{ until }: T = when`, a pattern's own `a: { until } = when`): each key, the name it is bound to (none when it is
 *  taken apart further) and whether it has a default of its own. Found from each `= from` back to its pattern, with
 *  brackets paired, so a broken record costs no more than a whole one. Best effort: a computed key or a rest is
 *  skipped, a `const w = when` alias isn't followed. */
export function takenApart(code: string, from: string): { key: string; name: string | null; fallback: boolean }[] {
  const SPAN = 2000;
  const back = (k: number) => { while (k >= 0 && /\s/.test(code[k])) k--; return k; };
  // past a quoted run that ends at k, back to before its opening quote
  const unquote = (k: number, stop: number) => {
    const q = code[k];
    for (k--; k > stop && !(code[k] === q && code[k - 1] !== "\\"); k--);
    return k;
  };
  // where the `{` of the `}` at j is (-1 if none near)
  const opener = (j: number) => {
    for (let k = j - 1, depth = 0; k >= 0 && j - k < SPAN; k--) {
      const c = code[k];
      if (c === '"' || c === "'") k = unquote(k, j - SPAN);
      else if (c === "}") depth++;
      else if (c === "{") { if (depth === 0) return k; depth--; }
    }
    return -1;
  };
  const span = (q: number): [number, number] | null => { const o = code[q] === "}" ? opener(q) : -1; return o < 0 ? null : [o, q]; };
  // the pattern before the `=` at i: [its `{`, its `}`], past a type on it
  const pattern = (i: number): [number, number] | null => {
    let j = back(i - 1);
    if (code[j] === "}") {
      const o = opener(j), p = back(o - 1);
      if (o < 0) return null;
      if (p < 0 || !/[:|&<]/.test(code[p])) return [o, j];
      if (code[p] === ":") {
        const q = back(p - 1);
        if (code[q] === "}") return span(q);
        // a key's own pattern (`{ a: { until } = when }`), or else the type of a name (`w: { until: F } = when`)
        let r = q;
        if (code[r] === '"' || code[r] === "'") r = unquote(r, -1) - 1;
        else while (r >= 0 && /[\w$]/.test(code[r])) r--;
        // (a key's, when what holds it is a pattern: its `{` where one starts, after `const`, `(`, `,`, `:` or `[`)
        const b = back(r), e = code[b] === "{" ? b : code[b] === "," ? opener(b + 1) : -1, pb = back(e - 1);
        return e >= 0 && (/[(,:[]/.test(code[pb] ?? "") || /(^|[^\w$])(const|let|var)$/.test(code.slice(Math.max(0, pb - 5), pb + 1))) ? [o, j] : null;
      }
      j = p - 1;
    }
    // a type: back to its `:`, after the pattern's `}` (it holds no `;`, `=` but in `=>`, backtick, or comma of its own)
    for (let k = j, depth = 0; k >= 0 && j - k < SPAN; k--) {
      const c = code[k];
      if (c === ";" || c === "`" || (c === "=" && code[k + 1] !== ">")) return null;
      if (c === '"' || c === "'") k = unquote(k, j - SPAN);
      else if (/[}\])]/.test(c) || (c === ">" && code[k - 1] !== "=")) depth++;
      else if (/[{[(<]/.test(c)) { if (depth === 0) return null; depth--; }
      else if (depth === 0 && c === ",") return null;
      else if (depth === 0 && c === ":") return span(back(k - 1));
    }
    return null;
  };
  // a pattern's entries: split at its own commas
  const entries = (body: string) => {
    const out: string[] = [];
    let depth = 0, start = 0, quote = "";
    for (let k = 0; k < body.length; k++) {
      const c = body[k];
      if (quote) { if (c === "\\") k++; else if (c === quote) quote = ""; }
      else if (c === '"' || c === "'" || c === "`") quote = c;
      else if (/[{[(]/.test(c)) depth++;
      else if (/[}\])]/.test(c)) depth--;
      else if (c === "," && depth === 0) { out.push(body.slice(start, k)); start = k + 1; }
    }
    return [...out, body.slice(start)];
  };
  // an `=` of a default (not `==`, `=>`, `<=`, `!=`), outside brackets
  const hasFallback = (rest: string) => {
    for (let k = 0, depth = 0; k < rest.length; k++) {
      const c = rest[k];
      if (/[{[(]/.test(c)) depth++;
      else if (/[}\])]/.test(c)) depth--;
      else if (c === "=" && depth === 0 && !/[=>]/.test(rest[k + 1] ?? "") && !/[=!<>]/.test(rest[k - 1] ?? "")) return true;
    }
    return false;
  };
  const out: { key: string; name: string | null; fallback: boolean }[] = [];
  const at = new RegExp(String.raw`(?<![=!<>+\-*/%&|^?])=(?![=>])\s*${escapeRe(from)}(?![\w$])(?!\s*(\?\.|\.|\[|\())`, "g");
  for (const m of code.matchAll(at)) {
    const span = pattern(m.index!);
    if (!span) continue;
    for (const entry of entries(code.slice(span[0] + 1, span[1]))) {
      const e = entry.trim(), key = /^(?:(["'])(.*?)\1|([\w$]+))\s*/.exec(e);
      if (!key || e.startsWith("...")) continue;
      const rest = e.slice(key[0].length), target = /^:\s*([\w$]+)?/.exec(rest);
      out.push({ key: key[2] ?? key[3], name: target ? target[1] ?? null : key[3] ?? null, fallback: hasFallback(rest) });
    }
  }
  return out;
}

/** Imported local identifiers (excluding `import type`). Linear-time scan via scanImports. */
function importedNames(clean: string): string[] {
  const out: string[] = [];
  for (const { clause: spec } of scanImports(clean)) {
    if (!spec || /^type(?:\s|\{)/.test(spec)) continue;
    const braces = /\{([^}]*)\}/.exec(spec);
    if (braces) {
      for (const part of braces[1].split(",")) {
        const p = part.trim();
        if (!p || /^type\s+/.test(p)) continue;
        out.push((p.split(/\s+as\s+/)[1] ?? p).trim());
      }
    }
    const head = spec.replace(/\{[^}]*\}/, "").split(",").map((x) => x.trim()).filter(Boolean);
    for (const h of head) out.push(h.replace(/^\*\s+as\s+/, ""));
  }
  return out;
}

/** Top-level value declarations (that would shadow an imported name under sucrase CJS rewrite). */
function topLevelDeclared(clean: string): string[] {
  return [...clean.matchAll(/^(?:export\s+(?:default\s+)?)?(?:const|let|var|function\*?|class|async\s+function)\s+([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]);
}

/** Kit parts taken from "parachute", with how the code names them: a named import (beside a default one too), or
 *  `Ns.Part` through a namespace import. Either may fall back on an older app with `??`. */
function kitPartsImported(clean: string): { part: string; as: string }[] {
  const out: { part: string; as: string }[] = [];
  for (const { clause, source } of scanImports(clean)) {
    if (source !== "parachute" || /^type(?:\s|\{)/.test(clause)) continue;
    const ns = /(?:^|,)\s*\*\s*as\s+([A-Za-z_$][\w$]*)\s*$/.exec(clause);
    if (ns) {
      for (const part of PART_NAMES) {
        if (new RegExp(`(^|[^\\w$.])${escapeRe(ns[1])}\\s*\\.\\s*${part}\\b`).test(clean)) out.push({ part, as: `${ns[1]}.${part}` });
      }
      continue;
    }
    const braces = /\{([^}]*)\}/.exec(clause);
    if (braces) {
      for (const raw of braces[1].split(",")) {
        const p = raw.trim();
        if (!p || /^type\s+/.test(p)) continue;
        const [part, as] = p.split(/\s+as\s+/);
        if ((PART_NAMES as readonly string[]).includes(part)) out.push({ part, as: (as ?? part).trim() });
      }
    }
  }
  return out;
}

/** Validate an applet record's manifest, fields, code, imports, levels and conformance. */
export async function checkAppletRecord(record: AppletRecordInput): Promise<AppletCheckResult> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const bytes = new TextEncoder().encode(record.body).byteLength;

  // 1. Extension
  const kind = codeKindOf({ extension: record.extension });
  if (!kind) errors.push(`extension must be tsx, jsx or html (got ${JSON.stringify(record.extension)})`);

  // 2. The record as the app reads it in your own vault: path, type/tag, manifest, then each field it may leave out.
  // Accepts both schema-34 records (`types: ["parachute/applet"]` + flat fields with `slug`) and legacy records
  // (`tags: ["applet"]` + nested `fields.applet` with `id`).
  const rawMeta = record.fields && typeof record.fields === "object" ? record.fields : {};
  const rawTypes = Array.isArray(record.types) ? record.types : [];
  const rawTags = Array.isArray(record.tags) ? record.tags : [];
  const v34 = !!typedOf(rawTypes);
  const shaped = v34 ? unshape({ types: rawTypes, tags: rawTags, fields: rawMeta }) : null;
  const meta = shaped ? shaped.fields : rawMeta;
  const readRow = shaped
    ? { id: "local-check", path: record.path, shape: "v34" as const, types: shaped.types, tags: shaped.tags, metadata: meta }
    // a 0.9.0–0.9.1 hub's `types: ["applet"]` is read as the app reads it from that hub: among its tags
    : { id: "local-check", path: record.path, tags: [...new Set([...rawTags, ...rawTypes])], metadata: meta };
  let entry: AppletEntry | null = null;
  // `needs` above this build: this app lists it and never runs it. Its fields are still read, as the newer app will.
  if (tooNew(meta.needs, APP_LEVEL)) errors.push(`this app would list it but not run it: ${neededWhy(meta.needs, APP_LEVEL)}`);
  {
    const read = readApplet(readRow, "here", false, () => false, Math.max(APP_LEVEL, levelNeeded(meta.needs)));
    const isComponent = rawTypes.includes("parachute/component") || rawTypes.includes("component") || rawTags.includes("component");
    if (!read.ok) errors.push(isComponent ? "it is a component: this checks applets only" : read.error.replace(/^it /, "the record "));
    else if (read.entry.newer) errors.push(`this app would list it but not run it: ${read.entry.newerWhy ?? "written for a newer app"}`);
    else {
      entry = read.entry;
      for (const [k, e] of [["app", entry.appError], ["opens", entry.opensError], ["services", entry.servicesError], ["signals", entry.signalsError], ["settings", entry.settingsError], ["techne", entry.techneError], ["offline", entry.offlineError]] as const) {
        if (e) errors.push(`fields.${k}: ${e}`);
      }
    }
  }

  // an older app refuses a key it doesn't know on a service, and then every service: the applet says what it needs
  const later = Array.isArray(meta.services) ? (meta.services as unknown[]).flatMap((x) => (x && typeof x === "object" && (x as Record<string, unknown>).kind === "http"
    ? (["methods", "notify"] as const).filter((k) => (x as Record<string, unknown>)[k] !== undefined) : [])) : [];
  if (later.length && levelNeeded(meta.needs) < HTTP_SERVICE_LEVEL) errors.push(`an http service with ${[...new Set(later)].join(" and ")} needs app level ${HTTP_SERVICE_LEVEL}: add "needs": ${HTTP_SERVICE_LEVEL} in fields, so an older app says to update rather than reaching no service`);
  // room admin was a denied kind before: an older app refuses it, and then every service
  const admin = Array.isArray(meta.services) ? (meta.services as unknown[]).flatMap((x) => (x && typeof x === "object" && Array.isArray((x as Record<string, unknown>).publish)
    ? ((x as Record<string, unknown>).publish as unknown[]).filter((k): k is number => ROOM_ADMIN_KINDS.includes(k as number)) : [])) : [];
  if (admin.length && levelNeeded(meta.needs) < ROOM_ADMIN_LEVEL) errors.push(`a relay service that publishes room admin (kind ${[...new Set(admin)].sort((a, b) => a - b).join(", ")}) needs app level ${ROOM_ADMIN_LEVEL}: add "needs": ${ROOM_ADMIN_LEVEL} in fields, so an older app says to update rather than reaching no service`);

  // 3. Size advisories
  if (record.body.length > MAX_CODE_CHARS) {
    warnings.push(`code is ${(record.body.length / 1000).toFixed(1)} KB, past the ${MAX_CODE_CHARS / 1000} KB limit for applets opened from someone else's vault`);
  }

  let imports: string[] = [];
  let conformance: Finding[] = [];

  if (kind === "tsx" || kind === "jsx") {
    const clean = withoutComments(record.body);

    // 4. Transpile with sucrase (the app's own compiler), then the imports the frame's loader will be asked for
    // (whether it, or a file of its, imports yaml: an older app has no yaml to give)
    let yaml = false;
    const compiled = await transpile(record.body, kind);
    if (!compiled.ok) {
      errors.push(`code does not compile: ${compiled.error}`);
    } else {
      if (compiled.js.length > KEEP_ONE_CHARS) {
        warnings.push(`compiled JS is ${(compiled.js.length / 1000).toFixed(1)} KB, past the ${KEEP_ONE_CHARS / 1000} KB the device keeps compiled: it will re-transpile on each open`);
      }
      if (!hasDefault(compiled.js)) errors.push("module has no default export (export default function App() …)");

      // 5. Allowed imports: the compiled requires (what the loader is asked for), and the component ids the frame
      // resolves before it runs anything, read from the source as the frame reads them (importsOf): an unused or
      // `import type` component import is gone from the compiled code but the frame still refuses or resolves it.
      imports = requiresOf(compiled.js);
      if (imports.includes("yaml")) yaml = true;
      const frameIds = importsOf(record.body);
      for (const spec of imports) {
        if ((PROVIDED_IMPORTS as readonly string[]).includes(spec)) continue;
        // its own files: checked below, each as the frame reads it; one required but not imported never loads
        if (spec.startsWith(".")) { if (!filesOf(record.body).includes(spec)) errors.push(`"${spec}" is required but not imported: the frame loads a file of its own only for \`import … from "${spec}"\``); continue; }
        if (spec.startsWith(IMPORT_PREFIX)) {
          if (!frameIds.includes(spec.slice(IMPORT_PREFIX.length))) errors.push(`"${spec}" is required but not imported: the frame loads a component only for \`import … from "${spec}"\``);
          continue;
        }
        errors.push(`unsupported import "${spec}": an applet may import only ${PROVIDED_IMPORTS.join(", ")} or component:<id>`);
      }
      for (const cid of frameIds) {
        if (!plainImportId(cid)) errors.push(`invalid component import "${IMPORT_PREFIX}${cid}": id must be short kebab-case`);
      }
      if (frameIds.length > MAX_IMPORTS) errors.push(`imports ${frameIds.length} components (at most ${MAX_IMPORTS})`);
    }

    // 6. Shadowed imports
    const impSet = new Set(importedNames(clean));
    for (const name of topLevelDeclared(clean)) {
      if (impSet.has(name)) errors.push(`top-level declaration "${name}" shadows an imported name of the same identifier`);
    }

    // 7. Parts newer than the record's `needs` (an older app would show the applet broken)
    const needs = levelNeeded(meta.needs);
    for (const { part, as } of kitPartsImported(clean)) {
      const partLvl = PART_LEVEL[part as keyof typeof PART_LEVEL];
      if (partLvl > needs && !(as !== part && new RegExp(`(^|[^\\w$])${escapeRe(as)}\\s*\\?\\?`).test(clean))) {
        warnings.push(`"${part}" requires app level ${partLvl} (record needs ${needs}): add "needs": ${partLvl} in fields, or alias and fall back with ??`);
      }
      const apart = takenApart(clean, as);
      // a newer member of an older call (`when.until`): not a prop an older app ignores, a function it doesn't have
      // (one it falls back from, `w.until?.(t) ?? w.short(t)` or `(w.until ?? w.short)(t)`, runs on an older app)
      for (const [member, lvl] of Object.entries(MEMBER_LEVEL[part] ?? {})) {
        if (lvl <= needs) continue;
        const a = escapeRe(as);
        const called = new RegExp(`(^|[^\\w$.])${a}\\s*\\??\\.\\s*${member}\\b(?!\\s*(\\?\\.\\s*\\(|\\?\\?))`).test(clean)
          || new RegExp(`(^|[^\\w$.])${a}\\s*(\\?\\.)?\\[\\s*["'\`]${member}["'\`]\\s*\\](?!\\s*(\\?\\.\\s*\\(|\\?\\?))`).test(clean)
          // taken apart (`const { until } = when`, `{ until: u }`), unless it has a default of its own
          || apart.some((t) => t.key === member && !t.fallback);
        if (called) warnings.push(`"${part}.${member}" requires app level ${lvl} (record needs ${needs}): add "needs": ${lvl} in fields, or fall back: \`${as}.${member}?.(…) ?? …\``);
      }
      // a member called bare where that is newer (`when.stamp()` is now from 25; an older app answers "")
      for (const [member, lvl] of Object.entries(BARE_CALL_LEVEL[part] ?? {})) {
        if (lvl <= needs) continue;
        const a = escapeRe(as), bare = String.raw`\s*(\?\.\s*)?\(\s*\)`;
        // (every `{ stamp }` or `{ stamp: s }` taken from it, then a bare call of that name anywhere; a default doesn't
        //  help, as every app has stamp)
        const taken = apart.flatMap((t) => (t.key === member && t.name ? [t.name] : []));
        if (new RegExp(String.raw`(^|[^\w$.])${a}\s*\??\.\s*${member}${bare}`).test(clean)
          || new RegExp(String.raw`(^|[^\w$.])${a}\s*(\?\.)?\[\s*["'\`]${member}["'\`]\s*\]${bare}`).test(clean)
          || taken.some((name) => new RegExp(String.raw`(^|[^\w$.])${escapeRe(name)}${bare}`).test(clean)))
          warnings.push(`"${part}.${member}()" with nothing given is now from app level ${lvl} (record needs ${needs}; an older app answers ""): give the moment (\`${as}.${member}(Date.now())\`), or add "needs": ${lvl} in fields`);
      }
    }

    // 8. Kit conformance
    conformance = checkConformance(record.body);

    // 9. Its own files: each one it (or a file of its) imports is there, of its kind, compiles, imports only what the
    // frame gives (no component: only the main record may), and is held to the same rules; one in the folder that
    // nothing imports is never loaded.
    const first = filesOf(record.body);
    if (first.length) {
      const files = new Map((record.files ?? []).map((f) => [f.name, f]));
      const used = new Set<string>(), queue = [...first];
      while (queue.length) {
        const spec = queue.shift()!;
        const name = fileName(spec);
        if (used.has(spec)) continue;
        used.add(spec);
        if (!plainFile(spec)) { errors.push(`unsupported import "${spec}": a file of its own is ./name or ./name.css, in its own folder`); continue; }
        if (used.size > MAX_FILES) { errors.push(`it has more than ${MAX_FILES} files`); break; }
        const f = files.get(name);
        const css = spec.endsWith(".css");
        if (!f) { errors.push(`it imports "${spec}", and there is no file "${name}" in its folder`); continue; }
        if (css ? f.extension !== "css" : f.extension !== "tsx" && f.extension !== "jsx") { errors.push(`file "${name}" is ${f.extension}: "${spec}" needs ${css ? "css" : "tsx or jsx"}`); continue; }
        if (f.body.length > MAX_CODE_CHARS) warnings.push(`file "${name}" is ${(f.body.length / 1000).toFixed(1)} KB, past the ${MAX_CODE_CHARS / 1000} KB limit for a file from someone else's vault`);
        for (const c of checkConformance(f.body)) conformance.push({ ...c, text: `${name}: ${c.text}` });
        if (css) continue;
        const out = await transpile(f.body, f.extension as "tsx" | "jsx");
        if (!out.ok) { errors.push(`file "${name}" does not compile: ${out.error}`); continue; }
        if (importsOf(f.body).length) errors.push(`file "${name}" imports a component: only the applet's main record may`);
        for (const r of requiresOf(out.js)) {
          if (r === "yaml") yaml = true;
          if ((PROVIDED_IMPORTS as readonly string[]).includes(r)) continue;
          if (r.startsWith(".")) { if (!filesOf(f.body).includes(r)) errors.push(`file "${name}" requires "${r}" without importing it: the frame loads a file only for \`import … from "${r}"\``); continue; }
          errors.push(`file "${name}" imports "${r}": a file may import only ${PROVIDED_IMPORTS.join(", ")} and the applet's other files`);
        }
        queue.push(...filesOf(f.body));
      }
      for (const f of record.files ?? []) if (![...used].some((s) => fileName(s) === f.name)) warnings.push(`file "${f.name}" is in its folder, and nothing imports it`);
      if (levelNeeded(meta.needs) < FILES_LEVEL) errors.push(`an applet of several files needs app level ${FILES_LEVEL}: add "needs": ${FILES_LEVEL} in fields, so an older app says to update rather than failing`);
    }
    if (yaml && levelNeeded(meta.needs) < YAML_LEVEL) errors.push(`it imports yaml, which needs app level ${YAML_LEVEL}: add "needs": ${YAML_LEVEL} in fields, so an older app says to update rather than failing`);
  }

  return { ok: errors.length === 0, errors, warnings, conformance, imports, entry, bytes };
}
