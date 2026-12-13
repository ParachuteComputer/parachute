// Lighter frames (T-721 Phase 3): a frame carries only the faces its look names, and an embed's carries no font files.
// Measured on the srcdoc the shell builds, the way frame.tsx and views/Embeds.tsx build it.
import { describe, expect, it } from "vitest";
import { frameHead } from "./frameCss";
import { buildSrcdoc } from "../applet/srcdoc";
import { cssOf, DEFAULT_THEME, tokensOf } from "../theme/theme";
import { namesFamily } from "../theme/fonts";

const fontUris = (s: string) => (s.match(/url\(data:font\//g) ?? []).length;
const page = (head: string) => buildSrcdoc("<p>hi</p>", { kitSource: "", headExtra: head });
const SYSTEM = { serif: "Georgia, serif", sans: "system-ui, -apple-system, sans-serif", mono: "ui-monospace, monospace", display: "Georgia, serif" };

describe("a frame's faces", () => {
  const custom = cssOf(tokensOf(DEFAULT_THEME, false, "midday"));
  const system = cssOf(tokensOf({ ...DEFAULT_THEME, fonts: SYSTEM }, false, "midday"));

  it("an applet's frame in the app's own look carries the faces it names", () => {
    const doc = page(frameHead(custom));
    expect(fontUris(doc)).toBe(4);
    for (const f of ["Literata", "Instrument Sans", "Fraunces"]) expect(doc).toContain(`font-family:"${f}";src:url(data:font/`);
  });

  it("a look in system fonts, and an embed, carry no font files: hundreds of KB lighter", () => {
    const full = page(frameHead(custom)).length;
    const sys = page(frameHead(system));
    const embed = page(frameHead(custom, { page: false, fonts: false }));
    expect(fontUris(sys)).toBe(0);
    expect(fontUris(embed)).toBe(0);
    // the four files are ~230 KB as woff2, ~310 KB as base64
    expect(full - sys.length).toBeGreaterThan(300_000);
    expect(full - embed.length).toBeGreaterThan(300_000);
    // an embed still sizes its local fonts to the faces, so its lines sit as the page's do
    expect(embed).toContain('font-family:"Literata fallback"');
    // and so does a system-font look, in case the look changes while it runs: they are local fonts, no files
    expect(sys).toContain('font-family:"Literata fallback"');
  });

  it("a look that keeps one of the app's faces carries that one only", () => {
    const one = cssOf(tokensOf({ ...DEFAULT_THEME, fonts: { ...SYSTEM, display: `"Fraunces", Georgia, serif` } }, false, "midday"));
    const doc = page(frameHead(one));
    expect(fontUris(doc)).toBe(1);
    expect(doc).toContain('font-family:"Fraunces";src:url(data:font/');
  });

  it("names a family only as a family, not its fallback or a longer name", () => {
    expect(namesFamily(`--serif:"Literata", Georgia;`, "Literata")).toBe(true);
    expect(namesFamily(`--serif:'Literata';`, "Literata")).toBe(true);
    expect(namesFamily(`--serif:Literata, serif;`, "Literata")).toBe(true);
    expect(namesFamily(`--sans:Instrument Sans, sans-serif;`, "Instrument Sans")).toBe(true);
    expect(namesFamily(`--serif:"Literata fallback", Georgia;`, "Literata")).toBe(false);
    expect(namesFamily(`--serif:"Literata Pro", Georgia;`, "Literata")).toBe(false);
    expect(namesFamily(`--serif:Georgia, serif;`, "Literata")).toBe(false);
  });
});
