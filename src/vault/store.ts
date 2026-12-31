// The vaults this device holds, one record per sign-in, kept in this app's own storage under `parachute.vaults.v1`.
// A record carries its hub (the OAuth issuer), the vault's name on it, and the token the hub gave this app.
// `key` is what routes use (`/v/<key>/…`): the vault's name, or name@host when two hubs hold vaults of the same name.
//
// In the app on a device the tokens aren't in that storage: they are in the device's key store (src-tauri/src/
// vault_tokens.rs), read once at the start before the app is drawn (openTokens, shell/OpenSignIns.tsx) and held in memory
// here, so `listVaults` stays a plain read. A browser has no key store: there each record keeps its tokens, as before.
//   moving     a legacy record that still holds its tokens (from an earlier version) keeps them until the key store has
//              taken them; only then are they dropped from this storage
//   no store   a key store that refuses, or doesn't answer (a Linux desktop with no keyring, or one that locked), never
//              falls back to plaintext storage: a new sign-in fails visibly (saveVaultKept), and a renewal stays in
//              memory only until a later write succeeds
//   gone       a record whose tokens the key store no longer has keeps its place with an empty `accessToken`: only
//              signing in again helps
import { exactOrigin } from "./address";
import { registerVaultForgetter } from "./forget";

/** What a hub's descriptor says it is (its `door`): "cloud", hosted Parachute Cloud (cloud.parachute.computer and its
 *  staging); "personal", someone's own Parachute on their own Cloudflare (parachute-cloud deploy/personal, which runs
 *  Cloud's workers for one person, T-1137); anything else, or none, a box (core). */
export type DoorKind = "cloud" | "personal";
export const parseDoor = (raw: unknown): DoorKind | undefined =>
  raw === "cloud" || raw === "personal" ? raw : undefined;
/** The door runs Parachute Cloud's workers (hosted Cloud, or a personal door): their client-name rule, account listing,
 *  vault making and published pages hold there. What is hosted Cloud's alone (mail invites, the console, many people on
 *  one origin, its name) asks `door === "cloud"`. A personal door still says "cloud" (parachute-cloud #560) until the released
 *  apps know its own word, and reads as Cloud here until then, as in 0.9.1. */
export const runsCloudWorkers = (door: DoorKind | undefined): boolean => door === "cloud" || door === "personal";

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
  /** what the hub's descriptor says it is (DoorKind); none: a box. A personal door's record says "cloud"
   *  until a sign-in there finds it saying "personal" */
  door?: DoorKind;
  /** a personal door's public name (its `PUBLIC_DOMAIN`) when both names listed each other at the sign-in (parachute.ts
   *  describe): no applet reaches it as a service (services/hubs.ts). The record stays keyed and named by `issuer`. */
  publicOrigin?: string;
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

/** A record as kept, with a `door` this build doesn't know dropped (read as a box) and a public name kept only when it
 *  is an exact origin other than the record's own issuer. */
function normalizeRecord(r: unknown): VaultRecord | null {
  if (!valid(r)) return null;
  const raw = r as VaultRecord & { door?: unknown; publicOrigin?: unknown };
  const door = parseDoor(raw.door);
  const publicOrigin = exactOrigin(raw.publicOrigin);
  const publicOk = !!publicOrigin && publicOrigin !== originOf(raw.issuer);
  if ((raw.door !== undefined && door === undefined) || (raw.publicOrigin !== undefined && !publicOk)) {
    const next: VaultRecord = { ...r };
    if (!door) delete next.door;
    if (!publicOk) delete next.publicOrigin;
    return next;
  }
  return r;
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
/** A write the key store hasn't answered by then (a keyring that locked asks the person first) counts as refused. */
const WRITE_MS = 5000;
class NoAnswer extends Error {}
const inTime = <T,>(p: Promise<T>): Promise<T> => {
  let t: ReturnType<typeof setTimeout>;
  return Promise.race([p, new Promise<never>((_, no) => { t = setTimeout(() => no(new NoAnswer("the key store didn't answer")), WRITE_MS); })]).finally(() => clearTimeout(t));
};

/** The newest tokens of each record held in memory on a device. */
const held = new Map<string, Tokens>();
/** Legacy records loaded from an earlier version's storage whose tokens have not yet moved to the key store. */
const unmoved = new Set<string>();
/** Tokens on their way to the key store (or waiting for a later write to retry after a failure). */
const unsaved = new Map<string, Tokens>();
/** Vaults being signed out of: a refresh that lands meanwhile isn't kept again. */
const leaving = new Set<string>();
/** The key store's writes, one after another. */
let writing: Promise<void> = Promise.resolve();

/** A record as this storage keeps it. On a device, tokens are never written to localStorage. */
function stored(r: VaultRecord): Partial<VaultRecord> {
  if (!onDevice()) return r;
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
    unsaved.set(slot, t);
  }
  if (unsaved.size) writing = writing.then(flush);
}

