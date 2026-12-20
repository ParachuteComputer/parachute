// The catalogue is the one place the kit's parts are listed (catalogue.ts), and what is made from it can't drift:
// a part of the kit missing from it fails here, as does a stale Parts applet or docs page, an example that doesn't
// type-check against the kit's own types (a prop, a row's field, a call's name), one that goes around the kit, or one
// the kit can't draw. What it can't hold: the words beside an example, which a reviewer reads.
// @vitest-environment jsdom
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import React from "react";
import * as JSXRuntime from "react/jsx-runtime";
import ts from "typescript";
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { checkAppletRecord } from "../applet/check";
import { transpile } from "../applet/code";
import { PART_NAMES } from "../applet/kits/modules";
import { ARCHETYPES, CATALOGUE, GROUPS, LAYOUT } from "./catalogue";
import { APPLET_PATH, DOCS_PATH, GUIDE_PATH, SCREENS_PATH, buildApplet, buildDocs, buildScreens, buildTypeProbe, isComponent, kitShapes, shownCode, shownScreen, withGuideTable } from "./catalogue.gen";
import { check } from "./conformance";
import * as lib from "../frame/lib";

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), "utf8");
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
    expect(CATALOGUE.filter((e) => e.live === false).map((e) => e.name).sort()).toEqual(["Attach", "Attachment", "Attachments", "Gallery", "Link", "Linked", "Page", "Pages", "Player", "Record", "link", "useAttachments", "useTranscripts", "voiceNote", "settings", "useSettings", "useQueued"].sort());
  });
  it("each layout class is a rule in the kit's sheet", () => {
    const css = read("src/kit/parts.css");
    for (const l of LAYOUT) expect(css, l.name).toMatch(new RegExp(`\\.${l.name}\\b`));
    // the type roles, each named
    for (const t of ["display", "title", "head", "lead", "body", "small", "label", "num"]) expect(css, t).toMatch(new RegExp(`\\.pa-t-${t} \\{`));
  });
  it("the eight screens to start from (Kit v2.5 §7.2; five in Slice 1a, Board, Record and Planner in 1b), each saying what it is for and what it is built from, from parts of the kit", () => {
    expect(ARCHETYPES.map((a) => a.name)).toEqual(["Dashboard", "Tracker", "Board", "Collection", "Record", "Feed", "Planner", "Form"]);
    for (const a of ARCHETYPES) {
      expect(a.for.length, a.name).toBeGreaterThan(10);
      // the parts and classes it names (a prop or a call it names, `check` or `when.day`, is said in words)
      for (const named of a.from.match(/`(?:[A-Z][A-Za-z]*|pa-[a-z-]+)`/g) ?? []) {
        const n = named.slice(1, -1);
        expect([...PART_NAMES, ...LAYOUT.map((l) => l.name)] as string[], `${a.name} is built from ${n}, which the kit doesn't have`).toContain(n);
        if (/^[A-Z]/.test(n)) expect(a.code, `${a.name} says it is built from ${n}: use it`).toMatch(new RegExp(`<${n}[\\s>/]`));
      }
    }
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
  it("a part declared in two forms has the props of both: Record's `note` is optional, and `onRecorded` gets the sound without it", () => {
    const props = Object.fromEntries(shapes.Record.props.map((p) => [p.name, p]));
    expect(props.note.optional).toBe(true);
    expect(props.note.type).not.toMatch(/undefined/);
    expect(props.onRecorded.optional).toBe(true);
    expect(props.onRecorded.type).toMatch(/bytes: ArrayBuffer/);
    expect(props.onRecorded.type).toMatch(/note: R/);
  });
  it("every example type-checks against the kit's types, as an applet's code would: props, rows, calls", () => {
    // the examples, each a function in one module (live or not), and the Parts applet as it is written
    // beside node_modules' own caches (React's types resolve from there), so nothing is written into the repo itself
    mkdirSync(join(root, "node_modules", ".cache"), { recursive: true });
    const dir = mkdtempSync(join(root, "node_modules", ".cache", "catalogue-types-"));
    try {
      const probe = join(dir, "examples.tsx"), applet = join(dir, "parts.tsx");
      writeFileSync(probe, buildTypeProbe());
      writeFileSync(applet, read(APPLET_PATH));
      const program = ts.createProgram([join(root, "applets", "parachute.d.ts"), probe, applet], {
        // skipLibCheck off: the kit's own types are checked too. A name they don't define would otherwise be an error
        // type that takes anything, and every example using it would pass
        strict: true, noEmit: true, skipLibCheck: false, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, lib: ["lib.es2022.d.ts", "lib.dom.d.ts"],
        types: [], typeRoots: [join(root, "node_modules", "@types")],
      });
      const said = ts.getPreEmitDiagnostics(program).map((d) => {
        const at = d.file && d.start !== undefined ? d.file.getLineAndCharacterOfPosition(d.start).line + 1 : 0;
        return `${d.file?.fileName.replace(dir, "") ?? ""}:${at} ${ts.flattenDiagnosticMessageText(d.messageText, " ")}`;
      });
      expect(said).toEqual([]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 180_000);
  it("each example uses what it is the example of: a part is drawn, a call is called", () => {
    for (const e of CATALOGUE) {
      const used = shapes[e.name].kind === "component" ? new RegExp(`<${e.name}[\\s>/]`) : new RegExp(`(?<![\\w.])${e.name}\\s*[(.]`);
      // as code, not as words: what is inside a string doesn't count as a call
      const code = shownCode(e).replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, '""');
      expect(code, e.name).toMatch(used);
    }
  });
  it("no example turns the type check off for a line", () => {
    for (const e of CATALOGUE) expect(`${e.given ?? ""}\n${e.setup ?? ""}\n${e.code}`, e.name).not.toMatch(/@ts-(?:ignore|expect-error|nocheck)/);
  });
  it("what an undrawn example is given can't hide a mistake: no kit name declared again, no `any`, and only where nothing is drawn", () => {
    const kit = new Set<string>([...PART_NAMES, "vault", "useState"]);
    for (const e of CATALOGUE.filter((x) => x.given !== undefined)) {
      expect(e.live, `${e.name}: a drawn example is checked as it is written; it takes no \`given\``).toBe(false);
      const file = ts.createSourceFile("given.ts", e.given!, ts.ScriptTarget.ES2022, true);
      const visit = (n: ts.Node) => {
        if (n.kind === ts.SyntaxKind.AnyKeyword) throw new Error(`${e.name}: its \`given\` uses \`any\`, which would let a wrong example pass`);
        // any declaration that names something: a const, a function, a class, an enum, a binding, a parameter
        const named = (ts.isVariableDeclaration(n) || ts.isFunctionDeclaration(n) || ts.isClassDeclaration(n) || ts.isEnumDeclaration(n) || ts.isBindingElement(n) || ts.isParameter(n)) && n.name && ts.isIdentifier(n.name) ? n.name.text : null;
        if (named !== null) expect(kit.has(named), `${e.name}: its \`given\` declares «${named}», a name of the kit's: the example would no longer be checked against the kit`).toBe(false);
        ts.forEachChild(n, visit);
      };
      visit(file);
    }
  });
});

describe("what is made from it is fresh", () => {
  it("applets/parts.tsx is what the catalogue makes (npm run catalogue)", () => expect(read(APPLET_PATH)).toBe(buildApplet()));
  it("docs/PARTS.md is what the catalogue makes (npm run catalogue)", () => expect(read(DOCS_PATH)).toBe(buildDocs()));
  // the site and core hand this page to an AI as one tool result (the site's docs-sync refuses one over 39,000
  // characters, after adding a header of about 900): a part's finer points go in its `detail`, which the guide's table
  // carries, not here (36,500 until T-679's useQueued, 37,000 until T-584's secret Field: 37,200 still leaves 900 under the site's 38,100)
  it("docs/SCREENS.md is what the catalogue makes (npm run catalogue)", () => expect(read(SCREENS_PATH)).toBe(buildScreens()));
  it("docs/PARTS.md stays short enough to read in one tool result on the docs site", () => expect(Buffer.byteLength(buildDocs())).toBeLessThanOrEqual(37_200));
  it("the applet guide's parts table is what the catalogue makes (npm run catalogue)", () => expect(read(GUIDE_PATH)).toBe(withGuideTable(read(GUIDE_PATH))));
  it("the docs page has a section for every part that draws, with its example; every call is named, and in the guide's table", () => {
    const docs = read(DOCS_PATH), guide = read(GUIDE_PATH);
    for (const e of CATALOGUE.filter(isComponent)) { expect(docs, e.name).toContain(`### ${e.name}\n`); expect(docs, e.name).toContain(shownCode(e)); }
    for (const e of CATALOGUE.filter((x) => !isComponent(x))) { expect(docs, e.name).toContain(`\`${e.name}\``); expect(guide, e.name).toContain(`| \`${e.name}`); }
  });
  it("the screens page has every layout class and every screen, with its code", () => {
    const screens = read(SCREENS_PATH);
    for (const l of LAYOUT) { expect(screens, l.name).toContain(`### ${l.name}\n`); expect(screens, l.name).toContain(l.code); }
    for (const a of ARCHETYPES) { expect(screens, a.name).toContain(`### ${a.name}\n`); expect(screens, a.name).toContain(shownScreen(a)); }
  });
});

describe("the examples follow the kit's own rules", () => {
  it.each(CATALOGUE.map((e) => [e.name, e] as const))("%s's example goes around the kit nowhere", (_n, e) => {
    expect(check(shownCode(e)).map((f) => `${f.what}: ${f.text}`)).toEqual([]);
  });
  it.each([...LAYOUT.map((l) => [l.name, l.code] as const), ...ARCHETYPES.map((a) => [`${a.name} screen`, shownScreen(a)] as const)])("%s goes around the kit nowhere", (_n, code) => {
    expect(check(code).map((f) => `${f.what}: ${f.text}`)).toEqual([]);
  });
  it("the Parts applet is an applet the app runs, on the kit, at a level this app has", async () => {
    const meta = JSON.parse(read("applets/parts.json")) as { path: string; extension: string; types?: string[]; tags?: string[]; fields: Record<string, unknown> };
    const res = await checkAppletRecord({ ...meta, body: read(APPLET_PATH) });
    expect(res.errors).toEqual([]);
    expect(res.warnings).toEqual([]);
    expect(res.conformance).toEqual([]);
  });
});

describe("the app can draw it", () => {
  it("when the person's vaults didn't answer in time, the Parts applet says so rather than \"None yet\"", async () => {
    const out = await transpile(read(APPLET_PATH), "tsx");
    if (!out.ok) throw new Error(out.error);
    const kit = { ...lib, ready: async () => ({ own: [], ownLate: true }), toast: () => {}, useTheme: () => null, useSaved: (_k: string, initial: unknown) => React.useState(initial) };
    const module = { exports: {} as { default?: React.ComponentType } };
    new Function("require", "module", "exports", out.js)((n: string) => ({ react: React, "react/jsx-runtime": JSXRuntime, parachute: kit } as Record<string, unknown>)[n], module, module.exports);
    const Parts = module.exports.default!;
    const { container } = render(<Parts />);
    await waitFor(() => expect(container.querySelector('section[id="yours"]')?.textContent).toContain("didn't answer in time"));
    expect(container.querySelector('section[id="yours"]')?.textContent).not.toContain("None yet");
  }, 120_000);
  it("the Parts applet draws every part's section and every live example, with the kit's own parts", async () => {
    const out = await transpile(read(APPLET_PATH), "tsx");
    if (!out.ok) throw new Error(out.error);
    const saved = new Map<string, unknown>();
    // "parachute" as the frame gives it: the kit's own parts, and stand-ins only for what asks the shell
    const kit = { ...lib, ready: async () => ({ own: [{ id: "seed-order", name: "Seed order", glyph: "❀", vault: "garden", props: ["season"] }, { id: "3d-chart", name: "Chart", vault: "garden", props: [] }] }), toast: () => {}, useTheme: () => ({ scheme: "light", density: "regular", motion: "flowing" }),
      useSaved: (key: string, initial: unknown) => { const [v, set] = React.useState(saved.has(key) ? saved.get(key) : initial); return [v, (n: unknown) => { saved.set(key, n); set(n); }]; } };
    const mods: Record<string, unknown> = { react: React, "react/jsx-runtime": JSXRuntime, parachute: kit };
    const module = { exports: {} as { default?: React.ComponentType } };
    new Function("require", "module", "exports", out.js)((n: string) => { if (!(n in mods)) throw new Error(`it imports ${n}`); return mods[n]; }, module, module.exports);
    const Parts = module.exports.default!;
    const { container } = render(<Parts />);
    for (const e of CATALOGUE) {
      const section = container.querySelector(`section[id="${e.name}"]`);
      expect(section, `${e.name}: no section`).toBeTruthy();
      if (e.live === false) expect(section!.textContent, e.name).toContain("Not drawn here, because");
      else expect(section!.querySelector(".parts-example")?.childElementCount, `${e.name}: its example drew nothing`).toBeGreaterThan(0);
    }
    for (const l of LAYOUT) expect(container.querySelector(`section[id="${l.name}"] .${l.name}`) ?? container.querySelector(`section[id="${l.name}"] [class*="${l.name}-"]`), l.name).toBeTruthy();
    // every screen, drawn with the kit's own parts: its focal part or its first section is there
    for (const a of ARCHETYPES) {
      const section = container.querySelector(`section[id="screen-${a.name}"]`);
      expect(section, `${a.name}: no section`).toBeTruthy();
      expect(section!.querySelector(".parts-example")?.querySelector(".pa-lead, .pa-section, .pa-search, .pa-grid, .pa-empty, .pa-board, .pa-timeline, .pa-month"), `${a.name}: its skeleton drew nothing of the kit`).toBeTruthy();
    }
    expect(container.querySelector('section[id="screen-Dashboard"] .pa-lead .pa-ring[role="img"]'), "the Dashboard's Lead holds its Ring").toBeTruthy();
    expect(container.querySelector('section[id="screen-Dashboard"] .pa-bars .pa-bar-over'), "the Dashboard's Bars marks Groceries over its budget").toBeTruthy();
    expect(container.querySelector('section[id="screen-Collection"] .pa-card.pa-card-press button.pa-card-hit'), "the Collection's cards are one button each").toBeTruthy();
    // level 25's screens draw their own part: the board's columns with a Move button per card, the record's history on
    // its line, the planner's month as a grid with today in it
    expect(container.querySelectorAll('section[id="screen-Board"] .pa-board-col').length, "the Board's three stages").toBe(3);
    expect(container.querySelector('section[id="screen-Board"] .pa-board-card button.pa-board-move[aria-haspopup="dialog"]'), "each card can move").toBeTruthy();
    expect(container.querySelectorAll('section[id="screen-Record"] .pa-split .pa-timeline .pa-timeline-item').length, "the Record's history").toBe(3);
    expect(container.querySelector('section[id="screen-Planner"] .pa-month [role="grid"] [aria-current="date"]'), "the Planner's month shows today").toBeTruthy();
    expect(container.querySelector('section[id="screen-Feed"] .pa-timeline'), "the Feed is a Timeline").toBeTruthy();
    // the person's own components, with the line that imports each (the shelf)
    await waitFor(() => expect(container.querySelector('section[id="yours"]')?.textContent).toContain('import SeedOrder from "component:seed-order";'));
    // an id that starts with a figure still gives a name that compiles
    expect(container.querySelector('section[id="yours"]')?.textContent).toContain('import Part3dChart from "component:3d-chart";');
    // the kit's own drawing, not a picture of it
    expect(container.querySelectorAll(".pa-button").length).toBeGreaterThan(5);
    expect(container.querySelectorAll(".pa-tab").length).toBeGreaterThan(5);
  }, 120_000);
});
