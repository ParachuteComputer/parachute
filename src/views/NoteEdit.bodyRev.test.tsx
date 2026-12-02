// T-476: core #210 added `if_body_rev` (the first 16 hex of the body's SHA-256), because transcripts and triggers write
// the body without moving updatedAt. These tests run the real NoteEdit screen and the real clientFor / recordsFetch /
// bodyRevFetch / VaultClient chain against a made-up record door, so a transcript written between read and save is
// never silently overwritten, while a pre-#210 hub keeps working. e2e/bodyrev.spec.ts does it against a real core.
// @vitest-environment jsdom
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import NoteEdit from "./NoteEdit";
import { dropClient } from "../vault/client";
import { forgetDoors } from "../vault/records";
import { saveVault } from "../vault/store";
import { setWhose } from "../vault/whose";
import { DRAFT_RETURN } from "../vault/writeAsk";

const bodyRev = (body: string) => createHash("sha256").update(body, "utf8").digest("hex").slice(0, 16);

const rec = {
  issuer: "https://hub.example",
  vault: "journal",
  url: "https://hub.example/vault/journal",
  tokenEndpoint: "https://hub.example/oauth/token",
  clientId: "c",
  accessToken: "tok",
  refreshToken: "ref",
  scope: "vault:journal:read vault:journal:write",
  addedAt: "2026-12-01T00:00:00.000Z",
};

const NOTE_ID = "01M8R3VP7P9XW17EQQFZ6BS05B";
const INITIAL_AT = "2026-12-01T10:00:00.000Z";

type StoredRecord = {
  id: string;
  path: string;
  body: string;
  fields: Record<string, unknown>;
  tags: string[];
  types: string[];
  createdAt: string;
  updatedAt: string;
};

/** In-memory record door. As core's next does, a plain read and a whole-body PATCH reply carry no `body_rev` (only
 *  line reads do): the app makes it from the body. `withBodyRev`: the hub checks `if_body_rev` on PATCH (core #210);
 *  without it, an older hub that ignores the key. A transcript write updates `body` without moving `updatedAt`. */
function makeCoreHub(opts: { initialBody: string; withBodyRev: boolean }) {
  const row: StoredRecord = {
    id: NOTE_ID,
    path: "Journal/2026/12-01/10-00",
    body: opts.initialBody,
    fields: {},
    tags: [],
    types: ["journal"],
    createdAt: INITIAL_AT,
    updatedAt: INITIAL_AT,
  };
  const patches: Record<string, unknown>[] = [];
  const serialize = () => ({ ...row });
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    const method = (init?.method ?? "GET").toUpperCase();
    if (url.pathname.endsWith("/api/records") && url.searchParams.get("limit") === "1") {
      return json(200, []);
    }
    if (url.pathname.endsWith("/api/records") && url.searchParams.get("id") === NOTE_ID) {
      return json(200, [serialize()]);
    }
    if (url.pathname.endsWith(`/api/records/${NOTE_ID}`) && method === "GET") {
      return json(200, serialize());
    }
    if (url.pathname.endsWith(`/api/records/${NOTE_ID}`) && method === "PATCH") {
      const payload = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      patches.push(payload);
      if (payload.if_updated_at !== undefined && payload.if_updated_at !== row.updatedAt) {
        return json(409, {
          error: "conflict",
          message: "Record was modified since it was read",
          current_updated_at: row.updatedAt,
          expected_updated_at: payload.if_updated_at,
          ...(opts.withBodyRev ? { current_body_rev: bodyRev(row.body) } : {}),
        });
      }
      if (opts.withBodyRev && payload.if_body_rev !== undefined && payload.if_body_rev !== bodyRev(row.body)) {
        return json(409, {
          error: "conflict",
          message: "Record body changed since it was read",
          current_updated_at: row.updatedAt,
          current_body_rev: bodyRev(row.body),
          expected_body_rev: payload.if_body_rev,
        });
      }
      if (typeof payload.body === "string") row.body = payload.body;
      row.updatedAt = "2026-12-01T10:05:00.000Z";
      return json(200, serialize());
    }
    if (url.pathname.includes("/api/tags/")) {
      return json(404, { error: "not_found" });
    }
    return json(404, { error: "not_found" });
  }) as typeof fetch;

  return {
    row,
    patches,
    fetchImpl,
    /** Simulates a core transcript/trigger write: replaces body without moving updatedAt. */
    writeTranscript(text: string) {
      row.body = text;
    },
  };
}

const openEditor = () =>
  render(
    <MemoryRouter initialEntries={[`/v/journal/n/${NOTE_ID}/edit`]}>
      <Routes>
        <Route path="/v/:vault/n/:id/edit" element={<NoteEdit />} />
        <Route path="/v/:vault/n/:id" element={<div data-testid="note-view">Viewed</div>} />
      </Routes>
    </MemoryRouter>,
  );

