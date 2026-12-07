// @vitest-environment node
// The app's stylesheets parse cleanly: a stray brace closes a layer early, and every rule after it then beats the
// layered ones whatever their specificity (T-476, caught in review of the Mac sidebar).
// A WebView older than Chromium 108 (the Daylight DC-1) drops any declaration in dvh (and svh, lvh, dvw...), so each one
// follows the same declaration in vh: without it an applet's frame fell to the iframe's default 150 px. A custom property
// can't carry one (an old WebView keeps it, and the rule using it then fails), so none may.
import { readdirSync, readFileSync } from "node:fs";
import { transformSync } from "esbuild";
import { describe, expect, it } from "vitest";

const NEW_VIEWPORT = /\d[dsl]v(?:h|w|i|b|min|max)\b/;
const NEW_VIEWPORT_ALL = /(\d)[dsl]v(h|w|i|b|min|max)\b/g;

/** Each declaration in a dynamic, small or large viewport unit with no plain copy right before it, as file:line. */
function dvhWithoutFallback(file: string): string[] {
  const css = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));
  const out: string[] = [];
  let prev = "", line = 1;
  for (const part of css.split(/([;{}])/)) {
    const decl = part.replace(/\s+/g, " ").trim();
    const declLine = line + (part.match(/^\s*/)![0].match(/\n/g)?.length ?? 0);
    if (NEW_VIEWPORT.test(decl) && (decl.startsWith("--") || prev !== decl.replace(NEW_VIEWPORT_ALL, "$1v$2"))) out.push(`${file}:${declLine}: ${decl}`);
    if (!/^[;{}]$/.test(part)) prev = decl;
    line += part.match(/\n/g)?.length ?? 0;
  }
  return out;
}

describe("the stylesheets", () => {
  for (const f of ["src/styles.css", "src/kit/base.css", "src/kit/parts.css"]) it(`${f} parses with no warnings`, () => {
    expect(transformSync(readFileSync(f, "utf8"), { loader: "css" }).warnings.map((w) => `${w.location?.line}: ${w.text}`)).toEqual([]);
  });

  it("every dvh declaration has the same declaration in vh right before it", () => {
    const files = ["src", "applets", "packages/surface-render"].flatMap((d) =>
      readdirSync(d, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".css") && !f.includes("node_modules")).map((f) => `${d}/${f}`));
    expect(files.length).toBeGreaterThan(2);
    expect(files.flatMap(dvhWithoutFallback)).toEqual([]);
  });
});
