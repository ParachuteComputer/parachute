// The outbox's store (T-679 Phase 1, docs/design/OUTBOX.md): what waits on this device to go to a vault, kept so a
// force-stop, a reboot or a closed tab loses none of it. In the app on a device, one file per item written by Rust
// (src-tauri/src/outbox.rs: synced, then renamed); in a browser, IndexedDB with strict durability, the browser asked to
// keep it (`navigator.storage.persist`), and a Web Lock so one tab at a time sends. An item is acknowledged only once
// the store has it on disk. Done items stay a week (the sheet's Sent), then go; nothing else goes but by the person's
// Discard or Sign out and discard.
import { inShell } from "../oauth";
import { DONE_KEEP_MS, itemOf, type OutboxItem } from "./types";

export type OutboxBackend = {
  list(): Promise<OutboxItem[]>;
  put(item: OutboxItem): Promise<void>;
  /** Write it only if it is still on disk (another tab may have dropped it): whether it was. Absent where only one
   *  copy of the app writes the store (the device app, tests): what this copy holds says. */
  update?(item: OutboxItem): Promise<boolean>;
  drop(id: string): Promise<void>;
  blobPut(id: string, key: string, bytes: ArrayBuffer): Promise<void>;
  blobGet(id: string, key: string): Promise<ArrayBuffer | null>;
  /** Other copies of the app (a browser's other tabs) write the same store: told after each write here, and `cb` when
   *  one of them wrote. */
  shared?: { tell(): void; listen(cb: () => void): () => void };
  /** Runs `f` while it holds the send (a pass, or a change laid on a queued create): waits its turn, or with
   *  `ifAvailable` answers null at once while another holds it. A browser's tabs share one (a Web Lock). */
  exclusive<T>(f: () => Promise<T>, o?: { ifAvailable?: boolean }): Promise<T | null>;
};

/** The send held within this copy of the app (the device app has one; tests too). */
function localLock(): OutboxBackend["exclusive"] {
  // (held: the one running and those waiting behind it)
  let last: Promise<unknown> = Promise.resolve(), held = 0;
  return async <T>(f: () => Promise<T>, o?: { ifAvailable?: boolean }): Promise<T | null> => {
    if (o?.ifAvailable && held) return null;
    held++;
    const turn = last.then(f).finally(() => { held--; });
    last = turn.catch(() => {});
    return turn;
  };
}

// ── in the app on a device: Rust's files ──

