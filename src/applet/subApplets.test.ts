// Sub-applets by path (T-721 Phase 3, audit 2.4 #1, docs/SUB-APPLETS.md): an applet record in another applet's folder
// is part of that one. No manifest key: the path says it. Never on the bar or under New; listed under its parent; opens
// as any applet, in its own frame with its own grant.
import { afterEach, describe, expect, it, vi } from "vitest";
import { discoverApplets, subFolders } from "./discovery";
import { readFiles } from "./resolveImports";
import { appletNote, fakeHub } from "./fakeHub.testlib";
import { appletsNow, forgetApplets, refreshApplets } from "./useApplets";
import { subjectOf } from "./grants";
import { appHref } from "./modules/app";
import { barNow, pinApplet, type Settings } from "../shell/homeSettings";
import { dropAllKept } from "../vault/readCache";
import { listVaults } from "../vault/store";
import { RECIPES } from "./fixtures";
import { embedsFrom } from "./pointers";
import { saveVault } from "../vault/store";
import { setWhose } from "../vault/whose";

afterEach(() => { for (const v of listVaults()) forgetApplets(v.key); vi.unstubAllGlobals(); dropAllKept(); localStorage.clear(); });

const row = (id: string, path: string, over: Record<string, unknown> = {}) => ({ id: `N-${id}`, path, tags: ["applet"], metadata: { applet: { ...RECIPES, id, name: id[0].toUpperCase() + id.slice(1) } }, ...over });
const parents = (rows: ReturnType<typeof row>[]) => Object.fromEntries(discoverApplets(rows, "home").entries.map((e) => [e.manifest.id, e.parent?.id ?? null]));

describe("which applets are sub-applets", () => {
  it("one beside a single-file applet's record, in its folder", () => {
    expect(parents([row("reading", "Parachute/Applets/Reading.tsx"), row("stats", "Parachute/Applets/Reading/Stats.tsx")])).toEqual({ reading: null, stats: "reading" });
  });
  it("one in the folder of a folder's main record (Reading/Reading, or Reading/index)", () => {
    expect(parents([row("reading", "Parachute/Applets/Reading/Reading.tsx"), row("stats", "Parachute/Applets/Reading/Stats.tsx")])).toEqual({ reading: null, stats: "reading" });
    expect(parents([row("reading", "Parachute/Applets/Reading/index.tsx"), row("stats", "Parachute/Applets/Reading/Stats.tsx")])).toEqual({ reading: null, stats: "reading" });
  });
  it("in the legacy Applets/ folder at a vault's top too, whatever the case", () => {
    expect(parents([row("reading", "Applets/Reading"), row("stats", "applets/reading/Stats")])).toEqual({ reading: null, stats: "reading" });
  });
  it("the nearest applet's, when folders nest", () => {
    expect(parents([row("reading", "Applets/Reading"), row("stats", "Applets/Reading/Stats"), row("week", "Applets/Reading/Stats/Week")])).toEqual({ reading: null, stats: "reading", week: "stats" });
  });
  it("not a sibling applet, nor one whose name starts the same, nor anything outside an Applets folder", () => {
    expect(parents([row("reading", "Applets/Reading"), row("readings", "Applets/Readings"), row("recipes", "Applets/Recipes")])).toEqual({ reading: null, readings: null, recipes: null });
    expect(parents([row("notes", "Notes"), row("inside", "Notes/Inside")])).toEqual({ notes: null, inside: null });
    expect(subFolders("Applets")).toEqual([]);
  });
  it("two main records of one folder don't hide each other: the first by path stays at the top", () => {
    expect(parents([row("reading", "Applets/Reading/Reading"), row("index", "Applets/Reading/index"), row("stats", "Applets/Reading/Stats")]))
      .toEqual({ reading: "index", index: null, stats: "index" });
  });
});

