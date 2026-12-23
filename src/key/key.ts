// The person's Nostr key, as the web side sees it: its public half and what can be asked of it. The key itself lives in
// the shell's native side (src-tauri/src/key.rs, pairing.rs, door.rs); it comes here only as the recovery key, when the
// person asks to back it up (`backupKey`, behind the device unlock), and goes no further than that screen. Pair another
// device sends it from the shell itself (`pairSendConfirm`): it never comes here. Only the
// shell's own screens use this module; the frame and applets can't reach it (src/frame/boundary.test.ts,
// src/key/keyBoundary.test.ts, and they have no bridge).
import { withAppPin } from "../shell/pin";
import { useSyncExternalStore } from "react";
import { inShell } from "../vault/oauth";
import { cleanVaultNames } from "../vault/address";
import { HOME_WAIT_MS, rpcAnswer, type Parachute } from "../vault/parachute";
import { forgetOwnKey } from "../applet/approvalStore";

export type KeyInfo = { npub: string };
/** Why a key sign-in didn't happen (src-tauri/src/door.rs `Refusal`). */
export type Refusal = { code: "no_key" | "no_door" | "unknown_key" | "refused" | "unreachable" | "bad_hub" | "no_list" | "no_vaults"; message: string };

/** The test build's stand-in for a device's key store (services/e2eKeys.ts), when the test asks for one. */
const testKeys = () => import.meta.env.VITE_E2E_SIGNER === "1" && !inShell() && typeof window !== "undefined"
  && (window as unknown as { __parachuteE2EKeyStore?: boolean }).__parachuteE2EKeyStore === true;

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (import.meta.env.VITE_E2E_SIGNER === "1" && testKeys() && /^(key_(status|create|import|forget|backup))$/.test(cmd)) {
    const { e2eKeyCommand } = await import("../services/e2eKeys");
    return e2eKeyCommand(cmd, args) as Promise<T>;
  }
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

/** Keys live in the app on a device (the shell), not in a browser tab. */
export const keysHere = () => inShell() || testKeys();

// What the screens show: `undefined` until read, then the key or null; `problem` when a key is stored but can't be read.
let known: KeyInfo | null | undefined;
/** `unavailable`: storage didn't answer (try again, the key may be fine); `unreadable`: what is kept isn't a key. */
export type KeyProblem = { code: "unavailable" | "unreadable"; message: string };
let problem: KeyProblem | null = null;
const listeners = new Set<() => void>();
const set = (k: KeyInfo | null, why: KeyProblem | null = null) => { known = k; problem = why; listeners.forEach((f) => f()); };
let reading: Promise<void> | null = null;

function read() {
  reading ??= invoke<KeyInfo | null>("key_status").then((k) => set(k), (e: unknown) => set(null, asProblem(e))).finally(() => { reading = null; });
  return reading;
}
const subscribe = (cb: () => void) => { listeners.add(cb); if (known === undefined && keysHere()) void read(); return () => { listeners.delete(cb); }; };

/** This device's key (its public half): `undefined` while it is read, `null` when there is none. */
export function useKey(): KeyInfo | null | undefined {
  return useSyncExternalStore(subscribe, () => (keysHere() ? known : null), () => undefined);
}
const asProblem = (e: unknown): KeyProblem => e && typeof e === "object" && ((e as KeyProblem).code === "unreadable" || (e as KeyProblem).code === "unavailable")
  ? e as KeyProblem : { code: "unavailable", message: errorText(e, "The key store didn't answer.") };
/** Does this device hold a key, read first when it hasn't been? A store that didn't answer counts as holding one (the
 *  key may be fine): Techne's route then stays the key's, as before (applet/techneRoute.ts). */
export async function keyHeld(): Promise<boolean> {
  if (!keysHere()) return false;
  if (known === undefined) await read();
  return !!known || problem?.code === "unavailable";
}
/** Read the key again (after the key store didn't answer). */
export const readKeyAgain = () => read();

