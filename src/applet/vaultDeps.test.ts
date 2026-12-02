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
