// Signing out of one vault on this device (Settings), leaving one shared with you (Sharing), and hub-reported deletion
// (T-751 Step 2): one awaited, verified registry runner `eraseVaultHere(key, why)` so nothing of a vault is left behind
// on the device. If any wipe fails, the vault stays listed as "Signed out, not fully cleared" with a "Clear again" retry.
import { useSyncExternalStore } from "react";
import { findVault, listVaults, originOf, removeVault, vaultUrlOf, type VaultRecord } from "./store";
import { inShell, revoke } from "./oauth";
import { dropClientMemory } from "./client";
import { isMine } from "./whose";
import { homeVault } from "../shell/frameSource";
import { deviceGrants, subjectOf } from "../applet/grants";
import { grantInVault } from "../applet/embeds";
import { OFFICIAL_NAMES, RETIRED } from "../applet/parachuteSource";
import { appletsNow, forgetApplets } from "../applet/useApplets";
import { closeMediaViewerForVault } from "../shell/mediaViewerState";
import { shellAudio } from "../shell/audioPlayer";
import { syncNotify, unregisterVaultNotifications } from "../services/notify";
import { plainSubject } from "../services/shellNative";
import { liveNow, stopRecording } from "../shell/recorder";
import { CAPTURE_RECORDINGS, keptRecordingsFor, removeKeptRecordings } from "../shell/recorder/forApplet";
import { registerVaultDeletedHandler, type DeletedReason } from "./kept/lifecycle";
import {
  registerVaultForgetter,
  runVaultForgetters,
  type EraseResult,
  type ForgetScope,
  type ForgetWhy,
} from "./forget";

// Side-effect imports so every module that keeps per-vault, per-hub, or per-applet state registers its forgetter
// whenever sign-out / device wipe runs, even if that view or module has not been opened yet in this session.
import "./records";
import "./shape";
import "./newVaults";
import "./sharing";
import "./manage";
import "./writeAsk";
import "./drafts";
import "./words";
import "./mainChoice";
import "./unreadable";
import "./readCache";
import "./outbox";
import "./mediaCache";
import "../applet/carriedStore";
import "../applet/techneGrants";
import "../applet/approvedStore";
import "../applet/pickStore";
import "../applet/pageMark";
import "../applet/vaultHidden";
import "../applet/approvalStore";
import "../applet/code";
import "../services/signals";
import "../services/senders";
import "../shell/homeSettings";
import "../shell/start";
import "../theme/store";
import "../open/defaults";
import "../shell/parachutes";
import "../shell/recorder/tidy";
import "../shell/saved";
import "../links/wanted";
import "../links/LinksIn";
import "../ui/history";
import "../views/VaultPick";
import "../views/OAuthCallback";
import "../views/AcceptInvite";

export type { EraseError, EraseResult, ForgetScope, ForgetWhy, VaultForgetter } from "./forget";
export { registerVaultForgetter, registeredVaultForgetters } from "./forget";

/** Collect every known applet ID for `key` (official, retired, shipped copies, cached applets, and granted subjects). */
function appletIdsFor(key: string): string[] {
  const ids = new Set<string>([...OFFICIAL_NAMES, ...Object.keys(RETIRED)].map((n) => `parachute:${n}`));
  const known = appletsNow(key);
  if (known?.state === "ok") {
    for (const e of known.found.entries) ids.add(e.noteId);
  }
  const prefix = subjectOf(key, "");
  for (const s of deviceGrants().subjects()) {
    if (s.startsWith(prefix)) ids.add(s.slice(prefix.length));
  }
  return [...ids];
}

/** Collect service token references `{ subject, id, url }` for applets of `key` so native `forget_hub` can drop their sealed slots. */
function tokenRefsFor(key: string): { subject: string; id: string; url: string }[] {
  const known = appletsNow(key);
  if (known?.state !== "ok") return [];
  const out: { subject: string; id: string; url: string }[] = [];
  for (const e of known.found.entries) {
    const subject = subjectOf(key, e.noteId);
    for (const s of e.services) {
      if (s.kind === "http" && s.auth === "token") out.push({ subject, id: s.id, url: s.url });
    }
  }
  return out;
}

