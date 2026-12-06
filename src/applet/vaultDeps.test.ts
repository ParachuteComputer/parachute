// The asks the vault module's deps make, on surface-client's real VaultClient: what goes over the wire.
import { describe, expect, it } from "vitest";
import { VaultClient } from "@openparachute/surface-client";
import { vaultDeps } from "./vaultDeps";

describe("fields on a list", () => {
  it("asks for that folder, with fields, newest first, within the limit", async () => {
    const asked: string[] = [];
    const c = new VaultClient({ vaultUrl: "https://hub.example/vault/techne", accessToken: "t",
      fetchImpl: (async (u: string | URL | Request) => { asked.push(String(u)); return new Response("[]", { headers: { "content-type": "application/json" } }); }) as typeof fetch });
    await vaultDeps(c).listFields!("Events/", 50);
    const q = new URL(asked[0]).searchParams;
    expect(q.get("path_prefix")).toBe("Events/");
    expect(q.get("include_metadata")).toBe("true");
    expect(q.get("limit")).toBe("50");
    expect(q.get("include_content")).not.toBe("true");
  });
});

describe("attach", () => {
  // the hub types storage by the file's name (core attachment/policy.ts): .m4a and .mp3 are sounds, .mp4 a video
  it.each([["audio/mp4", "voice.m4a"], ["audio/mpeg", "voice.mp3"], ["audio/webm;codecs=opus", "voice.webm"], ["audio/ogg", "voice.ogg"], ["image/png", "file.png"]])("names a %s upload %s", async (type, name) => {
    const names: string[] = [];
    // the upload goes over XMLHttpRequest (for its progress): the client's two calls, as the hub answers them
    const c = { uploadStorageFile: async (f: File) => { names.push(f.name); return { path: `2026-11-23/1-${f.name}` }; },
      addAttachment: async (_id: string, a: { path: string; mimeType: string }) => ({ id: "a1", ...a }) } as unknown as VaultClient;
    await vaultDeps(c).attach!("r1", new Uint8Array([1, 2, 3, 4]).buffer, type, false);
    expect(names).toEqual([name]);
  });
});

describe("a vault keeps every byte (T-476)", () => {
  // the person's own vault: a photo attached there keeps its EXIF (where, when, which phone). Only an applet sharing a
  // file with other people cleans it (services.cleanImage); the vault path never does
  it("attaches a photo through the vault module with its EXIF, byte for byte", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { createRouter } = await import("./router");
    const { createVaultModule } = await import("./modules/vault");
    const photo = readFileSync(join(__dirname, "../../e2e/fixtures/exif-photo.jpg"));
    expect(photo.includes("Exif\0\0")).toBe(true);
    const stored: Buffer[] = [];
    const c = {
      getNote: async (id: string) => ({ id, path: "Trips/Lake", content: "", tags: [], createdAt: "1", updatedAt: "1" }),
      uploadStorageFile: async (f: File) => { stored.push(Buffer.from(await new Promise<ArrayBuffer>((ok) => { const r = new FileReader(); r.onload = () => ok(r.result as ArrayBuffer); r.readAsArrayBuffer(f); }))); return { path: `2026-12-01/1-${f.name}` }; },
      addAttachment: async (_id: string, a: { path: string; mimeType: string }) => ({ id: "a1", ...a }),
    } as unknown as VaultClient;
    const router = createRouter([createVaultModule(vaultDeps(c))]);
    const bytes = new Uint8Array(photo).buffer;
    await router.call("vault", "attach", { noteId: "n1", bytes, type: "image/jpeg" }, { "vault.update": ["Trips/"] }, { charge() {}, closed: () => false });
    expect(stored).toHaveLength(1);
    expect(stored[0].equals(photo), "the vault got the photo as it was").toBe(true);
  });
});

describe("save with if_body_rev", () => {
  it("sends if_body_rev over the wire when given, and omits it when absent", async () => {
    const bodies: Record<string, unknown>[] = [];
    const c = new VaultClient({
      vaultUrl: "https://hub.example/vault/techne",
      accessToken: "t",
      fetchImpl: (async (_u: string | URL | Request, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body ?? "{}")));
        return new Response(JSON.stringify({ id: "r1", path: "Notes/A", updatedAt: "t2", body_rev: "fedcba9876543210" }), {
          headers: { "content-type": "application/json" },
        });
      }) as typeof fetch,
    });
    const r = await vaultDeps(c).save!("r1", "hello", "t1", { if_body_rev: "0123456789abcdef" });
    expect(r.body_rev).toBe("fedcba9876543210");
    expect(bodies[0]).toEqual({ content: "hello", if_updated_at: "t1", if_body_rev: "0123456789abcdef" });
    await vaultDeps(c).save!("r1", "hello 2", "t2");
    expect(bodies[1]).toEqual({ content: "hello 2", if_updated_at: "t2" });
  });
});

