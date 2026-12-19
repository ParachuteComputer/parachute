// What is made from the catalogue (catalogue.ts): the Parts applet (applets/parts.tsx) and the reference page
// (docs/PARTS.md). Node only (it reads the kit's types with TypeScript): scripts/catalogue.ts writes the files,
// catalogue.test.tsx holds them to what this gives. Nothing here is written by hand twice: a part's props are read from
// applets/parachute.d.ts, its level from PART_LEVEL, its words and example from the catalogue.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { PART_LEVEL } from "../applet/kits/partLevel.ts";
import { ARCHETYPES, CATALOGUE, GROUPS, LAYOUT, type Archetype, type Entry } from "./catalogue.ts";

const ROOT = join(import.meta.dirname, "..", "..");
export const APPLET_PATH = "applets/parts.tsx";
export const DOCS_PATH = "docs/PARTS.md";
export const GUIDE_PATH = "docs/WRITE-AN-APPLET.md";
/** How the parts make a screen: the layout classes, the type roles and the archetypes' skeletons (Kit v2.5). Apart from
 *  docs/PARTS.md, which has to fit the docs site's one result. */
export const SCREENS_PATH = "docs/SCREENS.md";
/** The marks the guide's parts table sits between: everything between them is made from the catalogue. */
export const GUIDE_START = "<!-- parts table: made from src/kit/catalogue.ts by `npm run catalogue`; don't edit between the marks -->";
export const GUIDE_END = "<!-- /parts table -->";

export type Prop = { name: string; type: string; optional: boolean; doc?: string };
export type Shape = { kind: "component" | "function" | "object"; signature?: string; props: Prop[]; doc?: string; more?: string;
  /** a call's parameters as the guide names them: \`text\`, \`opts?\`, or an object's own keys (\`{ error? }\`) */
  params?: string[] };

/** One part's props across its declared forms: a prop optional when a form lacks it or marks it so, its types each once
 *  (a form's `note?: undefined`, which says the prop is absent, adds none). */
function mergeForms(a: Prop[], b: Prop[]): Prop[] {
  const names = [...new Set([...a, ...b].map((p) => p.name))];
  return names.map((name) => {
    const forms = [a.find((p) => p.name === name), b.find((p) => p.name === name)];
    const types = [...new Set(forms.flatMap((p) => (p && p.type !== "undefined" ? [p.type] : [])))];
    const one = forms.find((p) => p && p.type !== "undefined") ?? forms.find(Boolean)!;
    return { ...one, optional: forms.some((p) => !p || p.optional), type: types.length > 1 ? types.map((t) => (/=>/.test(t) ? `(${t})` : t)).join(" | ") : (types[0] ?? one.type) };
  });
}

