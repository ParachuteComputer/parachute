// Moving notes (vault/move.ts): within a vault a new path (the same note); into another a copy, and only then the
// original deleted; a folder one note at a time, stopping at the first that fails. The vaults' API is the one thing
// stood in for (a small store per vault).
import { describe, expect, it } from "vitest";
import { moveFolder, moveRecord, type Req } from "./move";

type Rec = { id: string; path: string; body: string; fields: Record<string, unknown>; types: string[]; tags: string[]; updatedAt: string };
function vaults(seed: Record<string, Rec[]>, failCreate = (_: string) => false) {
  const db = new Map(Object.entries(seed).map(([k, v]) => [k, [...v]]));
  const log: string[] = [];
  let n = 0;
  const req: Req = async (vault, method, path, body) => {
    log.push(`${method} ${vault} ${path.split("?")[0]}`);
    const rows = db.get(vault)!;
    const id = decodeURIComponent(path.split("?")[0].split("/")[2] ?? "");
    if (method === "GET" && id) { const r = rows.find((x) => x.id === id); if (!r) throw Object.assign(new Error("not found"), { status: 404 }); return r; }
    if (method === "GET") { const p = new URLSearchParams(path.split("?")[1]).get("path_prefix") ?? ""; return rows.filter((r) => r.path.startsWith(p)); }
    if (method === "PATCH") { const r = rows.find((x) => x.id === id)!; r.path = (body as { path: string }).path; r.updatedAt = "later"; return r; }
    if (method === "POST") { const b = body as Rec; if (failCreate(b.path)) throw new Error("refused"); const r = { ...b, id: `new${++n}`, updatedAt: "now" }; rows.push(r); return r; }
    if (method === "DELETE") { db.set(vault, rows.filter((x) => x.id !== id)); return null; }
    throw new Error("unexpected");
  };
  return { db, log, req };
}
const rec = (id: string, path: string): Rec => ({ id, path, body: `words of ${path}`, fields: { n: 1 }, types: ["recipe"], tags: ["x"], updatedAt: "t0" });
const R = { from: "records", to: "records" } as const;

describe("moveRecord", () => {
  it("within a vault: the same note at a new path", async () => {
    const v = vaults({ k: [rec("a", "Loose")] });
    expect(await moveRecord(v.req, R, "k", "a", "k", "Recipes/Loose", "t0")).toEqual({ id: "a" });
    expect(v.db.get("k")!.map((r) => r.path)).toEqual(["Recipes/Loose"]);
  });
  it("into another vault: its words, fields, types and tags there, and only then the original deleted", async () => {
    const v = vaults({ k: [rec("a", "Loose")], p: [] });
    const r = await moveRecord(v.req, R, "k", "a", "p", "Loose", "t0");
    expect(v.db.get("k")).toEqual([]);
    expect(v.db.get("p")!.map((x) => [x.id, x.path, x.body, x.types, x.tags, x.fields])).toEqual([[r.id, "Loose", "words of Loose", ["recipe"], ["x"], { n: 1 }]]);
    expect(v.log.indexOf("POST p /records")).toBeLessThan(v.log.indexOf("DELETE k /records/a"));
  });
  it("a copy the other vault refuses deletes nothing", async () => {
    const v = vaults({ k: [rec("a", "Loose")], p: [] }, () => true);
    await expect(moveRecord(v.req, R, "k", "a", "p", "Loose")).rejects.toThrow();
    expect(v.db.get("k")!.length).toBe(1);
    expect(v.log.some((l) => l.startsWith("DELETE"))).toBe(false);
  });
  it("a note changed since it was opened isn't moved", async () => {
    const v = vaults({ k: [rec("a", "Loose")], p: [] });
    await expect(moveRecord(v.req, R, "k", "a", "p", "Loose", "older")).rejects.toThrow(/changed/);
    expect(v.db.get("k")!.length).toBe(1);
  });
});

describe("moveFolder", () => {
  it("moves each note under the folder, keeping where it sits in it, and nothing outside it", async () => {
    const v = vaults({ k: [rec("a", "Recipes/Bread"), rec("b", "Recipes/Cakes/Lemon"), rec("c", "Recipes2/Other"), rec("d", "Loose")], p: [] });
    expect(await moveFolder(v.req, R, "k", "Recipes", "p")).toEqual({ moved: 2, left: 0 });
    expect(v.db.get("p")!.map((r) => r.path).sort()).toEqual(["Bread", "Cakes/Lemon"]);
    expect(v.db.get("k")!.map((r) => r.path).sort()).toEqual(["Loose", "Recipes2/Other"]);
  });
  it("stops at the first that fails and says how many moved; the rest stay", async () => {
    const v = vaults({ k: [rec("a", "Recipes/Bread"), rec("b", "Recipes/Cake")], p: [] }, (p) => p === "Cake");
    const r = await moveFolder(v.req, R, "k", "Recipes", "p");
    expect([r.moved, r.left]).toEqual([1, 1]);
    expect(v.db.get("k")!.map((x) => x.path)).toEqual(["Recipes/Cake"]);
  });
});