describe("batch writes (createMany)", () => {
  it("createMany sends one POST /api/notes with {notes:[...]}, and falls back sequentially on 405", async () => {
    const calls: { method: string; url: string; body: unknown }[] = [];
    const c = new VaultClient({
      vaultUrl: "https://hub.example/vault/techne", accessToken: "t",
      fetchImpl: (async (u: string | URL | Request, init?: RequestInit) => {
        const body = init?.body ? JSON.parse(String(init.body)) : null;
        calls.push({ method: init?.method ?? "GET", url: String(u), body });
        return new Response(JSON.stringify((body.notes ?? [body]).map((x: { path: string }, i: number) => ({ id: `n${i}`, path: x.path, updatedAt: "2026-12-01" }))), { status: 201, headers: { "content-type": "application/json" } });
      }) as typeof fetch,
    });
    const made = await vaultDeps(c).createMany!([
      { path: "Words/A", content: "a", tags: ["word"], more: { types: ["word"], metadata: { language: "spanish" } } },
      { path: "Words/B", content: "b", tags: ["word"] },
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("POST");
    expect(calls[0].body).toEqual({ notes: [
      { path: "Words/A", content: "a", tags: ["word"], types: ["word"], metadata: { language: "spanish" } },
      { path: "Words/B", content: "b", tags: ["word"] },
    ] });
    expect(made.map((n) => n.path)).toEqual(["Words/A", "Words/B"]);

    // 405 fallback to sequential single creates
    const seq: string[] = [];
    const old = new VaultClient({
      vaultUrl: "https://hub.example/vault/old", accessToken: "t",
      fetchImpl: (async (_u: string | URL | Request, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body));
        if (body.notes) return new Response(JSON.stringify({ error: "method_not_allowed" }), { status: 405, headers: { "content-type": "application/json" } });
        seq.push(body.path);
        return new Response(JSON.stringify({ id: `s-${seq.length}`, path: body.path, updatedAt: "2026-12-01" }), { status: 201, headers: { "content-type": "application/json" } });
      }) as typeof fetch,
    });
    const depsOld = vaultDeps(old);
    const madeOld = await depsOld.createMany!([{ path: "Words/A", content: "a", tags: [] }, { path: "Words/B", content: "b", tags: [] }]);
    expect(seq).toEqual(["Words/A", "Words/B"]);
    expect(madeOld.map((n) => n.path)).toEqual(["Words/A", "Words/B"]);
  });

  it("createMany refuses a reply that isn't one record per record sent", async () => {
    const c = new VaultClient({
      vaultUrl: "https://hub.example/vault/short", accessToken: "t",
      fetchImpl: (async () => new Response(JSON.stringify({ created: 2 }), { status: 201, headers: { "content-type": "application/json" } })) as typeof fetch,
    });
    await expect(vaultDeps(c).createMany!([{ path: "Words/A", content: "a", tags: [] }, { path: "Words/B", content: "b", tags: [] }])).rejects.toThrow(/batch of 2/);
  });
});

