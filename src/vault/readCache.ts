// Reads at once (T-476, "it keeps taking very long to load things"). A vault read the app made before is answered from
// the copy kept of it, at once, and the hub is asked behind it: when the hub's answer differs, the copy is replaced and
// whoever reads that vault is told (`onFresh`), so a screen drawn from the copy is drawn again from the hub's answer.
// Stale-while-revalidate, for the reads that go through a kept client (client.ts `keptClientFor`); every other call is
// as before.
//
// - The copies are kept on this device (IndexedDB), so the app opened again shows what it showed before at once. Each is
//   the copy of one hub's vault (`who`, its issuer): a vault of the same name on another hub never reads it. They go with
//   the vault's sign-out and with a sign-in the hub refuses (`dropKept`), and are never in a backup (Android: nothing of
//   the app is, #77).
// - A write to a vault through the app that reached its hub: what is read after it this session comes from the hub (the
//   copies are kept for the next start, and asked behind as always); a read already on its way isn't kept. A write that
//   reached no one (offline) changed nothing there, and leaves the copies as they were (T-679 0.1).
// - A read that must go to the hub (no copy since this session wrote, say) and finds no one there (offline, the hub
//   down) is answered from the copy it has, rather than failing: offline, what was read before still shows.
// - A read the caller can stop (an AbortSignal) is answered from the copy too; one already stopped stays stopped.
// - Whether each vault's hub answered its last ask (`unreachable`, `onReach`): the screen says when what shows is a copy
//   read while it couldn't be reached, and how old (`keptAt`).
// - Only a GET's 200 or 404 is kept (a 404 is an answer too: "there is no settings note").
// - The hub is asked behind a copy at most once per REVALIDATE_MS for one read, counted from the ask and from the
//   answer (a screen drawn three times asks once; the readers told of a new answer don't ask for it again). A screen
//   shown again asks again at once (`askAgain`). Before this, every read went to the hub; the copies change what shows
//   first, and the hub is never asked more than it was.
// - A read asked with `cache: "reload"` (what a change is judged on) is the hub's: waited for, never the copy, and
//   kept as the copy (the readers told when it differs).

import { registerVaultForgetter } from "./forget";

type Entry = { vault: string; who: string; body: string; status: number; type: string; at: number };

/** How long after asking the hub behind a copy (or its answer) the same read is answered from the copy alone: a burst
 *  of the same read asks once, and the readers told of an answer don't ask for it again; any open after that asks. */
export const REVALIDATE_MS = 300;
/** How many reads are kept on this device and in memory, the oldest dropped first; and the largest one kept. */
export const KEEP_MAX = 600, MEM_MAX = 400, ENTRY_MAX = 1_000_000;

const mem = new Map<string, Entry>();
const asked = new Map<string, number>();
/** When the hub last answered each read, this session (a copy's age on disk says nothing of what was asked now). */
const answered = new Map<string, number>();
const inflight = new Map<string, Promise<void>>();
/** Reads to ask the hub behind at once, whenever they were last asked (a screen shown again). */
const forced = new Set<string>();
/** Each vault's writes and sign-outs: a read that set off before one isn't kept. */
const writes = new Map<string, number>();
/** When this session's last write that landed on each vault was marked, and the marks of writes on their way: a copy
 *  from before the newest of them isn't answered from (`writtenAtOf`). A write that reached no one takes its own mark
 *  back, and no other. */
const landedAt = new Map<string, number>();
const sending = new Map<string, number[]>();
const writtenAtOf = (vault: string) => Math.max(landedAt.get(vault) ?? 0, ...(sending.get(vault) ?? []));
/** The vaults where a write this session that landed changed a note there before (not only made a new one): offline,
 *  no one note or record there is answered from a copy older than that write, whichever name it is read by (an editor
 *  would show the old words, and save them over the new). A list still is. */
