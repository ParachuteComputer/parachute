// Vault: making a new type opens its first record at once without burning the frame's request budget on duplicate reads
// (T-601, viewer.spec.ts:274).
// @vitest-environment jsdom
import React from "react";
import * as JSXRuntime from "react/jsx-runtime";
import { act, cleanup, configure, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadFolderApplet } from "./folderApplet.testlib";
import * as KitParts from "../kit/parts";
import * as KitScreen from "../kit/screen";
import * as KitData from "../kit/parts-data";
import * as KitIcons from "../kit/icons";
import * as KitV2 from "../kit/parts-v2";
import { when } from "../kit/when";

configure({ asyncUtilTimeout: 5000 });

type Rec = {
  id: string; path: string; extension: string; title: string;
  createdAt: string; updatedAt: string; types: string[]; tags: string[];
  fields: Record<string, unknown>; own: boolean; body?: string;
};

const T0 = "2026-12-18T12:00:00.000Z";
const T1 = "2026-12-18T12:00:01.000Z";

let launch: { vault: string; record?: string; show?: string } = { vault: "home", show: "tables" };
let records = new Map<string, Rec>();
let typeRows: { name: string; kind: "type" | "tag"; count: number; description: string | null; fields: Record<string, { type?: string }> }[] = [];
let holdGet: { resolve: (r: Rec) => void } | null = null;
let watchCbs: ((e: { upsert?: Rec; remove?: string }) => void)[] = [];

const getFn = vi.fn(async (_v: string, id: string) => {
  if (holdGet) return new Promise<Rec>((resolve) => { holdGet = { resolve }; });
  const r = records.get(id);
  if (!r) throw new Error("not_found");
  return r;
});
const createFn = vi.fn(async (_v: string, body: { path: string; body?: string; types?: string[]; tags?: string[]; fields?: Record<string, unknown> }) => {
  const r: Rec = {
    id: `rec-${records.size + 1}`,
    path: body.path,
    extension: "md",
    title: body.path.split("/").pop() ?? body.path,
    createdAt: T0,
    updatedAt: T0,
    types: body.types ?? [],
    tags: body.tags ?? [],
    fields: body.fields ?? {},
    own: false,
    body: body.body ?? "",
  };
  records.set(r.id, r);
  for (const t of r.types) {
    if (!typeRows.some((x) => x.name === t)) typeRows.push({ name: t, kind: "type", count: 1, description: null, fields: {} });
  }
  return r;
});
const updateFn = vi.fn(async (_v: string, id: string, change: { tags?: { add?: string[] }; fields?: Record<string, unknown> }) => {
  const cur = records.get(id)!;
  const next: Rec = {
    ...cur,
    updatedAt: T1,
    tags: [...cur.tags, ...(change.tags?.add ?? [])],
    fields: { ...cur.fields, ...(change.fields ?? {}) },
  };
  records.set(id, next);
  return next;
});
const typesFn = vi.fn(async () => [...typeRows]);
const queryFn = vi.fn(async (_v: string, q: { type?: string; tag?: string }) => {
  if (q.tag === "parachute-view" || q.type === "template") return { records: [], more: false, read: 0 };
  const list = [...records.values()].filter((r) => !q.type || r.types.includes(q.type));
  return { records: list, more: false, read: list.length };
});
const historyFn = vi.fn(async () => [{ ix: 1, at: T0, via: null, op: "created", who: "You", mine: true }]);
const attachmentsFn = vi.fn(async () => []);

const kit = {
  ...KitParts, ...KitScreen, ...KitData, ...KitIcons, ...KitV2, when,
  Note: ({ body }: { body: string }) => <div className="pa-note">{body}</div>,
  link: { parse: () => null, follow: vi.fn() },
  app: { open: vi.fn() },
  toast: () => {},
  ready: vi.fn(async () => ({ launch })),
  onLaunch: () => () => {},
  onShown: () => () => {},
  onFresh: () => () => {},
  onBack: () => () => {},
  vaults: {
    list: vi.fn(async () => [{ key: "home", name: "home", host: "127.0.0.1", mine: true, home: true, level: "write" as const }]),
    query: (...a: unknown[]) => (queryFn as (...x: unknown[]) => unknown)(...a),
    get: (...a: unknown[]) => (getFn as (...x: unknown[]) => unknown)(...a),
    create: (...a: unknown[]) => (createFn as (...x: unknown[]) => unknown)(...a),
    update: (...a: unknown[]) => (updateFn as (...x: unknown[]) => unknown)(...a),
    types: (...a: unknown[]) => (typesFn as (...x: unknown[]) => unknown)(...a),
    folders: vi.fn(async () => []),
    history: (...a: unknown[]) => (historyFn as (...x: unknown[]) => unknown)(...a),
    attachments: (...a: unknown[]) => (attachmentsFn as (...x: unknown[]) => unknown)(...a),
    applets: vi.fn(async () => []),
    watch: (_k: string, _t: unknown, cb: (e: { upsert?: Rec; remove?: string }) => void) => {
      watchCbs.push(cb);
      return () => { watchCbs = watchCbs.filter((x) => x !== cb); };
    },
    queued: vi.fn(async () => []),
    onQueued: () => () => {},
  },
};