// T-591 sims: an applet that opens `book` notes in Books/ (the reading tracker) added one with no types of its own, and
// the hub refused it (422 tag_kind, "book" is a type, not a tag): the type its card opens went in `tags`. End to end
// from the frame's call, on the real VaultClient and record door, to a hub that answers as core 0.9 (and 0.8) does.
describe("a note an applet adds where it opens a type (T-591)", () => {
  type Kind = "type" | "tag";
  /** A hub as core answers a create: 0.9's door refuses a type's name in `tags`, and in `types` a plain tag (or, for a
   *  member of a shared vault, a name not yet a type); 0.8 has no door and no types (it drops them). */
  const hub = (o: { core: "0.9" | "0.8"; kinds: Record<string, Kind>; member?: boolean; refuse?: boolean }) => {
    const sent: { at: string; body: Record<string, unknown> }[] = [];
    const reply = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
    const f = (async (input: string | URL | Request, init?: RequestInit) => {
      const at = new URL(String(input)).pathname.replace("/vault/books/api", "");
      if (at === "/records" && init?.method !== "POST") return o.core === "0.9" ? reply(200, []) : new Response("no", { status: 404 });
      if (at === "/types") return reply(200, Object.entries(o.kinds).map(([name, kind]) => ({ name, kind })));
      const b = JSON.parse(String(init?.body)) as Record<string, unknown>;
      sent.push({ at, body: b });
      const tags = (b.tags as string[] | undefined) ?? [], types = (b.types as string[] | undefined) ?? [];
      if (o.refuse) return reply(422, { error: "\"book\" is a type, and tags holds plain labels only", error_type: "tag_kind", field: "tags" });
      if (o.core === "0.9") {
        if (tags.some((t) => o.kinds[t] === "type")) return reply(422, { error_type: "tag_kind", field: "tags" });
        if (types.some((t) => o.kinds[t] === "tag" || (o.member && o.kinds[t] !== "type"))) return reply(422, { error_type: "tag_kind", field: "types" });
        return reply(201, { id: "d1", path: b.path, body: b.body, fields: {}, tags: [...new Set([...types, ...tags])], types, createdAt: "1", updatedAt: "1" });
      }
      return reply(201, { id: "d1", path: b.path, content: b.content, tags, createdAt: "1", updatedAt: "1" });
    }) as typeof fetch;
    return { f, sent };
  };
  const add = async (h: ReturnType<typeof hub>, body: Record<string, unknown>) => {
    const { createRouter } = await import("./router");
    const { createVaultModule } = await import("./modules/vault");
    const { recordsFetch, forgetDoors } = await import("../vault/records");
    forgetDoors();
    const c = new VaultClient({ vaultUrl: "https://hub.example/vault/books", accessToken: "t", fetchImpl: recordsFetch(h.f) });
    const router = createRouter([createVaultModule(vaultDeps(c), { opens: [{ type: "book", path: "Books/" }] })]);
    const r = await router.call("vault", "fetch", { method: "POST", path: "/api/notes", headers: {}, body: JSON.stringify(body) }, { "vault.create": ["Books/"], "vault.read": ["Books/"] }, { charge() {}, closed: () => false });
    return r as { status: number; body: string };
  };

  it("sends the type it opens in types, not tags: a declared type is taken", async () => {
    const h = hub({ core: "0.9", kinds: { book: "type" } });
    const r = await add(h, { path: "Books/Dune", content: "" });
    expect(r.status).toBe(201);
    expect(h.sent).toEqual([{ at: "/records", body: { path: "Books/Dune", body: "", types: ["book"] } }]);
    expect(JSON.parse(r.body).tags).toEqual(["book"]);
  });
  it("a name new to the vault goes as a type: the owner's write makes it one", async () => {
    const h = hub({ core: "0.9", kinds: {} });
    expect((await add(h, { path: "Books/Dune", content: "" })).status).toBe(201);
    expect(h.sent.map((s) => s.body.types)).toEqual([["book"]]);
  });
  it("a vault that holds it as a plain tag, or a shared vault whose types are its owner's: sent again as a tag", async () => {
    for (const h of [hub({ core: "0.9", kinds: { book: "tag" } }), hub({ core: "0.9", kinds: {}, member: true })]) {
      expect((await add(h, { path: "Books/Dune", content: "" })).status).toBe(201);
      expect(h.sent.map((s) => [s.body.types, s.body.tags])).toEqual([[["book"], undefined], [undefined, ["book"]]]);
    }
  });
  it("the applet's own types and tags go as it named them, a type's name once", async () => {
    const h = hub({ core: "0.9", kinds: { book: "type" } });
    expect((await add(h, { path: "Books/Dune", content: "", tags: ["book"], types: ["book"] })).status).toBe(201);
    expect(h.sent.map((s) => [s.body.types, s.body.tags])).toEqual([[["book"], undefined]]);
  });
  it("never a name its card doesn't open there, as a type or a tag", async () => {
    const h = hub({ core: "0.9", kinds: {} });
    expect((await add(h, { path: "Books/Dune", content: "", types: ["film"] })).status).toBe(403);
    expect((await add(h, { path: "Books/Dune", content: "", tags: ["film"] })).status).toBe(403);
    expect(h.sent).toEqual([]);
  });
  it("a vault that still refuses a name's kind: the applet hears why, in plain words, with the vault's own after", async () => {
    const r = await add(hub({ core: "0.9", kinds: { book: "type" }, refuse: true }), { path: "Books/Dune", content: "" });
    expect(r.status).toBe(422);
    const m = JSON.parse(r.body).message as string;
    expect(m).toMatch(/^The vault wouldn't add this record: it keeps one of its names as a type/);
    expect(m).toContain("tag_kind");
  });
  it("on core 0.8 (no types, no door) the name goes as a tag", async () => {
    const h = hub({ core: "0.8", kinds: {} });
    expect((await add(h, { path: "Books/Dune", content: "" })).status).toBe(201);
    expect(h.sent).toEqual([{ at: "/notes", body: { path: "Books/Dune", content: "", tags: ["book"] } }]);
  });
});
