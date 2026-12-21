// The view's parsers: what the vault module's query words become, how a host's answer is read (a refusal in core's one
// shape, an older door's JSON-RPC error, a reply), and what payload a connector may hand the view. The whole view runs
// end to end in the MCP Apps reference host (e2e/run.mjs).
import { describe, expect, it } from "vitest";
import { fieldsFilter, mcpVaultDeps, noteOf, Refusal } from "./mcpVault";
import { replyOf } from "./host";
import { fileModules, parsePayload, withPayload } from "./payload";
import { compositeHash } from "../../../src/applet/imports";
import { readFiles } from "../../../src/applet/resolveImports";
import type { VaultRecord } from "../../../src/vault/store";

describe("the vault module's words, read as the REST door reads them", () => {
  it("a value, an operator, a list, exists", () => {
    expect(fieldsFilter([["meta[status]", "open"], ["meta[rating][gte]", "4"], ["meta[due][exists]", "true"], ["meta[kind][in][]", "book"], ["meta[kind][in][]", "zine"]]))
      .toEqual({ fields: { status: "open", rating: { gte: 4 }, due: { exists: true }, kind: { in: ["book", "zine"] } } });
  });
  it("true, false and exact numbers are typed (shorthandValue); other text stays text", () => {
    expect(fieldsFilter([["meta[favorite]", "true"], ["meta[zip]", "02134"], ["meta[n]", "7"], ["meta[tags][in]", "a, b"], ["meta[done][eq]", "true"]]))
      .toEqual({ fields: { favorite: true, zip: "02134", n: 7, tags: { in: ["a", "b"] }, done: { eq: "true" } } });
  });
  it("the record's own dates are a date filter, gte and lt only", () => {
    expect(fieldsFilter([["meta[updated_at][gte]", "2026-11-01"], ["meta[updated_at][lt]", "2026-12-01"]])).toEqual({ date_filter: { field: "updated_at", from: "2026-11-01", to: "2026-12-01" } });
    expect(() => fieldsFilter([["meta[created_at][eq]", "x"]])).toThrow(expect.objectContaining({ status: 400 }));
  });
  it("no words: no filter; a value and operators on one field, or an unknown word: a 400", () => {
    expect(fieldsFilter([])).toBeNull();
    expect(() => fieldsFilter([["meta[a]", "x"], ["meta[a][gt]", "1"]])).toThrow(expect.objectContaining({ status: 400 }));
    expect(() => fieldsFilter([["meta[a][drop]", "x"]])).toThrow(expect.objectContaining({ status: 400 }));
  });
});

describe("a host's answer", () => {
  it("a reply: structuredContent, else the first text block's JSON", () => {
    expect(replyOf({ content: [{ type: "text", text: "[1,2]" }] })).toEqual([1, 2]);
    expect(replyOf({ content: [{ type: "text", text: "{}" }], structuredContent: { a: 1 } })).toEqual({ a: 1 });
  });
  it("a refusal in core's one shape is a Refusal with its type and fields", () => {
    const r = (() => { try { replyOf({ isError: true, structuredContent: { error_type: "conflict", message: "changed", current_updated_at: "t" }, content: [{ type: "text", text: "{}" }] }); } catch (e) { return e; } })() as Refusal;
    expect(r).toBeInstanceOf(Refusal);
    expect([r.error_type, r.message, r.fields]).toEqual(["conflict", "changed", { current_updated_at: "t" }]);
  });
  it("an older door's bare isError text is still a refusal, never data", () => {
    expect(() => replyOf({ isError: true, content: [{ type: "text", text: "Unknown tool: x" }] })).toThrow(Refusal);
  });
});

