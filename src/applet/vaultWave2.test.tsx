// Vault after Capture (T-593 Wave 2): what a person meets when a capture lands and when they read across notes.
// A capture saved to Inbox/ shows at the top of the newest-first notes (not folded away in a folder), with its first
// line said once; a [[wikilink]] followed and Back comes back to the note it was followed from; a wikilink to no note
// looks it and says so when tapped; Move renames; a new note's words kept on the device when its first save fails;
// a type of many fields reads as a list on a phone; Changes hides rows that changed nothing it can show, and has no
// back link of its own. Loads applets/vault.tsx as vaultFolders.test.tsx does, with the kit's real Note.
// @vitest-environment jsdom
import React from "react";
import * as JSXRuntime from "react/jsx-runtime";
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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

type R = { id: string; path: string; title: string; createdAt: string; updatedAt: string; types: string[]; tags: string[]; fields: Record<string, unknown>; body?: string; preview?: string;
  links?: { dir: "out" | "in"; id: string; path: string; relationship: string }[] };
const at = (mins: number) => new Date(Date.now() - mins * 60_000).toISOString();
const rec = (id: string, path: string, body: string, mins: number, more: Partial<R> = {}): R => ({ id, path, title: path.split("/").pop()!, body, preview: body.replace(/\s+/g, " ").slice(0, 120),
  createdAt: at(mins + 1), updatedAt: at(mins), types: [], tags: [], fields: {}, links: [], ...more });

let recs: R[] = [];
let launch: Record<string, unknown> | null = null;
const toasts: string[] = [];
/** the app's Back, held by the applet: the newest is what Back does, and its label what the bar says */
const backs: { f: () => void; l?: string }[] = [];
const pressBack = () => act(() => { backs[backs.length - 1].f(); });
const saved = new Map<string, unknown>();
const vaults = {
  list: vi.fn(async () => [{ key: "home", name: "home", host: "127.0.0.1", mine: true, home: true, level: "write" as const }]),
  query: vi.fn(async (_k: string, q: { path?: string; outside?: string[]; type?: string; limit?: number; offset?: number }) => {
    let all = recs.filter((r) => (!q.path || r.path.toLowerCase().startsWith(q.path.toLowerCase())) && !(q.outside ?? []).some((o) => r.path.toLowerCase().startsWith(o.toLowerCase())));
    if (q.type) all = all.filter((r) => r.types.includes(q.type!));
    all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return { records: all.map(({ body: _b, ...r }) => r), more: false, read: all.length };
  }),
  get: vi.fn(async (_k: string, id: string) => { const r = recs.find((x) => x.id === id); if (!r) throw new Error("not_found"); return { ...r }; }),
  create: vi.fn(),
  update: vi.fn(),
  move: vi.fn(async (_k: string, id: string, _u: string, to: string, folder: string, name?: string) => {
    const r = recs.find((x) => x.id === id)!;
    const path = `${folder ? `${folder}/` : ""}${name ?? r.path.split("/").pop()}`;
    Object.assign(r, { path, title: path.split("/").pop(), updatedAt: new Date().toISOString() });
    return { id, vault: to, path };
  }),
  types: vi.fn(async () => [{ name: "plant", kind: "type", count: 1, description: null, fields: { family: {}, sow: {}, harvest: {}, spacing: {}, water: {} } }]),
  folders: vi.fn(async () => {
    const by = new Map<string, number>();
    for (const r of recs) if (r.path.includes("/") && !r.types.length) { const f = r.path.split("/")[0]; by.set(f, (by.get(f) ?? 0) + 1); }
    return [...by].map(([name, count]) => ({ name, count }));
  }),
  history: vi.fn(async () => [] as unknown[]),
  compare: vi.fn(),
  changes: vi.fn(),
  applets: vi.fn(async () => []),
  watch: () => () => {},
};
const follow = vi.fn();
const kit = {
  ...KitParts, ...KitScreen, ...KitData, ...KitIcons, ...KitV2, ...KitNote, when,
  Link: ({ to, children }: { to: string; children: React.ReactNode }) => <a href={to}>{children}</a>,
  link: { parse: () => null, follow },
  app: { open: vi.fn(), copy: vi.fn() },
  toast: (text: string) => { toasts.push(text); },
  ready: vi.fn(async () => ({ launch })),
  onLaunch: () => () => {},
  onShown: () => () => {},
  onFresh: () => () => {},
  onBack: (f: () => void, l?: string) => { const h = { f, l }; backs.push(h); return () => { const i = backs.indexOf(h); if (i >= 0) backs.splice(i, 1); }; },
  vaults,
};
(globalThis as unknown as { parachute: unknown }).parachute = { saved: { get: (k: string) => saved.get(k), set: (k: string, v: unknown) => { if (v == null) saved.delete(k); else saved.set(k, v); } } };

const outside = (id: string) => (id === "react" ? React : id === "react/jsx-runtime" ? JSXRuntime : id === "parachute" ? kit : (() => { throw new Error(id); })());
const out = await loadFolderApplet("vault", outside);
const Vault = out.default as React.ComponentType;
/** The same applet with its working-rules screens switched on (helpers.tsx SHOW_WORKING_RULES_UI, T-657: off as shipped). */
const VaultRules = (await loadFolderApplet("vault", outside, "", (_k, src) => src.replace(/export const SHOW_WORKING_RULES_UI = (?:true|false);/, "export const SHOW_WORKING_RULES_UI = true;"))).default as React.ComponentType;

