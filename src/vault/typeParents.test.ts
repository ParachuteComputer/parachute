// What a record's types are beneath, as one record's read carries it (`type_ancestors`): the walk, and the read through the
// record door. The hub is faked here only as the network it is.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { claimOf } from "../applet/opens";
import { forgetDoors, recordsFetch } from "./records";
import { ancestorsOf } from "./typeParents";

const parents = (o: Record<string, string[]>) => new Map(Object.entries(o));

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
  const hub = (types: string[], tree: () => Response | Promise<Response> = () => json(200, TREE)) => recordsFetch((async (input: RequestInfo | URL, init?: RequestInit) => {
    const at = String(input).replace(V, "");
    seen.push(`${init?.method ?? "GET"} ${at}`);
    if (at.startsWith("/types")) return init?.method ? json(200, {}) : tree();
    if (at === "/vault") return json(200, { schema_version: 35 });
    const rec = { id: "m", path: "People/Mira", body: "b", fields: {}, tags: [], types };
    return json(200, at.startsWith("/records?") ? [rec] : rec);
  }) as typeof fetch);
  const read = async (f: typeof fetch, at = "/notes/m") => (await (await f(`${V}${at}`)).json()) as { path: string; tags: string[]; type_ancestors?: string[][] | null };
  const asks = () => seen.filter((x) => x.startsWith("GET /types")).length;
  beforeEach(() => { forgetDoors(); seen = []; });

  it.each([["contact", [["person"]]], ["vip", [["contact"], ["person"]]]])("a %s is claimed by an applet that opens person", async (type, above) => {
    const n = await read(hub([type]));
    expect(n.tags).toEqual([type]);
    expect(n.type_ancestors).toEqual(above);
    expect(claimOf(OPENS, n)).toEqual(OPENS[0]);
  });
  it("an unrelated type and a cycle claim nothing", async () => {
    expect(claimOf(OPENS, await read(hub(["recipe"])))).toBeNull();
    expect(claimOf(OPENS, await read(hub(["a"])))).toBeNull();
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
    for (const bad of [() => json(403, {}), () => json(200, { nope: 1 }), () => json(200, [null, { name: 1 }, { name: "contact", parent_names: "person" }]), () => Promise.reject(new TypeError("offline"))]) {
      forgetDoors();
      const n = await read(hub(["contact"], bad));
      expect(n.path).toBe("People/Mira");
      // null: not known, so a tap doesn't decide on it (shell/frameDeps.ts vaultAtTap)
      expect(n.type_ancestors ?? null).toBeNull();
    }
  });
  it("types that fail, or are slow to come, don't hold up each read", async () => {
    let f = hub(["contact"], () => json(403, {}));
    await read(f); await read(f);
    expect(asks()).toBe(1);
    // later, the hub well again: the first read waits for the answer, and has it
    vi.useFakeTimers({ now: Date.now() + 11_000, toFake: ["Date"] });
    try {
      f = hub(["contact"]);
      expect((await read(f)).type_ancestors).toEqual([["person"]]);
    } finally { vi.useRealTimers(); }
    forgetDoors(); seen = [];
    let answer!: (r: Response) => void;
    f = hub(["contact"], () => new Promise<Response>((res) => { answer = res; }));
    const from = Date.now();
    expect((await read(f)).type_ancestors).toBeNull();
    expect(Date.now() - from).toBeLessThan(1400); // a tap's read gives up at 1.5 s (shell/appDeps.ts)
    // the one second is the ask's, not each read's
    const then = Date.now();
    await read(f); await read(f);
    expect(Date.now() - then).toBeLessThan(500);
    answer(json(200, TREE));
    await vi.waitFor(async () => expect((await read(f)).type_ancestors).toEqual([["person"]]));
  });
  it("a type changed through the app is read again at once; one changed elsewhere, behind a read a minute on", async () => {
    let tree = [{ name: "contact", parent_names: [] as string[] }];
    const f = hub(["contact"], () => json(200, tree));
    expect(await read(f)).not.toHaveProperty("type_ancestors");
    tree = [{ name: "contact", parent_names: ["person"] }];
    await f(`${V}/types/contact`, { method: "PUT", body: "{}" });
    expect((await read(f)).type_ancestors).toEqual([["person"]]);
    tree = [{ name: "contact", parent_names: ["friend"] }];
    vi.useFakeTimers({ now: Date.now() + 61_000, toFake: ["Date"] });
    try {
      expect((await read(f)).type_ancestors).toEqual([["person"]]);
      await vi.waitFor(async () => expect((await read(f)).type_ancestors).toEqual([["friend"]]));
    } finally { vi.useRealTimers(); }
  });
});
