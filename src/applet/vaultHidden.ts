// The vaults hidden from Vault's list (T-476, T-625). Vault lists every vault the person holds; a row can be hidden
// there, and shown again from its "Hidden" line. Kept in normal `Parachute/Settings` (`fields.parachute.hiddenVaults`)
// so hiding a vault never prompts biometric unlock or writes a signed kind 30479 approval. Legacy signed hidden-vault
// records (and older Vault picks) are still read as a fallback when `hiddenVaults` is not yet in `Parachute/Settings`,
// so existing hidden vaults stay hidden.
import { homeVault } from "../shell/frameSource";
import { SETTINGS_PATH, SETTINGS_TAG, setHiddenVaults } from "../shell/homeSettings";
import { clientFor } from "../vault/client";
import { listVaults, originOf, type VaultRecord } from "../vault/store";
import { registerVaultForgetter } from "../vault/forget";
import { signedPick, subjectOf } from "./approvalStore";
import { dOf, type PickRead, type Subject } from "./approvals";
import { plain, stripExt } from "./contract";
import { BUNDLED, officialId } from "./parachuteSource";
import { devicePick } from "./pickStore";
import { hiddenFromPick, MAX_PICK, parsePick, refKey, sortPick, type VaultRef } from "./vaultPick";

/** The approval that keeps the list: in the main vault, named for Vault, apart from Vault's own (old) pick. */
export function hiddenSubject(home: Pick<VaultRecord, "issuer" | "vault">): Subject {
  return subjectOf(home, `${officialId("vault")}-hidden`, (BUNDLED.vault.record.fields.applet as { id: string }).id);
}
/** Vault's own pick, from before it listed every vault: read once, for what it left out. */
const oldPickSubject = (home: Pick<VaultRecord, "issuer" | "vault">): Subject =>
  subjectOf(home, officialId("vault"), (BUNDLED.vault.record.fields.applet as { id: string }).id);

/** What an old pick left out, kept on this device once read (so a vault added later shows), by the list's subject. */
const FROM_PICK_KEY = "parachute.vault-hidden.from-pick.v1";
const store = () => (typeof localStorage === "undefined" ? null : localStorage);
const fromPick = (d: string): VaultRef[] | null => {
  try { const v = (JSON.parse(store()?.getItem(FROM_PICK_KEY) ?? "{}") as Record<string, unknown>)[d]; return Array.isArray(v) ? sortPick(v as VaultRef[]) : null; } catch { return null; }
};
const keepFromPick = (d: string, refs: VaultRef[]) => {
  try { const all = JSON.parse(store()?.getItem(FROM_PICK_KEY) ?? "{}") as Record<string, unknown>; store()?.setItem(FROM_PICK_KEY, JSON.stringify({ ...all, [d]: refs })); } catch { /* read again next time */ }
};

// read from the main vault as it is now (a change made on another device shows on the next open), else from the copy
// kept of its last read (offline)
const readOf = async (s: Subject, fresh = false): Promise<PickRead> => {
  const p = await (fresh ? signedPick(s, Date.now(), false).catch(() => signedPick(s)) : signedPick(s)).catch((): PickRead => ({ unconfirmed: true }));
  return p === undefined ? { pick: devicePick(dOf(s)) } : p;
};

let now: { home: string; refs: VaultRef[]; sure: boolean } | null = null;
const listeners = new Set<() => void>();
/** What this device last read, kept across starts: Vault's list shows with it at once (opening a record from another
 *  screen starts the app's page anew, and Vault with it), and the read that follows corrects it. For showing only: a
 *  change to the list always reads it first (setHidden). */
const SEEN_KEY = "parachute.vault.hidden.seen.v1";
function seen(home: string): VaultRef[] | null {
  try {
    const k = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "null") as { home?: unknown; refs?: unknown } | null;
    return k && k.home === home ? parsePick(k.refs) : null;
  } catch { return null; }
}
/** The list as last read (this session, else what the device kept from before; empty until either), by `hub vault`. */
export function hiddenNow(): Set<string> {
  const h = homeVault();
  if (!h) return new Set();
  return new Set((now?.home === h.key ? now.refs : seen(h.key) ?? []).map(refKey));
}
export const onHidden = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
/** `sure`: read from a list that counts (or the device's own); else hidden nothing for now, and changed nowhere. */
const set = (home: string, refs: VaultRef[], sure = true) => {
  now = { home, refs: sortPick(refs), sure };
  if (sure) { try { localStorage.setItem(SEEN_KEY, JSON.stringify({ home, refs: now.refs })); } catch { /* this session only */ } }
  listeners.forEach((f) => f());
};

