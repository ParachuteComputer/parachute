// Component tests for Vault's folder grouping of plain (untyped) notes (applets/vault.tsx, T-476).
// Loads applets/vault.tsx and its files (applets/vault/) through the app's sucrase transpiler (`transpile`), matching the sealed frame's loader.
// @vitest-environment jsdom
import React from "react";
import * as JSXRuntime from "react/jsx-runtime";
import { cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadFolderApplet } from "./folderApplet.testlib";
import * as KitParts from "../kit/parts";
import * as KitScreen from "../kit/screen";
import * as KitData from "../kit/parts-data";
import * as KitIcons from "../kit/icons";
import * as KitV2 from "../kit/parts-v2";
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
const foldersFn = vi.fn();
const watchers: ((e: { remove?: string }) => void)[] = [];

const now = Date.now();
const ago = (mins: number) => new Date(now - mins * 60_000).toISOString();

// made-up vault: 120 notes, newest first. Every "Archive" note is older than the first pages of the whole list.
const rec = (id: string, path: string, mins: number, extra: Partial<MockRec> = {}): MockRec => ({ id, path, title: path.split("/").pop()!, preview: `About ${path}`, body: `About ${path}`, types: [], tags: [], fields: {}, createdAt: ago(mins + 5), updatedAt: ago(mins), ...extra });
const SAMPLE_RECORDS: MockRec[] = [
  rec("r-wifi", "Wifi password", 5),
  rec("r-book", "Books/The Overstory", 8, { types: ["book"], fields: { author: "Richard Powers" } }),
  rec("r-trellis", "Garden/Tomato trellis ideas", 10),
  rec("r-bees", "Notes/3f9a2c41d07be6a1b2c3", 12, { title: "Bee course notes" }),
  rec("r-plan", "Notes/Plan", 14),
  rec("r-paint", "House/Paint colours", 16),
  rec("r-house-book", "House/Manual", 18, { types: ["book"] }),
  ...Array.from({ length: 100 }, (_, n) => rec(`r-n${n}`, `Garden/Row ${n}`, 20 + n)),
  ...Array.from({ length: 120 }, (_, n) => rec(`r-l${n}`, `Loose ${n}`, 200 + n)),
  rec("r-old-1", "Archive/Tax 2019", 5000),
  rec("r-old-2", "Archive/Warranty", 5100),
  rec("r-old-3", "Loose old thing", 5200),
];
const topOf = (path: string) => (path.includes("/") ? path.split("/")[0] : "");
const folderList = (records: MockRec[] = SAMPLE_RECORDS) => {
  const by = new Map<string, number>();
  for (const r of records) if (!r.types.length && topOf(r.path) && topOf(r.path) !== "Notes") by.set(topOf(r.path), (by.get(topOf(r.path)) ?? 0) + 1);
  return [...by].map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name));
};
/** the folders one step under a folder, named in full, as core groups them with a path prefix (parachute-core#194) */
const folderListUnder = (records: MockRec[], under: string) => {
  const by = new Map<string, number>();
  for (const r of records) {
    if (r.types.length || !r.path.toLowerCase().startsWith(under.toLowerCase())) continue;
    const rest = r.path.slice(under.length);
    if (rest.includes("/")) { const f = under + rest.split("/")[0]; by.set(f, (by.get(f) ?? 0) + 1); }
  }
  return [...by].map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name));
};
/** the hub's list: newest first, a page of `limit` after `offset`, folders left out or read by themselves */
const hubQuery = async (_v: string, q: { search?: string; path?: string; outside?: string[]; limit?: number; offset?: number }, records: MockRec[] = SAMPLE_RECORDS) => {
  let all = records.filter((r) => !q.path || r.path.toLowerCase().startsWith(q.path.toLowerCase()));
  all = all.filter((r) => !(q.outside ?? []).some((o) => r.path.toLowerCase().startsWith(o.toLowerCase())));
  if (q.search) all = all.filter((r) => `${r.title} ${r.preview ?? ""}`.toLowerCase().includes(q.search!.toLowerCase()));
  const page = all.slice(q.offset ?? 0, (q.offset ?? 0) + (q.limit ?? 50));
  return { records: page, more: (q.offset ?? 0) + page.length < all.length, read: page.length };
};

