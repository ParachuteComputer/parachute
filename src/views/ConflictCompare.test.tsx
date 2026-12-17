// Conflict Compare screen (T-679 §3.5): shows both versions clearly with diff highlighting and resolves conflicts via
// Keep mine, Use theirs, or Keep both while cleanly updating the hub and clearing the Needs-you outbox item.
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import ConflictCompare from "./ConflictCompare";
import { dropClient } from "../vault/client";
import { forgetDoors } from "../vault/records";
import { saveVault } from "../vault/store";
import { setWhose } from "../vault/whose";
import { createOutboxStore, memoryBackend, setDeviceOutbox, type OutboxStore } from "../vault/outbox/store";
import { ulid } from "../vault/outbox/ulid";
import type { OutboxItem } from "../vault/outbox/types";

const REC = {
  issuer: "https://hub.example",
  vault: "kitchen",
  url: "https://hub.example/vault/kitchen",
  tokenEndpoint: "https://hub.example/oauth/token",
  clientId: "c",
  accessToken: "tok",
  refreshToken: "ref",
  scope: "vault:kitchen:read vault:kitchen:write",
  addedAt: "2026-12-10T00:00:00.000Z",
};

const ORIG_ID = "01M8R3VP7P9XW17EQQFZ6BS05B";
const COPY_ID = "01M8R3VP7P9XW17EQQFZ6BS05C";

type Stored = { id: string; path: string; body: string; updatedAt: string; createdAt: string; tags: string[]; types: string[]; fields: Record<string, unknown> };

function makeHub(theirsBody: string, mineBody: string, theirsFields: Record<string, unknown> = {}) {
  const rows = new Map<string, Stored>([
    [ORIG_ID, { id: ORIG_ID, path: "Garden/Plan", body: theirsBody, updatedAt: "2026-12-10T10:05:00.000Z", createdAt: "2026-12-10T09:00:00.000Z", tags: [], types: [], fields: { ...theirsFields } }],
    [COPY_ID, { id: COPY_ID, path: "Garden/Plan (offline copy 12-10 10-06)", body: mineBody, updatedAt: "2026-12-10T10:06:00.000Z", createdAt: "2026-12-10T10:06:00.000Z", tags: [], types: [], fields: { offline_copy_of: ORIG_ID } }],
  ]);
  const deleted: string[] = [];
  const patched: { id: string; body: unknown }[] = [];
  const json = (status: number, body: unknown) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    const method = (init?.method ?? "GET").toUpperCase();
    if (url.pathname.endsWith("/api/records") && url.searchParams.get("limit") === "1") return json(200, []);
    if (url.pathname.endsWith("/api/records") && url.searchParams.get("id")) {
      const r = rows.get(url.searchParams.get("id")!);
      return json(200, r ? [r] : []);
    }
    const m = /\/api\/records\/([^/]+)$/.exec(url.pathname);
    if (m) {
      const id = decodeURIComponent(m[1]);
      if (method === "GET") { const r = rows.get(id); return r ? json(200, r) : json(404, { error: "not_found" }); }
      if (method === "PATCH") {
        const r = rows.get(id);
        if (!r) return json(404, { error: "not_found" });
        const payload = JSON.parse(String(init?.body ?? "{}")) as { body?: string };
        patched.push({ id, body: payload });
        if (typeof payload.body === "string") r.body = payload.body;
        r.updatedAt = "2026-12-10T10:10:00.000Z";
        return json(200, r);
      }
      if (method === "DELETE") {
        if (!rows.has(id)) return json(404, { error: "not_found" });
        rows.delete(id);
        deleted.push(id);
        return json(204, null);
      }
    }
    return json(404, { error: "not_found" });
  }) as typeof fetch;
  return { rows, deleted, patched, fetchImpl };
}

let store: OutboxStore;
let conflictId: string;

async function setup(
  theirsBody = "Squash first.\nThen beans.",
  mineBody = "Beans first.\nThen peas.",
  opts?: { theirsFields?: Record<string, unknown>; mineFields?: Record<string, unknown> | null },
) {
  store = createOutboxStore(memoryBackend());
  await store.ready();
  setDeviceOutbox(store);
  conflictId = ulid();
  const mineFields = opts && "mineFields" in opts ? opts.mineFields : { status: "done" };
  const item: OutboxItem = {
    id: conflictId,
    record: ORIG_ID,
    kind: "change",
    vault: { origin: "https://hub.example", name: "kitchen", key: "kitchen", account: null },
    subject: { kind: "shell", name: "Parachute" },
    madeAt: "2026-12-10T10:02:00.000Z",
    payload: { path: "Garden/Plan", body: mineBody, ...(mineFields ? { fields: mineFields } : {}), base: { updatedAt: "2026-12-10T09:00:00.000Z" } },
    state: "conflict",
    tries: 1,
    last: "It changed elsewhere while you were offline. Your version is saved beside it.",
    copy: { id: COPY_ID, path: "Garden/Plan (offline copy 12-10 10-06)", of: ORIG_ID },
  };
  await store.put(item);
  const hub = makeHub(theirsBody, mineBody, opts?.theirsFields ?? {});
  vi.stubGlobal("fetch", hub.fetchImpl);
  render(
    <MemoryRouter initialEntries={[`/v/kitchen/compare/${conflictId}`]}>
      <Routes>
        <Route path="/v/:vault/compare/:itemId" element={<ConflictCompare />} />
        <Route path="/v/:vault/n/:id" element={<div data-testid="note-landed">Original note</div>} />
      </Routes>
    </MemoryRouter>,
  );
  await screen.findByText(/Your offline edit was saved as a copy, because this note changed meanwhile\./);
  return hub;
}

