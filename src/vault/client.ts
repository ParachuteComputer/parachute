// One VaultClient per vault record, with the token refreshed when the vault says it expired.
import { toNotesSearchParams, VaultClient } from "@openparachute/surface-client";
import { refresh, revoke } from "./oauth";
import { bodyRevFetch } from "./bodyRev";
import { recordsFetch } from "./records";
import { findVault, savedNow, sendTo, originOf, subscribeVaults, updateVault, vaultUrlOf, type VaultRecord } from "./store";
import { limitedFetch } from "./limited";
import { whoseOf } from "./whose";
import { canWrite, needWrite } from "./writeAsk";
import { dropKept, keptFetch, writeThrough } from "./readCache";
import { handleVaultAuthRefused } from "./kept/lifecycle";
import { forgetWriters } from "./writersKept";
import { hiddenTypesNow, noteOwn, queryTo34, rowFrom34, shapeMoved, shapeNow } from "./shape";
import { marksUnreadable } from "./unreadable";

/** The fetch for a vault's hub: someone else's is read up to a limit (limited.ts), the person's own as before. Judged per
 *  call, so a change of whose it is applies at once. */
const fetchFor = (rec: Pick<VaultRecord, "issuer" | "vault">): typeof fetch => {
  const limited = limitedFetch();
  return (input, init) => {
    const next: RequestInit = { ...init, redirect: init?.redirect ?? "error" };
    return whoseOf(rec) === "mine" ? fetch(input, next) : limited(input, next);
  };
};

const clients = new Map<string, { at: string; client: VaultClient }>();
/** One refresh at a time per vault: the hub rotates refresh tokens, so two at once could store a spent one. */
const refreshing = new Map<string, Promise<string | null>>();

/** A refresh the hub answered no to: a 4xx, but not 429 (too many asks is not a no). */
export const refusedRefresh = (e: unknown) => e instanceof Error && /^refresh failed \(4(?!29)\d\d\)$/.test(e.message);

/** Whether a refused refresh says the account or vault was permanently deleted (HTTP 410 `vault_deleted`, or OAuth
 *  token error `account_deleted`). Plain auth errors (`invalid_grant`, expired, revoked) and network errors return null. */
export function deletedReasonOf(e: unknown): "account_deleted" | "vault_deleted" | null {
  if (!e || typeof e !== "object") return null;
  const status = typeof (e as { status?: unknown }).status === "number" ? (e as { status: number }).status : undefined;
  const code = typeof (e as { code?: unknown }).code === "string" ? (e as { code: string }).code : undefined;
  if (code === "account_deleted" && (refusedRefresh(e) || status === 400 || status === 401 || status === 403 || status === 410)) {
    return "account_deleted";
  }
  if (status === 410 && code === "vault_deleted") {
    return "vault_deleted";
  }
  return null;
}

/** How the last refresh of each vault's sign-in ended, when it failed: the hub said no, or it didn't answer. */
const refreshFailed = new Map<string, "refused" | "unreachable">();

