// Red-first unit tests for T-593: Capture as a configurable mode-based entry space.
// Covers:
//   - Path template resolution ({year}, {month}, {day}, {date}) in local time & folder sanitization
//   - Backwards-compatible migration of legacy Settings/Capture notes (folder/type/tag/chips)
//   - Mode switching before save, during active voice recording, and after save (in-place move + tag/type swap)
//   - Preserving unrelated user tags/types and handling path_taken collisions cleanly
//   - Sitting persistence vs fresh-open reset to default mode
// @vitest-environment jsdom
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import React from "react";
import * as JSXRuntime from "react/jsx-runtime";
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { transpile } from "./code";
import * as KitParts from "../kit/parts";
import * as KitScreen from "../kit/screen";
import * as KitData from "../kit/parts-data";
import * as KitFigures from "../kit/parts-figures";
import * as KitIcons from "../kit/icons";
import * as KitV2 from "../kit/parts-v2";
import * as KitSettings from "../kit/settings";
import * as KitNote from "../kit/parts-note";
import { Drawer } from "../kit/drawer";
import { when } from "../kit/when";

configure({ asyncUtilTimeout: 5000 });

type Rec = { id: string; path: string; updatedAt: string; createdAt: string; body: string; fields: Record<string, unknown>; types: string[]; tags: string[] };
const HERE = "kitchen";
let recs: Map<string, Rec>;
let n = 0;
const stamp = () => `2026-12-07T10:${String(Math.floor(++n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}.000Z`;
const conflict = (msg = "conflict: edited elsewhere") => Object.assign(new Error(msg), { status: 409 });
const byId = (id: string) => [...recs.values()].find((r) => r.id === id);
const canRead = (path: string) => path.startsWith("Inbox/") || path.startsWith("Recordings/") || path === "Parachute/Settings/Capture" || path === "Settings/Capture";
const canWrite = (path: string) => path.startsWith("Inbox/") || path.startsWith("Recordings/") || path === "Parachute/Settings/Capture";

function make(o: { path: string; body: string; fields?: Record<string, unknown>; types?: string[]; tags?: string[] }): Rec {
  if (recs.has(o.path)) throw conflict("path_taken: already exists");
  const at = stamp();
  const r: Rec = { id: `r${n}`, path: o.path, body: o.body, updatedAt: at, createdAt: at, fields: { ...(o.fields ?? {}) }, types: [...(o.types ?? [])], tags: [...(o.tags ?? [])] };
  recs.set(r.path, r);
  return r;
}
function change(id: string, c: { if_updated_at?: string; body?: string; fields?: Record<string, unknown>; types?: { add?: string[]; remove?: string[] }; tags?: { add?: string[]; remove?: string[] } }): Rec {
  const r = byId(id);
  if (!r) throw Object.assign(new Error("not found"), { status: 404 });
  if (c.if_updated_at !== r.updatedAt) throw conflict();
  const types = [...r.types.filter((t) => !c.types?.remove?.includes(t)), ...(c.types?.add ?? []).filter((t) => !r.types.includes(t))];
  const tags = [...r.tags.filter((t) => !c.tags?.remove?.includes(t)), ...(c.tags?.add ?? []).filter((t) => !r.tags.includes(t))];
  const next = { ...r, updatedAt: stamp(), body: c.body ?? r.body, fields: { ...r.fields, ...(c.fields ?? {}) }, types, tags };
  recs.set(r.path, next);
  return next;
}
const out = (r: Rec) => ({ ...r });

const plainVal = (v: unknown) => v === null || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v)) || typeof v === "string";
const validFields = (f?: Record<string, unknown>) => !f || Object.values(f).every((x) => plainVal(x) || (Array.isArray(x) && x.every((y) => y !== null && plainVal(y))));

const vault = {
  queryRecords: vi.fn(async (q: { pathPrefix?: string; limit?: number }) => {
    if (!q.pathPrefix || !canRead(q.pathPrefix)) throw Object.assign(new Error("out of scope"), { status: 403 });
    return [...recs.values()].filter((r) => r.path.startsWith(q.pathPrefix!)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, q.limit ?? 50).map(out);
  }),
  getRecord: vi.fn(async (ref: string) => { const r = recs.get(ref) ?? byId(ref); return r && canRead(r.path) ? out(r) : null; }),
  createRecord: vi.fn(async (o: { path: string; body: string; fields?: Record<string, unknown>; types?: string[]; tags?: string[] }) => {
    if (!canWrite(o.path)) throw Object.assign(new Error("out of scope"), { status: 403 });
    if (!validFields(o.fields)) throw Object.assign(new Error("bad_params: fields must be plain values or arrays of plain values"), { status: 400 });
    if ((o.types?.length && !(o.path.startsWith("Recordings/") && o.types.join() === "recording")) || o.tags?.length) throw Object.assign(new Error("its card names no such type"), { status: 403 });
    return out(make(o));
  }),
  updateRecord: vi.fn(async (id: string, c: { if_updated_at?: string; body?: string; fields?: Record<string, unknown> }) => {
    const r = byId(id);
    if (!r || !canWrite(r.path)) throw Object.assign(new Error("out of scope"), { status: 403 });
    if (!validFields(c.fields)) throw Object.assign(new Error("bad_params: fields must be plain values or arrays of plain values"), { status: 400 });
    return out(change(id, c));
  }),
  attach: vi.fn(async (id: string) => { const r = byId(id); if (!r || !r.path.startsWith("Inbox/")) throw Object.assign(new Error("it may attach files only to notes it may change"), { status: 403 }); return {}; }),
};
const vaults = {
  list: vi.fn(async () => [{ key: HERE, name: HERE, home: true, mine: true, level: "write", here: true }]),
  types: vi.fn(async () => [{ name: "task", kind: "type", count: 2, description: null, fields: {} }, { name: "journal", kind: "type", count: 1, description: null, fields: {} }]),
  folders: vi.fn(async () => [{ name: "Ideas", count: 2 }, { name: "Journal", count: 1 }]),
  query: vi.fn(async (key: string, q: { path?: string; limit?: number }) => {
    expect(key).toBe(HERE);
    return { records: [...recs.values()].filter((r) => !q.path || r.path.startsWith(q.path)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, q.limit ?? 50).map(out), more: false };
  }),
  get: vi.fn(async (key: string, id: string) => { expect(key).toBe(HERE); const r = byId(id); if (!r) throw new Error("not found"); return out(r); }),
  create: vi.fn(async (key: string, o: { path: string; body: string; fields?: Record<string, unknown>; types?: string[]; tags?: string[] }) => { expect(key).toBe(HERE); return out(make(o)); }),
  update: vi.fn(async (key: string, id: string, c: Parameters<typeof change>[1]) => { expect(key).toBe(HERE); return out(change(id, c)); }),
  move: vi.fn(async (key: string, id: string, ifUpdatedAt: string, to: string, folder: string, name?: string) => {
    expect(key).toBe(HERE); expect(to).toBe(HERE);
    const r = byId(id)!;
    if (r.updatedAt !== ifUpdatedAt) throw conflict();
    const path = `${folder ? `${folder}/` : ""}${name ?? r.path.slice(r.path.lastIndexOf("/") + 1)}`;
    if (recs.has(path)) throw conflict("path_taken: already exists");
    recs.delete(r.path);
    const moved = { ...r, path, updatedAt: stamp() };
    recs.set(path, moved);
    return { id, vault: HERE, path };
  }),
};

