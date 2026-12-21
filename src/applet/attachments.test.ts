// T-684 Phase 0.5–0.7 + Phase 1 Slice 1:
// Unified fileKind + first-bytes SVG refusal, Attachment shape & .part manifest collapse,
// includeAttachments on queryRecords/getRecord, unified vault.attach (all AttachSource variants + legacy aliases),
// vault.detach, vault.text pagination (text + audio transcript), vault.file with { width } thumbnail cache,
// scoped vaults.attachments / vaults.file (record check first, listed size pre-check, SVG magic refusal),
// app.pick({ camera: true }), and frameKit integration.
import { Blob as NodeBlob } from "node:buffer";
import { describe, expect, it, vi } from "vitest";
import { createRouter } from "./router";
import { createVaultModule, type RecordingSource, type VaultDeps, type VaultNote } from "./modules/vault";
import { createVaultsModule, type VaultsDeps } from "./modules/vaults";
import { createAppModule, type AppDeps, type ChosenFile } from "./modules/app";
import {
  checkListedAttachment,
  embedMarkdown,
  fileKind,
  imageDimensions,
  imageMagicType,
  isSafeTextBytes,
  listedPicture,
  normalizeAttachments,
  sliceTextWindow,
  storagePath,
} from "./files";
import { createMediaCache } from "../vault/mediaCache";
import { FRAME_KIT } from "./kits/frameKit";
import type { Manifest } from "./upload";

/** Minimal valid PNG header with an IHDR chunk declaring `w x h`. */
function makePng(w = 640, h = 480): Uint8Array {
  const b = new Uint8Array(24);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  b.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8);
  const dv = new DataView(b.buffer);
  dv.setUint32(16, w, false);
  dv.setUint32(20, h, false);
  return b;
}

const PNG = makePng(640, 480);
const SVG_BYTES = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const WEBM_BYTES = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x02, 0x03, 0x04]);

describe("fileKind, magic bytes, image dimensions, and embedMarkdown (T-684 0.5–0.6)", () => {
  it("classifies all six attachment kinds consistently and never treats SVG or HTML as image or text", () => {
    expect(fileKind({ mimeType: "image/png", name: "photo.png" })).toBe("image");
    expect(fileKind({ mimeType: "audio/webm", name: "note.webm" })).toBe("audio");
    expect(fileKind({ mimeType: "video/mp4", name: "clip.mp4" })).toBe("video");
    expect(fileKind({ mimeType: "application/pdf", name: "spec.pdf" })).toBe("pdf");
    expect(fileKind({ mimeType: "text/markdown", name: "readme.md" })).toBe("text");
    expect(fileKind({ mimeType: "application/zip", name: "archive.zip" })).toBe("file");
    // SVG and HTML are always downgraded to "file" regardless of mime, extension, or disguised bytes
    expect(fileKind({ mimeType: "image/svg+xml", name: "icon.svg" })).toBe("file");
    expect(fileKind({ mimeType: "image/png", name: "icon.svg" })).toBe("file");
    expect(fileKind({ mimeType: "image/png", name: "photo.png", bytes: SVG_BYTES })).toBe("file");
    expect(fileKind({ mimeType: "text/html", name: "page.html" })).toBe("file");
    expect(fileKind({ mimeType: "text/plain", name: "page.html" })).toBe("file");
    expect(imageMagicType(PNG)).toBe("image/png");
    expect(imageMagicType(SVG_BYTES)).toBeNull();
  });

  it("reads PNG dimensions from header bytes and escapes markdown embeds safely", () => {
    expect(imageDimensions(PNG)).toEqual({ width: 640, height: 480 });
    expect(embedMarkdown("my [cat] (1).png", "2026-12-11/my (cat).png")).toBe(
      "![my \\[cat\\] (1).png](/api/storage/2026-12-11/my%20%28cat%29.png)",
    );
  });

  it("refuses oversized listed attachments BEFORE downloading", () => {
    const list = [{ id: "a1", path: "2026-12-11/huge.png", mimeType: "image/png", size: 26 * 1024 * 1024 }];
    expect(() => checkListedAttachment("2026-12-11/huge.png", list, { sounds: false, text: true })).toThrow(/too_large|/);
    try {
      checkListedAttachment("2026-12-11/huge.png", list, { sounds: false, text: true });
      expect.unreachable();
    } catch (e) {
      expect(e).toMatchObject({ code: "too_large" });
    }
  });
});

describe("vault.attachments, .part manifest collapse, and includeAttachments (T-684 Phase 1)", () => {
  const OWL = "2026-12-11/1763912345678-owl.png";
  const PART1 = "2026-12-11/1764-book.epub.part1.part";
  const PART2 = "2026-12-11/1765-book.epub.part2.part";
  const manifest: Manifest = {
    name: "Guide.epub",
    type: "application/epub+zip",
    size: 16_000_000,
    parts: [
      { path: PART1, size: 8_000_000, sha256: "aa", id: "p1" },
      { path: PART2, size: 8_000_000, sha256: "bb", id: "p2" },
    ],
  };

  it("a file listed with the name it came with (original_name, T-700 R2) shows by it, not by its stored path", () => {
    const [a] = normalizeAttachments([{ id: "a1", path: "2026-12-12/1765-5f3c0a9e.bin", mimeType: "application/octet-stream", metadata: { original_name: "firmware.bin" } }]);
    expect(a).toMatchObject({ name: "firmware.bin", path: "2026-12-12/1765-5f3c0a9e.bin" });
  });
  it("collapses legacy .part upload manifests into a single logical Attachment", () => {
    const raw = [
      { id: "att-owl", path: OWL, mimeType: "image/png", size: 1234, metadata: { width: 640, height: 480 } },
      { id: "p1", path: PART1, mimeType: "application/octet-stream", size: 8_000_000 },
      { id: "p2", path: PART2, mimeType: "application/octet-stream", size: 8_000_000 },
    ];
    const atts = normalizeAttachments(raw, { id: "r1", metadata: { upload: manifest } });
    expect(atts).toHaveLength(2);
    expect(atts[0]).toMatchObject({
      id: "att-owl",
      path: OWL,
      name: "owl.png",
      type: "image/png",
      kind: "image",
      size: 1234,
      width: 640,
      height: 480,
      embed: `![owl.png](/api/storage/${OWL})`,
      recordId: "r1",
    });
    // listed newest first, the collapsed entry still names its first part, id and path together
    const reversed = normalizeAttachments([raw[2], raw[1]], { id: "r1", metadata: { upload: manifest } });
    expect(reversed[0]).toMatchObject({ id: "p1", path: PART1 });
    expect(atts[1]).toMatchObject({
      id: "p1",
      path: PART1,
      name: "Guide.epub",
      type: "application/epub+zip",
      kind: "file",
      size: 16_000_000,
      parts: 2,
      recordId: "r1",
    });
  });

  it("returns normalized attachments from vault.attachments and hydrates include_attachments on query & get", async () => {
    const note: VaultNote = {
      id: "r1",
      path: "Books/Guide",
      content: "notes",
      tags: ["book"],
      metadata: { upload: manifest },
      updatedAt: "2026-12-11T00:00:00Z",
    };
    const deps: VaultDeps = {
      listPaths: async () => [{ id: "r1", path: "Books/Guide", updatedAt: note.updatedAt }],
      getNote: async (ref) => {
        if (ref === "r1" || ref === "Books/Guide") return note;
        throw new Error("missing");
      },
      search: async () => [],
      list: async () => [note],
      attachments: async () => [
        { id: "att-owl", path: OWL, mimeType: "image/png", size: 1234 },
        { id: "p1", path: PART1, mimeType: "application/octet-stream", size: 8_000_000 },
        { id: "p2", path: PART2, mimeType: "application/octet-stream", size: 8_000_000 },
      ],
    };
    const router = createRouter([createVaultModule(deps)]);
    const grant = { "vault.read": ["Books/"] };
    const ctx = { charge() {}, closed: () => false };

    const listed = await router.call("vault", "attachments", { id: "r1" }, grant, ctx) as { name: string; parts?: number }[];
    expect(listed.map((a) => [a.name, a.parts])).toEqual([["owl.png", undefined], ["Guide.epub", 2]]);

    const got = await router.call("vault", "fetch", { method: "GET", path: "/api/notes/r1?include_attachments=true", headers: {}, body: null }, grant, ctx) as { status: number; body: string };
    expect(got.status).toBe(200);
    expect(JSON.parse(got.body).attachments).toHaveLength(2);

    const queried = await router.call("vault", "fetch", { method: "GET", path: "/api/notes?path_prefix=Books/&include_attachments=true", headers: {}, body: null }, grant, ctx) as { status: number; body: string };
    expect(queried.status).toBe(200);
    const rows = JSON.parse(queried.body);
    expect(rows).toHaveLength(1);
    expect(rows[0].attachments).toHaveLength(2);
    expect(rows[0].attachments[1]).toMatchObject({ name: "Guide.epub", parts: 2 });
  });
});

