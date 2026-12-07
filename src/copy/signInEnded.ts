// One wording and one link for a vault whose sign-in has ended, shared by the shell, views and frame.
// Pure (zero forbidden shell/store imports) so src/frame/ can import it too (see src/frame/boundary.test.ts).
// Keep applets/vault/helpers.tsx in sync (applets run in sealed frames and cannot import app code).

export function signInEndedText(vault: string, mine: boolean): string {
  return mine
    ? `Parachute's sign-in to ${vault} has ended.`
    : `You no longer reach ${vault}. Its owner may have ended your access.`;
}

/** Where to act, for words that can't carry a link (a toast, an error passed on as text). */
export const SIGN_IN_AGAIN_WHERE = "Sign in again in Settings › Vaults.";

/** The same, where it isn't known whose the vault is (an error's words, read before the vault is named). */
export const SIGN_IN_ENDED_ANY = `Parachute's sign-in to this vault has ended, or its owner ended your access. ${SIGN_IN_AGAIN_WHERE}`;

/** Sign in again to one vault: its row in Settings › Vaults, opened, with its own Sign in again (a sign-in for that
 *  vault alone, at the level it holds) and Sign out. Not /add?hub=: that signs in to the whole Parachute, whose home
 *  vault it reads first, and leaves another vault there still refused. `vaultKey`: this device's key for the vault. */
export function signInAgainHref(vaultKey: string): string {
  return `/settings/vaults?again=${encodeURIComponent(vaultKey)}`;
}
