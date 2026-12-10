// The copies kept of vault reads (readCache.ts): a read answered at once from its copy while the hub is asked behind
// it; the hub's different answer replaces it and is told, once; a write makes the next reads the hub's; sign-out and a
// refused sign-in drop the vault's copies, and an answer on its way then isn't kept; another hub's vault of the same
// name never reads them.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askAgain, dropAllKept, dropKept, keptFetch, markWritten, onFresh, REVALIDATE_MS, keptAt, unreachable, writeThrough } from "./readCache";

/** A hub in memory: what it answers now, and each request it got. */
function hub() {
  const h = { body: '[{"id":"a","content":"one"}]', status: 200, asked: [] as string[], hold: null as Promise<void> | null };
  const f: typeof fetch = async (input, init) => {
    h.asked.push(`${(init?.method ?? "GET").toUpperCase()} ${String(input)}`);
    if (h.hold) await h.hold;
    return new Response(h.body, { status: h.status, headers: { "content-type": "application/json" } });
  };
  return { h, f };
}
const URL_A = "https://hub.example/vault/home/api/notes?tag=journal";
const HUB = "https://hub.example";
const settle = () => new Promise((r) => setTimeout(r, 5));
const alive = async () => "alive" as const;

beforeEach(() => { dropAllKept(); vi.useFakeTimers({ toFake: ["Date"] }); });
afterEach(() => vi.useRealTimers());
/** Time passes: the hub may be asked behind a copy again. */
const later = () => vi.setSystemTime(Date.now() + REVALIDATE_MS + 1);
const hold = (h: { hold: Promise<void> | null }) => { let go!: () => void; h.hold = new Promise((r) => { go = r; }); return () => { h.hold = null; go(); }; };

describe("reads at once (readCache)", () => {
  it("a read seen before is answered from its copy at once, the hub asked behind it; a different answer is told and kept", async () => {
    const { h, f } = hub();
    const told: string[] = [];
    const off = onFresh((v, k) => told.push(`${v} ${k}`));
    const read = keptFetch("home", HUB, f, alive);
    expect(await (await read(URL_A)).text()).toBe(h.body);
    expect(h.asked).toHaveLength(1);
    // the hub changes, and is slow
    h.body = '[{"id":"a","content":"two"}]';
    later();
    const go = hold(h);
    const r = await read(URL_A);
    expect(r.headers.get("x-parachute-kept")).not.toBeNull();
    expect(await r.text()).toContain("one");
    expect(h.asked).toHaveLength(2);
    // slower than the window: its answer comes after it
    later();
    go(); await settle();
    expect(told).toEqual(["home /vault/home/api/notes?tag=journal"]);
    // the readers told read again: the answer they were told of, without asking the hub for it again
    expect(await (await read(URL_A)).text()).toContain("two");
    await settle();
    expect(h.asked).toHaveLength(2);
    off();
  });
  it("the hub is asked behind a copy at most once in a while for one read; a screen shown again asks at once", async () => {
    const { h, f } = hub();
    const read = keptFetch("home", HUB, f, alive);
    await read(URL_A); await read(URL_A); await read(URL_A); await settle();
    expect(h.asked).toHaveLength(1);
    askAgain("home");
    await read(URL_A); await settle();
    expect(h.asked).toHaveLength(2);
  });
  it("after a write, reads come from the hub this session, and a read on its way while it is written isn't kept", async () => {
    const { h, f } = hub();
    const read = keptFetch("home", HUB, f, alive);
    await read(URL_A);
    await read("https://hub.example/vault/home/api/notes", { method: "POST", body: "{}" });
    h.body = '[{"id":"a","content":"after"}]';
    // the copy is from before the write: the hub is asked, and its answer waited for
    expect(await (await read(URL_A)).text()).toContain("after");
    const other = "https://hub.example/vault/home/api/notes?tag=other";
    const go = hold(h);
    const p = read(other);
    await settle();
    markWritten("home");
    go(); await p;
    h.body = "[]";
    expect(await (await read(other)).text()).toBe("[]");
  });
  it("sign-out drops the copies, and an answer on its way then isn't kept", async () => {
    const { h, f } = hub();
    const read = keptFetch("home", HUB, f, alive);
    h.body = '["secret"]';
    const go = hold(h);
    const p = read(URL_A);
    await settle();
    await dropKept("home");
    go(); await p;
    h.body = "[]";
    expect(await (await read(URL_A)).text()).toBe("[]");
  });
  it("a sign-in the hub refuses drops the vault's copies, and says so", async () => {
    const { h, f } = hub();
    const told: string[] = [];
    const off = onFresh((_, k) => told.push(k));
    const read = keptFetch("home", HUB, f, async () => "refused");
    await read(URL_A);
    await read("https://hub.example/vault/home/api/notes?tag=other");
    later();
    h.status = 401; h.body = '{"error":"no"}';
    await read(URL_A); await settle();
    expect(told).toHaveLength(1);
    h.status = 200; h.body = "[]";
    // nothing kept of the vault: the hub's answers are waited for
    expect(await (await read(URL_A)).text()).toBe("[]");
    expect(await (await read("https://hub.example/vault/home/api/notes?tag=other")).text()).toBe("[]");
    off();
  });
  it("another hub's vault of the same name never reads the copies; nor does another vault on the same hub", async () => {
    const { h, f } = hub();
    await keptFetch("home", HUB, f, alive)(URL_A);
    await keptFetch("home", "https://other.example", f, alive)(URL_A);
    await keptFetch("work", HUB, f, alive)(URL_A);
    expect(h.asked).toHaveLength(3);
  });
});

