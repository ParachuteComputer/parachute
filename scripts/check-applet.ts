// Check a local applet record (<stem>.json + <stem>.<extension>) the way the app reads it, before it goes into a vault.
// It runs through vite-node, which resolves the app's own modules (src/applet/check.ts):
//   npx vite-node scripts/check-applet.ts applets/starter
//   npx vite-node scripts/check-applet.ts ../example-applet/fieldbook.json --strict   (warnings fail too)
//   npx vite-node scripts/check-applet.ts applets/starter --craft   (also says what of "What to leave out" it can see;
//   advice only: it never changes whether the check passes)
// One of this repo's applets/ with {{placeholders}} is read as install-applets.ts reads it, filled from --set k=v.
//   npx vite-node scripts/check-applet.ts --frame my-frame.tsx   (a Parachute/Frame: src/frame/checkFrame.ts)
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkFrameFile } from "../src/frame/checkFrame.ts";
import { appletRecord, filesOfApplet } from "../applets/record.ts";
import { checkAppletRecord, type AppletRecordInput } from "../src/applet/check.ts";
import { craft } from "../src/kit/craft.ts";

const argv = process.argv.slice(2);
const strict = argv.includes("--strict");
const craftToo = argv.includes("--craft");
const vars: Record<string, string> = {};
const rest: string[] = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--set") { const [k, ...v] = (argv[++i] ?? "").split("="); vars[k] = v.join("="); }
  else if (!argv[i].startsWith("-")) rest.push(argv[i]);
}
const target = rest[0];
if (argv.includes("--frame") && target) {
  if (craftToo) console.error("--craft reads applets, not frames: ignored");
  process.exit(await checkFrameFile(target, strict));
}

if (!target) {
  console.error("Usage: npx vite-node scripts/check-applet.ts <stem | path/to/applet.json> [--strict] [--craft] [--set name=value …]\n       npx vite-node scripts/check-applet.ts <Frame.tsx> --frame [--strict]   (a Parachute/Frame; --craft is for applets)");
  process.exit(2);
}

const abs = resolve(target);
const jsonPath = abs.endsWith(".json") ? abs : `${abs}.json`;
if (!existsSync(jsonPath)) {
  console.error(`Not found: ${jsonPath}`);
  process.exit(2);
}

/** The record from <stem>.json and the code file it names (<stem>.<extension>). */
function readLocal(jsonPath: string): AppletRecordInput {
  let meta: Omit<AppletRecordInput, "body">;
  try { meta = JSON.parse(readFileSync(jsonPath, "utf8")); } catch (e) {
    console.error(`${jsonPath} isn't JSON: ${e instanceof Error ? e.message : e}`);
    process.exit(2);
  }
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) {
    console.error(`${jsonPath} isn't a record: it should be an object with path, extension, types (or legacy tags) and fields`);
    process.exit(2);
  }
  const codePath = `${jsonPath.replace(/\.json$/, "")}.${meta.extension}`;
  if (typeof meta.extension !== "string" || !existsSync(codePath)) {
    console.error(`No code file for ${jsonPath}: it says "extension": ${JSON.stringify(meta.extension)}, and ${codePath} isn't there`);
    process.exit(2);
  }
  // its own files: <stem>/<name>.tsx|jsx|css beside it, as the records in its folder hold them
  const dir = jsonPath.replace(/\.json$/, "");
  const files = existsSync(dir) ? readdirSync(dir).flatMap((f) => {
    const m = /^([a-z0-9][a-z0-9-]*)\.(tsx|jsx|css)$/.exec(f);
    if (!m) { console.warn(`  WARN:  ${f} in ${dir} isn't a file an applet can have (lower-case name, .tsx, .jsx or .css): left out`); return []; }
    return [{ name: m[1], extension: m[2], body: readFileSync(join(dir, f), "utf8") }];
  }) : [];
  return { path: meta.path, extension: meta.extension, ...(Array.isArray(meta.types) ? { types: meta.types } : {}), ...(Array.isArray(meta.tags) ? { tags: meta.tags } : {}), fields: meta.fields, body: readFileSync(codePath, "utf8"), ...(files.length ? { files } : {}) };
}

/** One of this repo's applets/, as install-applets.ts puts it in: its {{placeholders}} filled from --set. */
function readShipped(name: string): AppletRecordInput {
  try { const a = appletRecord(name, vars); const files = filesOfApplet(name, a).map((f) => ({ name: f.path.slice(a.path.length + 1), extension: f.extension, body: f.body })); return files.length ? { ...a, files } : a; } catch (e) {
    console.error(`${e instanceof Error ? e.message : e}: pass it as --set <name>=<value>, as install-applets.ts takes it`);
    process.exit(2);
  }
}

const shipped = realpathSync(dirname(jsonPath)) === realpathSync(fileURLToPath(new URL("../applets", import.meta.url)));
const record = shipped ? readShipped(basename(jsonPath, ".json")) : readLocal(jsonPath);

const res = await checkAppletRecord(record);
console.log(`Checked ${record.path} (${record.extension}, ${(res.bytes / 1024).toFixed(1)} KB)`);
for (const e of res.errors) console.error(`  ERROR: ${e}`);
for (const w of res.warnings) console.warn(`  WARN:  ${w}`);
for (const f of res.conformance) console.warn(`  KIT:${f.line} ${f.what} — use ${f.use}`);

if (craftToo) {
  // Advice (docs/WRITE-AN-APPLET.md "What to leave out"): printed, never counted in `failed`.
  const kind = record.extension === "html" ? "html" : record.extension === "jsx" ? "jsx" : "tsx";
  const notes = craft(record.body, kind).map((n) => ({ ...n, where: "" }));
  for (const f of record.files ?? []) if (f.extension === "tsx" || f.extension === "jsx") notes.push(...craft(f.body, f.extension).map((n) => ({ ...n, where: `${f.name}:` })));
  for (const n of notes) console.log(`  CRAFT:${n.where}${n.line} ${n.what} — ${n.try}`);
  console.log(notes.length ? `Craft: ${notes.length} to look at (advice; it doesn't fail the check)` : "Craft: nothing from the leave-out list seen");
}

const failed = !res.ok || (strict && (res.warnings.length > 0 || res.conformance.length > 0));
if (!failed) {
  console.log(`OK (${res.errors.length} errors, ${res.warnings.length} warnings, ${res.conformance.length} kit findings)`);
}
process.exit(failed ? 1 : 0);
