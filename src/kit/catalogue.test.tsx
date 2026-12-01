// The catalogue is the one place the kit's parts are listed (catalogue.ts), and what is made from it can't drift:
// a part of the kit missing from it fails here, as does a stale Parts applet or docs page, an example that goes around
// the kit, a prop the kit's types don't have, or an example the kit can't draw.
// @vitest-environment jsdom
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import React from "react";
import * as JSXRuntime from "react/jsx-runtime";
import ts from "typescript";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { checkAppletRecord } from "../applet/check";
import { transpile } from "../applet/code";
import { PART_NAMES } from "../applet/kits/modules";
import { CATALOGUE, GROUPS, LAYOUT } from "./catalogue";
import { APPLET_PATH, DOCS_PATH, buildApplet, buildDocs, kitShapes, shownCode } from "./catalogue.gen";
import { check } from "./conformance";
import * as lib from "../frame/lib";

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), "utf8");
const hasShot = (name: string) => existsSync(join(root, "docs", "components", `${name}.png`));
afterEach(cleanup);

describe("the catalogue lists the kit", () => {
  it("every part the kit gives is in it, once, and nothing the kit doesn't give", () => {
    expect(CATALOGUE.map((e) => e.name).sort()).toEqual([...PART_NAMES].sort());
  });
  it("every part says what it is and when to use it, in a group that exists; one not drawn says why", () => {
    for (const e of CATALOGUE) {
      expect(e.what.length, e.name).toBeGreaterThan(10);
      expect(e.use.length, e.name).toBeGreaterThan(10);
      expect(GROUPS, e.name).toContain(e.group);
      expect(shownCode(e), e.name).toContain(e.name);
      if (e.live === false) expect(e.why, `${e.name} isn't drawn: say why`).toBeTruthy();
    }
  });
  it("most parts are drawn live: only those that need a vault, the microphone or the whole screen are not", () => {
    expect(CATALOGUE.filter((e) => e.live === false).map((e) => e.name).sort()).toEqual(["Link", "Linked", "Page", "Pages", "Record", "link", "useTranscripts", "voiceNote"].sort());
  });
  it("each layout class is a rule in the kit's sheet", () => {
    const css = read("src/kit/parts.css");
    for (const l of LAYOUT) expect(css, l.name).toMatch(new RegExp(`\\.${l.name}\\b`));
  });
});

describe("its props are the kit's own types", () => {
  const shapes = kitShapes();
  it("every part has a shape in applets/parachute.d.ts, and a component has props", () => {
    for (const e of CATALOGUE) {
      expect(shapes[e.name], `${e.name}: not declared in applets/parachute.d.ts`).toBeTruthy();
      if (/^[A-Z]/.test(e.name)) { expect(shapes[e.name].kind, e.name).toBe("component"); expect(shapes[e.name].props.length, e.name).toBeGreaterThan(0); }
    }
  });
  it("an example gives a part only props its type has", () => {
    for (const e of CATALOGUE.filter((x) => shapes[x.name].kind === "component")) {
      const own = shapes[e.name].props.filter((p) => !p.name.includes("[")).map((p) => p.name);
      const file = ts.createSourceFile("example.tsx", `const drawn = (<>${e.code}</>);`, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TSX);
      let seen = 0;
      const visit = (n: ts.Node) => {
        if ((ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && n.tagName.getText(file) === e.name) {
          seen++;
          for (const a of n.attributes.properties) {
            const name = a.name?.getText(file) ?? "";
            // Button takes a button's own attributes too (its type says so)
            if (shapes[e.name].more && /^(onClick|disabled|aria-\w+)$/.test(name)) continue;
            expect(own, `${e.name}: its example uses «${name}», which its type doesn't have`).toContain(name);
          }
        }
        ts.forEachChild(n, visit);
      };
      visit(file);
      expect(seen, `${e.name}: its example doesn't draw it`).toBeGreaterThan(0);
    }
  });
});

describe("what is made from it is fresh", () => {
  it("applets/parts.tsx is what the catalogue makes (npm run catalogue)", () => expect(read(APPLET_PATH)).toBe(buildApplet()));
  it("docs/COMPONENTS.md is what the catalogue makes (npm run catalogue)", () => expect(read(DOCS_PATH)).toBe(buildDocs(undefined, hasShot)));
  it("the docs page has a section for every part, with its example", () => {
    const docs = read(DOCS_PATH);
    for (const e of CATALOGUE) { expect(docs, e.name).toContain(`### ${e.name}\n`); expect(docs, e.name).toContain(shownCode(e)); }
  });
});

describe("the examples follow the kit's own rules", () => {
  it.each(CATALOGUE.map((e) => [e.name, e] as const))("%s's example goes around the kit nowhere", (_n, e) => {
    expect(check(shownCode(e)).map((f) => `${f.what}: ${f.text}`)).toEqual([]);
  });
  it("the Parts applet is an applet the app runs, on the kit, at a level this app has", async () => {
    const meta = JSON.parse(read("applets/parts.json")) as { path: string; extension: string; tags: string[]; fields: Record<string, unknown> };
    const res = await checkAppletRecord({ ...meta, body: read(APPLET_PATH) });
    expect(res.errors).toEqual([]);
    expect(res.warnings).toEqual([]);
    expect(res.conformance).toEqual([]);
  });
});

describe("the app can draw it", () => {
  it("the Parts applet draws every part's section and every live example, with the kit's own parts", async () => {
    const out = await transpile(read(APPLET_PATH), "tsx");
    if (!out.ok) throw new Error(out.error);
    const saved = new Map<string, unknown>();
    // "parachute" as the frame gives it: the kit's own parts, and stand-ins only for what asks the shell
    const kit = { ...lib, toast: () => {}, useTheme: () => ({ scheme: "light", density: "regular", motion: "flowing" }),
      useSaved: (key: string, initial: unknown) => { const [v, set] = React.useState(saved.has(key) ? saved.get(key) : initial); return [v, (n: unknown) => { saved.set(key, n); set(n); }]; } };
    const mods: Record<string, unknown> = { react: React, "react/jsx-runtime": JSXRuntime, parachute: kit };
    const module = { exports: {} as { default?: React.ComponentType } };
    new Function("require", "module", "exports", out.js)((n: string) => { if (!(n in mods)) throw new Error(`it imports ${n}`); return mods[n]; }, module, module.exports);
    const Parts = module.exports.default!;
    const { container } = render(<Parts />);
    for (const e of CATALOGUE) {
      const section = container.querySelector(`section[id="${e.name}"]`);
      expect(section, `${e.name}: no section`).toBeTruthy();
      if (e.live === false) expect(section!.textContent, e.name).toContain("Not drawn here");
      else expect(section!.querySelector(".parts-example")?.childElementCount, `${e.name}: its example drew nothing`).toBeGreaterThan(0);
    }
    for (const l of LAYOUT) expect(container.querySelector(`section[id="${l.name}"] .${l.name}`), l.name).toBeTruthy();
    // the kit's own drawing, not a picture of it
    expect(container.querySelectorAll(".pa-button").length).toBeGreaterThan(5);
    expect(container.querySelectorAll(".pa-tab").length).toBeGreaterThan(5);
  });
});
