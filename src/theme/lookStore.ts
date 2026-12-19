// Saved looks store (`Parachute/Looks/<Name>`, tagged `parachute-look`, Fable §4.3):
// reads and follows saved looks in the home vault over WebSocket, surfaces newly arrived/changed looks on the
// `data-safe` preview line without applying them automatically, and exposes **Yours** (including `Previous`) to Settings → Look.
import { useSyncExternalStore } from "react";
import type { Note } from "@openparachute/surface-client";
import { clientFor, keptClientFor } from "../vault/client";
import { onFresh } from "../vault/readCache";
import { homeVault } from "../shell/frameSource";
import { registerVaultForgetter } from "../vault/forget";
import {
  LOOK_TAG,
  detectNewOrChangedLook,
  savedLookFromNote,
  sortSavedLooks,
  type SavedLook,
} from "./lookRecords";

export {
  LOOK_TAG,
  LOOKS_FOLDER,
  PREVIOUS_LOOK_NAME,
  PREVIOUS_LOOK_PATH,
  detectNewOrChangedLook,
  isSavedLookPath,
  savedLookFromNote,
  sortSavedLooks,
  type SavedLook,
} from "./lookRecords";

let rev = 0;
let vaultKey: string | null = null;
let looks: SavedLook[] = [];
let readState: "none" | "read" | "unreachable" = "none";
let live = false;
let offered: SavedLook | null = null;
const seen = new Map<string, string>();
const listeners = new Set<() => void>();

function bump() {
  rev++;
  listeners.forEach((f) => f());
}

/** Snapshot of saved looks currently known for the home vault. */
export function savedLooksNow(): SavedLook[] {
  const home = homeVault();
  if (!home || vaultKey !== home.key) return [];
  return looks;
}

/** The most recent `Parachute/Looks/Previous` look, if one exists. */
export function previousLookNow(): SavedLook | null {
  return savedLooksNow().find((l) => l.isPrevious) ?? null;
}

/** A newly written or updated look from another client / AI waiting to be previewed on the foot line. */
export function offeredLookNow(): SavedLook | null {
  const home = homeVault();
  if (!home || vaultKey !== home.key) return null;
  return offered;
}

/** Dismiss the offered-look banner (e.g. when the person taps Preview or Later). */
export function dismissOfferedLook(id?: string) {
  if (!offered) return;
  if (id && offered.id !== id) return;
  offered = null;
  bump();
}

export function subscribeSavedLooks(f: () => void): () => void {
  listeners.add(f);
  return () => { listeners.delete(f); };
}

export function useSavedLooks() {
  useSyncExternalStore(subscribeSavedLooks, () => `${rev}:${homeVault()?.key ?? ""}`);
  const all = savedLooksNow();
  return {
    looks: all,
    previous: all.find((l) => l.isPrevious) ?? null,
    offered: offeredLookNow(),
    read: readState,
    live,
  };
}

function applyRows(vault: string, rows: Note[], { offerChanges = false }: { offerChanges?: boolean } = {}) {
  if (vaultKey !== vault) {
    vaultKey = vault;
    seen.clear();
    offered = null;
  }
  const parsed = sortSavedLooks(rows.map(savedLookFromNote).filter((l): l is SavedLook => l !== null));
  if (offerChanges) {
    for (const l of parsed) {
      if (detectNewOrChangedLook(seen, l)) offered = l;
    }
  }
  seen.clear();
  for (const l of parsed) seen.set(l.id, l.updatedAt);
  if (offered && !parsed.some((l) => l.id === offered!.id)) offered = null;
  looks = parsed;
  readState = "read";
  bump();
}

let generation = 0;
onFresh((vault, key) => {
  if (vault === homeVault()?.key && /[?&]tag=parachute-look(?:&|$)/.test(key)) void readLooks();
});

/** Read all saved looks in the home vault (`tag: parachute-look`). */
export async function readLooks(): Promise<void> {
  const home = homeVault();
  const mine = ++generation;
  if (!home) {
    vaultKey = null;
    looks = [];
    offered = null;
    seen.clear();
    readState = "read";
    bump();
    return;
  }
  try {
    const rows = await keptClientFor(home).queryNotes({ tag: LOOK_TAG, includeMetadata: true, includeContent: true, limit: 50 });
    if (mine !== generation || homeVault()?.key !== home.key) return;
    applyRows(home.key, rows, { offerChanges: false });
  } catch {
    if (mine !== generation) return;
    readState = "unreachable";
    bump();
  }
}

/** Follow saved looks live in the home vault over WebSocket. New or updated looks from another client / AI
 *  surface on the preview line (`offeredLookNow()`) without modifying `Parachute/Theme`. */
export function watchLooks(): () => void {
  const home = homeVault();
  if (!home) return () => {};
  const rows = new Map<string, Note>();
  let snapshotReady = false;
  const sync = (offerChanges: boolean) => {
    if (homeVault()?.key === home.key) {
      generation++;
      applyRows(home.key, [...rows.values()], { offerChanges });
    }
  };
  let stop: () => void = () => {};
  try {
    stop = clientFor(home).subscribe({ tag: LOOK_TAG, includeMetadata: true, includeContent: true, limit: 50 }, {
      onSnapshot: (notes) => {
        rows.clear();
        for (const n of notes) rows.set(n.id, n);
        snapshotReady = true;
        sync(false);
      },
      onUpsert: (n) => {
        rows.set(n.id, n);
        sync(snapshotReady);
      },
      onRemove: (id) => {
        if (rows.delete(id)) sync(false);
      },
      onStatus: (s) => {
        const was = live;
        live = s === "open";
        if (was !== live) bump();
      },
      onError: () => { /* retries automatically */ },
    });
  } catch { /* no live query available */ }
  return () => { stop(); if (live) { live = false; bump(); } };
}

export function forgetVaultLooks(vault: string) {
  if (vaultKey === vault) {
    vaultKey = null;
    looks = [];
    offered = null;
    seen.clear();
    bump();
  }
}

registerVaultForgetter("looks", (scope) => {
  forgetVaultLooks(scope.vaultKey);
});

/** Test-only helpers. */
export function _seedSavedLooksForTest(vault: string, notes: Note[], opts?: { offerChanges?: boolean }) {
  applyRows(vault, notes, opts);
}

export function _resetLookStoreForTest() {
  vaultKey = null;
  looks = [];
  offered = null;
  readState = "none";
  live = false;
  seen.clear();
  bump();
}