describe("a write still on its way", () => {
  it("a read answered while a write is on its way isn't trusted once the write has landed", async () => {
    dropAllKept();
    const h = { body: '["before"]', asked: 0 };
    let land!: () => void;
    const f: typeof fetch = async (_input, init) => {
      if ((init?.method ?? "GET") !== "GET") { await new Promise<void>((r) => { land = r; }); h.body = '["after"]'; return new Response("{}", { status: 200 }); }
      h.asked++;
      return new Response(h.body, { status: 200, headers: { "content-type": "application/json" } });
    };
    const read = keptFetch("home", HUB, f, alive);
    const w = read("https://hub.example/vault/home/api/notes", { method: "POST", body: "{}" });
    await settle();
    vi.setSystemTime(Date.now() + 5);
    // the hub answers as it was, before the write lands
    expect(await (await read(URL_A)).text()).toBe('["before"]');
    land(); await w;
    vi.setSystemTime(Date.now() + 1);
    expect(await (await read(URL_A)).text()).toBe('["after"]');
  });
});

describe("the hub's own answer", () => {
  it("a check behind a copy never takes the browser's copy of an earlier answer", async () => {
    dropAllKept();
    const seen: (RequestCache | undefined)[] = [];
    const f: typeof fetch = async (_input, init) => { seen.push(init?.cache); return new Response("[]", { status: 200, headers: { "content-type": "application/json" } }); };
    const read = keptFetch("home", HUB, f, alive);
    await read(URL_A);
    later();
    await read(URL_A); await settle();
    expect(seen).toEqual([undefined, "no-cache"]);
  });
});

describe("a read that must be the hub's now", () => {
  it("cache: reload waits for the hub even with a copy, and leaves its answer as the copy", async () => {
    dropAllKept();
    const { h, f } = hub();
    const read = keptFetch("home", HUB, f, alive);
    await read(URL_A);
    h.body = '["now"]';
    expect(await (await read(URL_A, { cache: "reload" })).text()).toBe('["now"]');
    expect(h.asked).toHaveLength(2);
    // the copy is the hub's answer just read
    expect(await (await read(URL_A)).text()).toBe('["now"]');
  });
});

