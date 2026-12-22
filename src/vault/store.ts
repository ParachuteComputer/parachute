// The vaults this device holds, one record per sign-in, kept in this app's own storage under `parachute.vaults.v1`.
// A record carries its hub (the OAuth issuer), the vault's name on it, and the token the hub gave this app.
// `key` is what routes use (`/v/<key>/…`): the vault's name, or name@host when two hubs hold vaults of the same name.
//
// In the app on a device the tokens aren't in that storage: they are in the device's key store (src-tauri/src/
// vault_tokens.rs), read once at the start (openTokens) and held in memory here, so `listVaults` stays a plain read. A
// browser has no key store: there each record keeps its tokens, as before.
//   moving     a record that still holds its tokens (from an earlier version) keeps them until the key store has read
//              them back; only then do they leave this storage
//   no store   a key store that refuses (a Linux desktop with no keyring) leaves them in the record, tried again at the
//              next start: nobody is signed out for it
//   not read   a record whose tokens couldn't be read yet has an empty `accessToken`: its calls wait for them
//              (tokensRead, client.ts)
import { registerVaultForgetter } from "./forget";

export type VaultRecord = {
  key: string;
  issuer: string;
  vault: string;
  tokenEndpoint: string;
  revocationEndpoint?: string;
  clientId: string;
  accessToken: string;
  refreshToken?: string;
  /** ms since the epoch */
  expiresAt?: number;
  scope: string;
  addedAt: string;
  /** the vault's API root, when it isn't `<issuer>/vault/<name>` (Parachute Cloud's vaults live on another host) */
  url?: string;
  /** "cloud": the hub is a Parachute Cloud door (its descriptor's `door`): Cloud itself, or your own Parachute on your
   *  own Cloudflare (parachute-cloud deploy/personal), which runs the same workers */
  door?: "cloud";
  /** the device's key store holds tokens for this record (maybe older ones, when the record has its own too) */
  inKeyStore?: boolean;
};

export const VAULTS_KEY = "parachute.vaults.v1";
type StorageLike = Pick<Storage, "getItem" | "setItem"> & Partial<Pick<Storage, "removeItem">>;

const listeners = new Set<() => void>();
let cache: { raw: string | null; list: VaultRecord[] } | null = null;

const storage = (): StorageLike | null => (typeof localStorage === "undefined" ? null : localStorage);

function valid(r: unknown): r is VaultRecord {
  if (!r || typeof r !== "object") return false;
  const v = r as Record<string, unknown>;
  return ["key", "issuer", "vault", "tokenEndpoint", "clientId"].every((k) => typeof v[k] === "string" && v[k]) && typeof v.scope === "string"
    && (v.accessToken ? typeof v.accessToken === "string" : onDevice());
}

// ── The tokens in the device's key store (the app on a device only) ──

type Tokens = Pick<VaultRecord, "accessToken" | "refreshToken">;
const onDevice = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
/** One sign-in's name in the key store: never the record's `key`, which another hub's vault may have after a sign-out. */
const slotOf = (r: Pick<VaultRecord, "issuer" | "vault">) => `${originOf(r.issuer)} ${r.vault}`;
async function native<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

/** The newest tokens of each record that keeps none in this storage. */
const held = new Map<string, Tokens>();
/** Records whose tokens stay in this storage: not moved yet, or refused by the key store. */
const plain = new Set<string>();
/** Tokens on their way to the key store. */
const unsaved = new Map<string, Tokens>();
/** Vaults being signed out of: a refresh that lands meanwhile isn't kept again. */
const leaving = new Set<string>();
/** The key store refused a write this run: tokens stay in this storage until the next start (each try may put a
 *  keyring's prompt before the person). */
let refusing = false;
/** The key store answered this run: a record still without tokens has none there. */
let opened = false;
let opening: Promise<void> | null = null;
let failedAt = -Infinity;
/** A read that failed is tried again by a call that needs it, at most this often (a locked keyring asks each time). */
const AGAIN_MS = 60_000;
/** The key store's writes, one after another. */
let writing: Promise<void> = Promise.resolve();

/** A record as this storage keeps it. */
function stored(r: VaultRecord): Partial<VaultRecord> {
  if (!onDevice() || plain.has(slotOf(r))) return r;
  const { accessToken: _a, refreshToken: _r, ...rest } = r;
  return rest;
}

