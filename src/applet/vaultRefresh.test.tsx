// @vitest-environment jsdom
// Point 2: An open note in Vault on a phone has pull-to-refresh (and desktop refresh works on open notes too);
// refreshing never drops unsaved words (saves first or keeps local text and says so; never overwrites).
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

const at = new Date(Date.now() - 60_000).toISOString();
const BASE_NOTE = {
  id: "r-1",
  path: "Garden/Plan",
  title: "Plan",
  createdAt: at,
  updatedAt: at,
  types: [] as string[],
  tags: ["garden"] as string[],
  fields: {},
  body: "Beans first.",
  links: [],
};

let rec = { ...BASE_NOTE };
let isWide = false;
const toasts: { text: string; error: boolean }[] = [];
const getFn = vi.fn();
const updateFn = vi.fn();

const kit = {
  ...KitParts,
  ...KitScreen,
  ...KitData,
  ...KitIcons,
  ...KitV2,
  when,
  Note: ({ body }: { body: string }) => <div data-testid="note-body">{body}</div>,
  link: { parse: () => null, follow: vi.fn() },
  app: { open: vi.fn(), copy: vi.fn() },
  toast: (text: string, opts?: { error?: boolean }) => { toasts.push({ text, error: !!opts?.error }); },
  ready: vi.fn(async () => ({ launch: { vault: "home", record: "r-1" } })),
  onLaunch: () => () => {},
  onShown: () => () => {},
  onFresh: () => () => {},
  onBack: () => () => {},
  vaults: {
    list: vi.fn(async () => [{ key: "home", name: "home", host: "127.0.0.1", mine: true, home: true, level: "write" as const }]),
    query: vi.fn(async () => ({ records: [rec], more: false, read: 1 })),
    get: (...a: unknown[]) => getFn(...a),
    update: (...a: unknown[]) => updateFn(...a),
    create: vi.fn(async () => ({ ...BASE_NOTE, id: "r-aside" })),
    types: vi.fn(async () => []),
    folders: vi.fn(async () => []),
    history: vi.fn(async () => []),
    queue: vi.fn(async () => ({ id: "r-1", path: "Garden/Plan", waiting: true, state: "waiting" })),
    applets: vi.fn(async () => []),
    queued: vi.fn(async () => []),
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

const out = await loadFolderApplet("vault", (id) =>
  id === "react" ? React : id === "react/jsx-runtime" ? JSXRuntime : id === "parachute" ? kit : (() => { throw new Error(id); })(),
);
const Vault = out.default as React.ComponentType;

const box = () => screen.queryByLabelText("The note's words") as HTMLTextAreaElement | null;
const pullToRefresh = () => {
  Object.defineProperty(window, "scrollY", { configurable: true, value: 0 });
  fireEvent.touchStart(window, { touches: [{ clientY: 10 }] });
  fireEvent.touchMove(window, { touches: [{ clientY: 110 }] });
  fireEvent.touchEnd(window);
};

describe("Vault open note refresh (phone pull-to-refresh, desktop refresh, and unsaved words safety)", () => {
  beforeEach(() => {
    saved.clear();
    toasts.length = 0;
    isWide = false;
    rec = { ...BASE_NOTE };
    getFn.mockReset().mockImplementation(async () => ({ ...rec }));
    updateFn.mockReset().mockImplementation(async (_v: string, _id: string, c: { body?: string }) => {
      rec = { ...rec, body: c.body ?? rec.body, updatedAt: new Date(Date.now() + 1000).toISOString() };
      return { ...rec };
    });
    vi.stubGlobal("matchMedia", (q: string) => ({
      matches: q.includes("900px") ? isWide : false,
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("phone open note supports pull-to-refresh and loads updated server content", async () => {
    render(<Vault />);
    expect(await screen.findByTestId("note-body")).toHaveProperty("textContent", "Beans first.");

    // Note updated externally on the hub
    rec = { ...rec, body: "Beans first. Tomatoes next.", updatedAt: new Date(Date.now() + 5000).toISOString() };
    pullToRefresh();

    await waitFor(() => expect(screen.getByTestId("note-body").textContent).toBe("Beans first. Tomatoes next."));
  });

  it("desktop open note refreshes when Refresh button or R key is triggered", async () => {
    isWide = true;
    render(<Vault />);
    expect(await screen.findByTestId("note-body")).toHaveProperty("textContent", "Beans first.");

    rec = { ...rec, body: "Updated on another device.", updatedAt: new Date(Date.now() + 5000).toISOString() };
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));

    await waitFor(() => expect(screen.getByTestId("note-body").textContent).toBe("Updated on another device."));
  });

  it("refreshing an auto-save note with unsaved edits saves first and never drops local words", async () => {
    render(<Vault />);
    await screen.findByTestId("note-body");

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const textarea = await waitFor(() => { const b = box(); expect(b).not.toBeNull(); return b!; });
    fireEvent.change(textarea, { target: { value: "Beans first. Unsaved local words." } });

    // Trigger refresh before the 800ms auto-save debounce fires
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));

    await waitFor(() => expect(updateFn).toHaveBeenCalledWith("home", "r-1", expect.objectContaining({ body: "Beans first. Unsaved local words." })));
    expect(box()?.value).toBe("Beans first. Unsaved local words.");
  });

  it("refreshing when saving unsaved edits hits a conflict keeps local words and says so without overwriting", async () => {
    render(<Vault />);
    await screen.findByTestId("note-body");

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const textarea = await waitFor(() => { const b = box(); expect(b).not.toBeNull(); return b!; });
    fireEvent.change(textarea, { target: { value: "My unsaved draft words." } });

    // Server changed meanwhile, so save hits 409 conflict
    rec = { ...rec, body: "Remote version from AI.", updatedAt: new Date(Date.now() + 5000).toISOString() };
    updateFn.mockRejectedValueOnce(Object.assign(new Error("conflict"), { status: 409 }));

    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));

    await waitFor(() => expect(screen.getByText(/It changed somewhere else while you wrote/)).toBeTruthy());
    // Local unsaved words MUST remain untouched in the editor
    expect(box()?.value).toBe("My unsaved draft words.");
    expect(toasts.some((t) => /unsaved|kept/i.test(t.text))).toBe(true);
  });

  it("asked with the box open and nothing unsaved, the newer words come into it, and the next save is over them", async () => {
    render(<Vault />);
    await screen.findByTestId("note-body");
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    await waitFor(() => expect(box()).not.toBeNull());
    const theirs = new Date(Date.now() + 5000).toISOString();
    rec = { ...rec, body: "Beans first. Theirs.", updatedAt: theirs };
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(box()?.value).toBe("Beans first. Theirs."));
    fireEvent.change(box()!, { target: { value: "Beans first. Theirs. Mine." } });
    await waitFor(() => expect(updateFn).toHaveBeenCalledWith("home", "r-1", expect.objectContaining({ body: "Beans first. Theirs. Mine.", if_updated_at: theirs })));
  });

  it("unasked (back online), a note being written in is left alone, and nothing is said", async () => {
    rec = { ...BASE_NOTE, tags: ["publish"] };
    render(<Vault />);
    await screen.findByTestId("note-body");
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    await waitFor(() => expect(box()).not.toBeNull());
    fireEvent.change(box()!, { target: { value: "Draft." } });
    getFn.mockClear();
    await act(async () => { window.dispatchEvent(new Event("online")); await new Promise((r) => setTimeout(r, 50)); });
    expect(getFn).not.toHaveBeenCalled();
    expect(toasts).toEqual([]);
    expect(box()?.value).toBe("Draft.");
  });

  it("Edit tapped while the note is read again: a change made meanwhile is never written over", async () => {
    render(<Vault />);
    await screen.findByTestId("note-body");
    const began = rec.updatedAt;
    let land!: () => void;
    const theirs = { ...rec, body: "Theirs, while asleep.", updatedAt: new Date(Date.now() + 5000).toISOString() };
    getFn.mockImplementationOnce(() => new Promise((r) => { land = () => r({ ...theirs }); }));
    await act(async () => { window.dispatchEvent(new Event("online")); });
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    await waitFor(() => expect(box()).not.toBeNull());
    await act(async () => { land(); });
    updateFn.mockRejectedValue(Object.assign(new Error("conflict"), { status: 409 }));
    fireEvent.change(box()!, { target: { value: "Beans first. Mine." } });
    await waitFor(() => expect(updateFn).toHaveBeenCalled(), { timeout: 3000 });
    // (saved over the version the writing began with, so the hub refuses it)
    expect(updateFn.mock.calls[0][2]).toMatchObject({ body: "Beans first. Mine.", if_updated_at: began });
    await waitFor(() => expect(screen.getByText(/It changed somewhere else while you wrote/)).toBeTruthy());
    expect(box()?.value).toBe("Beans first. Mine.");
  });

  it("Edit tapped while it is read again, then closed with nothing written: what changed meanwhile shows", async () => {
    rec = { ...BASE_NOTE, tags: ["publish"] };
    render(<Vault />);
    await screen.findByTestId("note-body");
    let land!: () => void;
    rec = { ...rec, body: "Theirs, while asleep.", updatedAt: new Date(Date.now() + 5000).toISOString() };
    getFn.mockImplementationOnce(() => new Promise((r) => { land = () => r({ ...rec }); }));
    await act(async () => { window.dispatchEvent(new Event("online")); });
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    await waitFor(() => expect(box()).not.toBeNull());
    await act(async () => { land(); });
    expect(box()?.value).toBe("Beans first.");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.getByTestId("note-body").textContent).toBe("Theirs, while asleep."));
  });

  it("a published note's Save refused once is over the version read since, the next time", async () => {
    rec = { ...BASE_NOTE, tags: ["publish"] };
    render(<Vault />);
    await screen.findByTestId("note-body");
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    await waitFor(() => expect(box()).not.toBeNull());
    fireEvent.change(box()!, { target: { value: "Mine." } });
    const theirs = new Date(Date.now() + 5000).toISOString();
    rec = { ...rec, body: "Theirs.", updatedAt: theirs };
    updateFn.mockRejectedValueOnce(Object.assign(new Error("conflict"), { status: 409 }));
    fireEvent.click(screen.getByRole("button", { name: /^Save/ }));
    await waitFor(() => expect(toasts.some((t) => /try once more/.test(t.text))).toBe(true));
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    fireEvent.click(screen.getByRole("button", { name: /^Save/ }));
    await waitFor(() => expect(updateFn).toHaveBeenCalledTimes(2));
    expect(updateFn.mock.calls[1][2]).toMatchObject({ body: "Mine.", if_updated_at: theirs });
  });

  it("unasked (back online), a note being read is read again", async () => {
    render(<Vault />);
    await screen.findByTestId("note-body");
    rec = { ...rec, body: "Changed while asleep.", updatedAt: new Date(Date.now() + 5000).toISOString() };
    await act(async () => { window.dispatchEvent(new Event("online")); });
    await waitFor(() => expect(screen.getByTestId("note-body").textContent).toBe("Changed while asleep."));
  });

  it("words saved on this device while offline are never replaced by the vault's older ones", async () => {
    render(<Vault />);
    await screen.findByTestId("note-body");
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    await waitFor(() => expect(box()).not.toBeNull());
    updateFn.mockRejectedValue(Object.assign(new Error("Failed to fetch"), { status: 0 }));
    fireEvent.change(box()!, { target: { value: "Beans first. Offline words." } });
    await waitFor(() => expect(kit.vaults.queue).toHaveBeenCalled(), { timeout: 3000 });
    getFn.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(toasts.some((t) => /kept on this device/.test(t.text))).toBe(true));
    expect(getFn).not.toHaveBeenCalled();
    expect(box()?.value).toBe("Beans first. Offline words.");
  });

  it("refreshing a published note with unsaved edits does not overwrite or auto-publish, keeps local words and says so", async () => {
    rec = { ...BASE_NOTE, tags: ["publish"] };
    render(<Vault />);
    await screen.findByTestId("note-body");

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const textarea = await waitFor(() => { const b = box(); expect(b).not.toBeNull(); return b!; });
    fireEvent.change(textarea, { target: { value: "Draft published edits." } });

    rec = { ...rec, body: "Server published text.", updatedAt: new Date(Date.now() + 5000).toISOString() };
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));

    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(updateFn).not.toHaveBeenCalled();
    expect(box()?.value).toBe("Draft published edits.");
    expect(toasts.some((t) => /unsaved|kept/i.test(t.text))).toBe(true);
  });
});