async function flush() {
  if (!unsaved.size) return;
  const batch = new Map(unsaved);
  unsaved.clear();
  let there = false; // the key store has them, or may: one that didn't answer in time can still take them
  const ok = await inTime(native("vault_tokens_put", { tokens: Object.fromEntries(batch) })).then(() => true, (e: unknown) => {
    console.warn("the key store didn't take the sign-ins; they stay in memory only", e);
    there = e instanceof NoAnswer;
    return false;
  });
  if (ok) there = true;
  const list = listVaults();
  // On failure, retain tokens in memory only and keep them queued for the next write (never plaintext localStorage).
  // (a renewal that came meanwhile is the next write's: it stays in memory and unsaved until then)
  for (const [slot, t] of batch) {
    if (!ok) {
      if (held.get(slot) === t && !leaving.has(slot) && !unsaved.has(slot)) unsaved.set(slot, t);
    } else if (held.get(slot) === t) {
      unmoved.delete(slot);
    }
  }
  if (there) persist(list.map((r) => (batch.has(slotOf(r)) ? { ...r, inKeyStore: true } : r)));
}

/** Are there sign-ins whose tokens only the key store has? */
export const tokensToRead = () => onDevice() && listVaults().some((r) => !r.accessToken);

/** At the start, before anything asks a vault: the sign-ins' tokens from the key store. Rejects when it can't be read
 *  (nothing is changed: ask again). What an earlier version left in this storage moves there behind it. */
export async function openTokens(): Promise<void> {
  if (!onDevice()) return;
  if (tokensToRead()) {
    const kept = await native<Record<string, Tokens> | null>("vault_tokens_get");
    const list = listVaults().map((r) => {
      const t = r.accessToken ? undefined : kept?.[slotOf(r)];
      if (!t) return r;
      held.set(slotOf(r), t);
      return { ...r, ...t, inKeyStore: true };
    });
    write(list);
  }
  keep(...listVaults().filter((r) => unmoved.has(slotOf(r))));
}

/** Every token handed over so far is in the key store, or kept in memory only after a failed write. */
export const tokensKept = (): Promise<void> => writing;

/** Tests: as a new start of the app. */
export function _restartTokensForTest() {
  held.clear(); unmoved.clear(); unsaved.clear(); leaving.clear();
  writing = Promise.resolve(); cache = null;
}

