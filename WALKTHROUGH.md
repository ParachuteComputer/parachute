# Attachments for applets, and pictures that say what's wrong (T-684 Phase 0.5–0.7 + Phase 1 slice 1)

**What is judged:** an applet can attach, list, shrink, read and detach a record's files through one API, against a
real hub; and a note says plainly why a picture isn't showing. Look at the words under each picture and the answers
in the probe applet.

**Run it:** `PARACHUTE_CORE=<parachute-core 0.9.0> WALKTHROUGH_DIR=walkthrough/t684 npx playwright test
e2e/starter.spec.ts e2e/attachments.spec.ts --project=phone`. It starts a throwaway hub (`e2e/hub.ts`). The
screenshots below are from that run.

1. **A picture attached to its note** (`walkthrough/t684/01-attached.png`)
   Say: "The starter applet draws the picture attached to its note, through `vault.file`, checked by its first bytes."

2. **A picture the note links but doesn't hold** (`walkthrough/t684/02-not-attached.png`)
   Say: "This note links a picture attached to another note. It now says so: 'seedlings on the sill (not attached to
   this record)'. Both renderers use the same words: not loaded, not attached, couldn't load, and Loading while it comes."

3. **Attached there too** (`walkthrough/t684/03-attached-there-too.png`)
   Say: "The applet attaches the same stored picture to this note, with no new bytes, and it draws."

4. **The attachments API in one tap** (`walkthrough/t684/04-attachments-api.png`)
   Say: "A probe applet attaches a picture and a text file, lists them, asks for a 32-pixel-wide copy made on the
   device, reads three characters of the text, and detaches the text file. The answer keeps the name it was given;
   the hub lists the stored file under a name of its own, which is a core change still to come."

Not shown: the Save link on a stored file in the app's own note view (unit-tested in `src/frame/views/NoteView.test.tsx`).
