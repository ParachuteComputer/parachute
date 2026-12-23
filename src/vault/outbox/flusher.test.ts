// The outbox's sender against a hub that keeps records as core does (#254: a device's ULID id and created_at, 409
// id_conflict for an id a record has or had, 409 for a path held), with the ways a real one fails put in its way.
import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { createFlusher, fold, pathWith, type CreateBody, type HubAnswer, type OutboxHub, type PatchBody } from "./flusher";
import { createOutboxStore, memoryBackend } from "./store";
import type { OutboxItem } from "./types";
import { ulid } from "./ulid";
import { mergeKeptWithOutbox } from "../kept/query";
import type { KeptFolder, KeptRecord } from "../kept/types";

type Rec = { id: string; path: string; content: string; updatedAt: string; metadata: Record<string, unknown>; tags: string[] };
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const rev = (s: string) => sha(s).slice(0, 16);

class Hub implements OutboxHub {
  records = new Map<string, Rec>();
  deleted = new Set<string>();
  versionsOf = new Map<string, { hash: string; at: string }[]>();
  calls: string[] = [];
  /** answers put in the way of the next calls of a kind ("create", "get", "patch"): a status, or "lost" (done, no answer) */
  queue: Record<string, (number | "lost" | "hang")[]> = {};
  idAware = true;
  refreshes = 0;
  refreshOk = false;
  /** what a refresh that brings no token says: the hub's no, or no answer at all */
  refreshFails: "refused" | "unreachable" = "refused";
  /** held: the next create waits for this before it answers (its send on its way meanwhile) */
  gate: Promise<void> | null = null;
  tick = 0;
  private stamp() { return new Date(Date.UTC(2026, 11, 10, 12, 0, this.tick++)).toISOString(); }
  private take(kind: string): number | "lost" | "hang" | undefined { return this.queue[kind]?.shift(); }
  private byPath(p: string) { return [...this.records.values()].find((r) => r.path === p); }
  put(r: Partial<Rec> & { path: string; content: string }): Rec {
    const rec: Rec = { id: r.id ?? ulid(), path: r.path, content: r.content, updatedAt: this.stamp(), metadata: r.metadata ?? {}, tags: r.tags ?? [] };
    this.records.set(rec.id, rec);
    return rec;
  }
  edit(id: string, change: Partial<Rec>) {
    const r = this.records.get(id)!;
    const at = this.stamp();
    this.versionsOf.set(id, [...(this.versionsOf.get(id) ?? []), { hash: sha(r.content), at }]);
    Object.assign(r, change, { updatedAt: at });
  }
  async create(b: CreateBody): Promise<HubAnswer> {
    this.calls.push(`create ${b.path}`);
    if (this.gate) { const g = this.gate; this.gate = null; await g; }
    const t = this.take("create");
    if (typeof t === "number") return { status: t, body: { message: `refused ${t}` } };
    if (this.idAware && (this.records.has(b.id) || this.deleted.has(b.id))) return { status: 409, body: { error: "id_conflict", error_type: "id_conflict", id: b.id } };
    if (this.byPath(b.path)) return { status: 409, body: { error: "path_conflict", error_type: "path_conflict" } };
    const rec = this.put({ ...(this.idAware ? { id: b.id } : {}), path: b.path, content: b.content, metadata: b.metadata ?? {}, tags: b.tags ?? [] });
    if (t === "lost") return { status: 0, body: null };
    // landed, and the app stopped before the answer came
    if (t === "hang") return new Promise<HubAnswer>(() => {});
    return { status: 201, body: { ...rec } };
  }
  async get(ref: string): Promise<HubAnswer> {
    this.calls.push(`get ${ref}`);
    const t = this.take("get");
    if (typeof t === "number") return { status: t, body: null };
    const r = this.records.get(ref) ?? this.byPath(ref);
    return r ? { status: 200, body: { ...r } } : { status: 404, body: { error: "not_found" } };
  }
  async patch(id: string, b: PatchBody): Promise<HubAnswer> {
    this.calls.push(`patch ${id}`);
    const t = this.take("patch");
    if (typeof t === "number") return { status: t, body: { message: `refused ${t}` } };
    const r = this.records.get(id);
    if (!r) return { status: 404, body: null };
    // (as core: a change names the version it was written on, or says force)
    if (!b.if_updated_at && !(b as { force?: boolean }).force) return { status: 400, body: { message: "update requires `if_updated_at` (the note's last-seen updated_at) or `force: true`." } };
    if (b.if_updated_at && b.if_updated_at !== r.updatedAt) return { status: 409, body: { error: "conflict" } };
    if (b.if_body_rev && b.if_body_rev !== rev(r.content)) return { status: 409, body: { error: "conflict" } };
    const tags = new Set(r.tags);
    for (const n of b.tags?.add ?? []) tags.add(n);
    for (const n of b.tags?.remove ?? []) tags.delete(n);
    this.edit(id, { ...(b.content !== undefined ? { content: b.content } : {}), metadata: { ...r.metadata, ...b.metadata }, tags: [...tags] });
    if (t === "lost") return { status: 0, body: null };
    return { status: 200, body: { ...this.records.get(id)! } };
  }
  attached: { id: string; size: number; type: string; transcribe?: boolean; diarize?: boolean | "auto" }[] = [];
  attachedRecordings: { id: string; recording: string; transcribe?: boolean; diarize?: boolean | "auto" }[] = [];
  async versions(id: string) { return this.versionsOf.get(id) ?? []; }
  /** the storage paths on each record (as core keeps an attachment: a random path of its own for each upload) */
  files = new Map<string, string[]>();
  uploads = 0;
  /** answers for the step after the upload (the file in storage, not on the record) */
  linkQueue: number[] = [];
  async attach(id: string, bytes: ArrayBuffer, type: string, transcribe?: boolean, diarize?: boolean | "auto", _meta?: unknown, uploaded?: (path: string) => Promise<void>, stored?: string): Promise<HubAnswer> {
    this.calls.push(`attach ${id}`);
    const t = this.take("attach");
    if (typeof t === "number") return { status: t, body: { message: `refused ${t}` } };
    if (!this.records.has(id)) return { status: 404, body: { error: "not_found" } };
    const path = stored ?? `2026-12-10/${++this.uploads}.bin`;
    if (!stored) await uploaded?.(path);
    const link = this.linkQueue.shift();
    if (link !== undefined) return { status: link, body: null };
    this.attached.push({ id, size: bytes.byteLength, type, transcribe, ...(diarize !== undefined ? { diarize } : {}) });
    this.files.set(id, [...(this.files.get(id) ?? []), path]);
    // on the record, and the line dropped before the answer came
    if (t === "lost") return { status: 0, body: null };
    return { status: 201, body: {} };
  }
  listQueue: number[] = [];
  async attachments(id: string): Promise<HubAnswer> {
    this.calls.push(`attachments ${id}`);
    const t = this.listQueue.shift();
    if (t !== undefined) return { status: t, body: { message: `refused ${t}` } };
    if (!this.records.has(id)) return { status: 404, body: { error: "not_found" } };
    return { status: 200, body: (this.files.get(id) ?? []).map((path, k) => ({ id: `att${k}`, path, mimeType: "image/png" })) };
  }
  async attachRecording(id: string, blob: { recording: string; transcribe?: boolean; diarize?: boolean | "auto" }): Promise<HubAnswer> {
    this.calls.push(`attachRecording ${id} ${blob.recording}`);
    const t = this.take("attachRecording");
    if (typeof t === "number") return { status: t, body: { message: `refused ${t}` } };
    if (!this.records.has(id)) return { status: 404, body: { error: "not_found" } };
    this.attachedRecordings.push({ id, recording: blob.recording, transcribe: blob.transcribe, ...(blob.diarize !== undefined ? { diarize: blob.diarize } : {}) });
    return { status: 201, body: {} };
  }
  async refresh() { this.refreshes++; return this.refreshOk ? "ok" as const : this.refreshFails; }
}

function setup(hubs: Record<string, Hub> = { kitchen: new Hub() }, o: { allowed?: (i: OutboxItem, p: string | null) => string | null } = {}) {
  let t = Date.UTC(2026, 11, 10, 9, 0, 0);
  const backend = memoryBackend();
  const store = createOutboxStore(backend, () => t);
  const timers: { at: number; f: () => void }[] = [];
  const f = createFlusher({
    store, hubFor: (i) => hubs[i.vault.key] ?? null, allowed: o.allowed, now: () => t, random: () => 0.5,
    setTimer: (fn, ms) => { const e = { at: t + ms, f: fn }; timers.push(e); return e; },
    clearTimer: (e) => { const k = timers.indexOf(e as never); if (k >= 0) timers.splice(k, 1); },
    bodyRev: async (s) => rev(s), sha256: async (s) => sha(s),
  });
  let n = 0;
  const item = (p: Partial<OutboxItem> & Pick<OutboxItem, "kind">): OutboxItem => {
    const id = p.id ?? ulid(t + n);
    const madeAt = new Date(t + n++ * 1000).toISOString();
    return { id, record: p.kind === "create" ? id : "", vault: { origin: "http://hub", name: "kitchen", key: "kitchen", account: null }, subject: { kind: "shell" }, madeAt, payload: {}, state: "waiting", tries: 0, ...p } as OutboxItem;
  };
  const queue = async (p: Partial<OutboxItem> & Pick<OutboxItem, "kind">) => { const i = item(p); await store.put(i); return i; };
  return {
    store, f, backend, hubs, queue, item, timers,
    advance: async (ms: number) => { t += ms; for (const e of timers.filter((x) => x.at <= t)) { timers.splice(timers.indexOf(e), 1); e.f(); } await f.settled(); },
    pass: async () => { await f.kick(); await f.settled(); },
    state: (id: string) => store.get(id)?.state,
  };
}
const inVault = (key: string) => ({ vault: { origin: "http://hub", name: key, key, account: null } });