describe("ConflictCompare (§3.5)", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    forgetDoors();
    const saved = saveVault(REC);
    dropClient(saved.key);
    setWhose(saved, "mine");
  });
  afterEach(() => {
    cleanup();
    setDeviceOutbox(null);
    vi.unstubAllGlobals();
    forgetDoors();
  });

  it("shows line differences and toggles to Both versions cleanly", async () => {
    await setup();
    const diff = screen.getByRole("region", { name: "Differences" });
    expect(diff.textContent).toContain("Squash first.");
    expect(diff.textContent).toContain("Beans first.");
    fireEvent.click(screen.getByRole("tab", { name: "Both versions" }));
    expect(screen.getByRole("article", { name: "Current version" }).textContent).toContain("Squash first.");
    expect(screen.getByRole("article", { name: "Your offline edit" }).textContent).toContain("Beans first.");
  });

  it("Keep mine writes offline copy onto original, deletes copy, and clears Needs you", async () => {
    const hub = await setup();
    fireEvent.click(screen.getByRole("button", { name: "Keep mine" }));
    await screen.findByTestId("note-landed");
    expect(hub.rows.get(ORIG_ID)?.body).toBe("Beans first.\nThen peas.");
    // the fields the offline edit changed go with its words (the copy that held them is removed)
    expect(hub.patched.at(-1)?.body).toMatchObject({ fields: { status: "done" } });
    expect(hub.deleted).toEqual([COPY_ID]);
    expect(store.get(conflictId)?.state).toBe("done");
    expect(store.get(conflictId)?.last).toBe("Kept your version.");
  });

  it("Use theirs keeps original untouched, deletes conflict copy, and clears Needs you", async () => {
    const hub = await setup();
    fireEvent.click(screen.getByRole("button", { name: "Use theirs" }));
    await screen.findByTestId("note-landed");
    expect(hub.rows.get(ORIG_ID)?.body).toBe("Squash first.\nThen beans.");
    expect(hub.patched).toHaveLength(0);
    expect(hub.deleted).toEqual([COPY_ID]);
    expect(store.get(conflictId)?.state).toBe("done");
    expect(store.get(conflictId)?.last).toBe("Kept their version.");
  });

  it("Keep both leaves both notes in the vault and clears Needs you", async () => {
    const hub = await setup();
    fireEvent.click(screen.getByRole("button", { name: "Keep both" }));
    await screen.findByTestId("note-landed");
    expect(hub.rows.get(ORIG_ID)?.body).toBe("Squash first.\nThen beans.");
    expect(hub.rows.get(COPY_ID)?.body).toBe("Beans first.\nThen peas.");
    expect(hub.patched).toHaveLength(0);
    expect(hub.deleted).toEqual([]);
    expect(store.get(conflictId)?.state).toBe("done");
    expect(store.get(conflictId)?.last).toBe("Kept both.");
  });

  it("renders differing fields (changed, added, removed) visibly while hiding identical and untouched fields (NEW-2)", async () => {
    await setup("Same body.", "Same body.", {
      theirsFields: { status: "in-progress", due_date: "2026-12-20", owner: "Alice", category: "garden" },
      mineFields: { status: "done", priority: "high", due_date: null, owner: "Alice" },
    });
    const fields = screen.getByRole("region", { name: "Field differences" });
    expect(fields.textContent).toContain("status");
    expect(fields.textContent).toContain("in-progress");
    expect(fields.textContent).toContain("done");
    expect(fields.textContent).toContain("priority");
    expect(fields.textContent).toContain("high");
    expect(fields.textContent).toContain("due date");
    expect(fields.textContent).toContain("2026-12-20");
    expect(fields.textContent).toContain("(removed)");
    // identical and untouched fields stay uncluttered
    expect(fields.textContent).not.toContain("owner");
    expect(fields.textContent).not.toContain("Alice");
    expect(fields.textContent).not.toContain("category");
    expect(fields.textContent).not.toContain("garden");
    // hint explains what each action does with the fields
    expect(screen.getByText(/field changes/i)).toBeTruthy();
    // fields remain visible in Both versions tab too
    fireEvent.click(screen.getByRole("tab", { name: "Both versions" }));
    expect(screen.getByRole("region", { name: "Field differences" }).textContent).toContain("in-progress");
  });

  it("omits the Fields section when local and remote fields are identical or none were changed", async () => {
    await setup("Squash first.", "Beans first.", {
      theirsFields: { status: "done", priority: "high" },
      mineFields: { status: "done" },
    });
    expect(screen.queryByRole("region", { name: "Field differences" })).toBeNull();
  });

  it("uses Daylight-safe active tab styling (NEW-8) and >=44px touch targets on tabs and actions (NEW-12)", async () => {
    await setup();
    const changesTab = screen.getByRole("tab", { name: "Changes" });
    const sidesTab = screen.getByRole("tab", { name: "Both versions" });
    expect(changesTab.style.background).toContain("--seg-active-bg");
    expect(changesTab.style.color).toContain("--seg-active-ink");
    expect(sidesTab.style.background).toBe("transparent");
    expect(changesTab.style.minHeight).toBe("44px");
    expect(sidesTab.style.minHeight).toBe("44px");

    fireEvent.click(sidesTab);
    expect(sidesTab.style.background).toContain("--seg-active-bg");
    expect(sidesTab.style.color).toContain("--seg-active-ink");
    expect(changesTab.style.background).toBe("transparent");

    for (const label of ["Keep mine", "Use theirs", "Keep both"]) {
      expect(screen.getByRole("button", { name: label }).style.minHeight).toBe("44px");
    }
  });
});