describe("a sub-applet is never a file of its parent", () => {
  const list = (rows: { path: string; extension: string; content: string; tags: string[] }[]) => async () => rows;
  it("Stats, tagged applet, in Reading's folder: not loaded as Reading's ./stats", async () => {
    const rows = [
      { path: "Parachute/Applets/Reading/shelf", extension: "tsx", content: "export const Shelf = 1;", tags: [] },
      { path: "Parachute/Applets/Reading/Stats", extension: "tsx", content: "export default function Stats() {}", tags: ["applet"] },
    ];
    const rec = { key: "home", vault: "home", issuer: "https://hub.example" } as never;
    const shelf = await readFiles(rec, `import { Shelf } from "./shelf";`, "Parachute/Applets/Reading.tsx", list(rows), "mine");
    expect(shelf.ok && shelf.imports.map((i) => i.id)).toEqual(["./shelf"]);
    const stats = await readFiles(rec, `import Stats from "./stats";`, "Parachute/Applets/Reading.tsx", list(rows), "mine");
    expect(stats.ok ? "loaded" : stats.error).toBe("it imports «./stats», and there is no Parachute/Applets/Reading/stats in home");
  });
});

describe("in the app", { timeout: 20_000 }, () => {
  const vault = () => fakeHub({ home: [
    appletNote("reading", "Parachute/Applets/Reading", "export default function Reading() { return null; }"),
    appletNote("stats", "Parachute/Applets/Reading/Stats", "export default function Stats() { return null; }"),
  ] });
  const settings = (applets: string[]): Settings => ({ bar: applets.map((applet) => ({ vault: "home", applet })), start: null, hubs: [], services: [], bundle: null });

  it("is read with its parent, and opens by its own address, with its own grant", async () => {
    const { recs } = vault();
    expect(await refreshApplets(recs.home, true)).toBe(true);
    const read = appletsNow(recs.home.key);
    if (read?.state !== "ok") throw new Error("not read");
    const stats = read.found.entries.find((e) => e.manifest.id === "stats")!;
    const reading = read.found.entries.find((e) => e.manifest.id === "reading")!;
    expect(stats.parent).toEqual({ noteId: reading.noteId, id: "reading", name: "Reading" });
    // app.open takes its address; the applet screen finds it there by its note, as any applet
    expect(appHref(`/v/${encodeURIComponent(recs.home.key)}/a/${encodeURIComponent(stats.noteId)}`)).toBe(true);
    expect(subjectOf(recs.home.key, stats.noteId)).not.toBe(subjectOf(recs.home.key, reading.noteId));
    expect(stats.keys.scope).not.toBe(reading.keys.scope);
  });

  it("is never a place on the bar, even pinned by hand, and can't be pinned", async () => {
    const { recs } = vault();
    await refreshApplets(recs.home, true);
    const bar = barNow(settings(["Parachute/Applets/Reading/Stats", "Parachute/Applets/Reading"]));
    expect(bar.pins.map((p) => p.name)).toEqual(["Reading"]);
    const read = appletsNow(recs.home.key);
    const stats = read?.state === "ok" ? read.found.entries.find((e) => e.manifest.id === "stats")! : null;
    await expect(pinApplet(recs.home.key, stats!.noteId, true)).rejects.toThrow("Stats is part of Reading, and opens from it.");
  });

  it("is never the home, even when the settings name it", async () => {
    const { recs } = vault();
    await refreshApplets(recs.home, true);
    expect(barNow({ ...settings([]), start: { vault: "home", applet: "Parachute/Applets/Reading/Stats" } }).start).toBeNull();
    expect(barNow({ ...settings([]), start: { vault: "home", applet: "Parachute/Applets/Reading" } }).start?.name).toBe("Reading");
  });
});

describe("a page's card names where an embedded applet comes from", () => {
  it("a pointer to someone else's applet counts, as a component's does", async () => {
    const rec = saveVault({ issuer: "https://techne.example", vault: "techne", tokenEndpoint: "https://techne.example/oauth/token", clientId: "c", accessToken: "t", refreshToken: "r", scope: "", addedAt: "" });
    setWhose(rec, "theirs");
    const pointer = (kind: "applet" | "component", id: string) => ({ noteId: `P-${id}`, path: `Parachute/From/techne.example/techne/${kind}-${id}`,
      pointer: { hub: "https://techne.example", vault: "techne", record: `R-${id}`, kind, id, name: id, code: "tsx:0" } }) as never;
    const host = { issuer: "https://hub.example", vault: "home" };
    expect(await embedsFrom(host, [{ record: "P-stats" }], [pointer("applet", "stats")])).toEqual(["techne at techne.example"]);
    expect(await embedsFrom(host, [{ record: "P-events" }], [pointer("component", "events")])).toEqual(["techne at techne.example"]);
  });
});
