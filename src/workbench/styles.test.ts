// @vitest-environment node
import { readFileSync } from "node:fs";
import { transformSync } from "esbuild";
import { describe, expect, it } from "vitest";

describe("workbench stylesheet", () => {
  it("parses src/workbench/styles.css cleanly with zero warnings and zero refused glass/blur patterns", () => {
    const css = readFileSync("src/workbench/styles.css", "utf8");
    const warnings = transformSync(css, { loader: "css" }).warnings.map((w) => `${w.location?.line}: ${w.text}`);
    expect(warnings).toEqual([]);
    const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(stripped).not.toMatch(/backdrop-filter/i);
  });
});
