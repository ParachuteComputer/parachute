// What waits to be sent stays in sight (T-679 audit P0-5): a newer build offered (or any line that holds the foot)
// never hides the outbox's count; it sits above that line instead. The real store, in memory.
// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import FootLine from "./FootLine";
import { checkUpdates, OWN, resetUpdates } from "./updates";
import { createOutboxStore, memoryBackend, setDeviceOutbox, type OutboxStore } from "../vault/outbox/store";
import { _resetThemeStoreForTest, startPreview } from "../theme/store";
import { LOOK_TAG, _resetLookStoreForTest, _seedSavedLooksForTest } from "../theme/lookStore";
import { bundledLookRecord } from "../theme/looks";
import { VAULTS_KEY } from "../vault/store";
import { WHOSE_KEY } from "../vault/whose";
import type { OutboxItem } from "../vault/outbox/types";
import { ulid } from "../vault/outbox/ulid";

const FEED = "https://builds.example.org/parachute/latest.json";
const later = JSON.stringify({ v: 1, at: OWN.at + 60, commit: "fedcba9", files: { mac: "p.dmg" } });
let store: OutboxStore;
const item = (state: OutboxItem["state"]): OutboxItem => { const id = ulid(); return { id, record: id, kind: "create", vault: { origin: "http://hub", name: "kitchen", key: "kitchen", account: null }, subject: { kind: "shell" }, madeAt: new Date().toISOString(), payload: { path: "Notes/Walk", body: "words" }, state, tries: 0 }; };

beforeEach(async () => { resetUpdates(); _resetThemeStoreForTest(); _resetLookStoreForTest(); localStorage.clear(); store = createOutboxStore(memoryBackend()); await store.ready(); setDeviceOutbox(store); });
afterEach(() => { cleanup(); _resetThemeStoreForTest(); _resetLookStoreForTest(); setDeviceOutbox(null); for (const c of ["outbox-showing", "outbox-stacked", "update-showing"]) document.documentElement.classList.remove(c); });

describe("the foot line with something waiting to send", () => {
  it("shows the newer build and, above it, what waits and what needs the person", async () => {
    await checkUpdates(true, async () => ({ feed: FEED, body: later, platform: "mac", in_place: false }));
    render(<MemoryRouter><FootLine /></MemoryRouter>);
    expect(screen.getByText(/A newer Parachute is ready/)).toBeTruthy();
    await act(async () => { await store.put(item("waiting")); await store.put(item("needs-sign-in")); });
    expect(screen.getByRole("button", { name: "1 waiting to send · 1 needs you" })).toBeTruthy();
    expect(screen.getByText(/A newer Parachute is ready/)).toBeTruthy();
    // the foot keeps room for both lines
    expect(document.documentElement.classList.contains("outbox-stacked")).toBe(true);
  });

  it("alone, it is the one line (not stacked)", async () => {
    render(<MemoryRouter><FootLine /></MemoryRouter>);
    await act(async () => { await store.put(item("conflict")); });
    expect(screen.getByRole("button", { name: "1 needs you" })).toBeTruthy();
    expect(document.documentElement.classList.contains("outbox-stacked")).toBe(false);
  });

  it("sits above a look's preview, never hidden behind it, and alone again once the preview ends", async () => {
    startPreview({ name: "Gallery", raw: bundledLookRecord("gallery"), source: "bundled" });
    render(<MemoryRouter><FootLine /></MemoryRouter>);
    await act(async () => { await store.put(item("needs-sign-in")); });
    expect(screen.getByLabelText("Look preview")).toBeTruthy();
    expect(screen.getByRole("button", { name: "1 needs you" })).toBeTruthy();
    expect(document.documentElement.classList.contains("outbox-stacked")).toBe(true);
    await act(async () => { screen.getByRole("button", { name: "Done" }).click(); });
    expect(screen.getByRole("button", { name: "1 needs you" })).toBeTruthy();
    expect(document.documentElement.classList.contains("outbox-stacked")).toBe(false);
  });

  it("sits above a saved look offered", async () => {
    localStorage.setItem(VAULTS_KEY, JSON.stringify([{ key: "home", issuer: "https://hub.example", vault: "home", tokenEndpoint: "https://hub.example/token", clientId: "cid", accessToken: "tok", scope: "vault:home:write", addedAt: "2026-12-01T00:00:00Z" }]));
    localStorage.setItem(WHOSE_KEY, JSON.stringify({ whose: { "https://hub.example home": "mine" }, ask: [] }));
    _seedSavedLooksForTest("home", [
      { id: "l-new", path: "Parachute/Looks/Midnight Studio", content: "", tags: [LOOK_TAG], metadata: { by: "Claude", theme: bundledLookRecord("studio") }, createdAt: "2026-12-19T12:00:00Z", updatedAt: "2026-12-19T12:00:00Z" },
    ], { offerChanges: true });
    render(<MemoryRouter><FootLine /></MemoryRouter>);
    await act(async () => { await store.put(item("waiting")); });
    expect(screen.getByLabelText("A new look")).toBeTruthy();
    expect(screen.getByRole("button", { name: "1 waiting to send" })).toBeTruthy();
    expect(document.documentElement.classList.contains("outbox-stacked")).toBe(true);
  });
});
