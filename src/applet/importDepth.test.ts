// Two levels of component imports (T-721 Phase 3, audit 2.4 #4): an applet imports a component, which imports another.
// Read through the app's own vault client from a hub faked at the network; compiled with the app's transpiler and run
// through one require, as the frame's loader does (code.ts modulePage: one import table, one require).
import { afterEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as jsxRuntime from "react/jsx-runtime";
import { componentNote, fakeHub } from "./fakeHub.testlib";
import { readImports, IMPORT_DEPTH } from "./resolveImports";
import { compositeHash } from "./imports";
import { forgetComponents } from "./useComponents";
import { transpile } from "./code";
import { dropAllKept } from "../vault/readCache";

import { listVaults } from "../vault/store";

afterEach(() => { for (const v of listVaults()) forgetComponents(v.key); vi.unstubAllGlobals(); dropAllKept(); localStorage.clear(); });

const HOST = `import Card from "component:card";\nexport default function App() { return <main><Card /></main>; }`;
const CARD = `import Badge from "component:badge";\nexport default function Card() { return <section>card <Badge /></section>; }`;
const BADGE = (word: string) => `export default function Badge() { return <b>${word}</b>; }`;

/** Run an applet's module and what it imports, as the frame's loader does: one table, one require. */
async function run(source: string, imports: { id: string; source: string }[]): Promise<string> {
  const compiled = new Map<string, string>();
  for (const i of imports) { const c = await transpile(i.source, "tsx"); if (!c.ok) throw new Error(c.error); compiled.set(`component:${i.id}`, c.js); }
  const host = await transpile(source, "tsx");
  if (!host.ok) throw new Error(host.error);
  const done = new Map<string, Record<string, unknown>>();
  const req = (name: string): unknown => {
    if (name === "react") return React;
    if (name === "react/jsx-runtime") return jsxRuntime;
    const js = compiled.get(name);
    if (!js) throw new Error(`no ${name}`);
    if (!done.has(name)) { const m = { exports: {} as Record<string, unknown> }; done.set(name, m.exports); new Function("require", "module", "exports", js)(req, m, m.exports); done.set(name, m.exports); }
    return done.get(name);
  };
  const m = { exports: {} as Record<string, unknown> };
  new Function("require", "module", "exports", host.js)(req, m, m.exports);
  return renderToStaticMarkup(React.createElement(m.exports.default as React.FC));
}

describe("component imports, two levels deep", { timeout: 20_000 }, () => {
  it("an applet imports a component that imports another: both are read, and it runs", async () => {
    const { recs } = fakeHub({ home: [componentNote("card", CARD), componentNote("badge", BADGE("new"))] });
    const r = await readImports(recs.home, HOST);
    expect(r.ok ? r.imports.map((i) => i.id) : r.error).toEqual(["card", "badge"]);
    if (!r.ok) return;
    expect(await run(HOST, r.imports)).toBe("<main><section>card <b>new</b></section></main>");
  });

  it("changing the component at the second level changes the applet's composite hash, so it asks again", async () => {
    const notes = [componentNote("card", CARD), componentNote("badge", BADGE("new"))];
    const { recs } = fakeHub({ home: notes });
    const before = await readImports(recs.home, HOST);
    if (!before.ok) throw new Error(before.error);
    notes[1] = componentNote("badge", BADGE("changed"));
    forgetComponents(recs.home.key); dropAllKept();
    const after = await readImports(recs.home, HOST);
    if (!after.ok) throw new Error(after.error);
    expect(await compositeHash("tsx", HOST, after.imports)).not.toBe(await compositeHash("tsx", HOST, before.imports));
  });

  it("a cycle is refused, saying who imports whom", async () => {
    const { recs } = fakeHub({ home: [componentNote("card", CARD), componentNote("badge", `import Card from "component:card";\nexport default function Badge() { return <Card />; }`)] });
    const r = await readImports(recs.home, HOST);
    expect(r.ok ? "ran" : r.error).toBe("«card» imports «badge» imports «card»: an import can't come back round");
  });

  it("a component that imports itself is a cycle too", async () => {
    const { recs } = fakeHub({ home: [componentNote("card", `import Me from "component:card";\nexport default function Card() { return <Me />; }`)] });
    const r = await readImports(recs.home, HOST);
    expect(r.ok ? "ran" : r.error).toMatch(/«card» imports «card»: an import can't come back round/);
  });

  it(`a third level is refused: imports go ${IMPORT_DEPTH} deep at most`, async () => {
    const { recs } = fakeHub({ home: [componentNote("card", CARD), componentNote("badge", `import Dot from "component:dot";\nexport default function Badge() { return <Dot />; }`), componentNote("dot", BADGE("."))] });
    const r = await readImports(recs.home, HOST);
    expect(r.ok ? "ran" : r.error).toBe("«badge» imports components itself, and imports go 2 levels deep at most (card › badge › dot)");
  });

  it("a component imported twice (by the applet and through another) is in the table once", async () => {
    const both = `import Card from "component:card";\nimport Badge from "component:badge";\nexport default function App() { return <main><Card /><Badge /></main>; }`;
    const { recs } = fakeHub({ home: [componentNote("card", CARD), componentNote("badge", BADGE("one"))] });
    const r = await readImports(recs.home, both);
    expect(r.ok ? r.imports.map((i) => i.id) : r.error).toEqual(["card", "badge"]);
  });

  it("a second-level import that isn't there says so", async () => {
    const { recs } = fakeHub({ home: [componentNote("card", CARD)] });
    const r = await readImports(recs.home, HOST);
    expect(r.ok ? "ran" : r.error).toBe("«card» imports «badge», and there is no component by that id here or brought in");
  });
});
