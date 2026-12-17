// A write the app refuses, as the applet hears it: the real kit (with surface-client's VaultClient, as the frame has it)
// in a window of its own, its requests carried to the real session and vault module. 11-29 walk: an applet that gave a
// record a type its card didn't name heard "Vault rejected the token (403)", and the AI that wrote it couldn't tell why.
import { describe, expect, it } from "vitest";
// @ts-expect-error jsdom ships no types; vitest's own environment uses it the same way
import { JSDOM } from "jsdom";
import { VaultClient } from "@openparachute/surface-client/vault-client";
import { FRAME_KIT } from "./frameKit";
import { createSession } from "../session";
import { createRouter } from "../router";
import { createVaultModule, type VaultDeps, type VaultNote } from "../modules/vault";
import { parseManifest } from "../manifest";
import { resolvedOf } from "../discovery";
import { RECIPES } from "../fixtures";

type Vc = {
  queryRecords(o: unknown): Promise<unknown[]>;
  createRecord(o: unknown): Promise<{ id: string; path: string; fields?: Record<string, unknown> }>;
  createRecords(list: unknown[]): Promise<{ id: string; path: string; fields?: Record<string, unknown> }[]>;
  updateRecord(id: string, o: unknown): Promise<{ id: string; path: string; fields?: Record<string, unknown> }>;
  updateRecords(list: unknown[]): Promise<{ id: string; path: string; fields?: Record<string, unknown> }[]>;
  aggregate(q: unknown): Promise<unknown>;
  link(sourceId: string, targetId: string, relationship: string): Promise<{ id: string; path: string; fields?: Record<string, unknown>; links?: unknown[] }>;
  unlink(sourceId: string, targetId: string, relationship?: string): Promise<{ id: string; path: string; fields?: Record<string, unknown>; links?: unknown[] }>;
};

