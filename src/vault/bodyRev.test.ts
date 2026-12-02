import { describe, expect, it } from "vitest";
import { bodyRev, bodyRevFetch } from "./bodyRev";

describe("bodyRev", () => {
  // what core's own bodyRevision (packages/vault/core/src/line-edit.ts, core next 122b9a4b) makes of these bodies
  it("is core's body_rev, byte for byte", async () => {
    expect(await bodyRev("")).toBe("e3b0c44298fc1c14");
    expect(await bodyRev("hello")).toBe("2cf24dba5fb0a30e");
    expect(await bodyRev("# Garden ☃ plan\r\nline two\n")).toBe("3d7c88f7f01867de");
  });
});

describe("bodyRevFetch", () => {
  const hub = (answer: unknown): typeof fetch => (async () => new Response(JSON.stringify(answer), { headers: { "content-type": "application/json" } })) as typeof fetch;
  const read = async (f: typeof fetch, url: string) => (await (await f(url)).json()) as Record<string, unknown> & { records?: Record<string, unknown>[] };
  const V = "https://hub.example/vault/journal/api";

  it("gives a whole body its body_rev: one record, a list, a page", async () => {
    expect((await read(bodyRevFetch(hub({ id: "a", body: "hello" })), `${V}/records/a`)).body_rev).toBe("2cf24dba5fb0a30e");
    expect((await read(bodyRevFetch(hub([{ id: "a", body: "hello" }])), `${V}/records?include_body=true`)) as unknown).toEqual([{ id: "a", body: "hello", body_rev: "2cf24dba5fb0a30e" }]);
    expect((await read(bodyRevFetch(hub({ records: [{ id: "a", body: "" }], next_cursor: "c" })), `${V}/records`)).records?.[0].body_rev).toBe("e3b0c44298fc1c14");
  });

  it("keeps the hub's own, and makes none from part of a body or off the record door", async () => {
    expect((await read(bodyRevFetch(hub({ id: "a", body: "hello", body_rev: "from-the-hub" })), `${V}/records/a`)).body_rev).toBe("from-the-hub");
    expect((await read(bodyRevFetch(hub({ id: "a", body: "hel" })), `${V}/records/a?body_offset=0&body_length=3`)).body_rev).toBeUndefined();
    expect((await read(bodyRevFetch(hub({ id: "a", body: "[[b]] expanded" })), `${V}/records/a?expand_links=true`)).body_rev).toBeUndefined();
    expect((await read(bodyRevFetch(hub({ id: "a", content: "hello" })), `${V}/notes/a`)).body_rev).toBeUndefined();
  });
});
