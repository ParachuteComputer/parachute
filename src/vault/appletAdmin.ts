// Shared helpers for hub-enforced applet admin writes (core #317 `applet_needs_admin`), used by Make it mine
// (shell/makeMine.ts) and Add to home (applet/addToHome.ts).
import { VaultClient } from "@openparachute/surface-client";
import { recordsFetch } from "./records";
import { savedNow, sendTo, vaultUrlOf, type VaultRecord } from "./store";

/** Does this vault error say an applet takes admin (`applet_needs_admin`, core #317)? The client carries the hub's
 *  error_type, and names it in its message too. */
export function isAppletNeedsAdmin(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  if ((err as { errorType?: unknown }).errorType === "applet_needs_admin") return true;
  return err instanceof Error && /\bapplet_needs_admin\b/.test(err.message);
}

/** One-shot client using a held temporary managing token (never refreshes or overwrites the vault's everyday token). */
export function adminClientFor(rec: VaultRecord, accessToken: string): VaultClient {
  const was = savedNow(rec) ?? rec;
  // each request goes where the vault is as it is sent (store.ts sendTo)
  const there: typeof fetch = async (input, init) => {
    const at = sendTo(was, input instanceof Request ? input.url : String(input));
    if (at === null) throw new Error(`${rec.vault} isn't on this device any more.`);
    return fetch(input instanceof Request ? new Request(at, input) : at, init);
  };
  return new VaultClient({ vaultUrl: vaultUrlOf(was), accessToken, fetchImpl: recordsFetch(there) });
}
