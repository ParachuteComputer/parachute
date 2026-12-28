// What every address the app reads shares: a vault's name, and this machine (where plain http is allowed: a hub run for
// development or tests). Parachute addresses themselves are read in parachute.ts; links in links/parse.ts.

export const VAULT_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/** The most vaults one sign-in brings (each is a page load of its own sign-in). */
export const MAX_VAULTS = 60;
/** Vault names as a hub lists them, made safe to use: only names a vault can have, each once, sorted, at most
 *  MAX_VAULTS. The key path (the shell's list) and the page path read them alike. */
export const isVaultName = (n: unknown): n is string => typeof n === "string" && VAULT_NAME.test(n);
export const cleanVaultNames = (names: readonly unknown[]): string[] => [...new Set(names.filter(isVaultName))].sort().slice(0, MAX_VAULTS);

/** This machine itself: plain http is allowed only here (a hub run for development or tests). */
export const isLoopback = (host: string) => host === "localhost" || host === "[::1]" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);

/** A door's origin exactly as the URL standard writes it (`https://host[:port]`, or `http:` on this machine only): no
 *  name or password, path, query, fragment, trailing slash, upper case or spaces. What a personal door's
 *  `bound_origins` lists (parachute-cloud T-1137) and what a record keeps as its public name; null for anything else. */
export function exactOrigin(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 500) return null;
  try {
    const u = new URL(raw);
    if (u.origin !== raw) return null;
    return u.protocol === "https:" || (u.protocol === "http:" && isLoopback(u.hostname)) ? raw : null;
  } catch { return null; }
}