const toasts: { text: string; error: boolean }[] = [];
const keptHere = new Map<string, unknown>();
const saved = { get: (k: string) => keptHere.get(k), set: vi.fn((k: string, v: unknown) => { if (v === null) keptHere.delete(k); else keptHere.set(k, v); }) };

/** Controllable voice recorder mock so tests can switch modes WHILE recording is active. */
let pendingRecord: {
  note?: (body: string, at: Date) => Promise<{ id: string }>;
  resolve: (v: { note: { id: string }; type: string; duration: number; parts: number } | null) => void;
} | null = null;
let autoFinishVoice = true;

const voice = {
  record: vi.fn((o: { note?: (body: string, at: Date) => Promise<{ id: string }> }) => {
    if (autoFinishVoice) {
      return (async () => {
        const made = await o.note!("_Transcript pending (part 1)._", new Date(2026, 11, 7, 9, 30));
        await vault.attach(made.id);
        return { note: made, type: "audio/ogg", duration: 15, parts: 1 };
      })();
    }
    return new Promise<{ note: { id: string }; type: string; duration: number; parts: number } | null>((resolve) => {
      pendingRecord = { note: o.note, resolve };
    });
  }),
};

const kit: Record<string, unknown> = {
  ...KitParts, ...KitScreen, ...KitData, ...KitFigures, ...KitIcons, ...KitV2, ...KitSettings, ...KitNote, Drawer, when,
  link: { open: vi.fn(async () => true) },
  toast: (text: string, opts?: { error?: boolean }) => { toasts.push({ text, error: !!opts?.error }); },
  ready: vi.fn(async () => ({})),
  onBack: vi.fn(() => () => {}),
  onLaunch: vi.fn(() => () => {}),
  onOpen: vi.fn(() => () => {}),
  vault, vaults,
};
(globalThis as unknown as { parachute: unknown }).parachute = { saved, vault, vaults, voice };

