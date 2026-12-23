// Parachute's own Capture (applets/capture.tsx), loaded as the sealed frame loads it, with the shell's `vault` (its
// folders: Inbox/ and its settings record) and `vaults` (the vault it works in) stood in by one vault kept in memory.
// What it promises a person (T-568): with nothing set it saves to Inbox/<first words> as ever; chips under the box type
// one capture or put it in another folder; a short settings screen keeps where captures land, which chips show and a
// type or tag for every capture in Parachute/Settings/Capture (with read-only legacy Settings/Capture fallback); from the list a capture is moved (and renamed) or made a type;
// a voice note follows the same settings. Nothing in it asks for an AI.
// @vitest-environment jsdom
import { readFileSync } from "node:fs";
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
import { useQueued, type Queued } from "../kit/queued";
import { when } from "../kit/when";
import { RECORD_GONE } from "./modules/vault";
import { ulid } from "../vault/outbox/ulid";
import { parseTranscriptionCapability, toVaultTranscriptionInfo } from "../vault/transcription";
/** What the shell answers an applet's GET /api/vault with, for a hub that sends `t`. */
const shellSays = (t: Record<string, unknown>) => toVaultTranscriptionInfo(parseTranscriptionCapability({ transcription: t }));

configure({ asyncUtilTimeout: 8000 });

type Rec = { id: string; path: string; updatedAt: string; createdAt: string; body: string; fields: Record<string, unknown>; types: string[]; tags: string[] };
const HERE = "kitchen";
let recs: Map<string, Rec>;
let n = 0;
const stamp = () => `2026-12-04T10:${String(Math.floor(++n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}.000Z`;
const conflict = () => Object.assign(new Error("conflict: edited elsewhere"), { status: 409 });
const byId = (id: string) => [...recs.values()].find((r) => r.id === id);
const canRead = (path: string) => path.startsWith("Inbox/") || path.startsWith("Recordings/") || path === "Parachute/Settings/Capture" || path === "Settings/Capture";
const canWrite = (path: string) => path.startsWith("Inbox/") || path.startsWith("Recordings/") || path === "Parachute/Settings/Capture";
function make(o: { path: string; body: string; fields?: Record<string, unknown>; types?: string[]; tags?: string[] }): Rec {
  if (recs.has(o.path)) throw conflict();
  const at = stamp();
  const r: Rec = { id: `r${n}`, path: o.path, body: o.body, updatedAt: at, createdAt: at, fields: { ...(o.fields ?? {}) }, types: [...(o.types ?? [])], tags: [...(o.tags ?? [])] };
  recs.set(r.path, r); return r;
}
function change(id: string, c: { if_updated_at?: string; body?: string; fields?: Record<string, unknown>; types?: { add?: string[]; remove?: string[] }; tags?: { add?: string[]; remove?: string[] } }): Rec {
  const r = byId(id);
  if (!r) throw Object.assign(new Error("not found"), { status: 404 });
  if (c.if_updated_at !== r.updatedAt) throw conflict();
  const types = [...r.types.filter((t) => !c.types?.remove?.includes(t)), ...(c.types?.add ?? []).filter((t) => !r.types.includes(t))];
  const tags = [...r.tags.filter((t) => !c.tags?.remove?.includes(t)), ...(c.tags?.add ?? []).filter((t) => !r.tags.includes(t))];
  const next = { ...r, updatedAt: stamp(), body: c.body ?? r.body, fields: { ...r.fields, ...(c.fields ?? {}) }, types, tags };
  recs.set(r.path, next); return next;
}
const out = (r: Rec) => ({ ...r });

let queuedItems: (Queued & { body?: string; types?: string[]; tags?: string[]; fields?: Record<string, unknown>; after?: string[] })[] = [];
const queuedSubs = new Set<(items: Queued[]) => void>();
const notifyQueued = () => { const snap = queuedItems.map(({ body: _b, types: _t, tags: _g, fields: _f, after: _a, ...r }) => r); for (const f of [...queuedSubs]) f(snap); };
const pushQueued = (item: Queued & { body?: string; types?: string[]; tags?: string[]; fields?: Record<string, unknown>; after?: string[] }) => { queuedItems.push(item); notifyQueued(); return item; };
/** Flush queued items into the in-memory vault (simulating the shell outbox flusher reconnecting). */
const flushOutbox = () => {
  for (const q of queuedItems) {
    if (q.state === "done") continue;
    if (q.kind === "create") {
      make({ path: q.path!, body: q.body ?? "", fields: q.fields, types: q.types, tags: q.tags });
    }
    q.state = "done";
  }
  notifyQueued();
};

