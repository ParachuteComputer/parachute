// The outbox's sender (T-679 Phase 1, docs/design/OUTBOX.md): lives in the shell for the life of the app and sends
// what waits, one item at a time per vault, oldest first. It wakes on events, never on a clock: an item queued, the
// browser back online, the app shown again, a hub answering any request, a sign-in renewed, the person's Send now.
// A timer runs only for a failure's backoff (2 s doubling to 5 min, with jitter; a 429's Retry-After).
//
// Each failure has its one answer, and nothing is ever dropped by it:
//   create   sent with the device's ULID `id` and `created_at` (core #254). An answer that never came (a dropped line,
//            the app stopped mid-send) or a 409 id_conflict: the id is read first: there → done, no second record;
//            404 → the id is used up (deleted), so a fresh ULID. A 409 for the path (another record holds it) → the
//            name gets " HH-MM" (then a number), the same ULID. A hub that ignores `id` (before #254): the path is
//            read and its body compared before anything is sent again.
//   change   the record is read first. Its body already the one sent (or among its versions) → done. Moved since, but
//            its body as it was (only fields, tags or types changed) → the change laid on the new version. The body
//            moved too → the person's version is saved at once as an offline copy beside it, theirs left as it is,
//            and the item is a conflict for Needs you. Gone (404) → the change saved as a recovered note in the folder.
//   401      one refresh of the sign-in; the hub refusing it (or the retry refused again) → the vault's items wait for
//            sign-in (kept, never dropped). A refresh that got no answer (offline, a timeout, the hub's own trouble) is
//            no refusal: the vault waits as a whole, as for no answer, and tries again.
//   403      that item waits for sign-in alone (`refused`), what waits on it held; the rest go on. It isn't sent again until
//            the sign-in is renewed or the person asks (Try again). An applet whose card no longer reaches the folder →
//            that item parked.
//   400/422/413  that item is parked (rejected) with the hub's words, and what waits on it is held; the rest go on.
//   429      the vault waits for its Retry-After.
//   502/503/530  the hub can't answer for now (its gateway or itself): the vault waits as a whole, as for no answer (a
//            503's Retry-After kept where the answer carries it), and goes again as soon as its hub answers anything.
//            When the wait ends, items that didn't find it down go first. Down again for the same item after its hub
//            answered other calls since (or another item landed): that item's own trouble (as any 5xx, waiting at
//            least a 503's Retry-After) until it lands or the vault waits as a whole again.
//   5xx      (any other) the item backs off; after 8 tries over a day while others to that vault land, parked.
//   attach   each file's storage paths are kept on the item before it is put on the record, and each file once it is
//            there: after an answer that never came, the record's files are looked at first, so none goes on twice;
//            one in storage but not on the record goes on as it is, its bytes not sent again.
import { ulid } from "./ulid";
import { inOrder, type OutboxStore } from "./store";
import type { DiarizeOption } from "../transcription";
import { holdsVault, lastMark, type Names, type OutboxBlob, type OutboxItem } from "./types";

/** A hub's answer: its status (0: none came) and its JSON (notes shape: content, metadata), with a 429's or 503's
 *  Retry-After (s). */
export type HubAnswer = { status: number; body: unknown; retryAfter?: number | null };
/** A note as the hub answers it. */
export type HubNote = { id: string; path?: string | null; content?: string | null; updatedAt?: string | null; tags?: string[] | null; metadata?: Record<string, unknown> | null };
export type CreateBody = { id: string; created_at: string; path: string; content: string; tags?: string[]; types?: string[]; metadata?: Record<string, unknown> };
export type PatchBody = { content?: string; if_updated_at?: string; if_body_rev?: string; metadata?: Record<string, unknown>; tags?: Names; types?: Names };

/** Metadata preserved on a queued file attachment through the outbox to the hub. */
export type AttachMeta = { name?: string; width?: number; height?: number; seconds?: number; diarize?: DiarizeOption };

/** What the sender asks of one vault's hub, as this device is signed in to it. */
export type OutboxHub = {
  create(b: CreateBody): Promise<HubAnswer>;
  /** By id or path, with its body. */
  get(ref: string): Promise<HubAnswer>;
  patch(id: string, b: PatchBody): Promise<HubAnswer>;
  /** Each of its kept versions: the sha-256 (hex) of its body and when it was replaced; null when the hub keeps none. */
  versions(id: string): Promise<{ hash: string; at: string }[] | null>;
  /** A file onto a record. `uploaded`: told the file's storage path once it is in the vault, before it goes on the record.
   *  `stored`: a storage path an earlier try sent it to, put on the record without sending the bytes again. */
  attach(id: string, bytes: ArrayBuffer, type: string, transcribe?: boolean, diarize?: DiarizeOption, meta?: AttachMeta, uploaded?: (path: string) => Promise<void>, stored?: string): Promise<HubAnswer>;
  /** The files on a record: a list of `{ path }` (each file's storage path). */
  attachments?(id: string): Promise<HubAnswer>;
  /** A device recording onto a record, part by part (shell/recorder/send.ts). */
  attachRecording?(id: string, blob: Extract<OutboxBlob, { recording: string }>, item: OutboxItem): Promise<HubAnswer>;
  /** One refresh of the sign-in: a fresh token came (`ok`), the hub said no (`refused`), or no answer came
   *  (`unreachable`: offline, a timeout, the hub's own trouble). */
  refresh(): Promise<RefreshOutcome>;
};
export type RefreshOutcome = "ok" | "refused" | "unreachable";