describe("the vault module's legs", () => {
  const legs = (answer: (name: string, args: Record<string, unknown>) => unknown) => mcpVaultDeps(async (n, a) => answer(n, a));
  it("a conflict reads as the module's conflict; a missing record as not found", async () => {
    const d = legs(() => { throw new Refusal("conflict", "changed"); });
    await expect(d.save!("r1", "x", "t")).rejects.toThrow(/^conflict:/);
    await expect(legs(() => { throw new Refusal("not_found", "gone"); }).getNote("nope")).rejects.toThrow("not found");
  });
  it("records come back in the note words the module reads, types among the tags as REST lists them", () => {
    expect(noteOf({ id: "1", path: "People/Maya", extension: "md", body: "hi", body_rev: "0123456789abcdef", fields: { a: 1 }, tags: ["x"], types: ["person"], updatedAt: "t" }))
      .toMatchObject({ id: "1", path: "People/Maya", content: "hi", body_rev: "0123456789abcdef", metadata: { a: 1 }, tags: ["x", "person"], types: ["person"], updatedAt: "t" });
    expect("body_rev" in noteOf({ id: "1", path: "People/Maya" })).toBe(false);
  });
  it("forwards if_body_rev to update-record when given, and omits it when absent", async () => {
    const calls: Record<string, unknown>[] = [];
    const d = legs((_n, a) => { calls.push(a); return { id: "r1", path: "People/Maya", updatedAt: "t2", body_rev: "fedcba9876543210" }; });
    const savedWith = await d.save!("r1", "new body", "t1", { if_body_rev: "0123456789abcdef" });
    expect(savedWith.body_rev).toBe("fedcba9876543210");
    expect(calls[0]).toEqual({ id: "r1", body: "new body", if_updated_at: "t1", if_body_rev: "0123456789abcdef" });
    await d.save!("r1", "next body", "t2");
    expect(calls[1]).toEqual({ id: "r1", body: "next body", if_updated_at: "t2" });
  });
  it("a write whose tags name a type goes again with only the types as types (the vault says which)", async () => {
    const asked: Record<string, unknown>[] = [];
    const d = legs((n, a) => {
      if (n === "list-types") return { name: a.name, kind: a.name === "person" ? "type" : "tag" };
      asked.push(a);
      if ((a.tags as string[] | undefined)?.includes("person")) throw new Refusal("tag_kind", "person is a type");
      return { id: "2", path: "People/Ann", tags: ["starred"], types: ["person"] };
    });
    expect((await d.create!("People/Ann", "", ["person", "starred"])).tags).toEqual(["starred", "person"]);
    expect(asked).toEqual([{ path: "People/Ann", body: "", tags: ["person", "starred"] }, { path: "People/Ann", body: "", tags: ["starred"], types: ["person"] }]);
  });
  it("any other refusal is the module's to read, not retried", async () => {
    let n = 0;
    await expect(legs(() => { n++; throw new Refusal("path_conflict", "taken"); }).create!("People/Ann", "", ["person"])).rejects.toThrow("taken");
    expect(n).toBe(1);
  });
  // #14: a schema-35 vault answers include_links in groups ({out, in}); the module reads them only when the record is
  // marked links_shape "v35", by the vault's own word (vault-info's schema_version, as records.ts does over REST)
  describe("a record's links, in either shape (#14)", () => {
    const soup = { id: "r1", path: "Recipes/Soup", tags: ["recipe"], updatedAt: "2026-11-03" };
    const grouped = { out: [{ relationship: "pairs_with", via: "direct", count: 1, items: [{ id: "i1", path: "Ingredients/Bread", types: [] }] }], in: [] };
    const hydrated = [{ sourceId: "r1", targetId: "i1", relationship: "pairs_with", targetNote: { id: "i1", path: "Ingredients/Bread", tags: [] } }];
    const vaultOf = (schema: number, links: unknown) => {
      const asked: string[] = [];
      const saved: Record<string, unknown>[] = [];
      const deps = mcpVaultDeps(async (name, args) => {
        asked.push(name);
        if (name === "vault-info") return { name: "default", schema_version: schema };
        if (name === "update-record") { saved.push(args); return { ...soup, updatedAt: "2026-11-04" }; }
        if (args.id === "i1") return { id: "i1", path: "Ingredients/Bread", tags: [], updatedAt: "2026-11-01" };
        if (args.id === "r1") return { ...soup, ...(args.include_links ? { links } : {}) };
        return [{ ...soup, ...(args.include_links ? { links } : {}) }];
      });
      return { deps, asked, saved };
    };
    const routed = async (deps: ReturnType<typeof mcpVaultDeps>) => {
      const { createRouter } = await import("../../../src/applet/router");
      const { createVaultModule } = await import("../../../src/applet/modules/vault");
      return createRouter([createVaultModule(deps)]);
    };
    const grant = { "vault.read": ["Recipes/", "Ingredients/"], "vault.update": ["Recipes/"] };
    const ctx = { charge() {}, closed: () => false };
    const linksAt = async (deps: ReturnType<typeof mcpVaultDeps>, path: string) => {
      const res = await (await routed(deps)).call("vault", "fetch", { method: "GET", path, headers: {}, body: null }, grant, ctx) as { status: number; body: string };
      expect(res.status).toBe(200);
      const b = JSON.parse(res.body);
      return ((Array.isArray(b) ? b[0] : b).links as Record<string, unknown>[]).map((l) => [l.sourceId, l.targetId, l.relationship]);
    };

    for (const [schema, links] of [[35, grouped], [34, hydrated]] as const) {
      it(`schema ${schema}: a record and a list with include_links hand on the link`, async () => {
        const { deps } = vaultOf(schema, links);
        expect(await linksAt(deps, "/api/notes/r1?include_links=true")).toEqual([["r1", "i1", "pairs_with"]]);
        expect(await linksAt(deps, "/api/notes?path_prefix=Recipes/&include_links=true")).toEqual([["r1", "i1", "pairs_with"]]);
      });
    }

    it("schema 35: unlink with no relationship takes away the grouped one; link and unlink reach update-record", async () => {
      const { deps, saved } = vaultOf(35, grouped);
      await (await routed(deps)).call("vault", "unlink", { sourceId: "r1", targetId: "i1" }, grant, ctx);
      expect(saved).toHaveLength(1);
      expect(saved[0]).toMatchObject({ id: "r1", links: { remove: [{ target: "i1", relationship: "pairs_with" }] } });
      await (await routed(deps)).call("vault", "link", { sourceId: "r1", targetId: "i1", relationship: "uses" }, grant, ctx);
      expect(saved[1]).toMatchObject({ id: "r1", links: { add: [{ target: "i1", relationship: "uses" }] } });
    });

    it("a vault-info that fails reads links as before schema 35, and a record that isn't found still says so", async () => {
      const d = mcpVaultDeps(async (name, args) => {
        if (name === "vault-info") throw new Refusal("not_found", "no such tool");
        if (args.id === "gone") throw new Refusal("not_found", "gone");
        return { ...soup, links: hydrated };
      });
      expect((await d.getNote("r1", { links: true })).links).toEqual(hydrated);
      await expect(d.getNote("gone", { links: true })).rejects.toThrow("not found");
    });

    it("a vault that moves to schema 35 meanwhile is asked again when its links come grouped", async () => {
      let schema = 34;
      const d = mcpVaultDeps(async (name) => (name === "vault-info" ? { schema_version: schema } : { ...soup, links: schema === 34 ? hydrated : grouped }));
      expect((await d.getNote("r1", { links: true })).links_shape).toBeUndefined();
      schema = 35;
      expect((await d.getNote("r1", { links: true })).links_shape).toBe("v35");
    });

    it("asks vault-info once, and only when links are asked", async () => {
      const { deps, asked } = vaultOf(35, grouped);
      await deps.getNote("r1");
      expect(asked).not.toContain("vault-info");
      await deps.getNote("r1", { links: true });
      await deps.getNote("r1", { links: true });
      expect(asked.filter((n) => n === "vault-info")).toHaveLength(1);
    });
  });
  it("listPaths passes path_prefix cleanly so folder-scoped plain lists never truncate past 500 newer vault records", async () => {
    const { createRouter } = await import("../../../src/applet/router");
    const { createVaultModule } = await import("../../../src/applet/modules/vault");
    const records: Record<string, unknown>[] = [];
    for (let i = 0; i < 600; i++) {
      const hh = String(Math.floor(i / 60)).padStart(2, "0"), mm = String(i % 60).padStart(2, "0");
      records.push({ id: `j-${i}`, path: `Journal/Entry ${i}`, extension: "md", updatedAt: `2026-12-10T${hh}:${mm}:00Z` });
    }
    for (let i = 0; i < 40; i++) {
      const mm = String(i).padStart(2, "0");
      records.push({ id: `r-${i}`, path: `Recipes/Dish ${mm}`, extension: "md", updatedAt: `2026-10-01T00:${mm}:00Z` });
    }
    for (let i = 0; i < 15; i++) {
      const mm = String(i).padStart(2, "0");
      records.push({ id: `n-${i}`, path: `Notes/Memo ${mm}`, extension: "md", updatedAt: `2026-09-01T00:${mm}:00Z` });
    }
    const calls: Record<string, unknown>[] = [];
    const deps = mcpVaultDeps(async (name, args) => {
      expect(name).toBe("query-records");
      calls.push(args);
      const prefix = typeof args.path_prefix === "string" ? args.path_prefix : "";
      const limit = typeof args.limit === "number" ? args.limit : 500;
      return records
        .filter((r) => !prefix || String(r.path).toLowerCase().startsWith(prefix.toLowerCase()))
        .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
        .slice(0, limit);
    });
    const router = createRouter([createVaultModule(deps)]);
    const get = async (grant: string[], path: string) => {
      const res = await router.call("vault", "fetch", { method: "GET", path, headers: {}, body: null }, { "vault.read": grant }, { charge() {}, closed: () => false }) as { status: number; body: string };
      return { status: res.status, body: JSON.parse(res.body) };
    };
    const r = await get(["Recipes/"], "/api/notes");
    expect(r.status).toBe(200);
    expect(r.body).toHaveLength(40);
    expect(calls[0]).toMatchObject({ path_prefix: "Recipes/", order_by: "updated_at", sort: "desc", limit: 500 });

    // Multi-folder grant queries each folder prefix; root grant [""] omits path_prefix
    calls.length = 0;
    const both = await get(["Recipes/", "Notes/"], "/api/notes?limit=100");
    expect(both.body).toHaveLength(55);
    expect(calls.map((c) => c.path_prefix)).toEqual(["Recipes/", "Notes/"]);

    calls.length = 0;
    const root = await get([""], "/api/notes?limit=20");
    expect(root.body).toHaveLength(20);
    expect("path_prefix" in calls[0]!).toBe(false);
  });
});

