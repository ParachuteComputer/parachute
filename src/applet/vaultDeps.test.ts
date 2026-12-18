// The asks the vault module's deps make, on surface-client's real VaultClient: what goes over the wire.
import { Blob as NodeBlob } from "node:buffer";
import { describe, expect, it, vi } from "vitest";
import { VaultClient } from "@openparachute/surface-client";
import { vaultDeps, sendRecordingTo } from "./vaultDeps";
import { embedVaultDeps } from "../views/Embeds";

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
  // a name the applet gives keeps its words but ends as its type is served (T-684)
  it.each([["image/png", "Owl sketch", "Owl sketch.png"], ["audio/mp4", "memo.mp4", "memo.m4a"], ["text/plain", "notes.txt", "notes.txt"], ["image/jpeg", "beach.jpg", "beach.jpg"]])("stores a %s named %s as %s", async (type, given, stored) => {
    const names: string[] = [];
    const c = { uploadStorageFile: async (f: File) => { names.push(f.name); return { path: `2026-11-23/1-${f.name}` }; },
      addAttachment: async (_id: string, a: { path: string; mimeType: string }) => ({ id: "a1", ...a }) } as unknown as VaultClient;
    await vaultDeps(c).attach!("r1", new Uint8Array([1, 2, 3, 4]).buffer, type, false, { name: given });
    expect(names).toEqual([stored]);
  });
});

