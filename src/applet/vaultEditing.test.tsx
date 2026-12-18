// Vault's reading and writing (applets/vault.tsx, T-593): a tap in the words never starts writing; one bar at the note's
// head holds Edit and Done (Save and Cancel for a published note); Escape, E and Back; chips with nothing to tap while
// reading; words not yet in the vault kept on this device and brought back; a published note's Cancel asks first.
// Loads applets/vault.tsx through the app's transpiler, as vaultWords.test.tsx does; only the vault's answers are faked.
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

const at = new Date(Date.now() - 60_000).toISOString();
const NOTE = { id: "r-1", path: "Garden/Plan", title: "Plan", createdAt: at, updatedAt: at, types: [], tags: ["garden"], fields: {}, body: "Beans first.\n\nThen squash.", links: [] };
let rec: typeof NOTE = NOTE;
const getFn = vi.fn();
const updateFn = vi.fn();
const queuedFn = vi.fn(async () => [] as { id: string; record: string; kind: string; path: string | null; state: string; madeAt: string; last: string | null; body?: string }[]);
const backs: (() => void)[] = [];
const kit = {
  ...KitParts, ...KitScreen, ...KitData, ...KitIcons, ...KitV2, when,
  Note: ({ body }: { body: string }) => <div data-testid="note-body">{body.split("\n\n").map((p, i) => <p key={i}>{p}</p>)}</div>,
  link: { parse: () => null, follow: vi.fn() },
  app: { open: vi.fn(), copy: vi.fn() },
  toast: () => {},
  ready: vi.fn(async () => ({ launch: { vault: "home", record: "r-1" } })),
  onLaunch: () => () => {},
  onShown: () => () => {},
  onFresh: () => () => {},
  onBack: (cb: () => void) => { backs.push(cb); return () => { const i = backs.indexOf(cb); if (i >= 0) backs.splice(i, 1); }; },
  vaults: {
    list: vi.fn(async () => [{ key: "home", name: "home", host: "127.0.0.1", mine: true, home: true, level: "write" as const }]),
    query: vi.fn(async () => ({ records: [rec], more: false, read: 1 })),
    get: (...a: unknown[]) => getFn(...a),
    update: (...a: unknown[]) => updateFn(...a),
    create: vi.fn(async () => ({ ...NOTE, id: "r-aside" })),
    types: vi.fn(async () => []),
    folders: vi.fn(async () => []),
    history: vi.fn(async () => []),
    applets: vi.fn(async () => []),
    queued: () => queuedFn(),
    watch: () => () => {},
  },
};
const saved = new Map<string, unknown>();
(globalThis as unknown as { parachute: unknown }).parachute = { saved: { get: (k: string) => saved.get(k), set: (k: string, v: unknown) => { if (v == null) saved.delete(k); else saved.set(k, v); } } };
const out = await loadFolderApplet("vault", (id) => (id === "react" ? React : id === "react/jsx-runtime" ? JSXRuntime : id === "parachute" ? kit : (() => { throw new Error(id); })()));
const Vault = out.default as React.ComponentType;

const box = () => screen.queryByLabelText("The note's words") as HTMLTextAreaElement | null;
const edit = async () => { fireEvent.click(await screen.findByRole("button", { name: "Edit" })); await waitFor(() => expect(box()).not.toBeNull()); return box()!; };
const DRAFT = "draft:home:r-1";