/** Each thing `declare module "parachute"` gives, by name, as its type says it (applets/parachute.d.ts). */
export function kitShapes(dts = readFileSync(join(ROOT, "applets", "parachute.d.ts"), "utf8")): Record<string, Shape> {
  const file = ts.createSourceFile("parachute.d.ts", dts, ts.ScriptTarget.ES2022, true);
  // a type as written, on one line, without the doc comments inside it (useTranscripts' say and strip carry theirs)
  const text = (n: ts.Node) => n.getText(file).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ").trim();
  const docOf = (n: ts.Node) => {
    const d = (ts.getJSDocCommentsAndTags(n).find(ts.isJSDoc)?.comment);
    return typeof d === "string" ? d.replace(/\s+/g, " ").trim() : undefined;
  };
  const members = (t: ts.TypeNode | undefined): Prop[] => {
    if (!t) return [];
    if (ts.isIntersectionTypeNode(t)) return t.types.flatMap(members);
    if (!ts.isTypeLiteralNode(t)) return [];
    return t.members.flatMap((m): Prop[] => {
      if (ts.isPropertySignature(m) && m.type) return [{ name: text(m.name), type: text(m.type), optional: !!m.questionToken, doc: docOf(m) }];
      if (ts.isMethodSignature(m)) return [{ name: text(m.name), type: `(${m.parameters.map(text).join(", ")}) => ${m.type ? text(m.type) : "void"}`, optional: !!m.questionToken, doc: docOf(m) }];
      return [];
    });
  };
  const out: Record<string, Shape> = {};
  const interfaces: Record<string, Prop[]> = {};
  const visit = (n: ts.Node) => {
    if (ts.isInterfaceDeclaration(n)) interfaces[n.name.text] = n.members.flatMap((m) => (ts.isPropertySignature(m) && m.type ? [{ name: text(m.name), type: text(m.type), optional: !!m.questionToken, doc: docOf(m) }] : []));
    if (ts.isFunctionDeclaration(n) && n.name) {
      const first = n.parameters[0];
      const isPart = /^[A-Z]/.test(n.name.text) && n.parameters.length === 1 && first.name.getText(file) === "props";
      if (isPart) {
        // what a part takes beside its own props (Button: a button's own, onClick and the rest)
        const other = first.type && ts.isIntersectionTypeNode(first.type) ? first.type.types.filter((t) => !ts.isTypeLiteralNode(t)).map(text).join(" & ") : "";
        const shape: Shape = { kind: "component", props: members(first.type), doc: docOf(n), ...(other ? { more: other } : {}) };
        // a part declared twice (Record: with `note`, or without it) has each prop once, optional where one form lacks it
        const before = out[n.name.text];
        out[n.name.text] = before?.kind === "component" ? { ...shape, doc: before.doc ?? shape.doc, props: mergeForms(before.props, shape.props) } : shape;
      } else {
        const generics = n.typeParameters ? `<${n.typeParameters.map(text).join(", ")}>` : "";
        // each parameter by its name, or an optional object's own keys (opts?: { error?: boolean } is { error? }?)
        const params = n.parameters.map((p) => p.questionToken && p.type && ts.isTypeLiteralNode(p.type)
          ? `{ ${p.type.members.map((m) => `${m.name?.getText(file) ?? ""}${(m as ts.PropertySignature).questionToken ? "?" : ""}`).join(", ")} }${p.questionToken ? "?" : ""}`
          : `${p.name.getText(file)}${p.questionToken ? "?" : ""}`);
        out[n.name.text] = { kind: "function", signature: `${n.name.text}${generics}(${n.parameters.map(text).join(", ")}): ${n.type ? text(n.type) : "void"}`, props: [], doc: docOf(n), params };
      }
    }
    if (ts.isVariableStatement(n)) for (const d of n.declarationList.declarations) if (ts.isIdentifier(d.name)) out[d.name.text] = { kind: "object", props: members(d.type), doc: docOf(n) };
    ts.forEachChild(n, visit);
  };
  visit(file);
  // a list's rows are a type of their own: its fields go with List
  if (out.List && interfaces.Row) out.List = { ...out.List, more: undefined, props: [...out.List.props, ...interfaces.Row.map((p) => ({ ...p, name: `rows[].${p.name}` }))] };
  return out;
}

/** A function's name for a part's example: `ListExample`; a call's, which may share a part's letters (link, Link): `linkCallExample`. */
export const exampleName = (name: string) => (/^[A-Z]/.test(name) ? `${name}Example` : `${name}CallExample`);
const indent = (s: string, by: string) => s.split("\n").map((l) => (l ? by + l : l)).join("\n");
/** The example as an applet would write it: its state, then what it draws. */
export const shownCode = (e: Entry) => (e.setup ? `${e.setup}\n\n${e.code}` : e.code);
/** A screen's skeleton as an applet would write it: its state, then its Page and what is in it. */
export const shownScreen = (a: Archetype) => {
  const attrs = [`title=${JSON.stringify(a.page.title)}`, a.page.kicker ? `kicker=${JSON.stringify(a.page.kicker)}` : "", a.page.wide ? "wide" : ""].filter(Boolean).join(" ");
  const page = `<Page ${attrs}>\n${indent(a.code, "  ")}\n</Page>`;
  return a.setup ? `${a.setup}\n\n${page}` : page;
};
/** The kit's components (they draw), as against its calls (when, toast, useSaved…): the components are PARTS.md's. */
export const isComponent = (e: Entry) => /^[A-Z]/.test(e.name);
/** A screen's example function in the Parts applet: `DashboardScreen`. */
const screenName = (a: Archetype) => `${a.name.replace(/[^A-Za-z0-9]/g, "")}Screen`;
/** The parts and calls an example names, from the kit's own names. */
const namesIn = (code: string, names: readonly string[]) => names.filter((n) => new RegExp(`(?<![\\w.])${n}\\b`).test(code));

