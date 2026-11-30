// Component tests for Vault's folder grouping of plain (untyped) notes (applets/vault.tsx, T-476).
// Loads applets/vault.tsx through the app's sucrase transpiler (`transpile`), matching the sealed frame's loader.
// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import React from "react";
import * as JSXRuntime from "react/jsx-runtime";
import { act, cleanup, configure, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { transpile } from "./code";
import * as KitParts from "../kit/parts";
import * as KitScreen from "../kit/screen";
import * as KitData from "../kit/parts-data";
import { when } from "../kit/when";

configure({ asyncUtilTimeout: 5000 });

type MockRec = {
  id: string;
  path: string;
  title: string;
  createdAt: string | null;
  updatedAt: string | null;
  types: string[];
  tags: string[];
  fields: Record<string, unknown>;
  preview?: string;
  body?: string;
  own?: boolean;
};

const savedStore = new Map<string, unknown>();
const toastCalls: { text: string; opts?: { error?: boolean } }[] = [];
const queryFn = vi.fn();
const getFn = vi.fn();
const createFn = vi.fn();
const updateFn = vi.fn();
const typesFn = vi.fn();

const now = Date.now();
const ago = (mins: number) => new Date(now - mins * 60_000).toISOString();

const SAMPLE_RECORDS: MockRec[] = [
  { id: "r-trellis", path: "Garden/Tomato trellis ideas", title: "Tomato trellis ideas", preview: "Cattle panel arch over the path.", body: "# Tomato trellis ideas\n\nCattle panel arch over the path.", types: [], tags: [], fields: {}, createdAt: ago(200), updatedAt: ago(5) },
  { id: "r-book", path: "Books/The Overstory", title: "The Overstory", preview: "Interlocking stories about trees.", body: "Interlocking stories about trees.", types: ["book"], tags: [], fields: { author: "Richard Powers" }, createdAt: ago(300), updatedAt: ago(10) },
  { id: "r-wifi", path: "Wifi password", title: "Wifi password", preview: "Network: CedarHouse5G", body: "Network: CedarHouse5G", types: [], tags: [], fields: {}, createdAt: ago(400), updatedAt: ago(15) },
  { id: "r-paint", path: "House/Paint colours", title: "Paint colours", preview: "Kitchen: Slipper Satin.", body: "Kitchen: Slipper Satin.", types: [], tags: ["home"], fields: {}, createdAt: ago(500), updatedAt: ago(20) },
  { id: "r-bedroom", path: "House/Upstairs/Bedroom paint", title: "Bedroom paint", preview: "North wall: Pigeon.", body: "North wall: Pigeon.", types: [], tags: [], fields: {}, createdAt: ago(600), updatedAt: ago(30) },
  { id: "r-compost", path: "Garden/Compost log", title: "Compost log", preview: "Turned the pile on Sunday.", body: "Turned the pile on Sunday.", types: [], tags: [], fields: {}, createdAt: ago(700), updatedAt: ago(40) },
  { id: "r-bees", path: "Notes/3f9a2c41d07be6a1b2c3", title: "Bee course notes", preview: "Smoke first.", body: "Bee course notes\n\nSmoke first.", types: [], tags: [], fields: {}, createdAt: ago(700), updatedAt: ago(45) },
  { id: "r-welcome", path: "Welcome", title: "Welcome", preview: "Plain note outside any folder.", body: "Plain note outside any folder.", types: [], tags: [], fields: {}, createdAt: ago(800), updatedAt: ago(50) },
  { id: "r-task", path: "Tasks/Order seedlings", title: "Order seedlings", preview: "Sungold tomatoes.", body: "Sungold tomatoes.", types: ["task"], tags: [], fields: { status: "open" }, createdAt: ago(900), updatedAt: ago(60) },
];

const parachuteKit = {
  ...KitParts,
  ...KitScreen,
  ...KitData,
  when,
  Note: ({ body }: { body: string }) => <div data-testid="note-body">{body}</div>,
  link: { parse: () => null, follow: vi.fn() },
  app: { open: vi.fn(), copy: vi.fn() },
  toast: (text: string, opts?: { error?: boolean }) => { toastCalls.push({ text, opts }); },
  ready: vi.fn(async () => ({ launch: null })),
  onLaunch: () => () => {},
  onShown: () => () => {},
  onFresh: () => () => {},
  vaults: {
    list: vi.fn(async () => [{ key: "home", name: "home", host: "127.0.0.1", mine: true, home: true, level: "write" as const }]),
    query: (...a: unknown[]) => queryFn(...a),
    get: (...a: unknown[]) => getFn(...a),
    create: (...a: unknown[]) => createFn(...a),
    update: (...a: unknown[]) => updateFn(...a),
    types: (...a: unknown[]) => typesFn(...a),
    history: vi.fn(async () => []),
    applets: vi.fn(async () => []),
    watch: () => () => {},
  },
};

(globalThis as unknown as { parachute: { saved: { get(k: string): unknown; set(k: string, v: unknown): void } } }).parachute = {
  saved: {
    get: (k: string) => savedStore.get(k),
    set: (k: string, v: unknown) => {
      if (v === null || v === undefined) savedStore.delete(k);
      else savedStore.set(k, v);
    },
  },
};

const vaultSrc = readFileSync(join(process.cwd(), "applets", "vault.tsx"), "utf8");
const compiled = await transpile(vaultSrc, "tsx");
if (!compiled.ok) throw new Error(`applets/vault.tsx failed to compile: ${compiled.error}`);
const vaultExports: Record<string, unknown> = {};
const req = (id: string) => {
  if (id === "react") return React;
  if (id === "react/jsx-runtime") return JSXRuntime;
  if (id === "parachute") return parachuteKit;
  throw new Error(`unexpected import in applets/vault.tsx: ${id}`);
};
new Function("require", "exports", compiled.js)(req, vaultExports);
if (!vaultExports.default) throw new Error("applets/vault.tsx did not export default");
const Vault = vaultExports.default as React.ComponentType;

describe("Vault notes view: plain notes grouped by top folder", () => {
  beforeEach(() => {
    savedStore.clear();
    toastCalls.length = 0;
    queryFn.mockReset().mockImplementation(async (_vault: string, q: { search?: string }) => {
      if (q?.search) {
        const s = q.search.toLowerCase();
        return {
          records: SAMPLE_RECORDS.filter((r) => `${r.title} ${r.preview ?? ""}`.toLowerCase().includes(s)),
          more: false,
        };
      }
      return { records: SAMPLE_RECORDS, more: false };
    });
    getFn.mockReset().mockImplementation(async (_vault: string, id: string) => {
      return SAMPLE_RECORDS.find((r) => r.id === id) ?? SAMPLE_RECORDS[0];
    });
    typesFn.mockReset().mockResolvedValue([
      { name: "book", kind: "type", count: 1, description: null, fields: { author: { type: "string" } } },
      { name: "task", kind: "type", count: 1, description: null, fields: { status: { type: "string" } } },
    ]);
  });

  afterEach(() => {
    cleanup();
  });

  it("renders untyped loose notes first, then collapsible top-folder sections with counts, leaving typed records ungrouped by folder", async () => {
    render(<Vault />);
    const region = await screen.findByRole("region", { name: "Notes" });

    // Collapsible folder sections exist for Garden and House only (not Books or Tasks, which are typed)
    const folders = [...region.querySelectorAll<HTMLDetailsElement>("details.folder")];
    expect(folders.map((d) => d.dataset.folder)).toEqual(["Garden", "House"]);
    expect(folders.every((d) => d.open)).toBe(true);

    // Folder headers show names and counts
    expect(folders[0].querySelector("summary")?.textContent).toContain("Garden");
    expect(folders[0].querySelector("summary")?.textContent).toContain("2");
    expect(folders[1].querySelector("summary")?.textContent).toContain("House");
    expect(folders[1].querySelector("summary")?.textContent).toContain("2");

    // Nested path House/Upstairs/Bedroom paint is grouped under top folder House
    const houseTitles = [...folders[1].querySelectorAll(".pa-row-title")].map((el) => el.textContent);
    expect(houseTitles).toEqual(["Paint colours", "Bedroom paint"]);

    // Loose untyped notes appear before the first folder
    const ordered = [...region.querySelectorAll(".pa-row-title, details.folder > summary .folder-name")].map((el) => el.textContent);
    // (a note written with New note, in Notes/<id>, is one of them: no "Notes" folder)
    expect(ordered.slice(0, 4)).toEqual(["Wifi password", "Bee course notes", "Welcome", "Garden"]);

    // Typed records are still present in Notes, outside folder sections
    const folderText = folders.map((d) => d.textContent ?? "").join("\n");
    expect(folderText).not.toContain("The Overstory");
    expect(folderText).not.toContain("Order seedlings");
    expect(region.textContent).toContain("The Overstory");
    expect(region.textContent).toContain("Order seedlings");
  });

  it("collapses and re-expands a folder section and remembers collapsed state in useSaved", async () => {
    const view = render(<Vault />);
    const region = await screen.findByRole("region", { name: "Notes" });
    const house = region.querySelector<HTMLDetailsElement>('details.folder[data-folder="House"]')!;
    expect(house.open).toBe(true);

    // Collapse House
    await act(async () => {
      house.open = false;
      fireEvent(house, new Event("toggle"));
    });
    expect(savedStore.get("closed:home")).toEqual(["House"]);

    // Unmount and remount: House stays collapsed
    view.unmount();
    render(<Vault />);
    const regionAgain = await screen.findByRole("region", { name: "Notes" });
    const houseAgain = regionAgain.querySelector<HTMLDetailsElement>('details.folder[data-folder="House"]')!;
    expect(houseAgain.open).toBe(false);

    // Re-expand House
    await act(async () => {
      houseAgain.open = true;
      fireEvent(houseAgain, new Event("toggle"));
    });
    expect(savedStore.get("closed:home")).toBeUndefined();
  });

  it("keeps search flat across folders even when a folder is collapsed", async () => {
    savedStore.set("closed:home", ["House"]);
    render(<Vault />);
    await screen.findByRole("region", { name: "Notes" });

    const search = screen.getByRole("searchbox", { name: "Search home" });
    fireEvent.change(search, { target: { value: "Pigeon" } });

    await waitFor(() => {
      const found = screen.getByRole("region", { name: "Found" });
      expect(found.textContent).toContain("Bedroom paint");
    });
  });

  it("leaves a vault with only typed records in its unchanged date-grouped view", async () => {
    queryFn.mockImplementation(async () => ({
      records: SAMPLE_RECORDS.filter((r) => r.types.length > 0),
      more: false,
    }));
    render(<Vault />);
    const region = await screen.findByRole("region", { name: "Notes" });
    expect(region.querySelectorAll("details.folder")).toHaveLength(0);
    expect(region.textContent).toMatch(/Today|Yesterday/);
    expect(region.textContent).toContain("The Overstory");
    expect(region.textContent).toContain("Order seedlings");
  });

  it("keeps Older notes reachable even when every folder section is collapsed", async () => {
    savedStore.set("closed:home", ["Garden", "House"]);
    const pageOf30 = Array.from({ length: 30 }, (_, i) => ({
      id: `r-page-${i}`,
      path: `${i % 2 === 0 ? "Garden" : "House"}/Note ${i}`,
      title: `Note ${i}`,
      preview: `Preview ${i}`,
      types: [],
      tags: [],
      fields: {},
      createdAt: ago(100 + i),
      updatedAt: ago(10 + i),
    }));
    queryFn.mockImplementation(async () => ({ records: pageOf30, more: true }));
    render(<Vault />);
    const region = await screen.findByRole("region", { name: "Notes" });
    const folders = [...region.querySelectorAll<HTMLDetailsElement>("details.folder")];
    expect(folders.every((d) => !d.open)).toBe(true);
    const olderBtn = screen.getByRole("button", { name: "Older notes" });
    expect(olderBtn).toBeTruthy();
    expect(olderBtn.closest("details")).toBeNull();
  });
});
