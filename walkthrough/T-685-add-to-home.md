# Add to home asks for admin where an applet takes it (T-685)

**What is judged:** on a hub that refuses an applet write without admin (core #317, `applet_needs_admin`), Add to home
on a component's sheet asks for temporary admin, as Make it mine does, and one more tap finishes. Look at the sheet's
words and buttons in each step. On an older hub nothing changes: one tap adds it.

**Run it:** build core's `next` (0.9.1-pre.3 here) and run `E2E_PORT=4791 PARACHUTE_CORE=<that core>/packages/cli/bin/parachute-core
npx playwright test e2e/worked.spec.ts:76 --project=phone`. The spec makes Techne's Events component on a throwaway hub
and adds it to the home from Applets. Screenshots in `t685-add-to-home/`.

1. **Tap Add to home** (`01-asks-admin.png`). The sheet says the home applet in kitchen needs temporary admin, nothing
   was added yet, with **Confirm permission** and **Not now**.
   Say: "This hub wants admin to change an applet, so Add to home asks for it instead of failing."
2. **Confirm permission** (`02-hub-admin.png`). The hub's page asks for `vault:kitchen:admin`; tick it and Approve.
   Say: "The permission is the home vault's admin, and only for this one add."
3. **Back on Applets** (`03-ready.png`). The same sheet is open again: "Temporary permission is ready. Tap Add to home
   to finish."
   Say: "You land back where you were, with the sheet open."
4. **Tap Add to home** (`04-added.png`). "Added to your home." The admin ends with that tap.
   Say: "One more tap, and the permission is gone again."
