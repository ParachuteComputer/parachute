// An applet in this folder as the record a vault keeps (docs/WRITE-AN-APPLET.md): <name>.json holds its path, tags and
// fields, <name>.tsx (or .html) its code. `{{name}}` in the path and fields, and `"{{name}}"` (quoted) in the code, is
// filled from `vars` (a server's address, a key); one left unfilled is an error, so no applet goes in with a placeholder. A component an applet imports
// (`import Room from "component:room"`) is here as <id>.json and <id>.tsx, tagged `component`: `withImports` gives it
// along with the applet, so both go into the vault together; so do the applet's own files (<name>/<file>.tsx|css). Runs under Node (type stripping) and the tests.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { importsOf } from "../src/applet/imports.ts";
import { typedOf, unshape } from "../src/vault/builtins.ts";

export type AppletRecord = { path: string; extension: string; tags: string[]; fields: Record<string, unknown>; body: string };
type RawAppletMeta = { path: string; extension: string; types?: string[]; tags?: string[]; fields: Record<string, unknown> };

/** `dir`: the folder it is in (this one; the end-to-end tests keep applets of their own in e2e/fixtures/applets/). */
export function appletRecord(name: string, vars: Record<string, string> = {}, dir: URL = new URL("./", import.meta.url)): AppletRecord {
  const meta = JSON.parse(readFileSync(new URL(`${name}.json`, dir), "utf8")) as RawAppletMeta;
  const file = ["tsx", "jsx", "html"].map((e) => new URL(`${name}.${e}`, dir)).find((u) => existsSync(u));
  if (!file) throw new Error(`no code for ${name}`);
  // {{name}} must be given; {{name?}} may be left out (an empty value), and a notify gateway left empty is dropped
  const fill = (s: string) => s.replace(/\{\{(\w+)(\??)\}\}/g, (_m, k: string, opt: string) => { if (!(k in vars)) { if (opt) return ""; throw new Error(`${name} needs ${k}`); } return vars[k]; });
  const dropEmpty = (fields: Record<string, unknown>) => {
    const silent = new Set<string>();
    for (const s of (fields.services as { id: string; notify?: { gateway?: string } }[] | undefined) ?? []) if (s.notify && s.notify.gateway === "") { delete s.notify.gateway; silent.add(s.id); }
    // a signal's gateway left empty: counted on the device only; a relay's signal whose notify has no gateway: none
    type Sig = { via?: string; from?: { service?: string; feed?: string } };
    const signals = ((fields.signals as Sig[] | undefined) ?? []).filter((x) => !(x.from?.service && !x.from.feed && silent.has(x.from.service)));
    for (const x of signals) if (x.via === "") delete x.via;
    if (fields.signals !== undefined) { if (signals.length) fields.signals = signals; else delete fields.signals; }
    return fields;
  };
  // in the code, only a whole quoted "{{name}}" is filled (as a string literal): JSX's {{ }} is left alone. The value is
  // then part of the code, so its card asks again when it changes; `<` is escaped, so a value can't end an html applet's <script>
  const fillCode = (s: string) => s.replace(/"\{\{(\w+)\}\}"/g, (_m, k: string) => { if (!(k in vars)) throw new Error(`${name} needs ${k}`); return JSON.stringify(vars[k]).replace(/</g, "\\u003c"); });
  const filledFields = dropEmpty(JSON.parse(fill(JSON.stringify(meta.fields))));
  // A schema-34 file (`types: ["parachute/applet"]` + flat fields) is unshaped to the canonical internal record shape
  // so installers and tests work identically across pre-34 (including core 0.8.0) and schema-34 vaults.
  if (Array.isArray(meta.types) && typedOf(meta.types)) {
    const u = unshape({ types: meta.types, tags: meta.tags ?? [], fields: filledFields });
    return { path: fill(meta.path), extension: meta.extension, tags: u.tags, fields: u.fields, body: fillCode(readFileSync(file, "utf8")) };
  }
  return { path: fill(meta.path), extension: meta.extension, tags: meta.tags ?? [], fields: filledFields, body: fillCode(readFileSync(file, "utf8")) };
}

/** An applet's own files (src/applet/imports.ts), here as <name>/<file>.tsx|jsx|css: each the record it is in a vault,
 *  beside the applet's (`Applets/Library/helpers`), with no tags and no fields. Empty for an applet of one file. */
export function filesOfApplet(name: string, applet: Pick<AppletRecord, "path">, from: URL = new URL("./", import.meta.url)): AppletRecord[] {
  const dir = new URL(`./${name}/`, from);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).sort().flatMap((f) => {
    const m = /^([a-z0-9][a-z0-9-]*)\.(tsx|jsx|css)$/.exec(f);
    return m ? [{ path: `${applet.path}/${m[1]}`, extension: m[2], tags: [], fields: {}, body: readFileSync(new URL(f, dir), "utf8") }] : [];
  });
}

/** An applet's own files, then the components it imports (each from this folder, its id is its file's name), then the
 *  applet itself. */
export function withImports(name: string, vars: Record<string, string> = {}, dir: URL = new URL("./", import.meta.url)): AppletRecord[] {
  const applet = appletRecord(name, vars, dir);
  // what it imports is there before it is read
  return [...filesOfApplet(name, applet, dir), ...importsOf(applet.body).map((id) => {
    const c = appletRecord(id, vars, dir);
    if (!c.tags.includes("component") || (c.fields.component as { id?: unknown } | undefined)?.id !== id) throw new Error(`${name} imports ${id}, and applets/${id}.json isn't the component ${id}`);
    return c;
  }), applet];
}