/** Hand these records' tokens to the key store. */
function keep(...recs: VaultRecord[]) {
  if (!onDevice()) return;
  for (const r of recs) {
    const slot = slotOf(r), t: Tokens = { accessToken: r.accessToken, ...(r.refreshToken ? { refreshToken: r.refreshToken } : {}) };
    held.set(slot, t);
    if (leaving.has(slot)) continue;
    if (refusing) plain.add(slot);
    else unsaved.set(slot, t);
  }
  if (unsaved.size) writing = writing.then(flush);
}

async function flush() {
  if (!unsaved.size) return;
  const batch = new Map(unsaved);
  unsaved.clear();
  const ok = !refusing && await native("vault_tokens_put", { tokens: Object.fromEntries(batch) }).then(() => true, (e: unknown) => {
    console.warn("the key store didn't take the sign-ins; they stay in the app's own storage", e);
    return false;
  });
  if (!ok) refusing = true;
  const list = listVaults();
  // (newer tokens that came meanwhile are the next write's; after a refusal there is none, so they stay here too)
  const settled = (slot: string) => batch.has(slot) && held.get(slot) === batch.get(slot);
  for (const slot of batch.keys()) if (!ok) plain.add(slot); else if (settled(slot)) plain.delete(slot);
  persist(list.map((r) => (ok && batch.has(slotOf(r)) ? { ...r, inKeyStore: true } : r)));
}

/** Read the key store's tokens for the records that have none here. A failure leaves them waiting. */
function readTokens(): Promise<void> {
  if (opening) return opening;
  const waiting = onDevice() && !opened ? listVaults().filter((r) => !r.accessToken) : [];
  if (!waiting.length || Date.now() - failedAt < AGAIN_MS) return Promise.resolve();
  opening = native<Record<string, Tokens> | null>("vault_tokens_get").then((kept) => {
    for (const r of waiting) { const t = kept?.[slotOf(r)]; if (t && !held.has(slotOf(r))) held.set(slotOf(r), t); }
    opened = true;
    touchVaults();
  }, (e: unknown) => {
    failedAt = Date.now();
    console.warn("the key store couldn't be read; the sign-ins wait for it", e);
  }).finally(() => { opening = null; });
  return opening;
}

/** At the start (main.tsx), before anything asks a vault: the sign-ins' tokens from the key store. What an earlier
 *  version left in this storage moves there behind it. */
export async function openTokens(): Promise<void> {
  if (!onDevice()) return;
  const here = listVaults().filter((r) => r.accessToken);
  await readTokens();
  // a store that couldn't be read just now isn't written to either
  if (failedAt === -Infinity) keep(...here.map((r) => findVault(r.key) ?? r).filter((r) => plain.has(slotOf(r))));
}

/** This vault's tokens, once the key store was asked for them: null when there is nothing to wait for (or nothing came). */
export async function tokensRead(key: string): Promise<string | null> {
  const r = findVault(key);
  if (!r || r.accessToken) return null;
  await readTokens();
  return findVault(key)?.accessToken || null;
}

/** The key store answered and has nothing for this record (its entry was damaged or removed): only signing in again helps. */
export const tokensGone = (r: VaultRecord) => opened && !r.accessToken;

/** Every token handed over so far is in the key store, or back in this storage: before the page goes elsewhere. */
export const tokensKept = (): Promise<void> => writing;

/** Tests: as a new start of the app. */
export function _restartTokensForTest() {
  held.clear(); plain.clear(); unsaved.clear(); leaving.clear();
  refusing = opened = false; opening = null; failedAt = -Infinity; writing = Promise.resolve(); cache = null;
}

registerVaultForgetter("sign-in-tokens", (scope) => {
  if (!onDevice() || !scope.origin) return;
  const slot = slotOf({ issuer: scope.origin, vault: scope.vaultName });
  leaving.add(slot);
  unsaved.delete(slot);
  const gone = writing.then(() => native("vault_tokens_drop", { slot })).then(() => {}, () => {
    // a key store that never took this sign-in has nothing of it to leave behind
    const r = listVaults().find((x) => slotOf(x) === slot);
    if (!r || r.inKeyStore) throw new Error("The sign-in couldn't be removed from this device's key store.");
  });
  writing = gone.catch(() => {});
  return gone;
});

