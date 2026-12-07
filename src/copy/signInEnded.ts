// One wording and one link for a vault whose sign-in has ended, shared by the shell, views and frame.
// Pure (zero forbidden shell/store imports) so src/frame/ can import it too (see src/frame/boundary.test.ts).
// Keep applets/vault/helpers.tsx in sync (applets run in sealed frames and cannot import app code).

export function signInEndedText(vault: string, mine: boolean): string {
  return mine
    ? `Parachute's sign-in to ${vault} has ended.`
    : `You no longer reach ${vault}. Its owner may have ended your access.`;
}

/** The same, where it isn't known whose the vault is (an error's words, read before the vault is named). */
export const SIGN_IN_ENDED_ANY = "Parachute's sign-in to this vault has ended, or its owner ended your access.";

export function signInAgainHref(issuerOrHub: string): string {
  let origin = issuerOrHub;
  try { origin = new URL(issuerOrHub).origin; } catch { /* as given */ }
  return `/add?hub=${encodeURIComponent(origin)}`;
}
