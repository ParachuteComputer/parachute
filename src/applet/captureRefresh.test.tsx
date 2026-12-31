// @vitest-environment jsdom
// Point 4: Capture's recent list updates by itself when a note is added/removed from elsewhere (live watch),
// plus supports the same desktop/keyboard/pull refresh.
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

configure({ asyncUtilTimeout: 8000 });

type Rec = { id: string; path: string; updatedAt: string; createdAt: string; body: string; fields: Record<string, unknown>; types: string[]; tags: string[] };
const HERE = "kitchen";
let recs = new Map<string, Rec>();
let seq = 0;
const stamp = () => `2026-12-31T10:${String(Math.floor(++seq / 60)).padStart(2, "0")}:${String(seq % 60).padStart(2, "0")}.000Z`;
function make(o: { path: string; body: string; fields?: Record<string, unknown>; types?: string[]; tags?: string[] }): Rec {
  const at = stamp();
  const r: Rec = { id: `r${seq}`, path: o.path, body: o.body, updatedAt: at, createdAt: at, fields: o.fields ?? {}, types: o.types ?? [], tags: o.tags ?? [] };
  recs.set(r.path, r);
  return r;
}

type WatchCb = (e: { upsert?: Rec; remove?: string }) => void;
const vaultsWatchers: { vault: string; type: string | null; cb: WatchCb; stopped: boolean }[] = [];
const vaultWatchers: { prefix: string; cb: WatchCb; stopped: boolean }[] = [];

const vault = {
  queryRecords: vi.fn(async (q: { pathPrefix?: string; limit?: number }) =>
    [...recs.values()]
      .filter((r) => !q.pathPrefix || r.path.startsWith(q.pathPrefix))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, q.limit ?? 50)
      .map((r) => ({ ...r })),
  ),
  getRecord: vi.fn(async (ref: string) => { const r = recs.get(ref); return r ? { ...r } : null; }),
  createRecord: vi.fn(async (o: { path: string; body: string }) => ({ ...make(o) })),
  updateRecord: vi.fn(async () => ({})),
  vaultInfo: vi.fn(async () => ({ name: HERE })),
  attachments: vi.fn(async () => []),
  queued: vi.fn(async () => [] as Queued[]),
  watch: vi.fn((prefix: string, cb: WatchCb) => {
    const w = { prefix, cb, stopped: false };
    vaultWatchers.push(w);
    return () => { w.stopped = true; };
  }),
};

const vaults = {
  list: vi.fn(async () => [{ key: HERE, name: HERE, home: true, mine: true, level: "write", here: true }]),
  types: vi.fn(async () => []),
  folders: vi.fn(async () => []),
  query: vi.fn(async (_key: string, q: { path?: string; limit?: number }) => ({
    records: [...recs.values()]
      .filter((r) => !q.path || r.path.startsWith(q.path))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, q.limit ?? 50)
      .map((r) => ({ ...r })),
    more: false,
  })),
  get: vi.fn(async (_key: string, id: string) => [...recs.values()].find((r) => r.id === id)!),
  create: vi.fn(async (_key: string, o: { path: string; body: string }) => ({ ...make(o) })),
  update: vi.fn(async () => ({})),
  move: vi.fn(async () => ({})),
  watch: vi.fn((vaultKey: string, type: string | null, cb: WatchCb) => {
    const w = { vault: vaultKey, type, cb, stopped: false };
    vaultsWatchers.push(w);
    return () => { w.stopped = true; };
  }),
};

const keptHere = new Map<string, unknown>();
const saved = { get: (k: string) => keptHere.get(k), set: vi.fn((k: string, v: unknown) => { if (v === null) keptHere.delete(k); else keptHere.set(k, v); }) };
const onQueued = () => () => {};
const kit: Record<string, unknown> = {
  ...KitParts, ...KitScreen, ...KitData, ...KitFigures, ...KitIcons, ...KitV2, ...KitSettings, ...KitNote, Drawer, when, useQueued, onQueued,
  app: { pick: vi.fn(async () => []) },
  link: { open: vi.fn(async () => true) },
  toast: vi.fn(),
  ready: vi.fn(async () => ({})),
  onBack: vi.fn(() => () => {}),
  onLaunch: vi.fn(() => () => {}),
  onOpen: vi.fn(() => () => {}),
  vault,
  vaults,
};
(globalThis as unknown as { parachute: unknown }).parachute = { saved, vault, vaults, onQueued };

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

