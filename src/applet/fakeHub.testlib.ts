// Test support: a hub's notes door, in memory, behind `fetch` (the network is the one thing faked: the app's own vault
// client, kept copies and readers run as they do). Each vault is a list of notes, served at `<issuer>/vault/<name>/api/notes`
// with the filters the app asks by (`id`, `tag`, `path_prefix`, `limit`). The record door (`/api/records`) and anything
// else answers 404, as an older hub does. Change a vault's notes in place between reads; call `dropAllKept` and the
// components' and applets' `forget…` to read them again.
import { vi } from "vitest";
import { saveVault, type VaultRecord } from "../vault/store";

export type FakeNote = { id: string; path: string; extension?: string; content?: string; tags: string[]; metadata?: Record<string, unknown>; updatedAt?: string; createdAt?: string };
export type FakeHub = { vaults: Record<string, FakeNote[]>; asked: string[]; offline: boolean };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const tagged = (n: FakeNote, tag: string) => n.tags.some((t) => t === tag || t.startsWith(`${tag}/`));

/** Serve these vaults at `issuer` (one hub), and save a record for each on this device. */
export function fakeHub(vaults: Record<string, FakeNote[]>, issuer = "https://hub.example"): { hub: FakeHub; recs: Record<string, VaultRecord> } {
  const hub: FakeHub = { vaults, asked: [], offline: false };
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    hub.asked.push(url.pathname + url.search);
    if (hub.offline) throw new TypeError("Failed to fetch");
    const m = /^\/vault\/([^/]+)\/api\/notes$/.exec(url.pathname);
    const notes = m ? hub.vaults[decodeURIComponent(m[1])] : undefined;
    if (!notes) return json({ error: "not_found" }, 404);
    const q = url.searchParams;
    let out = notes.filter((n) => (!q.get("id") || n.id === q.get("id")) && (!q.get("tag") || tagged(n, q.get("tag")!))
      && (!q.get("path_prefix") || n.path.toLowerCase().startsWith(q.get("path_prefix")!.toLowerCase())));
    const limit = Number(q.get("limit") ?? 0);
    if (limit) out = out.slice(0, limit);
    return json(out.map((n) => ({ createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z", metadata: {}, ...n })));
  });
  const recs: Record<string, VaultRecord> = {};
  for (const vault of Object.keys(vaults)) recs[vault] = saveVault({ issuer, vault, tokenEndpoint: `${issuer}/oauth/token`, clientId: "c", accessToken: "t", refreshToken: "r", scope: "", addedAt: "" });
  return { hub, recs };
}

/** A component record: `component:<id>` in its fields, its code as content. */
export const componentNote = (id: string, content: string, over: Partial<FakeNote> = {}): FakeNote => ({
  id: `C-${id}`, path: `Components/${id}`, extension: "tsx", content, tags: ["component"],
  metadata: { component: { contract: 1, id, name: id[0].toUpperCase() + id.slice(1) } }, ...over,
});

/** An applet record: a minimal contract 2 manifest, its code as content. */
export const appletNote = (id: string, path: string, content: string, over: Partial<FakeNote> = {}, fields: Record<string, unknown> = {}): FakeNote => ({
  id: `A-${id}`, path, extension: "tsx", content, tags: ["applet"],
  metadata: { applet: { contract: 2, id, name: id[0].toUpperCase() + id.slice(1), access: [{ vault: "here", allow: [{ path: "Notes/", verbs: ["read"] }] }] }, ...fields }, ...over,
});
