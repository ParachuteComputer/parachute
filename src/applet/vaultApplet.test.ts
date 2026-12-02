// Vault is a folder applet (applets/vault.tsx and its files in applets/vault/): its record passes the checker with its
// files, and the files are read side by side as the app resolves them, against applets/parachute.d.ts: no name left undefined or
// imported from a file that doesn't export it. (Vault's loose typing of the hub's answers, 26 strict-mode findings it had as
// one record, is left as it was: this test only holds the split.)
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { checkAppletRecord, type AppletRecordInput } from "./check";

describe("applets/vault record validation and TypeScript check", () => {
  it("passes checkAppletRecord cleanly with its files", async () => {
    const root = process.cwd();
    const meta = JSON.parse(readFileSync(join(root, "applets", "vault.json"), "utf8")) as Omit<AppletRecordInput, "body">;
    const body = readFileSync(join(root, "applets", "vault.tsx"), "utf8");
    const files = readdirSync(join(root, "applets", "vault")).map((f) => ({ name: f.replace(/\.(tsx|css)$/, ""), extension: f.split(".").pop()!, body: readFileSync(join(root, "applets", "vault", f), "utf8") }));
    const res = await checkAppletRecord({ ...meta, body, files });
    expect(res.errors).toEqual([]);
    expect(res.warnings).toEqual([]);
    expect(res.ok).toBe(true);
  }, 30_000);

  it("its main module and files name nothing that is not there", () => {
    const root = process.cwd();
    mkdirSync(join(root, "node_modules", ".cache"), { recursive: true });
    const dir = mkdtempSync(join(root, "node_modules", ".cache", "vault-types-"));
    const names = readdirSync(join(root, "applets", "vault")).filter((f) => f.endsWith(".tsx"));
    copyFileSync(join(root, "applets", "vault.tsx"), join(dir, "main.tsx"));
    for (const f of names) copyFileSync(join(root, "applets", "vault", f), join(dir, f));
    const program = ts.createProgram([join(root, "applets", "parachute.d.ts"), join(dir, "main.tsx"), ...names.map((f) => join(dir, f))], {
      strict: true, noEmit: true, skipLibCheck: true, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, lib: ["lib.es2022.d.ts", "lib.dom.d.ts"],
      types: [], typeRoots: [join(root, "node_modules", "@types")],
    });

    const diags = ts.getPreEmitDiagnostics(program);
    rmSync(dir, { recursive: true, force: true });
    // 2304 cannot find name, 2305/2614 no such export, 2307 no such module, 2552 did you mean, 2686/2749 value vs type
    const gone = diags.filter((d) => [2304, 2305, 2307, 2552, 2614, 2724].includes(d.code));
    expect(gone.map((d) => `${d.file?.fileName.replace(dir, "")}:${d.start}`)).toEqual([]);

  }, 60_000);
});
