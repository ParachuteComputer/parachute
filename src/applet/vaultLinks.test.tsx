// Vault's links and references on a record (applets/vault.tsx, T-655 Phase 1, A1, D14): each link says how it links
// (author, mention) and is keyed by the link, so two ways to one record are two rows; schema 35's links by their words
// and its counts past five; a reference read by its record's name, never `[[…]]`; a reference list whose path holds a
// comma edited without being split. Loads applets/vault.tsx through the app's transpiler; only the vault's answers
// (the `vaults` module's, as recOf hands them on) are faked.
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

const at = new Date(Date.now() - 60_000).toISOString();
type R = Record<string, unknown> & { fields: Record<string, unknown> };
const BOOK_34: R = { id: "book", path: "Books/Notes on the Engine", title: "Notes on the Engine", createdAt: at, updatedAt: at, types: ["book"], tags: [], body: "Translated from Menabrea's paper.",
  fields: { author: "People/ada", translators: ["People/Luigi", "Journal/@November 21, 2026"] },
  links: [{ dir: "out", id: "ada", path: "People/ada", relationship: "author" }, { dir: "out", id: "ada", path: "People/ada", relationship: "wikilink" }, { dir: "in", id: "m1", path: "Meetings/2026-12-01", relationship: "wikilink" }] };
const BOOK_35: R = { ...BOOK_34, fields: { author: "[[People/ada|Ada Lovelace]]", translators: ["[[Luigi Menabrea]]", "[[Journal/@November 21, 2026]]"] },
  links: [{ dir: "out", id: "ada", path: "People/ada", relationship: "author", title: "Ada Lovelace", via: "field", written: "Ada Lovelace" }, { dir: "out", id: "ada", path: "People/ada", relationship: "wikilink", title: "Ada Lovelace", via: "body", written: "Ada" },
    { dir: "in", id: "m1", path: "Meetings/2026-12-01", relationship: "wikilink", title: "Reading group", via: "body" }],
  unresolved: [{ relationship: "translators", written: "Luigi Menabrea", via: "field" }],
  linkGroups: [{ dir: "out", relationship: "author", via: "field", count: 1, more: false }, { dir: "out", relationship: "wikilink", via: "body", count: 1, more: false },
    { dir: "out", relationship: "translators", via: "field", count: 2, more: false }, { dir: "in", relationship: "wikilink", via: "body", count: 9, more: false }] };
let rec: R = BOOK_34;
const updateFn = vi.fn();
const kit = {
  ...KitParts, ...KitScreen, ...KitData, ...KitIcons, ...KitV2, when,
  Note: ({ body }: { body: string }) => <div data-testid="note-body">{body}</div>,
  link: { parse: () => null, follow: vi.fn() },
  app: { open: vi.fn(), copy: vi.fn() },
  toast: () => {},
  ready: vi.fn(async () => ({ launch: { vault: "home", record: "book" } })),
  onLaunch: () => () => {}, onShown: () => () => {}, onFresh: () => () => {}, onBack: () => () => {},
  vaults: {
    list: vi.fn(async () => [{ key: "home", name: "home", host: "127.0.0.1", mine: true, home: true, level: "write" as const }]),
    query: vi.fn(async () => ({ records: [rec], more: false, read: 1 })),
    get: vi.fn(async () => rec),
    update: (...a: unknown[]) => updateFn(...a),
    types: vi.fn(async () => [{ name: "book", kind: "type", count: 1, description: null, fields: { author: { type: "reference" }, translators: { type: "reference", cardinality: "many" } } }]),
    folders: vi.fn(async () => []), history: vi.fn(async () => []), applets: vi.fn(async () => []), watch: () => () => {},
  },
};
(globalThis as unknown as { parachute: unknown }).parachute = { saved: { get: () => undefined, set: () => {} } };
const out = await loadFolderApplet("vault", (id) => (id === "react" ? React : id === "react/jsx-runtime" ? JSXRuntime : id === "parachute" ? kit : (() => { throw new Error(id); })()));
const Vault = out.default as React.ComponentType;

const region = (name: string) => screen.findByRole("region", { name });
const rows = async (name: string) => within(await region(name)).getAllByRole("listitem").map((li) => li.textContent);

