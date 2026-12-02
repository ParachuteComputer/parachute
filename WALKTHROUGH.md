# A long voice entry, with no ten minutes (T-476)

**What is judged:** the quick recorder has no length of its own; a long entry's words go into the note while you
speak, so they are mostly there by Send; and the note keeps the recording as one file.

Run: the web build against the e2e hub (`PARACHUTE_CORE=… npx playwright test --project=setup --project=voice --no-deps -g "long entry"`).
The capture uses six-second parts (the test build's `parachute.e2e.partSeconds`) so half a minute shows what an hour
does in the app, where a part is up to ten minutes and ends at a pause. Silent capture: `walkthrough/long-entry.mp4`
(26 s, real build, Chromium's fake microphone). The voiced film is still to render (no house voice in this sandbox).

1. `walkthrough/01-journal.png`: Journal, Record.
   "Journal's Record button. One tap and it records, for as long as you talk."
2. `walkthrough/02-recording.png`: the sheet, "Recording 0:03", no "of 10:00".
   "The time is the only number it shows. There is no stop at ten minutes."
3. `walkthrough/03-words-going.png`: "Its words are going to Journal as you speak." Cancel is gone; Send stays.
   "Each part goes to the note as soon as it is whole, so the hub is writing the words while you speak."
4. `walkthrough/04-sent.png`: the entry, Transcribing….
   "Press Send: only the last part is left to go. The note fills in as one transcript, not ten-minute pieces."
5. (In the vault, the note's attachments, e.g. Vault → the entry.) One audio file.
   "And the vault keeps one recording: the parts only carried the words. Once they are in, the parts are gone."
