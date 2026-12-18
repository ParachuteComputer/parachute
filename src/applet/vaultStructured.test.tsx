// Red-first tests for T-625 native .csv, .yaml/.yml, and .json viewers & parse-gated inline editing in Vault.
// Loads applets/vault.tsx + applets/vault/structured.tsx through the app's real sucrase transpiler.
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
  extension: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  types: string[];
  tags: string[];
  fields: Record<string, unknown>;
  body: string;
  own?: boolean;
  links: unknown[];
};

const at = new Date(Date.now() - 60_000).toISOString();
let current: MockRec;
const getFn = vi.fn();
const updateFn = vi.fn();
const copyFn = vi.fn(async () => true);

const kit = {
  ...KitParts, ...KitScreen, ...KitData, ...KitIcons, ...KitV2, when,
  Note: ({ body }: { body: string }) => <div data-testid="note-body">{body}</div>,
  link: { parse: () => null, follow: vi.fn() },
  app: { open: vi.fn(), copy: copyFn },
  toast: () => {},
  ready: vi.fn(async () => ({ launch: { vault: "home", record: current.id } })),
  onLaunch: () => () => {},
  onShown: () => () => {},
  onFresh: () => () => {},
  onBack: () => () => {},
  vaults: {
    list: vi.fn(async () => [{ key: "home", name: "home", host: "127.0.0.1", mine: true, home: true, level: "write" as const }]),
    query: vi.fn(async () => ({ records: [current], more: false, read: 1 })),
    get: (...a: unknown[]) => getFn(...a),
    update: (...a: unknown[]) => updateFn(...a),
    create: vi.fn(),
    types: vi.fn(async () => []),
    folders: vi.fn(async () => []),
    history: vi.fn(async () => []),
    applets: vi.fn(async () => []),
    watch: () => () => {},
  },
};
const saved = new Map<string, unknown>();
(globalThis as unknown as { parachute: unknown }).parachute = {
  saved: {
    get: (k: string) => saved.get(k),
    set: (k: string, v: unknown) => { if (v == null) saved.delete(k); else saved.set(k, v); },
  },
};

const out = await loadFolderApplet("vault", (id) => (id === "react" ? React : id === "react/jsx-runtime" ? JSXRuntime : id === "parachute" ? kit : (() => { throw new Error(id); })()));
const Vault = out.default as React.ComponentType;

const makeRec = (overrides: Partial<MockRec>): MockRec => ({
  id: "r-1",
  path: "Data/sample",
  extension: "md",
  title: "sample",
  createdAt: at,
  updatedAt: at,
  types: [],
  tags: [],
  fields: {},
  body: "",
  links: [],
  ...overrides,
});