describe("unified vault.attach (all sources + legacy aliases), vault.detach, and vault.text", () => {
  const OWL = "2026-12-11/1763912345678-owl.png";
  const TXT = "2026-12-11/1764-notes.txt";
  const AUDIO = "2026-12-11/1765-voice.webm";
  const PART1 = "2026-12-11/1766-big.zip.part1.part";
  const PART2 = "2026-12-11/1767-big.zip.part2.part";

  function setup(o: { offline?: boolean; sendOffline?: boolean } = {}) {
    const notes: Record<string, VaultNote> = {
      r1: { id: "r1", path: "Recipes/Toast", content: "toast", tags: ["recipe"], metadata: {}, updatedAt: "2026-12-11T00:00:00Z" },
      r2: { id: "r2", path: "Recipes/Soup", content: "soup", tags: ["recipe"], metadata: {}, updatedAt: "2026-12-11T00:00:00Z" },
      // the hub writes a sound's words into its record's body
      r4: { id: "r4", path: "Recipes/Voice memo", content: "Hello world from Parachute", tags: [], metadata: {}, updatedAt: "2026-12-11T00:00:00Z" },
      r6: { id: "r6", path: "Recipes/Snake", content: "words", tags: [], metadata: {}, updatedAt: "2026-12-11T00:00:00Z" },
      r7: { id: "r7", path: "Recipes/Long", content: "_Transcript pending._", tags: [], metadata: {}, updatedAt: "2026-12-11T00:00:00Z" },
      r5: { id: "r5", path: "Recipes/Untranscribed", content: "my own words", tags: [], metadata: {}, updatedAt: "2026-12-11T00:00:00Z" },
      r3: {
        id: "r3",
        path: "Recipes/Archive",
        content: "",
        tags: [],
        metadata: {
          upload: {
            name: "big.zip",
            type: "application/zip",
            size: 1000,
            parts: [
              { path: PART1, size: 500, sha256: "a", id: "dp1" },
              { path: PART2, size: 500, sha256: "b", id: "dp2" },
            ],
          },
        },
        updatedAt: "2026-12-11T00:00:00Z",
      },
    };
    const attached: Record<string, Record<string, unknown>[]> = {
      r1: [
        { id: "a-owl", path: OWL, mimeType: "image/png", size: PNG.byteLength },
        { id: "a-txt", path: TXT, mimeType: "text/plain", size: 26 },
        { id: "a-aud", path: AUDIO, mimeType: "audio/webm", size: 8, metadata: { transcribe_status: "pending" } },
      ],
      r4: [{ id: "a-memo", path: AUDIO, mimeType: "audio/webm", size: 8, metadata: { transcribe_status: "done" } }],
      r5: [{ id: "a-bare", path: AUDIO, mimeType: "audio/webm", size: 8 }],
      // a hub that lists its type as mime_type
      r6: [{ id: "a-snake", path: AUDIO, mime_type: "audio/webm", size: 8, metadata: { transcribe_status: "done" } }],
      r7: [{ id: "a-prog", path: AUDIO, mimeType: "audio/webm", size: 8, metadata: { transcribe_status: "transcribing", transcribe_progress: { done: 4, of: 9 } } }],
      r2: [],
      r3: [
        { id: "dp1", path: PART1, mimeType: "application/octet-stream", size: 500 },
        { id: "dp2", path: PART2, mimeType: "application/octet-stream", size: 500 },
      ],
    };
    const detached: [string, string][] = [];
    const attachedCalls: { id: string; type: string; meta?: unknown }[] = [];
    const emitted: { event: string; data: unknown }[] = [];
    const savedMeta: unknown[] = [];

    const chosenFile: ChosenFile = {
      name: "cover.png",
      type: "image/png",
      size: PNG.byteLength,
      file: new NodeBlob([PNG], { type: "image/png" }) as unknown as File,
    };
    const recSource: RecordingSource = {
      vault: "home",
      rec: { id: "rrec12345", name: "Morning walk", started: 1, seconds: 42, parts: 1, bytes: 8000, type: "audio/webm", state: "done", sent: { vault: "home", note: "r2", parts: [AUDIO], transcribe: true, done: true } },
      part: async () => ({ bytes: WEBM_BYTES.buffer.slice(0) as ArrayBuffer, type: "audio/webm" }),
      whole: async () => null,
      keep: async () => {},
    };

    const mediaCache = createMediaCache();
    const deps: VaultDeps = {
      listPaths: async () => [],
      search: async () => [],
      getNote: async (ref) => {
        // the hub out of reach: the browser's own words for it
        if (o.offline) throw Object.assign(new TypeError("Failed to fetch"), { status: 0 });
        const hit = Object.values(notes).find((n) => n.id === ref || n.path === ref);
        if (!hit) throw new Error("not found");
        return hit;
      },
      save: async (id, _c, _at, more) => { savedMeta.push([id, more]); return notes[id]; },
      attachments: async (id) => [...(attached[id] ?? [])],
      file: async (p) => {
        if (p === TXT) return new NodeBlob([new TextEncoder().encode("abcdefghijklmnopqrstuvwxyz")], { type: "text/plain" }) as unknown as Blob;
        if (p === OWL) return new NodeBlob([PNG], { type: "image/png" }) as unknown as Blob;
        throw new Error("not found");
      },
      attach: async (id, bytes, type, _transcribe, meta) => {
        if (o.sendOffline) throw Object.assign(new TypeError("Failed to fetch"), { status: 0 });
        attachedCalls.push({ id, type, meta });
        const name = meta?.name ?? "file.bin";
        const path = `2026-12-11/999-${name}`;
        const row = { id: `att-${attachedCalls.length}`, path, mimeType: type, size: bytes.byteLength };
        (attached[id] ??= []).push(row);
        return row;
      },
      detach: async (id, attId) => {
        detached.push([id, attId]);
        attached[id] = (attached[id] ?? []).filter((a) => a.id !== attId);
      },
      attachPath: async (id, path, mimeType) => {
        const row = { id: "att-re", path, mimeType };
        (attached[id] ??= []).push(row);
        return row;
      },
      upload: async (_id, chosen, progress) => {
        progress({ sent: chosen.size, size: chosen.size });
        return {
          name: chosen.name,
          type: chosen.type,
          size: chosen.size,
          parts: [{ path: "2026-12-11/100-cover.png", size: chosen.size, sha256: "abc", id: "up1" }],
        };
      },
      sendRecording: async (_id, _from, _t, progress) => {
        progress(1, 1);
        return { parts: 1 };
      },
    };

    const mod = createVaultModule(deps, {
      vaultKey: "home",
      mediaCache,
      files: (h) => (h === "f1" ? chosenFile : undefined),
      recordings: async (id) => (id === "rrec12345" ? recSource : null),
      emit: (event, data) => emitted.push({ event, data }),
    });
    const router = createRouter([mod]);
    const grant = { "vault.read": ["Recipes/"], "vault.update": ["Recipes/"] };
    const ctx = { charge() {}, closed: () => false };
    return { router, grant, ctx, attachedCalls, detached, emitted, savedMeta, mediaCache, attached };
  }

  it("handles bytes (keeping real name + measuring PNG width/height), picked handle, recording, and existing Attachment through vault.attach", async () => {
    const { router, grant, ctx, attachedCalls, emitted } = setup();

    // 1. Raw bytes with real file name & image dimension measurement
    const byBytes = await router.call("vault", "attach", {
      noteId: "r2",
      bytes: PNG.buffer.slice(0),
      type: "image/png",
      name: "Holiday [1].png",
    }, grant, ctx) as Record<string, unknown>;
    expect(byBytes).toMatchObject({
      name: "Holiday [1].png",
      type: "image/png",
      kind: "image",
      width: 640,
      height: 480,
      embed: "![Holiday \\[1\\].png](/api/storage/2026-12-11/999-Holiday%20%5B1%5D.png)",
      recordId: "r2",
    });
    expect(attachedCalls[0].meta).toEqual({ name: "Holiday [1].png", width: 640, height: 480 });

    // 2. Picked file handle via vault.attach + legacy vault.upload
    const byFile = await router.call("vault", "attach", { noteId: "r2", file: "f1", id: "u1" }, grant, ctx) as Record<string, unknown>;
    expect(byFile).toMatchObject({
      id: "up1",
      path: "2026-12-11/100-cover.png",
      name: "cover.png",
      kind: "image",
      width: 640,
      height: 480,
      embed: "![cover.png](/api/storage/2026-12-11/100-cover.png)",
    });
    expect(emitted.some((e) => e.event === "vault.upload")).toBe(true);

    const legacyUpload = await router.call("vault", "upload", { noteId: "r2", file: "f1", id: "u2" }, grant, ctx) as Manifest;
    expect(legacyUpload.parts[0].path).toBe("2026-12-11/100-cover.png");

    // 3. Kept recording via vault.attach + legacy vault.attachRecording
    const byRec = await router.call("vault", "attach", { noteId: "r2", recording: "rrec12345", transcribe: true, id: "rec1" }, grant, ctx) as Record<string, unknown>;
    expect(byRec).toMatchObject({
      name: "Morning walk",
      kind: "audio",
      seconds: 42,
      parts: 1,
      transcribe: true,
      path: AUDIO,
    });
    const legacyRec = await router.call("vault", "attachRecording", { noteId: "r2", recording: "rrec12345", transcribe: true, id: "rec2" }, grant, ctx);
    expect(legacyRec).toEqual({ parts: 1 });

    // 4. Existing attachment via vault.attach + legacy vault.attachFrom
    const byFrom = await router.call("vault", "attach", { noteId: "r2", from: "r1", path: OWL }, grant, ctx) as Record<string, unknown>;
    expect(byFrom).toMatchObject({ path: OWL, type: "image/png", kind: "image", embed: `![owl.png](/api/storage/${OWL})` });

    // 5. Invalid diarize values rejected on attach and attachRecording
    await expect(router.call("vault", "attach", { noteId: "r2", bytes: PNG.buffer.slice(0), type: "audio/ogg", transcribe: true, diarize: "always" }, grant, ctx)).rejects.toThrow();
    await expect(router.call("vault", "attachRecording", { noteId: "r2", recording: "rrec12345", transcribe: true, diarize: 1 }, grant, ctx)).rejects.toThrow();
  });

  it("offline, every way to attach says so: never the card's out_of_scope refusal (T-700 R2)", async () => {
    const { router, grant, ctx, attachedCalls } = setup({ offline: true });
    for (const params of [
      { noteId: "r2", bytes: PNG.buffer.slice(0), type: "image/png", name: "cover.png" },
      { noteId: "r2", file: "f1", id: "u1" },
      { noteId: "r2", from: "r1", path: OWL },
    ]) {
      const e = await router.call("vault", "attach", params, grant, ctx).then(() => null, (x: unknown) => x as { code?: string; message?: string });
      expect(e).toMatchObject({ code: "failed", message: "Can't attach while offline. Try again once you're back online." });
    }
    expect(attachedCalls).toEqual([]);
    // the note read from what the device kept, its bytes then going nowhere: said the same
    const kept = setup({ sendOffline: true });
    await expect(kept.router.call("vault", "attach", { noteId: "r2", bytes: PNG.buffer.slice(0), type: "image/png" }, kept.grant, kept.ctx)).rejects.toMatchObject({ code: "failed", message: "Can't attach while offline. Try again once you're back online." });
    // online, a note outside its folders is still the card's refusal
    const online = setup();
    await expect(online.router.call("vault", "attach", { noteId: "r2", bytes: PNG.buffer.slice(0), type: "image/png" }, { "vault.read": ["Recipes/"], "vault.update": ["Journal/"] }, online.ctx)).rejects.toMatchObject({ code: "out_of_scope" });
  });

  it("detaches regular attachments and multi-part .part manifests, evicting media cache entries", async () => {
    const { router, grant, ctx, detached, savedMeta, mediaCache } = setup();
    mediaCache.set("home", OWL, { bytes: PNG.buffer.slice(0) as ArrayBuffer, type: "image/png" });
    expect(mediaCache.has("home", OWL)).toBe(true);

    expect(await router.call("vault", "detach", { id: "r1", path: OWL }, grant, ctx)).toBeNull();
    expect(detached).toEqual([["r1", "a-owl"]]);
    expect(mediaCache.has("home", OWL)).toBe(false);

    // Detaching a collapsed .part manifest detaches every part and clears metadata.upload
    // by any of its parts' paths (here the second's): the whole of it
    expect(await router.call("vault", "detach", { id: "r3", path: PART2 }, grant, ctx)).toBeNull();
    expect(detached).toContainEqual(["r3", "dp1"]);
    expect(detached).toContainEqual(["r3", "dp2"]);
    expect(savedMeta).toEqual([["r3", { metadata: { upload: null } }]]);
  });

  it("answers a sent recording as sent when the read for its id is refused (review, T-684)", async () => {
    const { router, grant } = setup();
    let n = 0;
    const tight = { charge() { if (++n > 1) throw Object.assign(new Error("rate_limited"), { code: "rate_limited" }); }, closed: () => false };
    const got = await router.call("vault", "attach", { noteId: "r2", recording: "rrec12345", transcribe: true }, grant, tight) as { id: string | null; parts: number };
    expect(got).toMatchObject({ id: null, parts: 1 });
  });

  it("goes on with a detach that stopped part way: only the pieces still on the record (review, T-684)", async () => {
    const { router, grant, ctx, detached, savedMeta, attached } = setup();
    attached.r3 = attached.r3.filter((a) => a.id !== "dp1"); // the first piece came off before it stopped
    expect(await router.call("vault", "detach", { id: "r3", path: PART2 }, grant, ctx)).toBeNull();
    expect(detached).toEqual([["r3", "dp2"]]);
    expect(savedMeta).toEqual([["r3", { metadata: { upload: null } }]]);
  });

  it("takes a thumbnail width worked out from the screen to the nearest pixel (review, T-684)", async () => {
    const { router, grant, ctx } = setup();
    const blob = await router.call("vault", "file", { id: "r1", path: OWL, width: 133 * 1.5 }, grant, ctx) as { type: string };
    expect(blob.type).toBe("image/png");
    await expect(router.call("vault", "file", { id: "r1", path: OWL, width: Number.NaN }, grant, ctx)).rejects.toMatchObject({ code: "bad_params" });
  });

  it("paginates text attachments and audio transcripts via vault.text and refuses binary images", async () => {
    const { router, grant, ctx } = setup();

    // Text file pagination
    const p1 = await router.call("vault", "text", { id: "r1", path: TXT, offset: 0, length: 10 }, grant, ctx);
    expect(p1).toEqual({ text: "abcdefghij", total: 26, next: 10 });
    const p2 = await router.call("vault", "text", { id: "r1", path: TXT, offset: 10, length: 10 }, grant, ctx);
    expect(p2).toEqual({ text: "klmnopqrst", total: 26, next: 20 });
    const p3 = await router.call("vault", "text", { id: "r1", path: TXT, offset: 20, length: 10 }, grant, ctx);
    expect(p3).toEqual({ text: "uvwxyz", total: 26, next: null });

    // Audio transcript pagination
    const t1 = await router.call("vault", "text", { id: "r4", path: AUDIO, offset: 0, length: 11 }, grant, ctx);
    expect(t1).toEqual({ text: "Hello world", total: 26, next: 11 });
    const t2 = await router.call("vault", "text", { id: "r4", path: AUDIO, offset: 12, length: 50 }, grant, ctx);
    expect(t2).toEqual({ text: "from Parachute", total: 26, next: null });
    // not yet transcribed, or never asked to be: said, never an empty transcript
    await expect(router.call("vault", "text", { id: "r1", path: AUDIO }, grant, ctx)).rejects.toThrow(/isn't ready yet/);
    await expect(router.call("vault", "text", { id: "r7", path: AUDIO }, grant, ctx)).rejects.toThrow(/isn't ready yet \(Transcribing 4 of 9…\)/);
    await expect(router.call("vault", "text", { id: "r5", path: AUDIO }, grant, ctx)).rejects.toThrow(/no transcript/);
    expect(await router.call("vault", "text", { id: "r6", path: AUDIO }, grant, ctx)).toEqual({ text: "words", total: 5, next: null });

    // Refuses non-text / non-audio kinds
    await expect(router.call("vault", "text", { id: "r1", path: OWL }, grant, ctx)).rejects.toMatchObject({ code: "out_of_scope" });
  });
});

describe("bounded on-device mediaCache & vault.file({ width }) thumbnails", () => {
  it("evicts LRU entries past maxBytes and avoids redundant hub downloads for repeated thumbnails", async () => {
    const OWL = "2026-12-11/1763-owl.png";
    const resizedCalls: number[] = [];
    const cache = createMediaCache({
      maxBytes: 120,
      maxEntries: 10,
      resizer: async (_bytes, type, width) => {
        resizedCalls.push(width);
        const thumb = makePng(width, Math.round(width * 0.75));
        return { bytes: thumb.buffer.slice(0) as ArrayBuffer, type };
      },
    });
    let fetches = 0;
    const note: VaultNote = { id: "r1", path: "Photos/Owl", content: "", tags: [] };
    const deps: VaultDeps = {
      listPaths: async () => [],
      search: async () => [],
      getNote: async () => note,
      attachments: async () => [{ id: "a1", path: OWL, mimeType: "image/png", size: PNG.byteLength }],
      file: async () => { fetches++; return new NodeBlob([PNG], { type: "image/png" }) as unknown as Blob; },
    };
    const router = createRouter([createVaultModule(deps, { vaultKey: "v1", mediaCache: cache })]);
    const grant = { "vault.read": ["Photos/"] };
    const ctx = { charge() {}, closed: () => false };

    // First thumbnail fetches original once & resizes to 200px
    const thumb1 = await router.call("vault", "file", { id: "r1", path: OWL, width: 200 }, grant, ctx) as { bytes: ArrayBuffer; type: string };
    expect(imageDimensions(thumb1.bytes)).toEqual({ width: 200, height: 150 });
    expect(fetches).toBe(1);
    expect(resizedCalls).toEqual([200]);

    // Second request at same width hits thumbnail cache: zero hub downloads, zero re-resizes
    const thumb2 = await router.call("vault", "file", { id: "r1", path: OWL, width: 200 }, grant, ctx) as { bytes: ArrayBuffer; type: string };
    expect(imageDimensions(thumb2.bytes)).toEqual({ width: 200, height: 150 });
    expect(fetches).toBe(1);
    expect(resizedCalls).toEqual([200]);

    // Request at different width reuses cached original: still only 1 hub download
    const thumb3 = await router.call("vault", "file", { id: "r1", path: OWL, width: 320 }, grant, ctx) as { bytes: ArrayBuffer; type: string };
    expect(imageDimensions(thumb3.bytes)).toEqual({ width: 320, height: 240 });
    expect(fetches).toBe(1);
    expect(resizedCalls).toEqual([200, 320]);

    // LRU byte-size eviction keeps cache bounded under maxBytes (120)
    cache.set("v1", "2026-12-11/big1.png", { bytes: new ArrayBuffer(80), type: "image/png" });
    cache.set("v1", "2026-12-11/big2.png", { bytes: new ArrayBuffer(80), type: "image/png" });
    expect(cache.stats().bytes).toBeLessThanOrEqual(120);
    expect(cache.has("v1", "2026-12-11/big1.png")).toBe(false);
    expect(cache.has("v1", "2026-12-11/big2.png")).toBe(true);

    // forgetVault clears only that vault
    cache.set("v2", "2026-12-11/keep.png", { bytes: new ArrayBuffer(10), type: "image/png" });
    cache.forgetVault("v1");
    expect(cache.has("v1", "2026-12-11/big2.png")).toBe(false);
    expect(cache.has("v2", "2026-12-11/keep.png")).toBe(true);
  });
});

describe("vaults.attachments and scoped vaults.file (T-684 0.6 + Phase 1)", () => {
  const OWL = "2026-12-11/1763912345678-owl.png";
  const FAKE_SVG = "2026-12-11/1764-fake.png";
  const BIG = "2026-12-11/1765-huge.png";

  it("checks the record FIRST (refusing Tier 0/1 trust records before listing/downloading), checks listed size before download, and refuses SVG magic bytes disguised as PNG", async () => {
    const fetched: string[] = [];
    const listed: string[] = [];
    const recs: Record<string, Record<string, unknown>> = {
      ok: { id: "ok", path: "Notes/Hello", types: [], tags: [], fields: {} },
      secret: { id: "secret", path: "Parachute/Approvals/a1", types: ["parachute/approval"], tags: [], fields: {} },
    };
    const deps = {
      list: () => [{ key: "home", name: "home", host: "hub.example", mine: true, home: true, level: "read", connector: "", view: null, reach: "anyone" }],
      door: async () => "records",
      mediaCache: createMediaCache(),
      request: async (_v: string, method: string, path: string) => {
        if (method === "GET" && path.startsWith("/types")) return [];
        const m = method === "GET" && /^\/records\/([^/?]+)\?/.exec(path);
        if (m && recs[m[1]]) return recs[m[1]];
        if (path.endsWith("/attachments")) {
          listed.push(path);
          return [
            { id: "a1", path: OWL, mimeType: "image/png", size: PNG.byteLength },
            { id: "a2", path: FAKE_SVG, mimeType: "image/png", size: SVG_BYTES.byteLength },
            { id: "a3", path: BIG, mimeType: "image/png", size: 30 * 1024 * 1024 },
          ];
        }
        throw new Error("404 not found");
      },
      file: async (_v: string, p: string) => {
        fetched.push(p);
        if (p === FAKE_SVG) return new NodeBlob([SVG_BYTES], { type: "image/png" });
        return new NodeBlob([PNG], { type: "image/png" });
      },
    } as unknown as VaultsDeps;

    const router = createRouter([createVaultsModule(["vaults"], deps)]);
    const ctx = { charge() {}, closed: () => false };

    // 1. Tier 1 approval record is refused BEFORE listing or downloading attachments
    await expect(router.call("vaults", "file", { vault: "home", id: "secret", path: OWL }, {}, ctx)).rejects.toMatchObject({ code: "out_of_scope" });
    await expect(router.call("vaults", "attachments", { vault: "home", id: "secret" }, {}, ctx)).rejects.toMatchObject({ code: "out_of_scope" });
    expect(listed).toEqual([]);
    expect(fetched).toEqual([]);

    // 2. Listed size over 25 MB is refused BEFORE downloading
    await expect(router.call("vaults", "file", { vault: "home", id: "ok", path: BIG }, {}, ctx)).rejects.toMatchObject({ code: "too_large" });
    expect(fetched).toEqual([]);

    // 3. SVG payload disguised as image/png (.png) is refused by first-bytes magic check
    await expect(router.call("vaults", "file", { vault: "home", id: "ok", path: FAKE_SVG }, {}, ctx)).rejects.toMatchObject({ code: "out_of_scope" });

    // 4. Valid PNG succeeds and vaults.attachments returns normalized entries
    const got = await router.call("vaults", "file", { vault: "home", id: "ok", path: OWL, width: 200 }, {}, ctx) as { type: string; bytes: ArrayBuffer };
    expect(got.type).toBe("image/png");
    const atts = await router.call("vaults", "attachments", { vault: "home", id: "ok" }, {}, ctx) as { path: string; embed: string }[];
    expect(atts[0]).toMatchObject({ path: OWL, embed: `![owl.png](/api/storage/${OWL})` });
  });
});

describe("app.pick({ camera: true }) validation and forwarding", () => {
  it("validates camera boolean and forwards camera flag to deps.pick and deps.choose", async () => {
    const pick = vi.fn(async () => []);
    const choose = vi.fn(async () => []);
    const deps = { pick, choose } as unknown as AppDeps;
    const router = createRouter([createAppModule(["attach"], deps)]);
    const ctx = { charge() {}, closed: () => false };

    await router.call("app", "pick", { camera: true, accept: "image/*" }, {}, ctx);
    expect(pick).toHaveBeenCalledWith(["image/*"], false, true);

    await router.call("app", "pick", { camera: true, bytes: false }, {}, ctx);
    expect(choose).toHaveBeenCalledWith([], false, true);

    await expect(router.call("app", "pick", { camera: "yes" }, {}, ctx)).rejects.toMatchObject({ code: "bad_params" });
  });
});

describe("frameKit unified vault.attach, attachments, detach, text, file, and vaults mirrors", () => {
  it("routes all AttachSource shapes and new methods over postMessage cleanly", async () => {
    const calls: { ns: string; method: string; params: Record<string, unknown> }[] = [];
    const listeners: ((ev: { data: unknown; source?: unknown }) => void)[] = [];
    const fakeParent = {
      postMessage(m: Record<string, unknown>) {
        if (m.uni === 1 && m.ns && m.method) {
          calls.push({ ns: String(m.ns), method: String(m.method), params: m.params as Record<string, unknown> });
          queueMicrotask(() => {
            const reply = m.method === "file"
              ? { uni: 1, id: m.id, ok: true, result: { bytes: PNG.buffer.slice(0), type: "image/png" } }
              : { uni: 1, id: m.id, ok: true, result: { id: "a1", path: "2026-12-11/x.png", name: "x.png", type: "image/png", kind: "image", size: 24, embed: "![x.png](/api/storage/2026-12-11/x.png)" } };
            for (const fn of listeners) fn({ data: reply, source: fakeParent });
          });
        }
      },
    };
    const fakeWin: Record<string, unknown> = {
      __UniVC: {
        VaultClient: class {
          getNote = vi.fn(async (_id: string, opts: unknown) => ({ id: "r1", path: "Notes/A", content: "", metadata: {}, _opts: opts }));
          queryNotes = vi.fn(async () => []);
        },
        toNotesSearchParams: () => new URLSearchParams(),
      },
      addEventListener: (_t: string, fn: (ev: { data: unknown }) => void) => listeners.push(fn),
      removeEventListener: () => {},
      document: { documentElement: { style: { setProperty() {} }, setAttribute() {} }, addEventListener() {} },
      parent: fakeParent,
      Blob: NodeBlob,
    };
    const run = new Function("window", "parent", "document", "addEventListener", "Blob", FRAME_KIT);
    run(fakeWin, fakeParent, fakeWin.document, fakeWin.addEventListener, NodeBlob);
    const kit = fakeWin.parachute as {
      vault: {
        getRecord(id: string, o?: { includeAttachments?: boolean }): Promise<Record<string, unknown>>;
        attachments(id: string): Promise<unknown>;
        attach(id: string, src: unknown, opts?: unknown, legacy?: unknown): Promise<unknown>;
        attachRecording(id: string, rec: unknown, opts?: unknown): Promise<unknown>;
        queueAttach(id: string, bytes: unknown, type: string, opts?: unknown): Promise<unknown>;
        queueAttachRecording(id: string, rec: unknown, opts?: unknown): Promise<unknown>;
        detach(id: string, file: unknown): Promise<unknown>;
        text(id: string, file: unknown, o?: { offset?: number; length?: number }): Promise<unknown>;
        file(id: string, file: unknown, o?: { width?: number }): Promise<Blob>;
      };
      vaults: {
        attachments(v: string, id: string): Promise<unknown>;
        file(v: string, id: string, file: unknown, o?: { width?: number }): Promise<Blob>;
      };
    };

    // getRecord forwards includeAttachments
    const rec = await kit.vault.getRecord("r1", { includeAttachments: true });
    expect(rec._opts).toEqual({ includeAttachments: true });

    // vault.attachments
    await kit.vault.attachments("r1");
    expect(calls.at(-1)).toEqual({ ns: "vault", method: "attachments", params: { id: "r1" } });

    // Unified attach: legacy 4-arg
    await kit.vault.attach("r1", PNG, "image/png", { name: "legacy.png" });
    expect(calls.at(-1)).toMatchObject({ ns: "vault", method: "attach", params: { noteId: "r1", type: "image/png", name: "legacy.png" } });

    // Unified attach: Blob
    const blob = new NodeBlob([PNG], { type: "image/png" });
    await kit.vault.attach("r1", blob, { name: "from-blob.png" });
    expect(calls.at(-1)).toMatchObject({ ns: "vault", method: "attach", params: { noteId: "r1", type: "image/png", name: "from-blob.png" } });

    // the old form with a Blob: its type and options are kept
    await kit.vault.attach("r1", new NodeBlob([PNG]), "audio/webm", { transcribe: true });
    expect(calls.at(-1)).toMatchObject({ ns: "vault", method: "attach", params: { noteId: "r1", type: "audio/webm", transcribe: true } });

    // Unified attach: { bytes, type, name }
    await kit.vault.attach("r1", { bytes: PNG, type: "image/png", name: "from-obj.png" });
    expect(calls.at(-1)).toMatchObject({ ns: "vault", method: "attach", params: { noteId: "r1", type: "image/png", name: "from-obj.png" } });

    // Unified attach: PickedFile handle
    await kit.vault.attach("r1", { file: "f42", name: "big.pdf", type: "application/pdf", size: 99 });
    expect(calls.at(-1)).toMatchObject({ ns: "vault", method: "attach", params: { noteId: "r1", file: "f42" } });

    // Unified attach: KeptRecording
    await kit.vault.attach("r1", { id: "rabc12345", name: "Memo", parts: 2 }, { transcribe: true });
    expect(calls.at(-1)).toMatchObject({ ns: "vault", method: "attach", params: { noteId: "r1", recording: "rabc12345", transcribe: true } });

    // diarize forwarded across attach (4-arg, Blob, bytes, recording), attachRecording, queueAttach, queueAttachRecording
    await kit.vault.attach("r1", PNG, "audio/ogg", { transcribe: true, diarize: true });
    expect(calls.at(-1)).toMatchObject({ ns: "vault", method: "attach", params: { noteId: "r1", type: "audio/ogg", transcribe: true, diarize: true } });
    await kit.vault.attach("r1", new NodeBlob([PNG]), "audio/webm", { transcribe: true, diarize: "auto" });
    expect(calls.at(-1)).toMatchObject({ ns: "vault", method: "attach", params: { noteId: "r1", type: "audio/webm", transcribe: true, diarize: "auto" } });
    await kit.vault.attach("r1", { bytes: PNG, type: "audio/ogg" }, { transcribe: true, diarize: false });
    expect(calls.at(-1)).toMatchObject({ ns: "vault", method: "attach", params: { noteId: "r1", type: "audio/ogg", transcribe: true, diarize: false } });
    await kit.vault.attach("r1", { id: "rabc12345", name: "Memo", parts: 2 }, { transcribe: true, diarize: true });
    expect(calls.at(-1)).toMatchObject({ ns: "vault", method: "attach", params: { noteId: "r1", recording: "rabc12345", transcribe: true, diarize: true } });
    await kit.vault.attachRecording("r1", "rabc12345", { transcribe: true, diarize: "auto" });
    expect(calls.at(-1)).toMatchObject({ ns: "vault", method: "attachRecording", params: { noteId: "r1", recording: "rabc12345", transcribe: true, diarize: "auto" } });
    await kit.vault.queueAttach("r1", PNG, "audio/ogg", { transcribe: true, diarize: true });
    expect(calls.at(-1)).toMatchObject({ ns: "vault", method: "queueAttach", params: { noteId: "r1", type: "audio/ogg", transcribe: true, diarize: true } });
    await kit.vault.queueAttachRecording("r1", "rabc12345", { transcribe: true, diarize: "auto" });
    expect(calls.at(-1)).toMatchObject({ ns: "vault", method: "queueAttachRecording", params: { noteId: "r1", recording: "rabc12345", transcribe: true, diarize: "auto" } });

    // Unified attach: existing Attachment
    await kit.vault.attach("r2", { path: "2026-12-11/x.png", recordId: "r1" });
    expect(calls.at(-1)).toEqual({ ns: "vault", method: "attach", params: { noteId: "r2", from: "r1", path: "2026-12-11/x.png" } });

    // vault.detach & vault.text & vault.file({ width }) accepting Attachment object
    const attObj = { path: "2026-12-11/x.png" };
    await kit.vault.detach("r1", attObj);
    expect(calls.at(-1)).toEqual({ ns: "vault", method: "detach", params: { id: "r1", path: "2026-12-11/x.png" } });

    await kit.vault.text("r1", attObj, { offset: 100, length: 500 });
    expect(calls.at(-1)).toEqual({ ns: "vault", method: "text", params: { id: "r1", path: "2026-12-11/x.png", offset: 100, length: 500 } });

    const outBlob = await kit.vault.file("r1", attObj, { width: 240 });
    expect(outBlob.type).toBe("image/png");
    expect(calls.at(-1)).toEqual({ ns: "vault", method: "file", params: { id: "r1", path: "2026-12-11/x.png", width: 240 } });

    // vaults.attachments & vaults.file({ width })
    await kit.vaults.attachments("home", "r1");
    expect(calls.at(-1)).toEqual({ ns: "vaults", method: "attachments", params: { vault: "home", id: "r1" } });

    await kit.vaults.file("home", "r1", attObj, { width: 320 });
    expect(calls.at(-1)).toEqual({ ns: "vaults", method: "file", params: { vault: "home", id: "r1", path: "2026-12-11/x.png", width: 320 } });
  });
});

describe("the media cache across sign-out and rules (review, T-684)", () => {
  it("never keeps what a fetch brings back after its vault was signed out", async () => {
    const cache = createMediaCache();
    let land!: (m: { type: string; bytes: ArrayBuffer }) => void;
    const going = cache.resolve("home", "2026-12-11/1-owl.png", { kind: "image" }, () => new Promise((ok) => { land = ok; }));
    cache.forgetVault("home");
    land({ type: "image/png", bytes: PNG.buffer.slice(0) as ArrayBuffer });
    await going;
    expect(cache.stats().entries).toBe(0);
  });

  it("keeps bytes checked under one rule apart from a caller checking under another", async () => {
    const cache = createMediaCache();
    const P = "2026-12-11/1-x.png";
    await cache.resolve("home", P, { kind: "text", isImage: false }, async () => ({ type: "text/plain", bytes: new TextEncoder().encode("hello").buffer as ArrayBuffer }));
    let fetched = 0;
    const got = await cache.resolve("home", P, { kind: "image" }, async () => { fetched++; return { type: "image/png", bytes: PNG.buffer.slice(0) as ArrayBuffer }; });
    expect(fetched).toBe(1);
    expect(got.type).toBe("image/png");
  });
});

describe("documents are never text handed to a frame (review, T-684)", () => {
  it("takes XML as a file, and finds SVG or XHTML behind a comment or a long prolog", () => {
    expect(fileKind({ mimeType: "application/xml", path: "2026-12-11/x.xml" })).toBe("file");
    expect(fileKind({ mimeType: "text/xml" })).toBe("file");
    expect(fileKind({ path: "2026-12-11/x.xml" })).toBe("file");
    const enc = (t: string) => new TextEncoder().encode(t);
    expect(isSafeTextBytes(enc('<!-- note --><svg xmlns="http://www.w3.org/2000/svg" onload="x()"/>'))).toBe(false);
    expect(isSafeTextBytes(enc(`<?xml version="1.0"?>${" ".repeat(900)}<svg/>`))).toBe(false);
    expect(isSafeTextBytes(enc('<html:script xmlns:html="http://www.w3.org/1999/xhtml">x()</html:script>'))).toBe(false);
    expect(isSafeTextBytes(enc("plain words, a < b"))).toBe(true);
  });
});

describe("smaller edges (review, T-684)", () => {
  it("never splits a character between two text windows", () => {
    const t = "ab😀cd";
    const first = sliceTextWindow(t, 0, 3);
    expect(first).toEqual({ text: "ab", total: 6, next: 2 });
    expect(sliceTextWindow(t, first.next!, 3).text).toBe("😀c");
  });
  it("gives a file in several pieces no embed, and takes a listed image/jpg as a picture", () => {
    const manifest = { name: "big.jpg", type: "image/jpeg", size: 20, parts: [{ path: "2026-12-11/a.part", size: 10, sha256: "a", id: "p1" }, { path: "2026-12-11/b.part", size: 10, sha256: "b", id: "p2" }] };
    const [one] = normalizeAttachments([{ id: "p1", path: "2026-12-11/a.part" }, { id: "p2", path: "2026-12-11/b.part" }], { id: "r", metadata: { upload: manifest } });
    expect(one).toMatchObject({ parts: 2, embed: "" });
    expect(listedPicture({ mimeType: "image/jpg" }, "2026-12-11/photo.jpg")).toBe("image/jpg");
    expect(listedPicture({ mimeType: "image/svg+xml" }, "2026-12-11/x.png")).toBeNull();
  });
  it("lists a stored name holding a % as it is", () => {
    const [a] = normalizeAttachments([{ id: "x", path: "2026-12-11/50% off.png", mimeType: "image/png" }], { id: "r" });
    expect(a?.path).toBe("2026-12-11/50% off.png");
  });
});

describe("round four (review, T-684)", () => {
  it("reads a stored name's own # or % from an encoded link, and still refuses a query or fragment", () => {
    expect(storagePath("2026-12-11/notes%231.txt")).toBe("2026-12-11/notes#1.txt");
    expect(storagePath("2026-12-11/50%25%20off.png")).toBe("2026-12-11/50% off.png");
    expect(storagePath("/api/storage/2026-12-11/x.png?x=1")).toBeNull();
    expect(storagePath("/api/storage/2026-12-11/x.png#y")).toBeNull();
  });
  it("takes words beginning BM as words, not a BMP", () => {
    expect(fileKind({ bytes: new TextEncoder().encode("BMW service log, 2024") })).not.toBe("image");
    const bmp = new Uint8Array(26); bmp.set([0x42, 0x4d]); bmp[14] = 40; bmp[18] = 4; bmp[22] = 3;
    expect(imageMagicType(bmp)).toBe("image/bmp");
    expect(imageDimensions(bmp)).toEqual({ width: 4, height: 3 });
  });
  it("names in a refusal what the call hands over", () => {
    expect(() => checkListedAttachment("2026-12-11/c.mp4", [{ path: "2026-12-11/c.mp4", mimeType: "video/mp4" }], { text: true })).toThrow("only a picture or a text file is handed over");
  });
  it("leaves a record's attachments out, not empty and not failed, when they aren't known offline", async () => {
    const note: VaultNote = { id: "r1", path: "Notes/A", content: "", tags: [], metadata: {}, updatedAt: "1" };
    const offline = Object.assign(new TypeError("Failed to fetch"), {});
    const deps: VaultDeps = { listPaths: async () => [], search: async () => [], getNote: async () => note, attachments: async () => { throw offline; } };
    const local = { isOffline: () => true, hasCoverage: async () => false, query: async () => ({ notes: [], localSearch: false }), getNote: async () => note, tags: async () => [], attachments: async () => "not_kept" as const, file: async () => "not_kept" as const };
    const router = createRouter([createVaultModule(deps, { local })]);
    const got = await router.call("vault", "fetch", { method: "GET", path: "/api/notes/r1?include_attachments=true", headers: {}, body: null }, { "vault.read": ["Notes/"] }, { charge() {}, closed: () => false }) as { status: number; body: string };
    expect(got.status).toBe(200);
    expect("attachments" in JSON.parse(got.body)).toBe(false);
  });
  it("sends an Attachment's listed path encoded, as a link writes it", async () => {
    const sent: Record<string, unknown>[] = [];
    const listeners: ((ev: { data: unknown; source?: unknown }) => void)[] = [];
    const parent = { postMessage(m: Record<string, unknown>) {
      if (m.uni === 1 && m.ns) { sent.push(m.params as Record<string, unknown>); queueMicrotask(() => { for (const fn of listeners) fn({ data: { uni: 1, id: m.id, ok: true, result: null }, source: parent }); }); }
    } };
    const win: Record<string, unknown> = { __UniVC: { VaultClient: class {}, toNotesSearchParams: () => new URLSearchParams() }, addEventListener: (_t: string, fn: (ev: { data: unknown }) => void) => listeners.push(fn), removeEventListener() {},
      document: { documentElement: { style: { setProperty() {} }, setAttribute() {} }, addEventListener() {} }, parent, Blob: NodeBlob };
    new Function("window", "parent", "document", "addEventListener", "Blob", FRAME_KIT)(win, parent, win.document, win.addEventListener, NodeBlob);
    await (win.parachute as { vault: { detach(id: string, f: unknown): Promise<unknown> } }).vault.detach("r1", { path: "2026-12-11/notes#1 50%.txt" });
    expect(sent.at(-1)).toEqual({ id: "r1", path: "2026-12-11/notes%231%2050%25.txt" });
    expect(storagePath(sent.at(-1)!.path as string)).toBe("2026-12-11/notes#1 50%.txt");
  });
});

describe("an AVIF under a general HEIF brand (review, T-684)", () => {
  it("is an AVIF when avif is among its compatible brands", () => {
    const ftyp = (major: string, compat: string) => { const b = new Uint8Array(32); b.set([0, 0, 0, 32, 0x66, 0x74, 0x79, 0x70]); b.set(new TextEncoder().encode(major), 8); b.set(new TextEncoder().encode(compat), 16); return b; };
    expect(imageMagicType(ftyp("mif1", "mif1avifmiaf"))).toBe("image/avif");
    expect(imageMagicType(ftyp("mif1", "mif1heicmiaf"))).toBe("image/heic");
  });
});

describe("vault.view & vaults.view scope, attachment membership & among verification (Phase 1 Slice 2)", () => {
  it("vault.view: a file past what the viewer holds (a sound, a video to save) says it is too large, unfetched", async () => {
    const opened: { items: readonly { fetchBytes: () => Promise<unknown> }[] }[] = [];
    const file = vi.fn(async () => new NodeBlob([new Uint8Array(8)], { type: "video/mp4" }) as unknown as Blob);
    const big = 400 * 1024 * 1024;
    const deps: VaultDeps = {
      listPaths: async () => [],
      search: async () => [],
      getNote: async () => ({ id: "r1", path: "Journal/Trip", content: "", tags: [], metadata: {}, updatedAt: "1" }),
      attachments: async () => [
        { id: "a1", path: "2026-12-11/talk.m4a", mimeType: "audio/mp4", size: big },
        { id: "a2", path: "2026-12-11/long.mp4", mimeType: "video/mp4", size: big },
      ],
      file,
    };
    const router = createRouter([createVaultModule(deps, { vaultKey: "home", view: (s) => opened.push(s) })]);
    const grant = { "vault.read": ["Journal/"] };
    await router.call("vault", "view", { id: "r1", path: "2026-12-11/talk.m4a" }, grant);
    await expect(opened[0].items[0].fetchBytes()).rejects.toThrow(/too large to open here/);
    expect(file).not.toHaveBeenCalled();
    // a video to save or share is held whole too: the same cap
    await router.call("vault", "view", { id: "r1", path: "2026-12-11/long.mp4" }, grant);
    await expect(opened[1].items[0].fetchBytes()).rejects.toThrow(/too large to open here/);
    expect(file).not.toHaveBeenCalled();
  });

  it("vault.view enforces read scope and attachment membership, filters out-of-scope among items, and opens viewer at target index", async () => {
    const opened: { vault: string; items: readonly { recordId: string; attachment: { path: string } }[]; index: number }[] = [];
    const notes: Record<string, VaultNote> = {
      r1: { id: "r1", path: "Journal/Trip", content: "", tags: [], metadata: {}, updatedAt: "1" },
      r2: { id: "r2", path: "Private/Secret", content: "", tags: [], metadata: {}, updatedAt: "1" },
    };
    const atts: Record<string, unknown[]> = {
      r1: [
        { id: "a1", path: "2026-12-11/one.png", mimeType: "image/png" },
        { id: "a2", path: "2026-12-11/two.png", mimeType: "image/png" },
      ],
      r2: [{ id: "a3", path: "2026-12-11/secret.png", mimeType: "image/png" }],
    };
    const deps: VaultDeps = {
      listPaths: async () => [],
      search: async () => [],
      getNote: async (id) => { if (!notes[id]) throw new Error("404"); return notes[id]; },
      attachments: async (id) => atts[id] ?? [],
      file: async () => new NodeBlob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], { type: "image/png" }) as unknown as Blob,
    };
    const router = createRouter([createVaultModule(deps, { vaultKey: "home", view: (s) => opened.push(s) })]);
    const grant = { "vault.read": ["Journal/"] };

    // Out-of-scope record refused
    await expect(router.call("vault", "view", { id: "r2", path: "2026-12-11/secret.png" }, grant)).rejects.toThrow();
    // Unattached file refused
    await expect(router.call("vault", "view", { id: "r1", path: "2026-12-11/missing.png" }, grant)).rejects.toThrow();

    // Valid target with mixed among (includes an out-of-scope record entry which must be dropped)
    await router.call("vault", "view", {
      id: "r1",
      path: "2026-12-11/two.png",
      among: [
        "2026-12-11/one.png",
        { recordId: "r2", path: "2026-12-11/secret.png" },
        "2026-12-11/two.png",
      ],
    }, grant);

    expect(opened).toHaveLength(1);
    expect(opened[0].items.map((i) => i.attachment.path)).toEqual(["2026-12-11/one.png", "2026-12-11/two.png"]);
    expect(opened[0].index).toBe(1);
  });

  it("vaults.view enforces held vault, tier policy, and attachment membership", async () => {
    const opened: { vault: string; items: readonly { attachment: { path: string } }[]; index: number }[] = [];
    const mod = createVaultsModule(["vaults"], {
      list: () => [{ key: "home", name: "Home", host: "hub.test", mine: true, home: true, level: "write", connector: "", view: null, reach: "anyone" }],
      door: async () => "records",
      request: async (_v, _m, path) => {
        if (path.includes("/attachments")) return [{ id: "a1", path: "2026-12-11/owl.png", mimeType: "image/png" }];
        if (path.includes("r-secret")) return { id: "r-secret", path: ".parachute/keys", types: [], tags: [], fields: {}, updatedAt: "1" };
        return { id: "r1", path: "Notes/Owl", types: [], tags: [], fields: {}, updatedAt: "1" };
      },
      file: async () => new NodeBlob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], { type: "image/png" }) as unknown as Blob,
      view: (s) => opened.push(s),
      watch: () => () => {},
      access: async () => ({ level: "write", mine: true, home: true, hub: "hub.test", connector: "", applets: [] }),
      applets: async () => [],
      revoke: async () => {},
      readOnly: async () => {},
      confirm: async () => "yes",
      emit: () => {},
    });
    const router = createRouter([mod]);

    // Unheld vault refused
    await expect(router.call("vaults", "view", { vault: "other", id: "r1", path: "2026-12-11/owl.png" }, {})).rejects.toThrow();
    // Tier 0 private record refused
    await expect(router.call("vaults", "view", { vault: "home", id: "r-secret", path: "2026-12-11/owl.png" }, {})).rejects.toThrow();
    // Unattached file refused
    await expect(router.call("vaults", "view", { vault: "home", id: "r1", path: "2026-12-11/other.png" }, {})).rejects.toThrow();

    // Valid attachment opens viewer
    await router.call("vaults", "view", { vault: "home", id: "r1", path: "2026-12-11/owl.png" }, {});
    expect(opened).toHaveLength(1);
    expect(opened[0].vault).toBe("home");
    expect(opened[0].items.map((i) => i.attachment.path)).toEqual(["2026-12-11/owl.png"]);
  });
});

