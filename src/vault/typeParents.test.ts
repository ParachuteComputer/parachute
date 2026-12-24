// The parents of a record's types, as one record's read carries them (`type_parents`): the walk up them, and the read through the
// record door. The hub is faked here only as the network it is.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ancestorsOf, claimOf } from "../applet/opens";
import { forgetDoors, recordsFetch } from "./records";

const parents = (o: Record<string, string[]>) => (t: string) => o[t] ?? [];

describe("ancestorsOf", () => {
  it("lists them by how far up they are, each once, at its nearest", () => {
    expect(ancestorsOf(["vip"], parents({ vip: ["contact"], contact: ["person"] }))).toEqual([["contact"], ["person"]]);
    expect(ancestorsOf(["person", "figure"], parents({ figure: ["person"] }))).toEqual([]);
    expect(ancestorsOf(["figure"], parents({ figure: ["person", "work"], work: ["person", "thing"] }))).toEqual([["person", "work"], ["thing"]]);
    expect(ancestorsOf(["unknown"], parents({}))).toEqual([]);
    // a contact/work is a contact (opens.ts hasType), so it is what a contact is
    expect(ancestorsOf(["contact/work/old"], parents({ contact: ["person"] }))).toEqual([["person"]]);
  });
  it("ends on a cycle", () => {
    expect(ancestorsOf(["a"], parents({ a: ["b"], b: ["a"] }))).toEqual([["b"]]);
    expect(ancestorsOf(["a"], parents({ a: ["a"] }))).toEqual([]);
  });
});

