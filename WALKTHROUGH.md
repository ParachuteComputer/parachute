# Stop the drift: three messages that now tell the truth (T-721 Phase 0a)

**What is judged:** that the app no longer hides or misnames what went wrong with an applet. Look at: the broken
applet's row in Applets, the line for a part that doesn't exist, the line for a newer call, and the notice for a call
its card doesn't allow.

**Run it:** `PARACHUTE_CORE=<parachute-core> WALKTHROUGH_DIR=walkthrough/t721 npx playwright test e2e/stops.spec.ts
e2e/versions.spec.ts --project=phone`. It starts a throwaway hub and the web build; each applet is written by the test.

1. **A broken applet is listed, with why** (`walkthrough/t721/01-cant-be-read.png`). Show: the "Broken card" row with
   its "!" and "Can't be read: its manifest is invalid…".
   Say: "An applet whose card can't be read used to vanish. Now it stays in the list, says why, and can't be opened."
2. **A part that doesn't exist says so** (`walkthrough/t721/02-no-such-part.png`). Show: "This Parachute has no part
   called Modal."
   Say: "An AI made up a part called Modal. We used to tell you to update Parachute, which would never help. Now it says
   there's no such part, and to tell the AI."
3. **A newer call still says to update** (`walkthrough/t721/03-newer-call-update.png`). Show: "Update Parachute to
   open Later call."
   Say: "When an applet uses a call from a newer app, updating is the fix, and that is still what it says."
4. **A call its card doesn't allow is said out loud** (`walkthrough/t721/04-ungranted-call.png`). Show: the notice at
   the foot, naming `app: ["recent"]`.
   Say: "This applet asked for recent notes without asking on its card. It used to fail in silence. Now a notice says
   what it needs."
