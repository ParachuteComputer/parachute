// An applet as a folder of records (T-476 appletkit, Aaron's yes to call d): its main record imports the records beside
// it by path, `./shelf` and `./styles.css`. What is read, what is refused, and what the checker says: each is a rule
// about what code runs in a person's frame, so each is held here.
import { describe, expect, it } from "vitest";
import { checkAppletRecord } from "./check";
import { modulePage } from "./code";
import { fileName, filesFolder, filesOf, plainFile } from "./imports";
import { readFiles } from "./resolveImports";
import type { VaultRecord } from "../vault/store";

const REC = { key: "garden@hub", vault: "garden", issuer: "https://hub.example" } as unknown as VaultRecord;
const MAIN = `import { Page } from "parachute";\nimport { Shelf } from "./shelf";\nimport "./styles.css";\nexport default function Reading() { return <Page title="Reading"><Shelf /></Page>; }\n`;
const SHELF = `import { List } from "parachute";\nimport { titleOf } from "./books";\nexport function Shelf() { return <List label="Books" rows={[{ key: "1", title: titleOf("Books/Dune") }]} />; }\n`;
const BOOKS = `export const titleOf = (p: string) => p.replace("Books/", "");\n`;
const CSS = `.rd-byline { color: var(--muted); }\n`;
const row = (name: string, extension: string, content: string, folder = "Applets/Reading/") => ({ path: `${folder}${name}`, extension, content });
const lister = (rows: ReturnType<typeof row>[]) => async (folder: string) => rows.filter((r) => r.path.startsWith(folder));

describe("what counts as a file of its own", () => {
  it("./name and ./name.css, plain names only; never up a folder or down one", () => {
    expect(filesOf(MAIN)).toEqual(["./shelf", "./styles.css"]);
    for (const ok of ["./shelf", "./book-drawer", "./styles.css", "./a1"]) expect(plainFile(ok), ok).toBe(true);
    for (const no of ["../secrets", "./a/b", "./Shelf", "./.hidden", "./x.js", "./", "./-x"]) expect(plainFile(no), no).toBe(false);
    expect(fileName("./styles.css")).toBe("styles");
    expect(filesFolder("Applets/Reading")).toBe("Applets/Reading/");
    expect(filesFolder("Applets/Reading.tsx")).toBe("Applets/Reading/");
  });
});

describe("reading an applet's files from its folder", () => {
  it("each file it, and its files, import: TSX as written, CSS as a module that adds its sheet; each in the table by the name it is imported by", async () => {
    const r = await readFiles(REC, MAIN, "Applets/Reading", lister([row("shelf", "tsx", SHELF), row("books", "tsx", BOOKS), row("styles", "css", CSS), row("unused", "tsx", "export const x = 1;")]));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.imports.map((i) => i.id)).toEqual(["./shelf", "./styles.css", "./books"]);
    const css = r.imports.find((i) => i.id === "./styles.css")!;
    expect(css.source).toContain("document.head.appendChild");
    expect(css.source).toContain(JSON.stringify(CSS));
    // each has a hash of its own, so a change to any file changes the applet's hash (imports.ts compositeHash)
    expect(new Set(r.imports.map((i) => i.hash)).size).toBe(3);
  });
  it("refuses a file that isn't there, one of the wrong kind, one that imports a component, a deeper path, and more than 24", async () => {
    const no = async (main: string, rows: ReturnType<typeof row>[]) => { const r = await readFiles(REC, main, "Applets/Reading", lister(rows)); return r.ok ? "ok" : r.error; };
    expect(await no(MAIN, [row("styles", "css", CSS)])).toMatch(/imports «\.\/shelf», and there is no Applets\/Reading\/shelf/);
    expect(await no(MAIN, [row("shelf", "md", SHELF), row("styles", "css", CSS)])).toMatch(/shelf isn't TSX or JSX/);
    expect(await no(MAIN, [row("shelf", "tsx", SHELF), row("books", "tsx", BOOKS), row("styles", "tsx", CSS)])).toMatch(/styles isn't CSS/);
    expect(await no(MAIN, [row("shelf", "tsx", `import E from "component:events";\n${SHELF}`), row("books", "tsx", BOOKS), row("styles", "css", CSS)])).toMatch(/imports a component/);
    expect(await no(`import { x } from "../secrets";\nexport default () => null;`, [])).toMatch(/a file of its own is \.\/name/);
    // a record deeper in the folder is not a file of this applet's
    expect(await no(`import { x } from "./deep";\nexport default () => null;`, [row("deep", "tsx", BOOKS, "Applets/Reading/more/")])).toMatch(/there is no/);
    const many = Array.from({ length: 25 }, (_, i) => `f${i}`);
    expect(await no(`${many.map((n) => `import "./${n}";`).join("\n")}\nexport default () => null;`, many.map((n) => row(n, "tsx", "export {};")))).toMatch(/more than 24 files/);
  });
});

describe("the frame's loader", () => {
  it("puts a file in the import table under the name it is imported by, and a component under component:", () => {
    const page = modulePage("module.exports = {};", "", [{ id: "./shelf", js: "exports.Shelf = 1;" }, { id: "events", js: "exports.default = 1;" }]);
    expect(page).toContain('["./shelf"] = function');
    expect(page).toContain('["component:events"] = function');
  });
});

describe("the checker, as an AI or a person runs it before writing", () => {
  const record = (files: { name: string; extension: string; body: string }[], needs = 10) => ({ path: "Applets/Reading", extension: "tsx", tags: ["applet"],
    fields: { applet: { contract: 2, id: "reading", name: "Reading", access: [{ vault: "here", allow: [{ path: "Books/", verbs: ["read"] }] }] }, needs }, body: MAIN, files });
  const ALL = [{ name: "shelf", extension: "tsx", body: SHELF }, { name: "books", extension: "tsx", body: BOOKS }, { name: "styles", extension: "css", body: CSS }];
  it("a whole folder passes", async () => {
    const r = await checkAppletRecord(record(ALL));
    expect([...r.errors, ...r.warnings, ...r.conformance.map((c) => c.what)]).toEqual([]);
  });
  it("says what is missing, what doesn't compile, what goes around the kit, and an older app", async () => {
    const said = async (files: typeof ALL, needs = 10) => { const r = await checkAppletRecord(record(files, needs)); return [...r.errors, ...r.warnings, ...r.conformance.map((c) => `${c.rule}: ${c.text}`)].join(" | "); };
    expect(await said(ALL.filter((f) => f.name !== "books"))).toMatch(/imports "\.\/books", and there is no file "books"/);
    expect(await said([...ALL.filter((f) => f.name !== "shelf"), { name: "shelf", extension: "tsx", body: "export function Shelf( {" }])).toMatch(/file "shelf" does not compile/);
    expect(await said([...ALL.filter((f) => f.name !== "styles"), { name: "styles", extension: "css", body: ".x { color: #c33; }" }])).toMatch(/colors: styles: /);
    expect(await said([...ALL, { name: "spare", extension: "tsx", body: "export {};" }])).toMatch(/file "spare" is in its folder, and nothing imports it/);
    expect(await said(ALL, 9)).toMatch(/needs app level 10/);
    expect(await said([...ALL.filter((f) => f.name !== "books"), { name: "books", extension: "tsx", body: `import x from "lodash";\nexport const titleOf = (p: string) => x(p);\n` }])).toMatch(/file "books" imports "lodash"/);
  });
});
