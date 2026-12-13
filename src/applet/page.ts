// The page a frame runs, from an applet's or a component's code and what it imports (resolveImports.ts), each
// transpiled (and cached) on its own: HTML as written; TSX or JSX as a module page with its import table (code.ts
// modulePage). Used by an embed's frame (views/Embeds.tsx); the applet screen has the same function in its own file
// (views/AppletScreen.tsx buildPage), to move here once that file is free to change.
import { modulePage, prepare, type CodeKind } from "./code";
import { kitFor } from "./kits/kitFor";
import type { Imported } from "./resolveImports";

export async function buildPage(kind: CodeKind, source: string, imports: readonly Imported[], name?: string): Promise<{ ok: true; page: string } | { ok: false; error: string }> {
  if (kind === "html") return { ok: true, page: source };
  const [host, ...parts] = await Promise.all([prepare(source, kind), ...imports.map((i) => prepare(i.source, i.kind))]);
  if (!host.compiled || !host.compiled.ok) return { ok: false, error: host.compiled && !host.compiled.ok ? host.compiled.error : "it couldn't be read" };
  const bad = parts.findIndex((p) => !p.compiled || !p.compiled.ok);
  if (bad >= 0) { const c = parts[bad].compiled; return { ok: false, error: `«${imports[bad].id}»: ${c && !c.ok ? c.error : "it couldn't be read"}` }; }
  const js = (c: Awaited<ReturnType<typeof prepare>>) => (c.compiled && c.compiled.ok ? c.compiled.js : "");
  return { ok: true, page: modulePage(js(host), kitFor(source, ...imports.map((i) => i.source)), imports.map((i, k) => ({ id: i.id, js: js(parts[k]) })), name) };
}