describe("one record's read", () => {
  const V = "https://hub.example/vault/v/api", OPENS = [{ type: "person", path: "People/" }];
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const TREE = [{ name: "vip", parent_names: ["contact"] }, { name: "contact", parent_names: ["person"] }, { name: "person", parent_names: null }, { name: "a", parent_names: ["b"] }, { name: "b", parent_names: ["a"] }];
  let seen: string[] = [];
  const hub = (types: string[], tree: () => Response | Promise<Response> = () => json(200, TREE), more: object = {}) => recordsFetch((async (input: RequestInfo | URL, init?: RequestInit) => {
    const at = String(input).replace(V, "");
    seen.push(`${init?.method ?? "GET"} ${at}`);
    if (at.startsWith("/types")) return init?.method ? json(200, {}) : tree();
    if (at === "/vault") return json(200, { schema_version: 35 });
    const rec = { id: "m", path: "People/Mira", body: "b", fields: {}, tags: [], types, ...more };
    return json(200, at.startsWith("/records?") ? [rec] : rec);
  }) as typeof fetch);
  const read = async (f: typeof fetch, at = "/notes/m") => (await (await f(`${V}${at}`)).json()) as { path: string; tags: string[]; type_parents?: Record<string, string[]> | null };
  const asks = () => seen.filter((x) => x.startsWith("GET /types")).length;
  beforeEach(() => { forgetDoors(); seen = []; });

  it.each([["contact", { contact: ["person"] }], ["vip", { vip: ["contact"], contact: ["person"] }], ["contact/work", { contact: ["person"] }]])("a %s is claimed by an applet that opens person", async (type, parents) => {
    const n = await read(hub([type]));
    expect(n.tags).toEqual([type]);
    expect(n.type_parents).toEqual(parents);
    expect(claimOf(OPENS, n)).toEqual(OPENS[0]);
  });
  it("an unrelated type and a cycle claim nothing", async () => {
    expect(claimOf(OPENS, await read(hub(["recipe"])))).toBeNull();
    expect(claimOf(OPENS, await read(hub(["a"])))).toBeNull();
  });
  it("a type the person hid, which the hub lists only when asked, still has its parents", async () => {
    const f = hub(["vip"], () => json(200, TREE.filter((t) => t.name !== "contact" || seen.at(-1)!.includes("include_hidden=true"))));
    expect(claimOf(OPENS, await read(f))).toEqual(OPENS[0]);
  });
  it("what an answer says of itself is never taken: only the vault's types decide", async () => {
    for (const types of [["task"], [], ["parachute/applet"]]) {
      const n = await read(hub(types, undefined, { type_parents: { task: ["person"] } }));
      expect(n, types.join()).not.toHaveProperty("type_parents");
      expect(claimOf(OPENS, n)).toBeNull();
    }
    const [row] = await (await hub(["task"], undefined, { type_parents: { task: ["person"] } })(`${V}/notes?tag=task`)).json() as object[];
    expect(row).not.toHaveProperty("type_parents");
  });
  it("the vault's types are asked once for many reads, and never for a list, a plain note or Parachute's own record", async () => {
    const f = hub(["contact"]);
    await Promise.all([read(f), read(f)]); await read(f);
    expect(asks()).toBe(1);
    forgetDoors(); seen = [];
    await f(`${V}/notes?tag=contact`); await read(hub([])); await read(hub(["parachute/applet"]));
    expect(asks()).toBe(0);
  });
  it("types that can't be read leave the record as it is", async () => {
    for (const bad of [() => json(403, {}), () => json(200, { nope: 1 }), 
      ...[null, { name: 1 }, { name: "contact", parent_names: "person" }, { name: "contact", parent_names: ["person", 1] }].map((row) => () => json(200, [...TREE, row])), () => Promise.reject(new TypeError("offline"))]) {
      forgetDoors();
      const n = await read(hub(["contact"], bad));
      expect(n.path).toBe("People/Mira");
      // null: not known, so a tap doesn't decide on it (shell/frameDeps.ts vaultAtTap)
      expect(n.type_parents).toBeNull();
    }
  });
  it("an answer that can't be read leaves what was known", async () => {
    let tree: unknown[] = TREE;
    const f = hub(["contact"], () => json(200, tree));
    await read(f);
    tree = [{ name: "contact", parent_names: "person" }];
    vi.useFakeTimers({ now: Date.now() + 61_000, toFake: ["Date"] });
    try {
      await read(f);
      await vi.waitFor(() => expect(asks()).toBe(2));
      expect((await read(f)).type_parents).toEqual({ contact: ["person"] });
    } finally { vi.useRealTimers(); }
  });
  it("types that fail, or are slow to come, don't hold up each read", async () => {
    let f = hub(["contact"], () => json(403, {}));
    await read(f); await read(f);
    expect(asks()).toBe(1);
    // later, the hub well again: the first read waits for the answer, and has it
    vi.useFakeTimers({ now: Date.now() + 11_000, toFake: ["Date"] });
    try {
      f = hub(["contact"]);
      expect((await read(f)).type_parents).toEqual({ contact: ["person"] });
    } finally { vi.useRealTimers(); }
    forgetDoors(); seen = [];
    let answer!: (r: Response) => void;
    f = hub(["contact"], () => new Promise<Response>((res) => { answer = res; }));
    const from = Date.now();
    expect((await read(f)).type_parents).toBeNull();
    expect(Date.now() - from).toBeLessThan(1400); // a tap's read gives up at 1.5 s (shell/appDeps.ts)
    // the one second is the ask's, not each read's
    const then = Date.now();
    await read(f); await read(f);
    expect(Date.now() - then).toBeLessThan(500);
    answer(json(200, TREE));
    await vi.waitFor(async () => expect((await read(f)).type_parents).toEqual({ contact: ["person"] }));
  });
  it("a type changed through the app is read again at once; one changed elsewhere, behind a read a minute on", async () => {
    let tree = [{ name: "contact", parent_names: [] as string[] }];
    const f = hub(["contact"], () => json(200, tree));
    expect(await read(f)).not.toHaveProperty("type_parents");
    tree = [{ name: "contact", parent_names: ["person"] }];
    await f(`${V}/types/contact`, { method: "PUT", body: "{}" });
    expect((await read(f)).type_parents).toEqual({ contact: ["person"] });
    tree = [{ name: "contact", parent_names: ["friend"] }];
    vi.useFakeTimers({ now: Date.now() + 61_000, toFake: ["Date"] });
    try {
      expect((await read(f)).type_parents).toEqual({ contact: ["person"] });
      await vi.waitFor(async () => expect((await read(f)).type_parents).toEqual({ contact: ["friend"] }));
    } finally { vi.useRealTimers(); }
  });
});