const vault = {
  // the folder-scoped client: Inbox/, Recordings/, Parachute/Settings/Capture (read/write), and Settings/Capture (read-only fallback)
  queryRecords: vi.fn(async (q: { pathPrefix?: string; limit?: number }) => {
    if (!q.pathPrefix || !canRead(q.pathPrefix)) throw Object.assign(new Error("out of scope"), { status: 403 });
    return [...recs.values()].filter((r) => r.path.startsWith(q.pathPrefix!)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, q.limit ?? 50).map(out);
  }),
  getRecord: vi.fn(async (ref: string) => { const r = recs.get(ref) ?? byId(ref); return r && canRead(r.path) ? out(r) : null; }),
  createRecord: vi.fn(async (o: { path: string; body: string; fields?: Record<string, unknown>; types?: string[]; tags?: string[] }) => {
    if (!canWrite(o.path)) throw Object.assign(new Error("out of scope"), { status: 403 });
    // (the one type its card opens: `recording`, in Recordings/)
    if ((o.types?.length && !(o.path.startsWith("Recordings/") && o.types.join() === "recording")) || o.tags?.length) throw Object.assign(new Error("its card names no such type"), { status: 403 });
    return out(make(o));
  }),
  updateRecord: vi.fn(async (id: string, c: { if_updated_at?: string; body?: string; fields?: Record<string, unknown> }) => {
    const r = byId(id);
    if (!r || !canWrite(r.path)) throw Object.assign(new Error("out of scope"), { status: 403 });
    return out(change(id, c));
  }),
  attach: vi.fn(async (id: string, _f?: unknown) => { const r = byId(id); if (!r || !r.path.startsWith("Inbox/")) throw Object.assign(new Error("it may attach files only to notes it may change"), { status: 403 }); return { path: "2026/photo.png" }; }),
  vaultInfo: vi.fn(async () => ({ name: HERE }) as Record<string, unknown>),
  attachments: vi.fn(async () => [] as Record<string, unknown>[]),
  queue: vi.fn(async (r: Record<string, unknown>, o?: { after?: string[]; madeAt?: string }) => {
    const id = ulid();
    if ("id" in r && typeof r.id === "string") {
      const existing = queuedItems.find((q) => q.kind === "create" && q.record === r.id && q.state !== "done");
      if (existing && r.fields) { existing.fields = { ...existing.fields, ...(r.fields as Record<string, unknown>) }; notifyQueued(); return { id: existing.record, path: existing.path, waiting: true as const, queuedId: existing.id }; }
      const item = pushQueued({ id, record: r.id, kind: "change", path: null, state: "waiting", madeAt: o?.madeAt ?? new Date().toISOString(), last: null, fields: r.fields as Record<string, unknown> | undefined, after: o?.after });
      return { id: item.record, path: item.path, waiting: true as const, queuedId: item.id };
    }
    const path = String(r.path ?? "");
    if (!canWrite(path)) throw Object.assign(new Error("out of scope"), { status: 403 });
    const item = pushQueued({ id, record: id, kind: "create", path, body: String(r.body ?? ""), types: r.types as string[] | undefined, tags: r.tags as string[] | undefined, fields: r.fields as Record<string, unknown> | undefined, state: "waiting", madeAt: o?.madeAt ?? new Date().toISOString(), last: null, after: o?.after });
    return { id: item.record, path: item.path, waiting: true as const, queuedId: item.id };
  }),
  queueAttach: vi.fn(async (noteId: string, _bytes: ArrayBuffer, _type: string, o?: { transcribe?: boolean; after?: string[] }) => {
    const id = ulid();
    const target = queuedItems.find((q) => q.record === noteId);
    const item = pushQueued({ id, record: noteId, kind: "attach", path: target?.path ?? null, state: "waiting", madeAt: new Date().toISOString(), last: null, after: o?.after });
    return { id: item.id, record: noteId, path: item.path, waiting: true as const };
  }),
  queueAttachRecording: vi.fn(async (noteId: string, recording: string | { id: string }, o?: { transcribe?: boolean; after?: string[] }) => {
    const id = ulid();
    const rid = typeof recording === "string" ? recording : recording.id;
    const target = queuedItems.find((q) => q.record === noteId);
    const item = pushQueued({ id, record: noteId, kind: "attach", path: target?.path ?? null, state: "waiting", madeAt: new Date().toISOString(), last: null, recording: rid, after: o?.after });
    return { id: item.id, record: noteId, path: item.path, waiting: true as const };
  }),
  queued: vi.fn(async () => queuedItems.map(({ body: _b, types: _t, tags: _g, fields: _f, after: _a, ...r }) => r)),
};
const vaults = {
  list: vi.fn(async () => [{ key: "letters", name: "letters", home: false, mine: true, level: "write" }, { key: HERE, name: HERE, home: true, mine: true, level: "write", here: true }]),
  types: vi.fn(async () => [{ name: "recipe", kind: "type", count: 3, description: null, fields: {} }, { name: "task", kind: "type", count: 2, description: null, fields: {} }, { name: "book", kind: "type", count: 1, description: null, fields: {} }]),
  folders: vi.fn(async () => [{ name: "Ideas", count: 2 }, { name: "Projects", count: 1 }]),
  query: vi.fn(async (key: string, q: { path?: string; limit?: number }) => {
    expect(key).toBe(HERE);
    return { records: [...recs.values()].filter((r) => !q.path || r.path.startsWith(q.path)).map(out), more: false };
  }),
  get: vi.fn(async (key: string, id: string) => { expect(key).toBe(HERE); const r = byId(id); if (!r) throw new Error("not found"); return out(r); }),
  create: vi.fn(async (key: string, o: { path: string; body: string; fields?: Record<string, unknown>; types?: string[]; tags?: string[] }) => { expect(key).toBe(HERE); return out(make(o)); }),
  queue: vi.fn(async (key: string, r: Record<string, unknown>, o?: { after?: string[]; madeAt?: string }) => {
    expect(key).toBe(HERE);
    const id = ulid();
    const item = pushQueued({ id, record: id, kind: "create", path: String(r.path ?? ""), body: String(r.body ?? ""), types: r.types as string[] | undefined, tags: r.tags as string[] | undefined, fields: r.fields as Record<string, unknown> | undefined, state: "waiting", madeAt: o?.madeAt ?? new Date().toISOString(), last: null, after: o?.after });
    return { id: item.record, path: item.path, waiting: true as const, queuedId: item.id };
  }),
  update: vi.fn(async (key: string, id: string, c: Parameters<typeof change>[1]) => { expect(key).toBe(HERE); return out(change(id, c)); }),
  attach: vi.fn(async (key: string, _id: string, _f: unknown) => { expect(key).toBe(HERE); return { path: "2026/photo.png" }; }),
  move: vi.fn(async (key: string, id: string, ifUpdatedAt: string, to: string, folder: string, name?: string) => {
    expect(key).toBe(HERE); expect(to).toBe(HERE);
    const r = byId(id)!;
    if (r.updatedAt !== ifUpdatedAt) throw conflict();
    const path = `${folder ? `${folder}/` : ""}${name ?? r.path.slice(r.path.lastIndexOf("/") + 1)}`;
    if (recs.has(path)) throw conflict();
    recs.delete(r.path);
    const moved = { ...r, path, updatedAt: stamp() };
    recs.set(path, moved);
    return { id, vault: HERE, path };
  }),
};
const toasts: { text: string; error: boolean }[] = [];
const keptHere = new Map<string, unknown>();
const saved = { get: (k: string) => keptHere.get(k), set: vi.fn((k: string, v: unknown) => { if (v === null) keptHere.delete(k); else keptHere.set(k, v); }) };
/** The shell's recorder: on Send it made the voice note through `note` and attached the recording to it. */
const voice = {
  record: vi.fn(async (o: { note?: (body: string, at: Date) => Promise<{ id: string }>; transcribe?: boolean }) => {
    const made = await o.note!(o.transcribe === false ? "" : "_Transcript pending (part 1)._", new Date("2026-12-04T09:30:00Z"));
    await vault.attach(made.id);
    return { note: made, type: "audio/ogg", duration: 12, parts: 1 };
  }),
};
const onQueued = (cb: (items: Queued[]) => void) => { queuedSubs.add(cb); return () => { queuedSubs.delete(cb); }; };
const app = { pick: vi.fn(async () => [] as { name: string; type: string; size: number; file: string }[]) };
const kit: Record<string, unknown> = {
  ...KitParts, ...KitScreen, ...KitData, ...KitFigures, ...KitIcons, ...KitV2, ...KitSettings, ...KitNote, Drawer, when, useQueued, onQueued,
  app,
  link: { open: vi.fn(async () => true) },
  toast: (text: string, opts?: { error?: boolean }) => { toasts.push({ text, error: !!opts?.error }); },
  ready: vi.fn(async () => ({})),
  onBack: vi.fn(() => () => {}),
  onLaunch: vi.fn(() => () => {}),
  onOpen: vi.fn(() => () => {}),
  vault, vaults,
};
const freshSubs = new Set<() => void>();
const onFresh = (cb: () => void) => { freshSubs.add(cb); return () => { freshSubs.delete(cb); }; };
const triggerRefresh = async () => { await act(async () => { for (const f of [...freshSubs]) f(); await Promise.resolve(); }); };
(globalThis as unknown as { parachute: unknown }).parachute = { saved, vault, vaults, voice, onQueued, onFresh };