registerVaultForgetter("sign-in-tokens", (scope) => {
  if (!onDevice() || !scope.origin) return;
  const slot = slotOf({ issuer: scope.origin, vault: scope.vaultName });
  // Clear again, after signing in to it again (under another key, maybe): what is there now is that sign-in's
  if (scope.why === "retry" && listVaults().some((r) => slotOf(r) === slot)) return;
  leaving.add(slot);
  unsaved.delete(slot);
  const gone = writing.then(() => inTime(native("vault_tokens_drop", { slot }))).then(() => {}, () => {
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
  try { const v: unknown = JSON.parse(raw ?? "[]"); if (Array.isArray(v)) list = v.flatMap((x) => { const r = normalizeRecord(x); return r ? [r] : []; }); } catch { list = []; }
  if (onDevice()) list = list.map((r) => {
    if (!r.accessToken) return { ...r, accessToken: "", ...held.get(slotOf(r)) };
    const slot = slotOf(r);
    unmoved.add(slot);
    if (!held.has(slot)) held.set(slot, { accessToken: r.accessToken, ...(r.refreshToken ? { refreshToken: r.refreshToken } : {}) });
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

/** Save a sign-in's vault record, writing its tokens to the device's key store first on desktop/mobile.
 *  If the key store refuses or times out, nothing is written to localStorage and this rejects visibly. */
export async function saveVaultKept(rec: Omit<VaultRecord, "key">, beforeWrite?: () => void): Promise<VaultRecord> {
  if (!onDevice()) {
    beforeWrite?.();
    return saveVault(rec);
  }
  const slot = slotOf(rec);
  const t: Tokens = { accessToken: rec.accessToken, ...(rec.refreshToken ? { refreshToken: rec.refreshToken } : {}) };
  const attempt = writing.then(() => inTime(native("vault_tokens_put", { tokens: { [slot]: t } })));
  writing = attempt.then(() => {}, () => {});
  try {
    await attempt;
  } catch (e: unknown) {
    throw new Error(
      e instanceof NoAnswer
        ? "This device's key store didn't answer in time, so your sign-in wasn't saved. Unlock it and try again."
        : "This device's key store couldn't save your sign-in, so you weren't signed in. Unlock it and try again.",
    );
  }
  beforeWrite?.();
  const list = listVaults();
  const key = keyFor(list, rec.issuer, rec.vault);
  const next: VaultRecord = { ...rec, key, inKeyStore: true };
  leaving.delete(slot);
  unsaved.delete(slot);
  unmoved.delete(slot);
  held.set(slot, t);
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
  if (r) for (const m of [held, unmoved, unsaved, leaving]) m.delete(slotOf(r));
}

/** A vault's API root. */
export const vaultUrlOf = (r: Pick<VaultRecord, "issuer" | "vault" | "url">) => r.url ?? `${r.issuer}/vault/${encodeURIComponent(r.vault)}`;
/** That same vault as kept now (never another that took its key since), if it still is. */
export const savedNow = (r: Pick<VaultRecord, "key" | "issuer" | "vault">): VaultRecord | undefined => listVaults().find((v) => v.key === r.key && v.issuer === r.issuer && v.vault === r.vault);
/** Its API root as kept now: for a request with a token, by a caller that may hold an older record (its door may have
 *  withdrawn that address since: parachute.ts dropWithdrawn). One signed out of has none: no token goes anywhere. */
export function vaultUrlNow(r: VaultRecord): string {
  const now = savedNow(r);
  if (!now) throw new Error(`${r.vault} isn't on this device any more.`);
  return vaultUrlOf(now);
}
/** Where a request with this vault's token goes, worked out as it is sent: `url`, an address of the vault as `was` had it,
 *  at the address kept for it now; one of its hub's own (the issuer's) as it is; null anywhere else, where no token goes. */
export function sendTo(was: VaultRecord, url: string): string | null {
  const now = savedNow(was);
  if (!now) return null;
  const [from, to] = [vaultUrlOf(was), vaultUrlOf(now)].map((u) => u.replace(/\/+$/, ""));
  if (url === from || /^[/?]/.test(url.startsWith(from) ? url.slice(from.length) : "")) return to + url.slice(from.length);
  return [originOf(now.issuer), originOf(to)].includes(originOf(url)) ? url : null;
}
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

/** Parachute Cloud: the hub people sign in to, and the other name it serves its app, its invites and its vaults on. */
export const CLOUD = "https://cloud.parachute.computer";
const CLOUD_FRONT = "https://my.parachute.computer";

/** Which saved door is this? Every vault kept here on the door that goes by `address`: its issuer, or a public name a
 *  sign-in confirmed as its own (`publicOrigin`; Cloud's is known). The one match for whose or which sign-in a vault's
 *  is. Records say only what a sign-in here learned, so an address a hub or an invite gives is described first
 *  (parachute.ts describe), and its issuer asked for. */
export function savedOn(address: string): VaultRecord[] {
  const at = originOf(address), list = listVaults();
  const doors = new Set(list.filter((v) => v.publicOrigin === at).map((v) => originOf(v.issuer)).concat(at === CLOUD_FRONT ? [at, CLOUD] : [at]));
  return list.filter((v) => doors.has(originOf(v.issuer)));
}
/** The vault of that name kept here on that door, if any. */
export const savedVault = (address: string, vault: string): VaultRecord | undefined => savedOn(address).find((v) => v.vault === vault);

/** The host of a hub's address, for showing; the address itself when it can't be read. */
export function hostOf(issuer: string): string { try { return new URL(issuer).host; } catch { return issuer; } }
