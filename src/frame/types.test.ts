// src/frame/parachute-frame.d.ts is what an AI (or its editor) types a frame against: held to src/frame/lib.ts, as
// applets/parachute.d.ts is held to the applets' kit. Every value it declares is one lib.ts exports and the other way
// round; what lib.ts really exports fits what it declares (so code typed against it runs); and the built-in frame and
// each worked frame of docs/CHANGE-YOUR-FRAME.md type-check against it, strict, with nothing else.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import * as lib from "./lib";

const root = process.cwd();
const DTS = join(root, "src", "frame", "parachute-frame.d.ts");
const APPLET_DTS = join(root, "applets", "parachute.d.ts");

/** The values `declare module "@parachute/frame"` exports: its functions and consts, and what it re-exports (`kit`: only
 *  the kit's parts it re-exports from applets/parachute.d.ts, which src/applet/check.test.ts holds to the kit). */
function declared(kit = false): Set<string> {
  const sf = ts.createSourceFile(DTS, readFileSync(DTS, "utf8"), ts.ScriptTarget.ES2022, true);
  const out = new Set<string>();
  for (const stmt of sf.statements) {
    if (!ts.isModuleDeclaration(stmt) || stmt.name.text !== "@parachute/frame" || !stmt.body || !ts.isModuleBlock(stmt.body)) continue;
    for (const s of stmt.body.statements) {
      if (ts.isFunctionDeclaration(s) && s.name) { if (!kit) out.add(s.name.text); }
      else if (ts.isVariableStatement(s)) { if (!kit) for (const d of s.declarationList.declarations) out.add(d.name.getText(sf)); }
      else if (ts.isExportDeclaration(s) && !s.isTypeOnly && s.exportClause && ts.isNamedExports(s.exportClause)) for (const e of s.exportClause.elements) if (!e.isTypeOnly) out.add(e.name.text);
    }
  }
  return out;
}

/** The worked frames in the guide: each ```tsx block that is a whole frame (it has a default export). */
const workedFrames = (): string[] => [...readFileSync(join(root, "docs", "CHANGE-YOUR-FRAME.md"), "utf8").matchAll(/```tsx\n([\s\S]*?)```/g)].map((m) => m[1]).filter((c) => /\bexport default\b/.test(c));

const STRICT: ts.CompilerOptions = {
  strict: true, noEmit: true, skipLibCheck: true, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, lib: ["lib.es2022.d.ts", "lib.dom.d.ts"],
  types: [], typeRoots: [join(root, "node_modules", "@types")],
};
const said = (program: ts.Program, only?: string) => ts.getPreEmitDiagnostics(program).filter((d) => !only || d.file?.fileName === only)
  .map((d) => `${d.file?.fileName.replace(root, "") ?? ""}:${d.file && d.start !== undefined ? d.file.getLineAndCharacterOfPosition(d.start).line + 1 : ""}: ${ts.flattenDiagnosticMessageText(d.messageText, "\n")}`);

describe("src/frame/parachute-frame.d.ts", () => {
  it("declares exactly what @parachute/frame exports", () => {
    const names = declared();
    const real = new Set(Object.keys(lib));
    expect([...real].filter((n) => !names.has(n)), "exported by lib.ts, not declared").toEqual([]);
    expect([...names].filter((n) => !real.has(n)), "declared, not exported by lib.ts").toEqual([]);
  });

  it("the built-in frame and each worked frame in the guide type-check against it, and nothing else", () => {
    // (under node_modules, so "react" and "react-router" resolve as they do for the app; removed after)
    const dir = mkdtempSync(join(root, "node_modules", ".frame-dts-"));
    const frames = [readFileSync(join(root, "src", "frame", "default-frame.tsx"), "utf8"), ...workedFrames()];
    const files = frames.map((code, i) => { const f = join(dir, `frame${i}.tsx`); writeFileSync(f, code); return f; });
    const program = ts.createProgram([DTS, APPLET_DTS, ...files], STRICT);
    const out = said(program);
    rmSync(dir, { recursive: true, force: true });
    expect(frames.length).toBeGreaterThanOrEqual(1);
    expect(out).toEqual([]);
  }, 60_000);

  it("what lib.ts really exports fits what it declares (the frame's own; the kit's parts are typed once, for applets)", () => {
    // the app's own program (its paths and types), less its alias for "@parachute/frame": that name is the declaration
    const cfg = ts.getParsedCommandLineOfConfigFile(join(root, "tsconfig.json"), {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} })!;
    const paths = { ...(cfg.options.paths ?? {}) };
    delete paths["@parachute/frame"];
    // (outside src/, where other tests read every file: under node_modules, removed after)
    const dir = mkdtempSync(join(root, "node_modules", ".frame-fit-"));
    const probe = join(dir, "probe.ts");
    writeFileSync(probe, `/// <reference path=${JSON.stringify(DTS)} />
import * as real from ${JSON.stringify(join(root, "src", "frame", "lib"))};
import * as declared from "@parachute/frame";
type D = Omit<typeof declared, ${[...declared(true)].map((n) => JSON.stringify(n)).join(" | ")}>;
export const fits: { [K in keyof D]: D[K] } = real;
`);
    try {
      const program = ts.createProgram([probe, DTS, APPLET_DTS, join(root, "src", "vite-env.d.ts")], { ...cfg.options, paths, noUnusedLocals: false, composite: false, incremental: false, tsBuildInfoFile: undefined });
      expect(said(program, probe)).toEqual([]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 120_000);
});
