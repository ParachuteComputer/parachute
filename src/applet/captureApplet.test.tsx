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
import * as KitSettings from "../kit/settings";
import * as KitNote from "../kit/parts-note";
import { Drawer } from "../kit/drawer";
import { when } from "../kit/when";
import { RECORD_GONE } from "./modules/vault";

configure({ asyncUtilTimeout: 5000 });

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
  attach: vi.fn(async (id: string) => { const r = byId(id); if (!r || !r.path.startsWith("Inbox/")) throw Object.assign(new Error("it may attach files only to notes it may change"), { status: 403 }); return {}; }),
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
  update: vi.fn(async (key: string, id: string, c: Parameters<typeof change>[1]) => { expect(key).toBe(HERE); return out(change(id, c)); }),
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
  record: vi.fn(async (o: { note?: (body: string, at: Date) => Promise<{ id: string }> }) => {
    const made = await o.note!("_Transcript pending (part 1)._", new Date("2026-12-04T09:30:00Z"));
    await vault.attach(made.id);
    return { note: made, type: "audio/ogg", duration: 12, parts: 1 };
  }),
};
const kit: Record<string, unknown> = {
  ...KitParts, ...KitScreen, ...KitData, ...KitFigures, ...KitSettings, ...KitNote, Drawer, when,
  link: { open: vi.fn(async () => true) },
  toast: (text: string, opts?: { error?: boolean }) => { toasts.push({ text, error: !!opts?.error }); },
  ready: vi.fn(async () => ({})),
  onBack: vi.fn(() => () => {}),
  onLaunch: vi.fn(() => () => {}),
  onOpen: vi.fn(() => () => {}),
  vault, vaults,
};
(globalThis as unknown as { parachute: unknown }).parachute = { saved, vault, vaults, voice };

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

beforeEach(() => { recs = new Map(); keptHere.clear(); n = 0; });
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

  it("offline: says so in plain words (never the vault's error), keeps the words, and saves them when the device is back", async () => {
    render(<Capture />);
    await settle();
    vault.createRecord.mockRejectedValueOnce(Object.assign(new Error("POST /api/notes → 502"), { status: 502 }));
    fireEvent.change(box(), { target: { value: "Ask about rye flour" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const said = (await screen.findByText(/You're offline\. Your words are kept here and will be ready when you're back\./)).closest("div")!;
    expect(within(said).getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/502|api\/notes/);
    expect(toasts).toEqual([]);
    expect(box()).toHaveProperty("value", "Ask about rye flour");
    expect(paths()).toEqual([]);
    // back online: it goes by itself
    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(() => expect(paths()).toEqual(["Inbox/Ask about rye flour"]));
    await waitFor(() => expect(box()).toHaveProperty("value", ""));
    expect(screen.getByRole("status").textContent).toContain("Saved to Inbox.");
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

  it("a journal entry saved at 23:50 offline and sent after midnight lands on the day it was written", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const evening = new Date(2026, 11, 4, 23, 50);
    vi.setSystemTime(evening);
    render(<Capture />);
    await settle();
    await journal();
    vaults.create.mockRejectedValueOnce(Object.assign(new Error("Failed to fetch"), { status: 0 }));
    fireEvent.change(box(), { target: { value: "Late walk under the stars" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText(/You're offline\./);
    // back online twenty minutes later, on the next day
    vi.setSystemTime(new Date(2026, 11, 5, 0, 10));
    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(() => expect(paths()).toEqual([`${dayOf(evening)}Late walk under the stars`]));
    expect(recs.get(paths()[0])!.tags).toEqual(["journal"]);
    // nothing held once it went: the next capture is of its own moment
    expect(keptHere.has("saving")).toBe(false);
    await capture("Breakfast");
    expect(paths()).toContain(`${dayOf(new Date(2026, 11, 5, 0, 10))}Breakfast`);
  });

  it("held through the app closing: opened again the next day, Save files it by when it was first tapped, in its mode", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const evening = new Date(2026, 11, 4, 23, 55);
    vi.setSystemTime(evening);
    render(<Capture />);
    await settle();
    await journal();
    vaults.create.mockRejectedValueOnce(Object.assign(new Error("Load failed"), { status: 0 }));
    fireEvent.change(box(), { target: { value: "Owl by the shed" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText(/You're offline\./);
    cleanup();
    vi.setSystemTime(new Date(2026, 11, 5, 8, 0));
    render(<Capture />);
    await settle();
    await screen.findByRole("button", { name: "Capture mode: Journal" });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(paths()).toEqual([`${dayOf(evening)}Owl by the shed`]));
  });

  it("other words typed over the held ones (no empty box between) are a capture of their own moment", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 4, 23, 50));
    render(<Capture />);
    await settle();
    await journal();
    vaults.create.mockRejectedValueOnce(Object.assign(new Error("Failed to fetch"), { status: 0 }));
    fireEvent.change(box(), { target: { value: "Late walk" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText(/You're offline\./);
    const morning = new Date(2026, 11, 5, 8, 0);
    vi.setSystemTime(morning);
    fireEvent.change(box(), { target: { value: "Breakfast plans" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(paths()).toEqual([`${dayOf(morning)}Breakfast plans`]));
  });

  it("words emptied by hand let the held moment go", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 4, 23, 50));
    render(<Capture />);
    await settle();
    await journal();
    vaults.create.mockRejectedValueOnce(Object.assign(new Error("Failed to fetch"), { status: 0 }));
    fireEvent.change(box(), { target: { value: "Not this" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText(/You're offline\./);
    expect(keptHere.has("saving")).toBe(true);
    fireEvent.change(box(), { target: { value: "" } });
    await waitFor(() => expect(keptHere.has("saving")).toBe(false));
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
    fireEvent.click(within(within(addSheet).getByRole("group", { name: "Note type (optional)" })).getByRole("button", { name: "Task" }));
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
    await waitFor(() => expect(toasts.some((t) => t.error)).toBe(true));
    expect(paths().filter((x) => x.startsWith("Recordings/"))).toEqual([]);
    expect(toasts.find((t) => t.error)!.text).toContain("Send goes on from where it stopped");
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
});
void act;
