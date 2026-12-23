import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { withoutComments } from "../kit/conformance";
import { checkAppletRecord, requiresOf, takenApart, type AppletRecordInput } from "./check";
import { usesNote, usesYaml } from "./code";
import { filesOf, importsOf, scanImports } from "./imports";
import { PART_NAMES } from "./kits/modules";

const VALID: AppletRecordInput = {
  path: "Applets/Demo",
  extension: "tsx",
  tags: ["applet"],
  fields: {
    applet: {
      contract: 2,
      id: "demo",
      name: "Demo",
      access: [{ vault: "here", allow: [{ path: "Notes/", verbs: ["read"] }] }],
    },
  },
  body: `import { Page, Empty } from "parachute";\nexport default function Demo() { return <Page title="Demo"><Empty>Nothing yet.</Empty></Page>; }\n`,
};

describe("checkAppletRecord", () => {
  it("accepts a valid minimal applet and the shipped starter template", async () => {
    const res = await checkAppletRecord(VALID);
    expect(res.ok).toBe(true);
    expect(res.errors).toEqual([]);
    expect(res.conformance).toEqual([]);

    for (const name of ["starter", "capture", "vault", "parts"]) {
      const meta = JSON.parse(readFileSync(join(process.cwd(), "applets", `${name}.json`), "utf8")) as Omit<AppletRecordInput, "body">;
      expect(meta.types, name).toEqual(["parachute/applet"]);
      expect(typeof meta.fields.slug, name).toBe("string");
      expect(meta.fields, name).not.toHaveProperty("applet");
      expect(meta.tags, name).toBeUndefined();
    }
    const starterMeta = JSON.parse(readFileSync(join(process.cwd(), "applets", "starter.json"), "utf8")) as Omit<AppletRecordInput, "body">;
    const starter: AppletRecordInput = { ...starterMeta, body: readFileSync(join(process.cwd(), "applets", "starter.tsx"), "utf8") };
    const starterRes = await checkAppletRecord(starter);
    expect(starterRes.ok).toBe(true);
    expect(starterRes.errors).toEqual([]);
    expect(starterRes.warnings).toEqual([]);
    expect(starterRes.conformance).toEqual([]);
  });

  it("validates the Schema 34 worked examples in docs/WRITE-AN-APPLET.md and rejects wrong Schema 34 field names", async () => {
    const guide = readFileSync(join(process.cwd(), "docs", "WRITE-AN-APPLET.md"), "utf8");
    const worked = guide.slice(guide.indexOf("## A worked example"), guide.indexOf("## A home applet"));
    const home = guide.slice(guide.indexOf("## A home applet"), guide.indexOf("## An applet for an area"));
    for (const [label, sec] of [["worked example", worked], ["home applet", home]] as const) {
      const rec = JSON.parse(sec.match(/```json\n([\s\S]*?)\n```/)![1]) as AppletRecordInput;
      const laidOut = sec.match(/```tsx\n([\s\S]*?)```/)![1];
      expect(rec.types, label).toEqual(["parachute/applet"]);
      expect(rec.fields, label).not.toHaveProperty("applet");
      expect(typeof rec.fields.slug, label).toBe("string");
      expect(rec.body, label).toBe(laidOut);
      const res = await checkAppletRecord(rec);
      expect(res.ok, `${label}: ${res.errors.join("; ")}`).toBe(true);
      expect(res.errors, label).toEqual([]);
    }
    // Using legacy `id` instead of `slug` on a parachute/applet record is caught
    const badSlug = await checkAppletRecord({
      path: "Parachute/Applets/Bad",
      extension: "tsx",
      types: ["parachute/applet"],
      fields: { contract: 2, id: "bad", name: "Bad" },
      body: VALID.body,
    });
    expect(badSlug.ok).toBe(false);
  });

  it("reads a 0.9.0–0.9.1 hub's legacy `types: [\"applet\"]` record as the app does (among its tags)", async () => {
    const { tags: _t, ...rest } = VALID;
    const res = await checkAppletRecord({ ...rest, types: ["applet"] });
    expect(res.errors).toEqual([]);
    expect(res.ok).toBe(true);
  });

  it("rejects npm / relative imports that the sealed frame does not provide", async () => {
    const bad: AppletRecordInput = {
      ...VALID,
      body: `import { BrowserRouter } from "react-router";\nimport { VaultClient } from "@openparachute/surface-client";\nimport { helper } from "./helper";\nexport default function Demo() { return <BrowserRouter>{String(VaultClient)}{helper()}</BrowserRouter>; }\n`,
    };
    const res = await checkAppletRecord(bad);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.includes('"react-router"'))).toBe(true);
    expect(res.errors.some((e) => e.includes('"@openparachute/surface-client"'))).toBe(true);
    expect(res.errors.some((e) => e.includes('"./helper"'))).toBe(true);
  });

  it("allows valid component:<id> imports and rejects invalid ones", async () => {
    const good = await checkAppletRecord({
      ...VALID,
      body: `import CardItem from "component:card-item";\nexport default function Demo() { return <CardItem />; }\n`,
    });
    expect(good.ok).toBe(true);

    const bad = await checkAppletRecord({
      ...VALID,
      body: `import Bad from "component:Not Valid!";\nexport default function Demo() { return <Bad />; }\n`,
    });
    expect(bad.ok).toBe(false);
    expect(bad.errors.some((e) => e.includes("invalid component import"))).toBe(true);
  });

  it("refuses component imports the compiler drops but the frame still reads from the source", async () => {
    const unused = await checkAppletRecord({ ...VALID, body: `import Bad from "component:Not_Valid";\nexport default function Demo() { return <div />; }\n` });
    expect(unused.errors.some((e) => e.includes("invalid component import"))).toBe(true);

    const nine = Array.from({ length: 9 }, (_, i) => `import C${i} from "component:c${i}";`).join("\n");
    const tooMany = await checkAppletRecord({ ...VALID, body: `${nine}\nexport default function Demo() { return <div />; }\n` });
    expect(tooMany.errors.some((e) => e.includes("imports 9 components"))).toBe(true);

    const typeOnly = await checkAppletRecord({ ...VALID, body: `import type X from "component:foo";\nexport default function Demo(): X | null { return null; }\n` });
    expect(typeOnly.imports).not.toContain("component:foo");
    expect(typeOnly.ok).toBe(true);

    // a require the frame's importsOf doesn't list: the frame never loads that component
    const required = await checkAppletRecord({ ...VALID, body: `const C = require("component:foo");\nexport default function Demo() { return <C />; }\n` });
    expect(required.errors.some((e) => e.includes("required but not imported"))).toBe(true);
  });

  it("catches missing default exports, syntax errors, shadowed imports and invalid manifests", async () => {
    const noDefault = await checkAppletRecord({ ...VALID, body: `export function NamedOnly() { return <div />; }\n` });
    expect(noDefault.ok).toBe(false);
    expect(noDefault.errors.some((e) => e.includes("no default export"))).toBe(true);

    const badSyntax = await checkAppletRecord({ ...VALID, body: `export default function Broken( { return <div />; }` });
    expect(badSyntax.ok).toBe(false);
    expect(badSyntax.errors.some((e) => e.includes("does not compile"))).toBe(true);

    const shadowed = await checkAppletRecord({ ...VALID, body: `import { shown } from "parachute";\nconst shown = true;\nexport default function Demo() { return <div />; }\n` });
    expect(shadowed.ok).toBe(false);
    expect(shadowed.errors.some((e) => e.includes('shadows an imported name'))).toBe(true);

    const badManifest = await checkAppletRecord({ ...VALID, fields: { applet: { contract: 2, id: "BAD ID", name: "x" } } });
    expect(badManifest.ok).toBe(false);
    expect(badManifest.errors.some((e) => e.includes("kebab-case"))).toBe(true);
  });

  it("warns when a part requires a higher app level than fields.needs", async () => {
    const res = await checkAppletRecord({
      ...VALID,
      body: `import { Page, Drawer } from "parachute";\nexport default function Demo() { return <Page title="Demo"><Drawer open={false} onClose={() => {}} /></Page>; }\n`,
    });
    expect(res.ok).toBe(true);
    expect(res.warnings.some((w) => w.includes('"Drawer"') && w.includes("level 4"))).toBe(true);
  });

  it("warns for a newer member of an older call (when.until is level 24, when is level 1): an older app has no such function", async () => {
    const body = (call: string) => `import { Page, when as w } from "parachute";\nexport default function Demo({ due }) { return <Page title={${call}} />; }\n`;
    const at = async (call: string, needs?: number) => (await checkAppletRecord({ ...VALID, fields: { ...VALID.fields, ...(needs ? { needs } : {}) }, body: body(call) })).warnings;
    expect((await at("w.until(due)", 23)).some((x) => x.startsWith('"when.until" requires app level 24 (record needs 23): add "needs": 24 in fields'))).toBe(true);
    // taken apart or by its name in brackets, the same
    expect((await at("(() => { const { until } = w; return until(due); })()")).some((x) => x.includes('"when.until"'))).toBe(true);
    expect((await at('w["month"](due)')).some((x) => x.includes('"when.month"'))).toBe(true);
    // one it falls back from runs on an older app
    expect(await at("w.until?.(due) ?? w.short(due)", 23)).toEqual([]);
    expect(await at("(w.until ?? w.short)(due)", 23)).toEqual([]);
    expect((await at('w?.["until"](due)')).some((x) => x.includes('"when.until"'))).toBe(true);
    expect(await at("(() => { const { until = w.short } = w; return until(due); })()")).toEqual([]);
    expect(await at("(() => { const { until } = w.parse; return 1; })()")).toEqual([]);
    expect((await at("(() => { const { until: u } = w; return u(due); })()")).some((x) => x.includes('"when.until"'))).toBe(true);
    expect((await at("(() => { const { \"until\": u } = w; return u(due); })()")).some((x) => x.includes('"when.until"'))).toBe(true);
    expect(await at("(() => { const { \"until\": u = w.short } = w; return u(due); })()")).toEqual([]);
    expect(await at("(() => { const { x: [a, until] } = w as any; return until; })()")).toEqual([]);
    expect(await at("(() => { const { until: { length } = {} } = w as any; return length; })()")).toEqual([]);
    expect(await at("(() => { const { short }: { short: any; until?: any } = w as any; return short(due); })()")).toEqual([]);
    expect((await at("(() => { const { a: { until } = w } = {} as any; return until(due); })()")).some((x) => x.includes('"when.until"'))).toBe(true);
    expect(await at("(() => { const { until: [a, [b]] = [] } = w as any; return a + b; })()")).toEqual([]);
    expect(await at("(() => { const { short }: { a: any } | { until: any } = w as any; return short(due); })()")).toEqual([]);
    for (const notTaken of ["const v: { until?: any } = w as any; return v;", "const Row = ({ until }: any, f = w) => until; return Row;", "class A { f: { until: any } = w as any } return A;"])
      expect(await at(`(() => { ${notTaken} })()`), notTaken).toEqual([]);
    for (const notTaken of ["const row = due ? { until: 1 } : {}\n let v = w\n return row;", "const use = (o: any) => o; return use({ fmt(x: any, v: { until: any } = w) { return x + v; } });"])
      expect(await at(`(() => { ${notTaken} })()`), notTaken).toEqual([]);
    for (const taken of ["const { until }: { a: any; b: any } | undefined = w as any; return until(due);", "const { until }: Partial<{ a: any; until: any }> = w as any; return until(due);",
      "const { re = /\"/, until } = w as any; return until(due);", "return `${(() => { const { until } = w as any; return until(due); })()}`;",
      "const s = `${\"{\"}x`; const { until } = w as any; return s + until(due);", "return (<div><b x={1} /><i r={(({ until } = w as any) => until(due))()} /></div>) as any;",
      "return (<p>It's {(({ until } = w as any) => until(due))()}</p>) as any;", "const { a = `it's`, until } = w as any; return until(due);", "const k = \"a\"; const { [k]: { until } = w } = {} as any; return until(due);"])
      expect((await at(`(() => { ${taken} })()`)).some((x) => x.includes('"when.until"')), taken).toBe(true);
    for (const taken of ["const { a = \"{\", until } = w as any; return until(due);", "const { sep = \"}\", until } = w as any; return until(due);", "const { until }:\n | any\n | {} = w; return until(due);"])
      expect((await at(`(() => { ${taken} })()`)).some((x) => x.includes('"when.until"')), taken).toBe(true);
    expect(await at("(() => { const until = 1\n const label = `${until}: ${due}`\n const s = w\n return label + s; })()")).toEqual([]);
    for (const before of ["a = Math.max(1, 2), ", "a = [], ", "[\"x\" + 1]: v, ", "a = f({ x: 1 }), ", "[`k${1}`]: v, ", "fmt: { short }, ", "a = {}, ", "a = Math.max(f(1), 2), "])
      expect((await at(`(() => { const { ${before}until } = w as any; return until(due); })()`)).some((x) => x.includes('"when.until"'))).toBe(true);
    expect(await at("(() => { const { \"until-x\": u } = w as any; return u(due); })()")).toEqual([]);
    expect((await at("(() => { const { until } = w ?? {}\n return until(due) })()")).some((x) => x.includes('"when.until"'))).toBe(true);
    expect(await at("(() => { const { until: u = w.short } = w; return u(due); })()")).toEqual([]);
    expect(await at("(() => { const { short: until } = w; return until(due); })()")).toEqual([]);
    expect(await at('w["until"]?.(due) ?? w.short(due)', 23)).toEqual([]);
    expect(await at("w.until?. (due) ?? w.short(due)", 23)).toEqual([]);
    // a member of something else taken apart; a type on the pattern; an optional chain that still calls it
    expect(await at("(() => { const { until } = w?.parse; return 1; })()")).toEqual([]);
    expect(await at("(() => { const { until } = w\n.parse; return 1; })()")).toEqual([]);
    expect((await at("(() => { const { until }: { until: (t: unknown) => string } = w; return until(due); })()")).some((x) => x.includes('"when.until"'))).toBe(true);
    expect((await at('w["until"]?.bind(w)(due)')).some((x) => x.includes('"when.until"'))).toBe(true);
    expect((await at("w?.duration(due)")).some((x) => x.includes('"when.duration"'))).toBe(true);
    expect(await at("w.until(due)", 24)).toEqual([]);
    expect(await at("w.short(due)")).toEqual([]);
  });

  it("warns for when.stamp() with nothing given below level 25 (it is now from 25; an older app answers \"\"), not for a moment given", async () => {
    const body = (call: string) => `import { Page, when } from "parachute";\nexport default function Demo({ due }) { return <Page title={${call}} />; }\n`;
    const at = async (call: string, needs?: number) => (await checkAppletRecord({ ...VALID, fields: { ...VALID.fields, ...(needs ? { needs } : {}) }, body: body(call) })).warnings;
    expect((await at("when.stamp()", 24)).some((x) => x.startsWith('"when.stamp()" with nothing given is now from app level 25 (record needs 24'))).toBe(true);
    expect((await at("when.stamp( )")).some((x) => x.includes('"when.stamp()"'))).toBe(true);
    expect(await at("when.stamp(due)", 24)).toEqual([]);
    expect((await at('when["stamp"]()', 24)).some((x) => x.includes('"when.stamp()"'))).toBe(true);
    expect((await at("(() => { const { stamp } = when; return stamp(); })()", 24)).some((x) => x.includes('"when.stamp()"'))).toBe(true);
    expect((await at("(() => { const { stamp: s } = when; return s(); })()", 24)).some((x) => x.includes('"when.stamp()"'))).toBe(true);
    expect(await at("(() => { const { stamp } = when; return stamp(due); })()", 24)).toEqual([]);
    expect((await at("(() => { const { stamp: a } = when; const { stamp: b } = when; return a(due) + b(); })()", 24)).some((x) => x.includes('"when.stamp()"'))).toBe(true);
    expect((await at("(() => { const { \"stamp\": s } = when; return s(); })()", 24)).some((x) => x.includes('"when.stamp()"'))).toBe(true);
    expect((await at("(() => { const { stamps: s } = when; const stamp = () => 1; return stamp() + s; })()", 24)).some((x) => x.includes('"when.stamp()"'))).toBe(false);
    expect((await at("(() => { const { \"stamp-x\": s } = when as any; const stamp = () => 1; return stamp() + s(); })()", 24)).some((x) => x.includes('"when.stamp()"'))).toBe(false);
    // (a default doesn't help: every app has stamp, only a bare call of it is new)
    expect((await at("(() => { const { stamp = () => \"\" } = when; return stamp(); })()", 24)).some((x) => x.includes('"when.stamp()"'))).toBe(true);
    expect((await at("(() => { const { stamp } = when.fmt; return stamp(); })()", 24)).some((x) => x.includes('"when.stamp()"'))).toBe(false);
    expect((await at("(() => { const { stamp: s }: { stamp: () => string } = when; return s(); })()", 24)).some((x) => x.includes('"when.stamp()"'))).toBe(true);
    for (const further of ["{ length }", "[first]"])
      expect((await at(`(() => { const { stamp: ${further} } = when as any; const stamp = () => 1; return stamp(); })()`, 24)).some((x) => x.includes('"when.stamp()"'))).toBe(false);
    // a broken or odd record (braces and calls never closed, many small patterns, a long run of spaces) is scanned
    // as fast as a plain one
    // (templates in templates to any depth are read without running out of stack)
    expect(withoutComments("`${".repeat(100_000), false).length).toBe(300_000);
    // (through the whole check once)
    const t1 = Date.now();
    expect(await at(`(${JSON.stringify("({a,".repeat(25_000) + ") = when".repeat(10_000))}).length`, 24)).toEqual([]);
    expect(Date.now() - t1).toBeLessThan(3000);
    for (const odd of ["x\\': {} = when ".repeat(13_000), ") = when".repeat(25_000), "({a,".repeat(50_000), "{stamp}: {a} = when\n".repeat(20_000), "{stamp}:" + " ".repeat(80_000) + "x = when", "{".repeat(100_000) + "} = when", "} = when ".repeat(30_000)]) {
      const t0 = Date.now();
      takenApart(withoutComments(odd, false), "when");
      expect(Date.now() - t0, odd.slice(0, 12)).toBeLessThan(500);
    }
    for (const pattern of ["{ a = Math.max(1, 2), stamp }", "{ stamp = () => { return \"\"; } }", "{ stamp, x: { y } }"])
      expect((await at(`(() => { const ${pattern} = when as any; return stamp(); })()`, 24)).some((x) => x.includes('"when.stamp()"'))).toBe(true);
    expect(await at("when.stamp()", 25)).toEqual([]);
  });

  it("an applet that imports yaml, itself or in a file of its own, needs level 16: an older app has no yaml", async () => {
    const body = `import { parse } from "yaml";\nexport default function Demo() { return <pre>{JSON.stringify(parse("a: 1"))}</pre>; }\n`;
    const bare = await checkAppletRecord({ ...VALID, body });
    expect(bare.errors.some((e) => e.includes("imports yaml") && e.includes('"needs": 16'))).toBe(true);
    expect((await checkAppletRecord({ ...VALID, fields: { ...VALID.fields, needs: 16 }, body })).errors).toEqual([]);
    const main = `import { read } from "./read";\nexport default function Demo() { return <pre>{read()}</pre>; }\n`;
    const files = [{ name: "read", extension: "tsx", body: `import { parse } from "yaml";\nexport const read = () => JSON.stringify(parse("a: 1"));\n` }];
    const inFile = await checkAppletRecord({ ...VALID, fields: { ...VALID.fields, needs: 13 }, body: main, files } as AppletRecordInput);
    expect(inFile.errors.some((e) => e.includes("imports yaml"))).toBe(true);
    expect((await checkAppletRecord({ ...VALID, fields: { ...VALID.fields, needs: 16 }, body: main, files } as AppletRecordInput)).errors).toEqual([]);
  });

  it("an http service with methods or notify needs level 17: an older app refuses the key and with it every service", async () => {
    const door = (x: Record<string, unknown>) => ({ id: "door", kind: "http", url: "https://door.example/msg/v1/", auth: "nip98", ...x });
    for (const svc of [door({ notify: {} }), door({ methods: ["GET"] })]) {
      const bare = await checkAppletRecord({ ...VALID, fields: { ...VALID.fields, services: [svc] } });
      expect(bare.errors.some((e) => e.includes("level 17") && e.includes('"needs": 17')), JSON.stringify(bare.errors)).toBe(true);
      expect((await checkAppletRecord({ ...VALID, fields: { ...VALID.fields, needs: 17, services: [svc] } })).errors).toEqual([]);
    }
    // without them, no level asked
    expect((await checkAppletRecord({ ...VALID, fields: { ...VALID.fields, services: [door({})] } })).errors).toEqual([]);
  });

  it("an http service that signs in with OAuth needs level 26: an older app refuses that auth and with it every service", async () => {
    const services = [{ id: "chat", kind: "http", url: "https://matrix.example/_matrix/client/v3/", auth: "oauth2", oauth: { issuer: "https://matrix.example", scope: ["read"] } }];
    const bare = await checkAppletRecord({ ...VALID, fields: { ...VALID.fields, needs: 25, services } });
    expect(bare.errors.some((e) => e.includes("level 26") && e.includes('"needs": 26')), JSON.stringify(bare.errors)).toBe(true);
    expect((await checkAppletRecord({ ...VALID, fields: { ...VALID.fields, needs: 26, services } })).errors).toEqual([]);
  });

  it("a relay service with room admin (9000, 9002, 9007) needs level 20: an older app refuses those kinds and with them every service", async () => {
    const relay = (publish: number[]) => ({ id: "buzz", kind: "nostr-relay", url: "wss://relay.example", publish });
    for (const publish of [[9, 9007], [9, 9000], [9002]]) {
      const bare = await checkAppletRecord({ ...VALID, fields: { ...VALID.fields, needs: 19, services: [relay(publish)] } });
      expect(bare.errors.some((e) => e.includes("level 20") && e.includes('"needs": 20')), JSON.stringify(bare.errors)).toBe(true);
      expect((await checkAppletRecord({ ...VALID, fields: { ...VALID.fields, needs: 20, services: [relay(publish)] } })).errors).toEqual([]);
    }
    expect((await checkAppletRecord({ ...VALID, fields: { ...VALID.fields, services: [relay([9, 7, 5])] } })).errors).toEqual([]);
  });
});