describe("a file keeps the name it came with (T-700 R2: original_name)", () => {
  it("a picked file in one piece is attached with its name: the hub's clean copy, else the file's own", async () => {
    for (const [said, expected] of [["firmware.bin", "firmware.bin"], [undefined, "firmware.bin"]] as const) {
      const attached: Record<string, unknown>[] = [];
      const c = {
        getNote: async (id: string) => ({ id, path: "Lab/Board", content: "", tags: [], metadata: {}, updatedAt: "1" }),
        updateNote: async () => ({}),
        listAttachments: async () => [],
        uploadStorageFile: async (f: File) => ({ path: `2026-12-12/1-5f3c0a9e.bin`, ...(said ? { original_name: said } : {}), size: f.size }),
        addAttachment: async (_id: string, a: Record<string, unknown>) => { attached.push(a); return { id: "a1", ...a }; },
      } as unknown as VaultClient;
      // (node's Blob: jsdom's has no arrayBuffer)
      const file = new NodeBlob([new Uint8Array([1, 2, 3, 4])], { type: "application/octet-stream" }) as unknown as File;
      await vaultDeps(c).upload!("r1", { name: "firmware.bin", type: "application/octet-stream", size: 4, file }, () => {}, () => false);
      expect(attached).toEqual([{ path: "2026-12-12/1-5f3c0a9e.bin", mimeType: "application/octet-stream", original_name: expected }]);
    }
  });
  it("bytes an applet attaches with a name go with original_name: that name, ending as its type is served", async () => {
    const attached: Record<string, unknown>[] = [];
    const c = { uploadStorageFile: async (f: File) => ({ path: "2026-12-12/1-ab12.png", original_name: f.name }),
      addAttachment: async (_id: string, a: Record<string, unknown>) => { attached.push(a); return { id: "a1", ...a }; } } as unknown as VaultClient;
    await vaultDeps(c).attach!("r1", new Uint8Array([1, 2, 3, 4]).buffer, "image/png", false, { name: "Owl sketch" });
    expect(attached[0]).toMatchObject({ original_name: "Owl sketch.png", metadata: { name: "Owl sketch" } });
    // no name given: none sent (a voice note is named by its note)
    await vaultDeps(c).attach!("r1", new Uint8Array([1, 2, 3, 4]).buffer, "audio/webm", false);
    expect(attached[1]).not.toHaveProperty("original_name");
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

// T-700 F1: folder-scoped applet lists never silently truncate past 500 whole-vault records, and embedded components
// receive folder-aware `list` and `listFields` instead of falling through to the 20-record per-note scan cap.
describe("folder-scoped listing past 500 vault records and embeds wiring (T-700 F1)", () => {
  type Stored = { id: string; path: string; extension: string; content: string; tags: string[]; metadata: Record<string, unknown>; updatedAt: string };
  function largeVaultFixture() {
    const records: Stored[] = [];
    // 600 newer Journal/* records (Dec 2026) — would completely crowd out older Recipes/* in a whole-vault top-500 scan
    for (let i = 0; i < 600; i++) {
      const hh = String(Math.floor(i / 60)).padStart(2, "0");
      const mm = String(i % 60).padStart(2, "0");
      records.push({ id: `j-${i}`, path: `Journal/2026-12-${String(1 + Math.floor(i / 25)).padStart(2, "0")} ${hh}-${mm}`, extension: "md", content: `Journal entry ${i}`, tags: ["journal"], metadata: { day: i }, updatedAt: `2026-12-10T${hh}:${mm}:00Z` });
    }
    // 40 older Recipes/* records (Oct 2026)
    for (let i = 0; i < 40; i++) {
      const mm = String(i).padStart(2, "0");
      records.push({ id: `r-${i}`, path: `Recipes/Dish ${mm}`, extension: "md", content: `# Dish ${mm}\n\nDelicious recipe ${i}.`, tags: ["recipe"], metadata: { course: "dinner", idx: i }, updatedAt: `2026-10-01T00:${mm}:00Z` });
    }
    // 25 older Notes/* records (Sep 2026) for multi-folder grant tests
    for (let i = 0; i < 25; i++) {
      const mm = String(i).padStart(2, "0");
      records.push({ id: `n-${i}`, path: `Notes/Memo ${mm}`, extension: "md", content: `Memo ${i}`, tags: ["note"], metadata: { idx: i }, updatedAt: `2026-09-01T00:${mm}:00Z` });
    }
    // Case-colliding folder, code note inside Recipes/, and settings records (own + another applet's)
    records.push(
      { id: "r-case", path: "recipes/Lowercase Secret", extension: "md", content: "secret", tags: ["recipe"], metadata: {}, updatedAt: "2026-12-11T00:00:00Z" },
      { id: "r-code", path: "Recipes/Widget.html", extension: "html", content: "<p>code</p>", tags: ["applet"], metadata: {}, updatedAt: "2026-12-11T00:00:00Z" },
      { id: "s-own", path: "Parachute/Settings/Recipe cards", extension: "md", content: "# Settings", tags: [], metadata: { sort: "name" }, updatedAt: "2026-08-01T00:00:00Z" },
      { id: "s-other", path: "Parachute/Settings/Other", extension: "md", content: "# Other", tags: [], metadata: { secret: true }, updatedAt: "2026-12-11T00:00:00Z" },
    );

    const requests: URL[] = [];
    let singleGets = 0;
    const fetchImpl = (async (input: string | URL | Request) => {
      const u = new URL(String(input));
      requests.push(u);
      const rest = u.pathname.replace(/^.*\/api\/notes\/?/, "");
      if (rest) {
        singleGets++;
        const ref = decodeURIComponent(rest);
        const hit = records.find((r) => r.id === ref || r.path === ref);
        return hit ? new Response(JSON.stringify(hit), { status: 200, headers: { "content-type": "application/json" } })
          : new Response(JSON.stringify({ error: "not_found" }), { status: 404, headers: { "content-type": "application/json" } });
      }
      const q = u.searchParams;
      const prefix = q.get("path_prefix");
      const tag = q.get("tag");
      const includeMetadata = q.get("include_metadata") === "true";
      const includeContent = q.get("include_content") === "true";
      const limit = Number(q.get("limit") ?? "500");
      // simulate core's case-blind path_prefix and updated_at desc ordering
      let rows = records.filter((r) => (!prefix || r.path.toLowerCase().startsWith(prefix.toLowerCase())) && (!tag || r.tags.includes(tag)));
      rows = [...rows].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id)).slice(0, limit);
      const out = rows.map((r) => ({
        id: r.id,
        path: r.path,
        extension: r.extension,
        updatedAt: r.updatedAt,
        ...(includeMetadata ? { tags: r.tags, metadata: r.metadata } : {}),
        ...(includeContent ? { content: r.content } : {}),
      }));
      return new Response(JSON.stringify(out), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;

    const client = new VaultClient({ vaultUrl: "https://hub.example/vault/kitchen", accessToken: "t", fetchImpl });
    return { client, requests, singleGets: () => singleGets };
  }

  async function callGet(deps: ReturnType<typeof vaultDeps>, grant: string[], path: string) {
    const { createRouter } = await import("./router");
    const { createVaultModule } = await import("./modules/vault");
    const router = createRouter([createVaultModule(deps)]);
    const res = await router.call("vault", "fetch", { method: "GET", path, headers: {}, body: null }, { "vault.read": grant }, { charge() {}, closed: () => false }) as { status: number; body: string };
    return { status: res.status, body: JSON.parse(res.body) };
  }

  it("plain folder-scoped list returns all 40 older Recipes/* even with 600 newer Journal/* records", async () => {
    const fx = largeVaultFixture();
    const deps = vaultDeps(fx.client);

    // plain GET /api/notes (no path_prefix query param — uses granted folder)
    const plain = await callGet(deps, ["Recipes/"], "/api/notes");
    expect(plain.status).toBe(200);
    expect(plain.body).toHaveLength(40);
    expect(plain.body.every((n: { path: string }) => n.path.startsWith("Recipes/Dish "))).toBe(true);
    expect(fx.requests.at(-1)!.searchParams.get("path_prefix")).toBe("Recipes/");

    // plain GET /api/notes?path_prefix=Recipes/
    const explicit = await callGet(deps, ["Recipes/"], "/api/notes?path_prefix=Recipes/");
    expect(explicit.status).toBe(200);
    expect(explicit.body).toHaveLength(40);
    expect(fx.requests.at(-1)!.searchParams.get("path_prefix")).toBe("Recipes/");
    expect(fx.singleGets()).toBe(0);
  });

  it("multi-folder, settings-record, and root grants respect exact scope boundaries", async () => {
    const fx = largeVaultFixture();
    const deps = vaultDeps(fx.client);

    // Multi-folder grant: queries each granted folder prefix and unions without touching Journal/
    const both = await callGet(deps, ["Recipes/", "Notes/"], "/api/notes?limit=100");
    expect(both.status).toBe(200);
    expect(both.body).toHaveLength(65);
    expect(both.body.filter((n: { path: string }) => n.path.startsWith("Recipes/"))).toHaveLength(40);
    expect(both.body.filter((n: { path: string }) => n.path.startsWith("Notes/"))).toHaveLength(25);
    expect(both.body.some((n: { path: string }) => n.path.startsWith("Journal/"))).toBe(false);
    expect(fx.requests.map((u) => u.searchParams.get("path_prefix"))).toEqual(["Recipes/", "Notes/"]);

    // Narrowing to one granted folder only queries that folder; out-of-scope folder is 403
    fx.requests.length = 0;
    const onlyNotes = await callGet(deps, ["Recipes/", "Notes/"], "/api/notes?path_prefix=Notes/");
    expect(onlyNotes.status).toBe(200);
    expect(onlyNotes.body).toHaveLength(25);
    expect(fx.requests.map((u) => u.searchParams.get("path_prefix"))).toEqual(["Notes/"]);
    expect((await callGet(deps, ["Recipes/", "Notes/"], "/api/notes?path_prefix=Journal/")).status).toBe(403);

    // Folder + single Tier 3 settings record grant: includes own settings record, never Parachute/Settings/Other
    const withSettings = await callGet(deps, ["Recipes/", "Parachute/Settings/Recipe cards"], "/api/notes?limit=100");
    expect(withSettings.status).toBe(200);
    expect(withSettings.body).toHaveLength(41);
    expect(withSettings.body.some((n: { path: string }) => n.path === "Parachute/Settings/Recipe cards")).toBe(true);
    expect(withSettings.body.some((n: { path: string }) => n.path === "Parachute/Settings/Other")).toBe(false);

    // Root/vault-wide grant [""]: omits path_prefix on the wire and still excludes code notes / Tier 2
    fx.requests.length = 0;
    const root = await callGet(deps, [""], "/api/notes?limit=50");
    expect(root.status).toBe(200);
    expect(root.body).toHaveLength(50);
    expect(fx.requests[0]!.searchParams.has("path_prefix")).toBe(false);
    expect(root.body.some((n: { path: string }) => n.path === "Recipes/Widget.html")).toBe(false);
  });

  it("embedded components get folder-aware list and listFields: 40 Recipes/* returned plain, with fields, tag, and body (never capped at 20)", async () => {
    const fx = largeVaultFixture();
    let watched = 0;
    const watch = <A extends unknown[], R>(f: (...a: A) => Promise<R>) => async (...a: A): Promise<R> => { watched++; return f(...a); };
    const deps = embedVaultDeps(vaultDeps(fx.client), watch);

    const plain = await callGet(deps, ["Recipes/"], "/api/notes?path_prefix=Recipes/");
    expect(plain.status).toBe(200);
    expect(plain.body).toHaveLength(40);

    const withFields = await callGet(deps, ["Recipes/"], "/api/notes?path_prefix=Recipes/&include_metadata=true");
    expect(withFields.status).toBe(200);
    expect(withFields.body).toHaveLength(40);
    expect(withFields.body[0].metadata).toMatchObject({ course: "dinner" });

    const withTag = await callGet(deps, ["Recipes/"], "/api/notes?path_prefix=Recipes/&tag=recipe");
    expect(withTag.status).toBe(200);
    expect(withTag.body).toHaveLength(40);

    const withBody = await callGet(deps, ["Recipes/"], "/api/notes?path_prefix=Recipes/&include_content=true");
    expect(withBody.status).toBe(200);
    expect(withBody.body).toHaveLength(40);
    expect(withBody.body[0].content).toContain("Delicious recipe");

    // Scope isolation still holds for embeds, and every list used a single folder-scoped query (0 per-note GETs)
    expect((await callGet(deps, ["Recipes/"], "/api/notes?path_prefix=Journal/")).status).toBe(403);
    expect(fx.singleGets()).toBe(0);
    expect(watched).toBe(4);
  });
});

describe("whether it transcribes, for an applet's GET /api/vault (T-701 A1a)", () => {
  it("answers at once from what shape.ts read, in the one vocabulary with its notice, and a hub fixed since shows on the next ask", async () => {
    const { noteVaultTranscription, forgetTranscriptions } = await import("../vault/transcription");
    const { createRouter } = await import("./router");
    const { createVaultModule } = await import("./modules/vault");
    let hub: Record<string, unknown> = { name: "kitchen", transcription: { enabled: true, provider: "scribe-http" } };
    let reads = 0;
    const fakeClient = {
      vaultBaseUrl: "https://hub.example/vault/kitchen",
      vaultInfo: async () => { reads++; return hub; },
    } as unknown as VaultClient;
    let router = createRouter([createVaultModule(vaultDeps(fakeClient), { name: "kitchen" })]);
    const ask = async () => {
      const res = await router.call("vault", "fetch", { method: "GET", path: "/api/vault", headers: {}, body: null },
        { "vault.read": ["Inbox/"] }, { charge() {}, closed: () => false }) as { status: number; body: string };
      expect(res.status).toBe(200);
      return (JSON.parse(res.body) as { transcription?: Record<string, unknown> }).transcription;
    };
    try {
      // shape.ts read it already (core 0.9.1, no engine): answered from that
      noteVaultTranscription("https://hub.example/vault/kitchen/api", { name: "kitchen", transcription: { enabled: false } });
      expect(await ask()).toMatchObject({ state: "off", enabled: false, ask_transcribe: false,
        notice: "This Parachute can't transcribe right now. Recordings are still saved." });
      // the read behind it found the hub fixed: the next ask says so, a legacy engine name in plain words
      await vi.waitFor(() => expect(reads).toBe(1));
      expect(await ask()).toMatchObject({ state: "ready", provider: "http", provider_label: "Remote server", notice: null });
      // read again once per applet open, not on every ask
      await ask();
      expect(reads).toBe(1);
      // a hub that doesn't say (core 0.8 without the flag): no transcription at all, not "off"
      forgetTranscriptions();
      hub = { name: "kitchen" };
      router = createRouter([createVaultModule(vaultDeps(fakeClient), { name: "kitchen" })]); // the applet opened again
      const before = reads;
      expect(await ask()).toBeUndefined();
      // the read just made isn't made again at once by the next ask
      await ask();
      expect(reads).toBe(before + 1);
      // a re-read that fails (the hub out of reach) isn't tried again on every ask: the known answer stands
      noteVaultTranscription("https://hub.example/vault/kitchen/api", { name: "kitchen", transcription: { enabled: false } });
      router = createRouter([createVaultModule(vaultDeps({ ...fakeClient, vaultInfo: async () => { reads++; throw new Error("unreachable"); } } as unknown as VaultClient), { name: "kitchen" })]);
      const atFail = reads;
      expect(await ask()).toMatchObject({ state: "off" });
      await vi.waitFor(() => expect(reads).toBe(atFail + 1));
      expect(await ask()).toMatchObject({ state: "off" });
      expect(reads).toBe(atFail + 1);
    } finally { forgetTranscriptions(); }
  });
});

describe("diarize upload hint on vaultDeps.attach and sendRecordingTo (T-701 A2)", () => {
  it("sends transcription: { diarize } when set, omits it when unset", async () => {
    const payloads: Record<string, unknown>[] = [];
    let failStatus: number | null = null;
    const c = {
      vaultBaseUrl: "https://hub.example/vault/kitchen",
      uploadStorageFile: async (f: File) => ({ path: `2026-12-12/1-${f.name}` }),
      addAttachment: async (_id: string, body: Record<string, unknown>) => {
        payloads.push(body);
        if (failStatus !== null) {
          const st = failStatus;
          failStatus = null;
          throw Object.assign(new Error(`POST /api/notes/r1/attachments failed (${st})`), { status: st });
        }
        return { id: "a1", path: body.path, mimeType: body.mimeType };
      },
    } as unknown as VaultClient;
    const bytes = new Uint8Array([1, 2, 3, 4]).buffer;

    await vaultDeps(c).attach!("r1", bytes, "audio/ogg", true);
    expect(payloads[0]).toEqual({ path: "2026-12-12/1-voice.ogg", mimeType: "audio/ogg", transcribe: true });
    expect("transcription" in payloads[0]).toBe(false);

    for (const d of [true, false, "auto"] as const) {
      await vaultDeps(c).attach!("r1", bytes, "audio/ogg", true, { diarize: d });
      expect(payloads.at(-1)).toEqual({
        path: "2026-12-12/1-voice.ogg",
        mimeType: "audio/ogg",
        transcribe: true,
        transcription: { diarize: d },
      });
    }

    // no words asked (a hub that can't transcribe): the hint still goes, for an engine that comes later
    await vaultDeps(c).attach!("r1", bytes, "audio/ogg", false, { diarize: true });
    expect(payloads.at(-1)).toEqual({ path: "2026-12-12/1-voice.ogg", mimeType: "audio/ogg", transcription: { diarize: true } });

    // a picture has no speakers: no hint
    await vaultDeps(c).attach!("r1", bytes, "image/png", false, { diarize: true });
    expect("transcription" in payloads.at(-1)!).toBe(false);

    // a refusal is the caller's to see, never retried without words behind its back
    payloads.length = 0;
    failStatus = 503;
    await expect(vaultDeps(c).attach!("r1", bytes, "audio/ogg", true, { diarize: true })).rejects.toThrow("503");
    expect(payloads).toHaveLength(1);
  });

  it("sendRecordingTo sends transcription: { diarize } on transcribed parts and omits it on archival whole (and when unset)", async () => {
    const attached: Record<string, unknown>[] = [];
    let bodyText = "# Meeting";
    const c = {
      vaultBaseUrl: "https://hub.example/vault/kitchen",
      vaultInfo: async () => ({ name: "kitchen" }),
      getNote: async (id: string) => ({ id, path: "Recordings/Meeting", content: bodyText, updatedAt: "v1" }),
      updateNote: async (_id: string, p: { content?: string }) => { if (p.content !== undefined) bodyText = p.content; return { id: "n1", updatedAt: "v2" }; },
      uploadStorageFile: async (f: File) => ({ path: `2026-12-12/${f.name}` }),
      addAttachment: async (_id: string, body: Record<string, unknown>) => { attached.push(body); return { id: `a${attached.length}`, ...body }; },
      listAttachments: async () => attached,
    } as unknown as VaultClient;
    const makeFrom = () => ({
      vault: "kitchen",
      rec: { id: "r1abcdefg", name: "Meeting", started: 1, seconds: 1200, parts: 2, bytes: 20, type: "audio/ogg", state: "done" as const },
      part: async (n: number) => ({ bytes: new Uint8Array([n + 1]).buffer, type: "audio/ogg" }),
      whole: async () => ({ bytes: new Uint8Array([9, 9]).buffer, type: "audio/ogg" }),
      keep: async () => {},
    });

    await sendRecordingTo(c, "n1", makeFrom() as never, true, () => {}, () => false, true);
    expect(attached).toEqual([
      { path: "2026-12-12/Meeting 01.ogg", mimeType: "audio/ogg", transcribe: true, transcription: { diarize: true }, segment_index: 0 },
      { path: "2026-12-12/Meeting 02.ogg", mimeType: "audio/ogg", transcribe: true, transcription: { diarize: true }, segment_index: 1 },
      { path: "2026-12-12/Meeting.ogg", mimeType: "audio/ogg", transcribe: false },
    ]);
    expect("transcription" in attached[2]).toBe(false);

    // Unset diarize: omits transcription on every part and whole
    attached.length = 0;
    bodyText = "# Solo";
    await sendRecordingTo(c, "n2", makeFrom() as never, true, () => {}, () => false);
    expect(attached).toEqual([
      { path: "2026-12-12/Meeting 01.ogg", mimeType: "audio/ogg", transcribe: true, segment_index: 0 },
      { path: "2026-12-12/Meeting 02.ogg", mimeType: "audio/ogg", transcribe: true, segment_index: 1 },
      { path: "2026-12-12/Meeting.ogg", mimeType: "audio/ogg", transcribe: false },
    ]);
    for (const a of attached) expect("transcription" in a).toBe(false);
  });

  it("end-to-end router -> vaultModule -> vaultDeps -> VaultClient -> recordsFetch preserves transcription.diarize and omits when unset", async () => {
    const { createRouter } = await import("./router");
    const { createVaultModule } = await import("./modules/vault");
    const { recordsFetch, forgetDoors } = await import("../vault/records");
    forgetDoors();
    const wireBodies: Record<string, unknown>[] = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      const u = new URL(String(input));
      if (u.pathname.endsWith("/records") && u.searchParams.get("limit") === "1" && (init?.method ?? "GET") === "GET") {
        return new Response("[]", { status: 200, headers: { "content-type": "application/json" } });
      }
      if (u.pathname.endsWith("/vault")) {
        return new Response(JSON.stringify({ name: "kitchen", schema_version: 34 }), { status: 200, headers: { "content-type": "application/json" } });
      }
      if ((u.pathname.endsWith("/records/n1") || (u.pathname.endsWith("/records") && u.searchParams.get("id") === "n1")) && (init?.method ?? "GET") === "GET") {
        const rec = { id: "n1", path: "Inbox/Voice note", body: "_Transcript pending._", tags: [], types: [], fields: {}, updatedAt: "t1" };
        return new Response(JSON.stringify(u.pathname.endsWith("/records") ? [rec] : rec), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (u.pathname.endsWith("/records/n1/attachments") && init?.method === "POST") {
        const parsed = JSON.parse(String(init.body)) as Record<string, unknown>;
        wireBodies.push(parsed);
        return new Response(JSON.stringify({ id: `a${wireBodies.length}`, path: parsed.path, mimeType: parsed.mimeType }), { status: 201, headers: { "content-type": "application/json" } });
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;
    const c = new VaultClient({ vaultUrl: "https://hub.example/vault/kitchen", accessToken: "t", fetchImpl: recordsFetch(fetchImpl) });
    c.uploadStorageFile = async (f: File) => ({ path: `2026-12-12/${f.name}`, mimeType: f.type, size: f.size });
    const router = createRouter([createVaultModule(vaultDeps(c))]);
    const grant = { "vault.update": ["Inbox/"], "vault.read": ["Inbox/"] };
    const ctx = { charge() {}, closed: () => false };
    const bytes = new Uint8Array([0x4f, 0x67, 0x67, 0x53]).buffer;

    // Default (no diarize): no transcription key on wire
    await router.call("vault", "attach", { noteId: "n1", bytes: bytes.slice(0), type: "audio/ogg", transcribe: true }, grant, ctx);
    expect(wireBodies[0]).toEqual({ path: "2026-12-12/voice.ogg", mimeType: "audio/ogg", transcribe: true });
    expect("transcription" in wireBodies[0]).toBe(false);

    // With diarize: true: sends transcription: { diarize: true } on wire
    await router.call("vault", "attach", { noteId: "n1", bytes: bytes.slice(0), type: "audio/ogg", transcribe: true, diarize: true }, grant, ctx);
    expect(wireBodies[1]).toEqual({ path: "2026-12-12/voice.ogg", mimeType: "audio/ogg", transcribe: true, transcription: { diarize: true } });
  });
});

describe("long_audio single-file upload on sendRecordingTo (T-701)", () => {
  it("uploads one stitched file, writes plain marker, preserves diarize, and skips tidyAfter when vault advertises long_audio: true", async () => {
    const { forgetTranscriptions, noteVaultTranscription } = await import("../vault/transcription");
    const tidyKey = "parachute.recordings.tidy.v1";
    localStorage.removeItem(tidyKey);
    forgetTranscriptions();
    try {
      const attached: Record<string, unknown>[] = [];
      const uploaded: string[] = [];
      let bodyText = "# Long talk";
      let subscribed = false;
      const c = {
        vaultBaseUrl: "https://hub.example/vault/longaudio",
        vaultInfo: async () => ({ name: "longaudio", transcription: { enabled: true, provider: "http", long_audio: true } }),
        getNote: async (id: string) => ({ id, path: "Recordings/Long talk", content: bodyText, updatedAt: "v1" }),
        updateNote: async (_id: string, p: { content?: string }) => { if (p.content !== undefined) bodyText = p.content; return { id: "n1", updatedAt: "v2" }; },
        uploadStorageFile: async (f: File) => { uploaded.push(f.name); return { path: `2026-12-15/${f.name}` }; },
        addAttachment: async (_id: string, body: Record<string, unknown>) => { attached.push(body); return { id: `a${attached.length}`, ...body }; },
        listAttachments: async () => attached,
        subscribe: () => { subscribed = true; return () => {}; },
      } as unknown as VaultClient;
      let partCalls = 0;
      const from = {
        vault: "longaudio",
        rec: { id: "r1long123", name: "Long talk", started: 1, seconds: 6480, parts: 12, bytes: 12000, type: "audio/ogg", state: "done" as const },
        part: async (n: number) => { partCalls++; return { bytes: new Uint8Array([n + 1]).buffer, type: "audio/ogg" }; },
        whole: async () => ({ bytes: new Uint8Array([9, 8, 7]).buffer, type: "audio/ogg" }),
        keep: async () => {},
      };

      const res = await sendRecordingTo(c, "n1", from as never, true, () => {}, () => false, "auto");
      expect(res).toEqual({ parts: 1 });
      expect(partCalls).toBe(0);
      expect(uploaded).toEqual(["Long talk.ogg"]);
      expect(bodyText).toBe("# Long talk\n\n_Transcript pending._");
      expect(attached).toEqual([
        { path: "2026-12-15/Long talk.ogg", mimeType: "audio/ogg", transcribe: true, transcription: { diarize: "auto" } },
      ]);
      expect("segment_index" in attached[0]).toBe(false);
      // tidyAfter must NOT run or persist a tidy entry for single-file sends
      expect(subscribed).toBe(false);
      expect(localStorage.getItem(tidyKey)).toBeNull();

      // the note frameKit makes on such a vault has no place in it: the send writes the plain one
      attached.length = 0;
      uploaded.length = 0;
      bodyText = "";
      noteVaultTranscription("https://hub.example/vault/longaudio/api", { name: "longaudio", transcription: { enabled: true, provider: "local", long_audio: true } });
      await sendRecordingTo(c, "n2", { ...from, rec: { ...from.rec, id: "r2long123" } } as never, true, () => {}, () => false);
      expect(bodyText).toBe("_Transcript pending._");
      expect(attached).toEqual([{ path: "2026-12-15/Long talk.ogg", mimeType: "audio/ogg", transcribe: true }]);
    } finally {
      localStorage.removeItem(tidyKey);
      forgetTranscriptions();
    }
  });

  it("keeps segmented upload + archival whole + tidyAfter when long_audio is false, absent, or the read is refused", async () => {
    const { forgetTranscriptions } = await import("../vault/transcription");
    const tidyKey = "parachute.recordings.tidy.v1";
    localStorage.removeItem(tidyKey);
    forgetTranscriptions();
    try {
      for (const mode of ["false", "absent", "refused"] as const) {
        localStorage.removeItem(tidyKey);
        forgetTranscriptions();
        const attached: Record<string, unknown>[] = [];
        let bodyText = "# Meeting";
        let subscribed = false;
        const c = {
          vaultBaseUrl: `https://hub.example/vault/old-${mode}`,
          vaultInfo: async () => {
            if (mode === "refused") throw Object.assign(new Error("forbidden"), { status: 403 });
            return { name: `old-${mode}`, transcription: { enabled: true, provider: "local", ...(mode === "false" ? { long_audio: false } : {}) } };
          },
          getNote: async (id: string) => ({ id, path: "Recordings/Meeting", content: bodyText, updatedAt: "v1" }),
          updateNote: async (_id: string, p: { content?: string }) => { if (p.content !== undefined) bodyText = p.content; return { id: "n1", updatedAt: "v2" }; },
          uploadStorageFile: async (f: File) => ({ path: `2026-12-15/${f.name}` }),
          addAttachment: async (_id: string, body: Record<string, unknown>) => { attached.push(body); return { id: `a${attached.length}`, ...body }; },
          listAttachments: async () => attached,
          subscribe: () => { subscribed = true; return () => {}; },
        } as unknown as VaultClient;
        const from = {
          vault: `old-${mode}`,
          rec: { id: `r1old${mode}`, name: "Meeting", started: 1, seconds: 1200, parts: 2, bytes: 20, type: "audio/ogg", state: "done" as const },
          part: async (n: number) => ({ bytes: new Uint8Array([n + 1]).buffer, type: "audio/ogg" }),
          whole: async () => ({ bytes: new Uint8Array([9, 9]).buffer, type: "audio/ogg" }),
          keep: async () => {},
        };
        await sendRecordingTo(c, "n1", from as never, true, () => {}, () => false);
        expect(attached).toEqual([
          { path: "2026-12-15/Meeting 01.ogg", mimeType: "audio/ogg", transcribe: true, segment_index: 0 },
          { path: "2026-12-15/Meeting 02.ogg", mimeType: "audio/ogg", transcribe: true, segment_index: 1 },
          { path: "2026-12-15/Meeting.ogg", mimeType: "audio/ogg", transcribe: false },
        ]);
        await vi.waitFor(() => expect(subscribed).toBe(true));
        expect(localStorage.getItem(tidyKey)).not.toBeNull();
      }
    } finally {
      localStorage.removeItem(tidyKey);
      forgetTranscriptions();
    }
  });

  it("a hub out of reach for GET /api/vault is asked again with the send's patience, never sent part by part meanwhile", async () => {
    const { forgetTranscriptions } = await import("../vault/transcription");
    forgetTranscriptions();
    const attached: Record<string, unknown>[] = [];
    let infoCalls = 0;
    let content = "";
    const c = {
      vaultBaseUrl: "https://hub.example/vault/away",
      vaultInfo: async () => { if (++infoCalls === 1) throw new TypeError("Failed to fetch"); return { name: "away", transcription: { enabled: true, long_audio: true } }; },
      getNote: async (id: string) => ({ id, path: "x", content, updatedAt: "v1" }),
      updateNote: async (_id: string, p: { content?: string }) => { content = p.content ?? content; return { id: "n1", updatedAt: "v2" }; },
      uploadStorageFile: async (f: File) => ({ path: f.name }),
      addAttachment: async (_id: string, body: Record<string, unknown>) => { attached.push(body); return {}; },
      listAttachments: async () => attached,
    } as unknown as VaultClient;
    const from = {
      vault: "away",
      rec: { id: "r1away123", name: "Meeting", started: 1, seconds: 1200, parts: 2, bytes: 20, type: "audio/ogg", state: "done" as const },
      part: async (n: number) => ({ bytes: new Uint8Array([n + 1]).buffer, type: "audio/ogg" }),
      whole: async () => ({ bytes: new Uint8Array([9, 9]).buffer, type: "audio/ogg" }),
      keep: async () => {},
    };
    await sendRecordingTo(c, "n1", from as never, true, () => {}, () => false);
    expect(infoCalls).toBe(2);
    expect(attached).toEqual([{ path: "Meeting.ogg", mimeType: "audio/ogg", transcribe: true }]);
    expect(content).toBe("_Transcript pending._");
    forgetTranscriptions();
  });

  it("a hub whose GET /api/vault answers something else (a door's page, not JSON) goes part by part, as before", async () => {
    const { forgetTranscriptions } = await import("../vault/transcription");
    forgetTranscriptions();
    const attached: Record<string, unknown>[] = [];
    const c = {
      vaultBaseUrl: "https://hub.example/vault/door",
      vaultInfo: async () => { throw new SyntaxError("Unexpected token '<', \"<!doctype \"... is not valid JSON"); },
      getNote: async (id: string) => ({ id, path: "x", content: "", updatedAt: "v1" }),
      updateNote: async () => ({ id: "n1", updatedAt: "v2" }),
      uploadStorageFile: async (f: File) => ({ path: f.name }),
      addAttachment: async (_id: string, body: Record<string, unknown>) => { attached.push(body); return {}; },
      listAttachments: async () => attached,
      subscribe: () => () => {},
    } as unknown as VaultClient;
    const from = {
      vault: "door",
      rec: { id: "r1door123", name: "Meeting", started: 1, seconds: 1200, parts: 2, bytes: 20, type: "audio/ogg", state: "done" as const },
      part: async (n: number) => ({ bytes: new Uint8Array([n + 1]).buffer, type: "audio/ogg" }),
      whole: async () => ({ bytes: new Uint8Array([9, 9]).buffer, type: "audio/ogg" }),
      keep: async () => {},
    };
    await sendRecordingTo(c, "n1", from as never, true, () => {}, () => false);
    expect(attached.map((a) => a.segment_index ?? null)).toEqual([0, 1, null]);
    forgetTranscriptions();
    localStorage.removeItem("parachute.recordings.tidy.v1");
  });
});

describe("vaultDeps.aggregate and vault.link/unlink wire contract (T-888)", () => {
  it("sends aggregate[...] params over /api/records via recordsFetch and detects 404/501 unsupported cores", async () => {
    const { createRouter } = await import("./router");
    const { createVaultModule } = await import("./modules/vault");
    const { recordsFetch, forgetDoors } = await import("../vault/records");
    forgetDoors();
    const urls: URL[] = [];
    const fetchImpl = (async (input: string | URL | Request) => {
      const u = new URL(String(input));
      urls.push(u);
      if (u.pathname.endsWith("/vault")) {
        return new Response(JSON.stringify({ name: "home", schema_version: 35 }), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (u.pathname.endsWith("/records") && u.searchParams.get("limit") === "1") {
        return new Response("[]", { status: 200, headers: { "content-type": "application/json" } });
      }
      if (u.pathname.endsWith("/records") && u.searchParams.get("aggregate[op]")) {
        if (u.searchParams.get("aggregate[group_by]") === "status") {
          return new Response(JSON.stringify([{ group: "read", value: 4 }, { group: "reading", value: 2 }]), { status: 200, headers: { "content-type": "application/json" } });
        }
        if (u.searchParams.get("aggregate[group_by]") === "mood") {
          return new Response(JSON.stringify({ error: "field \"mood\" is not indexed", code: "FIELD_NOT_INDEXED" }), { status: 400, headers: { "content-type": "application/json" } });
        }
        if (u.searchParams.get("path_prefix") === "Old/") return new Response("not found", { status: 404 });
        return new Response(JSON.stringify([{ group: null, value: 6 }]), { status: 200, headers: { "content-type": "application/json" } });
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;
    const c = new VaultClient({ vaultUrl: "https://hub.example/vault/home", accessToken: "t", fetchImpl: recordsFetch(fetchImpl) });
    const router = createRouter([createVaultModule(vaultDeps(c))]);
    const grant = { "vault.read": ["Books/", "Old/"] };
    const ctx = { charge() {}, closed: () => false };

    const total = await router.call("vault", "aggregate", { pathPrefix: "Books/", op: "count", type: "book", fields: { rating: { gte: 4 } } }, grant, ctx);
    expect(total).toEqual({ value: 6 });
    const aggUrl = urls.find((u) => u.searchParams.get("aggregate[op]") === "count" && !u.searchParams.has("aggregate[group_by]"))!;
    expect(aggUrl.pathname).toBe("/vault/home/api/records");
    expect(aggUrl.searchParams.get("path_prefix")).toBe("Books/");
    expect(aggUrl.searchParams.get("tag")).toBe("book");
    expect(aggUrl.searchParams.get("meta[rating][gte]")).toBe("4");
    // the app's own records are left out by the hub
    expect(aggUrl.searchParams.toString()).toMatch(/exclude_(tag|type)=[^&]*applet/);

    const grouped = await router.call("vault", "aggregate", { pathPrefix: "Books/", op: "count", groupBy: "status" }, grant, ctx);
    expect(grouped).toEqual([{ group: "read", value: 4 }, { group: "reading", value: 2 }]);
    // core's refusal is said in its words; a hub with no such read says it can't count
    await expect(router.call("vault", "aggregate", { pathPrefix: "Books/", groupBy: "mood" }, grant, ctx)).rejects.toMatchObject({ code: "bad_params", message: expect.stringMatching(/"mood" is not indexed/) });
    await expect(router.call("vault", "aggregate", { pathPrefix: "Old/" }, grant, ctx)).rejects.toMatchObject({ code: "failed", message: expect.stringMatching(/can't count records yet/) });
  });

  it("sends PATCH /api/records/:id with links.add and links.remove through recordsFetch", async () => {
    const { createRouter } = await import("./router");
    const { createVaultModule } = await import("./modules/vault");
    const { recordsFetch, forgetDoors } = await import("../vault/records");
    forgetDoors();
    const patches: { path: string; body: Record<string, unknown> }[] = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      const u = new URL(String(input));
      const method = (init?.method ?? "GET").toUpperCase();
      if (u.pathname.endsWith("/vault")) {
        return new Response(JSON.stringify({ name: "home", schema_version: 35 }), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (u.pathname.endsWith("/records") && u.searchParams.get("limit") === "1") {
        return new Response("[]", { status: 200, headers: { "content-type": "application/json" } });
      }
      if (method === "GET" && (u.pathname.endsWith("/records/s1") || (u.pathname.endsWith("/records") && u.searchParams.get("id") === "s1"))) {
        const rec = { id: "s1", path: "Clients/Ada", body: "", types: ["client"], tags: [], fields: {}, updatedAt: "t1" };
        return new Response(JSON.stringify(u.pathname.endsWith("/records") ? [rec] : rec), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (method === "GET" && (u.pathname.endsWith("/records/t1") || (u.pathname.endsWith("/records") && u.searchParams.get("id") === "t1"))) {
        const rec = { id: "t1", path: "Sessions/S1", body: "", types: ["session"], tags: [], fields: {}, updatedAt: "t1" };
        return new Response(JSON.stringify(u.pathname.endsWith("/records") ? [rec] : rec), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (method === "PATCH" && u.pathname.endsWith("/records/s1")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        patches.push({ path: u.pathname, body });
        return new Response(JSON.stringify({ id: "s1", path: "Clients/Ada", types: ["client"], tags: [], fields: {}, updatedAt: "t2" }), { status: 200, headers: { "content-type": "application/json" } });
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;
    const c = new VaultClient({ vaultUrl: "https://hub.example/vault/home", accessToken: "t", fetchImpl: recordsFetch(fetchImpl) });
    const router = createRouter([createVaultModule(vaultDeps(c))]);
    const grant = { "vault.update": ["Clients/"], "vault.read": ["Clients/", "Sessions/"] };
    const ctx = { charge() {}, closed: () => false };

    await router.call("vault", "link", { sourceId: "s1", targetId: "t1", relationship: "has_session" }, grant, ctx);
    await router.call("vault", "unlink", { sourceId: "s1", targetId: "t1", relationship: "has_session" }, grant, ctx);
    expect(patches).toEqual([
      { path: "/vault/home/api/records/s1", body: { if_updated_at: "t1", links: { add: [{ target: "t1", relationship: "has_session" }] } } },
      { path: "/vault/home/api/records/s1", body: { if_updated_at: "t1", links: { remove: [{ target: "t1", relationship: "has_session" }] } } },
    ]);
  });
});
