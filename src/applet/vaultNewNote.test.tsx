// Vault's New note is named by its first line (T-601, 0.9.1): "Architecture Notes" written in a new note is kept at
// Notes/Architecture Notes, so [[Architecture Notes]] in another note finds it and it lists that note among its
// backlinks; a name already taken gets " 2". And a note drawn richly (tasks, a callout…) whose path is only an id
// (New note's hex before 0.9.1, a ULID) never shows that id as its title: its first line is the title, said once.
// Loads applets/vault.tsx as vaultWave2.test.tsx does, with the kit's real Note; only the hub is faked, and it finds a
// [[link]]'s note by its name as parachute-core does (the last part of its path, any case).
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
import * as KitNote from "../kit/parts-note";
import { when } from "../kit/when";

configure({ asyncUtilTimeout: 10000 });

type Link = { dir: "out" | "in"; id: string; path: string; relationship: string };
type R = { id: string; path: string; title: string; createdAt: string; updatedAt: string; types: string[]; tags: string[]; fields: Record<string, unknown>; body: string; preview?: string };
const at = (mins: number) => new Date(Date.now() - mins * 60_000).toISOString();
const rec = (id: string, path: string, body: string, mins: number): R => ({ id, path, title: path.split("/").pop()!, body, preview: body.replace(/\s+/g, " ").slice(0, 120),
  createdAt: at(mins + 1), updatedAt: at(mins), types: [], tags: [], fields: {} });

