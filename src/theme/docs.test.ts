// The docs say what the code does: the token names an applet can use, and the example record, which must read back as
// exactly what it says.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DENSITIES, MATERIAL_KEYS, SCHEMES, materialsOf, themeFrom, TOKEN_KEYS } from "./theme";

const doc = (name: string) => readFileSync(join(process.cwd(), "docs", name), "utf8");
/** The tokens a text names (`--accent`, `--line-row`), but the type scale's, the motion's and the parts' own. */
const varsIn = (text: string) => [...new Set([...text.matchAll(/`--([a-z][a-z-]*)`/g)].map((m) => m[1]))].filter((v) => !/^(fs|ease|t|pa)-/.test(v) && v !== "row" && v !== "shift"); // (the type scale, the curves and times, the rhythm: the kit's own, not a theme's)

describe("docs/THEME.md", () => {
  const theme = doc("THEME.md");
  it("names every token an applet gets, and no other", () => {
    expect(varsIn(theme.slice(theme.indexOf("## In an applet"))).sort()).toEqual([...TOKEN_KEYS].sort());
  });
  it("its example record is read as written, value for value", () => {
    const example = JSON.parse(theme.match(/```json\n([\s\S]*?)\n```/)![1]);
    expect(themeFrom({ theme: example })).toEqual(example);
  });
  it("its materials example is read as written, value for value", () => {
    const example = JSON.parse(theme.slice(theme.indexOf("## Materials")).match(/```json\n([\s\S]*?)\n```/)![1]);
    expect(materialsOf(example)).toEqual(example);
    expect(themeFrom({ theme: { materials: example } }).materials).toEqual(example);
  });
  it("lists the densities and schemes the code reads", () => {
    for (const d of DENSITIES) expect(theme).toContain(`\`${d}\``);
    for (const s of SCHEMES) expect(theme).toContain(`\`${s}\``);
  });
});

describe("docs/WRITE-AN-APPLET.md", () => {
  // the material tokens (T-1256 Slice 2) are named in THEME.md; this guide is rewritten by Slice 1 (Kit v2.5 and the
  // recipe), which owns the file and adds them to this row: until then the row is held to the tokens before them
  it("names every token in the kit's theme row", () => {
    const row = doc("WRITE-AN-APPLET.md").split("\n").find((l) => l.startsWith("| `theme.get()`"))!;
    const named = varsIn(row);
    const owed = MATERIAL_KEYS.filter((k) => !named.includes(k));
    expect(named.sort()).toEqual(TOKEN_KEYS.filter((k) => !owed.includes(k as (typeof MATERIAL_KEYS)[number])).sort());
  });
});