describe("Vault: a record's links and references", () => {
  let errors: string[];
  beforeEach(() => {
    rec = BOOK_34; errors = [];
    kit.vaults.list.mockImplementation(async () => [{ key: "home", name: "home", host: "127.0.0.1", mine: true, home: true, level: "write" as const }]);
    vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => { errors.push(a.map(String).join(" ")); });
    updateFn.mockReset().mockImplementation(async (_v: string, _id: string, c: { fields?: Record<string, unknown> }) => { rec = { ...rec, fields: { ...rec.fields, ...c.fields }, updatedAt: new Date().toISOString() }; return rec; });
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it("schema 34: each link says how it links, an author also mentioned is two rows, and React keys don't collide (A1)", async () => {
    render(<Vault />);
    expect(await rows("Links to")).toEqual([expect.stringMatching(/ada.*author · People\//), expect.stringMatching(/ada.*mention · People\//)]);
    expect(await rows("Linked from")).toEqual([expect.stringMatching(/2026-12-01.*mention · Meetings\//)]);
    expect(errors.filter((e) => /same key/i.test(e))).toEqual([]);
  });

  it("schema 34: a reference list whose path holds a comma is edited, and saved as bare paths, unsplit (D14)", async () => {
    render(<Vault />);
    const box = await screen.findByLabelText("translators") as HTMLInputElement;
    await waitFor(() => expect(box.value).toBe("People/Luigi, [[Journal/@November 21, 2026]]"));
    fireEvent.change(box, { target: { value: `${box.value}, [[Journal/@December 1, 2026]]` } });
    fireEvent.blur(box);
    await waitFor(() => expect(updateFn).toHaveBeenCalled());
    expect(updateFn.mock.calls[0][2]).toMatchObject({ fields: { translators: ["People/Luigi", "Journal/@November 21, 2026", "Journal/@December 1, 2026"] } });
  });

  it("a reference list with an entry that can't sit in [[ ]] (a comma and a |) is shown, not edited, so a save can't split it", async () => {
    rec = { ...BOOK_34, fields: { ...BOOK_34.fields, translators: ["People/Luigi", "Odd/a|b, c"] } };
    render(<Vault />);
    const fields = await screen.findByLabelText("Fields");
    await waitFor(() => expect(fields.textContent).toContain("Luigi, a|b, c"));
    expect(screen.queryByLabelText("translators")?.tagName).not.toBe("INPUT");
  });

  it("an entry holding [[ or ]] that isn't one whole link makes the list shown, not edited (a save would split or join it)", async () => {
    rec = { ...BOOK_34, fields: { ...BOOK_34.fields, translators: ["Odd/x[[y", "Journal/@November 21, 2026"] } };
    render(<Vault />);
    const fields = await screen.findByLabelText("Fields");
    await waitFor(() => expect(fields.textContent).toContain("x[[y, @November 21, 2026"));
    expect(screen.queryByLabelText("translators")?.tagName).not.toBe("INPUT");
  });

  it("a reference to many held as one string with a comma is shown, not edited: two paths, or one holding a comma, isn't known", async () => {
    rec = { ...BOOK_34, fields: { ...BOOK_34.fields, translators: "People/ada, People/bob" } };
    render(<Vault />);
    const fields = await screen.findByLabelText("Fields");
    // shown as written: both, never only the last one's name
    await waitFor(() => expect(fields.textContent).toContain("People/ada, People/bob"));
    expect(screen.queryByLabelText("translators")?.tagName).not.toBe("INPUT");
  });

  it("a reference to many held as one string is a list of one: a save adds to it; one whole [[…]] with a comma stays editable", async () => {
    rec = { ...BOOK_34, fields: { ...BOOK_34.fields, translators: "People/Luigi" } };
    render(<Vault />);
    const box = await screen.findByLabelText("translators") as HTMLInputElement;
    await waitFor(() => expect(box.value).toBe("People/Luigi"));
    fireEvent.change(box, { target: { value: "People/Luigi, People/ada" } });
    fireEvent.blur(box);
    await waitFor(() => expect(updateFn).toHaveBeenCalled());
    expect(updateFn.mock.calls[0][2]).toMatchObject({ fields: { translators: ["People/Luigi", "People/ada"] } });
    cleanup();
    rec = { ...BOOK_35, fields: { ...BOOK_35.fields, translators: "[[Journal/@November 21, 2026]]" } };
    render(<Vault />);
    const again = await screen.findByLabelText("translators") as HTMLInputElement;
    await waitFor(() => expect(again.value).toBe("[[Journal/@November 21, 2026]]"));
  });

  it("schema 34: [[path]] typed into an empty reference list is saved as the bare path", async () => {
    rec = { ...BOOK_34, fields: { author: "People/ada" } };
    render(<Vault />);
    const box = await screen.findByLabelText("translators") as HTMLInputElement;
    fireEvent.change(box, { target: { value: "[[Journal/@November 21, 2026]], [[People/ada|Ada]]" } });
    fireEvent.blur(box);
    await waitFor(() => expect(updateFn).toHaveBeenCalled());
    expect(updateFn.mock.calls[0][2]).toMatchObject({ fields: { translators: ["Journal/@November 21, 2026", "People/ada"] } });
  });

  it("schema 35: titles, not paths; a link by its words alone; the count past what was sent; references by name", async () => {
    rec = BOOK_35;
    render(<Vault />);
    expect(await rows("Links to")).toEqual([expect.stringMatching(/^Ada Lovelace.*author/), expect.stringMatching(/^Ada Lovelace.*mention/), expect.stringMatching(/^Luigi Menabrea.*translators · no record by this name/)]);
    expect(await rows("Linked from")).toEqual([expect.stringMatching(/^Reading group.*mention/)]);
    expect(screen.getByText("And 8 more by mention.")).toBeTruthy();
    // the edit box holds the value as read; nothing is changed by saving it unchanged
    const author = await screen.findByLabelText("author") as HTMLInputElement;
    expect(author.value).toBe("[[People/ada|Ada Lovelace]]");
    expect(errors.filter((e) => /same key/i.test(e))).toEqual([]);
  });

  it("schema 35, read only: a reference is its record's name, never [[ ]] or folders", async () => {
    rec = BOOK_35;
    kit.vaults.list.mockImplementation(async () => [{ key: "home", name: "home", host: "127.0.0.1", mine: false, home: false, level: "read" as const, may: "read" }] as never);
    render(<Vault />);
    const fields = await screen.findByLabelText("Fields");
    await waitFor(() => expect(fields.textContent).toContain("Ada Lovelace"));
    expect(fields.textContent).toContain("Luigi Menabrea, @November 21, 2026");
    expect(fields.textContent).not.toMatch(/\[\[|People\//);
  });
});
