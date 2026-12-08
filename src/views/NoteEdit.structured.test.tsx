// Red-first tests for T-625 parse-gated editing in NoteEdit.tsx:
// monospace surface for .csv/.yaml/.json, parse gate blocking invalid saves while keeping text intact,
// Format button for JSON, security boundary blocking code/app-owned notes, and .md completely unchanged.
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import NoteEdit from "./NoteEdit";
import { dropClient } from "../vault/client";
import { forgetDoors } from "../vault/records";
import { saveVault } from "../vault/store";
import { setWhose } from "../vault/whose";

const vaultRec = {
  issuer: "https://hub.example",
  vault: "data",
  url: "https://hub.example/vault/data",
  tokenEndpoint: "https://hub.example/oauth/token",
  clientId: "c",
  accessToken: "tok",
  refreshToken: "ref",
  scope: "vault:data:read vault:data:write",
  addedAt: "2026-12-01T00:00:00.000Z",
};

const NOTE_ID = "01M8R3VP7P9XW17EQQFZ6BS999";
const AT = "2026-12-01T10:00:00.000Z";

function makeHub(record: { path: string; extension: string; body: string; tags?: string[]; types?: string[] }) {
  const row = {
    id: NOTE_ID,
    path: record.path,
    extension: record.extension,
    body: record.body,
    fields: {},
    tags: record.tags ?? [],
    types: record.types ?? [],
    createdAt: AT,
    updatedAt: AT,
  };
  const patches: Record<string, unknown>[] = [];
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    const method = (init?.method ?? "GET").toUpperCase();
    if (url.pathname.endsWith("/api/records") && url.searchParams.get("limit") === "1") return json(200, []);
    if (url.pathname.endsWith("/api/records") && url.searchParams.get("id") === NOTE_ID) return json(200, [row]);
    if (url.pathname.endsWith(`/api/records/${NOTE_ID}`) && method === "GET") return json(200, row);
    if (url.pathname.endsWith(`/api/records/${NOTE_ID}`) && method === "PATCH") {
      const payload = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      patches.push(payload);
      if (typeof payload.body === "string") row.body = payload.body;
      row.updatedAt = "2026-12-01T10:05:00.000Z";
      return json(200, row);
    }
    return json(404, { error: "not_found" });
  }) as typeof fetch;

  return { row, patches, fetchImpl };
}

const openEditor = () =>
  render(
    <MemoryRouter initialEntries={[`/v/data/n/${NOTE_ID}/edit`]}>
      <Routes>
        <Route path="/v/:vault/n/:id/edit" element={<NoteEdit />} />
        <Route path="/v/:vault/n/:id" element={<div data-testid="note-view">Viewed</div>} />
      </Routes>
    </MemoryRouter>,
  );

describe("NoteEdit: parse-gated structured editing & security boundaries", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    forgetDoors();
    const saved = saveVault(vaultRec);
    dropClient(saved.key);
    setWhose(saved, "mine");
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    forgetDoors();
  });

  it("blocks invalid JSON save with inline error keeping text intact, formats valid JSON, and saves valid JSON", async () => {
    const hub = makeHub({ path: "Data/config", extension: "json", body: '{"host":"local","port":8080}' });
    vi.stubGlobal("fetch", hub.fetchImpl);

    openEditor();
    const box = (await screen.findByLabelText("The note's words")) as HTMLTextAreaElement;
    expect(box.className).toContain("note-text-mono");
    expect(screen.getByText("JSON")).toBeTruthy();

    // Invalid JSON blocks save and keeps text intact
    fireEvent.change(box, { target: { value: '{"host": "local",}' } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/json/i);
    expect(hub.patches).toHaveLength(0);
    expect(box.value).toBe('{"host": "local",}');

    // Valid JSON + Format pretty-prints with 2 spaces
    fireEvent.change(box, { target: { value: '{"host":"local","port":9090}' } });
    fireEvent.click(screen.getByRole("button", { name: "Format" }));
    expect(box.value).toBe('{\n  "host": "local",\n  "port": 9090\n}');

    // Valid JSON saves cleanly
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(hub.patches).toHaveLength(1));
    expect(hub.row.body).toBe('{\n  "host": "local",\n  "port": 9090\n}');
  });

  it("blocks invalid YAML save with line error and allows valid YAML save", async () => {
    const hub = makeHub({ path: "Config/site", extension: "yaml", body: "name: garden\nport: 4000\n" });
    vi.stubGlobal("fetch", hub.fetchImpl);

    openEditor();
    const box = (await screen.findByLabelText("The note's words")) as HTMLTextAreaElement;
    expect(box.className).toContain("note-text-mono");
    expect(screen.queryByRole("button", { name: "Format" })).toBeNull();

    fireEvent.change(box, { target: { value: "name: garden\nbad: [1, 2\n" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/yaml|line/i);
    expect(hub.patches).toHaveLength(0);
    expect(box.value).toBe("name: garden\nbad: [1, 2\n");

    fireEvent.change(box, { target: { value: "name: garden\nport: 5000\n" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(hub.patches).toHaveLength(1));
    expect(hub.row.body).toBe("name: garden\nport: 5000\n");
  });

  it("blocks invalid CSV save (unclosed quote) and allows valid CSV save", async () => {
    const hub = makeHub({ path: "Data/expenses", extension: "csv", body: "item,amount\nBeans,4.50\n" });
    vi.stubGlobal("fetch", hub.fetchImpl);

    openEditor();
    const box = (await screen.findByLabelText("The note's words")) as HTMLTextAreaElement;
    expect(box.className).toContain("note-text-mono");

    fireEvent.change(box, { target: { value: 'item,amount\n"Unclosed,4.50\n' } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/quote|line 2/i);
    expect(hub.patches).toHaveLength(0);
    expect(box.value).toBe('item,amount\n"Unclosed,4.50\n');

    fireEvent.change(box, { target: { value: 'item,amount\n"Beans, green",4.50\n' } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(hub.patches).toHaveLength(1));
  });

  it("leaves .md editing behavior completely unchanged (serif prose, no Format button, no parse gate)", async () => {
    const hub = makeHub({ path: "Notes/Journal", extension: "md", body: "Hello {unclosed [markdown" });
    vi.stubGlobal("fetch", hub.fetchImpl);

    openEditor();
    const box = (await screen.findByLabelText("The note's words")) as HTMLTextAreaElement;
    expect(box.className).not.toContain("note-text-mono");
    expect(screen.queryByRole("button", { name: "Format" })).toBeNull();

    fireEvent.change(box, { target: { value: "Still free-form { [ \" prose" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(hub.patches).toHaveLength(1));
  });

  it.each([
    ["code tsx", { path: "Applets/Tool", extension: "tsx", body: "export default () => null;" }],
    ["code js", { path: "Scripts/helper", extension: "js", body: "console.log(1);" }],
    ["code ts", { path: "Scripts/types", extension: "ts", body: "export type X = 1;" }],
    ["code css", { path: "Styles/site", extension: "css", body: "body {}" }],
    ["tier-0 yaml", { path: ".parachute/notes-meta/01ABC", extension: "yaml", body: "id: 1" }],
    ["tier-1 json", { path: "Parachute/Approvals/hub/data/01ABC", extension: "json", body: "{}" }],
  ])("blocks editing protected %s records", async (_label, record) => {
    const hub = makeHub(record);
    vi.stubGlobal("fetch", hub.fetchImpl);

    openEditor();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/isn't changed here/i);
    expect(screen.queryByLabelText("The note's words")).toBeNull();
  });
});
