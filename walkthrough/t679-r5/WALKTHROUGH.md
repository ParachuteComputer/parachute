# T-679 R5: conflict fields, invite target, offline save

Run: `npm run e2e` needs a hub; to see the screen by hand, `npm run build && npx vite preview`, sign in, open a note
with a field (status), cut the network in DevTools, change its words and status, Save, change the same note
elsewhere, reconnect, then tap **1 needs you → Compare**.

1. **Compare shows the fields that differ** (`01-compare-fields.png`, `02-compare-fields-dark.png`).
   "Both devices changed this note. The Fields box shows the status went to done here and doing there. Untouched
   fields stay out of it."
2. **What each button does with them.** Same screen, the line under the buttons.
   "Keep mine writes your words and fields; Use theirs keeps theirs; Keep both keeps two notes, each with its fields."
3. **The tabs and buttons.** Changes / Both versions: the active one sits raised, readable on the Daylight; each
   button is at least 44 px high.
4. **Saving offline no longer blanks the app.** Open a note's editor in a fresh tab, go offline, Save.
   "Before, the app tried to fetch its compiler and went white. Now the compiler is in the app, and the note screen
   comes back."
5. **An invite opens its own vault.** Accept an invite to `studio` on a Parachute where you already read `handbook`.
   "It signs you in to studio, not whichever vault sorts first." (Covered by tests; no screenshot.)
