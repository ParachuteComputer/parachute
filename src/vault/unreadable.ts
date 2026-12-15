// A vault whose hub says it can't read it (T-700 P2-10): the hub answered, with 503 `vault_data_unreadable` (the
// vault's files are there but can't be read). Known from any answer to a request through the vault's clients
// (client.ts), this session, until the vault answers a request again. Settings › Vaults says so on its line.

import { registerVaultForgetter } from "./forget";

export const UNREADABLE = "vault_data_unreadable";

const known = new Set<string>();
const listeners = new Set<() => void>();

/** Whether this answer is the hub saying it can't read the vault. Reads a copy, so the caller still has the body. */
export async function saysUnreadable(res: Response): Promise<boolean> {
  if (res.status !== 503) return false;
  try { return (await res.clone().text()).includes(UNREADABLE); } catch { return false; }
}

/** Whether this vault's hub said, this session, that it can't read it (and nothing since read it). */
export const unreadableNow = (key: string): boolean => known.has(key);
export function subscribeUnreadable(cb: () => void): () => void { listeners.add(cb); return () => { listeners.delete(cb); }; }

function set(key: string, unreadable: boolean) {
  if (unreadable === known.has(key)) return;
  if (unreadable) known.add(key); else known.delete(key);
  listeners.forEach((f) => { try { f(); } catch { /* one listener's trouble is its own */ } });
}

/** A fetch for a vault that notes what its answers say: an unreadable vault, or one that answered again. */
export const marksUnreadable = (key: string, f: typeof fetch): typeof fetch => async (input, init) => {
  const res = await f(input, init);
  if (res.ok) set(key, false);
  else if (await saysUnreadable(res)) set(key, true);
  return res;
};

/** For tests: forget what was noted. */
export function forgetUnreadable(): void { known.clear(); listeners.forEach((f) => f()); }

registerVaultForgetter("unreadable", (scope) => {
  set(scope.vaultKey, false);
});
