// The person's frame record is read from the hub itself, never from a copy kept of an earlier read (T-798). A copy kept
// before "Make this mine" ("no frame here") can outlive the write: a write elsewhere in the app while the read after it
// was on its way leaves the old copy on disk, and the next start answered from it. Read as "the record is gone", that
// copy wiped the frame the person had just allowed. Here the real vault client and read cache, the hub faked at fetch.
import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findVault, saveVault } from "../vault/store";
import { hubFetchFor } from "../vault/client";
import { dropAllKept } from "../vault/readCache";
import { FRAMES_KEY, FRAME_TAG, readFrameRecord, useFrameSource } from "./frameSource";
import type { Kept } from "./frameChoice";

const SOURCE = "export default function Frame() { return null; }";
const record = { id: "frame-1", path: "Parachute/Frame", extension: "tsx", tags: [FRAME_TAG], content: SOURCE, metadata: { frame: { based_on: "tsx:old" } }, updatedAt: "2026-12-15T00:00:00Z" };

/** The home hub's notes, as a query by the frame's tag answers them. */
let notes: unknown[] = [];
const asked: string[] = [];
const answer = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  asked.push(`${(init?.method ?? "GET").toUpperCase()} ${url}`);
  // an engine before the record door (and schema 34): the notes route
  if (url.includes("/api/records") || url.endsWith("/api/vault")) return new Response('{"error":"not_found"}', { status: 404, headers: { "content-type": "application/json" } });
  if (url.includes("/api/notes")) return new Response(JSON.stringify(notes), { status: 200, headers: { "content-type": "application/json" } });
  return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
};
const hub = vi.fn(answer);
const kept = (): Kept => JSON.parse(localStorage.getItem(FRAMES_KEY) ?? "{}") as Kept;
const settle = () => new Promise((r) => setTimeout(r, 10));

beforeEach(() => {
  localStorage.clear(); dropAllKept(); notes = []; asked.length = 0;
  hub.mockImplementation(answer);
  vi.stubGlobal("fetch", hub);
  saveVault({ issuer: "https://hub.example", vault: "home", tokenEndpoint: "https://hub.example/oauth/token", clientId: "c", accessToken: "tok", scope: "vault:home:read vault:home:write", addedAt: "2026-12-01T00:00:00Z" });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("the frame record is the hub's own (T-798)", () => {
  it("a kept copy from before Make this mine never wipes the frame the person allowed", async () => {
    // Settings read the home vault before the record was made: no frame here
    await readFrameRecord();
    // the record was made and allowed (makeThisMine, allowFrame); the read after it wasn't kept (a write elsewhere in the
    // app landed while it was on its way), so the copy kept of the read still says "no frame here"
    notes = [record];
    localStorage.setItem(FRAMES_KEY, JSON.stringify({ approved: { vault: "home", noteId: record.id, hash: "tsx:x", js: "", t: "t", source: SOURCE, kind: "tsx", mode: "sealed" } }));
    // the frame is shown again (the next start reads the record)
    await readFrameRecord();
    await settle();
    expect(kept().approved?.noteId).toBe(record.id);
    const { result } = renderHook(() => useFrameSource());
    expect(result.current.read?.state).toBe("found");
  });

  it("offline, the frame allowed before still runs: a read that reaches no hub keeps it", async () => {
    localStorage.setItem(FRAMES_KEY, JSON.stringify({ approved: { vault: "home", noteId: record.id, hash: "tsx:x", js: "", t: "t", source: SOURCE, kind: "tsx", mode: "sealed" } }));
    hub.mockImplementation(async () => { throw new TypeError("Failed to fetch"); });
    await readFrameRecord();
    const { result } = renderHook(() => useFrameSource());
    expect(result.current.read?.state).toBe("unreachable");
    expect(kept().approved?.noteId).toBe(record.id);
    // back online, and the record read again (Settings): its own answer doesn't start another read beside it
    notes = [record];
    let frameReads = 0;
    hub.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => { if (String(input).includes("tag=parachute-frame")) frameReads++; return answer(input, init); });
    await readFrameRecord();
    await settle();
    expect(frameReads).toBe(1);
    expect(renderHook(() => useFrameSource()).result.current.read?.state).toBe("found");
    // offline again; back online: the first answer from the home hub (any of the app's calls) reads the record again
    hub.mockImplementation(async () => { throw new TypeError("Failed to fetch"); });
    await readFrameRecord();
    notes = [record];
    hub.mockImplementation(answer);
    await hubFetchFor(findVault("home")!)("https://hub.example/vault/home/api/notes?tag=journal");
    // (that read runs on its own, after the answer: waited for, not timed)
    const after = renderHook(() => useFrameSource()).result;
    await vi.waitFor(() => expect(after.current.read?.state).toBe("found"));
  });

  it("a frame read that fails while the hub answers the app's other calls is made again once, not on every answer", async () => {
    // the frame's query alone gets no answer the app can read; everything else is answered
    let frameReads = 0;
    hub.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("tag=parachute-frame")) { frameReads++; throw new TypeError("Failed to fetch"); }
      return answer(input, init);
    });
    await readFrameRecord();
    expect(frameReads).toBe(1);
    const other = hubFetchFor(findVault("home")!);
    for (let k = 0; k < 4; k++) { await other("https://hub.example/vault/home/api/notes?tag=journal"); await settle(); }
    expect(frameReads).toBe(2);
  });
});
