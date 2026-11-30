// Who wrote in a vault, as its writers list and its imports' receipts say (applet/changes.ts readWriters, readImports):
// kept a minute per vault by each screen that names writers (Vault's module, Home's line), and forgotten with the
// vault's sign-in (client.ts dropClient: sign-out, another account, the vault removed), so no name outlives it.
import type { Imports, Writers } from "../applet/changes";

export type KeptWriters = { at: number; writers: Promise<Writers>; imports: Promise<Imports>; /** the receipts were read too */ full: boolean;
  /** both, once read (a screen that must not wait draws with these, or with none) */ settled?: { writers: Writers; imports: Imports } };
const all = new Set<Map<string, KeptWriters>>();
const MINUTE = 60_000;

/** A place to keep them (keyed `<vault>` or `<vault> <how>`); `release` when its screen goes. */
export function keptWriters(): { get(key: string, read: () => { writers: Promise<Writers>; imports: Promise<Imports> }, charge: () => void, full?: boolean): KeptWriters; release(): void } {
  const m = new Map<string, KeptWriters>();
  all.add(m);
  return {
    get(key, read, charge, full = true) {
      const k = m.get(key);
      // charged only for what is read: none when kept; the receipts too only when asked for
      if (k && Date.now() - k.at < MINUTE && (k.full || !full)) return k;
      charge();
      const n: KeptWriters = { at: Date.now(), ...read(), full };
      void Promise.all([n.writers, n.imports]).then(([writers, imports]) => { n.settled = { writers, imports }; }, () => {});
      m.set(key, n);
      return n;
    },
    release() { m.clear(); all.delete(m); },
  };
}

/** Forget what was kept of a vault's writers, everywhere. */
export function forgetWriters(vault: string): void {
  for (const m of all) for (const k of [...m.keys()]) if (k === vault || k.startsWith(`${vault} `)) m.delete(k);
}