/** applets/parts.tsx: every part with a live example, drawn by the app in its own frame like any applet. */
export function buildApplet(shapes = kitShapes()): string {
  const live = CATALOGUE.filter((e) => e.live !== false);
  const drawn = live.map((e) => e.code + (e.setup ?? "")).join("\n") + LAYOUT.map((l) => l.code).join("\n") + ARCHETYPES.map((a) => a.code + (a.setup ?? "")).join("\n");
  const kitNames = [...new Set([...namesIn(drawn, Object.keys(PART_LEVEL)), "Page", "Tabs", "List", "useSaved", "ready"])].sort((a, b) => a.localeCompare(b));
  const examples = live.map((e) => `function ${exampleName(e.name)}() {\n${e.setup ? `${indent(e.setup, "  ")}\n` : ""}  return (\n    <>\n${indent(e.code, "      ")}\n    </>\n  );\n}`).join("\n\n");
  const layout = LAYOUT.map((l) => `function ${exampleName(l.name.replace(/-(\w)/g, (_m, c: string) => c.toUpperCase()))}() {\n  return (\n    <>\n${indent(l.code, "      ")}\n    </>\n  );\n}`).join("\n\n");
  const screens = ARCHETYPES.map((a) => `function ${screenName(a)}() {\n${a.setup ? `${indent(a.setup, "  ")}\n` : ""}  return (\n    <>\n${indent(a.code, "      ")}\n    </>\n  );\n}`).join("\n\n");
  const screenRows = ARCHETYPES.map((a) => `  { name: ${JSON.stringify(a.name)}, for: ${JSON.stringify(a.for)}, from: ${JSON.stringify(a.from)}, code: ${JSON.stringify(shownScreen(a))}, Example: ${screenName(a)} },`).join("\n");
  const propsOf = (e: Entry) => { const s = shapes[e.name]; return s ? (s.kind === "function" ? [{ name: s.signature ?? e.name, type: "", optional: false }] : s.props) : []; };
  const rows = CATALOGUE.map((e) => `  { name: ${JSON.stringify(e.name)}, group: ${JSON.stringify(e.group)}, level: ${PART_LEVEL[e.name]}, what: ${JSON.stringify(e.what)}, use: ${JSON.stringify(e.use)}, instead: ${JSON.stringify(e.instead ?? "")}, detail: ${JSON.stringify(e.detail ?? "")}, why: ${JSON.stringify(e.why ?? "")},\n    code: ${JSON.stringify(shownCode(e))},\n    props: ${JSON.stringify(propsOf(e).map((p) => [p.name + (p.optional ? "?" : ""), p.type]))},\n    Example: ${e.live === false ? "null" : exampleName(e.name)} },`).join("\n");
  const layoutRows = LAYOUT.map((l) => `  { name: ${JSON.stringify(l.name)}, what: ${JSON.stringify(l.what)}, code: ${JSON.stringify(l.code)}, Example: ${exampleName(l.name.replace(/-(\w)/g, (_m, c: string) => c.toUpperCase()))} },`).join("\n");
  return `// Parts: every part of the kit, drawn live with made-up content, with when to use it, its props and the code.
// MADE FROM src/kit/catalogue.ts by \`npm run catalogue\` (src/kit/catalogue.gen.ts). Don't edit this file: change the
// catalogue, or the part's types in applets/parachute.d.ts, and run it again. src/kit/catalogue.test.tsx fails when
// this file is stale. The app shows it at Applets › Parts for building applets; it asks for nothing of the vault (the
// app hands it the names of the person's own components in \`ready\`).
import { type ReactNode, useEffect, useState } from "react";
import { ${kitNames.join(", ")} } from "parachute";

${examples}

${layout}

${screens}

type Part = { name: string; group: string; level: number; what: string; use: string; instead: string; detail: string; why: string; code: string; props: string[][]; Example: (() => ReactNode) | null };
const PARTS: Part[] = [
${rows}
];
const LAYOUT: { name: string; what: string; code: string; Example: () => ReactNode }[] = [
${layoutRows}
];
const SCREENS: { name: string; for: string; from: string; code: string; Example: () => ReactNode }[] = [
${screenRows}
];
const GROUPS = ${JSON.stringify(["All", ...GROUPS, "Layout", "Screens"])};

/** A component of the person's own (a record tagged \`component\` in a vault of theirs), as the app hands it in \`ready\`. */
type Own = { id: string; name: string; glyph?: string; note?: string; vault: string; props: string[] };
/** A name to import it by: the id in capitals (\`seed-order\` is SeedOrder), a letter first when it starts with a figure. */
const importName = (id: string) => { const n = id.split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(""); return /^[0-9]/.test(n) ? \`Part\${n}\` : n; };

/** Your own parts: the components in your vaults, each with the line that imports it into an applet (the shelf). */
function Yours({ own, late }: { own: Own[]; late: boolean }) {
  return (
    <section className="parts-part" id="yours" aria-label="Your own">
      <h2>Your own</h2>
      {own.length ? <>
        <p>Components in your vaults. An applet in the same vault imports one by its id, as it imports a part:</p>
        <List label="Your components" hideLabel rows={own.map((c, i) => ({ key: \`\${i} \${c.vault} \${c.id}\`, title: c.name, glyph: c.glyph || undefined,
          meta: <>{c.note && <>{c.note}<br /></>}<code>{\`import \${importName(c.id)} from "component:\${c.id}";\`}</code></>,
          aside: c.vault }))} />
      </> : late ? <p className="parts-quiet">Your vaults didn't answer in time, so your own components aren't listed. Come back to this page to look again.</p>
      : <p className="parts-quiet">None yet. A part you draw in one applet and want in another becomes a component: a record tagged <code>component</code>, imported by <code>component:</code> and its id. Ask your AI to make one from an applet's own part.</p>}
    </section>
  );
}

/** A line of the catalogue's words: \`code\` between backticks drawn as code, a link's words without its address. */
function Words({ children }: { children: string }) {
  return <>{children.split("\`").map((s, i) => (i % 2 ? <code key={i}>{s}</code> : s.replace(/\\[([^\\]]+)\\]\\([^)]*\\)/g, "$1")))}</>;
}

function Shown({ p }: { p: Part }) {
  return (
    <section className="parts-part" id={p.name} aria-label={p.name}>
      <h2>{p.name}</h2>
      <p><Words>{p.what}</Words></p>
      {p.Example ? <div className="parts-example"><p.Example /></div> : <p className="parts-quiet">Not drawn here, because {p.why}.</p>}
      <p><strong>When.</strong> <Words>{p.use}</Words></p>
      {p.instead && <p><strong>Instead.</strong> <Words>{p.instead}</Words></p>}
      <details>
        <summary>The code{p.props.length ? " and its props" : ""}</summary>
        <pre>{p.code}</pre>
        {p.detail && <p><strong>In full.</strong> <Words>{p.detail}</Words></p>}
        {p.props.length > 0 && <List label="Props" rows={p.props.map(([name, type]) => ({ key: name, title: <code>{name}</code>, meta: type ? <code>{type}</code> : undefined }))} />}
      </details>
    </section>
  );
}

export default function Parts() {
  const [group, setGroup] = useSaved("group", "All");
  const [own, setOwn] = useState<Own[] | null>(null);
  const [late, setLate] = useState(false);
  useEffect(() => { ready().then((r) => { const o = r as { own?: Own[]; ownLate?: boolean }; setOwn(o.own ?? []); setLate(o.ownLate === true); }, () => setOwn([])); }, []);
  const parts = PARTS.filter((p) => group === "All" || p.group === group);
  return (
    <Page title="Parts" kicker="For building applets">
      <style>{\`
        .parts-part { border-top: var(--line-head); padding: var(--gap) 0; }
        .parts-part h2 { margin-top: 0; }
        .parts-example { border-inline-start: var(--line-quote); padding-inline-start: var(--pad); margin: var(--gap) 0; }
        .parts-quiet { color: var(--muted); }
        .parts-part pre { white-space: pre-wrap; overflow-wrap: anywhere; font-variant-ligatures: none; }
      \`}</style>
      <p>The parts an applet draws with, from <code>"parachute"</code>, drawn by the app in your look. Build from these and an applet looks like the rest of Parachute.</p>
      <Tabs label="Kinds of part" current={group} onChange={setGroup} tabs={GROUPS.map((g) => ({ key: g, label: g }))} />
      {group === "All" && own !== null && <Yours own={own} late={late} />}
      {parts.map((p) => <Shown key={p.name} p={p} />)}
      {(group === "All" || group === "Layout") && LAYOUT.map((l) => (
        <section className="parts-part" id={l.name} key={l.name} aria-label={l.name}>
          <h2>{l.name}</h2>
          <p><Words>{l.what}</Words></p>
          <div className="parts-example"><l.Example /></div>
          <details><summary>The code</summary><pre>{l.code}</pre></details>
        </section>
      ))}
      {(group === "All" || group === "Screens") && SCREENS.map((sc) => (
        <section className="parts-part" id={\`screen-\${sc.name}\`} key={sc.name} aria-label={\`\${sc.name} screen\`}>
          <h2>{sc.name} screen</h2>
          <p><Words>{sc.for}</Words> <Words>{\`Built from \${sc.from}.\`}</Words></p>
          <div className="parts-example"><sc.Example /></div>
          <details><summary>The code</summary><pre>{sc.code}</pre></details>
        </section>
      ))}
    </Page>
  );
}
`;
}