describe("Vault: native structured viewers (.csv, .yaml, .json) and untouched .md", () => {
  beforeEach(() => {
    saved.clear();
    copyFn.mockClear();
    getFn.mockReset().mockImplementation(async () => current);
    updateFn.mockReset().mockImplementation(async (_v: string, _id: string, c: { body?: string }) => {
      current = { ...current, body: c.body ?? current.body, updatedAt: new Date().toISOString() };
      return current;
    });
  });
  afterEach(() => { cleanup(); });

  it("renders .csv as a sortable table with row/column count, CSV badge, and Table / Source toggle", async () => {
    current = makeRec({
      id: "r-csv",
      path: "Data/expenses",
      extension: "csv",
      title: "expenses",
      body: 'Item,Category,Cost\n"Seeds, heirloom",Garden,12.50\nTwine,Garden,3\nCompost,Soil,25\n',
    });

    render(<Vault />);
    await screen.findByText("3 rows · 3 columns");
    expect(screen.getByText("CSV")).toBeTruthy();
    expect(screen.queryByTestId("note-body")).toBeNull();

    // Table renders parsed cells including embedded comma
    const table = screen.getByRole("table");
    expect(within(table).getByText("Seeds, heirloom")).toBeTruthy();

    // Click Cost header to sort ascending numerically (3, 12.50, 25 — not 12.50, 25, 3)
    const costBtn = within(table).getByRole("button", { name: /Cost/ });
    fireEvent.click(costBtn);
    const rowsAsc = within(table).getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell")[2].textContent);
    expect(rowsAsc).toEqual(["3", "12.50", "25"]);

    // Click again to sort descending
    fireEvent.click(costBtn);
    const rowsDesc = within(table).getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell")[2].textContent);
    expect(rowsDesc).toEqual(["25", "12.50", "3"]);

    // Toggle to Source and back to Table
    fireEvent.click(screen.getByRole("button", { name: "Source" }));
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByText(/"Seeds, heirloom",Garden,12\.50/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Table" }));
    expect(screen.getByRole("table")).toBeTruthy();
  });

  it("shows a calm error notice and raw source fallback on malformed CSV", async () => {
    current = makeRec({
      id: "r-bad-csv",
      path: "Data/broken",
      extension: "csv",
      title: "broken",
      body: 'Name,Value\n"Unclosed,42',
    });

    render(<Vault />);
    await screen.findByText(/unclosed quote/i);
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByText(/"Unclosed,42/)).toBeTruthy();
  });

  it("renders .yaml cleanly with YAML badge, Formatted / Source toggle, and parse error fallback", async () => {
    current = makeRec({
      id: "r-yaml",
      path: "Config/deploy",
      extension: "yaml",
      title: "deploy",
      body: "service: hub\nport: 4173\nenabled: true\ntags:\n  - core\n  - vault\n",
    });

    render(<Vault />);
    await screen.findByText("YAML");
    expect(screen.queryByTestId("note-body")).toBeNull();
    expect(screen.getByText("service")).toBeTruthy();
    expect(screen.getByText("hub")).toBeTruthy();
    expect(screen.getByText("4173")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Source" }));
    expect(screen.getByText(/service: hub/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Formatted" }));
    expect(screen.getByText("hub")).toBeTruthy();
  });

  it("shows calm inline parse error and raw source fallback on malformed YAML and malformed JSON", async () => {
    current = makeRec({
      id: "r-bad-yaml",
      path: "Config/bad",
      extension: "yaml",
      title: "bad",
      body: "a: [1, 2\nb: 3\n",
    });
    const first = render(<Vault />);
    await screen.findByText(/could not parse yaml/i);
    expect(screen.getByText(/a: \[1, 2/)).toBeTruthy();
    first.unmount();

    current = makeRec({
      id: "r-bad-json",
      path: "Data/bad",
      extension: "json",
      title: "bad",
      body: '{"broken": }',
    });
    render(<Vault />);
    await screen.findByText(/could not parse json/i);
    expect(document.querySelector(".struct-src")?.textContent).toBe('{"broken": }');
  });

  it("renders .json cleanly with JSON badge, Formatted / Source toggle, and parse-gated inline editing + Format", async () => {
    current = makeRec({
      id: "r-json",
      path: "Data/settings",
      extension: "json",
      title: "settings",
      body: '{"theme":"paper","items":[1,2]}',
    });

    render(<Vault />);
    await screen.findByText("JSON");
    expect(screen.queryByTestId("note-body")).toBeNull();
    expect(screen.getByText("theme")).toBeTruthy();
    expect(screen.getByText("paper")).toBeTruthy();

    // Enter inline Edit in Vault
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const box = (await screen.findByLabelText("The note's words")) as HTMLTextAreaElement;

    // Invalid JSON blocks Save and keeps text intact
    fireEvent.change(box, { target: { value: '{"theme": "ink",}' } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText(/invalid json/i);
    expect(updateFn).not.toHaveBeenCalled();
    expect(box.value).toBe('{"theme": "ink",}');

    // Valid JSON + Format pretty-prints, then Save succeeds
    fireEvent.change(box, { target: { value: '{"theme":"ink","items":[1,2,3]}' } });
    fireEvent.click(screen.getByRole("button", { name: "Format" }));
    expect(box.value).toBe('{\n  "theme": "ink",\n  "items": [\n    1,\n    2,\n    3\n  ]\n}');

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(updateFn).toHaveBeenCalledTimes(1));
    expect(updateFn).toHaveBeenCalledWith("home", "r-json", expect.objectContaining({
      body: '{\n  "theme": "ink",\n  "items": [\n    1,\n    2,\n    3\n  ]\n}',
    }));
  });

  it("a structured save over words changed elsewhere asks Keep mine or Use theirs, never writing over them unasked", async () => {
    current = makeRec({ id: "r-conf", path: "Data/prices", extension: "csv", title: "prices", body: "item,cost\nTwine,3\n" });
    render(<Vault />);
    await screen.findByText("1 row · 2 columns");
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const box = (await screen.findByLabelText("The note's words")) as HTMLTextAreaElement;
    updateFn.mockReset().mockRejectedValue(new Error("conflict: the record changed"));
    fireEvent.change(box, { target: { value: "item,cost\nTwine,4\n" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("button", { name: "Keep mine" });
    expect(screen.getByRole("button", { name: "Use theirs" })).toBeTruthy();
    expect(box.value).toBe("item,cost\nTwine,4\n");
    // Save is not offered meanwhile, and ⌘ Enter writes nothing more
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    fireEvent.keyDown(box, { key: "Enter", metaKey: true });
    await new Promise((r) => setTimeout(r, 50));
    expect(updateFn).toHaveBeenCalledTimes(1);
  });

  it("YAML that names a value inside itself draws it once, then says so", async () => {
    current = makeRec({ id: "r-loop", path: "Config/loop", extension: "yaml", title: "loop", body: "a: &x\n  b: *x\n" });
    render(<Vault />);
    await screen.findByText("(itself, above)");
    expect(screen.getByText("a")).toBeTruthy();
  });

  it("draws a big CSV a page at a time", async () => {
    const rows = Array.from({ length: 1200 }, (_, i) => `r${i},${i}`).join("\n");
    current = makeRec({ id: "r-big", path: "Data/big", extension: "csv", title: "big", body: `name,n\n${rows}\n` });
    render(<Vault />);
    await screen.findByText("1200 rows · 2 columns");
    expect(document.querySelectorAll(".struct-table tbody tr")).toHaveLength(500);
    fireEvent.click(screen.getByRole("button", { name: "Show 500 more of 700" }));
    expect(document.querySelectorAll(".struct-table tbody tr")).toHaveLength(1000);
  });

  it("leaves .md notes completely unchanged and unmarked", async () => {
    current = makeRec({
      id: "r-md",
      path: "Notes/Journal",
      extension: "md",
      title: "Journal",
      body: "Just a quiet markdown note.",
    });

    render(<Vault />);
    await screen.findByTestId("note-body");
    expect(screen.queryByText("CSV")).toBeNull();
    expect(screen.queryByText("YAML")).toBeNull();
    expect(screen.queryByText("JSON")).toBeNull();
    expect(screen.queryByRole("button", { name: "Source" })).toBeNull();
  });

  it("hides Edit on app-owned and code records", async () => {
    current = makeRec({
      id: "r-own",
      path: "Parachute/Settings",
      extension: "json",
      title: "Settings",
      body: '{"v":1}',
      own: true,
    });

    render(<Vault />);
    await screen.findByText("JSON");
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  });
});
