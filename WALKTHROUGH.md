# Walkthrough: signing out leaves nothing of the vault on the device (T-751 step 2)

What's judged: after a sign-out, is anything of the vault still on the phone, and does the app say so honestly when a
wipe fails?

## Run it

- The real check: `PARACHUTE_CORE=<parachute-core binary> npx playwright test auth.setup devicewipe.spec --project=setup --project=signs-in --no-deps`
  (starts a local test hub; the spec signs in, opens a note, allows an applet that keeps a folder offline, writes a
  draft, signs out, then reads every localStorage, sessionStorage and IndexedDB entry).
- The screens: `npm run build && npx vite preview`, then Settings › Vaults.

## Steps

1. **Settings › Vaults, Sign out of kitchen.** "Signing out now clears everything this device kept for the vault:
   cached notes, offline folders, drafts, applet permissions and settings."
2. **The sign-out sheet with long recordings kept.** "If you have long recordings for this vault, the sheet says they
   stay on this device, with a button to remove them too." (Before, the sheet only showed for unsent changes.)
3. **The storage walk.** "The test reads every stored entry after the sign-out: none names the vault, its hub or the
   note's text. Empty one cleanup step and the same test fails, listing the leftovers."
4. **When a wipe fails** (`walkthrough/t751-01-not-fully-cleared.png`). "If part of it can't be cleared, the vault stays
   listed as Signed out, not fully cleared, with Clear again. It doesn't pretend."
5. **Account deleted on the hub.** "If the hub says the account or vault was deleted, the app clears what it kept and
   says so in one line. An expired or revoked sign-in still only locks."