describe("offline applet attachments via outbox (T-684)", () => {
  const REC = {
    key: "home",
    issuer: "http://127.0.0.1:1",
    vault: "home",
    tokenEndpoint: "http://127.0.0.1:1/oauth/token",
    clientId: "c1",
    accessToken: "tok",
    scope: "vault:home:read vault:home:write",
    addedAt: "2026-12-10T00:00:00Z",
  };
  const SUBJECT = "home\u0000note-applet";
  const GRANT = { "vault.read": ["Recipes/"], "vault.create": ["Recipes/"], "vault.update": ["Recipes/"] };
  const ctx = { charge() {}, closed: () => false };
  const jsonBytes = (o: unknown) => {
    const e = new TextEncoder().encode(JSON.stringify(o));
    const b = new ArrayBuffer(e.length);
    new Uint8Array(b).set(e);
    return b;
  };

  async function setupOffline(o: { getOffline?: boolean; uploadOffline?: boolean; uploadErr?: unknown; noKept?: boolean; chosen?: ChosenFile; extraNotes?: Record<string, VaultNote> } = {}) {
    const { appletOutbox } = await import("../vault/outbox/applet");
    const { createOutboxStore, memoryBackend } = await import("../vault/outbox/store");
    const { stopOutbox } = await import("../vault/outbox/index");
    stopOutbox();
    const backend = memoryBackend();
    const store = createOutboxStore(backend);
    await store.ready();
    const keptNotes: Record<string, VaultNote> = {
      r1: { id: "r1", path: "Recipes/Soup", content: "soup", tags: [], metadata: {}, updatedAt: "2026-12-11T00:00:00Z" },
      rOut: { id: "rOut", path: "Journal/Secret", content: "secret", tags: [], metadata: {}, updatedAt: "2026-12-11T00:00:00Z" },
      rCode: { id: "rCode", path: "Recipes/Hack.tsx", extension: "tsx", content: "export default () => null", tags: [], metadata: {}, updatedAt: "2026-12-11T00:00:00Z" },
      rSys: { id: "rSys", path: "Recipes/Settings", content: "sys", tags: [], types: ["parachute/settings"], metadata: {}, updatedAt: "2026-12-11T00:00:00Z" },
      rGuarded: { id: "rGuarded", path: "Recipes/Approval", content: "app", tags: ["parachute-approval"], metadata: {}, updatedAt: "2026-12-11T00:00:00Z" },
      ...(o.extraNotes ?? {}),
    };
    const netErr = () => Object.assign(new TypeError("Failed to fetch"), { status: 0 });
    const chosen: ChosenFile = o.chosen ?? {
      name: "dinner-photo.png",
      type: "image/png",
      size: PNG.byteLength,
      file: new NodeBlob([PNG], { type: "image/png" }) as unknown as File,
    };
    const filesMap: Record<string, ChosenFile> = { f1: chosen };
    const keptReads = {
      listPaths: async () => [],
      search: async () => [],
      getNote: async (ref: string) => {
        const hit = keptNotes[ref];
        if (!hit) throw new Error("not found");
        return hit;
      },
    };
    const deps: VaultDeps = {
      listPaths: async () => [],
      search: async () => [],
      ...(o.noKept ? {} : { kept: keptReads }),
      getNote: async (ref) => {
        if (o.getOffline) throw netErr();
        const hit = keptNotes[ref];
        if (!hit) throw new Error("not found");
        return hit;
      },
      attachments: async () => {
        if (o.getOffline) throw netErr();
        return [];
      },
      attach: async () => {
        if (o.uploadErr) throw o.uploadErr;
        if (o.uploadOffline || o.getOffline) throw netErr();
        return { id: "a-online", path: "2026-12-14/online.png", mimeType: "image/png" };
      },
      upload: async () => {
        if (o.uploadOffline || o.getOffline) throw netErr();
        return { name: chosen.name, type: chosen.type, size: chosen.size, parts: [{ path: "2026-12-14/up.png", size: chosen.size, sha256: "x", id: "u1" }] };
      },
    };
    const events: { event: string; data: unknown }[] = [];
    const ob = appletOutbox(REC, SUBJECT, "Recipes", store);
    const mod = createVaultModule(deps, {
      vaultKey: "home",
      outbox: ob,
      files: (h) => filesMap[h],
      emit: (event, data) => events.push({ event, data }),
    });
    const router = createRouter([mod]);
    return { store, backend, router, events, mod, ob };
  }

  it("queues bytes attach offline with preserved name/dimensions/seconds/diarize and returns waiting: true", async () => {
    const s = await setupOffline({ getOffline: true });
    const res = await s.router.call("vault", "attach", {
      noteId: "r1",
      bytes: PNG.buffer.slice(0),
      type: "image/png",
      name: "soup-bowl.png",
      transcribe: false,
    }, GRANT, ctx) as Record<string, unknown>;

    expect(res).toMatchObject({
      id: null,
      path: "",
      name: "soup-bowl.png",
      type: "image/png",
      kind: "image",
      size: PNG.byteLength,
      embed: "",
      recordId: "r1",
      width: 640,
      height: 480,
      waiting: true,
      transcribe: false,
    });
    expect(typeof res.queuedId).toBe("string");

    const items = s.store.all();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      kind: "attach",
      record: "r1",
      state: "waiting",
      payload: { path: "Recipes/Soup" },
      blobs: [expect.objectContaining({ key: "file", type: "image/png", name: "soup-bowl.png", width: 640, height: 480, size: PNG.byteLength })],
    });

    // vault.attachments surfaces the pending attachment offline too
    const listed = await s.router.call("vault", "attachments", { id: "r1" }, GRANT, ctx) as Record<string, unknown>[];
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      name: "soup-bowl.png",
      type: "image/png",
      kind: "image",
      width: 640,
      height: 480,
      waiting: true,
      queuedId: res.queuedId,
      path: "",
      embed: "",
    });
  });

  it("queues bytes attach when upload itself fails offline (after getNote succeeded) and preserves audio metadata", async () => {
    const s = await setupOffline({ uploadOffline: true });
    const res = await s.router.call("vault", "attach", {
      noteId: "r1",
      bytes: WEBM_BYTES.buffer.slice(0),
      type: "audio/webm",
      name: "tasting-notes.webm",
      seconds: 18,
      transcribe: true,
      diarize: "auto",
    }, GRANT, ctx) as Record<string, unknown>;

    expect(res).toMatchObject({
      id: null,
      path: "",
      name: "tasting-notes.webm",
      kind: "audio",
      seconds: 18,
      transcribe: true,
      waiting: true,
    });
    const item = s.store.all()[0]!;
    expect(item.blobs?.[0]).toMatchObject({
      key: "file",
      type: "audio/webm",
      name: "tasting-notes.webm",
      seconds: 18,
      transcribe: true,
      diarize: "auto",
    });
  });

  it("queues picked file handle attach offline with dimensions and rejects oversized files cleanly", async () => {
    const s = await setupOffline({ getOffline: true });
    const res = await s.router.call("vault", "attach", { noteId: "r1", file: "f1", id: "u1" }, GRANT, ctx) as Record<string, unknown>;
    expect(res).toMatchObject({
      id: null,
      path: "",
      name: "dinner-photo.png",
      type: "image/png",
      kind: "image",
      size: PNG.byteLength,
      width: 640,
      height: 480,
      embed: "",
      recordId: "r1",
      waiting: true,
    });
    expect(typeof res.queuedId).toBe("string");

    // Oversize picked file (> 25 MB) is refused without staging into outbox storage
    const huge = await setupOffline({
      getOffline: true,
      chosen: {
        name: "movie.mp4",
        type: "video/mp4",
        size: 30 * 1024 * 1024,
        file: { size: 30 * 1024 * 1024, type: "video/mp4", arrayBuffer: vi.fn(async () => new ArrayBuffer(0)) } as unknown as File,
      },
    });
    await expect(huge.router.call("vault", "attach", { noteId: "r1", file: "f1", id: "u2" }, GRANT, ctx))
      .rejects.toMatchObject({ code: "too_large", message: expect.stringMatching(/Too large to queue offline/) });
    expect(huge.store.all()).toHaveLength(0);
  });

  it("chains `after` automatically when attaching onto a queued offline note", async () => {
    const s = await setupOffline({ getOffline: true });
    const created = await s.router.call("vault", "queue", {
      bytes: jsonBytes({ record: { path: "Recipes/Bread", body: "Flour and water." } }),
    }, GRANT, ctx) as { id: string; queuedId: string };

    const att = await s.router.call("vault", "attach", {
      noteId: created.id,
      bytes: PNG.buffer.slice(0),
      type: "image/png",
      name: "loaf.png",
    }, GRANT, ctx) as { recordId: string; waiting: boolean; queuedId: string };

    expect(att).toMatchObject({ recordId: created.id, waiting: true });
    const attachRow = s.store.get(att.queuedId)!;
    expect(attachRow.kind).toBe("attach");
    expect(attachRow.record).toBe(created.id);
    expect(attachRow.after).toEqual([created.queuedId]);
    expect(attachRow.payload.path).toBe("Recipes/Bread");

    // vault.attachments on the queued note returns the queued file too
    const listed = await s.router.call("vault", "attachments", { id: created.id }, GRANT, ctx) as Record<string, unknown>[];
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ name: "loaf.png", waiting: true, queuedId: att.queuedId });
  });

  it("enforces write scope offline: rejects out-of-scope, code, and system notes, and refuses unverified notes", async () => {
    const s = await setupOffline({ getOffline: true });
    // Out-of-scope folder
    await expect(s.router.call("vault", "attach", { noteId: "rOut", bytes: PNG.buffer.slice(0), type: "image/png" }, GRANT, ctx))
      .rejects.toMatchObject({ code: "out_of_scope" });
    // Code note inside granted folder
    await expect(s.router.call("vault", "attach", { noteId: "rCode", bytes: PNG.buffer.slice(0), type: "image/png" }, GRANT, ctx))
      .rejects.toMatchObject({ code: "out_of_scope" });
    // System / app-own notes inside granted folder (built-in type + guarded tag)
    await expect(s.router.call("vault", "attach", { noteId: "rSys", bytes: PNG.buffer.slice(0), type: "image/png" }, GRANT, ctx))
      .rejects.toMatchObject({ code: "out_of_scope" });
    await expect(s.router.call("vault", "attach", { noteId: "rGuarded", bytes: PNG.buffer.slice(0), type: "image/png" }, GRANT, ctx))
      .rejects.toMatchObject({ code: "out_of_scope" });
    // Unknown note (cannot be verified locally at all) -> ATTACH_OFFLINE
    await expect(s.router.call("vault", "attach", { noteId: "rMissing", bytes: PNG.buffer.slice(0), type: "image/png" }, GRANT, ctx))
      .rejects.toMatchObject({ code: "failed", message: "Can't attach while offline. Try again once you're back online." });
    expect(s.store.all()).toHaveLength(0);
  });

  it("preserves original filename, dimensions, seconds, and diarize when the outbox flusher sends the attachment", async () => {
    const s = await setupOffline({ getOffline: true });
    const { createFlusher } = await import("../vault/outbox/flusher");

    await s.router.call("vault", "attach", {
      noteId: "r1",
      bytes: PNG.buffer.slice(0),
      type: "image/png",
      name: "soup-bowl.png",
    }, GRANT, ctx);

    const flushed: { id: string; size: number; type: string; transcribe?: boolean; meta?: unknown }[] = [];
    const flusher = createFlusher({
      store: s.store,
      hubFor: () => ({
        create: async () => ({ status: 201, body: {} }),
        get: async () => ({ status: 200, body: {} }),
        patch: async () => ({ status: 200, body: {} }),
        versions: async () => null,
        attach: async (id, bytes, type, transcribe, _diarize, meta) => {
          flushed.push({ id, size: bytes.byteLength, type, transcribe, meta });
          return { status: 201, body: { id: "a-synced", path: "2026-12-14/soup-bowl.png", mimeType: type } };
        },
        refresh: async () => "refused" as const,
      }),
      bodyRev: async () => null,
      sha256: async () => null,
    });
    await flusher.kick();
    await flusher.settled();
    flusher.stop();

    expect(flushed).toEqual([
      {
        id: "r1",
        size: PNG.byteLength,
        type: "image/png",
        transcribe: false,
        meta: { name: "soup-bowl.png", width: 640, height: 480 },
      },
    ]);
    expect(s.store.all()[0]?.state).toBe("done");
  });

  it("a gateway timeout after the bytes went up is said, never queued: the hub may have kept the file (no second copy)", async () => {
    const s = await setupOffline({ uploadErr: Object.assign(new Error("Gateway Timeout"), { status: 504 }) });
    await expect(s.router.call("vault", "attach", { noteId: "r1", bytes: PNG.buffer.slice(0), type: "image/png", name: "soup.png", transcribe: false }, GRANT, ctx)).rejects.toMatchObject({ code: "failed" });
    expect(s.store.all()).toHaveLength(0);
    // a connection that never answered is queued
    const t = await setupOffline({ uploadErr: Object.assign(new Error("Bad Gateway"), { status: 502 }) });
    const res = await t.router.call("vault", "attach", { noteId: "r1", bytes: PNG.buffer.slice(0), type: "image/png", name: "soup.png", transcribe: false }, GRANT, ctx) as { waiting?: boolean };
    expect(res.waiting).toBe(true);
  });

  it("lists a file held for a sign-in as such, and leaves out one the vault refused (it waits in the sheet, not as going)", async () => {
    const s = await setupOffline({ getOffline: true });
    const a = await s.router.call("vault", "attach", { noteId: "r1", bytes: PNG.buffer.slice(0), type: "image/png", name: "a.png", transcribe: false }, GRANT, ctx) as { queuedId: string };
    const b = await s.router.call("vault", "attach", { noteId: "r1", bytes: PNG.buffer.slice(0), type: "image/png", name: "b.png", transcribe: false }, GRANT, ctx) as { queuedId: string };
    await s.store.put({ ...s.store.get(a.queuedId)!, state: "needs-sign-in" });
    await s.store.put({ ...s.store.get(b.queuedId)!, state: "rejected", last: "The note it goes on isn't in your vault any more." });
    const listed = await s.router.call("vault", "attachments", { id: "r1" }, GRANT, ctx) as Record<string, unknown>[];
    expect(listed.map((x) => [x.name, x.waitingOn ?? null])).toEqual([["a.png", "sign-in"]]);
  });

  it("offline, a note it read this sitting (with no kept copy) takes the file, judged as it was given; one never read is refused", async () => {
    const o = { noKept: true, getOffline: false };
    const s = await setupOffline(o);
    const read = await s.router.call("vault", "fetch", { method: "GET", path: "/api/notes?id=r1", headers: {}, body: null }, GRANT, ctx) as { status: number };
    expect(read.status).toBe(200);
    await s.router.call("vault", "fetch", { method: "GET", path: "/api/notes?id=rGuarded", headers: {}, body: null }, GRANT, ctx);
    o.getOffline = true;
    const res = await s.router.call("vault", "attach", { noteId: "r1", bytes: PNG.buffer.slice(0), type: "image/png", name: "a.png", transcribe: false }, GRANT, ctx) as { waiting?: boolean };
    expect(res.waiting).toBe(true);
    // read, but guarded (an approval record): never queued onto
    await expect(s.router.call("vault", "attach", { noteId: "rGuarded", bytes: PNG.buffer.slice(0), type: "image/png", transcribe: false }, GRANT, ctx)).rejects.toMatchObject({ code: "out_of_scope" });
    // never read here: nothing to judge it by
    await expect(s.router.call("vault", "attach", { noteId: "rCode", bytes: PNG.buffer.slice(0), type: "image/png", transcribe: false }, GRANT, ctx)).rejects.toMatchObject({ code: "failed" });
    expect(s.store.all()).toHaveLength(1);
  });
});