/** Build the ForgetScope for a vault before its record is removed. */
export function buildForgetScope(
  recOrKey: VaultRecord | string,
  why: ForgetWhy = "sign_out",
  opts?: { removeRecordings?: boolean },
): ForgetScope {
  const rec = typeof recOrKey === "string" ? findVault(recOrKey) : recOrKey;
  const vaultKey = typeof recOrKey === "string" ? recOrKey : recOrKey.key;
  const origin = rec ? originOf(rec.issuer) : "";
  const vaultName = rec ? rec.vault : vaultKey;
  const vaultApi = rec ? `${vaultUrlOf(rec).replace(/\/+$/, "")}/api` : "";
  const all = listVaults();
  const others = all.filter((v) => v.key !== vaultKey);
  const isLastVaultOnHub = origin ? !others.some((v) => originOf(v.issuer) === origin) : false;
  const isLastOwnedVaultOnHub = !!rec && isMine(rec) && !others.some((v) => originOf(v.issuer) === origin && isMine(v));
  const isLastVaultOnDevice = others.length === 0;
  const wasHome = homeVault(all)?.key === vaultKey;
  return {
    vaultKey,
    origin,
    vaultName,
    vaultApi,
    isLastVaultOnHub,
    isLastOwnedVaultOnHub,
    isLastVaultOnDevice,
    wasHome,
    appletIds: appletIdsFor(vaultKey),
    tokens: tokenRefsFor(vaultKey),
    ...(opts?.removeRecordings ? { removeRecordings: true } : {}),
    why,
  };
}

// Shell-level forgetters that coordinate across modules
registerVaultForgetter("media-playback", (scope) => {
  closeMediaViewerForVault(scope.vaultKey);
  shellAudio.stopForVault(scope.vaultKey);
});

registerVaultForgetter("vault-client", (scope) => {
  dropClientMemory(scope.vaultKey);
});

registerVaultForgetter("applet-grants", (scope) => {
  const g = deviceGrants();
  const prefix = subjectOf(scope.vaultKey, "");
  for (const s of g.subjects()) {
    if (grantInVault(s, prefix, scope.vaultKey)) g.revoke(s);
  }
});

registerVaultForgetter("applets-cache", (scope) => {
  forgetApplets(scope.vaultKey);
});

registerVaultForgetter("recordings", async (scope) => {
  // stop any active recording belonging to this vault (or Capture on last vault) so sign-out never leaves a live mic
  // stream open and removeKeptRecordings never fails with "It is still recording."
  const going = liveNow();
  if (going) {
    const subj = plainSubject(going.subject);
    if (subj.startsWith(`${scope.vaultKey} | `) || (scope.isLastVaultOnDevice && subj === plainSubject(CAPTURE_RECORDINGS))) {
      await stopRecording(null).catch(() => {});
    }
  }
  if (!scope.removeRecordings) return;
  const recs = await keptRecordingsFor([scope.vaultKey], scope.isLastVaultOnDevice, scope.appletIds);
  if (recs.length) await removeKeptRecordings(recs, scope.isLastVaultOnDevice);
});

registerVaultForgetter("native-hub", async (scope) => {
  if (!inShell() || !scope.origin) return;
  const subjects = scope.appletIds.map((id) => subjectOf(scope.vaultKey, id));
  const { invoke } = await import("@tauri-apps/api/core");
  // this vault's applets' own files (sealed tokens, service logs, Techne post lists, saved state and files) always: those
  // named here, and every one the device noted for the vault (`vault`: src-tauri/src/subjects.rs), so a sign-out before
  // its applet list loaded (a cold, offline start) leaves none; the hub's own (its sign-in, push, outbox) only when no
  // other vault on it stays signed in here
  await invoke("forget_hub", {
    origin: scope.origin,
    vault: scope.vaultKey,
    subjects,
    tokens: scope.tokens ?? [],
    lastOnDevice: scope.isLastVaultOnDevice,
    wholeHub: scope.isLastVaultOnHub,
  });
});

// ── Pending partial clears ("Signed out, not fully cleared" + "Clear again") ──

const PENDING_CLEARS_KEY = "parachute.wipe.pending.v1";

export type PendingClear = {
  key: string;
  vault: string;
  origin: string;
  scope: ForgetScope;
  failed: string[];
  errors: string[];
  at: string;
};

let pendingList: PendingClear[] | null = null;
let pendingRev = 0;
const pendingListeners = new Set<() => void>();

function loadPending(): PendingClear[] {
  if (pendingList !== null) return pendingList;
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(PENDING_CLEARS_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    pendingList = Array.isArray(parsed)
      ? parsed.filter((x): x is PendingClear => !!x && typeof x === "object" && typeof (x as PendingClear).key === "string" && Array.isArray((x as PendingClear).failed))
      : [];
  } catch {
    pendingList = [];
  }
  return pendingList;
}

function savePending(next: PendingClear[]) {
  pendingList = next;
  try {
    if (typeof localStorage !== "undefined") {
      if (next.length) localStorage.setItem(PENDING_CLEARS_KEY, JSON.stringify(next));
      else localStorage.removeItem(PENDING_CLEARS_KEY);
    }
  } catch { /* keep in memory even when localStorage itself failed */ }
  pendingRev++;
  pendingListeners.forEach((f) => f());
}