export function refreshOnce(key: string, fetchImpl?: typeof fetch): Promise<string | null> {
  const running = refreshing.get(key);
  if (running) return running;
  const p = (async () => {
    const cur = findVault(key);
    // the device's key store no longer has this sign-in (store.ts): only signing in again helps, as after a refusal
    if (cur && !cur.accessToken) { refreshFailed.set(key, "refused"); return null; }
    // no refresh token: the app can't ask, so it can't say the hub refused
    if (!cur?.refreshToken) { refreshFailed.set(key, "unreachable"); return null; }
    try {
      const t = await refresh(cur.tokenEndpoint, cur.clientId, cur.refreshToken, fetchImpl ?? fetchFor(cur), originOf(cur.issuer));
      // the sign-in was replaced while the hub answered (the person gave write back, or was given it: signInFlow.ts
      // keep): what came back belongs to the one that is gone. It is ended at the hub, never laid over the record:
      // a record that says "reads" must not hold a token that writes.
      const now = findVault(key);
      if (now?.refreshToken !== cur.refreshToken) {
        if (t.refresh_token) void revoke({ ...cur, refreshToken: t.refresh_token }, fetchImpl ?? fetchFor(cur));
        refreshFailed.delete(key);
        return now?.accessToken ?? null;
      }
      updateVault(cur.key, { accessToken: t.access_token, refreshToken: t.refresh_token ?? cur.refreshToken, expiresAt: t.expires_in ? Date.now() + t.expires_in * 1000 : undefined });
      refreshFailed.delete(key);
      return t.access_token;
    } catch (e) {
      // the same, the other way round: the old sign-in was ended at the hub before this refresh of it got there. The
      // hub's no is for the one that is gone, not for the sign-in the record holds now.
      const now = findVault(key);
      if (now && now.refreshToken !== cur.refreshToken) { refreshFailed.delete(key); return now.accessToken; }
      // a hub reporting permanent account or vault deletion wipes local device state even for an owned vault
      const deleted = deletedReasonOf(e);
      if (deleted) {
        refreshFailed.set(key, "refused");
        void handleVaultAuthRefused(key, { deleted }).catch(() => {});
        return null;
      }
      // the hub answering no (a 4xx to the refresh) is a refusal; anything else (no answer, its own trouble) is not
      // (a 408 is the hub's timeout: no answer to the sign-in, not a no)
      const refused = refusedRefresh(e) && !/\(408\)/.test((e as Error).message);
      refreshFailed.set(key, refused ? "refused" : "unreachable");
      // what is kept offline is locked (own vault) or wiped (someone else's) only on the hub's no, not a timeout's
      if (refused) void handleVaultAuthRefused(key).catch(() => {});
      return null;
    }
  })().finally(() => refreshing.delete(key));
  refreshing.set(key, p);
  return p;
}

/** A request refused because it set off with a token that has since been replaced (a refresh for the vault's other
 *  requests finished while it was on its way) is sent once more with the current token, before anyone sees the
 *  refusal. Only a refusal of the current token sets off a refresh: on core 0.9 each refresh retires the token before
 *  it, so refreshing for such a straggler would take the fresh token away from every other request. A refusal the
 *  browser can't read (0.9 sends a refused token no CORS headers) counts the same. */
export function withCurrentToken(key: string, f: typeof fetch): typeof fetch {
  return async (input, init) => {
    const was = findVault(key), url = input instanceof Request ? input.url : String(input);
    // (a caller may hold the record of a vault signed out of since, whose key another hub's vault has now)
    if (was && sendTo(was, url) === null) throw new Error(`${was.vault}'s address changed. Try again.`);
    const headers = new Headers(input instanceof Request ? input.headers : undefined);
    new Headers(init?.headers).forEach((v, k) => headers.set(k, v));
    const sent = /^Bearer (.+)$/i.exec(headers.get("Authorization") ?? "")?.[1];
    // a body that can be sent only once (a stream) isn't sent again
    const resendable = !(init?.body instanceof ReadableStream) && !(input instanceof Request && input.bodyUsed);
    /** The same request with the current token, if a newer one is stored (waiting for a refresh already on its way), sent
     *  where the vault is now: its door may have withdrawn the address the first one went to. */
    const again = async (): Promise<Response | null> => {
      await refreshing.get(key)?.catch(() => null);
      const now = was && savedNow(was)?.accessToken, at = was && sendTo(was, url);
      if (!sent || !now || !at || now === sent || !resendable) return null;
      headers.set("Authorization", `Bearer ${now}`);
      try { return await f(input instanceof Request ? new Request(new Request(at, input), { headers }) : at, { ...init, headers }); } catch { return null; }
    };
    // a fetch that threw may have reached the hub (a write saved, then the line dropped): only a read goes again then;
    // and a request the caller stopped stays stopped
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    let res: Response;
    try { res = await f(input, init); } catch (e) {
      const r = (method === "GET" || method === "HEAD") && (e as { name?: string } | null)?.name !== "AbortError" ? await again() : null;
      if (r) return r;
      throw e;
    }
    if (res.status !== 401 && res.status !== 403) return res;
    const r = await again();
    if (!r) return res;
    void res.body?.cancel().catch(() => {});
    return r;
  };
}