describe("the outbox's sender", () => {
  it("sends creates one at a time, oldest first, with the device's id and when it was written", async () => {
    const s = setup();
    const a = await s.queue({ kind: "create", payload: { path: "Notes/A", body: "a" } });
    const b = await s.queue({ kind: "create", payload: { path: "Notes/B", body: "b" } });
    await s.pass();
    const hub = s.hubs.kitchen;
    expect(hub.calls).toEqual(["create Notes/A", "create Notes/B"]);
    expect(hub.records.get(a.id)?.content).toBe("a");
    expect(hub.records.get(b.id)?.content).toBe("b");
    expect(s.state(a.id)).toBe("done");
    expect(s.store.get(a.id)?.result).toEqual({ id: a.id, path: "Notes/A" });
  });

  it("an item left sending when the app stopped is looked for before it is sent again: one record", async () => {
    const s = setup();
    const a = s.item({ kind: "create", payload: { path: "Notes/A", body: "a" } });
    // it reached the hub, then the app stopped before the answer was kept
    s.hubs.kitchen.put({ id: a.id, path: "Notes/A", content: "a" });
    await s.store.put({ ...a, state: "sending", sentOnce: true });
    await s.pass();
    expect(s.state(a.id)).toBe("done");
    expect(s.hubs.kitchen.records.size).toBe(1);
    expect(s.hubs.kitchen.calls).toEqual([`get ${a.id}`]);
  });

  it("an answer lost on its way back: the next try finds the record by its id and makes no second one", async () => {
    const s = setup();
    s.hubs.kitchen.queue.create = ["lost"];
    const a = await s.queue({ kind: "create", payload: { path: "Notes/A", body: "a" } });
    await s.pass();
    expect(s.state(a.id)).toBe("waiting");
    expect(s.store.get(a.id)?.sentOnce).toBe(true);
    await s.advance(5000);
    expect(s.state(a.id)).toBe("done");
    expect(s.hubs.kitchen.records.size).toBe(1);
  });

  it("on a hub that ignores the id (before core #254), a lost answer is found by its path and body", async () => {
    const s = setup();
    s.hubs.kitchen.idAware = false;
    s.hubs.kitchen.queue.create = ["lost"];
    const a = await s.queue({ kind: "create", payload: { path: "Notes/A", body: "a" } });
    await s.pass();
    await s.advance(5000);
    expect(s.state(a.id)).toBe("done");
    expect(s.hubs.kitchen.records.size).toBe(1);
  });

  it("409 id_conflict: a record with its id is its own (done); an id used up by a deleted one gets a fresh ULID", async () => {
    const s = setup();
    const a = s.item({ kind: "create", payload: { path: "Notes/A", body: "a" } });
    s.hubs.kitchen.put({ id: a.id, path: "Notes/A", content: "a" });
    await s.store.put(a);
    const b = await s.queue({ kind: "create", payload: { path: "Notes/B", body: "b" } });
    s.hubs.kitchen.deleted.add(b.id);
    // a change queued on b's record follows it to its new id
    const c = await s.queue({ kind: "change", record: b.id, payload: { body: "b2" } });
    await s.pass();
    expect(s.state(a.id)).toBe("done");
    expect(s.hubs.kitchen.records.size).toBe(2);
    const moved = s.store.get(b.id)!;
    expect(moved.state).toBe("done");
    expect(moved.record).not.toBe(b.id);
    expect(s.hubs.kitchen.records.get(moved.record)?.content).toBe("b2");
    expect(s.store.get(c.id)?.record).toBe(moved.record);
  });

  it("a path another record holds: the name gets its time, the id stays", async () => {
    const s = setup();
    s.hubs.kitchen.put({ path: "Notes/Walk.md", content: "theirs" });
    const a = await s.queue({ kind: "create", payload: { path: "Notes/Walk.md", body: "mine" } });
    await s.pass();
    const made = s.hubs.kitchen.records.get(a.id)!;
    expect(made.content).toBe("mine");
    expect(made.path).toMatch(/^Notes\/Walk \d\d-\d\d\.md$/);
    expect(s.store.get(a.id)?.result?.path).toBe(made.path);
  });

  it("a change waits for what goes first (after, and an earlier item on its record)", async () => {
    const s = setup();
    const a = await s.queue({ kind: "create", payload: { path: "Notes/A", body: "a" } });
    const c = await s.queue({ kind: "change", record: a.id, payload: { body: "a, then more" } });
    await s.pass();
    expect(s.hubs.kitchen.calls[0]).toBe("create Notes/A");
    expect(s.hubs.kitchen.records.get(a.id)?.content).toBe("a, then more");
    expect(s.state(c.id)).toBe("done");
  });

  it("folds consecutive changes to one record: the latest body on the earliest base, fields laid over", async () => {
    const s = setup();
    const r = s.hubs.kitchen.put({ path: "Notes/R", content: "v1", metadata: { a: 1 } });
    const base = { updatedAt: r.updatedAt, bodyRev: rev("v1") };
    const one = await s.queue({ kind: "change", record: r.id, payload: { body: "v2", fields: { a: 2, b: 1 }, tags: { add: ["x"] }, base } });
    const two = await s.queue({ kind: "change", record: r.id, payload: { body: "v3", fields: { b: 2 }, tags: { add: ["y"], remove: ["x"] }, base: { updatedAt: "later", bodyRev: rev("v2") } } });
    await s.pass();
    expect(s.hubs.kitchen.calls.filter((c) => c.startsWith("patch"))).toHaveLength(1);
    expect(s.hubs.kitchen.records.get(r.id)).toMatchObject({ content: "v3", metadata: { a: 2, b: 2 }, tags: ["y"] });
    expect(s.state(one.id)).toBe("done");
    expect(s.store.get(two.id)).toBeNull();
    const { keep, gone } = fold([one, two]);
    expect(keep[0].payload.base).toEqual(base);
    expect(gone.get(two.id)).toBe(one.id);
  });

  it("a change whose record moved, its body as it was (only fields): laid on the new version", async () => {
    const s = setup();
    const r = s.hubs.kitchen.put({ path: "Notes/R", content: "v1" });
    const base = { updatedAt: r.updatedAt, bodyRev: rev("v1") };
    s.hubs.kitchen.edit(r.id, { metadata: { status: "read" } });
    const c = await s.queue({ kind: "change", record: r.id, payload: { body: "mine", fields: { mood: "glad" }, base } });
    await s.pass();
    expect(s.state(c.id)).toBe("done");
    expect(s.hubs.kitchen.records.get(r.id)).toMatchObject({ content: "mine", metadata: { status: "read", mood: "glad" } });
  });

  it("a change whose body moved elsewhere: an offline copy beside it at once, theirs untouched, a conflict for Needs you", async () => {
    const s = setup();
    const r = s.hubs.kitchen.put({ path: "Notes/Plan.md", content: "v1" });
    const base = { updatedAt: r.updatedAt, bodyRev: rev("v1") };
    s.hubs.kitchen.edit(r.id, { content: "theirs" });
    const c = await s.queue({ kind: "change", record: r.id, payload: { body: "mine", path: "Notes/Plan.md", base } });
    await s.pass();
    const it = s.store.get(c.id)!;
    expect(it.state).toBe("conflict");
    expect(s.hubs.kitchen.records.get(r.id)?.content).toBe("theirs");
    const copy = s.hubs.kitchen.records.get(it.copy!.id)!;
    expect(copy.content).toBe("mine");
    expect(copy.path).toMatch(/^Notes\/Plan \(offline copy \d\d-\d\d \d\d-\d\d\)\.md$/);
    expect(copy.metadata).toMatchObject({ offline_copy_of: r.id });
    expect(it.copy?.of).toBe(r.id);
  });

  it("a change that landed, and was changed again since, is found among the versions: done, no copy", async () => {
    const s = setup();
    const r = s.hubs.kitchen.put({ path: "Notes/R", content: "v1" });
    const base = { updatedAt: r.updatedAt, bodyRev: rev("v1") };
    s.hubs.kitchen.edit(r.id, { content: "mine" });
    s.hubs.kitchen.edit(r.id, { content: "theirs after" });
    const c = await s.queue({ kind: "change", record: r.id, payload: { body: "mine", base } });
    await s.pass();
    expect(s.state(c.id)).toBe("done");
    expect(s.hubs.kitchen.records.size).toBe(1);
  });

  it("a change to a record that is gone is saved as a recovered note in its folder", async () => {
    const s = setup();
    const c = await s.queue({ kind: "change", record: ulid(), payload: { body: "kept words", path: "Notes/Gone.md", base: { updatedAt: "x" } } });
    await s.pass();
    const it = s.store.get(c.id)!;
    expect(it.state).toBe("done");
    expect(it.rescued?.path).toMatch(/^Notes\/Gone \(recovered \d\d-\d\d \d\d-\d\d\)\.md$/);
    expect(s.hubs.kitchen.records.get(it.rescued!.id)?.content).toBe("kept words");
  });

  it("401: one refresh; refused again, the vault's items wait for sign-in, kept; signed in again, they go", async () => {
    const s = setup();
    s.hubs.kitchen.queue.create = [401];
    const a = await s.queue({ kind: "create", payload: { path: "Notes/A", body: "a" } });
    const b = await s.queue({ kind: "create", payload: { path: "Notes/B", body: "b" } });
    await s.pass();
    expect(s.hubs.kitchen.refreshes).toBe(1);
    expect(s.state(a.id)).toBe("needs-sign-in");
    expect(s.state(b.id)).toBe("needs-sign-in");
    expect(s.hubs.kitchen.records.size).toBe(0);
    // nothing goes until the sign-in is renewed
    await s.advance(10 * 60_000);
    expect(s.hubs.kitchen.records.size).toBe(0);
    await s.f.signedIn("kitchen", null);
    await s.f.settled();
    expect(s.state(a.id)).toBe("done");
    expect(s.state(b.id)).toBe("done");
    expect(s.hubs.kitchen.records.size).toBe(2);
  });

  it("what is queued for a vault already waiting for its sign-in waits with the rest, and goes with them", async () => {
    const s = setup();
    s.hubs.kitchen.queue.create = [401];
    const a = await s.queue({ kind: "create", payload: { path: "Notes/A", body: "a" } });
    await s.pass();
    expect(s.state(a.id)).toBe("needs-sign-in");
    const b = await s.queue({ kind: "create", payload: { path: "Notes/B", body: "b" } });
    await s.pass();
    expect(s.state(b.id)).toBe("needs-sign-in");
    expect(s.hubs.kitchen.records.size).toBe(0);
    await s.f.signedIn("kitchen", null);
    await s.f.settled();
    expect([s.state(a.id), s.state(b.id)]).toEqual(["done", "done"]);
  });

  it("401 then a refresh that works: sent again at once", async () => {
    const s = setup();
    s.hubs.kitchen.queue.create = [401];
    s.hubs.kitchen.refreshOk = true;
    const a = await s.queue({ kind: "create", payload: { path: "Notes/A", body: "a" } });
    await s.pass();
    expect(s.state(a.id)).toBe("done");
  });

  it("401, and the item discarded while its sign-in is renewed: it isn't sent again", async () => {
    const s = setup();
    const hub = s.hubs.kitchen;
    hub.queue.create = [401];
    let a: OutboxItem | null = null;
    hub.refresh = async () => { hub.refreshes++; await s.store.drop(a!.id); return "ok" as const; };
    a = await s.queue({ kind: "create", payload: { path: "Notes/A", body: "a" } });
    await s.pass();
    expect(hub.calls).toEqual(["create Notes/A"]);
    expect(hub.records.size).toBe(0);
    expect(s.store.get(a.id)).toBeFalsy();
  });

  it("403: that item alone waits for sign-in, never sent again by itself; what waits on it held; the rest go on", async () => {
    const s = setup({ kitchen: new Hub(), letters: new Hub() });
    const hub = s.hubs.kitchen;
    hub.queue.create = [403];
    const no = await s.queue({ kind: "create", payload: { path: "Team/Plan", body: "my words" } });
    const after = await s.queue({ kind: "change", record: no.id, payload: { body: "my later words" } });
    const waits = await s.queue({ kind: "create", after: [no.id], payload: { path: "Notes/Waits", body: "w" } });
    const fine = await s.queue({ kind: "create", payload: { path: "Notes/Fine", body: "f" } });
    const other = await s.queue({ kind: "create", ...inVault("letters"), payload: { path: "Letters/One", body: "o" } });
    await s.pass();
    expect(s.store.get(no.id)).toMatchObject({ state: "needs-sign-in", refused: "this-one", last: "Your vault didn't allow this one: refused 403.", payload: { path: "Team/Plan", body: "my words" } });
    expect([after, waits, fine, other].map((i) => s.state(i.id))).toEqual(["waiting", "waiting", "done", "done"]);
    // queued later: it goes too
    const later = await s.queue({ kind: "create", payload: { path: "Notes/Later", body: "l" } });
    await s.pass();
    expect(s.state(later.id)).toBe("done");
    // nothing asks again on its own: no timer, not the next events, not Send now
    expect(s.timers).toHaveLength(0);
    await s.advance(48 * 3600_000);
    await s.pass();
    await s.f.sendNow("kitchen");
    expect(hub.calls.filter((c) => c === "create Team/Plan")).toHaveLength(1);
    expect(hub.refreshes).toBe(0);
    // allowed again (signed in again, or Try again): it goes, and what waited on it after it, in order
    await s.f.signedIn("kitchen", null);
    await s.f.settled();
    expect([no, after, waits].map((i) => s.state(i.id))).toEqual(["done", "done", "done"]);
    expect(s.store.get(no.id)?.refused).toBeUndefined();
    expect(hub.records.get(no.id)).toMatchObject({ path: "Team/Plan", content: "my later words" });
    expect(hub.records.size).toBe(4);
  });

  it("403 again after a sign-in: asked once each time, still kept", async () => {
    const s = setup();
    s.hubs.kitchen.queue.create = [403, 403];
    const a = await s.queue({ kind: "create", payload: { path: "Notes/A", body: "a" } });
    await s.pass();
    await s.f.signedIn("kitchen", null);
    await s.f.settled();
    expect(s.hubs.kitchen.calls).toEqual(["create Notes/A", `get ${a.id}`, "get Notes/A", "create Notes/A"]);
    expect(s.store.get(a.id)).toMatchObject({ state: "needs-sign-in", refused: "this-one", payload: { body: "a" } });
  });

  it("a sign-in that only reads now (403 insufficient_scope) says so; each write is asked once, and all go once it may write", async () => {
    const s = setup();
    const hub = s.hubs.kitchen, r = hub.put({ path: "Notes/Old", content: "old" });
    const readOnly = async (): Promise<HubAnswer> => { hub.calls.push("refused"); return { status: 403, body: { error: "Forbidden", error_type: "insufficient_scope", message: "This endpoint requires the 'vault:write' scope.", required_scope: "vault:write" } }; };
    const create = hub.create, patch = hub.patch;
    hub.create = readOnly; hub.patch = readOnly;
    const a = await s.queue({ kind: "create", payload: { path: "Notes/A", body: "a" } });
    const b = await s.queue({ kind: "change", record: r.id, payload: { body: "new", base: { updatedAt: r.updatedAt, bodyRev: rev("old") } } });
    await s.pass();
    await s.pass();
    expect(hub.calls.filter((c) => c === "refused")).toHaveLength(2);
    for (const i of [a, b]) expect(s.store.get(i.id)).toMatchObject({ state: "needs-sign-in", refused: "read-only", last: "This device may only read this vault now: sign in again with write to send it." });
    hub.create = create; hub.patch = patch;
    await s.f.signedIn("kitchen", null);
    await s.f.settled();
    expect([s.state(a.id), s.state(b.id)]).toEqual(["done", "done"]);
    expect(hub.records.get(r.id)?.content).toBe("new");
  });

  it("a sign-in that may not read there isn't said to be one that only reads", async () => {
    const s = setup();
    const hub = s.hubs.kitchen;
    hub.get = async () => ({ status: 403, body: { error: "Forbidden", error_type: "insufficient_scope", message: "This endpoint requires the 'vault:read' scope.", required_scope: "vault:read" } });
    const a = await s.queue({ kind: "change", payload: { body: "new" } });
    await s.pass();
    expect(s.store.get(a.id)).toMatchObject({ refused: "this-one", last: "Your vault didn't allow this one: This endpoint requires the 'vault:read' scope." });
  });

  it("a 401 after a 403 still holds the whole vault, and one sign-in frees both", async () => {
    const s = setup();
    s.hubs.kitchen.queue.create = [403, 401];
    const a = await s.queue({ kind: "create", payload: { path: "Notes/A", body: "a" } });
    const b = await s.queue({ kind: "create", payload: { path: "Notes/B", body: "b" } });
    const c = await s.queue({ kind: "create", payload: { path: "Notes/C", body: "c" } });
    await s.pass();
    expect([a, b, c].map((i) => s.state(i.id))).toEqual(["needs-sign-in", "needs-sign-in", "needs-sign-in"]);
    expect([a, b, c].map((i) => !!s.store.get(i.id)?.refused)).toEqual([true, false, false]);
    expect(s.hubs.kitchen.records.size).toBe(0);
    await s.f.signedIn("kitchen", null);
    await s.f.settled();
    expect(s.hubs.kitchen.records.size).toBe(3);
  });

  it("a file whose link is refused (403) keeps where it was uploaded: allowed again, its bytes aren't sent twice", async () => {
    const s = setup();
    const hub = s.hubs.kitchen, r = hub.put({ path: "Notes/Old", content: "old" });
    hub.linkQueue = [403];
    const a = await s.queue({ kind: "attach", record: r.id, blobs: [{ key: "file", type: "image/png", size: 3 }] });
    await s.backend.blobPut(a.id, "file", new Uint8Array([1, 2, 3]).buffer);
    await s.pass();
    expect(s.store.get(a.id)).toMatchObject({ state: "needs-sign-in", refused: "this-one", blobs: [{ uploaded: ["2026-12-10/1.bin"] }] });
    await s.f.signedIn("kitchen", null);
    await s.f.settled();
    expect(s.state(a.id)).toBe("done");
    expect(hub.uploads).toBe(1);
    expect(hub.files.get(r.id)).toEqual(["2026-12-10/1.bin"]);
  });

  it("400/422: that item parked with the hub's words; what waits on it held; the rest of the vault and other vaults go on", async () => {
    const s = setup({ kitchen: new Hub(), letters: new Hub() });
    s.hubs.kitchen.queue.create = [422];
    const bad = await s.queue({ kind: "create", payload: { path: "Notes/Bad", body: "x" } });
    const after = await s.queue({ kind: "change", record: bad.id, payload: { body: "y" } });
    const waits = await s.queue({ kind: "create", after: [bad.id], payload: { path: "Notes/Waits", body: "w" } });
    const fine = await s.queue({ kind: "create", payload: { path: "Notes/Fine", body: "f" } });
    const other = await s.queue({ kind: "create", ...inVault("letters"), payload: { path: "Letters/One", body: "o" } });
    await s.pass();
    expect(s.store.get(bad.id)).toMatchObject({ state: "rejected", last: "Your vault refused it: refused 422." });
    expect(s.state(after.id)).toBe("waiting");
    expect(s.state(waits.id)).toBe("waiting");
    expect(s.state(fine.id)).toBe("done");
    expect(s.state(other.id)).toBe("done");
  });

  it("no answer: the vault waits as a whole (2 s doubling), the item as it was; back online, it goes", async () => {
    const s = setup();
    s.hubs.kitchen.queue.create = [0, 0];
    const a = await s.queue({ kind: "create", payload: { path: "Notes/A", body: "a" } });
    await s.pass();
    expect(s.state(a.id)).toBe("waiting");
    expect(s.timers).toHaveLength(1);
    expect(s.timers[0].at - Date.UTC(2026, 11, 10, 9, 0, 0)).toBe(2000);
    await s.advance(2000);
    expect(s.state(a.id)).toBe("waiting");
    expect(s.timers[0].at - Date.UTC(2026, 11, 10, 9, 0, 2)).toBe(4000);
    await s.f.sendNow();
    await s.f.settled();
    expect(s.state(a.id)).toBe("done");
    expect(s.hubs.kitchen.records.size).toBe(1);
  });

  it("429: waits for its Retry-After", async () => {
    const s = setup();
    const hub = s.hubs.kitchen;
    hub.create = async () => ({ status: 429, body: null, retryAfter: 30 });
    await s.queue({ kind: "create", payload: { path: "Notes/A", body: "a" } });
    await s.pass();
    expect(s.timers[0].at - Date.UTC(2026, 11, 10, 9, 0, 0)).toBe(30_000);
  });

  it("503 with a Retry-After: the vault waits as a whole for it, and goes at once when its hub answers again", async () => {
    const s = setup();
    const hub = s.hubs.kitchen;
    const real = hub.create.bind(hub);
    let down = true, tries = 0;
    hub.create = async (b) => (tries++, down ? { status: 503, body: { message: "unavailable" }, retryAfter: 120 } : real(b));
    const a = await s.queue({ kind: "create", payload: { path: "Notes/A", body: "a" } });
    await s.pass();
    expect(s.state(a.id)).toBe("waiting");
    expect(s.timers[0].at - Date.UTC(2026, 11, 10, 9, 0, 0)).toBe(120_000);
    // not before its wait
    await s.advance(5_000);
    expect(tries).toBe(1);
    // the hub answers something again (vault/outbox/index.ts onHubAnswered): what waited goes now
    down = false;
    s.f.reached("kitchen");
    await s.f.settled();
    expect(s.state(a.id)).toBe("done");
    expect(hub.records.size).toBe(1);
  });

  it("502 (the hub behind its gateway down): the vault waits as a whole, never parks, and wakes when the hub answers", async () => {
    const s = setup();
    const hub = s.hubs.kitchen;
    hub.queue.create = [502];
    const a = await s.queue({ kind: "create", payload: { path: "Notes/A", body: "a" } });
    await s.pass();
    expect(s.store.get(a.id)).toMatchObject({ state: "waiting", last: "Your vault couldn't be reached." });
    expect(s.store.get(a.id)?.serverTries).toBeUndefined();
    s.f.reached("kitchen");
    await s.f.settled();
    expect(s.state(a.id)).toBe("done");
  });

  it("a 502 that only one item gets (its hub answers the rest): that item backs off alone, the others go", async () => {
    const s = setup();
    const hub = s.hubs.kitchen;
    const real = hub.create.bind(hub);
    hub.create = async (b) => (b.path === "Notes/Big" ? { status: 502, body: null } : real(b));
    const big = await s.queue({ kind: "create", payload: { path: "Notes/Big", body: "x" } });
    const fine = await s.queue({ kind: "create", payload: { path: "Notes/Fine", body: "f" } });
    await s.pass();
    expect(s.state(fine.id)).toBe("waiting");
    // the hub answers the app's other calls: down for this one alone
    s.f.reached("kitchen");
    await s.f.settled();
    expect(s.state(fine.id)).toBe("done");
    expect(s.store.get(big.id)).toMatchObject({ state: "waiting", serverTries: 1 });
    // and stays its own: it never holds the vault again
    const later = await s.queue({ kind: "create", payload: { path: "Notes/Later", body: "l" } });
    await s.advance(5 * 60_000);
    expect(s.state(later.id)).toBe("done");
    expect(s.store.get(big.id)).toMatchObject({ state: "waiting", serverTries: 2 });
  });

  it("an item whose trouble was its own waits with the rest when the whole vault goes down: no outage counts toward parking it", async () => {
    const s = setup();
    const hub = s.hubs.kitchen;
    const real = hub.create.bind(hub);
    let outage = false;
    hub.create = async (b) => (outage || b.path === "Notes/Big" ? { status: 502, body: null } : real(b));
    const big = await s.queue({ kind: "create", payload: { path: "Notes/Big", body: "x" } });
    await s.queue({ kind: "create", payload: { path: "Notes/Fine", body: "f" } });
    await s.pass();
    s.f.reached("kitchen");
    await s.f.settled();
    expect(s.store.get(big.id)?.serverTries).toBe(1);
    // then the hub goes down for every call: the next item finds it so, and the vault waits as a whole
    outage = true;
    const c = await s.queue({ kind: "create", payload: { path: "Notes/C", body: "c" } });
    await s.pass();
    expect(s.state(c.id)).toBe("waiting");
    for (let k = 0; k < 4; k++) await s.advance(5 * 60_000);
    expect(s.store.get(big.id)?.serverTries).toBe(1);
  });

  it("one item the hub alone keeps refusing (503), with nothing else heard from it: when the wait ends the rest go first", async () => {
    const s = setup();
    const hub = s.hubs.kitchen;
    const real = hub.create.bind(hub);
    hub.create = async (b) => (b.path === "Notes/Stuck" ? { status: 503, body: null } : real(b));
    const stuck = await s.queue({ kind: "create", payload: { path: "Notes/Stuck", body: "x" } });
    const fine = await s.queue({ kind: "create", payload: { path: "Notes/Fine", body: "f" } });
    await s.pass();
    for (let k = 0; k < 4 && s.state(fine.id) !== "done"; k++) await s.advance(5 * 60_000);
    expect(s.state(fine.id)).toBe("done");
    expect(s.store.get(stuck.id)).toMatchObject({ state: "waiting", serverTries: 1 });
  });

  it("a write the gateway refuses while the hub answers the item's own reads backs off, never every 2 s", async () => {
    const s = setup();
    const hub = s.hubs.kitchen;
    const r = hub.put({ path: "Notes/A", content: "a" });
    const get = hub.get.bind(hub);
    hub.get = async (ref) => { const a = await get(ref); if (a.status < 500) s.f.reached("kitchen"); return a; };
    let patches = 0;
    hub.patch = async () => (patches++, { status: 503, body: null });
    await s.queue({ kind: "change", record: r.id, payload: { body: "b" } });
    await s.pass();
    for (let k = 0; k < 30; k++) await s.advance(2_000);
    // 2 s doubling: 2, 4, 8, 16, 32: a handful of tries in a minute, not thirty
    expect(patches).toBeLessThanOrEqual(6);
  });

  it("an item's own calls aren't the hub answering others: a write the gateway refuses twice keeps the vault waiting as a whole", async () => {
    const s = setup();
    const hub = s.hubs.kitchen;
    const r = hub.put({ path: "Notes/A", content: "a" });
    // as in the app: each answer the hub gives (here the item's own read before its write) is heard (onHubAnswered)
    const get = hub.get.bind(hub);
    hub.get = async (ref) => { const a = await get(ref); if (a.status < 500) s.f.reached("kitchen"); return a; };
    hub.queue.patch = [503, 503];
    const c = await s.queue({ kind: "change", record: r.id, payload: { body: "b" } });
    await s.pass();
    await s.advance(3_000);
    expect(s.store.get(c.id)).toMatchObject({ state: "waiting", last: "Your vault couldn't be reached." });
    expect(s.store.get(c.id)?.serverTries).toBeUndefined();
  });

  it("a 503 with a Retry-After for one item alone: it waits at least that long", async () => {
    const s = setup();
    const hub = s.hubs.kitchen;
    hub.create = async () => ({ status: 503, body: null, retryAfter: 600 });
    const a = await s.queue({ kind: "create", payload: { path: "Notes/A", body: "a" } });
    await s.pass();
    s.f.reached("kitchen");
    await s.f.settled();
    expect(s.store.get(a.id)?.serverTries).toBe(1);
    expect(s.store.get(a.id)!.nextAttemptAt! - Date.UTC(2026, 11, 10, 9, 0, 0)).toBeGreaterThanOrEqual(600_000);
  });

  it("a 5xx on one item while others land: tried 8 times over a day, then parked; the others are not held by it", async () => {
    const s = setup();
    const hub = s.hubs.kitchen;
    const real = hub.create.bind(hub);
    hub.create = async (b) => (b.path === "Notes/Bad" ? { status: 500, body: { message: "boom" } } : real(b));
    const bad = await s.queue({ kind: "create", payload: { path: "Notes/Bad", body: "x" } });
    const fine = await s.queue({ kind: "create", payload: { path: "Notes/Fine", body: "f" } });
    await s.pass();
    expect(s.state(fine.id)).toBe("done");
    for (let k = 0; k < 7; k++) await s.advance(5 * 60_000);
    expect(s.state(bad.id)).toBe("waiting");
    expect(s.store.get(bad.id)?.serverTries).toBe(8);
    await s.queue({ kind: "create", payload: { path: "Notes/Later", body: "l" } });
    await s.advance(24 * 3600_000);
    expect(s.store.get(bad.id)).toMatchObject({ state: "rejected" });
  });

  it("an applet no longer allowed there: its item parked in plain words, sent nowhere", async () => {
    const s = setup({ kitchen: new Hub() }, { allowed: () => "Notes Helper may no longer write there." });
    const a = await s.queue({ kind: "create", payload: { path: "Notes/A", body: "a" } });
    await s.pass();
    expect(s.store.get(a.id)).toMatchObject({ state: "rejected", last: "Notes Helper may no longer write there." });
    expect(s.hubs.kitchen.calls).toEqual([]);
  });

  it("a vault not signed in on this device: its items wait for sign-in", async () => {
    const s = setup({});
    const a = await s.queue({ kind: "create", payload: { path: "Notes/A", body: "a" } });
    await s.pass();
    expect(s.state(a.id)).toBe("needs-sign-in");
  });

  it("an item held by a parked one sets no timer: nothing spins", async () => {
    const s = setup();
    s.hubs.kitchen.queue.create = [422];
    const bad = await s.queue({ kind: "create", payload: { path: "Notes/Bad", body: "x" } });
    await s.queue({ kind: "change", record: bad.id, payload: { body: "y" } });
    await s.pass();
    expect(s.state(bad.id)).toBe("rejected");
    expect(s.timers).toHaveLength(0);
  });

  it("after a refresh, the retry's own trouble is read as any other: a 503 backs off, never parks", async () => {
    const s = setup();
    s.hubs.kitchen.queue.create = [401, 503];
    s.hubs.kitchen.refreshOk = true;
    const a = await s.queue({ kind: "create", payload: { path: "Notes/A", body: "a" } });
    await s.pass();
    expect(s.store.get(a.id)).toMatchObject({ state: "waiting" });
    expect(s.store.get(a.id)?.serverTries).toBeUndefined();
    await s.advance(5000);
    expect(s.state(a.id)).toBe("done");
  });

  it("an offline copy whose answer is lost is found by its id next time: one copy, never two", async () => {
    const s = setup();
    const r = s.hubs.kitchen.put({ path: "Notes/Plan.md", content: "v1" });
    const base = { updatedAt: r.updatedAt, bodyRev: rev("v1") };
    s.hubs.kitchen.edit(r.id, { content: "theirs" });
    s.hubs.kitchen.queue.create = ["lost"];
    const c = await s.queue({ kind: "change", record: r.id, payload: { body: "mine", path: "Notes/Plan.md", base } });
    await s.pass();
    expect(s.state(c.id)).toBe("waiting");
    await s.advance(5000);
    expect(s.state(c.id)).toBe("conflict");
    expect([...s.hubs.kitchen.records.values()].filter((x) => x.content === "mine")).toHaveLength(1);
  });

  it("a change to a gone record is saved as a new note only where its writer may still add one", async () => {
    const s = setup({ kitchen: new Hub() }, { allowed: (i) => (i.kind === "create" ? "Notes Helper may no longer write there." : null) });
    const c = await s.queue({ kind: "change", record: ulid(), payload: { body: "kept words", path: "Notes/Gone.md", base: { updatedAt: "x" } } });
    await s.pass();
    expect(s.store.get(c.id)?.state).toBe("rejected");
    expect(s.hubs.kitchen.records.size).toBe(0);
  });

  it("a device clock ahead of the hub's: a change that landed is still found among the versions, no copy", async () => {
    const s = setup();
    const r = s.hubs.kitchen.put({ path: "Notes/R", content: "v1" });
    const base = { updatedAt: r.updatedAt, bodyRev: rev("v1") };
    s.hubs.kitchen.edit(r.id, { content: "mine" });
    s.hubs.kitchen.edit(r.id, { content: "theirs after" });
    // (the hub's clock says 12:00; this device's says 13:00)
    const c = await s.queue({ kind: "change", record: r.id, madeAt: "2026-12-10T13:00:00.000Z", payload: { body: "mine", base } });
    await s.pass();
    expect(s.state(c.id)).toBe("done");
    expect(s.hubs.kitchen.records.size).toBe(1);
  });

  it("words changed again after the app stopped while an offline copy was being made are not folded into it", async () => {
    const s = setup();
    const r = s.hubs.kitchen.put({ path: "Notes/Plan.md", content: "v1" });
    const base = { updatedAt: r.updatedAt, bodyRev: rev("v1") };
    s.hubs.kitchen.edit(r.id, { content: "theirs" });
    s.hubs.kitchen.queue.create = ["hang"];
    await s.queue({ kind: "change", record: r.id, payload: { body: "mine", path: "Notes/Plan.md", base } });
    void s.f.kick();
    for (let k = 0; k < 50 && ![...s.hubs.kitchen.records.values()].some((x) => x.content === "mine"); k++) await new Promise((res) => setTimeout(res, 0));
    s.f.stop();
    // the app again (the send it held let go): the same disk, a later change, a sender of its own
    const store = createOutboxStore({ ...s.backend, exclusive: async (f) => f() });
    await store.ready();
    await store.put(s.item({ kind: "change", record: r.id, payload: { body: "mine, later", path: "Notes/Plan.md", base } }));
    const f2 = createFlusher({ store, hubFor: () => s.hubs.kitchen, now: () => Date.UTC(2026, 11, 10, 9, 1), random: () => 0.5, setTimer: () => 0, clearTimer: () => {}, bodyRev: async (x) => rev(x), sha256: async (x) => sha(x) });
    await f2.kick(); await f2.settled();
    const words = [...s.hubs.kitchen.records.values()].map((x) => x.content);
    expect(words.filter((w) => w === "mine")).toHaveLength(1);
    expect(words).toContain("mine, later");
  });

  it("a gone record's words are judged where they will be written, not only where the change said", async () => {
    const s = setup({ kitchen: new Hub() }, { allowed: (i, p) => (i.kind === "create" && p !== null && !p.startsWith("Kitchen/") ? "Helper may no longer add notes there." : null) });
    const c = await s.queue({ kind: "change", record: ulid(), payload: { body: "kept words", base: { updatedAt: "x" } } });
    await s.pass();
    expect(s.state(c.id)).toBe("rejected");
    expect(s.hubs.kitchen.records.size).toBe(0);
  });

  it("a pass the disk broke tries again after a while, not only on the next event", async () => {
    const s = setup();
    const c = await s.queue({ kind: "create", payload: { path: "Notes/A", body: "a" } });
    s.backend.failPuts = true;
    await s.pass();
    expect(s.state(c.id)).toBe("waiting");
    expect(s.timers).toHaveLength(1);
    s.backend.failPuts = false;
    await s.advance(30_000);
    expect(s.state(c.id)).toBe("done");
  });

  it("with no hub time to go by, only versions since it was written count as a landing: old words went back to are not", async () => {
    const s = setup();
    const r = s.hubs.kitchen.put({ path: "Notes/R", content: "old words" });
    s.hubs.kitchen.edit(r.id, { content: "v2" });
    s.hubs.kitchen.edit(r.id, { content: "theirs" });
    const c = await s.queue({ kind: "change", record: r.id, madeAt: "2026-12-10T13:00:00.000Z", payload: { body: "old words", path: "Notes/R", base: { updatedAt: "", bodyRev: rev("v2") } } });
    await s.pass();
    expect(s.state(c.id)).toBe("conflict");
  });

  it("a pass the disk broke before any lane (an item left sending) tries again after a while", async () => {
    const s = setup();
    const c = await s.queue({ kind: "create", state: "sending", payload: { path: "Notes/A", body: "a" } });
    s.backend.failPuts = true;
    await s.pass();
    expect(s.timers).toHaveLength(1);
    s.backend.failPuts = false;
    await s.advance(30_000);
    expect(s.state(c.id)).toBe("done");
  });

  it("a gone record's words begun as an offline copy are recovered under a recovered name, not the copy's", async () => {
    const s = setup();
    const c = await s.queue({ kind: "change", record: ulid(), beside: { id: ulid(), path: "Notes/Plan (offline copy 12-10 09-01).md", as: "copy" }, payload: { body: "kept words", path: "Notes/Plan.md", base: { updatedAt: "x" } } });
    await s.pass();
    expect(s.store.get(c.id)?.rescued?.path).toMatch(/^Notes\/Plan \(recovered /);
  });

  it("names a path with words before its extension", () => {
    expect(pathWith("Notes/Walk.md", " 14-05")).toBe("Notes/Walk 14-05.md");
    expect(pathWith("Notes/v1.2 plan", " x")).toBe("Notes/v1.2 plan x");
    expect(pathWith("Notes/Walk", " 14-05")).toBe("Notes/Walk 14-05");
  });
});

describe("the outbox's store", () => {
  it("answers a put only once the backend has it; a failed one is not counted as kept", async () => {
    const b = memoryBackend();
    const s = createOutboxStore(b);
    await s.ready();
    const id = ulid();
    b.failPuts = true;
    await expect(s.put({ id, record: id, kind: "create", vault: { origin: "o", name: "n", key: "k", account: null }, subject: { kind: "shell" }, madeAt: new Date().toISOString(), payload: {}, state: "waiting", tries: 0 })).rejects.toThrow();
    expect(s.get(id)).toBeNull();
  });

  it("a read that lands while a write is on its way to disk keeps the write, and doesn't bring back a dropped one", async () => {
    const b = memoryBackend();
    let release = () => {};
    const slow = { ...b, put: async (i: OutboxItem) => { await new Promise<void>((r) => { release = r; }); await b.put(i); } };
    const s = createOutboxStore(slow);
    await s.ready();
    const id = ulid();
    const writing = s.put({ id, record: id, kind: "create", vault: { origin: "o", name: "n", key: "k", account: null }, subject: { kind: "shell" }, madeAt: new Date().toISOString(), payload: {}, state: "waiting", tries: 0 });
    await s.reload();
    expect(s.get(id)).not.toBeNull();
    release();
    await writing;
    expect(s.get(id)).not.toBeNull();
  });

  it("a read of the disk made before this copy's own put and drop landed brings back neither the old state nor the dropped", async () => {
    const b = memoryBackend();
    let release = () => {};
    const slow = { ...b, list: async () => { const l = await b.list(); await new Promise<void>((r) => { release = r; }); return l; } };
    const s = createOutboxStore(slow);
    const one = (id: string): OutboxItem => ({ id, record: id, kind: "create", vault: { origin: "o", name: "n", key: "k", account: null }, subject: { kind: "shell" }, madeAt: new Date().toISOString(), payload: {}, state: "waiting", tries: 0 });
    const gone = ulid(), fresh = ulid();
    await b.put(one(gone));
    const reading = s.reload();
    await new Promise((r) => setTimeout(r, 0));
    await s.drop(gone);
    await s.put(one(fresh));
    release();
    await reading;
    expect(s.get(gone)).toBeNull();
    expect(s.get(fresh)).not.toBeNull();
  });

  it("a discard the disk refuses leaves the item where it was, still said", async () => {
    const b = memoryBackend();
    const s = createOutboxStore({ ...b, drop: async () => { throw new Error("the disk is locked"); } });
    await s.ready();
    const id = ulid();
    await s.put({ id, record: id, kind: "create", vault: { origin: "o", name: "n", key: "k", account: null }, subject: { kind: "shell" }, madeAt: new Date().toISOString(), payload: {}, state: "waiting", tries: 0 });
    await expect(s.drop(id)).rejects.toThrow();
    expect(s.get(id)).not.toBeNull();
  });

  it("a change to a queued create waits for nothing: while a pass holds the send, it is queued on its own", async () => {
    const { changeQueuedCreate } = await import("./index");
    const b = memoryBackend();
    const s = createOutboxStore(b);
    await s.ready();
    const id = ulid();
    const create: OutboxItem = { id, record: id, kind: "create", vault: { origin: "o", name: "n", key: "k", account: null }, subject: { kind: "shell" }, madeAt: new Date().toISOString(), payload: { path: "Notes/A", body: "a" }, state: "waiting", tries: 0 };
    await s.put(create);
    let release = () => {};
    const held = b.exclusive(() => new Promise<void>((r) => { release = r; }));
    expect(await changeQueuedCreate(create, { body: "b" }, s)).toBeNull();
    release();
    await held;
    expect((await changeQueuedCreate(create, { body: "b" }, s))?.payload.body).toBe("b");
  });

  it("keeps sent items a week, then lets them go; never an unsent one", async () => {
    const b = memoryBackend();
    let t = Date.UTC(2026, 11, 10);
    const mk = (state: OutboxItem["state"], doneAt?: string): OutboxItem => { const id = ulid(); return { id, record: id, kind: "create", vault: { origin: "o", name: "n", key: "k", account: null }, subject: { kind: "shell" }, madeAt: "2026-11-01T00:00:00.000Z", payload: {}, state, tries: 0, ...(doneAt ? { doneAt } : {}) }; };
    const old = mk("done", "2026-12-01T00:00:00.000Z"), recent = mk("done", "2026-12-08T00:00:00.000Z"), parked = mk("rejected");
    for (const i of [old, recent, parked]) b.items.set(i.id, i);
    const s = createOutboxStore(b, () => t);
    await s.ready();
    expect(s.all().map((i) => i.id).sort()).toEqual([recent.id, parked.id].sort());
    t += 30 * 24 * 3600_000;
    await s.reload();
    expect(s.all().map((i) => i.id)).toEqual([parked.id]);
  });

  it("makes ULIDs that sort in the order they were made, within one millisecond too", () => {
    const at = Date.now();
    const ids = Array.from({ length: 50 }, () => ulid(at));
    expect([...ids].sort()).toEqual(ids);
    expect(new Set(ids).size).toBe(50);
    expect(ids[0]).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  });
});

describe("chained create + attach (voice notes and long recordings)", () => {
  it("sends a create first, then its chained staged audio attach with transcribe: true", async () => {
    const s = setup();
    const hub = s.hubs.kitchen;
    const create = await s.queue({ kind: "create", payload: { path: "Inbox/Voice note 2026-12-10 09-00", body: "_Transcript pending._" } });
    const attachId = ulid();
    await s.backend.blobPut(attachId, "file", new Uint8Array([1, 2, 3, 4]).buffer);
    const attach = await s.queue({
      id: attachId,
      kind: "attach",
      record: create.record,
      after: [create.id],
      payload: { path: create.payload.path },
      blobs: [{ key: "file", type: "audio/ogg", size: 4, transcribe: true }],
    });
    await s.pass();
    expect(s.state(create.id)).toBe("done");
    expect(s.state(attach.id)).toBe("done");
    expect(hub.attached).toEqual([{ id: create.record, size: 4, type: "audio/ogg", transcribe: true }]);
    expect(hub.calls).toEqual(["create Inbox/Voice note 2026-12-10 09-00", `attach ${create.record}`]);
  });

  it("a file that reached the record before its answer was lost isn't put there twice", async () => {
    const s = setup();
    const hub = s.hubs.kitchen;
    const note = hub.put({ path: "Notes/Photo", content: "# Photo" });
    const attachId = ulid();
    await s.backend.blobPut(attachId, "file", new Uint8Array([1, 2, 3, 4]).buffer);
    const a = await s.queue({ id: attachId, kind: "attach", record: note.id, payload: { path: note.path }, blobs: [{ key: "file", type: "image/png", size: 4, name: "photo.png" }] });
    hub.queue.attach = ["lost"];
    await s.pass();
    expect(s.store.get(a.id)).toMatchObject({ state: "waiting", sentOnce: true });
    await s.f.sendNow();
    await s.f.settled();
    expect(s.state(a.id)).toBe("done");
    expect(hub.files.get(note.id)).toHaveLength(1);
    expect(hub.uploads).toBe(1);
    expect(hub.calls).toEqual([`attach ${note.id}`, `attachments ${note.id}`]);
  });

  it("of several files, those already on the record aren't sent again when a later one has to wait", async () => {
    const s = setup();
    const hub = s.hubs.kitchen;
    const note = hub.put({ path: "Notes/Album", content: "# Album" });
    const attachId = ulid();
    await s.backend.blobPut(attachId, "one", new Uint8Array([1]).buffer);
    await s.backend.blobPut(attachId, "two", new Uint8Array([2, 2]).buffer);
    const a = await s.queue({ id: attachId, kind: "attach", record: note.id, payload: { path: note.path }, blobs: [{ key: "one", type: "image/png", size: 1 }, { key: "two", type: "image/png", size: 2 }] });
    let n = 0;
    const real = hub.attach.bind(hub);
    hub.attach = async (...args) => (++n === 2 ? { status: 503, body: { message: "unavailable" } } : real(...args));
    await s.pass();
    expect(s.state(a.id)).toBe("waiting");
    await s.f.sendNow();
    await s.f.settled();
    expect(s.state(a.id)).toBe("done");
    expect(hub.attached.map((x) => x.size)).toEqual([1, 2]);
  });

  it("a file sent again after a refreshed sign-in, its answer lost: the path it went to is kept, and it isn't put there twice", async () => {
    const s = setup();
    const hub = s.hubs.kitchen;
    hub.refreshOk = true;
    const note = hub.put({ path: "Notes/Photo", content: "# Photo" });
    const attachId = ulid();
    await s.backend.blobPut(attachId, "file", new Uint8Array([1, 2, 3, 4]).buffer);
    const a = await s.queue({ id: attachId, kind: "attach", record: note.id, payload: { path: note.path }, blobs: [{ key: "file", type: "image/png", size: 4 }] });
    hub.queue.attach = [401, "lost"];
    await s.pass();
    expect(hub.refreshes).toBe(1);
    await s.f.sendNow();
    await s.f.settled();
    expect(s.state(a.id)).toBe("done");
    expect(hub.files.get(note.id)).toHaveLength(1);
  });

  it("a link from an earlier try that lands late is found: every path the file went to is looked for", async () => {
    const s = setup();
    const hub = s.hubs.kitchen;
    const note = hub.put({ path: "Notes/Photo", content: "# Photo" });
    const attachId = ulid();
    await s.backend.blobPut(attachId, "file", new Uint8Array([1, 2, 3]).buffer);
    const a = await s.queue({ id: attachId, kind: "attach", record: note.id, payload: { path: note.path }, blobs: [{ key: "file", type: "image/png", size: 3 }] });
    const real = hub.attach.bind(hub);
    let n = 0, late: (() => void) | null = null;
    hub.attach = async (id, bytes, type, tr, di, meta, uploaded) => {
      n++;
      // try 1: uploaded, its link still on its way when the line drops (it lands after try 2 looked); try 2: uploaded, no answer, never linked
      if (n === 1) { await uploaded?.("2026-12-10/p1.bin"); late = () => hub.files.set(id, [...(hub.files.get(id) ?? []), "2026-12-10/p1.bin"]); return { status: 0, body: null }; }
      if (n === 2) { late!(); await uploaded?.("2026-12-10/p2.bin"); return { status: 0, body: null }; }
      return real(id, bytes, type, tr, di, meta, uploaded);
    };
    await s.pass();
    await s.f.sendNow(); await s.f.settled();
    await s.f.sendNow(); await s.f.settled();
    expect(s.state(a.id)).toBe("done");
    expect(hub.files.get(note.id)).toEqual(["2026-12-10/p1.bin"]);
  });

  it("an upload that never reached the record goes on from storage: its bytes aren't sent again", async () => {
    const s = setup();
    const hub = s.hubs.kitchen;
    const note = hub.put({ path: "Notes/Photo", content: "# Photo" });
    const attachId = ulid();
    await s.backend.blobPut(attachId, "file", new Uint8Array([1, 2, 3]).buffer);
    const a = await s.queue({ id: attachId, kind: "attach", record: note.id, payload: { path: note.path }, blobs: [{ key: "file", type: "image/png", size: 3 }] });
    // the file reached the vault's storage, and the line dropped before it was put on the record
    const real = hub.attach.bind(hub);
    let first = true;
    hub.attach = async (id, bytes, type, tr, di, meta, uploaded, stored) => { if (first) { first = false; await uploaded?.("2026-12-10/orphan.bin"); return { status: 0, body: null }; } return real(id, bytes, type, tr, di, meta, uploaded, stored); };
    await s.pass();
    await s.f.sendNow();
    await s.f.settled();
    expect(s.state(a.id)).toBe("done");
    expect(hub.files.get(note.id)).toEqual(["2026-12-10/orphan.bin"]);
    expect(hub.uploads).toBe(0);
  });

  it("a file whose answer was lost isn't put on the record again while the record's files can't be read", async () => {
    const s = setup();
    const hub = s.hubs.kitchen;
    const note = hub.put({ path: "Notes/Photo", content: "# Photo" });
    const attachId = ulid();
    await s.backend.blobPut(attachId, "file", new Uint8Array([1, 2]).buffer);
    const a = await s.queue({ id: attachId, kind: "attach", record: note.id, payload: { path: note.path }, blobs: [{ key: "file", type: "image/png", size: 2 }] });
    hub.queue.attach = ["lost"];
    hub.listQueue = [500, 0];
    await s.pass();
    await s.f.sendNow(); await s.f.settled();
    await s.f.sendNow(); await s.f.settled();
    expect(s.state(a.id)).toBe("waiting");
    await s.f.sendNow(); await s.f.settled();
    expect(s.state(a.id)).toBe("done");
    expect(hub.files.get(note.id)).toHaveLength(1);
  });

  it("a link refused for a sign-in, sent again once it is renewed, uses the file already in storage", async () => {
    const s = setup();
    const hub = s.hubs.kitchen;
    hub.refreshOk = true;
    const note = hub.put({ path: "Notes/Photo", content: "# Photo" });
    const attachId = ulid();
    await s.backend.blobPut(attachId, "file", new Uint8Array([1, 2]).buffer);
    const a = await s.queue({ id: attachId, kind: "attach", record: note.id, payload: { path: note.path }, blobs: [{ key: "file", type: "image/png", size: 2 }] });
    hub.linkQueue = [401];
    await s.pass();
    expect(hub.refreshes).toBe(1);
    expect(s.state(a.id)).toBe("done");
    expect(hub.uploads).toBe(1);
  });

  it("a file whose link the gateway keeps refusing (502) is uploaded once, however often it is tried", async () => {
    const s = setup();
    const hub = s.hubs.kitchen;
    const note = hub.put({ path: "Notes/Big", content: "# Big" });
    const attachId = ulid();
    await s.backend.blobPut(attachId, "file", new Uint8Array(64).buffer);
    const a = await s.queue({ id: attachId, kind: "attach", record: note.id, payload: { path: note.path }, blobs: [{ key: "file", type: "video/mp4", size: 64 }] });
    hub.linkQueue = [502, 502, 502];
    await s.pass();
    for (let k = 0; k < 4; k++) await s.advance(5 * 60_000);
    expect(s.state(a.id)).toBe("done");
    expect(hub.uploads).toBe(1);
    expect(hub.files.get(note.id)).toHaveLength(1);
  });

  it("sends a create followed by a chained local recording attach, and parks cleanly if the recording is gone (410)", async () => {
    const s = setup();
    const hub = s.hubs.kitchen;
    const create = await s.queue({ kind: "create", payload: { path: "Recordings/2026/12-10/09-00 Talk", body: "# Talk" } });
    const attach = await s.queue({
      kind: "attach",
      record: create.record,
      after: [create.id],
      payload: { path: create.payload.path },
      blobs: [{ recording: "r1abcdefg", subject: "parachute\u0000parachute:capture", type: "audio/ogg", transcribe: true }],
    });
    await s.pass();
    expect(s.state(create.id)).toBe("done");
    expect(s.state(attach.id)).toBe("done");
    expect(hub.attachedRecordings).toEqual([{ id: create.record, recording: "r1abcdefg", transcribe: true }]);

    // missing recording on device (410): parked cleanly as rejected
    const c2 = await s.queue({ kind: "create", payload: { path: "Recordings/2026/12-10/09-05 Gone", body: "# Gone" } });
    const a2 = await s.queue({
      kind: "attach",
      record: c2.record,
      after: [c2.id],
      payload: { path: c2.payload.path },
      blobs: [{ recording: "r2missing1", type: "audio/ogg", transcribe: true }],
    });
    hub.queue.attachRecording = [410];
    await s.pass();
    expect(s.state(c2.id)).toBe("done");
    expect(s.state(a2.id)).toBe("rejected");
    expect(s.store.get(a2.id)?.last).toContain("isn't on this device any more");
  });

  it("preserves diarize on queued audio blobs and queued recordings through flush (T-701 A2)", async () => {
    const s = setup();
    const hub = s.hubs.kitchen;
    const c1 = await s.queue({ kind: "create", payload: { path: "Meetings/Sync", body: "_Transcript pending._" } });
    const a1Id = ulid();
    await s.backend.blobPut(a1Id, "file", new Uint8Array([1, 2, 3, 4]).buffer);
    const a1 = await s.queue({
      id: a1Id,
      kind: "attach",
      record: c1.record,
      after: [c1.id],
      payload: { path: c1.payload.path },
      blobs: [{ key: "file", type: "audio/ogg", size: 4, transcribe: true, diarize: true } as never],
    });
    const c2 = await s.queue({ kind: "create", payload: { path: "Recordings/Standup", body: "# Standup" } });
    const a2 = await s.queue({
      kind: "attach",
      record: c2.record,
      after: [c2.id],
      payload: { path: c2.payload.path },
      blobs: [{ recording: "r9diarize", subject: "parachute\u0000parachute:capture", type: "audio/ogg", transcribe: true, diarize: "auto" } as never],
    });
    await s.pass();
    expect(s.state(a1.id)).toBe("done");
    expect(s.state(a2.id)).toBe("done");
    expect(hub.attached).toEqual([{ id: c1.record, size: 4, type: "audio/ogg", transcribe: true, diarize: true }]);
    expect(hub.attachedRecordings).toEqual([{ id: c2.record, recording: "r9diarize", transcribe: true, diarize: "auto" }]);
  });
});

describe("a change queued behind the device's own create (T-679)", () => {
  it("written on the create, it has no version of its own: it goes on the version the create made, never refused for naming none", async () => {
    const s = setup();
    const create = await s.queue({ kind: "create", payload: { path: "Brainstorming/Voice note 2026-12-10 09-00", body: "_Transcript pending._" } });
    const change = await s.queue({ kind: "change", record: create.record, after: [create.id], payload: { fields: { seconds: 12 } } });
    await s.pass();
    expect(s.state(create.id)).toBe("done");
    expect(s.state(change.id)).toBe("done");
    expect(s.hubs.kitchen.records.get(create.record)?.metadata).toMatchObject({ seconds: 12 });
  });
});

// The 2026-12-20 audit's P0s (T-679): each written to fail before its fix.
describe("what the sender writes back, and when it waits (T-679 audit)", () => {
  // P0-1: Discard (or Sign out and discard) while a send is on its way: the answer landing after never writes it back
  for (const [said, answer] of [["lands", undefined], ["gets no answer", 0], ["finds the hub in trouble", 500], ["is refused (401)", 401], ["is parked (422)", 422]] as const) {
    it(`an item discarded while its send is on its way stays gone when the send ${said}`, async () => {
      const s = setup();
      let open: () => void = () => {};
      s.hubs.kitchen.gate = new Promise<void>((r) => { open = r; });
      if (answer !== undefined) s.hubs.kitchen.queue.create = [answer];
      const a = await s.queue({ kind: "create", payload: { path: "Notes/Private", body: "private words" } });
      const b = await s.queue({ kind: "create", payload: { path: "Notes/Other", body: "other" } });
      const sending = s.f.kick();
      while (!s.hubs.kitchen.calls.length) await new Promise((r) => setTimeout(r, 0));
      // Sign out and discard: every item of the vault goes, mid-send
      await s.store.drop(a.id);
      await s.store.drop(b.id);
      open();
      await sending;
      await s.f.settled();
      expect(s.store.get(a.id)).toBeNull();
      expect(s.backend.items.has(a.id)).toBe(false);
      expect(s.backend.items.has(b.id)).toBe(false);
      // and nothing more of it went
      expect(s.hubs.kitchen.calls.filter((c) => c === "create Notes/Other")).toEqual([]);
    });
  }

  it("a drop waits for a write of the same item still landing, so the disk never keeps it after", async () => {
    const backend = memoryBackend();
    let land: () => void = () => {};
    const put = backend.put.bind(backend);
    backend.put = async (i) => { await new Promise<void>((r) => { land = r; }); await put(i); };
    const store = createOutboxStore(backend);
    const item: OutboxItem = { id: ulid(), kind: "create", record: "", vault: inVault("kitchen").vault, subject: { kind: "shell" }, madeAt: new Date().toISOString(), payload: { body: "x" }, state: "waiting", tries: 0 };
    const writing = store.put(item);
    const dropping = store.drop(item.id);
    land();
    await writing; await dropping;
    expect(backend.items.has(item.id)).toBe(false);
    // and a write after the drop is never kept
    await store.put({ ...item, state: "done" });
    expect(backend.items.has(item.id)).toBe(false);
    expect(store.get(item.id)).toBeNull();
  });

  // P0-2: a refresh that got no answer is no refusal: the vault waits as for no answer, and goes once it can
  it("401 with a refresh that gets no answer (offline, a timeout, a 5xx): waits, never needs sign-in, and goes later", async () => {
    const s = setup();
    s.hubs.kitchen.queue.create = [401];
    s.hubs.kitchen.refreshFails = "unreachable";
    const a = await s.queue({ kind: "create", payload: { path: "Notes/A", body: "a" } });
    const b = await s.queue({ kind: "create", payload: { path: "Notes/B", body: "b" } });
    await s.pass();
    expect(s.hubs.kitchen.refreshes).toBe(1);
    expect([s.state(a.id), s.state(b.id)]).toEqual(["waiting", "waiting"]);
    expect(s.store.get(a.id)?.last).toBe("Your sign-in couldn't be renewed just now; trying again.");
    // back online: the backoff ends and they go, with no sign-in asked for
    await s.advance(5 * 60_000);
    expect([s.state(a.id), s.state(b.id)]).toEqual(["done", "done"]);
  });

  it("401 with a refresh the hub refuses: the vault's items wait for sign-in, as before", async () => {
    const s = setup();
    s.hubs.kitchen.queue.create = [401];
    s.hubs.kitchen.refreshFails = "refused";
    const a = await s.queue({ kind: "create", payload: { path: "Notes/A", body: "a" } });
    await s.pass();
    expect(s.state(a.id)).toBe("needs-sign-in");
  });

  // P0-3: two offline edits to one record that can't be folded (sent by different writers): the second was written on
  // the first as the device's copy showed it (its updatedAt the first's madeAt, its body_rev the kept one's)
  it("a second edit written on the device's own first, not folded into it, lands after it: no false conflict", async () => {
    const s = setup();
    const r = s.hubs.kitchen.put({ path: "Notes/Walk.md", content: "v0" });
    const one = await s.queue({ kind: "change", record: r.id, payload: { path: r.path, body: "v1", base: { updatedAt: r.updatedAt, bodyRev: rev("v0") } } });
    const two = await s.queue({ kind: "change", record: r.id, subject: { kind: "applet", subject: "kitchen\u0000notes", name: "Notes", create: [], update: [""] }, payload: { path: r.path, body: "v2", base: { updatedAt: one.madeAt, bodyRev: rev("v0") } } });
    await s.pass();
    expect([s.state(one.id), s.state(two.id)]).toEqual(["done", "done"]);
    expect(s.hubs.kitchen.records.get(r.id)?.content).toBe("v2");
    expect([...s.hubs.kitchen.records.values()].some((x) => /offline copy/.test(x.path))).toBe(false);
  });

  it("a second edit written on the first still conflicts when someone else changed the record after the first landed", async () => {
    const s = setup();
    const r = s.hubs.kitchen.put({ path: "Notes/Walk.md", content: "v0" });
    const one = await s.queue({ kind: "change", record: r.id, payload: { path: r.path, body: "v1", base: { updatedAt: r.updatedAt, bodyRev: rev("v0") } } });
    await s.pass();
    expect(s.state(one.id)).toBe("done");
    s.hubs.kitchen.edit(r.id, { content: "theirs" });
    const two = await s.queue({ kind: "change", record: r.id, subject: { kind: "applet", subject: "kitchen\u0000notes", name: "Notes", create: [], update: [""] }, payload: { path: r.path, body: "v2", base: { updatedAt: one.madeAt, bodyRev: rev("v0") } } });
    await s.pass();
    expect(s.state(two.id)).toBe("conflict");
    expect(s.hubs.kitchen.records.get(r.id)?.content).toBe("theirs");
  });

  it("a second edit written on one that was folded into an earlier change follows it there", async () => {
    const s = setup();
    const r = s.hubs.kitchen.put({ path: "Notes/Walk.md", content: "v0" });
    const one = await s.queue({ kind: "change", record: r.id, payload: { path: r.path, body: "v1", base: { updatedAt: r.updatedAt, bodyRev: rev("v0") } } });
    const oneB = await s.queue({ kind: "change", record: r.id, payload: { path: r.path, body: "v1b", base: { updatedAt: one.madeAt, bodyRev: rev("v0") } } });
    const two = await s.queue({ kind: "change", record: r.id, subject: { kind: "applet", subject: "kitchen\u0000notes", name: "Notes", create: [], update: [""] }, payload: { path: r.path, body: "v2", base: { updatedAt: oneB.madeAt, bodyRev: rev("v0") } } });
    await s.pass();
    expect(s.store.get(oneB.id)).toBeNull();
    expect([s.state(one.id), s.state(two.id)]).toEqual(["done", "done"]);
    expect(s.hubs.kitchen.records.get(r.id)?.content).toBe("v2");
  });

  it("an item discarded in another tab while this one sends it is never written back", async () => {
    const s = setup();
    // another tab: its own store over the same disk
    const other = createOutboxStore(s.backend);
    let open: () => void = () => {};
    s.hubs.kitchen.gate = new Promise<void>((r) => { open = r; });
    s.hubs.kitchen.queue.create = [422];
    const a = await s.queue({ kind: "create", payload: { path: "Notes/Private", body: "private words" } });
    const sending = s.f.kick();
    while (!s.hubs.kitchen.calls.length) await new Promise((r) => setTimeout(r, 0));
    await other.ready();
    await other.drop(a.id);
    open();
    await sending; await s.f.settled();
    expect(s.backend.items.has(a.id)).toBe(false);
    expect(s.store.get(a.id)).toBeNull();
  });

  it("a second edit held long after the first landed (the first gone from the Sent list) still lands on it", async () => {
    const s = setup();
    const r = s.hubs.kitchen.put({ path: "Notes/Walk.md", content: "v0" });
    const held = await s.queue({ kind: "create", state: "rejected", payload: { path: "Notes/Bad", body: "x" } });
    const one = await s.queue({ kind: "change", record: r.id, payload: { path: r.path, body: "v1", base: { updatedAt: r.updatedAt, bodyRev: rev("v0") } } });
    const two = await s.queue({ kind: "change", record: r.id, after: [held.id], subject: { kind: "applet", subject: "kitchen\u0000notes", name: "Notes", create: [], update: [""] }, payload: { path: r.path, body: "v2", base: { updatedAt: one.madeAt, bodyRev: rev("v0") } } });
    await s.pass();
    expect([s.state(one.id), s.state(two.id)]).toEqual(["done", "waiting"]);
    // a week on: the first leaves the Sent list; the one it waited on is let go
    await s.store.drop(one.id);
    await s.store.drop(held.id);
    await s.pass();
    expect(s.state(two.id)).toBe("done");
    expect(s.hubs.kitchen.records.get(r.id)?.content).toBe("v2");
  });

  it("an edit written on one already folded into an earlier change lands on it", async () => {
    const s = setup();
    const r = s.hubs.kitchen.put({ path: "Notes/Walk.md", content: "v0" });
    const one = await s.queue({ kind: "change", record: r.id, payload: { path: r.path, body: "v1", base: { updatedAt: r.updatedAt, bodyRev: rev("v0") } } });
    const oneB = await s.queue({ kind: "change", record: r.id, payload: { path: r.path, body: "v1b", base: { updatedAt: one.madeAt, bodyRev: rev("v0") } } });
    // folded, and its read finds no answer: it waits
    s.hubs.kitchen.queue.get = [0];
    await s.pass();
    expect(s.store.get(oneB.id)).toBeNull();
    expect(s.state(one.id)).toBe("waiting");
    // an applet that read the device's copy before the fold writes on oneB
    const two = await s.queue({ kind: "change", record: r.id, subject: { kind: "applet", subject: "kitchen\u0000notes", name: "Notes", create: [], update: [""] }, payload: { path: r.path, body: "v2", base: { updatedAt: oneB.madeAt, bodyRev: rev("v0") } } });
    await s.advance(5 * 60_000);
    expect([s.state(one.id), s.state(two.id)]).toEqual(["done", "done"]);
    expect(s.hubs.kitchen.records.get(r.id)?.content).toBe("v2");
  });

  it("a second edit queued only after the first landed, written on the device's copy of the first, lands on it", async () => {
    const s = setup();
    const r = s.hubs.kitchen.put({ path: "Notes/Walk.md", content: "v0" });
    const one = await s.queue({ kind: "change", record: r.id, payload: { path: r.path, body: "v1", base: { updatedAt: r.updatedAt, bodyRev: rev("v0") } } });
    await s.pass();
    expect(s.state(one.id)).toBe("done");
    const two = await s.queue({ kind: "change", record: r.id, payload: { path: r.path, body: "v2", base: { updatedAt: one.madeAt, bodyRev: rev("v0") } } });
    await s.pass();
    expect(s.state(two.id)).toBe("done");
    expect(s.hubs.kitchen.records.get(r.id)?.content).toBe("v2");
  });

  it("an edit written on a change's earlier words, before another was folded into it, still conflicts: the folded words aren't overwritten", async () => {
    const s = setup();
    const r = s.hubs.kitchen.put({ path: "Notes/Walk.md", content: "v0" });
    const a = await s.queue({ kind: "change", record: r.id, payload: { path: r.path, body: "v1", base: { updatedAt: r.updatedAt, bodyRev: rev("v0") } } });
    await s.queue({ kind: "change", record: r.id, payload: { path: r.path, body: "v2", base: { updatedAt: a.madeAt, bodyRev: rev("v0") } } });
    await s.pass();
    expect(s.hubs.kitchen.records.get(r.id)?.content).toBe("v2");
    // an editor that showed v1 (stamped with a's madeAt) saves now
    const late = await s.queue({ kind: "change", record: r.id, subject: { kind: "applet", subject: "kitchen\u0000notes", name: "Notes", create: [], update: [""] }, payload: { path: r.path, body: "v3", base: { updatedAt: a.madeAt, bodyRev: rev("v0") } } });
    await s.pass();
    expect(s.state(late.id)).toBe("conflict");
    expect(s.hubs.kitchen.records.get(r.id)?.content).toBe("v2");
  });

  it("an edit written on the device's own create, saved after the create landed, lands on it", async () => {
    const s = setup();
    const c = await s.queue({ kind: "create", payload: { path: "Notes/New.md", body: "first" } });
    await s.pass();
    expect(s.state(c.id)).toBe("done");
    s.hubs.kitchen.edit(c.record, {});
    const e = await s.queue({ kind: "change", record: c.record, payload: { path: "Notes/New.md", body: "second", base: { updatedAt: c.madeAt, bodyRev: null } } });
    await s.pass();
    expect(s.state(e.id)).toBe("done");
    expect(s.hubs.kitchen.records.get(c.record)?.content).toBe("second");
  });

  it("an edit written on the device's copy after two changes were folded lands on them (the copy shows the last one's stamp)", async () => {
    const s = setup();
    const r = s.hubs.kitchen.put({ path: "Notes/Walk.md", content: "v0" });
    const a = await s.queue({ kind: "change", record: r.id, payload: { path: r.path, body: "v1", base: { updatedAt: r.updatedAt, bodyRev: rev("v0") } } });
    await s.queue({ kind: "change", record: r.id, payload: { path: r.path, body: "v2", base: { updatedAt: a.madeAt, bodyRev: rev("v0") } } });
    // folded, and its read finds no answer: it waits
    s.hubs.kitchen.queue.get = [0];
    await s.pass();
    const folder = { vault: "kitchen", who: "http://hub", pathPrefix: "Notes/", state: "ready" } as unknown as KeptFolder;
    const kept = { vault: "kitchen", who: "http://hub", id: r.id, path: r.path, bodyRev: rev("v0"), tags: [], types: [], fields: {}, content: "v0", attachments: [], createdAt: r.updatedAt, updatedAt: r.updatedAt, byteSize: 2, syncedAt: 0 } as KeptRecord;
    const shown = mergeKeptWithOutbox([kept], [folder], s.store.all()).find((n) => n.id === r.id)!;
    expect(shown.content).toBe("v2");
    const three = await s.queue({ kind: "change", record: r.id, subject: { kind: "applet", subject: "kitchen\u0000notes", name: "Notes", create: [], update: [""] }, payload: { path: r.path, body: "v3", base: { updatedAt: shown.updatedAt!, bodyRev: shown.body_rev ?? null } } });
    await s.advance(5 * 60_000);
    expect(s.state(three.id)).toBe("done");
    expect(s.hubs.kitchen.records.get(r.id)?.content).toBe("v3");
  });
});
