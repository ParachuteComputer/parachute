import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error jsdom ships no types; vitest's own environment uses it the same way
import { JSDOM } from "jsdom";
import React from "react";
import * as ReactDOM from "react-dom";
import * as ReactDOMClient from "react-dom/client";
import * as JSXRuntime from "react/jsx-runtime";
import { codeHash, codeKindOf, COMPILED_KEY, createCompileCache, isCodeExtension, modulePage, prepare, transpile, TRANSPILER } from "./code";
import { inlineScript } from "./srcdoc";
import { sha256Hex } from "./needs";
import { runDecision } from "./selftest/gate";

class Mem { m = new Map<string, string>(); getItem(k: string) { return this.m.get(k) ?? null; } setItem(k: string, v: string) { this.m.set(k, v); } }

describe("an applet's code kind comes from its note's extension", () => {
  it.each([["html", "html"], [".HTML", "html"], ["htm", null], ["tsx", "tsx"], ["jsx", "jsx"], ["md", null], [undefined, null], ["ts", null], ["js", null]])("%s → %s", (ext, kind) => {
    expect(codeKindOf({ extension: ext as string | undefined })).toBe(kind);
  });
  it("a path ending like code counts as code, whatever its extension", () => {
    expect(isCodeExtension({ path: "Notes/x.tsx", extension: "md" })).toBe(true);
    expect(isCodeExtension({ path: "Notes/x", extension: "md" })).toBe(false);
  });
});