/** Why this device's key can't be shown, if it can't. */
export function useKeyProblem(): KeyProblem | null {
  return useSyncExternalStore(subscribe, () => problem, () => null);
}

/** A command that changes the key; when it fails, the screens read the key again (it may be there after all). */
async function changing<T extends KeyInfo | void>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    const k = await invoke<T>(cmd, args);
    forgetOwnKey();
    markUnbacked(null);
    set(k ? (k as KeyInfo) : null);
    return k;
  } catch (e) {
    forgetOwnKey();
    await read();
    throw e;
  }
}
/** Make a new key here. Until the person says they saved its recovery key it is the one key that is nowhere else, so
 *  Settings says it isn't backed up yet (`useUnbacked`). */
export async function createKey(): Promise<KeyInfo> {
  const k = await changing<KeyInfo>("key_create");
  markUnbacked(k.npub);
  return k;
}
export const importKey = (secret: string) => changing<KeyInfo>("key_import", { secret });
/** Remove the key from this device: what confirms here first (key.rs `key_forget`), the PIN on the app's sheet when
 *  Rust asks for it. */
export const forgetKey = () => withAppPin("Remove your key from this device", (passcode) => changing<void>("key_forget", { passcode }));
/** The recovery key, for the person to keep: after what confirms here (the device unlock, or with Confirm with the PIN,
 *  the PIN alone), except right after the key was made here (key.rs `key_backup`). Show it, never keep it. */
export const backupKey = (passcode: string | null, step = false) => invoke<string>("key_backup", { passcode, step });

// A key made here and not yet backed up: its npub (public), kept so the reminder outlives a restart. Set only by Make
// your key; any other change of key (removed, pasted, paired) clears it, since those keys exist elsewhere already.
const UNBACKED = "parachute.key.unbacked";
const unbackedListeners = new Set<() => void>();
const unbackedNpub = () => { try { return localStorage.getItem(UNBACKED); } catch { return null; } };
function markUnbacked(npub: string | null) {
  try { if (npub) localStorage.setItem(UNBACKED, npub); else localStorage.removeItem(UNBACKED); } catch { /* storage refused: no reminder */ }
  unbackedListeners.forEach((f) => f());
}
/** The person said they saved the recovery key (I saved it): the reminder goes. */
export const keyBackedUp = () => markUnbacked(null);
/** Whether this device's key was made here and isn't backed up yet. */
export function useUnbacked(): boolean {
  const key = useKey();
  const npub = useSyncExternalStore((cb) => { unbackedListeners.add(cb); return () => { unbackedListeners.delete(cb); }; }, unbackedNpub, () => null);
  return !!key && npub === key.npub;
}

// Android only (UnlockPlugin.kt `screenPrivate`): while the recovery key is on screen the window is kept out of
// screenshots, screen recording and the recent-apps picture; elsewhere the shell does nothing. One call at a time, in
// order, so an off never overtakes the on before it.
let privacy: Promise<unknown> = Promise.resolve();
/** Keep the screen private (on) or let it be captured again (off). Resolves once the shell has answered. */
export function screenPrivate(on: boolean): Promise<void> {
  privacy = privacy.then(() => (inShell() ? invoke<void>("screen_private", { on }) : undefined)).catch(() => undefined);
  return privacy.then(() => undefined);
}
// A page reload while the key showed runs no cleanup, and the window outlives the page: each load starts capturable.
if (inShell()) void screenPrivate(false);

export const pairStart = (link: string) => invoke<{ id: number; sas: string }>("pair_start", { link });
export const pairConfirm = (id: number) => changing<KeyInfo>("pair_confirm", { id });
export const pairCancel = (id: number, codesDiffer: boolean) => invoke<void>("pair_cancel", { id, codesDiffer }).catch(() => undefined);