describe("the payload a connector puts in the view", () => {
  const good = { v: 1 as const, vault: "demo", record: { id: "01X", path: "Applets/People", extension: "tsx", tags: ["applet"], fields: { applet: {} } }, code: "export default () => null;", approval: { code: "tsx:ab", scope: "s", subject: { hub: "https://hub.example", vault: "demo", record: "01X", applet: "people" } } };
  it("round-trips through the page, and code can't close its script", () => {
    const html = withPayload("<!doctype html><html><head></head><body></body></html>", { ...good, code: "</script><script>alert(1)</script>" });
    expect(html).not.toContain("</script><script>alert");
    const json = /<script type="application\/json" id="parachute-applet">(.*?)<\/script>/.exec(html)![1];
    expect(parsePayload(JSON.parse(json))).toMatchObject({ ok: true, payload: { code: "</script><script>alert(1)</script>" } });
  });
  it("anything else is refused with words", () => {
    expect(parsePayload(null).ok).toBe(false);
    expect(parsePayload({ ...good, v: 3 }).ok).toBe(false);
    // version 2 is a folder applet: it needs its files
    expect(parsePayload({ ...good, v: 2 }).ok).toBe(false);
    expect(parsePayload({ ...good, approval: {} }).ok).toBe(false);
  });
});

