# Pre-beta round 2: eight things that went wrong in real use, fixed (T-700 R2)

**What is judged:** that each one now behaves as a person expects. Look at: the link to a plain note, the waiting
line after an edit made offline, the attach error while offline, Capture's second line, and "Off" for transcription.

**Run it:** `PARACHUTE_CORE=<parachute-core next> WALKTHROUGH_DIR=walkthrough/t700r2 npx playwright test
e2e/auth.setup.ts e2e/prebeta-r2.spec.ts --project=setup --project=phone --no-deps`. It starts a throwaway hub and the
web build, and the test writes every note and applet it uses.

1. **A link to a plain note works** (`walkthrough/t700r2/01-plain-wikilink.png`). Show: "See [[Plain note]] first."
   drawn as a link, then the note opening when tapped.
   Say: "Most notes have no type. A link to one used to say 'No note named this yet'. Now it opens the note."
2. **An edit made offline waits, then goes** (`walkthrough/t700r2/02-offline-edit-waiting.png`). Show: "Waiting to
   send" on the note and "1 waiting to send" above the bar.
   Say: "Open a note, lose signal, keep writing. The edit is kept on the phone and sent once you're back online. Before,
   it was refused."
3. **Attach offline says you're offline** (`walkthrough/t700r2/03-attach-offline.png`). Show: "Can't attach while
   offline. Try again once you're back online."
   Say: "An applet attaching a file offline used to be told it had no permission. Now it says the real reason."
4. **Capture's second line reads as words** (`walkthrough/t700r2/04-capture-second-line.png`). Show: a Meeting row
   reading "Speaker 1: we ship on Friday".
   Say: "Meeting rows showed raw stars around the speaker's name. Now they read as plain words."
5. **Transcription turned off says Off** (`walkthrough/t700r2/05-capture-transcription-off.png`,
   `06-settings-transcription-off.png`). Show: Capture's "Transcription is off on this Parachute." and Settings'
   "Transcription: Off".
   Say: "If the owner turned transcription off, the app says Off, not 'can't transcribe right now'."

Not on screen in this walkthrough (unit and e2e tested): files keep the name they came with (`original_name`); the
Outbox sheet's first line no longer promises delivery for items waiting on a sign-in; an applet reading outside its
folders is told `out_of_scope` in words instead of "Vault rejected the token".
