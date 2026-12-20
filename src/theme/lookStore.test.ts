// Saved looks (`Parachute/Looks/<Name>`), `pickThemeNote` guard, live-offer detection,
// and atomic Keep + `Previous` round-trip on a fake vault (T-1256 Slice 3).
import type { Note } from "@openparachute/surface-client";
import { describe, expect, it } from "vitest";
import {
  LOOK_TAG,
  LOOKS_FOLDER,
  PREVIOUS_LOOK_PATH,
  THEME_PATH,
  THEME_TAG,
  detectNewOrChangedLook,
  isSavedLookPath,
  keepLookOnClient,
  pickThemeNote,
  rawThemeFromNote,
  savedLookFromNote,
  sortSavedLooks,
  type LookVaultClient,
} from "./lookRecords";
import { bundledLookRecord } from "./looks";
import { DEFAULT_THEME, recordOf } from "./theme";

/** Core 0.9.1 keeps `parachute-*` for its registered types: a note given any other such tag is refused (422
 *  `reserved_namespace`). `parachute-theme` is registered (vault/builtins.ts); `parachute-look` is not. */
const REGISTERED = new Set(["parachute-theme", "parachute-frame", "parachute-settings", "parachute-bundle", "parachute-setup"]);
function reserved(tags: readonly string[] | undefined) {
  const bad = (tags ?? []).find((t) => t.startsWith("parachute-") && !REGISTERED.has(t));
  if (bad) throw Object.assign(new Error(`reserved_namespace: ${bad}`), { status: 422, code: "reserved_namespace" });
}

/** Minimal fake in-memory vault client that records every write so tests assert zero writes during preview. */
function makeFakeVault(initial: Note[] = []) {
  const notes = new Map<string, Note>(initial.map((n) => [n.id, structuredClone(n)]));
  let seq = 1;
  const writes: { op: "create" | "update"; id: string; path?: string; metadata?: Record<string, unknown> }[] = [];

  let failThemeWrite = false;
  const client: LookVaultClient = {
    async getNote(idOrPath) {
      const n = notes.get(idOrPath) ?? [...notes.values()].find((x) => x.path === idOrPath);
      if (!n) throw Object.assign(new Error("Not found"), { status: 404 });
      return structuredClone(n);
    },
    async queryNotes({ tag, pathPrefix }) {
      return [...notes.values()]
        .filter((n) => (tag === undefined || (Array.isArray(n.tags) && n.tags.includes(tag))) && (pathPrefix === undefined || (n.path ?? "").toLowerCase().startsWith(pathPrefix.toLowerCase())))
        .map((n) => structuredClone(n));
    },
    async createNote(input) {
      reserved(input.tags);
      if ([...notes.values()].some((n) => n.path === input.path)) throw new Error(`Conflict: ${input.path} exists`);
      if (failThemeWrite && input.path === THEME_PATH) throw new Error("offline");
      const id = `n-${seq++}`;
      const note: Note = {
        id,
        path: input.path,
        content: input.content,
        tags: [...(input.tags ?? [])],
        metadata: structuredClone(input.metadata),
        createdAt: `2026-12-19T12:00:0${seq}Z`,
        updatedAt: `2026-12-19T12:00:0${seq}Z`,
      };
      notes.set(id, note);
      writes.push({ op: "create", id, path: input.path, metadata: structuredClone(input.metadata) });
      return structuredClone(note);
    },
    async updateNote(id, input) {
      const cur = notes.get(id);
      if (!cur) throw new Error(`Not found: ${id}`);
      reserved(input.tags?.add);
      if (failThemeWrite && cur.path === THEME_PATH) throw new Error("Conflict: stale if_updated_at");
      const curUpdated = (cur as { updatedAt?: string }).updatedAt;
      if (input.if_updated_at && curUpdated && input.if_updated_at !== curUpdated) {
        throw new Error("Conflict: stale if_updated_at");
      }
      const next: Note = {
        ...cur,
        ...(input.content !== undefined ? { content: input.content } : {}),
        ...(input.tags !== undefined ? { tags: [...(cur.tags ?? []).filter((t) => !input.tags!.remove?.includes(t)), ...(input.tags.add ?? []).filter((t) => !(cur.tags ?? []).includes(t))] } : {}),
        ...(input.metadata !== undefined ? { metadata: structuredClone(input.metadata) } : {}),
        updatedAt: `2026-12-19T12:01:0${seq++}Z`,
      } as Note;
      notes.set(id, next);
      writes.push({ op: "update", id, path: cur.path ?? undefined, metadata: input.metadata ? structuredClone(input.metadata) : undefined });
      return structuredClone(next);
    },
  };

  return { client, notes, writes, failThemeWrites: () => { failThemeWrite = true; } };
}