describe("transpile", () => {
  it("turns TSX into CommonJS that imports React's JSX runtime and drops the types", async () => {
    const c = await transpile(`import { useState } from "react";\ntype P = { n: number };\nexport default function App({ n }: P) { const [x] = useState<number>(n); return <p className="a">{x}</p>; }`, "tsx");
    expect(c.ok).toBe(true);
    if (!c.ok) return;
    expect(c.js).toContain('require("react/jsx-runtime")');
    expect(c.js).toMatch(/require\(['"]react['"]\)/);
    expect(c.js).toContain("exports.default = App");
    expect(c.js).not.toMatch(/type P|: P\b|<number>/);
  });
  it("reads JSX too", async () => {
    const c = await transpile(`export default () => <b>hi</b>;`, "jsx");
    expect(c.ok && c.js).toContain("_jsxruntime.jsx");
  });
  it("says why code doesn't compile, in one line", async () => {
    const c = await transpile(`export default function App() { return <p>; }`, "tsx");
    expect(c.ok).toBe(false);
    if (!c.ok) expect(c.error).not.toContain("\n");
  });
  it("the compiler is in the app's bundle, never a chunk fetched later (offline it white-screened, T-679 NEW-1)", () => {
    const src = readFileSync(`${process.cwd()}/src/applet/code.ts`, "utf8");
    expect(src).toMatch(/^import \{[^}]*\btransform\b[^}]*\} from "sucrase";$/m);
    expect(src).not.toMatch(/import\(\s*["']sucrase["']\s*\)/);
  });
  it("a failed compile resolves with why, and isn't cached", async () => {
    const mem = new Mem();
    const cache = createCompileCache(mem);
    const bad = await prepare(`export default function App() { return <p>; }`, "tsx", cache);
    expect(bad.compiled?.ok).toBe(false);
    expect(mem.getItem(COMPILED_KEY)).toBeNull();
  });
});

describe("prepare: one transpile per code hash", () => {
  it("caches against the hash and reuses it", async () => {
    const mem = new Mem();
    const cache = createCompileCache(mem);
    const src = "export default () => <i>x</i>;";
    const a = await prepare(src, "jsx", cache);
    expect(a.compiled?.ok).toBe(true);
    const stored = JSON.parse(mem.getItem(COMPILED_KEY)!);
    expect(Object.keys(stored)).toEqual([a.hash]);
    // a second cache over the same storage (a later launch) finds it without transpiling
    stored[a.hash].js = "/* from the cache */";
    mem.setItem(COMPILED_KEY, JSON.stringify(stored));
    const b = await prepare(src, "jsx", createCompileCache(mem));
    expect(b.compiled).toEqual({ ok: true, js: "/* from the cache */" });
  });
  it("never uses what another transpiler version made", async () => {
    const mem = new Mem();
    const src = "export default () => <i>y</i>;";
    const first = await prepare(src, "jsx", createCompileCache(mem));
    const stored = JSON.parse(mem.getItem(COMPILED_KEY)!);
    stored[first.hash] = { t: "older", js: "/* stale */", at: 1 };
    mem.setItem(COMPILED_KEY, JSON.stringify(stored));
    const again = await prepare(src, "jsx", createCompileCache(mem));
    expect(again.compiled?.ok && again.compiled.js).not.toContain("stale");
    // an upgraded sucrase must come with a new TRANSPILER, or its older output would be reused
    const installed = JSON.parse(readFileSync(`${process.cwd()}/node_modules/sucrase/package.json`, "utf8")).version;
    expect(TRANSPILER.startsWith(`sucrase-${installed}/`)).toBe(true);
  });
  it("drops another transpiler version's entries when it stores a new one", () => {
    const mem = new Mem();
    mem.setItem(COMPILED_KEY, JSON.stringify({ old: { t: "older", js: "/* stale */", at: Date.now() } }));
    createCompileCache(mem).put("new", "/* fresh */");
    expect(Object.keys(JSON.parse(mem.getItem(COMPILED_KEY)!))).toEqual(["new"]);
  });
  it("keeps no module bigger than its share, and stays within its size", async () => {
    const mem = new Mem();
    const cache = createCompileCache(mem);
    cache.put("big", "x".repeat(300_000));
    expect(JSON.parse(mem.getItem(COMPILED_KEY)!)).toEqual({});
    for (let i = 0; i < 6; i++) cache.put(`m${i}`, "y".repeat(200_000));
    const kept = Object.values(JSON.parse(mem.getItem(COMPILED_KEY)!) as Record<string, { js: string }>);
    expect(kept.reduce((n, v) => n + v.js.length, 0)).toBeLessThanOrEqual(1_000_000);
    // what isn't kept on the device still serves this session
    expect(cache.get("big")).toHaveLength(300_000);
  });
  it("an HTML applet's hash is of its content, and nothing is transpiled", async () => {
    const p = await prepare("<p>hi</p>", "html", createCompileCache(new Mem()));
    expect(p.compiled).toBeNull();
    expect(p.hash).toMatch(/^[0-9a-f]{64}$/);
  });
  it("code that doesn't compile is not cached", async () => {
    const mem = new Mem();
    const p = await prepare("export default (", "tsx", createCompileCache(mem));
    expect(p.compiled?.ok).toBe(false);
    expect(mem.getItem(COMPILED_KEY)).toBeNull();
  });
});

describe("the code's hash", () => {
  it("is of the kind and the content for TSX/JSX, so the same bytes run another way ask again", async () => {
    const src = "export default () => <i>z</i>;";
    const hashes = await Promise.all([codeHash("html", src), codeHash("tsx", src), codeHash("jsx", src)]);
    expect(new Set(hashes).size).toBe(3);
    // an HTML applet's hash is what it was before TSX: grants made then still hold
    expect(hashes[0]).toBe(await sha256Hex(src));
    // no content of one kind hashes like another kind's
    expect(await codeHash("html", `tsx\n${src}`)).not.toBe(await codeHash("tsx", src));
    expect(await codeHash("html", `tsx:${src}`)).not.toBe(await codeHash("tsx", src));
    expect(await codeHash("tsx", src)).toMatch(/^tsx:[0-9a-f]{64}$/);
  });
  it("keys the transpile cache, so one kind's output is never served for the other", async () => {
    const cache = createCompileCache(new Mem());
    const src = 'import _ from "lodash";\nexport default () => <i>w</i>;';
    const tsx = await prepare(src, "tsx", cache), jsx = await prepare(src, "jsx", cache);
    expect(tsx.hash).not.toBe(jsx.hash);
    // sucrase drops an import only types use in TSX, and keeps it in JSX
    expect(jsx.compiled?.ok && jsx.compiled.js).toContain("lodash");
  });
});

describe("the module page", () => {
  it("keeps the module's own </script> from closing the loader", () => {
    const page = modulePage('const s = "</script><script>alert(1)</script>";', "/* react */");
    expect(page.match(/<\/script>/g)).toHaveLength(3);
  });
  it("escapes </script> and <!-- without changing what the code means", () => {
    const code = 'globalThis.__out = ["</script>", "<!--", /<!--/u.test("a<!--b"), `</SCRIPT>`, "\\</script>", /<\\/script>/u.test("</script>")];';
    const body = inlineScript(code).replace(/^<script>/, "").replace(/<\/script>$/, "");
    expect(body).not.toMatch(/<\/script|<!--/i);
    new Function(body)();
    expect((globalThis as { __out?: unknown }).__out).toEqual(["</script>", "<!--", true, "</SCRIPT>", "</script>", true]);
  });
});

describe("changed code shows the card again, in both modes", () => {
  it.each([
    ["sealed", "updated", "sealed", "ask-updated"],
    ["approved-code", "updated", "approved-code", "ask-updated"],
    ["sealed", "ok", "sealed", "run"],
    ["approved-code", "ok", "approved-code", "run"],
    ["approved-code", "ok", "sealed", "ask-updated"],
    ["sealed", "none", null, "ask"],
    ["closed", "ok", "sealed", "closed"],
  ] as const)("%s, %s (granted under %s) → %s", (mode, status, under, out) => {
    expect(runDecision(mode, status, under)).toBe(out);
  });
});

describe("which frame kit an applet gets", () => {
  it("the note renderer only for code that imports Note (by name, or the whole kit)", async () => {
    const { usesNote } = await import("./code");
    expect(usesNote('import { Note, vault } from "parachute";')).toBe(true);
    expect(usesNote('import { Markdown, vault } from "parachute";')).toBe(true);
    expect(usesNote("import {\n  List,\n  Markdown,\n} from 'parachute'")).toBe(true);
    expect(usesNote("import {\n  List,\n  Note,\n} from 'parachute'")).toBe(true);
    expect(usesNote('import * as P from "parachute";')).toBe(true);
    expect(usesNote('import P from "parachute";')).toBe(true);
    expect(usesNote('import {\n  List, // rows {a}\n  Note,\n} from "parachute";')).toBe(true);
    expect(usesNote('// import { Note } from "parachute"\nimport { List } from "parachute";')).toBe(false);
    expect(usesNote('// Notes under a/*b\nimport { Note } from "parachute";\n/* later */')).toBe(true);
    expect(usesNote('const u = "https://x"; import { Note } from "parachute";\nconst g = "notes/*";\n/** doc */')).toBe(true);
    expect(usesNote('import { List, Days } from "parachute";\nconst Note = 1;')).toBe(false);
    expect(usesNote('import { NoteLike } from "parachute";')).toBe(false);
    expect(usesNote('import { useState } from "react";\nimport { vault } from "parachute";')).toBe(false);
  });
  it("the YAML parser only for code that imports yaml", async () => {
    const { usesYaml } = await import("./code");
    expect(usesYaml('import { parse } from "yaml";')).toBe(true);
    expect(usesYaml("import * as Y from 'yaml'")).toBe(true);
    expect(usesYaml('import "yaml";')).toBe(true);
    expect(usesYaml('const Y = await import("yaml");')).toBe(true);
    expect(usesYaml('// import { parse } from "yaml"\nimport { List } from "parachute";')).toBe(false);
    expect(usesYaml('import { parse } from "yaml-lite";\nconst s = "yaml";')).toBe(false);
  });
  it("a frame carries the YAML parser only when its code, or a file it imports, asks for it", async () => {
    const { kitFor } = await import("./kits/kitFor");
    const plain = kitFor('import { List } from "parachute";');
    expect(plain).not.toContain("__ParachuteYaml");
    expect(kitFor('import { List } from "parachute";', 'import { parse } from "yaml";')).toContain("__ParachuteYaml");
    expect(kitFor('import { Note } from "parachute";', 'import { parse } from "yaml";').length).toBeGreaterThan(kitFor('import { Note } from "parachute";').length);
  });
});

describe("what an applet imports", () => {
  it("each import is its own script: one with a mistake fails alone, by name, and the rest load", async () => {
    const { modulePage } = await import("./code");
    const page = modulePage("module.exports.default = function () { return null; };", "window.__ParachuteModules = {};", [{ id: "good", js: "module.exports.ok = 1;" }, { id: "bad", js: "this is not javascript (" }]);
    const scripts = page.match(/<script>[\s\S]*?<\/script>/g)!;
    const imports = scripts.filter((s) => s.includes("__ParachuteImports = window.__ParachuteImports"));
    expect(imports).toHaveLength(2);
    expect(imports[0]).toContain('"component:good"');
    expect(imports[1]).toContain('"component:bad"');
    expect(page).toContain("which it imports, couldn't load: its code has an error");
  });
});

describe("unknown vs. newer part names in the frame", () => {
  async function runModule(tsx: string, parts: Record<string, unknown>, name = "Recipes") {
    const compiled = await transpile(tsx, "tsx");
    if (!compiled.ok) throw new Error(compiled.error);
    const page = modulePage(compiled.js, "/* react injected on window */", [], name);
    const dom = new JSDOM(`<!doctype html><body>${page}</body>`, { runScripts: "outside-only" });
    const w = dom.window as unknown as Window & typeof globalThis & {
      eval(s: string): unknown;
      __ParachuteModules: unknown;
      parachute: Record<string, unknown>;
    };
    w.parachute = { ready: () => Promise.resolve({}), props: () => ({}), onProps: () => () => {} };
    w.__ParachuteModules = {
      react: React,
      "react-dom": ReactDOM,
      "react-dom/client": ReactDOMClient,
      "react/jsx-runtime": JSXRuntime,
      parts,
    };
    for (const s of [...dom.window.document.querySelectorAll("script")]) {
      w.eval(s.textContent ?? "");
    }
    await new Promise((r) => setTimeout(r, 40));
    return dom.window.document;
  }

  it("says there is no such part for an invented or misspelled part name instead of telling the person to update", async () => {
    const doc = await runModule(
      `import { Page, Modal } from "parachute";\nexport default function App() { return <Page><Modal /></Page>; }\n`,
      { Page: ({ children }: { children?: React.ReactNode }) => React.createElement("div", null, children) },
    );
    const alert = doc.querySelector('[role="alert"]');
    expect(alert, doc.body.innerHTML).not.toBeNull();
    expect(alert!.textContent).toContain("This applet stopped");
    expect(alert!.textContent).toContain("This Parachute has no part called Modal.");
    expect(doc.getElementById("root")!.textContent).not.toContain("Update Parachute");
  });

  it("says there is no such part through a namespace import too, and names multiple unknown parts", async () => {
    const doc = await runModule(
      `import * as P from "parachute";\nexport default function App() { return <P.Page><P.Modal /><P.Tooltip /></P.Page>; }\n`,
      { Page: ({ children }: { children?: React.ReactNode }) => React.createElement("div", null, children) },
    );
    const alert = doc.querySelector('[role="alert"]');
    expect(alert, doc.body.innerHTML).not.toBeNull();
    expect(alert!.textContent).toContain("This Parachute has no parts called Modal, Tooltip.");
    expect(doc.getElementById("root")!.textContent).not.toContain("Update Parachute");
  });

  it("keeps the applet's own error in view when it looked for a part, fell back, and stopped for another reason", async () => {
    const doc = await runModule(
      `import * as P from "parachute";\nconst Tip = (P as any).Tooltip ?? P.Page;\nexport default function App() { const x: any = null; return <Tip>{x.map(String)}</Tip>; }\n`,
      { Page: ({ children }: { children?: React.ReactNode }) => React.createElement("div", null, children) },
    );
    const alert = doc.querySelector('[role="alert"]');
    expect(alert, doc.body.innerHTML).not.toBeNull();
    expect(alert!.textContent).toContain("This Parachute has no part called Tooltip.");
    expect(alert!.textContent).toContain("Cannot read properties of null");
  });

  it("takes an invented hook (useX) as a part's name, and still says to update for a newer call it also missed", async () => {
    const doc = await runModule(
      `import * as P from "parachute";\nexport default function App() { (P as any).reachLater?.(); const m = (P as any).useModal; (P as any).laterCall(); return <P.Page>{String(m)}</P.Page>; }\n`,
      { Page: ({ children }: { children?: React.ReactNode }) => React.createElement("div", null, children) },
    );
    const alert = doc.querySelector('[role="alert"]');
    expect(alert, doc.body.innerHTML).not.toBeNull();
    expect(alert!.textContent).toContain("This Parachute has no part called useModal.");
    expect(alert!.textContent).toContain("Update Parachute to open Recipes. It uses reachLater, laterCall, which this Parachute doesn't have.");
  });

  it("says to update for a call a newer kit has (a lowercase name), not that there is no such part", async () => {
    const doc = await runModule(
      `import { Page, reachLater } from "parachute";\nexport default function App() { reachLater(); return <Page />; }\n`,
      { Page: ({ children }: { children?: React.ReactNode }) => React.createElement("div", null, children) },
    );
    const status = doc.querySelector('[role="status"]');
    expect(status, doc.body.innerHTML).not.toBeNull();
    expect(status!.textContent).toContain("Update Parachute to open Recipes.");
    expect(status!.textContent).toContain("It uses reachLater, which this Parachute doesn't have.");
  });

  it("keeps the Update Parachute message when a real part from PART_LEVEL is missing on an older kit", async () => {
    const doc = await runModule(
      `import { Page, Attachments } from "parachute";\nexport default function App() { return <Page><Attachments record="1" /></Page>; }\n`,
      { Page: ({ children }: { children?: React.ReactNode }) => React.createElement("div", null, children) },
    );
    const status = doc.querySelector('[role="status"]');
    expect(status, doc.body.innerHTML).not.toBeNull();
    expect(status!.textContent).toContain("Update Parachute to open Recipes.");
    expect(status!.textContent).toContain("It uses Attachments, which this Parachute doesn't have.");
  });
});