/** Capture's module, and its own files (applets/capture/), loaded as the sealed frame loads them. */
async function load(file: string): Promise<Record<string, unknown>> {
  const compiled = await transpile(readFileSync(join(process.cwd(), "applets", file), "utf8"), "tsx");
  if (!compiled.ok) throw new Error(`applets/${file} failed to compile: ${compiled.error}`);
  const own = new Map<string, Record<string, unknown>>();
  for (const m of compiled.js.matchAll(/require\(['"]\.\/([a-z-]+)['"]\)/g)) own.set(`./${m[1]}`, await load(`capture/${m[1]}.tsx`));
  const loaded: Record<string, unknown> = {};
  new Function("require", "exports", compiled.js)((id: string) => (id === "react" ? React : id === "react/jsx-runtime" ? JSXRuntime : id === "parachute" ? kit : own.get(id) ?? (() => { throw new Error(id); })()), loaded);
  return loaded;
}
const Capture = (await load("capture.tsx")).default as React.ComponentType;

const box = () => screen.getByLabelText("Write it down");
async function capture(text: string) {
  fireEvent.change(box(), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(box()).toHaveProperty("value", ""));
}
const paths = () => [...recs.keys()].sort();
async function settle() { await screen.findByRole("heading", { name: "Capture" }); await waitFor(() => expect(vault.queryRecords.mock.calls.length + vaults.query.mock.calls.length).toBeGreaterThan(0)); }

beforeEach(() => {
  recs = new Map(); keptHere.clear(); queuedItems = []; n = 0;
  vault.vaultInfo.mockResolvedValue({ name: HERE });
  vault.attachments.mockResolvedValue([]);
});
afterEach(() => { cleanup(); toasts.length = 0; vi.clearAllMocks(); });

describe("Capture with nothing set", () => {
  it("names a note an AI wrote with no name of its own (its id for a path) by its first words, never the id", async () => {
    make({ path: "Inbox/01KQ7Z3V9M4T2B8XJ6R5N1C0HD", body: "Call the roofer about the flashing" });
    render(<Capture />);
    const list = await screen.findByRole("region", { name: "Captured" });
    expect(list.textContent).toContain("Call the roofer about the flashing");
    expect(list.textContent).not.toContain("01KQ7Z3V9M4T2B8XJ6R5N1C0HD");
  });
  it("saves to Inbox/<first words>, as ever, and writes no settings record", async () => {
    render(<Capture />);
    await settle();
    await capture("Ask about rye flour");
    expect(paths()).toEqual(["Inbox/Ask about rye flour"]);
    expect(vault.createRecord).toHaveBeenCalledWith({ path: "Inbox/Ask about rye flour", body: "Ask about rye flour" });
    expect(vaults.create).not.toHaveBeenCalled();
    expect(recs.get("Inbox/Ask about rye flour")!.types).toEqual([]);
  });

  it("a voice note lands in Inbox/ named Voice note and when, and stays there; the list calls it by its length until its words come", async () => {
    render(<Capture />);
    await settle();
    await screen.findByRole("button", { name: "Capture settings" });
    fireEvent.click(screen.getByRole("button", { name: "Say it: record a voice note" }));
    await waitFor(() => expect(paths()).toEqual([expect.stringMatching(/^Inbox\/Voice note 2026-12-04/)]));
    // said under the box, with Open (not a toast that goes)
    expect((await screen.findByRole("status")).textContent).toMatch(/Saved 12 s of voice to Inbox\. The words follow in a moment\./);
    expect(vaults.move).not.toHaveBeenCalled();
    // its length kept on it, and its row named by it while it waits for its words
    await waitFor(() => expect(recs.get(paths()[0])!.fields).toMatchObject({ seconds: 12 }));
    const list = await screen.findByRole("region", { name: "Captured" });
    await waitFor(() => expect(list.textContent).toContain("Voice note · 0:12"));
    expect(list.textContent).toContain("Transcribing…");
    expect(list.textContent).not.toMatch(/Voice note 2026/);
    // its words in: named by them
    const r = recs.get(paths()[0])!;
    recs.set(r.path, { ...r, body: "Pick up the seed potatoes on Friday", updatedAt: stamp() });
    cleanup();
    render(<Capture />);
    await waitFor(() => expect(within(screen.getByRole("region", { name: "Captured" })).getByText("Pick up the seed potatoes on Friday")).toBeTruthy());
  });

  it("just saved: says so under the box, and Open opens that note in one tap", async () => {
    render(<Capture />);
    await settle();
    await capture("Ask about rye flour");
    const said = await screen.findByRole("status");
    expect(said.textContent).toContain("Saved to Inbox.");
    fireEvent.click(within(said).getByRole("button", { name: "Open" }));
    expect((kit.link as { open: ReturnType<typeof vi.fn> }).open).toHaveBeenCalledWith(expect.objectContaining({ path: "Inbox/Ask about rye flour" }));
    // typing the next capture puts it away
    fireEvent.change(box(), { target: { value: "n" } });
    expect(screen.queryByText("Saved to Inbox.")).toBeNull();
  });

  it("offline: queues any number of notes immediately on the outbox, clears the box, shows the quiet Waiting list, and refreshes when sent", async () => {
    render(<Capture />);
    await settle();
    vault.createRecord.mockRejectedValueOnce(Object.assign(new Error("POST /api/notes → 502"), { status: 502 }));
    vault.createRecord.mockRejectedValueOnce(Object.assign(new Error("Failed to fetch"), { status: 0 }));
    fireEvent.change(box(), { target: { value: "Ask about rye flour" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(box()).toHaveProperty("value", ""));
    // a second offline note queues right behind the first, never overwriting it
    fireEvent.change(box(), { target: { value: "Pick up yeast too" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(box()).toHaveProperty("value", ""));

    const waiting = await screen.findByRole("region", { name: "Waiting" });
    expect(within(waiting).getByText("Ask about rye flour")).toBeTruthy();
    expect(within(waiting).getByText("Pick up yeast too")).toBeTruthy();
    expect(screen.getAllByText(/Kept on this device\. It goes to your vault when it can be reached\./).length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toMatch(/502|api\/notes/);
    expect(toasts).toEqual([]);
    expect(paths()).toEqual([]);

    // when the shell flusher sends them, the Waiting list clears and Captured refreshes
    act(() => { flushOutbox(); });
    await waitFor(() => expect(paths()).toEqual(["Inbox/Ask about rye flour", "Inbox/Pick up yeast too"]));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Waiting" })).toBeNull());
    const list = await screen.findByRole("region", { name: "Captured" });
    await waitFor(() => expect(within(list).getByText("Ask about rye flour")).toBeTruthy());
  });

  it("a refusal (not offline) still says why", async () => {
    render(<Capture />);
    await settle();
    vault.createRecord.mockRejectedValueOnce(Object.assign(new Error("out of scope"), { status: 403 }));
    fireEvent.change(box(), { target: { value: "Nope" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(toasts.some((t) => t.error && /Not saved: out of scope/.test(t.text))).toBe(true));
  });
});

describe("The list of captures", () => {
  it("a tap opens the capture itself (one tap); its mode button, beside it, moves it or gives it a type", async () => {
    const r = make({ path: "Inbox/rye", body: "rye flour from the mill" });
    render(<Capture />);
    await settle();
    fireEvent.click(await screen.findByText("rye"));
    expect((kit.link as { open: ReturnType<typeof vi.fn> }).open).toHaveBeenCalledWith(expect.objectContaining({ id: r.id }));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Move rye to mode" }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByRole("button", { name: "Move to…" })).toBeTruthy();
    expect(within(sheet).getByRole("button", { name: "Make it a…" })).toBeTruthy();
  });

  it("shows twelve, and More shows the next ones", async () => {
    for (let i = 1; i <= 14; i++) make({ path: `Inbox/Capture number ${i}`, body: `Capture number ${i}` });
    render(<Capture />);
    await settle();
    const list = await screen.findByRole("region", { name: "Captured" });
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(12));
    expect(list.textContent).not.toContain("Capture number 2");
    fireEvent.click(within(list).getByRole("button", { name: "More" }));
    await waitFor(() => expect(within(screen.getByRole("region", { name: "Captured" })).getAllByRole("listitem")).toHaveLength(14));
    expect(within(screen.getByRole("region", { name: "Captured" })).queryByRole("button", { name: "More" })).toBeNull();
  });

  it("a row says what its name doesn't: the rest of a long first line, or the line after a name that is all of it", async () => {
    render(<Capture />);
    await settle();
    await capture("Call the roofer about the flashing on the north side today. Ask Bob: \"Is it OK?\"\nBring the ladder");
    make({ path: "Inbox/Groceries", body: "Groceries\nmilk, eggs and flour" });
    cleanup();
    render(<Capture />);
    const list = await screen.findByRole("region", { name: "Captured" });
    await waitFor(() => expect(list.textContent).toContain("milk, eggs and flour"));
    expect(within(list).getByText("Call the roofer about the flashing on the north side")).toBeTruthy();
    // (as written: its capitals and marks kept)
    expect(list.textContent).toContain("today. Ask Bob: \"Is it OK?\"");
  });
  it("a row's second line reads as words, its markdown gone, as its name's are (T-700 R2: a Meeting's **Speaker 1:**)", async () => {
    make({ path: "Inbox/Standup", body: "Standup\n**Speaker 1:** we _ship_ on `Friday`" });
    render(<Capture />);
    const list = await screen.findByRole("region", { name: "Captured" });
    await waitFor(() => expect(list.textContent).toContain("Speaker 1: we ship on Friday"));
    expect(list.textContent).not.toMatch(/\*\*|`/);
  });
  it("a row says Photo for a picture only: a PDF or a voice note embedded the same way is not one", async () => {
    make({ path: "Inbox/Report", body: "Report\n![report.pdf](/api/storage/2026-12-18/report.pdf) the quarter" });
    make({ path: "Inbox/Lunch", body: "Lunch\n![IMG_1.jpg](/api/storage/2026-12-18/IMG_1.jpg) by the river" });
    render(<Capture />);
    const list = await screen.findByRole("region", { name: "Captured" });
    await waitFor(() => expect(list.textContent).toContain("by the river"));
    expect(list.textContent).toContain("Photo · by the river");
    expect(list.textContent).not.toContain("Photo · the quarter");
  });
  it("a name with marks in it (snake_case) is taken off the second line whole", async () => {
    make({ path: "Inbox/snake_case", body: "snake_case details here" });
    render(<Capture />);
    const list = await screen.findByRole("region", { name: "Captured" });
    await waitFor(() => expect(list.textContent).toContain("details here"));
    expect(list.textContent).not.toContain("case details");
  });
});

describe("A voice note whose words don't come", () => {
  it("after its reads run out, Check again (beside the list, not in a row) reads again, and opens nothing", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      make({ path: "Inbox/Voice note 2026-12-04 09-30", body: "_Transcript pending._" });
      render(<Capture />);
      await settle();
      const list = await screen.findByRole("region", { name: "Captured" });
      expect(list.textContent).toContain("Transcribing…");
      expect(screen.queryByRole("button", { name: "Check again" })).toBeNull();
      for (let i = 0; i < 13; i++) await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
      const again = await screen.findByRole("button", { name: "Check again" });
      expect(again.closest(".pa-row")).toBeNull();
      expect(screen.getByRole("region", { name: "Captured" }).textContent).toContain("No words yet");
      const reads = vault.queryRecords.mock.calls.length;
      fireEvent.click(again);
      await waitFor(() => expect(vault.queryRecords.mock.calls.length).toBeGreaterThan(reads));
      expect((kit.link as { open: ReturnType<typeof vi.fn> }).open).not.toHaveBeenCalled();
      expect(screen.queryByRole("button", { name: "Check again" })).toBeNull();
    } finally { vi.useRealTimers(); }
  });
});

describe("Capture's modes", () => {
  it("offers the four calm starter modes behind one Mode Pill without cluttering the compose box", async () => {
    render(<Capture />);
    await settle();
    const pill = await screen.findByRole("button", { name: "Capture mode: Inbox" });
    expect(pill.textContent).toContain("Inbox");
    fireEvent.click(pill);
    const sheet = await screen.findByRole("dialog", { name: "Capture mode" });
    expect(within(sheet).getByRole("button", { name: /Inbox/ })).toBeTruthy();
    expect(within(sheet).getByRole("button", { name: /Journal/ })).toBeTruthy();
    expect(within(sheet).getByRole("button", { name: /Work log/ })).toBeTruthy();
    expect(within(sheet).getByRole("button", { name: /Brainstorming/ })).toBeTruthy();
  });
});

describe("Capture in the moment", () => {
  it("picking Journal sends captures to Journal/YYYY/MM-DD/ with tag journal, one note per entry, and persists for the sitting", async () => {
    render(<Capture />);
    await settle();
    fireEvent.click(await screen.findByRole("button", { name: "Capture mode: Inbox" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Capture mode" })).getByRole("button", { name: /Journal/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await capture("Morning walk in the frost");
    await capture("Evening tea");
    const today = when.stamp(new Date()).slice(0, 10);
    const [y, m, d] = today.split("-");
    expect(recs.get(`Journal/${y}/${m}-${d}/Morning walk in the frost`)!.tags).toEqual(["journal"]);
    expect(recs.get(`Journal/${y}/${m}-${d}/Evening tea`)!.tags).toEqual(["journal"]);
  });

  it("picking Brainstorming sends captures to Brainstorming/ tagged brainstorm", async () => {
    render(<Capture />);
    await settle();
    fireEvent.click(await screen.findByRole("button", { name: "Capture mode: Inbox" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Capture mode" })).getByRole("button", { name: /Brainstorming/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await capture("A shed on the roof");
    expect(paths()).toEqual(["Brainstorming/A shed on the roof"]);
    expect(recs.get("Brainstorming/A shed on the roof")!.tags).toEqual(["brainstorm"]);
  });
});

describe("Capture offline across midnight (T-679 0.3)", () => {
  /** Picks Journal, as a person does. */
  async function journal() {
    fireEvent.click(await screen.findByRole("button", { name: "Capture mode: Inbox" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Capture mode" })).getByRole("button", { name: /Journal/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  }
  const dayOf = (d: Date) => { const [y, m, dd] = when.stamp(d).slice(0, 10).split("-"); return `Journal/${y}/${m}-${dd}/`; };
  afterEach(() => vi.useRealTimers());

  it("a journal entry saved at 23:50 offline locks its date, mode folder, tags, and madeAt even when flushed after midnight", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const evening = new Date(2026, 11, 4, 23, 50);
    vi.setSystemTime(evening);
    render(<Capture />);
    await settle();
    await journal();
    vaults.create.mockRejectedValueOnce(Object.assign(new Error("Failed to fetch"), { status: 0 }));
    fireEvent.change(box(), { target: { value: "Late walk under the stars" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(queuedItems).toHaveLength(1));
    expect(queuedItems[0]).toMatchObject({ path: `${dayOf(evening)}Late walk under the stars`, tags: ["journal"], madeAt: evening.toISOString() });
    // flushed twenty minutes later, on the next day: lands on the day it was written
    vi.setSystemTime(new Date(2026, 11, 5, 0, 10));
    act(() => { flushOutbox(); });
    await waitFor(() => expect(paths()).toEqual([`${dayOf(evening)}Late walk under the stars`]));
    expect(recs.get(paths()[0])!.tags).toEqual(["journal"]);
    // the next capture is of its own moment
    await capture("Breakfast");
    expect(paths()).toContain(`${dayOf(new Date(2026, 11, 5, 0, 10))}Breakfast`);
  });

  it("queued offline items survive a reload and still show in the quiet Waiting list", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const evening = new Date(2026, 11, 4, 23, 55);
    vi.setSystemTime(evening);
    render(<Capture />);
    await settle();
    await journal();
    vaults.create.mockRejectedValueOnce(Object.assign(new Error("Load failed"), { status: 0 }));
    fireEvent.change(box(), { target: { value: "Owl by the shed" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(queuedItems).toHaveLength(1));
    cleanup();
    // reopened the next day while still offline: Waiting list still holds the locked capture
    vi.setSystemTime(new Date(2026, 11, 5, 8, 0));
    render(<Capture />);
    await settle();
    const waiting = await screen.findByRole("region", { name: "Waiting" });
    expect(within(waiting).getByText("Owl by the shed")).toBeTruthy();
    act(() => { flushOutbox(); });
    await waitFor(() => expect(paths()).toEqual([`${dayOf(evening)}Owl by the shed`]));
  });

  it("multiple offline captures across different modes lock their own folders, tags, and timestamps without overwriting", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const evening = new Date(2026, 11, 4, 23, 50);
    vi.setSystemTime(evening);
    render(<Capture />);
    await settle();
    await journal();
    vaults.create.mockRejectedValueOnce(Object.assign(new Error("Failed to fetch"), { status: 0 }));
    fireEvent.change(box(), { target: { value: "Late walk" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(queuedItems).toHaveLength(1));

    const morning = new Date(2026, 11, 5, 8, 0);
    vi.setSystemTime(morning);
    vaults.create.mockRejectedValueOnce(Object.assign(new Error("Failed to fetch"), { status: 0 }));
    fireEvent.change(box(), { target: { value: "Breakfast plans" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(queuedItems).toHaveLength(2));
    act(() => { flushOutbox(); });
    await waitFor(() => expect(paths()).toEqual([`${dayOf(evening)}Late walk`, `${dayOf(morning)}Breakfast plans`]));
  });

  it("quick voice note offline queues a create in the active mode folder plus a chained attach", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const at = new Date(2026, 11, 4, 21, 15);
    vi.setSystemTime(at);
    voice.record.mockImplementationOnce(async () => ({ bytes: new Uint8Array([1, 2, 3, 4]).buffer, type: "audio/ogg", duration: 9 }) as never);
    render(<Capture />);
    await settle();
    await journal();
    vaults.create.mockRejectedValueOnce(Object.assign(new Error("Failed to fetch"), { status: 0 }));
    fireEvent.click(screen.getByRole("button", { name: /Say it/ }));
    await waitFor(() => expect(queuedItems.filter((q) => q.kind === "attach")).toHaveLength(1));
    const createItem = queuedItems.find((q) => q.kind === "create")!;
    const attachItem = queuedItems.find((q) => q.kind === "attach")!;
    expect(createItem.path).toMatch(new RegExp(`^${dayOf(at)}Voice note `));
    expect(createItem.tags).toEqual(["journal"]);
    expect(attachItem.record).toBe(createItem.record);
    expect(attachItem.after).toEqual([createItem.id]);
    expect(vault.queueAttach).toHaveBeenCalledWith(createItem.record, expect.any(ArrayBuffer), "audio/ogg", expect.objectContaining({ transcribe: true, after: [createItem.id] }));
  });
});

describe("Capture's settings", () => {
  it("are saved in Parachute/Settings/Capture (modes in fields, plain explanation in the body), read again on the next open, and followed", async () => {
    const first = render(<Capture />);
    await settle();
    fireEvent.click(await screen.findByRole("button", { name: "Capture settings" }));
    await screen.findByRole("heading", { name: "Capture settings" });
    fireEvent.click(screen.getByRole("button", { name: "+ Add mode" }));
    const addSheet = await screen.findByRole("dialog", { name: "Add mode" });
    fireEvent.change(within(addSheet).getByLabelText("Name"), { target: { value: "Ideas" } });
    fireEvent.change(within(addSheet).getByLabelText("Folder"), { target: { value: "Ideas" } });
    fireEvent.change(within(addSheet).getByLabelText("Tags"), { target: { value: "captured" } });
    fireEvent.click(within(within(addSheet).getByRole("radiogroup", { name: "Note type (optional)" })).getByRole("radio", { name: "Task" }));
    fireEvent.click(within(addSheet).getByRole("button", { name: "Add mode" }));
    await waitFor(() => expect(recs.get("Parachute/Settings/Capture")).toBeTruthy());
    expect(recs.has("Settings/Capture")).toBe(false);

    // Make Ideas the default mode
    fireEvent.click(await screen.findByRole("button", { name: /Ideas/ }));
    const editSheet = await screen.findByRole("dialog", { name: "Edit Ideas" });
    fireEvent.click(within(editSheet).getByRole("button", { name: "Make default" }));
    await waitFor(() => expect(recs.get("Parachute/Settings/Capture")!.fields.defaultMode).toBe("ideas"));

    const s = recs.get("Parachute/Settings/Capture")!;
    expect(s.fields).toMatchObject({ folder: "Ideas/", type: "task", tag: "captured", defaultMode: "ideas" });
    expect(s.body).toMatch(/Ideas\//);
    expect(s.body).toMatch(/task/i);
    // nothing of it kept on this device
    expect(saved.set.mock.calls.filter(([k]) => k !== "draft")).toEqual([]);
    first.unmount();

    render(<Capture />);
    await settle();
    expect(await screen.findByRole("button", { name: "Capture mode: Ideas" })).toBeTruthy();
    await capture("Sketch the shed");
    expect(recs.get("Ideas/Sketch the shed")).toMatchObject({ types: ["task"], tags: ["captured"] });
  });

  it("a legacy Settings/Capture note is preserved as the default mode, and a voice note follows it: typed, tagged and moved", async () => {
    make({ path: "Settings/Capture", body: "", fields: { folder: "Ideas/", chips: ["task"], put: true, type: "task", tag: "captured" } });
    render(<Capture />);
    await settle();
    expect(await screen.findByRole("button", { name: "Capture mode: Ideas" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Say it: record a voice note" }));
    await waitFor(() => expect(paths()).toEqual([expect.stringMatching(/^Ideas\/Voice note 2026-12-04 /), "Settings/Capture"]));
    const r = recs.get(paths()[0])!;
    expect(r).toMatchObject({ types: ["task"], tags: ["captured"] });
    // its recording was attached while it was in Inbox/, where Capture may attach
    expect(vault.attach).toHaveBeenCalledWith(r.id);
  });
});

describe("A settings note written by hand or by an AI", () => {
  it("is read as Capture would have written it: a folder without its slash is that folder; one it can't use is Inbox/; a name that isn't one is left out", async () => {
    make({ path: "Settings/Capture", body: "", fields: { folder: "Ideas", chips: ["task", "Not a type!"], put: true, type: "Bad Type", tag: "two words" } });
    render(<Capture />);
    await settle();
    expect(await screen.findByRole("button", { name: "Capture mode: Ideas" })).toBeTruthy();
    await capture("From a hand edit");
    expect(recs.get("Ideas/From a hand edit")).toMatchObject({ types: [], tags: [] });
    cleanup();
    recs.set("Settings/Capture", { ...recs.get("Settings/Capture")!, fields: { folder: "Settings/", chips: [], put: false, type: "", tag: "" } });
    render(<Capture />);
    await settle();
    expect(await screen.findByRole("button", { name: "Capture mode: Inbox" })).toBeTruthy();
    await capture("Not into settings");
    expect(recs.get("Inbox/Not into settings")).toBeTruthy();
    expect([...recs.keys()].filter((k) => k.startsWith("Settings/"))).toEqual(["Settings/Capture"]);
  });
});

describe("Sorting by hand from the list", () => {
  it("Move to… moves a capture to another folder, with a new name", async () => {
    const r = make({ path: "Inbox/rye", body: "rye flour from the mill" });
    render(<Capture />);
    await settle();
    fireEvent.click(await screen.findByRole("button", { name: "Move rye to mode" }));
    const sheet = await screen.findByRole("dialog");
    fireEvent.click(within(sheet).getByRole("button", { name: "Move to…" }));
    fireEvent.change(within(sheet).getByLabelText("Folder"), { target: { value: "Projects" } });
    fireEvent.change(within(sheet).getByLabelText("Name"), { target: { value: "Rye flour" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Move it" }));
    await waitFor(() => expect(paths()).toEqual(["Projects/Rye flour"]));
    expect(vaults.move).toHaveBeenCalledWith(HERE, r.id, r.updatedAt, HERE, "Projects", "Rye flour");
  });

  it("Make it a… gives a capture a type", async () => {
    const r = make({ path: "Inbox/The Overstory", body: "a book to read" });
    render(<Capture />);
    await settle();
    fireEvent.click(await screen.findByRole("button", { name: "Move The Overstory to mode" }));
    const sheet = await screen.findByRole("dialog");
    fireEvent.click(within(sheet).getByRole("button", { name: "Make it a…" }));
    // the vault's own types are offered beside Task and Book
    await within(sheet).findByRole("button", { name: "Recipe" });
    fireEvent.click(within(sheet).getByRole("button", { name: "Book" }));
    await waitFor(() => expect(recs.get("Inbox/The Overstory")!.types).toEqual(["book"]));
    expect(vaults.update).toHaveBeenCalledWith(HERE, r.id, expect.objectContaining({ if_updated_at: r.updatedAt, types: { add: ["book"] } }));
  });
});

describe("Capture given another vault than its own (a copy's pick of one)", () => {
  it("works only in its own: with no vault marked here, it stays with Inbox/, no mode pill, no settings screen", async () => {
    vaults.list.mockResolvedValueOnce([{ key: "letters", name: "letters", home: false, mine: true, level: "write" }] as never);
    render(<Capture />);
    await settle();
    await waitFor(() => expect(vaults.list).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("button", { name: /Capture mode:/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Capture settings" })).toBeNull();
    await capture("Stays home");
    expect(paths()).toEqual(["Inbox/Stays home"]);
    expect(vaults.create).not.toHaveBeenCalled();
  });
});

describe("What Capture won't do", () => {
  it("Make it a… takes away only the types it offers, never another the note has", async () => {
    const r = make({ path: "Inbox/Standup", body: "notes", types: ["task", "meeting"] });
    render(<Capture />);
    await settle();
    fireEvent.click(await screen.findByRole("button", { name: "Move Standup to mode" }));
    const sheet = await screen.findByRole("dialog");
    fireEvent.click(within(sheet).getByRole("button", { name: "Make it a…" }));
    fireEvent.click(within(sheet).getByRole("button", { name: "Book" }));
    await waitFor(() => expect(recs.get("Inbox/Standup")!.types.sort()).toEqual(["book", "meeting"]));
    expect(vaults.update).toHaveBeenCalledWith(HERE, r.id, expect.objectContaining({ types: { add: ["book"], remove: ["task"] } }));
  });
  it("Settings/ is no folder for captures (its settings note lives there)", async () => {
    render(<Capture />);
    await settle();
    fireEvent.click(await screen.findByRole("button", { name: "Capture mode: Inbox" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Capture mode" })).getByRole("button", { name: "+ Add mode" }));
    const addSheet = await screen.findByRole("dialog", { name: "Add mode" });
    fireEvent.change(within(addSheet).getByLabelText("Name"), { target: { value: "Bad" } });
    fireEvent.change(within(addSheet).getByLabelText("Folder"), { target: { value: "Settings" } });
    fireEvent.click(within(addSheet).getByRole("button", { name: "Add mode" }));
    await waitFor(() => expect(toasts.some((t) => t.error && /isn't a folder/.test(t.text))).toBe(true));
    fireEvent.click(within(addSheet).getByRole("button", { name: "Cancel" }));
    await capture("Capture");
    expect(paths()).toEqual(["Inbox/Capture"]);
  });
});

describe("Capture on an app without vaults (older, or none given)", () => {
  it("still saves to Inbox/, with no mode pill and no settings to break", async () => {
    const was = kit.vaults;
    kit.vaults = undefined;
    try {
      render(<Capture />);
      await settle();
      expect(screen.queryByRole("button", { name: /Capture mode:/ })).toBeNull();
      await capture("Plain as before");
      expect(paths()).toEqual(["Inbox/Plain as before"]);
    } finally { kit.vaults = was; }
  });
});
// ── Long recordings (T-582: Parachute's own Recorder until then, folded into Capture) ──
// What it promises a person: "Send the rest" goes on onto the note it began on (a moment with the vault out of reach
// doesn't start the send over on a second note); a recording still being made in another window can't be sent or
// removed from this one (REVIEW-claude-2 S1, S3); and a recording's note opened in the app shows its words and its sound.
type Kept = Record<string, unknown> & { id: string };
let kept: Kept[] = [];
const attachRecording = vi.fn(async (_note: string, _id: string, _o?: unknown) => ({ parts: 6 }));
const removeKept = vi.fn(async () => null);
const long = {
  ...voice,
  start: vi.fn(), pause: vi.fn(), resume: vi.fn(), stop: vi.fn(), now: vi.fn(async () => null), onLive: () => () => {},
  recordings: vi.fn(async () => kept), part: vi.fn(async () => ({ bytes: new ArrayBuffer(8), type: "audio/ogg" })), rename: vi.fn(async () => null), remove: removeKept,
};
const keptRec = (o: Partial<Kept> = {}): Kept => ({ id: "r1abcdefg", name: "Bee course", started: Date.parse("2026-12-01T10:00:00Z"), seconds: 3600, parts: 6, bytes: 9_000_000, type: "audio/ogg", state: "done", ...o });

describe("Capture's long recordings", () => {
  beforeEach(() => {
    kit.voice = long; (kit.vault as typeof vault & { attachRecording?: unknown }).attachRecording = attachRecording;
    URL.createObjectURL = vi.fn(() => "blob:x"); URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => { delete kit.voice; delete (kit.vault as { attachRecording?: unknown }).attachRecording; kept = []; });

  it("Long recording starts the device's recorder, on the tap", async () => {
    long.start.mockResolvedValueOnce({ id: "r9", name: "", state: "recording", held: "", seconds: 0, levels: [], background: false });
    render(<Capture />);
    fireEvent.click(await screen.findByRole("button", { name: /^Long recording/ }));
    await screen.findByRole("timer", { name: "Recording time" });
    expect(long.start).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Stop" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Long recording/ })).toBeNull();
  });

  it("an app without the long recorder has only the quick voice note", async () => {
    delete kit.voice;
    render(<Capture />);
    await screen.findByText("Nothing captured yet.");
    expect(screen.queryByRole("button", { name: /^Long recording/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Say it/ })).toBeTruthy();
  });

  it("Send to your vault makes one note in Recordings/ and sends the recording onto it", async () => {
    kept = [keptRec()];
    render(<Capture />);
    fireEvent.click(await screen.findByText("Bee course"));
    fireEvent.click(await screen.findByRole("button", { name: "Send to your vault" }));
    await waitFor(() => expect(attachRecording).toHaveBeenCalled());
    const note = [...recs.values()].find((r) => r.path.startsWith("Recordings/"))!;
    expect(note.path).toMatch(/^Recordings\/2026\/12-01\/\d{2}-\d{2} Bee course$/);
    // typed as its record's `opens` says (capture.json: a `recording` in Recordings/), with its length and when
    expect(note.types).toEqual(["recording"]);
    expect(note.fields).toMatchObject({ source: "voice", seconds: 3600 });
    expect(attachRecording.mock.calls.map((c) => c[0])).toEqual([note.id]);
    expect(attachRecording.mock.calls[0][2]).toMatchObject({ transcribe: true });
  });

  it("a long recording asks for speakers as the mode it was made in did, whatever is picked at Send (T-701 A2)", async () => {
    make({ path: "Parachute/Settings/Capture", body: "", fields: { defaultMode: "inbox", modes: ["inbox | Inbox | Inbox/", "meeting | Meeting | Inbox/Meetings/ | speakers:true"] } });
    long.start.mockResolvedValueOnce({ id: "r1abcdefg", name: "", state: "recording", held: "", seconds: 0, levels: [], background: false });
    long.stop.mockResolvedValueOnce(null);
    render(<Capture />);
    const pick = async (name: RegExp) => {
      fireEvent.click(await screen.findByRole("button", { name: /^Capture mode:/ }));
      fireEvent.click(within(await screen.findByRole("dialog", { name: "Capture mode" })).getByRole("button", { name }));
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Capture mode" })).toBeNull());
    };
    await pick(/^Meeting/);
    fireEvent.click(await screen.findByRole("button", { name: /^Long recording/ }));
    await screen.findByRole("timer", { name: "Recording time" });
    kept = [keptRec()];
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await pick(/^Inbox/);
    fireEvent.click(await screen.findByText("Bee course"));
    fireEvent.click(await screen.findByRole("button", { name: "Send to your vault" }));
    await waitFor(() => expect(attachRecording).toHaveBeenCalled());
    expect(attachRecording.mock.calls[0][2]).toMatchObject({ diarize: true });
  });

  it("Send the rest goes on onto the note it began on, even when that note can't be read just now", async () => {
    kept = [keptRec({ sent: { note: "n-first", parts: 3, done: false, transcribe: true } })];
    render(<Capture />);
    fireEvent.click(await screen.findByText("Bee course"));
    fireEvent.click(await screen.findByRole("button", { name: "Send the rest" }));
    await waitFor(() => expect(toasts.some((t) => /Sent to your vault/.test(t.text))).toBe(true));
    expect(attachRecording.mock.calls.map((c) => c[0])).toEqual(["n-first"]);
    expect(paths().filter((x) => x.startsWith("Recordings/"))).toEqual([]);
  });

  it("a note that is gone gets a new one; the vault out of reach makes none, and says Send goes on", async () => {
    kept = [keptRec({ sent: { note: "n-first", parts: 3, done: false, transcribe: true } })];
    attachRecording.mockRejectedValueOnce(new Error(RECORD_GONE));
    render(<Capture />);
    fireEvent.click(await screen.findByText("Bee course"));
    fireEvent.click(await screen.findByRole("button", { name: "Send the rest" }));
    await waitFor(() => expect(attachRecording).toHaveBeenCalledTimes(2));
    const note = [...recs.values()].find((r) => r.path.startsWith("Recordings/"))!;
    expect(attachRecording.mock.calls.map((c) => c[0])).toEqual(["n-first", note.id]);
    cleanup(); toasts.length = 0; recs = new Map(); attachRecording.mockClear();

    attachRecording.mockRejectedValueOnce(new Error("the vault couldn't be read just now"));
    render(<Capture />);
    fireEvent.click(await screen.findByText("Bee course"));
    fireEvent.click(await screen.findByRole("button", { name: "Send the rest" }));
    // offline during Send the rest: queues a recording attach onto the existing note instead of creating a duplicate
    await waitFor(() => expect(vault.queueAttachRecording).toHaveBeenCalledWith("n-first", "r1abcdefg", expect.objectContaining({ transcribe: true })));
    expect(paths().filter((x) => x.startsWith("Recordings/"))).toEqual([]);
    expect(toasts.some((t) => !t.error && /Kept on this device/.test(t.text))).toBe(true);
  });

  it("another capture the vault refused alone doesn't hold this one: it goes when the vault can be reached; a sign-in that ended, or only reads, holds all", async () => {
    for (const refused of ["this-one", "read-only", undefined] as const) {
      kept = [keptRec()];
      const id = ulid();
      pushQueued({ id, record: id, kind: "create", path: "Team/Plan", state: "needs-sign-in", ...(refused ? { refused } : {}), madeAt: new Date().toISOString(), last: "x" });
      vault.createRecord.mockRejectedValueOnce(Object.assign(new Error("Failed to fetch"), { status: 0 }));
      render(<Capture />);
      fireEvent.click(await screen.findByText("Bee course"));
      fireEvent.click(await screen.findByRole("button", { name: "Send to your vault" }));
      await waitFor(() => expect(toasts.at(-1)?.text).toMatch(/^Kept on this device/));
      expect(toasts.at(-1)?.text).toBe(refused === "this-one" ? "Kept on this device. It goes to your vault when it can be reached." : "Kept on this device. It goes once you sign in again with write access.");
      cleanup(); toasts.length = 0; queuedItems.length = 0;
    }
  });

  it("guards deleting a local recording while an unsent outbox attach still references it (§3.6)", async () => {
    kept = [keptRec()];
    vault.createRecord.mockRejectedValueOnce(Object.assign(new Error("Failed to fetch"), { status: 0 }));
    render(<Capture />);
    fireEvent.click(await screen.findByText("Bee course"));
    fireEvent.click(await screen.findByRole("button", { name: "Send to your vault" }));
    await waitFor(() => expect(vault.queueAttachRecording).toHaveBeenCalled());
    // drawer shows Waiting to send and hides duplicate Send button
    const drawer = await screen.findByRole("dialog");
    expect(within(drawer).queryByRole("button", { name: "Send to your vault" })).toBeNull();
    expect(await within(drawer).findByText(/Kept on this device\. It goes to your vault when it can be reached\./)).toBeTruthy();
    // first tap on Remove warns explicitly without removing
    fireEvent.click(within(drawer).getByRole("button", { name: "Remove" }));
    expect(removeKept).not.toHaveBeenCalled();
    expect(within(drawer).getByText(/This recording is still waiting to be sent to your vault\. Removing it cancels sending it\./)).toBeTruthy();
    expect(within(drawer).getByRole("button", { name: "Keep it" })).toBeTruthy();
    // confirming removes it
    fireEvent.click(within(drawer).getByRole("button", { name: "Waiting to send. Remove anyway?" }));
    await waitFor(() => expect(removeKept).toHaveBeenCalledWith("r1abcdefg"));
  });

  it("one sent from Capture in another vault says so, and opens or sends nothing here (its note is that vault's)", async () => {
    kept = [keptRec({ sent: { note: "n-letters", parts: 3, done: false, transcribe: true, elsewhere: true } })];
    render(<Capture />);
    fireEvent.click(await screen.findByText("Bee course"));
    await screen.findAllByText(/open Capture there to send the rest/);
    expect(screen.queryByRole("button", { name: /Send/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Open its note" })).toBeNull();
    expect(screen.getByRole("button", { name: "Remove" })).toBeTruthy();
  });

  it("a recording still being made in another window says so, and offers neither Send nor Remove", async () => {
    kept = [keptRec({ state: "recording", parts: 1, bytes: 0 })];
    render(<Capture />);
    expect(await screen.findByText("Recording now")).toBeTruthy();
    fireEvent.click(screen.getByText("Bee course"));
    await screen.findAllByText(/Recording now/);
    expect(screen.queryByRole("button", { name: /Send/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
    expect(removeKept).not.toHaveBeenCalled();
  });

  it("a recording's note handed to it (open-with, as for a copy of Capture) shows its words, and its sound when this device has it", async () => {
    const note = make({ path: "Recordings/2026/12-01/10-00 Bee course", body: "# Bee course\n\nThe queen lays in spring.", types: ["recording"] });
    kept = [keptRec({ sent: { note: note.id, parts: 6, done: true, transcribe: true } })];
    (kit.ready as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ open: { note: { id: note.id, path: note.path }, screen: "home" } });
    render(<Capture />);
    const drawer = await screen.findByRole("dialog");
    await within(drawer).findByText("The queen lays in spring.");
    expect(await within(drawer).findByLabelText("Play Bee course")).toBeTruthy();
  });

  it("shows a calm notice before recording when transcription is off and saves audio cleanly without transcribe: true", async () => {
    vault.vaultInfo.mockResolvedValue({
      name: HERE,
      transcription: shellSays({ available: false, reason: "off", provider: "off" }),
    });
    kept = [keptRec()];
    render(<Capture />);
    await settle();
    expect(await screen.findByText("Transcription is off on this Parachute. Recordings are still saved.")).toBeTruthy();

    // Quick voice note stays enabled, skips transcribe: true, and saves cleanly
    fireEvent.click(screen.getByRole("button", { name: /Say it/ }));
    await waitFor(() => expect(voice.record).toHaveBeenCalledWith(expect.objectContaining({ transcribe: false })));
    expect((await screen.findByRole("status")).textContent).toMatch(/Saved 12 s of voice to Inbox\.(?! The words)/);

    // Long recording drawer also shows the notice and sends with transcribe: false
    fireEvent.click(await screen.findByText("Bee course"));
    const drawer = await screen.findByRole("dialog");
    expect(within(drawer).getByText("Transcription is off on this Parachute. Recordings are still saved.")).toBeTruthy();
    fireEvent.click(within(drawer).getByRole("button", { name: "Send to your vault" }));
    await waitFor(() => expect(attachRecording).toHaveBeenCalled());
    expect(attachRecording.mock.calls[0][2]).toMatchObject({ transcribe: false });
    expect(toasts.some((t) => !t.error && t.text === "Sent to your vault.")).toBe(true);
  });

  it("shows a calm notice with fix hint when transcription is engine_broken and still records safely", async () => {
    vault.vaultInfo.mockResolvedValue({
      name: HERE,
      transcription: shellSays({ available: false, reason: "engine_broken", provider: "whisper-cpp", hint: "Reinstall whisper in Box settings." }),
    });
    render(<Capture />);
    await settle();
    const notice = await screen.findByText(
      "Transcription isn't working on this Parachute. Recordings are still saved. Reinstall whisper in Box settings.",
    );
    expect(notice).toBeTruthy();
    expect(notice.textContent).not.toContain("whisper-cpp");

    fireEvent.click(screen.getByRole("button", { name: /Say it/ }));
    await waitFor(() => expect(voice.record).toHaveBeenCalledWith(expect.objectContaining({ transcribe: false })));
    expect((await screen.findByRole("status")).textContent).toMatch(/Saved 12 s of voice to Inbox\.(?! The words)/);
  });

  it("a hub with no engine (bare `enabled: false`, all core sends today): the notice, and no words asked for", async () => {
    vault.vaultInfo.mockResolvedValue({ name: HERE, transcription: shellSays({ enabled: false }) });
    render(<Capture />);
    await settle();
    expect(await screen.findByText("This Parachute can't transcribe right now. Recordings are still saved.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Say it/ }));
    await waitFor(() => expect(voice.record).toHaveBeenCalledWith(expect.objectContaining({ transcribe: false })));
    // saved, and no promise of words the hub said it can't give
    expect((await screen.findByRole("status")).textContent).toMatch(/Saved 12 s of voice to Inbox\.(?! The words)/);
  });

  it("shows no notice and asks for transcription when hub is ready or omits capability fields (core 0.8.0)", async () => {
    vault.vaultInfo.mockResolvedValue({ name: HERE, transcription: shellSays({ enabled: true, provider: "local", long_audio: true }) });
    render(<Capture />);
    await settle();
    expect(screen.queryByText(/Recordings are still saved/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Say it/ }));
    await waitFor(() => expect(voice.record).toHaveBeenCalled());
    expect(voice.record.mock.calls[0][0]).not.toHaveProperty("transcribe", false);
  });

  it("renders transcribe_progress ('Transcribing 4 of 9…') in Capture's opened recording view", async () => {
    const note = make({ path: "Recordings/2026/12-12/10-00 Long talk", body: "# Long talk", types: ["recording"] });
    vault.attachments.mockResolvedValue([
      {
        id: "att-long",
        path: "2026-12-12/long-talk.ogg",
        name: "long-talk.ogg",
        type: "audio/ogg",
        kind: "audio",
        size: 120000,
        embed: "![long-talk.ogg](/api/storage/2026-12-12/long-talk.ogg)",
        recordId: note.id,
        transcribeStatus: "transcribing",
        transcribeProgress: { done: 4, of: 9 },
      },
    ]);
    (kit.ready as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ open: { note: { id: note.id, path: note.path }, screen: "home" } });
    render(<Capture />);
    const drawer = await screen.findByRole("dialog");
    expect(await within(drawer).findByText("Transcribing 4 of 9…")).toBeTruthy();
  });

  it("passes active mode speakers as diarize on long recordings and omits it on default modes (T-701 A2)", async () => {
    make({
      path: "Parachute/Settings/Capture",
      body: "# Capture settings",
      fields: {
        modes: ["inbox | Inbox | Inbox/", "meeting | Meeting | Meetings/ | #meeting | speakers:true"],
        defaultMode: "inbox",
      },
    });
    kept = [keptRec({ id: "r1solo123", name: "Solo walk" }), keptRec({ id: "r2meet123", name: "Team sync" })];
    render(<Capture />);
    await settle();

    // Default Inbox mode: omits diarize
    fireEvent.click(await screen.findByText("Solo walk"));
    fireEvent.click(await screen.findByRole("button", { name: "Send to your vault" }));
    await waitFor(() => expect(attachRecording).toHaveBeenCalledTimes(1));
    expect("diarize" in (attachRecording.mock.calls[0][2] as Record<string, unknown>)).toBe(false);

    // Close drawer, switch to Meeting mode (speakers: true), send Team sync -> passes diarize: true
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("button", { name: /Capture mode: Inbox/ }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Capture mode" })).getByRole("button", { name: /Meeting/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: /Capture mode: Meeting/ })).toBeTruthy());

    fireEvent.click(await screen.findByText("Team sync"));
    fireEvent.click(await screen.findByRole("button", { name: "Send to your vault" }));
    await waitFor(() => expect(attachRecording).toHaveBeenCalledTimes(2));
    expect(attachRecording.mock.calls[1][2]).toMatchObject({ transcribe: true, diarize: true });
  });

  it("shows truthful needs-sign-in wording (not 'when it can be reached') on Capture inline banners & recording drawer after 403/needs-sign-in (T-700 R3 P2-4)", async () => {
    const id = ulid();
    const rid = ulid();
    kept = [keptRec({ id: "r1rokey12" })];
    pushQueued({ id, record: id, kind: "create", path: "Inbox/Read-only capture", body: "Read-only capture", state: "needs-sign-in", madeAt: new Date().toISOString(), last: "This device may only read this vault now." });
    pushQueued({ id: rid, record: "n-rec", kind: "attach", path: "Recordings/Bee course", state: "needs-sign-in", madeAt: new Date().toISOString(), last: "This device may only read this vault now.", recording: "r1rokey12" });

    render(<Capture />);
    await settle();

    // Waiting list footer banner uses truthful needs-sign-in wording
    const signInLine = await screen.findByText("Kept on this device. It goes once you sign in again with write access.");
    expect(signInLine).toBeTruthy();
    expect(screen.queryByText(/when it can be reached/)).toBeNull();

    // Recording drawer also uses truthful needs-sign-in wording for its queued attach
    const recList = await screen.findByRole("region", { name: "Recordings on this device" });
    fireEvent.click(within(recList).getByText("Bee course"));
    const drawer = await screen.findByRole("dialog");
    expect(await within(drawer).findByText("Kept on this device. It goes once you sign in again with write access.")).toBeTruthy();
    expect(within(drawer).queryByText(/when it can be reached/)).toBeNull();
  });

  it("exposes an Attach button in Capture that picks a file handle and attaches it on Save (even without typed text)", async () => {
    app.pick.mockResolvedValueOnce([{ name: "whiteboard.jpg", type: "image/jpeg", size: 84_000, file: "f-wb" }]);
    render(<Capture />);
    await settle();

    fireEvent.click(screen.getByRole("button", { name: "Attach photo or file" }));
    await waitFor(() => expect(app.pick).toHaveBeenCalledWith({ bytes: false, multiple: true }));
    expect(await screen.findByText("whiteboard.jpg")).toBeTruthy();

    // Save is enabled with an attachment even when text box is empty
    const saveBtn = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(false);
    fireEvent.click(saveBtn);

    await waitFor(() => expect(vault.attach).toHaveBeenCalledWith(expect.any(String), { name: "whiteboard.jpg", type: "image/jpeg", size: 84_000, file: "f-wb" }));
    expect(await screen.findByText(/Saved to Inbox with 1 attachment\./)).toBeTruthy();
  });
});

describe("Capture types vs tags resolution & Core 0.9 retry (T-685)", () => {
  it("submits and queues Journal captures with types: ['journal'] (never tags: ['journal']) when journal is a vault type", async () => {
    vaults.types.mockResolvedValue([
      { name: "journal", kind: "type", count: 5, description: null, fields: {} },
      { name: "task", kind: "type", count: 2, description: null, fields: {} },
    ]);
    // Even if Parachute/Settings/Capture already stored Journal with #journal tag (pre-graduation config)
    make({
      path: "Parachute/Settings/Capture",
      body: "# Capture settings",
      fields: {
        defaultMode: "inbox",
        modes: [
          "inbox | Inbox | Inbox/",
          "journal | Journal | Journal/{year}/{month}-{day}/ | #journal #morning",
        ],
      },
    });
    render(<Capture />);
    await settle();
    await waitFor(() => expect(vaults.types).toHaveBeenCalled());

    fireEvent.click(await screen.findByRole("button", { name: "Capture mode: Inbox" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Capture mode" })).getByRole("button", { name: /Journal/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // Online capture sends types: ["journal"], tags: ["morning"]
    await capture("Morning pages");
    const today = when.stamp(new Date()).slice(0, 10);
    const [y, m, d] = today.split("-");
    const online = recs.get(`Journal/${y}/${m}-${d}/Morning pages`)!;
    expect(online).toBeTruthy();
    expect(online.types).toEqual(["journal"]);
    expect(online.tags).toEqual(["morning"]);

    // Offline queued capture also sends types: ["journal"], tags: ["morning"]
    vaults.create.mockRejectedValueOnce(Object.assign(new Error("Failed to fetch"), { status: 0 }));
    await capture("Offline journal entry");
    await waitFor(() => expect(queuedItems).toHaveLength(1));
    expect(queuedItems[0]).toMatchObject({
      path: `Journal/${y}/${m}-${d}/Offline journal entry`,
      types: ["journal"],
      tags: ["morning"],
    });
  });

  it("retries transparently when vaults.types() has not resolved yet and Core 0.9 rejects a type in tags", async () => {
    // Keep initial vaults.types() unresolved to simulate instant capture race condition
    let resolveTypes!: (v: { name: string; kind: string; count: number; description: null; fields: Record<string, unknown> }[]) => void;
    vaults.types
      .mockImplementationOnce(() => new Promise((res) => { resolveTypes = res; }))
      .mockResolvedValue([{ name: "journal", kind: "type", count: 1, description: null, fields: {} }]);

    // Simulate Core 0.9 rejecting "journal" in tags with 422 tag_kind
    vaults.create.mockImplementationOnce(async (_key, o) => {
      if (o.tags?.includes("journal")) {
        throw Object.assign(
          new Error(`"journal" is a type, and tags holds plain labels only: pass it as types: ["journal"].`),
          { status: 422 },
        );
      }
      return out(make(o));
    });

    render(<Capture />);
    await settle();

    fireEvent.click(await screen.findByRole("button", { name: "Capture mode: Inbox" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Capture mode" })).getByRole("button", { name: /Journal/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await capture("Instant morning note");
    const today = when.stamp(new Date()).slice(0, 10);
    const [y, m, d] = today.split("-");
    const created = recs.get(`Journal/${y}/${m}-${d}/Instant morning note`)!;
    expect(created).toBeTruthy();
    expect(created.types).toEqual(["journal"]);
    expect(created.tags).toEqual([]);
    expect(toasts.filter((t) => t.error)).toEqual([]);

    resolveTypes([{ name: "journal", kind: "type", count: 1, description: null, fields: {} }]);
  });

  it("retries applyModeMetadata transparently when moving a note to a mode whose tag is a vault type before types load", async () => {
    let resolveTypes!: (v: { name: string; kind: string; count: number; description: null; fields: Record<string, unknown> }[]) => void;
    vaults.types
      .mockImplementationOnce(() => new Promise((res) => { resolveTypes = res; }))
      .mockResolvedValue([{ name: "journal", kind: "type", count: 1, description: null, fields: {} }]);

    vaults.update.mockImplementationOnce(async (_key, _id, c) => {
      if (c.tags?.add?.includes("journal")) {
        throw Object.assign(
          new Error(`"journal" is a type, and tags holds plain labels only: pass it as types: ["journal"].`),
          { status: 422 },
        );
      }
      return out(change(_id, c));
    });

    render(<Capture />);
    await settle();
    await capture("Move me to journal");
    const note = recs.get("Inbox/Move me to journal")!;

    fireEvent.click(within(await screen.findByRole("status")).getByRole("button", { name: /Move to mode/ }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Move me to journal" })).getByRole("button", { name: /Journal/ }));

    const today = when.stamp(new Date()).slice(0, 10);
    const [y, m, d] = today.split("-");
    await waitFor(() => {
      const moved = byId(note.id)!;
      expect(moved.path).toBe(`Journal/${y}/${m}-${d}/Move me to journal`);
      expect(moved.types).toEqual(["journal"]);
      expect(moved.tags).toEqual([]);
    });

    resolveTypes([{ name: "journal", kind: "type", count: 1, description: null, fields: {} }]);
  });

  it("submits voice captures in Journal mode with types: ['journal'] (and retries on type-in-tags before types load)", async () => {
    let resolveTypes!: (v: { name: string; kind: string; count: number; description: null; fields: Record<string, unknown> }[]) => void;
    vaults.types
      .mockImplementationOnce(() => new Promise((res) => { resolveTypes = res; }))
      .mockResolvedValue([{ name: "journal", kind: "type", count: 1, description: null, fields: {} }]);

    vaults.create.mockImplementationOnce(async (_key, o) => {
      if (o.tags?.includes("journal")) {
        throw Object.assign(
          new Error(`"journal" is a type, and tags holds plain labels only: pass it as types: ["journal"].`),
          { status: 422 },
        );
      }
      return out(make(o));
    });

    render(<Capture />);
    await settle();

    fireEvent.click(await screen.findByRole("button", { name: "Capture mode: Inbox" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Capture mode" })).getByRole("button", { name: /Journal/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "Say it: record a voice note" }));
    await waitFor(() => {
      const rec = [...recs.values()].find((r) => r.path.startsWith("Journal/"));
      expect(rec).toBeTruthy();
      expect(rec!.types).toEqual(["journal"]);
      expect(rec!.tags).toEqual([]);
    });

    resolveTypes([{ name: "journal", kind: "type", count: 1, description: null, fields: {} }]);
  });

  it("keeps a type learned from a 422 refusal across a Refresh even if vaults.types() does not list it", async () => {
    // Hub's /types never includes `journal` (e.g. hidden or stale), yet rejects `journal` in tags with 422
    vaults.types.mockResolvedValue([{ name: "task", kind: "type", count: 1, description: null, fields: {} }]);
    let rejects = 0;
    vaults.create.mockImplementation(async (_key, o) => {
      if (o.tags?.includes("journal")) {
        rejects++;
        throw Object.assign(
          new Error(`"journal" is a type, and tags holds plain labels only: pass it as types: ["journal"].`),
          { status: 422 },
        );
      }
      return out(make(o));
    });

    render(<Capture />);
    await settle();

    fireEvent.click(await screen.findByRole("button", { name: "Capture mode: Inbox" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Capture mode" })).getByRole("button", { name: /Journal/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // First capture learns `journal` from the 422 refusal
    await capture("First entry");
    expect(rejects).toBe(1);

    // Trigger Page onRefresh (calls loadVaultTypes)
    const callsBefore = vaults.types.mock.calls.length;
    await triggerRefresh();
    await waitFor(() => expect(vaults.types.mock.calls.length).toBeGreaterThan(callsBefore));

    // Second capture must still send `types: ["journal"]` immediately (no second 422 refusal!)
    await capture("Second entry after refresh");
    expect(rejects).toBe(1);
    const today = when.stamp(new Date()).slice(0, 10);
    const [y, m, d] = today.split("-");
    const second = recs.get(`Journal/${y}/${m}-${d}/Second entry after refresh`)!;
    expect(second.types).toEqual(["journal"]);
    expect(second.tags).toEqual([]);
  });
});
void act;
