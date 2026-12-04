// Parachute's own Capture (applets/capture.tsx), loaded as the sealed frame loads it, with the shell's `vault` (its
// folders: Inbox/ and its settings record) and `vaults` (the vault it works in) stood in by one vault kept in memory.
// What it promises a person (T-568): with nothing set it saves to Inbox/<first words> as ever; chips under the box type
// one capture or put it in another folder; a short settings screen keeps where captures land, which chips show and a
// type or tag for every capture in Settings/Capture; from the list a capture is moved (and renamed) or made a type;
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
import { Drawer } from "../kit/drawer";
import { when } from "../kit/when";

configure({ asyncUtilTimeout: 5000 });

type Rec = { id: string; path: string; updatedAt: string; createdAt: string; body: string; fields: Record<string, unknown>; types: string[]; tags: string[] };
const HERE = "kitchen";
let recs: Map<string, Rec>;
let n = 0;
const stamp = () => `2026-12-04T10:${String(Math.floor(++n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}.000Z`;
const conflict = () => Object.assign(new Error("conflict: edited elsewhere"), { status: 409 });
const byId = (id: string) => [...recs.values()].find((r) => r.id === id);
const inFolders = (path: string) => path.startsWith("Inbox/") || path === "Settings/Capture";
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
  // the folder-scoped client: only Inbox/ and Settings/Capture, and no types but what it opens (none)
  queryRecords: vi.fn(async (q: { pathPrefix?: string; limit?: number }) => {
    if (!q.pathPrefix || !inFolders(q.pathPrefix)) throw Object.assign(new Error("out of scope"), { status: 403 });
    return [...recs.values()].filter((r) => r.path.startsWith(q.pathPrefix!)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, q.limit ?? 50).map(out);
  }),
  getRecord: vi.fn(async (ref: string) => { const r = recs.get(ref) ?? byId(ref); return r && inFolders(r.path) ? out(r) : null; }),
  createRecord: vi.fn(async (o: { path: string; body: string; fields?: Record<string, unknown>; types?: string[]; tags?: string[] }) => {
    if (!inFolders(o.path)) throw Object.assign(new Error("out of scope"), { status: 403 });
    if (o.types?.length || o.tags?.length) throw Object.assign(new Error("its card names no such type"), { status: 403 });
    return out(make(o));
  }),
  updateRecord: vi.fn(async (id: string, c: { if_updated_at?: string; body?: string; fields?: Record<string, unknown> }) => {
    const r = byId(id);
    if (!r || !inFolders(r.path)) throw Object.assign(new Error("out of scope"), { status: 403 });
    return out(change(id, c));
  }),
  attach: vi.fn(async (id: string) => { const r = byId(id); if (!r || !r.path.startsWith("Inbox/")) throw Object.assign(new Error("it may attach files only to notes it may change"), { status: 403 }); return {}; }),
};
const vaults = {
  list: vi.fn(async () => [{ key: "letters", name: "letters", home: false, mine: true, level: "write" }, { key: HERE, name: HERE, home: true, mine: true, level: "write", here: true }]),
  types: vi.fn(async () => [{ name: "recipe", kind: "type", count: 3, description: null, fields: {} }]),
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
  ...KitParts, ...KitScreen, ...KitData, ...KitFigures, ...KitSettings, Drawer, when,
  link: { open: vi.fn() },
  toast: (text: string, opts?: { error?: boolean }) => { toasts.push({ text, error: !!opts?.error }); },
  ready: vi.fn(async () => ({})),
  onBack: vi.fn(() => () => {}),
  vault, vaults,
};
(globalThis as unknown as { parachute: unknown }).parachute = { saved, vault, vaults, voice };

const compiled = await transpile(readFileSync(join(process.cwd(), "applets", "capture.tsx"), "utf8"), "tsx");
if (!compiled.ok) throw new Error(`applets/capture.tsx failed to compile: ${compiled.error}`);
const loaded: Record<string, unknown> = {};
new Function("require", "exports", compiled.js)((id: string) => (id === "react" ? React : id === "react/jsx-runtime" ? JSXRuntime : id === "parachute" ? kit : (() => { throw new Error(id); })()), loaded);
const Capture = loaded.default as React.ComponentType;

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
  it("saves to Inbox/<first words>, as ever, and writes no settings record", async () => {
    render(<Capture />);
    await settle();
    await capture("Ask about rye flour");
    expect(paths()).toEqual(["Inbox/Ask about rye flour"]);
    expect(vault.createRecord).toHaveBeenCalledWith({ path: "Inbox/Ask about rye flour", body: "Ask about rye flour" });
    expect(vaults.create).not.toHaveBeenCalled();
    expect(recs.get("Inbox/Ask about rye flour")!.types).toEqual([]);
  });

  it("a voice note lands in Inbox/ named Voice note and when, and stays there", async () => {
    render(<Capture />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Say it: record a voice note" }));
    await waitFor(() => expect(paths()).toEqual([expect.stringMatching(/^Inbox\/Voice note 2026-12-04/)]));
    await waitFor(() => expect(toasts.some((t) => /Saved 12 s of voice/.test(t.text))).toBe(true));
    expect(vaults.move).not.toHaveBeenCalled();
  });
});

