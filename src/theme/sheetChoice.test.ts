// Whether the theme's stylesheet runs on this device (sheetChoice.ts, Fable §3.4): the pure choice, then the store as the
// app uses it (store.ts: the note as read, what this device keeps in localStorage, Preview and Keep, Daylight, "Built-in
// look here", a restart), and what reaches the shell's document and the frames.
// @vitest-environment jsdom
import type { Note } from "@openparachute/surface-client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createElement, useEffect } from "react";
import { act, render } from "@testing-library/react";
import { atStart, chooseSheet, declinedHere, keptHere, runningNow, sessionEnded, type SheetFacts } from "./sheetChoice";
import { VAULTS_KEY } from "../vault/store";
import { WHOSE_KEY } from "../vault/whose";
import {
  SHEET_KEY,
  THEME_KEY,
  _changeThemeForTest,
  _resetThemeStoreForTest,
  _takeThemeRowsForTest,
  applyToDocument,
  endPreview,
  keepPreview,
  personalThemeNow,
  previewNoteSheet,
  setBuiltInHere,
  setPreviewShowing,
  setScreen,
  sheetFrameShown,
  sheetChoiceNow,
  sheetCssNow,
  sheetRunsNow,
  sheetStatusNow,
  startPreview,
  tokensNow,
  turnSheetOffHere,
} from "./store";
import { THEME_BODY, THEME_PATH, THEME_TAG, keepLookOnClient, type LookVaultClient } from "./lookRecords";
import { sha256Hex, sheetSourceOf } from "./sheet";
import { frameHead, SHEET_ID } from "../kit/frameCss";
import { frameDocument } from "../shell/frameDoc";
import { asksFirst } from "../shell/frameDeps";

// ── the choice, pure ──

const facts = (o: Partial<SheetFacts> = {}): SheetFacts => ({ home: "home", noteHash: "N", here: {}, preview: null, builtIn: false, daylight: false, ...o });
const KEPT_N = { vault: "home", hash: "N", raw: {}, source: "a{}" };
const KEPT_K = { vault: "home", hash: "K", raw: { look: "ink" }, source: "b{}" };

describe("chooseSheet", () => {
  it("(a) a sheet neither kept nor previewed here does not run, and the line asks", () => {
    expect(chooseSheet(facts())).toEqual({ look: "note", run: null, ask: "changed" });
  });
  it("a note with no sheet: its look, live, and nothing asked", () => {
    expect(chooseSheet(facts({ noteHash: null, here: { kept: KEPT_K } }))).toEqual({ look: "note", run: null, ask: null });
  });
  it("the note's sheet is the one kept here: it runs, with the note's dials", () => {
    expect(chooseSheet(facts({ here: { kept: KEPT_N } }))).toEqual({ look: "note", run: "note", ask: null });
  });
  it("(e) another sheet than the one kept here: the whole kept look runs, and the line asks", () => {
    expect(chooseSheet(facts({ here: { kept: KEPT_K } }))).toEqual({ look: "kept", run: "kept", ask: "changed" });
  });
  it("what another vault kept here counts for nothing", () => {
    expect(chooseSheet(facts({ here: { kept: { ...KEPT_N, vault: "other" } } }))).toEqual({ look: "note", run: null, ask: "changed" });
    expect(chooseSheet(facts({ home: null, here: { kept: KEPT_N } }))).toEqual({ look: "note", run: null, ask: null });
  });
  it("turned off here: no sheet and no question, until the note's sheet changes", () => {
    expect(chooseSheet(facts({ here: { declined: { vault: "home", hash: "N" } } }))).toEqual({ look: "note", run: null, ask: null });
    expect(chooseSheet(facts({ noteHash: "M", here: { declined: { vault: "home", hash: "N" } } })).ask).toBe("changed");
  });
  it("a preview is the person's own tap: its sheet runs, or none, whatever is kept", () => {
    expect(chooseSheet(facts({ preview: { hash: "P" } })).run).toBe("preview");
    expect(chooseSheet(facts({ here: { kept: KEPT_N }, preview: { hash: null } })).run).toBe(null);
  });
  it("(b) Daylight and Built-in look here send no sheet, kept or previewed", () => {
    expect(chooseSheet(facts({ here: { kept: KEPT_N }, daylight: true })).run).toBe(null);
    expect(chooseSheet(facts({ here: { kept: KEPT_K }, daylight: true })).run).toBe(null);
    expect(chooseSheet(facts({ preview: { hash: "P" }, daylight: true })).run).toBe(null);
    expect(chooseSheet(facts({ here: { kept: KEPT_N }, builtIn: true })).run).toBe(null);
    expect(chooseSheet(facts({ preview: { hash: "P" }, builtIn: true })).run).toBe(null);
  });
  it("a kept sheet showing when the app stopped runs no more until kept again, and the line says so", () => {
    let here = runningNow({ kept: KEPT_N }, "N");
    expect(here.starting).toBe("N");
    here = atStart(here);
    expect(chooseSheet(facts({ here }))).toEqual({ look: "note", run: null, ask: "stopped" });
    here = keptHere(here, KEPT_N);
    expect(chooseSheet(facts({ here })).run).toBe("note");
  });
  it("a sheet that has seen a session through is not marked again", () => {
    const here = sessionEnded(runningNow({ kept: KEPT_N }, "N"));
    expect(here).toMatchObject({ proven: "N", starting: undefined });
    expect(runningNow(here, "N")).toBe(here);
    expect(atStart(here)).toBe(here);
  });
  it("turning off the sheet kept here forgets it, so it can't run as the kept look", () => {
    const here = declinedHere({ kept: KEPT_N }, "home", "N");
    expect(here.kept).toBeUndefined();
    expect(chooseSheet(facts({ here })).run).toBe(null);
  });
});

