// Red-first unit tests for T-625 structured data detection, RFC 4180 CSV parser & sorter,
// YAML & JSON parsers/validators, and code/app-owned security boundaries.
import { describe, expect, it } from "vitest";
import {
  formatJsonText,
  isNumericColumn,
  parseCsv,
  parseJsonText,
  parseYamlText,
  sortCsvRows,
  structuredBadge,
  structuredFormatOf,
  validateStructured,
} from "./structured";
import { isAppOwn, isCodeNote } from "./notes";

describe("structuredFormatOf: clean extension detection", () => {
  it("recognizes csv, yaml, yml, and json case-insensitively from record.extension", () => {
    expect(structuredFormatOf({ extension: "csv" })).toBe("csv");
    expect(structuredFormatOf({ extension: "CSV" })).toBe("csv");
    expect(structuredFormatOf({ extension: ".csv" })).toBe("csv");
    expect(structuredFormatOf({ extension: "yaml" })).toBe("yaml");
    expect(structuredFormatOf({ extension: "yml" })).toBe("yaml");
    expect(structuredFormatOf({ extension: "YML" })).toBe("yaml");
    expect(structuredFormatOf({ extension: ".YAML" })).toBe("yaml");
    expect(structuredFormatOf({ extension: "json" })).toBe("json");
    expect(structuredFormatOf({ extension: "JSON" })).toBe("json");
  });

  it("leaves .md, .mdx, plain notes, and other extensions unmarked (null)", () => {
    expect(structuredFormatOf({ extension: "md", path: "Notes/Plan" })).toBeNull();
    expect(structuredFormatOf({ extension: "mdx", path: "Notes/Doc" })).toBeNull();
    expect(structuredFormatOf({ extension: "MD", path: "Notes/about.json" })).toBeNull();
    expect(structuredFormatOf({ extension: "txt", path: "Notes/readme" })).toBeNull();
    expect(structuredFormatOf({ extension: "tsx", path: "Applets/Vault" })).toBeNull();
    expect(structuredFormatOf({ path: "Notes/Plain" })).toBeNull();
  });

  it("falls back to path suffix only when extension is absent", () => {
    expect(structuredFormatOf({ path: "Data/expenses.csv" })).toBe("csv");
    expect(structuredFormatOf({ path: "Config/app.yaml" })).toBe("yaml");
    expect(structuredFormatOf({ path: "Config/app.yml" })).toBe("yaml");
    expect(structuredFormatOf({ path: "Data/items.json" })).toBe("json");
    expect(structuredFormatOf({ extension: "md", path: "Notes/example.csv" })).toBeNull();
  });

  it("formats uppercase badges cleanly", () => {
    expect(structuredBadge("csv")).toBe("CSV");
    expect(structuredBadge("yaml")).toBe("YAML");
    expect(structuredBadge("json")).toBe("JSON");
  });
});

describe("security boundary: isCodeNote & isAppOwn", () => {
  it("blocks code extensions (.tsx, .jsx, .html, .css, .js, .ts) and applets", () => {
    for (const ext of ["tsx", "jsx", "html", "css", "js", "ts"]) {
      expect(isCodeNote({ path: `Code/file`, extension: ext }), ext).toBe(true);
    }
    // a path says code for html, tsx and jsx (as before); a path comes from a name, so not for css, js or ts
    for (const ext of ["tsx", "jsx", "html"]) expect(isCodeNote({ path: `Code/file.${ext}` }), `.${ext}`).toBe(true);
    expect(isCodeNote({ path: "Notes/Tool", extension: "md", tags: ["applet"] })).toBe(true);
  });

  it("leaves a markdown note named like a script alone (its path comes from its name)", () => {
    for (const path of ["Notes/Learning Next.js", "Notes/Node.js", "Notes/Notes on Deno.ts", "Notes/main.css"])
      expect(isCodeNote({ path, extension: "md", tags: [] }), path).toBe(false);
  });

  it("blocks app-owned / Tier 0 / Tier 1 structured records", () => {
    expect(isAppOwn({ path: ".parachute/notes-meta/01ABC.yaml", extension: "yaml" })).toBe(true);
    expect(isAppOwn({ path: "Parachute/Approvals/hub/home/01ABC", extension: "json" })).toBe(true);
    expect(isAppOwn({ path: "Parachute/Keys/main", extension: "yaml" })).toBe(true);
    expect(isAppOwn({ path: "Parachute/Settings", extension: "json" })).toBe(true);
  });

  it("allows regular user .csv, .yaml, and .json records", () => {
    for (const r of [
      { path: "Data/expenses", extension: "csv", tags: [] },
      { path: "Config/deploy", extension: "yaml", tags: [] },
      { path: "Config/ci", extension: "yml", tags: [] },
      { path: "Data/schema", extension: "json", tags: [] },
    ]) {
      expect(isCodeNote(r), r.path).toBe(false);
      expect(isAppOwn(r), r.path).toBe(false);
    }
  });
});