async function invoke<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}
const toB64 = (b: ArrayBuffer) => { let s = ""; const u = new Uint8Array(b); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const fromB64 = (s: string) => { const bin = atob(s); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u.buffer; };

export const nativeBackend = (call: typeof invoke = invoke): OutboxBackend => ({
  async list() { return (await call<string[]>("outbox_list")).flatMap((t) => { try { const i = itemOf(JSON.parse(t)); return i ? [i] : []; } catch { return []; } }); },
  async put(item) { await call("outbox_put", { id: item.id, json: JSON.stringify(item) }); },
  exclusive: localLock(),
  async drop(id) { await call("outbox_drop", { id }); },
  async blobPut(id, key, bytes) { await call("outbox_blob_put", { id, key, body: toB64(bytes) }); },
  async blobGet(id, key) { const b = await call<string | null>("outbox_blob_get", { id, key }); return b === null ? null : fromB64(b); },
});

// ── in a browser: IndexedDB ──

const DB = "parachute-outbox", ITEMS = "items", BLOBS = "blobs";
const req = <T,>(r: IDBRequest<T>) => new Promise<T>((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const done = (tx: IDBTransaction) => new Promise<void>((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error ?? new Error("not kept")); tx.onabort = () => rej(tx.error ?? new Error("not kept")); });

export function browserBackend(idb: IDBFactory | undefined = typeof indexedDB === "undefined" ? undefined : indexedDB): OutboxBackend {
  let dbP: Promise<IDBDatabase> | null = null;
  const own = localLock();
  const db = () => (dbP ??= new Promise<IDBDatabase>((res, rej) => {
    if (!idb) { rej(new Error("This browser keeps nothing for later.")); return; }
    const r = idb.open(DB, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore(ITEMS, { keyPath: "id" }); r.result.createObjectStore(BLOBS); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => { dbP = null; rej(r.error ?? new Error("This browser keeps nothing for later.")); };
    r.onblocked = () => { dbP = null; rej(new Error("Another tab is updating Parachute: try again.")); };
  }));
  // asked once: a browser may then keep the store through a clean-up of its storage
  let asked = false;
  const persist = () => { if (asked) return; asked = true; try { void navigator.storage?.persist?.().catch(() => {}); } catch { /* not offered */ } };
  // the write is answered when the browser has it on disk ("strict": not only in its cache)
  const tx = async (stores: string[], mode: IDBTransactionMode) => (await db()).transaction(stores, mode, { durability: "strict" } as IDBTransactionOptions);
  const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("parachute-outbox");
  return {
    async list() { const t = await tx([ITEMS], "readonly"); return ((await req(t.objectStore(ITEMS).getAll())) as unknown[]).flatMap((v) => { const i = itemOf(v); return i ? [i] : []; }); },
    async put(item) { persist(); const t = await tx([ITEMS], "readwrite"); t.objectStore(ITEMS).put(item); await done(t); },
    async update(item) {
      // the read and the write in one transaction: a drop in another tab lands wholly before it or after it
      const t = await tx([ITEMS], "readwrite"), items = t.objectStore(ITEMS);
      let there = false;
      const r = items.getKey(item.id);
      r.onsuccess = () => { there = r.result !== undefined; if (there) items.put(item); };
      await done(t);
      return there;
    },
    async drop(id) {
      const t = await tx([ITEMS, BLOBS], "readwrite");
      t.objectStore(ITEMS).delete(id);
      t.objectStore(BLOBS).delete(IDBKeyRange.bound(`${id}\u0000`, `${id}\u0001`, false, true));
      await done(t);
    },
    async blobPut(id, key, bytes) { const t = await tx([BLOBS], "readwrite"); t.objectStore(BLOBS).put(bytes, `${id}\u0000${key}`); await done(t); },
    async blobGet(id, key) { const t = await tx([BLOBS], "readonly"); return ((await req(t.objectStore(BLOBS).get(`${id}\u0000${key}`))) as ArrayBuffer | undefined) ?? null; },
    ...(channel ? { shared: { tell: () => channel.postMessage("changed"), listen: (cb: () => void) => { const f = () => cb(); channel.addEventListener("message", f); return () => channel.removeEventListener("message", f); } } } : {}),
    async exclusive<T>(f: () => Promise<T>, o?: { ifAvailable?: boolean }): Promise<T | null> {
      const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
      if (!locks?.request) return own(f, o);
      // another tab sending: this one waits its turn (each pass reads the store again first), or doesn't
      return locks.request("parachute-outbox-send", { ifAvailable: !!o?.ifAvailable }, (l) => (l ? f() : null)) as Promise<T | null>;
    },
  };
}

// ── tests ──

export function memoryBackend(): OutboxBackend & { items: Map<string, OutboxItem>; blobs: Map<string, ArrayBuffer>; failPuts: boolean } {
  const items = new Map<string, OutboxItem>(), blobs = new Map<string, ArrayBuffer>();
  const b = {
    items, blobs, failPuts: false,
    async list() { return [...items.values()].map((i) => structuredClone(i)); },
    async put(item: OutboxItem) { if (b.failPuts) throw new Error("the disk is full"); items.set(item.id, structuredClone(item)); },
    async update(item: OutboxItem) { if (b.failPuts) throw new Error("the disk is full"); if (!items.has(item.id)) return false; items.set(item.id, structuredClone(item)); return true; },
    async drop(id: string) { items.delete(id); for (const k of [...blobs.keys()]) if (k.startsWith(`${id}\u0000`)) blobs.delete(k); },
    async blobPut(id: string, key: string, bytes: ArrayBuffer) { blobs.set(`${id}\u0000${key}`, bytes); },
    async blobGet(id: string, key: string) { return blobs.get(`${id}\u0000${key}`) ?? null; },
    exclusive: localLock(),
  };
  return b;
}

/** Oldest first: by when it was written, then by its id (a ULID: by when it was made). */
export const inOrder = (a: OutboxItem, b: OutboxItem) => a.madeAt.localeCompare(b.madeAt) || a.id.localeCompare(b.id);

export function createOutboxStore(backend: OutboxBackend, now: () => number = Date.now) {
  const items = new Map<string, OutboxItem>();
  const listeners = new Set<() => void>();
  let loaded: Promise<void> | null = null;
  let version = 0;
  const tell = () => { version++; for (const f of [...listeners]) { try { f(); } catch { /* a listener's trouble is its own */ } } };
  // this copy's own writes, kept while any read or write is under way: a read of the disk made before a write landed
  // (or while it was landing) doesn't lose it, or bring back a dropped item (null)
  const mine = new Map<string, OutboxItem | null>();
  let busy = 0;
  const settle = () => { if (!busy) mine.clear(); };
  // what this copy dropped (Discard, Sign out and discard): never written back, by a send that was on its way when it
  // went (its answer landing after) or by anything else; and a write of it still landing waits before the drop goes
  const dropped = new Set<string>();
  const landing = new Map<string, Promise<unknown>>();
  const fill = async () => {
    busy++;
    let list: OutboxItem[];
    try { list = await backend.list(); } finally { busy--; }
    items.clear();
    for (const i of list) if (!dropped.has(i.id)) items.set(i.id, i);
    for (const [id, i] of mine) { if (i) items.set(id, i); else items.delete(id); }
    settle();
    // a week after it went, a sent item leaves the Sent list
    for (const i of list) if (i.state === "done" && i.doneAt && now() - Date.parse(i.doneAt) > DONE_KEEP_MS) { items.delete(i.id); void backend.drop(i.id).catch(() => {}); }
    tell();
  };
  backend.shared?.listen(() => { void fill().catch(() => {}); });
  /** `only`: only if it is still on disk (an item another tab dropped is let go here too). */
  async function write(item: OutboxItem, only: boolean): Promise<void> {
    if (dropped.has(item.id)) return;
    const was = items.get(item.id);
    items.set(item.id, item); mine.set(item.id, item);
    busy++;
    const w = only && backend.update ? backend.update(item) : backend.put(item).then(() => true);
    // (every write of it still landing, not only this one)
    const all = Promise.allSettled([landing.get(item.id), w]);
    landing.set(item.id, all);
    let there: boolean;
    try { there = await w; } catch (e) {
      if (items.get(item.id) === item) { if (was) items.set(item.id, was); else items.delete(item.id); mine.set(item.id, was ?? null); }
      throw e;
    } finally { if (landing.get(item.id) === all) landing.delete(item.id); busy--; settle(); }
    // gone from the disk (another tab's Discard): gone here too
    if (!there && items.get(item.id) === item) { items.delete(item.id); mine.set(item.id, null); dropped.add(item.id); }
    backend.shared?.tell();
    tell();
  }
  const store = {
    backend,
    /** Read from disk, once (later calls wait for the same read; one that failed is tried again). */
    ready(): Promise<void> { return (loaded ??= fill().catch((e: unknown) => { loaded = null; throw e; })); },
    /** Read again (another tab wrote, or the sender starts a pass). */
    async reload(): Promise<void> { await fill(); loaded = Promise.resolve(); },
    all(): OutboxItem[] { return [...items.values()].sort(inOrder); },
    get(id: string): OutboxItem | null { return items.get(id) ?? null; },
    /** Keep it: answered only once it is on disk. What this copy of the app holds changes at once (so a write made
     *  meanwhile sees it), and goes back if the disk refuses it. */
    async put(item: OutboxItem): Promise<void> { await write(item, false); },
    /** Keep a new version of an item still kept (the sender's answers): nothing when it was dropped meanwhile, here or
     *  (in a browser) by another tab. */
    async update(item: OutboxItem): Promise<void> { if (items.has(item.id)) await write(item, true); },
    async drop(id: string): Promise<void> {
      const was = items.get(id);
      items.delete(id); mine.set(id, null); dropped.add(id);
      busy++;
      // the disk refused: it is still there, and still said
      try { await landing.get(id); await backend.drop(id); } catch (e) {
        dropped.delete(id);
        if (was && !items.has(id)) { items.set(id, was); mine.set(id, was); tell(); }
        throw e;
      } finally { busy--; settle(); }
      backend.shared?.tell();
      tell();
    },
    subscribe(cb: () => void): () => void { listeners.add(cb); return () => { listeners.delete(cb); }; },
    /** A number that moves at each change (for React's useSyncExternalStore). */
    version: () => version,
  };
  return store;
}
export type OutboxStore = ReturnType<typeof createOutboxStore>;

let device: OutboxStore | null = null;
/** This device's outbox: one for the whole app. */
export const deviceOutbox = (): OutboxStore => (device ??= createOutboxStore(inShell() ? nativeBackend() : browserBackend()));
/** Tests: another store in its place. */
export const setDeviceOutbox = (s: OutboxStore | null) => { device = s; };
