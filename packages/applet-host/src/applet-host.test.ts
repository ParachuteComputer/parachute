// The view's parsers: what the vault module's query words become, how a host's answer is read (a refusal in core's one
// shape, an older door's JSON-RPC error, a reply), and what payload a connector may hand the view. The whole view runs
// end to end in the MCP Apps reference host (e2e/run.mjs).
import { describe, expect, it } from "vitest";
import { fieldsFilter, mcpVaultDeps, noteOf, Refusal } from "./mcpVault";
import { replyOf } from "./host";
import { parsePayload, withPayload } from "./payload";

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
    expect(parsePayload({ ...good, v: 2 }).ok).toBe(false);
    expect(parsePayload({ ...good, approval: {} }).ok).toBe(false);
  });
});