// T-679 0.1: offline, what was read before still shows. A hub that reaches no one throws a TypeError, as fetch does in
// every engine ("Failed to fetch", "Load failed").
describe("offline (T-679 0.1)", () => {
  /** A hub that can be taken off the network: then every request to it throws, as fetch does. */
  function cutHub() {
    const { h, f } = hub();
    const c = { off: false };
    const g: typeof fetch = async (input, init) => { if (c.off) throw new TypeError("Failed to fetch"); return f(input, init); };
    return { h, c, f: g };
  }
  it("a read seen before is answered from its copy while the hub can't be reached, and the vault reads as unreachable", async () => {
    const { h, c, f } = cutHub();
    const read = keptFetch("home", HUB, f, alive);
    await read(URL_A);
    expect(unreachable("home")).toBe(false);
    c.off = true; later();
    const r = await read(URL_A);
    expect(await r.text()).toBe(h.body);
    expect(Number(r.headers.get("x-parachute-kept"))).toBeGreaterThan(0);
    // how old what shows is, as the frame is told it (AppletScreen reachNow)
    expect(keptAt("home", "/vault/home/api/notes?tag=journal")).toBe(Number(r.headers.get("x-parachute-kept")));
    await settle();
    expect(unreachable("home")).toBe(true);
    c.off = false; later();
    await read(URL_A); await settle();
    expect(unreachable("home")).toBe(false);
  });
  it("a write that reached no one leaves every copy read before it answering", async () => {
    const { h, c, f } = cutHub();
    const read = keptFetch("home", HUB, f, alive);
    await read(URL_A);
    c.off = true;
    await expect(read("https://hub.example/vault/home/api/notes", { method: "POST", body: "{}" })).rejects.toThrow(TypeError);
    later();
    expect(await (await read(URL_A)).text()).toBe(h.body);
  });
  it("after a write that landed, an offline read is answered from the copy from before it (online, it is the hub's)", async () => {
    const { h, c, f } = cutHub();
    const read = keptFetch("home", HUB, f, alive);
    await read(URL_A);
    await read("https://hub.example/vault/home/api/notes", { method: "POST", body: "{}" });
    // online: the hub's answer, waited for, as before
    h.body = '[{"id":"a","content":"after"}]';
    expect(await (await read(URL_A)).text()).toContain("after");
    const other = "https://hub.example/vault/home/api/notes?tag=other";
    await read(other);
    await read("https://hub.example/vault/home/api/notes", { method: "POST", body: "{}" });
    h.body = "[]";
    c.off = true; later();
    const r = await read(other);
    expect(await r.text()).toContain("after");
    expect(r.headers.get("x-parachute-kept")).not.toBeNull();
    // a read with no copy at all still fails as it did
    await expect(read("https://hub.example/vault/home/api/notes?tag=never")).rejects.toThrow(TypeError);
  });
  it("a read the caller can stop is answered from its copy; one already stopped stays stopped", async () => {
    const { h, c, f } = cutHub();
    const read = keptFetch("home", HUB, f, alive);
    await read(URL_A, { signal: new AbortController().signal });
    c.off = true; later();
    const ctl = new AbortController();
    expect(await (await read(URL_A, { signal: ctl.signal })).text()).toBe(h.body);
    // the check behind the copy isn't stopped with it
    ctl.abort();
    await settle();
    expect(unreachable("home")).toBe(true);
    const gone = new AbortController(); gone.abort();
    await expect(read(URL_A, { signal: gone.signal })).rejects.toThrow();
  });
  it("online, a cancellable read of a copy still asks the hub behind it, and the hub's new answer is told", async () => {
    const { h, f } = hub();
    const told: string[] = [];
    const off = onFresh((_, k) => told.push(k));
    const read = keptFetch("home", HUB, f, alive);
    await read(URL_A, { signal: new AbortController().signal });
    h.body = '["new"]'; later();
    await read(URL_A, { signal: new AbortController().signal }); await settle();
    expect(told).toEqual(["/vault/home/api/notes?tag=journal"]);
    expect(h.asked).toHaveLength(2);
    off();
  });
  it("writeThrough marks the vault written on any answer from the hub, and not when it reached no one", async () => {
    const { h, f } = hub();
    const read = keptFetch("home", HUB, f, alive);
    await read(URL_A);
    await expect(writeThrough("home", async () => { throw new TypeError("Load failed"); })).rejects.toThrow();
    h.body = '["changed"]'; later();
    expect(await (await read(URL_A)).text()).not.toContain("changed");
    await writeThrough("home", async () => new Response("{}", { status: 409 }));
    expect(await (await read(URL_A)).text()).toContain("changed");
  });
});

