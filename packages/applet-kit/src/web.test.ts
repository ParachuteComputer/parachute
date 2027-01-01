// The website kit against what the frame gives an applet: every part, the calls a folder applet makes, the vault in
// record words both ways (a real VaultClient; only the network is faked), and the hub asked for the named vault only.
import { Blob as NodeBlob, File as NodeFile } from "node:buffer";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { VaultClient } from "@openparachute/surface-client";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { PART_NAMES } from "../../../src/applet/kits/modules";
import { hubOf, safeApproveUrl, surfaceOptions } from "./LinkParachute";
import * as parachute from "./parachute";
import { app, linkClient, setWebViewer, theme, vault, vaults } from "./web";
import { closeMediaViewer } from "../../../src/shell/mediaViewerState";

type Seen = { url: URL; method: string; body: unknown };
function hub(answer: (s: Seen) => unknown) {
  const seen: Seen[] = [];
  linkClient(new VaultClient({ vaultUrl: "https://hub.test/vault/home", accessToken: "t", fetchImpl: (async (url: string, init?: RequestInit) => {
    const s = { url: new URL(url), method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined };
    seen.push(s);
    return new Response(JSON.stringify(answer(s)), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch }));
  return seen;
}
afterEach(() => linkClient(null));

describe("the website's parachute", () => {
  it("gives every part the frame's kit gives, and a folder applet's calls", () => {
    for (const p of PART_NAMES) expect(parachute, p).toHaveProperty(p);
    for (const c of ["vault", "ready", "onOpen", "onBack", "onFresh", "onShown", "shown", "onLaunch", "launch"]) expect(parachute, c).toHaveProperty(c);
  });

  it("has every name an applet may import, as the editor's types say them: one the website can't give reads as undefined", () => {
    const dts = readFileSync(join(process.cwd(), "applets", "parachute.d.ts"), "utf8");
    const names = [...dts.matchAll(/^\s*export (?:function|const) (\w+)/gm)].map((m) => m[1]);
    expect(names.length).toBeGreaterThan(30);
    for (const n of names) expect(n in parachute, n).toBe(true);
  });

  it("gives the theme as one object until the scheme changes (useTheme reads it as a store)", () => {
    expect(theme.now()).toBe(theme.now());
    expect(theme.now()).toHaveProperty("accent");
  });

  it("asks the hub for the named vault's read and write, and comes back to this site", () => {
    const o = surfaceOptions({ id: "reading", name: "Reading" }, { hub: "https://hub.example", vault: "home" }, "https://reading.example");
    expect(o.scope).toBe("vault:home:read vault:home:write");
    expect(o.redirectUri).toBe("https://reading.example/oauth/callback");
    expect(o.vaultName).toBe("home");
    expect(hubOf(" hub.example/ ")).toBe("https://hub.example");
    expect(hubOf("hub.example:8443/")).toBe("https://hub.example:8443");
    expect(hubOf("http://127.0.0.1:1940")).toBe("http://127.0.0.1:1940");
    expect(hubOf("http://localhost:1940/")).toBe("http://localhost:1940");
    expect(hubOf("http://[::1]:1940")).toBe("http://[::1]:1940");
    for (const bad of ["http://hub.example", "http://box.tail1234.ts.net", "javascript:alert(1)", "javascript:1", "ftp://hub.example", "https://u:p@hub.example", ""]) {
      expect(hubOf(bad), bad).toBe("");
    }
  });

  it("opens only http(s) and mailto links from app.openLink and validates PendingApprovalError approveUrl against the hub", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    onTestFinished(() => open.mockRestore());
    expect(await app.openLink("https://example.org/docs")).toBe(true);
    expect(await app.openLink("http://127.0.0.1:8080/a")).toBe(true);
    expect(await app.openLink("mailto:hi@example.org")).toBe(true);
    expect(open).toHaveBeenNthCalledWith(1, "https://example.org/docs", "_blank", "noopener,noreferrer");
    expect(open).toHaveBeenNthCalledWith(2, "http://127.0.0.1:8080/a", "_blank", "noopener,noreferrer");
    expect(open).toHaveBeenNthCalledWith(3, "mailto:hi@example.org", "_blank", "noopener,noreferrer");
    for (const bad of ["javascript:alert(1)", "data:text/html,<script>alert(1)</script>", "file:///etc/passwd", "blob:https://example.org/1", "mailto:", "/relative", "https://example.org/\n"]) {
      expect(await app.openLink(bad), bad).toBe(false);
    }
    expect(open).toHaveBeenCalledTimes(3);

    expect(safeApproveUrl("https://hub.example/admin/approve/c1", "https://hub.example")).toBe("https://hub.example/admin/approve/c1");
    expect(safeApproveUrl("http://127.0.0.1:1940/admin/approve/c1", "http://127.0.0.1:1940")).toBe("http://127.0.0.1:1940/admin/approve/c1");
    for (const bad of [
      "https://evil.example/approve",
      "http://hub.example/admin/approve/c1",
      "javascript:alert(1)",
      "data:text/html,hi",
      "https://u:p@hub.example/admin/approve/c1",
    ]) {
      expect(safeApproveUrl(bad, "https://hub.example"), bad).toBeNull();
    }
    expect(safeApproveUrl("https://hub.example/admin/approve/c1", undefined)).toBeNull();
  });

  it("speaks record words to the applet and note words to the hub, link ends too", async () => {
    const note = { id: "n1", path: "Reading/Dune", createdAt: "x", content: "spice", metadata: { rating: 5 }, links: [{ sourceId: "n1", targetId: "n2", relationship: "mentions", metadata: { w: 1 }, targetNote: { id: "n2", path: "Reading/Arrakis", metadata: { kind: "place" } } }] };
    const seen = hub((s) => (s.method === "GET" ? [note] : note));
    const rows = await vault.queryRecords({ pathPrefix: "Reading/", includeBody: true, includeFields: true, fields: { rating: { gte: 4 } } });
    const q = seen[0].url.searchParams;
    expect([q.get("path_prefix"), q.get("include_content"), q.get("include_metadata"), q.get("meta[rating][gte]")]).toEqual(["Reading/", "true", "true", "4"]);
    expect(rows[0]).toMatchObject({ body: "spice", fields: { rating: 5 } });
    expect(rows[0]).not.toHaveProperty("content");
    expect((rows[0].links as { fields: unknown; targetNote: unknown }[])[0]).toMatchObject({ fields: { w: 1 }, targetNote: { path: "Reading/Arrakis", fields: { kind: "place" } } });
    await vault.createRecord({ path: "Reading/Dune", body: "spice", fields: { rating: 5 } });
    expect(seen[1]).toMatchObject({ method: "POST", body: { path: "Reading/Dune", content: "spice", metadata: { rating: 5 } } });
    await vault.updateRecord("n1", { if_updated_at: "x", body: "more spice" });
    expect(seen[2]).toMatchObject({ method: "PATCH", body: { if_updated_at: "x", content: "more spice" } });
  });

  // T-888: core's rollup, answered as the frame's kit answers it, and a link as the hub's links.add
  it("counts a folder as core's rollup and links two records", async () => {
    const seen = hub((s) => (s.url.searchParams.get("aggregate[group_by]") ? [{ group: "read", value: 4 }, { group: null, value: 1 }]
      : s.url.searchParams.has("aggregate[op]") ? [{ group: null, value: 5 }]
      : { id: s.url.searchParams.get("id") ?? decodeURIComponent(s.url.pathname.split("/").pop()!), path: "Reading/Dune", updatedAt: "u1", metadata: {} }));
    expect(await vault.aggregate({ pathPrefix: "Reading/", type: "Book" })).toEqual({ value: 5 });
    expect([seen[0].url.searchParams.get("path_prefix"), seen[0].url.searchParams.get("aggregate[op]"), seen[0].url.searchParams.get("tag")]).toEqual(["Reading/", "count", "Book"]);
    expect(await vault.aggregate({ pathPrefix: "Reading/", groupBy: "status" })).toEqual([{ group: "read", value: 4 }, { group: null, value: 1 }]);
    await expect(vault.aggregate({})).rejects.toThrow(/needs a pathPrefix/);
    await vault.link("n1", "n2", "mentions");
    expect(seen.at(-1)).toMatchObject({ method: "PATCH", body: { if_updated_at: "u1", links: { add: [{ target: "n2", relationship: "mentions" }] } } });
  });

  it("says a hub before the rollup can't count, rather than handing back its records", async () => {
    hub(() => [{ id: "n1", path: "Reading/Dune" }]);
    await expect(vault.aggregate({ pathPrefix: "Reading/" })).rejects.toThrow(/can't count records yet/);
  });

  // the note door has no `type`: it goes as core folds it (tag-kind.ts foldTypeFilter), a type's tag taking in its subtypes
  it("asks for a type as the hub's tag words: one, several (any), or with a tag (both)", async () => {
    const seen = hub(() => []);
    await vault.queryRecords({ type: "Book" });
    await vault.queryRecords({ pathPrefix: "Reading/", type: ["Book", "Film"] });
    await vault.queryRecords({ pathPrefix: "Reading/", type: "Book", tag: "loved" });
    const words = seen.map((s) => [s.url.searchParams.get("tag"), s.url.searchParams.get("tag_match"), s.url.searchParams.has("type")]);
    expect(words).toEqual([["Book", null, false], ["Book,Film", "any", false], ["loved,Book", "all", false]]);
    await expect(vault.queryRecords({ type: ["Book", "Film"], tag: "loved" })).rejects.toThrow(/one type/);
  });

  it("draws a picture attached to the record, as the frame does: none that isn't, none from elsewhere", async () => {
    const OWL = "2026-11-23/1763-owl.png";
    const asked: string[] = [];
    // jsdom's Blob has no arrayBuffer(); a browser's does
    const JsdomBlob = globalThis.Blob;
    const JsdomFile = globalThis.File;
    globalThis.Blob = NodeBlob as unknown as typeof Blob;
    globalThis.File = NodeFile as unknown as typeof File;
    onTestFinished(() => { globalThis.Blob = JsdomBlob; globalThis.File = JsdomFile; });
    linkClient(new VaultClient({ vaultUrl: "https://hub.test/vault/home", accessToken: "t", fetchImpl: (async (url: string) => {
      const u = new URL(url);
      asked.push(u.pathname);
      if (u.pathname.endsWith("/attachments")) return new Response(JSON.stringify([{ id: "a1", path: OWL, mimeType: "image/png" }]), { status: 200, headers: { "content-type": "application/json" } });
      return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), { status: 200, headers: { "content-type": "image/png" } });
    }) as unknown as typeof fetch }));
    const blob = await vault.file("n1", `/api/storage/${OWL}`);
    expect([blob.type, blob.size]).toEqual(["image/png", 8]);
    expect(asked).toEqual(["/vault/home/api/notes/n1/attachments", `/vault/home/api/storage/${OWL}`]);
    await expect(vault.file("n1", "/api/storage/2026-11-23/other.png")).rejects.toThrow(/attached/);
    await expect(vault.file("n1", `https://elsewhere.example/api/storage/${OWL}`)).rejects.toThrow(/attached/);
    expect(asked.filter((p) => p.includes("/storage/"))).toHaveLength(1);
  });

  it("says plainly when no Parachute is linked", async () => {
    await expect(vault.queryRecords({})).rejects.toThrow(/No Parachute is linked/);
  });

  it("supports attachments, unified attach, detach, text, file({ width }), and view; `vaults` stays undefined so an applet falls back", async () => {
    const JsdomBlob = globalThis.Blob;
    const JsdomFile = globalThis.File;
    globalThis.Blob = NodeBlob as unknown as typeof Blob;
    globalThis.File = NodeFile as unknown as typeof File;
    onTestFinished(() => { globalThis.Blob = JsdomBlob; globalThis.File = JsdomFile; });

    const PNG = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      0x00, 0x00, 0x00, 0x20, 0x00, 0x00, 0x00, 0x10,
    ]);
    const TXT = new TextEncoder().encode("abcdefghij");
    const stored = new Map<string, { bytes: Uint8Array; type: string }>();
    let attSeq = 0;
    const byNote = new Map<string, { id: string; path: string; mimeType: string; size: number; metadata?: Record<string, unknown> }[]>();
    byNote.set("n1", []);

    const vc = new VaultClient({
      vaultUrl: "https://hub.test/vault/home",
      accessToken: "t",
      fetchImpl: (async (url: string, init?: RequestInit) => {
        const u = new URL(url);
        const m = init?.method ?? "GET";
        const attMatch = /^\/vault\/home\/api\/notes\/([^/]+)\/attachments(?:\/([^/]+))?$/.exec(u.pathname);
        if (attMatch) {
          const noteId = attMatch[1];
          const attId = attMatch[2];
          const list = byNote.get(noteId) ?? [];
          if (m === "GET") return new Response(JSON.stringify(list), { status: 200, headers: { "content-type": "application/json" } });
          if (m === "POST") {
            const body = JSON.parse(String(init?.body)) as { path: string; mimeType: string; metadata?: Record<string, unknown> };
            const row = { id: `att-${++attSeq}`, path: body.path, mimeType: body.mimeType, size: stored.get(body.path)?.bytes.byteLength ?? 0, metadata: body.metadata };
            list.push(row);
            byNote.set(noteId, list);
            return new Response(JSON.stringify(row), { status: 200, headers: { "content-type": "application/json" } });
          }
          if (m === "DELETE" && attId) {
            byNote.set(noteId, list.filter((x) => x.id !== attId));
            return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
          }
        }
        if (u.pathname.startsWith("/vault/home/api/storage/")) {
          const p = decodeURIComponent(u.pathname.slice("/vault/home/api/storage/".length));
          const hit = stored.get(p);
          if (!hit) return new Response("not found", { status: 404 });
          return new Response(hit.bytes, { status: 200, headers: { "content-type": hit.type } });
        }
        if (u.pathname === "/vault/home/api/notes/n1" && m === "GET") {
          return new Response(JSON.stringify({ id: "n1", path: "Notes/Trip", content: "Transcript body", metadata: {} }), { status: 200, headers: { "content-type": "application/json" } });
        }
        return new Response("not found", { status: 404 });
      }) as unknown as typeof fetch,
    });
    // surface-client uses XMLHttpRequest for uploadStorageFile in browser/jsdom; stub it in-memory
    vc.uploadStorageFile = async (f: File) => {
      const buf = new Uint8Array(await f.arrayBuffer());
      const p = `2026-12-11/${++attSeq}-${f.name || "file.bin"}`;
      stored.set(p, { bytes: buf, type: f.type || "application/octet-stream" });
      return { path: p, mimeType: f.type || "application/octet-stream", size: buf.byteLength };
    };
    linkClient(vc, "home");

    // Unified attach (bytes object & legacy 4-arg)
    const img = await vault.attach("n1", { bytes: PNG, type: "image/png", name: "Owl sketch" });
    expect(img).toMatchObject({ name: "Owl sketch", kind: "image", width: 32, height: 16 });
    const txt = await vault.attach("n1", TXT, "text/plain", { name: "notes.txt" });
    expect(txt).toMatchObject({ name: "notes.txt", kind: "text" });

    // vault.attachments & vaults.attachments
    const listed = await vault.attachments("n1");
    expect(listed.map((a) => a.kind).sort()).toEqual(["image", "text"]);
    // a website links one vault: no `vaults`, so Capture's `vaults?.list` falls back to `vault`
    expect(vaults).toBeUndefined();

    // vault.text character window
    const win = await vault.text("n1", txt, { offset: 2, length: 4 });
    expect(win).toEqual({ text: "cdef", total: 10, next: 6 });

    // vault.file({ width })
    const thumb = await vault.file("n1", img, { width: 16 });
    expect(thumb.type).toBe("image/png");

    // vault.view
    const opened: { vault: string; count: number; index: number }[] = [];
    setWebViewer((s) => opened.push({ vault: s.vault, count: s.items.length, index: s.index }));
    await vault.view("n1", img, { among: [txt, img] });
    await vault.view("n1", txt);
    expect(opened).toEqual([{ vault: "home", count: 2, index: 1 }, { vault: "home", count: 1, index: 0 }]);

    // by default the app's own viewer is drawn on the website's page (a website has no shell to draw it)
    setWebViewer(null);
    await vault.view("n1", txt);
    await vi.waitFor(() => expect(document.querySelector("[role=dialog][aria-label^='Viewing']")).not.toBeNull(), { timeout: 5000 });
    await vi.waitFor(() => expect(document.querySelector(".mv-text")?.textContent).toBe("abcdefghij"));
    // unlinked: what was read through that link leaves the page
    linkClient(null);
    await vi.waitFor(() => expect(document.querySelector("[role=dialog][aria-label^='Viewing']")).toBeNull());
    linkClient(vc, "home");
    closeMediaViewer();

    // vault.detach removes attachment
    await vault.detach("n1", txt);
    expect((await vault.attachments("n1")).map((a) => a.kind)).toEqual(["image"]);
  });

  it("sends transcription: { diarize } when set, omits it when unset (T-701 A2)", async () => {
    const sentBodies: Record<string, unknown>[] = [];
    let failNextStatus: number | null = null;
    const vc = new VaultClient({
      vaultUrl: "https://hub.test/vault/home",
      accessToken: "t",
      fetchImpl: (async (url: string, init?: RequestInit) => {
        const u = new URL(url);
        if (u.pathname.endsWith("/attachments") && init?.method === "POST") {
          const body = JSON.parse(String(init.body)) as Record<string, unknown>;
          sentBodies.push(body);
          if (failNextStatus !== null) {
            const st = failNextStatus;
            failNextStatus = null;
            return new Response(JSON.stringify({ error: "transcription_unavailable" }), { status: st, headers: { "content-type": "application/json" } });
          }
          return new Response(JSON.stringify({ id: "a1", path: body.path, mimeType: body.mimeType }), { status: 201, headers: { "content-type": "application/json" } });
        }
        return new Response("not found", { status: 404 });
      }) as unknown as typeof fetch,
    });
    vc.uploadStorageFile = async (f: File) => ({ path: `2026-12-12/${f.name}`, mimeType: f.type, size: f.size });
    linkClient(vc, "home");

    const bytes = new Uint8Array([1, 2, 3, 4]).buffer;
    await vault.attach("n1", bytes, "audio/webm", { transcribe: true });
    expect("transcription" in sentBodies[0]).toBe(false);
    expect(sentBodies[0]).toMatchObject({ transcribe: true });

    for (const d of [true, false, "auto"] as const) {
      await vault.attach("n1", { bytes, type: "audio/webm" }, { transcribe: true, diarize: d });
      expect(sentBodies.at(-1)).toMatchObject({ transcribe: true, transcription: { diarize: d } });
    }

    // no words asked (a hub that can't transcribe): the hint still goes, for an engine that comes later
    await vault.attach("n1", bytes, "audio/webm", { transcribe: false, diarize: true });
    expect(sentBodies.at(-1)).toMatchObject({ transcription: { diarize: true } });
    expect("transcribe" in sentBodies.at(-1)!).toBe(false);

    // a refusal is the applet's to see, never retried without words behind its back
    sentBodies.length = 0;
    failNextStatus = 503;
    await expect(vault.attach("n1", bytes, "audio/webm", { transcribe: true, diarize: true })).rejects.toThrow();
    expect(sentBodies).toHaveLength(1);
  });
});