let recs: R[] = [];
let launch: Record<string, unknown> | null = null;
const name = (path: string) => path.split("/").pop()!.toLowerCase();
/** parachute-core's links: a [[target]] leads to the note whose name (its path's last part) is the target */
const linksOf = (r: R): Link[] => {
  const targets = (b: string) => [...b.matchAll(/\[\[([^\]|#]+)/g)].map((m) => m[1].trim().toLowerCase());
  const out = targets(r.body).flatMap((t) => recs.filter((x) => name(x.path) === t).map((x) => ({ dir: "out" as const, id: x.id, path: x.path, relationship: "wikilink" })));
  const inn = recs.filter((x) => x.id !== r.id && targets(x.body).includes(name(r.path))).map((x) => ({ dir: "in" as const, id: x.id, path: x.path, relationship: "wikilink" }));
  return [...out, ...inn];
};
const vaults = {
  list: vi.fn(async () => [{ key: "home", name: "home", host: "127.0.0.1", mine: true, home: true, level: "write" as const }]),
  query: vi.fn(async (_k: string, q: { path?: string; outside?: string[] }) => {
    const all = recs.filter((r) => (!q.path || r.path.toLowerCase().startsWith(q.path.toLowerCase())) && !(q.outside ?? []).some((o) => r.path.toLowerCase().startsWith(o.toLowerCase())))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return { records: all.map(({ body: _b, ...r }) => r), more: false, read: all.length };
  }),
  get: vi.fn(async (_k: string, id: string) => { const r = recs.find((x) => x.id === id); if (!r) throw new Error("not_found"); return { ...r, links: linksOf(r) }; }),
  // as the shell answers an applet: a path another note holds is refused (core's 409), never written over
  create: vi.fn(async (_k: string, o: { path: string; body: string }) => {
    if (recs.some((x) => x.path.toLowerCase() === o.path.toLowerCase())) throw new Error("path_taken: another record is at its place now");
    const r = rec(`r-new-${recs.length}`, o.path, o.body, 0); recs.push(r); return { ...r };
  }),
  update: vi.fn(async (_k: string, id: string, c: { body?: string }) => { const r = recs.find((x) => x.id === id)!; if (c.body !== undefined) r.body = c.body; r.updatedAt = new Date().toISOString(); return { ...r }; }),
  types: vi.fn(async () => []),
  folders: vi.fn(async () => []),
  history: vi.fn(async () => [] as unknown[]),
  applets: vi.fn(async () => []),
  watch: () => () => {},
};
const kit = {
  ...KitParts, ...KitScreen, ...KitData, ...KitIcons, ...KitV2, ...KitNote, when,
  link: { parse: () => null, follow: vi.fn() },
  app: { open: vi.fn(), copy: vi.fn() },
  toast: () => {},
  ready: vi.fn(async () => ({ launch })),
  onLaunch: () => () => {}, onShown: () => () => {}, onFresh: () => () => {},
  onBack: () => () => {},
  vaults,
};
const saved = new Map<string, unknown>();
(globalThis as unknown as { parachute: unknown }).parachute = { saved: { get: (k: string) => saved.get(k), set: (k: string, v: unknown) => { if (v == null) saved.delete(k); else saved.set(k, v); } } };
const out = await loadFolderApplet("vault", (id) => (id === "react" ? React : id === "react/jsx-runtime" ? JSXRuntime : id === "parachute" ? kit : (() => { throw new Error(id); })()));
const Vault = out.default as React.ComponentType;

const ARCH = "Architecture Notes\n\n## Layers\n\nThe shell, the applets, the hub.\n\n## Open\n\n- [ ] Draw the sync diagram";
/** Write a new note's words and leave it with Done: the vault has them. */
const writeNew = async (words: string) => {
  launch = { vault: "home", show: "new" };
  render(<Vault />);
  const box = await screen.findByLabelText("The note's words");
  fireEvent.change(box, { target: { value: words } });
  await waitFor(() => expect(vaults.create).toHaveBeenCalled());
  await waitFor(() => expect(saved.has("draft:home:new")).toBe(false));
  cleanup();
};

beforeEach(() => { recs = []; launch = null; saved.clear(); vaults.create.mockClear(); });
afterEach(() => cleanup());

describe("New note is named by its first line", () => {
  it("'Architecture Notes' is kept at Notes/Architecture Notes: [[Architecture Notes]] finds it, and it lists the note that links to it", async () => {
    recs = [rec("r-plan", "Notes/Plan", "Plan\n\nRead [[Architecture Notes]] first.", 5)];
    await writeNew(ARCH);
    const made = recs.find((r) => r.body === ARCH)!;
    expect(made.path).toBe("Notes/Architecture Notes");

    // the link in Plan leads to it (drawn as a note that is there, and a tap opens it)
    launch = { vault: "home", record: "r-plan" };
    render(<Vault />);
    await screen.findByRole("article", { name: "Plan" });
    const wiki = () => [...screen.getByRole("article", { name: "Plan" }).querySelectorAll<HTMLAnchorElement>("a.wikilink")].find((x) => x.textContent === "Architecture Notes");
    await waitFor(() => expect(wiki()?.className).toMatch(/wikilink-resolved/));
    fireEvent.click(wiki()!);
    const arch = await screen.findByRole("article", { name: "Architecture Notes" });
    // its backlinks name Plan
    await waitFor(() => expect(within(arch).getAllByText("Plan").length).toBeGreaterThan(0));
  }, 20_000);

  it("a name already taken gets a number; a heading's # and marks a name can't hold go", async () => {
    recs = [rec("r-old", "Notes/Architecture Notes", "Architecture Notes\n\nOlder.", 5)];
    await writeNew(ARCH);
    expect(recs.map((r) => r.path)).toEqual(["Notes/Architecture Notes", "Notes/Architecture Notes 2"]);

    vaults.create.mockClear();
    await writeNew("# Trip: Lisbon / Porto?\n\nTrains first.");
    expect(recs.at(-1)!.path).toBe("Notes/Trip Lisbon Porto");
  }, 20_000);

  it("a pause in the middle of the first line doesn't name it: it is made once a line follows, with the whole line", async () => {
    launch = { vault: "home", show: "new" };
    render(<Vault />);
    const box = await screen.findByLabelText("The note's words");
    fireEvent.change(box, { target: { value: "Mee" } });
    await new Promise((r) => setTimeout(r, 1500));
    expect(vaults.create).not.toHaveBeenCalled();
    // (the words are on this device meanwhile)
    expect(saved.get("draft:home:new")).toBe("Mee");
    fireEvent.change(box, { target: { value: "Meeting with Ana about the budget\n" } });
    await waitFor(() => expect(vaults.create).toHaveBeenCalled());
    expect(recs.map((r) => r.path)).toEqual(["Notes/Meeting with Ana about the budget"]);
  }, 20_000);

  it("one line and then Done: made then, named by it", async () => {
    launch = { vault: "home", show: "new" };
    render(<Vault />);
    const box = await screen.findByLabelText("The note's words");
    fireEvent.change(box, { target: { value: "Call the plumber" } });
    await new Promise((r) => setTimeout(r, 1200));
    expect(vaults.create).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(recs.map((r) => r.path)).toEqual(["Notes/Call the plumber"]));
  }, 20_000);

  it("words brought back from a sitting before are written on as ever: made once their first line is finished", async () => {
    saved.set("draft:home:new", "Ring the");
    launch = { vault: "home", show: "new" };
    render(<Vault />);
    const box = await screen.findByLabelText("The note's words");
    expect(box).toHaveProperty("value", "Ring the");
    await new Promise((r) => setTimeout(r, 1200));
    expect(vaults.create).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: "Ring the vet about Bo\n" } });
    await waitFor(() => expect(recs.map((r) => r.path)).toEqual(["Notes/Ring the vet about Bo"]));
  }, 20_000);

  it("never an id: no 20-letter hex, no ULID in the path", async () => {
    await writeNew("Groceries\n\n- eggs");
    expect(recs[0].path).toBe("Notes/Groceries");
    for (const r of recs) expect(r.path).not.toMatch(/\/(?:[0-9a-f]{16,}|[0-9A-HJKMNP-TV-Z]{26})$/i);
  }, 20_000);
});

describe("A note drawn richly, its path an id", () => {
  const HEX = "Notes/3f9a2c41d07be6a1b2c3";
  const open = async (path: string, body: string) => {
    recs = [rec("r-x", path, body, 1)];
    launch = { vault: "home", record: "r-x" };
    render(<Vault />);
    await waitFor(() => expect(document.querySelector("article.rn")).not.toBeNull());
    return document.querySelector("article.rn") as HTMLElement;
  };

  it("its first line is its title, said once; the id is never drawn", async () => {
    const rn = await open(HEX, ARCH);
    expect(document.body.textContent).not.toContain("3f9a2c41d07be6a1b2c3");
    expect(rn.querySelector(".rn-title")?.textContent).toBe("Architecture Notes");
    expect(rn.textContent!.split("Architecture Notes").length - 1).toBe(1);
  }, 20_000);

  it("a ULID path too", async () => {
    await open("Notes/01KQ8Z3V5X7Y9A2B4C6D8E0F1G", ARCH);
    expect(document.body.textContent).not.toContain("01KQ8Z3V5X7Y9A2B4C6D8E0F1G");
    expect(document.querySelector(".rn-title")?.textContent).toBe("Architecture Notes");
  }, 20_000);

  it("words with no line to name them: no title at all, not the id", async () => {
    const rn = await open(HEX, "Picked up the frames from the shop and the glass is cracked on two of them, so they go back on Monday.\n\n- [ ] Call the shop");
    expect(document.body.textContent).not.toContain("3f9a2c41d07be6a1b2c3");
    expect(rn.querySelector(".rn-title")).toBeNull();
  }, 20_000);

  it("named by its first line (New note now): the title once, not again as the first words", async () => {
    const rn = await open("Notes/Architecture Notes", ARCH);
    expect(rn.querySelector(".rn-title")?.textContent).toBe("Architecture Notes");
    expect(rn.textContent!.split("Architecture Notes").length - 1).toBe(1);
  }, 20_000);
});
