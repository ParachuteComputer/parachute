// What waits to be sent stays in sight (T-679 audit P0-5): a newer build offered (or any line that holds the foot)
// never hides the outbox's count; it sits above that line instead. The real store, in memory.
// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import FootLine from "./FootLine";
import { checkUpdates, OWN, resetUpdates } from "./updates";
import { createOutboxStore, memoryBackend, setDeviceOutbox, type OutboxStore } from "../vault/outbox/store";
import type { OutboxItem } from "../vault/outbox/types";
import { ulid } from "../vault/outbox/ulid";

const FEED = "https://builds.example.org/parachute/latest.json";
const later = JSON.stringify({ v: 1, at: OWN.at + 60, commit: "fedcba9", files: { mac: "p.dmg" } });
let store: OutboxStore;
const item = (state: OutboxItem["state"]): OutboxItem => { const id = ulid(); return { id, record: id, kind: "create", vault: { origin: "http://hub", name: "kitchen", key: "kitchen", account: null }, subject: { kind: "shell" }, madeAt: new Date().toISOString(), payload: { path: "Notes/Walk", body: "words" }, state, tries: 0 }; };

beforeEach(async () => { resetUpdates(); localStorage.clear(); store = createOutboxStore(memoryBackend()); await store.ready(); setDeviceOutbox(store); });
afterEach(() => { cleanup(); setDeviceOutbox(null); for (const c of ["outbox-showing", "outbox-stacked", "update-showing"]) document.documentElement.classList.remove(c); });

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
});