/** Read the list: the one kept (signed, or on this device), else what an old pick of Vault's left out, else none. A list
 *  that can't be confirmed (an approval seen here, none counting now) hides nothing: hiding is only for looks. */
/** How long Vault's list waits for the main vault before it shows with what was read last (offline, a slow hub). */
const READ_MS = 1500;
let reading: Promise<Set<string>> | null = null;
/** Read the list, one read at a time. `wait`: however long it takes (before a change to it); else Vault's list waits at
 *  most READ_MS the first time in a session, then shows with what this device read last. */
export function readHidden(wait = false): Promise<Set<string>> {
  const r = reading ??= readHiddenNow().finally(() => { reading = null; });
  if (wait) return r;
  // read before (this session, or kept by the device): Vault's list shows with that at once, and this read lands for
  // its next showing
  // (every reload of Vault's list asks; a vault's own screens must not wait a round trip to the main vault each time)
  const h = homeVault();
  if (h && (now?.home === h.key || seen(h.key) !== null)) { void r.catch(() => {}); return Promise.resolve(hiddenNow()); }
  return Promise.race([r, new Promise<Set<string>>((done) => setTimeout(() => done(hiddenNow()), READ_MS))]);
}
const sig = (h: Set<string>) => [...h].sort().join("|");
let shownWith: string | null = null;
/** Vault's list is being given with this set hidden: kept, so `hiddenSettled` can say whether it still holds. */
export function shownHidden(h: Set<string>): Set<string> { shownWith = sig(h); return h; }
/** After Vault's list was given: once the read under way (if any) has landed, whether what is hidden differs from what
 *  the list was given with (a read that landed in between counts too). */
export async function hiddenSettled(): Promise<boolean> {
  await reading?.catch(() => null);
  return shownWith !== null && sig(hiddenNow()) !== shownWith;
}
/** Read `fields.parachute.hiddenVaults` from `Parachute/Settings` in the home vault.
 *  Returns `{ present: true, refs }` if set there, `{ present: false }` if the key isn't there yet (legacy fallback),
 *  or `{ error: true }` if the vault couldn't be reached. */
async function readFromSettings(home: VaultRecord): Promise<{ present: true; refs: VaultRef[] } | { present: false } | { error: true }> {
  try {
    const rows = await clientFor(home).queryNotes({ tag: SETTINGS_TAG, includeMetadata: true, limit: 20 });
    const n = rows.length === 1 ? rows[0] : rows.find((r) => stripExt(r.path ?? "") === SETTINGS_PATH) ?? null;
    const p = plain(n?.metadata) && plain((n!.metadata as Record<string, unknown>).parachute)
      ? (n!.metadata as Record<string, unknown>).parachute as Record<string, unknown>
      : null;
    if (p && "hiddenVaults" in p) {
      const parsed = parsePick(p.hiddenVaults);
      if (parsed !== null) return { present: true, refs: parsed };
    }
    return { present: false };
  } catch {
    return { error: true };
  }
}

async function readHiddenNow(): Promise<Set<string>> {
  const home = homeVault();
  if (!home) return new Set();
  const fromSettings = await readFromSettings(home);
  if ("error" in fromSettings) {
    // unreachable (offline, a slow hub): what was read last stays hidden, and nothing is changed until a read confirms it
    set(home.key, now?.home === home.key ? now.refs : seen(home.key) ?? [], false);
    return hiddenNow();
  }
  if (fromSettings.present) {
    set(home.key, fromSettings.refs, true);
    return hiddenNow();
  }
  // Legacy fallback: read old signed hidden-vault approval record (or older Vault pick) so existing hidden vaults stay hidden.
  const s = hiddenSubject(home), d = dOf(s);
  const r = await readOf(s, true);
  let refs: VaultRef[], sure = true;
  if ("unconfirmed" in r) { refs = []; sure = false; }
  else if (r.pick) refs = r.pick;
  else {
    let was = fromPick(d);
    if (!was) {
      const old = await readOf(oldPickSubject(home), true);
      // an old pick that can't be confirmed now (offline, one seen and none counting): hides nothing this time, and is
      // read again next time rather than kept as "nothing hidden"
      if ("unconfirmed" in old) { was = []; sure = false; }
      else { was = hiddenFromPick(old.pick, listVaults().map((v) => ({ hub: originOf(v.issuer), vault: v.vault }))); keepFromPick(d, was); }
    }
    refs = was;
  }
  set(home.key, refs, sure);
  return hiddenNow();
}

