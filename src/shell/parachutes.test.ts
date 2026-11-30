// Who starts on Parachute Simplified (docs/SIMPLE.md): a person new to the app signing in to Parachute Cloud, and no one
// else; and the list of Parachutes, written only where Parachute may write (docs/design/SCOPES.md: the sign-in reads the
// home only). The hub is faked at the network (its notes API); the app's own modules run as they are.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { afterSignIn, listWaiting } from "./parachutes";
import { setHome } from "./frameSource";
import { settingsNow } from "./homeSettings";
import { saveVault, type VaultRecord } from "../vault/store";
import { dropClient } from "../vault/client";
import { setWhose } from "../vault/whose";

const HUB = "https://cloud.example";
type Note = { id: string; path: string; tags: string[]; metadata: Record<string, unknown>; content: string; updatedAt: string };
let notes: Record<string, Note[]>;
let refuse: Set<string>;
const writes: { method: string; vault: string; body: Record<string, unknown> }[] = [];

/** A vault this sign-in brought, the person's own (as they said on Add a Parachute) unless `theirs`. */
function hold(vault: string, theirs = false, level: "read" | "write" = "read"): VaultRecord {
  const rec = saveVault({ issuer: HUB, vault, tokenEndpoint: `${HUB}/oauth/token`, clientId: "c", accessToken: "t", scope: level === "write" ? `vault:${vault}:read vault:${vault}:write` : `vault:${vault}:read`, addedAt: "2026-11-18T00:00:00Z" });
  setWhose(rec, theirs ? "theirs" : "mine");
  if (!theirs) setHome(rec.key);
  return rec;
}

beforeEach(() => {
  localStorage.clear();
  notes = {}; refuse = new Set(); writes.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input instanceof Request ? input.url : input));
    const m = /^\/vault\/([^/]+)\/api\/(records|notes)(?:\/([^/?]+))?$/.exec(u.pathname);
    if (!m) return new Response("no", { status: 404 });
    const [, vault, door, id] = m;
    if (door === "records") return new Response("no record door", { status: 404 });
    if (refuse.has(vault)) return new Response("down", { status: 503 });
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const list = (notes[vault] ??= []);
    if (method === "GET") {
      const tag = u.searchParams.get("tag");
      return Response.json(list.filter((n) => !tag || n.tags.includes(tag)));
    }
    const body = JSON.parse(String(init?.body ?? (input instanceof Request ? await input.text() : "{}"))) as Record<string, unknown>;
    writes.push({ method, vault, body });
    if (method === "POST") {
      const n: Note = { id: `n${list.length + 1}`, path: String(body.path), tags: (body.tags as string[]) ?? [], metadata: (body.metadata as Record<string, unknown>) ?? {}, content: String(body.content ?? ""), updatedAt: "2026-11-18T01:00:00Z" };
      list.push(n);
      return Response.json(n, { status: 201 });
    }
    const n = list.find((x) => x.id === id)!;
    Object.assign(n, { metadata: body.metadata ?? n.metadata, updatedAt: "2026-11-18T02:00:00Z" });
    return Response.json(n);
  }));
});
afterEach(() => { vi.unstubAllGlobals(); for (const k of ["garden", "work"]) dropClient(k); });

const settingsWritten = () => writes.find((w) => (w.body.metadata as { parachute?: unknown } | undefined)?.parachute)?.body.metadata as { parachute: Record<string, unknown> } | undefined;

describe("a sign-in chooses no bundle (T-476, 11-30: no choice means Parachute's own starting layout)", () => {
  it("a person new to the app on Parachute Cloud, with their home read only: nothing is written, and the list of Parachutes follows (with no bundle) once they let Parachute change notes there", async () => {
    const home = hold("garden");
    await afterSignIn(HUB);
    expect(writes).toEqual([]);
    expect(settingsNow().bundle).toBeNull();
    saveVault({ ...home, scope: "vault:garden:read vault:garden:write" });
    dropClient(home.key);
    await listWaiting();
    expect(settingsWritten()?.parachute).toMatchObject({ hubs: [{ hub: HUB }] });
    expect(settingsWritten()?.parachute).not.toHaveProperty("bundle");
    expect(settingsWritten()?.parachute).not.toHaveProperty("app");
    expect(writes.every((w) => w.vault === "garden")).toBe(true);
  });
  it("a home that may be written already: the note is made with the Parachute listed and no bundle", async () => {
    hold("garden", false, "write");
    await afterSignIn(HUB);
    expect(settingsWritten()?.parachute).toMatchObject({ hubs: [{ hub: HUB }] });
    expect(settingsWritten()?.parachute).not.toHaveProperty("bundle");
  });
  it("a person whose home already holds settings: what the note says stays", async () => {
    notes.work = [{ id: "s1", path: "Parachute/Settings", tags: ["parachute-settings"], metadata: { parachute: { hubs: [], bundle: "mine" } }, content: "", updatedAt: "2026-11-01T00:00:00Z" }];
    hold("work", false, "write");
    await afterSignIn(HUB);
    expect(settingsWritten()?.parachute).toMatchObject({ bundle: "mine", hubs: [{ hub: HUB }] });
  });
  it("a person this device started on `simple` before 11-30 (no note written yet): still `simple`, and the note made later says so", async () => {
    localStorage.setItem("parachute.app.simple-here.v1", "1");
    try {
      const home = hold("garden");
      await afterSignIn(HUB);
      expect(settingsNow().bundle).toBe("simple");
      saveVault({ ...home, scope: "vault:garden:read vault:garden:write" });
      dropClient(home.key);
      await listWaiting();
      expect(settingsWritten()?.parachute).toMatchObject({ bundle: "simple", hubs: [{ hub: HUB }] });
    } finally { localStorage.removeItem("parachute.app.simple-here.v1"); }
  });
  it("someone else's vaults only (none of the person's own): no settings note", async () => {
    hold("garden", true);
    await afterSignIn(HUB);
    expect(settingsWritten()).toBeUndefined();
  });
});