/** Every example as code an applet could hold, live or not, each in a function of its own: what catalogue.test.tsx
 *  type-checks against applets/parachute.d.ts, so an example can't name a prop, a row's field or a call the kit lacks. */
export function buildTypeProbe(): string {
  const body = CATALOGUE.map((e) => {
    const lead = [e.given, e.setup].filter(Boolean).map((l) => indent(l!, "  ")).join("\n");
    return `export function ${exampleName(e.name)}() {\n${lead ? `${lead}\n` : ""}  return (\n    <>\n${indent(e.code, "      ")}\n    </>\n  );\n}`;
  }).join("\n\n");
  // each screen as an applet writes it: its state, its Page and what is in it
  const screens = ARCHETYPES.map((a) => `export function ${screenName(a)}() {\n${a.setup ? `${indent(a.setup, "  ")}\n` : ""}  return (\n${indent(shownScreen(a).slice(a.setup ? a.setup.length + 2 : 0), "    ")}\n  );\n}`).join("\n\n");
  return `import { useState } from "react";\nimport { ${[...new Set([...Object.keys(PART_LEVEL), "vault"])].join(", ")} } from "parachute";\nvoid useState;\n\n${body}\n\n${screens}\n`;
}

/** A part as the guide's table names it: a component with its props (\`<List label? rows more? />\`, children as …), a
 *  call with its parameters (\`toast(text, opts?)\`), an object with its members (\`when (.time, .day…)\`). From the types. */