/** Hide a vault from Vault's list, or show it again: kept in normal `Parachute/Settings` (`fields.parachute.hiddenVaults`)
 *  with no biometric unlock or kind 30479 signing. */
export async function setHidden(ref: VaultRef, hidden: boolean): Promise<Set<string>> {
  const home = homeVault();
  if (!home) throw new Error("There's no main vault yet.");
  // only a vault named as a pick names one (a hub's origin, a vault's name): anything else would make the list unreadable
  if (parsePick([ref]) === null) throw new Error("That isn't a vault.");
  // read as it is now: a vault hidden on another device (or via legacy signed record) stays hidden
  await readHidden(true);
  // a list that can't be confirmed now is never written over: what was hidden on the other devices would show again
  if (!now?.sure) throw new Error("Parachute can't read which vaults you hid just now. Try again in a moment");
  const was = now.refs;
  const next = sortPick([...was.filter((r) => refKey(r) !== refKey(ref)), ...(hidden ? [ref] : [])]);
  if (next.length > MAX_PICK) throw new Error(`${MAX_PICK} vaults are hidden already: show one first`);
  await setHiddenVaults(next);
  set(home.key, next);
  return hiddenNow();
}

/** Test-only helper to reset cached in-memory state between test cases. */
export function _resetHiddenForTest() {
  now = null;
  reading = null;
  shownWith = null;
}

registerVaultForgetter("vault-hidden", (scope) => {
  const s = store();
  if (now?.home === scope.vaultKey) { now = null; shownWith = null; }
  else if (now) {
    const filtered = now.refs.filter((r) => !(r.hub === scope.origin && r.vault === scope.vaultName));
    if (filtered.length !== now.refs.length) now = { ...now, refs: filtered };
  }
  if (s) {
    if (s.getItem(SEEN_KEY) !== null) {
      let k: { home?: unknown; refs?: unknown } | null = null;
      try { k = JSON.parse(s.getItem(SEEN_KEY) ?? "null") as { home?: unknown; refs?: unknown } | null; } catch { k = null; }
      if (!k || k.home === scope.vaultKey) {
        s.removeItem(SEEN_KEY);
      } else {
        const refs = parsePick(k.refs);
        if (refs && refs.some((r) => r.hub === scope.origin && r.vault === scope.vaultName)) {
          const next = refs.filter((r) => !(r.hub === scope.origin && r.vault === scope.vaultName));
          s.setItem(SEEN_KEY, JSON.stringify({ home: k.home, refs: next }));
        }
      }
    }
    if (s.getItem(FROM_PICK_KEY) !== null) {
      let all: Record<string, unknown> = {};
      try { const v = JSON.parse(s.getItem(FROM_PICK_KEY) ?? "{}") as unknown; if (v && typeof v === "object" && !Array.isArray(v)) all = v as Record<string, unknown>; } catch { all = {}; }
      const prefix = `${scope.origin}|${scope.vaultName}|`;
      for (const [d, raw] of Object.entries(all)) {
        if (d.startsWith(prefix)) { delete all[d]; continue; }
        const refs = parsePick(raw);
        if (refs && refs.some((r) => r.hub === scope.origin && r.vault === scope.vaultName)) {
          all[d] = sortPick(refs.filter((r) => !(r.hub === scope.origin && r.vault === scope.vaultName)));
        }
      }
      if (Object.keys(all).length) s.setItem(FROM_PICK_KEY, JSON.stringify(all));
      else s.removeItem(FROM_PICK_KEY);
    }
  }
  listeners.forEach((f) => f());
});