describe("a folder applet's payload (version 2)", () => {
  const good = { v: 2 as const, vault: "demo", record: { id: "01X", path: "Applets/Reading", extension: "tsx", tags: ["applet"], fields: { applet: {} } }, approval: { code: "tsx:ab", scope: "s", subject: { hub: "https://hub.example", vault: "demo", record: "01X", applet: "reading" } } };
  const main = `import { Shelf } from "./shelf";\nimport "./styles.css";\nexport default () => <Shelf />;`;
  const shelf = `import { label } from "./format";\nexport const Shelf = () => <p className="shelf">{label("ok")}</p>;`;
  const format = `export const label = (s) => s.toUpperCase();`;
  const css = `.shelf { color: red; }`;
  const files = [{ id: "./shelf", extension: "tsx" as const, code: shelf }, { id: "./styles.css", extension: "css" as const, code: css }, { id: "./format", extension: "jsx" as const, code: format }];
  it("its files are read: plain files of its own, CSS by name, at most 24, each once", () => {
    expect(parsePayload({ ...good, code: main, files })).toMatchObject({ ok: true, payload: { v: 2, files } });
    for (const bad of [[], [{ ...files[0], id: "../shelf" }], [{ ...files[0], id: "./a/b" }], [{ ...files[1], extension: "tsx" }], [{ ...files[0], extension: "css" }], [files[0], files[0]], [{ ...files[0], code: 1 }],
      Array.from({ length: 25 }, (_, i) => ({ id: `./f${i}`, extension: "tsx", code: "" }))]) {
      expect(parsePayload({ ...good, code: main, files: bad }).ok).toBe(false);
    }
    // a version 1 payload carries no files
    expect(parsePayload({ ...good, v: 1, code: main, files }).ok).toBe(false);
  });
  it("its hash is the one the app gives the same records when it approves them (resolveImports.ts readFiles)", async () => {
    const rows = [
      { path: "Applets/Reading/shelf", extension: "tsx", content: shelf },
      { path: "Applets/Reading/styles", extension: "css", content: css },
      { path: "Applets/Reading/format", extension: "jsx", content: format },
      { path: "Applets/Reading/notes", extension: "md", content: "beside it, not imported" },
    ];
    const rec = { key: "demo", vault: "demo", issuer: "https://hub.example", own: true } as unknown as VaultRecord;
    const app = await readFiles(rec, main, "Applets/Reading", async () => rows);
    if (!app.ok) throw new Error(app.error);
    expect(app.imports.map((i) => i.id)).toEqual(files.map((f) => f.id));
    const view = await fileModules({ files });
    expect(await compositeHash("tsx", main, view)).toBe(await compositeHash("tsx", main, app.imports));
    // and a change to any one file is a different hash
    expect(await compositeHash("tsx", main, await fileModules({ files: [files[0], { ...files[1], code: `${css} ` }, files[2]] }))).not.toBe(await compositeHash("tsx", main, view));
  });
});