const changedNotes = new Set<string>();
/** Whether a request names one note or record (`/api/notes/<ref>`, `/api/records/<ref>…`, or `?id=` / `?path=` on the
 *  notes list), rather than a list. */
function oneNote(input: RequestInfo | URL): boolean {
  try {
    const u = new URL(input instanceof Request ? input.url : String(input), "http://x");
    if (/\/api\/(notes|records)\/[^/?]+/.test(u.pathname)) return true;
    return /\/api\/notes\/?$/.test(u.pathname) && (u.searchParams.has("id") || u.searchParams.has("path"));
  } catch { return false; }
}
/** A write that makes a new note (a POST to the notes or records list) and changes none read before. */
function makesNew(input: RequestInfo | URL | undefined, method: string): boolean {
  if (method !== "POST" || input === undefined) return false;
  try { return /\/api\/(notes|records)\/?$/.test(new URL(input instanceof Request ? input.url : String(input), "http://x").pathname); } catch { return false; }
}
const listeners = new Set<(vault: string, read: string) => void>();
/** Each vault whose hub reached no one at its last ask (offline, the hub down), until it answers again. */
const away = new Set<string>();
const reachListeners = new Set<(vault: string) => void>();

/** A request that reached no one: fetch throws a TypeError in every engine ("Failed to fetch", "Load failed",
 *  "NetworkError…"); a stopped one (AbortError) or a refusal is not that. */
export const reachedNoOne = (e: unknown): boolean => e instanceof TypeError;
/** A gateway's answer for a hub behind it that is down (a tunnel, `tailscale serve`): no one there either. A 504 may
 *  have reached the hub, so a write it answers counts as landed; a read it answers is no answer. */
const gatewayDown = (status: number, read: boolean) => status === 502 || status === 503 || status === 530 || (read && status === 504);
/** Whether this vault's hub reached no one at its last ask, this session. */
export const unreachable = (vault: string): boolean => away.has(vault);
/** Told when a vault's hub goes out of reach or answers again. */
export function onReach(cb: (vault: string) => void): () => void { reachListeners.add(cb); return () => { reachListeners.delete(cb); }; }
function setReach(vault: string, reached: boolean) {
  if (reached !== away.has(vault)) return;
  if (reached) away.delete(vault); else away.add(vault);
  reachListeners.forEach((f) => { try { f(vault); } catch { /* one listener's trouble is its own */ } });
}
/** When the copy a read is answered from was read from the hub (ms), or null when there is none in memory. */
export function keptAt(vault: string, read: string): number | null { return mem.get(`${vault} ${read}`)?.at ?? null; }

/** Told when the hub's answer to a read that was answered from its copy differs from the copy: (vault, the read's path
 *  and query). */
export function onFresh(cb: (vault: string, read: string) => void): () => void { listeners.add(cb); return () => { listeners.delete(cb); }; }
/** Tell the readers: the vault, and the read (its path and query). */
const tell = (vault: string, key: string) => { const read = key.slice(vault.length + 1); listeners.forEach((f) => { try { f(vault, read); } catch { /* one listener's trouble is its own */ } }); };

function remember(key: string, e: Entry) {
  mem.delete(key);
  mem.set(key, e);
  while (mem.size > MEM_MAX) mem.delete(mem.keys().next().value as string);
}

// ── the copies on this device: IndexedDB where there is one (the app; a browser), else this session only (tests) ──

