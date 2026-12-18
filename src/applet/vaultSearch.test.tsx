// NEW-6 regression tests for applets/vault.tsx:
// - Search 503 failure shows a calm plain-English message + clear Retry button, never raw GET /api/records?... -> 503
//   and never leaving unfiltered notes silently visible under a failed search query.
// @vitest-environment jsdom
import React from "react";
import * as JSXRuntime from "react/jsx-runtime";
import { cleanup, configure, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadFolderApplet } from "./folderApplet.testlib";
import * as KitParts from "../kit/parts";
import * as KitScreen from "../kit/screen";
import * as KitData from "../kit/parts-data";
import * as KitIcons from "../kit/icons";
import * as KitV2 from "../kit/parts-v2";
import { when } from "../kit/when";

configure({ asyncUtilTimeout: 5000 });

const vaultRec = { key: "cy", name: "cy", host: "cloud.example", mine: true, home: true, level: "write" as const, cloud: true, view: null, hidden: false };
const NOTES = [
  { id: "n1", path: "Garden plan", title: "Garden plan", updatedAt: "2026-12-16T10:00:00Z", createdAt: "2026-12-16T10:00:00Z", types: [], tags: [], fields: {}, preview: "Tomatoes and basil", body: "Tomatoes and basil" },
  { id: "n2", path: "Soup recipe", title: "Soup recipe", updatedAt: "2026-12-15T10:00:00Z", createdAt: "2026-12-15T10:00:00Z", types: [], tags: [], fields: {}, preview: "Leeks and potatoes", body: "Leeks and potatoes" },
];

let failSearch = false;
const toasts: { text: string; error?: boolean }[] = [];

const kit = {
  ...KitParts, ...KitScreen, ...KitData, ...KitIcons, ...KitV2, when,
  Note: ({ body }: { body: string }) => <div>{body}</div>,
  Link: ({ children }: { children?: React.ReactNode }) => <a>{children}</a>,
  link: { parse: () => null, follow: vi.fn() },
  app: { open: vi.fn(), copy: vi.fn(), pick: vi.fn(async () => []) },
  toast: (text: string, opts?: { error?: boolean }) => { toasts.push({ text, error: opts?.error }); },
  ready: vi.fn(async () => ({})),
  onLaunch: () => () => {}, onShown: () => () => {}, onBack: () => () => {},
  onFresh: () => () => {},
  vaults: {
    list: vi.fn(async () => [vaultRec]),
    others: vi.fn(async () => []),
    settled: vi.fn(async () => false),
    access: vi.fn(async () => ({ level: "write", mine: true, home: true, hub: "https://cloud.example", connector: null, applets: [] })),
    query: vi.fn(async (_key: string, q?: { search?: string }) => {
      if (q?.search) {
        if (failSearch) throw Object.assign(new Error("GET /api/records?search=basil&limit=50 → 503"), { status: 503 });
        return { records: NOTES.filter((n) => n.body.toLowerCase().includes(q.search!.toLowerCase())) };
      }
      return { records: NOTES };
    }),
    get: vi.fn(async (_key: string, id: string) => NOTES.find((n) => n.id === id) ?? NOTES[0]),
    attachments: vi.fn(async () => []),
    history: vi.fn(async () => []),
    folders: vi.fn(async () => []),
    types: vi.fn(async () => []),
    people: vi.fn(async () => ({ people: [], invites: [] })),
    watch: vi.fn(() => () => {}),
  },
};
(globalThis as unknown as { parachute: unknown }).parachute = { saved: { get: () => undefined, set: () => {} } };

const out = await loadFolderApplet("vault", (id) => (id === "react" ? React : id === "react/jsx-runtime" ? JSXRuntime : id === "parachute" ? kit : (() => { throw new Error(id); })()));
const Vault = out.default as React.ComponentType;

describe("Vault search 503 plain-English error + Retry (NEW-6)", () => {
  afterEach(() => {
    cleanup();
    failSearch = false;
    toasts.length = 0;
    vi.clearAllMocks();
  });

  it("shows a calm plain-English message + Retry button on 503 search failure without leaking unfiltered notes or raw HTTP paths", async () => {
    render(<Vault />);
    await screen.findByText("Garden plan");
    expect(screen.getByText("Soup recipe")).toBeTruthy();

    failSearch = true;
    const input = screen.getByRole("searchbox", { name: "Search notes" });
    fireEvent.change(input, { target: { value: "basil" } });
    fireEvent.keyDown(input, { key: "Enter" });

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Couldn't search right now");
    expect(alert.textContent).not.toMatch(/GET|\/api\/|503/);
    // Unfiltered results are NOT left silently visible under the failed search query
    expect(screen.queryByText("Soup recipe")).toBeNull();
    expect(screen.queryByText("Garden plan")).toBeNull();
    // No raw HTTP toast either
    expect(toasts.some((t) => /GET|\/api\/|503/.test(t.text))).toBe(false);

    // Clicking Retry recovers cleanly and shows the matching search result
    failSearch = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByText("Garden plan");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText("Soup recipe")).toBeNull();
  }, 15_000);
});
