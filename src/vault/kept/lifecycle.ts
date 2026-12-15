// Security & lifecycle boundary handlers for Tier-2 kept folders (§4.1).
// Kept free of `client.ts` / `sync.ts` imports so `client.ts`, `readCache.ts`, `signOut.ts`,
// and revoke call sites can invoke them directly without circular dependencies.

import { findVault, type VaultRecord } from "../store";
import { isMine } from "../whose";
import { deviceKept, type KeptStore } from "./store";
import { registerVaultForgetter } from "../forget";

export type DeletedReason = "account_deleted" | "vault_deleted";
type StopVaultFn = (vaultKey: string) => void;
type StopFolderFn = (vaultKey: string, pathPrefix: string) => void;
type DeletedVaultFn = (vaultKey: string, reason: DeletedReason) => Promise<void>;

let onStopVault: StopVaultFn | null = null;
let onStopFolder: StopFolderFn | null = null;
let onVaultDeleted: DeletedVaultFn | null = null;

/** Registered by `kept/index.ts` when sync starts so lifecycle actions also stop live watches. */
export function registerKeptWatchStoppers(stopVault: StopVaultFn | null, stopFolder: StopFolderFn | null): void {
  onStopVault = stopVault;
  onStopFolder = stopFolder;
}

/** Registered by `signOut.ts` so hub-reported account/vault deletion runs the full device wipe + notice. */
export function registerVaultDeletedHandler(fn: DeletedVaultFn | null): void {
  onVaultDeleted = fn;
}

/**
 * Security & lifecycle boundary (§4.1):
 * When a hub refuses sign-in (401/403):
 * - On someone else's shared vault (`!isMine`): WIPE all kept folders, records & files.
 * - On your own vault (`isMine`): LOCK all kept folders (`state: "locked"`, NOT served until sign-in again).
 */
export async function handleVaultAuthRefused(
  vaultKey: string,
  opts?: { store?: KeptStore; isOwn?: boolean; rec?: VaultRecord | null; deleted?: DeletedReason; onDeleted?: DeletedVaultFn },
): Promise<"wiped" | "locked"> {
  const store = opts?.store ?? deviceKept();
  onStopVault?.(vaultKey);
  if (opts?.deleted) {
    const handler = opts.onDeleted ?? onVaultDeleted;
    if (handler) {
      await handler(vaultKey, opts.deleted);
      if (opts.store) await store.wipeVault(vaultKey);
    } else {
      await store.wipeVault(vaultKey);
    }
    return "wiped";
  }
  const rec = opts?.rec !== undefined ? opts.rec : findVault(vaultKey);
  const own = opts?.isOwn !== undefined ? opts.isOwn : rec ? isMine(rec) : false;
  if (!own) {
    await store.wipeVault(vaultKey);
    return "wiped";
  }
  await store.lockVault(vaultKey);
  return "locked";
}

/** A folder the person turned off or removed: its live subscription ends now, not at its next event. */
export function stopKeptWatch(vaultKey: string, pathPrefix: string): void {
  onStopFolder?.(vaultKey, pathPrefix);
}

/**
 * Security & lifecycle boundary (§4.1):
 * Sign-out of a vault wipes ALL kept folders, kept records & kept files for that vault.
 */
export async function wipeVaultKept(vaultKey: string, store: KeptStore = deviceKept()): Promise<void> {
  onStopVault?.(vaultKey);
  await store.wipeVault(vaultKey);
}

registerVaultForgetter("kept", (scope) => wipeVaultKept(scope.vaultKey));

/**
 * Security & lifecycle boundary (§4.1):
 * Revoking an applet removes kept folders kept ONLY by that applet.
 * Folders also kept by another approved applet or by the user (`"user"`) are preserved.
 */
export async function revokeAppletKept(subject: string, store: KeptStore = deviceKept()): Promise<string[]> {
  const vaultKey = subject.split("\u0000")[0];
  if (!vaultKey) return [];
  const removed = await store.removeKeeper(vaultKey, subject);
  for (const p of removed) onStopFolder?.(vaultKey, p);
  return removed;
}