describe("checkAppletRecord reads code the way the frame runs it", () => {
  it("accepts a default export written as `export default App;` (sucrase emits `exports. default`)", async () => {
    for (const body of [`const App = () => <div />;\nexport default App;\n`, `function A() { return <div />; }\nexport { A as default };\n`]) {
      const res = await checkAppletRecord({ ...VALID, body });
      expect(res.errors, body).toEqual([]);
    }
  });

  it("refuses a package reached through a re-export or an import with no space, as the frame's loader would", async () => {
    for (const body of [`export * from "lodash";\nexport default function A() { return <div />; }\n`, `import{ chunk } from "lodash";\nexport default function A() { return <div>{String(chunk)}</div>; }\n`]) {
      const res = await checkAppletRecord({ ...VALID, body });
      expect(res.errors.some((e) => e.includes('"lodash"')), body).toBe(true);
    }
  });

  it("reports the fields the app would leave out (services, signals), not only the manifest", async () => {
    const res = await checkAppletRecord({ ...VALID, fields: { ...VALID.fields, services: "nope", signals: 5 } });
    expect(res.errors.some((e) => e.startsWith("fields.services"))).toBe(true);
    expect(res.errors.some((e) => e.startsWith("fields.signals"))).toBe(true);
  });

  it("sees a `??` fallback behind an alias with $ in it, and says a too-new needs once", async () => {
    const aliased = await checkAppletRecord({ ...VALID, body: `import { Page, Drawer as $D } from "parachute";\nconst X = $D ?? null;\nexport default function Demo() { return <Page title="Demo">{String(X)}</Page>; }\n` });
    expect(aliased.warnings).toEqual([]);
    const newer = await checkAppletRecord({ ...VALID, fields: { ...VALID.fields, needs: 99 } });
    expect(newer.errors).toHaveLength(1);
    expect(newer.warnings).toEqual([]);
  });
});