/** A change (anything but a read) to a vault this device holds only read of is refused before it is sent, and the
 *  person is asked (vault/reach.ts): the hub would refuse it, and the ask is theirs to make. */
export function writesNeedWrite(key: string, f: typeof fetch): typeof fetch {
  return (input, init) => {
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    if (method !== "GET" && method !== "HEAD" && !canWrite(key)) needWrite(key);
    return f(input, init);
  };
}

/** A change through any of the app's clients for a vault: what is read after it comes from the hub (readCache.ts). */
const marksWritten = (key: string, f: typeof fetch): typeof fetch => async (input, init) => {
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  if (method === "GET" || method === "HEAD") return f(input, init);
  // a read answered while it was on its way isn't trusted once it has landed; one that reached no one changes nothing
  return writeThrough(key, () => f(input, init), input, method);
};
const goneError = (rec: Pick<VaultRecord, "vault">) => new Error(`${rec.vault} isn't on this device any more.`);
/** A client held past a change of its vault's address (a public name its door withdrew: parachute.ts dropWithdrawn) goes
 *  on where the vault is now, worked out as each request is sent (store.ts sendTo); one whose vault was signed out of
 *  sends nothing. */
const whereItIs = (rec: VaultRecord, f: typeof fetch): typeof fetch => async (input, init) => {
  const url = input instanceof Request ? input.url : String(input), at = sendTo(rec, url);
  if (at === null) throw goneError(rec);
  return f(at === url ? input : input instanceof Request ? new Request(at, input) : at, init);
};
// notes calls go through the hub's record door when it has one (records.ts)
// and a record-door answer with a whole body carries its body_rev, for the next save's if_body_rev (bodyRev.ts)
const chainFor = (rec: VaultRecord): typeof fetch => marksUnreadable(rec.key, tellsAnswered(rec.key, marksWritten(rec.key, writesNeedWrite(rec.key, recordsFetch(bodyRevFetch(whereItIs(rec, withCurrentToken(rec.key, fetchFor(rec)))))))));

/** Who hears that a vault's hub answered (the outbox's sender, vault/outbox: a vault reached again sends what waits). */
const answeredListeners = new Set<(key: string) => void>();
export const onHubAnswered = (f: (key: string) => void): (() => void) => { answeredListeners.add(f); return () => { answeredListeners.delete(f); }; };
const tellsAnswered = (key: string, f: typeof fetch): typeof fetch => async (input, init) => {
  const res = await f(input, init);
  if (res.status < 500 && res.status !== 401 && res.status !== 408 && res.status !== 429) for (const l of [...answeredListeners]) { try { l(key); } catch { /* its own trouble */ } }
  return res;
};
/** The fetch every client of this vault sends on (the record door, a body's revision, the current token, the read
 *  copies told of a write): for a caller that reads the hub's answers itself (vault/outbox/hub.ts). */
export const hubFetchFor = (rec: VaultRecord): typeof fetch => chainFor(rec);
const makeClient = (rec: VaultRecord, fetchImpl: typeof fetch) => followsMove(rec, shapedLive(new VaultClient({
  vaultUrl: vaultUrlOf(rec),
  tokenProvider: () => savedNow(rec)?.accessToken ?? "",
  onAuthError: async () => (savedNow(rec) ? refreshOnce(rec.key) : null),
  fetchImpl,
}), vaultUrlOf(rec)));

/** What a client sends past its fetch keeps to the same rule: an upload (an XMLHttpRequest) and a live query (a WebSocket)
 *  go where the vault is now (that same vault: a key may name another by then). */