describe("Vault: reading and writing a note", () => {
  beforeEach(() => {
    saved.clear(); backs.length = 0; rec = NOTE;
    getFn.mockReset().mockImplementation(async () => rec);
    updateFn.mockReset().mockImplementation(async (_v: string, _id: string, c: { body?: string }) => { rec = { ...rec, body: c.body ?? rec.body, updatedAt: new Date().toISOString() }; return rec; });
    queuedFn.mockReset().mockResolvedValue([]);
  });
  afterEach(() => { cleanup(); });

  it("a tap in the words reads on: no box, and its chips have nothing to tap while reading", async () => {
    render(<Vault />);
    const words = await screen.findByText("Beans first.");
    fireEvent.click(words);
    fireEvent.click(words.closest(".words")!);
    expect(box()).toBeNull();
    expect(document.querySelector(".chip")?.querySelector("button")).toBeNull();
    // writing: the chip can be taken off; the head has Done and no Edit, and nothing under the box
    await edit();
    expect(screen.getByRole("button", { name: "Take off #garden" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Done" }).closest(".rbar")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit words" })).toBeNull();
  });

  it("E writes, Escape reads again with the words saved; not E typed in a field", async () => {
    render(<Vault />);
    await screen.findByText("Beans first.");
    const field = document.createElement("input");
    document.body.append(field);
    fireEvent.keyDown(field, { key: "e" });
    expect(box()).toBeNull();
    field.remove();
    fireEvent.keyDown(document.body, { key: "e", ctrlKey: true });
    expect(box()).toBeNull();
    fireEvent.keyDown(document.body, { key: "e" });
    await waitFor(() => expect(box()).not.toBeNull());
    fireEvent.change(box()!, { target: { value: "Beans first. Then peas." } });
    fireEvent.keyDown(box()!, { key: "Escape" });
    await waitFor(() => expect(box()).toBeNull());
    expect(updateFn).toHaveBeenCalledWith("home", "r-1", expect.objectContaining({ body: "Beans first. Then peas." }));
  });

  it("Back while writing goes back to reading the note, not out of it", async () => {
    render(<Vault />);
    await edit();
    const held = backs.length;
    expect(held).toBeGreaterThan(0);
    act(() => backs[backs.length - 1]());
    await waitFor(() => expect(box()).toBeNull());
    expect(screen.getByRole("article", { name: "Plan" })).toBeTruthy();
    expect(backs.length).toBe(held - 1);
  });

  it("Back with the vault out of reach still leaves the writing; Edit brings the words kept on this device back", async () => {
    updateFn.mockReset().mockRejectedValue(new Error("network down"));
    render(<Vault />);
    await screen.findByText("Beans first.");
    const held = backs.length;
    const b = await edit();
    fireEvent.change(b, { target: { value: "Beans first. Offline words." } });
    await waitFor(() => expect(saved.get(DRAFT)).toMatchObject({ text: "Beans first. Offline words." }));
    act(() => backs[backs.length - 1]());
    await waitFor(() => expect(box()).toBeNull());
    expect(saved.get(DRAFT)).toMatchObject({ text: "Beans first. Offline words." });
    // the hold on Back is let go: the next Back leaves the note
    expect(backs.length).toBe(held);
    const again = await edit();
    expect(again.value).toBe("Beans first. Offline words.");
    expect(screen.getByText("Restored unsaved draft")).toBeTruthy();
  });

  it("words that didn't save are kept on this device, and come back with the note, said, and saved again", async () => {
    updateFn.mockReset().mockRejectedValue(new Error("network down"));
    const first = render(<Vault />);
    const b = await edit();
    fireEvent.change(b, { target: { value: "Beans first. Garlic too." } });
    await waitFor(() => expect(saved.get(DRAFT)).toMatchObject({ text: "Beans first. Garlic too.", at }));
    await screen.findByText(/Not saved yet: network down/, undefined, { timeout: 3000 });
    // the app closed (the save tried as it goes fails too)
    first.unmount();
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(saved.get(DRAFT)).toMatchObject({ text: "Beans first. Garlic too." });
    // opened again, the vault answering now
    updateFn.mockReset().mockImplementation(async (_v: string, _id: string, c: { body?: string }) => { rec = { ...rec, body: c.body ?? rec.body, updatedAt: new Date().toISOString() }; return rec; });
    render(<Vault />);
    await waitFor(() => expect(box()?.value).toBe("Beans first. Garlic too."));
    expect(screen.getByText("Restored unsaved draft")).toBeTruthy();
    await waitFor(() => expect(updateFn).toHaveBeenCalledWith("home", "r-1", expect.objectContaining({ body: "Beans first. Garlic too." })), { timeout: 3000 });
    await waitFor(() => expect(saved.has(DRAFT)).toBe(false));
  }, 15_000);

  it("a draft over a version changed since asks Keep mine or Use theirs; Use theirs keeps the words as a note of their own", async () => {
    saved.set(DRAFT, { text: "Mine, written offline.", at: "2026-01-01T00:00:00.000Z" });
    render(<Vault />);
    await waitFor(() => expect(box()?.value).toBe("Mine, written offline."));
    await screen.findByText(/It changed somewhere else while you wrote/);
    fireEvent.click(screen.getByRole("button", { name: "Use theirs" }));
    await waitFor(() => expect(box()).toBeNull());
    expect(kit.vaults.create).toHaveBeenCalledWith("home", expect.objectContaining({ body: "Mine, written offline." }));
    expect(updateFn).not.toHaveBeenCalled();
    expect(saved.has(DRAFT)).toBe(false);
  });

  it("a draft over a version changed since, left with neither chosen, still asks the next time: never saved over theirs unasked", async () => {
    saved.set(DRAFT, { text: "Mine, written offline.", at: "2026-01-01T00:00:00.000Z" });
    const first = render(<Vault />);
    await screen.findByText(/It changed somewhere else while you wrote/);
    fireEvent.change(box()!, { target: { value: "Mine, written offline. And more." } });
    expect(saved.get(DRAFT)).toMatchObject({ at: "2026-01-01T00:00:00.000Z" });
    first.unmount();
    render(<Vault />);
    await screen.findByText(/It changed somewhere else while you wrote/);
    await act(() => new Promise((r) => setTimeout(r, 1000)));
    expect(updateFn).not.toHaveBeenCalled();
  });

  it("a published note: Save and Cancel at its head; Cancel, Escape and Back with words not saved ask first", async () => {
    rec = { ...NOTE, tags: ["publish"] };
    render(<Vault />);
    const b = await edit();
    expect(screen.getByText("Published")).toBeTruthy();
    fireEvent.change(b, { target: { value: "Beans first, new words." } });
    expect(screen.getByText("Published · Save to update")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByText("Discard changes?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(box()?.value).toBe("Beans first, new words.");
    fireEvent.keyDown(box()!, { key: "Escape" });
    expect(screen.getByText("Discard changes?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    act(() => backs[backs.length - 1]());
    expect(screen.getByText("Discard changes?")).toBeTruthy();
    // nothing was saved on its own, and the words are kept on this device meanwhile
    expect(updateFn).not.toHaveBeenCalled();
    expect(saved.get(DRAFT)).toMatchObject({ text: "Beans first, new words." });
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(box()).toBeNull());
    expect(saved.has(DRAFT)).toBe(false);
    expect(updateFn).not.toHaveBeenCalled();
  });

  it("an empty note says Start writing, not \"No words yet.\"", async () => {
    rec = { ...NOTE, body: "" };
    render(<Vault />);
    fireEvent.click(await screen.findByRole("button", { name: "Start writing" }));
    await waitFor(() => expect(box()).not.toBeNull());
    expect(screen.queryByText("No words yet.")).toBeNull();
  });

  it("shows truthful needs-sign-in wording vs offline wording on a note's inline queued banner (T-700 R3 P2-4)", async () => {
    queuedFn.mockResolvedValue([
      { id: "q1", vault: "home", record: "r-1", kind: "change", path: "Garden/Plan", state: "waiting", madeAt: at, last: null, body: "Offline change." },
    ] as never);
    const first = render(<Vault />);
    expect(await screen.findByText("Kept on this device. It goes to your vault when it can be reached.")).toBeTruthy();
    first.unmount();

    queuedFn.mockResolvedValue([
      { id: "q1", vault: "home", record: "r-1", kind: "change", path: "Garden/Plan", state: "needs-sign-in", madeAt: at, last: "This device may only read this vault now.", body: "Blocked change." },
    ] as never);
    render(<Vault />);
    expect(await screen.findByText("Kept on this device. It goes once you sign in again with write access.")).toBeTruthy();
    expect(screen.queryByText(/when it can be reached/)).toBeNull();
  });
});