const DB = "parachute-reads", STORE = "reads";
let dbP: Promise<IDBDatabase | null> | null = null;
function db(): Promise<IDBDatabase | null> {
  if (dbP) return dbP;
  dbP = new Promise((res) => {
    try {
      if (typeof indexedDB === "undefined") { res(null); return; }
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => { const s = r.result.createObjectStore(STORE); s.createIndex("vault", "vault"); s.createIndex("at", "at"); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => res(null);
      r.onblocked = () => res(null);
    } catch { res(null); }
  });
  return dbP;
}
// opened as the app loads, beside its first screen's work: the start's first reads then find it open
void db();
const req = <T,>(r: IDBRequest<T>) => new Promise<T>((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
async function diskGet(key: string): Promise<Entry | null> {
  const d = await db();
  if (!d) return null;
  try { return ((await req(d.transaction(STORE).objectStore(STORE).get(key))) as Entry | undefined) ?? null; } catch { return null; }
}
let puts = 0;
async function diskPut(key: string, e: Entry): Promise<void> {
  const d = await db();
  if (!d) return;
  try {
    const s = d.transaction(STORE, "readwrite").objectStore(STORE);
    await req(s.put(e, key));
    // now and then, the oldest go past KEEP_MAX
    if (++puts % 50 === 0) {
      const n = await req(s.count());
      if (n > KEEP_MAX) {
        const t = d.transaction(STORE, "readwrite").objectStore(STORE);
        let left = n - KEEP_MAX;
        const cur = t.index("at").openCursor();
        cur.onsuccess = () => { const c = cur.result; if (!c || left <= 0) return; c.delete(); left--; c.continue(); };
      }
    }
  } catch { /* kept this session only */ }
}
async function diskDropVault(vault: string): Promise<void> {
  const d = await db();
  if (!d) return;
  const tx = d.transaction(STORE, "readwrite");
  const cur = tx.objectStore(STORE).index("vault").openCursor(IDBKeyRange.only(vault));
  cur.onsuccess = () => { const c = cur.result; if (c) { c.delete(); c.continue(); } };
  await new Promise<void>((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error ?? new Error("read cache could not be cleared"));
    tx.onabort = () => rej(tx.error ?? new Error("read cache clear aborted"));
  });
}

/** Forget every copy of a vault's reads (sign-out, its sign-in refused); a read on its way now isn't kept. */
export async function dropKept(vault: string): Promise<void> {
  writes.set(vault, (writes.get(vault) ?? 0) + 1);
  for (const [k, e] of mem) if (e.vault === vault) mem.delete(k);
  for (const k of [...asked.keys()]) if (k.startsWith(`${vault} `)) asked.delete(k);
  for (const k of [...answered.keys()]) if (k.startsWith(`${vault} `)) answered.delete(k);
  for (const k of [...forced]) if (k.startsWith(`${vault} `)) forced.delete(k);
  changedNotes.delete(vault);
  away.delete(vault);
  await diskDropVault(vault);
}

registerVaultForgetter("read-cache", (scope) => dropKept(scope.vaultKey));
/** Forget every copy (tests). */
export function dropAllKept(): void { mem.clear(); asked.clear(); answered.clear(); inflight.clear(); writes.clear(); landedAt.clear(); sending.clear(); forced.clear(); away.clear(); changedNotes.clear(); }

/** The next read of these (in this vault, `which` of them) asks the hub behind its copy at once: a screen shown again. */
export function askAgain(vault: string, which: (read: string) => boolean = () => true): void {
  for (const k of mem.keys()) if (k.startsWith(`${vault} `) && which(k.slice(vault.length + 1))) forced.add(k);
}

const answer = (e: Entry) => new Response(e.body, { status: e.status, headers: { "content-type": e.type, "x-parachute-kept": String(e.at) } });
/** The read a request is, in this vault: its path and query (the host and the token aren't part of it). */
function keyOf(vault: string, input: RequestInfo | URL): string {
  const u = new URL(input instanceof Request ? input.url : String(input), "http://x");
  return `${vault} ${u.pathname}${u.search}`;
}
const methodOf = (input: RequestInfo | URL, init?: RequestInit) => (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();

/** The hub's answer to a read, kept when it is one; whether it differs from what was kept. */
async function fromHub(vault: string, who: string, key: string, f: typeof fetch, input: RequestInfo | URL, init: RequestInit | undefined): Promise<{ res: Response; changed: boolean }> {
  const set = writes.get(vault) ?? 0;
  let res: Response;
  try { res = await f(input, init); } catch (e) { if (reachedNoOne(e)) setReach(vault, false); throw e; }
  setReach(vault, !gatewayDown(res.status, true));
  if (res.status !== 200 && res.status !== 404) return { res, changed: false };
  const body = await res.clone().text();
  // a write or a sign-out since this read set off: its answer may be from before it, so it isn't kept
  if ((writes.get(vault) ?? 0) !== set || body.length > ENTRY_MAX) return { res, changed: false };
  const was = mem.get(key) ?? null;
  const e: Entry = { vault, who, body, status: res.status, type: res.headers.get("content-type") ?? "application/json", at: Date.now() };
  remember(key, e);
  answered.set(key, e.at);
  void diskPut(key, e);
  return { res, changed: !!was && was.who === who && (was.body !== body || was.status !== res.status) };
}

/** Ask the hub behind a copy (at most once per REVALIDATE_MS for one read, unless asked again), and tell when its
 *  answer differs. A refused token is refreshed once (`signIn`, as the client does for its own calls): a sign-in the
 *  hub refuses drops the vault's copies, and the readers are told; no answer leaves the copy as it is. */
function revalidate(vault: string, who: string, key: string, f: typeof fetch, input: RequestInfo | URL, init: RequestInit | undefined, signIn: () => Promise<"alive" | "refused" | "unreachable">) {
  if (inflight.has(key)) return;
  const now = Date.now();
  if (!forced.delete(key) && (now - (asked.get(key) ?? 0) < REVALIDATE_MS || now - (answered.get(key) ?? 0) < REVALIDATE_MS)) return;
  asked.set(key, now);
  const refused = () => { void dropKept(vault); tell(vault, key); };
  // the hub's own answer, never the browser's copy of an earlier one (the hub sends ETag and Last-Modified and no
  // Cache-Control, so a browser may reuse a read of a moment ago): asked again with the ETag, a 304 when unchanged
  const asks: RequestInit = { ...init, cache: init?.cache === "no-store" ? "no-store" : "no-cache" };
  const p = (async () => {
    let r = await fromHub(vault, who, key, f, input, asks);
    if (r.res.status === 401 || r.res.status === 403) {
      void r.res.body?.cancel().catch(() => {});
      const state = await signIn();
      if (state === "refused") { refused(); return; }
      if (state !== "alive") return;
      // the chain sends it again with the token the refresh stored (client.ts withCurrentToken)
      r = await fromHub(vault, who, key, f, input, asks);
      if (r.res.status === 401 || r.res.status === 403) { refused(); return; }
    }
    void r.res.body?.cancel().catch(() => {});
    if (r.changed) tell(vault, key);
  })().catch(() => { /* no answer: the copy stands */ }).finally(() => inflight.delete(key));
  inflight.set(key, p);
}

/** The request a check behind a copy makes: never stopped by the caller who was answered from the copy. */
function behind(init: RequestInit | undefined): RequestInit | undefined {
  if (!init?.signal) return init;
  const rest = { ...init };
  delete rest.signal;
  return rest;
}
const stopped = (signal: AbortSignal) => signal.reason ?? new DOMException("The read was stopped", "AbortError");

/**
 * A fetch for one vault (`vault`, the app's key for it; `who`, its hub) that answers a read it has a copy of at once,
 * from the copy, and asks the hub behind it. A read with no copy (or none since this session wrote to the vault) goes to
 * the hub, and is kept; when the hub can't be reached, a copy from before the write is answered all the same. Anything
 * but a read goes as it is, and marks the vault written once it reached the hub.
 */
export function keptFetch(vault: string, who: string, f: typeof fetch, signIn: () => Promise<"alive" | "refused" | "unreachable">): typeof fetch {
  return async (input, init) => {
    if (methodOf(input, init) !== "GET") return writeThrough(vault, () => f(input, init), input, methodOf(input, init));
    const signal = init?.signal ?? null;
    if (signal?.aborted) throw stopped(signal);
    const key = keyOf(vault, input);
    // a read that must be the hub's now (`cache: "reload"`: what a change is judged on): waited for, and kept for the
    // reads after it that may show the copy
    if (init?.cache === "reload") { asked.set(key, Date.now()); const r = await fromHub(vault, who, key, f, input, init); if (r.changed) tell(vault, key); return r.res; }
    const found = mem.get(key) ?? await diskGet(key);
    if (signal?.aborted) throw stopped(signal);
    const e = found && found.vault === vault && found.who === who ? found : null;
    if (e && e.at >= writtenAtOf(vault)) {
      if (!mem.has(key)) remember(key, e);
      revalidate(vault, who, key, f, input, behind(init), signIn);
      return answer(e);
    }
    asked.set(key, Date.now());
    // the hub reached no one: what was read before this session's write is better than nothing (it is asked again at
    // the next read, and the screen says it is a copy: `unreachable`). Never the old copy of one note or record once
    // this session changed a note there (by whichever name it was written and is read): an editor would show the old
    // words, and save them over the new
    const stands = !!e && !(changedNotes.has(vault) && oneNote(input));
    const fallBack = () => { if (!mem.has(key)) remember(key, e!); return answer(e!); };
    let res: Response;
    try { res = (await fromHub(vault, who, key, f, input, init)).res; } catch (err) {
      if (stands && reachedNoOne(err) && !signal?.aborted) return fallBack();
      throw err;
    }
    if (stands && gatewayDown(res.status, true)) { void res.body?.cancel().catch(() => {}); return fallBack(); }
    return res;
  };
}

/** A write to a vault (through any of the app's clients for it), sent by `send`: a read on its way meanwhile isn't kept,
 *  and once it reached the hub (any answer: even a refusal may follow a change) what is read after it comes from the
 *  hub, this session. One that reached no one changed nothing there: the copies stand (T-679 0.1: one Save tapped
 *  offline no longer takes every read kept before it away). */
export async function writeThrough(vault: string, send: () => Promise<Response>, input?: RequestInfo | URL, method = "POST"): Promise<Response> {
  // marked while it is on its way (a read meanwhile goes to the hub, and is answered by it), and once it has landed;
  // one that reached no one takes its own mark back
  writes.set(vault, (writes.get(vault) ?? 0) + 1);
  const mark = Date.now() + 1;
  sending.set(vault, [...(sending.get(vault) ?? []), mark]);
  const done = () => { const l = [...(sending.get(vault) ?? [])], k = l.indexOf(mark); if (k >= 0) l.splice(k, 1); if (l.length) sending.set(vault, l); else sending.delete(vault); };
  const noOne = () => { done(); setReach(vault, false); writes.set(vault, (writes.get(vault) ?? 0) + 1); };
  const landed = () => { done(); marked(vault); if (!makesNew(input, method)) changedNotes.add(vault); };
  let res: Response;
  try { res = await send(); } catch (e) {
    if (reachedNoOne(e)) noOne(); else landed();
    throw e;
  }
  if (gatewayDown(res.status, false)) { noOne(); return res; }
  setReach(vault, true);
  landed();
  return res;
}

/** A write that reached the vault: what is read after it comes from the hub (this session), and a read on its way
 *  isn't kept. */
function marked(vault: string): void {
  writes.set(vault, (writes.get(vault) ?? 0) + 1);
  landedAt.set(vault, Date.now() + 1);
}
/** A write to a vault that reached it, made outside writeThrough (the shell's own calls: Use as working rules): marked
 *  as any write is, and counted as one that may have changed a note there (offline, no single note is answered from a
 *  copy older than it), since what it changed isn't known here. */
export function markWritten(vault: string): void {
  marked(vault);
  changedNotes.add(vault);
}