function followsMove(rec: VaultRecord, c: VaultClient): VaultClient {
  const live = c.subscribe.bind(c), upload = c.uploadStorageFile.bind(c);
  const moved = () => {
    const now = savedNow(rec);
    if (!now || vaultUrlOf(now) === vaultUrlOf(rec)) return null;
    shapeMoved(`${vaultUrlOf(rec)}/api`, `${vaultUrlOf(now)}/api`);
    return clientFor(now);
  };
  c.uploadStorageFile = (async (...asked) => {
    if (!savedNow(rec)) throw goneError(rec);
    const there = moved();
    if (there) return there.uploadStorageFile(...asked);
    // (an upload goes with the token the client last read, which a new client hasn't yet)
    await (c as unknown as { resolveToken(): Promise<string> }).resolveToken();
    return upload(...asked);
  }) as VaultClient["uploadStorageFile"];
  // it ends for good at sign-out: an applet's access to the vault went with it, and the next sign-in may be another's
  c.subscribe = ((...asked) => {
    if (!savedNow(rec)) return () => {};
    const there = moved();
    if (there) return there.subscribe(...asked);
    let stop = live(...asked), left = false;
    const unhear = subscribeVaults(() => {
      const now = moved();
      if (!now && savedNow(rec)) return;
      unhear();
      stop();
      stop = () => {};
      // (the store is telling everyone: one query that can't start again stops no one else)
      if (now && !left) try { stop = now.subscribe(...asked); } catch { /* none, then */ }
    });
    return () => { left = true; unhear(); stop(); };
  }) as VaultClient["subscribe"];
  return c;
}

/** A live query (`subscribe`, a WebSocket the record door's fetch never sees) on a schema-34 vault: asked and answered
 *  as records.ts asks and answers a notes call there (shape.ts), so a watched theme or applet reads the same. Any other
 *  vault's is as it was. The shape is the one this session already found (a live query follows a read). */
export function shapedLive(c: VaultClient, vaultUrl: string): VaultClient {
  const live = c.subscribe.bind(c);
  let vaultApi: string;
  try { const u = new URL(`${vaultUrl.replace(/\/+$/, "")}/api/notes`); vaultApi = `${u.origin}${u.pathname.replace(/\/notes$/, "")}`; } catch { return c; }
  c.subscribe = ((query: Parameters<VaultClient["subscribe"]>[0], handlers: Parameters<VaultClient["subscribe"]>[1], opts?: Parameters<VaultClient["subscribe"]>[2]) => {
    // what it hands back is read here too: a later change to one of Parachute's own records waits on the engine's answer
    if (shapeNow(vaultApi) !== "v34") return live(query, {
      ...handlers,
      ...(handlers.onSnapshot ? { onSnapshot: (ns: unknown[]) => { noteOwn(vaultApi, ns); handlers.onSnapshot!(ns as never); } } : {}),
      ...(handlers.onUpsert ? { onUpsert: (n: unknown) => { noteOwn(vaultApi, n); handlers.onUpsert!(n as never); } } : {}),
    } as typeof handlers, opts);
    const row = (n: unknown) => (noteOwn(vaultApi, n), n && typeof n === "object" && !Array.isArray(n) ? rowFrom34(n as Record<string, unknown>, vaultApi) : n) as never;
    return live(queryTo34(toNotesSearchParams(query), true, hiddenTypesNow(vaultApi)), {
      ...handlers,
      ...(handlers.onSnapshot ? { onSnapshot: (ns: unknown[]) => handlers.onSnapshot!((ns ?? []).map(row)) } : {}),
      ...(handlers.onUpsert ? { onUpsert: (n: unknown) => handlers.onUpsert!(row(n)) } : {}),
    } as typeof handlers, opts);
  }) as VaultClient["subscribe"];
  return c;
}

export function clientFor(rec: VaultRecord): VaultClient {
  const hit = clients.get(rec.key);
  const at = `${rec.issuer} ${rec.vault} ${rec.url ?? ""}`;
  if (hit && hit.at === at) return hit.client;
  // another sign-in for this vault: nothing kept of the last one names its writers
  if (hit) forgetWriters(rec.key);
  const client = makeClient(rec, chainFor(rec));
  clients.set(rec.key, { at, client });
  return client;
}

const keptClients = new Map<string, { at: string; client: VaultClient }>();
/**
 * The same vault's client, for reads that may be answered from the copy kept of them at once while the hub is asked
 * behind it (readCache.ts): what a screen draws first. Whoever reads through it listens to `onFresh` and reads again
 * when the hub's answer differs; a write through it goes as through clientFor.
 */