describe("Capture in the moment", () => {
  it("a chip makes this one capture a task; the next is a plain note again", async () => {
    render(<Capture />);
    await settle();
    const chips = await screen.findByRole("group", { name: "Make it a" });
    fireEvent.click(within(chips).getByRole("button", { name: "Task" }));
    await capture("Call the plumber");
    expect(recs.get("Inbox/Call the plumber")!.types).toEqual(["task"]);
    expect(within(chips).getByRole("button", { name: "Note" })).toHaveProperty("ariaPressed", "true");
    await capture("Just a thought");
    expect(recs.get("Inbox/Just a thought")!.types).toEqual([]);
  });

  it("Put it in… sends this one capture to the folder chosen", async () => {
    render(<Capture />);
    await settle();
    fireEvent.click(await screen.findByRole("button", { name: "Put it in…" }));
    fireEvent.click(await screen.findByRole("button", { name: "Ideas" }));
    await capture("A shed on the roof");
    expect(paths()).toEqual(["Ideas/A shed on the roof"]);
    await capture("Back to the inbox");
    expect(paths()).toEqual(["Ideas/A shed on the roof", "Inbox/Back to the inbox"]);
  });
});

describe("Capture's settings", () => {
  it("are saved in Settings/Capture (choices in fields, what they mean in the body), read again on the next open, and followed", async () => {
    const first = render(<Capture />);
    await settle();
    fireEvent.click(await screen.findByRole("button", { name: "Capture settings" }));
    fireEvent.change(await screen.findByLabelText("Captures land in"), { target: { value: "Ideas" } });
    const chips = screen.getByRole("region", { name: "Chips under the box" });
    expect(within(chips).getByRole("button", { name: "Book" })).toHaveProperty("ariaPressed", "true");
    fireEvent.click(within(chips).getByRole("button", { name: "Book" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Every capture is a" })).getByRole("button", { name: "Task" }));
    fireEvent.change(screen.getByLabelText("Every capture gets the tag"), { target: { value: "captured" } });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(recs.get("Settings/Capture")).toBeTruthy());
    const s = recs.get("Settings/Capture")!;
    expect(s.fields).toMatchObject({ folder: "Ideas/", chips: ["task"], type: "task", tag: "captured" });
    expect(s.body).toMatch(/Ideas\//);
    expect(s.body).toMatch(/task/i);
    // nothing of it kept on this device
    expect(saved.set.mock.calls.filter(([k]) => k !== "draft")).toEqual([]);
    first.unmount();

    render(<Capture />);
    await settle();
    await screen.findByText(/Captures land in Ideas\/, as a task, tagged captured/);
    expect(screen.queryByRole("button", { name: "Book" })).toBeNull();
    expect(within(screen.getByRole("group", { name: "Make it a" })).getByRole("button", { name: "Task" })).toHaveProperty("ariaPressed", "true");
    await capture("Sketch the shed");
    expect(recs.get("Ideas/Sketch the shed")).toMatchObject({ types: ["task"], tags: ["captured"] });
  });

  it("a voice note follows them: typed, tagged and moved to the folder captures land in", async () => {
    make({ path: "Settings/Capture", body: "", fields: { folder: "Ideas/", chips: ["task"], put: true, type: "task", tag: "captured" } });
    render(<Capture />);
    await settle();
    await screen.findByText(/Captures land in Ideas\//);
    // (once the vault it works in is known)
    await screen.findByRole("button", { name: "Capture settings" });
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
    await screen.findByText("Captures land in Ideas/.");
    await capture("From a hand edit");
    expect(recs.get("Ideas/From a hand edit")).toMatchObject({ types: [], tags: [] });
    expect(screen.queryByRole("button", { name: "Not a type!" })).toBeNull();
    cleanup();
    recs.set("Settings/Capture", { ...recs.get("Settings/Capture")!, fields: { folder: "Settings/", chips: [], put: false, type: "", tag: "" } });
    render(<Capture />);
    await settle();
    await screen.findByRole("button", { name: "Capture settings" });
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
    fireEvent.click(await screen.findByText("rye"));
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
    fireEvent.click(await screen.findByText("The Overstory"));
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
  it("works only in its own: with no vault marked here, it stays with Inbox/, no chips, no settings screen", async () => {
    vaults.list.mockResolvedValueOnce([{ key: "letters", name: "letters", home: false, mine: true, level: "write" }] as never);
    render(<Capture />);
    await settle();
    await waitFor(() => expect(vaults.list).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("group", { name: "Make it a" })).toBeNull();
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
    fireEvent.click(await screen.findByText("Standup"));
    const sheet = await screen.findByRole("dialog");
    fireEvent.click(within(sheet).getByRole("button", { name: "Make it a…" }));
    fireEvent.click(within(sheet).getByRole("button", { name: "Book" }));
    await waitFor(() => expect(recs.get("Inbox/Standup")!.types.sort()).toEqual(["book", "meeting"]));
    expect(vaults.update).toHaveBeenCalledWith(HERE, r.id, expect.objectContaining({ types: { add: ["book"], remove: ["task"] } }));
  });
  it("Settings/ is no folder for captures (its settings note lives there)", async () => {
    render(<Capture />);
    await settle();
    fireEvent.click(await screen.findByRole("button", { name: "Put it in…" }));
    fireEvent.change(screen.getByLabelText("Another folder"), { target: { value: "Settings" } });
    fireEvent.click(screen.getByRole("button", { name: "Use" }));
    await waitFor(() => expect(toasts.some((t) => t.error && /isn't a folder/.test(t.text))).toBe(true));
    await capture("Capture");
    expect(paths()).toEqual(["Inbox/Capture"]);
  });
});

describe("Capture on an app without vaults (older, or none given)", () => {
  it("still saves to Inbox/, with no chips and no settings to break", async () => {
    const was = kit.vaults;
    kit.vaults = undefined;
    try {
      render(<Capture />);
      await settle();
      expect(screen.queryByRole("group", { name: "Make it a" })).toBeNull();
      await capture("Plain as before");
      expect(paths()).toEqual(["Inbox/Plain as before"]);
    } finally { kit.vaults = was; }
  });
});
void act;
