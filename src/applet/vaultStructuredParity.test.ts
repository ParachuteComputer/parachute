// Vault's copy of the structured-record readers (applets/vault/structured.tsx: an applet can't import the app's code)
// and the app's (src/vault/structured.ts, NoteEdit's parse gate) read every input the same: what Vault shows as broken,
// NoteEdit refuses to save, and the other way round.
import React from "react";
import * as JSXRuntime from "react/jsx-runtime";
import { describe, expect, it } from "vitest";
import { loadFolderApplet } from "./folderApplet.testlib";
import * as app from "../vault/structured";

const applet = await loadFolderApplet("vault", (id) => (id === "react" ? React : id === "react/jsx-runtime" ? JSXRuntime : {}), "structured") as unknown as typeof app;
// the two name a problem `issue` (Vault) and `error` (the app): the same words either way
const same = (r: { ok: boolean } & Record<string, unknown>) => (r.ok ? r : { ok: false, says: r.issue ?? r.error });

const CSV = ["", "a,b\n1,2\n", "a,b\r\n1,2\r\n", 'a\n"x, ""y"""\n', 'a,b\n"line\nbreak",2', 'a\n"open', 'a\n"x"y\n', 'size\n12" pizza\n', "a,b\n\n1,2\n\n", "\uFEFFa\n1"];
const JSONS = ["", "{}", '{"a":1}', '{"a":1,}', "[1,\n2,\n]", "nope"];
const YAMLS = ["", "a: 1", "a: [1, 2", "a: 1\n---\nb: 2", "a:\n  - x\n - y", "key: value: other"];

describe("Vault's readers and the app's read the same", () => {
  it("CSV", () => { for (const t of CSV) expect(same(applet.parseCsv(t) as never), JSON.stringify(t)).toEqual(same(app.parseCsv(t) as never)); });
  it("JSON", () => { for (const t of JSONS) expect(same(applet.parseJsonText(t) as never), t).toEqual(same(app.parseJsonText(t) as never)); });
  it("YAML", () => { for (const t of YAMLS) expect(same(applet.parseYamlText(t) as never), t).toEqual(same(app.parseYamlText(t) as never)); });
  it("the parse gate and the format badge", () => {
    for (const [f, t] of [["csv", 'a\n"open'], ["json", '{"a":1,}'], ["yaml", "a: [1"], ["json", "{}"], ["json", ""], ["json", "  \n"]] as const) {
      const a = applet.validateStructured(f, t) as { ok: boolean; issue?: string }, b = app.validateStructured(f, t);
      expect(a.ok, t).toBe(b.ok);
      if (!a.ok && !b.ok) expect(a.issue).toBe(b.error);
    }
    for (const r of [{ extension: "CSV" }, { extension: "yml" }, { extension: "md" }, { path: "Data/x.json" }, { extension: "" }])
      expect(applet.structuredFormatOf(r), JSON.stringify(r)).toBe(app.structuredFormatOf(r));
  });
});