// ── the store ──

const HOME = { key: "home", issuer: "https://hub.example", vault: "home", tokenEndpoint: "https://hub.example/token", clientId: "cid", accessToken: "tok", scope: "vault:home:write", addedAt: "2026-12-01T00:00:00Z" };
const PAPER = { look: "paper", scheme: "light", accent: "terracotta", corners: "soft", density: "regular", motion: "flowing", daylight: false };
const INK = { ...PAPER, look: "ink" };
const SHEET_A = ".pa-card{box-shadow:0 18px 40px -22px rgb(0 0 0 / .35)}";
const SHEET_B = ".pa-card{outline:3px solid hotpink}";
const HOSTILE = `.pa-card{color:red}a{background:url(https://evil.example/x)}@import "https://evil.example/y";`;
const body = (css: string) => `A warmer look.\n\n\`\`\`css\n${css}\n\`\`\`\n`;
const noteRow = (raw: Record<string, unknown>, content: string | undefined): Note => ({ id: "t1", path: THEME_PATH, tags: [THEME_TAG], metadata: { theme: raw }, ...(content !== undefined ? { content } : {}), createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-19T00:00:00Z" } as Note);

/** One device: its storage holds the vault, and the theme note as last read (with its stylesheet's source). */
function device(note: { raw: Record<string, unknown>; sheet: string } | null, extra: Record<string, string> = {}) {
  localStorage.clear();
  localStorage.setItem(VAULTS_KEY, JSON.stringify([HOME]));
  localStorage.setItem(WHOSE_KEY, JSON.stringify({ whose: { "https://hub.example home": "mine" }, ask: [] }));
  if (note) localStorage.setItem(THEME_KEY, JSON.stringify({ vault: "home", theme: note.raw, noteId: "t1", ...(note.sheet ? { sheet: note.sheet } : {}) }));
  for (const [k, v] of Object.entries(extra)) localStorage.setItem(k, v);
  _resetThemeStoreForTest();
}
/** The app starts again on this device: memory gone, its storage as it was. */
const restart = () => _resetThemeStoreForTest();
const runsSheet = (css: string) => sheetCssNow().includes(css.slice(1, 12));
/** The app goes to the background (a session seen through: a kept sheet's first-session mark goes). */
function background() {
  Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
}

beforeEach(() => { endPreview(); setBuiltInHere(false); });
afterEach(() => { endPreview(); setBuiltInHere(false); localStorage.clear(); restart(); });

describe("the stylesheet on a device (store.ts)", () => {
  it("(a) an AI writes a sheet straight into Parachute/Theme: it does not run here, and the line asks", () => {
    device({ raw: PAPER, sheet: "" });
    expect(sheetCssNow()).toBe("");
    _takeThemeRowsForTest("home", [noteRow(PAPER, body(SHEET_A))]);
    expect(sheetCssNow()).toBe("");
    expect(sheetChoiceNow().ask).toBe("changed");
    expect(sheetRunsNow()).toBe(false);
  });

  it("(a) it runs while previewed here (Preview, not Mine), and only then; Keep keeps it here", async () => {
    device({ raw: PAPER, sheet: SHEET_A });
    previewNoteSheet();
    expect(runsSheet(SHEET_A)).toBe(true);
    expect(sheetCssNow().startsWith("@layer parachute.theme{")).toBe(true);
    setPreviewShowing("mine");
    expect(sheetCssNow()).toBe("");
    setPreviewShowing("preview");
    endPreview();
    expect(sheetCssNow()).toBe("");
    previewNoteSheet();
    await keepPreview();
    expect(runsSheet(SHEET_A)).toBe(true);
    expect(sheetChoiceNow()).toEqual({ look: "note", run: "note", ask: null });
    // kept by its hash, on this device
    expect(JSON.parse(localStorage.getItem(SHEET_KEY)!).kept).toMatchObject({ vault: "home", hash: sha256Hex(SHEET_A), source: SHEET_A });
  });

  it("(b) Daylight sends no sheet, the screen's choice or the theme's dial; nor Built-in look here", async () => {
    device({ raw: PAPER, sheet: SHEET_A });
    previewNoteSheet();
    await keepPreview();
    expect(runsSheet(SHEET_A)).toBe(true);
    setScreen("daylight");
    expect(tokensNow().daylight).toBe("true");
    expect(sheetCssNow()).toBe("");
    setScreen("theme");
    expect(runsSheet(SHEET_A)).toBe(true);
    setBuiltInHere(true);
    expect(sheetCssNow()).toBe("");
    setBuiltInHere(false);
    expect(runsSheet(SHEET_A)).toBe(true);
    // the note's own Daylight dial
    _takeThemeRowsForTest("home", [noteRow({ ...PAPER, daylight: true }, body(SHEET_A))]);
    expect(sheetCssNow()).toBe("");
    // and a preview in Daylight
    previewNoteSheet();
    expect(sheetCssNow()).toBe("");
  });

  it("(d) a kept look survives a restart, offline: the note as last read and the hash kept here", async () => {
    device({ raw: PAPER, sheet: SHEET_A });
    previewNoteSheet();
    await keepPreview();
    // a session seen through (the app went to the background), then the app starts again with no vault to reach
    background();
    restart();
    expect(runsSheet(SHEET_A)).toBe(true);
    expect(sheetChoiceNow().ask).toBe(null);
  });

  it("(e) a second device keeps its own kept look until Keep there", async () => {
    // device B kept look A (Paper with SHEET_A)
    device({ raw: PAPER, sheet: SHEET_A });
    previewNoteSheet();
    await keepPreview();
    background();
    const bKept = localStorage.getItem(SHEET_KEY)!;
    // device A kept look B (Ink with SHEET_B) and wrote it into the note; B reads the note
    _takeThemeRowsForTest("home", [noteRow(INK, body(SHEET_B))]);
    expect(runsSheet(SHEET_A)).toBe(true);
    expect(runsSheet(SHEET_B)).toBe(false);
    expect(personalThemeNow().theme.look).toBe("paper");
    expect(sheetChoiceNow()).toEqual({ look: "kept", run: "kept", ask: "changed" });
    // still so after a restart, offline
    device({ raw: INK, sheet: SHEET_B }, { [SHEET_KEY]: bKept });
    expect(runsSheet(SHEET_A)).toBe(true);
    expect(personalThemeNow().theme.look).toBe("paper");
    // B previews the note's look and keeps it: now B draws it
    previewNoteSheet();
    expect(runsSheet(SHEET_B)).toBe(true);
    await keepPreview();
    expect(runsSheet(SHEET_B)).toBe(true);
    expect(personalThemeNow().theme.look).toBe("ink");
    expect(sheetChoiceNow().ask).toBe(null);
  });

  it("the note's dials change live under the sheet kept here (\"make the accent sage\")", async () => {
    device({ raw: PAPER, sheet: SHEET_A });
    previewNoteSheet();
    await keepPreview();
    _takeThemeRowsForTest("home", [noteRow({ ...PAPER, accent: "sage" }, body(SHEET_A))]);
    expect(personalThemeNow().theme.accent).toBe("sage");
    expect(runsSheet(SHEET_A)).toBe(true);
    expect(JSON.parse(localStorage.getItem(SHEET_KEY)!).kept.raw.accent).toBe("sage");
  });

  it("a row read without its body keeps the sheet last read of the same note", async () => {
    device({ raw: PAPER, sheet: SHEET_A });
    previewNoteSheet();
    await keepPreview();
    _takeThemeRowsForTest("home", [noteRow({ ...PAPER, accent: "sage" }, undefined)]);
    expect(runsSheet(SHEET_A)).toBe(true);
    // and a body read with none takes the sheet away
    _takeThemeRowsForTest("home", [noteRow(PAPER, THEME_BODY)]);
    expect(sheetCssNow()).toBe("");
    expect(sheetChoiceNow().ask).toBe(null);
  });

  it("Off on this device: no sheet, no question; a changed sheet asks again", async () => {
    device({ raw: PAPER, sheet: SHEET_A });
    previewNoteSheet();
    await keepPreview();
    turnSheetOffHere();
    expect(sheetCssNow()).toBe("");
    expect(sheetStatusNow().off).toBe(true);
    expect(sheetChoiceNow().ask).toBe(null);
    _takeThemeRowsForTest("home", [noteRow(PAPER, body(SHEET_B))]);
    expect(sheetChoiceNow().ask).toBe("changed");
  });

  it("a kept sheet showing when the app stopped is off at the next start, and the line says so", async () => {
    device({ raw: PAPER, sheet: SHEET_A });
    previewNoteSheet();
    await keepPreview();
    sheetFrameShown(); // an applet's screen, with the sheet
    expect(JSON.parse(localStorage.getItem(SHEET_KEY)!).starting).toBe(sha256Hex(SHEET_A));
    restart(); // it never left that screen or went to the background: the app stopped while it showed
    expect(sheetCssNow()).toBe("");
    expect(sheetChoiceNow().ask).toBe("stopped");
    previewNoteSheet();
    await keepPreview();
    expect(runsSheet(SHEET_A)).toBe(true);
  });

  it("quitting with no frame of the sheet on screen, or after leaving one, is no stop (a desktop quit fires no pagehide)", async () => {
    device({ raw: PAPER, sheet: SHEET_A });
    previewNoteSheet();
    await keepPreview();
    expect(localStorage.getItem(SHEET_KEY)).not.toMatch(/starting/); // kept from Settings: nothing showed it yet
    restart();
    expect(sheetChoiceNow()).toEqual({ look: "note", run: "note", ask: null });
    const leave = sheetFrameShown();
    expect(JSON.parse(localStorage.getItem(SHEET_KEY)!).starting).toBe(sha256Hex(SHEET_A));
    leave(); // back to the list: the mark goes, unproven
    expect(localStorage.getItem(SHEET_KEY)).not.toMatch(/starting|proven/);
    restart(); // quit from the list
    expect(sheetChoiceNow().ask).toBe(null);
    // the app goes to the background with it drawn: proven, and not marked again
    sheetFrameShown();
    background();
    expect(JSON.parse(localStorage.getItem(SHEET_KEY)!)).toMatchObject({ proven: sha256Hex(SHEET_A) });
    sheetFrameShown();
    restart(); // quit straight from the applet's screen
    expect(sheetChoiceNow().ask).toBe(null);
    expect(runsSheet(SHEET_A)).toBe(true);
  });

  it("the page told it closes (a reload, a tab closed) with the sheet showing: proven, nothing asked at the next start", async () => {
    device({ raw: PAPER, sheet: SHEET_A });
    previewNoteSheet();
    await keepPreview();
    restart();
    sheetFrameShown();
    dispatchEvent(new Event("pagehide"));
    expect(JSON.parse(localStorage.getItem(SHEET_KEY)!)).toMatchObject({ proven: sha256Hex(SHEET_A) });
    restart();
    expect(sheetChoiceNow().ask).toBe(null);
  });

  it("shown, left, shown again and the app stops: the sheet is off at the next start (leaving proves nothing)", async () => {
    device({ raw: PAPER, sheet: SHEET_A });
    previewNoteSheet();
    await keepPreview();
    restart();
    sheetFrameShown()(); // an applet's frame, read again or left
    sheetFrameShown(); // shown again, and it hangs the app
    restart();
    expect(sheetChoiceNow().ask).toBe("stopped");
    expect(sheetCssNow()).toBe("");
  });

  it("a frame made again (its key changed) keeps the mark; leaving its screen clears it, unproven", async () => {
    device({ raw: PAPER, sheet: SHEET_A });
    previewNoteSheet();
    await keepPreview();
    restart();
    // an applet's screen whose frame is keyed on what it reads, as AppletScreen's is
    const Frame = () => { useEffect(() => sheetFrameShown(), []); return null; };
    const screen = (k: string | null) => (k ? createElement(Frame, { key: k }) : null);
    const view = render(screen("pick-1"));
    expect(JSON.parse(localStorage.getItem(SHEET_KEY)!).starting).toBe(sha256Hex(SHEET_A));
    await act(async () => { view.rerender(screen("pick-2")); });
    expect(JSON.parse(localStorage.getItem(SHEET_KEY)!)).toMatchObject({ starting: sha256Hex(SHEET_A) });
    expect(JSON.parse(localStorage.getItem(SHEET_KEY)!).proven).toBeUndefined();
    await act(async () => { view.rerender(screen(null)); });
    expect(localStorage.getItem(SHEET_KEY)).not.toMatch(/starting|proven/);
    view.unmount();
  });

  it("a start in the background marks the sheet once the app is in sight", async () => {
    device({ raw: PAPER, sheet: SHEET_A });
    previewNoteSheet();
    await keepPreview();
    restart();
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    sheetFrameShown();
    expect(localStorage.getItem(SHEET_KEY)).not.toMatch(/starting/);
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(JSON.parse(localStorage.getItem(SHEET_KEY)!).starting).toBe(sha256Hex(SHEET_A));
  });

  it("keeping a look whose sheet is refused draws that look, not the one kept before", async () => {
    device({ raw: PAPER, sheet: SHEET_A });
    previewNoteSheet();
    await keepPreview();
    const refused = "a{color:red";
    startPreview({ name: "Saved", raw: INK, source: "saved", sheet: refused, body: body(refused) });
    const client = {
      getNote: async () => null,
      queryNotes: async () => [noteRow(PAPER, body(SHEET_A))],
      updateNote: async () => noteRow(INK, body(refused)),
      createNote: async () => noteRow(INK, body(refused)),
    } as unknown as Parameters<typeof keepPreview>[0];
    await keepPreview(client);
    _takeThemeRowsForTest("home", [noteRow(INK, body(refused))]);
    expect(personalThemeNow().theme.look).toBe("ink");
    expect(sheetChoiceNow()).toEqual({ look: "note", run: null, ask: null });
  });

  it("the sheet kept here stopped the app while the note has another: the line's Preview and Not here act on the kept one", async () => {
    device({ raw: PAPER, sheet: SHEET_A });
    previewNoteSheet();
    await keepPreview();
    _takeThemeRowsForTest("home", [noteRow(INK, body(SHEET_B))]); // an AI writes another sheet: this device draws kept A
    sheetFrameShown();
    restart();
    expect(sheetChoiceNow()).toEqual({ look: "kept", run: null, ask: "stopped" });
    previewNoteSheet(true);
    expect(runsSheet(SHEET_A)).toBe(true);
    expect(runsSheet(SHEET_B)).toBe(false);
    await keepPreview();
    expect(sheetChoiceNow()).toEqual({ look: "kept", run: "kept", ask: "changed" });
    expect(personalThemeNow().theme.look).toBe("paper");
    // stopped again; Not here drops kept A, and the line asks about the note's B
    sheetFrameShown();
    restart();
    turnSheetOffHere(true);
    expect(sheetChoiceNow()).toEqual({ look: "note", run: null, ask: "changed" });
    expect(personalThemeNow().theme.look).toBe("ink");
  });

  it("a refused sheet in the note asks nothing: the look kept here stays, and Settings says why", async () => {
    device({ raw: PAPER, sheet: SHEET_A });
    previewNoteSheet();
    await keepPreview();
    _takeThemeRowsForTest("home", [noteRow(INK, body("a{color:red"))]);
    expect(sheetChoiceNow()).toEqual({ look: "kept", run: "kept", ask: null });
    expect(sheetStatusNow().note).toMatchObject({ ok: false });
    device({ raw: PAPER, sheet: "a{color:red" });
    expect(sheetChoiceNow()).toEqual({ look: "note", run: null, ask: null });
  });

  it("a dial tap while this device draws the look kept here changes that look too, and the note", async () => {
    device({ raw: PAPER, sheet: SHEET_A });
    previewNoteSheet();
    await keepPreview();
    _takeThemeRowsForTest("home", [noteRow(INK, body(SHEET_B))]);
    expect(personalThemeNow().theme.look).toBe("paper");
    const writes: Record<string, unknown>[] = [];
    const client = {
      queryNotes: async () => [noteRow(INK, body(SHEET_B))],
      updateNote: async (_id: string, input: { metadata?: Record<string, unknown> }) => { writes.push(input.metadata!.theme as Record<string, unknown>); return noteRow(INK, undefined); },
      createNote: async () => { throw new Error("not here"); },
    };
    await _changeThemeForTest((r) => ({ ...r, accent: "sage" }), client);
    expect(writes[0]).toMatchObject({ look: "ink", accent: "sage" });
    expect(personalThemeNow().theme).toMatchObject({ look: "paper", accent: "sage" });
  });

  it("a Keep that fails to write undoes only what it changed: an Off made meanwhile stays", async () => {
    device({ raw: PAPER, sheet: SHEET_A });
    startPreview({ name: "Saved", raw: INK, source: "saved", sheet: SHEET_B, body: body(SHEET_B) });
    // a client whose first call waits until the test fails it
    let fail!: (e: Error) => void;
    const waits = () => new Promise<never>((_, rej) => { fail = rej; });
    const client = { getNote: waits, queryNotes: waits, updateNote: waits, createNote: waits } as unknown as Parameters<typeof keepPreview>[0];
    const k = keepPreview(client);
    await new Promise((r) => setTimeout(r, 0));
    expect(JSON.parse(localStorage.getItem(SHEET_KEY)!).kept.hash).toBe(sha256Hex(SHEET_B));
    turnSheetOffHere(); // the note's A, turned off while the Keep writes
    fail(new Error("409"));
    await expect(k).rejects.toThrow("409");
    const here = JSON.parse(localStorage.getItem(SHEET_KEY)!);
    expect(here.kept).toBeUndefined();
    expect(here.declined?.hash).toBe(sha256Hex(SHEET_A));
  });

  it("a Keep that fails to write puts no old first-session mark back: what runs next is marked if a frame shows it", async () => {
    device({ raw: PAPER, sheet: SHEET_A });
    previewNoteSheet();
    await keepPreview();
    restart();
    sheetFrameShown(); // A, in its first session, on an applet's screen
    expect(JSON.parse(localStorage.getItem(SHEET_KEY)!).starting).toBe(sha256Hex(SHEET_A));
    startPreview({ name: "Saved", raw: INK, source: "saved", sheet: SHEET_B, body: body(SHEET_B) });
    let fail!: (e: Error) => void;
    const waits = () => new Promise<never>((_, rej) => { fail = rej; });
    const client = { getNote: waits, queryNotes: waits, updateNote: waits, createNote: waits } as unknown as Parameters<typeof keepPreview>[0];
    const k = keepPreview(client);
    await new Promise((r) => setTimeout(r, 0));
    background(); // the person switches away while it writes: A's session is seen through
    fail(new Error("offline"));
    await expect(k).rejects.toThrow("offline");
    expect(JSON.parse(localStorage.getItem(SHEET_KEY)!).starting).toBeUndefined();
    restart(); // killed in the background: no stop to report
    expect(sheetChoiceNow().ask).toBe(null);
  });

  it("a Keep that fails to write leaves no mark on the sheet it didn't keep (its preview ended while it wrote)", async () => {
    device({ raw: PAPER, sheet: SHEET_A });
    previewNoteSheet();
    await keepPreview();
    startPreview({ name: "Saved", raw: INK, source: "saved", sheet: SHEET_B, body: body(SHEET_B) });
    let fail!: (e: Error) => void;
    const waits = () => new Promise<never>((_, rej) => { fail = rej; });
    const client = { getNote: waits, queryNotes: waits, updateNote: waits, createNote: waits } as unknown as Parameters<typeof keepPreview>[0];
    sheetFrameShown(); // an applet's screen is open
    const k = keepPreview(client);
    await new Promise((r) => setTimeout(r, 0));
    endPreview(); // B, kept here while it writes, now runs: marked
    expect(JSON.parse(localStorage.getItem(SHEET_KEY)!).starting).toBe(sha256Hex(SHEET_B));
    // the write fails as the app goes out of sight (before its event: nothing marks anew while hidden)
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    try {
      fail(new Error("offline"));
      await expect(k).rejects.toThrow("offline");
    } finally {
      Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    }
    const here = JSON.parse(localStorage.getItem(SHEET_KEY)!);
    expect(here.kept.hash).toBe(sha256Hex(SHEET_A));
    expect(here.starting).toBeUndefined();
  });

  it("a Keep that fails to write doesn't bring back a sheet turned off while it wrote", async () => {
    device({ raw: PAPER, sheet: SHEET_A });
    previewNoteSheet();
    await keepPreview(); // A kept here
    startPreview({ name: "Saved", raw: INK, source: "saved", sheet: SHEET_B, body: body(SHEET_B) });
    let fail!: (e: Error) => void;
    const waits = () => new Promise<never>((_, rej) => { fail = rej; });
    const client = { getNote: waits, queryNotes: waits, updateNote: waits, createNote: waits } as unknown as Parameters<typeof keepPreview>[0];
    const k = keepPreview(client);
    await new Promise((r) => setTimeout(r, 0));
    turnSheetOffHere(); // A, the note's, turned off while B's Keep writes
    fail(new Error("409"));
    await expect(k).rejects.toThrow("409");
    endPreview(); // B's preview stays after a failed Keep; done with it
    expect(sheetCssNow()).toBe("");
    const here = JSON.parse(localStorage.getItem(SHEET_KEY)!);
    expect(here.kept).toBeUndefined();
    expect(here.declined.hash).toBe(sha256Hex(SHEET_A));
  });

  it("a hostile sheet kept runs only as the check gives it back: no address, no @import", async () => {
    device({ raw: PAPER, sheet: HOSTILE });
    previewNoteSheet();
    await keepPreview();
    const css = sheetCssNow();
    expect(css).toContain("color:red");
    expect(css).not.toMatch(/url\(|@import|evil/);
    expect(sheetStatusNow().note).toMatchObject({ ok: true, cut: 2 });
  });

  it("a refused sheet never runs, kept or previewed, and Settings says why", async () => {
    device({ raw: PAPER, sheet: "a{color:red}}" });
    previewNoteSheet();
    expect(sheetCssNow()).toBe("");
    await keepPreview();
    expect(sheetCssNow()).toBe("");
    expect(sheetStatusNow().note).toMatchObject({ ok: false, why: 'It has a "}" with nothing open.' });
  });

  it("(c) the shell's own document never takes the sheet: no element, no rule, kept or previewed", async () => {
    device({ raw: PAPER, sheet: HOSTILE });
    previewNoteSheet();
    await keepPreview();
    applyToDocument();
    expect(sheetCssNow()).not.toBe("");
    expect(document.getElementById(SHEET_ID)).toBeNull();
    const shellCss = [...document.querySelectorAll("style")].map((s) => s.textContent ?? "").join("\n");
    expect(shellCss).not.toContain("parachute.theme{");
    expect(shellCss).not.toContain(".pa-card{color:red");
    const inline = document.documentElement.getAttribute("style") ?? "";
    expect(inline).not.toContain("pa-card");
  });

  it("while a sheet runs, the built-in frame asks before it links out, writes or saves (Fable §3.3)", async () => {
    device({ raw: PAPER, sheet: SHEET_A });
    expect(asksFirst("built-in")).toBe(false);
    expect(asksFirst("vault")).toBe(true);
    previewNoteSheet();
    expect(asksFirst("built-in")).toBe(true);
    endPreview();
    expect(asksFirst("built-in")).toBe(false);
    previewNoteSheet();
    await keepPreview();
    expect(asksFirst("built-in")).toBe(true);
    setScreen("daylight");
    expect(asksFirst("built-in")).toBe(false);
    setScreen("theme");
  });

  it("a saved look with a stylesheet: previewed with it, and Keep writes its body into Parachute/Theme and keeps it here", async () => {
    device({ raw: PAPER, sheet: "" });
    const writes: { id?: string; path?: string; content?: string }[] = [];
    const theme = noteRow(PAPER, THEME_BODY);
    const client: LookVaultClient = {
      queryNotes: async ({ tag }) => (tag === THEME_TAG ? [structuredClone(theme)] : []),
      getNote: async () => null,
      createNote: async (input) => { writes.push({ path: input.path, content: input.content }); return { id: "p1", ...input } as unknown as Note; },
      updateNote: async (id, input) => { writes.push({ id, content: input.content }); return { ...theme, ...input } as unknown as Note; },
    };
    startPreview({ name: "Midnight", raw: INK, source: "saved", noteId: "l1", body: body(SHEET_B) });
    expect(runsSheet(SHEET_B)).toBe(true);
    await keepPreview(client);
    expect(writes).toContainEqual({ id: "t1", content: body(SHEET_B) });
    // Previous holds the note as it was: no sheet
    expect(writes.find((w) => w.path === "Parachute/Looks/Previous")?.content).not.toContain("```css");
    expect(JSON.parse(localStorage.getItem(SHEET_KEY)!).kept.hash).toBe(sha256Hex(SHEET_B));
  });

  it("switching from a kept stylesheet to a sheet-less bundled Look clears here.kept (and preserves it if write fails)", async () => {
    device({ raw: PAPER, sheet: SHEET_A });
    previewNoteSheet();
    await keepPreview();
    expect(JSON.parse(localStorage.getItem(SHEET_KEY)!).kept.hash).toBe(sha256Hex(SHEET_A));
    const theme = noteRow(PAPER, body(SHEET_A));
    // if keepLookOnClient fails, here.kept stays intact
    const failing: LookVaultClient = {
      queryNotes: async () => { throw new Error("offline"); },
      getNote: async () => null,
      createNote: async () => { throw new Error("offline"); },
      updateNote: async () => { throw new Error("offline"); },
    };
    startPreview({ name: "Ink", raw: INK, source: "bundled" });
    await expect(keepPreview(failing)).rejects.toThrow("offline");
    expect(JSON.parse(localStorage.getItem(SHEET_KEY)!).kept.hash).toBe(sha256Hex(SHEET_A));
    // once Keep succeeds, here.kept is cleared so an old stylesheet hash can't silently re-activate later
    const okClient: LookVaultClient = {
      queryNotes: async ({ tag }) => (tag === THEME_TAG ? [structuredClone(theme)] : []),
      getNote: async () => null,
      createNote: async (input) => ({ id: "p1", ...input }) as unknown as Note,
      updateNote: async (id, input) => ({ ...theme, id, ...input }) as unknown as Note,
    };
    await keepPreview(okClient);
    expect(JSON.parse(localStorage.getItem(SHEET_KEY) ?? "{}").kept).toBeUndefined();
    // even if SHEET_A later reappears in Parachute/Theme, it does not silently run
    _takeThemeRowsForTest("home", [noteRow(PAPER, body(SHEET_A))]);
    expect(sheetRunsNow()).toBe(false);
    expect(sheetChoiceNow().ask).toBe("changed");
  });
});

describe("keepLookOnClient and the body", () => {
  function fake(themeContent: string) {
    const notes = new Map<string, Note>([["t1", noteRow(PAPER, themeContent)]]);
    const client: LookVaultClient = {
      queryNotes: async ({ tag, pathPrefix }) => [...notes.values()].filter((n) => (tag === undefined || n.tags?.includes(tag)) && (pathPrefix === undefined || (n.path ?? "").startsWith(pathPrefix))).map((n) => structuredClone(n)),
      getNote: async (p) => [...notes.values()].find((n) => n.id === p || n.path === p) ?? null,
      createNote: async (input) => { const n = { id: `n${notes.size + 1}`, ...structuredClone(input) } as unknown as Note; notes.set(n.id, n); return n; },
      updateNote: async (id, input) => { const n = { ...notes.get(id)!, ...(input.content !== undefined ? { content: input.content } : {}), ...(input.metadata ? { metadata: input.metadata } : {}) } as Note; notes.set(id, n); return n; },
    };
    return { client, notes, theme: () => notes.get("t1")!, previous: () => [...notes.values()].find((n) => n.path === "Parachute/Looks/Previous") };
  }

  it("a look without a sheet, kept over one with, leaves none behind; Previous keeps the sheet it replaced", async () => {
    const v = fake(body(SHEET_A));
    await keepLookOnClient(v.client, INK, undefined, "");
    expect(sheetSourceOf(v.theme().content)).toBe("");
    expect(v.theme().content).toBe(THEME_BODY);
    expect(sheetSourceOf(v.previous()!.content)).toBe(SHEET_A);
  });

  it("a look with no sheet kept over a note with none leaves the person's words as they were", async () => {
    const v = fake("My own words about my look.");
    await keepLookOnClient(v.client, INK, undefined, "");
    expect(v.theme().content).toBe("My own words about my look.");
  });
});

describe("what a frame gets (kit/frameCss.ts, shell/frameDoc.ts)", () => {
  const SHEET = "@layer parachute.theme{.pa-card{color:red;}}";
  it("an applet's own screen: the sheet, in its element, last", () => {
    const head = frameHead(":root{}", { sheet: SHEET });
    expect(head.endsWith(`<style id="${SHEET_ID}">${SHEET}</style>`)).toBe(true);
    // an empty one when none runs now: the element a later `sheet` event fills
    expect(frameHead(":root{}", { sheet: "" })).toContain(`<style id="${SHEET_ID}"></style>`);
  });
  it("an embed, an applet's section in Settings, the self-test: no element for one at all", () => {
    expect(frameHead(":root{}")).not.toContain(SHEET_ID);
    expect(frameHead(":root{}", { page: false, fonts: false })).not.toContain(SHEET_ID);
  });
  it("the frame's document: the layers' order and the guard first, the sheet last", () => {
    const doc = frameDocument("", "", "", ":root{}", SHEET);
    const head = doc.slice(doc.indexOf("<head>"), doc.indexOf("</head>"));
    expect(head.indexOf("@layer parachute.guard, parachute.base, parachute.parts, parachute.app, parachute.theme;")).toBeLessThan(head.indexOf("<style>", head.indexOf("<style>") + 1));
    expect(head).toContain(`<style id="${SHEET_ID}">${SHEET}</style></head>`.replace("</head>", ""));
  });
  it("a sheet can't close its element, even one that never went through the check", () => {
    const head = frameHead("", { sheet: "a{}</style><script>alert(1)</script>" });
    expect(head).not.toMatch(/<\/style><script>/);
  });
});