export type FlusherDeps = {
  store: OutboxStore;
  /** The hub for an item's vault, as this device is signed in to it now (same account); null: not signed in here. */
  hubFor(item: OutboxItem): OutboxHub | null;
  /** Whether what queued it may still do this, at this path: null if so, else why not (in plain words). */
  allowed?(item: OutboxItem, path: string | null): string | null;
  now?: () => number;
  random?: () => number;
  setTimer?: (f: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
  bodyRev(body: string): Promise<string | null>;
  sha256(body: string): Promise<string | null>;
};

const BACKOFF_FIRST = 2000, BACKOFF_MAX = 5 * 60_000, BROKE_WAIT = 30_000;
const SERVER_TRIES = 8, SERVER_SPAN = 24 * 3600_000;
const two = (n: number) => String(n).padStart(2, "0");
const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const messageOf = (a: HubAnswer, fallback: string) => {
  const b = a.body;
  if (plain(b)) { const m = typeof b.message === "string" ? b.message : typeof b.error === "string" ? b.error : null; if (m) return m; }
  return fallback;
};
const noteOf = (a: HubAnswer): HubNote | null => (plain(a.body) && typeof a.body.id === "string" ? a.body as HubNote : Array.isArray(a.body) && plain(a.body[0]) ? a.body[0] as HubNote : null);
/** The hub can't answer for now (its gateway can't reach it, or it says it is unavailable): the whole vault's trouble,
 *  not this item's (as vault/readCache.ts gatewayDown). */
const hubDown = (status: number) => status === 502 || status === 503 || status === 530;
/** A 403 in plain words: the sign-in only reads, or the hub's own words for what it may not do. */
const notAllowed = (a: HubAnswer): { refused: "read-only" | "this-one"; last: string } => {
  const needs = plain(a.body) ? String(a.body.required_scope ?? "") : "";
  if (errorType(a) === "insufficient_scope" && (!needs || needs.endsWith("write"))) return { refused: "read-only", last: "This device may only read this vault now: sign in again with write to send it." };
  return { refused: "this-one", last: `Your vault didn't allow this one: ${messageOf(a, "it gave no reason").replace(/\.$/, "")}.` };
};
const errorType = (a: HubAnswer) => (plain(a.body) ? String(a.body.error_type ?? a.body.error ?? "") : "");

/** A path with words after its name, before its extension: "Notes/Walk.md" + " 14-05" → "Notes/Walk 14-05.md". */
export function pathWith(path: string, words: string): string {
  const slash = path.lastIndexOf("/"), dot = path.lastIndexOf(".");
  const ext = dot > slash + 1 && /^\.[A-Za-z0-9]{1,8}$/.test(path.slice(dot)) ? path.slice(dot) : "";
  return `${path.slice(0, path.length - ext.length)}${words}${ext}`;
}
/** When, in the person's own time: "MM-DD HH-MM" and "HH-MM". */
const local = (ms: number) => { const d = new Date(ms); return { day: `${two(d.getMonth() + 1)}-${two(d.getDate())}`, time: `${two(d.getHours())}-${two(d.getMinutes())}` }; };

/** Two changes' names laid one over the other: the later one's word wins for a name both speak of. */
function namesOver(a: string[] | Names | undefined, b: string[] | Names | undefined): Names | undefined {
  if (!a) return b && !Array.isArray(b) ? b : undefined;
  if (!b) return Array.isArray(a) ? undefined : a;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(b) ? undefined : b;
  const add = new Set(a.add ?? []), remove = new Set(a.remove ?? []);
  for (const n of b.add ?? []) { add.add(n); remove.delete(n); }
  for (const n of b.remove ?? []) { remove.add(n); add.delete(n); }
  return { ...(add.size ? { add: [...add] } : {}), ...(remove.size ? { remove: [...remove] } : {}) };
}

/** Consecutive changes to one record, none sent yet, as one: the latest body on the earliest base, their fields and
 *  names laid over each other. Pure: the items to keep (changed) and the ids that went into them. */
export function fold(items: readonly OutboxItem[]): { keep: OutboxItem[]; gone: Map<string, string> } {
  const keep: OutboxItem[] = [];
  const gone = new Map<string, string>();
  const byVault = new Map<string, OutboxItem[]>();
  for (const i of [...items].sort(inOrder)) { const l = byVault.get(i.vault.key) ?? []; l.push(i); byVault.set(i.vault.key, l); }
  const foldable = (i: OutboxItem) => i.kind === "change" && i.state === "waiting" && !i.sentOnce && !(i.after?.length);
  for (const list of byVault.values()) {
    for (let k = 0; k < list.length; k++) {
      const first = list[k];
      if (gone.has(first.id) || !foldable(first)) continue;
      let into: OutboxItem | null = null;
      for (let j = k + 1; j < list.length; j++) {
        const next = list[j];
        if (next.record !== first.record) continue;
        // another kind of item on the record between them (an attach, a create), or one already on its way: stop here
        if (!foldable(next) || JSON.stringify(next.subject) !== JSON.stringify(first.subject)) break;
        const base: OutboxItem = into ?? first;
        into = { ...base, payload: {
          ...base.payload,
          ...(next.payload.body !== undefined ? { body: next.payload.body } : {}),
          ...(base.payload.fields || next.payload.fields ? { fields: { ...base.payload.fields, ...next.payload.fields } } : {}),
          ...(namesOver(base.payload.tags, next.payload.tags) ? { tags: namesOver(base.payload.tags, next.payload.tags) } : {}),
          ...(namesOver(base.payload.types, next.payload.types) ? { types: namesOver(base.payload.types, next.payload.types) } : {}),
          base: base.payload.base,
        }, folded: [...(base.folded ?? []), next.madeAt, ...(next.folded ?? [])] };
        gone.set(next.id, first.id);
      }
      if (into) keep.push(into);
    }
  }
  return { keep, gone };
}

export function createFlusher(deps: FlusherDeps) {
  const { store } = deps;
  const now = deps.now ?? Date.now;
  const random = deps.random ?? Math.random;
  const setTimer = deps.setTimer ?? ((f, ms) => setTimeout(f, ms));
  const clearTimer = deps.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
  /** A vault waiting as a whole: not reached (no answer), its hub down for now (502/503/530) or asked to wait (429),
   *  until when, how many times. */
  const lanes = new Map<string, { until: number; tries: number }>();
  /** How many times each vault's hub answered something (`reached`, or an item landing). For an item that found its
   *  hub down: that count then, and whether its trouble is its own. The hub answered others between that try and this
   *  one and it is down again for this item: its own, until it lands or the vault waits as a whole. */
  const heard = new Map<string, number>();
  const down = new Map<string, { at: number; own: boolean }>();
  /** The vaults an item's turn is going to now: what their hubs answer then is that turn's own calls (its read before
   *  its write, an upload), never the hub answering the rest of the app, so it neither wakes nor counts. */
  const turning = new Set<string>();
  /** When something to each vault last landed (for parking an item that alone fails). */
  const landed = new Map<string, number>();
  let timer: unknown = null;
  let running: Promise<void> | null = null;
  let again = false;
  let stopped = false;

  const backoff = (tries: number) => Math.min(BACKOFF_MAX, BACKOFF_FIRST * 2 ** Math.max(0, tries - 1)) * (0.75 + random() * 0.5);
  // (only while it is still kept, here and on disk: one discarded, or its vault signed out of, in this tab or another,
  // while its send was on its way is never written back when the answer lands)
  const put = (item: OutboxItem) => store.update(item);
  // (an item landing is its hub answering, as `reached` hears it)
  const finish = (item: OutboxItem, extra: Partial<OutboxItem>) => (down.delete(item.id), heard.set(item.vault.key, (heard.get(item.vault.key) ?? 0) + 1), put({ ...item, ...extra, state: "done", doneAt: new Date(now()).toISOString(), nextAttemptAt: undefined, last: extra.last }));
  const park = (item: OutboxItem, state: "rejected" | "conflict" | "needs-sign-in", last: string, extra: Partial<OutboxItem> = {}) => (down.delete(item.id), put({ ...item, ...extra, state, last, nextAttemptAt: undefined }));

  /** The vault's items wait for its sign-in: kept, every one, until it is renewed. */
  async function needsSignIn(item: OutboxItem, last: string) {
    for (const i of store.all()) if (i.vault.key === item.vault.key && (i.state === "waiting" || i.state === "sending")) { down.delete(i.id); await put({ ...i, state: "needs-sign-in", last }); }
  }
  /** No answer from the vault (or its hub can't answer for now, or asked to wait): it waits as a whole, the item as it
   *  was (sent, maybe), until its Retry-After or a backoff, or until its hub answers anything (`reached`). */
  async function unreached(item: OutboxItem, a: HubAnswer, sentOnce: boolean, said?: string) {
    // as it is on disk now: a step may have kept more on it since this call set off (an attach's storage path)
    item = store.get(item.id) ?? item;
    // the whole vault waits: no item's trouble is its own any more (one found so before isn't kept from waiting with
    // the rest, nor parked for an outage that is everyone's)
    const count = heard.get(item.vault.key) ?? 0;
    for (const i of store.all()) { const d = down.get(i.id); if (d?.own && i.vault.key === item.vault.key) down.set(i.id, { at: count, own: false }); }
    const l = lanes.get(item.vault.key) ?? { until: 0, tries: 0 };
    l.tries++;
    const asked = (a.status === 429 || a.status === 503) && !!a.retryAfter;
    l.until = now() + (asked ? a.retryAfter! * 1000 : backoff(l.tries));
    lanes.set(item.vault.key, l);
    await put({ ...item, state: "waiting", tries: item.tries + 1, sentOnce: item.sentOnce || sentOnce, last: said ?? (a.status === 429 || asked ? "Your vault asked to wait a moment." : "Your vault couldn't be reached.") });
  }
  /** The hub had trouble with this one item (5xx). */
  async function serverTrouble(item: OutboxItem, a: HubAnswer, sentOnce: boolean) {
    item = store.get(item.id) ?? item;
    const first = item.firstServerFailAt ?? now();
    const serverTries = (item.serverTries ?? 0) + 1;
    const others = (landed.get(item.vault.key) ?? -1) >= first;
    if (serverTries >= SERVER_TRIES && now() - first >= SERVER_SPAN && others) {
      return park(item, "rejected", `Your vault kept failing on this one (${a.status}): ${messageOf(a, "its own trouble")}.`, { serverTries, firstServerFailAt: first, sentOnce: item.sentOnce || sentOnce });
    }
    // (a 503's Retry-After is the least it waits)
    const wait = Math.max(backoff(serverTries), a.status === 503 && a.retryAfter ? a.retryAfter * 1000 : 0);
    await put({ ...item, state: "waiting", tries: item.tries + 1, serverTries, firstServerFailAt: first, sentOnce: item.sentOnce || sentOnce, nextAttemptAt: now() + wait, last: `Your vault had trouble (${a.status}); trying again.` });
  }

  /** An answer that isn't the step's own: what every step does with it. `true`: handled (the item's turn is over). */
  async function common(item: OutboxItem, hub: OutboxHub, a: HubAnswer, sentOnce: boolean, retry: () => Promise<HubAnswer>, refreshed?: false): Promise<HubAnswer | true> {
    if (a.status === 401) {
      // one refresh; its retry's answer is read as any other (a refusal again is the sign-in's end). A refresh that got
      // no answer says nothing of the sign-in: the vault waits as for no answer
      if (refreshed !== false) {
        const r = await hub.refresh();
        if (r === "unreachable") { down.delete(item.id); await unreached(item, { status: 0, body: null }, sentOnce, "Your sign-in couldn't be renewed just now; trying again."); return true; }
        if (r === "ok") {
          // (discarded while the sign-in was renewed: not sent again)
          if (!store.get(item.id)) return true;
          const b = await retry();
          if (b.status !== 401) return common(item, hub, b, sentOnce, retry, false);
        }
      }
      await needsSignIn(item, "Sign in again to send it.");
      return true;
    }
    // refused as this sign-in is (it only reads now, or may not write there): this item's alone, as another may be allowed
    if (a.status === 403) { const { refused, last } = notAllowed(a); await park(store.get(item.id) ?? item, "needs-sign-in", last, { refused }); return true; }
    if (hubDown(a.status)) {
      const key = item.vault.key, was = down.get(item.id), count = heard.get(key) ?? 0;
      // its hub answered others since this item last found it down: down for this item alone (it backs off, the rest
      // go on, and it is parked as any 5xx would be); else the vault waits as a whole
      const own = !!was && (was.own || count > was.at);
      down.set(item.id, { at: count, own });
      if (own) await serverTrouble(item, a, sentOnce);
      else await unreached(item, a, sentOnce);
      return true;
    }
    // (no answer, or asked to wait: another outage, and what it found before is no longer the latest word)
    if (a.status === 0 || a.status === 429 || a.status === 408) { down.delete(item.id); await unreached(item, a, sentOnce); return true; }
    if (a.status >= 500) { await serverTrouble(item, a, sentOnce); return true; }
    if (a.status === 400 || a.status === 413 || a.status === 422) { await park(store.get(item.id) ?? item, "rejected", `Your vault refused it: ${messageOf(a, String(a.status))}.`); return true; }
    return a;
  }
  /** One call, with the common answers taken care of. */
  const ask = async (item: OutboxItem, hub: OutboxHub, f: () => Promise<HubAnswer>, sentOnce = false): Promise<HubAnswer | true> => {
    // discarded (or its vault signed out of) during its turn: nothing more of it is sent
    if (!store.get(item.id)) return true;
    return common(item, hub, await f(), sentOnce, f);
  };

  /** The record a create made, or that it made already (an answer lost), or null. */
  async function alreadyMade(item: OutboxItem, hub: OutboxHub): Promise<HubNote | true | null> {
    const byId = await ask(item, hub, () => hub.get(item.record));
    if (byId === true) return true;
    if (byId.status >= 200 && byId.status < 300) return noteOf(byId);
    // a hub that ignores the id (before core #254): the path, with the same body
    const path = item.payload.path;
    if (!path) return null;
    const byPath = await ask(item, hub, () => hub.get(path));
    if (byPath === true) return true;
    const n = byPath.status >= 200 && byPath.status < 300 ? noteOf(byPath) : null;
    return n && (n.content ?? "") === (item.payload.body ?? "") ? n : null;
  }

  async function sendCreate(item: OutboxItem, hub: OutboxHub) {
    const refused = deps.allowed?.(item, item.payload.path ?? null);
    if (refused) return park(item, "rejected", refused);
    if (item.sentOnce) {
      const made = await alreadyMade(item, hub);
      if (made === true) return;
      if (made) return finish(item, { result: { id: made.id, path: made.path ?? item.payload.path ?? null } });
    }
    let it = item;
    for (let round = 0; round < 6; round++) {
      // on disk as sent before it goes: an answer that never comes is then looked for first
      it = { ...it, state: "sending", sentOnce: true };
      await put(it);
      const p = it.payload;
      const b: CreateBody = { id: it.record, created_at: it.madeAt, path: p.path ?? "", content: p.body ?? "",
        ...(Array.isArray(p.tags) && p.tags.length ? { tags: p.tags } : {}), ...(Array.isArray(p.types) && p.types.length ? { types: p.types } : {}),
        ...(p.fields && Object.keys(p.fields).length ? { metadata: p.fields } : {}) };
      const a = await ask(it, hub, () => hub.create(b), true);
      if (a === true) return;
      if (a.status >= 200 && a.status < 300) {
        const n = noteOf(a);
        landed.set(it.vault.key, now());
        return finish(it, { result: { id: n?.id ?? it.record, path: n?.path ?? p.path ?? null } });
      }
      if (a.status === 409 && errorType(a) === "id_conflict") {
        const g = await ask(it, hub, () => hub.get(it.record));
        if (g === true) return;
        if (g.status >= 200 && g.status < 300) { const n = noteOf(g); return finish(it, { result: { id: it.record, path: n?.path ?? p.path ?? null } }); }
        if (g.status === 404) { await moveRecord(it, ulid(now())); it = store.get(it.id) ?? it; continue; }
        return unreached(it, g, true);
      }
      if (a.status === 409) {
        // another record holds the path: this one's name gets its time, then a number, and the same id
        const when = local(Date.parse(it.madeAt) || now()).time;
        const base = item.payload.path ?? "";
        it = { ...it, payload: { ...p, path: pathWith(base, round === 0 ? ` ${when}` : ` ${when} ${round + 1}`) } };
        continue;
      }
      if (a.status === 404) return park(it, "rejected", "Your vault has no place for it there.");
      return park(it, "rejected", `Your vault refused it: ${messageOf(a, String(a.status))}.`);
    }
    return park(it, "rejected", "Another note keeps taking its name.");
  }

  /** A create's id was used up: it takes a fresh one, and what was queued after it on that record follows it. */
  async function moveRecord(item: OutboxItem, fresh: string) {
    const old = item.record;
    await put({ ...item, record: fresh, sentOnce: false });
    for (const i of store.all()) if (i.id !== item.id && i.vault.key === item.vault.key && i.record === old && i.state !== "done") await put({ ...i, record: fresh });
  }

  /** A new record beside `of` (an offline copy, a recovered note): the shell's own write, a fresh id; a name taken
   *  gets a number. */
  async function writeBeside(item: OutboxItem, hub: OutboxHub, as: "copy" | "rescue", path: string, body: string, fields: Record<string, unknown>): Promise<HubNote | true | null> {
    // its id kept on the item before it is sent: an answer lost is looked for next time, never made twice
    if (item.beside) {
      const was = await ask(item, hub, () => hub.get(item.beside!.id), true);
      if (was === true) return true;
      if (was.status >= 200 && was.status < 300) return noteOf(was) ?? item.beside;
    }
    const id = item.beside?.id ?? ulid(now());
    // (sent once from here: a later change is not folded into words that may have reached the vault already)
    await put({ ...item, beside: { id, path, as }, sentOnce: true });
    item = store.get(item.id) ?? item;
    for (let n = 1; n <= 5; n++) {
      const at = n === 1 ? path : pathWith(path, ` ${n}`);
      const a = await ask(item, hub, () => hub.create({ id, created_at: new Date(now()).toISOString(), path: at, content: body, ...(Object.keys(fields).length ? { metadata: fields } : {}) }), true);
      if (a === true) return true;
      if (a.status >= 200 && a.status < 300) return noteOf(a) ?? { id, path: at };
      if (a.status !== 409) return null;
    }
    return null;
  }

  async function sendChange(item: OutboxItem, hub: OutboxHub) {
    const p = item.payload;
    for (let round = 0; round < 4; round++) {
      const r = await ask(item, hub, () => hub.get(item.record), item.sentOnce);
      if (r === true) return;
      if (r.status === 404) return rescue(item, hub);
      const cur = r.status >= 200 && r.status < 300 ? noteOf(r) : null;
      if (!cur) return park(item, "rejected", `Your vault answered in a way this build can't read (${r.status}).`);
      const refused = deps.allowed?.(item, cur.path ?? null);
      if (refused) return park(item, "rejected", refused);
      const body = cur.content ?? "";
      // written on the device's own earlier change, landed already when this one was queued (chainOn passes the version
      // on only to those queued before it landed): checked against the body that change left
      let base = p.base;
      // (a create or change of the device's own that landed as written: not one resolved by the person or saved
      // elsewhere; and written on its last words, not on words a later folded change replaced)
      const prior = base ? store.all().find((i) => i.id !== item.id && i.state === "done" && (i.kind === "change" || i.kind === "create") && !i.copy && !i.rescued && i.vault.key === item.vault.key && i.record === item.record && lastMark(i) === base!.updatedAt) : undefined;
      if (base && prior?.payload.body !== undefined) base = { updatedAt: base.updatedAt, bodyRev: await deps.bodyRev(prior.payload.body) };
      const names = { ...(p.tags && !Array.isArray(p.tags) ? { tags: p.tags } : {}), ...(p.types && !Array.isArray(p.types) ? { types: p.types } : {}) };
      const typed = { ...(p.fields && Object.keys(p.fields).length ? { metadata: p.fields } : {}), ...names };
      const hasTyped = Object.keys(typed).length > 0;
      const wantsBody = p.body !== undefined;
      let send: PatchBody | null;
      if (wantsBody && body === p.body) send = hasTyped ? { ...typed, if_updated_at: cur.updatedAt ?? undefined } : null;
      // (no base: written on the device's own create, sent just before it: laid on the version that create made)
      else if (!base || cur.updatedAt === base.updatedAt) send = { ...(wantsBody ? { content: p.body } : {}), ...typed, if_updated_at: base ? base.updatedAt : cur.updatedAt ?? undefined, ...(wantsBody && base?.bodyRev ? { if_body_rev: base.bodyRev } : {}) };
      else if (!wantsBody) send = { ...typed, if_updated_at: cur.updatedAt ?? undefined };
      else {
        // moved since it was read: only its fields, or its body too?
        const rev = await deps.bodyRev(body);
        if (base.bodyRev && rev === base.bodyRev) send = { content: p.body, ...typed, if_updated_at: cur.updatedAt ?? undefined, ...(rev ? { if_body_rev: rev } : {}) };
        else {
          // landed before and changed again since: its body among the versions
          const hash = await deps.sha256(p.body!);
          // (only versions replaced since the one it was written against, by the hub's own clock: words the person
          // went back to aren't a landing)
          const since = Date.parse(p.base?.updatedAt ?? "") || Date.parse(item.madeAt) || 0;
          const versions = hash ? await hub.versions(item.record).catch(() => null) : null;
          if (hash && versions?.some((v) => v.hash === hash && (Number.isNaN(Date.parse(v.at)) || Date.parse(v.at) > since))) { landed.set(item.vault.key, now()); await chainOn(item, null); return finish(item, { result: { id: cur.id, path: cur.path ?? null }, last: "It had reached your vault already." }); }
          return conflictCopy(item, hub, cur);
        }
      }
      if (!send) { landed.set(item.vault.key, now()); await chainOn(item, cur); return finish(item, { result: { id: cur.id, path: cur.path ?? null } }); }
      const sending: OutboxItem = { ...item, state: "sending", sentOnce: true };
      await put(sending);
      item = sending;
      const a = await ask(item, hub, () => hub.patch(item.record, send), true);
      if (a === true) return;
      if (a.status >= 200 && a.status < 300) { landed.set(item.vault.key, now()); const n = noteOf(a); await chainOn(item, n); return finish(item, { result: { id: n?.id ?? cur.id, path: n?.path ?? cur.path ?? null } }); }
      if (a.status === 404) return rescue(item, hub);
      // 409: it moved between the read and the write: read again
      if (a.status !== 409) return park(item, "rejected", `Your vault refused it: ${messageOf(a, String(a.status))}.`);
    }
    return unreached(item, { status: 409, body: null }, true);
  }

  /** A change landed: the device's later changes to the record written on it (the device's copy showed it, stamped
   *  with when it was written: vault/kept/query.ts) are now written on the version it made, so the next is checked
   *  against that, not the version the first was written on (a false conflict with the person's own words). */
  async function chainOn(item: OutboxItem, made: HubNote | null) {
    const mark = lastMark(item);
    const rev = item.payload.body !== undefined ? await deps.bodyRev(item.payload.body) : undefined;
    for (const i of store.all()) {
      const b = i.payload.base;
      if (i.id === item.id || i.kind !== "change" || i.state === "done" || i.vault.key !== item.vault.key || i.record !== item.record || !b || b.updatedAt !== mark) continue;
      await put({ ...i, payload: { ...i.payload, base: { updatedAt: made?.updatedAt ?? b.updatedAt, bodyRev: rev !== undefined ? rev : b.bodyRev ?? null } } });
    }
  }

  async function conflictCopy(item: OutboxItem, hub: OutboxHub, cur: HubNote) {
    const at = local(now());
    const path = pathWith(cur.path ?? item.payload.path ?? "Notes/Offline copy", ` (offline copy ${at.day} ${at.time})`);
    const made = await writeBeside(item, hub, "copy", path, item.payload.body ?? "", { ...(item.payload.fields ?? {}), offline_copy_of: cur.id });
    if (made === true) return;
    if (!made) return park(item, "rejected", "It changed elsewhere while you were offline, and your version couldn't be saved beside it.");
    landed.set(item.vault.key, now());
    return park(item, "conflict", "It changed elsewhere while you were offline. Your version is saved beside it.", { copy: { id: made.id, path: made.path ?? path, of: cur.id } });
  }

  async function rescue(item: OutboxItem, hub: OutboxHub) {
    if (item.payload.body === undefined) return park(item, "rejected", "The note it changes isn't in your vault any more.");
    // a new note: only where what queued it may still add one
    const at = local(now());
    const path = item.beside?.as === "rescue" ? item.beside.path : pathWith(item.payload.path ?? "Notes/Recovered", ` (recovered ${at.day} ${at.time})`);
    const refused = deps.allowed?.({ ...item, kind: "create" }, path);
    if (refused) return park(item, "rejected", `The note it changes isn't in your vault any more. ${refused}`);
    const made = await writeBeside(item, hub, "rescue", path, item.payload.body, { ...(item.payload.fields ?? {}) });
    if (made === true) return;
    if (!made) return park(item, "rejected", "The note it changes isn't in your vault any more, and it couldn't be saved as a new one.");
    landed.set(item.vault.key, now());
    return finish(item, { rescued: { id: made.id, path: made.path ?? path }, result: { id: made.id, path: made.path ?? path }, last: "The note it changed was gone: saved as a new note." });
  }

  async function sendAttach(item: OutboxItem, hub: OutboxHub) {
    const refused = deps.allowed?.(item, item.payload.path ?? null);
    if (refused) return park(item, "rejected", refused);
    let it = item;
    /** One of its files, changed (on disk before the next step: an answer that never comes is then looked for first). */
    const mark = async (k: number, change: { uploaded?: string[]; done?: true }) => {
      it = { ...it, blobs: (it.blobs ?? []).map((x, j) => (j === k ? { ...x, ...change } : x)) as OutboxItem["blobs"] };
      await put(it);
    };
    const blobs = it.blobs ?? [];
    for (let k = 0; k < blobs.length; k++) {
      const b = blobs[k];
      // on the record already, on an earlier try
      if (b.done) continue;
      if (!("key" in b)) {
        if (!hub.attachRecording) return park(it, "rejected", "This build can't send a recording from here yet.");
        it = { ...it, state: "sending", sentOnce: true };
        await put(it);
        const a = await ask(it, hub, () => hub.attachRecording!(it.record, b, it), true);
        if (a === true) return;
        if (a.status === 410) return park(it, "rejected", "The recording it was to send isn't on this device any more.");
        if (a.status === 404) return park(it, "rejected", "The note it goes on isn't in your vault any more.");
        if (a.status < 200 || a.status >= 300) return park(it, "rejected", `Your vault refused it: ${messageOf(a, String(a.status))}.`);
        await mark(k, { done: true });
        continue;
      }
      // uploaded on a try whose answer never came: it may be on the record already. Asked as any call is (no answer,
      // or the hub's trouble: it waits, so it is never put there again unasked); a hub that has no list of a
      // record's files to give is the only one it goes to again unasked (and the attach says if the note is gone)
      if (it.sentOnce && b.uploaded?.length && hub.attachments) {
        const l = await ask(it, hub, () => hub.attachments!(it.record), true);
        if (l === true) return;
        if (l.status >= 200 && l.status < 300 && Array.isArray(l.body) && l.body.some((x) => plain(x) && b.uploaded!.includes(String(x.path)))) { await mark(k, { done: true }); continue; }
      }
      const bytes = await store.backend.blobGet(it.id, b.key).catch(() => null);
      if (!bytes) return park(it, "rejected", "The file it was to send isn't on this device any more.");
      it = { ...it, state: "sending", sentOnce: true };
      await put(it);
      const meta: AttachMeta | undefined = (b.name !== undefined || b.width !== undefined || b.height !== undefined || b.seconds !== undefined || b.diarize !== undefined)
        ? {
            ...(b.name !== undefined ? { name: b.name } : {}),
            ...(b.width !== undefined ? { width: b.width } : {}),
            ...(b.height !== undefined ? { height: b.height } : {}),
            ...(b.seconds !== undefined ? { seconds: b.seconds } : {}),
            ...(b.diarize !== undefined ? { diarize: b.diarize } : {}),
          }
        : undefined;
      // (every path it went to: an earlier try's link may land late)
      const pathsNow = () => { const x = it.blobs?.[k]; return x && "key" in x ? x.uploaded ?? [] : []; };
      // (in the vault's storage already, not on the record: put there as it is, the bytes not sent again)
      const send = () => hub.attach(it.record, bytes, b.type, b.transcribe === true, b.diarize, meta, (path) => mark(k, { uploaded: [...pathsNow(), path] }), pathsNow().at(-1));
      // (the item read after the send: its file's storage path is on it by then)
      const sent = await send();
      const a = await common(it, hub, sent, true, send);
      if (a === true) return;
      if (a.status === 404) return park(it, "rejected", "The note it goes on isn't in your vault any more.");
      if (a.status < 200 || a.status >= 300) return park(it, "rejected", `Your vault refused it: ${messageOf(a, String(a.status))}.`);
      await mark(k, { done: true });
    }
    landed.set(it.vault.key, now());
    return finish(it, { result: { id: it.record, path: it.payload.path ?? null } });
  }

  async function sendOne(item: OutboxItem) {
    turning.add(item.vault.key);
    try { await sendTurn(item); } finally { turning.delete(item.vault.key); }
  }
  async function sendTurn(item: OutboxItem) {
    const hub = deps.hubFor(item);
    if (!hub) return needsSignIn(item, "Sign in to this vault again to send it.");
    if (item.kind === "create") return sendCreate(item, hub);
    if (item.kind === "change") return sendChange(item, hub);
    if (item.kind === "attach") return sendAttach(item, hub);
    return park(item, "rejected", "This build can't send this kind of item.");
  }

  /** A vault's waiting items that may go once their waits are over. Held: one that waits on an item not done (named in
   *  its `after`, or an earlier one on the same record); parked ones hold only what waits on them; a vault waiting for
   *  its sign-in holds all. */
  function free(key: string): OutboxItem[] {
    const list = store.all().filter((i) => i.vault.key === key);
    if (list.some(holdsVault)) return [];
    const open = new Set(list.filter((i) => i.state !== "done" && i.state !== "conflict").map((i) => i.id));
    return list.filter((i, k) => i.state === "waiting" && !i.after?.some((a) => open.has(a)) && !list.slice(0, k).some((e) => open.has(e.id) && e.record === i.record));
  }
  /** The next item of one vault that may go now, or null. */
  function next(key: string): OutboxItem | null {
    const lane = lanes.get(key);
    if (lane && lane.until > now()) return null;
    // (one that found the hub down goes after those that didn't: one item the hub alone refuses can't hold the rest)
    const ready = free(key).filter((i) => (i.nextAttemptAt ?? 0) <= now());
    return ready.find((i) => !down.has(i.id)) ?? ready[0] ?? null;
  }

  async function lane(key: string) {
    for (let n = 0; n < 1000 && !stopped; n++) {
      const i = next(key);
      if (!i) return;
      await sendOne(i);
      // the turn's own answer may have changed the vault's lane (it waits now): the next call says so
    }
  }

  /** Asked between passes (Send now, a sign-in renewed): done at the start of the next, while it holds the send. */
  const sendNowFor = new Set<string | null>();
  const resumed = new Map<string, string | null>();
  async function pass() {
    await store.reload();
    for (const id of [...down.keys()]) if (!store.get(id)) down.delete(id);
    for (const [key, account] of [...resumed]) {
      resumed.delete(key);
      for (const i of store.all()) if (i.vault.key === key && i.state === "needs-sign-in" && (i.vault.account === null || account === null || i.vault.account === account)) await put({ ...i, state: "waiting", refused: undefined, last: undefined, nextAttemptAt: undefined });
    }
    if (sendNowFor.size) {
      const all = sendNowFor.has(null), keys = new Set(sendNowFor);
      sendNowFor.clear();
      for (const i of store.all()) if (i.state === "waiting" && i.nextAttemptAt && (all || keys.has(i.vault.key))) await put({ ...i, nextAttemptAt: undefined });
    }
    // what was being sent when the app stopped (or the tab that held the send closed) goes again, looked for first
    for (const i of store.all()) if (i.state === "sending") await put({ ...i, state: "waiting", sentOnce: true });
    const { keep, gone } = fold(store.all());
    for (const k of keep) await put(k);
    for (const [id, into] of gone) {
      for (const i of store.all()) if (i.after?.includes(id)) await put({ ...i, after: [...new Set(i.after.map((a) => (a === id ? into : a)))] });
      await store.drop(id);
      down.delete(id);
    }
    // a vault waiting for its sign-in: what was queued for it since waits with the rest
    for (const i of store.all()) {
      if (i.state !== "waiting") continue;
      const held = store.all().find((x) => x.vault.key === i.vault.key && holdsVault(x));
      if (held) await put({ ...i, state: "needs-sign-in", last: held.last });
    }
    const keys = [...new Set(store.all().filter((i) => i.state === "waiting").map((i) => i.vault.key))];
    // a lane that broke (the disk refused a write) tries again after a while, not only on the next event
    await Promise.all(keys.map((k) => lane(k).catch(() => { broke = true; })));
  }
  let broke = false;

  /** The next wake for a backoff: the soonest of the vaults' and the items' waits. */
  function arm() {
    if (timer !== null) { clearTimer(timer); timer = null; }
    if (stopped) return;
    const t = now();
    // only what could go once its wait is over: an item held by another (parked, or waiting for sign-in) wakes nothing
    const keys = [...new Set(store.all().map((i) => i.vault.key))];
    const waits = keys.flatMap((k) => free(k).map((i) => Math.max(i.nextAttemptAt ?? 0, lanes.get(k)?.until ?? 0))).filter((w) => w > t);
    if (broke) { broke = false; waits.push(t + BROKE_WAIT); }
    if (!waits.length) return;
    const soonest = Math.min(...waits);
    timer = setTimer(() => { timer = null; kick(); }, Math.max(0, soonest - t));
  }

  /** Send what may go now. One pass at a time; asked during one, another follows it. */
  function kick(): Promise<void> {
    if (stopped) return Promise.resolve();
    if (running) { again = true; return running; }
    running = (async () => {
      try {
        do {
          again = false;
          const run = () => pass();
          await store.backend.exclusive(run);
        } while (again && !stopped);
      } catch { broke = true; /* the store couldn't be read or written: tried again after a while */ } finally { running = null; arm(); }
    })();
    return running;
  }

  return {
    kick,
    /** The person's Send now (or the vault reached again): every wait is over. */
    sendNow(key?: string): Promise<void> {
      for (const k of [...lanes.keys()]) if (!key || k === key) lanes.delete(k);
      sendNowFor.add(key ?? null);
      return kick();
    },
    /** A vault's sign-in renewed (or the person's Try again): what waited for it, or was refused under it, goes again
     *  (same account). */
    signedIn(key: string, account: string | null): Promise<void> {
      lanes.delete(key);
      resumed.set(key, account);
      return kick();
    },
    /** A vault answered something: if it was waiting as a whole, it waits no more. */
    reached(key: string) { if (turning.has(key)) return; heard.set(key, (heard.get(key) ?? 0) + 1); if (lanes.has(key)) { lanes.delete(key); void kick(); } },
    stop() { stopped = true; if (timer !== null) clearTimer(timer); timer = null; },
    /** Tests: wait for the pass going now. */
    settled: async () => { while (running) await running; },
  };
}
export type Flusher = ReturnType<typeof createFlusher>;