function recordPendingClear(result: EraseResult) {
  // (the key alone isn't it: another hub's vault may have taken it since)
  const cur = loadPending().filter((p) => !(p.key === result.scope.vaultKey && p.origin === result.scope.origin && p.vault === result.scope.vaultName));
  if (result.ok) {
    if (cur.length !== loadPending().length) savePending(cur);
    return;
  }
  const entry: PendingClear = {
    key: result.scope.vaultKey,
    vault: result.scope.vaultName,
    origin: result.scope.origin,
    scope: result.scope,
    failed: result.errors.map((e) => e.name),
    errors: result.errors.map((e) => e.message), // in plain words; `failed` names the stores
    at: new Date().toISOString(),
  };
  savePending([...cur, entry]);
}

/** A vault that had `key` is signed out: of an older leftover of another hub's under that key only the tokens in the key
 *  store are still its own. What is kept by key alone was the later vault's, and may be left on purpose (its recordings). */
function keyWasTaken(key: string, origin: string) {
  const all = loadPending();
  if (!all.some((p) => p.key === key && p.origin !== origin)) return;
  savePending(all.flatMap((p) => {
    if (p.key !== key || p.origin === origin) return [p];
    const i = p.failed.indexOf("sign-in-tokens");
    return i < 0 ? [] : [{ ...p, failed: [p.failed[i]!], errors: p.errors.slice(i, i + 1) }];
  }));
}

/** What is still listed as not fully cleared: a vault signed in again is its new sign-in's, not a leftover. */
const stillPending = (): PendingClear[] => { const all = loadPending(); return all.some((p) => !leftOf(p).length) ? all.filter((p) => leftOf(p).length) : all; };
/** The stores a pending clear still has to clear. What is kept under the vault's key is a new sign-in's once one has that
 *  key; the key store files a sign-in under its hub, so an old one's tokens there are still left when that is another's. */
function leftOf(p: PendingClear): string[] {
  const here = listVaults().some((v) => originOf(v.issuer) === p.origin && v.vault === p.vault);
  return p.failed.filter((n) => (n === "sign-in-tokens" ? !here : !findVault(p.key)));
}
export const pendingClears = (): PendingClear[] => stillPending();
export function subscribePendingClears(cb: () => void): () => void {
  pendingListeners.add(cb);
  return () => { pendingListeners.delete(cb); };
}
export function usePendingClears(): PendingClear[] {
  useSyncExternalStore(subscribePendingClears, () => pendingRev, () => pendingRev);
  return stillPending();
}
/** For tests: reset pending clear state. */
export function _resetPendingClearsForTest() {
  pendingList = [];
  try { if (typeof localStorage !== "undefined") localStorage.removeItem(PENDING_CLEARS_KEY); } catch { /* ignore */ }
  pendingRev++;
  pendingListeners.forEach((f) => f());
}

/** Retry only the remaining failed forgetters for a vault listed as "Signed out, not fully cleared". */
export async function retryClearVault(key: string, origin: string): Promise<EraseResult | null> {
  const entry = loadPending().find((p) => p.key === key && p.origin === origin);
  if (!entry) return null;
  // signed in to again since: what is kept now is that sign-in's, so nothing is cleared and the leftover is dropped
  const left = leftOf(entry);
  if (!left.length) { savePending(loadPending().filter((p) => p !== entry)); return null; }
  // the other vaults held now, not when the sign-out ran: a vault signed in on that hub since keeps the hub's files
  const others = listVaults();
  const onHub = others.filter((v) => originOf(v.issuer) === entry.scope.origin);
  const scope: ForgetScope = {
    ...entry.scope,
    isLastVaultOnHub: entry.scope.isLastVaultOnHub && onHub.length === 0,
    isLastOwnedVaultOnHub: entry.scope.isLastOwnedVaultOnHub && !onHub.some((v) => isMine(v)),
    isLastVaultOnDevice: entry.scope.isLastVaultOnDevice && others.length === 0,
    why: "retry",
  };
  const result = await runVaultForgetters(scope, left);
  recordPendingClear(result);
  return result;
}

// ── Plain notices for hub-reported account / vault deletion ──

export type DeletionNoticeItem = {
  id: string;
  vaultKey: string;
  vaultName: string;
  reason: DeletedReason;
  message: string;
};

let notices: DeletionNoticeItem[] = [];
let noticesRev = 0;
const noticeListeners = new Set<() => void>();