describe("Capture live watch and refresh", () => {
  beforeEach(() => {
    recs = new Map();
    keptHere.clear();
    vaultsWatchers.length = 0;
    vaultWatchers.length = 0;
    seq = 0;
    vi.clearAllMocks();
  });
  afterEach(() => { cleanup(); });

  it("shows what an AI adds to Inbox/, and drops what is removed, by itself", async () => {
    const first = make({ path: "Inbox/Initial thought", body: "Initial thought" });
    render(<Capture />);
    expect((await screen.findByRole("region", { name: "Captured" })).textContent).toContain("Initial thought");
    await waitFor(() => expect(vaultWatchers.filter((w) => !w.stopped).map((w) => w.prefix)).toEqual(["Inbox/"]));
    // (one watch, on the folder alone: never the whole vault for it)
    expect(vaultsWatchers).toHaveLength(0);
    const tell: WatchCb = (e) => vaultWatchers.find((w) => !w.stopped)!.cb(e);

    const added = make({ path: "Inbox/AI added idea", body: "AI added idea from outside" });
    act(() => { tell({ upsert: added }); });
    await waitFor(() => expect(screen.getByRole("region", { name: "Captured" }).textContent).toContain("AI added idea"));

    recs.delete(first.path);
    act(() => { tell({ remove: first.id }); });
    await waitFor(() => expect(screen.getByRole("region", { name: "Captured" }).textContent).not.toContain("Initial thought"));

    // what it shows already asks for nothing
    const reads = vault.queryRecords.mock.calls.length;
    act(() => { tell({ upsert: added }); });
    await act(async () => { await new Promise((r) => setTimeout(r, 400)); });
    expect(vault.queryRecords.mock.calls.length).toBe(reads);
  });

  it("watches a mode's own folder through the vault, and only what is in it is read for", async () => {
    make({ path: "Parachute/Settings/Capture", body: "", fields: { defaultMode: "ideas", modes: ["inbox | Inbox | Inbox/", "ideas | Ideas | Ideas/"] } });
    make({ path: "Ideas/One", body: "One" });
    render(<Capture />);
    await waitFor(() => expect(screen.getByRole("region", { name: "Ideas" }).textContent).toContain("One"));
    await waitFor(() => expect(vaultsWatchers.filter((w) => !w.stopped).map((w) => w.vault)).toEqual([HERE]));
    const tell: WatchCb = (e) => vaultsWatchers.find((w) => !w.stopped)!.cb(e);
    const reads = vaults.query.mock.calls.length;
    act(() => { tell({ upsert: make({ path: "Elsewhere/Two", body: "Two" }) }); });
    await act(async () => { await new Promise((r) => setTimeout(r, 400)); });
    expect(vaults.query.mock.calls.length).toBe(reads);
    act(() => { tell({ upsert: make({ path: "Ideas/Three", body: "Three" }) }); });
    await waitFor(() => expect(screen.getByRole("region", { name: "Ideas" }).textContent).toContain("Three"));
  });

  it("a read of one folder that lands after the mode was changed isn't shown under it", async () => {
    make({ path: "Parachute/Settings/Capture", body: "", fields: { defaultMode: "inbox", modes: ["inbox | Inbox | Inbox/", "ideas | Ideas | Ideas/"] } });
    make({ path: "Inbox/Loose", body: "Loose" });
    make({ path: "Ideas/Mine", body: "Mine" });
    render(<Capture />);
    await waitFor(() => expect(screen.getByRole("region", { name: "Captured" }).textContent).toContain("Loose"));
    let land!: () => void;
    vault.queryRecords.mockImplementationOnce(() => new Promise((r) => { land = () => r([...recs.values()].filter((x) => x.path.startsWith("Inbox/"))); }));
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    fireEvent.click(screen.getByRole("button", { name: /Capture mode: Inbox/ }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Capture mode" })).getByRole("button", { name: /Ideas/ }));
    await waitFor(() => expect(screen.getByRole("region", { name: "Ideas" }).textContent).toContain("Mine"));
    await act(async () => { land(); });
    expect(screen.getByRole("region", { name: "Ideas" }).textContent).toContain("Mine");
    expect(screen.getByRole("region", { name: "Ideas" }).textContent).not.toContain("Loose");
  });

  it("refreshes Capture's list via the Page Refresh button and R key (ignoring R while typing in the composer)", async () => {
    make({ path: "Inbox/Before refresh", body: "Before refresh" });
    render(<Capture />);
    await screen.findByRole("region", { name: "Captured" });

    // Typing 'r' in composer must NOT trigger refresh
    const callsBefore = vault.queryRecords.mock.calls.length;
    const composer = screen.getByLabelText("Write it down");
    fireEvent.keyDown(composer, { key: "r" });
    expect(vault.queryRecords.mock.calls.length).toBe(callsBefore);

    // Add note silently (without watch event) and press Refresh button
    make({ path: "Inbox/After button refresh", body: "After button refresh" });
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(screen.getByRole("region", { name: "Captured" }).textContent).toContain("After button refresh"));

    // Add another note silently and press R outside composer
    make({ path: "Inbox/After R key refresh", body: "After R key refresh" });
    fireEvent.keyDown(document.body, { key: "r" });
    await waitFor(() => expect(screen.getByRole("region", { name: "Captured" }).textContent).toContain("After R key refresh"));
  });
});