const parachuteKit = {
  ...KitParts,
  ...KitScreen,
  ...KitData,
  ...KitIcons,
  ...KitV2,
  when,
  Note: ({ body }: { body: string }) => <div data-testid="note-body">{body}</div>,
  link: { parse: () => null, follow: vi.fn() },
  app: { open: vi.fn(), copy: vi.fn() },
  toast: (text: string, opts?: { error?: boolean }) => { toastCalls.push({ text, opts }); },
  ready: vi.fn(async () => ({ launch: null })),
  onLaunch: () => () => {},
  onShown: () => () => {},
  onFresh: () => () => {}, onBack: () => () => {},
  vaults: {
    list: vi.fn(async () => [{ key: "home", name: "home", host: "127.0.0.1", mine: true, home: true, level: "write" as const }]),
    query: (...a: unknown[]) => queryFn(...a),
    get: (...a: unknown[]) => getFn(...a),
    create: (...a: unknown[]) => createFn(...a),
    update: (...a: unknown[]) => updateFn(...a),
    types: (...a: unknown[]) => typesFn(...a),
    folders: (...a: unknown[]) => foldersFn(...a),
    history: vi.fn(async () => []),
    applets: vi.fn(async () => []),
    watch: (_k: string, _t: unknown, cb: (e: { remove?: string }) => void) => { watchers.push(cb); return () => {}; },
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

const vaultExports = await loadFolderApplet("vault", (id) => {
  if (id === "react") return React;
  if (id === "react/jsx-runtime") return JSXRuntime;
  if (id === "parachute") return parachuteKit;
  throw new Error(`unexpected import in applets/vault: ${id}`);
});
if (!vaultExports.default) throw new Error("applets/vault.tsx did not export default");
const Vault = vaultExports.default as React.ComponentType;

const names = (el: Element) => [...el.querySelectorAll(".pa-row")].map((r) => r.textContent ?? "");
const section = async () => screen.findByRole("region", { name: "Notes" });
const folder = (region: HTMLElement, name: string) => region.querySelector<HTMLDetailsElement>(`details.folder[data-folder="${name}"]`)!;
const openFolder = (d: HTMLDetailsElement) => { d.open = true; fireEvent(d, new Event("toggle")); };

describe("Vault notes view: folders come from the vault, each read when it opens", () => {
  beforeEach(() => {
    savedStore.clear();
    toastCalls.length = 0;
    watchers.length = 0;
    queryFn.mockReset().mockImplementation(hubQuery);
    foldersFn.mockReset().mockImplementation(async () => folderList());
    getFn.mockReset().mockImplementation(async (_v: string, id: string) => SAMPLE_RECORDS.find((r) => r.id === id) ?? SAMPLE_RECORDS[0]);
    typesFn.mockReset().mockResolvedValue([{ name: "book", kind: "type", count: 2, description: null, fields: { author: { type: "string" } } }]);
  });
  afterEach(() => { cleanup(); });

  it("lists every folder, also one whose notes are all older than the list's first pages, folded and with its count", async () => {
    render(<Vault />);
    const region = await section();
    const dets = [...region.querySelectorAll<HTMLDetailsElement>("details.folder")];
    expect(dets.map((d) => d.dataset.folder)).toEqual(["Archive", "Garden", "House"]);
    expect(dets.every((d) => !d.open)).toBe(true);
    expect(dets.map((d) => d.querySelector(".folder-count")?.textContent)).toEqual(["2", "101", "1"]);
    // nothing of a folder is read until it opens
    expect(queryFn.mock.calls.every(([, q]) => !q.path)).toBe(true);
  });

  it("an import's folder opens to the folders in it, then its own notes; a folder that is all its parent holds is shown open (T-476 demo snag 6)", async () => {
    const imported = [...SAMPLE_RECORDS,
      rec("n-k", "Notion/Wren's notes/Meetings/2026-10-07 Creek Sensors kickoff", 30),
      rec("n-b", "Notion/Wren's notes/Meetings/2026-10-21 Bench test", 31),
      rec("n-i", "Notion/Wren's notes/Ideas/Garden bot", 32),
      rec("n-h", "Notion/Wren's notes/Home", 33),
      rec("n-p", "Notion/Wren's notes/People/Dee Alvarado", 34, { types: ["person"] }),
    ];
    queryFn.mockReset().mockImplementation((v: string, q: never) => hubQuery(v, q, imported));
    foldersFn.mockReset().mockImplementation(async (_v: string, under?: string) => (under ? folderListUnder(imported, under) : folderList(imported)));
    render(<Vault />);
    const region = await section();
    expect(folder(region, "Notion").querySelector(".folder-count")?.textContent).toBe("4");
    openFolder(folder(region, "Notion"));
    // Notion holds one folder and nothing else: it is shown open, and in it the folders the export had, then its page
    await waitFor(() => expect(folder(region, "Notion/Wren's notes/Meetings")).toBeTruthy());
    const wren = folder(region, "Notion/Wren's notes");
    expect(wren.open).toBe(true);
    expect(wren.querySelector(".folder-name")?.textContent).toBe("Wren's notes");
    expect([...wren.querySelectorAll<HTMLDetailsElement>(":scope > .folders-in > details.folder")].map((d) => [d.querySelector(".folder-name")?.textContent, d.querySelector(".folder-count")?.textContent]))
      .toEqual([["Ideas", "1"], ["Meetings", "2"]]);
    await waitFor(() => expect(names(wren).join("|")).toContain("Home"));
    // its own notes are its own: the Meetings aren't listed loose beside their folder
    expect(names(wren).join("|")).not.toContain("kickoff");
    openFolder(folder(region, "Notion/Wren's notes/Meetings"));
    await waitFor(() => expect(names(folder(region, "Notion/Wren's notes/Meetings")).join("|")).toContain("Creek Sensors kickoff"));
  });

  it("More in a folder that holds folders keeps them drawn, and reads on outside them (T-476 demo snag 6, review)", async () => {
    const nested = [...SAMPLE_RECORDS, rec("g-north", "Garden/Beds/North bed", 25)];
    queryFn.mockReset().mockImplementation((v: string, q: never) => hubQuery(v, q, nested));
    foldersFn.mockReset().mockImplementation(async (_v: string, under?: string) => (under ? folderListUnder(nested, under) : folderList(nested)));
    render(<Vault />);
    const region = await section();
    openFolder(folder(region, "Garden"));
    await waitFor(() => expect(names(folder(region, "Garden")).length).toBeGreaterThanOrEqual(30));
    expect(folder(region, "Garden/Beds")).toBeTruthy();
    const before = names(folder(region, "Garden")).length;
    fireEvent.click(within(folder(region, "Garden")).getAllByRole("button", { name: "More" }).at(-1)!);
    // while the next page is read, and after, the folder in it is still there
    expect(folder(region, "Garden/Beds")).toBeTruthy();
    await waitFor(() => expect(names(folder(region, "Garden")).length).toBeGreaterThan(before));
    expect(folder(region, "Garden/Beds")).toBeTruthy();
    const later = queryFn.mock.calls.filter(([, q]) => q.path === "Garden/" && q.offset > 0);
    expect(later.length).toBeGreaterThan(0);
    expect(later.every(([, q]) => (q.outside ?? []).includes("Garden/Beds/"))).toBe(true);
    // the folder's own notes never hold the inner folder's
    expect(names(folder(region, "Garden")).filter((n) => n.includes("North bed"))).toHaveLength(0);
  });

  it("a new start opens on the vault's notes, not the sub-screen it was left on (T-476 demo snag 10)", async () => {
    for (const left of [{ changes: true }, { tables: true }, { sharing: true }, { type: "book", tables: true }]) {
      savedStore.set("at", { vault: "home", type: null, record: null, ...left });
      const view = render(<Vault />);
      expect(await screen.findByRole("region", { name: "Notes" })).toBeTruthy();
      view.unmount();
    }
    // a note left open stays open
    savedStore.set("at", { vault: "home", type: null, record: "r-wifi", changes: true });
    render(<Vault />);
    await waitFor(() => expect(getFn).toHaveBeenCalledWith("home", "r-wifi"));
  });

  it("reads a folder's notes when it opens, in a page, with More under them for the rest", async () => {
    render(<Vault />);
    const region = await section();
    openFolder(folder(region, "Archive"));
    await waitFor(() => expect(names(folder(region, "Archive")).join("|")).toContain("Tax 2019"));
    expect(names(folder(region, "Archive")).length).toBe(2);
    openFolder(folder(region, "Garden"));
    await waitFor(() => expect(names(folder(region, "Garden")).length).toBeGreaterThanOrEqual(30));
    const before = names(folder(region, "Garden")).length;
    fireEvent.click(within(folder(region, "Garden")).getByRole("button", { name: "More" }));
    await waitFor(() => expect(names(folder(region, "Garden")).length).toBeGreaterThan(before));
    expect(queryFn.mock.calls.some(([, q]) => q.path === "Garden/" && q.offset > 0)).toBe(true);
  });

  it("keeps notes outside folders, and typed records, in the list under the folders; the folders' own notes are not read there", async () => {
    render(<Vault />);
    const region = await section();
    await waitFor(() => expect(region.textContent).toContain("Wifi password"));
    const stream = region.textContent ?? "";
    for (const w of ["Wifi password", "The Overstory", "Bee course notes", "Plan"]) expect(stream).toContain(w);
    expect(stream).not.toContain("Tomato trellis");
    expect(stream).not.toContain("Paint colours");
    // the list is asked to leave the folders out; Notes (where New note writes) is no folder
    // (Made by's read of who made the newest notes, across folders, is a shared vault's only: none in one's own alone, T-641)
    const makersRead = (q: { limit?: number; named?: boolean; offset?: number }) => q.named && q.limit === 100 && !q.offset;
    expect(queryFn.mock.calls.filter(([, q]) => makersRead(q))).toHaveLength(0);
    const asked = queryFn.mock.calls.map(([, q]) => q).find((q) => !q.path && !q.search && !makersRead(q));
    expect(asked.outside).toEqual(["Archive/", "Garden/", "House/"]);
    expect([...region.children].findIndex((c) => c.classList.contains("folder"))).toBeLessThan([...region.children].findIndex((c) => c.classList.contains("sect")));
  });

  it("Older notes reads the list under the folders, and what it brings lands above its own button, in no folder", async () => {
    render(<Vault />);
    const region = await section();
    await waitFor(() => expect(region.textContent).toContain("Wifi password"));
    const rows = () => region.querySelectorAll(":scope > .pa-list .pa-row").length;
    const had = rows();
    const folderRows = [...region.querySelectorAll("details.folder .pa-row")].length;
    fireEvent.click(screen.getByRole("button", { name: "Older notes" }));
    await waitFor(() => expect(rows()).toBeGreaterThan(had));
    expect(region.textContent).toContain("Loose 60");
    // the list's own reads never ask for a folder's notes, and no folder gained one
    expect(queryFn.mock.calls.filter(([, q]) => !q.path && !q.search && !(q.named && q.limit === 100)).every(([, q]) => q.outside.length === 3)).toBe(true);
    expect([...region.querySelectorAll("details.folder .pa-row")].length).toBe(folderRows);
  });

  it("remembers which folders are open on this device, and reads an open one when the screen starts", async () => {
    savedStore.set("open:home", ["Archive"]);
    render(<Vault />);
    const region = await section();
    expect(folder(region, "Archive").open).toBe(true);
    await waitFor(() => expect(folder(region, "Archive").textContent).toContain("Warranty"));
    openFolder(folder(region, "House"));
    await waitFor(() => expect(savedStore.get("open:home")).toEqual(["Archive", "House"]));
    const house = folder(region, "House");
    house.open = false; fireEvent(house, new Event("toggle"));
    await waitFor(() => expect(savedStore.get("open:home")).toEqual(["Archive"]));
  });

  it("shows a folder's typed records too, so none is lost from the list when its folder leaves it", async () => {
    render(<Vault />);
    const region = await section();
    openFolder(folder(region, "House"));
    await waitFor(() => expect(folder(region, "House").textContent).toContain("Manual"));
    expect(folder(region, "House").textContent).toContain("Paint colours");
  });

  it("keeps search flat across folders", async () => {
    render(<Vault />);
    await section();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search notes" }), { target: { value: "warranty" } });
    await waitFor(() => expect(screen.getByRole("region", { name: "Found" }).textContent).toContain("Warranty"));
  });

  it("a failed read of the folders (a dropped connection on the next refresh) keeps the folders and their notes", async () => {
    savedStore.set("open:home", ["Archive"]);
    render(<Vault />);
    const region = await section();
    await waitFor(() => expect(folder(region, "Archive").textContent).toContain("Warranty"));
    foldersFn.mockReset().mockRejectedValue(new Error("network"));
    const before = queryFn.mock.calls.length;
    watchers.forEach((w) => w({}));
    await waitFor(() => expect(queryFn.mock.calls.length).toBeGreaterThan(before), { timeout: 5000 });
    expect(region.querySelectorAll("details.folder").length).toBe(3);
    expect(folder(region, "Archive").textContent).toContain("Warranty");
    expect(region.textContent).toContain("Wifi password");
  });

  it("a note deleted elsewhere leaves its folder too", async () => {
    savedStore.set("open:home", ["Archive"]);
    render(<Vault />);
    const region = await section();
    await waitFor(() => expect(folder(region, "Archive").textContent).toContain("Warranty"));
    watchers.forEach((w) => w({ remove: "r-old-2" }));
    await waitFor(() => expect(folder(region, "Archive").textContent).not.toContain("Warranty"));
    expect(folder(region, "Archive").textContent).toContain("Tax 2019");
  });

  it("a vault that can't list folders keeps the notes as one list, as before", async () => {
    foldersFn.mockReset().mockRejectedValue(new Error("invalid aggregate"));
    render(<Vault />);
    const region = await section();
    await waitFor(() => expect(region.textContent).toContain("Wifi password"));
    expect(region.querySelectorAll("details.folder").length).toBe(0);
    expect(region.textContent).toContain("Tomato trellis");
    expect(region.querySelector(".sect")).toBeNull();
  });

  // last: it leaves the applet asking without `named` for the rest of this file, as on the older app it stands for
  it("an app from before Made by (T-641) refuses `named` as bad params: the notes still show, asked as before", async () => {
    queryFn.mockReset().mockImplementation(async (v: string, q: { named?: boolean }) => {
      if (q.named) throw Object.assign(new Error("bad_params"), { code: "bad_params" });
      return hubQuery(v, q as never);
    });
    render(<Vault />);
    const region = await section();
    await waitFor(() => expect(region.textContent).toContain("Wifi password"));
    expect(screen.queryByRole("group", { name: "Made by" })).toBeNull();
  });
});