const mkNote = (overrides: Partial<Note> & { id: string }): Note => ({
  path: "",
  content: "",
  tags: [],
  metadata: {},
  createdAt: "2026-12-19T08:00:00Z",
  updatedAt: "2026-12-19T08:00:00Z",
  ...overrides,
});

describe("pickThemeNote never mistakes Parachute/Looks/ for Parachute/Theme", () => {
  it("refuses a lone saved look under Parachute/Looks/ even if accidentally tagged parachute-theme", () => {
    const lookNote = mkNote({
      id: "look-1",
      path: "Parachute/Looks/Midnight Studio",
      tags: [THEME_TAG],
      metadata: { theme: { look: "ink", palette: "studio", accent: "plum" } },
    });
    expect(isSavedLookPath(lookNote.path)).toBe(true);
    expect(pickThemeNote([lookNote])).toBeNull();
  });

  it("refuses a note tagged parachute-look anywhere in the vault even if also tagged parachute-theme", () => {
    const taggedLook = mkNote({
      id: "look-2",
      path: "Drafts/My Look",
      tags: [LOOK_TAG, THEME_TAG],
      metadata: { theme: { look: "ink" } },
    });
    expect(pickThemeNote([taggedLook])).toBeNull();
  });

  it("picks Parachute/Theme cleanly when saved looks sit beside it", () => {
    const active = mkNote({ id: "t1", path: THEME_PATH, tags: [THEME_TAG], metadata: { theme: { look: "paper", accent: "sage" } } });
    const look1 = mkNote({ id: "l1", path: "Parachute/Looks/Studio", tags: [LOOK_TAG, THEME_TAG], metadata: { theme: { look: "ink", palette: "studio" } } });
    const look2 = mkNote({ id: "l2", path: PREVIOUS_LOOK_PATH, tags: [LOOK_TAG, THEME_TAG], metadata: { theme: { look: "paper" } } });
    expect(pickThemeNote([look1, active, look2])?.id).toBe("t1");
  });
});

describe("savedLookFromNote, sorting, and live-offer detection", () => {
  it("parses both metadata.theme and flat schema-34 fields, extracts name/author/isPrevious, and ignores Parachute/Theme", () => {
    const active = mkNote({ id: "t1", path: THEME_PATH, tags: [LOOK_TAG], metadata: { theme: { look: "paper" } } });
    expect(savedLookFromNote(active)).toBeNull();

    const nested = savedLookFromNote(mkNote({
      id: "l1",
      path: "Parachute/Looks/Midnight Studio.md",
      tags: [LOOK_TAG],
      metadata: { by: "Claude", theme: { look: "ink", palette: "studio", accent: "plum" } },
      updatedAt: "2026-12-19T10:00:00Z",
    }))!;
    expect(nested.name).toBe("Midnight Studio");
    expect(nested.by).toBe("Claude");
    expect(nested.isPrevious).toBe(false);
    expect(nested.theme.palette).toBe("studio");
    expect(nested.theme.accent).toBe("plum");

    const flat = savedLookFromNote(mkNote({
      id: "l2",
      path: "Parachute/Looks/Previous",
      tags: [LOOK_TAG],
      metadata: { look: "paper", accent: "ochre", density: "roomy" },
      updatedAt: "2026-12-19T09:00:00Z",
    }))!;
    expect(flat.name).toBe("Previous");
    expect(flat.isPrevious).toBe(true);
    expect(flat.theme.accent).toBe("ochre");
    expect(flat.theme.density).toBe("roomy");

    // Previous always sorts first in Yours
    expect(sortSavedLooks([nested, flat]).map((l) => l.name)).toEqual(["Previous", "Midnight Studio"]);
  });

  it("offers a newly written or updated look from another client without offering Previous or unchanged snapshots", () => {
    const seen = new Map<string, string>([["l1", "2026-12-19T10:00:00Z"]]);
    const unchanged = savedLookFromNote(mkNote({ id: "l1", path: "Parachute/Looks/Studio", tags: [LOOK_TAG], updatedAt: "2026-12-19T10:00:00Z" }))!;
    const updated = savedLookFromNote(mkNote({ id: "l1", path: "Parachute/Looks/Studio", tags: [LOOK_TAG], updatedAt: "2026-12-19T10:05:00Z" }))!;
    const brandNew = savedLookFromNote(mkNote({ id: "l2", path: "Parachute/Looks/Midnight", tags: [LOOK_TAG], updatedAt: "2026-12-19T10:06:00Z" }))!;
    const previous = savedLookFromNote(mkNote({ id: "l3", path: PREVIOUS_LOOK_PATH, tags: [LOOK_TAG], updatedAt: "2026-12-19T10:07:00Z" }))!;

    expect(detectNewOrChangedLook(seen, unchanged)).toBe(false);
    expect(detectNewOrChangedLook(seen, updated)).toBe(true);
    expect(detectNewOrChangedLook(seen, brandNew)).toBe(true);
    expect(detectNewOrChangedLook(seen, previous)).toBe(false);
  });
});

