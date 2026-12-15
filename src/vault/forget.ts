// Registry of per-vault, per-hub, and per-applet local cleanup handlers (T-751 Step 2).
// Each module that writes vault-, hub-, or applet-scoped state registers its forgetter right next to where it writes.
// `runVaultForgetters` awaits every handler and collects any errors instead of swallowing them.

export type ForgetWhy = "sign_out" | "account_deleted" | "vault_deleted" | "retry";

export type ForgetScope = {
  /** This device's key for the vault (`VaultRecord.key`). */
  vaultKey: string;
  /** The hub's normalized origin (`originOf(rec.issuer)`). */
  origin: string;
  /** The vault's name on its hub (`VaultRecord.vault`). */
  vaultName: string;
  /** The vault's API root (`<vaultUrl>/api`), for records/shapes caches. */
  vaultApi: string;
  /** True when no other vault on this hub remains signed in on this device. */
  isLastVaultOnHub: boolean;
  /** True when this vault was owned (`isMine`) and no other owned vault on this hub remains. */
  isLastOwnedVaultOnHub: boolean;
  /** True when no other vault on any hub remains signed in on this device. */
  isLastVaultOnDevice: boolean;
  /** True when this vault was the home vault on this device. */
  wasHome: boolean;
  /** Known applet note IDs (and official applet IDs) in this vault. */
  appletIds: string[];
  /** The service tokens this vault's applets hold sealed in the shell, taken before any forgetter runs (the applet list
   *  goes with `applets-cache`). */
  tokens?: { subject: string; id: string; url: string }[];
  /** True when the person explicitly chose to remove kept long recordings too. */
  removeRecordings?: boolean;
  /** Why the vault is being erased from this device. */
  why: ForgetWhy;
};

export type VaultForgetter = (scope: ForgetScope) => void | Promise<void>;

export type EraseError = { name: string; error: unknown; message: string };

export type EraseResult = { ok: boolean; errors: EraseError[]; scope: ForgetScope };

const registry = new Map<string, VaultForgetter>();

/** Register a local cleanup handler to run when a vault is erased from this device. Returns an unregister callback. */
export function registerVaultForgetter(name: string, fn: VaultForgetter): () => void {
  registry.set(name, fn);
  return () => {
    if (registry.get(name) === fn) registry.delete(name);
  };
}

/** Names of all currently registered forgetters, in registration order. */
export function registeredVaultForgetters(): string[] {
  return [...registry.keys()];
}

const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Run every registered forgetter (or only the subset named in `only`), awaiting all of them and collecting every error. */
export async function runVaultForgetters(scope: ForgetScope, only?: readonly string[]): Promise<EraseResult> {
  const entries = only
    ? only.flatMap((name) => {
        const fn = registry.get(name);
        return fn ? ([[name, fn]] as const) : [];
      })
    : [...registry.entries()];
  const errors: EraseError[] = [];
  const pending: { name: string; promise: Promise<void> }[] = [];
  for (const [name, fn] of entries) {
    try {
      const r = fn(scope);
      if (r && typeof (r as Promise<void>).then === "function") {
        pending.push({ name, promise: r as Promise<void> });
      }
    } catch (error) {
      errors.push({ name, error, message: errorMessage(error) });
    }
  }
  const settled = await Promise.allSettled(pending.map((p) => p.promise));
  settled.forEach((s, i) => {
    if (s.status === "rejected") {
      errors.push({ name: pending[i]!.name, error: s.reason, message: errorMessage(s.reason) });
    }
  });
  return { ok: errors.length === 0, errors, scope };
}