function frame() {
  const manifest = (() => { const r = parseManifest(RECIPES); if (!r.ok) throw new Error(r.error); return r.manifest; })();
  const notes: VaultNote[] = [
    { id: "r1", path: "Recipes/Toast", content: "toast", tags: ["recipe"], metadata: {}, updatedAt: "2026-11-02" },
    { id: "r2", path: "Recipes/Butter", content: "butter", tags: ["recipe"], metadata: {}, updatedAt: "2026-11-02" },
  ];
  const created: string[] = [];
  const linkMutations: unknown[] = [];
  const vault: VaultDeps = {
    async listPaths() { return notes.map((n) => ({ id: n.id, path: n.path ?? null, extension: "md", updatedAt: n.updatedAt })); },
    async getNote(ref) { const n = notes.find((x) => x.id === ref || x.path === ref); if (!n) throw new Error("missing"); return n; },
    async search() { return []; },
    async aggregate(_prefix, q) { return q.groupBy ? [{ group: "recipe", value: notes.length }] : [{ group: null, value: notes.length }]; },
    async create(path, content, tags, more) { created.push(path); const n = { id: `n${notes.length + 1}`, path, content, tags, metadata: more?.metadata ?? {}, updatedAt: "2026-11-15" }; notes.push(n); return n; },
    async save(id, _content, _at, more) {
      if (more?.links) linkMutations.push(more.links);
      const n = notes.find((x) => x.id === id)!;
      if (more?.metadata) n.metadata = { ...n.metadata, ...more.metadata };
      return n;
    },
  };
  const router = createRouter([createVaultModule(vault, { opens: [{ type: "recipe", path: "Recipes/" }] })]);
  const dom = new JSDOM("<!doctype html><body></body>", { runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window as unknown as Window & typeof globalThis & { eval(s: string): unknown };
  const deliver = (data: unknown) => { const ev = new w.MessageEvent("message", { data }); Object.defineProperty(ev, "source", { value: shell }); w.dispatchEvent(ev); };
  const session = createSession({ post: (m) => setTimeout(() => deliver(m), 0), router, grant: resolvedOf(manifest) });
  const shell = { postMessage: (m: never) => {
    const o = m as { pfr?: number; uni?: number; bytes?: ArrayBuffer };
    if (o.pfr === 1) {
      // Preserve ArrayBuffer payloads beside JSON envelope (for >4 KB writes)
      const copy = JSON.parse(JSON.stringify({ ...o, bytes: undefined })) as Record<string, unknown>;
      if (o.bytes) copy.bytes = o.bytes;
      session.handle(copy);
    } else if (o.uni === 1) {
      session.handle(JSON.parse(JSON.stringify(o)));
    }
  } }; // (a copy, as a real postMessage gives)
  Object.defineProperty(w, "parent", { value: shell, configurable: true });
  Object.assign(w, { TextEncoder, TextDecoder, Response, __UniVC: { VaultClient } });
  w.eval(FRAME_KIT);
  deliver({ uni: 1, event: "ready", data: { contract: 1, saved: {} } });
  return { vc: (w as unknown as { parachute: { vault: Vc } }).parachute.vault, created, linkMutations };
}

describe("a refused write says why, in the guide's words", () => {
  it("a type or tag the card doesn't name for the folder: name it in fields.opens", async () => {
    const { vc, created } = frame();
    for (const o of [{ types: ["firing"] }, { tags: ["firing"] }]) {
      const e = await vc.createRecord({ path: "Recipes/Kiln", body: "x", ...o }).then(() => null, (x: unknown) => x as { message: string; status: number; code: string });
      expect(e?.message).toBe("This applet's card doesn't let it give a record that type or tag: name it in fields.opens for this folder");
      expect(e).toMatchObject({ status: 403, code: "not_granted" });
    }
    const e = await vc.updateRecord("r1", { if_updated_at: "2026-11-02", types: { add: ["firing"] } }).then(() => null, (x: unknown) => x as { message: string });
    expect(e?.message).toMatch(/name it in fields\.opens/);
    // one of the app's own names: no card can name it, so the message doesn't send the AI to fields.opens
    const own = await vc.createRecord({ path: "Recipes/Kiln", body: "x", tags: ["applet"] }).then(() => null, (x: unknown) => x as { message: string });
    expect(own?.message).toMatch(/the app's own names/);
    expect(created).toEqual([]);
  });
  it("a folder it may not add to: says so, not a token", async () => {
    const { vc } = frame();
    const e = await vc.createRecord({ path: "Journal/Today", body: "x" }).then(() => null, (x: unknown) => x as { message: string; status: number; code: string });
    expect(e).toMatchObject({ status: 403, code: "out_of_scope" });
    expect(e?.message).toMatch(/^That path is not in a folder this applet may add to/);
  });
  it("a read of a folder outside its card: out_of_scope in words, not a token (T-700 R2)", async () => {
    const { vc } = frame();
    const e = await vc.queryRecords({ pathPrefix: "Private/" }).then(() => null, (x: unknown) => x as { message: string; status: number; code: string });
    expect(e).toMatchObject({ status: 403, code: "out_of_scope" });
    expect(e?.message).toBe("That folder is not one this applet may read: its card's access gives it read on its folders");
    expect(await vc.queryRecords({ pathPrefix: "Recipes/" })).toEqual(expect.arrayContaining([expect.objectContaining({ path: "Recipes/Toast" })]));
  });
  it("what the card allows still lands, its type the folder's", async () => {
    const { vc, created } = frame();
    expect(await vc.createRecord({ path: "Recipes/Soup", body: "x", types: ["recipe"] })).toMatchObject({ path: "Recipes/Soup" });
    expect(created).toEqual(["Recipes/Soup"]);
  });
  it("createRecords and updateRecords cross in one frame call and surface 403 refusals in the guide's words", async () => {
    const { vc, created } = frame();
    const made = await vc.createRecords([
      { path: "Recipes/A", body: "one", types: ["recipe"], fields: { n: 1 } },
      { path: "Recipes/B", body: "two", types: ["recipe"], fields: { n: 2 } },
    ]);
    expect(made.map((r) => r.path)).toEqual(["Recipes/A", "Recipes/B"]);
    expect(created).toEqual(["Recipes/A", "Recipes/B"]);
    const updated = await vc.updateRecords([
      { id: "r1", if_updated_at: "2026-11-02", fields: { rating: 5 } },
    ]);
    expect(updated).toHaveLength(1);
    const badCreate = await vc.createRecords([{ path: "Recipes/Kiln", body: "x", types: ["firing"] }]).then(() => null, (x: unknown) => x as { message: string; status: number; code: string });
    expect(badCreate?.message).toMatch(/name it in fields\.opens/);
    expect(badCreate).toMatchObject({ status: 403, code: "not_granted" });
    const badUpdate = await vc.updateRecords([{ id: "r1", if_updated_at: "2026-11-02", types: { add: ["firing"] } }]).then(() => null, (x: unknown) => x as { message: string; status: number; code: string });
    expect(badUpdate?.message).toMatch(/name it in fields\.opens/);
    expect(badUpdate).toMatchObject({ status: 403, code: "not_granted" });
  });
  it("surfaces descriptive 400 field validation errors and supports 1-level object arrays, 366-day arrays, aggregate, link, and unlink", async () => {
    const { vc, linkMutations } = frame();
    // 1-level object array + 366-day scalar array succeed through the real frame bridge
    const days = Array.from({ length: 366 }, (_, i) => `2026-d${i}`);
    const saved = await vc.updateRecord("r1", {
      if_updated_at: "2026-11-02",
      fields: { ingredients: [{ name: "flour", qty: "2 cups", checked: false }], days },
    });
    expect(saved.fields).toMatchObject({ ingredients: [{ name: "flour", qty: "2 cups", checked: false }] });
    expect((saved.fields?.days as string[])).toHaveLength(366);

    // 2-level nested object surfaces actionable field-named error message + code + status
    const nestedErr = await vc.updateRecord("r1", {
      if_updated_at: "2026-11-02",
      fields: { highlights: [{ quote: "hi", meta: { page: 1 } }] },
    }).then(() => null, (x: unknown) => x as { message: string; code: string; status: number });
    expect(nestedErr).toMatchObject({ code: "bad_params", status: 400 });
    expect(nestedErr?.message).toContain("highlights[0].meta");
    expect(nestedErr?.message).toMatch(/1 level deep/);

    // Folder-scoped aggregate through FRAME_KIT
    expect(await vc.aggregate({ pathPrefix: "Recipes/", op: "count" })).toEqual({ value: 2 });
    const badAgg = await vc.aggregate({ pathPrefix: "Journal/", op: "count" }).then(() => null, (x: unknown) => x as { code: string });
    expect(badAgg?.code).toBe("out_of_scope");

    // Typed link & unlink through FRAME_KIT
    const linked = await vc.link("r1", "r2", "pairs_with");
    expect(linked.id).toBe("r1");
    await vc.unlink("r1", "r2", "pairs_with");
    expect(linkMutations).toEqual([
      { add: [{ target: "r2", relationship: "pairs_with" }] },
      { remove: [{ target: "r2", relationship: "pairs_with" }] },
    ]);
  });
});