describe("offline, after review (T-679 0.1)", () => {
  function cutHub() {
    const { h, f } = hub();
    const c = { off: false, status: 0 };
    const g: typeof fetch = async (input, init) => {
      if (c.off) throw new TypeError("Failed to fetch");
      if (c.status) return new Response("bad gateway", { status: c.status });
      return f(input, init);
    };
    return { h, c, f: g };
  }
  const NOTE = "https://hub.example/vault/home/api/notes/n1";
  it("the old copy of a note this session changed isn't answered offline (an editor would save it over the change); the list's is", async () => {
    const { c, f } = cutHub();
    const read = keptFetch("home", HUB, f, alive);
    await read(NOTE); await read(URL_A);
    await read(NOTE, { method: "PATCH", body: "{}" });
    c.off = true; later();
    await expect(read(NOTE)).rejects.toThrow(TypeError);
    expect(await (await read(URL_A)).text()).toContain("one");
  });
  it("whichever name it is read by (its path, the record door) after a change by id, one note's old copy isn't answered offline", async () => {
    const { c, f } = cutHub();
    const read = keptFetch("home", HUB, f, alive);
    const byPath = "https://hub.example/vault/home/api/notes?id=Notes%2Ftodo", record = "https://hub.example/vault/home/api/records/r1?include_links=true";
    await read(byPath); await read(record); await read(URL_A);
    await read("https://hub.example/vault/home/api/notes/0193-uuid", { method: "PATCH", body: "{}" });
    c.off = true; later();
    await expect(read(byPath)).rejects.toThrow(TypeError);
    await expect(read(record)).rejects.toThrow(TypeError);
    expect(await (await read(URL_A)).text()).toContain("one");
  });
  it("a change marked by the shell's own call (markWritten: Use as working rules) isn't undone offline by a note's old copy", async () => {
    const { c, f } = cutHub();
    const read = keptFetch("home", HUB, f, alive);
    const record = "https://hub.example/vault/home/api/records/r1?include_links=true";
    await read(record); await read(URL_A);
    markWritten("home");
    c.off = true; later();
    await expect(read(record)).rejects.toThrow(TypeError);
    // a list still shows what was kept
    expect(await (await read(URL_A)).text()).toContain("one");
  });
  it("two writes that both reached no one leave no mark: the copies answer at once again", async () => {
    const { h, c, f } = cutHub();
    const read = keptFetch("home", HUB, f, alive);
    await read(URL_A);
    c.off = true;
    const a = read("https://hub.example/vault/home/api/notes/n1", { method: "PATCH", body: "{}" });
    vi.setSystemTime(Date.now() + 5);
    const b = read("https://hub.example/vault/home/api/notes/n2", { method: "PATCH", body: "{}" });
    await expect(a).rejects.toThrow(); await expect(b).rejects.toThrow();
    c.off = false; h.body = '["new"]'; later();
    // answered from the copy at once (the hub asked behind it), not waited for
    expect(await (await read(URL_A)).text()).toContain("one");
  });
  it("a read while a write is on its way is the hub's, not the copy from before it", async () => {
    const h = { body: '["before"]' };
    let land!: () => void;
    const f: typeof fetch = async (_input, init) => {
      if ((init?.method ?? "GET") !== "GET") { await new Promise<void>((r) => { land = r; }); return new Response("{}", { status: 200 }); }
      return new Response(h.body, { status: 200, headers: { "content-type": "application/json" } });
    };
    const read = keptFetch("home", HUB, f, alive);
    await read(URL_A);
    later();
    const w = read("https://hub.example/vault/home/api/notes/n1", { method: "PATCH", body: "{}" });
    await settle();
    h.body = '["during"]';
    expect(await (await read(URL_A)).text()).toBe('["during"]');
    land(); await w;
  });
  it("a gateway's 502 for a hub that is down (a tunnel, tailscale serve) reads as out of reach: the copy answers, and a write it answers changes nothing", async () => {
    const { h, c, f } = cutHub();
    const read = keptFetch("home", HUB, f, alive);
    await read(URL_A);
    await read("https://hub.example/vault/home/api/notes", { method: "POST", body: "{}" });
    c.status = 502; later();
    expect(await (await read(URL_A)).text()).toBe(h.body);
    expect(unreachable("home")).toBe(true);
    const other = "https://hub.example/vault/home/api/notes?tag=other";
    c.status = 0; await read(other);
    c.status = 503;
    expect((await read("https://hub.example/vault/home/api/notes/n2", { method: "PATCH", body: "{}" })).status).toBe(503);
    c.status = 0; h.body = '["new"]'; later();
    // the 503'd write changed nothing: the copy read before it still answers (the hub asked behind it)
    expect(await (await read(other)).text()).not.toContain("new");
  });
});