describe("Keep writes Parachute/Theme + saves Parachute/Looks/Previous for exact restore", () => {
  it("Keep saves the exact prior record to Previous, and restoring Previous yields the exact prior record byte-for-byte", async () => {
    const priorRecord = {
      look: "paper",
      scheme: "dark",
      accent: "#2f6f5e",
      corners: "round",
      density: "roomy",
      motion: "flowing",
      daylight: false,
      fonts: { ...DEFAULT_THEME.fonts },
      colors: { bg: "#f4f1ea", accent: "#1d4ed8" },
      materials: { border: "1.5px", texture: "linen", textureStrength: 0.05 },
      customNote: "preserve-me",
    };

    const { client, writes } = makeFakeVault([
      mkNote({
        id: "theme-1",
        path: THEME_PATH,
        tags: [THEME_TAG],
        metadata: { theme: priorRecord },
        updatedAt: "2026-12-19T08:00:00Z",
      }),
    ]);

    // Before Keep: zero writes
    expect(writes).toHaveLength(0);

    // Keep Studio
    const studioRecord = bundledLookRecord("studio");
    const firstKeep = await keepLookOnClient(client, studioRecord);
    expect(firstKeep.previous).toEqual(priorRecord);
    expect(firstKeep.kept).toEqual(studioRecord);

    // Verify Previous was written FIRST, then Parachute/Theme
    expect(writes.map((w) => [w.op, w.path])).toEqual([
      ["create", PREVIOUS_LOOK_PATH],
      ["update", THEME_PATH],
    ]);

    // Read Previous back as a saved look
    const lookNotes = await client.queryNotes({ pathPrefix: LOOKS_FOLDER, includeMetadata: true });
    const prevSaved = lookNotes.map(savedLookFromNote).find((l) => l?.isPrevious)!;
    expect(prevSaved).toBeTruthy();
    expect(prevSaved.raw).toEqual(priorRecord);

    // Read active Theme back -> it is Studio
    const themeNotes = await client.queryNotes({ tag: THEME_TAG, includeMetadata: true });
    expect(rawThemeFromNote(pickThemeNote(themeNotes))).toEqual(studioRecord);

    // One tap on Previous + Keep -> restores the EXACT prior record byte-for-byte, and updates Previous to Studio
    await keepLookOnClient(client, prevSaved.raw);
    const restoredNotes = await client.queryNotes({ tag: THEME_TAG, includeMetadata: true });
    expect(rawThemeFromNote(pickThemeNote(restoredNotes))).toEqual(priorRecord);

    const updatedLooks = await client.queryNotes({ pathPrefix: LOOKS_FOLDER, includeMetadata: true });
    const prevNow = updatedLooks.map(savedLookFromNote).find((l) => l?.isPrevious)!;
    expect(prevNow.raw).toEqual(studioRecord);
  });

  it("when no Parachute/Theme exists yet, Keep creates both Previous (built-in) and Parachute/Theme", async () => {
    const { client, writes } = makeFakeVault([]);
    const gallery = bundledLookRecord("gallery");
    const res = await keepLookOnClient(client, gallery);
    expect(res.previous).toEqual(recordOf(DEFAULT_THEME));
    expect(writes.map((w) => [w.op, w.path])).toEqual([
      ["create", PREVIOUS_LOOK_PATH],
      ["create", THEME_PATH],
    ]);
  });

  it("finds a Previous with no tag by its path, updates it rather than making a second, and adds no tag", async () => {
    const { client, writes, notes } = makeFakeVault([
      mkNote({ id: "theme-1", path: THEME_PATH, tags: [THEME_TAG], metadata: { theme: recordOf(DEFAULT_THEME) }, updatedAt: "2026-12-19T08:00:00Z" }),
      mkNote({ id: "prev-1", path: PREVIOUS_LOOK_PATH, tags: [], metadata: { theme: bundledLookRecord("ink") }, updatedAt: "2026-12-19T08:00:00Z" }),
    ]);
    await keepLookOnClient(client, bundledLookRecord("studio"));
    expect(writes.map((w) => [w.op, w.id])).toEqual([["update", "prev-1"], ["update", "theme-1"]]);
    expect(notes.get("prev-1")!.tags).toEqual([]);
  });

  it("a Previous an older build tagged parachute-look still reads, and Keep updates it leaving its tags alone", async () => {
    const { client, writes, notes } = makeFakeVault([
      mkNote({ id: "theme-1", path: THEME_PATH, tags: [THEME_TAG], metadata: { theme: recordOf(DEFAULT_THEME) }, updatedAt: "2026-12-19T08:00:00Z" }),
      mkNote({ id: "prev-1", path: PREVIOUS_LOOK_PATH, tags: [LOOK_TAG], metadata: { theme: bundledLookRecord("ink") }, updatedAt: "2026-12-19T08:00:00Z" }),
    ]);
    expect(savedLookFromNote(notes.get("prev-1")!)?.isPrevious).toBe(true);
    await keepLookOnClient(client, bundledLookRecord("studio"));
    expect(writes.map((w) => [w.op, w.id])).toEqual([["update", "prev-1"], ["update", "theme-1"]]);
    expect(notes.get("prev-1")!.tags).toEqual([LOOK_TAG]);
  });

  it("a theme write that fails puts the old Previous back, so the look it held is not lost", async () => {
    const older = bundledLookRecord("gallery");
    const { client, notes, failThemeWrites } = makeFakeVault([
      mkNote({ id: "theme-1", path: THEME_PATH, tags: [THEME_TAG], metadata: { theme: recordOf(DEFAULT_THEME) }, updatedAt: "2026-12-19T08:00:00Z" }),
      mkNote({ id: "prev-1", path: PREVIOUS_LOOK_PATH, tags: [LOOK_TAG], metadata: { theme: older }, updatedAt: "2026-12-19T08:00:00Z" }),
    ]);
    failThemeWrites();
    await expect(keepLookOnClient(client, bundledLookRecord("studio"))).rejects.toThrow();
    expect(rawThemeFromNote(notes.get("prev-1")!)).toEqual(older);
    expect(rawThemeFromNote(notes.get("theme-1")!)).toEqual(recordOf(DEFAULT_THEME));
  });

  it("finds a tagged Previous saved in another case or with an extension, rather than making a second", async () => {
    const { client, writes } = makeFakeVault([
      mkNote({ id: "theme-1", path: THEME_PATH, tags: [THEME_TAG], metadata: { theme: recordOf(DEFAULT_THEME) }, updatedAt: "2026-12-19T08:00:00Z" }),
      mkNote({ id: "prev-1", path: "Parachute/Looks/previous.md", tags: [LOOK_TAG], metadata: { theme: bundledLookRecord("ink") }, updatedAt: "2026-12-19T08:00:00Z" }),
    ]);
    await keepLookOnClient(client, bundledLookRecord("studio"));
    expect(writes.map((w) => [w.op, w.id])).toEqual([["update", "prev-1"], ["update", "theme-1"]]);
  });
});