describe("checkAppletRecord, second review", () => {
  it("refuses a manifest the app would list but never run (a misspelled key, a newer contract)", async () => {
    const applet = (VALID.fields.applet as Record<string, unknown>);
    const { access, ...rest } = applet;
    for (const bad of [{ ...rest, acess: access }, { ...applet, contract: 3 }]) {
      const res = await checkAppletRecord({ ...VALID, fields: { applet: bad } });
      expect(res.ok, JSON.stringify(bad)).toBe(false);
    }
  });

  it("reads no import from require(...) written in a comment or a string", async () => {
    const res = await checkAppletRecord({ ...VALID, body: `// see require("lodash") for details\nconst hint = "require('fs')";\nexport default function A() { return <div>{hint}</div>; }\n` });
    expect(res.errors).toEqual([]);
  });

  it("scans pathological import and comment inputs in linear time (well under 50ms)", async () => {
    // Warm up sucrase lazy import before timing checkAppletRecord
    await checkAppletRecord(VALID);

    const payloads = [
      "import a\n".repeat(10_000),
      "import {".repeat(10_000),
      "import " + "a ".repeat(20_000),
      "import " + " ".repeat(40_000) + 'from "parachute"',
      "/* x ".repeat(10_000),
      "a /*".repeat(20_000) + 'from "component:x"',
      "from" + " ".repeat(40_000) + '"component:foo"',
      "require(" + " ".repeat(40_000) + '"lodash")',
    ];

    // the best of three runs, so a busy machine's pause (a GC, another worker) isn't read as the scan's own time
    for (const bad of payloads) {
      let elapsed = Infinity;
      for (let run = 0; run < 3; run++) {
        const t0 = performance.now();
        scanImports(bad);
        importsOf(bad);
        filesOf(bad);
        requiresOf(bad);
        usesNote(bad);
        usesYaml(bad);
        elapsed = Math.min(elapsed, performance.now() - t0);
      }
      expect(elapsed, `scanner took ${elapsed.toFixed(1)}ms on ${bad.slice(0, 24)}`).toBeLessThan(50);
    }

    // End to end, through the transpiler too, on lines of `import ` with no `;` or `from` (quadratic before: >1.5s at
    // 8,000 lines, so about 6s at 16,000), and on a module with no default export whose string repeats the start of
    // sucrase's re-export (`hasDefault`, quadratic before: about 2s at this size). A loose bound, so a slow runner passes.
    for (const body of ["import a\n".repeat(16_000), `export const x = "${"_createNamedExportFrom(".repeat(8_000)}";\n`]) {
      const t0 = performance.now();
      const res = await checkAppletRecord({ ...VALID, body });
      const elapsed = performance.now() - t0;
      expect(res.ok).toBe(false);
      expect(elapsed, `checkAppletRecord took ${elapsed.toFixed(1)}ms on ${body.slice(0, 24)}`).toBeLessThan(500);
    }
  });

  it("reads every import after a lone backtick, and no 'import' in a paragraph's text", () => {
    // a regex literal's backtick never closes: the imports after it are still read
    const ticked = `import X from "a";\nconst r = /\x60/g;\nimport Y from "component:late";\n`;
    expect(importsOf(ticked)).toEqual(["late"]);
    expect(scanImports(ticked).map((i) => i.source)).toEqual(["a", "component:late"]);
    // a file saved with a byte-order mark still starts with its import
    expect(usesNote("\uFEFFimport { Note } from 'parachute';")).toBe(true);
    // nor after a `/*` that never closes (a regex's)
    expect(importsOf(`const glob = /[/*]/;\nimport Card from "component:card";\n`)).toEqual(["card"]);
    // prose is not an import statement
    expect(scanImports(`export default () => <p>We import notes from 'Inbox' daily</p>;`)).toEqual([]);
    expect(scanImports(`import { Page } from "parachute"; import Card from "component:card"\n  import * as P from "parachute"`).map((i) => i.clause))
      .toEqual(["{ Page }", "Card", "* as P"]);
  });

  it("sees a part imported beside a default import or through a namespace", async () => {
    const fallback = await checkAppletRecord({ ...VALID, body: `import * as P from "parachute";\nconst D = P.Drawer ?? P.Page;\nexport default function A() { return <D title="x" />; }\n` });
    expect(fallback.warnings).toEqual([]);
    for (const body of [`import Kit, * as P from "parachute";\nexport default function A() { return <P.Drawer open={false} onClose={() => {}}>{String(Kit)}</P.Drawer>; }\n`, `import Kit, { Drawer } from "parachute";\nexport default function A() { return <Drawer open={false} onClose={() => {}}>{String(Kit)}</Drawer>; }\n`,
      `import * as P from "parachute";\nexport default function A() { return <P.Drawer open={false} onClose={() => {}} />; }\n`]) {
      const res = await checkAppletRecord({ ...VALID, body });
      expect(res.warnings.some((w) => w.includes('"Drawer"')), body).toBe(true);
    }
  });
});

