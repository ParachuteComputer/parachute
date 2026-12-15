// Test support: load a shipped folder applet (applets/<name>.tsx and its files in applets/<name>/, docs/WRITE-AN-APPLET.md
// "An applet of several files") the way the frame does: each TSX file through the app's transpiler, `./name` read from
// its own file, `./styles.css` a stylesheet (nothing to run here), and anything else (react, parachute) from `outside`.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as ReactDOM from "react-dom";
import * as yaml from "yaml";
import { transpile } from "./code";

/** `file`: one of its files (`structured` for applets/vault/structured.tsx) to have the exports of, not the applet's own.
 *  `yaml` and `react-dom` are the packages themselves, as the frame of an applet that imports them has them (kits/kitFor.ts,
 *  code.ts PROVIDED_IMPORTS). `edit`: each file's
 *  source before it compiles (`helpers` for applets/vault/helpers.tsx, "" the applet's own), as a switch turned on. */
export async function loadFolderApplet(name: string, outside: (id: string) => unknown, file = "", edit?: (key: string, src: string) => string): Promise<Record<string, unknown>> {
  const dir = join(process.cwd(), "applets");
  const compiled = new Map<string, string>();
  const compile = async (key: string, file: string) => {
    const src = readFileSync(file, "utf8");
    const r = await transpile(edit ? edit(key, src) : src, "tsx");
    if (!r.ok) throw new Error(`${file} failed to compile: ${r.error}`);
    compiled.set(key, r.js);
    for (const m of r.js.matchAll(/require\(["']\.\/([a-z0-9-]+)(\.css)?["']\)/g)) if (!m[2] && !compiled.has(m[1])) await compile(m[1], join(dir, name, `${m[1]}.tsx`));
  };
  await compile("", join(dir, `${name}.tsx`));
  if (file && !compiled.has(file)) await compile(file, join(dir, name, `${file}.tsx`));
  const made = new Map<string, Record<string, unknown>>();
  const run = (key: string): Record<string, unknown> => {
    const have = made.get(key);
    if (have) return have;
    const exports: Record<string, unknown> = {};
    made.set(key, exports);
    new Function("require", "exports", compiled.get(key) ?? (() => { throw new Error(`no file ${key}`); })())((id: string) => {
      if (id === "yaml") return yaml;
      if (id === "react-dom") return ReactDOM;
      const m = /^\.\/([a-z0-9-]+)(\.css)?$/.exec(id);
      return m ? (m[2] ? {} : run(m[1])) : outside(id);
    }, exports);
    return exports;
  };
  return run(file);
}
