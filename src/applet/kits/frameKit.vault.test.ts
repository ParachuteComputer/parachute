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
  createRecord(o: unknown): Promise<{ id: string; path: string }>;
  createRecords(list: unknown[]): Promise<{ id: string; path: string; fields?: Record<string, unknown> }[]>;
  updateRecord(id: string, o: unknown): Promise<unknown>;
  updateRecords(list: unknown[]): Promise<{ id: string; path: string; fields?: Record<string, unknown> }[]>;
};

function frame() {
  const manifest = (() => { const r = parseManifest(RECIPES); if (!r.ok) throw new Error(r.error); return r.manifest; })();
  const notes: VaultNote[] = [{ id: "r1", path: "Recipes/Toast", content: "toast", tags: ["recipe"], updatedAt: "2026-11-02" }];
  const created: string[] = [];
  const vault: VaultDeps = {
    async listPaths() { return notes.map((n) => ({ id: n.id, path: n.path ?? null, extension: "md", updatedAt: n.updatedAt })); },
    async getNote(ref) { const n = notes.find((x) => x.id === ref || x.path === ref); if (!n) throw new Error("missing"); return n; },
    async search() { return []; },
    async create(path, content, tags) { created.push(path); const n = { id: `n${notes.length + 1}`, path, content, tags, metadata: {}, updatedAt: "2026-11-15" }; notes.push(n); return n; },
    async save(id) { return notes.find((x) => x.id === id)!; },
  };
  const router = createRouter([createVaultModule(vault, { opens: [{ type: "recipe", path: "Recipes/" }] })]);
  const dom = new JSDOM("<!doctype html><body></body>", { runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window as unknown as Window & typeof globalThis & { eval(s: string): unknown };
  const deliver = (data: unknown) => { const ev = new w.MessageEvent("message", { data }); Object.defineProperty(ev, "source", { value: shell }); w.dispatchEvent(ev); };
  const session = createSession({ post: (m) => setTimeout(() => deliver(m), 0), router, grant: resolvedOf(manifest) });
  const shell = { postMessage: (m: never) => { if ((m as { pfr?: number }).pfr === 1) session.handle(JSON.parse(JSON.stringify(m))); } }; // (a copy, as a real postMessage gives)
  Object.defineProperty(w, "parent", { value: shell, configurable: true });
  Object.assign(w, { TextEncoder, TextDecoder, Response, __UniVC: { VaultClient } });
  w.eval(FRAME_KIT);
  deliver({ uni: 1, event: "ready", data: { contract: 1, saved: {} } });
  return { vc: (w as unknown as { parachute: { vault: Vc } }).parachute.vault, created };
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
    expect(await vc.queryRecords({ pathPrefix: "Recipes/" })).toEqual([expect.objectContaining({ path: "Recipes/Toast" })]);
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
});