async function loadModule(file: string): Promise<Record<string, unknown>> {
  const full = join(process.cwd(), "applets", file);
  const compiled = await transpile(readFileSync(full, "utf8"), "tsx");
  if (!compiled.ok) throw new Error(`applets/${file} failed to compile: ${compiled.error}`);
  const own = new Map<string, Record<string, unknown>>();
  for (const m of compiled.js.matchAll(/require\(['"]\.\/([a-z-]+)['"]\)/g)) own.set(`./${m[1]}`, await loadModule(`capture/${m[1]}.tsx`));
  const loaded: Record<string, unknown> = {};
  new Function("require", "exports", compiled.js)((id: string) => (id === "react" ? React : id === "react/jsx-runtime" ? JSXRuntime : id === "parachute" ? kit : own.get(id) ?? (() => { throw new Error(id); })()), loaded);
  return loaded;
}

const captureMod = await loadModule("capture.tsx");
const Capture = captureMod.default as React.ComponentType;
const modesMod = existsSync(join(process.cwd(), "applets", "capture", "modes.tsx")) ? await loadModule("capture/modes.tsx") : null;

const box = () => screen.getByLabelText("Write it down");
async function captureText(text: string) {
  fireEvent.change(box(), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(box()).toHaveProperty("value", ""));
}
const paths = () => [...recs.keys()].sort();
async function settle() {
  await screen.findByRole("heading", { name: "Capture" });
  await waitFor(() => expect(vault.queryRecords.mock.calls.length + vaults.query.mock.calls.length).toBeGreaterThan(0));
}

beforeEach(() => { recs = new Map(); keptHere.clear(); n = 0; pendingRecord = null; autoFinishVoice = true; });
afterEach(() => { cleanup(); toasts.length = 0; vi.clearAllMocks(); });

describe("Mode path template resolution, sanitization, and legacy migration", () => {
  it("resolves {year}, {month}, {day}, {date} in local time and sanitizes invalid templates to Inbox/", () => {
    expect(modesMod, "applets/capture/modes.tsx should exist").toBeTruthy();
    const resolveFolderTemplate = modesMod!.resolveFolderTemplate as (tpl: string, at?: Date) => string;
    const sanitizeFolderTemplate = modesMod!.sanitizeFolderTemplate as (tpl: string) => string | null;

    const at = new Date(2026, 11, 7, 14, 5); // 2026-12-07 local time
    expect(resolveFolderTemplate("Journal/{year}/{month}-{day}/", at)).toBe("Journal/2026/12-07/");
    expect(resolveFolderTemplate("Daily/{date}", at)).toBe("Daily/2026-12-07/");
    expect(resolveFolderTemplate("/Work/Logs/", at)).toBe("Work/Logs/");
    expect(resolveFolderTemplate("", at)).toBe("Inbox/");

    // Invalid / dangerous templates rejected by sanitize and fall back to Inbox/ on resolve
    expect(sanitizeFolderTemplate("../Secrets")).toBeNull();
    expect(sanitizeFolderTemplate("Work/../Inbox")).toBeNull();
    expect(sanitizeFolderTemplate("Settings/Capture")).toBeNull();
    expect(sanitizeFolderTemplate("Applets/Hack")).toBeNull();
    expect(sanitizeFolderTemplate("Journal/{unknown}/")).toBeNull();
    expect(sanitizeFolderTemplate("Journal/{year/")).toBeNull();
    expect(resolveFolderTemplate("../Settings/", at)).toBe("Inbox/");
    expect(resolveFolderTemplate("Journal/{bad}/", at)).toBe("Inbox/");
  });

  it("formats modeHint with human-friendly folder descriptions instead of raw template tokens", () => {
    const modeHint = modesMod!.modeHint as (m: { id: string; name: string; folder: string; type?: string; tags?: string[]; speakers?: boolean | "auto" }) => string;
    expect(modeHint({ id: "journal", name: "Journal", folder: "Journal/{year}/{month}-{day}/", tags: ["journal"] })).toBe("Journal (by day) · #journal");
    expect(modeHint({ id: "inbox", name: "Inbox", folder: "Inbox/" })).toBe("Inbox");
    expect(modeHint({ id: "meet", name: "Meet", folder: "Work/{year}/Meetings/" })).toBe("Work/…/Meetings (by year)");
    expect(modeHint({ id: "work", name: "Work", folder: "Work/", type: "note", tags: ["work-log"], speakers: true })).toBe("Work · note · #work-log · speakers");
    // #432: a tag the vault has as a type shows as that type, in the vault's own spelling, never as a #tag
    const hintIn = modesMod!.modeHint as (m: { id: string; name: string; folder: string; tags?: string[] }, vaultTypes: string[]) => string;
    expect(hintIn({ id: "dawn", name: "Dawn", folder: "Journal/", tags: ["Dawn", "morning"] }, ["dawn"])).toBe("Journal · dawn · #morning");
  });

  it("formats capture row dates unambiguously (Today/time, Yesterday, or short month+day instead of bare weekdays)", () => {
    const captureWhen = captureMod.captureWhen as (t: string | null | undefined, now?: Date) => string;
    const now = new Date(2026, 11, 18, 14, 0); // Dec 18, 2026
    expect(captureWhen("2026-12-18", now)).toBe("Today");
    expect(captureWhen(undefined, now)).toBe("");
    expect(captureWhen("2026-12-17", now)).toBe("Yesterday");
    // 5 and 6 days ago must show a short date ("Dec 12", "Dec 13"), never a bare weekday ("Sat", "Sun")
    expect(captureWhen("2026-12-12", now)).toMatch(/Dec\s+12/);
    expect(captureWhen("2026-12-13", now)).toMatch(/Dec\s+13/);
    expect(captureWhen("2025-12-12", now)).toMatch(/2025/);
    // the last days of June and of December too: never a weekday, never "Yesterday" for a day months back
    expect(captureWhen("2026-06-27", now)).toMatch(/Jun\s+27/);
    expect(captureWhen("2026-06-30", now)).toMatch(/Jun\s+30/);
    expect(captureWhen("2025-12-30", now)).toMatch(/Dec\s+30, 2025/);
  });

  it("provides the 4 starter modes by default and preserves legacy Settings/Capture custom folder/type/tag as the default mode", () => {
    expect(modesMod, "applets/capture/modes.tsx should exist").toBeTruthy();
    const resolveModes = modesMod!.resolveModes as (raw: Record<string, unknown>, saved: boolean) => { modes: { id: string; name: string; folder: string; type?: string; tags?: string[] }[]; defaultMode: string };

    // Fresh vault: 4 starter modes, Inbox default
    const fresh = resolveModes({ folder: "Inbox/", chips: [], put: true, type: "", tag: "", modes: [], defaultMode: "" }, false);
    expect(fresh.modes.map((m) => m.id)).toEqual(["inbox", "journal", "work-log", "brainstorming"]);
    expect(fresh.defaultMode).toBe("inbox");
    expect(fresh.modes[1]).toMatchObject({ id: "journal", name: "Journal", folder: "Journal/{year}/{month}-{day}/", tags: ["journal"] });
    expect(fresh.modes[2]).toMatchObject({ id: "work-log", name: "Work log", folder: "Work/", tags: ["work-log"] });
    expect(fresh.modes[3]).toMatchObject({ id: "brainstorming", name: "Brainstorming", folder: "Brainstorming/", tags: ["brainstorm"] });

    // Legacy user with custom folder/type/tag: preserved seamlessly as default mode!
    const legacy = resolveModes({ folder: "Ideas/", chips: ["task"], put: true, type: "task", tag: "captured", modes: [], defaultMode: "" }, true);
    expect(legacy.defaultMode).toBe("ideas");
    expect(legacy.modes[0]).toMatchObject({ id: "ideas", name: "Ideas", folder: "Ideas/", type: "task", tags: ["captured"] });
    expect(legacy.modes.map((m) => m.id)).toContain("inbox");
    expect(legacy.modes.map((m) => m.id)).toContain("journal");

    // Legacy user with Inbox/ + custom tag/type
    const legacyInbox = resolveModes({ folder: "Inbox/", chips: [], put: true, type: "idea", tag: "quick", modes: [], defaultMode: "" }, true);
    expect(legacyInbox.defaultMode).toBe("inbox");
    expect(legacyInbox.modes[0]).toMatchObject({ id: "inbox", folder: "Inbox/", type: "idea", tags: ["quick"] });

    // Reads both plain-string encoded modes (from sealed vault fields) and structured objects (AI-written YAML)
    const mixed = resolveModes({
      modes: [
        "essays | Essays | Essays/ | type:essay | #essay #draft",
        { id: "journal", name: "Journal", folder: "Journal/{year}/{month}-{day}/", tags: ["journal"] },
      ],
      defaultMode: "essays",
    }, true);
    expect(mixed.defaultMode).toBe("essays");
    expect(mixed.modes[0]).toMatchObject({ id: "essays", name: "Essays", folder: "Essays/", type: "essay", tags: ["essay", "draft"] });
    expect(mixed.modes[1]).toMatchObject({ id: "journal", name: "Journal", folder: "Journal/{year}/{month}-{day}/", tags: ["journal"] });
  });

  it("reads the short line an AI writes (Name | Folder | tag) and a tags string; a legacy note's chips become modes", () => {
    const resolveModes = modesMod!.resolveModes as (raw: Record<string, unknown>, saved: boolean) => { modes: { id: string; name: string; folder: string; type?: string; tags?: string[] }[]; defaultMode: string };
    const ai = resolveModes({ modes: ["Work log | Work/ | work-log", { name: "Essays", folder: "Essays/", tags: "essay, draft" }] }, true);
    expect(ai.modes[0]).toMatchObject({ id: "work-log", name: "Work log", folder: "Work/", tags: ["work-log"] });
    expect(ai.modes[1]).toMatchObject({ id: "essays", folder: "Essays/", tags: ["essay", "draft"] });

    // chips only (task, book): Inbox stays the default, each chip a mode of its type in the same folder
    const chips = resolveModes({ folder: "Inbox/", chips: ["task", "book"], put: true, type: "", tag: "", modes: [], defaultMode: "" }, true);
    expect(chips.defaultMode).toBe("inbox");
    expect(chips.modes.find((m) => m.id === "task")).toMatchObject({ name: "Task", folder: "Inbox/", type: "task" });
    expect(chips.modes.find((m) => m.id === "book")).toMatchObject({ name: "Book", folder: "Inbox/", type: "book" });
  });

  it("tells a note already in a mode's folder (any day, for a dated one) from one that isn't", () => {
    const inModeFolder = modesMod!.inModeFolder as (path: string, m: { id: string; name: string; folder: string }) => boolean;
    const journal = { id: "journal", name: "Journal", folder: "Journal/{year}/{month}-{day}/" };
    expect(inModeFolder("Journal/2026/12-06/Frost", journal)).toBe(true);
    expect(inModeFolder("Journal/Frost", journal)).toBe(false);
    expect(inModeFolder("Inbox/Frost", journal)).toBe(false);
    expect(inModeFolder("Work/Frost", { id: "w", name: "Work", folder: "Work/" })).toBe(true);
    expect(inModeFolder("Work/Old/Frost", { id: "w", name: "Work", folder: "Work/" })).toBe(false);
  });
});

describe("Mode Pill: before, during (text & voice), and after", () => {
  it("switches mode before saving, keeps sitting persistence across captures, and resets to default on fresh open", async () => {
    const first = render(<Capture />);
    await settle();
    const pill = await screen.findByRole("button", { name: /Capture mode: Inbox/ });
    expect(pill.textContent).toContain("Inbox");

    // Pick Brainstorming
    fireEvent.click(pill);
    const sheet = await screen.findByRole("dialog", { name: "Capture mode" });
    fireEvent.click(within(sheet).getByRole("button", { name: /Brainstorming/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    expect((await screen.findByRole("button", { name: /Capture mode: Brainstorming/ })).textContent).toContain("Brainstorming");

    // Save two notes in a row: pill stays on Brainstorming for this sitting!
    await captureText("First wild idea");
    await captureText("Second wild idea");
    expect(paths()).toEqual(["Brainstorming/First wild idea", "Brainstorming/Second wild idea"]);
    expect(recs.get("Brainstorming/First wild idea")!.tags).toEqual(["brainstorm"]);
    expect(recs.get("Brainstorming/Second wild idea")!.tags).toEqual(["brainstorm"]);
    expect(screen.getByRole("button", { name: /Capture mode: Brainstorming/ })).toBeTruthy();

    // Fresh open resets to default mode (Inbox)
    first.unmount();
    render(<Capture />);
    await settle();
    expect(await screen.findByRole("button", { name: /Capture mode: Inbox/ })).toBeTruthy();
    await captureText("Back in inbox");
    expect(recs.get("Inbox/Back in inbox")).toBeTruthy();
  });

  it("allows changing mode WHILE a voice note is actively recording (both short and already-started multi-part)", async () => {
    autoFinishVoice = false;
    render(<Capture />);
    await settle();
    await screen.findByRole("button", { name: /Capture mode: Inbox/ });

    // Start recording while mode is Inbox
    fireEvent.click(screen.getByRole("button", { name: "Say it: record a voice note" }));
    await waitFor(() => expect(pendingRecord).toBeTruthy());

    // Simulate multi-part voice note where part 1 already created the note in Inbox/
    const created = await pendingRecord!.note!("_Transcript pending (part 1)._", new Date(2026, 11, 7, 9, 30));
    await vault.attach(created.id);
    expect(recs.has(byId(created.id)!.path)).toBe(true);
    expect(byId(created.id)!.path).toMatch(/^Inbox\/Voice note /);

    // WHILE still recording, tap Mode Pill and switch to Journal!
    fireEvent.click(screen.getByRole("button", { name: /Capture mode: Inbox/ }));
    const sheet = await screen.findByRole("dialog", { name: "Capture mode" });
    fireEvent.click(within(sheet).getByRole("button", { name: /Journal/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // Now finish recording (user presses Send)
    await act(async () => {
      pendingRecord!.resolve({ note: created, type: "audio/ogg", duration: 15, parts: 2 });
    });

    const today = when.stamp(new Date(2026, 11, 7, 9, 30)).slice(0, 10);
    const [yyyy, mm, dd] = today.split("-");
    await waitFor(() => {
      const moved = byId(created.id)!;
      expect(moved.path).toMatch(new RegExp(`^Journal/${yyyy}/${mm}-${dd}/Voice note `));
      // `journal` is a type in this mock vault (vaults.types), so it lands in types, never tags
      expect(moved.types).toEqual(["journal"]);
      expect(moved.tags).toEqual([]);
    });
    // Zero duplicates left in Inbox/
    expect([...recs.keys()].filter((p) => p.startsWith("Inbox/"))).toEqual([]);
  });

  it("re-routes a saved note after capture from the confirmation line AND from the list, swapping mode tags cleanly while preserving unrelated tags and handling path_taken collisions", async () => {
    const today = when.stamp(new Date()).slice(0, 10);
    const [yyyy, mm, dd] = today.split("-");
    // Pre-seed a colliding note at Journal/YYYY/MM-DD/My idea to test path_taken collision handling
    make({ path: `Journal/${yyyy}/${mm}-${dd}/My idea`, body: "Existing journal entry", types: ["journal"] });

    render(<Capture />);
    await settle();
    await screen.findByRole("button", { name: /Capture mode: Inbox/ });

    // Capture in Inbox
    await captureText("My idea");
    const note = recs.get("Inbox/My idea")!;
    // Add an unrelated user tag to verify it survives mode swaps
    recs.set(note.path, { ...note, tags: ["keep-me"] });

    // Re-route from the "Saved to Inbox." confirmation line directly to Journal!
    const status = await screen.findByRole("status");
    expect(status.textContent).toContain("Saved to Inbox.");
    fireEvent.click(within(status).getByRole("button", { name: /Move to mode|→ Inbox/ }));
    const routeSheet = await screen.findByRole("dialog", { name: "My idea" });
    fireEvent.click(within(routeSheet).getByRole("button", { name: /Journal/ }));

    // Should move the exact same note ID into Journal/YYYY/MM-DD/ with collision suffix, setting type "journal" and keeping "keep-me"
    await waitFor(() => {
      const moved = byId(note.id)!;
      expect(moved.path).toMatch(new RegExp(`^Journal/${yyyy}/${mm}-${dd}/My idea \\d{4}-\\d{2}-\\d{2} \\d{2}-\\d{2}`));
      expect(moved.types).toEqual(["journal"]);
      expect(moved.tags).toEqual(["keep-me"]);
    });
    // No duplicate left in Inbox/ and no Filed/ shadow copy
    expect([...recs.keys()].filter((p) => p.startsWith("Inbox/") || p.startsWith("Filed/"))).toEqual([]);

    // Now switch Capture pill to Journal so the note is visible in the list, and re-route from the list row to Brainstorming!
    fireEvent.click(screen.getByRole("button", { name: /Capture mode: Inbox/ }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Capture mode" })).getByRole("button", { name: /Journal/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    const rowBtn = await screen.findByRole("button", { name: new RegExp(`Move My idea \\d{4}-\\d{2}-\\d{2} .*to mode`) });
    fireEvent.click(rowBtn);
    const listRouteSheet = await screen.findByRole("dialog");
    fireEvent.click(within(listRouteSheet).getByRole("button", { name: /Brainstorming/ }));

    // Mode label swapped: type "journal" removed, tag "brainstorm" added, unrelated "keep-me" preserved!
    await waitFor(() => {
      const movedAgain = byId(note.id)!;
      expect(movedAgain.path).toMatch(/^Brainstorming\/My idea/);
      expect(movedAgain.types).toEqual([]);
      expect(movedAgain.tags.sort()).toEqual(["brainstorm", "keep-me"]);
    });
    expect([...recs.values()].filter((r) => r.id === note.id)).toHaveLength(1);
  });

  it("a note whose words land twice while it moves keeps its own name (a version changed is no name taken)", async () => {
    render(<Capture />);
    await settle();
    await screen.findByRole("button", { name: /Capture mode: Inbox/ });
    await captureText("Plant the garlic");
    const note = recs.get("Inbox/Plant the garlic")!;
    // twice, the hub writes to the note just before the move reaches it
    const landed = () => { const r = byId(note.id)!; recs.set(r.path, { ...r, updatedAt: stamp() }); throw conflict(); };
    vaults.move.mockImplementationOnce(async () => landed()).mockImplementationOnce(async () => landed());
    fireEvent.click(within(await screen.findByRole("status")).getByRole("button", { name: /Move to mode/ }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Plant the garlic" })).getByRole("button", { name: /Brainstorming/ }));
    await waitFor(() => expect(byId(note.id)!.path).toBe("Brainstorming/Plant the garlic"));
  });

  it("an older Settings/Capture with folder Inbox/Ideas/ becomes an Ideas mode, and plain Inbox stays", () => {
    const resolveModes = modesMod!.resolveModes as (raw: Record<string, unknown>, saved: boolean) => { modes: { id: string; folder: string }[]; defaultMode: string };
    const r = resolveModes({ folder: "Inbox/Ideas/", chips: [], put: true, type: "", tag: "", modes: [], defaultMode: "" }, true);
    expect(r.defaultMode).toBe("ideas");
    expect(r.modes.find((m) => m.id === "ideas")?.folder).toBe("Inbox/Ideas/");
    expect(r.modes.find((m) => m.id === "inbox")?.folder).toBe("Inbox/");
  });

  it("allows switching mode WHILE a short voice note is recording (before Send creates the note)", async () => {
    autoFinishVoice = false;
    render(<Capture />);
    await settle();
    await screen.findByRole("button", { name: /Capture mode: Inbox/ });

    // Start recording while mode is Inbox
    fireEvent.click(screen.getByRole("button", { name: "Say it: record a voice note" }));
    await waitFor(() => expect(pendingRecord).toBeTruthy());

    // Switch mode pill to Work log while recording
    fireEvent.click(screen.getByRole("button", { name: /Capture mode: Inbox/ }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Capture mode" })).getByRole("button", { name: /Work log/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // User taps Send -> note is created and moved straight into Work/ with tag work-log
    await act(async () => {
      const made = await pendingRecord!.note!("_Transcript pending._", new Date(2026, 11, 7, 11, 15));
      await vault.attach(made.id);
      pendingRecord!.resolve({ note: made, type: "audio/ogg", duration: 9, parts: 1 });
    });

    await waitFor(() => {
      const voiceRec = [...recs.values()].find((r) => r.path.startsWith("Work/Voice note "));
      expect(voiceRec).toBeTruthy();
      expect(voiceRec!.tags).toEqual(["work-log"]);
    });
    expect([...recs.keys()].filter((p) => p.startsWith("Inbox/"))).toEqual([]);
  });

  it("supports managing modes in Capture settings: edit, make default, reorder, and remove", async () => {
    render(<Capture />);
    await settle();
    fireEvent.click(await screen.findByRole("button", { name: "Capture settings" }));
    await screen.findByRole("heading", { name: "Capture settings" });

    // Edit Journal -> make it default and move up
    const sanitizeModes = modesMod!.sanitizeModes as (raw: unknown) => { id: string }[];
    fireEvent.click(screen.getByRole("button", { name: /Journal/ }));
    const editSheet = await screen.findByRole("dialog", { name: "Edit Journal" });
    fireEvent.click(within(editSheet).getByRole("button", { name: "Move up" }));
    await waitFor(() => {
      const s = recs.get("Parachute/Settings/Capture")!;
      expect(sanitizeModes(s.fields.modes)[0].id).toBe("journal");
    });
    fireEvent.click(within(editSheet).getByRole("button", { name: "Make default" }));
    await waitFor(() => expect(recs.get("Parachute/Settings/Capture")!.fields.defaultMode).toBe("journal"));
    // (the legacy folder an older Capture reads is the fixed part: it knows no {year}; journal is a vault type so seeded as type:journal)
    expect(recs.get("Parachute/Settings/Capture")!.fields).toMatchObject({ folder: "Journal/", type: "journal", tag: "" });

    // Remove Work log
    fireEvent.click(screen.getByRole("button", { name: /Work log/ }));
    const workSheet = await screen.findByRole("dialog", { name: "Edit Work log" });
    fireEvent.click(within(workSheet).getByRole("button", { name: "Remove mode" }));
    await waitFor(() => expect(sanitizeModes(recs.get("Parachute/Settings/Capture")!.fields.modes).map((m) => m.id)).not.toContain("work-log"));
  });

  it("lets a person add a custom mode (+ Add mode) that persists in Parachute/Settings/Capture and works immediately", async () => {
    const first = render(<Capture />);
    await settle();
    fireEvent.click(await screen.findByRole("button", { name: /Capture mode: Inbox/ }));
    const sheet = await screen.findByRole("dialog", { name: "Capture mode" });
    fireEvent.click(within(sheet).getByRole("button", { name: "+ Add mode" }));

    const addSheet = await screen.findByRole("dialog", { name: "Add mode" });
    fireEvent.change(within(addSheet).getByLabelText("Name"), { target: { value: "Essays" } });
    fireEvent.change(within(addSheet).getByLabelText("Folder"), { target: { value: "Essays/" } });
    fireEvent.change(within(addSheet).getByLabelText("Tags"), { target: { value: "essay" } });
    fireEvent.click(within(addSheet).getByRole("button", { name: "Add mode" }));

    await waitFor(() => expect(recs.get("Parachute/Settings/Capture")).toBeTruthy());
    expect(recs.has("Settings/Capture")).toBe(false);
    await waitFor(() => expect(screen.getByRole("button", { name: /Capture mode: Essays/ })).toBeTruthy());

    await captureText("On calm tools");
    expect(recs.get("Essays/On calm tools")).toMatchObject({ tags: ["essay"] });

    // Persists across fresh mount
    first.unmount();
    render(<Capture />);
    await settle();
    fireEvent.click(await screen.findByRole("button", { name: /Capture mode: Inbox/ }));
    const reopened = await screen.findByRole("dialog", { name: "Capture mode" });
    expect(within(reopened).getByRole("button", { name: /Essays/ })).toBeTruthy();
  });

  it("reads an existing legacy Settings/Capture note and migrates it seamlessly to Parachute/Settings/Capture on save without losing modes", async () => {
    make({
      path: "Settings/Capture",
      body: "# Capture settings",
      fields: {
        folder: "Ideas/",
        type: "task",
        tag: "captured",
        modes: ["ideas | Ideas | Ideas/ | type:task | #captured", "inbox | Inbox | Inbox/"],
        defaultMode: "ideas",
      },
    });
    const first = render(<Capture />);
    await settle();
    expect(await screen.findByRole("button", { name: /Capture mode: Ideas/ })).toBeTruthy();

    // Add a new mode: writes migrated config (old Ideas + Inbox + new Essays) to Parachute/Settings/Capture
    fireEvent.click(screen.getByRole("button", { name: /Capture mode: Ideas/ }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Capture mode" })).getByRole("button", { name: "+ Add mode" }));
    const addSheet = await screen.findByRole("dialog", { name: "Add mode" });
    fireEvent.change(within(addSheet).getByLabelText("Name"), { target: { value: "Essays" } });
    fireEvent.change(within(addSheet).getByLabelText("Folder"), { target: { value: "Essays/" } });
    fireEvent.change(within(addSheet).getByLabelText("Tags"), { target: { value: "essay" } });
    fireEvent.click(within(addSheet).getByRole("button", { name: "Add mode" }));

    const sanitizeModes = modesMod!.sanitizeModes as (raw: unknown) => { id: string; folder: string; type?: string; tags?: string[] }[];
    await waitFor(() => expect(recs.get("Parachute/Settings/Capture")).toBeTruthy());
    const migrated = recs.get("Parachute/Settings/Capture")!;
    expect(migrated.fields.defaultMode).toBe("ideas");
    const migratedModes = sanitizeModes(migrated.fields.modes);
    expect(migratedModes.map((m) => m.id)).toEqual(["ideas", "inbox", "essays"]);
    expect(migratedModes[0]).toMatchObject({ id: "ideas", folder: "Ideas/", type: "task", tags: ["captured"] });

    // Next open reads Parachute/Settings/Capture (including Essays)
    first.unmount();
    render(<Capture />);
    await settle();
    expect(await screen.findByRole("button", { name: /Capture mode: Ideas/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Capture mode: Ideas/ }));
    const reopened = await screen.findByRole("dialog", { name: "Capture mode" });
    expect(within(reopened).getByRole("button", { name: /Essays/ })).toBeTruthy();
  });
});

describe("Optional speakers field on Capture modes (T-701 A2, D9)", () => {
  it("ships NO built-in Meeting mode and sets no speakers field on STARTER_MODES", () => {
    const starter = modesMod!.STARTER_MODES as { id: string; name: string; speakers?: unknown }[];
    expect(starter.some((m) => /meeting/i.test(m.id) || /meeting/i.test(m.name))).toBe(false);
    for (const m of starter) expect("speakers" in m).toBe(false);
  });

  it("ModeEditorDrawer toggles Ask for speakers, round-trips through Parachute/Settings/Capture, keeps speakers: auto until tapped, and passes diarize on voice capture", async () => {
    const first = render(<Capture />);
    await settle();

    // Default Inbox voice capture omits diarize completely
    fireEvent.click(screen.getByRole("button", { name: "Say it: record a voice note" }));
    await waitFor(() => expect(voice.record).toHaveBeenCalledTimes(1));
    // (Record hands the app a function: the hint is read as the note is made)
    expect((voice.record.mock.calls[0][0] as { diarize: () => unknown }).diarize()).toBeUndefined();

    // Add a custom Meeting mode with "Ask for speakers" toggled on
    fireEvent.click(screen.getByRole("button", { name: /Capture mode: Inbox/ }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Capture mode" })).getByRole("button", { name: "+ Add mode" }));
    const addSheet = await screen.findByRole("dialog", { name: "Add mode" });
    fireEvent.change(within(addSheet).getByLabelText("Name"), { target: { value: "Meeting" } });
    fireEvent.change(within(addSheet).getByLabelText("Folder"), { target: { value: "Meetings/" } });
    fireEvent.change(within(addSheet).getByLabelText("Tags"), { target: { value: "meeting" } });
    const speakersBtn = within(addSheet).getByRole("switch", { name: /Ask for speakers/ });
    expect(speakersBtn.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(speakersBtn);
    expect(speakersBtn.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(within(addSheet).getByRole("button", { name: "Add mode" }));

    await waitFor(() => expect(screen.getByRole("button", { name: /Capture mode: Meeting/ })).toBeTruthy());
    const savedSettings = recs.get("Parachute/Settings/Capture")!;
    expect(savedSettings.body).toContain("speakers");
    const sanitizeModes = modesMod!.sanitizeModes as (raw: unknown) => { id: string; speakers?: boolean | "auto" }[];
    expect(sanitizeModes(savedSettings.fields.modes).find((m) => m.id === "meeting")?.speakers).toBe(true);
    expect(sanitizeModes(savedSettings.fields.modes).find((m) => m.id === "inbox")?.speakers).toBeUndefined();

    // Voice capture under Meeting mode passes diarize: true
    voice.record.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Say it: record a voice note" }));
    await waitFor(() => expect(voice.record).toHaveBeenCalledTimes(1));
    expect((voice.record.mock.calls[0][0] as { diarize: () => unknown }).diarize()).toBe(true);

    // Reload with AI-configured speakers: "auto" on a mode -> preserved when editing other fields!
    first.unmount();
    const cur = recs.get("Parachute/Settings/Capture")!;
    recs.set(cur.path, {
      ...cur,
      updatedAt: stamp(),
      fields: {
        ...cur.fields,
        modes: [
          "inbox | Inbox | Inbox/",
          "auto-meet | Auto Meet | Meetings/ | #meeting | speakers:auto",
        ],
      },
    });
    render(<Capture />);
    await settle();
    fireEvent.click(await screen.findByRole("button", { name: "Capture settings" }));
    await screen.findByRole("heading", { name: "Capture settings" });
    fireEvent.click(screen.getByRole("button", { name: /Auto Meet/ }));
    const editSheet = await screen.findByRole("dialog", { name: "Edit Auto Meet" });
    fireEvent.change(within(editSheet).getByLabelText("Tags"), { target: { value: "meeting, team" } });
    fireEvent.click(within(editSheet).getByRole("button", { name: "Save mode" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const afterAutoEdit = sanitizeModes(recs.get("Parachute/Settings/Capture")!.fields.modes);
    expect(afterAutoEdit.find((m) => m.id === "auto-meet")?.speakers).toBe("auto");

    // the settings' "auto" shows as on; one tap turns it off (none), another on (true)
    fireEvent.click(screen.getByRole("button", { name: /Auto Meet/ }));
    const editSheetB = await screen.findByRole("dialog", { name: "Edit Auto Meet" });
    expect(within(editSheetB).getByRole("switch", { name: /Ask for speakers/ }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(within(editSheetB).getByRole("switch", { name: /Ask for speakers/ }));
    fireEvent.click(within(editSheetB).getByRole("button", { name: "Save mode" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sanitizeModes(recs.get("Parachute/Settings/Capture")!.fields.modes).find((m) => m.id === "auto-meet")?.speakers).toBeUndefined();

    fireEvent.click(screen.getByRole("button", { name: /Auto Meet/ }));
    const editSheetC = await screen.findByRole("dialog", { name: "Edit Auto Meet" });
    fireEvent.click(within(editSheetC).getByRole("switch", { name: /Ask for speakers/ }));
    fireEvent.click(within(editSheetC).getByRole("button", { name: "Save mode" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sanitizeModes(recs.get("Parachute/Settings/Capture")!.fields.modes).find((m) => m.id === "auto-meet")?.speakers).toBe(true);
  });
});

// T-734: the real Capture applet, run for the first time in a vault of the person's own this device may write, writes
// its settings record with the four modes it starts with (never `modes: []`), so the person and their AI see them; in
// one it may not (the app's `mayKeepSettings` says no) it writes nothing.
describe("Capture's settings record, the first time it runs", () => {
  afterEach(() => { delete (vault as { mayKeepSettings?: unknown }).mayKeepSettings; });
  it("is written with its four starter modes where the vault takes it quietly", async () => {
    (vault as { mayKeepSettings?: () => Promise<boolean> }).mayKeepSettings = vi.fn(async () => true);
    render(<Capture />);
    await settle();
    await waitFor(() => expect(recs.get("Parachute/Settings/Capture")).toBeTruthy());
    const kept = recs.get("Parachute/Settings/Capture")!.fields;
    expect((kept.modes as string[]).length).toBe(4);
    expect(kept.defaultMode).toBe("inbox");
    expect((kept.modes as string[]).join(" ")).toMatch(/Inbox[\s\S]*Journal[\s\S]*Work log[\s\S]*Brainstorming/);
  });
  it("is not written where the app says no (someone else's vault, or one it may only read)", async () => {
    (vault as { mayKeepSettings?: () => Promise<boolean> }).mayKeepSettings = vi.fn(async () => false);
    render(<Capture />);
    await settle();
    await new Promise((r) => setTimeout(r, 50));
    expect(recs.has("Parachute/Settings/Capture")).toBe(false);
  });
});

// T-685: Capture types vs tags resolution, smart starter modes, and Mode Editor guard
describe("Capture types vs tags resolution (T-685)", () => {
  afterEach(() => { delete (vault as { mayKeepSettings?: unknown }).mayKeepSettings; });

  it("resolveModeLabels promotes tags matching vaultTypes into deduplicated types while keeping plain tags", () => {
    const resolveModeLabels = modesMod!.resolveModeLabels as (
      mode: { id: string; name: string; folder: string; type?: string; tags?: string[] },
      vaultTypes: readonly string[],
    ) => { types: string[]; tags: string[] };
    expect(typeof resolveModeLabels).toBe("function");

    // Journal starter tag promoted when vault defines journal as a type
    expect(resolveModeLabels(
      { id: "journal", name: "Journal", folder: "Journal/{year}/{month}-{day}/", tags: ["journal"] },
      ["journal", "task"],
    )).toEqual({ types: ["journal"], tags: [] });

    // Mixed tags: vault type promoted (case-insensitive to canonical name), plain tags preserved
    expect(resolveModeLabels(
      { id: "journal", name: "Journal", folder: "Journal/", tags: ["Journal", "morning", "gratitude"] },
      ["journal"],
    )).toEqual({ types: ["journal"], tags: ["morning", "gratitude"] });

    // Combines explicit mode.type + promoted mode.tags without duplicates
    expect(resolveModeLabels(
      { id: "mixed", name: "Mixed", folder: "Mixed/", type: "task", tags: ["task", "journal", "urgent"] },
      ["journal", "task"],
    )).toEqual({ types: ["task", "journal"], tags: ["urgent"] });

    // Keeps tags as plain tags when vaultTypes does not contain them
    expect(resolveModeLabels(
      { id: "journal", name: "Journal", folder: "Journal/", tags: ["journal", "morning"] },
      ["task"],
    )).toEqual({ types: [], tags: ["journal", "morning"] });
  });

  it("computeModeSwap and modeOfRecord handle a mode whose tag graduated to a vault type cleanly", () => {
    const computeModeSwap = modesMod!.computeModeSwap as (
      rec: { types?: readonly string[]; tags?: readonly string[] },
      fromMode: { id: string; name: string; folder: string; type?: string; tags?: string[] } | null,
      toMode: { id: string; name: string; folder: string; type?: string; tags?: string[] },
      vaultTypes?: readonly string[],
    ) => { addTags: string[]; removeTags: string[]; addTypes: string[]; removeTypes: string[] };
    const modeOfRecord = modesMod!.modeOfRecord as (
      rec: { path: string; types?: readonly string[]; tags?: readonly string[] },
      modes: readonly { id: string; name: string; folder: string; type?: string; tags?: string[] }[],
      vaultTypes?: readonly string[],
    ) => { id: string } | null;

    const inbox = { id: "inbox", name: "Inbox", folder: "Inbox/" };
    const journal = { id: "journal", name: "Journal", folder: "Journal/{year}/{month}-{day}/", tags: ["journal"] };
    const brainstorm = { id: "brainstorming", name: "Brainstorming", folder: "Brainstorming/", tags: ["brainstorm"] };
    const vaultTypes = ["journal"];

    // Moving INTO Journal when journal is a vault type adds to types, not tags
    expect(computeModeSwap({ types: [], tags: ["keep-me"] }, inbox, journal, vaultTypes))
      .toEqual({ addTags: [], removeTags: [], addTypes: ["journal"], removeTypes: [] });

    // Moving OUT OF Journal when note has journal in types removes it from types and adds brainstorm tag
    expect(computeModeSwap({ types: ["journal"], tags: ["keep-me"] }, journal, brainstorm, vaultTypes))
      .toEqual({ addTags: ["brainstorm"], removeTags: [], addTypes: [], removeTypes: ["journal"] });

    // Moving OUT OF Journal when older note still has stale journal in tags removes the stale tag
    expect(computeModeSwap({ types: [], tags: ["journal", "keep-me"] }, journal, brainstorm, vaultTypes))
      .toEqual({ addTags: ["brainstorm"], removeTags: ["journal"], addTypes: [], removeTypes: [] });

    // Moving INTO Journal when the note still lists journal as a tag adds the type and never also takes journal off as a
    // tag (the host would send that as types.remove: journal, undoing the add)
    expect(computeModeSwap({ types: [], tags: ["journal", "keep-me"] }, inbox, journal, vaultTypes))
      .toEqual({ addTags: [], removeTags: [], addTypes: ["journal"], removeTypes: [] });

    // The vault's spelling of the old mode's type is taken off once its types are read
    expect(computeModeSwap({ types: ["Journal"], tags: [] }, { ...journal, tags: [], type: "journal" }, brainstorm, ["Journal"]))
      .toEqual({ addTags: ["brainstorm"], removeTags: [], addTypes: [], removeTypes: ["Journal"] });

    // A person's own tag in another case is never taken for the mode's, alone or beside the mode's type
    expect(computeModeSwap({ types: [], tags: ["Brainstorm"] }, brainstorm, inbox, vaultTypes))
      .toEqual({ addTags: [], removeTags: [], addTypes: [], removeTypes: [] });
    expect(computeModeSwap({ types: ["journal"], tags: ["Journal"] }, { ...journal, tags: [], type: "journal" }, brainstorm, vaultTypes))
      .toEqual({ addTags: ["brainstorm"], removeTags: [], addTypes: [], removeTypes: ["journal"] });

    // A person's own tag that differs from the mode's only in case stays
    expect(computeModeSwap({ types: [], tags: ["brainstorm", "Brainstorm"] }, brainstorm, inbox, vaultTypes))
      .toEqual({ addTags: [], removeTags: ["brainstorm"], addTypes: [], removeTypes: [] });

    // modeOfRecord matches a record whose mode label lives in r.types even when mode configured it in tags
    const sharedModes = [
      { id: "inbox", name: "Inbox", folder: "Inbox/" },
      { id: "inbox-journal", name: "Inbox Journal", folder: "Inbox/", tags: ["journal"] },
    ];
    expect(modeOfRecord({ path: "Inbox/Morning note", types: ["journal"], tags: [] }, sharedModes, vaultTypes)?.id)
      .toBe("inbox-journal");
  });

  it("seeds Parachute/Settings/Capture with type:journal (no #journal tag) when journal is a vault type", async () => {
    (vault as { mayKeepSettings?: () => Promise<boolean> }).mayKeepSettings = vi.fn(async () => true);
    render(<Capture />);
    await settle();
    await waitFor(() => expect(recs.get("Parachute/Settings/Capture")).toBeTruthy());
    const sanitizeModes = modesMod!.sanitizeModes as (raw: unknown) => { id: string; type?: string; tags?: string[] }[];
    const seeded = sanitizeModes(recs.get("Parachute/Settings/Capture")!.fields.modes);
    const journalMode = seeded.find((m) => m.id === "journal");
    expect(journalMode?.type).toBe("journal");
    expect(journalMode?.tags).toBeUndefined();
  });

  it("ModeEditorDrawer warns when a typed tag matches a vault type and saves it cleanly into type", async () => {
    render(<Capture />);
    await settle();
    fireEvent.click(await screen.findByRole("button", { name: /Capture mode: Inbox/ }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Capture mode" })).getByRole("button", { name: "+ Add mode" }));

    const addSheet = await screen.findByRole("dialog", { name: "Add mode" });
    fireEvent.change(within(addSheet).getByLabelText("Name"), { target: { value: "Daily Log" } });
    fireEvent.change(within(addSheet).getByLabelText("Folder"), { target: { value: "Daily/" } });
    fireEvent.change(within(addSheet).getByLabelText("Tags"), { target: { value: "Journal, morning" } });

    // Calm inline note warns that journal is a type in this vault
    expect(await within(addSheet).findByText(/journal is a type in this vault — it will be saved as a type/i)).toBeTruthy();

    fireEvent.click(within(addSheet).getByRole("button", { name: "Add mode" }));
    await waitFor(() => expect(recs.get("Parachute/Settings/Capture")).toBeTruthy());

    const sanitizeModes = modesMod!.sanitizeModes as (raw: unknown) => { id: string; type?: string; tags?: string[] }[];
    const savedModes = sanitizeModes(recs.get("Parachute/Settings/Capture")!.fields.modes);
    const daily = savedModes.find((m) => m.id === "daily-log");
    expect(daily).toMatchObject({ id: "daily-log", type: "journal", tags: ["morning"] });
  });

  it("ModeEditorDrawer does not warn on plain tags or OFFERED-only names, and keeps a second vault type resolved when type is already picked", async () => {
    render(<Capture />);
    await settle();
    fireEvent.click(await screen.findByRole("button", { name: /Capture mode: Inbox/ }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Capture mode" })).getByRole("button", { name: "+ Add mode" }));

    const addSheet = await screen.findByRole("dialog", { name: "Add mode" });
    fireEvent.change(within(addSheet).getByLabelText("Name"), { target: { value: "Review" } });
    fireEvent.change(within(addSheet).getByLabelText("Folder"), { target: { value: "Review/" } });
    // `idea` is in OFFERED, NOT in vaults.types() here -> must NOT trigger the vault-type warning
    fireEvent.change(within(addSheet).getByLabelText("Tags"), { target: { value: "idea" } });
    expect(within(addSheet).queryByRole("note")).toBeNull();

    // Pick explicit type Task, then type `journal` (a vault type) + `weekly` in Tags
    fireEvent.click(within(within(addSheet).getByRole("radiogroup", { name: "Note type (optional)" })).getByRole("radio", { name: "Task" }));
    fireEvent.change(within(addSheet).getByLabelText("Tags"), { target: { value: "Journal, weekly" } });
    expect(await within(addSheet).findByText(/journal is a type in this vault/i)).toBeTruthy();

    fireEvent.click(within(addSheet).getByRole("button", { name: "Add mode" }));
    await waitFor(() => expect(screen.getByRole("button", { name: /Capture mode: Review/ })).toBeTruthy());

    // Capturing in Review mode sends BOTH task and journal in `types`, and only `weekly` in `tags`!
    await captureText("Weekly reflection");
    const saved = recs.get("Review/Weekly reflection")!;
    expect(saved.types.sort()).toEqual(["journal", "task"]);
    expect(saved.tags).toEqual(["weekly"]);
  });

  it("keeps starter Journal with #journal tag when journal is NOT a type in the vault", async () => {
    vaults.types.mockResolvedValueOnce([{ name: "task", kind: "type", count: 2, description: null, fields: {} }]);
    (vault as { mayKeepSettings?: () => Promise<boolean> }).mayKeepSettings = vi.fn(async () => true);
    render(<Capture />);
    await settle();
    await waitFor(() => expect(recs.get("Parachute/Settings/Capture")).toBeTruthy());
    const sanitizeModes = modesMod!.sanitizeModes as (raw: unknown) => { id: string; type?: string; tags?: string[] }[];
    const seeded = sanitizeModes(recs.get("Parachute/Settings/Capture")!.fields.modes);
    const journalMode = seeded.find((m) => m.id === "journal");
    expect(journalMode?.type).toBeUndefined();
    expect(journalMode?.tags).toEqual(["journal"]);
  });

  it("ModeEditorDrawer prevents a reserved vault type like recording from becoming a mode's type", async () => {
    vaults.types.mockResolvedValue([
      { name: "recording", kind: "type", count: 4, description: null, fields: {} },
      { name: "journal", kind: "type", count: 1, description: null, fields: {} },
    ]);
    render(<Capture />);
    await settle();
    fireEvent.click(await screen.findByRole("button", { name: /Capture mode: Inbox/ }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Capture mode" })).getByRole("button", { name: "+ Add mode" }));

    const addSheet = await screen.findByRole("dialog", { name: "Add mode" });
    fireEvent.change(within(addSheet).getByLabelText("Name"), { target: { value: "Voice Memos" } });
    fireEvent.change(within(addSheet).getByLabelText("Folder"), { target: { value: "Memos/" } });
    fireEvent.change(within(addSheet).getByLabelText("Tags"), { target: { value: "recording" } });

    expect(within(addSheet).queryByText(/will be saved as a type/i)).toBeNull();
    expect(await within(addSheet).findByText(/recording is reserved/i)).toBeTruthy();

    fireEvent.click(within(addSheet).getByRole("button", { name: "Add mode" }));
    await waitFor(() => expect(toasts.some((t) => t.error && /recording is reserved/i.test(t.text))).toBe(true));
    expect(recs.has("Parachute/Settings/Capture")).toBe(false);
  });

  it("ModeEditorDrawer keeps a person's own type that only starts like a reserved name (viewpoint) as the mode's type", async () => {
    vaults.types.mockResolvedValue([{ name: "viewpoint", kind: "type", count: 1, description: null, fields: {} }]);
    render(<Capture />);
    await settle();
    fireEvent.click(await screen.findByRole("button", { name: /Capture mode: Inbox/ }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Capture mode" })).getByRole("button", { name: "+ Add mode" }));
    const addSheet = await screen.findByRole("dialog", { name: "Add mode" });
    fireEvent.change(within(addSheet).getByLabelText("Name"), { target: { value: "Views" } });
    fireEvent.change(within(addSheet).getByLabelText("Folder"), { target: { value: "Views/" } });
    fireEvent.change(within(addSheet).getByLabelText("Tags"), { target: { value: "viewpoint" } });
    expect(await within(addSheet).findByText(/viewpoint is a type in this vault/i)).toBeTruthy();
    expect(within(addSheet).queryByText(/reserved/i)).toBeNull();
    fireEvent.click(within(addSheet).getByRole("button", { name: "Add mode" }));
    await waitFor(() => expect(((recs.get("Parachute/Settings/Capture")?.fields?.modes ?? []) as string[]).some((m) => m.startsWith("views | Views"))).toBe(true));
  });
});