export function listVaults(s: StorageLike | null = storage()): VaultRecord[] {
  let raw: string | null = null;
  try { raw = s?.getItem(VAULTS_KEY) ?? null; } catch { raw = null; }
  if (cache && cache.raw === raw) return cache.list;
  let list: VaultRecord[] = [];
  try { const v: unknown = JSON.parse(raw ?? "[]"); if (Array.isArray(v)) list = v.filter(valid); } catch { list = []; }
  if (onDevice()) list = list.map((r) => {
    if (!r.accessToken) return { ...r, accessToken: "", ...held.get(slotOf(r)) };
    plain.add(slotOf(r));
    return r;
  });
  cache = { raw, list };
  return list;
}

function persist(list: VaultRecord[], s: StorageLike | null = storage()) {
  try {
    if (list.length) s?.setItem(VAULTS_KEY, JSON.stringify(list.map(stored)));
    else if (s?.removeItem) s.removeItem(VAULTS_KEY);
    else s?.setItem(VAULTS_KEY, "[]");
  } catch { /* storage full or gone: the change lasts this session only */ }
  cache = null;
}
function write(list: VaultRecord[]) {
  persist(list);
  listeners.forEach((f) => f());
}

/** The key for a new vault: its name, unless another hub's vault already has that name. */
export function keyFor(list: readonly VaultRecord[], issuer: string, vault: string): string {
  const same = list.find((r) => r.issuer === issuer && r.vault === vault);
  if (same) return same.key;
  if (!list.some((r) => r.key === vault)) return vault;
  return `${vault}@${hostOf(issuer)}`;
}

/** Keep a vault, or replace the record for the same hub and vault (signing in again). */
export function saveVault(rec: Omit<VaultRecord, "key">): VaultRecord {
  const list = listVaults();
  const key = keyFor(list, rec.issuer, rec.vault);
  const next: VaultRecord = { ...rec, key, ...(list.find((r) => r.key === key)?.inKeyStore ? { inKeyStore: true } : {}) };
  leaving.delete(slotOf(next));
  keep(next);
  write([...list.filter((r) => r.key !== key), next]);
  return next;
}

export function updateVault(key: string, patch: Partial<VaultRecord>) {
  const list = listVaults().map((r) => (r.key === key ? { ...r, ...patch, key } : r));
  if (patch.accessToken) keep(...list.filter((r) => r.key === key));
  write(list);
}

/** The record goes from this device. Its tokens in the key store go with the sign-out's wipe ("sign-in-tokens"). */
export function removeVault(key: string) {
  const r = findVault(key);
  write(listVaults().filter((x) => x.key !== key));
  if (r) for (const m of [held, plain, unsaved, leaving]) m.delete(slotOf(r));
}

/** A vault's API root. */
export const vaultUrlOf = (r: Pick<VaultRecord, "issuer" | "vault" | "url">) => r.url ?? `${r.issuer}/vault/${encodeURIComponent(r.vault)}`;
/** A vault's own connector address (`<vault>/mcp`): an AI connected here reaches this vault only. The address an AI
 *  gets first is the hub's one address, `<hub>/mcp` (parachute.ts `oneAddress`, T-476); this is the narrow choice. */
export const connectorAddress = (r: Pick<VaultRecord, "issuer" | "vault" | "url">) => `${vaultUrlOf(r).replace(/\/$/, "")}/mcp`;

export const findVault = (key: string | undefined) => listVaults().find((r) => r.key === key) ?? null;

/** Tell everyone who follows the vaults that something about them changed (whose one is, vault/whose.ts). */
export function touchVaults() { cache = null; listeners.forEach((f) => f()); }

export function subscribeVaults(cb: () => void): () => void {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => { if (!e.key || e.key === VAULTS_KEY) { cache = null; cb(); } };
  if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  return () => { listeners.delete(cb); if (typeof window !== "undefined") window.removeEventListener("storage", onStorage); };
}

/** A hub's origin, from its issuer (or any address on it); the text itself when it can't be read. */
export const originOf = (issuer: string) => { try { return new URL(issuer).origin; } catch { return issuer; } };

/** The host of a hub's address, for showing; the address itself when it can't be read. */
export function hostOf(issuer: string): string { try { return new URL(issuer).host; } catch { return issuer; } }