beforeEach(() => { recs = []; launch = null; toasts.length = 0; backs.length = 0; saved.clear(); vi.clearAllMocks(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("A capture in Vault", () => {
  it("a note in Inbox/ is among the newest notes, under Today, said to be in Inbox; Inbox is no folder folded away", async () => {
    recs = [
      rec("r-old", "Garden/Seed list", "Beans, peas", 600),
      rec("r-cap", "Inbox/Call the roofer about the flashing", "Call the roofer about the flashing", 1),
      rec("r-loose", "Wifi password", "hunter2", 30),
    ];
    render(<Vault />);
    const notes = await screen.findByRole("region", { name: "Notes" });
    const today = await within(notes).findByRole("region", { name: "Today" });
    const rows = [...today.querySelectorAll(".pa-row")];
    expect(rows[0].textContent).toContain("Call the roofer about the flashing");
    expect(rows[0].querySelector(".pa-row-meta")?.textContent).toBe("Inbox");
    expect(notes.querySelector('details.folder[data-folder="Inbox"]')).toBeNull();
    expect(notes.querySelector('details.folder[data-folder="Garden"]')).not.toBeNull();
  });

  it("opened, a capture named by its first words doesn't say them twice (no heading over its words)", async () => {
    recs = [rec("r-cap", "Inbox/Call the roofer about the flashing on the north side", "Call the roofer about the flashing on the north side today, before the rain\n\nLadder in the shed.", 1)];
    launch = { vault: "home", record: "r-cap" };
    render(<Vault />);
    const note = await screen.findByRole("article", { name: "Call the roofer about the flashing on the north side" });
    await within(note).findByText(/before the rain/);
    expect(note.querySelector("h2.pa-title")).toBeNull();
    // a note whose words don't start with its name keeps its name over them
    cleanup();
    recs = [rec("r-log", "Garden/Compost log", "Turned the pile on Sunday.", 1)];
    launch = { vault: "home", record: "r-log" };
    render(<Vault />);
    const log = await screen.findByRole("article", { name: "Compost log" });
    await waitFor(() => expect(log.querySelector("h2.pa-title")?.textContent).toBe("Compost log"));
  });
});

/** A wikilink in a note's words (not its row under Links). */
const wiki = (el: HTMLElement, text: string) => { const a = [...el.querySelectorAll<HTMLAnchorElement>("a.wikilink")].find((x) => x.textContent === text); if (!a) throw new Error(`no wikilink ${text}`); return a; };

describe("Reading across notes", () => {
  const A = () => rec("r-a", "Garden/Garden plan", "Sow early.\n\nSee [[Seed list]] and [[Nowhere yet]].", 5,
    { links: [{ dir: "out", id: "r-b", path: "Garden/Seed list", relationship: "wikilink" }] });
  const B = () => rec("r-b", "Garden/Seed list", "Beans, peas and squash.", 6, { links: [{ dir: "in", id: "r-a", path: "Garden/Garden plan", relationship: "wikilink" }] });

  it("a wikilink followed: Back comes back to the note it was followed from, not to the list", async () => {
    recs = [A(), B()];
    launch = { vault: "home", record: "r-a" };
    render(<Vault />);
    await screen.findByRole("article", { name: "Garden plan" });
    await waitFor(() => wiki(screen.getByRole("article", { name: "Garden plan" }), "Seed list"));
    const depth = backs.length;
    // (the link as drawn now: the note may have been drawn again since it was first found)
    fireEvent.click(wiki(screen.getByRole("article", { name: "Garden plan" }), "Seed list"));
    await screen.findByRole("article", { name: "Seed list" });
    // one more step held, named for the note it goes back to
    await waitFor(() => expect(backs.length).toBe(depth + 1));
    expect(backs[backs.length - 1].l).toBe("Garden plan");
    pressBack();
    await screen.findByRole("article", { name: "Garden plan" });
    await waitFor(() => expect(backs.length).toBe(depth));
    // and Back from there goes to the notes, as ever
    pressBack();
    await waitFor(() => expect(screen.queryByRole("article")).toBeNull());
  }, 15_000);

  it("a wikilink to no note is drawn as not there yet, and a tap says so", async () => {
    recs = [A(), B()];
    launch = { vault: "home", record: "r-a" };
    render(<Vault />);
    const a = await screen.findByRole("article", { name: "Garden plan" });
    const live = await waitFor(() => wiki(a, "Seed list"));
    const missing = wiki(a, "Nowhere yet");
    expect(live.className).toMatch(/wikilink-resolved/);
    expect(missing.className).toMatch(/wikilink-unresolved/);
    fireEvent.click(missing);
    expect(toasts).toContain("No note named “Nowhere yet” yet.");
    expect(screen.getByRole("article", { name: "Garden plan" })).toBeTruthy();
  });

  it("Move or rename gives a note a new name in its folder", async () => {
    recs = [B()];
    launch = { vault: "home", record: "r-b" };
    render(<Vault />);
    const b = await screen.findByRole("article", { name: "Seed list" });
    fireEvent.click(within(b).getByRole("button", { name: "Move or rename" }));
    const move = await within(b).findByRole("region", { name: "Move this note" });
    fireEvent.change(within(move).getByLabelText("Name"), { target: { value: "Seeds for 2027" } });
    fireEvent.click(within(move).getByRole("button", { name: "Move it" }));
    await waitFor(() => expect(vaults.move).toHaveBeenCalledWith("home", "r-b", expect.any(String), "home", "Garden", "Seeds for 2027"));
    await waitFor(() => expect(toasts).toContain("Renamed Seeds for 2027."));
  });

  it("moved to another folder with its name untouched, a name with marks a new one wouldn't have stays as it was", async () => {
    recs = [rec("r-m", "Garden/Meeting: Jan plan", "Agenda", 1)];
    launch = { vault: "home", record: "r-m" };
    render(<Vault />);
    const m = await screen.findByRole("article", { name: "Meeting: Jan plan" });
    fireEvent.click(within(m).getByRole("button", { name: "Move or rename" }));
    const move = await within(m).findByRole("region", { name: "Move this note" });
    fireEvent.change(within(move).getByLabelText("Folder"), { target: { value: "Work" } });
    fireEvent.click(within(move).getByRole("button", { name: "Move it" }));
    await waitFor(() => expect(vaults.move).toHaveBeenCalledWith("home", "r-m", expect.any(String), "home", "Work"));
    await waitFor(() => expect(toasts).toContain("Moved to Work."));
  });

  it("a note named by its first words (its path an id) has no Name to change: it stays named by them", async () => {
    recs = [rec("r-n", "Notes/3f9a2c41d07be6a1b2c3", "Bee course notes\n\nSmoke first.", 1, { title: "Bee course notes" })];
    launch = { vault: "home", record: "r-n" };
    render(<Vault />);
    const n = await screen.findByRole("article", { name: "Bee course notes" });
    fireEvent.click(within(n).getByRole("button", { name: "Move or rename" }));
    const move = await within(n).findByRole("region", { name: "Move this note" });
    expect(within(move).queryByLabelText("Name")).toBeNull();
    fireEvent.change(within(move).getByLabelText("Folder"), { target: { value: "Bees" } });
    fireEvent.click(within(move).getByRole("button", { name: "Move it" }));
    await waitFor(() => expect(vaults.move).toHaveBeenCalledWith("home", "r-n", expect.any(String), "home", "Bees"));
  });
});

describe("A new note's words, offline", () => {
  it("its first save fails: the words are kept on this device, back in the next new note, and gone once it is saved", async () => {
    vaults.create.mockRejectedValue(Object.assign(new Error("POST /api/notes → 502"), { status: 502 }));
    launch = { vault: "home", show: "new" };
    render(<Vault />);
    const box = await screen.findByLabelText("The note's words");
    // (a new note is made once its first line is finished: T-601)
    fireEvent.change(box, { target: { value: "Words written on the train\n" } });
    await waitFor(() => expect(saved.get("draft:home:new")).toBe("Words written on the train\n"));
    await screen.findByText(/Not saved yet/);
    // (leaving tries once more, still offline: refused too)
    cleanup();
    await waitFor(() => expect(vaults.create).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(toasts.some((t) => t.startsWith("Your new note wasn't saved"))).toBe(true));
    expect(saved.get("draft:home:new")).toBe("Words written on the train\n");

    // the next new note starts with them, and says so
    vaults.create.mockReset().mockImplementation(async (_k: string, o: { path: string; body: string }) => { const r = rec("r-new", o.path, o.body, 0); recs.push(r); return r; });
    render(<Vault />);
    // the box may draw before the kept draft is read back (a loaded CI runner): wait for the words, not the box
    await waitFor(() => expect(screen.getByLabelText("The note's words")).toHaveProperty("value", "Words written on the train\n"));
    expect(screen.getByText("Restored unsaved draft")).toBeTruthy();
    await waitFor(() => expect(vaults.create).toHaveBeenCalledWith("home", expect.objectContaining({ body: "Words written on the train\n" })));
    await waitFor(() => expect(saved.has("draft:home:new")).toBe(false));
  }, 20_000);

  it("its first save fails, and the network is back as it is left: leaving makes it, and the next new note starts empty", async () => {
    vaults.create.mockReset().mockRejectedValueOnce(Object.assign(new Error("POST /api/notes → 502"), { status: 502 }))
      .mockImplementation(async (_k: string, o: { path: string; body: string }) => { const r = rec("r-new", o.path, o.body, 0); recs.push(r); return r; });
    launch = { vault: "home", show: "new" };
    render(<Vault />);
    fireEvent.change(await screen.findByLabelText("The note's words"), { target: { value: "Words written on the train\n" } });
    await screen.findByText(/Not saved yet/);
    cleanup();
    await waitFor(() => expect(vaults.create).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(saved.has("draft:home:new")).toBe(false));

    render(<Vault />);
    expect(await screen.findByLabelText("The note's words")).toHaveProperty("value", "");
    expect(screen.queryByText("Restored unsaved draft")).toBeNull();
  }, 20_000);

  it("a note left while its first save is on its way, made after a newer new note has other words: that one keeps them", async () => {
    let finishFirst!: (r: R) => void;
    vaults.create.mockReset().mockImplementationOnce(() => new Promise<R>((res) => { finishFirst = res; }))
      .mockImplementation(async (_k: string, o: { path: string; body: string }) => { const r = rec("r-second", o.path, o.body, 0); recs.push(r); return r; });
    launch = { vault: "home", show: "new" };
    render(<Vault />);
    // (one line, not yet made: leaving makes it)
    fireEvent.change(await screen.findByLabelText("The note's words"), { target: { value: "First thought" } });
    await waitFor(() => expect(saved.get("draft:home:new")).toBe("First thought"));
    cleanup();
    await waitFor(() => expect(vaults.create).toHaveBeenCalledTimes(1));

    render(<Vault />);
    fireEvent.change(await screen.findByLabelText("The note's words"), { target: { value: "Second thought" } });
    await waitFor(() => expect(saved.get("draft:home:new")).toBe("Second thought"));
    await act(async () => { finishFirst(rec("r-first", "Notes/First thought", "First thought", 0)); });
    expect(saved.get("draft:home:new")).toBe("Second thought");
  }, 20_000);

  it("a note left while its first save is on its way, with more written meanwhile: once the vault has it all, no draft is left", async () => {
    let finish!: (r: R) => void;
    vaults.create.mockReset().mockImplementationOnce(() => new Promise<R>((res) => { finish = res; }));
    vaults.update.mockReset().mockImplementation(async (_k: string, id: string, o: { body: string }) => ({ ...rec(id, "Notes/Meeting", o.body, 0) }));
    launch = { vault: "home", show: "new" };
    render(<Vault />);
    const box = await screen.findByLabelText("The note's words");
    fireEvent.change(box, { target: { value: "Meeting\n" } });
    await waitFor(() => expect(vaults.create).toHaveBeenCalledTimes(1));
    fireEvent.change(box, { target: { value: "Meeting\nmore" } });
    await waitFor(() => expect(saved.get("draft:home:new")).toBe("Meeting\nmore"));
    cleanup();
    await act(async () => { finish(rec("r-m", "Notes/Meeting", "Meeting\n", 0)); });
    await waitFor(() => expect(vaults.update).toHaveBeenCalledWith("home", "r-m", expect.objectContaining({ body: "Meeting\nmore" })));
    await waitFor(() => expect(saved.has("draft:home:new")).toBe(false));
  }, 20_000);

  it("the same, but the vault refuses the words written meanwhile: no draft left to make a second note, and it says so", async () => {
    let finish!: (r: R) => void;
    vaults.create.mockReset().mockImplementationOnce(() => new Promise<R>((res) => { finish = res; }));
    vaults.update.mockReset().mockRejectedValue(Object.assign(new Error("PATCH /api/notes → 500"), { status: 500 }));
    launch = { vault: "home", show: "new" };
    render(<Vault />);
    const box = await screen.findByLabelText("The note's words");
    fireEvent.change(box, { target: { value: "Meeting\n" } });
    await waitFor(() => expect(vaults.create).toHaveBeenCalledTimes(1));
    fireEvent.change(box, { target: { value: "Meeting\nmore" } });
    await waitFor(() => expect(saved.get("draft:home:new")).toBe("Meeting\nmore"));
    cleanup();
    await act(async () => { finish(rec("r-m", "Notes/Meeting", "Meeting\n", 0)); });
    await waitFor(() => expect(toasts.some((t) => t.startsWith("Your last words weren't kept"))).toBe(true));
    expect(saved.has("draft:home:new")).toBe(false);
  }, 20_000);
});

describe("A type's records on a phone", () => {
  it("a type of more than three fields reads as a list; Table is still a tap away", async () => {
    const was = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: /max-width: 639px/.test(q), addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    try {
      recs = [rec("r-p", "Plants/Tomato", "", 1, { types: ["plant"], fields: { family: "nightshade", sow: "March", harvest: "August", spacing: "60 cm", water: "often" } })];
      launch = { vault: "home" };
      render(<Vault />);
      fireEvent.click(await screen.findByRole("button", { name: "Types and tables" }));
      fireEvent.click(await screen.findByText("plant"));
      await screen.findByText("Tomato");
      expect(screen.queryByRole("table")).toBeNull();
      expect(document.body.textContent).toContain("nightshade · March · August");
      fireEvent.click(screen.getByRole("button", { name: "Table" }));
      await screen.findByRole("table");
    } finally { window.matchMedia = was; }
  });
});

describe("The vault's working-rules type among its types (T-643)", () => {
  it("its plain skill before schema 34 reads as working rules, in the list and on its page; a skill type of the person's own as it is", async () => {
    const shown = async (rules: boolean, App: React.ComponentType = VaultRules) => {
      vaults.types.mockResolvedValue([{ name: "skill", kind: "type", count: 1, description: null, fields: { description: {} }, ...(rules ? { rules: true as const } : {}) }] as never);
      recs = [rec("r-s", "Guides/How we work", "Ask first.", 1, { types: ["skill"], fields: { description: "how" } })];
      launch = { vault: "home" };
      render(<App />);
      fireEvent.click(await screen.findByRole("button", { name: "Types and tables" }));
      // the list of types names it so (its records' line says the same of them: wordsOf)
      const said = rules && App === VaultRules ? "working rules" : "skill";
      const named = await screen.findByText(said, { selector: "button *, a *, li *, [role=button] *" }).catch(() => screen.findByText(said));
      const inList = named.textContent;
      fireEvent.click(named);
      const page = (await screen.findByRole("heading", { level: 1 })).textContent;
      cleanup();
      return { inList, page };
    };
    try {
      const legacy = await shown(true);
      expect(legacy.inList).toBe("working rules");
      expect(legacy.page).toBe("working rules");
      const own = await shown(false);
      expect(own.inList).toBe("skill");
      expect(own.page).toBe("skill");
      // as shipped, working rules hidden (T-657): the type as any other
      const hidden = await shown(true, Vault);
      expect(hidden.inList).toBe("skill");
      expect(hidden.page).toBe("skill");
    } finally { vaults.types.mockReset().mockImplementation(async () => [{ name: "plant", kind: "type", count: 1, description: null, fields: { family: {}, sow: {}, harvest: {}, spacing: {}, water: {} } }] as never); }
  });
});

describe("Search on a schema-34 vault (T-643)", () => {
  it("finds its working rules by their plain word, never their machine type", async () => {
    recs = [rec("r-s", "Guides/Tea", "Ask first.", 1, { types: ["parachute/skill"], ...({ shape: "v34" } as object) }), rec("r-p", "Plants/Tomato", "", 2, { types: ["plant"] })];
    launch = { vault: "home" };
    render(<Vault />);
    fireEvent.click(await screen.findByRole("button", { name: "Types and tables" }));
    fireEvent.change(await screen.findByRole("searchbox", { name: "Search home" }).catch(() => screen.findByLabelText("Search home")), { target: { value: "Tea" } });
    await screen.findByText("Tea");
    expect(document.body.textContent).toContain("skill");
    expect(document.body.textContent).not.toMatch(/parachute\//);
  });
});

describe("Parachute's own records on a schema-34 vault (T-643)", () => {
  it("are listed by name, never with their machine type", async () => {
    recs = [rec("r-t", "Parachute/Theme", "", 1, { types: ["parachute/theme"], ...({ own: true } as object) }), rec("r-p", "Plants/Tomato", "", 2, { types: ["plant"] })];
    launch = { vault: "home" };
    render(<Vault />);
    fireEvent.click(await screen.findByRole("button", { name: "Types and tables" }));
    fireEvent.click(await screen.findByRole("button", { name: "Parachute's own" }));
    await screen.findByText("Theme");
    expect(document.body.textContent).not.toMatch(/parachute\//);
  });
});

describe("Changes", () => {
  const change = { key: "r-c:0", id: "r-c", path: "Garden/Seed list", title: "Seed list", op: "changed", at: at(2), via: "key:claude", kind: "app", by: null, mine: false, who: "Claude (an app)", from: "key:claude", before: 0, after: null, gone: false, own: false, seen: at(2) };
  it("a change that altered nothing it can show says no more than what and when (no \"no difference\" row); the change opened closes with the app's Back", async () => {
    recs = [rec("r-c", "Garden/Seed list", "Beans", 2)];
    const side = { path: "Garden/Seed list", body: "Beans", fields: {} };
    vaults.changes.mockResolvedValue({ changes: [change], deletes: "shown", more: false });
    vaults.compare.mockResolvedValue({ before: side, after: side });
    launch = { vault: "home", show: "changes" };
    render(<Vault />);
    const row = await screen.findByRole("button", { name: /Changed Seed list: see what changed/ });
    await waitFor(() => expect(vaults.compare).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 50));
    expect(row.textContent).not.toMatch(/no difference/);
    expect(row.querySelector(".pa-row-meta")?.textContent).toBe("changed");
    const depth = backs.length;
    fireEvent.click(row);
    await screen.findByRole("article", { name: "Changed Seed list" });
    expect(screen.queryByRole("button", { name: /Close/ })).toBeNull();
    await waitFor(() => expect(backs.length).toBe(depth + 1));
    expect(backs[backs.length - 1].l).toBe("Changes");
    pressBack();
    await waitFor(() => expect(screen.queryByRole("article", { name: "Changed Seed list" })).toBeNull());
  });

  it("a note's History says what each version changed", async () => {
    recs = [rec("r-h", "Garden/Seed list", "Beans and peas", 2)];
    vaults.history.mockResolvedValue([{ ix: 0, at: at(3), via: "key:claude", who: "Claude (an app)" }]);
    vaults.compare.mockResolvedValue({ before: { path: "Garden/Seed list", body: "Beans", fields: {} }, after: { path: "Garden/Seed list", body: "Beans and peas", fields: {} } });
    launch = { vault: "home", record: "r-h" };
    render(<Vault />);
    const note = await screen.findByRole("article", { name: "Seed list" });
    fireEvent.click(within(note).getByText("Fields, history, sharing"));
    const version = await within(note).findByRole("button", { name: /Changed by Claude \(an app\)/ });
    await waitFor(() => expect(version.textContent).toMatch(/· the words$/));
  });

  it("a typed record's History, open by itself, reads nothing more until a version is tapped; then it says what each changed", async () => {
    recs = [rec("r-t", "Tasks/Seed order", "Beans and peas", 2, { types: ["task"] })];
    vaults.history.mockResolvedValue([{ ix: 1, at: at(3), via: "key:claude", who: "Claude (an app)" }, { ix: 0, at: at(4), via: "key:claude", who: "Claude (an app)" }]);
    vaults.compare.mockResolvedValue({ before: { path: "Tasks/Seed order", body: "Beans", fields: {} }, after: { path: "Tasks/Seed order", body: "Beans and peas", fields: {} } });
    launch = { vault: "home", record: "r-t" };
    render(<Vault />);
    const note = await screen.findByRole("article", { name: "Seed order" });
    const versions = await within(note).findAllByRole("button", { name: /Changed by Claude \(an app\)/ });
    await new Promise((r) => setTimeout(r, 50));
    expect(vaults.compare).not.toHaveBeenCalled();
    fireEvent.click(versions[0]);
    await waitFor(() => expect(within(note).getAllByRole("button", { name: /Changed by Claude \(an app\)/ })[1].textContent).toMatch(/· the words$/), { timeout: 3000 });
  });
});

describe("A new note written offline (T-679)", () => {
  it("is kept for later once: the saves after are changes laid on it, never a second note", async () => {
    const off = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const queue = vi.fn(async (_k: string, r: { id?: string; path?: string }) => ({ id: r.id ?? "01KQNEWNOTE000000000000000", path: r.path ?? "Notes/x", waiting: true as const }));
    (vaults as Record<string, unknown>).queue = queue;
    try {
      launch = { vault: "home", show: "new" };
      render(<Vault />);
      const box = await screen.findByLabelText("The note's words");
      // (a new note is made once its first line is finished: T-601)
      fireEvent.change(box, { target: { value: "Seed order\n" } });
      await waitFor(() => expect(queue).toHaveBeenCalledTimes(1));
      fireEvent.change(await screen.findByLabelText("The note's words"), { target: { value: "Seed order\n\nBeans, peas" } });
      await waitFor(() => expect(queue).toHaveBeenCalledTimes(2));
      const creates = queue.mock.calls.filter(([, r]) => !("id" in r));
      expect(creates).toHaveLength(1);
      expect(queue.mock.calls[1][1]).toMatchObject({ id: "01KQNEWNOTE000000000000000", body: "Seed order\n\nBeans, peas" });
      expect(vaults.create).not.toHaveBeenCalled();
    } finally {
      off.mockRestore();
      delete (vaults as Record<string, unknown>).queue;
    }
  }, 20_000);
});

describe("In-flight new-note save race (T-679)", () => {
  it("opening a new note while an earlier new note's create is in flight starts empty and does not create a duplicate", async () => {
    let finishFirst!: (r: R) => void;
    vaults.create.mockReset().mockImplementationOnce(() => new Promise<R>((res) => { finishFirst = res; }));
    launch = { vault: "home", show: "new" };
    render(<Vault />);
    fireEvent.change(await screen.findByLabelText("The note's words"), { target: { value: "Note A\nFirst line" } });
    await waitFor(() => expect(vaults.create).toHaveBeenCalledTimes(1));

    pressBack();
    fireEvent.click(await screen.findByRole("button", { name: "New note" }));
    const boxB = await screen.findByLabelText("The note's words");
    expect(boxB).toHaveProperty("value", "");
    expect(screen.queryByText("Restored unsaved draft")).toBeNull();
    // wait past the 800ms autosave delay: B must neither wipe A's in-flight draft nor trigger a duplicate create
    await act(async () => { await new Promise((r) => setTimeout(r, 1000)); });
    expect(vaults.create).toHaveBeenCalledTimes(1);
    expect(saved.get("draft:home:new")).toBe("Note A\nFirst line");

    const made = rec("r-a", "Notes/Note A", "Note A\nFirst line", 0);
    recs.push(made);
    await act(async () => { finishFirst(made); });
    await waitFor(() => expect(saved.has("draft:home:new")).toBe(false));
    expect(screen.getByLabelText("The note's words")).toHaveProperty("value", "");
    expect(vaults.create).toHaveBeenCalledTimes(1);
  }, 20_000);

  it("typing in a new note while an earlier new note's create is in flight is not clobbered or cleared when the first create resolves", async () => {
    let finishFirst!: (r: R) => void;
    vaults.create.mockReset()
      .mockImplementationOnce(() => new Promise<R>((res) => { finishFirst = res; }))
      .mockImplementation(async (_k: string, o: { path: string; body: string }) => { const r = rec("r-b", o.path, o.body, 0); recs.push(r); return r; });
    launch = { vault: "home", show: "new" };
    render(<Vault />);
    fireEvent.change(await screen.findByLabelText("The note's words"), { target: { value: "Note A\nBody" } });
    await waitFor(() => expect(vaults.create).toHaveBeenCalledTimes(1));

    pressBack();
    fireEvent.click(await screen.findByRole("button", { name: "New note" }));
    const boxB = await screen.findByLabelText("The note's words");
    expect(boxB).toHaveProperty("value", "");
    fireEvent.change(boxB, { target: { value: "Note B words" } });
    await waitFor(() => expect(saved.get("draft:home:new")).toBe("Note B words"));
    expect(saved.get("draft:home:new:1")).toBe("Note A\nBody");

    const madeA = rec("r-a", "Notes/Note A", "Note A\nBody", 0);
    recs.push(madeA);
    await act(async () => { finishFirst(madeA); });
    await waitFor(() => expect(saved.has("draft:home:new:1")).toBe(false));
    expect(screen.getByLabelText("The note's words")).toHaveProperty("value", "Note B words");
    expect(saved.get("draft:home:new")).toBe("Note B words");
    expect(vaults.create).toHaveBeenCalledTimes(1);

    pressBack();
    await waitFor(() => expect(vaults.create).toHaveBeenCalledWith("home", expect.objectContaining({ body: "Note B words" })));
    await waitFor(() => expect(saved.has("draft:home:new")).toBe(false));
  }, 20_000);

  it("if note A's in-flight create rejects while view B has its own words, B is untouched, the error is toasted, and A's words come back in the next new note", async () => {
    let failFirst!: (e: Error) => void;
    let aAttempts = 0;
    let rejectA = true;
    vaults.create.mockReset().mockImplementation(async (_k: string, o: { path: string; body: string }) => {
      if (o.body === "Note A\nUnsaved" && rejectA) {
        aAttempts++;
        if (aAttempts === 1) return new Promise<R>((_res, rej) => { failFirst = rej; });
        throw Object.assign(new Error("POST /api/notes → 502"), { status: 502 });
      }
      const r = rec(`r-${recs.length + 1}`, o.path, o.body, 0);
      recs.push(r);
      return r;
    });
    launch = { vault: "home", show: "new" };
    render(<Vault />);
    fireEvent.change(await screen.findByLabelText("The note's words"), { target: { value: "Note A\nUnsaved" } });
    await waitFor(() => expect(vaults.create).toHaveBeenCalledTimes(1));

    pressBack();
    fireEvent.click(await screen.findByRole("button", { name: "New note" }));
    const boxB = await screen.findByLabelText("The note's words");
    expect(boxB).toHaveProperty("value", "");
    fireEvent.change(boxB, { target: { value: "Note B draft" } });
    await waitFor(() => expect(saved.get("draft:home:new")).toBe("Note B draft"));

    await act(async () => { failFirst(Object.assign(new Error("POST /api/notes → 502"), { status: 502 })); });
    await waitFor(() => expect(aAttempts).toBe(2));
    await waitFor(() => expect(toasts.filter((t) => t.startsWith("Your new note wasn't saved")).length).toBeGreaterThanOrEqual(2));
    expect(screen.getByLabelText("The note's words")).toHaveProperty("value", "Note B draft");
    expect(saved.get("draft:home:new")).toBe("Note B draft");
    expect(saved.get("draft:home:new:1")).toBe("Note A\nUnsaved");

    rejectA = false;
    pressBack();
    await waitFor(() => expect(vaults.create).toHaveBeenCalledWith("home", expect.objectContaining({ body: "Note B draft" })));
    await waitFor(() => expect(saved.has("draft:home:new")).toBe(false));

    fireEvent.click(await screen.findByRole("button", { name: "New note" }));
    await waitFor(() => expect(screen.getByLabelText("The note's words")).toHaveProperty("value", "Note A\nUnsaved"));
    expect(screen.getByText("Restored unsaved draft")).toBeTruthy();
    await waitFor(() => expect(saved.has("draft:home:new:1")).toBe(false));
    pressBack();
    await waitFor(() => expect(recs.some((r) => r.body === "Note A\nUnsaved")).toBe(true));
    await waitFor(() => expect(saved.has("draft:home:new")).toBe(false));
  }, 20_000);

  it("if note A's in-flight create rejects while view B is open and empty, B stays empty and later typing in B preserves A's failed words", async () => {
    let failFirst!: (e: Error) => void;
    let aAttempts = 0;
    let rejectA = true;
    vaults.create.mockReset().mockImplementation(async (_k: string, o: { path: string; body: string }) => {
      if (o.body === "Note A\nKeep me" && rejectA) {
        aAttempts++;
        if (aAttempts === 1) return new Promise<R>((_res, rej) => { failFirst = rej; });
        throw Object.assign(new Error("POST /api/notes → 502"), { status: 502 });
      }
      const r = rec(`r-${recs.length + 1}`, o.path, o.body, 0);
      recs.push(r);
      return r;
    });
    launch = { vault: "home", show: "new" };
    render(<Vault />);
    fireEvent.change(await screen.findByLabelText("The note's words"), { target: { value: "Note A\nKeep me" } });
    await waitFor(() => expect(vaults.create).toHaveBeenCalledTimes(1));

    pressBack();
    fireEvent.click(await screen.findByRole("button", { name: "New note" }));
    const boxB = await screen.findByLabelText("The note's words");
    expect(boxB).toHaveProperty("value", "");

    await act(async () => { failFirst(Object.assign(new Error("POST /api/notes → 502"), { status: 502 })); });
    await waitFor(() => expect(aAttempts).toBe(2));
    await waitFor(() => expect(toasts.filter((t) => t.startsWith("Your new note wasn't saved")).length).toBeGreaterThanOrEqual(2));
    expect(screen.getByLabelText("The note's words")).toHaveProperty("value", "");
    expect(screen.queryByText("Restored unsaved draft")).toBeNull();

    fireEvent.change(boxB, { target: { value: "Note B fresh" } });
    await waitFor(() => expect(saved.get("draft:home:new")).toBe("Note B fresh"));
    expect(saved.get("draft:home:new:1")).toBe("Note A\nKeep me");

    rejectA = false;
    pressBack();
    await waitFor(() => expect(vaults.create).toHaveBeenCalledWith("home", expect.objectContaining({ body: "Note B fresh" })));
    await waitFor(() => expect(saved.has("draft:home:new")).toBe(false));

    fireEvent.click(await screen.findByRole("button", { name: "New note" }));
    await waitFor(() => expect(screen.getByLabelText("The note's words")).toHaveProperty("value", "Note A\nKeep me"));
    await waitFor(() => expect(saved.has("draft:home:new:1")).toBe(false));
    pressBack();
    await waitFor(() => expect(recs.some((r) => r.body === "Note A\nKeep me")).toBe(true));
    await waitFor(() => expect(saved.has("draft:home:new")).toBe(false));
  }, 20_000);

  it("in wide layout, clicking New note directly while an unsaved single-line note is open starts B empty and saves A once", async () => {
    const was = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: /min-width: 900px/.test(q), addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    try {
      let finishFirst!: (r: R) => void;
      vaults.create.mockReset().mockImplementationOnce(() => new Promise<R>((res) => { finishFirst = res; }));
      launch = { vault: "home", show: "new" };
      render(<Vault />);
      fireEvent.change(await screen.findByLabelText("The note's words"), { target: { value: "Single line A" } });
      await waitFor(() => expect(saved.get("draft:home:new")).toBe("Single line A"));

      fireEvent.click(screen.getByRole("button", { name: "New note" }));
      await waitFor(() => expect(vaults.create).toHaveBeenCalledTimes(1));
      expect(vaults.create).toHaveBeenCalledWith("home", expect.objectContaining({ body: "Single line A" }));
      expect(screen.getByLabelText("The note's words")).toHaveProperty("value", "");
      expect(screen.queryByText("Restored unsaved draft")).toBeNull();

      const made = rec("r-single", "Notes/Single line A", "Single line A", 0);
      recs.push(made);
      await act(async () => { finishFirst(made); });
      await waitFor(() => expect(saved.has("draft:home:new")).toBe(false));
      expect(screen.getByLabelText("The note's words")).toHaveProperty("value", "");
      expect(vaults.create).toHaveBeenCalledTimes(1);
    } finally { window.matchMedia = was; }
  }, 20_000);

  it("several earlier notes' failed words are each kept in a place of their own, and come back one New note at a time", async () => {
    const fails: ((e: Error) => void)[] = [];
    vaults.create.mockReset().mockImplementation(() => new Promise<R>((_res, rej) => { fails.push(rej); }));
    launch = { vault: "home", show: "new" };
    render(<Vault />);
    for (const [n, text] of ["One", "Two", "Three"].entries()) {
      if (n) fireEvent.click(await screen.findByRole("button", { name: "New note" }));
      const box = await screen.findByLabelText("The note's words");
      expect(box).toHaveProperty("value", "");
      fireEvent.change(box, { target: { value: text } });
      pressBack();
      await waitFor(() => expect(fails).toHaveLength(n + 1));
    }
    const kept = () => [...saved].filter(([k]) => k.startsWith("draft:home:new")).map(([, w]) => w).sort();
    expect(kept()).toEqual(["One", "Three", "Two"]);
    await act(async () => { for (const f of fails) f(Object.assign(new Error("POST /api/notes → 502"), { status: 502 })); });
    await waitFor(() => expect(toasts).toHaveLength(3));
    expect(toasts[0]).toMatch(/^Your new note wasn't saved: .*\. Its words come back in a new note\.$/);
    expect(kept()).toEqual(["One", "Three", "Two"]);

    vaults.create.mockReset().mockImplementation(async (_k: string, o: { path: string; body: string }) => { const r = rec(`r-${o.body}`, o.path, o.body, 0); recs.push(r); return r; });
    for (let n = 1; n <= 3; n++) {
      fireEvent.click(await screen.findByRole("button", { name: "New note" }));
      await screen.findByText("Restored unsaved draft");
      pressBack();
      await waitFor(() => expect(recs).toHaveLength(n));
      await waitFor(() => expect(kept()).toHaveLength(3 - n));
    }
    expect(recs.map((r) => r.body).sort()).toEqual(["One", "Three", "Two"]);
    fireEvent.click(await screen.findByRole("button", { name: "New note" }));
    expect(await screen.findByLabelText("The note's words")).toHaveProperty("value", "");
  }, 20_000);

  it("with no place left to move an earlier note's words to, they stay where they are: none is written over", async () => {
    for (let n = 1; n <= 32; n++) saved.set(`draft:home:new:${n}`, `Kept ${n}`);
    let failFirst!: (e: Error) => void;
    vaults.create.mockReset().mockImplementationOnce(() => new Promise<R>((_res, rej) => { failFirst = rej; }))
      .mockImplementation(async (_k: string, o: { path: string; body: string }) => { const r = rec("r-b", o.path, o.body, 0); recs.push(r); return r; });
    saved.set("draft:home:new", "Note A");
    launch = { vault: "home", show: "new" };
    render(<Vault />);
    await screen.findByText("Restored unsaved draft");
    pressBack();
    await waitFor(() => expect(vaults.create).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByRole("button", { name: "New note" }));
    fireEvent.change(await screen.findByLabelText("The note's words"), { target: { value: "Note B" } });
    pressBack();
    await waitFor(() => expect(recs.map((r) => r.body)).toEqual(["Note B"]));
    await act(async () => { failFirst(Object.assign(new Error("POST /api/notes → 502"), { status: 502 })); });
    await waitFor(() => expect(toasts).toHaveLength(1));
    expect(saved.get("draft:home:new")).toBe("Note A");
    for (let n = 1; n <= 32; n++) expect(saved.get(`draft:home:new:${n}`)).toBe(`Kept ${n}`);
  }, 20_000);
});