describe("applets/parachute.d.ts", () => {
  it("declares every kit part in PART_NAMES", () => {
    const dts = readFileSync(join(process.cwd(), "applets", "parachute.d.ts"), "utf8");
    for (const part of PART_NAMES) {
      expect(dts, `applets/parachute.d.ts is missing "${part}"`).toMatch(new RegExp(`export\\s+(?:function|const)\\s+${part}\\b`));
    }
  });

  it("types the starter as written: an editor shows no errors on the file people copy", () => {
    const root = process.cwd();
    // and the folder door's words as WRITE-AN-APPLET.md gives them: an applet using them shows no error either
    const dir = mkdtempSync(join(tmpdir(), "dts-"));
    const probe = join(dir, "words.tsx");
    writeFileSync(probe, `import { vault, when } from "parachute";
export async function words() {
  const rows = await vault.queryRecords({ pathPrefix: "Books/", orderBy: "rating", sort: "desc", offset: 50, fields: { rating: { gte: 4, lte: 5 }, genre: "sf", done: true }, includeLinks: true });
  const one = await vault.getRecord(rows[0]!.id, { includeLinks: true });
  const tags = await vault.listTags();
  const books = await vault.queryRecords({ type: "Book" }), either = await vault.queryRecords({ pathPrefix: "Books/", type: ["Book", "Film"], tag: "loved" });
  const created = vault.createRecords ? await vault.createRecords([{ path: "Books/A", body: "", types: ["book"], fields: { rating: 5, highlights: [{ quote: "hi", page: 1, checked: false }] } }]) : [];
  const updated = vault.updateRecords ? await vault.updateRecords([{ id: created[0]!.id, if_updated_at: created[0]!.updatedAt ?? "", fields: { rating: 4 } }]) : [];
  const total = vault.aggregate ? await vault.aggregate({ pathPrefix: "Books/", op: "count" }) : { value: 0 };
  const grouped = vault.aggregate ? await vault.aggregate({ pathPrefix: "Books/", op: "count", groupBy: "status" }) : [];
  const linked = vault.link ? await vault.link(created[0]!.id, rows[0]!.id, "references") : null;
  const unlinked = vault.unlink ? await vault.unlink(created[0]!.id, rows[0]!.id) : null;
  const todayKey: string = when.ymd();
  const dateKey: string = when.ymd(new Date());
  return [one?.links?.[0]?.targetNote?.path, one?.links?.[0]?.fields, tags[0]?.count, updated[0]?.id, books[0]?.path, either.length, total.value, grouped[0]?.group, linked?.id, unlinked?.id, todayKey, dateKey];
}
`);
    const files = [join(root, "applets", "parachute.d.ts"), join(root, "applets", "starter.tsx"), probe];
    const program = ts.createProgram(files, {
      strict: true, noEmit: true, skipLibCheck: true, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, lib: ["lib.es2022.d.ts", "lib.dom.d.ts"],
      types: [], typeRoots: [join(root, "node_modules", "@types")],
    });
    const said = ts.getPreEmitDiagnostics(program).map((d) => `${d.file?.fileName.replace(root, "") ?? ""}: ${ts.flattenDiagnosticMessageText(d.messageText, "\n")}`);
    rmSync(dir, { recursive: true, force: true });
    expect(said).toEqual([]);
  }, 30_000);
});