describe("RFC 4180 CSV parser & numeric-aware sorting", () => {
  it("parses quoted fields, embedded commas, escaped double quotes, CRLF/LF, and newlines inside quotes", () => {
    const csv = [
      'Name,Notes,Amount',
      '"Smith, Jane","Said ""hello""\nsecond line",12.50',
      'Bob,"plain, value",3',
      '"Multi\r\nRow","Line A\r\nLine B",100',
    ].join("\r\n") + "\r\n";

    const res = parseCsv(csv);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.headers).toEqual(["Name", "Notes", "Amount"]);
    expect(res.rows).toEqual([
      ["Smith, Jane", 'Said "hello"\nsecond line', "12.50"],
      ["Bob", "plain, value", "3"],
      ["Multi\nRow", "Line A\nLine B", "100"],
    ]);
  });

  it("handles UTF-8 BOM, empty input, and header-only single-row CSV gracefully", () => {
    expect(parseCsv("")).toEqual({ ok: true, headers: [], rows: [] });
    expect(parseCsv("   \n  ")).toEqual({ ok: true, headers: [], rows: [] });
    expect(parseCsv("\uFEFFa,b,c\n")).toEqual({ ok: true, headers: ["a", "b", "c"], rows: [] });
    expect(parseCsv("col1,col2")).toEqual({ ok: true, headers: ["col1", "col2"], rows: [] });
  });

  it("reports line number on unclosed quotes and malformed quoting", () => {
    const bad1 = parseCsv('a,b\n1,"unclosed\n2,3');
    expect(bad1.ok).toBe(false);
    if (!bad1.ok) {
      expect(bad1.line).toBe(2);
      expect(bad1.error).toMatch(/unclosed quote/i);
    }

    const bad2 = parseCsv('a,b\n"ok"trailing,2');
    expect(bad2.ok).toBe(false);
    if (!bad2.ok) {
      expect(bad2.line).toBe(2);
      expect(bad2.error).toMatch(/closing quote/i);
    }

  });

  it("reads a quote inside an unquoted field as itself, and a blank line as no row", () => {
    expect(parseCsv('size,price\n12" pizza,9\n5\'10",1')).toEqual({ ok: true, headers: ["size", "price"], rows: [['12" pizza', "9"], ["5'10\"", "1"]] });
    expect(parseCsv("a,b\n\n1,2\r\n\r\n3,4\n\n")).toEqual({ ok: true, headers: ["a", "b"], rows: [["1", "2"], ["3", "4"]] });
    // an empty quoted field on its own line is a row: only a line with nothing on it isn't
    expect(parseCsv('a\n""\nx')).toEqual({ ok: true, headers: ["a"], rows: [[""], ["x"]] });
  });

  it("sorts numeric columns numerically and text columns alphabetically, keeping empty cells last", () => {
    const rows = [
      ["Cherry", "10", "$20.00"],
      ["apple", "2", "$5.50"],
      ["Banana", "-3.5", ""],
      ["date", "100", "$1,200.00"],
    ];
    expect(isNumericColumn(rows, 0)).toBe(false);
    expect(isNumericColumn(rows, 1)).toBe(true);
    expect(isNumericColumn(rows, 2)).toBe(true);

    expect(sortCsvRows(rows, 1, "asc").map((r) => r[1])).toEqual(["-3.5", "2", "10", "100"]);
    expect(sortCsvRows(rows, 1, "desc").map((r) => r[1])).toEqual(["100", "10", "2", "-3.5"]);
    expect(sortCsvRows(rows, 0, "asc").map((r) => r[0])).toEqual(["apple", "Banana", "Cherry", "date"]);
    expect(sortCsvRows(rows, 2, "asc").map((r) => r[2])).toEqual(["$5.50", "$20.00", "$1,200.00", ""]);
    expect(sortCsvRows(rows, 2, "desc").map((r) => r[2])).toEqual(["$1,200.00", "$20.00", "$5.50", ""]);
  });

  it("does not treat ISO dates as numeric columns", () => {
    const rows = [["2026-01-02"], ["2026-12-01"], ["2026-02-15"]];
    expect(isNumericColumn(rows, 0)).toBe(false);
  });
});

describe("YAML & JSON parsers, formatter, and unified validator", () => {
  it("parses valid YAML including nested mappings, sequences, scalars, and multi-doc", () => {
    const res = parseYamlText("title: Garden\ncount: 4\nactive: true\nnote: null\nitems:\n  - beans\n  - squash\n");
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value).toEqual({ title: "Garden", count: 4, active: true, note: null, items: ["beans", "squash"] });

    const multi = parseYamlText("a: 1\n---\nb: 2\n");
    expect(multi.ok).toBe(true);
    if (multi.ok) {
      expect(multi.multiDoc).toBe(true);
      expect(multi.value).toEqual([{ a: 1 }, { b: 2 }]);
    }
  });

  it("reports clear line-numbered errors for invalid YAML", () => {
    const bad = parseYamlText("name: ok\nbad: [1, 2\nnext: 3\n");
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.error.length).toBeGreaterThan(0);
      expect(bad.line).toBeTypeOf("number");
    }
  });

  it("parses valid JSON, rejects invalid JSON, and pretty-prints via formatJsonText", () => {
    const ok = parseJsonText('{"b":2,"a":[1,true,null]}');
    expect(ok).toEqual({ ok: true, value: { b: 2, a: [1, true, null] } });

    const bad = parseJsonText('{"a": 1,}');
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.length).toBeGreaterThan(0);

    const fmt = formatJsonText('{"a":1,"b":[2,3]}');
    expect(fmt).toEqual({ ok: true, formatted: '{\n  "a": 1,\n  "b": [\n    2,\n    3\n  ]\n}' });

    const badFmt = formatJsonText("{bad");
    expect(badFmt.ok).toBe(false);
  });

  it("validateStructured dispatches cleanly for csv, yaml, and json", () => {
    expect(validateStructured("json", '{"ok":true}').ok).toBe(true);
    expect(validateStructured("json", "{oops").ok).toBe(false);
    // an empty record saves, whatever its format
    for (const f of ["json", "yaml", "csv"] as const) expect(validateStructured(f, " \n").ok, f).toBe(true);
    expect(validateStructured("yaml", "k: v\n").ok).toBe(true);
    expect(validateStructured("yaml", "a: [1, 2\n").ok).toBe(false);
    expect(validateStructured("csv", "a,b\n1,2\n").ok).toBe(true);
    expect(validateStructured("csv", 'a,b\n"unclosed,2').ok).toBe(false);
  });
});