export function signatureOf(name: string, s: Shape | undefined): string {
  if (!s) return name;
  if (s.kind === "component") {
    const own = s.props.filter((p) => !p.name.includes("["));
    const props = own.filter((p) => p.name !== "children").map((p) => `${p.name}${p.optional ? "?" : ""}`).join(" ");
    // a part that also takes an element's own attributes (Button: a button's) takes its children and onClick from them
    const extra = s.more ? " onClick" : "";
    return own.some((p) => p.name === "children") || s.more ? `<${name}${props ? ` ${props}` : ""}${extra}>…</${name}>` : `<${name}${props ? ` ${props}` : ""}${extra} />`;
  }
  if (s.kind === "function") return `${name}(${(s.params ?? []).join(", ")})`;
  return `${name} (${s.props.map((p) => `.${p.name}`).join(", ")})`;
}

/** The guide's parts table: one row a part, its signature from the types and its finer points from the catalogue. */
export function buildGuideTable(shapes = kitShapes()): string {
  const cell = (t: string) => t.replace(/\|/g, "\\|").replace(/\n/g, " ");
  const at = anchors(GROUPS.flatMap((g) => CATALOGUE.filter((x) => x.group === g && isComponent(x)).map((x) => x.name)));
  return ["| Part | What it draws |", "|---|---|",
    ...CATALOGUE.map((e) => `| \`${signatureOf(e.name, shapes[e.name])}\` | ${cell(e.detail ?? e.what)}${isComponent(e) ? ` ([example](PARTS.md#${at[e.name]}))` : ""} |`),
    `| ${LAYOUT.map((l) => `\`${l.name}\``).join(", ")} (class names) | Layout helpers on the theme's rhythm: ${LAYOUT.map((l) => `\`${l.name}\`, ${cell(l.what.charAt(0).toLowerCase() + l.what.slice(1).replace(/\.$/, ""))}`).join("; ")}. Each with an example, and eight screens built from the parts: [SCREENS.md](SCREENS.md). |`,
  ].join("\n");
}

/** The guide with its parts table made again from the catalogue. Throws when the marks are missing. */
export function withGuideTable(guide: string, shapes = kitShapes()): string {
  const i = guide.indexOf(GUIDE_START), j = guide.indexOf(GUIDE_END);
  if (i < 0 || j < i) throw new Error(`${GUIDE_PATH} has no parts-table marks`);
  return guide.slice(0, i + GUIDE_START.length) + "\n" + buildGuideTable(shapes) + "\n" + guide.slice(j);
}

/** A heading's anchor as GitHub and the docs site make it: lower case, and -1 for the second of a name (link after Link). */
function anchors(names: readonly string[]): Record<string, string> {
  const seen: Record<string, number> = {}, out: Record<string, string> = {};
  for (const n of names) { const a = n.toLowerCase(), k = seen[a] ?? 0; seen[a] = k + 1; out[n] = k ? `${a}-${k}` : a; }
  return out;
}

/** docs/PARTS.md: the kit's components as one page of markdown, for a person, the docs site and an AI. Its calls (`when`,
 *  `num`, `toast`, `useSaved`…) are in the guide's parts table, with their finer points, and in the Parts applet; the
 *  layout classes and whole screens are docs/SCREENS.md. The page has to fit the docs site's one result. */
export function buildDocs(shapes = kitShapes()): string {
  // in the order the headings come: by group
  const parts = CATALOGUE.filter(isComponent);
  const calls = CATALOGUE.filter((e) => !isComponent(e));
  const at = anchors(GROUPS.flatMap((g) => parts.filter((x) => x.group === g).map((x) => x.name)));
  const groups = GROUPS.filter((g) => parts.some((e) => e.group === g));
  const out: string[] = [
    "# The parts",
    "",
    "<!-- MADE FROM src/kit/catalogue.ts by `npm run catalogue`. Don't edit this page: change the catalogue (the words and examples) or applets/parachute.d.ts (the props) and run it again. src/kit/catalogue.test.tsx fails when it is stale. -->",
    "",
    "Every part an applet draws with, from `\"parachute\"`: what it is, when to use it, what instead, its props and an",
    "example. Built from these, an applet looks like the rest of Parachute, in the person's look, light, dark and Daylight,",
    "on a phone and a computer. How they make a whole screen (layout, type roles, five screens to start from):",
    "[SCREENS.md](SCREENS.md). A layout of your own uses the [theme's tokens](THEME.md).",
    "",
    "- **Live:** most examples are drawn in your own look at Applets › Parts. **How an applet is made**, and each part's",
    "  finer points: [WRITE-AN-APPLET.md](WRITE-AN-APPLET.md). **The rules:** [DESIGN-RULES.md](DESIGN-RULES.md).",
    "- **Level N** beside a part: not in older apps; fall back, or set `\"needs\": N` ([Older apps](WRITE-AN-APPLET.md)).",
    "",
    "## Find a part",
    "",
    // by group, by name: what each is says under its heading (the page has to fit the docs site's one result)
    ...groups.map((g) => `- **${g}:** ${parts.filter((e) => e.group === g).map((e) => `[\`${e.name}\`](#${at[e.name]})`).join(", ")}`),
    `- **Calls** (in the parts table of [the guide](WRITE-AN-APPLET.md)): ${calls.map((e) => `\`${e.name}\``).join(", ")}`,
    `- **Layout** ([SCREENS.md](SCREENS.md)): ${LAYOUT.map((l) => `\`${l.name}\``).join(", ")}`,
    "",
  ];
  for (const g of groups) {
    out.push(`## ${g}`, "");
    for (const e of parts.filter((x) => x.group === g)) {
      const s = shapes[e.name];
      const level = PART_LEVEL[e.name];
      out.push(`### ${e.name}`, "", `${e.what}${level > 1 ? ` *(level ${level})*` : ""}`, `**When.** ${e.use}${e.instead ? ` **Instead.** ${e.instead}` : ""}`, "");
      out.push("```tsx", shownCode(e), "```", "");
      if (s?.kind === "function") out.push("```ts", s.signature ?? e.name, "```", "");
      else if (s?.props.length) {
        const heading = s.kind === "component" ? "Props" : "Calls";
        const list = s.props.map((p) => `${p.name}${p.optional ? "?" : ""}: ${p.type.replace(/\n/g, " ")}`).join("; ");
        out.push(`**${heading}.** \`${list}\``, "");
        if (s.more) out.push(/ButtonHTMLAttributes/.test(s.more) ? "It also takes a button's own attributes (`onClick`, `disabled`, `aria-label`…)." : `It also takes \`${s.more}\`.`, "");
      }
    }
  }
  out.push(
    "## Plain HTML",
    "",
    "An applet written as an HTML page is drawn in the theme all the same, and the parts' classes work there:",
    "`<button class=\"pa-button pa-primary\">`, `<div class=\"pa-card\">`. In TSX, text is fine as it is (a paragraph, a",
    "heading under the page's title); anything a part draws (a button, an input, a list, a link) is the part.",
    "",
    "## Adding a part",
    "",
    "A part is a promise to every applet written against it, so the kit grows slowly:",
    "",
    "1. **Start in the applet**, on the theme's tokens; **wait for a second use** ([INVENTORY.md](INVENTORY.md)).",
    "2. **Move it into the kit** in one change: `src/kit/` and its `pa-` rules; `PART_LEVEL` and `APP_LEVEL`;",
    "   `reactEntry.ts`, `reactNoteEntry.ts`, `src/frame/lib.ts`; `applets/parachute.d.ts`; its catalogue entry.",
    "3. **Run `npm run catalogue`**; `npm test` fails until it is fresh.",
    "",
    "A newer prop is only ever added, never changed.",
    "",
  );
  return out.join("\n");
}

/** docs/SCREENS.md: how the parts make a whole screen: the layout classes and type roles, then the archetypes, each a
 *  skeleton to copy (Kit v2.5 §7.2). For a person, the docs site and an AI, beside docs/PARTS.md. */
export function buildScreens(): string {
  const slug = (n: string) => n.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const out: string[] = [
    "# Compose a screen",
    "",
    "<!-- MADE FROM src/kit/catalogue.ts (LAYOUT, ARCHETYPES) by `npm run catalogue`. Don't edit this page: change the catalogue and run it again. src/kit/catalogue.test.tsx fails when it is stale. -->",
    "",
    "How the [parts](PARTS.md) make a whole screen: the classes that lay them out, the type roles for markup of your own,",
    "and eight screens to start from. Why a screen is built this way: [DESIGN-RULES.md](DESIGN-RULES.md), \"Composition\".",
    "Every class and part here is level 24, but `Trend`, `Board`, `Timeline` and `Month`, which are level 25: an applet that",
    "uses them says `\"needs\"` with the highest level it uses (`25` with any of those four), or falls back.",
    "",
    "## Layout",
    "",
    "Class names that lay parts out, on the theme's spacing. Each track is `minmax(0, 1fr)`, so a table or a long word",
    "inside never pushes the page sideways. Your own CSS for what is yours goes beside them, on the tokens.",
    "",
  ];
  for (const l of LAYOUT) out.push(`### ${l.name}`, "", l.what, "", "```tsx", l.code, "```", "");
  out.push("## Screens", "", "Pick the one closest to what the applet is for, copy it, and make it this thing: its own words, its own data,",
    "its empty screen. Each is type-checked against the kit and drawn live at Applets › Parts › Screens.", "",
    "| Screen | For | Built from |", "|---|---|---|",
    ...ARCHETYPES.map((a) => `| [${a.name}](#${slug(a.name)}) | ${a.for} | ${a.from} |`), "");
  for (const a of ARCHETYPES) out.push(`### ${a.name}`, "", `${a.for} Built from ${a.from}.`, "", "```tsx", shownScreen(a), "```", "");
  return out.join("\n");
}