export function keptClientFor(rec: VaultRecord): VaultClient {
  const hit = keptClients.get(rec.key);
  const at = `${rec.issuer} ${rec.vault} ${rec.url ?? ""}`;
  if (hit && hit.at === at) return hit.client;
  const client = makeClient(rec, keptFetchFor(rec));
  keptClients.set(rec.key, { at, client });
  return client;
}
const keptFetchFor = (rec: VaultRecord) => keptFetch(rec.key, originOf(rec.issuer), chainFor(rec), () => signInState(rec.key));

/** A kept client of its own that notes each read made through it (its path and query, as `onFresh` names them): for an
 *  applet's frame, told only of the reads it made. `kept`: told when a read was answered from a copy (T-679: the frame
 *  hears how old what it shows is, while the hub can't be reached). */
export function keptReaderFor(rec: VaultRecord, kept?: () => void): { client: VaultClient; reads: Set<string> } {
  const reads = new Set<string>(), f = keptFetchFor(rec);
  const client = makeClient(rec, async (input, init) => {
    try { const u = new URL(input instanceof Request ? input.url : String(input)); if ((init?.method ?? "GET").toUpperCase() === "GET" && reads.size < 1000) reads.add(`${u.pathname}${u.search}`); } catch { /* not a URL */ }
    const res = await f(input, init);
    if (kept && res.headers.has("x-parachute-kept")) { try { kept(); } catch { /* the listener's trouble is its own */ } }
    return res;
  });
  return { client, reads };
}

/** Drop in-memory clients and writer caches for a vault (read-cache has its own awaited forgetter). */
export const dropClientMemory = (key: string) => { clients.delete(key); keptClients.delete(key); refreshFailed.delete(key); forgetWriters(key); };

/** Sign-out: the vault's clients, and what was kept of its reads. */
export const dropClient = (key: string) => { dropClientMemory(key); void dropKept(key).catch(() => {}); };

/**
 * Is this vault's sign-in still good, when a call to its hub failed with no answer the app could read? A hub may refuse a
 * token without the headers a browser needs to see the refusal (core 0.9 does, for a revoked token), so a failure that
 * looks like the network is checked by refreshing the sign-in: the hub answering no is a refused sign-in; no answer at
 * all is a hub out of reach; a fresh token means it was neither (try again).
 */
/** What the last refresh of this vault's sign-in said, if it failed: refused by the hub, or no answer; null if it didn't
 *  fail (or none ran). Asks nothing. */
export const lastRefreshFailure = (key: string): "refused" | "unreachable" | null => refreshFailed.get(key) ?? null;

export async function signInState(key: string): Promise<"alive" | "refused" | "unreachable"> {
  const t = await refreshOnce(key);
  return t ? "alive" : refreshFailed.get(key) ?? "unreachable";
}

/** A note's kept versions, newest first, as the hub lists them (`/versions`): each the content before a write (its
 *  sha-256) and who made that write, when. null where it keeps none or can't say (an older hub, history off). */
export async function versionsOf(rec: VaultRecord, id: string, limit = 50): Promise<{ content_hash: string | null; actor: string | null; via: string | null; superseded_at: string; version_ix: number | null }[] | null> {
  // the client's own request: the vault's address, its token and a refresh on a 401, as every other call
  const c = clientFor(rec) as unknown as { request<T>(path: string, init?: RequestInit): Promise<T> };
  try {
    const r = await c.request<{ versions?: unknown }>(`/api/notes/${encodeURIComponent(id)}/versions?limit=${limit}`);
    if (!r || !Array.isArray(r.versions)) return null;
    const str = (x: unknown) => (typeof x === "string" ? x : null);
    return r.versions.flatMap((v) => {
      const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
      const at = str(o.superseded_at);
      return at ? [{ content_hash: str(o.content_hash), actor: str(o.actor), via: str(o.via), superseded_at: at, version_ix: typeof o.version_ix === "number" ? o.version_ix : null }] : [];
    });
  } catch { return null; }
}