function pushDeletionNotice(vaultKey: string, vaultName: string, reason: DeletedReason, clearedCleanly: boolean) {
  const what = reason === "account_deleted" ? "This account was deleted." : "This vault was deleted.";
  const detail = clearedCleanly
    ? "What was kept on this device has been cleared."
    : "Some data on this device couldn't be cleared yet. Open Settings › Vaults to clear again.";
  const item: DeletionNoticeItem = {
    id: `${vaultKey}:${reason}:${Date.now()}`,
    vaultKey,
    vaultName,
    reason,
    message: `${what} ${detail}`,
  };
  notices = [...notices.filter((n) => n.vaultKey !== vaultKey), item];
  noticesRev++;
  noticeListeners.forEach((f) => f());
}

export const deletionNotices = (): DeletionNoticeItem[] => notices;
export function subscribeDeletionNotices(cb: () => void): () => void {
  noticeListeners.add(cb);
  return () => { noticeListeners.delete(cb); };
}
export function useDeletionNotices(): DeletionNoticeItem[] {
  useSyncExternalStore(subscribeDeletionNotices, () => noticesRev, () => noticesRev);
  return notices;
}
export function dismissDeletionNotice(id: string) {
  const next = notices.filter((n) => n.id !== id);
  if (next.length === notices.length) return;
  notices = next;
  noticesRev++;
  noticeListeners.forEach((f) => f());
}
/** For tests: clear active deletion notices. */
export function _resetDeletionNoticesForTest() {
  notices = [];
  noticesRev++;
  noticeListeners.forEach((f) => f());
}

// ── Main entry points ──

/** Run every registered local forgetter for `key`, awaiting all of them and collecting any errors. */
export async function eraseVaultHere(
  key: string,
  why: ForgetWhy = "sign_out",
  opts?: { rec?: VaultRecord; removeRecordings?: boolean; scope?: ForgetScope; only?: readonly string[] },
): Promise<EraseResult> {
  const scope = opts?.scope ?? buildForgetScope(opts?.rec ?? key, why, { removeRecordings: opts?.removeRecordings });
  return runVaultForgetters(scope, opts?.only);
}

/** Backwards-compatible helper: runs the full awaited local wipe for `key`. */
export const forgetVault = (key: string): Promise<EraseResult> => eraseVaultHere(key, "sign_out");

/** Sign out of one vault in verified order:
 *  1. Unregister push device / doors while the bearer token is still valid.
 *  2. Run every registered local wipe (`eraseVaultHere`), awaiting all and collecting any errors.
 *  3. Revoke the token at the hub (best effort).
 *  4. Remove the vault record (dropping tokens from this device).
 *  5. If any local wipe failed, keep the vault listed as "Signed out, not fully cleared" with a "Clear again" retry. */
export async function signOutVault(
  v: VaultRecord,
  opts?: {
    why?: ForgetWhy;
    removeRecordings?: boolean;
    fetch?: typeof fetch;
    notifyOpts?: Parameters<typeof unregisterVaultNotifications>[2];
  },
): Promise<EraseResult> {
  const scope = buildForgetScope(v, opts?.why ?? "sign_out", { removeRecordings: opts?.removeRecordings });
  await unregisterVaultNotifications(v, scope, opts?.notifyOpts).catch(() => {});
  const result = await eraseVaultHere(v.key, scope.why, { rec: v, scope });
  // (the newest: a renewal that landed during the wipe retired the one `v` has, and revoking that ends nothing)
  const newest = findVault(v.key) ?? v;
  await revoke(newest, opts?.fetch);
  // (and one that landed while the hub answered; after the record goes, client.ts refreshOnce ends its own)
  const late = findVault(v.key);
  if (late && late.refreshToken !== newest.refreshToken) await revoke(late, opts?.fetch);
  removeVault(v.key);
  keyWasTaken(v.key, scope.origin);
  recordPendingClear(result);
  if (inShell()) void syncNotify();
  return result;
}

// Wire hub-reported permanent deletion (HTTP 410 `vault_deleted` or OAuth `account_deleted`) into lifecycle.ts.
// One at a time: an account deleted on a hub refuses each of its vaults at once, and only the one erased last may see
// itself as the hub's last vault here (and take the hub's own files with it).
const deletingNow = new Map<string, Promise<void>>();
let deletions: Promise<unknown> = Promise.resolve();
registerVaultDeletedHandler((vaultKey, reason) => {
  const running = deletingNow.get(vaultKey);
  if (running) return running;
  const p = deletions.catch(() => {}).then(async () => {
    const rec = findVault(vaultKey);
    if (!rec) return;
    const result = await signOutVault(rec, { why: reason });
    pushDeletionNotice(rec.key, rec.vault, reason, result.ok);
  }).finally(() => deletingNow.delete(vaultKey));
  deletions = p;
  deletingNow.set(vaultKey, p);
  return p;
});
