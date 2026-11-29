// jobs.watch as an applet has it (docs/design/JOBS.md): the real kit in a window of its own, its calls carried to the
// real session and vault module, the vault's live query a stand-in the test pushes events through.
//   - every job in a folder shares one watch of the vault, which ends with the last job watched
//   - the read made on joining never overwrites a newer change the watch already handed on
//   - a watch that couldn't open is said, and the next jobs.watch on the folder tries again
import { describe, expect, it } from "vitest";
// @ts-expect-error jsdom ships no types; vitest's own environment uses it the same way
import { JSDOM } from "jsdom";
import { VaultClient } from "@openparachute/surface-client/vault-client";
import { FRAME_KIT } from "./frameKit";
import { createSession } from "../session";
import { createRouter } from "../router";
import { createVaultModule, type VaultDeps, type VaultNote, type WatchEvent } from "../modules/vault";
import { parseManifest } from "../manifest";
import { resolvedOf } from "../discovery";
import { RECIPES } from "../fixtures";

type Job = { id: string; path: string; updatedAt?: string; fields?: Record<string, unknown> } | null;
type Jobs = { watch(job: { id: string; path: string }, cb: (j: Job) => void, onError?: (e: unknown) => void): () => void };
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

function frame(o: { readMs?: number; refuseFirst?: boolean } = {}) {
  const manifest = (() => { const r = parseManifest(RECIPES); if (!r.ok) throw new Error(r.error); return r.manifest; })();
  const job = (id: string, status: string, at: string): VaultNote => ({ id, path: `Recipes/Jobs/${id}`, content: "", tags: ["job"], metadata: { kind: "word-sound", status }, updatedAt: at });
  const notes: VaultNote[] = [job("j1", "waiting", "2026-11-29T10:00:00.000Z"), job("j2", "waiting", "2026-11-29T10:00:00.000Z")];
  const live: { on: (e: WatchEvent) => void; stopped: boolean }[] = [];
  let refuse = !!o.refuseFirst;
  const vault: VaultDeps = {
    async listPaths() { return []; },
    async getNote(ref) {
      const n = notes.find((x) => x.id === ref || x.path === ref);
      if (!n) throw new Error("missing");
      const copy = { ...n, metadata: { ...n.metadata } }; // as read now
      if (o.readMs) await tick(o.readMs);
      return copy;
    },
    async search() { return []; },
    watch(_prefix, on) {
      if (refuse) { refuse = false; throw new Error("no live query here"); }
      const w = { on, stopped: false };
      live.push(w);
      return () => { w.stopped = true; };
    },
  };
  const dom = new JSDOM("<!doctype html><body></body>", { runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window as unknown as Window & typeof globalThis & { eval(s: string): unknown };
  const deliver = (data: unknown) => { const ev = new w.MessageEvent("message", { data }); Object.defineProperty(ev, "source", { value: shell }); w.dispatchEvent(ev); };
  let session: ReturnType<typeof createSession>;
  const router = createRouter([createVaultModule(vault, { emit: (event, data) => session.sendEvent(event, data) })]);
  session = createSession({ post: (m) => setTimeout(() => deliver(m), 0), router, grant: resolvedOf(manifest) });
  const shell = { postMessage: (m: never) => { const x = JSON.parse(JSON.stringify(m)); if ((x as { pfr?: number }).pfr === 1 || (x as { uni?: number }).uni === 1) session.handle(x); } };
  Object.defineProperty(w, "parent", { value: shell, configurable: true });
  Object.assign(w, { TextEncoder, TextDecoder, Response, __UniVC: { VaultClient } });
  w.eval(FRAME_KIT);
  deliver({ uni: 1, event: "ready", data: { contract: 1, saved: {} } });
  const jobs = (w as unknown as { parachute: { jobs: Jobs } }).parachute.jobs;
  /** The hub changes a job: the record now, and the live query says so. */
  const change = (id: string, status: string, at: string) => {
    const n = notes.find((x) => x.id === id)!;
    n.metadata = { ...n.metadata, status }; n.updatedAt = at;
    for (const l of live) if (!l.stopped) l.on({ upsert: { ...n } });
  };
  return { jobs, live, change, notes };
}

describe("jobs.watch (the frame's kit)", () => {
  it("every job in a folder shares one watch of the vault, which ends with the last", async () => {
    const f = frame();
    const seen1: string[] = [], seen2: string[] = [];
    const stop1 = f.jobs.watch({ id: "j1", path: "Recipes/Jobs/j1" }, (j) => seen1.push(String(j?.fields?.status)));
    const stop2 = f.jobs.watch({ id: "j2", path: "Recipes/Jobs/j2" }, (j) => seen2.push(String(j?.fields?.status)));
    await tick(80);
    expect(f.live).toHaveLength(1);
    f.change("j2", "done", "2026-11-29T10:00:02.000Z");
    await tick(60);
    expect(seen2.at(-1)).toBe("done");
    expect(seen1).not.toContain("done");
    stop1();
    await tick(60);
    expect(f.live[0]!.stopped).toBe(false);
    stop2();
    await tick(60);
    expect(f.live[0]!.stopped).toBe(true);
  });

  it("a read made on joining that answers after a newer change never puts the job back", async () => {
    const f = frame({ readMs: 150 });
    const first: string[] = [];
    // a watch already open for the folder (its first snapshot came and went)
    f.jobs.watch({ id: "j1", path: "Recipes/Jobs/j1" }, (j) => first.push(String(j?.fields?.status)));
    await tick(250);
    f.live[0]!.on({ snapshot: [] });
    const seen: string[] = [];
    f.jobs.watch({ id: "j2", path: "Recipes/Jobs/j2" }, (j) => seen.push(String(j?.fields?.status)));
    // the helper finishes it while the read of j2 (as waiting) is still on its way
    await tick(30);
    f.change("j2", "done", "2026-11-29T10:00:05.000Z");
    f.notes.find((n) => n.id === "j2")!.metadata = { kind: "word-sound", status: "done" };
    await tick(400);
    expect(seen.at(-1)).toBe("done");
  });

  it("a watch that couldn't open is said, and the next jobs.watch tries again", async () => {
    const f = frame({ refuseFirst: true });
    const errors: unknown[] = [];
    f.jobs.watch({ id: "j1", path: "Recipes/Jobs/j1" }, () => {}, (e) => errors.push(e));
    await tick(80);
    expect(errors).toHaveLength(1);
    expect(f.live).toHaveLength(0);
    f.jobs.watch({ id: "j2", path: "Recipes/Jobs/j2" }, () => {});
    await tick(80);
    expect(f.live).toHaveLength(1);
  });
});