const saved = new Map<string, unknown>();
(globalThis as unknown as { parachute: unknown }).parachute = {
  saved: { get: (k: string) => saved.get(k), set: (k: string, v: unknown) => { if (v == null) saved.delete(k); else saved.set(k, v); } },
};

const out = await loadFolderApplet("vault", (id) => (id === "react" ? React : id === "react/jsx-runtime" ? JSXRuntime : id === "parachute" ? kit : (() => { throw new Error(id); })()));
const Vault = out.default as React.ComponentType;

describe("Vault: makeType and RecordView request budget", () => {
  beforeEach(() => {
    saved.clear();
    records = new Map();
    typeRows = [{ name: "book", kind: "type", count: 1, description: null, fields: { author: { type: "string" } } }];
    holdGet = null;
    watchCbs = [];
    getFn.mockClear();
    createFn.mockClear();
    updateFn.mockClear();
    typesFn.mockClear();
    queryFn.mockClear();
    historyFn.mockClear();
    attachmentsFn.mockClear();
  });
  afterEach(() => { cleanup(); });

  it("makeType opens First <type> immediately from vaults.create even while vaults.get is still pending, without redundant types/history/attachments calls", async () => {
    launch = { vault: "home", show: "tables" };
    render(<Vault />);
    const input = await screen.findByLabelText("New type");
    // VaultScreen mounted: 1 types() call
    expect(typesFn).toHaveBeenCalledTimes(1);
    typesFn.mockClear();

    // Hold vaults.get pending so the article can only show immediately from vaults.create's result
    holdGet = { resolve: () => {} };
    fireEvent.change(input, { target: { value: "seedling" } });
    fireEvent.click(screen.getByRole("button", { name: "Make" }));

    const article = await screen.findByRole("article", { name: "First seedling" });
    expect(article).toBeTruthy();
    expect(createFn).toHaveBeenCalledTimes(1);
    // Only TypeScreen fetched vaults.types (no wasted VaultScreen reload, no duplicate RecordView types call)
    await waitFor(() => expect(typesFn).toHaveBeenCalledTimes(1));
    expect(historyFn).toHaveBeenCalledTimes(1);
    expect(attachmentsFn).toHaveBeenCalledTimes(1);

    // Resolve the background hydration get: same updatedAt must not re-fire history or attachments
    const created = [...records.values()][0]!;
    const resolve = holdGet.resolve;
    holdGet = null;
    await act(async () => { resolve(created); });
    await waitFor(() => expect(getFn).toHaveBeenCalledTimes(1));
    expect(historyFn).toHaveBeenCalledTimes(1);
    expect(attachmentsFn).toHaveBeenCalledTimes(1);
    expect(typesFn).toHaveBeenCalledTimes(1);
  });

  it("opening a record fetches history and attachments once (not twice on mount), and skips duplicate get on watch self-echo", async () => {
    const book: Rec = {
      id: "book-1", path: "Shelf/Book 01", extension: "md", title: "Book 01",
      createdAt: T0, updatedAt: T0, types: ["book"], tags: [], fields: { author: "A" }, own: false, body: "Hello.",
    };
    records.set(book.id, book);
    launch = { vault: "home", record: book.id };
    render(<Vault />);

    const article = await screen.findByRole("article", { name: "Book 01" });
    expect(article).toBeTruthy();
    await waitFor(() => expect(historyFn).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(attachmentsFn).toHaveBeenCalledTimes(1));
    expect(getFn).toHaveBeenCalledTimes(1);

    // Adding a tag updates the record and calls load(); an identical-updatedAt watch echo must not trigger another get()
    getFn.mockClear();
    fireEvent.change(screen.getByLabelText("Add a tag or type"), { target: { value: "#fav" } });
    fireEvent.click(screen.getByLabelText("Add a tag or type").closest(".pa-field")!.querySelector("button")!);
    await waitFor(() => expect(updateFn).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(getFn).toHaveBeenCalledTimes(1));

    const updated = records.get(book.id)!;
    await act(async () => { watchCbs.forEach((cb) => cb({ upsert: updated })); });
    expect(getFn).toHaveBeenCalledTimes(1);
  });
});