describe("NoteEdit if_body_rev conflict protection (core #210)", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    forgetDoors();
    const saved = saveVault(rec);
    dropClient(saved.key);
    setWhose(saved, "mine");
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    forgetDoors();
  });

  it("does not overwrite a transcript that arrived without moving updatedAt, reloads, and keeps the person's text", async () => {
    const hub = makeCoreHub({ initialBody: "_Transcript pending._", withBodyRev: true });
    vi.stubGlobal("fetch", hub.fetchImpl);

    openEditor();
    const box = (await screen.findByLabelText("The note's words")) as HTMLTextAreaElement;
    expect(box.value).toBe("_Transcript pending._");

    // A transcript lands on the hub without changing updatedAt
    hub.writeTranscript("Walked to the bakery and bought sourdough.");
    expect(hub.row.updatedAt).toBe(INITIAL_AT);

    // The person edits and saves
    fireEvent.change(box, { target: { value: "My quick thoughts before the transcript" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    // Conflict alert appears, transcript on hub is untouched, person's text stays in the editor
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/changed since you opened it/i);
    expect(hub.patches).toHaveLength(1);
    expect(hub.patches[0]).toMatchObject({
      body: "My quick thoughts before the transcript",
      if_updated_at: INITIAL_AT,
      if_body_rev: bodyRev("_Transcript pending._"),
    });
    expect(hub.row.body).toBe("Walked to the bakery and bought sourdough.");
    expect(box.value).toBe("My quick thoughts before the transcript");

    // Clicking "Use theirs" loads the transcript and updates the editor's body_rev baseline
    fireEvent.click(screen.getByRole("button", { name: "Use theirs" }));
    expect(box.value).toBe("Walked to the bakery and bought sourdough.");

    // A follow-up edit now sends the transcript's body_rev and saves cleanly
    fireEvent.change(box, { target: { value: "Walked to the bakery and bought sourdough. Also milk." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(hub.patches).toHaveLength(2));
    expect(hub.patches[1]).toMatchObject({
      body: "Walked to the bakery and bought sourdough. Also milk.",
      if_updated_at: INITIAL_AT,
      if_body_rev: bodyRev("Walked to the bakery and bought sourdough."),
    });
    expect(hub.row.body).toBe("Walked to the bakery and bought sourdough. Also milk.");
  });

  it("Keep mine after a body_rev conflict saves against the reloaded body_rev", async () => {
    const hub = makeCoreHub({ initialBody: "_Transcript pending._", withBodyRev: true });
    vi.stubGlobal("fetch", hub.fetchImpl);

    openEditor();
    const box = (await screen.findByLabelText("The note's words")) as HTMLTextAreaElement;
    hub.writeTranscript("Transcript words.");

    fireEvent.change(box, { target: { value: "My own words." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await screen.findByRole("alert");
    expect(hub.row.body).toBe("Transcript words.");

    fireEvent.click(screen.getByRole("button", { name: "Keep mine" }));
    await waitFor(() => expect(hub.patches).toHaveLength(2));
    expect(hub.patches[1]).toMatchObject({
      body: "My own words.",
      if_updated_at: INITIAL_AT,
      if_body_rev: bodyRev("Transcript words."),
    });
    expect(hub.row.body).toBe("My own words.");
  });

  it("saves on a pre-#210 hub, which ignores if_body_rev", async () => {
    const hub = makeCoreHub({ initialBody: "Old hub note", withBodyRev: false });
    vi.stubGlobal("fetch", hub.fetchImpl);

    openEditor();
    const box = (await screen.findByLabelText("The note's words")) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "Updated old hub note" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(hub.patches).toHaveLength(1));
    expect(hub.patches[0]).toMatchObject({
      body: "Updated old hub note",
      if_updated_at: INITIAL_AT,
    });
    expect(hub.patches[0].if_body_rev).toBe(bodyRev("Old hub note"));
    expect(hub.row.body).toBe("Updated old hub note");
  });

  it("keeps baseRev across a WriteAsk return draft so a transcript arriving meanwhile still conflicts", async () => {
    const hub = makeCoreHub({ initialBody: "_Transcript pending._", withBodyRev: true });
    vi.stubGlobal("fetch", hub.fetchImpl);

    const key = "parachute.draft.v1:journal:" + NOTE_ID;
    sessionStorage.setItem(DRAFT_RETURN, key);
    sessionStorage.setItem(key, JSON.stringify({
      text: "Typed before WriteAsk",
      base: INITIAL_AT,
      baseRev: bodyRev("_Transcript pending._"),
      into: "journal",
    }));
    hub.writeTranscript("Transcript arrived while away at WriteAsk.");

    openEditor();
    const box = (await screen.findByLabelText("The note's words")) as HTMLTextAreaElement;
    expect(box.value).toBe("Typed before WriteAsk");

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("alert");
    expect(hub.patches[0]).toMatchObject({
      if_updated_at: INITIAL_AT,
      if_body_rev: bodyRev("_Transcript pending._"),
    });
    expect(hub.row.body).toBe("Transcript arrived while away at WriteAsk.");
  });
});