// Pair another device (pairing.rs, the sending side): the shell opens a pairing and gives this screen its link (and the
// link as a QR code), then the code both devices show; once the codes match and what confirms here passes (the device unlock,
// or with Confirm with the PIN, the PIN alone), the shell sends the key itself. This side only ever sees the npub that went.
export type SendStarted = { id: number; link: string; qr: string };
export const pairSendStart = () => invoke<SendStarted>("pair_send_start");
export const pairSendCode = (id: number) => invoke<string>("pair_send_code", { id });
export const pairSendConfirm = (id: number, passcode: string | null) => invoke<KeyInfo>("pair_send_confirm", { id, passcode });
export const pairSendCancel = (id: number, codesDiffer: boolean) => invoke<void>("pair_send_cancel", { id, codesDiffer }).catch(() => undefined);

/** Sign in to `hub` with the key; resolves to the hub address to open next (`next`, or the hub's second step). */
export async function keySignIn(hub: string, next: string): Promise<string> {
  try {
    return (await invoke<{ go: string }>("key_sign_in", { hub, next })).go;
  } catch (e) {
    throw asRefusal(e);
  }
}

/** The vaults this device's key may reach on `hub` (the hub's own `list-vaults`, a request the shell signs with the key:
 *  src-tauri/src/door.rs). `no_list`: the hub doesn't answer that (sign in to list them instead). */
export async function hubVaults(hub: string): Promise<{ vaults: string[]; all: boolean; main?: string; own?: string[] }> {
  try {
    const r = await invoke<{ vaults: string[]; all: boolean; main?: string | null; own?: string[] }>("hub_vaults", { hub });
    const vaults = cleanVaultNames(Array.isArray(r.vaults) ? r.vaults : []);
    const own = Array.isArray(r.own) ? vaults.filter((v) => r.own!.includes(v)) : [];
    return { vaults, all: r.all === true, ...(typeof r.main === "string" && vaults.includes(r.main) ? { main: r.main } : {}), ...(own.length ? { own } : {}) };
  } catch (e) {
    throw asRefusal(e);
  }
}

/** The person's vaults on a Parachute, by the key: null when the hub can't answer that (an older one, or one whose
 *  account MCP is elsewhere, as Cloud's). Throws a Refusal for anything else (no key here, a key the hub doesn't know). */
export async function listWithKey(p: Parachute): Promise<{ vaults: string[]; all: boolean; main?: string; own?: string[] } | null> {
  if (p.accountMcp !== `${p.hub}/account/mcp`) return null;
  try {
    return await hubVaults(p.hub);
  } catch (e) {
    const r = e as Refusal;
    if (r.code !== "no_list") throw r;
    return null;
  }
}

/** The hub's answer to which of the person's vaults hold their settings or app record (vault/parachute.ts homeFrom
 *  reads it), asked by a second request the shell signs with the key (door.rs `hub_home_records`). Null when it can't
 *  tell, or after a few seconds: the sign-in goes on with the first by name. */
export async function homeRecordsWithKey(p: Parachute): Promise<unknown> {
  if (p.accountMcp !== `${p.hub}/account/mcp`) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const asked = invoke<string | null>("hub_home_records", { hub: p.hub }).then((body) => (body ? rpcAnswer(body) : null), () => null);
  try { return await Promise.race([asked, new Promise<null>((r) => { timer = setTimeout(() => r(null), HOME_WAIT_MS); })]); } finally { clearTimeout(timer); }
}

/** The words of a failed command (the shell's commands fail with a sentence), or `fallback`. */
export const errorText = (e: unknown, fallback: string) => (typeof e === "string" ? e : e instanceof Error ? e.message : fallback);

export function asRefusal(e: unknown): Refusal {
  if (e && typeof e === "object" && typeof (e as Refusal).code === "string" && typeof (e as Refusal).message === "string") return e as Refusal;
  return { code: "refused", message: errorText(e, "The sign-in didn't finish.") };
}

/** An npub shortened for a line of text; the whole one is a tap away. */
export const shortNpub = (npub: string) => (npub.length > 24 ? `${npub.slice(0, 12)}…${npub.slice(-6)}` : npub);
